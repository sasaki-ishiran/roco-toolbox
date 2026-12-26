import { useEffect, useState } from 'react';
import { DEFAULT_HEIGHT_RANGE } from '../domain/petFilters';
import type { HeightRange, SizeUnit } from '../domain/petFilters';

/**
 * 「精灵背包」页的筛选状态（进程内共享，纯内存）。
 *
 * 2026-10-04 用户拍板：筛选面板收起后设置要保留（不清后台），切页签 / 切视角
 * 都不丢。原来这些是 MyPets 组件内的 useState，页面组件一卸载就重置，
 * 所以提升成模块级 store（与 coverageFilterStore 同一套路）。
 */
type Listener = () => void;

export type EggGroupMatchMode = 'multi' | 'dual';

/**
 * 筛选值持久化（2026-10-05 筛选持久化专项，用户拍板）：
 * 重启后保留筛选标签、身高范围和蛋组匹配方式；面板展开态不持久。
 * Set 序列化成数组存储。
 *
 * 2026-10-29：种公视角收进种公阵列后，本 store 只保留「全部」页标签。
 */
const STORAGE_KEY = 'roco.myPetsFilter.v2';
/** 旧版键：v2 为空 / 解析失败时回退读取并迁移，避免老用户筛选全回默认。 */
const LEGACY_STORAGE_KEY = 'roco.myPetsFilter';
interface PersistedFilter {
  selected?: string[];
  heightRange?: unknown;
  /** 卡片显示方式（不参与筛选）：身高 / 体重共用百分比或数值 */
  sizeUnit?: unknown;
  /** 旧版身高 / 体重各自的显示开关，只用于迁移读取（2026-11-18 合并成一个） */
  heightUnit?: unknown;
  weightUnit?: unknown;
  eggGroupMatchMode?: unknown;
  /** 卡片网格列数（3 / 4，纯显示口径，不参与筛选） */
  columns?: unknown;
  /** 竖屏卡详情行显示体重还是身高（2026-11-30 用户口径，默认身高） */
  detailMetric?: unknown;
  /** 竖屏卡是否显示蛋组标签（2026-11-30 用户口径，默认隐藏） */
  showEggGroups?: unknown;
  /** 2026-12-09：卡片标签二选一——图鉴编号 / 蛋组 */
  cardLabel?: unknown;
  /** 2026-12-14：横屏卡左列显示哪一项成长数据——身高 / 体重（默认身高） */
  cardLabelMetric?: unknown;
}

const readPersisted = (): PersistedFilter => {
  const parse = (raw: string | null): PersistedFilter => {
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as PersistedFilter;
      return typeof parsed === 'object' && parsed !== null ? parsed : {};
    } catch {
      return {};
    }
  };
  const hasValue = (value: PersistedFilter): boolean =>
    Object.values(value).some((item) => Array.isArray(item) ? item.length > 0 : item != null);
  const current = parse(window.localStorage.getItem(STORAGE_KEY));
  if (hasValue(current)) return current;
  const legacy = parse(window.localStorage.getItem(LEGACY_STORAGE_KEY));
  if (!hasValue(legacy)) return {};
  // 读到旧值后写回 v2；旧键保留但不再作为权威。
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(legacy));
  } catch {
    // 隐私模式写不了：本次仍按读到的旧值生效。
  }
  return legacy;
};

const persisted = readPersisted();

/**
 * 只保留当前仍可选的标签。旧版本的账号标签会在读取时丢弃，避免留下不可见筛选。
 */
const LIVE_TAG_PREFIXES = ['gender', 'body', 'voice', 'nature', 'eggGroup', 'shiny'];

const isLiveTag = (tagId: string): boolean =>
  LIVE_TAG_PREFIXES.includes(tagId.split(':')[0] ?? '') &&
  tagId !== 'body:满身高' &&
  tagId !== 'body:零身高' &&
  tagId !== 'body:极限' &&
  tagId !== 'voice:极限' &&
  tagId !== 'voice:满声';

const readHeightRange = (value: unknown): HeightRange | null => {
  if (typeof value !== 'object' || value === null || !('min' in value) || !('max' in value)) {
    return null;
  }
  const { min, max } = value;
  if (
    typeof min !== 'number' ||
    typeof max !== 'number' ||
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min < 0 ||
    max > 100 ||
    min > max
  ) {
    return null;
  }
  return { min, max };
}

/**
 * localStorage 里的字段可能是任意脏值（用户手改 / 旧版本数据）。这里逐项校验，
 * 非数组或非字符串一律丢掉——模块顶层直接用 `new Set(...)`，脏值会抛错导致**整个应用白屏**。
 */
const toStringSet = <T extends string>(value: unknown): Set<T> =>
  new Set(Array.isArray(value) ? value.filter((item): item is T => typeof item === 'string') : []);

const legacySelected = toStringSet<string>(persisted.selected);
/**
 * 并集口径（2026-11-20）：点已收集母本卡会同时写「奖牌标签 + 满/零身高标签」，
 * 两者同属 body 类、筛选时取并集（有奖牌 或 身高到顶/到底）。这里把它们当成 live 标签
 * 保留，不再迁移成身高范围，否则重启后并集退化成「奖牌 ∧ 身高100%」，无奖牌但身高到顶
 * 的母本又会被漏掉。单独出现的满/零身高标签（旧数据）仍按下面的 heightRange 迁移。
 */
const hasUnionFullHeight = legacySelected.has('body:满身高') && legacySelected.has('body:大块头');
const hasUnionZeroHeight = legacySelected.has('body:零身高') && legacySelected.has('body:小不点');
const normalizedSelected = new Set<string>();
for (const tagId of legacySelected) {
  if (tagId === 'body:极限') {
    normalizedSelected.add('body:满体重');
    normalizedSelected.add('body:零体重');
  } else if (tagId === 'voice:极限' || tagId === 'voice:满声') {
    normalizedSelected.add('voice:+100');
    normalizedSelected.add('voice:-100');
  } else if (
    (tagId === 'body:满身高' && hasUnionFullHeight) ||
    (tagId === 'body:零身高' && hasUnionZeroHeight)
  ) {
    normalizedSelected.add(tagId);
  } else if (isLiveTag(tagId)) {
    normalizedSelected.add(tagId);
  }
}

/** 全部视角：已选的标签 + 面板是否展开（展开态不持久化；2026-10-05 拍板默认打开） */
let selected: ReadonlySet<string> = normalizedSelected;
const hasLegacyZeroHeight = legacySelected.has('body:零身高') && !hasUnionZeroHeight;
const hasLegacyFullHeight = legacySelected.has('body:满身高') && !hasUnionFullHeight;
let eggGroupMatchMode: EggGroupMatchMode =
  persisted.eggGroupMatchMode === 'dual' ? 'dual' : 'multi';
let heightRange =
  readHeightRange(persisted.heightRange) ??
  (hasLegacyZeroHeight && !hasLegacyFullHeight
    ? { min: 0, max: 0 }
    : hasLegacyFullHeight && !hasLegacyZeroHeight
      ? { min: 100, max: 100 }
      : { ...DEFAULT_HEIGHT_RANGE });

/**
 * 卡片身高 / 体重的显示单位（2026-11-18 用户口径：只是显示开关，**不参与筛选**）。
 * 2026-11-18 晚：身高和体重不再分开设置，共用一个「百分比 / 数值」开关。
 */
let sizeUnit: SizeUnit =
  persisted.sizeUnit === 'value' || persisted.sizeUnit === 'percent'
    ? persisted.sizeUnit
    : 'percent';

/** 卡片网格列数（2026-11-18 用户口径：三列时卡片整体放大、一行铺满；默认四列）。 */
export type CardColumns = 3 | 4 | 5 | 6;
let columns: CardColumns = ([3, 4, 5, 6] as const).includes(persisted.columns as CardColumns)
  ? (persisted.columns as CardColumns)
  : 4;
/**
 * 用户是否显式选过列数（R3-P1-01）：**内存标志**，不能再看模块加载时那份 `persisted`。
 * 旧实现只看启动快照，于是「选四列」既不落盘、也不被记成「选过」，
 * 宽横屏的自动补五列副作用会在下一轮渲染立刻把它改回去。
 */
let columnsChosen = ([3, 4, 5, 6] as const).includes(persisted.columns as CardColumns);

/**
 * 竖屏卡详情行显示哪一个成长数据（2026-11-30 用户口径）：原型只显示一个，默认体重。
 * 横屏卡的「高 · 重」两段式版式不受这个开关影响（原型口径：只改竖屏四列）。
 */
export type CardDetailMetric = 'weight' | 'height';
let detailMetric: CardDetailMetric = persisted.detailMetric === 'weight' ? 'weight' : 'height';

/** 竖屏卡是否显示蛋组标签（原型默认隐藏，由顶部「蛋组」按钮切换）。 */
let showEggGroups = persisted.showEggGroups === true;
/** 2026-12-09：“编号 / 蛋组”滑块的选中值（默认蛋组，沿用旧行为） */
let cardLabel: 'number' | 'eggGroup' =
  persisted.cardLabel === 'eggGroup' ? 'eggGroup' : 'number';
/**
 * 2026-12-14：横屏卡左列的「身高 / 体重」二选一（默认身高）。
 * 与竖屏卡的 `cardLabel`（编号 / 蛋组）是两件事：旧数据里 cardLabel='eggGroup'
 * 只影响竖屏卡，横屏一律按本字段显示，所以老用户升级后首屏就是身高、不画蛋组。
 */
export type CardLabelMetric = 'height' | 'weight';
let cardLabelMetric: CardLabelMetric =
  persisted.cardLabelMetric === 'weight' ? 'weight' : 'height';

const listeners = new Set<Listener>();

const persist = (): void => {
  try {
    const value: PersistedFilter = { selected: [...selected] };
    if (heightRange.min !== 0 || heightRange.max !== 100) value.heightRange = heightRange;
    if (sizeUnit !== 'percent') value.sizeUnit = sizeUnit;
    if (eggGroupMatchMode === 'dual') value.eggGroupMatchMode = eggGroupMatchMode;
    // 显式选过就落盘，**四列也算**（R3-P1-01）；没选过时保持缺省（默认四列由读取侧兜底）
    if (columnsChosen) value.columns = columns;
    // 竖屏卡显示口径：体重/身高、蛋组显隐（2026-11-30 用户口径）
    if (detailMetric !== 'height') value.detailMetric = detailMetric;
    if (showEggGroups) value.showEggGroups = true;
    if (cardLabel === 'eggGroup') value.cardLabel = 'eggGroup';
    if (cardLabelMetric !== 'height') value.cardLabelMetric = cardLabelMetric;
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(value),
    );
  } catch {
    // 隐私模式写不了：本次只在内存生效
  }
};

const commit = (): void => {
  persist();
  for (const listener of listeners) listener();
};

export function getMyPetsSelected(): ReadonlySet<string> {
  return selected;
}

export function getMyPetsHeightRange(): HeightRange {
  return { ...heightRange };
}

export function getMyPetsCardLabel(): 'number' | 'eggGroup' {
  return cardLabel;
}

export function setMyPetsCardLabel(next: 'number' | 'eggGroup'): void {
  cardLabel = next;
  commit();
}

/** 横屏卡左列显示身高还是体重（2026-12-14 用户口径，默认身高）。 */
export function getMyPetsCardLabelMetric(): CardLabelMetric {
  return cardLabelMetric;
}

export function setMyPetsCardLabelMetric(next: CardLabelMetric): void {
  if (cardLabelMetric === next) return;
  cardLabelMetric = next;
  commit();
}

export function getMyPetsEggGroupMatchMode(): EggGroupMatchMode {
  return eggGroupMatchMode;
}

export function setMyPetsEggGroupMatchMode(next: EggGroupMatchMode): void {
  eggGroupMatchMode = next;
  commit();
}

export function setMyPetsSelected(next: ReadonlySet<string>): void {
  selected = next;
  commit();
}

export function setMyPetsHeightRange(next: HeightRange): void {
  const min = Math.max(0, Math.min(100, Number.isFinite(next.min) ? next.min : 0));
  const max = Math.max(0, Math.min(100, Number.isFinite(next.max) ? next.max : 100));
  heightRange = min <= max ? { min, max } : { min: max, max: min };
  commit();
}

export function getMyPetsSizeUnit(): SizeUnit {
  return sizeUnit;
}

/** 卡片列数（3–6）：只改网格排布，不参与筛选；5 / 6 只在宽横屏出现。 */
/** 用户是否手动选过列数：没选过时宽屏默认五列，选过就完全按用户来（2026-11-21 用户口径）。 */
export function hasChosenColumns(): boolean {
  return columnsChosen;
}

export function getMyPetsColumns(): CardColumns {
  return columns;
}

export function setMyPetsColumns(next: CardColumns): void {
  const changed = columns !== next;
  // 显式选择一律记成「选过」，**包括本来就等于默认四列**（R3-P1-01）：
  // 否则宽横屏的「没选过就补五列」副作用会在下一次渲染把它改回去。
  columnsChosen = true;
  columns = next;
  if (changed) commit();
  else persist();
}

/** 卡片显示开关：身高和体重一起切换百分比 / 数值，不参与筛选。 */
export function setMyPetsSizeUnit(next: SizeUnit): void {
  if (sizeUnit === next) return;
  sizeUnit = next;
  commit();
}

/** 竖屏卡详情行：体重（默认）/ 身高，只影响竖屏四列卡。 */
export function getMyPetsCardDetail(): CardDetailMetric {
  return detailMetric;
}

export function setMyPetsCardDetail(next: CardDetailMetric): void {
  if (detailMetric === next) return;
  detailMetric = next;
  commit();
}

/** 竖屏卡是否显示蛋组标签（默认隐藏）。 */
export function getMyPetsShowEggGroups(): boolean {
  return showEggGroups;
}

export function setMyPetsShowEggGroups(next: boolean): void {
  if (showEggGroups === next) return;
  showEggGroups = next;
  commit();
}

export function clearMyPetsFilters(): void {
  selected = new Set();
  heightRange = { ...DEFAULT_HEIGHT_RANGE };
  eggGroupMatchMode = 'multi';
  commit();
}

/** 精灵背包页的「重置」：清除筛选标签和身高范围。 */
export function clearInventoryFilters(): void {
  clearMyPetsFilters();
}

export function useMyPetsFilters(): {
  selected: ReadonlySet<string>;
  heightRange: HeightRange;
  sizeUnit: SizeUnit;
  eggGroupMatchMode: EggGroupMatchMode;
  columns: CardColumns;
  detailMetric: CardDetailMetric;
  showEggGroups: boolean;
  cardLabel: 'number' | 'eggGroup';
  cardLabelMetric: CardLabelMetric;
} {
  const [value, setValue] = useState({
    selected,
    // heightRange 直接引用模块里的对象：只有 setMyPetsHeightRange 真正改值时才换新引用。
    // 每次通知都复制新对象的话，依赖它的 useMemo（精灵背包的 visiblePets）在无关重渲染
    // 时也会换新数组，PetList 会把已渲染数量重置回 20 并取消续载（2026-12-02 修复）。
    heightRange,
    sizeUnit,
    eggGroupMatchMode,
    columns,
    detailMetric,
    showEggGroups,
    cardLabel,
    cardLabelMetric,
  });

  useEffect(() => {
    const listener = () =>
      setValue({
        selected,
        heightRange,
        sizeUnit,
        eggGroupMatchMode,
        columns,
        detailMetric,
        showEggGroups,
        cardLabel,
        cardLabelMetric,
      });
    listeners.add(listener);
    listener();
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return value;
}

/** 供单元测试复位。 */
export function resetMyPetsFiltersForTest(): void {
  selected = new Set();
  heightRange = { ...DEFAULT_HEIGHT_RANGE };
  sizeUnit = 'percent';
  eggGroupMatchMode = 'multi';
  columns = 4;
  columnsChosen = false;
  detailMetric = 'height';
  showEggGroups = false;
  cardLabelMetric = 'height';
  cardLabel = 'number';
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 忽略
  }
  commit();
}

