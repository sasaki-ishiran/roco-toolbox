import { useLayoutEffect, useState } from 'react';

export interface SlidingHighlightBox {
  left: number;
  width: number;
  /** 只在需要换行的布局（如 2×2 网格）用；不读这两个值的地方可忽略。 */
  top?: number;
  height?: number;
}

const ZERO: SlidingHighlightBox = { left: 0, width: 0 };

/**
 * 量「当前选中元素」相对其 `offsetParent` 的 left / width，给滑动高亮块用（2026-12-10）。
 *
 * 用法：容器加 `relative`，高亮块写 `absolute inset-y-0` + `style={{ left, width }}`，
 * 容器里的按钮保持自己的外观（文字 / 字号 / 颜色 / 间距 / 选中字重都不动），只加 `relative z-10`
 * 让按钮盖在高亮块上面。
 *
 * - `activeEl` 为空（筛选区没渲染 / ref 还没挂上）时返回 `{ left: 0, width: 0 }`；
 * - 不设依赖数组：每次提交后重量一次，切换选中、计数变化导致按钮变宽都能跟上；
 * - 只有数值真的变了才 `setState`，否则「无依赖效果 + 每次新建对象」会把自己渲染成死循环。
 *
 * 注意：这里量的是 `offsetLeft / offsetWidth`，所以容器必须是 `relative`（否则 offsetParent
 * 会跑到更外层，left 偏出去），按钮本身可以被量，但不要给它加 `absolute`。
 */
export function useSlidingHighlight(activeEl: HTMLElement | null): SlidingHighlightBox {
  const [box, setBox] = useState<SlidingHighlightBox>(ZERO);

  useLayoutEffect(() => {
    const measure = (): void => {
      if (!activeEl) {
        setBox((prev) => (prev.left === 0 && prev.width === 0 ? prev : ZERO));
        return;
      }
      const left = activeEl.offsetLeft;
      const width = activeEl.offsetWidth;
      const top = activeEl.offsetTop;
      const height = activeEl.offsetHeight;
      setBox((prev) =>
        prev.left === left && prev.width === width && prev.top === top && prev.height === height
          ? prev
          : { left, width, top, height },
      );
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [activeEl]);

  return activeEl ? box : ZERO;
}
