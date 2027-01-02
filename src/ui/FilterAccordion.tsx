import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';

export interface AccordionOption<V extends string> {
  value: V;
  label: string;
  icon?: ReactNode;
  /** 无命中时置灰不可点（如 count 为 0 的标签） */
  disabled?: boolean;
}

export interface AccordionDimension<V extends string> {
  /** 稳定 id，用于手风琴互斥展开 */
  id: string;
  label: string;
  options: AccordionOption<V>[];
  selected: V[];
  onToggle: (value: V) => void;
  onClear: () => void;
  headerActions?: ReactNode;
  /** 独占一行的附加控件（如蛋组筛选的「多选 / 双组」），排在选项网格上方 */
  actionsRow?: ReactNode;
  content?: ReactNode;
  centerOptions?: boolean;
  columns?: 3 | 4 | 5;
  hideClear?: boolean;
  fullWidth?: boolean;
  /** 可选：自定义头部瓦片 / 展开面板的 data-testid（默认 filter-tile-${id} / filter-panel-${id}） */
  testId?: string;
  panelTestId?: string;
}

/**
 * 手风琴式筛选（2026-10-05 用户拍板）：
 * - 维度头部瓦片网格（每行 3 个），点击展开该维度、自动收起其它维度（互斥）；
 * - 点选项**不自动收起**（同一维度内可连续多选），点头部或切换其它维度才收起；
 * - 头部右侧：未选显示淡色小号「不限」，已选显示绿色数字徽章；
 * - 默认面板展示在网格下方；popover 模式绝对定位，不挤压筛选行，带「清除本组」。
 */
export function FilterAccordion({
  dimensions,
  emptyHint = '不限',
  inline = false,
  popover = false,
  align = 'center',
  panelToRail = false,
  centered = false,
  tileColumns = 2,
  compact = false,
  panelPortal = false,
  dismissOnOutsidePointer = true,
}: {
  dimensions: AccordionDimension<string>[];
  emptyHint?: string;
  inline?: boolean;
  popover?: boolean;
  /** 浮层挂靠方式：center = 居中于瓦片（竖屏）；end = 右缘对齐瓦片（横屏右栏，避免溢出）。 */
  align?: 'center' | 'end';
  /** 2026-12-09：浮层宽度跟筛选栏一致（横屏第三行） */
  panelToRail?: boolean;
  centered?: boolean;
  /** 头部瓦片每行几个（inline 默认 2，集市要 3） */
  tileColumns?: 2 | 3;
  /** 紧凑：瓦片按内容宽度排成一行，不拉满整行（2026-12-09 集市对齐背包页） */
  compact?: boolean;
  /** 展开面板用 portal 居中渲染，可突破父容器宽度（2026-12-09 集市性格/蛋组） */
  panelPortal?: boolean;
  /**
   * 面板打开时点外部是否自动收起（默认 true，保持背包/集市浮层旧行为）。
   * 纯文档流内联面板传 false：避免 pointerdown 收起导致下方按钮位移、click 落空。
   */
  dismissOnOutsidePointer?: boolean;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = dimensions.find((d) => d.id === activeId) ?? null;
  const rootRef = useRef<HTMLDivElement>(null);
  /** panelPortal 模式：贴合触发元素下方定位（2026-12-09 标注），宽度可突破父容器 */
  const [portalPos, setPortalPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const [railPos, setRailPos] = useState<{ top: number; left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    if (!panelToRail || !active) { setRailPos(null); return; }
    const rail = rootRef.current?.closest('.collection-rail');
    const trigger = rootRef.current?.getBoundingClientRect();
    const rect = rail?.getBoundingClientRect();
    if (!rect || !trigger) { setRailPos(null); return; }
    // 2026-12-09：贴合触发控件——居中对齐它，并限在视口内
    const width = rect.width;
    const tile = rootRef.current?.querySelector(
      `[data-testid="filter-tile-${active.id}"]`,
    );
    const anchor = tile?.getBoundingClientRect() ?? trigger;
    // 2026-12-09：浮层必须留在筛选栏内（不跳到蛋卡区），并与触发瓦片对齐
    const left = Math.min(
      Math.max(rect.left, anchor.left),
      Math.max(rect.left, rect.right - width),
    );
    setRailPos((prev) => (prev && prev.top === anchor.bottom + 4 && prev.left === left && prev.width === width ? prev : { top: anchor.bottom + 4, left, width }));
    // 内容高度/列数会变（如「全部性格」展开），所以每次渲染重算，首次展开也贴合
  });
  useLayoutEffect(() => {
    if (!panelPortal || !active) {
      setPortalPos(null);
      return;
    }
    const update = (): void => {
      const rootRect = rootRef.current?.getBoundingClientRect();
      if (!rootRect) return;
      const tileSel = `[data-testid="filter-tile-${active.id}"]`;
      const tileEl = rootRef.current?.querySelector(tileSel) ?? document.querySelector(tileSel);
      const anchor = tileEl?.getBoundingClientRect() ?? rootRect;
      const preferred = window.innerWidth >= 640 ? 560 : 416;
      const width = Math.min(preferred, window.innerWidth - 16);
      const maxLeft = window.innerWidth - width - 8;
      let left = anchor.left;
      if (left > maxLeft) left = anchor.right - width;
      left = Math.min(Math.max(8, left), maxLeft);
      setPortalPos({ top: anchor.bottom + 4, left, width });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [panelPortal, active, activeId]);
  // 2026-12-09：浮层展开时点外部自动收起（不吞掉点击）
  useEffect(() => {
    if (!activeId || !dismissOnOutsidePointer || window.location.search.includes('keepPanel')) return undefined;
    const closeIfOutside = (event: Event): void => {
      const target = event.target as Element | null;
      if (!target) return;
      if (rootRef.current?.contains(target)) return;
      if (target.closest('[data-testid^="filter-panel-"]')) return;
      setActiveId(null);
    };
    document.addEventListener('pointerdown', closeIfOutside, true);
    return () => document.removeEventListener('pointerdown', closeIfOutside, true);
  }, [activeId, dismissOnOutsidePointer]);

  const panel = active ? (
        <div
          className={`rounded-2xl border border-slate-100 bg-white shadow-sm ${
            panelPortal
              ? 'fixed z-[70] max-h-[70vh] overflow-y-auto rounded-2xl p-2 shadow-xl'
              : panelToRail
                ? 'z-[70] overflow-visible rounded-2xl p-2 shadow-xl'
              : popover
                ? (align === 'end'
                  ? 'absolute left-auto right-0 top-full z-30 mt-1.5 max-h-[calc(100dvh-9rem)] overflow-y-auto p-2 shadow-xl'
                  : 'absolute left-1/2 right-auto top-full z-30 mt-1.5 w-[calc(100vw-2rem)] max-w-[28rem] -translate-x-1/2 max-h-[70vh] overflow-y-auto p-2 shadow-xl')
                : inline
                  ? 'mt-1.5 p-2'
                  : 'mt-2 p-3'
          }`}
          data-testid={active.panelTestId ?? `filter-panel-${active.id}`}
          style={(panelPortal && portalPos
            ? { top: portalPos.top, left: portalPos.left, width: portalPos.width }
            : panelToRail && railPos
              ? { position: 'fixed', top: railPos.top, left: railPos.left, width: railPos.width, zIndex: 70 }
              : undefined)}
        >
          {active.headerActions || !active.hideClear ? (
            <div
              className={`relative flex items-center px-0.5 ${
                centered ? 'justify-center' : 'justify-between'
              } ${inline ? 'pb-1' : 'pb-2'}`}
            >
              {active.headerActions ? (
                <div
                  className={`flex items-center gap-1 ${
                    centered ? 'absolute left-1/2 -translate-x-1/2' : ''
                  }`}
                >
                  {active.headerActions}
                </div>
              ) : null}
              {!active.hideClear ? (
                <button
                  type="button"
                  onClick={active.onClear}
                  className={`text-meta font-medium text-emerald-600 ${
                    centered ? 'absolute right-0' : ''
                  }`}
                  data-testid={`filter-clear-${active.id}`}
                >
                  清除
                </button>
              ) : null}
            </div>
          ) : null}
          {active.actionsRow ? (
            <div className="mb-2 w-full" data-testid={`filter-actions-${active.id}`}>
              {active.actionsRow}
            </div>
          ) : null}
          {active.content ?? (
            <div
              className={
                active.columns
                  ? `grid ${inline ? 'gap-1' : 'gap-2'} ${
                      active.centerOptions ? 'justify-items-center' : ''
                    } ${OPTION_GRID_CLASSES[active.columns]}`
                  : `flex flex-wrap ${inline ? 'gap-1' : 'gap-2'} ${
                      active.centerOptions ? 'justify-center' : ''
                    }`
              }
            >
              {/* 2026-12-14 设计检查：inline 档选项原 10px → text-meta(11px) */}
              {active.options.map((opt) => {
                const on = active.selected.includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={on}
                    disabled={opt.disabled}
                    onClick={() => active.onToggle(opt.value)}
                    data-testid={`filter-opt-${active.id}-${opt.value}`}
                    className={`min-w-0 rounded-md border transition active:scale-95 disabled:cursor-not-allowed ${
                      inline
                        ? `min-h-[26px] py-1 text-meta ${active.columns ? 'px-0.5' : 'px-2'}`
                        : `min-h-[28px] py-1 text-xs ${active.columns ? 'px-0.5' : 'px-2'}`
                    } ${
                      // 2026-12-22 用户口径：蛋组浮窗的组名不显示省略号，全部名字完整显示。
                      // 原先这里挂 truncate（overflow:hidden + text-overflow:ellipsis），
                      // 手机横屏窄栏里三字组名会被截成「…」；去掉截断并收紧内边距让三字组名放得下。
                      active.columns ? 'flex items-center justify-center gap-1 whitespace-nowrap' : ''
                    } ${
                      on
                        ? 'bg-emerald-500 font-semibold text-white shadow'
                        : 'bg-slate-100 font-medium text-slate-500 disabled:text-slate-300'
                    }`}
                  >
                    {opt.icon}
                    <span className={active.columns ? 'whitespace-nowrap' : ''}>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
  ) : null;

  return (
    <div ref={rootRef} className={inline ? (compact ? 'min-w-0 shrink-0' : 'min-w-0 flex-1') : ''}>
      <div className={inline ? (compact ? 'flex flex-nowrap items-center gap-1' : (tileColumns === 3 ? 'grid grid-cols-3 gap-1' : 'grid grid-cols-2 gap-1')) : 'grid grid-cols-3 gap-2'}>
        {dimensions.map((d) => {
          const open = d.id === activeId;

  return (
            <button
              key={d.id}
              type="button"
              aria-expanded={open}
              onClick={() => setActiveId(open ? null : d.id)}
              data-testid={d.testId ?? `filter-tile-${d.id}`}
              className={`relative flex items-center ${
                centered ? 'justify-center' : 'justify-between'
              } rounded-lg border text-left transition ${
                inline
                  ? 'min-h-[28px] gap-1 px-2 py-1'
                  : 'min-h-[36px] gap-1.5 px-2.5 py-1.5'
              } ${
                open
                  ? 'border-emerald-100 bg-emerald-50'
                  : 'border-transparent bg-slate-50 active:scale-[.97]'
              } ${d.fullWidth ? (inline ? 'col-span-2' : 'col-span-3') : ''}`}
            >
              <span
                className={`${inline ? 'text-[10px]' : 'text-xs'} ${
                  open ? 'font-semibold text-emerald-600' : 'font-medium text-slate-600'
                }`}
              >
                {d.label}
              </span>
              <span className="flex items-center gap-1">
                {d.selected.length === 0 ? (
                  <span className="filter-tile-hint text-[10px] font-normal text-slate-500">{emptyHint}</span>
                ) : d.selected.length <= 2 ? (
                  /* 2026-12-09：只选一个时显示它的名字（性格/蛋组同理） */
                  /* 2026-12-09：最多展示两项，各占一行（控件高度不变） */
                  <span
                    className="flex min-w-0 flex-col items-end gap-0 leading-[10px] text-emerald-600"
                    data-testid={`filter-tile-single-${d.id}`}
                  >
                    {d.selected.slice(0, 2).map((value) => (
                      <span key={value} className="max-w-[6.5rem] truncate text-[10px] font-medium">
                        {d.options.find((o) => o.value === value)?.label ?? value}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-semibold text-white" data-testid={`filter-tile-count-${d.id}`}>
                    {d.selected.length}
                  </span>
                )}
                {/* 2026-12-14 设计检查：▼ 原 10px/slate-300 对比 2.56:1 */}
                <span className={`text-meta text-ink-muted transition-transform ${open ? 'rotate-180' : ''}`}>
                  ▼
                </span>
              </span>
              {open ? (
                <span className="absolute bottom-1.5 left-3 right-3 h-0.5 rounded-full bg-emerald-500" aria-hidden />
              ) : null}
            </button>
          );
        })}
      </div>

      {panelPortal && panel ? createPortal(panel, document.body) : panel}
    </div>
  );
}

const OPTION_GRID_CLASSES: Record<3 | 4 | 5, string> = {
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
};
