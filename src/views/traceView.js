// 2D oscilloscope-style probe waveform renderer for lateral current v_y(t)

export class TraceView {
  constructor(canvasEl, readingEl) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.readingEl = readingEl;

    this.capacity = 320;
    this.buffer = new Float32Array(this.capacity);
    this.head = 0;
    this.count = 0;
    this.sampleTick = 0;

    // Smoothly adapting vertical scale with a physical floor so laminar (1e-7) stays genuinely flat
    // while gentle near-threshold bifurcations (0.004+) are immediately legible
    this.minHalfScale = 0.0045;
    this.halfScale = 0.008;

    this.width = 300;
    this.height = 120;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.resize();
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
    this.head = 0;
    this.count = 0;
    this.halfScale = 0.008;
  }

  push(value) {
    this.buffer[this.head] = value;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
    this.sampleTick++;

    // Track recent peak amplitude smoothly
    let peak = this.minHalfScale;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(this.buffer[i]);
      if (a > peak) peak = a;
    }
    const targetScale = Math.max(this.minHalfScale, peak * 1.24);
    this.halfScale += (targetScale - this.halfScale) * 0.06;

    if (this.readingEl) {
      // Display normalized dimensionless lateral velocity cleanly without "-0.00"
      const disp = value * 45.0;
      const clean = Math.abs(disp) < 0.005 ? 0 : disp;
      const sign = clean > 0 ? '+' : clean < 0 ? '−' : ' ';
      this.readingEl.textContent = `${sign}${Math.abs(clean).toFixed(2)}`;
    }
  }

  render() {
    const { ctx, width, height, dpr, buffer, capacity, head, count, halfScale } = this;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const padLeft = 22;
    const padRight = 14;
    const padY = 12;
    const plotW = width - padLeft - padRight;
    const plotH = height - padY * 2;
    const midY = padY + plotH * 0.5;

    // Subtle scrolling vertical time markers
    const gridSpacing = 44;
    const scrollPx = ((this.sampleTick * (plotW / capacity)) % gridSpacing);
    ctx.strokeStyle = 'rgba(38, 62, 76, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = padLeft + plotW - scrollPx; x >= padLeft; x -= gridSpacing) {
      ctx.moveTo(x, padY);
      ctx.lineTo(x, height - padY);
    }
    ctx.stroke();

    // Faint +/- reference guide lines
    ctx.strokeStyle = 'rgba(38, 62, 76, 0.075)';
    ctx.beginPath();
    ctx.moveTo(padLeft, padY + plotH * 0.2);
    ctx.lineTo(padLeft + plotW, padY + plotH * 0.2);
    ctx.moveTo(padLeft, padY + plotH * 0.8);
    ctx.lineTo(padLeft + plotW, padY + plotH * 0.8);
    ctx.stroke();

    // Center zero axis
    ctx.strokeStyle = 'rgba(38, 62, 76, 0.28)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(padLeft, midY);
    ctx.lineTo(padLeft + plotW, midY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Crisp polarity indicators (+ / 0 / −)
    ctx.fillStyle = 'rgba(26, 48, 38, 0.84)';
    ctx.font = '500 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('+', padLeft - 7, padY + plotH * 0.18);
    ctx.fillText('0', padLeft - 7, midY);
    ctx.fillText('−', padLeft - 7, padY + plotH * 0.82);

    if (count < 2) {
      ctx.restore();
      return;
    }

    const startIdx = (head - count + capacity) % capacity;
    const stepX = plotW / (capacity - 1);
    const xStart = padLeft + plotW - (count - 1) * stepX;

    // Soft area fill tinted subtly by direction (teal vs warm amber)
    const fillGrad = ctx.createLinearGradient(0, padY, 0, height - padY);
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

    // Waveform stroke with smooth left-to-right fade-in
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

    // Live sensor head glow + crisp core dot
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
