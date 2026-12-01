/* ===================================================================== charts: a small SVG toolkit */
const Tip = {
  el: null,
  show(html, x, y) {
    const el = this.el || (this.el = $("#tip"));
    el.innerHTML = html; el.hidden = false;
    const r = el.getBoundingClientRect();
    let L = x + 16, T = y + 14;
    if (L + r.width > innerWidth - 8) L = x - r.width - 16;
    if (T + r.height > innerHeight - 8) T = y - r.height - 14;
    el.style.left = Math.max(8, L) + "px"; el.style.top = Math.max(8, T) + "px";
  },
  hide() { if (this.el) this.el.hidden = true; },
};
function niceTicks(lo, hi, n = 5) {
  const span = hi - lo || 1, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0))), err = step0 / mag;
  const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
  const t = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) t.push(+v.toFixed(10));
  return t;
}
const lin = (d0, d1, r0, r1) => { const k = (r1 - r0) / ((d1 - d0) || 1); const f = (v) => r0 + (v - d0) * k; f.inv = (p) => d0 + (p - r0) / k; return f; };
const P = (v) => Math.round(v * 10) / 10;
function pathD(pts) {
  let d = "", pen = false;
  for (const p of pts) {
    if (!p || p[1] == null || !Number.isFinite(p[1])) { pen = false; continue; }
    d += (pen ? "L" : "M") + P(p[0]) + " " + P(p[1]); pen = true;
  }
  return d;
}
function bandD(xs, lo, hi) {
  let d = "";
  for (let i = 0; i < xs.length; i++) d += (i ? "L" : "M") + P(xs[i]) + " " + P(hi[i]);
  for (let i = xs.length - 1; i >= 0; i--) d += "L" + P(xs[i]) + " " + P(lo[i]);
  return d + "Z";
}
const Charts = {
  list: new Map(), ro: null,
  add(el, fn) {
    this.list.set(el, fn);
    if (!this.ro) this.ro = new ResizeObserver((ents) => {
      for (const e of ents) { const f = this.list.get(e.target); if (f && e.contentRect.width > 0) requestAnimationFrame(() => f()); }
    });
    this.ro.observe(el);
    if (el.clientWidth) fn();
  },
  redrawAll() { for (const [el, f] of this.list) if (el.clientWidth) f(); },
};
function legendHTML(items) {
  return items.map(([label, color, kind]) =>
    `<span><i class="${kind || ""}" style="background:${color};color:${color}"></i>${esc(label)}</span>`).join("");
}
function spark(values, w, h, color, o = {}) {
  const v = values.filter((x) => x != null);
  if (!v.length) return "";
  const lo = o.min ?? Math.min(...v), hi = o.max ?? Math.max(...v);
  const X = lin(0, values.length - 1, 1, w - 1), Y = lin(lo, hi === lo ? lo + 1 : hi, h - 2, 2);
  const pts = values.map((y, i) => [X(i), y == null ? null : Y(y)]);
  const area = o.area ? `<path d="${pathD(pts)}L${P(X(values.length - 1))} ${h}L${P(X(0))} ${h}Z" style="fill:${color};opacity:.14"/>` : "";
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="width:100%;height:${h}px">${area}
    <path d="${pathD(pts)}" style="fill:none;stroke:${color};stroke-width:${o.width || 1.6};vector-effect:non-scaling-stroke"/></svg>`;
}

/* ---------- XY line chart with hover crosshair */
function lineChart(el, o) {
  const W = el.clientWidth, H = el.clientHeight;
  if (!W) return;
  const m = Object.assign({ l: 48, r: 16, t: 14, b: 36 }, o.margin || {});
  const xs = o.x, n = xs.length;
  const all = o.series.flatMap((s) => s.y.filter((v) => v != null));
  if (o.band) all.push(...o.band.hi, ...o.band.lo);
  const yMin = o.yMin ?? Math.min(0, ...all), yMax = o.yMax ?? Math.max(...all) * 1.08;
  const X = lin(o.xMin ?? xs[0], o.xMax ?? xs[n - 1], m.l, W - m.r), Y = lin(yMin, yMax, H - m.b, m.t);
  const yt = o.yTicks || niceTicks(yMin, yMax, o.nY || 5), xt = o.xTicks || xs;
  const yf = o.yFmt || ((v) => fmt(v)), xf = o.xFmt || ((v) => v);
  let g = `<g class="ax">`;
  for (const v of yt) g += `<line class="${v === 0 ? "gl0" : "gl"}" x1="${m.l}" x2="${W - m.r}" y1="${P(Y(v))}" y2="${P(Y(v))}"/><text x="${m.l - 8}" y="${P(Y(v)) + 4}" text-anchor="end">${yf(v)}</text>`;
  for (const v of xt) g += `<text x="${P(X(v))}" y="${H - m.b + 18}" text-anchor="middle">${xf(v)}</text>`;
  g += `</g>`;
  if (o.xTitle) g += `<text class="ax-title" x="${(m.l + W - m.r) / 2}" y="${H - 3}" text-anchor="middle">${o.xTitle}</text>`;
  if (o.yTitle) g += `<text class="ax-title" transform="translate(12 ${(m.t + H - m.b) / 2}) rotate(-90)" text-anchor="middle">${o.yTitle}</text>`;
  for (const r of o.refLines || []) {
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${P(Y(r.y))}" y2="${P(Y(r.y))}" style="stroke:${r.color};stroke-width:1.5;stroke-dasharray:${r.dash || "5 4"}"/>`;
    if (r.label) g += `<text x="${W - m.r - 4}" y="${P(Y(r.y)) - 6}" text-anchor="end" style="fill:${r.color};font-size:12px;font-family:var(--font-display);letter-spacing:.06em">${r.label}</text>`;
  }
  if (o.band) g += `<path d="${bandD(xs.map(X), o.band.lo.map(Y), o.band.hi.map(Y))}" style="fill:${o.band.color}"/>`;
  for (const s of o.series) {
    const op = s.opacity ?? 1;
    g += `<path d="${pathD(xs.map((x, i) => [X(x), s.y[i] == null ? null : Y(s.y[i])]))}" style="fill:none;stroke:${s.color};stroke-width:${s.width || 2};opacity:${op};stroke-dasharray:${s.dash || "none"};stroke-linejoin:round"/>`;
    if (s.dots) for (let i = 0; i < n; i++) if (s.y[i] != null) g += `<circle cx="${P(X(xs[i]))}" cy="${P(Y(s.y[i]))}" r="${s.r || 3.2}" style="fill:${s.color};opacity:${op};stroke:var(--panel);stroke-width:1.5"/>`;
    if (s.endLabel) { const i = n - 1; g += `<text x="${P(X(xs[i])) + 6}" y="${P(Y(s.y[i])) + 4}" style="fill:var(--ink-2);font-size:12px">${s.endLabel}</text>`; }
  }
  for (const p of o.points || []) {
    g += `<circle cx="${P(X(p.x))}" cy="${P(Y(p.y))}" r="${p.r || 6}" style="fill:${p.fill || p.color};stroke:${p.color};stroke-width:2"/>`;
    if (p.label) g += `<text x="${P(X(p.x)) + (p.dx ?? 10)}" y="${P(Y(p.y)) + (p.dy ?? -8)}" style="fill:var(--ink);font-size:12.5px;font-weight:600" text-anchor="${p.anchor || "start"}">${p.label}</text>`;
  }
  g += `<g class="hov"></g><rect class="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" style="fill:transparent"/>`;
  el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(o.label || "chart")}">${g}</svg>`;
  el._st = { o, X, Y, m, W, H };
  if (!el._hov && o.hover !== false) {
    el._hov = true;
    el.addEventListener("pointermove", (ev) => {
      const st = el._st; if (!st) return;
      const r = el.getBoundingClientRect(), px = ev.clientX - r.left;
      const xs2 = st.o.x; let best = 0, bd = 1e9;
      for (let i = 0; i < xs2.length; i++) { const d = Math.abs(st.X(xs2[i]) - px); if (d < bd) { bd = d; best = i; } }
      const hov = $(".hov", el); if (!hov) return;
      const xx = P(st.X(xs2[best]));
      let h = `<line class="cross" x1="${xx}" x2="${xx}" y1="${st.m.t}" y2="${st.H - st.m.b}"/>`;
      let rows = "";
      for (const s of st.o.series) {
        const v = s.y[best]; if (v == null || s.noTip) continue;
        h += `<circle cx="${xx}" cy="${P(st.Y(v))}" r="4" style="fill:${s.color};stroke:var(--panel);stroke-width:2"/>`;
        rows += `<div class="r"><span><i style="background:${s.color}"></i>${esc(s.name)}</span><b>${(st.o.tipFmt || st.o.yFmt || fmt)(v)}</b></div>`;
      }
      hov.innerHTML = h;
      Tip.show(`<div class="t">${(st.o.tipTitle || st.o.xFmt || ((v) => v))(xs2[best])}</div>${rows}`, ev.clientX, ev.clientY);
    });
    el.addEventListener("pointerleave", () => { const hov = $(".hov", el); if (hov) hov.innerHTML = ""; Tip.hide(); });
  }
}

/* ---------- vertical grouped bars */
function barChart(el, o) {
  const W = el.clientWidth, H = el.clientHeight;
  if (!W) return;
  const m = Object.assign({ l: 46, r: 12, t: 22, b: 40 }, o.margin || {});
  const cats = o.cats, ns = o.series.length;
  const vals = o.series.flatMap((s) => s.values);
  const yMin = o.yMin ?? Math.min(0, ...vals), yMax = o.yMax ?? Math.max(0, ...vals) * 1.12;
  const Y = lin(yMin, yMax, H - m.b, m.t), cw = (W - m.l - m.r) / cats.length;
  const gw = cw * (o.groupW || 0.72), bw = gw / ns;
  const vf = o.valueFmt || ((v) => fmt(v, 1));
  let g = `<g class="ax">`;
  for (const v of o.yTicks || niceTicks(yMin, yMax, 4)) g += `<line class="${v === 0 ? "gl0" : "gl"}" x1="${m.l}" x2="${W - m.r}" y1="${P(Y(v))}" y2="${P(Y(v))}"/><text x="${m.l - 8}" y="${P(Y(v)) + 4}" text-anchor="end">${(o.yFmt || fmt)(v)}</text>`;
  g += `</g>`;
  if (o.yTitle) g += `<text class="ax-title" transform="translate(12 ${(m.t + H - m.b) / 2}) rotate(-90)" text-anchor="middle">${o.yTitle}</text>`;
  cats.forEach((c, i) => {
    const x0 = m.l + i * cw + (cw - gw) / 2;
    o.series.forEach((s, j) => {
      const v = s.values[i]; if (v == null) return;
      const y0 = Y(Math.max(0, Math.min(v, yMax))), y1 = Y(Math.max(yMin, Math.min(0, v)));
      const x = x0 + j * bw + 1, w = Math.max(1, bw - 2);
      const col = s.colors ? s.colors[i] : s.color;
      g += `<rect x="${P(x)}" y="${P(Math.min(y0, y1))}" width="${P(w)}" height="${P(Math.max(1, Math.abs(y1 - y0)))}" rx="3" style="fill:${col};opacity:${s.opacity ?? 1}"
        data-tip="${esc(`<div class='t'>${c}</div><div class='r'><span><i style='background:${col}'></i>${s.name}</span><b>${vf(v)}</b></div>`)}"/>`;
      if (o.labels !== false) {
        const ly = v >= 0 ? Y(Math.min(v, yMax)) - 6 : Y(Math.max(v, yMin)) + 14;
        g += `<text x="${P(x + w / 2)}" y="${P(ly)}" text-anchor="middle" class="lab-b" style="font-size:${o.labelSize || 11.5}px">${vf(v)}</text>`;
      }
    });
    const lines = String(c).split("\n");
    if (!o.catEvery || i % o.catEvery === 0) lines.forEach((ln, li) => { g += `<text x="${P(m.l + i * cw + cw / 2)}" y="${H - m.b + 18 + li * 14}" text-anchor="middle" class="lab">${esc(ln)}</text>`; });
  });
  el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(o.label || "bar chart")}">${g}</svg>`;
  bindRectTips(el);
}

/* ---------- horizontal bars (sorted lists, diverging around zero) */
function hbarChart(el, o) {
  const W = el.clientWidth;
  if (!W) return;
  const rowH = o.rowH || 24, n = o.cats.length;
  const m = Object.assign({ l: o.labelW || 190, r: 54, t: 6, b: 6 }, o.margin || {});
  const H = m.t + m.b + n * rowH;
  el.style.height = H + "px";
  const lo = o.xMin ?? Math.min(0, ...o.values), hi = o.xMax ?? Math.max(0, ...o.values);
  const X = lin(lo, hi, m.l, W - m.r);
  const vf = o.fmt || ((v) => fmt(v, 2));
  let g = `<line class="gl0" x1="${P(X(0))}" x2="${P(X(0))}" y1="${m.t}" y2="${H - m.b}"/>`;
  o.cats.forEach((c, i) => {
    const v = o.values[i], y = m.t + i * rowH, bh = rowH * 0.62, col = o.colors ? o.colors[i] : o.color;
    const x0 = X(Math.min(0, v)), x1 = X(Math.max(0, v));
    const sel = o.selected === c ? ' style="font-weight:700;fill:var(--ink)"' : "";
    g += `<g class="hb" data-cat="${esc(c)}" style="cursor:${o.onClick ? "pointer" : "default"}">
      <rect x="0" y="${P(y)}" width="${W}" height="${rowH}" style="fill:transparent"/>
      <text x="${m.l - 10}" y="${P(y + rowH / 2 + 4)}" text-anchor="end" class="lab"${sel}>${esc(c)}</text>
      <rect x="${P(x0)}" y="${P(y + (rowH - bh) / 2)}" width="${P(Math.max(1.5, x1 - x0))}" height="${P(bh)}" rx="3" style="fill:${col}"
        data-tip="${esc(`<div class='t'>${c}</div><b>${vf(v)}</b>${o.tipExtra ? " " + o.tipExtra(i) : ""}`)}"/>
      <text x="${P(v >= 0 || x0 - m.l < 44 ? Math.max(x1, X(0)) + 6 : x0 - 6)}" y="${P(y + rowH / 2 + 4)}" text-anchor="${v >= 0 || x0 - m.l < 44 ? "start" : "end"}" class="lab-b">${vf(v)}</text></g>`;
  });
  el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(o.label || "bar chart")}">${g}</svg>`;
  bindRectTips(el);
  if (o.onClick && !el._click) {
    el._click = true;
    el.addEventListener("click", (ev) => { const gg = ev.target.closest(".hb"); if (gg) el._onClick(gg.dataset.cat); });
  }
  el._onClick = o.onClick;
}
function bindRectTips(el) {
  if (el._tips) return;
  el._tips = true;
  el.addEventListener("pointermove", (ev) => { const t = ev.target.closest("[data-tip]"); if (t) Tip.show(t.dataset.tip, ev.clientX, ev.clientY); else Tip.hide(); });
  el.addEventListener("pointerleave", () => Tip.hide());
}
