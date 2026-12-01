/* ===================================================================== sensors view + 3D energy skyline */
const SKY_T0 = Date.parse(DATA.sky.start + "T00:00:00Z");
const SKY_TEST_D0 = Math.round((Date.parse(META.test_start.replace(" ", "T") + ":00Z") - SKY_T0) / 864e5);
function threeBox(box, o = {}) {                                  // small helper: renderer + camera + controls in a box
  const R = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  R.outputEncoding = THREE.sRGBEncoding; R.setClearColor(0x000000, 0); R.setPixelRatio(PR());
  R.domElement.style.touchAction = "pan-y";
  box.prepend(R.domElement);
  Object.assign(R.domElement.style, { position: "absolute", inset: "0", width: "100%", height: "100%" });
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(o.fov || 38, 1.6, 0.1, 500);
  const ctl = new THREE.OrbitControls(cam, R.domElement);
  ctl.enableDamping = true; ctl.dampingFactor = 0.08; ctl.enableZoom = false; ctl.enablePan = false;
  const lab = document.createElement("div"); lab.className = "labels"; box.appendChild(lab);
  const fit = () => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; R.setPixelRatio(PR()); R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
  new ResizeObserver(fit).observe(box); fit();
  const vis = { on: true };
  new IntersectionObserver((e) => { vis.on = e[0].isIntersecting; }).observe(box);
  return { R, scene, cam, ctl, lab, fit, vis };
}

const Sky = {
  ready: false, mode: "test", grow: 1, tags: [],
  init() {
    const T = threeBox($("#skyBox"));
    Object.assign(this, T);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4652, 0.95));
    const d = new THREE.DirectionalLight(0xffffff, 0.9); d.position.set(18, 30, 22); this.scene.add(d);
    this.plate = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), new THREE.MeshStandardMaterial({ color: 0x1c2835, roughness: 0.9 }));
    this.plate.position.y = -0.1; this.scene.add(this.plate);
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    this.inst = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.05 }), DATA.sky.days * 24);
    this.inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.inst.frustumCulled = false;
    this.scene.add(this.inst);
    this.caps = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xff6b5a, emissive: 0xff3b2a, emissiveIntensity: 0.35, roughness: 0.5 }), DATA.sky.days * 24);
    this.caps.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.caps.frustumCulled = false; this.caps.raycast = () => {};
    this.scene.add(this.caps);
    const cg = new THREE.EdgesGeometry(geo);
    this.cursor = new THREE.LineSegments(cg, new THREE.LineBasicMaterial({ color: 0xffffff })); this.scene.add(this.cursor);
    this.dummy = new THREE.Object3D(); this.col = new THREE.Color();
    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let down = null;
    const pick = (e) => {
      const r = this.R.domElement.getBoundingClientRect();
      ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ptr, this.cam);
      const hit = ray.intersectObject(this.inst, false)[0];
      return hit ? { d: Math.floor(hit.instanceId / 24), h: hit.instanceId % 24 } : null;
    };
    this.R.domElement.addEventListener("pointermove", (e) => {
      if (e.buttons) return Tip.hide();
      const p = pick(e);
      if (!p) { Tip.hide(); this.R.domElement.style.cursor = "grab"; return; }
      const v = DATA.sky.hours[p.d][p.h], day = new Date(SKY_T0 + p.d * 864e5), inTest = p.d >= SKY_TEST_D0;
      this.R.domElement.style.cursor = inTest ? "pointer" : "grab";
      Tip.show(`<div class="t">${dayLabel(day)} · ${pad(p.h)}:00–${pad((p.h + 1) % 24)}:00</div><b>${fmt(v)} Wh</b> in the hour${v >= EVT ? `<br><span style="color:var(--alert)">peak hour</span>` : ""}${inTest ? "<br><span class='muted'>Click to replay this hour</span>" : ""}`, e.clientX, e.clientY);
    });
    this.R.domElement.addEventListener("pointerleave", () => Tip.hide());
    this.R.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
    this.R.domElement.addEventListener("pointerup", (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
      const p = pick(e); if (!p || p.d < SKY_TEST_D0) return;
      const k = kOfTime(SKY_T0 + p.d * 864e5 + p.h * 36e5 - 6e5);
      if (k < 0 || k >= N) return;
      Tip.hide(); setK(k, "jump"); go("monitor");
      const t = timeAt(sIdx(k) + 1);
      toast("Replaying that hour", `${dayLabel(t)}, ${hhmm(t)}–${pad((t.getUTCHours() + 1) % 24)}:00. Press Play to watch it.`, "play");
    });
    $("#skySeg").innerHTML = [["test", "Test weeks"], ["all", "All 137 days"]].map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${v === this.mode}">${t}</button>`).join("");
    $("#skySeg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; this.mode = b.dataset.v; for (const x of $$("#skySeg button")) x.setAttribute("aria-pressed", x === b); this.build(); });
    $("#skyLegend").innerHTML = `<span><i class="box" style="background:linear-gradient(90deg,#16323a,#2dd4bf)"></i>Hourly appliance energy (taller and brighter = more)</span>
      <span><i class="box" style="background:#ff6b5a;height:5px"></i>Red cap: peak hour, at least ${fmt(EVT)} Wh</span><span><i class="box" style="background:transparent;border:1.5px solid var(--ink)"></i>Replay position</span>`;
    this.ready = true;
    this.theme();
    this.build();
  },
  theme() { if (this.ready) this.plate.material.color.setStyle(cssv("--panel-3") || "#1c2835"); },
  build() {
    const test = this.mode === "test", d0 = test ? SKY_TEST_D0 : 0, nd = DATA.sky.days - d0;
    this.dz = test ? 1.1 : 0.27; this.bd = test ? 0.84 : 0.22; this.d0 = d0; this.nd = nd;
    this.plate.scale.set(24 + 1, 1, nd * this.dz + 1);
    this.target = [];
    for (let d = 0; d < DATA.sky.days; d++) for (let h = 0; h < 24; h++) {
      const i = d * 24 + h, v = DATA.sky.hours[d][h];
      const on = d >= d0 && v != null;
      this.target[i] = on ? Math.max(0.04, (v / 1000) * 3.2) : 0;
      if (on) {
        const t = Math.pow(clamp(v / 1600, 0, 1), 0.7);
        this.col.setStyle(mix("#16323a", "#2dd4bf", t));
        this.inst.setColorAt(i, this.col);
      }
    }
    if (this.inst.instanceColor) this.inst.instanceColor.needsUpdate = true;
    this.grow = 0; this.place();
    const far = nd * this.dz;
    this.cam.position.set(test ? 9 : 12, test ? 17 : 23, test ? 30 : 41);
    this.ctl.target.set(0, test ? 1.6 : 2.2, test ? 0.5 : 0); this.ctl.update();
    this.cam.far = 400; this.cam.updateProjectionMatrix();
    // axis labels
    this.lab.innerHTML = ""; this.tags = [];
    const add = (txt, x, y, z) => { const el = document.createElement("div"); el.className = "tag3d"; el.style.pointerEvents = "none"; el.innerHTML = txt; this.lab.appendChild(el); this.tags.push({ el, v: new THREE.Vector3(x, y, z) }); };
    for (const h of [0, 6, 12, 18]) add(`<b>${pad(h)}:00</b>`, h - 11.5, 0, far / 2 + 1.4);
    for (let d = d0; d < DATA.sky.days; d++) {
      const day = new Date(SKY_T0 + d * 864e5);
      if ((test && day.getUTCDay() === 6) || (!test && day.getUTCDate() === 1)) add(test ? dayLabel(day) : MONTHS[day.getUTCMonth()], -13.6, 0, this.zOf(d));
    }
    this.cursorAt();
  },
  zOf(d) { return (d - this.d0 - (this.nd - 1) / 2) * this.dz; },
  place() {
    const e = 1 - Math.pow(1 - this.grow, 3);
    for (let d = 0; d < DATA.sky.days; d++) for (let h = 0; h < 24; h++) {
      const i = d * 24 + h, ht = this.target[i] * e;
      this.dummy.position.set(h - 11.5, 0, this.zOf(d));
      this.dummy.scale.set(ht ? 0.84 : 0, ht || 0.0001, ht ? this.bd : 0);
      this.dummy.updateMatrix(); this.inst.setMatrixAt(i, this.dummy.matrix);
      const v = DATA.sky.hours[d][h], cap = ht && v >= EVT;
      this.dummy.position.y = cap ? ht : 0;
      this.dummy.scale.set(cap ? 0.9 : 0, cap ? 0.16 : 0.0001, cap ? this.bd + 0.06 : 0);
      this.dummy.updateMatrix(); this.caps.setMatrixAt(i, this.dummy.matrix);
    }
    this.inst.instanceMatrix.needsUpdate = true; this.caps.instanceMatrix.needsUpdate = true;
    this.inst.computeBoundingSphere?.();
  },
  cursorAt() {
    if (!this.ready) return;
    const t = timeAt(sIdx(S.k) + 1), d = Math.floor((t.getTime() - SKY_T0) / 864e5), h = t.getUTCHours();
    const ok = d >= this.d0 && d < DATA.sky.days && DATA.sky.hours[d][h] != null;
    this.cursor.visible = ok;
    if (ok) { const ht = this.target[d * 24 + h]; this.cursor.position.set(h - 11.5, 0, this.zOf(d)); this.cursor.scale.set(0.98, ht + 0.25, this.bd + 0.14); this.cursor.material.color.setStyle(cssv("--ink") || "#ffffff"); }
  },
  frame(t, dt) {
    if (!this.ready || S.view !== "sensors" || !this.vis.on) return;
    if (this.grow < 1) { this.grow = Math.min(1, this.grow + dt / 0.9); this.place(); }
    this.ctl.update();
    this.R.render(this.scene, this.cam);
    const w = this.R.domElement.clientWidth, h = this.R.domElement.clientHeight, v = new THREE.Vector3();
    for (const tg of this.tags) {
      v.copy(tg.v).project(this.cam);
      tg.el.style.display = v.z < 1 ? "" : "none";
      tg.el.style.transform = `translate(${P((v.x * 0.5 + 0.5) * w)}px, ${P((-v.y * 0.5 + 0.5) * h)}px) translate(-50%, -50%)`;
    }
  },
};

const ROOM_LABEL = (c) => {
  const m = c.match(/^(T|RH_)(\d)$/);
  if (!m) return { T_out: "Outside temp (weather)", RH_out: "Outside humidity (weather)", Press_mm_hg: "Pressure (weather)", Windspeed: "Wind speed (weather)",
    Visibility: "Visibility (weather)", Tdewpoint: "Dew point (weather)", lights: "Lighting energy" }[c] || c;
  const r = DATA.rooms[+m[2] - 1].name.replace(" (north side)", "");
  return `${r} ${m[1] === "T" ? "temp" : "humidity"} (${c})`;
};
function initSensors() {
  // ablation
  const sets = ["History + time", "+ lights", "+ weather", "+ ZigBee sensors (all)"];
  const ab = sets.map((f) => {
    const rows = DATA.ablation.filter((r) => r.features === f);
    const cv = rows.filter((r) => r.split.startsWith("cv"));
    return { f, n: rows[0].n_features, cv: cv.reduce((a, r) => a + r.mae, 0) / cv.length, test: rows.find((r) => r.split === "test").mae };
  });
  Charts.add($("#ablChart"), () => barChart($("#ablChart"), {
    cats: ab.map((r) => `${r.f.replace(" (all)", "")}\n${r.n} inputs`), yMin: 0, yMax: 40, yTitle: "MAE, Wh", label: "Ablation", valueFmt: (v) => fmt(v, 2), groupW: 0.7, labelSize: 11,
    series: [{ name: "Cross-validation", values: ab.map((r) => r.cv), color: "var(--m-pers)" }, { name: "Test weeks", values: ab.map((r) => r.test), color: "var(--m-gbm)" }],
    margin: { b: 46 },
  }));
  $("#ablChart").insertAdjacentHTML("beforebegin", `<div class="legend" style="margin-bottom:6px">${legendHTML([["Cross-validation", "var(--m-pers)", "box"], ["Test weeks", "var(--m-gbm)", "box"]])}</div>`);
  // permutation importance
  const imp = DATA.importance.slice().sort((a, b) => b.mae_increase_wh - a.mae_increase_wh);
  Charts.add($("#impChart"), () => hbarChart($("#impChart"), {
    cats: imp.map((r) => r.group), values: imp.map((r) => r.mae_increase_wh), labelW: Math.min(230, $("#impChart").clientWidth * 0.45),
    colors: imp.map((r) => (r.kind === "ZigBee room" ? "var(--accent)" : "var(--m-pers)")), fmt: (v) => fmt(v, 2), xMin: -0.5, label: "Permutation importance",
    tipExtra: (i) => (imp[i].kind === "ZigBee room" ? "<br><span class='muted'>Click to see the room in 3D</span>" : ""),
    onClick: (c) => { const m = c.match(/\(T(\d)/); if (!m || +m[1] === 6) return; S.room = +m[1] - 1; go("twin"); },
  }));
  $("#impChart").insertAdjacentHTML("afterend", `<div class="legend" style="margin-top:6px">${legendHTML([["ZigBee room", "var(--accent)", "box"], ["Other input group", "var(--m-pers)", "box"]])}</div>`);
  // correlations
  const cor = Object.entries(DATA.data.correlations).sort((a, b) => b[1] - a[1]);
  Charts.add($("#corChart"), () => hbarChart($("#corChart"), {
    cats: cor.map(([c]) => ROOM_LABEL(c)), values: cor.map(([, v]) => v), xMin: -0.25, xMax: 0.25, rowH: 17, labelW: Math.min(240, $("#corChart").clientWidth * 0.48),
    colors: cor.map(([, v]) => (v >= 0 ? "var(--warm)" : "var(--cold)")), fmt: (v) => fmt(v, 2), label: "Correlation with appliance energy",
  }));
  // autocorrelation
  const lags = [[1, "10 min"], [2, "20 min"], [3, "30 min"], [6, "1 h"], [36, "6 h"], [72, "12 h"], [144, "24 h"], [288, "48 h"]];
  Charts.add($("#acfChart"), () => barChart($("#acfChart"), {
    cats: lags.map((l) => l[1]), yMin: -0.2, yMax: 1, yTicks: [0, 0.5, 1], yFmt: (v) => fmt(v, 1), valueFmt: (v) => fmt(v, 2), label: "Autocorrelation", labelSize: 10.5,
    series: [{ name: "Autocorrelation", values: lags.map((l) => DATA.data.acf[String(l[0])]), colors: lags.map((l) => (l[0] <= 6 ? "var(--accent)" : l[0] >= 144 ? "var(--m-lstm)" : "var(--m-pers)")) }],
    margin: { b: 30, t: 18 },
  }));
  const ds = DATA.data;
  $("#energyRows").innerHTML = [
    ["Appliance energy, whole dataset", `${fmt(ds.total_kwh, 0)} kWh`], ["Per day, on average", `${fmt(ds.total_kwh / ds.days, 1)} kWh`],
    ["Typical 10 minutes (median)", `${fmt(ds.energy_wh["50%"])} Wh`], ["Busiest 10 minutes", `${fmt(ds.energy_wh.max)} Wh`],
    ["Peak hour (top 10 % of hours)", `≥ ${fmt(EVT)} Wh`], ["Lights off", pct(ds.lights_zero_share, 0) + " of the time"],
  ].map(([a, b]) => `<div class="row"><span>${a}</span><b>${b}</b></div>`).join("");
  // daily profile
  const slots = Array.from({ length: 144 }, (_, i) => i);
  $("#profLegend").innerHTML = legendHTML([["Weekdays", "var(--ink-2)"], ["Weekends", "var(--accent)"]]);
  Charts.add($("#profChart"), () => lineChart($("#profChart"), {
    x: slots, xTicks: [0, 18, 36, 54, 72, 90, 108, 126, 143], xFmt: (i) => `${pad(Math.floor(i / 6))}:${pad((i % 6) * 10)}`, yMin: 0, yTitle: "Wh per 10 min", label: "Daily profile",
    series: [{ name: "Weekdays", y: DATA.profile.weekday, color: "var(--ink-2)", width: 2 }, { name: "Weekends", y: DATA.profile.weekend, color: "var(--accent)", width: 2.2 }],
    tipFmt: (v) => `${fmt(v)} Wh`,
  }));
  renderCauses();
  renderHealth();
  Sky.init();
}
viewInit.sensors = initSensors;
bus.on("frame", (t, dt) => Sky.frame(t, dt));
bus.on("tick", () => { if (S.view === "sensors") Sky.cursorAt(); });
bus.on("theme", () => { Sky.theme(); Sky.cursorAt(); });
bus.on("quality", () => Sky.ready && Sky.fit());
