// @vitest-environment node
/**
 * T-20261223-05 · 免费赠送服务端频控验收（AC-FG-01..08）。
 *
 * 用真 SQLite（openMarketDb + 测试侧补建现有 schema 的 rate_limits 表）跑真实 store SQL，
 * 时间全部通过 now / Date.now mock 注入固定值；不依赖真实 Workers 网络与系统当前时间。
 */
import { describe, expect, test, vi } from 'vitest';
import { asD1, openMarketDb, type SqliteDatabase } from './testing/sqliteD1';
import {
  FREE_LIST_RATE_LIMIT_MESSAGE,
  FREE_LIST_RATE_LIMIT_PER_DAY,
  FREE_LIST_RATE_LIMIT_PER_HOUR,
  FREE_ORDER_RATE_LIMIT_MESSAGE,
  FREE_ORDER_RATE_LIMIT_PER_DAY,
  FREE_ORDER_RATE_LIMIT_PER_HOUR,
  consumeMarketFreeRateLimit,
} from './freeGuard';
import {
  FREE_LISTING_LIMIT,
  FREE_ORDER_BUYER_LIMIT,
  FREE_ORDER_SELLER_LIMIT,
  MarketError,
  cancelListing,
  cancelOrder,
  confirmOrder,
  createListing,
  placeOrder,
} from './store';
import { handleMarket } from './http';
import { sha256Hex, type Env } from '../util';

const NOW = Date.UTC(2026, 11, 23, 4, 15, 30); // 2026-12-23 12:15:30 Asia/Shanghai
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HOUR_START = Date.UTC(2026, 11, 23, 4, 0, 0);
const BJ_DAY_START = Date.UTC(2026, 11, 22, 16, 0, 0); // 2026-12-23 00:00 Asia/Shanghai
const LIST_RATE_LIMIT_MESSAGE = FREE_LIST_RATE_LIMIT_MESSAGE;
const ORDER_RATE_LIMIT_MESSAGE = FREE_ORDER_RATE_LIMIT_MESSAGE;

// 与 functions/schema.sql 的 rate_limits 定义一致（本任务不改 schema；openMarketDb 只建最小表，测试补建）。
const RATE_LIMITS_DDL = `
  CREATE TABLE IF NOT EXISTS rate_limits (
    bucket       TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count        INTEGER NOT NULL
  );
`;

const SELLER_TOKEN = 'guard-seller-token-0123456789';
const BUYER_TOKEN = 'guard-buyer-token-0123456789';
const OTHER_TOKEN = 'guard-other-token-0123456789';

function openGuardDb(): SqliteDatabase {
  const db = openMarketDb();
  db.exec(RATE_LIMITS_DDL);
  return db;
}

const okEgg = (overrides: Record<string, unknown> = {}) => ({
  eggGameId: 3001,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  labelSource: 'manual',
  location: 'bag',
  status: 'available',
  kind: 'ordinary',
  ...overrides,
});

function freeInput(
  accountId: string,
  eggKey: string,
  now = NOW,
  overrides: Record<string, unknown> = {},
) {
  return {
    accountId,
    eggKey,
    eggSnapshot: okEgg(),
    price: 0,
    kind: 'free' as const,
    now,
    ...overrides,
  };
}

function freeOffer(d1: D1Database, sellerId: string, eggKey: string, now = NOW) {
  return createListing(d1, freeInput(sellerId, eggKey, now));
}

function placeFree(d1: D1Database, buyerId: string, listingId: string, now = NOW) {
  return placeOrder(d1, {
    buyerAccountId: buyerId,
    listingId,
    buyerRole: '收蛋角色',
    now,
  });
}

function countRows(db: SqliteDatabase, sql: string, ...params: unknown[]): number {
  const row = db.prepare(sql).get(...params) as { n?: number | bigint } | undefined;
  return Number(row?.n ?? 0);
}

function rateRow(db: SqliteDatabase, bucket: string): { window_start: number; count: number } | undefined {
  return db.prepare('SELECT window_start, count FROM rate_limits WHERE bucket = ?').get(bucket) as
    | { window_start: number; count: number }
    | undefined;
}

function sideEffects(db: SqliteDatabase) {
  return {
    orders: countRows(db, 'SELECT COUNT(*) AS n FROM market_orders'),
    notifications: countRows(db, 'SELECT COUNT(*) AS n FROM egg_patrol_notifications'),
    pointsAccounts: countRows(db, 'SELECT COUNT(*) AS n FROM points_accounts'),
    pointsLedger: countRows(db, 'SELECT COUNT(*) AS n FROM points_ledger'),
    orderEffects: countRows(db, 'SELECT COUNT(*) AS n FROM market_order_effects'),
    sellerStats: countRows(db, 'SELECT COUNT(*) AS n FROM market_seller_stats'),
  };
}

async function rejectInfo(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof MarketError) return { code: error.code, message: error.message };
    throw error;
  }
  throw new Error('expected promise to reject');
}

/** 给最小测试库接通订单事件（egg_patrol_notifications），让「频控拒绝不写事件」可被观测。 */
function enableEvents(db: SqliteDatabase, accountIds: string[]): void {
  const stamp = NOW - 10_000;
  const member = db.prepare(
    'INSERT OR IGNORE INTO mother_group_members (group_id, account_id, display_name, joined_at) VALUES (?, ?, ?, ?)',
  );
  for (const accountId of accountIds) member.run('guard-events-group', accountId, accountId, stamp);
  db.prepare(
    `INSERT OR IGNORE INTO egg_bot_bindings
       (group_id, qq_group_id, bot_id, binding_version, enabled, updated_at)
     VALUES (?, ?, ?, ?, 1, ?)`,
  ).run('guard-events-group', '10001', '20001', 'guard-v1', stamp);
}

describe('AC-FG-01 免费上架自然小时上限', () => {
  test('同一小时前 25 次成功（含一次性挂满 20 条 active）、第 26 次 FREE_RATE_LIMITED；不占 eggKey，付费上架不受影响', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const accountId = 'acc-hour-seller';

    // 先一次性连续挂满 20 条 active 免费挂单，证明不误伤正常 20 颗上限。
    const activeIds: string[] = [];
    for (let i = 1; i <= FREE_LISTING_LIMIT; i += 1) {
      const created = await createListing(d1, freeInput(accountId, `free-hour-${i}`));
      expect(created).toMatchObject({ kind: 'free', price: 0, status: 'active' });
      activeIds.push(created.id);
    }
    // 下架 5 条再补挂 5 条，达到小时上限 25 次。
    for (let i = 0; i < FREE_LIST_RATE_LIMIT_PER_HOUR - FREE_LISTING_LIMIT; i += 1) {
      await cancelListing(d1, accountId, activeIds[i]!, NOW);
      const created = await createListing(d1, freeInput(accountId, `free-hour-relist-${i + 1}`));
      expect(created).toMatchObject({ kind: 'free', price: 0, status: 'active' });
    }
    // 释放 1 条 active 名额，保证不是被 FREE_LISTING_LIMIT 挡住，而是命中小时频控。
    await cancelListing(d1, accountId, activeIds[FREE_LIST_RATE_LIMIT_PER_HOUR - FREE_LISTING_LIMIT]!, NOW);

    expect(await rejectInfo(createListing(d1, freeInput(accountId, 'free-hour-26')))).toEqual({
      code: 'FREE_RATE_LIMITED',
      message: LIST_RATE_LIMIT_MESSAGE,
    });

    expect(
      countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE account_id = ? AND kind = 'free'", accountId),
    ).toBe(FREE_LIST_RATE_LIMIT_PER_HOUR);
    expect(countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE egg_key = 'free-hour-26'")).toBe(0);

    // 第 26 次被拒后这个 eggKey 仍可正常付费上架；付费上架连续 7 次都不受免费频控影响。
    const paid = await createListing(d1, {
      accountId,
      eggKey: 'free-hour-26',
      eggSnapshot: okEgg(),
      price: 30,
      now: NOW,
    });
    expect(paid).toMatchObject({ kind: 'points', price: 30, status: 'active' });
    for (let i = 2; i <= 7; i += 1) {
      const extra = await createListing(d1, {
        accountId,
        eggKey: `paid-hour-${i}`,
        eggSnapshot: okEgg(),
        price: 30,
        now: NOW,
      });
      expect(extra.kind).toBe('points');
    }

    expect(rateRow(db, `market:free-list:${accountId}:hour`)).toEqual({
      window_start: HOUR_START,
      count: FREE_LIST_RATE_LIMIT_PER_HOUR + 1,
    });
    expect(rateRow(db, `market:free-list:${accountId}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: FREE_LIST_RATE_LIMIT_PER_HOUR,
    });
    expect(
      countRows(db, 'SELECT COUNT(*) AS n FROM rate_limits WHERE bucket LIKE ?', `market:free-list:${accountId}:%`),
    ).toBe(2);
    db.close();
  });
});

describe('AC-FG-02 免费上架北京自然日上限与边界', () => {
  test('北京时间自然日 60 次后第 61 次被拒；到 23:59 仍拒，次日 00:00 放行并重置窗口', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const accountId = 'acc-day-seller';
    let seq = 0;

    for (let hour = 0; hour <= 1; hour += 1) {
      for (let i = 0; i < FREE_LIST_RATE_LIMIT_PER_HOUR; i += 1) {
        const now = BJ_DAY_START + hour * HOUR + 5 * 60_000;
        seq += 1;
        const created = await createListing(d1, freeInput(accountId, `day-${seq}`, now));
        await cancelListing(d1, accountId, created.id, now);
      }
    }
    const remaining = FREE_LIST_RATE_LIMIT_PER_DAY - FREE_LIST_RATE_LIMIT_PER_HOUR * 2;
    for (let i = 0; i < remaining; i += 1) {
      const now = BJ_DAY_START + 2 * HOUR + 5 * 60_000;
      seq += 1;
      const created = await createListing(d1, freeInput(accountId, `day-${seq}`, now));
      await cancelListing(d1, accountId, created.id, now);
    }
    expect(seq).toBe(FREE_LIST_RATE_LIMIT_PER_DAY);

    const atHour2 = BJ_DAY_START + 2 * HOUR + 10 * 60_000;
    expect(await rejectInfo(createListing(d1, freeInput(accountId, 'day-61', atHour2)))).toEqual({
      code: 'FREE_RATE_LIMITED',
      message: LIST_RATE_LIMIT_MESSAGE,
    });
    expect(countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE egg_key = 'day-61'")).toBe(0);
    expect(rateRow(db, `market:free-list:${accountId}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: FREE_LIST_RATE_LIMIT_PER_DAY + 1,
    });
    expect(rateRow(db, `market:free-list:${accountId}:hour`)).toEqual({
      window_start: BJ_DAY_START + 2 * HOUR,
      count: remaining + 1,
    });

    // 同一北京自然日 23:59 仍然受日上限约束（小时窗口虽已重置）。
    const late = BJ_DAY_START + DAY - 60_000;
    expect(await rejectInfo(createListing(d1, freeInput(accountId, 'day-late', late)))).toEqual({
      code: 'FREE_RATE_LIMITED',
      message: LIST_RATE_LIMIT_MESSAGE,
    });
    expect(countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE egg_key = 'day-late'")).toBe(0);

    // 北京次日 00:00（UTC 16:00）新日窗口：小时/日两行的 window_start 都切到次日。
    const nextDay = BJ_DAY_START + DAY;
    const next = await createListing(d1, freeInput(accountId, 'day-next', nextDay));
    expect(next).toMatchObject({ kind: 'free', status: 'active' });
    expect(rateRow(db, `market:free-list:${accountId}:day`)).toEqual({
      window_start: nextDay,
      count: 1,
    });
    expect(rateRow(db, `market:free-list:${accountId}:hour`)).toEqual({
      window_start: nextDay,
      count: 1,
    });
    expect(
      countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE account_id = ? AND kind = 'free'", accountId),
    ).toBe(FREE_LIST_RATE_LIMIT_PER_DAY + 1);
    db.close();
  });

  test('北京自然日按 UTC+8 00:00 对齐：跨 UTC 午夜（北京 08:00）不切日、不重置计数', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const accountId = 'acc-utc-midnight';
    const beforeUtcMidnight = Date.UTC(2026, 11, 22, 23, 30, 0); // 北京 2026-12-23 07:30
    const utcMidnight = Date.UTC(2026, 11, 23, 0, 5, 0); // 北京 2026-12-23 08:05（UTC 00:00 已过）
    let seq = 0;

    for (let i = 0; i < FREE_LIST_RATE_LIMIT_PER_HOUR; i += 1) {
      seq += 1;
      const created = await createListing(d1, freeInput(accountId, `utc-${seq}`, beforeUtcMidnight));
      await cancelListing(d1, accountId, created.id, beforeUtcMidnight);
    }
    for (let i = 0; i < FREE_LIST_RATE_LIMIT_PER_HOUR; i += 1) {
      seq += 1;
      const created = await createListing(d1, freeInput(accountId, `utc-${seq}`, utcMidnight));
      await cancelListing(d1, accountId, created.id, utcMidnight);
    }

    expect(rateRow(db, `market:free-list:${accountId}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: FREE_LIST_RATE_LIMIT_PER_HOUR * 2,
    });
    expect(rateRow(db, `market:free-list:${accountId}:hour`)).toEqual({
      window_start: Date.UTC(2026, 11, 23, 0, 0, 0),
      count: FREE_LIST_RATE_LIMIT_PER_HOUR,
    });

    // UTC 午夜后的同一北京日仍在累计；同小时第 26 次被小时窗口拒绝，日计数保持 50。
    expect(
      await rejectInfo(
        createListing(d1, freeInput(accountId, 'utc-51', utcMidnight + 10 * 60_000)),
      ),
    ).toEqual({ code: 'FREE_RATE_LIMITED', message: LIST_RATE_LIMIT_MESSAGE });
    expect(rateRow(db, `market:free-list:${accountId}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: FREE_LIST_RATE_LIMIT_PER_HOUR * 2,
    });
    db.close();
  });
});

describe('AC-FG-03 免费领取下单小时/日上限', () => {
  test('同一买家同一小时第 7 次 FREE_RATE_LIMITED；不生成订单/不锁挂单/不动积分/不写事件，卖家桶不被占', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const buyerAccountId = 'acc-free-order-hour-buyer';
    const sellers = Array.from({ length: 7 }, (_, i) => `acc-free-order-hour-seller-${i}`);
    enableEvents(db, [buyerAccountId, ...sellers]);

    for (let i = 0; i < 6; i += 1) {
      const listing = await freeOffer(d1, sellers[i], `order-hour-offer-${i}`);
      const placed = await placeFree(d1, buyerAccountId, listing.id);
      expect(placed.order).toMatchObject({ kind: 'free', price: 0, status: 'settling' });
      await cancelOrder(d1, buyerAccountId, placed.order.id, NOW);
    }

    const target = await freeOffer(d1, sellers[6], 'order-hour-offer-6');
    const before = sideEffects(db);
    expect(before.orders).toBe(6);
    expect(before.notifications).toBeGreaterThan(0); // 事件通路确实接通，拒绝后必须不新增

    expect(await rejectInfo(placeFree(d1, buyerAccountId, target.id))).toEqual({
      code: 'FREE_RATE_LIMITED',
      message: ORDER_RATE_LIMIT_MESSAGE,
    });

    expect(sideEffects(db)).toEqual(before);
    expect(before.pointsAccounts).toBe(0);
    expect(before.pointsLedger).toBe(0);
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(target.id)).toMatchObject({
      status: 'active',
    });
    expect(rateRow(db, `market:free-order:${buyerAccountId}:hour`)).toEqual({
      window_start: HOUR_START,
      count: 7,
    });
    expect(rateRow(db, `market:free-order:${buyerAccountId}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: 6,
    });
    expect(
      countRows(db, "SELECT COUNT(*) AS n FROM rate_limits WHERE bucket LIKE 'market:free-order:acc-free-order-hour-seller-%'"),
    ).toBe(0);
    db.close();
  });

  test('同一买家跨小时累计第 21 次被拒；北京次日 00:00 重置后放行', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const buyerAccountId = 'acc-free-order-day-buyer';
    let seq = 0;

    for (let hour = 0; hour <= 2; hour += 1) {
      for (let i = 0; i < 6; i += 1) {
        const now = BJ_DAY_START + hour * HOUR + 5 * 60_000;
        seq += 1;
        const listing = await freeOffer(d1, `acc-free-order-day-seller-${seq}`, `order-day-offer-${seq}`, now);
        const placed = await placeFree(d1, buyerAccountId, listing.id, now);
        await cancelOrder(d1, buyerAccountId, placed.order.id, now);
      }
    }
    for (let i = 0; i < 2; i += 1) {
      const now = BJ_DAY_START + 3 * HOUR + 5 * 60_000;
      seq += 1;
      const listing = await freeOffer(d1, `acc-free-order-day-seller-${seq}`, `order-day-offer-${seq}`, now);
      const placed = await placeFree(d1, buyerAccountId, listing.id, now);
      await cancelOrder(d1, buyerAccountId, placed.order.id, now);
    }
    expect(seq).toBe(20);

    const atHour3 = BJ_DAY_START + 3 * HOUR + 10 * 60_000;
    const target = await freeOffer(d1, 'acc-free-order-day-seller-target', 'order-day-offer-target', atHour3);
    const before = sideEffects(db);
    expect(await rejectInfo(placeFree(d1, buyerAccountId, target.id, atHour3))).toEqual({
      code: 'FREE_RATE_LIMITED',
      message: ORDER_RATE_LIMIT_MESSAGE,
    });
    expect(sideEffects(db)).toEqual(before);
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(target.id)).toMatchObject({
      status: 'active',
    });
    expect(rateRow(db, `market:free-order:${buyerAccountId}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: 21,
    });
    expect(rateRow(db, `market:free-order:${buyerAccountId}:hour`)).toEqual({
      window_start: BJ_DAY_START + 3 * HOUR,
      count: 3,
    });

    const nextDay = BJ_DAY_START + DAY;
    const nextListing = await freeOffer(
      d1,
      'acc-free-order-day-seller-next',
      'order-day-offer-next',
      nextDay,
    );
    const next = await placeFree(d1, buyerAccountId, nextListing.id, nextDay);
    expect(next.order).toMatchObject({ kind: 'free', price: 0, status: 'settling' });
    expect(rateRow(db, `market:free-order:${buyerAccountId}:day`)).toEqual({
      window_start: nextDay,
      count: 1,
    });
    expect(rateRow(db, `market:free-order:${buyerAccountId}:hour`)).toEqual({
      window_start: nextDay,
      count: 1,
    });
    expect(countRows(db, 'SELECT COUNT(*) AS n FROM market_orders WHERE buyer_account_id = ?', buyerAccountId)).toBe(21);
    db.close();
  });
});

describe('AC-FG-04 不误伤卖家/被领取者，付费交易完全不受免费频控影响', () => {
  test('卖家额度只计自己上架；领取消耗买家桶；付费买卖各 7 次不读写免费桶且原积分口径不变', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const sellerA = 'acc-guard-seller-a';
    const buyer1 = 'acc-guard-buyer-1';
    const buyer2 = 'acc-guard-buyer-2';
    const sellerC = 'acc-guard-seller-c';

    const listingA = await freeOffer(d1, sellerA, 'guard-a-free-1');
    expect(rateRow(db, `market:free-list:${sellerA}:hour`)).toEqual({
      window_start: HOUR_START,
      count: 1,
    });

    // 买家 1 领取后取消；买家 2 领取后确认完成。两人都消耗自己的买家桶，卖家 A 的桶不变。
    const first = await placeFree(d1, buyer1, listingA.id);
    await cancelOrder(d1, buyer1, first.order.id, NOW);
    expect(rateRow(db, `market:free-list:${sellerA}:hour`)).toEqual({
      window_start: HOUR_START,
      count: 1,
    });
    expect(rateRow(db, `market:free-order:${sellerA}:hour`)).toBeUndefined();
    expect(rateRow(db, `market:free-order:${buyer1}:hour`)).toEqual({
      window_start: HOUR_START,
      count: 1,
    });

    const second = await placeFree(d1, buyer2, listingA.id);
    const confirmed = await confirmOrder(d1, buyer2, second.order.id, NOW);
    expect(confirmed.order.status).toBe('completed');
    expect(rateRow(db, `market:free-list:${sellerA}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: 1,
    });
    expect(rateRow(db, `market:free-order:${buyer2}:hour`)).toEqual({
      window_start: HOUR_START,
      count: 1,
    });
    // 免费完成仍只加 free_given_count、不建积分账户/流水（原口径不变）。
    expect(db.prepare('SELECT free_given_count FROM market_seller_stats WHERE account_id = ?').get(sellerA)).toMatchObject({
      free_given_count: 1,
    });
    expect(countRows(db, 'SELECT COUNT(*) AS n FROM points_accounts')).toBe(0);
    expect(countRows(db, 'SELECT COUNT(*) AS n FROM points_ledger')).toBe(0);

    // A 作为买家领他人的免费单：只计 A 的 free-order 桶，不改 free-list 桶。
    const listingC = await freeOffer(d1, sellerC, 'guard-c-free-1');
    const asBuyer = await placeFree(d1, sellerA, listingC.id);
    await cancelOrder(d1, sellerA, asBuyer.order.id, NOW);
    expect(rateRow(db, `market:free-order:${sellerA}:hour`)).toEqual({
      window_start: HOUR_START,
      count: 1,
    });
    expect(rateRow(db, `market:free-list:${sellerA}:hour`)).toEqual({
      window_start: HOUR_START,
      count: 1,
    });

    // A 付费上架 7 次（超过免费 6/小时阈值）全部成功。
    for (let i = 0; i < 7; i += 1) {
      const paidListing = await createListing(d1, {
        accountId: sellerA,
        eggKey: `guard-a-paid-${i}`,
        eggSnapshot: okEgg(),
        price: 30,
        now: NOW,
      });
      expect(paidListing).toMatchObject({ kind: 'points', price: 30 });
    }
    // A 付费买入 7 次（每次 1 积分）全部成功；原积分余额/流水照常。
    for (let i = 0; i < 7; i += 1) {
      const paid = await createListing(d1, {
        accountId: `acc-guard-paid-seller-${i}`,
        eggKey: `guard-paid-offer-${i}`,
        eggSnapshot: okEgg(),
        price: 1,
        now: NOW,
      });
      const placed = await placeOrder(d1, {
        buyerAccountId: sellerA,
        listingId: paid.id,
        buyerRole: '收蛋角色',
        now: NOW,
      });
      expect(placed.order).toMatchObject({ kind: 'points', price: 1, status: 'settling' });
    }
    expect(db.prepare('SELECT available, settling FROM points_accounts WHERE account_id = ?').get(sellerA)).toEqual({
      available: 93,
      settling: 7,
    });
    expect(countRows(db, "SELECT COUNT(*) AS n FROM market_orders WHERE buyer_account_id = ? AND kind = 'points'", sellerA)).toBe(7);
    expect(countRows(db, 'SELECT COUNT(*) AS n FROM points_ledger WHERE account_id = ?', sellerA)).toBe(8);

    // 7 次付费上架 + 7 次付费买入之后，A 的免费桶仍各为 1/1，没有新增桶。
    const rows = db
      .prepare('SELECT bucket, window_start, count FROM rate_limits WHERE bucket LIKE ? ORDER BY bucket')
      .all(`%:${sellerA}:%`) as { bucket: string; window_start: number; count: number }[];
    expect(rows).toEqual([
      { bucket: `market:free-list:${sellerA}:day`, window_start: BJ_DAY_START, count: 1 },
      { bucket: `market:free-list:${sellerA}:hour`, window_start: HOUR_START, count: 1 },
      { bucket: `market:free-order:${sellerA}:day`, window_start: BJ_DAY_START, count: 1 },
      { bucket: `market:free-order:${sellerA}:hour`, window_start: HOUR_START, count: 1 },
    ]);
    expect(
      countRows(
        db,
        "SELECT COUNT(*) AS n FROM rate_limits WHERE bucket LIKE 'market:free-list:acc-guard-paid-seller-%' OR bucket LIKE 'market:free-order:acc-guard-paid-seller-%'",
      ),
    ).toBe(0);
    db.close();
  });
});

describe('AC-FG-05 原有上限/校验优先且不误扣次数', () => {
  test('已有 20 条 active 免费挂单且小时额度已满：仍先报 FREE_LISTING_LIMIT，不额外扣次数', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const accountId = 'acc-priority-listing';

    for (let i = 0; i < FREE_LIST_RATE_LIMIT_PER_HOUR - FREE_LISTING_LIMIT; i += 1) {
      const created = await createListing(d1, freeInput(accountId, `priority-list-cancel-${i}`));
      await cancelListing(d1, accountId, created.id, NOW);
    }
    for (let i = 0; i < FREE_LISTING_LIMIT; i += 1) {
      await createListing(d1, freeInput(accountId, `priority-list-${i}`));
    }
    expect(rateRow(db, `market:free-list:${accountId}:hour`)).toEqual({
      window_start: HOUR_START,
      count: FREE_LIST_RATE_LIMIT_PER_HOUR,
    });
    expect(
      countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE account_id = ? AND status = 'active'", accountId),
    ).toBe(FREE_LISTING_LIMIT);

    const before = sideEffects(db);
    expect(await rejectInfo(createListing(d1, freeInput(accountId, 'priority-list-full')))).toEqual({
      code: 'FREE_LISTING_LIMIT',
      message: `每人同时最多 ${FREE_LISTING_LIMIT} 条免费赠送挂单，请先下架或等成交`,
    });
    expect(rateRow(db, `market:free-list:${accountId}:hour`)).toEqual({
      window_start: HOUR_START,
      count: FREE_LIST_RATE_LIMIT_PER_HOUR,
    });
    expect(rateRow(db, `market:free-list:${accountId}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: FREE_LIST_RATE_LIMIT_PER_HOUR,
    });
    expect(sideEffects(db)).toEqual(before);
    expect(countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE egg_key = 'priority-list-full'")).toBe(0);
    db.close();
  });

  test('买家已有 5 笔进行中免费订单且小时额度已满：仍先报 FREE_ORDER_LIMIT，不额外扣次数', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const buyerAccountId = 'acc-priority-order';
    let seq = 0;

    for (let i = 0; i < FREE_ORDER_RATE_LIMIT_PER_HOUR - FREE_ORDER_BUYER_LIMIT; i += 1) {
      seq += 1;
      const listing = await freeOffer(d1, `acc-priority-order-seller-${seq}`, `priority-order-offer-${seq}`);
      const placed = await placeFree(d1, buyerAccountId, listing.id);
      await cancelOrder(d1, buyerAccountId, placed.order.id, NOW);
    }
    for (let i = 0; i < FREE_ORDER_BUYER_LIMIT; i += 1) {
      seq += 1;
      const listing = await freeOffer(d1, `acc-priority-order-seller-${seq}`, `priority-order-offer-${seq}`);
      await placeFree(d1, buyerAccountId, listing.id);
    }
    expect(
      countRows(
        db,
        "SELECT COUNT(*) AS n FROM market_orders WHERE buyer_account_id = ? AND kind = 'free' AND status IN ('settling','shipped')",
        buyerAccountId,
      ),
    ).toBe(FREE_ORDER_BUYER_LIMIT);
    expect(rateRow(db, `market:free-order:${buyerAccountId}:hour`)).toEqual({
      window_start: HOUR_START,
      count: FREE_ORDER_RATE_LIMIT_PER_HOUR,
    });

    const target = await freeOffer(d1, 'acc-priority-order-seller-target', 'priority-order-offer-target');
    const before = sideEffects(db);
    expect(await rejectInfo(placeFree(d1, buyerAccountId, target.id))).toEqual({
      code: 'FREE_ORDER_LIMIT',
      message: `你同时最多 ${FREE_ORDER_BUYER_LIMIT} 笔进行中的免费领取订单，请先完成或取消`,
    });
    expect(rateRow(db, `market:free-order:${buyerAccountId}:hour`)).toEqual({
      window_start: HOUR_START,
      count: FREE_ORDER_RATE_LIMIT_PER_HOUR,
    });
    expect(rateRow(db, `market:free-order:${buyerAccountId}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: FREE_ORDER_RATE_LIMIT_PER_HOUR,
    });
    expect(sideEffects(db)).toEqual(before);
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(target.id)).toMatchObject({
      status: 'active',
    });
    db.close();
  });

  test('卖家已有 20 笔进行中免费订单：新买家下单先报 FREE_ORDER_LIMIT 且不消耗买家频控次数', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const sellerId = 'acc-priority-seller-20';
    for (let i = 0; i < FREE_ORDER_SELLER_LIMIT; i += 1) {
      const listing = await freeOffer(d1, sellerId, `seller-20-offer-${i}`);
      await placeFree(d1, `acc-priority-seller-buyer-${i}`, listing.id);
    }
    const extraListing = await freeOffer(d1, sellerId, 'seller-20-offer-extra');
    const freshBuyer = 'acc-priority-fresh-buyer';
    expect(await rejectInfo(placeFree(d1, freshBuyer, extraListing.id))).toEqual({
      code: 'FREE_ORDER_LIMIT',
      message: `你同时最多 ${FREE_ORDER_SELLER_LIMIT} 笔进行中的免费赠送订单，请先完成或取消`,
    });
    expect(
      countRows(db, 'SELECT COUNT(*) AS n FROM rate_limits WHERE bucket LIKE ?', `market:free-order:${freshBuyer}:%`),
    ).toBe(0);
    db.close();
  });

  test('输入/校验错误不消耗频率次数：非法价格/不可上架/重复蛋，以及缺收蛋角色/不存在/自己的单/已下架', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const listAccount = 'acc-invalid-list';

    expect(
      await rejectInfo(createListing(d1, freeInput(listAccount, 'invalid-price', NOW, { price: 30 }))),
    ).toEqual({ code: 'INVALID_PRICE', message: '免费赠送挂单价格必须为 0（请选择免费赠送类型）' });
    expect(
      await rejectInfo(createListing(d1, freeInput(listAccount, 'invalid-egg', NOW, { eggSnapshot: okEgg({ chuanwo: true }) }))),
    ).toMatchObject({ code: 'LISTING_BLOCKED' });
    expect(
      await rejectInfo(createListing(d1, freeInput(listAccount, 'invalid-location', NOW, { eggSnapshot: okEgg({ location: 'home' }) }))),
    ).toMatchObject({ code: 'LISTING_BLOCKED', message: '这颗蛋不在背包或不可流通' });
    expect(
      await rejectInfo(createListing(d1, freeInput(listAccount, 'invalid-note', NOW, { note: 'x'.repeat(81) }))),
    ).toMatchObject({ code: 'INVALID_INPUT' });
    expect(
      countRows(db, 'SELECT COUNT(*) AS n FROM rate_limits WHERE bucket LIKE ?', `market:free-list:${listAccount}:%`),
    ).toBe(0);

    const good = await createListing(d1, freeInput(listAccount, 'valid-after-invalid'));
    expect(good.kind).toBe('free');
    // 同一颗蛋已在售：原有 EGG_ALREADY_LISTED 先报，不再消耗次数。
    expect(await rejectInfo(createListing(d1, freeInput(listAccount, 'valid-after-invalid')))).toMatchObject({
      code: 'EGG_ALREADY_LISTED',
    });
    expect(rateRow(db, `market:free-list:${listAccount}:hour`)).toEqual({
      window_start: HOUR_START,
      count: 1,
    });

    const buyerAccountId = 'acc-invalid-order-buyer';
    const offer = await freeOffer(d1, 'acc-invalid-order-seller', 'invalid-order-offer');
    expect(
      await rejectInfo(placeOrder(d1, { buyerAccountId, listingId: offer.id, now: NOW })),
    ).toMatchObject({ code: 'BUYER_ROLE_REQUIRED' });
    expect(
      await rejectInfo(placeFree(d1, buyerAccountId, 'no-such-listing')),
    ).toMatchObject({ code: 'LISTING_NOT_FOUND' });

    const ownOffer = await freeOffer(d1, buyerAccountId, 'invalid-order-own-offer');
    expect(await rejectInfo(placeFree(d1, buyerAccountId, ownOffer.id))).toMatchObject({ code: 'CANNOT_BUY_OWN' });

    const inactiveOffer = await freeOffer(d1, 'acc-invalid-order-seller-2', 'invalid-order-inactive');
    await cancelListing(d1, 'acc-invalid-order-seller-2', inactiveOffer.id, NOW);
    expect(await rejectInfo(placeFree(d1, buyerAccountId, inactiveOffer.id))).toMatchObject({
      code: 'LISTING_NOT_ACTIVE',
    });
    expect(
      countRows(db, 'SELECT COUNT(*) AS n FROM rate_limits WHERE bucket LIKE ?', `market:free-order:${buyerAccountId}:%`),
    ).toBe(0);

    const placed = await placeFree(d1, buyerAccountId, offer.id);
    expect(placed.order.kind).toBe('free');
    expect(rateRow(db, `market:free-order:${buyerAccountId}:hour`)).toEqual({
      window_start: HOUR_START,
      count: 1,
    });
    db.close();
  });
});

describe('AC-FG-06 原子并发与频控异常失败开放', () => {
  test('同一账号并发 26 个免费上架：UPSERT 原子放行 25 个、第 26 个 FREE_RATE_LIMITED，最多 20 条 active', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const accountId = 'acc-concurrent-seller';
    const totalRequests = FREE_LIST_RATE_LIMIT_PER_HOUR + 1;

    const settled = await Promise.allSettled(
      Array.from({ length: totalRequests }, (_, i) => createListing(d1, freeInput(accountId, `concurrent-${i}`))),
    );
    const fulfilled = settled.filter((entry) => entry.status === 'fulfilled');
    const rejected = settled.filter((entry): entry is PromiseRejectedResult => entry.status === 'rejected');
    const codes = rejected.map((entry) => (entry.reason as MarketError).code).sort();

    expect(fulfilled).toHaveLength(FREE_LISTING_LIMIT);
    expect(codes).toEqual([
      ...Array.from({ length: FREE_LIST_RATE_LIMIT_PER_HOUR - FREE_LISTING_LIMIT }, () => 'FREE_LISTING_LIMIT'),
      'FREE_RATE_LIMITED',
    ]);
    expect(rateRow(db, `market:free-list:${accountId}:hour`)).toEqual({
      window_start: HOUR_START,
      count: totalRequests,
    });
    // 只有通过小时窗口的 25 个请求会继续触发日窗口 UPSERT → 日计数 25，证明原子放行不超 25 个。
    expect(rateRow(db, `market:free-list:${accountId}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: FREE_LIST_RATE_LIMIT_PER_HOUR,
    });
    expect(
      countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE account_id = ? AND status = 'active'", accountId),
    ).toBe(FREE_LISTING_LIMIT);
    expect(
      countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE account_id = ? AND kind = 'free'", accountId),
    ).toBe(FREE_LISTING_LIMIT);

    // 释放一条 active 名额后，小时计数已满（26）仍拒绝，且不产生新挂单。
    const active = db
      .prepare("SELECT id FROM market_listings WHERE account_id = ? AND status = 'active' ORDER BY created_at LIMIT 1")
      .get(accountId) as { id: string };
    await cancelListing(d1, accountId, active.id, NOW);
    expect(await rejectInfo(createListing(d1, freeInput(accountId, 'concurrent-after-release')))).toEqual({
      code: 'FREE_RATE_LIMITED',
      message: LIST_RATE_LIMIT_MESSAGE,
    });
    expect(
      countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE account_id = ? AND status = 'active'", accountId),
    ).toBe(FREE_LISTING_LIMIT - 1);
    expect(countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE egg_key = 'concurrent-after-release'")).toBe(0);
    db.close();
  });

  test('rate_limits 表不可用/异常时失败开放（上架/下单都继续），恢复后原计数仍有效', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const listAccount = 'acc-outage-lister';
    for (let i = 0; i < FREE_LIST_RATE_LIMIT_PER_HOUR; i += 1) {
      const created = await createListing(d1, freeInput(listAccount, `outage-list-${i}`));
      await cancelListing(d1, listAccount, created.id, NOW);
    }
    expect(rateRow(db, `market:free-list:${listAccount}:hour`)?.count).toBe(FREE_LIST_RATE_LIMIT_PER_HOUR);

    db.exec('ALTER TABLE rate_limits RENAME TO rate_limits_unavailable');
    const duringOutage = await createListing(d1, freeInput(listAccount, 'outage-list-during'));
    expect(duringOutage).toMatchObject({ kind: 'free', status: 'active' });
    await cancelListing(d1, listAccount, duringOutage.id, NOW);
    db.exec('ALTER TABLE rate_limits_unavailable RENAME TO rate_limits');

    expect(await rejectInfo(createListing(d1, freeInput(listAccount, 'outage-list-after')))).toEqual({
      code: 'FREE_RATE_LIMITED',
      message: LIST_RATE_LIMIT_MESSAGE,
    });
    expect(rateRow(db, `market:free-list:${listAccount}:hour`)).toEqual({
      window_start: HOUR_START,
      count: FREE_LIST_RATE_LIMIT_PER_HOUR + 1,
    });
    expect(rateRow(db, `market:free-list:${listAccount}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: FREE_LIST_RATE_LIMIT_PER_HOUR,
    });
    db.close();

    const db2 = openGuardDb();
    const d1b = asD1(db2);
    const buyerAccountId = 'acc-outage-buyer';
    for (let i = 0; i < FREE_ORDER_RATE_LIMIT_PER_HOUR; i += 1) {
      const listing = await freeOffer(d1b, `acc-outage-seller-${i}`, `outage-order-offer-${i}`);
      const placed = await placeFree(d1b, buyerAccountId, listing.id);
      await cancelOrder(d1b, buyerAccountId, placed.order.id, NOW);
    }
    const target = await freeOffer(d1b, 'acc-outage-seller-target', 'outage-order-target');
    db2.exec('ALTER TABLE rate_limits RENAME TO rate_limits_unavailable');
    const orderDuringOutage = await placeFree(d1b, buyerAccountId, target.id);
    expect(orderDuringOutage.order).toMatchObject({ kind: 'free', status: 'settling' });
    await cancelOrder(d1b, buyerAccountId, orderDuringOutage.order.id, NOW);
    db2.exec('ALTER TABLE rate_limits_unavailable RENAME TO rate_limits');

    const nextTarget = await freeOffer(d1b, 'acc-outage-seller-next', 'outage-order-next');
    const before = sideEffects(db2);
    expect(await rejectInfo(placeFree(d1b, buyerAccountId, nextTarget.id))).toEqual({
      code: 'FREE_RATE_LIMITED',
      message: ORDER_RATE_LIMIT_MESSAGE,
    });
    expect(sideEffects(db2)).toEqual(before);
    expect(db2.prepare('SELECT status FROM market_listings WHERE id = ?').get(nextTarget.id)).toMatchObject({
      status: 'active',
    });
    expect(rateRow(db2, `market:free-order:${buyerAccountId}:hour`)).toEqual({
      window_start: HOUR_START,
      count: FREE_ORDER_RATE_LIMIT_PER_HOUR + 1,
    });
    expect(rateRow(db2, `market:free-order:${buyerAccountId}:day`)).toEqual({
      window_start: BJ_DAY_START,
      count: FREE_ORDER_RATE_LIMIT_PER_HOUR,
    });
    db2.close();
  });

  test('跨窗口乱序并发写：迟到的旧窗口请求不会把新 window_start 或 count 覆盖回退（RV-174）', async () => {
    const db = openGuardDb();
    const d1 = asD1(db);
    const accountId = 'acc-out-of-order-window';
    const nextDay = BJ_DAY_START + DAY;
    const stalePrevWindow = nextDay - 1_000; // 同时落在前一个小时窗口与前一个北京日窗口

    // 新窗口先写入 3 次。
    for (let i = 0; i < 3; i += 1) {
      expect(await consumeMarketFreeRateLimit(d1, 'order', accountId, nextDay + i * 100)).toBe('ok');
    }
    expect(rateRow(db, `market:free-order:${accountId}:hour`)).toEqual({
      window_start: nextDay,
      count: 3,
    });
    expect(rateRow(db, `market:free-order:${accountId}:day`)).toEqual({
      window_start: nextDay,
      count: 3,
    });

    // 迟到的旧窗口请求并发到达：不能回退 window_start，也不能把新窗口 count 重置或递增。
    await Promise.all([
      consumeMarketFreeRateLimit(d1, 'order', accountId, stalePrevWindow),
      consumeMarketFreeRateLimit(d1, 'order', accountId, stalePrevWindow - 500),
    ]);
    expect(rateRow(db, `market:free-order:${accountId}:hour`)).toEqual({
      window_start: nextDay,
      count: 3,
    });
    expect(rateRow(db, `market:free-order:${accountId}:day`)).toEqual({
      window_start: nextDay,
      count: 3,
    });

    // 新窗口继续写入 3 次达到小时上限 6 次，第 7 次被拦截（未因旧窗口乱序而重置计数）。
    for (let i = 0; i < FREE_ORDER_RATE_LIMIT_PER_HOUR - 3; i += 1) {
      expect(await consumeMarketFreeRateLimit(d1, 'order', accountId, nextDay + 10_000 + i * 100)).toBe('ok');
    }
    expect(await consumeMarketFreeRateLimit(d1, 'order', accountId, nextDay + 20_000)).toBe('hour');
    expect(rateRow(db, `market:free-order:${accountId}:hour`)).toEqual({
      window_start: nextDay,
      count: FREE_ORDER_RATE_LIMIT_PER_HOUR + 1,
    });
    expect(rateRow(db, `market:free-order:${accountId}:day`)).toEqual({
      window_start: nextDay,
      count: FREE_ORDER_RATE_LIMIT_PER_HOUR,
    });

    // 满额后再来迟到旧窗口写：仍保持新窗口与超限计数，不会被重置放行。
    expect(await consumeMarketFreeRateLimit(d1, 'order', accountId, stalePrevWindow)).toBe('hour');
    expect(rateRow(db, `market:free-order:${accountId}:hour`)).toEqual({
      window_start: nextDay,
      count: FREE_ORDER_RATE_LIMIT_PER_HOUR + 1,
    });
    expect(rateRow(db, `market:free-order:${accountId}:day`)).toEqual({
      window_start: nextDay,
      count: FREE_ORDER_RATE_LIMIT_PER_HOUR,
    });
    db.close();
  });
});

describe('AC-FG-07 HTTP 契约与错误码', () => {
  async function openHttpGuardDb(): Promise<{ db: SqliteDatabase; env: Env }> {
    const db = openGuardDb();
    const token = db.prepare(
      'INSERT INTO tokens (token_hash, account_id, created_at, last_used_at) VALUES (?, ?, ?, ?)',
    );
    token.run(await sha256Hex(SELLER_TOKEN), 'acc-seller', NOW, NOW);
    token.run(await sha256Hex(BUYER_TOKEN), 'acc-buyer', NOW, NOW);
    token.run(await sha256Hex(OTHER_TOKEN), 'acc-other', NOW, NOW);
    return { db, env: { DB: asD1(db) } as unknown as Env };
  }

  function request(path: string, token: string | null, method = 'GET', body?: unknown): Request {
    return new Request(`https://example.com${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  const post = (path: string, token: string | null, body?: unknown) => request(path, token, 'POST', body);
  const del = (path: string, token: string | null) => request(path, token, 'DELETE');
  const read = async (response: Response): Promise<Record<string, any>> =>
    (await response.json()) as Record<string, any>;
  const freeListingBody = (eggKey: string) => ({
    eggKey,
    eggSnapshot: okEgg(),
    kind: 'free',
    price: 0,
  });

  test('免费上架超限：HTTP 429 + 现有 {ok:false,code,error} 结构 + 中文文案；普通 401/400/409 不变', async () => {
    const { db, env } = await openHttpGuardDb();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    try {
      for (let i = 0; i < FREE_LIST_RATE_LIMIT_PER_HOUR; i += 1) {
        const response = await handleMarket(
          post('/api/market/listings', SELLER_TOKEN, freeListingBody(`http-free-${i}`)),
          env,
          null,
        );
        expect(response.status).toBe(200);
        const body = await read(response);
        expect(body.ok).toBe(true);
        const cancelled = await handleMarket(
          del(`/api/market/listings/${body.listing.id}`, SELLER_TOKEN),
          env,
          null,
        );
        expect(cancelled.status).toBe(200);
      }

      const denied = await handleMarket(
        post('/api/market/listings', SELLER_TOKEN, freeListingBody('http-free-over')),
        env,
        null,
      );
      expect(denied.status).toBe(429);
      expect(denied.headers.get('Cache-Control')).toBe('no-store');
      const deniedBody = await read(denied);
      expect(deniedBody).toMatchObject({
        ok: false,
        code: 'FREE_RATE_LIMITED',
        error: LIST_RATE_LIMIT_MESSAGE,
      });
      expect(deniedBody).not.toHaveProperty('listing');
      expect(countRows(db, "SELECT COUNT(*) AS n FROM market_listings WHERE egg_key = 'http-free-over'")).toBe(0);

      // 免费桶耗尽后付费上架仍成功。
      const paid = await handleMarket(
        post('/api/market/listings', SELLER_TOKEN, {
          eggKey: 'http-paid-1',
          eggSnapshot: okEgg(),
          price: 30,
        }),
        env,
        null,
      );
      expect(paid.status).toBe(200);
      expect((await read(paid)).listing).toMatchObject({ kind: 'points', price: 30 });

      // 普通 401 / 400 / 原有 409 不变。
      const unauth = await handleMarket(
        post('/api/market/listings', null, freeListingBody('http-unauth')),
        env,
        null,
      );
      expect(unauth.status).toBe(401);
      expect(await read(unauth)).toMatchObject({ ok: false, code: 'UNAUTHENTICATED', error: '未登录' });

      const invalid = await handleMarket(
        post('/api/market/listings', SELLER_TOKEN, {
          eggKey: 'http-invalid-price',
          eggSnapshot: okEgg(),
          price: 1000,
        }),
        env,
        null,
      );
      expect(invalid.status).toBe(400);
      expect(await read(invalid)).toMatchObject({ ok: false, code: 'INVALID_PRICE' });

      for (let i = 0; i < FREE_LISTING_LIMIT; i += 1) {
        const ok = await handleMarket(
          post('/api/market/listings', OTHER_TOKEN, freeListingBody(`http-other-${i}`)),
          env,
          null,
        );
        expect(ok.status).toBe(200);
      }
      const full = await handleMarket(
        post('/api/market/listings', OTHER_TOKEN, freeListingBody('http-other-over')),
        env,
        null,
      );
      expect(full.status).toBe(409);
      expect(await read(full)).toMatchObject({ ok: false, code: 'FREE_LISTING_LIMIT' });
      expect(rateRow(db, 'market:free-list:acc-other:hour')).toEqual({
        window_start: HOUR_START,
        count: FREE_LISTING_LIMIT,
      });
    } finally {
      spy.mockRestore();
      db.close();
    }
  });

  test('免费领取超限：HTTP 429 + 现有结构 + 中文文案；不生成订单/不锁挂单/无副作用，付费下单仍成功', async () => {
    const { db, env } = await openHttpGuardDb();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    try {
      const d1 = asD1(db);
      for (let i = 0; i < 6; i += 1) {
        const listing = await freeOffer(d1, `http-order-seller-${i}`, `http-order-offer-${i}`);
        const response = await handleMarket(
          post('/api/market/orders', BUYER_TOKEN, { listingId: listing.id, buyerRole: '收蛋角色' }),
          env,
          null,
        );
        expect(response.status).toBe(200);
        const orderId = (await read(response)).order.id as string;
        const cancelled = await handleMarket(post(`/api/market/orders/${orderId}/cancel`, BUYER_TOKEN), env, null);
        expect(cancelled.status).toBe(200);
      }

      const target = await freeOffer(d1, 'http-order-seller-6', 'http-order-offer-6');
      const before = sideEffects(db);
      expect(before.orders).toBe(6);

      // 频控额度已满时，输入错误仍先报原来的 400 / 404，不误扣次数。
      const missingRole = await handleMarket(
        post('/api/market/orders', BUYER_TOKEN, { listingId: target.id }),
        env,
        null,
      );
      expect(missingRole.status).toBe(400);
      expect(await read(missingRole)).toMatchObject({ ok: false, code: 'BUYER_ROLE_REQUIRED' });

      const noListing = await handleMarket(
        post('/api/market/orders', BUYER_TOKEN, { listingId: 'http-no-such-listing', buyerRole: '收蛋角色' }),
        env,
        null,
      );
      expect(noListing.status).toBe(404);
      expect(await read(noListing)).toMatchObject({ ok: false, code: 'LISTING_NOT_FOUND' });

      const denied = await handleMarket(
        post('/api/market/orders', BUYER_TOKEN, { listingId: target.id, buyerRole: '收蛋角色' }),
        env,
        null,
      );
      expect(denied.status).toBe(429);
      expect(await read(denied)).toMatchObject({
        ok: false,
        code: 'FREE_RATE_LIMITED',
        error: ORDER_RATE_LIMIT_MESSAGE,
      });
      expect(sideEffects(db)).toEqual(before);
      expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(target.id)).toMatchObject({
        status: 'active',
      });
      expect(rateRow(db, 'market:free-order:acc-buyer:hour')).toEqual({
        window_start: HOUR_START,
        count: 7,
      });

      // 免费订单桶耗尽后付费下单仍成功（买家原积分账户 100 → 99，结算中 1）。
      const paidListing = await createListing(d1, {
        accountId: 'http-paid-order-seller',
        eggKey: 'http-paid-order-offer',
        eggSnapshot: okEgg(),
        price: 1,
        now: NOW,
      });
      const paid = await handleMarket(
        post('/api/market/orders', BUYER_TOKEN, { listingId: paidListing.id, buyerRole: '收蛋角色' }),
        env,
        null,
      );
      expect(paid.status).toBe(200);
      expect((await read(paid)).order).toMatchObject({ kind: 'points', price: 1, status: 'settling' });
    } finally {
      spy.mockRestore();
      db.close();
    }
  });
});
