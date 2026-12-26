// 2D oscilloscope-style waveform renderer supporting:
// - Standard bipolar signal trace (+ / 0 / -) for Woodland Stream & City "Flow" view
// - Optional scrolling historical Calendar Year / Decade axis
// - Optional "Pop vs Cap" dual overlay revealing construction lag & Glaeser-Gyourko durable decay lag

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatCalendarDate(simYear) {
  const yr = Math.floor(simYear);
  const mIdx = Math.min(11, Math.max(0, Math.floor((simYear - yr) * 12)));
  return `${yr} · ${MONTHS[mIdx]}`;
}

export class TraceView {
  constructor(canvasEl, readingEl, calendarEl = null) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.readingEl = readingEl;
    this.calendarEl = calendarEl;

    this.capacity = 320;
    this.buffer = new Float32Array(this.capacity);
    this.yearBuf = new Float32Array(this.capacity);
    this.popBuf = new Float32Array(this.capacity);
    this.capBuf = new Float32Array(this.capacity);
    this.energyBuf = new Float32Array(this.capacity);
    this.targetBuf = new Float32Array(this.capacity);
    this.orderBuf = new Float32Array(this.capacity);
    this.tempBuf = new Float32Array(this.capacity);
    this.speedBuf = new Float32Array(this.capacity);
    this.consensusBuf = new Float32Array(this.capacity);
    this.comfortBuf = new Float32Array(this.capacity);
    this.meltPoint = 0.0;
    this.boilPoint = 100.0;
    this.speedLimit = 65.0;
    this.head = 0;
    this.count = 0;
    this.sampleTick = 0;

    // Display configuration (defaults preserve Woodland Stream 100% identically!)
    this.showTimeline = false;
    this.verticalAxis = false;
    this.mode = 'flow'; // 'flow' | 'popcap' | 'energy' | 'order' | 'phase' | 'speed' | 'consensus' | 'comfort'

    // Smoothly adapting vertical scale with a physical floor so laminar stays genuinely flat
    this.minHalfScale = 0.0045;
    this.halfScale = 0.008;
    this.popCapScale = 1.6;

    this.width = 300;
    this.height = 120;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.resize();
  }

  setDisplayOptions({ showTimeline, mode, verticalAxis } = {}) {
    if (showTimeline !== undefined) this.showTimeline = !!showTimeline;
    if (mode !== undefined) this.mode = mode;
    if (verticalAxis !== undefined) this.verticalAxis = !!verticalAxis;
    if (this.calendarEl) {
      this.calendarEl.hidden = !this.showTimeline;
    }
    this.render();
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.width = Math.max(120, Math.floor(rect.width));
    this.height = Math.max(80, Math.floor(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
  }

  clear() {
    this.buffer.fill(0);
    this.yearBuf.fill(0);
    this.popBuf.fill(0);
    this.capBuf.fill(0);
    this.energyBuf.fill(-2);
    this.targetBuf.fill(0);
    this.orderBuf.fill(0);
    this.tempBuf.fill(20);
    this.speedBuf.fill(65);
    this.consensusBuf.fill(0);
    this.comfortBuf.fill(100);
    this.head = 0;
    this.count = 0;
    this.halfScale = 0.008;
    this.popCapScale = 1.6;
  }

  push(value, meta = null) {
    this.buffer[this.head] = value;
    this.yearBuf[this.head] = meta && meta.year !== undefined ? meta.year : 0;
    this.popBuf[this.head] = meta && meta.pop !== undefined ? meta.pop : 0;
    this.capBuf[this.head] = meta && meta.cap !== undefined ? meta.cap : 0;
    this.energyBuf[this.head] = meta && meta.energy !== undefined ? meta.energy : -2;
    this.targetBuf[this.head] = meta && meta.target !== undefined ? meta.target : 0;
    this.orderBuf[this.head] = meta && meta.order !== undefined ? meta.order : 0;
    this.tempBuf[this.head] = meta && meta.temp !== undefined ? meta.temp : 20;
    this.speedBuf[this.head] = meta && meta.speedMph !== undefined ? meta.speedMph : 65;
    this.consensusBuf[this.head] = meta && meta.consensus !== undefined ? meta.consensus : 0;
    this.comfortBuf[this.head] = meta && meta.comfortPct !== undefined ? meta.comfortPct : 100;
    if (meta && meta.meltPoint !== undefined) this.meltPoint = meta.meltPoint;
    if (meta && meta.boilPoint !== undefined) this.boilPoint = meta.boilPoint;
    if (meta && meta.speedLimit !== undefined) this.speedLimit = meta.speedLimit;

    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
    this.sampleTick++;

    // Track recent peak amplitude smoothly for Flow trace
    let peak = this.minHalfScale;
    let maxPC = 0.85;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(this.buffer[i]);
      if (a > peak) peak = a;
      if (this.popBuf[i] > maxPC) maxPC = this.popBuf[i];
      if (this.capBuf[i] > maxPC) maxPC = this.capBuf[i];
    }
    const targetScale = Math.max(this.minHalfScale, peak * 1.24);
    this.halfScale += (targetScale - this.halfScale) * 0.06;
    const targetPC = Math.max(0.85, maxPC * 1.18);
    this.popCapScale += (targetPC - this.popCapScale) * 0.06;

    if (this.calendarEl && this.showTimeline && meta && meta.year !== undefined) {
      this.calendarEl.textContent = formatCalendarDate(meta.year);
    }

    if (this.readingEl) {
      if (this.mode === 'popcap' && meta && meta.pop !== undefined && meta.cap !== undefined) {
        const occPct = meta.cap > 0.14 ? Math.round((meta.pop / meta.cap) * 100) : 100;
        this.readingEl.textContent = `${Math.min(140, Math.max(0, occPct))}% occ`;
      } else if (this.mode === 'energy' && meta && meta.energy !== undefined) {
        const e = Math.abs(meta.energy) < 0.005 ? 0 : meta.energy;
        const sign = e > 0 ? '+' : e < 0 ? '−' : ' ';
        this.readingEl.textContent = `E ${sign}${Math.abs(e).toFixed(2)}`;
      } else if (this.mode === 'order' && meta && meta.order !== undefined) {
        this.readingEl.textContent = `Φ ${Math.max(0, Math.min(1, meta.order)).toFixed(2)}`;
      } else if (this.mode === 'phase' && meta && meta.temp !== undefined) {
        const t = meta.temp;
        const sign = t < -0.05 ? '−' : '';
        this.readingEl.textContent = `${sign}${Math.abs(t).toFixed(0)}°C · ${meta.phaseLabel || 'Liquid'}`;
      } else if (this.mode === 'speed' && meta && meta.speedMph !== undefined) {
        const mph = Math.round(meta.speedMph);
        this.readingEl.textContent =
          meta.stateLabel === 'Jam' ? `${mph} mph · Jam` : `${mph} mph`;
      } else if (this.mode === 'consensus' && meta && meta.suitPct !== undefined) {
        const sp = meta.suitPct;
        this.readingEl.textContent =
          sp >= 50 ? `${sp}% Suit` : `${100 - sp}% Casual`;
      } else if (this.mode === 'comfort' && meta && meta.comfortPct !== undefined) {
        this.readingEl.textContent = `${meta.comfortPct}% Happy`;
      } else if (meta && meta.angleDeg !== undefined) {
        const deg = meta.angleDeg;
        const sign = deg > 0 ? '+' : deg < 0 ? '−' : ' ';
        this.readingEl.textContent = `${sign}${Math.abs(deg)}°`;
      } else {
        const disp = value * 45.0;
        const clean = Math.abs(disp) < 0.005 ? 0 : disp;
        const sign = clean > 0 ? '+' : clean < 0 ? '−' : ' ';
        this.readingEl.textContent = `${sign}${Math.abs(clean).toFixed(2)}`;
      }
    }
  }

  _drawCalendarAxis(ctx, padLeft, padTop, plotW, plotH, startIdx, stepX, xStart) {
    const { yearBuf, capacity, count } = this;
    if (count < 2) return;

    const firstYr = yearBuf[startIdx];
    const lastYr = yearBuf[(startIdx + count - 1) % capacity];
    const span = Math.max(0.1, lastYr - firstYr);

    // Choose clean calendar tick interval so labels stay serene and never collide
    let yrStep = 10;
    if (span < 4.5) yrStep = 1;
    else if (span < 11) yrStep = 2;
    else if (span < 28) yrStep = 5;
    else if (span < 65) yrStep = 10;
    else yrStep = 20;

    const firstTick = Math.ceil(firstYr / yrStep) * yrStep;
    const axisY = padTop + plotH;

    ctx.strokeStyle = 'rgba(38, 62, 76, 0.10)';
    ctx.lineWidth = 1;
    ctx.fillStyle = 'rgba(34, 54, 68, 0.72)';
    ctx.font = '500 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    let cursor = 0;
    let lastLabelX = -999;
    for (let yr = firstTick; yr <= lastYr + 0.001; yr += yrStep) {
      // Advance cursor monotonically to find exact x position of calendar year tick
      while (cursor < count - 1 && yearBuf[(startIdx + cursor) % capacity] < yr) {
        cursor++;
      }
      const i1 = cursor;
      const i0 = Math.max(0, i1 - 1);
      const y0 = yearBuf[(startIdx + i0) % capacity];
      const y1 = yearBuf[(startIdx + i1) % capacity];
      const frac = y1 > y0 ? Math.max(0, Math.min(1, (yr - y0) / (y1 - y0))) : 0;
      const x = xStart + (i0 + frac) * stepX;

      if (x < padLeft + 8 || x > padLeft + plotW - 6) continue;
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, axisY + 3);
      ctx.stroke();

      if (x - lastLabelX >= 36) {
        ctx.fillText(String(Math.round(yr)), x, axisY + 4);
        lastLabelX = x;
      }
    }
  }

  render() {
    const { ctx, width, height, dpr, buffer, popBuf, capBuf, capacity, head, count, halfScale, popCapScale } = this;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const padLeft = 22;
    const padRight = 14;
    const padTop = 12;
    const padBot = this.showTimeline ? 21 : 12;
    const plotW = width - padLeft - padRight;
    const plotH = Math.max(40, height - padTop - padBot);
    const midY = padTop + plotH * 0.5;

    const startIdx = (head - count + capacity) % capacity;
    const stepX = plotW / (capacity - 1);
    const xStart = padLeft + plotW - (count - 1) * stepX;

    // Vertical time grid (real Calendar Year ticks for Living City, subtle scroll markers for Stream)
    if (this.showTimeline) {
      this._drawCalendarAxis(ctx, padLeft, padTop, plotW, plotH, startIdx, stepX, xStart);
    } else {
      const gridSpacing = 44;
      const scrollPx = (this.sampleTick * (plotW / capacity)) % gridSpacing;
      ctx.strokeStyle = 'rgba(38, 62, 76, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = padLeft + plotW - scrollPx; x >= padLeft; x -= gridSpacing) {
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
      }
      ctx.stroke();
    }

    if (this.mode === 'popcap') {
      // -----------------------------------------------------------------------
      // DUAL OVERLAY MODE: Population (warm amber) vs Durable Built Capacity (slate)
      // Visually reveals both construction lag & Glaeser-Gyourko durable decay lag!
      // -----------------------------------------------------------------------
      const baseY = padTop + plotH;

      // Subtle horizontal guide lines
      ctx.strokeStyle = 'rgba(38, 62, 76, 0.09)';
      ctx.beginPath();
      ctx.moveTo(padLeft, padTop + plotH * 0.25);
      ctx.lineTo(padLeft + plotW, padTop + plotH * 0.25);
      ctx.moveTo(padLeft, padTop + plotH * 0.62);
      ctx.lineTo(padLeft + plotW, padTop + plotH * 0.62);
      ctx.stroke();

      // Baseline zero axis
      ctx.strokeStyle = 'rgba(38, 62, 76, 0.26)';
      ctx.beginPath();
      ctx.moveTo(padLeft, baseY);
      ctx.lineTo(padLeft + plotW, baseY);
      ctx.stroke();

      // Left axis labels
      ctx.fillStyle = 'rgba(26, 48, 56, 0.78)';
      ctx.font = '500 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('hi', padLeft - 5, padTop + 6);
      ctx.fillText('0', padLeft - 5, baseY - 2);

      // Tiny inline legend
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(200, 102, 46, 0.94)';
      ctx.fillText('● Pop', padLeft + 4, padTop + 5);
      ctx.fillStyle = 'rgba(54, 82, 102, 0.88)';
      ctx.fillText('--- Cap', padLeft + 44, padTop + 5);

      if (count >= 2) {
        // 1. Shaded durable Built Capacity silhouette
        ctx.beginPath();
        ctx.moveTo(xStart, baseY);
        let lastCapX = xStart;
        for (let i = 0; i < count; i++) {
          const c = capBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = baseY - Math.min(1.0, c / popCapScale) * (plotH * 0.86);
          ctx.lineTo(x, y);
          lastCapX = x;
        }
        ctx.lineTo(lastCapX, baseY);
        ctx.closePath();
        ctx.fillStyle = 'rgba(64, 96, 118, 0.12)';
        ctx.fill();

        // Crisp dashed slate line for Built Capacity
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const c = capBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = baseY - Math.min(1.0, c / popCapScale) * (plotH * 0.86);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(52, 82, 104, 0.78)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        // 2. Warm amber Population curve
        let lastPopX = xStart;
        let lastPopY = baseY;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const p = popBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = baseY - Math.min(1.0, p / popCapScale) * (plotH * 0.86);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          lastPopX = x;
          lastPopY = y;
        }
        ctx.strokeStyle = 'rgba(204, 104, 46, 0.94)';
        ctx.lineWidth = 1.85;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        // Live sensor head glow + dot
        const glow = ctx.createRadialGradient(lastPopX, lastPopY, 0, lastPopX, lastPopY, 8);
        glow.addColorStop(0, 'rgba(208, 108, 48, 0.45)');
        glow.addColorStop(1, 'rgba(208, 108, 48, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lastPopX, lastPopY, 8, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#c86830';
        ctx.beginPath();
        ctx.arc(lastPopX, lastPopY, 2.7, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
      return;
    }

    if (this.mode === 'energy') {
      // -----------------------------------------------------------------------
      // LYAPUNOV ENERGY MODE: Normalized mechanical energy E(t) / (m g l)
      // -2.0 = hanging straight down, 0.0 = upright homoclinic target, >0 = excess spin
      // -----------------------------------------------------------------------
      const { energyBuf } = this;
      const eMin = -2.15;
      const eMax = 1.15;
      const mapY = (e) => {
        const clamped = Math.max(eMin, Math.min(eMax, e));
        const norm = (clamped - eMin) / (eMax - eMin);
        return padTop + plotH - norm * plotH;
      };

      const yZero = mapY(0.0);
      const yBottom = mapY(-2.0);
      const yTop = mapY(1.0);

      // Subtle guide lines
      ctx.strokeStyle = 'rgba(38, 62, 76, 0.09)';
      ctx.beginPath();
      ctx.moveTo(padLeft, yTop);
      ctx.lineTo(padLeft + plotW, yTop);
      ctx.moveTo(padLeft, yBottom);
      ctx.lineTo(padLeft + plotW, yBottom);
      ctx.stroke();

      // Crisp dashed upright homoclinic target line (E = 0)
      ctx.strokeStyle = 'rgba(46, 98, 86, 0.48)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, yZero);
      ctx.lineTo(padLeft + plotW, yZero);
      ctx.stroke();
      ctx.setLineDash([]);

      // Left axis labels
      ctx.fillStyle = 'rgba(42, 46, 38, 0.78)';
      ctx.font = '500 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('+1', padLeft - 5, yTop);
      ctx.fillText('0', padLeft - 5, yZero);
      ctx.fillText('−2', padLeft - 5, yBottom);

      // Tiny inline legend
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(196, 108, 42, 0.94)';
      ctx.fillText('● E(t)', padLeft + 4, padTop + 5);
      ctx.fillStyle = 'rgba(46, 98, 86, 0.88)';
      ctx.fillText('--- upright (0)', padLeft + 48, padTop + 5);

      if (count >= 2) {
        // Warm brass/copper gradient fill down to bottom valley (-2)
        const grad = ctx.createLinearGradient(0, yZero, 0, yBottom);
        grad.addColorStop(0, 'rgba(204, 124, 48, 0.22)');
        grad.addColorStop(1, 'rgba(204, 124, 48, 0.02)');

        ctx.beginPath();
        ctx.moveTo(xStart, yBottom);
        let lastX = xStart;
        let lastY = yBottom;
        for (let i = 0; i < count; i++) {
          const e = energyBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(e);
          ctx.lineTo(x, y);
          lastX = x;
          lastY = y;
        }
        ctx.lineTo(lastX, yBottom);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Crisp energy trajectory line
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const e = energyBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(e);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(196, 104, 40, 0.94)';
        ctx.lineWidth = 1.85;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        // Live energy bead glow
        const glow = ctx.createRadialGradient(lastX, lastY, 0, lastX, lastY, 8);
        glow.addColorStop(0, 'rgba(208, 114, 42, 0.48)');
        glow.addColorStop(1, 'rgba(208, 114, 42, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lastX, lastY, 8, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#c46828';
        ctx.beginPath();
        ctx.arc(lastX, lastY, 2.7, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
      return;
    }

    if (this.mode === 'order') {
      // -----------------------------------------------------------------------
      // VICSEK ORDER PARAMETER MODE: Collective flock polarization Phi(t) in [0, 1]
      // 0.0 = disordered individual birds -> sharp phase jump toward 1.0 = unified flock!
      // -----------------------------------------------------------------------
      const { orderBuf } = this;
      const topY = padTop + 11;
      const botY = padTop + plotH - 2;
      const usableH = Math.max(24, botY - topY);
      const mapY = (phi) => {
        const clamped = Math.max(0.0, Math.min(1.0, phi));
        return botY - clamped * usableH;
      };

      const yOne = mapY(1.0);
      const yHalf = mapY(0.5);
      const yZero = mapY(0.0);

      // Subtle top & baseline guide lines
      ctx.strokeStyle = 'rgba(66, 46, 62, 0.11)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, yOne);
      ctx.lineTo(padLeft + plotW, yOne);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(66, 46, 62, 0.24)';
      ctx.beginPath();
      ctx.moveTo(padLeft, yZero);
      ctx.lineTo(padLeft + plotW, yZero);
      ctx.stroke();

      // Dashed Vicsek emergence threshold reference at Phi = 0.50
      ctx.strokeStyle = 'rgba(136, 68, 108, 0.44)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, yHalf);
      ctx.lineTo(padLeft + plotW, yHalf);
      ctx.stroke();
      ctx.setLineDash([]);

      // Left axis labels
      ctx.fillStyle = 'rgba(54, 38, 48, 0.80)';
      ctx.font = '500 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('1.0', padLeft - 4, yOne);
      ctx.fillText('0.5', padLeft - 4, yHalf);
      ctx.fillText('0', padLeft - 4, yZero);

      // Tiny inline legend
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(208, 92, 48, 0.96)';
      ctx.fillText('● Order Φ', padLeft + 4, padTop + 3);
      ctx.fillStyle = 'rgba(136, 68, 108, 0.88)';
      ctx.fillText('--- threshold', padLeft + 62, padTop + 3);

      if (count >= 2) {
        const grad = ctx.createLinearGradient(0, yOne, 0, yZero);
        grad.addColorStop(0, 'rgba(218, 106, 56, 0.26)');
        grad.addColorStop(0.55, 'rgba(210, 126, 72, 0.10)');
        grad.addColorStop(1, 'rgba(136, 76, 114, 0.02)');

        ctx.beginPath();
        ctx.moveTo(xStart, yZero);
        let lastX = xStart;
        let lastY = yZero;
        for (let i = 0; i < count; i++) {
          const p = orderBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(p);
          ctx.lineTo(x, y);
          lastX = x;
          lastY = y;
        }
        ctx.lineTo(lastX, yZero);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const p = orderBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(p);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(206, 90, 44, 0.95)';
        ctx.lineWidth = 1.9;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        // Live order-parameter beacon dot
        const glow = ctx.createRadialGradient(lastX, lastY, 0, lastX, lastY, 8);
        glow.addColorStop(0, 'rgba(218, 98, 48, 0.48)');
        glow.addColorStop(1, 'rgba(218, 98, 48, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lastX, lastY, 8, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#cc5a2c';
        ctx.beginPath();
        ctx.arc(lastX, lastY, 2.7, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
      return;
    }

    if (this.mode === 'phase') {
      // -----------------------------------------------------------------------
      // TEMP / PHASE MODE: Local probe temperature T(t) vs live Melt & Boil thresholds
      // Visually shows freezing-point depression (Salt), boiling-point shift (Pressure),
      // and latent-heat plateaus as H2O transitions reversibly across Ice / Liquid / Steam!
      // -----------------------------------------------------------------------
      const { tempBuf, meltPoint, boilPoint } = this;
      const tMin = -26.0;
      const tMax = 148.0;
      const topY = padTop + 12;
      const botY = padTop + plotH - 2;
      const usableH = Math.max(24, botY - topY);
      const mapY = (temp) => {
        const clamped = Math.max(tMin, Math.min(tMax, temp));
        const norm = (clamped - tMin) / (tMax - tMin);
        return botY - norm * usableH;
      };

      const yMelt = mapY(meltPoint);
      const yBoil = mapY(boilPoint);

      // Subtle shaded phase bands (frost below Melt, vapor above Boil)
      ctx.fillStyle = 'rgba(72, 160, 206, 0.08)';
      ctx.fillRect(padLeft, yMelt, plotW, Math.max(0, botY - yMelt));
      ctx.fillStyle = 'rgba(218, 108, 62, 0.07)';
      ctx.fillRect(padLeft, topY, plotW, Math.max(0, yBoil - topY));

      // Dashed live Boil threshold (shifts dynamically with Pressure & Salt!)
      ctx.strokeStyle = 'rgba(208, 92, 48, 0.52)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, yBoil);
      ctx.lineTo(padLeft + plotW, yBoil);
      ctx.stroke();

      // Dashed live Melt threshold (drops dynamically below 0°C as Salt NaCl increases!)
      ctx.strokeStyle = 'rgba(42, 134, 178, 0.56)';
      ctx.beginPath();
      ctx.moveTo(padLeft, yMelt);
      ctx.lineTo(padLeft + plotW, yMelt);
      ctx.stroke();
      ctx.setLineDash([]);

      // Left axis live Melt & Boil temperature ticks
      ctx.fillStyle = 'rgba(34, 58, 72, 0.80)';
      ctx.font = '500 8px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${Math.round(boilPoint)}°`, padLeft - 3, yBoil);
      const meltLabel = meltPoint < -0.4 ? `−${Math.round(Math.abs(meltPoint))}°` : '0°';
      ctx.fillText(meltLabel, padLeft - 3, yMelt);

      // Compact inline legend
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(36, 118, 152, 0.94)';
      ctx.fillText('● Temp', padLeft + 4, padTop + 3);
      ctx.fillStyle = 'rgba(42, 134, 178, 0.88)';
      ctx.fillText(`-- Melt ${meltLabel}`, padLeft + 48, padTop + 3);
      ctx.fillStyle = 'rgba(204, 88, 46, 0.88)';
      ctx.fillText(`-- Boil ${Math.round(boilPoint)}°`, padLeft + 114, padTop + 3);

      if (count >= 2) {
        let lastX = xStart;
        let lastY = yMelt;
        let lastTemp = 20;

        // Soft vertical gradient fill under temperature curve
        const grad = ctx.createLinearGradient(0, yBoil, 0, yMelt);
        grad.addColorStop(0, 'rgba(214, 102, 52, 0.22)');
        grad.addColorStop(0.55, 'rgba(46, 140, 174, 0.14)');
        grad.addColorStop(1, 'rgba(84, 176, 214, 0.16)');

        ctx.beginPath();
        ctx.moveTo(xStart, botY);
        for (let i = 0; i < count; i++) {
          const t = tempBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(t);
          ctx.lineTo(x, y);
          lastX = x;
          lastY = y;
          lastTemp = t;
        }
        ctx.lineTo(lastX, botY);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Crisp temperature trajectory colored smoothly from ice-blue -> ocean-teal -> coral-steam!
        const strokeGrad = ctx.createLinearGradient(0, yBoil, 0, yMelt);
        strokeGrad.addColorStop(0, 'rgba(212, 86, 44, 0.96)');
        strokeGrad.addColorStop(0.5, 'rgba(34, 122, 156, 0.94)');
        strokeGrad.addColorStop(1, 'rgba(56, 156, 204, 0.94)');

        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const t = tempBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(t);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = strokeGrad;
        ctx.lineWidth = 1.9;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        // Phase-colored live sensor bead
        const dotColor =
          lastTemp <= meltPoint + 0.5
            ? '#3da2d4'
            : lastTemp >= boilPoint - 0.5
              ? '#d85c30'
              : '#24829c';
        const glow = ctx.createRadialGradient(lastX, lastY, 0, lastX, lastY, 8);
        glow.addColorStop(0, dotColor + '7a');
        glow.addColorStop(1, dotColor + '00');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lastX, lastY, 8, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = dotColor;
        ctx.beginPath();
        ctx.arc(lastX, lastY, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
      return;
    }

    if (this.mode === 'speed') {
      // -----------------------------------------------------------------------
      // FREEWAY SPEED MODE: Local overhead radar speed (0..78 mph)
      // Shows crisp drop from free-flow (65 mph) into crimson stop-and-go jam!
      // -----------------------------------------------------------------------
      const { speedBuf, speedLimit } = this;
      const vMin = 0.0;
      const vMax = 78.0;
      const topY = padTop + 12;
      const botY = padTop + plotH - 2;
      const usableH = Math.max(24, botY - topY);
      const mapY = (mph) => {
        const clamped = Math.max(vMin, Math.min(vMax, mph));
        return botY - ((clamped - vMin) / (vMax - vMin)) * usableH;
      };

      const yLimit = mapY(speedLimit);
      const yJam = mapY(22.0);
      const yZero = mapY(0.0);

      // Subtle crimson stop-and-go congestion zone below 22 mph
      ctx.fillStyle = 'rgba(218, 66, 48, 0.08)';
      ctx.fillRect(padLeft, yJam, plotW, Math.max(0, botY - yJam));

      // Dashed free-flow speed limit line
      ctx.strokeStyle = 'rgba(54, 114, 96, 0.48)';
      ctx.lineWidth = 1.15;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, yLimit);
      ctx.lineTo(padLeft + plotW, yLimit);
      ctx.stroke();

      // Dashed jam threshold line (22 mph)
      ctx.strokeStyle = 'rgba(208, 66, 48, 0.42)';
      ctx.beginPath();
      ctx.moveTo(padLeft, yJam);
      ctx.lineTo(padLeft + plotW, yJam);
      ctx.stroke();
      ctx.setLineDash([]);

      // Baseline 0 mph
      ctx.strokeStyle = 'rgba(42, 56, 62, 0.24)';
      ctx.beginPath();
      ctx.moveTo(padLeft, yZero);
      ctx.lineTo(padLeft + plotW, yZero);
      ctx.stroke();

      // Left axis speed ticks
      ctx.fillStyle = 'rgba(40, 48, 46, 0.80)';
      ctx.font = '500 8px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${Math.round(speedLimit)}`, padLeft - 4, yLimit);
      ctx.fillText('20', padLeft - 4, yJam);
      ctx.fillText('0', padLeft - 4, yZero);

      // Compact legend
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(42, 112, 94, 0.92)';
      ctx.fillText('● Speed (mph)', padLeft + 4, padTop + 3);
      ctx.fillStyle = 'rgba(198, 62, 44, 0.86)';
      ctx.fillText('-- Jam', padLeft + 92, padTop + 3);

      if (count >= 2) {
        let lastX = xStart;
        let lastY = yLimit;
        let lastMph = speedLimit;

        const fillGrad = ctx.createLinearGradient(0, yLimit, 0, yZero);
        fillGrad.addColorStop(0.0, 'rgba(56, 134, 114, 0.20)');
        fillGrad.addColorStop(0.58, 'rgba(218, 136, 52, 0.14)');
        fillGrad.addColorStop(1.0, 'rgba(216, 62, 46, 0.22)');

        ctx.beginPath();
        ctx.moveTo(xStart, yZero);
        for (let i = 0; i < count; i++) {
          const mph = speedBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(mph);
          ctx.lineTo(x, y);
          lastX = x;
          lastY = y;
          lastMph = mph;
        }
        ctx.lineTo(lastX, yZero);
        ctx.closePath();
        ctx.fillStyle = fillGrad;
        ctx.fill();

        const strokeGrad = ctx.createLinearGradient(0, yLimit, 0, yZero);
        strokeGrad.addColorStop(0.0, 'rgba(38, 116, 98, 0.95)');
        strokeGrad.addColorStop(0.55, 'rgba(214, 122, 40, 0.95)');
        strokeGrad.addColorStop(1.0, 'rgba(216, 52, 38, 0.98)');

        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const mph = speedBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(mph);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = strokeGrad;
        ctx.lineWidth = 1.9;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        const dotColor = lastMph < 24 ? '#d93c2c' : lastMph < speedLimit * 0.72 ? '#d6822c' : '#2a846e';
        const glow = ctx.createRadialGradient(lastX, lastY, 0, lastX, lastY, 8);
        glow.addColorStop(0, dotColor + '7a');
        glow.addColorStop(1, dotColor + '00');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lastX, lastY, 8, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = dotColor;
        ctx.beginPath();
        ctx.arc(lastX, lastY, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
      return;
    }

    if (this.mode === 'consensus') {
      // -----------------------------------------------------------------------
      // SOCIAL CONSENSUS MODE: Room Norm M(t) from -100% (Casual) to +100% (Suit)
      // -----------------------------------------------------------------------
      const { consensusBuf } = this;
      const topY = padTop + 10;
      const botY = padTop + plotH - 4;
      const usableH = Math.max(24, botY - topY);
      const midC = (topY + botY) * 0.5;
      const mapY = (m) => {
        const clamped = Math.max(-1.02, Math.min(1.02, m));
        return midC - clamped * (usableH * 0.46);
      };

      const ySuit = mapY(1.0);
      const yCasual = mapY(-1.0);

      // Subtle basin bands
      ctx.fillStyle = 'rgba(46, 86, 118, 0.06)';
      ctx.fillRect(padLeft, topY, plotW, midC - topY);
      ctx.fillStyle = 'rgba(186, 114, 58, 0.06)';
      ctx.fillRect(padLeft, midC, plotW, botY - midC);

      // Center 0 divide (ridge between Suit & Casual wells)
      ctx.strokeStyle = 'rgba(38, 62, 76, 0.28)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(padLeft, midC);
      ctx.lineTo(padLeft + plotW, midC);
      ctx.stroke();
      ctx.setLineDash([]);

      // Left axis labels
      ctx.font = '500 8px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(36, 70, 102, 0.88)';
      ctx.fillText('Suit', padLeft - 3, ySuit + 2);
      ctx.fillStyle = 'rgba(54, 72, 82, 0.72)';
      ctx.fillText('0', padLeft - 5, midC);
      ctx.fillStyle = 'rgba(168, 92, 42, 0.88)';
      ctx.fillText('Cas', padLeft - 3, yCasual - 2);

      if (count >= 2) {
        let lastX = xStart;
        let lastY = midC;
        let lastM = 0;

        const fillGrad = ctx.createLinearGradient(0, ySuit, 0, yCasual);
        fillGrad.addColorStop(0.0, 'rgba(42, 92, 126, 0.22)');
        fillGrad.addColorStop(0.5, 'rgba(42, 92, 126, 0.02)');
        fillGrad.addColorStop(0.5, 'rgba(196, 112, 54, 0.02)');
        fillGrad.addColorStop(1.0, 'rgba(196, 112, 54, 0.22)');

        ctx.beginPath();
        ctx.moveTo(xStart, midC);
        for (let i = 0; i < count; i++) {
          const m = consensusBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(m);
          ctx.lineTo(x, y);
          lastX = x;
          lastY = y;
          lastM = m;
        }
        ctx.lineTo(lastX, midC);
        ctx.closePath();
        ctx.fillStyle = fillGrad;
        ctx.fill();

        const strokeGrad = ctx.createLinearGradient(0, ySuit, 0, yCasual);
        strokeGrad.addColorStop(0.0, 'rgba(36, 82, 116, 0.96)');
        strokeGrad.addColorStop(0.5, 'rgba(92, 106, 114, 0.88)');
        strokeGrad.addColorStop(1.0, 'rgba(198, 98, 44, 0.96)');

        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const m = consensusBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(m);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = strokeGrad;
        ctx.lineWidth = 1.95;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        const dotColor = lastM >= 0 ? '#2b618a' : '#c96a32';
        const glow = ctx.createRadialGradient(lastX, lastY, 0, lastX, lastY, 8);
        glow.addColorStop(0, dotColor + '7a');
        glow.addColorStop(1, dotColor + '00');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lastX, lastY, 8, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = dotColor;
        ctx.beginPath();
        ctx.arc(lastX, lastY, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
      return;
    }

    if (this.mode === 'comfort') {
      // -----------------------------------------------------------------------
      // SOCIAL COMFORT MODE: Group Happiness / Alignment (0..100%)
      // Dips clearly whenever dissenters face peer pressure & recovers on conformity!
      // -----------------------------------------------------------------------
      const { comfortBuf } = this;
      const topY = padTop + 12;
      const botY = padTop + plotH - 2;
      const usableH = Math.max(24, botY - topY);
      const mapY = (pct) => botY - (Math.max(0, Math.min(100, pct)) / 100) * usableH;

      const y100 = mapY(100);
      const y50 = mapY(50);
      const y0 = mapY(0);

      ctx.strokeStyle = 'rgba(38, 62, 76, 0.12)';
      ctx.beginPath();
      ctx.moveTo(padLeft, y100);
      ctx.lineTo(padLeft + plotW, y100);
      ctx.moveTo(padLeft, y50);
      ctx.lineTo(padLeft + plotW, y50);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(38, 62, 76, 0.24)';
      ctx.beginPath();
      ctx.moveTo(padLeft, y0);
      ctx.lineTo(padLeft + plotW, y0);
      ctx.stroke();

      ctx.fillStyle = 'rgba(38, 56, 62, 0.80)';
      ctx.font = '500 8px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('100', padLeft - 3, y100);
      ctx.fillText('50', padLeft - 3, y50);
      ctx.fillText('0', padLeft - 3, y0);

      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(42, 126, 98, 0.92)';
      ctx.fillText('● Group Comfort (%)', padLeft + 4, padTop + 3);

      if (count >= 2) {
        let lastX = xStart;
        let lastY = y100;
        let lastPct = 100;

        const fillGrad = ctx.createLinearGradient(0, y100, 0, y0);
        fillGrad.addColorStop(0.0, 'rgba(56, 154, 118, 0.22)');
        fillGrad.addColorStop(0.65, 'rgba(224, 112, 72, 0.14)');
        fillGrad.addColorStop(1.0, 'rgba(220, 68, 54, 0.20)');

        ctx.beginPath();
        ctx.moveTo(xStart, y0);
        for (let i = 0; i < count; i++) {
          const pct = comfortBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(pct);
          ctx.lineTo(x, y);
          lastX = x;
          lastY = y;
          lastPct = pct;
        }
        ctx.lineTo(lastX, y0);
        ctx.closePath();
        ctx.fillStyle = fillGrad;
        ctx.fill();

        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const pct = comfortBuf[(startIdx + i) % capacity];
          const x = xStart + i * stepX;
          const y = mapY(pct);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = lastPct < 65 ? 'rgba(218, 78, 56, 0.94)' : 'rgba(42, 134, 102, 0.94)';
        ctx.lineWidth = 1.9;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        const dotColor = lastPct < 65 ? '#dc523c' : '#2c8a6a';
        ctx.fillStyle = dotColor;
        ctx.beginPath();
        ctx.arc(lastX, lastY, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
      return;
    }

    // -------------------------------------------------------------------------
    // STANDARD FLOW SIGNAL MODE (+ / 0 / - bipolar trace)
    // -------------------------------------------------------------------------
    ctx.strokeStyle = 'rgba(38, 62, 76, 0.075)';
    ctx.beginPath();
    ctx.moveTo(padLeft, padTop + plotH * 0.2);
    ctx.lineTo(padLeft + plotW, padTop + plotH * 0.2);
    ctx.moveTo(padLeft, padTop + plotH * 0.8);
    ctx.lineTo(padLeft + plotW, padTop + plotH * 0.8);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(38, 62, 76, 0.28)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(padLeft, midY);
    ctx.lineTo(padLeft + plotW, midY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(26, 48, 38, 0.84)';
    ctx.font = '500 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.verticalAxis ? '↑' : '+', padLeft - 7, padTop + plotH * 0.18);
    ctx.fillText('0', padLeft - 7, midY);
    ctx.fillText(this.verticalAxis ? '↓' : '−', padLeft - 7, padTop + plotH * 0.82);

    if (count < 2) {
      ctx.restore();
      return;
    }

    const fillGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
    fillGrad.addColorStop(0, 'rgba(52, 128, 146, 0.16)');
    fillGrad.addColorStop(0.5, 'rgba(52, 128, 146, 0.02)');
    fillGrad.addColorStop(0.5, 'rgba(196, 114, 58, 0.02)');
    fillGrad.addColorStop(1, 'rgba(196, 114, 58, 0.14)');

    ctx.beginPath();
    ctx.moveTo(xStart, midY);
    let lastX = xStart;
    let lastY = midY;
    for (let i = 0; i < count; i++) {
      const val = buffer[(startIdx + i) % capacity];
      const norm = Math.max(-1.05, Math.min(1.05, val / halfScale));
      const x = xStart + i * stepX;
      const y = midY - norm * (plotH * 0.44);
      ctx.lineTo(x, y);
      lastX = x;
      lastY = y;
    }
    ctx.lineTo(lastX, midY);
    ctx.closePath();
    ctx.fillStyle = fillGrad;
    ctx.fill();

    const lineGrad = ctx.createLinearGradient(padLeft, 0, padLeft + plotW, 0);
    lineGrad.addColorStop(0, 'rgba(35, 92, 110, 0.05)');
    lineGrad.addColorStop(0.25, 'rgba(35, 92, 110, 0.45)');
    lineGrad.addColorStop(0.85, 'rgba(26, 78, 96, 0.88)');
    lineGrad.addColorStop(1, 'rgba(196, 102, 48, 0.96)');

    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const val = buffer[(startIdx + i) % capacity];
      const norm = Math.max(-1.05, Math.min(1.05, val / halfScale));
      const x = xStart + i * stepX;
      const y = midY - norm * (plotH * 0.44);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = lineGrad;
    ctx.lineWidth = 1.75;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    const glow = ctx.createRadialGradient(lastX, lastY, 0, lastX, lastY, 9);
    glow.addColorStop(0, 'rgba(208, 108, 48, 0.48)');
    glow.addColorStop(1, 'rgba(208, 108, 48, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(lastX, lastY, 9, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#c86830';
    ctx.beginPath();
    ctx.arc(lastX, lastY, 2.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
}
