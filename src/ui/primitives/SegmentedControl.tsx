import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { ChoiceOption } from './InlineSelect';
import { STUDIO } from '../studioSkin';
import { useSlidingHighlight, useSlidingHighlightDuration } from './useSlidingHighlight';

export interface SegmentedControlProps {
  label: string;
  value: string;
  options: readonly ChoiceOption[];
  onValueChange: (value: string) => void;
  /** 每个分段的 data-testid */
  optionTestId?: (value: string) => string;
  /** 选中滑块的 data-testid；不传则滑块不带 testid（9 处调用不会同名冲突） */
  sliderTestId?: string;
  className?: string;
  /** 皮肤：'studio' = 极简工作室（白底胶囊 + 纯黑选中）；默认不变 */
  tone?: 'default' | 'studio' | 'studio-dark';
}

/**
 * 容器内边距（px），必须与下面容器类名里的 padding 一致：
 * - 默认分支 `p-0.5` → 2px
 * - `STUDIO.segment` 的 `p-[3px]` → 3px
 * - studio-dark 容器的 `p-[3px]` → 3px
 *
 * 滑块是绝对定位，百分比的基准正是容器的 padding 盒（不含 border 与 padding），
 * 所以宽度 / 高度只要减掉两侧内边距，left / top 直接用内边距对齐。
 */
const SEGMENT_INSET: Record<'default' | 'studio' | 'studio-dark', number> = {
  default: 2,
  studio: 3,
  'studio-dark': 3,
};

/**
 * 互斥视角分段（2026-10-24 统一控件）。
 *
 * 用具名 group + aria-pressed，不用实现不完整的 tablist：
 * 一个分段只表示一种互斥视角，不把不同维度混成一排。
 *
 * 2026-12-10：选中底色改由一块绝对定位的滑块承担（transition-transform 平滑滑过去），
 * 按钮自己只留文字色与字重变化；滑块纯装饰，aria-hidden 且 pointer-events-none。
 */
export function SegmentedControl({
  label,
  value,
  options,
  onValueChange,
  optionTestId,
  sliderTestId,
  tone = 'default',
  className = '',
}: SegmentedControlProps) {
  const studio = tone === 'studio' || tone === 'studio-dark';
  const dark = tone === 'studio-dark';
  const inset = SEGMENT_INSET[tone];
  const trackRef = useRef<HTMLDivElement>(null);
  const [activeEl, setActiveEl] = useState<HTMLButtonElement | null>(null);
  const box = useSlidingHighlight(activeEl);
  const durationMs = useSlidingHighlightDuration('slider');

  // 滑块位置只由「当前值在选项里的下标」决定；找不到（值不在选项里）按 0 处理。
  // disabled 只影响能否点击，不参与位置计算，所以这里不看 option.disabled。
  const found = options.findIndex((option) => option.value === value);
  const activeIndex = found < 0 ? 0 : found;

  // 选中按钮节点：量到真实布局时滑块用 left/width 像素跟随；无布局环境（jsdom / 首帧）回退百分比 transform。
  useLayoutEffect(() => {
    const root = trackRef.current;
    setActiveEl(root ? root.querySelector<HTMLButtonElement>('button[data-active="true"]') : null);
  }, [value, options.length]);
  const measured = box.width > 0;
  const thumbStyle: CSSProperties = measured
    ? {
        left: `${box.left}px`,
        top: `${box.top ?? inset}px`,
        width: `${box.width}px`,
        height: box.height ? `${box.height}px` : `calc(100% - ${inset * 2}px)`,
        transform: 'none',
        transitionProperty: 'left, top, width, height',
      }
    : {
        left: `${inset}px`,
        top: `${inset}px`,
        width: options.length > 0 ? `calc((100% - ${inset * 2}px) / ${options.length})` : '0px',
        height: `calc(100% - ${inset * 2}px)`,
        transform: `translateX(${activeIndex * 100}%)`,
        transitionProperty: 'transform',
      };

  const trackClass = dark
    ? 'rounded-full bg-[color:var(--color-hero-ink)]'
    : studio
      ? STUDIO.segmentOn
      : 'rounded-md bg-white shadow-sm';

  // 2026-12-14 设计检查：未选中态原 slate-500 在浅底仅 4.34:1，改语义 ink-soft。
  return (
    <div
      ref={trackRef}
      role="group"
      aria-label={label}
      className={`relative flex gap-0.5 ${dark
            ? 'rounded-full border border-[color:var(--color-hero-line)] bg-[color:var(--color-hero-track)] p-[3px]'
            : studio
              ? STUDIO.segment
              : 'rounded-lg bg-slate-100 p-0.5'} ${className}`}
    >
      <span
        aria-hidden="true"
        data-testid={sliderTestId}
        className={`pointer-events-none absolute ease-out ${trackClass}`}
        style={{
          ...thumbStyle,
          transitionDuration: `${durationMs}ms`,
          transitionTimingFunction: 'ease-out',
        }}
      />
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
            data-active={on ? 'true' : undefined}
            className={`relative z-10 min-h-[30px] flex-1 whitespace-nowrap px-2 text-xs disabled:cursor-not-allowed disabled:text-slate-300 ${
              studio
                ? dark
                  ? on
                    ? 'rounded-full font-semibold text-[color:var(--color-hero)]'
                    : 'rounded-full text-[color:var(--color-hero-sub)]'
                  : `${on ? 'rounded-pill font-semibold text-on-accent' : STUDIO.segmentOff}`
                : `rounded-md ${on ? 'font-medium text-emerald-700' : 'text-ink-soft'}`
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
