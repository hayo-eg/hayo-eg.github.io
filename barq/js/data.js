/* BARQ FC - data: pitch constants, teams, formations, names */
'use strict';
const PITCH = {
  L: 1800, W: 1100, MID: 550,
  goalHalf: 72, goalDepth: 56, barH: 74,
  boxL: 270, boxHalf: 290, sixL: 90, sixHalf: 130, penSpot: 190, centerR: 110,
  margin: 150
};

// atk / mid / def / spd are 60-95. They change speed, shot accuracy, pass power.
const TEAMS = [
  { id: 0, name: 'النسور', en: 'Eagles', c1: '#d62839', c2: '#ffffff', alt: '#1b1f3b', atk: 82, mid: 76, def: 72, spd: 80, crest: 'wing' },
  { id: 1, name: 'الفهود', en: 'Panthers', c1: '#16a34a', c2: '#fde047', alt: '#ffffff', atk: 78, mid: 80, def: 78, spd: 76, crest: 'star' },
  { id: 2, name: 'الأهرام', en: 'Pyramids', c1: '#1d4ed8', c2: '#ffffff', alt: '#fbbf24', atk: 74, mid: 82, def: 84, spd: 72, crest: 'tri' },
  { id: 3, name: 'الصقور', en: 'Falcons', c1: '#111827', c2: '#f59e0b', alt: '#f59e0b', atk: 86, mid: 74, def: 70, spd: 86, crest: 'bolt' },
  { id: 4, name: 'الدلتا', en: 'Delta', c1: '#7c3aed', c2: '#e9d5ff', alt: '#ffffff', atk: 72, mid: 78, def: 80, spd: 74, crest: 'wave' },
  { id: 5, name: 'النيل', en: 'Nile', c1: '#0891b2', c2: '#ecfeff', alt: '#0f172a', atk: 76, mid: 84, def: 74, spd: 78, crest: 'wave' },
  { id: 6, name: 'الواحة', en: 'Oasis', c1: '#ea580c', c2: '#fff7ed', alt: '#1e293b', atk: 80, mid: 72, def: 76, spd: 84, crest: 'sun' },
  { id: 7, name: 'الشمس', en: 'Sun', c1: '#facc15', c2: '#1f2937', alt: '#1f2937', atk: 70, mid: 78, def: 86, spd: 70, crest: 'sun' }
];

// u = depth from own goal (0..1 of pitch length), v = across (0..1)
const FORMATIONS = {
  '4-3-3': { gk: [0.03, 0.5], p: [
    ['LB', .20, .12], ['CB', .17, .36], ['CB', .17, .64], ['RB', .20, .88],
    ['CM', .38, .30], ['CM', .34, .50], ['CM', .38, .70],
    ['LW', .60, .14], ['ST', .66, .50], ['RW', .60, .86]] },
  '4-4-2': { gk: [0.03, 0.5], p: [
    ['LB', .20, .12], ['CB', .17, .36], ['CB', .17, .64], ['RB', .20, .88],
    ['LM', .42, .12], ['CM', .38, .38], ['CM', .38, .62], ['RM', .42, .88],
    ['ST', .64, .38], ['ST', .64, .62]] },
  '3-5-2': { gk: [0.03, 0.5], p: [
    ['CB', .17, .24], ['CB', .15, .50], ['CB', .17, .76],
    ['LM', .40, .08], ['CM', .34, .32], ['CM', .30, .50], ['CM', .34, .68], ['RM', .40, .92],
    ['ST', .64, .38], ['ST', .64, .62]] }
};

const NAMES = ['كريم', 'ياسر', 'طارق', 'هاني', 'سامي', 'وليد', 'عادل', 'مازن', 'رامي', 'شادي',
  'فادي', 'نبيل', 'عمرو', 'بلال', 'حسام', 'زياد', 'مروان', 'أيمن', 'ماجد', 'سيف', 'جاسر', 'ناصر'];
const SHIRT = [1, 3, 4, 5, 2, 8, 6, 10, 7, 9, 11, 14, 15, 16, 17, 18];

const DIFFS = {
  easy:      { name: 'سهل',    react: 0.55, aim: 1.6, pass: 0.75, spd: 0.90, tackle: 0.35, gk: 0.55, dash: 0.1 },
  medium:    { name: 'متوسط',  react: 0.38, aim: 1.15, pass: 0.88, spd: 0.96, tackle: 0.55, gk: 0.75, dash: 0.25 },
  hard:      { name: 'صعب',    react: 0.24, aim: 0.8, pass: 0.95, spd: 1.01, tackle: 0.75, gk: 0.9, dash: 0.4 },
  legendary: { name: 'أسطوري', react: 0.14, aim: 0.55, pass: 1.0, spd: 1.06, tackle: 0.9, gk: 1.05, dash: 0.55 }
};

const KEYMAPS = {
  A: { name: 'المخطط A: WASD', move: ['KeyW', 'KeyA', 'KeyS', 'KeyD'], pass: 'KeyJ', shoot: 'KeyK', lob: 'KeyL', through: 'KeyI', dash: 'ShiftLeft', dodge: 'Space', switch: 'KeyQ',
    labels: { move: 'W A S D', pass: 'J', shoot: 'K', lob: 'L', through: 'I', dash: 'Shift', dodge: 'Space', switch: 'Q' } },
  B: { name: 'المخطط B: الأسهم', move: ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'], pass: 'KeyZ', shoot: 'KeyX', lob: 'KeyC', through: 'KeyV', dash: 'ShiftLeft', dodge: 'Space', switch: 'KeyA',
    labels: { move: 'الأسهم', pass: 'Z', shoot: 'X', lob: 'C', through: 'V', dash: 'Shift', dodge: 'Space', switch: 'A' } },
  P2: { name: 'اللاعب الثاني', move: ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'], pass: 'Comma', shoot: 'Period', lob: 'Slash', through: 'Semicolon', dash: 'ShiftRight', dodge: 'Quote', switch: 'BracketLeft',
    labels: { move: 'الأسهم', pass: ',', shoot: '.', lob: '/', through: ';', dash: 'Shift يمين', dodge: "'", switch: '[' } }
};
