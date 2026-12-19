import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import {
  SLIDE_PANEL_DURATION,
  SLIDE_PANEL_EASING,
  slidePanel,
  type SlidePanelController,
  type SlidePanelOptions,
} from './slidePanel';

export interface UseSlidePanelOptions extends SlidePanelOptions {
  /** 当前是否展开（受控） */
  open: boolean;
  /** 是否启用滑入滑出；关闭时（例如竖屏不显示侧栏）面板完全恢复成普通内容 */
  enabled?: boolean;
  /** 展开 / 收起变化时通知调用方（Esc 等面板内部触发的收起也走这里） */
  onOpenChange?: (open: boolean) => void;
  /** 展开时没有显式触发按钮可传时，从这里取最近一次点击的开关（如外层标题栏里的按钮） */
  getReturnTo?: () => HTMLElement | null;
}

export interface UseSlidePanelResult {
  /** 请求展开；可传入关闭后要还焦点的那颗按钮 */
  requestOpen: (returnTo?: HTMLElement | null) => void;
  /** 请求收起 */
  requestClose: () => void;
  /** 请求切换 */
  requestToggle: (returnTo?: HTMLElement | null) => void;
}

/**
 * 给受控的可折叠侧栏接上 slidePanel。
 *
 * 面板 DOM 常驻、不按开合卸载：调用方把 `data-open={open ? 'true' : 'false'}`
 * 写在面板上，这里在 layout effect 里同步控制器（inert / 焦点 / Esc / 过渡变量）。
 * `enabled=false` 时控制器不装，面板没有任何隐藏属性，仍是普通内容。
 */
export function useSlidePanel<T extends HTMLElement>(
  ref: RefObject<T | null>,
  {
    open: desiredOpen,
    enabled = true,
    side = 'right',
    duration = SLIDE_PANEL_DURATION,
    easing = SLIDE_PANEL_EASING,
    moveFocus = true,
    focusPanel = false,
    ignoreReducedMotion = false,
    onOpenChange,
    getReturnTo,
  }: UseSlidePanelOptions,
): UseSlidePanelResult {
  const controllerRef = useRef<SlidePanelController | null>(null);
  const returnToRef = useRef<HTMLElement | null>(null);
  const desiredOpenRef = useRef(desiredOpen);
  desiredOpenRef.current = desiredOpen;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const getReturnToRef = useRef(getReturnTo);
  getReturnToRef.current = getReturnTo;
  const syncingRef = useRef(false);

  const consumeTrigger = () => {
    const trigger = returnToRef.current ?? getReturnToRef.current?.() ?? null;
    returnToRef.current = null;
    return trigger;
  };

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel || !enabled) return;

    let controller: SlidePanelController;
    try {
      controller = slidePanel(panel, {
        side,
        duration,
        easing,
        moveFocus,
        focusPanel,
        ignoreReducedMotion,
      });
    } catch {
      // 脚本出错 / 环境不支持时不让页面跟着崩：面板没被加上 data-sp-ready，
      // 继续按普通文档流内容显示，其余部分照常可用。
      controllerRef.current = null;
      return;
    }
    controllerRef.current = controller;

    const onAnnounce = (event: Event) => {
      if (syncingRef.current) return;
      const open = (event as CustomEvent<{ open: boolean }>).detail.open;
      onOpenChangeRef.current?.(open);
    };
    panel.addEventListener('panelchange', onAnnounce);

    // 面板上的 data-open 是调用方初始渲染值；若两者不同步，在这里补一次。
    const trigger = consumeTrigger();
    syncingRef.current = true;
    try {
      if (desiredOpenRef.current && !controller.isOpen) controller.open(trigger);
      else if (!desiredOpenRef.current && controller.isOpen) controller.close();
    } finally {
      syncingRef.current = false;
    }

    return () => {
      panel.removeEventListener('panelchange', onAnnounce);
      if (controllerRef.current === controller) controllerRef.current = null;
      controller.destroy();
    };
  }, [ref, enabled, side, duration, easing, moveFocus, focusPanel, ignoreReducedMotion]);

  useLayoutEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    const trigger = consumeTrigger();
    syncingRef.current = true;
    try {
      if (desiredOpen && !controller.isOpen) controller.open(trigger);
      else if (!desiredOpen && controller.isOpen) controller.close();
    } finally {
      syncingRef.current = false;
    }
  }, [desiredOpen, enabled]);

  const requestOpen = useCallback((returnTo?: HTMLElement | null) => {
    if (desiredOpenRef.current) return;
    if (returnTo) returnToRef.current = returnTo;
    onOpenChangeRef.current?.(true);
  }, []);

  const requestClose = useCallback(() => {
    if (!desiredOpenRef.current) return;
    returnToRef.current = null;
    onOpenChangeRef.current?.(false);
  }, []);

  const requestToggle = useCallback(
    (returnTo?: HTMLElement | null) => {
      if (desiredOpenRef.current) requestClose();
      else requestOpen(returnTo);
    },
    [requestClose, requestOpen],
  );

  return { requestOpen, requestClose, requestToggle };
}
