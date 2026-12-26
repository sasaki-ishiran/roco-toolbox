/**
 * 侧边滑入滑出（Slide in / out）控制器。
 *
 * 默认面板只是页面里的普通内容；装上以后才由 `data-sp-ready` 接管成贴边抽屉。
 * 关闭 = `translate` 推到屏幕外 + `inert`；打开 = 去掉 `inert`，位移过渡回 0，
 * 把焦点移进面板。关闭时如果焦点仍在面板里，就把焦点还给打开前的触发按钮。
 * Escape 只在打开时挂在 document 上；样式只过渡 `translate` 一个属性
 * （时长、缓动由这里写到面板的 `--sp-duration`、`--sp-easing`）。
 *
 * 参考：https://donglang.linter.top/effects/slide-panel.md（MIT 效果库，按项目需要改写）。
 */

export const SLIDE_PANEL_DURATION = 320;
export const SLIDE_PANEL_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';

export type SlidePanelSide = 'left' | 'right';

export interface SlidePanelOptions {
  /** 从哪一边滑出，默认左侧 */
  side?: SlidePanelSide;
  /** 位移过渡时长（毫秒），默认 320 */
  duration?: number;
  /** 位移缓动，默认 cubic-bezier(0.32, 0.72, 0, 1) */
  easing?: string;
  /** 打开时是否把焦点移进面板，默认 true */
  moveFocus?: boolean;
  /**
   * 打开时把焦点落在哪：默认第一个可聚焦元素；筛选列传 true 时落在面板容器本身
   * （tabindex=-1），避免一展开就自动聚焦搜索框。之后 Tab 仍从面板内第一个控件继续。
   */
  focusPanel?: boolean;
  /** 演示用：强行忽略“减少动态”，默认 false */
  ignoreReducedMotion?: boolean;
}

export interface SlidePanelController {
  readonly isOpen: boolean;
  /** 打开面板；可显式传入关闭后要还焦点的那颗按钮 */
  open(returnTo?: HTMLElement | null): void;
  close(): void;
  toggle(returnTo?: HTMLElement | null): void;
  destroy(): void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const CONTROLLERS = new WeakMap<HTMLElement, SlidePanelController>();

const PANEL_ATTRS = [
  'data-sp-ready',
  'data-side',
  'data-open',
  'data-sp-motion',
  'inert',
  'tabindex',
] as const;

export function slidePanel(
  panel: HTMLElement,
  {
    side = 'left',
    duration = SLIDE_PANEL_DURATION,
    easing = SLIDE_PANEL_EASING,
    moveFocus = true,
    focusPanel = false,
    ignoreReducedMotion = false,
  }: SlidePanelOptions = {},
): SlidePanelController {
  CONTROLLERS.get(panel)?.destroy();

  // 记住装上之前的样子，destroy() 时按原样恢复（页面自己写的属性不动）。
  const before: Record<(typeof PANEL_ATTRS)[number], string | null> = {
    'data-sp-ready': panel.getAttribute('data-sp-ready'),
    'data-side': panel.getAttribute('data-side'),
    'data-open': panel.getAttribute('data-open'),
    'data-sp-motion': panel.getAttribute('data-sp-motion'),
    inert: panel.getAttribute('inert'),
    tabindex: panel.getAttribute('tabindex'),
  };

  let open = panel.getAttribute('data-open') === 'true';
  let destroyed = false;
  let returnTo: HTMLElement | null = null;

  const inlineTransition = panel.style.transition;
  let restoreFrame: number | null = null;
  const cancelPendingRestore = () => {
    if (restoreFrame !== null) {
      cancelAnimationFrame(restoreFrame);
      restoreFrame = null;
    }
  };
  try {
    panel.style.setProperty('--sp-duration', `${duration}ms`);
    panel.style.setProperty('--sp-easing', easing);
    panel.setAttribute('data-side', side === 'right' ? 'right' : 'left');
    if (ignoreReducedMotion) panel.setAttribute('data-sp-motion', '');
    panel.setAttribute('data-open', open ? 'true' : 'false');
    if (open) panel.removeAttribute('inert');
    else panel.setAttribute('inert', '');

    // 最后才加 data-sp-ready：这一刻 CSS 才把它变成抽屉。加的那一下先关掉过渡，
    // 避免面板从正常文档流的位置滑到屏幕外，页面一打开先露一下再滑走。
    // 2026-12-22 性能：恢复过渡放到下一帧，不再用 `void panel.offsetWidth` 强制同步回流
    // （多个面板同时挂载时每次 offsetWidth 都会把整页布局重算一遍）。
    panel.style.transition = 'none';
    panel.setAttribute('data-sp-ready', '');
    const restore = () => {
      restoreFrame = null;
      panel.style.transition = inlineTransition;
    };
    if (typeof requestAnimationFrame === 'function') restoreFrame = requestAnimationFrame(restore);
    else restore();
  } catch (error) {
    cancelPendingRestore();
    // 初始化中途出错时恢复原样：面板仍是正常内容，不能留下 inert / 位移。
    panel.style.removeProperty('--sp-duration');
    panel.style.removeProperty('--sp-easing');
    panel.style.transition = inlineTransition;
    for (const name of PANEL_ATTRS) {
      const value = before[name];
      if (value === null) panel.removeAttribute(name);
      else panel.setAttribute(name, value);
    }
    throw error;
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && open) controller.close();
  };

  const announce = () => {
    panel.dispatchEvent(new CustomEvent('panelchange', { detail: { open } }));
  };

  if (open) document.addEventListener('keydown', onKeyDown);

  const controller: SlidePanelController = {
    get isOpen() {
      return open;
    },

    open(returnToEl?: HTMLElement | null) {
      if (destroyed || open) return;
      open = true;
      const active = document.activeElement;
      const explicit = returnToEl && !panel.contains(returnToEl) ? returnToEl : null;
      returnTo =
        explicit ??
        (active instanceof HTMLElement && !panel.contains(active) ? active : null);

      panel.removeAttribute('inert');
      panel.setAttribute('data-open', 'true');
      document.addEventListener('keydown', onKeyDown);

      if (moveFocus) {
        if (focusPanel) {
          if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
          panel.focus({ preventScroll: true });
        } else {
          const first = panel.querySelector<HTMLElement>(FOCUSABLE);
          if (first) {
            first.focus({ preventScroll: true });
          } else {
            if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
            panel.focus({ preventScroll: true });
          }
        }
      }
      if (destroyed) return;
      announce();
    },

    close() {
      if (destroyed || !open) return;
      open = false;
      document.removeEventListener('keydown', onKeyDown);

      // 加 inert 后焦点会掉到 body；先记住它原来在不在面板里。
      const active = document.activeElement;
      const inside = active === document.body || active === null || panel.contains(active);
      panel.setAttribute('data-open', 'false');
      panel.setAttribute('inert', '');

      if (destroyed) return;
      if (inside && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
      returnTo = null;
      if (destroyed) return;
      announce();
    },

    toggle(returnToEl?: HTMLElement | null) {
      if (open) controller.close();
      else controller.open(returnToEl);
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelPendingRestore();
      document.removeEventListener('keydown', onKeyDown);
      panel.style.removeProperty('--sp-duration');
      panel.style.removeProperty('--sp-easing');
      panel.style.transition = inlineTransition;
      for (const name of PANEL_ATTRS) {
        const value = before[name];
        if (value === null) panel.removeAttribute(name);
        else panel.setAttribute(name, value);
      }
      returnTo = null;
      if (CONTROLLERS.get(panel) === controller) CONTROLLERS.delete(panel);
    },
  };

  CONTROLLERS.set(panel, controller);
  return controller;
}
