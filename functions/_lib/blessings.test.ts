// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, test } from 'vitest';
import { asD1, openSqliteDatabase, type SqliteDatabase } from './testing/sqliteD1';
import { BLESSING_EXCLUDED_SPECIES, handleBlessings } from './blessings';
import { sha256Hex, type Env } from './util';

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(path.resolve(here, '../migrations/2026-12-28-blessings.sql'), 'utf8');
const FULL_SCHEMA_SQL = readFileSync(path.resolve(here, '../schema.sql'), 'utf8');

const TOKEN_A = 'token-a';
const TOKEN_B = 'token-b';

interface TestDb {
  db: SqliteDatabase;
  env: Env;
}

async function openDb(): Promise<TestDb> {
  const db = openSqliteDatabase();
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY,
      username TEXT
    );
    CREATE TABLE tokens (
      token_hash TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_used_at INTEGER
    );
  `);
  db.exec(MIGRATION_SQL);
  db.prepare('INSERT INTO accounts (id, username) VALUES (?, ?)').run('acc-a', '阿甲');
  db.prepare('INSERT INTO accounts (id, username) VALUES (?, ?)').run('acc-b', null);
  const token = db.prepare(
    'INSERT INTO tokens (token_hash, account_id, created_at, last_used_at) VALUES (?, ?, ?, ?)',
  );
  token.run(await sha256Hex(TOKEN_A), 'acc-a', 1, null);
  token.run(await sha256Hex(TOKEN_B), 'acc-b', 1, null);
  return { db, env: { DB: asD1(db) } as Env };
}

const pet = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  petKey: 'uid:7033299:capture_7033299_1',
  gameAccount: '哈基米',
  speciesId: 3457,
  speciesName: '月牙雪熊',
  isShiny: true,
  nature: '固执',
  natureByItem: false,
  speciality: '同乘',
  specialityId: 402,
  bonuses: [{ name: '物攻', value: 10 }, { name: '生命', value: 8 }, { name: '速度', value: 9 }],
  note: '',
  ...over,
});

const call = async (
  env: Env,
  method: string,
  pathname: string,
  options: { token?: string; body?: unknown } = {},
): Promise<{ status: number; data: Record<string, unknown> }> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const request = new Request(`https://example.test${pathname}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const response = await handleBlessings(request, env, null);
  const data = (await response.json()) as Record<string, unknown>;
  return { status: response.status, data };
};

const countRows = (db: SqliteDatabase): number =>
  Number(db.prepare('SELECT COUNT(*) AS n FROM blessings').get()?.n ?? 0);

const blockOf = (sql: string): string => {
  const startMarker = '-- >>> blessings (2026-12-28)';
  const endMarker = '-- <<< blessings (2026-12-28)';
  const normalized = sql.replace(/\r\n/g, '\n');
  const start = normalized.indexOf(startMarker);
  const end = normalized.indexOf(endMarker);
  if (start < 0 || end < 0 || end < start) throw new Error('blessings 区块缺失');
  return normalized.slice(start, end + endMarker.length);
};

describe('blessings migration / schema', () => {
  test('migration 可重复执行并建出表与索引', () => {
    const db = openSqliteDatabase();
    db.exec('CREATE TABLE accounts (id TEXT PRIMARY KEY, username TEXT);');
    expect(() => db.exec(MIGRATION_SQL)).not.toThrow();
    expect(() => db.exec(MIGRATION_SQL)).not.toThrow();
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'index') ORDER BY name")
      .all()
      .map((row) => String(row.name));
    expect(names).toEqual(expect.arrayContaining([
      'blessings',
      'uniq_blessings_owner_pet',
      'idx_blessings_created',
      'idx_blessings_species',
    ]));
    db.close();
  });

  test('schema.sql 的 blessings 区块与 migration 逐字一致', () => {
    expect(blockOf(FULL_SCHEMA_SQL)).toBe(blockOf(MIGRATION_SQL));
  });
});

describe('GET /api/blessings：赐福列表浏览', () => {
  let ctx: TestDb;
  beforeEach(async () => { ctx = await openDb(); });

  test('空池返回空数组（未登录也能浏览）', async () => {
    const res = await call(ctx.env, 'GET', '/api/blessings');
    expect(res.status).toBe(200);
    expect(res.data).toEqual({
      ok: true,
      items: [],
      mineItems: [],
      hasMore: false,
      nextOffset: null,
    });
  });

  test('RV-186：公共池支持 SQL 过滤与 LIMIT/OFFSET 分页，mineItems 单独查全量不受分页截断', async () => {
    // A 先发 2 只，随后 B 发 3 只（创建时间更新，会把 A 挤到公共池分页后面）
    await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_A,
      body: {
        items: [
          pet({ petKey: 'a-old-1', speciesId: 3457, speciesName: '月牙雪熊', nature: '固执', speciality: '同乘' }),
          pet({ petKey: 'a-old-2', speciesId: 3083, speciesName: '可爱猿', isShiny: false, nature: '勇敢', speciality: '疾行' }),
        ],
      },
    });
    // 让 B 的时间戳明显更晚，确保排序在最前
    ctx.db.prepare('UPDATE blessings SET created_at = 100 WHERE owner_id = ?').run('acc-a');
    await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_B,
      body: {
        items: [
          pet({ petKey: 'b-new-1', speciesId: 3122, speciesName: '帽兜娃娃', nature: '大胆', speciality: '奇袭' }),
          pet({ petKey: 'b-new-2', speciesId: 3122, speciesName: '帽兜娃娃', nature: '大胆', speciality: '奇袭' }),
          pet({ petKey: 'b-new-3', speciesId: 3122, speciesName: '帽兜娃娃', nature: '大胆', speciality: '奇袭' }),
        ],
      },
    });

    // limit=2 分页：公共池第一页只有 B 的 2 条，但 A 的 mineItems 仍有自己的全部 2 条
    const page1 = await call(ctx.env, 'GET', '/api/blessings?limit=2&offset=0', { token: TOKEN_A });
    expect(page1.status).toBe(200);
    expect(page1.data.hasMore).toBe(true);
    expect(page1.data.nextOffset).toBe(2);
    expect((page1.data.items as Array<Record<string, unknown>>)).toHaveLength(2);
    expect((page1.data.items as Array<Record<string, unknown>>).every((item) => item.ownerId === 'acc-b')).toBe(true);
    const mineA = page1.data.mineItems as Array<Record<string, unknown>>;
    expect(mineA).toHaveLength(2);
    expect(mineA.every((item) => item.mine === true && item.ownerId === 'acc-a')).toBe(true);

    // SQL 过滤参数：nature + isShiny + speciesId
    const filtered = await call(ctx.env, 'GET', '/api/blessings?nature=勇敢&isShiny=0&speciesId=3083', { token: TOKEN_B });
    expect(filtered.status).toBe(200);
    expect(filtered.data.hasMore).toBe(false);
    const fItems = filtered.data.items as Array<Record<string, unknown>>;
    expect(fItems).toHaveLength(1);
    expect(fItems[0].petKey).toBe('a-old-2');
  });

  test('发布后所有账号互相可见，自己的带 mine=true，发布者昵称来自登录账号', async () => {
    const pub = await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_A,
      body: { items: [pet(), pet({ petKey: 'uid:7033299:capture_7033299_2', nature: '勇敢', isShiny: false, speciesId: 3457 })] },
    });
    expect(pub.status).toBe(200);
    expect((pub.data.items as unknown[]).length).toBe(2);

    // 另一个登录账号看到同一条，mine=false
    const seenByB = await call(ctx.env, 'GET', '/api/blessings', { token: TOKEN_B });
    const itemsB = seenByB.data.items as Array<Record<string, unknown>>;
    expect(itemsB).toHaveLength(2);
    expect(itemsB.every((item) => item.mine === false)).toBe(true);
    expect(itemsB.some((item) => item.ownerName === '阿甲' && item.nature === '固执' && item.speciality === '同乘')).toBe(true);

    // 发布者自己看到 mine=true；未登录看到 mine=false；没写 username 时回落「小布玩家」
    const seenByA = await call(ctx.env, 'GET', '/api/blessings', { token: TOKEN_A });
    expect((seenByA.data.items as Array<Record<string, unknown>>).every((item) => item.mine === true)).toBe(true);
    const anon = await call(ctx.env, 'GET', '/api/blessings');
    expect((anon.data.items as Array<Record<string, unknown>>).every((item) => item.mine === false)).toBe(true);
    const byB = await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_B,
      body: { items: [pet({ petKey: 'b-1', speciesId: 3083, speciesName: '可爱猿' })] },
    });
    expect(byB.status).toBe(200);
    const all = await call(ctx.env, 'GET', '/api/blessings');
    expect((all.data.items as Array<Record<string, unknown>>).some((item) => item.ownerName === '小布玩家')).toBe(true);
  });
});

describe('POST /api/blessings：发布', () => {
  let ctx: TestDb;
  beforeEach(async () => { ctx = await openDb(); });

  test('未登录 401；空数组 / 超过 100 只 / 非法性格 400', async () => {
    expect((await call(ctx.env, 'POST', '/api/blessings', { body: { items: [pet()] } })).status).toBe(401);
    expect((await call(ctx.env, 'POST', '/api/blessings', { token: TOKEN_A, body: { items: [] } })).status).toBe(400);
    const many = Array.from({ length: 101 }, (_, i) => pet({ petKey: `k-${i}` }));
    expect((await call(ctx.env, 'POST', '/api/blessings', { token: TOKEN_A, body: { items: many } })).status).toBe(400);
    const badNature = await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_A,
      body: { items: [pet({ nature: '暴躁' })] },
    });
    expect(badNature.status).toBe(400);
    expect(badNature.data.code).toBe('INVALID_INPUT');
    expect(countRows(ctx.db)).toBe(0);
  });

  test('门槛口径：异色无特长与普通带特长允许发布，普通无特长拒绝；超长或含非法符号的特长拒绝', async () => {
    // 异色无特长（空串 / 空白 / 「无」）→ 允许，统一归一化为空与 null
    for (const [idx, speciality] of ['', '   ', '无'].entries()) {
      const res = await call(ctx.env, 'POST', '/api/blessings', {
        token: TOKEN_A,
        body: { items: [pet({ petKey: `shiny-no-spec-${idx}`, isShiny: true, speciality, specialityId: 402 })] },
      });
      expect(res.status).toBe(200);
      const created = (res.data.items as Array<Record<string, unknown>>)[0];
      expect(created.isShiny).toBe(true);
      expect(created.speciality).toBe('');
      expect(created.specialityId).toBeNull();
    }

    // 普通带特长 → 允许
    const normalWithSpec = await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_A,
      body: { items: [pet({ petKey: 'normal-with-spec', isShiny: false, speciality: '疾行', specialityId: 401 })] },
    });
    expect(normalWithSpec.status).toBe(200);
    expect((normalWithSpec.data.items as Array<Record<string, unknown>>)[0]).toMatchObject({
      isShiny: false,
      speciality: '疾行',
      specialityId: 401,
    });
    expect(countRows(ctx.db)).toBe(4);

    // 普通无特长（空串 / 空白 / 「无」）→ 400 INVALID_INPUT
    for (const [idx, speciality] of ['', '   ', '无'].entries()) {
      const res = await call(ctx.env, 'POST', '/api/blessings', {
        token: TOKEN_A,
        body: { items: [pet({ petKey: `normal-no-spec-${idx}`, isShiny: false, speciality, specialityId: 402 })] },
      });
      expect(res.status).toBe(400);
      expect(res.data.code).toBe('INVALID_INPUT');
      expect(res.data.error).toBe('普通精灵需带有合法特长才能发布（异色精灵无特长也可发布）');
    }

    // 超长或含非法符号的特长（异色与普通均拒绝）
    for (const badSpeciality of ['特'.repeat(13), '<同乘>']) {
      for (const isShiny of [true, false]) {
        const res = await call(ctx.env, 'POST', '/api/blessings', {
          token: TOKEN_A,
          body: { items: [pet({ petKey: `bad-spec-${String(isShiny)}`, isShiny, speciality: badSpeciality })] },
        });
        expect(res.status).toBe(400);
        expect(res.data.code).toBe('INVALID_INPUT');
      }
    }
    expect(countRows(ctx.db)).toBe(4);
  });

  test('RV-188：speciesName 等关键字段做规范化与长度/字符合法性校验，三维去重', async () => {
    for (const badName of ['', '   ', '\u0000\u0007', '<script>', '熊'.repeat(31)]) {
      const res = await call(ctx.env, 'POST', '/api/blessings', {
        token: TOKEN_A,
        body: { items: [pet({ speciesName: badName })] },
      });
      expect(res.status).toBe(400);
      expect(res.data.code).toBe('INVALID_INPUT');
    }
    const clean = await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_A,
      body: {
        items: [pet({
          speciesName: '  月牙\t雪熊\n ',
          bonuses: [
            { name: '物攻', value: 10 },
            { name: '物攻', value: 9 },
            { name: '速度', value: 8 },
          ],
        })],
      },
    });
    expect(clean.status).toBe(200);
    const created = (clean.data.items as Array<Record<string, unknown>>)[0];
    expect(created.speciesName).toBe('月牙雪熊');
    expect(created.bonuses).toEqual([
      { name: '物攻', value: 10 },
      { name: '速度', value: 8 },
    ]);
  });

  test('传说 / 通行证 / 典藏等不能生蛋的特殊精灵整条链拒绝写入', async () => {
    expect(BLESSING_EXCLUDED_SPECIES.size).toBe(60);
    for (const species of [
      { speciesId: 3397, speciesName: '圣羽翼王' }, // 传说：里奥 → 灵羽勇士 → 圣羽翼王
      { speciesId: 3180, speciesName: '小帕尔' }, // 传说：小帕尔 → 帕尔萨斯 → 龙息帕尔
      { speciesId: 3246, speciesName: '绒仙子' }, // 通行证：绒绒 → 小绒茧 → 绒仙子
      { speciesId: 3719, speciesName: '离心舞者' }, // 通行证：足尖元件 → 离心舞者
      { speciesId: 3004, speciesName: '迪莫' }, // 典藏：迪莫 → 圣光迪莫
      { speciesId: 5028, speciesName: '圣水迪莫' }, // 典藏：迪莫系
      { speciesId: 3620, speciesName: '学院呱呱' }, // 特殊：学院呱呱
      { speciesId: 3168, speciesName: '阿布' }, // 典藏：阿布 → 超能阿布
      { speciesId: 5068, speciesName: '超能阿布' }, // 典藏：阿布系
    ]) {
      const res = await call(ctx.env, 'POST', '/api/blessings', {
        token: TOKEN_A,
        body: { items: [pet({ petKey: `ex-${species.speciesId}`, ...species })] },
      });
      expect(res.status).toBe(400);
      expect(res.data.code).toBe('SPECIES_NOT_BLESSABLE');
    }
    expect(countRows(ctx.db)).toBe(0);
  });

  test('额外字段清洗：三维只留合法的最多三项、备注裁到 80 字、natureByItem 透传', async () => {
    const res = await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_A,
      body: {
        items: [pet({
          bonuses: [
            { name: '物攻', value: 8.6 },
            { name: '乱写', value: 5 },
            { name: '生命', value: -3 },
            { name: '速度', value: 2000 },
            { name: '魔攻', value: 7 },
          ],
          note: '备'.repeat(120),
          natureByItem: true,
        })],
      },
    });
    expect(res.status).toBe(200);
    const item = (res.data.items as Array<Record<string, unknown>>)[0];
    expect(item.bonuses).toEqual([
      { name: '物攻', value: 9 },
      { name: '生命', value: 0 },
      { name: '速度', value: 999 },
    ]);
    expect(String(item.note)).toHaveLength(80);
    expect(item.natureByItem).toBe(true);
  });

  test('同一账号同一只精灵重复发布 = 更新原条目，不产生两条', async () => {
    await call(ctx.env, 'POST', '/api/blessings', { token: TOKEN_A, body: { items: [pet({ nature: '勇敢' })] } });
    expect(countRows(ctx.db)).toBe(1);
    const again = await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_A,
      body: { items: [pet({ nature: '固执', natureByItem: true })] },
    });
    expect(again.status).toBe(200);
    expect(countRows(ctx.db)).toBe(1);
    const list = await call(ctx.env, 'GET', '/api/blessings');
    const items = list.data.items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0].nature).toBe('固执');
    expect(items[0].natureByItem).toBe(true);
  });
});

describe('PATCH / DELETE /api/blessings/:id：改性格与下架', () => {
  let ctx: TestDb;
  let idA: string;
  beforeEach(async () => {
    ctx = await openDb();
    const res = await call(ctx.env, 'POST', '/api/blessings', { token: TOKEN_A, body: { items: [pet()] } });
    idA = String((res.data.items as Array<Record<string, unknown>>)[0].id);
  });

  test('改性格：仅发布者可改，改完 natureByItem 自动置为 true', async () => {
    expect((await call(ctx.env, 'PATCH', `/api/blessings/${idA}`, { body: { nature: '大胆' } })).status).toBe(401);
    expect((await call(ctx.env, 'PATCH', `/api/blessings/${idA}`, { token: TOKEN_B, body: { nature: '大胆' } })).status).toBe(403);
    const bad = await call(ctx.env, 'PATCH', `/api/blessings/${idA}`, { token: TOKEN_A, body: { nature: '不存在' } });
    expect(bad.status).toBe(400);
    const ok = await call(ctx.env, 'PATCH', `/api/blessings/${idA}`, { token: TOKEN_A, body: { nature: '大胆' } });
    expect(ok.status).toBe(200);
    const item = ok.data.item as Record<string, unknown>;
    expect(item.nature).toBe('大胆');
    expect(item.natureByItem).toBe(true);
    expect(item.mine).toBe(true);
    // 列表里也同步生效，其他账号能看到
    const list = await call(ctx.env, 'GET', '/api/blessings', { token: TOKEN_B });
    const row = (list.data.items as Array<Record<string, unknown>>)[0];
    expect(row.nature).toBe('大胆');
    expect(row.natureByItem).toBe(true);
  });

  test('下架：仅发布者可删，删后列表不可见；不存在 404', async () => {
    expect((await call(ctx.env, 'DELETE', `/api/blessings/${idA}`)).status).toBe(401);
    expect((await call(ctx.env, 'DELETE', `/api/blessings/${idA}`, { token: TOKEN_B })).status).toBe(403);
    const ok = await call(ctx.env, 'DELETE', `/api/blessings/${idA}`, { token: TOKEN_A });
    expect(ok.status).toBe(200);
    expect(countRows(ctx.db)).toBe(0);
    const missing = await call(ctx.env, 'DELETE', `/api/blessings/${idA}`, { token: TOKEN_A });
    expect(missing.status).toBe(404);
    expect(missing.data.code).toBe('NOT_FOUND');
    const list = await call(ctx.env, 'GET', '/api/blessings');
    expect(list.data.items).toEqual([]);
  });

  test('注销账号级联删除其发布的赐福精灵', async () => {
    ctx.db.prepare('DELETE FROM accounts WHERE id = ?').run('acc-a');
    expect(countRows(ctx.db)).toBe(0);
  });
});

describe('POST /api/blessings/revoke：批量撤回', () => {
  let ctx: TestDb;
  let idsByKey: Record<string, string> = {};
  let idB = '';
  beforeEach(async () => {
    ctx = await openDb();
    const pubA = await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_A,
      body: {
        items: [
          pet({ petKey: 'a-1' }),
          pet({ petKey: 'a-2', speciesId: 3083, speciesName: '可爱猿' }),
          pet({ petKey: 'a-3', speciesId: 3122, speciesName: '帽兜娃娃' }),
        ],
      },
    });
    idsByKey = Object.fromEntries(
      (pubA.data.items as Array<Record<string, unknown>>).map((item) => [String(item.petKey), String(item.id)]),
    );
    const pubB = await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_B,
      body: { items: [pet({ petKey: 'b-1' })] },
    });
    idB = String((pubB.data.items as Array<Record<string, unknown>>)[0].id);
  });

  test('只能撤回自己的：别人的 id 忽略；返回实际删除数量；剩余条目保留', async () => {
    const res = await call(ctx.env, 'POST', '/api/blessings/revoke', {
      token: TOKEN_A,
      body: { ids: [idsByKey['a-1'], idsByKey['a-2'], idB] },
    });
    expect(res.status).toBe(200);
    expect(res.data.removed).toBe(2);
    expect(countRows(ctx.db)).toBe(2);
    const left = await call(ctx.env, 'GET', '/api/blessings');
    const keys = (left.data.items as Array<Record<string, unknown>>).map((item) => item.petKey).sort();
    expect(keys).toEqual(['a-3', 'b-1']);
  });

  test('重复 id 去重；已删或不存在的 id 不计入 removed', async () => {
    const res = await call(ctx.env, 'POST', '/api/blessings/revoke', {
      token: TOKEN_A,
      body: { ids: [idsByKey['a-3'], idsByKey['a-3'], 'no-such-id'] },
    });
    expect(res.status).toBe(200);
    expect(res.data.removed).toBe(1);
    expect(countRows(ctx.db)).toBe(3);
  });

  test('未登录 401；空 / 非数组 / 超过 500 个 400；GET 方法 400', async () => {
    expect((await call(ctx.env, 'POST', '/api/blessings/revoke', { body: { ids: [idsByKey['a-1']] } })).status).toBe(401);
    expect((await call(ctx.env, 'POST', '/api/blessings/revoke', { token: TOKEN_A, body: { ids: [] } })).status).toBe(400);
    expect((await call(ctx.env, 'POST', '/api/blessings/revoke', { token: TOKEN_A, body: { ids: 'x' } })).status).toBe(400);
    const tooMany = Array.from({ length: 501 }, (_, i) => `id-${i}`);
    const over = await call(ctx.env, 'POST', '/api/blessings/revoke', { token: TOKEN_A, body: { ids: tooMany } });
    expect(over.status).toBe(400);
    expect(over.data.code).toBe('INVALID_INPUT');
    expect((await call(ctx.env, 'GET', '/api/blessings/revoke', { token: TOKEN_A })).status).toBe(400);
    expect(countRows(ctx.db)).toBe(4);
  });
});

describe('GET /api/blessings 附带上次被查到的在线状态', () => {
  test('命中 online_status_cache 时附带 lastOnlineStatus，缺表时优雅降级', async () => {
    const ctx = await openDb();
    ctx.db.exec(`
      CREATE TABLE account_resources (
        owner_account_id TEXT NOT NULL,
        game_account_key TEXT NOT NULL,
        account_name TEXT NOT NULL
      );
      CREATE TABLE online_status_cache (
        game_uid TEXT PRIMARY KEY,
        online INTEGER NOT NULL,
        status_text TEXT NOT NULL DEFAULT '',
        detail_json TEXT NOT NULL DEFAULT '{}',
        checked_at INTEGER NOT NULL
      );
    `);
    ctx.db
      .prepare('INSERT INTO account_resources (owner_account_id, game_account_key, account_name) VALUES (?, ?, ?)')
      .run('acc-a', 'uid:7033299', '哈基米');
    const checkedAt = Date.now() - 60_000;
    ctx.db
      .prepare('INSERT INTO online_status_cache (game_uid, online, status_text, detail_json, checked_at) VALUES (?, ?, ?, ?, ?)')
      .run('7033299', 1, '在线', '{}', checkedAt);

    await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_A,
      body: { items: [pet({ petKey: 'uid:7033299:1', gameAccount: '哈基米' })] },
    });
    await call(ctx.env, 'POST', '/api/blessings', {
      token: TOKEN_B,
      body: { items: [pet({ petKey: 'other:1', gameAccount: '无缓存号' })] },
    });

    const listRes = await call(ctx.env, 'GET', '/api/blessings', { token: TOKEN_A });
    expect(listRes.status).toBe(200);
    const items = listRes.data.items as Array<Record<string, unknown>>;
    const hit = items.find((item) => item.petKey === 'uid:7033299:1');
    const miss = items.find((item) => item.petKey === 'other:1');
    expect(hit?.gameUid).toBe('7033299');
    expect(hit?.lastOnlineStatus).toEqual({
      uid: '7033299',
      online: true,
      statusText: '在线',
      lastLogoutTime: null,
      checkedAt,
      expiresAt: checkedAt + 10 * 60 * 1000,
    });
    expect(miss?.lastOnlineStatus).toBeUndefined();

    // 缺表时优雅降级
    ctx.db.exec('DROP TABLE online_status_cache;');
    const fallback = await call(ctx.env, 'GET', '/api/blessings');
    expect(fallback.status).toBe(200);
    expect((fallback.data.items as unknown[]).length).toBe(2);
  });
});
