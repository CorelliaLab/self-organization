// Coupled 2D Enthalpy Phase-Change, Free-Surface & Headspace Gas Solver
// ---------------------------------------------------------------------
// Models strictly mass-conserving H2O inside a sealed glass thermal chamber with
// an explicit physical waterline separating the condensed lower pool (Ice / Melting /
// Liquid / Boiling Water) from the upper headspace gas (Air N2/O2 <-> Humid Air <-> Steam):
//   - Enthalpy H(x, y) -> exact Temperature T(x, y) + equilibrium Solid / Liquid / Vapor
//     with genuine latent-heat plateaus at Melt (T_melt) and Boil (T_boil).
//   - Dynamic waterline `waterSurfaceFrac` rises slightly on freezing (~66.5% height),
//     sits at ~63.5% when 100% liquid, drops smoothly as boiling transfers H2O mass
//     into the upper headspace steam reservoir, and rises back as steam condenses!
//   - Strictly 0% liquid water when fully frozen (Solid Ice = 100% ice, 0% liquid).
//   - Below waterline: Ice, Melting, Liquid, or Boiling Water (submerged nucleate boiling).
//   - Above waterline: Dry Air (N2/O2), Humid Air, or swirling hot Steam depending on
//     boiled vapor mass & evaporation humidity!
//   - Salt (NaCl, 0..100%) depresses T_melt (0°C -> -16°C) and elevates T_boil (+5.5°C).
//   - Pressure (0.4..2.5 atm) shifts T_boil via Clausius–Clapeyron (~74°C .. 126°C).
//   - Exposes `manifoldEnergy` tightly synced with `sampleVy` so molecular microscope
//     motion directly mirrors Phase Manifold activity!

const LATENT_FUSION = 22.0; // Latent heat band width (solid <-> liquid)
const LATENT_VAPOR = 56.0;  // Realistic larger enthalpy of vaporization (liquid <-> vapor)
const DT = 0.022;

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

export class PhaseChangeSim {
  constructor(nx = 48, ny = 32) {
    this.nx = nx;
    this.ny = ny;
    this.size = nx * ny;
    // Nominal top row of the full condensed water/ice pool (~65% of sealed chamber height)
    this.condMaxJ = Math.round(0.65 * (ny - 1));

    // 6 physical dock knobs mapped onto shared controller fields:
    this.gridCount = 62.0;      // Slot 1: Lamp Heat (0 .. 100 %)
    this.rudderSpacing = 18.0;  // Slot 2: Ambient Temp (-20 .. 130 °C)
    this.rudderSize = 0.0;      // Slot 3: Salt NaCl concentration (0 .. 100 %, down to exact 0!)
    this.stiffness = 1.00;      // Slot 4: Chamber Pressure (0.40 .. 2.50 atm)
    this.current = 0.36;        // Slot 5: Viscosity / Damping (0.15 .. 1.00)
    this.flowAngle = 0.55;      // Slot 6: Lamp Focus width (0.25 .. 1.00)

    // Toggleable & draggable physical laboratory apparatus
    this.lampOn = true;
    this.lampXFrac = 0.32;
    this.chillRodActive = false;
    this.chillXFrac = 0.74;

    // 2D fields (row-major: j=0 is tank floor, j=ny-1 is sealed glass lid)
    this.H = new Float32Array(this.size);
    this.H0 = new Float32Array(this.size);
    this.T = new Float32Array(this.size);

    // Thermodynamic equilibrium fractions directly from enthalpy H
    this.eqSolid = new Float32Array(this.size);
    this.eqLiquid = new Float32Array(this.size);
    this.eqVapor = new Float32Array(this.size);

    // Region-partitioned physical occupancy fields (respecting free waterline!)
    this.solid = new Float32Array(this.size);  // Ice fraction (0 above waterline)
    this.liquid = new Float32Array(this.size); // Liquid water occupancy (0 above waterline or in solid ice)
    this.vapor = new Float32Array(this.size);  // Boiling void intensity below waterline / Steam frac above waterline
    this.air = new Float32Array(this.size);    // Dry air (N2/O2) fraction above waterline (0 below waterline)

    // 2D Boussinesq velocity & pressure fields
    this.vx = new Float32Array(this.size);
    this.vy = new Float32Array(this.size);
    this.vyMean = new Float32Array(this.size);
    this.vx0 = new Float32Array(this.size);
    this.vy0 = new Float32Array(this.size);
    this.div = new Float32Array(this.size);
    this.p = new Float32Array(this.size);

    // Column profiles across the condensed lower pool (used by sculpted ice & water shaders!)
    this.colIce = new Float32Array(nx);
    this.colLiquid = new Float32Array(nx);
    this.colVapor = new Float32Array(nx);
    this.colTemp = new Float32Array(nx);

    // Dynamic free-surface waterline (fraction of full chamber height TANK_H)
    this.waterSurfaceFrac = 0.635;

    // Global sealed-chamber mass accounting (strictly solid + liquid + vapor === 1.0)
    this.globalIceFrac = 0.0;
    this.globalLiquidFrac = 1.0;
    this.globalVaporFrac = 0.0;
    this.headspaceSteamFrac = 0.0;
    this.avgTemp = 20.0;
    this.condensationRate = 0.0;
    this._prevVaporFrac = 0.0;

    // Tank physical shake & damped water slosh state ("Shake" button)
    this.tankShakeX = 0.0;
    this.tankShakeVel = 0.0;
    this.sloshAmp = 0.0;
    this.sloshVel = 0.0;
    this.sloshPhase = 0.0;

    // Nonlinear thermal-plume oscillation state (Rayleigh–Bénard shedding + boiling chaos)
    this.simTime = 0.0;
    this._plumePhase1 = 0.0;
    this._plumePhase2 = 0.0;
    this._boilChaosX = 0.42;
    this._boilChaosY = -0.31;
    this._boilChaosZ = 0.58;
    this._rand = mulberry32(4242);

    // Probe signal smoothing + tracked activity metric for Phase Manifold <-> Microscope lockstep
    this._probeVySmooth = 0.0;
    this._probeActivitySmooth = 0.0;

    this.reset(true);
  }

  get flowSpeed() {
    return 0.05;
  }

  get meltPoint() {
    const saltFrac = clamp(this.rudderSize / 100.0, 0.0, 1.0);
    return -16.0 * saltFrac; // 0°C at 0% salt -> -16°C at 100% salt
  }

  get boilPoint() {
    const saltFrac = clamp(this.rudderSize / 100.0, 0.0, 1.0);
    const atm = clamp(this.stiffness, 0.4, 2.5);
    return 100.0 + 28.0 * Math.log(atm) + 5.5 * saltFrac;
  }

  // Exact local waterline height in grid Y units (includes gentle liquid slosh wave)
  surfaceGyAt(gx) {
    if (this.waterSurfaceFrac <= 0.015) return -1.0;
    const xNorm = clamp(gx / (this.nx - 1), 0.0, 1.0);
    const mobility = 1.0 - this.globalIceFrac;
    const sloshTilt = (xNorm - 0.5) * this.sloshAmp * 0.085 * mobility;
    const frac = clamp(this.waterSurfaceFrac + sloshTilt, 0.02, 0.72);
    return frac * (this.ny - 1);
  }

  // Compatibility rock/probe getters for shared main.js
  get rockX() {
    return this.chillXFrac * (this.nx - 1);
  }
  get rockY() {
    return this.chillRodActive ? this.ny * 0.5 : 2.0;
  }

  setParams(params, resetWorld = false) {
    if (params.gridCount !== undefined) this.gridCount = clamp(params.gridCount, 0, 100);
    if (params.rudderSpacing !== undefined) this.rudderSpacing = clamp(params.rudderSpacing, -20, 130);
    if (params.rudderSize !== undefined) this.rudderSize = clamp(params.rudderSize, 0, 100);
    if (params.stiffness !== undefined) this.stiffness = clamp(params.stiffness, 0.4, 2.5);
    if (params.current !== undefined) this.current = clamp(params.current, 0.15, 1.0);
    if (params.flowAngle !== undefined) this.flowAngle = clamp(params.flowAngle, 0.25, 1.0);
    if (params.lampOn !== undefined) this.lampOn = Boolean(params.lampOn);
    if (params.lampXFrac !== undefined) this.lampXFrac = clamp(params.lampXFrac, 0.14, 0.86);
    if (params.chillRodActive !== undefined) this.chillRodActive = Boolean(params.chillRodActive);
    if (params.chillXFrac !== undefined) this.chillXFrac = clamp(params.chillXFrac, 0.14, 0.86);

    if (resetWorld) {
      this.reset(true, params.initTempOffset ?? 0);
    } else {
      this._updatePhasesFromEnthalpy(false);
    }
  }

  toggleLamp() {
    this.lampOn = !this.lampOn;
  }

  toggleChillRod() {
    this.chillRodActive = !this.chillRodActive;
  }

  setLampXFrac(frac) {
    this.lampXFrac = clamp(frac, 0.14, 0.86);
  }

  setChillXFrac(frac) {
    this.chillXFrac = clamp(frac, 0.14, 0.86);
  }

  // Physical tank jolt ("Shake" button): rattles the tank and excites liquid slosh & eddies!
  injectShake() {
    const dir = this.tankShakeVel >= 0 ? 1 : -1;
    this.tankShakeVel = -dir * 9.5;
    // Rigid solid ice barely sloshes; liquid water sloshes vigorously!
    const fluidity = clamp(this.globalLiquidFrac + this.globalVaporFrac * 0.45, 0.0, 1.0);
    this.sloshVel += -dir * (2.2 + fluidity * 7.2);

    const { nx, ny, vx, vy, solid } = this;
    for (let j = 1; j < ny - 1; j++) {
      const yNorm = j / (ny - 1);
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const idx = row + i;
        const mob = 1.0 - solid[idx];
        if (mob <= 0.04) continue;
        const xNorm = i / (nx - 1);
        vx[idx] += -dir * mob * (0.40 + 0.60 * yNorm) * 0.56;
        vy[idx] += dir * mob * (xNorm - 0.5) * 0.66;
      }
    }
  }

  _tempToEnthalpy(temp) {
    const Tm = this.meltPoint;
    const Tb = this.boilPoint;
    if (temp < Tm) return temp;
    if (temp < Tb) return Tm + LATENT_FUSION + (temp - Tm);
    return Tm + LATENT_FUSION + (Tb - Tm) + LATENT_VAPOR + (temp - Tb);
  }

  reset(fromAmbient = true, initTempOffset = 0) {
    this.simTime = 0.0;
    this._plumePhase1 = 0.3;
    this._plumePhase2 = 1.1;
    this._boilChaosX = 0.42;
    this._boilChaosY = -0.31;
    this._boilChaosZ = 0.58;
    this._rand = mulberry32(4242);

    this.vx.fill(0);
    this.vy.fill(0);
    this.vyMean.fill(0);
    this.vx0.fill(0);
    this.vy0.fill(0);
    this.p.fill(0);
    this.div.fill(0);

    this.tankShakeX = 0.0;
    this.tankShakeVel = 0.0;
    this.sloshAmp = 0.0;
    this.sloshVel = 0.0;
    this.sloshPhase = 0.0;
    this._probeVySmooth = 0.0;
    this._probeTraceVySmooth = 0.0;
    this._probeActivitySmooth = 0.0;

    const baseTemp = (fromAmbient ? this.rudderSpacing : 20.0) + initTempOffset;
    const lampEff = this.lampOn ? this.gridCount / 100.0 : 0.0;
    const lampCx = this.lampXFrac * (this.nx - 1);
    const chillCx = this.chillXFrac * (this.nx - 1);
    const focusW = 5.0 + this.flowAngle * 11.0;

    for (let j = 0; j < this.ny; j++) {
      const yFrac = j / (this.ny - 1);
      const row = j * this.nx;
      const inUpper = j > this.condMaxJ;
      for (let i = 0; i < this.nx; i++) {
        const dxL = i - lampCx;
        const beam = Math.exp(-(dxL * dxL) / (2 * focusW * focusW));
        const lampHot = lampEff * beam * (inUpper ? 0.48 : 1.0 - yFrac * 0.35);
        let chillCool = 0.0;
        if (this.chillRodActive) {
          const dxC = i - chillCx;
          const dyC = j - this.condMaxJ * 0.65;
          chillCool = Math.exp(-(dxC * dxC * 0.065 + dyC * dyC * 0.016)) * 28.0;
        }
        const ambientStart = inUpper ? this.rudderSpacing + initTempOffset * 0.35 : baseTemp;
        const localT = ambientStart + lampHot * 62.0 - chillCool;
        this.H[row + i] = this._tempToEnthalpy(localT);
      }
    }

    this._updatePhasesFromEnthalpy(true);
    this._prevVaporFrac = this.globalVaporFrac;
    this.condensationRate = 0.0;
  }

  _updatePhasesFromEnthalpy(snap = false) {
    const {
      nx,
      ny,
      condMaxJ,
      H,
      T,
      eqSolid,
      eqLiquid,
      eqVapor,
      solid,
      liquid,
      vapor,
      air,
      colIce,
      colLiquid,
      colVapor,
      colTemp,
    } = this;

    const Tm = this.meltPoint;
    const Tb = this.boilPoint;
    const H1 = Tm;
    const H2 = Tm + LATENT_FUSION;
    const H3 = H2 + Math.max(12.0, Tb - Tm);
    const H4 = H3 + LATENT_VAPOR;

    colIce.fill(0);
    colLiquid.fill(0);
    colVapor.fill(0);
    colTemp.fill(0);

    // 1. Decode local enthalpy H[idx] -> T[idx] and thermodynamic equilibrium phases
    let sumIce = 0;
    let sumLiq = 0;
    let sumVap = 0;
    let sumT = 0;
    let condCells = 0;
    let surfaceTempSum = 0;

    for (let j = 0; j < ny; j++) {
      const row = j * nx;
      const inCondNominal = j <= condMaxJ;
      for (let i = 0; i < nx; i++) {
        const idx = row + i;
        const h = H[idx];
        let t, s, l, v;
        if (h <= H1) {
          t = h;
          s = 1.0;
          l = 0.0;
          v = 0.0;
        } else if (h < H2) {
          t = Tm + ((h - H1) / LATENT_FUSION) * 0.35;
          l = (h - H1) / LATENT_FUSION;
          s = 1.0 - l;
          v = 0.0;
        } else if (h <= H3) {
          t = Tm + (h - H2);
          s = 0.0;
          l = 1.0;
          v = 0.0;
        } else if (h < H4) {
          t = Tb + ((h - H3) / LATENT_VAPOR) * 0.45;
          v = (h - H3) / LATENT_VAPOR;
          l = 1.0 - v;
          s = 0.0;
        } else {
          t = Tb + (h - H4);
          s = 0.0;
          l = 0.0;
          v = 1.0;
        }

        // Clean solid crystal snap when thoroughly frozen (zero trace liquid flicker!)
        if (s >= 0.975) {
          s = 1.0;
          l = 0.0;
          v = 0.0;
        }

        T[idx] = t;
        eqSolid[idx] = s;
        eqLiquid[idx] = l;
        eqVapor[idx] = v;

        if (inCondNominal) {
          sumIce += s;
          sumLiq += l;
          sumVap += v;
          sumT += t;
          condCells++;
        }
        if (j === condMaxJ) {
          surfaceTempSum += t;
        }
      }
    }

    const invCond = 1.0 / Math.max(1, condCells);
    this.globalIceFrac = sumIce * invCond;
    this.globalLiquidFrac = sumLiq * invCond;
    this.globalVaporFrac = sumVap * invCond;
    this.avgTemp = sumT * invCond;

    // Clean full-freeze clamp (guaranteed 100% ice, 0% liquid water!)
    if (this.globalIceFrac > 0.992 && this.globalVaporFrac < 0.001) {
      this.globalIceFrac = 1.0;
      this.globalLiquidFrac = 0.0;
      this.globalVaporFrac = 0.0;
    }

    // 2. Dynamic physical waterline height from strictly conserved condensed mass!
    const condensedTotal = clamp(this.globalIceFrac + this.globalLiquidFrac, 0.0, 1.0);
    const fullLevel = 0.635 + 0.03 * this.globalIceFrac; // Ice expands slightly vs liquid!
    const targetSurfaceFrac =
      condensedTotal < 0.015 ? 0.0 : fullLevel * Math.pow(condensedTotal, 0.66);

    if (snap) {
      this.waterSurfaceFrac = targetSurfaceFrac;
    } else {
      this.waterSurfaceFrac += (targetSurfaceFrac - this.waterSurfaceFrac) * 0.08;
    }

    const surfaceJ = Math.floor(this.waterSurfaceFrac * (ny - 1));
    const avgSurfaceT = surfaceTempSum / nx;
    // Gentle ambient evaporation humidity above warm non-boiling liquid water
    const evapHumidity =
      clamp((avgSurfaceT - 42.0) / 58.0, 0.0, 1.0) * 0.14 * (1.0 - this.globalIceFrac);

    // 3. Populate region-aware physical fields (Condensed Zone <= surfaceJ vs Headspace Gas > surfaceJ)
    let headSteamSum = 0;
    let headCells = 0;
    const colCount = Math.max(1, surfaceJ + 1);

    for (let j = 0; j < ny; j++) {
      const row = j * nx;
      const inHeadspace = this.waterSurfaceFrac < 0.015 || j > surfaceJ;

      for (let i = 0; i < nx; i++) {
        const idx = row + i;
        if (!inHeadspace) {
          const s = this.globalIceFrac >= 0.995 ? 1.0 : eqSolid[idx];
          const v = this.globalIceFrac >= 0.995 ? 0.0 : eqVapor[idx];
          const l = 1.0 - s; // Submerged boiling water is still a liquid body with nucleating bubbles!
          solid[idx] = s;
          liquid[idx] = l;
          vapor[idx] = v;
          air[idx] = 0.0;

          colIce[i] += s;
          colLiquid[i] += l;
          colVapor[i] += v;
          colTemp[i] += T[idx];
        } else {
          // Upper sealed headspace: Dry Air (N2/O2) smoothly displaced by boiling Steam H2O!
          const plumeGain = 0.76 + 0.44 * eqVapor[idx];
          const steamF = clamp(
            this.globalVaporFrac * 1.55 * plumeGain + evapHumidity,
            0.0,
            0.96
          );
          solid[idx] = 0.0;
          liquid[idx] = 0.0;
          vapor[idx] = steamF;
          air[idx] = 1.0 - steamF;
          headSteamSum += steamF;
          headCells++;
        }
      }
    }

    const invCol = 1.0 / colCount;
    for (let i = 0; i < nx; i++) {
      colIce[i] *= invCol;
      colLiquid[i] *= invCol;
      colVapor[i] *= invCol;
      colTemp[i] *= invCol;
    }

    this.headspaceSteamFrac = headCells > 0 ? headSteamSum / headCells : 0.0;

    if (!snap) {
      const dVap = this.globalVaporFrac - this._prevVaporFrac;
      const rawCond =
        Math.max(0.0, -dVap * 320.0) +
        (this.globalVaporFrac > 0.04 && this.avgTemp < Tb + 5 ? this.globalVaporFrac * 0.42 : 0.0);
      const rate = rawCond > this.condensationRate ? 0.24 : 0.035;
      this.condensationRate += (Math.min(1.0, rawCond) - this.condensationRate) * rate;
    }
    this._prevVaporFrac = this.globalVaporFrac;
  }

  _setBoundaryVel() {
    const { nx, ny, vx, vy } = this;
    for (let i = 0; i < nx; i++) {
      vx[i] = 0;
      vy[i] = 0;
      vx[(ny - 1) * nx + i] = 0;
      vy[(ny - 1) * nx + i] = 0;
    }
    for (let j = 0; j < ny; j++) {
      const r = j * nx;
      vx[r] = 0;
      vy[r] = 0;
      vx[r + nx - 1] = 0;
      vy[r + nx - 1] = 0;
    }
  }

  _projectVelocity(iters = 8) {
    const { nx, ny, vx, vy, div, p } = this;
    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const idx = row + i;
        div[idx] = -0.5 * (vx[idx + 1] - vx[idx - 1] + vy[idx + nx] - vy[idx - nx]);
        p[idx] = 0.0;
      }
    }

    for (let k = 0; k < iters; k++) {
      for (let j = 1; j < ny - 1; j++) {
        const row = j * nx;
        for (let i = 1; i < nx - 1; i++) {
          const idx = row + i;
          p[idx] = (div[idx] + p[idx - 1] + p[idx + 1] + p[idx - nx] + p[idx + nx]) * 0.25;
        }
      }
    }

    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const idx = row + i;
        vx[idx] -= 0.5 * (p[idx + 1] - p[idx - 1]);
        vy[idx] -= 0.5 * (p[idx + nx] - p[idx - nx]);
      }
    }
    this._setBoundaryVel();
  }

  _advectField(dst, src, u, v, dtScale) {
    const { nx, ny } = this;
    const maxX = nx - 1.501;
    const maxY = ny - 1.501;
    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const idx = row + i;
        let x = i - u[idx] * dtScale;
        let y = j - v[idx] * dtScale;
        if (x < 0.5) x = 0.5; else if (x > maxX) x = maxX;
        if (y < 0.5) y = 0.5; else if (y > maxY) y = maxY;
        const i0 = x | 0;
        const j0 = y | 0;
        const s1 = x - i0;
        const s0 = 1.0 - s1;
        const t1 = y - j0;
        const t0 = 1.0 - t1;
        const r0 = j0 * nx;
        const r1 = r0 + nx;
        dst[idx] =
          s0 * (t0 * src[r0 + i0] + t1 * src[r1 + i0]) +
          s1 * (t0 * src[r0 + i0 + 1] + t1 * src[r1 + i0 + 1]);
      }
    }
  }

  step() {
    this.simTime += DT;

    const { nx, ny, H, H0, T, solid, eqVapor, vapor, vx, vy, vx0, vy0 } = this;

    // 0. Damped physical tank shake & liquid surface slosh
    const shakeK = 68.0;
    const shakeC = 7.4;
    this.tankShakeVel += (-shakeK * this.tankShakeX - shakeC * this.tankShakeVel) * DT;
    this.tankShakeX += this.tankShakeVel * DT;

    const sloshK = 14.5;
    const sloshC = 1.15 + this.current * 1.4;
    this.sloshVel += (-sloshK * this.sloshAmp - sloshC * this.sloshVel) * DT;
    this.sloshAmp += this.sloshVel * DT;
    this.sloshPhase += DT * 4.2;

    const lampEff = this.lampOn ? this.gridCount / 100.0 : 0.0;
    const ambientT = this.rudderSpacing;
    const ambientH = this._tempToEnthalpy(ambientT);
    const chillOn = this.chillRodActive;
    const lampCx = this.lampXFrac * (nx - 1);
    const chillCx = this.chillXFrac * (nx - 1);
    const focusW = 4.2 + this.flowAngle * 10.5;
    const inv2Focus2 = 1.0 / (2.0 * focusW * focusW);
    const visc = clamp(this.current, 0.15, 1.0);
    const fluidity = 1.0 - this.globalIceFrac;
    const surfaceJ = Math.floor(this.waterSurfaceFrac * (ny - 1));

    // 1. Advance Rayleigh–Bénard thermal boundary-layer shedding & boiling chaos clocks
    const gradStrength = lampEff + (chillOn ? 0.45 : 0.0) + this.globalVaporFrac * 0.9;
    const omegaBase = (2.35 + (1.0 - visc) * 1.15) * (0.80 + lampEff * 0.40);
    this._plumePhase1 += DT * omegaBase;
    this._plumePhase2 += DT * omegaBase * 1.6180339;

    const lx = this._boilChaosX;
    const ly = this._boilChaosY;
    const lz = this._boilChaosZ;
    const dtC = DT * 2.2;
    this._boilChaosX = lx + (-ly - lz) * dtC;
    this._boilChaosY = ly + (lx + 0.24 * ly) * dtC;
    this._boilChaosZ = lz + (0.20 + lz * (lx - 5.2)) * dtC;
    if (Math.abs(this._boilChaosX) > 22 || Math.abs(this._boilChaosZ) > 28) {
      this._boilChaosX = 0.4;
      this._boilChaosY = -0.3;
      this._boilChaosZ = 0.6;
    }

    // 2. Thermal Enthalpy Step
    const diffK = 0.085;
    const wallCoolRate = 0.0028;
    const chillTargetH = this._tempToEnthalpy(Math.min(-18.0, ambientT - 38.0));

    const plumeMod1 = fluidity > 0.12 && gradStrength > 0.15 ? Math.sin(this._plumePhase1) : 0.0;
    const plumeMod2 = chillOn && fluidity > 0.15 ? Math.sin(this._plumePhase2) : 0.0;

    for (let j = 0; j < ny; j++) {
      const row = j * nx;
      const yFrac = j / (ny - 1);
      const inHeadspace = this.waterSurfaceFrac < 0.015 || j > surfaceJ;
      // Infrared beam heats the floor & liquid intensely; air above absorbs less directly unless filled with steam!
      const depthProfile = inHeadspace
        ? 0.22 + this.headspaceSteamFrac * 0.42
        : Math.exp(-yFrac * 1.55) * 0.72 + 0.30;
      const isBorderY = j === 0 || j === ny - 1;

      for (let i = 0; i < nx; i++) {
        const idx = row + i;
        let h = H[idx];

        const iL = i > 0 ? i - 1 : 0;
        const iR = i < nx - 1 ? i + 1 : nx - 1;
        const jD = j > 0 ? j - 1 : 0;
        const jU = j < ny - 1 ? j + 1 : ny - 1;
        const lap = H[row + iL] + H[row + iR] + H[jD * nx + i] + H[jU * nx + i] - 4.0 * h;
        h += lap * diffK;

        // Infrared Heat Lamp localized energy injection
        if (lampEff > 0.001) {
          const dxL = i - lampCx;
          const beam = Math.exp(-(dxL * dxL) * inv2Focus2) * depthProfile;
          // Calibrated power: warms Convection to ~45-58°C and sustains vigorous dynamic Boiling equilibrium!
          const lampPower = lampEff * (0.37 + 0.055 * plumeMod1) * beam;
          h += lampPower;
        }

        // Insertable Copper Chill Rod: actively saps heat locally & builds organic frost sleeve!
        if (chillOn && j >= 2 && j <= ny - 2) {
          const dxC = i - chillCx;
          const rodProfile = Math.exp(-(dxC * dxC) * 0.13);
          const rodStrength = inHeadspace ? 0.018 : 0.032 + 0.006 * plumeMod2;
          h += (chillTargetH - h) * rodStrength * rodProfile;
        }

        // Sealed glass walls & lid radiate/conduct smoothly toward Ambient Temp (100% reversible!)
        const isBorderX = i === 0 || i === nx - 1;
        const boundaryMul = isBorderY || isBorderX ? 2.4 : inHeadspace ? 1.15 : 0.54;
        const topCoolBonus = j >= ny - 3 && ambientT < this.boilPoint ? 2.1 : 1.0;
        h += (ambientH - h) * wallCoolRate * boundaryMul * topCoolBonus;

        // Physically, excess boiling energy inside the liquid escapes into latent vaporization
        // rather than superheating bulk liquid far above T_boil!
        const hMaxLocal = !inHeadspace && ambientT < this.boilPoint + 8
          ? this.meltPoint + LATENT_FUSION + Math.max(12.0, this.boilPoint - this.meltPoint) + LATENT_VAPOR * 1.18
          : 235.0;
        H0[idx] = clamp(h, -32.0, hMaxLocal);
      }
    }

    for (let i = 0; i < nx; i++) {
      H[i] = H0[i];
      H[(ny - 1) * nx + i] = H0[(ny - 1) * nx + i];
    }
    for (let j = 0; j < ny; j++) {
      const r = j * nx;
      H[r] = H0[r];
      H[r + nx - 1] = H0[r + nx - 1];
    }
    this._advectField(H, H0, vx, vy, 0.34);

    this._updatePhasesFromEnthalpy(false);

    // 3. Buoyant Boussinesq Momentum Step (Brinkman solid-ice lock + Liquid Rolls + Headspace Air/Steam!)
    const meanT = this.avgTemp;
    const damping = 1.0 - (0.045 + visc * 0.12);
    const boilFrac = this.globalVaporFrac;
    const isBoiling = boilFrac > 0.045;
    const boilWave = isBoiling
      ? Math.tanh(this._boilChaosX * 0.22) + 0.45 * Math.sin(this._boilChaosZ * 0.85)
      : 0.0;

    const rayleighGain = clamp((1.15 - visc) * 0.85, 0.15, 1.0);
    const hasThermalDrive = lampEff > 0.04 || chillOn || boilFrac > 0.04;
    const newSurfaceJ = Math.floor(this.waterSurfaceFrac * (ny - 1));
    const allFrozenCalm = this.globalIceFrac >= 0.96 && !this.lampOn && !chillOn;

    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      const inHeadspace = this.waterSurfaceFrac < 0.015 || j > newSurfaceJ;
      // Normalized vertical coordinate within either the condensed liquid pool or the headspace!
      const poolYNorm = inHeadspace
        ? clamp((j - newSurfaceJ) / Math.max(2, ny - 1 - newSurfaceJ), 0, 1)
        : clamp(j / Math.max(2, newSurfaceJ), 0, 1);

      for (let i = 1; i < nx - 1; i++) {
        const idx = row + i;
        const mob = 1.0 - solid[idx];

        if (mob <= 0.02 || (inHeadspace && allFrozenCalm)) {
          vx0[idx] = 0.0;
          vy0[idx] = 0.0;
          continue;
        }

        let u = vx[idx] * damping;
        let v = vy[idx] * damping;

        // Region mobility scaling: calm dry air moves gently, liquid rolls strongly, hot steam plumes churn vigorously!
        const gasGain = inHeadspace ? 0.20 + vapor[idx] * 0.95 : 1.0;

        const dT = T[idx] - meanT;
        const vapBoost = 1.0 + eqVapor[idx] * 1.4;
        v += dT * 0.0022 * mob * vapBoost * rayleighGain * gasGain;

        if (hasThermalDrive) {
          const dxL = (i - lampCx) / (nx * 0.5);
          const xNorm = i / (nx - 1);
          const envY = Math.sin(poolYNorm * Math.PI);

          // Smooth Busse periodic roll weakens as violent nucleate boiling takes over
          const laminarFade = 1.0 - clamp(boilFrac * 1.4, 0.0, 0.78);
          const rollAmp1 = lampEff * rayleighGain * (0.018 + 0.062 * plumeMod1 * laminarFade) * gasGain;
          v += Math.cos(dxL * Math.PI * 0.92) * envY * rollAmp1 * mob;
          u += Math.sin(dxL * Math.PI * 0.92) * Math.cos(poolYNorm * Math.PI) * rollAmp1 * 0.72 * mob;

          if (chillOn) {
            const dxC = (i - chillCx) / (nx * 0.42);
            const rollAmp2 = rayleighGain * (0.015 + 0.032 * plumeMod2 * laminarFade) * gasGain;
            v -= Math.cos(dxC * Math.PI) * envY * rollAmp2 * mob;
            u -= Math.sin(dxC * Math.PI) * Math.cos(poolYNorm * Math.PI) * rollAmp2 * 0.65 * mob;
          }

          // Explosive nonlinear vapor bubble bursts & broadband boiling chaos (Chaotic strange attractor!)
          const localBoilDrive = inHeadspace ? vapor[idx] : eqVapor[idx];
          if (localBoilDrive > 0.04 || isBoiling) {
            const localBoil = clamp(localBoilDrive * 1.45 + boilFrac * 1.05, 0.0, 1.0);
            const spatialMode =
              Math.sin(xNorm * 9.4 + this._boilChaosX * 1.15) *
                Math.cos(poolYNorm * 6.2 + this._boilChaosY * 0.95) +
              0.55 *
                Math.sin(xNorm * 16.3 - this._boilChaosZ * 1.35 + this.simTime * 5.7) *
                Math.sin(poolYNorm * 11.4 + this._boilChaosX * 0.8);
            const burst =
              (boilWave * 0.72 + spatialMode * 0.62 + (this._rand() - 0.5) * 0.68) * localBoil;
            v += burst * 0.21 * rayleighGain * mob;
            u +=
              (Math.cos(xNorm * 8.1 - this._boilChaosZ * 0.9) + (this._rand() - 0.5) * 0.5) *
              localBoil *
              0.13 *
              rayleighGain *
              mob;
          }
        }

        if (!inHeadspace && Math.abs(this.sloshVel) > 0.02) {
          u += this.sloshVel * 0.013 * (0.4 + 0.6 * poolYNorm) * mob;
        }

        const mushBrake = mob * mob;
        vx0[idx] = clamp(u * mushBrake, -1.8, 1.8);
        vy0[idx] = clamp(v * mushBrake, -1.8, 1.8);
      }
    }

    this._advectField(vx, vx0, vx0, vy0, 0.22);
    this._advectField(vy, vy0, vx0, vy0, 0.22);
    this._projectVelocity(8);

    // Enforce zero velocity strictly inside frozen ice (and calm frozen headspace) + track rolling DC mean
    const vyMean = this.vyMean;
    for (let j = 0; j < ny; j++) {
      const row = j * nx;
      const inHeadspace = this.waterSurfaceFrac < 0.015 || j > newSurfaceJ;
      for (let i = 0; i < nx; i++) {
        const idx = row + i;
        const mob = 1.0 - solid[idx];
        if (mob < 0.05 || (inHeadspace && allFrozenCalm)) {
          vx[idx] = 0.0;
          vy[idx] = 0.0;
          vyMean[idx] *= 0.85;
        } else {
          if (mob < 0.98) {
            vx[idx] *= mob;
            vy[idx] *= mob;
          }
          vyMean[idx] += (vy[idx] - vyMean[idx]) * 0.012;
        }
      }
    }
  }

  _sampleBilinear(arr, gx, gy) {
    const x = clamp(gx, 0, this.nx - 1.001);
    const y = clamp(gy, 0, this.ny - 1.001);
    const x0 = x | 0;
    const y0 = y | 0;
    const tx = x - x0;
    const ty = y - y0;
    const r0 = y0 * this.nx;
    const r1 = r0 + this.nx;
    return (
      (1 - tx) * ((1 - ty) * arr[r0 + x0] + ty * arr[r1 + x0]) +
      tx * ((1 - ty) * arr[r0 + x0 + 1] + ty * arr[r1 + x0 + 1])
    );
  }

  // Graftieaux Γ1 PIV vortex-core detector around the probe circle (Graftieaux et al., 2001)
  // Strictly 0.0 in straight laminar plumes AND wall-boundary shear (unit-normalized vectors cancel!),
  // and strongly active inside ANY circular or elliptical circulating eddy!
  // Sign convention (x right, y up): negative = clockwise eddy, positive = counterclockwise eddy.
  sampleCurl(gx = this.nx * 0.44, gy = this.ny * 0.36) {
    const surfaceGy = this.surfaceGyAt(gx);
    const inHeadspace = this.waterSurfaceFrac < 0.015 || gy > surfaceGy + 0.30;

    if (!inHeadspace) {
      const solidF = this._sampleBilinear(this.solid, gx, Math.min(gy, Math.max(0.5, surfaceGy - 0.15)));
      if (solidF > 0.85 || this.globalIceFrac >= 0.985) return 0.0;
    } else if (this.globalIceFrac >= 0.96 && !this.lampOn && !this.chillRodActive) {
      return 0.0;
    }

    const sampleGy = inHeadspace
      ? Math.max(surfaceGy + 0.55, gy)
      : Math.min(gy, Math.max(0.5, surfaceGy - 0.15));

    const yLo = inHeadspace ? Math.max(surfaceGy + 0.4, 0.5) : 0.5;
    const yHi = inHeadspace ? this.ny - 1.5 : Math.max(1.0, surfaceGy - 0.25);

    const N = 12;
    const rx = 2.6;
    const ry = 2.2;
    let gamma = 0.0;
    let tangSpeedSum = 0.0;
    let valid = 0;

    for (let k = 0; k < N; k++) {
      const ang = (k / N) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const sx = clamp(gx + ca * rx, 0.5, this.nx - 1.5);
      const sy = clamp(sampleGy + sa * ry, yLo, yHi);
      const vx = this._sampleBilinear(this.vx, sx, sy);
      const vy = this._sampleBilinear(this.vy, sx, sy);
      const spd = Math.hypot(vx, vy);
      if (spd < 1e-4) continue;
      // Unit cross product (r_hat x v_hat)_z: cancels to 0 in parallel shear, approaches ±1 in eddy cores!
      gamma += ca * (vy / spd) - sa * (vx / spd);
      tangSpeedSum += ca * vy - sa * vx;
      valid++;
    }

    if (valid < 6) return 0.0;
    gamma /= valid;
    const avgTang = tangSpeedSum / valid;
    const ag = Math.abs(gamma);
    // Clean gate: zero spin for |Γ1| <= 0.34 (laminar & wall shear), full spin inside eddy cores!
    const t = clamp((ag - 0.34) / 0.42, 0.0, 1.0);
    const gate = t * t * (3.0 - 2.0 * t);
    if (gate <= 0.001) return 0.0;

    const strength = clamp(Math.abs(avgTang) * 4.5 + ag * 0.48, 0.0, 1.25);
    return Math.sign(gamma) * gate * strength;
  }

  // True signed vertical flow velocity vy(t) WITH DC offset for the linear 2D PROBE trace!
  // Matches the 3D probe arrow 1-to-1: '+' = rising upward plume, '-' = sinking downward current, '0' = horizontal or eddy core!
  sampleTraceVy(gx = this.nx * 0.44, gy = this.ny * 0.36) {
    const surfaceGy = this.surfaceGyAt(gx);
    const inHeadspace = this.waterSurfaceFrac < 0.015 || gy > surfaceGy + 0.30;

    if (!inHeadspace) {
      const solidF = this._sampleBilinear(this.solid, gx, Math.min(gy, Math.max(0.5, surfaceGy - 0.15)));
      if ((solidF > 0.94 || this.globalIceFrac >= 0.985) && Math.abs(this.sloshVel) < 0.08) {
        this._probeTraceVySmooth = (this._probeTraceVySmooth || 0) * 0.80;
        if (Math.abs(this._probeTraceVySmooth) < 1e-4) this._probeTraceVySmooth = 0.0;
        return this._probeTraceVySmooth;
      }
    } else if (this.globalIceFrac >= 0.96 && !this.lampOn && !this.chillRodActive) {
      this._probeTraceVySmooth = (this._probeTraceVySmooth || 0) * 0.80;
      if (Math.abs(this._probeTraceVySmooth) < 1e-4) this._probeTraceVySmooth = 0.0;
      return this._probeTraceVySmooth;
    }

    const sampleGy = inHeadspace
      ? Math.max(surfaceGy + 0.55, gy)
      : Math.min(gy, Math.max(0.5, surfaceGy - 0.15));
    const rawVy = this._sampleBilinear(this.vy, gx, sampleGy) * 0.25;
    if (this._probeTraceVySmooth === undefined) this._probeTraceVySmooth = rawVy;
    else this._probeTraceVySmooth += (rawVy - this._probeTraceVySmooth) * 0.34;
    return this._probeTraceVySmooth;
  }

  // Centered local convective velocity oscillation at Microscope Probe (drives 3D ManifoldView cleanly!)
  sampleVy(gx = this.nx * 0.44, gy = this.ny * 0.36) {
    const surfaceGy = this.surfaceGyAt(gx);
    const inHeadspace = this.waterSurfaceFrac < 0.015 || gy > surfaceGy + 0.30;

    if (!inHeadspace) {
      const solidF = this._sampleBilinear(this.solid, gx, Math.min(gy, Math.max(0.5, surfaceGy - 0.15)));
      if ((solidF > 0.94 || this.globalIceFrac >= 0.985) && Math.abs(this.sloshVel) < 0.08) {
        this._probeVySmooth *= 0.82;
        if (Math.abs(this._probeVySmooth) < 1e-4) this._probeVySmooth = 0.0;
        this._probeActivitySmooth *= 0.85;
        return this._probeVySmooth;
      }
    } else if (this.globalIceFrac >= 0.96 && !this.lampOn && !this.chillRodActive) {
      this._probeVySmooth *= 0.82;
      if (Math.abs(this._probeVySmooth) < 1e-4) this._probeVySmooth = 0.0;
      this._probeActivitySmooth *= 0.85;
      return this._probeVySmooth;
    }

    const sampleGy = inHeadspace
      ? Math.max(surfaceGy + 0.55, gy)
      : Math.min(gy, Math.max(0.5, surfaceGy - 0.15));
    const rawVy = this._sampleBilinear(this.vy, gx, sampleGy);
    const meanVy = this._sampleBilinear(this.vyMean, gx, sampleGy);
    const acVy = (rawVy - meanVy) * 0.25;
    this._probeVySmooth += (acVy - this._probeVySmooth) * 0.30;

    const rawVx = this._sampleBilinear(this.vx, gx, sampleGy);
    const curl = this.sampleCurl(gx, gy);
    const instAct = clamp(
      Math.abs(this._probeVySmooth) * 2.8 + Math.hypot(rawVx, rawVy) * 0.55 + Math.abs(curl) * 1.6,
      0.0,
      1.5
    );
    this._probeActivitySmooth += (instAct - this._probeActivitySmooth) * 0.16;

    return this._probeVySmooth;
  }

  // Rich region-aware molecular, vector-flow & vorticity readout for TraceView, Probe Arrow & Microscope!
  samplePhaseMeta(gx = this.nx * 0.44, gy = this.ny * 0.36) {
    const surfaceGy = this.surfaceGyAt(gx);
    const inHeadspace = this.waterSurfaceFrac < 0.015 || gy > surfaceGy + 0.30;

    const sampleGy = inHeadspace
      ? Math.max(surfaceGy + 0.55, gy)
      : Math.min(gy, Math.max(0.5, surfaceGy - 0.15));

    let temp = this._sampleBilinear(this.T, gx, sampleGy);
    const localVx = this._sampleBilinear(this.vx, gx, sampleGy);
    const localVy = this._sampleBilinear(this.vy, gx, sampleGy);
    const localCurl = this.sampleCurl(gx, gy);
    const saltFrac = clamp(this.rudderSize / 100.0, 0, 1);
    const meltPoint = this.meltPoint;
    const boilPoint = this.boilPoint;

    if (inHeadspace) {
      const steamFrac = clamp(this._sampleBilinear(this.vapor, gx, sampleGy), 0.0, 1.0);
      const airFrac = clamp(1.0 - steamFrac, 0.0, 1.0);
      let medium = 'air';
      let phaseLabel = 'Air';
      if (steamFrac >= 0.24) {
        medium = 'steam';
        phaseLabel = 'Steam';
      } else if (steamFrac >= 0.06) {
        medium = 'humid_air';
        phaseLabel = 'Humid Air';
      }

      const manifoldEnergy = clamp(this._probeActivitySmooth, 0.0, 1.5);
      return {
        medium,
        inHeadspace: true,
        verticalAxis: true,
        temp,
        meltPoint,
        boilPoint,
        solidFrac: 0.0,
        liquidFrac: 0.0,
        vaporFrac: steamFrac,
        steamFrac,
        airFrac,
        boilIntensity: 0.0,
        phaseLabel,
        hBondFrac: 0.0,
        saltFrac: 0.0,
        localVx,
        localVy,
        localCurl,
        probeSignal: this._probeVySmooth,
        manifoldEnergy,
      };
    }

    // Condensed phase below waterline: Solid Ice, Melting Lattice, Liquid Water, or Boiling Water!
    let solidFrac = clamp(this._sampleBilinear(this.eqSolid, gx, sampleGy), 0.0, 1.0);
    const eqVap = clamp(this._sampleBilinear(this.eqVapor, gx, sampleGy), 0.0, 1.0);

    // Submerged liquid water pins physically near T_boil while boiling (latent vaporization absorbs excess heat!)
    if (temp > boilPoint) {
      temp = boilPoint + Math.min(2.6, (temp - boilPoint) * 0.15 + eqVap * 1.4);
    }

    if (solidFrac >= 0.95 || this.globalIceFrac >= 0.985) {
      solidFrac = 1.0;
    }
    const liquidFrac = clamp(1.0 - solidFrac, 0.0, 1.0);
    const nearBoil = clamp((temp - (boilPoint - 9.0)) / 12.0, 0.0, 1.0);
    const boilIntensity =
      solidFrac > 0.15
        ? 0.0
        : clamp(eqVap * 1.45 + nearBoil * 0.45 * liquidFrac + this.globalVaporFrac * 0.35 * nearBoil, 0.0, 1.0);

    let medium = 'liquid';
    let phaseLabel = 'Liquid';
    if (solidFrac >= 0.74) {
      medium = 'ice';
      phaseLabel = 'Ice';
    } else if (solidFrac >= 0.12) {
      medium = 'melting';
      phaseLabel = 'Melting';
    } else if (boilIntensity >= 0.22 || (temp >= boilPoint - 3.5 && this.globalVaporFrac > 0.08)) {
      medium = 'boiling';
      phaseLabel = 'Boiling Water';
    }

    // Authentic hydrogen-bond occupancy matched cleanly to physical phase
    let hBondFrac;
    if (medium === 'ice') {
      hBondFrac = clamp(0.99 - saltFrac * 0.14, 0.74, 0.99);
    } else if (medium === 'melting') {
      hBondFrac = clamp(solidFrac * 0.96 + liquidFrac * 0.54 - saltFrac * 0.12, 0.32, 0.96);
    } else if (medium === 'boiling') {
      hBondFrac = clamp(0.40 * (1.0 - boilIntensity * 0.72) - saltFrac * 0.08, 0.06, 0.42);
    } else {
      const warmDrop = clamp((temp - meltPoint) / 115.0, 0.0, 0.22);
      hBondFrac = clamp(0.60 - warmDrop - saltFrac * 0.12, 0.28, 0.62);
    }

    const manifoldEnergy =
      medium === 'ice' && Math.abs(this.sloshVel) < 0.08
        ? 0.0
        : clamp(this._probeActivitySmooth, 0.0, 1.5);

    return {
      medium,
      inHeadspace: false,
      verticalAxis: true,
      temp,
      meltPoint,
      boilPoint,
      solidFrac,
      liquidFrac,
      vaporFrac: boilIntensity,
      steamFrac: 0.0,
      airFrac: 0.0,
      boilIntensity,
      phaseLabel,
      hBondFrac,
      saltFrac,
      localVx: medium === 'ice' ? 0.0 : localVx,
      localVy: medium === 'ice' ? 0.0 : localVy,
      localCurl: medium === 'ice' ? 0.0 : localCurl,
      probeSignal: this._probeVySmooth,
      manifoldEnergy,
    };
  }
}
