import './style.css';
import { WORLDS } from './worlds/worldConfigs.js';
import { TraceView, formatCalendarDate } from './views/traceView.js';
import { ManifoldView } from './views/manifoldView.js';

// DOM references
const appEl = document.getElementById('app');
const sceneContainer = document.getElementById('scene-container');
const worldSubtitle = document.getElementById('world-subtitle');
const interactionHint = document.getElementById('interaction-hint');
const traceLabel = document.getElementById('trace-label');
const traceCalendar = document.getElementById('trace-calendar');
const traceModeToggle = document.getElementById('trace-mode-toggle');
const traceModeBtns = Array.from(document.querySelectorAll('.trace-toggle-btn'));
const traceCanvas = document.getElementById('trace-canvas');
const traceReading = document.getElementById('trace-reading');
const manifoldContainer = document.getElementById('manifold-container');
const regimeIndicator = document.getElementById('regime-indicator');

const worldTabs = Array.from(document.querySelectorAll('.world-tab'));

const paceControl = document.getElementById('pace-control');
const sliderPace = document.getElementById('slider-pace');
const valPace = document.getElementById('val-pace');

const sliderCount = document.getElementById('slider-count');
const sliderSpacing = document.getElementById('slider-spacing');
const sliderSize = document.getElementById('slider-size');
const sliderStiffness = document.getElementById('slider-stiffness');
const sliderCurrent = document.getElementById('slider-current');
const sliderAngle = document.getElementById('slider-angle');

const labelCount = document.getElementById('label-count');
const labelSpacing = document.getElementById('label-spacing');
const labelSize = document.getElementById('label-size');
const labelStiffness = document.getElementById('label-stiffness');
const labelCurrent = document.getElementById('label-current');
const labelAngle = document.getElementById('label-angle');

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

// Shared analytical views (exact same 2D Trace + 3D Phase Manifold across all worlds!)
const traceView = new TraceView(traceCanvas, traceReading, traceCalendar);
const manifoldView = new ManifoldView(manifoldContainer, regimeIndicator);

// Active world state
let activeWorld = null;
let sim = null;
let worldScene = null;
let lastProbeClearX = 62;
let lastProbeClearY = 34;

let isPaused = false;
let activePresetKey = 'periodic';
let cityTraceMode = 'flow'; // Default to bipolar Flow (mirrors Woodland Stream); toggleable to 'popcap'
let stepAccum = 0;
let stepsSinceSample = 0;

function formatPace(p) {
  if (p >= 0.99) return '1.0×';
  if (p <= 0.13) return '⅛×';
  return `${p.toFixed(2)}×`;
}

function getTraceMeta() {
  if (!sim || !worldScene || !activeWorld || !activeWorld.showTimeline) return null;
  const pc =
    typeof sim.samplePopCap === 'function'
      ? sim.samplePopCap(worldScene.probeGx, worldScene.probeGy)
      : { pop: 0, cap: 0 };
  return {
    year: sim.simYear,
    pop: pc.pop,
    cap: pc.cap,
  };
}

function syncTraceModeUI() {
  if (!activeWorld) return;
  const showToggle = Boolean(activeWorld.hasPopCapToggle);
  traceModeToggle.hidden = !showToggle;
  const mode = showToggle ? cityTraceMode : activeWorld.defaultTraceMode || 'flow';
  for (const btn of traceModeBtns) {
    btn.classList.toggle('is-active', btn.dataset.mode === mode);
  }
  traceView.setDisplayOptions({
    showTimeline: Boolean(activeWorld.showTimeline),
    mode,
  });
  if (activeWorld.showTimeline && sim && sim.simYear !== undefined) {
    traceCalendar.textContent = formatCalendarDate(sim.simYear);
  }
}

function syncPaceUI() {
  if (!activeWorld || !sim) return;
  const showPace = Boolean(activeWorld.hasPaceControl);
  paceControl.hidden = !showPace;
  if (showPace) {
    const p = sim.pace !== undefined ? sim.pace : 1.0;
    sliderPace.value = p.toFixed(3);
    valPace.textContent = formatPace(p);
  }
}

function syncBarrierButton() {
  if (!activeWorld || !sim) return;
  const active = activeWorld.isBarrierActive(sim);
  btnRock.classList.toggle('is-active', active);
  btnRock.textContent = active ? activeWorld.barrierParkLabel : activeWorld.barrierPlaceLabel;
}

function applySliderBounds(inputEl, cfg) {
  inputEl.min = String(cfg.min);
  inputEl.max = String(cfg.max);
  inputEl.step = String(cfg.step);
}

function syncSliderReadouts() {
  if (!sim || !activeWorld) return;
  const sc = activeWorld.sliderConfig;
  const n = sim.gridCount;
  const angleDisplay = sc.angle.isDegrees
    ? Math.round((sim.flowAngle * 180) / Math.PI)
    : sim.flowAngle;

  sliderCount.value = String(n);
  sliderSpacing.value = sim.rudderSpacing.toFixed(2);
  sliderSize.value = sim.rudderSize.toFixed(2);
  sliderStiffness.value = sim.stiffness.toFixed(2);
  sliderCurrent.value = sim.current.toFixed(2);
  sliderAngle.value = sc.angle.isDegrees ? String(angleDisplay) : angleDisplay.toFixed(2);

  valCount.textContent = sc.count.format(n);
  valSpacing.textContent = sc.spacing.format(sim.rudderSpacing);
  valSize.textContent = sc.size.format(sim.rudderSize);
  valStiffness.textContent = sc.stiffness.format(sim.stiffness);
  valCurrent.textContent = sc.current.format(sim.current);
  valAngle.textContent = sc.angle.format(angleDisplay);
  // Only mute slot 2 on Woodland Stream (Rudder Spacing when 1 rudder). Never mute Bridge Width!
  controlSpacing.classList.toggle('is-muted', Boolean(activeWorld.muteSpacingWhenSingle) && n <= 1);
}

function setActivePresetButton(key) {
  activePresetKey = key;
  for (const btn of presetButtons) {
    btn.classList.toggle('is-active', btn.dataset.preset === key);
  }
}

function syncWorldChrome(world) {
  const sc = world.sliderConfig;
  appEl.dataset.world = world.id;
  sceneContainer.setAttribute('aria-label', world.ariaScene);
  worldSubtitle.textContent = world.subtitle;
  interactionHint.textContent = world.hint;
  interactionHint.classList.remove('is-faded');
  traceLabel.textContent = world.traceLabel;

  labelCount.textContent = sc.count.label;
  labelSpacing.textContent = sc.spacing.label;
  labelSize.textContent = sc.size.label;
  labelStiffness.textContent = sc.stiffness.label;
  labelCurrent.textContent = sc.current.label;
  labelAngle.textContent = sc.angle.label;

  applySliderBounds(sliderCount, sc.count);
  applySliderBounds(sliderSpacing, sc.spacing);
  applySliderBounds(sliderSize, sc.size);
  applySliderBounds(sliderStiffness, sc.stiffness);
  applySliderBounds(sliderCurrent, sc.current);
  applySliderBounds(sliderAngle, sc.angle);

  btnRock.title = world.barrierTitle;
  btnDisturb.textContent = world.disturbLabel;
  btnDisturb.title = world.disturbTitle;
  btnClearTrail.textContent = world.resetLabel;
  btnClearTrail.title = world.resetTitle;

  for (const btn of presetButtons) {
    const presetKey = btn.dataset.preset;
    const presetCfg = world.presets[presetKey];
    if (presetCfg) {
      btn.textContent = presetCfg.label;
    }
  }

  for (const tab of worldTabs) {
    const isCurrent = tab.dataset.world === world.id;
    tab.classList.toggle('is-active', isCurrent);
    tab.setAttribute('aria-pressed', String(isCurrent));
  }

  syncTraceModeUI();
  syncPaceUI();
}

function applyPreset(key) {
  if (!activeWorld || !sim || !worldScene) return;
  const preset = activeWorld.presets[key];
  if (!preset) return;

  setActivePresetButton(key);
  stepAccum = 0;
  stepsSinceSample = 0;

  activeWorld.parkBarrier(sim);
  worldScene.syncRockFromSim();
  syncBarrierButton();

  sim.setParams(
    {
      gridCount: preset.gridCount,
      rudderSpacing: preset.rudderSpacing ?? 1.0,
      rudderSize: preset.rudderSize,
      stiffness: preset.stiffness,
      current: preset.current,
      flowAngle: preset.flowAngle ?? 0.0,
    },
    true
  );

  // Position sensor at the preset's clearest measurement spot (freely draggable by user)
  const pgx = sim.nx * (preset.probeXFrac ?? 0.52);
  const pgy = sim.ny * (preset.probeYFrac ?? 0.50);
  worldScene.setProbeGridPos(pgx, pgy);
  lastProbeClearX = pgx;
  lastProbeClearY = pgy;

  syncSliderReadouts();
  syncPaceUI();
  traceView.clear();
  manifoldView.clear();

  if (preset.seedSwirl) {
    sim.injectDisturbance(sim.nx * 0.36, sim.ny * 0.50);
  }

  const stepsPerFrame = activeWorld.stepsPerFrame ?? 5;
  const warmup = preset.warmupSteps ?? 0;
  for (let i = 0; i < warmup; i++) {
    sim.step();
  }
  const preSample = preset.preSampleFrames ?? 0;
  for (let i = 0; i < preSample; i++) {
    for (let s = 0; s < stepsPerFrame; s++) sim.step();
    const vy = sim.sampleVy(worldScene.probeGx, worldScene.probeGy);
    traceView.push(vy, getTraceMeta());
    manifoldView.push(vy);
  }
  if (preSample === 0 && activeWorld.showTimeline) {
    const vy = sim.sampleVy(worldScene.probeGx, worldScene.probeGy);
    traceView.push(vy, getTraceMeta());
    manifoldView.push(vy);
  }
  manifoldView._updateRegimeIndicator();
  worldScene.primeStreamlines(26);
  traceView.render();
  manifoldView.render();
}

function switchWorld(worldId) {
  const nextWorld = WORLDS[worldId];
  if (!nextWorld) return;
  if (activeWorld && activeWorld.id === worldId) return;

  const targetPreset =
    activePresetKey && nextWorld.presets[activePresetKey]
      ? activePresetKey
      : nextWorld.defaultPreset;

  if (worldScene && typeof worldScene.dispose === 'function') {
    worldScene.dispose();
  }

  activeWorld = nextWorld;
  sim = nextWorld.createSim();
  stepAccum = 0;
  stepsSinceSample = 0;
  lastProbeClearX = sim.nx * 0.50;
  lastProbeClearY = sim.ny * 0.50;

  worldScene = nextWorld.createScene(sceneContainer, sim, {
    onProbeMove(gx, gy) {
      if (Math.hypot(gx - lastProbeClearX, gy - lastProbeClearY) > 4.0) {
        traceView.clear();
        manifoldView.clear();
        lastProbeClearX = gx;
        lastProbeClearY = gy;
      }
    },
    onRockMove() {
      setActivePresetButton(null);
      syncBarrierButton();
    },
    onFirstInteract() {
      interactionHint.classList.add('is-faded');
    },
  });

  syncWorldChrome(nextWorld);
  applyPreset(targetPreset);
  worldScene.markDirty();
}

// World switcher click handlers
for (const tab of worldTabs) {
  tab.addEventListener('click', () => {
    switchWorld(tab.dataset.world);
  });
}

// Graph display mode toggle (Flow <-> Pop / Cap) for Living City
for (const btn of traceModeBtns) {
  btn.addEventListener('click', () => {
    const nextMode = btn.dataset.mode;
    if (!nextMode) return;
    cityTraceMode = nextMode;
    syncTraceModeUI();
    if (sim && worldScene && activeWorld && activeWorld.showTimeline) {
      const pc = sim.samplePopCap ? sim.samplePopCap(worldScene.probeGx, worldScene.probeGy) : null;
      if (nextMode === 'popcap' && pc) {
        const occPct = pc.cap > 0.05 ? Math.round((pc.pop / pc.cap) * 100) : 100;
        traceReading.textContent = `${Math.min(199, occPct)}% occ`;
      } else {
        const disp = sim.sampleVy(worldScene.probeGx, worldScene.probeGy) * 45.0;
        const clean = Math.abs(disp) < 0.005 ? 0 : disp;
        const sign = clean > 0 ? '+' : clean < 0 ? '−' : ' ';
        traceReading.textContent = `${sign}${Math.abs(clean).toFixed(2)}`;
      }
    }
    traceView.render();
  });
}

// Pace slider handler (Living City: 1.0x = ~45s for 1820->1950, 0.125x = 8x slower)
sliderPace.addEventListener('input', () => {
  if (!sim || !activeWorld || !activeWorld.hasPaceControl) return;
  const p = Math.max(0.125, Math.min(1.0, parseFloat(sliderPace.value)));
  sim.pace = p;
  valPace.textContent = formatPace(p);
  if (worldScene) worldScene.markDirty();
});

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
  worldScene.syncRockFromSim();
  worldScene.markDirty();
});

sliderSpacing.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ rudderSpacing: parseFloat(sliderSpacing.value) }, false);
  syncSliderReadouts();
  worldScene.syncRockFromSim();
  worldScene.markDirty();
});

sliderSize.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ rudderSize: parseFloat(sliderSize.value) }, false);
  syncSliderReadouts();
  worldScene.syncRockFromSim();
  worldScene.markDirty();
});

sliderStiffness.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ stiffness: parseFloat(sliderStiffness.value) }, false);
  syncSliderReadouts();
  worldScene.markDirty();
});

sliderCurrent.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ current: parseFloat(sliderCurrent.value) }, false);
  syncSliderReadouts();
  worldScene.markDirty();
});

sliderAngle.addEventListener('input', () => {
  setActivePresetButton(null);
  const raw = parseFloat(sliderAngle.value);
  const val = activeWorld.sliderConfig.angle.isDegrees ? (raw * Math.PI) / 180 : raw;
  sim.setParams({ flowAngle: val }, false);
  syncSliderReadouts();
  worldScene.markDirty();
});

// Place / Park Rock (Stream) or Close / Open Bridge (Living City)
btnRock.addEventListener('click', () => {
  setActivePresetButton(null);
  activeWorld.toggleBarrier(sim, worldScene);
  worldScene.syncRockFromSim();
  syncBarrierButton();
});

// Disturb (Stream) or Trade Shock (Living City)
btnDisturb.addEventListener('click', () => {
  activeWorld.triggerShock(sim, worldScene);
});

// Reset Trail (Stream) or Reset Island back to Year 1820 green island + tiny outpost (Living City)
btnClearTrail.addEventListener('click', () => {
  stepAccum = 0;
  stepsSinceSample = 0;
  if (activeWorld && activeWorld.resetClearsWorld) {
    sim.reset(true);
    worldScene.primeStreamlines();
    syncBarrierButton();
  }
  traceView.clear();
  manifoldView.clear();
  if (activeWorld && activeWorld.showTimeline) {
    const vy = sim.sampleVy(worldScene.probeGx, worldScene.probeGy);
    traceView.push(vy, getTraceMeta());
    manifoldView.push(vy);
  }
  traceView.render();
  manifoldView.render();
});

function togglePause() {
  isPaused = !isPaused;
  playPauseLabel.textContent = isPaused ? 'Play' : 'Pause';
  if (!isPaused && worldScene) worldScene.markDirty();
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
    if (worldScene) {
      worldScene.resize();
      worldScene.markDirty();
    }
    traceView.resize();
    manifoldView.resize();
    traceView.render();
    manifoldView.render();
  });
});

// Support optional ?world=city query param while defaulting to Woodland Stream
const initialWorld = new URLSearchParams(window.location.search).get('world') === 'city' ? 'city' : 'stream';
switchWorld(initialWorld);

let lastTime = performance.now();

function animate(now) {
  requestAnimationFrame(animate);
  const rawDt = Math.max(0, (now - lastTime) / 1000);
  const dt = Math.min(0.05, rawDt);
  const simDt = Math.min(0.14, rawDt);
  lastTime = now;

  if (!sim || !worldScene || !activeWorld) return;

  let probeVy = sim.sampleVy(worldScene.probeGx, worldScene.probeGy);

  if (!isPaused) {
    if (activeWorld.baseStepsPerSecond) {
      // Pace-driven fractional step accumulator (true 45s 1820->1950 at 1.0x, smooth 8x slower at 0.125x!)
      const pace = sim.pace !== undefined ? sim.pace : 1.0;
      stepAccum += simDt * activeWorld.baseStepsPerSecond * pace;
      const steps = Math.min(34, Math.floor(stepAccum));
      stepAccum -= steps;

      const stride = activeWorld.sampleStrideSteps || 8;
      let sampled = false;
      for (let s = 0; s < steps; s++) {
        sim.step();
        stepsSinceSample++;
        if (stepsSinceSample >= stride) {
          stepsSinceSample = 0;
          probeVy = sim.sampleVy(worldScene.probeGx, worldScene.probeGy);
          traceView.push(probeVy, getTraceMeta());
          manifoldView.push(probeVy);
          sampled = true;
        }
      }

      if (steps > 0 && activeWorld.showTimeline && sim.simYear !== undefined) {
        traceCalendar.textContent = formatCalendarDate(sim.simYear);
      }

      if (sampled) {
        traceView.render();
        manifoldView.render();
      } else {
        // Keep subtle manifold auto-orbit smooth on slow-motion frames between samples
        manifoldView.render();
      }
    } else {
      // Woodland Stream — untouched v1 cadence
      const steps = activeWorld.stepsPerFrame ?? 5;
      for (let s = 0; s < steps; s++) {
        sim.step();
      }
      probeVy = sim.sampleVy(worldScene.probeGx, worldScene.probeGy);
      traceView.push(probeVy);
      manifoldView.push(probeVy);
      traceView.render();
      manifoldView.render();
    }
  } else {
    manifoldView.renderPaused();
  }

  worldScene.render(dt, isPaused, probeVy);
}

requestAnimationFrame(animate);
