import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLockBodyScroll } from './useLockBodyScroll';

/**
 * 弹层基础（2026-10-24 重构任务 3）：只负责展示与交互基础，不掺业务。
 *
 * - 具名 dialog / aria-modal；打开聚焦内部，关闭把焦点还给触发元素
 * - Tab / Shift+Tab 在弹层内循环，不逃到背景
 * - Esc 只关最上层弹层（嵌套确认不会一起关）
 * - 打开期间锁定背景滚动；多个弹层用计数，内层关闭不会提前解锁
 */
export interface ModalSurfaceProps {
  open: boolean;
  title: string;
  placement?: 'dialog' | 'sheet';
  onClose: () => void;
  children: ReactNode;
  /** 固定在底部、不随正文滚动的动作区 */
  footer?: ReactNode;
  /** 面板宽度档位（默认 md；内容密集的列表用 lg/xl） */
  size?: 'md' | 'lg' | 'xl';
  testId?: string;
  closeTestId?: string;
  backdropTestId?: string;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * 打开动画（2026-12-10）：遮罩淡入 + 弹窗本体淡入/微缩放/微上移。
 * 只在打开时播一次（不做退场，卸载即走）；`backwards` 让首帧就落在 from，
 * 结束不回填结束帧，避免弹窗上长期残留 transform 影响内部 fixed 子元素。
 * 系统开启「减少动画」时不播。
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
.roco-modal-scrim {
  animation: roco-modal-scrim-in 165ms ease-out backwards;
}
.roco-modal-panel {
  animation: roco-modal-panel-in 200ms ease-out backwards;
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

export function ModalSurface({
  open,
  title,
  placement = 'dialog',
  onClose,
  children,
  footer,
  size = 'md',
  testId,
  closeTestId,
  backdropTestId,
}: ModalSurfaceProps) {
  useLockBodyScroll(open);
  const titleId = useId();
  const modalId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  // 调用方的 onClose 常是内联箭头：放进 ref，避免每次父组件渲染都拆掉焦点/滚动锁
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement as HTMLElement | null;
    stack.push(modalId);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || stack[stack.length - 1] !== modalId) return;
      event.preventDefault();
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
  }, [open, modalId]);

  if (!open) return null;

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

  return createPortal(
    <div
      className={`fixed inset-0 z-[100] flex justify-center ${
        placement === 'sheet' ? 'items-end p-0' : 'items-center p-4'
      }`}
      data-testid={testId}
    >
      <button
        type="button"
        aria-label="关闭弹层"
        onClick={onClose}
        data-testid={backdropTestId}
        className="roco-modal-scrim absolute inset-0 bg-[var(--color-scrim)]"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onPanelKeyDown}
        style={{ maxHeight: '85dvh', boxShadow: 'var(--shadow-sheet)' }}
        className={`roco-modal-panel relative flex max-h-[85vh] w-full ${
          size === 'xl' ? 'max-w-2xl' : size === 'lg' ? 'max-w-lg' : 'max-w-md'
        } flex-col overflow-hidden rounded-2xl border border-[color:var(--color-hero-line)] bg-white focus:outline-none ${
          placement === 'sheet' ? 'rounded-t-2xl' : 'rounded-2xl'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 px-4 py-2">
          <h2 id={titleId} className="text-base font-semibold text-slate-900">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            data-testid={closeTestId}
            className="min-h-[44px] min-w-[44px] shrink-0 rounded-full text-lg leading-none text-slate-400"
          >
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer ? (
          <div
            className={`shrink-0 border-t border-slate-100 p-3 ${
              placement === 'sheet' ? 'pb-[max(0.75rem,env(safe-area-inset-bottom))]' : ''
            }`}
          >
            {footer}
          </div>
        ) : null}
      </div>
      <style>{MODAL_ANIMATION_CSS}</style>
    </div>,
    document.body,
  );
}
