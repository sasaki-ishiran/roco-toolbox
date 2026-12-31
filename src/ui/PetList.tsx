import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import type { OwnedPet, SpeciesEntry } from '../domain/types';
import { heightMetersOf, weightKgOf } from '../domain/petFilters';
import { petBodyMedalIcon, petVoiceMedalIcon, rarityIcon, voiceMedalName } from '../domain/petIcons';
import { speciesDisplayName } from '../domain/speciesName';
import { formatPercent } from './formatPercent';
import { getMyPetsCardDetail, getMyPetsShowEggGroups, getMyPetsCardLabel, getMyPetsSizeUnit } from './myPetsFilterStore';
import { PetCard } from './PetCard';
import { PetCardPortrait } from './PetCardPortrait';
import { useLandscape } from './useWideLandscape';
import { useLayoutFlip } from './primitives/useLayoutFlip';
import { boxNumberFromPet, formatBoxPosition } from './boxPosition';

export interface PetListProps {
  pets: OwnedPet[];
  speciesByGameId: Map<number, SpeciesEntry>;
  eggGroupNames: Record<number, string>;
  showCount?: boolean;
  /**
   * 卡片网格列数（2026-11-18 用户口径：三列时卡片内容整体放大、一行铺满；宽横屏可到 5/6）。
   * 收集页收起筛选后由 columnsForCollapsedRail 算出更多列，卡片宽度保持不变（2026-11-23）。
   */
  columns?: number;
}

/**
 * 三列模式的缩放倍数：
 * 四列时卡片宽度 ≈ (W - 3*gap)/4，三列时 ≈ (W - 2*gap)/3，两者之比约 1.35，
 * 用 CSS zoom 让字号、头像、奖牌、圆角一起等比放大（不用改卡片里的每一处尺寸）。
 */
const THREE_COLUMN_ZOOM = 1.35;

/** 虚拟滚动：可见行上下各多渲染 4 行 overscan（5 列横屏约 60 张，4 列竖屏约 60 张） */
export const VIRTUAL_OVERSCAN_ROWS = 4;
/** 可见范围距离窗口边缘不足 1 行时才平移窗口，避免每滚一像素就 setState */
export const VIRTUAL_EDGE_BUFFER_ROWS = 1;

export interface VirtualRowMetrics {
  height: number;
  gap: number;
  stride: number;
}

/**
 * jsdom / 首帧无布局时的行高回退：
 * 竖屏卡高 121 + gap-1(4) = 125；横屏标准卡高 104 + gap-1.5(6) = 110。
 * 真实浏览器挂载后会实测第一个 li 的 rect 高度 + computed rowGap 更新 stride。
 */
export function fallbackRowMetrics(portraitMode: boolean): VirtualRowMetrics {
  return portraitMode ? { height: 121, gap: 4, stride: 125 } : { height: 104, gap: 6, stride: 110 };
}

export function fallbackRowStride(portraitMode: boolean): number {
  return fallbackRowMetrics(portraitMode).stride;
}

export interface VirtualWindow {
  /** 窗口起始行（含） */
  startRow: number;
  /** 窗口结束行（不含） */
  endRow: number;
}

export interface VisibleRows {
  start: number;
  end: number;
}

/** 当前滚动位置下可见的行范围（行坐标以列表内容顶部为 0） */
export function visibleRowRange(
  scrollOffset: number,
  viewportHeight: number,
  stride: number,
  totalRows: number,
): VisibleRows {
  if (totalRows <= 0 || stride <= 0) return { start: 0, end: 0 };
  const height = Math.max(0, viewportHeight);
  const first = Math.min(totalRows - 1, Math.max(0, Math.floor(scrollOffset / stride)));
  const last = Math.max(
    first + 1,
    Math.min(totalRows, Math.ceil((scrollOffset + height) / stride)),
  );
  return { start: first, end: last };
}

/** 把窗口 clamp 到 [0, totalRows] 的合法范围；空列表返回 0..0 */
export function clampWindowRange(window: VirtualWindow, totalRows: number): VirtualWindow {
  if (totalRows <= 0) return { startRow: 0, endRow: 0 };
  const startRow = Math.max(0, Math.min(window.startRow, totalRows - 1));
  const endRow = Math.max(startRow + 1, Math.min(window.endRow, totalRows));
  return { startRow, endRow };
}

export interface ComputeNextWindowOptions {
  overscan?: number;
  edgeBuffer?: number;
  /** true：布局变化 / resize 后按当前可见范围重新居中；false：滚动时仅在接近窗口边缘才平移 */
  force?: boolean;
}

/**
 * 滚动 / 布局变化后的窗口：
 * - 非 force 且可见范围在窗口内、离上下边缘都 ≥ edgeBuffer 行：返回原窗口（不 setState）；
 * - 否则按可见行上下各扩 overscan 行重新开窗。
 */
export function computeNextWindow(
  current: VirtualWindow,
  visible: VisibleRows,
  totalRows: number,
  options: ComputeNextWindowOptions = {},
): VirtualWindow {
  if (totalRows <= 0) return { startRow: 0, endRow: 0 };
  const overscan = options.overscan ?? VIRTUAL_OVERSCAN_ROWS;
  const edgeBuffer = options.edgeBuffer ?? VIRTUAL_EDGE_BUFFER_ROWS;
  const force = options.force ?? false;
  const clamped = clampWindowRange(current, totalRows);
  const visibleStart = Math.max(0, Math.min(totalRows - 1, visible.start));
  const visibleEnd = Math.max(visibleStart + 1, Math.min(totalRows, visible.end));
  if (!force) {
    const contained =
      visibleStart >= clamped.startRow + edgeBuffer &&
      visibleEnd <= clamped.endRow - edgeBuffer;
    if (contained) {
      return current.startRow === clamped.startRow && current.endRow === clamped.endRow
        ? current
        : clamped;
    }
  }
  const startRow = Math.max(0, visibleStart - overscan);
  const endRow = Math.min(totalRows, Math.max(visibleEnd + overscan, startRow + 1));
  return { startRow, endRow };
}

/**
 * 卡片项的稳定身份（React key + FLIP layoutKey 共用）。
 * 有 captureId 用抓包实例号；老备份没有 captureId 时按对象引用给一个稳定编号，
 * 这样筛选 / 搜索 / 切账号后活下来的卡仍是同一个节点，FLIP 才能把它们从旧位置滑到新位置。
 */
const legacyPetIds = new WeakMap<OwnedPet, number>();
let nextLegacyPetId = 1;
function petItemKey(pet: OwnedPet): string {
  if (pet.captureId) return `cap:${pet.account}:${pet.captureId}`;
  let id = legacyPetIds.get(pet);
  if (id === undefined) {
    id = nextLegacyPetId;
    nextLegacyPetId += 1;
    legacyPetIds.set(pet, id);
  }
  return `legacy:${id}`;
}

/** 横屏收集页真正的滚动容器是 .collection-main；竖屏走 window。 */
function findScrollContainer(start: HTMLElement): HTMLElement | null {
  if (typeof window === 'undefined') return null;
  let node = start.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * 可见视口相对列表外层 div 的位置：
 * scrollOffset = 列表外层 div 顶部到可见视口顶部的距离（行坐标 0 从这里起）。
 * - 横屏 .collection-main 内部滚动：scrollerRect.top - bodyRect.top
 * - 竖屏 window 滚动：-bodyRect.top
 */
function readScrollMetrics(
  body: HTMLElement,
  scroller: HTMLElement | null,
): { scrollOffset: number; viewportHeight: number } {
  const bodyRect = body.getBoundingClientRect();
  if (scroller && scroller.isConnected) {
    const scrollerRect = scroller.getBoundingClientRect();
    const viewportHeight =
      scroller.clientHeight ||
      (typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 0) ||
      768;
    return { scrollOffset: scrollerRect.top - bodyRect.top, viewportHeight };
  }
  const viewportHeight =
    typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 768;
  return { scrollOffset: -bodyRect.top, viewportHeight };
}

export function PetList({
  pets,
  speciesByGameId,
  eggGroupNames,
  showCount = true,
  columns = 4,
}: PetListProps) {
  /**
   * 竖屏四列用 2026-11-27 定稿的竖屏卡（原型：竖屏精灵背包卡片编辑器）；横屏保持原来的
   * PetCard，原型口径是「只改竖屏四列」。2026-11-30 用户口径：移除三列/四列切换，竖屏固定四列。
   */
  const landscape = useLandscape();
  const portraitMode = !landscape && columns === 4;
  /**
   * 三列放大版只给竖屏用；手机横屏也用三列，但那边要的是横屏大字卡（卡宽 ~139），
   * 再叠 1.35 倍 zoom 会把卡撑大、还会把容器查询的宽度算成 103 而误走窄档（2026-11-30）。
   */
  const zoom = columns === 3 && !landscape ? THREE_COLUMN_ZOOM : undefined;

  /** 蛋组 / 图鉴号开关（默认关）：横屏与竖屏卡共用同一个筛选区开关 */
  const showEggGroups = getMyPetsShowEggGroups();
  const cardLabel = getMyPetsCardLabel();
  const cardDetail = getMyPetsCardDetail();
  const sizeUnit = getMyPetsSizeUnit();
  /** 卡片显示偏好并入 props：memo 卡片在偏好切换时也会重渲染（PetCard / PortraitPetCard 内部读 store） */
  const cardPrefsKey = `${cardLabel}|${showEggGroups}|${sizeUnit}|${cardDetail}`;

  const listRef = useRef<HTMLUListElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLElement | null>(null);

  const modeKey = `${columns}|${portraitMode ? 'portrait' : 'standard'}`;
  const fallbackStride = fallbackRowStride(portraitMode);
  const [measuredStride, setMeasuredStride] = useState<{ key: string; stride: number } | null>(null);
  const stride =
    measuredStride && measuredStride.key === modeKey ? measuredStride.stride : fallbackStride;

  const totalRows = columns > 0 ? Math.ceil(pets.length / columns) : 0;
  const [windowRange, setWindowRange] = useState<VirtualWindow>(() => {
    if (totalRows <= 0) return { startRow: 0, endRow: 0 };
    const viewportHeight =
      typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 768;
    const visibleRows = Math.max(1, Math.ceil(viewportHeight / fallbackStride));
    return {
      startRow: 0,
      endRow: Math.min(totalRows, visibleRows + VIRTUAL_OVERSCAN_ROWS),
    };
  });
  const windowRangeRef = useRef(windowRange);
  windowRangeRef.current = windowRange;

  /**
   * 滑动重排：可见项的身份 / 顺序 / 列数 / 卡片模式变了才播 FLIP。
   * layoutKey 仍按完整 itemKeys 拼：纯滚动导致窗口平移时 layoutKey 不变 → 不播 FLIP；
   * 搜索、标签筛选、账号筛选让卡片补位时，活下来的卡从旧位置滑到新位置；
   * 切账号（可见账号集合变了 / 新旧 key 无交集）属于整批替换：跳过 FLIP，画面直接切换。
   */
  const itemKeys = useMemo(() => pets.map(petItemKey), [pets]);
  const layoutKey = useMemo(
    () => `${columns}|${portraitMode ? 'portrait' : 'standard'}|${itemKeys.join('\u0001')}`,
    [columns, portraitMode, itemKeys],
  );
  const accountSignature = useMemo(
    () => Array.from(new Set(pets.map((pet) => pet.account ?? ''))).sort().join('\u0002'),
    [pets],
  );
  const accountSignatureRef = useRef<string | null>(null);
  const accountScopeChanged =
    accountSignatureRef.current !== null && accountSignatureRef.current !== accountSignature;
  const flipRef = useLayoutFlip<HTMLUListElement>({
    layoutKey,
    itemKeys,
    batchReplacement: accountScopeChanged,
  });
  useLayoutEffect(() => {
    accountSignatureRef.current = accountSignature;
  });
  const setListRef = useCallback(
    (node: HTMLUListElement | null) => {
      listRef.current = node;
      flipRef.current = node;
    },
    [flipRef],
  );

  const paramsRef = useRef({ totalRows, stride });
  paramsRef.current = { totalRows, stride };

  /** 滚动 / resize / 布局变化时重算窗口；可见范围仍在窗口内时 setState 返回原对象，不重渲染。 */
  const syncWindow = useCallback((force: boolean) => {
    const list = listRef.current;
    const body = viewportRef.current;
    if (!list || !body) return;
    const { totalRows: rows, stride: step } = paramsRef.current;
    if (rows <= 0 || step <= 0) {
      const prev = windowRangeRef.current;
      if (prev.startRow !== 0 || prev.endRow !== 0) {
        windowRangeRef.current = { startRow: 0, endRow: 0 };
        setWindowRange({ startRow: 0, endRow: 0 });
      }
      return;
    }
    let scroller = scrollerRef.current;
    if (!scroller || !scroller.isConnected) {
      scroller = findScrollContainer(list);
      scrollerRef.current = scroller;
    }
    const metrics = readScrollMetrics(body, scroller);
    const visible = visibleRowRange(metrics.scrollOffset, metrics.viewportHeight, step, rows);
    const prev = windowRangeRef.current;
    const next = computeNextWindow(clampWindowRange(prev, rows), visible, rows, { force });
    // 可见范围仍在窗口内（computeNextWindow 返回原窗口）：完全不 setState
    if (next.startRow === prev.startRow && next.endRow === prev.endRow) return;
    windowRangeRef.current = next;
    setWindowRange(next);
  }, []);

  // 实测卡片行高 + computed rowGap 更新 stride（jsdom 高度为 0 时保留回退常量）
  useLayoutEffect(() => {
    const ul = listRef.current;
    const first = ul?.firstElementChild as HTMLElement | null;
    const height = first?.getBoundingClientRect().height ?? 0;
    if (!(height > 0)) return;
    let gap = 0;
    try {
      const style = window.getComputedStyle(ul as HTMLElement);
      const rowGap = parseFloat(style.rowGap || '');
      const gapValue = parseFloat(style.gap || '');
      if (Number.isFinite(rowGap) && rowGap > 0) gap = rowGap;
      else if (Number.isFinite(gapValue) && gapValue > 0) gap = gapValue;
    } catch {
      gap = 0;
    }
    const nextStride = height + gap;
    setMeasuredStride((prev) =>
      prev && prev.key === modeKey && Math.abs(prev.stride - nextStride) < 0.5
        ? prev
        : { key: modeKey, stride: nextStride },
    );
  }, [modeKey, portraitMode, columns, pets.length > 0]);

  // 布局变化（切号 / 筛选 / 列数 / 模式 / stride 实测）后按当前滚动位置重新定位窗口
  useLayoutEffect(() => {
    syncWindow(true);
  }, [pets, columns, portraitMode, stride, layoutKey, syncWindow]);

  // 用 document 捕获阶段统一监听 scroll：scroll 不冒泡但捕获会到达 document，
  // 容器内部滚动（横屏 .collection-main）和 window 滚动都走这里；
  // 初始列表很小（scrollHeight ≤ clientHeight）时 findScrollContainer 返回 null，
  // 之后筛选清掉变长、出现可滚容器时 syncWindow 会重新发现 scrollerRef，不会卡在旧绑定。
  // 另保留 window scroll 兜底（jsdom / 某些环境 window 滚动事件不一定经过 document 捕获）。
  useEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;
    const scroller = findScrollContainer(list);
    scrollerRef.current = scroller;
    let lastScrollEvent: Event | null = null;
    const handleScroll = (event: Event) => {
      if (event === lastScrollEvent) return;
      lastScrollEvent = event;
      syncWindow(false);
    };
    const handleResize = () => {
      const currentList = listRef.current;
      if (currentList) scrollerRef.current = findScrollContainer(currentList);
      syncWindow(true);
    };
    document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
    };
  }, [columns, portraitMode, syncWindow]);

  const activeWindow = clampWindowRange(windowRange, totalRows);
  const startIndex = activeWindow.startRow * columns;
  const endIndex = Math.min(pets.length, activeWindow.endRow * columns);
  const topPad = activeWindow.startRow * stride;
  const bottomPad = Math.max(0, totalRows - activeWindow.endRow) * stride;

  return (
    <div className="space-y-2">
      {showCount ? (
        <p className="text-xs text-slate-500" data-testid="pet-count">
          共 {pets.length} 只
        </p>
      ) : null}

      {/* 虚拟滚动：外层 div 内只保留 [顶部占位, 窗口内 ul, 底部占位]，总高度与全量网格一致 */}
      <div ref={viewportRef} data-testid="pet-list-viewport">
        <div
          data-testid="pet-list-spacer-top"
          aria-hidden="true"
          style={{ height: topPad }}
        />
        {/* 一行四张 / 三张：移动端保持紧凑卡片网格；竖屏四列按原型用 4px 间距 */}
        <ul
          ref={setListRef}
          className={`pet-list grid ${portraitMode ? 'gap-1' : 'gap-1.5'} ${columns === 3 ? 'grid-cols-3' : columns === 4 ? 'grid-cols-4' : ''}`}
          style={
            columns === 3 || columns === 4
              ? undefined
              : { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }
          }
          data-testid="pet-list-items"
          data-columns={columns}
          data-card-mode={portraitMode ? 'portrait' : 'standard'}
        >
          {Array.from({ length: endIndex - startIndex }, (_, offset) => {
            const index = startIndex + offset;
            const pet = pets[index];
            return (
              <PetListItem
                /* 稳定 key：筛选后活下来的卡是同一节点，FLIP 才能接着滑；老备份按对象引用兜底。 */
                key={itemKeys[index]}
                pet={pet}
                species={speciesByGameId.get(pet.gameId)}
                eggGroupNames={eggGroupNames}
                portraitMode={portraitMode}
                showEggGroups={showEggGroups}
                cardLabel={cardLabel}
                zoom={zoom}
                index={index}
                cardPrefsKey={cardPrefsKey}
              />
            );
          })}
        </ul>
        <div
          data-testid="pet-list-spacer-bottom"
          aria-hidden="true"
          style={{ height: bottomPad }}
        />
      </div>
    </div>
  );
}

interface PetListItemProps {
  pet: OwnedPet;
  species: SpeciesEntry | undefined;
  eggGroupNames: Record<number, string>;
  portraitMode: boolean;
  showEggGroups: boolean;
  cardLabel: 'number' | 'eggGroup';
  zoom: number | undefined;
  /** 绝对下标（相对于 pets 全量列表），窗口平移后留下来的卡 index 不变 */
  index: number;
  /** 卡片显示偏好签名（只用于 memo 比较；偏好变化时强制卡片重渲染） */
  cardPrefsKey: string;
}

/**
 * 虚拟窗口内的卡片项：直接渲染真实卡片，无状态 / hooks / IO / 骨架。
 * memo：窗口平移时仍然留在窗口内的卡片 props 不变，跳过重渲染。
 */
const PetListItem = memo(function PetListItem({
  pet,
  species,
  eggGroupNames,
  portraitMode,
  showEggGroups,
  cardLabel,
  zoom,
  index,
}: PetListItemProps) {
  const itemStyle = zoom ? ({ zoom } as CSSProperties) : undefined;
  return (
    <li
      className="pet-list-item"
      style={itemStyle}
      data-pet-index={index}
      data-loaded="true"
    >
      {portraitMode ? (
        <PortraitPetCard
          pet={pet}
          species={species}
          eggGroupNames={eggGroupNames}
          labelUnit={cardLabel}
          number={species?.number}
        />
      ) : (
        <PetCard
          pet={pet}
          species={species}
          eggGroupNames={eggGroupNames}
          showEggGroups={showEggGroups}
          labelUnit={cardLabel}
        />
      )}
    </li>
  );
});

const PORTRAIT_RARITY_TEXT: Record<string, string> = {
  shiny: '异色',
  colorful: '炫彩',
  'shiny-colorful': '异色炫彩',
};

/**
 * 竖屏四列卡（2026-11-27 原型定稿）：组件几何在 PetCardPortrait，样式在
 * index.css 的 .pet-card-portrait 段。蛋组显隐与「体重 / 身高」由筛选面板顶部的
 * 快捷开关控制（默认蛋组隐藏、详情显示体重）；横屏和三列仍用 PetCard。
 */
export function PortraitPetCard({
  pet,
  species,
  eggGroupNames,
  labelUnit,
  number,
}: {
  pet: OwnedPet;
  species: SpeciesEntry | undefined;
  eggGroupNames: Record<number, string>;
  labelUnit?: 'number' | 'eggGroup';
  number?: string;
}) {
  const displayName = speciesDisplayName(species, pet.name) || '未知精灵';
  const avatarGameId = species?.gameId ?? pet.gameId;
  const rarityKind = pet.isShiny && pet.isColorful
    ? 'shiny-colorful'
    : pet.isColorful
      ? 'colorful'
      : pet.isShiny
        ? 'shiny'
        : null;
  const raritySrc = rarityIcon(rarityKind);
  const rarityName = rarityKind ? PORTRAIT_RARITY_TEXT[rarityKind] : null;
  const eggGroups = (species?.eggGroups ?? [])
    .filter((group) => group >= 2 && group <= 15)
    .map((group) => eggGroupNames[group] ?? `蛋组${group}`);
  const bodyIcon = petBodyMedalIcon(pet.medalBody, pet.weightPercent);
  const voiceIcon = petVoiceMedalIcon(pet.voiceDb);
  const voiceName = voiceMedalName(pet.voiceDb);
  const sizeValue = getMyPetsSizeUnit() === 'value';
  const detailMetric = getMyPetsCardDetail();
  const showEggGroups = getMyPetsShowEggGroups();
  const kilograms = weightKgOf(species?.bodySize, pet.weightPercent);
  const weightText =
    sizeValue && kilograms !== null ? `${kilograms.toFixed(1)}kg` : formatPercent(pet.weightPercent);
  const meters = heightMetersOf(species?.heightSize, pet.heightPercent);
  const heightText =
    sizeValue && meters !== null ? `${meters.toFixed(2)}m` : formatPercent(pet.heightPercent);
  /** 原型：详情行只显示一个成长数据，默认体重，顶部可切身高。 */
  const detailText = detailMetric === 'height' ? `高${heightText}` : `重${weightText}`;
  const accountLine = pet.account ?? '—';
  const hasBoxInfo = Boolean(pet.boxGroup) || pet.boxNumber != null;
  const boxLine = hasBoxInfo
    ? formatBoxPosition(boxNumberFromPet(pet), pet.slotOrder)
    : '';
  const position = boxLine ? `${accountLine}·${boxLine}` : accountLine;

  return (
    <PetCardPortrait
      name={displayName}
      gender={pet.gender}
      avatarGameId={avatarGameId}
      isShiny={Boolean(pet.isShiny)}
      eggGroups={eggGroups}
      labelUnit={labelUnit}
      number={number}
      showEggGroups={showEggGroups}
      nature={pet.nature}
      bodyIcon={bodyIcon}
      bodyName={pet.medalBody}
      voiceIcon={voiceIcon}
      voiceName={voiceName}
      voiceDb={pet.voiceDb}
      raritySrc={raritySrc}
      rarityName={rarityName}
      detailText={detailText}
      accountLine={accountLine}
      boxLine={boxLine}
      position={position}
    />
  );
}
