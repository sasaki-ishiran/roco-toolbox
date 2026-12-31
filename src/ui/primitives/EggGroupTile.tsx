import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ChoiceOption } from './InlineSelect';

export type EggGroupTileMatchMode = 'multi' | 'dual';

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
  /** 图鉴筛选：浮窗宽度铺满最近的 `.pokedex-filters` 筛选区，与其它筛选浮窗对齐 */
  panelFill?: boolean;
  /** 图鉴预览选择时即时刷新结果，取消时恢复打开面板前的条件。 */
  confirmSelection?: boolean;
  /** 是否渲染网格里的「全部」选项；默认 true。图鉴只保留标题栏「清除」并去掉瓦片上的全部字样 */
  showAllOption?: boolean;
  /** 多选 / 双选模式；不传时不显示模式切换，保持原多选行为 */
  mode?: EggGroupTileMatchMode;
  onModeChange?: (mode: EggGroupTileMatchMode) => void;
  /** 双选模式的按钮文案；默认「双组」，系别传「双系别」 */
  dualLabel?: string;
  /** 双选模式下隐藏的选项值（例如图鉴的「未发现」蛋组） */
  hiddenValuesInDual?: readonly string[];
  /** 双选已选一项时预测下一项：返回 false 的候选会变灰且不可点 */
  isDualCompatible?: (candidate: string, chosen: readonly string[]) => boolean;
  /** 多选超过 2 项时摘要文案的单位；默认「个蛋组」 */
  summaryUnit?: string;
  modeTestId?: (mode: EggGroupTileMatchMode) => string;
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
  panelFill = false,
  confirmSelection = false,
  showAllOption = true,
  mode,
  onModeChange,
  dualLabel = '双组',
  hiddenValuesInDual,
  isDualCompatible,
  summaryUnit = '个蛋组',
  modeTestId,
  className = '',
}: EggGroupTileProps) {
  const [open, setOpen] = useState(false);
  const initialChoice = useRef<{ mode?: EggGroupTileMatchMode; values: string[] } | null>(null);
  const cancel = () => {
    const initial = initialChoice.current;
    if (initial) {
      if (initial.mode) onModeChange?.(initial.mode);
      onValuesChange(initial.values);
    }
    setOpen(false);
  };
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
  const hiddenInDual = new Set(hiddenValuesInDual ?? []);
  const visibleOptions =
    mode === 'dual' && hiddenInDual.size > 0
      ? options.filter((option) => !hiddenInDual.has(option.value))
      : options;
  const chosen = visibleOptions.filter((o) => selected.has(o.value));
  const chosenValues = chosen.map((o) => o.value);
  const summary =
    chosen.length === 0
      ? allLabel
      : chosen.length <= 2
        ? chosen.map((o) => o.label).join('、')
        : `${chosen.length} ${summaryUnit}`;

  /* 位置：打开时算一次（rail 内对齐 rail 宽度；rail 外按触发宽度 ×3 并 clamp 进视口） */
  useEffect(() => {
    if (!open) { setPos(null); return; }
    const el = rootRef.current;
    if (!el) return;
    const tr = el.getBoundingClientRect();
    if (panelFill) {
      const host = el.closest('.pokedex-filters');
      if (host) {
        const hr = host.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const width = Math.min(hr.width, Math.max(0, vw - 16));
        const maxLeft = Math.max(8, vw - width - 8);
        const left = Math.min(Math.max(8, hr.left), maxLeft);
        const top = tr.bottom + 4;
        setPos({ top, left, width, maxHeight: Math.max(120, vh - top - 8) });
        return;
      }
    }
    const rail = el.closest('.collection-rail, .inventory-filter-only');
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
      cancel();
    };
    const onKey = (event: KeyboardEvent) => {
      if (confirmSelection && event.key === 'Escape') {
        // Consume Escape before the underlying slidePanel closes the whole rail.
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    };
    document.addEventListener('keydown', onKey, true);
    const id = window.setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const toggle = (value: string) => {
    if (!selected.has(value) && mode === 'dual' && chosen.length >= 2) return;
    const next = new Set(selected);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    onValuesChange(options.filter((o) => next.has(o.value)).map((o) => o.value));
  };
  const dualDisabled = mode === 'dual' ? false : chosen.length > 2;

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
      {mode && onModeChange ? (
        <div
          className="mb-2 flex w-full items-center gap-1.5"
          role="group"
          aria-label={`${label}方式`}
        >
          {([
            ['multi', '多选'],
            ['dual', dualLabel],
          ] as const).map(([value, text]) => {
            const active = mode === value;
            const disabled = value === 'dual' && dualDisabled;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                disabled={disabled}
                title={disabled ? '请先在多选模式下将已选项减至两个以内' : undefined}
                onClick={() => onModeChange(value)}
                data-testid={modeTestId?.(value)}
                className={`min-h-[30px] flex-1 rounded-lg border px-2 py-1 text-xs transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
                  active
                    ? 'border-emerald-500 bg-emerald-500 font-semibold text-white shadow'
                    : 'border-slate-200 bg-slate-50 font-medium text-slate-600'
                }`}
              >
                {text}
              </button>
            );
          })}
        </div>
      ) : null}
      <div
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${optionColumns}, minmax(0, 1fr))` }}
      >
        {showAllOption ? (
          <button
            type="button"
            aria-pressed={chosen.length === 0}
            onClick={() => onValuesChange([])}
            data-testid={optionTestId?.('')}
            className={`${renderOptionIcon ? 'col-span-full flex min-w-0 items-center justify-start gap-1 text-left' : 'min-w-0'} truncate rounded-md border px-1 py-1 text-meta transition active:scale-95 ${
              chosen.length === 0
                ? 'border-emerald-500 bg-emerald-500 font-semibold text-white shadow'
                : 'border-transparent bg-slate-100 font-medium text-slate-900'
            }`}
          >
            {renderOptionIcon ? <span className="min-w-0 truncate">{allLabel}</span> : allLabel}
          </button>
        ) : null}
        {visibleOptions.map((option) => {
          const on = selected.has(option.value);
          const blockedAsNext =
            mode === 'dual' &&
            chosen.length === 1 &&
            !on &&
            isDualCompatible !== undefined &&
            !isDualCompatible(option.value, chosenValues);
          const disabled =
            option.disabled ||
            (mode === 'dual' && chosen.length >= 2 && !on) ||
            blockedAsNext;
          const icon = renderOptionIcon ? (
            <span
              aria-hidden="true"
              className="inline-flex w-4 shrink-0 items-center justify-center [&_.pokedex-type-icon]:h-4 [&_.pokedex-type-icon]:w-4"
            >
              {renderOptionIcon(option)}
            </span>
          ) : null;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={on}
              disabled={disabled}
              onClick={() => toggle(option.value)}
              data-testid={optionTestId?.(option.value)}
              title={blockedAsNext ? `${option.label}：没有可搭配的下一项` : option.label}
              className={`${icon ? 'flex min-w-0 items-center justify-start gap-1 text-left' : 'min-w-0'} truncate rounded-md border px-1 py-1 text-meta transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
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
      {confirmSelection && (
        <div className="sticky bottom-0 mt-2 flex items-center justify-between gap-2 bg-white pt-1 text-sm">
          <button type="button" data-testid="cancel" onClick={cancel}
            className="min-h-[36px] flex-1 rounded-lg border border-slate-200 text-slate-700">取消</button>
          <button type="button" data-testid="apply" onClick={() => setOpen(false)}
            className="min-h-[36px] flex-1 rounded-lg bg-emerald-600 text-white">
            确定 · {chosen.length}
          </button>
        </div>
      )}
    </div>
  ) : null;

  return (
    <div ref={rootRef} className={`relative min-w-0 max-w-full ${className}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${label}：${summary}`}
        onClick={() => {
          if (open) return cancel();
          initialChoice.current = confirmSelection ? { mode, values: [...values] } : null;
          setOpen(true);
        }}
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
