/* BARQ FC 3D - rigged players (Quaternius Universal Base Characters, CC0).
   One skinned mesh per player, kit geometry built on the real skeleton, and a
   handful of retargeted clips packed into data/anim.bin. Everything here is
   on by default; ?rig=0 forces the instanced capsule players back, and any load
   failure falls back to them automatically. */
'use strict';

window.RIG3D = (function () {
  var T = null;
  var bodyScene = null, clips = null, ready = false, failed = false;
  var srcGeo = null, srcSkel = null, srcBind = null, cloneFn = null;
  var KIT = [
    { shirt: 0xc0392b, shorts: 0xf2f2f2, socks: 0xc0392b, boots: 0x141414, skin: 0xc98d63 },
    { shirt: 0xf2f2f2, shorts: 0xc0392b, socks: 0xf2f2f2, boots: 0x141414, skin: 0xc98d63 },
    // referee: black shirt, shorts and socks, so the card has someone showing it
    { shirt: 0x161a22, shorts: 0x161a22, socks: 0x161a22, boots: 0x0b0e14, skin: 0xc98d63 }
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
  function shirtTube(a, b, boneA, boneB, seg, topR, chestR, waistR) {
    var dir = new T.Vector3().subVectors(b, a), len = dir.length();
    var g = new T.CylinderGeometry(1, 1, len, seg, 8, true);
    var pos = g.attributes.position, i;
    for (i = 0; i < pos.count; i++) {
      var t = (pos.getY(i) + len / 2) / len;
      var r = waistR * 1.02 + (chestR * 1.14 - waistR * 1.02) * Math.sin(Math.PI * Math.min(1, t / 0.62));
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

  // Measure the real body before clothing it: for every bone, the 82nd
  // percentile distance of its own vertices from the bone axis. That gives the
  // actual arm, thigh, calf and skull radius instead of guessed constants, so a
  // sleeve is always wider than the arm inside it and skin cannot poke through.
  function measureBones(srcGeo, P, bones) {
    var pos = srcGeo.attributes.position;
    var si = srcGeo.attributes.skinIndex.array, sw = srcGeo.attributes.skinWeight.array;
    var groups = {}, v, k;
    for (v = 0; v < pos.count; v++) {
      var best = -1, bi = 0;
      for (k = 0; k < 4; k++) { var w = sw[v * 4 + k]; if (w > best) { best = w; bi = si[v * 4 + k]; } }
      var nm = bones[bi] && bones[bi].name;
      if (!nm) continue;
      (groups[nm] || (groups[nm] = [])).push([pos.getX(v), pos.getY(v), pos.getZ(v)]);
    }
    var out = {};
    Object.keys(groups).forEach(function (nm) {
      var g = groups[nm];
      if (g.length < 6) return;
      var bx = 0, by = 0, bz = 0, i;
      for (i = 0; i < g.length; i++) { bx += g[i][0]; by += g[i][1]; bz += g[i][2]; }
      bx /= g.length; by /= g.length; bz /= g.length;
      var b = P(nm), dx = bx - b.x, dy = by - b.y, dz = bz - b.z;
      var L = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      dx /= L; dy /= L; dz /= L;
      var ds = [];
      for (i = 0; i < g.length; i++) {
        var vx = g[i][0] - b.x, vy = g[i][1] - b.y, vz = g[i][2] - b.z;
        var t = vx * dx + vy * dy + vz * dz;
        var px = vx - t * dx, py = vy - t * dy, pz = vz - t * dz;
        ds.push(Math.sqrt(px * px + py * py + pz * pz));
      }
      ds.sort(function (a, c) { return a - c; });
      out[nm] = { r: ds[Math.min(ds.length - 1, Math.floor(ds.length * 0.82))], len: L };
    });
    return out;
  }

  // tube from a to b with the skin weights blended along the axis (not along
  // world Y), so a sleeve can belong to the torso at its top edge and to the
  // arm at its hem and still bend in the middle
  function axisTube(a, b, rTop, rBot, boneA, boneB, seg) {
    var dir = new T.Vector3().subVectors(b, a), len = dir.length() || 0.001;
    var g = new T.CylinderGeometry(rTop, rBot, len, seg || 10, 1, true);
    g.translate(0, len / 2, 0);
    var q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.clone().normalize());
    g.applyQuaternion(q);
    g.translate(a.x, a.y, a.z);
    var pos = g.attributes.position, n = pos.count, i;
    var si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    var ux = dir.x / len, uy = dir.y / len, uz = dir.z / len;
    for (i = 0; i < n; i++) {
      var vx = pos.getX(i) - a.x, vy = pos.getY(i) - a.y, vz = pos.getZ(i) - a.z;
      var t = Math.max(0, Math.min(1, (vx * ux + vy * uy + vz * uz) / len));
      var e = t * t * (3 - 2 * t);
      si[i * 4] = boneA; si[i * 4 + 1] = boneB; sw[i * 4] = 1 - e; sw[i * 4 + 1] = e;
    }
    g.setAttribute('skinIndex', new T.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new T.BufferAttribute(sw, 4));
    return g;
  }

  // The kit is painted onto the body's own surface instead of built as tubes
  // around it. A tube can always be narrower than the arm inside it somewhere,
  // which is what produced bare patches, shoulder pads and sock barrels; a
  // painted surface cannot separate from the body, because it is the body.
  function paintBody(srcGeo, root, skeleton, kit) {
    var g = srcGeo.clone();
    var pos = g.attributes.position;
    var si = g.attributes.skinIndex.array, sw = g.attributes.skinWeight.array;
    var bones = skeleton.bones, idx = {}, i;
    for (i = 0; i < bones.length; i++) idx[bones[i].name] = i;
    root.updateMatrixWorld(true);
    bones.forEach(function (b) { b.updateWorldMatrix(true, false); });
    var P = function (n) {
      return idx[n] === undefined ? null : root.worldToLocal(bones[idx[n]].getWorldPosition(new T.Vector3()));
    };
    var M = measureBones(srcGeo, function (n) { return P(n) || new T.Vector3(); }, bones);
    var hipY = P('pelvis').y;
    var ankleY = Math.max(P('foot_l').y, P('foot_r').y) + 0.035;
    var headP = P('Head') || P('head');
    var headR = (M['Head'] && M['Head'].r) || 0.098;
    var hairY = headP.y + headR * 0.52;
    var armL = [P('upperarm_l'), P('lowerarm_l')], armR = [P('upperarm_r'), P('lowerarm_r')];
    var thL = [P('thigh_l'), P('calf_l')], thR = [P('thigh_r'), P('calf_r')];
    function frac(a, b, x, y, z) {
      var dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      var L2 = dx * dx + dy * dy + dz * dz || 1;
      return ((x - a.x) * dx + (y - a.y) * dy + (z - a.z) * dz) / L2;
    }
    // which garment each vertex belongs to, worked out once from the skeleton;
    // the colours are written from this afterwards, so a player can change kit
    // (club, national side, keeper) without rebuilding any geometry
    var part = new Uint8Array(pos.count);
    for (var v = 0; v < pos.count; v++) {
      var best = -1, bi = 0, k;
      for (k = 0; k < 4; k++) { var w = sw[v * 4 + k]; if (w > best) { best = w; bi = si[v * 4 + k]; } }
      var nm = bones[bi] ? bones[bi].name : '';
      var x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      var pt = PART_SKIN;
      if (/^(spine_|neck|clavicle)/.test(nm)) pt = PART_SHIRT;
      else if (nm === 'pelvis') pt = (y > hipY + 0.085) ? PART_SHIRT : PART_SHORTS;
      else if (/^thigh_/.test(nm)) {
        var A = /_l$/.test(nm) ? thL : thR;
        pt = frac(A[0], A[1], x, y, z) < 0.45 ? PART_SHORTS : PART_SKIN;
      } else if (/^calf_/.test(nm)) pt = (y < ankleY) ? PART_BOOTS : PART_SOCKS;
      else if (/^foot_|^toe|^ball_/.test(nm)) pt = PART_BOOTS;
      else if (/^upperarm_/.test(nm)) {
        var B = /_l$/.test(nm) ? armL : armR;
        pt = frac(B[0], B[1], x, y, z) < 0.62 ? PART_SHIRT : PART_SKIN;
      } else if (nm === 'Head' || nm === 'head') pt = (y > hairY) ? PART_HAIR : PART_SKIN;
      if (y < ankleY && !/^Head/.test(nm)) pt = PART_BOOTS;
      part[v] = pt;
    }
    g.setAttribute('color', new T.BufferAttribute(new Float32Array(pos.count * 3), 3));
    g.userData.part = part;
    applyKit(g, kit);
    return stripAttrs(g);
  }

  var PART_SKIN = 0, PART_SHIRT = 1, PART_SHORTS = 2, PART_SOCKS = 3, PART_BOOTS = 4, PART_HAIR = 5;

  // write the kit colours onto the body surface from the garment map
  function applyKit(g, kit) {
    var part = g.userData.part, col = g.attributes.color, a = col.array;
    if (!part || !a) return;
    var pal = [
      new T.Color(kit.skin === undefined ? 0xc98d63 : kit.skin),
      new T.Color(kit.shirt), new T.Color(kit.shorts), new T.Color(kit.socks),
      new T.Color(kit.boots === undefined ? 0x141414 : kit.boots), new T.Color(0x241a12)
    ];
    for (var v = 0; v < part.length; v++) {
      var c = pal[part[v]] || pal[0];
      a[v * 3] = c.r; a[v * 3 + 1] = c.g; a[v * 3 + 2] = c.b;
    }
    col.needsUpdate = true;
  }

  function buildKit(root, skeleton, kit, srcGeo) {
    var HAIR = 0x241a12;
    root.updateMatrixWorld(true);
    var idx = {}, bones = skeleton.bones, i;
    for (i = 0; i < bones.length; i++) idx[bones[i].name] = i;
    bones.forEach(function (b) { b.updateWorldMatrix(true, false); });
    var P = function (n) { return root.worldToLocal(bones[idx[n]].getWorldPosition(new T.Vector3())); };
    var mid = function (a, b, t) { return a.clone().lerp(b, t === undefined ? 0.5 : t); };
    var M = srcGeo ? measureBones(srcGeo, P, bones) : {};
    var R = function (n, fb) { return (M[n] && M[n].r) ? Math.max(M[n].r, fb) : fb; };

    var pelvis = P('pelvis'), sp3 = P('spine_03');
    var hip = pelvis.clone(); hip.y -= 0.10;
    var shoulder = sp3.clone(); shoulder.y += 0.13;
    var parts = [];

    var chestR = R('spine_02', 0.150), waistR = R('spine_01', 0.135);
    var armR = Math.max(R('upperarm_l', 0.052), R('upperarm_r', 0.052));
    var clavW = Math.max(Math.abs(P('clavicle_l').x), Math.abs(P('clavicle_r').x));
    var topR = Math.max(clavW + armR * 0.85, chestR * 1.16);
    parts.push(tint(shirtTube(hip, shoulder, idx['pelvis'], idx['spine_02'], 18, topR, chestR, waistR), kit.shirt));

    // sleeve: starts inside the torso and runs past the deltoid, wider than the
    // measured arm at every point. Top belongs to the spine, hem to the arm, so
    // it bends with the shoulder instead of swinging out as a pad.
    ['l', 'r'].forEach(function (side) {
      var cl = P('clavicle_' + side), up = P('upperarm_' + side), lo = P('lowerarm_' + side);
      var s0 = mid(cl, up, 0.42), s1 = mid(up, lo, 0.58);
      parts.push(tint(axisTube(s0, s1, armR * 1.42, armR * 1.20, idx['spine_02'], idx['upperarm_' + side], 12), kit.shirt));
    });

    var collarBase = shoulder.clone(); collarBase.y -= 0.055;
    parts.push(tint(tube(collarBase, shoulder, 0.062, 0.055, idx['spine_02'], 10), kit.shirt));

    var waist = pelvis.clone(); waist.y += 0.06;
    var hipR = R('pelvis', 0.19);
    parts.push(tint(tube(hip, waist, hipR * 1.08, hipR * 1.06, idx['pelvis'], 14), kit.shorts));

    ['l', 'r'].forEach(function (side) {
      var th = P('thigh_' + side), ca = P('calf_' + side), ft = P('foot_' + side);
      var thR = R('thigh_' + side, 0.082), caR = R('calf_' + side, 0.058), ftR = R('foot_' + side, 0.045);
      parts.push(tint(tube(th, mid(th, ca, 0.52), thR * 1.24, thR * 1.10, idx['thigh_' + side], 10), kit.shorts));
      parts.push(tint(tube(mid(th, ca, 0.60), ft, caR * 1.22, caR * 1.10, idx['calf_' + side], 10), kit.socks));
      var bw = Math.max(0.10, ftR * 2.5), bl = Math.max(0.26, ftR * 5.6);
      var g = new T.BoxGeometry(bw, bw * 1.15, bl);
      g.translate(ft.x, ft.y - bw * 0.62, ft.z + bl * 0.16);
      parts.push(tint(skinTo(g, idx['foot_' + side], g.attributes.position.count), kit.boots));
    });

    // hair: a crown cap that starts behind the hairline, sized to the real skull
    var HEADB = idx['Head'] !== undefined ? idx['Head'] : idx['head'];
    if (HEADB !== undefined) {
      var hd = P(HEADB === idx['Head'] ? 'Head' : 'head');
      var hr = R('Head', 0.098);
      // sit the cap on the crown: the measured centroid of the head verts is the
      // skull centre, so the cap is centred just above it and stops above the brow
      var hoff = (M['Head'] && M['Head'].len) ? M['Head'].len * 0.92 : hr * 1.1;
      var hair = new T.SphereGeometry(hr * 1.07, 16, 12, 0, Math.PI * 2, 0, 1.34);
      hair.scale(1.0, 1.0, 1.04);
      hair.translate(hd.x, hd.y + hoff, hd.z - hr * 0.06);
      parts.push(tint(skinTo(hair, HEADB, hair.attributes.position.count), HAIR));
    }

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
    // kit index 2 is the referee; the two teams alternate 0/1 whatever the
    // array length is, so adding the referee kit cannot change a player's kit
    var kit = KIT[team === 2 ? 2 : (team % 2)];
    var c = cloneFn(bodyScene);
    // the clone carries its own skeleton; the mesh has to bind to that one
    var cloneMesh = null;
    c.traverse(function (o) { if (o.isSkinnedMesh && !cloneMesh) cloneMesh = o; });
    var cloneSkel = cloneMesh.skeleton, cloneBind = cloneMesh.bindMatrix;
    var junk = [];
    c.traverse(function (o) { if (o.isMesh) junk.push(o); });
    junk.forEach(function (m) { if (m.parent) m.parent.remove(m); });
    var geo = paintBody(srcGeo, c, cloneSkel, kit);
    var mesh = new T.SkinnedMesh(geo, new T.MeshLambertMaterial({ vertexColors: true }));
    mesh.bind(cloneSkel, cloneBind);
    mesh.frustumCulled = false;
    c.add(mesh);
    // dive reach: both arms swing up and forward as the dive develops, applied
    // after the mixer so the clip cannot overwrite it
    var bm = {};
    cloneSkel.bones.forEach(function (b) { bm[b.name] = b; });
    var aL = bm['upperarm_l'] || bm['UpperArm_L'], aR = bm['upperarm_r'] || bm['UpperArm_R'];
    var fL = bm['lowerarm_l'] || bm['LowerArm_L'], fR = bm['lowerarm_r'] || bm['LowerArm_R'];
    var baseA = aL ? { l: aL.quaternion.clone(), r: aR.quaternion.clone(),
                       fl: fL ? fL.quaternion.clone() : null, fr: fR ? fR.quaternion.clone() : null } : null;
    var qx = new T.Quaternion(), AX = new T.Vector3(1, 0, 0);
    function reach(e) {
      if (!baseA || !aL) return;
      qx.setFromAxisAngle(AX, -2.05 * e);
      aL.quaternion.copy(baseA.l).multiply(qx);
      aR.quaternion.copy(baseA.r).multiply(qx);
      if (fL && baseA.fl) { fL.quaternion.copy(baseA.fl); }
      if (fR && baseA.fr) { fR.quaternion.copy(baseA.fr); }
    }
    // goal celebration: both arms thrown up, with a small splay so it reads as
    // a V rather than two arms stuck together above the head
    function cheer(e) {
      if (!baseA || !aL) return;
      var qz = new T.Quaternion();
      qx.setFromAxisAngle(AX, -2.35 * e);
      qz.setFromAxisAngle(ZV, 0.42 * e);
      aL.quaternion.copy(baseA.l).multiply(qx).multiply(qz);
      qz.setFromAxisAngle(ZV, -0.42 * e);
      aR.quaternion.copy(baseA.r).multiply(qx).multiply(qz);
      if (fL && baseA.fl) fL.quaternion.copy(baseA.fl);
      if (fR && baseA.fr) fR.quaternion.copy(baseA.fr);
    }
    // referee holding the card up: right arm straight overhead
    function armUp(e) {
      if (!baseA || !aR) return;
      var qz2 = new T.Quaternion();
      qx.setFromAxisAngle(AX, -2.35 * e);
      qz2.setFromAxisAngle(ZV, -0.85 * e);
      aR.quaternion.copy(baseA.r).multiply(qx).multiply(qz2);
      if (fR && baseA.fr) fR.quaternion.copy(baseA.fr);
    }
    // where the card goes: the referee's right hand, whatever the arm is doing
    var handBone = bm['hand_r'] || bm['Hand_R'] || fR || aR;
    function hand(out) {
      if (!handBone) return null;
      handBone.updateWorldMatrix(true, false);
      return handBone.getWorldPosition(out || new T.Vector3());
    }
    var mixer = new T.AnimationMixer(c);
    c.userData.reach = reach;
    var actions = {};
    Object.keys(clips).forEach(function (name) {
      var a = mixer.clipAction(clips[name]);
      a.enabled = true; a.setEffectiveWeight(0); a.play();
      actions[name] = a;
    });
    function setKit(k) { try { applyKit(mesh.geometry, k); } catch (e) { } }
    return { group: c, mixer: mixer, actions: actions, cur: null, mesh: mesh, reach: reach,
             cheer: cheer, armUp: armUp, hand: hand, setKit: setKit };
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

  function update(pl, p, dt, cele) {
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
    // Keeper dive, driven from the sim state rather than from a clip. The Roll
    // clip that was supposed to carry it plays but its pose stays on his feet,
    // so the dive is built here: a push off the ground, the body going over
    // sideways toward the ball, and a reach with both arms.
    var GETUP_T = 0.55;
    var diving = p.isGK && (p.diveT || 0) > 0.0001;
    var prevProg = pl._prog || 0;
    if (diving) {
      pl.diveClock = (pl.diveClock || 0) + dt;
      pl.getup = 0;
      pl.diveSide = (G.ball && (G.ball.y - p.y) < 0) ? -1 : 1;
    } else {
      pl.diveClock = 0;
      // he was on the floor a frame ago: push back up over half a second instead
      // of snapping to standing
      if (prevProg > 0.25 && !pl.getup) pl.getup = GETUP_T;
    }
    var diveMax = Math.max(0.35, p._diveMax || 0.35);
    var prog = diving ? Math.max(prevProg, 1 - (p.diveT || 0) / diveMax) : 0;
    pl._prog = prog;
    if (prog > 0) {
      var push = Math.min(1, prog / 0.30);              // the push develops, it is not instant
      var ease = push * push * (3 - 2 * push);
      var side = pl.diveSide || 1;
      QR.setFromAxisAngle(ZV, 1.28 * ease * side);      // over onto his side, toward the ball
      pl.group.quaternion.multiply(QR);
      pl.group.position.y += 0.34 * Math.sin(Math.PI * Math.min(1, 0.12 + prog * 0.88));
      pl._reach = ease;                                 // arms lead the dive
    } else if (pl.getup > 0) {
      // the get-up: still over on his side, then up off the turf
      pl.getup = Math.max(0, pl.getup - dt);
      var u = pl.getup / GETUP_T, ge = u * u * (3 - 2 * u);
      QR.setFromAxisAngle(ZV, 1.28 * ge * (pl.diveSide || 1));
      pl.group.quaternion.multiply(QR);
      QL.setFromAxisAngle(XV, -0.42 * Math.sin(Math.PI * (1 - u)));   // hunched over while pushing up
      pl.group.quaternion.multiply(QL);
      pl.group.position.y += 0.30 * Math.sin(Math.PI * Math.min(1, 0.12 + ge * 0.88)) * ge;
      pl._reach = ge * 0.6;
    } else pl._reach = 0;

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
    // goal celebration: the scoring team's outfield players throw both arms up
    // and hop on the spot. Read from the sim's goal phase, so the shared 2D
    // engine is not touched.
    var celeW = 0, celePh = 0;
    if (cele && cele.team === p.team && !p.isGK && prog === 0 && !pl.getup) {
      var ct = (cele.t || 0) - 0.45;
      if (ct > 0) { celeW = Math.min(1, ct / 0.30); celePh = ct; }
    }
    pl._cele = celeW;
    pl.mixer.update(dt);
    if (celeW > 0 && pl.cheer) {
      pl.cheer(celeW);
      pl.group.position.y += 0.17 * Math.abs(Math.sin(celePh * 6.2)) * celeW;
    } else if (pl._reach && pl.reach) pl.reach(pl._reach);
  }

  return {
    load: load,
    makePlayer: makePlayer,
    update: update,
    get ready() { return ready; },
    get failed() { return failed; }
  };
})();
