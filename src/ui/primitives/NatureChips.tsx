import { useState } from 'react';
import { allNatureNames, targetNatureNames } from '../../data/catalog';
import { GREEN_NEST_ICON } from '../../domain/petIcons';

/**
 * 性格 chip 组（2026-12-12 用户标注：调整需求弹窗那组复用到选择亲本）。
 *
 * - 八大常见性格带数量常显（一行四格）；
 * - 其余性格收在「更多性格」面板里；
 * - 绿窝勾选框放在同一行右侧，可选。
 *
 * 选择是单选还是多选由调用方决定：`value` 是当前选中集合，`onToggle` 自己决定加 / 减 / 替换。
 */
export interface NatureChipsProps {
  value: readonly string[];
  onToggle: (nature: string) => void;
  /** 绿窝勾选；不传就不显示绿窝选项。 */
  greenNest?: { value: boolean; onChange: (next: boolean) => void };
  /** testid 前缀，默认 `nature`。 */
  testIdPrefix?: string;
}

export function NatureChips({ value, onToggle, greenNest, testIdPrefix = 'nature' }: NatureChipsProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const chosen = (nature: string): boolean => value.includes(nature);
  /** 八大之外的性格：展开后追加在下方，不另开浮层。 */
  const extraNatures = allNatureNames.filter((nature) => !targetNatureNames.includes(nature));
  const chip = (nature: string, extraClass = '') => (
    <button
      key={nature}
      type="button"
      aria-label={nature}
      aria-pressed={chosen(nature)}
      onClick={() => onToggle(nature)}
      className={
        chosen(nature)
          ? `min-h-7 rounded border border-emerald-500 bg-emerald-50 text-[10px] text-emerald-700 ${extraClass}`
          : `min-h-7 rounded border border-slate-200 bg-white text-[10px] text-slate-500 ${extraClass}`
      }
    >
      {nature}
    </button>
  );
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-4 gap-1" data-testid={`${testIdPrefix}-core`}>
        {targetNatureNames.map((nature) => chip(nature))}
      </div>
      <div className="flex items-center gap-2">
        {greenNest ? (
          <label className="flex shrink-0 items-center gap-1 text-[11px] text-slate-500">
            <input
              type="checkbox"
              checked={greenNest.value}
              onChange={(event) => greenNest.onChange(event.target.checked)}
              data-testid={`${testIdPrefix}-green-nest`}
            />
            <img src={GREEN_NEST_ICON} alt="" className="size-4" />绿窝
          </label>
        ) : null}
        <button
          type="button"
          data-testid={`${testIdPrefix}-more`}
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((open) => !open)}
          className="ml-auto text-[10px] leading-6 text-slate-500"
        >
          {moreOpen ? '收起更多性格' : `更多性格 ${extraNatures.length}`}
        </button>
      </div>
      {moreOpen ? (
        <div
          className="grid grid-cols-4 gap-1 rounded-lg border border-slate-200 bg-white p-1"
          data-testid={`${testIdPrefix}-more-panel`}
        >
          {extraNatures.map((nature) => chip(nature))}
        </div>
      ) : null}
    </div>
  );
}
