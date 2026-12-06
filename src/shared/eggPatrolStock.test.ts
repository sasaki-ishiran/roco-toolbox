import { describe, expect, test } from 'vitest';
import { emptyEggWorkflow, type WorkflowEgg } from './eggWorkflow';
import {
  markDepartedHomeEggs, mutationKindOf, recordIngestedHomeEggs, recordPatrolProducedEgg, type EggLabelIndex,
} from './eggPatrolStock';
import type { PatrolEgg, PatrolObservation, PatrolTask } from './eggPatrol';

const task: PatrolTask = {
  groupId: 'g',
  tradeId: 't',
  side: 'give',
  uid: '293143',
  producerAccountId: 'b',
  recipientAccountId: 'a',
  motherId: 'mother',
  fatherId: 'father',
  eggGameId: 3062,
  nature: '固执',
  body: '',
  voice: '',
};

const egg: PatrolEgg = {
  actorId: 'egg-1',
  nestId: 'nest-1',
  mother: {
    petId: 'mother',
    nestId: 'nest-1',
    speciesGameId: 3062,
    natureId: 2,
    voiceDb: 100,
    weightKg: 55,
  },
  fathers: [{
    petId: 'father',
    nestId: 'nest-2',
    speciesGameId: 3744,
    natureId: 2,
    voiceDb: 100,
    weightKg: 30,
  }],
  biologicalParentageConfirmed: true,
};

const produced: PatrolObservation = { task, actorId: egg.actorId, status: 'produced' };

describe('recordPatrolProducedEgg', () => {
  test('a produced patrol egg is added once as home stock', () => {
    const first = recordPatrolProducedEgg(emptyEggWorkflow(), task, produced, egg, 1000);
    expect(first.eggs).toHaveLength(1);
    expect(first.eggs[0]).toMatchObject({
      id: JSON.stringify(['uid:293143', 'home', 'egg-1']),
      accountId: 'b',
      gameAccountKey: 'uid:293143',
      eggGameId: 3062,
      location: 'home',
      status: 'available',
      listed: false,
      provenance: 'self-bred',
      lastConfirmedAt: 1000,
    });
    expect(first.eggs[0].parents).toMatchObject({
      mother: { id: 'mother', gameId: 3062 },
      fathers: [{ id: 'father', gameId: 3744 }],
      confirmed: true,
    });

    const again = recordPatrolProducedEgg(first, task, produced, egg, 2000);
    expect(again.eggs).toHaveLength(1);
    expect(again.eggs[0].lastConfirmedAt).toBe(2000);
  });

  /**
   * 2026-11-25 核心回归：用户那颗就是「rc 生蛋了吗」入库的——母本学院小窝 + 父本普通小窝。
   * 机器人两条入库函数以前完全不碰 greenNest，所以自动采进来的蛋永远没有绿窝标记。
   */
  test('green nest flag follows any academy parent, not exactly one and not the nature', () => {
    const greenOf = (patrolEgg: PatrolEgg) =>
      recordPatrolProducedEgg(emptyEggWorkflow(), task, produced, patrolEgg, 1000).eggs[0].greenNest;
    const motherAcademy: PatrolEgg = { ...egg, mother: { ...egg.mother!, nestConfigId: 1001072 } };
    // 母本学院 + 父本普通（用户截图那颗脆筒甜甜的组合）
    expect(greenOf(motherAcademy)).toBe(true);
    // 父本学院 + 母本普通：用户口径「亲本有一方」就算绿窝。
    // 学院小窝一个家园只有一个，所以「双亲都在学院」不是有效状态，不要为它写分支。
    expect(greenOf({ ...egg, mother: { ...egg.mother!, nestConfigId: 1001071 },
      fathers: [{ ...egg.fathers[0], nestConfigId: 1001072 }] })).toBe(true);
    // 双亲都普通小窝 → 不许误标
    expect(greenOf({
      ...egg,
      mother: { ...egg.mother!, nestConfigId: 1001071 },
      fathers: [{ ...egg.fathers[0], nestConfigId: 1001071 }],
    })).toBe(false);
  });

  test('repeat patrol backfills a missing green flag but never flips an existing one', () => {
    const academyEgg: PatrolEgg = { ...egg, mother: { ...egg.mother!, nestConfigId: 1001072 } };
    const first = recordPatrolProducedEgg(emptyEggWorkflow(), task, produced, academyEgg, 1000);
    expect(first.eggs[0].greenNest).toBe(true);
    // 历史行（缺字段）→ 下一次巡查回填
    const legacy = { ...first, eggs: first.eggs.map(({ greenNest, ...rest }) => rest) };
    const backfilled = recordPatrolProducedEgg(legacy, task, produced, academyEgg, 2000);
    expect(backfilled.eggs[0].greenNest).toBe(true);
    // 用户手动取消（false）→ 不回填
    const optedOut = { ...first, eggs: [{ ...first.eggs[0], greenNest: false }] };
    expect(recordPatrolProducedEgg(optedOut, task, produced, academyEgg, 3000).eggs[0].greenNest).toBe(false);
  });

  test('ambiguous observations never create stock', () => {
    const next = recordPatrolProducedEgg(
      emptyEggWorkflow(),
      task,
      { ...produced, status: 'ambiguous' },
      egg,
      1000,
    );
    expect(next.eggs).toEqual([]);
  });

  test('repeat patrol preserves manual labels and occupied state', () => {
    const first = recordPatrolProducedEgg(emptyEggWorkflow(), task, produced, egg, 1000);
    first.eggs[0] = {
      ...first.eggs[0],
      nature: '固执',
      body: '大块头',
      voice: '婉转声',
      labelSource: 'manual',
      confidence: 'manual',
      status: 'reserved',
      listed: true,
    };

    const next = recordPatrolProducedEgg(first, task, produced, egg, 2000);
    expect(next.eggs[0]).toMatchObject({
      nature: '固执',
      body: '大块头',
      voice: '婉转声',
      labelSource: 'manual',
      confidence: 'manual',
      status: 'reserved',
      listed: true,
      lastConfirmedAt: 2000,
    });
  });
});

describe('recordIngestedHomeEggs', () => {
  const ingested = [{ egg, eggGameId: 3062 }];
  const index: EggLabelIndex = {
    bodySizeByGameId: new Map([[3062, { small: 50, big: 60 }], [3744, { small: 25, big: 35 }]]),
    natureNameById: new Map([[2, '固执'], [3, '胆小']]),
  };
  const labeledEgg: PatrolEgg = {
    ...egg,
    mother: { ...egg.mother!, weightKg: 60, natureId: 2, voiceDb: 100 },
    fathers: [{ ...egg.fathers[0], weightKg: 35, natureId: 2, voiceDb: 100 }],
  };

  test('a reported home egg becomes home stock with the shared id', () => {
    const { state } = recordIngestedHomeEggs(emptyEggWorkflow(), 'b', '293143', ingested, 1000);
    expect(state.eggs).toHaveLength(1);
    expect(state.eggs[0]).toMatchObject({
      id: JSON.stringify(['uid:293143', 'home', 'egg-1']),
      accountId: 'b',
      gameAccountKey: 'uid:293143',
      eggGameId: 3062,
      location: 'home',
      status: 'available',
      listed: false,
      provenance: 'self-bred',
      firstSeenAt: 1000,
      lastConfirmedAt: 1000,
    });
    expect(state.eggs[0].parents).toMatchObject({
      mother: { id: 'mother', gameId: 3062 },
      fathers: [{ id: 'father', gameId: 3744 }],
      confirmed: true,
    });
  });

  test('labels are inferred from parents (nature, body medal, voice)', () => {
    const { state, written } = recordIngestedHomeEggs(
      emptyEggWorkflow(), 'b', '293143', [{ egg: labeledEgg, eggGameId: 3062 }], 1000, index,
    );
    expect(written).toBe(1);
    expect(state.eggs[0]).toMatchObject({
      nature: '固执',
      body: '大块头',
      voice: '+100',
      confidence: 'system',
      labelSource: 'system',
    });
    expect(state.eggs[0].parents).toMatchObject({
      mother: { nature: '固执', body: '大块头', voice: '+100' },
      fathers: [{ nature: '固执', body: '大块头', voice: '+100' }],
    });
  });

  test('an existing unlabeled egg gets labels filled without a new record', () => {
    const first = recordIngestedHomeEggs(emptyEggWorkflow(), 'b', '293143', [{ egg: labeledEgg, eggGameId: 3062 }], 1000);
    expect(first.state.eggs[0].body).toBe('unknown');
    const later = recordIngestedHomeEggs(
      first.state, 'b', '293143', [{ egg: labeledEgg, eggGameId: 3062 }], 1000 + 60_000, index,
    );
    expect(later.written).toBe(0);
    expect(later.labeled).toBe(1);
    expect(later.state.eggs[0]).toMatchObject({ nature: '固执', body: '大块头', voice: '+100' });
  });

  test('academy nest parent gives its nature 100% even when the other parent differs', () => {
    const academyEgg: PatrolEgg = {
      ...labeledEgg,
      mother: { ...labeledEgg.mother!, natureId: 2, nestConfigId: 1001072 },
      fathers: [{ ...labeledEgg.fathers[0], natureId: 3, nestConfigId: 1001071 }],
    };
    const { state } = recordIngestedHomeEggs(
      emptyEggWorkflow(), 'b', '293143', [{ egg: academyEgg, eggGameId: 3062 }], 1000, index,
    );
    expect(state.eggs[0]).toMatchObject({ nature: '固执', body: '大块头', voice: '+100' });
    expect(state.eggs[0].parents).toMatchObject({
      mother: { nature: '固执', academy: true, nestName: '学院小窝' },
      fathers: [{ nature: '胆小', nestName: '普通小窝' }],
    });
  });

  test('ingested green nest flag follows any academy parent and backfills legacy rows', () => {
    const academyEgg: PatrolEgg = {
      ...labeledEgg,
      mother: { ...labeledEgg.mother!, nestConfigId: 1001072 },
      fathers: [{ ...labeledEgg.fathers[0], nestConfigId: 1001071 }],
    };
    const first = recordIngestedHomeEggs(emptyEggWorkflow(), 'b', '293143', [{ egg: academyEgg, eggGameId: 3062 }], 1000, index);
    expect(first.state.eggs[0]).toMatchObject({ nature: '固执', greenNest: true });
    // 反向：父本在学院小窝、母本普通小窝 → 仍算绿窝（学院小窝一个家园只有一个，双亲同在一个不可能出现）
    const fatherAcademy = { ...academyEgg, mother: { ...academyEgg.mother!, nestConfigId: 1001071 }, fathers: [{ ...academyEgg.fathers[0], nestConfigId: 1001072 }] };
    expect(recordIngestedHomeEggs(emptyEggWorkflow(), 'b', '293143', [{ egg: fatherAcademy, eggGameId: 3062 }], 1000, index)
      .state.eggs[0].greenNest).toBe(true);
    // 双亲都普通小窝 → 不许误标
    const ordinary = { ...academyEgg, mother: { ...academyEgg.mother!, nestConfigId: 1001071 } };
    expect(recordIngestedHomeEggs(emptyEggWorkflow(), 'b', '293143', [{ egg: ordinary, eggGameId: 3062 }], 1000, index)
      .state.eggs[0].greenNest).toBe(false);
    // 历史行（rc 入库早期没有 greenNest）→ 下一次上报回填
    const legacy = { ...first.state, eggs: first.state.eggs.map(({ greenNest, ...rest }) => rest) };
    const backfilled = recordIngestedHomeEggs(legacy, 'b', '293143', [{ egg: academyEgg, eggGameId: 3062 }], 1000 + 60 * 60_000, index);
    expect(backfilled.state.eggs[0].greenNest).toBe(true);
    // 用户手动取消过（false）→ 不回填
    const optedOut = { ...first.state, eggs: [{ ...first.state.eggs[0], greenNest: false }] };
    expect(recordIngestedHomeEggs(optedOut, 'b', '293143', [{ egg: academyEgg, eggGameId: 3062 }], 1000 + 60 * 60_000, index)
      .state.eggs[0].greenNest).toBe(false);
  });

  test('re-reporting the same egg within 30 minutes does not write', () => {
    const first = recordIngestedHomeEggs(emptyEggWorkflow(), 'b', '293143', ingested, 1000, index);
    const again = recordIngestedHomeEggs(first.state, 'b', '293143', ingested, 1000 + 60_000, index);
    expect(again.state).toBe(first.state);
    expect(again.written).toBe(0);
    expect(again.labeled).toBe(0);
  });

  test('re-reporting after 30 minutes only refreshes the confirm time', () => {
    const first = recordIngestedHomeEggs(emptyEggWorkflow(), 'b', '293143', ingested, 1000, index);
    const later = recordIngestedHomeEggs(first.state, 'b', '293143', ingested, 1000 + 31 * 60_000, index);
    expect(later.state.eggs).toHaveLength(1);
    expect(later.state.eggs[0].lastConfirmedAt).toBe(1000 + 31 * 60_000);
  });

  test('ingest never overrides manual labels or occupied state', () => {
    const first = recordIngestedHomeEggs(emptyEggWorkflow(), 'b', '293143', ingested, 1000, index);
    const manual: WorkflowEgg = {
      ...first.state.eggs[0],
      nature: '胆小',
      body: '小不点',
      voice: '+100',
      labelSource: 'manual',
      confidence: 'manual',
      status: 'reserved',
      listed: true,
    };
    const state = { ...first.state, eggs: [manual] };
    const later = recordIngestedHomeEggs(state, 'b', '293143', ingested, 1000 + 60 * 60_000, index);
    expect(later.state.eggs[0]).toMatchObject({
      nature: '胆小',
      body: '小不点',
      labelSource: 'manual',
      status: 'reserved',
      listed: true,
    });
    expect(later.labeled).toBe(0);
  });

  test('eggs without a known egg game id are skipped', () => {
    const { state } = recordIngestedHomeEggs(
      emptyEggWorkflow(), 'b', '293143', [{ egg, eggGameId: 0 }], 1000,
    );
    expect(state.eggs).toHaveLength(0);
  });

  test('several eggs in one report are all added', () => {
    const another: PatrolEgg = { ...egg, actorId: 'egg-2' };
    const { state } = recordIngestedHomeEggs(
      emptyEggWorkflow(), 'b', '293143',
      [{ egg, eggGameId: 3062 }, { egg: another, eggGameId: 3062 }], 1000,
    );
    expect(state.eggs).toHaveLength(2);
    expect(new Set(state.eggs.map(value => value.id)).size).toBe(2);
  });

  test('a home egg is never auto-listed even with weight height voice and obtained time', () => {
    const first = recordIngestedHomeEggs(emptyEggWorkflow(), 'b', '293143', ingested, 1000, index);
    const measured = { ...first.state.eggs[0], weightGrams: 2320, heightCm: 34, voice: '婉转声' as const,
      obtainedAt: '2026-11-17T22:31:00' };
    const later = recordIngestedHomeEggs({ ...first.state, eggs: [measured] }, 'b', '293143', ingested, 1000 + 60 * 60_000, index);
    expect(later.state.eggs[0]).toMatchObject({
      location: 'home', listed: false, weightGrams: 2320, heightCm: 34, voice: '婉转声',
      obtainedAt: '2026-11-17T22:31:00',
    });
  });

  test('a merged home row that already sits in the bag is auto-listed on ingest', () => {
    const first = recordIngestedHomeEggs(emptyEggWorkflow(), 'b', '293143', ingested, 1000, index);
    const merged = { ...first.state.eggs[0], location: 'bag' as const, weightGrams: 2320, heightCm: 34,
      voice: '婉转声' as const, obtainedAt: '2026-11-17T22:31:00' };
    const later = recordIngestedHomeEggs({ ...first.state, eggs: [merged] }, 'b', '293143', ingested, 1000 + 60 * 60_000, index);
    expect(later.state.eggs[0]).toMatchObject({ location: 'bag', listed: true });
  });

  test('mutation name maps 异色 to shiny and 炫彩 to special', () => {
    expect(mutationKindOf('普通')).toEqual({ kind: 'ordinary' });
    expect(mutationKindOf('')).toEqual({ kind: 'ordinary' });
    expect(mutationKindOf('异色')).toEqual({ kind: 'shiny', specialCategory: 'shiny' });
    expect(mutationKindOf('炫彩')).toEqual({ kind: 'special', specialCategory: 'special' });
  });
  test('ingest stores the mutation kind and upgrades an ordinary row', () => {
    const shiny: PatrolEgg = { ...egg, mutationName: '异色' };
    const first = recordIngestedHomeEggs(
      emptyEggWorkflow(), 'b', '293143', [{ egg: shiny, eggGameId: 3062 }], 1000,
    );
    expect(first.state.eggs[0]).toMatchObject({ kind: 'shiny', specialCategory: 'shiny' });

    const plain = recordIngestedHomeEggs(
      emptyEggWorkflow(), 'b', '293143', [{ egg, eggGameId: 3062 }], 1000,
    );
    const colorful = recordIngestedHomeEggs(
      plain.state, 'b', '293143', [{ egg: { ...egg, mutationName: '炫彩' }, eggGameId: 3062 }], 1000 + 60_000,
    );
    expect(colorful.state.eggs[0]).toMatchObject({ kind: 'special', specialCategory: 'special' });
  });
});

/**
 * 2026-12-06 口径（`docs/方案/家园蛋时间与新旧判定-2026-12-06.md`）：
 * 「首次巡查到」写一次不再改，「最近确认」每轮刷新；巡查发现位子空了写 `leftHomeAt`；
 * 空了之后同一只宠又生 → 另起一行（新蛋），旧行留作「已收走」的历史。
 */
describe('家园蛋的首次巡查到 / 离开家园 / 收了又生', () => {
  const T0 = 1_700_000_000_000;
  const after = (minutes: number) => T0 + minutes * 60_000;
  const baseId = JSON.stringify(['uid:293143', 'home', 'egg-1']);

  test('第一次巡查到就写 firstSeenAt，与 lastConfirmedAt 同一个时间', () => {
    const state = recordPatrolProducedEgg(emptyEggWorkflow(), task, produced, egg, after(0));
    expect(state.eggs).toHaveLength(1);
    expect(state.eggs[0]).toMatchObject({
      id: baseId,
      location: 'home',
      firstSeenAt: after(0),
      lastConfirmedAt: after(0),
    });
  });

  test('30 分钟后再巡查：firstSeenAt 不动，只刷新 lastConfirmedAt', () => {
    const first = recordPatrolProducedEgg(emptyEggWorkflow(), task, produced, egg, after(0));
    const later = recordPatrolProducedEgg(first, task, produced, egg, after(30));
    expect(later.eggs).toHaveLength(1);
    expect(later.eggs[0].firstSeenAt).toBe(after(0));
    expect(later.eggs[0].lastConfirmedAt).toBe(after(30));
  });

  test('升级前的旧行没有 firstSeenAt：首次确认时用旧 lastConfirmedAt 补一次，之后不再改', () => {
    const first = recordPatrolProducedEgg(emptyEggWorkflow(), task, produced, egg, after(0));
    const legacy = { ...first, eggs: first.eggs.map(({ firstSeenAt, ...rest }) => rest) };
    const backfilled = recordPatrolProducedEgg(legacy, task, produced, egg, after(30));
    expect(backfilled.eggs[0].firstSeenAt).toBe(after(0));
    expect(backfilled.eggs[0].lastConfirmedAt).toBe(after(30));
    const later = recordPatrolProducedEgg(backfilled, task, produced, egg, after(60));
    expect(later.eggs[0].firstSeenAt).toBe(after(0));
  });

  test('一次完整巡查里该位空了 → 写 leftHomeAt；还在的蛋不误标', () => {
    const first = recordPatrolProducedEgg(emptyEggWorkflow(), task, produced, egg, after(0));
    // 同一账号、同一个 uid：这一轮 scene 里没有 egg-1
    const gone = markDepartedHomeEggs(first, 'b', '293143', [], after(10));
    expect(gone.eggs[0].leftHomeAt).toBe(after(10));
    expect(gone.eggs[0].firstSeenAt).toBe(after(0));
    // 还在家园 → 不标；已标过的行不被刷新
    expect(markDepartedHomeEggs(gone, 'b', '293143', ['egg-1'], after(20))).toBe(gone);
    // 别的账号 / 别的游戏角色的蛋不参与这一轮判定
    const otherAccount = markDepartedHomeEggs(first, 'someone-else', '293143', [], after(10));
    expect(otherAccount).toBe(first);
  });

  test('空了之后再出现 → 新建一行，firstSeenAt 是新的，旧行保留 leftHomeAt', () => {
    let state = recordPatrolProducedEgg(emptyEggWorkflow(), task, produced, egg, after(0));
    state = markDepartedHomeEggs(state, 'b', '293143', [], after(10));
    const reborn = recordPatrolProducedEgg(state, task, produced, egg, after(40));
    expect(reborn.eggs).toHaveLength(2);
    const oldRow = reborn.eggs.find(value => value.id === baseId)!;
    const newRow = reborn.eggs.find(value => value.id !== baseId)!;
    expect(oldRow).toMatchObject({ firstSeenAt: after(0), lastConfirmedAt: after(0), leftHomeAt: after(10) });
    expect(newRow).toMatchObject({
      id: JSON.stringify(['uid:293143', 'home', 'egg-1', after(40)]),
      accountId: 'b',
      location: 'home',
      status: 'available',
      firstSeenAt: after(40),
      lastConfirmedAt: after(40),
    });
    // 下一轮同一位还在：只刷新新行，不再多建
    const again = recordPatrolProducedEgg(reborn, task, produced, egg, after(70));
    expect(again.eggs).toHaveLength(2);
    expect(again.eggs.find(value => value.id === newRow.id)?.lastConfirmedAt).toBe(after(70));
    expect(again.eggs.find(value => value.id === baseId)?.leftHomeAt).toBe(after(10));
  });

  test('已标「待认领」的家园行不算当前这颗：再出现时另起一行', () => {
    const first = recordPatrolProducedEgg(emptyEggWorkflow(), task, produced, egg, after(0));
    const pending = { ...first, eggs: first.eggs.map(value => ({ ...value, claimPending: true })) };
    const reborn = recordPatrolProducedEgg(pending, task, produced, egg, after(40));
    expect(reborn.eggs).toHaveLength(2);
    expect(reborn.eggs[0]).toMatchObject({ id: baseId, claimPending: true, firstSeenAt: after(0) });
    expect(reborn.eggs[1]).toMatchObject({ firstSeenAt: after(40), lastConfirmedAt: after(40) });
  });
});
