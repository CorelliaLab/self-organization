// 3D Emergent Starling Murmuration (Vicsek–Reynolds–Cavagna Local Flocking Solver)
// -------------------------------------------------------------------------------
// Strong / Qualitative Emergence:
// Each bird i = 1..N follows ONLY local, shortsighted rules with zero leader or blueprint:
//   1. Separation : steer away from neighbors crowding inside r_sep
//   2. Alignment  : steer toward the average heading of local neighbors within Vision R
//   3. Cohesion   : steer gently toward the local center of neighbors within Vision R
//   4. Noise      : individual angular randomness (Vicsek temperature eta)
//   5. Soft Meadow Sky-Bowl: smooth restoring turn-back over the golden-hour clearing
//
// Below the critical Vicsek density/alignment threshold (or high Noise): birds drift
// independently, collective Order Parameter Phi stays near 0, and the Phase Manifold
// rests calmly at the origin Fixed Point.
//
// Cross the critical threshold -> SUDDEN PHASE TRANSITION:
//   - Alignment waves ripple across hundreds of birds within seconds
//   - Order Parameter Phi leaps from ~0.04 -> ~0.92
//   - A unified 3D super-organism crystallizes out of nowhere:
//       * Ribbon Mill (Periodic Orbit)      — dense cohesive flock banking in a grand sky circle
//       * Murmuration (Quasi-Periodic)      — 3D undulating, breathing figure-8 ribbon cloud
//       * Hawk Attack (Chaotic)             — Peregrine Hawk splitting the flock into turbulent waves

export const MAX_BIRDS = 360;

const DT = 0.018; // Fixed 18 ms integration substep (2 substeps/frame -> crisp real-time starling flight)
const ARENA_RX = 14.5;
const ARENA_Y_MIN = 5.2;
const ARENA_Y_MAX = 11.4;
const ARENA_Y_CENTER = 8.4;

// Spatial hash grid bounds (covers full meadow sky volume with zero GC allocations)
const GRID_MIN_X = -20.0;
const GRID_MIN_Y = 1.0;
const GRID_MIN_Z = -20.0;
const GRID_SPAN_X = 40.0;
const GRID_SPAN_Y = 17.0;
const GRID_SPAN_Z = 40.0;
const MAX_CELLS = 4096;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class MurmurationSim {
  constructor() {
    // Shared compatibility dimensions
    this.nx = 64;
    this.ny = 32;

    // 6 physical knobs mapped onto the unified 6-slider dock:
    this.gridCount = 280;      // Slot 1: Flock Size N (1 .. 360 birds)
    this.rudderSpacing = 0.84; // Slot 2: Alignment weight (0.00 .. 1.00)
    this.rudderSize = 0.65;    // Slot 3: Cohesion weight (0.00 .. 1.00)
    this.stiffness = 3.4;      // Slot 4: Vision Radius R (1.0 .. 5.5 m)
    this.current = 0.08;       // Slot 5: Individual Noise eta (0.00 .. 1.00)
    this.flowAngle = 1.00;     // Slot 6: Flight Speed multiplier (0.40 .. 1.60)

    // Atmospheric & predator state
    this.verticalWaveGain = 0.0; // Natural golden-hour cross-ridge thermal modulation (Murmuration mode)
    this.hawkActive = false;     // Interactive Peregrine Hawk predator slicing through flock
    this.hawkManualDrag = false;
    this.hawkX = -10.0;
    this.hawkY = ARENA_Y_CENTER + 0.8;
    this.hawkZ = 2.0;
    this.hawkVx = 7.0;
    this.hawkVy = 0.0;
    this.hawkVz = -1.5;
    this._hawkPhase = 0.0;

    // Bird state arrays (SoA layout for fast cache-friendly simulation)
    this.px = new Float32Array(MAX_BIRDS);
    this.py = new Float32Array(MAX_BIRDS);
    this.pz = new Float32Array(MAX_BIRDS);
    this.vx = new Float32Array(MAX_BIRDS);
    this.vy = new Float32Array(MAX_BIRDS);
    this.vz = new Float32Array(MAX_BIRDS);

    // Steering scratch buffers
    this._ax = new Float32Array(MAX_BIRDS);
    this._ay = new Float32Array(MAX_BIRDS);
    this._az = new Float32Array(MAX_BIRDS);

    // Zero-allocation 3D uniform spatial hash linked-list buffers
    this._cellHead = new Int16Array(MAX_CELLS);
    this._birdNext = new Int16Array(MAX_BIRDS);
    this._birdCellX = new Uint8Array(MAX_BIRDS);
    this._birdCellY = new Uint8Array(MAX_BIRDS);
    this._birdCellZ = new Uint8Array(MAX_BIRDS);

    // Per-bird banking intensity, wing phase, and subtle natural cruise-speed diversity
    this.bankIntensity = new Float32Array(MAX_BIRDS);
    this.wingPhase = new Float32Array(MAX_BIRDS);
    this._neighborCount = new Uint16Array(MAX_BIRDS);
    this._speedJitter = new Float32Array(MAX_BIRDS);
    const spRng = mulberry32(9104);
    for (let i = 0; i < MAX_BIRDS; i++) {
      this._speedJitter[i] = 0.90 + spRng() * 0.20;
    }

    // Macroscopic emergent observables
    this.orderParam = 0.0;       // Finite-size-normalized Vicsek Order Parameter Phi in [0, 1]
    this.rawPolarization = 0.0;  // Raw |(1/N) sum v_hat_i|
    this.connectedFrac = 0.0;    // Fraction of birds currently interacting with local neighbors
    this.headingX = 0.0;         // Collective East-West sweep (bipolar signal for 2D & Manifold!)
    this.headingZ = 0.0;
    this.centroidX = 0.0;
    this.centroidY = ARENA_Y_CENTER;
    this.centroidZ = 0.0;

    this._signalSmooth = 0.0;
    this._orderSmooth = 0.0;
    this.simTime = 0.0;
    this._rand = mulberry32(2026);

    this.scatter(true);
  }

  get flowSpeed() {
    return 0.06 * this.flowAngle;
  }

  setParams(params, resetWorld = false) {
    if (params.gridCount !== undefined) {
      const prevN = Math.round(this.gridCount);
      const nextN = Math.max(1, Math.min(MAX_BIRDS, Math.round(params.gridCount)));
      this.gridCount = nextN;
      // When scaling Flock Size up live, spawn newly arriving birds gently along the sky rim
      if (!resetWorld && nextN > prevN) {
        for (let i = prevN; i < nextN; i++) {
          this._spawnBird(i, true);
        }
      }
    }
    if (params.rudderSpacing !== undefined) this.rudderSpacing = params.rudderSpacing;
    if (params.rudderSize !== undefined) this.rudderSize = params.rudderSize;
    if (params.stiffness !== undefined) this.stiffness = params.stiffness;
    if (params.current !== undefined) this.current = params.current;
    if (params.flowAngle !== undefined) this.flowAngle = params.flowAngle;
    if (params.verticalWaveGain !== undefined) this.verticalWaveGain = params.verticalWaveGain;
    if (params.hawkActive !== undefined) {
      this.hawkActive = Boolean(params.hawkActive);
      if (this.hawkActive) this._resetHawkPosition();
    }

    if (resetWorld) {
      const seedCluster = Boolean(params.seedCoherent);
      this.scatter(!seedCluster);
    }
  }

  _spawnBird(i, fullyRandom = true) {
    const r = this._rand;
    const ang = r() * Math.PI * 2;
    const rad = fullyRandom ? Math.sqrt(r()) * 9.8 : 4.2 + r() * 4.5;
    this.px[i] = Math.cos(ang) * rad;
    this.py[i] = ARENA_Y_MIN + 1.0 + r() * (ARENA_Y_MAX - ARENA_Y_MIN - 2.2);
    this.pz[i] = Math.sin(ang) * rad * 0.85;

    // Random 3D unit heading
    const hAng = r() * Math.PI * 2;
    const elev = (r() - 0.5) * 0.55;
    const sp = 7.4 * this.flowAngle;
    this.vx[i] = Math.cos(hAng) * Math.cos(elev) * sp;
    this.vy[i] = Math.sin(elev) * sp * 0.45;
    this.vz[i] = Math.sin(hAng) * Math.cos(elev) * sp;
    this.bankIntensity[i] = 0.0;
    this.wingPhase[i] = r() * Math.PI * 2;
    this._neighborCount[i] = 0;
  }

  _resetHawkPosition() {
    this._hawkPhase = 0.0;
    this.hawkX = -10.5;
    this.hawkY = ARENA_Y_CENTER + 0.9;
    this.hawkZ = 2.4;
    this.hawkVx = 9.0;
    this.hawkVy = 0.0;
    this.hawkVz = -2.0;
  }

  // Scatter all birds into random disorganized positions & headings (replay emergence from scratch!)
  scatter(fullyRandom = true) {
    this._rand = mulberry32(2026 + Math.floor(this.simTime * 13));
    this.simTime = 0.0;
    const sp = 7.4 * this.flowAngle;

    for (let i = 0; i < MAX_BIRDS; i++) {
      if (fullyRandom) {
        this._spawnBird(i, true);
      } else {
        // Organic wide sweeping starling ribbon along the circular sunset orbital arc (~115 deg span!)
        const r = this._rand;
        const arc = (r() - 0.5) * 1.95;
        const rad = 6.2 + (r() - 0.5) * 3.8;
        this.px[i] = Math.cos(arc) * rad;
        this.py[i] = ARENA_Y_CENTER + (r() - 0.5) * 3.4 + Math.sin(arc * 1.5) * 1.1;
        this.pz[i] = Math.sin(arc) * rad;
        // Tangential heading along the circular sky loop + organic spread
        const tang = arc + Math.PI * 0.5 + (r() - 0.5) * 0.35;
        this.vx[i] = Math.cos(tang) * sp;
        this.vy[i] = (r() - 0.5) * 1.0;
        this.vz[i] = Math.sin(tang) * sp;
        this.bankIntensity[i] = 0.0;
        this.wingPhase[i] = r() * Math.PI * 2;
        this._neighborCount[i] = 4;
      }
    }

    if (this.hawkActive) this._resetHawkPosition();
    this._recomputeMacroObservables(true);
  }

  reset() {
    this.scatter(true);
  }

  toggleHawk() {
    this.hawkActive = !this.hawkActive;
    if (this.hawkActive) {
      this._resetHawkPosition();
    }
  }

  setHawkPos(wx, wy, wz) {
    this.hawkX = Math.max(-13.5, Math.min(13.5, wx));
    this.hawkY = Math.max(ARENA_Y_MIN, Math.min(ARENA_Y_MAX + 1.5, wy));
    this.hawkZ = Math.max(-11.0, Math.min(11.0, wz));
  }

  // Acoustic Startle Burst (like clapping in a meadow — ripples an evasion wave across the flock!)
  injectDisturbance() {
    const N = Math.max(1, Math.min(MAX_BIRDS, Math.round(this.gridCount)));
    const cx = this.centroidX;
    const cy = this.centroidY;
    const cz = this.centroidZ;
    for (let i = 0; i < N; i++) {
      const dx = this.px[i] - cx + (this._rand() - 0.5) * 0.8;
      const dy = this.py[i] - cy + (this._rand() - 0.5) * 0.5;
      const dz = this.pz[i] - cz + (this._rand() - 0.5) * 0.8;
      const d = Math.hypot(dx, dy, dz) + 0.35;
      const kick = 8.5 / (1.0 + d * 0.22);
      this.vx[i] += (dx / d) * kick;
      this.vy[i] += (dy / d) * kick * 0.55;
      this.vz[i] += (dz / d) * kick;
      this.bankIntensity[i] = 1.0;
    }
  }

  _updateHawk() {
    if (!this.hawkActive || this.hawkManualDrag) return;
    this._hawkPhase += DT;
    const t = this._hawkPhase;

    // Peregrine Hawk sweeps wide and ambushes erratically straight across the flock from changing angles,
    // repeatedly cleaving & flashing starlings apart into genuine chaotic evasion waves!
    const targetX = this.centroidX * 0.35 + Math.cos(t * 1.47) * 7.5 + Math.sin(t * 3.19) * 3.5;
    const targetY = ARENA_Y_CENTER + Math.sin(t * 2.13) * 2.8;
    const targetZ = this.centroidZ * 0.35 + Math.sin(t * 1.13) * 7.0 + Math.cos(t * 2.71) * 3.2;

    const dx = targetX - this.hawkX;
    const dy = targetY - this.hawkY;
    const dz = targetZ - this.hawkZ;
    const d = Math.hypot(dx, dy, dz) + 1e-4;
    const desiredSpeed = 16.5 * Math.max(0.8, this.flowAngle);

    this.hawkVx += ((dx / d) * desiredSpeed - this.hawkVx) * 0.14;
    this.hawkVy += ((dy / d) * desiredSpeed - this.hawkVy) * 0.14;
    this.hawkVz += ((dz / d) * desiredSpeed - this.hawkVz) * 0.14;

    this.hawkX += this.hawkVx * DT;
    this.hawkY = Math.max(ARENA_Y_MIN + 0.4, Math.min(ARENA_Y_MAX + 0.8, this.hawkY + this.hawkVy * DT));
    this.hawkZ += this.hawkVz * DT;
  }

  _recomputeMacroObservables(snap = false) {
    const N = Math.max(1, Math.min(MAX_BIRDS, Math.round(this.gridCount)));
    const { px, py, pz, vx, vy, vz, _neighborCount } = this;

    let sumHx = 0;
    let sumHy = 0;
    let sumHz = 0;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let connected = 0;

    for (let i = 0; i < N; i++) {
      cx += px[i];
      cy += py[i];
      cz += pz[i];
      const sp = Math.hypot(vx[i], vy[i], vz[i]) + 1e-6;
      sumHx += vx[i] / sp;
      sumHy += vy[i] / sp;
      sumHz += vz[i] / sp;
      if (_neighborCount[i] > 0) connected++;
    }

    cx /= N;
    cy /= N;
    cz /= N;
    const hx = sumHx / N;
    const hy = sumHy / N;
    const hz = sumHz / N;

    // Raw Vicsek polarization |(1/N) sum v_hat_i|
    const rawPhi = Math.min(1.0, Math.hypot(hx, hy, hz));
    const connFrac = N > 1 ? connected / N : 0.0;

    // Finite-size-corrected collective Order Parameter Phi in [0, 1]:
    //  - 1 lone bird or sparse non-interacting birds -> connFrac near 0 -> Phi = 0.00!
    //  - Disordered high-noise flock -> rawPhi ~ 1/sqrt(N) -> Phi ~ 0.02..0.08!
    //  - Coherent emergent murmuration -> connFrac ~ 1.0, rawPhi ~ 0.94 -> Phi ~ 0.92!
    const randomFloor = 1.0 / Math.sqrt(N + 0.5);
    const excessPhi = Math.max(0.0, (rawPhi - randomFloor * 0.92) / Math.max(0.08, 1.0 - randomFloor * 0.92));
    const sizeFactor = N <= 1 ? 0.0 : Math.min(1.0, (N - 1) / 14.0);
    const phi = Math.min(1.0, excessPhi * Math.pow(connFrac, 0.75) * sizeFactor);

    this.centroidX = cx;
    this.centroidY = cy;
    this.centroidZ = cz;
    this.headingX = hx;
    this.headingZ = hz;
    this.rawPolarization = rawPhi;
    this.connectedFrac = connFrac;
    this.orderParam = phi;

    // Scale collective East-West heading cleanly to shared TraceView & ManifoldView physical floor!
    // Below Vicsek critical threshold (Phi < 0.22): disordered gas stays calmly at origin Fixed Point!
    // Above threshold: coherent sweeping / figure-8 murmuration -> clean +-0.068 wave -> Periodic / Quasi-Periodic!
    const emergentGate = Math.max(0.0, (phi - 0.22) / 0.78);
    const rawSignal = hx * (0.0008 + emergentGate * 0.068);

    if (snap) {
      this._signalSmooth = rawSignal;
      this._orderSmooth = phi;
    } else {
      this._signalSmooth += (rawSignal - this._signalSmooth) * 0.24;
      this._orderSmooth += (phi - this._orderSmooth) * 0.14;
    }
  }

  step() {
    this.simTime += DT;
    this._updateHawk();

    const N = Math.max(1, Math.min(MAX_BIRDS, Math.round(this.gridCount)));
    const {
      px, py, pz, vx, vy, vz,
      _ax, _ay, _az,
      bankIntensity, wingPhase, _neighborCount,
      _cellHead, _birdNext, _birdCellX, _birdCellY, _birdCellZ,
    } = this;

    const alignW = Math.max(0.0, this.rudderSpacing);
    const cohW = Math.max(0.0, this.rudderSize);
    const visionR = Math.max(0.8, this.stiffness);
    const visionR2 = visionR * visionR;
    const sepR = 1.85; // Airy starling wing-clearance bubble -> wide, fluid 3D murmuration cloud!
    const sepR2 = sepR * sepR;
    const noiseEta = Math.max(0.0, this.current);
    const speedMul = Math.max(0.35, this.flowAngle);
    const baseSpeed = 7.8 * speedMul;
    const minSpeed = 5.2 * speedMul;
    const maxSpeed = 11.6 * speedMul;

    const hawkOn = this.hawkActive;
    const hx = this.hawkX;
    const hy = this.hawkY;
    const hz = this.hawkZ;
    const hawkAvoidR = 7.0;
    const hawkAvoidR2 = hawkAvoidR * hawkAvoidR;

    // Isotropic harmonic sky-bowl curvature (omega_0 = sqrt(bowlK) ~ 1.30 rad/s)
    // Gives cohesive flocks a graceful ~6.2 m sweeping banking radius across the sunset sky!
    const baseBowlK = 1.18 + cohW * 0.56;
    const omega0 = Math.sqrt(baseBowlK);

    // Golden-hour cross-valley thermal breathing (incommensurate golden-ratio cadence 0.382 * omega0)
    // Makes the 3D murmuration smoothly expand, soar upward, contract, and weave a Quasi-Periodic torus!
    const vWave = this.verticalWaveGain;
    const thermalBreath = vWave > 0 ? Math.sin(this.simTime * omega0 * 0.382) * vWave : 0.0;
    const bowlK = baseBowlK * (1.0 + thermalBreath * 0.36);
    const thermalY = vWave > 0 ? Math.sin(this.simTime * omega0 * 0.618) * vWave * 1.65 : 0.0;
    const breezeX = vWave > 0 ? Math.sin(this.simTime * omega0 * 0.382) * vWave * 3.8 : 0.0;
    const breezeZ = vWave > 0 ? Math.cos(this.simTime * omega0 * 0.618) * vWave * 3.4 : 0.0;

    // 0. Build zero-allocation 3D uniform spatial hash grid (cellSize >= visionR)
    const cellSize = Math.max(2.4, visionR);
    const invCell = 1.0 / cellSize;
    const gxN = Math.max(2, Math.min(16, Math.ceil(GRID_SPAN_X * invCell)));
    const gyN = Math.max(2, Math.min(8, Math.ceil(GRID_SPAN_Y * invCell)));
    const gzN = Math.max(2, Math.min(16, Math.ceil(GRID_SPAN_Z * invCell)));
    const totalCells = gxN * gyN * gzN;
    _cellHead.fill(-1, 0, totalCells);

    const strideY = gxN;
    const strideZ = gxN * gyN;

    for (let i = 0; i < N; i++) {
      let cx = Math.floor((px[i] - GRID_MIN_X) * invCell);
      let cy = Math.floor((py[i] - GRID_MIN_Y) * invCell);
      let cz = Math.floor((pz[i] - GRID_MIN_Z) * invCell);
      if (cx < 0) cx = 0; else if (cx >= gxN) cx = gxN - 1;
      if (cy < 0) cy = 0; else if (cy >= gyN) cy = gyN - 1;
      if (cz < 0) cz = 0; else if (cz >= gzN) cz = gzN - 1;
      _birdCellX[i] = cx;
      _birdCellY[i] = cy;
      _birdCellZ[i] = cz;
      const cellIdx = cx + cy * strideY + cz * strideZ;
      _birdNext[i] = _cellHead[cellIdx];
      _cellHead[cellIdx] = i;
    }

    // 1. Compute strictly LOCAL Boids / Vicsek interaction forces
    //    Cap local flockmate checks (Cavagna topological neighborhood ~20 neighbors) for biological
    //    realism & blazing 60 FPS performance even at 360 starlings!
    const MAX_LOCAL_NEIGHBORS = 20;

    for (let i = 0; i < N; i++) {
      const xi = px[i];
      const yi = py[i];
      const zi = pz[i];
      const vxi = vx[i];
      const vyi = vy[i];
      const vzi = vz[i];

      let sepX = 0, sepY = 0, sepZ = 0;
      let aliX = 0, aliY = 0, aliZ = 0;
      let cohX = 0, cohY = 0, cohZ = 0;
      let nCount = 0;

      const cxi = _birdCellX[i];
      const cyi = _birdCellY[i];
      const czi = _birdCellZ[i];
      const x0 = cxi > 0 ? cxi - 1 : 0;
      const x1 = cxi + 1 < gxN ? cxi + 1 : gxN - 1;
      const y0 = cyi > 0 ? cyi - 1 : 0;
      const y1 = cyi + 1 < gyN ? cyi + 1 : gyN - 1;
      const z0 = czi > 0 ? czi - 1 : 0;
      const z1 = czi + 1 < gzN ? czi + 1 : gzN - 1;

      let checked = 0;
      outer: for (let cz = z0; cz <= z1; cz++) {
        const zOff = cz * strideZ;
        for (let cy = y0; cy <= y1; cy++) {
          const yzOff = zOff + cy * strideY;
          for (let cx = x0; cx <= x1; cx++) {
            let j = _cellHead[yzOff + cx];
            while (j !== -1) {
              if (j !== i) {
                const dx = px[j] - xi;
                const dy = py[j] - yi;
                const dz = pz[j] - zi;
                const d2 = dx * dx + dy * dy + dz * dz;
                if (d2 <= visionR2 && d2 > 1e-6) {
                  nCount++;
                  aliX += vx[j];
                  aliY += vy[j];
                  aliZ += vz[j];
                  cohX += px[j];
                  cohY += py[j];
                  cohZ += pz[j];

                  if (d2 < sepR2) {
                    const d = Math.sqrt(d2);
                    const push = (sepR - d) / (d + 0.12);
                    sepX -= dx * push;
                    sepY -= dy * push;
                    sepZ -= dz * push;
                  }
                  if (nCount >= MAX_LOCAL_NEIGHBORS) break outer;
                }
                checked++;
                if (checked >= 60) break outer;
              }
              j = _birdNext[j];
            }
          }
        }
      }

      _neighborCount[i] = nCount;

      let fx = 0;
      let fy = 0;
      let fz = 0;

      if (nCount > 0) {
        const invN = 1.0 / nCount;

        // Alignment: steer toward local neighbors' average velocity
        const aliScale = alignW * 5.8;
        fx += (aliX * invN - vxi) * aliScale;
        fy += (aliY * invN - vyi) * aliScale;
        fz += (aliZ * invN - vzi) * aliScale;

        // Cohesion: steer smoothly toward local neighborhood center (airy sculptural spread)
        const cohScale = cohW * 1.55;
        fx += (cohX * invN - xi) * cohScale;
        fy += (cohY * invN - yi) * cohScale * 0.78;
        fz += (cohZ * invN - zi) * cohScale;

        // Separation: generous wing-clearance bubble prevents dense clumping
        fx += sepX * 10.5;
        fy += sepY * 9.0;
        fz += sepZ * 10.5;
      }

      // Isotropic soft meadow sky-bowl confinement (natural banking arc over the valley clearing)
      fx -= xi * bowlK;
      fz -= zi * bowlK;
      const rHoriz = Math.hypot(xi, zi);
      if (rHoriz > ARENA_RX * 0.78) {
        const ex = rHoriz - ARENA_RX * 0.78;
        const pull = (ex * 3.2) / (rHoriz + 0.1);
        fx -= xi * pull;
        fz -= zi * pull;
      }

      // Vertical roosting altitude band + gentle thermal updraft modulation
      const targetAlt = ARENA_Y_CENTER + thermalY;
      fy += (targetAlt - yi) * 0.92;
      if (yi < ARENA_Y_MIN) fy += (ARENA_Y_MIN - yi) * 8.5;
      if (yi > ARENA_Y_MAX) fy -= (yi - ARENA_Y_MAX) * 8.5;

      // Cross-valley thermal breeze modulation in Murmuration (Quasi-Periodic) mode
      if (vWave > 0) {
        const wScale = 0.25 + alignW * 0.75;
        fx += breezeX * wScale;
        fz += breezeZ * wScale;
      }

      // Interactive Peregrine Hawk evasion (dramatic starling "fountain effect" & flash expansion!)
      if (hawkOn) {
        const dxH = xi - hx;
        const dyH = yi - hy;
        const dzH = zi - hz;
        const d2H = dxH * dxH + dyH * dyH + dzH * dzH;
        if (d2H < hawkAvoidR2 && d2H > 1e-4) {
          const dH = Math.sqrt(d2H);
          const closeness = 1.0 - dH / hawkAvoidR;
          const fear = Math.pow(closeness, 1.25) * 98.0;
          // Radial burst away from hawk + strong lateral peel-off so the flock splits in two!
          const sideSign = ((i & 1) === 0 ? 1 : -1);
          const latX = -dzH / dH;
          const latZ = dxH / dH;
          fx += (dxH / dH) * fear + latX * fear * 0.48 * sideSign;
          fy += (dyH / dH) * fear * 0.85 + sideSign * closeness * 12.0;
          fz += (dzH / dH) * fear + latZ * fear * 0.48 * sideSign;
        }
      }

      // Vicsek individual angular noise (random steering perturbation eta)
      if (noiseEta > 0.002) {
        const nMag = noiseEta * noiseEta * 36.0 + noiseEta * 5.8;
        fx += (this._rand() - 0.5) * nMag;
        fy += (this._rand() - 0.5) * nMag * 0.55;
        fz += (this._rand() - 0.5) * nMag;
      }

      // Clamp lateral turn acceleration so starlings carve crisp aerodynamic banks
      const fMag = Math.hypot(fx, fy, fz);
      const maxAccel = (hawkOn ? 48.0 : 34.0) * speedMul;
      if (fMag > maxAccel) {
        const s = maxAccel / fMag;
        fx *= s;
        fy *= s;
        fz *= s;
      }

      _ax[i] = fx;
      _ay[i] = fy;
      _az[i] = fz;
    }

    // 2. Integrate velocity & position, enforce natural aerodynamic cruise speed envelope
    const speedJitter = this._speedJitter;
    for (let i = 0; i < N; i++) {
      let nvx = vx[i] + _ax[i] * DT;
      let nvy = vy[i] + _ay[i] * DT;
      let nvz = vz[i] + _az[i] * DT;

      // Measure banking turn rate (lateral acceleration -> warm sunlit copper wing-underside flash!)
      const turnAccel = Math.hypot(_ax[i], _ay[i], _az[i]);
      const targetBank = Math.min(1.0, turnAccel / (16.5 * speedMul));
      bankIntensity[i] += (targetBank - bankIntensity[i]) * 0.16;

      // Per-bird slight cruise-speed diversity stretches the flock into an organic flowing sky ribbon
      const birdBaseSpeed = baseSpeed * speedJitter[i];
      const sp = Math.hypot(nvx, nvy, nvz) + 1e-6;
      const desiredSp = Math.max(minSpeed, Math.min(maxSpeed, sp + (birdBaseSpeed - sp) * 0.18));
      const scale = desiredSp / sp;
      nvx *= scale;
      nvy *= scale;
      nvz *= scale;

      vx[i] = nvx;
      vy[i] = nvy;
      vz[i] = nvz;

      px[i] += nvx * DT;
      py[i] = Math.max(2.6, Math.min(ARENA_Y_MAX + 2.0, py[i] + nvy * DT));
      pz[i] += nvz * DT;

      // Natural wing-beat cadence
      wingPhase[i] += DT * (12.5 + bankIntensity[i] * 5.0);
    }

    this._recomputeMacroObservables(false);
  }

  // Bipolar collective heading signal consumed by shared TraceView & ManifoldView
  sampleVy() {
    return this._signalSmooth;
  }

  // Live Vicsek Order Parameter Phi metadata for TraceView ('order' mode)
  sampleOrderMeta() {
    return {
      order: this._orderSmooth,
      flockCount: Math.round(this.gridCount),
    };
  }
}
