// Runs the BARQ FC simulation with NO browser, canvas or audio: proof that sim and renderer are separate.
// usage: node dev/headless-sim.js   (from the barq folder)
const fs = require('fs'), vm = require('vm'), path = require('path');
const ctx = { console, Math, Date, setTimeout }; ctx.window = ctx; vm.createContext(ctx);
let src = ['data', 'game', 'ai'].map(f => fs.readFileSync(path.join(__dirname, '../js/' + f + '.js'), 'utf8')).join('\n');
src = 'const SFX = new Proxy({}, { get: () => () => {} });\n' + src; // sound is optional: stub it
src += `
initMatch({ teams: [0, 3], forms: ['4-3-3', '4-4-2'], minutes: 3, diff: 'medium', humans: [null, null], scheme: 'A' });
G.inputs = [null, null];
let n = 0; while (G.phase !== 'full' && n < 60 * 60 * 3 * 2 + 5000) { stepMatch(1 / 60); n++; }
console.log('full time', JSON.stringify(G.score), 'steps', n, 'passes', G.stats.map(s => s.passes));
`;
vm.runInContext(src, ctx);
