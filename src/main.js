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
const traceBtnPrimary = document.getElementById('trace-btn-primary');
const traceBtnSecondary = document.getElementById('trace-btn-secondary');
const traceModeBtns = [traceBtnPrimary, traceBtnSecondary];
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
const btnLamp = document.getElementById('btn-lamp');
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
const worldTraceModes = {
  stream: 'flow',
  city: 'flow',
  pendulum: 'flow',
  phase: 'flow',
  traffic: 'speed',
  social: 'consensus',
};
let stepAccum = 0;
let stepsSinceSample = 0;

function formatPace(p) {
  if (p >= 0.99) return '1.0×';
  if (p <= 0.13) return '⅛×';
  return `${p.toFixed(2)}×`;
}

function getTraceMeta() {
  if (!sim || !worldScene || !activeWorld) return null;
  if (activeWorld.showTimeline && typeof sim.samplePopCap === 'function') {
    const pc = sim.samplePopCap(worldScene.probeGx, worldScene.probeGy);
    return {
      year: sim.simYear,
      pop: pc.pop,
      cap: pc.cap,
    };
  }
  if (typeof sim.sampleEnergyMeta === 'function') {
    return sim.sampleEnergyMeta();
  }
  if (typeof sim.samplePhaseMeta === 'function') {
    return sim.samplePhaseMeta(worldScene.probeGx, worldScene.probeGy);
  }
  if (typeof sim.sampleTrafficMeta === 'function') {
    return sim.sampleTrafficMeta(worldScene.probeGx, worldScene.probeGy);
  }
  if (typeof sim.sampleSocialMeta === 'function') {
    return sim.sampleSocialMeta();
  }
  if (typeof sim.sampleOrderMeta === 'function') {
    return sim.sampleOrderMeta();
  }
  return null;
}

function syncManifoldLandscape() {
  if (sim && typeof sim.getManifoldLandscape === 'function') {
    manifoldView.setLandscapeMode(sim.getManifoldLandscape());
  } else {
    manifoldView.setLandscapeMode(null);
  }
}

function sampleTraceSignal(gx, gy) {
  if (!sim) return 0;
  return typeof sim.sampleTraceVy === 'function' ? sim.sampleTraceVy(gx, gy) : sim.sampleVy(gx, gy);
}

function syncTraceReadingNow() {
  if (!sim || !worldScene || !activeWorld) return;
  const mode = worldTraceModes[activeWorld.id] || activeWorld.defaultTraceMode || 'flow';
  const meta = getTraceMeta();
  if (mode === 'popcap' && meta && meta.pop !== undefined && meta.cap !== undefined) {
    const occPct = meta.cap > 0.14 ? Math.round((meta.pop / meta.cap) * 100) : 100;
    traceReading.textContent = `${Math.min(140, Math.max(0, occPct))}% occ`;
  } else if (mode === 'energy' && meta && meta.energy !== undefined) {
    const e = Math.abs(meta.energy) < 0.005 ? 0 : meta.energy;
    const sign = e > 0 ? '+' : e < 0 ? '−' : ' ';
    traceReading.textContent = `E ${sign}${Math.abs(e).toFixed(2)}`;
  } else if (mode === 'phase' && meta && meta.temp !== undefined) {
    const t = meta.temp;
    const sign = t < -0.05 ? '−' : '';
    traceReading.textContent = `${sign}${Math.abs(t).toFixed(0)}°C · ${meta.phaseLabel || 'Liquid'}`;
  } else if (mode === 'speed' && meta && meta.speedMph !== undefined) {
    const mph = Math.round(meta.speedMph);
    traceReading.textContent = meta.stateLabel === 'Jam' ? `${mph} mph · Jam` : `${mph} mph`;
  } else if (mode === 'consensus' && meta && meta.suitPct !== undefined) {
    const sp = meta.suitPct;
    traceReading.textContent = sp >= 50 ? `${sp}% Suit` : `${100 - sp}% Casual`;
  } else if (mode === 'comfort' && meta && meta.comfortPct !== undefined) {
    traceReading.textContent = `${meta.comfortPct}% Happy`;
  } else if (mode === 'order' && meta && meta.order !== undefined) {
    traceReading.textContent = `Φ ${Math.max(0, Math.min(1, meta.order)).toFixed(2)}`;
  } else if (meta && meta.angleDeg !== undefined) {
    const deg = meta.angleDeg;
    const sign = deg > 0 ? '+' : deg < 0 ? '−' : ' ';
    traceReading.textContent = `${sign}${Math.abs(deg)}°`;
  } else {
    const disp = sampleTraceSignal(worldScene.probeGx, worldScene.probeGy) * 45.0;
    const clean = Math.abs(disp) < 0.005 ? 0 : disp;
    const sign = clean > 0 ? '+' : clean < 0 ? '−' : ' ';
    traceReading.textContent = `${sign}${Math.abs(clean).toFixed(2)}`;
  }
}

function syncTraceModeUI() {
  if (!activeWorld) return;
  const toggleCfg = activeWorld.traceToggle;
  const showToggle = Boolean(toggleCfg);
  traceModeToggle.hidden = !showToggle;
  if (showToggle) {
    traceBtnPrimary.textContent = toggleCfg.primary.label;
    traceBtnPrimary.dataset.mode = toggleCfg.primary.mode;
    traceBtnSecondary.textContent = toggleCfg.secondary.label;
    traceBtnSecondary.dataset.mode = toggleCfg.secondary.mode;
  }
  const mode = showToggle
    ? worldTraceModes[activeWorld.id] || activeWorld.defaultTraceMode || 'flow'
    : activeWorld.defaultTraceMode || 'flow';
  for (const btn of traceModeBtns) {
    btn.classList.toggle('is-active', btn.dataset.mode === mode);
  }
  traceView.setDisplayOptions({
    showTimeline: Boolean(activeWorld.showTimeline),
    mode,
    verticalAxis: activeWorld.id === 'phase',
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

function syncSecondaryToggle() {
  if (!btnLamp || !activeWorld || !sim) return;
  const cfg = activeWorld.secondaryToggle;
  btnLamp.hidden = !cfg;
  if (!cfg) return;
  const isOn = cfg.isOn(sim);
  btnLamp.classList.toggle('is-active', isOn);
  btnLamp.textContent = isOn ? cfg.onLabel : cfg.offLabel;
  btnLamp.title = cfg.title;
}

function syncBarrierButton() {
  if (!activeWorld || !sim) return;
  const active = activeWorld.isBarrierActive(sim);
  btnRock.classList.toggle('is-active', active);
  btnRock.textContent = active ? activeWorld.barrierParkLabel : activeWorld.barrierPlaceLabel;
  syncSecondaryToggle();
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

  sliderCount.value = sc.count.isFloat ? n.toFixed(2) : String(Math.round(n));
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
  // Only mute slot 2 on Woodland Stream (Rudder Spacing when 1 rudder)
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

  sim.setParams(
    {
      ...preset,
      rudderSpacing: preset.rudderSpacing ?? 1.0,
      flowAngle: preset.flowAngle ?? 0.0,
    },
    true
  );

  worldScene.syncRockFromSim();
  syncBarrierButton();

  // Position sensor at the preset's clearest measurement spot (freely draggable by user)
  const pgx = sim.nx * (preset.probeXFrac ?? 0.52);
  const pgy = sim.ny * (preset.probeYFrac ?? 0.50);
  worldScene.setProbeGridPos(pgx, pgy);
  lastProbeClearX = pgx;
  lastProbeClearY = pgy;

  syncSliderReadouts();
  syncPaceUI();
  syncManifoldLandscape();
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
  syncManifoldLandscape();
  const preSample = preset.preSampleFrames ?? 0;
  for (let i = 0; i < preSample; i++) {
    for (let s = 0; s < stepsPerFrame; s++) sim.step();
    syncManifoldLandscape();
    const vy = sim.sampleVy(worldScene.probeGx, worldScene.probeGy);
    const traceVal = sampleTraceSignal(worldScene.probeGx, worldScene.probeGy);
    traceView.push(traceVal, getTraceMeta());
    manifoldView.push(vy);
  }
  if (preSample === 0 && (activeWorld.showTimeline || activeWorld.traceToggle)) {
    const vy = sim.sampleVy(worldScene.probeGx, worldScene.probeGy);
    const traceVal = sampleTraceSignal(worldScene.probeGx, worldScene.probeGy);
    traceView.push(traceVal, getTraceMeta());
    manifoldView.push(vy);
  }
  manifoldView._updateRegimeIndicator();
  worldScene.primeStreamlines(26);
  syncBarrierButton();
  traceView.render();
  manifoldView.render();
}

function switchWorld(worldId, useWorldDefaultPreset = false) {
  const nextWorld = WORLDS[worldId];
  if (!nextWorld) return;
  if (activeWorld && activeWorld.id === worldId) return;

  const targetPreset =
    useWorldDefaultPreset || !activePresetKey || !nextWorld.presets[activePresetKey]
      ? nextWorld.defaultPreset
      : activePresetKey;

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
      const clearDist = activeWorld.id === 'phase' ? 1.4 : activeWorld.id === 'traffic' ? 2.4 : 4.0;
      if (Math.hypot(gx - lastProbeClearX, gy - lastProbeClearY) > clearDist) {
        if (sim && '_probeTraceVySmooth' in sim) sim._probeTraceVySmooth = undefined;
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
    switchWorld(
      tab.dataset.world,
      tab.dataset.world === 'pendulum' ||
        tab.dataset.world === 'phase' ||
        tab.dataset.world === 'traffic' ||
        tab.dataset.world === 'social'
    );
  });
}

// Graph display mode toggle (Flow <-> Pop / Cap on City; Angle <-> Energy on Pendulum; Flow <-> Temp on Phase; Speed <-> Dev on 405; Consensus <-> Comfort on Social)
for (const btn of traceModeBtns) {
  btn.addEventListener('click', () => {
    if (!activeWorld) return;
    const nextMode = btn.dataset.mode;
    if (!nextMode) return;
    worldTraceModes[activeWorld.id] = nextMode;
    syncTraceModeUI();
    syncTraceReadingNow();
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
  const val = activeWorld.sliderConfig.count.isFloat
    ? parseFloat(sliderCount.value)
    : parseInt(sliderCount.value, 10);
  const extra =
    activeWorld.id === 'phase' && val > 0 && !sim.lampOn ? { gridCount: val, lampOn: true } : { gridCount: val };
  sim.setParams(extra, false);
  syncSliderReadouts();
  syncBarrierButton();
  syncManifoldLandscape();
  worldScene.syncRockFromSim();
  worldScene.markDirty();
});

sliderSpacing.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ rudderSpacing: parseFloat(sliderSpacing.value) }, false);
  syncSliderReadouts();
  syncManifoldLandscape();
  worldScene.syncRockFromSim();
  worldScene.markDirty();
});

sliderSize.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ rudderSize: parseFloat(sliderSize.value) }, false);
  syncSliderReadouts();
  syncManifoldLandscape();
  worldScene.syncRockFromSim();
  worldScene.markDirty();
});

sliderStiffness.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ stiffness: parseFloat(sliderStiffness.value) }, false);
  syncSliderReadouts();
  syncManifoldLandscape();
  worldScene.syncRockFromSim();
  worldScene.markDirty();
});

sliderCurrent.addEventListener('input', () => {
  setActivePresetButton(null);
  sim.setParams({ current: parseFloat(sliderCurrent.value) }, false);
  syncSliderReadouts();
  syncManifoldLandscape();
  worldScene.markDirty();
});

sliderAngle.addEventListener('input', () => {
  setActivePresetButton(null);
  const raw = parseFloat(sliderAngle.value);
  const val = activeWorld.sliderConfig.angle.isDegrees ? (raw * Math.PI) / 180 : raw;
  sim.setParams({ flowAngle: val }, false);
  syncSliderReadouts();
  syncManifoldLandscape();
  worldScene.syncRockFromSim();
  worldScene.markDirty();
});

// Optional secondary instrument toggle (Heat Lamp on Phase, Sun Glare on 405, Show Graph on Social)
if (btnLamp) {
  btnLamp.addEventListener('click', () => {
    if (!activeWorld || !activeWorld.secondaryToggle || !sim) return;
    setActivePresetButton(null);
    activeWorld.secondaryToggle.toggle(sim, worldScene);
    // If turning Heat Lamp on while slider sat at 0%, bump to a helpful 60% warmth immediately!
    if (activeWorld.id === 'phase' && sim.lampOn && sim.gridCount <= 1) {
      sim.setParams({ gridCount: 60 }, false);
    }
    syncSliderReadouts();
    syncBarrierButton();
    worldScene.syncRockFromSim();
  });
}

// Primary toggle / wave action button
btnRock.addEventListener('click', () => {
  setActivePresetButton(null);
  activeWorld.toggleBarrier(sim, worldScene);
  syncSliderReadouts();
  syncManifoldLandscape();
  worldScene.syncRockFromSim();
  syncBarrierButton();
});

// Disturb / Tap Brakes / Join Late action button
btnDisturb.addEventListener('click', () => {
  activeWorld.triggerShock(sim, worldScene);
  syncSliderReadouts();
  syncManifoldLandscape();
});

// Reset Trail / Reset World button
btnClearTrail.addEventListener('click', () => {
  stepAccum = 0;
  stepsSinceSample = 0;
  if (activeWorld && activeWorld.resetClearsWorld) {
    if (typeof activeWorld.onResetWorld === 'function') {
      activeWorld.onResetWorld(sim);
    } else {
      sim.reset(true);
    }
    worldScene.primeStreamlines();
    syncSliderReadouts();
    syncManifoldLandscape();
    syncBarrierButton();
  }
  traceView.clear();
  manifoldView.clear();
  if (activeWorld && (activeWorld.showTimeline || activeWorld.traceToggle)) {
    const vy = sim.sampleVy(worldScene.probeGx, worldScene.probeGy);
    const traceVal = sampleTraceSignal(worldScene.probeGx, worldScene.probeGy);
    traceView.push(traceVal, getTraceMeta());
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

// Support optional ?world=city or ?world=pendulum query params while defaulting to Woodland Stream
const worldParam = new URLSearchParams(window.location.search).get('world');
const initialWorld = WORLDS[worldParam] ? worldParam : 'stream';
switchWorld(initialWorld, true);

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
    if (sim.isDraggingBob) {
      // Keep readout & manifold responsive while user repositions the brass pendulum head directly
      syncTraceReadingNow();
      manifoldView.render();
    } else if (activeWorld.baseStepsPerSecond) {
      // Pace-driven fractional step accumulator (Living City)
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
          const traceVal = sampleTraceSignal(worldScene.probeGx, worldScene.probeGy);
          traceView.push(traceVal, getTraceMeta());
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
        manifoldView.render();
      }
    } else {
      // Woodland Stream, Pendulum, Phase Change, 405 Freeway & Social Norms cadence
      const steps = activeWorld.stepsPerFrame ?? 5;
      for (let s = 0; s < steps; s++) {
        sim.step();
      }
      syncManifoldLandscape();
      probeVy = sim.sampleVy(worldScene.probeGx, worldScene.probeGy);
      const traceVal = sampleTraceSignal(worldScene.probeGx, worldScene.probeGy);
      traceView.push(traceVal, getTraceMeta());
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
