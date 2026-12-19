import { useEffect, useLayoutEffect, useRef } from 'react';
import {
  captureFlip,
  getLastFlipState,
  hasRunningFlip,
  isBatchReplacement,
  playFlip,
  stopFlip,
  type FlipState,
  type LayoutFlipOptions,
} from './layoutFlip';

export interface UseLayoutFlipOptions extends LayoutFlipOptions {
  /**
   * 布局签名：把「可见项的身份 / 顺序 / 列数」拼成字符串。变化时播一次 FLIP。
   * 不传则每次提交都播（布局没变时位移为 0，不会真的动）。
   */
  layoutKey?: string | number;
  /** 默认 true；false 时不挂载、不量位置。 */
  enabled?: boolean;
  /**
   * 当前可见项的稳定 key 列表（按显示顺序）。传入后：
   * 新旧都非空且共享比例不超过阈值（默认 0 = 无共享 key）时视为整批替换（如切账号），
   * 跳过本次 FLIP：停掉在飞动画、清掉幽灵 / 临时样式，只把快照刷新为当前列表。
   */
  itemKeys?: readonly string[];
  /**
   * 调用方显式标记「本次 layoutKey 变化是整批替换」（例如可见账号集合变了，但新旧仍有共享 key）。
   * 与 itemKeys 的自动判定取并集。
   */
  batchReplacement?: boolean;
}

/**
 * 滑动重排（FLIP）的 React 包装（配合 layoutFlip.ts）。
 *
 * React 的 DOM 变更发生在 useLayoutEffect 之前，没法像原生入口那样「改前量 First」。
 * 这里每次提交后都把干净布局快照存着；下次 layoutKey 变了，就把上一次提交的快照当 First、
 * 当前 DOM 当 Last，量完反推播放。减少动态 / 无动画能力时 playFlip 直接显示新布局。
 *
 * 用法：把 ref 挂到装卡片的容器（直接子元素就是每一项），layoutKey 传可见项签名：
 *   const ref = useLayoutFlip<HTMLUListElement>({ layoutKey: pets.map(petKey).join('|') });
 *   <ul ref={ref}>…</ul>
 *
 * - 首帧不播：第一次挂载只记快照，没有「上一次布局」可比。
 * - 布局没变（只改卡片里文字）时只刷新快照、不播动画。
 * - 连点筛选：playFlip 会先量下此刻画面上的位置再拆上一次，从当前看到的位置接着滑。
 * - 卸载时停掉在飞的动画并还原临时接回 / 临时显示的节点，不留痕。
 */
export function useLayoutFlip<T extends HTMLElement = HTMLElement>(
  options: UseLayoutFlipOptions = {},
) {
  const {
    layoutKey,
    enabled = true,
    duration,
    easing,
    ignoreReducedMotion,
    itemKeys,
    batchReplacement = false,
  } = options;
  const ref = useRef<T | null>(null);
  /** 上一次提交量到的布局（作为下一次的 First）。 */
  const snapshotRef = useRef<FlipState | null>(null);
  /** 上一次提交的 layoutKey。 */
  const keyRef = useRef<string | number | undefined>(layoutKey);
  /** 快照对应的容器节点；节点换了就重新起算首帧。 */
  const containerRef = useRef<T | null>(null);
  /** 是否已有上一帧可比。 */
  const readyRef = useRef(false);
  /** 上一次提交的可见项 key 列表（用于自动判定整批替换）。 */
  const itemKeysRef = useRef<readonly string[] | undefined>(itemKeys);

  // 故意不写依赖数组：每次提交后都跑，布局没变时只更新快照，变了才播。
  useLayoutEffect(() => {
    const container = ref.current;
    if (!container || !enabled) {
      snapshotRef.current = null;
      containerRef.current = container;
      keyRef.current = layoutKey;
      itemKeysRef.current = itemKeys;
      readyRef.current = false;
      return;
    }
    if (containerRef.current !== container) {
      // 换了一个容器节点：旧快照不能拿来比
      snapshotRef.current = null;
      containerRef.current = container;
      keyRef.current = layoutKey;
      itemKeysRef.current = itemKeys;
      readyRef.current = false;
    }

    const first = snapshotRef.current;
    const keyChanged = layoutKey === undefined || keyRef.current !== layoutKey;
    const prevItemKeys = itemKeysRef.current;
    const replacement =
      batchReplacement ||
      (itemKeys !== undefined &&
        prevItemKeys !== undefined &&
        isBatchReplacement(prevItemKeys, itemKeys));
    let played = false;
    if (readyRef.current && first && keyChanged) {
      if (replacement) {
        // 整批替换（切账号）：不播 FLIP、不建幽灵 / 新卡入场动画；先停掉上一轮在飞的动画并清干净
        try {
          stopFlip(container);
        } catch {
          /* ignore */
        }
      } else {
        try {
          void playFlip(container, first, { duration, easing, ignoreReducedMotion });
          played = true;
        } catch {
          try {
            stopFlip(container);
          } catch {
            /* ignore */
          }
        }
      }
    }

    try {
      if (played) {
        // playFlip 量到的干净 Last 就是下一次的 First
        snapshotRef.current = getLastFlipState(container) ?? captureFlip(container);
      } else if (!hasRunningFlip(container)) {
        // 布局没变：刷新一份干净快照（只有它没在播动画时才量，避免把半路的视觉位移存成起点）
        snapshotRef.current = captureFlip(container);
      }
      // 正在播且本次布局签名没变：保留上一份干净 Last 作为下一次的 First，不能拿半路位置覆盖。
    } catch {
      snapshotRef.current = null;
    }
    keyRef.current = layoutKey;
    itemKeysRef.current = itemKeys;
    readyRef.current = true;
  });

  // 卸载：停掉在飞的动画、还原临时样式 / 移除临时接回的幽灵
  useEffect(() => {
    const container = ref.current;
    return () => {
      if (container) stopFlip(container);
    };
  }, []);

  return ref;
}
