// BARQ 3D QA harness: runs full matches with no browser and checks invariants.
// usage: node barq3d/dev/qa-sim.js [matches]
const fs = require('fs'), vm = require('vm'), path = require('path');
// Seeded RNG so two builds can be compared on the same sequence of matches.
// usage: node dev/qa-sim.js [matches] [seed]
const SEED = Number(process.argv[3] || 12345);
let _s = SEED >>> 0;
const seededRandom = () => { _s = (_s + 0x6D2B79F5) >>> 0; let t = _s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const seededMath = Object.create(Math); seededMath.random = seededRandom;
const ctx = { console, Math: seededMath, Date, setTimeout }; ctx.window = ctx; vm.createContext(ctx);
let src = ['data', 'game', 'ai'].map(f => fs.readFileSync(path.join(__dirname, '../js/' + f + '.js'), 'utf8')).join('\n');
src = 'const SFX = new Proxy({}, { get: () => () => {} });\n' + src;
src += `
// shot census: wrap the sim's kickBall so every shot is tagged with the distance
// to goal it was taken from. Conversion by band is what the scoring pass tunes.
const _kb = kickBall;
let shotBands = { near: 0, mid: 0, far: 0, shots: 0 };
let goalBands = { near: 0, mid: 0, far: 0, other: 0 };
let lastShotBand = null, lastShotTeam = null;
kickBall = function (p, type, ax, ay, ch, curl) {
  if (type === 'shoot' && p && p.team != null) {
    const gx = (p.team === 0) === (G.teams[0].dir > 0) ? P.L : 0;
    const d = Math.hypot(gx - p.x, P.MID - p.y);
    if (d < 230) shotBands.near++; else if (d < 460) shotBands.mid++; else shotBands.far++;
    shotBands.shots++;
    lastShotBand = d < 230 ? 'near' : d < 460 ? 'mid' : 'far';
    lastShotTeam = p.team;
  }
  return _kb(p, type, ax, ay, ch, curl);
};
const RUNS = ${Number(process.argv[2] || 4)};
let report = [];
for (let run = 0; run < RUNS; run++) {
  initMatch({ teams: [run % 6, (run + 2) % 6], forms: ['4-3-3', '4-4-2'], minutes: 5, diff: 'medium', humans: [null, null], scheme: 'A' });
  G.inputs = [null, null];
  shotBands = { near: 0, mid: 0, far: 0, shots: 0 }; goalBands = { near: 0, mid: 0, far: 0, other: 0 }; lastShotBand = null;
  let n = 0, bad = [], tunnels = [], maxBall = 0, dives = 0, holds = 0, prevPhase = '', phases = {},
      jitter = 0, prevGoals = 0, maxPlySpd = 0, lastV = G.players.map(() => [0, 0]);
  const lim = 60 * 60 * 12;
  while (G.phase !== 'full' && n < lim) {
    const phaseBefore = G.phase;
    stepMatch(1 / 60); n++;
    phases[G.phase] = (phases[G.phase] || 0) + 1;
    const b = G.ball;
    const gsum = G.score[0] + G.score[1];
    if (gsum > prevGoals) { if (lastShotBand) goalBands[lastShotBand]++; else goalBands.other++; lastShotBand = null; }
    prevGoals = gsum;
    if (!isFinite(b.x) || !isFinite(b.y) || !isFinite(b.z)) bad.push('ball NaN at step ' + n);
    const bs = Math.hypot(b.vx, b.vy); if (bs > maxBall) maxBall = bs;
    // tunnelling: the ball crossed a goal line inside the mouth in one step and
    // no goal was given. Uses the previous position so a fast ball cannot slip
    // through between two frames unnoticed.
    const pvx = b.px === undefined ? b.x : b.px;
    if (phaseBefore === 'play' && bs > 150 && Math.abs(b.y - P.MID) < P.goalHalf && b.z < 60) { // travelling ball under the crossbar
      const diag = () => ({ step: n, phaseAfter: G.phase, owner: !!b.owner, z: Math.round(b.z), y: Math.round(b.y), vx: Math.round(b.vx), vy: Math.round(b.vy), px: Math.round(b.px), x: Math.round(b.x) });
      if (pvx < P.L && b.x >= P.L && G.phase !== 'goal') tunnels.push(diag());
      if (pvx > 0 && b.x <= 0 && G.phase !== 'goal') tunnels.push(diag());
    }
    for (let i = 0; i < G.players.length; i++) {
      const p = G.players[i];
      if (!isFinite(p.x) || !isFinite(p.y)) bad.push('player ' + i + ' NaN at step ' + n);
      if (p.x < -60 || p.x > P.L + 60 || p.y < -60 || p.y > P.W + 60) bad.push('player ' + i + ' out of bounds ' + Math.round(p.x) + ',' + Math.round(p.y));
      if (p.isGK && p.diveT > 0.01) dives++;
      if (p.hold > 0) holds++;
      const sp = Math.hypot(p.vx, p.vy); if (sp > maxPlySpd) maxPlySpd = sp;
      // jitter: a player at speed whose velocity reverses direction frame to frame
      const lv = lastV[i], dot = p.vx * lv[0] + p.vy * lv[1];
      if (sp > 60 && Math.hypot(lv[0], lv[1]) > 60 && dot < -0.5 * sp * sp) jitter++;
      lastV[i] = [p.vx, p.vy];
    }
    if (bad.length > 40) break;
  }
  const goals = G.score[0] + G.score[1];
  report.push({ run, steps: n, finished: G.phase === 'full', score: G.score.join('-'), goals,
    stats: G.stats.map(s => s.shots), dives: dives, holds: holds,
    maxBallSpeed: Math.round(maxBall), maxPlayerSpeed: Math.round(maxPlySpd),
    jitterFrames: jitter, problems: bad.slice(0, 8), problemCount: bad.length,
    tunnels: tunnels.slice(0, 5), tunnelCount: tunnels.length,
    shotBands, goalBands,
    convByBand: { near: +(goalBands.near / Math.max(1, shotBands.near)).toFixed(3), mid: +(goalBands.mid / Math.max(1, shotBands.mid)).toFixed(3), far: +(goalBands.far / Math.max(1, shotBands.far)).toFixed(3) },
    conversion: +(goals / Math.max(1, shotBands.shots)).toFixed(3),
    phases: Object.fromEntries(Object.entries(phases).map(([k, v]) => [k, Math.round(v / 60) + 's'])) });
}
console.log(JSON.stringify(report, null, 1));
`;
vm.runInContext(src, ctx);
