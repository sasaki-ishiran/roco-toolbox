import { useCallback, useEffect, useRef } from 'react';
import { componentMotionMs, effectiveMotion } from '../theme/themeStore';

/**
 * 搜索栏平滑展开（2026-12-18 首版；2026-12-22 按材质与动效方案 2.4-9 改为宽度 + 圆角 morph）。
 *
 * - 完整档：以左侧为锚点做宽度 + 圆角 morph（200ms，ease），不使用 scale/transform；
 * - 轻柔档：只淡入（160ms），不做宽度 morph；
 * - 关闭档：直接终态，不调用 WAAPI；
 * - 系统 prefers-reduced-motion 由 effectiveMotion() 统一降为轻柔档。
 *
 * 基线就是最终态（可见），动画只是聚焦时的视觉增强。
 * 渐进增强：animate API 不存在或抛错时直接跳过，内容照样可见。
 */
const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const SOFT_KEYFRAMES: Keyframe[] = [{ opacity: 0.65 }, { opacity: 1 }];

export function useSearchBarExpand<T extends HTMLElement>() {
  const barRef = useRef<T | null>(null);
  const animRef = useRef<Animation | null>(null);

  // 卸载时取消在播动画，避免节点移除后回调落在已卸载的 DOM 上。
  useEffect(() => () => animRef.current?.cancel(), []);

  const expand = useCallback(() => {
    const bar = barRef.current;
    if (!bar) return;
    // 关闭档 / 组件「搜索框」已关：不调用 WAAPI、不做宽度 morph，直接终态；同时收掉可能还在播的旧动画。
    const motion = effectiveMotion();
    if (motion === 'off' || componentMotionMs('search', 'regular') <= 1) {
      animRef.current?.cancel();
      return;
    }
    // API 不可用：基线仍可见，不隐藏任何内容。
    if (typeof bar.animate !== 'function') return;

    // 重播前先收掉上一次，避免两次 focus 叠加。
    animRef.current?.cancel();
    const duration = componentMotionMs('search', 'regular');
    try {
      if (motion === 'soft') {
        animRef.current = bar.animate(SOFT_KEYFRAMES, {
          duration,
          easing: EASING,
          fill: 'forwards',
        });
        return;
      }
      const rect = typeof bar.getBoundingClientRect === 'function' ? bar.getBoundingClientRect() : null;
      const endWidth = Math.max(0, Math.round(rect?.width ?? 0));
      const startWidth = Math.max(0, Math.round(endWidth * 0.82));
      const computed =
        typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
          ? window.getComputedStyle(bar).borderRadius
          : '';
      const endRadius = computed && computed !== '0px' ? computed : '12px';
      const morphFrames: Keyframe[] = [
        { width: `${startWidth}px`, borderRadius: '9999px', opacity: 0.65 },
        { width: `${endWidth}px`, borderRadius: endRadius, opacity: 1 },
      ];
      animRef.current = bar.animate(morphFrames, {
        duration,
        easing: EASING,
        fill: 'forwards',
      });
    } catch {
      // animate 抛错不影响可见性，吞掉即可。
      animRef.current = null;
    }
  }, []);

  return { barRef, expand };
}
