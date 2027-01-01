// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { sha256Hex, type Env } from '../util';
import { asD1, type SqliteDatabase } from '../market/testing/sqliteD1';
import { handleManualPairs } from './http';
import { openManualPairsDb } from './testing/sqliteD1';

/**
 * 手动父母 HTTP 层（2026-12-18）：登录态、路由、状态码、响应形状。
 * 业务规则在 store.test.ts 覆盖，这里只证明「接口真的这么回」。
 */

const NOW = Date.UTC(2026, 11, 18, 4, 0, 0);
const TOKEN_A = 'token-acc-a-0123456789';
const TOKEN_B = 'token-acc-b-0123456789';

async function openHttpDb(): Promise<{ db: SqliteDatabase; env: Env }> {
  const db = openManualPairsDb();
  const token = db.prepare(
    'INSERT INTO tokens (token_hash, account_id, created_at, last_used_at) VALUES (?, ?, ?, ?)',
  );
  token.run(await sha256Hex(TOKEN_A), 'acc-a', NOW, NOW);
  token.run(await sha256Hex(TOKEN_B), 'acc-b', NOW, NOW);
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
const post = (path: string, token: string | null, body?: unknown) =>
  request(path, token, 'POST', body);
const read = async (response: Response): Promise<Record<string, any>> =>
  (await response.json()) as Record<string, any>;

const parent = (id: string) => ({
  id,
  name: id === 'm1' ? '布是石' : '空空颅',
  gameId: id === 'm1' ? 3001 : 3002,
  nature: '平和',
  body: '大块头',
  voice: '+100',
});

const egg = (eggKey: string, overrides: Record<string, unknown> = {}) => ({
  eggKey,
  accountId: 'acc-a',
  uid: 'uid:100001',
  eggGameId: 3001,
  status: 'available',
  ...overrides,
});

const bindBody = (overrides: Record<string, unknown> = {}) => ({
  uid: 'uid:100001',
  mother: parent('m1'),
  father: parent('f1'),
  eggs: [egg('egg-http-1')],
  ...overrides,
});

describe('登录态', () => {
  test('未登录查询 / 绑定都是 401 UNAUTHENTICATED', async () => {
    const { db, env } = await openHttpDb();
    for (const response of [
      await handleManualPairs(get('/api/manual-pairs', null), env, null),
      await handleManualPairs(post('/api/manual-pairs/bind', null, bindBody()), env, null),
    ]) {
      expect(response.status).toBe(401);
      expect(await read(response)).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    }
    db.close();
  });
});

describe('批量绑定与查询', () => {
  test('POST 绑定后 GET 能取回；推算不符放 mismatches，不影响写库', async () => {
    const { db, env } = await openHttpDb();
    const bound = await handleManualPairs(
      post('/api/manual-pairs/bind', TOKEN_A, bindBody({
        eggs: [egg('egg-good'), egg('egg-bad', { eggGameId: 9999 })],
      })),
      env,
      null,
    );
    expect(bound.status).toBe(200);
    const body = await read(bound);
    expect(body).toMatchObject({ ok: true, bound: 2, inserted: 2 });
    expect(body.mismatches).toEqual([{ eggKey: 'egg-bad', reasons: ['species'] }]);
    expect(body.pairs).toHaveLength(2);

    const listed = await handleManualPairs(get('/api/manual-pairs', TOKEN_A), env, null);
    expect(listed.status).toBe(200);
    expect((await read(listed)).pairs).toHaveLength(2);

    // 另一个账号看不到账号甲的数据
    const other = await handleManualPairs(get('/api/manual-pairs', TOKEN_B), env, null);
    expect((await read(other)).pairs).toEqual([]);
    db.close();
  });

  test('GET ?uid= 只返回本角色；别号角色不混入', async () => {
    const { db, env } = await openHttpDb();
    await handleManualPairs(
      post('/api/manual-pairs', TOKEN_A, bindBody({
        eggs: [egg('role-1')],
      })),
      env,
      null,
    );
    await handleManualPairs(
      post('/api/manual-pairs', TOKEN_A, bindBody({
        uid: 'uid:200002',
        eggs: [egg('role-2', { uid: 'uid:200002' })],
      })),
      env,
      null,
    );
    const scoped = await handleManualPairs(
      get('/api/manual-pairs?uid=uid%3A200002', TOKEN_A),
      env,
      null,
    );
    expect((await read(scoped)).pairs.map((pair: Record<string, unknown>) => pair.eggKey)).toEqual([
      'role-2',
    ]);
    db.close();
  });

  test('preview=true 只返回提醒不写库', async () => {
    const { db, env } = await openHttpDb();
    const preview = await handleManualPairs(
      post('/api/manual-pairs', TOKEN_A, bindBody({
        preview: true,
        eggs: [egg('preview-bad', { eggGameId: 9999 })],
      })),
      env,
      null,
    );
    expect(preview.status).toBe(200);
    const body = await read(preview);
    expect(body.inserted).toBe(0);
    expect(body.mismatches).toEqual([{ eggKey: 'preview-bad', reasons: ['species'] }]);
    expect((await read(await handleManualPairs(get('/api/manual-pairs', TOKEN_A), env, null))).pairs).toEqual([]);
    db.close();
  });

  test('重复绑定幂等：第二次 inserted=0，pair 仍只有一条', async () => {
    const { db, env } = await openHttpDb();
    await handleManualPairs(post('/api/manual-pairs', TOKEN_A, bindBody()), env, null);
    const again = await handleManualPairs(post('/api/manual-pairs', TOKEN_A, bindBody()), env, null);
    const body = await read(again);
    expect(body).toMatchObject({ ok: true, bound: 1, inserted: 0 });
    expect(body.skipped.duplicate).toEqual(['egg-http-1']);
    expect((await read(await handleManualPairs(get('/api/manual-pairs', TOKEN_A), env, null))).pairs).toHaveLength(1);
    db.close();
  });
});

describe('路由与入参', () => {
  test('未知子路径 404；eggs 为空 400 INVALID_INPUT', async () => {
    const { db, env } = await openHttpDb();
    const missing = await handleManualPairs(get('/api/manual-pairs/nope', TOKEN_A), env, null);
    expect(missing.status).toBe(404);
    expect(await read(missing)).toMatchObject({ code: 'NOT_FOUND' });

    const invalid = await handleManualPairs(
      post('/api/manual-pairs/bind', TOKEN_A, bindBody({ eggs: [] })),
      env,
      null,
    );
    expect(invalid.status).toBe(400);
    expect(await read(invalid)).toMatchObject({ code: 'INVALID_INPUT' });
    db.close();
  });
});
