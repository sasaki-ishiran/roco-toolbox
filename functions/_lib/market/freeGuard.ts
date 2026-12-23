/**
 * 免费赠送服务端频控（T-20261223-05）。
 *
 * 只统计两种「免费赠送操作」：免费上架（list）与免费领取下单（order）；付费交易不经过这里。
 * 复用现有 `rate_limits` 表，每个窗口一条原子 UPSERT 完成「计数 + 判定」（与 util.rateLimit 同语义）：
 * - hour：自然小时，起点对齐整点；
 * - day：北京时间自然日，起点对齐 UTC+8 的 00:00。
 * 频控表读写出错时失败开放（放行），不因限流基础设施异常打死正常免费赠送。
 */

export const FREE_RATE_LIMIT_PER_HOUR = 6;
export const FREE_RATE_LIMIT_PER_DAY = 20;
export const FREE_RATE_LIMIT_MESSAGE =
  '免费赠送操作太频繁，请稍后再试（每小时最多 6 次，每天最多 20 次）';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const BEIJING_OFFSET_MS = 8 * HOUR_MS;

export type MarketFreeGuardAction = 'list' | 'order';
export type MarketFreeGuardResult = 'ok' | 'hour' | 'day';

const BUCKET_PREFIX: Record<MarketFreeGuardAction, string> = {
  list: 'market:free-list',
  order: 'market:free-order',
};

/** 两个固定窗口的起点（毫秒）；now 由调用方传入，便于测试注入固定时间。 */
export function marketFreeRateWindows(now: number): { hourStart: number; dayStart: number } {
  const hourStart = now - (((now % HOUR_MS) + HOUR_MS) % HOUR_MS);
  const dayStart = Math.floor((now + BEIJING_OFFSET_MS) / DAY_MS) * DAY_MS - BEIJING_OFFSET_MS;
  return { hourStart, dayStart };
}

/**
 * 一条 UPSERT 同时完成计数与窗口回绕（window_start 变了就从 1 重新计）。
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
         count = CASE WHEN rate_limits.window_start = excluded.window_start
                      THEN rate_limits.count + 1 ELSE 1 END,
         window_start = excluded.window_start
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
  const prefix = BUCKET_PREFIX[action];
  try {
    const hourOk = await bumpWindow(
      db,
      `${prefix}:${accountId}:hour`,
      hourStart,
      FREE_RATE_LIMIT_PER_HOUR,
    );
    if (!hourOk) return 'hour';
    const dayOk = await bumpWindow(
      db,
      `${prefix}:${accountId}:day`,
      dayStart,
      FREE_RATE_LIMIT_PER_DAY,
    );
    if (!dayOk) return 'day';
    return 'ok';
  } catch {
    // 限流本身出问题不应该把功能打死：与 util.rateLimit 一样放行并继续。
    return 'ok';
  }
}
