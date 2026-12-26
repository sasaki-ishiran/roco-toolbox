import { describe, expect, test } from 'vitest';
import { emptyEggWorkflow, type EggWorkflowState, type WorkflowEgg } from './eggWorkflow';
import { applyBagSnapshot, applyCaptureSnapshot, batchListEggs, listBlockedReason, type BagSnapshot } from './eggStore';

const eggOf = (id: string, over: Partial<WorkflowEgg> = {}): WorkflowEgg => ({
  id,
  accountId: 'a',
  gameAccountKey: 'uid:1',
  eggGameId: 3062,
  nature: '',
  body: 'unknown',
  voice: 'unknown',
  provenance: 'unknown',
  confidence: 'unknown',
  status: 'available',
  listed: false,
  location: 'bag',
  labelSource: 'unknown',
  ...over,
});

const stateOf = (eggs: WorkflowEgg[], extra: Partial<EggWorkflowState> = {}): EggWorkflowState => ({
  ...emptyEggWorkflow(),
  eggs,
  ...extra,
});

const snapshotOf = (eggs: BagSnapshot['eggs'], over: Partial<BagSnapshot> = {}): BagSnapshot => ({
  gameAccountKey: 'uid:1',
  capturedAt: 1000,
  complete: true,
  eggs,
  ...over,
});

describe('A. 蛋仓 = 背包快照', () => {
  test('AC-A1/A2 采集成功整体替换：上次 5 颗、这次 3 颗 → 蛋仓只剩 3 颗', () => {
    const before = stateOf(['1', '2', '3', '4', '5'].map(id => eggOf(id)));
    const result = applyBagSnapshot(before, 'a', snapshotOf([
      { id: '1', eggGameId: 3062 },
      { id: '2', eggGameId: 3062 },
      { id: '3', eggGameId: 3062 },
    ]));
    expect(result.replaced).toBe(true);
    expect(result.stale).toBe(false);
    expect(result.count).toBe(3);
    expect(result.state.eggs.map(egg => egg.id)).toEqual(['1', '2', '3']);
    expect(result.state.eggs.every(egg => egg.location === 'bag')).toBe(true);
  });

  test('AC-A2 上次有这次没：不在本次快照里的蛋直接消失，不保留历史', () => {
    const before = stateOf([eggOf('gone'), eggOf('kept')]);
    const result = applyBagSnapshot(before, 'a', snapshotOf([{ id: 'kept', eggGameId: 3062 }]));
    expect(result.state.eggs.map(egg => egg.id)).toEqual(['kept']);
  });

  test('AC-A3 新蛋出现：属性以本次采集为准', () => {
    const result = applyBagSnapshot(stateOf([]), 'a', snapshotOf([{
      id: 'fresh', eggGameId: 3436, nature: '固执', body: '大块头', voice: '婉转声',
      heightCm: 33, weightGrams: 2300, obtainedAt: '2026-12-06T10:00:00Z',
    }]));
    expect(result.state.eggs[0]).toMatchObject({
      id: 'fresh', eggGameId: 3436, nature: '固执', body: '大块头', voice: '婉转声',
      heightCm: 33, weightGrams: 2300, obtainedAt: '2026-12-06T10:00:00Z',
    });
  });

  test('AC-A4 采集不完整：不覆盖，并置「数据可能过期」；下次完整采集清标记', () => {
    const before = stateOf([eggOf('1'), eggOf('2')]);
    const stale = applyBagSnapshot(before, 'a', snapshotOf([{ id: '9', eggGameId: 3062 }], { complete: false }));
    expect(stale.replaced).toBe(false);
    expect(stale.stale).toBe(true);
    expect(stale.state.eggs.map(egg => egg.id)).toEqual(['1', '2']);
    expect(stale.state.bagSnapshotStale).toMatchObject({ at: 1000, reason: 'incomplete' });

    const unresolved = applyBagSnapshot(stale.state, 'a', snapshotOf([{ id: '9', eggGameId: 3062 }], { unresolvedCount: 1 }));
    expect(unresolved.replaced).toBe(false);
    expect(unresolved.state.eggs.map(egg => egg.id)).toEqual(['1', '2']);
    expect(unresolved.state.bagSnapshotStale).toBeDefined();

    const fresh = applyBagSnapshot(stale.state, 'a', snapshotOf([{ id: '9', eggGameId: 3062 }]));
    expect(fresh.replaced).toBe(true);
    expect(fresh.state.bagSnapshotStale).toBeUndefined();
    expect(fresh.state.eggs.map(egg => egg.id)).toEqual(['9']);
  });

  test('AC-A5 获得时间：采集给就写，没给/坏值就空着，不猜', () => {
    const result = applyBagSnapshot(stateOf([]), 'a', snapshotOf([
      { id: 'with-time', eggGameId: 3062, obtainedAt: '2026-12-06T10:00:00Z' },
      { id: 'no-time', eggGameId: 3062 },
      { id: 'bad-time', eggGameId: 3062, obtainedAt: '不是时间' },
    ]));
    const byId = new Map(result.state.eggs.map(egg => [egg.id, egg]));
    expect(byId.get('with-time')?.obtainedAt).toBe('2026-12-06T10:00:00Z');
    expect(byId.get('no-time')?.obtainedAt).toBeUndefined();
    expect(byId.get('bad-time')?.obtainedAt).toBeUndefined();
  });

  test('AC-A8 家园蛋不进蛋仓：完整背包快照会替掉巡查写进来的家园蛋', () => {
    const before = stateOf([
      eggOf('bag-1'),
      eggOf('home-1', { location: 'home', firstSeenAt: 10, lastConfirmedAt: 10 }),
    ]);
    const result = applyBagSnapshot(before, 'a', snapshotOf([{ id: 'bag-1', eggGameId: 3062 }]));
    expect(result.state.eggs.map(egg => egg.id)).toEqual(['bag-1']);
    expect(result.state.eggs.some(egg => egg.location === 'home')).toBe(false);
  });

  test('只替换当前账号 + 当前角色的蛋，其他角色/账号不动', () => {
    const before = stateOf([
      eggOf('mine'),
      eggOf('other-role', { gameAccountKey: 'uid:2' }),
      eggOf('other-account', { accountId: 'b' }),
    ]);
    const result = applyBagSnapshot(before, 'a', snapshotOf([{ id: 'mine', eggGameId: 3062 }]));
    expect(result.state.eggs.map(egg => egg.id).sort()).toEqual(['mine', 'other-account', 'other-role']);
  });

  test('采集不覆盖用户的手动标注', () => {
    const before = stateOf([eggOf('1', { nature: '固执', body: '大块头', voice: '+100', labelSource: 'manual', confidence: 'manual' })]);
    const result = applyBagSnapshot(before, 'a', snapshotOf([{ id: '1', eggGameId: 3062 }]));
    expect(result.state.eggs[0]).toMatchObject({ nature: '固执', body: '大块头', voice: '+100', labelSource: 'manual' });
  });
});

describe('K. 挂出与红点（数据层）', () => {
  test('AC-K1 新采集的蛋不会被自动挂出', () => {
    const result = applyBagSnapshot(stateOf([]), 'a', snapshotOf([{
      id: 'fresh', eggGameId: 3062, nature: '固执', body: '大块头', voice: '+100',
      heightCm: 33, weightGrams: 2300, obtainedAt: '2026-12-06T10:00:00Z',
    }]));
    expect(result.state.eggs[0].listed).toBe(false);
    expect(result.state.eggs[0].autoListEligible).not.toBe(true);
  });

  test('AC-K2/K3 批量挂出：只挑「非串窝 + 双奖牌 + 已标注」，其余给原因', () => {
    const good = { nature: '固执', body: '大块头' as const, voice: '+100' as const, labelSource: 'manual' as const };
    const state = stateOf([
      eggOf('manual-good', { ...good, confidence: 'manual' }),
      eggOf('system-good', { nature: '平和', body: '小不点', voice: '婉转声', labelSource: 'system', confidence: 'system' }),
      eggOf('chuanwo', { ...good, chuanwo: true }),
      eggOf('no-medal', { ...good, body: 'unknown', voice: 'unknown' }),
      eggOf('unlabeled'),
      eggOf('other-role', { ...good, gameAccountKey: 'uid:2' }),
    ]);
    const result = batchListEggs(state, 'a', 'uid:1');
    expect(result.listed.sort()).toEqual(['manual-good', 'system-good']);
    expect(result.skipped).toMatchObject({ chuanwo: 1, medal: 1, unlabeled: 1 });
    expect(result.state.eggs.find(egg => egg.id === 'manual-good')?.listed).toBe(true);
    expect(result.state.eggs.find(egg => egg.id === 'other-role')?.listed).toBe(false);
  });

  test('RV-125：孵化中的蛋不可流通/不可挂出；批量挂出跳过且计数 unavailable；快照不恢复 listed', () => {
    const good = { nature: '平和', body: '大块头' as const, voice: '婉转声' as const, labelSource: 'manual' as const, confidence: 'manual' as const };
    const incubating = eggOf('incubating', { ...good, incubating: true });
    expect(listBlockedReason(incubating)).toBe('unavailable');

    const state = stateOf([eggOf('normal', good), incubating]);
    const result = batchListEggs(state, 'a', 'uid:1');
    expect(result.listed).toEqual(['normal']);
    expect(result.skipped.unavailable).toBe(1);
    expect(result.state.eggs.find(egg => egg.id === 'normal')?.listed).toBe(true);
    expect(result.state.eggs.find(egg => egg.id === 'incubating')?.listed).toBe(false);

    const before = stateOf([eggOf('was-listed', { ...good, listed: true })]);
    const snap = applyBagSnapshot(before, 'a', snapshotOf([{
      id: 'was-listed', eggGameId: 3062, incubating: true, nature: '平和', body: '大块头', voice: '婉转声',
    }]));
    expect(snap.state.eggs[0]).toMatchObject({ incubating: true, listed: false });
  });

  test('AC-K2/K3 多选（2026-12-08）：传角色数组时批量挂出跨角色合并', () => {
    const good = { nature: '固执', body: '大块头' as const, voice: '+100' as const, labelSource: 'manual' as const };
    const state = stateOf([
      eggOf('r1-good', { ...good }),
      eggOf('r2-good', { ...good, gameAccountKey: 'uid:2' }),
      eggOf('r3-good', { ...good, gameAccountKey: 'uid:3' }),
      eggOf('r2-unlabeled', { gameAccountKey: 'uid:2' }),
    ]);
    const result = batchListEggs(state, 'a', ['uid:1', 'uid:2']);
    expect(result.listed.sort()).toEqual(['r1-good', 'r2-good']);
    expect(result.skipped).toMatchObject({ unlabeled: 1 });
    expect(result.state.eggs.find(egg => egg.id === 'r3-good')?.listed).toBe(false);
  });
});

describe('采集 → 回填 → 自动标注 串起来', () => {
  test('采集成功后同时完成取蛋时间回填与自动标注', () => {
    const state = stateOf([eggOf('old')], {
      birthLog: [{
        id: 'r1', accountId: 'a', gameAccountKey: 'uid:1', eggGameId: 3062, actorId: 'egg-1', nestKey: 'nest-1',
        parents: {
          mother: { id: 'm', gameId: 3062, name: '', nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 },
          fathers: [{ id: 'f', gameId: 3062, name: '', nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 }],
        },
        firstSeenAt: 1, lastConfirmedAt: 1, takenAt: 2, takenAtSource: 'patrol', takenAtApprox: true,
      }],
    });
    const result = applyCaptureSnapshot(state, 'a', snapshotOf([
      { id: 'bag-1', eggGameId: 3062, provenance: 'self-bred', obtainedAt: '2026-12-06T10:00:00Z' },
    ]));
    expect(result.replaced).toBe(true);
    expect(result.backfilled).toBe(1);
    expect(result.autoLabeled).toBe(1);
    expect(result.state.birthLog?.[0]).toMatchObject({ takenAt: Date.parse('2026-12-06T10:00:00Z'), takenAtSource: 'capture' });
    expect(result.state.eggs[0]).toMatchObject({
      nature: '平和', body: '大块头', voice: '+100', labelSource: 'system',
    });
  });

  test('T-20261226-07 采集快照路径：旧规则误标的活动蛋随自动标注自愈并释放记录', () => {
    const parents = {
      mother: { id: 'm', gameId: 3062, name: '', nature: '平和', body: '大块头' as const, voice: '+100' as const, voiceDb: 100 },
      fathers: [{ id: 'f', gameId: 3062, name: '', nature: '平和', body: '大块头' as const, voice: '+100' as const, voiceDb: 100 }],
    };
    const state = stateOf([eggOf('activity-1', {
      kind: 'special', specialCategory: 'activity', provenance: 'unknown',
      nature: '平和', body: '大块头', voice: '+100', greenNest: true, parents,
      labelSource: 'system', confidence: 'system', birthRecordId: 'r-activity',
    })], {
      birthLog: [{
        id: 'r-activity', accountId: 'a', gameAccountKey: 'uid:1', eggGameId: 3062,
        actorId: 'egg-1', nestKey: 'nest-1', parents,
        firstSeenAt: 1, lastConfirmedAt: 1, takenAt: 2, takenAtSource: 'patrol', takenAtApprox: true,
        matchedEggId: 'activity-1',
      }],
    });
    const result = applyCaptureSnapshot(state, 'a', snapshotOf([
      { id: 'activity-1', eggGameId: 3062, kind: 'special', specialCategory: 'activity', provenance: 'unknown' },
    ]));
    expect(result.replaced).toBe(true);
    expect(result.autoLabeled).toBe(0);
    expect(result.state.eggs[0]).toMatchObject({
      labelSource: 'unknown', confidence: 'unknown', nature: '', body: 'unknown', voice: 'unknown',
    });
    expect(result.state.eggs[0].parents).toBeUndefined();
    expect(result.state.eggs[0].birthRecordId).toBeUndefined();
    expect(result.state.eggs[0].greenNest).toBeUndefined();
    expect(result.state.birthLog?.[0].matchedEggId).toBeUndefined();
  });
});
