// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { handleEggBotBridge } from './eggBotBridge';
import { handleHomePairs } from './homePairs';
import { EGG_STATE_MAX_BYTES } from './eggStateCapacity';
import { sha256Hex, type Env } from './util';
import { emptyEggWorkflow, type WorkflowEgg } from '../../src/shared/eggWorkflow';

/** Vite/vitest 不认 `node:sqlite` 这个新内建模块，用 Node 22+ 的 getBuiltinModule 直接取。 */
interface SqliteStatement {
  run(...args: unknown[]): { changes: number | bigint };
  get(...args: unknown[]): unknown;
  all(...args: unknown[]): unknown[];
}
interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}
const sqlite = (process as unknown as {
  getBuiltinModule(id: string): { DatabaseSync?: new (path: string) => SqliteDatabase };
}).getBuiltinModule('node:sqlite');
if (!sqlite?.DatabaseSync) throw new Error('node:sqlite unavailable');
const DatabaseSync = sqlite.DatabaseSync;

/**
 * 2026-12-18 线上 hotfix：tick 巡查路径撞 1.9MB 容量上限必须返回 200 + stock-full，
 * 不再让 recordProducedPatrolEggs 的容量异常吞掉整轮或冒成 500。
 * 用内存 SQLite 跑真实 schema（与 tools/test/egg-patrol-api.test.mjs 同款表结构）。
 */
const TOKEN = 'test-token-0123456789abcdef';
const TIME = Date.parse('2026-11-16T08:00:00+08:00');

function stateJsonWith(fillerLength: number, eggs: readonly WorkflowEgg[] = []): string {
  const line = {
    eggGameId: 3062, nature: '固执', body: '', voice: '', gameAccountKey: 'uid:293143',
    motherId: 'capture_293143_64299', fatherId: 'capture_293143_64037',
  };
  const trade = {
    id: 'trade', groupId: 'g', demandId: 'd', supplierAccountId: 'b', demanderAccountId: 'a',
    type: 'custom', status: 'accepted', placed: true, createdAt: 1, line,
    give: { id: 'line', accountId: 'b', eggGameId: 3062, nature: '固执', body: '', voice: '', status: 'reserved' },
    receive: null,
  };
  return JSON.stringify({
    ...emptyEggWorkflow(), trades: [trade], ...(eggs.length ? { eggs } : {}), filler: 'x'.repeat(fillerLength),
  });
}

const tickBagEgg: WorkflowEgg = {
  id: 'bag-tick-1',
  accountId: 'b',
  gameAccountKey: 'uid:293143',
  eggGameId: 3062,
  nature: '',
  body: 'unknown',
  voice: 'unknown',
  provenance: 'self-bred',
  confidence: 'unknown',
  status: 'available',
  listed: false,
  location: 'bag',
  labelSource: 'unknown',
};

const scene = (ids: string[]) => ({
  code: 0,
  data: {
    home_scene_info: {
      snapshot_status: 'valid',
      egg_count: ids.length,
      eggs: ids.map((id) => ({
        actor_id: id,
        nest_furniture_guid: '5170452278714212143',
        mother_candidate: {
          pet_gid: 64299, furniture_guid_exact: '5170452278714212143',
          pet_cfg_id: 3062, nature: 2, voice: 100,
        },
        father_candidates: [{
          pet_gid: 64037, furniture_guid_exact: '453835583565763747',
          pet_cfg_id: 3744, nature: 2, voice: 100,
        }],
        biological_parentage_confirmed: false,
      })),
      home_pets: [
        { pet_gid: 64299, pet_cfg_id: 3062, weight: 55348, height: 120 },
        { pet_gid: 64037, pet_cfg_id: 3744, weight: 30257, height: 85 },
      ],
      breeding_pairs: [],
    },
  },
});

function database(initialStateJson: string) {
  const sql: SqliteDatabase = new DatabaseSync(':memory:');
  sql.exec(readFileSync('functions/schema.sql', 'utf8'));
  for (const id of ['a', 'b']) {
    sql.prepare('INSERT INTO accounts(id,recovery_hash,created_at,last_seen_at) VALUES(?,?,1,1)').run(id, id);
  }
  sql.prepare('INSERT INTO mother_groups(id,owner_account_id,name,invite_hash,created_at) VALUES(?,?,?,?,1)')
    .run('g', 'a', '小组', 'g');
  for (const id of ['a', 'b']) {
    sql.prepare('INSERT INTO mother_group_members(group_id,account_id,display_name,joined_at) VALUES(?,?,?,1)')
      .run('g', id, id);
  }
  sql.prepare(`INSERT INTO egg_bot_bindings(group_id,qq_group_id,bot_id,binding_version,enabled,updated_at)
    VALUES(?,?,?,?,1,1)`).run('g', '123456', '654321', 'v1');
  sql.prepare('INSERT INTO egg_matching_groups(group_id,state_json,version,updated_at) VALUES(?,?,0,1)')
    .run('g', initialStateJson);
  const prepare = (query: string) => {
    let params: unknown[] = [];
    const statement: Record<string, unknown> = {
      bind(...values: unknown[]) { params = values; return statement; },
      async first() { return sql.prepare(query).get(...params) ?? null; },
      async all() { return { results: sql.prepare(query).all(...params) }; },
      async run() {
        const result = sql.prepare(query).run(...params);
        return { success: true, meta: { changes: Number(result.changes) } };
      },
    };
    return statement;
  };
  const DB = {
    prepare,
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      sql.exec('BEGIN');
      try {
        const out = [];
        for (const statement of statements) out.push(await statement.run());
        sql.exec('COMMIT');
        return out;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = {
    DB,
    EGG_BOT_BRIDGE_TOKEN: TOKEN,
    ROCOM_PATROL_API_KEY: 'fixture-key',
  } as unknown as Env;
  return { sql, env };
}

function tickRequest(): Request {
  return new Request('https://example.com/api/egg-bot/tick', {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: '{}',
  });
}

const byteLengthOf = (text: string): number => new TextEncoder().encode(text).byteLength;

/** 旧用例按真实调用路径区分 scene-info 与新增的 home/info：后者返回空 home_pets，不改变原断言。 */
const sceneFetcher = (scenePayload: () => unknown): typeof fetch => async (input) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('/home/info')) {
    return Response.json({ code: 0, data: { home_info: { friend_cell_home_brief_info: { home_pets: [] } } } });
  }
  return Response.json(scenePayload());
};

describe('egg-bot tick state capacity (2026-12-18)', () => {
  test('1.5MB~1.9MB 之间的 state_json 可以正常合并巡查产出的蛋', async () => {
    const initialJson = stateJsonWith(1_520_000);
    expect(byteLengthOf(initialJson)).toBeGreaterThan(1_500_000);
    expect(byteLengthOf(initialJson)).toBeLessThan(EGG_STATE_MAX_BYTES);
    const db = database(initialJson);
    const response = await handleEggBotBridge(tickRequest(), db.env, TIME, sceneFetcher(() => scene(['egg1'])));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, queried: 1, queued: 1 });
    const storedRow = String((db.sql.prepare('SELECT state_json FROM egg_matching_groups WHERE group_id=?').get('g') as { state_json: string }).state_json);
    const stored = JSON.parse(storedRow) as { eggs?: unknown[] };
    expect(stored).not.toHaveProperty('eggs');
    const eggs = db.sql.prepare('SELECT data_json FROM egg_matching_group_eggs WHERE group_id=?').all('g') as Array<{ data_json: string }>;
    expect(eggs).toHaveLength(1);
    expect(byteLengthOf(storedRow)).toBeLessThan(EGG_STATE_MAX_BYTES);
    db.sql.close();
  });

  test('meta 已超过 1.9MB：tick 返回 200 stock-full，不抛 500、不写坏 state', async () => {
    const initialJson = stateJsonWith(1_900_200);
    expect(byteLengthOf(initialJson)).toBeGreaterThan(EGG_STATE_MAX_BYTES);
    expect(byteLengthOf(initialJson)).toBeLessThan(2_000_000);
    const db = database(initialJson);
    const response = await handleEggBotBridge(tickRequest(), db.env, TIME, sceneFetcher(() => scene(['egg1'])));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: false,
      code: 'stock-full',
      error: '蛋仓数据已满，请联系管理员清理',
      queried: 1,
      queued: 1,
    });
    const stored = String((db.sql.prepare('SELECT state_json FROM egg_matching_groups WHERE group_id=?').get('g') as { state_json: string }).state_json);
    expect(stored).toBe(initialJson);
    const eggs = db.sql.prepare('SELECT data_json FROM egg_matching_group_eggs WHERE group_id=?').all('g') as Array<{ data_json: string }>;
    expect(eggs).toHaveLength(0);
    db.sql.close();
  });

  test('tick 巡查产出写 birthLog 到 meta（子表 1 行），字段/父母/窝位齐全', async () => {
    const db = database(stateJsonWith(0));
    const response = await handleEggBotBridge(tickRequest(), db.env, TIME, sceneFetcher(() => scene(['egg1'])));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, queried: 1, queued: 1 });

    const metaRow = db.sql.prepare('SELECT state_json FROM egg_matching_groups WHERE group_id=?').get('g') as { state_json: string };
    const meta = JSON.parse(metaRow.state_json) as { birthLog?: Array<Record<string, unknown>>; eggs?: unknown };
    expect(meta.eggs).toBeUndefined();
    expect(meta.birthLog).toHaveLength(1);
    expect(meta.birthLog?.[0]).toMatchObject({
      id: `birth:${JSON.stringify(['uid:293143', 'egg1', TIME])}`,
      accountId: 'b',
      gameAccountKey: 'uid:293143',
      eggGameId: 3062,
      actorId: 'egg1',
      nestKey: '5170452278714212143',
      firstSeenAt: TIME,
      lastConfirmedAt: TIME,
    });
    expect((meta.birthLog?.[0].parents as { mother?: { id?: string } }).mother?.id).toBe('64299');
    expect(meta.birthLog?.[0].greenNest).toBe(false);
    const birthParents = meta.birthLog?.[0].parents as {
      mother?: { id?: string; name?: string; heightPercent?: number; weightPercent?: number };
      fathers?: Array<{ id?: string; name?: string; heightPercent?: number; weightPercent?: number }>;
    } | undefined;
    expect(birthParents?.mother).toMatchObject({
      id: '64299', name: '小独角兽', heightPercent: 51.16, weightPercent: 98.21,
    });
    expect(birthParents?.fathers?.[0]).toMatchObject({
      id: '64037', name: '火红尾', heightPercent: 50, weightPercent: 98.13,
    });
    expect(new TextEncoder().encode(metaRow.state_json).byteLength).toBeLessThan(EGG_STATE_MAX_BYTES);
    const eggs = db.sql.prepare('SELECT data_json FROM egg_matching_group_eggs WHERE group_id=?').all('g') as Array<{ data_json: string }>;
    expect(eggs).toHaveLength(1);
    expect(JSON.parse(eggs[0].data_json)).toMatchObject({ location: 'home', eggGameId: 3062 });
    const eggRow = JSON.parse(eggs[0].data_json) as {
      greenNest?: boolean;
      parents?: {
        mother?: { name?: string; heightPercent?: number; weightPercent?: number };
        fathers?: Array<{ name?: string; heightPercent?: number; weightPercent?: number }>;
      };
    };
    expect(eggRow.greenNest).toBe(false);
    expect(eggRow.parents?.mother).toMatchObject({ name: '小独角兽', heightPercent: 51.16, weightPercent: 98.21 });
    expect(eggRow.parents?.fathers?.[0]).toMatchObject({ name: '火红尾', heightPercent: 50, weightPercent: 98.13 });
    db.sql.close();
  });

  test('tick 完整空场景：birthLog 标已取走 + 自动标注背包蛋（meta/子表都正确）', async () => {
    const db = database(stateJsonWith(0));
    db.sql.prepare(`INSERT INTO egg_matching_group_eggs(group_id, account_id, egg_id, ord, data_json)
      VALUES (?,?,?,?,?)`).run('g', 'b', 'bag-tick-1', 0, JSON.stringify(tickBagEgg));
    const firstTime = TIME;
    const first = await handleEggBotBridge(tickRequest(), db.env, firstTime, sceneFetcher(() => scene(['egg1'])));
    expect(await first.json()).toMatchObject({ ok: true, queried: 1, queued: 1 });
    const afterFirst = db.sql.prepare('SELECT state_json FROM egg_matching_groups WHERE group_id=?').get('g') as { state_json: string };
    const firstMeta = JSON.parse(afterFirst.state_json) as { birthLog?: Array<Record<string, unknown>> };
    expect(firstMeta.birthLog).toHaveLength(1);
    expect(firstMeta.birthLog?.[0].takenAt).toBeUndefined();
    const bagBefore = db.sql.prepare('SELECT data_json FROM egg_matching_group_eggs WHERE group_id=? AND egg_id=?').get('g', 'bag-tick-1') as { data_json: string };
    expect(JSON.parse(bagBefore.data_json)).toMatchObject({ labelSource: 'unknown' });

    // 31 分钟后（缓存到期）空场景：记录了蛋不在家园 → birthLog takenAt + autoLabel 背包蛋
    const secondTime = firstTime + 31 * 60_000;
    const second = await handleEggBotBridge(tickRequest(), db.env, secondTime, sceneFetcher(() => scene([])));
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ ok: true, queried: 1, queued: 0 });

    const metaRow = db.sql.prepare('SELECT state_json FROM egg_matching_groups WHERE group_id=?').get('g') as { state_json: string };
    const meta = JSON.parse(metaRow.state_json) as { birthLog?: Array<Record<string, unknown>> };
    expect(meta.birthLog?.[0]).toMatchObject({
      actorId: 'egg1',
      takenAt: secondTime,
      takenAtSource: 'patrol',
      takenAtApprox: true,
      matchedEggId: 'bag-tick-1',
    });
    const bagAfter = db.sql.prepare('SELECT data_json FROM egg_matching_group_eggs WHERE group_id=? AND egg_id=?').get('g', 'bag-tick-1') as { data_json: string };
    const bag = JSON.parse(bagAfter.data_json) as { labelSource?: string; birthRecordId?: string; parents?: { mother?: { id?: string; name?: string; heightPercent?: number; weightPercent?: number } }; nature?: string };
    expect(bag).toMatchObject({ labelSource: 'system', birthRecordId: meta.birthLog?.[0].id });
    expect(bag.parents?.mother).toMatchObject({
      id: '64299', name: '小独角兽', heightPercent: 51.16, weightPercent: 98.21,
    });
    expect(bag.nature).not.toBe('');
    db.sql.close();
  });
});

const DAY = new Date(TIME + 28800000).toISOString().slice(0, 10);
const OLD_MOTHER_BONUSES = [
  { name: '生命', value: 10 },
  { name: '物防', value: 9 },
  { name: '魔防', value: 7 },
];
const OLD_FATHER_BONUSES = [{ name: '物攻', value: 5 }];

interface StoredParent {
  petId: string;
  individualBonuses?: Array<{ name: string; value: number }>;
  mutationName?: string;
}

interface StoredScene {
  capturedAt: number;
  pairs: Array<{ mother: StoredParent; fathers: StoredParent[] }>;
}

type PatrolDb = ReturnType<typeof database>;

const quotaUsed = (db: PatrolDb): number => {
  const row = db.sql.prepare('SELECT used FROM egg_patrol_quota WHERE day=?').get(DAY) as { used: number } | undefined;
  return row?.used ?? 0;
};

const readCachedScene = (db: PatrolDb): StoredScene | null => {
  const row = db.sql.prepare('SELECT scene_json FROM egg_patrol_cache WHERE uid=?').get('293143') as
    | { scene_json: string | null }
    | undefined;
  return row?.scene_json ? JSON.parse(row.scene_json) as StoredScene : null;
};

/** 上一轮已由 home/info 补齐的巡查缓存；本轮只给 scene-info，用来验证三维不会时有时无。 */
const seedOldScene = (db: PatrolDb): void => {
  const old = JSON.stringify({
    capturedAt: TIME - 60_000,
    source: 'patrol',
    pairs: [{
      mother: { petId: '64299', individualBonuses: OLD_MOTHER_BONUSES, mutationName: '异色' },
      fathers: [{ petId: '64037', individualBonuses: OLD_FATHER_BONUSES, mutationName: '异色' }],
    }],
    eggs: [],
  });
  db.sql.prepare('INSERT INTO egg_patrol_cache(uid,next_at,scene_json) VALUES(?,?,?)').run('293143', 0, old);
};

/** 带 breeding_pairs 的完整 scene-info：只有真有配窝，homeSceneJson 才会写 scene_json。 */
const pairScene = (ids: string[], mutationByPetId: Record<string, string> = {}) => {
  const base = scene(ids);
  const info = base.data.home_scene_info;
  const homePets = info.home_pets.map((pet) => ({
    ...pet,
    ...(mutationByPetId[String(pet.pet_gid)] ? { mutation_name: mutationByPetId[String(pet.pet_gid)] } : {}),
  }));
  const mother = info.eggs[0].mother_candidate;
  const father = info.eggs[0].father_candidates[0];
  return {
    code: 0,
    data: {
      home_scene_info: {
        ...info,
        home_pets: homePets,
        breeding_pairs: [{ female: mother, male_partners: [father] }],
      },
    },
  };
};

const homeInfoPet = (
  petGid: string | number,
  attributeInfo: Record<string, unknown>,
  display: Record<string, unknown> = {},
) => ({
  home_pet_info: { pet_gid: petGid },
  display_info: { attribute_info: attributeInfo, ...display },
});

const homeInfoPayload = (pets: unknown[]) => ({
  code: 0,
  data: { home_info: { friend_cell_home_brief_info: { home_pets: pets } } },
});

interface FetchCall {
  url: string;
  init?: RequestInit;
}

const recordedFetch = (
  calls: FetchCall[],
  sceneResponse: () => Response,
  homeInfoResponse: () => Response = () => Response.json(homeInfoPayload([])),
): typeof fetch => async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  calls.push({ url, init });
  return url.includes('/home/info') ? homeInfoResponse() : sceneResponse();
};

const seedHomePairsReader = async (db: PatrolDb): Promise<string> => {
  const token = 'session-token-0123456789abcdef';
  db.sql.prepare(`INSERT INTO mother_group_accounts
      (group_id, game_account_key, member_account_id, account_name, source_exported_at, egg_game_ids)
    VALUES ('g', 'uid:293143', 'a', '测试甲', '2026-01-01T00:00:00.000Z', '[]')`).run();
  db.sql.prepare('INSERT INTO tokens(token_hash, account_id, created_at, last_used_at) VALUES(?,?,?,?)')
    .run(await sha256Hex(token), 'a', 1, 1);
  return token;
};

describe('runEggPatrol 额外调 1 次 home/info 补齐远程三维（T-20261226-11）', () => {
  test('有效巡查：scene-info 后再调 home/info（同 X-API-Key），三维/补缺 mutation 入 scene_json 并被 /api/home-pairs 读出', async () => {
    const db = database(stateJsonWith(0));
    const calls: FetchCall[] = [];
    const fetcher = recordedFetch(
      calls,
      () => Response.json(pairScene(['egg1'], { '64037': '炫彩' })),
      () => Response.json(homeInfoPayload([
        homeInfoPet('64299', {
          hp: { talent_add_value: 10 },
          defense: { talent_add_value: 9 },
          special_defense: { talent_add_value: 7 },
          speed: { talent_add_value: 8 },
        }, { mutation_name: '异色' }),
        homeInfoPet(64037, { speed: { talent_add_value: 8 } }, { mutation_name: '异色' }),
        homeInfoPet('99999', { hp: { talent_add_value: 99 } }, { mutation_name: '异色' }),
      ])),
    );

    const response = await handleEggBotBridge(tickRequest(), db.env, TIME, fetcher);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, queried: 1, queued: 1 });

    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe('https://wegame.shallow.ink/api/v1/games/rocom/ingame/home/scene-info?uid=293143&wait_ms=0');
    expect(calls[1].url).toBe('https://wegame.shallow.ink/api/v1/games/rocom/ingame/home/info?uid=293143&wait_ms=20000');
    expect(new Headers(calls[1].init?.headers).get('x-api-key')).toBe('fixture-key');
    expect(quotaUsed(db)).toBe(2);

    const stored = readCachedScene(db);
    expect(stored?.capturedAt).toBe(TIME);
    expect(stored?.pairs[0].mother).toMatchObject({
      petId: '64299',
      individualBonuses: [
        { name: '生命', value: 10 },
        { name: '物防', value: 9 },
        { name: '魔防', value: 7 },
      ],
      mutationName: '异色',
    });
    // scene-info 已有的变异名优先，不被 home/info 的「异色」覆盖；它的三维仍照常补。
    expect(stored?.pairs[0].fathers[0]).toMatchObject({
      petId: '64037',
      individualBonuses: [{ name: '速度', value: 8 }],
      mutationName: '炫彩',
    });

    const session = await seedHomePairsReader(db);
    const api = await handleHomePairs(new Request('https://example.com/api/home-pairs', {
      headers: { Authorization: `Bearer ${session}` },
    }), db.env, null);
    expect(api.status).toBe(200);
    const body = await api.json() as { homes: Array<{ pairs: Array<{ mother: StoredParent; fathers: StoredParent[] }> }> };
    expect(body.homes).toHaveLength(1);
    expect(body.homes[0].pairs[0].mother).toMatchObject({
      petId: '64299',
      individualBonuses: [
        { name: '生命', value: 10 },
        { name: '物防', value: 9 },
        { name: '魔防', value: 7 },
      ],
      mutationName: '异色',
    });
    expect(body.homes[0].pairs[0].fathers[0].individualBonuses).toEqual([{ name: '速度', value: 8 }]);
  });

  const failures: Array<[string, () => Response]> = [
    ['非 200', () => new Response('upstream down', { status: 500 })],
    ['202 queued', () => Response.json({ data: { status: 'queued' } }, { status: 202 })],
    ['200 queued', () => Response.json({ code: 0, data: { status: 'running' } })],
    ['坏 JSON', () => new Response('{bad', { status: 200, headers: { 'content-type': 'application/json' } })],
    ['空 JSON', () => Response.json(null)],
    ['缺字段', () => Response.json({ code: 0, data: { home_info: {} } })],
    ['fetch 抛错', () => { throw new Error('network down'); }],
  ];

  for (const [name, makeHomeInfoResponse] of failures) {
    test(`home/info ${name}：巡查仍 ok，本轮新 scene 保存且旧三维/缺失 mutation 被保留`, async () => {
      const db = database(stateJsonWith(0));
      seedOldScene(db);
      const calls: FetchCall[] = [];
      const fetcher = recordedFetch(calls, () => Response.json(pairScene(['egg1'])), makeHomeInfoResponse);

      const response = await handleEggBotBridge(tickRequest(), db.env, TIME, fetcher);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ ok: true, queried: 1, queued: 1 });
      expect(calls).toHaveLength(2);
      expect(calls[1].url).toContain('/home/info?uid=293143&wait_ms=20000');
      // 已发出这次额外上游调用，按调用次数计第 2 个配额。
      expect(quotaUsed(db)).toBe(2);

      const stored = readCachedScene(db);
      expect(stored?.capturedAt).toBe(TIME);
      expect(stored?.pairs[0].mother).toMatchObject({
        individualBonuses: OLD_MOTHER_BONUSES,
        mutationName: '异色',
      });
      expect(stored?.pairs[0].fathers[0]).toMatchObject({
        individualBonuses: OLD_FATHER_BONUSES,
        mutationName: '异色',
      });
    });
  }

  test('scene-info 202 queued：只占 1 次配额，不调 home/info', async () => {
    const db = database(stateJsonWith(0));
    const calls: FetchCall[] = [];
    const fetcher = recordedFetch(calls, () => Response.json(
      { data: { task_id: 'task-queued-1', status: 'queued' } },
      { status: 202 },
    ));

    const response = await handleEggBotBridge(tickRequest(), db.env, TIME, fetcher);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, queried: 1, queued: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/home/scene-info?uid=293143&wait_ms=0');
    expect(quotaUsed(db)).toBe(1);
    const row = db.sql.prepare('SELECT status,pending_task_id FROM egg_patrol_cache WHERE uid=?').get('293143') as
      | { status: string; pending_task_id: string | null }
      | undefined;
    expect(row).toMatchObject({ status: 'queued', pending_task_id: 'task-queued-1' });
  });

  test('scene-info 非 200：只占 1 次配额，不调 home/info，仍按原逻辑记 error', async () => {
    const db = database(stateJsonWith(0));
    const calls: FetchCall[] = [];
    const fetcher = recordedFetch(calls, () => new Response('upstream down', { status: 500 }));

    const response = await handleEggBotBridge(tickRequest(), db.env, TIME, fetcher);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, queried: 1, queued: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/home/scene-info?uid=293143&wait_ms=0');
    expect(quotaUsed(db)).toBe(1);
    const row = db.sql.prepare('SELECT status,lease_until FROM egg_patrol_cache WHERE uid=?').get('293143') as
      | { status: string; lease_until: number }
      | undefined;
    expect(row).toMatchObject({ status: 'error', lease_until: 0 });
  });

  test('配额只剩 1 次：scene-info 成功但跳过 home/info，旧三维仍保留', async () => {
    const db = database(stateJsonWith(0));
    seedOldScene(db);
    db.sql.prepare('INSERT INTO egg_patrol_quota(day,used) VALUES(?,?)').run(DAY, 99);
    const calls: FetchCall[] = [];
    const fetcher = recordedFetch(calls, () => Response.json(pairScene(['egg1'])));

    const response = await handleEggBotBridge(tickRequest(), db.env, TIME, fetcher);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, queried: 1, queued: 1 });
    expect(calls.map((call) => call.url)).toEqual([
      'https://wegame.shallow.ink/api/v1/games/rocom/ingame/home/scene-info?uid=293143&wait_ms=0',
    ]);
    expect(quotaUsed(db)).toBe(100);

    const stored = readCachedScene(db);
    expect(stored?.capturedAt).toBe(TIME);
    expect(stored?.pairs[0].mother).toMatchObject({
      individualBonuses: OLD_MOTHER_BONUSES,
      mutationName: '异色',
    });
    expect(stored?.pairs[0].fathers[0]).toMatchObject({
      individualBonuses: OLD_FATHER_BONUSES,
      mutationName: '异色',
    });
  });

  test('配额耗尽：一次上游都不调，保持原有 quota skip 行为', async () => {
    const db = database(stateJsonWith(0));
    db.sql.prepare('INSERT INTO egg_patrol_quota(day,used) VALUES(?,?)').run(DAY, 100);
    const calls: FetchCall[] = [];
    const fetcher = recordedFetch(calls, () => Response.json(pairScene(['egg1'])));

    const response = await handleEggBotBridge(tickRequest(), db.env, TIME, fetcher);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, queried: 0, queued: 0 });
    expect(calls).toHaveLength(0);
    expect(quotaUsed(db)).toBe(100);
    const row = db.sql.prepare('SELECT status,lease_until FROM egg_patrol_cache WHERE uid=?').get('293143') as
      | { status: string; lease_until: number }
      | undefined;
    expect(row).toMatchObject({ status: 'quota', lease_until: 0 });
  });
});
