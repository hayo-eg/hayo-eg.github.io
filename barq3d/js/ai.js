/* BARQ FC - controls (human), AI, movement and the main match step */
'use strict';

/* 3D-ONLY HOOK (re-apply after any sync from barq/): shot frequency.
   The 2D game fires shots from the same decision code; scaling the chance here
   only affects the 3D build. Lower number = fewer shots = fewer goals. */
var AI_SHOT_SCALE = 0.40;
var AI_SHOT_NEAR = 0.70;   // extra damping for the close-range shot, which was the main score source


const BASE_SPEED = 150;
function angLerp(a, b, k) { let d = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI; return a + d * k; }
function normv(x, y) { const d = hyp(x, y); return d > 1e-6 ? [x / d, y / d] : [0, 0]; }

/* ---------- team info ---------- */
function updateTeamInfo() {
  const b = G.ball;
  G.tinfo = [0, 1].map(t => {
    const mates = G.players.filter(p => p.team === t && !p.red && !p.isGK);
    mates.sort((a, c) => hyp(a.x - b.x, a.y - b.y) - hyp(c.x - b.x, c.y - b.y));
    return { chaser: mates[0], second: mates[1], third: mates[2], mates };
  });
}
function hasPoss(t) { const b = G.ball; return b.owner ? b.owner.team === t : (b.last && b.last.team === t); }

function formationTarget(p) {
  const T = G.teams[p.team], d = T.dir, b = G.ball;
  const ballU = clamp(((b.x - ownGoalX(p.team)) * d) / P.L, 0, 1);
  const poss = hasPoss(p.team);
  let shift = (ballU - 0.45) * (p.grp === 'def' ? 0.5 : p.grp === 'atk' ? 0.7 : 0.6);
  shift += poss ? (p.grp === 'def' ? 0.04 : 0.1) : (p.grp === 'atk' ? -0.05 : -0.08);
  const u = clamp(p.hu + shift, 0.04, 0.93);
  const v = clamp(p.hv + (b.y / P.W - p.hv) * 0.25, 0.05, 0.95);
  return [ownGoalX(p.team) + d * u * P.L, v * P.W];
}

// low-pass the formation anchor so the AI doesn't dither as the ball moves (intent latching)
const _formationRaw = formationTarget;
function formationTargetSmooth(p) {
  const t = _formationRaw(p);
  if (p.fsT === undefined || G.phase !== 'play') { p.fsX = t[0]; p.fsY = t[1]; p.fsT = G.t; return t; }
  if (p.fsT !== G.t) { const k = Math.min(1, (G.t - p.fsT) * 3.2); p.fsX += (t[0] - p.fsX) * k; p.fsY += (t[1] - p.fsY) * k; p.fsT = G.t; }
  return [p.fsX, p.fsY];
}

function secondLastDefenderX(att) { // x in attacker's frame
  const d = G.teams[att].dir;
  const xs = G.players.filter(o => o.team !== att && !o.red).map(o => o.x * d).sort((a, c) => c - a);
  return xs[1] !== undefined ? xs[1] : xs[0];
}

/* ---------- Human input ---------- */
const BTNS = ['pass', 'through', 'lob', 'shoot'];
function humanIntent(T, p, dt) {
  const inp = G.inputs[T.human]; const out = { mx: 0, my: 0, dash: false };
  if (!inp) return out;
  const b = G.ball, raw = inp.raw, prev = inp.prev;
  const down = k => raw[k] && !prev[k], up = k => !raw[k] && prev[k];
  let dx = inp.dx, dy = inp.dy; const mag = hyp(dx, dy); if (mag > 1) { dx /= mag; dy /= mag; }
  const hasBall = b.owner === p;
  out.mx = dx; out.my = dy;
  T.charge = T.charge || null;
  if (hasBall) {
    { // preview who the next pass would go to
      const kind = T.charge && T.charge.btn !== 'shoot' ? T.charge.btn : 'pass';
      let ax = dx, ay = dy; if (!ax && !ay) { ax = Math.cos(p.face); ay = Math.sin(p.face); }
      T.passTgt = (T.charge && T.charge.btn === 'shoot') ? null : pickTarget(p, ax, ay, kind);
      T.passAim = T.passTgt && kind === 'through' ? passPlan(p, T.passTgt, 'through', T.charge ? clamp(T.charge.t / 0.5, 0, 1) : 0) : null;
    }
    if (!T.charge) for (const k of BTNS) if (down(k)) { T.charge = { btn: k, t: 0 }; break; }
    if (T.charge) {
      const c = T.charge; c.t += dt;
      if (up(c.btn) || (!raw[c.btn])) {
        const maxT = c.btn === 'shoot' ? 0.9 : 0.5;
        const ch = clamp(c.t / maxT, 0, 1);
        let ax = dx, ay = dy; if (!ax && !ay) { ax = Math.cos(p.face); ay = Math.sin(p.face); }
        if (c.btn === 'shoot' && !dx && !dy) { const gx0 = oppGoalX(p.team), dg = dirToward(p.x, p.y, gx0, P.MID); if (hyp(gx0 - p.x, P.MID - p.y) < 1000 && dg[0] * ax + dg[1] * ay > -0.2) { ax = dg[0]; ay = dg[1]; } } // no stick: shoot at goal
        const curl = c.btn === 'shoot' && (raw.dash || raw.curl) ? (dy > 0.2 ? 1 : dy < -0.2 ? -1 : (p.y < P.MID ? 1 : -1)) : 0;
        kickBall(p, c.btn, ax, ay, c.btn === 'shoot' ? Math.max(ch, 0.22) : ch, curl);
        T.charge = null;
      }
    }
    if (G.restart && p.frozen) { out.mx = 0; out.my = 0; if (dx || dy) p.face = Math.atan2(dy, dx); }
    if (down('dodge') && p.dodgeCd <= 0 && !p.frozen) dodge(p, dx, dy);
    out.dash = raw.dash && (dx || dy) && p.stamina > 2;
  } else {
    T.charge = null; T.passTgt = null; T.passAim = null;
    const oppOwner = b.owner && b.owner.team !== p.team ? b.owner : null;
    p.pressing = false;
    if (raw.pass && !p.frozen) { // press the ball carrier (assisted chase)
      p.pressing = true;
      const tx = oppOwner ? oppOwner.x + oppOwner.vx * 0.25 : b.x + b.vx * 0.3, ty = oppOwner ? oppOwner.y + oppOwner.vy * 0.25 : b.y + b.vy * 0.3;
      const c = normv(tx - p.x, ty - p.y);
      const k = hyp(tx - p.x, ty - p.y) > 22 ? 1 : 0;
      out.mx = clamp(c[0] * 0.85 * k + dx * 0.5, -1, 1); out.my = clamp(c[1] * 0.85 * k + dy * 0.5, -1, 1);
    }
    if (down('shoot')) doTackle(p);
    if (down('lob')) { // double press: send a team-mate
      const info = G.tinfo[p.team]; const m = info.mates.find(q => q !== p && !q.isGK && !(G.ball.owner === q));
      if (m) { m.plan = { t: 3, kind: 'press' }; say('ضغط مزدوج', '', 'info', 0.8); }
    }
    if (down('dodge') && p.dodgeCd <= 0) dodge(p, dx, dy);
    if (down('switch') || (typeof UI !== 'undefined' && UI.touch && down('through'))) manualSwitch(T);
    out.dash = raw.dash && (out.mx || out.my) && p.stamina > 2;
  }
  if (down('switch') && hasBall) manualSwitch(T);
  return out;
}

function dodge(p, dx, dy) {
  if (!dx && !dy) { dx = Math.cos(p.face); dy = Math.sin(p.face); }
  const fx = Math.cos(p.face), fy = Math.sin(p.face);
  const px = -fy, py = fx;
  let side = (dx * px + dy * py) >= 0 ? 1 : -1;
  // find the nearest opponent ahead and sidestep away from him
  let near = null, nd = 1e9;
  for (const o of G.players) if (o.team !== p.team && !o.red) { const d = hyp(o.x - p.x, o.y - p.y); if (d < nd && d < 130) { nd = d; near = o; } }
  if (near) { side = ((near.x - p.x) * px + (near.y - p.y) * py) > 0 ? -1 : 1; }
  const bx = dx * 0.45 + px * side * 0.9, by = dy * 0.45 + py * side * 0.9;
  const n = normv(bx, by);
  p.vx = n[0] * 470; p.vy = n[1] * 470; p.dodgeT = 0.36; p.dodgeCd = 0.8; p.stamina = Math.max(0, p.stamina - 4);
  p.dodgeSide = side; p.ghosts = [];
  // defenders close by are wrong-footed for a moment (better defenders recover faster)
  for (const o of G.players) if (o.team !== p.team && !o.red && !o.isGK) {
    if (hyp(o.x - p.x, o.y - p.y) < 75 && o.tackleT <= 0) o.stunT = Math.max(o.stunT, clamp(0.62 - o.defn / 260 - G.diff.tackle * 0.12, 0.2, 0.55));
  }
  SFX.bounce && SFX.bounce(120);
}

function updateNext(T) {
  const b = G.ball, info = G.tinfo[T.i];
  let nx = null;
  if (b.owner && b.owner.team === T.i) { nx = b.target && b.target.team === T.i ? b.target : null; }
  else if (b.target && b.target.team === T.i && !b.owner) nx = b.target;
  if (!nx) nx = info.mates.find(q => q !== T.ctrl) || null;
  T.next = nx;
}

function manualSwitch(T) {
  updateNext(T);
  if (T.next) { assignCtrl(T.i, T.next); T.lock = G.t + 0.8; SFX.click(); }
}

function autoSwitch(T) {
  const b = G.ball; if (T.human == null) return;
  const info = G.tinfo[T.i];
  if (!T.ctrl || T.ctrl.red) { assignCtrl(T.i, info.chaser || nearestTo(T.i, b.x, b.y)); return; }
  if (b.owner && b.owner.team === T.i) { if (b.owner !== T.ctrl && !G.restart) assignCtrl(T.i, b.owner); return; }
  if (G.phase !== 'play' || G.t < (T.lock || 0) || G.t - T.ctrlAt < 0.45) return;
  if (T.ctrl.isGK && T.ctrl.hold > 0) return;
  // incoming pass: switch to the receiver; otherwise the player closest to the ball
  let cand = b.target && b.target.team === T.i && !b.owner ? b.target : info.chaser;
  if (cand && cand !== T.ctrl) {
    const dc = hyp(T.ctrl.x - b.x, T.ctrl.y - b.y), dn = hyp(cand.x - b.x, cand.y - b.y);
    if (dn < dc - 40) assignCtrl(T.i, cand);
  }
}

/* ---------- AI ---------- */
function aiRestartKick(p) {
  const R = G.restart, T = G.teams[p.team], d = T.dir, gx = oppGoalX(p.team);
  const distG = hyp(gx - p.x, P.MID - p.y);
  switch (R.type) {
    case 'penalty': { const side = Math.random() < 0.5 ? -1 : 1; kickBall(p, 'shoot', d, side * rnd(0.25, 0.7), rnd(0.65, 0.9), 0); break; }
    case 'corner': { kickBall(p, 'lob', Math.cos(p.face), Math.sin(p.face), 0.5, 0); break; }
    case 'goalkick': { const dir = [d, rnd(-0.5, 0.5)]; kickBall(p, Math.random() < 0.5 ? 'lob' : 'pass', dir[0], dir[1], 0.6, 0); break; }
    case 'freekick': {
      if (distG < 640) { const dd = dirToward(p.x, p.y, gx, P.MID); kickBall(p, 'shoot', dd[0], dd[1] * 0.4, rnd(0.6, 0.9), Math.random() < 0.6 ? (p.y < P.MID ? 1 : -1) : 0); }
      else kickBall(p, distG > 1100 && Math.random() < 0.4 ? 'lob' : 'pass', d, rnd(-0.3, 0.3), 0.4, 0);
      break;
    }
    case 'throwin': { const iy = p.y < P.MID ? 1 : -1; kickBall(p, 'pass', d * 0.6, iy * 0.7, 0.3, 0); break; }
    default: kickBall(p, 'pass', -d, rnd(-0.4, 0.4), 0.2, 0);
  }
}

function carrierAI(p, dt) {
  const T = G.teams[p.team], d = T.dir, b = G.ball, diff = G.diff;
  const out = { mx: d, my: 0, dash: false };
  const gx = oppGoalX(p.team), distG = hyp(gx - p.x, P.MID - p.y);
  const press = pressureOn(p);
  // nearest threatening opponent in front
  let nearest = null, nd = 1e9;
  for (const o of G.players) if (o.team !== p.team && !o.red) { const dd = hyp(o.x - p.x, o.y - p.y); if (dd < nd) { nd = dd; nearest = o; } }
  p.decide -= dt;
  if (p.decide <= 0) {
    p.decide = diff.react * rnd(0.7, 1.3);
    const toGoal = dirToward(p.x, p.y, gx, P.MID);
    // 1. shoot
    const shootChance = (distG < 230 ? 0.8 * AI_SHOT_NEAR : distG < 460 ? 0.38 : distG < 600 ? 0.08 * (p.shot / 80) : 0) * AI_SHOT_SCALE;
    if (shootChance > 0 && Math.random() < shootChance && (nd > 24 || distG < 260)) {
      const aimY = (Math.random() < 0.5 ? -1 : 1) * rnd(0.25, 0.8);
      kickBall(p, 'shoot', toGoal[0], aimY, rnd(0.6, 0.95), Math.random() < 0.3 && distG > 350 ? (aimY > 0 ? 1 : -1) : 0); return null;
    }
    // 2. pass when pressed or a good option exists
    if (press > 0.55 || Math.random() < 0.28 || (nd < 55 && Math.random() < 0.6)) {
      let best = null, bs = -1e9, kind = 'pass';
      for (const q of G.players) {
        if (q.team !== p.team || q === p || q.red) continue;
        const vx = q.x - p.x, vy = q.y - p.y, dist = hyp(vx, vy); if (dist < 70 || dist > 900) continue;
        let open = 300; for (const o of G.players) if (o.team !== p.team && !o.red) open = Math.min(open, hyp(o.x - q.x, o.y - q.y));
        // is the lane blocked?
        let blocked = false;
        for (const o of G.players) if (o.team !== p.team && !o.red) {
          const t = clamp(((o.x - p.x) * vx + (o.y - p.y) * vy) / (dist * dist), 0, 1);
          if (hyp(p.x + vx * t - o.x, p.y + vy * t - o.y) < 22 && t > 0.1 && t < 0.95) blocked = true;
        }
        const prog = (q.x - p.x) * d;
        let s = prog / 420 + Math.min(open, 140) / 140 - dist / 1100 - (blocked ? 1.6 : 0) + rnd(0, 0.35);
        if (q.isGK) s -= (prog < 0 && press < 0.7) ? 1.2 : 0.3;
        if (s > bs) { bs = s; best = q; }
      }
      if (best && bs > -0.4) {
        const dd = dirToward(p.x, p.y, best.x, best.y);
        const prog = (best.x - p.x) * d;
        const line = secondLastDefenderX(p.team);
        const behindLine = best.x * d >= line - 20;
        if (!behindLine && prog > 250 && Math.random() < 0.25) kind = 'through';
        else if (hyp(best.x - p.x, best.y - p.y) > 520 && Math.random() < 0.5) kind = 'lob';
        else if (distG < 560 && Math.abs(p.y - P.MID) > 250 && best.hu > 0.5) kind = 'lob';
        kickBall(p, kind, dd[0], dd[1], rnd(0.1, 0.5), 0); return null;
      }
    }
  }
  // dribble towards goal avoiding the nearest opponent
  let [mx, my] = dirToward(p.x, p.y, gx, P.MID);
  if (distG > 500) my *= 0.5;
  if (nearest && nd < 120) {
    const ax = p.x - nearest.x, ay = p.y - nearest.y, an = normv(ax, ay);
    const w = clamp((120 - nd) / 120, 0, 1) * 1.2;
    // slide around to the open side
    const sideY = (p.y - nearest.y) >= 0 ? 1 : -1;
    mx += an[0] * w * 0.4; my += (sideY * 0.8 + an[1]) * w;
    if (nd < 46 && p.dodgeCd <= 0 && Math.random() < diff.dash * 0.12 + 0.03) dodge(p, mx, my);
  }
  // keep inside the pitch
  if (p.y < 60) my = Math.max(my, 0.3); if (p.y > P.W - 60) my = Math.min(my, -0.3);
  const n = normv(mx, my);
  out.mx = n[0]; out.my = n[1];
  out.dash = nd > 130 && p.stamina > 45 && Math.random() < 0.02 + diff.dash * 0.05 ? true : (p.dashing && p.stamina > 30 && nd > 100);
  return out;
}

function gkAI(p, dt) {
  const T = G.teams[p.team], d = T.dir, b = G.ball, gx = ownGoalX(p.team);
  const out = { mx: 0, my: 0, dash: false, speed: 1 };
  if (p.hold > 0) { p.hold -= dt; if (b.owner === p && p.hold <= 0 && !(T.human != null && T.ctrl === p)) {
      const q = G.tinfo[p.team].mates.filter(m => hyp(m.x - p.x, m.y - p.y) > 150)[0];
      if (q && Math.random() < 0.6) { const dd = dirToward(p.x, p.y, q.x, q.y); kickBall(p, 'pass', dd[0], dd[1], 0.4, 0); }
      else kickBall(p, 'lob', d, rnd(-0.5, 0.5), 0.7, 0);
    } return out; }
  if (b.owner === p) { // fallback: keeper with the ball (e.g. goal kick)
    p.decide -= dt; if (p.decide <= 0 && !G.restart) { p.decide = 0.4; kickBall(p, 'lob', d, rnd(-0.5, 0.5), 0.6, 0); }
    return out;
  }
  const lvl = G.diff.gk;
  // incoming shot?
  if (b.shotBy != null && b.shotBy !== p.team && !b.owner) {
    const vxIn = b.vx * -d; // positive if moving toward our goal
    if (vxIn > 120) {
      const t = ((gx - b.x) * -1 * -d * -1) / 1; // placeholder
      const tt = Math.abs((gx - b.x) / (b.vx || 1e-6));
      if (tt < 1.4) {
        const yy = clamp(b.y + b.vy * tt, P.MID - P.goalHalf - 15, P.MID + P.goalHalf + 15);
        // add reaction error
        if (p.diveT <= 0 || tt < 0.5) { p.diveY = yy + gauss() * (1.15 - lvl) * 14; p.diveX = gx + d * 8; p.diveT = Math.max(p.diveT, 0.35); }
      }
    }
  }
  if (p.diveT > 0) { p.diveT -= dt; const n = normv(p.diveX - p.x, p.diveY - p.y); const dd = hyp(p.diveX - p.x, p.diveY - p.y); out.mx = n[0]; out.my = n[1]; out.speed = Math.min(3.4, 1 + dd / 25) * (0.7 + lvl * 0.4); return out; }
  // rush out for loose balls in the area
  const dball = hyp(b.x - p.x, b.y - p.y);
  const inArea = Math.abs(b.x - gx) < P.boxL * 0.8 && Math.abs(b.y - P.MID) < P.boxHalf * 0.8;
  if (!b.owner && inArea && hyp(b.vx, b.vy) < 180 && dball < 210) {
    const first = G.tinfo[p.team].chaser, other = G.players.filter(o => o.team !== p.team && !o.red).sort((a, c) => hyp(a.x - b.x, a.y - b.y) - hyp(c.x - b.x, c.y - b.y))[0];
    if (!other || hyp(other.x - b.x, other.y - b.y) > dball * 0.8) { const n = normv(b.x - p.x, b.y - p.y); out.mx = n[0]; out.my = n[1]; out.speed = 1.1; return out; }
  }
  // positioning on the arc between ball and goal
  const depth = clamp(12 + (1 - clamp(dball / 700, 0, 1)) * 52, 12, 64);
  const tx = gx + d * depth, ty = P.MID + clamp((b.y - P.MID) * 0.42, -P.goalHalf * 0.85, P.goalHalf * 0.85);
  const dd = hyp(tx - p.x, ty - p.y);
  if (dd > 3) { const n = normv(tx - p.x, ty - p.y); out.mx = n[0]; out.my = n[1]; out.speed = Math.min(1, dd / 40); }
  return out;
}

function setPieceTarget(p) {
  const R = G.restart, T = G.teams[p.team], d = T.dir;
  const i = p.idx;
  if (R.type === 'corner') {
    const gx = oppGoalX(R.team);
    if (p.team === R.team && p.hu > 0.3 && !p.isGK) return [gx - d * (80 + (i % 3) * 55), P.MID + ((i % 5) - 2) * 48];
    if (p.team !== R.team && !p.isGK && p.hu < 0.7) { const og = ownGoalX(p.team); return [og + d * (60 + (i % 3) * 45), P.MID + ((i % 5) - 2) * 46]; }
  }
  if (R.type === 'throwin' && p.team === R.team && !p.isGK) {
    const near = G.tinfo[p.team].mates.filter(m => m !== R.taker).slice(0, 3).indexOf(p);
    if (near >= 0) return [R.x + d * (80 + near * 90), clamp(R.y + (R.y < P.MID ? 1 : -1) * (110 + near * 70), 30, P.W - 30)];
  }
  if (R.type === 'goalkick' && p.team === R.team && !p.isGK) { const t = formationTarget(p); return [t[0] + d * 60, t[1]]; }
  return formationTarget(p);
}

function aiIntent(p, dt) {
  const T = G.teams[p.team], d = T.dir, b = G.ball, diff = G.diff, info = G.tinfo[p.team];
  const out = { mx: 0, my: 0, dash: false, speed: 1 };
  if (p.frozen && !(G.restart && G.restart.taker === p)) return out;
  if (p.isGK && !(G.restart && G.restart.taker === p)) return gkAI(p, dt);
  const goTo = (tx, ty, slow) => { const dd = hyp(tx - p.x, ty - p.y); // arrive: slow down near the target and stop inside a dead zone (no overshoot / wobble)
    const dz = slow ? 5 : 3; if (dd > (p.atTgt ? dz + 4 : dz)) { p.atTgt = false; const n = normv(tx - p.x, ty - p.y); out.mx = n[0]; out.my = n[1]; out.speed = slow ? clamp(dd / 70, 0.25, 1) : clamp(dd / 30, 0.3, 1); } else p.atTgt = true; };
  if (G.phase === 'goal') {
    const gi = G.goalInfo;
    if (gi.stage >= 1 && gi.scorer && !gi.own) {
      const sc = gi.scorer, cornerX = gi.side === 0 ? 40 : P.L - 40;
      if (p === sc) { if (gi.t < 2.3) goTo(cornerX, sc.y < P.MID ? 120 : P.W - 120); else out.speed = 0; if (gi.t > 0.5) p.celeb = 1; }
      else if (p.team === gi.team) { goTo(sc.x + (p.idx % 3 - 1) * 28, sc.y + (p.idx % 2 ? 30 : -30), true); if (hyp(p.x - sc.x, p.y - sc.y) < 70) p.celeb = 1; out.dash = hyp(p.x - sc.x, p.y - sc.y) > 300; }
    }
    return out;
  }
  if (G.phase === 'halftime' || G.phase === 'full') return out;
  if ((G.phase === 'dead' || G.phase === 'kickoff')) {
    const R = G.restart;
    if (p === R.taker) { // AI taker kicks after a short wait
      if (T.human != null && T.ctrl === p) return out;
      R.t += 0; if (R.t > (R.wait || 1.1) + diff.react * 2) aiRestartKick(p);
      return out;
    }
    if (R.type === 'penalty' || R.type === 'kickoff' || p.isGK) return out;
    const t = setPieceTarget(p); goTo(t[0], t[1], true); return out;
  }
  // ---- live play ----
  if (b.owner === p) return carrierAI(p, dt) || out;
  const poss = hasPoss(p.team);
  // loose ball: chaser or intended receiver goes for it
  if (!b.owner) {
    let cx = b.x + b.vx * 0.35, cy = b.y + b.vy * 0.35;
    if (b.target === p && b.aim && b.aim.kind !== 'lob' && hyp(b.x - p.x, b.y - p.y) > 40) { cx = b.aim.x; cy = b.aim.y; }
    else if (b.target === p && b.aim && b.aim.kind === 'lob') { cx = b.aim.x; cy = b.aim.y; }
    if (b.target === p || (!b.target && info.chaser === p) || (b.target && b.target.team !== p.team && info.chaser === p && hyp(b.x - p.x, b.y - p.y) < 260)) {
      goTo(cx, cy, b.target === p && hyp(cx - p.x, cy - p.y) < 60); out.dash = hyp(cx - p.x, cy - p.y) > 120 && p.stamina > 25 && (b.target === p || Math.random() < 0.5 + diff.dash); return out;
    }
    if (info.second === p && !b.target && hyp(b.x - p.x, b.y - p.y) < 220) { goTo(cx, cy); return out; }
  }
  // double-press plan from the human
  if (p.plan && p.plan.t > 0) { p.plan.t -= dt; const c = b.owner && b.owner.team !== p.team ? b.owner : b; goTo(c.x, c.y); out.dash = true; return out; }
  if (poss) { // attacking support runs
    let [tx, ty] = formationTargetSmooth(p);
    if (p.grp !== 'def') {
      const line = secondLastDefenderX(p.team);
      p.runT -= dt;
      if (p.runT <= 0) { p.runT = rnd(1.5, 3.5); p.risk = Math.random() < 0.15; p.runX = rnd(80, 260) * (p.grp === 'atk' ? 1.2 : 0.7); p.runY = rnd(-120, 120); }
      tx = Math.min(tx + d * p.runX, 1e9); ty += p.runY;
      // stay onside
      const lim = (line - 14) * d; // limit in attacker frame
      if (!p.risk && tx * d > line - 12 && (b.owner ? b.owner.x * d < line : true)) tx = (line - 14) * d;
      tx = clamp(tx, 40, P.L - 40);
    }
    goTo(tx, clamp(ty, 40, P.W - 40), true);
    out.dash = hyp(tx - p.x, ty - p.y) > 220 && p.stamina > 50 && Math.random() < 0.03;
    return out;
  }
  // defending
  const carrier = b.owner && b.owner.team !== p.team ? b.owner : null;
  if (carrier && info.chaser === p) {
    const lead = 0.18, tx = carrier.x + carrier.vx * lead, ty = carrier.y + carrier.vy * lead;
    // approach goal-side of the carrier
    const dist = hyp(carrier.x - p.x, carrier.y - p.y);
    if (dist < 95) { // jockey: stay between carrier and own goal, then step in
      const gxo = ownGoalX(p.team), cd = hyp(gxo - carrier.x, P.MID - carrier.y) || 1;
      goTo(tx + (gxo - carrier.x) / cd * 14, ty + (P.MID - carrier.y) / cd * 14);
    } else goTo(tx, ty);
    out.dash = dist > 110 && p.stamina > 30;
    out.speed = dist < 38 ? 0.95 : (dist < 240 ? 1.08 : 1);
    p.pressTackle = (p.pressTackle || 0) - dt;
    if (dist < 40 && p.tackleT <= 0 && p.stunT <= 0 && p.pressTackle <= 0) {
      p.pressTackle = rnd(0.45, 1.0) / (0.4 + diff.tackle);
      const behind = Math.cos(p.face) * Math.cos(carrier.face) + Math.sin(p.face) * Math.sin(carrier.face);
      const humanSide = T.human != null;
      if (Math.random() < (humanSide ? 0.3 : 0.3 + diff.tackle * 0.4) && (behind < 0.4 || Math.random() < 0.3)) doTackle(p);
    }
    return out;
  }
  if (carrier && info.second === p && hyp(carrier.x - p.x, carrier.y - p.y) < 260) {
    const goalSide = [ownGoalX(p.team), P.MID];
    const tx = carrier.x + (goalSide[0] - carrier.x) * 0.22, ty = carrier.y + (goalSide[1] - carrier.y) * 0.12;
    goTo(tx, ty, true); return out;
  }
  // mark: stay goal-side of the nearest opponent in our half, else hold the line
  let [tx, ty] = formationTargetSmooth(p);
  let mark = null, md = 1e9;
  for (const o of G.players) if (o.team !== p.team && !o.red && !o.isGK) { const dd = hyp(o.x - tx, o.y - ty); if (dd < md) { md = dd; mark = o; } }
  if (mark && md < 160 && p.grp !== 'atk') { tx = mark.x + (ownGoalX(p.team) - mark.x) * 0.12 - d * 8; ty = mark.y; }
  goTo(tx, ty, true);
  return out;
}

/* ---------- movement ---------- */
function movePlayer(p, it, dt) {
  const T = G.teams[p.team], b = G.ball;
  p.cool = Math.max(0, p.cool - dt); p.stunT = Math.max(0, p.stunT - dt); p.tackleT = Math.max(0, p.tackleT - dt);
  p.dodgeT = Math.max(0, p.dodgeT - dt); p.dodgeCd = Math.max(0, (p.dodgeCd || 0) - dt); p.anim = Math.max(0, p.anim - dt);
  if (p.hold > 0 && T.human != null && T.ctrl === p) p.hold -= dt;
  if (p.hold <= 0) p.hold = 0;
  let mx = it.mx, my = it.my;
  const isAI = !(T.human != null && T.ctrl === p);
  let max = BASE_SPEED * (0.82 + p.spd / 100 * 0.3);
  if (isAI) max *= (T.human == null ? G.diff.spd : 0.97);
  if (b.owner === p) {
    max *= 0.94;
    if (p.dodgeT <= 0) for (const o of G.players) if (o.team !== p.team && !o.red && !o.isGK && o.stunT <= 0) { const dd = hyp(o.x - p.x, o.y - p.y); if (dd < 42) { max *= 0.88; break; } }
  }
  if (p.dodgeT > 0) { (p.ghosts = p.ghosts || []).push({ x: p.x, y: p.y, t: 0.25 }); }
  if (p.ghosts) { for (const g of p.ghosts) g.t -= dt; p.ghosts = p.ghosts.filter(g => g.t > 0); }
  if (it.speed) max *= it.speed > 1 ? it.speed : it.speed;
  const wantsMove = hyp(mx, my) > 0.05;
  p.dashing = !!it.dash && wantsMove && p.stamina > 1 && !p.frozen;
  if (p.dashing) { max *= 1.32; p.stamina = Math.max(0, p.stamina - 24 * dt); }
  else p.stamina = Math.min(100, p.stamina + (wantsMove ? 4.5 : 10) * dt);
  if (p.stamina < 30) max *= 0.82 + 0.18 * (p.stamina / 30);
  if (p.stunT > 0) max *= 0.35;
  if (p.frozen) { mx = my = 0; }
  const m = hyp(mx, my); if (m > 1) { mx /= m; my /= m; }
  const dvx = mx * max, dvy = my * max;
  if (p.tackleT > 0 || p.dodgeT > 0) { const f = Math.exp(-5 * dt); p.vx *= f; p.vy *= f; }
  else { const k = Math.min(1, dt * (wantsMove ? 8.5 : 12)); p.vx += (dvx - p.vx) * k; p.vy += (dvy - p.vy) * k; }
  const sp = hyp(p.vx, p.vy);
  if (p.tackleT <= 0 && !p.frozen) {
    if (wantsMove && sp > 25) p.face = angLerp(p.face, Math.atan2(p.vy, p.vx), Math.min(1, dt * 14));
    else if (b.owner !== p && sp < 25 && hyp(b.x - p.x, b.y - p.y) < 400) p.face = angLerp(p.face, Math.atan2(b.y - p.y, b.x - p.x), Math.min(1, dt * 5));
  }
  p.x += p.vx * dt; p.y += p.vy * dt;
  if (p.x < -40 || p.x > P.L + 40) p.vx = 0; if (p.y < -40 || p.y > P.W + 40) p.vy = 0;
  p.x = clamp(p.x, -40, P.L + 40); p.y = clamp(p.y, -40, P.W + 40);
  if (p.frozen && G.phase !== 'play') { p.vx *= 0.5; p.vy *= 0.5; if (hyp(p.vx, p.vy) < 8) p.vx = p.vy = 0; }
  if (p.celeb > 0 && G.phase !== 'goal') p.celeb = 0;
  p.run = (p.run || 0) + sp * dt * 0.06;
}

function separate() {
  const ps = G.players;
  for (let i = 0; i < ps.length; i++) {
    const a = ps[i]; if (a.red) continue;
    for (let j = i + 1; j < ps.length; j++) {
      const c = ps[j]; if (c.red) continue;
      const dx = c.x - a.x, dy = c.y - a.y, dd = hyp(dx, dy);
      if (dd < 17 && dd > 0.01) { const push = (17 - dd) * 0.5; const nx = dx / dd, ny = dy / dd; a.x -= nx * push; a.y -= ny * push; c.x += nx * push; c.y += ny * push; }
    }
  }
  // set-piece distances
  const R = G.restart;
  if (R && G.phase === 'dead' && R.type !== 'kickoff') {
    const minD = R.type === 'throwin' ? 45 : R.type === 'penalty' ? 0 : 92;
    for (const p of G.players) {
      if (p.red || p.team === R.team || p.isGK && R.type !== 'corner' && R.type !== 'freekick' && false) continue;
      if (R.type === 'goalkick') { // opponents out of the area
        const gx = ownGoalX(R.team); if (Math.abs(p.x - gx) < P.boxL + 12 && Math.abs(p.y - P.MID) < P.boxHalf + 12 && !p.isGK) p.x = gx + G.teams[R.team].dir * (P.boxL + 14);
        continue;
      }
      if (minD && !(p.isGK && R.type !== 'freekick')) { const dx = p.x - R.x, dy = p.y - R.y, dd = hyp(dx, dy); if (dd < minD) { const n = dd > 0.01 ? [dx / dd, dy / dd] : [G.teams[p.team].dir * -1, 0]; p.x = R.x + n[0] * minD; p.y = R.y + n[1] * minD; } }
    }
  }
  if (R && R.type === 'kickoff') { // opponents stay out of the centre circle, everyone in own half
    for (const p of G.players) { if (p.red) continue; const d = G.teams[p.team].dir; if ((p.x - P.L / 2) * d > 4 && p !== R.taker) p.x = P.L / 2 - d * 6; if (p.team !== R.team && hyp(p.x - P.L / 2, p.y - P.MID) < P.centerR) { const dx = p.x - P.L / 2, dy = p.y - P.MID, dd = hyp(dx, dy) || 1; p.x = P.L / 2 + dx / dd * P.centerR; p.y = P.MID + dy / dd * P.centerR; } }
  }
}

/* ---------- main step ---------- */
function stepMatch(realDt) {
  if (G.paused || G.phase === 'menu') return;
  const dt = Math.min(realDt, 0.05) * G.ts;
  G.t += dt; G.phaseT += dt;
  // cosmetic timers (real time)
  if (G.banner) { G.banner.t -= realDt; if (G.banner.t <= 0) G.banner = null; }
  G.excite = Math.max(0, G.excite - realDt * 0.12); G.shake = Math.max(0, G.shake - realDt * 1.5);
  for (const n of G.net) if (n.t > 0) n.t = Math.max(0, n.t - realDt * 0.9);
  if (G.flag) { G.flag.t -= realDt; if (G.flag.t <= 0) G.flag = null; }
  if (G.cardShow) { G.cardShow.t -= realDt; if (G.cardShow.t <= 0) G.cardShow = null; }
  for (let i = G.fx.length - 1; i >= 0; i--) { const f = G.fx[i]; f.life -= realDt; f.x += f.vx * realDt; f.y += f.vy * realDt; f.vz -= 420 * realDt; f.z += f.vz * realDt; if (f.z < 0) { f.z = 0; f.vz = 0; f.vx *= 0.9; f.vy *= 0.9; } if (f.life <= 0) G.fx.splice(i, 1); }
  SFX.setExcite(G.excite);
  if (G.restart) G.restart.t += dt;
  updateTeamInfo();
  for (const T of G.teams) if (T.human != null) { autoSwitch(T); updateNext(T); }
  // players
  for (const p of G.players) {
    if (p.red) continue;
    const T = G.teams[p.team];
    let it;
    if (T.human != null && T.ctrl === p && G.phase !== 'goal' && G.phase !== 'halftime' && G.phase !== 'full') it = humanIntent(T, p, dt);
    else it = aiIntent(p, dt);
    if (it) movePlayer(p, it, dt);
    if (p.tackleT > 0.05) resolveTackle(p);
  }
  { // body contact: a defender on the ball can poke it away
    const o = G.ball.owner;
    if (o && !o.isGK && G.phase === 'play' && o.dodgeT <= 0) {
      for (const d of G.players) {
        if (d.team === o.team || d.red || d.isGK || d.stunT > 0 || d.cool > 0) continue;
        if (hyp(d.x - G.ball.x, d.y - G.ball.y) > 24 || hyp(d.x - o.x, d.y - o.y) > 30) continue;
        const dh = G.teams[d.team].human != null;
        let rate = 0.9 * (0.4 + d.defn / 200) * (dh ? 0.9 : 0.5 + G.diff.tackle * 0.6);
        if (o.dashing) rate *= 1.35; if (o.stamina < 25) rate *= 1.3;
        if (Math.random() < rate * dt) {
          const ang = Math.atan2(G.ball.y - d.y, G.ball.x - d.x) + rnd(-0.5, 0.5);
          o.stunT = 0.3; o.cool = 0.45; G.ball.owner = null; G.ball.last = d;
          G.ball.vx = Math.cos(ang) * 150; G.ball.vy = Math.sin(ang) * 150; G.ball.shotBy = null; G.ball.target = null; G.offside = null;
          SFX.tackle(); say('افتكاك!', '', 'info', 0.6); break;
        }
      }
    }
  }
  for (const k of [0, 1]) { const inp = G.inputs[k]; if (inp) Object.assign(inp.prev, inp.raw); }
  separate();
  if (G.phase !== 'halftime' && G.phase !== 'full') { G.ball.px = G.ball.x; G.ball.py = G.ball.y; stepBall(dt); stepPickups(); }
  stepRef(dt);
  // clock and phases
  if (G.phase === 'play') {
    G.clock += dt;
    if (G.clock >= G.halfLen) { const b = G.ball; endHalf(); }
  } else if (G.phase === 'goal') updateGoal(dt);
  else if (G.phase === 'halftime') { if (G.phaseT > 4) startSecondHalf(); }
  else if (G.phase === 'kickoff' && G.restart && G.restart.t > 0.1 && G.phaseT < 0.12) { }
  if (G.phase === 'kickoff' && G.phaseT < dt * 2) SFX.whistle();
}

function gameMinute() {
  const frac = clamp(G.clock / G.halfLen, 0, 1);
  return Math.floor(frac * 45) + (G.half === 2 ? 45 : 0);
}
