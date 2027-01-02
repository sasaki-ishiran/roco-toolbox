import type { OnlineStatusPreview } from './onlineStatus';
import { authFetch } from './session';

/**
 * 集市 / 积分服务端接口（2026-12-08，S30 接线）。
 *
 * 契约来自 `functions/_lib/market/http.ts`：
 * - 全部要求登录态（`authFetch` 自动带 Bearer）；
 * - 成功：`{ ok:true, ... }`；失败：`{ ok:false, code, error, reason? }`；
 * - 上架资格不合格：HTTP 409 + `code=LISTING_BLOCKED` + `reason`（chuanwo / unlabeled / medal / unavailable）。
 *
 * 这里只做 HTTP 与错误形状，不判断业务规则；原因码文案由服务端 `error` 给出。
 */
export interface MarketListing {
  id: string;
  accountId: string;
  eggKey: string;
  eggSnapshot: unknown;
  price: number;
  /** 2026-12-23 升级：points = 积分出售（1..999），free = 0 积分免费赠送。旧数据缺省按 points。 */
  kind?: 'points' | 'free';
  /** 挂单说明（纯文本 ≤80，可空）。 */
  note?: string;
  status: 'active' | 'ordered' | 'sold' | 'cancelled';
  createdAt: number;
  updatedAt: number;
  sellerName: string | null;
  sellerStats?: SellerStatsView;
  sellerStatus?: SellerStatusView | null;
  priceStats?: PriceStatsView | null;
  /** 可选：该卖家游戏 UID 上次被查到的在线状态缓存（仅读缓存，不自动查上游）。 */
  lastOnlineStatus?: OnlineStatusPreview | null;
}

export type MarketOrderStatus = 'settling' | 'shipped' | 'completed' | 'cancelled';

export interface SellerStatsView {
  completedCount: number;
  ratedCount: number;
  goodCount: number;
  neutralCount: number;
  badCount: number;
  cancelledCount: number;
  freeGivenCount: number;
  /** 无评价为 null（UI 显示「新卖家 · 暂无评价」，不显示 0%）。 */
  goodRate: number | null;
}

export interface SellerStatusView {
  available: boolean;
  expiresAt: number | null;
  scheduleText: string;
  updatedAt: number;
}

export interface PriceStatsView {
  eggGameId: number;
  sampleCount: number;
  minPrice: number;
  maxPrice: number;
  medianPrice: number;
  lowSample: boolean;
  windowDays: number;
}

/** 2026-12-23 M3：需求到货/降价提醒（只含公开挂单摘要，不含卖家身份）。 */
export interface DemandAlertSummary {
  eggGameId: number;
  name: string;
  nature: string;
  body: string;
  voice: string;
  greenNest: boolean;
  note: string;
  kind: 'points' | 'free';
  price: number;
}

export interface DemandAlertView {
  id: string;
  demandId: string;
  listingId: string;
  eggGameId: number;
  eggName: string;
  price: number;
  priceBand: string;
  listingKind: 'points' | 'free';
  summary: DemandAlertSummary;
  listingStatus: string | null;
  createdAt: number;
}

export type MarketDisputeReason = 'not_received' | 'wrong_egg' | 'other';
export type MarketDisputeStatus = 'open' | 'resolved_refund' | 'resolved_release';

export interface DisputeView {
  reason: MarketDisputeReason;
  statement: string;
  status: MarketDisputeStatus;
  createdAt: number;
  resolvedAt: number | null;
  resolver: string | null;
  resolutionNote: string | null;
  openedBy: string;
}

export interface OrderNoteView {
  id: string;
  body: string;
  createdAt: number;
  authorSide: 'buy' | 'sell';
}

export interface SellerProfile {
  accountId: string;
  name: string | null;
  joinedAt: number | null;
  stats: SellerStatsView;
  status: SellerStatusView | null;
  activeListingCount: number;
  recentRatings: { rating: 'good' | 'neutral' | 'bad'; note: string; createdAt: number }[];
}

export interface MarketOrderView {
  id: string;
  listingId: string;
  buyerAccountId: string;
  sellerAccountId: string;
  price: number;
  status: MarketOrderStatus;
  createdAt: number;
  shippedAt: number | null;
  remindCount: number;
  completedAt: number | null;
  cancelledAt: number | null;
  eggKey: string | null;
  eggSnapshot: unknown;
  listingStatus: string | null;
  buyerName: string | null;
  sellerName: string | null;
  side: 'buy' | 'sell';
  kind?: 'points' | 'free';
  listingNote?: string;
  buyerRole?: string;
  buyerContact?: string;
  buyerNote?: string;
  dispute?: DisputeView | null;
  notes?: OrderNoteView[];
  rated?: boolean;
}

export interface MarketPoints {
  available: number;
  settling: number;
}

export interface MarketLedgerEntry {
  id: string;
  delta: number;
  /** bot = 小阿布 QQ 群扣分 / 退分；reward = 积分奖励；online-status = 查游戏在线扣分。 */
  kind: 'signin' | 'buy' | 'sell' | 'refund' | 'initial' | 'bot' | 'reward' | 'online-status';
  refId: string | null;
  createdAt: number;
  /** 小阿布或积分奖励流水的现成文案（如「小阿布 · 生蛋了吗」「老用户过渡礼包」）。 */
  label?: string;
}

export class MarketApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** 仅上架资格：chuanwo / unlabeled / medal / unavailable。 */
    readonly reason?: string,
  ) {
    super(message);
    this.name = 'MarketApiError';
  }
}

const networkError = (): MarketApiError =>
  new MarketApiError(0, 'NETWORK', '网络连接失败，请重试');

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await authFetch(path, init);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    // authFetch 在 401 时清会话并抛「登录已失效」；网络层错误没有这句话。
    if (/登录|401|UNAUTHENTICATED/i.test(message)) {
      throw new MarketApiError(401, 'UNAUTHENTICATED', message || '请先登录');
    }
    throw networkError();
  }

  const text = await response.text().catch(() => '');
  let data: Record<string, unknown> | null = null;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const code = typeof data?.code === 'string' ? data.code : `HTTP_${response.status}`;
    const message = typeof data?.error === 'string' ? data.error : `请求失败（${response.status}）`;
    const reason = typeof data?.reason === 'string' ? data.reason : undefined;
    if (response.status === 401) {
      throw new MarketApiError(401, 'UNAUTHENTICATED', message, reason);
    }
    throw new MarketApiError(response.status, code, message, reason);
  }
  if (!data || data.ok !== true) {
    throw new MarketApiError(502, 'INVALID_RESPONSE', '服务返回格式不正确，请刷新重试');
  }
  return data as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

/** GET /api/market/listings（全服在售，含自己） */
export async function fetchMarketListings(): Promise<MarketListing[]> {
  const data = await request<{ listings: MarketListing[] }>('/api/market/listings');
  return Array.isArray(data.listings) ? data.listings : [];
}

/** POST /api/market/listings：上架；`eggSnapshot` 必须带 chuanwo/labelSource/body/voice 等资格字段。 */
export async function createMarketListing(input: {
  eggKey: string;
  eggSnapshot: unknown;
  price?: number;
  kind?: 'points' | 'free';
  note?: string;
}): Promise<MarketListing> {
  const data = await request<{ listing: MarketListing }>('/api/market/listings', json('POST', input));
  return data.listing;
}

/** PATCH /api/market/listings/:id：改价 / 改挂单说明（免费单不能改价）。 */
export async function updateMarketListing(
  listingId: string,
  patch: { price?: number; note?: string },
): Promise<MarketListing> {
  const data = await request<{ listing: MarketListing }>(
    `/api/market/listings/${encodeURIComponent(listingId)}`,
    json('PATCH', patch),
  );
  return data.listing;
}

/** PATCH /api/market/listings/:id：改价。 */
export async function updateMarketListingPrice(listingId: string, price: number): Promise<MarketListing> {
  const data = await request<{ listing: MarketListing }>(
    `/api/market/listings/${encodeURIComponent(listingId)}`,
    json('PATCH', { price }),
  );
  return data.listing;
}

/** DELETE /api/market/listings/:id：下架。 */
export async function deleteMarketListing(listingId: string): Promise<MarketListing> {
  const data = await request<{ listing: MarketListing }>(
    `/api/market/listings/${encodeURIComponent(listingId)}`,
    json('DELETE'),
  );
  return data.listing;
}

/** GET /api/market/orders：我的买 / 卖两侧订单。 */
export async function fetchMarketOrders(): Promise<MarketOrderView[]> {
  const data = await request<{ orders: MarketOrderView[] }>('/api/market/orders');
  return Array.isArray(data.orders) ? data.orders : [];
}

/** POST /api/market/orders：下单，进入 settling。 */
export interface OrderDeliveryInfo {
  buyerRole: string;
  buyerContact?: string;
  buyerNote?: string;
}

export async function createMarketOrder(
  listingId: string,
  delivery?: OrderDeliveryInfo,
): Promise<{ order: MarketOrderView; points: MarketPoints }> {
  return request<{ order: MarketOrderView; points: MarketPoints }>(
    '/api/market/orders',
    json('POST', { listingId, ...(delivery ?? {}) }),
  );
}

/** POST /api/market/orders/:id/ship：卖家发货。 */
export async function shipMarketOrder(orderId: string): Promise<MarketOrderView> {
  const data = await request<{ order: MarketOrderView }>(
    `/api/market/orders/${encodeURIComponent(orderId)}/ship`,
    json('POST'),
  );
  return data.order;
}

/** POST /api/market/orders/:id/confirm：买家确认收货（settling / shipped 都允许）。 */
export async function confirmMarketOrder(orderId: string): Promise<{ order: MarketOrderView; points: MarketPoints }> {
  return request<{ order: MarketOrderView; points: MarketPoints }>(
    `/api/market/orders/${encodeURIComponent(orderId)}/confirm`,
    json('POST'),
  );
}

/** POST /api/market/orders/:id/cancel：撤单 / 卖家取消。 */
export async function cancelMarketOrder(orderId: string): Promise<{ order: MarketOrderView; points: MarketPoints }> {
  return request<{ order: MarketOrderView; points: MarketPoints }>(
    `/api/market/orders/${encodeURIComponent(orderId)}/cancel`,
    json('POST'),
  );
}

/** POST /api/market/orders/:id/rate：已完成付费单评价一次（好/一般/差 + ≤60 字）。 */
export async function rateMarketOrder(
  orderId: string,
  input: { rating: 'good' | 'neutral' | 'bad'; note?: string },
): Promise<{ rating: { rating: 'good' | 'neutral' | 'bad'; note: string; createdAt: number }; sellerStats: SellerStatsView }> {
  return request<{
    rating: { rating: 'good' | 'neutral' | 'bad'; note: string; createdAt: number };
    sellerStats: SellerStatsView;
  }>(`/api/market/orders/${encodeURIComponent(orderId)}/rate`, json('POST', input));
}

/** POST /api/market/orders/:id/dispute：买家在 shipped 阶段申诉（原因 + ≤200 字陈述）。 */
export async function openMarketDispute(
  orderId: string,
  input: { reason: MarketDisputeReason; statement?: string },
): Promise<{ order: MarketOrderView; dispute: DisputeView }> {
  return request<{ order: MarketOrderView; dispute: DisputeView }>(
    `/api/market/orders/${encodeURIComponent(orderId)}/dispute`,
    json('POST', input),
  );
}

/** POST /api/market/orders/:id/notes：卖家快捷交付备注（≤80 字，仅双方可见）。 */
export async function addMarketOrderNote(orderId: string, body: string): Promise<OrderNoteView> {
  const data = await request<{ note: OrderNoteView }>(
    `/api/market/orders/${encodeURIComponent(orderId)}/notes`,
    json('POST', { body }),
  );
  return data.note;
}

/** GET /api/market/sellers/:id：卖家公开名片（展示名 / 聚合统计 / 自报状态 / 匿名评价）。 */
export async function fetchSellerProfile(sellerId: string): Promise<SellerProfile> {
  const data = await request<{ seller: SellerProfile }>(
    `/api/market/sellers/${encodeURIComponent(sellerId)}`,
  );
  return data.seller;
}

/** POST /api/market/seller/status：卖家自报「现在可交付」（2h 过期）与常在时段。 */
export async function updateSellerStatus(input: {
  available?: boolean;
  scheduleText?: string;
}): Promise<SellerStatusView | null> {
  const data = await request<{ sellerStatus: SellerStatusView | null }>(
    '/api/market/seller/status',
    json('POST', input),
  );
  return data.sellerStatus;
}

/** GET /api/market/price-stats：近 30 天 completed 付费单按物种聚合（不含身份）。 */
export async function fetchMarketPriceStats(): Promise<PriceStatsView[]> {
  const data = await request<{ stats: PriceStatsView[] }>('/api/market/price-stats');
  return Array.isArray(data.stats) ? data.stats : [];
}

/** GET /api/market/demand-alerts：当前账号的到货/降价提醒（最近 20 条，公开挂单摘要）。 */
export async function fetchMarketDemandAlerts(): Promise<DemandAlertView[]> {
  const data = await request<{ alerts: DemandAlertView[] }>('/api/market/demand-alerts');
  return Array.isArray(data.alerts) ? data.alerts : [];
}

/** GET /api/points：可用 / 结算中。 */
export async function fetchMarketPoints(): Promise<MarketPoints> {
  const data = await request<{ points: MarketPoints }>('/api/points');
  return data.points && Number.isFinite(data.points.available) && Number.isFinite(data.points.settling)
    ? data.points
    : { available: 0, settling: 0 };
}

/** GET /api/points/ledger：积分流水（最近 100 条）。 */
export async function fetchMarketLedger(): Promise<MarketLedgerEntry[]> {
  const data = await request<{ ledger: MarketLedgerEntry[] }>('/api/points/ledger');
  return Array.isArray(data.ledger) ? data.ledger : [];
}

export interface SignInResult {
  signedIn: boolean;
  alreadySignedIn: boolean;
  pointsAwarded: number;
  day: string;
  points: MarketPoints;
}

/** POST /api/points/signin：每日签到 +50（同日幂等）。 */
export async function signInMarketPoints(): Promise<SignInResult> {
  return request<SignInResult>('/api/points/signin', json('POST'));
}
