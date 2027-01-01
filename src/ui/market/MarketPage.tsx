import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { track } from '../../api/analytics';
import { takeMarketIntent } from './marketIntent';
import {
  hasSignedInToday,
  PRICE_MAX,
  PRICE_MIN,
  SIGN_IN_POINTS,
  type MarketOrder,
} from '../../domain/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import type { PetTag } from '../../domain/petFilters';
import {
  allNatureNames,
  eggGroupNames,
  species,
} from '../../data/catalog';
import { FilterAccordion } from '../FilterAccordion';
import { Button } from '../primitives/Button';
import { FilterOptionRow } from '../primitives/FilterOptionRow';
import { ModalSurface } from '../primitives/ModalSurface';
import { SearchField } from '../primitives/SearchField';
import { useSlidingHighlight } from '../primitives/useSlidingHighlight';
import { useLandscape } from '../useWideLandscape';
import { useCollapsibleRailPanel } from '../primitives/collapsibleRail';
import { CARD } from '../primitives/styles';
import { EggArt } from '../plan/EggStockPanel';
import { bodyMedalIconByLabel, voiceMedalIconByLabel, GREEN_NEST_ICON } from '../../domain/petIcons';
import { EggGroupCard } from '../plan/EggGroupCard';
import { PairingPetCard, type PairCardPet } from '../NestPlanCard';
import { MarketEggCard } from './MarketEggCard';
import { clearPrice, setPrice } from './marketActions';
import { EggGroupModeActions } from '../primitives/EggGroupModeActions';
import { NatureFilterPanel } from '../primitives/NatureFilterPanel';
import { EggFacts, eggWeightPercentOf } from '../EggFacts';
import { formatHeight, formatWeight } from '../plan/eggStoreView';
import { formatEggObtainedAt } from '../plan/eggTime';
import { useFirstScreenStagger } from '../primitives/useStagger';
import { useLayoutFlip } from '../primitives/useLayoutFlip';
import { marketErrorText } from './marketServerModel';
import { ShelfV4 } from './ShelfV4';
import { MarketBuyerP1 } from './MarketBuyerP1';
import { MarketOrderExtras } from './MarketOrderExtras';
import { extractGameUid } from '../../api/onlineStatus';
import { orderProgressOf, orderTodoCounts } from './marketUpgradeModel';
import {
  BODY_OPTIONS,
  VOICE_OPTIONS,
  browseGroups,
  type MarketSortOrder,
  emptyFilters,
  activeOrderForEgg,
  isSold,
  marketEggOf,
  marketEggs,
  matchesFilters,
  myListingRows,
  myOrderRows,
  nameOf,
  priceOf,
  sortRows,
  stateOf,
  type MarketData,
  type MarketEggDetail,
  type MarketFilters,
  type MarketRow,
  type MarketSort,
} from './marketModel';

/**
 * 集市页（2026-12-06 第 2 段；同日下午接蛋仓真实蛋 + 筛选）。
 *
 * 蛋来自蛋仓（`eggs` 与 `EggStockPanel` 同一份）；积分只认服务端（2026-12-08 用户口径：
 * 本地账本作废），没有 `data.points` 时余额写「—」，购买 / 签到 / 撤单都必须先登录。
 * 蛋仓「挂出」只是可换标记，集市「上架」必须填价后才出现在在售里。
 * 版式沿用已确认原型（三 tab + ×N 聚合卡）。
 *
 * 2026-12-06 卡片移植：点组卡不再行内展开，改为 `ModalSurface` 悬浮窗，窗内两列网格渲染
 * `MarketEggCard`（设计稿 `原型/蛋卡片-市集编辑器-2026-12-06.html`）；购买 / 改价 / 下架 /
 * 撤单 / 签到仍走原来那套动作。
 */
export type MarketTab = 'browse' | 'mine' | 'orders';

type SheetState =
  | { kind: 'price'; egg: WorkflowEgg; current?: number }
  | { kind: 'buy'; egg: WorkflowEgg; price: number; name: string; sellerName: string };

/** 服务端动作（2026-12-08）：由 `MarketPane` 调 `/api/market/*`，成功后刷新共享快照。 */
export interface MarketActions {
  list: (
    egg: WorkflowEgg,
    price: number,
    options?: { kind?: 'points' | 'free'; note?: string; skipRefresh?: boolean },
  ) => Promise<void>;
  /** 批量动作后统一刷新一次共享集市快照（配合 `list(..., { skipRefresh: true })`）。 */
  refresh?: () => Promise<void>;
  reprice: (egg: WorkflowEgg, price: number, note?: string) => Promise<void>;
  unlist: (egg: WorkflowEgg) => Promise<void>;
  buy: (
    egg: WorkflowEgg,
    delivery?: { buyerRole: string; buyerContact?: string; buyerNote?: string },
  ) => Promise<void>;
  cancel: (orderId: string) => Promise<void>;
  ship: (orderId: string) => Promise<void>;
  confirm: (orderId: string) => Promise<void>;
  signIn: () => Promise<void>;
  rate?: (orderId: string, rating: 'good' | 'neutral' | 'bad', note?: string) => Promise<void>;
  dispute?: (orderId: string, reason: 'not_received' | 'wrong_egg' | 'other', statement?: string) => Promise<void>;
  orderNote?: (orderId: string, body: string) => Promise<void>;
  setDeliverable?: (input: { available?: boolean; scheduleText?: string }) => Promise<void>;
}

export interface MarketServerNotice {
  loading?: boolean;
  error?: string;
  unauthorized?: boolean;
  onRetry?: () => void;
}

/** 上架状态文案（2026-12-08 口径：外侧卡与浮窗共用一份）。 */
const listingStatusText = (data: MarketData, egg: WorkflowEgg): string => {
  if (activeOrderForEgg(data, egg.id)) return '已被下单';
  if (isSold(data, egg.id)) return '已成交';
  return egg.listed === true && priceOf(data, egg.id) != null ? '在售' : '未上架';
};

export interface MarketPageProps {
  data: MarketData;
  eggs: readonly WorkflowEgg[];
  me: string;
  now: number;
  busy: boolean;
  /**
   * 嵌在「换蛋」页里（2026-12-06 入口改版）：不画自己的大标题和二级 tab，
   * 只留积分条 + 筛选 + 蛋卡 + 我的货架 / 我的订单入口。
   */
  embedded?: boolean;
  /** 首次挂载时落在哪个二级视图（从「我的」页货架 / 订单入口直达时用，2026-12-07）。 */
  initialTab?: MarketTab;
  /** 受控二级视图：换蛋页直接传当前子视图，不靠 key 重建组件。 */
  tab?: MarketTab;
  onTabChange?: (tab: MarketTab) => void;
  /**
   * 卡面额外展示数据（按蛋 id）：目前只有声音分贝。
   * 不传 = 卡面分贝写「—」；蛋高 / 蛋重 / 亲本仍从蛋仓的 `heightCm` / `weightGrams` / `parents` 取。
   */
  eggDetails?: Record<string, MarketEggDetail>;
  onChange: (next: MarketData) => void;
  /** 从改价弹窗打开蛋详情 / 标注（上层跳蛋仓详情）。 */
  onOpenEggDetail?: (egg: WorkflowEgg) => void;
  /** 蛋仓「下架」：与 EggStockPanel 的 `{type:'list', id, listed}` 同一个 action。 */
  onToggleListed: (eggId: string, listed: boolean) => Promise<void>;
  /** 服务端动作；不传 = 未登录，只展示商品与蛋，购买 / 签到 / 撤单不可用。 */
  actions?: MarketActions;
  /** 服务端读取状态：登录页 / 网络失败 / 重试。 */
  server?: MarketServerNotice;
  /** 换蛋页横屏：蛋卡上方控件移进右侧筛选列后，由外层的「收起筛选」统一收起。 */
  sideCollapsed?: boolean;
  /** 换蛋 → 货架 v4（在售货架 / 备货仓库 / 蛋详情居中弹窗）。 */
  shelfV4?: boolean;
  /**
   * 集市买方体验 P1（2026-12-21，T-20261220-18）：browse 走 2 列比较卡 + 单弹层三段式
   * + 同弹层确认/成功。真实 App 的 `MarketPane` 恒为 true；不传时保留旧 browse（既有页面级回归）。
   * 货架 / 订单两个子视图不受影响。
   */
  buyerP1?: boolean;
  /** v4 货架「去订单」：由换蛋页切到订单子页（不传就本地切 tab）。 */
  onGoOrders?: () => void;
  /** v4 备货页尾「去蛋仓」：由换蛋页切到蛋仓屏。 */
  onGoStock?: () => void;
}

const TABS: Array<{ id: MarketTab; label: string; testId: string }> = [
  { id: 'browse', label: '集市', testId: 'market-tab-browse' },
  { id: 'mine', label: '我的货架', testId: 'market-tab-mine' },
  { id: 'orders', label: '我的订单', testId: 'market-tab-orders' },
];

const SORTS: Array<{ id: MarketSort; label: string; testId: string }> = [
  { id: 'price', label: '价格', testId: 'market-sort-price' },
  { id: 'listed', label: '上架时间', testId: 'market-sort-listed' },
  { id: 'number', label: '编号', testId: 'market-sort-number' },
];
const NO_COLLECTED_GROUPS: ReadonlySet<number> = new Set();

/** 订单时间：年-月-日 时:分；没有就给破折号（2026-12-08） */
const timeTextOf = (at?: number): string => {
  if (!at) return '—';
  const date = new Date(at);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const isFreeOrder = (order: Pick<MarketOrder, 'kind' | 'price'>): boolean =>
  order.kind === 'free' || order.price === 0;

type OrderTodoKey = 'toDeliver' | 'toConfirm' | 'disputed';

/**
 * 获取时间：优先蛋仓采集时间，其次最近确认时间；都没有写「—」。
 * 2026-12-09 标注：从货架卡面移到悬浮窗，卡面与窗内共用这一份口径。
 */
/** 卡面用短时间：MM-DD HH:mm（2026-12-09 标注：卡面不写「获取」也不带年份）。 */
const obtainedShortOf = (egg: WorkflowEgg): string =>
  formatEggObtainedAt(egg.obtainedAt) ||
  (egg.lastConfirmedAt ? formatEggObtainedAt(new Date(egg.lastConfirmedAt).toISOString()) : '') ||
  '—';

/**
 * 蛋的蛋重百分比（0~100，2026-12-10 修正）：按蛋对应物种的 `eggSize`（蛋重区间，**克**）
 * 线性换算；物种查不到 / 没有 `eggSize` 时给 null，`EggFacts` 就不渲染百分比行（不编数字）。
 * 公式在 `EggFacts.eggWeightPercentOf`，这里只做查物种；不再算身高百分比（没有蛋高区间）。
 */
const eggPercentsOf = (
  egg: Pick<WorkflowEgg, 'eggGameId' | 'weightGrams'>,
): number | null => {
  const entry = species.find((item) => item.gameId === egg.eggGameId);
  return eggWeightPercentOf(entry?.eggSize, egg.weightGrams);
};


/**
 * 2026-12-28 缺陷修复：placed/delivered 状态文案统一为「待交付 / 已交付，待确认」；
 * 争议中保留上游 progress.label「争议中」，其余状态沿用上游进度标签。
 */
function orderStatusTextOf(order: MarketOrder, side: 'buy' | 'sell', now: number): string {
  const progress = orderProgressOf(order, side, now);
  if (order.dispute?.status === 'open') return progress.label;
  if (order.status === 'placed') return '待交付';
  if (order.status === 'delivered') return '已交付，待确认';
  return progress.label;
}

export function MarketPage({
  data,
  eggs,
  me,
  now,
  busy,
  embedded = false,
  initialTab,
  tab: activeTab,
  onTabChange,
  eggDetails,
  onChange,
  onOpenEggDetail,
  onToggleListed,
  actions,
  server,
  sideCollapsed = false,
  shelfV4 = false,
  buyerP1 = false,
  onGoOrders,
  onGoStock,
}: MarketPageProps) {
  const landscape = useLandscape();
  /** 仅换蛋页内嵌的横屏：主区只放蛋卡，控件收进右侧筛选列。 */
  const sideMode = embedded && landscape;
  const sideFiltersRef = useRef<HTMLElement>(null);
  useCollapsibleRailPanel(sideFiltersRef);
  const [localTab, setLocalTab] = useState<MarketTab>(initialTab ?? 'browse');
  const tab = activeTab ?? localTab;
  const setTab = (next: MarketTab): void => {
    if (activeTab === undefined) setLocalTab(next);
    onTabChange?.(next);
  };
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  /** 换蛋页集市：浏览 / 货架 / 订单 / 展开组卡弹窗都只给首屏卡片 stagger */
  const browseStaggerRef = useFirstScreenStagger<HTMLDivElement>(`browse|${tab}`);
  const shelfStaggerRef = useFirstScreenStagger<HTMLDivElement>(`shelf|${tab}`);
  const ordersStaggerRef = useFirstScreenStagger<HTMLDivElement>(`orders|${tab}`);
  const groupDialogStaggerRef = useFirstScreenStagger<HTMLDivElement>(`group|${openGroup ?? ''}`);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [price, setPriceText] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showAllNatures, setShowAllNatures] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  // 2026-12-09 标注：筛选 / 排序展开时，点页外（其他按钮、蛋卡、搜索框）自动关闭。
  useEffect(() => {
    if (!filtersOpen && !sortOpen) return undefined;
    if (window.location.search.includes('keepPanel')) return undefined;
    const closeIfOutside = (event: Event): void => {
      const target = event.target as Element | null;
      if (!target) return;
      const insidePanel = target.closest(
        '[data-testid="market-filters"], [data-testid="market-sort-popover"], [data-testid^="filter-panel-"]',
      );
      if (insidePanel) return;
      if (filtersOpen && target.closest('[data-testid="market-filters-toggle"]')) return;
      if (sortOpen && target.closest('[data-testid="market-sort-toggle"]')) return;
      setFiltersOpen(false);
      setSortOpen(false);
    };
    document.addEventListener('pointerdown', closeIfOutside, true);
    return () => document.removeEventListener('pointerdown', closeIfOutside, true);
  }, [filtersOpen, sortOpen]);
  const [uncollectedOnly, setUncollectedOnly] = useState(false);
  /** 货架筛选：全部 / 在售 / 未上架（2026-12-09 下架即清价） */
  const [shelfFilter, setShelfFilter] = useState<'all' | 'on' | 'unlisted'>('all');
  /** 货架 / 订单上方的搜索词（2026-12-08） */
  const [shelfQuery, setShelfQuery] = useState('');
  const [ordersQuery, setOrdersQuery] = useState('');
  const [shelfV4Query, setShelfV4Query] = useState('');
  const [shelfV4Filter, setShelfV4Filter] = useState<'all' | 'green' | 'self'>('all');
  const [shelfV4View, setShelfV4View] = useState<'onsale' | 'warehouse'>('onsale');
  /** 订单筛选：全部 / 待确定（placed）/ 待交付（delivered）/ 已完成（done）/ 已取消（cancelled）（2026-12-08 / 12-09） */
  const [orderFilter, setOrderFilter] = useState<'all' | 'placed' | 'delivered' | 'done' | 'cancelled'>('all');
  /** 2026-12-23 待办分组：待我送出 / 等买家确认 / 申诉争议，再点同一项恢复全部。 */
  const [orderTodoFilter, setOrderTodoFilter] = useState<'all' | OrderTodoKey>('all');
  /**
   * 2026-12-10 用户口径「保持外观，只加动画」：货架 / 订单筛选的选中底色改由滑块滑过去。
   * 用 state 存元素（不是 ref）：state 变化会再提交一次，`useLayoutEffect` 才能量到真实尺寸；
   * 选中按钮卸载时 React 会把 ref 传 null，正好把 state 置空。
   */
  const [shelfFilterEl, setShelfFilterEl] = useState<HTMLButtonElement | null>(null);
  const shelfFilterBox = useSlidingHighlight(shelfFilterEl);
  const [orderFilterEl, setOrderFilterEl] = useState<HTMLButtonElement | null>(null);
  const orderFilterBox = useSlidingHighlight(orderFilterEl);
  /** 点订单卡打开的弹窗：交付 / 确认收货 / 撤单都在里面（2026-12-08） */
  const [orderSheet, setOrderSheet] = useState<{ id: string } | null>(null);
  // 「去集市筛选」带过来的搜索词：一次性消费（2026-12-08）
  useEffect(() => {
    if (buyerP1) return;
    const intent = takeMarketIntent();
    if (!intent) return;
    setFilters((current) => {
      const base = intent.replace ? emptyFilters() : current;
      return {
        ...base,
        query: intent.query ?? base.query,
        species: intent.species?.length ? [...intent.species] : base.species,
        natures: intent.natures?.length ? [...intent.natures] : base.natures,
        bodies: intent.bodies?.length ? [...intent.bodies] : base.bodies,
        voices: intent.voices?.length ? [...intent.voices] : base.voices,
        greenNest: intent.greenNest ?? base.greenNest,
      };
    });
  }, [buyerP1]);
  const [filters, setFilters] = useState<MarketFilters>(emptyFilters);
  const [sort, setSort] = useState<MarketSort>('price');
  /** 2026-12-08 用户要求：排序行最右侧加正序 / 倒序。 */
  const [order, setOrder] = useState<MarketSortOrder>('asc');
  const [, setPendingEggId] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState(false);

  // 积分只认服务端（2026-12-08 用户口径）：只有 `serverMode` 快照里的 points 才算数；
  // 没有就写「—」，不再回退本地账本，也不显示缓存里的旧服务端数字。
  const serverPoints = data.serverMode === true ? data.points : undefined;
  const available = serverPoints?.available ?? null;
  const settling = serverPoints?.settling ?? null;
  const loggedIn = Boolean(actions);
  const signed = loggedIn && data.serverMode === true && hasSignedInToday(stateOf(data), me, now);
  const actionBusy = busy || actionPending;
  const groups = useMemo(
    () => browseGroups(data, eggs, me, filters, sort, order),
    [data, eggs, me, filters, sort, order],
  );
  const visibleGroups = useMemo(() => {
    if (!uncollectedOnly) return groups;
    const owned = new Set(eggs.map((egg) => egg.eggGameId));
    return groups.filter((entry) => {
      const first = entry.rowById.values().next().value as MarketRow | undefined;
      return first ? !owned.has(first.egg.eggGameId) : true;
    });
  }, [groups, uncollectedOnly, eggs]);
  const myListings = useMemo(() => myListingRows(data, eggs, me), [data, eggs, me]);
  const myOrders = useMemo(() => myOrderRows(data, eggs, me), [data, eggs, me]);
  const orderTodo = useMemo(
    () => orderTodoCounts(myOrders.map((row) => row.order), me),
    [myOrders, me],
  );
  const visibleOrders = useMemo(
    () => {
      const keyword = ordersQuery.trim();
      const bucketOf = (order: MarketOrder): 'disputed' | 'toDeliver' | 'toConfirm' | 'other' => {
        if (order.dispute?.status === 'open') return 'disputed';
        if (order.sellerAccountId === me && order.status === 'placed') return 'toDeliver';
        if (order.buyerAccountId === me && (order.status === 'placed' || order.status === 'delivered')) {
          return 'toConfirm';
        }
        return 'other';
      };
      const priority = { disputed: 0, toDeliver: 1, toConfirm: 2, other: 3 } as const;
      return myOrders.filter((row) => {
        if (orderFilter !== 'all' && row.order.status !== orderFilter) return false;
        if (orderTodoFilter !== 'all' && bucketOf(row.order) !== orderTodoFilter) return false;
        if (!keyword) return true;
        return row.egg ? nameOf(row.egg.eggGameId).includes(keyword) : false;
      }).sort((a, b) =>
        priority[bucketOf(a.order)] - priority[bucketOf(b.order)] ||
        b.order.createdAt - a.order.createdAt,
      );
    },
    [myOrders, orderFilter, orderTodoFilter, ordersQuery, me],
  );
  const shelfRows = useMemo(() => {
    const base = myListingRows(data, eggs, me).filter((row) =>
      shelfQuery.trim() ? nameOf(row.egg.eggGameId).includes(shelfQuery.trim()) : true,
    );
    if (shelfFilter === 'all') return base;
    return base.filter((row) => {
      const onShelf = row.egg.listed === true && row.price != null;
      return shelfFilter === 'on' ? onShelf : !onShelf;
    });
  }, [data, eggs, me, shelfFilter, shelfQuery]);

  /**
   * 滑动重排（FLIP）：集市三个卡片网格在筛选 / 搜索 / 排序 / 上下架改变可见项顺序时，
   * 留下的卡滑到新位置、新出现的淡入、被筛掉的原地淡出。key 序列不变（只改卡片内文字）不播。
   */
  const browseFlipRef = useLayoutFlip<HTMLDivElement>({
    layoutKey: `browse|${visibleGroups.map((entry) => entry.group.key).join('|')}`,
  });
  const shelfFlipRef = useLayoutFlip<HTMLDivElement>({
    layoutKey: `shelf|${shelfRows.map((row) => row.egg.id).join('|')}`,
  });
  const ordersFlipRef = useLayoutFlip<HTMLDivElement>({
    layoutKey: `orders|${visibleOrders.map(({ order }) => order.id).join('|')}`,
  });
  const setBrowseGridRef = useCallback(
    (node: HTMLDivElement | null) => {
      browseStaggerRef(node);
      browseFlipRef.current = node;
    },
    [browseStaggerRef, browseFlipRef],
  );
  const setShelfGridRef = useCallback(
    (node: HTMLDivElement | null) => {
      shelfStaggerRef(node);
      shelfFlipRef.current = node;
    },
    [shelfStaggerRef, shelfFlipRef],
  );
  const setOrdersGridRef = useCallback(
    (node: HTMLDivElement | null) => {
      ordersStaggerRef(node);
      ordersFlipRef.current = node;
    },
    [ordersStaggerRef, ordersFlipRef],
  );

  /** 2026-12-09 标注：性格用**完整图鉴列表**（不只是当前在售的），顺序按图鉴。 */
  const natures = allNatureNames;
  const selectedFilterCount =
    filters.eggGroups.length +
    filters.natures.length +
    filters.bodies.length +
    filters.voices.length +
    (filters.greenNest ? 1 : 0) +
    (filters.minPrice.trim() || filters.maxPrice.trim() ? 1 : 0);
  const priceActive = Boolean(filters.minPrice.trim() || filters.maxPrice.trim());
  /** 2026-12-20 P0：搜索 / 筛选 / 未收集任一激活，才能把 0 命中解释成「筛选无结果」。 */
  const hasActiveBrowseFilter =
    filters.query.trim() !== '' ||
    selectedFilterCount > 0 ||
    uncollectedOnly ||
    filters.species.length > 0;
  const marketBase = useMemo(
    () => marketEggs(eggs, data).filter((egg) => !isSold(data, egg.id) && !activeOrderForEgg(data, egg.id)),
    [data, eggs],
  );
  const facetCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    const countWith = (patch: Partial<MarketFilters>): number =>
      marketBase.filter((egg) => matchesFilters(egg, data, { ...filters, ...patch })).length;
    const groupIds = Object.keys(eggGroupNames).map(Number);
    groupIds.forEach((id) => {
      counts[`eggGroup:${id}`] = countWith({ eggGroups: [String(id)] });
    });
    natures.forEach((value) => {
      counts[`nature:${value}`] = countWith({ natures: [value] });
    });
    BODY_OPTIONS.forEach((value) => {
      counts[`body:${value}`] = countWith({ bodies: [value] });
    });
    VOICE_OPTIONS.forEach((value) => {
      counts[`voice:${value}`] = countWith({ voices: [value] });
    });
    return counts;
  }, [BODY_OPTIONS, VOICE_OPTIONS, data, filters, marketBase, natures]);
  const tag = (kind: string, value: string): PetTag => ({
    id: `${kind}:${value}`,
    kind: kind as PetTag['kind'],
    label: value,
  });
  // 2026-12-09 标注：蛋组用完整列表（不只是当前在售的），按蛋组编号排；「未发现」不是可筛选项
  const eggGroupTags = Object.entries(eggGroupNames)
    .map(([id, label]): PetTag => ({ id: `eggGroup:${id}`, kind: 'eggGroup', label }))
    .filter((tag) => tag.label !== '未发现')
    .sort((a, b) => Number(a.id.split(':')[1]) - Number(b.id.split(':')[1]));
  const natureTags = natures.map((value) => tag('nature', value));
  const bodyTags = BODY_OPTIONS.map((value) => tag('body', value));
  const voiceTags = VOICE_OPTIONS.map((value) => tag('voice', value));
  const selectedTagIds = new Set([
    ...filters.eggGroups.map((value) => `eggGroup:${value}`),
    ...filters.natures.map((value) => `nature:${value}`),
    ...filters.bodies.map((value) => `body:${value}`),
    ...filters.voices.map((value) => `voice:${value}`),
  ]);
  const selectedFilterLabels = [
    ...filters.eggGroups.map((value) => eggGroupNames[Number(value)] ?? `蛋组${value}`),
    ...filters.natures,
    ...filters.bodies,
    ...filters.voices,
    ...(filters.greenNest ? ['绿窝'] : []),
    ...(priceActive
      ? [`价格 ${filters.minPrice || '0'}–${filters.maxPrice || '不限'}`]
      : []),
  ];

  /** 服务端动作统一入口：防重复提交、401/网络失败映射、成功后关弹层。 */
  const perform = (action: () => Promise<void>, done: string): void => {
    if (actionPending) return;
    setActionPending(true);
    setError('');
    setNotice('');
    void action()
      .then(() => {
        setNotice(done);
        setSheet(null);
      })
      .catch((failure: unknown) => setError(marketErrorText(failure)))
      .finally(() => setActionPending(false));
  };

  const openPriceSheet = (egg: WorkflowEgg, current?: number): void => {
    setSheet({ kind: 'price', egg, current });
    setPriceText(current == null ? '' : String(current));
    setError('');
    setNotice('');
  };

  const confirmSheet = (): void => {
    if (!sheet) return;
    if (sheet.kind === 'buy') {
      if (!actions) {
        setError('登录后才能购买');
        return;
      }
      const buyKind = sheet.price === 0 ? 'free' : 'paid';
      perform(
        () => actions.buy(sheet.egg).then(() => {
          track('market_order_place', { kind: buyKind });
        }),
        `已下单：结算中 ${sheet.price} 分，等卖家交付后确认。`,
      );
      return;
    }
    const value = Number(price);
    if (!Number.isInteger(value) || value < PRICE_MIN || value > PRICE_MAX) {
      setError(`价格必须是 ${PRICE_MIN}~${PRICE_MAX} 的整数`);
      return;
    }
    setError('');
    setNotice('');
    // 上架 = 第一次填价（POST）；改价 = 已上架（PATCH）。
    const existing = data.prices[sheet.egg.id] != null;
    if (actions) {
      perform(
        () => existing
          ? actions.reprice(sheet.egg, value)
          : actions.list(sheet.egg, value).then(() => {
              track('market_listing_create', { kind: 'paid', count: 1 });
            }),
        existing ? `已改价：${value} 分。` : `已上架：${value} 分。`,
      );
      return;
    }
    // 本地演示兜底：先写价格，再补「已上架」标记；只改价时不重复挂出。
    try {
      onChange(setPrice(data, sheet.egg.id, value, now));
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
      return;
    }
    if (existing) {
      setNotice(`已改价：${value} 分。`);
      setSheet(null);
      return;
    }
    setPendingEggId(sheet.egg.id);
    void onToggleListed(sheet.egg.id, true)
      .then(() => {
        track('market_listing_create', { kind: 'paid', count: 1 });
        setNotice(`已上架：${value} 分。`);
        setSheet(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : '上架失败'))
      .finally(() => setPendingEggId(null));
  };

  const toggleListed = (egg: WorkflowEgg): void => {
    setError('');
    setNotice('');
    if (actions) {
      setPendingEggId(egg.id);
      perform(
        () => actions.unlist(egg).finally(() => setPendingEggId(null)),
        '已撤下，集市里不再显示。',
      );
      return;
    }
    setPendingEggId(egg.id);
    void onToggleListed(egg.id, false)
      .then(() => {
        onChange(clearPrice(data, egg.id));
        setNotice('已撤下，集市里不再显示。');
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : '下架失败'))
      .finally(() => setPendingEggId(null));
  };

  const toggleFilter = (kind: 'eggGroups' | 'natures' | 'bodies' | 'voices', value: string): void => {
    setFilters((current) => {
      const list = current[kind];
      if (kind === 'eggGroups' && current.eggGroupMode === 'dual' && !list.includes(value) && list.length >= 2) {
        return current;
      }
      // 2026-12-09 标注：体型 / 声音是互斥的（一颗蛋只有一个体型档、一个声音档），
      // 选中一项就替掉同维度其它项，再点同一项则取消。
      const exclusive = kind === 'bodies' || kind === 'voices';
      if (exclusive) {
        return { ...current, [kind]: list.includes(value) ? [] : [value] };
      }
      return {
        ...current,
        [kind]: list.includes(value) ? list.filter((item) => item !== value) : [...list, value],
      };
    });
  };

  /** 清空集市搜索与全部筛选（含未收集 chip），回到完整列表。 */
  const clearBrowseFilters = (): void => {
    setFilters(emptyFilters());
    setUncollectedOnly(false);
  };

  const chip = (label: string, active: boolean, onClick: () => void, testId: string) => (
    <button
      key={testId}
      type="button"
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      className={`min-h-[26px] rounded-md border px-2 text-[10.5px] ${
        active
          ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700'
          : 'border-slate-200 bg-white text-slate-500'
      }`}
    >
      {label}
    </button>
  );

  const rowOfGroup = (egg: WorkflowEgg, rows: Map<string, MarketRow>): MarketRow => {
    const row = rows.get(egg.id);
    if (row) return row;
    const priced = priceOf(data, egg.id);
    return {
      egg,
      price: priced?.price,
      listedAt: priced?.at,
      ordered: false,
      own: egg.accountId === me,
      sellerName: egg.accountId === me ? '我' : egg.accountName || egg.gameAccountKey,
    };
  };

  /**
   * 卡面蛋：蛋仓行 + 卡面额外数据（分贝）。缺蛋高 / 蛋重 / 亲本都由卡面自己写「—」，
   * 这里不补默认值。
   */
  const eggCard = (row: MarketRow) => {
    const poor = available == null || available < row.price!;
    const shortfall = available == null ? 0 : row.price! - available;
    const buyTitle = row.ordered
      ? '已被下单'
      : row.own
        ? '自己的上架'
        : available == null
          ? '登录后购买'
          : poor
            ? '积分不足'
            : undefined;
    const buyBlockedText = row.ordered
      ? '已被下单'
      : row.own
        ? '自己的上架'
        : available == null
          ? '登录后购买'
          : shortfall > 0
            ? `积分不足 · 还差 ${shortfall} 分 · 可签到赚积分`
            : undefined;
    return (
      <MarketEggCard
        key={row.egg.id}
        egg={marketEggOf(row.egg, eggDetails?.[row.egg.id])}
        parentDetails={row.egg.parents}
        name={nameOf(row.egg.eggGameId)}
        sellerName={row.sellerName}
        price={row.price!}
        ordered={row.ordered}
        own={row.own}
        buyTitle={buyTitle}
        buyBlockedText={buyBlockedText}
        busy={actionBusy}
        onBuy={() => {
          if (row.own || row.ordered) return;
          if (available == null) {
            setNotice('');
            setError('登录后才能购买');
            return;
          }
          if (poor) {
            setNotice('');
            setError('积分不足');
            return;
          }
          setSheet({
            kind: 'buy',
            egg: row.egg,
            price: row.price!,
            name: nameOf(row.egg.eggGameId),
            sellerName: row.sellerName,
          });
          setError('');
          setNotice('');
        }}
      />
    );
  };

  /** 悬浮窗里的蛋卡：同物种的命中项按当前排序铺成两列（网格由父组件负责）。 */
  const browseCards = (entry: ReturnType<typeof browseGroups>[number]) =>
    sortRows(
      entry.group.items.map((item) => rowOfGroup(item.egg, entry.rowById)),
      sort,
      order,
    ).map((row) => eggCard(row));

  const openEntry =
    openGroup == null ? undefined : visibleGroups.find((entry) => entry.group.key === openGroup);

  const browsePanel =
    visibleGroups.length === 0 ? (
      hasActiveBrowseFilter ? (
        <div data-testid="market-empty-filtered" className="py-8 text-center">
          <strong className="block text-sm text-slate-700">没有符合条件的蛋</strong>
          <p className="mt-1 text-xs text-slate-500">放宽条件，或清除筛选后再看看。</p>
          <button
            type="button"
            data-testid="market-empty-clear-filters"
            onClick={clearBrowseFilters}
            className="mt-2 min-h-[30px] rounded-md border border-emerald-500 bg-emerald-50 px-3 text-xs font-medium text-emerald-700"
          >
            清除筛选
          </button>
        </div>
      ) : (
        <div data-testid="market-empty-browse" className="py-8 text-center">
          <strong className="block text-sm text-slate-700">集市还没有上架的蛋</strong>
          <p className="mt-1 text-xs text-slate-500">到蛋仓把蛋挂出，再回货架填价上架。</p>
        </div>
      )
    ) : (
      <>
        <div
          className={`market-card-grid grid grid-cols-4 gap-1.5${visibleGroups.length <= 4 ? ' is-sparse-cards' : ''}`}
          data-stagger-grid
          ref={setBrowseGridRef}
          data-testid="market-grid"
          data-tour="market-grid"
        >
          {visibleGroups.map((entry) => {
            const { group } = entry;
            const isOpen = openGroup === group.key;
            return (
              <div key={group.key} className="egg-card-slot">
                <EggGroupCard
                  group={group}
                  total={entry.total}
                  name={nameOf}
                  expanded={isOpen}
                  onToggle={() => setOpenGroup(isOpen ? null : group.key)}
                  footerText={`${group.items.length} 颗在售`}
                  hideObtained
                />
              </div>
            );
          })}
        </div>
        {openEntry ? (
          <ModalSurface
            open
            title={`集市 · ${nameOf(openEntry.group.eggGameId)}`}
            placement="dialog"
            size="lg"
            testId="market-group-dialog"
            onClose={() => setOpenGroup(null)}
          >
            <div
              className="grid grid-cols-2 gap-2 p-2"
              data-testid="market-egg-grid"
              data-stagger-grid
              ref={groupDialogStaggerRef}
            >
              {browseCards(openEntry)}
            </div>
          </ModalSurface>
        ) : null}
      </>
    );

  const myListingRow = (row: MarketRow) => {
    // 2026-12-08 标注：外侧卡与悬浮窗都只认 listingStatusText，别再各算一套
    const status = listingStatusText(data, row.egg);
    const sold = status === '已成交';
    // 2026-12-08 标注：我的挂单也复用蛋仓卡样式，点卡片开悬浮窗（不再放改价/下架按钮）
    return (
      <div key={row.egg.id} className="egg-card-slot">
      <button
        type="button"
        data-testid="market-my-listing"
        data-egg-id={row.egg.id}
        data-ordered={row.ordered ? 'true' : 'false'}
        data-price={row.price ?? ''}
        onClick={() => { if (!sold) openPriceSheet(row.egg, row.price); }}
        className="relative flex h-[119px] w-full flex-col rounded-xl border border-slate-200 bg-white px-1 pb-1 pt-1 text-center active:bg-slate-50"
      >
        {/* 2026-12-09 标注：价格移到左上角，状态徽标缩成蛋图上的小角标 */}
        <header className="flex items-start justify-between gap-1">
          <span
            className="min-w-0 truncate text-[9px] font-semibold leading-[11px] text-slate-700"
            data-testid="market-listing-price"
          >
            {row.price != null ? `${row.price} 积分` : ''}
          </span>
          <span className="max-w-[3.4rem] shrink-0 truncate text-[9px] leading-[13px] text-slate-500">
            {row.egg.nature || '—'}
          </span>
        </header>
        <div className="relative flex flex-1 items-center justify-center">
          <span
            className="absolute left-0 top-0 z-10 rounded bg-emerald-50 px-0.5 text-[8px] leading-[11px] text-emerald-700"
            data-testid="market-listing-status"
          >
            {status}
          </span>
          <EggArt
            eggGameId={row.egg.eggGameId}
            name={nameOf(row.egg.eggGameId)}
            size={43}
            kind={row.egg.kind}
            itemConfId={row.egg.itemConfId}
          />
        </div>
        <strong className="block truncate text-[10.5px] leading-[13px] text-slate-800">
          {nameOf(row.egg.eggGameId)}
        </strong>
        {/* 2026-12-08：奖牌右边缘竖排，与蛋仓卡一致 */}
        <span
          className="absolute right-0.5 top-[15px] z-10 flex flex-col items-end gap-0.5"
          data-testid="shelf-card-medals"
        >
          {bodyMedalIconByLabel(row.egg.body) ? (
            <img
              src={bodyMedalIconByLabel(row.egg.body) as string}
              alt={row.egg.body}
              title={row.egg.body}
              className="size-3.5 object-contain"
            />
          ) : null}
          {voiceMedalIconByLabel(row.egg.voice) ? (
            <img
              src={voiceMedalIconByLabel(row.egg.voice) as string}
              alt={row.egg.voice}
              title={row.egg.voice}
              className="size-3.5 object-contain"
            />
          ) : null}
        </span>
        {/* 2026-12-09 标注：尺寸 / 重量换成蛋仓卡的两行样式（与蛋仓一致） */}
        <span data-testid="market-listing-meta" className="flex w-full flex-col items-center">
          <span className="w-full truncate text-center text-[10px] leading-[12px] text-slate-600">
            {`高${formatHeight(row.egg.heightCm)}`}
          </span>
          <span className="w-full truncate text-center text-[10px] leading-[12px] text-slate-600">
            {`重${formatWeight(row.egg.weightGrams)}`}
          </span>
        </span>
        <span
          className="block w-full truncate text-[9px] leading-[11px] text-slate-400"
          data-testid="market-listing-obtained"
        >
          {obtainedShortOf(row.egg)}
        </span>
      </button>
      </div>
    );
  };

  // 2026-12-08 晚标注：筛选 chips 在上、搜索在下（整行互换，间距不变）；2026-12-12 换成蛋仓同款下划线
  const shelfControls = myListings.length ? (
    <>
      <div className={`relative flex items-center gap-1 border-b border-slate-200 pb-1 ${sideMode ? '' : 'mb-1'}`} data-testid="shelf-filter">
        <span
          aria-hidden="true"
          data-testid="shelf-filter-highlight"
          className="pointer-events-none absolute bottom-0 h-[2px] rounded bg-emerald-500 transition-all duration-200 ease-out motion-reduce:transition-none"
          style={{ left: shelfFilterBox.left, width: shelfFilterBox.width }}
        />
        {([['all', '全部'], ['on', '在售'], ['unlisted', '未上架']] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            data-testid={`shelf-filter-${value}`}
            aria-pressed={shelfFilter === value}
            ref={shelfFilter === value ? setShelfFilterEl : undefined}
            onClick={() => setShelfFilter(value)}
            className={shelfFilter === value ? 'min-h-[24px] rounded-lg px-1.5 text-[10.5px] font-semibold text-emerald-700 relative z-10' : 'min-h-[24px] rounded-lg px-1.5 text-[10.5px] text-slate-500 relative z-10'}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={sideMode ? '' : 'mb-1'} data-testid="shelf-search">
        <SearchField label="搜索蛋名" value={shelfQuery} onValueChange={setShelfQuery} placeholder="搜索蛋名" />
      </div>
    </>
  ) : null;

  const minePanel =
    myListings.length === 0 ? (
      <div data-testid="market-empty-mine" className="py-8 text-center">
        <strong className="block text-sm text-slate-700">你的货架还空着</strong>
        <p className="mt-1 text-xs text-slate-500">到蛋仓点「挂出」，再回货架填价上架。</p>
      </div>
    ) : (
      <>
        {!sideMode ? shelfControls : null}
        <div
          className={`market-card-grid grid grid-cols-4 gap-1${shelfRows.length <= 4 ? ' is-sparse-cards' : ''}`}
          data-stagger-grid
          ref={setShelfGridRef}
          data-testid="shelf-grid"
        >
          {shelfRows.map(myListingRow)}
        </div>
        {myListings.some((row) => row.ordered) ? (
          <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
            已有人下单：改价与下架暂不可用，等买家撤单或单子结束。
          </p>
        ) : null}
      </>
    );

  const orderControls = myOrders.length ? (
    <>
      <div className="mb-1 flex flex-wrap items-center gap-1" data-testid="market-order-todo">
        {([
          ['toDeliver', `待我送出（${orderTodo.toDeliver}）`],
          ['toConfirm', `等买家确认（${orderTodo.toConfirm}）`],
          ['disputed', `申诉/争议（${orderTodo.disputed}）`],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            data-testid={`market-order-todo-${value}`}
            aria-pressed={orderTodoFilter === value}
            onClick={() => setOrderTodoFilter((current) => (current === value ? 'all' : value))}
            className={`min-h-[24px] rounded-md border px-1.5 text-[10.5px] ${
              orderTodoFilter === value
                ? 'border-emerald-500 bg-emerald-50 font-semibold text-emerald-700'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={`relative flex items-center gap-1 border-b border-slate-200 pb-1 ${sideMode ? '' : 'mb-1'}`} data-testid="order-filter">
        <span
          aria-hidden="true"
          data-testid="order-filter-highlight"
          className="pointer-events-none absolute bottom-0 h-[2px] rounded bg-emerald-500 transition-all duration-200 ease-out motion-reduce:transition-none"
          style={{ left: orderFilterBox.left, width: orderFilterBox.width }}
        />
        {([['all', '全部'], ['placed', '待确定'], ['delivered', '待交付'], ['done', '已完成'], ['cancelled', '已取消']] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            data-testid={`order-filter-${value}`}
            aria-pressed={orderFilter === value}
            ref={orderFilter === value ? setOrderFilterEl : undefined}
            onClick={() => setOrderFilter(value)}
            className={(orderFilter === value
              ? 'min-h-[24px] rounded-lg px-1.5 text-[10.5px] font-semibold text-emerald-700 relative z-10 '
              : 'min-h-[24px] rounded-lg px-1.5 text-[10.5px] text-slate-500 relative z-10 ') + 'shrink-0 whitespace-nowrap'}
          >
            {label}
          </button>
        ))}
      </div>
      {/* 2026-12-08 晚标注：筛选 chips 在上、搜索在下（整行互换，间距不变） */}
      <div className={sideMode ? '' : 'mb-1'} data-testid="orders-search">
        <SearchField label="搜索蛋名" value={ordersQuery} onValueChange={setOrdersQuery} placeholder="搜索蛋名" />
      </div>
    </>
  ) : null;

  const ordersPanel =
    myOrders.length === 0 ? (
      <div data-testid="market-empty-orders" className="py-8 text-center">
        <strong className="block text-sm text-slate-700">还没有订单</strong>
        <p className="mt-1 text-xs text-slate-500">下单后会出现在这里，交付前可以撤单。</p>
      </div>
    ) : (
      <>
        {!sideMode ? orderControls : null}
        {visibleOrders.length === 0 ? (
          <div data-testid="market-order-group-empty" className="py-8 text-center">
            <strong className="block text-sm text-slate-700">这个分组暂时没有订单</strong>
            <p className="mt-1 text-xs text-slate-600">再点一次选中的分组可恢复全部订单。</p>
          </div>
        ) : null}
        <div
          className={`market-card-grid grid grid-cols-4 gap-1${visibleOrders.length <= 4 ? ' is-sparse-cards' : ''}`}
          data-stagger-grid
          ref={setOrdersGridRef}
          data-testid="orders-grid"
        >
          {visibleOrders.map(({ order, egg, sellerName }) => {
            const side = order.buyerAccountId === me ? 'buy' : 'sell';
            const free = isFreeOrder(order);
            const disputedOpen = order.dispute?.status === 'open';
            const statusText = orderStatusTextOf(order, side, now);
            return (
              <div key={order.id} className="egg-card-slot">
              <button
                type="button"
                data-testid="market-my-order"
                data-order-id={order.id}
                data-status={order.status}
                data-side={side}
                onClick={() => setOrderSheet({ id: order.id })}
                className="relative flex h-[119px] w-full flex-col rounded-xl border border-slate-200 bg-white px-1 pb-1 pt-1 text-center active:bg-slate-50"
              >
                {/* 2026-12-09 标注：与货架卡一致——价格左上、状态缩成蛋图角标 */}
                <header className="flex items-start justify-between gap-1">
                  <span
                    className="min-w-0 truncate text-[9px] font-semibold leading-[11px] text-slate-700"
                    data-testid="market-order-price"
                  >
                    {free ? '免费送' : `${order.price} 积分`}
                  </span>
                  <span className="max-w-[3.4rem] shrink-0 truncate text-[9px] leading-[13px] text-slate-500">
                    {egg?.nature || '—'}
                  </span>
                </header>
                {/* 2026-12-08：奖牌右边缘竖排，与蛋仓卡一致 */}
                <span
                  className="absolute right-0.5 top-[15px] z-10 flex flex-col items-end gap-0.5"
                  data-testid="order-card-medals"
                >
                  {egg && bodyMedalIconByLabel(egg.body) ? (
                    <img
                      src={bodyMedalIconByLabel(egg.body) as string}
                      alt={egg.body}
                      title={egg.body}
                      className="size-3.5 object-contain"
                    />
                  ) : null}
                  {egg && voiceMedalIconByLabel(egg.voice) ? (
                    <img
                      src={voiceMedalIconByLabel(egg.voice) as string}
                      alt={egg.voice}
                      title={egg.voice}
                      className="size-3.5 object-contain"
                    />
                  ) : null}
                </span>
                <div className="relative flex flex-1 items-center justify-center">
                  <span
                    className={`absolute left-0 top-0 z-10 rounded px-0.5 text-[8px] leading-[11px] ${
                      disputedOpen ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                    }`}
                    data-testid="market-order-status"
                  >
                    {statusText}
                  </span>
                  {/* 2026-12-09 标注：买家/卖家移到左上角、状态角标下方 */}
                  <span
                    className="absolute left-0 top-[13px] z-10 max-w-[3.4rem] truncate rounded bg-slate-100 px-0.5 text-[8px] leading-[11px] text-slate-500"
                    data-testid="market-order-side"
                  >
                    {side === 'sell' ? '买家' : sellerName}
                  </span>
                  {egg ? (
                    <EggArt
                      eggGameId={egg.eggGameId}
                      name={nameOf(egg.eggGameId)}
                      size={43}
                      kind={egg.kind}
                      itemConfId={egg.itemConfId}
                    />
                  ) : null}
                </div>
                <strong className="block truncate text-[10.5px] text-slate-800">{egg ? nameOf(egg.eggGameId) : '蛋'}</strong>
                {/* 2026-12-09 标注：尺寸 / 重量换成蛋仓卡的两行样式（与蛋仓一致） */}
                <span data-testid="market-order-meta" className="flex w-full flex-col items-center">
                  <span className="w-full truncate text-center text-[10px] leading-[12px] text-slate-600">
                    {egg ? `高${formatHeight(egg.heightCm)}` : '高未采集'}
                  </span>
                  <span className="w-full truncate text-center text-[10px] leading-[12px] text-slate-600">
                    {egg ? `重${formatWeight(egg.weightGrams)}` : '重未采集'}
                  </span>
                </span>
                <span
                  className="block truncate text-[9px] leading-[11px] text-slate-400"
                  data-testid="market-order-obtained"
                >
                  {egg ? obtainedShortOf(egg) : '—'}
                </span>

              </button>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          买家结算中可撤单 / 直接确认收货；卖家结算中或已交付后可取消。撤单积分全额退回。
        </p>
      </>
    );

  const toggleTag = (kind: 'eggGroups' | 'natures' | 'bodies' | 'voices', tagId: string): void => {
    toggleFilter(kind, tagId.split(':').slice(1).join(':'));
  };
  const clearTag = (kind: 'eggGroups' | 'natures' | 'bodies' | 'voices'): void => {
    setFilters((current) => ({ ...current, [kind]: [] }));
  };

  /**
   * 蛋组 / 性格（2026-12-09 标注）：**照背包页的维度写法**——
   * 选项带计数、四列自动换行、居中；不再用横向滚动的 FilterOptionRow。
   */
  const filterDimensions = [
    {
      id: 'nature',
      label: '性格',
      options: [],
      selected: filters.natures,
      onToggle: () => undefined,
      onClear: () => clearTag('natures'),
      hideClear: true,
      // 2026-12-09 标注：性格面板与背包页共用同一份（八大性格 / 全选 / 全部性格 / 清除）
      content: (
        <NatureFilterPanel
          tags={natureTags}
          counts={facetCounts}
          selected={new Set(filters.natures.map((value) => `nature:${value}`))}
          onToggle={(tagId) => toggleTag('natures', tagId)}
          onToggleMany={(tags) => {
            const ids = tags.map((tag) => tag.id.split(':').slice(1).join(':'));
            setFilters((current) => ({
              ...current,
              natures: ids.every((id) => current.natures.includes(id))
                ? current.natures.filter((id) => !ids.includes(id))
                : [...new Set([...current.natures, ...ids])],
            }));
          }}
          onClear={() => clearTag('natures')}
          showAll={showAllNatures}
          onShowAllChange={setShowAllNatures}
          testId="market-nature-groups"
        />
      ),
    },
    {
      id: 'eggGroup',
      label: '蛋组',
      options: eggGroupTags.map((tag) => {
        const id = tag.id;
        const on = filters.eggGroups.includes(id.split(':').slice(1).join(':'));
        // 双组模式：已选满两个时，其余选项置灰（和背包页同一条规则）
        const limitReached = filters.eggGroupMode === 'dual' && filters.eggGroups.length >= 2 && !on;
        return {
          value: id,
          // 2026-12-09 标注：组别选项不显示数量
          label: tag.label,
          // 2026-12-09 标注：0 命中也允许点选，只保留双组上限
          disabled: limitReached,
        };
      }),
      selected: filters.eggGroups.map((value) => `eggGroup:${value}`),
      onToggle: (tagId: string) => toggleTag('eggGroups', tagId),
      onClear: () => clearTag('eggGroups'),
      actionsRow: (
        <EggGroupModeActions
          mode={filters.eggGroupMode ?? 'multi'}
          onModeChange={(mode) => setFilters((current) => ({ ...current, eggGroupMode: mode }))}
          onClear={() => clearTag('eggGroups')}
          selectedCount={filters.eggGroups.length}
        />
      ),
      // 2026-12-09 标注：组别选项铺满格宽，减少两侧留白
      columns: 4 as const,
      hideClear: true,
    },
  ];

  const filterBody = (
    <>
      {/* 2026-12-09 标注：与背包页同一个容器写法（flex 行内、瓦片不拉满整行） */}
      <div className="relative flex min-w-0 flex-nowrap items-center gap-1" data-testid="market-primary-filters">
        <FilterAccordion inline centered panelPortal dimensions={filterDimensions} />
      </div>
      {/* 2026-12-08 晚实拍修正：绿窝开关从性格 popover 移出，不再依赖展开面板
          （popover 会被 filterBody 内容盖住）。现作为体型行的行尾 trailing，testid 保持不变。 */}
      <div className="mt-1 space-y-0.5">
        <FilterOptionRow
          kind="body"
          label="体型:"
          tags={bodyTags}
          selected={selectedTagIds}
          counts={facetCounts}
          onToggle={(tagId) => toggleTag('bodies', tagId)}
          onClear={() => clearTag('bodies')}
          testIdPrefix="market-body"
          selectedTone="outline"
          disableZeroCount={false}
          trailing={
            <button
              type="button"
              aria-pressed={filters.greenNest}
              data-testid="market-filter-green-nest"
              onClick={() => setFilters((current) => ({ ...current, greenNest: !current.greenNest }))}
              className={`ml-1 inline-flex shrink-0 min-h-[26px] items-center gap-1 rounded-md border px-2 text-[10.5px] ${
                filters.greenNest
                  ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700'
                  : 'border-slate-200 bg-white text-slate-500'
              }`}
            >
              <img src={GREEN_NEST_ICON} alt="绿窝" className="size-3.5 object-contain" />
              绿窝
            </button>
          }
        />
        <FilterOptionRow
          kind="voice"
          label="声音:"
          tags={voiceTags}
          selected={selectedTagIds}
          counts={facetCounts}
          onToggle={(tagId) => toggleTag('voices', tagId)}
          onClear={() => clearTag('voices')}
          testIdPrefix="market-voice"
          selectedTone="outline"
          disableZeroCount={false}
          trailing={
            <span data-testid="market-uncollected-slot" className="ml-1 inline-flex shrink-0 items-center">
              {chip('未收集', uncollectedOnly, () => setUncollectedOnly((v) => !v), 'market-filter-uncollected')}
            </span>
          }
        />
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-1" data-testid="market-filter-price">
        <span className="w-7 shrink-0 text-[9px] text-black">价格</span>
        <input
          type="number"
          min={PRICE_MIN}
          max={PRICE_MAX}
          inputMode="numeric"
          aria-label="最低价格"
          data-testid="market-price-min"
          value={filters.minPrice}
          onChange={(event) => setFilters((current) => ({ ...current, minPrice: event.target.value }))}
          className="min-h-[26px] w-14 rounded border border-slate-200 px-1 text-[10.5px] tabular-nums"
        />
        <span className="text-[10px] text-slate-400">–</span>
        <input
          type="number"
          min={PRICE_MIN}
          max={PRICE_MAX}
          inputMode="numeric"
          aria-label="最高价格"
          data-testid="market-price-max"
          value={filters.maxPrice}
          onChange={(event) => setFilters((current) => ({ ...current, maxPrice: event.target.value }))}
          className="min-h-[26px] w-14 rounded border border-slate-200 px-1 text-[10.5px] tabular-nums"
        />
        <span className="text-[10px] text-black">积分</span>
      </div>
    </>
  );

  /**
   * 主按钮与标题（2026-12-08 用户标注）：只看 `listed`。
   * 以前写成 `!listed || current == null`，listed 但没价时主按钮是「上架」、
   * 下架按钮又只看 listed，于是「上架」和「下架」同时出现。
   * 2026-12-09 标注：价格浮窗标题统一写「蛋详情」（内容已不只是价格），按钮仍是「保存 / 上架」。
   */
  const sheetTitle =
    sheet?.kind === 'buy' ? '确认购买' : sheet?.kind === 'price' ? '蛋详情' : '';
  const sheetOkText =
    sheet?.kind === 'buy'
      ? '确认购买'
      : sheet?.kind === 'price'
        ? sheet.egg.listed
          ? '保存'
          : '上架'
        : '';
  /** 悬浮窗小卡上的奖牌（2026-12-08 用户要求：不再写「大块头 · 婉转声」文字） */
  const sheetBodyIcon = sheet?.kind === 'price' ? bodyMedalIconByLabel(sheet.egg.body) : null;
  const sheetVoiceIcon = sheet?.kind === 'price' ? voiceMedalIconByLabel(sheet.egg.voice) : null;
  /** 改价浮窗 / 订单浮窗的蛋重百分比（2026-12-10 修正）；查不到物种或没 eggSize 就是 null，不显示百分比行。 */
  const sheetWeightPercent = sheet?.kind === 'price' ? eggPercentsOf(sheet.egg) : null;
  const orderSheetRowForEgg = orderSheet
    ? myOrders.find(({ order }) => order.id === orderSheet.id)
    : undefined;
  const orderWeightPercent = orderSheetRowForEgg?.egg ? eggPercentsOf(orderSheetRowForEgg.egg) : null;
  /** 蛋详情里的实际父母：复用家园配窝卡（带个体三维），没有亲本记录时才写「未记录」 */
  const sheetParentCards: Array<{ key: string; pet: PairCardPet }> = [];
  if (sheet?.kind === 'price') {
    const parents = sheet.egg.parents;
    const pushParent = (parent: NonNullable<typeof parents>['mother'], gender: '母' | '公') => {
      if (!parent) return;
      const voiceDb = parent.voice === '婉转声' ? 100 : parent.voice === '粗嗓门' ? -100 : null;
      sheetParentCards.push({
        key: `${gender}-${parent.id || parent.name}`,
        pet: {
          key: parent.id || parent.name,
          gameId: parent.gameId ?? null,
          name: parent.name,
          gender,
          nature: parent.nature,
          medalBody: parent.body || null,
          voiceDb,
          individualBonuses: parent.individualBonuses,
        },
      });
    };
    pushParent(parents?.mother, '母');
    for (const father of parents?.fathers ?? []) pushParent(father, '公');
  }

  /** 集市积分与签到：横屏时进右侧筛选列，竖屏仍在最上面一行。 */
  const balanceRow = (
    <div className={sideMode ? 'flex flex-col items-stretch gap-1.5' : embedded ? 'flex items-center justify-between gap-2' : 'mt-1 flex items-center justify-between gap-2'}>
      <span
        data-testid="market-balance"
        data-tour="market-balance"
        className={`rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] tabular-nums text-emerald-700 ${sideMode ? 'text-center' : ''}`}
      >
        {`可用 ${available ?? '—'} · 结算中 ${settling ?? '—'}`}
      </span>
      <Button
        size="sm"
        variant={signed ? 'secondary' : 'primary'}
        data-testid="market-signin"
        disabled={!loggedIn || signed || actionBusy}
        title={!loggedIn ? '登录后签到' : undefined}
        className={sideMode ? 'w-full' : undefined}
        onClick={() => {
          if (!actions) {
            setError('登录后才能签到');
            return;
          }
          perform(() => actions.signIn(), `已签到：+${SIGN_IN_POINTS} 分`);
        }}
      >
        {!loggedIn ? '签到' : signed ? '今日已签' : actionBusy ? '签到中' : `签到 +${SIGN_IN_POINTS}`}
      </Button>
    </div>
  );

  const marketFilterToggle = (
    <button
      type="button"
      aria-expanded={filtersOpen}
      data-testid="market-filters-toggle"
      onClick={() => setFiltersOpen((open) => !open)}
      className="min-h-[30px] shrink-0 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 text-[10.5px] text-slate-600"
    >
      筛选{selectedFilterCount > 0 ? `（${selectedFilterCount}）` : ''} {filtersOpen ? '▲' : '▼'}
    </button>
  );
  const marketFilterReset = (
    <button
      type="button"
      data-testid="market-filters-reset"
      onClick={clearBrowseFilters}
      className="min-h-[30px] shrink-0 whitespace-nowrap rounded-md border border-red-200 bg-red-50 px-2 text-[10.5px] font-medium text-red-600 transition hover:bg-red-100"
    >
      重置{selectedFilterCount > 0 ? `（${selectedFilterCount}）` : ''}
    </button>
  );
  const marketSortMenu = (
    <div className="relative shrink-0" data-testid="market-sort-menu">
      <button
        type="button"
        aria-expanded={sortOpen}
        data-testid="market-sort-toggle"
        onClick={() => setSortOpen((open) => !open)}
        className="flex min-h-[30px] items-center gap-0.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 text-[10.5px] text-slate-600"
      >
        排序 {sortOpen ? '▲' : '▼'}
      </button>
      {sortOpen ? (
        <div
          className={`absolute ${sideMode ? 'left-0' : 'right-0'} top-full z-30 mt-1 w-28 rounded-lg border border-slate-200 bg-white p-1 shadow-lg`}
          data-testid="market-sort-popover"
        >
          {SORTS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={sort === item.id}
              data-testid={item.testId}
              onClick={() => { setSort(item.id); setSortOpen(false); }}
              className={`flex min-h-[28px] w-full items-center justify-between rounded-md px-2 text-left text-[10.5px] ${
                sort === item.id ? 'bg-emerald-50 font-medium text-emerald-700' : 'text-slate-600'
              }`}
            >
              {item.label}
              {sort === item.id ? <span aria-hidden>✓</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
  const marketSortOrder = (
    <div
      className="flex shrink-0 items-center gap-0.5 rounded-lg bg-slate-100 p-0.5"
      data-testid="market-sort-order"
      role="group"
      aria-label="排序方向"
    >
      {([['asc', '正序', 'market-sort-asc'], ['desc', '倒序', 'market-sort-desc']] as const).map(
        ([value, label, testId]) => (
          <button
            key={value}
            type="button"
            aria-pressed={order === value}
            data-testid={testId}
            onClick={() => setOrder(value)}
            className={`flex min-h-6 min-w-0 items-center justify-center rounded-md px-1.5 text-[10.5px] ${order === value ? 'bg-white font-semibold text-emerald-700 shadow-sm' : 'text-slate-500'}`}
          >
            {label}
          </button>
        ),
      )}
    </div>
  );

  const marketSearchInput = (
    <SearchField
      label="搜索蛋名"
      value={filters.query}
      onValueChange={(query) => setFilters((current) => ({ ...current, query }))}
      placeholder="搜索蛋名"
      testId="market-search"
      className="[&_input]:text-left"
    />
  );

  const marketFiltersPanel = filtersOpen ? (
    <div
      className={
        sideMode
          ? 'space-y-1.5 rounded-xl border border-slate-200 bg-white p-2'
          : 'absolute left-0 right-0 top-full z-30 mt-1 max-h-[60vh] w-auto max-w-none space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-lg'
      }
      data-testid="market-filters"
    >
      {filterBody}
      {selectedFilterLabels.length > 0 ? (
        <p className="text-xs text-slate-500" data-testid="market-filters-selected">
          已选：{selectedFilterLabels.join('、')}
        </p>
      ) : null}
    </div>
  ) : null;

  const browseFiltersNode = (
    <div className={sideMode ? 'relative space-y-1.5' : 'relative mt-2 space-y-1.5'} data-testid="market-browse-filters">
      <div className={sideMode ? 'flex flex-col gap-1.5' : 'flex items-center gap-1.5'} data-testid="market-search-row">
        <div className={sideMode ? '' : 'min-w-0 flex-1'}>{marketSearchInput}</div>
        {sideMode ? (
          <>
            <div className="flex flex-wrap items-center gap-1">
              {marketFilterToggle}
              {marketFilterReset}
              {marketSortMenu}
            </div>
            {marketSortOrder}
          </>
        ) : (
          <>
            {marketFilterToggle}
            {marketFilterReset}
            {marketSortMenu}
            {marketSortOrder}
          </>
        )}
      </div>
      {marketFiltersPanel}
    </div>
  );

  const shelfServerBlocked = server?.unauthorized ? 'unauthorized' : server?.error ? 'error' : null;
  const shelfV4Node = (
    <ShelfV4
      data={data}
      eggs={eggs}
      me={me}
      now={now}
      busy={actionBusy}
      actions={actions}
      onChange={onChange}
      onToggleListed={onToggleListed}
      onGoOrders={onGoOrders ?? (() => setTab('orders'))}
      onGoStock={onGoStock}
      serverBlocked={shelfServerBlocked}
      onRefreshServer={server?.onRetry}
      view={shelfV4View}
      onViewChange={setShelfV4View}
      searchQuery={shelfV4Query}
      onSearchQueryChange={setShelfV4Query}
      warehouseFilter={shelfV4Filter}
      onWarehouseFilterChange={setShelfV4Filter}
    />
  );
  const panelNode = tab === 'browse'
    ? browsePanel
    : tab === 'mine'
      ? (shelfV4 ? shelfV4Node : minePanel)
      : ordersPanel;
  const sideContent = tab === 'browse'
    ? <>{balanceRow}{browseFiltersNode}</>
    : tab === 'mine'
      ? (shelfV4 ? null : shelfControls)
      : orderControls;
  const showSide = sideMode && sideContent != null;
  const activeOrderRow = orderSheetRowForEgg;
  const activeOrder = activeOrderRow?.order;
  const activeOrderSide: 'buy' | 'sell' = activeOrder && activeOrder.buyerAccountId === me ? 'buy' : 'sell';
  const activeOrderProgress = activeOrder ? orderProgressOf(activeOrder, activeOrderSide, now) : null;
  const activeOrderStatusText = activeOrder ? orderStatusTextOf(activeOrder, activeOrderSide, now) : '';
  const activeOrderFree = activeOrder ? isFreeOrder(activeOrder) : false;
  const activeOrderDisputedOpen = activeOrder?.dispute?.status === 'open';
  const activeOrderCanShip = !!actions && !!activeOrder && activeOrderSide === 'sell' &&
    activeOrder.status === 'placed' && !activeOrderDisputedOpen;
  const activeOrderCanConfirm = !!actions && !!activeOrder && activeOrderSide === 'buy' &&
    activeOrder.status === 'delivered' && !activeOrderDisputedOpen;
  const activeOrderCanCancel = !!actions && !!activeOrder && !activeOrderDisputedOpen &&
    (activeOrderSide === 'buy'
      ? activeOrder.status === 'placed'
      : activeOrder.status === 'placed' || activeOrder.status === 'delivered');

  const p1Active = buyerP1 && tab === 'browse';
  const marketHeader = embedded ? null : (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <h2 className="text-[17px] font-semibold leading-6 text-slate-900">集市</h2>
        <p className="text-[11px] leading-4 text-slate-500">全服 · 不分组 · 只做上架与购买</p>
      </div>
    </div>
  );
  const serverNotices = (
    <>
      {server?.unauthorized ? (
        <p data-testid="market-login-hint" className="mt-2 rounded-lg bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
          登录后才能同步集市与积分；下面是本机演示数据。
        </p>
      ) : null}
      {server?.loading ? (
        <p data-testid="market-loading" className="mt-2 text-[11px] text-slate-500">正在读取集市…</p>
      ) : null}
      {server?.error ? (
        <div role="alert" data-testid="market-server-error" className="mt-2 flex items-center justify-between rounded-lg bg-rose-50 px-2 py-1 text-[11px] text-rose-700">
          <span>集市读取失败：{server.error}</span>
          {server.onRetry ? (
            <Button size="sm" variant="text" onClick={server.onRetry}>重试</Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
  const marketTabs = embedded ? null : (
    <div className="mt-2 flex gap-1.5" role="tablist" aria-label="集市分区">
      {TABS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          data-testid={item.testId}
          onClick={() => {
            setTab(item.id);
            setError('');
            setNotice('');
          }}
          className={`min-h-[30px] flex-1 rounded-lg border px-1 text-[12px] ${
            tab === item.id
              ? 'border-emerald-200 bg-emerald-50 font-semibold text-emerald-700'
              : 'border-transparent bg-slate-100 text-slate-500'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
  const buyerP1Node = buyerP1 ? (
    <div key="market-buyer-p1" style={{ display: p1Active ? 'contents' : 'none' }}>
      <MarketBuyerP1
        data={data}
        eggs={eggs}
        me={me}
        now={now}
        available={available}
        settling={settling}
        signed={signed}
        loggedIn={loggedIn}
        busy={actionBusy}
        actions={actions ? { buy: actions.buy, signIn: actions.signIn } : undefined}
      />
    </div>
  ) : null;

  return (
    <section
      className={embedded ? 'flex min-w-0 flex-col' : CARD}
      data-testid="market-page"
      data-embedded={embedded ? 'true' : undefined}
    >
      {marketHeader}
      {!buyerP1 && !sideMode && tab === 'browse' ? balanceRow : null}
      {serverNotices}
      {marketTabs}
      {buyerP1Node}
      {p1Active ? null : (
        <>

      {!sideMode && tab === 'browse' ? browseFiltersNode : null}

      {error && !sheet ? (
        <p role="alert" className="mt-2 text-xs text-rose-600">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="mt-2 text-xs text-emerald-700">
          {notice}
        </p>
      ) : null}
      {showSide ? (
        <div
          className="market-landscape-shell"
          data-collapsed={sideCollapsed ? 'true' : 'false'}
          data-testid="market-landscape"
        >
          <div className="market-main min-w-0" data-testid="market-main">
            {panelNode}
          </div>
          <aside
            ref={sideFiltersRef}
            className="sp-panel market-side-filters"
            data-side="right"
            data-open={sideCollapsed ? 'false' : 'true'}
            data-testid="market-side-filters"
          >
            {sideContent}
          </aside>
        </div>
      ) : (
        <div className="mt-2">{panelNode}</div>
      )}

      {sheet ? (
        <ModalSurface
          open
          title={sheetTitle}
          onClose={() => setSheet(null)}
          footer={
            sheet.kind === 'buy' ? (
              <Button size="sm" className="w-full" data-testid="market-sheet-ok" disabled={actionBusy} onClick={confirmSheet}>
                {sheetOkText}
              </Button>
            ) : undefined
          }
        >
          <div className="flex flex-col gap-2 p-3">
            {sheet.kind === 'buy' ? (
              <p className="text-[11px] text-slate-500">{`${sheet.name} · ${sheet.sellerName}`}</p>
            ) : (
              <>
                <div className="flex items-start gap-2">
                {/* 2026-12-08 标注：复用外侧蛋卡，价格行放卡片右侧 */}
                <div className="w-[95px] shrink-0 rounded-xl border border-slate-200 bg-white px-1 pb-1 pt-1 text-center">
                  <header className="flex items-start justify-between gap-1">
                    <span className="rounded bg-emerald-50 px-1 text-[9px] leading-[13px] text-emerald-700">
                      {/* 2026-12-08 标注：状态与外侧卡同一份（listingStatusText），不再只看 listed */}
                      {listingStatusText(data, sheet.egg)}
                    </span>
                    {/* 2026-12-08 标注：右侧竖排——性格在上，体型 / 声音奖牌（icon 16）在下 */}
                    <span className="flex shrink-0 flex-col items-end gap-0.5">
                      <span className="max-w-[3.6rem] truncate text-[9px] leading-[13px] text-slate-500">
                        {sheet.egg.nature || '—'}
                      </span>
                      {sheetBodyIcon || sheetVoiceIcon ? (
                        <span className="flex items-center gap-[1px]" data-testid="market-sheet-medals">
                          {sheetBodyIcon ? (
                            <img src={sheetBodyIcon} alt={sheet.egg.body} title={sheet.egg.body} className="size-4 object-contain" />
                          ) : null}
                          {sheetVoiceIcon ? (
                            <img src={sheetVoiceIcon} alt={sheet.egg.voice} title={sheet.egg.voice} className="size-4 object-contain" />
                          ) : null}
                        </span>
                      ) : null}
                    </span>
                  </header>
                  <div className="flex items-center justify-center py-0.5">
                    <EggArt
                      eggGameId={sheet.egg.eggGameId}
                      name={nameOf(sheet.egg.eggGameId)}
                      size={43}
                      kind={sheet.egg.kind}
                      itemConfId={sheet.egg.itemConfId}
                    />
                  </div>
                  <strong className="block truncate text-[10.5px] leading-[13px] text-slate-800">
                    {nameOf(sheet.egg.eggGameId)}
                  </strong>
                  <span className="mt-0.5 block truncate text-[10.5px] leading-[13px] text-slate-600">
                    {sheet.current != null ? `${sheet.current} 积分` : '未定价'}
                  </span>
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  {/* 2026-12-09 标注：价格行上方先摆蛋详情四项（尺寸 / 重量 / 声音 / 获取时间） */}
                  <EggFacts
                    heightCm={sheet.egg.heightCm}
                    weightGrams={sheet.egg.weightGrams}
                    weightPercent={sheetWeightPercent}
                    voice={sheet.egg.voice}
                    voiceDb={eggDetails?.[sheet.egg.id]?.voiceDb}
                    obtainedAt={sheet.egg.obtainedAt}
                    lastConfirmedAt={sheet.egg.lastConfirmedAt}
                    blockTestId="market-sheet-facts"
                    obtainedTestId="market-sheet-obtained"
                  />
                  {/* 2026-12-08 标注：提示文字在上，价格+输入一行，按钮在下 */}
                  {sheet.egg.listed && sheet.current != null ? (
                    <p className="text-[10px] text-slate-500">改了立刻生效；已有人下单后不能改。</p>
                  ) : (
                    <p className="text-[10px] text-slate-500">必须填 1~999；没填价格不会上架。</p>
                  )}
                  <div className="flex items-center gap-0.5">
                    <span className="shrink-0 text-[11px] text-slate-600">价格</span>
                    <input
                      type="number"
                      min={PRICE_MIN}
                      max={PRICE_MAX}
                      inputMode="numeric"
                      maxLength={8}
                      aria-label="价格"
                      data-testid="market-price-input"
                      value={price}
                      onChange={(event) => setPriceText(event.target.value)}
                      className="min-h-[32px] w-[72px] shrink-0 rounded-lg border border-slate-200 px-2 text-sm tabular-nums text-slate-700 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-100"
                    />
                    <span className="shrink-0 pl-0.5 text-[10px] text-slate-400">积分</span>
                  </div>
                </div>
              </div>
              {/* 2026-12-10：浮窗上方的详情块（标题 + dl）整块删除；父母与「查看详情」挪到蛋卡下方 */}
              <div
                className="flex flex-wrap items-stretch justify-center gap-1.5"
                data-testid="market-sheet-parents"
              >
                {sheetParentCards.length > 0 ? (
                  sheetParentCards.map(({ key, pet }) => (
                    <div key={key} className="w-[10rem] max-w-full">
                      <PairingPetCard
                        pet={pet}
                        collectedGroupIds={NO_COLLECTED_GROUPS}
                        home
                        testId="market-sheet-parent-card"
                      />
                    </div>
                  ))
                ) : (
                  <p className="truncate text-[10px] leading-4 text-slate-500">父母：未记录</p>
                )}
              </div>
              {onOpenEggDetail ? (
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="secondary"
                    data-testid="market-sheet-view-detail"
                    onClick={() => {
                      onOpenEggDetail(sheet.egg);
                      setSheet(null);
                    }}
                  >
                    查看详情
                  </Button>
                </div>
              ) : null}
              </>
            )}
            {sheet.kind === 'price' ? (
              /* 2026-12-08 标注：按钮单独一行在蛋卡下方，右侧是取消 */
              <div className="flex w-full gap-1" data-testid="market-sheet-acts">
                {sheet.egg.listed ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="flex-1"
                    data-testid="market-unlist"
                    disabled={actionBusy}
                    onClick={() => { void toggleListed(sheet.egg); }}
                  >
                    下架
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="secondary"
                  className="flex-1"
                  data-testid="market-sheet-cancel"
                  onClick={() => setSheet(null)}
                >
                  取消
                </Button>
                <Button
                  size="sm"
                  className="flex-1"
                  data-testid="market-sheet-ok"
                  disabled={actionBusy}
                  onClick={confirmSheet}
                >
                  {sheetOkText}
                </Button>
              </div>
            ) : null}
            {sheet.kind === 'price' && (!sheet.egg.listed || sheet.current == null) ? (
              <p className="text-[10px] text-slate-500">必须填 1~999；没填价格不会上架。</p>
            ) : null}
            {sheet.kind === 'buy' ? (
              <p data-testid="market-buy-delivery-note" className="text-[10px] text-slate-500">
                {`下单后结算中 ${sheet.price} 分；72 小时内卖家未发货会自动取消并全额退款；发货后 48 小时自动确认收货。`}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-xs text-rose-600">
                {error}
              </p>
            ) : null}
          </div>
        </ModalSurface>
      ) : null}

      {orderSheet && activeOrderRow && activeOrder && activeOrderProgress ? (
        <ModalSurface
          open
          title="订单"
          onClose={() => setOrderSheet(null)}
          testId="market-order-dialog"
          footer={
            <div className="flex w-full flex-wrap gap-2">
              {activeOrderCanShip ? (
                <Button
                  size="sm"
                  className="flex-1"
                  data-testid="market-ship-order"
                  disabled={actionBusy}
                  onClick={() => {
                    setOrderSheet(null);
                    perform(() => actions!.ship(activeOrder.id), '已交付，等买家确认收货。');
                  }}
                >
                  已交付
                </Button>
              ) : null}
              {activeOrderCanConfirm ? (
                <Button
                  size="sm"
                  className="flex-1"
                  data-testid="market-confirm-order"
                  disabled={actionBusy}
                  onClick={() => {
                    setOrderSheet(null);
                    perform(
                      () => actions!.confirm(activeOrder.id),
                      activeOrderFree ? '已确认收货，免费赠送已完成。' : '已确认收货，积分已结算给卖家。',
                    );
                  }}
                >
                  确认收货
                </Button>
              ) : null}
              {activeOrderCanCancel ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="flex-1"
                  data-testid="market-cancel-order"
                  disabled={actionBusy}
                  onClick={() => {
                    setOrderSheet(null);
                    perform(
                      () => actions!.cancel(activeOrder.id),
                      activeOrderFree ? '已撤单，已重新上架。' : `已撤单：${activeOrder.price} 分退回，已重新上架。`,
                    );
                  }}
                >
                  撤单
                </Button>
              ) : null}
              <Button size="sm" variant="secondary" className="flex-1" onClick={() => setOrderSheet(null)}>
                关闭
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-2 p-3 text-sm">
            <div className="flex items-start gap-2">
              {/* 2026-12-08 标注：左侧复用蛋卡，右侧时间只列已经发生的节点 */}
              <div className="relative flex h-[119px] w-[95px] shrink-0 flex-col rounded-xl border border-slate-200 bg-white px-1 pb-1 pt-1 text-center">
                <header className="flex items-start justify-between gap-1">
                  <span className="max-w-[4.4rem] truncate text-[9px] leading-[13px] text-slate-500">{activeOrderProgress.label}</span>
                  <span className="max-w-[4.4rem] truncate text-[9px] leading-[13px] text-slate-500">
                    {activeOrderRow.egg?.nature || '—'}
                  </span>
                </header>
                <span className="absolute right-0.5 top-[15px] z-10 flex flex-col items-end gap-0.5">
                  {activeOrderRow.egg && bodyMedalIconByLabel(activeOrderRow.egg.body) ? (
                    <img src={bodyMedalIconByLabel(activeOrderRow.egg.body) as string} alt={activeOrderRow.egg.body} className="size-3.5 object-contain" />
                  ) : null}
                  {activeOrderRow.egg && voiceMedalIconByLabel(activeOrderRow.egg.voice) ? (
                    <img src={voiceMedalIconByLabel(activeOrderRow.egg.voice) as string} alt={activeOrderRow.egg.voice} className="size-3.5 object-contain" />
                  ) : null}
                </span>
                <div className="flex flex-1 items-center justify-center">
                  {activeOrderRow.egg ? (
                    <EggArt
                      eggGameId={activeOrderRow.egg.eggGameId}
                      name={nameOf(activeOrderRow.egg.eggGameId)}
                      size={43}
                      kind={activeOrderRow.egg.kind}
                      itemConfId={activeOrderRow.egg.itemConfId}
                    />
                  ) : null}
                </div>
                <strong className="block truncate text-[10.5px] text-slate-800">
                  {activeOrderRow.egg ? nameOf(activeOrderRow.egg.eggGameId) : '蛋'}
                </strong>
                <span className="mt-0.5 block truncate text-[10.5px] leading-[13px] text-slate-600">
                  {activeOrderFree ? '免费送' : `${activeOrder.price} 积分`}
                </span>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                {/* 2026-12-09 标注：蛋详情（三格 + 获取时间）放到时间上方；蛋已删就不占位 */}
                {activeOrderRow.egg ? (
                  <EggFacts
                    heightCm={activeOrderRow.egg.heightCm}
                    weightGrams={activeOrderRow.egg.weightGrams}
                    weightPercent={orderWeightPercent}
                    voice={activeOrderRow.egg.voice}
                    voiceDb={eggDetails?.[activeOrderRow.egg.id]?.voiceDb}
                    obtainedAt={activeOrderRow.egg.obtainedAt}
                    lastConfirmedAt={activeOrderRow.egg.lastConfirmedAt}
                    blockTestId="market-order-facts"
                    obtainedTestId="market-order-obtained"
                  />
                ) : null}
                <dl className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] leading-[16px]" data-testid="order-times">
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="shrink-0 text-slate-500">下单时间</dt>
                    <dd className="truncate tabular-nums text-slate-700">{timeTextOf(activeOrder.createdAt)}</dd>
                  </div>
                  {activeOrder.deliveredAt ? (
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="shrink-0 text-slate-500">交付时间</dt>
                      <dd className="truncate tabular-nums text-slate-700">{timeTextOf(activeOrder.deliveredAt)}</dd>
                    </div>
                  ) : null}
                  {activeOrder.confirmedAt ? (
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="shrink-0 text-slate-500">确认时间</dt>
                      <dd className="truncate tabular-nums text-slate-700">{timeTextOf(activeOrder.confirmedAt)}</dd>
                    </div>
                  ) : null}
                  {activeOrder.cancelledAt ? (
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="shrink-0 text-slate-500">取消时间</dt>
                      <dd className="truncate tabular-nums text-slate-700">{timeTextOf(activeOrder.cancelledAt)}</dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5" data-testid="market-order-progress">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`rounded px-1 text-[10px] font-medium leading-4 ${
                    activeOrderProgress.disputed ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                  }`}
                  data-testid="market-order-progress-label"
                >
                  {activeOrderStatusText}
                </span>
                {activeOrderProgress.deadlineText ? (
                  <span className="text-[10px] text-slate-600" data-testid="market-order-deadline">
                    {activeOrderProgress.deadlineText}
                  </span>
                ) : null}
                {activeOrderProgress.deadlineAt ? (
                  <span className="text-[10px] tabular-nums text-slate-600" data-testid="market-order-deadline-at">
                    {`截止 ${timeTextOf(activeOrderProgress.deadlineAt)}`}
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-[11px] leading-4 text-slate-700" data-testid="market-order-next">
                {activeOrderProgress.nextText}
              </p>
            </div>
            <MarketOrderExtras
              key={activeOrder.id}
              order={activeOrder}
              side={activeOrderSide}
              counterpartyUid={
                activeOrderSide === 'buy'
                  ? extractGameUid(activeOrderRow?.egg?.gameAccountKey)
                  : extractGameUid(activeOrder.buyerRole) ?? extractGameUid(activeOrder.buyerContact)
              }
              actions={actions}
            />
          </div>
        </ModalSurface>
      ) : null}
        </>
      )}
    </section>
  );
}
