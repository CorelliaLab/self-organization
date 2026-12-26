// Spatially Explicit Self-Organizing Island City Solver
// -----------------------------------------------------------------------------
// Grounded in:
// - Glaeser & Gyourko (2005), "Urban Decline and Durable Housing": asymmetric
//   durable-stock decay lag where occupancy & lights dim immediately when
//   population drops below capacity, while physical structures stand for years
//   before gradually shrinking.
// - Simon Kuznets' ~18-year urban building/real-estate cycle driven by lagged
//   construction & congestion feedback.
// - Historical Manhattan logistics: Bridges (population & commerce conductance)
//   + Harbor Docks & Boats (resources & trade carrying capacity), spreading
//   horizontally to the island's river bounds BEFORE growing vertically into
//   skyscrapers.
//
// Calendar Timescale:
// - Starts at Year 1820.0 on a lush green island + tiny settlement origin.
// - 1 sim step = 0.012 simulated years (~4.4 days).
// - At fastest Pace = 1.0x (45s for 130-year arc 1820->1950): ~2.89 yrs/sec,
//   so one 18-year Kuznets cycle unfolds calmly over ~6.2 seconds.
// - Pace knob spans 0.125x (8x slower, 360s arc) to 1.0x (45s arc).

export const DT_YEAR = 0.012;
export const START_YEAR = 1820.0;

export class CityGrowthSim {
  constructor(nx = 72, ny = 36) {
    this.nx = nx;
    this.ny = ny;
    this.size = nx * ny;

    // Static island & river geography
    this.landMask = new Float32Array(this.size);
    this.shoreFactor = new Float32Array(this.size);
    this.elevation = new Float32Array(this.size);

    // Spatial urban fields
    this.rural = new Float32Array(this.size);
    this.pop = new Float32Array(this.size);
    this.popNext = new Float32Array(this.size);
    this.built = new Float32Array(this.size);          // Durable physical capacity (0..3.4)
    this.occupancy = new Float32Array(this.size);      // Smoothed pop/built ratio for steady window lights
    this.vacancyYears = new Float32Array(this.size);   // Cumulative years parcel stayed under-occupied
    this.rent = new Float32Array(this.size);
    this.rentVel = new Float32Array(this.size);
    this.growth = new Float32Array(this.size);
    this.access = new Float32Array(this.size);
    this.resourceField = new Float32Array(this.size);

    // 6 concrete physical urban knobs (kept property-compatible with unified controller):
    this.gridCount = 1;       // Bridges (1 .. 3 river crossings)
    this.rudderSpacing = 4.5; // Bridge Width in lanes (1.0 .. 6.0 lanes -> population/commerce flow conductance!)
    this.rudderSize = 6;      // Docks (1 .. 8 harbor piers & cargo boats -> resource inflow!)
    this.stiffness = 5.0;     // Build Lag in years (1.0 .. 8.0 yrs -> construction pipeline delay)
    this.current = 10.0;      // Decay Lag in years (2.0 .. 25.0 yrs -> Glaeser-Gyourko durable housing lag!)
    this.flowAngle = 0.76;    // Congestion & Rent Friction (0.15 .. 1.00)

    // Pace multiplier (0.125x .. 1.0x; 1.0x = 45s for 130-year arc 1820->1950)
    this.pace = 1.0;

    // Bridge closure shock toggle (lets users pinch off main bridge to watch lights dim & decay lag!)
    this.bridgeClosed = false;

    // Draggable logistics coordinates on the island coast:
    // - bridges[i].x : where each bridge lands along the southern Hudson shore
    // - dockAnchorX  : center of the harbor dock piers along the waterfront
    // - originX/Y    : subtle ground civic origin point
    this.dockAnchorX = 19.5;
    this.dockSide = 1; // +1 = south harbor front (most visible to camera), -1 = north East River
    this.originX = 21.0;
    this.originY = 18.2;
    this.rockX = 21.0;
    this.rockY = 18.2;

    this.bridges = [];
    this.docks = [];
    this.stepCount = 0;
    this.simYear = START_YEAR;

    // Macro stats
    this.islandLandCells = 1;
    this.footprintRatio = 0; // Fraction of island urbanized (grows toward bounds BEFORE verticalizing!)
    this.totalPopulation = 0;
    this.totalCapacity = 0;
    this.maxSkyline = 0;

    this._buildIslandGeography();
    this.reset(true);
  }

  get flowSpeed() {
    return 0.04 + (this.rudderSpacing / 6.0) * 0.08;
  }

  get hubs() {
    return this.bridges;
  }

  // Smooth Manhattan-inspired elongated coastal island profile
  _islandProfile(gx) {
    const u = (gx - 8.0) / 56.0;
    if (u <= 0 || u >= 1) return { cy: this.ny * 0.5, halfW: 0 };

    const cy = this.ny * 0.5 + Math.sin(u * Math.PI * 1.65 - 0.45) * 1.35;
    const westTaper = Math.pow(Math.sin(Math.min(0.5, u) * Math.PI), 0.62);
    const eastTaper = Math.pow(Math.sin(Math.max(0.5, u) * Math.PI), 0.78);
    const baseW = 7.3 * Math.min(westTaper, eastTaper);
    const midBulge = 1.60 * Math.exp(-Math.pow((u - 0.48) / 0.24, 2));
    const covePinch = -0.70 * Math.exp(-Math.pow((u - 0.72) / 0.09, 2));
    const halfW = Math.max(0, baseW + midBulge + covePinch);
    return { cy, halfW };
  }

  clampToIsland(gx, gy) {
    const cx = Math.max(11.5, Math.min(this.nx - 11.5, gx));
    const prof = this._islandProfile(cx);
    const safeHalf = Math.max(1.2, prof.halfW - 1.35);
    const cy = Math.max(prof.cy - safeHalf, Math.min(prof.cy + safeHalf, gy));
    return { x: cx, y: cy };
  }

  _buildIslandGeography() {
    const { nx, ny, landMask, shoreFactor, elevation } = this;
    let landCount = 0;

    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const idx = y * nx + x;
        const { cy, halfW } = this._islandProfile(x);
        if (halfW <= 0.1) {
          landMask[idx] = 0;
          elevation[idx] = -1.0;
          continue;
        }
        const dy = Math.abs(y - cy);
        const signed = halfW - dy;
        if (signed > 0) {
          const edge = Math.min(1.0, signed / 1.4);
          landMask[idx] = edge;
          elevation[idx] = 0.12 + Math.min(1.0, signed / 4.5) * 0.35;
          if (edge > 0.35) landCount++;
        } else {
          landMask[idx] = 0;
          elevation[idx] = Math.max(-1.2, signed * 0.35);
        }
      }
    }
    this.islandLandCells = Math.max(1, landCount);

    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const idx = y * nx + x;
        if (landMask[idx] <= 0.05) {
          shoreFactor[idx] = 0;
          continue;
        }
        let landSum = 0;
        let tot = 0;
        for (let oy = -3; oy <= 3; oy++) {
          for (let ox = -3; ox <= 3; ox++) {
            const xx = x + ox;
            const yy = y + oy;
            if (xx >= 0 && xx < nx && yy >= 0 && yy < ny) {
              landSum += landMask[yy * nx + xx];
            }
            tot++;
          }
        }
        const openness = landSum / tot;
        shoreFactor[idx] = Math.max(0, Math.min(1, (0.95 - openness) * 1.9));
      }
    }
  }

  // Compute default bridge X positions along the island (leaving foreground West Harbor clear for Docks!)
  _defaultBridgeXs(count) {
    if (count === 1) return [27.5];
    if (count === 2) return [26.0, 42.5];
    return [25.0, 36.5, 48.0];
  }

  rebuildBridges(preserveExisting = true) {
    const count = Math.max(1, Math.min(3, Math.round(this.gridCount)));
    const xs = this._defaultBridgeXs(count);
    const prev = this.bridges;
    const rateTable = [1.0, 1.618, 0.724];
    const next = [];

    for (let i = 0; i < count; i++) {
      const bx = preserveExisting && i < prev.length ? prev[i].x : xs[i];
      const prof = this._islandProfile(bx);
      const yShore = prof.cy + prof.halfW - 0.6;
      const yLand = prof.cy + Math.max(0, prof.halfW - 2.2);

      let activity = 0.55;
      let strain = 0.15;
      let spec = 0.15;
      let momentum = 0.0;
      if (preserveExisting && i < prev.length) {
        activity = prev[i].activity;
        strain = prev[i].strain;
        spec = prev[i].spec;
        momentum = prev[i].momentum;
      }

      next.push({
        id: i,
        x: bx,
        y: yLand,
        yShore,
        naturalRate: rateTable[i % rateTable.length],
        activity,
        strain,
        spec,
        momentum,
        flowLoad: 0.4,       // Live commuter traffic load on this bridge (drives bridge traffic & congestion color)
        congestionLevel: 0,  // 0 = free-flowing, 1 = bottlenecked bridge jam!
        boomPulse: 0,
      });
    }

    this.bridges = next;
    if (this.bridges.length > 0) {
      this.originX = this.bridges[0].x;
      this.originY = this.bridges[0].y - 1.2;
      this.rockX = this.bridges[0].x;
      this.rockY = this.bridges[0].y;
    }
  }

  // Rebuild individual wooden/stone harbor finger-piers clustered cleanly around draggable dockAnchorX!
  rebuildDocks() {
    const count = Math.max(1, Math.min(8, Math.round(this.rudderSize)));
    const next = [];
    const anchor = Math.max(13.5, Math.min(54.5, this.dockAnchorX));
    const spacing = 1.32;
    const halfSpan = ((count - 1) * spacing) * 0.5;

    for (let i = 0; i < count; i++) {
      const dx = Math.max(11.0, Math.min(58.5, anchor - halfSpan + i * spacing));
      const prof = this._islandProfile(dx);
      const side = this.dockSide;
      const yShore = prof.cy + side * Math.max(1.8, prof.halfW - 0.35);
      next.push({
        id: i,
        x: dx,
        y: prof.cy + side * Math.max(0.5, prof.halfW - 1.8),
        yShore,
        side,
      });
    }
    this.docks = next;
  }

  // Drag a bridge landing cleanly along the island's southern river shore
  setBridgePos(index, gx) {
    if (index < 0 || index >= this.bridges.length) return;
    const bx = Math.max(13.5, Math.min(56.5, gx));
    const prof = this._islandProfile(bx);
    const br = this.bridges[index];
    br.x = bx;
    br.yShore = prof.cy + prof.halfW - 0.6;
    br.y = prof.cy + Math.max(0, prof.halfW - 2.2);
    if (index === 0) {
      this.originX = bx;
      this.originY = br.y - 1.2;
      this.rockX = bx;
      this.rockY = br.y;
    }
  }

  // Drag the Harbor Dock cluster cleanly along the island coastline (north or south shore!)
  setDockAnchorPos(gx, gy) {
    this.dockAnchorX = Math.max(13.5, Math.min(54.5, gx));
    const prof = this._islandProfile(this.dockAnchorX);
    if (gy !== undefined) {
      this.dockSide = gy < prof.cy ? -1 : 1;
    }
    this.rebuildDocks();
  }

  // Compatibility alias (e.g., relocating primary bridge landing)
  setRockPos(gx, gy) {
    this.setBridgePos(0, gx);
  }

  setParams(params, resetWorld = false) {
    const bridgesChanged = params.gridCount !== undefined && params.gridCount !== this.gridCount;
    const docksChanged = params.rudderSize !== undefined && params.rudderSize !== this.rudderSize;

    if (params.gridCount !== undefined) this.gridCount = params.gridCount;
    if (params.rudderSpacing !== undefined) this.rudderSpacing = params.rudderSpacing;
    if (params.rudderSize !== undefined) this.rudderSize = params.rudderSize;
    if (params.stiffness !== undefined) this.stiffness = params.stiffness;
    if (params.current !== undefined) this.current = params.current;
    if (params.flowAngle !== undefined) this.flowAngle = params.flowAngle;

    if (resetWorld) {
      this.reset(true);
    } else {
      if (bridgesChanged) this.rebuildBridges(true);
      if (docksChanged) this.rebuildDocks();
    }
  }

  // Start fresh at Year 1820 on a lush green island + tiny pioneer settlement around bridge/dock!
  reset(seedOutpost = true) {
    const {
      size,
      landMask,
      rural,
      pop,
      built,
      occupancy,
      vacancyYears,
      rent,
      rentVel,
      growth,
      access,
      resourceField,
    } = this;

    this.stepCount = 0;
    this.simYear = START_YEAR;
    this.bridgeClosed = false;
    this.dockAnchorX = 16.5;
    this.dockSide = 1; // Foreground South Street Seaport waterfront west of the bridges (zero occlusion!)

    this.rebuildBridges(false);
    this.rebuildDocks();

    for (let i = 0; i < size; i++) {
      rural[i] = landMask[i] > 0.15 ? 1.0 : 0.0;
      pop[i] = 0.0;
      built[i] = 0.0;
      occupancy[i] = 1.0;
      vacancyYears[i] = 0.0;
      rent[i] = 0.0;
      rentVel[i] = 0.0;
      growth[i] = 0.0;
      access[i] = 0.0;
      resourceField[i] = 0.0;
    }

    if (seedOutpost) {
      const dockFactor = this.rudderSize / 8.0;
      const laneFactor = this.rudderSpacing / 6.0;
      const eqAct = 0.36 + Math.pow(Math.max(0.1, dockFactor * laneFactor), 0.5) * 0.92;

      for (let i = 0; i < this.bridges.length; i++) {
        const br = this.bridges[i];
        br.activity = Math.max(0.28, eqAct * (0.72 + (i % 2) * 0.18));
        br.strain = eqAct * (0.48 + (i % 2) * 0.10);
        br.spec = 0.14 + i * 0.16;
        br.momentum = i === 0 ? 0.08 : -0.06;

        // Tiny pioneer outpost (radius ~2.4 cells) right at the bridgehead / civic origin
        const cx = br.x;
        const cy = br.y - 1.2;
        const r0 = 2.6;
        for (let y = Math.max(1, Math.floor(cy - r0)); y <= Math.min(this.ny - 2, Math.ceil(cy + r0)); y++) {
          for (let x = Math.max(1, Math.floor(cx - r0)); x <= Math.min(this.nx - 2, Math.ceil(cx + r0)); x++) {
            const idx = y * this.nx + x;
            if (landMask[idx] < 0.25) continue;
            const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
            const g = Math.exp(-d2 / 2.2);
            if (g > 0.14) {
              pop[idx] = Math.max(pop[idx], g * 0.24 * landMask[idx]);
              built[idx] = Math.max(built[idx], g * 0.18 * landMask[idx]);
              occupancy[idx] = 1.0;
              rural[idx] = Math.max(0.0, 1.0 - built[idx] * 2.5);
            }
          }
        }
      }
    }

    this._recomputeMacroStats();
  }

  // External Trade / Immigration Shockwave (e.g., Erie Canal opening or credit surge)
  injectDisturbance(cx, cy) {
    const { nx, ny, landMask, pop, rent } = this;
    const rad = 11.0;
    const invR2 = 1.0 / (rad * rad * 0.35);

    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const idx = y * nx + x;
        if (landMask[idx] < 0.2) continue;
        const dx = x - cx;
        const dy = y - cy;
        const g = Math.exp(-(dx * dx + dy * dy) * invR2);
        if (g > 0.02) {
          pop[idx] = Math.min(3.5, pop[idx] + g * 0.55);
          rent[idx] = Math.max(0.0, rent[idx] - g * 0.16);
        }
      }
    }

    for (let i = 0; i < this.bridges.length; i++) {
      const br = this.bridges[i];
      br.activity = Math.min(2.4, br.activity + 0.34 * (i % 2 === 0 ? 1 : -0.7));
      br.spec += 0.30;
      br.momentum += 0.24 * (i % 2 === 0 ? 1 : -1);
    }
  }

  // Smooth census probe reading for 2D Flow graph & 3D Phase Manifold
  sampleVy(gx, gy) {
    const { nx, ny, growth, landMask } = this;
    const cx = Math.max(2, Math.min(nx - 3, gx));
    const cy = Math.max(2, Math.min(ny - 3, gy));

    let sum = 0;
    let wSum = 0;
    const ix = Math.round(cx);
    const iy = Math.round(cy);
    for (let oy = -3; oy <= 3; oy++) {
      for (let ox = -3; ox <= 3; ox++) {
        const x = ix + ox;
        const y = iy + oy;
        if (x < 0 || x >= nx || y < 0 || y >= ny) continue;
        const idx = y * nx + x;
        const lm = landMask[idx];
        if (lm < 0.15) continue;
        const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        const w = Math.exp(-d2 / 4.2) * lm;
        sum += growth[idx] * w;
        wSum += w;
      }
    }
    if (wSum < 1e-4) return 0;
    return (sum / wSum) * 0.18;
  }

  // Neighborhood Population & Built Capacity sample at the Census Probe (for the Pop vs Cap 2D overlay!)
  samplePopCap(gx, gy) {
    const { nx, ny, pop, built, landMask } = this;
    const cx = Math.max(2, Math.min(nx - 3, gx));
    const cy = Math.max(2, Math.min(ny - 3, gy));

    let pSum = 0;
    let bSum = 0;
    let wSum = 0;
    const ix = Math.round(cx);
    const iy = Math.round(cy);
    for (let oy = -3; oy <= 3; oy++) {
      for (let ox = -3; ox <= 3; ox++) {
        const x = ix + ox;
        const y = iy + oy;
        if (x < 0 || x >= nx || y < 0 || y >= ny) continue;
        const idx = y * nx + x;
        const lm = landMask[idx];
        if (lm < 0.15) continue;
        const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        const w = Math.exp(-d2 / 4.2) * lm;
        pSum += pop[idx] * w;
        bSum += built[idx] * w;
        wSum += w;
      }
    }
    if (wSum < 1e-4) return { pop: 0, cap: 0 };
    return { pop: pSum / wSum, cap: bSum / wSum };
  }

  _recomputeMacroStats() {
    let sumP = 0;
    let sumC = 0;
    let foot = 0;
    let maxH = 0;
    for (let i = 0; i < this.size; i++) {
      if (this.landMask[i] > 0.35) {
        sumP += this.pop[i];
        sumC += this.built[i];
        if (this.built[i] > 0.12) foot++;
        if (this.built[i] > maxH) maxH = this.built[i];
      }
    }
    this.totalPopulation = sumP;
    this.totalCapacity = sumC;
    this.footprintRatio = foot / this.islandLandCells;
    this.maxSkyline = maxH;
  }

  step() {
    const {
      nx,
      ny,
      landMask,
      shoreFactor,
      rural,
      pop,
      popNext,
      built,
      occupancy,
      vacancyYears,
      rent,
      rentVel,
      growth,
      access,
      resourceField,
      bridges,
      docks,
    } = this;

    this.stepCount++;
    this.simYear += DT_YEAR;

    // Normalize the 6 physical urban knobs cleanly:
    const lanes = this.rudderSpacing;                       // 1.0 .. 6.0 lanes
    const laneNorm = Math.max(0.12, Math.min(1.0, lanes / 6.0));
    const bridgeOpenMul = this.bridgeClosed ? 0.12 : 1.0;
    const bridgeConductance = laneNorm * bridgeOpenMul;

    const dockCount = Math.max(1, Math.min(8, Math.round(this.rudderSize)));
    const resourceNorm = dockCount / 8.0;                   // 0.125 .. 1.0 (from Docks & Boats!)

    const buildLagYears = Math.max(0.8, this.stiffness);    // 1.0 .. 8.0 years
    const buildLagNorm = Math.max(0.0, Math.min(1.0, (buildLagYears - 1.0) / 7.0));

    const decayLagYears = Math.max(1.5, this.current);      // 2.0 .. 25.0 years (Glaeser-Gyourko durability!)
    const congestion = Math.max(0.15, Math.min(1.0, this.flowAngle));

    const nBridges = bridges.length;

    // -------------------------------------------------------------------------
    // 1. COUPLED BRIDGE + DOCK LOGISTICS CYCLE (~18-Year Kuznets Building Cycle!)
    //    Cobb-Douglas complementarity: urban economic pull requires BOTH
    //    People/Commerce conductance (Bridges) AND Resources (Docks & Boats)!
    // -------------------------------------------------------------------------
    const effectiveTrade = Math.pow(Math.max(0.04, bridgeConductance * resourceNorm), 0.52);
    const eqAct = 0.24 + effectiveTrade * 1.12;

    // Hopf bifurcation driven by high bridge/dock throughput + construction lag + congestion back-pressure!
    // Calibrated so:
    // - Narrow bridge / few docks (Frontier Town) -> damped Fixed Point!
    // - Wide bridge + strong docks + multi-year Build Lag (Boom-Bust) -> ~18-year Kuznets Periodic Orbit!
    // - 2 Bridges (Twin Crossings) -> incommensurate Quasi-Periodic Torus!
    // - 3 Bridges + fast Build Lag + high Congestion (Speculative) -> Chaotic Lorenz Boom-Crash!
    const hopfDrive = effectiveTrade * 1.28 + congestion * 0.88 - 1.18;
    // Period calibration: 18-year Kuznets cycle = 18 / 0.012 = 1500 steps -> angular freq ~ 2*pi/1500 = 0.0042 rad/step
    // Slightly brisker (~16-18 yrs) at shorter build lag, stately (~18-22 yrs) at longer build lag!
    const kuznetsFreq = (2 * Math.PI) / ((13.5 + buildLagYears * 1.15) / DT_YEAR);
    const specDrive = Math.max(0.0, (0.36 - buildLagNorm) * 2.8) * effectiveTrade * congestion;

    const prevAct = bridges.map((b) => b.activity);
    const prevStr = bridges.map((b) => b.strain);
    const prevSpec = bridges.map((b) => b.spec);

    for (let i = 0; i < nBridges; i++) {
      const br = bridges[i];
      const x = br.activity - eqAct;
      const y = br.strain - eqAct * 0.62;
      const z = br.spec;

      let rivalX = 0;
      let rivalY = 0;
      let rivalZ = 0;
      for (let j = 0; j < nBridges; j++) {
        if (i === j) continue;
        const dist = Math.abs(br.x - bridges[j].x) + 3.0;
        const coup = Math.exp(-dist / 24.0);
        const xj = prevAct[j] - eqAct;
        const yj = prevStr[j] - eqAct * 0.62;
        const zj = prevSpec[j];
        rivalX += coup * (-0.09 * xj + 0.11 * yj);
        rivalY += coup * (0.07 * xj - 0.06 * yj);
        if (specDrive > 0.08) {
          rivalZ += coup * (0.42 * xj * xj - 0.25 * (zj - z));
        }
      }

      const wFreq = kuznetsFreq * br.naturalRate;
      let dx = 0;
      let dy = 0;
      let dz = 0;

      if (specDrive > 0.18 && nBridges >= 3 && !this.bridgeClosed) {
        // 3D Lorenz-Minsky speculative real-estate boom-crash strange attractor
        const scaleL = 30.0;
        let sx = (br.activity - 1.15) * scaleL;
        let sy = (br.strain - 1.15) * scaleL;
        let sz = z;
        const dtL = 0.0085 * (0.88 + 0.34 * br.naturalRate);
        const sigma = 10.0;
        const rhoL = 28.5 + specDrive * 4.5;
        const beta = 8.0 / 3.0;

        for (let sub = 0; sub < 2; sub++) {
          const dsx = (sigma * (sy - sx) + rivalX * 14.0) * dtL;
          const dsy = (sx * (rhoL - sz) - sy + rivalY * 14.0) * dtL;
          const dsz = (sx * sy - beta * sz + rivalZ * 3.5) * dtL;
          sx += dsx;
          sy += dsy;
          sz = Math.max(0.01, Math.min(60.0, sz + dsz));
        }
        dx = 1.15 + sx / scaleL - br.activity;
        dy = 1.15 + sy / scaleL - br.strain;
        dz = sz - z;
      } else {
        const r2 = x * x + y * y;
        const mu =
          hopfDrive > 0 && !this.bridgeClosed
            ? hopfDrive * (0.011 + buildLagNorm * 0.010)
            : hopfDrive * 0.025 - 0.012;
        const sat = 0.042 + (1.0 - effectiveTrade) * 0.024;

        dx = (mu - sat * r2) * x - wFreq * y + wFreq * rivalX;
        dy = wFreq * x + (mu * 0.85 - sat * 0.90 * r2) * y + wFreq * rivalY;
        dz = (0.14 - z) * 0.04;
      }

      dx += br.momentum * 0.02;
      br.momentum *= 0.975;

      br.activity = Math.max(0.08, Math.min(2.45, br.activity + dx));
      br.strain = Math.max(0.02, Math.min(2.45, br.strain + dy));
      br.spec = Math.max(0.01, Math.min(60.0, br.spec + dz));
      br.boomPulse = Math.max(-1.0, Math.min(1.0, (br.activity - eqAct) * 1.8));

      // Bridge live flow & congestion indicator (narrow bridge under high resource demand jams up!)
      const demandLoad = (0.35 + resourceNorm * 0.95) * (0.5 + br.activity * 0.5);
      const capLoad = Math.max(0.10, bridgeConductance * 1.15);
      br.flowLoad = Math.min(1.0, demandLoad * bridgeOpenMul);
      br.congestionLevel = Math.max(0.0, Math.min(1.0, (demandLoad / capLoad - 0.65) * 0.95));
    }

    // -------------------------------------------------------------------------
    // 2. SPATIAL ACCESS (BRIDGES) + RESOURCE SUPPLY FIELD (DOCKS) ACROSS ISLAND
    // -------------------------------------------------------------------------
    // Wide bridges & broad road networks reach further horizontally across the island!
    const bridgeReach = 8.5 + laneNorm * 14.5;
    const invBr2 = 1.0 / (2.0 * bridgeReach * bridgeReach);
    const dockReach = 14.0 + resourceNorm * 16.0;
    const invDk2 = 1.0 / (2.0 * dockReach * dockReach);

    for (let y = 1; y < ny - 1; y++) {
      const row = y * nx;
      for (let x = 1; x < nx - 1; x++) {
        const idx = row + x;
        const lm = landMask[idx];
        if (lm < 0.08) {
          access[idx] = 0;
          resourceField[idx] = 0;
          continue;
        }

        // Population & commerce inflow field from active Bridges
        let brAcc = 0;
        for (let bIdx = 0; bIdx < nBridges; bIdx++) {
          const br = bridges[bIdx];
          const dx = x - br.x;
          const dy = y - br.y;
          const d2 = dx * dx + dy * dy;
          const core = Math.exp(-d2 / (18.0 + laneNorm * 22.0));
          const skirt = Math.exp(-d2 * invBr2);
          brAcc += br.activity * (0.42 * core + 0.58 * skirt);
        }

        // Resource inflow field from active Harbor Docks (scales with dock count!)
        let resSum = 0;
        for (let dIdx = 0; dIdx < docks.length; dIdx++) {
          const dk = docks[dIdx];
          const dx = x - dk.x;
          const dy = y - dk.y;
          const d2 = dx * dx + dy * dy;
          resSum += Math.exp(-d2 * invDk2);
        }
        // Normalize smoothly so 1 dock = sparse supply (~0.24), 8 docks = abundant harbor supply (~1.35)
        const resVal = (resSum / (2.6 + docks.length * 0.42)) * (0.35 + resourceNorm * 1.15);

        access[idx] = brAcc * (0.35 + bridgeConductance * 0.95) * lm;
        resourceField[idx] = resVal * lm;
      }
    }

    // -------------------------------------------------------------------------
    // 3. STRICT "GROW TO BOUNDS FIRST, THEN GROW UP" + GLAESER-GYOURKO DECAY LAG
    //    Historical pace: ~40-50 simulated years (1820->1865) to spread horizontally
    //    out to the island's river bounds, then ~40 years (1865->1905) to rise
    //    vertically into Manhattan skyscrapers!
    // -------------------------------------------------------------------------
    const sprawlDiff = DT_YEAR * (0.38 + bridgeConductance * 1.15);
    const constructRate = DT_YEAR / (buildLagYears * 0.72);
    const demolishRate = DT_YEAR / (decayLagYears * 0.50);
    const rentAdapt = DT_YEAR / (1.4 + buildLagYears * 0.60);

    // Island-wide bounds saturation: strictly keeps island low-rise cottages & brick rowhouses
    // until horizontal sprawl has filled >= 65% of buildable land!
    const islandSaturated = Math.max(0.0, Math.min(1.0, (this.footprintRatio - 0.62) / 0.28));

    for (let y = 1; y < ny - 1; y++) {
      const row = y * nx;
      for (let x = 1; x < nx - 1; x++) {
        const idx = row + x;
        const lm = landMask[idx];
        if (lm < 0.15) {
          popNext[idx] = 0;
          built[idx] = 0;
          occupancy[idx] = 1.0;
          vacancyYears[idx] = 0;
          rent[idx] = 0;
          growth[idx] = 0;
          continue;
        }

        const p = pop[idx];
        const b = built[idx];
        const r = rent[idx];

        const lmL = landMask[idx - 1];
        const lmR = landMask[idx + 1];
        const lmD = landMask[idx - nx];
        const lmU = landMask[idx + nx];
        const wLand = lmL + lmR + lmD + lmU + 1e-4;
        const avgNeighborPop =
          (pop[idx - 1] * lmL + pop[idx + 1] * lmR + pop[idx - nx] * lmD + pop[idx + nx] * lmU) /
          wLand;
        const avgNeighborBuilt =
          (built[idx - 1] * lmL +
            built[idx + 1] * lmR +
            built[idx - nx] * lmD +
            built[idx + nx] * lmU) /
          wLand;

        const nFilled =
          ((built[idx - 1] > 0.22 ? lmL : 0) +
            (built[idx + 1] > 0.22 ? lmR : 0) +
            (built[idx - nx] > 0.22 ? lmD : 0) +
            (built[idx + nx] > 0.22 ? lmU : 0)) /
          wLand;

        // Cobb-Douglas synergy: Bridges (people/commerce) * Docks (resources/materials)!
        const cobbDouglas = Math.pow(
          Math.max(0.0, access[idx] * (0.26 + resourceField[idx] * 1.28)),
          0.62
        );
        const agglom = (0.34 * p + 0.26 * avgNeighborBuilt) / (0.45 + 0.34 * p);

        const crowdingCap = 1.05 + (1.0 - congestion) * 1.35 + (1.0 - shoreFactor[idx]) * 0.25;
        // Scale population ceiling upward once vertical skyscrapers unlock so Pop & Cap share the exact same scale!
        const localBoundsHit = Math.max(0.0, Math.min(1.0, (nFilled - 0.65) / 0.32));
        const verticalUnlock = localBoundsHit * islandSaturated * (0.55 + shoreFactor[idx] * 0.65);
        const maxLocalCap = 0.62 + Math.min(1.0, verticalUnlock) * 2.65;

        const rawDesired = Math.max(
          0.0,
          (cobbDouglas * (0.98 + agglom * 0.85) - r * (0.45 + congestion * 0.78)) * lm
        );
        // While horizontal land is still open, excess demand spills outward rather than stacking vertically
        const desiredPop = Math.min(maxLocalCap * 1.15, rawDesired * (0.72 + Math.min(1.0, verticalUnlock) * 0.85));

        // Organic frontier crawl across the island (~40 yrs to fill from West Harbor to East Point!)
        const frontier = avgNeighborBuilt > 0.14 || (access[idx] > 0.42 && b > 0.04) ? 1.0 : 0.0;
        const popRate = DT_YEAR * (0.28 + bridgeConductance * 0.85);

        let pNew = p + (desiredPop * frontier - p) * popRate;
        // Horizontal urban crawl onto adjacent green island parcels
        const horizontalBias = 1.45 - islandSaturated * 0.65;
        pNew += (avgNeighborPop - p) * sprawlDiff * horizontalBias * (avgNeighborPop > 0.12 ? 1.0 : 0.18);

        if (cobbDouglas < 0.18 && pNew > 0.005) {
          pNew *= 1.0 - DT_YEAR * 0.42;
        }
        pNew = Math.max(0.0, Math.min(3.4, pNew));
        popNext[idx] = pNew;

        // Target physical building capacity matches Pop 1-to-1 (capped strictly horizontally until bounds are hit!)
        const targetBuilt = Math.min(maxLocalCap, pNew);

        // GLAESER & GYOURKO (2005) ASYMMETRIC DURABLE HOUSING + DECAY LAG:
        // Buildings go up with Build Lag, dim lights smoothly when Pop < Cap,
        // hold physical height intact for Decay Lag years, then slowly shrink!
        let bNew = b;
        if (targetBuilt >= b - 0.015) {
          bNew = Math.min(3.4, b + (targetBuilt - b) * constructRate);
          vacancyYears[idx] = Math.max(0.0, vacancyYears[idx] - DT_YEAR * 2.5);
        } else {
          const occNow = b > 0.08 ? pNew / b : 1.0;
          if (occNow < 0.86) {
            vacancyYears[idx] = Math.min(decayLagYears * 2.5, vacancyYears[idx] + DT_YEAR);
          } else {
            vacancyYears[idx] = Math.max(0.0, vacancyYears[idx] - DT_YEAR * 0.5);
          }

          if (vacancyYears[idx] >= decayLagYears) {
            const decayRamp = Math.min(
              1.0,
              (vacancyYears[idx] - decayLagYears) / Math.max(1.5, decayLagYears * 0.45)
            );
            bNew = Math.max(0.0, b + (targetBuilt - b) * demolishRate * (0.25 + 0.75 * decayRamp));
          } else {
            // Durable holding period during Decay Lag: buildings remain standing while lights stay dim!
            bNew = Math.max(0.0, b + (targetBuilt - b) * demolishRate * 0.012);
          }
        }
        built[idx] = bNew;

        // Calm, low-pass filtered occupancy ratio (0 = darkened empty shell, 1 = warmly lit full building)
        const rawOcc = bNew > 0.06 ? Math.max(0.0, Math.min(1.25, pNew / bNew)) : 1.0;
        occupancy[idx] = occupancy[idx] * 0.965 + rawOcc * 0.035;

        // Rural farmland & forest cover clears on horizontal sprawl and regrows once decayed lots clear
        if (bNew > 0.08) {
          rural[idx] = Math.max(0.0, rural[idx] - 0.015 * (bNew + 0.2));
        } else {
          rural[idx] = Math.min(1.0, rural[idx] + 0.005);
        }

        // Lagged land rent & crowding friction
        const strainTarget =
          (Math.pow(pNew / crowdingCap, 1.4) * 0.70 + bNew * 0.25 + avgNeighborPop * 0.20) *
          (0.32 + congestion * 1.02) *
          (1.0 + shoreFactor[idx] * 0.28);
        const rAcc =
          (strainTarget - r) * rentAdapt * 0.85 - rentVel[idx] * (0.20 + (1.0 - buildLagNorm) * 0.18);
        rentVel[idx] += rAcc;
        rent[idx] = Math.max(
          0.0,
          Math.min(3.0, r + rentVel[idx] * 0.35 + (strainTarget - r) * rentAdapt * 0.50)
        );

        // Zero-at-equilibrium local Net Population Flow for 2D Flow graph & 3D Manifold!
        const popFlow = (pNew - p) * 44.0 + (pNew - bNew) * 0.24 * (bNew > 0.08 ? 1.0 : 0.4);
        growth[idx] = growth[idx] * 0.92 + popFlow * 0.08;
      }
    }

    for (let i = 0; i < this.size; i++) {
      pop[i] = popNext[i];
    }

    if ((this.stepCount & 15) === 0) {
      this._recomputeMacroStats();
    }
  }
}
