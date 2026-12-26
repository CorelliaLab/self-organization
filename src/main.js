import './style.css';
import { FluidRudderSim } from './sim/fluidRudderSim.js';
import { PRESETS } from './sim/presets.js';
import { OceanScene } from './views/oceanScene.js';
import { TraceView } from './views/traceView.js';
import { ManifoldView } from './views/manifoldView.js';

// Initialize physics engine
const sim = new FluidRudderSim(120, 68);

// DOM references
const sceneContainer = document.getElementById('scene-container');
const traceCanvas = document.getElementById('trace-canvas');
const traceReading = document.getElementById('trace-reading');
const manifoldContainer = document.getElementById('manifold-container');
const regimeIndicator = document.getElementById('regime-indicator');
const interactionHint = document.getElementById('interaction-hint');

const sliderCount = document.getElementById('slider-count');
const sliderSpacing = document.getElementById('slider-spacing');
const sliderSize = document.getElementById('slider-size');
const sliderStiffness = document.getElementById('slider-stiffness');
const sliderCurrent = document.getElementById('slider-current');
const sliderAngle = document.getElementById('slider-angle');

const controlSpacing = document.getElementById('control-spacing');
const valCount = document.getElementById('val-count');
const valSpacing = document.getElementById('val-spacing');
const valSize = document.getElementById('val-size');
const valStiffness = document.getElementById('val-stiffness');
const valCurrent = document.getElementById('val-current');
const valAngle = document.getElementById('val-angle');

const presetButtons = Array.from(document.querySelectorAll('.preset-btn'));
const btnRock = document.getElementById('btn-rock');
const btnDisturb = document.getElementById('btn-disturb');
const btnClearTrail = document.getElementById('btn-clear-trail');
const btnPlayPause = document.getElementById('btn-play-pause');
const playPauseLabel = document.getElementById('play-pause-label');

// Initialize synchronized views
const traceView = new TraceView(traceCanvas, traceReading);
const manifoldView = new ManifoldView(manifoldContainer, regimeIndicator);

let lastProbeClearX = sim.nx * 0.52;
let lastProbeClearY = sim.ny * 0.50;

function isRockInStream() {
  return sim.rockY > 8.5 && sim.rockY < sim.ny - 9.5;
}

function syncRockButton() {
  const inWater = isRockInStream();
  btnRock.classList.toggle('is-active', inWater);
  btnRock.textContent = inWater ? 'Park Rock' : 'Place Rock';
}

const oceanScene = new OceanScene(sceneContainer, sim, {
  onProbeMove(gx, gy) {
    if (Math.hypot(gx - lastProbeClearX, gy - lastProbeClearY) > 4.5) {
      traceView.clear();
      manifoldView.clear();
      lastProbeClearX = gx;
      lastProbeClearY = gy;
    }
  },
  onRockMove() {
    setActivePresetButton(null);
    syncRockButton();
  },
  onFirstInteract() {
    interactionHint.classList.add('is-faded');
  },
});

let isPaused = false;
let activePresetKey = null;

function syncSliderReadouts() {
  const n = sim.gridCount;
  const deg = Math.round((sim.flowAngle * 180) / Math.PI);

  sliderCount.value = String(n);
  sliderSpacing.value = sim.rudderSpacing.toFixed(2);
  sliderSize.value = sim.rudderSize.toFixed(2);
  sliderStiffness.value = sim.stiffness.toFixed(2);
  sliderCurrent.value = sim.current.toFixed(2);
  sliderAngle.value = String(deg);

  valCount.textContent = n === 1 ? '1' : `${n} × ${n}`;
  valSpacing.textContent = `${sim.rudderSpacing.toFixed(2)}×`;
  valSize.textContent = sim.rudderSize.toFixed(2);
  valStiffness.textContent = sim.stiffness.toFixed(2);
  valCurrent.textContent = sim.current.toFixed(2);
  valAngle.textContent = deg > 0 ? `+${deg}°` : `${deg}°`;
  controlSpacing.classList.toggle('is-muted', n <= 1);
}

function setActivePresetButton(key) {
  activePresetKey = key;
  for (const btn of presetButtons) {
    btn.classList.toggle('is-active', btn.dataset.preset === key);
  }
}

// Main 60fps animation loop (5 lightweight RLBM substeps per frame -> ~4ms total CPU)
const STEPS_PER_FRAME = 5;

function applyPreset(key) {
  const preset = PRESETS[key];
  if (!preset) return;

  setActivePresetButton(key);

  // Park the mossy boulder cleanly on the upstream gravel edge when loading a calibrated preset
  sim.setRockPos(28, 5);
  oceanScene.syncRockFromSim();
  syncRockButton();

  sim.setParams(
    {
      gridCount: preset.gridCount,
      rudderSpacing: preset.rudderSpacing ?? 1.0,
      rudderSize: preset.rudderSize,
      stiffness: preset.stiffness,
      current: preset.current,
      flowAngle: 0.0,
    },
    true
  );

  // Position probe at the preset's clearest measurement spot (freely draggable by user)
  const pgx = sim.nx * (preset.probeXFrac ?? 0.56);
  const pgy = sim.ny * (preset.probeYFrac ?? 0.50);
  oceanScene.setProbeGridPos(pgx, pgy);
  lastProbeClearX = pgx;
  lastProbeClearY = pgy;

  syncSliderReadouts();
  traceView.clear();
  manifoldView.clear();

  if (preset.seedSwirl) {
    sim.injectDisturbance(sim.nx * 0.36, sim.ny * 0.50);
  }

  const warmup = preset.warmupSteps ?? 360;
  for (let i = 0; i < warmup; i++) {
    sim.step();
  }
  const preSample = preset.preSampleFrames ?? 140;
  for (let i = 0; i < preSample; i++) {
    for (let s = 0; s < STEPS_PER_FRAME; s++) sim.step();
    const vy = sim.sampleVy(oceanScene.probeGx, oceanScene.probeGy);
    traceView.push(vy);
    manifoldView.push(vy);
  }
  manifoldView._updateRegimeIndicator();
  oceanScene.primeStreamlines(26);
  traceView.render();
  manifoldView.render();
}

// Preset click handlers
for (const btn of presetButtons) {
  btn.addEventListener('click', () => {
    applyPreset(btn.dataset.preset);
  });
}

// Live slider handlers
sliderCount.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ gridCount: parseInt(sliderCount.value, 10) }, false);
  syncSliderReadouts();
  oceanScene.markDirty();
});

sliderSpacing.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ rudderSpacing: parseFloat(sliderSpacing.value) }, false);
  syncSliderReadouts();
  oceanScene.markDirty();
});

sliderSize.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ rudderSize: parseFloat(sliderSize.value) }, false);
  syncSliderReadouts();
  oceanScene.markDirty();
});

sliderStiffness.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ stiffness: parseFloat(sliderStiffness.value) }, false);
  syncSliderReadouts();
  oceanScene.markDirty();
});

sliderCurrent.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ current: parseFloat(sliderCurrent.value) }, false);
  syncSliderReadouts();
  oceanScene.markDirty();
});

sliderAngle.addEventListener('input', () => {
  setActivePresetButton(null);
  const deg = parseFloat(sliderAngle.value);
  sim.setParams({ flowAngle: (deg * Math.PI) / 180 }, false);
  syncSliderReadouts();
  oceanScene.markDirty();
});

// Place / Park upstream mossy boulder to bend the stream right in front of the rudders
btnRock.addEventListener('click', () => {
  setActivePresetButton(null);
  if (isRockInStream()) {
    sim.setRockPos(28, 5);
  } else {
    // Drop upstream of the rudder array cleanly inside the viewport so its split wake bends across the rudders
    sim.setRockPos(25, sim.ny * 0.44);
    oceanScene.triggerRippleVisual(25, sim.ny * 0.44);
  }
  oceanScene.syncRockFromSim();
  syncRockButton();
});

// Disturb action: injects a real physical vortex pulse upstream so viewers see basin recovery
btnDisturb.addEventListener('click', () => {
  const gx = sim.nx * 0.24;
  const gy = sim.ny * (0.44 + Math.random() * 0.12);
  sim.injectDisturbance(gx, gy);
  oceanScene.triggerRippleVisual(gx, gy);
});

btnClearTrail.addEventListener('click', () => {
  traceView.clear();
  manifoldView.clear();
  traceView.render();
  manifoldView.render();
});

function togglePause() {
  isPaused = !isPaused;
  playPauseLabel.textContent = isPaused ? 'Play' : 'Pause';
  if (!isPaused) oceanScene.markDirty();
}

btnPlayPause.addEventListener('click', togglePause);

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'BUTTON') {
    e.preventDefault();
    togglePause();
  }
});

// Responsive resize handling
let resizeRaf = null;
window.addEventListener('resize', () => {
  if (resizeRaf) cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    oceanScene.resize();
    oceanScene.markDirty();
    traceView.resize();
    manifoldView.resize();
    traceView.render();
    manifoldView.render();
  });
});

// Start in Periodic mode showcasing serene sunlit self-organization immediately
applyPreset('periodic');

let lastTime = performance.now();

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  let probeVy = sim.sampleVy(oceanScene.probeGx, oceanScene.probeGy);

  if (!isPaused) {
    for (let s = 0; s < STEPS_PER_FRAME; s++) {
      sim.step();
    }
    probeVy = sim.sampleVy(oceanScene.probeGx, oceanScene.probeGy);
    traceView.push(probeVy);
    manifoldView.push(probeVy);
    traceView.render();
    manifoldView.render();
  } else {
    manifoldView.renderPaused();
  }

  oceanScene.render(dt, isPaused, probeVy);
}

requestAnimationFrame(animate);
