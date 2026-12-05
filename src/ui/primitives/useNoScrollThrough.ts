/**
 * 吃掉横屏筛选栏上的滚动：不让它自己滚、也不让事件穿透到外侧页面（2026-12-05）。
 *
 * 用户口径：精灵背包 / 母本页横屏右侧筛选栏「完全不可滚，滑它时外侧页面也不动」。
 * CSS 的 overflow:hidden 只禁栏内滚动，事件仍会冒泡给页面；这里在 document 捕获阶段
 * 判断事件目标是否落在筛选栏内，命中就 preventDefault + stopPropagation。
 *
 * 用事件委托而不是绑元素 ref：元素随视图切换条件渲染，委托无需关心挂载时机。
 * 只在 active（横屏）时启用；下拉菜单内部放行，保留选项滚动。
 */
import { useEffect } from 'react';

const FILTER_SELECTORS = [
  '.inventory-filter-only', // 精灵背包横屏筛选栏 + 仿真背包筛选栏
  '.collection-rail', // 母本 / 种公页横屏筛选栏
];

/** 下拉菜单内部要能滚选项，命中这些 role 就放行 */
const MENU_SELECTOR = '[role="group"], [role="radiogroup"], [role="listbox"]';

export function useNoScrollThrough(active = true): void {
  useEffect(() => {
    if (!active) return;
    const block = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      // 菜单内部放行
      if (target.closest(MENU_SELECTOR)) return;
      if (!FILTER_SELECTORS.some((selector) => target.closest(selector))) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('wheel', block, { passive: false, capture: true });
    document.addEventListener('touchmove', block, { passive: false, capture: true });
    return () => {
      document.removeEventListener('wheel', block, { capture: true });
      document.removeEventListener('touchmove', block, { capture: true });
    };
  }, [active]);
}
