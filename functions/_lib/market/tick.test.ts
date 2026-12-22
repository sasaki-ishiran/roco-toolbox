// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { handleEggBotBridge } from '../eggBotBridge';
import { createListing, placeOrder, readPoints, shipOrder } from './store';
import { handleMarketTick, runMarketTick } from './tick';
import type { Env } from '../util';
import { asD1, openFullDb, type SqliteDatabase } from './testing/sqliteD1';

/**
 * 集市 tick（2026-12-08）：
 * 两段提醒（settling 催卖家发货 / shipped 催买家确认）+ 72h 退款 + 发货后 48h 自动确认。
 */

const NOW = Date.UTC(2026, 11, 8, 0, 0, 0);
const HOUR = 3_600_000;
const TICK_TOKEN = 'market-tick-token-0123456789';
const BOT_TOKEN = 'bot-token-0123456789abcdef';

const eggSnapshot = {
  eggGameId: 3001,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  labelSource: 'manual',
  location: 'bag',
  status: 'available',
  kind: 'ordinary',
  gameAccountKey: 'uid:100001',
};

async function setup(price = 30): Promise<{
  db: SqliteDatabase;
  d1: D1Database;
  env: Env;
  orderId: string;
  listingId: string;
}> {
  const db = openFullDb();
  const d1 = asD1(db);
  const env = { DB: d1, MARKET_TICK_TOKEN: TICK_TOKEN, EGG_BOT_BRIDGE_TOKEN: BOT_TOKEN } as Env;
  const listing = await createListing(d1, {
    accountId: 'acc-seller',
    eggKey: 'egg-tick-1',
    eggSnapshot,
    price,
    now: NOW,
  });
  const order = await placeOrder(d1, { buyerRole: '收蛋角色', buyerAccountId: 'acc-buyer', listingId: listing.id, now: NOW });
  return { db, d1, env, orderId: order.order.id, listingId: listing.id };
}

interface NotificationRow {
  id: string;
  group_id: string;
  trade_id: string;
  side: string;
  payload_json: string;
  status: string;
}

function notifications(
  db: SqliteDatabase,
  kind?: string,
): Array<NotificationRow & { payload: Record<string, any> }> {
  const rows = db
    .prepare(
      'SELECT id, group_id, trade_id, side, payload_json, status FROM egg_patrol_notifications ORDER BY created_at ASC, id ASC',
    )
    .all() as unknown as NotificationRow[];
  return rows
    .map((row) => ({ ...row, payload: JSON.parse(row.payload_json) as Record<string, any> }))
    .filter((row) => (kind ? row.payload.kind === kind : true));
}

const tickRequest = (token?: string): Request =>
  new Request('https://example.com/api/market/tick', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

const claimRequest = (): Request =>
  new Request('https://example.com/api/egg-bot/claim', {
    method: 'POST',
    headers: { Authorization: `Bearer ${BOT_TOKEN}` },
    body: JSON.stringify({ botId: '2946301083', qqGroupId: '1124313894' }),
  });

async function claimKinds(env: Env, now: number): Promise<string[]> {
  const response = await handleEggBotBridge(claimRequest(), env, now);
  const body = (await response.json()) as { events: Array<Record<string, any>> };
  return body.events.map((event) => String(event.kind));
}

describe('tick 鉴权', () => {
  test('无 token / 错 token 一律 401，正确 token 200', async () => {
    const db = openFullDb();
    const env = { DB: asD1(db), MARKET_TICK_TOKEN: TICK_TOKEN } as Env;

    const missing = await handleMarketTick(tickRequest(), env, NOW);
    expect(missing.status).toBe(401);
    expect(await missing.json()).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });

    const wrong = await handleMarketTick(tickRequest('wrong-token'), env, NOW);
    expect(wrong.status).toBe(401);

    const good = await handleMarketTick(tickRequest(TICK_TOKEN), env, NOW);
    expect(good.status).toBe(200);
    expect(await good.json()).toMatchObject({ ok: true, reminded: 0, autoConfirmed: 0, refunded: 0, errors: 0 });

    // 未配置 secret 时 fail-closed：带了正确值也 401
    const unset = await handleMarketTick(tickRequest(TICK_TOKEN), { DB: asD1(db) } as Env, NOW);
    expect(unset.status).toBe(401);
    db.close();
  });

  test('GET 返回 405', async () => {
    const db = openFullDb();
    const env = { DB: asD1(db), MARKET_TICK_TOKEN: TICK_TOKEN } as Env;
    const response = await handleMarketTick(
      new Request('https://example.com/api/market/tick', {
        method: 'GET',
        headers: { Authorization: `Bearer ${TICK_TOKEN}` },
      }),
      env,
      NOW,
    );
    expect(response.status).toBe(405);
    db.close();
  });
});

describe('未发货：ship.remind 催卖家', () => {
  test('settling 0/8/16/24h 各一条，收件人卖家，重复 tick 不重复', async () => {
    const { db, env, orderId } = await setup();
    await claimKinds(env, NOW); // 先领走 created，后面只核对两类提醒
    db.prepare("UPDATE egg_patrol_notifications SET status='sent' WHERE side='market-order-created'").run();
    const ids: string[] = [];

    for (const hours of [0, 8, 16, 24]) {
      const result = await runMarketTick(env, NOW + hours * HOUR);
      expect(result.reminded).toBe(1);
      const reminds = notifications(db, 'market.ship.remind');
      const latest = reminds[reminds.length - 1];
      ids.push(latest.id);
      expect(latest.id).toBe(`market:ship.remind:${orderId}:${hours / 8}`);
      expect(latest.payload).toMatchObject({
        kind: 'market.ship.remind',
        orderId,
        uids: ['100001'],
        sellerUid: '100001',
        buyerUid: '200002',
        attempt: hours / 8,
      });
      expect(latest.side).toBe('market-ship-remind');
    }

    const repeat = await runMarketTick(env, NOW + 24 * HOUR);
    expect(repeat.reminded).toBe(0);
    expect(notifications(db, 'market.ship.remind').map((row) => row.id)).toEqual(ids);
    expect(notifications(db, 'market.confirm.remind')).toHaveLength(0);

    // 机器人 claim：两类互不串，此刻应只领到 ship.remind
    expect((await claimKinds(env, NOW + 24 * HOUR)).sort()).toEqual(
      Array(4).fill('market.ship.remind').sort(),
    );
    db.close();
  });
});

describe('已发货：confirm.remind 催买家', () => {
  test('shipped 后 0/8/16/24h 各一条，收件人买家，不混入 ship.remind', async () => {
    const { db, d1, env, orderId } = await setup();
    await claimKinds(env, NOW); // 先领走 created
    db.prepare("UPDATE egg_patrol_notifications SET status='sent' WHERE side='market-order-created'").run();
    await shipOrder(d1, 'acc-seller', orderId, NOW);

    for (const hours of [0, 8, 16, 24]) {
      const result = await runMarketTick(env, NOW + hours * HOUR);
      expect(result.reminded).toBe(1);
      const reminds = notifications(db, 'market.confirm.remind');
      const latest = reminds[reminds.length - 1];
      expect(latest.id).toBe(`market:confirm.remind:${orderId}:${hours / 8}`);
      expect(latest.payload).toMatchObject({
        kind: 'market.confirm.remind',
        orderId,
        uids: ['200002'],
        attempt: hours / 8,
      });
      expect(latest.side).toBe('market-confirm-remind');
    }

    const repeat = await runMarketTick(env, NOW + 24 * HOUR);
    expect(repeat.reminded).toBe(0);
    expect(notifications(db, 'market.confirm.remind')).toHaveLength(4);
    expect(notifications(db, 'market.ship.remind')).toHaveLength(0);

    // 机器人 claim：此刻应只领到 confirm.remind
    expect((await claimKinds(env, NOW + 24 * HOUR)).sort()).toEqual(
      Array(4).fill('market.confirm.remind').sort(),
    );
    db.close();
  });
});

describe('已发货 48h 自动确认', () => {
  test('按发货时间算 48h：确认收货、卖家到账、listing sold、事件只一条', async () => {
    const { db, d1, env, orderId, listingId } = await setup();
    await shipOrder(d1, 'acc-seller', orderId, NOW + HOUR);

    const result = await runMarketTick(env, NOW + 49 * HOUR);
    expect(result.autoConfirmed).toBe(1);
    expect(result.refunded).toBe(0);
    expect(await readPoints(d1, 'acc-buyer', NOW + 49 * HOUR)).toEqual({ available: 70, settling: 0 });
    expect(await readPoints(d1, 'acc-seller', NOW + 49 * HOUR)).toEqual({ available: 130, settling: 0 });
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listingId)).toMatchObject({
      status: 'sold',
    });

    const overdue = notifications(db, 'market.confirm.overdue');
    expect(overdue).toHaveLength(1);
    expect(overdue[0].id).toBe(`market:confirm.overdue:${orderId}:0`);
    expect(overdue[0].side).toBe('market-confirm-overdue');
    expect(overdue[0].payload).toMatchObject({
      kind: 'market.confirm.overdue',
      orderId,
      price: 30,
      uids: ['100001', '200002'],
      autoConfirmAt: NOW + 49 * HOUR,
    });

    const again = await runMarketTick(env, NOW + 50 * HOUR);
    expect(again.autoConfirmed).toBe(0);
    expect(notifications(db, 'market.confirm.overdue')).toHaveLength(1);
    db.close();
  });
});

describe('未发货 72h 退款', () => {
  test('settling 到 48h 不自动确认；72h 全额退回、订单 cancelled、listing 恢复在售', async () => {
    const { db, d1, env, orderId, listingId } = await setup();

    // 48h 仍 settling：不自动确认（见回执口径）
    const at48 = await runMarketTick(env, NOW + 48 * HOUR);
    expect(at48.autoConfirmed).toBe(0);
    expect(at48.refunded).toBe(0);
    expect(notifications(db, 'market.ship.remind').length).toBeGreaterThan(0);
    expect(notifications(db, 'market.confirm.remind')).toHaveLength(0);

    const result = await runMarketTick(env, NOW + 72 * HOUR);
    expect(result.refunded).toBe(1);
    expect(result.autoConfirmed).toBe(0);
    expect(await readPoints(d1, 'acc-buyer', NOW + 72 * HOUR)).toEqual({ available: 100, settling: 0 });
    expect(db.prepare('SELECT status FROM market_orders WHERE id = ?').get(orderId)).toMatchObject({
      status: 'cancelled',
    });
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listingId)).toMatchObject({
      status: 'active',
    });

    const timeout = notifications(db, 'market.ship.timeout');
    expect(timeout).toHaveLength(1);
    expect(timeout[0].id).toBe(`market:ship.timeout:${orderId}:0`);
    expect(timeout[0].side).toBe('market-ship-timeout');
    expect(timeout[0].payload).toMatchObject({
      kind: 'market.ship.timeout',
      orderId,
      uids: ['100001', '200002'],
      refundAmount: 30,
      price: 30,
    });

    const again = await runMarketTick(env, NOW + 73 * HOUR);
    expect(again.refunded).toBe(0);
    expect(notifications(db, 'market.ship.timeout')).toHaveLength(1);
    db.close();
  });

  test('已发货 73h：自动确认优先，不退款', async () => {
    const { db, d1, env, orderId } = await setup();
    await shipOrder(d1, 'acc-seller', orderId, NOW + HOUR);

    const result = await runMarketTick(env, NOW + 73 * HOUR);
    expect(result.autoConfirmed).toBe(1);
    expect(result.refunded).toBe(0);
    expect(notifications(db, 'market.confirm.overdue')).toHaveLength(1);
    expect(notifications(db, 'market.ship.timeout')).toHaveLength(0);
    db.close();
  });
});

describe('事件入队与机器人 claim', () => {
  test('下单立即产 market.order.created，字段完整；机器人 claim 能领到', async () => {
    const { db, env, orderId } = await setup();
    const created = notifications(db, 'market.order.created');
    expect(created).toHaveLength(1);
    expect(created[0].id).toBe(`market:order.created:${orderId}:0`);
    expect(created[0].side).toBe('market-order-created');
    expect(created[0].payload).toMatchObject({
      kind: 'market.order.created',
      orderId,
      price: 30,
      uids: ['100001'],
      sellerUid: '100001',
      buyerUid: '200002',
    });
    expect(created[0].payload.message).toContain('有人买了你的蛋');

    expect(await claimKinds(env, NOW)).toEqual(['market.order.created']);
    db.close();
  });
});
