import { useCallback, useEffect, useRef } from 'react';

/**
 * 搜索栏平滑展开（2026-12-18，方案 docs/方案/搜索栏平滑展开-方案-2026-12-18.md）。
 *
 * 聚焦时以左侧为锚点把整个搜索条（input + 清除按钮的容器）从
 * scaleX(0.76)/opacity 0.65 展开到 scaleX(1)/opacity 1，560ms，
 * cubic-bezier(0.22, 1, 0.36, 1)。只动 transform / opacity，不改 width，
 * 不引起重排。基线就是最终态（可见），动画只是聚焦时的视觉增强。
 *
 * 渐进增强：减少动态、animate API 不存在或抛错时直接跳过，内容照样可见。
 */
const DURATION = 560;
const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const KEYFRAMES: Keyframe[] = [
  { transform: 'scaleX(0.76)', opacity: 0.65 },
  { transform: 'scaleX(1)', opacity: 1 },
];

export function useSearchBarExpand<T extends HTMLElement>() {
  const barRef = useRef<T | null>(null);
  const animRef = useRef<Animation | null>(null);

  // 卸载时取消在播动画，避免节点移除后回调落在已卸载的 DOM 上。
  useEffect(() => () => animRef.current?.cancel(), []);

  const expand = useCallback(() => {
    const bar = barRef.current;
    if (!bar) return;
    // API 不可用：基线仍可见，不隐藏任何内容。
    if (typeof bar.animate !== 'function') return;
    // 减少动态：直切最终态，不做横向拉伸。
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    // 重播前先收掉上一次，避免两次 focus 叠加。
    animRef.current?.cancel();
    try {
      animRef.current = bar.animate(KEYFRAMES, {
        duration: DURATION,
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
