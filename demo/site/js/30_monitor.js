/* ===================================================================== live monitor */
const Mon = {
  GMAX: 2000, built: false, lastHeavy: 0,
  init() {
    $("#winSeg").innerHTML = [[36, "6 h"], [144, "24 h"], [432, "3 days"]].map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${v === S.win}">${t}</button>`).join("");
    $("#winSeg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; S.win = +b.dataset.v; for (const x of $$("#winSeg button")) x.setAttribute("aria-pressed", x === b); this.fan(); });
    $("#cmpToggle").addEventListener("change", (e) => { S.compare = e.target.checked; this.fan(); });
    $("#resetScore").addEventListener("click", () => { S.startK = S.k; this.heavy(true); toast("Count restarted", "Accuracy and alerts are now counted from this moment.", "rotate"); });
    $("#nodes").innerHTML = DATA.rooms.map((r, i) => `<button class="node" type="button" data-i="${i}" aria-label="${r.name}: show in the 3D house">
      <div class="nm">${r.name.replace(" (north side)", "")}<small>${r.t}</small></div>
      <div class="tv"><span class="sw"></span><b>-</b></div><div class="rh"><span></span><i><b></b></i></div>
      <div class="spark"></div><span class="led"></span></button>`).join("");
    $("#nodes").addEventListener("click", (e) => { const b = e.target.closest(".node"); if (!b) return; S.room = +b.dataset.i; go("twin"); bus.emit("room"); });
    $("#feed").addEventListener("click", (e) => { const b = e.target.closest(".why"); if (b) Explain.open(+b.dataset.j); });
    $("#feed").addEventListener("pointerenter", () => { this.feedHold = true; });      // keep the list still while the pointer is on it
    $("#feed").addEventListener("pointerleave", () => { this.feedHold = false; });
    if (EXP) $("#whyNow").addEventListener("click", () => Explain.open(S.k)); else $("#whyNow").hidden = true;
    Charts.add($("#fan"), () => this.fan());
    Charts.add($("#nowSpark"), () => this.nowSpark());
    this.gaugeFrame();
    this.built = true;
  },
  render(force) {
    if (!this.built) return;
    const k = S.k, s = sIdx(k), t = timeAt(s), m = S.model;
    this.gauge(k, m, t);
    this.now(s, t);
    this.six(k, m, t);
    this.fan();
    this.nodes(s);
    this.weather(s);
    this.heavy(force);
  },
  heavy(force) {                                        // scoreboard + alert feed, throttled while playing
    const now = performance.now();
    if (!force && S.playing && now - this.lastHeavy < 180) return;
    this.lastHeavy = now;
    this.alerts(); this.score();
  },

  /* ---------- gauge */
  ang(v) { return 150 + 240 * clamp(v / this.GMAX, 0, 1); },
  pol(r, a) { const t = (a * Math.PI) / 180; return [160 + r * Math.cos(t), 160 + r * Math.sin(t)]; },
  arc(r, a0, a1) { const p0 = this.pol(r, a0), p1 = this.pol(r, a1); return `M${P(p0[0])} ${P(p0[1])}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${P(p1[0])} ${P(p1[1])}`; },
  gaugeFrame() {
    const m = S.model, thr = ATHR[m];
    let g = `<path class="trk" d="${this.arc(118, 150, 390)}" style="fill:none;stroke-width:16;stroke-linecap:round"/>`;
    g += `<path class="z-ok" d="${this.arc(118, 150, this.ang(thr))}" style="fill:none;stroke-width:16;stroke-linecap:round"/>`;
    g += `<path class="z-alert" d="${this.arc(118, this.ang(thr), 390)}" style="fill:none;stroke-width:16"/>`;
    g += `<path d="${this.arc(68, 150, 390)}" style="fill:none;stroke:var(--panel-2);stroke-width:8;stroke-linecap:round"/><path class="rng" id="gRange" d="" style="fill:none;stroke-width:8;stroke-linecap:round"/>`;
    for (let v = 0; v <= this.GMAX; v += 250) {
      const a = this.ang(v), maj = v % 500 === 0, p0 = this.pol(maj ? 100 : 103, a), p1 = this.pol(108, a);
      g += `<line class="tick ${maj ? "maj" : ""}" x1="${P(p0[0])}" y1="${P(p0[1])}" x2="${P(p1[0])}" y2="${P(p1[1])}" style="stroke-width:${maj ? 2 : 1.2}"/>`;
      if (maj) { const p = this.pol(86, a); g += `<text class="tl" x="${P(p[0])}" y="${P(p[1]) + 4}" text-anchor="middle">${v === 0 ? 0 : fmt(v)}</text>`; }
    }
    const e0 = this.pol(108, this.ang(EVT)), e1 = this.pol(132, this.ang(EVT)), el = this.pol(146, this.ang(EVT));
    g += `<line class="evt" x1="${P(e0[0])}" y1="${P(e0[1])}" x2="${P(e1[0])}" y2="${P(e1[1])}"/><text class="evt-l" x="${P(el[0])}" y="${P(el[1])}" text-anchor="middle">PEAK</text>`;
    g += `<g class="needle" id="gNeedle" style="transform-origin:160px 160px;transform:rotate(150deg)"><line x1="160" y1="160" x2="262" y2="160" style="stroke:var(--ink);stroke-width:3.5;stroke-linecap:round"/></g>`;
    g += `<circle class="hub" cx="160" cy="160" r="10"/><circle class="hub2" cx="160" cy="160" r="4"/>`;
    $("#gauge").innerHTML = g;
    $("#alertRule").textContent = `Alert at ≥ ${fmt(thr)} Wh forecast`;
  },
  gauge(k, m, t) {
    const v = HOUR[m].md[k], lo = HOUR[m].lo[k], hi = HOUR[m].hi[k];
    $("#gNeedle").style.transform = `rotate(${P(this.ang(v))}deg)`;
    $("#gRange").setAttribute("d", this.arc(68, this.ang(lo), Math.max(this.ang(lo) + 0.5, this.ang(hi))));
    $("#gRange").style.stroke = mcol(m);
    $("#gModel").innerHTML = `<span class="sw" style="width:9px;height:9px;border-radius:50%;display:inline-block;background:${mcol(m)}"></span>${SHORT[m]}`;
    const a = new Date(t.getTime()), b = new Date(t.getTime() + 3600000);
    $("#gVal").innerHTML = `${fmt(v)}<small>Wh</small>`;
    $("#gSub").textContent = `${hhmm(a)}–${hhmm(b)} · 80 % range ${fmt(lo)}–${fmt(hi)} Wh`;
    let pill;
    if (v >= ATHR[m]) pill = `<span class="pill alert">${icon("alert")}Peak hour expected</span>`;
    else if (hi >= ATHR[m]) pill = `<span class="pill watch">${icon("eye")}Watch: range reaches alert level</span>`;
    else pill = `<span class="pill ok">${icon("check")}Normal hour</span>`;
    $("#gPill").innerHTML = pill;
  },

  /* ---------- right now */
  now(s, t) {
    const e = E[s], slot = slotOf(t), wk = isWeekend(t) ? "weekend" : "weekday", typ = DATA.profile[wk][slot];
    const d = (e - typ) / typ;
    $("#nowClock").textContent = `${dayLabel(t)} · ${hhmm(t)}`;
    $("#nowW").innerHTML = `${fmt(e * 6)}<small>W</small>`;
    $("#nowSub").innerHTML = `${fmt(e)} Wh in the last 10 minutes <span class="delta ${d >= 0 ? "up" : "down"}">${d >= 0 ? "+" : "−"}${fmt(Math.abs(d) * 100)} % vs typical</span>`;
    const mid = s - slot; let today = 0; for (let i = Math.max(0, mid); i <= s; i++) today += E[i];
    let lastH = 0; for (let i = s - 5; i <= s; i++) lastH += E[i];
    $("#nowRows").innerHTML = `
      <div class="row"><span>Typical for a ${wk} at ${hhmm(t)}</span><b>${fmt(typ)} Wh</b></div>
      <div class="row"><span>Last hour</span><b>${fmt(lastH)} Wh</b></div>
      <div class="row"><span>Lighting (last 10 min)</span><b>${fmt(SER.lights[s])} Wh</b></div>
      <div class="row"><span>Appliances today so far</span><b>${fmt(today / 1000, 2)} kWh · ${S.currency}${fmt((today / 1000) * S.tariff, 2)}</b></div>`;
    this.nowSpark();
  },
  nowSpark() {
    const s = sIdx(S.k), el = $("#nowSpark"), w = el.clientWidth || 300;
    const v = []; for (let i = s - 35; i <= s; i++) v.push(E[i]);
    el.innerHTML = spark(v, w, 54, "var(--energy)", { area: true, min: 0, width: 1.8 }) ;
  },

  /* ---------- next six intervals */
  six(k, m, t) {
    const qs = Array.from({ length: HZ }, (_, h) => [q(m, k, h, 0), q(m, k, h, 1), q(m, k, h, 2)]);
    const top = Math.max(200, ...qs.map((x) => x[2])) * 1.18;
    let low = 0; qs.forEach((x, h) => { if (x[1] < qs[low][1]) low = h; });
    const alert = HOUR[m].md[k] >= ATHR[m];
    $("#six").style.setProperty("--mcol", mcol(m));
    $("#six").innerHTML = qs.map(([a, b, c], h) => {
      const tt = new Date(t.getTime() + (h + 1) * 600000);
      return `<div class="col ${!alert && h === low ? "low" : ""}" title="${hhmm(tt)}: median ${fmt(b)} Wh, 80 % range ${fmt(a)}–${fmt(c)} Wh">
        <div class="rng" style="bottom:${P((a / top) * 100)}%;height:${P(Math.max(1.5, ((c - a) / top) * 100))}%"></div>
        <div class="med" style="bottom:${P((b / top) * 100)}%"></div>
        <div class="v" style="bottom:calc(${P((c / top) * 100)}% + 4px)">${fmt(b)}</div>
        <div class="l">${hhmm(tt)}</div></div>`;
    }).join("");
    const a = new Date(t.getTime() + low * 600000), b = new Date(a.getTime() + 600000);     // interval low: t+low*10 .. t+(low+1)*10
    const end = new Date(t.getTime() + 3600000);
    $("#sixTip").innerHTML = alert
      ? `<div class="tipline alert">${icon("alert")}<span><b>Peak hour expected.</b> Hold flexible loads such as the washing machine or dishwasher until after ${hhmm(end)}.</span></div>`
      : `<div class="tipline">${icon("bulb")}<span><b>Quietest slot: ${hhmm(a)}–${hhmm(b)}</b> at about ${fmt(qs[low][1])} Wh, a good moment to start a flexible load.</span></div>`;
  },

  /* ---------- main chart: measured, forecast made one hour earlier, next-hour fan */
  fan() {
    const el = $("#fan"), W = el.clientWidth, H = el.clientHeight;
    if (!W || !this.built) return;
    const k = S.k, s = sIdx(k), m = S.model, win = S.win;
    const from = Math.max(0, s - win + 1), to = s + HZ;
    const ml = 46, mr = 14, mt = 14, mb = 30;
    const shown = S.compare ? LIVE : [m];
    let ymax = 300;
    for (let i = from; i <= s; i++) ymax = Math.max(ymax, E[i]);
    for (let h = 0; h < HZ; h++) ymax = Math.max(ymax, q(m, k, h, 2));
    for (let i = from; i <= s; i++) { const kk = i - 6 - FO; if (kk >= 0) for (const mm of shown) ymax = Math.max(ymax, q(mm, kk, 5, hasRange(mm) ? 2 : 1)); }
    ymax = Math.ceil((ymax * 1.06) / 100) * 100;
    const X = lin(from, to, ml, W - mr), Y = lin(0, ymax, H - mb, mt);
    let g = "";
    // night shading 22:00 - 06:00
    let nightStart = null;
    for (let i = from; i <= to + 1; i++) {
      const hr = timeAt(i).getUTCHours(), night = hr >= 22 || hr < 6;
      if (night && nightStart === null && i <= to) nightStart = i;
      if ((!night || i > to) && nightStart !== null) { g += `<rect x="${P(X(nightStart))}" y="${mt}" width="${P(X(Math.min(i, to)) - X(nightStart))}" height="${H - mt - mb}" style="fill:var(--panel-2);opacity:.8"/>`; nightStart = null; }
    }
    g += `<rect x="${P(X(s))}" y="${mt}" width="${P(X(to) - X(s))}" height="${H - mt - mb}" style="fill:var(--accent-wash)"/>`;
    g += `<g class="ax">`;
    for (const v of niceTicks(0, ymax, 5)) g += `<line class="${v ? "gl" : "gl0"}" x1="${ml}" x2="${W - mr}" y1="${P(Y(v))}" y2="${P(Y(v))}"/><text x="${ml - 8}" y="${P(Y(v)) + 4}" text-anchor="end">${fmt(v)}</text>`;
    const pxH = (W - ml - mr) / ((to - from) / 6), stepH = [1, 2, 3, 6, 12, 24].find((h) => pxH * h >= 58) || 24;
    for (let i = from; i <= to; i++) {
      const d = timeAt(i);
      if (d.getUTCMinutes() === 0 && d.getUTCHours() % stepH === 0) {
        const lab = d.getUTCHours() === 0 ? dayLabel(d) : hhmm(d);
        g += `<text x="${P(X(i))}" y="${H - mb + 18}" text-anchor="middle" ${d.getUTCHours() === 0 ? 'style="fill:var(--ink-2)"' : ""}>${lab}</text>`;
        if (d.getUTCHours() === 0) g += `<line class="gl0" x1="${P(X(i))}" x2="${P(X(i))}" y1="${mt}" y2="${H - mb}"/>`;
      }
    }
    g += `</g>`;
    const pk = EVT / 6, lw = 176;
    let lx = ml + 6;                                       // put the label where the data stay below the line
    for (const c of [ml + 6, ml + (W - ml - mr) * 0.3, ml + (W - ml - mr) * 0.55, X(s) - lw - 10]) {
      const i0 = Math.max(from, Math.floor(X.inv(c))), i1 = Math.min(s, Math.ceil(X.inv(c + lw)));
      let mx = 0; for (let i = i0; i <= i1; i++) { mx = Math.max(mx, E[i]); const kk = i - 6 - FO; if (kk >= 0) mx = Math.max(mx, q(m, kk, 5, S.compare ? 1 : 2)); }
      if (mx < pk * 0.98) { lx = c; break; }
    }
    g += `<line x1="${ml}" x2="${W - mr}" y1="${P(Y(pk))}" y2="${P(Y(pk))}" style="stroke:var(--alert);stroke-width:1.3;stroke-dasharray:6 5;opacity:.9"/>
      <text x="${P(lx)}" y="${P(Y(pk)) - 6}" style="fill:var(--alert);font-size:11.5px;font-family:var(--font-display);letter-spacing:.06em;paint-order:stroke;stroke:var(--panel);stroke-width:4px">PEAK-HOUR LEVEL, PER 10 MIN</text>`;
    // forecasts made one hour earlier
    const xs = [], los = [], his = [], meds = {};
    for (const mm of shown) meds[mm] = [];
    for (let i = from; i <= s; i++) {
      const kk = i - 6 - FO; if (kk < 0) continue;
      xs.push(X(i));
      if (!S.compare) { los.push(Y(q(m, kk, 5, 0))); his.push(Y(q(m, kk, 5, 2))); }
      for (const mm of shown) meds[mm].push([X(i), Y(q(mm, kk, 5, 1))]);
    }
    if (!S.compare && xs.length) g += `<path d="${bandD(xs, los, his)}" style="fill:${mcol(m)};opacity:.17"/>`;
    for (const mm of shown) g += `<path d="${pathD(meds[mm])}" style="fill:none;stroke:${mcol(mm)};stroke-width:${S.compare ? 1.6 : 1.7};opacity:.95"/>`;
    // measured
    const mpts = []; for (let i = from; i <= s; i++) mpts.push([X(i), Y(E[i])]);
    g += `<path d="${pathD(mpts)}" style="fill:none;stroke:var(--measured);stroke-width:2;stroke-linejoin:round"/>`;
    // next-hour fan
    const fx = [X(s)], flo = [Y(E[s])], fhi = [Y(E[s])], fmed = [[X(s), Y(E[s])]];
    for (let h = 0; h < HZ; h++) { fx.push(X(s + h + 1)); flo.push(Y(q(m, k, h, 0))); fhi.push(Y(q(m, k, h, 2))); fmed.push([X(s + h + 1), Y(q(m, k, h, 1))]); }
    g += `<path d="${bandD(fx, flo, fhi)}" style="fill:${mcol(m)};opacity:.22"/>`;
    g += `<path d="${pathD(fmed)}" style="fill:none;stroke:${mcol(m)};stroke-width:2.4"/>`;
    for (let h = 1; h <= HZ; h++) g += `<circle cx="${P(fmed[h][0])}" cy="${P(fmed[h][1])}" r="3" style="fill:${mcol(m)};stroke:var(--panel);stroke-width:1.5"/>`;
    g += `<line class="now-line" x1="${P(X(s))}" x2="${P(X(s))}" y1="${mt}" y2="${H - mb}"/><text x="${P(X(s)) + 5}" y="${mt + 12}" style="fill:var(--ink-2);font-size:11.5px;font-family:var(--font-display);letter-spacing:.08em">NOW</text>`;
    g += `<g class="hov"></g><rect class="hit" x="${ml}" y="${mt}" width="${W - ml - mr}" height="${H - mt - mb}" style="fill:transparent"/>`;
    el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Measured appliance energy and forecasts">${g}</svg>`;
    el._st = { X, Y, from, to, s, k, m, mt, mb, H };
    if (!el._hov) {
      el._hov = true;
      el.addEventListener("pointermove", (ev) => {
        const st = el._st, r = el.getBoundingClientRect();
        const i = clamp(Math.round(st.X.inv(ev.clientX - r.left)), st.from, st.to);
        const xx = P(st.X(i)), d = timeAt(i);
        let rows = "", dots = "";
        if (i <= st.s) { rows += `<div class="r"><span><i style="background:var(--measured)"></i>Measured</span><b>${fmt(E[i])} Wh</b></div>`; dots += `<circle cx="${xx}" cy="${P(st.Y(E[i]))}" r="4" style="fill:var(--measured);stroke:var(--panel);stroke-width:2"/>`; }
        const kk = i - 6 - FO;
        const list = S.compare ? LIVE : [st.m];
        if (i <= st.s && kk >= 0) for (const mm of list) {
          const v = q(mm, kk, 5, 1);
          rows += `<div class="r"><span><i style="background:${mcol(mm)}"></i>${SHORT[mm]}, 1 h earlier</span><b>${fmt(v)} Wh</b></div>`;
          if (!S.compare) rows += `<div class="r"><span style="padding-left:15px">80 % range</span><b>${fmt(q(mm, kk, 5, 0))}–${fmt(q(mm, kk, 5, 2))}</b></div>`;
        }
        if (i > st.s) { const h = i - st.s - 1; rows += `<div class="r"><span><i style="background:${mcol(st.m)}"></i>Forecast</span><b>${fmt(q(st.m, st.k, h, 1))} Wh</b></div><div class="r"><span style="padding-left:15px">80 % range</span><b>${fmt(q(st.m, st.k, h, 0))}–${fmt(q(st.m, st.k, h, 2))}</b></div>`; }
        $(".hov", el).innerHTML = `<line class="cross" x1="${xx}" x2="${xx}" y1="${st.mt}" y2="${st.H - st.mb}"/>${dots}`;
        Tip.show(`<div class="t">${dayLabel(d)} · ${hhmm(d)}</div>${rows}`, ev.clientX, ev.clientY);
      });
      el.addEventListener("pointerleave", () => { const h = $(".hov", el); if (h) h.innerHTML = ""; Tip.hide(); });
    }
    const leg = [["Measured", "var(--measured)"]];
    if (S.compare) for (const mm of LIVE) leg.push([`${SHORT[mm]}, forecast made 1 h earlier`, mcol(mm)]);
    else leg.push([`${SHORT[m]}, forecast made 1 h earlier`, mcol(m)], ["80 % range", `color-mix(in srgb, ${mcol(m)} 30%, transparent)`, "box"]);
    leg.push(["Next hour", mcol(m), "box"], ["Night", "var(--panel-2)", "box"]);
    $("#fanLegend").innerHTML = legendHTML(leg);
  },

  /* ---------- ZigBee nodes and weather */
  nodes(s) {
    const tiles = $$("#nodes .node");
    DATA.rooms.forEach((r, i) => {
      const el = tiles[i], T = SER.T[i][s], RH = SER.RH[i][s], RH1 = SER.RH[i][Math.max(0, s - 6)];
      $(".tv .sw", el).style.background = tempColor(T);
      $(".tv b", el).textContent = `${fmt(T, 1)} °C`;
      $(".rh span", el).textContent = `${fmt(RH, 0)} %`;
      $(".rh i b", el).style.width = `${clamp(RH, 0, 100)}%`;
      const tv = []; for (let j = s - 35; j <= s; j++) tv.push(SER.T[i][j]);
      $(".spark", el).innerHTML = spark(tv, 120, 26, "var(--ink-2)", { width: 1.4 });
      let b = $(".badge", el);
      if (RH - RH1 > 5) { if (!b) el.insertAdjacentHTML("beforeend", '<span class="badge">humidity ↑</span>'); }
      else if (b) b.remove();
      const led = $(".led", el); led.classList.remove("on"); void led.offsetWidth; led.classList.add("on");
    });
  },
  weather(s) {
    const items = [["thermo", "Outside", `${fmt(SER.T_out[s], 1)}<small>°C</small>`], ["drop", "Humidity", `${fmt(SER.RH_out[s], 0)}<small>%</small>`],
      ["press", "Pressure", `${fmt(SER.Press[s], 0)}<small>mm Hg</small>`], ["wind", "Wind", `${fmt(SER.Wind[s], 1)}<small>m/s</small>`],
      ["mist", "Visibility", `${fmt(SER.Vis[s], 0)}<small>km</small>`], ["dew", "Dew point", `${fmt(SER.Tdew[s], 1)}<small>°C</small>`]];
    $("#wx").innerHTML = items.map(([ic, l, v]) => `<div><span>${icon(ic)}${l}</span><b>${v}</b></div>`).join("");
    const tv = []; for (let j = s - 143; j <= s; j++) tv.push(SER.T_out[j]);
    const lo = Math.min(...tv), hi = Math.max(...tv);
    $("#wxSpark").innerHTML = `<div class="panel-head" style="margin:14px 0 4px"><p class="eyebrow">Outside, last 24 h</p><span class="chip mono">${fmt(lo, 1)}–${fmt(hi, 1)} °C</span></div>
      ${spark(tv, $("#wxSpark").clientWidth || 300, 70, "var(--warm)", { area: true, width: 1.8 })}`;
  },

  /* ---------- alerts and accuracy since the count started */
  alerts() {
    const m = S.model, thr = ATHR[m], a = S.startK, z = S.k;
    let tp = 0, fp = 0, fn = 0;
    for (let j = a; j <= z - 6; j++) {
      const ev = YH[j] >= EVT, al = HOUR[m].md[j] >= thr;
      if (ev && al) tp++; else if (al) fp++; else if (ev) fn++;
    }
    $("#alertCounts").innerHTML = `<div><b style="color:var(--ok)">${tp}</b><span>Peak forecasts that were right</span></div>
      <div><b style="color:var(--watch)">${fp}</b><span>False alarms</span></div><div><b style="color:var(--alert)">${fn}</b><span>Peak forecasts missed</span></div>`;
    const items = [];
    for (let j = Math.max(a, 1); j <= z; j++) {
      const al = HOUR[m].md[j] >= thr, al0 = HOUR[m].md[j - 1] >= thr;
      const ev = YH[j] >= EVT, ev0 = YH[j - 1] >= EVT;
      const known = j + 6 <= z, t = timeAt(sIdx(j));
      if (al && !al0) {
        const hit = YH[j] >= EVT;                       // same rule as the F1 score: the coming hour was a peak hour
        items.push({ j, cls: !known ? "" : hit ? "hit" : "fa", ic: !known ? "clock" : hit ? "check" : "x",
          txt: !known ? "Alert raised, outcome pending" : hit ? "Alert raised, the hour was a peak" : "Alert raised, no peak (false alarm)", v: HOUR[m].md[j], t });
      }
      if (ev && !ev0 && !al && known) items.push({ j, cls: "miss", ic: "alert", txt: "Peak hour without an alert", v: YH[j], t });
    }
    items.sort((x, y) => y.j - x.j);
    if (!this.feedHold) $("#feed").innerHTML = items.length ? items.slice(0, 40).map((it) => `<li class="${it.cls}">${icon(it.ic)}<div>${it.txt}<br><time>${dayLabel(it.t)} · ${hhmm(it.t)}</time>${EXP ? ` · <button class="linkbtn why" type="button" data-j="${it.j}">Why?</button>` : ""}</div><b>${fmt(it.v)} Wh</b></li>`).join("")
      : `<li class="empty">No alerts yet in this replay. Press Play or jump to the next peak hour.</li>`;
  },
  score() {
    const a = S.startK, z = S.k - 6, list = LIVE.concat(["Persistence"]);
    const rows = list.map((m) => {
      let ae = 0, n = 0, he = 0, hn = 0, inr = 0, rn = 0, tp = 0, fp = 0, fn = 0;
      for (let j = a; j <= z; j++) {
        let hs = 0;
        for (let h = 0; h < HZ; h++) {
          const y = yAt(j, h), f = q(m, j, h, 1); ae += Math.abs(f - y); n++; hs += f;
          if (hasRange(m)) { rn++; if (y >= q(m, j, h, 0) && y <= q(m, j, h, 2)) inr++; }
        }
        he += Math.abs(hs - YH[j]); hn++;
        const ev = YH[j] >= EVT, al = HOUR[m].md[j] >= ATHR[m];
        if (ev && al) tp++; else if (al) fp++; else if (ev) fn++;
      }
      const pr = tp + fp ? tp / (tp + fp) : 0, rc = tp + fn ? tp / (tp + fn) : 0, f1 = pr + rc ? (2 * pr * rc) / (pr + rc) : null;
      return { m, mae: n ? ae / n : null, hour: hn ? he / hn : null, cov: rn ? inr / rn : null, f1: tp + fp + fn ? f1 : null };
    });
    const best = Math.min(...rows.filter((r) => r.mae != null).map((r) => r.mae));
    $("#scoreTbl").innerHTML = `<thead><tr><th>Model</th><th>MAE, Wh</th><th>Hour error</th><th>In 80 % range</th><th>Alert F1</th></tr></thead><tbody>${rows.map((r) =>
      `<tr class="${r.m === S.model ? "sel" : ""}"><td><span class="sw" style="background:${mcol(r.m)}"></span>${SHORT[r.m]}</td><td class="${r.mae === best ? "best" : ""}">${fmt(r.mae, 1)}</td>
      <td>${fmt(r.hour, 0)}</td><td>${r.cov == null ? "–" : pct(r.cov)}</td><td>${r.f1 == null ? "–" : fmt(r.f1, 2)}</td></tr>`).join("")}</tbody>`;
    const n = Math.max(0, z - a + 1), t0 = timeAt(sIdx(a));
    $("#scoreNote").textContent = n
      ? `${fmt(n)} forecasts with a known outcome since ${dayLabel(t0)} ${hhmm(t0)}. Over all three test weeks: Boosting ${fmt(MET["Gradient boosting"].MAE, 1)} Wh, LSTM ${fmt(MET.LSTM.MAE, 1)} Wh, Transformer ${fmt(MET.Transformer.MAE, 1)} Wh.`
      : "Outcomes appear once an hour has passed. Press Play.";
  },
};
viewInit.monitor = () => Mon.init();
viewShow.monitor = () => Mon.render(true);
bus.on("tick", () => { if (S.view === "monitor") Mon.render(); });
bus.on("model", () => { if (Mon.built) Mon.gaugeFrame(); });
