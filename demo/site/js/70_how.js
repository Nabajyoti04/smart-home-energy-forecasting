/* ===================================================================== how it works */
function drawArch() {
  const el = $("#arch"), W = el.clientWidth; if (!W) return;
  const vertical = W < 760;
  const boxes = [
    ["wifi", "1  Sense", "9 ZigBee nodes", "XBee · ATmega328P · DHT-22", "every ~3.3 min"],
    ["cpu", "2  Collect", "Home gateway", "averages to 10 min, adds", "the meters and weather"],
    ["cloud", "3  Publish", "MQTT broker", "one topic per room", "and per meter"],
    ["brain", "4  Forecast", "Forecaster", "next 6 intervals, median", "+ 80 % range, < 1 ms"],
    ["bell", "5  Act", "Dashboard + alerts", "live monitor, peak-hour", "alerts, shift loads"],
  ];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let g = "", w, h, pos;
  if (!vertical) {
    w = 1200; h = 330; const bw = 200, bh = 118, gap = (w - 5 * bw) / 4;
    pos = boxes.map((_, i) => [i * (bw + gap), 20, bw, bh]);
    for (let i = 0; i < 4; i++) {
      const [x, y] = pos[i], x2 = pos[i + 1][0], d = `M${x + bw} ${y + bh / 2}H${x2}`;
      g += `<path class="wire" d="${d}"/><path d="M${x2 - 8} ${y + bh / 2 - 5}l8 5-8 5" style="fill:none;stroke:var(--line-2);stroke-width:2"/>`;
      if (!reduce) for (let j = 0; j < 2; j++) g += `<circle class="pk ${i === 0 ? "" : ""}" r="4.5"><animateMotion dur="1.6s" begin="${(i * 0.25 + j * 0.8).toFixed(2)}s" repeatCount="indefinite" path="${d}"/></circle>`;
    }
    const off = [300, 222, 640, 100];                       // offline loop: store -> train -> deploy
    const ox = pos[1][0] + 40, ow = pos[3][0] + bw - 40 - ox, oy = 205;
    g += `<rect class="box" x="${ox}" y="${oy}" width="${ow}" height="${off[3]}" rx="14" style="stroke-dasharray:6 5"/>`;
    g += `<text class="t1" x="${ox + 22}" y="${oy + 32}">Offline training · this project's scripts</text>
      <text class="t2" x="${ox + 22}" y="${oy + 56}">history store  →  cross-validation on past weeks  →  final models (5 seeds per network)</text>
      <text class="t3" x="${ox + 22}" y="${oy + 80}">python scripts/04_select_models.py · 05_train_final.py · 06_evaluate.py</text>`;
    const sx = pos[2][0] + bw / 2, fx = pos[3][0] + bw / 2;
    g += `<path class="wire off" d="M${sx} ${20 + bh}V${oy}"/><text class="t3" x="${sx + 8}" y="${(20 + bh + oy) / 2 + 4}">store readings</text>`;
    g += `<path class="wire off" d="M${fx} ${oy}V${20 + bh}"/><path d="M${fx - 5} ${20 + bh + 8}l5-8 5 8" style="fill:none;stroke:var(--line-2);stroke-width:2"/><text class="t3" x="${fx + 8}" y="${(20 + bh + oy) / 2 + 4}">deploy model</text>`;
    if (!reduce) g += `<circle class="pk e" r="4.5"><animateMotion dur="3.2s" repeatCount="indefinite" path="M${sx} ${20 + bh}V${oy}H${fx}V${20 + bh}"/></circle>`;
  } else {
    w = 360; const bh = 92, gap = 30; h = 5 * bh + 4 * gap + 140;
    pos = boxes.map((_, i) => [20, i * (bh + gap), 320, bh]);
    for (let i = 0; i < 4; i++) {
      const y1 = pos[i][1] + bh, y2 = pos[i + 1][1], d = `M180 ${y1}V${y2}`;
      g += `<path class="wire" d="${d}"/>`;
      if (!reduce) g += `<circle class="pk" r="4.5"><animateMotion dur="1.2s" begin="${(i * 0.25).toFixed(2)}s" repeatCount="indefinite" path="${d}"/></circle>`;
    }
    const oy = 5 * bh + 4 * gap + 20;
    g += `<rect class="box" x="20" y="${oy}" width="320" height="110" rx="14" style="stroke-dasharray:6 5"/><text class="t1" x="40" y="${oy + 32}">Offline training</text>
      <text class="t2" x="40" y="${oy + 56}">history → cross-validation → final</text><text class="t2" x="40" y="${oy + 76}">models (5 seeds per network)</text>`;
  }
  boxes.forEach(([ic, a, b, c, d], i) => {
    const [x, y, bw, bh] = pos[i], hot = i === 3;
    g += `<rect class="box ${hot ? "hot" : ""}" x="${x}" y="${y}" width="${bw}" height="${bh}" rx="14"/>
      <g transform="translate(${x + 16} ${y + 16})" class="ico" style="color:var(--accent)"><svg width="22" height="22" viewBox="0 0 24 24" class="ic">${ICON[ic]}</svg></g>
      <text class="t3" x="${x + 46}" y="${y + 32}">${a}</text><text class="t1" x="${x + 16}" y="${y + (vertical ? 60 : 64)}">${b}</text>
      <text class="t2" x="${x + 16}" y="${y + (vertical ? 80 : 88)}">${c}${vertical ? " " + d : ""}</text>${vertical ? "" : `<text class="t2" x="${x + 16}" y="${y + 106}">${d}</text>`}`;
  });
  el.innerHTML = `<svg class="arch" viewBox="0 0 ${w} ${h}" role="img" aria-label="IoT architecture: sense, collect, publish, forecast, act; offline training loop">${g}</svg>`;
}

const Node3D = {
  ready: false, tags: [],
  init() {
    const T = threeBox($("#nodeBox"), { fov: 34 }); Object.assign(this, T);
    this.ctl.autoRotate = true; this.ctl.autoRotateSpeed = 1.4; this.ctl.minPolarAngle = 0.3; this.ctl.maxPolarAngle = 1.35;
    this.cam.position.set(7.5, 6.5, 9); this.ctl.target.set(0, 0.6, 0);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x223344, 0.9));
    const kl = new THREE.DirectionalLight(0xffffff, 1.1); kl.position.set(6, 10, 7); this.scene.add(kl);
    const rim = new THREE.DirectionalLight(0x8fd8ff, 0.5); rim.position.set(-8, 4, -6); this.scene.add(rim);
    const g = new THREE.Group(); this.scene.add(g); this.g = g;
    const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: o.r ?? 0.6, metalness: o.m ?? 0 });
    const box = (w, h, d, mat, x, y, z, parent = g) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); parent.add(m); return m; };
    // PCB
    box(7.2, 0.16, 4.6, M(0x1d6b43, { r: 0.45 }), 0, 0, 0);
    const pad = M(0xd8c27a, { m: 0.6, r: 0.3 });
    for (let i = 0; i < 18; i++) box(0.16, 0.02, 0.16, pad, -3.3 + i * 0.36, 0.09, 2.05);
    for (const [x, z] of [[-3.3, -2.0], [3.3, -2.0], [-3.3, 2.0], [3.3, 2.0]]) { const h = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.18, 16), M(0x0e2a1c)); h.position.set(x, 0.01, z); g.add(h); }
    // ATmega328P (DIP-28)
    const chip = new THREE.Group(); chip.position.set(-0.6, 0.08, 0.35); g.add(chip);
    box(3.6, 0.38, 0.78, M(0x15181c, { r: 0.4 }), 0, 0.3, 0, chip);
    const pin = M(0xc9ced4, { m: 0.8, r: 0.3 });
    for (let i = 0; i < 14; i++) for (const s of [-1, 1]) box(0.1, 0.36, 0.06, pin, -1.62 + i * 0.25, 0.13, s * 0.45, chip);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.08, 16), M(0x3a3f45)); dot.rotation.x = -Math.PI / 2; dot.position.set(-1.55, 0.5, 0.2); chip.add(dot);
    // crystal, capacitors, LED, resistors
    const xt = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.42, 4, 10), M(0xd5dade, { m: 0.85, r: 0.25 })); xt.rotation.z = Math.PI / 2; xt.position.set(-0.6, 0.27, -0.75); g.add(xt);
    for (const x of [-2.7, -2.3]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.5, 14), M(0x2c4ea8)); c.position.set(x, 0.33, -1.35); g.add(c); }
    for (const x of [0.4, 0.8, 1.2]) box(0.42, 0.13, 0.15, M(0xd9b48a), x, 0.15, -1.45);
    this.led = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 16), new THREE.MeshBasicMaterial({ color: 0x2dd4bf })); this.led.position.set(-2.9, 0.25, 1.35); g.add(this.led);
    // XBee module on headers, with wire antenna
    const xb = new THREE.Group(); xb.position.set(2.35, 0.08, 0.2); g.add(xb);
    for (const s of [-1, 1]) box(2.3, 0.42, 0.24, M(0x111317), 0, 0.21, s * 1.0, xb);
    box(2.5, 0.1, 2.6, M(0x2856b8, { r: 0.5 }), 0, 0.47, 0, xb);
    box(1.4, 0.26, 1.3, M(0xbfc6cd, { m: 0.85, r: 0.3 }), -0.25, 0.65, 0.05, xb);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.6, 8), M(0xc9ced4, { m: 0.8 })); ant.position.set(0.85, 1.32, -0.85); xb.add(ant);
    // DHT-22 sensor, standing at the front edge
    const dht = new THREE.Group(); dht.position.set(-2.55, 0.08, 1.35); g.add(dht);
    box(1.25, 1.95, 0.65, M(0xf2f2f0, { r: 0.7 }), 0, 1.05, 0, dht);
    for (let r = 0; r < 6; r++) for (let c = 0; c < 3; c++) box(0.22, 0.12, 0.05, M(0x9ca3ab), -0.3 + c * 0.3, 1.6 - r * 0.22, 0.33, dht);
    for (let i = 0; i < 4; i++) box(0.06, 0.3, 0.06, pin, -0.36 + i * 0.24, 0.05, 0, dht);
    g.position.y = -0.2;
    // labels
    const add = (txt, obj, v) => { const el = document.createElement("div"); el.className = "tag3d"; el.style.pointerEvents = "none"; el.innerHTML = txt; this.lab.appendChild(el); this.tags.push({ el, obj, v: new THREE.Vector3(...v) }); };
    add("<span class='n'>Radio</span>XBee (ZigBee)", xb, [0, 1.5, 0]);
    add("<span class='n'>Microcontroller</span>ATmega328P", chip, [0, 0.9, 0]);
    add("<span class='n'>Sensor</span>DHT-22 · ±0.5 °C, ±3 % RH", dht, [0, 2.4, 0]);
    $("#nodeLabels").addEventListener("change", (e) => { this.lab.hidden = !e.target.checked; });
    this.ready = true;
  },
  frame(t, dt) {
    if (!this.ready || S.view !== "how" || !this.vis.on) return;
    this.ctl.update();
    this.led.material.color.setHSL(0.47, 0.75, 0.35 + 0.25 * (0.5 + 0.5 * Math.sin(t / 260)));
    this.R.render(this.scene, this.cam);
    const w = this.R.domElement.clientWidth, h = this.R.domElement.clientHeight, v = new THREE.Vector3();
    for (const tg of this.tags) {
      v.copy(tg.v); tg.obj.localToWorld(v); v.project(this.cam);
      tg.el.style.transform = `translate(${P((v.x * 0.5 + 0.5) * w)}px, ${P((-v.y * 0.5 + 0.5) * h)}px) translate(-50%, -100%)`;
    }
  },
};

function initHow() {
  Charts.add($("#arch"), drawArch);
  // model cards
  const st = (rows, head, col) => rows.map((r, i) => `${i ? '<div class="arrow-d">↓</div>' : ""}<div class="layer ${i === rows.length - 1 && head ? "head" : ""}" style="${i === rows.length - 1 && head ? `background:${col}` : ""}">${r}</div>`).join("");
  const E2 = DATA.edge;
  $("#modelCards").innerHTML = [
    ["LSTM", ["Window: 24 h × 32 channels", "LSTM layer, 64 units", "LSTM layer, 64 units", "Last state + context (69 → 32)", "Quantile head: 6 steps × 3"], `${fmt(E2.LSTM.parameters)} parameters`],
    ["Transformer", ["Window: 12 h × 32 channels", "Linear 32 → 64 + positions", "2 encoder layers, 4 heads", "Last step + mean + context", "Quantile head: 6 steps × 3"], `${fmt(E2.Transformer.parameters)} parameters`],
    ["Gradient boosting", ["69 causal inputs", "Histogram gradient boosting", "150 iterations, pinball loss", "One model per step and quantile", "18 models: 6 steps × 3"], `${fmt(E2["Gradient boosting"].joblib_kb / 1024, 1)} MB on disk`],
  ].map(([m, rows, foot]) => `<div class="stackcard"><p class="eyebrow" style="color:${mcol(m)}">${m}</p><div style="margin-top:10px">${st(rows, true, mcol(m))}</div><p class="note" style="text-align:center">${foot}</p></div>`).join("");
  $("#modelCards").insertAdjacentHTML("afterend", `<p class="note">Both networks are trained with the pinball loss on log(1 + energy), using AdamW on a 12-epoch one-cycle schedule, stopped at the epoch cross-validation picked (${DATA.selected.LSTM.epoch} for the LSTM, ${DATA.selected.Transformer.epoch} for the Transformer). The quantile head outputs a median plus two positive offsets, so the 10 % and 90 % lines never cross.</p>`);
  // inputs
  const F = DATA.features, cols = ["var(--energy)", "var(--m-pers)", "var(--m-ridge)", "var(--cold)", "var(--accent)"];
  const desc = { "Energy history": "last hour, same time yesterday, rolling means over 1, 3, 6 and 24 h, last-hour max and spread",
    "Calendar": "time of day and day of week as sine and cosine, weekend flag", "Lighting": "lighting energy now and over the last hour",
    "Weather": "six airport variables, plus 1-hour changes in temperature and pressure", "ZigBee network": "temperature and humidity in 8 rooms and outside, plus their 1-hour changes" };
  const tot = Object.values(F).reduce((a, b) => a + b, 0);
  $("#feat").innerHTML = `<div class="feat-bar">${Object.entries(F).map(([k, v], i) => `<i style="width:${(v / tot) * 100}%;background:${cols[i]}" title="${k}: ${v}"></i>`).join("")}</div>
    <div class="rows" style="margin-top:12px">${Object.entries(F).map(([k, v], i) => `<div class="row" style="align-items:flex-start"><span><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${cols[i]};margin-right:8px"></span><b style="font-family:var(--font-body);font-weight:600">${k}</b><br><span class="muted" style="font-size:13px">${desc[k]}</span></span><b>${v}</b></div>`).join("")}</div>
    <p class="note">Every input at time t uses data up to t only; a unit test checks this. The networks read the raw 32 channels as a sequence and get the 69 inputs as context.</p>`;
  // protocol timeline
  Charts.add($("#proto"), () => {
    const el = $("#proto"), W = el.clientWidth; if (!W) return;
    const H = 230, ml = 64, mr = 12, day = (s) => Date.parse(s.replace(" ", "T") + (s.length > 10 ? ":00Z" : "T00:00:00Z"));
    const a = day(META.data_start.slice(0, 16)), z = day(META.data_end.slice(0, 16)), X = lin(a, z, ml, W - mr);
    let g = "";
    for (const [mo, d] of [["Feb", "2016-02-01"], ["Mar", "2016-03-01"], ["Apr", "2016-04-01"], ["May", "2016-05-01"]]) {
      g += `<line class="gl" x1="${P(X(day(d)))}" x2="${P(X(day(d)))}" y1="22" y2="${H - 44}"/><text class="ax-t" x="${P(X(day(d)))}" y="14" text-anchor="middle">${mo}</text>`;
    }
    const row = (i) => 28 + i * 36, ts = day(META.test_start);
    META.cv_blocks.forEach(([b0, b1], i) => {
      const y = row(i);
      g += `<text x="0" y="${y + 17}" style="fill:var(--ink);font-size:13px;font-weight:600">Fold ${i + 1}</text>
        <rect x="${ml}" y="${y}" width="${P(X(day(b0)) - ml)}" height="24" rx="4" style="fill:var(--accent);opacity:.32"/>
        <rect x="${P(X(day(b0)))}" y="${y}" width="${P(X(day(b1)) - X(day(b0)))}" height="24" rx="4" style="fill:var(--watch)"/>`;
    });
    const y = row(3);
    g += `<text x="0" y="${y + 17}" style="fill:var(--ink);font-size:13px;font-weight:600">Final</text>
      <rect x="${ml}" y="${y}" width="${P(X(ts) - ml)}" height="24" rx="4" style="fill:var(--accent)"/>
      <rect x="${P(X(ts))}" y="${y}" width="${P(W - mr - X(ts))}" height="24" rx="4" style="fill:var(--m-tf)"/>
      <text x="${ml + 10}" y="${y + 17}" style="fill:var(--accent-ink);font-size:12.5px;font-weight:600">development: 11 Jan – 6 May</text>`;
    g += `<g transform="translate(${ml} ${H - 22})">${[["train", "var(--accent)", 0.32], ["validate (choose settings)", "var(--watch)", 1], ["test: 7–27 May, scored once", "var(--m-tf)", 1]].map(([t, c, o], i) =>
      `<rect x="${i * (W < 560 ? 100 : 170)}" y="-10" width="12" height="12" rx="3" style="fill:${c};opacity:${o}"/><text x="${i * (W < 560 ? 100 : 170) + 18}" y="0" class="lab" style="font-size:${W < 560 ? 10.5 : 12.5}px">${W < 560 ? t.split(" ")[0] : t}</text>`).join("")}</g>`;
    el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Expanding-window cross-validation and the final test period">${g}</svg>`;
  });
  $("#proto").insertAdjacentHTML("afterend", `<p class="note">Each fold trains on everything before a 14-day validation block. The three test weeks were scored once, at the end, for all models from the same 2,984 moments.</p>`);
  // edge
  const ed = [["LSTM, one seed", E2.LSTM.ms_per_forecast_1_model, "var(--m-lstm)"], ["LSTM, 5 seeds", E2.LSTM.ms_per_forecast_ensemble, "var(--m-lstm)"],
    ["Transformer, one seed", E2.Transformer.ms_per_forecast_1_model, "var(--m-tf)"], ["Transformer, 5 seeds", E2.Transformer.ms_per_forecast_ensemble, "var(--m-tf)"],
    ["Boosting, 18 models", E2["Gradient boosting"].ms_per_forecast_all_quantiles, "var(--m-gbm)"]];
  Charts.add($("#edgeChart"), () => hbarChart($("#edgeChart"), { cats: ed.map((r) => r[0]), values: ed.map((r) => r[1]), colors: ed.map((r) => r[2]), fmt: (v) => `${fmt(v, 2)} ms`, labelW: 150, rowH: 34, label: "Milliseconds per forecast", margin: { r: 70 } }));
  $("#edgeRows").innerHTML = [["LSTM file (TorchScript)", `${fmt(E2.LSTM.torchscript_kb)} kB per seed`], ["Transformer file (TorchScript)", `${fmt(E2.Transformer.torchscript_kb)} kB per seed`],
    ["Gradient boosting (joblib, 18 models)", `${fmt(E2["Gradient boosting"].joblib_kb / 1024, 1)} MB`], ["Budget per forecast", "10 minutes"]].map(([a, b]) => `<div class="row"><span>${a}</span><b>${b}</b></div>`).join("");
  // run it yourself
  const blocks = [["Install and reproduce everything (about 75 minutes on a 2-core laptop)", "pip install -r requirements.txt\nbash run_all.sh"],
    ["Live replay with the trained models", "streamlit run app/streamlit_app.py"], ["Rebuild this website from the results", "python scripts/07_export_demo.py"]];
  $("#runIt").innerHTML = blocks.map(([t, c]) => `<div><p class="sub" style="margin:0 0 6px">${t}</p><div class="code">${esc(c)}<button class="copy" type="button">Copy</button></div></div>`).join("");
  $("#runIt").addEventListener("click", (e) => {
    const b = e.target.closest(".copy"); if (!b) return;
    const txt = b.parentElement.firstChild.textContent;
    const ok = () => { b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1400); };
    try { navigator.clipboard.writeText(txt).then(ok, () => { selectText(b.parentElement); b.textContent = "Press Ctrl+C"; }); } catch (er) { selectText(b.parentElement); }
  });
  // pipeline
  const steps = [["01_download_data.py", "Download the 12 MB CSV from the dataset author and check 19,735 rows, no gaps."], ["02_eda.py", "Explore the data: profiles, correlations, autocorrelation."],
    ["03_replicate_paper.py", "Reproduce the published benchmark, then test it on later days."], ["04_select_models.py", "Expanding-window cross-validation picks every setting."],
    ["05_train_final.py", "Train the final models, five seeds per network."], ["06_evaluate.py", "Score the test weeks once: metrics, alerts, ablation, latency."],
    ["07_export_demo.py", "Build this website with every forecast embedded."], ["08_build_notebook.py", "Execute the walkthrough notebook."]];
  $("#pipeline").innerHTML = steps.map(([f, d], i) => `<li><span class="mono muted">${pad(i + 1)}</span> <code>scripts/${f}</code><p>${d}</p></li>`).join("");
  Node3D.init();
}
function selectText(el) { try { const r = document.createRange(); r.selectNodeContents(el.firstChild); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } catch (e) { /* ignore */ } }
viewInit.how = initHow;
bus.on("frame", (t, dt) => Node3D.frame(t, dt));
bus.on("quality", () => Node3D.ready && Node3D.fit());
