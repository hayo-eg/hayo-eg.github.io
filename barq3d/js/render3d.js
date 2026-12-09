/* BARQ FC 3D - stage 1 renderer: orthographic 2.5D on three.js.
   Reads the shared simulation state G (js/game.js + js/ai.js). Replaces js/render.js.
   World scale: 1 sim unit = 1/17.14 m, so the 1800 x 1100 pitch becomes 105 x 64.2 m. */
'use strict';

const R3 = {
  touch: false, vw: 800, vh: 450, dpr: 1, ready: false,
  renderer: null, scene: null, cam: null,
  cx: 0, cz: 0, viewH: 26, stress: false, view: 'top', pcam: null,
  perf: { fps: 0, ms: 0, low: 0, calls: 0, tris: 0 },
  _t: [], _last: 0, _hudT: 0, _hud: null, _perfEl: null, _kits: null, _kitKey: ''
};

const SC = 1 / 17.14;
const WX = x => (x - P.L / 2) * SC;
const WZ = y => (y - P.MID) * SC;
const WY = z => z * SC;

let d3 = null, bodyIM = null, headIM = null, faceIM = null, shadowIM = null;
let ballMesh = null, ballShadow = null, ringIM = null, crowdIM = null, ballQ = null;
let v3a = null, v3b = null;

function mk2d(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

/* ---------------- textures ---------------- */
function pitchTexture(THREE) {
  const M = P.margin, TW = P.L + 2 * M, TH = P.W + 2 * M;
  const px = 2048, py = Math.round(px * TH / TW);
  const c = mk2d(px, py), g = c.getContext('2d');
  const k = px / TW;
  const X = x => (x + M) * k, Y = y => (y + M) * k;
  g.fillStyle = '#2b6a30'; g.fillRect(0, 0, px, py);
  const bands = 14, bw = P.L / bands;
  for (let i = 0; i < bands; i++) {
    g.fillStyle = i % 2 ? '#327d38' : '#2c6d31';
    g.fillRect(X(i * bw), Y(0), bw * k + 1, P.W * k);
  }
  g.strokeStyle = 'rgba(255,255,255,0.92)';
  g.lineWidth = 3.2;
  g.lineJoin = 'round';
  const rect = (x, y, w, h) => { g.strokeRect(X(x), Y(y), w * k, h * k); };
  rect(0, 0, P.L, P.W);
  g.beginPath(); g.moveTo(X(P.L / 2), Y(0)); g.lineTo(X(P.L / 2), Y(P.W)); g.stroke();
  g.beginPath(); g.arc(X(P.L / 2), Y(P.MID), P.centerR * k, 0, Math.PI * 2); g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.beginPath(); g.arc(X(P.L / 2), Y(P.MID), 7 * k, 0, Math.PI * 2); g.fill();
  for (const side of [0, 1]) {
    const gx = side === 0 ? 0 : P.L, s = side === 0 ? 1 : -1;
    rect(side === 0 ? 0 : P.L - P.boxL, P.MID - P.boxHalf, P.boxL, P.boxHalf * 2);
    rect(side === 0 ? 0 : P.L - P.sixL, P.MID - P.sixHalf, P.sixL, P.sixHalf * 2);
    g.beginPath(); g.arc(X(gx + s * P.penSpot), Y(P.MID), 7 * k, 0, Math.PI * 2); g.fill();
    const rr = 157, dx = P.boxL - P.penSpot;
    if (rr > dx) {
      const a = Math.acos(dx / rr);
      g.beginPath();
      if (side === 0) g.arc(X(P.penSpot), Y(P.MID), rr * k, -a, a);
      else g.arc(X(P.L - P.penSpot), Y(P.MID), rr * k, Math.PI - a, Math.PI + a);
      g.stroke();
    }
    for (const cy of [0, P.W]) {
      g.beginPath();
      if (side === 0) g.arc(X(0), Y(cy), 14 * k, cy === 0 ? 0 : Math.PI / 2, cy === 0 ? Math.PI / 2 : Math.PI);
      else g.arc(X(P.L), Y(cy), 14 * k, cy === 0 ? Math.PI / 2 : Math.PI, cy === 0 ? Math.PI : Math.PI * 1.5);
      g.stroke();
    }
  }
  const grd = g.createRadialGradient(px / 2, py / 2, py * 0.25, px / 2, py / 2, px * 0.62);
  grd.addColorStop(0, 'rgba(0,0,0,0)');
  grd.addColorStop(1, 'rgba(0,0,0,0.30)');
  g.fillStyle = grd; g.fillRect(0, 0, px, py);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function shadowTexture(THREE) {
  const s = 64, c = mk2d(s, s), g = c.getContext('2d');
  const grd = g.createRadialGradient(s / 2, s / 2, 1, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(0,0,0,0.62)');
  grd.addColorStop(0.55, 'rgba(0,0,0,0.30)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(c);
}

function netTexture(THREE) {
  const s = 64, c = mk2d(s, s), g = c.getContext('2d');
  g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 2;
  for (let i = 0; i <= s; i += 8) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, s); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(s, i); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 2);
  return t;
}

function ballTexture(THREE) {
  const s = 128, c = mk2d(s, s), g = c.getContext('2d');
  g.fillStyle = '#f8fafc'; g.fillRect(0, 0, s, s);
  g.fillStyle = '#111827';
  const spots = [[64, 30, 15], [30, 78, 13], [98, 80, 13], [64, 108, 11], [18, 24, 10], [110, 26, 10]];
  for (const p of spots) {
    g.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + i * Math.PI * 2 / 5;
      const x = p[0] + Math.cos(a) * p[2], y = p[1] + Math.sin(a) * p[2];
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function crowdTexture(THREE) {
  const s = 64, c = mk2d(s, s), g = c.getContext('2d');
  g.fillStyle = '#141b2e'; g.fillRect(0, 0, s, s);
  const cols = ['#334155', '#475569', '#64748b', '#fde047', '#f59e0b', '#e2e8f0', '#d62839', '#16a34a'];
  for (let i = 0; i < 90; i++) {
    g.fillStyle = cols[(Math.random() * cols.length) | 0];
    g.fillRect((Math.random() * s) | 0, (Math.random() * s) | 0, 3, 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(18, 3);
  return t;
}

/* ---------------- scene build ---------------- */
function initGL() {
  if (R3.ready) return;
  if (!window.THREE) {
    const d = document.createElement('div'); d.id = 'glfail';
    d.textContent = 'المتصفح مش محمل WebGL2 - جرب تحديث كروم.';
    document.body.appendChild(d); return;
  }
  const THREE = window.THREE;
  const cv = document.getElementById('game');
  let renderer = null;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: false, alpha: false, powerPreference: 'high-performance' });
  } catch (e) {
    const d = document.createElement('div'); d.id = 'glfail';
    d.textContent = 'المتصفح مش شغال WebGL2.'; document.body.appendChild(d); return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = false;
  R3.renderer = renderer;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1020);
  scene.fog = new THREE.Fog(0x0b1020, 95, 210);
  R3.scene = scene;

  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  cam.up.set(0, 0, -1);
  R3.cam = cam;
  R3.pcam = new THREE.PerspectiveCamera(46, 2, 0.5, 420);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x3d4d36, 1.9));
  const sun = new THREE.DirectionalLight(0xfff3d8, 2.1);
  sun.position.set(-45, 70, 40);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0x9fd0ff, 0.6);
  fill.position.set(50, 40, -60);
  scene.add(fill);

  const surround = new THREE.Mesh(
    new THREE.PlaneGeometry(260, 180).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0x1b3a22 })
  );
  surround.position.y = -0.04;
  scene.add(surround);

  const pw = (P.L + 2 * P.margin) * SC, ph = (P.W + 2 * P.margin) * SC;
  const pitch = new THREE.Mesh(
    new THREE.PlaneGeometry(pw, ph).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ map: pitchTexture(THREE) })
  );
  pitch.position.y = 0;
  scene.add(pitch);

  const postMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
  const netMat = new THREE.MeshBasicMaterial({ map: netTexture(THREE), transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
  const goalH = 2.44, gh = P.goalHalf * SC, gd = P.goalDepth * SC;
  for (const side of [0, 1]) {
    const gx = side === 0 ? 0 : P.L, s = side === 0 ? -1 : 1;
    const grp = new THREE.Group();
    const postGeo = new THREE.CylinderGeometry(0.07, 0.07, goalH, 6);
    for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(0, goalH / 2, sz * gh);
      grp.add(post);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, gh * 2, 6), postMat);
    bar.rotation.x = Math.PI / 2; bar.position.set(0, goalH, 0);
    grp.add(bar);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(gh * 2, goalH), netMat);
    back.position.set(s * gd, goalH / 2, 0); back.rotation.y = Math.PI / 2;
    grp.add(back);
    const top = new THREE.Mesh(new THREE.PlaneGeometry(gh * 2, gd), netMat);
    top.rotation.x = -Math.PI / 2; top.position.set(s * gd / 2, goalH, 0);
    grp.add(top);
    for (const sz of [-1, 1]) {
      const sideNet = new THREE.Mesh(new THREE.PlaneGeometry(gd, goalH), netMat);
      sideNet.position.set(s * gd / 2, goalH / 2, sz * gh);
      grp.add(sideNet);
    }
    grp.position.x = WX(gx);
    scene.add(grp);
  }

  d3 = new THREE.Object3D();
  v3a = new THREE.Vector3(); v3b = new THREE.Vector3();
  const N = 24;
  bodyIM = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.33, 0.95, 3, 8), new THREE.MeshLambertMaterial({}), N);
  headIM = new THREE.InstancedMesh(new THREE.SphereGeometry(0.155, 8, 6), new THREE.MeshLambertMaterial({ color: 0xd9a06a }), N);
  const coneGeo = new THREE.ConeGeometry(0.14, 0.36, 6).rotateX(Math.PI / 2);
  faceIM = new THREE.InstancedMesh(coneGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }), N);
  shadowIM = new THREE.InstancedMesh(
    new THREE.CircleGeometry(0.62, 12).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: shadowTexture(THREE), transparent: true, depthWrite: false, opacity: 0.85 }),
    N);
  for (const im of [bodyIM, headIM, faceIM, shadowIM]) {
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    scene.add(im);
  }
  for (let i = 0; i < N; i++) { bodyIM.setColorAt(i, new THREE.Color(0xffffff)); }

  ballQ = new THREE.Quaternion();
  ballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 9), new THREE.MeshLambertMaterial({ map: ballTexture(THREE) }));
  scene.add(ballMesh);
  ballShadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.19, 10).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: shadowTexture(THREE), transparent: true, depthWrite: false, opacity: 0.8 }));
  scene.add(ballShadow);

  ringIM = new THREE.InstancedMesh(
    new THREE.RingGeometry(0.5, 0.66, 18).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }), 2);
  ringIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  ringIM.frustumCulled = false;
  scene.add(ringIM);
  for (let i = 0; i < 2; i++) { d3.position.set(0, -50, 0); d3.updateMatrix(); ringIM.setMatrixAt(i, d3.matrix); }

  const CN = 900;
  crowdIM = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.55, 1.0),
    new THREE.MeshBasicMaterial({ map: crowdTexture(THREE), side: THREE.DoubleSide }), CN);
  let ci = 0;
  const ring = (r, y) => {
    for (let i = 0; i < CN / 4 && ci < CN; i++, ci++) {
      const a = (i / (CN / 4)) * Math.PI * 2;
      d3.position.set(Math.cos(a) * r * 1.35, y, Math.sin(a) * r);
      d3.rotation.set(0, -a + Math.PI / 2, 0);
      d3.updateMatrix(); crowdIM.setMatrixAt(ci, d3.matrix);
    }
  };
  ring(38, 0.8); ring(42, 1.6); ring(46, 2.4); ring(50, 3.2);
  d3.rotation.set(0, 0, 0);
  crowdIM.visible = false;
  crowdIM.frustumCulled = false;
  scene.add(crowdIM);

  R3.ready = true;
  buildHud();
  addEventListener('keydown', e => { if (e.code === 'KeyT') toggleStress(); if (e.code === 'KeyC') toggleView(); });
  resize();
  R3.cx = 0; R3.cz = 0;
}

/* ---------------- HUD ---------------- */
function buildHud() {
  const h = document.createElement('div');
  h.id = 'hud3d';
  h.innerHTML = '<div class="row3"><b id="h3a"></b><i id="h3c"></i><b id="h3b"></b></div><div class="bn3" id="h3ban"></div>';
  document.body.appendChild(h);
  R3._hud = h;
  const p = document.createElement('div');
  p.id = 'perf';
  p.textContent = 'FPS --';
  document.body.appendChild(p);
  R3._perfEl = p;
  const host = document.getElementById('hudBtns');
  const sb = document.createElement('button');
  sb.id = 'btnStress'; sb.className = 'icon'; sb.title = 'اختبار ضغط';
  sb.textContent = '⚡';
  sb.addEventListener('click', toggleStress);
  const cb = document.createElement('button');
  cb.id = 'btnCam'; cb.className = 'icon'; cb.title = 'الكاميرا';
  cb.textContent = '📷';
  cb.addEventListener('click', toggleView);
  if (host) { host.insertBefore(sb, host.firstChild); host.insertBefore(cb, host.firstChild); }
}

function toggleView() {
  if (!R3.ready) return;
  R3.view = R3.view === 'top' ? 'broadcast' : 'top';
}

function toggleStress() {
  if (!R3.ready) return;
  R3.stress = !R3.stress;
  crowdIM.visible = R3.stress;
  R3.renderer.setPixelRatio(R3.stress ? Math.min(window.devicePixelRatio || 1, 2) : Math.min(window.devicePixelRatio || 1, 1.75));
  R3.renderer.setSize(R3.vw, R3.vh, false);
}

function fmtClock() {
  const c = Math.max(0, G.clock | 0), m = (c / 60) | 0, s = c % 60;
  return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
}

function syncHud(now) {
  if (!R3._hud) return;
  if (now - R3._hudT < 180) return;
  const a = document.getElementById('h3a'), b = document.getElementById('h3b'), c = document.getElementById('h3c'), bn = document.getElementById('h3ban');
  if (!a || !G.teams.length) return;
  a.textContent = G.teams[0].def.name;
  b.textContent = G.teams[1].def.name;
  c.textContent = G.score[0] + ' - ' + G.score[1] + '  ·  ' + fmtClock() + '  ·  ش' + G.half;
  const b2 = G.banner;
  bn.textContent = (b2 && b2.t > 0) ? (b2.text + (b2.sub ? ' · ' + b2.sub : '')) : '';
}

/* ---------------- per-frame sync ---------------- */
function kitColors(THREE) {
  const key = G.teams[0].kit + G.teams[1].kit;
  if (key === R3._kitKey) return R3._kits;
  R3._kitKey = key;
  R3._kits = [
    new THREE.Color(G.teams[0].kit), new THREE.Color(G.teams[1].kit),
    new THREE.Color(0xf59e0b), new THREE.Color(0x22d3ee)
  ];
  return R3._kits;
}

function syncPlayers() {
  const THREE = window.THREE;
  const kits = kitColors(THREE);
  const n = G.players.length;
  if (bodyIM.count !== n) { bodyIM.count = n; headIM.count = n; faceIM.count = n; shadowIM.count = n; }
  for (let i = 0; i < n; i++) {
    const p = G.players[i];
    const px = WX(p.x), pz = WZ(p.y);
    const spd = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    const bob = spd > 60 ? Math.sin((p.anim || 0) * 1.7) * 0.025 : 0;
    const yaw = Math.atan2(Math.cos(p.face), Math.sin(p.face));
    const dive = p.diveT > 0 ? -1.15 * Math.min(1, p.diveT * 1.6) : 0;
    const hidden = p.red;
    d3.position.set(px, 0.805 + bob, pz);
    d3.rotation.set(dive, yaw, 0, 'YXZ');
    d3.scale.set(hidden ? 0.001 : 1, hidden ? 0.001 : 1, hidden ? 0.001 : 1);
    d3.updateMatrix();
    bodyIM.setMatrixAt(i, d3.matrix);
    const col = p.isGK ? kits[2 + p.team] : kits[p.team];
    bodyIM.setColorAt(i, col);
    v3a.set(0, 0.92, 0).applyEuler(d3.rotation);
    d3.position.set(px + v3a.x, 0.805 + bob + v3a.y, pz + v3a.z);
    d3.scale.set(1, 1, 1);
    d3.updateMatrix();
    headIM.setMatrixAt(i, d3.matrix);
    d3.position.set(px + Math.cos(p.face) * 0.55, 0.05, pz + Math.sin(p.face) * 0.55);
    d3.rotation.set(0, yaw, 0, 'YXZ');
    d3.updateMatrix();
    faceIM.setMatrixAt(i, d3.matrix);
    d3.position.set(px, 0.012, pz);
    d3.rotation.set(0, 0, 0);
    d3.updateMatrix();
    shadowIM.setMatrixAt(i, d3.matrix);
  }
  bodyIM.instanceMatrix.needsUpdate = true;
  headIM.instanceMatrix.needsUpdate = true;
  faceIM.instanceMatrix.needsUpdate = true;
  shadowIM.instanceMatrix.needsUpdate = true;
  if (bodyIM.instanceColor) bodyIM.instanceColor.needsUpdate = true;
}

function syncBall(dt) {
  const b = G.ball; if (!b) return;
  const by = WY(b.z);
  ballMesh.position.set(WX(b.x), by + 0.15, WZ(b.y));
  const wvx = b.vx * SC, wvz = b.vy * SC;
  const sp = Math.sqrt(wvx * wvx + wvz * wvz);
  if (sp > 0.05) {
    v3b.set(wvz, 0, -wvx).normalize();
    ballQ.setFromAxisAngle(v3b, (sp * dt) / 0.15);
    ballMesh.quaternion.premultiply(ballQ);
  }
  ballShadow.position.set(WX(b.x), 0.014, WZ(b.y));
  const s = 1 + by * 0.55;
  ballShadow.scale.set(s, 1, s);
  ballShadow.material.opacity = Math.max(0.12, 0.8 - by * 0.45);
}

function placeRing(idx, x, y, on) {
  if (on) {
    d3.position.set(WX(x), 0.02, WZ(y));
    d3.rotation.set(0, 0, 0); d3.scale.set(1, 1, 1);
  } else {
    d3.position.set(0, -60, 0); d3.rotation.set(0, 0, 0); d3.scale.set(1, 1, 1);
  }
  d3.updateMatrix();
  ringIM.setMatrixAt(idx, d3.matrix);
}

function syncMarkers() {
  const T = G.teams && G.teams[0];
  const ctrl = T && T.ctrl;
  placeRing(0, ctrl ? ctrl.x : 0, ctrl ? ctrl.y : 0, !!ctrl);
  const tgt = T && T.passTgt;
  if (tgt && typeof tgt === 'object' && typeof tgt.x === 'number') placeRing(1, tgt.x, tgt.y, true);
  else placeRing(1, 0, 0, false);
  ringIM.instanceMatrix.needsUpdate = true;
}

/* ---------------- camera + frame ---------------- */
function applyCam() {
  if (!R3.cam) return;
  const aspect = R3.vw / Math.max(1, R3.vh);
  const vh = R3.viewH, vw = vh * aspect;
  const c = R3.cam;
  c.left = -vw / 2; c.right = vw / 2; c.top = vh / 2; c.bottom = -vh / 2;
  c.updateProjectionMatrix();
  if (R3.pcam) { R3.pcam.aspect = aspect; R3.pcam.updateProjectionMatrix(); }
}

function resize() {
  if (!R3.renderer) return;
  const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
  R3.vw = w; R3.vh = h;
  R3.dpr = Math.min(window.devicePixelRatio || 1, R3.stress ? 2 : 1.75);
  R3.renderer.setPixelRatio(R3.dpr);
  R3.renderer.setSize(w, h, false);
  const cv = R3.renderer.domElement;
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  applyCam();
}

function updateCamera(dt) {
  if (!R3.cam) return;
  const b = G.ball || { x: P.L / 2, y: P.MID };
  const k = Math.min(1, (dt || 0.016) * 5.5);
  if (R3.view === 'broadcast') {
    // broadcast: camera above the near touchline, pans with the ball and keeps
    // the goal or the centre circle in frame (Sensible Soccer framing rule)
    const kx = Math.min(1, (dt || 0.016) * 3.6);
    R3.cx += (WX(b.x) - R3.cx) * kx;
    const maxX = (P.L * SC) / 2 + 2;
    R3.cx = Math.max(-maxX, Math.min(maxX, R3.cx));
    R3.cz += (WZ(b.y) * 0.28 - R3.cz) * Math.min(1, (dt || 0.016) * 3);
    R3.pcam.position.set(R3.cx, 21, 36);
    R3.pcam.lookAt(R3.cx, 0, R3.cz - 3);
    return;
  }
  R3.cx += (WX(b.x) - R3.cx) * k;
  R3.cz += (WZ(b.y) - R3.cz) * k;
  const aspect = R3.vw / Math.max(1, R3.vh);
  const halfW = R3.viewH * aspect / 2, halfH = R3.viewH / 2;
  const maxX = Math.max(0, (P.L * SC) / 2 + 4 - halfW);
  const maxZ = Math.max(0, (P.W * SC) / 2 + 4 - halfH);
  R3.cx = Math.max(-maxX, Math.min(maxX, R3.cx));
  R3.cz = Math.max(-maxZ, Math.min(maxZ, R3.cz));
  R3.cam.position.set(R3.cx, 70, R3.cz);
  R3.cam.lookAt(R3.cx, 0, R3.cz);
}

function computePerf() {
  const t = R3._t;
  if (t.length < 8) return;
  let sum = 0, worst = 0;
  for (let i = 1; i < t.length; i++) { const d = t[i] - t[i - 1]; if (d > 0 && d < 500) { sum += d; if (d > worst) worst = d; } }
  const n = Math.max(1, t.length - 1);
  const ms = sum / n;
  R3.perf.ms = Math.round(ms * 10) / 10;
  R3.perf.fps = Math.round(1000 / ms);
  R3.perf.low = Math.round(1000 / Math.max(1, worst));
  if (R3._perfEl) {
    R3._perfEl.textContent = 'FPS ' + R3.perf.fps + ' · ' + R3.perf.ms + 'ms · min ' + R3.perf.low +
      ' · ' + R3.perf.calls + ' draw · ' + Math.round(R3.perf.tris / 100) / 10 + 'k tris · dpr ' + R3.dpr.toFixed(2) + (R3.stress ? ' · ضغط' : '');
  }
}

function render() {
  if (!R3.ready) return;
  const now = performance.now();
  const dt = R3._last ? Math.min(0.05, (now - R3._last) / 1000) : 0.016;
  R3._last = now;
  syncPlayers();
  syncBall(dt);
  syncMarkers();
  syncHud(now);
  R3.renderer.render(R3.scene, R3.view === 'broadcast' ? R3.pcam : R3.cam);
  const inf = R3.renderer.info.render;
  R3.perf.calls = inf.calls;
  R3.perf.tris = inf.triangles;
  R3._t.push(now);
  while (R3._t.length > 120) R3._t.shift();
  if (now - R3._hudT > 250) { computePerf(); }
}

/* ---------------- crests for the team picker (2D canvas) ---------------- */
function drawCrest(ctx, x, y, r, tm) {
  ctx.save(); ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(-r * 0.82, -r * 0.92); ctx.lineTo(r * 0.82, -r * 0.92); ctx.lineTo(r * 0.82, r * 0.1);
  ctx.quadraticCurveTo(r * 0.82, r * 0.9, 0, r * 1.0);
  ctx.quadraticCurveTo(-r * 0.82, r * 0.9, -r * 0.82, r * 0.1);
  ctx.closePath();
  ctx.fillStyle = tm.c1; ctx.fill();
  ctx.lineWidth = Math.max(2, r * 0.1); ctx.strokeStyle = tm.c2; ctx.stroke();
  ctx.fillStyle = tm.c2;
  const t = tm.crest;
  if (t === 'star') {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.22 : r * 0.5;
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
  } else if (t === 'tri') {
    ctx.beginPath(); ctx.moveTo(0, -r * 0.45); ctx.lineTo(r * 0.45, r * 0.4); ctx.lineTo(-r * 0.45, r * 0.4); ctx.closePath(); ctx.fill();
  } else if (t === 'bolt') {
    ctx.beginPath(); ctx.moveTo(r * 0.1, -r * 0.5); ctx.lineTo(-r * 0.28, r * 0.05); ctx.lineTo(r * 0.02, r * 0.05);
    ctx.lineTo(-r * 0.12, r * 0.5); ctx.lineTo(r * 0.3, -r * 0.05); ctx.lineTo(0, -r * 0.05); ctx.closePath(); ctx.fill();
  } else if (t === 'wave') {
    ctx.beginPath(); ctx.moveTo(-r * 0.5, r * 0.1);
    ctx.quadraticCurveTo(-r * 0.2, -r * 0.35, 0, r * 0.05);
    ctx.quadraticCurveTo(r * 0.2, r * 0.4, r * 0.5, -r * 0.05);
    ctx.lineWidth = Math.max(3, r * 0.14); ctx.strokeStyle = tm.c2; ctx.stroke();
  } else if (t === 'sun') {
    ctx.beginPath(); ctx.arc(0, 0, r * 0.26, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * r * 0.36, Math.sin(a) * r * 0.36);
      ctx.lineTo(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5);
      ctx.lineWidth = Math.max(2, r * 0.08); ctx.strokeStyle = tm.c2; ctx.stroke();
    }
  } else {
    ctx.beginPath(); ctx.arc(0, 0, r * 0.32, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = tm.c1; ctx.beginPath(); ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

window.__R3 = R3;
window.__perf = R3.perf;
