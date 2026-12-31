import type { ReactNode } from 'react';
import type { PetTag } from '../../domain/petFilters';
import { bodyMedalIconByLabel, rarityIcon, voiceMedalIconByLabel } from '../../domain/petIcons';

/** 体型 / 声音 / 稀有度的图标 chip；背包与集市共用。 */
function filterOptionIcon(
  kind: string,
  label: string,
  extremeMode: boolean,
  compact: boolean,
  large = true,
) {
  const sizeClass = large ? 'h-6 w-6' : compact ? 'h-3 w-3' : 'h-4 w-4';
  if (kind === 'body') {
    const medalLabel = extremeMode ? (label === '大块头' ? '满体重' : '零体重') : label;
    const src = bodyMedalIconByLabel(medalLabel);
    return src ? <img src={src} alt="" className={`${sizeClass} shrink-0`} /> : null;
  }
  if (kind === 'voice') {
    const medalLabel = extremeMode ? (label === '婉转声' ? '+100' : '-100') : label;
    const src = voiceMedalIconByLabel(medalLabel);
    return src ? <img src={src} alt="" className={`${sizeClass} shrink-0`} /> : null;
  }
  const rarityKind =
    label === '异色炫彩' ? 'shiny-colorful' : label === '异色' ? 'shiny' : label === '炫彩' ? 'colorful' : null;
  const src = kind === 'shiny' ? rarityIcon(rarityKind) : null;
  return src ? <img src={src} alt="" className={`${sizeClass} shrink-0`} /> : null;
}

export interface FilterOptionRowProps {
  kind: string;
  label?: string;
  tags: PetTag[];
  selected: ReadonlySet<string>;
  counts: Record<string, number>;
  onToggle: (tagId: string) => void;
  onClear?: () => void;
  extremeMode?: boolean;
  trailing?: ReactNode;
  compact?: boolean;
  className?: string;
  /** 保留旧页面的测试 id 前缀（如 market-nature），不传时沿用 filter-opt-*。 */
  testIdPrefix?: string;
  /** 文字 chip 是否把计数写进可见文案（背包默认不写，集市写）。 */
  showCount?: boolean;
  /** 图标 chip 是否叠加计数徽标（背包默认不叠加，集市叠加）。 */
  showIconCount?: boolean;
  /** 0 命中的选项是否禁用（默认禁用；集市奖牌要允许点选） */
  disableZeroCount?: boolean;
  /**
   * 图标 chip 的选中态（2026-12-08 用户标注）：
   * - `fill`（默认）：选中盖绿色底，背包沿用；
   * - `outline`：选中只留深色描边，奖牌本身不变色，集市体型 / 声音用。
   */
  selectedTone?: 'fill' | 'outline';
  /** 无命中时是否禁用；集市筛选要求全集可选，传 false。 */
}

export function FilterOptionRow({
  kind,
  label,
  tags,
  selected,
  counts,
  onToggle,
  onClear,
  extremeMode = false,
  trailing,
  compact = false,
  className,
  testIdPrefix,
  showCount = false,
  showIconCount = false,
  disableZeroCount = true,
  selectedTone = 'fill',
}: FilterOptionRowProps) {
  const hasSelectedFilter = Array.from(selected).some((id) => id.startsWith(`${kind}:`));

  return (
    <div
      className={`flex min-w-0 items-start ${compact ? 'gap-0.5' : 'gap-1'} ${className ?? 'w-full'}`}
      data-testid={`filter-row-${kind}`}
    >
      {label ? (
        <span
          className={`${compact ? 'w-7 whitespace-nowrap' : 'w-8'} shrink-0 self-center text-[11px] font-medium text-slate-600`}
        >
          {label}
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-nowrap items-center justify-start gap-1 overflow-x-auto whitespace-nowrap">
        {onClear ? (
          <button
            type="button"
            aria-pressed={!hasSelectedFilter}
            onClick={onClear}
            className={`inline-flex min-h-[31px] shrink-0 items-center justify-center gap-1 rounded-md border px-1 text-[12px] py-0.5 transition ${
              hasSelectedFilter
                ? 'bg-slate-100 font-medium text-slate-500'
                : 'bg-emerald-500 font-semibold text-white shadow'
            }`}
            data-testid={`filter-unlimited-${kind}`}
          >
            不限
          </button>
        ) : null}
        {tags.map((tag) => {
          const on = selected.has(tag.id);
          const count = counts[tag.id] ?? 0;
          const icon = filterOptionIcon(kind, tag.label, extremeMode, compact, true);
          const testId = testIdPrefix
            ? `${testIdPrefix}-${tag.label}`
            : `filter-opt-${kind}-${tag.id}`;
          if (icon) {
            return (
              <button
                key={tag.id}
                type="button"
                aria-pressed={on}
                aria-label={tag.label}
                disabled={disableZeroCount && count === 0 && !on}
                onClick={() => onToggle(tag.id)}
                data-testid={testId}
                className={`relative inline-flex min-h-[31px] shrink-0 items-center justify-center rounded-md border-2 px-1 transition disabled:cursor-not-allowed disabled:opacity-30 ${
                  on
                    ? selectedTone === 'outline'
                      ? 'border-slate-800 bg-transparent'
                      : 'border-emerald-500 bg-emerald-100 shadow-sm'
                    : 'border-transparent bg-transparent'
                }`}
                title={`${tag.label} ${count} 只`}
              >
                {icon}
                {showIconCount ? (
                  <span
                    aria-hidden="true"
                    className="absolute -right-0.5 -top-0.5 rounded-full bg-slate-700 px-1 text-[8px] font-semibold leading-3 text-white"
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            );
          }
          return (
            <button
              key={tag.id}
              type="button"
              aria-pressed={on}
              disabled={disableZeroCount && count === 0 && !on}
              onClick={() => onToggle(tag.id)}
              data-testid={testId}
              className={`inline-flex min-h-[31px] shrink-0 items-center justify-center gap-1 rounded-md border px-1 text-[12px] py-0.5 transition disabled:cursor-not-allowed ${
                on
                  ? 'bg-emerald-500 font-semibold text-white shadow'
                  : 'bg-slate-100 font-medium text-slate-500 disabled:text-slate-300'
              }`}
              title={`${tag.label} ${count} 只`}
            >
              <span>{tag.label}</span>
              {showCount ? <span className="text-[10px] opacity-80">({count})</span> : null}
            </button>
          );
        })}
      </div>
      {trailing}
    </div>
  );
}
