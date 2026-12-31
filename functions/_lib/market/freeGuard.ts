/**
 * 免费赠送服务端频控（T-20261223-05；2026-12-29 适配 20 颗挂单 / 卖家 20 笔 / 买家 5 笔上限）。
 *
 * 只统计两种「免费赠送操作」：免费上架（list）与免费领取下单（order）；付费交易不经过这里。
 * 复用现有 `rate_limits` 表，每个窗口一条原子 UPSERT 完成「计数 + 判定」（与 util.rateLimit 同语义）：
 * - hour：自然小时，起点对齐整点；
 * - day：北京时间自然日，起点对齐 UTC+8 的 00:00。
 *
 * 阈值分拆口径（不误伤正常挂满/领满上限，仅拦截短时高频反复上下架/刷领）：
 * - 免费上架（list）：每小时 25 次 / 北京自然日 60 次（高于单账号 20 颗 active 上限，支持一次批量挂满 20 颗）；
 * - 免费领取（order）：每小时 6 次 / 北京自然日 20 次（高于单买家 5 笔进行中上限，拦截反复领退刷单）。
 *
 * 频控表读写出错时失败开放（放行），不因限流基础设施异常打死正常免费赠送。
 */

export const FREE_LIST_RATE_LIMIT_PER_HOUR = 25;
export const FREE_LIST_RATE_LIMIT_PER_DAY = 60;
export const FREE_ORDER_RATE_LIMIT_PER_HOUR = 6;
export const FREE_ORDER_RATE_LIMIT_PER_DAY = 20;

export const FREE_LIST_RATE_LIMIT_MESSAGE =
  `免费赠送上架操作太频繁，请稍后再试（每小时最多 ${FREE_LIST_RATE_LIMIT_PER_HOUR} 次，每天最多 ${FREE_LIST_RATE_LIMIT_PER_DAY} 次）`;
export const FREE_ORDER_RATE_LIMIT_MESSAGE =
  `免费赠送领取操作太频繁，请稍后再试（每小时最多 ${FREE_ORDER_RATE_LIMIT_PER_HOUR} 次，每天最多 ${FREE_ORDER_RATE_LIMIT_PER_DAY} 次）`;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const BEIJING_OFFSET_MS = 8 * HOUR_MS;

export type MarketFreeGuardAction = 'list' | 'order';
export type MarketFreeGuardResult = 'ok' | 'hour' | 'day';

interface FreeRateLimitConfig {
  prefix: string;
  perHour: number;
  perDay: number;
  message: string;
}

const ACTION_CONFIG: Record<MarketFreeGuardAction, FreeRateLimitConfig> = {
  list: {
    prefix: 'market:free-list',
    perHour: FREE_LIST_RATE_LIMIT_PER_HOUR,
    perDay: FREE_LIST_RATE_LIMIT_PER_DAY,
    message: FREE_LIST_RATE_LIMIT_MESSAGE,
  },
  order: {
    prefix: 'market:free-order',
    perHour: FREE_ORDER_RATE_LIMIT_PER_HOUR,
    perDay: FREE_ORDER_RATE_LIMIT_PER_DAY,
    message: FREE_ORDER_RATE_LIMIT_MESSAGE,
  },
};

export function freeRateLimitMessage(action: MarketFreeGuardAction): string {
  return ACTION_CONFIG[action].message;
}

/** 两个固定窗口的起点（毫秒）；now 由调用方传入，便于测试注入固定时间。 */
export function marketFreeRateWindows(now: number): { hourStart: number; dayStart: number } {
  const hourStart = now - (((now % HOUR_MS) + HOUR_MS) % HOUR_MS);
  const dayStart = Math.floor((now + BEIJING_OFFSET_MS) / DAY_MS) * DAY_MS - BEIJING_OFFSET_MS;
  return { hourStart, dayStart };
}

/**
 * 一条 UPSERT 同时完成计数与窗口单调前进：
 * - 新窗口（excluded.window_start > 现有值）：重置 count = 1 并推进 window_start；
 * - 同窗口（excluded.window_start = 现有值）：count + 1；
 * - 迟到的旧窗口写（excluded.window_start < 现有值）：保持现有 window_start 与 count 不回退。
 * 返回当前窗口计数是否仍未超过 limit；不使用「先读后写」，并发下不会丢计数。
 */
async function bumpWindow(
  db: D1Database,
  bucket: string,
  windowStart: number,
  limit: number,
): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE
           WHEN excluded.window_start > rate_limits.window_start THEN 1
           WHEN excluded.window_start = rate_limits.window_start THEN rate_limits.count + 1
           ELSE rate_limits.count
         END,
         window_start = CASE
           WHEN excluded.window_start > rate_limits.window_start THEN excluded.window_start
           ELSE rate_limits.window_start
         END
       RETURNING count`,
    )
    .bind(bucket, windowStart)
    .first<{ count: number }>();
  return (row?.count ?? 1) <= limit;
}

/**
 * 消费一次当前账号对应操作的频控额度。
 * 返回 'hour' / 'day' 表示超出对应窗口（调用方抛 MarketError('FREE_RATE_LIMITED')）；
 * 频控表不可用/查询写入异常时按现有 rateLimit 语义失败开放，返回 'ok'。
 */
export async function consumeMarketFreeRateLimit(
  db: D1Database,
  action: MarketFreeGuardAction,
  accountId: string,
  now: number,
): Promise<MarketFreeGuardResult> {
  const { hourStart, dayStart } = marketFreeRateWindows(now);
  const { prefix, perHour, perDay } = ACTION_CONFIG[action];
  try {
    const hourOk = await bumpWindow(db, `${prefix}:${accountId}:hour`, hourStart, perHour);
    if (!hourOk) return 'hour';
    const dayOk = await bumpWindow(db, `${prefix}:${accountId}:day`, dayStart, perDay);
    if (!dayOk) return 'day';
    return 'ok';
  } catch {
    // 限流本身出问题不应该把功能打死：与 util.rateLimit 一样放行并继续。
    return 'ok';
  }
}
