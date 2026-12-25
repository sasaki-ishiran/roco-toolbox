import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  buildChainSearchIndex,
  buildTagIndex,
  chainKeyOf,
  computeFacetCounts,
  DEFAULT_HEIGHT_RANGE,
  filterByTags,
  matchesHeightRange,
} from '../domain/petFilters';
import type { HeightRange, PetTag } from '../domain/petFilters';
import type { OwnedPet } from '../domain/types';
import { speciesDisplayName } from '../domain/speciesName';
import {
  allNatureNames,
  eggGroupNames,
  species,
  targetNaturePool,
} from '../data/catalog';
import { EmptyState } from './EmptyState';
import { PetList } from './PetList';
import { EggGroupModeActions } from './primitives/EggGroupModeActions';
import { NatureFilterPanel } from './primitives/NatureFilterPanel';
import { FilterAccordion } from './FilterAccordion';
import { formatPercent } from './formatPercent';
import { FilterPanel } from './primitives/FilterPanel';
import { FilterOptionRow } from './primitives/FilterOptionRow';
import { useNoScrollThrough } from './primitives/useNoScrollThrough';
import {
  useCollapsibleRailContext,
  useCollapsibleRailPanel,
} from './primitives/collapsibleRail';
import { SearchField } from './primitives/SearchField';
import { StateNotice } from './primitives/StateNotice';
import { useOwnedPets } from './useOwnedPets';
import {
  clearInventoryFilters,
  setMyPetsEggGroupMatchMode,
  setMyPetsHeightRange,
  setMyPetsSelected,
  setMyPetsSizeUnit,
  setMyPetsCardDetail,
  setMyPetsCardLabel,
  setMyPetsCardLabelMetric,
  useMyPetsFilters,
} from './myPetsFilterStore';
import { useLandscape, usePhoneLandscape, useSixteenTenLandscape } from './useWideLandscape';
import { setPersonalQuery, usePersonalList } from './listViewStore';
import { inventoryColumns } from './petGridColumns';

/** 筛选维度顺序；稀有度单独占一行。 */
const FILTER_DIMENSIONS: Array<{ kind: string; label: string }> = [
  { kind: 'nature', label: '性格' },
  { kind: 'eggGroup', label: '蛋组' },
];

/** 单选维度：体型 / 声音各只能选一个档位（性别 / 稀有 / 蛋组 / 性格仍可多选）。 */
const SINGLE_SELECT_KINDS = new Set(['body', 'voice']);

const BODY_TAG_ORDER = ['大块头', '小不点', '满体重', '零体重'];
const sortBodyFirst = <T extends { label: string }>(tags: T[]): T[] =>
  [...tags].sort((a, b) => BODY_TAG_ORDER.indexOf(a.label) - BODY_TAG_ORDER.indexOf(b.label));
const VOICE_TAG_ORDER = ['婉转声', '粗嗓门', '+100', '-100'];
const sortVoiceFirst = <T extends { label: string }>(tags: T[]): T[] =>
  [...tags].sort((a, b) => VOICE_TAG_ORDER.indexOf(a.label) - VOICE_TAG_ORDER.indexOf(b.label));

const formatPercentInput = (value: number): string => formatPercent(value).replace(/%$/, '');

/** 身高范围的输入框只按百分比（该物种内的百分位）过滤，与下面的显示开关无关。 */
function HeightRangeControl({
  range,
  onChange,
}: {
  range: HeightRange;
  onChange: (range: HeightRange) => void;
}) {
  const isZeroPreset = range.min === 0 && range.max === 0;
  const isFullPreset = range.min === 100 && range.max === 100;
  const [minimum, setMinimum] = useState(formatPercentInput(range.min));
  const [maximum, setMaximum] = useState(formatPercentInput(range.max));

  useEffect(() => {
    setMinimum(formatPercentInput(range.min));
    setMaximum(formatPercentInput(range.max));
  }, [range.min, range.max]);

  const parseValue = (value: string): number | null => {
    const normalized = value.trim().replace(/%$/, '').trim();
    if (normalized === '') return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const commitMinimum = () => {
    const value = parseValue(minimum);
    if (value === null) {
      setMinimum(formatPercentInput(range.min));
      return;
    }
    const min = Math.max(0, Math.min(range.max, value));
    setMinimum(formatPercentInput(min));
    onChange({ min, max: range.max });
  };

  const commitMaximum = () => {
    const value = parseValue(maximum);
    if (value === null) {
      setMaximum(formatPercentInput(range.max));
      return;
    }
    const max = Math.min(100, Math.max(range.min, value));
    setMaximum(formatPercentInput(max));
    onChange({ min: range.min, max });
  };

  return (
    <section className="bg-white px-1.5 py-0" data-testid="height-filter-controls">
      <div
        data-testid="height-controls-line"
        className="flex flex-wrap items-center gap-0.5 overflow-x-auto whitespace-nowrap text-[10px] text-slate-600"
      >
        <div data-testid="height-inputs-group" className="flex shrink-0 items-center gap-0.5">
          <span className="shrink-0 font-medium">身高:</span>
        <label className="flex w-[84px] shrink-0 items-center rounded-md border border-slate-200 bg-slate-50 px-1 focus-within:border-emerald-500">
          <input
            id="height-range-min"
            type="text"
            inputMode="decimal"
            value={minimum}
            aria-label="最低身高百分比"
            onChange={(event) => setMinimum(event.currentTarget.value)}
            onBlur={commitMinimum}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
            className="w-full min-w-0 bg-transparent py-1 text-center text-[10px] text-slate-700 focus:outline-none"
            data-testid="height-range-min"
          />
          <span className="shrink-0 text-[10px] text-slate-400">%</span>
        </label>
        <span className="shrink-0">至</span>
        <label className="flex w-[84px] shrink-0 items-center rounded-md border border-slate-200 bg-slate-50 px-1 focus-within:border-emerald-500">
          <input
            id="height-range-max"
            type="text"
            inputMode="decimal"
            value={maximum}
            aria-label="最高身高百分比"
            onChange={(event) => setMaximum(event.currentTarget.value)}
            onBlur={commitMaximum}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
            className="w-full min-w-0 bg-transparent py-1 text-center text-[10px] text-slate-700 focus:outline-none"
            data-testid="height-range-max"
          />
          <span className="shrink-0 text-[10px] text-slate-400">%</span>
        </label>
        </div>
        <div data-testid="height-presets-group" className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          aria-pressed={isZeroPreset}
          onClick={() => onChange(isZeroPreset ? { ...DEFAULT_HEIGHT_RANGE } : { min: 0, max: 0 })}
          className={`inline-flex min-h-[28px] shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 py-1 text-[10px] transition ${
            isZeroPreset
              ? 'bg-emerald-500 font-semibold text-white shadow'
              : 'bg-slate-100 font-medium text-slate-500'
          }`}
          data-testid="height-zero-preset"
        >
          零身高
        </button>
        <button
          type="button"
          aria-pressed={isFullPreset}
          onClick={() =>
            onChange(isFullPreset ? { ...DEFAULT_HEIGHT_RANGE } : { min: 100, max: 100 })
          }
          className={`inline-flex min-h-[28px] shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 py-1 text-[10px] transition ${
            isFullPreset
              ? 'bg-emerald-500 font-semibold text-white shadow'
              : 'bg-slate-100 font-medium text-slate-500'
          }`}
          data-testid="height-full-preset"
        >
          满身高
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...DEFAULT_HEIGHT_RANGE })}
          className="inline-flex min-h-[28px] shrink-0 items-center whitespace-nowrap rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-medium text-red-600 transition hover:bg-red-100"
          data-testid="height-range-reset"
        >
          清除
        </button>
        </div>
      </div>
      {/* 卡片显示开关已挪到筛选区顶部；身高和体重共用一个开关（2026-11-18 用户口径） */}
    </section>
  );
}

export interface MyPetsProps {
  /** 空数据时「去导入数据」按钮的跳转 */
  onGoImport?: () => void;
  onTotalCountChange?: (count: number) => void;
  /** 收集页右栏（搜索 / 筛选）是否收起：收起后卡片区变宽，改成多排几张卡 */
  railCollapsed?: boolean;
  /** 只渲染搜索 / 筛选栏（仿真背包右侧复用），不渲染精灵网格 */
  filtersOnly?: boolean;
  /** filtersOnly 模式下，把筛选后的精灵回传给父层 */
  onFilteredPetsChange?: (pets: OwnedPet[]) => void;
  /** 筛选面板头部、百分比/数值左侧的额外入口（竖屏收集页放「仿真背包」，2026-12-06） */
  simEntry?: ReactNode;
}

/**
 * 精灵背包（原「我的精灵」）：只放**全部精灵**。
 *
 * 2026-10-29 用户口径：「合格种公」视图不要了——挑种公去「收集 · 种公」看种公阵列；
 * 母本去看「收集 · 母本」。这里不再有视角切换。
 */
export function MyPets({
  onGoImport,
  onTotalCountChange,
  railCollapsed = false,
  filtersOnly = false,
  onFilteredPetsChange,
  simEntry,
}: MyPetsProps) {
  const { owned, accounts, all } = useOwnedPets();
  // 本机全部精灵（不受账号筛选影响）：用来区分「真没数据」和「筛选后为空」
  const libraryPets = all ?? owned;
  // 筛选状态提升到模块级 store：切页签 / 切视角都不丢（2026-10-04 用户拍板）
  const {
    selected,
    heightRange,
    sizeUnit,
    eggGroupMatchMode,
    detailMetric,
    cardLabel,
    cardLabelMetric,
  } = useMyPetsFilters();
  const [showAllNatures, setShowAllNatures] = useState(false);
  /** 身高筛选默认收起（2026-12-09 标注：改成折叠按钮），展开后才渲染输入框 */
  const [heightOpen, setHeightOpen] = useState(false);

  // 搜索是本次会话的临时查看条件（切页保留、重启清空），放 listViewStore
  const nameQuery = usePersonalList('inventory-all').query;
  const setNameQuery = (value: string) => setPersonalQuery('inventory-all', value);

  const speciesByGameId = useMemo(() => new Map(species.map((s) => [s.gameId, s])), []);
  // 进化链搜索索引：搜链上任一成员名/图鉴号 → 命中整条链（火花→焰火/火神）
  const chainSearchIndex = useMemo(() => buildChainSearchIndex(species), []);
  /** 该精灵是否命中搜索词（按进化链全员匹配，图鉴未收录时退回抓包原名） */
  const petMatchesQuery = (pet: OwnedPet, query: string): boolean => {
    const entry = speciesByGameId.get(pet.gameId);
    const text =
      chainSearchIndex.get(chainKeyOf(entry, pet.gameId)) ??
      speciesDisplayName(entry, pet.name).toLowerCase();
    return text.includes(query);
  };
  /** 宽横屏（≥1120 横屏）才给 5 / 6 列；竖屏固定四列（2026-11-30 用户口径：移除三列/四列切换） */
  /**
   * 手机横屏（2026-11-30 用户口径）：筛选改成仿真背包那套「主区 2/3 + 筛选页 1/3」紧凑版式，
   * 主区从约 300px 回到约 430px；卡片是否用横屏大字几何由卡宽（容器查询）决定。
   */
  const landscape = useLandscape();
  const phoneLandscape = usePhoneLandscape();
  const railPanelRef = useRef<HTMLDivElement>(null);
  const railSlide = useCollapsibleRailContext();
  useCollapsibleRailPanel(railPanelRef);
  /** 2026-12-09：横屏身高面板也是浮层，贴合自己的瓦片、留在筛选栏内。 */
  const [heightPanel, setHeightPanel] = useState<{ top: number; left: number; width: number } | null>(null);
  useEffect(() => {
    if (!phoneLandscape || !heightOpen) { setHeightPanel(null); return; }
    const tile = document.querySelector('[data-testid="height-filter-toggle"]');
    const rail = tile?.closest('.collection-rail');
    if (!tile || !rail) { setHeightPanel(null); return; }
    const t = tile.getBoundingClientRect();
    const r = rail.getBoundingClientRect();
    const width = r.width;
    const left = Math.min(Math.max(r.left, t.left), Math.max(r.left, r.right - width));
    setHeightPanel({ top: t.bottom + 4, left, width });
  }, [phoneLandscape, heightOpen]);
  const sixteenTen = useSixteenTenLandscape();
  /* 2026-12-05：横屏筛选栏吃掉滚动（事件委派）。必须放在所有早退之前，
     否则账号为空与否会改变 hook 数量，触发 “Rendered more hooks than during the previous render”。 */
  /** 2026-12-09：身高浮层展开时点外部自动收起。 */
  useEffect(() => {
    if (!heightOpen || window.location.search.includes('keepPanel')) return undefined;
    const closeIfOutside = (event: Event): void => {
      const target = event.target as Element | null;
      if (!target) return;
      if (target.closest('[data-testid="height-filter-toggle"]')) return;
      if (target.closest('[data-testid="height-filter-panel"]')) return;
      if (target.closest('[data-testid="height-filter-section"]')) return;
      setHeightOpen(false);
    };
    document.addEventListener('pointerdown', closeIfOutside, true);
    return () => document.removeEventListener('pointerdown', closeIfOutside, true);
  }, [heightOpen]);

  useNoScrollThrough(landscape || phoneLandscape);
  /**
   * 卡片比例两态一致（2026-12-02 用户口径）：16:10 以上横屏展开筛选排 4 列、
   * 收起排 6 列，两态卡宽一致；规则集中在 inventoryColumns（可单测）。
   */
  /**
   * 2026-12-17 用户口径：回退放大样式，精灵背包横屏改为 6 列，宽度与仿真背包卡片一致；
   * 竖屏仍固定四列。
   */
  const effectiveColumns = landscape
    ? (railCollapsed ? 6 : 5)
    : inventoryColumns({ landscape, sixteenTen, railCollapsed });

  const mainRef = useRef<HTMLDivElement | null>(null);
  const { tags, index } = useMemo(
    () => buildTagIndex(owned, speciesByGameId, eggGroupNames),
    [owned, speciesByGameId],
  );
  // 账号筛选交给页面顶部的 AccountFilterBar，下方筛选面板不再重复展示账号标签
  // （2026-10-05 用户拍板去冗余）
  const displayTags = useMemo(() => {
    const visible = tags.filter(
      (tag) =>
        tag.kind !== 'account' &&
        !(tag.kind === 'body' && (tag.label === '满身高' || tag.label === '零身高')),
    );
    const present = new Set(visible.map((tag) => tag.id));
    const allNatureOptions = new Set([
      ...targetNaturePool.map((entry) => entry.name),
      ...allNatureNames,
    ]);
    const missingNatures = [...allNatureOptions]
      .filter((name) => !present.has(`nature:${name}`))
      .map((name) => ({
        id: `nature:${name}`,
        kind: 'nature' as const,
        label: name,
      }));
    // 2026-12-09：蛋组必须列出目录里的全部组（不依赖当前数据里出现过哪些）
    const missingEggGroups = Object.entries(eggGroupNames)
      .map(([key, name]) => ({ index: Number(key), name: String(name) }))
      // 「未发现」是占位组，不作为筛选项（2026-12-09）
      .filter(({ name }) => name !== '未发现')
      .filter(({ index }) => !present.has('eggGroup:' + index))
      .map(({ index, name }) => ({ id: 'eggGroup:' + index, kind: 'eggGroup' as const, label: name }));
    return [...visible, ...missingNatures, ...missingEggGroups];
  }, [tags]);

  /** 身高范围筛选（百分比口径，2026-11-17 起：卡片显示开关不参与筛选）。 */
  const heightIndices = useMemo(
    () =>
      owned.flatMap((pet, index) =>
        matchesHeightRange(pet.heightPercent, heightRange) ? [index] : [],
      ),
    [owned, heightRange],
  );
  const heightRangeActive =
    heightRange.min !== DEFAULT_HEIGHT_RANGE.min || heightRange.max !== DEFAULT_HEIGHT_RANGE.max;

  const filteredIndices = useMemo(() => {
    const selectedTagIds = [...selected];
    const selectedEggGroupIds = selectedTagIds.filter((id) => id.startsWith('eggGroup:'));
    const tagIdsForUnionFilter =
      eggGroupMatchMode === 'dual'
        ? selectedTagIds.filter((id) => !id.startsWith('eggGroup:'))
        : selectedTagIds;
    const tagIndices =
      tagIdsForUnionFilter.length === 0
        ? owned.map((_, i) => i)
        : filterByTags(index, tagIdsForUnionFilter);
    const eggGroupSets =
      eggGroupMatchMode === 'dual'
        ? selectedEggGroupIds.map((id) => new Set(index[id] ?? []))
        : [];
    const eggGroupIndices =
      eggGroupSets.length > 0
        ? tagIndices.filter((itemIndex) => eggGroupSets.every((group) => group.has(itemIndex)))
        : tagIndices;
    if (!heightRangeActive) return eggGroupIndices;
    const heightIndexSet = new Set(heightIndices);
    return eggGroupIndices.filter((itemIndex) => heightIndexSet.has(itemIndex));
  }, [selected, eggGroupMatchMode, index, owned, heightRangeActive, heightIndices]);

  // 动态标签数量：按"其他类别已选条件"和身高范围重新计算。
  const facetCounts = useMemo(
    () =>
      computeFacetCounts(
        index,
        [...selected].filter((id) => !id.startsWith('account:')),
        heightRangeActive ? heightIndices : undefined,
        eggGroupMatchMode === 'dual' ? 'eggGroup' : undefined,
      ),
    [index, selected, heightRangeActive, heightIndices, eggGroupMatchMode],
  );

  // 名称搜索 + 标签筛选的最终结果（搜索不持久化；按进化链全员匹配）
  const visiblePets = useMemo(() => {
    const list = filteredIndices.map((i) => owned[i]);
    const query = nameQuery.trim().toLowerCase();
    if (!query) return list;
    return list.filter((pet) => petMatchesQuery(pet, query));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredIndices, owned, nameQuery, speciesByGameId, chainSearchIndex]);

  useEffect(() => {
    // 收集页入口卡的「共 N 只」是背包总数，不随筛选/搜索变化
    onTotalCountChange?.(owned.length);
  }, [owned.length, onTotalCountChange]);

  // 仿真背包右侧复用筛选栏时，把当前筛选结果交给父层画格子
  useEffect(() => {
    if (!filtersOnly) return;
    onFilteredPetsChange?.([...visiblePets]);
  }, [filtersOnly, onFilteredPetsChange, visiblePets]);

  const toggle = (tagId: string) => {
    const kind = tagId.split(':')[0];
    const next = new Set(selected);
    if (SINGLE_SELECT_KINDS.has(kind)) {
      const wasOn = next.has(tagId);
      for (const id of [...next]) {
        if (id.startsWith(`${kind}:`)) next.delete(id);
      }
      // 点已选中的那个 = 取消（回到「不限」），点另一个 = 换过去
      if (!wasOn) next.add(tagId);
    } else if (next.has(tagId)) {
      next.delete(tagId);
    } else {
      next.add(tagId);
    }
    setMyPetsSelected(next);
  };

  const toggleNatureTags = (tags: PetTag[]) => {
    if (tags.length === 0) return;
    const allSelected = tags.every((tag) => selected.has(tag.id));
    const next = new Set(selected);
    for (const tag of tags) {
      if (allSelected) next.delete(tag.id);
      else next.add(tag.id);
    }
    setMyPetsSelected(next);
  };

  const clearTagKind = (kind: 'shiny' | 'body' | 'voice') => {
    setMyPetsSelected(new Set([...selected].filter((id) => !id.startsWith(`${kind}:`))));
  };

  // 完全没数据才早退；账号筛选全取消导致 owned 为空时，保留页面与顶部账号筛选条
  // （2026-10-05 用户反馈：全取消后控件会消失）
  if (accounts.length === 0) {
    if (filtersOnly) {
      return <aside className="inventory-filter-only" data-testid="inventory-filters-only" />;
    }
    return (
      <main className="mx-auto max-w-md p-4">
        <div className="home-empty-center collection-empty-center" data-testid="collection-empty-center">
          <EmptyState onGoImport={onGoImport} actionOnly />
        </div>
      </main>
    );
  }

  const selectedLabels = [
    ...displayTags.filter((tag) => selected.has(tag.id)).map((tag) => tag.label),
    ...(heightRangeActive
      ? [
          isHeightPreset(heightRange)
            ? `身高 ${formatPercent(heightRange.min)}`
            : `身高 ${formatPercent(heightRange.min)}–${formatPercent(heightRange.max)}`,
        ]
      : []),
  ];
  const selectedFilterCount = selected.size + (heightRangeActive ? 1 : 0);
  const tagsOfKind = (kind: string, labels?: string[]) =>
    displayTags.filter(
      (tag) => tag.kind === kind && (labels === undefined || labels.includes(tag.label)),
    );
  const selectedEggGroupIds = [...selected].filter((id) => id.startsWith('eggGroup:'));
  const natureContent = (
    <NatureFilterPanel
      tags={tagsOfKind('nature')}
      counts={facetCounts}
      selected={selected}
      onToggle={toggle}
      onToggleMany={(tags) => toggleNatureTags([...tags])}
      onClear={() =>
        setMyPetsSelected(new Set([...selected].filter((id) => !id.startsWith('nature:'))))
      }
      showAll={showAllNatures}
      onShowAllChange={setShowAllNatures}
    />
  );
  const eggGroupModeActions = (
    <EggGroupModeActions
      mode={eggGroupMatchMode}
      onModeChange={setMyPetsEggGroupMatchMode}
      onClear={() =>
        setMyPetsSelected(new Set([...selected].filter((id) => !id.startsWith('eggGroup:'))))
      }
      selectedCount={selectedEggGroupIds.length}
    />
  );
  const filterDimensions = FILTER_DIMENSIONS.filter(({ kind }) =>
    displayTags.some((tag) => tag.kind === kind),
  ).map(({ kind, label }) => {
    const groupTags = tagsOfKind(kind);
    return {
      id: kind,
      label,
      options: groupTags.map((tag) => {
        const on = selected.has(tag.id);
        const limitReached =
          kind === 'eggGroup' &&
          eggGroupMatchMode === 'dual' &&
          selectedEggGroupIds.length >= 2 &&
          !on;
        return {
          value: tag.id,
          // 2026-12-09 标注：组别选项不显示数量
          label: tag.label,
          // 已选项即使当前命中 0 也必须能取消（已选但被置灰就点不掉，只能整页重置；R2-4-M02）
          disabled: limitReached,
        };
      }),
      selected: groupTags.filter((tag) => selected.has(tag.id)).map((tag) => tag.id),
      onToggle: (id: string) => toggle(id),
      onClear: () =>
        setMyPetsSelected(new Set([...selected].filter((id) => !id.startsWith(`${kind}:`)))),
      actionsRow: kind === 'eggGroup' ? eggGroupModeActions : undefined,
      content: kind === 'nature' ? natureContent : undefined,
      centerOptions: kind === 'eggGroup',
      // 横屏筛选页只有约 230px：蛋组 4 列会把三字组名截断，窄栏改 3 列（2026-12-09）
      // 2026-12-09：蛋组统一 4 列（横屏筛选栏约 230px，四列排得下三字组名）
      columns: kind === 'eggGroup' ? (4 as const) : undefined,
      hideClear: kind === 'nature' || kind === 'eggGroup',
    };
  });

  /** 2026-12-09：横屏三行头部的零件，从页头/正文里提出来复用。 */
  const genderFilter = (
    <FilterOptionRow
    kind="gender"
    tags={tagsOfKind('gender', ['公', '母'])}
    selected={selected}
    counts={facetCounts}
    onToggle={toggle}
    className="shrink-0"
    />
  );

  const rarityFilter = (
    <div className="shrink-0" data-testid="pet-rarity-filter">
    <FilterOptionRow
    kind="shiny"
    tags={tagsOfKind('shiny', ['炫彩', '异色', '异色炫彩'])}
    selected={selected}
    counts={facetCounts}
    onToggle={toggle}
    compact
    className="shrink-0"
    />
    </div>
  );

  /** 卡片显示切换（百分比/数值、编号/蛋组），横屏第一行用。 */
  const cardSizeToggle = (
    <div
    className="flex shrink-0 flex-nowrap items-center gap-1 whitespace-nowrap"
    data-testid="card-size-display"
    >
    <span className="flex items-center gap-0.5 rounded-md bg-slate-100 p-0.5">
    {(
    [
    ['percent', '百分比'],
    ['value', '数值'],
    ] as const
    ).map(([value, text]) => (
    <button
    key={value}
    type="button"
    aria-pressed={sizeUnit === value}
    onClick={() => setMyPetsSizeUnit(value)}
    className={`min-h-[23px] whitespace-nowrap rounded px-1.5 text-[10px] font-medium transition ${
    sizeUnit === value ? 'bg-emerald-500 text-on-accent shadow' : 'text-slate-500'
    }`}
    data-testid={`card-size-${value}`}
    >
    {text}
    </button>
    ))}
    </span>
    </div>
  );

  /** 2026-12-09：卡片标签二选一滑块——图鉴编号 / 蛋组。 */
  const eggGroupsToggle = (
    <span
      className="flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-slate-100 p-0.5"
      data-testid="card-label-toggle"
    >
      {([['number', '编号'], ['eggGroup', '蛋组']] as const).map(([value, text]) => (
        <button
          key={value}
          type="button"
          aria-pressed={cardLabel === value}
          onClick={() => setMyPetsCardLabel(value)}
          className={`min-h-[23px] whitespace-nowrap rounded px-1.5 text-[10px] font-medium transition ${cardLabel === value ? 'bg-emerald-500 text-on-accent shadow' : 'text-slate-500'}`}
          data-testid={`card-label-${value}`}
        >
          {text}
        </button>
      ))}
    </span>
  );

  /**
   * 2026-12-14 用户口径：横屏卡左列改显示成长数据——身高 / 体重，与上方的百分比/数值开关配合。
   * 蛋组不再画到横屏卡上，但左侧筛选栏的蛋组选项保留。
   */
  const metricToggle = (
    <span
      className="flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-slate-100 p-0.5"
      data-testid="card-label-toggle"
    >
      {([['height', '身高'], ['weight', '体重']] as const).map(([value, text]) => (
        <button
          key={value}
          type="button"
          aria-pressed={cardLabelMetric === value}
          onClick={() => setMyPetsCardLabelMetric(value)}
          className={`min-h-[23px] whitespace-nowrap rounded px-1.5 text-[10px] font-medium transition ${cardLabelMetric === value ? 'bg-emerald-500 text-on-accent shadow' : 'text-slate-500'}`}
          data-testid={`card-label-${value}`}
        >
          {text}
        </button>
      ))}
    </span>
  );

  /** 2026-12-09：清除/重置逻辑抽出来，横屏三行头部里重置按钮复用。 */
  const clearAllFilters = () => {
    clearInventoryFilters();
    setNameQuery('');
  };

  const heightToggle = (
    <button
    type="button"
    aria-expanded={heightOpen}
    onClick={() => setHeightOpen((open) => !open)}
    data-testid="height-filter-toggle"
    className={`flex min-h-[28px] shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[10px] transition ${
    heightOpen
    ? 'border-emerald-100 bg-emerald-50 font-semibold text-emerald-600'
    : 'border-transparent bg-slate-50 font-medium text-slate-600'
    }`}
    >
    身高
    {heightRangeActive ? (
    <span className="font-normal text-emerald-600" data-testid="height-filter-summary">
    {isHeightPreset(heightRange)
    ? `${formatPercent(heightRange.min)}`
    : `${formatPercent(heightRange.min)}–${formatPercent(heightRange.max)}`}
    </span>
    ) : (
    <span className="filter-tile-hint text-[9px] font-normal text-slate-300">不限</span>
    )}
    <span
    aria-hidden="true"
    className={`text-[10px] text-slate-300 transition-transform ${heightOpen ? 'rotate-180' : ''}`}
    >
    ▼
    </span>
    </button>
  );

  const filterRail = (
    <div
      className={`collection-rail space-y-1${filtersOnly || phoneLandscape ? ' inventory-filter-only-rail' : ''}`}
      data-testid="inventory-filter-rail"
    >
          {/* 搜索常显、独立于高级筛选（2026-10-24 统一控件）；竖屏的「仿真背包」入口在搜索框右侧（2026-12-09） */}
          <div className="flex items-center gap-1" data-testid="pet-search-row">
            <SearchField
              className="min-w-0 flex-1"
              label="搜索精灵名"
              value={nameQuery}
              onValueChange={setNameQuery}
              placeholder="搜索精灵名"
              testId="pet-name-search"
            />
            {simEntry}
          </div>
      <FilterPanel
        title={`筛选${selectedFilterCount > 0 ? `（${selectedFilterCount}）` : ''}`}
        dense
        collapsible={false}
        onClear={clearAllFilters}
        clearLabel={`重置${selectedFilterCount > 0 ? `（${selectedFilterCount}）` : ''}`}
        testId="pet-filters"
        toggleTestId="pet-filters-toggle"
        clearTestId="pet-filters-reset"
        summary={selectedLabels.length > 0 ? `已选：${selectedLabels.join('、')}` : undefined}
        summaryPosition="bottom"
        summaryTestId="pet-filters-selected"
        headerOverride={phoneLandscape ? (
          <div className="space-y-1">
            {/* 2026-12-09 横屏第一行：百分比/数值 ｜ 身高/体重 ｜ 重置 */}
            <div className="flex flex-wrap items-center gap-1" data-testid="inventory-row-1">
              {cardSizeToggle}
              {metricToggle}
              <button
                type="button"
                onClick={clearAllFilters}
                data-testid="pet-filters-reset"
                className="ml-auto min-h-[23px] shrink-0 whitespace-nowrap rounded-md border border-red-200 bg-red-50 px-1.5 text-[10px] font-medium text-red-600"
              >
                {`重置${selectedFilterCount > 0 ? `（${selectedFilterCount}）` : ''}`}
              </button>
            </div>
            {/* 2026-12-09 横屏第二行：公 ｜ 母 ｜ 特殊奖牌 */}
            <div className="flex flex-wrap items-center gap-1" data-testid="inventory-row-2">
              {genderFilter}
              {rarityFilter}
            </div>
          </div>
        ) : undefined}
        headerExtra={
          <>
            {!phoneLandscape ? genderFilter : null}
            {cardSizeToggle}

            {/* 卡片显示方式：身高和体重共用一个「百分比 / 数值」开关（只改卡片写法，不参与筛选） */}

            {/* 竖屏四列卡：详情行只显示一个成长数据（原型默认体重，2026-11-30 用户口径） */}
            <div
              className="flex shrink-0 flex-nowrap items-center gap-0.5 whitespace-nowrap rounded-md bg-slate-100 p-0.5"
              data-testid="card-detail-toggle"
            >
              {(
                [
                  ['height', '身高'],
                  ['weight', '体重'],
                ] as const
              ).map(([value, text]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={detailMetric === value}
                  onClick={() => setMyPetsCardDetail(value)}
                  className={`min-h-[23px] whitespace-nowrap rounded px-1.5 text-[10px] font-medium transition ${
                    detailMetric === value ? 'bg-emerald-500 text-on-accent shadow' : 'text-slate-500'
                  }`}
                  data-testid={`card-detail-${value}`}
                >
                  {text}
                </button>
              ))}
            </div>
            {/* 2026-12-15：横屏卡面画身高/体重，滑块必须同步；手机横屏已由 headerOverride 接管 */}
            {landscape ? (phoneLandscape ? null : metricToggle) : eggGroupsToggle}

          </>
        }
      >
        {
          /* 稀有在前；身高折叠按钮紧贴性格瓦片左侧（2026-12-09 标注） */}
        <div
          className="relative flex min-w-0 flex-nowrap items-center gap-1"
          data-testid="inventory-primary-filters"
        >
          {!phoneLandscape ? rarityFilter : null}

          {phoneLandscape ? (
            <>
              <div className="min-w-0 flex-1">{heightToggle}</div>
              <div className="min-w-0 flex-1">
                <FilterAccordion inline compact popover align="end" panelToRail dimensions={filterDimensions.filter((d) => d.id === 'nature')} />
              </div>
              <div className="min-w-0 flex-1">
                <FilterAccordion inline compact popover align="end" panelToRail dimensions={filterDimensions.filter((d) => d.id === 'eggGroup')} />
              </div>
            </>
          ) : (
            <>
          {heightToggle}
          <FilterAccordion
            inline
            // 2026-12-09：横屏也走悬浮，挂靠在自己那一组的瓦片上，不占文档流、不挤走下面的奖牌
            popover={!filtersOnly}
            align={phoneLandscape ? 'end' : 'center'}
            centered
            dimensions={filterDimensions}
          />
            </>
          )}
        </div>
        {heightOpen && phoneLandscape && heightPanel ? (
          <div
            className="fixed z-[70] rounded-2xl border border-slate-100 bg-white p-2 shadow-xl"
            style={{ top: heightPanel.top, left: heightPanel.left, width: heightPanel.width }}
            data-testid="height-filter-panel"
          >
            <HeightRangeControl range={heightRange} onChange={setMyPetsHeightRange} />
          </div>
        ) : heightOpen && !phoneLandscape ? (
          <div className="space-y-0.5 bg-white px-1.5 pb-0 pt-1" data-testid="height-filter-section">
            <HeightRangeControl range={heightRange} onChange={setMyPetsHeightRange} />
          </div>
        ) : null}
        <div className="space-y-0.5 bg-white px-1.5 pb-1.5 pt-0.5" data-testid="pet-medal-filters">
          {/* 体型 / 声音不再有「极限」开关：两档极限直接作为选项排在普通档后面 */}
          <FilterOptionRow
            kind="body"
            label="体型:"
            tags={sortBodyFirst(
              tagsOfKind('body', ['大块头', '小不点', '满体重', '零体重']),
            )}
            selected={selected}
            counts={facetCounts}
            onToggle={toggle}
            onClear={() => clearTagKind('body')}
            compact
            disableZeroCount={false}
          />
          <FilterOptionRow
            kind="voice"
            label="声音:"
            tags={sortVoiceFirst(
              tagsOfKind('voice', ['婉转声', '粗嗓门', '+100', '-100']),
            )}
            selected={selected}
            counts={facetCounts}
            onToggle={toggle}
            onClear={() => clearTagKind('voice')}
            compact
            disableZeroCount={false}
          />
        </div>
      </FilterPanel>
    </div>
  );

  if (filtersOnly) {
    return (
      <aside className="inventory-filter-only" data-testid="inventory-filters-only">
        {filterRail}
      </aside>
    );
  }

  return (
    <main className="mx-auto max-w-md space-y-1 px-4 pb-4 pt-0.5" data-testid="collection-inventory">
      <div className="collection-layout">
        {/* 2026-12-22：宽横屏同样要挂 slidePanel 控制器，否则收起后没有 translate，面板仍盖在主区上 */}
        {landscape ? (
          <aside
            ref={railPanelRef}
            className="sp-panel inventory-filter-only"
            data-side="right"
            data-open={railSlide?.open ? 'true' : 'false'}
            data-testid="collection-filter-compact"
          >
            {filterRail}
          </aside>
        ) : (
          filterRail
        )}
        <div className={`collection-main space-y-1${landscape ? '' : ' mt-1'}`} ref={mainRef}>
      {visiblePets.length === 0 ? (
        libraryPets.length === 0 ? (
          <div className="home-empty-center collection-empty-center" data-testid="collection-empty-center">
            <EmptyState onGoImport={onGoImport} actionOnly />
          </div>
        ) : (
          <StateNotice
            kind="empty-query"
            title="没有符合条件的精灵"
            description="试试取消部分标签或搜索词。"
            testId="my-pets-no-match"
          />
        )
      ) : (
        <PetList
          pets={visiblePets}
          speciesByGameId={speciesByGameId}
          eggGroupNames={eggGroupNames}
          showCount={false}
          columns={effectiveColumns}
        />
      )}
        </div>
      </div>
    </main>
  );
}

function isHeightPreset(range: HeightRange): boolean {
  return (range.min === 0 && range.max === 0) || (range.min === 100 && range.max === 100);
}
