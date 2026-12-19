import { useEffect, type RefObject } from 'react';

/**
 * 下滑隐藏顶栏（Hide-on-scroll header）的滚动判定。
 *
 * 改编自 Animation Handbook 的 Hide-on-Scroll Header
 * （MIT, Copyright (c) 2026 Matin Monshizadeh），经 donglang.linter.top 效果库改写：
 * 往下滑把顶栏推出屏幕、往上滑拉回来；离页面顶上不到两条顶栏高时一直在。
 *
 * 拆成纯函数是为了可以在没有 DOM 的环境里验证判定逻辑：
 * - 距顶 <= near：强制显示，并把 last 记到当前位置（顶栏固定出现）；
 * - 位移不足 threshold 的抖动不算数，且 last 不动 —— 慢慢滑会累积，到阈值才切一次；
 * - 算数的那一次才记下新位置，避免连续小步滑被反复当成反向。
 */
export interface ScrollDecision {
  /** 顶栏是否应处于「藏起来」状态 */
  away: boolean;
  /** 下一次比较用的位置 */
  last: number;
}

export function decideAway(
  y: number,
  last: number,
  near: number,
  threshold: number,
  away: boolean,
): ScrollDecision {
  if (y <= near) return { away: false, last: y };
  const dy = y - last;
  if (Math.abs(dy) < threshold) return { away, last };
  return { away: dy > 0, last: y };
}

/** 把滚动位置限制在 [0, 可滚最大值]，iOS 滚过头回弹的那一下不算往上滑。 */
export function clampScroll(y: number, maxScroll: number): number {
  const max = Math.max(maxScroll, 0);
  return Math.min(Math.max(y, 0), max);
}

export interface HideOnScrollOptions {
  /** 滑动时长，默认 300ms */
  duration?: number;
  /** 缓动，默认 cubic-bezier(0.2, 0.7, 0.3, 1) */
  easing?: string;
  /** 小于该像素的抖动不算，默认 6 */
  threshold?: number;
  /**
   * 是否启用。横屏时顶部节点是左侧固定导航栏，隐藏会带走全部导航，
   * 因此横屏传 false；关闭时不挂监听、并清掉已加的 class / 变量。
   */
  enabled?: boolean;
}

/**
 * 给顶栏节点接上「下滑隐藏」行为。
 *
 * 只做两件事：给节点加 `.autohide`（脚本没跑/出错时节点上没有这个类，
 * 顶栏保持原样可见），以及按滚动方向切换 `.is-away`；时长与缓动写到 CSS 变量上。
 * 真正的滑动由 CSS 的 `translate` 过渡完成，只动位移、不引起重新排版，
 * 也不覆盖顶栏内部（页签滑块、页面淡入）各自的 transform。
 *
 * 滚动容器按当前应用约定为 window（App 里所有滚动复位都走 window.scrollTo）。
 */
export function useHideOnScrollHeader<T extends HTMLElement>(
  ref: RefObject<T | null>,
  { duration = 300, easing = 'cubic-bezier(0.2, 0.7, 0.3, 1)', threshold = 6, enabled = true }: HideOnScrollOptions = {},
): void {
  useEffect(() => {
    const bar = ref.current;
    if (!bar || !enabled || typeof window === 'undefined') return;

    bar.classList.add('autohide');
    bar.style.setProperty('--autohide-duration', `${duration}ms`);
    bar.style.setProperty('--autohide-easing', easing);

    const position = () =>
      clampScroll(
        window.scrollY ?? window.pageYOffset ?? 0,
        document.documentElement.scrollHeight - window.innerHeight,
      );

    let near = bar.offsetHeight * 2;
    let away = false;
    let last = position();

    const set = (on: boolean) => {
      if (on === away) return;
      away = on;
      bar.classList.toggle('is-away', on);
    };

    const update = () => {
      const decision = decideAway(position(), last, near, threshold, away);
      set(decision.away);
      last = decision.last;
    };

    let ticking = false;
    const schedule = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        update();
      });
    };

    window.addEventListener('scroll', schedule, { passive: true });
    // 顶栏换行 / 字体变化时，「离顶多近」跟着变
    const resized =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            near = bar.offsetHeight * 2;
          })
        : null;
    resized?.observe(bar);
    update();

    return () => {
      window.removeEventListener('scroll', schedule);
      resized?.disconnect();
      bar.classList.remove('autohide', 'is-away');
      bar.style.removeProperty('--autohide-duration');
      bar.style.removeProperty('--autohide-easing');
    };
  }, [ref, duration, easing, threshold, enabled]);
}
