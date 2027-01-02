/**
 * 集市服务端存储层（2026-12-07；2026-12-23 升级：免费赠送 / 交付信息 / 评价 / 争议 / 统计）。
 *
 * 状态机（2026-12-07 22:5x 用户拍板）：买家可在 settling 直接确认收货（settling → completed），
 * 卖家先发货则走 settling → shipped → completed；cancelled 只从 settling / shipped 进入。
 *
 * 0 积分免费赠送（2026-12-23 用户拍板）：kind='free' 的挂单 price=0，订单全链路（下单 / 发货 /
 * 确认 / 取消 / 72h 超时 / 48h 自动确认）**不写积分流水、不动 available / settling**；
 * 免费单不可评价、不计付费成交 / 好评率 / 成交价，完成只记 free_given_count。
 *
 * 一致性策略（见回执的「并发与一致性」）：
 * - 挂单占用用条件更新 + 唯一索引兜底：`WHERE status='active'`，同一挂单同时只能有一笔进行中订单；
 * - 钱与订单状态在同一个 `batch()`（D1 单事务）里，任一条失败整批回滚；
 * - 每个「只能发生一次」的动作都有一枚请求级 nonce 写进 `points_ledger.id`（付费）
 *   或 `market_order_effects.id`（免费 / 评价 / 争议裁定），后续写入以这枚 nonce 存在为条件，
 *   因此重复确认 / 重复撤单 / 重复裁定不会重复转账或重复计数；
 * - `points_accounts.available CHECK(available >= 0)` 兜住并发下的余额不足（整批回滚）。
 */
import { shanghaiDayKey } from '../../../src/domain/market';
import { listBlockedReason, type ListBlockedReason } from '../../../src/shared/eggStore';
import type { WorkflowEgg } from '../../../src/shared/eggWorkflow';
import {
  extractGameUid,
  loadCachedOnlineStatuses,
  type CachedOnlineStatusSummary,
} from '../onlineStatus';
import { newId } from '../util';
import { enqueueMarketEvent, marketEggName } from './events';
import { notifyDemandWatchesForListing } from './demandWatch';
import { grantWeeklyTradeReward } from '../pointsRewards';
import { consumeMarketFreeRateLimit, freeRateLimitMessage } from './freeGuard';

export const INITIAL_POINTS = 100;
export const SIGNIN_POINTS = 50;
export const PRICE_MIN = 1;
export const PRICE_MAX = 999;
/** 免费赠送：单账号同时最多 20 条 active 免费挂单；进行中免费单按买家 5 笔 / 卖家 20 笔分别限制。 */
export const FREE_LISTING_LIMIT = 20;
export const FREE_ORDER_BUYER_LIMIT = 5;
export const FREE_ORDER_SELLER_LIMIT = 20;
export const LISTING_NOTE_MAX = 80;
export const BUYER_ROLE_MAX = 30;
export const BUYER_CONTACT_MAX = 60;
export const BUYER_NOTE_MAX = 100;
export const RATING_NOTE_MAX = 60;
export const DISPUTE_STATEMENT_MAX = 200;
export const ORDER_NOTE_MAX = 80;
export const SCHEDULE_TEXT_MAX = 40;
export const SELLER_STATUS_TTL_MS = 2 * 3_600_000;
export const PRICE_WINDOW_DAYS = 30;
export const PRICE_WINDOW_MS = PRICE_WINDOW_DAYS * 24 * 3_600_000;

export type MarketListingKind = 'points' | 'free';
export type MarketRatingValue = 'good' | 'neutral' | 'bad';
export type MarketDisputeReason = 'not_received' | 'wrong_egg' | 'other';
export type MarketDisputeStatus = 'open' | 'resolved_refund' | 'resolved_release';

export const RATING_VALUES: readonly MarketRatingValue[] = ['good', 'neutral', 'bad'];
export const DISPUTE_REASONS: readonly MarketDisputeReason[] = ['not_received', 'wrong_egg', 'other'];

export type MarketErrorCode =
  | 'UNAUTHENTICATED'
  | 'INVALID_INPUT'
  | 'INVALID_PRICE'
  | 'NOT_FOUND'
  | 'LISTING_NOT_FOUND'
  | 'ORDER_NOT_FOUND'
  | 'NOT_LISTING_OWNER'
  | 'NOT_SELLER'
  | 'NOT_BUYER'
  | 'NOT_ORDER_PARTY'
  | 'CANNOT_BUY_OWN'
  | 'LISTING_NOT_ACTIVE'
  | 'LISTING_HAS_ORDER'
  | 'EGG_ALREADY_LISTED'
  | 'LISTING_BLOCKED'
  | 'LISTING_KIND_LOCKED'
  | 'FREE_LISTING_LIMIT'
  | 'FREE_ORDER_LIMIT'
  | 'FREE_RATE_LIMITED'
  | 'INSUFFICIENT_POINTS'
  /** 保留未用：2026-12-07 22:5x 起允许 settling 直接确认；S30 仍可识别该 code。 */
  | 'ORDER_NOT_SHIPPED'
  | 'ORDER_NOT_SHIPPABLE'
  | 'ORDER_COMPLETED'
  | 'ORDER_CANCELLED'
  | 'CANCEL_NOT_ALLOWED'
  | 'BUYER_ROLE_REQUIRED'
  | 'RATING_NOT_ALLOWED'
  | 'ALREADY_RATED'
  | 'DISPUTE_NOT_ALLOWED'
  | 'DISPUTE_OPEN'
  | 'DISPUTE_NOT_FOUND'
  | 'DISPUTE_ALREADY_RESOLVED'
  /** 账户数字与订单不一致（只可能是人为改库）；返回 500，让管理员介入。 */
  | 'INCONSISTENT_BALANCE';

export class MarketError extends Error {
  constructor(
    readonly code: MarketErrorCode,
    message: string,
    /** 仅 LISTING_BLOCKED 使用：chuanwo / unlabeled / medal / unavailable */
    readonly reason?: ListBlockedReason,
  ) {
    super(message);
    this.name = 'MarketError';
  }
}

const BLOCKED_MESSAGES: Record<ListBlockedReason, string> = {
  chuanwo: '这颗蛋是串窝蛋，不能上架',
  unlabeled: '这颗蛋还没标注，先标注性格 / 体型 / 声音',
  medal: '这颗蛋不是双奖牌，不能上架',
  unavailable: '这颗蛋不在背包或不可流通',
};

export interface PointsView {
  available: number;
  settling: number;
}

export interface SellerStatsView {
  completedCount: number;
  ratedCount: number;
  goodCount: number;
  neutralCount: number;
  badCount: number;
  cancelledCount: number;
  freeGivenCount: number;
  /** 有评价才给百分比；无评价为 null（前端显示「新卖家 · 暂无评价」，不显示 0%）。 */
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
  /** 样本 < 3 时前端只提示「近期成交少，仅供参考」。 */
  lowSample: boolean;
  windowDays: number;
}

export interface MarketListingView {
  id: string;
  accountId: string;
  eggKey: string;
  eggSnapshot: unknown;
  price: number;
  kind: MarketListingKind;
  note: string;
  status: 'active' | 'ordered' | 'sold' | 'cancelled';
  createdAt: number;
  updatedAt: number;
  sellerName: string | null;
  sellerStats: SellerStatsView;
  sellerStatus: SellerStatusView | null;
  priceStats: PriceStatsView | null;
  /** 可选：该卖家游戏 UID 上次被查到的在线状态缓存（零上游调用、仅读缓存）。 */
  lastOnlineStatus?: CachedOnlineStatusSummary | null;
}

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
  /** 目前只有卖家能写；保留字段给时间线统一渲染。 */
  authorSide: 'buy' | 'sell';
}

export interface MarketOrderView {
  id: string;
  listingId: string;
  buyerAccountId: string;
  sellerAccountId: string;
  price: number;
  kind: MarketListingKind;
  status: 'settling' | 'shipped' | 'completed' | 'cancelled';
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
  /** 以当前登录账号视角：buy = 我是买家，sell = 我是卖家。 */
  side: 'buy' | 'sell';
  /** 下单时的挂单说明快照（后续改挂单不影响）。 */
  listingNote: string;
  buyerRole: string;
  buyerContact: string;
  buyerNote: string;
  dispute: DisputeView | null;
  notes: OrderNoteView[];
  /** 当前登录账号是否已评价这笔订单（仅买家可能为 true）。 */
  rated: boolean;
}

export interface LedgerEntryView {
  id: string;
  delta: number;
  kind: 'signin' | 'buy' | 'sell' | 'refund' | 'initial';
  refId: string | null;
  createdAt: number;
}

interface ListingRow {
  id: string;
  account_id: string;
  egg_key: string;
  egg_snapshot: string;
  price: number;
  kind: MarketListingKind;
  note: string;
  status: MarketListingView['status'];
  created_at: number;
  updated_at: number;
  seller_name: string | null;
  stats_completed: number | null;
  stats_rated: number | null;
  stats_good: number | null;
  stats_neutral: number | null;
  stats_bad: number | null;
  stats_cancelled: number | null;
  stats_free: number | null;
  st_available: number | null;
  st_expires: number | null;
  st_schedule: string | null;
  st_updated: number | null;
}

interface OrderRow {
  id: string;
  listing_id: string;
  buyer_account_id: string;
  seller_account_id: string;
  price: number;
  kind: MarketListingKind;
  buyer_role: string;
  buyer_contact: string;
  buyer_note: string;
  listing_note: string;
  status: MarketOrderView['status'];
  created_at: number;
  shipped_at: number | null;
  remind_count: number;
  completed_at: number | null;
  cancelled_at: number | null;
  egg_key: string | null;
  egg_snapshot: string | null;
  listing_status: string | null;
  buyer_name: string | null;
  seller_name: string | null;
  d_reason?: string | null;
  d_statement?: string | null;
  d_status?: string | null;
  d_created_at?: number | null;
  d_resolved_at?: number | null;
  d_resolver?: string | null;
  d_resolution_note?: string | null;
  d_opened_by?: string | null;
  rating_order_id?: string | null;
}

const parseSnapshot = (raw: string | null): unknown => {
  if (raw == null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
};

/**
 * 2026-12-23 M3：挂单成功后的到货/降价提醒（best-effort）。
 * 提醒写入失败（含新表尚未迁移）只记日志，绝不阻断上架 / 改价主流程。
 */
async function notifyDemandWatchesBestEffort(
  db: D1Database,
  row: ListingRow,
  now: number,
): Promise<void> {
  try {
    await notifyDemandWatchesForListing(
      db,
      {
        id: row.id,
        accountId: row.account_id,
        price: row.price,
        kind: row.kind,
        eggSnapshot: parseSnapshot(row.egg_snapshot),
        note: row.note ?? '',
        createdAt: row.created_at,
      },
      now,
    );
  } catch (error) {
    console.error('market demand-watch notify:', error);
  }
}

const eggGameIdOf = (snapshot: unknown): number | null => {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const id = (snapshot as { eggGameId?: unknown }).eggGameId;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
};

const EMPTY_STATS: SellerStatsView = {
  completedCount: 0,
  ratedCount: 0,
  goodCount: 0,
  neutralCount: 0,
  badCount: 0,
  cancelledCount: 0,
  freeGivenCount: 0,
  goodRate: null,
};

const statsFromCounts = (counts: {
  completed: number;
  rated: number;
  good: number;
  neutral: number;
  bad: number;
  cancelled: number;
  free: number;
}): SellerStatsView => ({
  completedCount: counts.completed,
  ratedCount: counts.rated,
  goodCount: counts.good,
  neutralCount: counts.neutral,
  badCount: counts.bad,
  cancelledCount: counts.cancelled,
  freeGivenCount: counts.free,
  goodRate: counts.rated > 0 ? Math.round((counts.good / counts.rated) * 1000) / 10 : null,
});

export function sellerStatsFromRow(row: {
  completed_count?: number | null;
  rated_count?: number | null;
  good_count?: number | null;
  neutral_count?: number | null;
  bad_count?: number | null;
  cancelled_count?: number | null;
  free_given_count?: number | null;
} | null | undefined): SellerStatsView {
  if (!row) return { ...EMPTY_STATS };
  return statsFromCounts({
    completed: row.completed_count ?? 0,
    rated: row.rated_count ?? 0,
    good: row.good_count ?? 0,
    neutral: row.neutral_count ?? 0,
    bad: row.bad_count ?? 0,
    cancelled: row.cancelled_count ?? 0,
    free: row.free_given_count ?? 0,
  });
}

function statsFromListingRow(row: ListingRow): SellerStatsView {
  if (row.stats_completed == null) return { ...EMPTY_STATS };
  return statsFromCounts({
    completed: row.stats_completed ?? 0,
    rated: row.stats_rated ?? 0,
    good: row.stats_good ?? 0,
    neutral: row.stats_neutral ?? 0,
    bad: row.stats_bad ?? 0,
    cancelled: row.stats_cancelled ?? 0,
    free: row.stats_free ?? 0,
  });
}

function statusFromColumns(
  available: number | null | undefined,
  expiresAt: number | null | undefined,
  scheduleText: string | null | undefined,
  updatedAt: number | null | undefined,
  now: number,
): SellerStatusView | null {
  const schedule = scheduleText ?? '';
  const avail = available === 1 && expiresAt != null && expiresAt > now;
  if (!avail && !schedule && updatedAt == null) return null;
  return {
    available: avail,
    expiresAt: avail ? (expiresAt ?? null) : null,
    scheduleText: schedule,
    updatedAt: updatedAt ?? 0,
  };
}

const LISTING_SELECT = `SELECT l.id, l.account_id, l.egg_key, l.egg_snapshot, l.price, l.kind, l.note,
              l.status, l.created_at, l.updated_at, a.username AS seller_name,
              s.completed_count AS stats_completed, s.rated_count AS stats_rated,
              s.good_count AS stats_good, s.neutral_count AS stats_neutral,
              s.bad_count AS stats_bad, s.cancelled_count AS stats_cancelled,
              s.free_given_count AS stats_free,
              st.available AS st_available, st.expires_at AS st_expires,
              st.schedule_text AS st_schedule, st.updated_at AS st_updated
         FROM market_listings l
         LEFT JOIN accounts a ON a.id = l.account_id
         LEFT JOIN market_seller_stats s ON s.account_id = l.account_id
         LEFT JOIN market_seller_status st ON st.account_id = l.account_id`;

const toListing = (row: ListingRow, now: number, priceStats: PriceStatsView | null = null): MarketListingView => ({
  id: row.id,
  accountId: row.account_id,
  eggKey: row.egg_key,
  eggSnapshot: parseSnapshot(row.egg_snapshot),
  price: row.price,
  kind: row.kind,
  note: row.note ?? '',
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  sellerName: row.seller_name,
  sellerStats: statsFromListingRow(row),
  sellerStatus: statusFromColumns(row.st_available, row.st_expires, row.st_schedule, row.st_updated, now),
  priceStats,
});

const ORDER_SELECT = `SELECT o.id, o.listing_id, o.buyer_account_id, o.seller_account_id, o.price, o.kind,
              o.buyer_role, o.buyer_contact, o.buyer_note, o.listing_note, o.status,
              o.created_at, o.shipped_at, o.remind_count, o.completed_at, o.cancelled_at,
              l.egg_key, l.egg_snapshot, l.status AS listing_status,
              b.username AS buyer_name, s.username AS seller_name
         FROM market_orders o
         JOIN market_listings l ON l.id = o.listing_id
         LEFT JOIN accounts b ON b.id = o.buyer_account_id
         LEFT JOIN accounts s ON s.id = o.seller_account_id`;

const disputeOfRow = (row: OrderRow): DisputeView | null => {
  if (!row.d_status) return null;
  return {
    reason: (row.d_reason ?? 'other') as MarketDisputeReason,
    statement: row.d_statement ?? '',
    status: row.d_status as MarketDisputeStatus,
    createdAt: row.d_created_at ?? 0,
    resolvedAt: row.d_resolved_at ?? null,
    resolver: row.d_resolver ?? null,
    resolutionNote: row.d_resolution_note ?? null,
    openedBy: row.d_opened_by ?? '',
  };
};

const toOrder = (
  row: OrderRow,
  viewerAccountId: string,
  notes: OrderNoteView[] = [],
): MarketOrderView => ({
  id: row.id,
  listingId: row.listing_id,
  buyerAccountId: row.buyer_account_id,
  sellerAccountId: row.seller_account_id,
  price: row.price,
  kind: row.kind,
  status: row.status,
  createdAt: row.created_at,
  shippedAt: row.shipped_at,
  remindCount: row.remind_count,
  completedAt: row.completed_at,
  cancelledAt: row.cancelled_at,
  eggKey: row.egg_key,
  eggSnapshot: parseSnapshot(row.egg_snapshot),
  listingStatus: row.listing_status,
  buyerName: row.buyer_name,
  sellerName: row.seller_name,
  side: row.buyer_account_id === viewerAccountId ? 'buy' : 'sell',
  listingNote: row.listing_note ?? '',
  buyerRole: row.buyer_role ?? '',
  buyerContact: row.buyer_contact ?? '',
  buyerNote: row.buyer_note ?? '',
  dispute: disputeOfRow(row),
  notes,
  rated: Boolean(row.rating_order_id),
});

export function assertPrice(price: unknown): asserts price is number {
  if (
    typeof price !== 'number' ||
    !Number.isInteger(price) ||
    price < PRICE_MIN ||
    price > PRICE_MAX
  ) {
    throw new MarketError('INVALID_PRICE', `价格必须是 ${PRICE_MIN}~${PRICE_MAX} 的整数`);
  }
}

function textOf(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new MarketError('INVALID_INPUT', `${field}无效`);
  const text = value.trim();
  if (text.length > max) throw new MarketError('INVALID_INPUT', `${field}最多 ${max} 字`);
  return text;
}

function requiredBuyerRole(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new MarketError('BUYER_ROLE_REQUIRED', '请填写收蛋角色');
  }
  const role = value.trim();
  if (role.length > BUYER_ROLE_MAX) {
    throw new MarketError('INVALID_INPUT', `收蛋角色最多 ${BUYER_ROLE_MAX} 字`);
  }
  return role;
}

/** 上架资格直接复用蛋仓的同一套判定（非串窝 + 已标注 + 双奖牌 + 可流通）。 */
export function listingBlockedReason(snapshot: Record<string, unknown>): ListBlockedReason | null {
  return listBlockedReason(snapshot as unknown as WorkflowEgg);
}

export async function ensurePointsAccount(
  db: D1Database,
  accountId: string,
  now = Date.now(),
): Promise<PointsView> {
  const row = await db
    .prepare('SELECT available, settling FROM points_accounts WHERE account_id = ?')
    .bind(accountId)
    .first<PointsView>();
  if (row) return { available: row.available, settling: row.settling };
  // 首次访问：账户 100 分 + 一条 initial 流水，同批落库；并发首次访问靠主键去重。
  await db.batch([
    db
      .prepare(
        'INSERT OR IGNORE INTO points_accounts (account_id, available, settling, updated_at) VALUES (?, ?, 0, ?)',
      )
      .bind(accountId, INITIAL_POINTS, now),
    db
      .prepare(
        `INSERT OR IGNORE INTO points_ledger (id, account_id, delta, kind, ref_id, created_at)
         VALUES (?, ?, ?, 'initial', NULL, ?)`,
      )
      .bind(`initial:${accountId}`, accountId, INITIAL_POINTS, now),
  ]);
  const created = await db
    .prepare('SELECT available, settling FROM points_accounts WHERE account_id = ?')
    .bind(accountId)
    .first<PointsView>();
  return created ?? { available: INITIAL_POINTS, settling: 0 };
}

/** 只读账户：不建账户、不写初始流水（免费单全链路用这个，保证积分流水条数不变）。 */
export async function peekPoints(db: D1Database, accountId: string): Promise<PointsView> {
  const row = await db
    .prepare('SELECT available, settling FROM points_accounts WHERE account_id = ?')
    .bind(accountId)
    .first<PointsView>();
  return row ?? { available: 0, settling: 0 };
}

export async function readPoints(
  db: D1Database,
  accountId: string,
  now = Date.now(),
): Promise<PointsView> {
  return ensurePointsAccount(db, accountId, now);
}

export async function readLedger(
  db: D1Database,
  accountId: string,
  now = Date.now(),
  limit = 100,
): Promise<LedgerEntryView[]> {
  await ensurePointsAccount(db, accountId, now);
  const { results } = await db
    .prepare(
      `SELECT id, delta, kind, ref_id, created_at
         FROM points_ledger
        WHERE account_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ?`,
    )
    .bind(accountId, Math.max(1, Math.min(200, Math.trunc(limit))))
    .all<{ id: string; delta: number; kind: LedgerEntryView['kind']; ref_id: string | null; created_at: number }>();
  return results.map((row) => ({
    id: row.id,
    delta: row.delta,
    kind: row.kind,
    refId: row.ref_id,
    createdAt: row.created_at,
  }));
}

export interface SignInResult {
  signedIn: boolean;
  alreadySignedIn: boolean;
  pointsAwarded: number;
  day: string;
  points: PointsView;
}

/** 每日签到：北京日期切日；账户 / 初始流水 / 当日签到流水同批写入。
 *  签到流水主键按「账号 + 日期」确定，插入成功才由触发器加分（重复签到整批无操作）。 */
export async function signIn(
  db: D1Database,
  accountId: string,
  at = Date.now(),
): Promise<SignInResult> {
  const day = shanghaiDayKey(at);
  const ledgerId = `signin:${accountId}:${day}`;
  const results = await db.batch([
    db
      .prepare(
        'INSERT OR IGNORE INTO points_accounts (account_id, available, settling, updated_at) VALUES (?, ?, 0, ?)',
      )
      .bind(accountId, INITIAL_POINTS, at),
    db
      .prepare(
        `INSERT OR IGNORE INTO points_ledger (id, account_id, delta, kind, ref_id, created_at)
         VALUES (?, ?, ?, 'initial', NULL, ?)`,
      )
      .bind(`initial:${accountId}`, accountId, INITIAL_POINTS, at),
    db
      .prepare(
        `INSERT OR IGNORE INTO points_ledger (id, account_id, delta, kind, ref_id, created_at)
         VALUES (?, ?, ?, 'signin', ?, ?)`,
      )
      .bind(ledgerId, accountId, SIGNIN_POINTS, day, at),
  ]);
  const signedIn = (results[2]?.meta.changes ?? 0) > 0;
  return {
    signedIn,
    alreadySignedIn: !signedIn,
    pointsAwarded: signedIn ? SIGNIN_POINTS : 0,
    day,
    points: await readPoints(db, accountId, at),
  };
}

// ---------- 价格参考 / 卖家统计 / 状态 ----------

export async function listPriceStats(db: D1Database, now = Date.now()): Promise<PriceStatsView[]> {
  const since = now - PRICE_WINDOW_MS;
  const { results } = await db
    .prepare(
      `SELECT egg_game_id, price, completed_at
         FROM market_price_stats
        WHERE completed_at >= ?
        ORDER BY egg_game_id ASC, completed_at ASC`,
    )
    .bind(since)
    .all<{ egg_game_id: number; price: number; completed_at: number }>();
  const buckets = new Map<number, number[]>();
  for (const row of results) {
    const list = buckets.get(row.egg_game_id) ?? [];
    list.push(row.price);
    buckets.set(row.egg_game_id, list);
  }
  const out: PriceStatsView[] = [];
  for (const [eggGameId, prices] of buckets) {
    const sorted = [...prices].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
    out.push({
      eggGameId,
      sampleCount: sorted.length,
      minPrice: sorted[0]!,
      maxPrice: sorted[sorted.length - 1]!,
      medianPrice: median,
      lowSample: sorted.length < 3,
      windowDays: PRICE_WINDOW_DAYS,
    });
  }
  return out;
}

export async function readPriceStats(
  db: D1Database,
  eggGameId: number,
  now = Date.now(),
): Promise<PriceStatsView | null> {
  const all = await listPriceStats(db, now);
  return all.find((entry) => entry.eggGameId === eggGameId) ?? null;
}

export async function readSellerStats(db: D1Database, accountId: string): Promise<SellerStatsView> {
  const row = await db
    .prepare(
      `SELECT completed_count, rated_count, good_count, neutral_count, bad_count,
              cancelled_count, free_given_count
         FROM market_seller_stats WHERE account_id = ?`,
    )
    .bind(accountId)
    .first<{
      completed_count: number;
      rated_count: number;
      good_count: number;
      neutral_count: number;
      bad_count: number;
      cancelled_count: number;
      free_given_count: number;
    }>();
  return sellerStatsFromRow(row);
}

export async function readSellerStatus(
  db: D1Database,
  accountId: string,
  now = Date.now(),
): Promise<SellerStatusView | null> {
  const row = await db
    .prepare('SELECT available, expires_at, schedule_text, updated_at FROM market_seller_status WHERE account_id = ?')
    .bind(accountId)
    .first<{ available: number; expires_at: number | null; schedule_text: string; updated_at: number }>();
  if (!row) return null;
  return statusFromColumns(row.available, row.expires_at, row.schedule_text, row.updated_at, now);
}

export interface SellerProfileView {
  accountId: string;
  name: string | null;
  joinedAt: number | null;
  stats: SellerStatsView;
  status: SellerStatusView | null;
  activeListingCount: number;
  recentRatings: { rating: MarketRatingValue; note: string; createdAt: number }[];
}

/** 卖家公开名片：只有展示名 / 加入时间 / 聚合统计 / 自报状态 / 在售数 / 匿名评价摘要。
 *  绝不返回 QQ、登录账号、游戏 UID。 */
export async function readSellerProfile(
  db: D1Database,
  accountId: string,
  now = Date.now(),
): Promise<SellerProfileView> {
  const account = await db
    .prepare('SELECT id, username, created_at FROM accounts WHERE id = ?')
    .bind(accountId)
    .first<{ id: string; username: string | null; created_at: number | null }>();
  if (!account) throw new MarketError('NOT_FOUND', '卖家不存在');
  const [stats, status, listingCount, ratings] = await Promise.all([
    readSellerStats(db, accountId),
    readSellerStatus(db, accountId, now),
    db
      .prepare('SELECT COUNT(*) AS n FROM market_listings WHERE account_id = ? AND status = ?')
      .bind(accountId, 'active')
      .first<{ n: number }>(),
    db
      .prepare(
        `SELECT rating, note, created_at FROM market_ratings
          WHERE seller_account_id = ? ORDER BY created_at DESC, order_id DESC LIMIT 5`,
      )
      .bind(accountId)
      .all<{ rating: MarketRatingValue; note: string; created_at: number }>(),
  ]);
  return {
    accountId,
    name: account.username,
    joinedAt: account.created_at,
    stats,
    status,
    activeListingCount: listingCount?.n ?? 0,
    recentRatings: ratings.results.map((row) => ({
      rating: row.rating,
      note: row.note,
      createdAt: row.created_at,
    })),
  };
}

export async function setSellerStatus(
  db: D1Database,
  accountId: string,
  input: { available?: unknown; scheduleText?: unknown },
  now = Date.now(),
): Promise<SellerStatusView | null> {
  if (input.available !== undefined && typeof input.available !== 'boolean') {
    throw new MarketError('INVALID_INPUT', '可交付状态无效');
  }
  const scheduleInput = textOf(input.scheduleText, '常在时段', SCHEDULE_TEXT_MAX);
  const existing = await db
    .prepare('SELECT available, expires_at, schedule_text FROM market_seller_status WHERE account_id = ?')
    .bind(accountId)
    .first<{ available: number; expires_at: number | null; schedule_text: string }>();
  const nextAvailable = input.available === undefined ? existing?.available === 1 : input.available;
  let expiresAt: number | null;
  if (input.available === undefined) expiresAt = existing?.expires_at ?? null;
  else if (input.available) expiresAt = now + SELLER_STATUS_TTL_MS;
  else expiresAt = null;
  const scheduleText = input.scheduleText === undefined ? (existing?.schedule_text ?? '') : scheduleInput;
  await db
    .prepare(
      `INSERT INTO market_seller_status (account_id, available, expires_at, schedule_text, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(account_id) DO UPDATE SET
         available = excluded.available,
         expires_at = excluded.expires_at,
         schedule_text = excluded.schedule_text,
         updated_at = excluded.updated_at`,
    )
    .bind(accountId, nextAvailable ? 1 : 0, expiresAt, scheduleText, now)
    .run();
  return readSellerStatus(db, accountId, now);
}

async function readListingRow(db: D1Database, listingId: string): Promise<ListingRow | null> {
  return db.prepare(`${LISTING_SELECT} WHERE l.id = ?`).bind(listingId).first<ListingRow>();
}

async function readOrderRow(db: D1Database, orderId: string): Promise<OrderRow | null> {
  return db.prepare(`${ORDER_SELECT} WHERE o.id = ?`).bind(orderId).first<OrderRow>();
}

async function orderExtrasOf(
  db: D1Database,
  row: OrderRow,
  now: number,
): Promise<{ order: MarketOrderView; dispute: DisputeView | null }> {
  void now;
  const disputeRow = await db
    .prepare(
      `SELECT opened_by, reason, statement, status, created_at, resolved_at,
              resolver, resolution_note
         FROM market_disputes WHERE order_id = ?`,
    )
    .bind(row.id)
    .first<{
      opened_by: string;
      reason: string;
      statement: string;
      status: string;
      created_at: number;
      resolved_at: number | null;
      resolver: string | null;
      resolution_note: string | null;
    }>();
  const rating = await db
    .prepare('SELECT order_id FROM market_ratings WHERE order_id = ?')
    .bind(row.id)
    .first<{ order_id: string }>();
  const notes = await db
    .prepare(
      `SELECT id, body, created_at, author_account_id FROM market_order_notes
        WHERE order_id = ? ORDER BY created_at ASC, id ASC`,
    )
    .bind(row.id)
    .all<{ id: string; body: string; created_at: number; author_account_id: string }>();
  const withExtras: OrderRow = {
    ...row,
    d_reason: disputeRow?.reason ?? null,
    d_statement: disputeRow?.statement ?? null,
    d_status: disputeRow?.status ?? null,
    d_created_at: disputeRow?.created_at ?? null,
    d_resolved_at: disputeRow?.resolved_at ?? null,
    d_resolver: disputeRow?.resolver ?? null,
    d_resolution_note: disputeRow?.resolution_note ?? null,
    d_opened_by: disputeRow?.opened_by ?? null,
    rating_order_id: rating?.order_id ?? null,
  };
  const order = toOrder(
    withExtras,
    row.buyer_account_id, // side 由调用方再写；这里先占位
    notes.results.map((note) => ({
      id: note.id,
      body: note.body,
      createdAt: note.created_at,
      authorSide: note.author_account_id === row.seller_account_id ? 'sell' : 'buy',
    })),
  );
  return { order, dispute: order.dispute };
}

async function orderView(db: D1Database, row: OrderRow, viewerAccountId: string): Promise<MarketOrderView> {
  const { order } = await orderExtrasOf(db, row, Date.now());
  return { ...order, side: row.buyer_account_id === viewerAccountId ? 'buy' : 'sell' };
}

const listingGameUidOf = (snapshot: unknown): string | null => {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
  const record = snapshot as Record<string, unknown>;
  return extractGameUid(record.gameAccountKey) ?? extractGameUid(record.gameUid);
};

export async function listListings(db: D1Database, now = Date.now()): Promise<MarketListingView[]> {
  const { results } = await db
    .prepare(`${LISTING_SELECT} WHERE l.status = 'active' ORDER BY l.created_at DESC, l.id DESC`)
    .all<ListingRow>();
  const parsedSnapshots = results.map((row) => parseSnapshot(row.egg_snapshot));
  const rowUids = parsedSnapshots.map((snapshot) => listingGameUidOf(snapshot));
  const [stats, onlineStatusByUid] = await Promise.all([
    listPriceStats(db, now),
    loadCachedOnlineStatuses(db, rowUids, now),
  ]);
  const bySpecies = new Map(stats.map((entry) => [entry.eggGameId, entry]));
  return results.map((row, index) => {
    const listing = toListing(
      row,
      now,
      bySpecies.get(eggGameIdOf(parsedSnapshots[index]) ?? -1) ?? null,
    );
    const uid = rowUids[index];
    const lastOnlineStatus = uid ? onlineStatusByUid.get(uid) : undefined;
    return lastOnlineStatus ? { ...listing, lastOnlineStatus } : listing;
  });
}

export interface CreateListingInput {
  accountId: string;
  eggKey: string;
  eggSnapshot: Record<string, unknown>;
  price?: number;
  kind?: MarketListingKind;
  note?: string;
  now?: number;
}

export async function createListing(
  db: D1Database,
  input: CreateListingInput,
): Promise<MarketListingView> {
  const now = input.now ?? Date.now();
  const kind: MarketListingKind = input.kind === undefined ? 'points' : input.kind;
  if (kind !== 'points' && kind !== 'free') {
    throw new MarketError('INVALID_INPUT', '挂单类型只能是积分出售或免费赠送');
  }
  let price: number;
  if (kind === 'free') {
    if (input.price !== undefined && input.price !== 0) {
      throw new MarketError('INVALID_PRICE', '免费赠送挂单价格必须为 0（请选择免费赠送类型）');
    }
    price = 0;
  } else {
    assertPrice(input.price);
    price = input.price;
  }
  const note = textOf(input.note, '挂单说明', LISTING_NOTE_MAX);
  const reason = listingBlockedReason(input.eggSnapshot);
  if (reason) throw new MarketError('LISTING_BLOCKED', BLOCKED_MESSAGES[reason], reason);

  const existing = await db
    .prepare(
      `SELECT id FROM market_listings
        WHERE egg_key = ? AND status IN ('active', 'ordered')`,
    )
    .bind(input.eggKey)
    .first<{ id: string }>();
  if (existing) throw new MarketError('EGG_ALREADY_LISTED', '这颗蛋已经在售或已被下单');

  if (kind === 'free') {
    const count = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM market_listings
          WHERE account_id = ? AND kind = 'free' AND status = 'active'`,
      )
      .bind(input.accountId)
      .first<{ n: number }>();
    if ((count?.n ?? 0) >= FREE_LISTING_LIMIT) {
      throw new MarketError(
        'FREE_LISTING_LIMIT',
        `每人同时最多 ${FREE_LISTING_LIMIT} 条免费赠送挂单，请先下架或等成交`,
      );
    }
    // 免费上架频控：放在输入/在售/active 上限校验之后、实际 INSERT 之前；
    // 被拒时不产生挂单/事件/通知等任何副作用；付费上架不经过这里。
    const guarded = await consumeMarketFreeRateLimit(db, 'list', input.accountId, now);
    if (guarded !== 'ok') {
      throw new MarketError('FREE_RATE_LIMITED', freeRateLimitMessage('list'));
    }
  }

  const id = newId();
  let results: { meta: { changes: number } }[];
  try {
    results = await db.batch([
      db
        .prepare(
          `INSERT INTO market_listings
             (id, account_id, egg_key, egg_snapshot, price, kind, note, status, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?
            WHERE ? <> 'free'
               OR (SELECT COUNT(*) FROM market_listings
                    WHERE account_id = ? AND kind = 'free' AND status = 'active') < ?`,
        )
        .bind(
          id,
          input.accountId,
          input.eggKey,
          JSON.stringify(input.eggSnapshot),
          price,
          kind,
          note,
          now,
          now,
          kind,
          input.accountId,
          FREE_LISTING_LIMIT,
        ),
    ]);
  } catch (error) {
    // 唯一索引兜底：同一颗蛋并发上架只有一条能成功
    if (/UNIQUE constraint failed/i.test(String(error))) {
      throw new MarketError('EGG_ALREADY_LISTED', '这颗蛋已经在售或已被下单');
    }
    throw error;
  }
  if ((results[0]?.meta.changes ?? 0) === 0) {
    throw new MarketError(
      'FREE_LISTING_LIMIT',
      `每人同时最多 ${FREE_LISTING_LIMIT} 条免费赠送挂单，请先下架或等成交`,
    );
  }
  const row = await readListingRow(db, id);
  if (!row) throw new MarketError('LISTING_NOT_FOUND', '挂单不存在');
  // 新挂单上架：匹配 open+notifyEnabled 的需求（失败不影响已成功的上架）。
  await notifyDemandWatchesBestEffort(db, row, now);
  return toListing(row, now);
}

export interface UpdateListingInput {
  price?: unknown;
  note?: unknown;
}

/** PATCH 挂单：只允许改自己 active 的挂单；kind 不可改（免费 ↔ 付费必须先下架重新上架）。 */
export async function updateListing(
  db: D1Database,
  accountId: string,
  listingId: string,
  patch: UpdateListingInput,
  now = Date.now(),
): Promise<MarketListingView> {
  const row = await readListingRow(db, listingId);
  if (!row) throw new MarketError('LISTING_NOT_FOUND', '挂单不存在');
  if (row.account_id !== accountId) {
    throw new MarketError('NOT_LISTING_OWNER', '只能改自己的挂单');
  }
  if (row.status === 'ordered') throw new MarketError('LISTING_HAS_ORDER', '已有订单，不能改价');
  if (row.status !== 'active') throw new MarketError('LISTING_NOT_ACTIVE', '只有在售的挂单可以改价');

  const sets: string[] = [];
  const binds: unknown[] = [];
  if (patch.price !== undefined) {
    if (row.kind === 'free') {
      throw new MarketError('LISTING_KIND_LOCKED', '免费赠送挂单不能改价；要改类型请下架后重新上架');
    }
    assertPrice(patch.price);
    sets.push('price = ?');
    binds.push(patch.price);
  }
  if (patch.note !== undefined) {
    const note = textOf(patch.note, '挂单说明', LISTING_NOTE_MAX);
    sets.push('note = ?');
    binds.push(note);
  }
  if (sets.length === 0) throw new MarketError('INVALID_INPUT', '没有可修改的内容');
  sets.push('updated_at = ?');
  binds.push(now);
  const result = await db
    .prepare(
      `UPDATE market_listings
          SET ${sets.join(', ')}
        WHERE id = ? AND status = 'active'
          AND NOT EXISTS (
            SELECT 1 FROM market_orders
             WHERE listing_id = ? AND status IN ('settling', 'shipped')
          )`,
    )
    .bind(...binds, listingId, listingId)
    .run();
  if ((result.meta.changes ?? 0) === 0) {
    const current = await readListingRow(db, listingId);
    if (current?.status === 'ordered') throw new MarketError('LISTING_HAS_ORDER', '已有订单，不能改价');
    throw new MarketError('LISTING_NOT_ACTIVE', '只有在售的挂单可以改价');
  }
  const updated = (await readListingRow(db, listingId)) as ListingRow;
  // 只有「价格下调」才触发新的到货提醒（涨价 / 同价 / 只改说明都不提醒）；
  // 同需求同挂单同价格档由 demandWatch 的稳定 eventId 再去重。
  if (patch.price !== undefined && updated.price < row.price) {
    await notifyDemandWatchesBestEffort(db, updated, now);
  }
  return toListing(updated, now);
}

export async function updateListingPrice(
  db: D1Database,
  accountId: string,
  listingId: string,
  price: number,
  now = Date.now(),
): Promise<MarketListingView> {
  return updateListing(db, accountId, listingId, { price }, now);
}

export async function cancelListing(
  db: D1Database,
  accountId: string,
  listingId: string,
  now = Date.now(),
): Promise<MarketListingView> {
  const row = await readListingRow(db, listingId);
  if (!row) throw new MarketError('LISTING_NOT_FOUND', '挂单不存在');
  if (row.account_id !== accountId) {
    throw new MarketError('NOT_LISTING_OWNER', '只能下架自己的挂单');
  }
  // 幂等：已下架直接返回当前状态
  if (row.status === 'cancelled') return toListing(row, now);
  if (row.status === 'ordered') throw new MarketError('LISTING_HAS_ORDER', '已有订单，不能下架');
  if (row.status !== 'active') throw new MarketError('LISTING_NOT_ACTIVE', '只有在售的挂单可以下架');

  const result = await db
    .prepare(
      `UPDATE market_listings
          SET status = 'cancelled', updated_at = ?
        WHERE id = ? AND status = 'active'
          AND NOT EXISTS (
            SELECT 1 FROM market_orders
             WHERE listing_id = ? AND status IN ('settling', 'shipped')
          )`,
    )
    .bind(now, listingId, listingId)
    .run();
  if ((result.meta.changes ?? 0) === 0) {
    throw new MarketError('LISTING_HAS_ORDER', '已有订单，不能下架');
  }
  return toListing((await readListingRow(db, listingId)) as ListingRow, now);
}

function freeOrderLimitError(role: 'buyer' | 'seller'): MarketError {
  return new MarketError(
    'FREE_ORDER_LIMIT',
    role === 'buyer'
      ? `你同时最多 ${FREE_ORDER_BUYER_LIMIT} 笔进行中的免费领取订单，请先完成或取消`
      : `你同时最多 ${FREE_ORDER_SELLER_LIMIT} 笔进行中的免费赠送订单，请先完成或取消`,
  );
}

export interface PlaceOrderResult {
  order: MarketOrderView;
  points: PointsView;
}

export async function placeOrder(
  db: D1Database,
  input: {
    buyerAccountId: string;
    listingId: string;
    buyerRole?: string;
    buyerContact?: string;
    buyerNote?: string;
    now?: number;
  },
): Promise<PlaceOrderResult> {
  const now = input.now ?? Date.now();
  const buyerRole = requiredBuyerRole(input.buyerRole);
  const buyerContact = textOf(input.buyerContact, '联系说明', BUYER_CONTACT_MAX);
  const buyerNote = textOf(input.buyerNote, '给卖家留言', BUYER_NOTE_MAX);

  const listing = await db
    .prepare('SELECT id, account_id, price, kind, note, status FROM market_listings WHERE id = ?')
    .bind(input.listingId)
    .first<{
      id: string;
      account_id: string;
      price: number;
      kind: MarketListingKind;
      note: string;
      status: string;
    }>();
  if (!listing) throw new MarketError('LISTING_NOT_FOUND', '挂单不存在');
  if (listing.account_id === input.buyerAccountId) {
    throw new MarketError(
      'CANNOT_BUY_OWN',
      listing.kind === 'free' ? '不能领取自己的免费赠送' : '不能买自己的挂单',
    );
  }
  if (listing.status !== 'active') throw new MarketError('LISTING_NOT_ACTIVE', '这颗蛋已经不在售');

  if (listing.kind === 'free') {
    const counts = await db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM market_orders
             WHERE kind = 'free' AND status IN ('settling', 'shipped')
               AND buyer_account_id = ?) AS buyer_total,
           (SELECT COUNT(*) FROM market_orders
             WHERE kind = 'free' AND status IN ('settling', 'shipped')
               AND seller_account_id = ?) AS seller_total`,
      )
      .bind(input.buyerAccountId, listing.account_id)
      .first<{ buyer_total: number; seller_total: number }>();
    if ((counts?.buyer_total ?? 0) >= FREE_ORDER_BUYER_LIMIT) throw freeOrderLimitError('buyer');
    if ((counts?.seller_total ?? 0) >= FREE_ORDER_SELLER_LIMIT) throw freeOrderLimitError('seller');
    // 免费领取频控：只消费买家操作账号；放在原有双端进行中上限校验之后、实际 INSERT 之前。
    const guarded = await consumeMarketFreeRateLimit(db, 'order', input.buyerAccountId, now);
    if (guarded !== 'ok') {
      throw new MarketError('FREE_RATE_LIMITED', freeRateLimitMessage('order'));
    }
  } else {
    await ensurePointsAccount(db, input.buyerAccountId, now);
  }

  const orderId = newId();
  const buyLedgerId = `buy:${orderId}`;
  const statements: D1PreparedStatement[] = [
    // 1) 原子占用：只有仍处于 active 的挂单能生成订单；免费单再加双端进行中上限守卫
    db
      .prepare(
        `INSERT INTO market_orders
           (id, listing_id, buyer_account_id, seller_account_id, price, kind, buyer_role,
            buyer_contact, buyer_note, listing_note, status, created_at, remind_count)
         SELECT ?, l.id, ?, l.account_id, l.price, l.kind, ?, ?, ?, l.note, 'settling', ?, 0
           FROM market_listings l
          WHERE l.id = ? AND l.status = 'active' AND l.account_id <> ?
            AND (l.kind <> 'free'
                 OR ((SELECT COUNT(*) FROM market_orders o
                       WHERE o.kind = 'free' AND o.status IN ('settling', 'shipped')
                         AND o.buyer_account_id = ?) < ?
                     AND (SELECT COUNT(*) FROM market_orders o
                           WHERE o.kind = 'free' AND o.status IN ('settling', 'shipped')
                             AND o.seller_account_id = l.account_id) < ?))`,
      )
      .bind(
        orderId,
        input.buyerAccountId,
        buyerRole,
        buyerContact,
        buyerNote,
        now,
        input.listingId,
        input.buyerAccountId,
        input.buyerAccountId,
        FREE_ORDER_BUYER_LIMIT,
        FREE_ORDER_SELLER_LIMIT,
      ),
    // 2) 后面的写入都以「本请求的订单真的插进去了」为条件，避免挂单被别人先抢走时留下半截数据
    db
      .prepare(
        `UPDATE market_listings SET status = 'ordered', updated_at = ?
          WHERE id = ? AND EXISTS (SELECT 1 FROM market_orders WHERE id = ?)`,
      )
      .bind(now, input.listingId, orderId),
  ];
  if (listing.kind === 'points') {
    statements.push(
      db
        .prepare(
          `UPDATE points_accounts
              SET available = available - (SELECT price FROM market_orders WHERE id = ?),
                  settling = settling + (SELECT price FROM market_orders WHERE id = ?),
                  updated_at = ?
            WHERE account_id = ?
              AND EXISTS (SELECT 1 FROM market_orders WHERE id = ?)`,
        )
        .bind(orderId, orderId, now, input.buyerAccountId, orderId),
      db
        .prepare(
          `INSERT INTO points_ledger (id, account_id, delta, kind, ref_id, created_at)
           SELECT ?, ?, -price, 'buy', id, ?
             FROM market_orders WHERE id = ?`,
        )
        .bind(buyLedgerId, input.buyerAccountId, now, orderId),
    );
  }
  let results: { meta: { changes: number } }[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    if (/CHECK constraint failed/i.test(String(error))) {
      if (listing.kind === 'free') throw error;
      throw new MarketError('INSUFFICIENT_POINTS', '积分不足');
    }
    if (/UNIQUE constraint failed/i.test(String(error))) {
      throw new MarketError('LISTING_NOT_ACTIVE', '这颗蛋已经不在售');
    }
    throw error;
  }
  if ((results[0]?.meta.changes ?? 0) === 0) {
    const fresh = await db
      .prepare('SELECT status, kind FROM market_listings WHERE id = ?')
      .bind(input.listingId)
      .first<{ status: string; kind: MarketListingKind }>();
    if (!fresh || fresh.status !== 'active') {
      throw new MarketError('LISTING_NOT_ACTIVE', '这颗蛋已经不在售');
    }
    if (fresh.kind === 'free') {
      const counts = await db
        .prepare(
          `SELECT
             (SELECT COUNT(*) FROM market_orders
               WHERE kind = 'free' AND status IN ('settling', 'shipped')
                 AND buyer_account_id = ?) AS buyer_total,
             (SELECT COUNT(*) FROM market_orders
               WHERE kind = 'free' AND status IN ('settling', 'shipped')
                 AND seller_account_id = ?) AS seller_total`,
        )
        .bind(input.buyerAccountId, listing.account_id)
        .first<{ buyer_total: number; seller_total: number }>();
      if ((counts?.buyer_total ?? 0) < FREE_ORDER_BUYER_LIMIT && (counts?.seller_total ?? 0) < FREE_ORDER_SELLER_LIMIT) {
        throw new MarketError('LISTING_NOT_ACTIVE', '这颗蛋已经不在售');
      }
      throw freeOrderLimitError((counts?.buyer_total ?? 0) >= FREE_ORDER_BUYER_LIMIT ? 'buyer' : 'seller');
    }
    throw new MarketError('LISTING_NOT_ACTIVE', '这颗蛋已经不在售');
  }
  const order = await readOrderRow(db, orderId);
  if (!order) throw new MarketError('ORDER_NOT_FOUND', '订单不存在');
  const view = await orderView(db, order, input.buyerAccountId);
  // 下单事件立即入队（不等 tick）；没有绑定群 / 事件写失败都不影响订单本身。
  try {
    await enqueueMarketEvent(db, {
      order: {
        id: view.id,
        buyerAccountId: view.buyerAccountId,
        sellerAccountId: view.sellerAccountId,
        price: view.price,
        createdAt: view.createdAt,
        eggSnapshot: view.eggSnapshot,
      },
      kind: 'market.order.created',
      targetAccountId: view.sellerAccountId,
      otherAccountId: view.buyerAccountId,
      message:
        listing.kind === 'free'
          ? `有人领取了你的免费赠送：${marketEggName(view.eggSnapshot)}，请到「我的订单」查看交付信息并送出`
          : `有人买了你的蛋：${marketEggName(view.eggSnapshot)} · ${view.price} 积分，请到「我的订单」点已发货`,
      now,
    });
  } catch (error) {
    console.error('market event:', error);
  }
  return {
    order: view,
    points:
      listing.kind === 'free'
        ? await peekPoints(db, input.buyerAccountId)
        : await readPoints(db, input.buyerAccountId, now),
  };
}

export async function listOrders(
  db: D1Database,
  accountId: string,
): Promise<MarketOrderView[]> {
  const { results } = await db
    .prepare(
      `SELECT o.id, o.listing_id, o.buyer_account_id, o.seller_account_id, o.price, o.kind,
              o.buyer_role, o.buyer_contact, o.buyer_note, o.listing_note, o.status,
              o.created_at, o.shipped_at, o.remind_count, o.completed_at, o.cancelled_at,
              l.egg_key, l.egg_snapshot, l.status AS listing_status,
              b.username AS buyer_name, s.username AS seller_name,
              d.reason AS d_reason, d.statement AS d_statement, d.status AS d_status,
              d.created_at AS d_created_at, d.resolved_at AS d_resolved_at,
              d.resolver AS d_resolver, d.resolution_note AS d_resolution_note,
              d.opened_by AS d_opened_by, r.order_id AS rating_order_id
         FROM market_orders o
         JOIN market_listings l ON l.id = o.listing_id
         LEFT JOIN accounts b ON b.id = o.buyer_account_id
         LEFT JOIN accounts s ON s.id = o.seller_account_id
         LEFT JOIN market_disputes d ON d.order_id = o.id
         LEFT JOIN market_ratings r ON r.order_id = o.id
        WHERE o.buyer_account_id = ? OR o.seller_account_id = ?
        ORDER BY o.created_at DESC, o.id DESC`,
    )
    .bind(accountId, accountId)
    .all<OrderRow>();
  const { results: noteRows } = await db
    .prepare(
      `SELECT n.id, n.order_id, n.author_account_id, n.body, n.created_at
         FROM market_order_notes n
         JOIN market_orders o ON o.id = n.order_id
        WHERE o.buyer_account_id = ? OR o.seller_account_id = ?
        ORDER BY n.created_at ASC, n.id ASC`,
    )
    .bind(accountId, accountId)
    .all<{ id: string; order_id: string; author_account_id: string; body: string; created_at: number }>();
  const notesByOrder = new Map<
    string,
    { id: string; body: string; createdAt: number; authorAccountId: string }[]
  >();
  for (const note of noteRows) {
    const list = notesByOrder.get(note.order_id) ?? [];
    list.push({
      id: note.id,
      body: note.body,
      createdAt: note.created_at,
      authorAccountId: note.author_account_id,
    });
    notesByOrder.set(note.order_id, list);
  }
  return results.map((row) =>
    toOrder(
      row,
      accountId,
      (notesByOrder.get(row.id) ?? []).map((note) => ({
        id: note.id,
        body: note.body,
        createdAt: note.createdAt,
        authorSide: note.authorAccountId === row.seller_account_id ? 'sell' : 'buy',
      })),
    ),
  );
}

async function hasOpenDispute(db: D1Database, orderId: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS found FROM market_disputes WHERE order_id = ? AND status = 'open'")
    .bind(orderId)
    .first<{ found: number }>();
  return Boolean(row);
}

export async function shipOrder(
  db: D1Database,
  accountId: string,
  orderId: string,
  now = Date.now(),
): Promise<MarketOrderView> {
  const row = await readOrderRow(db, orderId);
  if (!row) throw new MarketError('ORDER_NOT_FOUND', '订单不存在');
  if (row.seller_account_id !== accountId) throw new MarketError('NOT_SELLER', '只有卖家可以发货');
  // 幂等：重复点发货返回当前状态
  if (row.status === 'shipped') return orderView(db, row, accountId);
  if (row.status === 'completed') throw new MarketError('ORDER_NOT_SHIPPABLE', '订单已完成，不能再发货');
  if (row.status === 'cancelled') throw new MarketError('ORDER_NOT_SHIPPABLE', '订单已取消，不能再发货');

  await db
    .prepare(
      `UPDATE market_orders SET status = 'shipped', shipped_at = ?
        WHERE id = ? AND status = 'settling'`,
    )
    .bind(now, orderId)
    .run();
  // 并发：撤单先落库时这里要报 409，而不是把 cancelled 当 shipped 返回
  const finalRow = await readOrderRow(db, orderId);
  if (!finalRow || finalRow.status !== 'shipped') {
    if (finalRow?.status === 'cancelled') {
      throw new MarketError('ORDER_NOT_SHIPPABLE', '订单已取消，不能再发货');
    }
    if (finalRow?.status === 'completed') {
      throw new MarketError('ORDER_NOT_SHIPPABLE', '订单已完成，不能再发货');
    }
    throw new MarketError('ORDER_NOT_SHIPPABLE', '订单状态已变化，请刷新后重试');
  }
  return orderView(db, finalRow, accountId);
}

interface TransitionStatements {
  statements: D1PreparedStatement[];
  /** 本次请求的幂等锚（已写进流水 / 效果表）；后续语句以它存在为条件。 */
  anchorId: string;
  anchorTable: 'ledger' | 'effects';
}

async function completionStatements(
  db: D1Database,
  row: OrderRow,
  now: number,
  allowOpenDispute = false,
): Promise<TransitionStatements> {
  const disputeGuard = allowOpenDispute
    ? ''
    : "AND NOT EXISTS (SELECT 1 FROM market_disputes WHERE order_id = ? AND status = 'open')";
  const disputeBinds = allowOpenDispute ? [] : [row.id];
  if (row.kind === 'free' || row.price <= 0) {
    const effectId = `complete-free:${newId()}`;
    const gate = 'EXISTS (SELECT 1 FROM market_order_effects WHERE id = ?)';
    return {
      anchorId: effectId,
      anchorTable: 'effects',
      statements: [
        db
          .prepare(
            `UPDATE market_orders SET status = 'completed', completed_at = ?
              WHERE id = ? AND status IN ('settling', 'shipped') ${disputeGuard}`,
          )
          .bind(now, row.id, ...disputeBinds),
        db
          .prepare(
            `INSERT OR IGNORE INTO market_order_effects (id, order_id, kind, created_at)
             SELECT ?, ?, 'complete_free', ?
              WHERE EXISTS (
                SELECT 1 FROM market_orders WHERE id = ? AND status = 'completed' AND completed_at = ?
              )`,
          )
          .bind(effectId, row.id, now, row.id, now),
        db
          .prepare(
            `UPDATE market_listings SET status = 'sold', updated_at = ?
              WHERE id = ? AND ${gate}`,
          )
          .bind(now, row.listing_id, effectId),
        db
          .prepare('INSERT OR IGNORE INTO market_seller_stats (account_id, updated_at) VALUES (?, ?)')
          .bind(row.seller_account_id, now),
        db
          .prepare(
            `UPDATE market_seller_stats SET free_given_count = free_given_count + 1, updated_at = ?
              WHERE account_id = ? AND ${gate}`,
          )
          .bind(now, row.seller_account_id, effectId),
      ],
    };
  }
  const sellLedgerId = `sell:${newId()}`;
  const gate = 'EXISTS (SELECT 1 FROM points_ledger WHERE id = ?)';
  return {
    anchorId: sellLedgerId,
    anchorTable: 'ledger',
    statements: [
      db
        .prepare(
          `UPDATE market_orders SET status = 'completed', completed_at = ?
            WHERE id = ? AND status IN ('settling', 'shipped') ${disputeGuard}`,
        )
        .bind(now, row.id, ...disputeBinds),
      // 卖出流水只允许一笔；本请求的 nonce 没写进去，后面的加分全部不执行（重复确认幂等）
      db
        .prepare(
          `INSERT OR IGNORE INTO points_ledger (id, account_id, delta, kind, ref_id, created_at)
           SELECT ?, ?, ?, 'sell', ?, ?
            WHERE EXISTS (
              SELECT 1 FROM market_orders
               WHERE id = ? AND status = 'completed' AND completed_at = ?
            )`,
        )
        .bind(sellLedgerId, row.seller_account_id, row.price, row.id, now, row.id, now),
      db
        .prepare(
          `UPDATE points_accounts SET available = available + ?, updated_at = ?
            WHERE account_id = ? AND ${gate} ${disputeGuard}`,
        )
        .bind(row.price, now, row.seller_account_id, sellLedgerId, ...disputeBinds),
      db
        .prepare(
          `UPDATE points_accounts SET settling = settling - ?, updated_at = ?
            WHERE account_id = ? AND ${gate} ${disputeGuard}`,
        )
        .bind(row.price, now, row.buyer_account_id, sellLedgerId, ...disputeBinds),
      db
        .prepare(
          `UPDATE market_listings SET status = 'sold', updated_at = ?
            WHERE id = ? AND ${gate}`,
        )
        .bind(now, row.listing_id, sellLedgerId),
      db
        .prepare('INSERT OR IGNORE INTO market_seller_stats (account_id, updated_at) VALUES (?, ?)')
        .bind(row.seller_account_id, now),
      db
        .prepare(
          `UPDATE market_seller_stats SET completed_count = completed_count + 1, updated_at = ?
            WHERE account_id = ? AND ${gate}`,
        )
        .bind(now, row.seller_account_id, sellLedgerId),
      db
        .prepare(
          `INSERT OR IGNORE INTO market_price_stats (order_id, egg_game_id, price, completed_at)
           SELECT o.id, CAST(json_extract(l.egg_snapshot, '$.eggGameId') AS INTEGER), o.price, ?
             FROM market_orders o JOIN market_listings l ON l.id = o.listing_id
            WHERE o.id = ? AND o.price > 0
              AND CAST(json_extract(l.egg_snapshot, '$.eggGameId') AS INTEGER) > 0
              AND ${gate}`,
        )
        .bind(now, row.id, sellLedgerId),
    ],
  };
}

async function cancellationStatements(
  db: D1Database,
  row: OrderRow,
  now: number,
  actor: { accountId: string; isBuyer: boolean } | null,
  allowOpenDispute = false,
): Promise<TransitionStatements> {
  const disputeGuard = allowOpenDispute
    ? ''
    : "AND NOT EXISTS (SELECT 1 FROM market_disputes WHERE order_id = ? AND status = 'open')";
  const disputeBinds = allowOpenDispute ? [] : [row.id];
  const roleGuard = actor
    ? `AND ${actor.isBuyer ? 'buyer_account_id' : 'seller_account_id'} = ?`
    : '';
  const actorBinds = actor ? [actor.accountId] : [];
  const statusGuard = actor && actor.isBuyer ? "status = 'settling'" : "status IN ('settling', 'shipped')";
  if (row.kind === 'free' || row.price <= 0) {
    const effectId = `cancel-free:${newId()}`;
    const gate = 'EXISTS (SELECT 1 FROM market_order_effects WHERE id = ?)';
    return {
      anchorId: effectId,
      anchorTable: 'effects',
      statements: [
        db
          .prepare(
            `UPDATE market_orders SET status = 'cancelled', cancelled_at = ?
              WHERE id = ? AND ${statusGuard} ${roleGuard} ${disputeGuard}`,
          )
          .bind(now, row.id, ...actorBinds, ...disputeBinds),
        db
          .prepare(
            `INSERT OR IGNORE INTO market_order_effects (id, order_id, kind, created_at)
             SELECT ?, ?, 'cancel_free', ?
              WHERE EXISTS (
                SELECT 1 FROM market_orders WHERE id = ? AND status = 'cancelled' AND cancelled_at = ?
              )`,
          )
          .bind(effectId, row.id, now, row.id, now),
        db
          .prepare(
            `UPDATE market_listings SET status = 'active', updated_at = ?
              WHERE id = ? AND ${gate}`,
          )
          .bind(now, row.listing_id, effectId),
        db
          .prepare('INSERT OR IGNORE INTO market_seller_stats (account_id, updated_at) VALUES (?, ?)')
          .bind(row.seller_account_id, now),
        db
          .prepare(
            `UPDATE market_seller_stats SET cancelled_count = cancelled_count + 1, updated_at = ?
              WHERE account_id = ? AND ${gate}`,
          )
          .bind(now, row.seller_account_id, effectId),
      ],
    };
  }
  const refundLedgerId = `refund:${newId()}`;
  const gate = 'EXISTS (SELECT 1 FROM points_ledger WHERE id = ?)';
  return {
    anchorId: refundLedgerId,
    anchorTable: 'ledger',
    statements: [
      db
        .prepare(
          `UPDATE market_orders SET status = 'cancelled', cancelled_at = ?
            WHERE id = ? AND ${statusGuard} ${roleGuard} ${disputeGuard}`,
        )
        .bind(now, row.id, ...actorBinds, ...disputeBinds),
      db
        .prepare(
          `INSERT OR IGNORE INTO points_ledger (id, account_id, delta, kind, ref_id, created_at)
           SELECT ?, ?, ?, 'refund', ?, ?
            WHERE EXISTS (
              SELECT 1 FROM market_orders
               WHERE id = ? AND status = 'cancelled' AND cancelled_at = ?
            )`,
        )
        .bind(refundLedgerId, row.buyer_account_id, row.price, row.id, now, row.id, now),
      // 只有本请求的退款流水真的写进去了，才退回余额（重复撤单 / 并发撤单都不会重复退款）
      db
        .prepare(
          `UPDATE points_accounts
              SET available = available + ?, settling = settling - ?, updated_at = ?
            WHERE account_id = ? AND ${gate} ${disputeGuard}`,
        )
        .bind(row.price, row.price, now, row.buyer_account_id, refundLedgerId, ...disputeBinds),
      db
        .prepare(
          `UPDATE market_listings SET status = 'active', updated_at = ?
            WHERE id = ? AND ${gate}`,
        )
        .bind(now, row.listing_id, refundLedgerId),
      db
        .prepare('INSERT OR IGNORE INTO market_seller_stats (account_id, updated_at) VALUES (?, ?)')
        .bind(row.seller_account_id, now),
      db
        .prepare(
          `UPDATE market_seller_stats SET cancelled_count = cancelled_count + 1, updated_at = ?
            WHERE account_id = ? AND ${gate}`,
        )
        .bind(now, row.seller_account_id, refundLedgerId),
    ],
  };
}

export interface ConfirmOrderResult {
  order: MarketOrderView;
  points: PointsView;
}

export async function confirmOrder(
  db: D1Database,
  accountId: string,
  orderId: string,
  now = Date.now(),
): Promise<ConfirmOrderResult> {
  const row = await readOrderRow(db, orderId);
  if (!row) throw new MarketError('ORDER_NOT_FOUND', '订单不存在');
  if (row.buyer_account_id !== accountId) throw new MarketError('NOT_BUYER', '只有买家可以确认收货');
  if (row.status === 'completed') {
    return {
      order: await orderView(db, row, accountId),
      points: row.kind === 'free' ? await peekPoints(db, accountId) : await readPoints(db, accountId, now),
    };
  }
  if (row.status === 'cancelled') throw new MarketError('ORDER_CANCELLED', '订单已取消');
  if (await hasOpenDispute(db, orderId)) {
    throw new MarketError('DISPUTE_OPEN', '订单争议处理中，暂不能确认收货');
  }
  // 买家可以在卖家发货前直接确认收货（settling → completed）；seller 侧仍可先点发货。
  // 见 docs/方案/集市-交易流程-2026-12-06.md §12.3 与用户 2026-12-07 22:5x 拍板。

  if (row.kind !== 'free') {
    await ensurePointsAccount(db, row.seller_account_id, now);
    await ensurePointsAccount(db, row.buyer_account_id, now);
  }
  const transition = await completionStatements(db, row, now);
  try {
    await db.batch(transition.statements);
  } catch (error) {
    if (/CHECK constraint failed/i.test(String(error))) {
      throw new MarketError('INCONSISTENT_BALANCE', '积分账户数据异常，请联系管理员');
    }
    throw error;
  }
  const finalRow = await readOrderRow(db, orderId);
  if (!finalRow || finalRow.status !== 'completed') {
    if (finalRow?.status === 'cancelled') throw new MarketError('ORDER_CANCELLED', '订单已取消');
    if (await hasOpenDispute(db, orderId)) {
      throw new MarketError('DISPUTE_OPEN', '订单争议处理中，暂不能确认收货');
    }
    throw new MarketError('ORDER_NOT_SHIPPABLE', '订单状态已变化，请刷新后重试');
  }
  try {
    await grantWeeklyTradeReward(db, {
      sellerAccountId: finalRow.seller_account_id,
      buyerAccountId: finalRow.buyer_account_id,
      orderId: finalRow.id,
      isFree: finalRow.kind === 'free' || finalRow.price <= 0,
      now,
    });
  } catch (error) {
    console.error('market confirmOrder weekly trade reward:', error);
  }
  return {
    order: await orderView(db, finalRow, accountId),
    points:
      finalRow.kind === 'free'
        ? await peekPoints(db, accountId)
        : await readPoints(db, accountId, now),
  };
}

export async function cancelOrder(
  db: D1Database,
  accountId: string,
  orderId: string,
  now = Date.now(),
): Promise<ConfirmOrderResult> {
  const row = await readOrderRow(db, orderId);
  if (!row) throw new MarketError('ORDER_NOT_FOUND', '订单不存在');
  const isBuyer = row.buyer_account_id === accountId;
  const isSeller = row.seller_account_id === accountId;
  if (!isBuyer && !isSeller) throw new MarketError('NOT_ORDER_PARTY', '不是这笔订单的买卖双方');
  // 幂等：重复撤单返回当前状态，不再退款
  if (row.status === 'cancelled') {
    return {
      order: await orderView(db, row, accountId),
      points: row.kind === 'free' ? await peekPoints(db, accountId) : await readPoints(db, accountId, now),
    };
  }
  if (row.status === 'completed') throw new MarketError('ORDER_COMPLETED', '订单已完成，不能撤单');
  if (await hasOpenDispute(db, orderId)) {
    throw new MarketError('DISPUTE_OPEN', '订单争议处理中，暂不能取消');
  }
  if (isBuyer && row.status === 'shipped') {
    throw new MarketError('CANCEL_NOT_ALLOWED', '卖家已发货，请确认收货；有异议可发起申诉');
  }

  if (row.kind !== 'free') await ensurePointsAccount(db, row.buyer_account_id, now);
  const transition = await cancellationStatements(db, row, now, { accountId, isBuyer });
  try {
    await db.batch(transition.statements);
  } catch (error) {
    if (/CHECK constraint failed/i.test(String(error))) {
      throw new MarketError('INCONSISTENT_BALANCE', '积分账户数据异常，请联系管理员');
    }
    throw error;
  }
  const finalRow = await readOrderRow(db, orderId);
  if (!finalRow || finalRow.status !== 'cancelled') {
    if (finalRow?.status === 'completed') throw new MarketError('ORDER_COMPLETED', '订单已完成，不能撤单');
    if (await hasOpenDispute(db, orderId)) {
      throw new MarketError('DISPUTE_OPEN', '订单争议处理中，暂不能取消');
    }
    throw new MarketError('CANCEL_NOT_ALLOWED', '订单状态已变化，请刷新后重试');
  }
  return {
    order: await orderView(db, finalRow, accountId),
    points:
      finalRow.kind === 'free'
        ? await peekPoints(db, accountId)
        : await readPoints(db, accountId, now),
  };
}

// ---------- 评价 ----------

export interface RatingView {
  rating: MarketRatingValue;
  note: string;
  createdAt: number;
}

export async function rateOrder(
  db: D1Database,
  accountId: string,
  orderId: string,
  input: { rating: unknown; note?: unknown },
  now = Date.now(),
): Promise<{ rating: RatingView; sellerStats: SellerStatsView }> {
  if (typeof input.rating !== 'string' || !RATING_VALUES.includes(input.rating as MarketRatingValue)) {
    throw new MarketError('INVALID_INPUT', '评价只能是好 / 一般 / 差');
  }
  const rating = input.rating as MarketRatingValue;
  const note = textOf(input.note, '评价内容', RATING_NOTE_MAX);
  const row = await readOrderRow(db, orderId);
  if (!row) throw new MarketError('ORDER_NOT_FOUND', '订单不存在');
  if (row.buyer_account_id !== accountId) throw new MarketError('NOT_BUYER', '只有买家可以评价');
  if (row.status !== 'completed') throw new MarketError('RATING_NOT_ALLOWED', '订单完成后才能评价');
  if (row.kind === 'free' || row.price <= 0) {
    throw new MarketError('RATING_NOT_ALLOWED', '免费赠送订单不支持评价');
  }
  const existing = await db
    .prepare('SELECT order_id FROM market_ratings WHERE order_id = ?')
    .bind(orderId)
    .first<{ order_id: string }>();
  if (existing) throw new MarketError('ALREADY_RATED', '这笔订单已经评价过了');

  const effectId = `rating:${newId()}`;
  const gate = 'EXISTS (SELECT 1 FROM market_order_effects WHERE id = ?)';
  try {
    await db.batch([
      db
        .prepare(
          `INSERT OR IGNORE INTO market_ratings
             (order_id, buyer_account_id, seller_account_id, rating, note, created_at)
           SELECT ?, ?, ?, ?, ?, ?
            WHERE EXISTS (
              SELECT 1 FROM market_orders
               WHERE id = ? AND buyer_account_id = ? AND status = 'completed' AND price > 0
            )`,
        )
        .bind(
          orderId,
          row.buyer_account_id,
          row.seller_account_id,
          rating,
          note,
          now,
          orderId,
          accountId,
        ),
      db
        .prepare(
          `INSERT OR IGNORE INTO market_order_effects (id, order_id, kind, created_at)
           SELECT ?, ?, 'rating', ?
            WHERE EXISTS (SELECT 1 FROM market_ratings WHERE order_id = ? AND created_at = ?)`,
        )
        .bind(effectId, orderId, now, orderId, now),
      db
        .prepare('INSERT OR IGNORE INTO market_seller_stats (account_id, updated_at) VALUES (?, ?)')
        .bind(row.seller_account_id, now),
      db
        .prepare(
          `UPDATE market_seller_stats
              SET rated_count = rated_count + 1,
                  good_count = good_count + ?,
                  neutral_count = neutral_count + ?,
                  bad_count = bad_count + ?,
                  updated_at = ?
            WHERE account_id = ? AND ${gate}`,
        )
        .bind(
          rating === 'good' ? 1 : 0,
          rating === 'neutral' ? 1 : 0,
          rating === 'bad' ? 1 : 0,
          now,
          row.seller_account_id,
          effectId,
        ),
    ]);
  } catch (error) {
    if (/UNIQUE constraint failed/i.test(String(error))) {
      throw new MarketError('ALREADY_RATED', '这笔订单已经评价过了');
    }
    throw error;
  }
  const saved = await db
    .prepare('SELECT rating, note, created_at FROM market_ratings WHERE order_id = ?')
    .bind(orderId)
    .first<{ rating: MarketRatingValue; note: string; created_at: number }>();
  if (!saved) {
    // 并发：另一个请求先写了 / 订单状态被改；再读一次
    const nowExisting = await db
      .prepare('SELECT order_id FROM market_ratings WHERE order_id = ?')
      .bind(orderId)
      .first<{ order_id: string }>();
    if (nowExisting) throw new MarketError('ALREADY_RATED', '这笔订单已经评价过了');
    throw new MarketError('RATING_NOT_ALLOWED', '这笔订单不能评价');
  }
  return {
    rating: { rating: saved.rating, note: saved.note, createdAt: saved.created_at },
    sellerStats: await readSellerStats(db, row.seller_account_id),
  };
}

// ---------- 申诉 / 争议 ----------

export async function openDispute(
  db: D1Database,
  accountId: string,
  orderId: string,
  input: { reason: unknown; statement?: unknown },
  now = Date.now(),
): Promise<{ dispute: DisputeView; order: MarketOrderView }> {
  if (
    typeof input.reason !== 'string' ||
    !DISPUTE_REASONS.includes(input.reason as MarketDisputeReason)
  ) {
    throw new MarketError('INVALID_INPUT', '申诉原因无效');
  }
  const reason = input.reason as MarketDisputeReason;
  const statement = textOf(input.statement, '申诉陈述', DISPUTE_STATEMENT_MAX);
  const row = await readOrderRow(db, orderId);
  if (!row) throw new MarketError('ORDER_NOT_FOUND', '订单不存在');
  if (row.buyer_account_id !== accountId) {
    throw new MarketError('NOT_BUYER', '只有买家可以发起申诉');
  }

  const readDispute = async (): Promise<(DisputeView & { orderId: string }) | null> => {
    const d = await db
      .prepare(
        `SELECT order_id, opened_by, reason, statement, status, created_at, resolved_at,
                resolver, resolution_note
           FROM market_disputes WHERE order_id = ?`,
      )
      .bind(orderId)
      .first<{
        order_id: string;
        opened_by: string;
        reason: string;
        statement: string;
        status: string;
        created_at: number;
        resolved_at: number | null;
        resolver: string | null;
        resolution_note: string | null;
      }>();
    if (!d) return null;
    return {
      orderId: d.order_id,
      reason: d.reason as MarketDisputeReason,
      statement: d.statement,
      status: d.status as MarketDisputeStatus,
      createdAt: d.created_at,
      resolvedAt: d.resolved_at,
      resolver: d.resolver,
      resolutionNote: d.resolution_note,
      openedBy: d.opened_by,
    };
  };

  const existing = await readDispute();
  if (existing) {
    if (existing.status !== 'open') {
      throw new MarketError('DISPUTE_NOT_ALLOWED', '这笔订单的申诉已处理，不能再次申诉');
    }
    // 重复提交幂等：同一单只保留一条 open（或不重复产生第二条）
    const { orderId: _orderId, ...dispute } = existing;
    void _orderId;
    const fresh = await readOrderRow(db, orderId);
    return { dispute, order: await orderView(db, fresh ?? row, accountId) };
  }
  if (row.status !== 'shipped') {
    throw new MarketError('DISPUTE_NOT_ALLOWED', '只有卖家已送出、等待确认的订单可以发起申诉');
  }

  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO market_disputes
         (order_id, opened_by, reason, statement, status, created_at)
       SELECT ?, ?, ?, ?, 'open', ?
        WHERE EXISTS (
          SELECT 1 FROM market_orders WHERE id = ? AND buyer_account_id = ? AND status = 'shipped'
        )
          AND NOT EXISTS (SELECT 1 FROM market_disputes WHERE order_id = ?)`,
    )
    .bind(orderId, accountId, reason, statement, now, orderId, accountId, orderId)
    .run();
  const created = (result.meta.changes ?? 0) > 0;
  const saved = await readDispute();
  if (!saved) {
    if (!created) {
      throw new MarketError('DISPUTE_NOT_ALLOWED', '只有卖家已送出、等待确认的订单可以发起申诉');
    }
    throw new MarketError('DISPUTE_NOT_ALLOWED', '申诉提交失败，请稍后重试');
  }
  const { orderId: _orderId2, ...dispute } = saved;
  void _orderId2;
  if (created) {
    try {
      await enqueueMarketEvent(db, {
        order: {
          id: row.id,
          buyerAccountId: row.buyer_account_id,
          sellerAccountId: row.seller_account_id,
          price: row.price,
          createdAt: row.created_at,
          eggSnapshot: parseSnapshot(row.egg_snapshot),
        },
        kind: 'market.dispute.opened',
        targetAccountId: row.buyer_account_id,
        otherAccountId: row.seller_account_id,
        message: '买家已对订单发起申诉，等待管理员处理；处理前双方不能自行确认或取消',
        now,
      });
    } catch (error) {
      console.error('market event:', error);
    }
  }
  return { dispute, order: await orderView(db, row, accountId) };
}

export interface ResolveDisputeInput {
  orderId: string;
  resolution: 'refund' | 'release';
  resolver: string;
  resolutionNote?: string;
  now?: number;
}

export interface ResolveDisputeResult {
  order: MarketOrderView;
  dispute: DisputeView;
}

const readDisputeView = async (db: D1Database, orderId: string): Promise<DisputeView | null> => {
  const d = await db
    .prepare(
      `SELECT opened_by, reason, statement, status, created_at, resolved_at,
              resolver, resolution_note
         FROM market_disputes WHERE order_id = ?`,
    )
    .bind(orderId)
    .first<{
      opened_by: string;
      reason: string;
      statement: string;
      status: string;
      created_at: number;
      resolved_at: number | null;
      resolver: string | null;
      resolution_note: string | null;
    }>();
  if (!d) return null;
  return {
    reason: d.reason as MarketDisputeReason,
    statement: d.statement,
    status: d.status as MarketDisputeStatus,
    createdAt: d.created_at,
    resolvedAt: d.resolved_at,
    resolver: d.resolver,
    resolutionNote: d.resolution_note,
    openedBy: d.opened_by,
  };
};

/**
 * 管理员裁定（受保护入口调用，绝不暴露给普通登录用户）。
 * - refund：复用取消退款（付费退积分；免费只改状态）；release：复用确认结算（付费放款；免费只记免费送出）。
 * - 幂等：同一结论重复调用返回当前结果；相反结论 / 已结清订单拒绝，不会二次动钱。
 */
export async function resolveDispute(
  db: D1Database,
  input: ResolveDisputeInput,
): Promise<ResolveDisputeResult> {
  const now = input.now ?? Date.now();
  if (input.resolution !== 'refund' && input.resolution !== 'release') {
    throw new MarketError('INVALID_INPUT', '裁定结果无效');
  }
  const resolver = textOf(input.resolver, '处理人', 60) || 'admin';
  const resolutionNote = textOf(input.resolutionNote, '处理说明', 200);
  const expectedStatus: MarketDisputeStatus =
    input.resolution === 'refund' ? 'resolved_refund' : 'resolved_release';
  const dispute = await readDisputeView(db, input.orderId);
  if (!dispute) throw new MarketError('DISPUTE_NOT_FOUND', '这笔订单没有申诉');
  const order = await readOrderRow(db, input.orderId);
  if (!order) throw new MarketError('ORDER_NOT_FOUND', '订单不存在');

  if (dispute.status !== 'open') {
    if (dispute.status === expectedStatus) {
      return {
        order: await orderView(db, order, order.buyer_account_id),
        dispute,
      };
    }
    throw new MarketError('DISPUTE_ALREADY_RESOLVED', '这笔申诉已裁定，不能改判');
  }
  if (order.status !== 'shipped') {
    throw new MarketError('DISPUTE_NOT_ALLOWED', '订单状态已变化，无法裁定');
  }

  if (order.kind !== 'free' && order.price > 0) {
    if (input.resolution === 'release') {
      await ensurePointsAccount(db, order.seller_account_id, now);
      await ensurePointsAccount(db, order.buyer_account_id, now);
    } else {
      await ensurePointsAccount(db, order.buyer_account_id, now);
    }
  }
  const transition =
    input.resolution === 'release'
      ? await completionStatements(db, order, now, true)
      : await cancellationStatements(db, order, now, null, true);
  const disputeUpdate = db
    .prepare(
      `UPDATE market_disputes
          SET status = ?, resolved_at = ?, resolver = ?, resolution_note = ?
        WHERE order_id = ? AND status = 'open'
          AND EXISTS (${
            transition.anchorTable === 'ledger'
              ? 'SELECT 1 FROM points_ledger WHERE id = ?'
              : 'SELECT 1 FROM market_order_effects WHERE id = ?'
          })`,
    )
    .bind(expectedStatus, now, resolver, resolutionNote, input.orderId, transition.anchorId);
  try {
    await db.batch([...transition.statements, disputeUpdate]);
  } catch (error) {
    if (/CHECK constraint failed/i.test(String(error))) {
      throw new MarketError('INCONSISTENT_BALANCE', '积分账户数据异常，请联系管理员');
    }
    throw error;
  }
  const finalOrder = await readOrderRow(db, input.orderId);
  const finalDispute = await readDisputeView(db, input.orderId);
  if (!finalDispute || finalDispute.status !== expectedStatus || !finalOrder) {
    if (finalDispute && finalDispute.status !== 'open' && finalDispute.status !== expectedStatus) {
      throw new MarketError('DISPUTE_ALREADY_RESOLVED', '这笔申诉已裁定，不能改判');
    }
    if (finalDispute && finalDispute.status === expectedStatus && finalOrder) {
      return {
        order: await orderView(db, finalOrder, finalOrder.buyer_account_id),
        dispute: finalDispute,
      };
    }
    throw new MarketError('DISPUTE_ALREADY_RESOLVED', '这笔申诉已处理，不能重复裁定');
  }
  try {
    await enqueueMarketEvent(db, {
      order: {
        id: finalOrder.id,
        buyerAccountId: finalOrder.buyer_account_id,
        sellerAccountId: finalOrder.seller_account_id,
        price: finalOrder.price,
        createdAt: finalOrder.created_at,
        eggSnapshot: parseSnapshot(finalOrder.egg_snapshot),
      },
      kind: 'market.dispute.resolved',
      targetAccountId: finalOrder.buyer_account_id,
      otherAccountId: finalOrder.seller_account_id,
      message:
        input.resolution === 'refund'
          ? '申诉已处理：订单取消并退回买家（免费赠送不涉及积分）'
          : '申诉已处理：订单完成并结算给卖家（免费赠送不涉及积分）',
      now,
    });
  } catch (error) {
    console.error('market event:', error);
  }
  return {
    order: await orderView(db, finalOrder, finalOrder.buyer_account_id),
    dispute: finalDispute,
  };
}

// ---------- 订单备注（卖家快捷交付语） ----------

export async function addOrderNote(
  db: D1Database,
  accountId: string,
  orderId: string,
  bodyRaw: unknown,
  now = Date.now(),
): Promise<OrderNoteView> {
  const body = textOf(bodyRaw, '订单备注', ORDER_NOTE_MAX);
  if (!body) throw new MarketError('INVALID_INPUT', '备注不能为空');
  const row = await readOrderRow(db, orderId);
  if (!row) throw new MarketError('ORDER_NOT_FOUND', '订单不存在');
  if (row.seller_account_id !== accountId) {
    throw new MarketError('NOT_SELLER', '只有卖家可以添加交付备注');
  }
  const id = newId();
  await db
    .prepare(
      `INSERT INTO market_order_notes (id, order_id, author_account_id, body, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(id, orderId, accountId, body, now)
    .run();
  try {
    await enqueueMarketEvent(db, {
      order: {
        id: row.id,
        buyerAccountId: row.buyer_account_id,
        sellerAccountId: row.seller_account_id,
        price: row.price,
        createdAt: row.created_at,
        eggSnapshot: parseSnapshot(row.egg_snapshot),
      },
      kind: 'market.order.note',
      targetAccountId: row.buyer_account_id,
      otherAccountId: row.seller_account_id,
      message: `卖家在订单里留了备注：${body}`,
      eventKey: id,
      now,
    });
  } catch (error) {
    console.error('market event:', error);
  }
  return { id, body, createdAt: now, authorSide: 'sell' };
}
