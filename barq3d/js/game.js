/* BARQ FC - core engine: match state, ball physics, rules (referee, set pieces, fouls, offside) */

// ---- BARQ 3D pace tuning (3D build only) ----------------------------------
// The 2D build keeps its own feel. These two numbers make the ball heavier and
// the pitch play bigger, so a half reads as a half instead of a sprint.
// RE-APPLY THIS BLOCK after syncing game.js from barq/js/game.js.
var PACE_BALL = 0.80;   // every kicked ball, straight and lofted
var PACE_RUN = 0.92;    // player top speed and acceleration
var PACE_SHOT_SIGMA = 8.0;  // shot spread multiplier (higher = shots miss more)
var PACE_GK_REACH = 2.60;   // keeper save radius multiplier
var PACE_GK_CATCH = 0.96;   // chance a reachable shot is held rather than parried
var PACE_SHOT_DIST_ERR = 1.20; // extra placement error per 500 units of shooting distance
// ---------------------------------------------------------------------------
'use strict';
const P = PITCH;
const GRAV = 520;
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const hyp = Math.hypot;
function gauss() { return (Math.random() + Math.random() + Math.random() - 1.5) / 0.75; }

const G = {
  phase: 'menu', paused: false, cfg: null, players: [], ball: null, ref: null,
  score: [0, 0], stats: null, half: 1, clock: 0, halfLen: 120, teams: [], t: 0, ts: 1,
  restart: null, offside: null, banner: null, fx: [], excite: 0, shake: 0,
  net: [{ t: 0, y: 0, z: 0 }, { t: 0, y: 0, z: 0 }], phaseT: 0, goalInfo: null, events: [],
  inputs: [null, null], cam: { x: 900, y: 550, s: 1, zoom: 1 }, flag: null, cardShow: null, lastScorer: null
};

const ownGoalX = t => G.teams[t].dir > 0 ? 0 : P.L;
const oppGoalX = t => G.teams[t].dir > 0 ? P.L : 0;
const active = p => !p.red;

function mkPlayer(team, idx, form, tdef) {
  const isGK = idx === 0;
  const f = isGK ? ['GK', ...FORMATIONS[form].gk] : FORMATIONS[form].p[idx - 1];
  const role = f[0];
  const grp = isGK ? 'gk' : /B$|CB/.test(role) ? 'def' : /ST|W/.test(role) ? 'atk' : 'mid';
  const base = grp === 'atk' ? tdef.atk : grp === 'def' ? tdef.def : grp === 'gk' ? tdef.def : tdef.mid;
  const jit = () => rnd(-4, 4);
  return {
    team, idx, role, grp, isGK, num: isGK ? 1 : SHIRT[idx] || idx + 1, name: NAMES[(idx * 3 + team * 5 + 2) % NAMES.length],
    hu: f[1] * PACE_RUN, hv: f[2] * PACE_RUN, x: 0, y: 0, vx: 0, vy: 0, face: 0,
    stamina: 100, spd: clamp(tdef.spd + jit() + (grp === 'atk' ? 3 : 0), 55, 98), shot: clamp(base + jit() + (grp === 'atk' ? 6 : -4), 50, 98),
    pass: clamp(tdef.mid + jit() + (grp === 'mid' ? 4 : 0), 50, 98), defn: clamp(tdef.def + jit() + (grp === 'def' ? 5 : 0), 50, 98),
    cool: 0, tackleT: 0, dodgeT: 0, stunT: 0, frozen: false, yellow: 0, red: false, dashing: false, pressT: 0, anim: 0,
    celeb: 0, decide: 0, plan: null, diveT: 0, diveX: 0, diveY: 0, runT: 0, runX: 0, runY: 0, lastTackle: 0
  };
}

function initMatch(cfg) {
  G.cfg = cfg; G.score = [0, 0]; G.half = 1; G.clock = 0; G.t = 0; G.ts = 1; G.paused = false;
  G.halfLen = cfg.minutes * 30; // real seconds per half
  G.fx = []; G.banner = null; G.restart = null; G.offside = null; G.excite = 0; G.flag = null; G.cardShow = null;
  G.stats = [0, 1].map(() => ({ poss: 0, shots: 0, on: 0, passes: 0, corners: 0, fouls: 0, yellow: 0, red: 0, offsides: 0 }));
  G.teams = [0, 1].map(i => {
    const tdef = TEAMS[cfg.teams[i]];
    // clash: if both kits are too similar, the second team uses its away kit
    return { i, def: tdef, form: cfg.forms[i], dir: i === 0 ? 1 : -1, human: cfg.humans[i], ctrl: null, kit: tdef.c1, kit2: tdef.c2 };
  });
  const colDist = (a, b) => { const A = parseInt(a.slice(1), 16), B = parseInt(b.slice(1), 16); return hyp(((A >> 16) & 255) - ((B >> 16) & 255), ((A >> 8) & 255) - ((B >> 8) & 255), (A & 255) - (B & 255)); };
  if (colDist(G.teams[0].kit, G.teams[1].kit) < 110) { G.teams[1].kit = G.teams[1].def.alt; G.teams[1].kit2 = G.teams[1].def.c1; }
  G.players = [];
  for (let t = 0; t < 2; t++) for (let i = 0; i < 11; i++) G.players.push(mkPlayer(t, i, G.teams[t].form, G.teams[t].def));
  G.ball = { x: P.L / 2, y: P.MID, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, owner: null, last: null, target: null, shotBy: null };
  G.ref = { x: P.L / 2 + 120, y: P.MID + 200, vx: 0, vy: 0, face: 0, card: null, cardT: 0, whistle: 0 };
  G.diff = DIFFS[cfg.diff] || DIFFS.medium;
  startKickoff(0, true);
}

function teamPlayers(t) { return G.players.filter(p => p.team === t && !p.red); }

function placeFormation(kickTeam) {
  for (const p of G.players) {
    if (p.red) continue;
    const d = G.teams[p.team].dir;
    const u = Math.min(p.isGK ? p.hu : p.hu * 0.82, 0.47);
    p.x = ownGoalX(p.team) + d * u * P.L;
    p.y = p.hv * P.W; p.vx = p.vy = 0; p.face = d > 0 ? 0 : Math.PI; p.frozen = false; p.celeb = 0; p.diveT = 0; p.cool = 0; p.stunT = 0; p.tackleT = 0;
  }
}

function startKickoff(team, first) {
  placeFormation(team);
  const b = G.ball; b.x = P.L / 2; b.y = P.MID; b.z = b.vx = b.vy = b.vz = 0; b.spin = 0; b.owner = null; b.target = null; b.shotBy = null;
  const tp = teamPlayers(team).filter(p => !p.isGK);
  // taker: the striker closest to the centre
  tp.sort((a, b2) => (b2.hu - a.hu));
  const taker = tp[0];
  const d = G.teams[team].dir;
  taker.x = P.L / 2 - d * 12; taker.y = P.MID;
  const buddy = tp[1]; if (buddy) { buddy.x = P.L / 2 - d * 60; buddy.y = P.MID + 70; }
  b.owner = taker; b.last = taker; taker.frozen = true;
  G.phase = 'kickoff'; G.phaseT = 0; G.restart = { type: 'kickoff', team, taker, t: 0, x: b.x, y: b.y };
  G.offside = null; G.ts = 1;
  assignCtrl(team, taker);
  if (G.teams[1 - team].human != null && !G.teams[1 - team].ctrl) assignCtrl(1 - team, nearestTo(1 - team, b.x, b.y));
  if (first) { G.banner = { text: 'صافرة البداية', sub: TEAMS[G.cfg.teams[0]].name + ' ضد ' + TEAMS[G.cfg.teams[1]].name, t: 2.2, kind: 'info' }; }
}

function nearestTo(t, x, y, noGK) {
  let best = null, bd = 1e9;
  for (const p of G.players) if (p.team === t && !p.red && !(noGK && p.isGK)) { const d = hyp(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } }
  return best;
}

function assignCtrl(t, p) {
  const T = G.teams[t]; if (T.human == null || !p) return;
  if (T.ctrl && T.ctrl !== p) T.ctrl.pressT = 0;
  T.ctrl = p; T.ctrlAt = G.t;
}

function say(text, sub, kind, t) { G.banner = { text, sub: sub || '', t: t || 1.8, kind: kind || 'info' }; }
function boost(x) { G.excite = Math.min(1, Math.max(G.excite, x)); }
function spawnFx(type, x, y, n, col) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.283, s = rnd(40, 320);
    G.fx.push({ type, x, y, z: type === 'conf' ? rnd(20, 60) : 0, vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.6, vz: rnd(120, 380), life: rnd(0.8, 2.2), col: col || ['#fde047', '#fff', '#ef4444', '#38bdf8'][i % 4], rot: Math.random() * 6 });
  }
}

/* ---------- Ball actions ---------- */
function lastTouchTeam() { return G.ball.last ? G.ball.last.team : -1; }

function takeBall(p) {
  const b = G.ball;
  // offside check on first touch by flagged attacker
  if (G.offside && G.offside.set.includes(p) && p.team === G.offside.team && G.phase === 'play') {
    callOffside(p); return;
  }
  G.offside = null;
  const prevTeam = b.last ? b.last.team : -1;
  b.owner = p; b.last = p; b.target = null; b.shotBy = null; b.spin = 0; b.vz = 0; b.z = 0;
  if (!p.isGK && p.team === prevTeam && G.teams[p.team].human != null) { /* receiving: switch to receiver */
    const T = G.teams[p.team]; if (T.ctrl !== p) assignCtrl(p.team, p);
  } else if (G.teams[p.team].human != null && G.teams[p.team].ctrl !== p) {
    assignCtrl(p.team, p);
  }
}

// Choose pass target. dir is a unit vector (input or facing)
function pickTarget(p, dx, dy, kind) {
  const T = G.teams[p.team], d = T.dir;
  let best = null, bs = -1e9;
  for (const q of G.players) {
    if (q.team !== p.team || q === p || q.red) continue;
    let vx = q.x - p.x, vy = q.y - p.y; const dist = hyp(vx, vy); if (dist < 30) continue;
    if (kind === 'through') { vx += q.vx * 0.6 + d * 90; }
    const dd = hyp(vx, vy);
    const cos = (vx * dx + vy * dy) / dd;
    if (cos < (kind === 'through' ? 0.45 : 0.5)) continue;
    let open = 300;
    for (const o of G.players) if (o.team !== p.team && !o.red) open = Math.min(open, hyp(o.x - q.x, o.y - q.y));
    let s = cos * 4 - dist / 1800 + Math.min(open, 160) / 160 * 0.6;
    if (kind === 'through') { const prog = (q.x - p.x) * d; s += prog / 500; if (prog < 0) s -= 2; }
    if (kind === 'lob') s += dist / 1200;
    if (q.isGK) s -= 0.8;
    if (s > bs) { bs = s; best = q; }
  }
  return best;
}

function dirToward(ax, ay, bx, by) { const dd = hyp(bx - ax, by - ay) || 1; return [(bx - ax) / dd, (by - ay) / dd]; }

function pressureOn(p) {
  let m = 1e9;
  for (const o of G.players) if (o.team !== p.team && !o.red) m = Math.min(m, hyp(o.x - p.x, o.y - p.y));
  return clamp(1 - m / 110, 0, 1);
}


// Where to play a ball so that it arrives at the receiver's feet (or in front of him for a through ball).
// Ground ball model: speed decays as exp(-0.85 t), so distance(t) = v0/0.85 * (1 - exp(-0.85 t)).
function passPlan(p, tgt, kind, charge) {
  const d = G.teams[p.team].dir, k = 0.85, boost = 1 + 0.5 * (charge || 0);
  const vx = tgt.vx, vy = tgt.vy, sp = hyp(vx, vy);
  let t = 0.5, tx = tgt.x, ty = tgt.y;
  for (let i = 0; i < 5; i++) {
    let ax = tgt.x + vx * t, ay = tgt.y + vy * t;
    if (kind === 'through') {
      let ux = d, uy = 0; if (sp > 45) { ux = vx / sp; uy = vy / sp; }
      const extra = sp > 45 ? 55 : 120; ax += ux * extra; ay += uy * extra;
    }
    ax = clamp(ax, 15, P.L - 15); ay = clamp(ay, 15, P.W - 15);
    const D = hyp(ax - p.x, ay - p.y);
    t = (D / (kind === 'through' ? 640 : 720) + 0.14) / boost;
    tx = ax; ty = ay;
  }
  const D = hyp(tx - p.x, ty - p.y), decay = 1 - Math.exp(-k * t);
  let v0 = D * k / decay + 13 * t;
  return { tx, ty, D, t, v0: Math.min(v0, 1150) };
}


// Predict where a curled shot crosses x = gx using the same ball physics (cheap fixed-step copy).
function curlEndY(x0, y0, ang, sp, vz0, spin, gx) {
  let x = x0, y = y0, z = 0, vx = Math.cos(ang) * sp, vy = Math.sin(ang) * sp, vz = vz0, s = spin; const h = 1 / 90;
  for (let i = 0; i < 400; i++) {
    if (z > 0 || vz > 0) { vz -= GRAV * h; z += vz * h; const f = Math.exp(-0.12 * h); vx *= f; vy *= f; if (z <= 0) { z = 0; if (Math.abs(vz) > 70) { vz = -vz * 0.56; vx *= 0.86; vy *= 0.86; } else vz = 0; } }
    else { const v = Math.hypot(vx, vy); if (v > 0) { const ns = Math.max(0, v * Math.exp(-0.85 * h) - 26 * h), k = ns / v; vx *= k; vy *= k; } }
    if (s) { vx += -vy * s * 0.9 * h; vy += vx * s * 0.9 * h; s *= Math.exp(-0.7 * h); }
    x += vx * h; y += vy * h;
    if ((gx > x0 && x >= gx) || (gx < x0 && x <= gx)) return y;
  }
  return y;
}

// type: pass | through | lob | shoot ; (ix,iy) intended direction (unit or 0), charge 0..1, curl -1..1 (0 none)
function kickBall(p, type, ix, iy, charge, curl) {
  const b = G.ball, T = G.teams[p.team], d = T.dir;
  if (b.owner !== p) return;
  const human = T.human != null && T.ctrl === p;
  const ai = G.diff;
  const wasRestart = G.restart ? G.restart.type : null;
  if (wasRestart === 'throwin' && (type === 'shoot')) type = 'pass';
  let dx = ix, dy = iy;
  if (!dx && !dy) { dx = Math.cos(p.face); dy = Math.sin(p.face); }
  const fatigue = p.stamina < 30 ? (30 - p.stamina) / 30 : 0;
  const press = pressureOn(p);
  let vx, vy, vz = 0, spin = 0, pw = 0.5, curlDelta = 0, curlTy = null;
  b.x = p.x + dx * 12; b.y = p.y + dy * 12; b.z = 0;
  if (type === 'shoot') {
    const gx = oppGoalX(p.team);
    const toGoal = dirToward(p.x, p.y, gx, P.MID);
    const cosG = toGoal[0] * dx + toGoal[1] * dy;
    const distG = hyp(gx - p.x, P.MID - p.y);
    let tx, ty;
    const isPen = wasRestart === 'penalty';
    if (cosG > 0.45 && (distG < 950 || isPen)) {
      tx = gx;
      const side = clamp(Math.abs(dy) > 0.2 ? dy : 0, -1, 1);
      ty = P.MID + (human || isPen ? side * (P.goalHalf - 10) * (0.9 + 0.1 * charge) : side * P.goalHalf * 0.8);
      if (!human && !isPen) ty = P.MID + (Math.random() < 0.5 ? -1 : 1) * rnd(0.3, 0.85) * P.goalHalf;
      if (curl) { // finesse: aim wide of the post and let the spin bend it back in
        if (Math.abs(ty - P.MID) < 8) ty = P.MID + (p.y < P.MID ? 1 : -1) * (P.goalHalf - 14);
        let sd = Math.sign(ty - P.MID) || (p.y < P.MID ? 1 : -1);
        const dgT = hyp(tx - p.x, ty - p.y), Tf = dgT / 620 * 1.15;
        const cdir = -sd * G.teams[p.team].dir; // spin sign that bends the ball back toward the middle
        spin = 0.55 * cdir; curlTy = ty;
      }
      const dd = dirToward(p.x, p.y, tx, ty); dx = dd[0]; dy = dd[1];
    }
    pw = clamp(charge, 0.12, 1);
    // 3D-ONLY (re-apply after any sync from barq/): a long-range shot is far less
    // precisely placed than a close one. Before this, placement error was the same
    // at 6 m and at 30 m, which is why shots from the edge of the box scored like tap-ins.
    const distErr = 1 + Math.max(0, distG - 230) / 500 * PACE_SHOT_DIST_ERR;
    const sigma = (0.04 + 0.085 * pw * pw) * (1.4 - p.shot / 100) * (human ? 1 : ai.aim) * (1 + fatigue * 0.8) * (1 + press * 0.5) * PACE_SHOT_SIGMA * distErr;
    const sp = (480 + 640 * pw) * (curlTy != null ? 0.93 : 1) * (0.9 + p.shot / 100 * 0.2);
    const vzPre = 40 + pw * 130;
    if (curlTy != null) { // find the launch angle whose curve ends on the target
      const base = Math.atan2(dy, dx); let lo = -0.7, hi = 0.7;
      const f = d0 => curlEndY(p.x, p.y, base + d0, sp, vzPre, spin, gx) - curlTy;
      const sgn = f(lo) < f(hi) ? 1 : -1;
      for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if ((f(m) > 0) === (sgn > 0)) hi = m; else lo = m; }
      curlDelta = -(lo + hi) / 2;
    }
    const ang = Math.atan2(dy, dx) - curlDelta + gauss() * sigma * (isPen ? 0.6 : 1);
    vx = Math.cos(ang) * sp; vy = Math.sin(ang) * sp;
    vz = 40 + pw * 130 + gauss() * 30 * (0.4 + pw);
    if (cosG < 0.45) vz *= 0.6;
    b.spin = spin;
    G.stats[p.team].shots++;
    const tt = (gx - p.x) / (vx || 1e-6);
    if (tt > 0) { const yy = p.y + vy * tt; if (Math.abs(yy - P.MID) < P.goalHalf + 4) G.stats[p.team].on++; }
    b.shotBy = p.team; b.aim = null;
    SFX.kick(pw); if (pw > 0.6 && distG < 800) boost(0.35);
    if (isPen) penaltyGK(p, vy / (Math.abs(vx) || 1) * Math.abs(gx - p.x), human);
  } else {
    let tgt = pickTarget(p, dx, dy, type);
    if (type === 'pass' || type === 'through') {
      let dist, planV = 0;
      if (tgt) {
        const pl = passPlan(p, tgt, type, charge);
        dist = pl.D; planV = pl.v0; b.aim = { x: pl.tx, y: pl.ty, t: pl.t, kind: type };
        const dd = dirToward(p.x, p.y, pl.tx, pl.ty); dx = dd[0]; dy = dd[1];
      } else { dist = 320 + 260 * charge; b.aim = null; }
      const q = (p.pass / 100) * (human ? 1 : ai.pass);
      const ang = Math.atan2(dy, dx) + gauss() * 0.035 * (1.25 - q) * (1 + press * 0.8 + fatigue * 0.8);
      const sp = planV ? planV * (0.97 + q * 0.05) : (dist * 0.95 + 90) * (1 + 0.35 * charge) * (0.9 + q * 0.14);
      vx = Math.cos(ang) * Math.min(sp, 1200); vy = Math.sin(ang) * Math.min(sp, 1200);
      b.target = tgt || null;
      G.stats[p.team].passes++; pw = 0.35 + charge * 0.4; SFX.kick(pw);
      if (type === 'through' && tgt) markOffside(p, tgt);
      if (type === 'pass' && tgt) markOffside(p, tgt);
    } else { // lob / cross
      let tx, ty;
      if (tgt) {
        tx = tgt.x; ty = tgt.y;
        for (let i = 0; i < 3; i++) { const dd0 = hyp(tx - p.x, ty - p.y); const vz0 = clamp(240 + dd0 * 0.17 + charge * 60, 260, 540); const T0 = 2 * vz0 / GRAV; tx = clamp(tgt.x + tgt.vx * T0 * 0.9, 15, P.L - 15); ty = clamp(tgt.y + tgt.vy * T0 * 0.9, 15, P.W - 15); }
        b.aim = { x: tx, y: ty, t: 1, kind: 'lob' };
      } else { tx = p.x + dx * (420 + 420 * charge); ty = p.y + dy * (420 + 420 * charge); b.aim = null; }
      // in the final third with no clear input, cross into the box
      const dd = dirToward(p.x, p.y, tx, ty); dx = dd[0]; dy = dd[1];
      const dist = hyp(tx - p.x, ty - p.y);
      vz = clamp(240 + dist * 0.17 + charge * 60, 260, 540);
      const T2 = 2 * vz / GRAV; const sp = dist / T2 * 1.05;
      const ang = Math.atan2(dy, dx) + gauss() * 0.04 * (1.3 - p.pass / 100) * (human ? 1 : ai.aim);
      vx = Math.cos(ang) * sp; vy = Math.sin(ang) * sp; b.target = tgt;
      G.stats[p.team].passes++; SFX.kick(0.5);
      if (tgt) markOffside(p, tgt);
    }
  }
  b.vx = vx * PACE_BALL; b.vy = vy * PACE_BALL; b.vz = vz * PACE_BALL; b.owner = null; b.last = p; p.cool = 0.32; p.frozen = false; p.anim = 0.25;
  if (G.phase !== 'play') { G.phase = 'play'; G.restart = null; }
  if (wasRestart) G.restart = null;
  if (wasRestart === 'throwin' || wasRestart === 'corner' || wasRestart === 'goalkick' || wasRestart === 'kickoff') G.offside = null;
}

/* ---------- Offside (simplified) ---------- */
function markOffside(passer, target) {
  if (G.restart && (G.restart.type === 'throwin' || G.restart.type === 'corner' || G.restart.type === 'goalkick')) { G.offside = null; return; }
  const T = G.teams[passer.team], d = T.dir, b = G.ball;
  // second-last defender line
  const xs = G.players.filter(o => o.team !== passer.team && !o.red).map(o => o.x * d).sort((a, b2) => b2 - a);
  const line = Math.max(xs[1] !== undefined ? xs[1] : xs[0], P.L / 2 * (d > 0 ? 1 : -1) * 0 + (d > 0 ? P.L / 2 : -P.L / 2 * 0));
  const set = [];
  for (const q of G.players) {
    if (q.team !== passer.team || q === passer || q.red) continue;
    const qx = q.x * d, bx = passer.x * d;
    const half = d > 0 ? q.x > P.L / 2 : q.x < P.L / 2;
    if (half && qx > xs[1] + 4 && qx > bx + 4) set.push(q);
  }
  G.offside = set.length ? { team: passer.team, set, passer } : null;
}

function callOffside(p) {
  G.stats[p.team].offsides++;
  G.flag = { x: p.x, y: p.y, t: 2.5 };
  SFX.whistle(); say('تسلل!', '#' + p.num + ' ' + p.name, 'warn', 2);
  const other = 1 - p.team;
  G.offside = null;
  setRestart('freekick', other, clamp(p.x, 30, P.L - 30), clamp(p.y, 20, P.W - 20));
}

/* ---------- Tackle / fouls ---------- */
function doTackle(p) {
  if (p.tackleT > 0 || p.stunT > 0) return;
  p.tackleT = 0.4; p.lastTackle = G.t;
  const d = G.teams[p.team].dir;
  // lunge forward
  const sp = 250; p.vx += Math.cos(p.face) * sp; p.vy += Math.sin(p.face) * sp;
  p.stamina = Math.max(0, p.stamina - 6);
}

function resolveTackle(p) {
  const b = G.ball;
  // called each frame while tackleT>0 and early window
  const c = b.owner;
  if (c && c.team !== p.team && p.tackleT > 0.05) {
    const dist = hyp(c.x - p.x, c.y - p.y);
    if (dist < 29) {
      p.tackleT = 0; // contact consumed
      if (c.dodgeT > 0.05) { return; } // evaded
      // geometry: is tackler coming from behind?
      const behind = Math.cos(p.face) * Math.cos(c.face) + Math.sin(p.face) * Math.sin(c.face);
      const speed = hyp(p.vx, p.vy);
      let win = 0.45 + (p.defn - 70) / 150 + (c.dashing ? -0.1 : 0.0) - (c.stamina < 25 ? -0.15 : 0);
      if (G.teams[p.team].ctrl !== p) win = win * 0.6 + 0.2 * G.diff.tackle;
      let foulP = 0.2 + (behind > 0.4 ? 0.5 : 0) + (speed > 230 ? 0.1 : 0);
      if (G.teams[p.team].ctrl !== p) foulP *= (1.25 - G.diff.tackle * 0.5);
      const r = Math.random();
      if (r < win && !(Math.random() < foulP * 0.5 && behind > 0.4)) {
        // clean win
        c.stunT = 0.35; SFX.tackle();
        b.owner = null; b.last = p; b.vx = Math.cos(p.face) * 180 + rnd(-60, 60); b.vy = Math.sin(p.face) * 180 + rnd(-60, 60);
        p.cool = 0; c.cool = 0.4; takeBall(p);
        say('افتكاك!', '', 'info', 0.7);
      } else if (Math.random() < foulP) {
        foul(p, c, behind, speed);
      } else { SFX.tackle(); c.stunT = 0.15; p.stunT = 0.5; }
    }
  } else if (!c && p.tackleT > 0.05 && hyp(b.x - p.x, b.y - p.y) < 22 && b.z < 25 && p.cool <= 0) {
    p.tackleT = 0; takeBall(p);
  }
}

function inBox(team, x, y) { // is point inside the penalty box DEFENDED by `team`
  const gx = ownGoalX(team);
  return Math.abs(x - gx) < P.boxL && Math.abs(y - P.MID) < P.boxHalf;
}

function foul(p, victim, behind, speed) {
  G.stats[p.team].fouls++;
  SFX.tackle(); SFX.whistle();
  victim.stunT = 0.9;
  const ref = G.ref;
  // card decision
  let card = null;
  const sev = (behind > 0.4 ? 0.35 : 0.1) + (speed > 230 ? 0.15 : 0) + (inBox(p.team, victim.x, victim.y) ? 0.05 : 0);
  const r = Math.random();
  if (r < sev * 0.12) card = 'red'; else if (r < sev) card = 'yellow';
  if (card === 'yellow') { p.yellow++; if (p.yellow >= 2) card = 'red2'; }
  let txt = 'خطأ على #' + victim.num;
  if (card) {
    const isRed = card !== 'yellow';
    ref.card = isRed ? 'red' : 'yellow'; ref.cardT = 2.6; SFX.card();
    G.cardShow = { x: p.x, y: p.y, kind: ref.card, t: 2.6 };
    if (isRed) { p.red = true; G.stats[p.team].red++; txt = 'بطاقة حمراء! #' + p.num + ' ' + p.name + (card === 'red2' ? ' (إنذار ثان)' : ''); if (G.ball.owner === p) G.ball.owner = null; }
    else { G.stats[p.team].yellow++; txt = 'بطاقة صفراء #' + p.num + ' ' + p.name; }
    if (isRed && G.teams[p.team].ctrl === p) G.teams[p.team].ctrl = null;
  }
  say(txt, card ? '' : 'ركلة حرة', card ? (ref.card === 'red' ? 'red' : 'yellow') : 'warn', 2.2);
  G.offside = null;
  const px = victim.x, py = victim.y;
  if (inBox(p.team, px, py)) { setRestart('penalty', 1 - p.team, oppGoalX(1 - p.team) - G.teams[1 - p.team].dir * P.penSpot, P.MID); say('ركلة جزاء!', txt, 'warn', 2.4); }
  else setRestart('freekick', 1 - p.team, clamp(px, 20, P.L - 20), clamp(py, 20, P.W - 20));
}

/* ---------- Restarts ---------- */
function setRestart(type, team, x, y) {
  const b = G.ball;
  b.x = x; b.y = y; b.z = b.vx = b.vy = b.vz = 0; b.spin = 0; b.owner = null; b.target = null; b.shotBy = null;
  for (const p of G.players) { p.frozen = false; p.tackleT = 0; }
  let taker;
  const d = G.teams[team].dir;
  if (type === 'goalkick') taker = G.players.find(p => p.team === team && p.isGK && !p.red);
  else if (type === 'penalty') {
    const cand = teamPlayers(team).filter(p => !p.isGK).sort((a, c) => c.shot - a.shot); taker = cand[0];
  } else taker = nearestTo(team, x, y, true);
  if (!taker) taker = nearestTo(team, x, y);
  // stand behind the ball
  let ox = -d * 14, oy = 0;
  if (type === 'throwin') { oy = y < P.MID ? -12 : 12; ox = 0; }
  if (type === 'corner') { ox = (x < P.L / 2 ? -1 : 1) * 10; oy = y < P.MID ? -10 : 10; }
  taker.x = x + ox; taker.y = y + oy; taker.vx = taker.vy = 0;
  taker.face = type === 'throwin' ? (y < P.MID ? Math.PI / 2 : -Math.PI / 2) : (d > 0 ? 0 : Math.PI);
  if (type === 'corner') taker.face = Math.atan2(P.MID - y, (P.L / 2 - x));
  b.owner = taker; b.last = taker; taker.frozen = true;
  G.phase = 'dead'; G.phaseT = 0; G.restart = { type, team, taker, t: 0, x, y, wait: type === 'penalty' ? 2.0 : 1.2 };
  G.offside = null;
  assignCtrl(team, taker);
  const o = 1 - team;
  if (G.teams[o].human != null) {
    // defending human: pick a sensible player (the keeper for penalties)
    if (type === 'penalty') assignCtrl(o, G.players.find(p => p.team === o && p.isGK && !p.red) || nearestTo(o, x, y));
    else assignCtrl(o, nearestTo(o, x, y, true));
  }
  if (type === 'penalty') { positionPenalty(team, taker); }
  if (type === 'corner') G.stats[team].corners++;
  if (type !== 'penalty' && type !== 'kickoff') { /* quick whistle for set piece */ }
}

function positionPenalty(team, taker) {
  const d = G.teams[team].dir, gx = oppGoalX(team), spotX = gx - d * P.penSpot;
  let n = 0;
  for (const p of G.players) {
    if (p === taker || p.red) continue;
    if (p.isGK && p.team !== team) { p.x = gx; p.y = P.MID; p.vx = p.vy = 0; continue; }
    // others wait on the edge of the area
    const k = n++; const side = k % 2 ? 1 : -1;
    p.x = gx - d * (P.boxL + 40 + (k % 5) * 14); p.y = P.MID + side * (60 + Math.floor(k / 2) * 38);
    if (p.isGK) { p.x = ownGoalX(p.team) + G.teams[p.team].dir * 40; p.y = P.MID; }
    p.vx = p.vy = 0;
  }
}

function penaltyGK(shooter, endOffsetY, humanShooter) {
  const gk = G.players.find(p => p.team !== shooter.team && p.isGK && !p.red); if (!gk) return;
  const gx = oppGoalX(shooter.team);
  const shotSide = Math.abs(endOffsetY) < 20 ? 0 : endOffsetY > 0 ? 1 : -1;
  let guess;
  const defT = G.teams[gk.team];
  if (defT.human != null && defT.ctrl === gk) {
    const inp = G.inputs[defT.human]; guess = inp ? (Math.abs(inp.dy) > 0.3 ? Math.sign(inp.dy) : 0) : 0;
  } else {
    const lvl = G.diff.gk;
    guess = Math.random() < 0.28 + 0.3 * lvl ? shotSide : [-1, 0, 1][Math.floor(Math.random() * 3)];
  }
  gk.diveT = 0.7; gk.diveX = gx; gk.diveY = P.MID + guess * P.goalHalf * 0.8; gk.penDive = true;
}

function throwInSpot(team, x, y) { setRestart('throwin', team, clamp(x, 30, P.L - 30), y < P.MID ? 4 : P.W - 4); }

/* ---------- Ball physics ---------- */
function stepBall(dt) {
  const b = G.ball;
  if (b.owner) {
    const o = b.owner;
    const oxc = b.x, oyc = b.y; // 3D-ONLY: carried ball still has to respect the goal line
    if (G.phase === 'dead' || G.phase === 'kickoff') { // placed ball stays on the spot
      b.x = G.restart.x; b.y = G.restart.y; b.z = G.restart.type === 'throwin' ? 18 : 0; b.vx = b.vy = 0;
    } else {
      const spd = hyp(o.vx, o.vy);
      const lead = 13 + Math.min(10, spd * 0.045) + (o.dashing ? 4 : 0);
      const tx = o.x + Math.cos(o.face) * lead, ty = o.y + Math.sin(o.face) * lead;
      const k = Math.min(1, dt * (o.dashing ? 14 : 22));
      b.x += (tx - b.x) * k; b.y += (ty - b.y) * k; b.z = 0;
      { const gx = b.x - o.x, gy = b.y - o.y, gd = hyp(gx, gy); if (gd > 30) { b.x = o.x + gx / gd * 30; b.y = o.y + gy / gd * 30; } } // ball can't trail further than 30 u (no 'sticking' / dragging)
      b.vx = o.vx; b.vy = o.vy;
      // tired dash: ball runs away
      if (o.dashing && o.stamina < 22 && Math.random() < dt * 1.3) {
        b.owner = null; b.vx = o.vx * 1.15 + rnd(-40, 40); b.vy = o.vy * 1.15 + rnd(-40, 40); o.cool = 0.4; say('', '', 'info', 0); 
      }
    }
    // 3D-ONLY FIX (re-apply after any sync from barq/): a dribbled ball that
    // crosses the goal line or a touchline was never checked, so a player could
    // walk the ball into the net with no goal given. Run the same check a
    // travelling ball gets, from the position before this frame's carry.
    ballVsGoal(oxc, oyc);
    if (b.owner) G.stats[b.owner.team].poss += dt;
    return;
  }
  if (G.ball.last) G.stats[G.ball.last.team].poss += dt * 0.0; // possession credited via owner only, plus loose = last
  // integrate
  const sub = Math.ceil(hyp(b.vx, b.vy) * dt / 8) || 1, h = dt / sub;
  for (let s = 0; s < sub; s++) {
    if (b.z > 0 || b.vz > 0) {
      b.vz -= GRAV * h; b.z += b.vz * h;
      const f = Math.exp(-0.12 * h); b.vx *= f; b.vy *= f;
      if (b.z <= 0) {
        b.z = 0;
        if (Math.abs(b.vz) > 70) { SFX.bounce(Math.abs(b.vz)); b.vz = -b.vz * 0.56; b.vx *= 0.86; b.vy *= 0.86; } else b.vz = 0;
      }
    } else {
      const sp = hyp(b.vx, b.vy);
      if (sp > 0) { const ns = Math.max(0, sp * Math.exp(-0.85 * h) - 26 * h); const k = ns / sp; b.vx *= k; b.vy *= k; }
      if (sp < 6) { b.vx = b.vy = 0; }
    }
    if (b.spin) { const sp = hyp(b.vx, b.vy); b.vx += -b.vy * b.spin * 0.9 * h; b.vy += b.vx * b.spin * 0.9 * h; b.spin *= Math.exp(-0.7 * h); if (Math.abs(b.spin) < 0.01) b.spin = 0; }
    const ox = b.x, oy = b.y;
    b.x += b.vx * h; b.y += b.vy * h;
    ballVsGoal(ox, oy);
  }
}

function netHit(side, y, z, speed) { G.net[side] = { t: 1, y, z, p: Math.min(1, speed / 900) }; SFX.net(); G.shake = Math.max(G.shake, 0.3); }

function ballVsGoal(ox, oy) {
  const b = G.ball;
  if (G.phase === 'goal') { // inside the net: contain the ball
    const side = G.goalInfo.side;
    const gx = side === 0 ? 0 : P.L, dirOut = side === 0 ? -1 : 1;
    const depth = (b.x - gx) * dirOut;
    if (depth > P.goalDepth) { b.x = gx + dirOut * P.goalDepth; b.vx *= -0.15; netHit(side, b.y, b.z, 300); }
    if (depth < 0 && false) { }
    if (b.y < P.MID - P.goalHalf) { b.y = P.MID - P.goalHalf; b.vy *= -0.2; }
    if (b.y > P.MID + P.goalHalf) { b.y = P.MID + P.goalHalf; b.vy *= -0.2; }
    const f = Math.exp(-3 * 0.008); b.vx *= f; b.vy *= f;
    return;
  }
  if (G.phase !== 'play') return;
  // posts
  for (const side of [0, 1]) {
    const gx = side === 0 ? 0 : P.L;
    for (const py of [P.MID - P.goalHalf, P.MID + P.goalHalf]) {
      const dx = b.x - gx, dy = b.y - py, dd = hyp(dx, dy);
      if (dd < 7 && b.z < P.barH + 6) {
        const nx = dx / (dd || 1), ny = dy / (dd || 1), dot = b.vx * nx + b.vy * ny;
        if (dot < 0) { b.vx -= 1.7 * dot * nx; b.vy -= 1.7 * dot * ny; b.vx *= 0.8; b.vy *= 0.8; SFX.post(); boost(0.9); G.shake = Math.max(G.shake, 0.25); say('القائم!', '', 'info', 1); }
        b.x = gx + nx * 7.5; b.y = py + ny * 7.5;
      }
    }
    // crossing the goal line
    const crossed = side === 0 ? (ox >= 0 && b.x < 0) : (ox <= P.L && b.x > P.L);
    if (crossed) {
      const t = (gx - ox) / ((b.x - ox) || 1e-6), yy = oy + (b.y - oy) * t;
      if (Math.abs(yy - P.MID) < P.goalHalf) {
        if (b.z < P.barH - 4) { scoreGoal(side, yy); return; }
        if (b.z < P.barH + 8) { // crossbar
          b.x = ox; b.vx *= -0.55; b.vz = -Math.abs(b.vz) * 0.3 - 40; SFX.post(); boost(0.9); G.shake = 0.3; say('العارضة!', '', 'info', 1); return;
        }
      }
    }
  }
  // out of play
  if (b.y < 0 || b.y > P.W) {
    const team = 1 - lastTouchTeam(); SFX.whistle();
    throwInSpot(team < 0 ? 0 : team, b.x, b.y < 0 ? 0 : P.W); say('رمية تماس', '', 'info', 1.1);
    return;
  }
  if (b.x < 0 || b.x > P.L) {
    const side = b.x < 0 ? 0 : 1; // which goal line
    const defTeam = G.teams[0].dir > 0 ? (side === 0 ? 0 : 1) : (side === 0 ? 1 : 0);
    const gx = side === 0 ? 0 : P.L, att = 1 - defTeam;
    if (lastTouchTeam() === defTeam) { // corner for the attackers
      SFX.whistle(); setRestart('corner', att, gx, b.y < P.MID ? 6 : P.W - 6); say('ركنية', '', 'info', 1.1);
    } else {
      SFX.whistle(); setRestart('goalkick', defTeam, gx + (side === 0 ? 1 : -1) * 70, P.MID + (b.y < P.MID ? -50 : 50)); say('ركلة مرمى', '', 'info', 1.1);
    }
    if (Math.abs(b.y - P.MID) < P.goalHalf + 40 && G.ball.last && G.ball.last.team === att) { SFX.oh(); boost(0.6); }
  }
}

function scoreGoal(side, y) {
  const b = G.ball;
  const scoringTeam = G.teams[0].dir > 0 ? (side === 1 ? 0 : 1) : (side === 1 ? 1 : 0);
  const last = b.last;
  let own = false, scorer = last;
  if (last && last.team !== scoringTeam) own = true;
  G.score[scoringTeam]++;
  G.phase = 'goal'; G.phaseT = 0; G.ts = 0.28; G.goalInfo = { side, team: scoringTeam, scorer, own, t: 0, stage: 0, sy: y };
  G.restart = null; G.offside = null; G.excite = 1; G.shake = 0.6;
  netHit(side, y, b.z, hyp(b.vx, b.vy));
  b.owner = null; b.vx *= 0.35; b.vy *= 0.35; b.target = null;
  for (const p of G.players) { p.frozen = false; p.tackleT = 0; }
}

function updateGoal(dt) { // dramatic pause, then celebration
  const gi = G.goalInfo; gi.t += dt;
  if (gi.stage === 0 && gi.t > 0.45) {
    gi.stage = 1; G.ts = 1; SFX.whistle('long'); SFX.cheer(1.2);
    const T = G.teams[gi.team];
    const nm = gi.own ? 'هدف عكسي' : '#' + gi.scorer.num + ' ' + gi.scorer.name;
    G.banner = { text: 'هــــدف!', sub: nm + '  |  ' + T.def.name + '  ' + G.score[0] + ' - ' + G.score[1], t: 4.2, kind: 'goal', col: T.kit };
    spawnFx('conf', gi.side === 0 ? 0 : P.L, P.MID, 120);
  }
  if (gi.stage === 1 && gi.t > 3.5) {
    gi.stage = 2;
    const rest = 1 - gi.team;
    if (isTimeUp()) { endHalf(); } else startKickoff(rest);
  }
}

function isTimeUp() { return G.clock >= G.halfLen; }

function endHalf() {
  if (G.half === 1) {
    G.phase = 'halftime'; G.phaseT = 0; SFX.whistle('triple'); G.restart = null;
    say('نهاية الشوط الأول', G.score[0] + ' - ' + G.score[1], 'info', 3);
  } else { G.phase = 'full'; G.phaseT = 0; SFX.whistle('triple'); G.restart = null; say('نهاية المباراة', G.score[0] + ' - ' + G.score[1], 'info', 3); }
}

function startSecondHalf() {
  G.half = 2; G.clock = 0;
  for (const T of G.teams) T.dir = -T.dir;
  for (const p of G.players) p.stamina = Math.min(100, p.stamina + 40);
  startKickoff(1); say('بداية الشوط الثاني', '', 'info', 2); SFX.whistle();
}

/* ---------- Pickups / saves ---------- */
function stepPickups() {
  const b = G.ball;
  if (b.owner || (G.phase !== 'play' && G.phase !== 'goal')) return;
  if (G.phase === 'goal') return;
  const sp = hyp(b.vx, b.vy);
  // goalkeeper saves
  for (const gk of G.players) {
    if (!gk.isGK || gk.red) continue;
    if (b.last && b.last.team === gk.team && b.shotBy == null) continue;
    const reach = (gk.diveT > 0 ? 38 + G.diff.gk * 22 : 30) * PACE_GK_REACH;
    let dx = b.x - gk.x, dy = b.y - gk.y, dist = hyp(dx, dy);
    if (b.px != null) { // swept check: closest approach along this frame's path
      const sx = b.x - b.px, sy = b.y - b.py, L2 = sx * sx + sy * sy;
      if (L2 > 1) { const u = clamp(((gk.x - b.px) * sx + (gk.y - b.py) * sy) / L2, 0, 1); const cx = b.px + sx * u, cy = b.py + sy * u; const d2 = hyp(cx - gk.x, cy - gk.y); if (d2 < dist) { dist = d2; dx = cx - gk.x; dy = cy - gk.y; } }
    }
    if (dist < reach && b.z < 70 && gk.cool <= 0 && (b.shotBy != null && b.shotBy !== gk.team || sp < 250)) {
      if (sp < 250) { b.owner = gk; b.last = gk; b.vz = 0; b.z = 0; b.shotBy = null; b.target = null; gk.hold = 1.4; takeBallHuman(gk); return; }
      const lvl = G.teams[gk.team].human != null ? 0.85 : G.diff.gk;
      const skill = clamp((lvl - 0.55) / 0.5, 0, 1); // 0 easy .. 1 legendary
      const p = clamp(0.55 + skill * 0.38 - Math.max(0, sp - 600) / 2600 - (dist / reach) * 0.15, 0.2, 0.96);
      if (Math.random() < p) {
        SFX.save(); boost(0.7); G.stats[gk.team];
        if (Math.random() < PACE_GK_CATCH && sp < 1000) { b.owner = gk; b.last = gk; b.vx = b.vy = b.vz = 0; b.z = 0; gk.hold = 1.2; b.shotBy = null; takeBallHuman(gk); say('تصدٍ رائع!', '', 'info', 1); }
        else { // parry
          const d = G.teams[gk.team].dir;
          const a = Math.atan2(dy, dx * 0.3 + d * 40) + rnd(-0.6, 0.6);
          b.vx = Math.cos(a) * sp * 0.42 + d * 90; b.vy = Math.sin(a) * sp * 0.42; b.vz = rnd(60, 180); b.last = gk; b.shotBy = null; b.target = null; gk.cool = 0.4;
          say('تصدٍ!', '', 'info', 0.9);
        }
        return;
      }
      gk.cool = 0.15;
    }
  }
  if (b.z > 28) return;
  let best = null, bd = 1e9;
  for (const p of G.players) {
    if (p.red || p.cool > 0 || p.stunT > 0 || (p.isGK && p.hold)) continue;
    const r = p.isGK ? 20 : (G.ball.target === p ? 17 : 14);
    const d = hyp(b.x - p.x, b.y - p.y);
    if (d < r && d < bd) { bd = d; best = p; }
  }
  if (best) {
    const p = best;
    const isTeammate = b.last && b.last.team === p.team;
    if (sp > 420 && b.target !== p && !isTeammate && Math.random() < (b.shotBy != null ? 0.62 : 0.3)) {
      // deflection
      b.vx *= -0.3 + rnd(-0.2, 0.2); b.vy = b.vy * 0.4 + rnd(-120, 120); b.last = p; p.cool = 0.3; b.shotBy = null; SFX.bounce(200); G.offside = null; b.target = null; return;
    }
    takeBall(p);
  }
}

function takeBallHuman(gk) { const T = G.teams[gk.team]; if (T.human != null) assignCtrl(gk.team, gk); }

/* ---------- Referee ---------- */
function stepRef(dt) {
  const r = G.ref, b = G.ball;
  let tx = b.x - 40, ty = b.y + (b.y < P.MID ? 150 : -150);
  if (G.phase === 'dead' || G.phase === 'kickoff') { tx = G.restart.x - 90; ty = G.restart.y + (G.restart.y < P.MID ? 70 : -70); }
  if (G.phase === 'goal') { tx = G.goalInfo.side === 0 ? 260 : P.L - 260; ty = P.MID; }
  tx = clamp(tx, 40, P.L - 40); ty = clamp(ty, 40, P.W - 40);
  const dx = tx - r.x, dy = ty - r.y, dd = hyp(dx, dy);
  const sp = Math.min(150, dd * 2.5);
  const vx = dd > 2 ? dx / dd * sp : 0, vy = dd > 2 ? dy / dd * sp : 0;
  r.vx += (vx - r.vx) * Math.min(1, dt * 4); r.vy += (vy - r.vy) * Math.min(1, dt * 4);
  r.x += r.vx * dt; r.y += r.vy * dt;
  // stay out of the ball and players' way
  for (const o of [b, ...G.players]) {
    if (o.red) continue;
    const ex = r.x - o.x, ey = r.y - o.y, e = hyp(ex, ey);
    const R = o === b ? 52 : 26;
    if (e < R) { r.x += ex / (e || 1) * (R - e) * 0.5; r.y += ey / (e || 1) * (R - e) * 0.5; }
  }
  if (hyp(r.vx, r.vy) > 10) r.face = Math.atan2(r.vy, r.vx);
  if (r.cardT > 0) { r.cardT -= dt; if (r.cardT <= 0) r.card = null; }
}
