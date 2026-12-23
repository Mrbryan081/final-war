/* FINAL WAR plus features: preview room, teammate ult lamps, base-attack
   arrows, recall button, host rules, left/right layout mirror + button size,
   post-match curve, directional audio. Reads the real battle state exposed
   by the game (window.__fwBattle); never invents numbers. */
(function () {
  "use strict";
  var LS_KEY = "final-war-plus-v1";
  var CLS = {
    warrior: { name: "戰士", icon: "⚔", ult: "不屈壁壘", gear: "分層板甲＋裙甲、疊層護肩鉚釘、盾面紋章金邊、長劍刃口高光同握柄纏繩" },
    scout: { name: "遊俠", icon: "🏹", ult: "獵手專注", gear: "皮甲縫線、箭袋同藥水瓶、長弓握柄纏繩、金屬弓梢同箭羽條紋" },
    sorcerer: { name: "魔導師", icon: "🔮", ult: "奧術裂隙", gear: "長袍花邊、魔法書、法杖寶石爪托同杖身金屬環" },
    fencer: { name: "拳鬥士", icon: "👊", ult: "影襲連打", gear: "金屬拳套指節飾、輕甲綁帶同披風擺動分束" }
  };
  var RULE_DEFS = [
    { key: "length", title: "⏱ 比賽長度", opts: [["short", "短場", "6 分鐘"], ["standard", "標準", "10 分鐘（現行）"], ["long", "長場", "15 分鐘"]] },
    { key: "crystal", title: "💎 水晶產量", opts: [["low", "低", "0.6× 獲得"], ["standard", "標準", "1×（現行）"], ["high", "高", "1.6× 獲得"]] },
    { key: "npc", title: "🤖 NPC 強度", opts: [["weak", "弱", "血／攻 0.75×"], ["standard", "標準", "1×（現行）"], ["strong", "強", "血／攻 1.3×"]] },
    { key: "raid", title: "🐉 Raid 難度", opts: [["easy", "簡單", "Boss 血0.7× 攻0.8×"], ["standard", "標準", "1×（現行）"], ["hard", "困難", "Boss 血1.45× 攻1.3×"]] }
  ];
  function defaultSettings() {
    return { hand: "right", btnScale: 1, dirSound: true, rules: { length: "standard", crystal: "standard", npc: "standard", raid: "standard" } };
  }
  function loadSettings() {
    var d = defaultSettings();
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && typeof p === "object") {
          if (p.hand === "left" || p.hand === "right") d.hand = p.hand;
          if ([0.85, 1, 1.18].indexOf(p.btnScale) >= 0) d.btnScale = p.btnScale;
          if (typeof p.dirSound === "boolean") d.dirSound = p.dirSound;
          if (p.rules) for (var i = 0; i < RULE_DEFS.length; i++) {
            var k = RULE_DEFS[i].key;
            if (RULE_DEFS[i].opts.some(function (o) { return o[0] === p.rules[k]; })) d.rules[k] = p.rules[k];
          }
        }
      }
    } catch (e) { /* private mode: defaults */ }
    return d;
  }
  var settings = loadSettings();
  function saveSettings() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
    window.__fwRules = Object.assign({}, settings.rules);
  }
  window.__fwRules = Object.assign({}, settings.rules);

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function rulesSummary(r) {
    if (!r) return "未同步";
    return RULE_DEFS.map(function (d) {
      var o = d.opts.filter(function (x) { return x[0] === r[d.key]; })[0] || d.opts[1];
      return d.title.replace(/^\S+\s/, "") + "：" + o[1];
    }).join(" · ");
  }
  function roomInfo() { return window.__fwRoomInfo || { phase: "idle", role: null, rules: null }; }
  function isGuestInRoom() { var r = roomInfo(); return r.phase !== "idle" && r.role === "guest"; }

  /* ---------- directional audio ---------- */
  var audioCtx = null;
  function ensureAudio() {
    try {
      if (!audioCtx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        audioCtx = new AC();
      }
      if (audioCtx.state === "suspended") audioCtx.resume();
      return audioCtx;
    } catch (e) { return null; }
  }
  window.addEventListener("pointerdown", ensureAudio, { passive: true });
  window.addEventListener("keydown", ensureAudio);
  /* Screen-space direction: rotation 0 = right, -90deg = ahead (top). */
  function dirInfo(x, y) {
    var b = window.__fwBattle;
    if (!b || !b.state) return { pan: 0, vol: 0.5, distM: 0, rotDeg: -90 };
    var me = b.state.units.filter(function (u) { return u.isPlayer; })[0] || b.state.units[0];
    if (!me) return { pan: 0, vol: 0.5, distM: 0, rotDeg: -90 };
    var yaw = b.view && typeof b.view.yaw === "number" ? b.view.yaw : -Math.PI / 2;
    var rot = Math.atan2(y - me.y, x - me.x) + yaw;
    var dist = Math.hypot(x - me.x, y - me.y);
    return {
      pan: Math.max(-1, Math.min(1, Math.cos(rot))),
      vol: Math.max(0.12, Math.min(1, 900 / (900 + dist))),
      distM: Math.round(dist / 10),
      rotDeg: rot * 180 / Math.PI
    };
  }
  function playTone(freqA, freqB, dur, type, pan, vol, delay) {
    var ctx = ensureAudio();
    if (!ctx) return false;
    try {
      var t0 = ctx.currentTime + (delay || 0);
      var osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(freqA, t0);
      if (freqB && freqB !== freqA) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqB), t0 + dur);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, vol), t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      var node = gain;
      if (ctx.createStereoPanner) {
        var p = ctx.createStereoPanner();
        p.pan.value = Math.max(-1, Math.min(1, pan));
        gain.connect(p); node = p;
      }
      osc.connect(gain); node.connect(ctx.destination);
      osc.start(t0); osc.stop(t0 + dur + 0.05);
      return true;
    } catch (e) { return false; }
  }
  function playDirEvent(kind, x, y) {
    if (!settings.dirSound) return;
    var d = dirInfo(x, y);
    if (kind === "ult") playTone(740, 1320, 0.32, "triangle", d.pan, 0.16 * d.vol);
    else if (kind === "tower") { playTone(190, 70, 0.55, "square", d.pan, 0.14 * d.vol); playTone(95, 50, 0.7, "sine", d.pan, 0.18 * d.vol, 0.03); }
    else if (kind === "base") { playTone(523, 523, 0.16, "square", d.pan, 0.12 * d.vol); playTone(523, 523, 0.16, "square", d.pan, 0.12 * d.vol, 0.22); }
  }

  /* ---------- modal panels ---------- */
  var root = el("div"); root.id = "fw-plus-root";
  document.body.appendChild(root);
  var modal = null, previewCleanup = null;
  function closeModal() {
    if (previewCleanup) { previewCleanup(); previewCleanup = null; }
    if (modal) { modal.remove(); modal = null; }
  }
  function openModal(title) {
    closeModal();
    modal = el("div", "fwp-modal");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-label", title);
    var panel = el("div", "fwp-panel");
    var head = el("div", "fwp-head");
    head.appendChild(el("div", "fwp-title", title));
    var close = el("button", "fwp-close", "✕");
    close.type = "button"; close.setAttribute("aria-label", "關閉");
    close.addEventListener("click", closeModal);
    head.appendChild(close);
    panel.appendChild(head);
    modal.appendChild(panel);
    modal.addEventListener("pointerdown", function (e) { if (e.target === modal) closeModal(); });
    root.appendChild(modal);
    return panel;
  }
  function segGroup(panel, title, opts, current, onPick, disabled) {
    var g = el("div", "fwp-group");
    g.appendChild(el("h3", null, title));
    var seg = el("div", "fwp-seg");
    opts.forEach(function (o) {
      var b = el("button", o[0] === current ? "fwp-on" : "");
      b.type = "button"; b.disabled = !!disabled;
      b.appendChild(document.createTextNode(o[1]));
      if (o[2]) b.appendChild(el("small", null, o[2]));
      b.setAttribute("aria-pressed", o[0] === current ? "true" : "false");
      b.addEventListener("click", function () { onPick(o[0]); });
      seg.appendChild(b);
    });
    g.appendChild(seg);
    panel.appendChild(g);
    return g;
  }

  function openRules() {
    var panel = openModal("🎛 房主自訂規則");
    var guest = isGuestInRoom();
    var shown = guest ? roomInfo().rules : settings.rules;
    panel.appendChild(el("p", "fwp-sub", guest
      ? (shown
        ? "你係入房玩家：以下係房主經房間廣播傳過嚟嘅今場規則，開局會跟呢套生效，你唔可以改。"
        : "你係入房玩家：暫時未收到房主規則同步。")
      : "單人開局即刻跟呢套；開連線房做房主時，設定會經房間廣播俾入房玩家，開局時再隨開局設定傳俾客人套用。客人未收到同步時，佢畫面會顯示「未同步」，唔會假裝已同步；開局數值以房主呢套為準。戰鬥中改只影響下一場。預設全部標準＝現行平衡。"));
    if (guest && !shown) {
      panel.appendChild(el("p", "fwp-note", "⚠ 未同步：房主規則未傳到你呢邊（連線未通、房主未廣播，或者房主用緊舊版）。今場實際規則以房主設定為準，呢度顯示唔到，唔會假裝已同步。連線同步未經多機真人實測；如果等咗一陣都係未同步，叫房主確認佢頁面開住同網絡正常。"));
      return;
    }
    RULE_DEFS.forEach(function (d) {
      segGroup(panel, d.title, d.opts, shown[d.key], function (v) {
        settings.rules[d.key] = v; saveSettings(); openRules(); updateChip();
      }, guest);
    });
    panel.appendChild(el("p", "fwp-note", "今場規則：" + rulesSummary(shown) + "。水晶產量影響採集同擊殺水晶獎勵；NPC 強度影響雙方 NPC 血／攻（真人英雄不受影響）；Raid 難度影響 Boss 同魔物。" + (guest
      ? "如果開局前變返「未同步」，即係未收到房主最新規則，開局以房主設定為準。"
      : "客人畫面見到呢套先算同步到；佢顯示「未同步」就即係未收到。連線同步未經多機真人實測。")));
  }

  function openSettings() {
    var panel = openModal("⚙ 操作設定");
    segGroup(panel, "✋ 左右手佈局", [["right", "右手佈局", "搖桿左 · 技能右（現行）"], ["left", "左手佈局", "搖桿右 · 技能左（鏡像）"]], settings.hand, function (v) {
      settings.hand = v; saveSettings(); openSettings();
    });
    segGroup(panel, "🔘 掣大小", [[0.85, "細", "0.85×"], [1, "中", "1×（現行）"], [1.18, "大", "1.18×"]], settings.btnScale, function (v) {
      settings.btnScale = v; saveSettings(); openSettings();
    });
    var g = el("div", "fwp-group");
    g.appendChild(el("h3", null, "🔊 方向性音效提示"));
    var tog = el("button", "fwp-toggle" + (settings.dirSound ? " fwp-on" : ""));
    tog.type = "button";
    tog.appendChild(document.createTextNode("大招／塔倒／基地受襲按方向出左右聲道"));
    tog.appendChild(el("span", "fwp-pill", settings.dirSound ? "開" : "關"));
    tog.addEventListener("click", function () { settings.dirSound = !settings.dirSound; saveSettings(); openSettings(); });
    g.appendChild(tog);
    var test = el("button", "fwp-toggle");
    test.type = "button";
    test.appendChild(document.createTextNode("🎧 試聽：先左聲道，後右聲道"));
    test.addEventListener("click", function () {
      ensureAudio();
      playTone(880, 880, 0.25, "sine", -1, 0.16, 0);
      playTone(880, 880, 0.25, "sine", 1, 0.16, 0.45);
    });
    g.appendChild(test);
    panel.appendChild(g);
    panel.appendChild(el("p", "fwp-note", "佈局、掣大小同音效開關會記住，下次入嚟自動套用。方向音效音量跟事發距離，戴耳機最清楚；同大廳 🔊 音效開關分開計。"));
  }

  /* ---------- preview room ---------- */
  function savedChoice() {
    /* Page 1 preview follows the live nation/class selection, including a
       brand-new character that has not been saved yet. */
    var live = window.__fwChoice;
    if (live && CLS[live.classId]) return { cls: live.classId, nation: live.nationId || "flame" };
    try {
      var s = JSON.parse(localStorage.getItem("final-war-share-save-v1") || "null");
      if (s) return { cls: CLS[s.classId] ? s.classId : "warrior", nation: s.nationId || "flame" };
    } catch (e) { /* ignore */ }
    return { cls: "warrior", nation: "flame" };
  }
  function openPreview() {
    var panel = openModal("👁 裝備近距離預覽間");
    panel.appendChild(el("p", "fwp-sub", "用返戰場同一套精細 Q 版建模近鏡睇盔甲武器分件。拖動旋轉、雙指或滑桿拉近拉遠；關閉返大廳，唔影響選角同存檔。"));
    var choice = savedChoice();
    var curCls = choice.cls, curNation = choice.nation;
    var stage = el("div", "fwp-stage");
    stage.setAttribute("aria-label", "角色 3D 預覽，拖動旋轉，雙指縮放");
    stage.appendChild(el("span", "fwp-stage-hint", "拖動旋轉 · 雙指拉近"));
    panel.appendChild(stage);
    var gearNote = el("p", "fwp-note", "");
    var zoomRow = el("div", "fwp-zoomrow");
    var zOut = el("button", null, "－"); zOut.type = "button"; zOut.setAttribute("aria-label", "拉遠");
    var zIn = el("button", null, "＋"); zIn.type = "button"; zIn.setAttribute("aria-label", "拉近");
    var slider = document.createElement("input");
    slider.type = "range"; slider.min = "5"; slider.max = "22"; slider.step = "0.1"; slider.value = "12";
    slider.setAttribute("aria-label", "預覽距離");
    var spinBtn = el("button", null, "⟳"); spinBtn.type = "button"; spinBtn.setAttribute("aria-label", "自動旋轉開關");
    zoomRow.appendChild(zOut); zoomRow.appendChild(slider); zoomRow.appendChild(zIn); zoomRow.appendChild(spinBtn);
    panel.appendChild(zoomRow);

    var T = window.__fwPlus3D;
    var renderer = null, scene = null, camera = null, holder = null, raf = 0, disposed = false;
    var rotY = 4.3, dist = 17, autoSpin = true, dragging = false;
    function buildFigure() {
      if (!T || !scene) return;
      if (holder) { scene.remove(holder); holder = null; }
      var nation = T.nations.filter(function (n) { return n.id === curNation; })[0] || T.nations[0];
      var view = T.makeUnit(curCls, nation.color, nation.dark);
      ["disc", "ring", "bubble", "guardMesh", "slash", "baseRing"].forEach(function (k) { if (view[k]) view[k].visible = false; });
      holder = new T.Group();
      view.group.scale.setScalar(1.16);
      holder.add(view.group);
      holder.rotation.y = rotY;
      scene.add(holder);
      gearNote.textContent = CLS[curCls].icon + " " + CLS[curCls].name + "（" + nation.emblem + " " + nation.name + "配色）：" + CLS[curCls].gear + "。";
    }
    if (T) {
      try {
        renderer = new T.Renderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        stage.appendChild(renderer.domElement);
        scene = new T.Scene();
        camera = new T.Camera(40, 1, 0.1, 120);
        scene.add(new T.Hemi(0xcfe8ff, 0x8a6a42, 1.05));
        var sun = new T.Dir(0xfff2d8, 2.4); sun.position.set(6, 12, 8); scene.add(sun);
        var fill = new T.Dir(0xbfe0ff, 0.9); fill.position.set(-8, 5, -6); scene.add(fill);
        var ground = new T.Mesh(new T.Circle(4.6, 40), new T.Basic({ color: 0xfff6d8, transparent: true, opacity: 0.55 }));
        ground.rotation.x = -Math.PI / 2; ground.position.y = 0.02; scene.add(ground);
        buildFigure();
        var resize = function () {
          var w = stage.clientWidth || 320, h = stage.clientHeight || 320;
          renderer.setSize(w, h, false);
          camera.aspect = w / h; camera.updateProjectionMatrix();
        };
        resize();
        var last = performance.now();
        var loop = function (now) {
          if (disposed) return;
          raf = requestAnimationFrame(loop);
          var dt = Math.min(0.05, (now - last) / 1000); last = now;
          if (autoSpin && !dragging) rotY += dt * 0.4;
          if (holder) holder.rotation.y = rotY;
          camera.position.set(0, 4.6, dist);
          camera.lookAt(0, 3.35, 0);
          renderer.render(scene, camera);
        };
        raf = requestAnimationFrame(loop);
        window.addEventListener("resize", resize);
        previewCleanup = function () {
          disposed = true;
          cancelAnimationFrame(raf);
          window.removeEventListener("resize", resize);
          try { renderer.dispose(); } catch (e) { /* ignore */ }
          if (renderer.domElement.parentNode) renderer.domElement.remove();
        };
      } catch (e) {
        stage.appendChild(el("span", "fwp-stage-hint", "⚠ 呢部裝置開唔到 WebGL 預覽"));
      }
    }
    function setDist(v) {
      dist = Math.max(7, Math.min(24, v));
      slider.value = String(29 - dist);
    }
    slider.addEventListener("input", function () { setDist(29 - parseFloat(slider.value)); });
    zIn.addEventListener("click", function () { setDist(dist - 1.6); });
    zOut.addEventListener("click", function () { setDist(dist + 1.6); });
    spinBtn.addEventListener("click", function () { autoSpin = !autoSpin; spinBtn.style.opacity = autoSpin ? "1" : "0.45"; });
    var pointers = new Map(), pinchD = 0, lastX = 0;
    stage.addEventListener("pointerdown", function (e) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      lastX = e.clientX; dragging = true;
      try { stage.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    stage.addEventListener("pointermove", function (e) {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      var pts = Array.from(pointers.values());
      if (pts.length === 2) {
        var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (pinchD > 0) setDist(dist * pinchD / Math.max(24, d));
        pinchD = d;
      } else {
        rotY += (e.clientX - lastX) * 0.012;
        lastX = e.clientX;
      }
    });
    function endPointer(e) {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchD = 0;
      if (pointers.size === 0) dragging = false;
    }
    stage.addEventListener("pointerup", endPointer);
    stage.addEventListener("pointercancel", endPointer);
    stage.addEventListener("wheel", function (e) { e.preventDefault(); setDist(dist * Math.exp(e.deltaY * 0.0012)); }, { passive: false });

    segGroup(panel, "職業", Object.keys(CLS).map(function (k) { return [k, CLS[k].icon + " " + CLS[k].name]; }), curCls, function (v) {
      curCls = v; buildFigure();
      panel.querySelectorAll(".fwp-seg")[0].querySelectorAll("button").forEach(function (b, i) {
        b.classList.toggle("fwp-on", Object.keys(CLS)[i] === v);
      });
    });
    var g = el("div", "fwp-group");
    g.appendChild(el("h3", null, "國家配色"));
    var sw = el("div", "fwp-swatches");
    if (T) T.nations.forEach(function (n) {
      var b = el("button", n.id === curNation ? "fwp-on" : "");
      b.type = "button"; b.style.background = n.color;
      b.setAttribute("aria-label", n.name + "配色");
      b.title = n.name;
      b.addEventListener("click", function () {
        curNation = n.id; buildFigure();
        sw.querySelectorAll("button").forEach(function (x) { x.classList.toggle("fwp-on", x === b); });
      });
      sw.appendChild(b);
    });
    g.appendChild(sw);
    panel.appendChild(g);
    panel.appendChild(gearNote);
    buildFigure();
  }

  /* ---------- lobby rules chip ---------- */
  var chip = el("button", "fwp-chip");
  chip.type = "button";
  chip.style.display = "none";
  chip.addEventListener("click", openRules);
  root.appendChild(chip);
  function updateChip() {
    /* Host rules live in the page-2 online/room panel slot, never as a
       floating overlay on page 1 (nation/class/skills). */
    var slot = document.querySelector("[data-fw-rules-slot]");
    var info0 = roomInfo();
    var inLobby = !!document.querySelector(".fw-lobby-head") && !window.__fwBattle;
    if (!inLobby || info0.page !== 2 || !slot) {
      chip.style.display = "none";
      if (chip.parentNode !== root) root.appendChild(chip);
      return;
    }
    if (chip.parentNode !== slot) slot.appendChild(chip);
    chip.classList.add("fwp-chip-inline");
    var info = roomInfo();
    var guest = isGuestInRoom();
    var inRoom = info.phase !== "idle";
    var r = guest ? info.rules : settings.rules;
    var summary = r ? RULE_DEFS.map(function (d) {
      var o = d.opts.filter(function (x) { return x[0] === r[d.key]; })[0] || d.opts[1];
      return o[1];
    }).join(" · ") : null;
    var warn = false;
    if (guest && !r) {
      /* Guest has not received the host rules broadcast: say so plainly in
         the room screen instead of implying sync. */
      chip.textContent = "⚠ 房主自訂規則：未同步 — 未收到房主規則，開局以房主設定為準（撳入嚟睇）";
      warn = true;
    } else if (guest) {
      chip.textContent = "🎛 房主自訂規則（已同步）：" + summary;
    } else if (inRoom) {
      chip.textContent = "🎛 房主自訂規則（你係房主，廣播俾客人）：" + summary +
        (info.status && info.status !== "joined" ? " · ⚠ 連線未通，客人暫時收唔到" : "");
      warn = !!(info.status && info.status !== "joined");
    } else {
      chip.textContent = "🎛 房主自訂規則：" + summary + "（撳入嚟改）";
    }
    chip.classList.toggle("fwp-warn", warn);
    chip.style.display = "";
  }

  /* ---------- battle HUD ---------- */
  var hud = null, hudHost = null, lampsEl = null, lampGrid = null, lampList = null, arrowsEl = null, recallBar = null;
  var lampChips = new Map();
  function ensureHud() {
    var canvas = document.querySelector('canvas[aria-label^="3D"]');
    var host = canvas ? canvas.parentElement : null;
    if (!host) { hud = null; hudHost = null; lampChips.clear(); return null; }
    if (hud && hudHost === host && hud.isConnected) return hudHost;
    hud = el("div"); hud.id = "fw-plus-hud";
    lampsEl = el("div", "fwp-lamps");
    var label = el("button", "fwp-lamps-label", "隊友大招 ▾");
    label.type = "button";
    label.setAttribute("aria-label", "隊友大招就緒狀態，撳開睇名單");
    label.addEventListener("click", function () { toggleLampList(); });
    lampGrid = el("div", "fwp-lamp-grid");
    lampsEl.appendChild(label); lampsEl.appendChild(lampGrid);
    arrowsEl = el("div");
    recallBar = el("div", "fwp-recall-bar");
    recallBar.style.display = "none";
    hud.appendChild(lampsEl); hud.appendChild(arrowsEl); hud.appendChild(recallBar);
    host.appendChild(hud);
    hudHost = host;
    lampChips.clear();
    ensureRecallButton(host);
    return hudHost;
  }
  function toggleLampList() {
    if (lampList) { lampList.remove(); lampList = null; return; }
    if (!hud) return;
    lampList = el("div", "fwp-lamp-list");
    lampList.setAttribute("role", "dialog");
    lampList.setAttribute("aria-label", "隊友大招名單");
    var h = el("h3", null, "隊友大招就緒燈");
    var close = el("button", "fwp-close", "✕");
    close.type = "button"; close.style.float = "right"; close.style.width = "2rem"; close.style.height = "2rem";
    close.setAttribute("aria-label", "關閉名單");
    close.addEventListener("click", toggleLampList);
    h.appendChild(close);
    lampList.appendChild(h);
    lampList.appendChild(el("div", null, ""));
    hud.appendChild(lampList);
    updateLampList();
  }
  function teammates(state) {
    return state.units
      .filter(function (u) { return u.team === 0 && !u.isPlayer && !u.isBeast && !u.withdrawn; })
      .sort(function (a, b) { return (b.isHero ? 1 : 0) - (a.isHero ? 1 : 0) || a.id - b.id; });
  }
  function ultState(u) {
    if (u.dead) return { ready: false, text: "💀" + Math.max(0, Math.ceil(u.respawnT || 0)), label: "陣亡重生中" };
    var cd = u.skillCd && typeof u.skillCd[4] === "number" ? u.skillCd[4] : 0;
    if (cd <= 0) return { ready: true, text: "✓", label: "大招就緒" };
    return { ready: false, text: String(Math.ceil(cd)), label: "大招冷卻 " + Math.ceil(cd) + " 秒" };
  }
  function updateLamps(state, hostW, hostH) {
    var mates = teammates(state);
    var portrait = hostH > hostW;
    if (portrait) {
      lampsEl.style.left = "148px"; lampsEl.style.top = "116px";
      lampsEl.style.right = "auto"; lampsEl.style.bottom = "auto"; lampsEl.style.transform = "none";
      lampGrid.style.gridTemplateColumns = "repeat(5,30px)";
    } else if (hostW >= 700) {
      var buildBar = document.querySelector(".fez-build-bar");
      lampsEl.style.left = "50%"; lampsEl.style.top = "auto";
      lampsEl.style.right = "auto"; lampsEl.style.bottom = buildBar ? "132px" : "72px";
      lampsEl.style.transform = "translateX(-50%)";
      lampsEl.style.marginLeft = settings.hand === "left" ? "50px" : "0px";
      lampGrid.style.gridTemplateColumns = "repeat(" + Math.min(14, Math.max(1, mates.length)) + ",30px)";
    } else {
      lampsEl.style.left = "50%"; lampsEl.style.top = "84px";
      lampsEl.style.right = "auto"; lampsEl.style.bottom = "auto"; lampsEl.style.transform = "translateX(-50%)";
      lampGrid.style.gridTemplateColumns = "repeat(7,30px)";
    }
    var seen = new Set();
    mates.forEach(function (u) {
      seen.add(u.id);
      var chipEl = lampChips.get(u.id);
      if (!chipEl) {
        chipEl = el("div", "fwp-lamp");
        chipEl.appendChild(el("span", "fwp-dot"));
        chipEl.appendChild(el("span", null, CLS[u.cls] ? CLS[u.cls].icon : "•"));
        chipEl.appendChild(el("span", "fwp-sec", ""));
        lampChips.set(u.id, chipEl);
        lampGrid.appendChild(chipEl);
      }
      var st = ultState(u);
      chipEl.className = "fwp-lamp" + (st.ready ? " fwp-ready" : "") + (u.dead ? " fwp-dead" : "") + (u.isHero ? " fwp-hero" : "");
      chipEl.children[2].textContent = st.text;
      chipEl.title = u.name + "（" + (CLS[u.cls] ? CLS[u.cls].name : u.cls) + (u.isHero ? " · 真人" : " · NPC") + "）" + st.label;
      if (chipEl.parentNode !== lampGrid) lampGrid.appendChild(chipEl);
    });
    lampChips.forEach(function (chipEl, id) {
      if (!seen.has(id)) { chipEl.remove(); lampChips.delete(id); }
    });
    /* keep DOM order = sorted order */
    mates.forEach(function (u) { lampGrid.appendChild(lampChips.get(u.id)); });
    if (lampList) updateLampList();
  }
  function updateLampList() {
    var b = window.__fwBattle;
    if (!lampList || !b) return;
    var body = lampList.children[1];
    body.textContent = "";
    teammates(b.state).forEach(function (u) {
      var st = ultState(u);
      var row = el("div", "fwp-lamp-row" + (st.ready ? " fwp-ready" : ""));
      row.appendChild(el("span", "fwp-dot"));
      row.appendChild(el("span", null, (CLS[u.cls] ? CLS[u.cls].icon : "") + " " + u.name + (u.isHero ? "（真人）" : "（NPC）")));
      row.appendChild(el("span", "fwp-cd", st.ready ? CLS[u.cls].ult + " ✓ 就緒" : st.label));
      body.appendChild(row);
    });
  }
  function updateArrows(state, hostW, hostH) {
    var me = state.units.filter(function (u) { return u.isPlayer; })[0];
    arrowsEl.textContent = "";
    if (!me || me.dead || state.over) return;
    var targets = state.buildings
      .filter(function (bd) {
        return bd.team === 0 && bd.hp > 0 && typeof bd.fwLastHitAt === "number" && state.time - bd.fwLastHitAt < 4;
      })
      .sort(function (a, b2) {
        var pa = a.kind === "base" ? 0 : 1, pb = b2.kind === "base" ? 0 : 1;
        if (pa !== pb) return pa - pb;
        return Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b2.x - me.x, b2.y - me.y);
      })
      .slice(0, 3);
    var top = 118, bottom = hostW >= 700 && hostH <= hostW ? hostH - 160 : hostH - 86;
    var cy = (top + bottom) / 2, ry = Math.max(40, (bottom - top) / 2), rx = Math.max(60, hostW / 2 - 52), cx = hostW / 2;
    var placed = [];
    targets.forEach(function (bd) {
      var d = dirInfo(bd.x, bd.y);
      var rad = d.rotDeg * Math.PI / 180;
      var x = cx + Math.cos(rad) * rx;
      var y = cy + Math.sin(rad) * ry;
      if (y > hostH - 230) x = Math.max(132, Math.min(hostW - 132, x));
      x = Math.max(56, Math.min(hostW - 56, x));
      y = Math.max(top, Math.min(bottom, y));
      for (var pi = 0; pi < placed.length; pi++) {
        if (Math.abs(placed[pi].x - x) < 118 && Math.abs(placed[pi].y - y) < 36) y = Math.max(top, y - 38);
      }
      placed.push({ x: x, y: y });
      var a = el("div", "fwp-arrow");
      a.style.left = x + "px"; a.style.top = y + "px";
      var dir = el("span", "fwp-arrow-dir", "➤");
      dir.style.transform = "rotate(" + d.rotDeg + "deg)";
      a.appendChild(dir);
      a.appendChild(el("span", null, (bd.kind === "base" ? "🏰 " : bd.kind === "tower" ? "🗼 " : "🏯 ") + d.distM + "m"));
      a.setAttribute("role", "alert");
      a.setAttribute("aria-label", (bd.kind === "base" ? "我方基地受襲" : bd.kind === "tower" ? "我方箭塔受襲" : "我方據點受襲") + "，距離 " + d.distM + " 米");
      arrowsEl.appendChild(a);
    });
  }
  var recallBtn = null;
  function ensureRecallButton(host) {
    var cluster = host.querySelector(".fw2-cluster");
    if (!cluster) return;
    if (recallBtn && recallBtn.isConnected && recallBtn.parentElement === cluster) return;
    recallBtn = el("button", "fez-skill fwp-recall-btn");
    recallBtn.type = "button";
    recallBtn.style.background = "radial-gradient(90% 90% at 38% 30%, #d8f6ff, #2f9fd8 52%, #0b3d66)";
    recallBtn.setAttribute("aria-label", "回城傳送：企定引導 4 秒返基地，移動、攻擊或被打中會取消（快捷鍵 B）");
    var gloss = el("span", "fez-skill-gloss"); gloss.setAttribute("aria-hidden", "true");
    var icon = el("span", null, "🌀"); icon.style.fontSize = "19px"; icon.style.lineHeight = "1";
    var label = el("span", null, "回城"); label.style.fontSize = "9px"; label.style.fontWeight = "900";
    var overlay = el("span"); overlay.style.cssText = "position:absolute;inset:0;display:none;align-items:center;justify-content:center;border-radius:999px;font-weight:900;color:#fff;text-shadow:0 2px 2px rgba(0,0,0,.9)";
    recallBtn.appendChild(gloss); recallBtn.appendChild(icon); recallBtn.appendChild(label); recallBtn.appendChild(overlay);
    recallBtn.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      ensureAudio();
      window.__fwRecallReq = true;
    });
    cluster.appendChild(recallBtn);
  }
  function updateRecall(state) {
    var me = state.units.filter(function (u) { return u.isPlayer; })[0];
    if (!me) return;
    if (recallBtn && recallBtn.isConnected) {
      var overlay = recallBtn.children[3];
      if (me.fwRecallT > 0) {
        var pct = Math.max(0, Math.min(1, 1 - me.fwRecallT / 4));
        overlay.style.display = "flex";
        overlay.style.background = "conic-gradient(rgba(4,6,12,.25) " + pct * 360 + "deg, rgba(4,6,12,.72) 0deg)";
        overlay.textContent = me.fwRecallT.toFixed(1);
        recallBtn.classList.add("fez-skill-ready");
      } else if ((me.fwRecallCd || 0) > 0) {
        overlay.style.display = "flex";
        overlay.style.background = "rgba(4,6,12,.62)";
        overlay.textContent = String(Math.ceil(me.fwRecallCd));
        recallBtn.classList.remove("fez-skill-ready");
      } else {
        overlay.style.display = "none";
        recallBtn.classList.remove("fez-skill-ready");
      }
      recallBtn.style.opacity = me.dead ? "0.45" : "1";
    }
    if (me.fwRecallT > 0 && !state.over) {
      recallBar.style.display = "";
      recallBar.textContent = "🌀 回城引導中 " + me.fwRecallT.toFixed(1) + "s（移動／攻擊／被打會取消）";
    } else {
      recallBar.style.display = "none";
    }
  }
  window.addEventListener("keydown", function (e) {
    if ((e.key === "b" || e.key === "B") && window.__fwBattle) window.__fwRecallReq = true;
  });

  /* ---------- layout mirror + button size ---------- */
  function baseScale(elm, pairs) {
    for (var i = 0; i < pairs.length; i++) if (elm.classList.contains(pairs[i][0])) return pairs[i][1];
    return 1;
  }
  function applyLayout(host) {
    if (!host) return;
    var cluster = host.querySelector(".fw2-cluster");
    var joy = host.querySelector('[aria-label="移動搖桿，拖動移動角色"]');
    var left = settings.hand === "left";
    if (cluster) {
      var cs = baseScale(cluster, [["scale-[0.78]", 0.78], ["scale-[0.88]", 0.88]]);
      cluster.style.scale = String(cs * settings.btnScale);
      if (left) { cluster.style.left = "8px"; cluster.style.right = "auto"; cluster.style.transformOrigin = "bottom left"; }
      else { cluster.style.left = ""; cluster.style.right = ""; cluster.style.transformOrigin = ""; }
    }
    host.querySelectorAll(".fw2-banner,.fw2-alert,.fw2-tower").forEach(function (bn) {
      if (left && host.clientWidth > host.clientHeight) { bn.style.left = "auto"; bn.style.right = ".5rem"; bn.style.justifyContent = "flex-end"; }
      else { bn.style.left = ""; bn.style.right = ""; bn.style.justifyContent = ""; }
    });
    if (joy) {
      var js = baseScale(joy, [["scale-[0.8]", 0.8]]);
      joy.style.scale = String(js * settings.btnScale);
      if (left) { joy.style.left = "auto"; joy.style.right = "0px"; joy.style.transformOrigin = "bottom right"; }
      else { joy.style.left = ""; joy.style.right = ""; joy.style.transformOrigin = ""; }
    }
  }

  /* ---------- post-match curve recording ---------- */
  var chartState = null, chartSamples = [], chartMode = "war", lastSampleAt = -10;
  function recordChart(state) {
    if (state !== chartState) {
      chartState = state; chartSamples = []; lastSampleAt = -10;
      chartMode = state.raid ? "raid" : "war";
    }
    if (state.time - lastSampleAt < 1 && chartSamples.length) return;
    lastSampleAt = state.time;
    var base0 = state.buildings.filter(function (b) { return b.kind === "base" && b.team === 0; })[0];
    var base1 = state.buildings.filter(function (b) { return b.kind === "base" && b.team === 1; })[0];
    var boss = state.units.filter(function (u) { return u.team === 1 && u.isBeast && u.maxHp >= 5000 && !u.dead; })
      .sort(function (a, b) { return b.maxHp - a.maxHp; })[0];
    chartSamples.push({
      t: Math.round(state.time * 10) / 10,
      b0: base0 ? Math.max(0, base0.hp / base0.maxHp * 100) : 0,
      b1: state.raid ? (boss ? Math.max(0, boss.hp / boss.maxHp * 100) : 0) : (base1 ? Math.max(0, base1.hp / base1.maxHp * 100) : 0),
      bossStage: state.raid ? (state.raidStage || 1) : 0,
      c0: state.crystals[0] || 0,
      c1: state.crystals[1] || 0
    });
    if (chartSamples.length > 1200) chartSamples.splice(0, chartSamples.length - 1200);
  }
  function drawChart(canvas) {
    var ctx = canvas.getContext("2d");
    if (!ctx) return;
    var W = canvas.width, H = canvas.height, padL = 34, padR = 10, padT = 12, padB = 24;
    var iw = W - padL - padR, ih = H - padT - padB;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fillRect(padL, padT, iw, ih);
    var tMax = Math.max(30, chartSamples[chartSamples.length - 1].t);
    var cMax = Math.max(50, Math.max.apply(null, chartSamples.map(function (s) { return Math.max(s.c0, s.c1); })));
    ctx.font = "900 11px sans-serif";
    [0, 50, 100].forEach(function (v) {
      var y = padT + ih - v / 100 * ih;
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + iw, y); ctx.stroke();
      ctx.fillStyle = "#cbd5e1"; ctx.textAlign = "right";
      ctx.fillText(v + "%", padL - 5, y + 4);
    });
    ctx.textAlign = "center"; ctx.fillStyle = "#cbd5e1";
    for (var i = 0; i <= 4; i++) {
      var tt = tMax * i / 4, x = padL + tt / tMax * iw;
      var mm = Math.floor(tt / 60), ss = String(Math.floor(tt % 60)).padStart(2, "0");
      ctx.fillText(mm + ":" + ss, x, H - 7);
    }
    function line(key, color, dashed, scaleMax) {
      ctx.strokeStyle = color; ctx.lineWidth = 2.6;
      ctx.setLineDash(dashed ? [6, 5] : []);
      ctx.beginPath();
      chartSamples.forEach(function (s, idx) {
        var x = padL + s.t / tMax * iw;
        var y = padT + ih - Math.max(0, Math.min(1, s[key] / scaleMax)) * ih;
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }
    line("b0", "#38bdf8", false, 100);
    line("b1", chartMode === "raid" ? "#c084fc" : "#fb923c", false, 100);
    line("c0", "#22d3ee", true, cMax);
    if (chartMode !== "raid") line("c1", "#f472b6", true, cMax);
    if (chartMode === "raid") {
      var stage2 = chartSamples.filter(function (s) { return s.bossStage === 2; })[0];
      if (stage2) {
        var x2 = padL + stage2.t / tMax * iw;
        ctx.strokeStyle = "rgba(192,132,252,0.8)"; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(x2, padT); ctx.lineTo(x2, padT + ih); ctx.stroke();
        ctx.fillStyle = "#e9d5ff"; ctx.textAlign = "left";
        ctx.fillText("🐉大Boss", Math.min(x2 + 4, W - 62), padT + 12);
      }
    }
  }
  function injectChart(dialog) {
    if (!dialog || dialog.querySelector(".fwp-chart-wrap")) return;
    var panel = dialog.querySelector(".retro-panel") || dialog;
    var wrap = el("div", "fwp-chart-wrap");
    wrap.appendChild(el("h3", null, "📈 戰局曲線（今場實時記錄）"));
    if (chartSamples.length < 2) {
      wrap.appendChild(el("div", "fwp-chart-empty", "今場記錄太短，未有足夠數據畫曲線。"));
    } else {
      var canvas = document.createElement("canvas");
      canvas.width = 640; canvas.height = 300;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", chartMode === "raid"
        ? "戰局曲線：我方據點 HP、Boss HP 同隊伍水晶隨時間變化"
        : "戰局曲線：雙方據點 HP 同水晶隨時間變化");
      wrap.appendChild(canvas);
      var legend = el("div", "fwp-chart-legend");
      var items = chartMode === "raid"
        ? [["#38bdf8", "我方據點 HP%"], ["#c084fc", "Boss HP%"], ["#22d3ee", "隊伍水晶（虛線）"]]
        : [["#38bdf8", "我方據點 HP%"], ["#fb923c", "敵方據點 HP%"], ["#22d3ee", "我方水晶（虛線）"], ["#f472b6", "敵方水晶（虛線）"]];
      items.forEach(function (it) {
        var sp = el("span", null, it[1]);
        sp.style.setProperty("--c", it[0]);
        legend.appendChild(sp);
      });
      wrap.appendChild(legend);
      requestAnimationFrame(function () { drawChart(canvas); });
    }
    var btn = panel.querySelector("button");
    if (btn) panel.insertBefore(wrap, btn); else panel.appendChild(wrap);
  }

  /* ---------- directional audio event detection ---------- */
  var prevUlt = new Map(), prevBuildings = new Map(), lastBaseAlarm = -99, audioState = null;
  function detectAudioEvents(state) {
    if (state !== audioState) { audioState = state; prevUlt.clear(); prevBuildings.clear(); lastBaseAlarm = -99; }
    state.units.forEach(function (u) {
      var cd = u.skillCd && typeof u.skillCd[4] === "number" ? u.skillCd[4] : 0;
      var prev = prevUlt.get(u.id);
      if (prev != null && prev <= 1 && cd > 5 && !u.dead) playDirEvent("ult", u.x, u.y);
      prevUlt.set(u.id, cd);
    });
    var seen = new Set();
    state.buildings.forEach(function (b) {
      seen.add(b.id);
      prevBuildings.set(b.id, { kind: b.kind, team: b.team, x: b.x, y: b.y });
      if (b.kind === "base" && b.team === 0 && typeof b.fwLastHitAt === "number" &&
          state.time - b.fwLastHitAt < 1.5 && state.time - lastBaseAlarm > 5 && !state.over) {
        lastBaseAlarm = state.time;
        playDirEvent("base", b.x, b.y);
      }
    });
    prevBuildings.forEach(function (info, id) {
      if (!seen.has(id)) {
        if (info.kind === "tower" || info.kind === "outpost") playDirEvent("tower", info.x, info.y);
        prevBuildings.delete(id);
      }
    });
  }

  /* ---------- pause dialog settings entry ---------- */
  function injectPauseSettings() {
    var dialog = document.querySelector('[role="dialog"][aria-label="戰鬥暫停"]');
    if (!dialog || dialog.querySelector(".fwp-pause-settings")) return;
    var panel = dialog.querySelector(".retro-panel");
    if (!panel) return;
    var btn = el("button", "retro-btn fwp-pause-settings", "⚙ 操作設定（左右手／掣大小／方向音效）");
    btn.type = "button";
    btn.style.cssText = "margin-top:.5rem;width:100%;padding:.75rem 1rem;font-weight:900;color:#fff;background:linear-gradient(180deg,#2dd4bf,#0f766e);border-radius:12px";
    btn.addEventListener("click", openSettings);
    panel.appendChild(btn);
  }

  /* ---------- main poll ---------- */
  function tick() {
    updateChip();
    var b = window.__fwBattle;
    var host = ensureHud();
    if (b && b.state && host) {
      var w = host.clientWidth || 640, h = host.clientHeight || 360;
      recordChart(b.state);
      detectAudioEvents(b.state);
      updateLamps(b.state, w, h);
      updateArrows(b.state, w, h);
      updateRecall(b.state);
      applyLayout(host);
      ensureRecallButton(host);
    }
    injectChart(document.querySelector('[role="dialog"][aria-label="戰鬥結果"]'));
    injectChart(document.querySelector('[role="dialog"][aria-label="戰鬥獎勵"]'));
    injectPauseSettings();
  }
  setInterval(tick, 120);
  tick();

  window.__fwPlus = {
    open: function (what) {
      if (what === "preview") openPreview();
      else if (what === "rules") openRules();
      else if (what === "settings") openSettings();
    },
    close: closeModal,
    settings: function () { return JSON.parse(JSON.stringify(settings)); },
    chartSamples: function () { return chartSamples.slice(); },
    _dirInfo: dirInfo,
    _playTone: playTone,
    _ensureAudio: ensureAudio,
    _applyLayout: applyLayout,
    _tick: tick
  };
})();
