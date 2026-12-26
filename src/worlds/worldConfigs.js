import { FluidRudderSim } from '../sim/fluidRudderSim.js';
import { CityGrowthSim } from '../sim/cityGrowthSim.js';
import { PendulumSim } from '../sim/pendulumSim.js';
import { PhaseChangeSim } from '../sim/phaseChangeSim.js';
import { TrafficSim } from '../sim/trafficSim.js';
import { SocialNormSim } from '../sim/socialNormSim.js';
import { PRESETS as STREAM_PRESETS } from '../sim/presets.js';
import { OceanScene } from '../views/oceanScene.js';
import { CityScene } from '../views/cityScene.js';
import { PendulumScene } from '../views/pendulumScene.js';
import { PhaseChangeScene } from '../views/phaseChangeScene.js';
import { TrafficScene } from '../views/trafficScene.js';
import { SocialNormScene } from '../views/socialNormScene.js';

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

const PHASE_PRESETS = {
  laminar: {
    label: 'Solid Ice',
    gridCount: 0,           // Lamp heat 0%
    lampOn: false,          // Heat lamp switched off
    lampXFrac: 0.34,
    rudderSpacing: -12,     // Ambient -12°C -> gleaming hexagonal crystalline ice block!
    rudderSize: 0,          // Pure H2O (0% Salt -> zero Na+/Cl- ions!)
    stiffness: 1.00,        // 1.00 atm
    current: 0.40,
    flowAngle: 0.55,
    chillRodActive: false,
    chillXFrac: 0.74,
    probeXFrac: 0.45,
    probeYFrac: 0.34,
    warmupSteps: 100,
    preSampleFrames: 180,
  },
  periodic: {
    label: 'Convection',
    gridCount: 54,          // Moderate off-center infrared heat lamp
    lampOn: true,
    lampXFrac: 0.32,
    rudderSpacing: 18,      // Ambient 18°C -> 100% liquid Rayleigh-Bénard roll -> Periodic Orbit!
    rudderSize: 0,          // Pure H2O (0% Salt)
    stiffness: 1.00,
    current: 0.34,
    flowAngle: 0.55,
    chillRodActive: false,
    chillXFrac: 0.74,
    probeXFrac: 0.42,
    probeYFrac: 0.36,
    initTempOffset: 24,
    warmupSteps: 560,
    preSampleFrames: 340,
  },
  quasi: {
    label: 'Double Eddy',
    gridCount: 78,          // Strong left Heat Lamp opposed by right Copper Chill Rod!
    lampOn: true,
    lampXFrac: 0.28,
    rudderSpacing: 22,      // Ambient 22°C -> frost encases Chill Rod while dual eddies swirl in center!
    rudderSize: 15,         // Light dissolved NaCl ions visible in the Microscope Loupe
    stiffness: 1.00,
    current: 0.26,
    flowAngle: 0.48,
    chillRodActive: true,
    chillXFrac: 0.74,
    probeXFrac: 0.48,
    probeYFrac: 0.36,
    warmupSteps: 360,
    preSampleFrames: 320,
  },
  chaotic: {
    label: 'Boiling',
    gridCount: 100,         // Full infrared heat + hot ambient -> violent bubbles & swirling steam!
    lampOn: true,
    lampXFrac: 0.36,
    rudderSpacing: 84,      // Ambient 84°C -> vigorous boiling pool + swirling headspace steam -> Chaotic!
    rudderSize: 0,          // Pure H2O (0% Salt)
    stiffness: 1.00,
    current: 0.20,
    flowAngle: 0.75,
    chillRodActive: false,
    chillXFrac: 0.74,
    probeXFrac: 0.40,
    probeYFrac: 0.22,
    warmupSteps: 300,
    preSampleFrames: 320,
  },
};

const TRAFFIC_PRESETS = {
  laminar: {
    label: 'Free Flow',
    gridCount: 28,           // Light density -> smooth 64 mph LA free flow (Fixed Point!)
    rudderSpacing: 0.24,     // Crisp 0.24s reaction time
    rudderSize: 18,          // Polite light on-ramp flow
    stiffness: 95,           // Cooperative 1-for-1 zipper merge
    current: 65,             // 65 mph speed limit
    flowAngle: 0.28,         // Calm following behavior
    glareOn: false,
    glareXFrac: 0.64,
    wreckActive: false,
    wreckXFrac: 0.68,
    seedPhantomWave: false,
    probeXFrac: 0.38,
    probeYFrac: 0.50,
    warmupSteps: 140,
    preSampleFrames: 160,
  },
  periodic: {
    label: 'Phantom Jam',
    gridCount: 54,           // Sweet-spot metastable density: ~38% red jam + ~62% wide-open 65 mph road!
    rudderSpacing: 0.88,     // Realistic 0.88s human brake-reaction delay!
    rudderSize: 0,           // ZERO merge cars, ZERO sun glare, ZERO wreck — pure phantom wave!
    stiffness: 85,
    current: 65,
    flowAngle: 0.58,
    glareOn: false,
    glareXFrac: 0.64,
    wreckActive: false,
    wreckXFrac: 0.68,
    seedPhantomWave: true,   // Single brief brake tap -> vanishes, wave lives forever!
    probeXFrac: 0.36,
    probeYFrac: 0.50,
    warmupSteps: 260,
    preSampleFrames: 240,
  },
  quasi: {
    label: 'Bad Merge',
    gridCount: 44,
    rudderSpacing: 0.72,
    rudderSize: 88,          // Heavy on-ramp inflow
    stiffness: 6,            // 6% Zipper Skill -> selfish cut-ins spawn cascading waves!
    current: 65,
    flowAngle: 0.56,
    glareOn: false,
    glareXFrac: 0.64,
    wreckActive: false,
    wreckXFrac: 0.68,
    seedPhantomWave: false,
    probeXFrac: 0.42,
    probeYFrac: 0.50,
    warmupSteps: 220,
    preSampleFrames: 260,
  },
  chaotic: {
    label: 'Sun Glare',
    gridCount: 48,
    rudderSpacing: 0.92,
    rudderSize: 56,
    stiffness: 26,
    current: 65,
    flowAngle: 0.62,
    glareOn: true,           // Blinding late-afternoon sun glare beam across the 405!
    glareXFrac: 0.64,
    wreckActive: false,
    wreckXFrac: 0.68,
    seedPhantomWave: false,
    probeXFrac: 0.40,
    probeYFrac: 0.50,
    warmupSteps: 220,
    preSampleFrames: 260,
  },
};

const SOCIAL_PRESETS = {
  laminar: {
    label: 'Solo (Free Will)',
    gridCount: 1,            // 1 lone person on the sunlit travertine courtyard!
    rudderSpacing: 4,
    rudderSize: 10,          // Virtually zero peer pressure -> flat manifold bowl!
    stiffness: 50,
    current: 0,
    flowAngle: 0.60,
    showGraph: true,
    initMode: 'suit',
    seedLatecomer: false,
    probeXFrac: 0.50,
    probeYFrac: 0.50,
    warmupSteps: 20,
    preSampleFrames: 90,
  },
  periodic: {
    label: 'Conformity',
    gridCount: 28,           // Full office crowd locked into Suit norm + 1 fresh Casual latecomer!
    rudderSpacing: 5,
    rudderSize: 82,          // Deep double-well cultural basin on Phase Manifold!
    stiffness: 16,           // Low individuality -> peer pressure pulls latecomer in!
    current: 0,
    flowAngle: 0.78,
    showGraph: true,
    initMode: 'suit',
    seedLatecomer: true,
    probeXFrac: 0.50,
    probeYFrac: 0.50,
    warmupSteps: 4,          // Land right as the fresh Casual latecomer frowns inside red tension links!
    preSampleFrames: 22,
  },
  quasi: {
    label: 'Trend Cycle',
    gridCount: 28,
    rudderSpacing: 5,
    rudderSize: 70,
    stiffness: 20,
    current: 76,             // Contrarian fashion fatigue -> Suit <-> Casual cycle across both wells!
    flowAngle: 0.72,
    showGraph: true,
    initMode: 'suit',
    seedLatecomer: false,
    probeXFrac: 0.50,
    probeYFrac: 0.50,
    warmupSteps: 160,
    preSampleFrames: 260,
  },
  chaotic: {
    label: 'Culture Clash',
    gridCount: 34,
    rudderSpacing: 4,        // Interwoven neighborhood ties across competing fashion tribes
    rudderSize: 66,
    stiffness: 82,           // Strong individuality -> persistent rival Suit vs Casual friction!
    current: 44,
    flowAngle: 0.52,
    showGraph: true,
    initMode: 'mixed',
    seedLatecomer: false,
    probeXFrac: 0.50,
    probeYFrac: 0.50,
    warmupSteps: 90,
    preSampleFrames: 210,
  },
};

export const WORLD_ORDER = ['stream', 'city', 'pendulum', 'phase', 'traffic', 'social'];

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

  phase: {
    id: 'phase',
    navLabel: 'Phase Change',
    subtitle: 'Ice, liquid convection & steam transitions',
    hint: 'Drag probe, heat lamp or chill rod · Drag scene to orbit',
    ariaScene: 'Interactive 3D sealed glass water phase-change thermal chamber with molecular microscope',
    traceLabel: 'Probe',
    secondaryToggle: {
      onLabel: 'Lamp On',
      offLabel: 'Lamp Off',
      title: 'Turn the overhead infrared heat lamp on or off',
      isOn: (sim) => Boolean(sim.lampOn),
      toggle: (sim) => sim.toggleLamp(),
    },
    barrierPlaceLabel: 'Insert Chill Rod',
    barrierParkLabel: 'Remove Chill Rod',
    barrierTitle:
      'Insert or remove the draggable cryogenic copper chill rod to extract local heat and nucleate eddies or frost',
    disturbLabel: 'Shake',
    disturbTitle: 'Physically jolt the glass tank to excite liquid slosh waves and eddies',
    resetLabel: 'Reset',
    resetTitle: 'Reset chamber temperature & phase equilibrium and clear manifold trail',
    resetClearsWorld: true,
    onResetWorld: (sim) => sim.reset(true),
    showTimeline: false,
    traceToggle: {
      primary: { mode: 'flow', label: 'Flow' },
      secondary: { mode: 'phase', label: 'Temp' },
    },
    defaultTraceMode: 'flow',
    hasPaceControl: false,
    muteSpacingWhenSingle: false,
    stepsPerFrame: 3,
    sliderConfig: {
      count: {
        label: 'Lamp Heat',
        min: 0,
        max: 100,
        step: 1,
        isFloat: true,
        format: (v) => `${Math.round(v)}%`,
      },
      spacing: {
        label: 'Ambient',
        min: -20,
        max: 130,
        step: 1,
        format: (v) => (v > 0 ? `+${Math.round(v)}°C` : `${Math.round(v)}°C`),
      },
      size: {
        label: 'Salt (NaCl)',
        min: 0,
        max: 100,
        step: 1,
        format: (v) => `${Math.round(v)}%`,
      },
      stiffness: {
        label: 'Pressure',
        min: 0.40,
        max: 2.50,
        step: 0.05,
        format: (v) => `${Number(v).toFixed(2)} atm`,
      },
      current: {
        label: 'Viscosity',
        min: 0.15,
        max: 1.00,
        step: 0.01,
        format: (v) => Number(v).toFixed(2),
      },
      angle: {
        label: 'Lamp Focus',
        min: 0.25,
        max: 1.00,
        step: 0.01,
        isDegrees: false,
        format: (v) => Number(v).toFixed(2),
      },
    },
    presets: PHASE_PRESETS,
    defaultPreset: 'quasi',
    isBarrierActive: (sim) => Boolean(sim.chillRodActive),
    parkBarrier: (sim) => {
      sim.chillRodActive = false;
    },
    toggleBarrier: (sim, scene) => {
      sim.toggleChillRod();
      scene.triggerRippleVisual();
    },
    triggerShock: (sim, scene) => {
      sim.injectShake();
      scene.triggerRippleVisual();
    },
    createSim: () => new PhaseChangeSim(48, 32),
    createScene: (container, sim, callbacks) => new PhaseChangeScene(container, sim, callbacks),
  },

  traffic: {
    id: 'traffic',
    navLabel: '405 Freeway',
    subtitle: 'Phantom traffic jams, sun glare & zipper merges',
    hint: 'Drag overhead speed sensor, sun glare or wreck · Drag scene to orbit',
    ariaScene: 'Interactive 3D aerial helicopter simulation of LA I-405 phantom traffic jams',
    traceLabel: 'Sensor',
    secondaryToggle: {
      onLabel: 'Glare On',
      offLabel: 'Sun Glare',
      title: 'Toggle blinding late-afternoon sun glare across the freeway',
      isOn: (sim) => Boolean(sim.glareOn),
      toggle: (sim) => sim.toggleGlare(),
    },
    barrierPlaceLabel: 'Fender Bender',
    barrierParkLabel: 'Clear Wreck',
    barrierTitle: 'Place or clear a stalled Lane-0 fender bender to contrast real bottlenecks vs. phantom jams',
    disturbLabel: 'Tap Brakes',
    disturbTitle: 'Have a single driver briefly tap their brakes for 1.4 seconds, then drive normally',
    resetLabel: 'Reset Road',
    resetTitle: 'Reset all vehicles to smooth evenly spaced free flow and clear trail',
    resetClearsWorld: true,
    onResetWorld: (sim) => sim.reset(true),
    showTimeline: false,
    traceToggle: {
      primary: { mode: 'speed', label: 'Speed' },
      secondary: { mode: 'flow', label: 'Wave' },
    },
    defaultTraceMode: 'speed',
    hasPaceControl: false,
    muteSpacingWhenSingle: false,
    stepsPerFrame: 2,
    sliderConfig: {
      count: {
        label: 'Density',
        min: 16,
        max: 88,
        step: 2,
        format: (v) => `${Math.round(v)} cars`,
      },
      spacing: {
        label: 'Reaction Lag',
        min: 0.15,
        max: 1.40,
        step: 0.05,
        format: (v) => `${Number(v).toFixed(2)} s`,
      },
      size: {
        label: 'Merge Flow',
        min: 0,
        max: 100,
        step: 2,
        format: (v) => `${Math.round(v)}%`,
      },
      stiffness: {
        label: 'Zipper Skill',
        min: 0,
        max: 100,
        step: 2,
        format: (v) => `${Math.round(v)}%`,
      },
      current: {
        label: 'Speed Limit',
        min: 45,
        max: 75,
        step: 1,
        format: (v) => `${Math.round(v)} mph`,
      },
      angle: {
        label: 'Caution',
        min: 0.20,
        max: 1.00,
        step: 0.02,
        isDegrees: false,
        format: (v) => Number(v).toFixed(2),
      },
    },
    presets: TRAFFIC_PRESETS,
    defaultPreset: 'periodic',
    isBarrierActive: (sim) => Boolean(sim.wreckActive),
    parkBarrier: (sim) => {
      sim.wreckActive = false;
    },
    toggleBarrier: (sim, scene) => {
      sim.toggleWreck();
      scene.triggerRippleVisual();
    },
    triggerShock: (sim, scene) => {
      sim.injectDisturbance(sim.nx * 0.64, sim.ny * 0.5);
      scene.triggerRippleVisual();
    },
    createSim: () => new TrafficSim(),
    createScene: (container, sim, callbacks) => new TrafficScene(container, sim, callbacks),
  },

  social: {
    id: 'social',
    navLabel: 'Social Norms',
    subtitle: 'Suit vs. casual conformity & cultural attractors',
    hint: 'Click any person to flip Suit / Casual · Click Join Late to add a dissenter',
    ariaScene: 'Interactive 3D office courtyard showing emergent dress-code norms and floor social graph',
    traceLabel: 'Group Norm',
    secondaryToggle: {
      onLabel: 'Graph On',
      offLabel: 'Graph Off',
      title: 'Show or hide the social connection graph underneath people’s feet',
      isOn: (sim) => Boolean(sim.showGraph),
      toggle: (sim) => sim.toggleGraph(),
    },
    barrierPlaceLabel: 'Rebel Wave (5)',
    barrierParkLabel: 'Rebel Wave (5)',
    barrierTitle: 'Drop a coordinated group of 5 dissenters wearing the opposite outfit to test tipping points',
    disturbLabel: 'Join Late',
    disturbTitle: 'Have 1 newcomer walk in wearing the opposite outfit and feel peer pressure',
    resetLabel: 'Reset Room',
    resetTitle: 'Reset courtyard to a mixed 50/50 crowd and watch which cultural basin wins',
    resetClearsWorld: true,
    onResetWorld: (sim) => sim.reset(true, 'mixed'),
    showTimeline: false,
    traceToggle: {
      primary: { mode: 'consensus', label: 'Norm' },
      secondary: { mode: 'comfort', label: 'Comfort' },
    },
    defaultTraceMode: 'consensus',
    hasPaceControl: false,
    muteSpacingWhenSingle: false,
    stepsPerFrame: 2,
    sliderConfig: {
      count: {
        label: 'Group Size',
        min: 1,
        max: 36,
        step: 1,
        format: (v) => (Math.round(v) === 1 ? '1 person' : `${Math.round(v)} people`),
      },
      spacing: {
        label: 'Connections',
        min: 2,
        max: 8,
        step: 1,
        format: (v) => `${Math.round(v)} links`,
      },
      size: {
        label: 'Peer Pressure',
        min: 0,
        max: 100,
        step: 2,
        format: (v) => `${Math.round(v)}%`,
      },
      stiffness: {
        label: 'Individuality',
        min: 0,
        max: 100,
        step: 2,
        format: (v) => `${Math.round(v)}%`,
      },
      current: {
        label: 'Trend Drift',
        min: 0,
        max: 100,
        step: 2,
        format: (v) => `${Math.round(v)}%`,
      },
      angle: {
        label: 'Shame Reach',
        min: 0.30,
        max: 1.00,
        step: 0.02,
        isDegrees: false,
        format: (v) => Number(v).toFixed(2),
      },
    },
    presets: SOCIAL_PRESETS,
    defaultPreset: 'periodic',
    isBarrierActive: () => false,
    parkBarrier: () => {},
    toggleBarrier: (sim, scene) => {
      sim.spawnLatecomer(5, false);
      scene.triggerRippleVisual();
    },
    triggerShock: (sim, scene) => {
      sim.spawnLatecomer(1, false);
      scene.triggerRippleVisual();
    },
    createSim: () => new SocialNormSim(),
    createScene: (container, sim, callbacks) => new SocialNormScene(container, sim, callbacks),
  },
};
