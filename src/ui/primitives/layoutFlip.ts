/**
 * 滑动重排（FLIP layout animation）· 原生 TS，不依赖任何库。
 * 改写自 Animation Handbook 的 FLIP Technique（MIT，Copyright (c) 2026 Matin Monshizadeh）
 * 与 donglang.linter.top 效果库 stable-v2（同一份 MIT 出处），按本站口径整理成 TS 模块。
 *
 * FLIP = First（改布局前记位置）→ Last（改完量新位置）→ Invert（用位移挪回原处）→ Play（位移归零）。
 * 只动 translate / scale / opacity，不引起重新排版；新出现的淡入（0.9→1），筛掉的在原地淡出、缩小。
 * 默认时长 100ms、缓动 cubic-bezier(0.2, 0.7, 0.3, 1)。
 *
 * 用法（原生，change 里同步改布局）：
 *   layoutFlip(grid, () => cards.forEach((c) => { c.hidden = c.dataset.tag !== tag; }));
 *   layoutFlip(grid, () => sorted.forEach((c) => grid.append(c)));
 * 用法（React，由 useLayoutFlip 负责在提交间保留起点）：
 *   见 useLayoutFlip.ts —— DOM 变更由 React 完成，这里只负责量 / 反推 / 播放。
 *
 * 质量口径：
 * - 减少动态（prefers-reduced-motion: reduce）：直接显示新布局，不滑、不淡入淡出。
 * - 脚本没跑 / 出错：内容本来就在 DOM 里、照常可见；本模块绝不预先用 CSS 藏内容，
 *   只在播放瞬间改临时样式，播完、被打断或动画创建失败时都会还原。
 * - 连点（上一次还在滑就再改）：先量下此刻画面上的位置（含在飞位移），再拆上一次，
 *   从用户此刻看到的位置接着滑，不会先跳回去。
 * - 位移 / 缩放用 composite:'add' 叠加在元素原有 translate / scale 上，不盖掉悬停上浮等效果。
 * - 只对与视口（外扩半屏）相交的项建动画 / 幽灵：几百项的背包里，屏外卡片直接换位置，
 *   不占 CPU，也不给屏外的被筛项建幽灵。
 * - 被 React 摘掉（已不在框里）的项：暂存复用原节点钉在原位置淡出，播完移除，不用克隆幽灵。
 * - 有几项就把位置量两遍；几十项没问题，几百项按上面的视口裁剪处理。
 *
 * 注意（沿用效果库口径）：
 * - 每一项应是容器的直接子元素，项内内容跟着项一起动。
 * - 想让筛掉的项原地淡出，它得留在框里（hidden 或 display:none）；被摘掉的项本模块会临时接回。
 *   若项自己的 CSS 写了 display（grid/flex），hidden 会被盖过，加一句
 *   `[hidden] { display: none !important; }`。
 */

import { isMotionComponentOn } from '../theme/themeStore';

export interface LayoutFlipOptions {
  /** 时长（ms），默认 100 */
  duration?: number;
  /** 缓动，默认 cubic-bezier(0.2, 0.7, 0.3, 1) */
  easing?: string;
  /** 只给演示强制播放用 */
  ignoreReducedMotion?: boolean;
}

export const FLIP_DURATION = 100;
export const FLIP_EASING = 'cubic-bezier(0.2, 0.7, 0.3, 1)';
/**
 * 整批替换判定阈值：新旧可见项 key 的共享数 / 较小集合大小 ≤ 该值即视为整批替换（如切账号）。
 * 默认 0 = 新旧完全没有共享 key；有共享项的筛选 / 搜索 / 排序仍照旧播 FLIP。
 */
export const FLIP_REPLACEMENT_MAX_SHARED_RATIO = 0;

/**
 * 本次布局变化是否属于「整批替换」：新旧都非空，且共享项比例不超过阈值。
 * 任一方为空不算（清空 / 首次出现仍按原来的淡出 / 淡入口径处理）。
 */
export function isBatchReplacement(
  prevKeys: readonly string[],
  nextKeys: readonly string[],
  maxSharedRatio: number = FLIP_REPLACEMENT_MAX_SHARED_RATIO,
): boolean {
  if (prevKeys.length === 0 || nextKeys.length === 0) return false;
  const prevSet = new Set(prevKeys);
  const nextSet = new Set(nextKeys);
  let shared = 0;
  for (const key of nextSet) {
    if (prevSet.has(key)) shared += 1;
  }
  const ratio = shared / Math.min(prevSet.size, nextSet.size);
  return ratio <= maxSharedRatio;
}

/** 一项在某一时刻量到的盒子（rect 含当前 translate，width/height 是排版尺寸）。 */
export interface FlipBox {
  rect: DOMRect;
  display: string;
  width: number;
  height: number;
}

/**
 * 一次布局的快照：元素 → 盒子。用元素本身当身份，React 的 key 复用后仍是同一节点。
 * scroll 记下快照那一刻的滚动位置：快照与下一次布局变更之间若页面 / 滚动容器滚过，
 * 旧的 rect 要按滚动差换算回当前视口坐标，否则滑动的起点会偏离一整个滚动距离。
 */
export interface FlipState {
  boxes: Map<Element, FlipBox>;
  scroll?: FlipScrollSnapshot;
}

export interface FlipScrollSnapshot {
  windowX: number;
  windowY: number;
  scrollLeft: number;
  scrollTop: number;
  scroller: Element | null;
}

interface LeavingInfo {
  was: FlipBox;
  /** 仍在框里、只是被 display:none 藏起来的项：改动前的行内样式，收尾要还原 */
  style: string | null;
  /** 临时改完样式后的 style 属性；只有它没被 React 再改过才还原，避免盖掉新提交 */
  heldStyle: string | null;
  inert: boolean;
  ariaHidden: string | null;
  /** 被 React 摘掉的项：把原节点临时接回框里钉在原位置，播完移除 */
  ghost: boolean;
}

interface FlipRun {
  leaving: Map<Element, LeavingInfo>;
  stop(): void;
}

/** 容器 → 正在播 / 待收尾的那一次。同一容器再调用先 stop 上一次。 */
const running = new WeakMap<Element, FlipRun>();
/** 容器 → 最近一次量到的干净 Last（React 包装据此把它当成下一次的 First）。 */
const lastStates = new WeakMap<Element, FlipState>();

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function canAnimate(el: Element): boolean {
  try {
    return typeof (el as HTMLElement).animate === 'function';
  } catch {
    return false;
  }
}

function displayOf(el: Element): string {
  try {
    return getComputedStyle(el).display;
  } catch {
    return '';
  }
}

/** 元素此刻是否参与排版（display:none 的不算；含 hidden 属性被浏览器 / CSS 隐藏的情况）。 */
function shown(el: Element): boolean {
  return displayOf(el) !== 'none';
}

/** 是否值得为这一项建动画 / 幽灵：视口外扩半屏之外的直接换，不占 CPU。 */
function inAnimationViewport(rect: DOMRect): boolean {
  if (typeof window === 'undefined') return true;
  const vw = window.innerWidth || (typeof document !== 'undefined' ? document.documentElement?.clientWidth : 0) || 0;
  const vh = window.innerHeight || (typeof document !== 'undefined' ? document.documentElement?.clientHeight : 0) || 0;
  if (!vw || !vh) return true;
  const padX = vw * 0.5;
  const padY = vh * 0.5;
  return (
    rect.right > -padX &&
    rect.left < vw + padX &&
    rect.bottom > -padY &&
    rect.top < vh + padY
  );
}

function readBox(el: Element): FlipBox | null {
  const display = displayOf(el);
  if (display === 'none') return null;
  let rect: DOMRect;
  try {
    rect = el.getBoundingClientRect();
  } catch {
    return null;
  }
  const html = el as HTMLElement;
  const width = html.offsetWidth > 0 ? html.offsetWidth : rect.width;
  const height = html.offsetHeight > 0 ? html.offsetHeight : rect.height;
  return { rect, display, width, height };
}

function findScrollParent(container: Element): Element | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  let node = container.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    let style: CSSStyleDeclaration;
    try {
      style = getComputedStyle(node);
    } catch {
      return null;
    }
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      (node as HTMLElement).scrollHeight > (node as HTMLElement).clientHeight + 1
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function readScrollSnapshot(container: Element): FlipScrollSnapshot {
  if (typeof window === 'undefined') {
    return { windowX: 0, windowY: 0, scrollLeft: 0, scrollTop: 0, scroller: null };
  }
  const scroller = findScrollParent(container);
  return {
    windowX: window.scrollX || 0,
    windowY: window.scrollY || 0,
    scrollLeft: scroller ? scroller.scrollLeft : 0,
    scrollTop: scroller ? scroller.scrollTop : 0,
    scroller,
  };
}

function shiftRect(rect: DOMRect, dx: number, dy: number): DOMRect {
  const left = rect.left + dx;
  const top = rect.top + dy;
  return {
    left,
    top,
    right: rect.right + dx,
    bottom: rect.bottom + dy,
    width: rect.width,
    height: rect.height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

/**
 * 把快照里的旧 rect 从「捕获时的滚动位置」换算到「此刻的滚动位置」的视口坐标。
 * 没滚动过（差值为 0）时原样返回一份拷贝，不产生额外对象。
 */
function adjustFirstForScroll(first: FlipState): Map<Element, FlipBox> {
  const sc = first.scroll;
  if (!sc) return new Map(first.boxes);
  let winX = 0;
  let winY = 0;
  if (typeof window !== 'undefined') {
    winX = window.scrollX || 0;
    winY = window.scrollY || 0;
  }
  let scrollLeft = sc.scrollLeft;
  let scrollTop = sc.scrollTop;
  if (sc.scroller && sc.scroller.isConnected) {
    scrollLeft = sc.scroller.scrollLeft;
    scrollTop = sc.scroller.scrollTop;
  }
  const deltaX = winX - sc.windowX + (scrollLeft - sc.scrollLeft);
  const deltaY = winY - sc.windowY + (scrollTop - sc.scrollTop);
  if (Math.abs(deltaX) < 0.5 && Math.abs(deltaY) < 0.5) return new Map(first.boxes);
  const out = new Map<Element, FlipBox>();
  for (const [el, box] of first.boxes) {
    // 向下滚 deltaY 后，同样的内容在视口里上移 deltaY：旧视口位置 = 旧 rect - 滚动差
    out.set(el, { ...box, rect: shiftRect(box.rect, -deltaX, -deltaY) });
  }
  return out;
}

function captureBoxes(container: Element, skip?: { has(el: Element): boolean }): FlipState {
  const boxes = new Map<Element, FlipBox>();
  for (const el of Array.from(container.children)) {
    if (el.hasAttribute('data-flip-ghost')) continue;
    if (skip?.has(el)) continue;
    const box = readBox(el);
    if (box) boxes.set(el, box);
  }
  return { boxes, scroll: readScrollSnapshot(container) };
}

/**
 * 量当前容器里每一项的盒子，作为一次 FLIP 的起点快照。
 * 跳过上一次正在淡出的项 —— 它本来就要走，不该被当成起点。
 */
export function captureFlip(container: Element): FlipState {
  const prev = running.get(container);
  return captureBoxes(container, prev?.leaving);
}

/** 读 playFlip 量到的干净 Last；React 包装在播放后据此更新下一次的起点。 */
export function getLastFlipState(container: Element): FlipState | undefined {
  return lastStates.get(container);
}

/** 这个容器上是否有正在播的 FLIP（React 包装用它判断：动画在飞时别拿半路的视觉位置覆盖干净快照）。 */
export function hasRunningFlip(container: Element): boolean {
  return running.has(container);
}

/** 停止某个容器上正在播的 FLIP（还原临时样式、移除临时接回的项）。幂等。 */
export function stopFlip(container: Element): void {
  try {
    running.get(container)?.stop();
  } catch {
    /* 清理失败也不能把渲染 / 点击带崩 */
  }
  lastStates.delete(container);
}

/** 把「留在框里但已隐藏」的项临时显示出来、脱离排版，好在原位置淡出。 */
function holdInPlace(el: HTMLElement, was: FlipBox): LeavingInfo {
  const info: LeavingInfo = {
    was,
    style: el.getAttribute('style'),
    heldStyle: null,
    inert: Boolean(el.inert),
    ariaHidden: el.getAttribute('aria-hidden'),
    ghost: false,
  };
  el.style.setProperty('display', was.display, 'important');
  Object.assign(el.style, {
    position: 'absolute',
    margin: '0',
    boxSizing: 'border-box',
    width: `${was.width}px`,
    height: `${was.height}px`,
    pointerEvents: 'none',
  });
  el.inert = true;
  info.heldStyle = el.getAttribute('style');
  return info;
}

/** 被 React 摘掉的项：把原节点临时接回框里，fixed 钉在它原来的屏幕位置淡出。 */
function reattachAsGhost(container: Element, el: HTMLElement, was: FlipBox): LeavingInfo {
  const info: LeavingInfo = {
    was,
    style: null,
    heldStyle: null,
    inert: false,
    ariaHidden: null,
    ghost: true,
  };
  el.setAttribute('data-flip-ghost', '');
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, {
    position: 'fixed',
    left: `${was.rect.left}px`,
    top: `${was.rect.top}px`,
    width: `${was.rect.width}px`,
    height: `${was.rect.height}px`,
    margin: '0',
    boxSizing: 'border-box',
    pointerEvents: 'none',
  });
  el.style.setProperty('zoom', '1', 'important');
  el.inert = true;
  container.appendChild(el);
  info.heldStyle = el.getAttribute('style');
  return info;
}

/**
 * 已知起点快照 first、且布局已改完（元素已在新的位置）时：量 Last、反推、播放。
 * React 用这个入口 —— 布局变更由 React 提交，起点由上次的快照带来。
 * 返回的 Promise 在这一次播完（或被下一次打断）时完成；任何异常都在内部吞掉并还原，不向渲染抛出。
 */
export function playFlip(
  container: Element,
  first: FlipState,
  options: LayoutFlipOptions = {},
): Promise<void> {
  const {
    duration = FLIP_DURATION,
    easing = FLIP_EASING,
    ignoreReducedMotion = false,
  } = options;

  // 上一次还在播：先量下此刻画面上的位置（含在飞位移），再拆上一次。
  // 连点时把这份「此刻看到的」覆盖到 first 上，接着滑，不先跳回上一次的干净布局。
  const prev = running.get(container);
  let live: FlipState | null = null;
  if (prev) {
    try {
      live = captureBoxes(container, prev.leaving);
    } catch {
      live = null;
    }
    prev.stop();
  }

  // Last：先量干净的排版位置并记下来（作为下一次的 First），之后才挂幽灵 / 临时显示淡出项。
  const last = captureBoxes(container);
  lastStates.set(container, last);

  const reduce =
    !ignoreReducedMotion && (prefersReducedMotion() || !isMotionComponentOn('flip'));
  if (reduce || !canAnimate(container)) return Promise.resolve();

  // 起点 = 上一次的快照（若中间滚动过，按滚动差换算回当前视口坐标）；
  // 连点时，此刻还在画面上的项用刚才量到的实时位置覆盖。
  const start = adjustFirstForScroll(first);
  if (live && live.boxes.size > 0) {
    for (const [el, box] of live.boxes) start.set(el, box);
  }
  if (start.size === 0 && last.boxes.size === 0) return Promise.resolve();

  const timing = { duration, easing };
  const anims: Animation[] = [];
  const leaving = new Map<Element, LeavingInfo>();
  let failed = false;

  const animateSafe = (el: Element, frames: Keyframe[], opts: KeyframeAnimationOptions): void => {
    if (failed) return;
    try {
      const animation = (el as HTMLElement).animate(frames, opts);
      if (!animation || typeof animation.cancel !== 'function') {
        failed = true;
        return;
      }
      anims.push(animation);
    } catch {
      failed = true;
    }
  };
  const move = (el: Element, frames: Keyframe[], fill: FillMode = 'none') =>
    animateSafe(el, frames, { ...timing, fill, composite: 'add' });
  const fade = (el: Element, from: number, to: number, fill: FillMode = 'none') =>
    animateSafe(el, [{ opacity: from }, { opacity: to }], { ...timing, fill });

  // 收尾：播完、被下一次打断、或创建动画失败都走这里 —— 停动画、还原样式 / 移除临时接回的项。
  const run: FlipRun = {
    leaving,
    stop() {
      for (const a of anims) {
        try {
          a.cancel();
        } catch {
          /* 已结束 / 已取消的动画再 cancel 无害 */
        }
      }
      anims.length = 0;
      leaving.forEach((info, el) => {
        if (info.ghost) {
          try {
            el.remove();
          } catch {
            /* 已随容器一起卸载 */
          }
          return;
        }
        // 只有临时样式还在（没被 React 新提交改掉）才还原，避免盖掉新状态
        if (info.heldStyle !== null && el.getAttribute('style') !== info.heldStyle) return;
        if (info.style === null) el.removeAttribute('style');
        else el.setAttribute('style', info.style);
        try {
          (el as HTMLElement).inert = info.inert;
        } catch {
          /* 老 WebView 没有 inert，忽略 */
        }
        if (info.ariaHidden === null) el.removeAttribute('aria-hidden');
        else el.setAttribute('aria-hidden', info.ariaHidden);
      });
      leaving.clear();
      if (running.get(container) === run) running.delete(container);
    },
  };
  running.set(container, run);

  try {
    const children = new Set<Element>(
      Array.from(container.children).filter((el) => !el.hasAttribute('data-flip-ghost')),
    );

    // 筛掉 / 被摘掉的项：留在框里但藏了的临时显示，已摘掉的临时接回，在原位置淡出、缩小。
    for (const [el, was] of start) {
      if (!inAnimationViewport(was.rect)) continue;
      if (children.has(el)) {
        if (shown(el)) continue;
        const html = el as HTMLElement;
        const info = holdInPlace(html, was);
        leaving.set(el, info);
      } else {
        // 已不在这个框里：只处理真正脱离文档的（React 摘掉的）；被移到别处的不管
        if (el.parentElement !== null) continue;
        const html = el as HTMLElement;
        const info = reattachAsGhost(container, html, was);
        leaving.set(el, info);
      }
    }

    // Invert + Play：留下来的、移动了的项，位移从 (first−last) 归零。
    for (const [el, now] of last.boxes) {
      const was = start.get(el);
      if (!was) {
        // 新出现（原来藏着 / 新加进来）：淡入 + 从 0.9 倍放大。
        if (!inAnimationViewport(now.rect)) continue;
        move(el, [{ scale: 0.9 }, { scale: 1 }]);
        fade(el, 0, 1);
        continue;
      }
      const dx = was.rect.left - now.rect.left;
      const dy = was.rect.top - now.rect.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      if (!inAnimationViewport(now.rect) && !inAnimationViewport(was.rect)) continue;
      move(el, [{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }]);
    }

    // 筛掉的项：在原地缩小 + 淡出，播完才真的藏起来 / 移除。
    for (const [el, info] of leaving) {
      const now = el.getBoundingClientRect();
      const at = `${info.was.rect.left - now.left}px ${info.was.rect.top - now.top}px`;
      move(el, [{ translate: at, scale: 1 }, { translate: at, scale: 0.9 }], 'forwards');
      fade(el, 1, 0, 'forwards');
    }

    if (failed || anims.length === 0) {
      run.stop();
      return Promise.resolve();
    }
  } catch {
    run.stop();
    return Promise.resolve();
  }

  try {
    return Promise.all(
      anims.map((a) => (a.finished ? a.finished.catch(() => undefined) : Promise.resolve())),
    ).then(() => {
      if (running.get(container) === run) run.stop();
    }).catch(() => {
      if (running.get(container) === run) run.stop();
    });
  } catch {
    run.stop();
    return Promise.resolve();
  }
}

/**
 * 原生入口：改布局前记起点，同步执行 change()，再量 Last / 反推 / 播放。
 * 返回一个 Promise，在这一次播完（或被下一次打断）时完成。
 */
export function layoutFlip(
  container: Element,
  change: () => void,
  options: LayoutFlipOptions = {},
): Promise<void> {
  let first: FlipState;
  try {
    first = captureFlip(container);
    running.get(container)?.stop();
    change();
  } catch {
    try {
      running.get(container)?.stop();
    } catch {
      /* ignore */
    }
    return Promise.resolve();
  }
  return playFlip(container, first, options);
}
