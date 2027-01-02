import type { ReactNode } from 'react';

export interface SubpageHeaderProps {
  /** 居中标题（传 center 时可省略） */
  title?: string;
  /** 居中自定义内容（如附近奇遇的「跑图雷达 | 赛季奇遇」分段滑块），传入时替代 title */
  center?: ReactNode;
  /** 右侧自定义操作区；不传时保留等宽 w-9 占位，让标题或分段滑块严格居中 */
  right?: ReactNode;
  onBack: () => void;
  backAriaLabel?: string;
  backTestId?: string;
  testId?: string;
  maxWidthClass?: string;
  /** 吸顶偏移类：默认吸附在 47px「小布助手」通栏正下方；独立滚动层内（如珍稀日历）传 top-0 */
  stickyTopClass?: string;
}

/**
 * 4 个拓展玩法二级页（附近奇遇 / 精灵赐福 / 家园记录 / 珍稀日历）的统一原生窗口顶栏（样式 B · HarmonyOS NEXT 风格）：
 * - 用 `<header data-mat="appbar">` 而非 `div.sticky.top-0`，避免横屏主导航的左栏 CSS 规则误命中；
 * - 顶部 22px 大圆角画布自然托起，左侧圆角方形返回按钮 + 左对齐大字号标题（或附近分段滑块），右侧轻量标识或自定义操作。
 */
export function SubpageHeader({
  title,
  center,
  right,
  onBack,
  backAriaLabel = '返回',
  backTestId,
  testId = 'subpage-header',
  maxWidthClass = 'max-w-2xl',
  stickyTopClass = 'top-[47px]',
}: SubpageHeaderProps) {
  return (
    <header
      data-mat="appbar"
      data-testid={testId}
      className={`sticky ${stickyTopClass} z-30 rounded-t-[22px] bg-[color-mix(in_srgb,var(--color-page)_92%,transparent)] backdrop-blur-md`}
    >
      <div className={`mx-auto flex ${maxWidthClass} items-center justify-between gap-2 px-3.5 py-2.5`}>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            aria-label={backAriaLabel}
            data-testid={backTestId}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line-soft bg-surface text-ink-strong shadow-xs transition-all active:scale-95 active:bg-surface-sunken"
          >
            <svg
              viewBox="0 0 24 24"
              className="size-[18px]"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>

          {center ? (
            <div className="flex min-w-0 items-center">{center}</div>
          ) : (
            <h2 className="min-w-0 truncate text-[15px] font-bold tracking-tight text-ink-strong">
              {title}
            </h2>
          )}
        </div>

        {right != null ? (
          <div className="flex shrink-0 items-center">{right}</div>
        ) : (
          <span className="shrink-0 text-[11px] font-medium text-ink-muted" aria-hidden="true">
            拓展玩法
          </span>
        )}
      </div>
    </header>
  );
}
