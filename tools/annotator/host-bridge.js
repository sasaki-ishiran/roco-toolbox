/*!
 * 测试站注入胶水（S22，2026-12-06）
 *
 * 只做四件事，不改 S10 的标注交互、不整体改写页面：
 *   1. 把 S10 的 mobile-annotator.css 指到根路径（SPA 子路由下相对路径会 404）；
 *   2. 不再给全页元素预打 data-ann —— 只在「真的被标注」时给那一个元素补锚点，
 *      并把「选择器 → data-ann」记在本机，刷新 / 重渲染后按记录补回去；
 *   3. 兼容旧标注：以前按 data-testid 存下的标注，只为那些元素补 data-ann；
 *   4. 真页面横竖屏：requestFullscreen() + screen.orientation.lock()，
 *      不支持时提示「请手动旋转手机」（按钮挂在 S10 抽屉标题栏里）。
 *
 * 给 S10 的接口（window.__ROCO_ANN_BRIDGE__）：
 *   selectorOf(el)                 稳定 CSS 路径（优先 data-testid / data-ann 祖先 + 子级 nth-of-type）
 *   anchor(el[, selector])         保存时调用：补唯一 data-ann 并持久化，返回 { selector, ann }
 *   rehydrate()                    刷新/重渲染后按记录把 data-ann 补回去
 *   anchors()                      当前本机记录
 *
 * S10 更新 mobile-annotator.js 后，只需要替换 tools/annotator/annotator.js，
 * 本文件不用动；storage key 单独用 roco.annot.test.v1，不和原型页混。
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'roco.annot.test.v1';
  var ANCHORS_KEY = 'roco.annot.anchors.v1';
  var CSS_HREF = '/mobile-annotator.css';
  var toastTimer = null;

  // 注入在模块里执行，S10 的脚本要读 window.__ANN_KEY 决定 localStorage 键，必须先设
  window.__ANN_KEY = STORAGE_KEY;

  function pageKey() {
    try {
      return location.pathname + location.search;
    } catch (e) {
      return '';
    }
  }

  function cssEscape(value) {
    return String(value).replace(/["\\]/g, '\\$&');
  }

  /* -------- 1. 样式：只往 <head> 插一个 link，不动页面 CSS -------- */
  try {
    if (document.head && !document.querySelector('link[data-ma-css]')) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = CSS_HREF;
      link.setAttribute('data-ma-css', '1');
      document.head.appendChild(link);
    }
  } catch (e) {}

  /* -------- 2. 选择器 / 锚点（只为被标注过的元素补 data-ann） -------- */
  var anchors = loadAnchors();

  function loadAnchors() {
    try {
      var list = JSON.parse(localStorage.getItem(ANCHORS_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function saveAnchors() {
    try {
      localStorage.setItem(ANCHORS_KEY, JSON.stringify(anchors));
    } catch (e) {}
  }

  /** 子级路径的一段：同级同标签只有一个时用 tag，否则 tag:nth-of-type(n)。 */
  function stepOf(node) {
    var tag = node.tagName.toLowerCase();
    var parent = node.parentElement;
    if (!parent) return tag;
    var same = [];
    for (var i = 0; i < parent.children.length; i++) {
      if (parent.children[i].tagName === node.tagName) same.push(parent.children[i]);
    }
    return same.length <= 1 ? tag : tag + ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
  }

  /**
   * 稳定 CSS 路径：优先用最近的 data-ann / data-testid 祖先做基准，
   * 往下用 tag（必要时 nth-of-type）拼子级。同一份页面刷新后仍然有效。
   */
  function selectorOf(el) {
    if (!el || el.nodeType !== 1) return '';
    var ownAnn = el.getAttribute('data-ann');
    if (ownAnn) return '[data-ann="' + cssEscape(ownAnn) + '"]';
    var ownTest = el.getAttribute('data-testid');
    if (ownTest) return '[data-testid="' + cssEscape(ownTest) + '"]';

    var base = null;
    var baseEl = null;
    var cursor = el.parentElement;
    var guard = 0;
    while (cursor && cursor !== document.body && guard++ < 20) {
      var test = cursor.getAttribute('data-testid');
      var ann = cursor.getAttribute('data-ann');
      if (test) {
        base = '[data-testid="' + cssEscape(test) + '"]';
        baseEl = cursor;
        break;
      }
      if (ann) {
        base = '[data-ann="' + cssEscape(ann) + '"]';
        baseEl = cursor;
        break;
      }
      cursor = cursor.parentElement;
    }

    var steps = [];
    var node = el;
    var depth = 0;
    while (node && node !== baseEl && node.nodeType === 1 && depth++ < 16) {
      steps.unshift(stepOf(node));
      node = node.parentElement;
    }
    if (!baseEl) return steps.join(' > ');
    return base + ' > ' + steps.join(' > ');
  }

  /** 稳定短 id：选择器 → 36 进制 FNV-1a，刷新后仍是同一个。 */
  function anchorId(selector) {
    var hash = 2166136261;
    for (var i = 0; i < selector.length; i++) {
      hash ^= selector.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return 'sel' + (hash >>> 0).toString(36);
  }

  function findRecord(selector) {
    for (var i = 0; i < anchors.length; i++) {
      if (anchors[i].page === pageKey() && anchors[i].selector === selector) return anchors[i];
    }
    return null;
  }

  /** 保存时调用：给这个元素补唯一 data-ann，并把映射记进本机。 */
  function ensureAnchor(el, selector) {
    if (!el || el.nodeType !== 1) return null;
    var sel = selector || selectorOf(el);
    if (!sel) return null;
    var record = findRecord(sel);
    var id = record ? record.ann : anchorId(sel);
    if (!el.hasAttribute('data-ann')) el.setAttribute('data-ann', id);
    if (!record) {
      anchors.push({
        page: pageKey(),
        selector: sel,
        ann: el.getAttribute('data-ann'),
        at: new Date().toISOString(),
      });
      saveAnchors();
    }
    return { selector: sel, ann: el.getAttribute('data-ann') };
  }

  /** 刷新 / 重渲染后按记录把 data-ann 补回去；只碰记录里的元素。 */
  function rehydrate() {
    var page = pageKey();
    var hit = 0;
    anchors.forEach(function (record) {
      if (record.page !== page) return;
      var el = null;
      try {
        el = document.querySelector(record.selector);
      } catch (e) {
        return;
      }
      if (!el) return;
      if (!el.hasAttribute('data-ann')) el.setAttribute('data-ann', record.ann);
      hit++;
    });
    return hit;
  }

  /**
   * 旧标注兼容：升级前 S10 按 data-testid 的值存过 sel，那些元素只为它们补一次
   * data-ann（不是全页映射），升级后旧列表还能定位。
   */
  function migrateLegacyAnnotations() {
    try {
      var saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      if (!Array.isArray(saved)) return 0;
      var hit = 0;
      saved.forEach(function (item) {
        if (!item || !item.sel) return;
        var el = document.querySelector('[data-testid="' + cssEscape(item.sel) + '"]');
        if (!el || el.hasAttribute('data-ann')) return;
        el.setAttribute('data-ann', item.sel);
        hit++;
      });
      return hit;
    } catch (e) {
      return 0;
    }
  }

  function scheduleRestore() {
    if (!window.document || !window.document.body) return;
    var page = pageKey();
    var hasAnchors = anchors.some(function (record) { return record.page === page; });
    if (!hasAnchors) {
      migrateLegacyAnnotations();
      return;
    }
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(function () {
      rehydrate();
      migrateLegacyAnnotations();
    }, 120);
  }

  var restoreTimer = 0;

  try {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', scheduleRestore);
    } else {
      scheduleRestore();
    }
    new MutationObserver(scheduleRestore).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('popstate', scheduleRestore);
    ['pushState', 'replaceState'].forEach(function (name) {
      var original = history[name];
      if (typeof original !== 'function') return;
      history[name] = function () {
        var result = original.apply(this, arguments);
        setTimeout(scheduleRestore, 0);
        return result;
      };
    });
  } catch (e) {}

  window.__ROCO_ANN_BRIDGE__ = {
    version: 1,
    selectorOf: selectorOf,
    anchor: ensureAnchor,
    rehydrate: rehydrate,
    anchors: function () {
      return anchors.slice();
    },
  };

  /* -------- 3. 真页面横竖屏 -------- */
  function toast(text) {
    var el = document.getElementById('ma-toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 2400);
  }

  function orientLabel() {
    return window.innerWidth > window.innerHeight ? '竖屏' : '横屏';
  }

  function toggleOrient() {
    var target = window.innerWidth > window.innerHeight ? 'portrait' : 'landscape';
    try {
      if (document.fullscreenElement) {
        lock();
        return;
      }
      if (typeof document.documentElement.requestFullscreen !== 'function') {
        toast('这台手机不支持自动横竖屏，请手动旋转手机');
        return;
      }
      var fullscreen = document.documentElement.requestFullscreen();
      if (!fullscreen || typeof fullscreen.then !== 'function') {
        toast('这台手机不支持自动横竖屏，请手动旋转手机');
        return;
      }
      fullscreen.then(lock, function () {
        toast('这台手机不支持自动横竖屏，请手动旋转手机');
      });
    } catch (e) {
      toast('这台手机不支持自动横竖屏，请手动旋转手机');
    }

    function lock() {
      if (!screen.orientation || typeof screen.orientation.lock !== 'function') {
        toast('这台手机不支持自动横竖屏，请手动旋转手机');
        return;
      }
      var locking = screen.orientation.lock(target);
      if (!locking || typeof locking.then !== 'function') {
        toast('这台手机不支持自动横竖屏，请手动旋转手机');
        return;
      }
      locking.then(
        function () { toast(target === 'landscape' ? '已切到横屏并锁定' : '已切到竖屏并锁定'); },
        function () { toast('这台手机不支持自动横竖屏，请手动旋转手机'); },
      );
    }
  }

  function syncOrientLabel() {
    var button = document.getElementById('ma-orient');
    if (button) button.textContent = orientLabel();
  }

  /** S10 的抽屉是 init 时才建的，这里等 #ma-head 出现再插按钮 */
  function mountOrient() {
    if (!window.document) return true;
    var head = document.getElementById('ma-head');
    if (!head || document.getElementById('ma-orient')) {
      return !!(head && document.getElementById('ma-orient'));
    }
    var button = document.createElement('button');
    button.type = 'button';
    button.id = 'ma-orient';
    button.textContent = orientLabel();
    button.addEventListener('click', toggleOrient);
    var close = document.getElementById('ma-close');
    if (close && close.parentNode === head) head.insertBefore(button, close);
    else head.appendChild(button);
    window.addEventListener('resize', syncOrientLabel);
    window.addEventListener('orientationchange', syncOrientLabel);
    return true;
  }

  try {
    if (!mountOrient()) {
      var watcher = new MutationObserver(function () {
        if (mountOrient()) watcher.disconnect();
      });
      watcher.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(function () { watcher.disconnect(); }, 20000);
    }
  } catch (e) {}
})();
