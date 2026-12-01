/* ===================================================================== models view */
const Models = {
  sort: { key: "MAE", dir: 1 }, tm: "Gradient boosting", thr: null, scH: 0,
  COLS: [
    ["MAE", "MAE", (m) => MET[m].MAE, 1, (v) => fmt(v, 1)], ["RMSE", "RMSE", (m) => MET[m].RMSE, 1, (v) => fmt(v, 1)],
    ["R2", "R²", (m) => MET[m].R2, -1, (v) => fmt(v, 2)], ["skill", "Skill", (m) => MET[m].skill_vs_persistence, -1, (v) => pct(v, 1)],
    ["hour", "Hour MAE", (m) => MET[m].hour_MAE, 1, (v) => fmt(v, 0)], ["cov", "In range", (m) => MET[m].coverage_80, 0, (v) => (v == null ? "–" : pct(v, 1))],
    ["pin", "Pinball", (m) => MET[m].pinball, 1, (v) => (v == null ? "–" : fmt(v, 2))], ["f1", "Alert F1", (m) => ALR[m].f1, -1, (v) => fmt(v, 2)],
  ],
  init() {
    $("#evtB").textContent = `${fmt(EVT)} Wh`;
    $("#leader").addEventListener("click", (e) => {
      const b = e.target.closest("th button"); if (!b) return;
      const k = b.dataset.k; this.sort = { key: k, dir: this.sort.key === k ? -this.sort.dir : (this.COLS.find((c) => c[0] === k)[3] || 1) };
      this.leader();
    });
    this.leader();
    // horizon + coverage
    const hor = (m) => DATA.horizon.filter((r) => r.model === m).sort((a, b) => a.h - b.h);
    $("#horLegend").innerHTML = legendHTML(MODELS.map((m) => [SHORT[m], mcol(m), MDASH[m] ? "dash" : ""]));
    Charts.add($("#horChart"), () => lineChart($("#horChart"), {
      x: [10, 20, 30, 40, 50, 60], xFmt: (v) => `${v} min`, yMin: 20, yMax: 56, yTitle: "MAE, Wh", xTitle: "Forecast horizon", label: "MAE by horizon",
      series: MODELS.map((m) => ({ name: SHORT[m], y: hor(m).map((r) => r.MAE), color: mcol(m), width: PROB.includes(m) ? 2.6 : 1.6, dash: MDASH[m], dots: PROB.includes(m) })),
      tipFmt: (v) => `${fmt(v, 1)} Wh`, tipTitle: (v) => `${v} minutes ahead`,
    }));
    $("#covLegend").innerHTML = legendHTML(PROB.map((m) => [SHORT[m], mcol(m)]).concat([["Target 80 %", "var(--ink-2)", "dash"]]));
    Charts.add($("#covChart"), () => lineChart($("#covChart"), {
      x: [10, 20, 30, 40, 50, 60], xFmt: (v) => `${v} min`, yMin: 60, yMax: 100, yTitle: "Inside the range, %", xTitle: "Forecast horizon", label: "Interval coverage",
      series: PROB.map((m) => ({ name: SHORT[m], y: hor(m).map((r) => r.coverage_80 * 100), color: mcol(m), width: 2.4, dots: true })),
      refLines: [{ y: 80, color: "var(--ink-2)", label: "TARGET 80 %" }], tipFmt: (v) => `${fmt(v, 1)} %`, tipTitle: (v) => `${v} minutes ahead`,
    }));
    // alert tuner
    $("#tunerModel").innerHTML = MODELS.map((m) => `<option value="${m}" ${m === this.tm ? "selected" : ""}>${m}</option>`).join("");
    $("#tunerModel").addEventListener("change", (e) => { this.tm = e.target.value; this.thr = ATHR[this.tm]; this.tuner(); });
    $("#tunerRange").addEventListener("input", (e) => { this.thr = +e.target.value; this.tuner(); });
    $("#tunerReset").addEventListener("click", () => { this.thr = ATHR[this.tm]; this.tuner(); });
    this.thr = ATHR[this.tm];
    Charts.add($("#prChart"), () => this.pr());
    this.tuner();
    // DM tests
    $("#dmList").innerHTML = DATA.dm.map((r) => {
      const better = r.mean_diff < 0 ? r.model_a : r.model_b, worse = r.mean_diff < 0 ? r.model_b : r.model_a;
      const p = r.p_value < 0.001 ? "p < 0.001" : `p = ${fmt(r.p_value, 3)}`;
      return `<div class="dm-row"><div class="who"><span class="sw" style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${mcol(better)};margin-right:7px"></span><b>${SHORT[better]}</b> beats ${SHORT[worse]}
        <div class="muted" style="font-size:13px">by ${fmt(Math.abs(r.mean_diff), 2)} Wh per forecast</div></div>
        <div class="num">${p}<br><span class="muted">DM ${fmt(r.dm_stat, 1)}</span></div></div>`;
    }).join("");
    // error by hour of day, scatter, seeds, replication
    Charts.add($("#hodChart"), () => this.hod());
    $("#scHor").innerHTML = [[0, "+10 min"], [2, "+30 min"], [5, "+60 min"]].map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${v === this.scH}">${t}</button>`).join("");
    $("#scHor").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; this.scH = +b.dataset.v; for (const x of $$("#scHor button")) x.setAttribute("aria-pressed", x === b); this.scatter(); });
    Charts.add($("#scatter"), () => this.scatter());
    Charts.add($("#seedChart"), () => this.seeds());
    const rep = (split, m) => DATA.replication.find((r) => r.split === split && r.model === m);
    Charts.add($("#repChart"), () => barChart($("#repChart"), {
      cats: ["Linear model", "Random forest", "Gradient boosting"], yMin: -3, yMax: 1, yTicks: [-3, -2, -1, 0, 1], yTitle: "Test R²", label: "Replication R2",
      valueFmt: (v) => fmt(v, 2), groupW: 0.78,
      series: [
        { name: "Paper (random split)", values: ["LM", "RF", "GBM"].map((m) => DATA.paper[m].R2), color: "var(--m-pers)" },
        { name: "Ours, random split", values: ["LM", "RF", "GBM"].map((m) => rep("random 75/25", m).R2), color: "var(--accent)" },
        { name: "Ours, tested on later days", values: ["LM", "RF", "GBM"].map((m) => rep("chronological 75/25", m).R2), color: "var(--alert)" },
      ],
    }));
    const dr = DATA.drift.filter((r) => /^T\d$/.test(r.column) && r.column !== "T6").sort((a, b) => b.test_outside_train_range - a.test_outside_train_range)[0];
    const room = DATA.rooms.find((r) => r.t === dr.column);
    $("#repNote").innerHTML = `<div class="legend">${legendHTML([["Paper (random split)", "var(--m-pers)", "box"], ["Ours, random split", "var(--accent)", "box"], ["Ours, tested on later days", "var(--alert)", "box"]])}</div>
      <div style="margin-top:8px">With the paper's same-time inputs, gradient boosting reaches R² ${fmt(rep("random 75/25", "GBM").R2, 2)} when rows are shuffled, but ${fmt(rep("chronological 75/25", "GBM").R2, 2)} on the last 34 days it never saw. Spring warms the house: ${room.name.toLowerCase()} averages ${fmt(dr.test_mean, 1)} °C in those days against ${fmt(dr.train_mean, 1)} °C before, and ${pct(dr.test_outside_train_range)} of its readings fall outside anything seen in training.</div>`;
  },
  leader() {
    const col = this.COLS.find((c) => c[0] === this.sort.key);
    const rows = MODELS.slice().sort((a, b) => {
      const va = col[2](a), vb = col[2](b);
      if (va == null) return 1; if (vb == null) return -1;
      return this.sort.key === "cov" ? (Math.abs(va - 0.8) - Math.abs(vb - 0.8)) * this.sort.dir : (va - vb) * this.sort.dir;
    });
    const best = {};
    for (const [k, , get, dir] of this.COLS) {
      const vals = MODELS.map(get).filter((v) => v != null);
      best[k] = k === "cov" ? vals.reduce((a, b) => (Math.abs(b - 0.8) < Math.abs(a - 0.8) ? b : a)) : dir === -1 ? Math.max(...vals) : Math.min(...vals);
    }
    const maxMae = Math.max(...MODELS.map((m) => MET[m].MAE));
    $("#leader").innerHTML = `<thead><tr><th>Model</th>${this.COLS.map(([k, t]) => `<th ${this.sort.key === k ? `aria-sort="${this.sort.dir > 0 ? "ascending" : "descending"}"` : ""}><button type="button" data-k="${k}">${t}</button></th>`).join("")}</tr></thead>
      <tbody>${rows.map((m) => `<tr title="${esc(MDESC[m])}"><td><span class="sw" style="background:${mcol(m)}"></span>${m}<div class="muted desc" style="font-size:12.5px;white-space:normal;max-width:330px">${MDESC[m]}</div></td>
      ${this.COLS.map(([k, , get, , f]) => { const v = get(m); const bar = k === "MAE" ? `<span class="lead-bar" style="width:${P((v / maxMae) * 70)}px;background:${mcol(m)}"></span>` : "";
        return `<td class="${v != null && v === best[k] ? "best" : ""}">${bar}${f(v)}</td>`; }).join("")}</tr>`).join("")}</tbody>`;
  },
  alertStats(m, thr) {
    let tp = 0, fp = 0, fn = 0;
    const md = HOUR[m].md;
    for (let k = 0; k < N; k++) { const ev = YH[k] >= EVT, al = md[k] >= thr; if (ev && al) tp++; else if (al) fp++; else if (ev) fn++; }
    const pr = tp + fp ? tp / (tp + fp) : 0, rc = tp + fn ? tp / (tp + fn) : 0;
    return { tp, fp, fn, pr, rc, f1: pr + rc ? (2 * pr * rc) / (pr + rc) : 0, alerts: tp + fp };
  },
  tuner() {
    const m = this.tm, a = this.alertStats(m, this.thr);
    $("#tunerRange").value = this.thr; $("#tunerOut").textContent = `${fmt(this.thr)} Wh`;
    const proj = ATHR[m], isProj = Math.abs(this.thr - proj) < 2.5;
    $("#tunerRead").innerHTML = [["Precision", pct(a.pr, 0), "alerts that were right"], ["Recall", pct(a.rc, 0), "peaks that were caught"],
      ["F1", fmt(a.f1, 2), isProj ? "project setting" : `project: ${fmt(ALR[m].f1, 2)}`], ["Alerts", fmt(a.alerts), `${a.tp} right · ${a.fp} false`]]
      .map(([l, v, sub]) => `<div><span>${l}</span><b>${v}</b><small class="muted">${sub}</small></div>`).join("");
    this.pr();
  },
  pr() {
    const el = $("#prChart"), W = el.clientWidth, H = el.clientHeight; if (!W) return;
    const m = this.tm, ml = 46, mr = 16, mt = 10, mb = 36;
    const X = lin(0, 1, ml, W - mr), Y = lin(0, 1, H - mb, mt);
    if (!this._curve || this._curve.m !== m) {
      const pts = []; for (let t = 300; t <= 1800; t += 10) pts.push(this.alertStats(m, t));
      this._curve = { m, pts };
    }
    let g = `<g class="ax">`;
    for (const v of [0, 0.25, 0.5, 0.75, 1]) g += `<line class="${v ? "gl" : "gl0"}" x1="${ml}" x2="${W - mr}" y1="${P(Y(v))}" y2="${P(Y(v))}"/><text x="${ml - 8}" y="${P(Y(v)) + 4}" text-anchor="end">${fmt(v * 100)}%</text>
      <text x="${P(X(v))}" y="${H - mb + 18}" text-anchor="middle">${fmt(v * 100)}%</text>`;
    g += `</g><text class="ax-title" x="${(ml + W - mr) / 2}" y="${H - 2}" text-anchor="middle">Recall: peaks caught</text>
      <text class="ax-title" transform="translate(12 ${(mt + H - mb) / 2}) rotate(-90)" text-anchor="middle">Precision</text>`;
    for (const f of [0.3, 0.5, 0.7]) {                    // iso-F1 guides
      const pts = []; for (let r = f / (2 - f) + 0.001; r <= 1; r += 0.01) pts.push([X(r), Y((f * r) / (2 * r - f))]);
      g += `<path d="${pathD(pts)}" style="fill:none;stroke:var(--line-2);stroke-dasharray:3 4"/><text x="${P(X(1)) - 4}" y="${P(Y(f / (2 - f))) - 5}" text-anchor="end" style="fill:var(--faint);font-size:11px;font-family:var(--font-mono)">F1 ${f}</text>`;
    }
    g += `<path d="${pathD(this._curve.pts.map((p) => [X(p.rc), Y(p.pr)]))}" style="fill:none;stroke:${mcol(m)};stroke-width:2.4"/>`;
    const a = this.alertStats(m, ATHR[m]), b = this.alertStats(m, this.thr);
    g += `<circle cx="${P(X(a.rc))}" cy="${P(Y(a.pr))}" r="7" style="fill:none;stroke:var(--ink);stroke-width:2"/><text x="${P(X(a.rc)) + 11}" y="${P(Y(a.pr)) - 9}" style="fill:var(--ink-2);font-size:12px">project setting</text>`;
    g += `<circle cx="${P(X(b.rc))}" cy="${P(Y(b.pr))}" r="5.5" style="fill:var(--accent);stroke:var(--panel);stroke-width:2"/>`;
    el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Precision and recall as the alert threshold changes">${g}</svg>`;
  },
  hod() {
    const m = S.model, el = $("#hodChart");
    if (!this._hod || this._hod.m !== m) {
      const acc = { [m]: new Float64Array(24), Persistence: new Float64Array(24) }, cnt = new Float64Array(24);
      for (let k = 0; k < N; k++) for (let h = 0; h < HZ; h++) {
        const hr = timeAt(sIdx(k) + h + 1).getUTCHours(), y = yAt(k, h);
        acc[m][hr] += Math.abs(q(m, k, h, 1) - y); acc.Persistence[hr] += Math.abs(q("Persistence", k, h, 1) - y); cnt[hr]++;
      }
      this._hod = { m, a: Array.from(acc[m], (v, i) => v / cnt[i]), p: Array.from(acc.Persistence, (v, i) => v / cnt[i]) };
    }
    $("#hodModel").innerHTML = `<span class="sw" style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${mcol(m)}"></span>${SHORT[m]} (replay model)`;
    $("#hodLegend").innerHTML = legendHTML([[SHORT[m], mcol(m), "box"], ["Persistence", "var(--m-pers)", "box"]]);
    barChart(el, { cats: Array.from({ length: 24 }, (_, i) => pad(i)), labels: false, catEvery: el.clientWidth < 560 ? 3 : 2, yTitle: "MAE, Wh", label: "Error by hour of day", groupW: 0.84,
      series: [{ name: SHORT[m], values: this._hod.a, color: mcol(m) }, { name: "Persistence", values: this._hod.p, color: "var(--m-pers)", opacity: 0.75 }], valueFmt: (v) => `${fmt(v, 1)} Wh` });
  },
  scatter() {
    const el = $("#scatter"), W = el.clientWidth, H = el.clientHeight; if (!W) return;
    const m = S.model, h = this.scH, ml = 50, mr = 26, mt = 10, mb = 38;
    const L = (v) => Math.log10(Math.max(10, v)), X = lin(1, 3, ml, W - mr), Y = lin(1, 3, H - mb, mt);
    const dpr = devicePixelRatio || 1;
    el.innerHTML = `<canvas width="${W * dpr}" height="${H * dpr}" style="width:${W}px;height:${H}px;display:block"></canvas>`;
    const c = el.firstChild.getContext("2d"); c.scale(dpr, dpr);
    c.font = "11.5px " + cssv("--font-mono"); c.fillStyle = cssv("--muted"); c.strokeStyle = cssv("--grid"); c.lineWidth = 1;
    for (const v of [10, 20, 50, 100, 200, 500, 1000]) {
      c.beginPath(); c.moveTo(X(L(v)), mt); c.lineTo(X(L(v)), H - mb); c.moveTo(ml, Y(L(v))); c.lineTo(W - mr, Y(L(v))); c.stroke();
      c.textAlign = "center"; c.fillText(fmt(v), X(L(v)), H - mb + 16); c.textAlign = "right"; c.fillText(fmt(v), ml - 6, Y(L(v)) + 4);
    }
    c.strokeStyle = cssv("--ink-2"); c.setLineDash([5, 4]); c.beginPath(); c.moveTo(X(1), Y(1)); c.lineTo(X(3), Y(3)); c.stroke(); c.setLineDash([]);
    c.fillStyle = cssv(MVAR[m]); c.globalAlpha = 0.28;
    for (let k = 0; k < N; k++) { c.beginPath(); c.arc(X(L(yAt(k, h))), Y(L(q(m, k, h, 1))), 2.1, 0, Math.PI * 2); c.fill(); }
    c.globalAlpha = 1; c.fillStyle = cssv("--muted"); c.font = "600 12px " + cssv("--font-display"); c.textAlign = "center";
    c.fillText("ACTUAL, WH (LOG SCALE)", (ml + W - mr) / 2, H - 4);
    c.save(); c.translate(12, (mt + H - mb) / 2); c.rotate(-Math.PI / 2); c.fillText("FORECAST MEDIAN, WH", 0, 0); c.restore();
    const r = DATA.horizon.find((x) => x.model === m && x.h === h + 1);
    c.textAlign = "left"; c.fillStyle = cssv("--ink-2"); c.font = "13px " + cssv("--font-body");
    c.fillText(`${SHORT[m]}, +${(h + 1) * 10} min · MAE ${fmt(r.MAE, 1)} Wh · R² ${fmt(r.R2, 2)}`, ml + 8, mt + 16);
  },
  seeds() {
    const el = $("#seedChart"), W = el.clientWidth, H = el.clientHeight; if (!W) return;
    const rows = ["LSTM", "Transformer"], ml = 104, mr = 20, mt = 16, mb = 34;
    const vals = rows.flatMap((m) => DATA.seeds[m].concat([MET[m].MAE]));
    const X = lin(Math.floor(Math.min(...vals) - 0.5), Math.ceil(Math.max(...vals) + 0.5), ml, W - mr);
    const rowY = (i) => mt + 28 + i * (H - mt - mb - 50);
    let g = `<g class="ax">`;
    for (const v of niceTicks(X.inv(ml), X.inv(W - mr), 5)) g += `<line class="gl" x1="${P(X(v))}" x2="${P(X(v))}" y1="${mt}" y2="${H - mb}"/><text x="${P(X(v))}" y="${H - mb + 18}" text-anchor="middle">${fmt(v, 1)}</text>`;
    g += `</g><text class="ax-title" x="${(ml + W - mr) / 2}" y="${H - 2}" text-anchor="middle">Test MAE, Wh (lower is better)</text>`;
    rows.forEach((m, i) => {
      const y = rowY(i), s = DATA.seeds[m], mean = s.reduce((a, b) => a + b, 0) / s.length;
      g += `<text x="${ml - 12}" y="${P(y) + 4}" text-anchor="end" class="lab" style="font-weight:600;fill:var(--ink)">${m}</text>`;
      g += `<line x1="${P(X(Math.min(...s)))}" x2="${P(X(Math.max(...s)))}" y1="${P(y)}" y2="${P(y)}" style="stroke:${mcol(m)};stroke-width:2;opacity:.35"/>`;
      s.forEach((v, j) => { g += `<circle cx="${P(X(v))}" cy="${P(y)}" r="6" style="fill:${mcol(m)};opacity:.55;stroke:var(--panel);stroke-width:1.5" data-tip="${esc(`<div class='t'>${m} · seed ${j}</div><b>${fmt(v, 2)} Wh</b>`)}"/>`; });
      g += `<line x1="${P(X(mean))}" x2="${P(X(mean))}" y1="${P(y) - 12}" y2="${P(y) + 12}" style="stroke:var(--ink-2);stroke-width:1.5;stroke-dasharray:2 2"/>`;
      const e = MET[m].MAE;
      g += `<path d="M${P(X(e))} ${P(y) - 9}l9 9-9 9-9-9z" style="fill:var(--ink);stroke:var(--panel);stroke-width:1.5" data-tip="${esc(`<div class='t'>${m} · 5-seed ensemble</div><b>${fmt(e, 2)} Wh</b>`)}"/>`;
      g += `<text x="${P(X(e))}" y="${P(y) - 15}" text-anchor="middle" style="fill:var(--ink);font-size:12px">ensemble ${fmt(e, 1)}</text>`;
    });
    el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="MAE of each seed and of the ensemble">${g}</svg>`;
    bindRectTips(el);
  },
};
viewInit.models = () => Models.init();
viewShow.models = () => { Models._hod = null; Charts.redrawAll(); };
bus.on("model", () => { if (inited.models) { Models._hod = null; Models.hod(); Models.scatter(); } });
