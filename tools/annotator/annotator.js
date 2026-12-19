/*!
 * 手机标注器（原生 JS，无依赖）
 *
 * 用法：页面在 </body> 前设置 window.__ANN_KEY，再引入本脚本：
 *   <script>window.__ANN_KEY='roco.xxx.ann.v1';</script>
 *   <script src="mobile-annotator.js"></script>
 *
 * 所有宽度（含桌面宽屏）统一使用这套悬浮标注工具：隐藏页面原顶栏/右侧列表，
 * 改用右下角悬浮按钮 + 底部抽屉，避免两套标注工具同时显示。
 */
(function () {
  'use strict';

  var KEY = window.__ANN_KEY || 'roco.ann.mobile.default';
  var SEND_URL = window.__ANN_SEND_URL || 'http://192.168.31.190:8788/annot';
  var embed = /(?:^|[?&])embed=1(?:&|$)/.test(location.search);
  var mobile = mobileViewport();
  var anns = [];
  var mode = false;
  var moveMode = false;
  var fineMode = true;
  var drawer = null;
  var drawerKind = '';
  var pending = null;
  var targetEl = null;
  var listTouch = null;
  var suppressListClick = false;
  var listPressTimer = null;
  var dragStart = null;
  var root = null;
  var pins = null;
  var raf = 0;
  var moveOutline = null;
  var moveBadge = null;
  var moveDrag = null;
  var suppressClick = false;
  var scrollLock = null;
  var twoFinger = null;
  var dialog = null;
  var floatState = { side: 'right', y: 0.62, collapsed: false };
  var fabPress = null;
  var suppressFabClick = false;
  var FLOAT_KEY = 'roco.ann.float.v1';
  var SETTINGS_KEY = 'roco.annot.settings.v1';
  var settings = { fineSelect: true, autoFocus: false, multiSelect: false, dragMove: true, showHints: true };
  var multiSel = [];
  var moveSnap = 2;

  function bridge() {
    try {
      var b = window.__ROCO_ANN_BRIDGE__;
      return b && typeof b === 'object' ? b : null;
    } catch (e) {}
    return null;
  }

  function anchorElement(el, sel) {
    var b = bridge();
    if (!b || typeof b.anchor !== 'function' || !el) return;
    try {
      var result = b.anchor(el, sel);
      if (result && typeof result.catch === 'function') result.catch(function () {});
    } catch (e) {}
  }

  function rehydrateBridge() {
    var b = bridge();
    if (!b || typeof b.rehydrate !== 'function') return;
    try {
      var result = b.rehydrate();
      if (result && typeof result.catch === 'function') result.catch(function () {});
    } catch (e) {}
  }

  try { anns = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { anns = []; }
  if (!Array.isArray(anns)) anns = [];
  anns.forEach(function (a) {
    if (!a.moves) a.moves = {};
    if ((a.dx || a.dy) && !a.moves[orientKey()]) a.moves[orientKey()] = { dx: a.dx || 0, dy: a.dy || 0 };
  });

  function orientKey() {
    return window.innerWidth > window.innerHeight ? 'l' : 'p';
  }

  function mobileViewport() {
    return true;
  }

  function syncDxDy() {
    anns.forEach(function (a) {
      var m = getMove(a);
      a.dx = m.dx;
      a.dy = m.dy;
    });
  }

  function save() {
    try {
      syncDxDy();
      localStorage.setItem(KEY, JSON.stringify(anns));
    } catch (e) {}
  }

  function annForSel(sel) {
    for (var i = 0; i < anns.length; i++) if (anns[i].sel === sel) return anns[i];
    return null;
  }

  function attrValue(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\a ');
  }

  function selectorFor(el) {
    if (!el || el.nodeType !== 1) return '';
    var ann = el.getAttribute('data-ann');
    if (ann) return '[data-ann="' + attrValue(ann) + '"]';
    var testid = el.getAttribute('data-testid');
    if (testid) return '[data-testid="' + attrValue(testid) + '"]';
    var parts = [];
    var node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      if (node !== el) {
        var parentAnn = node.getAttribute('data-ann');
        var parentTestid = node.getAttribute('data-testid');
        if (parentAnn) { parts.unshift('[data-ann="' + attrValue(parentAnn) + '"]'); break; }
        if (parentTestid) { parts.unshift('[data-testid="' + attrValue(parentTestid) + '"]'); break; }
      }
      if (node === document.body) { parts.unshift('body'); break; }
      var tag = node.tagName.toLowerCase();
      var index = 1;
      for (var sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
        if (sib.tagName === node.tagName) index++;
      }
      parts.unshift(tag + ':nth-of-type(' + index + ')');
      node = node.parentElement;
    }
    return parts.join(' > ');
  }

  function resolveSel(sel) {
    if (!sel) return null;
    try {
      var el = document.querySelector(sel);
      if (el) return el;
    } catch (e) {}
    try {
      return document.querySelector('[data-ann="' + cssEscape(sel) + '"]');
    } catch (e) {}
    return null;
  }

  function elForSel(sel) {
    return resolveSel(sel);
  }

  function hitElement(e) {
    var t = e && e.composedPath ? e.composedPath()[0] : (e && e.target);
    if (t && t.nodeType === 3) t = t.parentElement;
    if (!t && e && typeof e.clientX === 'number') t = document.elementFromPoint(e.clientX, e.clientY);
    return t && t.nodeType === 1 ? t : null;
  }

  function isSelectable(el) {
    return !!(el && el.nodeType === 1 && el !== document.body && el !== document.documentElement && !el.closest('#ma-root'));
  }

  function getMove(a) {
    var m = a && a.moves ? a.moves[orientKey()] : null;
    return m ? { dx: Number(m.dx) || 0, dy: Number(m.dy) || 0 } : { dx: 0, dy: 0 };
  }

  function setMove(a, dx, dy) {
    if (!a.moves) a.moves = {};
    if (!dx && !dy) delete a.moves[orientKey()];
    else a.moves[orientKey()] = { dx: dx, dy: dy };
  }

  function moveText(m) {
    var dx = Number(m && m.dx) || 0;
    var dy = Number(m && m.dy) || 0;
    var parts = [];
    if (dx > 0) parts.push('右移 ' + dx);
    if (dx < 0) parts.push('左移 ' + (-dx));
    if (dy > 0) parts.push('下移 ' + dy);
    if (dy < 0) parts.push('上移 ' + (-dy));
    return parts.join(' · ');
  }

  function applyMoveToEl(el, m) {
    if (!el) return;
    if (el.dataset.maBase == null) el.dataset.maBase = el.style.transform || '';
    var base = el.dataset.maBase === 'none' ? '' : el.dataset.maBase;
    var dx = Number(m && m.dx) || 0;
    var dy = Number(m && m.dy) || 0;
    el.style.transform = (base ? base + ' ' : '') + (dx || dy ? 'translate(' + dx + 'px,' + dy + 'px)' : '');
    el.classList.toggle('ma-moved', !!(dx || dy));
  }

  function applyAllMoves() {
    var stamped = {};
    document.querySelectorAll('[data-ma-moved-id]').forEach(function (el) {
      stamped[el.getAttribute('data-ma-moved-id')] = el;
    });
    var movedIds = {};
    anns.forEach(function (a) {
      var m = getMove(a);
      if (!m.dx && !m.dy) return;
      var el = stamped[a.id] || resolveSel(a.sel);
      if (!el) return;
      movedIds[a.id] = true;
      el.setAttribute('data-ma-moved-id', a.id);
      applyMoveToEl(el, m);
    });
    document.querySelectorAll('.ma-moved').forEach(function (el) {
      var id = el.getAttribute('data-ma-moved-id');
      if (!id || !movedIds[id]) {
        applyMoveToEl(el, { dx: 0, dy: 0 });
        if (id) el.removeAttribute('data-ma-moved-id');
      }
    });
  }

  function showMoveOutline(el, m) {
    if (!moveOutline || !el || !moveMode) return;
    var r = el.getBoundingClientRect();
    moveOutline.style.left = r.left + 'px';
    moveOutline.style.top = r.top + 'px';
    moveOutline.style.width = r.width + 'px';
    moveOutline.style.height = r.height + 'px';
    moveOutline.classList.add('on');
    var txt = moveText(m);
    moveBadge.textContent = txt ? '已移动 ' + txt : '拖动中…';
    moveBadge.style.left = Math.max(8, r.left) + 'px';
    moveBadge.style.top = Math.max(8, r.top - 28) + 'px';
    moveBadge.classList.add('on');
  }

  function hideMoveOutline() {
    if (moveOutline) moveOutline.classList.remove('on');
    if (moveBadge) moveBadge.classList.remove('on');
  }

  function lockScroll() {
    if (scrollLock) return;
    var root = document.documentElement;
    scrollLock = {
      html: root.style.overflow,
      body: document.body.style.overflow
    };
    root.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    document.body.classList.add('ma-move-lock');
  }

  function unlockScroll() {
    if (!scrollLock) return;
    document.documentElement.style.overflow = scrollLock.html;
    document.body.style.overflow = scrollLock.body;
    document.body.classList.remove('ma-move-lock');
    scrollLock = null;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  }

  function labelOf(el) {
    function textOf(node) {
      return (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
    }
    var titleEl = el.querySelector ? el.querySelector('[data-ann$="-title"]') : null;
    var t = titleEl ? textOf(titleEl) : textOf(el);
    var p = el.parentElement;
    if (!t) {
      while (!t && p && p !== document.body) {
        t = textOf(p);
        p = p.parentElement;
      }
    }
    if (!t) t = el.getAttribute('data-ann') || '元素';
    return t.length > 24 ? t.slice(0, 24) + '…' : t;
  }

  function elementLabel(el) {
    var text = labelOf(el);
    var tag = el.tagName ? el.tagName.toLowerCase() : 'element';
    return tag + '「' + text + '」';
  }

  /* -------- 页面上下文（2026-12-09）：导出时告诉 agent「标在哪一页」 -------- */

  function visibleEl(el) {
    return !!(el && el.getClientRects && el.getClientRects().length);
  }

  function cleanText(el) {
    if (!el) return '';
    var label = el.getAttribute && el.getAttribute('aria-label');
    var text = label || el.textContent || '';
    return String(text).replace(/\s+/g, ' ').trim();
  }

  /** 顶栏/入口会把角标数字拼进 textContent（「换蛋34」「蛋仓53」），这里去掉尾数。 */
  function stripBadge(text) {
    return String(text || '').replace(/\s*\d+\s*$/, '').trim();
  }

  function readTab() {
    var nav = document.querySelector('nav[data-tour="tab-nav"]');
    var current = nav ? nav.querySelector('[aria-current="page"]') : null;
    if (!current) current = document.querySelector('[aria-current="page"]');
    if (current && !current.closest('#ma-root')) return stripBadge(cleanText(current));
    var tab = document.querySelector('[role="tab"][aria-selected="true"]');
    if (tab && !tab.closest('#ma-root')) return stripBadge(cleanText(tab));
    return '';
  }

  function readView() {
    // 换蛋 → 蛋仓（egg-store 的二级 tab）
    var stockTab = document.querySelector('[data-testid="egg-store-tab-stock"][aria-pressed="true"]');
    if (stockTab) return '蛋仓';
    // 集市 → 我的货架 / 我的订单（页面标记比 aria 更稳）
    if (document.querySelector('[data-testid="shelf-filter"]')) return '货架';
    if (document.querySelector('[data-testid="order-filter"]')) return '订单';
    var marketTab = document.querySelector(
      '[data-testid="market-tab-browse"][aria-pressed="true"],[data-testid="market-tab-mine"][aria-pressed="true"],[data-testid="market-tab-orders"][aria-pressed="true"]'
    );
    if (marketTab) {
      var marketLabel = stripBadge(cleanText(marketTab));
      if (marketLabel === '我的货架') return '货架';
      if (marketLabel === '我的订单') return '订单';
      if (marketLabel === '集市') return '集市';
    }
    // 换蛋 → 计划收集 / 集市（egg-hub-nav 的二级 tab）
    var hubTab = document.querySelector('#egg-hub-nav [aria-pressed="true"]');
    if (hubTab) return stripBadge(cleanText(hubTab));
    // 通用兜底：只认已知视图名，避免把「跑图/战斗」这类开关当成页面
    var known = ['计划收集', '集市', '蛋仓', '货架', '订单', '我的货架', '我的订单'];
    var nodes = document.querySelectorAll('[aria-pressed="true"],[aria-selected="true"]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.closest('#ma-root')) continue;
      var text = stripBadge(cleanText(el));
      if (known.indexOf(text) >= 0) return text;
    }
    return '';
  }

  function readModal() {
    var nodes = document.querySelectorAll('[role="dialog"]');
    var top = null;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (!visibleEl(el) || el.closest('#ma-root') || el.closest('#ma-dialog')) continue;
      top = el; // 后出现的浮层在 DOM 里更靠后，按最上层取
    }
    if (!top) return null;
    var labelledby = top.getAttribute('aria-labelledby');
    if (labelledby) {
      var title = document.getElementById(labelledby);
      if (title) return cleanText(title);
    }
    var label = top.getAttribute('aria-label');
    if (label) return cleanText(label);
    var heading = top.querySelector('h1,h2,h3,[data-testid$="-title"]');
    return heading ? cleanText(heading) : '弹窗';
  }

  function pageContext() {
    return {
      nav: { tab: readTab(), view: readView(), modal: readModal() },
      url: location.href,
      path: location.pathname + location.search + location.hash,
      scrollY: Math.round(window.scrollY || document.documentElement.scrollTop || 0)
    };
  }

  function pageLabel(nav) {
    var parts = [];
    if (nav && nav.tab) parts.push(nav.tab);
    if (nav && nav.view) parts.push(nav.view);
    if (nav && nav.modal) parts.push('弹窗：' + nav.modal);
    return parts.join(' · ') || '未知页面';
  }

  function elementText(el) {
    if (!el) return '';
    return String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  }

  function elementRect(el) {
    if (!el || !el.getBoundingClientRect) return null;
    var r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  }

  /** 记录「保存这一刻」的页面上下文；新字段与 sel/label/note 平级。 */
  function applyContext(ann, el) {
    var ctx = pageContext();
    ann.nav = ctx.nav;
    ann.url = ctx.url;
    ann.path = ctx.path;
    ann.scrollY = ctx.scrollY;
    ann.text = elementText(el);
    ann.rect = elementRect(el);
    return ann;
  }

  function injectCSS() {
    if (!document.querySelector('link[data-ma-css]')) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'mobile-annotator.css';
      link.setAttribute('data-ma-css', '1');
      document.head.appendChild(link);
    }
    return;
    var css = [
      'body.mobile-ann .annbar,body.mobile-ann .topbar,body.mobile-ann .ann-side,body.mobile-ann .side{display:none!important}',
      'body.mobile-ann .ann-modal{display:none!important}',
      'body.mobile-ann .ann-shell{padding:0!important;display:block!important}',
      'body.mobile-ann .ann-center{display:block!important}',
      'body.mobile-ann .shell{height:100vh!important}',
      'body.mobile-ann .pin,body.mobile-ann .pop{display:none!important}',
      '#ma-fabs{position:fixed;right:12px;bottom:calc(82px + env(safe-area-inset-bottom));z-index:2147483000;display:flex;flex-direction:column;gap:8px;align-items:flex-end;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}',
      '#ma-fabs.ma-open{display:none}',
      '.ma-fab{min-height:38px;border:1px solid #cbd5e1;background:rgba(255,255,255,.97);color:#334155;border-radius:999px;padding:0 14px;font-size:12px;font-weight:600;box-shadow:0 4px 14px rgba(15,23,42,.16);display:inline-flex;align-items:center;gap:6px;font-family:inherit}',
      '.ma-fab.on{background:#059669;border-color:#059669;color:#fff}',
      '.ma-fab .ma-n{display:inline-flex;min-width:17px;height:17px;padding:0 4px;border-radius:9px;background:#2563eb;color:#fff;font-size:10px;line-height:17px;justify-content:center}',
      '#ma-drawer{position:fixed;left:0;right:0;bottom:0;z-index:2147483001;background:#fff;border-radius:16px 16px 0 0;box-shadow:0 -10px 30px rgba(15,23,42,.22);transform:translateY(110%);transition:transform .2s ease;max-height:45vh;display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;padding-bottom:env(safe-area-inset-bottom)}',
      '#ma-drawer.ma-show{transform:translateY(0)}',
      '#ma-grab{height:22px;flex:0 0 auto;display:flex;align-items:center;justify-content:center;touch-action:none}',
      '#ma-grab:before{content:"";width:42px;height:4px;border-radius:2px;background:#cbd5e1}',
      '#ma-head{display:flex;align-items:center;gap:8px;padding:0 14px 8px;flex:0 0 auto}',
      '#ma-head strong{font-size:12.5px;color:#0f172a;min-width:0;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '#ma-head button{min-height:26px;border:1px solid #e2e8f0;background:#fff;color:#64748b;border-radius:7px;padding:0 8px;font-size:11px;font-family:inherit}',
      '#ma-body{padding:0 14px 12px;overflow:auto;-webkit-overflow-scrolling:touch;min-height:0}',
      '#ma-compose textarea,#ma-export textarea{width:100%;box-sizing:border-box;border:1px solid #e2e8f0;border-radius:9px;padding:8px 9px;font-size:13px;line-height:1.55;font-family:inherit;resize:vertical;outline:none;color:#0f172a;background:#fff}',
      '#ma-compose textarea{min-height:78px;max-height:24vh}',
      '#ma-compose .ma-actions,#ma-export .ma-actions,#ma-body .ma-actions{display:flex;gap:7px;margin-top:8px}',
      '#ma-compose .ma-actions button,#ma-export .ma-actions button,#ma-body .ma-actions button{flex:1;min-height:34px;border:1px solid #e2e8f0;background:#fff;color:#475569;border-radius:8px;font-size:12px;font-family:inherit}',
      '#ma-compose .ma-actions .primary,#ma-export .ma-actions .primary,#ma-body .ma-actions .primary{background:#059669;border-color:#059669;color:#fff;font-weight:600}',
      '#ma-export textarea{min-height:120px;font-family:ui-monospace,Consolas,monospace;font-size:10.5px}',
      '.ma-list{padding-bottom:2px}',
      '.ma-item{border:1px solid #e2e8f0;border-radius:9px;padding:8px;margin-bottom:7px;background:#fff;touch-action:pan-y}',
      '.ma-item .ma-line{display:flex;align-items:center;gap:6px}',
      '.ma-item .ma-no{width:18px;height:18px;border-radius:9px;background:#2563eb;color:#fff;font-size:10px;line-height:18px;text-align:center;flex:0 0 auto}',
      '.ma-item .ma-label{flex:1;min-width:0;font-size:11.5px;color:#475569;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ma-item .ma-del{border:0;background:transparent;color:#be123c;font-size:11px;padding:2px 4px;font-family:inherit}',
      '.ma-item .ma-note{font-size:12px;color:#334155;line-height:1.6;margin-top:5px;white-space:pre-wrap;word-break:break-word}',
      '.ma-item .ma-hint{font-size:9.5px;color:#94a3b8;margin-top:4px}',
      '.ma-empty{text-align:center;color:#64748b;font-size:11.5px;line-height:1.8;padding:18px 8px}',
      '.ma-swipe{transform:translateX(0);transition:transform .16s ease}',
      '#ma-toast{position:fixed;left:50%;bottom:calc(140px + env(safe-area-inset-bottom));transform:translateX(-50%);background:rgba(15,23,42,.9);color:#fff;border-radius:999px;padding:6px 12px;font-size:11px;z-index:2147483002;opacity:0;pointer-events:none;transition:.18s;white-space:nowrap}',
      '#ma-toast.on{opacity:1}',
      '#ma-pins{position:fixed;inset:0;z-index:2147482999;pointer-events:none}',
      '.ma-pin{position:fixed;min-width:18px;height:18px;padding:0 4px;border-radius:9px;background:#2563eb;color:#fff;font-size:10.5px;line-height:18px;text-align:center;font-weight:700;box-shadow:0 2px 6px rgba(37,99,235,.35);pointer-events:auto;transform:translate(-50%,-50%)}',
      '@media (max-width:600px){body.mobile-ann .phone{width:100vw!important;max-width:390px!important;border-radius:0!important;min-height:100vh!important}}',
      '@media (max-width:340px){#ma-fabs{right:8px;bottom:calc(76px + env(safe-area-inset-bottom))}.ma-fab{min-height:36px;padding:0 11px;font-size:11px}}'
    ].join('');
    var st = document.createElement('style');
    st.id = 'ma-style';
    st.textContent = css;
    document.head.appendChild(st);
  }

  function ensureRoot() {
    if (root) return;
    injectCSS();
    root = document.createElement('div');
    root.id = 'ma-root';
    root.innerHTML =
      '<div id="ma-fabs">' +
        '<div id="ma-fab-panel">' +
          '<div class="ma-fab-list" id="ma-fab-list">' +
            '<button type="button" class="ma-fab" id="ma-mode">标注</button>' +
            '<button type="button" class="ma-fab" id="ma-list">列表 <span class="ma-n" id="ma-count">0</span></button>' +
            '<button type="button" class="ma-fab" id="ma-move">挪动</button>' +
            '<button type="button" class="ma-fab" id="ma-settings">设置</button>' +
          '</div>' +
          '<button type="button" id="ma-main" aria-expanded="false" aria-label="展开标注工具"><span id="ma-main-icon">✎</span><span id="ma-main-label">标注</span></button>' +
        '</div>' +
      '</div>' +
      '<div id="ma-pins"></div>' +
      '<div id="ma-multi-marks"></div>' +
      '<div id="ma-multi"></div>' +
      '<div id="ma-move-outline"></div>' +
      '<div id="ma-move-badge"></div>' +
      '<div id="ma-mask"></div>' +
      '<div id="ma-drawer" aria-hidden="true">' +
        '<div id="ma-grab"></div>' +
        '<div id="ma-head"><strong id="ma-title">标注</strong><button type="button" id="ma-parent" hidden>选中父级 ↑</button><button type="button" id="ma-close">收起</button></div>' +
        '<div id="ma-body"></div>' +
      '</div>' +
      '<div id="ma-toast"></div>';
    document.body.appendChild(root);
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'ma-dialog';
      dialog.setAttribute('aria-label', '标注工具');
      document.body.appendChild(dialog);
    }
    pins = document.getElementById('ma-pins');
    drawer = document.getElementById('ma-drawer');
    drawer.addEventListener('click', function (e) { e.stopPropagation(); });
    moveOutline = document.getElementById('ma-move-outline');
    moveBadge = document.getElementById('ma-move-badge');
    document.getElementById('ma-move').addEventListener('click', function () { toggleMove(); setExpanded(false, true); });
    document.getElementById('ma-mode').addEventListener('click', function () { toggleMode(); setExpanded(false, true); });
    document.getElementById('ma-parent').addEventListener('click', selectParent);
    document.getElementById('ma-list').addEventListener('click', function () { setExpanded(false, true); openList(); });
    document.getElementById('ma-settings').addEventListener('click', function () { setExpanded(false, true); openSettings(); });
    document.getElementById('ma-close').addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); closeDrawer(); });
    document.getElementById('ma-mask').addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); closeDrawer(); });
    document.getElementById('ma-main').addEventListener('click', function (e) { e.stopPropagation(); setExpanded(!document.getElementById('ma-fabs').classList.contains('ma-expanded')); });
    bindDrag();
    bindFabPosition();
    loadSettings();
    applySettings();
    loadFloatState();
    setExpanded(false, true);
    applyFloat();
    setTimeout(applyFloat, 0);
    requestAnimationFrame(applyFloat);
    updateCount();
  }

  function updateCount() {
    var el = document.getElementById('ma-count');
    if (el) el.textContent = String(anns.length);
    var modeEl = document.getElementById('ma-mode');
    if (modeEl) {
      modeEl.textContent = mode ? '结束标注' : '标注';
      modeEl.classList.toggle('on', mode);
    }
    var moveEl = document.getElementById('ma-move');
    if (moveEl) {
      moveEl.textContent = moveMode ? '结束挪动' : '挪动';
      moveEl.classList.toggle('on', moveMode);
    }
    var fineEl = document.getElementById('ma-fine');
    if (fineEl) {
      fineEl.textContent = fineMode ? '精细 ✓' : '精细';
      fineEl.classList.toggle('on', fineMode);
    }
    try {
      window.dispatchEvent(new CustomEvent('ma-count', { detail: { count: anns.length, mode: mode, move: moveMode, fine: fineMode } }));
    } catch (e) {}
  }

  function toggleFine() {
    fineMode = !fineMode;
    settings.fineSelect = fineMode;
    saveSettings();
    updateCount();
    toast(fineMode ? '精细选择：点最深元素 · 可选中父级' : '整块选择：优先 data-ann');
  }

  function loadSettings() {
    try {
      var saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        Object.keys(settings).forEach(function (key) {
          if (typeof saved[key] === 'boolean') settings[key] = saved[key];
        });
      }
    } catch (e) {}
  }

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
  }

  function applySettings() {
    fineMode = settings.fineSelect;
    var moveBtn = document.getElementById('ma-move');
    if (moveBtn) moveBtn.style.display = settings.dragMove ? '' : 'none';
    if (!settings.dragMove && moveMode) setMoveMode(false);
    if (!settings.multiSelect) clearMulti();
    document.body.classList.toggle('ma-hide-hints', !settings.showHints);
    updateCount();
    renderMulti();
  }

  function settingsRow(label, key, desc) {
    return '<div class="ma-setting-row"><div class="ma-setting-copy"><strong>' + label + '</strong><span>' + desc + '</span></div>' +
      '<button type="button" class="ma-switch ' + (settings[key] ? 'on' : '') + '" data-setting="' + key + '" data-ma-setting="' + key + '" role="switch" aria-checked="' + settings[key] + '"><span></span></button></div>';
  }

  function openSettings() {
    openDrawer('settings');
    document.getElementById('ma-title').textContent = '设置';
    document.getElementById('ma-body').innerHTML =
      '<div class="ma-settings">' +
        settingsRow('精细选择', 'fineSelect', '默认开 · 取最深元素，可选中父级') +
        settingsRow('自动聚焦', 'autoFocus', '默认关 · 点元素后不自动弹输入法') +
        settingsRow('多选模式', 'multiSelect', '默认关 · 点元素加入选择集，统一写批注') +
        settingsRow('挪动模式', 'dragMove', '默认开 · 显示「挪动」入口') +
        settingsRow('行内提示', 'showHints', '默认开 · 列表底部的小字说明') +
      '</div>';
    document.querySelectorAll('[data-setting]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var key = btn.getAttribute('data-setting');
        settings[key] = !settings[key];
        saveSettings();
        applySettings();
        btn.classList.toggle('on', settings[key]);
        btn.setAttribute('aria-checked', String(settings[key]));
        if (key === 'multiSelect' && settings[key]) toast('多选已开启 · 点「标注」后选元素');
      });
    });
  }

  function clearMulti() {
    multiSel.forEach(function (item) { if (item.el) { item.el.classList.remove('ma-multi-sel'); item.el.classList.remove('ma-selected'); } });
    multiSel = [];
    renderMulti();
  }

  function renderMulti() {
    var bar = document.getElementById('ma-multi');
    var marks = document.getElementById('ma-multi-marks');
    if (!bar || !marks) return;
    if (!settings.multiSelect || !multiSel.length || drawerKind) {
      bar.classList.remove('on');
      marks.innerHTML = '';
      return;
    }
    bar.classList.add('on');
    bar.innerHTML = '<div class="ma-multi-chips">' + multiSel.map(function (item, i) {
      return '<button type="button" class="ma-multi-chip" data-multi-remove="' + i + '"><b>' + (i + 1) + '</b>' + esc(item.label) + '</button>';
    }).join('') + '</div>' +
      '<div class="ma-multi-actions"><span class="ma-multi-count" data-ma-multi-count="' + multiSel.length + '">' + multiSel.length + '</span><button type="button" id="ma-multi-clear">清空</button><button type="button" class="primary" id="ma-multi-write">写批注</button></div>';
    bar.querySelectorAll('[data-multi-remove]').forEach(function (btn) {
      btn.addEventListener('click', function (e) { e.stopPropagation(); toggleMultiIndex(Number(btn.getAttribute('data-multi-remove'))); });
    });
    document.getElementById('ma-multi-clear').addEventListener('click', clearMulti);
    document.getElementById('ma-multi-write').addEventListener('click', composeMulti);
    renderMultiMarks();
  }

  function renderMultiMarks() {
    var marks = document.getElementById('ma-multi-marks');
    if (!marks) return;
    marks.innerHTML = '';
    if (!settings.multiSelect) return;
    multiSel.forEach(function (item, i) {
      var r = item.el && item.el.getBoundingClientRect();
      if (!r || r.bottom < 0 || r.top > window.innerHeight) return;
      var mark = document.createElement('div');
      mark.className = 'ma-multi-mark';
      mark.textContent = String(i + 1);
      mark.style.left = Math.max(6, r.left + 2) + 'px';
      mark.style.top = Math.max(6, r.top + 2) + 'px';
      marks.appendChild(mark);
    });
  }

  function toggleMultiIndex(index) {
    var item = multiSel[index];
    if (!item) return;
    if (item.el) { item.el.classList.remove('ma-multi-sel'); item.el.classList.remove('ma-selected'); }
    multiSel.splice(index, 1);
    multiSel.forEach(function (entry, i) { if (entry.el) { entry.el.classList.add('ma-multi-sel'); entry.el.classList.add('ma-selected'); } });
    renderMulti();
  }

  function toggleMulti(el) {
    var sel = selectorFor(el);
    var index = -1;
    for (var i = 0; i < multiSel.length; i++) if (multiSel[i].sel === sel) index = i;
    if (index >= 0) { toggleMultiIndex(index); return; }
    multiSel.push({ el: el, sel: sel, label: elementLabel(el) });
    el.classList.add('ma-multi-sel');
    el.classList.add('ma-selected');
    renderMulti();
  }

  function composeMulti() {
    if (!multiSel.length) return;
    openDrawer('compose');
    document.getElementById('ma-title').textContent = '多选 · ' + multiSel.length + ' 个元素';
    document.getElementById('ma-body').innerHTML =
      '<div id="ma-compose">' +
        '<div class="ma-selpath">' + esc(multiSel.map(function (item) { return item.label; }).join(' · ')) + '</div>' +
        '<textarea id="ma-note" placeholder="一条批注应用到以上 ' + multiSel.length + ' 个元素"></textarea>' +
        '<div class="ma-actions"><button type="button" id="ma-cancel">取消</button><button type="button" class="primary" id="ma-save">保存到 ' + multiSel.length + ' 个元素</button></div>' +
      '</div>';
    var ta = document.getElementById('ma-note');
    if (settings.autoFocus) ta.focus();
    document.getElementById('ma-cancel').addEventListener('click', closeDrawer);
    document.getElementById('ma-save').addEventListener('click', function () {
      var note = ta.value.trim();
      if (!note) { closeDrawer(); return; }
      var group = 'g' + Date.now() + Math.round(Math.random() * 1000);
      multiSel.forEach(function (item) {
        anchorElement(item.el, item.sel);
        var ann = {
          id: 'ma' + Date.now() + Math.round(Math.random() * 1000),
          n: anns.length + 1,
          sel: item.sel,
          label: item.label,
          note: note,
          group: group,
          moves: {}
        };
        applyContext(ann, item.el);
        anns.push(ann);
      });
      multiSel.forEach(function (item) { if (item.el) item.el.classList.remove('ma-multi-sel'); });
      multiSel = [];
      save();
      closeDrawer();
      updateCount();
      renderPins();
      renderMulti();
    });
  }

  function loadFloatState() {
    try {
      var saved = JSON.parse(localStorage.getItem(FLOAT_KEY) || 'null');
      if (saved && (saved.side === 'left' || saved.side === 'right')) {
        floatState.side = saved.side;
        floatState.y = Math.min(1, Math.max(0, Number(saved.y)));
        if (!isFinite(floatState.y)) floatState.y = 0.62;
        floatState.collapsed = !!saved.collapsed;
      }
    } catch (e) {}
  }

  function saveFloatState() {
    try { localStorage.setItem(FLOAT_KEY, JSON.stringify(floatState)); } catch (e) {}
  }

  function safeInset(side) {
    try {
      var probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;left:0;bottom:0;width:0;height:0;padding-bottom:env(safe-area-inset-bottom);';
      if (side === 'top') probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;padding-top:env(safe-area-inset-top);';
      document.body.appendChild(probe);
      var value = side === 'top' ? getComputedStyle(probe).paddingTop : getComputedStyle(probe).paddingBottom;
      probe.remove();
      return parseFloat(value) || 0;
    } catch (e) {}
    return 0;
  }

  function applyFloat() {
    var fabs = document.getElementById('ma-fabs');
    if (!fabs || !mobile) return;
    var expanded = fabs.classList.contains('ma-expanded');
    var width = expanded ? 104 : 44;
    var height = fabs.offsetHeight || (expanded ? 226 : 44);
    var collapsedH = 44;
    var safeTop = safeInset('top');
    var safeBottom = safeInset('bottom');
    var minTop = 8 + safeTop;
    var maxCollapsedTop = Math.max(minTop, window.innerHeight - collapsedH - 76 - safeBottom);
    var top = minTop + (maxCollapsedTop - minTop) * Math.min(1, Math.max(0, floatState.y));
    var desiredBottom = window.innerHeight - top - collapsedH;
    var maxBottom = Math.max(8, window.innerHeight - height - 8 - safeTop);
    var bottom = Math.min(maxBottom, Math.max(76 + safeBottom, desiredBottom));
    var left = floatState.side === 'left' ? 12 : window.innerWidth - width - 12;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    fabs.style.left = left + 'px';
    fabs.style.bottom = bottom + 'px';
    fabs.style.top = 'auto';
    fabs.style.right = 'auto';
    fabs.classList.toggle('ma-left', floatState.side === 'left');
  }

  function setExpanded(on, silent) {
    var fabs = document.getElementById('ma-fabs');
    if (!fabs) return;
    var expanded = !!on;
    fabs.classList.toggle('ma-expanded', expanded);
    var main = document.getElementById('ma-main');
    if (main) {
      main.setAttribute('aria-expanded', String(expanded));
      var icon = document.getElementById('ma-main-icon');
      var label = document.getElementById('ma-main-label');
      if (icon) icon.textContent = expanded ? '' : '✎';
      if (label) {
        label.textContent = expanded ? '收起 ▾' : '标注';
        label.style.display = expanded ? 'inline' : 'none';
      }
    }
    applyFloat();
    setTimeout(applyFloat, 200);
    if (!silent) {
      var t = document.getElementById('ma-toast');
      if (t) t.classList.remove('on');
    }
  }

  function bindFabPosition() {
    var fabs = document.getElementById('ma-fabs');
    if (!fabs) return;
    fabs.addEventListener('pointerdown', function (e) {
      if (e.button != null && e.button !== 0) return;
      var rect = fabs.getBoundingClientRect();
      fabPress = {
        x: e.clientX,
        y: e.clientY,
        pointerId: e.pointerId,
        startLeft: rect.left,
        startTop: rect.top,
        target: e.target.closest('button'),
        timer: setTimeout(function () {
          if (!fabPress) return;
          fabPress.dragging = true;
          suppressFabClick = true;
          fabs.classList.add('ma-dragging');
          try { fabs.setPointerCapture(fabPress.pointerId); } catch (err) {}
        }, 260)
      };
    });
    document.addEventListener('pointermove', function (e) {
      if (!fabPress) return;
      var dx = e.clientX - fabPress.x;
      var dy = e.clientY - fabPress.y;
      if (!fabPress.dragging) {
        if (Math.abs(dx) + Math.abs(dy) > 8) {
          clearTimeout(fabPress.timer);
          fabPress = null;
        }
        return;
      }
      e.preventDefault();
      if (Math.abs(dx) + Math.abs(dy) > 3) fabPress.moved = true;
      var fw = fabs.offsetWidth || 44;
      var fh = fabs.offsetHeight || 44;
      var minTop = 8 + safeInset('top');
      var maxTop = Math.max(minTop, window.innerHeight - fh - 76 - safeInset('bottom'));
      var left = Math.max(12, Math.min(fabPress.startLeft + dx, window.innerWidth - fw - 12));
      var top = Math.max(minTop, Math.min(fabPress.startTop + dy, maxTop));
      fabs.style.left = left + 'px';
      fabs.style.top = top + 'px';
      fabs.style.bottom = 'auto';
      fabPress.lastLeft = left;
      fabPress.lastTop = top;
    }, true);
    document.addEventListener('pointerup', function () {
      if (!fabPress) return;
      clearTimeout(fabPress.timer);
      if (fabPress.dragging) {
        var fabsW = fabs.offsetWidth || 44;
        var collapsedH = 44;
        var rect = fabs.getBoundingClientRect();
        var left = fabPress.lastLeft == null ? rect.left : fabPress.lastLeft;
        var bottom = window.innerHeight - rect.bottom;
        var collapsedTop = window.innerHeight - bottom - collapsedH;
        var minTop = 8 + safeInset('top');
        var maxTop = Math.max(minTop, window.innerHeight - collapsedH - 76 - safeInset('bottom'));
        floatState.side = left + fabsW / 2 < window.innerWidth / 2 ? 'left' : 'right';
        floatState.y = maxTop > minTop ? Math.min(1, Math.max(0, (collapsedTop - minTop) / (maxTop - minTop))) : 0.62;
        saveFloatState();
        fabs.classList.remove('ma-dragging');
        applyFloat();
        suppressFabClick = true;
        setTimeout(function () { suppressFabClick = false; }, 60);
      }
      fabPress = null;
    }, true);
    document.addEventListener('pointercancel', function () {
      if (!fabPress) return;
      clearTimeout(fabPress.timer);
      fabs.classList.remove('ma-dragging');
      fabPress = null;
      applyFloat();
    }, true);
    fabs.addEventListener('click', function (e) {
      if (suppressFabClick) {
        e.preventDefault();
        e.stopPropagation();
        if (e.stopImmediatePropagation) e.stopImmediatePropagation();
        suppressFabClick = false;
      }
    }, true);
  }

  function openDialog() {
    if (!dialog || !root) return;
    if (!dialog.open) {
      if (root.parentNode !== dialog) dialog.appendChild(root);
      try { dialog.showModal(); } catch (e) { if (root.parentNode === dialog) document.body.appendChild(root); }
    }
  }

  function closeDialog() {
    if (!dialog || !dialog.open) return;
    try { dialog.close(); } catch (e) {}
    if (root && root.parentNode === dialog) document.body.appendChild(root);
  }

  function toggleMode() {
    if (moveMode) setMoveMode(false);
    mode = !mode;
    document.body.classList.toggle('ma-mode', mode);
    updateCount();
    if (!mode) {
      closeDrawer();
      clearTarget();
    }
  }

  function toggleMove() {
    setMoveMode(!moveMode);
  }

  function setMoveMode(on) {
    moveMode = !!on;
    if (moveMode) {
      if (mode) { mode = false; document.body.classList.remove('ma-mode'); }
      closeDrawer();
      lockScroll();
      document.body.classList.add('ma-moving');
      hideMoveOutline();
      toast('单指拖动元素 · 双指滚动');
    } else {
      cancelMoveDrag();
      unlockScroll();
      document.body.classList.remove('ma-moving');
      hideMoveOutline();
    }
    updateCount();
  }

  function clearTarget() {
    if (targetEl) targetEl.classList.remove('ma-target');
    targetEl = null;
    pending = null;
    showParent(false);
  }

  function showParent(on) {
    var b = document.getElementById('ma-parent');
    if (!b) return;
    if (on) b.removeAttribute('hidden');
    else b.setAttribute('hidden', '');
  }

  function openDrawer(kind) {
    ensureRoot();
    openDialog();
    setExpanded(false, true);
    var t = document.getElementById('ma-toast');
    if (t) t.classList.remove('on');
    clearTimeout(toastTimer);
    drawerKind = kind;
    drawer.classList.remove('ma-compose', 'ma-list', 'ma-export', 'ma-settings');
    drawer.classList.add('ma-' + kind);
    drawer.classList.add('ma-show');
    drawer.setAttribute('aria-hidden', 'false');
    document.getElementById('ma-mask').classList.add('on');
    document.getElementById('ma-fabs').classList.add('ma-open');
    renderMulti();
  }

  function closeDrawer() {
    if (!drawer) return;
    drawer.classList.remove('ma-show', 'ma-compose', 'ma-list', 'ma-export');
    drawer.setAttribute('aria-hidden', 'true');
    document.getElementById('ma-mask').classList.remove('on');
    document.getElementById('ma-fabs').classList.remove('ma-open');
    drawerKind = '';
    clearTarget();
    closeDialog();
    applyFloat();
    renderMulti();
  }

  function compose() {
    openDrawer('compose');
    document.getElementById('ma-title').textContent = pending.label;
    showParent(!!pending.el);
    document.getElementById('ma-body').innerHTML =
      '<div id="ma-compose">' +
        '<div class="ma-selpath" id="ma-selpath">' + esc(pending.sel) + '</div>' +
        '<textarea id="ma-note" placeholder="要改什么？例如：这个按钮太靠下、这块文案不对、缺一个入口"></textarea>' +
        '<div class="ma-actions"><button type="button" id="ma-cancel">取消</button><button type="button" class="primary" id="ma-save">保存标注</button></div>' +
      '</div>';
    var ta = document.getElementById('ma-note');
    if (settings.autoFocus) ta.focus();
    document.getElementById('ma-cancel').addEventListener('click', closeDrawer);
    document.getElementById('ma-save').addEventListener('click', function () {
      var note = ta.value.trim();
      if (!note) { closeDrawer(); return; }
      anchorElement(pending.el, pending.sel);
      var ann = {
        id: 'ma' + Date.now() + Math.round(Math.random() * 1000),
        n: anns.length + 1,
        sel: pending.sel,
        label: pending.label,
        note: note,
        moves: {}
      };
      applyContext(ann, pending.el);
      anns.push(ann);
      save();
      closeDrawer();
      updateCount();
      renderPins();
    });
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) document.getElementById('ma-save').click();
    });
  }

  function selectParent() {
    var base = targetEl || (pending && pending.el) || null;
    if (!base) return;
    var parent = base.parentElement;
    if (!parent || parent === document.body || parent === document.documentElement) {
      toast('已经是最外层');
      return;
    }
    targetEl.classList.remove('ma-target');
    targetEl = parent;
    parent.classList.add('ma-target');
    pending = { el: parent, sel: selectorFor(parent), label: elementLabel(parent) };
    var title = document.getElementById('ma-title');
    if (title) title.textContent = pending.label;
    var path = document.getElementById('ma-selpath');
    if (path) path.textContent = pending.sel;
    showParent(true);
    toast('已选中父级：' + parent.tagName.toLowerCase());
  }

  function openList() {
    openDrawer('list');
    document.getElementById('ma-title').textContent = '标注列表 · ' + anns.length + ' 条';
    var body = document.getElementById('ma-body');
    if (!anns.length) {
      body.innerHTML = '<div class="ma-empty">还没有标注。<br>点「标注」后再点页面元素。</div>';
      return;
    }
    body.innerHTML = '<div class="ma-list">' + anns.map(function (a) {
      var mt = moveText(getMove(a));
      return '<div class="ma-item" data-ma-id="' + esc(a.id) + '">' +
        '<button type="button" class="ma-swipe-del" data-ma-swipe="' + esc(a.id) + '" aria-label="删除">删除</button>' +
        '<div class="ma-item-body">' +
          '<div class="ma-line"><span class="ma-no">' + a.n + '</span><span class="ma-label">' + esc(a.label) + '</span><button type="button" class="ma-del" data-ma-del="' + esc(a.id) + '">删除</button></div>' +
          '<div class="ma-note">' + esc(a.note || '（仅位移，未写备注）') + '</div>' +
          (mt ? '<div class="ma-move-row"><span>→ ' + mt + '</span><button type="button" class="ma-reset" data-ma-reset="' + esc(a.id) + '">重置位移</button></div>' : '') +
          '<div class="ma-hint">点一下定位 · 左滑删除</div>' +
        '</div>' +
      '</div>';
    }).join('') + '</div>' +
      '<div class="ma-actions"><button type="button" class="danger" id="ma-clear-moves">清空挪动并复位</button><button type="button" class="primary" id="ma-export-open">导出标注</button></div>';
    document.getElementById('ma-export-open').addEventListener('click', openExport);
    document.getElementById('ma-clear-moves').addEventListener('click', clearOrientationMoves);
    body.querySelectorAll('[data-ma-reset]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        resetMove(b.getAttribute('data-ma-reset'));
      });
    });
    body.querySelectorAll('[data-ma-del]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        removeAnn(b.getAttribute('data-ma-del'));
      });
    });
    body.querySelectorAll('[data-ma-swipe]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        removeAnn(b.getAttribute('data-ma-swipe'));
      });
    });
    body.querySelectorAll('.ma-item').forEach(function (item) {
      item.addEventListener('click', function (e) {
        if (suppressListClick) { suppressListClick = false; return; }
        if (e.target.closest('[data-ma-del]') || e.target.closest('[data-ma-reset]') || e.target.closest('[data-ma-swipe]')) return;
        locate(item.getAttribute('data-ma-id'));
      });
      item.addEventListener('touchstart', function (e) {
        var t = e.touches[0];
        listTouch = { id: item.getAttribute('data-ma-id'), x: t.clientX, y: t.clientY, dx: 0, dy: 0, axis: '' };
        item.classList.add('ma-swiping');
        clearTimeout(listPressTimer);
        listPressTimer = setTimeout(function () {
          if (!listTouch || listTouch.axis === 'y') return;
          item.classList.add('ma-longpressed');
          item.querySelector('.ma-item-body').style.transform = 'translateX(-88px)';
          suppressListClick = true;
        }, 400);
      }, { passive: true });
      item.addEventListener('touchmove', function (e) {
        if (!listTouch || !e.touches[0]) return;
        if (item.classList.contains('ma-longpressed')) return;
        var t = e.touches[0];
        var dx = t.clientX - listTouch.x;
        var dy = t.clientY - listTouch.y;
        listTouch.dx = dx;
        listTouch.dy = dy;
        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) clearTimeout(listPressTimer);
        if (!listTouch.axis && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
          listTouch.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        }
        if (listTouch.axis !== 'x') return;
        e.preventDefault();
        if (dx <= 0) {
          var bodyEl = item.querySelector('.ma-item-body');
          bodyEl.style.transform = 'translateX(' + Math.max(-88, dx) + 'px)';
        }
      }, { passive: false });
      item.addEventListener('touchend', function (e) {
        clearTimeout(listPressTimer);
        if (!listTouch) return;
        var dx = listTouch.dx, axis = listTouch.axis, id = listTouch.id;
        listTouch = null;
        item.classList.remove('ma-swiping');
        var bodyEl = item.querySelector('.ma-item-body');
        if (axis === 'x' && dx < -6) suppressListClick = true;
        if (item.classList.contains('ma-longpressed')) {
          if (e && e.preventDefault) e.preventDefault();
          if (bodyEl) bodyEl.style.transform = 'translateX(-88px)';
          return;
        }
        if (axis === 'x' && dx <= -22) {
          bodyEl.style.transform = 'translateX(-88px)';
          item.classList.add('ma-deleting');
          setTimeout(function () { removeAnn(id); }, 140);
        } else if (bodyEl) {
          bodyEl.style.transform = 'translateX(0)';
        }
      });
      item.addEventListener('touchcancel', function () {
        listTouch = null;
        item.classList.remove('ma-swiping');
        var bodyEl = item.querySelector('.ma-item-body');
        if (bodyEl) bodyEl.style.transform = 'translateX(0)';
      });
    });
  }

  function removeAnn(id, quiet) {
    anns = anns.filter(function (a) { return a.id !== id; });
    anns.forEach(function (a, i) { a.n = i + 1; });
    save();
    applyAllMoves();
    hideMoveOutline();
    updateCount();
    renderPins();
    if (drawerKind === 'list') openList();
    if (!quiet) toast('已删除');
  }

  function hasAnyMove(a) {
    return !!(a.moves && ((a.moves.p && (a.moves.p.dx || a.moves.p.dy)) || (a.moves.l && (a.moves.l.dx || a.moves.l.dy))));
  }

  function resetMove(id) {
    var a = anns.find(function (x) { return x.id === id; });
    if (!a) return;
    var sel = a.sel;
    anns.forEach(function (x) { if (x.sel === sel) setMove(x, 0, 0); });
    var before = anns.length;
    anns = anns.filter(function (x) { return !!x.note || hasAnyMove(x); });
    anns.forEach(function (a, i) { a.n = i + 1; });
    save();
    applyAllMoves();
    hideMoveOutline();
    updateCount();
    renderPins();
    if (drawerKind === 'list') openList();
    toast('已复位 ' + (before - anns.length || 1) + ' 个元素');
  }

  function clearOrientationMoves() {
    var key = orientKey();
    var count = 0;
    anns.forEach(function (a) {
      var m = a.moves && a.moves[key];
      if (m && (m.dx || m.dy)) count++;
      if (a.moves) delete a.moves[key];
    });
    anns = anns.filter(function (a) { return !!a.note || hasAnyMove(a); });
    anns.forEach(function (a, i) { a.n = i + 1; });
    save();
    applyAllMoves();
    hideMoveOutline();
    updateCount();
    renderPins();
    if (drawerKind === 'list') openList();
    toast('已复位 ' + count + ' 个元素');
  }

  function locate(id) {
    var a = anns.find(function (x) { return x.id === id; });
    if (!a) return;
    var el = resolveSel(a.sel);
    if (!el) return;
    closeDrawer();
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('ma-target');
    setTimeout(function () { el.classList.remove('ma-target'); }, 1800);
  }

  function openExport() {
    openDrawer('export');
    document.getElementById('ma-title').textContent = '导出标注';
    var orient = orientKey();
    var current = pageContext();
    var currentLabel = pageLabel(current.nav);
    var exportAnns = anns.map(function (a) {
      var m = getMove(a);
      var row = {
        id: a.id,
        n: a.n,
        sel: a.sel,
        label: a.label,
        note: a.note || '',
        dx: m.dx,
        dy: m.dy,
        orient: orient,
        moves: {
          p: a.moves && a.moves.p ? { dx: a.moves.p.dx || 0, dy: a.moves.p.dy || 0 } : { dx: 0, dy: 0 },
          l: a.moves && a.moves.l ? { dx: a.moves.l.dx || 0, dy: a.moves.l.dy || 0 } : { dx: 0, dy: 0 }
        }
      };
      if (a.group) row.group = a.group;
      var liveEl = null;
      try { liveEl = resolveSel(a.sel); } catch (e) {}
      // 新字段与 sel/label/note 平级；老标注没有记录时按当前页/元素兜底
      row.nav = a.nav || (liveEl ? current.nav : null);
      row.url = a.url || current.url;
      row.path = a.path || current.path;
      row.scrollY = typeof a.scrollY === 'number' ? a.scrollY : current.scrollY;
      row.text = a.text || elementText(liveEl);
      row.rect = a.rect || elementRect(liveEl);
      return row;
    });
    var text = '当前页面：' + currentLabel + '\n\n' + (exportAnns.length ? exportAnns.map(function (a) {
      var mt = moveText({ dx: a.dx, dy: a.dy });
      var page = a.nav ? pageLabel(a.nav) : '未知页面';
      return a.n + '. [' + page + '] 块：' + a.label + (mt ? ' → ' + mt : '') + '，备注：' + (a.note || '（无）');
    }).join('\n') : '（还没有标注）');
    var json = JSON.stringify({ page: currentLabel, url: current.url, path: current.path, nav: current.nav, scrollY: current.scrollY, width: window.innerWidth, height: window.innerHeight, orient: orient, anns: exportAnns }, null, 2);
    document.getElementById('ma-body').innerHTML =
      '<div id="ma-export">' +
        '<div id="ma-page-hint" style="margin:0 0 6px;font-size:12px;color:#475569;line-height:1.4">当前页面：' + esc(currentLabel) + '</div>' +
        '<textarea id="ma-export-text" readonly></textarea>' +
        '<div class="ma-actions"><button type="button" id="ma-copy">复制</button><button type="button" id="ma-send">发送到本机</button><button type="button" class="primary" id="ma-export-close">关闭</button></div>' +
      '</div>';
    var ta = document.getElementById('ma-export-text');
    ta.value = text + '\n\n----- JSON -----\n' + json;
    document.getElementById('ma-export-close').addEventListener('click', closeDrawer);
    var copyBtn = document.getElementById('ma-copy');
    copyBtn.addEventListener('click', function () {
      copyWithFeedback(ta.value, copyBtn, ta);
    });
    var sendBtn = document.getElementById('ma-send');
    sendBtn.addEventListener('click', function () {
      var ctx = pageContext();
      var raw = '';
      try { raw = localStorage.getItem(KEY) || ''; } catch (e) {}
      var payloadAnns;
      try { payloadAnns = JSON.parse(raw || '[]'); } catch (e) { payloadAnns = raw; }
      var scr = window.screen || {};
      var payload = {
        page: currentLabel,
        url: ctx.url,
        path: ctx.path,
        nav: ctx.nav,
        scrollY: ctx.scrollY,
        width: window.innerWidth,
        height: window.innerHeight,
        orient: orient,
        ua: navigator.userAgent,
        screen: {
          width: scr.width,
          height: scr.height,
          availWidth: scr.availWidth,
          availHeight: scr.availHeight,
          colorDepth: scr.colorDepth,
          pixelRatio: window.devicePixelRatio || 1
        },
        anns: payloadAnns
      };
      function failed() {
        buttonFeedback(sendBtn, '失败', 'ma-failed');
        toast('发送失败，请重试');
      }
      try {
        fetch(SEND_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          buttonFeedback(sendBtn, '已发送 ✓', 'ma-sent');
          toast('已发送到本机');
        }).catch(failed);
      } catch (e) {
        failed();
      }
    });
  }

  function buttonFeedback(btn, label, cls) {
    if (!btn) return;
    if (!btn.dataset.maLabel) btn.dataset.maLabel = btn.textContent;
    btn.textContent = label;
    btn.classList.add(cls);
    clearTimeout(btn._maTimer);
    btn._maTimer = setTimeout(function () {
      btn.textContent = btn.dataset.maLabel || '复制';
      btn.classList.remove(cls);
    }, 2000);
  }

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyWithFeedback(text, btn, selectEl) {
    var done = false;
    function success() {
      if (done) return;
      done = true;
      buttonFeedback(btn, '已复制 ✓', 'ma-copied');
      toast('已复制');
    }
    function manual() {
      if (done) return;
      done = true;
      if (selectEl) {
        selectEl.focus();
        selectEl.select();
        try { selectEl.setSelectionRange(0, selectEl.value.length); } catch (e) {}
      }
      buttonFeedback(btn, '请手动复制', 'ma-failed');
      toast('自动复制失败，请按 Ctrl+C / 长按复制');
    }
    function fallback() {
      if (legacyCopy(text)) success();
      else manual();
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(success, fallback);
      } else {
        fallback();
      }
    } catch (e) {
      fallback();
    }
  }

  function bindDrag() {
    var grab = document.getElementById('ma-grab');
    grab.addEventListener('touchstart', function (e) {
      dragStart = e.touches[0].clientY;
      drawer.style.transition = 'none';
    }, { passive: true });
    grab.addEventListener('touchmove', function (e) {
      if (dragStart == null) return;
      var dy = Math.max(0, e.touches[0].clientY - dragStart);
      drawer.style.transform = 'translateY(' + dy + 'px)';
    }, { passive: true });
    grab.addEventListener('touchend', function () {
      if (dragStart == null) return;
      var dy = parseInt((drawer.style.transform.match(/translateY\((\d+)px\)/) || [0, 0])[1], 10);
      drawer.style.transition = '';
      drawer.style.transform = '';
      dragStart = null;
      if (dy > 70) closeDrawer();
    });
  }

  function makeMoveEntry(el, forcedSel) {
    var sel = forcedSel || selectorFor(el);
    var a = annForSel(sel);
    if (a) {
      if (!a.nav) applyContext(a, el);
      return a;
    }
    a = {
      id: 'ma' + Date.now() + Math.round(Math.random() * 1000),
      n: anns.length + 1,
      sel: sel,
      label: elementLabel(el),
      note: '',
      moves: {}
    };
    applyContext(a, el);
    anns.push(a);
    return a;
  }

  function onPointerDown(e) {
    if (!moveMode) return;
    if (e.target.closest('#ma-root')) return;
    if (e.button != null && e.button !== 0) return;
    var hit = hitElement(e);
    if (!hit) return;
    var el = fineMode ? hit : (hit.closest('[data-ann]') || hit);
    if (!isSelectable(el)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    var sel = selectorFor(el);
    var a = annForSel(sel);
    var m = a ? getMove(a) : { dx: 0, dy: 0 };
    if (targetEl && targetEl !== el) targetEl.classList.remove('ma-target');
    targetEl = el;
    el.classList.add('ma-target');
    pending = { el: el, sel: sel, label: elementLabel(el) };
    moveDrag = {
      el: el,
      sel: sel,
      startX: e.clientX,
      startY: e.clientY,
      baseX: m.dx,
      baseY: m.dy,
      curX: m.dx,
      curY: m.dy,
      pointerId: e.pointerId
    };
    try { el.setPointerCapture(e.pointerId); } catch (err) {}
    document.body.classList.add('ma-dragging');
    el.classList.add('ma-dragging');
    showMoveOutline(el, m);
  }

  function onPointerMove(e) {
    if (!moveDrag) return;
    if (moveDrag.pointerId != null && e.pointerId !== moveDrag.pointerId) return;
    e.preventDefault();
    moveDrag.curX = moveDrag.baseX + Math.round(e.clientX - moveDrag.startX);
    moveDrag.curY = moveDrag.baseY + Math.round(e.clientY - moveDrag.startY);
    applyMoveToEl(moveDrag.el, { dx: moveDrag.curX, dy: moveDrag.curY });
    showMoveOutline(moveDrag.el, { dx: moveDrag.curX, dy: moveDrag.curY });
  }

  function onPointerUp(e) {
    if (!moveDrag) return;
    if (moveDrag.pointerId != null && e.pointerId !== moveDrag.pointerId) return;
    var d = moveDrag;
    var dx = Math.round(d.curX / moveSnap) * moveSnap;
    var dy = Math.round(d.curY / moveSnap) * moveSnap;
    if (dx === d.baseX && dy === d.baseY && !annForSel(d.sel)) {
      cancelMoveDrag();
      return;
    }
    var a = makeMoveEntry(d.el, d.sel);
    d.el.setAttribute('data-ma-moved-id', a.id);
    anchorElement(d.el, d.sel);
    setMove(a, dx, dy);
    save();
    applyAllMoves();
    updateCount();
    showMoveOutline(d.el, { dx: dx, dy: dy });
    d.el.classList.remove('ma-dragging');
    document.body.classList.remove('ma-dragging');
    moveDrag = null;
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 350);
  }

  function cancelMoveDrag() {
    if (!moveDrag) return;
    applyMoveToEl(moveDrag.el, { dx: moveDrag.baseX, dy: moveDrag.baseY });
    moveDrag.el.classList.remove('ma-dragging');
    document.body.classList.remove('ma-dragging');
    moveDrag = null;
  }

  function findScrollable(node) {
    var p = node;
    while (p && p !== document.body && p !== document.documentElement) {
      var st = window.getComputedStyle(p);
      if (/(auto|scroll)/.test(st.overflowY) && p.scrollHeight > p.clientHeight + 2) return p;
      p = p.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  function onTouchStart(e) {
    if (!moveMode) return;
    if (e.touches.length >= 2) {
      cancelMoveDrag();
      var t0 = e.touches[0], t1 = e.touches[1];
      twoFinger = {
        y: (t0.clientY + t1.clientY) / 2,
        x: (t0.clientX + t1.clientX) / 2,
        target: findScrollable(e.target)
      };
      try { e.preventDefault(); } catch (err) {}
      hideMoveOutline();
    }
  }

  function onTouchMove(e) {
    if (!moveMode || !twoFinger || e.touches.length < 2) return;
    e.preventDefault();
    var t0 = e.touches[0], t1 = e.touches[1];
    var y = (t0.clientY + t1.clientY) / 2;
    var x = (t0.clientX + t1.clientX) / 2;
    var dy = y - twoFinger.y;
    var dx = x - twoFinger.x;
    twoFinger.y = y;
    twoFinger.x = x;
    var t = twoFinger.target;
    if (t) {
      t.scrollTop += -dy;
      t.scrollLeft += -dx;
    }
  }

  function onTouchEnd(e) {
    if (twoFinger && e.touches.length < 2) twoFinger = null;
  }

  function onClickMove(e) {
    if (!moveMode && !suppressClick) return;
    if (e.target.closest('#ma-root')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    suppressClick = false;
  }

  function cssEscape(s) {
    return String(s).replace(/["\\]/g, '\\$&');
  }

  function updatePins() {
    if (!pins || !mobile) return;
    pins.innerHTML = '';
    anns.forEach(function (a) {
      var el = resolveSel(a.sel);
      if (!el) return;
      var r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) return;
      var pin = document.createElement('div');
      pin.className = 'ma-pin';
      pin.textContent = a.n;
      pin.style.left = (r.left + 6) + 'px';
      pin.style.top = (r.top + 6) + 'px';
      pin.addEventListener('click', function (e) { e.stopPropagation(); openList(); });
      pins.appendChild(pin);
    });
  }

  function renderPins() {
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(function () { raf = 0; updatePins(); renderMultiMarks(); });
  }

  var toastTimer = null;
  function toast(text) {
    var el = document.getElementById('ma-toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 1500);
  }

  function onClick(e) {
    if (!mode) return;
    if (e.target.closest('#ma-root')) return;
    var hit = hitElement(e);
    if (!hit) return;
    if (e.shiftKey && targetEl) {
      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      selectParent();
      return;
    }
    var el = fineMode ? hit : (hit.closest('[data-ann]') || hit);
    if (!isSelectable(el)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    if (settings.multiSelect) {
      toggleMulti(el);
      return;
    }
    clearTarget();
    targetEl = el;
    el.classList.add('ma-target');
    pending = { el: el, sel: selectorFor(el), label: elementLabel(el) };
    compose();
  }

  function init() {
    document.body.classList.add('mobile-ann');
    if (embed) document.body.classList.add('ma-embed');
    ensureRoot();
    updateCount();
    rehydrateBridge();
    applyAllMoves();
    renderPins();
    document.addEventListener('click', onClick, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', onPointerUp, true);
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: false });
    document.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
    document.addEventListener('touchend', onTouchEnd, true);
    document.addEventListener('click', onClickMove, true);
    document.addEventListener('scroll', renderPins, true);
    window.addEventListener('resize', function () {
      applyAllMoves();
      hideMoveOutline();
      if (anns.length) save();
      if (drawerKind === 'list') openList();
    });
    window.addEventListener('resize', renderPins);
    window.addEventListener('orientationchange', function () {
      applyAllMoves();
      hideMoveOutline();
      if (anns.length) save();
      if (drawerKind === 'list') openList();
    });
    window.addEventListener('orientationchange', renderPins);
    setInterval(function () { if (mobile) renderPins(); }, 1200);
  }

  window.MobileAnnotator = {
    toggleMode: function () { toggleMode(); return mode; },
    setMode: function (on) { if (!!on !== mode) toggleMode(); return mode; },
    toggleMove: function () { toggleMove(); return moveMode; },
    setMove: function (on) { if (!!on !== moveMode) toggleMove(); return moveMode; },
    clearOrientationMoves: clearOrientationMoves,
    applyAllMoves: applyAllMoves,
    openList: openList,
    openExport: openExport,
    close: closeDrawer,
    count: function () { return anns.length; },
    isMode: function () { return mode; },
    isMove: function () { return moveMode; }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
