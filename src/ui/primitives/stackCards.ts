import { effectiveMotion, isMotionComponentOn, subscribeMotion, type EffectiveMotion } from '../theme/themeStore';

export interface StackCardsOptions {
  root?: HTMLElement | Window;
}

export interface StackCardsController {
  update(): void;
  destroy(): void;
}

function currentMotion(): EffectiveMotion {
  // 全站把系统 reduce 映射到 soft，配窝卡则直接展示普通列表。
  if (!isMotionComponentOn('stack') || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return 'off';
  }
  return effectiveMotion();
}

const EDGE = 20;
const MAX_EDGES = 3;
const controllers = new WeakMap<HTMLElement, StackCardsController>();

interface Card {
  node: HTMLElement;
  bottom: number;
  height: number;
  threshold: number;
  transform: string;
  opacity: string;
  zIndex: string;
}

function restore({ node, transform, opacity, zIndex }: Card) {
  node.style.transform = transform;
  node.style.opacity = opacity;
  node.style.zIndex = zIndex;
  node.removeAttribute('data-sc-layer');
}

/** 每列的阈值按自然底边排序，只查找堆顶及其后几张，不逐帧遍历整列。 */
function firstUnfolding(column: Card[], bottom: number) {
  let lo = 0;
  let hi = column.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (column[mid].threshold <= bottom) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(1, lo);
}

/**
 * 卡片始终保留文档流位置，只把未浏览的几张卡提到视口下沿。
 * 当前卡逐渐脱离堆顶时，最末一条露边从 0 增至 20px，换层前后位置连续。
 */
function drawColumn(column: Card[], bottom: number, zoom: number, active: Set<Card>) {
  if (column.length < 2 || bottom <= column[0].bottom || bottom >= column[column.length - 1].bottom) return;
  const start = firstUnfolding(column, bottom);
  const front = column[start - 1];
  const next = column[start];
  const progress = Math.max(0, (bottom - front.threshold) / (next.threshold - front.threshold));
  let y = front.bottom;
  let top = front.bottom - front.height;
  let previousScale = 1;
  for (let i = start; i < Math.min(column.length, start + MAX_EDGES + 1); i++) {
    const card = column[i];
    const depth = i - start + 1;
    const initial = front.bottom + EDGE;
    const target = depth === 1 ? initial + (card.bottom - initial) * progress : y + EDGE;
    const edge = Math.min(bottom, target) - y;
    if (edge <= 0) break;
    y += edge;

    // 异高卡也不能从前一张上方或侧面露出。负层级只在列表的隔离层内生效。
    const level = depth - progress;
    const scale = Math.min(previousScale, 1 - 0.04 * level, (y - top) / card.height);
    const { node } = card;
    node.setAttribute('data-sc-layer', '');
    node.style.zIndex = String(-depth);
    node.style.transform = `translateY(${(y - card.bottom) / zoom}px) scale(${scale})`;
    node.style.opacity = String((1 - 0.06 * level) * Math.min(1, edge / EDGE));
    active.add(card);
    previousScale = scale;
    top = y - card.height * scale;
  }
}

function scrollParent(list: HTMLElement) {
  for (let el = list.parentElement; el && el !== document.body; el = el.parentElement) {
    if (/auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) return el;
  }
  return window;
}

export function stackCards(
  list: HTMLElement,
  { root }: StackCardsOptions = {},
): StackCardsController {
  controllers.get(list)?.destroy();
  let motion = currentMotion();
  let destroyed = false;
  let columns: Card[][] = [];
  let active = new Set<Card>();
  let scroller = root ?? scrollParent(list);
  let zoom = 1;
  let frame: number | undefined;
  let position: number | undefined;
  let velocity = 0;
  let lastTime = 0;

  function reset() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    position = undefined;
    velocity = 0;
    active.forEach(restore);
    active.clear();
  }

  function schedule() {
    if (!destroyed && motion !== 'off' && columns.length && frame === undefined) {
      frame = requestAnimationFrame(draw);
    }
  }

  // 单个弹簧跟随滚动边界。限制跟随距离，快速甩动时不会把堆顶留在屏幕中间。
  function follow(target: number, now: number) {
    if (position === undefined || Math.abs(position - target) > 80) {
      position = target;
      velocity = 0;
    }
    let dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    const soft = motion === 'soft';
    const omega = 2 * Math.PI / (soft ? 0.26 : 0.42);
    const damping = soft ? 1 : 0.82;
    const offset = Math.max(-10, Math.min(10, target - position));
    position = target - offset;
    while (dt > 0) {
      const step = Math.min(dt, 1 / 120);
      velocity += (omega * omega * (target - position) - 2 * damping * omega * velocity) * step;
      position += velocity * step;
      dt -= step;
    }
    if ((soft && (target - position) * offset <= 0)
        || (Math.abs(position - target) < 0.05 && Math.abs(velocity) < 1)) {
      velocity = 0;
      position = target;
    } else {
      schedule();
    }
    return position;
  }

  function draw(now: number) {
    frame = undefined;
    const rect = list.getBoundingClientRect();
    const pane = scroller instanceof HTMLElement ? scroller.getBoundingClientRect() : null;
    const bottom = Math.min(window.innerHeight, pane?.bottom ?? Infinity);
    const top = Math.max(0, pane?.top ?? 0);
    if (rect.top >= bottom || rect.bottom <= top || rect.bottom <= bottom + 0.5) {
      reset();
      return;
    }

    const boundary = follow(bottom - rect.top, now);
    const next = new Set<Card>();
    for (const column of columns) drawColumn(column, boundary, zoom, next);
    for (const card of active) if (!next.has(card)) restore(card);
    active = next;
  }

  // 仅在列表结构、尺寸或档位改变时重测。用视觉坐标分列，转回 CSS 像素时抵消宽屏 zoom。
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
  function update() {
    if (destroyed) return;
    reset();
    columns = [];
    if (motion === 'off') {
      sizes?.disconnect();
      return;
    }
    const next = root ?? scrollParent(list);
    if (next !== scroller && scroller instanceof HTMLElement) sizes?.unobserve(scroller);
    scroller = next;
    sizes?.observe(list);
    if (scroller instanceof HTMLElement) sizes?.observe(scroller);
    const listRect = list.getBoundingClientRect();
    if (!listRect.height) return;
    zoom = list.offsetHeight ? listRect.height / list.offsetHeight : 1;
    const byLeft = new Map<number, Card[]>();
    for (const node of Array.from(list.children)) {
      if (!(node instanceof HTMLElement) || node.tagName !== 'LI') continue;
      const rect = node.getBoundingClientRect();
      if (!rect.height) continue;
      const left = Math.round(rect.left);
      const column = byLeft.get(left) ?? [];
      const { transform, opacity, zIndex } = node.style;
      column.push({
        node, bottom: rect.bottom - listRect.top, height: rect.height,
        threshold: 0, transform, opacity, zIndex,
      });
      byLeft.set(left, column);
    }
    columns = Array.from(byLeft.values()).filter(column => column.length > 1);
    for (const column of columns) {
      column.forEach((card, index) => {
        card.threshold = card.bottom + EDGE * Math.min(MAX_EDGES, column.length - index - 1);
      });
    }
    if (columns.length) draw(performance.now());
  }

  const mutations = new MutationObserver(update);
  mutations.observe(list, { childList: true });
  const unsubscribe = subscribeMotion(() => {
    const next = currentMotion();
    if (next === motion) return;
    motion = next;
    update();
  });
  window.addEventListener('scroll', schedule, { capture: true, passive: true });
  window.addEventListener('resize', update, { passive: true });

  const controller = {
    update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      reset();
      sizes?.disconnect();
      mutations.disconnect();
      unsubscribe();
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', update);
      controllers.delete(list);
    },
  };
  controllers.set(list, controller);
  update();
  return controller;
}
