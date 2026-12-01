/* ===================================================================== shell: routing, replay transport, overlays */
const VIEWS = ["overview", "monitor", "twin", "models", "sensors", "how", "about"];
const SPEEDS = [[1, "10 min/s"], [4, "40 min/s"], [12, "2 h/s"], [36, "6 h/s"]];
const inited = {};
const viewInit = {};          // view name -> function, run once on first show
const viewShow = {};          // view name -> function, run on every show

function route() {
  const name = location.hash.slice(1);
  if (name && !VIEWS.includes(name)) return;           // e.g. #main from the skip link
  const v = name || "overview";
  const changed = v !== S.view || !inited[v];
  S.view = v;
  for (const sec of $$("main > .view")) sec.hidden = sec.dataset.view !== v;
  for (const a of $$(".nav a")) a.toggleAttribute("aria-current", a.dataset.view === v), a.dataset.view === v && a.setAttribute("aria-current", "page");
  if (!inited[v]) { inited[v] = true; if (viewInit[v]) viewInit[v](); }
  if (viewShow[v]) viewShow[v]();
  bus.emit("view", v);
  if (changed) window.scrollTo({ top: 0, behavior: "auto" });
}
function go(v) { if (location.hash !== "#" + v) location.hash = v; else route(); }

/* ---------- transport */
function buildTransport() {
  $("#scrub").max = N - 1;
  $("#speeds").innerHTML = SPEEDS.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${v === S.speed}">${t}</button>`).join("");
  $("#speeds").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; S.speed = +b.dataset.v; syncSegs(); });
  $("#modelSeg").innerHTML = LIVE.map((m) => `<button type="button" data-m="${m}" aria-pressed="${m === S.model}"><span class="sw" style="background:${mcol(m)}"></span>${SHORT[m]}</button>`).join("");
  $("#modelSeg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setModel(b.dataset.m); });
  $("#play").addEventListener("click", () => (S.playing ? pause() : play()));
  $("#scrub").addEventListener("input", (e) => setK(+e.target.value, "scrub"));
  $("#nextPeak").innerHTML = `${icon("skip")}Next peak hour`;
  $("#nextPeak").addEventListener("click", nextPeak);
  Charts.add($("#scrubWrap"), drawWave);
  updatePlayBtn();
}
function syncSegs() {
  for (const b of $$("#speeds button")) b.setAttribute("aria-pressed", +b.dataset.v === S.speed);
  for (const b of $$("#modelSeg button")) b.setAttribute("aria-pressed", b.dataset.m === S.model);
}
function setModel(m) { if (!LIVE.includes(m) || m === S.model) return; S.model = m; syncSegs(); bus.emit("model"); bus.emit("tick", S.k, "model"); }
function updatePlayBtn() {
  $("#play").innerHTML = icon(S.playing ? "pause" : "play");
  $("#play").setAttribute("aria-label", S.playing ? "Pause the replay" : "Play the replay");
}
let audioCtx = null;
function play() {
  if (S.k >= N - 1) setK(0, "scrub");
  S.playing = true; updatePlayBtn();
  if (S.sound && !audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audioCtx = null; } }
}
function pause() { S.playing = false; updatePlayBtn(); }
function nextPeak() {
  for (let k = S.k + 4; k < N; k++) {
    if (YH[k] >= EVT && YH[k - 1] < EVT) { setK(k - 3, "jump"); return; }
  }
  toast("No more peak hours", "That was the last peak hour of the test weeks.", "info");
}
const waveData = (() => {                                  // energy at each origin, for the timeline strip
  const v = new Float32Array(N); for (let k = 0; k < N; k++) v[k] = E[sIdx(k)]; return v;
})();
function drawWave() {
  const el = $("#wave"), W = $("#scrubWrap").clientWidth, H = 46;
  if (!W) return;
  const X = lin(0, N - 1, 0, W), Y = lin(0, 900, H - 2, 12);
  const buckets = Math.max(50, Math.floor(W / 2));
  let d = `M0 ${H}`;
  for (let b = 0; b < buckets; b++) {
    const a = Math.floor((b * N) / buckets), z = Math.floor(((b + 1) * N) / buckets);
    let mx = 0; for (let k = a; k < z; k++) mx = Math.max(mx, waveData[k]);
    d += `L${P(X(a))} ${P(Y(Math.min(mx, 900)))}L${P(X(Math.max(a, z - 1)))} ${P(Y(Math.min(mx, 900)))}`;
  }
  d += `L${W} ${H}Z`;
  let days = "", peaks = "";
  for (let k = 0; k < N; k++) {
    const t = timeAt(sIdx(k));
    if (t.getUTCHours() === 0 && t.getUTCMinutes() === 0) {
      const x = P(X(k));
      days += `<line class="wave-day" x1="${x}" x2="${x}" y1="0" y2="${H}"/>`;
      const mon = t.getUTCDay() === 1;
      if (mon || W > 1100) days += `<text class="wave-lab" x="${x + 3}" y="10">${mon ? "Mon " : ""}${t.getUTCDate()}</text>`;
    }
    if (YH[k] >= EVT && (k === 0 || YH[k - 1] < EVT)) peaks += `<rect class="wave-peak" x="${P(X(k)) - 1}" y="${H - 5}" width="2.5" height="5" rx="1"/>`;
  }
  el.setAttribute("viewBox", `0 0 ${W} ${H}`);
  el.setAttribute("width", W); el.setAttribute("height", H);
  el.innerHTML = `<defs><clipPath id="wavePast"><rect id="wavePastR" x="0" y="0" width="${P(X(S.k))}" height="${H}"/></clipPath></defs>
    ${days}<path class="wave-area" d="${d}"/><path class="wave-past" d="${d}" clip-path="url(#wavePast)"/>${peaks}`;
  el._X = X;
}
function updateTransport() {
  const t = timeAt(sIdx(S.k));
  $("#clockDay").textContent = dateLabel(t);
  $("#clockTime").textContent = hhmm(t);
  $("#scrub").value = S.k;
  $("#scrub").setAttribute("aria-valuetext", `${dateLabel(t)} ${hhmm(t)}`);
  const r = $("#wavePastR"), X = $("#wave")._X;
  if (r && X) r.setAttribute("width", P(X(S.k)));
}

/* ---------- main loop: advances the replay and drives 3D frames */
let lastT = 0, acc = 0;
function loop(t) {
  const dt = Math.min(0.1, (t - (lastT || t)) / 1000); lastT = t;
  if (S.playing) {
    acc += dt * S.speed;
    const steps = Math.floor(acc);
    if (steps > 0) {
      acc -= steps;
      setK(S.k + steps, "play");
      if (S.k >= N - 1) pause();
    }
  } else acc = 0;
  bus.emit("frame", t, dt);
  requestAnimationFrame(loop);
}

/* ---------- alerts as toasts while playing */
let lastAlertK = -1;
bus.on("tick", (prev, reason) => {
  if (reason !== "play") return;
  const m = S.model;
  for (let k = prev + 1; k <= S.k; k++) {
    if (HOUR[m].md[k] >= ATHR[m] && HOUR[m].md[k - 1] < ATHR[m] && k - lastAlertK > 3) {
      lastAlertK = k;
      const t = timeAt(sIdx(k));
      const a = new Date(t.getTime()), b = new Date(t.getTime() + 3600000);
      toast("Peak hour expected", `${SHORT[m]} forecasts ${fmt(HOUR[m].md[k])} Wh for ${hhmm(a)}–${hhmm(b)}. Move flexible loads.`, "alert",
        EXP ? { label: "Why? See what is driving it", fn: () => { pause(); Explain.open(k); } } : null);
      beep();
      break;
    }
  }
});
function beep() {
  if (!S.sound || !audioCtx) return;
  try {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = "sine"; o.frequency.value = 880; g.gain.value = 0.0001;
    o.connect(g); g.connect(audioCtx.destination);
    const t = audioCtx.currentTime;
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.start(t); o.stop(t + 0.4);
  } catch (e) { /* audio unavailable */ }
}
function toast(title, body, ic = "info", action = null) {
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = `${icon(ic)}<div><b>${esc(title)}</b>${esc(body)}${action ? `<div style="margin-top:6px"><button class="linkbtn" type="button">${esc(action.label)}</button></div>` : ""}</div>`;
  if (action) el.querySelector(".linkbtn").addEventListener("click", () => { el.remove(); action.fn(); });
  if (ic !== "alert") el.querySelector(".ic").style.color = "var(--accent)";
  $("#toasts").appendChild(el);
  while ($("#toasts").children.length > 3) $("#toasts").firstElementChild.remove();
  setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 320); }, action ? 9000 : 5200);
}

/* ---------- theme */
function effectiveTheme() {
  const a = document.documentElement.getAttribute("data-theme");
  if (a === "light" || a === "dark") return a;
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
function setTheme(t) {
  if (t === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
  store.set("theme", t);
  $("#btnTheme").innerHTML = icon(effectiveTheme() === "dark" ? "sun" : "moon");
  bus.emit("theme");
}
function initTheme() {
  const t = store.get("theme", null);
  if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
  $("#btnTheme").innerHTML = icon(effectiveTheme() === "dark" ? "sun" : "moon");
  $("#btnTheme").addEventListener("click", () => setTheme(effectiveTheme() === "dark" ? "light" : "dark"));
  matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => { $("#btnTheme").innerHTML = icon(effectiveTheme() === "dark" ? "sun" : "moon"); bus.emit("theme"); });
  new MutationObserver(() => bus.emit("theme")).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}
bus.on("theme", () => requestAnimationFrame(() => Charts.redrawAll()));

/* ---------- full screen, settings, shortcuts */
function toggleFull() {
  try {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => toast("Full screen unavailable", "This viewer does not allow full screen. Try the browser's own full-screen key (F11).", "info"));
  } catch (e) { toast("Full screen unavailable", "Try the browser's own full-screen key (F11).", "info"); }
}
function closeOverlays() { for (const el of $$(".scrim, .drawer, .modal")) el.remove(); }
function overlay(html, cls) {
  closeOverlays();
  const scrim = document.createElement("div"); scrim.className = "scrim"; scrim.addEventListener("click", closeOverlays);
  const box = document.createElement("div"); box.className = cls; box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true");
  box.innerHTML = `<button class="close-x" type="button" aria-label="Close">${icon("x")}</button>` + html;
  box.querySelector(".close-x").addEventListener("click", closeOverlays);
  document.body.append(scrim, box);
  setTimeout(() => box.querySelector("button, input, select")?.focus(), 30);
  return box;
}
function openSettings() {
  const theme = store.get("theme", "auto") || "auto";
  const box = overlay(`<h2>Settings</h2>
    <div class="field"><span>Theme</span><div class="seg" id="setTheme">${[["dark", "Dark"], ["light", "Light"], ["auto", "Match system"]].map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${theme === v}">${t}</button>`).join("")}</div></div>
    <div class="field"><span>3D quality</span><div class="seg" id="setQ">${[["high", "High"], ["balanced", "Balanced"], ["low", "Low"]].map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${S.quality === v}">${t}</button>`).join("")}</div>
      <p>Use Low on a slow laptop or projector PC: no shadows and fewer pixels.</p></div>
    <div class="field"><span>Peak-hour alerts</span><label class="toggle"><input type="checkbox" id="setSound" ${S.sound ? "checked" : ""}>Play a chime when an alert fires</label></div>
    <div class="field"><label for="setTariff">Electricity tariff</label>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><div class="seg" id="setCur">${["₹", "€"].map((c) => `<button type="button" data-v="${c}" aria-pressed="${S.currency === c}">${c}</button>`).join("")}</div>
      <input type="number" id="setTariff" min="0" max="100" step="0.1" value="${S.tariff}"> <span class="muted">per kWh</span></div>
      <p>Only used for the cost estimate on the live monitor. Set your own tariff.</p></div>
    <div class="field"><span>Replay</span><p>The test weeks run from Saturday 7 May to Friday 27 May 2016 (${fmt(N)} forecasts). The replay opens half an hour before the first evening peak hour.</p></div>`, "drawer");
  box.querySelector("#setTheme").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; setTheme(b.dataset.v); for (const x of $$("#setTheme button")) x.setAttribute("aria-pressed", x === b); });
  box.querySelector("#setQ").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; S.quality = b.dataset.v; store.set("quality", S.quality); for (const x of $$("#setQ button")) x.setAttribute("aria-pressed", x === b); bus.emit("quality"); });
  box.querySelector("#setSound").addEventListener("change", (e) => { S.sound = e.target.checked; store.set("sound", S.sound); if (S.sound && !audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (er) { audioCtx = null; } } beep(); });
  box.querySelector("#setCur").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; S.currency = b.dataset.v; store.set("currency", S.currency); for (const x of $$("#setCur button")) x.setAttribute("aria-pressed", x === b); bus.emit("tick", S.k, "force"); });
  box.querySelector("#setTariff").addEventListener("input", (e) => { const v = parseFloat(e.target.value); if (v >= 0) { S.tariff = v; store.set("tariff", v); bus.emit("tick", S.k, "force"); } });
}
function openKeys() {
  const keys = [["Space", "Play or pause the replay"], ["← / →", "Step 10 minutes back or forward"], ["Shift + ← / →", "Step one hour"], ["N", "Jump to the next peak hour"],
    ["M", "Next model (Boosting, LSTM, Transformer)"], ["1 – 7", "Overview, Live monitor, 3D house, Models, Sensors, How it works, About"], ["T", "Light or dark theme"], ["F", "Full screen"], ["?", "This list"], ["Esc", "Close panels and the tour"]];
  overlay(`<h2>Keyboard shortcuts</h2><div class="keys">${keys.map(([k, t]) => `<kbd>${k}</kbd><span>${t}</span>`).join("")}</div>`, "modal");
}
function onKey(e) {
  const tag = (e.target.tagName || "").toLowerCase();
  if (tag === "input" && e.target.type !== "range" || tag === "textarea" || tag === "select" || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (k === "Escape") { closeOverlays(); Tour.end(); return; }
  if (tag === "input" && e.target.type === "range" && (k === "ArrowLeft" || k === "ArrowRight")) return;
  if (k === " " && (tag === "button" || tag === "a")) return;
  if (k === " ") { e.preventDefault(); S.playing ? pause() : play(); }
  else if (k === "ArrowRight") { e.preventDefault(); setK(S.k + (e.shiftKey ? 6 : 1), "step"); }
  else if (k === "ArrowLeft") { e.preventDefault(); setK(S.k - (e.shiftKey ? 6 : 1), "step"); }
  else if (k === "n" || k === "N") nextPeak();
  else if (k === "m" || k === "M") setModel(LIVE[(LIVE.indexOf(S.model) + 1) % LIVE.length]);
  else if (k === "t" || k === "T") setTheme(effectiveTheme() === "dark" ? "light" : "dark");
  else if (k === "f" || k === "F") toggleFull();
  else if (k === "?") openKeys();
  else if (/^[1-7]$/.test(k)) go(VIEWS[+k - 1]);
}

/* ---------- guided tour */
const Tour = {
  i: 0, ring: null, card: null,
  steps: [
    { view: "overview", sel: "#heroBox", t: "A live 3D model of the house", p: "The house is drawn from the sensor data: room colours, lit windows, sky and the glowing power line all follow the readings. Drag to orbit." },
    { view: "overview", sel: "#transport", t: "Replay the test weeks", p: "Press Play to replay 7 to 27 May 2016 at up to six hours per second, or drag the timeline. Red ticks mark peak hours." },
    { view: "monitor", sel: "#pGauge", t: "The forecast for the coming hour", p: "The needle is the forecast hourly total; the pale arc is its 80 % range. Past the alert threshold, the badge warns of a peak hour." },
    { view: "monitor", sel: "#pChart", t: "Forecast against reality", p: "The bright line is measured energy. The coloured line is what the model forecast an hour earlier, with its range. The fan on the right is the next hour." },
    { view: "monitor", sel: "#pNodes", t: "The ZigBee sensor network", p: "Nine nodes report temperature and humidity. Click one to fly to that room in the 3D house." },
    { view: "monitor", sel: "#pAlerts", t: "Why did an alert fire?", p: "Click Why? next to any alert to see what pushed the forecast up, which room was busy and whether a sensor was faulty." },
    { view: "twin", sel: "#twinBox", t: "The 3D house", p: "Colour the rooms by temperature, humidity or importance, lift the upper floor away, and click any room for its history." },
    { view: "models", sel: "#pTuner", t: "Tune the peak alerts yourself", p: "Move the threshold and watch precision, recall and F1 change for any of the eight models." },
    { view: "about", sel: "#view-about .grid", t: "About the project", p: "What the project does, the open dataset behind it (UCI, CC BY 4.0) and the papers it builds on." },
  ],
  start() { this.i = 0; this.show(); },
  end() { this.ring?.remove(); this.card?.remove(); this.ring = this.card = null; },
  show() {
    const st = this.steps[this.i];
    if (S.view !== st.view) go(st.view);
    setTimeout(() => {
      const target = $(st.sel); if (!target) return this.next();
      target.scrollIntoView({ block: "center", behavior: "auto" });
      requestAnimationFrame(() => this.place(target, st));
    }, 380);
  },
  place(target, st) {
    if (!this.ring) {
      this.ring = document.createElement("div"); this.ring.className = "tour-ring";
      this.card = document.createElement("div"); this.card.className = "tour-card"; this.card.setAttribute("role", "dialog");
      document.body.append(this.ring, this.card);
    }
    const r = target.getBoundingClientRect(), pad = 6;
    Object.assign(this.ring.style, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + pad * 2 + "px", height: r.height + pad * 2 + "px" });
    this.card.innerHTML = `<h3>${st.t}</h3><p>${st.p}</p><div class="row2"><span>${this.i + 1} / ${this.steps.length}</span>
      <div style="display:flex;gap:8px"><button class="btn" type="button" data-a="end">Close</button>${this.i ? '<button class="btn" type="button" data-a="back">Back</button>' : ""}
      <button class="btn primary" type="button" data-a="next">${this.i === this.steps.length - 1 ? "Finish" : "Next"}</button></div></div>`;
    this.card.onclick = (e) => { const a = e.target.closest("button")?.dataset.a; if (a === "end") this.end(); if (a === "back") { this.i--; this.show(); } if (a === "next") this.next(); };
    const cw = Math.min(360, innerWidth - 32), ch = this.card.offsetHeight || 180;
    let top = r.bottom + 14; if (top + ch > innerHeight - 10) top = Math.max(10, r.top - ch - 14);
    if (top < 10 || (r.height > innerHeight * 0.6)) top = Math.max(10, Math.min(innerHeight - ch - 10, r.top + 20));
    const left = clamp(r.left + r.width / 2 - cw / 2, 16, innerWidth - cw - 16);
    Object.assign(this.card.style, { left: left + "px", top: top + "px" });
    this.card.querySelector("[data-a=next]").focus();
  },
  next() { if (this.i >= this.steps.length - 1) return this.end(); this.i++; this.show(); },
};
window.addEventListener("resize", () => { if (Tour.ring) { const st = Tour.steps[Tour.i], t = $(st.sel); if (t) Tour.place(t, st); } });
window.addEventListener("scroll", () => { if (Tour.ring) { const st = Tour.steps[Tour.i], t = $(st.sel); if (t) Tour.place(t, st); } }, { passive: true });

function initShell() {
  initTheme();
  buildTransport();
  $("#btnTour").innerHTML = icon("help");
  $("#btnKeys").innerHTML = icon("keyboard");
  $("#btnFull").innerHTML = icon("max");
  $("#btnSettings").innerHTML = icon("settings");
  $("#btnTour").addEventListener("click", () => Tour.start());
  $("#btnKeys").addEventListener("click", openKeys);
  $("#btnFull").addEventListener("click", toggleFull);
  $("#btnSettings").addEventListener("click", openSettings);
  document.addEventListener("keydown", onKey);
  window.addEventListener("hashchange", route);
  bus.on("tick", updateTransport);
  hydrateIcons();
}
