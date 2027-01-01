import { createContext, useContext, type RefObject } from 'react';
import { useSlidePanel, type UseSlidePanelResult } from './useSlidePanel';

/**
 * 可收起右侧筛选 / 右栏的共享上下文。
 *
 * 外层组件（RailLayout / Collection）持有「展开还是收起」的状态和最近一次点击的开关按钮；
 * 真正的右侧面板组件只负责把自己的节点 ref 交给 useCollapsibleRailPanel，
 * 由控制器统一处理 data-sp-ready、translate、inert、焦点与 Esc。
 */
export interface CollapsibleRailContextValue {
  /** 当前是否展开 */
  open: boolean;
  /** 是否处于需要滑入滑出的布局（目前只在横屏启用） */
  enabled: boolean;
  /** 展开 / 收起变化（含 Esc 触发的收起），外层据此更新状态 */
  onOpenChange: (open: boolean) => void;
  /** 外层标题栏里的收起 / 展开按钮调用，带上当前按钮用于关闭后还焦点 */
  requestToggle: (trigger?: HTMLElement | null) => void;
  /** 面板展开时取最近一次点击的开关按钮，作为关闭后的焦点落点 */
  getReturnTo: () => HTMLElement | null;
}

export const CollapsibleRailContext = createContext<CollapsibleRailContextValue | null>(null);

export function useCollapsibleRailContext(): CollapsibleRailContextValue | null {
  return useContext(CollapsibleRailContext);
}

/** 给当前右侧面板挂上滑入滑出控制器；没有外层上下文（如独立单测）时保持普通内容。 */
export function useCollapsibleRailPanel<T extends HTMLElement>(
  ref: RefObject<T | null>,
): UseSlidePanelResult {
  const ctx = useCollapsibleRailContext();
  return useSlidePanel(ref, {
    open: ctx?.open ?? true,
    enabled: ctx?.enabled ?? false,
    side: 'right',
    // 筛选列 / 右栏展开时把焦点落在面板容器上，不自动聚焦里面的搜索框；
    // 用户按 Tab 后再进入第一个控件，Esc 关闭时焦点仍回到原来的开关按钮。
    focusPanel: true,
    onOpenChange: ctx?.onOpenChange,
    getReturnTo: ctx?.getReturnTo,
  });
}
