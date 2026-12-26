// Zero-Delay Regularized Lattice-Boltzmann (D2Q9 RLBM + Smagorinsky LES)
// coupled two-way with an N x N grid of pivoting hydroelastic rudders.
//
// Physics pipeline per step (zero 1-step lag):
// 1. Extract current macroscopic density rho and velocity (ux, uy) from populations f
// 2. Compute fluid->rudder torque & equal-and-opposite immersed-boundary forces on fluid
//    (non-overshooting per-cell implicit normalization guarantees zero numerical checkerboard)
// 3. Regularized LBM collision (projects non-equilibrium onto Pxx, Pxy, Pyy) + Guo forcing + streaming

const W = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36];
const EX = [0, 1, 0, -1, 0, 1, -1, -1, 1];
const EY = [0, 0, 1, 0, -1, 1, 1, -1, -1];

export class FluidRudderSim {
  constructor(nx = 120, ny = 68) {
    this.nx = nx;
    this.ny = ny;
    this.size = nx * ny;

    this.f = new Float32Array(this.size * 9);
    this.fNext = new Float32Array(this.size * 9);
    this.rho = new Float32Array(this.size);
    this.ux = new Float32Array(this.size);
    this.uy = new Float32Array(this.size);
    this.fx = new Float32Array(this.size);
    this.fy = new Float32Array(this.size);
    this.dragAcc = new Float32Array(this.size);

    // User-controlled parameters
    this.gridCount = 3;
    this.rudderSpacing = 1.0; // multiplier on base inter-rudder separation (0.55x .. 2.40x)
    this.rudderSize = 0.82;
    this.stiffness = 0.80;
    this.current = 0.72;
    this.flowAngle = 0.0; // radians (-0.52 .. +0.52, i.e. -30° .. +30°)
    this.viscosity = 0.0040; // single fixed physical viscosity spanning laminar -> Hopf -> torus -> chaos

    // Draggable upstream river boulder (starts resting visibly on the upstream gravel bank
    // so calibrated presets remain pure until the user drags it into the stream to bend flow)
    this.rockX = 28;
    this.rockY = 5;
    this.rockRadius = 3.7;
    this.rockActive = true;

    this.spacing = 2.85;
    this.rudders = [];
    this.stepCount = 0;

    this.reset(true);
  }

  get flowSpeed() {
    return 0.038 + this.current * 0.088;
  }

  get bladeLength() {
    return 1.0 + this.rudderSize * 2.2;
  }

  setRockPos(gx, gy) {
    this.rockX = Math.max(8, Math.min(this.nx - 10, gx));
    this.rockY = Math.max(3, Math.min(this.ny - 4, gy));
  }

  _computeSpacing(N) {
    if (N <= 1) return 0;
    const baseSpacing = Math.min(2.85, (this.ny * 0.50) / Math.max(1, N - 1));
    const maxSpacing = (this.ny * 0.70) / Math.max(1, N - 1);
    return Math.min(maxSpacing, Math.max(1.25, baseSpacing * this.rudderSpacing));
  }

  setParams(params, resetFluid = false) {
    const gridChanged = params.gridCount !== undefined && params.gridCount !== this.gridCount;
    const spacingChanged =
      params.rudderSpacing !== undefined && params.rudderSpacing !== this.rudderSpacing;
    if (params.gridCount !== undefined) this.gridCount = params.gridCount;
    if (params.rudderSpacing !== undefined) this.rudderSpacing = params.rudderSpacing;
    if (params.rudderSize !== undefined) this.rudderSize = params.rudderSize;
    if (params.stiffness !== undefined) this.stiffness = params.stiffness;
    if (params.current !== undefined) this.current = params.current;
    if (params.flowAngle !== undefined) this.flowAngle = params.flowAngle;

    if (resetFluid) {
      this.reset(true);
    } else if (gridChanged) {
      this.rebuildRudders(true);
    } else if (spacingChanged) {
      this.repositionRuddersInPlace();
    }
  }

  repositionRuddersInPlace() {
    const N = this.gridCount;
    const cx = this.nx * 0.32;
    const cy = (this.ny - 1) * 0.5;
    const spacing = this._computeSpacing(N);
    this.spacing = spacing;
    const sx = cx - ((N - 1) * spacing) * 0.5;
    const sy = cy - ((N - 1) * spacing) * 0.5;

    if (this.rudders.length !== N * N) {
      this.rebuildRudders(true);
      return;
    }

    let idx = 0;
    for (let iy = 0; iy < N; iy++) {
      for (let ix = 0; ix < N; ix++) {
        this.rudders[idx].x = sx + ix * spacing;
        this.rudders[idx].y = sy + iy * spacing;
        idx++;
      }
    }
  }

  rebuildRudders(animateRise = false) {
    const N = this.gridCount;
    const cx = this.nx * 0.32;
    const cy = (this.ny - 1) * 0.5;
    const spacing = this._computeSpacing(N);
    this.spacing = spacing;
    const sx = cx - ((N - 1) * spacing) * 0.5;
    const sy = cy - ((N - 1) * spacing) * 0.5;

    // Preserve angular state of close existing rudders when smoothly resizing live
    const prev = this.rudders;
    const next = [];
    for (let iy = 0; iy < N; iy++) {
      for (let ix = 0; ix < N; ix++) {
        const rx = sx + ix * spacing;
        const ry = sy + iy * spacing;
        const seed = Math.sin((ix + 1) * 12.9898 + (iy + 1) * 78.233) * 43758.5453;
        let theta = this.flowAngle + (seed - Math.floor(seed) - 0.5) * 0.16;
        let omega = 0;
        let presence = animateRise ? 0.05 : 1.0;

        if (animateRise && prev.length > 0) {
          let bestDist = 1.6;
          for (let p = 0; p < prev.length; p++) {
            const d = Math.hypot(prev[p].x - rx, prev[p].y - ry);
            if (d < bestDist) {
              bestDist = d;
              theta = prev[p].theta;
              omega = prev[p].omega;
              presence = prev[p].presence;
            }
          }
        }

        next.push({ x: rx, y: ry, theta, omega, presence });
      }
    }
    this.rudders = next;
  }

  reset(perturb = true) {
    const { nx, ny, f, rho, ux, uy } = this;
    const uMag = this.flowSpeed;
    const u0x = uMag * Math.cos(this.flowAngle);
    const u0y = uMag * Math.sin(this.flowAngle);
    this.stepCount = 0;
    this.rebuildRudders(false);

    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const idx = y * nx + x;
        const dx = x - nx * 0.32;
        const dy = y - ny * 0.5;
        const v0 = u0y + (perturb ? 0.015 * Math.exp(-(dx * dx + dy * dy) / 36.0) * Math.sin(dy * 0.25) : 0);
        rho[idx] = 1.0;
        ux[idx] = u0x;
        uy[idx] = v0;
        const u2 = u0x * u0x + v0 * v0;
        const base = idx * 9;
        for (let k = 0; k < 9; k++) {
          const eu = EX[k] * u0x + EY[k] * v0;
          f[base + k] = W[k] * (1.0 + 3.0 * eu + 4.5 * eu * eu - 1.5 * u2);
        }
      }
    }
  }

  // Inject a smooth physical vortex-dipole pulse into the current to probe attractor stability
  injectDisturbance(cx, cy) {
    const { nx, ny, f, rho, ux, uy } = this;
    const rad = 7.5;
    const invR2 = 1.0 / (rad * rad * 0.35);
    const sign = Math.random() > 0.5 ? 1 : -1;

    const xMin = Math.max(2, Math.floor(cx - rad));
    const xMax = Math.min(nx - 3, Math.ceil(cx + rad));
    const yMin = Math.max(2, Math.floor(cy - rad));
    const yMax = Math.min(ny - 3, Math.ceil(cy + rad));

    for (let y = yMin; y <= yMax; y++) {
      const dy = y - cy;
      for (let x = xMin; x <= xMax; x++) {
        const dx = x - cx;
        const r2 = dx * dx + dy * dy;
        if (r2 > rad * rad) continue;
        const env = Math.exp(-r2 * invR2);
        const idx = y * nx + x;
        const r = rho[idx] || 1.0;
        // Swirl + lateral kick
        const dvx = -dy * 0.0085 * sign * env;
        const dvy = (dx * 0.0085 + 0.036) * sign * env;
        let nu = ux[idx] + dvx;
        let nv = uy[idx] + dvy;
        const sp2 = nu * nu + nv * nv;
        if (sp2 > 0.0484) {
          const s = 0.22 / Math.sqrt(sp2);
          nu *= s;
          nv *= s;
        }
        ux[idx] = nu;
        uy[idx] = nv;
        const u2 = 1.5 * (nu * nu + nv * nv);
        const base = idx * 9;
        for (let k = 0; k < 9; k++) {
          const eu = EX[k] * nu + EY[k] * nv;
          f[base + k] = W[k] * r * (1.0 + 3.0 * eu + 4.5 * eu * eu - u2);
        }
      }
    }
  }

  sampleVy(px, py) {
    const { nx, ny, uy } = this;
    const x = Math.max(1, Math.min(nx - 2.001, px));
    const y = Math.max(1, Math.min(ny - 2.001, py));
    const x0 = x | 0;
    const y0 = y | 0;
    const tx = x - x0;
    const ty = y - y0;
    const i00 = y0 * nx + x0;
    return (
      uy[i00] * (1 - tx) * (1 - ty) +
      uy[i00 + 1] * tx * (1 - ty) +
      uy[i00 + nx] * (1 - tx) * ty +
      uy[i00 + nx + 1] * tx * ty
    );
  }

  step() {
    const { nx, ny, size, f, fNext, rho, ux, uy, fx, fy, dragAcc } = this;
    const uIn = this.flowSpeed;

    // 1. Extract CURRENT macroscopic rho, ux, uy from f (zero force-delay lag!)
    for (let i = 0; i < size; i++) {
      const b = i * 9;
      let r =
        f[b] + f[b + 1] + f[b + 2] + f[b + 3] + f[b + 4] +
        f[b + 5] + f[b + 6] + f[b + 7] + f[b + 8];
      if (r < 0.4 || r > 2.0) r = 1.0;
      const invR = 1.0 / r;
      rho[i] = r;
      ux[i] = (f[b + 1] - f[b + 3] + f[b + 5] - f[b + 6] - f[b + 7] + f[b + 8]) * invR;
      uy[i] = (f[b + 2] - f[b + 4] + f[b + 5] + f[b + 6] - f[b + 7] - f[b + 8]) * invR;
    }

    // 2. Two-way Immersed Boundary Fluid-Rudder Coupling
    fx.fill(0);
    fy.fill(0);
    dragAcc.fill(0);

    const rSize = this.rudderSize;
    const stiff = this.stiffness;
    const bladeLen = this.bladeLength;
    const block = Math.pow(rSize, 2.2);
    const dragPole = 0.03 + block * 1.35;
    const dragNorm = 0.04 + block * 1.45;
    const dragTang = 0.015 + block * 0.65;

    const inertia = 1.4 + rSize * rSize * 5.8;
    // Scale restoring torque with blade scale so small passive rudders weathervane freely with current angle
    // while large stiff rudders retain exact calibrated hydroelastic resonance
    const kSpring = stiff * stiff * 0.085 * (0.04 + block * 1.48);
    const cDamp = 0.018 + (1.0 - stiff) * 0.014 + rSize * 0.012;
    const maxX = nx - 2.001;
    const maxY = ny - 2.001;

    const rudders = this.rudders;
    for (let r = 0; r < rudders.length; r++) {
      const rud = rudders[r];
      if (rud.presence < 1.0) {
        rud.presence = Math.min(1.0, rud.presence + 0.022);
      }
      const pres = rud.presence;
      const cosT = Math.cos(rud.theta);
      const sinT = Math.sin(rud.theta);
      const nxB = -sinT;
      const nyB = cosT;

      // Pole bluff resistance at anchor
      {
        const px = rud.x < 1 ? 1 : rud.x > maxX ? maxX : rud.x;
        const py = rud.y < 1 ? 1 : rud.y > maxY ? maxY : rud.y;
        const x0 = px | 0;
        const y0 = py | 0;
        const tx = px - x0;
        const ty = py - y0;
        const i00 = y0 * nx + x0;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const u0x = ux[i00] * w00 + ux[i00 + 1] * w10 + ux[i00 + nx] * w01 + ux[i00 + nx + 1] * w11;
        const u0y = uy[i00] * w00 + uy[i00 + 1] * w10 + uy[i00 + nx] * w01 + uy[i00 + nx + 1] * w11;
        const dP = dragPole * pres;
        const fpx = -dP * u0x;
        const fpy = -dP * u0y;
        fx[i00] += fpx * w00; fy[i00] += fpy * w00; dragAcc[i00] += dP * w00;
        fx[i00 + 1] += fpx * w10; fy[i00 + 1] += fpy * w10; dragAcc[i00 + 1] += dP * w10;
        fx[i00 + nx] += fpx * w01; fy[i00 + nx] += fpy * w01; dragAcc[i00 + nx] += dP * w01;
        fx[i00 + nx + 1] += fpx * w11; fy[i00 + nx + 1] += fpy * w11; dragAcc[i00 + nx + 1] += dP * w11;
      }

      let torque = 0;
      for (let m = 0; m < 3; m++) {
        const dist = bladeLen * (m === 0 ? 0.34 : m === 1 ? 0.67 : 0.96);
        let px = rud.x + cosT * dist;
        let py = rud.y + sinT * dist;
        if (px < 1) px = 1; else if (px > maxX) px = maxX;
        if (py < 1) py = 1; else if (py > maxY) py = maxY;
        const x0 = px | 0;
        const y0 = py | 0;
        const tx = px - x0;
        const ty = py - y0;
        const i00 = y0 * nx + x0;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const ufx = ux[i00] * w00 + ux[i00 + 1] * w10 + ux[i00 + nx] * w01 + ux[i00 + nx + 1] * w11;
        const ufy = uy[i00] * w00 + uy[i00 + 1] * w10 + uy[i00 + nx] * w01 + uy[i00 + nx + 1] * w11;

        const relX = ufx + dist * rud.omega * sinT;
        const relY = ufy - dist * rud.omega * cosT;
        const uNorm = relX * nxB + relY * nyB;
        const uTang = relX * cosT + relY * sinT;

        const fNorm = dragNorm * 0.55 * pres * uNorm;
        const fTang = dragTang * 0.55 * pres * uTang;
        const fbX = -(fNorm * nxB + fTang * cosT);
        const fbY = -(fNorm * nyB + fTang * sinT);

        torque += dist * fNorm * 1.45;
        const dCell = dragNorm * 0.55 * pres;
        fx[i00] += fbX * w00; fy[i00] += fbY * w00; dragAcc[i00] += dCell * w00;
        fx[i00 + 1] += fbX * w10; fy[i00 + 1] += fbY * w10; dragAcc[i00 + 1] += dCell * w10;
        fx[i00 + nx] += fbX * w01; fy[i00 + nx] += fbY * w01; dragAcc[i00 + nx] += dCell * w01;
        fx[i00 + nx + 1] += fbX * w11; fy[i00 + nx + 1] += fbY * w11; dragAcc[i00 + nx + 1] += dCell * w11;
      }

      const restoring = kSpring * (Math.sin(rud.theta) + 0.35 * rud.theta * rud.theta * rud.theta);
      rud.omega += (torque - restoring - cDamp * rud.omega) / inertia;
      if (rud.omega > 0.14) rud.omega = 0.14;
      else if (rud.omega < -0.14) rud.omega = -0.14;
      rud.theta += rud.omega;
      if (rud.theta > 1.32) {
        rud.theta = 1.32;
        rud.omega *= -0.25;
      } else if (rud.theta < -1.32) {
        rud.theta = -1.32;
        rud.omega *= -0.25;
      }
    }

    // 2b. Solid immersed-boundary drag for the draggable upstream river boulder
    // Smoothly immerses when dragged off the gravel bank (y in [7, ny-8]) into the stream
    if (this.rockActive) {
      const bankDist = Math.min(this.rockY, ny - 1 - this.rockY);
      const immT = Math.max(0, Math.min(1, (bankDist - 5.5) / 5.0));
      const immersion = immT * immT * (3.0 - 2.0 * immT);
      if (immersion > 0.01) {
        const rx = this.rockX;
        const ry = this.rockY;
        const rad = this.rockRadius;
        const outer = rad + 1.1;
        const xMin = Math.max(2, Math.floor(rx - outer));
        const xMax = Math.min(nx - 3, Math.ceil(rx + outer));
        const yMin = Math.max(2, Math.floor(ry - outer));
        const yMax = Math.min(ny - 3, Math.ceil(ry + outer));
        for (let y = yMin; y <= yMax; y++) {
          const dy = y - ry;
          const row = y * nx;
          for (let x = xMin; x <= xMax; x++) {
            const dx = x - rx;
            const dist = Math.hypot(dx, dy);
            if (dist >= outer) continue;
            let t = (outer - dist) / (outer - (rad - 0.6));
            if (t < 0) t = 0;
            else if (t > 1) t = 1;
            const mask = t * t * (3.0 - 2.0 * t);
            const dRock = 0.94 * mask * immersion;
            const idx = row + x;
            fx[idx] -= dRock * ux[idx];
            fy[idx] -= dRock * uy[idx];
            dragAcc[idx] += dRock;
          }
        }
      }
    }

    // Per-cell non-overshooting normalization (keeps relaxation <= 0.96 -> zero sign-flip!)
    for (let i = 0; i < size; i++) {
      const da = dragAcc[i];
      if (da > 0.96) {
        const s = 0.96 / da;
        fx[i] *= s;
        fy[i] *= s;
      }
    }

    // 3. Regularized LBM Collision + Guo Forcing + Streaming
    const uInX = uIn * Math.cos(this.flowAngle);
    const uInY = uIn * Math.sin(this.flowAngle);
    const tau0 = 3.0 * this.viscosity + 0.5;
    const smagCoeff = 18.0 * Math.SQRT2 * 0.095 * 0.095;
    const w0 = 4 / 9;
    const w1 = 1 / 9;
    const w5 = 1 / 36;
    const third = 1 / 3;

    for (let y = 0; y < ny; y++) {
      const edgeY = y < ny - 1 - y ? y : ny - 1 - y;
      const spongeY = edgeY < 3 ? (3 - edgeY) * 0.05 : 0;
      const rowOff = y * nx;
      const ypOff = (y + 1 < ny ? y + 1 : y) * nx;
      const ymOff = (y - 1 >= 0 ? y - 1 : y) * nx;

      for (let x = 0; x < nx; x++) {
        const idx = rowOff + x;
        const b = idx * 9;
        const spongeX = x > nx - 6 ? (x - (nx - 6)) * 0.05 : 0;
        const sponge = spongeY > spongeX ? spongeY : spongeX;

        let r = rho[idx];
        const fxi = fx[idx];
        const fyi = fy[idx];
        const invR = 1.0 / r;
        let u = ux[idx] + 0.5 * fxi * invR;
        let v = uy[idx] + 0.5 * fyi * invR;

        if (sponge > 0) {
          u += (uInX - u) * sponge;
          v += (uInY - v) * sponge;
          r += (1.0 - r) * sponge;
        }
        const sp2 = u * u + v * v;
        if (sp2 > 0.0576) {
          const s = 0.24 / Math.sqrt(sp2);
          u *= s;
          v *= s;
        }
        rho[idx] = r;
        ux[idx] = u;
        uy[idx] = v;

        const u2 = 1.5 * (u * u + v * v);
        const w0r = w0 * r;
        const w1r = w1 * r;
        const w5r = w5 * r;
        const eu5 = u + v;
        const eu6 = -u + v;
        const eu7 = -u - v;
        const eu8 = u - v;

        const feq0 = w0r * (1.0 - u2);
        const feq1 = w1r * (1.0 + 3.0 * u + 4.5 * u * u - u2);
        const feq2 = w1r * (1.0 + 3.0 * v + 4.5 * v * v - u2);
        const feq3 = w1r * (1.0 - 3.0 * u + 4.5 * u * u - u2);
        const feq4 = w1r * (1.0 - 3.0 * v + 4.5 * v * v - u2);
        const feq5 = w5r * (1.0 + 3.0 * eu5 + 4.5 * eu5 * eu5 - u2);
        const feq6 = w5r * (1.0 + 3.0 * eu6 + 4.5 * eu6 * eu6 - u2);
        const feq7 = w5r * (1.0 + 3.0 * eu7 + 4.5 * eu7 * eu7 - u2);
        const feq8 = w5r * (1.0 + 3.0 * eu8 + 4.5 * eu8 * eu8 - u2);

        const n1 = f[b + 1] - feq1;
        const n2 = f[b + 2] - feq2;
        const n3 = f[b + 3] - feq3;
        const n4 = f[b + 4] - feq4;
        const n5 = f[b + 5] - feq5;
        const n6 = f[b + 6] - feq6;
        const n7 = f[b + 7] - feq7;
        const n8 = f[b + 8] - feq8;

        const pxx = n1 + n3 + n5 + n6 + n7 + n8;
        const pyy = n2 + n4 + n5 + n6 + n7 + n8;
        const pxy = n5 - n6 + n7 - n8;

        const Q = Math.sqrt(2.0 * (pxx * pxx + 2.0 * pxy * pxy + pyy * pyy));
        const invTau = 1.0 / (0.5 * (tau0 + Math.sqrt(tau0 * tau0 + smagCoeff * Q * invR)));
        const rs = 4.5 * (1.0 - invTau);
        const gf = 1.0 - 0.5 * invTau;
        const g0 = gf * w0;
        const g1 = gf * w1;
        const g5 = gf * w5;
        const rw0 = rs * w0;
        const rw1 = rs * w1;
        const rw5 = rs * w5;

        const q0 = -third * (pxx + pyy);
        const q1 = 2.0 * third * pxx - third * pyy;
        const q2 = -third * pxx + 2.0 * third * pyy;
        const q5 = 2.0 * third * (pxx + pyy) + 2.0 * pxy;
        const q6 = 2.0 * third * (pxx + pyy) - 2.0 * pxy;

        const xp = x + 1 < nx ? x + 1 : x;
        const xm = x - 1 >= 0 ? x - 1 : x;

        fNext[b]                     = feq0 + rw0 * q0 + g0 * (-3.0 * u * fxi - 3.0 * v * fyi);
        fNext[(rowOff + xp) * 9 + 1] = feq1 + rw1 * q1 + g1 * ((3.0 + 6.0 * u) * fxi - 3.0 * v * fyi);
        fNext[(ypOff + x) * 9 + 2]   = feq2 + rw1 * q2 + g1 * (-3.0 * u * fxi + (3.0 + 6.0 * v) * fyi);
        fNext[(rowOff + xm) * 9 + 3] = feq3 + rw1 * q1 + g1 * ((-3.0 + 6.0 * u) * fxi - 3.0 * v * fyi);
        fNext[(ymOff + x) * 9 + 4]   = feq4 + rw1 * q2 + g1 * (-3.0 * u * fxi + (-3.0 + 6.0 * v) * fyi);
        fNext[(ypOff + xp) * 9 + 5]  = feq5 + rw5 * q5 + g5 * ((3.0 - 3.0 * u + 9.0 * eu5) * fxi + (3.0 - 3.0 * v + 9.0 * eu5) * fyi);
        fNext[(ypOff + xm) * 9 + 6]  = feq6 + rw5 * q6 + g5 * ((-3.0 - 3.0 * u - 9.0 * eu6) * fxi + (3.0 - 3.0 * v + 9.0 * eu6) * fyi);
        fNext[(ymOff + xm) * 9 + 7]  = feq7 + rw5 * q5 + g5 * ((-3.0 - 3.0 * u - 9.0 * eu7) * fxi + (-3.0 - 3.0 * v - 9.0 * eu7) * fyi);
        fNext[(ymOff + xp) * 9 + 8]  = feq8 + rw5 * q6 + g5 * ((3.0 - 3.0 * u + 9.0 * eu8) * fxi + (-3.0 - 3.0 * v - 9.0 * eu8) * fyi);
      }
    }

    // 4. Open-channel boundary conditions supporting arbitrary stream angle (uInX, uInY)
    const u02 = 1.5 * (uInX * uInX + uInY * uInY);
    const euIn5 = uInX + uInY;
    const euIn6 = -uInX + uInY;
    const euIn7 = -uInX - uInY;
    const euIn8 = uInX - uInY;
    const eqIn = [
      w0 * (1.0 - u02),
      w1 * (1.0 + 3.0 * uInX + 4.5 * uInX * uInX - u02),
      w1 * (1.0 + 3.0 * uInY + 4.5 * uInY * uInY - u02),
      w1 * (1.0 - 3.0 * uInX + 4.5 * uInX * uInX - u02),
      w1 * (1.0 - 3.0 * uInY + 4.5 * uInY * uInY - u02),
      w5 * (1.0 + 3.0 * euIn5 + 4.5 * euIn5 * euIn5 - u02),
      w5 * (1.0 + 3.0 * euIn6 + 4.5 * euIn6 * euIn6 - u02),
      w5 * (1.0 + 3.0 * euIn7 + 4.5 * euIn7 * euIn7 - u02),
      w5 * (1.0 + 3.0 * euIn8 + 4.5 * euIn8 * euIn8 - u02),
    ];

    for (let y = 0; y < ny; y++) {
      const bIn = y * nx * 9;
      for (let k = 0; k < 9; k++) fNext[bIn + k] = eqIn[k];
      const dst = (y * nx + nx - 1) * 9;
      const src = dst - 9;
      for (let k = 0; k < 9; k++) fNext[dst + k] = fNext[src + k];
    }

    if (Math.abs(uInY) < 1e-4) {
      // Straight stream: clean free-slip sides
      for (let x = 0; x < nx; x++) {
        const bot = x * 9;
        fNext[bot + 2] = fNext[bot + 4];
        fNext[bot + 5] = fNext[bot + 8];
        fNext[bot + 6] = fNext[bot + 7];
        const top = ((ny - 1) * nx + x) * 9;
        fNext[top + 4] = fNext[top + 2];
        fNext[top + 8] = fNext[top + 5];
        fNext[top + 7] = fNext[top + 6];
      }
    } else if (uInY > 0) {
      // Stream angled toward +y: bottom is open inflow, top is open outflow
      for (let x = 0; x < nx; x++) {
        const bot = x * 9;
        for (let k = 0; k < 9; k++) fNext[bot + k] = eqIn[k];
        const top = ((ny - 1) * nx + x) * 9;
        const topSrc = ((ny - 2) * nx + x) * 9;
        for (let k = 0; k < 9; k++) fNext[top + k] = fNext[topSrc + k];
      }
    } else {
      // Stream angled toward -y: top is open inflow, bottom is open outflow
      for (let x = 0; x < nx; x++) {
        const top = ((ny - 1) * nx + x) * 9;
        for (let k = 0; k < 9; k++) fNext[top + k] = eqIn[k];
        const bot = x * 9;
        const botSrc = (nx + x) * 9;
        for (let k = 0; k < 9; k++) fNext[bot + k] = fNext[botSrc + k];
      }
    }

    this.f = fNext;
    this.fNext = f;
    this.stepCount++;
  }
}
