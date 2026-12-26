// Precision Dark-Field Molecular Dynamics Microscope Loupe
// --------------------------------------------------------
// Renders a physically grounded, textbook-crisp nanoscale view of the exact region
// under the draggable Microscope Probe, tightly synchronized with the Phase Manifold:
//   1. Hexagonal Ice Ih: Exact Bernal-Fowler honeycomb crystal lattice (crimson O + pearl H
//      at 104.5°), crisp directional H->O cyan dashed hydrogen bonds, sub-pixel phonon
//      tremor scaled to T (dead-still crystal matching Fixed Point on the Phase Manifold!).
//   2. Liquid Water / Melting: 30 close-packed H2O molecules with pairwise soft-sphere steric
//      repulsion, live directional H->O H-bonds breaking & reforming, collective convective
//      drift vector locked to the Phase Manifold signal, and Na+/Cl- hydration shells ONLY
//      when Salt > 0%.
//   3. Boiling Water: Densely packed furiously agitating liquid H2O surrounding a shimmering
//      expanding translucent vapor bubble nucleation cavity with escaped gas H2O inside!
//   4. Steam (Headspace): Sparse energetic H2O gas molecules (+ residual N2/O2 proportional
//      to airFrac) with elastic collisions, periodic toroidal wrap (ZERO corner clumping!),
//      curved kinetic speed trails, and 0% H-bonds.
//   5. Air / Humid Air (Headspace): Realistic atmospheric N2 (78%, steel-blue dumbbells) &
//      O2 (21%, crimson dumbbells) gliding with elastic collisions + trace H2O if humid!

const N_LIQUID_MAX = 56;
const N_STEAM_MOLS = 20;
const N_AIR_MOLS = 28; // 22 N2 (78.6%) + 6 O2 (21.4%)
const MAX_IONS = 14;
const FIELD_WRAP_R = 1.56; // Seamless edge-to-edge coverage even when zoomed out to 0.62x!
const ZOOM_MIN = 0.62;
const ZOOM_MAX = 2.25;
const TRAIL_PTS = 7;
const HALF_BOND_ANGLE = ((104.5 * 0.5) * Math.PI) / 180; // Exact 104.5° H-O-H angle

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

// Build exact symmetric Ice Ih basal-plane hexagonal honeycomb lattice centered at (0,0)
// Extended out to r <= 1.72 so zooming out to 0.62x seamlessly reveals wider hexagonal rings!
function buildHoneycombLattice(count) {
  const a = 0.345; // O-O hexagon edge length in normalized disk coords
  const sqrt3 = Math.sqrt(3);
  const raw = [];
  const yOff = -a * 0.5;

  for (let q = -5; q <= 5; q++) {
    for (let p = -5; p <= 5; p++) {
      const ax = (p * sqrt3 + q * sqrt3 * 0.5) * a;
      const ay = q * 1.5 * a + yOff;
      const rA = Math.hypot(ax, ay);
      if (rA <= 1.76) {
        raw.push({ hx: ax, hy: ay, sub: 0, hAng: -Math.PI * 0.5, r: rA });
      }
      const bx = ax;
      const by = ay + a;
      const rB = Math.hypot(bx, by);
      if (rB <= 1.76) {
        raw.push({ hx: bx, hy: by, sub: 1, hAng: -Math.PI * 0.5, r: rB });
      }
    }
  }

  raw.sort((u, v) => u.r - v.r);
  const chosen = raw.slice(0, count);
  return { sites: chosen, edgeLen: a };
}

export class MicroscopeLoupe {
  constructor(parentEl) {
    this.parent = parentEl;
    this.size = 212;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this._rng = mulberry32(7331);
    this._lastMedium = null;

    // Interactive optical controls: spin lock + scroll zoom
    this.spinLocked = false;
    this.zoom = 1.0;
    this._smoothZoom = 1.0;
    this._lastMeta = null;
    this._lastActiveIons = 0;

    // Build SVG optical sightline connecting circular loupe rim to 3D probe
    this.svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svgEl.setAttribute('class', 'loupe-leader-svg');
    this.leaderLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    this.leaderLine.setAttribute('class', 'loupe-leader-line');
    this.leaderDot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    this.leaderDot.setAttribute('class', 'loupe-leader-dot');
    this.leaderDot.setAttribute('r', '3.2');
    this.svgEl.appendChild(this.leaderLine);
    this.svgEl.appendChild(this.leaderDot);
    this.parent.appendChild(this.svgEl);

    this.rootEl = document.createElement('aside');
    this.rootEl.className = 'microscope-loupe';
    this.rootEl.setAttribute('aria-label', 'Live molecular microscope view at probe');
    this.rootEl.innerHTML = `
      <div class="loupe-header">
        <span class="loupe-tag">Microscope</span>
        <span class="loupe-phase" id="loupe-phase-badge">Liquid Water</span>
        <button
          type="button"
          class="loupe-lock-btn"
          id="loupe-lock-btn"
          aria-pressed="false"
          title="Lock microscope frame so molecules do not spin in eddies"
        >
          <svg class="loupe-lock-icon" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
            <rect x="2.2" y="5.4" width="7.6" height="5.2" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.35"/>
            <path class="loupe-lock-shackle" d="M3.8 5.4V3.6a2.2 2.2 0 0 1 3.85-1.45" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
          </svg>
          <span class="loupe-lock-label">Lock</span>
        </button>
      </div>
      <div class="loupe-lens" title="Scroll to zoom microscope · Double-click to reset 1×">
        <canvas class="loupe-canvas"></canvas>
        <div class="loupe-vignette"></div>
      </div>
      <div class="loupe-footer">
        <span class="loupe-temp" id="loupe-temp-readout">24.0°C</span>
        <span class="loupe-bonds" id="loupe-bonds-readout">H-bonds 54%</span>
      </div>
    `;
    this.parent.appendChild(this.rootEl);

    this.lensEl = this.rootEl.querySelector('.loupe-lens');
    this.canvas = this.rootEl.querySelector('.loupe-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.phaseBadgeEl = this.rootEl.querySelector('#loupe-phase-badge');
    this.lockBtnEl = this.rootEl.querySelector('#loupe-lock-btn');
    this.lockLabelEl = this.rootEl.querySelector('.loupe-lock-label');
    this.lockShackleEl = this.rootEl.querySelector('.loupe-lock-shackle');
    this.tempEl = this.rootEl.querySelector('#loupe-temp-readout');
    this.bondsEl = this.rootEl.querySelector('#loupe-bonds-readout');

    this.canvas.width = Math.floor(this.size * this.dpr);
    this.canvas.height = Math.floor(this.size * this.dpr);

    this._initInteractions();
    this._initParticles();
  }

  _initInteractions() {
    this._onLockClick = (e) => {
      e.stopPropagation();
      this.spinLocked = !this.spinLocked;
      this.lockBtnEl.classList.toggle('is-locked', this.spinLocked);
      this.lockBtnEl.setAttribute('aria-pressed', String(this.spinLocked));
      this.lockLabelEl.textContent = this.spinLocked ? 'Locked' : 'Lock';
      if (this.lockShackleEl) {
        this.lockShackleEl.setAttribute(
          'd',
          this.spinLocked
            ? 'M3.8 5.4V3.8a2.2 2.2 0 0 1 4.4 0v1.6'
            : 'M3.8 5.4V3.6a2.2 2.2 0 0 1 3.85-1.45',
        );
      }
      if (this._lastMeta) {
        this._render(this._lastMeta, this._lastActiveIons);
      }
    };

    this._onLensWheel = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const delta = clamp(e.deltaY, -120, 120);
      const factor = Math.exp(-delta * 0.0022);
      this.zoom = clamp(this.zoom * factor, ZOOM_MIN, ZOOM_MAX);
      // Respond immediately even while paused!
      this._smoothZoom += (this.zoom - this._smoothZoom) * 0.45;
      if (Math.abs(this.zoom - this._smoothZoom) < 0.004) this._smoothZoom = this.zoom;
      if (this._lastMeta) {
        this._render(this._lastMeta, this._lastActiveIons);
      }
    };

    this._onLensDblClick = (e) => {
      e.stopPropagation();
      this.zoom = 1.0;
      this._smoothZoom = 1.0;
      if (this._lastMeta) {
        this._render(this._lastMeta, this._lastActiveIons);
      }
    };

    this._stopPointer = (e) => {
      e.stopPropagation();
    };

    this.lockBtnEl.addEventListener('click', this._onLockClick);
    this.lockBtnEl.addEventListener('pointerdown', this._stopPointer);
    this.lensEl.addEventListener('wheel', this._onLensWheel, { passive: false });
    this.lensEl.addEventListener('dblclick', this._onLensDblClick);
  }

  _initParticles() {
    const { sites, edgeLen } = buildHoneycombLattice(N_LIQUID_MAX);
    this._iceEdgeLen = edgeLen;

    // 1. Condensed-phase H2O molecules (Ice Ih lattice + Liquid + Boiling Water)
    this.waters = sites.map((s, idx) => ({
      hx: s.hx,
      hy: s.hy,
      sub: s.sub,
      hAng: s.hAng,
      x: s.hx,
      y: s.hy,
      vx: (this._rng() - 0.5) * 0.25,
      vy: (this._rng() - 0.5) * 0.25,
      ang: s.hAng,
      angVel: (this._rng() - 0.5) * 1.2,
      vibPhase: idx * 1.618 + this._rng() * Math.PI * 2,
      inBubble: idx < 3, // 3 escaped molecules zip inside the boiling vapor cavity!
    }));

    // 2. Gas-phase Steam H2O molecules spread evenly across full zoom-out disk (r <= FIELD_WRAP_R)
    this.steamMols = [];
    for (let i = 0; i < N_STEAM_MOLS; i++) {
      const a = (i / N_STEAM_MOLS) * Math.PI * 2 + 0.35;
      const rad = Math.sqrt((i + 0.5) / N_STEAM_MOLS) * (FIELD_WRAP_R - 0.08);
      const vAng = this._rng() * Math.PI * 2;
      const spd = 1.05 + this._rng() * 0.75;
      const x = Math.cos(a) * rad;
      const y = Math.sin(a) * rad;
      this.steamMols.push({
        x,
        y,
        vx: Math.cos(vAng) * spd,
        vy: Math.sin(vAng) * spd,
        ang: this._rng() * Math.PI * 2,
        angVel: (this._rng() - 0.5) * 8.0,
        trail: [{ x, y }],
      });
    }

    // 3. Atmospheric Air diatomic molecules (78.6% N2 steel-blue, 21.4% O2 crimson)
    this.airMols = [];
    for (let i = 0; i < N_AIR_MOLS; i++) {
      const a = (i / N_AIR_MOLS) * Math.PI * 2 + 0.22;
      const rad = Math.sqrt((i + 0.5) / N_AIR_MOLS) * (FIELD_WRAP_R - 0.08);
      const vAng = this._rng() * Math.PI * 2;
      const spd = 0.52 + this._rng() * 0.42;
      const x = Math.cos(a) * rad;
      const y = Math.sin(a) * rad;
      this.airMols.push({
        isOxygen: i % 5 === 1, // ~21% O2, ~79% N2!
        x,
        y,
        vx: Math.cos(vAng) * spd,
        vy: Math.sin(vAng) * spd,
        ang: this._rng() * Math.PI * 2,
        angVel: (this._rng() - 0.5) * 4.5,
        trail: [{ x, y }],
      });
    }

    // 4. Dissolved Salt Ions (Na+ / Cl-), strictly hidden when Salt === 0% or in Headspace
    this.ions = [];
    for (let i = 0; i < MAX_IONS; i++) {
      const a = (i / MAX_IONS) * Math.PI * 2 + 0.45;
      const rad = Math.sqrt((i + 0.45) / MAX_IONS) * (FIELD_WRAP_R - 0.18);
      this.ions.push({
        isSodium: i % 2 === 0,
        x: Math.cos(a) * rad,
        y: Math.sin(a) * rad,
        vx: (this._rng() - 0.5) * 0.35,
        vy: (this._rng() - 0.5) * 0.35,
      });
    }

    // 5. Boiling Water Vapor Bubble Nucleation Cavity state
    this.boilBubble = {
      x: 0.0,
      y: 0.08,
      r: 0.30,
      cycle: 0.35,
    };
  }

  updateLeaderLine(probeScreenX, probeScreenY) {
    if (!this.lensEl || !this.svgEl) return;
    const rect = this.lensEl.getBoundingClientRect();
    const parentRect = this.parent.getBoundingClientRect();
    if (rect.width < 10) return;

    const cx = rect.left - parentRect.left + rect.width * 0.5;
    const cy = rect.top - parentRect.top + rect.height * 0.5;
    const dx = probeScreenX - cx;
    const dy = probeScreenY - cy;
    const dist = Math.hypot(dx, dy) + 1e-4;
    const rimR = rect.width * 0.50 + 3;
    const x1 = cx + (dx / dist) * rimR;
    const y1 = cy + (dy / dist) * rimR;

    this.leaderLine.setAttribute('x1', x1.toFixed(1));
    this.leaderLine.setAttribute('y1', y1.toFixed(1));
    this.leaderLine.setAttribute('x2', probeScreenX.toFixed(1));
    this.leaderLine.setAttribute('y2', probeScreenY.toFixed(1));
    this.leaderDot.setAttribute('cx', x1.toFixed(1));
    this.leaderDot.setAttribute('cy', y1.toFixed(1));
  }

  _stepGasEnsemble(list, activeCount, stepDt, targetSpeed, windX, windY, minCollisionD, swirlDTheta = 0) {
    // 1. Pairwise elastic 2D hard-sphere collisions (uniform kinetic spread, zero clumping!)
    for (let i = 0; i < activeCount; i++) {
      const a = list[i];
      for (let j = i + 1; j < activeCount; j++) {
        const b = list[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minCollisionD * minCollisionD && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const nx = dx / d;
          const ny = dy / d;
          const overlap = (minCollisionD - d) * 0.52;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;
          const rvx = a.vx - b.vx;
          const rvy = a.vy - b.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn > 0) {
            a.vx -= vn * nx;
            a.vy -= vn * ny;
            b.vx += vn * nx;
            b.vy += vn * ny;
            a.angVel += (this._rng() - 0.5) * 3.0;
            b.angVel += (this._rng() - 0.5) * 3.0;
          }
        }
      }
    }

    const hasSwirl = Math.abs(swirlDTheta) > 1e-5;
    const cosS = hasSwirl ? Math.cos(swirlDTheta) : 1.0;
    const sinS = hasSwirl ? Math.sin(swirlDTheta) : 0.0;

    // 2. Thermostat speed regulation + Cauchy-Stokes eddy swirl + periodic circular wrap-around
    for (let i = 0; i < activeCount; i++) {
      const m = list[i];
      const sp = Math.hypot(m.vx, m.vy) + 1e-4;
      const desiredSp = targetSpeed * (0.72 + ((i * 29) % 7) * 0.095);
      const scaleRate = 1.0 + (desiredSp / sp - 1.0) * Math.min(1.0, stepDt * 3.2);
      m.vx = m.vx * scaleRate + (this._rng() - 0.5) * targetSpeed * 0.9 * stepDt;
      m.vy = m.vy * scaleRate + (this._rng() - 0.5) * targetSpeed * 0.9 * stepDt;

      // Exact area-preserving rigid vortex rotation in canvas space (+dTheta = clockwise!)
      if (hasSwirl) {
        const rx = m.x * cosS - m.y * sinS;
        const ry = m.x * sinS + m.y * cosS;
        m.x = rx;
        m.y = ry;
        const rvx = m.vx * cosS - m.vy * sinS;
        const rvy = m.vx * sinS + m.vy * cosS;
        m.vx = rvx;
        m.vy = rvy;
        m.ang += swirlDTheta;
      }

      m.x += (m.vx + windX) * stepDt;
      m.y += (m.vy + windY) * stepDt;
      m.ang += m.angVel * stepDt;
      m.angVel *= 1.0 - stepDt * 0.4;

      const r = Math.hypot(m.x, m.y);
      if (r > FIELD_WRAP_R + 0.06) {
        const nx = m.x / r;
        const ny = m.y / r;
        const tang = (this._rng() - 0.5) * 0.24;
        m.x = (-nx + -ny * tang) * FIELD_WRAP_R;
        m.y = (-ny + nx * tang) * FIELD_WRAP_R;
        const rNew = Math.hypot(m.x, m.y);
        if (rNew > FIELD_WRAP_R + 0.01) {
          m.x *= FIELD_WRAP_R / rNew;
          m.y *= FIELD_WRAP_R / rNew;
        }
        m.trail.length = 0;
        m.trail.push({ x: m.x, y: m.y });
      } else {
        m.trail.push({ x: m.x, y: m.y });
        if (m.trail.length > TRAIL_PTS) m.trail.shift();
      }
    }
  }

  update(dt, meta, isPaused) {
    if (!meta) return;

    const {
      medium = 'liquid',
      inHeadspace = false,
      temp,
      solidFrac,
      liquidFrac,
      steamFrac = 0,
      airFrac = 0,
      boilIntensity = 0,
      phaseLabel,
      hBondFrac,
      saltFrac,
      localVx,
      localVy,
      localCurl = 0,
      manifoldEnergy = 0,
    } = meta;

    const activeIons =
      inHeadspace || saltFrac <= 0.002
        ? 0
        : Math.max(1, Math.min(MAX_IONS, Math.round(saltFrac * MAX_IONS)));

    this._lastMeta = meta;
    this._lastActiveIons = activeIons;

    // Smooth optical zoom interpolation even on slow frames
    this._smoothZoom += (this.zoom - this._smoothZoom) * 0.24;
    if (Math.abs(this.zoom - this._smoothZoom) < 0.002) this._smoothZoom = this.zoom;

    // Reset trails cleanly when probe jumps across the waterline into a new medium
    if (this._lastMedium !== medium) {
      if (medium === 'ice') {
        for (let i = 0; i < N_LIQUID_MAX; i++) {
          const m = this.waters[i];
          if (solidFrac > 0.92) {
            m.x = m.hx;
            m.y = m.hy;
            m.ang = m.hAng;
            m.vx = 0;
            m.vy = 0;
            m.angVel = 0;
          }
        }
      }
      for (const s of this.steamMols) s.trail.length = 0;
      for (const a of this.airMols) a.trail.length = 0;
      this._lastMedium = medium;
    }

    // Update clean telemetry captions on microscope bezel
    if (this.phaseBadgeEl) {
      const displayMap = {
        ice: 'Hexagonal Ice',
        melting: 'Melting Lattice',
        liquid: 'Liquid Water',
        boiling: 'Boiling Water',
        steam: 'Steam Vapor',
        humid_air: 'Humid Air',
        air: 'Dry Air',
      };
      this.phaseBadgeEl.textContent = displayMap[medium] || phaseLabel;
      this.phaseBadgeEl.dataset.phase = medium;
    }
    if (this.tempEl) {
      const sign = temp < -0.05 ? '−' : '';
      this.tempEl.textContent = `${sign}${Math.abs(temp).toFixed(1)}°C`;
    }
    if (this.bondsEl) {
      if (medium === 'air') {
        this.bondsEl.textContent = 'N₂ 78% · O₂ 21%';
      } else if (medium === 'humid_air') {
        this.bondsEl.textContent = `Air · H₂O ${Math.max(4, Math.round(steamFrac * 100))}%`;
      } else if (medium === 'steam') {
        this.bondsEl.textContent =
          airFrac > 0.12
            ? `H₂O ${Math.round(steamFrac * 100)}% · Air`
            : 'H₂O Gas · 0% bonds';
      } else if (medium === 'boiling') {
        this.bondsEl.textContent =
          activeIons > 0
            ? `Nucleating · ${Math.round(hBondFrac * 100)}%`
            : `Nucleating · H-bonds ${Math.round(hBondFrac * 100)}%`;
      } else {
        this.bondsEl.textContent =
          activeIons > 0
            ? `H-bonds ${Math.round(hBondFrac * 100)}% · NaCl`
            : `H-bonds ${Math.round(hBondFrac * 100)}%`;
      }
    }

    if (!isPaused) {
      const stepDt = Math.min(0.036, dt || 0.016);
      const energyGain = clamp(manifoldEnergy, 0.0, 1.4);
      // Graftieaux Γ1 eddy spin rate: strictly 0 when user clicks "Lock" OR in straight laminar flow!
      const effectiveCurl = this.spinLocked ? 0.0 : localCurl;
      const swirlOmega = clamp(effectiveCurl * 7.6, -5.0, 5.0);
      const swirlDTheta = -swirlOmega * stepDt;

      if (inHeadspace) {
        // HEADSPACE GAS DYNAMICS: Dry Air (N2/O2), Humid Air, or Energetic Steam!
        const nAirActive = clamp(Math.round(airFrac * N_AIR_MOLS), medium === 'steam' ? 2 : 8, N_AIR_MOLS);
        const nSteamActive =
          medium === 'steam'
            ? clamp(Math.round(10 + steamFrac * (N_STEAM_MOLS - 10)), 10, N_STEAM_MOLS)
            : medium === 'humid_air'
              ? clamp(Math.round(steamFrac * 24), 2, 6)
              : 0;

        const tempFactor = Math.sqrt(clamp((temp + 273.15) / 293.15, 0.72, 1.55));
        const airSpeed = (0.34 + energyGain * 0.72) * tempFactor;
        const steamSpeed = (1.15 + energyGain * 1.15) * tempFactor;

        const windX = clamp(localVx * 0.75, -0.85, 0.85);
        const windY = clamp(-localVy * 0.75, -0.85, 0.85);

        if (nAirActive > 0) {
          this._stepGasEnsemble(this.airMols, nAirActive, stepDt, airSpeed, windX * 0.65, windY * 0.65, 0.25, swirlDTheta * 0.55);
        }
        if (nSteamActive > 0) {
          this._stepGasEnsemble(this.steamMols, nSteamActive, stepDt, steamSpeed, windX, windY, 0.27, swirlDTheta * 0.75);
        }
      } else {
        // CONDENSED PHASE DYNAMICS: Hexagonal Ice Ih -> Melting -> Liquid -> Boiling Water!
        const isPureIce = medium === 'ice' && solidFrac > 0.92;
        const isBoiling = medium === 'boiling';
        const thermalNorm = clamp((temp + 25.0) / 130.0, 0.0, 1.15);
        const liqSwirlDTheta = isPureIce ? 0.0 : swirlDTheta * liquidFrac;
        const hasLiqSwirl = Math.abs(liqSwirlDTheta) > 1e-5;
        const cosS = hasLiqSwirl ? Math.cos(liqSwirlDTheta) : 1.0;
        const sinS = hasLiqSwirl ? Math.sin(liqSwirlDTheta) : 0.0;

        // Step dissolved Na+ / Cl- salt ions when Salt > 0%
        const ionBound = FIELD_WRAP_R - 0.14;
        for (let k = 0; k < activeIons; k++) {
          const ion = this.ions[k];
          const mob = isPureIce ? 0.04 : 0.45 + energyGain * 0.45;
          ion.vx += ((this._rng() - 0.5) * 1.4 * thermalNorm + localVx * 0.85 - ion.vx * 2.0) * stepDt * mob * 3.5;
          ion.vy += ((this._rng() - 0.5) * 1.4 * thermalNorm - localVy * 0.85 - ion.vy * 2.0) * stepDt * mob * 3.5;
          if (hasLiqSwirl) {
            const rx = ion.x * cosS - ion.y * sinS;
            const ry = ion.x * sinS + ion.y * cosS;
            ion.x = rx;
            ion.y = ry;
          }
          ion.x += ion.vx * stepDt;
          ion.y += ion.vy * stepDt;
          const r = Math.hypot(ion.x, ion.y);
          if (r > ionBound) {
            ion.x *= ionBound / r;
            ion.y *= ionBound / r;
            ion.vx *= -0.7;
            ion.vy *= -0.7;
          }
        }

        // Advance Boiling Water vapor bubble nucleation cycle!
        if (isBoiling) {
          const bb = this.boilBubble;
          bb.cycle += stepDt * (0.42 + boilIntensity * 0.45);
          if (bb.cycle > 1.0) {
            bb.cycle -= 1.0;
            bb.x = (this._rng() - 0.5) * 0.26;
          }
          const grow = Math.sin(bb.cycle * Math.PI);
          bb.r = 0.14 + Math.pow(grow, 0.62) * (0.24 + boilIntensity * 0.12);
          bb.y = 0.20 - bb.cycle * 0.42;
        }

        // Step condensed H2O molecules across extended zoom-out field
        const bb = this.boilBubble;
        for (let i = 0; i < N_LIQUID_MAX; i++) {
          const m = this.waters[i];

          if (isBoiling && m.inBubble) {
            const sp = 1.65 + boilIntensity * 0.95;
            m.vx += (this._rng() - 0.5) * 9.0 * stepDt;
            m.vy += (this._rng() - 0.5) * 9.0 * stepDt;
            const curS = Math.hypot(m.vx, m.vy) + 1e-4;
            m.vx = (m.vx / curS) * sp;
            m.vy = (m.vy / curS) * sp;
            m.x += m.vx * stepDt;
            m.y += m.vy * stepDt;
            m.ang += (this._rng() - 0.5) * 14.0 * stepDt;
            const dxB = m.x - bb.x;
            const dyB = m.y - bb.y;
            const dB = Math.hypot(dxB, dyB) + 1e-4;
            const maxIn = Math.max(0.04, bb.r - 0.09);
            if (dB > maxIn) {
              const nx = dxB / dB;
              const ny = dyB / dB;
              m.x = bb.x + nx * maxIn;
              m.y = bb.y + ny * maxIn;
              const dot = m.vx * nx + m.vy * ny;
              if (dot > 0) {
                m.vx -= 2 * dot * nx;
                m.vy -= 2 * dot * ny;
              }
            }
            continue;
          }

          m.vibPhase += stepDt * (8.0 + thermalNorm * 18.0);

          if (solidFrac > 0.12) {
            let wedgeX = 0;
            let wedgeY = 0;
            for (let k = 0; k < activeIons; k++) {
              const ion = this.ions[k];
              const dx = m.x - ion.x;
              const dy = m.y - ion.y;
              const d = Math.hypot(dx, dy) + 0.01;
              if (d < 0.34) {
                const push = (0.34 - d) * 0.55;
                wedgeX += (dx / d) * push;
                wedgeY += (dy / d) * push;
              }
            }

            const warmNearMelt = clamp((temp + 24.0) / 26.0, 0.0, 1.0);
            const vibAmp = isPureIce
              ? 0.002 + warmNearMelt * 0.007 + energyGain * 0.012
              : (0.012 + warmNearMelt * 0.025) * (1.0 - solidFrac * 0.45);
            const kSpring = 24.0 * solidFrac;
            const targetX = m.hx + wedgeX + Math.sin(m.vibPhase) * vibAmp;
            const targetY = m.hy + wedgeY + Math.cos(m.vibPhase * 1.19) * vibAmp;

            m.vx += ((targetX - m.x) * kSpring - m.vx * 8.0) * stepDt;
            m.vy += ((targetY - m.y) * kSpring - m.vy * 8.0) * stepDt;

            let dAng = m.hAng - m.ang;
            while (dAng > Math.PI) dAng -= Math.PI * 2;
            while (dAng < -Math.PI) dAng += Math.PI * 2;
            m.angVel += (dAng * kSpring * 1.15 - m.angVel * 8.0) * stepDt;
          }

          if (liquidFrac > 0.08) {
            const boilKick = isBoiling ? 2.4 + boilIntensity * 3.8 : 0.0;
            const inEddy = clamp(Math.abs(effectiveCurl) * 2.5, 0.0, 1.0);
            const jitter = 0.45 + thermalNorm * 1.05 + energyGain * 1.45 + boilKick;
            const flowGain = isBoiling ? 1.35 : 2.35;
            const drag = isBoiling ? 1.85 : 2.50;

            m.vx += ((this._rng() - 0.5) * jitter + localVx * flowGain - m.vx * drag) * stepDt * liquidFrac;
            m.vy += ((this._rng() - 0.5) * jitter - localVy * flowGain - m.vy * drag) * stepDt * liquidFrac;
            const rotJitter = 1.1 + inEddy * 2.4 + boilKick * 2.8;
            m.angVel += ((this._rng() - 0.5) * rotJitter - m.angVel * 2.6) * stepDt * liquidFrac;

            for (let j = i + 1; j < N_LIQUID_MAX; j++) {
              const o = this.waters[j];
              if (isBoiling && o.inBubble) continue;
              const dx = m.x - o.x;
              const dy = m.y - o.y;
              const d2 = dx * dx + dy * dy;
              const minD = 0.265;
              if (d2 < minD * minD && d2 > 1e-5) {
                const d = Math.sqrt(d2);
                const push = ((minD - d) / d) * 4.2 * liquidFrac * stepDt;
                m.vx += dx * push;
                m.vy += dy * push;
                o.vx -= dx * push;
                o.vy -= dy * push;
              }
            }

            if (isBoiling) {
              const dxB = m.x - bb.x;
              const dyB = m.y - bb.y;
              const dB = Math.hypot(dxB, dyB) + 1e-4;
              const minOut = bb.r + 0.10;
              if (dB < minOut) {
                const nx = dxB / dB;
                const ny = dyB / dB;
                const push = (minOut - dB) * 14.0 * stepDt;
                m.x = bb.x + nx * minOut;
                m.y = bb.y + ny * minOut;
                m.vx += nx * push;
                m.vy += ny * push;
              }
            }

            if (activeIons > 0) {
              for (let k = 0; k < activeIons; k++) {
                const ion = this.ions[k];
                const dx = ion.x - m.x;
                const dy = ion.y - m.y;
                const d = Math.hypot(dx, dy);
                if (d > 0.14 && d < 0.42) {
                  const idealAng = ion.isSodium ? Math.atan2(-dy, -dx) : Math.atan2(dy, dx);
                  let dA = idealAng - m.ang;
                  while (dA > Math.PI) dA -= Math.PI * 2;
                  while (dA < -Math.PI) dA += Math.PI * 2;
                  m.angVel += dA * 5.2 * stepDt;
                }
              }
            }
          }

          const maxSp = isPureIce ? 0.18 : isBoiling ? 2.2 : 0.85 + energyGain * 0.95;
          const sp = Math.hypot(m.vx, m.vy);
          if (sp > maxSp) {
            m.vx = (m.vx / sp) * maxSp;
            m.vy = (m.vy / sp) * maxSp;
          }

          if (hasLiqSwirl) {
            const rx = m.x * cosS - m.y * sinS;
            const ry = m.x * sinS + m.y * cosS;
            m.x = rx;
            m.y = ry;
            const rvx = m.vx * cosS - m.vy * sinS;
            const rvy = m.vx * sinS + m.vy * cosS;
            m.vx = rvx;
            m.vy = rvy;
            m.ang += liqSwirlDTheta;
          }

          m.x += m.vx * stepDt;
          m.y += m.vy * stepDt;
          m.ang += m.angVel * stepDt;

          // Extended periodic toroidal circular wrap covering full 0.62x zoom-out aperture
          if (!isPureIce) {
            const r = Math.hypot(m.x, m.y);
            if (r > FIELD_WRAP_R) {
              m.x = -m.x * ((FIELD_WRAP_R - 0.05) / r);
              m.y = -m.y * ((FIELD_WRAP_R - 0.05) / r);
            }
          }
        }
      }
    }

    this._render(meta, activeIons);
  }

  _drawShadedSphere(ctx, x, y, r, hiCol, midCol, loCol) {
    const grad = ctx.createRadialGradient(x - r * 0.34, y - r * 0.34, r * 0.08, x, y, r);
    grad.addColorStop(0.0, hiCol);
    grad.addColorStop(0.55, midCol);
    grad.addColorStop(1.0, loCol);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Exact CPK-proportioned H2O molecule (crimson Oxygen + two pearl-white Hydrogens at 104.5°)
  _drawWaterMolecule(ctx, ox, oy, ang, scale = 1.0, isLatticeB = false) {
    const oRad = 6.2 * scale;
    const hRad = 3.6 * scale;
    const bondLen = 9.0 * scale;

    let h1x, h1y, h2x, h2y;
    if (isLatticeB) {
      // Ice Ih Sublattice B: 1 in-plane H pointing straight down (-90°) + 1 foreshortened c-axis H!
      h1x = ox + Math.cos(-Math.PI * 0.5) * bondLen;
      h1y = oy + Math.sin(-Math.PI * 0.5) * bondLen;
      h2x = ox + Math.cos(Math.PI * 0.22) * (bondLen * 0.42);
      h2y = oy + Math.sin(Math.PI * 0.22) * (bondLen * 0.42);
    } else {
      h1x = ox + Math.cos(ang - HALF_BOND_ANGLE) * bondLen;
      h1y = oy + Math.sin(ang - HALF_BOND_ANGLE) * bondLen;
      h2x = ox + Math.cos(ang + HALF_BOND_ANGLE) * bondLen;
      h2y = oy + Math.sin(ang + HALF_BOND_ANGLE) * bondLen;
    }

    // Crisp covalent O-H necks
    ctx.strokeStyle = 'rgba(218, 232, 242, 0.85)';
    ctx.lineWidth = 2.0 * scale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(h1x, h1y);
    if (!isLatticeB) {
      ctx.moveTo(ox, oy);
      ctx.lineTo(h2x, h2y);
    }
    ctx.stroke();

    // Draw in-plane Hydrogen(s) behind Oxygen
    this._drawShadedSphere(ctx, h1x, h1y, hRad, '#ffffff', '#e2ebf2', '#8fa3b3');
    if (!isLatticeB) {
      this._drawShadedSphere(ctx, h2x, h2y, hRad, '#ffffff', '#e2ebf2', '#8fa3b3');
    }

    // Central glossy crimson Oxygen
    this._drawShadedSphere(ctx, ox, oy, oRad, '#ff9c90', '#d63e34', '#721610');

    // Out-of-plane c-axis Hydrogen sits gently in front of Oxygen for authentic 3D Ice Ih depth!
    if (isLatticeB) {
      this._drawShadedSphere(ctx, h2x, h2y, hRad * 1.06, '#ffffff', '#eef5fa', '#9eb4c4');
    }
  }

  // Crisp diatomic Air molecule: N2 (steel-blue dumbbell) or O2 (crimson dumbbell)
  _drawDiatomicMolecule(ctx, cx, cy, ang, isOxygen, trail, toPxX, toPxY, scale = 1.0) {
    if (trail && trail.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let t = 1; t < trail.length; t++) {
        const f = t / trail.length;
        ctx.strokeStyle = isOxygen
          ? `rgba(255, 160, 148, ${(f * 0.24).toFixed(3)})`
          : `rgba(148, 202, 246, ${(f * 0.24).toFixed(3)})`;
        ctx.lineWidth = (1.1 + f * 1.1) * scale;
        ctx.beginPath();
        ctx.moveTo(toPxX(trail[t - 1].x), toPxY(trail[t - 1].y));
        ctx.lineTo(toPxX(trail[t].x), toPxY(trail[t].y));
        ctx.stroke();
      }
      ctx.restore();
    }

    const halfSep = (isOxygen ? 5.6 : 5.3) * scale;
    const rad = (isOxygen ? 5.0 : 5.2) * scale;
    const dx = Math.cos(ang) * halfSep;
    const dy = Math.sin(ang) * halfSep;
    const x1 = cx - dx;
    const y1 = cy - dy;
    const x2 = cx + dx;
    const y2 = cy + dy;

    ctx.strokeStyle = isOxygen ? 'rgba(248, 186, 178, 0.80)' : 'rgba(176, 214, 246, 0.80)';
    ctx.lineWidth = 2.8 * scale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    if (isOxygen) {
      this._drawShadedSphere(ctx, x1, y1, rad, '#ffa298', '#d63e36', '#721410');
      this._drawShadedSphere(ctx, x2, y2, rad, '#ffa298', '#d63e36', '#721410');
    } else {
      this._drawShadedSphere(ctx, x1, y1, rad, '#b8dcff', '#4b86c6', '#1c3e68');
      this._drawShadedSphere(ctx, x2, y2, rad, '#b8dcff', '#4b86c6', '#1c3e68');
    }
  }

  _drawOpticalReticle(ctx, cx, cy, radius) {
    ctx.save();
    ctx.strokeStyle = 'rgba(182, 218, 240, 0.13)';
    ctx.lineWidth = 0.9;

    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.56, 0, Math.PI * 2);
    ctx.moveTo(cx - radius * 0.94, cy);
    ctx.lineTo(cx + radius * 0.94, cy);
    ctx.moveTo(cx, cy - radius * 0.94);
    ctx.lineTo(cx, cy + radius * 0.94);
    ctx.stroke();

    ctx.beginPath();
    for (let k = -4; k <= 4; k++) {
      if (k === 0) continue;
      const off = k * (radius * 0.19);
      const tick = k % 2 === 0 ? 4.2 : 2.5;
      ctx.moveTo(cx + off, cy - tick);
      ctx.lineTo(cx + off, cy + tick);
      ctx.moveTo(cx - tick, cy + off);
      ctx.lineTo(cx + tick, cy + off);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Drawn on top of molecules so scale bar & zoom badge stay razor-legible even at 0.62× zoom-out
  _drawOpticalHud(ctx, cx, cy, radius, zoom = 1.0) {
    ctx.save();

    // Physically true optical nanometer scale bar adapting cleanly to zoom (2 nm / 1 nm / 0.5 nm)
    let nmVal = 1.0;
    let nmLabel = '1 nm';
    if (zoom >= 1.55) {
      nmVal = 0.5;
      nmLabel = '0.5 nm';
    } else if (zoom <= 0.78) {
      nmVal = 2.0;
      nmLabel = '2 nm';
    }
    const barW = 28 * nmVal * zoom;
    const barY = cy + radius * 0.80;

    // Subtle dark pill behind scale bar + label
    const pillW = Math.max(barW + 14, 42);
    const pillH = 21;
    const pillX = cx - pillW * 0.5;
    const pillY = barY - 15.5;
    ctx.fillStyle = 'rgba(6, 16, 26, 0.72)';
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, 6);
    ctx.fill();

    ctx.strokeStyle = 'rgba(216, 240, 252, 0.78)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(cx - barW * 0.5, barY);
    ctx.lineTo(cx + barW * 0.5, barY);
    ctx.moveTo(cx - barW * 0.5, barY - 2.6);
    ctx.lineTo(cx - barW * 0.5, barY + 2.6);
    ctx.moveTo(cx + barW * 0.5, barY - 2.6);
    ctx.lineTo(cx + barW * 0.5, barY + 2.6);
    ctx.stroke();

    ctx.fillStyle = 'rgba(226, 244, 254, 0.90)';
    ctx.font = '500 8.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(nmLabel, cx, barY - 3.2);

    // Subtle zoom readout pill along top inside edge when zoomed away from 1.0x
    if (Math.abs(zoom - 1.0) > 0.035) {
      const zLabel = `${zoom.toFixed(1)}×`;
      const zPillW = 32;
      const zPillH = 14;
      const zY = cy - radius * 0.86;
      ctx.fillStyle = 'rgba(6, 16, 26, 0.72)';
      ctx.beginPath();
      ctx.roundRect(cx - zPillW * 0.5, zY - 1.5, zPillW, zPillH, 7);
      ctx.fill();

      ctx.fillStyle = 'rgba(212, 238, 252, 0.92)';
      ctx.textBaseline = 'top';
      ctx.fillText(zLabel, cx, zY + 1.2);
    }
    ctx.restore();
  }

  _render(meta, activeIons) {
    const { ctx, size, dpr, waters, steamMols, airMols, ions } = this;
    const {
      medium = 'liquid',
      inHeadspace = false,
      solidFrac,
      steamFrac = 0,
      airFrac = 0,
      boilIntensity = 0,
      hBondFrac,
    } = meta;

    const zoom = this._smoothZoom;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size, size);

    const cx = size * 0.5;
    const cy = size * 0.5;
    const radius = size * 0.48;
    const pxScale = radius * 0.90 * zoom;
    const toPxX = (nx) => cx + nx * pxScale;
    const toPxY = (ny) => cy + ny * pxScale;

    // 1. Deep optical dark-field backdrop subtly keyed to physical medium
    const bgGrad = ctx.createRadialGradient(cx, cy * 0.86, 8, cx, cy, radius * 1.08);
    if (medium === 'ice') {
      bgGrad.addColorStop(0, '#142c42');
      bgGrad.addColorStop(1, '#081522');
    } else if (medium === 'air' || medium === 'humid_air') {
      bgGrad.addColorStop(0, '#172536');
      bgGrad.addColorStop(1, '#0a121d');
    } else if (medium === 'steam') {
      bgGrad.addColorStop(0, '#2c222a');
      bgGrad.addColorStop(1, '#121018');
    } else if (medium === 'boiling') {
      bgGrad.addColorStop(0, '#1c2b3a');
      bgGrad.addColorStop(1, '#0a1420');
    } else {
      bgGrad.addColorStop(0, '#122c3c');
      bgGrad.addColorStop(1, '#081824');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, size, size);

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();

    this._drawOpticalReticle(ctx, cx, cy, radius);

    if (inHeadspace) {
      const nAirActive = clamp(Math.round(airFrac * N_AIR_MOLS), medium === 'steam' ? 2 : 8, N_AIR_MOLS);
      const nSteamActive =
        medium === 'steam'
          ? clamp(Math.round(10 + steamFrac * (N_STEAM_MOLS - 10)), 10, N_STEAM_MOLS)
          : medium === 'humid_air'
            ? clamp(Math.round(steamFrac * 24), 2, 6)
            : 0;

      for (let i = 0; i < nAirActive; i++) {
        const a = airMols[i];
        this._drawDiatomicMolecule(ctx, toPxX(a.x), toPxY(a.y), a.ang, a.isOxygen, a.trail, toPxX, toPxY, zoom);
      }

      for (let i = 0; i < nSteamActive; i++) {
        const s = steamMols[i];
        if (s.trail.length >= 2) {
          ctx.save();
          ctx.lineCap = 'round';
          for (let t = 1; t < s.trail.length; t++) {
            const f = t / s.trail.length;
            ctx.strokeStyle = `rgba(220, 238, 250, ${(f * 0.34).toFixed(3)})`;
            ctx.lineWidth = (1.2 + f * 1.4) * zoom;
            ctx.beginPath();
            ctx.moveTo(toPxX(s.trail[t - 1].x), toPxY(s.trail[t - 1].y));
            ctx.lineTo(toPxX(s.trail[t].x), toPxY(s.trail[t].y));
            ctx.stroke();
          }
          ctx.restore();
        }
        this._drawWaterMolecule(ctx, toPxX(s.x), toPxY(s.y), s.ang, zoom, false);
      }
    } else {
      const isIceLattice = medium === 'ice' && solidFrac > 0.78;
      const isBoiling = medium === 'boiling';
      const bb = this.boilBubble;
      const molBaseScale = isBoiling ? 0.92 : 0.96;

      // 1. Directional H->O Cyan Dashed Hydrogen Bonds (zoom-invariant normalized geometry!)
      if (hBondFrac > 0.05) {
        const bondLenNorm = (9.0 * molBaseScale) / (radius * 0.90);
        const maxHODist = isIceLattice ? 0.34 : 0.31;
        ctx.save();
        ctx.setLineDash([2.4 * zoom, 2.8 * zoom]);
        ctx.lineCap = 'round';
        ctx.lineWidth = (isIceLattice ? 1.7 : 1.45) * Math.max(0.75, Math.min(1.6, zoom));

        for (let i = 0; i < N_LIQUID_MAX; i++) {
          const mi = waters[i];
          if (isBoiling && mi.inBubble) continue;

          const donorArms =
            isIceLattice && mi.sub === 1
              ? [[-Math.PI * 0.5]]
              : [[mi.ang - HALF_BOND_ANGLE], [mi.ang + HALF_BOND_ANGLE]];

          for (let hIdx = 0; hIdx < donorArms.length; hIdx++) {
            const hAng = donorArms[hIdx][0];
            const ux = Math.cos(hAng);
            const uy = Math.sin(hAng);
            const hx = mi.x + ux * bondLenNorm;
            const hy = mi.y + uy * bondLenNorm;

            let bestJ = -1;
            let bestScore = 0;
            for (let j = 0; j < N_LIQUID_MAX; j++) {
              if (j === i) continue;
              const mj = waters[j];
              if (isBoiling && mj.inBubble) continue;
              const dx = mj.x - hx;
              const dy = mj.y - hy;
              const d = Math.hypot(dx, dy);
              if (d < 0.04 || d > maxHODist) continue;
              const align = (dx * ux + dy * uy) / d;
              const minAlign = isIceLattice ? 0.80 : 0.42;
              if (align < minAlign) continue;
              const score = (1.0 - d / maxHODist) * align;
              if (score > bestScore) {
                bestScore = score;
                bestJ = j;
              }
            }

            if (bestJ >= 0) {
              const mj = waters[bestJ];
              const strength = clamp(bestScore * (isIceLattice ? 2.1 : 2.8) * hBondFrac, 0.0, 1.0);
              if (strength < 0.07) continue;

              const px1 = toPxX(hx);
              const py1 = toPxY(hy);
              const px2 = toPxX(mj.x);
              const py2 = toPxY(mj.y);
              const ddx = px2 - px1;
              const ddy = py2 - py1;
              const dd = Math.hypot(ddx, ddy) + 1e-4;
              const trimStart = 3.8 * molBaseScale * zoom;
              const trimEnd = 6.4 * molBaseScale * zoom;
              if (dd <= trimStart + trimEnd + 1.0) continue;
              const sx = px1 + (ddx / dd) * trimStart;
              const sy = py1 + (ddy / dd) * trimStart;
              const ex = px2 - (ddx / dd) * trimEnd;
              const ey = py2 - (ddy / dd) * trimEnd;

              ctx.strokeStyle = isIceLattice
                ? `rgba(116, 232, 255, ${(0.45 + strength * 0.50).toFixed(2)})`
                : `rgba(112, 224, 250, ${(0.22 + strength * 0.68).toFixed(2)})`;
              ctx.beginPath();
              ctx.moveTo(sx, sy);
              ctx.lineTo(ex, ey);
              ctx.stroke();
            }
          }
        }
        ctx.restore();
      }

      // 2. Boiling Water Luminous Shimmering Vapor Bubble Nucleation Cavity
      if (isBoiling) {
        const bx = toPxX(bb.x);
        const by = toPxY(bb.y);
        const br = bb.r * pxScale;

        const cavGrad = ctx.createRadialGradient(bx - br * 0.28, by - br * 0.28, br * 0.08, bx, by, br);
        cavGrad.addColorStop(0.0, 'rgba(218, 244, 255, 0.34)');
        cavGrad.addColorStop(0.62, 'rgba(130, 198, 228, 0.16)');
        cavGrad.addColorStop(0.90, 'rgba(210, 242, 255, 0.42)');
        cavGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.62)');
        ctx.fillStyle = cavGrad;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = `rgba(218, 246, 255, ${(0.55 + boilIntensity * 0.30).toFixed(2)})`;
        ctx.lineWidth = 1.6 * Math.max(0.8, Math.min(1.5, zoom));
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
        ctx.lineWidth = 2.0 * Math.max(0.8, Math.min(1.5, zoom));
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(bx, by, br * 0.82, Math.PI * 1.12, Math.PI * 1.46);
        ctx.stroke();
      }

      // 3. Dissolved Na+ / Cl- Ions (ONLY when Salt > 0%!)
      if (activeIons > 0) {
        const fontPx = Math.max(7, Math.round(9 * zoom));
        ctx.font = `600 ${fontPx}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let k = 0; k < activeIons; k++) {
          const ion = ions[k];
          const px = toPxX(ion.x);
          const py = toPxY(ion.y);
          const r = (ion.isSodium ? 7.4 : 8.6) * zoom;

          const halo = ctx.createRadialGradient(px, py, r * 0.4, px, py, r * 2.4);
          if (ion.isSodium) {
            halo.addColorStop(0, 'rgba(244, 168, 66, 0.34)');
            halo.addColorStop(1, 'rgba(244, 168, 66, 0)');
          } else {
            halo.addColorStop(0, 'rgba(72, 206, 148, 0.32)');
            halo.addColorStop(1, 'rgba(72, 206, 148, 0)');
          }
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(px, py, r * 2.4, 0, Math.PI * 2);
          ctx.fill();

          if (ion.isSodium) {
            this._drawShadedSphere(ctx, px, py, r, '#ffe0a3', '#e59430', '#8c4b10');
            ctx.fillStyle = '#3b1d04';
            ctx.fillText('+', px, py + 0.5);
          } else {
            this._drawShadedSphere(ctx, px, py, r, '#b4f8d4', '#38b47c', '#155c3c');
            ctx.fillStyle = '#072a1a';
            ctx.fillText('−', px, py + 0.5);
          }
        }
      }

      // 4. Draw condensed H2O molecules at exact optical zoom scale
      const molScale = molBaseScale * zoom;
      for (let i = 0; i < N_LIQUID_MAX; i++) {
        const m = waters[i];
        const useB = isIceLattice && m.sub === 1;
        this._drawWaterMolecule(ctx, toPxX(m.x), toPxY(m.y), m.ang, molScale, useB);
      }
    }

    this._drawOpticalHud(ctx, cx, cy, radius, zoom);

    ctx.restore(); // End circular lens clip

    // Subtle convex optical lens glass sheen
    const spec = ctx.createLinearGradient(0, 0, size * 0.65, size * 0.65);
    spec.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    spec.addColorStop(0.28, 'rgba(255, 255, 255, 0.03)');
    spec.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = spec;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  dispose() {
    if (this.lockBtnEl && this._onLockClick) {
      this.lockBtnEl.removeEventListener('click', this._onLockClick);
      this.lockBtnEl.removeEventListener('pointerdown', this._stopPointer);
    }
    if (this.lensEl && this._onLensWheel) {
      this.lensEl.removeEventListener('wheel', this._onLensWheel);
      this.lensEl.removeEventListener('dblclick', this._onLensDblClick);
    }
    if (this.rootEl && this.rootEl.parentNode) this.rootEl.parentNode.removeChild(this.rootEl);
    if (this.svgEl && this.svgEl.parentNode) this.svgEl.parentNode.removeChild(this.svgEl);
  }
}
