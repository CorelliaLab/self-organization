// Coupled 2D Enthalpy Phase-Change & Boussinesq Thermal-Convection Solver
// -----------------------------------------------------------------------
// Models strictly mass-conserving H2O inside a sealed glass thermal chamber:
//   - Enthalpy H(x, y) -> exact Temperature T(x, y) + Solid / Liquid / Vapor fractions
//     with genuine latent-heat plateaus at Melt (T_melt) and Boil (T_boil)!
//   - Salt (NaCl) concentration (0% .. 100%) depresses T_melt (0°C -> -16°C) and elevates
//     T_boil (+0°C -> +5.5°C), letting sub-zero ice melt when ions disrupt H-bonds!
//   - Pressure (0.4 .. 2.5 atm) shifts T_boil via Clausius–Clapeyron (~74°C .. 126°C).
//   - Toggleable, draggable infrared Heat Lamp + insertable, draggable Copper Chill Rod
//     create spatial temperature gradients that drive Rayleigh–Bénard convection rolls,
//     coupled double-eddy quasi-periodic beating, and chaotic boiling/condensation plumes.
//   - 100% reversible: cooling condenses vapor back to liquid rain and freezes liquid back
//     into a crystalline solid block while keeping solid + liquid + vapor === 1.0 everywhere.
//   - Physical Shake jolt: excites damped tank rattle & vigorous liquid free-surface slosh!

const LATENT_FUSION = 22.0; // Latent heat band width (solid <-> liquid)
const LATENT_VAPOR = 34.0;  // Latent heat band width (liquid <-> vapor)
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

    // 6 physical dock knobs mapped onto shared controller fields:
    this.gridCount = 62.0;      // Slot 1: Lamp Heat (0 .. 100 %)
    this.rudderSpacing = 18.0;  // Slot 2: Ambient Temp (-20 .. 130 °C)
    this.rudderSize = 0.0;      // Slot 3: Salt NaCl concentration (0 .. 100 %, down to exact 0!)
    this.stiffness = 1.00;      // Slot 4: Chamber Pressure (0.40 .. 2.50 atm)
    this.current = 0.36;        // Slot 5: Viscosity / Damping (0.15 .. 1.00)
    this.flowAngle = 0.55;      // Slot 6: Lamp Focus width (0.25 .. 1.00)

    // Toggleable & draggable physical laboratory apparatus
    this.lampOn = true;
    this.lampXFrac = 0.32;      // Draggable overhead/side heat lamp position across chamber (0.14..0.86)
    this.chillRodActive = false;// Toggleable copper cold-finger rod (saps local heat!)
    this.chillXFrac = 0.74;     // Draggable chill rod position across chamber (0.14..0.86)

    // 2D fields (row-major: j=0 is tank bottom, j=ny-1 is sealed glass ceiling)
    this.H = new Float32Array(this.size);      // Specific enthalpy
    this.H0 = new Float32Array(this.size);
    this.T = new Float32Array(this.size);      // Temperature (°C)
    this.solid = new Float32Array(this.size);  // Ice fraction [0..1]
    this.liquid = new Float32Array(this.size); // Liquid water fraction [0..1]
    this.vapor = new Float32Array(this.size);  // Steam vapor fraction [0..1]

    // 2D Boussinesq velocity & pressure fields
    this.vx = new Float32Array(this.size);
    this.vy = new Float32Array(this.size);
    this.vyMean = new Float32Array(this.size);
    this.vx0 = new Float32Array(this.size);
    this.vy0 = new Float32Array(this.size);
    this.div = new Float32Array(this.size);
    this.p = new Float32Array(this.size);

    // Column-averaged vertical profile helpers for crisp 3D macro rendering
    this.colIce = new Float32Array(nx);
    this.colLiquid = new Float32Array(nx);
    this.colVapor = new Float32Array(nx);
    this.colTemp = new Float32Array(nx);

    // Global sealed-chamber mass accounting (strictly solid + liquid + vapor === 1.0)
    this.globalIceFrac = 0.0;
    this.globalLiquidFrac = 1.0;
    this.globalVaporFrac = 0.0;
    this.avgTemp = 20.0;
    this.condensationRate = 0.0;
    this._prevVaporFrac = 0.0;

    // Tank physical shake & damped water slosh state (driven by "Shake" button!)
    this.tankShakeX = 0.0;
    this.tankShakeVel = 0.0;
    this.sloshAmp = 0.0;
    this.sloshVel = 0.0;
    this.sloshPhase = 0.0;

    // Nonlinear thermal-plume oscillation state (Rayleigh–Bénard boundary-layer shedding!)
    this.simTime = 0.0;
    this._plumePhase1 = 0.0;
    this._plumePhase2 = 0.0;
    this._boilChaosX = 0.42;
    this._boilChaosY = -0.31;
    this._boilChaosZ = 0.58;
    this._rand = mulberry32(4242);

    // Probe signal smoothing (removes tiny grid discretization steps without dulling dynamics)
    this._probeVySmooth = 0.0;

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
      // Immediately recompute phase fractions if Salt or Pressure shifted T_melt / T_boil!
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

  // Physical tank jolt ("Shake" button): rattles the tank and excites dramatic liquid slosh & eddies!
  injectShake() {
    const dir = this.tankShakeVel >= 0 ? 1 : -1;
    this.tankShakeVel = -dir * 9.5;
    // Slosh amplitude scales directly with liquid + vapor fluidity (rigid ice barely sloshes!)
    const fluidity = clamp(this.globalLiquidFrac + this.globalVaporFrac * 0.55, 0.0, 1.0);
    this.sloshVel += -dir * (2.6 + fluidity * 6.8);

    const { nx, ny, vx, vy, solid } = this;
    for (let j = 1; j < ny - 1; j++) {
      const yNorm = j / (ny - 1);
      const row = j * nx;
      for (let i = 1; i < nx - 1; i++) {
        const idx = row + i;
        const mob = 1.0 - solid[idx];
        if (mob <= 0.04) continue;
        const xNorm = i / (nx - 1);
        // Horizontal slosh + asymmetric shear roll across the water body
        vx[idx] += -dir * mob * (0.42 + 0.58 * yNorm) * 0.55;
        vy[idx] += dir * mob * (xNorm - 0.5) * 0.65;
      }
    }
  }

  // Map a target temperature directly to equilibrium enthalpy (above or below latent transitions)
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
    this._dcMeanVy = undefined;

    const baseTemp = (fromAmbient ? this.rudderSpacing : 20.0) + initTempOffset;
    const lampEff = this.lampOn ? this.gridCount / 100.0 : 0.0;
    const lampCx = this.lampXFrac * (this.nx - 1);
    const chillCx = this.chillXFrac * (this.nx - 1);
    const focusW = 5.0 + this.flowAngle * 11.0;

    for (let j = 0; j < this.ny; j++) {
      const yFrac = j / (this.ny - 1);
      const row = j * this.nx;
      for (let i = 0; i < this.nx; i++) {
        const dxL = i - lampCx;
        const lampHot = lampEff * Math.exp(-(dxL * dxL) / (2 * focusW * focusW)) * (1.0 - yFrac * 0.42);
        let chillCool = 0.0;
        if (this.chillRodActive) {
          const dxC = i - chillCx;
          const dyC = j - this.ny * 0.52;
          chillCool = Math.exp(-(dxC * dxC * 0.06 + dyC * dyC * 0.015)) * 22.0;
        }
        const localT = baseTemp + lampHot * 62.0 - chillCool;
        this.H[row + i] = this._tempToEnthalpy(localT);
      }
    }

    this._updatePhasesFromEnthalpy(true);
    this._prevVaporFrac = this.globalVaporFrac;
    this.condensationRate = 0.0;
  }

  _updatePhasesFromEnthalpy(snap = false) {
    const { nx, ny, H, T, solid, liquid, vapor, colIce, colLiquid, colVapor, colTemp } = this;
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

    let sumIce = 0;
    let sumLiq = 0;
    let sumVap = 0;
    let sumT = 0;

    for (let j = 0; j < ny; j++) {
      const row = j * nx;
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
          // Latent heat of fusion plateau (energy breaks hexagonal H-bonds before T rises!)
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
          // Latent heat of vaporization plateau (energy snaps liquid H-bonds into steam!)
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

        T[idx] = t;
        solid[idx] = s;
        liquid[idx] = l;
        vapor[idx] = v;

        colIce[i] += s;
        colLiquid[i] += l;
        colVapor[i] += v;
        colTemp[i] += t;

        sumIce += s;
        sumLiq += l;
        sumVap += v;
        sumT += t;
      }
    }

    const invNy = 1.0 / ny;
    for (let i = 0; i < nx; i++) {
      colIce[i] *= invNy;
      colLiquid[i] *= invNy;
      colVapor[i] *= invNy;
      colTemp[i] *= invNy;
    }

    const invN = 1.0 / this.size;
    this.globalIceFrac = sumIce * invN;
    this.globalLiquidFrac = sumLiq * invN;
    this.globalVaporFrac = sumVap * invN;
    this.avgTemp = sumT * invN;

    if (!snap) {
      const dVap = this.globalVaporFrac - this._prevVaporFrac;
      // Smooth condensation indicator (> 0 whenever steam is actively cooling back into liquid!)
      const rawCond =
        Math.max(0.0, -dVap * 320.0) +
        (this.globalVaporFrac > 0.04 && this.avgTemp < Tb + 4 ? this.globalVaporFrac * 0.45 : 0.0);
      const rate = rawCond > this.condensationRate ? 0.25 : 0.035;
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

  _projectVelocity(iters = 10) {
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

    const { nx, ny, H, H0, T, solid, liquid, vapor, vx, vy, vx0, vy0 } = this;

    // 0. Update damped physical tank shake & liquid surface slosh
    const shakeK = 68.0;
    const shakeC = 7.4;
    this.tankShakeVel += (-shakeK * this.tankShakeX - shakeC * this.tankShakeVel) * DT;
    this.tankShakeX += this.tankShakeVel * DT;

    const sloshK = 14.5;
    const sloshC = 1.15 + this.current * 1.4;
    this.sloshVel += (-sloshK * this.sloshAmp - sloshC * this.sloshVel) * DT;
    this.sloshAmp += this.sloshVel * DT;
    this.sloshPhase += DT * 4.2;

    // Effective heating & cooling parameters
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

    // 1. Advance authentic Rayleigh–Bénard thermal boundary-layer shedding & boiling chaos clocks
    //    (Only active when liquid/vapor exists AND a thermal gradient is present; freezes cleanly in Solid Ice!)
    const gradStrength = lampEff + (chillOn ? 0.45 : 0.0) + this.globalVaporFrac * 0.9;
    const omegaBase = (2.35 + (1.0 - visc) * 1.15) * (0.80 + lampEff * 0.40);
    this._plumePhase1 += DT * omegaBase;
    // Second incommensurate golden-ratio frequency activates when Chill Rod couples a counter-roll!
    this._plumePhase2 += DT * omegaBase * 1.6180339;

    // Lorenz-Rössler chaotic boiling plume turbulence (only drives boiling vapor plumes when vapor > 0.06)
    const lx = this._boilChaosX;
    const ly = this._boilChaosY;
    const lz = this._boilChaosZ;
    const dtC = DT * 2.2;
    this._boilChaosX = lx + (-ly - lz) * dtC;
    this._boilChaosY = ly + (lx + 0.24 * ly) * dtC;
    this._boilChaosZ = lz + (0.20 + lz * (lx - 5.2)) * dtC;
    // Soft safety clamp on chaotic plume generator
    if (Math.abs(this._boilChaosX) > 22 || Math.abs(this._boilChaosZ) > 28) {
      this._boilChaosX = 0.4;
      this._boilChaosY = -0.3;
      this._boilChaosZ = 0.6;
    }

    // 2. Thermal Enthalpy Step: Heat Lamp injection + Chill Rod heat extraction + Ambient wall exchange + Conduction
    const diffK = 0.085;
    const wallCoolRate = 0.0028; // Serene ~6-8 real-second reversible cooling, condensation rain & freezing kinetics!
    const chillTargetH = this._tempToEnthalpy(Math.min(-18.0, ambientT - 38.0));

    // Subtle Busse thermal boundary-layer puff modulation on the lamp heat flux when fluid is mobile
    const plumeMod1 = fluidity > 0.12 && gradStrength > 0.15 ? Math.sin(this._plumePhase1) : 0.0;
    const plumeMod2 = chillOn && fluidity > 0.15 ? Math.sin(this._plumePhase2) : 0.0;

    for (let j = 0; j < ny; j++) {
      const row = j * nx;
      const yFrac = j / (ny - 1);
      // Warm bottom heater absorption under the infrared lamp + gentle penetration through the liquid
      const depthProfile = Math.exp(-yFrac * 1.8) * 0.72 + 0.28;
      const isBorderY = j === 0 || j === ny - 1;
      for (let i = 0; i < nx; i++) {
        const idx = row + i;
        let h = H[idx];

        // 5-point thermal conduction laplacian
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
          // Local thermal power capable of cleanly boiling water at high Lamp Heat!
          const lampPower = lampEff * (0.52 + 0.07 * plumeMod1) * beam;
          h += lampPower;
        }

        // Insertable Copper Chill Rod: actively saps heat locally out of the chamber!
        if (chillOn && j >= 4 && j <= ny - 2) {
          const dxC = i - chillCx;
          const rodProfile = Math.exp(-(dxC * dxC) * 0.14);
          h += (chillTargetH - h) * (0.022 + 0.006 * plumeMod2) * rodProfile;
        }

        // Sealed glass walls & upper lid radiate/conduct smoothly toward Ambient Temp (100% reversible!)
        const isBorderX = i === 0 || i === nx - 1;
        const boundaryMul = isBorderY || isBorderX ? 2.2 : 0.50;
        // Cool top lid slightly encourages authentic steam condensation when ambient < T_boil
        const topCoolBonus = j >= ny - 3 && ambientT < this.boilPoint ? 1.8 : 1.0;
        h += (ambientH - h) * wallCoolRate * boundaryMul * topCoolBonus;

        // Physical enthalpy clamp
        H0[idx] = clamp(h, -32.0, 235.0);
      }
    }

    // Advect enthalpy gently along liquid/vapor convection currents (copy boundaries first)
    for (let i = 0; i < nx; i++) {
      H[i] = H0[i];
      H[(ny - 1) * nx + i] = H0[(ny - 1) * nx + i];
    }
    for (let j = 0; j < ny; j++) {
      const r = j * nx;
      H[r] = H0[r];
      H[r + nx - 1] = H0[r + nx - 1];
    }
    this._advectField(H, H0, vx, vy, 0.35);

    // Update T, solid, liquid, vapor from updated Enthalpy
    this._updatePhasesFromEnthalpy(false);

    // 3. Buoyant Boussinesq Momentum Step (Brinkman solid-ice lock + Rayleigh–Bénard eddies + Boiling plumes!)
    const meanT = this.avgTemp;
    const damping = 1.0 - (0.045 + visc * 0.12);
    const boilFrac = this.globalVaporFrac;
    const isBoiling = boilFrac > 0.045;
    const boilWave = isBoiling
      ? Math.tanh(this._boilChaosX * 0.22) + 0.45 * Math.sin(this._boilChaosZ * 0.85)
      : 0.0;

    // Effective buoyant Rayleigh roll intensity (zero in solid ice, scales smoothly with delta-T & 1/visc)
    const rayleighGain = clamp((1.15 - visc) * 0.85, 0.15, 1.0);
    const hasThermalDrive = lampEff > 0.04 || chillOn || boilFrac > 0.04;

    for (let j = 1; j < ny - 1; j++) {
      const row = j * nx;
      const yNorm = j / (ny - 1);
      for (let i = 1; i < nx - 1; i++) {
        const idx = row + i;
        const mob = 1.0 - solid[idx]; // 0.0 in solid crystalline ice, 1.0 in liquid/vapor!

        if (mob <= 0.02) {
          // Rigid hexagonal crystal lattice locks macroscopic velocity to zero (Fixed Point!)
          vx0[idx] = 0.0;
          vy0[idx] = 0.0;
          continue;
        }

        let u = vx[idx] * damping;
        let v = vy[idx] * damping;

        // Direct Boussinesq buoyancy from local temperature anomaly (T - meanT)
        const dT = T[idx] - meanT;
        const vapBoost = 1.0 + vapor[idx] * 1.4;
        v += dT * 0.0022 * mob * vapBoost * rayleighGain;

        if (hasThermalDrive) {
          // Authentic Rayleigh–Bénard plume shedding roll centered on the heated zone
          const dxL = (i - lampCx) / (nx * 0.5);
          const xNorm = i / (nx - 1);
          const envY = Math.sin(yNorm * Math.PI);

          // Primary Busse oscillatory roll driven by off-center heat lamp
          const rollAmp1 = lampEff * rayleighGain * (0.018 + 0.058 * plumeMod1);
          v += Math.cos(dxL * Math.PI * 0.92) * envY * rollAmp1 * mob;
          u += Math.sin(dxL * Math.PI * 0.92) * Math.cos(yNorm * Math.PI) * rollAmp1 * 0.72 * mob;

          // Secondary competing counter-roll driven by the Chill Rod (excites Quasi-Periodic torus!)
          if (chillOn) {
            const dxC = (i - chillCx) / (nx * 0.42);
            const rollAmp2 = rayleighGain * (0.022 + 0.050 * plumeMod2);
            v -= Math.cos(dxC * Math.PI) * envY * rollAmp2 * mob;
            u -= Math.sin(dxC * Math.PI) * Math.cos(yNorm * Math.PI) * rollAmp2 * 0.65 * mob;
          }

          // Explosive nonlinear vapor bubble bursts & turbulent boiling plumes (Chaotic strange attractor!)
          if (vapor[idx] > 0.03 || isBoiling) {
            const localBoil = clamp(vapor[idx] * 1.4 + boilFrac * 0.9, 0.0, 1.0);
            const spatialMode = Math.sin(xNorm * 9.4 + this._boilChaosX * 0.9) * Math.cos(yNorm * 6.2 + this._boilChaosY * 0.8);
            const burst = (boilWave * 0.65 + spatialMode * 0.55 + (this._rand() - 0.5) * 0.35) * localBoil;
            v += burst * 0.145 * rayleighGain * mob;
            u += Math.cos(xNorm * 8.1 - this._boilChaosZ * 0.7) * localBoil * 0.095 * rayleighGain * mob;
          }
        }

        // Slosh coupling when user clicks "Shake"
        if (Math.abs(this.sloshVel) > 0.02) {
          u += this.sloshVel * 0.012 * (0.4 + 0.6 * yNorm) * mob;
        }

        // Brinkman mushy-zone braking near freezing front
        const mushBrake = mob * mob;
        vx0[idx] = clamp(u * mushBrake, -1.8, 1.8);
        vy0[idx] = clamp(v * mushBrake, -1.8, 1.8);
      }
    }

    // Advect momentum + enforce mass-conserving incompressibility (clean swirling eddies!)
    this._advectField(vx, vx0, vx0, vy0, 0.22);
    this._advectField(vy, vy0, vx0, vy0, 0.22);
    this._projectVelocity(8);

    // Re-enforce zero velocity strictly inside frozen crystalline ice and track local rolling DC mean
    const vyMean = this.vyMean;
    for (let idx = 0; idx < this.size; idx++) {
      const mob = 1.0 - solid[idx];
      if (mob < 0.05) {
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

  // Bipolar local convective velocity oscillation at Microscope Probe (for shared TraceView & ManifoldView!)
  // Uses the pre-converged per-cell rolling DC mean so periodic plume oscillations trace crisp centered
  // rings from frame 1 (even right after dragging the probe), while Solid Ice sits strictly at 0 (Fixed Point)!
  sampleVy(gx = this.nx * 0.45, gy = this.ny * 0.50) {
    const solidF = this._sampleBilinear(this.solid, gx, gy);
    if (solidF > 0.94 && Math.abs(this.sloshVel) < 0.1) {
      this._probeVySmooth *= 0.85;
      return this._probeVySmooth;
    }

    const rawVy = this._sampleBilinear(this.vy, gx, gy);
    const meanVy = this._sampleBilinear(this.vyMean, gx, gy);
    const acVy = (rawVy - meanVy) * 0.24;
    this._probeVySmooth += (acVy - this._probeVySmooth) * 0.30;
    return this._probeVySmooth;
  }

  // Rich local molecular & thermodynamic probe readout for TraceView ('phase' mode) & Microscope Loupe!
  samplePhaseMeta(gx = this.nx * 0.45, gy = this.ny * 0.50) {
    const temp = this._sampleBilinear(this.T, gx, gy);
    const solidFrac = clamp(this._sampleBilinear(this.solid, gx, gy), 0, 1);
    const liquidFrac = clamp(this._sampleBilinear(this.liquid, gx, gy), 0, 1);
    const vaporFrac = clamp(this._sampleBilinear(this.vapor, gx, gy), 0, 1);
    const localVx = this._sampleBilinear(this.vx, gx, gy);
    const localVy = this._sampleBilinear(this.vy, gx, gy);
    const saltFrac = clamp(this.rudderSize / 100.0, 0, 1);
    const meltPoint = this.meltPoint;
    const boilPoint = this.boilPoint;

    let phaseLabel = 'Liquid';
    if (solidFrac >= 0.72) phaseLabel = 'Ice';
    else if (solidFrac >= 0.15) phaseLabel = 'Melting';
    else if (vaporFrac >= 0.65) phaseLabel = 'Steam';
    else if (vaporFrac >= 0.12) phaseLabel = 'Boiling';

    // Hydrogen-bond network lock fraction (100% locked in hexagonal ice -> ~52% dynamic in liquid -> ~0% in steam)
    const hBondFrac = clamp(
      solidFrac * (0.98 - saltFrac * 0.14) + liquidFrac * (0.50 - saltFrac * 0.12) + vaporFrac * 0.02,
      0.0,
      1.0
    );

    return {
      temp,
      meltPoint,
      boilPoint,
      solidFrac,
      liquidFrac,
      vaporFrac,
      phaseLabel,
      hBondFrac,
      saltFrac,
      localVx,
      localVy,
    };
  }
}
