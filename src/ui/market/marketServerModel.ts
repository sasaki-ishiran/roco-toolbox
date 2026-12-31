import type {
  MarketLedgerEntry,
  MarketListing,
  MarketOrderView,
  MarketPoints,
} from '../../api/market';
import { MarketApiError } from '../../api/market';
import type { PointsEntry, MarketOrder } from '../../domain/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import type { MarketData } from './marketModel';

/** 一份服务端集市快照（列表 + 我的订单 + 积分 + 流水）。 */
export interface ServerMarketSnapshot {
  listings: MarketListing[];
  orders: MarketOrderView[];
  points: MarketPoints;
  ledger: MarketLedgerEntry[];
}

export const emptyServerMarket = (): ServerMarketSnapshot => ({
  listings: [],
  orders: [],
  points: { available: 0, settling: 0 },
  ledger: [],
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * 服务端上架记录里的 `eggSnapshot` 是客户端上架时上报的整颗蛋。
 * 这里只做形状校验；不合格的记录不渲染，避免把半截数据当蛋。
 */
export function serverEggOf(listing: MarketListing): WorkflowEgg | null {
  return serverEggFromSnapshot(listing.eggSnapshot, listing.eggKey, listing.accountId, listing.sellerName);
}

/** 进行中的订单：上架记录已不在 `/listings`，但仍需回填价格 / 快照。 */
const isOngoingOrderStatus = (status: MarketOrderView['status']): boolean =>
  status === 'settling' || status === 'shipped';

/** 上架记录 / 订单里的蛋快照 → 蛋；`eggKey` + 卖家账号由外层补。 */
export function serverEggFromSnapshot(
  snapshot: unknown,
  eggKey: string,
  accountId: string,
  sellerName?: string | null,
  listed = true,
): WorkflowEgg | null {
  const raw = snapshot;
  if (!isObject(raw)) return null;
  if (typeof raw.eggGameId !== 'number' || !Number.isSafeInteger(raw.eggGameId) || raw.eggGameId <= 0) return null;
  if (typeof raw.nature !== 'string') return null;
  return {
    ...(raw as unknown as WorkflowEgg),
    id: eggKey,
    accountId,
    accountName: sellerName ?? (typeof raw.accountName === 'string' ? raw.accountName : undefined),
    gameAccountKey: typeof raw.gameAccountKey === 'string' && raw.gameAccountKey
      ? raw.gameAccountKey
      : `market:${accountId}`,
    eggGameId: raw.eggGameId,
    nature: raw.nature,
    body: raw.body === '大块头' || raw.body === '小不点' || raw.body === '满体重' || raw.body === '零体重'
      ? raw.body
      : 'unknown',
    voice: raw.voice === '+100' || raw.voice === '-100' || raw.voice === '婉转声' || raw.voice === '粗嗓门'
      ? raw.voice
      : 'unknown',
    provenance: raw.provenance === 'self-bred' || raw.provenance === 'external' ? raw.provenance : 'unknown',
    confidence: raw.confidence === 'manual' || raw.confidence === 'system' ? raw.confidence : 'unknown',
    kind: raw.kind === 'shiny' || raw.kind === 'special' ? raw.kind : 'ordinary',
    status: 'available',
    listed,
    location: 'bag',
    labelSource: raw.labelSource === 'manual' || raw.labelSource === 'system' ? raw.labelSource : 'unknown',
  };
}

/**
 * 把服务端在售记录合并进蛋列表：同 id 用服务端快照（带卖家名 / 已上架），
 * 本地有、服务端没有的蛋原样保留（我的货架还要靠它们上架）。
 */
export function mergeServerEggs(
  local: readonly WorkflowEgg[],
  listings: readonly MarketListing[],
  orders: readonly MarketOrderView[] = [],
): WorkflowEgg[] {
  const patched = new Map<string, WorkflowEgg>();
  for (const listing of listings ?? []) {
    const egg = serverEggOf(listing);
    if (egg) patched.set(egg.id, egg);
  }
  // 已下单的上架记录不再出现在 /listings，但订单列表还要用它显示蛋名 / 蛋图。
  // 订单只补本地缺少的蛋：本地有同 id 时保留真实状态（尤其下架后不能被历史订单标回在售）。
  const localEggs = local ?? [];
  const localIds = new Set(localEggs.map((egg) => egg.id));
  const orderEggs = new Map<string, { egg: WorkflowEgg; ongoing: boolean }>();
  for (const order of orders ?? []) {
    const eggKey = order.eggKey;
    if (!eggKey || patched.has(eggKey) || localIds.has(eggKey)) continue;
    const ongoing = isOngoingOrderStatus(order.status);
    const existing = orderEggs.get(eggKey);
    if (existing?.ongoing && !ongoing) continue;
    const egg = serverEggFromSnapshot(
      order.eggSnapshot,
      eggKey,
      order.sellerAccountId,
      order.sellerName,
      ongoing,
    );
    if (egg) orderEggs.set(eggKey, { egg, ongoing });
  }
  for (const { egg } of orderEggs.values()) patched.set(egg.id, egg);
  const seen = new Set<string>();
  const result: WorkflowEgg[] = [];
  for (const egg of localEggs) {
    result.push(patched.get(egg.id) ?? egg);
    seen.add(egg.id);
  }
  for (const [id, egg] of patched) {
    if (!seen.has(id)) result.push(egg);
  }
  return result;
}

const ORDER_STATUS: Record<MarketOrderView['status'], MarketOrder['status']> = {
  settling: 'placed',
  shipped: 'delivered',
  completed: 'done',
  cancelled: 'cancelled',
};

export function serverOrderToDomain(order: MarketOrderView): MarketOrder {
  return {
    id: order.id,
    listingId: order.listingId,
    eggId: order.eggKey ?? '',
    sellerAccountId: order.sellerAccountId,
    buyerAccountId: order.buyerAccountId,
    price: order.price,
    status: ORDER_STATUS[order.status],
    createdAt: order.createdAt,
    ...(order.shippedAt ? { deliveredAt: order.shippedAt } : {}),
    ...(order.completedAt ? { confirmedAt: order.completedAt } : {}),
    ...(order.cancelledAt ? { cancelledAt: order.cancelledAt } : {}),
    ...(order.kind ? { kind: order.kind } : {}),
    listingNote: order.listingNote ?? '',
    buyerRole: order.buyerRole ?? '',
    buyerContact: order.buyerContact ?? '',
    buyerNote: order.buyerNote ?? '',
    dispute: order.dispute ?? null,
    notes: order.notes ?? [],
    rated: order.rated ?? false,
  };
}

const LEDGER_REASON: Record<MarketLedgerEntry['kind'], PointsEntry['reason']> = {
  initial: 'init',
  signin: 'sign-in',
  buy: 'buy',
  sell: 'sell',
  refund: 'refund',
  bot: 'bot-fee',
  reward: 'reward',
  'online-status': 'online-status',
};

export function serverLedgerToDomain(entry: MarketLedgerEntry, accountId: string): PointsEntry {
  return {
    id: entry.id,
    accountId,
    delta: entry.delta,
    reason: LEDGER_REASON[entry.kind] ?? 'init',
    at: entry.createdAt,
    ...(entry.refId ? { orderId: entry.refId } : {}),
    ...(typeof entry.label === 'string' && entry.label ? { label: entry.label } : {}),
  };
}

/** 服务端快照 → 现有页面用的 `MarketData`（价格 / 订单 / 流水 + 服务端余额）。 */
export function serverMarketData(snapshot: ServerMarketSnapshot, accountId: string): MarketData {
  const prices: MarketData['prices'] = {};
  for (const listing of snapshot.listings ?? []) {
    prices[listing.eggKey] = { price: listing.price, at: listing.createdAt };
  }
  // 上架记录进入 ordered 后不再出现在 GET /listings，但我的货架仍要知道它已被下单。
  // 只有进行中订单回填价格；已取消 / 已完成的历史订单不能把已下架的蛋标回在售。
  for (const order of snapshot.orders ?? []) {
    if (!order.eggKey || !isOngoingOrderStatus(order.status)) continue;
    if (prices[order.eggKey] != null) continue;
    prices[order.eggKey] = { price: order.price, at: order.createdAt };
  }
  return {
    prices,
    orders: (snapshot.orders ?? []).map(serverOrderToDomain),
    ledger: (snapshot.ledger ?? []).map((entry) => serverLedgerToDomain(entry, accountId)),
    points: snapshot.points && Number.isFinite(snapshot.points.available) && Number.isFinite(snapshot.points.settling)
      ? snapshot.points
      : { available: 0, settling: 0 },
    serverMode: true,
    syncedAt: Date.now(),
    listings: snapshot.listings ?? [],
  };
}

/** 服务端订单 → 红点口径：待发货（我是卖家、settling）+ 待确认收货（我是买家、settling/shipped）。 */
export function serverOrderBadgeOf(orders: readonly MarketOrderView[] | undefined, accountId: string): {
  toDeliver: number;
  toConfirm: number;
  total: number;
} {
  if (!accountId) return { toDeliver: 0, toConfirm: 0, total: 0 };
  let toDeliver = 0;
  let toConfirm = 0;
  for (const order of orders ?? []) {
    if (order.sellerAccountId === accountId && order.status === 'settling') toDeliver += 1;
    else if (order.buyerAccountId === accountId &&
      (order.status === 'settling' || order.status === 'shipped')) toConfirm += 1;
  }
  return { toDeliver, toConfirm, total: toDeliver + toConfirm };
}

/** 页面统一错误文案：401 直接提示登录，网络失败提示重试，其余用服务端原话。 */
export function marketErrorText(error: unknown): string {
  if (error instanceof MarketApiError) {
    if (error.status === 401) return '请先登录后再操作';
    if (error.status === 0) return error.message;
    return error.message || '操作失败，请稍后再试';
  }
  return error instanceof Error ? error.message : '操作失败，请稍后再试';
}
