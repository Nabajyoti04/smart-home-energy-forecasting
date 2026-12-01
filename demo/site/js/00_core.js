/* ===================================================================== core: data, state, helpers */
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const DATA = JSON.parse(document.getElementById("data").textContent);
const META = DATA.meta, SER = DATA.series;
const N = META.n, FO = META.first_origin, HZ = 6;
const PROB = ["Gradient boosting", "LSTM", "Transformer"];
const MODELS = DATA.models;
const LIVE = PROB;                                    // models selectable in the replay
const SHORT = { "Gradient boosting": "Boosting", "LSTM": "LSTM", "Transformer": "Transformer", "Random forest": "Random forest",
  "Ridge": "Ridge", "Persistence": "Persistence", "Daily profile": "Daily profile", "Seasonal naive": "Seasonal naive" };
const MVAR = { "Gradient boosting": "--m-gbm", "LSTM": "--m-lstm", "Transformer": "--m-tf", "Random forest": "--m-rf",
  "Ridge": "--m-ridge", "Persistence": "--m-pers", "Daily profile": "--m-prof", "Seasonal naive": "--m-seas" };
const MDASH = { "Daily profile": "6 4", "Seasonal naive": "2 3" };
const MDESC = {
  "Gradient boosting": "Histogram gradient boosting on 69 inputs, one model per step and quantile (18 models).",
  "LSTM": "Two LSTM layers of 64 units reading the last 24 h of 32 channels, ensemble of 5 seeds.",
  "Transformer": "Two pre-norm encoder layers, width 64, 4 heads, reading the last 12 h, ensemble of 5 seeds.",
  "Random forest": "Random forest on the same 69 inputs; predicts the mean.",
  "Ridge": "Linear model on the 69 inputs (log energy, alpha 1000).",
  "Persistence": "Repeat the last reading for the whole hour.",
  "Daily profile": "Average for that 10-minute slot, weekday or weekend.",
  "Seasonal naive": "The value at the same time yesterday.",
};
const mcol = (m) => `var(${MVAR[m]})`;
const cssv = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const EVT = DATA.event_thr, ATHR = DATA.alert_thr;
const MET = Object.fromEntries(DATA.metrics.map((r) => [r.model, r]));
const ALR = Object.fromEntries(DATA.alerts.map((r) => [r.model, r]));

/* ---------- forecasts: Uint16 tenths of Wh; [origin][step][q10,q50,q90] or [origin][step] */
function decodeU16(b64) {
  const bin = atob(b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Uint16Array(u8.buffer);
}
const FC = {};
for (const m of MODELS) FC[m] = { nq: DATA.fc[m].q, a: decodeU16(DATA.fc[m].b64) };
const hasRange = (m) => FC[m].nq === 3;
function q(m, k, h, j = 1) {
  const f = FC[m];
  return f.nq === 3 ? f.a[(k * HZ + h) * 3 + j] / 10 : f.a[k * HZ + h] / 10;
}
const HOUR = {};
for (const m of MODELS) {
  const lo = new Float64Array(N), md = new Float64Array(N), hi = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    let a = 0, b = 0, c = 0;
    for (let h = 0; h < HZ; h++) { b += q(m, k, h, 1); if (hasRange(m)) { a += q(m, k, h, 0); c += q(m, k, h, 2); } }
    lo[k] = a; md[k] = b; hi[k] = c;
  }
  HOUR[m] = { lo, md, hi };
}
const E = SER.energy;
const sIdx = (k) => FO + k;
const YH = new Float64Array(N);                       // actual energy of the coming hour at origin k
for (let k = 0; k < N; k++) { let s = 0; for (let h = 1; h <= HZ; h++) s += E[sIdx(k) + h]; YH[k] = s; }
const yAt = (k, h) => E[sIdx(k) + h + 1];             // actual value forecast by step h (0-based)

/* ---------- time */
const T0 = Date.parse(META.t0 + "Z");
const timeAt = (s) => new Date(T0 + s * 600000);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS_L = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n) => String(n).padStart(2, "0");
const hhmm = (d) => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
const dayLabel = (d) => `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
const dateLabel = (d) => `${dayLabel(d)} 2016`;
const slotOf = (d) => d.getUTCHours() * 6 + Math.floor(d.getUTCMinutes() / 10);
const isWeekend = (d) => d.getUTCDay() === 0 || d.getUTCDay() === 6;
const kOfTime = (ms) => Math.round((ms - T0) / 600000) - FO;    // origin whose last reading is at ms

/* ---------- numbers */
const fmt = (x, d = 0) => (x == null || Number.isNaN(x) ? "–" :
  Number(x).toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d }).replace("-", "−"));
const pct = (x, d = 0) => `${fmt(x * 100, d)} %`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ---------- persistent per-viewer settings (best effort) */
const store = {
  get(k, d) { try { const v = localStorage.getItem("shem:" + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("shem:" + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
};

/* ---------- app state + tiny event bus */
const S = {
  k: clamp(META.start_k, 0, N - 1), model: "Gradient boosting", playing: false, speed: 4, startK: 0,
  view: "overview", room: null, heat: "temp", win: 144, compare: false,
  quality: store.get("quality", "high"), sound: store.get("sound", false),
  tariff: store.get("tariff", 8), currency: store.get("currency", "₹"),
};
const bus = {
  fns: {},
  on(e, f) { (this.fns[e] = this.fns[e] || []).push(f); },
  emit(e, ...a) { for (const f of this.fns[e] || []) { try { f(...a); } catch (err) { console.error(err); } } },
};
function setK(k, reason) {
  k = clamp(Math.round(k), 0, N - 1);
  if (k === S.k && reason !== "force") return;
  const prev = S.k; S.k = k;
  if (reason !== "play") S.startK = Math.min(S.startK, k);
  bus.emit("tick", prev, reason);
}

/* ---------- icons (24px stroke set) */
const ICON = {
  play: '<path fill="currentColor" stroke="none" d="M7.5 4.6v14.8a.8.8 0 0 0 1.2.7l12-7.4a.8.8 0 0 0 0-1.4l-12-7.4a.8.8 0 0 0-1.2.7z"/>',
  pause: '<rect fill="currentColor" stroke="none" x="6" y="4.5" width="4.2" height="15" rx="1"/><rect fill="currentColor" stroke="none" x="13.8" y="4.5" width="4.2" height="15" rx="1"/>',
  skip: '<path d="M5 5.5v13l9.5-6.5z"/><path d="M18.5 5.5v13"/>',
  gauge: '<path d="M3.5 15.5a8.5 8.5 0 1 1 17 0"/><path d="M12 15.5l4.2-5.2"/><circle cx="12" cy="15.5" r="1.3"/>',
  cube: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  chart: '<path d="M4 19.5h16"/><path d="M4 15.5l4-5 4 3 4-6 4 4"/>',
  bars: '<path d="M5 20V11M10 20V5M15 20v-7M20 20V9"/>',
  wifi: '<path d="M2.5 9a14 14 0 0 1 19 0"/><path d="M5.5 12.5a9.5 9.5 0 0 1 13 0"/><path d="M8.8 15.8a4.8 4.8 0 0 1 6.4 0"/><circle cx="12" cy="19" r="1"/>',
  cloud: '<path d="M7 18.5h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 10.9 3.8 3.8 0 0 0 7 18.5z"/>',
  alert: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17v.4"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".9"/>',
  rotate: '<path d="M4 12a8 8 0 1 0 2.5-5.8"/><path d="M4 4v4h4"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20.5h7M10 17h4"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  scale: '<path d="M12 4v16M7.5 20h9M5 8h14M5 8l-2.6 6a3 3 0 0 0 5.2 0zM19 8l-2.6 6a3 3 0 0 0 5.2 0z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  dots: '<path d="M3.5 3.5v17h17"/><circle cx="8" cy="15" r="1.3"/><circle cx="11.5" cy="11" r="1.3"/><circle cx="15" cy="12.5" r="1.3"/><circle cx="18" cy="6.5" r="1.3"/>',
  layers: '<path d="M12 4 3 9l9 5 9-5z"/><path d="M3 14l9 5 9-5"/>',
  shuffle: '<path d="M3 7.5h3.5a5 5 0 0 1 4 2l3 4a5 5 0 0 0 4 2H21"/><path d="M3 16.5h3.5a5 5 0 0 0 3-1M14.5 8.5a5 5 0 0 1 3-1H21"/><path d="M18.5 5 21 7.5 18.5 10M18.5 13 21 15.5 18.5 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  home: '<path d="M4 11 12 4l8 7v8.5a.5.5 0 0 1-.5.5H15v-6H9v6H4.5a.5.5 0 0 1-.5-.5z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3 4.5V9h4.5M12 8v4l2.5 2"/>',
  bolt: '<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  brain: '<circle cx="5" cy="6" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M6.6 7.3l3.8 3.4M6.6 16.7l3.8-3.4M13.6 10.7l3.8-3.4M13.6 13.3l3.8 3.4"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  zap: '<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>',
  terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M7 9.5l3 2.5-3 2.5M12.5 15h4.5"/>',
  flow: '<rect x="3" y="4" width="6" height="5" rx="1"/><rect x="15" y="15" width="6" height="5" rx="1"/><path d="M6 9v4a2 2 0 0 0 2 2h7"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.4"/>',
  database: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5"/>',
  max: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h4M12 17h8"/><circle cx="15" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .9-1 1.6v.4M12 16.8v.4"/>',
  keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.5M10.5 10h.5M14 10h.5M17 10h.5M7.5 14h9"/>',
  check: '<path d="M5 12.5 10 17l9-10"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  thermo: '<path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z"/><path d="M12 9v7"/>',
  drop: '<path d="M12 3.5s-6 6.5-6 10.5a6 6 0 0 0 12 0c0-4-6-10.5-6-10.5z"/>',
  wind: '<path d="M3 9h11a3 3 0 1 0-3-3M3 15h15a3 3 0 1 1-3 3M3 12h7"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  press: '<circle cx="12" cy="12" r="8.5"/><path d="M12 12l4-4M12 6v1.2M18 12h-1.2M6 12h1.2"/>',
  mist: '<path d="M4 8.5h16M4 12.5h16M6.5 16.5h11"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  sound: '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 20.5 20.5"/>',
  shield: '<path d="M12 3 5 6v5.5c0 4.2 2.9 7.9 7 9.5 4.1-1.6 7-5.3 7-9.5V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>',
  dew: '<path d="M8 3.5s-4 4.4-4 7.1a4 4 0 0 0 8 0C12 7.9 8 3.5 8 3.5z"/><path d="M17 10.5s-3 3.3-3 5.3a3 3 0 0 0 6 0c0-2-3-5.3-3-5.3z"/>',
};
const icon = (n, cls = "") => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[n] || ""}</svg>`;
function hydrateIcons(root = document) {
  for (const el of $$("[data-icon]", root)) {
    if (el.dataset.iconDone) continue;
    el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon));
    el.dataset.iconDone = "1";
  }
}

/* ---------- colour ramps (CSS colours resolved at call time) */
function hexToRgb(h) { h = h.replace("#", ""); if (h.length === 3) h = h.split("").map((c) => c + c).join(""); const n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function mix(a, b, t) { const A = hexToRgb(a), B = hexToRgb(b); return `rgb(${A.map((v, i) => Math.round(lerp(v, B[i], t))).join(",")})`; }
function tempColor(T) {                                // diverging: cold blue, neutral grey at 21 C, warm red
  const t = clamp((T - 21) / 5, -1, 1);
  return t < 0 ? mix(cssv("--mid"), cssv("--cold"), -t) : mix(cssv("--mid"), cssv("--warm"), t);
}
function rhColor(RH) { return mix(cssv("--dry"), cssv("--wet"), clamp((RH - 30) / 30, 0, 1)); }   // sequential
