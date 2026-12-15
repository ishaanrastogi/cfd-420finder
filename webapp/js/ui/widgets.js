// =============================================================================
//  Canvas widgets: radial gauge and live line chart (no external libraries,
//  works offline). Colours come from CSS custom properties so the theme lives
//  in one place (css/app.css).
// =============================================================================
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function fitCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const r = canvas.getBoundingClientRect();
  const w = Math.max(10, Math.round(r.width * dpr)), h = Math.max(10, Math.round(r.height * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: r.width, h: r.height };
}

// ------------------------------------------------------------------ Gauge
export class Gauge {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{label:string, unit:string, min:number, max:number, warn?:number, crit?:number, low?:number, decimals?:number}} o
   */
  constructor(canvas, o) { this.c = canvas; this.o = o; this.value = null; this.state = 'waiting'; this.draw(); }
  set(value) { this.value = value; this.state = 'live'; this.draw(); }
  unsupported() { this.value = null; this.state = 'unsupported'; this.draw(); }
  waiting() { this.value = null; this.state = 'waiting'; this.draw(); }

  draw() {
    const { ctx, w, h } = fitCanvas(this.c);
    const o = this.o;
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h * 0.56, rad = Math.min(w, h * 1.2) * 0.4;
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    const ang = (v) => a0 + (a1 - a0) * Math.min(1, Math.max(0, (v - o.min) / (o.max - o.min)));

    // track
    ctx.lineCap = 'round';
    ctx.lineWidth = 10;
    ctx.strokeStyle = css('--track');
    ctx.beginPath(); ctx.arc(cx, cy, rad, a0, a1); ctx.stroke();
    // zones (thin, outside the track)
    ctx.lineWidth = 3;
    ctx.lineCap = 'butt';
    if (o.warn != null) { ctx.strokeStyle = css('--status-warning'); ctx.beginPath(); ctx.arc(cx, cy, rad + 10, ang(o.warn), ang(o.crit ?? o.max)); ctx.stroke(); }
    if (o.crit != null) { ctx.strokeStyle = css('--status-critical'); ctx.beginPath(); ctx.arc(cx, cy, rad + 10, ang(o.crit), a1); ctx.stroke(); }
    if (o.low != null) { ctx.strokeStyle = css('--status-warning'); ctx.beginPath(); ctx.arc(cx, cy, rad + 10, a0, ang(o.low)); ctx.stroke(); }

    // value arc
    if (this.state === 'live' && this.value != null) {
      const v = this.value;
      let color = css('--accent');
      if (o.crit != null && v >= o.crit) color = css('--status-critical');
      else if (o.warn != null && v >= o.warn) color = css('--status-warning');
      else if (o.low != null && v <= o.low) color = css('--status-warning');
      ctx.lineCap = 'round';
      ctx.lineWidth = 10;
      ctx.strokeStyle = color;
      ctx.beginPath(); ctx.arc(cx, cy, rad, a0, Math.max(a0 + 0.001, ang(v))); ctx.stroke();
      // needle tip
      const a = ang(v);
      ctx.fillStyle = css('--text-primary');
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, 4, 0, Math.PI * 2); ctx.fill();
    }

    // text
    ctx.textAlign = 'center';
    ctx.fillStyle = css('--text-primary');
    ctx.font = `650 ${Math.round(rad * 0.4)}px ui-monospace, 'SF Mono', Consolas, monospace`;
    let txt = '—';
    if (this.state === 'live' && this.value != null) txt = this.value.toFixed(o.decimals ?? 0);
    if (this.state === 'unsupported') { ctx.font = `600 ${Math.round(rad * 0.2)}px system-ui`; txt = 'Not supported'; ctx.fillStyle = css('--text-secondary'); }
    ctx.fillText(txt, cx, cy + rad * 0.12);
    ctx.font = `500 ${Math.round(Math.max(10, rad * 0.17))}px system-ui`;
    ctx.fillStyle = css('--text-secondary');
    if (this.state !== 'unsupported') ctx.fillText(o.unit, cx, cy + rad * 0.42);
    ctx.fillStyle = css('--text-primary');
    ctx.font = `600 ${Math.round(Math.max(11, rad * 0.19))}px system-ui`;
    ctx.fillText(o.label, cx, cy + rad * 0.95);
  }
}

// ------------------------------------------------------------------ Line chart
export class LineChart {
  /**
   * Single-series live chart (one value axis per chart by design).
   * @param {HTMLCanvasElement} canvas
   * @param {{label:string, unit:string, windowMs?:number, decimals?:number, min?:number, max?:number}} o
   */
  constructor(canvas, o) {
    this.c = canvas; this.o = { windowMs: 60000, decimals: 1, ...o }; this.data = []; this.hoverX = null; this.fixed = null;
    canvas.addEventListener('mousemove', (e) => { const r = canvas.getBoundingClientRect(); this.hoverX = e.clientX - r.left; this.draw(); });
    canvas.addEventListener('mouseleave', () => { this.hoverX = null; this.draw(); });
  }
  /** Replace the whole series (for replaying historical logs). */
  setData(points) { this.fixed = points; this.data = points; this.draw(); }
  setUnsupported(flag) { this.unsupported = flag; this.draw(); }
  push(t, v) {
    this.data.push({ t, v });
    const cut = t - this.o.windowMs;
    while (this.data.length && this.data[0].t < cut) this.data.shift();
  }

  draw() {
    const { ctx, w, h } = fitCanvas(this.c);
    ctx.clearRect(0, 0, w, h);
    const pad = { l: 46, r: 12, t: 26, b: 22 };
    const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
    const d = this.data;
    ctx.fillStyle = css('--text-primary');
    ctx.font = '600 12px system-ui';
    ctx.textAlign = 'left';
    ctx.fillText(`${this.o.label}${this.o.unit ? ` (${this.o.unit})` : ''}`, pad.l, 15);
    if (d.length) {
      ctx.textAlign = 'right';
      ctx.fillStyle = css('--text-primary');
      ctx.font = '600 12px ui-monospace, monospace';
      ctx.fillText(d.at(-1).v.toFixed(this.o.decimals), w - pad.r, 15);
    }
    if (d.length < 2) {
      ctx.fillStyle = css('--text-secondary'); ctx.font = '12px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(this.unsupported ? 'Not supported by this vehicle' : d.length ? 'Collecting…' : 'Waiting for data', pad.l + pw / 2, pad.t + ph / 2);
      return;
    }
    const tMin = this.fixed ? d[0].t : Math.max(d[0].t, d.at(-1).t - this.o.windowMs), tMax = d.at(-1).t;
    let vMin = Math.min(...d.map((p) => p.v)), vMax = Math.max(...d.map((p) => p.v));
    if (this.o.min != null) vMin = Math.min(vMin, this.o.min);
    if (this.o.max != null) vMax = Math.max(vMax, this.o.max);
    if (vMax - vMin < 1e-6) { vMax += 1; vMin -= 1; }
    const span = vMax - vMin; vMin -= span * 0.08; vMax += span * 0.08;
    const X = (t) => pad.l + ((t - tMin) / (tMax - tMin || 1)) * pw;
    const Y = (v) => pad.t + ph - ((v - vMin) / (vMax - vMin)) * ph;

    // recessive grid: 3 horizontal lines with labels
    ctx.strokeStyle = css('--grid'); ctx.lineWidth = 1;
    ctx.fillStyle = css('--text-secondary'); ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'right';
    for (let i = 0; i <= 2; i++) {
      const v = vMin + ((vMax - vMin) * i) / 2, y = Y(v);
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
      ctx.fillText(Math.abs(v) >= 1000 ? v.toFixed(0) : v.toFixed(Math.min(2, this.o.decimals)), pad.l - 6, y + 3);
    }
    ctx.textAlign = 'left';
    ctx.fillText(this.fixed ? new Date(tMin).toLocaleTimeString() : `-${Math.round((tMax - tMin) / 1000)} s`, pad.l, h - 6);
    ctx.textAlign = 'right';
    ctx.fillText(this.fixed ? new Date(tMax).toLocaleTimeString() : 'now', w - pad.r, h - 6);

    // series: 2px line
    ctx.strokeStyle = css('--series-1'); ctx.lineWidth = 2; ctx.lineJoin = 'round';
    ctx.beginPath();
    d.forEach((p, i) => { if (p.t < tMin) return; const x = X(p.t), y = Y(p.v); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();

    // hover crosshair + tooltip
    if (this.hoverX != null && this.hoverX >= pad.l && this.hoverX <= w - pad.r) {
      const t = tMin + ((this.hoverX - pad.l) / pw) * (tMax - tMin);
      let best = d[0];
      for (const p of d) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
      const x = X(best.t), y = Y(best.v);
      ctx.strokeStyle = css('--text-secondary'); ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, pad.t + ph); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = css('--series-1'); ctx.strokeStyle = css('--panel'); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const label = `${best.v.toFixed(this.o.decimals)} ${this.o.unit}  ·  ${new Date(best.t).toLocaleTimeString()}`;
      ctx.font = '11px system-ui';
      const tw = ctx.measureText(label).width + 12;
      const bx = Math.min(w - pad.r - tw, Math.max(pad.l, x + 8));
      ctx.fillStyle = css('--tooltip-bg'); ctx.fillRect(bx, pad.t + 2, tw, 20);
      ctx.fillStyle = css('--text-primary'); ctx.textAlign = 'left'; ctx.fillText(label, bx + 6, pad.t + 16);
    }
  }
}
