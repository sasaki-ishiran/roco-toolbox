import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { eggGroupNames, species } from '../data/catalog';
import { createNaturesResolver } from '../domain/recommendedNatures';
import { buildPriorityStuds } from '../domain/studPriority';
import {
  ALL_SHINY_NATURES,
  SHINY_EIGHT_NATURES,
  SHINY_FACES,
  SHINY_NATURE_TYPES,
  buildShinyTargets,
  isTrueShinyPet,
  shinyLineageOfPet,
  shinyMalesByEggGroup,
  shinyNatureTypeOf,
  type ShinyTarget,
} from '../domain/shinyCollection';
import type { OwnedPet } from '../domain/types';
import { PetAvatar } from './PetAvatar';
import { PetCardLayout } from './PetCardLayout';
import { eggGroupRowCapacity, packEggGroupsIntoRows } from './motherEggGroupPacking';
import { useCollapsibleRailContext, useCollapsibleRailPanel } from './primitives/collapsibleRail';
import { EggGroupTile } from './primitives/EggGroupTile';
import { SearchField } from './primitives/SearchField';
import { SegmentedControl } from './primitives/SegmentedControl';
import { useNatureOverrides } from './natureOverrideStore';
import { useOwnedPets } from './useOwnedPets';
import { useLandscape, useViewportWidth, useWideLandscape } from './useWideLandscape';

type StatusFilter = 'all' | 'done' | 'todo' | 'missing';
type DexSort = 'group' | 'id';
type CollectionView = 'dex' | 'studs';
type MatrixMode = 'six' | 'eight' | 'face' | 'custom';

interface MatrixColumn {
  key: string;
  label: string;
  sub?: string;
  natures: readonly string[];
}

interface DexSectionPart {
  groupId: number;
  name: string;
  done: number;
  total: number;
}

interface DexSection {
  key: string;
  groupId: number;
  parts: DexSectionPart[];
  groups: ShinyTarget[];
}

const EGG_GROUP_OPTIONS = Object.entries(eggGroupNames)
  .filter(([id]) => Number(id) >= 2 && Number(id) <= 15)
  .map(([value, label]) => ({ value, label }));

const STATUS_OPTIONS: readonly { value: StatusFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'done', label: '已达成' },
  { value: 'todo', label: '待达标' },
  { value: 'missing', label: '未记录' },
];

const DEX_SORT_OPTIONS: readonly { value: DexSort; label: string }[] = [
  { value: 'group', label: '按蛋组' },
  { value: 'id', label: '按图鉴号' },
];

const VIEW_OPTIONS: readonly { value: CollectionView; label: string }[] = [
  { value: 'dex', label: '可异色形态' },
  { value: 'studs', label: '异色种公收集' },
];

const MATRIX_MODES: readonly { value: MatrixMode; label: string }[] = [
  { value: 'six', label: '六大类' },
  { value: 'eight', label: '八大性格' },
  { value: 'face', label: '表情' },
  { value: 'custom', label: '自选' },
];

const DEFAULT_CUSTOM_NATURES = ['固执', '沉默', '聪明'];
const MAX_CUSTOM_NATURES = 8;

function primaryGroupId(target: ShinyTarget): number {
  return target.eggGroups[0] ?? Math.min(...target.eggGroups);
}

function statusLabel(status: ShinyTarget['status']): string {
  if (status === 'done') return '已达成';
  if (status === 'todo') return '待达标';
  return '未记录';
}

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 flex items-end justify-center bg-slate-900/35 p-0 sm:items-center sm:p-4"
      style={{ zIndex: 90 }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-md rounded-t-2xl bg-white p-3 shadow-xl sm:rounded-2xl"
        style={{ maxHeight: '80vh', overflowY: 'auto' }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="min-w-0 truncate text-sm font-bold text-slate-900">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-200 text-slate-500"
          >
            ×
          </button>
        </div>
        <div className="mt-2">{children}</div>
      </div>
    </div>
  );
}

export interface ShinyCollectionViewProps {
  /** 固定子视图：母本页嵌「可异色形态」，种公页嵌「异色种公收集」。 */
  view?: CollectionView;
  /** 由所属页面决定子视图时，隐藏内部的「可异色形态 / 异色种公收集」切换。 */
  lockView?: boolean;
}

/**
 * 收集页 · 异色内容（融合进母本页 / 种公页，也可独立使用）。
 * 外层沿用母本页的 collection-layout / collection-rail / sp-panel / SearchField /
 * EggGroupTile / SegmentedControl / PetCardLayout 四列白底分组卡，只替换数据与状态口径。
 */
export function ShinyCollectionView({ view: fixedView, lockView = false }: ShinyCollectionViewProps = {}) {
  const { owned: allOwned, accounts } = useOwnedPets();
  const natureOverrides = useNatureOverrides();
  const railPanelRef = useRef<HTMLDivElement>(null);
  const railSlide = useCollapsibleRailContext();
  useCollapsibleRailPanel(railPanelRef);
  const landscape = useLandscape();
  const wideLandscape = useWideLandscape();
  const viewportWidth = useViewportWidth();
  const filterCollapsed = railSlide ? !railSlide.open : false;
  // 与母本页同一套容量：竖屏固定 4 列，横屏按可用宽度反推，卡片不被压扁。
  const filterRailWidth = wideLandscape ? 22 * 16 : viewportWidth / 3;
  const usableForCards =
    landscape && !filterCollapsed
      ? Math.max(0, viewportWidth - filterRailWidth)
      : viewportWidth;
  const bigWide = landscape && viewportWidth >= 1200;
  const baseCardWidth = bigWide ? 135 : 90;
  const eggGroupCapacity = eggGroupRowCapacity({
    landscape,
    viewportWidth: usableForCards,
    baseCardWidth,
  });
  const naturesOf = useMemo(
    () => createNaturesResolver({ species, overrides: natureOverrides }),
    [natureOverrides],
  );
  const accountOptions = useMemo(() => {
    const fromOwned = [...new Set(allOwned.map((pet) => pet.account))];
    const declared = accounts.filter((name) => fromOwned.includes(name));
    return declared.length > 0 ? declared : fromOwned;
  }, [accounts, allOwned]);
  const [accountChoice, setAccountChoice] = useState<string | null>(null);
  const activeAccount =
    accountChoice && accountOptions.includes(accountChoice) ? accountChoice : accountOptions[0] ?? '';
  const accountOwned = useMemo(
    () => (activeAccount ? allOwned.filter((pet) => pet.account === activeAccount) : [...allOwned]),
    [activeAccount, allOwned],
  );

  const [innerView, setView] = useState<CollectionView>('dex');
  const view = fixedView ?? innerView;
  const [query, setQuery] = useState('');
  const [eggGroupFilter, setEggGroupFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [dexSort, setDexSort] = useState<DexSort>('group');
  const [matrixMode, setMatrixMode] = useState<MatrixMode>('six');
  const [customNatures, setCustomNatures] = useState<string[]>(DEFAULT_CUSTOM_NATURES);
  const [customNotice, setCustomNotice] = useState('');
  const [selectedTarget, setSelectedTarget] = useState<ShinyTarget | null>(null);
  const [selectedCell, setSelectedCell] = useState<{
    groupId: number;
    groupLabel: string;
    columnLabel: string;
    columnSub?: string;
    pets: OwnedPet[];
  } | null>(null);
  const priorityStuds = useMemo(() => buildPriorityStuds(species, eggGroupNames), []);
  const priorityGroupCount = useMemo(() => {
    const groups = new Set<number>();
    for (const item of priorityStuds) for (const groupId of item.groups) groups.add(groupId);
    return groups.size;
  }, [priorityStuds]);

  useEffect(() => {
    setSelectedTarget(null);
    setSelectedCell(null);
    setCustomNotice('');
  }, [activeAccount]);

  useEffect(() => {
    if (!selectedTarget && !selectedCell) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedTarget(null);
        setSelectedCell(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedTarget, selectedCell]);

  const targets = useMemo(
    () => buildShinyTargets(species, accountOwned, naturesOf),
    [accountOwned, naturesOf],
  );
  const speciesByGameId = useMemo(() => new Map(species.map((entry) => [entry.gameId, entry])), []);
  const ownedShinyNaturesByTarget = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const pet of accountOwned) {
      if (!isTrueShinyPet(pet, speciesByGameId)) continue;
      const lineageKey = shinyLineageOfPet(pet, speciesByGameId);
      if (lineageKey == null) continue;
      const key = `shiny:${lineageKey}`;
      const set = map.get(key) ?? new Set<string>();
      set.add(pet.nature);
      map.set(key, set);
    }
    return map;
  }, [accountOwned, speciesByGameId]);
  const malesByGroup = useMemo(
    () => shinyMalesByEggGroup(species, accountOwned),
    [accountOwned],
  );
  const totalShinyMales = useMemo(
    () => accountOwned.filter((pet) => pet.gender === '公' && isTrueShinyPet(pet, speciesByGameId)).length,
    [accountOwned, speciesByGameId],
  );

  const selectedGroups = useMemo(
    () => new Set(eggGroupFilter.map((value) => Number(value))),
    [eggGroupFilter],
  );
  const normalizedQuery = query.trim().toLowerCase();
  const matchedTargets = useMemo(
    () =>
      targets.filter((target) => {
        if (selectedGroups.size > 0 && !target.eggGroups.some((id) => selectedGroups.has(id))) return false;
        if (!normalizedQuery) return true;
        const haystack = [
          target.name,
          target.number,
          ...target.eggGroups.map((id) => eggGroupNames[id] ?? ''),
          ...target.recommended,
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(normalizedQuery);
      }),
    [normalizedQuery, selectedGroups, targets],
  );
  const matchedDone = matchedTargets.filter((target) => target.status === 'done').length;
  const visibleTargets = useMemo(
    () => matchedTargets.filter((target) => statusFilter === 'all' || target.status === statusFilter),
    [matchedTargets, statusFilter],
  );

  /**
   * 与母本页同一套排布：按主蛋组分区、整块按容量打包；
   * 小组共享行，大组独占多行；按图鉴号排序时全部卡片进一个分区。
   */
  const dexSections = useMemo<DexSection[]>(() => {
    const byNumber = (a: ShinyTarget, b: ShinyTarget) =>
      Number(a.number) - Number(b.number) || a.eggGameId - b.eggGameId;
    if (dexSort === 'id') {
      const items = [...visibleTargets].sort(byNumber);
      if (items.length === 0) return [];
      return [
        {
          key: 'all',
          groupId: -1,
          parts: [
            {
              groupId: -1,
              name: '全部（按图鉴号）',
              done: items.filter((item) => item.status === 'done').length,
              total: items.length,
            },
          ],
          groups: items,
        },
      ];
    }
    const byGroup = new Map<number, ShinyTarget[]>();
    for (const target of visibleTargets) {
      const groupId = primaryGroupId(target);
      const list = byGroup.get(groupId) ?? [];
      list.push(target);
      byGroup.set(groupId, list);
    }
    const orderedGroups = [...byGroup.entries()].sort(([a], [b]) => a - b);
    const packedRows = packEggGroupsIntoRows(
      orderedGroups.map(([groupId, items]) => ({ groupId, count: items.length })),
      eggGroupCapacity,
      { preferFewFirst: true },
    );
    const sectionOf = (rowGroupIds: number[]): DexSection => {
      const groups: ShinyTarget[] = [];
      const parts = rowGroupIds.map((groupId) => {
        const all = byGroup.get(groupId) ?? [];
        groups.push(...[...all].sort(byNumber));
        return {
          groupId,
          name: eggGroupNames[groupId] ?? `蛋组${groupId}`,
          done: all.filter((item) => item.status === 'done').length,
          total: all.length,
        };
      });
      return { key: rowGroupIds.join('-'), groupId: rowGroupIds[0] ?? -1, parts, groups };
    };
    const sections: DexSection[] = [];
    let pendingGroupId: number | null = null;
    const flushPending = () => {
      if (pendingGroupId != null) sections.push(sectionOf([pendingGroupId]));
      pendingGroupId = null;
    };
    for (const row of packedRows) {
      if (row.length === 0) continue;
      const ids = [...new Set(row.map((item) => item.groupId))];
      const isLargeChunk =
        ids.length === 1 && (byGroup.get(ids[0])?.length ?? 0) > eggGroupCapacity;
      if (isLargeChunk) {
        if (pendingGroupId !== ids[0]) {
          flushPending();
          pendingGroupId = ids[0];
        }
      } else {
        flushPending();
        sections.push(sectionOf(ids));
      }
    }
    flushPending();
    return sections;
  }, [dexSort, eggGroupCapacity, visibleTargets]);

  const matrixRows = useMemo(() => {
    const ids = Object.keys(eggGroupNames)
      .map(Number)
      .filter((id) => id >= 2 && id <= 15)
      .sort((a, b) => a - b);
    return selectedGroups.size > 0 ? ids.filter((id) => selectedGroups.has(id)) : ids;
  }, [selectedGroups]);

  const matrixColumns: MatrixColumn[] = useMemo(() => {
    if (matrixMode === 'six') {
      return SHINY_NATURE_TYPES.map((item) => ({
        key: item.key,
        label: item.label,
        sub: item.preferred,
        natures: item.natures,
      }));
    }
    if (matrixMode === 'eight') {
      return SHINY_EIGHT_NATURES.map((nature) => ({
        key: nature,
        label: nature,
        natures: [nature],
      }));
    }
    if (matrixMode === 'face') {
      return SHINY_FACES.map((face) => ({
        key: face.key,
        label: face.label,
        sub: face.natures.join('/'),
        natures: face.natures,
      }));
    }
    return customNatures.map((nature) => ({
      key: nature,
      label: nature,
      natures: [nature],
    }));
  }, [customNatures, matrixMode]);

  const matrixCellPets = (groupId: number, column: MatrixColumn): OwnedPet[] =>
    (malesByGroup.get(groupId) ?? []).filter((pet) => column.natures.includes(pet.nature));

  const matrixStats = useMemo(() => {
    let coveredRows = 0;
    let fullRows = 0;
    for (const groupId of matrixRows) {
      let coveredCols = 0;
      for (const column of matrixColumns) {
        if (matrixCellPets(groupId, column).length > 0) coveredCols += 1;
      }
      if (coveredCols > 0) coveredRows += 1;
      if (matrixColumns.length > 0 && coveredCols === matrixColumns.length) fullRows += 1;
    }
    const emptyColumns = matrixColumns.filter(
      (column) =>
        !matrixRows.some((groupId) => matrixCellPets(groupId, column).length > 0),
    );
    return { coveredRows, fullRows, emptyColumns };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matrixColumns, matrixRows, malesByGroup]);

  const toggleCustomNature = (nature: string) => {
    setCustomNatures((previous) => {
      if (previous.includes(nature)) {
        if (previous.length <= 1) {
          setCustomNotice('至少保留 1 种性格');
          return previous;
        }
        setCustomNotice('');
        return previous.filter((item) => item !== nature);
      }
      if (previous.length >= MAX_CUSTOM_NATURES) {
        setCustomNotice(`最多选 ${MAX_CUSTOM_NATURES} 种性格`);
        return previous;
      }
      setCustomNotice('');
      return [...previous, nature];
    });
  };

  const renderShinyCard = (target: ShinyTarget) => {
    const shinyNatures = ownedShinyNaturesByTarget.get(target.key) ?? new Set<string>();
    const eggLabels = target.eggGroups.map((id) => eggGroupNames[id] ?? `${id}组`);
    const cardStatus: 'collected' | 'planned' | 'uncollected' =
      target.status === 'done' ? 'collected' : target.status === 'todo' ? 'planned' : 'uncollected';
    const footerTone =
      target.status === 'todo'
        ? 'bg-sky-50 font-medium text-sky-700'
        : 'bg-emerald-50 font-medium text-emerald-700';
    return (
      <li
        key={target.key}
        className="mother-card-slot min-w-0"
        data-testid="mother-chain-row"
        data-mother-status={cardStatus}
        data-shiny-row="true"
        data-shiny-status={target.status}
      >
        <PetCardLayout
          name={target.name}
          number={target.number}
          eggGroups={eggLabels}
          natures={target.recommended.slice(0, 3)}
          natureCollected={(nature) => shinyNatures.has(nature)}
          avatar={
            <PetAvatar
              gameId={target.formGameId}
              name={target.name}
              shiny={target.shinyCount > 0}
              size={48}
            />
          }
          status={cardStatus}
          size="gap"
          fitName
          eggGroupsTestId="mother-card-egg-groups"
          naturesTestId="mother-card-natures"
          title={target.name}
          testId="shiny-dex-card"
          onClick={() => setSelectedTarget(target)}
          footer={
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setSelectedTarget(target);
              }}
              className={`h-full w-full truncate px-1 text-center text-meta leading-[18px] ${footerTone}`}
            >
              {statusLabel(target.status)}
            </button>
          }
        />
      </li>
    );
  };

  const renderDex = () => {
    const columns = Math.max(1, eggGroupCapacity);
    return (
      <section
        className="space-y-2"
        data-testid="mother-chain-list"
        data-shiny-chain-list="true"
      >
        {visibleTargets.length === 0 ? (
          <div
            className="rounded-2xl bg-white p-4 text-center text-meta text-slate-500 shadow-sm"
            data-testid="shiny-dex-empty"
          >
            没有符合条件的可异色形态。
          </div>
        ) : (
          dexSections.map((section) => {
            const spans = new Map<number, { start: number; count: number }>();
            section.groups.forEach((group, index) => {
              const primary = primaryGroupId(group);
              const entry = spans.get(primary);
              if (entry) entry.count += 1;
              else spans.set(primary, { start: index, count: 1 });
            });
            const blocks = section.parts
              .map((part) => ({ part, info: spans.get(part.groupId) }))
              .filter(
                (
                  item,
                ): item is {
                  part: DexSectionPart;
                  info: { start: number; count: number };
                } => item.info !== undefined,
              );
            const fallback = blocks.length === 0 && section.parts[0];
            return (
              <section
                key={section.key}
                className="overflow-hidden rounded-2xl bg-white shadow-sm"
                data-testid={`mother-chain-group-${section.groupId === -1 ? 'all' : section.groupId}`}
                data-shiny-group={section.groupId}
              >
                <div
                  className="grid gap-1 bg-slate-50 px-2 py-1 text-meta font-medium text-slate-500"
                  style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
                  data-testid="mother-chain-group-title"
                >
                  {fallback ? (
                    <p
                      className="flex min-w-0 flex-nowrap items-center justify-between gap-1 overflow-hidden"
                      style={{ gridColumn: `1 / span ${columns}` }}
                      data-testid="mother-group-title-all"
                    >
                      <span
                        className="min-w-0 flex-1 overflow-hidden whitespace-nowrap"
                        title={fallback.name}
                      >
                        {fallback.name}
                      </span>
                      <span className="shrink-0 whitespace-nowrap text-ink-muted tabular-nums">
                        {fallback.done}/{fallback.total}
                      </span>
                    </p>
                  ) : (
                    blocks.map(({ part, info }) => (
                      <p
                        key={part.groupId}
                        className="flex min-w-0 flex-nowrap items-center justify-between gap-1 overflow-hidden"
                        style={{
                          gridColumn: `${Math.min(info.start + 1, columns)} / span ${Math.max(
                            1,
                            Math.min(info.count, columns - info.start),
                          )}`,
                        }}
                        data-testid={`mother-group-title-${part.groupId}`}
                      >
                        <span
                          className="min-w-0 flex-1 overflow-hidden whitespace-nowrap"
                          title={part.name}
                        >
                          {part.name}
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-ink-muted tabular-nums">
                          {part.done}/{part.total}
                        </span>
                      </p>
                    ))
                  )}
                </div>
                <ul
                  className="grid gap-1"
                  data-testid={`mother-chain-group-list-${section.groupId === -1 ? 'all' : section.groupId}`}
                  data-shiny-group-list="true"
                  data-chain-capacity={eggGroupCapacity}
                  style={{ gridTemplateColumns: `repeat(${eggGroupCapacity}, minmax(0, 1fr))` }}
                >
                  {section.groups.map(renderShinyCard)}
                </ul>
              </section>
            );
          })
        )}
      </section>
    );
  };

  const renderMatrix = () => (
    <section
      className="overflow-hidden rounded-2xl bg-white p-2 shadow-sm"
      data-testid="shiny-matrix"
    >
      <div className="flex items-center justify-between gap-2 px-0.5">
        <h3 className="text-sm font-bold text-slate-900">异色种公收集</h3>
        <span className="shrink-0 text-meta text-slate-500" data-testid="shiny-matrix-males">
          本号异色种公 {totalShinyMales} 只
        </span>
      </div>
      <p className="mt-1 px-0.5 text-meta text-slate-500" data-testid="shiny-matrix-summary">
        覆盖 {matrixStats.coveredRows}/{matrixRows.length} 个蛋组 · 每列都有种公的蛋组 {matrixStats.fullRows} 个
        {matrixStats.emptyColumns.length > 0
          ? ` · 暂缺列：${matrixStats.emptyColumns.map((item) => item.label).join('、')}`
          : ' · 当前所选性格类均有覆盖'}
      </p>
      {priorityStuds.length > 0 ? (
        <div
          className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-2"
          data-testid="shiny-priority-studs"
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-meta font-bold text-emerald-800">优先推荐异色种公</h4>
            <span className="shrink-0 text-[10px] text-emerald-700">
              {priorityStuds.length} 只双蛋组 · 覆盖 {priorityGroupCount} 蛋组
            </span>
          </div>
          <ol className="mt-1.5 grid grid-cols-2 gap-1 sm:grid-cols-3">
            {priorityStuds.map((item, index) => (
              <li
                key={item.gameId}
                data-testid={`shiny-priority-stud-${item.gameId}`}
                className="flex items-center gap-1.5 rounded-lg bg-white/80 px-1.5 py-1"
              >
                <span className="w-4 shrink-0 text-center text-[10px] font-semibold text-emerald-600 tabular-nums">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-meta font-semibold text-slate-800">
                    {item.displayName}
                    <span
                      className={`ml-1 rounded px-1 py-px text-[9px] font-normal ${
                        index === priorityStuds.length - 1
                          ? 'bg-slate-100 text-slate-500'
                          : 'bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      {index === priorityStuds.length - 1 ? '备选补齐' : '优先推荐'}
                    </span>
                  </p>
                  <p className="truncate text-[10px] text-slate-500">
                    {item.groupLabels.join(' + ')}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <div className="mt-2">
        <SegmentedControl
          label="异色种公矩阵筛选"
          value={matrixMode}
          options={MATRIX_MODES}
          onValueChange={(value) => {
            setMatrixMode(value as MatrixMode);
            setCustomNotice('');
          }}
          optionTestId={(value) => `shiny-matrix-mode-${value}`}
          sliderTestId="shiny-matrix-mode-slider"
          className="w-full"
          tone="studio"
        />
      </div>
      {matrixMode === 'custom' ? (
        <div className="mt-2 rounded-xl bg-slate-50 p-1.5" data-testid="shiny-custom-picker">
          <div className="flex items-center justify-between gap-1 px-0.5 text-meta text-slate-500">
            <span>自选性格（已选 {customNatures.length}/{MAX_CUSTOM_NATURES}）</span>
            <span>最多 {MAX_CUSTOM_NATURES} 种 · 至少 1 种</span>
          </div>
          <div className="mt-1 flex flex-wrap gap-1">
            {ALL_SHINY_NATURES.map((nature) => {
              const selected = customNatures.includes(nature);
              return (
                <button
                  key={nature}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleCustomNature(nature)}
                  data-testid={`shiny-custom-${nature}`}
                  className={`min-h-[26px] rounded-lg border px-1.5 text-meta ${
                    selected
                      ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700'
                      : 'border-slate-200 bg-white text-slate-500'
                  }`}
                >
                  {nature}
                </button>
              );
            })}
          </div>
          {customNotice ? (
            <p className="mt-1 px-0.5 text-meta text-amber-700" role="status" data-testid="shiny-custom-notice">
              {customNotice}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="mt-2 overflow-x-auto">
        <table
          className="w-full border-collapse text-meta"
          style={{ minWidth: `${Math.max(250, 86 + matrixColumns.length * 52)}px` }}
          data-testid="shiny-matrix-table"
        >
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-slate-50 px-1 py-1 text-left font-medium text-slate-500">
                蛋组
              </th>
              {matrixColumns.map((column) => (
                <th
                  key={column.key}
                  className="bg-slate-50 px-0.5 py-1 text-center font-medium text-slate-500"
                >
                  <span className="block whitespace-nowrap">{column.label}</span>
                  {column.sub ? (
                    <span className="block whitespace-nowrap text-[10px] font-normal leading-3 text-slate-400">
                      {column.sub}
                    </span>
                  ) : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {matrixRows.map((groupId) => (
              <tr key={groupId}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 whitespace-nowrap bg-white px-1 py-1 text-left font-medium text-slate-600"
                >
                  {eggGroupNames[groupId] ?? `${groupId}组`}
                </th>
                {matrixColumns.map((column) => {
                  const pets = matrixCellPets(groupId, column);
                  const covered = pets.length > 0;
                  return (
                    <td key={column.key} className="p-0.5 text-center">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedCell({
                            groupId,
                            groupLabel: eggGroupNames[groupId] ?? `${groupId}组`,
                            columnLabel: column.label,
                            columnSub: column.sub,
                            pets,
                          })
                        }
                        data-testid={`shiny-matrix-cell-${groupId}-${column.key}`}
                        aria-label={`${eggGroupNames[groupId] ?? `${groupId}组`} ${column.label}：${
                          covered ? `${pets.length} 只异色种公` : '暂无'
                        }`}
                        className={`flex h-7 min-w-[30px] w-full items-center justify-center rounded-lg border text-meta ${
                          covered
                            ? 'border-emerald-200 bg-emerald-50 font-medium text-emerald-800'
                            : 'border-dashed border-slate-200 bg-white text-slate-300'
                        }`}
                      >
                        {covered ? (
                          pets.length === 1 ? (
                            <PetAvatar
                              gameId={pets[0].gameId}
                              name={pets[0].name}
                              shiny
                              size={20}
                            />
                          ) : (
                            `${pets.length}只`
                          )
                        ) : (
                          '—'
                        )}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 px-0.5 text-meta text-slate-400">
        点格子看本号对应的异色种公；缺格就是还没有覆盖该蛋组 × 性格类的异色公本。
      </p>
    </section>
  );

  return (
    <div className="collection-layout" data-tour="collection-shiny">
      <div
        ref={railPanelRef}
        className="sp-panel collection-rail space-y-2"
        data-side="right"
        data-open={(railSlide ? railSlide.open : !filterCollapsed) ? 'true' : 'false'}
        data-testid="shiny-filter-rail"
      >
        {view === 'dex' ? (
          <div className="flex items-center gap-1.5">
            <SearchField
              label="搜索异色"
              value={query}
              onValueChange={setQuery}
              placeholder="搜索异色精灵名称或图鉴号"
              testId="shiny-search"
              className="min-w-0 flex-1"
            />
            <EggGroupTile
              label="蛋组筛选"
              values={eggGroupFilter}
              options={EGG_GROUP_OPTIONS}
              onValuesChange={setEggGroupFilter}
              allLabel="全部蛋组"
              testId="shiny-egg-group-filter"
              className="shrink-0"
            />
          </div>
        ) : null}
        {lockView ? null : (
          <SegmentedControl
            label="异色收集视图"
            value={view}
            options={VIEW_OPTIONS}
            onValueChange={(value) => setView(value as CollectionView)}
            optionTestId={(value) => `shiny-view-${value}`}
            sliderTestId="shiny-view-slider"
            className="w-full"
          />
        )}
        {accountOptions.length > 1 ? (
          <label className="flex items-center gap-1.5 px-1 text-meta text-ink-muted">
            <span className="shrink-0">本号</span>
            <select
              aria-label="异色收集账号"
              data-testid="shiny-collection-account"
              value={activeAccount}
              onChange={(event) => setAccountChoice(event.target.value)}
              className="min-h-[30px] min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-1.5 text-meta text-slate-600"
            >
              {accountOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {view === 'dex' ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-1 px-1">
              <span className="text-meta text-ink-muted" data-testid="shiny-dex-summary">
                共 {matchedTargets.length} 个可异色形态 · 已达成 {matchedDone}
              </span>
            </div>
            <SegmentedControl
              label="异色达成状态"
              value={statusFilter}
              options={STATUS_OPTIONS}
              onValueChange={(value) => setStatusFilter(value as StatusFilter)}
              optionTestId={(value) => `shiny-status-${value}`}
              sliderTestId="shiny-status-slider"
              className="w-full"
            />
            <div className="flex items-center gap-1.5 px-1 text-meta text-ink-muted">
              <span className="shrink-0">排序</span>
              <SegmentedControl
                label="异色形态排序"
                value={dexSort}
                options={DEX_SORT_OPTIONS}
                onValueChange={(value) => setDexSort(value as DexSort)}
                optionTestId={(value) => `shiny-dex-sort-${value}`}
                sliderTestId="shiny-dex-sort-slider"
                className="min-w-0 flex-1"
              />
            </div>
          </>
        ) : (
          <p className="px-1 text-meta text-slate-400">本号异色公本按蛋组 × 性格类摆放</p>
        )}
      </div>
      <div className="collection-main space-y-2">
        {view === 'dex' ? renderDex() : renderMatrix()}
      </div>

      {selectedTarget ? (
        <Sheet title={`${selectedTarget.name} · 异色目标`} onClose={() => setSelectedTarget(null)}>
          <div className="flex items-start gap-2">
            <PetAvatar
              gameId={selectedTarget.formGameId}
              name={selectedTarget.name}
              shiny={selectedTarget.shinyCount > 0}
              size={52}
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-slate-900">
                {selectedTarget.name}
                <span className="ml-1.5 text-meta font-normal text-slate-400">
                  No.{selectedTarget.number}
                </span>
              </p>
              <p className="mt-0.5 text-meta text-slate-500">
                {selectedTarget.eggGroups
                  .map((id) => eggGroupNames[id] ?? `${id}组`)
                  .join(' / ')}
              </p>
              <span
                className={`mt-1 inline-flex rounded px-1.5 py-0.5 text-meta font-medium ${
                  selectedTarget.status === 'done'
                    ? 'bg-emerald-100 text-emerald-700'
                    : selectedTarget.status === 'todo'
                      ? 'bg-sky-100 text-sky-700'
                      : 'bg-slate-100 text-slate-600'
                }`}
              >
                {statusLabel(selectedTarget.status)}
              </span>
            </div>
          </div>
          <div className="mt-2 rounded-xl bg-slate-50 p-2 text-meta leading-5 text-slate-600">
            <p>
              主性格：
              <b className="text-slate-900">{selectedTarget.mainNature || '—'}</b>
              {selectedTarget.mainType
                ? `（${shinyNatureTypeOf(selectedTarget.mainNature)?.label ?? ''}类）`
                : ''}
            </p>
            <p>推荐性格：{selectedTarget.recommended.join('、') || '—'}</p>
            <p>
              本号异色：
              <b className="text-slate-900">{selectedTarget.shinyCount} 只</b>
              （公 {selectedTarget.shinyMale} / 母 {selectedTarget.shinyFemale}）
            </p>
            <p className="mt-1 text-slate-500">
              {selectedTarget.status === 'done'
                ? `已达成：本号有这只的异色，且性格在主性格增益类内。`
                : selectedTarget.status === 'todo'
                  ? `已有异色，但性格不在${shinyNatureTypeOf(selectedTarget.mainNature)?.label ?? '主性格'}类内；先凑主性格。`
                  : '本号还没有这只的异色：先凑双异色 / 单异色亲本，别把异色蛋当成达成。'}
            </p>
          </div>
        </Sheet>
      ) : null}

      {selectedCell ? (
        <Sheet
          title={`${selectedCell.groupLabel} × ${selectedCell.columnLabel}`}
          onClose={() => setSelectedCell(null)}
        >
          <p className="text-meta text-slate-500">
            {selectedCell.columnSub ? `${selectedCell.columnSub} · ` : ''}
            本号异色种公 {selectedCell.pets.length} 只
          </p>
          <div className="mt-2 space-y-1">
            {selectedCell.pets.length === 0 ? (
              <>
                <p className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-meta text-slate-500">
                  这一格还没有本号异色种公。
                </p>
                {(() => {
                  const covers = priorityStuds.filter((item) =>
                    item.groups.includes(selectedCell.groupId),
                  );
                  return covers.length > 0 ? (
                    <div
                      className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-2.5 py-2"
                      data-testid="shiny-cell-priority"
                    >
                      <p className="text-meta font-semibold text-emerald-800">
                        优先推荐异色种公（{selectedCell.groupLabel}）
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {covers.map((item) => (
                          <span
                            key={item.gameId}
                            className="inline-flex items-center gap-1 rounded-lg bg-white px-1.5 py-0.5 text-meta text-slate-700"
                          >
                            <PetAvatar gameId={item.gameId} name={item.displayName} shiny size={20} />
                            {item.displayName}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null;
                })()}
              </>
            ) : (
              selectedCell.pets.map((pet, index) => (
                <div
                  key={pet.captureId ?? `${pet.account}:${pet.gameId}:${index}`}
                  className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-2 py-1.5"
                >
                  <PetAvatar gameId={pet.gameId} name={pet.name} shiny size={32} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-slate-800">
                      {pet.name} <span className="font-normal text-sky-700">· 公 · 异色</span>
                    </p>
                    <p className="truncate text-meta text-slate-500">
                      {pet.nature} · {pet.voiceDb}dB
                      {pet.weightPercent != null ? ` · 重${pet.weightPercent.toFixed(1)}%` : ''}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}

export default ShinyCollectionView;
