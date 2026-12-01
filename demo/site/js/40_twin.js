/* ===================================================================== 3D digital twin of the house (Three.js) */
THREE.ColorManagement.legacyMode = false;
const PR = () => (S.quality === "high" ? Math.min(devicePixelRatio || 1, 2) : S.quality === "balanced" ? Math.min(devicePixelRatio || 1, 1.5) : 1);
const RAMP3D = {
  temp: ["#3b82f6", "#c9d1d9", "#ef4444"],                     // diverging around 21 C
  rh: ["#e8dcc0", "#2563eb"],                                  // sequential
  imp: ["#2a3644", "#2dd4bf"],                                 // sequential
};
function ramp3d(mode, v) {
  if (mode === "temp") { const t = clamp((v - 21) / 5, -1, 1); return t < 0 ? mix(RAMP3D.temp[1], RAMP3D.temp[0], -t) : mix(RAMP3D.temp[1], RAMP3D.temp[2], t); }
  if (mode === "rh") return mix(RAMP3D.rh[0], RAMP3D.rh[1], clamp((v - 30) / 20, 0, 1));
  return mix(RAMP3D.imp[0], RAMP3D.imp[1], clamp(v / 0.21, 0, 1));
}
const IMP_BY_ROOM = (() => {                                  // permutation importance per sensor index
  const out = {};
  for (const r of DATA.importance) { const m = r.group.match(/\(T(\d)/); if (m) out[+m[1] - 1] = r.mae_increase_wh; }
  return out;
})();
const IMP_RANK = (() => {
  const rooms = Object.entries(IMP_BY_ROOM).filter(([i]) => +i !== 5).sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(rooms.map(([i], r) => [i, r + 1]));
})();

const Twin = {
  ready: false, mode: null, explode: 0, explodeTo: 0, side: 0, sideTo: 0, onlyFloor: null, hideUpper: false, roof: false, labels: true, net: true, spin: false,
  heroVisible: true, tween: null, packets: [], lastSpawn: 0, sel: null,
  // room layout (illustrative). i = index into DATA.rooms; -1 = room without a sensor
  LAYOUT: [
    { i: 1, f: 0, x0: -6, x1: 0, z0: -4.5, z1: 0 }, { i: 0, f: 0, x0: 0, x1: 6, z0: -4.5, z1: 0 },
    { i: 3, f: 0, x0: -6, x1: -2, z0: 0, z1: 4.5 }, { i: -1, f: 0, x0: -2, x1: 2, z0: 0, z1: 4.5, name: "Hall" },
    { i: 2, f: 0, x0: 2, x1: 6, z0: 0, z1: 4.5 },
    { i: 8, f: 1, x0: -6, x1: 0, z0: -4.5, z1: 0 }, { i: 7, f: 1, x0: 0, x1: 6, z0: -4.5, z1: 0 },
    { i: 4, f: 1, x0: -6, x1: -2, z0: 0, z1: 4.5 }, { i: -1, f: 1, x0: -2, x1: 2, z0: 0, z1: 3.3, name: "Landing" },
    { i: 6, f: 1, x0: 2, x1: 6, z0: 0, z1: 4.5 },
  ],

  init() {
    const stage = document.createElement("div"); stage.className = "stage";
    const R = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    R.outputEncoding = THREE.sRGBEncoding; R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.05;
    R.shadowMap.enabled = S.quality === "high"; R.shadowMap.type = THREE.PCFSoftShadowMap;
    R.setPixelRatio(PR());
    stage.appendChild(R.domElement);
    const lab = document.createElement("div"); lab.className = "labels"; stage.appendChild(lab);
    this.R = R; this.stage = stage; this.labelsEl = lab;
    const scene = new THREE.Scene(); this.scene = scene;
    scene.fog = new THREE.Fog(0x0b1220, 45, 150);
    const cam = new THREE.PerspectiveCamera(38, 1.6, 0.1, 400); cam.position.set(15, 11, 17); this.cam = cam;
    const ctl = new THREE.OrbitControls(cam, R.domElement);
    ctl.target.set(0, 2.4, 0); ctl.enableDamping = true; ctl.dampingFactor = 0.08; ctl.minDistance = 9; ctl.maxDistance = 48;
    ctl.maxPolarAngle = Math.PI * 0.485; ctl.autoRotateSpeed = 0.55; ctl.enablePan = true; ctl.screenSpacePanning = true;
    this.ctl = ctl;

    // lights
    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x3a4a3a, 0.6); scene.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.2); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.left = -18; sun.shadow.camera.right = 18; sun.shadow.camera.top = 18; sun.shadow.camera.bottom = -18;
    sun.shadow.camera.near = 1; sun.shadow.camera.far = 90; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02;
    scene.add(sun); scene.add(sun.target); this.sun = sun;
    this.moon = new THREE.DirectionalLight(0x8fb0ff, 0.0); this.moon.position.set(-20, 30, -10); scene.add(this.moon);
    this.lampG = new THREE.PointLight(0xffc477, 0, 14, 1.6); this.lampG.position.set(0, 2.2, 0); scene.add(this.lampG);
    this.lampU = new THREE.PointLight(0xffc477, 0, 14, 1.6); scene.add(this.lampU);

    this.buildSky(); this.buildGround(); this.buildHouse(); this.buildPower(); this.buildNetwork(); this.buildTags();

    // picking
    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let down = null;
    R.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
    R.domElement.addEventListener("pointerup", (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6 || this.mode !== "full") return;
      const r = R.domElement.getBoundingClientRect();
      ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ptr, cam);
      const hit = ray.intersectObjects(this.pickables, false)[0];
      if (hit && hit.object.userData.room != null) this.select(hit.object.userData.room); else this.select(null);
    });
    R.domElement.addEventListener("pointermove", (e) => {
      if (this.mode !== "full" || e.buttons) return;
      const r = R.domElement.getBoundingClientRect();
      ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ptr, cam);
      const hit = ray.intersectObjects(this.pickables, false)[0];
      R.domElement.style.cursor = hit ? "pointer" : "grab";
      this.hover = hit ? hit.object.userData.room : null;
    });
    new ResizeObserver(() => this.resize()).observe(stage);
    this.ready = true;
    this.update();
  },

  /* ---------- world */
  buildSky() {
    const g = new THREE.SphereGeometry(160, 32, 16);
    const col = new Float32Array(g.attributes.position.count * 3);
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    this.skyMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, toneMapped: false, depthWrite: false }));
    this.scene.add(this.skyMesh);
    // stars
    const n = 500, sp = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = Math.random() * Math.PI * 2, v = Math.random() * 0.45 + 0.08;
      sp[i * 3] = 140 * Math.cos(u) * Math.cos(v); sp[i * 3 + 1] = 140 * Math.sin(v); sp[i * 3 + 2] = 140 * Math.sin(u) * Math.cos(v);
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 0.9, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    this.scene.add(this.stars);
  },
  paintSky(top, bottom) {
    const g = this.skyMesh.geometry, pos = g.attributes.position, col = g.attributes.color;
    const a = new THREE.Color(top), b = new THREE.Color(bottom), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 160, t = Math.pow(clamp(y, 0, 1), 0.55);
      c.copy(b).lerp(a, y < 0 ? 0 : t);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    this.scene.fog.color.copy(b);
  },
  buildGround() {
    const ground = new THREE.Mesh(new THREE.CircleGeometry(70, 64), new THREE.MeshStandardMaterial({ color: 0x4b6347, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; this.scene.add(ground);
    const pathM = new THREE.MeshStandardMaterial({ color: 0xb9b2a6, roughness: 1 });
    const path = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 9), pathM); path.rotation.x = -Math.PI / 2; path.position.set(0.8, 0.012, 9.1); path.receiveShadow = true; this.scene.add(path);
    const terrace = new THREE.Mesh(new THREE.BoxGeometry(13.2, 0.12, 10.2), new THREE.MeshStandardMaterial({ color: 0x8d949b, roughness: 0.95 }));
    terrace.position.y = 0.0; terrace.receiveShadow = true; this.scene.add(terrace);
    // soft contact shadow (always on, cheap)
    const cv = document.createElement("canvas"); cv.width = cv.height = 128; const cx = cv.getContext("2d");
    const gr = cx.createRadialGradient(64, 64, 10, 64, 64, 64); gr.addColorStop(0, "rgba(0,0,0,.55)"); gr.addColorStop(1, "rgba(0,0,0,0)");
    cx.fillStyle = gr; cx.fillRect(0, 0, 128, 128);
    const cs = new THREE.Mesh(new THREE.PlaneGeometry(22, 18), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
    cs.rotation.x = -Math.PI / 2; cs.position.y = 0.065; this.scene.add(cs);
    // trees and bushes
    const trunkM = new THREE.MeshStandardMaterial({ color: 0x6b4f3a, roughness: 1 });
    const leafM = [0x3f7a4a, 0x4b8a52, 0x356b40].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true }));
    const trees = [[-11, -6.5, 1.1], [-13, 1.5, 0.9], [-10.5, 8.5, 1.2], [-9.5, 15.5, 0.8], [4.5, -11, 1.0], [11.5, -8, 1.15], [13.5, 8.5, 0.95], [-15, -10, 1.3], [16, -1.5, 0.9]];
    trees.forEach(([x, z, s], i) => {
      const t = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14 * s, 0.2 * s, 1.4 * s, 6), trunkM); trunk.position.y = 0.7 * s; trunk.castShadow = true;
      const c1 = new THREE.Mesh(new THREE.ConeGeometry(1.25 * s, 2.4 * s, 7), leafM[i % 3]); c1.position.y = 2.2 * s; c1.castShadow = true;
      const c2 = new THREE.Mesh(new THREE.ConeGeometry(0.95 * s, 1.9 * s, 7), leafM[(i + 1) % 3]); c2.position.y = 3.2 * s; c2.castShadow = true;
      t.add(trunk, c1, c2); t.position.set(x, 0, z); t.rotation.y = i; this.scene.add(t);
    });
    for (const [x, z, s] of [[-7.4, 5.6, 0.6], [-7.9, 7.0, 0.5], [7.2, -5.6, 0.55], [7.6, 6.4, 0.45], [-7.3, -5.4, 0.5]]) {
      const b = new THREE.Mesh(new THREE.IcosahedronGeometry(s, 0), leafM[1]); b.position.set(x, s * 0.7, z); b.castShadow = true; this.scene.add(b);
    }
  },
  buildHouse() {
    const house = new THREE.Group(); this.scene.add(house); this.house = house;
    const gf = new THREE.Group(), uf = new THREE.Group(); uf.position.y = 3.0; house.add(gf, uf); this.floors = [gf, uf];
    const M = {
      wall: new THREE.MeshStandardMaterial({ color: 0xe3ebf2, transparent: true, opacity: 0.13, roughness: 0.15, depthWrite: false, side: THREE.DoubleSide }),
      part: new THREE.MeshStandardMaterial({ color: 0xe3ebf2, transparent: true, opacity: 0.08, roughness: 0.2, depthWrite: false, side: THREE.DoubleSide }),
      edge: new THREE.LineBasicMaterial({ color: 0xd6ecff, transparent: true, opacity: 0.55 }),
      edgeIn: new THREE.LineBasicMaterial({ color: 0xd6ecff, transparent: true, opacity: 0.22 }),
      slab: new THREE.MeshStandardMaterial({ color: 0xaab3bc, roughness: 0.9 }),
      light: new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.7 }),
      wood: new THREE.MeshStandardMaterial({ color: 0xa47c55, roughness: 0.8 }),
      fabric: new THREE.MeshStandardMaterial({ color: 0x5f6f80, roughness: 0.95 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x262d35, roughness: 0.6 }),
      metal: new THREE.MeshStandardMaterial({ color: 0xc3cad1, roughness: 0.35, metalness: 0.4 }),
      bed: new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 0.9 }),
      roof: new THREE.MeshStandardMaterial({ color: 0x39424d, roughness: 0.8, side: THREE.DoubleSide }),
      door: new THREE.MeshStandardMaterial({ color: 0x6b4a33, roughness: 0.8 }),
    };
    this.M = M;
    const box = (w, h, d, mat, x, y, z, parent, o = {}) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z);
      if (o.cast !== false) m.castShadow = true; m.receiveShadow = true; parent.add(m);
      if (o.edges) { const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), o.edges); e.position.copy(m.position); parent.add(e); }
      return m;
    };
    this.box = box;
    const WH = 2.8, T = 0.16;
    this.rooms = []; this.pickables = [];
    for (const fl of [0, 1]) {
      const G = this.floors[fl];
      box(12.3, 0.2, 9.3, M.slab, 0, -0.1, 0, G, { cast: fl === 1 });
      // exterior walls
      box(12.3, WH, T, M.wall, 0, WH / 2, -4.5, G, { edges: M.edge, cast: false });
      box(12.3, WH, T, M.wall, 0, WH / 2, 4.5, G, { edges: M.edge, cast: false });
      box(T, WH, 9, M.wall, -6, WH / 2, 0, G, { edges: M.edge, cast: false });
      box(T, WH, 9, M.wall, 6, WH / 2, 0, G, { edges: M.edge, cast: false });
      // partitions
      box(12, WH, 0.06, M.part, 0, WH / 2, 0, G, { edges: M.edgeIn, cast: false });
      box(0.06, WH, 4.5, M.part, 0, WH / 2, -2.25, G, { edges: M.edgeIn, cast: false });
      box(0.06, WH, 4.5, M.part, -2, WH / 2, 2.25, G, { edges: M.edgeIn, cast: false });
      box(0.06, WH, 4.5, M.part, 2, WH / 2, 2.25, G, { edges: M.edgeIn, cast: false });
    }
    // rooms: heat-map floor tiles
    for (const L of this.LAYOUT) {
      const G = this.floors[L.f], w = L.x1 - L.x0 - 0.1, d = L.z1 - L.z0 - 0.1, cx = (L.x0 + L.x1) / 2, cz = (L.z0 + L.z1) / 2;
      const mat = new THREE.MeshStandardMaterial({ color: L.i < 0 ? 0x9aa3ab : 0xc9d1d9, roughness: 0.75, emissive: 0x000000 });
      const tile = box(w, 0.06, d, mat, cx, 0.03, cz, G, { cast: false });
      const room = { ...L, cx, cz, tile, mat, name: L.i >= 0 ? DATA.rooms[L.i].name : L.name };
      if (L.i >= 0) { tile.userData.room = L.i; this.pickables.push(tile); }
      // selection outline
      const ol = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(L.x1 - L.x0 - 0.12, WH - 0.1, L.z1 - L.z0 - 0.12)),
        new THREE.LineBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.95 }));
      ol.position.set(cx, WH / 2, cz); ol.visible = false; G.add(ol); room.outline = ol;
      this.rooms.push(room);
      this.furnish(room, G);
    }
    // stairs in the hall and the landing railing
    for (let i = 0; i < 9; i++) { const h = (i + 1) * 0.31; box(0.36, h, 0.95, M.light, -1.45 + i * 0.36, h / 2, 3.9, gf); }
    box(4, 0.9, 0.05, M.part, 0, 0.45, 3.32, uf, { edges: M.edge, cast: false });
    // windows (lit by the lighting meter) and the front door
    this.winMat = new THREE.MeshStandardMaterial({ color: 0x9fc3e0, emissive: 0xffc46b, emissiveIntensity: 0.1, roughness: 0.08, metalness: 0.25, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
    const win = (G, x, y, z, rotY, w = 1.0, h = 1.25) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.winMat); m.position.set(x, y, z); m.rotation.y = rotY; G.add(m); };
    for (const fl of [0, 1]) {
      const G = this.floors[fl], y = 1.55;
      for (const x of [-4.6, -2.8, 3.0, 4.7]) { win(G, x, y, 4.6, 0); win(G, x, y, -4.6, Math.PI); }
      if (fl === 1) win(G, 0, y, 4.6, 0);
      for (const z of [-2.6, 2.4]) { win(G, 6.1, y, z, Math.PI / 2); win(G, -6.1, y, z, -Math.PI / 2); }
    }
    const door = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 2.1), M.door); door.position.set(0.8, 1.05, 4.59); gf.add(door);
    box(1.6, 0.14, 1.0, M.slab, 0.8, 0.07, 5.05, house);
    // roof (gable along x), part of the upper floor group so it lifts with it
    const roof = new THREE.Group(); roof.position.y = 2.8; uf.add(roof); this.roofG = roof;
    const ang = Math.atan2(2.1, 4.9), len = Math.hypot(2.1, 4.9);
    for (const sgn of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(12.9, 0.14, len + 0.15), M.roof);
      p.position.set(0, 1.05, sgn * 2.45); p.rotation.x = sgn * ang; p.castShadow = true; p.receiveShadow = true; roof.add(p);
    }
    const tri = new THREE.Shape(); tri.moveTo(-4.5, 0); tri.lineTo(4.5, 0); tri.lineTo(0, 1.95); tri.closePath();
    for (const sgn of [-1, 1]) {
      const gab = new THREE.Mesh(new THREE.ShapeGeometry(tri), M.wall); gab.rotation.y = Math.PI / 2; gab.position.set(sgn * 6, 0, 0); roof.add(gab);
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(gab.geometry), M.edge); e.rotation.copy(gab.rotation); e.position.copy(gab.position); roof.add(e);
    }
    roof.visible = false;
    // sensor nodes
    this.nodes = [];
    const nodeM = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.5 });
    for (const room of this.rooms.filter((r) => r.i >= 0)) {
      const G = this.floors[room.f];
      const n = new THREE.Group(); n.position.set(room.x0 + 0.14, 1.65, room.cz + (room.i === 1 || room.i === 8 ? -1.2 : 0)); G.add(n);
      this.addNode(n, room.i, nodeM, 1);
    }
    const out = new THREE.Group(); out.position.set(-3.0, 1.85, -4.72); out.rotation.y = -Math.PI / 2; gf.add(out);
    this.addNode(out, 5, nodeM, 1);
    // home gateway on a small table in the hall
    box(0.7, 0.8, 0.45, M.wood, -1.25, 0.4, 0.55, gf);
    const gw = new THREE.Group(); gw.position.set(-1.25, 0.86, 0.55); gf.add(gw);
    box(0.42, 0.1, 0.28, M.dark, 0, 0, 0, gw);
    for (const dx of [-0.14, 0.14]) { const a = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.38, 6), M.dark); a.position.set(dx, 0.22, -0.1); gw.add(a); }
    const gled = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 8), new THREE.MeshBasicMaterial({ color: 0x2dd4bf })); gled.position.set(0.15, 0.06, 0.15); gw.add(gled);
    this.gateway = gw;
    // energy meter on the east wall
    const meter = new THREE.Group(); meter.position.set(6.2, 1.7, 2.6); gf.add(meter);
    box(0.16, 0.55, 0.4, M.light, 0, 0, 0, meter);
    this.meterDisp = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.12), new THREE.MeshBasicMaterial({ color: 0xf5b642 }));
    this.meterDisp.rotation.y = Math.PI / 2; this.meterDisp.position.set(0.085, 0.1, 0); meter.add(this.meterDisp);
    this.meter = meter;
  },
  addNode(g, i, mat, s) {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.09 * s, 0.26 * s, 0.18 * s), mat); body.castShadow = true; g.add(body);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.05 * s, 12, 12), new THREE.MeshBasicMaterial({ color: 0x2dd4bf })); led.position.set(0.06 * s, 0.07 * s, 0); g.add(led);
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 16), new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0, depthWrite: false }));
    halo.position.copy(led.position); g.add(halo);
    body.userData.room = i; this.pickables.push(body);
    this.nodes.push({ i, g, led, halo, pulse: 0 });
  },
  furnish(r, G) {
    const M = this.M, b = this.box, { x0, x1, z0, z1, cx, cz } = r;
    switch (r.name) {
      case "Living room":
        b(2.6, 0.42, 0.95, M.fabric, cx - 0.4, 0.27, cz + 1.0, G); b(2.6, 0.55, 0.22, M.fabric, cx - 0.4, 0.62, cz + 1.42, G);
        b(1.1, 0.34, 0.6, M.wood, cx - 0.4, 0.23, cz - 0.15, G); b(1.9, 0.45, 0.42, M.dark, cx - 0.4, 0.28, z0 + 0.35, G);
        b(1.5, 0.85, 0.06, M.dark, cx - 0.4, 0.98, z0 + 0.3, G); b(3.0, 0.012, 2.2, M.light, cx - 0.4, 0.07, cz + 0.4, G, { cast: false });
        break;
      case "Kitchen":
        b(4.6, 0.9, 0.62, M.light, cx - 0.4, 0.5, z0 + 0.42, G); b(4.65, 0.05, 0.68, M.dark, cx - 0.4, 0.97, z0 + 0.42, G);
        b(0.75, 1.95, 0.7, M.metal, x1 - 0.5, 1.03, z0 + 0.45, G); b(1.8, 0.75, 0.95, M.wood, cx - 0.6, 0.43, cz + 0.65, G);
        for (const dx of [-0.6, 0.6]) b(0.38, 0.45, 0.38, M.fabric, cx - 0.6 + dx, 0.28, cz + 1.45, G);
        break;
      case "Office":
        b(1.6, 0.75, 0.7, M.wood, cx + 0.2, 0.43, z1 - 0.5, G); b(0.62, 0.4, 0.05, M.dark, cx + 0.2, 1.05, z1 - 0.72, G);
        b(0.5, 0.5, 0.5, M.fabric, cx + 0.2, 0.31, z1 - 1.25, G); b(0.36, 1.85, 1.3, M.wood, x0 + 0.3, 0.98, cz - 0.6, G);
        break;
      case "Laundry room":
        for (const dx of [0.45, 1.15]) { b(0.62, 0.86, 0.62, M.light, x1 - dx, 0.49, z1 - 0.45, G);
          const d = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.02, 20), M.dark); d.rotation.x = Math.PI / 2; d.position.set(x1 - dx, 0.52, z1 - 0.77); G.add(d); }
        b(1.2, 0.05, 0.4, M.wood, x0 + 0.9, 1.6, z1 - 0.3, G);
        break;
      case "Parents room":
        b(1.9, 0.5, 2.1, M.bed, cx - 0.6, 0.31, z0 + 1.22, G); b(2.0, 1.05, 0.1, M.wood, cx - 0.6, 0.58, z0 + 0.14, G);
        b(2.0, 2.1, 0.6, M.wood, x1 - 1.3, 1.11, z1 - 0.38, G);
        break;
      case "Teenager room":
        b(1.05, 0.45, 2.0, M.bed, x1 - 0.7, 0.29, z0 + 1.15, G); b(1.4, 0.75, 0.6, M.wood, x0 + 1.2, 0.43, z0 + 0.42, G);
        b(0.48, 0.48, 0.48, M.fabric, x0 + 1.2, 0.3, z0 + 1.05, G);
        break;
      case "Bathroom":
        b(0.85, 0.55, 1.75, M.bed, x0 + 0.58, 0.34, cz - 0.6, G); b(0.62, 0.85, 0.45, M.light, cx + 0.6, 0.49, z1 - 0.32, G);
        b(0.4, 0.42, 0.6, M.bed, cx + 0.9, 0.27, z0 + 0.45, G);
        break;
      case "Ironing room":
        b(1.35, 0.04, 0.4, M.light, cx - 0.2, 0.92, cz, G);
        for (const dx of [-0.35, 0.35]) { const l = b(0.04, 0.95, 0.04, M.metal, cx - 0.2 + dx, 0.47, cz, G); l.rotation.z = dx > 0 ? 0.35 : -0.35; }
        b(1.3, 1.6, 0.45, M.fabric, x1 - 0.9, 0.86, z1 - 0.35, G);
        break;
      default: break;
    }
  },
  buildPower() {
    const M = this.M, pole = new THREE.Group(); pole.position.set(10.2, 0, 2.6); this.scene.add(pole);
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 6.6, 8), M.wood); p.position.y = 3.3; p.castShadow = true; pole.add(p);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 1.6), M.wood); arm.position.y = 6.15; arm.castShadow = true; pole.add(arm);
    for (const dz of [-0.6, 0, 0.6]) { const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.22, 8), M.light); ins.position.set(0, 6.32, dz); pole.add(ins); }
    this.cable = new THREE.CatmullRomCurve3([new THREE.Vector3(10.2, 6.42, 2.6), new THREE.Vector3(8.7, 4.6, 2.6), new THREE.Vector3(7.2, 3.1, 2.6), new THREE.Vector3(6.3, 2.0, 2.6)]);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(this.cable, 40, 0.025, 6, false), M.dark); this.scene.add(tube);
    this.sparks = [];
    const sg = new THREE.SphereGeometry(0.075, 10, 10);
    this.sparkMat = new THREE.MeshBasicMaterial({ color: 0xffc04d, transparent: true, opacity: 0.95, toneMapped: false });
    for (let i = 0; i < 26; i++) { const m = new THREE.Mesh(sg, this.sparkMat); this.scene.add(m); this.sparks.push({ m, u: i / 26 }); }
  },
  buildNetwork() {
    this.links = new THREE.Group(); this.scene.add(this.links);
    this.linkMat = new THREE.LineDashedMaterial({ color: 0x2dd4bf, dashSize: 0.18, gapSize: 0.14, transparent: true, opacity: 0.5 });
    this.linkLines = this.nodes.map(() => { const l = new THREE.Line(new THREE.BufferGeometry(), this.linkMat); this.links.add(l); return l; });
    this.pktGeo = new THREE.SphereGeometry(0.075, 10, 10);
    this.pktMat = new THREE.MeshBasicMaterial({ color: 0x5eead4, toneMapped: false });
    for (let i = 0; i < 48; i++) { const m = new THREE.Mesh(this.pktGeo, this.pktMat); m.visible = false; this.scene.add(m); this.packets.push({ m, t: 0, on: false, n: 0, delay: 0 }); }
    this.refreshLinks();
  },
  curveFor(n) {
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    n.led.getWorldPosition(a); this.gateway.getWorldPosition(b); b.y += 0.3;
    const mid = a.clone().lerp(b, 0.5); mid.y = Math.max(a.y, b.y) + 1.6;
    return new THREE.QuadraticBezierCurve3(a, mid, b);
  },
  refreshLinks() {
    this.house.updateMatrixWorld(true);
    this.curves = this.nodes.map((n) => this.curveFor(n));
    this.curves.forEach((c, i) => { const g = this.linkLines[i].geometry; g.setFromPoints(c.getPoints(24)); this.linkLines[i].computeLineDistances(); g.attributes.position.needsUpdate = true; g.computeBoundingSphere(); });
  },
  buildTags() {
    this.tags = [];
    const add = (cls, obj, off, room) => {
      const el = document.createElement("div"); el.className = "tag3d " + cls; this.labelsEl.appendChild(el);
      if (room != null) { el.dataset.room = room; el.addEventListener("click", () => this.select(room)); }
      const t = { el, obj, off: new THREE.Vector3(...off), room }; this.tags.push(t); return t;
    };
    for (const r of this.rooms) if (r.i >= 0) add("room", this.floors[r.f], [r.cx, 2.55, r.cz], r.i);
    this.tagOut = add("room", this.floors[0], [-3.0, 2.6, -5.2], 5);
    this.tagGw = add("gw", this.floors[0], [-1.25, 1.75, 0.55], null);
    this.tagMeter = add("meter", this.floors[0], [6.4, 2.35, 2.6], null);
    this.tmpV = new THREE.Vector3();
  },

  /* ---------- placement in the page */
  attach(container, mode) {
    if (!this.ready) this.init();
    if (this.stage.parentNode !== container) container.prepend(this.stage);
    this.mode = mode;
    const full = mode === "full";
    this.ctl.enableZoom = full; this.ctl.enablePan = full;
    this.R.domElement.style.touchAction = full ? "none" : "pan-y";
    this.ctl.autoRotate = full ? this.spin : true;
    this.roofG.visible = full ? this.roof : true;
    this.labelsEl.hidden = !full;
    if (!full) { this.explodeTo = 0; this.select(null, true); this.flyTo("hero", true); }
    this.resize(); this.update();
  },
  resize() {
    const w = this.stage.clientWidth, h = this.stage.clientHeight;
    if (!w || !h) return;
    this.R.setPixelRatio(PR()); this.R.setSize(w, h, false);
    this.cam.aspect = w / h; this.cam.fov = w / h < 1 ? 50 : 38; this.cam.updateProjectionMatrix();
  },
  setQuality() {
    if (!this.ready) return;
    const sh = S.quality === "high";
    if (this.R.shadowMap.enabled !== sh) { this.R.shadowMap.enabled = sh; this.scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => (m.needsUpdate = true)); }); }
    this.resize();
  },
  VIEWS: {
    hero: { p: [15.5, 9.5, 17.5], t: [0, 2.2, 0], ex: 0 }, overview: { p: [15, 11, 17], t: [0, 2.4, 0], ex: 0 },
    ground: { p: [9, 12.5, 13], t: [0, 0.6, 0], ex: 0, hide: true }, upper: { p: [9, 15.5, 13], t: [0, 3.6, 0], ex: 0, only: 1 },
    top: { p: [0.01, 37, 6.4], t: [0, 0, 5.2], ex: 0, side: 1 }, exploded: { p: [16, 15, 18.5], t: [0, 3.8, 0], ex: 1 },
  },
  flyTo(name, instant) {
    const v = this.VIEWS[name]; if (!v) return;
    this.explodeTo = v.ex; this.sideTo = v.side || 0; this.onlyFloor = v.only ?? null; this.setUpper(!v.hide);
    if (instant || !this.ready) { this.cam.position.set(...v.p); this.ctl.target.set(...v.t); this.ctl.update(); return; }
    this.tween = { p0: this.cam.position.clone(), t0: this.ctl.target.clone(), p1: new THREE.Vector3(...v.p), t1: new THREE.Vector3(...v.t), u: 0 };
  },
  setUpper(on) {
    this.hideUpper = !on; this.floors[1].visible = on;
    this.nodes.forEach((n, ni) => { this.linkLines[ni].visible = on || this.rooms.find((r) => r.i === n.i)?.f !== 1; });
  },
  focusRoom(i) {
    const r = this.rooms.find((x) => x.i === i);
    if (!r) { if (i === 5) this.tween = { p0: this.cam.position.clone(), t0: this.ctl.target.clone(), p1: new THREE.Vector3(-6, 6, -16), t1: new THREE.Vector3(-3, 1.6, -4.6), u: 0 }; return; }
    this.explodeTo = 0; this.sideTo = 0; this.onlyFloor = r.f === 1 ? 1 : null; this.setUpper(r.f === 1);
    const y = r.f === 0 ? 0.5 : 3.5, tgt = new THREE.Vector3(r.cx, y, r.cz);
    const dir = new THREE.Vector3(r.cx * 0.5 + 4, 0, r.cz * 0.5 + 6).normalize();
    const p1 = tgt.clone().add(dir.multiplyScalar(13)); p1.y = y + 11.5;
    this.tween = { p0: this.cam.position.clone(), t0: this.ctl.target.clone(), p1, t1: tgt, u: 0 };
  },

  /* ---------- data -> scene */
  update() {
    if (!this.ready) return;
    const s = sIdx(S.k), t = timeAt(s), hr = t.getUTCHours() + t.getUTCMinutes() / 60;
    // sun and sky (approximate mid-May sun path at 50.5 N; sunrise ~06:00, sunset ~21:30)
    const f = (hr - 6.0) / (21.5 - 6.0), elev = f > 0 && f < 1 ? Math.sin(Math.PI * f) * 58 : -12 * Math.sin(Math.PI * clamp(Math.abs(f < 0 ? f : f - 1) * 2, 0, 1)) - 1;
    const az = 55 + 250 * clamp(f, 0, 1), er = (elev * Math.PI) / 180, ar = (az * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.sin(ar) * Math.cos(er), Math.sin(Math.max(er, 0.05)), -Math.cos(ar) * Math.cos(er)).normalize();
    this.sun.position.copy(dir).multiplyScalar(40); this.sun.target.position.set(0, 0, 0);
    const day = clamp((elev - 4) / 16, 0, 1), dusk = clamp((elev + 6) / 10, 0, 1) * (1 - day);
    const night = 1 - clamp((elev + 6) / 10, 0, 1);
    const top = new THREE.Color("#060b16").lerp(new THREE.Color("#2b3d6b"), dusk).lerp(new THREE.Color("#3f80d4"), day);
    const bot = new THREE.Color("#0d1424").lerp(new THREE.Color("#e48a5c"), dusk).lerp(new THREE.Color("#bcd8f2"), day);
    this.paintSky(top, bot);
    this.sun.intensity = 1.5 * day + 0.6 * dusk;
    this.sun.color.set(day > 0.5 ? 0xfff4e2 : 0xffb37a);
    this.hemi.intensity = 0.18 + 0.5 * day + 0.2 * dusk;
    this.moon.intensity = 0.32 * night;
    this.stars.material.opacity = 0.85 * night;
    this.night = night;
    // windows and interior light follow the lighting meter
    const L = SER.lights[s];
    const glow = (L > 0 ? 0.55 + Math.min(L, 60) / 35 : 0.06) * (0.2 + 0.8 * Math.max(night, dusk * 0.7));
    this.winMat.emissiveIntensity = glow;
    this.lampG.intensity = L > 0 ? (0.4 + L / 40) * (0.3 + 0.7 * night) : 0;
    this.lampU.intensity = this.lampG.intensity * 0.8;
    // rooms
    for (const r of this.rooms) {
      if (r.i < 0) continue;
      const v = S.heat === "temp" ? SER.T[r.i][s] : S.heat === "rh" ? SER.RH[r.i][s] : IMP_BY_ROOM[r.i] ?? 0;
      r.mat.color.setStyle(ramp3d(S.heat, v));
    }
    for (const n of this.nodes) n.led.material.color.setStyle(ramp3d("temp", SER.T[n.i][s]));
    // power line
    this.power = E[s] * 6;
    this.sparkMat.color.set(E[s] >= EVT / 6 ? 0xff5a4a : 0xffc04d);
    this.meterDisp.material.color.set(E[s] >= EVT / 6 ? 0xff5a4a : 0xf5b642);
    // labels
    for (const tg of this.tags) {
      if (tg.room != null) {
        const name = DATA.rooms[tg.room].name.replace(" (north side)", "");
        const T = SER.T[tg.room][s], RH = SER.RH[tg.room][s];
        tg.el.innerHTML = `<span class="n">${name}</span><b>${fmt(T, 1)} °C</b> · <b>${fmt(RH, 0)} %</b>`;
        tg.el.classList.toggle("sel", this.sel === tg.room);
      }
    }
    this.tagGw.el.innerHTML = `<span class="n">Home gateway</span>next hour <b>${fmt(HOUR[S.model].md[S.k])} Wh</b>`;
    this.tagMeter.el.innerHTML = `<span class="n">Energy meter</span><b>${fmt(E[s] * 6)} W</b>`;
    this.tagMeter.el.style.borderColor = E[s] >= EVT / 6 ? "#ff5a4a" : "";
    if (this.sel != null) this.panel();
    this._measure = true;
  },
  spawnPackets() {
    const now = performance.now();
    if (!this.net || now - this.lastSpawn < 260) return;
    this.lastSpawn = now;
    this.nodes.forEach((n, ni) => {
      const p = this.packets.find((x) => !x.on); if (!p) return;
      Object.assign(p, { on: true, t: 0, n: ni, delay: Math.random() * 0.45 });
      n.pulse = 1;
    });
  },
  select(i, silent) {
    this.sel = i;
    for (const r of this.rooms) r.outline.visible = r.i === i && i != null;
    for (const tg of this.tags) if (tg.room != null) tg.el.classList.toggle("sel", tg.room === i);
    const pan = $("#roomPanel");
    if (i == null) { if (pan) pan.hidden = true; return; }
    S.room = i;
    if (!silent) this.focusRoom(i);
    this.panel();
  },
  panel() {
    const pan = $("#roomPanel"); if (!pan || this.sel == null) return;
    const i = this.sel, r = DATA.rooms[i], s = sIdx(S.k), room = this.rooms.find((x) => x.i === i);
    const T = SER.T[i][s], RH = SER.RH[i][s], dT = T - SER.T[i][s - 6], dRH = RH - SER.RH[i][s - 6];
    const tv = [], rv = []; for (let j = s - 143; j <= s; j++) { tv.push(SER.T[i][j]); rv.push(SER.RH[i][j]); }
    const imp = IMP_BY_ROOM[i], rank = IMP_RANK[i];
    const where = i === 5 ? "outside, north wall" : room.f === 0 ? "ground floor" : "upper floor";
    pan.hidden = false;
    pan.innerHTML = `<div class="glass room-card"><button class="close-x" type="button" aria-label="Close">${icon("x")}</button>
      <div class="id">${r.t} · ${r.rh} · ${where}</div><h3>${r.name}</h3>
      <div class="vals"><div><span>Temperature</span><b>${fmt(T, 1)} °C</b><small class="muted mono">${dT >= 0 ? "+" : "−"}${fmt(Math.abs(dT), 1)} in 1 h</small></div>
        <div><span>Humidity</span><b>${fmt(RH, 0)} %</b><small class="muted mono">${dRH >= 0 ? "+" : "−"}${fmt(Math.abs(dRH), 1)} in 1 h</small></div></div>
      <p style="margin-top:12px" class="eyebrow">Last 24 hours</p>
      <div style="margin-top:6px">${spark(tv, 260, 40, "#ef7d6b", { width: 1.6 })}</div>
      <div style="margin-top:4px">${spark(rv, 260, 40, "#5aa2ff", { width: 1.6 })}</div>
      <div class="legend" style="margin-top:4px"><span><i style="background:#ef7d6b"></i>Temperature</span><span><i style="background:#5aa2ff"></i>Humidity</span></div>
      <p>${imp == null ? "" : i === 5 ? `Shuffling the outside sensor raises the forecast error by ${fmt(imp, 3)} Wh.`
        : `Shuffling this room's two sensors raises the forecast error by ${fmt(imp, 3)} Wh: rank ${rank} of 8 rooms. Small, like every room.`}</p></div>`;
    pan.querySelector(".close-x").onclick = () => this.select(null);
  },

  /* ---------- per frame */
  frame(t, dt) {
    if (!this.ready || !this.mode) return;
    const visible = (this.mode === "full" && S.view === "twin") || (this.mode === "hero" && S.view === "overview" && this.heroVisible);
    if (!visible) return;
    if (this.tween) {
      const tw = this.tween; tw.u = Math.min(1, tw.u + dt / 0.9);
      const e = tw.u < 0.5 ? 4 * tw.u ** 3 : 1 - (-2 * tw.u + 2) ** 3 / 2;
      this.cam.position.lerpVectors(tw.p0, tw.p1, e); this.ctl.target.lerpVectors(tw.t0, tw.t1, e);
      if (tw.u >= 1) this.tween = null;
    }
    const ex0 = this.explode, sd0 = this.side, k5 = Math.min(1, dt * 5);
    this.explode += (this.explodeTo - this.explode) * k5;
    if (Math.abs(this.explode - this.explodeTo) < 0.001) this.explode = this.explodeTo;
    this.side += (this.sideTo - this.side) * k5;
    if (Math.abs(this.side - this.sideTo) < 0.001) this.side = this.sideTo;
    this.floors[1].position.y = 3.0 + 3.8 * this.explode - 3.0 * this.side;          // side = 1: floor plans next to each other
    this.floors[1].position.z = 10.6 * this.side;
    if (this.explode !== ex0 || this.side !== sd0) this.refreshLinks();
    this.lampU.position.set(0, this.floors[1].position.y + 2.2, 0);
    this.ctl.update();
    // power sparks: speed follows the appliance load
    const sp = 0.06 + 0.55 * clamp(this.power / 4000, 0, 1), sc = 0.7 + 0.9 * clamp(this.power / 3000, 0, 1);
    for (const p of this.sparks) {
      p.u = (p.u + dt * sp) % 1;
      p.m.position.copy(this.cable.getPointAt(p.u)); p.m.scale.setScalar(sc * (0.75 + 0.25 * Math.sin(t / 180 + p.u * 20)));
    }
    // ZigBee packets
    this.links.visible = this.net;
    for (const p of this.packets) {
      if (!p.on) continue;
      if (p.delay > 0) { p.delay -= dt; p.m.visible = false; continue; }
      p.t += dt / 0.85;
      if (p.t >= 1 || !this.net) { p.on = false; p.m.visible = false; continue; }
      if (!this.linkLines[p.n].visible) { p.on = false; p.m.visible = false; continue; }
      p.m.visible = true; p.m.position.copy(this.curves[p.n].getPoint(p.t));
    }
    for (const n of this.nodes) {
      n.pulse = Math.max(0, n.pulse - dt * 1.4);
      n.halo.material.opacity = 0.55 * n.pulse; n.halo.scale.setScalar(1 + (1 - n.pulse) * 2.2);
    }
    // selection glow
    for (const r of this.rooms) {
      const on = r.i != null && r.i >= 0 && (r.i === this.sel || r.i === this.hover);
      r.mat.emissive.setRGB(on ? 0.08 : 0, on ? 0.18 : 0, on ? 0.16 : 0);
    }
    this.R.render(this.scene, this.cam);
    // labels follow their anchors
    if (this.mode === "full" && this.labels) {
      const w = this.stage.clientWidth, h = this.stage.clientHeight, v = this.tmpV, placed = [];
      const vis = [];
      for (const tg of this.tags) {
        v.copy(tg.off); tg.obj.localToWorld(v); v.project(this.cam);
        const show = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && tg.obj.visible && (this.onlyFloor == null || tg.obj === this.floors[this.onlyFloor]);
        tg.el.style.display = show ? "" : "none";
        if (show) {
          if (!tg.w || this._measure) { tg.w = tg.el.offsetWidth; tg.h = tg.el.offsetHeight; }
          vis.push({ tg, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, z: v.z });
        }
      }
      this._measure = false;
      vis.sort((a, b) => (a.tg.room === this.sel ? -1 : b.tg.room === this.sel ? 1 : a.z - b.z));   // nearest first keeps its place
      for (const L of vis) {                                    // nudge labels upward until they no longer overlap
        let y = L.y;
        for (let it = 0; it < 6; it++) {
          const r = { l: L.x - L.tg.w / 2 - 3, r: L.x + L.tg.w / 2 + 3, t: y - L.tg.h - 3, b: y + 3 };
          const hit = placed.find((p) => r.l < p.r && r.r > p.l && r.t < p.b && r.b > p.t);
          if (!hit) break;
          y = hit.t - 4;
        }
        placed.push({ l: L.x - L.tg.w / 2 - 3, r: L.x + L.tg.w / 2 + 3, t: y - L.tg.h - 3, b: y + 3 });
        L.tg.el.style.transform = `translate(${P(L.x)}px, ${P(y)}px) translate(-50%, -100%)`;
      }
    }
  },
};

/* ---------- 3D house view wiring */
function initTwinView() {
  $("#heatSeg").innerHTML = [["temp", "Temperature"], ["rh", "Humidity"], ["imp", "Importance"]].map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${S.heat === v}">${t}</button>`).join("");
  const scale = () => {
    const sc = $("#heatScale"), l = $("#heatScaleL");
    if (S.heat === "temp") { sc.style.background = `linear-gradient(90deg, ${RAMP3D.temp.join(",")})`; l.innerHTML = "<span>16 °C</span><span>21 °C</span><span>26 °C</span>"; }
    else if (S.heat === "rh") { sc.style.background = `linear-gradient(90deg, ${RAMP3D.rh.join(",")})`; l.innerHTML = "<span>30 %</span><span>40 %</span><span>50 %</span>"; }
    else { sc.style.background = `linear-gradient(90deg, ${RAMP3D.imp.join(",")})`; l.innerHTML = "<span>0 Wh</span><span>error increase when shuffled</span><span>0.21</span>"; }
  };
  $("#heatSeg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; S.heat = b.dataset.v; for (const x of $$("#heatSeg button")) x.setAttribute("aria-pressed", x === b); scale(); Twin.update(); });
  scale();
  $("#camSeg").innerHTML = [["overview", "Overview"], ["ground", "Ground floor"], ["upper", "Upper floor"], ["exploded", "Lift floors"], ["top", "Floor plans"]].map(([v, t]) => `<button type="button" data-v="${v}">${t}</button>`).join("");
  $("#camSeg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; Twin.flyTo(b.dataset.v); for (const x of $$("#camSeg button")) x.setAttribute("aria-pressed", x === b); });
  $("#tLabels").addEventListener("change", (e) => { Twin.labels = e.target.checked; Twin.labelsEl.hidden = !Twin.labels; });
  $("#tNet").addEventListener("change", (e) => { Twin.net = e.target.checked; });
  $("#tRoof").addEventListener("change", (e) => { Twin.roof = e.target.checked; Twin.roofG.visible = Twin.roof; });
  $("#tSpin").addEventListener("change", (e) => { Twin.spin = e.target.checked; Twin.ctl.autoRotate = Twin.spin; });
}
viewInit.twin = initTwinView;
viewShow.twin = () => {
  Twin.attach($("#twinBox"), "full");
  Twin.labelsEl.hidden = !Twin.labels;
  if (S.room != null) setTimeout(() => Twin.select(S.room), 60);
  else Twin.flyTo("overview");
};
bus.on("room", () => { if (S.view === "twin" && Twin.ready) Twin.select(S.room); });
bus.on("tick", (prev, reason) => {
  if (!Twin.ready || !(S.view === "twin" || S.view === "overview")) return;
  Twin.update();
  if (reason === "play") Twin.spawnPackets();
});
bus.on("model", () => Twin.ready && Twin.update());
bus.on("frame", (t, dt) => Twin.frame(t, dt));
bus.on("quality", () => Twin.setQuality());
