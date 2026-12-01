/* ===================================================================== alert explainer + sensor health
   Why the model raised an alert (exact Shapley split of the gradient-boosting forecast), what was happening
   in the house (room clues), and whether a sensor was faulty. Data: scripts/09_explain_alerts.py */
function decodeTyped(b64, Ctor) {
  const bin = atob(b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Ctor(u8.buffer);
}
const EXD = DATA.explain || null;
const EXP = EXD ? {
  phi: decodeTyped(EXD.phi, Int16Array), eff: decodeTyped(EXD.room_eff, Int16Array),
  rhRise: decodeTyped(EXD.rh_rise, Int16Array), rhZ: decodeTyped(EXD.rh_z, Int8Array),
  tRise: decodeTyped(EXD.t_rise, Int16Array), tZ: decodeTyped(EXD.t_z, Int8Array),
  lSum: decodeTyped(EXD.lights_sum, Int16Array),
} : null;
const ROOM_HINT = { 1: "cooking: oven, hob or kettle?", 2: "people busy in the living room?", 3: "washing machine or tumble dryer?",
  4: "someone working in the office?", 5: "shower or bath?", 7: "ironing?", 8: "someone in the teenager room?", 9: "someone in the parents' room?" };
const roomName = (i) => DATA.rooms[i].name.replace(" (north side)", "");
const signed = (v, d = 0) => `${v >= 0 ? "+" : "−"}${fmt(Math.abs(v), d)}`;
function channelName(c) {
  const m = c.match(/^(T|RH_)(\d)$/);
  if (m) return `${DATA.rooms[+m[2] - 1].name.replace("Outside (north side)", "Outside, north wall")} ${m[1] === "T" ? "temperature" : "humidity"} (${c})`;
  return { Appliances: "Appliance energy meter", lights: "Lighting energy meter", T_out: "Outside temperature", RH_out: "Outside humidity",
    Press_mm_hg: "Air pressure", Windspeed: "Wind speed", Visibility: "Visibility", Tdewpoint: "Dew point" }[c] || c;
}

const Explain = {
  /* rooms whose humidity or temperature rose unusually in the forecast hour (same rule as the analysis) */
  clues(k) {
    const out = [];
    DATA.rooms.forEach((r, i) => {
      if (r.id === 6) return;                                         // outside: weather, not an activity
      const j = k * 9 + i, rh = EXP.rhRise[j] / 100, rz = EXP.rhZ[j] / 10, tr = EXP.tRise[j] / 100, tz = EXP.tZ[j] / 10;
      const aRH = rz >= EXD.z_active && rh >= EXD.min_rise.RH, aT = tz >= EXD.z_active && tr >= EXD.min_rise.T;
      if (aRH || aT) out.push({ i, id: r.id, rh, rz, tr, tz, aRH, aT, score: Math.max(aRH ? rz : 0, aT ? tz : 0) });
    });
    return out.sort((a, b) => b.score - a.score);
  },
  faults(s) {
    const seen = new Set(), out = [];
    for (const f of EXD.faults) {
      if (f.a > s + 6 || f.b < s - 5) continue;
      const key = f.ch + "|" + f.kind;
      if (!seen.has(key)) { seen.add(key); out.push(f); }
    }
    return out;
  },
  assoc(ch) { return EXD.assoc.find((r) => r.channel === ch); },

  open(k) {
    if (!EXP) return;
    k = clamp(Math.round(k), 0, N - 1);
    const m = S.model, GB = "Gradient boosting", s = sIdx(k), t = timeAt(s), slot = slotOf(t);
    const a = new Date(t.getTime()), b = new Date(t.getTime() + 3600000);         // the forecast hour: now to now + 60 min
    const fc = HOUR[m].md[k], thr = ATHR[m], alert = fc >= thr, known = k + 6 <= S.k, peak = YH[k] >= EVT;
    const [pc, pic, ptxt] = !known ? (alert ? ["watch", "clock", "Alert raised: the hour is still to come"] : ["ok", "clock", "No alert: the hour is still to come"])
      : alert && peak ? ["ok", "check", "Correct alert: the hour was a peak"]
      : alert ? ["watch", "x", "False alarm: the hour was not a peak"]
      : peak ? ["alert", "alert", "Missed peak: no alert was raised"] : ["ok", "check", "Normal hour, no alert"];

    // 1 ---- why the model forecast this: exact Shapley split of the gradient-boosting next-hour total
    const ph = [0, 1, 2, 3, 4].map((g) => EXP.phi[k * 5 + g]);
    const base = EXD.base, gb = HOUR[GB].md[k], gthr = ATHR[GB];
    let lastH = 0, lightsH = 0;
    for (let i = s - 5; i <= s; i++) { lastH += E[i]; lightsH += SER.lights[i]; }
    const effs = DATA.rooms.map((_, r) => EXP.eff[k * 9 + r] / 10);
    let rTop = 0; effs.forEach((v, r) => { if (Math.abs(v) > Math.abs(effs[rTop])) rTop = r; });
    const dow = DAYS_L[t.getUTCDay()];
    const names = ["Recent energy use", "Time of day and week", "Lights", "Weather", "Room sensors (ZigBee)"];
    const sub = [`last hour ${fmt(lastH)} Wh · last 10 min ${fmt(E[s])} Wh`, `${dow} ${hhmm(t)}`, `${fmt(lightsH)} Wh in the last hour`,
      `${fmt(SER.T_out[s], 1)} °C outside`, `largest single room: ${roomName(rTop)} ${signed(effs[rTop], 1)} Wh`];
    let cum = base;
    const rows = [{ l: "Average forecast", sm: "over 48 random earlier moments", v: base, x0: 0, x1: base, kind: "base" }];
    ph.forEach((v, g) => { rows.push({ l: names[g], sm: sub[g], v, x0: cum, x1: cum + v, kind: v >= 0 ? "up" : "down" }); cum += v; });
    rows.push({ l: "Gradient-boosting forecast", sm: `for ${hhmm(a)}–${hhmm(b)}`, v: gb, x0: 0, x1: gb, kind: "total" });
    const lo = Math.min(0, ...rows.map((r) => Math.min(r.x0, r.x1)));
    const hi = Math.max(gthr, ...rows.map((r) => Math.max(r.x0, r.x1))) * 1.06;
    const X = (v) => ((v - lo) / (hi - lo)) * 100;
    const wf = rows.map((r) => `<div class="wf-row ${r.kind}"><span class="wf-l">${r.l}<small>${esc(r.sm)}</small></span>
      <span class="wf-track"><i class="${r.kind}" style="left:${P(X(Math.min(r.x0, r.x1)))}%;width:${P(Math.max(0.6, Math.abs(X(r.x1) - X(r.x0))))}%"></i><em class="thr" style="left:${P(X(gthr))}%"></em></span>
      <b class="wf-v">${r.kind === "base" || r.kind === "total" ? fmt(r.v) : signed(r.v)}</b></div>`).join("");
    const up = [`the last hour already used ${fmt(lastH)} Wh`, `${dow} at ${hhmm(t)} is usually a busy time`,
      `the lights were on (${fmt(lightsH)} Wh in the last hour)`, "of the weather", "of the room sensors"];
    const down = [`the last hour was quiet (${fmt(lastH)} Wh)`, `${dow} at ${hhmm(t)} is usually a quiet time`, "the lights were off",
      "of the weather", "of the room sensors"];
    const pos = ph.map((v, g) => [v, g]).filter(([v]) => v > 15).sort((x, y) => y[0] - x[0]);
    const neg = ph.map((v, g) => [v, g]).filter(([v]) => v < -15).sort((x, y) => x[0] - y[0]);
    let sent;
    if (gb >= base && pos.length) sent = `Above the average mainly because ${up[pos[0][1]]} (${signed(pos[0][0])} Wh)${pos[1] ? ` and ${up[pos[1][1]]} (${signed(pos[1][0])} Wh)` : ""}.`;
    else if (neg.length) sent = `Below the average mainly because ${down[neg[0][1]]} (${signed(neg[0][0])} Wh)${neg[1] ? ` and ${down[neg[1][1]]} (${signed(neg[1][0])} Wh)` : ""}.`;
    else sent = "No single input moved this forecast much.";
    sent += ` All 18 ZigBee channels together moved it by ${Math.abs(ph[4]) < 40 ? "only " : ""}${signed(ph[4])} Wh.`;
    const mnote = m === GB ? "" : `<p class="note">The split is calculated for gradient boosting, the model it can be done for exactly. The ${SHORT[m]} forecast at the same moment was ${fmt(fc)} Wh.</p>`;

    // 2 ---- what was happening in the house (from the recorded data, once the hour has passed)
    const clues = known ? this.clues(k) : [];
    let house;
    if (!known) {
      house = `<p class="ex-text muted">This hour has not happened yet in the replay. Press Play: the room clues appear once it has passed.</p>`;
    } else {
      const fq = [0, 1, 2, 3, 4, 5].map((h) => q(m, k, h, 1));
      const top = Math.max(EVT / 6, ...fq, ...[...Array(12)].map((_, i) => E[s - 5 + i])) * 1.12;
      const bars = [...Array(12)].map((_, i) => {
        const ii = s - 5 + i, v = E[ii], f = i >= 6, d = timeAt(ii);
        return `<div class="b ${f ? "f" : ""} ${f && v >= EVT / 6 ? "hi" : ""}" title="${hhmm(d)}: ${fmt(v)} Wh${f ? `, forecast ${fmt(fq[i - 6])} Wh` : ""}">
          <i style="height:${P((v / top) * 100)}%"></i>${f ? `<u style="bottom:${P((fq[i - 6] / top) * 100)}%;background:${mcol(m)}"></u>` : ""}${i % 3 === 0 ? `<span>${hhmm(d)}</span>` : ""}</div>`;
      }).join("");
      const cl = clues.length ? clues.map((c) => {
        const parts = [], usual = [];
        if (c.aRH) { parts.push(`humidity ${signed(c.rh, 1)} points`); usual.push(`${signed(EXD.rh_mean[slot][c.i], 1)} points`); }
        if (c.aT) { parts.push(`temperature ${signed(c.tr, 1)} °C`); usual.push(`${signed(EXD.t_mean[slot][c.i], 1)} °C`); }
        const as = this.assoc(c.aRH && (!c.aT || c.rz >= c.tz) ? `RH_${c.id}` : `T${c.id}`);
        return `<div class="clue">${icon("search")}<div><b>${roomName(c.i)}</b>: ${parts.join(" and ")} during the hour (usual at this time: ${usual.join(", ")}).
          <span class="h">${ROOM_HINT[c.id] || ""}</span>${as ? `<small>This sign comes with ${pct(as.share_of_peak_hours)} of all peak hours, against ${pct(as.share_expected_same_times, 1)} of ordinary hours at the same times${as.extra_wh_in_hour != null ? `; hours with it use about ${fmt(as.extra_wh_in_hour)} Wh more than usual` : ""}.</small>` : ""}</div></div>`;
      }).join("") : `<div class="clue none">${icon("info")}<div>No room shows an unusual change during this hour. The energy went to appliances that leave no trace on the temperature and humidity sensors, so the data cannot say which ones.</div></div>`;
      house = `<div class="ex-bars">${bars}<div class="pk" style="bottom:${P((EVT / 6 / top) * 100)}%"><span>peak pace</span></div><div class="split"></div></div>
        <div class="legend"><span><i class="box" style="background:var(--faint)"></i>hour before the forecast</span><span><i class="box" style="background:var(--energy)"></i>the forecast hour</span><span><i class="box" style="background:var(--alert)"></i>above peak pace (${fmt(EVT / 6)} Wh per 10 min)</span><span><i class="box" style="background:${mcol(m)};border-radius:50%;width:9px;height:9px"></i>${SHORT[m]} forecast</span></div>
        <p class="ex-text">Measured in the hour: <b>${fmt(YH[k])} Wh</b>, ${peak ? "a peak hour" : "not a peak hour"}. Lights: ${fmt(EXP.lSum[k])} Wh (usual at this time ${fmt(EXD.lights_mean[slot])} Wh).</p>${cl}`;
      if (peak && !alert) house += `<p class="ex-text">Peaks that start suddenly are hard to see coming: when this forecast was made, the last hour had used only ${fmt(lastH)} Wh.</p>`;
    }

    // 3 ---- sensor check
    const fl = this.faults(s);
    let chk = fl.length
      ? fl.map((f) => `<div class="chk">${icon("alert", "bad")}<div><b>${esc(channelName(f.ch))}</b>: ${esc(f.kind)}. This is a sensor fault.</div></div>`).join("")
        + fl.map((f) => {
          const node = DATA.rooms.findIndex((r) => f.ch === `RH_${r.id}` || f.ch === `T${r.id}`), ef = node >= 0 ? effs[node] : 0;
          const al = gb >= gthr, same = (gb - ef >= gthr) === al;
          return `<div class="chk">${icon("info")}<div>This node's readings changed the gradient-boosting forecast by ${signed(ef, 1)} Wh. ${same
            ? `Without them it would ${al ? "still raise the alert" : "still stay below the alert level"}, so the fault did not decide ${al ? "this alert" : "this forecast"}.`
            : "Without them the alert decision would change, so treat this alert with care."}</div></div>`;
        }).join("")
      : `<div class="chk">${icon("check", "good")}<div>All 9 ZigBee nodes and the weather feed read normally around this hour.</div></div>`;
    chk += `<div class="chk">${icon("check", "good")}<div>The appliance meter read normally (10 Wh steps, no gaps), so ${known && peak ? "the peak was real use" : "its readings are real use"}, not a meter fault.</div></div>`;

    const html = `<div class="ex">
      <div class="kicker">${icon("search")}${alert ? "Why this alert?" : "Why this forecast?"}</div>
      <h2>${dayLabel(a)} 2016, ${hhmm(a)}–${hhmm(b)}</h2>
      <p class="ex-sub">${SHORT[m]} forecast for the hour: <b>${fmt(fc)} Wh</b> · alert level ${fmt(thr)} Wh${known ? ` · measured <b>${fmt(YH[k])} Wh</b>` : ""}</p>
      <span class="pill ${pc}">${icon(pic)}${ptxt}</span>
      <section><h3><span>1</span>Why the model forecast this</h3><div class="wf">${wf}</div>
        <div class="legend" style="margin-top:8px"><span><i class="box" style="background:var(--warm)"></i>pushes the forecast up</span><span><i class="box" style="background:var(--cold)"></i>pushes it down</span><span><i class="dash" style="color:var(--alert)"></i>alert level ${fmt(gthr)} Wh</span></div>
        <p class="ex-text">${sent}</p>${mnote}</section>
      <section><h3><span>2</span>What was happening in the house</h3>${house}</section>
      <section><h3><span>3</span>Sensor check</h3>${chk}</section>
      <p class="note">The appliance meter measures all appliances together, so the room clues point to likely activities; they cannot prove which appliance was on.</p>
      <div class="ex-actions"><button class="btn" type="button" data-a="close">Close</button><button class="btn primary" type="button" data-a="3d">${icon("cube")}Replay this hour in the 3D house</button></div>
    </div>`;
    const box = overlay(html, "modal wide");
    const topClue = clues[0];
    box.querySelector('[data-a="close"]').addEventListener("click", closeOverlays);
    box.querySelector('[data-a="3d"]').addEventListener("click", () => {
      closeOverlays(); pause(); setK(k, "jump"); S.speed = 1; syncSegs();
      S.room = topClue ? topClue.i : null;
      go("twin");
      setTimeout(() => {
        const v = topClue && topClue.aRH && (!topClue.aT || topClue.rz >= topClue.tz) ? "rh" : "temp";
        const btn = $(`#heatSeg button[data-v="${v}"]`); if (btn) btn.click();
        play();
      }, 250);
    });
  },
};

/* ---------- sensors page: what happens in the house during peak hours, sensor health */
function renderCauses() {
  if (!EXD) { $("#pCauses").hidden = true; return; }
  const all = EXD.assoc.filter((r) => r.lift != null);
  const rows = all.slice().sort((a, b) => b.lift - a.lift).slice(0, 8);
  const top = rows[0], topRows = all.filter((r) => r.room === top.room).sort((a, b) => b.share_of_peak_hours - a.share_of_peak_hours);
  const second = rows.find((r) => r.room !== top.room && r.channel !== "lights");
  const none = 1 - EXD.summary.share_peaks_with_any_room_active;
  const hint = (r) => { const mm = r.channel.match(/(\d)$/); return mm ? ROOM_HINT[+mm[1]] : "people at home and active?"; };
  const label = (r) => (r.channel === "lights" ? "Lights on more than usual" : `${r.room}: ${r.signal.replace(" rise", "")} rises`);
  const mx = Math.max(...rows.map((r) => r.share_of_peak_hours));
  $("#causes").innerHTML = `<div class="cause-lead">${icon("search")}<p><b>Strongest clue: the ${top.room.toLowerCase()}.</b>
      Its ${topRows.map((r) => `${r.signal.replace(" rise", "")} rises unusually in ${pct(r.share_of_peak_hours)}`).join(" and its ")} of peak hours,
      against ${pct(topRows[0].share_expected_same_times, 1)} of ordinary hours at the same times of day, and those hours use about
      ${fmt(topRows[0].extra_wh_in_hour)} Wh more than usual: a ${hint(top).replace("?", "")} is the likely load.
      Next comes the ${second.room.toLowerCase()} (${pct(second.share_of_peak_hours)} of peak hours; ${hint(second).replace("?", "")}).
      In ${pct(none)} of peak hours no room shows any clue: those loads leave no trace on the sensors.</p></div>
    <div class="cause-key legend"><span><i class="box" style="background:var(--alert)"></i>share of peak hours with the sign</span><span><i class="box" style="background:var(--faint)"></i>share of ordinary hours at the same times of day</span></div>
    ${rows.map((r) => `<div class="cause-row"><div class="cause-l"><b>${label(r)}</b><small>${hint(r)}</small></div>
      <div class="cause-bars"><span class="cb peak" style="width:${P((r.share_of_peak_hours / mx) * 100)}%"></span><span class="cb base" style="width:${P((r.share_expected_same_times / mx) * 100)}%"></span></div>
      <div class="cause-v"><b>${pct(r.share_of_peak_hours)}</b><span> of peak hours</span><br><span class="muted">vs ${pct(r.share_expected_same_times, 1)} · ${fmt(r.lift, r.lift >= 10 ? 0 : 1)}× more often${r.extra_wh_in_hour != null ? ` · ${signed(r.extra_wh_in_hour)} Wh per hour` : ""}</span></div></div>`).join("")}`;
}
function renderHealth() {
  if (!EXD) { $("#pHealth").hidden = true; $("#pFault").hidden = true; return; }
  const rank = (r) => (r.status === "Fault" ? 0 : r.details ? 1 : 2);
  const H = EXD.health.slice().sort((a, b) => rank(a) - rank(b));
  const nf = H.filter((r) => r.status === "Fault").length;
  $("#healthChip").textContent = nf ? `${nf} faulty of ${H.length} signals` : `All ${H.length} signals OK`;
  $("#healthTbl").innerHTML = `<thead><tr><th>Signal</th><th>Status</th><th>Details</th></tr></thead><tbody>${H.map((r) =>
    `<tr><td>${esc(channelName(r.channel))}<div class="muted" style="font-size:12px">${esc(r.location)}</div></td>
      <td><span class="st ${r.status === "Fault" ? "bad" : "good"}">${r.status}</span></td>
      <td class="det">${esc(r.details || "normal range, no stuck readings")}</td></tr>`).join("")}</tbody>`;
  const f = EXD.faults.find((x) => x.ch === "RH_6" && /impossible/.test(x.kind) && x.a >= FO) || EXD.faults[0];
  if (!f) { $("#pFault").hidden = true; return; }
  const a = Math.max(0, f.a - slotOf(timeAt(f.a))), b = Math.min(SER.RH_out.length - 1, a + 3 * 144 - 1);
  const xs = []; for (let i = a; i <= b; i++) xs.push(i);
  const ri = DATA.rooms.findIndex((r) => `RH_${r.id}` === f.ch);
  $("#faultLegend").innerHTML = legendHTML([[`Sensor ${f.ch} on the north wall`, "var(--alert)"], ["Weather station, 12 km away", "var(--ink-2)", "dash"]]);
  Charts.add($("#faultChart"), () => lineChart($("#faultChart"), {
    x: xs, xTicks: xs.filter((i) => slotOf(timeAt(i)) % 72 === 0), xFmt: (i) => { const d = timeAt(i); return d.getUTCHours() === 0 ? dayLabel(d) : hhmm(d); },
    yMin: 0, yMax: 100, yTicks: [0, 25, 50, 75, 100], yTitle: "Humidity, %", label: "Outside humidity: faulty sensor against the weather station",
    series: [{ name: `Sensor ${f.ch}`, y: xs.map((i) => SER.RH[ri][i]), color: "var(--alert)", width: 2 },
      { name: "Weather station", y: xs.map((i) => SER.RH_out[i]), color: "var(--ink-2)", width: 1.6, dash: "5 4" }],
    tipFmt: (v) => `${fmt(v, 0)} %`, tipTitle: (i) => `${dayLabel(timeAt(i))} · ${hhmm(timeAt(i))}`, margin: { b: 30 },
  }));
  const ref = xs.filter((i) => SER.RH[ri][i] < 10).map((i) => SER.RH_out[i]);
  const rest = xs.filter((i) => SER.RH[ri][i] >= 10), gap = rest.reduce((t, i) => t + SER.RH_out[i] - SER.RH[ri][i], 0) / Math.max(1, rest.length);
  const fv = EXD.summary.fault_vs_peak;
  $("#faultNote").innerHTML = `The sensor drops to 1 % in the daytime while the weather station reads ${fmt(Math.min(...ref))}–${fmt(Math.max(...ref))} %:
    impossible outdoors, so the sensor is faulty${gap > 20 ? `, and at other times it still reads about ${fmt(gap)} points below the station` : ""}. It measures humidity, not energy, and faults are not linked to peaks: one was within an hour of
    ${pct(fv.share_of_peak_hours_with_fault)} of peak hours, the same as ordinary hours at those times (${pct(fv.expected_same_times)}).`;
}
