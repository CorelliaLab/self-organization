// LA I-405 Freeway Phantom Traffic Jam & Zipper-Merge Simulator
// -----------------------------------------------------------------------------
// Implements a delayed-reaction Intelligent Driver Model (IDM + Bando OV lag)
// across a 4-lane periodic freeway corridor with a real curving right-side on-ramp.
//
// Emergent phenomena demonstrated:
// 1. Free Flow (Fixed Point): Low density / crisp reaction time -> disturbances damp out.
// 2. Phantom Traffic Jam (Limit Cycle): Above critical density + human reaction delay,
//    a single 1.4-second brake tap amplifies into a self-sustaining backward-traveling
//    stop-and-go shockwave ("jamiton") with completely empty free asphalt ahead of it!
// 3. Bad vs. Cooperative Zipper Merge: Merging ramp vehicles either slot cleanly 1-for-1
//    or force harsh braking cascades across all 4 lanes.
// 4. Sun Glare & Fender Bender: Localized optical slowdown or lane-0 obstruction that
//    sheds persistent backward-propagating traffic waves.

export const ROAD_LEN = 72.0;        // Periodic freeway loop length (world units)
export const NUM_LANES = 4;          // Lanes 0 (top/outer merge lane) .. 3 (inner fast lane)
export const CAR_LEN = 1.48;         // Longitudinal bumper-to-bumper car length
export const MERGE_X = 43.0;         // Longitudinal x where curved on-ramp joins Lane 0 (world x = +7)
export const RAMP_LEN = 22.0;        // Travel distance along curved on-ramp
const HIST_LEN = 72;                 // Reaction-delay ring buffer (~2.1s at dt=0.03s)

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapX(x) {
  let r = x % ROAD_LEN;
  if (r < 0) r += ROAD_LEN;
  return r;
}

function forwardDist(fromX, toX) {
  let d = toX - fromX;
  if (d < 0) d += ROAD_LEN;
  return d;
}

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

// Convert internal longitudinal speed (world units / sec) to intuitive LA freeway mph
// Nominal 9.2 units/s corresponds to 65 mph (realistic helicopter-scale ~3 m/unit).
export const UNITS_TO_MPH = 65.0 / 9.2;
const MPH_TO_UNITS = 1.0 / UNITS_TO_MPH;

export class TrafficSim {
  constructor() {
    // Grid compatibility for main.js probe & drag conventions
    this.nx = 72;
    this.ny = 36;

    // 6 slider-mapped parameters (compatible with main.js slider names)
    this.gridCount = 60;      // Density: total active mainline cars (16..88)
    this.rudderSpacing = 0.85; // Reaction Lag tau (0.15..1.40 s)
    this.rudderSize = 35;      // Merge Flow (0..100%)
    this.stiffness = 75;       // Zipper Skill (0..100%)
    this.current = 65;         // Speed Limit (45..75 mph)
    this.flowAngle = 0.58;     // Caution / braking reactivity (0.20..1.00)

    // Interactive roadway events
    this.glareOn = false;
    this.glareX = 46.0;        // World x = +10 along freeway (draggable!)
    this.glareHalfWidth = 5.4;

    this.wreckActive = false;
    this.wreckX = 48.0;        // Lane 0 stalled fender bender (draggable!)
    this.wreckLane = 0;

    // Active temporary brake-tap car highlight
    this.brakeTapCarId = -1;
    this.brakeTapTimer = 0;
    this.brakeTapX = 44.0;

    // Simulation state
    this.dt = 0.028;
    this.time = 0;
    this._rng = mulberry32(4051962);
    this._nextCarId = 1;

    this.cars = [];
    this.rampCars = [];
    this.rampSpawnAccum = 0;

    // Smoothed probe metrics
    this.probeX = 24.0; // world x = -12 (left-center so approaching waves from right are super visible!)
    this.probeSpeedMph = 65.0;
    this.probeBrakeFrac = 0.0;
    this.meanSpeedMph = 65.0;
    this._probeSpeedSmooth = 65.0;
    this._probeVySmooth = 0.0;
    this._baselineSpeed = 52.0;

    // Spatial lane speed field (36 bins along ROAD_LEN) for shockwave front telemetry
    this.speedBins = new Float32Array(36);

    this.reset(true);
  }

  _makeCar(lane, x, speed, colorIdx, typeIdx) {
    const gapHist = new Float32Array(HIST_LEN);
    const dvHist = new Float32Array(HIST_LEN);
    gapHist.fill(10.0);
    dvHist.fill(0.0);
    return {
      id: this._nextCarId++,
      lane,
      visualLane: lane,
      x: wrapX(x),
      v: speed,
      a: 0,
      brake: 0,           // 0..1 brake-light intensity
      brakeTap: 0,        // Remaining manual brake-tap seconds
      mergeCooldown: 0,   // Seconds before next lane shift
      glareFactor: 0,     // 0..1 inside sun glare beam
      colorIdx,
      typeIdx,            // 0 = compact sedan, 1 = hatchback/SUV, 2 = white delivery van
      histHead: 0,
      gapHist,
      dvHist,
      vBias: 0.96 + (this._rng() - 0.5) * 0.08, // Subtle realistic individual speed variation
    };
  }

  reset(clearHistory = true) {
    this.time = 0;
    this._rng = mulberry32(4051962);
    this.cars = [];
    this.rampCars = [];
    this.rampSpawnAccum = 0;
    this.brakeTapCarId = -1;
    this.brakeTapTimer = 0;

    const total = clamp(Math.round(this.gridCount), 16, 88);
    const v0 = this.current * MPH_TO_UNITS;

    for (let i = 0; i < total; i++) {
      const lane = i % NUM_LANES;
      const idxInLane = Math.floor(i / NUM_LANES);
      const laneCount = Math.ceil((total - lane) / NUM_LANES);
      const spacing = ROAD_LEN / Math.max(1, laneCount);
      // Stagger lanes naturally so cars start cleanly separated in smooth free flow
      const x = wrapX(idxInLane * spacing + lane * (spacing * 0.27) + (this._rng() - 0.5) * 0.35);
      const colorIdx = Math.floor(this._rng() * 8);
      const typeRoll = this._rng();
      const typeIdx = typeRoll > 0.88 ? 2 : typeRoll > 0.52 ? 1 : 0;
      const car = this._makeCar(lane, x, v0 * 0.94, colorIdx, typeIdx);
      const initGap = Math.max(1.2, spacing - CAR_LEN);
      car.gapHist.fill(initGap);
      this.cars.push(car);
    }

    if (clearHistory) {
      this._probeSpeedSmooth = this.current;
      this.probeSpeedMph = this.current;
      this._probeVySmooth = 0;
      this._baselineSpeed = this.current * 0.72;
    }
  }

  setParams(params = {}, resetState = false) {
    const prevCount = this.gridCount;
    if (params.gridCount !== undefined) this.gridCount = clamp(Math.round(params.gridCount), 16, 88);
    if (params.rudderSpacing !== undefined) this.rudderSpacing = clamp(params.rudderSpacing, 0.15, 1.40);
    if (params.rudderSize !== undefined) this.rudderSize = clamp(params.rudderSize, 0, 100);
    if (params.stiffness !== undefined) this.stiffness = clamp(params.stiffness, 0, 100);
    if (params.current !== undefined) this.current = clamp(params.current, 45, 75);
    if (params.flowAngle !== undefined) this.flowAngle = clamp(params.flowAngle, 0.20, 1.00);

    if (params.glareOn !== undefined) this.glareOn = Boolean(params.glareOn);
    if (params.glareXFrac !== undefined) this.glareX = clamp(params.glareXFrac, 0.15, 0.85) * ROAD_LEN;
    if (params.wreckActive !== undefined) this.wreckActive = Boolean(params.wreckActive);
    if (params.wreckXFrac !== undefined) this.wreckX = clamp(params.wreckXFrac, 0.15, 0.85) * ROAD_LEN;

    if (resetState) {
      this.reset(true);
      if (params.seedPhantomWave) {
        this._seedCleanPhantomWave();
      }
    } else if (this.gridCount !== prevCount) {
      this._reconcileCarCount();
    }
  }

  // Smoothly add or remove mainline vehicles when the user slides Density live
  _reconcileCarCount() {
    const target = clamp(Math.round(this.gridCount), 16, 88);
    const v0 = this.current * MPH_TO_UNITS;

    while (this.cars.length > target) {
      // Remove a car from the most crowded lane
      const counts = [0, 0, 0, 0];
      for (const c of this.cars) counts[c.lane]++;
      let maxLane = 0;
      for (let l = 1; l < NUM_LANES; l++) if (counts[l] > counts[maxLane]) maxLane = l;
      const idx = this.cars.findIndex((c) => c.lane === maxLane);
      if (idx >= 0) this.cars.splice(idx, 1);
      else this.cars.pop();
    }

    while (this.cars.length < target) {
      // Insert into the largest open gap across all 4 lanes
      let bestLane = 0;
      let bestMidX = 10;
      let bestGap = -1;
      for (let l = 0; l < NUM_LANES; l++) {
        const laneCars = this.cars.filter((c) => c.lane === l).sort((a, b) => a.x - b.x);
        if (laneCars.length === 0) {
          bestLane = l;
          bestMidX = ROAD_LEN * 0.5;
          bestGap = ROAD_LEN;
          break;
        }
        for (let i = 0; i < laneCars.length; i++) {
          const cur = laneCars[i];
          const nxt = laneCars[(i + 1) % laneCars.length];
          const gap = forwardDist(cur.x, nxt.x);
          if (gap > bestGap) {
            bestGap = gap;
            bestLane = l;
            bestMidX = wrapX(cur.x + gap * 0.5);
          }
        }
      }
      const colorIdx = Math.floor(this._rng() * 8);
      const typeIdx = this._rng() > 0.88 ? 2 : this._rng() > 0.52 ? 1 : 0;
      const car = this._makeCar(bestLane, bestMidX, v0 * 0.72, colorIdx, typeIdx);
      car.gapHist.fill(Math.max(1.5, bestGap * 0.5 - CAR_LEN));
      this.cars.push(car);
    }
  }

  // Seed a clean, single brief brake-tap shock so Phantom Jam preset reveals a pure backward wave
  _seedCleanPhantomWave() {
    const center = 44.0;
    for (const c of this.cars) {
      const distBack = forwardDist(c.x, center);
      if (distBack < 12.0) {
        const strength = Math.sin((distBack / 12.0) * Math.PI);
        c.v *= 1.0 - strength * 0.82;
        c.brake = strength * 0.9;
      }
    }
  }

  toggleGlare() {
    this.glareOn = !this.glareOn;
  }

  toggleWreck() {
    this.wreckActive = !this.wreckActive;
    if (this.wreckActive) {
      this.wreckX = 48.0;
    }
  }

  setGlareX(xWorld) {
    // xWorld in [-30, +30] -> sim x in [6, 66]
    this.glareX = clamp(xWorld + ROAD_LEN * 0.5, 8.0, ROAD_LEN - 8.0);
  }

  setWreckX(xWorld) {
    this.wreckX = clamp(xWorld + ROAD_LEN * 0.5, 8.0, ROAD_LEN - 8.0);
  }

  // Trigger a single driver's 1.4-second brake tap (the classic phantom-jam spark!)
  injectDisturbance(gx = 46, _gy = 18) {
    const targetX = clamp((gx / this.nx) * ROAD_LEN, 6, ROAD_LEN - 6);
    // Tap a lead car across 2 central lanes briefly so the wave kicks off visibly, then vanishes!
    for (let lane = 1; lane <= 2; lane++) {
      let best = null;
      let bestDist = 1e9;
      for (const c of this.cars) {
        if (c.lane !== lane) continue;
        const d = Math.min(forwardDist(c.x, targetX), forwardDist(targetX, c.x));
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      if (best) {
        best.brakeTap = 1.45;
        if (lane === 1) {
          this.brakeTapCarId = best.id;
          this.brakeTapTimer = 1.6;
          this.brakeTapX = best.x;
        }
      }
    }
  }

  step() {
    const dt = this.dt;
    this.time += dt;

    if (this.brakeTapTimer > 0) {
      this.brakeTapTimer = Math.max(0, this.brakeTapTimer - dt);
    }

    const v0Base = this.current * MPH_TO_UNITS; // desired free-flow speed (units/s)
    const tau = this.rudderSpacing;             // reaction delay (0.15..1.40 s)
    const delaySteps = clamp(Math.round(tau / dt), 2, HIST_LEN - 2);
    const caution = this.flowAngle;             // 0.20..1.00 braking reactivity
    const zipperSkill = this.stiffness / 100.0; // 0..1 cooperative zipper merge
    const mergeRate = this.rudderSize / 100.0;  // 0..1 on-ramp flow

    // 1. Group & sort mainline cars per lane
    const lanes = [[], [], [], []];
    for (const c of this.cars) {
      lanes[c.lane].push(c);
    }
    for (let l = 0; l < NUM_LANES; l++) {
      lanes[l].sort((a, b) => a.x - b.x);
    }

    // 2. Spawn & advance curved on-ramp vehicles feeding into Lane 0 at MERGE_X
    if (mergeRate > 0.02) {
      this.rampSpawnAccum += dt * (0.14 + mergeRate * 0.72);
      const rampClear =
        this.rampCars.length < 5 &&
        this.rampCars.every((rc) => rc.s > 3.6);
      if (this.rampSpawnAccum >= 1.0 && rampClear) {
        this.rampSpawnAccum = 0;
        this.rampCars.push({
          id: this._nextCarId++,
          s: 0.0, // 0 = ramp top entry .. RAMP_LEN = merge nose at MERGE_X
          v: v0Base * (0.58 + zipperSkill * 0.30),
          brake: 0,
          waiting: 0,
          colorIdx: Math.floor(this._rng() * 8),
          typeIdx: this._rng() > 0.7 ? 1 : 0,
        });
      }
    } else if (this.rampCars.length > 0 && this.rampCars[0].s < 1.0) {
      // Let existing ramp cars finish merging cleanly
      this.rampSpawnAccum = 0;
    }

    // Sort ramp cars front-to-back (descending s)
    this.rampCars.sort((a, b) => b.s - a.s);

    // Check if an on-ramp car is right at the merge nose
    let activeRampMerger = null;
    for (let i = 0; i < this.rampCars.length; i++) {
      const rc = this.rampCars[i];
      const leadGap = i === 0 ? 99.0 : this.rampCars[i - 1].s - rc.s - CAR_LEN;
      const distToNose = RAMP_LEN - rc.s;
      let targetV = v0Base * (0.55 + zipperSkill * 0.35);

      if (leadGap < 2.2) {
        targetV = Math.min(targetV, Math.max(0, (leadGap - 0.6) * 3.5));
      }

      if (distToNose < 4.5) {
        activeRampMerger = rc;
        // Evaluate gap in Lane 0 around MERGE_X
        let minFwd = 99.0;
        let minBack = 99.0;
        let backCar = null;
        for (const mc of lanes[0]) {
          const df = forwardDist(MERGE_X, mc.x);
          const db = forwardDist(mc.x, MERGE_X);
          if (df < minFwd) minFwd = df;
          if (db < minBack) {
            minBack = db;
            backCar = mc;
          }
        }

        const safeMinFwd = CAR_LEN + 0.55 + zipperSkill * 0.75;
        const safeMinBack = CAR_LEN + 0.35 + zipperSkill * 0.85;
        const canMergeSmooth = minFwd > safeMinFwd && minBack > safeMinBack;
        const forceCutIn = zipperSkill < 0.45 && distToNose < 1.1 && rc.waiting > 0.32 && minFwd > CAR_LEN + 0.25 && minBack > CAR_LEN + 0.12;

        if (distToNose < 1.35 && (canMergeSmooth || forceCutIn)) {
          // Execute merge onto Lane 0!
          // Keep total fleet bounded by recycling the farthest downstream free car on Lane 0 if over budget
          const mergedSpeed = forceCutIn
            ? Math.max(1.2, v0Base * (0.28 + zipperSkill * 0.35))
            : backCar
              ? clamp(backCar.v * 0.94, 1.5, v0Base * 0.92)
              : v0Base * 0.82;

          const newCar = this._makeCar(0, wrapX(MERGE_X + 0.25), mergedSpeed, rc.colorIdx, rc.typeIdx);
          newCar.visualLane = -0.78; // Smoothly eases laterally from on-ramp into Lane 0!
          newCar.mergeCooldown = 2.0;
          newCar.gapHist.fill(Math.max(0.8, minFwd - CAR_LEN));
          this.cars.push(newCar);
          lanes[0].push(newCar);
          lanes[0].sort((a, b) => a.x - b.x);

          // Bad zipper merge: sudden cut-in forces the trailing Lane 0 car to slam its brakes!
          if (!canMergeSmooth || zipperSkill < 0.42) {
            const jolt = 1.0 - zipperSkill;
            if (backCar) {
              backCar.v *= 1.0 - jolt * 0.62;
              backCar.brake = Math.max(backCar.brake, 0.85 * jolt);
            }
          }

          // Recycle one mainline car far upstream if we exceed target density + small merge buffer
          const maxFleet = clamp(Math.round(this.gridCount), 16, 88) + 2;
          if (this.cars.length > maxFleet) {
            let farIdx = -1;
            let bestScore = -1;
            for (let k = 0; k < this.cars.length; k++) {
              const cand = this.cars[k];
              if (cand.id === newCar.id || cand.brakeTap > 0) continue;
              // Prefer recycling near the misty wrap boundary x ≈ 0 / ROAD_LEN
              const edgeDist = Math.min(cand.x, ROAD_LEN - cand.x);
              const score = 10.0 - edgeDist + (cand.v > v0Base * 0.6 ? 4.0 : 0.0);
              if (score > bestScore) {
                bestScore = score;
                farIdx = k;
              }
            }
            if (farIdx >= 0) this.cars.splice(farIdx, 1);
          }

          this.rampCars.splice(i, 1);
          i--;
          continue;
        } else if (distToNose < 1.6) {
          // Wait at merge nose if blocked
          targetV = 0.2;
          rc.waiting += dt;
        }
      }

      const acc = clamp((targetV - rc.v) * 2.6, -9.5, 4.2);
      rc.v = Math.max(0, rc.v + acc * dt);
      rc.s = Math.min(RAMP_LEN - 0.15, rc.s + rc.v * dt);
      rc.brake += ((acc < -0.9 ? clamp(-acc / 6.0, 0, 1) : 0) - rc.brake) * 0.28;
    }

    // Re-sort lanes cleanly in case a car merged or was recycled
    for (let l = 0; l < NUM_LANES; l++) lanes[l].length = 0;
    for (const c of this.cars) lanes[c.lane].push(c);
    for (let l = 0; l < NUM_LANES; l++) lanes[l].sort((a, b) => a.x - b.x);

    // Precompute coarse lane-speed bins for subtle cross-lane rubbernecking & shockwave telemetry
    const laneBinSpeed = [
      new Float32Array(36),
      new Float32Array(36),
      new Float32Array(36),
      new Float32Array(36),
    ];
    const laneBinCount = [
      new Uint8Array(36),
      new Uint8Array(36),
      new Uint8Array(36),
      new Uint8Array(36),
    ];
    for (const c of this.cars) {
      const bi = Math.min(35, Math.floor((c.x / ROAD_LEN) * 36));
      laneBinSpeed[c.lane][bi] += c.v;
      laneBinCount[c.lane][bi]++;
    }
    for (let l = 0; l < NUM_LANES; l++) {
      for (let b = 0; b < 36; b++) {
        laneBinSpeed[l][b] = laneBinCount[l][b] > 0 ? laneBinSpeed[l][b] / laneBinCount[l][b] : v0Base;
      }
    }

    // 3. Canonical Bando Optimal-Velocity + Delayed-Reaction Car-Following Dynamics
    //    Undergoes an exact Hopf bifurcation ("jamiton" backward shockwave) when
    //    density places spacing near inflection gap s_c and human reaction lag tau is realistic!
    const maxAccel = 4.6 + (1.0 - caution) * 1.0;
    const sCrit = 1.95 + caution * 1.15;       // Inflection spacing (~2.3..3.1 units)
    const ovSlope = 0.86 + caution * 0.42;     // Steepness of braking transition
    const tanhCrit = Math.tanh(ovSlope * sCrit);
    const ovGain = 1.75 + (1.45 - tau) * 1.45; // Higher lag tau -> slower, underdamped reaction!

    for (let l = 0; l < NUM_LANES; l++) {
      const laneCars = lanes[l];
      const n = laneCars.length;
      if (n === 0) continue;

      for (let i = 0; i < n; i++) {
        const c = laneCars[i];
        const lead = laneCars[(i + 1) % n];

        let gapNow = forwardDist(c.x, lead.x) - CAR_LEN;
        let dvNow = c.v - lead.v; // positive when closing in on leader

        // Lane 0 Fender Bender obstruction acts as a zero-speed stalled car!
        if (this.wreckActive && l === this.wreckLane) {
          const dWreck = forwardDist(c.x, this.wreckX) - (CAR_LEN + 0.85);
          if (dWreck > 0.05 && dWreck < gapNow) {
            gapNow = dWreck;
            dvNow = c.v;
          }
        }

        // Cooperative Zipper Merge: when Zipper Skill is high, Lane 0 car right upstream
        // of an active ramp merger gently eases speed slightly without hard braking!
        if (l === 0 && activeRampMerger && zipperSkill > 0.50) {
          const distBeforeMerge = forwardDist(c.x, MERGE_X);
          if (distBeforeMerge > 1.8 && distBeforeMerge < 6.0 && gapNow < 5.5) {
            const easeGap = Math.max(gapNow * 0.78, distBeforeMerge - 1.5);
            if (easeGap < gapNow) {
              gapNow = gapNow * 0.72 + easeGap * 0.28;
            }
          }
        }

        // Write instantaneous gap & closing speed into driver's perception delay buffer
        c.gapHist[c.histHead] = gapNow;
        c.dvHist[c.histHead] = dvNow;
        const readIdx = (c.histHead - delaySteps + HIST_LEN) % HIST_LEN;
        const gapDel = c.gapHist[readIdx];
        const dvDel = c.dvHist[readIdx];
        c.histHead = (c.histHead + 1) % HIST_LEN;

        // Local desired speed (outer lanes slightly slower than inner fast lane 3)
        let vDes = v0Base * (0.95 + l * 0.032) * c.vBias;

        // Sun Glare optical slowdown band!
        let glareHit = 0;
        if (this.glareOn) {
          const dxGlare = Math.min(forwardDist(c.x, this.glareX), forwardDist(this.glareX, c.x));
          if (dxGlare < this.glareHalfWidth) {
            glareHit = 0.5 * (1.0 + Math.cos((dxGlare / this.glareHalfWidth) * Math.PI));
            vDes *= 1.0 - glareHit * (0.58 + caution * 0.16);
          }
        }
        c.glareFactor += (glareHit - c.glareFactor) * 0.25;

        // Subtle adjacent-lane awareness (drivers lift when an adjacent lane suddenly stalls ->
        // couples the 4 lanes into an unmistakable LA 405 stop-and-go wall!)
        const bi = Math.min(35, Math.floor((c.x / ROAD_LEN) * 36));
        const biAhead = (bi + 1) % 36;
        let adjMinV = v0Base;
        if (l > 0) adjMinV = Math.min(adjMinV, laneBinSpeed[l - 1][biAhead]);
        if (l < NUM_LANES - 1) adjMinV = Math.min(adjMinV, laneBinSpeed[l + 1][biAhead]);
        if (adjMinV < v0Base * 0.34 && c.v > v0Base * 0.42) {
          vDes = Math.min(vDes, v0Base * (0.64 - caution * 0.14));
        }

        // Exact Bando Optimal Velocity target from delayed gap
        const ovNorm = (Math.tanh(ovSlope * (gapDel - sCrit)) + tanhCrit) / (1.0 + tanhCrit);
        const vOpt = vDes * clamp(ovNorm, 0.0, 1.0);

        // Full-Velocity-Difference (FVD) + reaction-delayed acceleration
        const dvWeight = clamp(0.18 + (1.0 - tau * 0.42) * 0.28, 0.08, 0.55);
        let acc = ovGain * (vOpt - c.v) - dvWeight * dvDel;

        // Asymmetric hard-braking overreaction when closing fast into a slow cluster
        if (gapDel < sCrit * 1.45 && dvDel > 0.35) {
          acc -= (0.48 + caution * 0.85) * (tau / 0.80) * Math.min(4.5, dvDel);
        }

        // Manual temporary 1.4s Brake Tap trigger (then driver fully recovers!)
        if (c.brakeTap > 0) {
          c.brakeTap = Math.max(0, c.brakeTap - dt);
          acc = Math.min(acc, -11.5);
          if (c.id === this.brakeTapCarId) {
            this.brakeTapX = c.x;
          }
        }

        // Hard collision safety shield using instantaneous gap (zero clipping!)
        if (gapNow < 0.85) {
          const panic = clamp((0.85 - gapNow) / 0.65, 0, 1);
          acc = Math.min(acc, -5.5 - panic * 18.0);
        }

        acc = clamp(acc, -18.0, maxAccel);
        c.a = acc;
      }
    }

    // 4. Integrate longitudinal velocities, brake lights, and occasional lane changes around Fender Bender / slow lanes
    let sumSpeed = 0;
    for (const c of this.cars) {
      c.v = clamp(c.v + c.a * dt, 0.0, v0Base * 1.14);
      c.x = wrapX(c.x + c.v * dt);

      // Smooth visual lane transition
      c.visualLane += (c.lane - c.visualLane) * 0.14;
      if (c.mergeCooldown > 0) c.mergeCooldown -= dt;

      // Vivid brake light state whenever decelerating or crawling in a stop-and-go jam!
      const brakingTarget =
        c.a < -0.65 || c.brakeTap > 0
          ? clamp((-c.a - 0.35) / 4.2 + (c.brakeTap > 0 ? 0.6 : 0), 0.35, 1.0)
          : c.v < v0Base * 0.22
            ? 0.62
            : 0.0;
      c.brake += (brakingTarget - c.brake) * 0.28;

      sumSpeed += c.v;
    }

    // Enforce strict non-overlap per lane after integration
    for (let l = 0; l < NUM_LANES; l++) {
      const laneCars = lanes[l];
      laneCars.sort((a, b) => a.x - b.x);
      const n = laneCars.length;
      for (let i = 0; i < n; i++) {
        const c = laneCars[i];
        const lead = laneCars[(i + 1) % n];
        const gap = forwardDist(c.x, lead.x) - CAR_LEN;
        if (gap < 0.22 && n > 1) {
          c.x = wrapX(lead.x - (CAR_LEN + 0.24));
          c.v = Math.min(c.v, lead.v * 0.92);
          c.brake = Math.max(c.brake, 0.78);
        }
      }
    }

    // Opportunistic lane shifts when blocked behind a Fender Bender or severe Lane 0 merge stall
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (c.mergeCooldown > 0) continue;
      const blockedByWreck =
        this.wreckActive &&
        c.lane === this.wreckLane &&
        forwardDist(c.x, this.wreckX) < 11.0;

      if (blockedByWreck || (c.lane === 0 && c.v < v0Base * 0.28 && zipperSkill < 0.55 && this._rng() < 0.04)) {
        const targetLane = c.lane === 0 ? 1 : c.lane - 1;
        let safe = true;
        for (const other of lanes[targetLane]) {
          const df = forwardDist(c.x, other.x);
          const db = forwardDist(other.x, c.x);
          if (df < CAR_LEN + 0.9 || db < CAR_LEN + 1.1) {
            safe = false;
            break;
          }
        }
        if (safe) {
          c.lane = targetLane;
          c.mergeCooldown = 3.0;
          lanes[targetLane].push(c);
        }
      }
    }

    // 5. Update spatial speed bins & overhead Speed Probe telemetry
    this.meanSpeedMph = this.cars.length > 0 ? (sumSpeed / this.cars.length) * UNITS_TO_MPH : this.current;

    const binSum = new Float32Array(36);
    const binCnt = new Uint8Array(36);
    for (const c of this.cars) {
      const b = Math.min(35, Math.floor((c.x / ROAD_LEN) * 36));
      binSum[b] += c.v * UNITS_TO_MPH;
      binCnt[b]++;
    }
    for (let b = 0; b < 36; b++) {
      this.speedBins[b] = binCnt[b] > 0 ? binSum[b] / binCnt[b] : this.current;
    }

    this._updateProbeMetrics();
  }

  _updateProbeMetrics() {
    // Gaussian spatial kernel under the overhead speed gantry probe (width ±3.6 units)
    let wSum = 0;
    let vSum = 0;
    let bSum = 0;
    const inv2Sig2 = 1.0 / (2.0 * 3.1 * 3.1);

    for (const c of this.cars) {
      const d = Math.min(forwardDist(c.x, this.probeX), forwardDist(this.probeX, c.x));
      if (d > 9.5) continue;
      const w = Math.exp(-(d * d) * inv2Sig2);
      wSum += w;
      vSum += w * (c.v * UNITS_TO_MPH);
      bSum += w * c.brake;
    }

    const rawMph = wSum > 0.05 ? vSum / wSum : this.current;
    const rawBrake = wSum > 0.05 ? bSum / wSum : 0.0;

    this._probeSpeedSmooth += (rawMph - this._probeSpeedSmooth) * 0.24;
    this.probeSpeedMph = this._probeSpeedSmooth;
    this.probeBrakeFrac += (rawBrake - this.probeBrakeFrac) * 0.22;

    // Track slow running mean so the Phase Manifold stays cleanly centered around the active wave!
    this._baselineSpeed += (this.probeSpeedMph - this._baselineSpeed) * 0.012;
    const dev = (this.probeSpeedMph - this._baselineSpeed) / Math.max(35, this.current);
    this._probeVySmooth += (dev * 0.036 - this._probeVySmooth) * 0.30;
  }

  // Standard interface expected by main.js
  sampleVy(gx, _gy) {
    this.probeX = clamp((gx / this.nx) * ROAD_LEN, 2.0, ROAD_LEN - 2.0);
    return this._probeVySmooth;
  }

  sampleTraceVy(gx, gy) {
    return this.sampleVy(gx, gy);
  }

  sampleTrafficMeta(gx, _gy) {
    this.probeX = clamp((gx / this.nx) * ROAD_LEN, 2.0, ROAD_LEN - 2.0);
    const spd = this.probeSpeedMph;
    const freeThreshold = this.current * 0.78;
    const jamThreshold = this.current * 0.38;
    const stateLabel = spd < jamThreshold ? 'Jam' : spd < freeThreshold ? 'Slow' : 'Free';
    return {
      speedMph: spd,
      speedLimit: this.current,
      meanSpeedMph: this.meanSpeedMph,
      brakeFrac: this.probeBrakeFrac,
      stateLabel,
    };
  }
}
