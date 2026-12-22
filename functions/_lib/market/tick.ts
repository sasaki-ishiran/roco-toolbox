/**
 * 集市定时任务（2026-12-08）。
 *
 * Cloudflare Pages Functions 没有 cron，所以由外部常驻方每分钟调 `POST /api/market/tick`；
 * 本文件只做「到点结算 + 产事件」，鉴权用 `MARKET_TICK_TOKEN`（未配置一律 401）。
 *
 * 规则（2026-12-08 用户 10:5x 拍板：两段都要）：
 * - 未发货：settling 距下单 0 / 8 / 16 / 24h → market.ship.remind（@卖家，催发货）；
 * - 未发货超时：settling 距下单 72h → 取消退款；
 * - 已发货：shipped 距发货 0 / 8 / 16 / 24h → market.confirm.remind（@买家，催确认）；
 * - 已发货超时：shipped 距发货 48h → 自动确认收货。
 * 两类提醒只补「最高到期档」，避免离线后一次刷 4 条。
 *
 * 为什么 settling 不在 48h 自动确认：方案 §12.3 的「未发货就退款」与 72h 规则要求
 * settling 保留到 72h 退款；若按 brief 表把 settling 也纳入 48h 自动确认，72h 退款永远不会触发。
 * 这一点已写进回执，等用户拍板；要改只需把下面的 autoConfirm 条件加上 settling。
 */
import { type Env, timingSafeEqual } from '../util';
import { cancelOrder, confirmOrder } from './store';
import {
  enqueueMarketEvent,
  marketEggName,
  type MarketEventOrder,
} from './events';

export const REMIND_ATTEMPTS_HOURS = [0, 8, 16, 24] as const;
export const AUTO_CONFIRM_HOURS = 48;
export const REFUND_HOURS = 72;
const HOUR = 3_600_000;

interface OpenOrderRow {
  id: string;
  buyer_account_id: string;
  seller_account_id: string;
  price: number;
  created_at: number;
  shipped_at: number | null;
  status: 'settling' | 'shipped';
  egg_snapshot: string;
}

export interface MarketTickResult {
  reminded: number;
  autoConfirmed: number;
  refunded: number;
  errors: number;
}

const snapshotOf = (raw: string): unknown => {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
};

const orderOf = (row: OpenOrderRow): MarketEventOrder => ({
  id: row.id,
  buyerAccountId: row.buyer_account_id,
  sellerAccountId: row.seller_account_id,
  price: row.price,
  createdAt: row.created_at,
  eggSnapshot: snapshotOf(row.egg_snapshot),
});

/** 最高到期档；0h 档在 age=0 时就成立。 */
export function highestRemindAttempt(ageMs: number): number | null {
  let attempt: number | null = null;
  REMIND_ATTEMPTS_HOURS.forEach((hours, index) => {
    if (ageMs >= hours * HOUR) attempt = index;
  });
  return attempt;
}

async function safeEnqueue(
  db: D1Database,
  input: Parameters<typeof enqueueMarketEvent>[1],
): Promise<boolean> {
  try {
    return await enqueueMarketEvent(db, input);
  } catch (error) {
    // 事件失败不能影响订单结算；下一次 tick / 机器人重试仍可补
    console.error('market event:', error);
    return false;
  }
}

export async function runMarketTick(
  env: Env,
  now = Date.now(),
): Promise<MarketTickResult> {
  const rows = await env.DB.prepare(
    `SELECT o.id, o.buyer_account_id, o.seller_account_id, o.price, o.created_at,
            o.shipped_at, o.status, l.egg_snapshot
       FROM market_orders o
       JOIN market_listings l ON l.id = o.listing_id
      WHERE o.status IN ('settling', 'shipped')
        AND NOT EXISTS (
          SELECT 1 FROM market_disputes d WHERE d.order_id = o.id AND d.status = 'open'
        )
      ORDER BY o.created_at ASC, o.id ASC
      LIMIT 500`,
  ).all<OpenOrderRow>();

  let reminded = 0;
  let autoConfirmed = 0;
  let refunded = 0;
  let errors = 0;

  for (const row of rows.results) {
    const order = orderOf(row);
    const age = now - row.created_at;
    const shippedAt = row.shipped_at ?? row.created_at;
    const sinceShip = row.status === 'shipped' ? now - shippedAt : 0;
    const eggName = marketEggName(order.eggSnapshot);

    try {
      // 发货后 48h 自动确认优先：shipped 的单子先确认，绝不进入退款。
      if (row.status === 'shipped' && sinceShip >= AUTO_CONFIRM_HOURS * HOUR) {
        await safeEnqueue(env.DB, {
          order,
          kind: 'market.confirm.overdue',
          targetAccountId: order.buyerAccountId,
          otherAccountId: order.sellerAccountId,
          autoConfirmAt: shippedAt + AUTO_CONFIRM_HOURS * HOUR,
          message:
            row.price > 0
              ? `订单超过 ${AUTO_CONFIRM_HOURS} 小时未确认，系统已自动确认收货；${order.price} 积分已结算给卖家，如未收到请尽快申诉`
              : `订单超过 ${AUTO_CONFIRM_HOURS} 小时未确认，系统已自动确认收货；免费赠送不涉及积分，如未收到请尽快申诉`,
          now,
        });
        const confirmed = await confirmOrder(env.DB, order.buyerAccountId, order.id, now);
        if (confirmed.order.status === 'completed') autoConfirmed += 1;
        continue;
      }

      // 未发货退款：settling 到 72h 直接取消并全额退回。
      if (row.status === 'settling' && age >= REFUND_HOURS * HOUR) {
        await safeEnqueue(env.DB, {
          order,
          kind: 'market.ship.timeout',
          targetAccountId: order.sellerAccountId,
          otherAccountId: order.buyerAccountId,
          ...(row.price > 0 ? { refundAmount: order.price } : {}),
          message:
            row.price > 0
              ? `订单超时未发货，已自动取消并退款 ${order.price} 积分`
              : '订单超时未发货，已自动取消；免费赠送不涉及积分',
          now,
        });
        const cancelled = await cancelOrder(env.DB, order.sellerAccountId, order.id, now);
        if (cancelled.order.status === 'cancelled') refunded += 1;
        continue;
      }

      if (row.status === 'settling') {
        const attempt = highestRemindAttempt(age);
        if (attempt == null) continue;
        const waited = Math.max(0, Math.floor(age / HOUR));
        const inserted = await safeEnqueue(env.DB, {
          order,
          kind: 'market.ship.remind',
          targetAccountId: order.sellerAccountId,
          otherAccountId: order.buyerAccountId,
          attempt,
          message: `你上架的${eggName}有新订单（买家已等待 ${waited} 小时），请到「我的订单」点已发货`,
          now,
        });
        if (inserted) reminded += 1;
        continue;
      }

      if (row.status === 'shipped') {
        const attempt = highestRemindAttempt(sinceShip);
        if (attempt == null) continue;
        const inserted = await safeEnqueue(env.DB, {
          order,
          kind: 'market.confirm.remind',
          targetAccountId: order.buyerAccountId,
          otherAccountId: order.sellerAccountId,
          attempt,
          message: `卖家已发货：${eggName}，请在游戏里收蛋后到「我的订单」点「我已收到」${
            attempt > 0 ? `（第 ${attempt + 1}/4 次提醒）` : ''
          }`,
          now,
        });
        if (inserted) reminded += 1;
      }
    } catch (error) {
      errors += 1;
      console.error('market tick:', row.id, error);
    }
  }

  return { reminded, autoConfirmed, refunded, errors };
}

const fail = (status: number, code: string, error: string): Response => {
  const response = new Response(JSON.stringify({ ok: false, code, error }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
  return response;
};

export async function handleMarketTick(
  request: Request,
  env: Env,
  now = Date.now(),
): Promise<Response> {
  if (request.method.toUpperCase() !== 'POST') return fail(405, 'METHOD_NOT_ALLOWED', '只支持 POST');
  const secret = env.MARKET_TICK_TOKEN;
  const provided = request.headers.get('Authorization') ?? '';
  // fail-closed：未配置 / 太短 / 不匹配一律 401，且不暴露是哪一种
  if (!secret || secret.length < 24 || !timingSafeEqual(provided, `Bearer ${secret}`)) {
    return fail(401, 'UNAUTHENTICATED', 'tick 凭据无效');
  }
  const result = await runMarketTick(env, now);
  return new Response(JSON.stringify({ ok: true, ...result }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
