// LA I-405 Freeway Open-Boundary Phantom Traffic Jam, MOBIL Lane-Changing & CBF Safety Simulator
// -----------------------------------------------------------------------------
// Combines:
// 1. Open-boundary highway (upstream inflow at SPAWN_X -> unobstructed free exit at EXIT_X):
//    jams propagate strictly backward (-x) and vanish off the left horizon, while traffic
//    downstream of any jam, merge, glare beam, or wreck accelerates cleanly to free flow
//    with ZERO periodic wrap-around!
// 2. Canonical Bando Optimal-Velocity car-following with finite human reaction lag (tau)
//    -> convective Hopf instability generating realistic backward stop-and-go waves.
// 3. Discrete-time Control Barrier Function (CBF) safety filter across a continuous
//    lateral occupancy envelope (|visualLane_a - visualLane_b| < 0.78) + nonholonomic
//    Ackermann steering (cars only change lanes while moving forward, <= 22.8 deg).
// 4. Full 4-lane MOBIL opportunistic lane-changing + curved LA zipper/bad-merge on-ramp.

export const ROAD_LEN = 72.0;        // Framed freeway core span [0, 72] (world x in [-36, +36])
export const SPAWN_X = -12.8;        // Upstream (left) open highway entry matching full asphalt end (-48.8)
export const EXIT_X = ROAD_LEN + 12.8; // Downstream (right) open highway exit matching full asphalt end (+48.8)
const SPAN_LEN = EXIT_X - SPAWN_X;   // Full 97.6-unit open corridor
export const NUM_LANES = 4;          // Lanes 0 (top/outer merge lane) .. 3 (inner fast lane)
export const LANE_W = 1.68;          // World width of one lane (shared with TrafficScene)
export const CAR_LEN = 1.66;         // Longitudinal safety envelope (> max visual van 1.63 -> zero clip!)
export const MIN_GAP = 0.38;         // Minimum guaranteed bumper-to-bumper air gap at dead stop
export const MERGE_X = 43.0;         // Longitudinal x where curved on-ramp joins Lane 0 (world x = +7)
export const RAMP_LEN = 22.0;        // Travel distance along curved on-ramp
const HIST_LEN = 72;                 // Reaction-delay ring buffer (~2.0s at dt=0.028s)
const CBF_MAX_BRAKE = 24.0;          // Emergency ABS braking capability for CBF safety shield
const LAT_ENV = 0.78;                // Continuous lateral lane-overlap envelope (car width ~0.78 / laneW 1.68)
const MAX_STEER_TAN = 0.42;          // Max Ackermann lane-change slope |vz / vx| <= 0.42 (~22.8 deg max heading)
const NUM_BINS = 48;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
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
    this.gridCount = 54;       // Density: target free-flow car density across framed road (16..88)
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
    this._laneNextGap = [5.5, 5.5, 5.5, 5.5];
    this._phantomNucleateTimer = 4.2;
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

  _targetLaneSpacing() {
    const carsPerLaneCore = Math.max(1.0, this.gridCount / NUM_LANES);
    return ROAD_LEN / carsPerLaneCore;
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
      x,
      v: speed,
      a: 0,
      brake: 0,           // 0..1 brake-light intensity
      cbfActive: 0,       // 1 when emergency CBF ABS braking triggered
      brakeTap: 0,        // Remaining manual brake-tap seconds
      hesitate: 0,        // Subtle organic human hesitation (open-boundary convective nucleation)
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
    this._phantomNucleateTimer = 4.2;

    const spacing = Math.max(CAR_LEN + MIN_GAP + 0.55, this._targetLaneSpacing());
    const v0 = this.current * MPH_TO_UNITS;

    // Populate the entire open corridor [SPAWN_X, EXIT_X] cleanly at the desired density
    for (let lane = 0; lane < NUM_LANES; lane++) {
      let x = SPAWN_X + 0.8 + lane * (spacing * 0.27);
      while (x < EXIT_X - 1.2) {
        const jitter = (this._rng() - 0.5) * Math.min(0.45, (spacing - CAR_LEN - MIN_GAP) * 0.25);
        const cx = clamp(x + jitter, SPAWN_X + 0.3, EXIT_X - 0.6);
        const colorIdx = Math.floor(this._rng() * 8);
        const typeRoll = this._rng();
        const typeIdx = typeRoll > 0.88 ? 2 : typeRoll > 0.52 ? 1 : 0;
        const car = this._makeCar(lane, cx, v0 * (0.93 + lane * 0.025), colorIdx, typeIdx);
        const initGap = Math.max(1.2, spacing - CAR_LEN);
        car.gapHist.fill(initGap);
        this.cars.push(car);
        x += spacing;
      }
      this._laneNextGap[lane] = spacing * (0.90 + 0.20 * this._rng());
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
      const targetSpacing = this._targetLaneSpacing();
      for (let l = 0; l < NUM_LANES; l++) {
        this._laneNextGap[l] = Math.min(this._laneNextGap[l], targetSpacing * 1.08);
      }
    }
  }

  _seedCleanPhantomWave() {
    // Seed a single crisp brake wave in the downstream half so it marches backward (-x)
    // across the probe while traffic downstream (right) flows freely to the horizon!
    const center = 56.0;
    for (const c of this.cars) {
      const distBack = center - c.x;
      if (distBack > 0 && distBack < 12.0) {
        const strength = Math.sin((distBack / 12.0) * Math.PI);
        c.v *= 1.0 - strength * 0.84;
        c.brake = strength * 0.92;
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

  injectDisturbance(gx = 50, _gy = 18) {
    const targetX = clamp((gx / this.nx) * ROAD_LEN, 8.0, ROAD_LEN - 4.0);
    for (let lane = 1; lane <= 2; lane++) {
      let best = null;
      let bestDist = 1e9;
      for (const c of this.cars) {
        if (c.lane !== lane) continue;
        const d = Math.abs(c.x - targetX);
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

  // Open-boundary lane scan: looks strictly ahead (+x) and strictly behind (-x) with ZERO wrap-around!
  _scanLaneAt(targetLane, xPos, excludeId = -1) {
    let minFwd = 999.0;
    let leadCar = null;
    let minBack = 999.0;
    let backCar = null;

    for (let i = 0; i < this.cars.length; i++) {
      const o = this.cars[i];
      if (o.id === excludeId) continue;
      if (o.lane !== targetLane && Math.abs(o.visualLane - targetLane) >= LAT_ENV) continue;

      if (o.x >= xPos) {
        const df = o.x - xPos;
        if (df < minFwd) {
          minFwd = df;
          leadCar = o;
        }
      }
      if (o.x <= xPos) {
        const db = xPos - o.x;
        if (db < minBack) {
          minBack = db;
          backCar = o;
        }
      }
    }

    return {
      fwdGap: minFwd - CAR_LEN,
      leadCar,
      backGap: minBack - CAR_LEN,
      backCar,
    };
  }

  // Open-boundary tightest physical leader ahead of car `c` across its continuous lateral envelope!
  // Cars past the downstream-most vehicle see completely unobstructed open freeway (gapNow = 999).
  _findTightestLeader(c) {
    let bestGap = 999.0;
    let bestLeadV = this.current * MPH_TO_UNITS;
    let bestLead = null;

    for (let i = 0; i < this.cars.length; i++) {
      const o = this.cars[i];
      if (o.id === c.id) continue;
      // Strict open-road ahead check (with id tie-breaker if two cars ever share identical x)
      if (o.x < c.x || (o.x === c.x && o.id <= c.id)) continue;

      const sameTarget = o.lane === c.lane;
      const latOverlap = Math.abs(o.visualLane - c.visualLane) < LAT_ENV;
      const enteringMyLane = Math.abs(o.visualLane - c.lane) < LAT_ENV;
      if (!sameTarget && !latOverlap && !enteringMyLane) continue;

      const df = o.x - c.x - CAR_LEN;
      if (df < bestGap) {
        bestGap = df;
        bestLeadV = o.v;
        bestLead = o;
      }
    }

    // Lane 0 Fender Bender obstruction strictly ahead of `c` acts as a zero-speed stalled car!
    if (
      this.wreckActive &&
      this.wreckX > c.x - 0.3 &&
      (c.lane === this.wreckLane || Math.abs(c.visualLane - this.wreckLane) < LAT_ENV)
    ) {
      const dWreck = this.wreckX - c.x - (CAR_LEN + 0.95);
      if (dWreck > -0.4 && dWreck < bestGap) {
        bestGap = dWreck;
        bestLeadV = 0.0;
        bestLead = null;
      }
    }

    return { gapNow: bestGap, leadV: bestLeadV, leadCar: bestLead };
  }

  // Discrete-Time Control Barrier Function (CBF) Safety Filter:
  // Enforces h(s, v, v_lead) = (s - MIN_GAP) - max(0, v - v_lead)^2 / (2 * CBF_MAX_BRAKE) >= 0.
  _applyCBFSafety(c, nomAcc, gapNow, leadV) {
    const dt = this.dt;
    const effGap = gapNow - MIN_GAP;
    let vSafe;
    if (effGap <= 0.0) {
      vSafe = Math.max(0.0, leadV - Math.min(2.5, -effGap * 6.0));
    } else {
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

  // Upstream (left) open-boundary inflow: feeds fresh cars onto the 4 lanes at SPAWN_X
  // matching the DENSITY slider without ever colliding with backed-up queues!
  _spawnUpstreamInflow(v0Base) {
    const targetSpacing = this._targetLaneSpacing();
    const minSafe = CAR_LEN + MIN_GAP + 0.65;

    for (let l = 0; l < NUM_LANES; l++) {
      // Find the upstream-most car currently occupying lane l's lateral envelope
      let minX = Infinity;
      let tailCar = null;
      for (let i = 0; i < this.cars.length; i++) {
        const o = this.cars[i];
        if (o.lane !== l && Math.abs(o.visualLane - l) >= LAT_ENV) continue;
        if (o.x < minX) {
          minX = o.x;
          tailCar = o;
        }
      }

      const avail = tailCar ? minX - SPAWN_X : 999.0;
      const desiredGap = Math.min(this._laneNextGap[l], targetSpacing * 1.18);
      const jamWaitExtra = tailCar && tailCar.v < 1.2 ? 0.45 : 0.0;
      const needed = Math.max(minSafe + jamWaitExtra, desiredGap);

      if (avail >= needed) {
        const vDesLane = v0Base * (0.95 + l * 0.032);
        let spawnV = vDesLane * 0.96;
        if (tailCar && avail < 16.0) {
          const entryGap = Math.max(0.0, avail - CAR_LEN);
          const safeDist = Math.max(0.0, entryGap - MIN_GAP - 0.35);
          const vSafeIn = tailCar.v + Math.sqrt(2.0 * (CBF_MAX_BRAKE * 0.42) * safeDist);
          // Match tailCar smoothly when entering behind a departing jam so waves exit cleanly off-screen
          const smoothMatch = tailCar.v + Math.max(0.0, (entryGap - 2.4) * 1.15);
          spawnV = clamp(Math.min(spawnV, vSafeIn, smoothMatch), 0.25, vDesLane);
        }

        const colorIdx = Math.floor(this._rng() * 8);
        const typeRoll = this._rng();
        const typeIdx = typeRoll > 0.88 ? 2 : typeRoll > 0.52 ? 1 : 0;
        const car = this._makeCar(l, SPAWN_X, spawnV, colorIdx, typeIdx);
        const initGap = clamp(avail - CAR_LEN, MIN_GAP + 0.3, 18.0);
        car.gapHist.fill(initGap);
        this.cars.push(car);
        this._laneNextGap[l] = targetSpacing * (0.90 + 0.20 * this._rng());
      }
    }
  }

  // Organic convective perturbation on a pure supercritical open freeway (no glare/wreck/heavy merge):
  // Real human drivers occasionally ease off the pedal slightly (e.g. checking a mirror / grade crest).
  // In Free Flow (low density / fast tau), that gentle dip completely damps out;
  // in Phantom Jam (dense + slow tau), the Bando Hopf instability amplifies it into a true
  // backward-marching phantom shockwave while traffic downstream stays 100% open & free!
  _maybeNucleateConvectivePhantomWave(dt, v0Base, tau, mergeRate) {
    if (this.glareOn || this.wreckActive || mergeRate > 0.12) return;
    if (this.gridCount < 44 || tau < 0.58) return;

    this._phantomNucleateTimer -= dt;
    if (this._phantomNucleateTimer > 0) return;

    // Only trigger when the downstream nucleation stretch [50, 68] is currently clear & free-flowing
    let downstreamSlow = false;
    let downstreamCount = 0;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (c.x >= 46.0 && c.x <= 68.0) {
        downstreamCount++;
        if (c.v < v0Base * 0.62) {
          downstreamSlow = true;
          break;
        }
      }
    }

    if (downstreamSlow || downstreamCount < 11) {
      this._phantomNucleateTimer = 1.2;
      return;
    }

    // Pick 2 adjacent middle-lane cars near x ~ 58..63 to exhibit a brief natural human hesitation (~1.25s)
    const nucX = 58.0 + this._rng() * 5.0;
    const baseLane = this._rng() > 0.5 ? 1 : 0;
    let triggered = false;
    for (let dl = 0; dl <= 1; dl++) {
      const lane = baseLane + dl;
      let best = null;
      let bestD = 99;
      for (let i = 0; i < this.cars.length; i++) {
        const c = this.cars[i];
        if (c.lane !== lane || c.x < 52.0 || c.x > 66.0) continue;
        const d = Math.abs(c.x - nucX);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (best) {
        best.hesitate = 1.25;
        triggered = true;
      }
    }

    this._phantomNucleateTimer = triggered ? 6.2 + this._rng() * 2.8 : 1.5;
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

    // 0. Open-boundary upstream highway inflow at SPAWN_X & organic supercritical wave nucleation
    this._spawnUpstreamInflow(v0Base);
    this._maybeNucleateConvectivePhantomWave(dt, v0Base, tau, mergeRate);

    // 1. Spawn & advance curved on-ramp vehicles feeding into Lane 0 at MERGE_X (strict non-overlap!)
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

        // CBF-verified merge safety + forward runway so ramp car rolls forward diagonally onto Lane 0!
        const closingV = Math.max(0, backV - mergedV);
        const cbfStopMargin = MIN_GAP + 0.38 + (closingV * closingV) / (2.0 * (CBF_MAX_BRAKE * 0.85));
        const politeFwd = MIN_GAP + 1.05 + zipperSkill * 0.85;
        const politeBack = cbfStopMargin + 0.45 + zipperSkill * 0.95;

        const canMergeSmooth = scan0.fwdGap >= politeFwd && scan0.backGap >= politeBack;
        const canCutInSafe =
          zipperSkill < 0.45 &&
          distToNose < 1.35 &&
          rc.waiting > 0.25 &&
          scan0.fwdGap >= MIN_GAP + 0.85 &&
          scan0.backGap >= cbfStopMargin;

        if (distToNose < 1.45 && (canMergeSmooth || canCutInSafe)) {
          const newCar = this._makeCar(0, MERGE_X + 0.2, mergedV, rc.colorIdx, rc.typeIdx);
          newCar.fromLane = 0;
          newCar.visualLane = -0.68; // Smoothly drives forward-diagonally from apron into Lane 0!
          newCar.yaw = -0.16;
          newCar.mergeCooldown = 2.2;
          newCar.gapHist.fill(Math.min(18.0, Math.max(0.8, scan0.fwdGap)));
          this.cars.push(newCar);

          // In Bad Merge, the cut-in immediately startles the trailing Lane 0 driver!
          if (!canMergeSmooth && scan0.backCar) {
            scan0.backCar.brake = 1.0;
            scan0.backCar.cbfActive = 1.0;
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

    // Precompute non-wrapping lane-speed bins across [SPAWN_X, EXIT_X] for cross-lane awareness
    const laneBinSpeed = [
      new Float32Array(NUM_BINS),
      new Float32Array(NUM_BINS),
      new Float32Array(NUM_BINS),
      new Float32Array(NUM_BINS),
    ];
    const laneBinCount = [
      new Uint8Array(NUM_BINS),
      new Uint8Array(NUM_BINS),
      new Uint8Array(NUM_BINS),
      new Uint8Array(NUM_BINS),
    ];
    for (const c of this.cars) {
      const bi = clamp(Math.floor(((c.x - SPAWN_X) / SPAN_LEN) * NUM_BINS), 0, NUM_BINS - 1);
      laneBinSpeed[c.lane][bi] += c.v;
      laneBinCount[c.lane][bi]++;
    }
    for (let l = 0; l < NUM_LANES; l++) {
      for (let b = 0; b < NUM_BINS; b++) {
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

      // Cooperative Zipper Merge: when Zipper Skill is high, Lane 0 car strictly upstream
      // of an active ramp merger gently eases speed slightly without hard braking
      if (c.lane === 0 && activeRampMerger && zipperSkill > 0.50) {
        const distBeforeMerge = MERGE_X - c.x;
        if (distBeforeMerge > 1.8 && distBeforeMerge < 6.0 && effGapNow < 5.5) {
          const easeGap = Math.max(effGapNow * 0.78, distBeforeMerge - 1.5);
          if (easeGap < effGapNow) {
            effGapNow = effGapNow * 0.72 + easeGap * 0.28;
          }
        }
      }

      // Driver perception delay ring buffer (reaction lag tau), smoothly ramped across off-screen lead-in
      c.gapHist[c.histHead] = Math.min(28.0, effGapNow);
      c.dvHist[c.histHead] = dvNow;
      const inletBlend = clamp((c.x - SPAWN_X) / 10.0, 0.0, 1.0);
      const effDelay = Math.max(2, Math.round(2 + (delaySteps - 2) * inletBlend));
      const readIdx = (c.histHead - effDelay + HIST_LEN) % HIST_LEN;
      const gapDel = c.gapHist[readIdx];
      const dvDel = c.dvHist[readIdx];
      c.histHead = (c.histHead + 1) % HIST_LEN;

      // Local desired speed (inner lanes slightly faster than outer merge lane 0)
      let vDes = v0Base * (0.95 + c.lane * 0.032) * c.vBias;

      // Sun Glare optical slowdown band!
      let glareHit = 0;
      if (this.glareOn) {
        const dxGlare = Math.abs(c.x - this.glareX);
        if (dxGlare < this.glareHalfWidth) {
          glareHit = 0.5 * (1.0 + Math.cos((dxGlare / this.glareHalfWidth) * Math.PI));
          vDes *= 1.0 - glareHit * (0.58 + caution * 0.16);
        }
      }
      c.glareFactor += (glareHit - c.glareFactor) * 0.25;

      // Subtle adjacent-lane awareness (strictly non-wrapping bin ahead!)
      const bi = clamp(Math.floor(((c.x - SPAWN_X) / SPAN_LEN) * NUM_BINS), 0, NUM_BINS - 1);
      const biAhead = Math.min(NUM_BINS - 1, bi + 1);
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

      // Organic brief human hesitation in supercritical open traffic (then driver accelerates cleanly away!)
      if (c.hesitate > 0) {
        c.hesitate = Math.max(0, c.hesitate - dt);
        nomAcc = Math.min(nomAcc, -8.2);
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
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      c._prevX = c.x;
      c._prevVisualLane = c.visualLane;
      c.v = clamp(c.v + c.a * dt, 0.0, v0Base * 1.14);

      // Nonholonomic Ackermann car kinematics: |v_lat| <= c.v * MAX_STEER_TAN (~22.8 deg max heading!)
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

      // Advance strictly forward along the open freeway conserving total speed along diagonal path
      const fwdWorld = Math.sqrt(Math.max(0.0, c.v * c.v - latWorld * latWorld));
      c.x += fwdWorld * dt;

      if (c.mergeCooldown > 0) c.mergeCooldown -= dt;

      // Blazing crimson brake lights on CBF ABS slam, deceleration, or stop-and-go creep!
      const brakingTarget =
        c.cbfActive > 0.5
          ? 1.0
          : c.a < -0.65 || c.brakeTap > 0 || c.hesitate > 0
            ? clamp((-c.a - 0.35) / 4.0 + (c.brakeTap > 0 ? 0.65 : 0), 0.35, 1.0)
            : c.v < v0Base * 0.22
              ? 0.65
              : 0.0;
      c.brake += (brakingTarget - c.brake) * 0.34;
    }

    // 4. Hard 2D Non-Overlap Invariant Pass (front-to-back along open road, ZERO wrap-around!)
    //    Processing downstream cars first guarantees pushbacks cascade cleanly upstream without residual overlap.
    const order = this.cars.slice().sort((a, b) => b.x - a.x);
    for (let sweep = 0; sweep < 2; sweep++) {
      for (let i = 0; i < order.length; i++) {
        const c = order[i];
        const { gapNow, leadV, leadCar } = this._findTightestLeader(c);
        if (gapNow < MIN_GAP) {
          const pushBack = MIN_GAP - gapNow + 0.02;
          c.x = Math.max(SPAWN_X - 2.0, c.x - pushBack);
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
    //     Guarantees net |dz| <= max(0, netDx) * MAX_STEER_TAN even if emergency separation braked a car!
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      const netDx = c.x - c._prevX;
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

    // 4c. Open Downstream Horizon Exit: despawn vehicles cleanly once they drive past EXIT_X!
    for (let i = this.cars.length - 1; i >= 0; i--) {
      if (this.cars[i].x > EXIT_X) {
        if (this.cars[i].id === this.brakeTapCarId) {
          this.brakeTapCarId = -1;
          this.brakeTapTimer = 0;
        }
        this.cars.splice(i, 1);
      }
    }

    // 5. Full 4-Lane MOBIL Opportunistic Lane-Changing (with Occasional Impatient Cut-Ins!)
    //    Strictly requires forward motion OR open forward runway so cars only steer diagonally forward!
    const impatientProb = 0.05 + (1.0 - caution) * 0.14;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (c.mergeCooldown > 0 || Math.abs(c.visualLane - c.lane) > 0.08) continue;
      // Don't start brand-new lane changes off the visible edges
      if (c.x < SPAWN_X + 2.0 || c.x > EXIT_X - 4.0) continue;

      const curScan = this._scanLaneAt(c.lane, c.x, c.id);
      const dWreckAhead =
        this.wreckActive && c.lane === this.wreckLane && this.wreckX > c.x
          ? this.wreckX - c.x - (CAR_LEN + 0.95)
          : 999.0;
      const blockedByWreck = dWreckAhead < 18.0;
      const effCurFwd = Math.min(curScan.fwdGap, dWreckAhead);

      // Nonholonomic runway check: never try to pull out while boxed dead-stopped bumper-to-bumper!
      const hasForwardRunway = blockedByWreck
        ? c.v >= 0.85 || effCurFwd >= 0.90
        : c.v >= 1.25 || effCurFwd >= 1.15;
      if (!hasForwardRunway) continue;

      const stuckInSlow =
        c.v < v0Base * 0.72 &&
        (curScan.fwdGap < 5.2 || (curScan.leadCar && curScan.leadCar.v < c.v + 0.8));

      if (!blockedByWreck && !stuckInSlow) continue;
      if (!blockedByWreck && this._rng() > 0.16) continue;

      const candidates = [];
      if (c.lane < NUM_LANES - 1) candidates.push(c.lane + 1);
      if (c.lane > 0) candidates.push(c.lane - 1);

      let chosenLane = -1;
      let bestScore = -1;
      let triggeredCutInBack = null;

      for (let ci = 0; ci < candidates.length; ci++) {
        const candL = candidates[ci];
        if (
          this.wreckActive &&
          candL === this.wreckLane &&
          this.wreckX > c.x - 1.5 &&
          this.wreckX - c.x < 16.0
        ) {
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
        const cbfFloor = MIN_GAP + 0.42 + (closingV * closingV) / (2.0 * (CBF_MAX_BRAKE * 0.82));
        const politeMargin = cbfFloor + 1.15 + caution * 1.1;

        let allowed = false;
        let isCutIn = false;
        if (scan.backGap >= politeMargin) {
          allowed = true;
        } else if (scan.backGap >= cbfFloor && (blockedByWreck || this._rng() < impatientProb)) {
          allowed = true;
          isCutIn = true;
        }

        if (allowed) {
          const score = Math.min(24.0, scan.fwdGap) + leadSpd * 0.6 + (candL > c.lane ? 0.35 : 0.0);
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
        if (triggeredCutInBack) {
          triggeredCutInBack.brake = 1.0;
          triggeredCutInBack.cbfActive = 1.0;
        }
      }
    }

    // 6. Update spatial speed bins & overhead Speed Probe telemetry
    let sumSpeed = 0;
    let visCount = 0;
    const binSum = new Float32Array(36);
    const binCnt = new Uint8Array(36);
    for (const c of this.cars) {
      if (c.x >= 0 && c.x < ROAD_LEN) {
        sumSpeed += c.v;
        visCount++;
        const b = Math.min(35, Math.floor((c.x / ROAD_LEN) * 36));
        binSum[b] += c.v * UNITS_TO_MPH;
        binCnt[b]++;
      }
    }
    this.meanSpeedMph = visCount > 0 ? (sumSpeed / visCount) * UNITS_TO_MPH : this.current;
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
      const d = Math.abs(c.x - this.probeX);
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
