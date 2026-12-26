import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useSlidingHighlight, useSlidingHighlightDuration } from './useSlidingHighlight';

/**
 * 分段页签（带滑块动画，与换蛋页 `egg-hub-nav` 同视觉；2026-12-10）。
 *
 * 容器按 `items.length` 等分列，滑块宽度 = 一格，位置按 `activeId` 的下标平移，
 * 所以切换时只有一块 emerald 底色在动，文字与计数保持在原位。
 * 计数只在 `count` 有值时渲染（`0` 也算有值），与旧的「蛋仓1 / 待标注0」口径一致。
 *
 * 2026-12-14：新增可选 `orientation`（默认 `horizontal`，保持既有横排行为）；
 * 横屏主导航用 `vertical` 走 flex column + 滑块 translateY，修复左侧标题栏被压扁的回归。
 * 2026-12-18 视觉基准 v3：页签硬编码 11px → 语义 text-meta（12px），只改字号不动布局。
 */
export interface SegmentedTabItem {
  id: string;
  label: string;
  /** 计数；`null` / `undefined` 时不渲染计数。 */
  count?: number | null;
  /**
   * 自定义角标节点（与 `count` 互斥）：存在时原样渲染，计数逻辑不再介入。
   * 用于需要自带 testid / 样式的角标（例如红点 + 数字）。
   */
  countNode?: ReactNode;
  /** 传给按钮的 `aria-current`，主导航当前页用 `'page'`。 */
  ariaCurrent?: 'page';
  /** 按钮上的 `data-tour`（分段引导锚点）。 */
  dataTour?: string;
  /** 按钮的 `data-testid`（调用方决定，保持既有用例的锚点）。 */
  testId?: string;
}

export function SegmentedTabs({
  items,
  activeId,
  onChange,
  ariaLabel,
  testId,
  sliderTestId,
  className,
  orientation = 'horizontal',
}: {
  items: readonly SegmentedTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel?: string;
  testId?: string;
  sliderTestId?: string;
  /** 追加到容器 className 尾部（调用方控高度 / 背景），不覆盖默认样式。 */
  className?: string;
  /** 排布方向；默认 `horizontal`（原行为），`vertical` 用于横屏左侧竖栏。 */
  orientation?: 'horizontal' | 'vertical';
}) {
  const total = items.length || 1;
  const found = items.findIndex((item) => item.id === activeId);
  const index = found >= 0 ? found : 0;
  const vertical = orientation === 'vertical';
  const trackRef = useRef<HTMLDivElement>(null);
  const [activeEl, setActiveEl] = useState<HTMLButtonElement | null>(null);
  const box = useSlidingHighlight(activeEl);
  const durationMs = useSlidingHighlightDuration('pageTab');

  // 选中按钮节点：有真实布局时滑块用 left/width（竖排 top/height）像素跟随；
  // 无布局环境（jsdom / 首帧）回退百分比 transform，既有横/竖排断言不变。
  useLayoutEffect(() => {
    const root = trackRef.current;
    setActiveEl(root ? root.querySelector<HTMLButtonElement>('button[data-active="true"]') : null);
  }, [activeId, items.length, vertical]);
  const measured = vertical ? (box.height ?? 0) > 0 : box.width > 0;
  let sliderStyle: CSSProperties;
  if (vertical) {
    sliderStyle = measured
      ? {
          width: '100%',
          height: `${box.height ?? 0}px`,
          top: `${box.top ?? 0}px`,
          transform: 'none',
          transitionProperty: 'top, height',
        }
      : {
          width: '100%',
          height: `${100 / total}%`,
          top: 0,
          transform: `translateY(${index * 100}%)`,
          transitionProperty: 'transform',
        };
  } else {
    sliderStyle = measured
      ? {
          width: `${box.width}px`,
          left: `${box.left}px`,
          transform: 'none',
          transitionProperty: 'left, width',
        }
      : {
          width: `${100 / total}%`,
          left: 0,
          transform: `translateX(${index * 100}%)`,
          transitionProperty: 'transform',
        };
  }

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      data-testid={testId}
      data-orientation={orientation}
      className={`relative overflow-hidden rounded-lg border border-slate-200 bg-white text-meta ${
        vertical ? 'flex flex-col' : 'grid'
      }${className ? ` ${className}` : ''}`}
      style={vertical ? undefined : { gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden
        data-testid={sliderTestId ?? (testId ? `${testId}-slider` : undefined)}
        className={`pointer-events-none absolute left-0 rounded-md bg-emerald-50 ease-out ${
          vertical ? '' : 'inset-y-0'
        }`}
        style={{
          ...sliderStyle,
          transitionDuration: `${durationMs}ms`,
          transitionTimingFunction: 'ease-out',
        }}
      />
      {items.map((item, itemIndex) => {
        const active = item.id === activeId;
        const last = itemIndex === items.length - 1;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            aria-current={item.ariaCurrent}
            data-tour={item.dataTour}
            data-testid={item.testId}
            data-active={active ? 'true' : undefined}
            onClick={() => onChange(item.id)}
            className={`relative z-10 flex items-center justify-center gap-0.5 whitespace-nowrap px-0.5 ${
              vertical
                ? `w-full min-h-[2.9rem] ${last ? '' : 'border-b border-slate-200'}`
                : `min-h-[34px] ${last ? '' : ' border-r border-slate-200'}`
            } ${active ? 'font-semibold text-emerald-700' : 'text-slate-500'}`}
          >
            {item.label}
            {item.countNode !== undefined && item.countNode !== null ? (
              item.countNode
            ) : item.count !== null && item.count !== undefined ? (
              <b className="font-semibold tabular-nums text-emerald-700">{item.count}</b>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
