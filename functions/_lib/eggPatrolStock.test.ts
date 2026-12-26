// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { recordIngestedHomeEggs, recordProducedPatrolEggs } from './eggPatrolStock';
import { createGroupState, loadGroupState } from './eggGroupState';
import { eggLabelIndex } from './eggPatrol';
import { emptyEggWorkflow, type EggWorkflowState, type WorkflowEgg } from '../../src/shared/eggWorkflow';
import type { EggLabelIndex, IngestedHomeEgg } from '../../src/shared/eggPatrolStock';
import type { PatrolEgg, PatrolObservation, PatrolTask } from '../../src/shared/eggPatrol';
import { asD1, openFullDb } from './market/testing/sqliteD1';

/**
 * 2026-12-18 拆表后的巡查 / 机器人入库：
 * 2208 颗蛋的组能继续追加；version 冲突会重读重试；离开判定也写回子表。
 */

const NOW = Date.UTC(2026, 11, 18, 0, 0, 0);

const eggOf = (id: string, overrides: Partial<WorkflowEgg> = {}): WorkflowEgg => ({
  id,
  accountId: 'acc-seller',
  gameAccountKey: 'uid:100001',
  eggGameId: 3001,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  provenance: 'self-bred',
  confidence: 'manual',
  status: 'available',
  kind: 'ordinary',
  listed: false,
  location: 'bag',
  labelSource: 'manual',
  ...overrides,
});

const stateWith = (eggs: WorkflowEgg[]): EggWorkflowState => ({ ...emptyEggWorkflow(), eggs });

const ingestedEgg: IngestedHomeEgg = {
  eggGameId: 3005,
  egg: {
    actorId: 'new-actor',
    nestId: 'nest-1',
    mother: null,
    fathers: [],
    biologicalParentageConfirmed: true,
  },
};

const labelIndex: EggLabelIndex = {
  bodySizeByGameId: new Map([[3062, { small: 50, big: 60 }], [3744, { small: 25, big: 35 }]]),
  natureNameById: new Map([[2, '固执']]),
  speciesNameByGameId: new Map([[3062, '小独角兽'], [3744, '火红尾']]),
  heightSizeByGameId: new Map([
    [3062, { min: 0.8, max: 1.2 }],
    [3744, { min: 0.5, max: 0.7 }],
  ]),
};

const parentedPatrolEgg: PatrolEgg = {
  actorId: 'parented-actor',
  nestId: 'nest-parented',
  mother: {
    petId: 'mother', nestId: 'nest-parented', speciesGameId: 3062,
    natureId: 2, voiceDb: 100, weightKg: 55, heightCm: 120,
  },
  fathers: [{
    petId: 'father', nestId: 'nest-other', speciesGameId: 3744,
    natureId: 2, voiceDb: 100, weightKg: 30, heightCm: 60,
  }],
  biologicalParentageConfirmed: true,
};

const parentedIngestEgg: IngestedHomeEgg = { egg: parentedPatrolEgg, eggGameId: 3062 };

describe('入库 2208 颗蛋的组', () => {
  test('追加新蛋成功，原顺序不变，meta 行仍很小', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const eggs = Array.from({ length: 2208 }, (_, index) => eggOf(`egg-${index}`));
    await createGroupState(d1, { groupId: 'g1', state: stateWith(eggs), now: NOW });
    const result = await recordIngestedHomeEggs(d1, 'g1', 'acc-seller', '100001', [ingestedEgg], NOW + 1000);
    expect(result).toEqual({ written: 1, labeled: 0 });

    const loaded = await loadGroupState(d1, 'g1');
    expect(loaded?.state.eggs).toHaveLength(2209);
    expect(loaded?.state.eggs[0].id).toBe('egg-0');
    expect(loaded?.state.eggs[2208].location).toBe('home');
    const meta = db.prepare("SELECT state_json FROM egg_matching_groups WHERE group_id = 'g1'").get() as { state_json: string };
    expect(meta.state_json.length).toBeLessThan(100_000);
    const count = db
      .prepare("SELECT COUNT(*) AS n FROM egg_matching_group_eggs WHERE group_id = 'g1'")
      .get() as { n: number };
    expect(Number(count.n)).toBe(2209);
    db.close();
  });

  test('version 冲突：第一次 CAS 落空后重读重试，新蛋仍然写入', async () => {
    const db = openFullDb();
    await createGroupState(asD1(db), { groupId: 'g1', state: stateWith([eggOf('egg-0')]), now: NOW });
    const base = asD1(db);
    let injected = false;
    const wrapped = {
      prepare: (sql: string) => base.prepare(sql),
      batch: async (statements: D1PreparedStatement[]) => {
        if (!injected) {
          injected = true;
          // 模拟另一个写者在我们读完之后把 version +1。
          db.prepare("UPDATE egg_matching_groups SET version = version + 1 WHERE group_id = 'g1'").run();
        }
        return base.batch(statements);
      },
    } as unknown as D1Database;

    const result = await recordIngestedHomeEggs(wrapped, 'g1', 'acc-seller', '100001', [ingestedEgg], NOW + 1000);
    expect(result).toEqual({ written: 1, labeled: 0 });
    const loaded = await loadGroupState(asD1(db), 'g1');
    expect(loaded?.state.eggs).toHaveLength(2);
    expect(loaded?.state.eggs.some((egg) => egg.location === 'home')).toBe(true);
    expect(loaded?.version).toBe(2);
    db.close();
  });

  test('RV-124：旧结构 meta 有 $.eggs 时首次 ingest 保存不丢旧蛋', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const legacy = [eggOf('legacy-0'), eggOf('legacy-1')];
    db.prepare(
      `INSERT INTO egg_matching_groups (group_id, version, state_json, mutation_id, updated_at)
       VALUES ('g1', 0, ?, '', ?)`,
    ).run(JSON.stringify(stateWith(legacy)), NOW);
    const result = await recordIngestedHomeEggs(d1, 'g1', 'acc-seller', '100001', [ingestedEgg], NOW + 1000);
    expect(result).toEqual({ written: 1, labeled: 0 });
    const loaded = await loadGroupState(d1, 'g1');
    expect(loaded?.state.eggs.map((egg) => egg.id).slice(0, 2)).toEqual(['legacy-0', 'legacy-1']);
    expect(loaded?.state.eggs).toHaveLength(3);
    const meta = db.prepare("SELECT state_json FROM egg_matching_groups WHERE group_id = 'g1'").get() as { state_json: string };
    expect(JSON.parse(meta.state_json)).not.toHaveProperty('eggs');
    const count = db
      .prepare("SELECT COUNT(*) AS n FROM egg_matching_group_eggs WHERE group_id = 'g1'")
      .get() as { n: number };
    expect(Number(count.n)).toBe(3);
    db.close();
  });
});

describe('巡查离开判定也走子表', () => {
  test('空 presence 给家园蛋写 leftHomeAt，子表同步更新', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const homeEgg = eggOf(JSON.stringify(['uid:100001', 'home', 'old-actor']), { location: 'home' });
    await createGroupState(d1, { groupId: 'g1', state: stateWith([homeEgg]), now: NOW });
    const result = await recordProducedPatrolEggs(d1, 'g1', [], NOW + 1000, {
      accountId: 'acc-seller',
      uid: '100001',
      actorIds: [],
    });
    expect(result).toBe(0);
    const loaded = await loadGroupState(d1, 'g1');
    expect(loaded?.state.eggs[0].leftHomeAt).toBe(NOW + 1000);
    expect(loaded?.version).toBe(1);
    db.close();
  });
});

describe('2026-12-19 生蛋记录父母名称与窝型（S32）', () => {
  test('eggLabelIndex.speciesNameByGameId 来自图鉴（3062 小独角兽 / 3103 布是石）', () => {
    expect(eggLabelIndex.speciesNameByGameId).toBeInstanceOf(Map);
    expect(eggLabelIndex.speciesNameByGameId?.get(3062)).toBe('小独角兽');
    expect(eggLabelIndex.speciesNameByGameId?.get(3103)).toBe('布是石');
    expect(eggLabelIndex.heightSizeByGameId?.get(3062)).toEqual({ min: 0.98, max: 1.41 });
  });

  test('ingest wrapper 不丢 index：家园蛋行与 birthLog 都写父母名称，普通蛋 greenNest=false', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    await createGroupState(d1, { groupId: 'g1', state: emptyEggWorkflow(), now: NOW });
    await recordIngestedHomeEggs(
      d1, 'g1', 'acc-seller', '100001', [parentedIngestEgg], NOW + 1000, labelIndex, ['nest-parented'],
    );
    const loaded = await loadGroupState(d1, 'g1');
    expect(loaded?.state.eggs.find(egg => egg.location === 'home')).toMatchObject({
      greenNest: false,
      parents: {
        mother: { name: '小独角兽', heightPercent: 100, weightPercent: 50 },
        fathers: [{ name: '火红尾', heightPercent: 50, weightPercent: 50 }],
      },
    });
    expect(loaded?.state.birthLog?.[0]).toMatchObject({
      greenNest: false,
      parents: {
        mother: { name: '小独角兽', heightPercent: 100, weightPercent: 50 },
        fathers: [{ name: '火红尾', heightPercent: 50, weightPercent: 50 }],
      },
    });
    db.close();
  });

  test('patrol wrapper 不丢 index：家园蛋行与 birthLog 都写父母名称/高重，普通蛋 greenNest=false', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    await createGroupState(d1, { groupId: 'g1', state: emptyEggWorkflow(), now: NOW });
    const task: PatrolTask = {
      groupId: 'g1', tradeId: 't', side: 'give', uid: '100001',
      producerAccountId: 'acc-seller', recipientAccountId: 'acc-buyer',
      motherId: 'mother', fatherId: 'father', eggGameId: 3062,
      nature: '', body: '', voice: '',
    };
    const observation: PatrolObservation = {
      task, actorId: parentedPatrolEgg.actorId, status: 'produced',
    };
    await recordProducedPatrolEggs(
      d1, 'g1', [{ task, observation, egg: parentedPatrolEgg }], NOW + 1000,
      {
        accountId: 'acc-seller', uid: '100001',
        actorIds: [parentedPatrolEgg.actorId], nestKeys: ['nest-parented'],
      },
      labelIndex,
    );
    const loaded = await loadGroupState(d1, 'g1');
    expect(loaded?.state.eggs.find(egg => egg.location === 'home')).toMatchObject({
      greenNest: false,
      parents: {
        mother: { name: '小独角兽', heightPercent: 100, weightPercent: 50 },
        fathers: [{ name: '火红尾', heightPercent: 50, weightPercent: 50 }],
      },
    });
    expect(loaded?.state.birthLog?.[0]).toMatchObject({
      greenNest: false,
      parents: {
        mother: { name: '小独角兽', heightPercent: 100, weightPercent: 50 },
        fathers: [{ name: '火红尾', heightPercent: 50, weightPercent: 50 }],
      },
    });
    db.close();
  });
});

describe('T-20261226-07 服务端共享 autoLabelEggs 路径：活动蛋旧误标自愈', () => {
  test('ingest 入库触发自动标注时清掉旧规则误标的活动蛋字段并释放 matchedEggId', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const parents = {
      mother: {
        id: 'mother', gameId: 3005, name: '母', nature: '平和', body: '大块头', voice: '婉转声', voiceDb: 100,
      },
      fathers: [{
        id: 'father', gameId: 3005, name: '父', nature: '平和', body: '大块头', voice: '婉转声', voiceDb: 100,
      }],
    };
    const activityEgg = eggOf('activity-legacy', {
      eggGameId: 3005,
      kind: 'special',
      specialCategory: 'activity',
      provenance: 'unknown',
      nature: '平和',
      body: '大块头',
      voice: '婉转声',
      parents,
      labelSource: 'system',
      confidence: 'system',
      birthRecordId: 'r-legacy',
    });
    await createGroupState(d1, {
      groupId: 'g1',
      state: {
        ...stateWith([activityEgg]),
        birthLog: [{
          id: 'r-legacy', accountId: 'acc-seller', gameAccountKey: 'uid:100001', eggGameId: 3005,
          actorId: 'old-actor', nestKey: 'nest-old', parents,
          firstSeenAt: NOW, lastConfirmedAt: NOW, takenAt: NOW + 1,
          takenAtSource: 'patrol', takenAtApprox: true, matchedEggId: 'activity-legacy',
        }],
      },
      now: NOW,
    });
    const result = await recordIngestedHomeEggs(d1, 'g1', 'acc-seller', '100001', [ingestedEgg], NOW + 1000);
    expect(result).toEqual({ written: 1, labeled: 0 });
    const loaded = await loadGroupState(d1, 'g1');
    const healed = loaded?.state.eggs.find(egg => egg.id === 'activity-legacy');
    expect(healed).toMatchObject({
      labelSource: 'unknown', confidence: 'unknown', nature: '', body: 'unknown', voice: 'unknown',
    });
    expect(healed?.parents).toBeUndefined();
    expect(healed?.birthRecordId).toBeUndefined();
    expect(loaded?.state.birthLog?.find(record => record.id === 'r-legacy')?.matchedEggId).toBeUndefined();
    db.close();
  });
});
