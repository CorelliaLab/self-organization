// Calibrated dynamical regime presets verified on the single-viscosity Zero-Delay RLBM solver.
// Each preset maps directly onto the four visible sliders (Rudders, Size, Stiffness, Current).

export const PRESETS = {
  laminar: {
    label: 'Laminar',
    gridCount: 1,
    rudderSize: 0.22,
    stiffness: 0.25,
    current: 0.45,
    probeXFrac: 0.54,
    probeYFrac: 0.50,
    seedSwirl: false,
    warmupSteps: 220,
    preSampleFrames: 110,
  },
  periodic: {
    label: 'Periodic',
    gridCount: 3,
    rudderSize: 0.82,
    stiffness: 0.80,
    current: 0.72,
    probeXFrac: 0.52,
    probeYFrac: 0.50,
    // Gentle physical symmetry-breaking swirl kicks the system off the unstable symmetry axis
    // into its pure 99%-fundamental Hopf limit cycle immediately
    seedSwirl: true,
    warmupSteps: 520,
    preSampleFrames: 190,
  },
  quasi: {
    label: 'Quasi-Periodic',
    gridCount: 5,
    rudderSize: 0.86,
    stiffness: 0.70,
    current: 0.82,
    probeXFrac: 0.56,
    probeYFrac: 0.50,
    seedSwirl: true,
    warmupSteps: 560,
    preSampleFrames: 200,
  },
  chaotic: {
    label: 'Chaotic',
    gridCount: 9,
    rudderSize: 0.92,
    stiffness: 0.12,
    current: 0.96,
    probeXFrac: 0.62,
    probeYFrac: 0.50,
    seedSwirl: true,
    warmupSteps: 480,
    preSampleFrames: 190,
  },
};
