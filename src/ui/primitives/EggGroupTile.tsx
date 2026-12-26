import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ChoiceOption } from './InlineSelect';

export interface EggGroupTileProps {
  label: string;
  /** 空数组 = 全选 */
  values: readonly string[];
  options: readonly ChoiceOption[];
  onValuesChange: (values: string[]) => void;
  allLabel?: string;
  testId?: string;
  menuTestId?: string;
  optionTestId?: (value: string) => string;
  /** 可选：在选项文本左侧渲染图标（图鉴系别瓦片复用）；默认不传，输出与原蛋组瓦片一致 */
  renderOptionIcon?: (option: ChoiceOption) => ReactNode;
  className?: string;
}

/**
 * 蛋组选项列数（2026-12-19 用户标注：展开的蛋组右侧计数 (N) 被省略号截掉）：
 * 浮窗宽度 = 筛选栏宽度 clamp(213px, 20vw, 320px)。1000px 视口下浮窗 213px 时三列每列仅 62.83px，
 * 「巨灵组 (30)」放不下被 truncate 成「巨灵组 (…」；故浮窗 <260px 改两列，宽面板（≥260px）保持三列。
 */
export function eggGroupOptionColumns(panelWidth: number): 2 | 3 {
  return panelWidth >= 260 ? 3 : 2;
}

/**
 * 蛋组筛选瓦片（2026-12-14）：复用精灵背包「瓦片 + 浮窗」外观。
 * - 触发：bg-slate-50 瓦片，展开时 emerald-50 + 绿边
 * - 浮窗：createPortal 挂 body + fixed 定位，宽度对齐筛选栏、不被父容器 overflow 裁切
 * - 选项：列数随浮窗宽度（≥260px 三列，否则两列，见 eggGroupOptionColumns），选中绿底白字、未选黑字
 */
export function EggGroupTile({
  label,
  values,
  options,
  onValuesChange,
  allLabel = '全部蛋组',
  testId,
  menuTestId,
  optionTestId,
  renderOptionIcon,
  className = '',
}: EggGroupTileProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight?: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const selected = new Set(values);
  /* 浮窗未定位前按宽面板三列兜底；定位后（pos.width = 筛选栏实际宽度）窄面板改两列 */
  const optionColumns = pos ? eggGroupOptionColumns(pos.width) : 3;
  const chosen = options.filter((o) => selected.has(o.value));
  const summary =
    chosen.length === 0
      ? allLabel
      : chosen.length <= 2
        ? chosen.map((o) => o.label).join('、')
        : `${chosen.length} 个蛋组`;

  /* 位置：打开时算一次（rail 内对齐 rail 宽度；rail 外按触发宽度 ×3 并 clamp 进视口） */
  useEffect(() => {
    if (!open) { setPos(null); return; }
    const el = rootRef.current;
    if (!el) return;
    const rail = el.closest('.collection-rail, .inventory-filter-only');
    const tr = el.getBoundingClientRect();
    if (rail) {
      const rr = rail.getBoundingClientRect();
      setPos({ top: tr.bottom + 4, left: rr.left, width: rr.width });
    } else {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(Math.max(200, tr.width * 3), Math.max(200, vw - 16));
      const maxLeft = Math.max(8, vw - width - 8);
      const left = Math.min(Math.max(8, tr.left), maxLeft);
      const top = tr.bottom + 4;
      setPos({ top, left, width, maxHeight: Math.max(120, vh - top - 8) });
    }
  }, [open]);

  /* 点外部关闭：延迟一帧注册，避免与触发按钮的 click 同一次事件互相抵消 */
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t)) return;
      if (panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    const id = window.setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  const toggle = (value: string) => {
    const next = new Set(selected);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    onValuesChange(options.filter((o) => next.has(o.value)).map((o) => o.value));
  };

  const panel = open && pos ? (
    <div
      ref={panelRef}
      role="group"
      aria-label={label}
      data-testid={menuTestId}
      className="fixed z-[80] max-h-[calc(100dvh-9rem)] overflow-y-auto rounded-2xl border border-slate-100 bg-white p-2 shadow-xl"
      style={{
        top: pos.top,
        left: pos.left,
        width: pos.width,
        ...(pos.maxHeight !== undefined ? { maxHeight: pos.maxHeight } : {}),
      }}
    >
      <div className="relative flex items-center justify-between px-0.5 pb-2">
        <span className="text-meta font-medium text-slate-900">{label}</span>
        <button
          type="button"
          onClick={() => onValuesChange([])}
          className="text-meta font-medium text-emerald-600"
        >
          清除
        </button>
      </div>
      <div
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${optionColumns}, minmax(0, 1fr))` }}
      >
        <button
          type="button"
          aria-pressed={chosen.length === 0}
          onClick={() => onValuesChange([])}
          data-testid={optionTestId?.('')}
          className={`${renderOptionIcon ? 'flex min-w-0 items-center justify-center gap-1' : 'min-w-0'} truncate rounded-md border px-1 py-1 text-meta transition active:scale-95 ${
            chosen.length === 0
              ? 'border-emerald-500 bg-emerald-500 font-semibold text-white shadow'
              : 'border-transparent bg-slate-100 font-medium text-slate-900'
          }`}
        >
          {renderOptionIcon ? <span className="min-w-0 truncate">{allLabel}</span> : allLabel}
        </button>
        {options.map((option) => {
          const on = selected.has(option.value);
          const icon = renderOptionIcon ? (
            <span
              aria-hidden="true"
              className="inline-flex shrink-0 items-center justify-center [&_.pokedex-type-icon]:h-4 [&_.pokedex-type-icon]:w-4"
            >
              {renderOptionIcon(option)}
            </span>
          ) : null;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={on}
              disabled={option.disabled}
              onClick={() => toggle(option.value)}
              data-testid={optionTestId?.(option.value)}
              title={option.label}
              className={`${icon ? 'flex min-w-0 items-center justify-center gap-1' : 'min-w-0'} truncate rounded-md border px-1 py-1 text-meta transition active:scale-95 disabled:cursor-not-allowed ${
                on
                  ? 'border-emerald-500 bg-emerald-500 font-semibold text-white shadow'
                  : 'border-transparent bg-slate-100 font-medium text-slate-900 disabled:text-ink-faint'
              }`}
            >
              {icon}
              {icon ? <span className="min-w-0 truncate">{option.label}</span> : option.label}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  return (
    <div ref={rootRef} className={`relative min-w-0 max-w-full ${className}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${label}：${summary}`}
        onClick={() => setOpen((v) => !v)}
        data-testid={testId}
        className={`relative flex min-h-[28px] w-full max-w-full items-center justify-between gap-1 rounded-lg border px-2 py-1 text-left transition ${
          open ? 'border-emerald-100 bg-emerald-50' : 'border-transparent bg-slate-50 active:scale-[.97]'
        }`}
      >
        {renderOptionIcon ? (
          <span
            className={`flex min-w-0 items-center gap-1 text-[10px] ${open ? 'font-semibold text-emerald-600' : 'font-medium text-slate-900'}`}
          >
            {chosen.length > 0 ? (
              <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-0.5">
                {chosen.slice(0, 2).map((option) => (
                  <span
                    key={option.value}
                    className="inline-flex shrink-0 items-center justify-center [&_.pokedex-type-icon]:h-4 [&_.pokedex-type-icon]:w-4 [&_.pokedex-type-icon]:text-[9px]"
                  >
                    {renderOptionIcon(option)}
                  </span>
                ))}
              </span>
            ) : null}
            <span className="truncate">{summary}</span>
          </span>
        ) : (
          <span
            className={`truncate text-[10px] ${open ? 'font-semibold text-emerald-600' : 'font-medium text-slate-900'}`}
          >
            {summary}
          </span>
        )}
        <span
          aria-hidden="true"
          className={`text-meta text-ink-muted transition-transform ${open ? 'rotate-180' : ''}`}
        >
          ▼
        </span>
      </button>
      {panel ? createPortal(panel, document.body) : null}
    </div>
  );
}
