/* BARQ 3D - real club identity for the team picker and scoreboard.
   Names, Arabic names and colours come from the open data pack (Egyptian
   Premier League). Only the 3D build loads this; the 2D game keeps its own
   teams. Ratings stay as the sim's own values so balance does not shift. */
'use strict';
(function () {
  const CLUBS = [
    { ar: 'النادي الأهلي', en: 'Al Ahly', c1: '#D40019', c2: '#ffffff', cr: 'al-ahly-128.webp' },
    { ar: 'نادي الزمالك', en: 'Zamalek', c1: '#f5f5f5', c2: '#C51D24', cr: 'zamalek-128.webp' },
    { ar: 'نادي بيراميدز', en: 'Pyramids', c1: '#1F3B5D', c2: '#ffffff', cr: 'pyramids-128.webp' },
    { ar: 'النادي المصري', en: 'Al Masry', c1: '#056302', c2: '#ffffff', cr: 'al-masry-128.webp' },
    { ar: 'الاتحاد السكندري', en: 'Al Ittihad', c1: '#037206', c2: '#ffffff', cr: 'al-ittihad-128.webp' },
    { ar: 'سيراميكا كليوباترا', en: 'Ceramica Cleopatra', c1: '#2E3353', c2: '#B31310', cr: 'ceramica-cleopatra-128.webp' },
    { ar: 'مودرن سبورت', en: 'Modern Sport', c1: '#D1D5D1', c2: '#18780F', cr: 'modern-sport-128.webp' },
    { ar: 'طلائع الجيش', en: "Tala'ea El Gaish", c1: '#1E2A1D', c2: '#89887B', cr: 'tala-ea-el-gaish-128.webp' }
  ];
  // A handful of national sides, Egypt first. Real flags, real kit colours,
  // ratings a notch above the clubs, and the same sim as a club match.
  const NATIONS = [
    { ar: 'مصر', en: 'Egypt', c1: '#C8102E', c2: '#ffffff', atk: 84, mid: 80, def: 80, spd: 78, cr: 'eg.png' },
    { ar: 'المغرب', en: 'Morocco', c1: '#C1272D', c2: '#006233', atk: 86, mid: 84, def: 82, spd: 82, cr: 'ma.png' },
    { ar: 'السنغال', en: 'Senegal', c1: '#ffffff', c2: '#00853F', atk: 84, mid: 80, def: 84, spd: 84, cr: 'sn.png' },
    { ar: 'البرازيل', en: 'Brazil', c1: '#FFDF00', c2: '#002776', atk: 90, mid: 88, def: 86, spd: 90, cr: 'br.png' },
    { ar: 'الأرجنتين', en: 'Argentina', c1: '#75AADB', c2: '#ffffff', atk: 90, mid: 88, def: 86, spd: 84, cr: 'ar.png' },
    { ar: 'فرنسا', en: 'France', c1: '#002654', c2: '#ffffff', atk: 90, mid: 87, def: 87, spd: 88, cr: 'fr.png' },
    { ar: 'إسبانيا', en: 'Spain', c1: '#C60B1E', c2: '#002B5C', atk: 88, mid: 90, def: 84, spd: 84, cr: 'es.png' },
    { ar: 'البرتغال', en: 'Portugal', c1: '#DA291C', c2: '#046A38', atk: 87, mid: 86, def: 83, spd: 86, cr: 'pt.png' }
  ];
  if (typeof TEAMS === 'undefined') return;
  function badge(t, src) {
    const im = new Image();
    im.onload = () => { if (window.__redrawPickers) window.__redrawPickers(); };
    im.src = src;
    t.crestImg = im;
  }
  for (let i = 0; i < CLUBS.length && i < TEAMS.length; i++) {
    const c = CLUBS[i], t = TEAMS[i];
    t.name = c.ar; t.en = c.en; t.c1 = c.c1; t.c2 = c.c2; t.pool = 'league';
    if (c.cr) badge(t, 'data/crests/' + c.cr);
  }
  for (const n of NATIONS) {
    TEAMS.push({
      id: TEAMS.length, name: n.ar, en: n.en, c1: n.c1, c2: n.c2, alt: n.c2,
      atk: n.atk, mid: n.mid, def: n.def, spd: n.spd, crest: 'star',
      pool: 'national', flag: true
    });
    badge(TEAMS[TEAMS.length - 1], 'data/flags/' + n.cr);
  }
  window.__CLUBS3D = CLUBS;
})();
