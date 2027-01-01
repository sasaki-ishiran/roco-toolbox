// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { claimNotificationRows, handleEggBotBridge, includeMarketOf } from './eggBotBridge';
import { createListing, placeOrder } from './market/store';
import type { Env } from './util';
import { asD1, openFullDb, type SqliteDatabase } from './market/testing/sqliteD1';

/**
 * claim 的 includeMarket 过滤（2026-12-08，BOT 关开关时不再空转）。
 * 只测选行 SQL：market-* 行按开关排除，reminder / exchange 永远保留。
 */

const NOW = Date.UTC(2026, 11, 8, 0, 0, 0);
const BOT_ID = '2946301083';
const QQ_GROUP_ID = '1124313894';

function seedNotification(db: SqliteDatabase, id: string, side: string, createdAt: number, payloadJson = '{}'): void {
  db.prepare(
    `INSERT INTO egg_patrol_notifications
       (id, group_id, binding_version, trade_id, side, uid, actor_id, payload_json, next_at, created_at)
      VALUES (?, 'g1', 'binding-1', ?, ?, 'uid:100001', 'acc-seller', ?, ?, ?)`,
  ).run(id, id, side, payloadJson, NOW, createdAt);
}

function claim(db: SqliteDatabase, includeMarket?: number): Promise<Array<{ id: string }>> {
  return claimNotificationRows(asD1(db), {
    botId: BOT_ID,
    qqGroupId: QQ_GROUP_ID,
    ...(includeMarket == null ? {} : { includeMarket }),
    now: NOW,
  });
}

async function openSeedDb(): Promise<SqliteDatabase> {
  const db = openFullDb();
  seedNotification(db, 'reminder', 'reminder', NOW);
  seedNotification(db, 'exchange', 'exchange-request', NOW + 1);
  seedNotification(db, 'market', 'market-order-created', NOW + 2);
  return db;
}

describe('claim includeMarket', () => {
  test('includeMarket: 0 → 不返回 market-*，但保留 reminder / exchange', async () => {
    const db = await openSeedDb();
    expect((await claim(db, 0)).map((row) => row.id)).toEqual(['reminder', 'exchange']);
    db.close();
  });

  test('不带 includeMarket → 默认 1，market-* 照常返回', async () => {
    const db = await openSeedDb();
    expect((await claim(db)).map((row) => row.id)).toEqual(['reminder', 'exchange', 'market']);
    db.close();
  });

  test('includeMarket: 1 → 返回 market-*；请求体解析兼容 false / 0 / "0"', async () => {
    const db = await openSeedDb();
    expect((await claim(db, 1)).map((row) => row.id)).toEqual(['reminder', 'exchange', 'market']);
    expect(includeMarketOf({})).toBe(1);
    expect(includeMarketOf({ includeMarket: 1 })).toBe(1);
    expect(includeMarketOf({ includeMarket: 0 })).toBe(0);
    expect(includeMarketOf({ includeMarket: false })).toBe(0);
    expect(includeMarketOf({ includeMarket: '0' })).toBe(0);
    db.close();
  });
});

describe('claim 清理失效通知', () => {
  const BOT_TOKEN = 'bot-token-0123456789abcdef';

  function seedStale(db: SqliteDatabase, index: number): void {
    db.prepare(
      `INSERT INTO egg_patrol_notifications
         (id, group_id, binding_version, trade_id, side, uid, actor_id, payload_json, next_at, created_at)
       VALUES (?, 'g1', 'binding-1', ?, 'market-order-created', 'uid:100001', 'acc-seller',
         '{"kind":"market.order.created","orderId":"missing-order"}', ?, ?)`,
    ).run(`stale-${index}`, `trade-stale-${index}`, NOW, NOW - 1000 + index);
  }

  async function claimBatch(env: Env, now: number): Promise<Array<{ id: string }>> {
    const response = await handleEggBotBridge(
      new Request('https://example.com/api/egg-bot/claim', {
        method: 'POST',
        headers: { Authorization: `Bearer ${BOT_TOKEN}` },
        body: JSON.stringify({ botId: BOT_ID, qqGroupId: QQ_GROUP_ID }),
      }),
      env,
      now,
    );
    return ((await response.json()) as { events: Array<{ id: string }> }).events;
  }

  test('20+ 条失效通知全部标为 expired，且不阻塞后续有效通知 claim', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const env = { DB: d1, EGG_BOT_BRIDGE_TOKEN: BOT_TOKEN } as Env;
    const staleCount = 21;
    for (let i = 0; i < staleCount; i += 1) seedStale(db, i);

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
    const listing = await createListing(d1, {
      accountId: 'acc-seller',
      eggKey: 'egg-stale-queue-valid',
      eggSnapshot,
      price: 30,
      now: NOW,
    });
    await placeOrder(d1, { buyerRole: '收蛋角色', buyerAccountId: 'acc-buyer', listingId: listing.id, now: NOW });

    const first = await claimBatch(env, NOW);
    expect(first).toHaveLength(0);
    const second = await claimBatch(env, NOW);
    expect(second).toHaveLength(1);
    expect(second[0]?.id).toBeTruthy();

    const staleRows = db
      .prepare("SELECT status, error_code, lease_until FROM egg_patrol_notifications WHERE id LIKE 'stale-%'")
      .all() as Array<{ status: string; error_code: string; lease_until: number }>;
    expect(staleRows).toHaveLength(staleCount);
    expect(staleRows.every((row) => row.status === 'expired')).toBe(true);
    expect(staleRows.every((row) => row.error_code === 'stale')).toBe(true);
    expect(staleRows.every((row) => row.lease_until === 0)).toBe(true);

    const valid = db
      .prepare('SELECT status FROM egg_patrol_notifications WHERE id = ?')
      .get(second[0]!.id) as { status: string };
    expect(valid.status).toBe('leased');
    db.close();
  });

  test('单条 payload_json 损坏不会让 claim 500，也不影响后续通知', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const env = { DB: d1, EGG_BOT_BRIDGE_TOKEN: BOT_TOKEN } as Env;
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
    const listing = await createListing(d1, {
      accountId: 'acc-seller',
      eggKey: 'egg-bad-payload-valid',
      eggSnapshot,
      price: 30,
      now: NOW,
    });
    await placeOrder(d1, { buyerRole: '收蛋角色', buyerAccountId: 'acc-buyer', listingId: listing.id, now: NOW });
    const order = db.prepare('SELECT id FROM market_orders WHERE listing_id = ?').get(listing.id) as { id: string };
    db.prepare('DELETE FROM egg_patrol_notifications').run();
    seedNotification(db, 'bad', 'reminder', NOW + 3, '{not-json');
    seedNotification(db, 'after', 'market-order-created', NOW + 4,
      JSON.stringify({ kind: 'market.order.created', orderId: order.id }));
    const response = await handleEggBotBridge(
      new Request('https://example.com/api/egg-bot/claim', {
        method: 'POST',
        headers: { Authorization: `Bearer ${BOT_TOKEN}` },
        body: JSON.stringify({ botId: BOT_ID, qqGroupId: QQ_GROUP_ID }),
      }),
      env,
      NOW,
    );
    expect(response.status).toBe(200);
    const payload = await response.json() as { ok: boolean; events: Array<{ id: string }> };
    expect(payload.ok).toBe(true);
    expect(payload.events.map((row) => row.id)).not.toContain('bad');
    expect(payload.events.map((row) => row.id)).toContain('after');
    const badRow = db
      .prepare('SELECT status, error_code FROM egg_patrol_notifications WHERE id = ?')
      .get('bad') as Record<string, unknown>;
    expect(badRow.status).toBe('failed');
    expect(badRow.error_code).toBe('invalid-payload');
    db.close();
  });
});
