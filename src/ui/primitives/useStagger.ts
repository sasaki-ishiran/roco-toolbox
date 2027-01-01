import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { STAGGER_EASING } from './momentumStagger';
import { effectiveMotion, isMotionComponentOn, motionMs, subscribeMotion } from '../theme/themeStore';
import type { MotionId } from '../theme/themeStore';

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
  /** >0 时，同一 trigger 在该毫秒数内不重复播放（用于面板搬家重挂载）；默认 0 不限制 */
  replayDedupeMs?: number;
}

export const STAGGER_DELAY_CAP_STEPS = 12;
/**
 * 2026-12-22：同一 trigger 在极短时间内因布局搬家（看板收起/展开右栏会把配窝面板
 * 从右栏重挂到主区）而重播 stagger，会让整屏卡片同时播放入场动画、看起来像卡顿。
 * 1.2s 内同一 trigger 只播一次；真正切页签/筛选不会这么快重复。
 */
const lastStaggerPlayedAt = new Map<string, number>();
/** 展开组卡的子卡最多前 20 张参与 stagger（四列竖屏一屏约 20 张） */
export const STAGGER_EXPANDED_MAX_ITEMS = 20;
/** 动效完整档首屏错峰：步长 24ms、单张 180ms、位移 6px、只给前 8 张（方案 2.2 / 2.4） */
export const STAGGER_STEP_MS = 24;
export const STAGGER_DURATION_MS = 180;
export const STAGGER_OFFSET_PX = 6;
export const STAGGER_FIRST_SCREEN_MAX_ITEMS = 8;

const REVEAL_KEYFRAMES: Keyframe[] = [
  // 用独立 translate 属性，不覆盖元素自身的 transform（如滚动堆叠的 scale、集市蛋卡的定位）
  { opacity: 0, translate: `0 ${STAGGER_OFFSET_PX}px` },
  { opacity: 1, translate: '0 0' },
];
/** 轻柔档只淡入：不错峰、不位移 */
const SOFT_FADE_KEYFRAMES: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];

export interface ScreenBounds {
  top: number;
  bottom: number;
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

function playStagger(
  element: HTMLElement,
  index: number,
  maxDelaySteps: number,
  motion: MotionId,
): void {
  if (typeof element.animate !== 'function') return;
  if (motion === 'off') return;
  if (motion === 'soft') {
    element.animate(SOFT_FADE_KEYFRAMES, {
      duration: motionMs('staggerDur'),
      delay: 0,
      easing: STAGGER_EASING,
      fill: 'backwards',
    });
    return;
  }
  const step = Math.min(index, maxDelaySteps);
  const delay = (Number.isFinite(step) ? step : index) * motionMs('staggerStep');
  element.animate(REVEAL_KEYFRAMES, {
    duration: motionMs('staggerDur'),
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
  if (typeof window === 'undefined') return 0;
  const motion = effectiveMotion();
  // 关闭档：不调用 WAAPI，元素直接终态（也不记已播，切回完整档后首屏仍可播一次）
  if (motion === 'off') return 0;
  // 组件级开关「卡片错峰」关掉：同样不调用 WAAPI、不记已播，重新打开后还能补播。
  if (!isMotionComponentOn('stagger')) return 0;
  const grids: HTMLElement[] = [];
  if (root.matches('[data-stagger-grid]')) grids.push(root);
  root.querySelectorAll<HTMLElement>('[data-stagger-grid]').forEach((grid) => grids.push(grid));

  let totalPlayed = 0;
  /** 跨分区的 grid 一个连续队列：delay 索引按 DOM 顺序全局递增，不在每个 grid 从头开始 */
  let animated = 0;
  for (const grid of grids) {
    if (animated >= STAGGER_FIRST_SCREEN_MAX_ITEMS) break;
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
        // 有真实布局时按实际可见范围选卡，整体仍受 STAGGER_FIRST_SCREEN_MAX_ITEMS=8 硬上限约束
      } else if (gridAnimated >= limit) {
        break;
      }
      if (animated >= STAGGER_FIRST_SCREEN_MAX_ITEMS) break;
      playStagger(child, animated, maxDelaySteps, motion);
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
  const replayDedupeMs = options.replayDedupeMs ?? 0;
  const [node, setNode] = useState<T | null>(null);
  const staggerRef = useCallback((next: T | null) => {
    setNode(next);
  }, []);
  const seenRef = useRef<WeakSet<Element>>(new WeakSet());
  const previousTriggerRef = useRef<StaggerTrigger | undefined>(undefined);
  const hasTriggerRef = useRef(false);

  // 主 effect 与档位切换订阅共用同一播放入口：必须一起遵守 replayDedupeMs 去重并回写 playedAt
  const playFirstScreenStagger = useCallback(
    (target: T) => {
      const now = Date.now();
      const triggerKey = typeof trigger === 'string' ? trigger : null;
      const lastPlayed = triggerKey ? (lastStaggerPlayedAt.get(triggerKey) ?? 0) : 0;
      if (triggerKey && replayDedupeMs > 0 && now - lastPlayed < replayDedupeMs) return;
      const played = animateFirstScreenStagger(target, seenRef.current, fallbackLimit, maxDelaySteps);
      if (triggerKey && played > 0) lastStaggerPlayedAt.set(triggerKey, now);
    },
    [trigger, replayDedupeMs, fallbackLimit, maxDelaySteps],
  );

  useLayoutEffect(() => {
    if (!node || !enabled) return;
    const triggerChanged = hasTriggerRef.current && previousTriggerRef.current !== trigger;
    previousTriggerRef.current = trigger;
    hasTriggerRef.current = true;
    if (triggerChanged && replayOnTrigger) seenRef.current = new WeakSet<Element>();
    playFirstScreenStagger(node);
  }, [node, trigger, replayOnTrigger, enabled, playFirstScreenStagger]);

  // 档位切换（完整 / 轻柔 / 关闭 / 系统减少动态）：对尚未播过的首屏节点按最新档位补播；
  // 关闭档直接终态，不调用 WAAPI。
  useEffect(() => {
    if (!node || !enabled) return;
    return subscribeMotion(() => {
      playFirstScreenStagger(node);
    });
  }, [node, enabled, playFirstScreenStagger]);

  return staggerRef;
}
