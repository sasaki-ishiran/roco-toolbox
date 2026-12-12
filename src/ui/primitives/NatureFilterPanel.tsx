import type { ReactElement } from 'react';
import { allNatureNames, naturePlusStats, targetNaturePool } from '../../data/catalog';
import type { PetTag } from '../../domain/petFilters';

/**
 * 性格筛选面板（2026-12-09，从背包页 `MyPets` 抽出）。
 *
 * 背包页与集市页**共用这一份**：顶部「八大性格 / 全选 / 全部性格 / 清除」四个控件，
 * 收起时只列八大目标性格（带计数），展开时按属性（物攻/物防/魔攻/魔防/速度/生命）分组排列。
 */
export interface NatureFilterPanelProps {
  /** 性格标签（id 形如 `nature:平和`） */
  tags: readonly PetTag[];
  counts: Readonly<Record<string, number>>;
  selected: ReadonlySet<string>;
  onToggle: (tagId: string) => void;
  onToggleMany: (tags: readonly PetTag[]) => void;
  onClear: () => void;
  showAll: boolean;
  onShowAllChange: (showAll: boolean) => void;
  testId?: string;
}

const NATURE_STAT_ORDER = ['物攻', '物防', '魔攻', '魔防', '速度', '生命'];
const NATURE_CATALOG_ORDER = new Map(allNatureNames.map((name, index) => [name, index] as const));

export function groupNatureTags(tags: readonly PetTag[]): {
  target: PetTag[];
  stats: Array<{ stat: string; tags: PetTag[] }>;
  other: PetTag[];
} {
  const byName = new Map(tags.map((tag) => [tag.label, tag]));
  const target = targetNaturePool
    .map((entry) => byName.get(entry.name))
    .filter((tag): tag is PetTag => tag !== undefined);
  const orderedTags = [...tags].sort((a, b) => {
    const aOrder = NATURE_CATALOG_ORDER.get(a.label) ?? Number.MAX_SAFE_INTEGER;
    const bOrder = NATURE_CATALOG_ORDER.get(b.label) ?? Number.MAX_SAFE_INTEGER;
    return aOrder - bOrder || a.label.localeCompare(b.label);
  });
  const stats = NATURE_STAT_ORDER.map((stat) => ({
    stat,
    tags: orderedTags.filter((tag) => naturePlusStats.get(tag.label) === stat),
  })).filter((group) => group.tags.length > 0);
  const groupedNames = new Set(stats.flatMap((group) => group.tags.map((tag) => tag.label)));
  return { target, stats, other: orderedTags.filter((tag) => !groupedNames.has(tag.label)) };
}

export function NatureFilterPanel({
  tags,
  counts,
  selected,
  onToggle,
  onToggleMany,
  onClear,
  showAll,
  onShowAllChange,
  testId = 'nature-filter-groups',
}: NatureFilterPanelProps): ReactElement {
  const groups = groupNatureTags(tags);
  const renderOption = (
    tag: PetTag,
    widthClass = 'w-full',
    sizeClass = 'px-1.5 text-xs',
  ): ReactElement => {
    const on = selected.has(tag.id);
    const count = counts[tag.id] ?? 0;
    return (
      <button
        key={tag.id}
        type="button"
        aria-pressed={on}
        aria-label={`${tag.label}，${count}只`}
        title={`${count}只`}
        onClick={() => onToggle(tag.id)}
        data-testid={`filter-opt-nature-${tag.id}`}
        className={`flex min-h-[30px] ${widthClass} items-center justify-center rounded-md border ${sizeClass} py-1 transition ${
          on ? 'bg-emerald-500 font-semibold text-white shadow' : 'bg-slate-100 font-medium text-slate-500'
        }`}
      >
        {tag.label}
      </button>
    );
  };

  return (
    <div className="w-full max-w-full space-y-1.5" data-testid={testId}>
      {groups.target.length > 0 ? (
        <section data-testid="filter-nature-group-target">
          <div
            className="relative mb-1 flex w-full flex-nowrap items-center justify-center gap-1 pr-7"
            data-testid="nature-group-controls"
          >
            <button
              type="button"
              aria-pressed={!showAll}
              onClick={() => onShowAllChange(false)}
              className={`whitespace-nowrap rounded-md border px-1 py-0.5 text-[10px] transition ${
                !showAll
                  ? 'border-emerald-500 bg-emerald-500 font-semibold text-white'
                  : 'border-slate-200 bg-slate-50 font-medium text-slate-600'
              }`}
              data-testid="filter-nature-target-toggle"
            >
              八大性格
            </button>
            <button
              type="button"
              aria-pressed={groups.target.every((tag) => selected.has(tag.id))}
              onClick={() => onToggleMany(groups.target)}
              className={`whitespace-nowrap rounded-md border px-1 py-0.5 text-[10px] transition ${
                groups.target.every((tag) => selected.has(tag.id))
                  ? 'border-emerald-500 bg-emerald-500 font-semibold text-white'
                  : 'border-slate-200 bg-slate-50 font-medium text-slate-600'
              }`}
              data-testid="filter-nature-select-all"
            >
              全选
            </button>
            <button
              type="button"
              aria-pressed={showAll}
              onClick={() => onShowAllChange(true)}
              className={`whitespace-nowrap rounded-md border px-1 py-0.5 text-[10px] transition ${
                showAll
                  ? 'border-emerald-500 bg-emerald-500 font-semibold text-white'
                  : 'border-slate-200 bg-white font-medium text-emerald-700'
              }`}
              data-testid="nature-show-all-toggle"
            >
              全部性格
            </button>
            <button
              type="button"
              onClick={onClear}
              className="absolute right-0 rounded px-0.5 text-[10px] font-medium text-emerald-600"
              data-testid="filter-clear-nature"
            >
              清除
            </button>
          </div>
          {!showAll ? (
            <div className="grid grid-cols-4 justify-items-center gap-1">
              {groups.target.map((tag) => renderOption(tag))}
            </div>
          ) : null}
        </section>
      ) : null}
      {showAll ? (
        <>
          {groups.stats.map(({ stat, tags: statTags }) => {
            const allSelected = statTags.every((tag) => selected.has(tag.id));
            return (
              <section key={stat} className="max-w-full" data-testid={`filter-nature-group-${stat}`}>
                {/* 2026-12-09 标注：属性名在左，右边 5 个性格等宽五列、一行排完 */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-pressed={allSelected}
                    onClick={() => onToggleMany(statTags)}
                    className={`w-[2.4rem] shrink-0 whitespace-nowrap rounded-md border py-0.5 text-[10px] transition ${
                      allSelected
                        ? 'border-emerald-500 bg-emerald-500 font-semibold text-white'
                        : 'border-slate-200 bg-slate-50 font-medium text-slate-600'
                    }`}
                    data-testid={`filter-nature-stat-${stat}`}
                  >
                    {stat}
                  </button>
                  <div className="grid min-w-0 flex-1 grid-cols-5 gap-0.5">
                    {statTags.map((tag) => renderOption(tag, 'w-full', 'px-0.5 text-[10px]'))}
                  </div>
                </div>
              </section>
            );
          })}
          {groups.other.length > 0 ? (
            <section className="max-w-full" data-testid="filter-nature-group-other">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-pressed={groups.other.every((tag) => selected.has(tag.id))}
                  onClick={() => onToggleMany(groups.other)}
                  className="w-[2.4rem] shrink-0 rounded-md border border-slate-200 bg-slate-50 py-0.5 text-[10px] font-medium text-slate-600 transition"
                  data-testid="filter-nature-stat-other"
                >
                  其他
                </button>
                <div className="grid min-w-0 flex-1 grid-cols-5 gap-0.5">
                  {groups.other.map((tag) => renderOption(tag, 'w-full', 'px-0.5 text-[10px]'))}
                </div>
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
