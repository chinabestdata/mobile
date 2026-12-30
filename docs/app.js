(function () {
  "use strict";

  var CFG = window.APP_CONFIG || {};
  var SYNC_API_BASE = (CFG.SYNC_API_BASE || "").replace(/\/+$/, "");

  var state = {
    items: [],
    filtered: [],
    filter: "all",       // all | 2g | unread | starred
    sortMode: "date",    // date | seq
    keyword: "",
    activeId: null,
    summaryCat: "2g",
    theme: localStorage.getItem("hd_pwa_theme") || "dark",
    readMap: JSON.parse(localStorage.getItem("hd_pwa_read_map") || "{}"),
    starMap: JSON.parse(localStorage.getItem("hd_pwa_star_map") || "{}"),
    lastSync: localStorage.getItem("hd_pwa_last_sync") || "已离线就绪",
    syncing: false
  };

  var stage = document.getElementById("stage");
  var appShell = document.getElementById("appShell");
  var mailListEl = document.getElementById("mailList");
  var unreadBadgeEl = document.getElementById("unreadBadge");
  var updateBanner = document.getElementById("updateBanner");
  var ubIcon = document.getElementById("ubIcon");
  var ubTitle = document.getElementById("ubTitle");
  var ubSub = document.getElementById("ubSub");
  var readerPane = document.getElementById("readerPane");
  var readerFrame = document.getElementById("readerFrame");
  var readerMeta = document.getElementById("readerMeta");
  var readerStarBtn = document.getElementById("readerStarBtn");
  var searchDrawer = document.getElementById("searchDrawer");
  var searchInput = document.getElementById("searchInput");
  var androidNotif = document.getElementById("androidNotif");
  var summaryOverlay = document.getElementById("summaryOverlay");
  var sumCardsEl = document.getElementById("sumCards");
  var sumListTitle = document.getElementById("sumListTitle");
  var sumListDot = document.getElementById("sumListDot");
  var syncBtn = document.getElementById("syncBtn");
  var updateFeedBtn = document.getElementById("updateFeedBtn");
  var updateFeedText = document.getElementById("updateFeedText");

  // =========================================================================
  // 0. 轻量 IndexedDB 离线持久化引擎（活动清单 + 独立详情 HTML 离线保存）
  // =========================================================================
  var IDB_NAME = "cmcc_inbox_ios_pwa_v1";
  var IDB_VER = 1;
  var dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      try {
        var req = indexedDB.open(IDB_NAME, IDB_VER);
        req.onupgradeneeded = function (ev) {
          var db = ev.target.result;
          if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
          if (!db.objectStoreNames.contains("html")) db.createObjectStore("html");
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  function idbGet(storeName, key) {
    return openDb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(storeName, "readonly");
          var r = tx.objectStore(storeName).get(key);
          r.onsuccess = function () { resolve(r.result || null); };
          r.onerror = function () { resolve(null); };
        } catch (e) { resolve(null); }
      });
    });
  }

  function idbSet(storeName, key, val) {
    return openDb().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(storeName, "readwrite");
          tx.objectStore(storeName).put(val, key);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    });
  }

  // =========================================================================
  // 1. 响应式模式切换（iPhone 全屏单栏 / iPad 横屏与桌面自动分栏）
  // =========================================================================
  function syncResponsiveMode() {
    if (window.innerWidth >= 860) {
      stage.classList.add("mode-desktop");
      if (!state.activeId && state.items.length > 0) {
        openItem(state.items[0].id, false);
      }
    } else {
      stage.classList.remove("mode-desktop");
    }
    if (window.__resizeTechCanvas) {
      setTimeout(window.__resizeTechCanvas, 60);
    }
  }
  window.addEventListener("resize", syncResponsiveMode);

  // =========================================================================
  // 2. 60fps 科技动态信号网络背景引擎
  // =========================================================================
  function initTechCanvas() {
    var canvas = document.getElementById("techBgCanvas");
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext("2d");
    var W = 0, H = 0, dpr = 1;
    var nodes = [], pulses = [], frameCount = 0;

    function resize() {
      var rect = appShell.getBoundingClientRect();
      W = Math.max(320, Math.floor(rect.width));
      H = Math.max(480, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      var targetCount = Math.min(40, Math.max(20, Math.floor((W * H) / 16000)));
      if (nodes.length !== targetCount) {
        nodes = [];
        for (var i = 0; i < targetCount; i++) {
          nodes.push({
            x: Math.random() * W,
            y: Math.random() * H,
            vx: (Math.random() - 0.5) * 0.4,
            vy: (Math.random() - 0.5) * 0.4,
            r: 1.3 + Math.random() * 1.8,
            phase: Math.random() * Math.PI * 2
          });
        }
      }
    }

    function spawnPulse() {
      if (pulses.length > 3) return;
      pulses.push({
        x: W * (0.18 + Math.random() * 0.64),
        y: H * (0.16 + Math.random() * 0.68),
        r: 6,
        maxR: 95 + Math.random() * 85,
        alpha: 0.32
      });
    }

    function draw() {
      if (!document.hidden) {
        frameCount++;
        if (frameCount % 140 === 1) spawnPulse();
        ctx.clearRect(0, 0, W, H);
        var isDark = state.theme === "dark";
        var linkRgb = isDark ? "56, 189, 248" : "22, 119, 255";
        var nodeRgb = isDark ? "0, 240, 255" : "14, 165, 233";
        var maxDist = W > 700 ? 140 : 106;

        for (var p = pulses.length - 1; p >= 0; p--) {
          var pu = pulses[p];
          pu.r += 0.65;
          pu.alpha *= 0.986;
          if (pu.r >= pu.maxR || pu.alpha <= 0.01) { pulses.splice(p, 1); continue; }
          ctx.beginPath();
          ctx.arc(pu.x, pu.y, pu.r, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(" + nodeRgb + "," + (pu.alpha * (isDark ? 0.52 : 0.34)).toFixed(3) + ")";
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }

        for (var i = 0; i < nodes.length; i++) {
          var n = nodes[i];
          n.x += n.vx; n.y += n.vy; n.phase += 0.03;
          if (n.x < 0 || n.x > W) n.vx *= -1;
          if (n.y < 0 || n.y > H) n.vy *= -1;
          for (var j = i + 1; j < nodes.length; j++) {
            var m = nodes[j];
            var dx = n.x - m.x, dy = n.y - m.y;
            var dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < maxDist) {
              var a = (1 - dist / maxDist) * (isDark ? 0.24 : 0.16);
              ctx.beginPath();
              ctx.moveTo(n.x, n.y);
              ctx.lineTo(m.x, m.y);
              ctx.strokeStyle = "rgba(" + linkRgb + "," + a.toFixed(3) + ")";
              ctx.lineWidth = 0.9;
              ctx.stroke();
            }
          }
        }
        for (var k = 0; k < nodes.length; k++) {
          var pt = nodes[k];
          var glow = 0.45 + 0.45 * Math.sin(pt.phase);
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(" + nodeRgb + "," + (glow * (isDark ? 0.78 : 0.48)).toFixed(3) + ")";
          ctx.fill();
        }
      }
      requestAnimationFrame(draw);
    }

    resize();
    window.addEventListener("resize", resize);
    window.__resizeTechCanvas = resize;
    requestAnimationFrame(draw);
  }

  // =========================================================================
  // 3. 福利分类聚类引擎（2G日包 / 话费减 / 话费兑换 / 打卡 / 会员 / 百元大奖）
  // =========================================================================
  var SUMMARY_CATS = {
    "2g": { label: "2G 日包专区（重点必领）", dotColor: "#F59E0B", match: function (t) { return /2GB|2G/i.test(t); } },
    "hf_sub": { label: "话费减（立减 / 满减 / 折扣）", dotColor: "#FBBF24", match: function (t) { return /立减|满减|折话费|话费优惠券|充20|101减100|满\d+元/.test(t); } },
    "hf_ex": { label: "话费兑换（兑换券 / 红包 / 加赠）", dotColor: "#FB7185", match: function (t) { return /话费兑换券|话费红包|话费加赠券|无门槛话费|话费券|支付宝话费|口令兑换/.test(t); } },
    "checkin": { label: "打卡签到（日签 / 三日签 / 七日打卡）", dotColor: "#34D399", match: function (t) { return /打卡|签到|累签|三日签/.test(t); } },
    "vip": { label: "会员权益（视频月卡 / 加油券 / 云手机）", dotColor: "#C4B5FD", match: function (t) { return /会员|VIP|B站|腾讯|加油券|云手机|iPad/i.test(t); } },
    "big": { label: "百元大奖（88元 / 100元 / 50GB流量）", dotColor: "#FDE047", match: function (t) { return /88元|100元|百元|2026元|66元|iPad|50GB/i.test(t); } }
  };

  function getItemText(it) {
    return (it.title || "") + " " + (it.summary || "");
  }

  function getItemPerkBadges(it) {
    var t = getItemText(it);
    var out = [];
    if (/2GB|2G/i.test(t)) out.push({ label: "2G日包", cls: "perk-2g" });
    else if (/流量/i.test(t)) out.push({ label: "流量包", cls: "perk-flow" });
    if (SUMMARY_CATS.hf_sub.match(t)) out.push({ label: "话费减", cls: "perk-sub" });
    if (SUMMARY_CATS.hf_ex.match(t)) out.push({ label: "话费兑换", cls: "perk-ex" });
    if (out.length < 3 && SUMMARY_CATS.vip.match(t)) out.push({ label: "会员权益", cls: "perk-vip" });
    return out.slice(0, 3);
  }

  function extractRewardChips(summary) {
    var found = [];
    var pats = [
      /101减100元话费券/g,
      /(?:至高|最高)?\d+(?:\.\d+)?元(?:\/\d+(?:\.\d+)?元)+话费(?:红包|券|兑换券|立减券|加赠券|满减券|优惠券)?/g,
      /\d+(?:\.\d+)?(?:GB|MB)(?:\/\d+(?:\.\d+)?(?:GB|MB))+(?:通用|定向)?(?:日)?流量(?:日包券|月包券|日包|包|兑换券|券)?/gi,
      /(?:至高|最高)?\d+(?:\.\d+)?(?:[-~至/]\d+(?:\.\d+)?)*元(?:话费(?:红包|券|兑换券|立减券|加赠券|满减券|优惠券)|无门槛话费|加油券|支付宝话费红包|充值(?:立减券|加享券)|立减)/g,
      /\d+(?:\.\d+)?(?:GB|MB)(?:通用|定向)?(?:日)?(?:流量)?(?:日包券|月包券|日包|包|兑换券|券)?/gi,
      /(?:最高)?\d+折话费券/g,
      /(?:视频会员月卡|腾讯视频VIP月卡|B站影音会员N选1|音乐会员周卡|iPad Air 11|0\.1元购云手机天卡|50GB定向流量包|话费红包)/g
    ];
    pats.forEach(function (re) {
      var m;
      while ((m = re.exec(summary)) !== null) {
        var val = m[0].trim();
        if (val.length >= 4 && !found.some(function (e) { return e.indexOf(val) >= 0 || val.indexOf(e) >= 0; })) {
          found.push(val);
        }
      }
    });
    return found.slice(0, 4);
  }

  function getSummaryMatches(catKey) {
    if (catKey === "all") return state.items.slice();
    var rule = SUMMARY_CATS[catKey];
    if (!rule) return state.items.slice();
    return state.items.filter(function (it) { return rule.match(getItemText(it)); });
  }

  function updateSummaryCounters() {
    var map = {
      "2g": ["qbCnt2g", "stCnt2g"],
      "hf_sub": ["qbCntSub", "stCntSub"],
      "hf_ex": ["qbCntEx", "stCntEx"],
      "checkin": ["qbCntCheck", "stCntCheck"],
      "vip": ["qbCntVip", "stCntVip"],
      "big": ["qbCntBig", "stCntBig"]
    };
    Object.keys(map).forEach(function (k) {
      var cnt = getSummaryMatches(k).length;
      map[k].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.textContent = cnt;
      });
    });
    var totalPill = document.getElementById("sumTotalPill");
    if (totalPill) totalPill.textContent = "共 " + state.items.length + " 项活动";
    var allBtn = document.getElementById("sumShowAllBtn");
    if (allBtn) allBtn.textContent = "查看全部 " + state.items.length + " 项";
  }

  var CARRIER_LOGOS = {
    cmcc: '<img class="carrier-logo" src="./logos/cmcc.png" alt="中国移动">',
    telecom: '<img class="carrier-logo" src="./logos/telecom.png" alt="中国电信">',
    unicom: '<img class="carrier-logo" src="./logos/unicom.png" alt="中国联通">',
    broadnet: '<img class="carrier-logo" src="./logos/broadnet.png" alt="中国广电">'
  };

  function buildCarrierBadgesHtml(it) {
    var text = (it.title || "") + " " + (it.summary || "") + " " + (it.real_url || "") + " " + (it.category || "");
    var badges = [];
    if (/联通|10010\.com/i.test(text)) {
      badges.push('<button type="button" class="carrier-btn carrier-unicom" data-action="carrier" data-carrier="联通">' + CARRIER_LOGOS.unicom + '<span>中国联通</span></button>');
    }
    if (/电信|189\.cn/i.test(text)) {
      badges.push('<button type="button" class="carrier-btn carrier-telecom" data-action="carrier" data-carrier="电信">' + CARRIER_LOGOS.telecom + '<span>中国电信</span></button>');
    }
    if (/广电|10099\.com/i.test(text)) {
      badges.push('<button type="button" class="carrier-btn carrier-broadnet" data-action="carrier" data-carrier="广电">' + CARRIER_LOGOS.broadnet + '<span>中国广电</span></button>');
    }
    if (badges.length === 0) {
      badges.push('<button type="button" class="carrier-btn carrier-cmcc" data-action="carrier" data-carrier="移动">' + CARRIER_LOGOS.cmcc + '<span>中国移动</span></button>');
    }
    return '<span class="carrier-badges">' + badges.join("") + "</span>";
  }

  function formatCountdownBadge(deadline) {
    if (!deadline) return "";
    var parts = String(deadline).split("-");
    if (parts.length !== 3) return "";
    var end = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 23, 59, 59);
    var diffDays = Math.ceil((end.getTime() - Date.now()) / 86400000);
    if (isNaN(diffDays)) return "";
    if (diffDays > 3) return '<span class="deadline-pill">还剩 ' + diffDays + ' 天</span>';
    if (diffDays > 1) return '<span class="deadline-pill urgent">还剩 ' + diffDays + ' 天</span>';
    if (diffDays === 1) return '<span class="deadline-pill urgent">还剩 1 天</span>';
    if (diffDays === 0) return '<span class="deadline-pill urgent">今日截止</span>';
    return '<span class="deadline-pill expired">已截止</span>';
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderSummaryList(catKey) {
    state.summaryCat = catKey;
    document.querySelectorAll(".sum-tile").forEach(function (t) {
      t.classList.toggle("active", t.getAttribute("data-cat") === catKey);
    });
    var list = getSummaryMatches(catKey).slice();
    list.sort(function (a, b) {
      var ra = isItemRead(a) ? 1 : 0;
      var rb = isItemRead(b) ? 1 : 0;
      if (ra !== rb) return ra - rb;
      var expA = a.deadline || a.activity_date || "";
      var expB = b.deadline || b.activity_date || "";
      var expCmp = expB.localeCompare(expA);
      if (expCmp !== 0) return expCmp;
      var d = (b.activity_date || "").localeCompare(a.activity_date || "");
      if (d !== 0) return d;
      return (a.seq || 0) - (b.seq || 0);
    });
    if (catKey === "all") {
      sumListTitle.textContent = "全部活动全景汇总（" + list.length + " 项）";
      sumListDot.style.background = "#38BDF8";
      sumListDot.style.boxShadow = "0 0 10px #38BDF8";
    } else {
      var meta = SUMMARY_CATS[catKey];
      sumListTitle.textContent = meta.label + "（" + list.length + " 项）";
      sumListDot.style.background = meta.dotColor;
      sumListDot.style.boxShadow = "0 0 10px " + meta.dotColor;
    }

    if (list.length === 0) {
      sumCardsEl.innerHTML = '<div class="empty-list">该分类下暂无活动</div>';
      return;
    }

    var readInSumCount = list.filter(function (x) { return isItemRead(x); }).length;
    var insertedReadDiv = false;
    var sumParts = [];
    list.forEach(function (it, idx) {
      var isRead = isItemRead(it);
      if (isRead && !insertedReadDiv) {
        insertedReadDiv = true;
        sumParts.push(
          '<div class="sum-read-divider"><span>已看过 · 沉底归档</span><span>' + readInSumCount + " 项</span></div>"
        );
      }
      var chips = extractRewardChips(it.summary || "");
      var chipsHtml = chips.map(function (c) {
        var is2gChip = /2GB|2G/i.test(c);
        return '<span class="sc-reward-chip' + (is2gChip ? " chip-2g" : "") + '">' + escapeHtml(c) + "</span>";
      }).join("");
      var zebraCls = idx % 2 === 0 ? " zebra-odd" : " zebra-even";
      sumParts.push(
        '<article class="sum-card' + zebraCls + (isRead ? " is-read" : "") + '" data-id="' + escapeHtml(it.id) + '">' +
          '<div class="mail-eyebrow">' +
            buildCarrierBadgesHtml(it) +
            formatCountdownBadge(it.deadline) +
          "</div>" +
          '<div class="sc-head">' +
            '<span class="mail-month">' + escapeHtml(it.display_month || "26年12月") + "</span>" +
            '<div class="sc-title">' + escapeHtml(it.title) + "</div>" +
          "</div>" +
          (chipsHtml ? '<div class="sc-chips">' + chipsHtml + "</div>" : "") +
          '<div class="sc-desc">' + escapeHtml(it.summary) + "</div>" +
          '<a class="sc-url" href="' + escapeHtml(it.real_url) + '" target="_blank" rel="noopener noreferrer" data-sum-action="direct">' + escapeHtml(it.real_url) + "</a>" +
          '<div class="sc-actions">' +
            '<button type="button" class="sc-btn copy" data-sum-action="copy">复制网址</button>' +
            '<a class="sc-btn go" href="' + escapeHtml(it.real_url) + '" target="_blank" rel="noopener noreferrer" data-sum-action="direct">直达活动 ↗</a>' +
            '<button type="button" class="sc-btn" data-sum-action="detail">查看详细</button>' +
          "</div>" +
        "</article>"
      );
    });
    sumCardsEl.innerHTML = sumParts.join("");
  }

  function openSummary(catKey) {
    updateSummaryCounters();
    renderSummaryList(catKey || state.summaryCat || "2g");
    summaryOverlay.classList.add("open");
  }

  function closeSummary() {
    summaryOverlay.classList.remove("open");
  }

  // =========================================================================
  // 4. UI 提示与主题同步
  // =========================================================================
  function showToast(msg) {
    var el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(function () { el.classList.remove("show"); }, 1850);
  }

  function showUpdateBanner(kind, title, sub, autoHideMs) {
    if (!updateBanner) { showToast(title); return; }
    updateBanner.classList.remove("ok", "warn", "loading");
    if (kind === "loading") { updateBanner.classList.add("loading"); ubIcon.textContent = "↻"; }
    else if (kind === "ok") { updateBanner.classList.add("ok"); ubIcon.textContent = "✓"; }
    else if (kind === "warn") { updateBanner.classList.add("warn"); ubIcon.textContent = "!"; }
    else { ubIcon.textContent = "i"; }
    ubTitle.textContent = title || "";
    ubSub.textContent = sub || "云端活动同步引擎 · 自动离线保存";
    updateBanner.classList.add("show");
    clearTimeout(window.__ubTimer);
    if (autoHideMs && autoHideMs > 0) {
      window.__ubTimer = setTimeout(function () { updateBanner.classList.remove("show"); }, autoHideMs);
    }
  }

  function hideUpdateBanner() {
    if (updateBanner) updateBanner.classList.remove("show");
    clearTimeout(window.__ubTimer);
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("hd_pwa_theme", theme);
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", theme === "light" ? "#061024" : "#010308");
    try {
      if (readerFrame.contentWindow) {
        readerFrame.contentWindow.postMessage({ type: "setTheme", theme: theme }, "*");
      }
    } catch (e) {}
  }

  function saveLocalFlags() {
    localStorage.setItem("hd_pwa_read_map", JSON.stringify(state.readMap));
    localStorage.setItem("hd_pwa_star_map", JSON.stringify(state.starMap));
  }

  function isItemRead(item) { return Boolean(state.readMap[item.id]); }
  function isItemStarred(item) { return Boolean(state.starMap[item.id]); }

  function findItem(id) {
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === id) return state.items[i];
    }
    return null;
  }

  function getDetailFetchUrl(item) {
    if (SYNC_API_BASE) {
      return SYNC_API_BASE + "/item?file=" + encodeURIComponent(item.filename);
    }
    if (item.asset) {
      return "./data/" + item.asset;
    }
    return "./data/" + encodeURIComponent(item.filename);
  }

  function getFeedFetchUrl() {
    if (SYNC_API_BASE) {
      return SYNC_API_BASE + "/feed?_t=" + Date.now();
    }
    return "./data/manifest.json?_t=" + Date.now();
  }

  function injectThemeIntoHtml(rawHtml) {
    return String(rawHtml || "").replace(
      /<html([^>]*)data-theme="(?:light|dark)"/i,
      '<html$1data-theme="' + state.theme + '"'
    );
  }

  function cacheItemHtml(item) {
    return fetch(getDetailFetchUrl(item))
      .then(function (r) { return r.ok ? r.text() : null; })
      .then(function (txt) {
        if (txt && txt.length > 100) {
          return idbSet("html", item.id, { hash: item.hash || "", html: txt }).then(function () { return txt; });
        }
        return null;
      })
      .catch(function () { return null; });
  }

  function showFoxmailNotif(newItems) {
    if (!newItems || newItems.length === 0) return;
    document.getElementById("anTitle").textContent = "收到 " + newItems.length + " 封新活动线报";
    document.getElementById("anLines").innerHTML = newItems.slice(0, 3).map(function (it) {
      return "<div>" + escapeHtml(it.display_month || "26年12月") + " " + escapeHtml(it.title) + "</div>";
    }).join("") + (newItems.length > 3 ? "<div>…等共 " + newItems.length + " 封已自动离线缓存</div>" : "");
    androidNotif.classList.add("show");
    clearTimeout(window.__notifTimer);
    window.__notifTimer = setTimeout(function () { androidNotif.classList.remove("show"); }, 6000);
  }

  // =========================================================================
  // 5. 核心离线加载与增量同步引擎
  // =========================================================================
  function syncFromCloud(isManual) {
    if (state.syncing) return;
    state.syncing = true;
    if (syncBtn) syncBtn.classList.add("spinning");
    if (updateFeedBtn) updateFeedBtn.classList.add("spinning");
    if (updateFeedText) updateFeedText.textContent = "更新中";
    if (isManual) {
      showUpdateBanner("loading", "正在连接云端检测最新活动...", "云端同步引擎 · 自动离线写入本地", 0);
    }

    var oldMap = {};
    state.items.forEach(function (it) { oldMap[it.id] = it.hash || "1"; });
    var hadLocal = state.items.length > 0;

    fetch(getFeedFetchUrl(), { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (data) {
        var remoteItems = Array.isArray(data.items) ? data.items : [];
        var newlyAdded = [];
        var needCache = [];
        remoteItems.forEach(function (it) {
          if (!oldMap[it.id]) {
            newlyAdded.push(it);
            needCache.push(it);
          } else if (it.hash && oldMap[it.id] !== it.hash) {
            needCache.push(it);
          }
        });

        state.items = remoteItems;
        var nowD = new Date();
        state.lastSync = String(nowD.getHours()).padStart(2, "0") + ":" + String(nowD.getMinutes()).padStart(2, "0") + " 已同步";
        localStorage.setItem("hd_pwa_last_sync", state.lastSync);
        idbSet("meta", "items", remoteItems);

        renderAll();
        syncResponsiveMode();

        // 后台静默把新增/变更活动 HTML 写入 IndexedDB 供断网秒开
        var prefetchList = needCache.slice(0, 12);
        Promise.all(prefetchList.map(cacheItemHtml));

        if (hadLocal && newlyAdded.length > 0) {
          showUpdateBanner(
            "ok",
            "更新完成：已收取并离线 " + newlyAdded.length + " 封新活动线报",
            "当前共 " + state.items.length + " 封活动已全部离线写入本机",
            5200
          );
          showFoxmailNotif(newlyAdded);
        } else if (isManual) {
          showUpdateBanner(
            "ok",
            "已是云端最新活动（共 " + state.items.length + " 封）",
            "全部活动详情已支持离线阅读，随时可点开查看",
            4200
          );
        }
      })
      .catch(function () {
        if (isManual) {
          showUpdateBanner(
            "warn",
            "当前网络暂不可用（本地 " + state.items.length + " 封可离线查看）",
            "请检查网络连接后点击「活动更新」重试",
            4600
          );
        }
      })
      .finally(function () {
        state.syncing = false;
        if (syncBtn) syncBtn.classList.remove("spinning");
        if (updateFeedBtn) updateFeedBtn.classList.remove("spinning");
        if (updateFeedText) updateFeedText.textContent = "活动更新";
      });
  }

  function bootstrapLoad() {
    idbGet("meta", "items").then(function (cached) {
      if (Array.isArray(cached) && cached.length > 0) {
        state.items = cached;
        renderAll();
        syncResponsiveMode();
      }
      if (CFG.AUTO_SYNC_ON_OPEN !== false || state.items.length === 0) {
        syncFromCloud(false);
      }
    });
  }

  // =========================================================================
  // 6. 列表与阅读器渲染
  // =========================================================================
  function getSortedAndFiltered() {
    var kw = state.keyword.trim().toLowerCase();
    var arr = state.items.filter(function (it) {
      if (state.filter === "2g" && !SUMMARY_CATS["2g"].match(getItemText(it))) return false;
      if (state.filter === "unread" && isItemRead(it)) return false;
      if (state.filter === "read" && !isItemRead(it)) return false;
      if (state.filter === "starred" && !isItemStarred(it)) return false;
      if (kw) {
        var hay = (it.title + " " + it.summary + " " + it.display_month + " " + it.category + " " + it.real_url).toLowerCase();
        if (hay.indexOf(kw) === -1) return false;
      }
      return true;
    });

    arr.sort(function (a, b) {
      var ra = isItemRead(a) ? 1 : 0;
      var rb = isItemRead(b) ? 1 : 0;
      if (ra !== rb) return ra - rb;
      if (ra === 1 || state.sortMode === "date") {
        var expA = a.deadline || a.activity_date || "";
        var expB = b.deadline || b.activity_date || "";
        var expCmp = expB.localeCompare(expA);
        if (expCmp !== 0) return expCmp;
        var d = (b.activity_date || "").localeCompare(a.activity_date || "");
        if (d !== 0) return d;
        return (a.seq || 0) - (b.seq || 0);
      }
      return (a.seq || 0) - (b.seq || 0);
    });
    return arr;
  }

  function updateCounters() {
    var total = state.items.length;
    var unread = 0, star = 0;
    state.items.forEach(function (it) {
      if (!isItemRead(it)) unread++;
      if (isItemStarred(it)) star++;
    });
    document.getElementById("cntAll").textContent = total;
    var cnt2gEl = document.getElementById("cnt2g");
    if (cnt2gEl) cnt2gEl.textContent = getSummaryMatches("2g").length;
    document.getElementById("cntUnread").textContent = unread;
    var cntReadEl = document.getElementById("cntRead");
    if (cntReadEl) cntReadEl.textContent = Math.max(0, total - unread);
    document.getElementById("cntStar").textContent = star;
    var pendingTab = document.querySelector('[data-filter="pending"]');
    if (pendingTab) pendingTab.style.display = "none";

    unreadBadgeEl.textContent = unread;
    unreadBadgeEl.classList.toggle("zero", unread === 0);
    if (navigator.setAppBadge) {
      try { unread > 0 ? navigator.setAppBadge(unread) : navigator.clearAppBadge(); } catch (e) {}
    }
    updateSummaryCounters();
  }

  function renderAll() {
    updateCounters();
    state.filtered = getSortedAndFiltered();
    if (state.filtered.length === 0) {
      mailListEl.innerHTML = '<div class="empty-list">当前筛选条件下暂无活动线报</div>';
      return;
    }

    var html = [];
    var currentMonth = null;
    var readSectionShown = false;
    var readTotalInFiltered = state.filtered.filter(function (x) { return isItemRead(x); }).length;

    state.filtered.forEach(function (it, idx) {
      var m = it.display_month || "26年12月";
      var read = isItemRead(it);
      if (state.filter === "read") {
        if (m !== currentMonth) {
          currentMonth = m;
          var rMonthCount = state.filtered.filter(function (x) { return (x.display_month || "26年12月") === m; }).length;
          html.push(
            '<div class="month-divider read-divider">' +
              "<span>" + escapeHtml(m) + " · 已读线报归档</span>" +
              "<span>" + rMonthCount + " 封</span>" +
            "</div>"
          );
        }
      } else if (read) {
        if (!readSectionShown) {
          readSectionShown = true;
          html.push(
            '<div class="month-divider read-divider">' +
              "<span>已看过 · 沉底归档</span>" +
              "<span>" + readTotalInFiltered + " 封</span>" +
            "</div>"
          );
        }
      } else if (m !== currentMonth) {
        currentMonth = m;
        var monthCount = state.filtered.filter(function (x) { return !isItemRead(x) && (x.display_month || "26年12月") === m; }).length;
        html.push(
          '<div class="month-divider">' +
            "<span>" + escapeHtml(m) + " · 活动线报归档</span>" +
            "<span>" + monthCount + " 封</span>" +
          "</div>"
        );
      }

      var starred = isItemStarred(it);
      var selected = state.activeId === it.id;
      var has2g = SUMMARY_CATS["2g"].match(getItemText(it));
      var zebraCls = idx % 2 === 0 ? " zebra-odd" : " zebra-even";
      var perks = getItemPerkBadges(it);
      var hero2gHtml = "", otherPerksHtml = [];
      perks.forEach(function (p) {
        if (p.cls === "perk-2g") hero2gHtml = '<span class="perk-pill ' + p.cls + '">' + escapeHtml(p.label) + "</span>";
        else otherPerksHtml.push('<span class="perk-pill ' + p.cls + '">' + escapeHtml(p.label) + "</span>");
      });

      html.push(
        '<article class="mail-row' + zebraCls + (read ? "" : " unread") + (has2g ? " has-2g" : "") + (selected ? " selected" : "") + '" data-id="' + escapeHtml(it.id) + '">' +
          '<div class="mail-eyebrow">' +
            '<span class="unread-dot" aria-hidden="true"></span>' +
            buildCarrierBadgesHtml(it) +
            '<button type="button" class="star-btn' + (starred ? " starred" : "") + '" data-action="star" title="收藏星标">' + (starred ? "★" : "☆") + "</button>" +
          "</div>" +
          '<div class="mail-line1">' +
            '<span class="mail-month">' + escapeHtml(m) + "</span>" +
            '<span class="mail-title" data-action="open">' + escapeHtml(it.title) + "</span>" +
          "</div>" +
          '<div class="mail-line2" data-action="open">' + escapeHtml(it.summary) + "</div>" +
          '<div class="mail-meta-row">' +
            hero2gHtml +
            '<button type="button" class="mini-btn detail-btn" data-action="open">查看详细</button>' +
            otherPerksHtml.join("") +
            formatCountdownBadge(it.deadline) +
          "</div>" +
          '<div class="mail-url-row">' +
            '<span class="url-prefix-tag ok">直链</span>' +
            '<a class="mail-direct-link" href="' + escapeHtml(it.real_url) + '" target="_blank" rel="noopener noreferrer" data-action="direct">' + escapeHtml(it.real_url) + "</a>" +
          "</div>" +
          '<div class="mail-bottom-actions">' +
            '<button type="button" class="mini-btn copy-btn" data-action="copy">复制网址</button>' +
            '<button type="button" class="mini-btn fav-btn' + (starred ? " starred" : "") + '" data-action="star">' + (starred ? "★ 已收藏" : "☆ 收藏活动") + "</button>" +
            '<a class="mini-btn go-btn" href="' + escapeHtml(it.real_url) + '" target="_blank" rel="noopener noreferrer" data-action="direct">直达活动 ↗</a>' +
          "</div>" +
        "</article>"
      );
    });
    mailListEl.innerHTML = html.join("");
  }

  function copyUrl(url, btnEl) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () {
        markCopied(btnEl);
        showToast("已复制到剪贴板");
      }).catch(function () { fallbackCopy(url, btnEl); });
    } else {
      fallbackCopy(url, btnEl);
    }
  }

  function fallbackCopy(url, btnEl) {
    var ta = document.createElement("textarea");
    ta.value = url;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand("copy");
      markCopied(btnEl);
      showToast("已复制到剪贴板");
    } catch (e) {
      showToast("复制失败，请进详情页长按网址");
    }
    document.body.removeChild(ta);
  }

  function markCopied(btnEl) {
    if (!btnEl) return;
    var oldText = btnEl.textContent;
    btnEl.classList.add("copied");
    btnEl.textContent = "已复制";
    setTimeout(function () {
      btnEl.classList.remove("copied");
      btnEl.textContent = oldText;
    }, 1300);
  }

  function setRead(id, read) {
    if (read) state.readMap[id] = true;
    else delete state.readMap[id];
    saveLocalFlags();
  }

  function toggleStar(id) {
    var it = findItem(id);
    if (!it) return;
    var next = !isItemStarred(it);
    if (next) state.starMap[id] = true;
    else delete state.starMap[id];
    saveLocalFlags();
    renderAll();
    updateReaderHeader();
    showToast(next ? "已加入星标收藏" : "已取消星标");
  }

  function updateReaderHeader() {
    var it = findItem(state.activeId);
    if (!it) return;
    var seqTxt = it.seq ? ("#" + String(it.seq).padStart(2, "0")) : "";
    readerMeta.textContent = (it.display_month || "26年12月") + " " + seqTxt + " · " + it.title;
    var starred = isItemStarred(it);
    readerStarBtn.textContent = starred ? "★" : "☆";
    readerStarBtn.classList.toggle("starred", starred);
  }

  function openItem(id, markAsRead) {
    var it = findItem(id);
    if (!it) return;
    state.activeId = id;
    if (markAsRead !== false) setRead(id, true);
    readerPane.classList.add("open", "has-doc");
    updateReaderHeader();
    renderAll();

    // 优先读取本地 IndexedDB 离线 HTML（断网秒开），无缓存再走网络拉取并落盘
    idbGet("html", it.id).then(function (rec) {
      if (rec && rec.html && (!it.hash || !rec.hash || rec.hash === it.hash)) {
        readerFrame.removeAttribute("src");
        readerFrame.srcdoc = injectThemeIntoHtml(rec.html);
        return;
      }
      cacheItemHtml(it).then(function (freshHtml) {
        if (state.activeId !== it.id) return;
        if (freshHtml) {
          readerFrame.removeAttribute("src");
          readerFrame.srcdoc = injectThemeIntoHtml(freshHtml);
        } else {
          readerFrame.removeAttribute("srcdoc");
          readerFrame.src = getDetailFetchUrl(it) + "?theme=" + state.theme;
        }
      });
    });
  }

  function closeReader() { readerPane.classList.remove("open"); }

  function stepReader(delta) {
    if (!state.activeId || state.filtered.length === 0) return;
    var idx = state.filtered.findIndex(function (x) { return x.id === state.activeId; });
    if (idx === -1) return;
    var nextIdx = idx + delta;
    if (nextIdx >= state.filtered.length && delta > 0 && state.filtered.length > 1 && !isItemRead(state.filtered[0])) {
      openItem(state.filtered[0].id, true);
      return;
    }
    if (nextIdx < 0 || nextIdx >= state.filtered.length) {
      showToast(delta < 0 ? "已经是第一封线报" : "已经是最后一封线报");
      return;
    }
    openItem(state.filtered[nextIdx].id, true);
  }

  function markViewedAndSink(id, delayMs) {
    var it = findItem(id);
    if (!it || isItemRead(it)) return false;
    setRead(id, true);
    var refresh = function () {
      renderAll();
      if (summaryOverlay.classList.contains("open")) {
        renderSummaryList(state.summaryCat);
      }
    };
    if (delayMs && delayMs > 0) {
      setTimeout(refresh, delayMs);
    } else {
      refresh();
    }
    return true;
  }

  // =========================================================================
  // 7. 事件绑定 & iOS 添加到主屏幕智能引导
  // =========================================================================
  mailListEl.addEventListener("click", function (ev) {
    var actionEl = ev.target.closest("[data-action]");
    var row = ev.target.closest(".mail-row");
    if (!row) return;
    var id = row.getAttribute("data-id");
    var it = findItem(id);
    if (!it) return;
    var action = actionEl ? actionEl.getAttribute("data-action") : "open";
    if (action === "copy") {
      ev.stopPropagation();
      copyUrl(it.real_url, actionEl);
      if (markViewedAndSink(id, 460)) {
        showToast("已复制真实网址 · 已沉底至底部");
      }
    } else if (action === "star") {
      ev.stopPropagation();
      toggleStar(id);
    } else if (action === "carrier") {
      ev.stopPropagation();
      var cname = actionEl.getAttribute("data-carrier") || "";
      if (cname) {
        searchDrawer.classList.add("open");
        searchInput.value = cname;
        state.keyword = cname;
        renderAll();
        showToast("已筛选「" + cname + "」相关活动");
      }
    } else if (action === "direct") {
      ev.stopPropagation();
      markViewedAndSink(id, 0);
    } else {
      openItem(id, true);
    }
  });

  document.getElementById("openSummaryBtn").addEventListener("click", function () { openSummary("2g"); });
  document.getElementById("closeSummaryBtn").addEventListener("click", closeSummary);
  document.getElementById("quickBenefitStrip").addEventListener("click", function (ev) {
    var chip = ev.target.closest("[data-sum-cat]");
    if (chip) openSummary(chip.getAttribute("data-sum-cat"));
  });
  document.getElementById("sumCatGrid").addEventListener("click", function (ev) {
    var tile = ev.target.closest(".sum-tile");
    if (tile) renderSummaryList(tile.getAttribute("data-cat"));
  });
  document.getElementById("sumShowAllBtn").addEventListener("click", function () { renderSummaryList("all"); });
  document.getElementById("copySumListBtn").addEventListener("click", function () {
    var list = getSummaryMatches(state.summaryCat);
    var catName = state.summaryCat === "all" ? "全部活动汇总" : SUMMARY_CATS[state.summaryCat].label;
    var lines = ["【中国移动流量 · " + catName + "（共" + list.length + "项）】"];
    list.forEach(function (it, idx) { lines.push((idx + 1) + ". " + it.title + "\n" + it.real_url); });
    copyUrl(lines.join("\n\n"));
    showToast("已复制「" + catName + "」全部链接清单");
  });

  sumCardsEl.addEventListener("click", function (ev) {
    var actEl = ev.target.closest("[data-sum-action]");
    var card = ev.target.closest(".sum-card");
    if (!actEl || !card) return;
    var id = card.getAttribute("data-id");
    var it = findItem(id);
    if (!it) return;
    var act = actEl.getAttribute("data-sum-action");
    if (act === "copy") {
      ev.stopPropagation();
      copyUrl(it.real_url, actEl);
      if (markViewedAndSink(id, 460)) {
        showToast("已复制真实网址 · 已沉底至底部");
      }
    }
    else if (act === "detail") { closeSummary(); openItem(id, true); }
    else if (act === "direct") { markViewedAndSink(id, 0); }
  });

  window.addEventListener("message", function (ev) {
    if (!ev || !ev.data) return;
    if (ev.data.type === "copyUrl" && ev.data.url) copyUrl(ev.data.url);
    else if (ev.data.type === "openUrl" && ev.data.url) window.open(ev.data.url, "_blank", "noopener,noreferrer");
    else if (ev.data.type === "shareText") {
      if (navigator.share) {
        navigator.share({ title: ev.data.title || "活动线报", text: ev.data.text || "" }).catch(function () {});
      } else {
        copyUrl(ev.data.text || "");
        showToast("已复制分享文案");
      }
    }
  });

  readerFrame.addEventListener("load", function () {
    try { readerFrame.contentWindow.postMessage({ type: "setTheme", theme: state.theme }, "*"); } catch (e) {}
  });

  document.getElementById("readerBackBtn").addEventListener("click", closeReader);
  document.getElementById("prevMailBtn").addEventListener("click", function () { stepReader(-1); });
  document.getElementById("nextMailBtn").addEventListener("click", function () { stepReader(1); });
  readerStarBtn.addEventListener("click", function () { if (state.activeId) toggleStar(state.activeId); });
  document.getElementById("readerUnreadBtn").addEventListener("click", function () {
    if (!state.activeId) return;
    setRead(state.activeId, false);
    renderAll();
    closeReader();
    showToast("已标为未读");
  });

  document.getElementById("filterTabs").addEventListener("click", function (ev) {
    var btn = ev.target.closest(".ftab");
    if (!btn) return;
    state.filter = btn.getAttribute("data-filter");
    document.querySelectorAll(".ftab").forEach(function (b) { b.classList.remove("active"); });
    btn.classList.add("active");
    renderAll();
  });

  document.getElementById("sortBtn").addEventListener("click", function () {
    state.sortMode = state.sortMode === "date" ? "seq" : "date";
    this.textContent = state.sortMode === "date" ? "按日期↓" : "按编号↑";
    renderAll();
  });

  document.getElementById("markAllReadBtn").addEventListener("click", function () {
    state.items.forEach(function (it) { state.readMap[it.id] = true; });
    saveLocalFlags();
    renderAll();
    showToast("已将全部活动标为已读");
  });

  document.getElementById("searchToggleBtn").addEventListener("click", function () {
    var open = searchDrawer.classList.toggle("open");
    if (open) searchInput.focus();
  });
  searchInput.addEventListener("input", function () { state.keyword = this.value; renderAll(); });
  document.getElementById("clearSearchBtn").addEventListener("click", function () {
    searchInput.value = ""; state.keyword = ""; renderAll();
  });
  document.getElementById("themeToggleBtn").addEventListener("click", function () {
    applyTheme(state.theme === "dark" ? "light" : "dark");
    showToast(state.theme === "dark" ? "已切换至深空量子暗夜模式" : "已切换至曜石冰晶蓝白模式");
  });

  if (syncBtn) syncBtn.addEventListener("click", function () { syncFromCloud(true); });
  if (updateFeedBtn) updateFeedBtn.addEventListener("click", function () { syncFromCloud(true); });
  var closeUb = document.getElementById("closeUpdateBannerBtn");
  if (closeUb) closeUb.addEventListener("click", hideUpdateBanner);

  document.getElementById("closeNotifBtn").addEventListener("click", function (ev) {
    ev.stopPropagation();
    androidNotif.classList.remove("show");
  });
  androidNotif.addEventListener("click", function () {
    androidNotif.classList.remove("show");
    closeSummary();
    closeReader();
  });

  // 切回前台自动静默刷新一次
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && CFG.AUTO_SYNC_ON_OPEN !== false) {
      syncFromCloud(false);
    }
  });

  // iOS Safari「添加到主屏幕」引导条（已安装为桌面独立 PWA 后永不弹出）
  function initIosInstallGuide() {
    var banner = document.getElementById("iosInstallBanner");
    var closeBtn = document.getElementById("iosInstallCloseBtn");
    if (!banner) return;
    var ua = navigator.userAgent || "";
    var isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    var isStandalone = Boolean(window.navigator.standalone) ||
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
    var forcePreview = false;
    try { forcePreview = new URLSearchParams(location.search).get("preview_ios_guide") === "1"; } catch (e) {}

    if ((isIOS && !isStandalone && !localStorage.getItem("hd_ios_guide_dismissed")) || forcePreview) {
      setTimeout(function () { banner.classList.add("show"); }, 700);
    }
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        banner.classList.remove("show");
        localStorage.setItem("hd_ios_guide_dismissed", "1");
      });
    }
  }

  // 注册 Service Worker + iOS PWA 自动热更新 & 点击版本号手动检查
  var swRegRef = null;
  var versionBtn = document.getElementById("versionBtn");
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("./sw.js").then(function (reg) {
        swRegRef = reg;
        reg.addEventListener("updatefound", function () {
          var nw = reg.installing;
          if (!nw) return;
          nw.addEventListener("statechange", function () {
            if (nw.state === "installed" && navigator.serviceWorker.controller) {
              showUpdateBanner("ok", "检测到新版 iOS 客户端，已为您热更新", "点击此横幅或重新打开即可体验最新功能", 6000);
              if (versionBtn) versionBtn.classList.add("has-update");
            }
          });
        });
      }).catch(function () {});
    });
    var reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  }

  if (versionBtn) {
    versionBtn.addEventListener("click", function () {
      showToast("正在检查最新版本...");
      var swCheck = (swRegRef && swRegRef.update) ? swRegRef.update().catch(function () {}) : Promise.resolve();
      swCheck.then(function () {
        if (swRegRef && swRegRef.waiting) {
          showToast("发现新版本，正在为您热更新刷新...");
          setTimeout(function () { location.reload(); }, 600);
          return;
        }
        fetch("https://api.github.com/repos/chinabestdata/mobile/releases/latest", {
          headers: { "Accept": "application/vnd.github+json" }
        })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (rel) {
            var cur = String(CFG.APP_VERSION || "v1.2.2").replace(/^[vV]/, "");
            var latest = rel && rel.tag_name ? String(rel.tag_name).replace(/^[vV]/, "") : cur;
            var a = latest.split("."), b = cur.split(".");
            var newer = false;
            for (var i = 0; i < Math.max(a.length, b.length); i++) {
              var x = parseInt(a[i] || "0", 10) || 0, y = parseInt(b[i] || "0", 10) || 0;
              if (x !== y) { newer = x > y; break; }
            }
            if (newer) {
              versionBtn.classList.add("has-update");
              showToast("发现新版本 v" + latest + "，刷新页面即可自动同步");
            } else {
              showToast("当前已是最新版本 v" + cur);
            }
          })
          .catch(function () {
            showToast("当前版本 " + (CFG.APP_VERSION || "v1.2.2") + "（iOS 桌面版支持自动热更新）");
          });
      });
    });
  }

  applyTheme(state.theme);
  initTechCanvas();
  initIosInstallGuide();
  bootstrapLoad();
})();
