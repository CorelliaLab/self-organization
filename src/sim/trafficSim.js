// LA I-405 Freeway Phantom Traffic Jam, MOBIL Lane-Changing & CBF Safety Simulator
// -----------------------------------------------------------------------------
// Combines:
// 1. Canonical Bando Optimal-Velocity car-following with finite human reaction lag (tau)
//    -> exact Hopf bifurcation generating self-sustaining backward stop-and-go waves.
// 2. Discrete-time Control Barrier Function (CBF) safety filter across a continuous
//    lateral occupancy envelope (|visualLane_a - visualLane_b| < 0.78) so oncoming cars
//    slam on emergency ABS brakes during tight cut-ins and NEVER clip through each other.
// 3. Full 4-lane MOBIL opportunistic lane-changing (with occasional impatient cut-ins
//    that trigger CBF hard braking and spread jams laterally across all lanes).
// 4. Curved LA on-ramp with cooperative Zipper Merge vs. aggressive Bad Merge cut-ins.

export const ROAD_LEN = 72.0;        // Periodic freeway loop length (world units)
export const NUM_LANES = 4;          // Lanes 0 (top/outer merge lane) .. 3 (inner fast lane)
export const LANE_W = 1.68;          // World width of one lane (shared with TrafficScene)
export const CAR_LEN = 1.66;         // Longitudinal safety envelope (> max visual van 1.63 -> zero clip!)
export const MIN_GAP = 0.38;         // Minimum guaranteed bumper-to-bumper air gap at dead stop
export const MERGE_X = 43.0;         // Longitudinal x where curved on-ramp joins Lane 0 (world x = +7)
export const RAMP_LEN = 22.0;        // Travel distance along curved on-ramp
const HIST_LEN = 72;                 // Reaction-delay ring buffer (~2.0s at dt=0.028s)
const CBF_MAX_BRAKE = 24.0;          // Emergency ABS braking capability for CBF safety shield
const LAT_ENV = 0.78;                // Continuous lateral lane-overlap envelope (cars width ~0.78 / laneW 1.68)
const MAX_STEER_TAN = 0.42;          // Max Ackermann lane-change slope |vz / vx| <= 0.42 (~22.8° max heading!)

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
    this.nx = 72;
    this.ny = 36;

    // 6 slider-mapped parameters
    this.gridCount = 54;       // Density: total active mainline cars (16..88)
    this.rudderSpacing = 0.88; // Reaction Lag tau (0.15..1.40 s)
    this.rudderSize = 0;       // Merge Flow (0..100%)
    this.stiffness = 85;       // Zipper Skill (0..100%)
    this.current = 65;         // Speed Limit (45..75 mph)
    this.flowAngle = 0.58;     // Caution / braking reactivity (0.20..1.00)

    // Interactive roadway events
    this.glareOn = false;
    this.glareX = 46.0;
    this.glareHalfWidth = 5.4;

    this.wreckActive = false;
    this.wreckX = 48.0;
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
    this.laneChangeCount = 0;
    this.cbfInterventions = 0;

    // Smoothed probe metrics
    this.probeX = 26.0;
    this.probeSpeedMph = 65.0;
    this.probeBrakeFrac = 0.0;
    this.meanSpeedMph = 65.0;
    this._probeSpeedSmooth = 65.0;
    this._probeVySmooth = 0.0;
    this._baselineSpeed = 48.0;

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
      fromLane: lane,
      visualLane: lane,
      yaw: 0,             // True nonholonomic kinematic heading angle (rad)
      x: wrapX(x),
      v: speed,
      a: 0,
      brake: 0,           // 0..1 brake-light intensity
      cbfActive: 0,       // 1 when emergency CBF ABS braking triggered
      brakeTap: 0,        // Remaining manual brake-tap seconds
      mergeCooldown: 0,   // Seconds before next lane change
      glareFactor: 0,
      colorIdx,
      typeIdx,            // 0 = compact sedan, 1 = SUV, 2 = white delivery van
      histHead: 0,
      gapHist,
      dvHist,
      vBias: 0.96 + (this._rng() - 0.5) * 0.08,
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
    this.laneChangeCount = 0;
    this.cbfInterventions = 0;

    const total = clamp(Math.round(this.gridCount), 16, 88);
    const v0 = this.current * MPH_TO_UNITS;

    for (let i = 0; i < total; i++) {
      const lane = i % NUM_LANES;
      const idxInLane = Math.floor(i / NUM_LANES);
      const laneCount = Math.ceil((total - lane) / NUM_LANES);
      const spacing = ROAD_LEN / Math.max(1, laneCount);
      const x = wrapX(idxInLane * spacing + lane * (spacing * 0.27) + (this._rng() - 0.5) * 0.30);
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

  _reconcileCarCount() {
    const target = clamp(Math.round(this.gridCount), 16, 88);
    const v0 = this.current * MPH_TO_UNITS;

    while (this.cars.length > target) {
      const counts = [0, 0, 0, 0];
      for (const c of this.cars) counts[c.lane]++;
      let maxLane = 0;
      for (let l = 1; l < NUM_LANES; l++) if (counts[l] > counts[maxLane]) maxLane = l;
      const idx = this.cars.findIndex((c) => c.lane === maxLane);
      if (idx >= 0) this.cars.splice(idx, 1);
      else this.cars.pop();
    }

    while (this.cars.length < target) {
      let bestLane = 0;
      let bestMidX = 10;
      let bestGap = -1;
      for (let l = 0; l < NUM_LANES; l++) {
        const laneCars = this.cars
          .filter((c) => c.lane === l || Math.abs(c.visualLane - l) < LAT_ENV)
          .sort((a, b) => a.x - b.x);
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
      if (bestGap < CAR_LEN * 2.2) break; // Never spawn into an already jammed gap!
      const colorIdx = Math.floor(this._rng() * 8);
      const typeIdx = this._rng() > 0.88 ? 2 : this._rng() > 0.52 ? 1 : 0;
      const car = this._makeCar(bestLane, bestMidX, v0 * 0.72, colorIdx, typeIdx);
      car.gapHist.fill(Math.max(1.5, bestGap * 0.5 - CAR_LEN));
      this.cars.push(car);
    }
  }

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
    this.glareX = clamp(xWorld + ROAD_LEN * 0.5, 8.0, ROAD_LEN - 8.0);
  }

  setWreckX(xWorld) {
    this.wreckX = clamp(xWorld + ROAD_LEN * 0.5, 8.0, ROAD_LEN - 8.0);
  }

  injectDisturbance(gx = 46, _gy = 18) {
    const targetX = clamp((gx / this.nx) * ROAD_LEN, 6, ROAD_LEN - 6);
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

  // Find immediate leader & follower in targetLane considering continuous lateral occupancy!
  _scanLaneAt(targetLane, xPos, excludeId = -1) {
    let minFwd = ROAD_LEN;
    let leadCar = null;
    let minBack = ROAD_LEN;
    let backCar = null;

    for (let i = 0; i < this.cars.length; i++) {
      const o = this.cars[i];
      if (o.id === excludeId) continue;
      if (o.lane !== targetLane && Math.abs(o.visualLane - targetLane) >= LAT_ENV) continue;

      const df = forwardDist(xPos, o.x);
      if (df < minFwd) {
        minFwd = df;
        leadCar = o;
      }
      const db = forwardDist(o.x, xPos);
      if (db < minBack) {
        minBack = db;
        backCar = o;
      }
    }

    return {
      fwdGap: minFwd - CAR_LEN,
      leadCar,
      backGap: minBack - CAR_LEN,
      backCar,
    };
  }

  // Find the tightest physical leader ahead of car `c` across its continuous lateral envelope!
  // Because any car halfway into or out of `c`'s lane lies within |visualLane - c.visualLane| < LAT_ENV,
  // this guarantees zero side-swipe or lane-change clipping under the CBF filter.
  _findTightestLeader(c) {
    let bestGap = ROAD_LEN;
    let bestLeadV = this.current * MPH_TO_UNITS;
    let bestLead = null;

    for (let i = 0; i < this.cars.length; i++) {
      const o = this.cars[i];
      if (o.id === c.id) continue;
      // Check both target lane AND live visual lane envelope (dual-lane shadow occupancy!)
      const sameTarget = o.lane === c.lane;
      const latOverlap = Math.abs(o.visualLane - c.visualLane) < LAT_ENV;
      const enteringMyLane = Math.abs(o.visualLane - c.lane) < LAT_ENV;
      if (!sameTarget && !latOverlap && !enteringMyLane) continue;

      const df = forwardDist(c.x, o.x) - CAR_LEN;
      if (df < bestGap) {
        bestGap = df;
        bestLeadV = o.v;
        bestLead = o;
      }
    }

    // Lane 0 Fender Bender obstruction acts as a zero-speed stalled car!
    if (this.wreckActive && (c.lane === this.wreckLane || Math.abs(c.visualLane - this.wreckLane) < LAT_ENV)) {
      const dWreck = forwardDist(c.x, this.wreckX) - (CAR_LEN + 0.95);
      if (dWreck > -0.2 && dWreck < bestGap) {
        bestGap = dWreck;
        bestLeadV = 0.0;
        bestLead = null;
      }
    }

    return { gapNow: bestGap, leadV: bestLeadV, leadCar: bestLead };
  }

  // Discrete-Time Control Barrier Function (CBF) Safety Filter:
  // Enforces h(s, v, v_lead) = (s - MIN_GAP) - max(0, v - v_lead)^2 / (2 * CBF_MAX_BRAKE) >= 0.
  // Returns { acc, triggered } guaranteeing zero collision even during sudden cut-ins!
  _applyCBFSafety(c, nomAcc, gapNow, leadV) {
    const dt = this.dt;
    // Account for leader possibly braking slightly next step for extra safety margin
    const effGap = gapNow - MIN_GAP;
    let vSafe;
    if (effGap <= 0.0) {
      vSafe = Math.max(0.0, leadV - Math.min(2.5, -effGap * 6.0));
    } else {
      // Maximum speed from which ABS emergency braking stops safely at MIN_GAP behind leader
      vSafe = leadV + Math.sqrt(2.0 * CBF_MAX_BRAKE * effGap);
    }

    const aMaxSafe = (vSafe - c.v) / dt;
    if (aMaxSafe < nomAcc) {
      const safeAcc = clamp(aMaxSafe, -CBF_MAX_BRAKE * 1.15, nomAcc);
      const triggered = nomAcc - safeAcc > 0.65 || effGap < 0.35;
      return { acc: safeAcc, triggered };
    }
    return { acc: nomAcc, triggered: false };
  }

  step() {
    const dt = this.dt;
    this.time += dt;

    if (this.brakeTapTimer > 0) {
      this.brakeTapTimer = Math.max(0, this.brakeTapTimer - dt);
    }

    const v0Base = this.current * MPH_TO_UNITS;
    const tau = this.rudderSpacing;
    const delaySteps = clamp(Math.round(tau / dt), 2, HIST_LEN - 2);
    const caution = this.flowAngle;
    const zipperSkill = this.stiffness / 100.0;
    const mergeRate = this.rudderSize / 100.0;

    // 1. Spawn & advance curved on-ramp vehicles feeding into Lane 0 at MERGE_X (with strict non-overlap!)
    if (mergeRate > 0.02) {
      this.rampSpawnAccum += dt * (0.14 + mergeRate * 0.68);
      const rampClear =
        this.rampCars.length < 5 &&
        this.rampCars.every((rc) => rc.s > CAR_LEN + 2.2);
      if (this.rampSpawnAccum >= 1.0 && rampClear) {
        this.rampSpawnAccum = 0;
        this.rampCars.push({
          id: this._nextCarId++,
          s: 0.0,
          v: v0Base * (0.58 + zipperSkill * 0.30),
          brake: 0,
          waiting: 0,
          colorIdx: Math.floor(this._rng() * 8),
          typeIdx: this._rng() > 0.7 ? 1 : 0,
        });
      }
    } else {
      this.rampSpawnAccum = 0;
    }

    // Sort ramp cars front-to-back (descending s)
    this.rampCars.sort((a, b) => b.s - a.s);

    let activeRampMerger = null;
    for (let i = 0; i < this.rampCars.length; i++) {
      const rc = this.rampCars[i];
      const leadGap = i === 0 ? 99.0 : this.rampCars[i - 1].s - rc.s - CAR_LEN;
      const distToNose = RAMP_LEN - rc.s;
      let targetV = v0Base * (0.55 + zipperSkill * 0.35);

      if (leadGap < 2.8) {
        targetV = Math.min(targetV, Math.max(0, (leadGap - 0.55) * 3.2));
      }

      if (distToNose < 4.5) {
        activeRampMerger = rc;
        const scan0 = this._scanLaneAt(0, MERGE_X, -1);
        const backV = scan0.backCar ? scan0.backCar.v : 0;
        const mergedV =
          zipperSkill < 0.40
            ? Math.max(2.1, Math.min(v0Base * 0.54, scan0.leadCar ? scan0.leadCar.v * 0.88 : v0Base * 0.54))
            : scan0.backCar
              ? clamp(scan0.backCar.v * 0.94, 2.2, v0Base * 0.92)
              : v0Base * 0.82;

        // CBF-verified merge safety: even a rude Bad-Merge cut-in guarantees backCar's CBF
        // can slam on its brakes and stop WITHOUT clipping, AND has forward room to roll onto Lane 0!
        const closingV = Math.max(0, backV - mergedV);
        const cbfStopMargin = MIN_GAP + 0.38 + (closingV * closingV) / (2.0 * (CBF_MAX_BRAKE * 0.85));
        const politeFwd = MIN_GAP + 1.05 + zipperSkill * 0.85;
        const politeBack = cbfStopMargin + 0.45 + zipperSkill * 0.95;

        const canMergeSmooth = scan0.fwdGap >= politeFwd && scan0.backGap >= politeBack;
        // Aggressive non-zipper cut-in: squeezes tightly ahead of backCar (forcing CBF brake slam!),
        // while still requiring forward runway so it drives diagonally forward onto Lane 0!
        const canCutInSafe =
          zipperSkill < 0.45 &&
          distToNose < 1.35 &&
          rc.waiting > 0.25 &&
          scan0.fwdGap >= MIN_GAP + 0.85 &&
          scan0.backGap >= cbfStopMargin;

        if (distToNose < 1.45 && (canMergeSmooth || canCutInSafe)) {
          const newCar = this._makeCar(0, wrapX(MERGE_X + 0.2), mergedV, rc.colorIdx, rc.typeIdx);
          newCar.fromLane = 0;
          newCar.visualLane = -0.68; // Smoothly drives forward-diagonally from apron into Lane 0!
          newCar.yaw = -0.16;
          newCar.mergeCooldown = 2.2;
          newCar.gapHist.fill(Math.max(0.8, scan0.fwdGap));
          this.cars.push(newCar);

          // In Bad Merge, the cut-in immediately startles the trailing Lane 0 driver!
          if (!canMergeSmooth && scan0.backCar) {
            scan0.backCar.brake = 1.0;
            scan0.backCar.cbfActive = 1.0;
          }

          // Keep fleet count bounded by recycling a free car near the misty periodic seam
          const maxFleet = clamp(Math.round(this.gridCount), 16, 88) + 2;
          if (this.cars.length > maxFleet) {
            let farIdx = -1;
            let bestScore = -1;
            for (let k = 0; k < this.cars.length; k++) {
              const cand = this.cars[k];
              if (cand.id === newCar.id || cand.brakeTap > 0) continue;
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
        } else if (distToNose < 1.65) {
          targetV = 0.0;
          rc.waiting += dt;
        }
      }

      const acc = clamp((targetV - rc.v) * 3.0, -14.0, 4.4);
      rc.v = Math.max(0, rc.v + acc * dt);
      let nextS = Math.min(RAMP_LEN - 0.15, rc.s + rc.v * dt);
      // Strict hard non-overlap along the curved on-ramp!
      if (i > 0) {
        const maxS = this.rampCars[i - 1].s - (CAR_LEN + 0.45);
        if (nextS > maxS) {
          nextS = Math.max(0, maxS);
          rc.v = Math.min(rc.v, this.rampCars[i - 1].v);
        }
      }
      rc.s = nextS;
      rc.brake += ((acc < -0.9 || rc.v < 0.6 ? clamp(-acc / 6.0 + (rc.v < 0.6 ? 0.55 : 0), 0, 1) : 0) - rc.brake) * 0.30;
    }

    // Precompute coarse lane-speed bins for cross-lane awareness & shockwave telemetry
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

    // 2. Canonical Bando Optimal-Velocity + Delayed-Reaction + Discrete-Time CBF Safety Filter!
    const maxAccel = 4.8 + (1.0 - caution) * 1.0;
    const sCrit = 1.95 + caution * 1.15;
    const ovSlope = 0.86 + caution * 0.42;
    const tanhCrit = Math.tanh(ovSlope * sCrit);
    const ovGain = 1.75 + (1.45 - tau) * 1.45;

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      const { gapNow, leadV } = this._findTightestLeader(c);
      let effGapNow = gapNow;
      const dvNow = c.v - leadV;

      // Cooperative Zipper Merge: when Zipper Skill is high, Lane 0 car right upstream
      // of an active ramp merger gently eases speed slightly without hard braking
      if (c.lane === 0 && activeRampMerger && zipperSkill > 0.50) {
        const distBeforeMerge = forwardDist(c.x, MERGE_X);
        if (distBeforeMerge > 1.8 && distBeforeMerge < 6.0 && effGapNow < 5.5) {
          const easeGap = Math.max(effGapNow * 0.78, distBeforeMerge - 1.5);
          if (easeGap < effGapNow) {
            effGapNow = effGapNow * 0.72 + easeGap * 0.28;
          }
        }
      }

      // Driver perception delay ring buffer (reaction lag tau)
      c.gapHist[c.histHead] = effGapNow;
      c.dvHist[c.histHead] = dvNow;
      const readIdx = (c.histHead - delaySteps + HIST_LEN) % HIST_LEN;
      const gapDel = c.gapHist[readIdx];
      const dvDel = c.dvHist[readIdx];
      c.histHead = (c.histHead + 1) % HIST_LEN;

      // Local desired speed (inner lanes slightly faster than outer merge lane 0)
      let vDes = v0Base * (0.95 + c.lane * 0.032) * c.vBias;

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

      // Subtle adjacent-lane awareness (drivers lift slightly when adjacent lane suddenly flashes red)
      const bi = Math.min(35, Math.floor((c.x / ROAD_LEN) * 36));
      const biAhead = (bi + 1) % 36;
      let adjMinV = v0Base;
      if (c.lane > 0) adjMinV = Math.min(adjMinV, laneBinSpeed[c.lane - 1][biAhead]);
      if (c.lane < NUM_LANES - 1) adjMinV = Math.min(adjMinV, laneBinSpeed[c.lane + 1][biAhead]);
      if (adjMinV < v0Base * 0.34 && c.v > v0Base * 0.42) {
        vDes = Math.min(vDes, v0Base * (0.68 - caution * 0.12));
      }

      // Bando Optimal Velocity target from delayed gap
      const ovNorm = (Math.tanh(ovSlope * (gapDel - sCrit)) + tanhCrit) / (1.0 + tanhCrit);
      const vOpt = vDes * clamp(ovNorm, 0.0, 1.0);

      const dvWeight = clamp(0.18 + (1.0 - tau * 0.42) * 0.28, 0.08, 0.55);
      let nomAcc = ovGain * (vOpt - c.v) - dvWeight * dvDel;

      // Asymmetric delayed-reaction over-braking amplification (Hopf jamiton driver)
      if (gapDel < sCrit * 1.45 && dvDel > 0.35) {
        nomAcc -= (0.48 + caution * 0.85) * (tau / 0.80) * Math.min(4.5, dvDel);
      }

      // Manual temporary 1.45s Brake Tap trigger (then driver fully recovers!)
      if (c.brakeTap > 0) {
        c.brakeTap = Math.max(0, c.brakeTap - dt);
        nomAcc = Math.min(nomAcc, -11.5);
        if (c.id === this.brakeTapCarId) {
          this.brakeTapX = c.x;
        }
      }

      nomAcc = clamp(nomAcc, -16.0, maxAccel);

      // Apply exact Control Barrier Function (CBF) safety filter against instantaneous gapNow!
      const cbf = this._applyCBFSafety(c, nomAcc, gapNow, leadV);
      c.a = cbf.acc;
      c.cbfActive = cbf.triggered ? 1.0 : c.cbfActive * 0.72;
      if (cbf.triggered) this.cbfInterventions++;
    }

    // 3. Integrate velocities, nonholonomic Ackermann forward-coupled lane changes, & vivid brake lights
    let sumSpeed = 0;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      c._prevX = c.x;
      c._prevVisualLane = c.visualLane;
      c.v = clamp(c.v + c.a * dt, 0.0, v0Base * 1.14);

      // Nonholonomic Ackermann car kinematics:
      // A car CANNOT slide sideways! Lateral speed is strictly bounded by forward speed:
      // |v_lat| <= c.v * MAX_STEER_TAN (~22.8° max diagonal steering angle!).
      const laneDiff = c.lane - c.visualLane;
      let latWorld = 0.0;
      if (Math.abs(laneDiff) > 0.006) {
        const maxLatWorld = c.v * MAX_STEER_TAN;
        const desLatWorld = laneDiff * LANE_W * 3.4;
        latWorld = clamp(desLatWorld, -maxLatWorld, maxLatWorld);
        const stepLane = (latWorld / LANE_W) * dt;
        if (Math.abs(stepLane) >= Math.abs(laneDiff) && c.v > 0.05) {
          c.visualLane = c.lane;
          c.fromLane = c.lane;
          latWorld = (laneDiff * LANE_W) / dt;
        } else {
          c.visualLane += stepLane;
        }
      } else if (c.v > 0.05) {
        c.visualLane = c.lane;
        c.fromLane = c.lane;
      }

      // Advance forward along the road strictly conserving total speed along the diagonal path
      const fwdWorld = Math.sqrt(Math.max(0.0, c.v * c.v - latWorld * latWorld));
      c.x = wrapX(c.x + fwdWorld * dt);

      if (c.mergeCooldown > 0) c.mergeCooldown -= dt;

      // Blazing crimson brake lights on CBF ABS slam, deceleration, or stop-and-go creep!
      const brakingTarget =
        c.cbfActive > 0.5
          ? 1.0
          : c.a < -0.65 || c.brakeTap > 0
            ? clamp((-c.a - 0.35) / 4.0 + (c.brakeTap > 0 ? 0.65 : 0), 0.35, 1.0)
            : c.v < v0Base * 0.22
              ? 0.65
              : 0.0;
      c.brake += (brakingTarget - c.brake) * 0.34;

      sumSpeed += c.v;
    }

    // 4. Hard 2D Non-Overlap Invariant Pass across ALL pairs sharing lateral envelope (guarantees ZERO clipping!)
    for (let sweep = 0; sweep < 2; sweep++) {
      for (let i = 0; i < this.cars.length; i++) {
        const c = this.cars[i];
        const { gapNow, leadV, leadCar } = this._findTightestLeader(c);
        if (gapNow < MIN_GAP) {
          const pushBack = MIN_GAP - gapNow + 0.02;
          c.x = wrapX(c.x - pushBack);
          if (leadCar) {
            c.v = Math.min(c.v, leadV * 0.94);
          } else {
            c.v = 0.0;
          }
          c.brake = Math.max(c.brake, 0.92);
        }
      }
    }

    // 4b. Post-constraint Nonholonomic Heading & Lateral Invariant:
    //     Guarantees net |dz| <= max(0, net_dx) * MAX_STEER_TAN even if emergency separation braked a car!
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      let netDx = c.x - c._prevX;
      if (netDx < -ROAD_LEN * 0.5) netDx += ROAD_LEN;
      if (netDx > ROAD_LEN * 0.5) netDx -= ROAD_LEN;
      const fwdDx = Math.max(0.0, netDx);
      const maxDz = fwdDx * MAX_STEER_TAN;
      const rawDz = (c.visualLane - c._prevVisualLane) * LANE_W;
      const clampedDz = clamp(rawDz, -maxDz, maxDz);
      c.visualLane = c._prevVisualLane + clampedDz / LANE_W;
      if (Math.abs(c.visualLane - c.lane) < 0.004) {
        c.fromLane = c.lane;
      }

      if (fwdDx > 0.004) {
        const targetYaw = clamp(Math.atan2(-clampedDz, fwdDx), -0.44, 0.44);
        c.yaw += (targetYaw - c.yaw) * 0.32;
      }
    }

    // 5. Full 4-Lane MOBIL Opportunistic Lane-Changing (with Occasional Impatient Cut-Ins!)
    //    Strictly requires forward motion OR open forward runway so cars only steer diagonally forward!
    const impatientProb = 0.05 + (1.0 - caution) * 0.14;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (c.mergeCooldown > 0 || Math.abs(c.visualLane - c.lane) > 0.08) continue;

      const curScan = this._scanLaneAt(c.lane, c.x, c.id);
      const dWreckAhead =
        this.wreckActive && c.lane === this.wreckLane ? forwardDist(c.x, this.wreckX) - (CAR_LEN + 0.95) : 999;
      const blockedByWreck = dWreckAhead < 18.0;
      const effCurFwd = Math.min(curScan.fwdGap, dWreckAhead);

      // Nonholonomic runway check: never try to pull out while boxed dead-stopped bumper-to-bumper!
      // Must either be rolling forward (>= ~9 mph) OR have genuine open runway ahead to accelerate out!
      const hasForwardRunway = blockedByWreck
        ? c.v >= 0.85 || effCurFwd >= 0.90
        : c.v >= 1.25 || effCurFwd >= 1.15;
      if (!hasForwardRunway) continue;

      const stuckInSlow =
        c.v < v0Base * 0.72 &&
        (curScan.fwdGap < 5.2 || (curScan.leadCar && curScan.leadCar.v < c.v + 0.8));

      if (!blockedByWreck && !stuckInSlow) continue;
      if (!blockedByWreck && this._rng() > 0.16) continue;

      // Candidate adjacent lanes (left/right)
      const candidates = [];
      if (c.lane < NUM_LANES - 1) candidates.push(c.lane + 1);
      if (c.lane > 0) candidates.push(c.lane - 1);

      let chosenLane = -1;
      let bestScore = -1;
      let triggeredCutInBack = null;

      for (let ci = 0; ci < candidates.length; ci++) {
        const candL = candidates[ci];
        if (this.wreckActive && candL === this.wreckLane && forwardDist(c.x, this.wreckX) < 16.0) {
          continue;
        }

        const scan = this._scanLaneAt(candL, c.x, c.id);

        // Must have enough forward room in the target lane to accelerate forward into!
        const minFwdNeeded = blockedByWreck ? MIN_GAP + 1.15 : MIN_GAP + 1.85;
        if (scan.fwdGap < minFwdNeeded) continue;
        const leadSpd = scan.leadCar ? scan.leadCar.v : v0Base;
        const gainAhead = scan.fwdGap - curScan.fwdGap;
        if (!blockedByWreck && gainAhead < 1.35 && leadSpd < c.v + 1.35) continue;

        // Evaluate rear gap against oncoming car `scan.backCar` using CBF stopping envelope!
        const backV = scan.backCar ? scan.backCar.v : 0;
        const closingV = Math.max(0, backV - c.v);
        // Absolute CBF non-clipping floor: oncoming car MUST be physically able to ABS-brake without touching!
        const cbfFloor = MIN_GAP + 0.42 + (closingV * closingV) / (2.0 * (CBF_MAX_BRAKE * 0.82));
        // Comfortable polite margin (no hard braking needed by oncoming car)
        const politeMargin = cbfFloor + 1.15 + caution * 1.1;

        let allowed = false;
        let isCutIn = false;
        if (scan.backGap >= politeMargin) {
          allowed = true;
        } else if (scan.backGap >= cbfFloor && (blockedByWreck || this._rng() < impatientProb)) {
          // Imperfect / impatient lane change! Oncoming car will slam its brakes via CBF!
          allowed = true;
          isCutIn = true;
        }

        if (allowed) {
          const score = scan.fwdGap + leadSpd * 0.6 + (candL > c.lane ? 0.35 : 0.0);
          if (score > bestScore) {
            bestScore = score;
            chosenLane = candL;
            triggeredCutInBack = isCutIn ? scan.backCar : null;
          }
        }
      }

      if (chosenLane >= 0) {
        c.fromLane = c.lane;
        c.lane = chosenLane;
        c.mergeCooldown = 2.6 + this._rng() * 1.4;
        this.laneChangeCount++;
        // If this was a tight cut-in, immediately alert the oncoming car's brake lights!
        if (triggeredCutInBack) {
          triggeredCutInBack.brake = 1.0;
          triggeredCutInBack.cbfActive = 1.0;
        }
      }
    }

    // 6. Update spatial speed bins & overhead Speed Probe telemetry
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

    this._baselineSpeed += (this.probeSpeedMph - this._baselineSpeed) * 0.012;
    const dev = (this.probeSpeedMph - this._baselineSpeed) / Math.max(35, this.current);
    this._probeVySmooth += (dev * 0.036 - this._probeVySmooth) * 0.30;
  }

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
