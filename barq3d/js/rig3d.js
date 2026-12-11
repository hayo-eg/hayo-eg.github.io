/* BARQ FC 3D - rigged players (Quaternius Universal Base Characters, CC0).
   One skinned mesh per player, kit geometry built on the real skeleton, and a
   handful of retargeted clips packed into data/anim.bin. Everything here is
   behind the ?rig=1 flag; the instanced capsule players stay as the fallback. */
'use strict';

window.RIG3D = (function () {
  var T = null;
  var bodyScene = null, clips = null, ready = false, failed = false;
  var srcGeo = null, srcSkel = null, srcBind = null, cloneFn = null;
  var KIT = [
    { shirt: 0xc0392b, shorts: 0xf2f2f2, socks: 0xc0392b, boots: 0x141414, skin: 0xc98d63 },
    { shirt: 0xf2f2f2, shorts: 0xc0392b, socks: 0xf2f2f2, boots: 0x141414, skin: 0xc98d63 }
  ];

  function tint(geo, hex) {
    var n = geo.attributes.position.count, col = new Float32Array(n * 3), c = new T.Color(hex);
    for (var v = 0; v < n; v++) { col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b; }
    geo.setAttribute('color', new T.BufferAttribute(col, 3));
    return geo;
  }
  function skinTo(geo, idx, count) {
    var si = new Uint16Array(count * 4), sw = new Float32Array(count * 4);
    for (var v = 0; v < count; v++) { si[v * 4] = idx; sw[v * 4] = 1; }
    geo.setAttribute('skinIndex', new T.BufferAttribute(si, 4));
    geo.setAttribute('skinWeight', new T.BufferAttribute(sw, 4));
    return geo;
  }
  function tube(a, b, rTop, rBot, idx, seg) {
    var dir = new T.Vector3().subVectors(b, a), len = dir.length();
    var g = new T.CylinderGeometry(rTop, rBot, len, seg || 8, 1, true);
    g.translate(0, len / 2, 0);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.clone().normalize()));
    g.translate(a.x, a.y, a.z);
    return skinTo(g, idx, g.attributes.position.count);
  }
  function tubeBlend(a, b, rTop, rBot, boneA, boneB, seg) {
    var g = tube(a, b, rTop, rBot, boneA, seg);
    var pos = g.attributes.position, n = pos.count;
    var si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    var y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y), span = Math.max(0.001, y1 - y0);
    for (var v = 0; v < n; v++) {
      var t = Math.min(1, Math.max(0, (pos.getY(v) - y0) / span));
      si[v * 4] = boneA; si[v * 4 + 1] = boneB; sw[v * 4] = 1 - t; sw[v * 4 + 1] = t;
    }
    g.setAttribute('skinIndex', new T.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new T.BufferAttribute(sw, 4));
    return g;
  }
  function stripAttrs(geo) {
    var keep = ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'color'];
    for (var k in geo.attributes) if (keep.indexOf(k) < 0) geo.deleteAttribute(k);
    return geo;
  }
  function concatIndexed(geos) {
    var attrs = ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'color'];
    var vTotal = 0, iTotal = 0, i;
    for (i = 0; i < geos.length; i++) { vTotal += geos[i].attributes.position.count; iTotal += geos[i].index.count; }
    var out = new T.BufferGeometry();
    for (var a = 0; a < attrs.length; a++) {
      var name = attrs[a], first = geos[0].attributes[name];
      if (!first) continue;
      var arr = new first.array.constructor(vTotal * first.itemSize), off = 0;
      for (i = 0; i < geos.length; i++) {
        var at = geos[i].attributes[name];
        if (!at) continue;
        arr.set(at.array, off); off += at.array.length;
      }
      out.setAttribute(name, new T.BufferAttribute(arr, first.itemSize));
    }
    var idx = new geos[0].index.array.constructor(iTotal), io = 0, vo = 0;
    for (i = 0; i < geos.length; i++) {
      var gi = geos[i].index.array;
      for (var k = 0; k < gi.length; k++) idx[io + k] = gi[k] + vo;
      io += gi.length; vo += geos[i].attributes.position.count;
    }
    out.setIndex(new T.BufferAttribute(idx, 1));
    return out;
  }

  // vertex clustering: one representative vertex per cell keeps the skin
  // attributes, so the decimated body still skins correctly
  function decimate(geo, cell) {
    var pos = geo.attributes.position, n = pos.count;
    var seen = {}, remap = new Int32Array(n), reps = [], i;
    for (i = 0; i < n; i++) {
      var k = Math.round(pos.getX(i) / cell) + ',' + Math.round(pos.getY(i) / cell) + ',' + Math.round(pos.getZ(i) / cell);
      var r = seen[k];
      if (r === undefined) { r = reps.length; seen[k] = r; reps.push(i); }
      remap[i] = r;
    }
    var out = new T.BufferGeometry();
    ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'color'].forEach(function (name) {
      var src = geo.attributes[name];
      if (!src) return;
      var arr = new src.array.constructor(reps.length * src.itemSize);
      for (var v = 0; v < reps.length; v++) {
        for (var c = 0; c < src.itemSize; c++) arr[v * src.itemSize + c] = src.array[reps[v] * src.itemSize + c];
      }
      out.setAttribute(name, new T.BufferAttribute(arr, src.itemSize));
    });
    var si = geo.index.array, tri = [];
    for (i = 0; i < si.length; i += 3) {
      var a = remap[si[i]], b = remap[si[i + 1]], c2 = remap[si[i + 2]];
      if (a === b || b === c2 || a === c2) continue;
      tri.push(a, b, c2);
    }
    out.setIndex(new T.BufferAttribute(new Uint32Array(tri), 1));
    out.computeVertexNormals();
    return out;
  }

  // shirt with a torso profile: narrow waist, wider chest, tapered shoulders,
  // plus a collar, so it reads as a shirt from the front and the side
  function shirtTube(a, b, boneA, boneB, seg, topR) {
    var dir = new T.Vector3().subVectors(b, a), len = dir.length();
    var g = new T.CylinderGeometry(1, 1, len, seg, 8, true);
    var pos = g.attributes.position, i;
    for (i = 0; i < pos.count; i++) {
      var t = (pos.getY(i) + len / 2) / len;
      var r = 0.170 + 0.060 * Math.sin(Math.PI * Math.min(1, t / 0.62));
      if (t < 0.12) r *= 0.95;
      // shoulder yoke: the top of the shirt widens out to the arm roots so the
      // sleeve and the torso are one garment, not a tube with a gap at the deltoid
      if (topR) {
        var s2 = Math.max(0, Math.min(1, (t - 0.72) / 0.28));
        s2 = s2 * s2 * (3 - 2 * s2);
        r = r * (1 - s2) + topR * s2;
      }
      // squash front to back a little: a chest is wider than it is deep
      pos.setX(i, pos.getX(i) * r);
      pos.setZ(i, pos.getZ(i) * r * 0.82);
    }
    g.translate(0, len / 2, 0);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.clone().normalize()));
    g.translate(a.x, a.y, a.z);
    var n = pos.count;
    var si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    var y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y), span = Math.max(0.001, y1 - y0);
    for (var v = 0; v < n; v++) {
      var tt = Math.min(1, Math.max(0, (pos.getY(v) - y0) / span));
      si[v * 4] = boneA; si[v * 4 + 1] = boneB; sw[v * 4] = 1 - tt; sw[v * 4 + 1] = tt;
    }
    g.setAttribute('skinIndex', new T.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new T.BufferAttribute(sw, 4));
    return g;
  }

  function buildKit(root, skeleton, kit) {
    var HAIR = 0x241a12;
    root.updateMatrixWorld(true);
    var idx = {}, bones = skeleton.bones, i;
    for (i = 0; i < bones.length; i++) idx[bones[i].name] = i;
    bones.forEach(function (b) { b.updateWorldMatrix(true, false); });
    var P = function (n) { return root.worldToLocal(bones[idx[n]].getWorldPosition(new T.Vector3())); };
    var mid = function (a, b, t) { return a.clone().lerp(b, t === undefined ? 0.5 : t); };
    var pelvis = P('pelvis'), sp3 = P('spine_03');
    var hip = pelvis.clone(); hip.y -= 0.10;
    var shoulder = sp3.clone(); shoulder.y += 0.13;
    var armL = P('upperarm_l'), armR = P('upperarm_r');
    var halfW = Math.max(Math.abs(armL.x), Math.abs(armR.x));
    var parts = [];
    parts.push(tint(shirtTube(hip, shoulder, idx['pelvis'], idx['spine_02'], 18, Math.max(0.165, halfW * 1.02)), kit.shirt));
    // rounded shoulder cap on each arm root: fills the deltoid so no skin shows
    // between the torso and the sleeve, on any kit colour
    ['l', 'r'].forEach(function (side) {
      var up = P('upperarm_' + side), lo = P('lowerarm_' + side);
      var cap = new T.SphereGeometry(0.104, 12, 9);
      cap.scale(1.08, 0.96, 1.04);
      cap.translate(up.x, up.y + 0.02, up.z);
      parts.push(tint(skinTo(cap, idx['upperarm_' + side], cap.attributes.position.count), kit.shirt));
      // sleeve starts at the clavicle, not at the arm root, so it is one piece
      // with the torso instead of a patch sitting on the deltoid
      var cl = P('clavicle_' + side);
      var s0 = mid(cl, up, 0.35);
      parts.push(tint(tube(s0, mid(up, lo, 0.94), 0.104, 0.079, idx['upperarm_' + side], 10), kit.shirt));
    });
    var collarBase = shoulder.clone(); collarBase.y -= 0.06;
    parts.push(tint(tube(collarBase, shoulder, 0.064, 0.058, idx['spine_02'], 10), kit.shirt));
    var HEADB = idx['Head'] !== undefined ? idx['Head'] : idx['head'];
    if (HEADB !== undefined) {
      var hd = P(HEADB === idx['Head'] ? 'Head' : 'head');
      var hair = new T.SphereGeometry(0.107, 14, 10, 0, Math.PI * 2, 0, 1.48);
      hair.scale(1.0, 0.98, 1.04);
      hair.translate(hd.x, hd.y + 0.052, hd.z - 0.006);
      parts.push(tint(skinTo(hair, HEADB, hair.attributes.position.count), HAIR));
    }
    var waist = pelvis.clone(); waist.y += 0.06;
    parts.push(tint(tube(hip, waist, 0.207, 0.203, idx['pelvis'], 12), kit.shorts));
    ['l', 'r'].forEach(function (side) {
      var th = P('thigh_' + side), ca = P('calf_' + side), ft = P('foot_' + side);
      parts.push(tint(tube(th, mid(th, ca, 0.55), 0.132, 0.112, idx['thigh_' + side], 9), kit.shorts));
      parts.push(tint(tube(mid(th, ca, 0.62), ft, 0.077, 0.060, idx['calf_' + side], 9), kit.socks));
      var g = new T.BoxGeometry(0.118, 0.155, 0.30);
      g.translate(ft.x, ft.y - 0.085, ft.z + 0.06);
      parts.push(tint(skinTo(g, idx['foot_' + side], g.attributes.position.count), kit.boots));
    });
    parts.forEach(stripAttrs);
    return concatIndexed(parts);
  }

  function parseAnim(buf) {
    var dv = new DataView(buf);
    var magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (magic !== 'BQAN') throw new Error('bad anim file');
    var jl = dv.getUint32(4, true);
    var json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, jl)));
    var f32 = new Float32Array(buf, 8 + jl);
    var out = {};
    json.clips.forEach(function (c) {
      var tracks = c.tracks.map(function (t) {
        var times = f32.slice(t.tOff, t.tOff + t.tCount);
        var vals = f32.slice(t.vOff, t.vOff + t.vCount);
        var name = t.node + '.' + (t.path === 'quaternion' ? 'quaternion' : 'position');
        return t.path === 'quaternion'
          ? new T.QuaternionKeyframeTrack(name, times, vals)
          : new T.VectorKeyframeTrack(name, times, vals);
      });
      out[c.name] = new T.AnimationClip(c.name, c.duration, tracks);
    });
    return out;
  }

  async function load(opts) {
    opts = opts || {};
    try {
      T = window.THREE;
      var glm = await import('./rig/GLTFLoader.js');
      var skm = await import('./rig/SkeletonUtils.js');
      cloneFn = skm.clone;
      var v = (window.BARQ_V || '');
      var gltf = await new glm.GLTFLoader().loadAsync('data/body_flat.gltf' + (v ? '?v=' + v : ''));
      bodyScene = gltf.scene;
      var best = null;
      bodyScene.traverse(function (o) {
        if (o.isSkinnedMesh && (!best || o.geometry.attributes.position.count > best.geometry.attributes.position.count)) best = o;
      });
      if (!best) throw new Error('no skinned body');
      srcSkel = best.skeleton; srcBind = best.bindMatrix;
      var base = stripAttrs(best.geometry.clone());
      srcGeo = decimate(base, opts.cell || 0.035);
      var buf = await (await fetch('data/anim.bin' + (v ? '?v=' + v : ''))).arrayBuffer();
      clips = parseAnim(buf);
      ready = true;
      return { tris: srcGeo.index.count / 3, verts: srcGeo.attributes.position.count };
    } catch (e) {
      failed = true;
      console.warn('RIG3D load failed', e);
      return null;
    }
  }

  function makePlayer(team) {
    if (!ready) return null;
    var kit = KIT[team % KIT.length];
    var c = cloneFn(bodyScene);
    // the clone carries its own skeleton; the mesh has to bind to that one
    var cloneMesh = null;
    c.traverse(function (o) { if (o.isSkinnedMesh && !cloneMesh) cloneMesh = o; });
    var cloneSkel = cloneMesh.skeleton, cloneBind = cloneMesh.bindMatrix;
    var junk = [];
    c.traverse(function (o) { if (o.isMesh) junk.push(o); });
    junk.forEach(function (m) { if (m.parent) m.parent.remove(m); });
    var geo = concatIndexed([tint(srcGeo.clone(), kit.skin), buildKit(c, cloneSkel, kit)]);
    var mesh = new T.SkinnedMesh(geo, new T.MeshLambertMaterial({ vertexColors: true }));
    mesh.bind(cloneSkel, cloneBind);
    mesh.frustumCulled = false;
    c.add(mesh);
    var mixer = new T.AnimationMixer(c);
    var actions = {};
    Object.keys(clips).forEach(function (name) {
      var a = mixer.clipAction(clips[name]);
      a.enabled = true; a.setEffectiveWeight(0); a.play();
      actions[name] = a;
    });
    return { group: c, mixer: mixer, actions: actions, cur: null, mesh: mesh };
  }

  // sim state -> clip
  function clipFor(p, spd) {
    if (p.isGK) {
      if ((p.diveT || 0) > 0.0001) return 'Roll';
      if ((p.hold || 0) > 0) return 'Crouch_Idle_Loop';
      if ((p._gkRec || 0) > 0) return 'Jump_Land';
    }
    if (spd > 150) return 'Sprint_Loop';
    if (spd > 12) return 'Jog_Fwd_Loop';
    return 'Idle_Loop';
  }

  var UPV = null, XV = null, ZV = null, QL = null, QR = null;
  function ensureVectors() {
    if (UPV) return;
    UPV = new T.Vector3(0, 1, 0);
    XV = new T.Vector3(1, 0, 0);
    ZV = new T.Vector3(0, 0, 1);
    QL = new T.Quaternion();
    QR = new T.Quaternion();
  }

  function update(pl, p, dt) {
    ensureVectors();
    var spd = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    var runW = Math.min(1, spd / 165);

    // facing and lean straight from the sim: the Quaternius body faces +Z, which
    // is the same yaw the capsule rig uses
    var yaw = Math.atan2(Math.cos(p.face), Math.sin(p.face));
    pl.group.quaternion.setFromAxisAngle(UPV, yaw);
    if (runW > 0.02) {
      QL.setFromAxisAngle(XV, 0.16 * runW);
      pl.group.quaternion.multiply(QL);
    }
    var diving = p.isGK && (p.diveT || 0) > 0.0001;
    if (diving) pl.diveClock = (pl.diveClock || 0) + dt; else pl.diveClock = 0;
    if (diving) {
      var d = pl.diveClock;
      var push = Math.min(1, d / 0.10);                 // the push develops, it is not instant
      QR.setFromAxisAngle(ZV, 0.34 * push);
      pl.group.quaternion.multiply(QR);
      pl.group.position.y += 0.09 * Math.sin(Math.PI * Math.min(1, d / 0.34));   // off the ground, then down
    }

    var want = clipFor(p, spd);
    if (want !== pl.cur) {
      var prev = pl.cur && pl.actions[pl.cur];
      var next = pl.actions[want];
      if (next) {
        next.reset();
        next.setEffectiveWeight(1);
        next.setLoop((want === 'Roll' || want === 'Jump_Land') ? T.LoopOnce : T.LoopRepeat, Infinity);
        next.clampWhenFinished = true;
        next.play();
        if (prev && prev !== next) { prev.fadeOut(0.14); next.fadeIn(0.14); }
      }
      pl.cur = want;
    }
    var cur = pl.actions[pl.cur];
    if (cur) {
      var ts = 1;
      if (pl.cur === 'Jog_Fwd_Loop') ts = 0.75 + 0.75 * runW;
      else if (pl.cur === 'Sprint_Loop') ts = 0.85 + 0.45 * runW;
      else if (pl.cur === 'Roll') ts = (pl.diveClock || 0) < 0.10 ? 0.5 : 1.9;
      else if (pl.cur === 'Jump_Land') ts = 1.25;
      cur.setEffectiveTimeScale(ts);
    }
    pl.mixer.update(dt);
  }

  return {
    load: load,
    makePlayer: makePlayer,
    update: update,
    get ready() { return ready; },
    get failed() { return failed; }
  };
})();
