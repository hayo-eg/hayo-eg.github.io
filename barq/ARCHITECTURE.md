# BARQ FC architecture: simulation vs renderer

Plain script tags, no build step, globals. Load order is in index.html.

## SIMULATION (pure logic, no ctx / canvas / DOM): js/data.js, js/game.js, js/ai.js
- data.js: PITCH (P), TEAMS, FORMATIONS, DIFFS, KEYMAPS. Pitch is P.L x P.W units (about 1800 x 1100), x along the length. Team 0 attacks +x, team 1 attacks -x.
- game.js: global state `G`, ball physics (stepBall), kickBall, passPlan, pickTarget, tackles and fouls, offside, referee, restarts, goal flow, GK saves (stepPickups).
- ai.js: humanIntent (reads G.inputs), aiIntent, carrierAI, gkAI, movePlayer, separate, and the entry point `stepMatch(dtSeconds)`.
- Entry points: `initMatch({teams:[i,j], forms:[f,f], minutes, diff, humans:[0|null, 0|null], scheme})`, then `G.inputs = [inputObj|null, ...]`, then call `stepMatch(dt)` once per frame.
- Input object: `{dx, dy, raw:{pass,shoot,lob,through,dash,dodge,switch,curl}, prev:{same keys}}`. dx,dy is the stick (-1..1). Set `raw` flags each frame (stepMatch copies raw to prev). Helper mkInput() lives in ui.js.
- Plain state the renderer reads:
  - G.players[]: {team, idx, x, y, vx, vy, face (radians), num, name, isGK, grp, stamina, dashing, tackleT, dodgeT, stunT, diveT, celeb, yellow, red, frozen, kit via G.teams[team].kit/kit2}
  - G.ball: {x, y, z, vx, vy, vz, spin, owner, last, target, shotBy, aim}. z is height; vz vertical speed; GRAV=520.
  - G.score [a,b], G.half, G.clock (match seconds), G.phase ('kickoff'|'play'|'dead'|'goal'|'halftime'|'full'|'menu'), G.restart {type,team,x,y,taker}, G.stats[], G.teams[{human, ctrl, dir, kit, kit2, def}], G.ref (referee), G.diff.
  - Event-like state the renderer should poll: G.goalInfo ({side,team,scorer,own,stage,t}), G.banner ({text,sub,t,kind}), G.flag (offside flag), G.cardShow ({x,y,kind,t}), G.fx[] (particles), G.net[], G.excite, G.shake, G.ts (time scale: slow-mo on goals).
  - T.passTgt / T.passAim on G.teams[i]: the human's pass target preview (draw a ring/marker).
- Sound: the sim calls `SFX.kick/save/tackle/whistle/...` (audio.js, Web Audio, optional). A headless run or a 3D build can stub SFX or reuse audio.js unchanged.
- Headless proof: `node dev/headless-sim.js` plays a full AI-vs-AI match with no browser.

## RENDERER (all ctx.* calls): js/render.js (+ DOM in js/ui.js)
- render.js owns the canvas: R (viewport), camera (G.cam is written by updateCamera() here only), sx()/sy() world-to-screen projection, drawCrowd/drawPitch/drawNet/drawPost/drawPlayer/drawBall/drawRef/drawFlag/drawIndicators/drawFx/drawHUD and render(). It only reads G and never changes game rules.
- ui.js: menus, keyboard + touch input (writes G.inputs), the main loop (calls stepMatch then render), pause and end screens.
- Boundary: everything in data.js, game.js and ai.js can be reused unchanged by another renderer (for example three.js). Replace render.js and the canvas parts of ui.js, keep the input writer and the loop.
