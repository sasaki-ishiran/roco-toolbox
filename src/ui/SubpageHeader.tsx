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
 * 4 个拓展玩法二级页（附近奇遇 / 精灵赐福 / 家园记录 / 珍稀日历）的统一悬浮磨砂返回顶栏：
 * - 用 `<header data-mat="appbar">` 而非 `div.sticky.top-0`，避免横屏主导航的左栏 CSS 规则误命中；
 * - 去掉笨重的全宽白底条与第二条硬 border-b，改为轻透渐隐底 + 悬浮磨砂圆形返回键 + 悬浮磨砂标题/分段胶囊；
 * - 右侧无操作时保留等宽 w-9 占位以严格居中。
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
      className={`sticky ${stickyTopClass} z-30 bg-[linear-gradient(to_bottom,var(--color-page)_0%,color-mix(in_srgb,var(--color-page)_86%,transparent)_68%,transparent_100%)]`}
    >
      <div className={`mx-auto flex ${maxWidthClass} items-center justify-between gap-2 px-3 py-2`}>
        <button
          type="button"
          onClick={onBack}
          aria-label={backAriaLabel}
          data-testid={backTestId}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[color-mix(in_srgb,var(--color-line-soft)_85%,transparent)] bg-[color-mix(in_srgb,var(--color-surface)_85%,transparent)] text-ink-strong shadow-sm backdrop-blur-md transition-all active:scale-95 active:bg-surface-sunken"
        >
          <svg
            viewBox="0 0 24 24"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>

        <div className="flex min-w-0 flex-1 items-center justify-center">
          {center ?? (
            <h2 className="inline-flex h-9 max-w-full items-center rounded-full border border-[color-mix(in_srgb,var(--color-line-soft)_80%,transparent)] bg-[color-mix(in_srgb,var(--color-surface)_82%,transparent)] px-4 text-[13px] font-semibold tracking-wide text-ink-strong shadow-sm backdrop-blur-md">
              <span className="truncate">{title}</span>
            </h2>
          )}
        </div>

        {right != null ? (
          <div className="flex shrink-0 items-center">{right}</div>
        ) : (
          <span className="h-9 w-9 shrink-0" aria-hidden="true" />
        )}
      </div>
    </header>
  );
}
