// Circular Optical Brass-Rimmed Molecular Microscope Loupe
// --------------------------------------------------------
// Renders a live real-time molecular inset of the exact region under the draggable
// Microscope Probe inside the glass thermal chamber:
//   - 24 bent H2O molecules (crimson Oxygen + two pearl Hydrogens at exact 104.5 deg!)
//   - Hexagonal ice crystal lattice with glowing cyan dashed H-bonds when Solid Ice
//   - Dynamic breaking/reforming H-bonds + tumbling convective drift when Liquid Water
//   - Expanded high-speed ballistic vapor molecules with broken H-bonds when Steam
//   - Dissolved Na+ (amber '+') and Cl- (emerald '-') ions forming hydration shells
//     whenever Salt (NaCl) > 0% — and strictly ZERO ions when Salt === 0%!
//   - Subtle optical SVG sightline connecting the loupe rim cleanly to the 3D probe!

const N_WATER = 24;
const MAX_IONS = 8;
const HALF_BOND_ANGLE = ((104.5 * 0.5) * Math.PI) / 180; // Exact 104.5° H-O-H bond angle!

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

export class MicroscopeLoupe {
  constructor(parentEl) {
    this.parent = parentEl;
    this.size = 204;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this._rng = mulberry32(7331);

    // Build DOM overlay (circular brass-trimmed microscope loupe + crisp optical sightline SVG)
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
        <span class="loupe-phase" id="loupe-phase-badge">Liquid</span>
      </div>
      <div class="loupe-lens">
        <canvas class="loupe-canvas"></canvas>
        <div class="loupe-vignette"></div>
      </div>
      <div class="loupe-footer">
        <span class="loupe-temp" id="loupe-temp-readout">24.0°C</span>
        <span class="loupe-bonds" id="loupe-bonds-readout">H-bonds 50%</span>
      </div>
    `;
    this.parent.appendChild(this.rootEl);

    this.canvas = this.rootEl.querySelector('.loupe-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.phaseBadgeEl = this.rootEl.querySelector('#loupe-phase-badge');
    this.tempEl = this.rootEl.querySelector('#loupe-temp-readout');
    this.bondsEl = this.rootEl.querySelector('#loupe-bonds-readout');

    this.canvas.width = Math.floor(this.size * this.dpr);
    this.canvas.height = Math.floor(this.size * this.dpr);

    this._initMolecules();
  }

  _initMolecules() {
    // True hexagonal Ice Ih honeycomb ring coordinates centered in normalized [-1, 1] disk
    // Two concentric hexagonal lattice rings + center ring = 24 crystal sites!
    const sites = [];
    const rStep = 0.255;
    const hexRows = [
      [-1.5, -1.732], [-0.5, -1.732], [0.5, -1.732], [1.5, -1.732],
      [-2.0, -0.866], [-1.0, -0.866], [0.0, -0.866], [1.0, -0.866], [2.0, -0.866],
      [-2.5,  0.000], [-1.5,  0.000], [-0.5, 0.000], [0.5,  0.000], [1.5,  0.000], [2.5, 0.000],
      [-2.0,  0.866], [-1.0,  0.866], [0.0,  0.866], [1.0,  0.866], [2.0,  0.866],
      [-1.5,  1.732], [-0.5,  1.732], [0.5,  1.732], [1.5,  1.732],
    ];
    for (let i = 0; i < N_WATER; i++) {
      const [hx, hy] = hexRows[i];
      sites.push({
        hx: hx * rStep * 1.48,
        hy: hy * rStep * 1.56,
        hAng: ((i % 3) * (Math.PI * 2)) / 3 + Math.PI / 6,
      });
    }

    this.molecules = sites.map((s, idx) => ({
      hx: s.hx,
      hy: s.hy,
      hAng: s.hAng,
      x: s.hx,
      y: s.hy,
      z: (this._rng() - 0.5) * 0.5,
      vx: (this._rng() - 0.5) * 0.4,
      vy: (this._rng() - 0.5) * 0.4,
      ang: s.hAng,
      angVel: (this._rng() - 0.5) * 1.2,
      vibPhase: idx * 1.37 + this._rng() * Math.PI * 2,
      // Only a subset remain inside lens field of view during expanded Steam vapor phase!
      vaporKeep: idx % 3 === 0,
    }));

    // Up to 8 dissolved Na+ / Cl- salt ions (0 shown when Salt === 0%)
    this.ions = [];
    for (let i = 0; i < MAX_IONS; i++) {
      const a = (i / MAX_IONS) * Math.PI * 2 + 0.4;
      const rad = 0.28 + (i % 3) * 0.22;
      this.ions.push({
        isSodium: i % 2 === 0, // true = Na+ (amber), false = Cl- (emerald)
        x: Math.cos(a) * rad,
        y: Math.sin(a) * rad,
        vx: (this._rng() - 0.5) * 0.45,
        vy: (this._rng() - 0.5) * 0.45,
      });
    }
  }

  updateLeaderLine(probeScreenX, probeScreenY) {
    if (!this.rootEl || !this.svgEl) return;
    const rect = this.rootEl.getBoundingClientRect();
    const parentRect = this.parent.getBoundingClientRect();
    if (rect.width < 10) return;

    // Anchor on the upper-right rim of the circular brass lens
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

  update(dt, meta, isPaused) {
    if (!meta) return;

    const {
      temp,
      solidFrac,
      liquidFrac,
      vaporFrac,
      phaseLabel,
      hBondFrac,
      saltFrac,
      localVx,
      localVy,
    } = meta;

    const activeIons = saltFrac <= 0.002 ? 0 : Math.max(1, Math.min(MAX_IONS, Math.round(saltFrac * MAX_IONS)));

    // Update compact telemetry captions on loupe bezel
    if (this.phaseBadgeEl) {
      const displayPhase =
        phaseLabel === 'Ice'
          ? 'Hexagonal Ice'
          : phaseLabel === 'Melting'
            ? 'Melting Lattice'
            : phaseLabel === 'Steam'
              ? 'Steam Vapor'
              : phaseLabel === 'Boiling'
                ? 'Vaporizing'
                : 'Liquid Water';
      this.phaseBadgeEl.textContent = displayPhase;
      this.phaseBadgeEl.dataset.phase = phaseLabel.toLowerCase();
    }
    if (this.tempEl) {
      const sign = temp < -0.05 ? '−' : '';
      this.tempEl.textContent = `${sign}${Math.abs(temp).toFixed(1)}°C`;
    }
    if (this.bondsEl) {
      this.bondsEl.textContent =
        activeIons > 0
          ? `H-bonds ${Math.round(hBondFrac * 100)}% · NaCl`
          : `H-bonds ${Math.round(hBondFrac * 100)}%`;
    }

    if (!isPaused) {
      const stepDt = Math.min(0.04, dt || 0.016);
      const thermalAgitation = Math.max(0.08, (temp + 28.0) / 140.0);

      // Step dissolved salt ions (Na+ / Cl-) when Salt > 0%
      for (let k = 0; k < activeIons; k++) {
        const ion = this.ions[k];
        const driftScale = solidFrac > 0.7 ? 0.08 : 0.45 + vaporFrac * 0.4;
        ion.vx += ((this._rng() - 0.5) * 1.8 * thermalAgitation + localVx * 0.45 - ion.vx * 1.4) * stepDt * driftScale * 4.0;
        ion.vy += ((this._rng() - 0.5) * 1.8 * thermalAgitation - localVy * 0.45 - ion.vy * 1.4) * stepDt * driftScale * 4.0;
        ion.x += ion.vx * stepDt;
        ion.y += ion.vy * stepDt;
        const r = Math.hypot(ion.x, ion.y);
        if (r > 0.80) {
          ion.x *= 0.80 / r;
          ion.y *= 0.80 / r;
          ion.vx *= -0.7;
          ion.vy *= -0.7;
        }
      }

      // Step 24 H2O molecules seamlessly across Ice -> Liquid -> Steam!
      for (let i = 0; i < N_WATER; i++) {
        const m = this.molecules[i];
        m.vibPhase += stepDt * (10.0 + thermalAgitation * 16.0);

        if (solidFrac > 0.12) {
          // Hexagonal Ice Lattice restoring constraint!
          // Dissolved salt ions physically wedge nearby lattice sites off-register!
          let wedgeX = 0;
          let wedgeY = 0;
          for (let k = 0; k < activeIons; k++) {
            const ion = this.ions[k];
            const dx = m.x - ion.x;
            const dy = m.y - ion.y;
            const d = Math.hypot(dx, dy) + 0.01;
            if (d < 0.34) {
              const push = (0.34 - d) * 0.65;
              wedgeX += (dx / d) * push;
              wedgeY += (dy / d) * push;
            }
          }

          const kSpring = solidFrac * 18.0;
          const vibAmp = (0.016 + thermalAgitation * 0.055) * (1.0 - solidFrac * 0.35);
          const targetX = m.hx + wedgeX + Math.sin(m.vibPhase) * vibAmp;
          const targetY = m.hy + wedgeY + Math.cos(m.vibPhase * 1.13) * vibAmp;
          m.vx += ((targetX - m.x) * kSpring - m.vx * 6.5) * stepDt;
          m.vy += ((targetY - m.y) * kSpring - m.vy * 6.5) * stepDt;

          // Lock dipole orientation onto crystal H-bond axis in solid ice
          let dAng = m.hAng - m.ang;
          while (dAng > Math.PI) dAng -= Math.PI * 2;
          while (dAng < -Math.PI) dAng += Math.PI * 2;
          m.angVel += (dAng * kSpring * 0.9 - m.angVel * 6.5) * stepDt;
        }

        if (liquidFrac > 0.08 || vaporFrac > 0.08) {
          // Liquid tumbling + local convection eddy advection OR high-speed ballistic steam!
          const freeWeight = Math.min(1.0, liquidFrac + vaporFrac);
          const jitter = vaporFrac > 0.4 ? 6.8 : 2.1 + thermalAgitation * 2.4;
          const flowScale = vaporFrac > 0.4 ? 0.95 : 0.72;
          const drag = vaporFrac > 0.4 ? 0.35 : 2.6;

          m.vx += ((this._rng() - 0.5) * jitter + localVx * flowScale - m.vx * drag) * stepDt * freeWeight;
          m.vy += ((this._rng() - 0.5) * jitter - localVy * flowScale - m.vy * drag) * stepDt * freeWeight;
          m.angVel += ((this._rng() - 0.5) * (vaporFrac > 0.4 ? 14.0 : 5.5) - m.angVel * 1.8) * stepDt * freeWeight;

          // Soft steric repulsion in liquid so molecules stay nicely spaced (never clumping!)
          if (liquidFrac > 0.2) {
            for (let j = i + 1; j < N_WATER; j++) {
              const o = this.molecules[j];
              const dx = m.x - o.x;
              const dy = m.y - o.y;
              const d2 = dx * dx + dy * dy;
              const minD = 0.29;
              if (d2 < minD * minD && d2 > 1e-5) {
                const d = Math.sqrt(d2);
                const push = ((minD - d) / d) * 3.2 * liquidFrac * stepDt;
                m.vx += dx * push;
                m.vy += dy * push;
                o.vx -= dx * push;
                o.vy -= dy * push;
              }
            }
          }

          // Hydration shell dipole orientation around dissolved Na+ / Cl- ions!
          if (activeIons > 0 && liquidFrac > 0.2) {
            for (let k = 0; k < activeIons; k++) {
              const ion = this.ions[k];
              const dx = ion.x - m.x;
              const dy = ion.y - m.y;
              const d = Math.hypot(dx, dy);
              if (d > 0.14 && d < 0.42) {
                // Oxygen (neg) turns toward Na+; Hydrogens (pos) turn toward Cl-!
                const idealAng = ion.isSodium ? Math.atan2(-dy, -dx) : Math.atan2(dy, dx);
                let dA = idealAng - m.ang;
                while (dA > Math.PI) dA -= Math.PI * 2;
                while (dA < -Math.PI) dA += Math.PI * 2;
                m.angVel += dA * 5.0 * stepDt;
              }
            }
          }
        }

        // Clamp speed & integrate
        const maxSp = vaporFrac > 0.4 ? 2.8 : 1.15;
        const sp = Math.hypot(m.vx, m.vy);
        if (sp > maxSp) {
          m.vx = (m.vx / sp) * maxSp;
          m.vy = (m.vy / sp) * maxSp;
        }
        m.x += m.vx * stepDt;
        m.y += m.vy * stepDt;
        m.ang += m.angVel * stepDt;

        // Soft circular optical lens wrap/bounce
        const r = Math.hypot(m.x, m.y);
        if (r > 0.94) {
          if (vaporFrac > 0.45) {
            // High-speed gas molecules bounce elastically across the viewport
            const nx = m.x / r;
            const ny = m.y / r;
            const dot = m.vx * nx + m.vy * ny;
            m.vx -= 2 * dot * nx;
            m.vy -= 2 * dot * ny;
            m.x = nx * 0.93;
            m.y = ny * 0.93;
          } else {
            // Liquid wraps smoothly across opposite edge so convection flow reads like a microscope!
            m.x = -m.x * 0.92;
            m.y = -m.y * 0.92;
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

  _render(meta, activeIons) {
    const { ctx, size, dpr, molecules, ions } = this;
    const { solidFrac, liquidFrac, vaporFrac, hBondFrac, saltFrac } = meta;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size, size);

    const cx = size * 0.5;
    const cy = size * 0.5;
    const radius = size * 0.48;

    // Deep scientific optical background tinted subtly by phase (arctic slate -> oceanic teal -> warm twilight)
    const bgGrad = ctx.createRadialGradient(cx, cy * 0.85, 10, cx, cy, radius * 1.1);
    if (solidFrac > 0.55) {
      bgGrad.addColorStop(0, '#162f42');
      bgGrad.addColorStop(1, '#0c1b29');
    } else if (vaporFrac > 0.45) {
      bgGrad.addColorStop(0, '#362326');
      bgGrad.addColorStop(1, '#1a1116');
    } else {
      bgGrad.addColorStop(0, '#13303d');
      bgGrad.addColorStop(1, '#0a1c26');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, size, size);

    // Subtle engraved optical reticle crosshairs & scale ring
    ctx.strokeStyle = 'rgba(185, 224, 240, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.62, 0, Math.PI * 2);
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();

    const toPxX = (nx) => cx + nx * radius * 0.92;
    const toPxY = (ny) => cy + ny * radius * 0.92;

    // Determine visible molecule subset (gas density visually expands cleanly!)
    const visibleMols = [];
    for (let i = 0; i < N_WATER; i++) {
      const m = molecules[i];
      const alpha = vaporFrac > 0.35 && !m.vaporKeep ? Math.max(0.0, 1.0 - (vaporFrac - 0.35) * 1.8) : 1.0;
      if (alpha > 0.04) visibleMols.push({ m, alpha });
    }

    // 1. Draw glowing dashed cyan Hydrogen Bonds between nearby H2O molecules!
    if (hBondFrac > 0.06) {
      const bondCutoff = solidFrac > 0.5 ? 0.52 : 0.44;
      const bondCut2 = bondCutoff * bondCutoff;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1.45;

      for (let a = 0; a < visibleMols.length; a++) {
        const ma = visibleMols[a].m;
        const aa = visibleMols[a].alpha;
        for (let b = a + 1; b < visibleMols.length; b++) {
          const mb = visibleMols[b].m;
          const dx = mb.x - ma.x;
          const dy = mb.y - ma.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bondCut2 && d2 > 0.01) {
            const distFrac = 1.0 - Math.sqrt(d2) / bondCutoff;
            const bondStrength = Math.min(1.0, distFrac * 1.65) * hBondFrac * Math.min(aa, visibleMols[b].alpha);
            if (bondStrength < 0.08) continue;
            ctx.strokeStyle =
              solidFrac > 0.5
                ? `rgba(116, 224, 255, ${(bondStrength * 0.85).toFixed(2)})`
                : `rgba(116, 212, 232, ${(bondStrength * 0.56).toFixed(2)})`;
            ctx.beginPath();
            ctx.moveTo(toPxX(ma.x), toPxY(ma.y));
            ctx.lineTo(toPxX(mb.x), toPxY(mb.y));
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }

    // 2. Draw dissolved Salt (Na+ / Cl-) ions with soft hydration glow (ONLY when Salt > 0%!)
    if (activeIons > 0) {
      ctx.font = '600 9.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let k = 0; k < activeIons; k++) {
        const ion = ions[k];
        const px = toPxX(ion.x);
        const py = toPxY(ion.y);
        const r = ion.isSodium ? 8.2 : 9.4;

        // Subtle electrostatic hydration halo
        const halo = ctx.createRadialGradient(px, py, r * 0.5, px, py, r * 2.5);
        if (ion.isSodium) {
          halo.addColorStop(0, 'rgba(244, 168, 66, 0.36)');
          halo.addColorStop(1, 'rgba(244, 168, 66, 0)');
        } else {
          halo.addColorStop(0, 'rgba(72, 206, 148, 0.34)');
          halo.addColorStop(1, 'rgba(72, 206, 148, 0)');
        }
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(px, py, r * 2.5, 0, Math.PI * 2);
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

    // 3. Draw bent 104.5° H2O molecules (crimson Oxygen + two pearl-white Hydrogens!)
    const oRad = 7.4;
    const hRad = 4.6;
    const bondLen = 10.6;

    for (let i = 0; i < visibleMols.length; i++) {
      const { m, alpha } = visibleMols[i];
      const ox = toPxX(m.x);
      const oy = toPxY(m.y);
      const h1x = ox + Math.cos(m.ang - HALF_BOND_ANGLE) * bondLen;
      const h1y = oy + Math.sin(m.ang - HALF_BOND_ANGLE) * bondLen;
      const h2x = ox + Math.cos(m.ang + HALF_BOND_ANGLE) * bondLen;
      const h2y = oy + Math.sin(m.ang + HALF_BOND_ANGLE) * bondLen;

      ctx.save();
      ctx.globalAlpha = alpha;

      // Subtle steam kinetic motion streak when gas molecules zip rapidly
      if (vaporFrac > 0.4) {
        const vxPx = m.vx * 8.0 * vaporFrac;
        const vyPx = m.vy * 8.0 * vaporFrac;
        ctx.strokeStyle = 'rgba(255, 210, 178, 0.34)';
        ctx.lineWidth = 2.0;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(ox - vxPx, oy - vyPx);
        ctx.stroke();
      }

      // Covalent O-H bond sticks
      ctx.strokeStyle = 'rgba(220, 232, 240, 0.78)';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(h1x, h1y);
      ctx.moveTo(ox, oy);
      ctx.lineTo(h2x, h2y);
      ctx.stroke();

      // Two Hydrogen atoms (luminous pearl white)
      this._drawShadedSphere(ctx, h1x, h1y, hRad, '#ffffff', '#dce6ee', '#8a9eab');
      this._drawShadedSphere(ctx, h2x, h2y, hRad, '#ffffff', '#dce6ee', '#8a9eab');

      // Central Oxygen atom (rich glossy crimson-coral)
      this._drawShadedSphere(ctx, ox, oy, oRad, '#ff9c8e', '#d64538', '#781912');

      ctx.restore();
    }

    // Subtle glass specular rim highlight
    const spec = ctx.createLinearGradient(0, 0, size * 0.7, size * 0.7);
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
    if (this.rootEl && this.rootEl.parentNode) this.rootEl.parentNode.removeChild(this.rootEl);
    if (this.svgEl && this.svgEl.parentNode) this.svgEl.parentNode.removeChild(this.svgEl);
  }
}
