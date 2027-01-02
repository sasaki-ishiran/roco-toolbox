// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import {
  handleOnlineStatus,
  loadCachedOnlineStatuses,
  mergeOnlineStatusLedger,
  ONLINE_STATUS_CACHE_TTL_MS,
  ONLINE_STATUS_COST,
  ONLINE_STATUS_HOURLY_LIMIT,
  parseUpstreamOnlineStatus,
} from './onlineStatus';
import { handlePoints } from './market/http';
import { createListing, ensurePointsAccount, listListings, peekPoints } from './market/store';
import { asD1, openFullDb, type SqliteDatabase } from './market/testing/sqliteD1';
import { sha256Hex, type Env } from './util';

const NOW = Date.UTC(2027, 0, 1, 12, 0, 0);
const USER_A_TOKEN = 'online-status-user-a-token-001';
const USER_B_TOKEN = 'online-status-user-b-token-002';
const TARGET_UID = '123456789';

async function openDb(apiKey: string | null = 'test-patrol-key'): Promise<{
  db: SqliteDatabase;
  env: Env;
}> {
  const db = openFullDb();
  const d1 = asD1(db);
  db.prepare(
    'INSERT INTO tokens (token_hash, account_id, created_at, last_used_at) VALUES (?, ?, ?, ?)',
  ).run(await sha256Hex(USER_A_TOKEN), 'acc-seller', NOW, NOW);
  db.prepare(
    'INSERT INTO tokens (token_hash, account_id, created_at, last_used_at) VALUES (?, ?, ?, ?)',
  ).run(await sha256Hex(USER_B_TOKEN), 'acc-buyer', NOW, NOW);
  await ensurePointsAccount(d1, 'acc-seller', NOW);
  await ensurePointsAccount(d1, 'acc-buyer', NOW);
  return {
    db,
    env: {
      DB: d1,
      ...(apiKey !== null ? { ROCOM_PATROL_API_KEY: apiKey } : {}),
    } as unknown as Env,
  };
}

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function okOnlinePayload(overrides?: {
  uid?: string;
  nick?: string;
  online?: boolean;
  battleStateName?: string;
  lastLogoutTime?: number;
}) {
  return {
    code: 0,
    data: {
      player_info: {
        uid: overrides?.uid ?? TARGET_UID,
        nick: overrides?.nick ?? '洛克小勇士',
        online: overrides?.online ?? true,
        ...(overrides?.lastLogoutTime ? { last_logout_time: overrides.lastLogoutTime } : {}),
      },
      battle_brief_info: {
        battle_state_name: overrides?.battleStateName ?? '对战中',
      },
    },
  };
}

async function callApi(
  env: Env,
  method: 'GET' | 'POST',
  path: string,
  options?: {
    token?: string | null;
    body?: unknown;
    now?: number;
    fetcher?: typeof fetch;
  },
): Promise<{ status: number; body: Record<string, any> }> {
  const token = options?.token === undefined ? USER_A_TOKEN : options.token;
  const response = await handleOnlineStatus(
    new Request(`https://example.com${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    }),
    env,
    null,
    { now: options?.now ?? NOW, fetcher: options?.fetcher },
  );
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

describe('parseUpstreamOnlineStatus', () => {
  test('正确解析在线+对战状态与离线+毫秒级离线时间戳', () => {
    const online = parseUpstreamOnlineStatus(okOnlinePayload(), TARGET_UID, NOW);
    expect(online).toMatchObject({
      uid: TARGET_UID,
      online: true,
      statusText: '对战中',
      detail: { nick: '洛克小勇士', battleStateName: '对战中', lastLogoutTime: null },
      checkedAt: NOW,
      expiresAt: NOW + ONLINE_STATUS_CACHE_TTL_MS,
    });

    const offline = parseUpstreamOnlineStatus(
      {
        code: 0,
        data: {
          player_info: {
            uid: TARGET_UID,
            nick: '离线号',
            online: false,
            last_logout_time: 1767225600000,
          },
        },
      },
      TARGET_UID,
      NOW,
    );
    expect(offline).toMatchObject({
      uid: TARGET_UID,
      online: false,
      statusText: '离线',
      detail: { nick: '离线号', lastLogoutTime: 1767225600 },
    });
  });

  test('非 0 code、排队中或缺少 online 布尔值返回 null', () => {
    expect(parseUpstreamOnlineStatus({ code: 500, message: 'err' }, TARGET_UID, NOW)).toBeNull();
    expect(parseUpstreamOnlineStatus({ code: 0, data: { status: 'queued' } }, TARGET_UID, NOW)).toBeNull();
    expect(parseUpstreamOnlineStatus({ code: 0, data: { player_info: { uid: TARGET_UID } } }, TARGET_UID, NOW)).toBeNull();
  });
});

describe('在线状态付费查询接口', () => {
  test('未登录 401、非法 UID 400、未配置密钥 503 且 0 扣分', async () => {
    const { env } = await openDb(null);
    const unauth = await callApi(env, 'POST', '/api/online-status/query', {
      token: null,
      body: { uid: TARGET_UID },
    });
    expect(unauth.status).toBe(401);

    const invalid = await callApi(env, 'POST', '/api/online-status/query', {
      body: { uid: 'abc-123' },
    });
    expect(invalid.status).toBe(400);

    const unconfigured = await callApi(env, 'POST', '/api/online-status/query', {
      body: { uid: TARGET_UID },
    });
    expect(unconfigured.status).toBe(503);
    expect(unconfigured.body.charged).toBe(0);
    expect((await peekPoints(env.DB, 'acc-seller')).available).toBe(100);
  });

  test('余额不足时直接拦截、0 扣分且不调上游', async () => {
    const { db, env } = await openDb();
    db.prepare('UPDATE points_accounts SET available = 4 WHERE account_id = ?').run('acc-seller');
    const fetcher = vi.fn<typeof fetch>();

    const res = await callApi(env, 'POST', '/api/online-status/query', {
      body: { uid: TARGET_UID },
      fetcher,
    });

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      ok: false,
      code: 'insufficient_points',
      balance: 4,
      required: ONLINE_STATUS_COST,
      charged: 0,
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect((await peekPoints(env.DB, 'acc-seller')).available).toBe(4);
  });

  test('上游失败 / 超时 / 返回错误码一律 0 扣分且不写缓存', async () => {
    const { env } = await openDb();

    const fail500 = await callApi(env, 'POST', '/api/online-status/query', {
      body: { uid: TARGET_UID },
      fetcher: vi.fn<typeof fetch>().mockResolvedValue(mockJsonResponse({ code: 500 }, 500)),
    });
    expect(fail500.status).toBe(502);
    expect(fail500.body).toMatchObject({ ok: false, code: 'upstream_failed', charged: 0 });
    expect((await peekPoints(env.DB, 'acc-seller')).available).toBe(100);

    const failThrow = await callApi(env, 'POST', '/api/online-status/query', {
      body: { uid: TARGET_UID },
      fetcher: vi.fn<typeof fetch>().mockRejectedValue(new Error('timeout')),
    });
    expect(failThrow.status).toBe(502);
    expect(failThrow.body.charged).toBe(0);
    expect((await peekPoints(env.DB, 'acc-seller')).available).toBe(100);

    const cacheRead = await callApi(env, 'GET', `/api/online-status?uid=${TARGET_UID}`);
    expect(cacheRead.status).toBe(200);
    expect(cacheRead.body).toEqual({ ok: true, cached: false });
  });

  test('实时查询成功扣 5 分写流水，10 分钟内全站共享缓存命中免费，过期后重新扣分', async () => {
    const { env } = await openDb();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(mockJsonResponse(okOnlinePayload()));

    // 1. 用户 A 实时查询：扣 5 分
    const first = await callApi(env, 'POST', '/api/online-status/query', {
      token: USER_A_TOKEN,
      body: { uid: TARGET_UID, requestId: 'req-1' },
      now: NOW,
      fetcher,
    });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      ok: true,
      cached: false,
      charged: ONLINE_STATUS_COST,
      balance: 95,
      status: {
        uid: TARGET_UID,
        online: true,
        statusText: '对战中',
      },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetcher.mock.calls[0];
    expect(calledUrl).toBe('https://wegame.shallow.ink/api/v1/games/rocom/ingame/player/search');
    expect((calledInit?.headers as Record<string, string>)['X-API-Key']).toBe('test-patrol-key');

    // 2. GET /api/online-status 只读缓存（0 积分、不调上游）
    const getCached = await callApi(env, 'GET', `/api/online-status?uid=${TARGET_UID}`, {
      token: USER_B_TOKEN,
      now: NOW + 60_000,
      fetcher,
    });
    expect(getCached.status).toBe(200);
    expect(getCached.body.cached).toBe(true);
    expect(getCached.body.status.statusText).toBe('对战中');
    expect(fetcher).toHaveBeenCalledTimes(1);

    // 3. 用户 B 在 10 分钟内点查在线：命中全站共享缓存，免费且不调上游
    const hitByB = await callApi(env, 'POST', '/api/online-status/query', {
      token: USER_B_TOKEN,
      body: { uid: TARGET_UID },
      now: NOW + 5 * 60_000,
      fetcher,
    });
    expect(hitByB.status).toBe(200);
    expect(hitByB.body).toMatchObject({
      ok: true,
      cached: true,
      charged: 0,
      status: { uid: TARGET_UID, online: true, statusText: '对战中' },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await peekPoints(env.DB, 'acc-buyer')).available).toBe(100);

    // 4. 积分流水合并校验（GET /api/points/ledger）
    const ledgerRes = await handlePoints(
      new Request('https://example.com/api/points/ledger', {
        headers: { Authorization: `Bearer ${USER_A_TOKEN}` },
      }),
      env,
      null,
    );
    const ledgerBody = (await ledgerRes.json()) as { ledger: Array<Record<string, unknown>> };
    const onlineEntry = ledgerBody.ledger.find((item) => item.kind === 'online-status');
    expect(onlineEntry).toMatchObject({
      id: 'online:req-1',
      delta: -5,
      kind: 'online-status',
      refId: TARGET_UID,
      label: `查游戏在线 · UID ${TARGET_UID}`,
    });

    // 5. 超过 10 分钟缓存过期：重新实时查询并扣分
    fetcher.mockResolvedValueOnce(
      mockJsonResponse(okOnlinePayload({ online: false, lastLogoutTime: 1767225600 })),
    );
    const expired = await callApi(env, 'POST', '/api/online-status/query', {
      token: USER_B_TOKEN,
      body: { uid: TARGET_UID },
      now: NOW + ONLINE_STATUS_CACHE_TTL_MS + 1,
      fetcher,
    });
    expect(expired.status).toBe(200);
    expect(expired.body).toMatchObject({
      ok: true,
      cached: false,
      charged: 5,
      balance: 95,
      status: { online: false, statusText: '离线' },
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test('相同 requestId 幂等重放与并发不会重复扣分', async () => {
    const { env } = await openDb();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () =>
      mockJsonResponse(okOnlinePayload()),
    );

    const first = await callApi(env, 'POST', '/api/online-status/query', {
      body: { uid: TARGET_UID, requestId: 'same-req-id' },
      now: NOW,
      fetcher,
    });
    expect(first.body.charged).toBe(5);
    expect((await peekPoints(env.DB, 'acc-seller')).available).toBe(95);

    // 即使缓存过期，同一 requestId 重放也不重复扣分、不调上游
    const replay = await callApi(env, 'POST', '/api/online-status/query', {
      body: { uid: TARGET_UID, requestId: 'same-req-id' },
      now: NOW + ONLINE_STATUS_CACHE_TTL_MS + 5000,
      fetcher,
    });
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({
      ok: true,
      charged: 0,
      deduplicated: true,
      balance: 95,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await peekPoints(env.DB, 'acc-seller')).available).toBe(95);
  });

  test('小时限流 30 次/小时：超限返回 429 且不扣分，但命中缓存仍免费放行', async () => {
    const { db, env } = await openDb();
    // 写入 30 条近 1 小时内的查询记录
    const stmt = db.prepare(
      'INSERT INTO online_status_queries (request_id, account_id, game_uid, cost, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (let i = 0; i < ONLINE_STATUS_HOURLY_LIMIT; i += 1) {
      stmt.run(`rl-${i}`, 'acc-seller', String(100000000 + i), ONLINE_STATUS_COST, NOW - 1000 - i);
    }
    const fetcher = vi.fn<typeof fetch>();

    // 新 UID 未命中缓存 -> 被限流 429
    const blocked = await callApi(env, 'POST', '/api/online-status/query', {
      body: { uid: '999999999' },
      now: NOW,
      fetcher,
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toMatchObject({ ok: false, code: 'rate_limited', charged: 0 });
    expect(fetcher).not.toHaveBeenCalled();

    // 已缓存的 UID 仍可直接免费返回
    db.prepare(
      'INSERT INTO online_status_cache (game_uid, online, status_text, detail_json, checked_at) VALUES (?, ?, ?, ?, ?)',
    ).run(TARGET_UID, 1, '在线', '{}', NOW - 1000);
    const cachedHit = await callApi(env, 'POST', '/api/online-status/query', {
      body: { uid: TARGET_UID },
      now: NOW,
      fetcher,
    });
    expect(cachedHit.status).toBe(200);
    expect(cachedHit.body).toMatchObject({ ok: true, cached: true, charged: 0 });
  });

  test('缺表时优雅降级：读缓存、合流水、查询均不炸主流程', async () => {
    const { db, env } = await openDb();
    db.exec('DROP TABLE online_status_cache; DROP TABLE online_status_queries;');

    const getRes = await callApi(env, 'GET', `/api/online-status?uid=${TARGET_UID}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body).toEqual({ ok: true, cached: false });

    const merged = await mergeOnlineStatusLedger(env.DB, 'acc-seller', [
      { id: 'base-1', createdAt: NOW },
    ]);
    expect(merged).toEqual([{ id: 'base-1', createdAt: NOW }]);

    const queryRes = await callApi(env, 'POST', '/api/online-status/query', {
      body: { uid: TARGET_UID },
      fetcher: vi.fn<typeof fetch>().mockResolvedValue(mockJsonResponse(okOnlinePayload())),
    });
    expect(queryRes.status).toBe(200);
    expect(queryRes.body).toMatchObject({ ok: true, cached: false, charged: 5, balance: 95 });
  });
});

describe('loadCachedOnlineStatuses 与集市列表附带上次在线状态', () => {
  test('批量读取去重、兼容 uid: 前缀、超过 50 个分批，在线 10 分钟/离线 30 分钟内有效、过期直接过滤，缺表优雅降级', async () => {
    const { db, env } = await openDb();
    const stmt = db.prepare(
      'INSERT INTO online_status_cache (game_uid, online, status_text, detail_json, checked_at) VALUES (?, ?, ?, ?, ?)',
    );
    const uids: string[] = [];
    for (let i = 0; i < 65; i += 1) {
      const uid = String(200000000 + i);
      uids.push(i % 2 === 0 ? `uid:${uid}` : uid);
      // i===0 为 3 天前过期记录（应被过滤）；i===3 为 20 分钟前离线（30 分钟内仍有效）
      const checkedAt =
        i === 0 ? NOW - 3 * 24 * 60 * 60 * 1000 : i === 3 ? NOW - 20 * 60 * 1000 : NOW - 60_000;
      stmt.run(uid, i % 3 === 0 ? 0 : 1, i % 3 === 0 ? '离线' : '在线', '{}', checkedAt);
    }

    const map = await loadCachedOnlineStatuses(
      env.DB,
      [
        ...uids,
        ...uids.slice(0, 10),
        'invalid-uid',
        'market:acc-1',
        null,
        undefined,
      ],
      NOW,
    );
    expect(map.size).toBe(64);
    expect(map.has('200000000')).toBe(false);
    expect(map.get('200000003')).toEqual({
      uid: '200000003',
      online: false,
      statusText: '离线',
      lastLogoutTime: null,
      checkedAt: NOW - 20 * 60 * 1000,
      expiresAt: NOW - 20 * 60 * 1000 + 30 * 60 * 1000,
    });
    expect(map.get('200000064')).toMatchObject({
      uid: '200000064',
      online: true,
      statusText: '在线',
      lastLogoutTime: null,
      checkedAt: NOW - 60_000,
    });

    // 缺表时优雅降级返回空 Map
    db.exec('DROP TABLE online_status_cache;');
    const fallback = await loadCachedOnlineStatuses(env.DB, ['200000003'], NOW);
    expect(fallback.size).toBe(0);
  });

  test('loadCachedOnlineStatuses 从 detail_json 解析 lastLogoutTime（兼容秒/毫秒与坏 JSON 容错）', async () => {
    const { db, env } = await openDb();
    const stmt = db.prepare(
      'INSERT INTO online_status_cache (game_uid, online, status_text, detail_json, checked_at) VALUES (?, ?, ?, ?, ?)',
    );
    stmt.run(
      '300000001',
      0,
      '离线',
      JSON.stringify({ uid: '300000001', nick: '甲', battleStateName: '', lastLogoutTime: 1767225600 }),
      NOW - 60_000,
    );
    stmt.run(
      '300000002',
      0,
      '离线',
      JSON.stringify({ last_logout_time: 1767225600000 }),
      NOW - 60_000,
    );
    stmt.run('300000003', 0, '离线', '{bad-json', NOW - 60_000);

    const map = await loadCachedOnlineStatuses(env.DB, ['300000001', '300000002', '300000003'], NOW);
    expect(map.get('300000001')?.lastLogoutTime).toBe(1767225600);
    expect(map.get('300000002')?.lastLogoutTime).toBe(1767225600);
    expect(map.get('300000003')?.lastLogoutTime).toBeNull();
  });

  test('集市 listListings 自动带出卖家上次被查到的在线状态且零额外上游调用', async () => {
    const { db, env } = await openDb();
    const cachedAt = NOW - 2 * 60 * 1000;
    const logoutSec = Math.floor((NOW - 26 * 60 * 1000) / 1000);
    db.prepare(
      'INSERT INTO online_status_cache (game_uid, online, status_text, detail_json, checked_at) VALUES (?, ?, ?, ?, ?)',
    ).run(
      TARGET_UID,
      0,
      '离线',
      JSON.stringify({ uid: TARGET_UID, nick: '', battleStateName: '', lastLogoutTime: logoutSec }),
      cachedAt,
    );

    await createListing(env.DB, {
      accountId: 'acc-seller',
      eggKey: 'egg-cached-1',
      price: 20,
      now: NOW,
      eggSnapshot: {
        eggGameId: 3001,
        nature: '固执',
        body: '大块头',
        voice: '婉转声',
        labelSource: 'system',
        chuanwo: false,
        status: 'available',
        location: 'bag',
        gameAccountKey: `uid:${TARGET_UID}`,
      },
    });
    await createListing(env.DB, {
      accountId: 'acc-buyer',
      eggKey: 'egg-uncached-2',
      price: 15,
      now: NOW + 1,
      eggSnapshot: {
        eggGameId: 3001,
        nature: '大胆',
        body: '小不点',
        voice: '粗嗓门',
        labelSource: 'system',
        chuanwo: false,
        status: 'available',
        location: 'bag',
        gameAccountKey: 'uid:888888888',
      },
    });

    const listings = await listListings(env.DB, NOW + 10);
    const hit = listings.find((item) => item.eggKey === 'egg-cached-1');
    const miss = listings.find((item) => item.eggKey === 'egg-uncached-2');
    expect(hit?.lastOnlineStatus).toEqual({
      uid: TARGET_UID,
      online: false,
      statusText: '离线',
      lastLogoutTime: logoutSec,
      checkedAt: cachedAt,
      expiresAt: cachedAt + 30 * 60 * 1000,
    });
    expect(miss?.lastOnlineStatus).toBeUndefined();
  });

  test('force=true 时跳过未过期的离线缓存强制查上游、扣 5 积分并刷新缓存', async () => {
    const { db, env } = await openDb();
    db.prepare(
      'INSERT INTO online_status_cache (game_uid, online, status_text, detail_json, checked_at) VALUES (?, ?, ?, ?, ?)',
    ).run(TARGET_UID, 0, '离线', '{}', NOW - 5 * 60 * 1000);

    let called = 0;
    const res = await callApi(env, 'POST', '/api/online-status/query', {
      body: { uid: TARGET_UID, requestId: 'req-force-refresh-1', force: true },
      now: NOW,
      fetcher: (async () => {
        called += 1;
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              player_info: { uid: TARGET_UID, nick: '已上线', online: true },
              battle_brief_info: { battle_state_name: '空闲' },
            },
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });
    expect(called).toBe(1);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      cached: false,
      charged: 5,
      balance: 95,
      status: { uid: TARGET_UID, online: true, statusText: '空闲' },
    });
  });
});
