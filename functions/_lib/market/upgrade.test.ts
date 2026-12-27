// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { asD1, openFullDb, openMarketDb, MARKET_MIGRATION_SQL, MARKET_UPGRADE_MIGRATION_SQL, type SqliteDatabase } from './testing/sqliteD1';
import { openSqliteDatabase as openBareSqlite } from '../testing/sqliteD1';
import { applyMarketUpgrade, isMarketUpgradeApplied } from './migrate';
import { handleMarket, handleMarketAdmin } from './http';
import { runMarketTick } from './tick';
import { sha256Hex, type Env } from '../util';
import {
  MarketError,
  addOrderNote,
  cancelListing,
  cancelOrder,
  confirmOrder,
  createListing,
  listListings,
  listOrders,
  listPriceStats,
  openDispute,
  placeOrder,
  rateOrder,
  readLedger,
  readPoints,
  readSellerProfile,
  readSellerStats,
  resolveDispute,
  setSellerStatus,
  shipOrder,
  updateListing,
  updateListingPrice,
} from './store';

/**
 * T-20261223-01 换蛋集市升级夜间批：免费赠送 / 交付信息 / 评价 / 争议 / 卖家统计 /
 * 价格参考 / 可交付状态 / 快捷备注 / 迁移可重复。用真 SQLite 跑迁移与 store。
 */

const NOW = Date.UTC(2026, 11, 23, 0, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let eggSeq = 0;

const egg = (overrides: Record<string, unknown> = {}) => ({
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

const listingInput = (overrides: Record<string, unknown> = {}) => ({
  accountId: 'acc-seller',
  eggKey: `egg-up-${++eggSeq}`,
  eggSnapshot: egg(),
  price: 30,
  now: NOW,
  ...overrides,
});

const errorCode = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error instanceof MarketError ? error.code : `UNEXPECTED:${String(error)}`;
  }
};

const insertAccount = (db: SqliteDatabase, id: string, username = id) => {
  db.prepare('INSERT OR IGNORE INTO accounts (id, username, created_at) VALUES (?, ?, ?)').run(id, username, NOW);
};

const pointsSnapshot = (db: SqliteDatabase) => ({
  accounts: db
    .prepare('SELECT account_id, available, settling FROM points_accounts ORDER BY account_id')
    .all(),
  ledgerCount: Number(
    (db.prepare('SELECT COUNT(*) AS n FROM points_ledger').get() as { n: number }).n,
  ),
});

async function paidShipped(db: SqliteDatabase, price = 30, now = NOW) {
  const d1 = asD1(db);
  const listing = await createListing(d1, listingInput({ price, now }));
  const placed = await placeOrder(d1, {
    buyerAccountId: 'acc-buyer',
    listingId: listing.id,
    buyerRole: '阿乙收蛋角色',
    buyerContact: '站内留言',
    buyerNote: '晚上八点后送',
    now,
  });
  await shipOrder(d1, 'acc-seller', placed.order.id, now + HOUR);
  return { d1, listing, order: placed.order };
}

async function freeListing(db: SqliteDatabase, overrides: Record<string, unknown> = {}) {
  const d1 = asD1(db);
  return createListing(
    d1,
    listingInput({ kind: 'free', price: 0, ...overrides }),
  );
}

async function freeOrder(db: SqliteDatabase, now = NOW, overrides: Record<string, unknown> = {}) {
  const d1 = asD1(db);
  const listing = await freeListing(db, { now, ...overrides });
  const placed = await placeOrder(d1, {
    buyerAccountId: 'acc-buyer',
    listingId: listing.id,
    buyerRole: '阿乙收蛋角色',
    now,
  });
  return { d1, listing, order: placed.order };
}

describe('迁移 2026-12-23（旧数据保留 + 可重复执行）', () => {
  test('旧 paid 挂单/订单/账本升级后不丢；新列默认值正确；重复执行跳过且不丢新字段', async () => {
    const db = openBareSqlite();
    db.exec('CREATE TABLE accounts (id TEXT PRIMARY KEY, username TEXT, created_at INTEGER);');
    db.exec(MARKET_MIGRATION_SQL);
    db.prepare('INSERT INTO accounts (id, username) VALUES (?, ?)').run('acc-seller', '卖家阿甲');
    db.prepare('INSERT INTO accounts (id, username) VALUES (?, ?)').run('acc-buyer', '买家阿乙');
    db.prepare(
      `INSERT INTO market_listings (id, account_id, egg_key, egg_snapshot, price, status, created_at, updated_at)
       VALUES ('l-old', 'acc-seller', 'egg-old', ?, 30, 'sold', ?, ?)`,
    ).run(JSON.stringify(egg()), NOW, NOW);
    db.prepare(
      `INSERT INTO market_orders (id, listing_id, buyer_account_id, seller_account_id, price, status,
         created_at, shipped_at, remind_count, completed_at, cancelled_at)
       VALUES ('o-old', 'l-old', 'acc-buyer', 'acc-seller', 30, 'completed', ?, ?, 0, ?, NULL)`,
    ).run(NOW, NOW + HOUR, NOW + 2 * HOUR);
    db.prepare(
      'INSERT INTO points_accounts (account_id, available, settling, updated_at) VALUES (?, ?, ?, ?)',
    ).run('acc-seller', 130, 0, NOW);
    db.prepare(
      'INSERT INTO points_accounts (account_id, available, settling, updated_at) VALUES (?, ?, ?, ?)',
    ).run('acc-buyer', 70, 0, NOW);
    db.prepare(
      `INSERT INTO points_ledger (id, account_id, delta, kind, ref_id, created_at)
       VALUES ('sell:o-old', 'acc-seller', 30, 'sell', 'o-old', ?)`,
    ).run(NOW);

    const d1 = asD1(db);
    expect(await isMarketUpgradeApplied(d1)).toBe(false);
    expect(await applyMarketUpgrade(d1, MARKET_UPGRADE_MIGRATION_SQL)).toBe(true);
    expect(await isMarketUpgradeApplied(d1)).toBe(true);
    // 第二次执行：守卫跳过，不重建，不丢升级后写入的新字段
    db.prepare("UPDATE market_listings SET note = '升级后写的说明' WHERE id = 'l-old'").run();
    expect(await applyMarketUpgrade(d1, MARKET_UPGRADE_MIGRATION_SQL)).toBe(false);

    const listing = db.prepare('SELECT * FROM market_listings WHERE id = ?').get('l-old') as Record<string, unknown>;
    expect(listing).toMatchObject({ price: 30, kind: 'points', note: '升级后写的说明', status: 'sold' });
    const order = db.prepare('SELECT * FROM market_orders WHERE id = ?').get('o-old') as Record<string, unknown>;
    expect(order).toMatchObject({
      price: 30,
      kind: 'points',
      status: 'completed',
      buyer_role: '',
      buyer_contact: '',
      buyer_note: '',
      listing_note: '',
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM points_ledger').get()).toMatchObject({ n: 1 });
    expect(db.prepare('SELECT available FROM points_accounts WHERE account_id = ?').get('acc-buyer')).toMatchObject({
      available: 70,
    });

    // 回填：历史 completed 付费单 → 卖家统计 + 成交参考
    expect(db.prepare('SELECT * FROM market_seller_stats WHERE account_id = ?').get('acc-seller')).toMatchObject({
      completed_count: 1,
      rated_count: 0,
      free_given_count: 0,
    });
    expect(db.prepare('SELECT * FROM market_price_stats WHERE order_id = ?').get('o-old')).toMatchObject({
      egg_game_id: 3001,
      price: 30,
    });

    // 新约束：points 不能 0；free 不能非 0；note ≤ 80
    for (const bad of [
      `INSERT INTO market_listings (id, account_id, egg_key, egg_snapshot, price, kind, note, status, created_at, updated_at)
       VALUES ('bad1', 'acc-seller', 'bad-egg-1', '{}', 0, 'points', '', 'active', 1, 1)`,
      `INSERT INTO market_listings (id, account_id, egg_key, egg_snapshot, price, kind, note, status, created_at, updated_at)
       VALUES ('bad2', 'acc-seller', 'bad-egg-2', '{}', 30, 'free', '', 'active', 1, 1)`,
      `INSERT INTO market_listings (id, account_id, egg_key, egg_snapshot, price, kind, note, status, created_at, updated_at)
       VALUES ('bad3', 'acc-seller', 'bad-egg-3', '{}', 30, 'points', '${'x'.repeat(81)}', 'active', 1, 1)`,
    ]) {
      expect(() => db.exec(bad)).toThrow();
    }
    const freeOk = db
      .prepare(
        `INSERT INTO market_listings (id, account_id, egg_key, egg_snapshot, price, kind, note, status, created_at, updated_at)
         VALUES ('free-ok', 'acc-seller', 'free-egg', '{}', 0, 'free', '', 'active', 1, 1)`,
      )
      .run();
    expect(Number(freeOk.changes)).toBe(1);
    db.close();
  });
});

describe('挂单说明 / kind / 免费上限', () => {
  test('免费挂单显式 kind、0 分、note 返回；付费只传 price 仍是 points', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    const free = await createListing(d1, listingInput({ kind: 'free', price: 0, note: '今晚 8 点后送' }));
    expect(free).toMatchObject({ kind: 'free', price: 0, note: '今晚 8 点后送', status: 'active' });
    const paid = await createListing(d1, listingInput({ price: 25, note: '周末送' }));
    expect(paid).toMatchObject({ kind: 'points', price: 25, note: '周末送' });
    const list = await listListings(d1, NOW);
    expect(list.find((l) => l.id === free.id)).toMatchObject({ kind: 'free', note: '今晚 8 点后送' });
    expect(list.find((l) => l.id === paid.id)).toMatchObject({ kind: 'points', note: '周末送' });
    db.close();
  });

  test('非法价格/类型/说明被拒绝', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    expect(await errorCode(createListing(d1, listingInput({ price: 0 })))).toBe('INVALID_PRICE');
    expect(await errorCode(createListing(d1, listingInput({ kind: 'free', price: 30 })))).toBe('INVALID_PRICE');
    expect(await errorCode(createListing(d1, listingInput({ kind: 'weird' as never })))).toBe('INVALID_INPUT');
    expect(await errorCode(createListing(d1, listingInput({ note: 'x'.repeat(81) })))).toBe('INVALID_INPUT');
    db.close();
  });

  test('免费挂单最多 20 条 active；下架后可再上；付费不受此限', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    const ids: string[] = [];
    for (let i = 0; i < 20; i += 1) ids.push((await freeListing(db)).id);
    expect(await errorCode(freeListing(db))).toBe('FREE_LISTING_LIMIT');
    await cancelListing(d1, 'acc-seller', ids[0]!, NOW);
    await expect(freeListing(db)).resolves.toMatchObject({ kind: 'free' });
    // 付费单不受免费挂单上限影响
    await expect(createListing(d1, listingInput({ price: 10 }))).resolves.toMatchObject({ kind: 'points' });
    db.close();
  });

  test('免费不可改价转付费；付费不可改 0；note 可改；下架/重上保留类型由新请求决定', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    const free = await freeListing(db, { note: '旧说明' });
    expect(await errorCode(updateListingPrice(d1, 'acc-seller', free.id, 10, NOW))).toBe('LISTING_KIND_LOCKED');
    const patched = await updateListing(d1, 'acc-seller', free.id, { note: '新说明' }, NOW);
    expect(patched.note).toBe('新说明');
    expect(patched.price).toBe(0);

    const paid = await createListing(d1, listingInput({ price: 30 }));
    expect(await errorCode(updateListingPrice(d1, 'acc-seller', paid.id, 0, NOW))).toBe('INVALID_PRICE');
    const repriced = await updateListing(d1, 'acc-seller', paid.id, { price: 40, note: '可议' }, NOW);
    expect(repriced).toMatchObject({ price: 40, note: '可议', kind: 'points' });
    db.close();
  });
});

describe('下单交付信息', () => {
  test('收蛋角色必填；超长拒绝；快照写入订单', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    const listing = await createListing(d1, listingInput({ note: '下单时说明' }));
    const base = { buyerAccountId: 'acc-buyer', listingId: listing.id, now: NOW };
    expect(await errorCode(placeOrder(d1, { ...base }))).toBe('BUYER_ROLE_REQUIRED');
    expect(await errorCode(placeOrder(d1, { ...base, buyerRole: '   ' }))).toBe('BUYER_ROLE_REQUIRED');
    expect(await errorCode(placeOrder(d1, { ...base, buyerRole: 'x'.repeat(31) }))).toBe('INVALID_INPUT');
    expect(
      await errorCode(placeOrder(d1, { ...base, buyerRole: '角色', buyerContact: 'x'.repeat(61) })),
    ).toBe('INVALID_INPUT');
    expect(
      await errorCode(placeOrder(d1, { ...base, buyerRole: '角色', buyerNote: 'x'.repeat(101) })),
    ).toBe('INVALID_INPUT');
    // 被拒绝的请求没有冻结积分
    expect(db.prepare('SELECT COUNT(*) AS n FROM points_accounts').get()).toMatchObject({ n: 0 });

    const placed = await placeOrder(d1, {
      ...base,
      buyerRole: ' 阿乙收蛋角色 ',
      buyerContact: 'QQ 群内联系',
      buyerNote: '今晚八点后家园送',
    });
    expect(placed.order).toMatchObject({
      buyerRole: '阿乙收蛋角色',
      buyerContact: 'QQ 群内联系',
      buyerNote: '今晚八点后家园送',
      listingNote: '下单时说明',
      kind: 'points',
    });
    expect(placed.points).toEqual({ available: 70, settling: 30 });

    // 第三方读不到订单（含联系说明）；公开 listing 响应不含买家字段
    expect(await listOrders(d1, 'acc-other')).toEqual([]);
    const buyerSeen = await listOrders(d1, 'acc-buyer');
    expect(buyerSeen[0]).toMatchObject({ buyerContact: 'QQ 群内联系', side: 'buy' });
    const sellerSeen = await listOrders(d1, 'acc-seller');
    expect(sellerSeen[0]).toMatchObject({ buyerRole: '阿乙收蛋角色', buyerNote: '今晚八点后家园送', side: 'sell' });
    const listingJson = JSON.stringify(await listListings(d1, NOW));
    expect(listingJson).not.toContain('QQ 群内联系');
    expect(listingJson).not.toContain('阿乙收蛋角色');

    // 取消后改挂单说明不影响历史订单快照
    await cancelOrder(d1, 'acc-buyer', placed.order.id, NOW + HOUR);
    await updateListing(d1, 'acc-seller', listing.id, { note: '改过的说明' }, NOW + 2 * HOUR);
    const after = await listOrders(d1, 'acc-buyer');
    expect(after[0]!.listingNote).toBe('下单时说明');

    // 卖家发货不修改买家填写的内容
    await placeOrder(d1, { ...base, buyerRole: '另一角色', now: NOW + 3 * HOUR });
    const second = (await listOrders(d1, 'acc-seller'))[0]!;
    await shipOrder(d1, 'acc-seller', second.id, NOW + 4 * HOUR);
    const shipped = (await listOrders(d1, 'acc-seller')).find((o) => o.id === second.id)!;
    expect(shipped).toMatchObject({ buyerRole: '另一角色', buyerContact: '', buyerNote: '' });
    db.close();
  });
});

describe('0 积分免费赠送全链路', () => {
  test('免费单下单→发货→确认：全链路零积分流水、不动余额、完成只 +free_given_count', async () => {
    const db = openMarketDb();
    const before = pointsSnapshot(db);
    const { d1, listing, order } = await freeOrder(db);
    expect(order).toMatchObject({ kind: 'free', price: 0, status: 'settling' });
    expect(pointsSnapshot(db)).toEqual(before);
    // 下单后 listing ordered；同蛋不可重复下单
    expect(await errorCode(freeOrder(db))).toBe('OK'); // 另一颗蛋正常
    await shipOrder(d1, 'acc-seller', order.id, NOW + HOUR);
    expect(pointsSnapshot(db)).toEqual(before);
    const confirmed = await confirmOrder(d1, 'acc-buyer', order.id, NOW + 2 * HOUR);
    expect(confirmed.order.status).toBe('completed');
    expect(pointsSnapshot(db)).toEqual(before);
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listing.id)).toMatchObject({
      status: 'sold',
    });
    let stats = await readSellerStats(d1, 'acc-seller');
    expect(stats).toMatchObject({ completedCount: 0, freeGivenCount: 1, ratedCount: 0, goodRate: null });
    // 重复确认幂等，不重复计数
    await confirmOrder(d1, 'acc-buyer', order.id, NOW + 3 * HOUR);
    stats = await readSellerStats(d1, 'acc-seller');
    expect(stats.freeGivenCount).toBe(1);
    expect(await listPriceStats(d1, NOW)).toEqual([]);

    // 免费单不可评价（买家）；
    expect(
      await errorCode(rateOrder(d1, 'acc-buyer', order.id, { rating: 'good', note: '' }, NOW + 4 * HOUR)),
    ).toBe('RATING_NOT_ALLOWED');
    db.close();
  });

  test('已有积分账户时免费单前后余额/流水条数也完全不变', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    await readPoints(d1, 'acc-buyer', NOW);
    await readPoints(d1, 'acc-seller', NOW);
    const before = pointsSnapshot(db);
    const { listing, order } = await freeOrder(db);
    await shipOrder(d1, 'acc-seller', order.id, NOW + HOUR);
    await confirmOrder(d1, 'acc-buyer', order.id, NOW + 2 * HOUR);
    expect(pointsSnapshot(db)).toEqual(before);
    expect((await listListings(d1, NOW)).find((l) => l.id === listing.id)).toBeUndefined();
    db.close();
  });

  test('免费单取消：买家 settling 可取消，状态/挂单恢复，积分不变；取消计数 +1', async () => {
    const db = openMarketDb();
    const before = pointsSnapshot(db);
    const { d1, listing, order } = await freeOrder(db);
    const cancelled = await cancelOrder(d1, 'acc-buyer', order.id, NOW + HOUR);
    expect(cancelled.order.status).toBe('cancelled');
    expect(pointsSnapshot(db)).toEqual(before);
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listing.id)).toMatchObject({
      status: 'active',
    });
    expect((await readSellerStats(d1, 'acc-seller')).cancelledCount).toBe(1);
    db.close();
  });

  test('免费单可 settling 直接确认；不能领自己的；买家同时最多 5 笔进行中', async () => {
    const db = openMarketDb();
    insertAccount(db, 'acc-buyer2', '买家阿丙');
    const d1 = asD1(db);
    // 不能领自己的免费挂单
    const own = await freeListing(db);
    expect(
      await errorCode(
        placeOrder(d1, { buyerAccountId: 'acc-seller', listingId: own.id, buyerRole: '卖家小号', now: NOW }),
      ),
    ).toBe('CANNOT_BUY_OWN');
    await cancelListing(d1, 'acc-seller', own.id, NOW);

    // 买家同时最多 5 笔进行中免费单
    const listings = [];
    for (let i = 0; i < 6; i += 1) listings.push(await freeListing(db));
    for (let i = 0; i < 5; i += 1) {
      await placeOrder(d1, {
        buyerAccountId: 'acc-buyer',
        listingId: listings[i]!.id,
        buyerRole: '角色',
        now: NOW,
      });
    }
    expect(
      await errorCode(
        placeOrder(d1, {
          buyerAccountId: 'acc-buyer',
          listingId: listings[5]!.id,
          buyerRole: '角色',
          now: NOW,
        }),
      ),
    ).toBe('FREE_ORDER_LIMIT');
    // 另一个买家可以领（卖家侧 5 笔进行中 < 20）
    await expect(
      placeOrder(d1, {
        buyerAccountId: 'acc-buyer2',
        listingId: listings[5]!.id,
        buyerRole: '角色',
        now: NOW,
      }),
    ).resolves.toMatchObject({ order: { kind: 'free', status: 'settling' } });
    // 买家取消一笔后恢复（同毫秒创建的 UUID 排序随机，按挂单精准定位 listings[0] 的订单）
    const mine = await listOrders(d1, 'acc-buyer');
    const firstOrder = mine.find((order) => order.listingId === listings[0]!.id);
    expect(firstOrder).toBeTruthy();
    await cancelOrder(d1, 'acc-buyer', firstOrder!.id, NOW + HOUR);
    await expect(
      placeOrder(d1, {
        buyerAccountId: 'acc-buyer',
        listingId: listings[0]!.id,
        buyerRole: '角色',
        now: NOW + HOUR,
      }),
    ).resolves.toMatchObject({ order: { kind: 'free', status: 'settling' } });

    // settling 直接确认免费单
    const direct = await listOrders(d1, 'acc-buyer2');
    const confirmed = await confirmOrder(d1, 'acc-buyer2', direct[0]!.id, NOW + 2 * HOUR);
    expect(confirmed.order.status).toBe('completed');
    db.close();
  });

  test('卖家免费单可被多人同时领取（超过 2 笔），进行中最多 20 笔封顶', async () => {
    const db = openMarketDb();
    const buyers = ['acc-buyer', 'acc-buyer2', 'acc-buyer3', 'acc-buyer4'];
    for (const id of buyers) insertAccount(db, id, id);
    insertAccount(db, 'acc-buyer5', '买家阿戊');
    const d1 = asD1(db);
    // 卖家挂 20 颗免费蛋，4 个买家各领 5 笔 → 卖家侧共 20 笔进行中
    const listings = [];
    for (let i = 0; i < 20; i += 1) listings.push(await freeListing(db));
    for (let b = 0; b < buyers.length; b += 1) {
      for (let j = 0; j < 5; j += 1) {
        await placeOrder(d1, {
          buyerAccountId: buyers[b]!,
          listingId: listings[b * 5 + j]!.id,
          buyerRole: '角色',
          now: NOW,
        });
      }
    }
    // 订单占用后挂单不再是 active，可再挂一颗；新买家来领 → 卖家已达 20 笔封顶
    const extra = await freeListing(db);
    let blocked: unknown;
    try {
      await placeOrder(d1, {
        buyerAccountId: 'acc-buyer5',
        listingId: extra.id,
        buyerRole: '角色',
        now: NOW,
      });
    } catch (error) {
      blocked = error;
    }
    expect(blocked).toBeInstanceOf(MarketError);
    expect((blocked as MarketError).code).toBe('FREE_ORDER_LIMIT');
    expect((blocked as MarketError).message).toMatch(/20.*赠送/);
    db.close();
  });

  test('买家/卖家上限分开计数：跨角色不合并，各按自己一侧封顶', async () => {
    const db = openMarketDb();
    insertAccount(db, 'acc-buyer2', '买家阿丁');
    insertAccount(db, 'acc-buyer3', '买家阿戊');
    const d1 = asD1(db);
    // acc-buyer 作为卖家已有 3 笔进行中
    const sellListings = [];
    for (let i = 0; i < 3; i += 1) sellListings.push(await freeListing(db, { accountId: 'acc-buyer' }));
    for (const item of sellListings) {
      await placeOrder(d1, {
        buyerAccountId: 'acc-buyer2',
        listingId: item.id,
        buyerRole: '角色',
        now: NOW,
      });
    }
    // 同一账号 acc-buyer 作为买家仍可领满 5 笔（不与卖家 3 笔合并）
    const buyListings = [];
    for (let i = 0; i < 5; i += 1) buyListings.push(await freeListing(db));
    for (const item of buyListings) {
      await expect(
        placeOrder(d1, {
          buyerAccountId: 'acc-buyer',
          listingId: item.id,
          buyerRole: '角色',
          now: NOW,
        }),
      ).resolves.toMatchObject({ order: { kind: 'free', status: 'settling' } });
    }
    // 第 6 笔才触达买家上限
    const sixth = await freeListing(db);
    let blocked: unknown;
    try {
      await placeOrder(d1, {
        buyerAccountId: 'acc-buyer',
        listingId: sixth.id,
        buyerRole: '角色',
        now: NOW,
      });
    } catch (error) {
      blocked = error;
    }
    expect(blocked).toBeInstanceOf(MarketError);
    expect((blocked as MarketError).code).toBe('FREE_ORDER_LIMIT');
    expect((blocked as MarketError).message).toMatch(/5.*领取/);
    // 卖家侧仍可继续接单（3 + 1 < 20）
    const sellExtra = await freeListing(db, { accountId: 'acc-buyer' });
    await expect(
      placeOrder(d1, {
        buyerAccountId: 'acc-buyer3',
        listingId: sellExtra.id,
        buyerRole: '角色',
        now: NOW,
      }),
    ).resolves.toMatchObject({ order: { kind: 'free', status: 'settling' } });
    db.close();
  });

  test('tick：免费单 48h 自动确认、72h 超时取消，均不写积分流水', async () => {
    const db = openMarketDb();
    const env = { DB: asD1(db) } as unknown as Env;
    const before = pointsSnapshot(db);

    // 72h 未发货 → 自动取消
    const timeout = await freeOrder(db);
    const t = await runMarketTick(env, NOW + 73 * HOUR);
    expect(t.refunded).toBe(1);
    expect(db.prepare('SELECT status FROM market_orders WHERE id = ?').get(timeout.order.id)).toMatchObject({
      status: 'cancelled',
    });
    expect(pointsSnapshot(db)).toEqual(before);

    // 48h 未确认 → 自动确认
    const auto = await freeOrder(db, NOW + 100 * HOUR);
    await shipOrder(idDb(db), 'acc-seller', auto.order.id, NOW + 101 * HOUR);
    const t2 = await runMarketTick(env, NOW + 150 * HOUR);
    expect(t2.autoConfirmed).toBe(1);
    expect(db.prepare('SELECT status FROM market_orders WHERE id = ?').get(auto.order.id)).toMatchObject({
      status: 'completed',
    });
    expect(pointsSnapshot(db)).toEqual(before);
    const stats = await readSellerStats(idDb(db), 'acc-seller');
    expect(stats.freeGivenCount).toBe(1);
    expect(stats.completedCount).toBe(0);
    db.close();
  });
});

/** 同一份 db 再包一个 D1 适配（仅测试便捷）。 */
function idDb(db: SqliteDatabase) {
  return asD1(db);
}

describe('付费回归 + 评价 + 卖家统计 + 参考价', () => {
  test('付费正常确认：积分一次结算、published stats + 价格参考；重复确认不重复计数', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    const { listing, order } = await paidShipped(db, 30);
    const confirmed = await confirmOrder(d1, 'acc-buyer', order.id, NOW + 2 * HOUR);
    expect(confirmed.order.status).toBe('completed');
    expect(confirmed.points).toEqual({ available: 70, settling: 0 });
    expect(db.prepare('SELECT available FROM points_accounts WHERE account_id = ?').get('acc-seller')).toMatchObject({
      available: 130,
    });
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listing.id)).toMatchObject({
      status: 'sold',
    });
    expect(await readSellerStats(d1, 'acc-seller')).toMatchObject({
      completedCount: 1,
      freeGivenCount: 0,
      ratedCount: 0,
      goodRate: null,
    });
    await confirmOrder(d1, 'acc-buyer', order.id, NOW + 3 * HOUR);
    expect(await readSellerStats(d1, 'acc-seller')).toMatchObject({ completedCount: 1 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM points_ledger WHERE kind = ?').get('sell')).toMatchObject({
      n: 1,
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM market_price_stats').get()).toMatchObject({ n: 1 });
    db.close();
  });

  test('评价：completed 且 price>0 的买家可评一次；匿名；其他情况拒绝', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    const { order } = await paidShipped(db, 40);
    // 未完成拒绝
    expect(await errorCode(rateOrder(d1, 'acc-buyer', order.id, { rating: 'good' }, NOW))).toBe('RATING_NOT_ALLOWED');
    await confirmOrder(d1, 'acc-buyer', order.id, NOW + 2 * HOUR);
    // 非买家 / 卖家自己拒绝
    expect(await errorCode(rateOrder(d1, 'acc-seller', order.id, { rating: 'good' }, NOW))).toBe('NOT_BUYER');
    expect(await errorCode(rateOrder(d1, 'acc-other', order.id, { rating: 'good' }, NOW))).toBe('NOT_BUYER');
    // 非法/超长
    expect(await errorCode(rateOrder(d1, 'acc-buyer', order.id, { rating: 'five', note: '' }, NOW))).toBe(
      'INVALID_INPUT',
    );
    expect(
      await errorCode(rateOrder(d1, 'acc-buyer', order.id, { rating: 'good', note: 'x'.repeat(61) }, NOW)),
    ).toBe('INVALID_INPUT');

    const rated = await rateOrder(d1, 'acc-buyer', order.id, { rating: 'good', note: '准时送到' }, NOW + 3 * HOUR);
    expect(rated.rating).toMatchObject({ rating: 'good', note: '准时送到' });
    expect(rated.sellerStats).toMatchObject({ completedCount: 1, ratedCount: 1, goodCount: 1, goodRate: 100 });
    // 重复评价拒绝
    expect(await errorCode(rateOrder(d1, 'acc-buyer', order.id, { rating: 'bad' }, NOW + 4 * HOUR))).toBe(
      'ALREADY_RATED',
    );
    expect((await readSellerStats(d1, 'acc-seller')).ratedCount).toBe(1);

    // 卖家名片匿名：有评价摘要、无买家身份；公开 JSON 不含买家 id/名字
    const profile = await readSellerProfile(d1, 'acc-seller', NOW + 4 * HOUR);
    expect(profile).toMatchObject({ accountId: 'acc-seller', name: '卖家阿甲', activeListingCount: 0 });
    expect(profile.stats).toMatchObject({ completedCount: 1, ratedCount: 1, goodRate: 100 });
    expect(profile.recentRatings[0]).toMatchObject({ rating: 'good', note: '准时送到' });
    const json = JSON.stringify(profile);
    expect(json).not.toContain('acc-buyer');
    expect(json).not.toContain('买家阿乙');
    db.close();
  });

  test('参考价：只统计近 30 天 completed 付费单；样本少标注；取消/在售/免费/超期不计', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    // 3 笔近 30 天付费成交：10/20/30
    for (const price of [10, 20, 30]) {
      const { order } = await paidShipped(db, price, NOW - 5 * DAY);
      await confirmOrder(d1, 'acc-buyer', order.id, NOW - 5 * DAY + 2 * HOUR);
    }
    // 后面还要下高价单/老单：先给测试买家充值（只改测试内存库）
    db.prepare('UPDATE points_accounts SET available = 1000 WHERE account_id = ?').run('acc-buyer');
    // 一笔取消的付费单
    const cancelledListing = await createListing(d1, listingInput({ price: 999, now: NOW }));
    const cancelledOrder = await placeOrder(d1, {
      buyerAccountId: 'acc-buyer',
      listingId: cancelledListing.id,
      buyerRole: '角色',
      now: NOW,
    });
    await cancelOrder(d1, 'acc-buyer', cancelledOrder.order.id, NOW + HOUR);
    // 一笔在售高价 + 一笔完成的免费单
    await createListing(d1, listingInput({ price: 888, now: NOW }));
    const free = await freeOrder(db, NOW);
    await confirmOrder(d1, 'acc-buyer', free.order.id, NOW + HOUR);
    // 一笔 31 天前的成交
    const old = await paidShipped(db, 50, NOW - 40 * DAY);
    await confirmOrder(d1, 'acc-buyer', old.order.id, NOW - 40 * DAY + 2 * HOUR);

    const stats = await listPriceStats(d1, NOW);
    expect(stats).toHaveLength(1);
    expect(stats[0]).toMatchObject({
      eggGameId: 3001,
      sampleCount: 3,
      minPrice: 10,
      maxPrice: 30,
      medianPrice: 20,
      lowSample: false,
      windowDays: 30,
    });
    // 列表接口随挂单带同物种参考价
    const listings = await listListings(d1, NOW);
    expect(listings.find((l) => l.price === 888)?.priceStats).toMatchObject({ sampleCount: 3, medianPrice: 20 });
    db.close();
  });
});

describe('卖家可交付状态', () => {
  test('自报可交付 2h 过期；常在时段；默认无状态；新卖家名片', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    const listing = await createListing(d1, listingInput({ price: 20 }));
    // 默认 S0：无状态
    expect((await listListings(d1, NOW)).find((l) => l.id === listing.id)?.sellerStatus).toBeNull();
    const profile0 = await readSellerProfile(d1, 'acc-seller', NOW);
    expect(profile0).toMatchObject({
      status: null,
      activeListingCount: 1,
      stats: { completedCount: 0, ratedCount: 0, goodRate: null, freeGivenCount: 0 },
    });

    const on = await setSellerStatus(d1, 'acc-seller', { available: true, scheduleText: '20:00–23:00' }, NOW);
    expect(on).toMatchObject({ available: true, expiresAt: NOW + 2 * HOUR, scheduleText: '20:00–23:00' });
    const shown = (await listListings(d1, NOW + HOUR)).find((l) => l.id === listing.id)!;
    expect(shown.sellerStatus).toMatchObject({ available: true, scheduleText: '20:00–23:00' });
    // 2h 到期自动消失
    const expired = (await listListings(d1, NOW + 2 * HOUR + 1)).find((l) => l.id === listing.id)!;
    expect(expired.sellerStatus?.available).toBe(false);
    expect((await readSellerProfile(d1, 'acc-seller', NOW + 2 * HOUR + 1)).status?.available).toBe(false);
    // 关掉周末：schedule 仍在，available false
    const off = await setSellerStatus(d1, 'acc-seller', { available: false }, NOW + 3 * HOUR);
    expect(off).toMatchObject({ available: false, expiresAt: null, scheduleText: '20:00–23:00' });
    expect(await errorCode(setSellerStatus(d1, 'acc-seller', { scheduleText: 'x'.repeat(41) }, NOW))).toBe(
      'INVALID_INPUT',
    );
    db.close();
  });
});

describe('卖家统计与订单聚合一致', () => {
  test('付费成交/取消/免费送出/评价计数与订单、评价原始行一致', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    // 付费完成 2 笔（1 好 1 一般）、付费取消 1 笔、免费完成 1 笔
    const paid1 = await paidShipped(db, 20);
    await confirmOrder(d1, 'acc-buyer', paid1.order.id, NOW + 2 * HOUR);
    await rateOrder(d1, 'acc-buyer', paid1.order.id, { rating: 'good', note: '好' }, NOW + 3 * HOUR);
    const paid2 = await paidShipped(db, 30);
    await confirmOrder(d1, 'acc-buyer', paid2.order.id, NOW + 2 * HOUR);
    await rateOrder(d1, 'acc-buyer', paid2.order.id, { rating: 'neutral', note: '一般' }, NOW + 3 * HOUR);
    const paid3Listing = await createListing(d1, listingInput({ price: 15 }));
    const paid3 = (
      await placeOrder(d1, { buyerAccountId: 'acc-buyer', listingId: paid3Listing.id, buyerRole: '角色', now: NOW })
    ).order;
    await cancelOrder(d1, 'acc-buyer', paid3.id, NOW + HOUR);
    const free = await freeOrder(db);
    await confirmOrder(d1, 'acc-buyer', free.order.id, NOW + 2 * HOUR);

    const stats = await readSellerStats(d1, 'acc-seller');
    const agg = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM market_orders WHERE seller_account_id='acc-seller' AND status='completed' AND price>0) AS completed,
           (SELECT COUNT(*) FROM market_orders WHERE seller_account_id='acc-seller' AND status='cancelled') AS cancelled,
           (SELECT COUNT(*) FROM market_orders WHERE seller_account_id='acc-seller' AND status='completed' AND price=0) AS free,
           (SELECT COUNT(*) FROM market_ratings WHERE seller_account_id='acc-seller') AS rated,
           (SELECT COUNT(*) FROM market_ratings WHERE seller_account_id='acc-seller' AND rating='good') AS good,
           (SELECT COUNT(*) FROM market_ratings WHERE seller_account_id='acc-seller' AND rating='neutral') AS neutral,
           (SELECT COUNT(*) FROM market_ratings WHERE seller_account_id='acc-seller' AND rating='bad') AS bad`,
      )
      .get() as Record<string, number>;
    expect(stats).toMatchObject({
      completedCount: agg.completed,
      cancelledCount: agg.cancelled,
      freeGivenCount: agg.free,
      ratedCount: agg.rated,
      goodCount: agg.good,
      neutralCount: agg.neutral,
      badCount: agg.bad,
      goodRate: 50,
    });
    db.close();
  });
});

describe('申诉 / 争议 / 管理员裁定', () => {
  test('买家仅 shipped 可申诉；重复幂等；tick 跳过；双方自行确认/取消被冻结', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    const env = { DB: d1 } as unknown as Env;
    const { listing, order } = await paidShipped(db, 30);

    // settling 不能申诉
    const settlingListing = await createListing(d1, listingInput({ price: 15 }));
    const settlingOrder = (
      await placeOrder(d1, { buyerAccountId: 'acc-buyer', listingId: settlingListing.id, buyerRole: '角色', now: NOW })
    ).order;
    expect(
      await errorCode(openDispute(d1, 'acc-buyer', settlingOrder.id, { reason: 'not_received' }, NOW)),
    ).toBe('DISPUTE_NOT_ALLOWED');
    // 卖家 / 第三方不能冒名
    expect(await errorCode(openDispute(d1, 'acc-seller', order.id, { reason: 'not_received' }, NOW))).toBe('NOT_BUYER');
    expect(await errorCode(openDispute(d1, 'acc-other', order.id, { reason: 'not_received' }, NOW))).toBe('NOT_BUYER');
    // 非法原因 / 超长陈述
    expect(await errorCode(openDispute(d1, 'acc-buyer', order.id, { reason: 'nope' }, NOW))).toBe('INVALID_INPUT');
    expect(
      await errorCode(openDispute(d1, 'acc-buyer', order.id, { reason: 'other', statement: 'x'.repeat(201) }, NOW)),
    ).toBe('INVALID_INPUT');

    const opened = await openDispute(
      d1,
      'acc-buyer',
      order.id,
      { reason: 'not_received', statement: '游戏里没收到' },
      NOW + 2 * HOUR,
    );
    expect(opened.dispute).toMatchObject({ reason: 'not_received', statement: '游戏里没收到', status: 'open' });
    expect(opened.order.dispute).toMatchObject({ status: 'open' });
    // 重复提交不产生第二条
    const again = await openDispute(d1, 'acc-buyer', order.id, { reason: 'other' }, NOW + 2 * HOUR + 1);
    expect(again.dispute.reason).toBe('not_received');
    expect(db.prepare('SELECT COUNT(*) AS n FROM market_disputes WHERE order_id = ?').get(order.id)).toMatchObject({
      n: 1,
    });

    // 争议中冻结：双方 confirm/cancel 明确冲突，状态/钱不变
    const before = pointsSnapshot(db);
    expect(await errorCode(confirmOrder(d1, 'acc-buyer', order.id, NOW + 3 * HOUR))).toBe('DISPUTE_OPEN');
    expect(await errorCode(cancelOrder(d1, 'acc-buyer', order.id, NOW + 3 * HOUR))).toBe('DISPUTE_OPEN');
    expect(await errorCode(cancelOrder(d1, 'acc-seller', order.id, NOW + 3 * HOUR))).toBe('DISPUTE_OPEN');
    expect(pointsSnapshot(db)).toEqual(before);
    expect(db.prepare('SELECT status FROM market_orders WHERE id = ?').get(order.id)).toMatchObject({
      status: 'shipped',
    });

    // tick 到 48h 以后仍跳过自动确认
    const t = await runMarketTick(env, NOW + 73 * HOUR);
    expect(t.autoConfirmed).toBe(0);
    expect(db.prepare('SELECT status FROM market_orders WHERE id = ?').get(order.id)).toMatchObject({
      status: 'shipped',
    });
    // 另一个 settling 单超时退款不受影响（只有争议单被跳过）
    expect(t.refunded).toBeGreaterThanOrEqual(1);
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listing.id)).toMatchObject({
      status: 'ordered',
    });
    db.close();
  });

  test('管理员裁定·退回买家：仅一次、审计完整、幂等、不可改判', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    const { listing, order } = await paidShipped(db, 30);
    await openDispute(d1, 'acc-buyer', order.id, { reason: 'wrong_egg', statement: '送错' }, NOW + 2 * HOUR);
    const before = pointsSnapshot(db);
    const resolved = await resolveDispute(d1, {
      orderId: order.id,
      resolution: 'refund',
      resolver: 'admin',
      resolutionNote: '核实未收到，退回',
      now: NOW + 3 * HOUR,
    });
    expect(resolved.order.status).toBe('cancelled');
    expect(resolved.dispute).toMatchObject({
      status: 'resolved_refund',
      resolver: 'admin',
      resolutionNote: '核实未收到，退回',
      resolvedAt: NOW + 3 * HOUR,
    });
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listing.id)).toMatchObject({
      status: 'active',
    });
    // 买家 100/0（可用加回、settling 清零）；卖家不变（未放款）；一条 refund 流水
    expect(db.prepare('SELECT available, settling FROM points_accounts WHERE account_id = ?').get('acc-buyer')).toMatchObject({
      available: 100,
      settling: 0,
    });
    // 卖家还没结算过，未创建积分账户（退款不动卖家）
    expect(db.prepare('SELECT available, settling FROM points_accounts WHERE account_id = ?').get('acc-seller')).toBeUndefined();
    expect(db.prepare("SELECT COUNT(*) AS n FROM points_ledger WHERE kind = 'refund'").get()).toMatchObject({ n: 1 });
    expect(await readSellerStats(d1, 'acc-seller')).toMatchObject({ completedCount: 0, cancelledCount: 1 });

    // 重复同裁定：幂等，不重复退款
    const snap = pointsSnapshot(db);
    const again = await resolveDispute(d1, {
      orderId: order.id,
      resolution: 'refund',
      resolver: 'admin',
      now: NOW + 4 * HOUR,
    });
    expect(again.order.status).toBe('cancelled');
    expect(pointsSnapshot(db)).toEqual(snap);
    // 已退款不可再放款
    expect(
      await errorCode(
        resolveDispute(d1, { orderId: order.id, resolution: 'release', resolver: 'admin', now: NOW + 5 * HOUR }),
      ),
    ).toBe('DISPUTE_ALREADY_RESOLVED');
    expect(pointsSnapshot(db)).toEqual(snap);
    expect(before.ledgerCount + 1).toBe(pointsSnapshot(db).ledgerCount); // 下单 buy + 退款 refund
    db.close();
  });

  test('管理员裁定·放款卖家：completed+sold+付费成交 +1；重复/并发不重复加分；不可改判', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    const { listing, order } = await paidShipped(db, 30);
    await openDispute(d1, 'acc-buyer', order.id, { reason: 'not_received' }, NOW + 2 * HOUR);

    const [a, b] = await Promise.allSettled([
      resolveDispute(d1, { orderId: order.id, resolution: 'release', resolver: 'admin', now: NOW + 3 * HOUR }),
      resolveDispute(d1, { orderId: order.id, resolution: 'release', resolver: 'admin', now: NOW + 3 * HOUR }),
    ]);
    expect([a, b].some((r) => r.status === 'fulfilled')).toBe(true);
    expect(db.prepare('SELECT status FROM market_orders WHERE id = ?').get(order.id)).toMatchObject({
      status: 'completed',
    });
    expect(db.prepare('SELECT status FROM market_listings WHERE id = ?').get(listing.id)).toMatchObject({
      status: 'sold',
    });
    expect(db.prepare('SELECT available, settling FROM points_accounts WHERE account_id = ?').get('acc-seller')).toMatchObject({
      available: 130,
      settling: 0,
    });
    expect(db.prepare('SELECT available, settling FROM points_accounts WHERE account_id = ?').get('acc-buyer')).toMatchObject({
      available: 70,
      settling: 0,
    });
    expect(db.prepare("SELECT COUNT(*) AS n FROM points_ledger WHERE kind = 'sell'").get()).toMatchObject({ n: 1 });
    expect(await readSellerStats(d1, 'acc-seller')).toMatchObject({ completedCount: 1, goodRate: null });
    expect(db.prepare('SELECT COUNT(*) AS n FROM market_price_stats WHERE order_id = ?').get(order.id)).toMatchObject({
      n: 1,
    });
    const resolved = db.prepare('SELECT status, resolver FROM market_disputes WHERE order_id = ?').get(order.id);
    expect(resolved).toMatchObject({ status: 'resolved_release', resolver: 'admin' });

    // 重复同裁定：幂等；反向裁定拒绝
    const after = pointsSnapshot(db);
    await resolveDispute(d1, { orderId: order.id, resolution: 'release', resolver: 'admin', now: NOW + 4 * HOUR });
    expect(pointsSnapshot(db)).toEqual(after);
    expect(
      await errorCode(
        resolveDispute(d1, { orderId: order.id, resolution: 'refund', resolver: 'admin', now: NOW + 5 * HOUR }),
      ),
    ).toBe('DISPUTE_ALREADY_RESOLVED');
    expect(pointsSnapshot(db)).toEqual(after);
    db.close();
  });

  test('免费单争议裁定不动积分；release 记 free_given_count，不计付费成交/参考价', async () => {
    const db = openMarketDb();
    const d1 = asD1(db);
    const before = pointsSnapshot(db);
    const one = await freeOrder(db);
    await shipOrder(d1, 'acc-seller', one.order.id, NOW + HOUR);
    await openDispute(d1, 'acc-buyer', one.order.id, { reason: 'wrong_egg' }, NOW + 2 * HOUR);
    const release = await resolveDispute(d1, {
      orderId: one.order.id,
      resolution: 'release',
      resolver: 'admin',
      now: NOW + 3 * HOUR,
    });
    expect(release.order.status).toBe('completed');
    expect(pointsSnapshot(db)).toEqual(before);
    expect(await readSellerStats(d1, 'acc-seller')).toMatchObject({
      completedCount: 0,
      freeGivenCount: 1,
      ratedCount: 0,
    });
    expect(await listPriceStats(d1, NOW)).toEqual([]);

    const two = await freeOrder(db);
    await shipOrder(d1, 'acc-seller', two.order.id, NOW + HOUR);
    await openDispute(d1, 'acc-buyer', two.order.id, { reason: 'not_received' }, NOW + 2 * HOUR);
    const refund = await resolveDispute(d1, {
      orderId: two.order.id,
      resolution: 'refund',
      resolver: 'admin',
      now: NOW + 3 * HOUR,
    });
    expect(refund.order.status).toBe('cancelled');
    expect(pointsSnapshot(db)).toEqual(before);
    expect(await readSellerStats(d1, 'acc-seller')).toMatchObject({
      completedCount: 0,
      freeGivenCount: 1,
      cancelledCount: 1,
    });
    db.close();
  });

  test('小阿布事件：申诉 opened/resolved 稳定 eventId、双方 uid、重复不重复入队', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const env = { DB: d1 } as unknown as Env;
    const { order } = await paidShipped(db, 30);
    await openDispute(d1, 'acc-buyer', order.id, { reason: 'not_received', statement: '没收到' }, NOW + 2 * HOUR);
    const rows = db
      .prepare('SELECT id, side, payload_json FROM egg_patrol_notifications WHERE trade_id = ? ORDER BY id')
      .all(order.id) as { id: string; side: string; payload_json: string }[];
    const opened = rows.find((r) => r.side === 'market-dispute-opened');
    expect(opened?.id).toBe(`market:dispute.opened:${order.id}:0`);
    const payload = JSON.parse(opened!.payload_json) as { kind: string; uids: string[] };
    expect(payload.kind).toBe('market.dispute.opened');
    expect(payload.uids.sort()).toEqual(['100001', '200002']);

    // 重复申诉不新增事件
    await openDispute(d1, 'acc-buyer', order.id, { reason: 'not_received' }, NOW + 2 * HOUR + 1);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM egg_patrol_notifications WHERE side = 'market-dispute-opened'").get(),
    ).toMatchObject({ n: 1 });

    await resolveDispute(d1, { orderId: order.id, resolution: 'refund', resolver: 'admin', now: NOW + 3 * HOUR });
    await resolveDispute(d1, { orderId: order.id, resolution: 'refund', resolver: 'admin', now: NOW + 4 * HOUR });
    const resolvedRows = db
      .prepare("SELECT id, payload_json FROM egg_patrol_notifications WHERE side = 'market-dispute-resolved'")
      .all() as { id: string; payload_json: string }[];
    expect(resolvedRows).toHaveLength(1);
    expect(resolvedRows[0]!.id).toBe(`market:dispute.resolved:${order.id}:0`);
    expect(JSON.parse(resolvedRows[0]!.payload_json).uids.sort()).toEqual(['100001', '200002']);
    // 事件仍然有效（订单已取消、申诉已处理）
    expect(
      await import('./events').then((m) => m.marketNotificationCurrent(d1, JSON.parse(resolvedRows[0]!.payload_json))),
    ).toBe(true);
    void env;
    db.close();
  });

  test('并发交错：预检通过后、batch 前开申诉，confirm/cancel 的状态与积分更新被原子守卫拦截', async () => {
    const withOpenDisputeAtBatch = (db: SqliteDatabase, orderId: string): D1Database => {
      const base = asD1(db);
      let opened = false;
      return {
        prepare: (sql: string) => base.prepare(sql),
        batch: async (statements: Parameters<D1Database['batch']>[0]) => {
          if (!opened) {
            opened = true;
            db.prepare(
              `INSERT INTO market_disputes (order_id, opened_by, reason, statement, status, created_at)
               VALUES (?, 'acc-buyer', 'not_received', '', 'open', ?)`,
            ).run(orderId, NOW + 3 * HOUR);
          }
          return base.batch(statements);
        },
      } as unknown as D1Database;
    };

    // confirmOrder：预检 hasOpenDispute=false 后仲裁插入 open dispute，再执行原 batch
    const confirmDb = openMarketDb();
    const confirmD1 = asD1(confirmDb);
    const confirmCase = await paidShipped(confirmDb, 30);
    await readPoints(confirmD1, 'acc-seller', NOW); // 账户已存在，确保 batch 命中状态/积分更新
    const confirmBefore = pointsSnapshot(confirmDb);
    expect(
      await errorCode(
        confirmOrder(withOpenDisputeAtBatch(confirmDb, confirmCase.order.id), 'acc-buyer', confirmCase.order.id, NOW + 3 * HOUR),
      ),
    ).toBe('DISPUTE_OPEN');
    expect(confirmDb.prepare('SELECT status FROM market_orders WHERE id = ?').get(confirmCase.order.id)).toMatchObject({
      status: 'shipped',
    });
    expect(confirmDb.prepare("SELECT COUNT(*) AS n FROM points_ledger WHERE kind = 'sell'").get()).toMatchObject({ n: 0 });
    expect(pointsSnapshot(confirmDb)).toEqual(confirmBefore);
    confirmDb.close();

    // cancelOrder：预检 hasOpenDispute=false 后仲裁插入 open dispute，再执行原 batch
    const cancelDb = openMarketDb();
    const cancelD1 = asD1(cancelDb);
    const cancelCase = await paidShipped(cancelDb, 30);
    await readPoints(cancelD1, 'acc-buyer', NOW);
    const cancelBefore = pointsSnapshot(cancelDb);
    expect(
      await errorCode(
        cancelOrder(withOpenDisputeAtBatch(cancelDb, cancelCase.order.id), 'acc-seller', cancelCase.order.id, NOW + 3 * HOUR),
      ),
    ).toBe('DISPUTE_OPEN');
    expect(cancelDb.prepare('SELECT status FROM market_orders WHERE id = ?').get(cancelCase.order.id)).toMatchObject({
      status: 'shipped',
    });
    expect(cancelDb.prepare("SELECT COUNT(*) AS n FROM points_ledger WHERE kind = 'refund'").get()).toMatchObject({ n: 0 });
    expect(pointsSnapshot(cancelDb)).toEqual(cancelBefore);
    cancelDb.close();
  });
});

describe('卖家快捷备注', () => {
  test('仅卖家可写、≤80、双方可见、第三方不可见、不冒充 IM；每次备注一条事件', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const { order } = await paidShipped(db, 30);
    expect(await errorCode(addOrderNote(d1, 'acc-buyer', order.id, '买家写', NOW))).toBe('NOT_SELLER');
    expect(await errorCode(addOrderNote(d1, 'acc-seller', order.id, '   ', NOW))).toBe('INVALID_INPUT');
    expect(await errorCode(addOrderNote(d1, 'acc-seller', order.id, 'x'.repeat(81), NOW))).toBe('INVALID_INPUT');

    const note = await addOrderNote(d1, 'acc-seller', order.id, '我现在可以送，你在吗', NOW + HOUR);
    expect(note).toMatchObject({ body: '我现在可以送，你在吗', authorSide: 'sell' });
    const sellerView = (await listOrders(d1, 'acc-seller')).find((o) => o.id === order.id)!;
    const buyerView = (await listOrders(d1, 'acc-buyer')).find((o) => o.id === order.id)!;
    expect(sellerView.notes.map((n) => n.body)).toEqual(['我现在可以送，你在吗']);
    expect(buyerView.notes.map((n) => n.body)).toEqual(['我现在可以送，你在吗']);
    expect(await listOrders(d1, 'acc-other')).toEqual([]);

    await addOrderNote(d1, 'acc-seller', order.id, '已送出，请确认', NOW + 2 * HOUR);
    const events = db
      .prepare("SELECT id FROM egg_patrol_notifications WHERE trade_id = ? AND side = 'market-order-note' ORDER BY id")
      .all(order.id) as { id: string }[];
    // openFullDb 的买家绑定了 uid 200002 → 应有两条按备注 id 区分的事件
    expect(events).toHaveLength(2);
    expect(events.every((e) => e.id.startsWith(`market:order.note:${order.id}:`))).toBe(true);
    db.close();
  });
});

describe('HTTP：管理员 fail closed + 新接口契约', () => {
  const SELLER_TOKEN = 'seller-token-upgrade-0123456789';
  const BUYER_TOKEN = 'buyer-token-upgrade-0123456789';
  const ADMIN_TOKEN = 'admin-token-upgrade-0123456789';

  async function setupHttp() {
    const db = openMarketDb();
    const token = db.prepare(
      'INSERT INTO tokens (token_hash, account_id, created_at, last_used_at) VALUES (?, ?, ?, ?)',
    );
    token.run(await sha256Hex(SELLER_TOKEN), 'acc-seller', NOW, NOW);
    token.run(await sha256Hex(BUYER_TOKEN), 'acc-buyer', NOW, NOW);
    const env = { DB: asD1(db), MARKET_ADMIN_TOKEN: ADMIN_TOKEN } as unknown as Env;
    return { db, env };
  }

  const req = (path: string, token: string | null, method = 'GET', body?: unknown) =>
    new Request(`https://example.com${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  test('普通用户/无 token 调管理员裁定 403；无 ADMIN_TOKEN 环境也 403；正确管理员 200', async () => {
    const { db, env } = await setupHttp();
    const d1 = asD1(db);
    const created = await handleMarket(
      req('/api/market/listings', SELLER_TOKEN, 'POST', listingInput({ price: 30, eggKey: 'http-up-1' })),
      env,
      null,
    );
    expect(created.status).toBe(200);
    const listing = ((await created.json()) as any).listing;
    const placedRes = await handleMarket(
      req('/api/market/orders', BUYER_TOKEN, 'POST', {
        listingId: listing.id,
        buyerRole: '阿乙角色',
        buyerContact: '群内联系',
      }),
      env,
      null,
    );
    expect(placedRes.status).toBe(200);
    const order = ((await placedRes.json()) as any).order;
    await handleMarket(req(`/api/market/orders/${order.id}/ship`, SELLER_TOKEN, 'POST'), env, null);
    const disputed = await handleMarket(
      req(`/api/market/orders/${order.id}/dispute`, BUYER_TOKEN, 'POST', {
        reason: 'not_received',
        statement: '没收到',
      }),
      env,
      null,
    );
    expect(disputed.status).toBe(200);
    expect(((await disputed.json()) as any).order.dispute.status).toBe('open');

    const adminPath = `/api/market/admin/disputes/${order.id}/resolve`;
    const noToken = await handleMarketAdmin(req(adminPath, null, 'POST', { resolution: 'refund' }), env, null);
    expect(noToken.status).toBe(403);
    const asBuyer = await handleMarketAdmin(
      req(adminPath, BUYER_TOKEN, 'POST', { resolution: 'refund' }),
      env,
      null,
    );
    expect(asBuyer.status).toBe(403);
    const asSeller = await handleMarketAdmin(
      req(adminPath, SELLER_TOKEN, 'POST', { resolution: 'release' }),
      env,
      null,
    );
    expect(asSeller.status).toBe(403);
    expect(db.prepare('SELECT status FROM market_disputes WHERE order_id = ?').get(order.id)).toMatchObject({
      status: 'open',
    });

    // 环境没配 token：即便带正确头的字符串也 fail closed
    const noSecret = await handleMarketAdmin(
      req(adminPath, ADMIN_TOKEN, 'POST', { resolution: 'refund' }),
      { DB: d1 } as unknown as Env,
      null,
    );
    expect(noSecret.status).toBe(403);

    const ok = await handleMarketAdmin(
      req(adminPath, ADMIN_TOKEN, 'POST', { resolution: 'refund', resolutionNote: '核实退回' }),
      env,
      null,
    );
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as any;
    expect(body.order.status).toBe('cancelled');
    expect(body.dispute).toMatchObject({ status: 'resolved_refund', resolutionNote: '核实退回' });
    db.close();
  });

  test('下单缺收蛋角色 400；列表/资料/状态/价格参考/评价/备注接口可用，公开响应不泄漏联系说明', async () => {
    const { db, env } = await setupHttp();
    const listed = await handleMarket(
      req('/api/market/listings', SELLER_TOKEN, 'POST', listingInput({ price: 30, eggKey: 'http-up-2', note: '今晚送' })),
      env,
      null,
    );
    const listing = ((await listed.json()) as any).listing;
    expect(listing).toMatchObject({ kind: 'points', note: '今晚送' });
    const missingRole = await handleMarket(
      req('/api/market/orders', BUYER_TOKEN, 'POST', { listingId: listing.id }),
      env,
      null,
    );
    expect(missingRole.status).toBe(400);
    expect(((await missingRole.json()) as any).code).toBe('BUYER_ROLE_REQUIRED');
    const placed = await handleMarket(
      req('/api/market/orders', BUYER_TOKEN, 'POST', {
        listingId: listing.id,
        buyerRole: '阿乙角色',
        buyerContact: '神秘联系方式',
      }),
      env,
      null,
    );
    expect(placed.status).toBe(200);
    const order = ((await placed.json()) as any).order;
    expect(order).toMatchObject({ buyerRole: '阿乙角色', buyerContact: '神秘联系方式' });

    const listRes = await handleMarket(req('/api/market/listings', BUYER_TOKEN), env, null);
    expect(await listRes.text()).not.toContain('神秘联系方式');
    const profileRes = await handleMarket(req('/api/market/sellers/acc-seller', BUYER_TOKEN), env, null);
    expect(profileRes.status).toBe(200);
    const profile = ((await profileRes.json()) as any).seller;
    expect(profile).toMatchObject({ accountId: 'acc-seller', activeListingCount: 0 });
    expect(JSON.stringify(profile)).not.toContain('神秘联系方式');

    const statusRes = await handleMarket(
      req('/api/market/seller/status', SELLER_TOKEN, 'POST', { available: true, scheduleText: '20:00–23:00' }),
      env,
      null,
    );
    expect(statusRes.status).toBe(200);
    expect(((await statusRes.json()) as any).sellerStatus).toMatchObject({ available: true });
    const statsRes = await handleMarket(req('/api/market/price-stats', BUYER_TOKEN), env, null);
    expect(statsRes.status).toBe(200);
    expect(((await statsRes.json()) as any).stats).toEqual([]);

    // 卖家发货 → 买家评价
    await handleMarket(req(`/api/market/orders/${order.id}/ship`, SELLER_TOKEN, 'POST'), env, null);
    await handleMarket(req(`/api/market/orders/${order.id}/confirm`, BUYER_TOKEN, 'POST'), env, null);
    const rateRes = await handleMarket(
      req(`/api/market/orders/${order.id}/rate`, BUYER_TOKEN, 'POST', { rating: 'good', note: '好' }),
      env,
      null,
    );
    expect(rateRes.status).toBe(200);
    expect(((await rateRes.json()) as any).sellerStats).toMatchObject({ ratedCount: 1, goodRate: 100 });
    const dupRate = await handleMarket(
      req(`/api/market/orders/${order.id}/rate`, BUYER_TOKEN, 'POST', { rating: 'bad' }),
      env,
      null,
    );
    expect(dupRate.status).toBe(409);
    expect(((await dupRate.json()) as any).code).toBe('ALREADY_RATED');
    // 公开 profile 的评价匿名（无 buyer 账号/名字）
    const profileAfter = await handleMarket(req('/api/market/sellers/acc-seller', BUYER_TOKEN), env, null);
    const profileText = await profileAfter.text();
    expect((JSON.parse(profileText) as any).seller.recentRatings[0]).toMatchObject({ rating: 'good', note: '好' });
    expect(profileText).not.toContain('acc-buyer');
    expect(profileText).not.toContain('买家阿乙');
    db.close();
  });
});
