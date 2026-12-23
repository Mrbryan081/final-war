/* FINAL WAR — 特效試行層互動（原創 vanilla，MIT、零依賴；只改視覺/互動）
   果凍按壓／印章彈出／聚光卡／滑動數字／思考光球／冷卻完成提示。
   唔改任何系統、數值、存檔、連線；全部 passive 監聽，唔攔截遊戲操作。 */
(function () {
  "use strict";
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var stats = { jelly: 0, stamps: 0, spots: 0, nums: 0, cdPops: 0, errors: 0 };
  window.__fwFx = { stats: stats };

  function restart(el, cls, ms) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(function () { el.classList.remove(cls); }, ms);
  }

  /* ---------- 2. 果凍按壓：lobby 所有掣／五國卡／職業卡／技能掣 ---------- */
  document.addEventListener("pointerdown", function (ev) {
    try {
      if (reduced || !ev.target.closest) return;
      var btn = ev.target.closest("button");
      if (!btn || btn.disabled) return;
      if (!btn.closest(".fw-pregame") && !btn.closest("#fw-plus-root") &&
          !btn.classList.contains("fez-skill")) return;
      restart(btn, "fx-jelly-pop", 540);
      stats.jelly++;
    } catch (e) { stats.errors++; }
  }, { capture: true, passive: true });

  /* ---------- 4. 聚光卡：暖色聚光跟手指位 ---------- */
  var spotCard = null, spotPending = null, spotRaf = 0;
  function clearSpot() {
    if (spotCard) spotCard.classList.remove("fx-spot-on");
    spotCard = null;
  }
  function onSpotMove(ev) {
    try {
      if (!ev.target.closest) return;
      var card = ev.target.closest(".fw-nation,.fw-choice");
      if (!card) { clearSpot(); return; }
      spotPending = { card: card, x: ev.clientX, y: ev.clientY };
      if (spotRaf) return;
      spotRaf = requestAnimationFrame(function () {
        spotRaf = 0;
        if (!spotPending) return;
        var p = spotPending; spotPending = null;
        var r = p.card.getBoundingClientRect();
        if (!r.width || !r.height) return;
        if (spotCard && spotCard !== p.card) spotCard.classList.remove("fx-spot-on");
        spotCard = p.card;
        p.card.style.setProperty("--fx-mx", ((p.x - r.left) / r.width * 100).toFixed(1) + "%");
        p.card.style.setProperty("--fx-my", ((p.y - r.top) / r.height * 100).toFixed(1) + "%");
        if (!p.card.classList.contains("fx-spot-on")) {
          p.card.classList.add("fx-spot-on");
          stats.spots++;
        }
      });
    } catch (e) { stats.errors++; }
  }
  document.addEventListener("pointermove", onSpotMove, { passive: true });
  document.addEventListener("pointerdown", onSpotMove, { passive: true });
  document.addEventListener("pointerup", clearSpot, { passive: true });
  document.addEventListener("pointercancel", clearSpot, { passive: true });
  document.addEventListener("pointerleave", clearSpot, { passive: true });

  /* ---------- 3. 印章彈出：揀國家／職業（轉選先蓋） ---------- */
  document.addEventListener("click", function (ev) {
    try {
      if (!ev.target.closest) return;
      var card = ev.target.closest(".fw-nation,.fw-choice");
      if (!card || card.getAttribute("aria-checked") === "true") return;
      setTimeout(function () {
        try {
          if (!card.isConnected) return;
          var r = card.getBoundingClientRect();
          var stamp = document.createElement("div");
          stamp.className = "fx-stamp-pop";
          stamp.setAttribute("aria-hidden", "true");
          stamp.textContent = "選";
          stamp.style.left = (r.right - 20) + "px";
          stamp.style.top = (r.top + 20) + "px";
          document.body.appendChild(stamp);
          stats.stamps++;
          setTimeout(function () { stamp.remove(); }, 950);
        } catch (e) { stats.errors++; }
      }, 70);
    } catch (e) { stats.errors++; }
  }, { capture: true, passive: true });

  /* ---------- 6. 入戰載入：撳開始遊戲即出光球，直到入到戰場 ---------- */
  var entering = false;
  document.addEventListener("click", function (ev) {
    try {
      if (!ev.target.closest) return;
      var start = ev.target.closest(".fw-cta.shine-host");
      if (start && !start.disabled) {
        entering = true;
        start.classList.add("fx-waiting");
        setTimeout(function () { entering = false; }, 12000);
      }
    } catch (e) { stats.errors++; }
  }, { capture: true, passive: true });

  /* ---------- 5/6/7. 滑動數字、等待光球、冷卻完成 ---------- */
  var numState = new WeakMap();   /* el -> 上次數值 */
  var cdState = new WeakMap();    /* skill el -> {ready, since} */
  var WAIT_RE = /載入戰場中|等房主|連線中|等待房主|等待朋友入房|入緊房|等待繼續/;

  function popNumber(el, value) {
    var last = numState.get(el);
    numState.set(el, value);
    if (last == null || last === value || reduced) return;
    restart(el, value > last ? "fx-num-up" : "fx-num-down", 480);
    stats.nums++;
  }

  function checkNumberNode(node) {
    var el = node && node.parentElement;
    if (!el) return;
    /* 水晶數量：HUD 水晶格右上角數字 */
    var slot = el.closest && el.closest('[aria-label^="水晶"]');
    if (slot && el.tagName === "SPAN") {
      var v = parseInt(el.textContent, 10);
      if (!isNaN(v)) popNumber(el, v);
      return;
    }
    /* 技能點數：大廳「⭐ 可用技能點 N / M」膠囊 */
    if (el.textContent && el.textContent.indexOf("可用技能點") >= 0 && el.textContent.length < 40) {
      var m = el.textContent.match(/可用技能點\s*(\d+)/);
      if (m) popNumber(el, parseInt(m[1], 10));
    }
  }

  function cdReady(el) { return el.classList.contains("fez-skill-ready"); }
  function cdExcluded(el) {
    var label = el.getAttribute("aria-label") || "";
    return /跳躍|防禦|回城/.test(label);
  }
  function initCd(el) {
    if (!cdState.has(el)) cdState.set(el, { ready: cdReady(el), since: performance.now() });
  }
  function onCdClass(el) {
    initCd(el);
    var st = cdState.get(el);
    var nowReady = cdReady(el);
    if (nowReady === st.ready) return;
    var now = performance.now();
    /* 冷卻咗 >=1.2 秒先彈（普攻 0.55 秒唔彈，唔會成版特效） */
    if (nowReady && !st.ready && now - st.since >= 1200 && !reduced && !cdExcluded(el)) {
      restart(el, "fx-cd-pop", 700);
      stats.cdPops++;
    }
    st.ready = nowReady;
    st.since = now;
  }

  var observer = new MutationObserver(function (mutations) {
    try {
      for (var i = 0; i < mutations.length; i++) {
        var mu = mutations[i];
        if (mu.type === "characterData") checkNumberNode(mu.target);
        else if (mu.type === "attributes" && mu.target.classList &&
                 mu.target.classList.contains("fez-skill")) onCdClass(mu.target);
      }
    } catch (e) { stats.errors++; }
  });
  observer.observe(document.documentElement, {
    subtree: true, characterData: true, attributes: true, attributeFilter: ["class"]
  });

  /* 低頻掃描：初始化冷卻狀態、等待光球、數字基準（唔影響入戰速度） */
  function scan() {
    try {
      var skills = document.querySelectorAll(".fez-skill");
      for (var i = 0; i < skills.length; i++) initCd(skills[i]);
      if (entering && skills.length) entering = false;

      var cands = document.querySelectorAll(
        ".fw-ribbon,.fez-banner,.fw-cta.shine-host,.fw-pregame .retro-inset,.fw-pregame p");
      for (var j = 0; j < cands.length; j++) {
        var el = cands[j];
        var text = el.textContent || "";
        var waiting = text.length < 90 && WAIT_RE.test(text);
        if (el.classList.contains("shine-host") && entering) waiting = true;
        if (waiting !== el.classList.contains("fx-waiting")) {
          el.classList.toggle("fx-waiting", waiting);
        }
      }
    } catch (e) { stats.errors++; }
  }
  setInterval(scan, 600);
  scan();
})();
