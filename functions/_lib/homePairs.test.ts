// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { handleEggBotBridge } from './eggBotBridge';
import { homeSceneJson, saveIngestedHomePairs } from './homePairs';
import { route } from './router';
import { sha256Hex, type Env } from './util';
import { asD1, openFullDb, type SqliteDatabase } from './market/testing/sqliteD1';
import { parsePatrolScene } from '../../src/shared/eggPatrol';

const BRIDGE_TOKEN = 'bridge-token-0123456789abcdef';
const SESSION_TOKEN = 'session-token-0123456789abcdef';
const NOW = Date.UTC(2026, 11, 19, 4, 0, 0);

const envFor = (db: SqliteDatabase): Env => ({
  DB: asD1(db),
  EGG_BOT_BRIDGE_TOKEN: BRIDGE_TOKEN,
  CF_PAGES_BRANCH: 'main',
}) as unknown as Env;

const parent = (
  petId: string,
  species: number,
  nestId: string,
  configId: number,
): Record<string, unknown> => ({
  pet_gid: petId,
  pet_cfg_id: species,
  nature: 2,
  voice: 100,
  furniture: { furniture_guid: nestId, furniture_config_id: configId },
});

function sceneWithPairs(
  pairs: Array<{ female: Record<string, unknown>; male_partners: Array<Record<string, unknown>> }>,
  eggs: Array<Record<string, unknown>> = [],
): Record<string, unknown> {
  return {
    code: 0,
    data: {
      home_scene_info: {
        snapshot_status: 'valid',
        egg_count: eggs.length,
        eggs,
        home_pets: [
          { pet_gid: 'mother-1', pet_cfg_id: 3810, weight: 1389, height: 120 },
          { pet_gid: 'father-1', pet_cfg_id: 3215, weight: 87344, height: 85 },
        ],
        breeding_pairs: pairs,
      },
    },
  };
}

const goodPairScene = (mother = 'mother-1', father = 'father-1') => sceneWithPairs([{
  female: parent(mother, 3810, 'nest-f', 1001072),
  male_partners: [
    parent(father, 3215, 'nest-m', 1001071),
    parent(`${father}-2`, 3215, 'nest-m2', 1001071),
  ],
}]);

const ingestRequest = (scene: Record<string, unknown>, uid = '100001'): Request =>
  new Request('https://example.com/api/egg-bot/ingest', {
    method: 'POST',
    headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    body: JSON.stringify({
      uid,
      qqGroupId: '1124313894',
      botId: '2946301083',
      scene,
    }),
  });

const homeRequest = (token?: string): Request =>
  new Request('https://example.com/api/home-pairs', {
    method: 'GET',
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  });

async function seedSession(db: SqliteDatabase, accountId: string, token: string): Promise<void> {
  db.prepare('INSERT INTO tokens (token_hash, account_id, created_at, last_used_at) VALUES (?, ?, ?, ?)')
    .run(await sha256Hex(token), accountId, NOW, NOW);
}

const storedScene = (db: SqliteDatabase, uid = '100001') => {
  const row = db.prepare('SELECT scene_json FROM egg_patrol_cache WHERE uid = ?').get(uid) as
    | { scene_json: string | null }
    | undefined;
  return row?.scene_json ? JSON.parse(row.scene_json) as Record<string, unknown> : null;
};

describe('rc ingest 家园配窝快照', () => {
  test('有效 ingest 保存配窝（source=rc-ingest / capturedAt / pairs），接口按当前登录账号读出', async () => {
    const db = openFullDb();
    const response = await handleEggBotBridge(ingestRequest(goodPairScene()), envFor(db), NOW);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });

    const scene = storedScene(db);
    expect(scene).toMatchObject({ source: 'rc-ingest', capturedAt: NOW });
    expect(scene?.pairs).toHaveLength(1);
    expect(scene?.eggs).toEqual([]);

    await seedSession(db, 'acc-seller', SESSION_TOKEN);
    const api = await route(homeRequest(SESSION_TOKEN), envFor(db));
    expect(api.status).toBe(200);
    const body = await api.json() as { ok: boolean; homes: Array<Record<string, any>> };
    expect(body.ok).toBe(true);
    expect(body.homes).toHaveLength(1);
    expect(body.homes[0]).toMatchObject({
      uid: '100001',
      accountName: '卖家阿甲',
      capturedAt: new Date(NOW).toISOString(),
      source: 'rc-ingest',
    });
    expect(body.homes[0].pairs).toHaveLength(1);
    expect(body.homes[0].pairs[0].mother).toMatchObject({
      petId: 'mother-1',
      speciesGameId: 3810,
      natureId: 2,
      voiceDb: 100,
      nestId: 'nest-f',
      nestConfigId: 1001072,
    });
    expect(body.homes[0].pairs[0].fathers).toHaveLength(2);
    expect(body.homes[0].pairs[0].fathers[0]).toMatchObject({
      petId: 'father-1',
      speciesGameId: 3215,
      weightKg: 87.344,
      heightCm: 85,
    });
    db.close();
  });

  test('skippedPairs>0 / 空配窝 / 坏 scene 都不覆盖上一次有效配窝', async () => {
    const db = openFullDb();
    const env = envFor(db);
    expect((await handleEggBotBridge(ingestRequest(goodPairScene()), env, NOW)).status).toBe(200);
    const good = storedScene(db);
    expect(good?.capturedAt).toBe(NOW);

    const withSkipped = sceneWithPairs([
      {
        female: parent('mother-1', 3810, 'nest-f', 1001072),
        male_partners: [parent('father-1', 3215, 'nest-m', 1001071)],
      },
      // 缺 female → parsePatrolScene 记 skippedPairs=1，但保留上面 1 对
      { female: {}, male_partners: [parent('father-bad', 3215, 'nest-bad', 1001071)] },
    ]);
    expect((await handleEggBotBridge(ingestRequest(withSkipped), env, NOW + 1000)).status).toBe(200);
    expect(storedScene(db)).toEqual(good);

    // 完整但没有任何配窝：不能把已有配窝清空
    expect((await handleEggBotBridge(ingestRequest(sceneWithPairs([])), env, NOW + 2000)).status).toBe(200);
    expect(storedScene(db)).toEqual(good);

    // 场景不完整（parsePatrolScene 抛错）：ingest 正常返回 200 错误，同样保留旧配窝
    const bad = await handleEggBotBridge(ingestRequest({ code: 1, data: {} }), env, NOW + 3000);
    expect(bad.status).toBe(200);
    expect(await bad.json()).toMatchObject({ ok: false });
    expect(storedScene(db)).toEqual(good);
    db.close();
  });

  test('两次有效 ingest：后一次覆盖前一次（准确 capturedAt 与父母）', async () => {
    const db = openFullDb();
    const env = envFor(db);
    await handleEggBotBridge(ingestRequest(goodPairScene()), env, NOW);
    await handleEggBotBridge(ingestRequest(goodPairScene('mother-2', 'father-2')), env, NOW + 60_000);
    const scene = storedScene(db);
    expect(scene).toMatchObject({ source: 'rc-ingest', capturedAt: NOW + 60_000 });
    const pairs = scene?.pairs as Array<{ mother: { petId: string }; fathers: Array<{ petId: string }> }>;
    expect(pairs[0].mother.petId).toBe('mother-2');
    expect(pairs[0].fathers.map((item) => item.petId)).toEqual(['father-2', 'father-2-2']);
    db.close();
  });

  test('接口鉴权 / 不越权 / 无数据', async () => {
    const db = openFullDb();
    const env = envFor(db);
    expect((await route(homeRequest(), env)).status).toBe(401);

    await seedSession(db, 'acc-seller', SESSION_TOKEN);
    const empty = await route(homeRequest(SESSION_TOKEN), env);
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ ok: true, homes: [] });

    await handleEggBotBridge(ingestRequest(goodPairScene()), env, NOW);
    await seedSession(db, 'acc-buyer', 'buyer-session-token-0123456789');
    const other = await route(homeRequest('buyer-session-token-0123456789'), env);
    expect(other.status).toBe(200);
    expect(await other.json()).toEqual({ ok: true, homes: [] });
    db.close();
  });

  test('homeSceneJson：有效配窝才带来源序列化；无配窝/skipped 返回 null（巡查用同一判断）', () => {
    const good = parsePatrolScene(goodPairScene(), NOW);
    expect(JSON.parse(homeSceneJson(good, 'patrol')!)).toMatchObject({
      source: 'patrol',
      capturedAt: NOW,
    });
    expect(homeSceneJson(parsePatrolScene(sceneWithPairs([]), NOW), 'patrol')).toBeNull();
    const skipped = parsePatrolScene(sceneWithPairs([
      { female: parent('mother-1', 3810, 'nest-f', 1001072), male_partners: [parent('father-1', 3215, 'nest-m', 1001071)] },
      { female: {}, male_partners: [] },
    ]), NOW);
    expect(skipped.skippedPairs).toBe(1);
    expect(homeSceneJson(skipped, 'rc-ingest')).toBeNull();
  });

  test('scene_json 往返保留 parent.mutationName：ingest 落库后 /api/home-pairs 仍带异色/炫彩原文', async () => {
    const db = openFullDb();
    const env = envFor(db);
    const scene = sceneWithPairs([{
      female: { ...parent('mother-1', 3810, 'nest-f', 1001072), mutation_name: '异色' },
      male_partners: [
        { ...parent('father-1', 3215, 'nest-m', 1001071), mutation_name: '炫彩' },
      ],
    }]);
    expect((await handleEggBotBridge(ingestRequest(scene), env, NOW)).status).toBe(200);

    const stored = storedScene(db);
    const storedPairs = stored?.pairs as Array<{
      mother: Record<string, unknown>;
      fathers: Array<Record<string, unknown>>;
    }>;
    expect(storedPairs[0].mother.mutationName).toBe('异色');
    expect(storedPairs[0].fathers[0].mutationName).toBe('炫彩');

    await seedSession(db, 'acc-seller', SESSION_TOKEN);
    const api = await route(homeRequest(SESSION_TOKEN), env);
    expect(api.status).toBe(200);
    const body = await api.json() as {
      homes: Array<{
        pairs: Array<{
          mother: Record<string, unknown>;
          fathers: Array<Record<string, unknown>>;
        }>;
      }>;
    };
    expect(body.homes[0].pairs[0].mother.mutationName).toBe('异色');
    expect(body.homes[0].pairs[0].fathers[0].mutationName).toBe('炫彩');
    db.close();
  });
});

describe('rc ingest 不冲掉 home/info 已补齐的三维（T-20261226-11）', () => {
  test('旧 scene_json 同 petId 的三维/缺失 mutationName 补到新 scene；新值不被旧值覆盖', async () => {
    const db = openFullDb();
    const uid = '100001';

    const first = parsePatrolScene(goodPairScene(), NOW);
    first.pairs[0].mother.individualBonuses = [
      { name: '生命', value: 10 },
      { name: '物防', value: 9 },
      { name: '魔防', value: 7 },
    ];
    first.pairs[0].mother.mutationName = '异色';
    first.pairs[0].fathers[0].individualBonuses = [{ name: '物攻', value: 5 }];
    first.pairs[0].fathers[0].mutationName = '异色';
    expect(await saveIngestedHomePairs(asD1(db), uid, first)).toBe(true);
    expect(storedScene(db)?.capturedAt).toBe(NOW);

    // rc 新上报只有 scene-info 的信息，没有三维；母本带新三维/新变异名，种公完全缺失。
    const second = parsePatrolScene(goodPairScene(), NOW + 60_000);
    second.pairs[0].mother.individualBonuses = [{ name: '物防', value: 9 }];
    second.pairs[0].mother.mutationName = '普通';
    expect(await saveIngestedHomePairs(asD1(db), uid, second)).toBe(true);

    const stored = storedScene(db) as {
      capturedAt: number;
      pairs: Array<{ mother: Record<string, unknown>; fathers: Array<Record<string, unknown>> }>;
    };
    expect(stored.capturedAt).toBe(NOW + 60_000);
    expect(stored.pairs[0].mother).toMatchObject({
      individualBonuses: [{ name: '物防', value: 9 }],
      mutationName: '普通',
    });
    expect(stored.pairs[0].fathers[0]).toMatchObject({
      individualBonuses: [{ name: '物攻', value: 5 }],
      mutationName: '异色',
    });
    db.close();
  });

  test('旧 scene_json 坏 JSON / 坏旧值 / 无旧行都不阻塞写入，也不伪造三维', async () => {
    const db = openFullDb();
    const uid = '100001';

    db.prepare('INSERT INTO egg_patrol_cache(uid,scene_json) VALUES(?,?)').run(uid, '{not-json');
    expect(await saveIngestedHomePairs(asD1(db), uid, parsePatrolScene(goodPairScene(), NOW + 1000))).toBe(true);
    const fromBadJson = storedScene(db) as {
      capturedAt: number;
      source: string;
      pairs: Array<{ mother: Record<string, unknown> }>;
    };
    expect(fromBadJson).toMatchObject({ capturedAt: NOW + 1000, source: 'rc-ingest' });
    expect(fromBadJson.pairs[0].mother.individualBonuses).toBeUndefined();

    db.prepare('UPDATE egg_patrol_cache SET scene_json=? WHERE uid=?').run(JSON.stringify({
      pairs: [{
        mother: {
          petId: 'mother-1',
          individualBonuses: [
            { name: '生命', value: -5 },
            { name: '不存在', value: 9 },
            { name: '速度', value: '8' },
          ],
        },
      }],
    }), uid);
    expect(await saveIngestedHomePairs(asD1(db), uid, parsePatrolScene(goodPairScene(), NOW + 2000))).toBe(true);
    const fromBadValues = storedScene(db) as {
      capturedAt: number;
      pairs: Array<{ mother: Record<string, unknown> }>;
    };
    expect(fromBadValues.capturedAt).toBe(NOW + 2000);
    expect(fromBadValues.pairs[0].mother.individualBonuses).toBeUndefined();

    expect(await saveIngestedHomePairs(asD1(db), '999999', parsePatrolScene(goodPairScene(), NOW + 3000))).toBe(true);
    expect(storedScene(db, '999999')?.capturedAt).toBe(NOW + 3000);
    db.close();
  });
});
