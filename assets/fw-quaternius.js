/* FINAL WAR x Quaternius RPG Character Pack (CC0 1.0).
   Replaces the procedural heroes/NPCs with the pack GLBs:
   Warrior=戰士 Ranger=遊俠 Wizard=魔導師 Monk=拳鬥士 Rogue=盜賊 Cleric=牧師.
   Geometries/materials/textures are shared across clones; every clone gets
   its own bone hierarchy + bone texture (SkeletonUtils-style retargeting,
   implemented here because the game bundle tree-shakes Three's animation
   classes out). If a GLB fails to load, that class falls back to the old
   procedural character — never a blank battlefield. */
(function () {
  "use strict";
  var Q = window.__fwQ3D;
  if (!Q) return;

  var FILES = {
    warrior: "assets/Warrior.glb",
    scout: "assets/Ranger.glb",
    sorcerer: "assets/Wizard.glb",
    fencer: "assets/Monk.glb",
    rogue: "assets/Rogue.glb",
    cleric: "assets/Cleric.glb"
  };
  var ZH = { warrior: "戰士", scout: "遊俠", sorcerer: "魔導師", fencer: "拳鬥士", rogue: "盜賊", cleric: "牧師" };
  var MODEL_SCALE = 2.12; /* 2.95-unit model -> ~6.25, matching old hero height */

  var CLIPS = {
    warrior: { idle: "Idle_Weapon", walk: "Walk", run: "Run_Weapon", attack: ["Sword_Attack", "Sword_Attack2"], skills: ["Sword_Attack", "Roll", "Idle_Attacking", "Sword_Attack2", "Idle_Attacking"] },
    scout: { idle: "Idle_Weapon", walk: "Walk", run: "Run_Holding", attack: ["Bow_Shoot", "Bow_Draw"], skills: ["Bow_Shoot", "Roll", "Bow_Draw", "Bow_Shoot", "Idle_Attacking"] },
    sorcerer: { idle: "Idle_Weapon", walk: "Walk", run: "Run_Weapon", attack: ["Staff_Attack", "Spell1"], skills: ["Staff_Attack", "Spell1", "Spell2", "Spell1", "Spell2"] },
    fencer: { idle: "Idle_Attacking", walk: "Walk", run: "Run", attack: ["Attack", "Attack2"], skills: ["Attack", "Roll", "Attack2", "Attack2", "Attack"] },
    rogue: { idle: "Attacking_Idle", walk: "Walk", run: "Run", attack: ["Dagger_Attack", "Dagger_Attack2"], skills: ["Dagger_Attack", "Roll", "Dagger_Attack2", "Dagger_Attack", "Dagger_Attack2"] },
    cleric: { idle: "Idle_Weapon", walk: "Walk", run: "Run", attack: ["Staff_Attack", "Spell1"], skills: ["Staff_Attack", "Spell1", "Spell1", "Spell1", "Spell1"] }
  };
  var ONCE = { Death: 1, RecieveHit: 1, RecieveHit_2: 1, Roll: 1, Bow_Shoot: 1, Sword_Attack: 1, Sword_Attack2: 1, Staff_Attack: 1, Spell1: 1, Spell2: 1, Attack: 1, Attack2: 1, Punch: 1, Bow_Draw: 1, Dagger_Attack: 1, Dagger_Attack2: 1 };

  var templates = {};   /* cls -> parsed template */
  var failed = {};      /* cls -> true */
  var loadStart = performance.now();
  var readyCount = 0;
  var instances = new Set();
  var status = { ready: false, failed: [], loadMs: 0, instances: 0, fallback: false };
  window.__fwQuaternius = status;

  /* ---------- loading overlay ---------- */
  var overlay = document.createElement("div");
  overlay.id = "fw-q-loading";
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-label", "載入 Quaternius 角色模型");
  overlay.innerHTML =
    '<div class="fw-q-card"><div class="fw-q-title">FINAL WAR</div>' +
    '<div class="fw-q-sub">載入 Quaternius 角色模型中…</div>' +
    '<div class="fw-q-bar"><i></i></div>' +
    '<div class="fw-q-note">戰士 Warrior · 遊俠 Ranger · 魔導師 Wizard · 拳鬥士 Monk · 盜賊 Rogue · 牧師 Cleric<br>模型：Quaternius RPG Character Pack（CC0 1.0）</div></div>';
  document.body.appendChild(overlay);
  var barFill = overlay.querySelector(".fw-q-bar i");
  var subEl = overlay.querySelector(".fw-q-sub");
  function setProgress() {
    var done = readyCount + Object.keys(failed).length;
    if (barFill) barFill.style.width = Math.round(done / 6 * 100) + "%";
    if (done >= 6) {
      status.ready = readyCount > 0;
      status.failed = Object.keys(failed);
      status.fallback = readyCount < 6;
      status.loadMs = Math.round(performance.now() - loadStart);
      document.documentElement.dataset.fwQuaternius = readyCount === 6 ? "ready" : readyCount > 0 ? "partial" : "fallback";
      if (readyCount === 0) {
        subEl.textContent = "模型載入失敗，改用原有角色出戰";
        setTimeout(hideOverlay, 900);
      } else {
        hideOverlay();
        makeLobbySnapshots();
      }
    }
  }
  function hideOverlay() {
    overlay.classList.add("fw-q-hide");
    setTimeout(function () { overlay.remove(); }, 450);
  }
  setTimeout(function () { if (overlay.isConnected && readyCount + Object.keys(failed).length < 6) hideOverlay(); }, 12000);

  /* ---------- GLB parsing ---------- */
  var COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  var TYPE_N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

  function parseGLB(buf) {
    var dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not glb");
    var jsonLen = dv.getUint32(12, true);
    var json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
    var binOff = 20 + jsonLen;
    var binLen = dv.getUint32(binOff, true);
    var bin = new Uint8Array(buf, binOff + 8, binLen);
    return { json: json, bin: bin };
  }
  function readAccessor(g, idx) {
    var acc = g.json.accessors[idx];
    var view = g.json.bufferViews[acc.bufferView];
    var Arr = COMP[acc.componentType];
    var n = TYPE_N[acc.type];
    var count = acc.count;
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
      var url = URL.createObjectURL(new Blob([bytes], { type: img.mimeType || "image/jpeg" }));
      var el = new Image();
      el.onload = function () {
        var tex = new Q.Texture(el);
        tex.flipY = false;
        tex.colorSpace = "srgb";
        tex.wrapS = 1000; tex.wrapT = 1000; /* RepeatWrapping */
        tex.magFilter = 1006; tex.minFilter = 1008;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        resolve(tex);
      };
      el.onerror = function () { resolve(null); };
      el.src = url;
    });
  }

  function buildTemplate(cls, g) {
    var json = g.json;
    var texPromises = (json.images || []).map(function (_, i) { return loadTexture(g, i); });
    return Promise.all(texPromises).then(function (textures) {
      var materials = (json.materials || []).map(function (m) {
        var pbr = m.pbrMetallicRoughness || {};
        var tex = null;
        if (pbr.baseColorTexture) {
          var t = json.textures[pbr.baseColorTexture.index];
          tex = textures[t.source] || null;
        }
        var col = pbr.baseColorFactor || [1, 1, 1, 1];
        var mat = new Q.Lambert({
          map: tex,
          side: m.doubleSided ? Q.DoubleSide : 0,
          transparent: m.alphaMode === "BLEND",
          opacity: col[3]
        });
        mat.color.setRGB(col[0], col[1], col[2], "srgb");
        if (mat.emissive) mat.emissive.setRGB(0.14, 0.13, 0.12);
        mat.userData.fwShared = true;
        return mat;
      });
      var geometries = (json.meshes || []).map(function (mesh) {
        return mesh.primitives.map(function (prim) {
          var geo = new Q.BufferGeometry();
          var at = prim.attributes;
          geo.setAttribute("position", new Q.BufferAttribute(readAccessor(g, at.POSITION), 3));
          if (at.NORMAL !== undefined) geo.setAttribute("normal", new Q.BufferAttribute(readAccessor(g, at.NORMAL), 3));
          if (at.TEXCOORD_0 !== undefined) geo.setAttribute("uv", new Q.BufferAttribute(readAccessor(g, at.TEXCOORD_0), 2));
          if (at.JOINTS_0 !== undefined) {
            var joints = readAccessor(g, at.JOINTS_0);
            geo.setAttribute("skinIndex", new Q.BufferAttribute(new Uint16Array(joints), 4));
          }
          if (at.WEIGHTS_0 !== undefined) geo.setAttribute("skinWeight", new Q.BufferAttribute(readAccessor(g, at.WEIGHTS_0), 4));
          if (prim.indices !== undefined) geo.setIndex(new Q.BufferAttribute(readAccessor(g, prim.indices), 1));
          geo.computeBoundingSphere();
          geo.userData.fwShared = true;
          return { geo: geo, mat: materials[prim.material || 0] || materials[0] };
        });
      });
      var skins = (json.skins || []).map(function (skin) {
        var ibm = skin.inverseBindMatrices !== undefined ? readAccessor(g, skin.inverseBindMatrices) : null;
        var inverses = skin.joints.map(function (_, i) {
          var m = new Q.Matrix4();
          if (ibm) m.fromArray(ibm, i * 16);
          return m;
        });
        return { joints: skin.joints.slice(), inverses: inverses };
      });
      var clips = {};
      (json.animations || []).forEach(function (anim) {
        var tracks = [];
        var dur = 0;
        anim.channels.forEach(function (ch) {
          var sampler = anim.samplers[ch.sampler];
          var times = readAccessor(g, sampler.input);
          var values = readAccessor(g, sampler.output);
          dur = Math.max(dur, times[times.length - 1] || 0);
          tracks.push({ node: ch.target.node, path: ch.target.path, times: times, values: values, interp: sampler.interpolation || "LINEAR" });
        });
        clips[anim.name] = { name: anim.name, duration: Math.max(dur, 0.01), tracks: tracks };
      });
      return {
        cls: cls,
        nodes: json.nodes,
        roots: json.scenes[json.scene || 0].nodes.slice(),
        geometries: geometries,
        skins: skins,
        clips: clips
      };
    });
  }

  Object.keys(FILES).forEach(function (cls) {
    fetch(FILES[cls])
      .then(function (r) { if (!r.ok) throw new Error("http " + r.status); return r.arrayBuffer(); })
      .then(function (buf) { return buildTemplate(cls, parseGLB(buf)); })
      .then(function (tpl) { templates[cls] = tpl; readyCount++; setProgress(); })
      .catch(function () { failed[cls] = true; setProgress(); });
  });

  /* ---------- nation cloak / banner materials ---------- */
  var nationMats = {};
  function nationMaterial(colorHex, darkHex, emblem) {
    var key = colorHex + "|" + emblem;
    if (nationMats[key]) return nationMats[key];
    var c = document.createElement("canvas");
    c.width = 128; c.height = 160;
    var x = c.getContext("2d");
    x.fillStyle = colorHex; x.fillRect(0, 0, 128, 160);
    x.fillStyle = darkHex; x.fillRect(0, 128, 128, 32);
    x.strokeStyle = "rgba(255,246,220,0.9)"; x.lineWidth = 5;
    x.strokeRect(7, 7, 114, 146);
    x.beginPath(); x.arc(64, 66, 34, 0, Math.PI * 2);
    x.fillStyle = "rgba(255,246,220,0.92)"; x.fill();
    x.font = "900 40px sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
    x.fillStyle = darkHex; x.fillText(emblem || "◆", 64, 68);
    var tex = new Q.CanvasTexture(c);
    tex.colorSpace = "srgb";
    var mat = new Q.Lambert({ map: tex, side: Q.DoubleSide });
    mat.userData.fwShared = true;
    nationMats[key] = mat;
    return mat;
  }
  var clothGeo = null, shoulderGeo = null, poleGeo = null, flagGeo = null;
  function sharedGeos() {
    if (clothGeo) return;
    clothGeo = new Q.Plane(1.25, 2.5, 6, 8);
    var pos = clothGeo.getAttribute("position");
    for (var i = 0; i < pos.count; i++) {
      var px = pos.getX(i), py = pos.getY(i);
      pos.setZ(i, Math.sin((px + 0.63) * 3) * 0.1 * (1.25 - py) / 2.5 - Math.max(0, 1.25 - py) * 0.14);
    }
    clothGeo.computeVertexNormals();
    clothGeo.userData.fwShared = true;
    shoulderGeo = new Q.Box(0.8, 0.14, 0.7);
    shoulderGeo.userData.fwShared = true;
    poleGeo = new Q.Cylinder(0.04, 0.04, 2.8, 6);
    poleGeo.userData.fwShared = true;
    flagGeo = new Q.Plane(1.15, 0.8, 6, 4);
    var fp = flagGeo.getAttribute("position");
    for (var j = 0; j < fp.count; j++) fp.setZ(j, Math.sin((fp.getX(j) + 0.58) * 3.2) * 0.12);
    flagGeo.computeVertexNormals();
    flagGeo.userData.fwShared = true;
  }

  /* ---------- instance (one clone) ---------- */
  function makeSkeleton(mesh, bones, inverses) {
    var size = Math.ceil(Math.sqrt(bones.length * 4));
    var boneMatrices = new Float32Array(size * size * 4);
    var boneTexture = new Q.DataTexture(boneMatrices, size, size, 1023, 1015);
    boneTexture.magFilter = 1003; boneTexture.minFilter = 1003;
    boneTexture.generateMipmaps = false;
    boneTexture.flipY = false;
    boneTexture.needsUpdate = true;
    var offset = new Q.Matrix4();
    var invMesh = new Q.Matrix4();
    var skeleton = {
      bones: bones,
      boneInverses: inverses,
      boneMatrices: boneMatrices,
      boneTexture: boneTexture,
      boneTextureSize: size,
      computeBoneTexture: function () { this.boneTexture = boneTexture; this.boneTextureSize = size; },
      update: function () {
        /* Detached bind: bindMatrix stays identity (the renderer uploads
           that uniform once and never refreshes the mutated matrix), so
           fold inverse(meshWorld) into every bone matrix instead. Then
           modelView * boneMatrix * pos lands exactly at
           boneWorld * inverseBind * pos, at any scale/rotation/position. */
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
    return skeleton;
  }

  function createInstance(cls, nationColor, nationDark, emblem, isHero) {
    var tpl = templates[cls];
    if (!tpl) return null;
    sharedGeos();
    var nodeObjs = tpl.nodes.map(function (n) {
      var o = new Q.Object3D();
      o.name = n.name || "";
      if (n.translation) o.position.fromArray(n.translation);
      if (n.rotation) o.quaternion.fromArray(n.rotation);
      if (n.scale) o.scale.fromArray(n.scale);
      if (n.matrix) {
        var m = new Q.Matrix4().fromArray(n.matrix);
        m.decompose(o.position, o.quaternion, o.scale);
      }
      return o;
    });
    tpl.nodes.forEach(function (n, i) {
      (n.children || []).forEach(function (ci) { nodeObjs[i].add(nodeObjs[ci]); });
    });
    var casters = [];
    var skeletons = [];
    tpl.nodes.forEach(function (n, i) {
      if (n.mesh === undefined) return;
      tpl.geometries[n.mesh].forEach(function (part) {
        var mesh = new Q.Mesh(part.geo, part.mat);
        mesh.frustumCulled = false;
        mesh.castShadow = true;
        if (n.skin !== undefined) {
          var skin = tpl.skins[n.skin];
          var bones = skin.joints.map(function (j) { return nodeObjs[j]; });
          mesh.isSkinnedMesh = true;
          mesh.type = "SkinnedMesh";
          mesh.bindMode = "detached";
          mesh.bindMatrix = new Q.Matrix4();
          mesh.bindMatrixInverse = new Q.Matrix4();
          mesh.skeleton = makeSkeleton(mesh, bones, skin.inverses);
          skeletons.push(mesh.skeleton);
        }
        nodeObjs[i].add(mesh);
        casters.push(mesh);
      });
    });
    var model = new Q.Group();
    tpl.roots.forEach(function (r) { model.add(nodeObjs[r]); });
    model.rotation.y = Math.PI / 2; /* GLB faces +Z, game faces +X */
    model.scale.setScalar(MODEL_SCALE);

    var wrap = new Q.Group();
    wrap.add(model);

    /* nation identification without tinting skin: cloak + shoulder cloth */
    var cloakMat = nationMaterial(nationColor, nationDark, emblem);
    var cloak = new Q.Mesh(clothGeo, cloakMat);
    cloak.position.set(-0.72, 3.15, 0);
    cloak.rotation.y = Math.PI / 2;
    cloak.rotation.x = 0.08;
    cloak.castShadow = true;
    wrap.add(cloak);
    casters.push(cloak);
    [-1, 1].forEach(function (sd) {
      var sh = new Q.Mesh(shoulderGeo, cloakMat);
      sh.position.set(-0.08, 4.62, sd * 1.02);
      sh.rotation.x = sd * 0.28;
      wrap.add(sh);
    });
    var banner = null;
    if (isHero) {
      banner = new Q.Group();
      var pole = new Q.Mesh(poleGeo, new Q.Lambert({ color: 0x6e4525 }));
      pole.position.set(-0.95, 5.9, 0.58);
      banner.add(pole);
      var flag = new Q.Mesh(flagGeo, cloakMat);
      flag.position.set(-0.95, 6.85, 1.18); flag.rotation.y = Math.PI / 2;
      banner.add(flag);
      wrap.add(banner);
    }

    var rest = { pos: [], quat: [], scale: [] };
    tpl.nodes.forEach(function (n) {
      rest.pos.push(n.translation ? n.translation.slice() : [0, 0, 0]);
      rest.quat.push(n.rotation ? n.rotation.slice() : [0, 0, 0, 1]);
      rest.scale.push(n.scale ? n.scale.slice() : [1, 1, 1]);
    });

    var inst = {
      cls: cls, tpl: tpl, wrap: wrap, model: model, nodeObjs: nodeObjs,
      casters: casters, skeletons: skeletons, cloak: cloak, banner: banner,
      rest: rest, clip: null, clipName: "", time: Math.random() * 2,
      speed: 1, once: false, blend: 1, prevClip: null, prevTime: 0, prevSpeed: 1,
      mode: "preview", dead: false, attackAlt: 0, lastHitAt: -9, clock: 0,
      poseA: null, poseB: null
    };
    inst.poseA = makePose(tpl.nodes.length);
    inst.poseB = makePose(tpl.nodes.length);
    instances.add(inst);
    status.instances = instances.size;
    playClip(inst, CLIPS[cls].idle, true);
    sampleAndApply(inst, 0);
    return inst;
  }
  function makePose(n) {
    return { pos: new Float32Array(n * 3), quat: new Float32Array(n * 4), scale: new Float32Array(n * 3) };
  }
  function fillRest(inst, pose) {
    for (var i = 0; i < inst.rest.pos.length; i++) {
      pose.pos.set(inst.rest.pos[i], i * 3);
      pose.quat.set(inst.rest.quat[i], i * 4);
      pose.scale.set(inst.rest.scale[i], i * 3);
    }
  }
  function sampleTrack(track, t, out, offset, isQuat) {
    var times = track.times, values = track.values;
    var n = isQuat ? 4 : 3;
    if (t <= times[0]) { for (var k = 0; k < n; k++) out[offset + k] = values[k]; return; }
    var last = times.length - 1;
    if (t >= times[last]) { for (var k2 = 0; k2 < n; k2++) out[offset + k2] = values[last * n + k2]; return; }
    var lo = 0, hi = last;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; }
    var span = times[hi] - times[lo] || 1;
    var f = track.interp === "STEP" ? 0 : (t - times[lo]) / span;
    if (isQuat) {
      var ax = values[lo * 4], ay = values[lo * 4 + 1], az = values[lo * 4 + 2], aw = values[lo * 4 + 3];
      var bx = values[hi * 4], by = values[hi * 4 + 1], bz = values[hi * 4 + 2], bw = values[hi * 4 + 3];
      var dot = ax * bx + ay * by + az * bz + aw * bw;
      if (dot < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; dot = -dot; }
      var s0, s1;
      if (dot > 0.9995) { s0 = 1 - f; s1 = f; }
      else {
        var theta = Math.acos(Math.min(1, dot));
        var sin = Math.sin(theta) || 1;
        s0 = Math.sin((1 - f) * theta) / sin;
        s1 = Math.sin(f * theta) / sin;
      }
      out[offset] = ax * s0 + bx * s1;
      out[offset + 1] = ay * s0 + by * s1;
      out[offset + 2] = az * s0 + bz * s1;
      out[offset + 3] = aw * s0 + bw * s1;
    } else {
      for (var k3 = 0; k3 < n; k3++) {
        var a = values[lo * n + k3], b = values[hi * n + k3];
        out[offset + k3] = a + (b - a) * f;
      }
    }
  }
  function sampleClip(inst, clip, t, pose) {
    fillRest(inst, pose);
    if (!clip) return;
    var tt = clip.duration > 0 ? t % clip.duration : 0;
    if (t >= clip.duration && ONCE[clip.name]) tt = clip.duration;
    for (var i = 0; i < clip.tracks.length; i++) {
      var track = clip.tracks[i];
      if (track.path === "translation") sampleTrack(track, tt, pose.pos, track.node * 3, false);
      else if (track.path === "rotation") sampleTrack(track, tt, pose.quat, track.node * 4, true);
      else if (track.path === "scale") sampleTrack(track, tt, pose.scale, track.node * 3, false);
    }
  }
  function sampleAndApply(inst, dt) {
    sampleClip(inst, inst.clip, inst.time, inst.poseA);
    var pose = inst.poseA;
    if (inst.blend < 1 && inst.prevClip) {
      sampleClip(inst, inst.prevClip, inst.prevTime, inst.poseB);
      var w = inst.blend, iw = 1 - w;
      for (var i = 0; i < pose.pos.length; i++) pose.pos[i] = inst.poseB.pos[i] * iw + pose.pos[i] * w;
      for (var j = 0; j < pose.scale.length; j++) pose.scale[j] = inst.poseB.scale[j] * iw + pose.scale[j] * w;
      for (var q = 0; q < pose.quat.length; q += 4) {
        var dot = inst.poseB.quat[q] * pose.quat[q] + inst.poseB.quat[q + 1] * pose.quat[q + 1] +
          inst.poseB.quat[q + 2] * pose.quat[q + 2] + inst.poseB.quat[q + 3] * pose.quat[q + 3];
        var sgn = dot < 0 ? -1 : 1;
        var x = inst.poseB.quat[q] * iw + pose.quat[q] * w * sgn;
        var y = inst.poseB.quat[q + 1] * iw + pose.quat[q + 1] * w * sgn;
        var z = inst.poseB.quat[q + 2] * iw + pose.quat[q + 2] * w * sgn;
        var ww = inst.poseB.quat[q + 3] * iw + pose.quat[q + 3] * w * sgn;
        var len = Math.hypot(x, y, z, ww) || 1;
        pose.quat[q] = x / len; pose.quat[q + 1] = y / len; pose.quat[q + 2] = z / len; pose.quat[q + 3] = ww / len;
      }
    }
    for (var n = 0; n < inst.nodeObjs.length; n++) {
      var o = inst.nodeObjs[n];
      o.position.set(pose.pos[n * 3], pose.pos[n * 3 + 1], pose.pos[n * 3 + 2]);
      o.quaternion.set(pose.quat[n * 4], pose.quat[n * 4 + 1], pose.quat[n * 4 + 2], pose.quat[n * 4 + 3]);
      o.scale.set(pose.scale[n * 3], pose.scale[n * 3 + 1], pose.scale[n * 3 + 2]);
    }
    if (inst.cloak) inst.cloak.rotation.x = 0.08 + Math.sin(inst.clock * 3.1) * 0.045;
    if (inst.banner) inst.banner.rotation.z = Math.sin(inst.clock * 2.3) * 0.05;
  }
  function playClip(inst, name, force) {
    var clip = inst.tpl.clips[name] || inst.tpl.clips.Idle;
    if (!clip) return false;
    if (!force && inst.clipName === clip.name && !inst.once) return true;
    if (inst.clip && inst.clip !== clip) {
      inst.prevClip = inst.clip;
      inst.prevTime = inst.time;
      inst.prevSpeed = inst.speed;
      inst.blend = 0;
    }
    inst.clip = clip;
    inst.clipName = clip.name;
    inst.time = 0;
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
      inst.once = false;
      inst.clipName = "";
      if (!inst.dead) playClip(inst, CLIPS[inst.cls].idle, true);
    }
    sampleAndApply(inst, dt);
  }
  function disposeInstance(inst) {
    instances.delete(inst);
    status.instances = instances.size;
    inst.skeletons.forEach(function (sk) { sk.dispose(); });
  }

  /* ---------- unit view replacement ---------- */
  var origMake = Q.origMakeUnitView;
  function nationOf(colorHex) {
    var n = Q.nations.filter(function (x) { return x.color === colorHex; })[0];
    return n || Q.nations[0];
  }
  Q.ViewProto.makeUnitView = function (unit, color, dark) {
    if (unit.isBeast || !templates[unit.cls]) {
      return origMake.call(this, unit, color, dark);
    }
    var nation = nationOf(color);
    var inst = createInstance(unit.cls, color, dark, nation.emblem, unit.isHero || unit.isPlayer);
    if (!inst) return origMake.call(this, unit, color, dark);
    inst.mode = window.__fwBattle ? "battle" : "preview";

    var group = new Q.Group();
    var inner = new Q.Group();
    group.add(inner);
    inner.add(inst.wrap);

    var disc = new Q.Mesh(new Q.Circle(1.85, 28),
      new Q.Basic({ color: new Q.Color(color), transparent: true, opacity: 0.5, depthWrite: false }));
    disc.rotation.x = -Math.PI / 2; disc.position.y = 0.09; disc.renderOrder = 1;
    group.add(disc);
    var baseRing = new Q.Mesh(new Q.Ring(1.68, 2.0, 32),
      new Q.Basic({ color: unit.team === 0 ? 0x35b6ff : 0xff7a2e, transparent: true, opacity: 0.95, depthWrite: false, side: Q.DoubleSide }));
    baseRing.rotation.x = -Math.PI / 2; baseRing.position.y = 0.14; baseRing.renderOrder = 2;
    group.add(baseRing);
    var ring = new Q.Mesh(new Q.Ring(2.25, 2.68, 32),
      new Q.Basic({ color: 0xffd93c, transparent: true, opacity: 0.95, depthWrite: false, side: Q.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.18; ring.renderOrder = 2; ring.visible = false;
    group.add(ring);
    var bubble = new Q.Mesh(new Q.Sphere(2.6, 12, 9),
      new Q.Lambert({ color: 0x7fd4f7, transparent: true, opacity: 0.28, emissive: 0x2a7fa8, emissiveIntensity: 0.4, depthWrite: false }));
    bubble.position.y = 3.1; bubble.scale.set(1, 1.2, 1); bubble.visible = false;
    group.add(bubble);
    var guardMesh = new Q.Mesh(new Q.Sphere(2.25, 18, 13),
      new Q.Lambert({ color: 0x7fd4f7, transparent: true, opacity: 0.42, emissive: 0x2a7fa8, emissiveIntensity: 0.75, depthWrite: false, side: Q.DoubleSide }));
    guardMesh.position.set(1.5, 3.2, 0); guardMesh.scale.set(0.36, 1.08, 0.98);
    guardMesh.visible = false; guardMesh.renderOrder = 4;
    group.add(guardMesh);
    var slashColor = unit.cls === "warrior" ? 0xffd93c : unit.cls === "scout" ? 0xa8e063 : unit.cls === "sorcerer" ? 0xff9ecb : unit.cls === "rogue" ? 0x9a6ae0 : unit.cls === "cleric" ? 0xffe9a8 : 0x7fd4f7;
    var slash = new Q.Mesh(new Q.Ring(2.4, 3.6, 24, 1, -0.4, 2.1),
      new Q.Basic({ color: slashColor, transparent: true, opacity: 0, depthWrite: false, side: Q.DoubleSide, blending: 2 }));
    slash.rotation.x = -Math.PI / 2; slash.position.y = 0.34; slash.renderOrder = 3; slash.visible = false;
    group.add(slash);

    var dummy = function () { return new Q.Object3D(); };
    return {
      key: "", group: group, inner: inner,
      legL: dummy(), legR: dummy(), legBL: null, legBR: null,
      armL: dummy(), armR: dummy(), cape: inst.cloak, tail: null,
      disc: disc, ring: ring, bubble: bubble, guardMesh: guardMesh,
      baseRing: baseRing, slash: slash,
      fwOutlines: [], fwHairParts: [], fwCapeStrips: [],
      fwCasters: inst.casters, fwQ: inst
    };
  };

  /* ---------- battle animation driving ---------- */
  var prevUnits = new Map();
  var corpses = [];
  var frameNo = 0;
  var origRender = Q.ViewProto.render;
  Q.ViewProto.render = function (state, ctx, dt) {
    frameNo++;
    var player = state.units.filter(function (u) { return u.isPlayer; })[0];
    /* death corpses: the game hides dead units immediately, so keep a
       short-lived clone playing the Death clip at the fall position. */
    state.units.forEach(function (u) {
      var prev = prevUnits.get(u.id);
      if (prev && !prev.dead && u.dead && !u.isBeast && templates[u.cls] && corpses.length < 12) {
        var view = this.unitViews.get(u.id);
        if (view && view.fwQ) {
          var nation = nationOf(u.team === 0 ? nationColorOf(state.playerNation) : nationColorOf(state.enemyNation));
          var inst = createInstance(u.cls, nation.color, nation.dark, nation.emblem, u.isHero);
          if (inst) {
            inst.mode = "corpse";
            inst.dead = true;
            var holder = new Q.Group();
            holder.position.copy(view.group.position);
            holder.rotation.copy(view.group.rotation);
            holder.scale.copy(view.group.scale);
            holder.add(inst.wrap);
            this.scene.add(holder);
            playClip(inst, "Death", true);
            inst.speed = 1;
            corpses.push({ inst: inst, holder: holder, t: 0, scene: this.scene });
          }
        }
      }
    }, this);

    var result = origRender.call(this, state, ctx, dt);

    var now = state.time;
    state.units.forEach(function (u) {
      var prev = prevUnits.get(u.id);
      var view = this.unitViews.get(u.id);
      var speed = 0;
      if (prev && dt > 0) speed = Math.hypot(u.x - prev.x, u.y - prev.y) / dt;
      if (view && view.fwQ && !u.dead) {
        var inst = view.fwQ;
        inst.mode = "battle";
        /* remove procedural bob/lean; GLB clips carry the motion */
        var jumpH = u.jumpT > 0 && u.jumpDur > 0 ? Math.sin(Math.min(1, 1 - u.jumpT / u.jumpDur) * Math.PI) * 2.7 : 0;
        view.inner.position.y = jumpH;
        view.inner.rotation.z *= 0.35;

        var distScene = player ? Math.hypot(u.x - player.x, u.y - player.y) / 10 : 0;
        var tier = u.isPlayer || distScene < 36 ? 0 : distScene < 62 ? 1 : 2;
        var due = tier === 0 || (tier === 1 && (frameNo + u.id) % 3 === 0) || (tier === 2 && (frameNo + u.id) % 8 === 0);
        var stepDt = dt * (tier === 1 ? 3 : tier === 2 ? 8 : 1);

        /* triggers */
        var skillIdx = -1;
        if (prev && u.skillCd && prev.skillCd) {
          for (var si = 0; si < 5; si++) {
            if (u.skillCd[si] > prev.skillCd[si] + 0.4) { skillIdx = si; break; }
          }
        }
        var attacked = prev && u.attackAnim > 0.82 && prev.attackAnim <= 0.82;
        if (skillIdx >= 0) {
          playClip(inst, CLIPS[u.cls].skills[skillIdx], true);
          inst.speed = skillIdx === 0 ? 1.25 : 1;
        } else if (attacked) {
          inst.attackAlt = (inst.attackAlt + 1) % 2;
          playClip(inst, CLIPS[u.cls].attack[inst.attackAlt], true);
          inst.speed = u.cls === "fencer" || u.cls === "rogue" ? 1.5 : 1.2;
        } else if (prev && u.hp < prev.hp - 1 && !inst.once && now - inst.lastHitAt > 0.4) {
          inst.lastHitAt = now;
          playClip(inst, inst.tpl.clips.RecieveHit_2 && (u.id % 2) ? "RecieveHit_2" : "RecieveHit", true);
          inst.speed = 1.15;
        } else if (!inst.once) {
          if (u.jumpT > 0) {
            if (inst.clipName !== "Roll") { playClip(inst, "Roll", true); inst.speed = 1.35; }
          } else if (u.gatherT > 0) {
            playClip(inst, "PickUp");
            inst.speed = 0.8;
          } else if (speed > 150) {
            playClip(inst, CLIPS[u.cls].run);
            inst.speed = Math.max(0.72, Math.min(1.7, speed / 330));
          } else if (speed > 26) {
            playClip(inst, CLIPS[u.cls].walk);
            inst.speed = Math.max(0.7, Math.min(1.5, speed / 150));
          } else {
            playClip(inst, u.guarding || u.guardT > 0 ? "Idle_Attacking" : CLIPS[u.cls].idle);
            inst.speed = 1;
          }
        }
        if (due) updateInstance(inst, stepDt);
      }
      prevUnits.set(u.id, {
        dead: u.dead, hp: u.hp, x: u.x, y: u.y,
        attackAnim: u.attackAnim || 0,
        skillCd: u.skillCd ? u.skillCd.slice() : null
      });
    }, this);
    /* prune prev for units that left */
    if (prevUnits.size > state.units.length + 40) {
      var alive = new Set(state.units.map(function (u) { return u.id; }));
      prevUnits.forEach(function (_, id) { if (!alive.has(id)) prevUnits.delete(id); });
    }
    /* corpses */
    for (var ci = corpses.length - 1; ci >= 0; ci--) {
      var corpse = corpses[ci];
      corpse.t += dt;
      updateInstance(corpse.inst, dt);
      if (corpse.t > 1.3) {
        corpse.scene.remove(corpse.holder);
        disposeInstance(corpse.inst);
        corpses.splice(ci, 1);
      }
    }
    return result;
  };
  function nationColorOf(id) {
    var n = Q.nations.filter(function (x) { return x.id === id; })[0] || Q.nations[0];
    return n.color;
  }

  /* preview instances idle-animate outside battle */
  var lastT = performance.now();
  function previewLoop(now) {
    requestAnimationFrame(previewLoop);
    var dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    if (window.__fwBattle) return;
    instances.forEach(function (inst) {
      if (inst.mode === "preview" && inst.wrap.parent) updateInstance(inst, dt);
    });
  }
  requestAnimationFrame(previewLoop);

  /* ---------- lobby class-card GLB snapshots ---------- */
  var snapshots = {};
  function makeLobbySnapshots() {
    try {
      var renderer = new Q.Renderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(1);
      renderer.setSize(360, 420, false);
      var scene = new Q.Scene();
      var camera = new Q.Camera(36, 360 / 420, 0.1, 100);
      camera.position.set(5.2, 4.3, 12.4);
      camera.lookAt(0, 3.0, 0);
      scene.add(new Q.Hemi(0xeaf4ff, 0x9a7a52, 1.7));
      var sun = new Q.Dir(0xfff2d8, 3.0);
      sun.position.set(6, 12, 8);
      scene.add(sun);
      var fill = new Q.Dir(0xbfe0ff, 0.8);
      fill.position.set(-8, 5, -6);
      scene.add(fill);
      var nation = Q.nations[0];
      Object.keys(FILES).forEach(function (cls) {
        if (!templates[cls]) return;
        var inst = createInstance(cls, nation.color, nation.dark, nation.emblem, true);
        if (!inst) return;
        inst.mode = "snapshot";
        inst.wrap.rotation.y = -0.85;
        scene.add(inst.wrap);
        playClip(inst, CLIPS[cls].idle, true);
        inst.time = 0.2; inst.blend = 1; inst.prevClip = null;
        sampleAndApply(inst, 0);
        var disc = new Q.Mesh(new Q.Circle(2.1, 36),
          new Q.Basic({ color: new Q.Color(nation.color), transparent: true, opacity: 0.4, depthWrite: false }));
        disc.rotation.x = -Math.PI / 2;
        disc.position.y = 0.05;
        scene.add(disc);
        renderer.render(scene, camera);
        snapshots[cls] = renderer.domElement.toDataURL("image/png");
        scene.remove(inst.wrap);
        scene.remove(disc);
        disposeInstance(inst);
      });
      renderer.dispose();
      applySnapshots();
    } catch (e) { /* card art stays procedural */ }
  }
  function applySnapshots() {
    Object.keys(snapshots).forEach(function (cls) {
      var label = ZH[cls] + "角色造型";
      var img = document.querySelector('img[alt="' + label + '"]');
      if (img) {
        if (img.src !== snapshots[cls]) img.src = snapshots[cls];
        return;
      }
      var svg = document.querySelector('svg[aria-label="' + label + '"]');
      if (svg) {
        var replacement = document.createElement("img");
        replacement.src = snapshots[cls];
        replacement.alt = label;
        replacement.dataset.fwQuaternius = cls;
        replacement.className = svg.getAttribute("class") || "";
        replacement.style.width = "80px";
        replacement.style.height = "96px";
        replacement.style.objectFit = "contain";
        svg.replaceWith(replacement);
      }
    });
  }
  var mo = new MutationObserver(function () {
    applySnapshots();
    injectCredit();
  });
  mo.observe(document.body, { childList: true, subtree: true });

  /* ---------- CC0 credit in the 玩法 dialog ---------- */
  function injectCredit() {
    var dialog = document.querySelector('[aria-label="玩法教學"] ol');
    if (!dialog || dialog.querySelector("[data-fw-q-credit]")) return;
    var li = document.createElement("li");
    li.className = "retro-inset p-3";
    li.dataset.fwQCredit = "1";
    li.innerHTML = "<b class=\"text-amber-300\">角色模型鳴謝 · Credits</b><br>" +
      "六職業角色模型來自 Quaternius「RPG Character Pack」（Warrior／Ranger／Wizard／Monk／Rogue／Cleric），" +
      "以 CC0 1.0 公共領域授權釋出（唔使署名，呢度保留證明）；授權全文隨遊戲存放於 assets/LICENSE.txt。" +
      "地圖已放大至面積約十倍（11384×7589），道路行走有加速，箭塔／前線據點可作前線重生點。";
    dialog.appendChild(li);
  }
})();
