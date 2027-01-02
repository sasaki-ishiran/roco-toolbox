import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useBackStackEntry } from './historyBackStack';
import { SubpageHeader } from './SubpageHeader';

/**
 * 全局活跃拓展浮层计数：
 * - 让 App 顶栏零延迟感知「当前是否有拓展玩法浮层覆盖」，不依赖 MutationObserver；
 * - 多个浮层交接时安全维护 document.body.style.overflow 与 html.extension-overlay-open。
 */
let activeOverlayCount = 0;
let savedBodyOverflow: string | null = null;
const overlayListeners = new Set<() => void>();

function notifyOverlayListeners() {
  for (const listener of overlayListeners) listener();
}

function subscribeOverlayCount(listener: () => void) {
  overlayListeners.add(listener);
  return () => {
    overlayListeners.delete(listener);
  };
}

function getOverlayCountSnapshot(): number {
  return activeOverlayCount;
}

/** 当前是否有任意 `<ExtensionOverlay>` 处于打开状态。 */
export function useExtensionOverlayOpen(): boolean {
  return useSyncExternalStore(
    subscribeOverlayCount,
    getOverlayCountSnapshot,
    () => 0,
  ) > 0;
}

function acquireOverlayLock(extraRootClassName?: string) {
  if (typeof document === 'undefined') return () => {};
  const root = document.documentElement;
  if (activeOverlayCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    root.classList.add('extension-overlay-open');
  }
  activeOverlayCount += 1;
  if (extraRootClassName) root.classList.add(extraRootClassName);
  notifyOverlayListeners();

  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (extraRootClassName) root.classList.remove(extraRootClassName);
    activeOverlayCount = Math.max(0, activeOverlayCount - 1);
    if (activeOverlayCount === 0) {
      root.classList.remove('extension-overlay-open');
      document.body.style.overflow = savedBodyOverflow ?? '';
      savedBodyOverflow = null;
    }
    notifyOverlayListeners();
  };
}

/** 测量 App 顶栏位置：竖屏贴在「小布助手」通栏底部（覆盖下方 TabNav），横屏贴在左侧竖栏右侧。 */
function measureAppChromeBox(): { top: number; left: number } {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return { top: 0, left: 0 };
  }
  const header = document.querySelector<HTMLElement>(
    'header[data-app-header="true"], header[data-mat="appbar"]',
  );
  const host = (header?.parentElement ?? header) as HTMLElement | null;
  if (!header || !host) return { top: 0, left: 0 };

  const rect = host.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isSideRail = rect.height >= vh * 0.6 && rect.width <= vw * 0.5;
  if (isSideRail) {
    return { top: 0, left: Math.round(rect.width || host.offsetWidth) };
  }
  // 竖屏：优先取 <header> 自身布局高度（约 47px），让浮层盖住下方 44px TabNav 而不卸载 TabNav；
  // 若单测只给外层 chrome 容器设置了 offsetHeight（header.offsetHeight 为 0），则回落到 host.offsetHeight。
  const top = header.offsetHeight || host.offsetHeight;
  return { top, left: 0 };
}

/** 懒加载分块尚未就绪时的轻骨架占位（浮层与顶栏已在第 1 帧即时弹出，不干等白屏）。 */
export function ExtensionOverlayFallback() {
  return (
    <div
      className="mx-auto flex max-w-2xl flex-col gap-3 px-4 py-6"
      role="status"
      aria-live="polite"
      data-testid="extension-overlay-loading"
    >
      <div className="rounded-2xl border border-line-soft bg-surface p-4 shadow-card">
        <div className="h-4 w-28 animate-pulse rounded-full bg-surface-sunken" />
        <div className="mt-3 h-24 w-full animate-pulse rounded-xl bg-surface-sunken" />
      </div>
      <div className="rounded-2xl border border-line-soft bg-surface p-4 shadow-card">
        <div className="h-3.5 w-36 animate-pulse rounded-full bg-surface-sunken" />
        <div className="mt-2.5 h-3 w-full animate-pulse rounded-full bg-surface-sunken" />
        <div className="mt-2 h-3 w-2/3 animate-pulse rounded-full bg-surface-sunken" />
      </div>
      <p className="text-center text-xs text-ink-muted">加载中…</p>
    </div>
  );
}

export interface ExtensionOverlayProps {
  open: boolean;
  /** 顶栏大标题（4 个拓展玩法统一为：左圆角方形返回键 + 左对齐大标题） */
  title: string;
  onBack: () => void;
  backAriaLabel?: string;
  backTestId?: string;
  headerTestId?: string;
  overlayTestId?: string;
  ariaLabel?: string;
  headerRight?: ReactNode;
  headerMaxWidthClass?: string;
  /** 额外挂到 <html> 的类名（如珍稀日历兼容 rare-calendar-open） */
  extraRootClassName?: string;
  /** 是否由浮层自身接管全局返回栈（独立打开的珍稀日历传 true；路由驱动的页面由 App 统一管理） */
  manageBackStack?: boolean;
  backStackLabel?: string;
  /** 按 Esc 关闭根浮层（子弹层打开时由 isNestedOpen 拦截） */
  closeOnEscape?: boolean;
  isNestedOpen?: () => boolean;
  children: ReactNode;
}

/**
 * 统一拓展玩法浮层（珍稀刷新日历 / 附近奇遇 / 精灵赐福 / 家园记录）：
 * - 以 Portal 固定定位在 `document.body` 上，`z-40` 直接覆盖在未卸载的 `<TabNav>` 与首页之上；
 * - 底层文档高度 1px 不变、首页不设 `display:none`、不调用 `scrollTo`，退出瞬间首页零位移零闪烁；
 * - 内部采用 `flex-col` 隔离滚动：顶部 `shrink-0` 实色 `<SubpageHeader>` + 下方 `flex-1 overflow-y-auto` 正文区，
 *   彻底杜绝正文滚动穿插到顶栏下方；
 * - 顶栏在 `<Suspense>` 之外，点击入口第 1 帧即刻弹出浮层与无缝顶栏。
 */
export function ExtensionOverlay({
  open,
  title,
  onBack,
  backAriaLabel = '返回',
  backTestId,
  headerTestId = 'subpage-header',
  overlayTestId = 'extension-overlay',
  ariaLabel,
  headerRight,
  headerMaxWidthClass = 'max-w-2xl',
  extraRootClassName,
  manageBackStack = false,
  backStackLabel = 'extension-overlay',
  closeOnEscape = false,
  isNestedOpen,
  children,
}: ExtensionOverlayProps) {
  const [chromeBox, setChromeBox] = useState<{ top: number; left: number }>(() =>
    open ? measureAppChromeBox() : { top: 0, left: 0 },
  );

  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const isNestedOpenRef = useRef(isNestedOpen);
  isNestedOpenRef.current = isNestedOpen;

  useBackStackEntry(open && manageBackStack, () => onBackRef.current(), backStackLabel);

  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isNestedOpenRef.current?.()) return;
      e.preventDefault();
      onBackRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, closeOnEscape]);

  useEffect(() => {
    if (!open) return;
    const release = acquireOverlayLock(extraRootClassName);

    const measure = () => {
      const next = measureAppChromeBox();
      setChromeBox((cur) => (cur.top === next.top && cur.left === next.left ? cur : next));
    };
    measure();
    const raf = window.requestAnimationFrame(measure);
    const header = document.querySelector<HTMLElement>(
      'header[data-app-header="true"], header[data-mat="appbar"]',
    );
    const host = (header?.parentElement ?? null) as HTMLElement | null;
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (header) observer?.observe(header);
    if (host && host !== header) observer?.observe(host);

    let cancelled = false;
    void document.fonts?.ready?.then(() => {
      if (!cancelled) measure();
    }).catch(() => {});

    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    window.visualViewport?.addEventListener('resize', measure);

    return () => {
      cancelled = true;
      release();
      window.cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [open, extraRootClassName]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="roco-subpage-fullscreen fixed inset-x-0 bottom-0 z-40 flex flex-col bg-page"
      style={{ top: chromeBox.top, left: chromeBox.left }}
      data-testid={overlayTestId}
      data-extension-overlay="true"
      data-subpage-fullscreen="true"
      role="region"
      aria-label={ariaLabel ?? title}
    >
      <SubpageHeader
        title={title}
        right={headerRight}
        onBack={onBack}
        backAriaLabel={backAriaLabel}
        backTestId={backTestId}
        testId={headerTestId}
        maxWidthClass={headerMaxWidthClass}
        sticky={false}
      />
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-page"
        data-testid={`${overlayTestId}-scroll`}
      >
        <div className="min-h-full bg-page">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
