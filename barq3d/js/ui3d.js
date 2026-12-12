/* BARQ FC - UI: menus, keyboard, touch, main loop */
'use strict';
const $ = id => document.getElementById(id);
const UI = { mode: 1, diff: 'medium', minutes: 5, scheme: 'A', teams: [0, 1], pool: 'league', forms: ['4-3-3', '4-4-2'], playing: false, endShown: false, touch: matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window };
R3.touch = UI.touch;
const FORM_KEYS = Object.keys(FORMATIONS);

function show(id) { document.querySelectorAll('.screen').forEach(s => { if (s.id !== 'rotate') s.classList.remove('show'); }); if (id) $(id).classList.add('show'); }
function overlay(id, on) { $(id).classList.toggle('show', on); }

function seg(id, key, cb) {
  const el = $(id);
  el.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; SFX.init(); SFX.click();
    el.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    UI[key] = isNaN(+b.dataset.v) ? b.dataset.v : +b.dataset.v; if (cb) cb();
  });
}
function setSeg(id, v) { $(id).querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v == v)); }

// the picker cycles inside one pool: the Egyptian league, or the national sides
function poolList() {
  const out = [];
  for (let i = 0; i < TEAMS.length; i++) if ((TEAMS[i].pool || 'league') === (UI.pool || 'league')) out.push(i);
  return out.length ? out : [0];
}
function teamPicker(i) {
  const el = $('tp' + i);
  el.innerHTML = '<canvas width="128" height="128"></canvas><div class="nm"></div><div class="nav"><button data-d="1">▶</button><button data-d="-1">◀</button></div><div class="stat"></div><div class="lab">التشكيلة</div><div class="seg">' + FORM_KEYS.map(f => '<button data-f="' + f + '">' + f + '</button>').join('') + '</div>';
  el.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; SFX.init(); SFX.click();
    if (b.dataset.d) {
      const list = poolList(), cur = list.indexOf(UI.teams[i]);
      UI.teams[i] = list[((cur < 0 ? 0 : cur) + (+b.dataset.d) + list.length) % list.length];
    }
    if (b.dataset.f) UI.forms[i] = b.dataset.f;
    drawTeamPicker(i);
  });
  drawTeamPicker(i);
}
// league / national switch, built here because the setup markup comes from the 2D page
function buildPoolBar() {
  const tp = $('tp0'); if (!tp) return;
  const grid = tp.closest('.grid') || tp.parentNode;
  const bar = document.createElement('div');
  bar.id = 'poolbar'; bar.className = 'poolbar';
  bar.innerHTML = '<button data-p="league" class="on">الدوري المصري</button><button data-p="national">منتخبات</button>';
  grid.parentNode.insertBefore(bar, grid);
  bar.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    SFX.init(); SFX.click();
    UI.pool = b.dataset.p;
    bar.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    const list = poolList();
    UI.teams[0] = list[0];
    UI.teams[1] = list[Math.min(1, list.length - 1)];
    drawTeamPicker(0); drawTeamPicker(1);
  });
}
function drawTeamPicker(i) {
  const el = $('tp' + i), tm = TEAMS[UI.teams[i]];
  const cv = el.querySelector('canvas'), c = cv.getContext('2d'); c.clearRect(0, 0, 128, 128); drawCrest(c, 64, 62, 46, tm);
  el.querySelector('.nm').textContent = (i === 0 ? '' : '') + tm.name + ' · ' + tm.en;
  const bar = (n, v) => '<div class="bar"><span style="width:34px">' + n + '</span><i><b style="width:' + ((v - 55) / 40 * 100) + '%"></b></i></div>';
  el.querySelector('.stat').innerHTML = bar('هجوم', tm.atk) + bar('وسط', tm.mid) + bar('دفاع', tm.def) + bar('سرعة', tm.spd);
  const stars = window.SQUADS ? window.SQUADS.stars(tm, 3) : '';
  el.querySelector('.stat').innerHTML += stars ? '<div class="squadline">' + stars + '</div>' : '';
  el.querySelectorAll('[data-f]').forEach(b => b.classList.toggle('on', b.dataset.f === UI.forms[i]));
}

window.__redrawPickers = function () { try { drawTeamPicker(0); drawTeamPicker(1); } catch (e) {} };

function controlsHTML(scheme) {
  const rows = (map, title) => '<table><tr><td colspan="2" style="color:#fff;font-weight:800">' + title + '</td></tr>' +
    [['الحركة', map.labels.move], ['تمرير (بدون كرة: ضغط على حامل الكرة)', map.labels.pass], ['تسديد: اضغط واترك (بدون كرة: تدخل)', map.labels.shoot],
     ['عرضية / تمريرة عالية (بدون كرة: ضغط مزدوج)', map.labels.lob], ['تمريرة بينية', map.labels.through], ['اندفاع (مع الاتجاه، يستهلك اللياقة)', map.labels.dash],
     ['مراوغة / تمويه', map.labels.dodge], ['تبديل اللاعب', map.labels.switch], ['تسديدة قوسية', 'تسديد + اندفاع']].map(r => '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>').join('') + '</table>';
  let h = rows(KEYMAPS[scheme], 'اللاعب الأول: ' + KEYMAPS[scheme].name);
  if (UI.mode === 2) h += rows(KEYMAPS.P2, 'اللاعب الثاني (الأسهم)');
  h += '<div class="nb">إيقاف مؤقت: Esc أو P · كتم: M · على الموبايل: العصا يسار الشاشة والأزرار يمين. اسحب زر التسديد يمين أو يسار = تسديدة ملتفة. لمسة سريعة على «جري» = مراوغة، والضغط المستمر = جري. أثناء الدفاع: «بيني» = تبديل اللاعب.</div>';
  return h;
}

/* ---------- start / pause / end ---------- */
function startMatch() {
  SFX.init();
  const cfg = {
    teams: UI.teams.slice(), forms: UI.forms.slice(), minutes: UI.minutes, diff: UI.diff,
    humans: UI.mode === 2 ? [0, 1] : [0, null], scheme: UI.scheme
  };
  if (cfg.teams[0] === cfg.teams[1]) { /* same team: allowed, away kit is used */ }
  G.cfg = cfg;
  G.inputs = [mkInput(), UI.mode === 2 ? mkInput() : null];
  buildKeymap(cfg);
  initMatch(cfg);
  show(null); $('hudBtns').classList.add('show'); $('touch').classList.toggle('show', UI.touch);
  UI.playing = true; UI.endShown = false;
  if (UI.touch) { try { const d = document.documentElement; const fs = (d.requestFullscreen || d.webkitRequestFullscreen || (() => { })).call(d); if (fs && fs.catch) fs.catch(() => { }); screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => { }); } catch (e) { } }
  resize(); checkRotate();
}
function mkInput() { return { dx: 0, dy: 0, raw: { pass: false, shoot: false, lob: false, through: false, dash: false, dodge: false, switch: false }, prev: { pass: false, shoot: false, lob: false, through: false, dash: false, dodge: false, switch: false } }; }

function pauseGame(on) {
  if (!UI.playing || G.phase === 'full') return;
  G.paused = on; overlay('pause', on);
  if (on) { $('pauseCtl').innerHTML = ''; }
}
function toMenu() { UI.playing = false; checkRotate(); G.paused = false; G.phase = 'menu'; $('hudBtns').classList.remove('show'); $('touch').classList.remove('show'); show('setup'); }

function showEnd() {
  UI.endShown = true; $('hudBtns').classList.remove('show'); $('touch').classList.remove('show');
  const t0 = G.teams[0], t1 = G.teams[1], s = G.score;
  $('endA').textContent = t0.def.name; $('endB').textContent = t1.def.name; $('endS').textContent = s[0] + ' - ' + s[1];
  $('endTitle').textContent = s[0] === s[1] ? 'تعادل' : (s[0] > s[1] ? 'فوز ' + t0.def.name : 'فوز ' + t1.def.name);
  const st = G.stats, tp = st[0].poss + st[1].poss || 1;
  const row = (n, a, b, pct) => '<tr><td>' + a + '</td><td>' + n + (pct ? '<div class="bar2"><i style="width:' + a.toString().replace('%', '') + '%;background:' + t0.kit + '"></i><i style="width:' + b.toString().replace('%', '') + '%;background:' + t1.kit + '"></i></div>' : '') + '</td><td>' + b + '</td></tr>';
  const pa = Math.round(st[0].poss / tp * 100);
  $('endStats').innerHTML = row('الاستحواذ', pa + '%', (100 - pa) + '%', true) + row('التسديدات', st[0].shots, st[1].shots) + row('على المرمى', st[0].on, st[1].on) +
    row('التمريرات', st[0].passes, st[1].passes) + row('الركنيات', st[0].corners, st[1].corners) + row('الأخطاء', st[0].fouls, st[1].fouls) +
    row('الإنذارات', 'صفراء ' + st[0].yellow + ' · حمراء ' + st[0].red, 'صفراء ' + st[1].yellow + ' · حمراء ' + st[1].red) + row('التسلل', st[0].offsides, st[1].offsides);
  overlay('end', true);
}

/* ---------- keyboard ---------- */
let KEYS = {}, KEYLOOK = {};
function buildKeymap(cfg) {
  KEYLOOK = {};
  const add = (h, map) => {
    map.move.forEach((c, i) => KEYLOOK[c] = { h, mv: i });
    for (const a of ['pass', 'shoot', 'lob', 'through', 'dash', 'dodge', 'switch']) KEYLOOK[map[a]] = { h, a };
  };
  add(0, KEYMAPS[cfg.humans[1] != null ? 'A' : cfg.scheme]);
  if (cfg.humans[1] != null) add(1, KEYMAPS.P2);
}
function recomputeMove() {
  for (let h = 0; h < 2; h++) {
    const inp = G.inputs[h]; if (!inp || inp.touchMove) continue;
    const m = KEYS[h] || {}; inp.dx = (m[3] ? 1 : 0) - (m[1] ? 1 : 0); inp.dy = (m[2] ? 1 : 0) - (m[0] ? 1 : 0);
    const l = hyp(inp.dx, inp.dy); if (l > 1) { inp.dx /= l; inp.dy /= l; }
  }
}
addEventListener('keydown', e => {
  if (!UI.playing) return;
  if (e.code === 'Escape' || e.code === 'KeyP') { pauseGame(!G.paused); e.preventDefault(); return; }
  if (e.code === 'KeyM') { toggleMute(); return; }
  const k = KEYLOOK[e.code]; if (!k) return;
  e.preventDefault(); SFX.init();
  const inp = G.inputs[k.h]; if (!inp) return;
  if (k.mv !== undefined) { (KEYS[k.h] = KEYS[k.h] || {})[k.mv] = true; recomputeMove(); } else inp.raw[k.a] = true;
});
addEventListener('keyup', e => {
  const k = KEYLOOK[e.code]; if (!k) return; const inp = G.inputs[k.h]; if (!inp) return;
  if (k.mv !== undefined) { (KEYS[k.h] = KEYS[k.h] || {})[k.mv] = false; recomputeMove(); } else inp.raw[k.a] = false;
});
addEventListener('blur', () => { if (UI.playing && !G.paused) pauseGame(true); for (const h of [0, 1]) { const i = G.inputs[h]; if (i) for (const k in i.raw) i.raw[k] = false; } KEYS = {}; });

/* ---------- touch ---------- */
function setupTouch() {
  const area = $('joyArea'), base = $('joyBase'), knob = $('joyKnob');
  let jid = null, ox = 0, oy = 0;
  const R_MAX = 46;
  area.addEventListener('pointerdown', e => {
    if (jid !== null) return; jid = e.pointerId; area.setPointerCapture(jid);
    const r = area.getBoundingClientRect(); ox = e.clientX; oy = e.clientY;
    base.style.display = 'block'; base.style.left = (ox - r.left) + 'px'; base.style.top = (oy - r.top) + 'px'; knob.style.transform = 'translate(0,0)';
    SFX.init(); const inp = G.inputs[0]; if (inp) inp.touchMove = true;
  });
  area.addEventListener('pointermove', e => {
    if (e.pointerId !== jid) return; let dx = e.clientX - ox, dy = e.clientY - oy; const l = hyp(dx, dy);
    if (l > R_MAX) { dx = dx / l * R_MAX; dy = dy / l * R_MAX; }
    const l0 = hyp(e.clientX - ox, e.clientY - oy);
    if (l0 > R_MAX * 1.5) { const k = (l0 - R_MAX * 1.5) / l0; ox += (e.clientX - ox) * k; oy += (e.clientY - oy) * k; const r = area.getBoundingClientRect(); base.style.left = (ox - r.left) + 'px'; base.style.top = (oy - r.top) + 'px'; dx = e.clientX - ox; dy = e.clientY - oy; const l2 = hyp(dx, dy); if (l2 > R_MAX) { dx = dx / l2 * R_MAX; dy = dy / l2 * R_MAX; } } // base follows the thumb
    knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    const inp = G.inputs[0]; if (!inp) return;
    const m = hyp(dx, dy) / R_MAX; if (m < 0.12) { inp.dx = inp.dy = 0; } else { const s = Math.min(1, m * 1.3) / Math.max(m, 0.001); inp.dx = dx / R_MAX * s; inp.dy = dy / R_MAX * s; }
  });
  const end = e => { if (e.pointerId !== jid) return; jid = null; base.style.display = 'none'; const inp = G.inputs[0]; if (inp) { inp.dx = inp.dy = 0; inp.touchMove = false; } };
  area.addEventListener('pointerup', end); area.addEventListener('pointercancel', end);
  document.querySelectorAll('.tb').forEach(b => {
    const k = b.dataset.b; let x0 = 0, t0 = 0, curled = false;
    b.addEventListener('pointerdown', e => {
      e.preventDefault(); b.setPointerCapture(e.pointerId); b.classList.add('dn'); SFX.init(); const inp = G.inputs[0]; if (!inp) return;
      x0 = e.clientX; t0 = performance.now(); curled = false; inp.raw[k] = true;
    });
    b.addEventListener('pointermove', e => { // sideways flick on SHOOT = curled shot
      if (k !== 'shoot' || !b.classList.contains('dn') || curled) return;
      if (Math.abs(e.clientX - x0) > 20) { curled = true; const inp = G.inputs[0]; if (inp) inp.raw.curl = true; b.classList.add('curl'); }
    });
    const up = e => {
      if (!b.classList.contains('dn')) return;
      b.classList.remove('dn'); b.classList.remove('curl'); const inp = G.inputs[0]; if (!inp) return;
      inp.raw[k] = false;
      if (k === 'dash' && performance.now() - t0 < 190) { inp.raw.dodge = true; setTimeout(() => { inp.raw.dodge = false; }, 90); } // quick tap = skill move
      if (k === 'shoot') setTimeout(() => { inp.raw.curl = false; }, 120);
    };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
  });
}
function updateTouchLabels() {
  if (!UI.touch || !G.teams.length) return;
  const T = G.teams[0], has = G.ball && G.ball.owner && T.ctrl === G.ball.owner;
  if (UI.lastHas === has) return; UI.lastHas = has;
  const L = has ? { shoot: 'تسديد', pass: 'تمرير', lob: 'عرضية', through: 'بيني' } : { shoot: 'تدخل', pass: 'ضغط', lob: 'ضغط ٢', through: 'تبديل' };
  for (const k in L) document.querySelector('.b-' + k + ' span').textContent = L[k];
  const hint = document.querySelector('.b-shoot i'); if (hint) hint.style.visibility = has ? 'visible' : 'hidden';
}

function toggleMute() { SFX.init(); SFX.setMuted(!SFX.isMuted()); const t = SFX.isMuted() ? '🔇' : '🔊'; $('btnMute').textContent = t; $('btnMuteSetup').textContent = t; $('pMute').textContent = 'الصوت: ' + (SFX.isMuted() ? 'مكتوم' : 'شغال'); }

/* ---------- wiring ---------- */
function showControls(from) {
  $('ctlBody').innerHTML = controlsHTML(UI.scheme); setSeg('segScheme2', UI.scheme); overlay('ctlModal', true);
}
window.addEventListener('DOMContentLoaded', () => {
  initGL(); resize(); addEventListener('resize', () => { resize(); checkRotate(); }); addEventListener('orientationchange', () => setTimeout(() => { resize(); checkRotate(); }, 200));
  seg('segMode', 'mode'); seg('segDiff', 'diff'); seg('segMin', 'minutes'); seg('segScheme', 'scheme'); setSeg('segMin', UI.minutes);
  $('segScheme2').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; UI.scheme = b.dataset.v; setSeg('segScheme2', UI.scheme); setSeg('segScheme', UI.scheme); $('ctlBody').innerHTML = controlsHTML(UI.scheme); if (UI.playing) { G.cfg.scheme = UI.scheme; buildKeymap(G.cfg); KEYS = {}; } });
  buildPoolBar(); teamPicker(0); teamPicker(1);
  $('btnPlay').onclick = () => { SFX.init(); SFX.click(); show('setup'); };
  $('btnBack').onclick = () => show('splash');
  $('btnStart').onclick = startMatch;
  $('btnShowCtl').onclick = () => showControls();
  $('ctlClose').onclick = () => overlay('ctlModal', false);
  $('btnPause').onclick = () => pauseGame(true);
  $('pResume').onclick = () => pauseGame(false);
  $('pRestart').onclick = () => { overlay('pause', false); startMatch(); };
  $('pControls').onclick = () => showControls();
  $('pMenu').onclick = () => { overlay('pause', false); toMenu(); };
  $('pMute').onclick = toggleMute; $('btnMute').onclick = toggleMute; $('btnMuteSetup').onclick = toggleMute;
  // sound starts off: show the speaker in its muted state straight away
  (function () {
    const t = SFX.isMuted() ? '🔇' : '🔊';
    if ($('btnMute')) $('btnMute').textContent = t;
    if ($('btnMuteSetup')) $('btnMuteSetup').textContent = t;
    if ($('pMute')) $('pMute').textContent = 'الصوت: ' + (SFX.isMuted() ? 'مكتوم' : 'شغال');
  })();
  $('eAgain').onclick = () => { overlay('end', false); startMatch(); };
  $('eMenu').onclick = () => { overlay('end', false); toMenu(); };
  setupTouch(); checkRotate();
  requestAnimationFrame(loop);
});
function isPortrait() { return innerHeight > innerWidth && innerWidth < 900; }
function checkRotate() { $('rotate').classList.toggle('need', isPortrait() && UI.playing); }

let last = 0;
function loop(ts) {
  const dt = Math.min(0.05, (ts - last) / 1000 || 0.016); last = ts;
  if (UI.playing && G.ball) {
    const portrait = isPortrait();
    if (!portrait) for (let i = 0; i < (UI.speed || 1); i++) stepMatch(dt * 0.95);
    updateCamera(dt); render(); updateTouchLabels();
    if (G.phase === 'full' && G.phaseT > 3.2 && !UI.endShown) showEnd();
  }
  requestAnimationFrame(loop);
}
// handy for automated checks
window.__G = G; window.__UI = UI;
