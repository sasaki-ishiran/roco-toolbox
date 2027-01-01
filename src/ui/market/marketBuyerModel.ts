import { voiceMedalLabel } from '../../domain/petIcons';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import type { SellerStatsView } from '../../api/market';
import {
  activeOrderForEgg,
  isSold,
  marketEggs,
  nameOf,
  priceOf,
  sellerNameOf,
  type MarketData,
} from './marketModel';

/**
 * 集市买方体验 P1 的展示模型（2026-12-21，T-20261220-18）。
 *
 * 口径对齐已确认原型 `docs/prototypes/market-buyer-2026-12-20.html`（方案 §3.1 / H-01 / H-02）：
 * - 「在售 N 颗」= 该物种当前挂单总数（含自己的上架 / 已被下单，都会出现在同种切换条）；
 * - 起价 / 区间、主流性格、奖牌摘要、蛋重区间、放心买 / 绿窝 / 卖家数只统计当前可买 active；
 *   没有可买时退回全部挂单展示（不编数字）；
 * - 卖家的「在售 X 只」= 该卖家未被下单的挂单数（含自己的上架）。
 *
 * 纯函数、不改输入；组件只负责渲染与交互。
 */

export type BuyerStatus = 'active' | 'own' | 'ordered';
export type BuyerSort = 'recommend' | 'price' | 'new' | 'weight';

export const BUYER_SORTS: ReadonlyArray<{ id: BuyerSort; label: string }> = [
  { id: 'recommend', label: '推荐' },
  { id: 'price', label: '价格从低到高' },
  { id: 'new', label: '最新上架' },
  { id: 'weight', label: '蛋重从重到轻' },
];

/** 与精灵背包 `FilterOptionRow` 相同的固定档位标签（2026-12-21 返工，T-20261220-23）。 */
export const BUYER_BODY_OPTIONS = ['大块头', '小不点', '满体重', '零体重'] as const;
export const BUYER_VOICE_OPTIONS = ['婉转声', '粗嗓门', '+100', '-100'] as const;

export interface BuyerFilters {
  /** 物种筛选：eggGameId 的数值字符串（图鉴名可能重名，按 gameId 精确匹配）。 */
  species?: string[];
  natures: string[];
  bodies: string[];
  voices: string[];
  system: boolean;
  green: boolean;
  budget: boolean;
  /** 只看当前可买（active）挂单；计划收集匹配入口用，保证结果集合 = 卡上 N 只可买候选。 */
  activeOnly?: boolean;
}

export const emptyBuyerFilters = (): BuyerFilters => ({
  species: [],
  natures: [],
  bodies: [],
  voices: [],
  system: false,
  green: false,
  budget: false,
  activeOnly: false,
});

export interface BuyerRow {
  egg: WorkflowEgg;
  id: string;
  price: number;
  /** 图鉴物种名（`nameOf`）。 */
  species: string;
  eggGameId: number;
  nature: string;
  /** 卡面奖牌名（声音档位 +100/-100 归一为 婉转声/粗嗓门）。 */
  body: string;
  voice: string;
  system: boolean;
  green: boolean;
  status: BuyerStatus;
  /** 是否已有在途订单（与状态分开：自己的上架也可能被下单）。 */
  hasOrder: boolean;
  seller: string;
  weightGrams: number | null;
  listedAt: number;
}

const bodyLabelOf = (body: string | undefined): string =>
  !body || body === 'unknown' ? '' : body;

const voiceLabelOf = (voice: string | undefined): string =>
  !voice || voice === 'unknown' ? '' : voiceMedalLabel(voice);

/** 当前挂单（含自己的上架 / 已被下单；已成交 done 不再展示）。 */
export function buildBuyerRows(
  data: MarketData,
  eggs: readonly WorkflowEgg[],
  me: string,
): BuyerRow[] {
  const rows: BuyerRow[] = [];
  for (const egg of marketEggs(eggs, data)) {
    if (isSold(data, egg.id)) continue;
    const priced = priceOf(data, egg.id);
    if (!priced) continue;
    const own = Boolean(me) && egg.accountId === me;
    const hasOrder = activeOrderForEgg(data, egg.id) != null;
    const status: BuyerStatus = own ? 'own' : hasOrder ? 'ordered' : 'active';
    rows.push({
      egg,
      id: egg.id,
      price: priced.price,
      species: nameOf(egg.eggGameId),
      eggGameId: egg.eggGameId,
      nature: egg.nature ?? '',
      body: bodyLabelOf(egg.body),
      voice: voiceLabelOf(egg.voice),
      system: egg.labelSource === 'system',
      green: egg.greenNest === true,
      status,
      hasOrder,
      seller: sellerNameOf(egg, me),
      weightGrams: typeof egg.weightGrams === 'number' && Number.isFinite(egg.weightGrams) ? egg.weightGrams : null,
      listedAt: priced.at,
    });
  }
  return rows;
}

/** 搜索：物种 / 性格 / 卖家（大小写不敏感，包含匹配）。 */
export function matchesBuyerFilters(
  row: BuyerRow,
  filters: BuyerFilters,
  query: string,
  available: number | null,
): boolean {
  if (filters.activeOnly && row.status !== 'active') return false;
  if ((filters.species?.length ?? 0) > 0 && !filters.species!.includes(String(row.eggGameId))) {
    return false;
  }
  if (filters.natures.length > 0 && !filters.natures.includes(row.nature)) return false;
  if (filters.bodies.length > 0 && !filters.bodies.includes(row.body)) return false;
  // 声音筛选按蛋的原始档位（+100 / -100 / 婉转声 / 粗嗓门）匹配，与背包同口径；
  // 展示用 `row.voice` 仍归一成「婉转声 / 粗嗓门」。
  if (filters.voices.length > 0 && !filters.voices.includes(row.egg.voice)) return false;
  if (filters.system && !row.system) return false;
  if (filters.green && !row.green) return false;
  if (filters.budget && !(row.status === 'active' && available != null && row.price <= available)) return false;
  const q = query.trim().toLowerCase();
  if (q) {
    const hay = `${row.species} ${row.nature} ${row.seller}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export function hasActiveBuyerFilters(filters: BuyerFilters, query: string): boolean {
  return Boolean(
    query.trim() ||
    (filters.species?.length ?? 0) > 0 ||
    filters.activeOnly === true ||
    filters.natures.length ||
    filters.bodies.length ||
    filters.voices.length ||
    filters.system ||
    filters.green ||
    filters.budget,
  );
}

export function buyerFilterCount(filters: BuyerFilters): number {
  return (
    (filters.species?.length ?? 0) +
    (filters.activeOnly ? 1 : 0) +
    filters.natures.length +
    filters.bodies.length +
    filters.voices.length +
    (filters.system ? 1 : 0) +
    (filters.green ? 1 : 0) +
    (filters.budget ? 1 : 0)
  );
}

function dominant(values: readonly string[]): string | null {
  const counts = new Map<string, number>();
  let best: string | null = null;
  let bestCount = 0;
  for (const value of values) {
    if (!value) continue;
    const next = (counts.get(value) ?? 0) + 1;
    counts.set(value, next);
    if (next > bestCount) {
      best = value;
      bestCount = next;
    }
  }
  return best;
}

export interface BuyerGroup {
  species: string;
  rows: BuyerRow[];
  /** 该物种可买（active）挂单数。 */
  activeCount: number;
  /** 该物种当前挂单总数（含自己的上架 / 已被下单）；= 卡面「在售 N 颗」。 */
  count: number;
  eggGameId: number;
  minPrice: number | null;
  maxPrice: number | null;
  natures: Array<[string, number]>;
  naturesTop: Array<[string, number]>;
  naturesMore: number;
  body: string | null;
  voice: string | null;
  minWeight: number | null;
  maxWeight: number | null;
  latestAt: number;
  systemCount: number;
  greenCount: number;
  sellerCount: number;
}

function buildGroup(species: string, rows: BuyerRow[]): BuyerGroup {
  const active = rows.filter((row) => row.status === 'active');
  // 价格 / 性格 / 奖牌 / 蛋重 / 信任摘要统一按 base：有可买时只看可买，没有可买时退回全部挂单展示。
  const base = active.length > 0 ? active : rows;
  const prices = base.map((row) => row.price);
  const minPrice = prices.length > 0 ? Math.min(...prices) : null;
  const maxPrice = prices.length > 0 ? Math.max(...prices) : null;
  const natureCounts = new Map<string, number>();
  for (const row of base) {
    if (!row.nature) continue;
    natureCounts.set(row.nature, (natureCounts.get(row.nature) ?? 0) + 1);
  }
  const natures = [...natureCounts.entries()].sort((a, b) => b[1] - a[1]);
  const weights = base
    .map((row) => row.weightGrams)
    .filter((value): value is number => value != null);
  const latestAt = rows.reduce((max, row) => Math.max(max, row.listedAt), 0);
  const sellers = new Set(
    base.filter((row) => row.status !== 'own').map((row) => row.seller),
  );
  return {
    species,
    rows,
    activeCount: active.length,
    count: rows.length,
    eggGameId: rows[0]?.eggGameId ?? 0,
    minPrice,
    maxPrice,
    natures,
    naturesTop: natures.slice(0, 2),
    naturesMore: Math.max(0, natures.length - 2),
    body: dominant(base.map((row) => row.body)),
    voice: dominant(base.map((row) => row.voice)),
    minWeight: weights.length > 0 ? Math.min(...weights) : null,
    maxWeight: weights.length > 0 ? Math.max(...weights) : null,
    latestAt,
    systemCount: base.filter((row) => row.system).length,
    greenCount: base.filter((row) => row.green).length,
    sellerCount: sellers.size,
  };
}

function sortGroups(groups: BuyerGroup[], sort: BuyerSort): BuyerGroup[] {
  if (sort === 'recommend') return groups;
  const copy = [...groups];
  if (sort === 'price') {
    copy.sort((a, b) => (a.minPrice ?? Number.POSITIVE_INFINITY) - (b.minPrice ?? Number.POSITIVE_INFINITY));
  } else if (sort === 'new') {
    copy.sort((a, b) => b.latestAt - a.latestAt);
  } else if (sort === 'weight') {
    copy.sort((a, b) => (b.maxWeight ?? -1) - (a.maxWeight ?? -1));
  }
  return copy;
}

/** 过滤后的挂单 → 物种比较组（推荐排序保持首次出现顺序，与原型一致）。 */
export function buildBuyerGroups(rows: readonly BuyerRow[], sort: BuyerSort): BuyerGroup[] {
  const map = new Map<string, BuyerRow[]>();
  for (const row of rows) {
    const list = map.get(row.species);
    if (list) list.push(row);
    else map.set(row.species, [row]);
  }
  const groups: BuyerGroup[] = [];
  for (const [species, list] of map) groups.push(buildGroup(species, list));
  return sortGroups(groups, sort);
}

/** 结果摘要：共 N 种 · M 只在售 · 价格区间（价格区间只看可买）。 */
export function buyerSummaryText(groups: readonly BuyerGroup[], rows: readonly BuyerRow[]): string {
  if (rows.length === 0) return '共 0 种 · 0 只在售';
  const prices = rows.filter((row) => row.status === 'active').map((row) => row.price);
  let rangeText = '暂无同价可买';
  if (prices.length > 0) {
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    rangeText = min === max ? String(min) : `${min}–${max}`;
  }
  return `共 ${groups.length} 种 · ${rows.length} 只在售 · ${rangeText}${prices.length > 0 ? ' 分' : ''}`;
}

export function groupPriceRangeText(group: Pick<BuyerGroup, 'minPrice' | 'maxPrice'>): string {
  if (group.minPrice == null || group.maxPrice == null) return '暂无可买';
  if (group.minPrice === group.maxPrice) return `统一价 ${group.minPrice} 分`;
  return `区间 ${group.minPrice}–${group.maxPrice} 分`;
}

export function groupWeightText(group: Pick<BuyerGroup, 'minWeight' | 'maxWeight'>): string {
  if (group.minWeight == null || group.maxWeight == null) return '蛋重 未记录';
  const a = (group.minWeight / 1000).toFixed(2);
  const b = (group.maxWeight / 1000).toFixed(2);
  return `蛋重 ${a === b ? `${a} kg` : `${a}–${b} kg`}`;
}

const STATUS_RANK: Record<BuyerStatus, number> = { active: 0, own: 1, ordered: 2 };

/** 同种切换条：可买（价升）→ 自己的上架 → 已被下单。 */
export function siblingsOf(rows: readonly BuyerRow[], row: BuyerRow): BuyerRow[] {
  return rows
    .filter((item) => item.species === row.species)
    .slice()
    .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.price - b.price);
}

/** 同种其他可买（不含当前这只），价升。 */
export function otherActiveOf(rows: readonly BuyerRow[], row: BuyerRow): BuyerRow[] {
  return rows
    .filter((item) => item.species === row.species && item.status === 'active' && item.id !== row.id)
    .slice()
    .sort((a, b) => a.price - b.price);
}

/** 默认选中：该种可买最便宜的一只；没有可买就选全部里最便宜的（和原型 openGroup 一致）。 */
export function defaultPickOf(rows: readonly BuyerRow[], species: string): BuyerRow | null {
  const matched = rows.filter((row) => row.species === species);
  if (matched.length === 0) return null;
  const active = matched.filter((row) => row.status === 'active').sort((a, b) => a.price - b.price);
  if (active.length > 0) return active[0];
  return matched.slice().sort((a, b) => a.price - b.price)[0];
}

/** 卖家「在售 X 只」= 该卖家未被下单的挂单数（含自己的上架）。 */
export function sellerActiveCount(rows: readonly BuyerRow[], seller: string): number {
  return rows.filter((row) => row.seller === seller && !row.hasOrder).length;
}

/**
 * 2027-01-01 蛋详情定稿：卖家好评率摘要。
 * 无评价显示「新卖家 · 暂无评价」，不显示 0% 假数据；成交/在售摘要分开显示。
 */
export function sellerRateText(stats?: SellerStatsView | null): string {
  if (!stats || stats.ratedCount === 0) return '新卖家 · 暂无评价';
  return `好评率 ${stats.goodRate ?? 0}%`;
}

/** 72 小时截止时间：MM-DD HH:mm（本地时区，与原型样例格式一致）。 */
export function buyerDeadlineText(at: number): string {
  const date = new Date(at);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export const BUYER_DEADLINE_72H_MS = 72 * 60 * 60 * 1000;
