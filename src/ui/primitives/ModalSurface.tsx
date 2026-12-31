import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useBackStackEntry } from '../historyBackStack';
import { useLockBodyScroll } from './useLockBodyScroll';

/**
 * 弹层基础（2026-10-24 重构任务 3）：只负责展示与交互基础，不掺业务。
 *
 * - 具名 dialog / aria-modal；打开聚焦内部，关闭把焦点还给触发元素
 * - Tab / Shift+Tab 在弹层内循环，不逃到背景
 * - Esc 只关最上层弹层（嵌套确认不会一起关）
 * - 打开期间锁定背景滚动；多个弹层用计数，内层关闭不会提前解锁
 * - 2026-12-22 材质与动效：一律居中（placement 仅保留 prop 兼容，不再有底部上滑布局）；
 *   对称入场/退场（退场结束后才卸载 portal、恢复焦点与滚动锁）
 */
export interface ModalSurfaceProps {
  open: boolean;
  title: string;
  /** 兼容旧调用；'sheet' 与 'dialog' 行为完全一致（一律居中） */
  placement?: 'dialog' | 'sheet';
  onClose: () => void;
  children: ReactNode;
  /** 固定在底部、不随正文滚动的动作区 */
  footer?: ReactNode;
  /** 面板宽度档位（默认 md；内容密集的列表用 lg/xl） */
  size?: 'md' | 'lg' | 'xl';
  /** 满屏弹层（待标注「手动指定父母」）：铺满视口、无圆角，仍保留弹层焦点/滚动锁。 */
  fullScreen?: boolean;
  /** 右上角关闭按钮文案；默认 ×。 */
  closeLabel?: string;
  /** 追加到面板的类名（响应式宽度等，如 `max-w-md sm:max-w-xl`）。 */
  panelClassName?: string;
  testId?: string;
  closeTestId?: string;
  backdropTestId?: string;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const EXIT_MS = 140;
const EXIT_MS_SOFT = 120;

/** 退场时长：关闭档 / 系统减少动态效果 / 组件「弹窗」已关 → 0（直接卸载）；轻柔档 120ms；完整档 140ms。 */
function getExitDuration(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 0;
  if (document.documentElement.getAttribute('data-motion') === 'off') return 0;
  // 组件级开关（2026-12-22 可选可关）：<html data-motion-off="modal …"> → 不播退场，直接卸载。
  const offParts = (document.documentElement.getAttribute('data-motion-off') ?? '').split(/\s+/);
  if (offParts.includes('modal')) return 0;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 0;
  if (document.documentElement.getAttribute('data-motion') === 'soft') return EXIT_MS_SOFT;
  return EXIT_MS;
}

/**
 * 入场/退场动画（2026-12-22）：
 * - 入场：遮罩淡入 165ms + 面板淡入/微缩放/微上移 200ms ease-out（`backwards`，结束不回填，
 *   避免弹窗上长期残留 transform 影响内部 fixed 子元素）
 * - 退场：遮罩淡出 + 面板淡出/缩回 .98，140ms（轻柔档 120ms）；退场结束才卸载 portal
 * - 2026-12-22 修订：弹窗面板始终是实底、不消费任何材质；弹窗外背景自带虚化
 *   （遮罩 blur(4px)），毛玻璃与液态玻璃都一样，只有材质选「无」时不虚化
 * - 关闭档 / 系统减少动态效果：不播动画
 */
const MODAL_ANIMATION_CSS = `
@keyframes roco-modal-scrim-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes roco-modal-panel-in {
  from { opacity: 0; transform: translateY(8px) scale(0.96); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes roco-modal-scrim-out {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes roco-modal-panel-out {
  from { opacity: 1; transform: translateY(0) scale(1); }
  to { opacity: 0; transform: translateY(0) scale(0.98); }
}
.roco-modal-scrim {
  animation: roco-modal-scrim-in 165ms ease-out backwards;
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}
.roco-modal-panel {
  animation: roco-modal-panel-in 200ms ease-out backwards;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
.roco-modal-scrim.roco-modal-closing {
  animation: roco-modal-scrim-out ${EXIT_MS}ms ease-in forwards;
}
.roco-modal-panel.roco-modal-closing {
  animation: roco-modal-panel-out ${EXIT_MS}ms ease-in forwards;
}
html[data-motion='soft'] .roco-modal-scrim.roco-modal-closing {
  animation-duration: ${EXIT_MS_SOFT}ms;
}
html[data-motion='soft'] .roco-modal-panel.roco-modal-closing {
  animation-duration: ${EXIT_MS_SOFT}ms;
}
/* 弹窗自带背景虚化；只有材质「无」关闭。 */
html[data-material='none'] .roco-modal-scrim {
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
html[data-motion='off'] .roco-modal-scrim,
html[data-motion='off'] .roco-modal-panel {
  animation: none;
}
/* 组件级开关「弹窗」关掉：不播入场/退场动画（退场由 getExitDuration 直接卸载）。 */
html[data-motion-off~='modal'] .roco-modal-scrim,
html[data-motion-off~='modal'] .roco-modal-panel {
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
  .roco-modal-scrim,
  .roco-modal-panel {
    animation: none;
  }
}
`;

/** 弹层栈：只有最上层响应 Esc */
const stack: string[] = [];

/** 退场期间保留的最后一次打开时的展示 props（父组件关闭时可能立刻清空 children/footer） */
interface ModalSnapshot {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  size: 'md' | 'lg' | 'xl';
  fullScreen: boolean;
  closeLabel?: string;
  testId?: string;
  closeTestId?: string;
  backdropTestId?: string;
}

export function ModalSurface({
  open,
  title,
  onClose,
  children,
  footer,
  size = 'md',
  fullScreen = false,
  closeLabel,
  panelClassName = '',
  testId,
  closeTestId,
  backdropTestId,
}: ModalSurfaceProps) {
  const titleId = useId();
  const modalId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  // 调用方的 onClose 常是内联箭头：放进 ref，避免每次父组件渲染都拆掉焦点/滚动锁
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  const openRef = useRef(open);
  openRef.current = open;

  // ---- presence：open→false 时先进入 closing 状态，退场结束再卸载 ----
  const [rendered, setRendered] = useState(open);
  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setRendered(true);
    } else if (rendered && getExitDuration() <= 0) {
      // 关闭档 / 减少动态效果：不播退场，直接卸载
      setRendered(false);
    }
  }
  const show = open || rendered;
  const closing = rendered && !open;

  const snapshotRef = useRef<ModalSnapshot>({
    title,
    children,
    footer,
    size,
    fullScreen,
    closeLabel,
    testId,
    closeTestId,
    backdropTestId,
  });
  if (open) {
    snapshotRef.current = {
      title,
      children,
      footer,
      size,
      fullScreen,
      closeLabel,
      testId,
      closeTestId,
      backdropTestId,
    };
  }
  const view = open
    ? { title, children, footer, size, fullScreen, closeLabel, testId, closeTestId, backdropTestId }
    : snapshotRef.current;

  useEffect(() => {
    if (open || !rendered) return;
    const duration = getExitDuration();
    if (duration <= 0) {
      setRendered(false);
      return;
    }
    const timer = window.setTimeout(() => setRendered(false), duration);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  // 退场期间保持滚动锁，卸载时才解锁
  useLockBodyScroll(show);

  // 统一接入全局返回栈：鼠标侧键 / 右键返回手势 / 系统返回优先关闭最顶层弹窗，不直接退出应用
  useBackStackEntry(
    open,
    () => {
      if (!openRef.current) return;
      onCloseRef.current();
    },
    testId ? `modal:${testId}` : modalId,
  );

  useEffect(() => {
    if (!show) return;
    restoreRef.current = document.activeElement as HTMLElement | null;
    stack.push(modalId);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || stack[stack.length - 1] !== modalId) return;
      event.preventDefault();
      // 已在退场中：不重复触发 onClose
      if (!openRef.current) return;
      onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);

    // 等 portal 内容提交后再聚焦
    const timer = window.setTimeout(() => panelRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      const index = stack.lastIndexOf(modalId);
      if (index >= 0) stack.splice(index, 1);
      restoreRef.current?.focus?.();
    };
  }, [show, modalId]);

  if (!show) return null;

  // 遮罩 / 关闭按钮 / Esc 统一走这里：退场中重复触发不重复调用 onClose
  const requestClose = () => {
    if (!openRef.current) return;
    onCloseRef.current();
  };

  const onPanelKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const focusables = panelRef.current
      ? [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
      : [];
    if (focusables.length === 0) {
      event.preventDefault();
      panelRef.current?.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!event.shiftKey && (active === last || !panelRef.current?.contains(active))) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && (active === first || active === panelRef.current)) {
      event.preventDefault();
      last.focus();
    }
  };

  const panelStyle: React.CSSProperties = view.fullScreen
    ? {
        height: '100dvh',
        maxHeight: 'none',
        boxShadow: 'none',
        background: 'var(--off-bg, #fff)',
      }
    : {
        maxHeight: '85dvh',
        background: 'var(--off-bg, #fff)',
        borderColor: 'var(--off-border, var(--color-hero-line))',
        boxShadow: 'var(--off-shadow, var(--shadow-sheet))',
      };

  return createPortal(
    <div
      className={`fixed inset-0 z-[100] flex justify-center ${
        view.fullScreen ? 'items-stretch p-0' : 'items-center p-4'
      }`}
      data-testid={view.testId}
      data-state={closing ? 'closing' : 'open'}
    >
      <button
        type="button"
        aria-label="关闭弹层"
        onClick={requestClose}
        data-testid={view.backdropTestId}
        className={`roco-modal-scrim absolute inset-0 bg-[var(--color-scrim)]${
          closing ? ' roco-modal-closing' : ''
        }`}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onPanelKeyDown}
        style={panelStyle}
        className={`roco-modal-panel relative flex w-full flex-col overflow-hidden bg-white focus:outline-none${
          closing ? ' roco-modal-closing' : ''
        } ${
          view.fullScreen
            ? 'h-[100dvh] max-h-none max-w-none rounded-none border-0'
            : `${
                view.size === 'xl' ? 'max-w-2xl' : view.size === 'lg' ? 'max-w-lg' : 'max-w-md'
              } max-h-[85vh] rounded-2xl border border-[color:var(--color-hero-line)]`
        } ${panelClassName}`}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[color:var(--color-hero-line)] px-4 py-2">
          <h2 id={titleId} className="text-base font-semibold text-[color:var(--color-ink-strong)]">
            {view.title}
          </h2>
          <button
            type="button"
            onClick={requestClose}
            aria-label="关闭"
            data-testid={view.closeTestId}
            className={`shrink-0 rounded-full text-lg leading-none text-ink-muted ${
              view.closeLabel
                ? 'min-h-[32px] min-w-[48px] px-2 text-sm text-[color:var(--color-ink-soft)] border border-[color:var(--color-hero-line)]'
                : 'min-h-[44px] min-w-[44px]'
            }`}
          >
            {view.closeLabel ?? '×'}
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{view.children}</div>
        {view.footer ? (
          <div className="shrink-0 border-t border-[color:var(--color-hero-line)] p-3">{view.footer}</div>
        ) : null}
      </div>
      <style>{MODAL_ANIMATION_CSS}</style>
    </div>,
    document.body,
  );
}
