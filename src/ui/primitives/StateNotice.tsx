import type { ReactNode } from 'react';

export type NoticeKind =
  | 'loading'
  | 'empty-data'
  | 'empty-query'
  | 'unset-scope'
  | 'complete'
  | 'incomparable'
  | 'unknown'
  | 'cached'
  | 'error'
  | 'success';

export interface StateNoticeProps {
  kind: NoticeKind;
  /** EC1c：空态可以没有标题；其它调用点仍传 title，输出不变 */
  title?: string;
  description?: string;
  /** 2026-12-14 设计检查：个别页面承载正文的说明需要更高对比度，按调用点覆盖 */
  descriptionClassName?: string;
  action?: ReactNode;
  testId?: string;
  /**
   * EC1b：空态专用布局——标题/按钮/文案全部居中，顺序为 标题 → 按钮 → 文案。
   * 默认 'default' 保持原有左对齐结构，其它调用点不受影响。
   */
  layout?: 'default' | 'stacked-center';
}

const STYLE: Record<NoticeKind, string> = {
  loading: 'bg-slate-50 text-slate-500',
  'empty-data': 'bg-slate-50 text-slate-500',
  'empty-query': 'bg-slate-50 text-slate-500',
  'unset-scope': 'bg-amber-50 text-amber-800',
  complete: 'bg-emerald-50 text-emerald-800',
  incomparable: 'bg-amber-50 text-amber-800',
  unknown: 'bg-amber-50 text-amber-800',
  cached: 'bg-slate-50 text-slate-500',
  error: 'bg-rose-50 text-rose-700',
  success: 'bg-emerald-50 text-emerald-800',
};

/**
 * 可恢复状态反馈（2026-10-24 统一控件）。
 *
 * 只展示传入的状态，**不推断**领域事实：调用方必须自己分清
 * 无数据 / 无匹配 / 全收齐 / 未设置 / 不可计算 / 待确认 / 缓存 / 失败。
 * 失败用 alert 播报；其余用 status，内容变化才播报，页面不要为轮询重复挂载。
 */
export function StateNotice({ kind, title, description, descriptionClassName = 'text-xs opacity-90', action, testId, layout = 'default' }: StateNoticeProps) {
  const tone = STYLE[kind];
  if (layout === 'stacked-center') {
    return (
      <div
        className={`rounded-xl px-3 py-2 ${tone}`}
        role={kind === 'error' ? 'alert' : 'status'}
        data-testid={testId ?? `notice-${kind}`}
      >
        <div className="flex flex-col items-center text-center">
          {title ? <p className="text-sm font-medium">{title}</p> : null}
          {action ? <div className="mt-2 flex justify-center">{action}</div> : null}
          {description ? <p className={`mt-0.5 ${descriptionClassName}`}>{description}</p> : null}
        </div>
      </div>
    );
  }
  return (
    <div
      className={`rounded-xl px-3 py-2 ${tone}`}
      role={kind === 'error' ? 'alert' : 'status'}
      data-testid={testId ?? `notice-${kind}`}
    >
      {title ? <p className="text-sm font-medium">{title}</p> : null}
      {description ? <p className={`mt-0.5 ${descriptionClassName}`}>{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
