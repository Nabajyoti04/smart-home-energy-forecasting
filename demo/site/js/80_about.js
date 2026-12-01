/* ===================================================================== overview + about */
function initOverview() {
  const g = MET["Gradient boosting"], l = MET.LSTM, t = MET.Transformer, E2 = DATA.edge;
  const msLo = Math.min(E2.LSTM.ms_per_forecast_1_model, E2.Transformer.ms_per_forecast_1_model), msHi = Math.max(E2.LSTM.ms_per_forecast_1_model, E2.Transformer.ms_per_forecast_1_model);
  $("#heroFacts").innerHTML = [["database", `${fmt(DATA.data.rows)} readings`], ["wifi", "9 ZigBee nodes"], ["clock", "Forecast every 10 min"], ["zap", "Under 1 ms per network forecast"]]
    .map(([ic, txt]) => `<span class="chip">${icon(ic)}${txt}</span>`).join("");
  $("#statband").innerHTML = [
    [`${fmt(g.MAE, 1)}<small>Wh</small>`, "average error per 10-minute forecast, gradient boosting, unseen weeks"],
    [`${fmt(g.skill_vs_persistence * 100)}<small>%</small>`, "more accurate than repeating the last reading"],
    [`${fmt(g.coverage_80 * 100, 1)}<small>%</small>`, "of actual values inside the 80 % range (target 80 %)"],
    [`${fmt(msLo, 2)}–${fmt(msHi, 2)}<small>ms</small>`, "per network forecast on one CPU thread"],
  ].map(([v, l2]) => `<div class="stat"><div class="v">${v}</div><div class="l">${l2}</div></div>`).join("");
  $("#steps").innerHTML = [
    ["wifi", "Sense", "Nine ZigBee nodes (XBee radio, ATmega328P, DHT-22) report temperature and humidity in eight rooms and outside, about every 3.3 minutes."],
    ["cpu", "Collect", "A home gateway averages the readings to 10 minutes and adds two M-Bus energy meters and an airport weather feed."],
    ["brain", "Forecast", "A trained model turns the last hours of 32 channels into the next six 10-minute intervals: a median and an 80 % range."],
    ["bell", "Act", "The dashboard shows the coming hour, warns before a peak hour and suggests the quietest slot for flexible loads."],
  ].map(([ic, h, p], i) => `<div class="panel step"><span class="num">0${i + 1}</span><div class="ico">${icon(ic)}</div><h3>${h}</h3><p>${p}</p></div>`).join("");
  const rep = (split) => DATA.replication.find((r) => r.split === split && r.model === "GBM").R2;
  const abl = DATA.ablation.filter((r) => r.split === "test").map((r) => r.mae);
  const spread = Math.max(...abl) - Math.min(...abl);
  const mini = (rows, max, dec = 1, unit = "") => `<div class="mini">${rows.map(([n, v, c]) => `<div style="display:flex;align-items:center;gap:8px;font-size:12.5px;margin-top:5px"><span style="width:86px;color:var(--muted)">${n}</span><span style="flex:1;height:8px;border-radius:4px;background:var(--panel-3)"><span style="display:block;height:100%;width:${clamp(Math.abs(v) / max, 0, 1) * 100}%;background:${c};border-radius:4px"></span></span><b class="mono" style="font-weight:500;width:50px;text-align:right">${fmt(v, dec)}${unit}</b></div>`).join("")}</div>`;
  const ablRows = ["History + time", "+ lights", "+ weather", "+ ZigBee sensors (all)"].map((f) => [f.replace(" sensors (all)", "").replace("History + time", "History+time"), DATA.ablation.find((r) => r.features === f && r.split === "test").mae, "var(--m-gbm)"]);
  $("#findings").innerHTML = [
    ["Accuracy", `${fmt(g.MAE, 1)} Wh`, "Gradient boosting wins", "It beats both deep networks on error, ranges and alerts; the gaps are statistically significant.",
      mini([["Boosting", g.MAE, mcol("Gradient boosting")], ["LSTM", l.MAE, mcol("LSTM")], ["Transformer", t.MAE, mcol("Transformer")], ["Persistence", MET.Persistence.MAE, mcol("Persistence")]], 45), "#models"],
    ["Deep learning", `${fmt(l.skill_vs_persistence * 100)} %`, "The networks still earn their place", `The LSTM and Transformer beat every naive baseline (${fmt(l.skill_vs_persistence * 100)} % and ${fmt(t.skill_vs_persistence * 100)} % better than persistence) and run in under a millisecond.`,
      mini([["LSTM", l.skill_vs_persistence * 100, mcol("LSTM")], ["Transformer", t.skill_vs_persistence * 100, mcol("Transformer")], ["Boosting", g.skill_vs_persistence * 100, mcol("Gradient boosting")]], 30, 1, " %"), "#how"],
    ["Sensors", `${fmt(spread, 2)} Wh`, "Room sensors add almost nothing", "Lighting, weather and all 18 ZigBee channels together move the one-hour error by less than a tenth of a watt-hour.", mini(ablRows, 35, 2), "#sensors"],
    ["Honest testing", `${fmt(rep("random 75/25"), 2)} → ${fmt(rep("chronological 75/25"), 2)}`, "A random split hides a collapse", "The published set-up looks good on shuffled rows; tested on later days, its R² falls far below zero.",
      mini([["Shuffled rows", rep("random 75/25"), "var(--accent)"], ["Later days", rep("chronological 75/25"), "var(--alert)"]], 2.2, 2), "#models"],
  ].map(([k, v, h, p, extra, href]) => `<a class="panel finding" href="${href}" style="text-decoration:none;color:inherit"><div class="kicker" style="margin:0">${k}</div><div class="v" style="margin-top:12px">${v}</div><h3>${h}</h3><p>${p}</p>${extra}</a>`).join("");
  const io = new IntersectionObserver((e) => { Twin.heroVisible = e[0].isIntersecting; });
  io.observe($("#heroBox"));
}
function updateHud() {
  const s = sIdx(S.k), t = timeAt(s), m = S.model;
  $("#hudNow").innerHTML = `${fmt(E[s] * 6)}<small>W</small>`;
  $("#hudNext").innerHTML = `${fmt(HOUR[m].md[S.k])}<small>Wh</small>`;
  $("#hudDay").textContent = `Replay · ${dateLabel(t)}`;
  $("#hudTime").textContent = hhmm(t);
}
viewInit.overview = initOverview;
viewShow.overview = () => { Twin.attach($("#heroBox"), "hero"); updateHud(); };
bus.on("tick", () => { if (S.view === "overview") updateHud(); });
bus.on("model", () => { if (S.view === "overview") updateHud(); });

function initAbout() {
  $("#techChips").innerHTML = ["Python", "pandas", "scikit-learn", "PyTorch", "TorchScript", "ZigBee · XBee", "MQTT", "Three.js", "Streamlit"].map((t) => `<span class="chip">${t}</span>`).join("");
  $("#dataRows").innerHTML = [
    ["Dataset", `<a href="https://doi.org/10.24432/C5VC8G" target="_blank" rel="noopener">UCI Appliances Energy Prediction</a>`],
    ["Paper", `<a href="https://doi.org/10.1016/j.enbuild.2017.01.083" target="_blank" rel="noopener">Candanedo et al., 2017</a>`],
    ["Licence", "CC BY 4.0"], ["House", "Low-energy house, Stambruges, Belgium"], ["Period", "11 Jan – 27 May 2016, 10-min steps"], ["Weather", "Chièvres Airport, 12 km away"],
  ].map(([a, b]) => `<div class="row"><span>${a}</span><b style="font-family:var(--font-body);font-weight:500;white-space:normal;text-align:right">${b}</b></div>`).join("");
  $("#refs").innerHTML = [
    "Candanedo, L. M., Feldheim, V., Deramaix, D. (2017). Data driven prediction models of energy use of appliances in a low-energy house. Energy and Buildings, 140, 81–97.",
    "Candanedo, L. (2017). Appliances Energy Prediction [Dataset]. UCI Machine Learning Repository. doi:10.24432/C5VC8G",
    "Attarde, K., Sayyad, J. (2024). A CNN and BiLSTM fusion approach toward precise appliance energy forecasts. Int. J. Intelligent Engineering and Systems, 17(3).",
    "Kong, W. et al. (2019). Short-term residential load forecasting based on LSTM recurrent neural network. IEEE Trans. Smart Grid, 10(1), 841–851.",
    "Grinsztajn, L., Oyallon, E., Varoquaux, G. (2022). Why do tree-based models still outperform deep learning on typical tabular data? NeurIPS.",
    "Hochreiter, S., Schmidhuber, J. (1997). Long short-term memory. Neural Computation, 9(8), 1735–1780.",
    "Vaswani, A. et al. (2017). Attention is all you need. NeurIPS.",
    "Koenker, R., Bassett, G. (1978). Regression quantiles. Econometrica, 46(1), 33–50.",
    "Diebold, F. X., Mariano, R. S. (1995). Comparing predictive accuracy. J. Business & Economic Statistics, 13(3), 253–263.",
    "International Energy Agency. Buildings. iea.org/topics/buildings",
  ].map((r) => `<li>${esc(r)}</li>`).join("");
}
viewInit.about = initAbout;
