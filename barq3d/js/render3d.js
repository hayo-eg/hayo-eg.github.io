/* BARQ FC 3D - three.js renderer.
   Reads the shared simulation state G (js/game.js + js/ai.js). Replaces js/render.js.
   World scale: 1 sim unit = 1/17.14 m, so the 1800 x 1100 pitch becomes 105 x 64.2 m.
   Players are a code-built rig: 13 rigid parts, instanced across all 22 players
   (13 draw calls total) and posed per frame from the sim state. */
'use strict';

// rigged players (Quaternius, CC0) are the default now; ?rig=0 forces the
// capsules, and a rig that fails to load falls back to them on its own
const RIG_FLAG = /[?&]rig=(0|1)/.exec(location.search);
const RIG_ON = RIG_FLAG ? RIG_FLAG[1] === '1' : true;

const R3 = {
  touch: false, vw: 800, vh: 450, dpr: 1, ready: false,
  renderer: null, scene: null, cam: null, pcam: null, cardMesh: null, _cardRef: null, _cardT: 0,
  cx: 0, cz: 0, viewH: 26, stress: false, view: 'broadcast',
  perf: { fps: 0, ms: 0, low: 0, calls: 0, tris: 0 },
  kicks: null,
  _handV: null, _t: [], _last: 0, _hudT: 0, _hud: null, _perfEl: null, _kits: null, _kitKey: ''
};

const SC = 1 / 17.14;
const WX = x => (x - P.L / 2) * SC;
const WZ = y => (y - P.MID) * SC;
const WY = z => z * SC;

let d3 = null, faceIM = null, shadowIM = null, ringIM = null, crowdIM = null;
let ballMesh = null, ballShadow = null, ballQ = null, v3a = null, v3b = null, upV = null, cardMesh = null;
let rigIM = null, rigs = null;

function mk2d(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

/* ---------------- textures ---------------- */
function crowdTexture(THREE) {
  // Tiled crowd: a spectator is a head over a pair of shoulders, not a dot.
  // Drawn once into a texture and tiled across the banks, so a full stadium
  // still costs one draw call and no geometry per person.
  const W = 1024, H = 512;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0a1019'); g.addColorStop(0.55, '#0d1420'); g.addColorStop(1, '#1a2436');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  // one tile is 14 m of stand: 14 rows of seats, about half a metre per person
  const rows = 14, perRow = 28;
  const rowH = H / rows, colW = W / perRow;
  const shirts = ['#2b3646', '#1f2937', '#39485c', '#4b5563', '#7f1d1d', '#b91c1c',
                  '#1e3a8a', '#0f766e', '#94a3b8', '#334155', '#a16207', '#3f3f46'];
  const skins = ['#c98d63', '#a86f4a', '#8d5a3b', '#e0b08a', '#6f4630'];
  // terracing: a shadow line under every row and a faint edge on top of it
  for (let r = 0; r < rows; r++) {
    c.fillStyle = 'rgba(0,0,0,0.45)';
    c.fillRect(0, r * rowH + rowH - 3, W, 3);
    c.fillStyle = 'rgba(148,163,184,0.035)';
    c.fillRect(0, r * rowH, W, 1);
  }
  for (let r = 0; r < rows; r++) {
    const base = r * rowH + rowH * 0.88;
    const dim = 0.66 + 0.34 * (r / rows);          // the back of the bank is darker
    for (let i = 0; i < perRow; i++) {
      const x = (i + (r % 2 ? 0.5 : 0)) * colW + (Math.random() - 0.5) * 4;
      const sw = colW * (0.60 + Math.random() * 0.14);
      const sh = rowH * (0.40 + Math.random() * 0.12);
      c.globalAlpha = dim * (0.82 + Math.random() * 0.18);
      // shoulders: a rounded block, so the silhouette reads as a person
      c.fillStyle = shirts[(Math.random() * shirts.length) | 0];
      c.beginPath();
      c.moveTo(x - sw / 2, base);
      c.quadraticCurveTo(x - sw / 2, base - sh, x - sw * 0.16, base - sh);
      c.lineTo(x + sw * 0.16, base - sh);
      c.quadraticCurveTo(x + sw / 2, base - sh, x + sw / 2, base);
      c.closePath(); c.fill();
      // head
      c.fillStyle = skins[(Math.random() * skins.length) | 0];
      c.beginPath();
      c.arc(x + (Math.random() - 0.5) * 2, base - sh - colW * 0.16, colW * 0.16, 0, Math.PI * 2);
      c.fill();
      // the odd raised arm or scarf, so the bank is not a pattern
      if (Math.random() < 0.07) {
        c.strokeStyle = c.fillStyle;
        c.lineWidth = Math.max(2, colW * 0.09);
        c.beginPath();
        c.moveTo(x + sw * 0.3, base - sh * 0.8);
        c.lineTo(x + sw * 0.5, base - sh * 1.9);
        c.stroke();
      }
      c.globalAlpha = 1;
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;   // the bank is viewed at a grazing angle: without this it shimmers
  return tex;
}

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

function cardTexture(THREE, fill) {
  const W = 96, H = 134, c = mk2d(W, H), g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const r = 10;
  g.beginPath();
  g.moveTo(r, 2); g.lineTo(W - r, 2); g.quadraticCurveTo(W - 2, 2, W - 2, r);
  g.lineTo(W - 2, H - r); g.quadraticCurveTo(W - 2, H - 2, W - r, H - 2);
  g.lineTo(r, H - 2); g.quadraticCurveTo(2, H - 2, 2, H - r);
  g.lineTo(2, r); g.quadraticCurveTo(2, 2, r, 2); g.closePath();
  g.fillStyle = fill; g.fill();
  g.lineWidth = 7; g.strokeStyle = '#f8fafc'; g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function faceTexture(THREE) {
  const S = 512, c = mk2d(S, S), g = c.getContext('2d');
  const rnd2 = (a, b) => a + Math.random() * (b - a);
  // skin base with vertical light falloff
  const base = g.createLinearGradient(0, 0, 0, S);
  base.addColorStop(0, '#8a5a3b'); base.addColorStop(0.28, '#c98f66');
  base.addColorStop(0.55, '#d9a077'); base.addColorStop(0.78, '#b97f57'); base.addColorStop(1, '#7d5033');
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  // skin grain
  for (let i = 0; i < 14000; i++) {
    const x = Math.random() * S, y = Math.random() * S;
    g.fillStyle = Math.random() < 0.5 ? 'rgba(255,225,200,0.045)' : 'rgba(90,50,30,0.05)';
    g.fillRect(x, y, 1.6, 1.6);
  }
  // face is centred on u=0.5, v about 0.52 (canvas y about 0.48S)
  const cx = S * 0.5, cy = S * 0.50, fw = S * 0.20, fh = S * 0.26;
  // cheek light
  for (const sx of [-1, 1]) {
    const rg = g.createRadialGradient(cx + sx * fw * 0.62, cy + fh * 0.18, 2, cx + sx * fw * 0.62, cy + fh * 0.18, fw * 0.75);
    rg.addColorStop(0, 'rgba(226,150,120,0.30)'); rg.addColorStop(1, 'rgba(226,150,120,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(cx + sx * fw * 0.62, cy + fh * 0.18, fw * 0.75, 0, 6.3); g.fill();
  }
  // brow ridge shadow
  const bs = g.createLinearGradient(0, cy - fh * 0.42, 0, cy - fh * 0.16);
  bs.addColorStop(0, 'rgba(70,40,25,0.45)'); bs.addColorStop(1, 'rgba(70,40,25,0)');
  g.fillStyle = bs; g.fillRect(cx - fw, cy - fh * 0.42, fw * 2, fh * 0.3);
  // eyes
  for (const sx of [-1, 1]) {
    const ex = cx + sx * fw * 0.42, ey = cy - fh * 0.10;
    g.save();
    g.beginPath(); g.ellipse(ex, ey, fw * 0.26, fh * 0.13, 0, 0, 6.3); g.clip();
    g.fillStyle = '#efe6dd'; g.fillRect(ex - fw * 0.3, ey - fh * 0.2, fw * 0.6, fh * 0.4);
    const ir = g.createRadialGradient(ex, ey, 1, ex, ey, fw * 0.13);
    ir.addColorStop(0, '#4a2c15'); ir.addColorStop(0.6, '#2d1a0c'); ir.addColorStop(1, '#16100a');
    g.fillStyle = ir; g.beginPath(); g.arc(ex, ey, fw * 0.13, 0, 6.3); g.fill();
    g.fillStyle = '#0a0705'; g.beginPath(); g.arc(ex, ey, fw * 0.055, 0, 6.3); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.beginPath(); g.arc(ex - fw * 0.04, ey - fh * 0.03, fw * 0.022, 0, 6.3); g.fill();
    g.restore();
    // lash line + shadow above the lid
    g.strokeStyle = 'rgba(35,20,12,0.75)'; g.lineWidth = 2.2;
    g.beginPath(); g.ellipse(ex, ey, fw * 0.26, fh * 0.13, 0, Math.PI * 1.05, Math.PI * 1.95); g.stroke();
    g.strokeStyle = 'rgba(60,35,20,0.35)'; g.lineWidth = 3;
    g.beginPath(); g.ellipse(ex, ey + fh * 0.02, fw * 0.28, fh * 0.16, 0, Math.PI * 1.02, Math.PI * 1.98); g.stroke();
    // eyebrow
    g.strokeStyle = 'rgba(38,24,16,0.9)'; g.lineWidth = 7; g.lineCap = 'round';
    g.beginPath(); g.moveTo(ex - fw * 0.26, ey - fh * 0.26); g.quadraticCurveTo(ex, ey - fh * 0.38, ex + fw * 0.26, ey - fh * 0.24); g.stroke();
  }
  // nose: side shadows + tip highlight + nostrils
  const nx = cx, ny = cy + fh * 0.12;
  const ns = g.createLinearGradient(nx - fw * 0.16, 0, nx + fw * 0.16, 0);
  ns.addColorStop(0, 'rgba(120,70,45,0.35)'); ns.addColorStop(0.5, 'rgba(255,235,215,0.16)'); ns.addColorStop(1, 'rgba(120,70,45,0.35)');
  g.fillStyle = ns; g.fillRect(nx - fw * 0.16, ny - fh * 0.22, fw * 0.32, fh * 0.3);
  g.fillStyle = 'rgba(90,50,32,0.55)';
  for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(nx + sx * fw * 0.09, ny + fh * 0.09, fw * 0.045, fh * 0.022, 0, 0, 6.3); g.fill(); }
  const tg = g.createRadialGradient(nx, ny + fh * 0.02, 1, nx, ny + fh * 0.02, fw * 0.12);
  tg.addColorStop(0, 'rgba(255,240,220,0.35)'); tg.addColorStop(1, 'rgba(255,240,220,0)');
  g.fillStyle = tg; g.beginPath(); g.arc(nx, ny + fh * 0.02, fw * 0.12, 0, 6.3); g.fill();
  // mouth
  const my = cy + fh * 0.44;
  g.strokeStyle = 'rgba(95,45,40,0.85)'; g.lineWidth = 3.5;
  g.beginPath(); g.moveTo(cx - fw * 0.24, my); g.quadraticCurveTo(cx, my + fh * 0.045, cx + fw * 0.24, my); g.stroke();
  g.fillStyle = 'rgba(150,80,70,0.30)';
  g.beginPath(); g.ellipse(cx, my - fh * 0.035, fw * 0.22, fh * 0.035, 0, 0, 6.3); g.fill();
  // jaw + stubble
  const jg = g.createRadialGradient(cx, cy + fh * 0.55, fw * 0.3, cx, cy + fh * 0.55, fw * 1.1);
  jg.addColorStop(0, 'rgba(40,28,20,0.22)'); jg.addColorStop(1, 'rgba(40,28,20,0)');
  g.fillStyle = jg; g.beginPath(); g.arc(cx, cy + fh * 0.55, fw * 1.1, 0, 6.3); g.fill();
  for (let i = 0; i < 2200; i++) {
    const a = rnd2(0, Math.PI * 2), r = rnd2(fw * 0.35, fw * 1.0);
    const x = cx + Math.cos(a) * r, y = cy + fh * 0.62 + Math.sin(a) * r * 0.55;
    if (y < cy + fh * 0.30) continue;
    g.fillStyle = 'rgba(30,22,16,0.16)'; g.fillRect(x, y, 1.2, 1.2);
  }
  // hair: crown + sides, canvas top = head top
  g.fillStyle = '#241811';
  g.beginPath();
  g.moveTo(0, 0); g.lineTo(S, 0); g.lineTo(S, cy - fh * 0.62);
  g.quadraticCurveTo(cx + fw * 0.9, cy - fh * 0.78, cx, cy - fh * 0.72);
  g.quadraticCurveTo(cx - fw * 0.9, cy - fh * 0.78, 0, cy - fh * 0.62);
  g.closePath(); g.fill();
  // side hair in front of the ears
  for (const sx of [-1, 1]) {
    g.fillStyle = 'rgba(36,24,17,0.95)';
    g.beginPath();
    g.ellipse(cx + sx * fw * 1.06, cy - fh * 0.05, fw * 0.20, fh * 0.42, 0, 0, 6.3);
    g.fill();
  }
  // ears
  for (const sx of [-1, 1]) {
    g.fillStyle = '#c98a62';
    g.beginPath(); g.ellipse(cx + sx * fw * 1.02, cy + fh * 0.02, fw * 0.13, fh * 0.20, 0, 0, 6.3); g.fill();
    g.strokeStyle = 'rgba(120,70,45,0.5)'; g.lineWidth = 2;
    g.beginPath(); g.ellipse(cx + sx * fw * 1.02, cy + fh * 0.02, fw * 0.07, fh * 0.13, 0, 0, 6.3); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}


function numberAtlas(THREE) {
  const cols = 5, rows = 5, cell = 128;
  const c = mk2d(cols * cell, rows * cell), g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let n = 1; n <= 25; n++) {
    const col = (n - 1) % cols, row = Math.floor((n - 1) / cols);
    const cx = col * cell + cell / 2, cy = row * cell + cell / 2;
    g.font = 'bold 92px Arial, sans-serif';
    g.lineWidth = 9; g.strokeStyle = 'rgba(10,12,20,0.85)';
    g.strokeText(String(n), cx, cy + 4);
    g.fillStyle = '#ffffff';
    g.fillText(String(n), cx, cy + 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return { tex: t, cols: cols, rows: rows };
}

function buildNumbers(THREE) {
  const N = RIG_N, verts = N * 4;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const idx = [];
  const at = numberAtlas(THREE);
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    map: at.tex, transparent: true, depthWrite: false, side: THREE.DoubleSide
  }));
  mesh.frustumCulled = false;
  return { mesh: mesh, geo: geo, at: at };
}

function syncNumbers() {
  const B = R3.numbers; if (!B) return;
  const pos = B.geo.attributes.position.array, uv = B.geo.attributes.uv.array;
  const n = Math.min(RIG_N, G.players.length);
  // the rigged bodies wear the real team colours: club or national kit, and a
  // keeper kit for the two goalkeepers, repainted whenever the teams change
  {
    const rk = G.teams[0].kit + '|' + G.teams[0].kit2 + '|' + G.teams[1].kit + '|' + G.teams[1].kit2;
    if (R3.rigPlayers && rk !== R3._rigKitKey) {
      R3._rigKitKey = rk;
      const gkC = [0xf59e0b, 0x22d3ee];
      for (let i = 0; i < n; i++) {
        const pl = R3.rigPlayers[i], p = G.players[i];
        if (!pl || !pl.setKit || !p) continue;
        const tt = p.team || 0;
        pl.setKit({
          shirt: p.isGK ? gkC[tt] : G.teams[tt].kit,
          shorts: p.isGK ? 0x111827 : G.teams[tt].kit2,
          socks: p.isGK ? gkC[tt] : G.teams[tt].kit,
          boots: 0x141414, skin: 0xc98d63
        });
      }
    }
  }
  const at = B.at;
  for (let i = 0; i < RIG_N; i++) {
    const p = G.players[i];
    const num = (p && p.num) || 1;
    const col = (num - 1) % at.cols, row = Math.floor((num - 1) / at.cols);
    const u0 = col / at.cols, u1 = (col + 1) / at.cols;
    const v1 = 1 - row / at.rows, v0 = 1 - (row + 1) / at.rows;
    const o = i * 4;
    uv[o * 2] = u1; uv[o * 2 + 1] = v0;
    uv[(o + 1) * 2] = u0; uv[(o + 1) * 2 + 1] = v0;
    uv[(o + 2) * 2] = u0; uv[(o + 2) * 2 + 1] = v1;
    uv[(o + 3) * 2] = u1; uv[(o + 3) * 2 + 1] = v1;
    if (!p || p.red || i >= n) {
      for (let k = 0; k < 4; k++) { pos[(o + k) * 3] = 0; pos[(o + k) * 3 + 1] = -90; pos[(o + k) * 3 + 2] = 0; }
      continue;
    }
    const m = rigs[i].torso.matrixWorld;
    const xs = [-0.072, 0.072, 0.072, -0.072], ys = [0.20, 0.20, 0.40, 0.40];
    for (let k = 0; k < 4; k++) {
      v3a.set(xs[k], ys[k], -0.128).applyMatrix4(m);
      pos[(o + k) * 3] = v3a.x; pos[(o + k) * 3 + 1] = v3a.y; pos[(o + k) * 3 + 2] = v3a.z;
    }
  }
  B.geo.attributes.position.needsUpdate = true;
  B.geo.attributes.uv.needsUpdate = true;
}

/* ---------------- rig: instanced body parts ---------------- */
const RIG_N = 24;
const SKIN = [0xe0ac69, 0xc68642, 0x8d5524, 0xf1c27d, 0xa9714b, 0xd9a06a];

function mergeGeos(THREE, list) {
  let total = 0;
  const parts = list.map(function (it) {
    const g = it.geo.index ? it.geo.toNonIndexed() : it.geo;
    if (it.m) g.applyMatrix4(it.m);
    total += g.attributes.position.count;
    return g;
  });
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of parts) {
    const P = g.attributes.position.array, N = g.attributes.normal.array;
    const U = g.attributes.uv ? g.attributes.uv.array : null;
    pos.set(P, o * 3); nor.set(N, o * 3);
    if (U) uv.set(U, o * 2);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

function rigGeometries(THREE) {
  const M = (x, y, z, sx, sy, sz) => new THREE.Matrix4().compose(
    new THREE.Vector3(x || 0, y || 0, z || 0),
    new THREE.Quaternion(),
    new THREE.Vector3(sx === undefined ? 1 : sx, sy === undefined ? 1 : sy, sz === undefined ? 1 : sz));
  const cyl = (rt, rb, h, seg) => new THREE.CylinderGeometry(rt, rb, h, seg || 10, 1);
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

  // torso: tapered, elliptical (wider than deep), rounded shoulders on top
  const torso = mergeGeos(THREE, [
    { geo: cyl(0.150, 0.122, 0.50, 12), m: M(0, 0.25, 0, 1.28, 1, 0.80) },
    { geo: new THREE.SphereGeometry(0.145, 12, 8), m: M(0, 0.455, 0, 1.16, 0.58, 0.84) }
  ]);
  // pelvis: shorts block, slightly tapered
  const pelvis = mergeGeos(THREE, [{ geo: cyl(0.128, 0.140, 0.26, 10), m: M(0, 0.0, 0, 1.15, 1, 0.86) }]);
  // upper arm: sleeve + deltoid cap
  const uarm = mergeGeos(THREE, [
    { geo: cyl(0.052, 0.045, 0.29, 8), m: M(0, -0.145, 0) },
    { geo: new THREE.SphereGeometry(0.058, 8, 6), m: M(0, -0.01, 0, 1, 0.9, 1) }
  ]);
  const farm = mergeGeos(THREE, [{ geo: cyl(0.043, 0.036, 0.27, 8), m: M(0, -0.135, 0) },
    { geo: new THREE.SphereGeometry(0.046, 8, 6), m: M(0, -0.275, 0.005, 1, 1.15, 1) }]);
  const thigh = mergeGeos(THREE, [{ geo: cyl(0.075, 0.058, 0.44, 9), m: M(0, -0.22, 0) }]);
  const shin = mergeGeos(THREE, [{ geo: cyl(0.056, 0.038, 0.40, 9), m: M(0, -0.20, 0) }]);
  const foot = mergeGeos(THREE, [
    { geo: box(0.105, 0.075, 0.24), m: M(0, -0.012, 0.055) },
    { geo: box(0.10, 0.05, 0.10), m: M(0, 0.0, -0.03) }
  ]);
  const neck = mergeGeos(THREE, [{ geo: cyl(0.048, 0.052, 0.09, 8), m: M(0, 0.04, 0) }]);
  const head = new THREE.SphereGeometry(0.114, 14, 10);
  head.scale(0.94, 1.04, 1.0);
  const hair = new THREE.SphereGeometry(0.117, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52);
  hair.scale(0.95, 1.05, 1.02);
  const collar = new THREE.TorusGeometry(0.072, 0.014, 6, 12);
  collar.rotateX(Math.PI / 2);
  const cuff = new THREE.TorusGeometry(0.049, 0.011, 6, 10);
  cuff.rotateX(Math.PI / 2);

  return {
    pelvis: pelvis, torso: torso, neck: neck, head: head, hair: hair,
    uarmL: uarm, farmL: farm, uarmR: uarm, farmR: farm,
    thighL: thigh, shinL: shin, footL: foot,
    thighR: thigh, shinR: shin, footR: foot,
    collar: collar, cuffL: cuff, cuffR: cuff
  };
}
const RIG_PARTS = ['pelvis', 'torso', 'neck', 'head', 'hair', 'uarmL', 'farmL', 'uarmR', 'farmR',
  'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR', 'collar', 'cuffL', 'cuffR'];

function makeRigTree(THREE) {
  const o = () => new THREE.Object3D();
  const root = o();
  const pelvis = o(); pelvis.position.y = 0.98; root.add(pelvis);
  const torso = o(); torso.position.y = 0.10; pelvis.add(torso);
  const neck = o(); neck.position.y = 0.475; torso.add(neck);
  const head = o(); head.position.y = 0.105; neck.add(head);
  const hair = o(); hair.position.y = 0.008; head.add(hair);
  const collar = o(); collar.position.y = 0.49; torso.add(collar);
  const shL = o(); shL.position.set(0.172, 0.44, 0); torso.add(shL);
  const elL = o(); elL.position.y = -0.30; shL.add(elL);
  const cuffL = o(); cuffL.position.y = -0.29; shL.add(cuffL);
  const shR = o(); shR.position.set(-0.172, 0.44, 0); torso.add(shR);
  const elR = o(); elR.position.y = -0.30; shR.add(elR);
  const cuffR = o(); cuffR.position.y = -0.29; shR.add(cuffR);
  const hipL = o(); hipL.position.set(0.105, -0.08, 0); pelvis.add(hipL);
  const knL = o(); knL.position.y = -0.44; hipL.add(knL);
  const anL = o(); anL.position.y = -0.40; knL.add(anL);
  const hipR = o(); hipR.position.set(-0.105, -0.08, 0); pelvis.add(hipR);
  const knR = o(); knR.position.y = -0.44; hipR.add(knR);
  const anR = o(); anR.position.y = -0.40; knR.add(anR);
  return {
    root: root, pelvis: pelvis, torso: torso, neck: neck, head: head, hair: hair, collar: collar,
    uarmL: shL, farmL: elL, uarmR: shR, farmR: elR, cuffL: cuffL, cuffR: cuffR,
    thighL: hipL, shinL: knL, footL: anL, thighR: hipR, shinR: knR, footR: anR
  };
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
    d.textContent = 'متصفحك مش شغال WebGL2.'; document.body.appendChild(d); return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = false;
  R3.renderer = renderer;
  R3.kicks = new Map();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1020);
  scene.fog = new THREE.Fog(0x0b1020, 130, 340);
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
    new THREE.PlaneGeometry(700, 500).rotateX(-Math.PI / 2),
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

  // ---- stands: four banks in one merged mesh, plus one dark rim above ----
  {
    const halfW = pw / 2, halfD = ph / 2;
    const outW = 26, riseTo = 9.5;
    const verts = [], uvs = [], idx = [];
    let base = 0;
    // the bank is a 27 m slope: the crowd tile has to repeat up it as well as
    // along it, or every spectator is stretched into a streak
    const VREP = 2;
    const quad = (ax, az, bx, bz, cx, cz, dx, dz, uRep) => {
      verts.push(ax, 0.35, az, bx, 0.35, bz, cx, riseTo, cz, dx, riseTo, dz);
      uvs.push(0, 0, uRep, 0, uRep, VREP, 0, VREP);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      base += 4;
    };
    const X = halfW + 4, Z = halfD + 4;
    const lenU = (X * 2) / 14;
    quad(-X, -Z, X, -Z, X, -Z - outW, -X, -Z - outW, lenU);
    quad(X, Z, -X, Z, -X, Z + outW, X, Z + outW, lenU);
    quad(X, -Z, X, Z, X + outW, Z, X + outW, -Z, (Z * 2) / 14);
    quad(-X, Z, -X, -Z, -X - outW, -Z, -X - outW, Z, (Z * 2) / 14);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const stands = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: crowdTexture(THREE), side: THREE.DoubleSide }));
    stands.name = 'stands';
    scene.add(stands);

    const rv = [], ri = [];
    let rb = 0;
    const rim = (ax, az, bx, bz, y0, y1) => {
      rv.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az);
      ri.push(rb, rb + 1, rb + 2, rb, rb + 2, rb + 3); rb += 4;
    };
    const RX = halfW + 4 + outW, RZ = halfD + 4 + outW;
    rim(-RX, -RZ, RX, -RZ, riseTo, 15); rim(RX, RZ, -RX, RZ, riseTo, 15);
    rim(RX, -RZ, RX, RZ, riseTo, 15); rim(-RX, RZ, -RX, -RZ, riseTo, 15);
    // low wall at the foot of each bank, so the crowd does not sit on the grass
    const WX2 = halfW + 4, WZ2 = halfD + 4;
    rim(-WX2, -WZ2, WX2, -WZ2, 0, 1.25); rim(WX2, WZ2, -WX2, WZ2, 0, 1.25);
    rim(WX2, -WZ2, WX2, WZ2, 0, 1.25); rim(-WX2, WZ2, -WX2, -WZ2, 0, 1.25);
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rv, 3));
    rg.setIndex(ri);
    rg.computeVertexNormals();
    const rimMesh = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0x1a2434, side: THREE.DoubleSide }));
    rimMesh.name = 'standsRim';
    scene.add(rimMesh);
  }

  const postMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
  const netMat = new THREE.MeshBasicMaterial({ map: netTexture(THREE), transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
  const goalH = 2.44, gh = P.goalHalf * SC, gd = P.goalDepth * SC;
  // Both goals in two draw calls: one instanced mesh for the frames (4 posts +
  // 2 crossbars) and one for the net panels (2 backs + 2 tops + 4 sides).
  // Twelve separate meshes cost twelve draw calls, which is the biggest single
  // chunk of the frame budget after the players.
  {
    const tmp = new THREE.Object3D();
    const frameIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.07, 1, 6), postMat, 6);
    const netIM = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), netMat, 8);
    let fi = 0, ni = 0;
    for (const side of [0, 1]) {
      const gx = side === 0 ? 0 : P.L, s = side === 0 ? -1 : 1;
      const bx = WX(gx);
      for (const sz of [-1, 1]) {
        tmp.position.set(bx, goalH / 2, sz * gh);
        tmp.rotation.set(0, 0, 0);
        tmp.scale.set(1, goalH, 1);
        tmp.updateMatrix(); frameIM.setMatrixAt(fi++, tmp.matrix);
      }
      tmp.position.set(bx, goalH, 0);
      tmp.rotation.set(Math.PI / 2, 0, 0);
      tmp.scale.set(1, gh * 2, 1);
      tmp.updateMatrix(); frameIM.setMatrixAt(fi++, tmp.matrix);

      tmp.position.set(bx + s * gd, goalH / 2, 0);
      tmp.rotation.set(0, Math.PI / 2, 0);
      tmp.scale.set(gh * 2, goalH, 1);
      tmp.updateMatrix(); netIM.setMatrixAt(ni++, tmp.matrix);

      tmp.position.set(bx + s * gd / 2, goalH, 0);
      tmp.rotation.set(-Math.PI / 2, 0, 0);
      tmp.scale.set(gh * 2, gd, 1);
      tmp.updateMatrix(); netIM.setMatrixAt(ni++, tmp.matrix);

      for (const sz of [-1, 1]) {
        tmp.position.set(bx + s * gd / 2, goalH / 2, sz * gh);
        tmp.rotation.set(0, 0, 0);
        tmp.scale.set(gd, goalH, 1);
        tmp.updateMatrix(); netIM.setMatrixAt(ni++, tmp.matrix);
      }
    }
    frameIM.instanceMatrix.needsUpdate = true;
    netIM.instanceMatrix.needsUpdate = true;
    scene.add(frameIM); scene.add(netIM);
  }

  d3 = new THREE.Object3D();
  v3a = new THREE.Vector3(); v3b = new THREE.Vector3(); upV = new THREE.Vector3(0, 1, 0);

  // ---- players: one instanced mesh per body part ----
  const geos = rigGeometries(THREE);
  rigIM = {};
  for (const name of RIG_PARTS) {
    const im = new THREE.InstancedMesh(geos[name], new THREE.MeshLambertMaterial({}), RIG_N);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.count = 0;
    scene.add(im);
    rigIM[name] = im;
  }
  rigs = [];
  for (let i = 0; i < RIG_N; i++) rigs.push(makeRigTree(THREE));

  R3.numbers = buildNumbers(THREE);
  scene.add(R3.numbers.mesh);

  R3.heroHead = new THREE.Mesh(new THREE.SphereGeometry(0.122, 26, 18),
    new THREE.MeshLambertMaterial({ map: faceTexture(THREE) }));
  R3.heroHead.visible = false;
  scene.add(R3.heroHead);

  const coneGeo = new THREE.ConeGeometry(0.13, 0.34, 6).rotateX(Math.PI / 2);
  faceIM = new THREE.InstancedMesh(coneGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 }), RIG_N);
  faceIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  faceIM.frustumCulled = false;
  faceIM.count = 0;
  scene.add(faceIM);

  shadowIM = new THREE.InstancedMesh(
    new THREE.CircleGeometry(0.42, 10).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: shadowTexture(THREE), transparent: true, depthWrite: false, opacity: 0.8 }),
    RIG_N);
  shadowIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shadowIM.frustumCulled = false;
  shadowIM.count = 0;
  scene.add(shadowIM);

  ballQ = new THREE.Quaternion();
  ballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 9), new THREE.MeshLambertMaterial({ map: ballTexture(THREE) }));
  scene.add(ballMesh);

  // referee's card: one small plane, shown above the offender for the length of
  // the sim's cardShow timer. Billboards to whichever camera is live.
  cardMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.88),
    new THREE.MeshBasicMaterial({ map: cardTexture(THREE, '#facc15'), side: THREE.DoubleSide, transparent: true, opacity: 0.98 }));
  cardMesh.userData.texYellow = cardMesh.material.map;
  cardMesh.userData.texRed = cardTexture(THREE, '#dc2626');
  cardMesh.visible = false;
  scene.add(cardMesh);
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

  hookKicks();
  R3.ready = true;
  buildHud();
  addEventListener('keydown', e => {
    if (e.code === 'KeyT') toggleStress();
    if (e.code === 'KeyC') toggleView();
    if (e.code === 'KeyK') toggleKeeperCam();
  });
  resize();
  R3.cx = 0; R3.cz = 0;
}

function nearestKeeper() {
  const gks = (G.players || []).filter(p => p.isGK && !p.red);
  if (!gks.length) return null;
  if (R3.keeperPick) return gks.find(p => p.team === R3.keeperPick) || gks[0];
  const b = G.ball || { x: P.L / 2, y: P.MID };
  return gks.sort((a, c) => hyp(a.x - b.x, a.y - b.y) - hyp(c.x - b.x, c.y - b.y))[0];
}

function toggleKeeperCam() {
  R3.keeperCam = !R3.keeperCam;
  const el = document.getElementById('camNote3');
  if (el) el.textContent = R3.keeperCam ? 'كاميرا الحارس' : '';
}

function hookKicks() {
  const orig = window.kickBall;
  if (typeof orig !== 'function' || orig.__barqHooked) return;
  const wrapped = function (p) {
    if (p && R3.kicks) R3.kicks.set(p, performance.now());
    return orig.apply(this, arguments);
  };
  wrapped.__barqHooked = true;
  window.kickBall = wrapped;
}

/* ---------------- HUD ---------------- */
function buildHud() {
  const h = document.createElement('div');
  h.id = 'hud3d';
  h.innerHTML = '<div class="row3"><img id="h3ca" class="cr3" alt=""><b id="h3a"></b><i id="h3c"></i><b id="h3b"></b><img id="h3cb" class="cr3" alt=""></div><div class="stam3"><i id="h3st"></i></div><div class="bn3" id="h3ban"></div>';
  document.body.appendChild(h);
  R3._hud = h;
  const p = document.createElement('div');
  p.id = 'perf';
  p.textContent = 'FPS --';
  document.body.appendChild(p);
  R3._perfEl = p;
  const host = document.getElementById('hudBtns');
  if (host && !document.getElementById('btnKeeper')) {
    const kb = document.createElement('button');
    kb.className = 'icon'; kb.id = 'btnKeeper'; kb.setAttribute('aria-label', 'كاميرا الحارس');
    kb.textContent = '🧤';
    kb.addEventListener('click', ev => { ev.stopPropagation(); toggleKeeperCam(); });
    host.appendChild(kb);
  }
  const sb = document.createElement('button');
  sb.id = 'btnStress'; sb.className = 'icon'; sb.title = 'اختبار ضغط';
  sb.textContent = '⚡';
  sb.addEventListener('click', toggleStress);
  const cb = document.createElement('button');
  cb.id = 'btnCam'; cb.className = 'icon'; cb.title = 'زاوية الكاميرا'; cb.setAttribute('aria-label', 'زاوية الكاميرا');
  cb.textContent = '🎥';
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
  // Show real match minutes, not the compressed sim counter: the first half runs
  // 00:00-45:00 and the second 45:00-90:00. Before this the clock jumped to 02:30
  // at half time, which made a half read as a sprint even when it was not.
  const frac = Math.max(0, Math.min(1, G.clock / (G.halfLen || 1)));
  let sec = Math.round(frac * 45 * 60);
  if (G.half === 2) sec += 45 * 60;
  const m = (sec / 60) | 0, s = sec % 60;
  return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
}

function syncHud(now) {
  if (!R3._hud) return;
  // once per session, point at the camera toggle: the angled camera is the
  // default now and the top-down view is behind that button
  if (!R3._camHint && G.phase === 'play' && window.say) {
    R3._camHint = 1;
    try { window.say('زاوية الكاميرا', '🎥 فوق = تبديل بين العرض الجانبي والعرض من فوق', 'info', 4); } catch (e) {}
  }
  if (now - R3._hudT < 180) return;
  const a = document.getElementById('h3a'), b = document.getElementById('h3b'), c = document.getElementById('h3c'), bn = document.getElementById('h3ban');
  if (!a || !G.teams.length) return;
  a.textContent = G.teams[0].def.name;
  b.textContent = G.teams[1].def.name;
  const ca = document.getElementById('h3ca'), cb = document.getElementById('h3cb');
  if (ca && cb) {
    const d0 = G.teams[0].def, d1 = G.teams[1].def;
    const s0 = d0.crestImg ? d0.crestImg.src : '', s1 = d1.crestImg ? d1.crestImg.src : '';
    if (ca.getAttribute('src') !== s0) { if (s0) ca.setAttribute('src', s0); else ca.removeAttribute('src'); }
    if (cb.getAttribute('src') !== s1) { if (s1) cb.setAttribute('src', s1); else cb.removeAttribute('src'); }
  }
  c.textContent = G.score[0] + ' - ' + G.score[1] + '  ·  ' + fmtClock() + '  ·  ش' + G.half;
  // stamina bar: the sim has always tracked p.stamina, nothing showed it
  const st = document.getElementById('h3st');
  if (st) {
    let ctrl = null;
    for (const t of G.teams) if (t.ctrl) ctrl = t.ctrl;
    const v = ctrl ? Math.max(0, Math.min(100, ctrl.stamina)) : 100;
    st.style.width = v.toFixed(1) + '%';
    st.style.background = v < 25 ? '#f87171' : (v < 55 ? '#fbbf24' : '#4ade80');
  }
  const b2 = G.banner;
  const on = b2 && b2.t > 0;
  bn.textContent = on ? (b2.text + (b2.sub ? ' · ' + b2.sub : '')) : '';
  // the sim speaks through banners: goals, half time, full time, cards, offsides,
  // corners, throw-ins. Give the big moments a size that reads on a phone.
  bn.className = 'bn3' + (on ? ' ' + (b2.kind || 'info') : '');
}

/* ---------------- per-frame sync ---------------- */
function kitColors(THREE) {
  const key = G.teams[0].kit + G.teams[1].kit;
  if (key === R3._kitKey) return R3._kits;
  R3._kitKey = key;
  R3._kits = {
    kit: [new THREE.Color(G.teams[0].kit), new THREE.Color(G.teams[1].kit)],
    gk: [new THREE.Color(0xf59e0b), new THREE.Color(0x22d3ee)],
    shorts: [new THREE.Color(G.teams[0].kit2), new THREE.Color(G.teams[1].kit2)],
    sock: [new THREE.Color(G.teams[0].kit), new THREE.Color(G.teams[1].kit)],
    trim: [new THREE.Color(G.teams[0].kit2), new THREE.Color(G.teams[1].kit2)]
  };
  return R3._kits;
}

function partColor(THREE, name, p, kits) {
  const t = p.team;
  const hi = p.idx % R3._hairs.length;
  if (name === 'head' || name === 'neck' || name === 'farmL' || name === 'farmR') return R3._skins[p.idx % R3._skins.length];
  if (name === 'hair') return R3._hairs[hi];
  if (name === 'pelvis' || name === 'thighL' || name === 'thighR') return kits.shorts[t];
  if (name === 'shinL' || name === 'shinR') return kits.sock[t];
  if (name === 'footL' || name === 'footR') return R3._boots[hi % R3._boots.length];
  if (name === 'collar' || name === 'cuffL' || name === 'cuffR') return kits.trim[t];
  return p.isGK ? kits.gk[t] : kits.kit[t];
}

function poseRig(rig, p, dt, now) {
  const spd = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
  const runW = Math.min(1, spd / 165);
  p._ph = (p._ph || 0) + dt * (4.5 + spd * 0.055) * (0.35 + 0.65 * runW);
  const ph = p._ph;
  const kt = R3.kicks.get(p);
  const since = kt ? (now - kt) / 1000 : 9;
  const kickW = since < 0.34 ? Math.sin((1 - since / 0.34) * Math.PI) : 0;
  const tackleW = Math.min(1, Math.max(0, p.tackleT) / 0.4);
  const diveW = Math.min(1, Math.max(0, p.diveT) / 0.35);
  const celebW = p.celeb ? Math.min(1, p.celeb) : 0;
  const idleW = Math.max(0, 1 - runW);

  // legs
  const sw = Math.sin(ph) * 0.85 * runW;
  rig.thighL.rotation.x = -sw - 0.02 + (-0.85 * kickW * 0) + (-0.7 * tackleW) + (0.9 * diveW);
  rig.thighR.rotation.x = sw - 0.02 - 1.15 * kickW - 0.7 * tackleW - 0.5 * diveW;
  rig.shinL.rotation.x = (0.12 + Math.max(0, Math.sin(ph + 1.1)) * 1.05) * runW + 0.06 * idleW + 0.5 * tackleW;
  rig.shinR.rotation.x = (0.12 + Math.max(0, Math.sin(ph + 1.1 + Math.PI)) * 1.05) * runW + 0.06 * idleW + 0.25 * kickW + 0.5 * tackleW;
  rig.footL.rotation.x = -0.15 * runW;
  rig.footR.rotation.x = -0.15 * runW - 0.35 * kickW;

  // arms (opposite to legs)
  const asw = Math.sin(ph + Math.PI) * 0.6 * runW;
  rig.uarmL.rotation.x = asw - 0.1;
  rig.uarmR.rotation.x = -asw - 0.1 - 0.3 * kickW;
  rig.uarmL.rotation.z = -0.10 - 2.1 * celebW;
  rig.uarmR.rotation.z = 0.10 + 2.1 * celebW;
  rig.farmL.rotation.x = -0.45 - 0.5 * runW;
  rig.farmR.rotation.x = -0.45 - 0.5 * runW - 0.2 * kickW;

  // torso / head
  rig.torso.rotation.x = -0.10 - 0.16 * runW - 0.45 * tackleW + 0.35 * diveW;
  rig.torso.rotation.y = 0.28 * kickW;
  rig.head.rotation.x = 0.12 + 0.16 * runW + 0.35 * tackleW - 0.2 * diveW;

  // ---- goalkeeper animation set ----
  // The sim already carries the dive as a physical state (diveT counting down
  // toward diveX/diveY, with a wider save reach while it runs), a hold after a
  // catch, and a cooldown after a parry. These poses are driven from that state,
  // so the keeper reads as a keeper without touching the shared sim.
  let gkRoll = 0, gkLift = 0, gkDiveAmt = 0;
  if (p.isGK) {
    const dt0 = Math.max(0, p.diveT || 0);
    const diving = dt0 > 0.0001;
    // the sim starts a dive at 0.7 s on penalties and 0.35 s in open play, so
    // normalise against the dive that is actually running
    if (diving) p._diveMax = Math.max(p._diveMax || 0.35, dt0); else p._diveMax = 0.35;
    // The sim re-arms diveT while a shot is still incoming, which made the pose
    // restart mid-dive and the keeper look like he was flapping. Keep the dive
    // progress monotonic for the duration of one dive; it resets only when the
    // dive actually ends.
    const diveRaw = diving ? 1 - dt0 / p._diveMax : 0;
    p._diveP = diving ? Math.max(p._diveP || 0, diveRaw) : 0;
    const diveP = p._diveP;
    const hold = Math.max(0, p.hold || 0);
    const diveOut = diving ? Math.min(1, diveP / 0.33) : 0;
    // get-up runs for 0.85 s from the moment the dive ends (a keeper does not snap up)
    if (diving) { p._gkDown = 1; p._gkRec = 0; }
    else if (p._gkDown) { p._gkDown = 0; p._gkRec = 0.85; }
    if (p._gkRec > 0) p._gkRec = Math.max(0, p._gkRec - (dt || 0.016));
    const recW = p._gkRec > 0 ? p._gkRec / 0.85 : 0;
    const ballZ = (G.ball && G.ball.z) || 0;
    const high = ballZ > 26 ? 1 : 0;   // shot above waist height
    gkDiveAmt = diveOut;
    if (diveOut > 0) {
      // both arms reach for the ball; a high dive stays more upright and higher
      // both hands lead the dive: the arms drive up and over the head toward the
      // ball instead of folding across the chest
      const reach = diveOut;
      rig.uarmL.rotation.set(-2.15 * reach - 0.30 * high, 0, -0.30 - 0.18 * high);
      rig.uarmR.rotation.set(-2.15 * reach - 0.30 * high, 0, 0.30 + 0.18 * high);
      rig.farmL.rotation.x = -0.16 * reach;
      rig.farmR.rotation.x = -0.16 * reach;
      rig.thighL.rotation.x = (0.62 - 0.25 * high) * diveOut;
      rig.thighR.rotation.x = (-0.30 + 0.45 * high) * diveOut;
      rig.shinL.rotation.x = 0.30 * diveOut;
      rig.shinR.rotation.x = (0.62 - 0.20 * high) * diveOut;
      // body bent through the dive, not a plank: chest curls toward the ball and
      // a little twist so the silhouette is an arc rather than a straight line
      rig.torso.rotation.x = (-0.52 + 0.22 * high) * diveOut;
      rig.torso.rotation.y = 0.16 * diveOut;
      rig.head.rotation.x = 0.30 * diveOut;
      gkRoll = (1.32 - 0.42 * high) * diveOut;
      gkLift = (0.16 + 0.30 * high) * diveOut;
    } else if (hold > 0) {
      // caught it: ball to the chest, wind up, then throw it out
      const rel = hold <= 0.62 ? Math.min(1, (0.62 - hold) / 0.28) : 0;
      const wind = hold > 0.62 ? 1 : 0;
      rig.uarmL.rotation.set(-0.62 + 1.5 * rel, 0, -0.34 + 0.30 * rel);
      rig.uarmR.rotation.set(-0.62 + 1.5 * rel, 0, 0.34 - 0.30 * rel);
      rig.farmL.rotation.x = -1.22 + 0.9 * rel;
      rig.farmR.rotation.x = -1.22 + 0.9 * rel;
      rig.torso.rotation.x = -0.10 - 0.16 * wind + 0.28 * rel;
      rig.torso.rotation.y = 0;
      rig.thighL.rotation.x = -0.18; rig.thighR.rotation.x = -0.18;
      rig.shinL.rotation.x = 0.34; rig.shinR.rotation.x = 0.34;
      rig.head.rotation.x = 0.10;
      gkLift = -0.02;
    } else if (recW > 0) {
      // getting up: knees under him, hand pushing off the grass, rising to set
      const up = 1 - recW;
      // one hand pushes off the grass, the other comes up for balance, one knee
      // under him: reads as getting up rather than lunging forward
      rig.uarmL.rotation.set(0.55 * recW - 0.55 * up, 0, -0.20 - 0.25 * up);
      rig.uarmR.rotation.set(-1.05 * recW - 0.35 * up, 0, 0.30 + 0.45 * up);
      rig.farmL.rotation.x = -0.30 - 0.60 * up;
      rig.farmR.rotation.x = -0.95 + 0.25 * up;
      rig.thighL.rotation.x = -1.55 * recW - 0.30 * up;
      rig.thighR.rotation.x = -0.85 * recW - 0.30 * up;
      rig.shinL.rotation.x = 2.05 * recW + 0.58 * up;
      rig.shinR.rotation.x = 1.35 * recW + 0.58 * up;
      rig.torso.rotation.x = -0.45 * recW - 0.28 * up;
      rig.torso.rotation.y = 0;
      rig.head.rotation.x = 0.35 * recW + 0.18 * up;
      gkRoll = 0.55 * recW;      // less roll as he comes up: on his knees, not his side
      gkLift = -0.14 * recW;     // crouched low on the way up, not floating
    } else if ((p.cool || 0) > 0) {
      // parried away: arms wide and low, no hold on the ball
      rig.uarmL.rotation.set(-0.45, 0, -1.45);
      rig.uarmR.rotation.set(-0.45, 0, 1.45);
      rig.farmL.rotation.x = -0.55;
      rig.farmR.rotation.x = -0.55;
      rig.thighL.rotation.x = -0.35; rig.thighR.rotation.x = -0.35;
      rig.shinL.rotation.x = 0.62; rig.shinR.rotation.x = 0.62;
      rig.torso.rotation.x = -0.28;
      rig.torso.rotation.y = 0;
      gkLift = -0.06;
    } else if (runW < 0.4) {
      // set position: crouched, arms out and ready, weight forward
      rig.uarmL.rotation.set(-0.30, 0, -1.02);
      rig.uarmR.rotation.set(-0.30, 0, 1.02);
      rig.farmL.rotation.x = -1.02;
      rig.farmR.rotation.x = -1.02;
      rig.thighL.rotation.x = -0.42; rig.thighR.rotation.x = -0.42;
      rig.shinL.rotation.x = 0.78; rig.shinR.rotation.x = 0.78;
      rig.torso.rotation.x = -0.34;
      rig.torso.rotation.y = 0;
      rig.head.rotation.x = 0.18;
      gkLift = -0.075;
    }
  }

  // root
  const yaw = Math.atan2(Math.cos(p.face), Math.sin(p.face));
  rig.root.position.set(WX(p.x), Math.abs(Math.sin(ph)) * 0.035 * runW - 0.16 * tackleW + gkLift, WZ(p.y));
  rig.root.rotation.set(0, 0, 0, 'YXZ');
  rig.root.quaternion.setFromAxisAngle(upV, yaw);
  const rollAmt = p.isGK ? gkRoll : (diveW > 0 ? diveW * 1.15 : 0);
  if (rollAmt > 0) {
    const dx = (p.diveX || p.x) - p.x, dy = (p.diveY || p.y) - p.y;
    const l = Math.sqrt(dx * dx + dy * dy) || 1;
    v3a.set(dy / l, 0, -dx / l);
    const q = new window.THREE.Quaternion().setFromAxisAngle(v3a, rollAmt);
    rig.root.quaternion.premultiply(q);
  }
  rig.root.updateMatrixWorld(true);
}

// Any rig failure drops back to the capsule team that is already on screen,
// so the match never runs on half a team or on nothing at all.
function rigFallback(why) {
  if (R3.rigDead) return;
  R3.rigDead = true;
  console.warn('RIG3D off, capsules play instead: ' + why);
  if (R3.rigPlayers) for (const pl of R3.rigPlayers) if (pl.group && pl.group.parent) pl.group.parent.remove(pl.group);
  R3.rigPlayers = null;
  R3.rigRef = null;
  for (const name of RIG_PARTS) rigIM[name].visible = true;
  if (faceIM) faceIM.visible = true;
}

function initRigged() {
  if (!RIG_ON || R3.rigLoad || !window.RIG3D) return;
  R3.rigLoad = true;
  (R3.rigPre || window.RIG3D.load({ cell: 0.035 })).then(function (info) {
    if (!info) { rigFallback('load returned nothing'); return; }
    // build every player before touching the scene, so a half-built team can
    // never end up next to the capsules
    const built = [];
    try {
      for (let i = 0; i < RIG_N; i++) {
        const pl = window.RIG3D.makePlayer(i);
        if (!pl || !pl.group) throw new Error('player ' + i + ' did not build');
        built.push(pl);
      }
      // referee: a rigged figure in black, so a card has someone showing it
      const refPl = window.RIG3D.makePlayer(2);
      if (refPl && refPl.group) { built.push(refPl); R3.rigRef = refPl; }
    } catch (e) { rigFallback(e && e.message || 'player build failed'); return; }
    for (const pl of built) R3.scene.add(pl.group);
    R3.rigPlayers = built;
    for (const name of RIG_PARTS) rigIM[name].visible = false;
    R3.rigInfo = info;
    console.log('RIG3D ready: ' + Math.round(info.tris) + ' tris per player, ' + info.verts + ' verts');
  }).catch(function (e) { rigFallback(e && e.message || 'load error'); });
}

function syncPlayers(dt, now) {
  const THREE = window.THREE;
  initRigged();
  if (window.SQUADS) window.SQUADS.apply(G);
  const kits = kitColors(THREE);
  if (!R3._skins) {
    R3._skins = SKIN.map(c => new THREE.Color(c));
    R3._hairs = [0x1b1310, 0x2b1d15, 0x3d2a1c, 0x120d0a, 0x5a3a22, 0x8a6a45, 0x2f2118].map(c => new THREE.Color(c));
    R3._boots = [0xf8fafc, 0x111827, 0xf8fafc, 0xd62839, 0x111827].map(c => new THREE.Color(c));
  }
  const n = Math.min(RIG_N, G.players.length);
  for (const name of RIG_PARTS) if (rigIM[name].count !== n) rigIM[name].count = n;
  if (faceIM.count !== n) faceIM.count = n;
  if (shadowIM.count !== n) shadowIM.count = n;

  const T0 = G.teams && G.teams[0];
  const heroP = (T0 && T0.ctrl) || G.players[10] || null;
  let heroPlaced = false;
  // goal celebration state, read straight off the sim's goal phase
  const cele = (G.phase === 'goal' && G.goalInfo)
    ? { team: G.goalInfo.team, t: G.goalInfo.t || 0, scorer: G.goalInfo.scorer } : null;
  const celeW = cele ? Math.min(1, Math.max(0, (cele.t - 0.45) / 0.30)) : 0;
  for (let i = 0; i < n; i++) {
    const p = G.players[i];
    const rig = rigs[i];
    const isHero = p === heroP && !p.red;
    // the capsule path celebrates off p.celeb; the sim never sets it, so the
    // renderer drives it from the goal phase (3D only, nothing shared changes)
    p.celeb = (cele && cele.team === p.team && !p.isGK) ? celeW : 0;
    if (p.red) {
      rig.root.position.set(WX(p.x), -50, WZ(p.y));
      rig.root.quaternion.setFromAxisAngle(upV, 0);
      rig.root.updateMatrixWorld(true);
    } else {
      poseRig(rig, p, dt, now);
      if (R3.rigPlayers && R3.rigPlayers[i]) {
        const pl = R3.rigPlayers[i];
        pl.group.position.copy(rig.root.position);
        try { window.RIG3D.update(pl, p, dt, cele); }
        catch (e) { rigFallback('update threw: ' + (e && e.message)); }
      }
    }
    for (const name of RIG_PARTS) {
      const im = rigIM[name];
      if ((name === 'head' || name === 'hair') && isHero) {
        d3.position.set(0, -80, 0); d3.rotation.set(0, 0, 0); d3.scale.set(0.001, 0.001, 0.001);
        d3.updateMatrix();
        im.setMatrixAt(i, d3.matrix);
      } else {
        im.setMatrixAt(i, rig[name].matrixWorld);
      }
      im.setColorAt(i, partColor(THREE, name, p, kits));
    }
    if (isHero && R3.heroHead) {
      rig.head.matrixWorld.decompose(R3.heroHead.position, R3.heroHead.quaternion, v3a);
      R3.heroHead.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(upV, R3.heroYaw === undefined ? -Math.PI / 2 : R3.heroYaw));
      // The painted face is only readable from a few metres away; at play
      // distance it reads as a dark band across the eyes, so it is shown only
      // when the camera is close (celebration / lineup / player card framing).
      const ac = R3.view === 'broadcast' ? R3.pcam : R3.cam;
      const near = ac ? ac.position.distanceTo(R3.heroHead.position) < 9 : false;
      R3.heroHead.visible = near;
      heroPlaced = near;
    }
    // facing arrow (top-down readability)
    const yaw = Math.atan2(Math.cos(p.face), Math.sin(p.face));
    d3.position.set(WX(p.x) + Math.cos(p.face) * 0.5, 0.03, WZ(p.y) + Math.sin(p.face) * 0.5);
    d3.rotation.set(0, yaw, 0, 'YXZ');
    d3.scale.set(1, 1, 1);
    d3.updateMatrix();
    faceIM.setMatrixAt(i, d3.matrix);
    // blob shadow
    d3.position.set(WX(p.x), 0.012, WZ(p.y));
    d3.rotation.set(0, 0, 0);
    d3.updateMatrix();
    shadowIM.setMatrixAt(i, d3.matrix);
  }
  // any rigged body without a sim player behind it (the spare build slots)
  // must not stand around on the pitch
  if (R3.rigPlayers) {
    for (let i = n; i < R3.rigPlayers.length; i++) {
      const pl = R3.rigPlayers[i];
      if (pl && pl.group && i < RIG_N) pl.group.visible = false;
    }
  }
  for (const name of RIG_PARTS) {
    const im = rigIM[name];
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }
  if (!heroPlaced && R3.heroHead) R3.heroHead.visible = false;
  syncNumbers();
  faceIM.instanceMatrix.needsUpdate = true;
  faceIM.visible = R3.view === 'top';
  shadowIM.instanceMatrix.needsUpdate = true;
}

function syncBall(dt) {
  const b = G.ball; if (!b) return;
  const by = WY(b.z);
  // keeper holding the ball: it sits in his hands at chest height, not at his feet
  const ow = b.owner;
  if (ow && ow.isGK && (ow.hold || 0) > 0) {
    const fx = Math.cos(ow.face), fz = Math.sin(ow.face);
    ballMesh.position.set(WX(ow.x) + fx * 0.19, 1.30, WZ(ow.y) + fz * 0.19);
    ballShadow.position.set(WX(ow.x), 0.014, WZ(ow.y));
    ballShadow.scale.set(1, 1, 1);
    ballShadow.material.opacity = 0.55;
    return;
  }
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

function syncRef(dt) {
  const pl = R3.rigRef;
  if (!pl || !pl.group) return;
  const r = G.ref;
  if (R3.rigDead || !r) { pl.group.visible = false; return; }
  pl.group.visible = true;
  pl.group.position.set(WX(r.x), 0, WZ(r.y));
  const yaw = Math.atan2(Math.cos(r.face), Math.sin(r.face));
  pl.group.quaternion.setFromAxisAngle(upV, yaw);
  // the sim already walks the referee around; give him just enough state to be
  // posed by the same rig code as the players
  const stub = { vx: r.vx || 0, vy: r.vy || 0, face: r.face, team: 2, isGK: false,
                 diveT: 0, x: r.x, y: r.y };
  try { window.RIG3D.update(pl, stub, dt, null); } catch (e) { return; }
  // card: arm straight up for as long as the sim holds the card
  if (r.card && r.cardT > 0 && pl.armUp) pl.armUp(Math.min(1, r.cardT / 0.35));
}

function syncCard(dt) {
  if (!cardMesh) return;
  const cs = G.cardShow;
  if (!cs) { cardMesh.visible = false; R3._cardRef = null; return; }
  // the sim keeps cardShow set; the lifetime is tracked here
  if (cs !== R3._cardRef) { R3._cardRef = cs; R3._cardT = cs.t || 2.6; }
  R3._cardT -= dt;
  if (R3._cardT <= 0) { cardMesh.visible = false; return; }
  const life = Math.max(0, Math.min(1, R3._cardT / 2.6));
  // shown from the referee's raised hand when he is on screen, otherwise over
  // the offender's head as before
  const r = G.ref;
  const useRef = !!(r && R3.rigRef && R3.rigRef.group && R3.rigRef.group.visible);
  let cx2 = useRef ? WX(r.x) : WX(cs.x);
  let cz2 = useRef ? WZ(r.y) : WZ(cs.y);
  let y = (useRef ? 2.25 : 1.85) + (1 - life) * 0.35;            // rises as it fades
  // follow the referee's raised hand so the card is in his hand, not floating
  if (useRef && R3.rigRef && R3.rigRef.hand) {
    if (!R3._handV) R3._handV = new (window.THREE.Vector3)();
    const hp = R3.rigRef.hand(R3._handV);
    if (hp) { cx2 = hp.x; cz2 = hp.z; y = Math.max(hp.y, y - 0.5) + 0.30 + (1 - life) * 0.25; }
  }
  cardMesh.position.set(cx2, y, cz2);
  const ac = R3.view === 'broadcast' ? R3.pcam : R3.cam;
  if (ac) {
    cardMesh.quaternion.copy(ac.quaternion);
    // keep the card legible on a phone: at broadcast distance a real-size card
    // is a few pixels, so it grows with distance and is capped
    const cd = ac.position.distanceTo(cardMesh.position);
    const ck = Math.min(2.4, Math.max(1, cd / 14));
    cardMesh.scale.set(ck, ck, ck);
  }
  cardMesh.material.map = cs.kind === 'red' ? cardMesh.userData.texRed : cardMesh.userData.texYellow;
  cardMesh.material.opacity = life > 0.3 ? 0.98 : life * 3.2;
  cardMesh.visible = true;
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
  // debug/QA camera: lets a test frame a specific moment (a dive, a celebration)
  // without fighting the follow camera. Never set during normal play.
  if (R3.debugCam) {
    const dc = R3.debugCam;
    R3.pcam.fov = dc.fov || 40;
    R3.pcam.updateProjectionMatrix();
    R3.pcam.position.set(dc.pos[0], dc.pos[1], dc.pos[2]);
    R3.pcam.lookAt(dc.look[0], dc.look[1], dc.look[2]);
    return;
  }
  // keeper close-up (K): locks on to the keeper nearest the ball so the dive,
  // the catch, the parry and the get-up can be looked at properly instead of
  // squinting at a phone-size broadcast frame.
  if (R3.keeperCam) {
    const gk = nearestKeeper();
    if (gk) {
      const fx = WX(gk.x), fz = WZ(gk.y);
      const midX = WX(P.L / 2);
      const side = fx < midX ? 1 : -1;             // stand on the pitch side of him
      R3.pcam.position.set(fx + 4.0 * side, 1.95, fz + 3.3);
      R3.pcam.lookAt(fx, 1.05, fz);
      R3.pcam.fov = 40; R3.pcam.updateProjectionMatrix();
      return;
    }
  }
  const b = G.ball || { x: P.L / 2, y: P.MID };
  const k = Math.min(1, (dt || 0.016) * 5.5);
  if (R3.view === 'broadcast') {
    // broadcast: camera above the near touchline, pans with the ball and keeps
    // the goal or the centre circle in frame (Sensible Soccer framing rule)
    // Sensible Soccer framing: follow the ball along the pitch, but clamp so the
    // camera never pulls back far enough to show the whole pitch (players must
    // stay big enough to read kit colour). The clamp is derived from the actual
    // visible width at this framing, not a fixed number.
    const kx = Math.min(1, (dt || 0.016) * 4.0);
    R3.cx += (WX(b.x) - R3.cx) * kx;
    R3.cz += (WZ(b.y) - R3.cz) * Math.min(1, (dt || 0.016) * 3.2);
    const camY = 12, camZOff = 26, fovDeg = 40;
    const visH = 2 * Math.sqrt(camY * camY + camZOff * camZOff) * Math.tan(fovDeg * Math.PI / 360);
    const bAspect = R3.vw / Math.max(1, R3.vh);
    const visW = visH * bAspect;
    // the camera has to be able to reach the goal mouth, or the goal he is
    // shooting at sits off the edge of the frame when the ball is in the box
    const limX = Math.max(0, (P.L * SC) / 2 - visW / 2 + 18);
    const limZ = Math.max(0, (P.W * SC) / 2 - visH / 2 + 2);
    R3.cx = Math.max(-limX, Math.min(limX, R3.cx));
    R3.cz = Math.max(-limZ, Math.min(limZ, R3.cz));
    if (R3.pcam.fov !== fovDeg) { R3.pcam.fov = fovDeg; R3.pcam.updateProjectionMatrix(); }
    R3.pcam.position.set(R3.cx, camY, R3.cz + camZOff);
    R3.pcam.lookAt(R3.cx, 1.2, R3.cz - 2);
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
    // on a phone the full meter is wider than the screen and covers the
    // scoreboard, so narrow screens get the number only
    R3._perfEl.textContent = R3.vw < 760
      ? 'FPS ' + R3.perf.fps
      : 'FPS ' + R3.perf.fps + ' · ' + R3.perf.ms + 'ms · min ' + R3.perf.low +
        ' · ' + R3.perf.calls + 'dc · ' + (Math.round(R3.perf.tris / 100) / 10) + 'kt · x' + R3.dpr.toFixed(2) + (R3.stress ? ' · STRESS' : '');
  }
}

function render() {
  if (!R3.ready) return;
  const now = performance.now();
  const dt = R3._last ? Math.min(0.05, (now - R3._last) / 1000) : 0.016;
  R3._last = now;
  syncPlayers(dt, now);
  syncRef(dt);
  syncBall(dt);
  syncCard(dt);
  syncMarkers();
  syncHud(now);
  R3.renderer.render(R3.scene, (R3.view === 'broadcast' || R3.debugCam) ? R3.pcam : R3.cam);
  const inf = R3.renderer.info.render;
  R3.perf.calls = inf.calls;
  R3.perf.tris = inf.triangles;
  R3._t.push(now);
  while (R3._t.length > 120) R3._t.shift();
  if (now - R3._hudT > 250) { computePerf(); }
}

/* ---------------- crests for the team picker (2D canvas) ---------------- */
function drawCrest(ctx, x, y, r, tm) {
  // real club crest when the data pack supplied one, otherwise the drawn shape
  if (tm.crestImg && tm.crestImg.complete && tm.crestImg.naturalWidth) {
    ctx.save(); ctx.translate(x, y);
    if (tm.flag) {
      // a national flag keeps its shape: rounded rectangle, not a roundel
      const w = r * 1.92, h = w * (tm.crestImg.naturalHeight / tm.crestImg.naturalWidth);
      const k = Math.min(w, h) * 0.12;
      ctx.beginPath();
      ctx.moveTo(-w / 2 + k, -h / 2); ctx.lineTo(w / 2 - k, -h / 2);
      ctx.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + k);
      ctx.lineTo(w / 2, h / 2 - k);
      ctx.quadraticCurveTo(w / 2, h / 2, w / 2 - k, h / 2);
      ctx.lineTo(-w / 2 + k, h / 2);
      ctx.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - k);
      ctx.lineTo(-w / 2, -h / 2 + k);
      ctx.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + k, -h / 2);
      ctx.closePath();
      ctx.save(); ctx.clip();
      ctx.drawImage(tm.crestImg, -w / 2, -h / 2, w, h);
      ctx.restore();
      ctx.lineWidth = Math.max(2, r * 0.08); ctx.strokeStyle = 'rgba(226,232,240,.75)'; ctx.stroke();
    } else {
      const d = r * 1.85;
      ctx.beginPath(); ctx.arc(0, 0, d / 2, 0, Math.PI * 2); ctx.closePath();
      ctx.clip();
      ctx.drawImage(tm.crestImg, -d / 2, -d / 2, d, d);
    }
    ctx.restore();
    return;
  }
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

// start pulling the detailed players while the menu is up, so a match opens
// with them instead of capsules that pop in during the kickoff.
// waits for three.js and the rig module, and clears itself on failure so the
// match can load the rig fresh rather than inheriting a dead preload.
if (RIG_ON) {
  const kick = function () {
    if (!window.THREE || !window.RIG3D) { setTimeout(kick, 250); return; }
    try {
      R3.rigPre = window.RIG3D.load({ cell: 0.035 });
      R3.rigPre.then(function (info) { if (!info) R3.rigPre = null; });
    } catch (e) { R3.rigPre = null; }
  };
  setTimeout(kick, 400);
}

window.__R3 = R3;
window.__perf = R3.perf;
