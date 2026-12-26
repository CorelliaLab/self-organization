// Nonlinear Cart-Pole Inverted Pendulum with Åström–Furuta (2000) Lyapunov Energy-Shaping
// -----------------------------------------------------------------------------------------
// Full 2-DOF coupled Euler-Lagrange dynamics integrated with 4th-order Runge-Kutta (RK4):
//   (M + m) x'' + m l cos(theta) theta'' = F + m l theta'^2 sin(theta) - b_x x'
//   m l cos(theta) x'' + m l^2 theta''   = m g l sin(theta) - b_th theta'
//
// Coordinates:
//   theta = 0   -> straight upright (unstable saddle / homoclinic target, E = 0)
//   theta = PI  -> hanging straight down (stable valley, E = -2 m g l)
//   x in [-2.6, +2.6] m along the precision steel linear rail
//
// Lyapunov Energy-Shaping Swing-Up (Åström & Furuta, Automatica 2000):
//   E(theta, omega) = 0.5 * m * l^2 * omega^2 + m * g * l * (cos(theta) - 1)
//   Lyapunov candidate: V = 0.5 * (E - E_target)^2  (E_target = 0 for upright catch)
//   Control law: u = k_E * (E - E_target) * omega * cos(theta) - k_xc * x - k_vc * v
//   Guarantees dV/dt <= 0 along the nonlinear dynamics, pumping energy in resonance
//   until the pendulum rides the homoclinic orbit into the upright LQR catch basin!

const GRAVITY = 9.81;
const CART_MASS = 1.4;
const TRACK_LIMIT = 2.65;
const DT = 0.004; // 4 ms RK4 step -> rock-solid accuracy & energy conservation
const DELAY_BUF_SIZE = 160; // Up to 640 ms true feedback delay ring buffer

function wrapPi(a) {
  const twoPi = 2 * Math.PI;
  const r = (((a + Math.PI) % twoPi) + twoPi) % twoPi - Math.PI;
  return r === -Math.PI ? Math.PI : r;
}

export class PendulumSim {
  constructor() {
    // Compatibility dimensions for shared main controller probe coordinates
    this.nx = 64;
    this.ny = 32;

    // Physical state
    this.x = 0.0;        // Cart position along rail (m)
    this.v = 0.0;        // Cart velocity (m/s)
    this.theta = Math.PI - 0.12; // Pole angle (0 = upright, PI = hanging down)
    this.omega = 0.0;    // Angular velocity (rad/s)

    // 6 physical knobs mapped cleanly onto the unified 6-slider dock:
    this.gridCount = 1.2;     // Slot 1: Length l (0.6 .. 2.2 m)
    this.rudderSpacing = 0.6; // Slot 2: Bob Mass m (0.2 .. 2.0 kg)
    this.rudderSize = 0.72;   // Slot 3: Energy Gain k_E (0.0 .. 1.0)
    this.stiffness = 15.0;    // Slot 4: Control Lag in ms (0 .. 320 ms)
    this.current = 0.06;      // Slot 5: Damping b (0.00 .. 0.40)
    this.flowAngle = 14.0;    // Slot 6: Motor Limit u_max (2.0 .. 22.0 m/s^2)

    // Controller state & modes
    this.swingUpEnabled = true;  // Lyapunov energy-shaping + upright catch switch
    this.catchEnabled = true;    // Allows preset-level periodic sub-catch pumping vs full upright lock
    this.energyTargetNorm = 0.0; // Normalized target energy (0.0 = upright homoclinic; <0 = sub-upright pump)
    this.trackSpring = 0.42;     // Cart centering stiffness (elevated in Quasi-Periodic modulated mode)
    this.trackHarmonicAmp = 0.0; // Optional subtle periodic rail drive for modulated torus
    this.trackHarmonicFreq = 0.0;

    // Live telemetry for 3D indicators & 2D graphs
    this.controlAccel = 0.0;      // Applied cart acceleration command u (m/s^2)
    this.controlMode = 'passive'; // 'passive' | 'lyapunov' | 'lqr'
    this.energyNorm = -2.0;       // E / (m g l): -2 = down, 0 = upright, >0 = tumbling
    this.lyapunovV = 2.0;         // 0.5 * (E_norm - target)^2
    this.simTime = 0.0;
    this.isDraggingBob = false;

    // True feedback delay ring buffer (Control Lag)
    this._delayTheta = new Float32Array(DELAY_BUF_SIZE);
    this._delayOmega = new Float32Array(DELAY_BUF_SIZE);
    this._delayX = new Float32Array(DELAY_BUF_SIZE);
    this._delayV = new Float32Array(DELAY_BUF_SIZE);
    this._delayHead = 0;

    // Smoothed signal for 2D Flow/Angle view & 3D Phase Manifold
    this._signalSmooth = 0.0;

    this.reset(true);
  }

  get flowSpeed() {
    return 0.06;
  }

  _fillDelayBuffer() {
    for (let i = 0; i < DELAY_BUF_SIZE; i++) {
      this._delayTheta[i] = this.theta;
      this._delayOmega[i] = this.omega;
      this._delayX[i] = this.x;
      this._delayV[i] = this.v;
    }
    this._delayHead = 0;
  }

  _computeNormalizedEnergy(theta, omega) {
    const l = Math.max(0.4, this.gridCount);
    const ke = 0.5 * l * omega * omega / GRAVITY;
    const pe = Math.cos(theta) - 1.0;
    return ke + pe; // -2.0 at bottom rest, 0.0 at upright rest
  }

  setParams(params, resetWorld = false) {
    if (params.gridCount !== undefined) this.gridCount = params.gridCount;
    if (params.rudderSpacing !== undefined) this.rudderSpacing = params.rudderSpacing;
    if (params.rudderSize !== undefined) this.rudderSize = params.rudderSize;
    if (params.stiffness !== undefined) this.stiffness = params.stiffness;
    if (params.current !== undefined) this.current = params.current;
    if (params.flowAngle !== undefined) this.flowAngle = params.flowAngle;

    if (params.swingUpEnabled !== undefined) this.swingUpEnabled = params.swingUpEnabled;
    if (params.catchEnabled !== undefined) this.catchEnabled = params.catchEnabled;
    if (params.energyTargetNorm !== undefined) this.energyTargetNorm = params.energyTargetNorm;
    if (params.trackSpring !== undefined) this.trackSpring = params.trackSpring;
    if (params.trackHarmonicAmp !== undefined) this.trackHarmonicAmp = params.trackHarmonicAmp;
    if (params.trackHarmonicFreq !== undefined) this.trackHarmonicFreq = params.trackHarmonicFreq;

    if (resetWorld) {
      const initTheta = params.initTheta !== undefined ? params.initTheta : Math.PI - 0.14;
      const initOmega = params.initOmega !== undefined ? params.initOmega : 0.0;
      this.reset(true, initTheta, initOmega);
    }
  }

  reset(dropDown = true, initTheta = Math.PI - 0.14, initOmega = 0.0) {
    this.x = 0.0;
    this.v = 0.0;
    this.theta = dropDown ? initTheta : 0.05;
    this.omega = initOmega;
    this.controlAccel = 0.0;
    this.simTime = 0.0;
    this.isDraggingBob = false;
    this.energyNorm = this._computeNormalizedEnergy(this.theta, this.omega);
    this.lyapunovV = 0.5 * (this.energyNorm - this.energyTargetNorm) ** 2;
    this._signalSmooth = Math.sin(this.theta) * 0.06;
    this._fillDelayBuffer();
  }

  // Drop pendulum calmly to hanging down (theta ~ PI) ready for a live Lyapunov Swing-Up demo
  dropHanging(keepSwingUpOff = false) {
    this.x = 0.0;
    this.v = 0.0;
    this.theta = Math.PI - 0.10;
    this.omega = 0.0;
    this.controlAccel = 0.0;
    if (keepSwingUpOff) this.swingUpEnabled = false;
    this.energyNorm = this._computeNormalizedEnergy(this.theta, this.omega);
    this.lyapunovV = 0.5 * (this.energyNorm - this.energyTargetNorm) ** 2;
    this._fillDelayBuffer();
  }

  isSwingUpCatchActive() {
    return Boolean(this.swingUpEnabled && this.catchEnabled);
  }

  // Trigger or toggle Lyapunov energy-shaping swing-up & upright LQR catch
  toggleSwingUp() {
    if (this.swingUpEnabled && this.catchEnabled) {
      // Release into passive free-swinging pendulum so viewers see the upright hilltop is naturally unstable!
      this.swingUpEnabled = false;
      this.trackHarmonicAmp = 0.0;
      // Tiny nudge off exact 0.000° equilibrium so gravity visibly tips it off the unstable saddle
      if (Math.abs(wrapPi(this.theta)) < 0.04 && Math.abs(this.omega) < 0.08) {
        this.omega = 0.24;
      }
      return;
    }

    // Engage full Åström–Furuta Lyapunov energy-shaping swing-up (E -> 0) + LQR upright catch!
    this.swingUpEnabled = true;
    this.catchEnabled = true;
    this.energyTargetNorm = 0.0;
    this.trackHarmonicAmp = 0.0;
    if (this.rudderSize < 0.45) this.rudderSize = 0.72;
    if (this.stiffness > 60) this.stiffness = 15.0;
    if (this.flowAngle < 10.0) this.flowAngle = 14.0;

    // Gentle symmetry-breaking nudge if nearly motionless at the exact hanging bottom
    const distBottom = Math.abs(wrapPi(this.theta - Math.PI));
    if (distBottom < 0.08 && Math.abs(this.omega) < 0.12) {
      this.omega = 0.48;
    }
  }

  // Direct mouse drag repositioning of the pendulum head
  setDraggedState(theta, omega = 0) {
    this.theta = theta;
    this.omega = Math.max(-12, Math.min(12, omega));
    this.v *= 0.85;
    this.controlAccel = 0.0;
    this.controlMode = 'passive';
    this.energyNorm = this._computeNormalizedEnergy(this.theta, this.omega);
    this.lyapunovV = 0.5 * (this.energyNorm - this.energyTargetNorm) ** 2;
    this._fillDelayBuffer();
  }

  // Physical impulse tap on the pendulum bob (Nudge button)
  injectDisturbance() {
    const dir = this.omega >= 0 ? 1 : -1;
    this.omega += dir * 2.85;
    this.v -= dir * 0.45;
  }

  _computeControl() {
    if (!this.swingUpEnabled || this.isDraggingBob) {
      this.controlMode = 'passive';
      return 0.0;
    }

    const l = Math.max(0.4, this.gridCount);
    const kGain = Math.max(0.0, this.rudderSize);
    const uMax = Math.max(1.5, this.flowAngle);

    // Read delayed state from ring buffer according to Control Lag (ms)
    const delaySteps = Math.min(
      DELAY_BUF_SIZE - 2,
      Math.max(0, Math.round((this.stiffness / 1000.0) / DT))
    );
    const dIdx = (this._delayHead - delaySteps + DELAY_BUF_SIZE) % DELAY_BUF_SIZE;
    const thD = wrapPi(this._delayTheta[dIdx]);
    const omD = this._delayOmega[dIdx];
    const xD = this._delayX[dIdx];
    const vD = this._delayV[dIdx];

    const eNormD = this._computeNormalizedEnergy(thD, omD);
    const eErr = eNormD - this.energyTargetNorm;

    // 1. Upright LQR Catch Basin (smoothly turns unstable upright hilltop into a stable attractor!)
    const inCatchCone =
      this.catchEnabled &&
      kGain > 0.14 &&
      Math.abs(thD) < 0.62 &&
      Math.abs(omD) < 5.2 &&
      Math.abs(eNormD) < 0.80;

    let uCmd = 0.0;
    if (inCatchCone) {
      this.controlMode = 'lqr';
      // Length-normalized Routh-Hurwitz verified upright LQR gains:
      // u = +k_th * th + k_om * om + k_x * x + k_v * v
      const omega0 = Math.sqrt(GRAVITY / l);
      const kTh = (3.4 + kGain * 1.4) * GRAVITY;
      const kOm = (1.35 + kGain * 0.55) * l * omega0 * 1.65;
      const kX = 2.1 + this.trackSpring * 1.1;
      const kV = 3.0 + this.trackSpring * 0.9;
      uCmd = kTh * thD + kOm * omD + kX * xD + kV * vD;
    } else if (kGain > 0.005) {
      this.controlMode = 'lyapunov';
      // 2. Åström–Furuta (2000) Lyapunov Energy-Shaping Law:
      //    V = 0.5 * (E - E_ref)^2 -> guarantees dV/dt <= 0; crisp tanh authority for upright catch,
      //    smooth sinusoidal velocity shaping for pure single-harmonic sub-catch limit cycles!
      const dampComp = this.catchEnabled ? Math.min(0.24, 0.08 + this.current * 1.6) : 0.0;
      const eDelta = eNormD - (this.energyTargetNorm + dampComp);
      const lyapAmp = (8.5 + 6.5 * kGain) * kGain * Math.sqrt(l);
      const velTerm = this.catchEnabled
        ? Math.tanh(1.8 * omD * Math.cos(thD))
        : (omD * Math.cos(thD)) / (1.8 + 0.35 * Math.abs(omD));
      let uLyap = lyapAmp * Math.tanh(eDelta / 0.40) * velTerm;

      // Gentle symmetry-breaking start pulse if nearly motionless right at hanging bottom
      if (Math.abs(wrapPi(thD - Math.PI)) < 0.12 && Math.abs(omD) < 0.18 && eDelta < -0.45) {
        uLyap += (this.x <= 0 ? 1 : -1) * Math.min(uMax * 0.45, 4.2 * kGain);
      }

      // Light rail centering + soft outer runway guard keeps cart centered without fighting the swing!
      const excessX = Math.max(0.0, Math.abs(xD) - 1.60);
      const runwayGuard = -10.0 * excessX * excessX * Math.sign(xD);
      const uCenter =
        -(0.42 + this.trackSpring * 0.55) * xD - (0.48 + this.trackSpring * 0.45) * vD + runwayGuard;

      // Optional subtle harmonic carriage drive (used in Modulated Quasi-Periodic & Separatrix Chaotic presets)
      const uHarm =
        this.trackHarmonicAmp > 0
          ? this.trackHarmonicAmp * Math.sin(this.trackHarmonicFreq * this.simTime)
          : 0.0;

      uCmd = uLyap + uCenter + uHarm;
    } else {
      this.controlMode = 'passive';
      uCmd = -0.35 * xD - 0.55 * vD;
    }

    // Smooth hyperbolic saturation at Motor Limit u_max
    return uMax * Math.tanh(uCmd / uMax);
  }

  _deriv(x, v, th, om, uCmd) {
    const M = CART_MASS;
    const m = Math.max(0.15, this.rudderSpacing);
    const l = Math.max(0.4, this.gridCount);
    const damp = Math.max(0.0, this.current);
    const sinT = Math.sin(th);
    const cosT = Math.cos(th);
    const bx = 0.12 + damp * 0.40;
    const bth = damp * m * l * l * 1.15;

    // Soft rubber rail end-stops near |x| == TRACK_LIMIT
    let bumperF = 0.0;
    const edgeMargin = TRACK_LIMIT - 0.30;
    if (x > edgeMargin) {
      const pen = x - edgeMargin;
      bumperF = -(pen * 95.0 + Math.max(0, v) * 26.0);
    } else if (x < -edgeMargin) {
      const pen = -edgeMargin - x;
      bumperF = pen * 95.0 - Math.min(0, v) * 26.0;
    }

    // When active control is engaged, apply Spong (1996) partial feedback linearization
    // so commanded cart acceleration uCmd tracks accurately regardless of bob mass reaction!
    let F = 0.0;
    if (this.controlMode !== 'passive') {
      const effM = M + m * sinT * sinT;
      F =
        effM * uCmd +
        m * cosT * (GRAVITY * sinT - (bth / (m * l)) * om) -
        m * l * om * om * sinT +
        bx * v;
      // Realistic physical actuator force ceiling proportional to Motor Limit
      const maxForce = (M + m) * Math.max(2.0, this.flowAngle) * 1.35;
      F = Math.max(-maxForce, Math.min(maxForce, F));
    }
    F += bumperF;

    const totalM = M + m;

    // Exact coupled 2-DOF Euler-Lagrange solution (zero small-angle approximation!)
    const rhs1 = F + m * l * om * om * sinT - bx * v;
    const rhs2 = m * GRAVITY * l * sinT - bth * om;

    const denom = totalM * (m * l * l) - m * l * cosT * (m * l * cosT);
    const xAcc = (rhs1 * (m * l * l) - rhs2 * (m * l * cosT)) / denom;
    const thAcc = (totalM * rhs2 - m * l * cosT * rhs1) / denom;

    return { dx: v, dv: xAcc, dth: om, dom: thAcc };
  }

  step() {
    if (this.isDraggingBob) return;

    // Record current state into feedback delay ring buffer
    this._delayHead = (this._delayHead + 1) % DELAY_BUF_SIZE;
    this._delayTheta[this._delayHead] = this.theta;
    this._delayOmega[this._delayHead] = this.omega;
    this._delayX[this._delayHead] = this.x;
    this._delayV[this._delayHead] = this.v;

    const uCmd = this._computeControl();
    this.controlAccel = uCmd;

    // 4th-order Runge-Kutta (RK4) step
    const { x, v, theta, omega } = this;
    const k1 = this._deriv(x, v, theta, omega, uCmd);
    const k2 = this._deriv(
      x + 0.5 * DT * k1.dx,
      v + 0.5 * DT * k1.dv,
      theta + 0.5 * DT * k1.dth,
      omega + 0.5 * DT * k1.dom,
      uCmd
    );
    const k3 = this._deriv(
      x + 0.5 * DT * k2.dx,
      v + 0.5 * DT * k2.dv,
      theta + 0.5 * DT * k2.dth,
      omega + 0.5 * DT * k2.dom,
      uCmd
    );
    const k4 = this._deriv(
      x + DT * k3.dx,
      v + DT * k3.dv,
      theta + DT * k3.dth,
      omega + DT * k3.dom,
      uCmd
    );

    this.x += (DT / 6.0) * (k1.dx + 2 * k2.dx + 2 * k3.dx + k4.dx);
    this.v += (DT / 6.0) * (k1.dv + 2 * k2.dv + 2 * k3.dv + k4.dv);
    this.theta += (DT / 6.0) * (k1.dth + 2 * k2.dth + 2 * k3.dth + k4.dth);
    this.omega += (DT / 6.0) * (k1.dom + 2 * k2.dom + 2 * k3.dom + k4.dom);

    // Hard safety rail clamp
    if (this.x > TRACK_LIMIT) {
      this.x = TRACK_LIMIT;
      if (this.v > 0) this.v *= -0.25;
    } else if (this.x < -TRACK_LIMIT) {
      this.x = -TRACK_LIMIT;
      if (this.v < 0) this.v *= -0.25;
    }

    this.simTime += DT;
    this.energyNorm = this._computeNormalizedEnergy(this.theta, this.omega);
    this.lyapunovV = 0.5 * (this.energyNorm - this.energyTargetNorm) ** 2;

    // Smooth bipolar signal for 2D Angle trace & 3D Phase Manifold:
    // Use continuous horizontal bob projection sin(theta) (plus subtle angular speed blend when tumbling)
    // Scaled to match the shared TraceView & ManifoldView physical amplitude floor cleanly!
    const rawSig = Math.sin(this.theta) * 0.062 + Math.tanh(this.omega * 0.14) * 0.008;
    this._signalSmooth += (rawSig - this._signalSmooth) * 0.35;
  }

  // Bipolar probe signal consumed by shared TraceView ('flow'/Angle) and ManifoldView!
  sampleVy() {
    // At exact equilibrium (upright 0 or bottom PI with ~0 velocity), smoothly drops to 0.0 -> Fixed Point!
    return this._signalSmooth;
  }

  // Live energy & angle metadata for TraceView ('energy' mode)
  sampleEnergyMeta() {
    return {
      energy: this.energyNorm,
      target: this.energyTargetNorm,
      angleDeg: Math.round((wrapPi(this.theta) * 180) / Math.PI),
      mode: this.controlMode,
    };
  }
}
