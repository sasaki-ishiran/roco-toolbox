import type { ChoiceOption } from './InlineSelect';
import { STUDIO } from '../studioSkin';

export interface SegmentedControlProps {
  label: string;
  value: string;
  options: readonly ChoiceOption[];
  onValueChange: (value: string) => void;
  /** 每个分段的 data-testid */
  optionTestId?: (value: string) => string;
  className?: string;
  /** 皮肤：'studio' = 极简工作室（白底胶囊 + 纯黑选中）；默认不变 */
  tone?: 'default' | 'studio' | 'studio-dark';
}

/**
 * 互斥视角分段（2026-10-24 统一控件）。
 *
 * 用具名 group + aria-pressed，不用实现不完整的 tablist：
 * 一个分段只表示一种互斥视角，不把不同维度混成一排。
 */
export function SegmentedControl({
  label,
  value,
  options,
  onValueChange,
  optionTestId,
  tone = 'default',
  className = '',
}: SegmentedControlProps) {
  const studio = tone === 'studio' || tone === 'studio-dark';
  const dark = tone === 'studio-dark';
  return (
    <div
      role="group"
      aria-label={label}
      className={`flex gap-0.5 ${dark
            ? 'rounded-full border border-[color:var(--color-hero-line)] bg-[color:var(--color-hero-track)] p-[3px]'
            : studio
              ? STUDIO.segment
              : 'rounded-lg bg-slate-100 p-0.5'} ${className}`}
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            disabled={option.disabled}
            onClick={() => onValueChange(option.value)}
            data-testid={optionTestId?.(option.value)}
            className={`min-h-[30px] flex-1 px-2 text-xs disabled:cursor-not-allowed disabled:text-slate-300 ${
              studio
                ? dark
                  ? on
                    ? 'rounded-full bg-[color:var(--color-hero-ink)] font-semibold text-[color:var(--color-hero)]'
                    : 'rounded-full text-[color:var(--color-hero-sub)]'
                  : `${on ? STUDIO.segmentOn : STUDIO.segmentOff}`
                : `rounded-md ${on ? 'bg-white font-medium text-emerald-700 shadow-sm' : 'text-slate-500'}`
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
