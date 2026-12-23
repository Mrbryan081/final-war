/* FINAL WAR summons + environment models (Quaternius CC0).
   Chimera: Quaternius Wolf (Ultimate Animated Animals) recolored tawny +
   procedural lion mane, goat head/horns on the back, snake tail and wings.
   Fire dragon: Quaternius Dragon (Ultimate Monsters), recolored fiery.
   Environment: Stylized Nature MegaKit + Medieval Village MegaKit pieces,
   instanced in spatial chunks; buildings assembled from medieval pieces.
   All packs CC0 1.0; see assets/LICENSE.txt. If a model fails to load the
   game falls back to the previous procedural beast/environment. */
(function () {
  "use strict";
  var Q = window.__fwQ3D;
  if (!Q) return;

  var SUMMON_FILES = { chimera: "assets/ChimeraWolf.glb", dragon: "assets/FireDragon.glb" };
  var ENV_FILES = {
    treeA: "assets/EnvTreeA.glb", treeB: "assets/EnvTreeB.glb", pine: "assets/EnvPine.glb",
    bush: "assets/EnvBush.glb", rock: "assets/EnvRock.glb", rockB: "assets/EnvRockB.glb",
    grass: "assets/EnvGrass.glb", flower: "assets/EnvFlower.glb", fern: "assets/EnvFern.glb",
    plant: "assets/EnvPlant.glb", pebble: "assets/EnvPebble.glb",
    wall: "assets/EnvWall.glb", wallDoor: "assets/EnvWallDoor.glb", wallWindow: "assets/EnvWallWindow.glb",
    roof: "assets/EnvRoof.glb", fence: "assets/EnvFence.glb", wagon: "assets/EnvWagon.glb",
    crate: "assets/EnvCrate.glb", chimney: "assets/EnvChimney.glb", floor: "assets/EnvFloor.glb"
  };
  var status = { ready: false, envReady: false, failed: [], instances: 0, envCounts: {}, envDrawMeshes: 0 };
  window.__fwSummons = status;

  /* ---------- GLB parsing (shared with the character loader approach) ---------- */
  var COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  var TYPE_N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  function parseGLB(buf) {
    var dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not glb");
    var jsonLen = dv.getUint32(12, true);
    var json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
    var binOff = 20 + jsonLen;
    var binLen = dv.getUint32(binOff, true);
    return { json: json, bin: new Uint8Array(buf, binOff + 8, binLen) };
  }
  function readAccessor(g, idx) {
    var acc = g.json.accessors[idx];
    var view = g.json.bufferViews[acc.bufferView];
    var Arr = COMP[acc.componentType], n = TYPE_N[acc.type], count = acc.count;
    var stride = view.byteStride || Arr.BYTES_PER_ELEMENT * n;
    var base = (view.byteOffset || 0) + (acc.byteOffset || 0);
    var out = new Arr(count * n);
    var src = new Arr(g.bin.buffer, g.bin.byteOffset, Math.floor(g.bin.byteLength / Arr.BYTES_PER_ELEMENT));
    var elemStride = stride / Arr.BYTES_PER_ELEMENT;
    for (var i = 0; i < count; i++) {
      var s = base / Arr.BYTES_PER_ELEMENT + i * elemStride;
      for (var k = 0; k < n; k++) out[i * n + k] = src[s + k];
    }
    return out;
  }
  function loadTexture(g, imgIdx) {
    return new Promise(function (resolve) {
      var img = g.json.images[imgIdx];
      var view = g.json.bufferViews[img.bufferView];
      var bytes = g.bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
      var url = URL.createObjectURL(new Blob([bytes], { type: img.mimeType || "image/png" }));
      var el = new Image();
      el.onload = function () {
        var tex = new Q.Texture(el);
        tex.flipY = false; tex.colorSpace = "srgb";
        tex.wrapS = 1000; tex.wrapT = 1000;
        tex.magFilter = 1006; tex.minFilter = 1008; tex.anisotropy = 4;
        tex.needsUpdate = true;
        resolve(tex);
      };
      el.onerror = function () { resolve(null); };
      el.src = url;
    });
  }
  function buildTemplate(g) {
    var json = g.json;
    return Promise.all((json.images || []).map(function (_, i) { return loadTexture(g, i); })).then(function (textures) {
      var materials = (json.materials || []).map(function (m) {
        var pbr = m.pbrMetallicRoughness || {};
        var tex = null;
        if (pbr.baseColorTexture) tex = textures[json.textures[pbr.baseColorTexture.index].source] || null;
        var col = pbr.baseColorFactor || [1, 1, 1, 1];
        var mat = new Q.Lambert({
          map: tex,
          side: m.doubleSided ? Q.DoubleSide : 0,
          transparent: m.alphaMode === "BLEND",
          opacity: col[3]
        });
        if (m.alphaMode === "MASK") mat.alphaTest = m.alphaCutoff || 0.2;
        mat.color.setRGB(col[0], col[1], col[2], "srgb");
        if (mat.emissive) mat.emissive.setRGB(0.13, 0.12, 0.11);
        mat.userData.fwShared = true;
        return mat;
      });
      var geometries = (json.meshes || []).map(function (mesh) {
        return mesh.primitives.map(function (prim) {
          var geo = new Q.BufferGeometry(), at = prim.attributes;
          geo.setAttribute("position", new Q.BufferAttribute(readAccessor(g, at.POSITION), 3));
          if (at.NORMAL !== undefined) geo.setAttribute("normal", new Q.BufferAttribute(readAccessor(g, at.NORMAL), 3));
          if (at.TEXCOORD_0 !== undefined) geo.setAttribute("uv", new Q.BufferAttribute(readAccessor(g, at.TEXCOORD_0), 2));
          if (at.JOINTS_0 !== undefined) geo.setAttribute("skinIndex", new Q.BufferAttribute(new Uint16Array(readAccessor(g, at.JOINTS_0)), 4));
          if (at.WEIGHTS_0 !== undefined) geo.setAttribute("skinWeight", new Q.BufferAttribute(readAccessor(g, at.WEIGHTS_0), 4));
          if (prim.indices !== undefined) geo.setIndex(new Q.BufferAttribute(readAccessor(g, prim.indices), 1));
          geo.computeBoundingSphere();
          geo.userData.fwShared = true;
          return { geo: geo, mat: materials[prim.material || 0] || materials[0] };
        });
      });
      var skins = (json.skins || []).map(function (skin) {
        var ibm = skin.inverseBindMatrices !== undefined ? readAccessor(g, skin.inverseBindMatrices) : null;
        return {
          joints: skin.joints.slice(),
          inverses: skin.joints.map(function (_, i) {
            var m = new Q.Matrix4();
            if (ibm) m.fromArray(ibm, i * 16);
            return m;
          })
        };
      });
      var clips = {};
      (json.animations || []).forEach(function (anim) {
        var tracks = [], dur = 0;
        anim.channels.forEach(function (ch) {
          var sampler = anim.samplers[ch.sampler];
          var times = readAccessor(g, sampler.input);
          dur = Math.max(dur, times[times.length - 1] || 0);
          tracks.push({ node: ch.target.node, path: ch.target.path, times: times, values: readAccessor(g, sampler.output), interp: sampler.interpolation || "LINEAR" });
        });
        var short = anim.name.split("|").pop();
        clips[short] = { name: short, duration: Math.max(dur, 0.01), tracks: tracks };
      });
      /* static parts with node world matrices (environment instancing) */
      var nodeWorld = json.nodes.map(function () { return null; });
      function computeWorld(idx, parent) {
        var n = json.nodes[idx];
        var m = new Q.Matrix4();
        var pos = new Q.Vector3(), quat = new Q.Quaternion(), scl = new Q.Vector3(1, 1, 1);
        if (n.translation) pos.fromArray(n.translation);
        if (n.rotation) quat.fromArray(n.rotation);
        if (n.scale) scl.fromArray(n.scale);
        if (n.matrix) m.fromArray(n.matrix); else m.compose(pos, quat, scl);
        if (parent) m.premultiply(parent);
        nodeWorld[idx] = m;
        (n.children || []).forEach(function (c) { computeWorld(c, m); });
      }
      (json.scenes[json.scene || 0].nodes || []).forEach(function (r) { computeWorld(r, null); });
      var parts = [];
      json.nodes.forEach(function (n, i) {
        if (n.mesh === undefined || n.skin !== undefined) return;
        geometries[n.mesh].forEach(function (part) {
          parts.push({ geo: part.geo, mat: part.mat, nodeMatrix: nodeWorld[i] || new Q.Matrix4() });
        });
      });
      return {
        nodes: json.nodes, roots: json.scenes[json.scene || 0].nodes.slice(),
        geometries: geometries, skins: skins, clips: clips, parts: parts
      };
    });
  }
  var templates = {}, envTemplates = {};
  function loadInto(files, store, onDone) {
    var keys = Object.keys(files), done = 0;
    keys.forEach(function (key) {
      fetch(files[key])
        .then(function (r) { if (!r.ok) throw new Error("http " + r.status); return r.arrayBuffer(); })
        .then(function (buf) { return buildTemplate(parseGLB(buf)); })
        .then(function (tpl) { store[key] = tpl; })
        .catch(function () { status.failed.push(key); })
        .then(function () { done++; if (done >= keys.length) onDone(); });
    });
  }
  loadInto(SUMMON_FILES, templates, function () {
    status.ready = !!(templates.chimera || templates.dragon);
  });
  loadInto(ENV_FILES, envTemplates, function () {
    ["rock", "rockB", "pebble"].forEach(function (k) {
      if (envTemplates[k]) envTemplates[k].parts.forEach(function (part) {
        part.mat.color.setRGB(0.62, 0.55, 0.46, "srgb");
      });
    });
    status.envReady = !!(envTemplates.treeA && envTemplates.pine && envTemplates.wall);
    window.__fwEnvReady = status.envReady;
  });

  /* ---------- skinned instance (summon) ---------- */
  var ONCE = { Attack: 1, Death: 1, Idle_HitReact_Left: 1, Dragon_Attack: 1, Dragon_Attack2: 1, Dragon_Hit: 1, Dragon_Death: 1 };
  var CLIPS = {
    chimera: { idle: "Idle", walk: "Walk", run: "Gallop", attack: "Attack", hit: "Idle_HitReact_Left", death: "Death" },
    dragon: { idle: "Dragon_Flying", walk: "Dragon_Flying", run: "Dragon_Flying", attack: "Dragon_Attack", hit: "Dragon_Hit", death: "Dragon_Death" }
  };
  var instances = new Set();
  function makeSkeleton(mesh, bones, inverses) {
    var size = Math.ceil(Math.sqrt(bones.length * 4));
    var boneMatrices = new Float32Array(size * size * 4);
    var boneTexture = new Q.DataTexture(boneMatrices, size, size, 1023, 1015);
    boneTexture.magFilter = 1003; boneTexture.minFilter = 1003;
    boneTexture.generateMipmaps = false; boneTexture.flipY = false;
    boneTexture.needsUpdate = true;
    var offset = new Q.Matrix4(), invMesh = new Q.Matrix4();
    return {
      bones: bones, boneInverses: inverses, boneMatrices: boneMatrices,
      boneTexture: boneTexture, boneTextureSize: size,
      computeBoneTexture: function () { this.boneTexture = boneTexture; this.boneTextureSize = size; },
      update: function () {
        mesh.updateWorldMatrix(true, false);
        invMesh.copy(mesh.matrixWorld).invert();
        for (var i = 0; i < bones.length; i++) {
          offset.multiplyMatrices(invMesh, bones[i].matrixWorld).multiply(inverses[i]);
          offset.toArray(boneMatrices, i * 16);
        }
        boneTexture.needsUpdate = true;
      },
      dispose: function () { boneTexture.dispose(); }
    };
  }
  function makePose(n) {
    return { pos: new Float32Array(n * 3), quat: new Float32Array(n * 4), scale: new Float32Array(n * 3) };
  }
  function sampleTrack(track, t, out, offset, isQuat) {
    var times = track.times, values = track.values, n = isQuat ? 4 : 3, k;
    if (t <= times[0]) { for (k = 0; k < n; k++) out[offset + k] = values[k]; return; }
    var last = times.length - 1;
    if (t >= times[last]) { for (k = 0; k < n; k++) out[offset + k] = values[last * n + k]; return; }
    var lo = 0, hi = last;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; }
    var f = track.interp === "STEP" ? 0 : (t - times[lo]) / ((times[hi] - times[lo]) || 1);
    if (isQuat) {
      var ax = values[lo * 4], ay = values[lo * 4 + 1], az = values[lo * 4 + 2], aw = values[lo * 4 + 3];
      var bx = values[hi * 4], by = values[hi * 4 + 1], bz = values[hi * 4 + 2], bw = values[hi * 4 + 3];
      var dot = ax * bx + ay * by + az * bz + aw * bw;
      if (dot < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; dot = -dot; }
      var s0, s1;
      if (dot > 0.9995) { s0 = 1 - f; s1 = f; }
      else {
        var theta = Math.acos(Math.min(1, dot)), sin = Math.sin(theta) || 1;
        s0 = Math.sin((1 - f) * theta) / sin; s1 = Math.sin(f * theta) / sin;
      }
      out[offset] = ax * s0 + bx * s1; out[offset + 1] = ay * s0 + by * s1;
      out[offset + 2] = az * s0 + bz * s1; out[offset + 3] = aw * s0 + bw * s1;
    } else {
      for (k = 0; k < n; k++) out[offset + k] = values[lo * n + k] + (values[hi * n + k] - values[lo * n + k]) * f;
    }
  }
  function sampleClip(inst, clip, t, pose) {
    for (var i = 0; i < inst.rest.pos.length; i++) {
      pose.pos.set(inst.rest.pos[i], i * 3);
      pose.quat.set(inst.rest.quat[i], i * 4);
      pose.scale.set(inst.rest.scale[i], i * 3);
    }
    if (!clip) return;
    var tt = clip.duration > 0 ? t % clip.duration : 0;
    if (t >= clip.duration && ONCE[clip.name]) tt = clip.duration;
    clip.tracks.forEach(function (track) {
      if (track.path === "translation") sampleTrack(track, tt, pose.pos, track.node * 3, false);
      else if (track.path === "rotation") sampleTrack(track, tt, pose.quat, track.node * 4, true);
      else if (track.path === "scale") sampleTrack(track, tt, pose.scale, track.node * 3, false);
    });
  }
  function sampleAndApply(inst) {
    sampleClip(inst, inst.clip, inst.time, inst.poseA);
    var pose = inst.poseA;
    if (inst.blend < 1 && inst.prevClip) {
      sampleClip(inst, inst.prevClip, inst.prevTime, inst.poseB);
      var w = inst.blend, iw = 1 - w, i;
      for (i = 0; i < pose.pos.length; i++) pose.pos[i] = inst.poseB.pos[i] * iw + pose.pos[i] * w;
      for (i = 0; i < pose.scale.length; i++) pose.scale[i] = inst.poseB.scale[i] * iw + pose.scale[i] * w;
      for (i = 0; i < pose.quat.length; i += 4) {
        var dot = inst.poseB.quat[i] * pose.quat[i] + inst.poseB.quat[i + 1] * pose.quat[i + 1] +
          inst.poseB.quat[i + 2] * pose.quat[i + 2] + inst.poseB.quat[i + 3] * pose.quat[i + 3];
        var sgn = dot < 0 ? -1 : 1;
        var x = inst.poseB.quat[i] * iw + pose.quat[i] * w * sgn;
        var y = inst.poseB.quat[i + 1] * iw + pose.quat[i + 1] * w * sgn;
        var z = inst.poseB.quat[i + 2] * iw + pose.quat[i + 2] * w * sgn;
        var ww = inst.poseB.quat[i + 3] * iw + pose.quat[i + 3] * w * sgn;
        var len = Math.hypot(x, y, z, ww) || 1;
        pose.quat[i] = x / len; pose.quat[i + 1] = y / len; pose.quat[i + 2] = z / len; pose.quat[i + 3] = ww / len;
      }
    }
    for (var n = 0; n < inst.nodeObjs.length; n++) {
      var o = inst.nodeObjs[n];
      o.position.set(pose.pos[n * 3], pose.pos[n * 3 + 1], pose.pos[n * 3 + 2]);
      o.quaternion.set(pose.quat[n * 4], pose.quat[n * 4 + 1], pose.quat[n * 4 + 2], pose.quat[n * 4 + 3]);
      o.scale.set(pose.scale[n * 3], pose.scale[n * 3 + 1], pose.scale[n * 3 + 2]);
    }
  }
  function playClip(inst, name, force) {
    var clip = inst.tpl.clips[name];
    if (!clip) return false;
    if (!force && inst.clipName === clip.name && !inst.once) return true;
    if (inst.clip && inst.clip !== clip) {
      inst.prevClip = inst.clip; inst.prevTime = inst.time; inst.prevSpeed = inst.speed; inst.blend = 0;
    }
    inst.clip = clip; inst.clipName = clip.name; inst.time = 0;
    inst.once = !!ONCE[clip.name];
    return true;
  }
  function updateInstance(inst, dt) {
    if (dt <= 0) return;
    inst.clock += dt;
    inst.time += dt * inst.speed;
    if (inst.prevClip) {
      inst.prevTime += dt * inst.prevSpeed;
      inst.blend = Math.min(1, inst.blend + dt / 0.18);
      if (inst.blend >= 1) inst.prevClip = null;
    }
    if (inst.once && inst.clip && inst.time >= inst.clip.duration) {
      inst.once = false; inst.clipName = "";
      if (!inst.dead) playClip(inst, CLIPS[inst.kind].idle, true);
    }
    sampleAndApply(inst);
    /* procedural chimera parts motion */
    if (inst.parts) {
      var t = inst.clock;
      if (inst.parts.wingL) inst.parts.wingL.rotation.x = 0.25 + Math.sin(t * 5.2) * 0.38;
      if (inst.parts.wingR) inst.parts.wingR.rotation.x = -0.25 - Math.sin(t * 5.2) * 0.38;
      if (inst.parts.snake) inst.parts.snake.rotation.y = Math.sin(t * 2.6) * 0.3;
      if (inst.parts.goat) inst.parts.goat.rotation.y = Math.sin(t * 1.7) * 0.22;
    }
    if (inst.flame) {
      var on = inst.flameT > 0;
      inst.flame.visible = on;
      if (on) {
        inst.flameT -= dt;
        var s = 0.85 + Math.sin(inst.clock * 31) * 0.16;
        inst.flame.scale.set(s, 1, s);
        inst.flame.material.opacity = Math.min(0.62, inst.flameT * 1.4);
      }
    }
  }
  function disposeInstance(inst) {
    instances.delete(inst);
    status.instances = instances.size;
    inst.skeletons.forEach(function (sk) { sk.dispose(); });
  }

  /* ---------- procedural chimera parts + dragon flame ---------- */
  function mat(color, opts) {
    var m = new Q.Lambert(Object.assign({ color: color }, opts || {}));
    return m;
  }
  function mesh(geo, material, x, y, z, rx, ry, rz) {
    var m = new Q.Mesh(geo, material);
    m.position.set(x || 0, y || 0, z || 0);
    m.rotation.set(rx || 0, ry || 0, rz || 0);
    m.castShadow = true;
    return m;
  }
  function chimeraParts(wrap, nationColor) {
    var maneMat = mat(0x7a4a1e), maneMat2 = mat(0x9a6428), goatMat = mat(0xe8dcc4),
      hornMat = mat(0x8a7a5c), snakeMat = mat(0x3f8a4e), wingMat = mat(0x6e3b2a, { side: Q.DoubleSide }),
      darkMat = mat(0x2a2018), nationMat = mat(new Q.Color(nationColor));
    var parts = {};
    /* lion mane: ring of cones around the head (forward +X) */
    var mane = new Q.Group(); mane.position.set(2.15, 2.95, 0);
    for (var i = 0; i < 14; i++) {
      var a = i / 14 * Math.PI * 2;
      var cone = mesh(new Q.Cone(0.34, 1.15, 6), i % 2 ? maneMat : maneMat2,
        -0.15, Math.cos(a) * 0.95, Math.sin(a) * 0.95);
      cone.rotation.z = Math.PI / 2 + 0.5;
      cone.rotation.x = -a;
      mane.add(cone);
    }
    var maneCore = mesh(new Q.Sphere(1.02, 12, 9), maneMat, -0.25, 0, 0);
    maneCore.scale.set(0.62, 1, 1);
    mane.add(maneCore);
    wrap.add(mane);
    /* goat head on the back */
    var goat = new Q.Group(); goat.position.set(-0.25, 3.55, 0);
    goat.add(mesh(new Q.Cylinder(0.3, 0.42, 1.0, 8), goatMat, 0, 0.3, 0, 0, 0, -0.35));
    var gHead = mesh(new Q.Sphere(0.52, 12, 9), goatMat, 0.42, 0.95, 0);
    gHead.scale.set(1.25, 0.95, 0.85); goat.add(gHead);
    goat.add(mesh(new Q.Box(0.62, 0.34, 0.4), goatMat, 0.95, 0.82, 0));
    goat.add(mesh(new Q.Cone(0.16, 0.55, 6), goatMat, 0.85, 0.35, 0, 0, 0, Math.PI));
    [-1, 1].forEach(function (sd) {
      goat.add(mesh(new Q.Cone(0.13, 0.95, 6), hornMat, 0.18, 1.55, sd * 0.34, sd * 0.5, 0, 0.85));
      goat.add(mesh(new Q.Cone(0.11, 0.6, 6), hornMat, -0.28, 1.78, sd * 0.52, sd * 0.7, 0, 1.7));
      var ear = mesh(new Q.Cone(0.16, 0.55, 6), goatMat, 0.25, 1.05, sd * 0.62, sd * 1.25, 0, 0);
      goat.add(ear);
      goat.add(mesh(new Q.Sphere(0.09, 8, 6), darkMat, 0.78, 1.05, sd * 0.34));
    });
    wrap.add(goat); parts.goat = goat;
    /* snake tail */
    var snake = new Q.Group(); snake.position.set(-2.85, 2.7, 0);
    var px = 0, py = 0;
    for (var si = 0; si < 6; si++) {
      px -= 0.42; py += si < 3 ? 0.16 : 0.34;
      var seg = mesh(new Q.Sphere(0.3 - si * 0.028, 9, 7), snakeMat, px, py, Math.sin(si * 1.2) * 0.16);
      seg.scale.set(1.25, 0.9, 0.9);
      snake.add(seg);
    }
    var sHead = mesh(new Q.Cone(0.3, 0.85, 8), snakeMat, px - 0.45, py + 0.28, 0, 0, 0, Math.PI / 2 + 0.5);
    snake.add(sHead);
    snake.add(mesh(new Q.Sphere(0.08, 8, 6), mat(0xffd93c), px - 0.55, py + 0.42, 0.18));
    snake.add(mesh(new Q.Sphere(0.08, 8, 6), mat(0xffd93c), px - 0.55, py + 0.42, -0.18));
    wrap.add(snake); parts.snake = snake;
    /* wings */
    [-1, 1].forEach(function (sd) {
      var wing = new Q.Group(); wing.position.set(0.35, 3.5, sd * 0.65);
      var mem = mesh(new Q.Plane(2.6, 1.7, 4, 2), wingMat, -0.7, 0.55, sd * 1.25, -Math.PI / 2.4, 0, sd * 0.35);
      var pos = mem.geometry.getAttribute("position");
      for (var vi = 0; vi < pos.count; vi++) {
        var vx = pos.getX(vi);
        pos.setY(vi, pos.getY(vi) * (1 - Math.max(0, -vx) * 0.22));
      }
      mem.geometry.computeVertexNormals();
      wing.add(mem);
      wing.add(mesh(new Q.Cylinder(0.09, 0.13, 2.5, 6), maneMat, -0.15, 0.75, sd * 1.05, sd * 1.15, 0, 0.5));
      wrap.add(wing);
      parts[sd < 0 ? "wingL" : "wingR"] = wing;
    });
    /* nation saddle cloth */
    [-1, 1].forEach(function (sd) {
      var cloth = mesh(new Q.Box(1.5, 1.05, 0.1), nationMat, -0.15, 2.75, sd * 0.98, sd * 0.12, 0, 0);
      wrap.add(cloth);
    });
    return parts;
  }
  function dragonParts(wrap, nationColor) {
    var nationMat = mat(new Q.Color(nationColor));
    [-1, 1].forEach(function (sd) {
      wrap.add(mesh(new Q.Box(1.9, 1.3, 0.12), nationMat, -0.2, 2.2, sd * 1.35, sd * 0.15, 0, 0));
    });
    var flameMat = new Q.Basic({
      color: 0xff7a26, transparent: true, opacity: 0.55, depthWrite: false,
      side: Q.DoubleSide, blending: 2
    });
    var flame = new Q.Mesh(new Q.Cone(2.5, 9.5, 18, 1, true), flameMat);
    flame.position.set(7.6, 2.5, 0);
    flame.rotation.z = Math.PI / 2; /* tip at mouth, wide end forward */
    flame.visible = false;
    flame.renderOrder = 5;
    wrap.add(flame);
    var core = new Q.Mesh(new Q.Cone(1.35, 7.5, 14, 1, true),
      new Q.Basic({ color: 0xffd93c, transparent: true, opacity: 0.6, depthWrite: false, side: Q.DoubleSide, blending: 2 }));
    core.position.set(-0.9, 0, 0);
    flame.add(core);
    return flame;
  }

  function createSummonInstance(kind, nationColor) {
    var tpl = templates[kind];
    if (!tpl) return null;
    var nodeObjs = tpl.nodes.map(function (n) {
      var o = new Q.Object3D();
      o.name = n.name || "";
      if (n.translation) o.position.fromArray(n.translation);
      if (n.rotation) o.quaternion.fromArray(n.rotation);
      if (n.scale) o.scale.fromArray(n.scale);
      if (n.matrix) new Q.Matrix4().fromArray(n.matrix).decompose(o.position, o.quaternion, o.scale);
      return o;
    });
    tpl.nodes.forEach(function (n, i) {
      (n.children || []).forEach(function (ci) { nodeObjs[i].add(nodeObjs[ci]); });
    });
    var casters = [], skeletons = [];
    tpl.nodes.forEach(function (n, i) {
      if (n.mesh === undefined) return;
      tpl.geometries[n.mesh].forEach(function (part) {
        var m = new Q.Mesh(part.geo, part.mat);
        m.frustumCulled = false;
        m.castShadow = true;
        if (n.skin !== undefined) {
          var skin = tpl.skins[n.skin];
          var bones = skin.joints.map(function (j) { return nodeObjs[j]; });
          m.isSkinnedMesh = true; m.type = "SkinnedMesh"; m.bindMode = "detached";
          m.bindMatrix = new Q.Matrix4(); m.bindMatrixInverse = new Q.Matrix4();
          m.skeleton = makeSkeleton(m, bones, skin.inverses);
          skeletons.push(m.skeleton);
        }
        nodeObjs[i].add(m);
        casters.push(m);
      });
    });
    var model = new Q.Group();
    tpl.roots.forEach(function (r) { model.add(nodeObjs[r]); });
    model.rotation.y = Math.PI / 2; /* GLB faces +Z, game faces +X */
    model.scale.setScalar(kind === "dragon" ? 2.15 : 1.12);
    var wrap = new Q.Group();
    wrap.add(model);
    var inst = {
      kind: kind, tpl: tpl, wrap: wrap, nodeObjs: nodeObjs, casters: casters,
      skeletons: skeletons,
      rest: {
        pos: tpl.nodes.map(function (n) { return n.translation ? n.translation.slice() : [0, 0, 0]; }),
        quat: tpl.nodes.map(function (n) { return n.rotation ? n.rotation.slice() : [0, 0, 0, 1]; }),
        scale: tpl.nodes.map(function (n) { return n.scale ? n.scale.slice() : [1, 1, 1]; })
      },
      clip: null, clipName: "", time: Math.random(), speed: 1, once: false,
      blend: 1, prevClip: null, prevTime: 0, prevSpeed: 1, dead: false,
      clock: Math.random() * 4, lastHitAt: -9, flameT: 0, parts: null, flame: null,
      poseA: makePose(tpl.nodes.length), poseB: makePose(tpl.nodes.length)
    };
    if (kind === "chimera") inst.parts = chimeraParts(wrap, nationColor);
    else inst.flame = dragonParts(wrap, nationColor);
    instances.add(inst);
    status.instances = instances.size;
    playClip(inst, CLIPS[kind].idle, true);
    sampleAndApply(inst);
    return inst;
  }

  /* ---------- unit view replacement for summons ---------- */
  var prevMakeUnitView = Q.ViewProto.makeUnitView;
  Q.ViewProto.makeUnitView = function (unit, color, dark) {
    var kind = unit.fwSummonKind || (unit.isBeast ? "chimera" : null);
    if (!kind || !templates[kind]) return prevMakeUnitView.call(this, unit, color, dark);
    var inst = createSummonInstance(kind, color);
    if (!inst) return prevMakeUnitView.call(this, unit, color, dark);
    var group = new Q.Group(), inner = new Q.Group();
    group.add(inner); inner.add(inst.wrap);
    var discR = kind === "dragon" ? 3.4 : 2.5;
    var disc = new Q.Mesh(new Q.Circle(discR, 28),
      new Q.Basic({ color: new Q.Color(color), transparent: true, opacity: 0.45, depthWrite: false }));
    disc.rotation.x = -Math.PI / 2; disc.position.y = 0.09; disc.renderOrder = 1;
    group.add(disc);
    var baseRing = new Q.Mesh(new Q.Ring(discR - 0.25, discR + 0.15, 32),
      new Q.Basic({ color: unit.team === 0 ? 0x35b6ff : 0xff7a2e, transparent: true, opacity: 0.95, depthWrite: false, side: Q.DoubleSide }));
    baseRing.rotation.x = -Math.PI / 2; baseRing.position.y = 0.14; baseRing.renderOrder = 2;
    group.add(baseRing);
    var ring = new Q.Mesh(new Q.Ring(discR + 0.4, discR + 0.85, 32),
      new Q.Basic({ color: 0xffd93c, transparent: true, opacity: 0.95, depthWrite: false, side: Q.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.18; ring.renderOrder = 2; ring.visible = false;
    group.add(ring);
    var bubble = new Q.Mesh(new Q.Sphere(2.9, 12, 9),
      new Q.Lambert({ color: 0x7fd4f7, transparent: true, opacity: 0.28, emissive: 0x2a7fa8, emissiveIntensity: 0.4, depthWrite: false }));
    bubble.position.y = 3.1; bubble.visible = false;
    group.add(bubble);
    var guardMesh = new Q.Mesh(new Q.Sphere(2.4, 14, 10),
      new Q.Lambert({ color: 0x7fd4f7, transparent: true, opacity: 0.35, depthWrite: false, side: Q.DoubleSide }));
    guardMesh.position.y = 3; guardMesh.visible = false;
    group.add(guardMesh);
    var slash = new Q.Mesh(new Q.Ring(2.8, 4.2, 24, 1, -0.4, 2.1),
      new Q.Basic({ color: kind === "dragon" ? 0xff7a26 : 0xffd93c, transparent: true, opacity: 0, depthWrite: false, side: Q.DoubleSide, blending: 2 }));
    slash.rotation.x = -Math.PI / 2; slash.position.y = 0.4; slash.renderOrder = 3; slash.visible = false;
    group.add(slash);
    var dummy = function () { return new Q.Object3D(); };
    return {
      key: "", group: group, inner: inner,
      legL: dummy(), legR: dummy(), legBL: null, legBR: null,
      armL: dummy(), armR: dummy(), cape: null, tail: null,
      disc: disc, ring: ring, bubble: bubble, guardMesh: guardMesh,
      baseRing: baseRing, slash: slash,
      fwOutlines: [], fwHairParts: [], fwCapeStrips: [],
      fwCasters: inst.casters, fwSummon: inst
    };
  };

  /* ---------- environment: instanced nature + medieval props ---------- */
  function rng(seed) {
    var s = seed;
    return function () { s = s * 16807 % 2147483647; return s / 2147483647; };
  }
  var envChunks = []; /* {mesh,cx,cz} for distance culling */
  function addInstanced(view, placements) {
    /* placements: {model,x,y,z,rotY,scale,cast} in scene coords */
    var byKey = {};
    placements.forEach(function (pl) {
      var cx = Math.max(0, Math.min(1, Math.floor((pl.x + 600) / 600)));
      var cz = Math.max(0, Math.min(1, Math.floor((pl.z + 400) / 400)));
      var key = pl.model + "|" + cx + "|" + cz;
      (byKey[key] = byKey[key] || { model: pl.model, cx: cx, cz: cz, list: [] }).list.push(pl);
    });
    Object.keys(byKey).forEach(function (key) {
      var bucket = byKey[key], tpl = envTemplates[bucket.model];
      if (!tpl) return;
      tpl.parts.forEach(function (part) {
        var inst = new Q.Instanced(bucket.list.length ? part.geo : part.geo, part.mat, bucket.list.length);
        var m = new Q.Matrix4(), pm = new Q.Matrix4(), pos = new Q.Vector3(),
          quat = new Q.Quaternion(), scl = new Q.Vector3(), eul = new Q.Euler();
        bucket.list.forEach(function (pl, i) {
          pos.set(pl.x, pl.y, pl.z);
          eul.set(pl.rx || 0, pl.rotY || 0, pl.rz || 0);
          quat.setFromEuler(eul);
          var sy = pl.scaleY || pl.scale;
          scl.set(pl.scale, sy, pl.scaleZ || pl.scale);
          pm.compose(pos, quat, scl);
          m.multiplyMatrices(pm, part.nodeMatrix);
          inst.setMatrixAt(i, m);
        });
        inst.instanceMatrix.needsUpdate = true;
        inst.frustumCulled = false;
        inst.castShadow = bucket.list.some(function (pl) { return pl.cast; }) && (view.fwQ || 0) < 1;
        inst.receiveShadow = true;
        view.scene.add(inst);
        envChunks.push({
          mesh: inst,
          cx: bucket.cx * 600 - 600, cz: bucket.cz * 400 - 400, view: view
        });
        status.envDrawMeshes++;
      });
    });
  }
  function buildEnvironment(view, state) {
    if (!status.envReady || view.fwEnvBuilt) return;
    view.fwEnvBuilt = true;
    var q = Math.min(3, view.fwQ || 0);
    var map = state.map, W = Q.world.w, H = Q.world.h;
    var rand = rng(20261223);
    var placements = [];
    var counts = {};
    function place(model, x, y, rotY, scale, opts) {
      opts = opts || {};
      placements.push({
        model: model, x: view.wx(x), y: (opts.h !== undefined ? opts.h : view.terrainH(x, y)) + (opts.dy || 0),
        z: view.wz(y), rotY: rotY, scale: scale, scaleY: opts.scaleY, scaleZ: opts.scaleZ,
        rx: opts.rx, rz: opts.rz, cast: !!opts.cast
      });
      counts[model] = (counts[model] || 0) + 1;
    }
    function clearOf(x, y, laneDist) {
      if (x < 90 || x > W - 90 || y < 90 || y > H - 90) return false;
      if (Math.abs(x - W / 2) < map.riverHalf + 62) return false;
      for (var i = 0; i < state.lanesY.length; i++) if (Math.abs(y - state.lanesY[i]) < (laneDist || 100)) return false;
      for (var j = 0; j < state.nodes.length; j++) {
        if (Math.hypot(x - state.nodes[j].x, y - state.nodes[j].y) < 120) return false;
      }
      for (var k = 0; k < state.buildings.length; k++) {
        if (Math.hypot(x - state.buildings[k].x, y - state.buildings[k].y) < 190) return false;
      }
      return view.fwSampleH(x, y) > map.riverDepth + 1.6 && view.fwSampleSlope(x, y) < 0.62;
    }
    function scatter(model, target, scaleMin, scaleMax, cast) {
      var placed = 0, tries = 0;
      while (placed < target && tries < target * 26) {
        tries++;
        var x = rand() * W, y = rand() * H;
        if (!clearOf(x, y)) continue;
        place(model, x, y, rand() * Math.PI * 2, scaleMin + rand() * (scaleMax - scaleMin), { cast: cast, dy: -0.22 });
        placed++;
      }
      return placed;
    }
    /* decor positions first (same spots the procedural forest used) */
    var treeTarget = [124, 100, 72, 46][q];
    var pineShare = map.id === "snowfield" ? 0.78 : map.id === "canyon" ? 0.25 : 0.45;
    var treePlaced = 0;
    (state.decor || []).forEach(function (d) {
      if (treePlaced >= treeTarget) return;
      if (d.kind === 0 && clearOf(d.x, d.y, 80)) {
        var model = rand() < pineShare ? "pine" : (rand() < 0.5 ? "treeA" : "treeB");
        place(model, d.x, d.y, rand() * Math.PI * 2, 1.05 + rand() * 0.55, { cast: true, dy: -0.22 });
        treePlaced++;
      }
    });
    var remain = Math.max(0, treeTarget - treePlaced);
    scatter("pine", Math.round(remain * pineShare), 1.0, 1.55, true);
    scatter("treeA", Math.round(remain * (1 - pineShare) * 0.55), 1.05, 1.6, true);
    scatter("treeB", Math.round(remain * (1 - pineShare) * 0.45), 0.9, 1.35, true);
    scatter("rock", [38, 30, 22, 14][q], 0.8, 1.7, true);
    scatter("rockB", [34, 27, 19, 12][q], 0.7, 1.5, true);
    scatter("bush", [64, 52, 38, 24][q], 0.9, 1.7, false);
    scatter("grass", [96, 76, 54, 34][q], 0.8, 1.5, false);
    scatter("flower", map.id === "snowfield" ? [10, 8, 6, 4][q] : [48, 38, 27, 17][q], 0.8, 1.3, false);
    scatter("fern", [20, 15, 10, 5][q], 0.32, 0.5, false);
    scatter("plant", [22, 16, 10, 6][q], 0.55, 0.95, false);
    /* shore rocks + pebbles + plants along the river (not in lanes/bridges) */
    var shoreTarget = [72, 58, 42, 26][q], shorePlaced = 0, shoreTries = 0;
    while (shorePlaced < shoreTarget && shoreTries < shoreTarget * 30) {
      shoreTries++;
      var side = rand() < 0.5 ? -1 : 1;
      var sx = W / 2 + side * (map.riverHalf + 18 + rand() * 85);
      var sy = 90 + rand() * (H - 180);
      var inLane = state.lanesY.some(function (ly) { return Math.abs(sy - ly) < map.bridgeHalf + 46; });
      if (inLane) continue;
      var sh = view.fwSampleH(sx, sy);
      if (sh < map.riverDepth + 0.4 || view.fwSampleSlope(sx, sy) > 0.85) continue;
      var sm = rand();
      place(sm < 0.45 ? "pebble" : sm < 0.75 ? "rock" : "plant", sx, sy, rand() * Math.PI * 2,
        sm < 0.45 ? 2.2 + rand() * 2.4 : 0.55 + rand() * 0.7, { h: sh, dy: -0.12 });
      shorePlaced++;
    }
    /* crystal node dressing: rock + grass tufts (crystal itself stays) */
    state.nodes.forEach(function (nd) {
      place("rockB", nd.x + 52, nd.y + 34, rand() * Math.PI * 2, 0.62, { dy: -0.15 });
      place("grass", nd.x - 48, nd.y - 30, rand() * Math.PI * 2, 1.1, { dy: -0.1 });
      place("flower", nd.x - 40, nd.y + 44, rand() * Math.PI * 2, 0.9, { dy: -0.1 });
    });
    /* bridge-end fences + lamps-as-crates, clear of the lane */
    state.lanesY.forEach(function (ly) {
      [-1, 1].forEach(function (sd) {
        var bx = W / 2 + sd * (map.riverHalf + 95);
        [-1, 1].forEach(function (ld) {
          var by = ly + ld * (map.bridgeHalf + 62);
          if (view.fwSampleH(bx, by) > map.riverDepth + 1.2) {
            place("fence", bx, by, sd > 0 ? Math.PI / 2 : -Math.PI / 2, 2.1, { dy: -0.05 });
            place("crate", bx + sd * 34, by + ld * 22, rand() * Math.PI, 1.5, { dy: 0 });
          }
        });
      });
    });
    /* base camp dressing: fences, wagon, crates near each castle */
    state.buildings.filter(function (b) { return b.kind === "base"; }).forEach(function (b) {
      var dir = b.team === 0 ? 1 : -1;
      place("wagon", b.x + dir * 330, b.y - 300, dir > 0 ? 0.5 : Math.PI - 0.5, 1.7, { dy: 0 });
      place("crate", b.x + dir * 300, b.y + 290, 0.4, 1.8, { dy: 0 });
      place("crate", b.x + dir * 345, b.y + 320, 1.1, 1.35, { dy: 0 });
      for (var fi = 0; fi < 4; fi++) {
        place("fence", b.x + dir * 380, b.y - 240 + fi * 46, Math.PI / 2, 2.2, { dy: -0.05 });
        place("fence", b.x + dir * 380, b.y + 150 + fi * 46, Math.PI / 2, 2.2, { dy: -0.05 });
      }
      place("pine", b.x - dir * 300, b.y - 330, rand() * 3, 1.25, { cast: true, dy: -0.22 });
      place("treeA", b.x - dir * 320, b.y + 340, rand() * 3, 1.2, { cast: true, dy: -0.22 });
    });
    status.envCounts = counts;
    addInstanced(view, placements);
  }
  var prevBuildStatic = Q.ViewProto.buildStatic;
  Q.ViewProto.buildStatic = function (state) {
    var skipped = !!window.__fwEnvReady;
    var result = prevBuildStatic.call(this, state);
    if (skipped) {
      try { buildEnvironment(this, state); } catch (e) { /* procedural fallback already skipped; keep terrain */ }
    }
    return result;
  };

  /* ---------- buildings from medieval pieces ---------- */
  var prevMakeBuildingView = Q.ViewProto.makeBuildingView;
  function envMesh(model, x, y, z, rotY, scale, scaleY, scaleZ, matOverride) {
    var tpl = envTemplates[model];
    if (!tpl) return null;
    var g = new Q.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY || 0;
    g.scale.set(scale, scaleY || scale, scaleZ || scale);
    tpl.parts.forEach(function (part) {
      var m = new Q.Mesh(part.geo, matOverride || part.mat);
      m.applyMatrix4(part.nodeMatrix);
      m.castShadow = true; m.receiveShadow = true;
      g.add(m);
    });
    return g;
  }
  Q.ViewProto.makeBuildingView = function (b, color, dark) {
    if (!status.envReady || b.hp <= 0 || !envTemplates.wall) {
      return prevMakeBuildingView.call(this, b, color, dark);
    }
    var group = new Q.Group();
    group.position.set(this.wx(b.x), this.terrainH(b.x, b.y), this.wz(b.y));
    group.rotation.y = b.team === 0 ? 0 : Math.PI;
    var nationMat = mat(new Q.Color(color));
    var darkMat = mat(new Q.Color(dark));
    var flames = [], flag = null, flagBase = null, ring = null;
    function add(m) { if (m) group.add(m); return m; }
    if (b.kind === "tower") {
      add(envMesh("floor", 0, 0.05, 0, 0, 3.4, 1, 3.4));
      [[0, -2.05, 0], [0, 2.05, 0]].forEach(function (p) {
        add(envMesh("wallWindow", p[0], 0, p[1], p[1] < 0 ? Math.PI : 0, 2.15, 2.5, 2.15));
      });
      [[-2.05, 0], [2.05, 0]].forEach(function (p) {
        add(envMesh("wall", p[0], 0, p[1], Math.PI / 2, 2.15, 2.5, 2.15));
      });
      add(envMesh("floor", 0, 7.85, 0, 0, 3.1, 1, 3.1));
      add(envMesh("roof", 0, 8.1, 0, 0, 3.6, 3.1, 4.6, nationMat));
      add(envMesh("chimney", 1.5, 7.9, -1.4, 0, 0.85));
      var tf = this.makeFlag(color, 0.72);
      tf.mesh.position.set(0, 12.6, 0); flag = tf.mesh; flagBase = tf.base; group.add(flag);
      add(envMesh("fence", 3.4, 0, 2.6, 0.6, 1.6));
      add(envMesh("crate", -3.3, 0, 2.4, 0.4, 1.4));
      return { key: "", group: group, flag: flag, flagBase: flagBase, flames: flames, ring: ring };
    }
    var isBase = b.kind === "base";
    var f = isBase ? 17.5 : 12.5, half = f / 2, wallS = f / 4.4, wallH = isBase ? 1.9 : 1.55;
    add(envMesh("floor", 0, 0.04, 0, 0, f / 1.9, 1, f / 1.9));
    /* perimeter walls: door at front (+X), windows on sides */
    [-1, 1].forEach(function (sd) {
      add(envMesh(sd < 0 ? "wallDoor" : "wallWindow", half, 0, sd * f / 4, Math.PI / 2, wallS, wallH, wallS));
      add(envMesh("wall", -half, 0, sd * f / 4, -Math.PI / 2, wallS, wallH, wallS));
      add(envMesh("wallWindow", sd * f / 4, 0, half, 0, wallS, wallH, wallS));
      add(envMesh("wallWindow", sd * f / 4, 0, -half, Math.PI, wallS, wallH, wallS));
    });
    /* corner towers */
    [[-half, -half], [-half, half], [half, -half], [half, half]].forEach(function (p) {
      add(envMesh("wall", p[0], 0, p[1], Math.PI / 4, 1.7, wallH + 0.85, 1.7));
      add(envMesh("roof", p[0], (wallH + 0.85) * 3.12, p[1], Math.PI / 4, 2.5, 2.3, 3.2, nationMat));
    });
    /* central keep */
    var keepS = isBase ? 3.4 : 2.6, keepH = isBase ? 3.1 : 2.4;
    [[0, -keepS], [0, keepS]].forEach(function (p) {
      add(envMesh("wallWindow", -0.8 + p[0], 0, p[1], p[1] < 0 ? Math.PI : 0, keepS, keepH, keepS));
    });
    [[-keepS, 0], [keepS, 0]].forEach(function (p) {
      add(envMesh(p[0] > 0 ? "wallDoor" : "wall", -0.8 + p[0], 0, p[1], Math.PI / 2, keepS, keepH, keepS));
    });
    add(envMesh("roof", -0.8, keepH * 3.12, 0, 0, keepS * 1.85, isBase ? 3.6 : 2.9, keepS * 2.5, nationMat));
    add(envMesh("chimney", -0.8 - keepS * 0.7, keepH * 3.12 + 1.2, -keepS * 0.8, 0, 1.05));
    /* nation banner cloth on keep front */
    var banner = mesh(new Q.Box(0.14, 3.4, 2.2), nationMat, -0.8 + keepS + 0.35, keepH * 1.9, 0);
    group.add(banner);
    var bf = this.makeFlag(color, isBase ? 1.25 : 0.95);
    bf.mesh.position.set(-0.8, keepH * 3.12 + (isBase ? 5.4 : 4.4), 0);
    flag = bf.mesh; flagBase = bf.base; group.add(flag);
    /* gate torches */
    [-1, 1].forEach(function (sd) {
      var flame = new Q.Group();
      var outer = mesh(new Q.Cone(0.55, 1.5, 8), mat(0xff8a3d, { emissive: 0xcc5500, emissiveIntensity: 0.8 }), 0, 0.6, 0);
      var innerF = mesh(new Q.Cone(0.3, 1.0, 8), mat(0xffd93c, { emissive: 0xcc9900, emissiveIntensity: 0.9 }), 0, 0.45, 0);
      flame.add(outer); flame.add(innerF);
      flame.position.set(half + 1.4, 2.6, sd * (isBase ? 4.6 : 3.7));
      group.add(flame); flames.push(flame);
      add(envMesh("fence", half + 1.2, 0, sd * (half + 0.6), Math.PI / 2, 1.9));
    });
    add(envMesh("wagon", half + 2.6, 0, half - 1.5, 0.9, 1.25));
    add(envMesh("crate", half + 1.8, 0, -half + 1.2, 0.5, 1.5));
    ring = new Q.Mesh(new Q.Ring(isBase ? 14.6 : 10.4, isBase ? 15.9 : 11.5, 40),
      new Q.Basic({ color: b.team === 0 ? 3520255 : 16742958, transparent: true, opacity: 0.55, depthWrite: false, side: Q.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.2; ring.renderOrder = 2;
    group.add(ring);
    return { key: "", group: group, flag: flag, flagBase: flagBase, flames: flames, ring: ring };
  };

  /* ---------- battle animation driving + corpses + env culling ---------- */
  var prevUnits = new Map(), corpses = [], frameNo = 0;
  var prevRender = Q.ViewProto.render;
  Q.ViewProto.render = function (state, ctx, dt) {
    frameNo++;
    var player = state.units.filter(function (u) { return u.isPlayer; })[0];
    state.units.forEach(function (u) {
      var prev = prevUnits.get(u.id);
      if (prev && !prev.dead && u.dead && u.fwSummonKind && templates[u.fwSummonKind] && corpses.length < 8) {
        var view = this.unitViews.get(u.id);
        if (view && view.fwSummon) {
          var nation = Q.nations.filter(function (n) {
            return n.id === (u.team === 0 ? state.playerNation : state.enemyNation);
          })[0] || Q.nations[0];
          var inst = createSummonInstance(u.fwSummonKind, nation.color);
          if (inst) {
            inst.dead = true;
            var holder = new Q.Group();
            holder.position.copy(view.group.position);
            holder.rotation.copy(view.group.rotation);
            holder.scale.copy(view.group.scale);
            if (u.fwSummonKind === "dragon") holder.position.y += 3.4;
            holder.add(inst.wrap);
            this.scene.add(holder);
            playClip(inst, CLIPS[u.fwSummonKind].death, true);
            corpses.push({ inst: inst, holder: holder, t: 0, scene: this.scene, dragon: u.fwSummonKind === "dragon" });
          }
        }
      }
    }, this);
    var result = prevRender.call(this, state, ctx, dt);
    state.units.forEach(function (u) {
      var prev = prevUnits.get(u.id);
      var view = this.unitViews.get(u.id);
      var speed = prev && dt > 0 ? Math.hypot(u.x - prev.x, u.y - prev.y) / dt : 0;
      if (view && view.fwSummon && !u.dead) {
        var inst = view.fwSummon, clips = CLIPS[inst.kind];
        if (inst.kind === "dragon") {
          view.inner.position.y += 4.4 + Math.sin(state.time * 2.1 + u.id) * 0.35;
          view.inner.rotation.z *= 0.4;
        }
        var attacked = prev && u.attackAnim > 0.82 && prev.attackAnim <= 0.82;
        if (attacked) {
          playClip(inst, clips.attack, true);
          inst.speed = inst.kind === "dragon" ? 0.85 : 1.35;
          if (inst.kind === "dragon") inst.flameT = 0.85;
        } else if (prev && u.hp < prev.hp - 1 && !inst.once && state.time - inst.lastHitAt > 0.5) {
          inst.lastHitAt = state.time;
          playClip(inst, clips.hit, true);
          inst.speed = 1.15;
        } else if (!inst.once) {
          if (speed > 120) { playClip(inst, clips.run); inst.speed = Math.max(0.75, Math.min(1.6, speed / 240)); }
          else if (speed > 24) { playClip(inst, clips.walk); inst.speed = Math.max(0.7, Math.min(1.4, speed / 130)); }
          else { playClip(inst, clips.idle); inst.speed = 1; }
        }
        var distScene = player ? Math.hypot(u.x - player.x, u.y - player.y) / 10 : 0;
        var tier = distScene < 42 ? 0 : distScene < 70 ? 1 : 2;
        if (tier === 0 || (frameNo + u.id) % (tier === 1 ? 2 : 5) === 0) {
          updateInstance(inst, dt * (tier === 1 ? 2 : tier === 2 ? 5 : 1));
        }
      }
      prevUnits.set(u.id, { dead: u.dead, hp: u.hp, x: u.x, y: u.y, attackAnim: u.attackAnim || 0 });
    }, this);
    if (prevUnits.size > state.units.length + 40) {
      var alive = new Set(state.units.map(function (u) { return u.id; }));
      prevUnits.forEach(function (_, id) { if (!alive.has(id)) prevUnits.delete(id); });
    }
    for (var ci = corpses.length - 1; ci >= 0; ci--) {
      var corpse = corpses[ci];
      corpse.t += dt;
      updateInstance(corpse.inst, dt);
      if (corpse.dragon) corpse.holder.position.y = Math.max(0, corpse.holder.position.y - dt * 3.2);
      if (corpse.t > 1.5) {
        corpse.scene.remove(corpse.holder);
        disposeInstance(corpse.inst);
        corpses.splice(ci, 1);
      }
    }
    /* environment chunk distance culling */
    if (player && frameNo % 6 === 0) {
      var px = this.wx(player.x), pz = this.wz(player.y);
      envChunks.forEach(function (chunk) {
        if (chunk.view !== this) return;
        var d = Math.hypot(chunk.cx + 300 - px, chunk.cz + 200 - pz);
        chunk.mesh.visible = d < 460;
      }, this);
    }
    return result;
  };

  /* ---------- dragon summon button + confirm ---------- */
  var dragonBtn = document.createElement("button");
  dragonBtn.type = "button";
  dragonBtn.id = "fw-dragon-btn";
  dragonBtn.style.display = "none";
  document.body.appendChild(dragonBtn);
  var confirmEl = null;
  function closeConfirm() { if (confirmEl) { confirmEl.remove(); confirmEl = null; } }
  function openConfirm(state) {
    closeConfirm();
    var base = state.buildings.filter(function (b) { return b.kind === "base" && b.team === 0; })[0];
    var chimeras = state.units.filter(function (u) { return u.team === 0 && u.fwSummonKind === "chimera" && !u.dead; }).length;
    confirmEl = document.createElement("div");
    confirmEl.id = "fw-dragon-confirm";
    confirmEl.setAttribute("role", "dialog");
    confirmEl.setAttribute("aria-label", "確認召喚火龍");
    confirmEl.innerHTML =
      '<div class="fw-dragon-card">' +
      '<div class="fw-dragon-title">🔥 召喚火龍？</div>' +
      '<p>城堡血量餘下 <b>' + Math.ceil(base.hp / base.maxHp * 100) + '%</b>，劣勢反擊機會嚟喇。</p>' +
      '<p class="fw-dragon-cost">代價：消耗<b>所有水晶 💎' + state.crystals[0] + '</b> 同場上<b>所有奇米拉（' + chimeras + ' 隻）</b>，水晶歸零。</p>' +
      '<p>火龍大範圍錐形噴火：傷害＋4 秒持續燒傷，但<b>無法直接殺死敵人，敵人最低保留 1 血</b>（要隊友補刀）；對建築物零傷害。敵方電腦單位同箭塔／據點會優先攻擊火龍。每場每方只可以召喚一次，持續 75 秒。</p>' +
      '<div class="fw-dragon-actions">' +
      '<button type="button" class="fw-dragon-yes">🔥 獻祭召喚</button>' +
      '<button type="button" class="fw-dragon-no">唔召喚</button></div></div>';
    document.body.appendChild(confirmEl);
    confirmEl.querySelector(".fw-dragon-yes").addEventListener("click", function () {
      window.__fwDragonReq = true;
      closeConfirm();
    });
    confirmEl.querySelector(".fw-dragon-no").addEventListener("click", closeConfirm);
    confirmEl.addEventListener("pointerdown", function (e) { if (e.target === confirmEl) closeConfirm(); });
  }
  dragonBtn.addEventListener("click", function () {
    var b = window.__fwBattle;
    if (b && b.state) openConfirm(b.state);
  });
  function tickDragonUi() {
    var b = window.__fwBattle;
    if (!b || !b.state || b.state.over) {
      dragonBtn.style.display = "none";
      if (!b) closeConfirm();
      return;
    }
    var state = b.state;
    var base = state.buildings.filter(function (x) { return x.kind === "base" && x.team === 0; })[0];
    var used = state.fwDragonUsed && state.fwDragonUsed[0];
    var alive = state.units.filter(function (u) { return u.team === 0 && u.fwSummonKind === "dragon" && !u.dead; })[0];
    if (alive) {
      dragonBtn.style.display = "";
      dragonBtn.disabled = true;
      dragonBtn.className = "fw-dragon-active";
      dragonBtn.textContent = "🔥 火龍 HP " + Math.ceil(alive.hp) + "/" + alive.maxHp + "（噴火留 1 血）";
      dragonBtn.setAttribute("aria-label", "火龍作戰中，血量 " + Math.ceil(alive.hp) + " / " + alive.maxHp);
      return;
    }
    if (base && base.hp > 0 && base.hp <= base.maxHp * 0.10 && !used) {
      dragonBtn.style.display = "";
      dragonBtn.disabled = false;
      dragonBtn.className = "fw-dragon-ready";
      dragonBtn.textContent = "🔥 召喚火龍（城堡剩 " + Math.ceil(base.hp / base.maxHp * 100) + "%）";
      dragonBtn.setAttribute("aria-label", "召喚火龍：城堡血量餘下 " + Math.ceil(base.hp / base.maxHp * 100) + "%，撳掣睇獻祭代價再確認");
    } else {
      dragonBtn.style.display = "none";
    }
  }
  setInterval(tickDragonUi, 220);
  tickDragonUi();

  /* ---------- CC0 credit in the 玩法 dialog ---------- */
  function injectCredit() {
    var dialog = document.querySelector('[aria-label="玩法教學"] ol');
    if (!dialog || dialog.querySelector("[data-fw-summon-credit]")) return;
    var li = document.createElement("li");
    li.className = "retro-inset p-3";
    li.dataset.fwSummonCredit = "1";
    li.innerHTML = "<b class=\"text-amber-300\">召喚獸＋環境模型鳴謝 · Credits</b><br>" +
      "奇米拉以 Quaternius「Ultimate Animated Animals」Wolf 為基底改色，拼上獅鬃、背上羊頭、蛇尾同翼；" +
      "火龍係 Quaternius「Ultimate Monsters」Dragon 改色。環境樹木岩石草花來自「Stylized Nature MegaKit」，城堡箭塔民房來自「Medieval Village MegaKit」組裝。" +
      "全部 Quaternius 模型以 CC0 1.0 公共領域授權釋出（唔使署名，呢度保留證明）；授權全文隨遊戲存放於 assets/LICENSE.txt。";
    dialog.appendChild(li);
  }
  var mo = new MutationObserver(injectCredit);
  mo.observe(document.body, { childList: true, subtree: true });
})();
