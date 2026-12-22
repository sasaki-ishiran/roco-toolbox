// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { handleEggBotBridge } from './eggBotBridge';
import { cancelOrder, createListing, placeOrder } from './market/store';
import { enqueueMarketEvent, marketEggName, type MarketEventOrder } from './market/events';
import type { Env } from './util';
import { asD1, openFullDb } from './market/testing/sqliteD1';

/**
 * P0（2026-12-08）：market 事件必须能被 claim 领走。
 * 根因是 currentNotification 把 market 落到 patrol taskKey 分支；这里用真 SQLite +
 * 实际 claim 验证「事件数 > 0、attempts 增长、订单结束后不再返回」。
 */

const NOW = Date.UTC(2026, 11, 8, 0, 0, 0);
const BOT_TOKEN = 'bot-token-0123456789abcdef';
const BOT_ID = '2946301083';
const QQ_GROUP_ID = '1124313894';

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

function envFor(db: ReturnType<typeof openFullDb>): Env {
  return { DB: asD1(db), EGG_BOT_BRIDGE_TOKEN: BOT_TOKEN } as Env;
}

async function place(price = 30) {
  const db = openFullDb();
  const d1 = asD1(db);
  const listing = await createListing(d1, {
    accountId: 'acc-seller',
    eggKey: `egg-claim-${price}`,
    eggSnapshot,
    price,
    now: NOW,
  });
  const order = (await placeOrder(d1, { buyerRole: '收蛋角色', buyerAccountId: 'acc-buyer', listingId: listing.id, now: NOW })).order;
  return { db, d1, env: envFor(db), order };
}

async function claim(
  env: Env,
  now: number,
  extra: Record<string, unknown> = {},
): Promise<Record<string, any>> {
  const response = await handleEggBotBridge(
    new Request('https://example.com/api/egg-bot/claim', {
      method: 'POST',
      headers: { Authorization: `Bearer ${BOT_TOKEN}` },
      body: JSON.stringify({ botId: BOT_ID, qqGroupId: QQ_GROUP_ID, ...extra }),
    }),
    env,
    now,
  );
  return (await response.json()) as Record<string, any>;
}

describe('market 事件 claim', () => {
  test('两条 market.created 能被 claim 到（events=2），租约落库；ack 后 attempts+1', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const env = envFor(db);
    for (const key of ['egg-claim-a', 'egg-claim-b']) {
      const listing = await createListing(d1, {
        accountId: 'acc-seller',
        eggKey: key,
        eggSnapshot,
        price: 30,
        now: NOW,
      });
      await placeOrder(d1, { buyerRole: '收蛋角色', buyerAccountId: 'acc-buyer', listingId: listing.id, now: NOW });
    }

    const body = await claim(env, NOW);
    expect(body.events).toHaveLength(2);
    expect(body.events.every((event: Record<string, any>) => event.kind === 'market.order.created')).toBe(true);
    for (const event of body.events as Array<Record<string, any>>) {
      expect(
        db
          .prepare('SELECT status, lease_token FROM egg_patrol_notifications WHERE id = ?')
          .get(String(event.id)),
      ).toMatchObject({ status: 'leased', lease_token: String(event.leaseToken) });
    }

    // claim 只租约；ack 才 attempts+1（沿用现有桥语义）
    const first = body.events[0] as Record<string, any>;
    await handleEggBotBridge(
      new Request('https://example.com/api/egg-bot/ack', {
        method: 'POST',
        headers: { Authorization: `Bearer ${BOT_TOKEN}` },
        body: JSON.stringify({ id: first.id, leaseToken: first.leaseToken, outcome: 'sent' }),
      }),
      env,
      NOW + 1000,
    );
    expect(
      db.prepare('SELECT attempts FROM egg_patrol_notifications WHERE id = ?').get(String(first.id)),
    ).toMatchObject({ attempts: 1 });
    db.close();
  });

  test('订单已 cancelled：order.created 不再返回，attempts 保持 0', async () => {
    const { db, d1, env, order } = await place();
    await cancelOrder(d1, 'acc-buyer', order.id, NOW + 1000);

    const body = await claim(env, NOW + 2000);
    expect(body.events).toHaveLength(0);
    expect(
      db.prepare("SELECT attempts FROM egg_patrol_notifications WHERE side='market-order-created'").get(),
    ).toMatchObject({ attempts: 0 });
    db.close();
  });

  test('includeMarket:false 时仍被过滤（不回归）', async () => {
    const { db, env, order } = await place();
    const body = await claim(env, NOW, { includeMarket: false });
    expect(body.events).toHaveLength(0);
    expect(
      db.prepare("SELECT attempts FROM egg_patrol_notifications WHERE trade_id = ?").get(order.id),
    ).toMatchObject({ attempts: 0 });
    db.close();
  });

  test('同一订单同一 kind 只留一条（重复 enqueue 返回 false）', async () => {
    const { db, d1, order } = await place();
    const eventOrder: MarketEventOrder = {
      id: order.id,
      buyerAccountId: order.buyerAccountId,
      sellerAccountId: order.sellerAccountId,
      price: order.price,
      createdAt: order.createdAt,
      eggSnapshot: order.eggSnapshot,
    };
    const again = await enqueueMarketEvent(d1, {
      order: eventOrder,
      kind: 'market.order.created',
      targetAccountId: order.sellerAccountId,
      otherAccountId: order.buyerAccountId,
      message: `有人买了你的蛋：${marketEggName(order.eggSnapshot)}`,
      now: NOW + 1000,
    });
    expect(again).toBe(false);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM egg_patrol_notifications WHERE trade_id = ? AND side='market-order-created'").get(order.id),
    ).toMatchObject({ n: 1 });
    db.close();
  });
});
