import { FluidRudderSim } from '../sim/fluidRudderSim.js';
import { CityGrowthSim } from '../sim/cityGrowthSim.js';
import { PendulumSim } from '../sim/pendulumSim.js';
import { MurmurationSim } from '../sim/murmurationSim.js';
import { PRESETS as STREAM_PRESETS } from '../sim/presets.js';
import { OceanScene } from '../views/oceanScene.js';
import { CityScene } from '../views/cityScene.js';
import { PendulumScene } from '../views/pendulumScene.js';
import { MurmurationScene } from '../views/murmurationScene.js';

// Unified Multi-Demo World Registry
// -----------------------------------------------------------------------------
// Connects distinct physical/social/control worlds onto the exact same 2D sensor trace
// and 3D Phase Manifold so audiences experience universal self-organization directly.

const CITY_PRESETS = {
  laminar: {
    label: 'Frontier Town',
    gridCount: 1,        // 1 narrow timber bridge
    rudderSpacing: 2.0,  // 2 lanes
    rudderSize: 2,       // 2 harbor docks
    stiffness: 3.0,      // 3 yr Build Lag
    current: 12.0,       // 12 yr Decay Lag
    flowAngle: 0.30,     // Low congestion -> serene Fixed Point harbor town
    probeXFrac: 0.37,
    probeYFrac: 0.50,
    seedSwirl: false,
    warmupSteps: 0,      // Start fresh at Year 1820 green island + tiny outpost
    preSampleFrames: 0,
  },
  periodic: {
    label: 'Boom–Bust',
    gridCount: 1,        // 1 wide main bridge
    rudderSpacing: 5.0,  // 5 lanes -> strong commuter & commerce flow
    rudderSize: 6,       // 6 harbor docks & steady cargo fleet
    stiffness: 5.0,      // 5 yr Build Lag -> authentic ~18-yr Kuznets Hopf cycle!
    current: 10.0,       // 10 yr Glaeser-Gyourko Decay Lag
    flowAngle: 0.78,     // Strong rent & crowding back-pressure
    probeXFrac: 0.38,
    probeYFrac: 0.50,
    seedSwirl: false,
    warmupSteps: 0,
    preSampleFrames: 0,
  },
  quasi: {
    label: 'Twin Crossings',
    gridCount: 2,        // 2 bridges (Brooklyn + Williamsburg crossings!)
    rudderSpacing: 5.0,  // 5 lanes each
    rudderSize: 6,       // 6 harbor docks
    stiffness: 4.5,      // 4.5 yr Build Lag
    current: 9.0,        // 9 yr Decay Lag
    flowAngle: 0.76,     // Coupled twin-bridge cycles -> Quasi-Periodic torus!
    probeXFrac: 0.45,
    probeYFrac: 0.50,
    seedSwirl: false,
    warmupSteps: 0,
    preSampleFrames: 0,
  },
  chaotic: {
    label: 'Speculative',
    gridCount: 3,        // 3 wide bridges + 8 docks -> fierce multi-bridge boom/bust churn
    rudderSpacing: 6.0,  // 6 lanes
    rudderSize: 8,       // 8 harbor docks
    stiffness: 1.2,      // Fast speculative building
    current: 3.5,        // Rapid urban turnover
    flowAngle: 0.92,     // Severe congestion shocks -> Chaotic attractor!
    probeXFrac: 0.49,
    probeYFrac: 0.50,
    seedSwirl: false,
    warmupSteps: 0,
    preSampleFrames: 0,
  },
};

const PENDULUM_PRESETS = {
  laminar: {
    label: 'Balanced',
    gridCount: 1.2,       // 1.2 m brass pendulum rod
    rudderSpacing: 0.6,   // 0.6 kg solid brass head
    rudderSize: 0.72,     // Lyapunov energy gain k_E
    stiffness: 10,        // 10 ms crisp feedback
    current: 0.06,        // Light pivot damping
    flowAngle: 14.0,      // 14 m/s^2 motor limit -> 2-3 rhythmic pumps then upright LQR lock!
    swingUpEnabled: true,
    catchEnabled: true,
    energyTargetNorm: 0.0,
    trackSpring: 0.42,
    trackHarmonicAmp: 0.0,
    trackHarmonicFreq: 0.0,
    initTheta: Math.PI - 0.14,
    initOmega: 0.0,
    warmupSteps: 0,
    preSampleFrames: 0,
  },
  periodic: {
    label: 'Pumping',
    gridCount: 1.2,
    rudderSpacing: 0.6,
    rudderSize: 0.44,
    stiffness: 10,
    current: 0.08,
    flowAngle: 10.0,
    swingUpEnabled: true,
    catchEnabled: false,
    energyTargetNorm: -1.35, // Graceful ~68° rhythmic Lyapunov limit cycle -> pure Periodic Orbit!
    trackSpring: 0.65,
    trackHarmonicAmp: 0.0,
    trackHarmonicFreq: 0.0,
    initTheta: Math.PI - 0.85,
    initOmega: 0.0,
    warmupSteps: 550,
    preSampleFrames: 210,
  },
  quasi: {
    label: 'Modulated',
    gridCount: 1.2,
    rudderSpacing: 0.6,
    rudderSize: 0.34,
    stiffness: 15,
    current: 0.08,
    flowAngle: 12.0,
    swingUpEnabled: true,
    catchEnabled: false,
    energyTargetNorm: -0.92,
    trackSpring: 0.50,
    // Golden-ratio incommensurate rail modulation -> crisp Quasi-Periodic torus!
    trackHarmonicAmp: 2.1,
    trackHarmonicFreq: 1.618 * Math.sqrt(9.81 / 1.2) * 0.48,
    initTheta: Math.PI - 0.70,
    initOmega: 0.0,
    warmupSteps: 480,
    preSampleFrames: 210,
  },
  chaotic: {
    label: 'Tumbling',
    gridCount: 1.1,
    rudderSpacing: 0.8,
    rudderSize: 0.25,
    stiffness: 160,          // 160 ms feedback lag right across the upright separatrix!
    current: 0.03,
    flowAngle: 18.0,
    swingUpEnabled: true,
    catchEnabled: false,
    energyTargetNorm: -0.05, // Knife-edge homoclinic separatrix chaos (360° flips + reversals)!
    trackSpring: 0.40,
    trackHarmonicAmp: 12.5,
    trackHarmonicFreq: 2.45,
    initTheta: 0.45,
    initOmega: 0.0,
    warmupSteps: 360,
    preSampleFrames: 190,
  },
};

const MURMURATION_PRESETS = {
  laminar: {
    label: 'Scattered',
    gridCount: 220,        // 220 independent starlings below the Vicsek alignment threshold
    rudderSpacing: 0.02,   // Alignment ~0 -> individual birds ignore neighbors
    rudderSize: 0.06,      // Cohesion ~0
    stiffness: 2.0,        // Short 2.0 m vision
    current: 0.78,         // High individual noise eta -> disordered gas Fixed Point!
    flowAngle: 0.90,
    verticalWaveGain: 0.0,
    hawkActive: false,
    seedCoherent: false,
    warmupSteps: 140,
    preSampleFrames: 180,
  },
  periodic: {
    label: 'Ribbon Mill',
    gridCount: 280,        // 280 starlings locked above the Vicsek phase transition!
    rudderSpacing: 0.90,   // Crisp local alignment -> Phi ~ 0.99
    rudderSize: 0.72,      // Cohesive sky ribbon banking in a grand circle -> Periodic Orbit!
    stiffness: 3.8,        // 3.8 m neighbor vision
    current: 0.04,         // Low noise
    flowAngle: 1.05,
    verticalWaveGain: 0.0,
    hawkActive: false,
    seedCoherent: true,
    warmupSteps: 360,
    preSampleFrames: 340,
  },
  quasi: {
    label: 'Murmuration',
    gridCount: 300,        // 300 starlings riding golden-hour sunset thermals
    rudderSpacing: 0.82,   // High local alignment
    rudderSize: 0.60,      // Graceful breathing cohesion -> 3D undulating Quasi-Periodic torus!
    stiffness: 3.6,
    current: 0.07,
    flowAngle: 1.05,
    verticalWaveGain: 0.56,
    hawkActive: false,
    seedCoherent: true,
    warmupSteps: 620,
    preSampleFrames: 340,
  },
  chaotic: {
    label: 'Hawk Attack',
    gridCount: 280,        // Peregrine Hawk actively stooping through the flock!
    rudderSpacing: 0.26,   // Lower alignment -> hawk constantly cleaves & scatters sub-clouds into chaos!
    rudderSize: 0.44,
    stiffness: 2.7,
    current: 0.44,
    flowAngle: 1.45,
    verticalWaveGain: 0.65,
    hawkActive: true,
    seedCoherent: true,
    warmupSteps: 260,
    preSampleFrames: 340,
  },
};

export const WORLD_ORDER = ['stream', 'city', 'pendulum', 'murmuration'];

export const WORLDS = {
  stream: {
    id: 'stream',
    navLabel: 'Woodland Stream',
    subtitle: 'Coupled rudders in a woodland stream',
    hint: 'Drag scene to orbit · Drag amber probe or mossy rock',
    ariaScene: 'Interactive 3D woodland stream and rudder simulation',
    traceLabel: 'Probe · Lateral Current',
    barrierPlaceLabel: 'Place Rock',
    barrierParkLabel: 'Park Rock',
    barrierTitle: 'Place or remove the upstream mossy boulder to bend the stream',
    disturbLabel: 'Disturb',
    disturbTitle: 'Send a gentle ripple disturbance through the current',
    resetLabel: 'Reset Trail',
    resetTitle: 'Clear the manifold trail and trace history',
    resetClearsWorld: false,
    showTimeline: false,
    traceToggle: null,
    defaultTraceMode: 'flow',
    hasPaceControl: false,
    muteSpacingWhenSingle: true,
    stepsPerFrame: 5,
    sliderConfig: {
      count: { label: 'Rudders', min: 1, max: 10, step: 1, format: (v) => (v === 1 ? '1' : `${v} × ${v}`) },
      spacing: { label: 'Spacing', min: 0.55, max: 2.40, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
      size: { label: 'Size', min: 0.15, max: 1.00, step: 0.01, format: (v) => v.toFixed(2) },
      stiffness: { label: 'Stiffness', min: 0.00, max: 1.00, step: 0.01, format: (v) => v.toFixed(2) },
      current: { label: 'Current', min: 0.20, max: 1.00, step: 0.01, format: (v) => v.toFixed(2) },
      angle: {
        label: 'Flow Angle',
        min: -28,
        max: 28,
        step: 1,
        isDegrees: true,
        format: (deg) => (deg > 0 ? `+${Math.round(deg)}°` : `${Math.round(deg)}°`),
      },
    },
    presets: STREAM_PRESETS,
    defaultPreset: 'periodic',
    isBarrierActive: (sim) => sim.rockY > 8.5 && sim.rockY < sim.ny - 9.5,
    parkBarrier: (sim) => sim.setRockPos(28, 5),
    toggleBarrier: (sim, scene) => {
      const active = sim.rockY > 8.5 && sim.rockY < sim.ny - 9.5;
      if (active) {
        sim.setRockPos(28, 5);
      } else {
        sim.setRockPos(25, sim.ny * 0.44);
        scene.triggerRippleVisual(25, sim.ny * 0.44);
      }
    },
    triggerShock: (sim, scene) => {
      const gx = sim.nx * 0.24;
      const gy = sim.ny * (0.44 + Math.random() * 0.12);
      sim.injectDisturbance(gx, gy);
      scene.triggerRippleVisual(gx, gy);
    },
    createSim: () => new FluidRudderSim(120, 68),
    createScene: (container, sim, callbacks) => new OceanScene(container, sim, callbacks),
  },

  city: {
    id: 'city',
    navLabel: 'Living City',
    subtitle: 'Bridges, docks & durable growth on a coastal island',
    hint: 'Drag scene to orbit · Drag bridges, docks or amber probe',
    ariaScene: 'Interactive 3D coastal island city growth simulation',
    traceLabel: 'Census',
    barrierPlaceLabel: 'Close Bridge',
    barrierParkLabel: 'Open Bridge',
    barrierTitle:
      'Close or reopen the river bridges to watch window lights calmly dim while structures hold during Decay Lag',
    disturbLabel: 'Trade Shock',
    disturbTitle: 'Inject a trade & migration boom shockwave at the active bridgehead',
    resetLabel: 'Reset Island',
    resetTitle: 'Reset back to Year 1820 lush green island & tiny pioneer outpost',
    resetClearsWorld: true,
    showTimeline: true,
    traceToggle: {
      primary: { mode: 'flow', label: 'Flow' },
      secondary: { mode: 'popcap', label: 'Pop / Cap' },
    },
    defaultTraceMode: 'flow',
    hasPaceControl: true,
    muteSpacingWhenSingle: false,
    // 240 steps/sec * 0.012 yr/step = 2.88 yrs/sec -> 130 yrs (1820->1950) in ~45s at Pace 1.0x (8x slower at 0.125x)
    baseStepsPerSecond: 240,
    sampleStrideSteps: 8,
    sliderConfig: {
      count: {
        label: 'Bridges',
        min: 1,
        max: 3,
        step: 1,
        format: (v) => (v === 1 ? '1 Bridge' : `${Math.round(v)} Bridges`),
      },
      spacing: {
        label: 'Bridge Width',
        min: 1.0,
        max: 6.0,
        step: 0.5,
        format: (v) => `${v.toFixed(1).replace('.0', '')} ln`,
      },
      size: {
        label: 'Docks',
        min: 1,
        max: 8,
        step: 1,
        format: (v) => (Math.round(v) === 1 ? '1 Dock' : `${Math.round(v)} Docks`),
      },
      stiffness: {
        label: 'Build Lag',
        min: 1.0,
        max: 8.0,
        step: 0.5,
        format: (v) => `${v.toFixed(1).replace('.0', '')} yr`,
      },
      current: {
        label: 'Decay Lag',
        min: 2.0,
        max: 25.0,
        step: 1.0,
        format: (v) => `${Math.round(v)} yr`,
      },
      angle: {
        label: 'Congestion',
        min: 0.15,
        max: 1.00,
        step: 0.01,
        isDegrees: false,
        format: (v) => v.toFixed(2),
      },
    },
    presets: CITY_PRESETS,
    defaultPreset: 'periodic',
    isBarrierActive: (sim) => Boolean(sim.bridgeClosed),
    parkBarrier: (sim) => {
      sim.bridgeClosed = false;
    },
    toggleBarrier: (sim, scene) => {
      sim.bridgeClosed = !sim.bridgeClosed;
      const br = sim.bridges && sim.bridges[0] ? sim.bridges[0] : { x: 21, y: 18 };
      scene.triggerRippleVisual(br.x, br.y);
    },
    triggerShock: (sim, scene) => {
      const br = sim.bridges && sim.bridges[0] ? sim.bridges[0] : { x: 21, y: 18 };
      sim.injectDisturbance(br.x, br.y);
      scene.triggerRippleVisual(br.x, br.y);
    },
    createSim: () => new CityGrowthSim(72, 36),
    createScene: (container, sim, callbacks) => new CityScene(container, sim, callbacks),
  },

  pendulum: {
    id: 'pendulum',
    navLabel: 'Pendulum',
    subtitle: 'Inverted pendulum & Lyapunov energy shaping',
    hint: 'Drag brass pendulum head to reposition · Drag scene to orbit',
    ariaScene: 'Interactive 3D cart-pole inverted pendulum with Lyapunov swing-up control',
    traceLabel: 'Pendulum',
    barrierPlaceLabel: 'Swing Up',
    barrierParkLabel: 'Free Swing',
    barrierTitle:
      'Engage Åström–Furuta Lyapunov energy-shaping swing-up & upright catch, or release into passive free-swing',
    disturbLabel: 'Nudge',
    disturbTitle: 'Deliver a physical tap to the brass pendulum head',
    resetLabel: 'Drop',
    resetTitle: 'Drop the pendulum hanging down and clear trail to replay Lyapunov swing-up',
    resetClearsWorld: true,
    onResetWorld: (sim) => sim.dropHanging(false),
    showTimeline: false,
    traceToggle: {
      primary: { mode: 'flow', label: 'Angle' },
      secondary: { mode: 'energy', label: 'Energy' },
    },
    defaultTraceMode: 'flow',
    hasPaceControl: false,
    muteSpacingWhenSingle: false,
    stepsPerFrame: 5,
    sliderConfig: {
      count: {
        label: 'Length',
        min: 0.6,
        max: 2.2,
        step: 0.1,
        isFloat: true,
        format: (v) => `${Number(v).toFixed(1)} m`,
      },
      spacing: {
        label: 'Bob Mass',
        min: 0.2,
        max: 2.0,
        step: 0.1,
        format: (v) => `${Number(v).toFixed(1)} kg`,
      },
      size: {
        label: 'Energy Gain',
        min: 0.00,
        max: 1.00,
        step: 0.02,
        format: (v) => Number(v).toFixed(2),
      },
      stiffness: {
        label: 'Control Lag',
        min: 0,
        max: 320,
        step: 5,
        format: (v) => `${Math.round(v)} ms`,
      },
      current: {
        label: 'Damping',
        min: 0.00,
        max: 0.40,
        step: 0.01,
        format: (v) => Number(v).toFixed(2),
      },
      angle: {
        label: 'Motor Limit',
        min: 2.0,
        max: 22.0,
        step: 0.5,
        isDegrees: false,
        format: (v) => `${Number(v).toFixed(1)}`,
      },
    },
    presets: PENDULUM_PRESETS,
    defaultPreset: 'laminar',
    isBarrierActive: (sim) => Boolean(sim.isSwingUpCatchActive && sim.isSwingUpCatchActive()),
    parkBarrier: () => {},
    toggleBarrier: (sim, scene) => {
      sim.toggleSwingUp();
      scene.triggerRippleVisual();
    },
    triggerShock: (sim, scene) => {
      sim.injectDisturbance();
      scene.triggerRippleVisual();
    },
    createSim: () => new PendulumSim(),
    createScene: (container, sim, callbacks) => new PendulumScene(container, sim, callbacks),
  },

  murmuration: {
    id: 'murmuration',
    navLabel: 'Murmuration',
    subtitle: 'Emergent flocking & phase transitions',
    hint: 'Drag scene to orbit · Send & drag hawk through flock',
    ariaScene: 'Interactive 3D emergent starling murmuration at golden hour',
    traceLabel: 'Flock',
    barrierPlaceLabel: 'Send Hawk',
    barrierParkLabel: 'Recall Hawk',
    barrierTitle:
      'Release or recall a Peregrine Hawk — drag the hawk through the sky to split and sculpt the murmuration live',
    disturbLabel: 'Startle',
    disturbTitle: 'Send a sudden acoustic startle burst rippling through the starling flock',
    resetLabel: 'Scatter',
    resetTitle:
      'Scatter all starlings into random headings and watch coherent flocking emerge spontaneously',
    resetClearsWorld: true,
    onResetWorld: (sim) => sim.scatter(true),
    showTimeline: false,
    traceToggle: {
      primary: { mode: 'flow', label: 'Heading' },
      secondary: { mode: 'order', label: 'Order Φ' },
    },
    defaultTraceMode: 'flow',
    hasPaceControl: false,
    muteSpacingWhenSingle: false,
    stepsPerFrame: 2,
    sliderConfig: {
      count: {
        label: 'Flock Size',
        min: 1,
        max: 360,
        step: 1,
        format: (v) => (Math.round(v) === 1 ? '1 bird' : `${Math.round(v)}`),
      },
      spacing: {
        label: 'Alignment',
        min: 0.00,
        max: 1.00,
        step: 0.01,
        format: (v) => Number(v).toFixed(2),
      },
      size: {
        label: 'Cohesion',
        min: 0.00,
        max: 1.00,
        step: 0.01,
        format: (v) => Number(v).toFixed(2),
      },
      stiffness: {
        label: 'Vision',
        min: 1.0,
        max: 5.5,
        step: 0.1,
        format: (v) => `${Number(v).toFixed(1)} m`,
      },
      current: {
        label: 'Noise',
        min: 0.00,
        max: 1.00,
        step: 0.01,
        format: (v) => Number(v).toFixed(2),
      },
      angle: {
        label: 'Speed',
        min: 0.40,
        max: 1.60,
        step: 0.05,
        isDegrees: false,
        format: (v) => `${Number(v).toFixed(2)}×`,
      },
    },
    presets: MURMURATION_PRESETS,
    defaultPreset: 'quasi',
    isBarrierActive: (sim) => Boolean(sim.hawkActive),
    parkBarrier: (sim) => {
      sim.hawkActive = false;
    },
    toggleBarrier: (sim, scene) => {
      sim.toggleHawk();
      scene.triggerRippleVisual();
    },
    triggerShock: (sim, scene) => {
      sim.injectDisturbance();
      scene.triggerRippleVisual();
    },
    createSim: () => new MurmurationSim(),
    createScene: (container, sim, callbacks) => new MurmurationScene(container, sim, callbacks),
  },
};
