/* BARQ FC - generated sound (Web Audio, no files) */
'use strict';
const SFX = (() => {
  let ctx = null, master = null, crowdGain = null, muted = false, noiseBuf = null, held = false, active = false, excite = 0;
  function init() {
    if (ctx) { if (ctx.state === 'suspended' && !held) ctx.resume(); return; }
    if (held) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.8; master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // ambient crowd: looped noise through a band filter
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 600; f.Q.value = 0.5;
    crowdGain = ctx.createGain(); crowdGain.gain.value = active ? 0.04 : 0;
    src.connect(f); f.connect(crowdGain); crowdGain.connect(master); src.start();
  }
  function noise(dur, freq, q, vol, type, when) {
    if (!ctx) return;
    const t = ctx.currentTime + (when || 0);
    const s = ctx.createBufferSource(); s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type || 'bandpass'; f.frequency.value = freq; f.Q.value = q || 1;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.02, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  function tone(freq, dur, vol, type, when, slideTo) {
    if (!ctx) return;
    const t = ctx.currentTime + (when || 0);
    const o = ctx.createOscillator(); o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function whistleOne(dur, when) {
    if (!ctx) return;
    const t = ctx.currentTime + (when || 0);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 2900;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 38;
    const lg = ctx.createGain(); lg.gain.value = 140; lfo.connect(lg); lg.connect(o.frequency);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
    g.gain.setValueAtTime(0.35, t + dur - 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); lfo.start(t); o.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
  }
  return {
    init,
    state() { return ctx ? ctx.state : 'none'; },
    // hold(true): page hidden or game paused -> silence everything (suspends the whole audio graph, nothing keeps scheduling)
    hold(h) {
      h = !!h; if (h === held) return; held = h; if (!ctx) return;
      if (held) { try { master.gain.cancelScheduledValues(ctx.currentTime); } catch (e) { } ctx.suspend && ctx.suspend(); }
      else if (ctx.state === 'suspended' || ctx.state === 'interrupted') ctx.resume && ctx.resume();
    },
    // crowd ambience only while a live match is on screen
    setActive(a) {
      a = !!a; if (a === active) return; active = a;
      if (ctx && crowdGain) crowdGain.gain.setTargetAtTime(a ? 0.03 + 0.17 * excite : 0, ctx.currentTime, a ? 0.3 : 0.12);
    },
    setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : 0.8; },
    isMuted() { return muted; },
    whistle(kind) {
      if (kind === 'long') whistleOne(0.9);
      else if (kind === 'triple') { whistleOne(0.45); whistleOne(0.45, 0.55); whistleOne(1.0, 1.1); }
      else whistleOne(0.35);
    },
    kick(p) { p = Math.max(0.2, Math.min(1, p || 0.5)); noise(0.09, 220 + 300 * p, 1.2, 0.5 * p + 0.15); tone(120, 0.08, 0.35 * p, 'sine', 0, 60); },
    bounce(v) { tone(90, 0.1, Math.min(0.3, v / 300), 'sine', 0, 50); },
    post() { tone(900, 0.35, 0.3, 'triangle', 0, 700); noise(0.1, 1500, 3, 0.3); },
    net() { noise(0.45, 900, 0.6, 0.45, 'bandpass'); tone(70, 0.4, 0.3, 'sine', 0, 40); },
    tackle() { noise(0.12, 300, 0.8, 0.5); tone(80, 0.12, 0.35, 'sine'); },
    save() { noise(0.1, 700, 1, 0.5); tone(150, 0.1, 0.3, 'sine', 0, 80); },
    click() { tone(660, 0.06, 0.15, 'square'); },
    card() { tone(520, 0.12, 0.2, 'square'); tone(780, 0.14, 0.2, 'square', 0.1); },
    cheer(size) {
      if (!ctx) return; size = size || 1;
      noise(2.2 * size, 700, 0.4, 0.5 * Math.min(1, size), 'bandpass');
      noise(2.6 * size, 1800, 0.5, 0.3 * Math.min(1, size), 'bandpass', 0.1);
      tone(220, 1.5 * size, 0.06, 'sawtooth', 0, 260);
    },
    groan() { noise(1.0, 380, 0.7, 0.35, 'bandpass'); tone(200, 0.9, 0.08, 'sawtooth', 0, 120); },
    oh() { noise(0.7, 900, 0.5, 0.25, 'bandpass'); tone(330, 0.6, 0.06, 'sawtooth', 0, 440); },
    setExcite(x) {
      excite = x; if (!ctx || !crowdGain || !active) return;
      crowdGain.gain.setTargetAtTime(0.03 + 0.17 * x, ctx.currentTime, 0.2);
    }
  };
})();
