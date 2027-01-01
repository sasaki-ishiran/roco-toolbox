// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { asD1, MARKET_MIGRATION_SQL, openMarketDb } from './testing/sqliteD1';
import {
  MarketError,
  cancelListing,
  cancelOrder,
  confirmOrder,
  createListing,
  listListings,
  listOrders,
  placeOrder,
  readLedger,
  readPoints,
  shipOrder,
  signIn,
  updateListingPrice,
} from './store';

/**
 * 集市服务端一期（2026-12-07）：
 * 用真 SQLite 跑 migration + store，覆盖上架资格、并发下单、金额流向、撤单退款、
 * 签到幂等、非法状态流转 409、非本人操作 403。
 */

const NOW = Date.UTC(2026, 11, 7, 4, 0, 0); // 2026-12-07 12:00 Asia/Shanghai
const DAY = 24 * 3_600_000;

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

function listingInput(overrides: Record<string, unknown> = {}) {
  return {
    accountId: 'acc-seller',
    eggKey: 'egg-1',
    eggSnapshot: okEgg(),
    price: 30,
    now: NOW,
    ...overrides,
  };
}

async function newListing(overrides: Record<string, unknown> = {}) {
  const db = openMarketDb();
  const d1 = asD1(db);
  const listing = await createListing(d1, listingInput(overrides));
  return { db, d1, listing };
}

async function place(listingId: string, buyerAccountId = 'acc-buyer') {
  const { db, d1, listing } = await newListing({ eggKey: `egg-${listingId}` });
  return { db, d1, listing, order: (await placeOrder(d1, { buyerRole: '收蛋角色', buyerAccountId, listingId: listing.id, now: NOW })).order };
}

const errorCode = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error instanceof MarketError ? error.code : `UNEXPECTED:${String(error)}`;
  }
};

describe('migration', () => {
  test('可重复执行：同一条 migration 连跑两次不报错', () => {
    const db = openMarketDb();
    expect(() => db.exec(MARKET_MIGRATION_SQL)).not.toThrow();
    expect(() => db.exec(MARKET_MIGRATION_SQL)).not.toThrow();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => String(row.name));
    expect(tables).toEqual(
      expect.arrayContaining([
        'market_listings',
        'market_orders',
        'points_accounts',
        'points_ledger',
      ]),
    );
    db.close();
  });
});

describe('上架资格', () => {
  test('串窝蛋拒绝，原因码 chuanwo', async () => {
    const db = openMarketDb();
    await expect(
      createListing(asD1(db), listingInput({ eggSnapshot: okEgg({ chuanwo: true }) })),
    ).rejects.toMatchObject({ code: 'LISTING_BLOCKED', reason: 'chuanwo' });
    db.close();
  });

  test('未标注拒绝，原因码 unlabeled', async () => {
    const db = openMarketDb();
    await expect(
      createListing(asD1(db), listingInput({ eggSnapshot: okEgg({ labelSource: undefined }) })),
    ).rejects.toMatchObject({ code: 'LISTING_BLOCKED', reason: 'unlabeled' });
    db.close();
  });

  test('非双奖牌拒绝，原因码 medal', async () => {
    const db = openMarketDb();
    await expect(
      createListing(asD1(db), listingInput({ eggSnapshot: okEgg({ body: '未知' }) })),
    ).rejects.toMatchObject({ code: 'LISTING_BLOCKED', reason: 'medal' });
    db.close();
  });

  test('不在背包 / 不可流通拒绝，原因码 unavailable', async () => {
    const db = openMarketDb();
    await expect(
      createListing(asD1(db), listingInput({ eggSnapshot: okEgg({ location: 'home' }) })),
    ).rejects.toMatchObject({ code: 'LISTING_BLOCKED', reason: 'unavailable' });
    await expect(
      createListing(asD1(db), listingInput({ eggSnapshot: okEgg({ kind: 'shiny' }) })),
    ).rejects.toMatchObject({ code: 'LISTING_BLOCKED', reason: 'unavailable' });
    db.close();
  });

  test('价格必须是 1~999 的整数', async () => {
    const db = openMarketDb();
    for (const price of [0, 1000, 1.5, Number.NaN]) {
      await expect(createListing(asD1(db), listingInput({ price }))).rejects.toMatchObject({
        code: 'INVALID_PRICE',
      });
    }
    const d1 = asD1(db);
    const low = await createListing(d1, listingInput({ eggKey: 'egg-low', price: 1 }));
    const high = await createListing(d1, listingInput({ eggKey: 'egg-high', price: 999 }));
    expect([low.price, high.price]).toEqual([1, 999]);
    db.close();
  });

  test('同一颗蛋已有在售挂单时拒绝重复上架', async () => {
    const { db, d1 } = await newListing();
    await expect(createListing(d1, listingInput())).rejects.toMatchObject({ code: 'EGG_ALREADY_LISTED' });
    db.close();
  });
});

describe('下单：原子占用与余额', () => {
  test('两人同时下单只成功一个，另一人收到 409', async () => {
    const { db, d1, listing } = await newListing();
    const [first, second] = await Promise.allSettled([
      placeOrder(d1, { buyerRole: '收蛋角色', buyerAccountId: 'acc-buyer', listingId: listing.id, now: NOW }),
      placeOrder(d1, { buyerRole: '收蛋角色', buyerAccountId: 'acc-other', listingId: listing.id, now: NOW }),
    ]);
    expect([first.status, second.status].sort()).toEqual(['fulfilled', 'rejected']);
    const rejected = first.status === 'rejected' ? first : (second as PromiseRejectedResult);
    expect((rejected.reason as MarketError).code).toBe('LISTING_NOT_ACTIVE');

    expect(db.prepare('SELECT COUNT(*) AS n FROM market_orders').get()).toMatchObject({ n: 1 });
    const buyer = await readPoints(d1, 'acc-buyer', NOW);
    const other = await readPoints(d1, 'acc-other', NOW);
    expect([buyer.available, other.available]).toEqual([70, 100]);
    db.close();
  });

  test('余额不足：整批回滚，不产生订单、挂单仍在售、余额不变', async () => {
    const { db, d1 } = await newListing({ price: 150 });
    const listing = await listListings(d1);
    expect(await errorCode(placeOrder(d1, { buyerRole: '收蛋角色', buyerAccountId: 'acc-buyer', listingId: listing[0].id, now: NOW }))).toBe(
      'INSUFFICIENT_POINTS',
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM market_orders').get()).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listing[0].id)).toMatchObject({
      status: 'active',
    });
    expect(await readPoints(d1, 'acc-buyer', NOW)).toEqual({ available: 100, settling: 0 });
    db.close();
  });

  test('不能买自己的挂单', async () => {
    const { db, d1, listing } = await newListing();
    expect(await errorCode(placeOrder(d1, { buyerRole: '收蛋角色', buyerAccountId: 'acc-seller', listingId: listing.id, now: NOW }))).toBe(
      'CANNOT_BUY_OWN',
    );
    db.close();
  });
});

describe('金额流向：下单 → 发货 → 确认', () => {
  test('下单进结算中；确认后结算中清零、卖家可用 + 价格、挂单 sold', async () => {
    const { db, d1, listing, order } = await place('egg-flow');

    expect(await readPoints(d1, 'acc-buyer', NOW)).toEqual({ available: 70, settling: 30 });
    expect(await readPoints(d1, 'acc-seller', NOW)).toEqual({ available: 100, settling: 0 });

    const shipped = await shipOrder(d1, 'acc-seller', order.id, NOW + 1000);
    expect(shipped.status).toBe('shipped');
    expect(shipped.remindCount).toBe(0);

    const confirmed = await confirmOrder(d1, 'acc-buyer', order.id, NOW + 2000);
    expect(confirmed.order.status).toBe('completed');
    expect(await readPoints(d1, 'acc-buyer', NOW + 2000)).toEqual({ available: 70, settling: 0 });
    expect(await readPoints(d1, 'acc-seller', NOW + 2000)).toEqual({ available: 130, settling: 0 });
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listing.id)).toMatchObject({
      status: 'sold',
    });

    const buyerLedger = await readLedger(d1, 'acc-buyer', NOW + 2000);
    const sellerLedger = await readLedger(d1, 'acc-seller', NOW + 2000);
    expect(buyerLedger).toHaveLength(2);
    expect(buyerLedger).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'buy', delta: -30 }),
        expect.objectContaining({ kind: 'initial', delta: 100 }),
      ]),
    );
    expect(sellerLedger).toHaveLength(2);
    expect(sellerLedger).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'sell', delta: 30 }),
        expect.objectContaining({ kind: 'initial', delta: 100 }),
      ]),
    );
    db.close();
  });

  test('结算中买家可直接确认收货：completed、钱结算给卖家、挂单 sold', async () => {
    const { db, d1, listing, order } = await place('egg-direct-confirm');
    const confirmed = await confirmOrder(d1, 'acc-buyer', order.id, NOW + 1000);
    expect(confirmed.order.status).toBe('completed');
    expect(confirmed.order.shippedAt).toBeNull();
    expect(await readPoints(d1, 'acc-buyer', NOW + 1000)).toEqual({ available: 70, settling: 0 });
    expect(await readPoints(d1, 'acc-seller', NOW + 1000)).toEqual({ available: 130, settling: 0 });
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listing.id)).toMatchObject({
      status: 'sold',
    });
    db.close();
  });

  test('重复确认幂等：返回 completed，不再给卖家加钱、不重复记卖出流水', async () => {
    const { db, d1, order } = await place('egg-confirm-idem');
    await shipOrder(d1, 'acc-seller', order.id, NOW + 1000);
    await confirmOrder(d1, 'acc-buyer', order.id, NOW + 2000);
    const again = await confirmOrder(d1, 'acc-buyer', order.id, NOW + 3000);
    expect(again.order.status).toBe('completed');
    expect(await readPoints(d1, 'acc-seller', NOW + 3000)).toEqual({ available: 130, settling: 0 });
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM points_ledger WHERE kind = 'sell' AND ref_id = ?").get(order.id),
    ).toMatchObject({ n: 1 });
    db.close();
  });

  test('重复发货幂等：返回 shipped，不报错', async () => {
    const { db, d1, order } = await place('egg-ship-idem');
    await shipOrder(d1, 'acc-seller', order.id, NOW + 1000);
    const again = await shipOrder(d1, 'acc-seller', order.id, NOW + 2000);
    expect(again.status).toBe('shipped');
    expect(again.shippedAt).toBe(NOW + 1000);
    db.close();
  });
});

describe('撤单退款', () => {
  test('买家在结算中撤单：全额退回、挂单恢复在售、只记一笔退款', async () => {
    const { db, d1, listing, order } = await place('egg-cancel');
    const cancelled = await cancelOrder(d1, 'acc-buyer', order.id, NOW + 1000);
    expect(cancelled.order.status).toBe('cancelled');
    expect(await readPoints(d1, 'acc-buyer', NOW + 1000)).toEqual({ available: 100, settling: 0 });
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listing.id)).toMatchObject({
      status: 'active',
    });

    const again = await cancelOrder(d1, 'acc-buyer', order.id, NOW + 2000);
    expect(again.order.status).toBe('cancelled');
    expect(await readPoints(d1, 'acc-buyer', NOW + 2000)).toEqual({ available: 100, settling: 0 });
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM points_ledger WHERE kind = 'refund' AND ref_id = ?").get(order.id),
    ).toMatchObject({ n: 1 });
    db.close();
  });

  test('卖家在已发货后取消：全额退回买家', async () => {
    const { db, d1, listing, order } = await place('egg-seller-cancel');
    await shipOrder(d1, 'acc-seller', order.id, NOW + 1000);
    const cancelled = await cancelOrder(d1, 'acc-seller', order.id, NOW + 2000);
    expect(cancelled.order.status).toBe('cancelled');
    expect(await readPoints(d1, 'acc-buyer', NOW + 2000)).toEqual({ available: 100, settling: 0 });
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listing.id)).toMatchObject({
      status: 'active',
    });
    db.close();
  });

  test('买家在卖家发货后撤单：409，不能既拿蛋又退款', async () => {
    const { db, d1, order } = await place('egg-buyer-late-cancel');
    await shipOrder(d1, 'acc-seller', order.id, NOW + 1000);
    expect(await errorCode(cancelOrder(d1, 'acc-buyer', order.id, NOW + 2000))).toBe('CANCEL_NOT_ALLOWED');
    db.close();
  });
});

describe('非法状态流转与权限', () => {
  test('已完成的订单不能再发货 / 撤单：409', async () => {
    const { db, d1, order } = await place('egg-completed');
    await shipOrder(d1, 'acc-seller', order.id, NOW + 1000);
    await confirmOrder(d1, 'acc-buyer', order.id, NOW + 2000);
    expect(await errorCode(shipOrder(d1, 'acc-seller', order.id, NOW + 3000))).toBe('ORDER_NOT_SHIPPABLE');
    expect(await errorCode(cancelOrder(d1, 'acc-buyer', order.id, NOW + 3000))).toBe('ORDER_COMPLETED');
    db.close();
  });

  test('非本人操作：改价 / 下架 / 发货 / 确认分别 403', async () => {
    const { db, d1, listing, order } = await place('egg-auth');
    expect(await errorCode(updateListingPrice(d1, 'acc-other', listing.id, 50, NOW))).toBe('NOT_LISTING_OWNER');
    expect(await errorCode(cancelListing(d1, 'acc-other', listing.id, NOW))).toBe('NOT_LISTING_OWNER');
    expect(await errorCode(shipOrder(d1, 'acc-buyer', order.id, NOW))).toBe('NOT_SELLER');
    expect(await errorCode(confirmOrder(d1, 'acc-seller', order.id, NOW))).toBe('NOT_BUYER');
    expect(await errorCode(cancelOrder(d1, 'acc-other', order.id, NOW))).toBe('NOT_ORDER_PARTY');
    db.close();
  });

  test('已取消订单的幂等分支不能绕过当事人鉴权', async () => {
    const { db, d1, order } = await place('egg-cancelled-auth');
    const cancelled = await cancelOrder(d1, 'acc-buyer', order.id, NOW + 1000);
    expect(cancelled.order.status).toBe('cancelled');
    // 当事人重复撤单仍然幂等（不泄露以外的信息，也不报错）
    expect((await cancelOrder(d1, 'acc-buyer', order.id, NOW + 2000)).order.id).toBe(order.id);
    expect((await cancelOrder(d1, 'acc-seller', order.id, NOW + 2000)).order.id).toBe(order.id);
    // 任意第三人不能借幂等分支拿到他人订单的买卖双方 / 价格 / eggSnapshot
    expect(await errorCode(cancelOrder(d1, 'acc-other', order.id, NOW + 2000))).toBe('NOT_ORDER_PARTY');
    db.close();
  });

  test('已有订单时不能改价 / 下架：409 LISTING_HAS_ORDER', async () => {
    const { db, d1, listing } = await place('egg-ordered');
    expect(await errorCode(updateListingPrice(d1, 'acc-seller', listing.id, 40, NOW))).toBe('LISTING_HAS_ORDER');
    expect(await errorCode(cancelListing(d1, 'acc-seller', listing.id, NOW))).toBe('LISTING_HAS_ORDER');
    db.close();
  });
});

describe('签到', () => {
  test('当日只加一次 50，第二次返回已签到；次日可再签', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);

    const first = await signIn(d1, 'acc-buyer', NOW);
    expect(first).toMatchObject({ signedIn: true, alreadySignedIn: false, pointsAwarded: 50 });
    expect(first.points).toEqual({ available: 150, settling: 0 });

    const second = await signIn(d1, 'acc-buyer', NOW + 1000);
    expect(second).toMatchObject({ signedIn: false, alreadySignedIn: true, pointsAwarded: 0 });
    expect(second.points).toEqual({ available: 150, settling: 0 });

    const nextDay = await signIn(d1, 'acc-buyer', NOW + DAY);
    expect(nextDay).toMatchObject({ signedIn: true, pointsAwarded: 50 });
    expect(nextDay.points).toEqual({ available: 200, settling: 0 });
    expect(
      db
        .prepare("SELECT COUNT(*) AS n FROM points_ledger WHERE account_id = ? AND kind = 'signin'")
        .get('acc-buyer'),
    ).toMatchObject({ n: 2 });
    db.close();
  });
});

describe('列表', () => {
  test('在售列表含卖家自己的挂单；我的订单按买 / 卖两侧返回', async () => {
    const { db, d1, listing } = await newListing();
    expect((await listListings(d1)).map((row) => row.id)).toEqual([listing.id]);

    const order = (await placeOrder(d1, { buyerRole: '收蛋角色', buyerAccountId: 'acc-buyer', listingId: listing.id, now: NOW })).order;
    const buyerOrders = await listOrders(d1, 'acc-buyer');
    const sellerOrders = await listOrders(d1, 'acc-seller');
    expect(buyerOrders).toHaveLength(1);
    expect(buyerOrders[0]).toMatchObject({ id: order.id, side: 'buy', eggKey: 'egg-1' });
    expect(sellerOrders[0]).toMatchObject({ id: order.id, side: 'sell' });
    expect(await listListings(d1)).toEqual([]);
    db.close();
  });
});
