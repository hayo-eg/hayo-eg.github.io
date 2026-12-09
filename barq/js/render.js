/* BARQ FC - rendering (canvas): pitch, stands, players, ball, HUD */
'use strict';
const R = { cv: null, ctx: null, vw: 800, vh: 450, dpr: 1, TY: 0.8, crowd: null };
const GK_COL = ['#f59e0b', '#06b6d4'];

function resize() {
  const cv = R.cv; R.dpr = Math.min(window.devicePixelRatio || 1, 2);
  R.vw = window.innerWidth; R.vh = window.innerHeight;
  cv.width = Math.round(R.vw * R.dpr); cv.height = Math.round(R.vh * R.dpr);
  cv.style.width = R.vw + 'px'; cv.style.height = R.vh + 'px';
}

function baseScale() { return Math.max(0.35, Math.min(R.vw / 740, R.vh / (480 * R.TY))) * (G.cam.zoom || 1); }

function updateCamera(dt) {
  const b = G.ball, c = G.cam;
  const lead = v => clamp(v, -110, 110);
  let tx = b.x + lead(b.vx * 0.25), ty = b.y + lead(b.vy * 0.15), zoomT = 1;
  if (G.phase === 'goal' && G.goalInfo) {
    const gi = G.goalInfo;
    if (gi.stage >= 1 && gi.scorer && !gi.own) { tx = gi.scorer.x; ty = gi.scorer.y; zoomT = 1.35; }
    else { tx = b.x; ty = b.y; zoomT = 1.2; }
  } else if (G.phase === 'dead' && G.restart && G.restart.type === 'penalty') { tx = G.restart.x + (G.restart.x < P.L / 2 ? -150 : 150); ty = P.MID; zoomT = 1.1; }
  c.zoom += (zoomT - c.zoom) * Math.min(1, dt * 2.5);
  const s = baseScale(); c.s = s;
  const hw = R.vw / (2 * s), hh = R.vh / (2 * s * R.TY);
  const minX = -P.margin * 0.6 + hw, maxX = P.L + P.margin * 0.6 - hw, minY = -P.margin * 0.5 + hh, maxY = P.W + P.margin * 0.5 - hh;
  tx = minX > maxX ? P.L / 2 : clamp(tx, minX, maxX); ty = minY > maxY ? P.MID : clamp(ty, minY, maxY);
  // dead zone (ignore small target wobble) + smoothing + speed cap, so the camera never snaps on possession changes
  let ex = tx - c.x, ey = ty - c.y; const dz = 28, ed = hyp(ex, ey);
  if (ed > dz) { const k = Math.min(1, dt * 3.6), mv = Math.min((ed - dz) * k, 1000 * dt); c.x += ex / ed * mv; c.y += ey / ed * mv; }
}

function sx(x) { return (x - G.cam.x) * G.cam.s + R.vw / 2; }
function sy(y, z) { return (y - G.cam.y) * G.cam.s * R.TY + R.vh / 2 - (z || 0) * G.cam.s * 0.9; }

function hash(i) { const x = Math.sin(i * 127.1) * 43758.5453; return x - Math.floor(x); }

function drawCrowd(ctx) {
  const t = G.t, ex = G.excite, s = G.cam.s;
  const zones = [[-150, -50, -40, P.L + 40], [P.W + 50, P.W + 150, -40, P.L + 40]]; // [y0,y1,x0,x1] top and bottom
  ctx.save();
  const cols = ['#e11d48', '#f8fafc', '#16a34a', '#facc15', '#38bdf8', '#a78bfa', '#fb923c'];
  const step = 11;
  const draw = (x0, x1, y0, y1, seed) => {
    const vx0 = (0 - R.vw / 2) / s + G.cam.x - 20, vx1 = (R.vw - R.vw / 2) / s + G.cam.x + 20;
    const vy0 = (0 - R.vh / 2) / (s * R.TY) + G.cam.y - 20, vy1 = (R.vh - R.vh / 2) / (s * R.TY) + G.cam.y + 20;
    ctx.fillStyle = '#1c2230'; ctx.fillRect(Math.max(x0, vx0), Math.max(y0, vy0), Math.min(x1, vx1) - Math.max(x0, vx0), Math.min(y1, vy1) - Math.max(y0, vy0));
    for (let y = Math.max(y0, Math.floor(vy0 / step) * step); y < Math.min(y1, vy1); y += step) {
      for (let x = Math.max(x0, Math.floor(vx0 / step) * step); x < Math.min(x1, vx1); x += step) {
        const h = hash(x * 0.37 + y * 1.91 + seed);
        const bob = ex > 0.25 ? Math.sin(t * (6 + h * 5) + h * 20) * ex * 3.2 : Math.sin(t * 1.5 + h * 9) * 0.4;
        ctx.fillStyle = cols[Math.floor(h * 7)];
        ctx.globalAlpha = 0.55 + h * 0.4;
        ctx.fillRect(x, y + bob, 6, 7);
      }
    }
    ctx.globalAlpha = 1;
  };
  draw(-150, P.L + 150, -150, -50, 1); draw(-150, P.L + 150, P.W + 50, P.W + 150, 2);
  draw(-150, -50, -50, P.W + 50, 3); draw(P.L + 50, P.L + 150, -50, P.W + 50, 4);
  // advertising boards
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(-50, -48, P.L + 100, 14); ctx.fillRect(-50, P.W + 34, P.L + 100, 14);
  ctx.fillRect(-48, -48, 14, P.W + 96); ctx.fillRect(P.L + 34, -48, 14, P.W + 96);
  ctx.fillStyle = '#facc15'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
  for (let x = 40; x < P.L; x += 240) { ctx.fillText('⚡ BARQ', x, -37); ctx.fillText('⚡ BARQ', x + 120, P.W + 45); }
  ctx.restore();
}

function drawPitch(ctx) {
  // stripes
  const n = 18, w = P.L / n;
  ctx.fillStyle = '#2f8f3a'; ctx.fillRect(-34, -34, P.L + 68, P.W + 68);
  for (let i = 0; i < n; i++) { ctx.fillStyle = i % 2 ? '#37a043' : '#2c8a37'; ctx.fillRect(i * w, 0, w + 0.5, P.W); }
  ctx.fillStyle = '#2c8a37'; ctx.fillRect(-34, -34, 34, P.W + 68); ctx.fillRect(P.L, -34, 34, P.W + 68);
  ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
  ctx.strokeRect(0, 0, P.L, P.W);
  ctx.beginPath(); ctx.moveTo(P.L / 2, 0); ctx.lineTo(P.L / 2, P.W); ctx.stroke();
  ctx.beginPath(); ctx.arc(P.L / 2, P.MID, P.centerR, 0, 7); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(P.L / 2, P.MID, 4, 0, 7); ctx.fill();
  for (const side of [0, 1]) {
    const dir = side === 0 ? 1 : -1, gx = side === 0 ? 0 : P.L;
    ctx.strokeRect(side === 0 ? 0 : P.L - P.boxL, P.MID - P.boxHalf, P.boxL, P.boxHalf * 2);
    ctx.strokeRect(side === 0 ? 0 : P.L - P.sixL, P.MID - P.sixHalf, P.sixL, P.sixHalf * 2);
    const spx = gx + dir * P.penSpot;
    ctx.beginPath(); ctx.arc(spx, P.MID, 4, 0, 7); ctx.fill();
    ctx.beginPath(); const a0 = Math.acos((P.boxL - P.penSpot) / P.centerR);
    ctx.arc(spx, P.MID, P.centerR, side === 0 ? -a0 : Math.PI - a0, side === 0 ? a0 : Math.PI + a0); ctx.stroke();
    // corners
  }
  for (const [cx, cy, a] of [[0, 0, 0], [P.L, 0, Math.PI / 2], [P.L, P.W, Math.PI], [0, P.W, Math.PI * 1.5]]) { ctx.beginPath(); ctx.arc(cx, cy, 18, a, a + Math.PI / 2); ctx.stroke(); }
}

function drawNet(ctx, side, behind) {
  const gx = side === 0 ? 0 : P.L, out = side === 0 ? -1 : 1, D = P.goalDepth, H = P.goalHalf;
  const n = G.net[side], wob = n.t;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
  // floor of the net (top view): grid, with a ripple from the impact point
  ctx.fillStyle = 'rgba(20,20,30,0.35)'; ctx.fillRect(Math.min(gx, gx + out * D), P.MID - H, D, H * 2);
  const gxn = 8, gyn = 12;
  for (let i = 0; i <= gxn; i++) {
    ctx.beginPath();
    for (let j = 0; j <= gyn; j++) {
      const x = gx + out * (D * i / gxn), y = P.MID - H + 2 * H * j / gyn;
      const dd = hyp(x - gx, y - n.y), rip = wob * n.p * 14 * Math.sin(dd * 0.09 - G.t * 25) * Math.exp(-dd * 0.015);
      const px = x + out * rip * (i / gxn);
      j ? ctx.lineTo(px, y) : ctx.moveTo(px, y);
    }
    ctx.stroke();
  }
  for (let j = 0; j <= gyn; j++) {
    ctx.beginPath();
    for (let i = 0; i <= gxn; i++) {
      const x = gx + out * (D * i / gxn), y = P.MID - H + 2 * H * j / gyn;
      const dd = hyp(x - gx, y - n.y), rip = wob * n.p * 14 * Math.sin(dd * 0.09 - G.t * 25) * Math.exp(-dd * 0.015);
      const px = x + out * rip * (i / gxn);
      i ? ctx.lineTo(px, y) : ctx.moveTo(px, y);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(gx, P.MID - H); ctx.lineTo(gx + out * D, P.MID - H); ctx.lineTo(gx + out * D, P.MID + H); ctx.lineTo(gx, P.MID + H); ctx.stroke();
  ctx.restore();
}

function drawPost(ctx, side) {
  const gx = sx(side === 0 ? 0 : P.L), s = G.cam.s;
  for (const py of [P.MID - P.goalHalf, P.MID + P.goalHalf]) {
    const x = gx, y = sy(py, 0), top = sy(py, P.barH);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, 3.2 * s); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, top); ctx.stroke();
  }
  ctx.beginPath(); ctx.lineWidth = Math.max(2, 3.2 * s); ctx.strokeStyle = '#fff';
  ctx.moveTo(gx, sy(P.MID - P.goalHalf, P.barH)); ctx.lineTo(gx, sy(P.MID + P.goalHalf, P.barH)); ctx.stroke();
}

function drawPlayer(ctx, p) {
  const T = G.teams[p.team], s = G.cam.s;
  let z = 0;
  if (p.celeb) z = Math.abs(Math.sin(G.t * 9 + p.idx)) * 14;
  const X = sx(p.x), Y = sy(p.y, z), u = s * 1.05;
  const kit = p.isGK ? GK_COL[p.team] : T.kit, kit2 = p.isGK ? '#1f2937' : T.kit2;
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.beginPath(); ctx.ellipse(sx(p.x), sy(p.y, 0) + 1, 9 * u, 4 * u, 0, 0, 7); ctx.fill();
  const dirx = Math.cos(p.face) >= 0 ? 1 : -1;
  { // facing indicator on the grass (the only thing that turns)
    const fx = Math.cos(p.face), fy = Math.sin(p.face) * R.TY, gx0 = sx(p.x), gy0 = sy(p.y, 0);
    const isC = T.ctrl === p && T.human != null;
    ctx.fillStyle = isC ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.28)';
    const L1 = (isC ? 17 : 13) * u, W1 = 4.5 * u, nx = -fy, ny = fx;
    ctx.beginPath(); ctx.moveTo(gx0 + fx * L1, gy0 + fy * L1); ctx.lineTo(gx0 + fx * 9 * u + nx * W1, gy0 + fy * 9 * u + ny * W1); ctx.lineTo(gx0 + fx * 9 * u - nx * W1, gy0 + fy * 9 * u - ny * W1); ctx.closePath(); ctx.fill();
  }
  const sp = hyp(p.vx, p.vy), swing = Math.sin(p.run * 6) * Math.min(1, sp / 120);
  if (p.ghosts && p.ghosts.length) { // dodge afterimages
    for (const g of p.ghosts) { ctx.globalAlpha = Math.max(0, g.t / 0.25) * 0.35; ctx.fillStyle = kit; ctx.beginPath(); ctx.ellipse(sx(g.x), sy(g.y, 0) - 11 * u, 6 * u, 11 * u, 0, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
  }
  ctx.save(); ctx.translate(X, Y);
  if (p.dodgeT > 0) { ctx.rotate((p.dodgeSide || 1) * 0.22 * Math.min(1, p.dodgeT / 0.2)); }
  // body always stays upright; tackles and dives only crouch / lean sideways a little
  let crouch = 1;
  if (p.tackleT > 0) { ctx.translate(dirx * 6 * u, 0); crouch = 0.86; }
  else if (p.diveT > 0 && p.isGK) { ctx.translate(0, 0); crouch = 0.9; }
  else ctx.translate(dirx * Math.min(2, sp / 60) * u, 0);
  if (crouch !== 1) ctx.scale(1, crouch);
  if (p.dodgeT > 0) { ctx.globalAlpha = 0.95; }
  // legs
  ctx.fillStyle = kit; ctx.fillRect(-5 * u, -9 * u, 3.6 * u, 8 * u + swing * 3 * u);
  ctx.fillRect(1.4 * u, -9 * u, 3.6 * u, 8 * u - swing * 3 * u);
  ctx.fillStyle = '#111'; ctx.fillRect(-5.5 * u, -1.5 * u + swing * 3 * u, 5 * u, 2.4 * u); ctx.fillRect(1 * u, -1.5 * u - swing * 3 * u, 5 * u, 2.4 * u);
  // shorts
  ctx.fillStyle = kit2; ctx.fillRect(-5.6 * u, -14 * u, 11.2 * u, 6 * u);
  // arms
  ctx.fillStyle = '#e8b98a';
  const armUp = (p.celeb || (p.diveT > 0 && p.isGK)) ? -7 : 0;
  ctx.fillRect(-9.2 * u, (-21 + armUp) * u + swing * 2 * u, 3 * u, 8 * u); ctx.fillRect(6.2 * u, (-21 + armUp) * u - swing * 2 * u, 3 * u, 8 * u);
  // torso
  ctx.fillStyle = kit; ctx.beginPath(); ctx.roundRect(-6.4 * u, -23 * u, 12.8 * u, 11 * u, 2.5 * u); ctx.fill();
  ctx.fillStyle = kit2; ctx.fillRect(-6.4 * u, -18.6 * u, 12.8 * u, 1.8 * u);
  if (!p.isGK && T.def.crest) { }
  // number
  ctx.fillStyle = (kit2 === '#ffffff' || kit2 === '#fff') ? '#111' : '#fff'; ctx.font = 'bold ' + Math.round(6.4 * u) + 'px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(p.num, 0, -14.4 * u);
  // head
  ctx.fillStyle = '#e8b98a'; ctx.beginPath(); ctx.arc(0, -28 * u, 4.6 * u, 0, 7); ctx.fill();
  ctx.fillStyle = '#2b1d14'; ctx.beginPath(); ctx.arc(dirx * -0.4 * u, -29.6 * u, 4.7 * u, Math.PI, 0); ctx.fill();
  ctx.restore();
}

function drawBall(ctx) {
  const b = G.ball, s = G.cam.s;
  const X = sx(b.x), gY = sy(b.y, 0), Y = sy(b.y, b.z) - 4.5 * s;
  const sh = clamp(1 - b.z / 260, 0.25, 1);
  ctx.fillStyle = 'rgba(0,0,0,' + (0.32 * sh) + ')'; ctx.beginPath(); ctx.ellipse(X + b.z * 0.12 * s, gY, 5.5 * s * (0.6 + sh * 0.5), 2.4 * s * (0.6 + sh * 0.5), 0, 0, 7); ctx.fill();
  const r = 5.6 * s;
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(X, Y, r, 0, 7); ctx.fill();
  ctx.strokeStyle = '#222'; ctx.lineWidth = Math.max(1, 0.9 * s); ctx.stroke();
  const rot = (b.x * 0.06 + b.y * 0.05);
  ctx.fillStyle = '#222';
  for (let i = 0; i < 3; i++) { const a = rot + i * 2.1; ctx.beginPath(); ctx.arc(X + Math.cos(a) * r * 0.5, Y + Math.sin(a) * r * 0.5, r * 0.26, 0, 7); ctx.fill(); }
}

function drawRef(ctx) {
  const r = G.ref, s = G.cam.s, u = s * 1.05, X = sx(r.x), Y = sy(r.y, 0);
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(X, Y + 1, 9 * u, 4 * u, 0, 0, 7); ctx.fill();
  const sw = Math.sin(G.t * 8) * Math.min(1, hyp(r.vx, r.vy) / 80);
  ctx.fillStyle = '#111'; ctx.fillRect(-5 * u + X, Y - 9 * u, 3.6 * u, 8 * u + sw * 3 * u); ctx.fillRect(X + 1.4 * u, Y - 9 * u, 3.6 * u, 8 * u - sw * 3 * u);
  ctx.fillStyle = '#111'; ctx.fillRect(X - 5.6 * u, Y - 14 * u, 11.2 * u, 6 * u);
  ctx.fillStyle = '#e8b98a'; ctx.fillRect(X - 9.2 * u, Y - 21 * u, 3 * u, 8 * u); ctx.fillRect(X + 6.2 * u, Y - 21 * u - (r.card ? 8 * u : 0), 3 * u, 8 * u);
  ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.roundRect(X - 6.4 * u, Y - 23 * u, 12.8 * u, 11 * u, 2.5 * u); ctx.fill();
  ctx.fillStyle = '#111'; ctx.fillRect(X - 6.4 * u, Y - 19 * u, 12.8 * u, 1.6 * u);
  ctx.fillStyle = '#e8b98a'; ctx.beginPath(); ctx.arc(X, Y - 28 * u, 4.6 * u, 0, 7); ctx.fill();
  ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(X, Y - 29.6 * u, 4.7 * u, Math.PI, 0); ctx.fill();
  if (r.card) { ctx.fillStyle = r.card === 'red' ? '#ef4444' : '#facc15'; ctx.fillRect(X + 6 * u, Y - 36 * u, 5 * u, 7 * u); ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(X + 6 * u, Y - 36 * u, 5 * u, 7 * u); }
}

function drawFlag(ctx) {
  const f = G.flag; if (!f) return; const s = G.cam.s;
  const x = sx(f.x), y0 = sy(f.y < P.MID ? 0 : P.W, 0);
  ctx.strokeStyle = '#ddd'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 - 34 * s); ctx.stroke();
  ctx.fillStyle = '#facc15'; ctx.fillRect(x, y0 - 34 * s, 16 * s, 10 * s);
}

function drawIndicators(ctx) {
  const s = G.cam.s;
  for (const T of G.teams) {
    if (T.human == null) continue;
    if (T.ctrl && !T.ctrl.red) {
      const p = T.ctrl, X = sx(p.x), Y = sy(p.y, 0);
      ctx.strokeStyle = T.human === 0 ? '#38bdf8' : '#f472b6'; ctx.lineWidth = Math.max(2, 2.2 * s);
      ctx.beginPath(); ctx.ellipse(X, Y, 13 * s, 6 * s, 0, 0, 7); ctx.stroke();
      const ty = sy(p.y, 0) - 47 * s;
      ctx.fillStyle = T.human === 0 ? '#38bdf8' : '#f472b6';
      ctx.beginPath(); ctx.moveTo(X - 6 * s, ty - 8 * s); ctx.lineTo(X + 6 * s, ty - 8 * s); ctx.lineTo(X, ty); ctx.closePath(); ctx.fill();
      ctx.font = 'bold ' + Math.round(10 * s + 3) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
      ctx.fillText('P' + (T.human + 1), X, ty - 11 * s);
      // power gauge over the player
      if (T.charge) {
        const maxT = T.charge.btn === 'shoot' ? 0.9 : 0.5, v = clamp(T.charge.t / maxT, 0, 1);
        const gw = 34 * s, gx = X - gw / 2, gy = ty - 24 * s;
        ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(gx - 1, gy - 1, gw + 2, 7 * s + 2);
        ctx.fillStyle = v < 0.5 ? '#4ade80' : v < 0.85 ? '#facc15' : '#ef4444'; ctx.fillRect(gx, gy, gw * v, 7 * s);
      }
    }
    if (T.passTgt && T.ctrl && G.ball.owner === T.ctrl) { // pass target marker
      const q = T.passTgt, qx = sx(q.x), qy = sy(q.y, 0);
      ctx.strokeStyle = '#fde047'; ctx.lineWidth = Math.max(2, 2.4 * s); ctx.beginPath(); ctx.ellipse(qx, qy, 14 * s, 6.5 * s, 0, 0, 7); ctx.stroke();
      if (T.passAim) { const ax = sx(T.passAim.tx), ay = sy(T.passAim.ty, 0); ctx.fillStyle = 'rgba(253,224,71,0.9)'; ctx.beginPath(); ctx.moveTo(ax, ay - 7 * s); ctx.lineTo(ax + 6 * s, ay); ctx.lineTo(ax, ay + 7 * s); ctx.lineTo(ax - 6 * s, ay); ctx.closePath(); ctx.fill(); }
    }
    if (T.next && T.next !== T.ctrl && !T.next.red) { // who control will switch to
      const p = T.next, X = sx(p.x), Y = sy(p.y, 0);
      ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.setLineDash([4, 3]); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(X, Y, 12 * s, 5.5 * s, 0, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      const ty = sy(p.y, 0) - 42 * s; ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.beginPath(); ctx.moveTo(X - 4 * s, ty - 6 * s); ctx.lineTo(X + 4 * s, ty - 6 * s); ctx.lineTo(X, ty); ctx.closePath(); ctx.fill();
    }
  }
  // card flash
  if (G.cardShow) {
    const c = G.cardShow, X = sx(c.x), Y = sy(c.y, 70), a = Math.min(1, c.t);
    ctx.globalAlpha = a; ctx.fillStyle = c.kind === 'red' ? '#ef4444' : '#facc15'; ctx.fillRect(X - 9 * s, Y - 28 * s, 18 * s, 26 * s); ctx.globalAlpha = 1;
  }
}

function drawFx(ctx) {
  for (const f of G.fx) {
    const X = sx(f.x), Y = sy(f.y, f.z), a = clamp(f.life, 0, 1);
    ctx.globalAlpha = a; ctx.fillStyle = f.col; ctx.save(); ctx.translate(X, Y); ctx.rotate(f.rot + G.t * 5); ctx.fillRect(-3, -2, 6, 4); ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawCrest(ctx, x, y, r, tm, kit) {
  const c1 = kit ? kit.c1 : tm.c1, c2 = kit ? kit.c2 : tm.c2;
  ctx.save(); ctx.translate(x, y);
  ctx.beginPath(); ctx.moveTo(-r, -r * 0.9); ctx.lineTo(r, -r * 0.9); ctx.lineTo(r, r * 0.2); ctx.quadraticCurveTo(r, r * 0.9, 0, r * 1.1); ctx.quadraticCurveTo(-r, r * 0.9, -r, r * 0.2); ctx.closePath();
  ctx.fillStyle = c1; ctx.fill(); ctx.lineWidth = Math.max(1.5, r * 0.12); ctx.strokeStyle = c2; ctx.stroke();
  ctx.fillStyle = c2; ctx.strokeStyle = c2;
  switch (tm.crest) {
    case 'star': { ctx.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.28 : r * 0.62; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr + r * 0.05); } ctx.fill(); break; }
    case 'tri': ctx.beginPath(); ctx.moveTo(0, -r * 0.6); ctx.lineTo(r * 0.6, r * 0.5); ctx.lineTo(-r * 0.6, r * 0.5); ctx.closePath(); ctx.fill(); break;
    case 'bolt': ctx.beginPath(); ctx.moveTo(r * 0.15, -r * 0.7); ctx.lineTo(-r * 0.4, r * 0.1); ctx.lineTo(0, r * 0.1); ctx.lineTo(-r * 0.15, r * 0.75); ctx.lineTo(r * 0.45, -r * 0.1); ctx.lineTo(r * 0.05, -r * 0.1); ctx.closePath(); ctx.fill(); break;
    case 'wave': ctx.lineWidth = r * 0.16; for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.moveTo(-r * 0.6, k * r * 0.35); ctx.quadraticCurveTo(-r * 0.3, k * r * 0.35 - r * 0.25, 0, k * r * 0.35); ctx.quadraticCurveTo(r * 0.3, k * r * 0.35 + r * 0.25, r * 0.6, k * r * 0.35); ctx.stroke(); } break;
    case 'sun': ctx.beginPath(); ctx.arc(0, 0, r * 0.3, 0, 7); ctx.fill(); ctx.lineWidth = r * 0.12; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(Math.cos(a) * r * 0.45, Math.sin(a) * r * 0.45); ctx.lineTo(Math.cos(a) * r * 0.68, Math.sin(a) * r * 0.68); ctx.stroke(); } break;
    default: ctx.beginPath(); ctx.moveTo(-r * 0.6, r * 0.2); ctx.quadraticCurveTo(-r * 0.2, -r * 0.9, r * 0.6, -r * 0.5); ctx.quadraticCurveTo(0, -r * 0.1, r * 0.1, r * 0.3); ctx.quadraticCurveTo(-r * 0.2, r * 0.1, -r * 0.6, r * 0.2); ctx.fill();
  }
  ctx.restore();
}

function drawHUD(ctx) {
  const W = R.vw, H = R.vh, sc = clamp(W / 900, 0.7, 1.25);
  const bw = Math.min(W - 20, 560 * sc), bh = 34 * sc, bx = (W - bw) / 2, by = 8;
  ctx.save();
  ctx.fillStyle = 'rgba(8,12,24,0.82)'; ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 10 * sc); ctx.fill();
  const T0 = G.teams[0], T1 = G.teams[1];
  drawCrest(ctx, bx + 22 * sc, by + bh / 2, 12 * sc, T0.def, { c1: T0.kit, c2: T0.kit2 });
  drawCrest(ctx, bx + bw - 22 * sc, by + bh / 2, 12 * sc, T1.def, { c1: T1.kit, c2: T1.kit2 });
  ctx.fillStyle = '#fff'; ctx.font = 'bold ' + 14 * sc + 'px Tahoma, Arial, sans-serif'; ctx.textBaseline = 'middle';
  ctx.textAlign = 'left'; ctx.fillText(T0.def.name, bx + 40 * sc, by + bh / 2 + 1);
  ctx.textAlign = 'right'; ctx.fillText(T1.def.name, bx + bw - 40 * sc, by + bh / 2 + 1);
  ctx.textAlign = 'center'; ctx.font = 'bold ' + 20 * sc + 'px Tahoma, Arial, sans-serif';
  ctx.fillText(G.score[0] + ' - ' + G.score[1], W / 2, by + bh / 2 + 1);
  // clock
  const mn = gameMinute(), sec = Math.floor((G.clock / G.halfLen * 45 * 60) % 60);
  ctx.font = 'bold ' + 12 * sc + 'px Tahoma, Arial, sans-serif'; ctx.fillStyle = '#facc15';
  const tx = (G.phase === 'halftime') ? 'استراحة' : String(mn).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
  ctx.fillStyle = 'rgba(8,12,24,0.82)'; ctx.beginPath(); ctx.roundRect(W / 2 - 52 * sc, by + bh + 3, 104 * sc, 18 * sc, 6 * sc); ctx.fill();
  ctx.fillStyle = '#facc15'; ctx.fillText(tx + '  |  ' + (G.half === 1 ? 'الشوط ١' : 'الشوط ٢'), W / 2, by + bh + 3 + 10 * sc);
  // stamina bars for human controlled players
  let k = 0;
  for (const T of G.teams) {
    if (T.human == null || !T.ctrl) continue;
    const bwid = 110 * sc, x = T.i === 0 ? 10 : W - 10 - bwid, y = 58;
    ctx.fillStyle = 'rgba(8,12,24,0.8)'; ctx.beginPath(); ctx.roundRect(x - 4, y - 2, bwid + 8, 40 * sc, 8); ctx.fill();
    ctx.fillStyle = '#cbd5e1'; ctx.font = 'bold ' + 11 * sc + 'px Tahoma, Arial'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('P' + (T.human + 1) + ' #' + T.ctrl.num + ' ' + T.ctrl.name, x, y + 1);
    const st = T.ctrl.stamina / 100;
    ctx.fillStyle = '#1e293b'; ctx.fillRect(x, y + 17 * sc, bwid, 9 * sc);
    ctx.fillStyle = st > 0.5 ? '#22c55e' : st > 0.25 ? '#facc15' : '#ef4444'; ctx.fillRect(x, y + 17 * sc, bwid * st, 9 * sc);
    ctx.fillStyle = '#94a3b8'; ctx.font = '9px sans-serif'; ctx.fillText('اللياقة', x, y + 28 * sc);
    // charge gauge bottom
    if (T.charge) {
      const maxT = T.charge.btn === 'shoot' ? 0.9 : 0.5, v = clamp(T.charge.t / maxT, 0, 1), gw = 160 * sc, gx = W / 2 - gw / 2 + (T.i === 0 ? -100 : 100), gy = H - 30 * sc - (R.touch ? 0 : 0);
      if (!R.touch) { ctx.fillStyle = 'rgba(8,12,24,0.8)'; ctx.fillRect(gx - 2, gy - 2, gw + 4, 14 * sc + 4); ctx.fillStyle = v < 0.5 ? '#4ade80' : v < 0.85 ? '#facc15' : '#ef4444'; ctx.fillRect(gx, gy, gw * v, 14 * sc); ctx.fillStyle = '#fff'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(T.charge.btn === 'shoot' ? 'قوة التسديد' : 'قوة التمرير', gx + gw / 2, gy + 7 * sc); }
    }
  }
  ctx.restore();
  // banner
  const bn = G.banner;
  if (bn && bn.text) {
    const a = clamp(bn.t * 3, 0, 1), big = bn.kind === 'goal';
    const y = big ? H * 0.28 : H * 0.2, w = Math.min(W - 30, big ? 620 * sc : 420 * sc), h = big ? 110 * sc : 52 * sc;
    ctx.save(); ctx.globalAlpha = a;
    const col = big ? (bn.col || '#facc15') : bn.kind === 'red' ? '#dc2626' : bn.kind === 'yellow' ? '#ca8a04' : bn.kind === 'warn' ? '#ea580c' : '#0f172a';
    ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(W / 2 - w / 2, y - h / 2, w, h, 14 * sc); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(W / 2 - w / 2, y + h / 2 - 8 * sc, w, 8 * sc);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    ctx.font = 'bold ' + (big ? 54 : 22) * sc + 'px Tahoma, Arial'; ctx.fillText(bn.text, W / 2, y - (bn.sub ? (big ? 14 : 8) : 0) * sc);
    if (bn.sub) { ctx.font = 'bold ' + (big ? 22 : 14) * sc + 'px Tahoma, Arial'; ctx.fillText(bn.sub, W / 2, y + (big ? 34 : 14) * sc); }
    ctx.restore();
  }
  // hint for a human taker waiting at a restart
  if (G.restart && (G.phase === 'dead' || G.phase === 'kickoff')) {
    const rs = G.restart, Tt = G.teams[rs.team];
    if (Tt.human != null && Tt.ctrl === rs.taker && !(G.banner && G.banner.t > 0.3)) {
      const names = { kickoff: 'ضربة البداية', throwin: 'رمية تماس', corner: 'ركنية', goalkick: 'ركلة مرمى', freekick: 'ركلة حرة', penalty: 'ركلة جزاء' };
      const msg = (names[rs.type] || '') + (rs.type === 'penalty' ? ': وجّه يمين/يسار واضغط تسديد' : ': وجّه واضغط تمرير أو تسديد');
      ctx.save(); ctx.font = 'bold ' + 15 * sc + 'px Tahoma, Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(msg).width + 28; ctx.fillStyle = 'rgba(8,12,24,0.8)'; ctx.beginPath(); ctx.roundRect(W / 2 - tw / 2, H * 0.74, tw, 30 * sc, 10); ctx.fill();
      ctx.fillStyle = '#facc15'; ctx.fillText(msg, W / 2, H * 0.74 + 15 * sc); ctx.restore();
    }
  }
  ctx.textBaseline = 'alphabetic';
}

function render() {
  const ctx = R.ctx; if (!G.ball) return;
  const dpr = R.dpr, c = G.cam, s = c.s;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0b1020'; ctx.fillRect(0, 0, R.vw, R.vh);
  let shx = 0, shy = 0; if (G.shake > 0) { shx = (Math.random() - 0.5) * G.shake * 14; shy = (Math.random() - 0.5) * G.shake * 14; }
  ctx.save(); ctx.translate(shx, shy);
  // world transform for flat things
  ctx.save();
  ctx.setTransform(dpr * s, 0, 0, dpr * s * R.TY, dpr * (R.vw / 2 - c.x * s + shx), dpr * (R.vh / 2 - c.y * s * R.TY + shy));
  drawCrowd(ctx); drawPitch(ctx); drawNet(ctx, 0); drawNet(ctx, 1);
  // ground rings and markers
  if (G.restart && (G.phase === 'dead') && G.restart.type !== 'kickoff') {
    ctx.strokeStyle = 'rgba(250,204,21,0.9)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(G.restart.x, G.restart.y, 14 + Math.sin(G.t * 6) * 2, 0, 7); ctx.stroke();
  }
  ctx.restore();
  ctx.setTransform(dpr, 0, 0, dpr, shx * dpr, shy * dpr);
  // y-sorted sprites
  const items = [];
  for (const p of G.players) if (!p.red) items.push([p.y, 0, p]);
  items.push([G.ref.y, 1, G.ref]);
  items.push([G.ball.y + (G.ball.z > 0 ? 0 : 0), 2, G.ball]);
  items.sort((a, b) => a[0] - b[0]);
  drawPost(ctx, 0);
  for (const [, k, o] of items) { if (k === 0) drawPlayer(ctx, o); else if (k === 1) drawRef(ctx); else drawBall(ctx); }
  drawPost(ctx, 1);
  drawFlag(ctx); drawIndicators(ctx); drawFx(ctx);
  ctx.restore();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (G.phase === 'halftime') { ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(0, 0, R.vw, R.vh); }
  drawHUD(ctx);
}
