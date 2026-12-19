import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  STAGGER_BASE_DURATION_MS,
  STAGGER_BASE_STEP_MS,
  STAGGER_EASING,
} from './momentumStagger';

/**
 * 首屏卡片 stagger（2026-12-18 收敛版）。
 *
 * 口径（用户 2026-12-18 第二轮）：
 * - 只给「满屏 / 首屏」的卡片播 stagger，后续滚出来、懒加载追加的卡片不再播；
 * - 收集页（母本 / 收集中 / 种公覆盖度 / 仿真背包）、换蛋页（计划收集 / 集市 / 蛋仓 /
 *   货架 / 订单）以及展开组卡后的子卡都要有 stagger。
 *
 * 用法：把返回的 callback ref 挂到页面根节点或单个网格上，并在网格容器上加
 * `data-stagger-grid`（直接子元素就是卡片）。格子有真实布局时只挑首屏可见卡片；
 * 没有布局的环境（jsdom / 首帧未排版）按「列数 × 视口可容纳行数」估算首屏上限。
 * 动画用 WAAPI，不依赖 CSS 的 `:nth-child(-n+12)`；同一节点只播一次，滚动追加不重播。
 * 节奏：间隔 35ms、单张 220ms（2026-12-18 用户要求加快），默认延迟最多 12 步 = 420ms；
 * 调用方可用 `maxDelaySteps` 放开上限（如母本页整屏连续队列）。
 */
export type StaggerTrigger = string | number | boolean | null | undefined;

export interface FirstScreenStaggerOptions {
  /** trigger 变化时是否清空「已播」记录重播（默认 true）；只让新出现卡片播时传 false */
  replayOnTrigger?: boolean;
  /** 无真实布局时的首屏上限；不传按列数 × 视口行数估算 */
  fallbackLimit?: number;
  /** 延迟步进上限（默认 STAGGER_DELAY_CAP_STEPS=12）；Infinity 表示从 0 连续递增到最后一张 */
  maxDelaySteps?: number;
  /** false 时不扫描也不把节点记为已播（等待布局/窗口稳定后再启用）；默认 true */
  enabled?: boolean;
}

export const STAGGER_DELAY_CAP_STEPS = 12;
/** 展开组卡的子卡最多前 20 张参与 stagger（四列竖屏一屏约 20 张） */
export const STAGGER_EXPANDED_MAX_ITEMS = 20;

const REVEAL_KEYFRAMES: Keyframe[] = [
  // 用独立 translate 属性，不覆盖元素自身的 transform（如滚动堆叠的 scale、集市蛋卡的定位）
  { opacity: 0, translate: '0 10px' },
  { opacity: 1, translate: '0 0' },
];

export interface ScreenBounds {
  top: number;
  bottom: number;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** 当前元素所在的可见纵向范围：内部滚动容器取容器矩形，否则取视口 */
export function visibleScreenBounds(element: HTMLElement): ScreenBounds {
  const viewportHeight =
    typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 768;
  let top = 0;
  let bottom = viewportHeight;
  if (typeof window === 'undefined') return { top, bottom };
  let ancestor = element.parentElement;
  while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
    const style = window.getComputedStyle(ancestor);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      ancestor.scrollHeight > ancestor.clientHeight + 1
    ) {
      const rect = ancestor.getBoundingClientRect();
      top = Math.max(top, rect.top);
      bottom = Math.min(bottom, rect.bottom);
      break;
    }
    ancestor = ancestor.parentElement;
  }
  return { top, bottom };
}

function gridColumnCount(grid: HTMLElement): number {
  if (typeof window === 'undefined') return 4;
  const template = window.getComputedStyle(grid).gridTemplateColumns || '';
  const repeatMatch = /repeat\(\s*(\d+)/.exec(template);
  if (repeatMatch) return Math.max(1, Number(repeatMatch[1]));
  const parts = template.trim().split(/\s+/).filter((part) => part && part !== 'none');
  if (parts.length > 1) return parts.length;
  const classMatch = /(?:^|\s)grid-cols-(\d+)(?:\s|$)/.exec(grid.className);
  if (classMatch) return Math.max(1, Number(classMatch[1]));
  return 4;
}

/**
 * 无法测量真实布局时的首屏张数估算（jsdom / 首帧未排版）：
 * 列数 × 视口能放下的行数（默认 768 高 → 4 列 × 5 行 = 20 张）。
 */
export function firstScreenSlotCount(columns: number): number {
  const viewportHeight =
    typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 768;
  const rows = Math.max(2, Math.min(8, Math.floor(Math.max(0, viewportHeight - 120) / 110)));
  return Math.max(1, columns * rows);
}

/**
 * 精灵背包首帧 eager 挂载容量：覆盖完整视口，不封顶 8 行。
 * 按卡最小高度约 104/107.5 + 间距 6 ≈ 110px/行估算：
 * 390 高横屏 → 4 行（5 列 20 张 / 6 列 24 张）；844 高竖屏 → 8 行（4 列 32 张）；
 * 768 → 7 行；1080 → 10 行（5 列 50 张）。只是首屏 + 少量余量，屏外仍懒加载。
 */
export function eagerSlotCount(columns: number): number {
  const viewportHeight =
    typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 768;
  const rows = Math.max(2, Math.ceil(viewportHeight / 110));
  return Math.max(1, columns * rows);
}

export function firstScreenFallbackLimit(
  grid: HTMLElement,
  columnsOverride?: number,
): number {
  const columns = columnsOverride ?? gridColumnCount(grid);
  return firstScreenSlotCount(columns);
}

function playStagger(element: HTMLElement, index: number, maxDelaySteps: number): void {
  if (typeof element.animate !== 'function') return;
  const step = Math.min(index, maxDelaySteps);
  const delay = (Number.isFinite(step) ? step : index) * STAGGER_BASE_STEP_MS;
  element.animate(REVEAL_KEYFRAMES, {
    duration: STAGGER_BASE_DURATION_MS,
    delay,
    easing: STAGGER_EASING,
    fill: 'backwards',
  });
}

/** 扫描 root 下所有 `[data-stagger-grid]`（含 root 自己），只给首屏未播过的直接子元素播一次 */
export function animateFirstScreenStagger(
  root: HTMLElement,
  seen: WeakSet<Element>,
  fallbackLimit?: number,
  maxDelaySteps = STAGGER_DELAY_CAP_STEPS,
): number {
  if (typeof window === 'undefined' || prefersReducedMotion()) return 0;
  const grids: HTMLElement[] = [];
  if (root.matches('[data-stagger-grid]')) grids.push(root);
  root.querySelectorAll<HTMLElement>('[data-stagger-grid]').forEach((grid) => grids.push(grid));

  let totalPlayed = 0;
  /** 跨分区的 grid 一个连续队列：delay 索引按 DOM 顺序全局递增，不在每个 grid 从头开始 */
  let animated = 0;
  for (const grid of grids) {
    const children = Array.from(grid.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement,
    );
    if (children.length === 0) continue;
    const rects = children.map((child) => child.getBoundingClientRect());
    const hasLayout = rects.some((rect) => rect.width > 0 || rect.height > 0);
    const bounds = visibleScreenBounds(grid);
    const limit = fallbackLimit ?? firstScreenFallbackLimit(grid);
    let gridAnimated = 0;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      // 自带入场动画的节点（如展开组卡的子卡）由 CSS .roco-stagger-enter 负责，避免双动画
      if (child.hasAttribute('data-stagger-skip')) continue;
      if (seen.has(child)) continue;
      if (hasLayout) {
        const rect = rects[i];
        if (rect.width <= 0 && rect.height <= 0) continue;
        if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) continue;
        // 有真实布局时按实际可见范围选卡，不设 64 张上限：一整个屏幕（含大屏按图鉴号 64+ 张）都要播
      } else if (gridAnimated >= limit) {
        break;
      }
      playStagger(child, animated, maxDelaySteps);
      seen.add(child);
      animated += 1;
      gridAnimated += 1;
      totalPlayed += 1;
    }
  }
  return totalPlayed;
}

/**
 * 首屏 stagger hook：返回 callback ref，挂到页面根或单个网格容器。
 * `trigger` 只放「用户主动切换视图 / 筛选」这类值，不要放滚动追加数量——
 * 这样滚动加载出来的后续卡片不会重新触发动画。
 */
export function useFirstScreenStagger<T extends HTMLElement = HTMLElement>(
  trigger: StaggerTrigger = '',
  options: FirstScreenStaggerOptions = {},
): (node: T | null) => void {
  const replayOnTrigger = options.replayOnTrigger ?? true;
  const fallbackLimit = options.fallbackLimit;
  const maxDelaySteps = options.maxDelaySteps;
  const enabled = options.enabled ?? true;
  const [node, setNode] = useState<T | null>(null);
  const staggerRef = useCallback((next: T | null) => {
    setNode(next);
  }, []);
  const seenRef = useRef<WeakSet<Element>>(new WeakSet());
  const previousTriggerRef = useRef<StaggerTrigger | undefined>(undefined);
  const hasTriggerRef = useRef(false);

  useLayoutEffect(() => {
    if (!node || !enabled) return;
    const triggerChanged = hasTriggerRef.current && previousTriggerRef.current !== trigger;
    previousTriggerRef.current = trigger;
    hasTriggerRef.current = true;
    if (triggerChanged && replayOnTrigger) seenRef.current = new WeakSet<Element>();
    animateFirstScreenStagger(node, seenRef.current, fallbackLimit, maxDelaySteps);
  }, [node, trigger, replayOnTrigger, fallbackLimit, maxDelaySteps, enabled]);

  return staggerRef;
}
