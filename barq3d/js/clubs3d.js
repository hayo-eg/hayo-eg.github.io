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
  if (typeof TEAMS === 'undefined') return;
  for (let i = 0; i < CLUBS.length && i < TEAMS.length; i++) {
    const c = CLUBS[i], t = TEAMS[i];
    t.name = c.ar; t.en = c.en; t.c1 = c.c1; t.c2 = c.c2;
    if (c.cr) {
      const im = new Image();
      im.onload = () => { if (window.__redrawPickers) window.__redrawPickers(); };
      im.src = 'data/crests/' + c.cr;
      t.crestImg = im;
    }
  }
  window.__CLUBS3D = CLUBS;
})();
