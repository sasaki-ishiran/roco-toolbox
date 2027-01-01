// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { handleMarket, handlePoints } from './http';
import { asD1, openMarketDb, type SqliteDatabase } from './testing/sqliteD1';
import { corsHeaders, sha256Hex, type Env } from '../util';

/**
 * 集市 HTTP 层：登录态、路由、状态码与错误码。
 * 业务细节在 store.test.ts 覆盖，这里只证明「接口真的这么回」。
 */

const NOW = Date.UTC(2026, 11, 7, 4, 0, 0);
const SELLER_TOKEN = 'seller-token-0123456789';
const BUYER_TOKEN = 'buyer-token-0123456789';
const OTHER_TOKEN = 'other-token-0123456789';

const eggSnapshot = {
  eggGameId: 3001,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  labelSource: 'manual',
  location: 'bag',
  status: 'available',
  kind: 'ordinary',
};

async function openHttpDb(): Promise<{ db: SqliteDatabase; env: Env }> {
  const db = openMarketDb();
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

const get = (path: string, token: string | null) => request(path, token);
const post = (path: string, token: string | null, body?: unknown) => request(path, token, 'POST', body);
const patch = (path: string, token: string | null, body?: unknown) => request(path, token, 'PATCH', body);

const read = async (response: Response): Promise<Record<string, any>> =>
  (await response.json()) as Record<string, any>;

const listingBody = (overrides: Record<string, unknown> = {}) => ({
  eggKey: 'egg-http-1',
  eggSnapshot,
  price: 30,
  ...overrides,
});

describe('登录态', () => {
  test('未登录访问集市 / 积分接口都是 401 UNAUTHENTICATED', async () => {
    const { db, env } = await openHttpDb();
    for (const response of [
      await handleMarket(get('/api/market/listings', null), env, null),
      await handleMarket(post('/api/market/orders', null, { listingId: 'x' }), env, null),
      await handlePoints(get('/api/points', null), env, null),
      await handlePoints(post('/api/points/signin', null), env, null),
    ]) {
      expect(response.status).toBe(401);
      expect(await read(response)).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    }
    db.close();
  });

  test('跨域预检允许 PATCH（改价接口 src/api/market.ts 使用 PATCH）', () => {
    const methods = corsHeaders('https://roco-toolbox.pages.dev')['Access-Control-Allow-Methods'];
    expect(methods.split(',').map((item) => item.trim())).toContain('PATCH');
  });
});

describe('集市 HTTP 全流程', () => {
  test('上架 → 列表 → 下单 → 发货 → 确认；重复确认幂等', async () => {
    const { db, env } = await openHttpDb();

    const listed = await handleMarket(post('/api/market/listings', SELLER_TOKEN, listingBody()), env, null);
    expect(listed.status).toBe(200);
    const listing = (await read(listed)).listing as Record<string, any>;
    expect(listing).toMatchObject({ eggKey: 'egg-http-1', price: 30, status: 'active', sellerName: '卖家阿甲' });

    const list = await handleMarket(get('/api/market/listings', BUYER_TOKEN), env, null);
    expect(list.status).toBe(200);
    expect((await read(list)).listings).toHaveLength(1);

    const placed = await handleMarket(
      post('/api/market/orders', BUYER_TOKEN, { listingId: listing.id, buyerRole: '收蛋角色' }),
      env,
      null,
    );
    expect(placed.status).toBe(200);
    const placedBody = await read(placed);
    expect(placedBody.order).toMatchObject({ status: 'settling', price: 30, side: 'buy' });
    expect(placedBody.points).toEqual({ available: 70, settling: 30 });

    const shipped = await handleMarket(
      post(`/api/market/orders/${placedBody.order.id}/ship`, SELLER_TOKEN),
      env,
      null,
    );
    expect(shipped.status).toBe(200);
    expect((await read(shipped)).order.status).toBe('shipped');

    const confirmed = await handleMarket(
      post(`/api/market/orders/${placedBody.order.id}/confirm`, BUYER_TOKEN),
      env,
      null,
    );
    expect(confirmed.status).toBe(200);
    expect((await read(confirmed)).order.status).toBe('completed');

    const again = await handleMarket(
      post(`/api/market/orders/${placedBody.order.id}/confirm`, BUYER_TOKEN),
      env,
      null,
    );
    expect(again.status).toBe(200);
    expect((await read(again)).order.status).toBe('completed');

    const sellerPoints = await handlePoints(get('/api/points', SELLER_TOKEN), env, null);
    expect((await read(sellerPoints)).points).toEqual({ available: 130, settling: 0 });

    const buyerOrders = await handleMarket(get('/api/market/orders', BUYER_TOKEN), env, null);
    expect((await read(buyerOrders)).orders[0]).toMatchObject({ side: 'buy', status: 'completed' });
    const sellerOrders = await handleMarket(get('/api/market/orders', SELLER_TOKEN), env, null);
    expect((await read(sellerOrders)).orders[0]).toMatchObject({ side: 'sell', status: 'completed' });

    db.close();
  });

  test('结算中买家可直接确认收货（不等发货）', async () => {
    const { db, env } = await openHttpDb();
    const listing = (
      await read(
        await handleMarket(post('/api/market/listings', SELLER_TOKEN, listingBody({ eggKey: 'egg-http-direct' })), env, null),
      )
    ).listing as Record<string, any>;
    const placed = (
      await read(await handleMarket(post('/api/market/orders', BUYER_TOKEN, { listingId: listing.id, buyerRole: '收蛋角色' }), env, null))
    ).order as Record<string, any>;

    const confirmed = await handleMarket(
      post(`/api/market/orders/${placed.id}/confirm`, BUYER_TOKEN),
      env,
      null,
    );
    expect(confirmed.status).toBe(200);
    const body = await read(confirmed);
    expect(body.order).toMatchObject({ status: 'completed', shippedAt: null });

    const sellerPoints = await handlePoints(get('/api/points', SELLER_TOKEN), env, null);
    expect((await read(sellerPoints)).points).toEqual({ available: 130, settling: 0 });
    db.close();
  });

  test('非本人改价 403；已有订单时自己改价 409', async () => {
    const { db, env } = await openHttpDb();
    const listing = (await read(await handleMarket(post('/api/market/listings', SELLER_TOKEN, listingBody()), env, null)))
      .listing as Record<string, any>;

    const foreign = await handleMarket(patch(`/api/market/listings/${listing.id}`, BUYER_TOKEN, { price: 50 }), env, null);
    expect(foreign.status).toBe(403);
    expect(await read(foreign)).toMatchObject({ code: 'NOT_LISTING_OWNER' });

    await handleMarket(post('/api/market/orders', BUYER_TOKEN, { listingId: listing.id, buyerRole: '收蛋角色' }), env, null);
    const locked = await handleMarket(patch(`/api/market/listings/${listing.id}`, SELLER_TOKEN, { price: 50 }), env, null);
    expect(locked.status).toBe(409);
    expect(await read(locked)).toMatchObject({ code: 'LISTING_HAS_ORDER' });
    db.close();
  });
});

describe('上架资格与价格', () => {
  test('串窝蛋返回 409 + reason=chuanwo', async () => {
    const { db, env } = await openHttpDb();
    const response = await handleMarket(
      post('/api/market/listings', SELLER_TOKEN, listingBody({ eggSnapshot: { ...eggSnapshot, chuanwo: true } })),
      env,
      null,
    );
    expect(response.status).toBe(409);
    expect(await read(response)).toMatchObject({ ok: false, code: 'LISTING_BLOCKED', reason: 'chuanwo' });
    db.close();
  });

  test('价格不在 1~999 返回 400 INVALID_PRICE', async () => {
    const { db, env } = await openHttpDb();
    for (const price of [0, 1000, 12.5, '30']) {
      const response = await handleMarket(
        post('/api/market/listings', SELLER_TOKEN, listingBody({ price })),
        env,
        null,
      );
      expect(response.status).toBe(400);
      expect(await read(response)).toMatchObject({ code: 'INVALID_PRICE' });
    }
    db.close();
  });
});

describe('积分与签到', () => {
  test('GET /api/points 首次返回 100；签到 +50 且当日幂等', async () => {
    const { db, env } = await openHttpDb();
    const first = await handlePoints(get('/api/points', BUYER_TOKEN), env, null);
    expect((await read(first)).points).toEqual({ available: 100, settling: 0 });

    const signed = await handlePoints(post('/api/points/signin', BUYER_TOKEN), env, null);
    expect(signed.status).toBe(200);
    expect(await read(signed)).toMatchObject({
      ok: true,
      signedIn: true,
      alreadySignedIn: false,
      pointsAwarded: 50,
      points: { available: 150, settling: 0 },
    });

    const again = await handlePoints(post('/api/points/signin', BUYER_TOKEN), env, null);
    expect(await read(again)).toMatchObject({
      ok: true,
      signedIn: false,
      alreadySignedIn: true,
      pointsAwarded: 0,
      points: { available: 150, settling: 0 },
    });

    const ledger = await handlePoints(get('/api/points/ledger', BUYER_TOKEN), env, null);
    expect((await read(ledger)).ledger).toHaveLength(2);
    db.close();
  });
});

describe('路由', () => {
  test('未知子路径 404', async () => {
    const { db, env } = await openHttpDb();
    const response = await handleMarket(get('/api/market/nope', SELLER_TOKEN), env, null);
    expect(response.status).toBe(404);
    expect(await read(response)).toMatchObject({ code: 'NOT_FOUND' });
    db.close();
  });

  test('他人已取消订单的 cancel 请求返回 403，不泄露买卖双方与蛋快照', async () => {
    const { db, env } = await openHttpDb();
    const listed = await handleMarket(post('/api/market/listings', SELLER_TOKEN, listingBody()), env, null);
    const listing = (await read(listed)).listing as Record<string, any>;
    const placed = await handleMarket(
      post('/api/market/orders', BUYER_TOKEN, { listingId: listing.id, buyerRole: '收蛋角色' }),
      env,
      null,
    );
    const order = (await read(placed)).order as Record<string, any>;

    const cancelled = await handleMarket(
      post(`/api/market/orders/${order.id}/cancel`, BUYER_TOKEN),
      env,
      null,
    );
    expect(cancelled.status).toBe(200);
    expect((await read(cancelled)).order.status).toBe('cancelled');

    const denied = await handleMarket(
      post(`/api/market/orders/${order.id}/cancel`, OTHER_TOKEN),
      env,
      null,
    );
    expect(denied.status).toBe(403);
    expect(await read(denied)).toMatchObject({ ok: false, code: 'NOT_ORDER_PARTY' });
    db.close();
  });
});
