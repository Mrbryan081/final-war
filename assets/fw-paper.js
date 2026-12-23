/* FINAL WAR — 紙上荒野 Paperwild 手繪紙感 3D 層（只改視覺）
   做法：唔改 bundle 入面任何系統／數值／碰撞；喺外面接駁
   window.__fwBattle.view 同 __fwPlus3D.makeUnit，將地形貼圖、河水、
   天空、霧、燈光、材質、頂點色、粒子逐樣換成水彩紙感：
   - 地形 canvas：色階海報化＋紙紋顆粒＋等高線墨線＋手繪道路／河岸
   - 河水 canvas：靛藍水彩暈染＋白色波紋筆觸
   - 材質：粗糙度拉滿（去膠感／PBR）、金屬降反光、Fresnel 墨邊
   - 頂點色：降飽和＋向宣紙色提亮＋色階分段（toon 紙感上色）
   - 粒子：墨水飛濺貼圖＋正常混合（去霓虹 additive）
   - 雲：壓扁剪紙雲層＋奶油紙色
   全部程序生成 canvas，共用材質／幾何唔加新 draw call（除紙紋 overlay）。 */
(function () {
  "use strict";

  var PAPER = [0.965, 0.937, 0.855];
  var seenGeo = new WeakSet();
  var seenMat = new WeakSet();
  var stats = { views: 0, geos: 0, mats: 0, groundMs: 0, errors: 0 };
  window.__fwPaper = { stats: stats };

  /* 分幀工作佇列：入戰唔阻塞，水彩分片暈入 */
  var workQueue = [];
  var pumping = false;
  function enqueue(fn) { workQueue.push(fn); pump(); }
  function pump() {
    if (pumping) return;
    pumping = true;
    var step = function () {
      var t0 = performance.now();
      while (workQueue.length && performance.now() - t0 < 10) {
        try { workQueue.shift()(); } catch (e) { stats.errors++; }
      }
      stats.queued = workQueue.length;
      if (workQueue.length) requestAnimationFrame(step);
      else pumping = false;
    };
    requestAnimationFrame(step);
  }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* 水彩化一組 RGB：降飽和、向宣紙提亮、暖調、色階分段 */
  function paperRGB(r, g, b, desat, lift, steps) {
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx < 0.1) return [r, g, b]; /* 墨黑（眼／描邊）唔郁 */
    if (mn > 0.93) return [0.985, 0.962, 0.9]; /* 高光變奶油紙白 */
    var lum = 0.299 * r + 0.587 * g + 0.114 * b;
    r = lum + (r - lum) * desat;
    g = lum + (g - lum) * desat;
    b = lum + (b - lum) * desat;
    r += (PAPER[0] - r) * lift;
    g += (PAPER[1] - g) * lift;
    b += (PAPER[2] - b) * lift;
    r *= 1.02; b *= 0.955;
    if (steps) {
      r = Math.round(r * steps) / steps;
      g = Math.round(g * steps) / steps;
      b = Math.round(b * steps) / steps;
    }
    return [clamp(r, 0, 1.1), clamp(g, 0, 1.1), clamp(b, 0, 1.1)];
  }

  function transformGeometry(geo) {
    if (!geo || seenGeo.has(geo)) return;
    seenGeo.add(geo);
    try {
      var attr = geo.getAttribute && geo.getAttribute("color");
      if (!attr || attr.itemSize < 3) return;
      var arr = attr.array;
      for (var i = 0; i < arr.length; i += attr.itemSize) {
        var c = paperRGB(arr[i], arr[i + 1], arr[i + 2], 0.82, 0.05, 36);
        arr[i] = c[0]; arr[i + 1] = c[1]; arr[i + 2] = c[2];
      }
      attr.needsUpdate = true;
      stats.geos++;
    } catch (e) { stats.errors++; }
  }

  /* 墨水飛濺粒子貼圖（程序生成，共用一張） */
  var splatCanvas = null;
  function makeSplatCanvas() {
    if (splatCanvas) return splatCanvas;
    var c = document.createElement("canvas");
    c.width = c.height = 64;
    var x = c.getContext("2d");
    var seed = 20261223;
    var rnd = function () { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
    /* 不規則水彩團塊：多層半透明圓疊出暈染邊 */
    for (var i = 0; i < 26; i++) {
      var a = rnd() * Math.PI * 2, d = rnd() * 13;
      var px = 32 + Math.cos(a) * d, py = 32 + Math.sin(a) * d;
      var rad = 7 + rnd() * 13 * (1 - d / 22);
      var gr = x.createRadialGradient(px, py, 0, px, py, rad);
      gr.addColorStop(0, "rgba(255,255,255,0.5)");
      gr.addColorStop(0.72, "rgba(255,255,255,0.32)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      x.fillStyle = gr;
      x.beginPath(); x.arc(px, py, rad, 0, Math.PI * 2); x.fill();
    }
    /* 飛濺小點 */
    for (var j = 0; j < 14; j++) {
      var a2 = rnd() * Math.PI * 2, d2 = 15 + rnd() * 15;
      x.fillStyle = "rgba(255,255,255," + (0.35 + rnd() * 0.45) + ")";
      x.beginPath();
      x.arc(32 + Math.cos(a2) * d2, 32 + Math.sin(a2) * d2, 0.8 + rnd() * 2.1, 0, Math.PI * 2);
      x.fill();
    }
    splatCanvas = c;
    return c;
  }

  function inkRim(mat, strength) {
    mat.onBeforeCompile = function (shader) {
      shader.uniforms.uFwInk = { value: strength };
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uFwInk;")
        .replace("#include <emissivemap_fragment>",
          "#include <emissivemap_fragment>\n" +
          "float fwFres = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.6);\n" +
          "diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.11, 0.07), fwFres * uFwInk);");
    };
    mat.customProgramCacheKey = function () { return "fw-paper-ink-" + strength; };
    mat.needsUpdate = true;
  }

  function transformMaterial(mat) {
    if (!mat || seenMat.has(mat)) return;
    seenMat.add(mat);
    try {
      if (mat.isMeshStandardMaterial) {
        if (mat.metalness > 0.5) { mat.metalness = 0.22; mat.roughness = Math.max(mat.roughness, 0.52); }
        else { mat.metalness = 0; mat.roughness = Math.max(mat.roughness, 0.88); }
        if (mat.emissiveIntensity != null) mat.emissiveIntensity *= 0.6;
        if (mat.emissive && (mat.emissive.r || mat.emissive.g || mat.emissive.b)) {
          var e = paperRGB(mat.emissive.r, mat.emissive.g, mat.emissive.b, 0.8, 0.03, 0);
          mat.emissive.setRGB(e[0], e[1], e[2]);
        }
        if (!mat.vertexColors && mat.color) watercolorize(mat.color, 0.85, 0.05);
        inkRim(mat, 0.34);
      } else if (mat.isMeshBasicMaterial || mat.isSpriteMaterial) {
        if (mat.side === 1 && mat.color && Math.max(mat.color.r, mat.color.g, mat.color.b) < 0.45) {
          mat.color.setRGB(0.14, 0.1, 0.065); /* 角色描邊殼 -> 墨色 */
        } else if (!mat.vertexColors && mat.color) {
          watercolorize(mat.color, 0.85, 0.05);
        }
      } else if (mat.isPointsMaterial) {
        if (mat.map && mat.map.clone) {
          var tex = mat.map.clone();
          tex.image = makeSplatCanvas();
          tex.needsUpdate = true;
          mat.map = tex;
        }
        mat.blending = 1; /* NormalBlending：水彩飛濺，唔用 additive 霓虹 */
        mat.opacity = Math.min(mat.opacity == null ? 0.94 : mat.opacity, 0.94);
        if (mat.size) mat.size *= 1.18;
        if (mat.color) mat.color.setRGB(1, 0.965, 0.905);
        mat.needsUpdate = true;
      }
      stats.mats++;
    } catch (err) { stats.errors++; }
  }

  function watercolorize(color, desat, lift) {
    if (!color) return;
    if (color.r > 0.99 && color.g > 0.99 && color.b > 0.99) return;
    var c = paperRGB(color.r, color.g, color.b, desat, lift, 0);
    color.setRGB(c[0], c[1], c[2]);
  }

  function isTerrainMesh(mesh) {
    var m = mesh.material, g = mesh.geometry;
    return !!(m && m.map && m.vertexColors && g && g.parameters &&
      (g.parameters.width > 120 || g.parameters.height > 120));
  }

  function restyleNode(node) {
    if (!isTerrainMesh(node)) transformGeometry(node.geometry);
    var mats = Array.isArray(node.material) ? node.material : [node.material];
    for (var i = 0; i < mats.length; i++) transformMaterial(mats[i]);
  }
  function restyleObject(root, immediate) {
    if (!root || !root.traverse) return;
    var nodes = [];
    root.traverse(function (node) {
      if (node.isMesh || node.isPoints || node.isSprite) nodes.push(node);
    });
    if (immediate || nodes.length < 40) {
      nodes.forEach(restyleNode);
    } else {
      /* 分批入佇列，每批 24 個節點 */
      for (var i = 0; i < nodes.length; i += 24) {
        (function (batch) { enqueue(function () { batch.forEach(restyleNode); }); })(nodes.slice(i, i + 24));
      }
    }
  }

  /* ---------- 地形貼圖：水彩平塗＋紙紋＋等高線＋手繪路／河岸 ---------- */
  function restyleGround(view) {
    var world = view.world;
    if (!world || !world.map) return;
    var terrain = null;
    view.scene.traverse(function (node) {
      if (!terrain && node.isMesh && isTerrainMesh(node)) terrain = node;
    });
    if (!terrain) return;
    var tex = terrain.material.map;
    var canvas = tex && tex.image;
    if (!canvas || !canvas.getContext || canvas.__fwPaper) return;
    canvas.__fwPaper = true;
    var t0 = performance.now();
    var ctx = canvas.getContext("2d");
    var W = canvas.width, H = canvas.height;
    var sx = W / world.w, sy = H / world.h;

    /* 1) 色階海報化＋降飽和＋向宣紙提亮＋紙紋顆粒（分片，唔阻塞入戰） */
    var img;
    try { img = ctx.getImageData(0, 0, W, H); } catch (e) { stats.errors++; return; }
    var d = img.data;
      var bw = Math.ceil(W / 8) + 1, bh = Math.ceil(H / 8) + 1;
      var blotches = new Float32Array(bw * bh);
      for (var by = 0; by < bh; by++) for (var bx = 0; bx < bw; bx++) {
        blotches[by * bw + bx] = 0.97 + 0.05 *
          Math.sin(bx * 8 * 0.011 + by * 8 * 0.017) * Math.sin(bx * 8 * 0.004 - by * 8 * 0.009);
      }
    var processRows = function (y0, y1) {
      for (var y = y0; y < y1; y++) {
        var brow = (y >> 3) * bw;
        for (var x = 0; x < W; x++) {
          var i = (y * W + x) * 4;
          var r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
          var lum = 0.299 * r + 0.587 * g + 0.114 * b;
          r = lum + (r - lum) * 0.86;
          g = lum + (g - lum) * 0.86;
          b = lum + (b - lum) * 0.86;
          /* 水彩暈染：低頻斑駁 */
          var blotch = blotches[brow + (x >> 3)];
          r = (r + (PAPER[0] - r) * 0.055) * blotch * 1.02;
          g = (g + (PAPER[1] - g) * 0.055) * blotch;
          b = (b + (PAPER[2] - b) * 0.055) * blotch * 0.955;
          /* 色階分段（平塗感） */
          var steps = 30;
          r = Math.round(r * steps) / steps;
          g = Math.round(g * steps) / steps;
          b = Math.round(b * steps) / steps;
          /* 紙紋顆粒 */
          var grain = ((((x * 374761393 + y * 668265263) >> 13) & 255) / 255 - 0.5) * 0.034;
          d[i] = clamp((r + grain) * 255, 0, 255);
          d[i + 1] = clamp((g + grain) * 255, 0, 255);
          d[i + 2] = clamp((b + grain) * 255, 0, 255);
        }
      }
    };
    var rowsPerChunk = Math.ceil(H / 8);
    for (var cy = 0; cy < H; cy += rowsPerChunk) {
      (function (y0, y1) { enqueue(function () { processRows(y0, y1); }); })(cy, Math.min(H, cy + rowsPerChunk));
    }
    enqueue(function () {
    try { ctx.putImageData(img, 0, 0); } catch (e) { stats.errors++; }

    var map = world.map;
    var riverL = world.w / 2 - map.riverHalf, riverR = world.w / 2 + map.riverHalf;

    /* 2) 等高線墨線（山體勾邊，唔改高度） */
    try {
      ctx.strokeStyle = "rgba(74,56,38,0.15)";
      ctx.lineWidth = Math.max(1, 1.15 * sx);
      ctx.beginPath();
      var step = 30;
      for (var gy = step; gy < world.h - step; gy += step) {
        for (var gx = step; gx < world.w - step; gx += step) {
          if (gx > riverL - 20 && gx < riverR + 20) continue;
          var h0 = view.terrainH(gx, gy);
          if (h0 < 2.4) continue;
          var band = Math.floor(h0 / 2.4);
          if (Math.floor(view.terrainH(gx + step, gy) / 2.4) !== band) {
            ctx.moveTo((gx + step / 2) * sx, (gy - step / 2) * sy);
            ctx.lineTo((gx + step / 2) * sx, (gy + step / 2) * sy);
          }
          if (Math.floor(view.terrainH(gx, gy + step) / 2.4) !== band) {
            ctx.moveTo((gx - step / 2) * sx, (gy + step / 2) * sy);
            ctx.lineTo((gx + step / 2) * sx, (gy + step / 2) * sy);
          }
        }
      }
      ctx.stroke();
    } catch (e) { stats.errors++; }

    /* 3) 手繪地圖道路：墨線路邊＋虛線中線（避開河道） */
    try {
      var lanes = world.lanesY || [];
      for (var li = 0; li < lanes.length; li++) {
        var ly = lanes[li];
        var segs = [[70, riverL - 26], [riverR + 26, world.w - 70]];
        for (var si = 0; si < segs.length; si++) {
          var x0 = segs[si][0], x1 = segs[si][1];
          if (x1 - x0 < 60) continue;
          [-60, 60].forEach(function (off) {
            ctx.strokeStyle = "rgba(74,56,38,0.2)";
            ctx.lineWidth = Math.max(1, 2.4 * sx);
            ctx.setLineDash([]);
            ctx.beginPath();
            for (var px = x0; px <= x1; px += 46) {
              var wob = Math.sin(px * 0.012 + off) * 3;
              if (px === x0) ctx.moveTo(px * sx, (ly + off + wob) * sy);
              else ctx.lineTo(px * sx, (ly + off + wob) * sy);
            }
            ctx.stroke();
          });
          ctx.strokeStyle = "rgba(122,84,32,0.3)";
          ctx.lineWidth = Math.max(1, 2.6 * sx);
          ctx.setLineDash([16 * sx, 12 * sx]);
          ctx.beginPath();
          ctx.moveTo(x0 * sx, ly * sy);
          ctx.lineTo(x1 * sx, ly * sy);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    } catch (e) { stats.errors++; }

    /* 4) 墨線河岸 */
    try {
      [riverL, riverR].forEach(function (bx) {
        ctx.strokeStyle = "rgba(53,74,90,0.3)";
        ctx.lineWidth = Math.max(1, 2.1 * sx);
        ctx.beginPath();
        for (var py = 30; py <= world.h - 30; py += 42) {
          var wob2 = Math.sin(py * 0.014 + bx) * 4;
          if (py === 30) ctx.moveTo((bx + wob2) * sx, py * sy);
          else ctx.lineTo((bx + wob2) * sx, py * sy);
        }
        ctx.stroke();
      });
    } catch (e) { stats.errors++; }

    tex.needsUpdate = true;
    stats.groundMs = Math.round(performance.now() - t0);
    stats.groundDone = true;
    });
  }

  /* ---------- 河水：靛藍水彩＋白波紋筆觸 ---------- */
  function restyleWater(view) {
    try {
      var tex = view.waterTex;
      var canvas = tex && tex.image;
      if (canvas && canvas.getContext && !canvas.__fwPaper) {
        canvas.__fwPaper = true;
        var ctx = canvas.getContext("2d");
        var W = canvas.width, H = canvas.height;
        var seed = 987123;
        var rnd = function () { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
        ctx.fillStyle = "#5f97bd";
        ctx.fillRect(0, 0, W, H);
        var washes = ["rgba(53,100,140,0.35)", "rgba(136,180,216,0.4)", "rgba(79,134,180,0.35)", "rgba(169,200,220,0.32)"];
        for (var i = 0; i < 34; i++) {
          ctx.fillStyle = washes[i % washes.length];
          ctx.beginPath();
          ctx.ellipse(rnd() * W, rnd() * H, 12 + rnd() * 34, 4 + rnd() * 10, rnd() * 0.5 - 0.25, 0, Math.PI * 2);
          ctx.fill();
        }
        /* 白色波紋筆觸 */
        for (var w = 0; w < 12; w++) {
          ctx.strokeStyle = "rgba(251,246,233," + (0.24 + rnd() * 0.3) + ")";
          ctx.lineWidth = 1.6 + rnd() * 2.2;
          ctx.lineCap = "round";
          ctx.beginPath();
          var yy = 6 + w * (H / 12) + rnd() * 5;
          ctx.moveTo(-4, yy);
          for (var q = 0; q <= 4; q++) {
            ctx.quadraticCurveTo(q * (W / 4) + W / 8, yy + Math.sin(q * 2.1 + w) * 5, (q + 1) * (W / 4) + 4, yy + Math.cos(q * 1.7 + w) * 3);
          }
          ctx.stroke();
        }
        /* 墨點 */
        for (var s = 0; s < 70; s++) {
          ctx.fillStyle = "rgba(38,74,104," + (0.15 + rnd() * 0.3) + ")";
          ctx.beginPath();
          ctx.arc(rnd() * W, rnd() * H, 0.6 + rnd() * 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
        tex.needsUpdate = true;
      }
      view.scene.traverse(function (node) {
        if (node.isMesh && node.material && node.material.map === view.waterTex) {
          node.material.opacity = 0.9;
          if (node.material.emissive) {
            node.material.emissive.setRGB(0.1, 0.2, 0.27);
            node.material.emissiveIntensity = 0.35;
          }
        }
      });
      if (view.fwFlowMesh && view.fwFlowMesh.material) {
        view.fwFlowMesh.material.opacity = 0.26;
        if (view.fwFlowMesh.material.color) view.fwFlowMesh.material.color.setRGB(0.99, 0.965, 0.89);
      }
      if (view.fwFoamStrips) view.fwFoamStrips.forEach(function (m) {
        if (m.material) { m.material.opacity = 0.38; if (m.material.color) m.material.color.setRGB(0.99, 0.965, 0.89); }
      });
      if (view.fwFoamMat) {
        view.fwFoamMat.opacity = 0.34;
        if (view.fwFoamMat.color) view.fwFoamMat.color.setRGB(1, 0.975, 0.91);
      }
    } catch (e) { stats.errors++; }
  }

  var MAP_PAPER = {
    valley:    { fog: "#e9e0c2", zenith: "#7fa8c8", outer: "#7d9c63" },
    highlands: { fog: "#e6e2cc", zenith: "#84a9c4", outer: "#7c945f" },
    canyon:    { fog: "#f0dcbc", zenith: "#8fb0c4", outer: "#b98a5c" },
    snowfield: { fog: "#eef0e4", zenith: "#a8c4d8", outer: "#c3d2d4" }
  };

  function hexRGB(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function applyView(view) {
    stats.views++;
    try {
      var mapId = view.world && view.world.map && view.world.map.id;
      var mp = MAP_PAPER[mapId] || MAP_PAPER.valley;

      if (view.renderer) view.renderer.toneMappingExposure = 1.04;
      if (view.scene && view.scene.fog) {
        var f = hexRGB(mp.fog);
        view.scene.fog.color.setRGB(f[0], f[1], f[2]);
        view.scene.fog.near = Math.max(view.scene.fog.near, 95);
        view.scene.fog.far = Math.max(view.scene.fog.far, 430);
      }
      if (view.sky && view.sky.material && view.sky.material.uniforms) {
        var u = view.sky.material.uniforms;
        var z = hexRGB(mp.zenith), hz = hexRGB("#f6ecd2"), gd = hexRGB(mp.outer);
        if (u.uZenith) u.uZenith.value.setRGB(z[0], z[1], z[2]);
        if (u.uHorizon) u.uHorizon.value.setRGB(hz[0], hz[1], hz[2]);
        if (u.uGround) u.uGround.value.setRGB(gd[0], gd[1], gd[2]);
      }
      /* 燈光：暖紙光 */
      view.scene.traverse(function (node) {
        if (node.isHemisphereLight) {
          node.color.setRGB(1, 0.955, 0.86);
          node.groundColor.setRGB(0.54, 0.47, 0.32);
          node.intensity = 1.02;
        } else if (node.isDirectionalLight) {
          if (node === view.sun) { node.color.setRGB(1, 0.915, 0.77); node.intensity = 2.25; }
          else { node.color.setRGB(0.81, 0.88, 0.92); node.intensity = 0.7; }
        }
        /* 外圍紙地 */
        if (node.isMesh && node.geometry && node.geometry.type === "CircleGeometry" &&
            node.geometry.parameters && node.geometry.parameters.radius > 400 && node.material.color) {
          var o = hexRGB(mp.outer);
          node.material.color.setRGB(o[0], o[1], o[2]);
        }
      });

      restyleGround(view);
      restyleWater(view);
      restyleObject(view.scene);

      /* 剪紙雲：壓扁＋奶油紙色＋淡墨邊 */
      if (view.clouds) view.clouds.forEach(function (cloud) {
        cloud.scale.y = 0.66;
        cloud.traverse(function (node) {
          if (node.isMesh && node.material) {
            if (!node.material.__fwPaperCloud) {
              node.material = node.material.clone();
              node.material.__fwPaperCloud = true;
              seenMat.add(node.material);
            }
            node.material.opacity = 0.92;
            if (node.material.emissive) {
              node.material.emissive.setRGB(0.91, 0.86, 0.75);
              node.material.emissiveIntensity = 0.14;
            }
            node.material.roughness = 1;
            node.material.metalness = 0;
          }
        });
      });

      addGrainOverlay(view);
    } catch (e) { stats.errors++; }
  }

  var GRAIN_URI = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0.24 0 0 0 0 0.18 0 0 0 0 0.1 0 0 0 0.6 0'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23n)'/%3E%3C/svg%3E\")";
  function addGrainOverlay(view) {
    try {
      var canvas = view.renderer && view.renderer.domElement;
      var parent = canvas && canvas.parentElement;
      if (!parent || parent.querySelector(".fw-paper-grain")) return;
      var div = document.createElement("div");
      div.className = "fw-paper-grain";
      div.setAttribute("aria-hidden", "true");
      div.style.cssText = "position:absolute;inset:0;z-index:12;pointer-events:none;" +
        "background-image:" + GRAIN_URI + ";background-size:180px 180px;" +
        "mix-blend-mode:multiply;opacity:.34";
      parent.appendChild(div);
    } catch (e) { stats.errors++; }
  }

  /* 預覽間角色同樣紙感上色 */
  function wrapPreview() {
    var T = window.__fwPlus3D;
    if (!T || T.__fwPaperWrapped) return;
    T.__fwPaperWrapped = true;
    var orig = T.makeUnit;
    T.makeUnit = function (cls, color, dark) {
      var view = orig(cls, color, dark);
      try { if (view && view.group) restyleObject(view.group, true); } catch (e) { stats.errors++; }
      return view;
    };
  }

  var currentView = null;
  var lastTraverse = 0;
  function tick() {
    wrapPreview();
    var battle = window.__fwBattle;
    var view = battle && battle.view;
    if (view && view !== currentView) {
      currentView = view;
      applyView(view);
      lastTraverse = performance.now();
    } else if (view && view === currentView) {
      var now = performance.now();
      var canvas = view.renderer && view.renderer.domElement;
      if (canvas && canvas.isConnected && now - lastTraverse > 800) {
        lastTraverse = now;
        try { restyleObject(view.scene); } catch (e) { stats.errors++; }
      }
    }
  }
  setInterval(tick, 350);
  tick();
})();
