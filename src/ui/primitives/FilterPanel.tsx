import type { ReactNode } from 'react';
import { TOOL_CARD } from './styles';

export interface FilterPanelProps {
  title: string;
  /** 常显摘要（未选时写「不限」等单位自己的语义） */
  summary?: string;
  /** 「已选」摘要位置（2026-12-19）：默认顶部保持其它页面不变；精灵背包显式指定底部。 */
  summaryPosition?: 'top' | 'bottom';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onClear?: () => void;
  clearLabel?: string;
  /** 紧凑档：贴在搜索框下面时上下留白更小（精灵背包用） */
  dense?: boolean;
  /** 是否显示「筛选」折叠按钮（精灵背包不要，2026-12-09 标注：移除），否时内容常显 */
  collapsible?: boolean;
  testId?: string;
  toggleTestId?: string;
  clearTestId?: string;
  summaryTestId?: string;
  /** 标题右侧、清除按钮左侧的附加控件（如卡片列数切换） */
  headerExtra?: ReactNode;
  /** 横屏三行头部（提供时替代默认的一行头部） */
  headerOverride?: ReactNode;
  children: ReactNode;
}

/**
 * 可折叠的本页筛选工具区（2026-10-24 统一控件）。
 *
 * 只负责展开收起、摘要与清除按钮的外观；「清除」清什么由页面决定
 * （不能清目标、计划、复制勾选或发布草稿）。
 */
export function FilterPanel({
  title,
  summary,
  summaryPosition = 'top',
  open = true,
  onOpenChange = () => undefined,
  onClear,
  clearLabel = '清除',
  dense = false,
  collapsible = true,
  testId,
  toggleTestId,
  clearTestId,
  summaryTestId,
  headerExtra,
  headerOverride,
  children,
}: FilterPanelProps) {
  const summaryNode = summary ? (
    <p
      className={`text-xs text-slate-500 ${
        summaryPosition === 'bottom' ? 'mt-1.5 border-t border-slate-100 pt-1.5' : 'mt-0.5'
      }`}
      data-testid={summaryTestId}
    >
      {summary}
    </p>
  ) : null;
  return (
    <section
      className={dense ? 'rounded-xl bg-white px-2 pb-2 pt-0.5 shadow-sm' : TOOL_CARD}
      data-testid={testId}
    >
      {headerOverride ?? (
      <div className="flex flex-nowrap items-center justify-between gap-x-1 gap-y-1 whitespace-nowrap">
        {/* REGRESS 2026-12-19：筛选行不加 flex-wrap，避免 cqw 字号放大后「重置」被挤到第二行 */}
        {collapsible ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => onOpenChange(!open)}
            data-testid={toggleTestId}
            className="mr-auto min-h-[26px] shrink-0 whitespace-nowrap text-[10px] font-medium text-emerald-700"
          >
            {title}
            <span aria-hidden="true" className="ml-1 text-[10px] text-slate-400">
              {open ? '▲' : '▼'}
            </span>
          </button>
        ) : null}
        {headerExtra}
        {onClear ? (
          <button
            type="button"
            onClick={onClear}
            data-testid={clearTestId}
            className="ml-auto min-h-[26px] shrink-0 whitespace-nowrap rounded-md border border-red-200 bg-red-50 px-1.5 text-[10px] font-medium text-red-600 transition hover:bg-red-100"
          >
            {clearLabel}
          </button>
        ) : null}
      </div>
      )}
      {summaryPosition === 'top' ? summaryNode : null}
      {open || !collapsible ? (
        <div className={`mt-2 ${dense ? 'space-y-1.5' : 'space-y-2.5'}`}>{children}</div>
      ) : null}
      {summaryPosition === 'bottom' ? summaryNode : null}
    </section>
  );
}
