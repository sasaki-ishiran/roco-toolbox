import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { track } from '../api/analytics';
import { eggGroupNames } from '../data/catalog';
import {
  DEFAULT_POKEDEX_FILTERS,
  POKEDEX_ATTRIBUTION,
  POKEDEX_EGG_GROUPS,
  POKEDEX_ENTRIES,
  POKEDEX_NATURES,
  POKEDEX_STAGES,
  POKEDEX_STAT_LABELS,
  POKEDEX_TYPES,
  filterPokedex,
  formatGenderRatio,
  ownedCountsByEntry,
  type PokedexEntry,
  type PokedexFilters,
  type PokedexOwnedFilter,
} from '../domain/pokedex';
import type { NavigationIntent } from './navigation';
import { FilterAccordion } from './FilterAccordion';
import { EggGroupTile } from './primitives/EggGroupTile';
import { PetAvatar } from './PetAvatar';
import { PokedexTypeIcon } from './PokedexTypeIcon';
import { useOwnedPets } from './useOwnedPets';
import { useAccountFilter } from './accountFilterStore';

export interface PokedexProps {
  onNavigate: (intent: NavigationIntent) => void;
}

/** 首屏卡片数；「加载更多」每次再露出 48 张。 */
const PAGE_SIZE = 48;

const OWNED_OPTIONS: ReadonlyArray<{ value: PokedexOwnedFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'owned', label: '已拥有' },
  { value: 'unowned', label: '未拥有' },
];

function eggGroupLabel(id: number): string {
  return eggGroupNames[id] ?? `蛋组${id}`;
}

/**
 * 图鉴列表筛选区的系别短名：去掉末尾「系」（草系 → 草、普通系 → 普通）。
 * 详情页与卡片仍用领域完整名；仅瓦片/浮窗选项展示用短名。未知系同样只去尾字，不猜图标。
 */
export function pokedexTypeLabel(type: string): string {
  const short = type.endsWith('系') ? type.slice(0, -1) : type;
  return short.length > 0 ? short : type;
}

const TYPE_OPTIONS = (() => {
  const options = POKEDEX_TYPES.map((type) => ({ value: type, label: pokedexTypeLabel(type) }));
  return [
    ...options.filter((option) => option.label.length === 1),
    ...options.filter((option) => option.label.length !== 1),
  ];
})();
const EGG_GROUP_OPTIONS = POKEDEX_EGG_GROUPS.map((group) => ({ value: String(group.id), label: group.name }));
const NATURE_OPTIONS = POKEDEX_NATURES.map((nature) => ({ value: nature, label: nature }));

/** 折叠其他形态：只保留当前筛选结果里同编号的第一项（原始顺序第一项即默认展示形态）。 */
function keepFirstFormPerNumber(entries: PokedexEntry[]): PokedexEntry[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.number)) return false;
    seen.add(entry.number);
    return true;
  });
}

function joinOrMissing(names: string[]): string {
  return names.length > 0 ? names.join('、') : '暂无收录';
}

function chipClass(active: boolean, compact = false): string {
  const base = compact
    ? 'rounded-full border px-2 py-0.5 text-meta'
    : 'min-h-[32px] rounded-full border px-2.5 text-meta';
  return `${base} ${
    active ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700' : 'border-slate-200 bg-white text-slate-600'
  }`;
}

function PokedexAttribution() {
  return (
    <p data-testid="pokedex-attribution" className="pt-2 text-center text-meta text-ink-soft">
      数据来源：
      <a
        href={POKEDEX_ATTRIBUTION.sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="text-emerald-700 underline"
      >
        {POKEDEX_ATTRIBUTION.sourceName}
      </a>
      {' · '}许可协议：{POKEDEX_ATTRIBUTION.license}
    </p>
  );
}

function OwnedBadge({ count }: { count: number }) {
  return (
    <span
      className={`self-start rounded-full px-2 py-0.5 text-meta font-medium ${
        count > 0 ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500'
      }`}
    >
      {count > 0 ? `已拥有 ×${count}` : '未拥有'}
    </span>
  );
}

function PokedexCard({
  entry,
  ownedCount,
  onOpen,
}: {
  entry: PokedexEntry;
  ownedCount: number;
  onOpen: () => void;
}) {
  const metaParts = [
    entry.stage !== null ? `${entry.stage}阶` : '',
    entry.form,
    entry.types.join('、'),
    entry.eggGroups.map(eggGroupLabel).join('、'),
    ownedCount > 0 ? `已拥有 ×${ownedCount}` : '未拥有',
  ].filter(Boolean);

  return (
    <button
      type="button"
      data-testid={`pokedex-card-${entry.key}`}
      onClick={onOpen}
      className="pokedex-card flex min-w-0 flex-col items-stretch rounded-xl border border-slate-200 bg-white text-left shadow-sm active:border-emerald-400"
    >
      <span className="pokedex-card-top flex min-w-0 items-center justify-between gap-1">
        <span className="pokedex-card-no shrink-0 whitespace-nowrap text-meta leading-none text-ink-soft">
          No.{entry.number}
        </span>
        <span className="pokedex-card-types flex shrink-0 items-center gap-0.5">
          {entry.types.map((type) => (
            <PokedexTypeIcon key={type} type={type} />
          ))}
        </span>
      </span>
      <span className="pokedex-card-avatar-wrap flex items-center justify-center">
        <PetAvatar gameId={entry.gameId} name={entry.name} size={72} className="pokedex-card-avatar" />
      </span>
      <span className="pokedex-card-name block w-full truncate text-center text-sm font-semibold leading-tight text-slate-800">
        {entry.name}
      </span>
      <span data-testid="pokedex-mini-meta" className="pokedex-card-meta sr-only">
        {metaParts.join(' ')}
      </span>
    </button>
  );
}

function DetailSection({
  title,
  children,
  className = '',
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`space-y-1 rounded-xl border border-slate-200 bg-white p-3 shadow-sm${className ? ` ${className}` : ''}`}
    >
      <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
      {children}
    </section>
  );
}

function PokedexDetail({
  entry,
  ownedCount,
  onBack,
  onNavigate,
}: {
  entry: PokedexEntry;
  ownedCount: number;
  onBack: () => void;
  onNavigate: (intent: NavigationIntent) => void;
}) {
  const ratio = formatGenderRatio(entry.genderRatio);
  const eggSize = entry.eggSize;
  const bodySize = entry.bodySize;
  const heightSize = entry.heightSize;

  return (
    <div data-testid="pokedex-detail" className="pokedex-detail">
      <button
        type="button"
        data-testid="pokedex-detail-back"
        onClick={onBack}
        className="min-h-[36px] rounded-full border border-slate-200 bg-white px-3 text-meta text-slate-600"
      >
        ← 返回图鉴
      </button>

      <div className="pokedex-detail-grid">
        <div className="pokedex-detail-col pokedex-detail-main">
          <section className="pokedex-detail-identity flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <PetAvatar gameId={entry.gameId} name={entry.name} size={64} />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <h2 className="text-lg font-semibold text-slate-900">{entry.name}</h2>
                <span className="text-meta text-ink-soft">#{entry.number}</span>
                {entry.form ? <span className="text-meta text-ink-soft">{entry.form}</span> : null}
                {entry.stage !== null ? (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-meta text-slate-600">
                    {entry.stage}阶
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {entry.types.map((type) => (
                  <span key={type} className="rounded bg-emerald-50 px-1.5 py-0.5 text-meta text-emerald-700">
                    {type}
                  </span>
                ))}
                {entry.className ? <span className="text-meta text-ink-soft">{entry.className}</span> : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <OwnedBadge count={ownedCount} />
                {entry.release ? (
                  <span className="text-meta text-ink-soft">
                    上线 {entry.release.date}
                    {entry.release.version ? ` · ${entry.release.version}` : ''}
                  </span>
                ) : null}
              </div>
            </div>
          </section>

          <DetailSection title="能力值" className="pokedex-detail-stats">
            {entry.stats ? (
              <div className="pokedex-stats-grid grid grid-cols-3 gap-2">
                {POKEDEX_STAT_LABELS.map(({ key, label }) => (
                  <div
                    key={key}
                    data-testid={`pokedex-stat-${key}`}
                    className="rounded-lg bg-slate-50 px-2 py-1.5 text-center"
                  >
                    <span className="block text-meta text-ink-soft">{label}</span>
                    <span className="block text-sm font-semibold text-slate-800">{entry.stats?.[key]}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-meta text-ink-soft">暂无收录</p>
            )}
            <p data-testid="pokedex-recommended-natures" className="text-meta text-slate-600">
              推荐性格：{joinOrMissing(entry.recommendedNatures)}
            </p>
            <p data-testid="pokedex-egg-recommended-natures" className="text-meta text-slate-600">
              孵蛋推荐性格：{joinOrMissing(entry.eggRecommendedNatures)}
            </p>
          </DetailSection>

          <DetailSection title="繁殖" className="pokedex-detail-breeding">
            <p data-testid="pokedex-egg-groups" className="text-meta text-slate-600">
              蛋组：{entry.eggGroups.length > 0 ? entry.eggGroups.map(eggGroupLabel).join('、') : '暂无收录'}
            </p>
            <p data-testid="pokedex-gender-ratio" className="text-meta text-slate-600">
              {ratio ? `性别比例：公 ${ratio.male}% · 母 ${ratio.female}%` : '性别比例：暂无收录'}
            </p>
            <p data-testid="pokedex-egg-size" className="text-meta text-slate-600">
              {eggSize
                ? `蛋重区间（克）：${eggSize.min} ~ ${eggSize.max}（小不点 ≤ ${eggSize.miniMax}，大块头 ≥ ${eggSize.hugeMin}）`
                : '蛋重区间：暂无收录'}
            </p>
            <p data-testid="pokedex-body-size" className="text-meta text-slate-600">
              {bodySize
                ? `成体体型边界（千克）：小 ${bodySize.small} / 大 ${bodySize.big}`
                : `成体体型边界：${joinOrMissing(entry.weightText ? [entry.weightText] : [])}`}
            </p>
            <p data-testid="pokedex-height-size" className="text-meta text-slate-600">
              {heightSize
                ? `成体身高区间（米）：${heightSize.min} ~ ${heightSize.max}${entry.heightText ? `（${entry.heightText}）` : ''}`
                : `成体身高：${entry.heightText || '暂无收录'}`}
            </p>
          </DetailSection>

          <section className="pokedex-detail-actions grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="pokedex-go-nest"
              onClick={() => onNavigate({ type: 'tab', page: 'dashboard' })}
              className="min-h-[44px] rounded-xl bg-emerald-500 px-3 text-sm font-medium text-white shadow-sm"
            >
              去配窝
            </button>
            <button
              type="button"
              data-testid="pokedex-go-groups"
              onClick={() => onNavigate({ type: 'tab', page: 'groups' })}
              className="min-h-[44px] rounded-xl border border-emerald-500 bg-white px-3 text-sm font-medium text-emerald-700 shadow-sm"
            >
              看能换什么
            </button>
          </section>
        </div>

        <div className="pokedex-detail-col pokedex-detail-side">
          <DetailSection title="生态" className="pokedex-detail-ecology">
            <p
              data-testid="pokedex-description"
              className="pokedex-detail-ecology-desc text-sm leading-relaxed text-slate-700"
            >
              {entry.description || '暂无收录'}
            </p>
            <div data-testid="pokedex-ecology-fruits" className="space-y-1">
              <h4 className="text-meta font-medium text-slate-700">果实</h4>
              {entry.ecology.fruits.length === 0 ? (
                <p className="text-meta text-ink-soft">暂无收录</p>
              ) : (
                entry.ecology.fruits.map((fruit) => (
                  <div key={fruit.name} className="space-y-0.5 rounded-lg bg-slate-50 p-2">
                    <p className="text-meta font-medium text-slate-700">{fruit.name}</p>
                    {fruit.description ? <p className="text-meta text-slate-600">{fruit.description}</p> : null}
                    {fruit.sources.length > 0 ? (
                      <p className="text-meta text-ink-soft">来源：{fruit.sources.join('；')}</p>
                    ) : null}
                  </div>
                ))
              )}
            </div>
            <div data-testid="pokedex-ecology-eggs" className="space-y-1">
              <h4 className="text-meta font-medium text-slate-700">精灵蛋</h4>
              {entry.ecology.eggs.length === 0 ? (
                <p className="text-meta text-ink-soft">暂无收录</p>
              ) : (
                entry.ecology.eggs.map((egg) => (
                  <div key={egg.name} className="space-y-0.5 rounded-lg bg-slate-50 p-2">
                    <p className="text-meta font-medium text-slate-700">
                      {egg.name}
                      {egg.fixedNature ? `（固定性格：${egg.fixedNature}）` : ''}
                    </p>
                    {egg.description ? <p className="text-meta text-slate-600">{egg.description}</p> : null}
                    {egg.sources.length > 0 ? (
                      <p className="text-meta text-ink-soft">来源：{egg.sources.join('；')}</p>
                    ) : null}
                  </div>
                ))
              )}
            </div>
            <div data-testid="pokedex-ecology-activities" className="space-y-1">
              <h4 className="text-meta font-medium text-slate-700">活动获取</h4>
              {entry.ecology.activities.length === 0 ? (
                <p className="text-meta text-ink-soft">暂无收录</p>
              ) : (
                entry.ecology.activities.map((activity, index) => (
                  <div key={`${activity.name}-${index}`} className="space-y-0.5 rounded-lg bg-slate-50 p-2">
                    <p className="text-meta font-medium text-slate-700">{activity.name}</p>
                    {activity.window ? (
                      <p className="text-meta text-slate-600">时间：{activity.window}</p>
                    ) : null}
                    {activity.note ? <p className="text-meta text-ink-soft">{activity.note}</p> : null}
                  </div>
                ))
              )}
            </div>
          </DetailSection>
        </div>
      </div>

      <PokedexAttribution />
    </div>
  );
}

/** 收集 · 图鉴：674 个形态的搜索 / 常驻筛选 / 高级筛选 / 详情。 */
export function Pokedex({ onNavigate }: PokedexProps) {
  const { owned } = useOwnedPets();
  const { excluded } = useAccountFilter();
  const [filters, setFilters] = useState<PokedexFilters>(DEFAULT_POKEDEX_FILTERS);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  /** 独立「筛选」页是否打开：仅切换图鉴列表区的呈现，不新建路由、不改导航。 */
  const [filterOpen, setFilterOpen] = useState(false);
  /** 折叠其他形态（用户偏好）：只影响列表展示，不清筛选；清除筛选也保留此偏好。 */
  const [collapseForms, setCollapseForms] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const listScrollTopRef = useRef(0);
  const restoreScrollTopRef = useRef<number | null>(null);

  /** RV-169：从滚动后的列表进入详情时滚到顶部；返回列表时恢复原滚动位置（筛选/分页状态本就保留）。 */
  const openEntry = (key: string) => {
    listScrollTopRef.current = typeof window === 'undefined' ? 0 : window.scrollY;
    setSelectedKey(key);
    const entry = POKEDEX_ENTRIES.find((item) => item.key === key);
    if (entry) track('pokedex_detail_open', { number: entry.number });
  };
  const backToList = () => {
    restoreScrollTopRef.current = listScrollTopRef.current;
    setSelectedKey(null);
  };
  useEffect(() => {
    if (selectedKey !== null) {
      window.scrollTo(0, 0);
      return;
    }
    if (restoreScrollTopRef.current !== null) {
      const top = restoreScrollTopRef.current;
      restoreScrollTopRef.current = null;
      window.scrollTo(0, top);
    }
  }, [selectedKey]);

  // 拥有统计只算未被账号筛选排除的精灵：与看板 / 收集进度口径一致。
  const effectiveOwned = useMemo(
    () => (excluded.size === 0 ? owned : owned.filter((pet) => !excluded.has(pet.account))),
    [owned, excluded],
  );
  const ownedCounts = useMemo(
    () => ownedCountsByEntry(POKEDEX_ENTRIES, effectiveOwned),
    [effectiveOwned],
  );
  const ownedCount = useCallback((key: string) => ownedCounts.get(key) ?? 0, [ownedCounts]);
  const collected = ownedCounts.size;

  const filtered = useMemo(
    () => filterPokedex(POKEDEX_ENTRIES, filters, ownedCount),
    [filters, ownedCount],
  );
  /** 折叠只作用于当前筛选结果：搜索只剩某异形态时，它就是该编号第一条，不会被误折叠。 */
  const canonicalEntries = useMemo(() => keepFirstFormPerNumber(filtered), [filtered]);
  const displayed = collapseForms ? canonicalEntries : filtered;
  const hiddenFormCount = filtered.length - canonicalEntries.length;
  const visibleEntries = displayed.slice(0, visibleCount);
  const remaining = displayed.length - visibleEntries.length;
  const advancedCount = filters.stage !== null ? 1 : 0;
  const hasQuery = filters.query.trim().length > 0;

  const updateFilters = (patch: Partial<PokedexFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setVisibleCount(PAGE_SIZE);
  };
  const clearFilters = () => {
    setFilters(DEFAULT_POKEDEX_FILTERS);
    setVisibleCount(PAGE_SIZE);
  };
  const toggleCollapseForms = () => {
    setCollapseForms((prev) => !prev);
    setVisibleCount(PAGE_SIZE);
  };
  /**
   * EggGroupTile 原语是多选回传（点未选项时会把已选项与新项一起回传）；
   * 图鉴系别 / 蛋组沿用互斥单选：取新增项替换旧值，点已选项（回传为空）或「清除 / 全部」→ null。
   */
  const pickSingle = (values: string[], previous: string | null): string | null => {
    if (values.length === 1) return values[0] === previous ? null : values[0];
    return values.find((value) => value !== previous) ?? null;
  };
  const handleTypeChange = (values: string[]) => {
    updateFilters({ type: pickSingle(values, filters.type) });
  };
  const handleEggGroupChange = (values: string[]) => {
    const previous = filters.eggGroup === null ? null : String(filters.eggGroup);
    const next = pickSingle(values, previous);
    updateFilters({ eggGroup: next ? Number(next) : null });
  };

  const selectedEntry = selectedKey
    ? (POKEDEX_ENTRIES.find((entry) => entry.key === selectedKey) ?? null)
    : null;

  /** 列表工具栏「筛选（已选 n）」的 n：搜索词（去空白非空）+ 五类筛选各计 1；折叠偏好不计入。 */
  const activeFilterCount =
    (hasQuery ? 1 : 0) +
    (filters.type !== null ? 1 : 0) +
    (filters.eggGroup !== null ? 1 : 0) +
    (filters.owned !== 'all' ? 1 : 0) +
    (filters.stage !== null ? 1 : 0) +
    (filters.nature !== null ? 1 : 0);

  return (
    <main data-testid="pokedex" className="pokedex-page mx-auto max-w-md space-y-2 px-3 pb-24 pt-2">
      {selectedEntry ? (
        <PokedexDetail
          entry={selectedEntry}
          ownedCount={ownedCount(selectedEntry.key)}
          onBack={backToList}
          onNavigate={onNavigate}
        />
      ) : filterOpen ? (
        <div data-testid="pokedex-filter-page" className="pokedex-filter-page">
          <div data-testid="pokedex-filter-header" className="pokedex-filter-header">
            <button
              type="button"
              data-testid="pokedex-filter-back"
              aria-label="返回图鉴列表"
              onClick={() => setFilterOpen(false)}
              className="pokedex-filter-back"
            >
              返回
            </button>
            <h2 className="pokedex-filter-title">筛选</h2>
            <button
              type="button"
              data-testid="pokedex-filter-reset"
              onClick={clearFilters}
              className="pokedex-filter-reset"
            >
              重置
            </button>
          </div>

          <div className="pokedex-filter-body">
            <div className="pokedex-search-box relative min-w-0">
              <input
                type="text"
                data-mat="search"
                data-testid="pokedex-search"
                aria-label="搜索图鉴"
                value={filters.query}
                onChange={(event) => updateFilters({ query: event.target.value })}
                placeholder="搜索名称 / 编号 / 形态"
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 pr-10 text-sm text-slate-800 shadow-sm placeholder:text-slate-400"
              />
              {hasQuery ? (
                <button
                  type="button"
                  data-testid="pokedex-search-clear"
                  aria-label="清空搜索词"
                  onClick={() => updateFilters({ query: '' })}
                  className="absolute right-1 top-1/2 inline-flex min-h-[32px] min-w-[32px] -translate-y-1/2 items-center justify-center rounded-full border border-line bg-surface text-base font-semibold leading-none text-ink-muted transition-colors active:bg-surface-sunken"
                >
                  ×
                </button>
              ) : null}
            </div>

            <div className="pokedex-filters">
              <div className="pokedex-filter-row flex min-w-0 flex-wrap items-center gap-1.5">
                <div className="pokedex-tile-row flex min-w-0 flex-wrap items-center gap-1.5">
                  <EggGroupTile
                    label="系别筛选"
                    values={filters.type ? [filters.type] : []}
                    options={TYPE_OPTIONS}
                    onValuesChange={handleTypeChange}
                    allLabel="全部系别"
                    testId="pokedex-type-filter"
                    menuTestId="pokedex-type-options"
                    optionTestId={(value) => `pokedex-type-option-${value || 'all'}`}
                    renderOptionIcon={(option) => <PokedexTypeIcon type={option.value} />}
                    className="pokedex-type-tile shrink-0"
                  />
                  <EggGroupTile
                    label="蛋组筛选"
                    values={filters.eggGroup === null ? [] : [String(filters.eggGroup)]}
                    options={EGG_GROUP_OPTIONS}
                    onValuesChange={handleEggGroupChange}
                    allLabel="全部蛋组"
                    testId="pokedex-egg-filter"
                    menuTestId="pokedex-egg-options"
                    optionTestId={(value) => `pokedex-egg-option-${value || 'all'}`}
                    className="pokedex-egg-tile shrink-0"
                  />
                  <FilterAccordion
                    inline
                    compact
                    popover
                    panelPortal
                    dimensions={[
                      {
                        id: 'nature',
                        label: '推荐性格',
                        options: NATURE_OPTIONS,
                        selected: filters.nature ? [filters.nature] : [],
                        onToggle: (value) =>
                          updateFilters({ nature: filters.nature === value ? null : value }),
                        onClear: () => updateFilters({ nature: null }),
                        columns: 4,
                      },
                    ]}
                  />
                </div>
                <div className="pokedex-owned-row-wrap flex min-w-0 flex-wrap items-center gap-1.5">
                  <div
                    className="pokedex-owned-row flex min-w-0 flex-wrap items-center gap-1"
                    role="group"
                    aria-label="拥有状态"
                  >
                    {OWNED_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`pokedex-owned-${option.value}`}
                        aria-pressed={filters.owned === option.value}
                        onClick={() => updateFilters({ owned: option.value })}
                        className={chipClass(filters.owned === option.value)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="pokedex-advanced space-y-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
                <button
                  type="button"
                  data-testid="pokedex-advanced-toggle"
                  aria-expanded={advancedOpen}
                  onClick={() => setAdvancedOpen((open) => !open)}
                  className="pokedex-advanced-toggle flex min-h-[36px] w-full items-center justify-between text-meta font-medium text-slate-700"
                >
                  <span>更多筛选（已选 {advancedCount}）</span>
                  <span className="text-ink-soft">{advancedOpen ? '收起' : '展开'}</span>
                </button>
                {advancedOpen ? (
                  <div data-testid="pokedex-advanced-panel" className="pokedex-advanced-panel space-y-2 border-t border-slate-100 pt-2">
                    <div className="space-y-1">
                      <p className="text-meta text-ink-soft">阶数</p>
                      <div className="flex flex-wrap gap-1" role="group" aria-label="阶数">
                        <button
                          type="button"
                          data-testid="pokedex-stage-all"
                          aria-pressed={filters.stage === null}
                          onClick={() => updateFilters({ stage: null })}
                          className={chipClass(filters.stage === null, true)}
                        >
                          全部
                        </button>
                        {POKEDEX_STAGES.map((stage) => (
                          <button
                            key={stage}
                            type="button"
                            data-testid={`pokedex-stage-${stage}`}
                            aria-pressed={filters.stage === stage}
                            onClick={() => updateFilters({ stage: filters.stage === stage ? null : stage })}
                            className={chipClass(filters.stage === stage, true)}
                          >
                            {stage}阶
                          </button>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="pokedex-advanced-clear"
                      onClick={() => updateFilters({ stage: null })}
                      className="pokedex-advanced-clear min-h-[32px] rounded-full border border-slate-200 px-3 text-meta text-slate-600"
                    >
                      清空高级筛选
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="pokedex-filter-footer">
            <button
              type="button"
              data-testid="pokedex-filter-done"
              onClick={() => setFilterOpen(false)}
              className="pokedex-filter-done"
            >
              查看 {displayed.length} 条结果
            </button>
          </div>
        </div>
      ) : (
        <div className="pokedex-list-view">
          <div data-testid="pokedex-list-toolbar" className="pokedex-list-toolbar">
            <button
              type="button"
              data-testid="pokedex-open-filters"
              data-active={activeFilterCount > 0 ? 'true' : 'false'}
              onClick={() => setFilterOpen(true)}
              className={`pokedex-open-filters${activeFilterCount > 0 ? ' is-active' : ''}`}
            >
              筛选{activeFilterCount > 0 ? `（已选 ${activeFilterCount}）` : ''}
            </button>
            <button
              type="button"
              data-testid="pokedex-forms-toggle"
              aria-pressed={collapseForms}
              onClick={toggleCollapseForms}
              className={`${chipClass(collapseForms)} pokedex-forms-toggle shrink-0 whitespace-nowrap`}
            >
              {collapseForms ? '展开其他形态' : '折叠其他形态'}
              {hiddenFormCount > 0 ? `（${hiddenFormCount}）` : ''}
            </button>
            <span
              data-testid="pokedex-progress"
              className="pokedex-progress shrink-0 whitespace-nowrap text-meta font-medium text-emerald-700"
            >
              已收集 {collected} / {POKEDEX_ENTRIES.length}
            </span>
          </div>

            {displayed.length === 0 ? (
              <div
                data-testid="pokedex-empty"
                className="pokedex-empty space-y-2 rounded-xl border border-dashed border-slate-200 bg-white p-6 text-center"
              >
                <p className="text-sm text-slate-600">没有符合条件的精灵</p>
                <button
                  type="button"
                  data-testid="pokedex-clear-filters"
                  onClick={clearFilters}
                  className="min-h-[36px] rounded-full border border-emerald-500 px-4 text-meta font-medium text-emerald-700"
                >
                  清除筛选
                </button>
              </div>
            ) : (
              <>
                <div data-testid="pokedex-list" className="pokedex-grid grid grid-cols-2 gap-2">
                  {visibleEntries.map((entry) => (
                    <PokedexCard
                      key={entry.key}
                      entry={entry}
                      ownedCount={ownedCount(entry.key)}
                      onOpen={() => openEntry(entry.key)}
                    />
                  ))}
                </div>
                {remaining > 0 ? (
                  <button
                    type="button"
                    data-testid="pokedex-load-more"
                    onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
                    className="pokedex-load-more min-h-[40px] w-full rounded-xl border border-slate-200 bg-white text-meta font-medium text-slate-600 shadow-sm"
                  >
                    加载更多（剩余 {remaining}）
                  </button>
                ) : null}
              </>
            )}

            <PokedexAttribution />
          </div>
      )}
    </main>
  );
}
