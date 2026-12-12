/* BARQ 3D - real squads: the name behind each shirt, per club and per national team.
   Data comes from the open pack (Egyptian Premier League 2026-27 squads, national
   team squads). Only the display name the sim already carries is replaced, so the
   shared sim, the 2D game and the balance are untouched. */
'use strict';
(function () {
  const SQ = { data: null, key: '', ok: false };
  const tag = document.querySelector('script[src*="squads3d.js"]');
  const m = tag && /[?&]v=([0-9A-Za-z]+)/.exec(tag.src);
  const V = m ? '?v=' + m[1] : '';
  fetch('data/squads3d.json' + V).then(r => r.json()).then(function (d) {
    SQ.data = d; SQ.ok = true;
    if (window.__redrawPickers) window.__redrawPickers();
  }).catch(function (e) { console.warn('SQUADS not loaded', e); });

  // the sim keeps its own team record; the picker's team (with name, en, pool,
  // badge) hangs off it as .def
  function defOf(G, i) {
    const t = G.teams[i];
    return (t && (t.def || t)) || null;
  }
  function squadOf(t) {
    if (!SQ.data || !t) return null;
    const p = SQ.data[t.pool === 'national' ? 'nations' : 'clubs'] || {};
    return p[t.en] || p[t.name] || null;
  }
  function label(e) { return (e && (e.ar || e.en)) || ''; }

  // put the real names on the eleven on the pitch, in squad order within each
  // position group; anything past the end of a group keeps the sim's own name
  SQ.apply = function (G) {
    if (!SQ.data || !G || !G.teams || !G.players) return;
    const key = G.teams.map((t, i) => { const d = defOf(G, i); return (d && (d.en || d.name)) || ''; }).join('|');
    if (key === SQ.key) return;
    SQ.key = key;
    const used = {};
    for (const p of G.players) {
      const sq = squadOf(defOf(G, p.team));
      if (!sq || !p) continue;
      const g = p.isGK ? 'gk' : (p.grp || 'mid');
      const list = sq.filter(e => e.g === g);
      const k = p.team + ':' + g;
      used[k] = used[k] === undefined ? 0 : used[k] + 1;
      const nm = label(list[used[k]]);
      if (nm) p.name = nm;
    }
  };

  // headline names for the team card on the setup screen
  SQ.stars = function (t, n) {
    const sq = squadOf(t); if (!sq) return '';
    return sq.filter(e => e.g !== 'gk').slice()
      .sort((a, b) => ((b.ar ? 1 : 0) - (a.ar ? 1 : 0)) || ((b.ovr || 0) - (a.ovr || 0)))
      .slice(0, n || 3).map(label).join(' · ');
  };
  window.SQUADS = SQ;
})();
