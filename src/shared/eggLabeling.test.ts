import { describe, expect, test } from 'vitest';
import type { EggParentInfo } from './eggMatching';
import { emptyEggWorkflow, type EggWorkflowState, type WorkflowEgg } from './eggWorkflow';
import type { BirthRecord } from './birthLog';
import {
  autoLabelEggs, batchLabelEggs, batchLabelScope, chuanwoOfParents, inferLabelsFromParents, labelEggManually,
  needsNoPendingLabel, pendingLabelEggIds,
} from './eggLabeling';

const parent = (id: string, over: Partial<EggParentInfo> = {}): EggParentInfo => ({
  id, gameId: 3062, name: '', nature: '', body: '', voice: '', ...over,
});

const parentsOf = (mother: EggParentInfo, fathers: EggParentInfo[]): BirthRecord['parents'] => ({ mother, fathers });

const recordOf = (id: string, over: Partial<BirthRecord> = {}): BirthRecord => ({
  id, accountId: 'a', gameAccountKey: 'uid:1', eggGameId: 3062, actorId: id, nestKey: 'nest-1',
  parents: parentsOf(
    parent('m', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 }),
    [parent('f', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 })],
  ),
  firstSeenAt: 1, lastConfirmedAt: 1, takenAt: 10, takenAtSource: 'patrol', takenAtApprox: true,
  ...over,
});

const eggOf = (id: string, over: Partial<WorkflowEgg> = {}): WorkflowEgg => ({
  id, accountId: 'a', gameAccountKey: 'uid:1', eggGameId: 3062, nature: '', body: 'unknown',
  voice: 'unknown', provenance: 'self-bred', confidence: 'unknown', status: 'available', listed: false,
  location: 'bag', labelSource: 'unknown', ...over,
});

const stateOf = (eggs: WorkflowEgg[], records: BirthRecord[] = []): EggWorkflowState => ({
  ...emptyEggWorkflow(), eggs, birthLog: records,
});

test('声音推算原因：父母无声音数据 / 档位不一致 / 无父母', () => {
  const noVoice = parentsOf(
    parent('m', { voice: 'unknown' }),
    [parent('f', { voice: 'unknown' })],
  );
  expect(inferLabelsFromParents(noVoice).voice).toBe('unknown');
  expect(inferLabelsFromParents(noVoice).voiceReason).toBe('no-voice-data');

  const mismatch = parentsOf(
    parent('m', { voice: '+100' }),
    [parent('f', { voice: '-100' })],
  );
  expect(inferLabelsFromParents(mismatch).voice).toBe('unknown');
  expect(inferLabelsFromParents(mismatch).voiceReason).toBe('voice-mismatch');

  expect(inferLabelsFromParents(undefined).voiceReason).toBe('no-parents');
});

describe('C. 自动标注', () => {
  test('AC-C1 同父母多颗：2 颗未标注蛋指向同一对父母 → 两颗一起自动标注', () => {
    const state = stateOf([eggOf('bag-1'), eggOf('bag-2')], [recordOf('r1'), recordOf('r2', { firstSeenAt: 5 })]);
    const result = autoLabelEggs(state, 'a', 'uid:1');
    expect(result.labeled).toBe(2);
    expect(result.pending).toBe(0);
    expect(result.state.eggs).toMatchObject([
      { nature: '平和', body: '大块头', voice: '+100', labelSource: 'system', parents: { mother: { id: 'm' } } },
      { nature: '平和', body: '大块头', voice: '+100', labelSource: 'system', parents: { mother: { id: 'm' } } },
    ]);
    // 「命中多条用最近未匹配的一条」：第一颗蛋先认领最近发现的记录。
    expect(result.state.eggs.find(egg => egg.id === 'bag-1')?.birthRecordId).toBe('r2');
    expect(result.state.eggs.find(egg => egg.id === 'bag-2')?.birthRecordId).toBe('r1');
    expect(result.state.birthLog?.every(record => record.matchedEggId)).toBe(true);
  });

  test('AC-C2 唯一命中：只可能来自一对父母且结论一致 → 自动标注', () => {
    const result = autoLabelEggs(stateOf([eggOf('bag-1')], [recordOf('r1')]), 'a', 'uid:1');
    expect(result.labeled).toBe(1);
    expect(result.state.eggs[0].labelSource).toBe('system');
  });

  test('AC-C3 命中不到：候选父母不同 → 留空并进待标注', () => {
    const records = [
      recordOf('r1'),
      recordOf('r2', { parents: parentsOf(
        parent('m', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 }),
        [parent('f2', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 })],
      ) }),
    ];
    const result = autoLabelEggs(stateOf([eggOf('bag-1'), eggOf('bag-2')], records), 'a', 'uid:1');
    expect(result.labeled).toBe(0);
    expect(result.pending).toBe(2);
    expect(result.state.eggs.every(egg => egg.labelSource === 'unknown')).toBe(true);
    expect(pendingLabelEggIds(result.state, 'a', 'uid:1').sort()).toEqual(['bag-1', 'bag-2']);
  });

  test('AC-C4 手动优先：手动标过的蛋，后续自动标注不覆盖', () => {
    const manual = eggOf('bag-1', { nature: '固执', body: '小不点', voice: '-100', labelSource: 'manual', confidence: 'manual' });
    const result = autoLabelEggs(stateOf([manual], [recordOf('r1')]), 'a', 'uid:1');
    expect(result.labeled).toBe(0);
    expect(result.state.eggs[0]).toMatchObject({ nature: '固执', body: '小不点', voice: '-100', labelSource: 'manual' });
  });

  test('AC-C5 声音来源：标注时按父母分贝算（100 + 96 → 98 → 婉转声）', () => {
    const record = recordOf('r1', { parents: parentsOf(
      parent('m', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 }),
      [parent('f', { nature: '平和', body: '大块头', voice: '婉转声', voiceDb: 96 })],
    ) });
    const result = autoLabelEggs(stateOf([eggOf('bag-1')], [record]), 'a', 'uid:1');
    expect(result.state.eggs[0]).toMatchObject({ nature: '平和', body: '大块头', voice: '婉转声' });
  });

  test('AC-C6 声音不参与候选：父母没有分贝也能靠性格/体型标注，声音留空', () => {
    const record = recordOf('r1', { parents: parentsOf(
      parent('m', { nature: '平和', body: '大块头' }),
      [parent('f', { nature: '平和', body: '大块头' })],
    ) });
    const result = autoLabelEggs(stateOf([eggOf('bag-1')], [record]), 'a', 'uid:1');
    expect(result.labeled).toBe(1);
    expect(result.state.eggs[0]).toMatchObject({ nature: '平和', body: '大块头', voice: 'unknown' });
  });

  test('AC-C6 声音不参与候选：蛋自带的声音与父母算出的不同，也照样标注', () => {
    const record = recordOf('r1', { parents: parentsOf(
      parent('m', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 }),
      [parent('f', { nature: '平和', body: '大块头', voice: '婉转声', voiceDb: 96 })],
    ) });
    const result = autoLabelEggs(stateOf([eggOf('bag-1', { voice: '-100' })], [record]), 'a', 'uid:1');
    expect(result.labeled).toBe(1);
    expect(result.state.eggs[0]).toMatchObject({ voice: '婉转声', labelSource: 'system' });
  });

  test('2026-12-18：系统标注缺奖牌进待标注；补全双奖牌仍缺父母不退出，补全父母后才退出', () => {
    // 这颗蛋系统标注过但体型/声音奖牌不齐（capture 给了非奖牌值），也没有生蛋记录候选。
    const medalShort = eggOf('medal-short', {
      nature: '平和', body: 'unknown', voice: 'unknown',
      labelSource: 'system', confidence: 'system',
    });
    const state = stateOf([medalShort]);
    expect(pendingLabelEggIds(state, 'a', 'uid:1')).toEqual(['medal-short']);

    const withoutParents = labelEggManually(state, 'a', 'medal-short', {
      nature: '平和', body: '大块头', voice: '婉转声',
    });
    expect(withoutParents.eggs[0]).toMatchObject({ labelSource: 'manual' });
    expect(pendingLabelEggIds(withoutParents, 'a', 'uid:1')).toEqual(['medal-short']);

    const labeled = labelEggManually(state, 'a', 'medal-short', {
      nature: '平和', body: '大块头', voice: '婉转声',
      parents: parentsOf(parent('m'), [parent('f')]),
    });
    expect(labeled.eggs[0]).toMatchObject({
      nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'manual',
    });
    expect(pendingLabelEggIds(labeled, 'a', 'uid:1')).toEqual([]);
  });
});

describe('E. 串窝与绿窝', () => {
  test('2026-12-18：特殊不进待标注；自产带父母但未标注/系统值不全都进待标注', () => {
    const records = [
      recordOf('special-candidate-1', {
        eggGameId: 9999,
        parents: parentsOf(parent('sm1', { nature: '平和' }), [parent('sf1', { nature: '平和' })]),
      }),
      recordOf('special-candidate-2', {
        eggGameId: 9999,
        parents: parentsOf(parent('sm2', { nature: '固执' }), [parent('sf2', { nature: '固执' })]),
      }),
    ];
    const state = stateOf([
      eggOf('special', { kind: 'special', eggGameId: 9999 }),
      eggOf('self-parent', {
        provenance: 'self-bred',
        eggGameId: 9999,
        parents: { mother: parent('m'), fathers: [], confirmed: false, stale: false },
      }),
      eggOf('self-noparent', { provenance: 'self-bred' }),
      eggOf('self-complete', {
        provenance: 'self-bred', eggGameId: 3063,
        nature: '平和', body: '大块头', voice: '婉转声',
        labelSource: 'system', confidence: 'system',
        parents: { mother: parent('m'), fathers: [], confirmed: false, stale: false },
      }),
      eggOf('plain', { nature: '平和', body: 'unknown', voice: 'unknown', labelSource: 'system', confidence: 'system' }),
    ], records);
    expect(pendingLabelEggIds(state, 'a', 'uid:1').sort()).toEqual(['plain', 'self-noparent', 'self-parent']);
  });

  test('RV-125：孵化中的蛋不进待标注 / 自动标注 / 批量标注作用域', () => {
    const complete = {
      nature: '平和', body: '大块头' as const, voice: '婉转声' as const,
      labelSource: 'system' as const, confidence: 'system' as const,
      parents: parentsOf(parent('m'), [parent('f')]),
    };
    const incubatingComplete = eggOf('incubating-complete', { ...complete, incubating: true });
    const incubatingOpen = eggOf('incubating-open', { incubating: true });
    const open = eggOf('open');
    const state = stateOf([incubatingComplete, incubatingOpen, open]);
    expect(needsNoPendingLabel(incubatingOpen)).toBe(true);
    expect(pendingLabelEggIds(state, 'a', 'uid:1')).toEqual(['open']);

    // 自动标注：孵化蛋即使有候选生蛋记录也不写值、不改标签。
    const auto = autoLabelEggs(stateOf([incubatingOpen], [recordOf('r1')]), 'a', 'uid:1');
    expect(auto.labeled).toBe(0);
    expect(auto.state.eggs[0]).toMatchObject({ labelSource: 'unknown', confidence: 'unknown' });

    // 批量标注：完整系统蛋可改，孵化蛋不进入 editable / skipped。
    const systemComplete = eggOf('system', complete);
    const scope = batchLabelScope(stateOf([incubatingComplete, systemComplete]), 'a', 'uid:1', 3062);
    expect(scope.editable).toEqual(['system']);
    expect(scope.skipped).toEqual({ labeled: 0, pending: 0 });
  });

  test('needsNoPendingLabel：只排除特殊蛋与自产+父母+完整标注；缺值/缺父母的系统蛋仍需待标注', () => {
    const parents = parentsOf(parent('m'), [parent('f')]);
    const base = eggOf('base', {
      provenance: 'self-bred', parents,
      nature: '平和', body: '大块头', voice: '婉转声',
      labelSource: 'system', confidence: 'system',
    });
    expect(needsNoPendingLabel(base)).toBe(true);
    expect(needsNoPendingLabel({ ...base, provenance: 'external' })).toBe(false);
    expect(needsNoPendingLabel({ ...base, kind: 'special' })).toBe(true);
    expect(needsNoPendingLabel({ ...base, labelSource: 'manual' })).toBe(true);
    expect(needsNoPendingLabel({ ...base, labelSource: 'unknown' })).toBe(false);
    expect(needsNoPendingLabel({ ...base, body: 'unknown' })).toBe(false);
    expect(needsNoPendingLabel({ ...base, voice: 'unknown' })).toBe(false);
    expect(needsNoPendingLabel({ ...base, parents: undefined })).toBe(false);
  });
  test('AC-E1 性格冲突：平和父 + 冷静父 + 平和母 → 打串窝', () => {
    const parents = parentsOf(
      parent('m', { nature: '平和' }),
      [parent('f1', { nature: '平和' }), parent('f2', { nature: '冷静' })],
    );
    expect(chuanwoOfParents(parents)).toBe(true);
    const result = autoLabelEggs(stateOf([eggOf('bag-1')], [recordOf('r1', { parents })]), 'a', 'uid:1');
    expect(result.chuanwo).toBe(1);
    expect(result.state.eggs[0]).toMatchObject({ chuanwo: true, labelSource: 'unknown' });
  });

  test('AC-E2 体型冲突也算：多亲本体型不一致 → 打串窝', () => {
    const parents = parentsOf(
      parent('m', { nature: '平和', body: '大块头' }),
      [parent('f1', { nature: '平和', body: '大块头' }), parent('f2', { nature: '平和', body: '小不点' })],
    );
    expect(chuanwoOfParents(parents)).toBe(true);
  });

  test('AC-E3 声音冲突也算：多亲本声音档位冲突 → 打串窝', () => {
    const parents = parentsOf(
      parent('m', { nature: '平和', body: '大块头', voice: '+100' }),
      [parent('f1', { nature: '平和', body: '大块头', voice: '+100' }),
        parent('f2', { nature: '平和', body: '大块头', voice: '-100' })],
    );
    expect(chuanwoOfParents(parents)).toBe(true);
  });

  test('AC-E4 一致不打标：多亲本但三项结论一致 → 不打串窝，可正常标注', () => {
    const parents = parentsOf(
      parent('m', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 }),
      [parent('f1', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 }),
        parent('f2', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 })],
    );
    expect(chuanwoOfParents(parents)).toBe(false);
    const result = autoLabelEggs(stateOf([eggOf('bag-1')], [recordOf('r1', { parents })]), 'a', 'uid:1');
    expect(result.labeled).toBe(1);
    expect(result.state.eggs[0].chuanwo).not.toBe(true);
  });

  test('AC-E5 单父本不打标：1 母 1 父、性格不同 → 不打串窝，只是标不全', () => {
    const parents = parentsOf(
      parent('m', { nature: '平和' }),
      [parent('f', { nature: '冷静' })],
    );
    expect(chuanwoOfParents(parents)).toBe(false);
  });

  test('多亲本但体型/声音缺失（unknown）不算冲突，不误标串窝', () => {
    const parents = parentsOf(
      parent('m', { nature: '平和', body: '大块头', voice: '+100' }),
      [parent('f1', { nature: '平和', body: 'unknown', voice: '+100' }),
        parent('f2', { nature: '平和', body: 'unknown', voice: '+100' })],
    );
    expect(chuanwoOfParents(parents)).toBe(false);
  });

  test('AC-E7/E8 串窝蛋可手动标注，标后串窝标记保留', () => {
    const state = stateOf([eggOf('bag-1', { chuanwo: true })]);
    const next = labelEggManually(state, 'a', 'bag-1', { nature: '固执', body: '大块头', voice: '+100' });
    expect(next.eggs[0]).toMatchObject({ nature: '固执', body: '大块头', voice: '+100', labelSource: 'manual', chuanwo: true });
  });

  test('AC-E9 绿窝降级：多亲本窝型不一致 → 子代记普窝', () => {
    const parents = parentsOf(
      parent('m', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 }),
      [parent('f1', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100, academy: true }),
        parent('f2', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 })],
    );
    const result = autoLabelEggs(stateOf([eggOf('bag-1')], [recordOf('r1', { parents })]), 'a', 'uid:1');
    expect(result.state.eggs[0].greenNest).toBe(false);
  });

  test('AC-E10 单亲本绿窝：1 母 1 父其中一只绿窝 → 仍算绿窝蛋', () => {
    const parents = parentsOf(
      parent('m', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100, academy: true }),
      [parent('f', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 })],
    );
    const result = autoLabelEggs(stateOf([eggOf('bag-1')], [recordOf('r1', { parents })]), 'a', 'uid:1');
    expect(result.state.eggs[0].greenNest).toBe(true);
  });
});

describe('H. 批量标注的作用域', () => {
  const labelInput = { eggGameId: 3062, nature: '固执', body: '大块头' as const, voice: '+100' as const };

  const baseState = (eggs: WorkflowEgg[], records: BirthRecord[]) => stateOf(eggs, records);
  const systemComplete = (id: string, over: Partial<WorkflowEgg> = {}): WorkflowEgg => eggOf(id, {
    nature: '平和', body: '大块头', voice: '婉转声',
    labelSource: 'system', confidence: 'system',
    parents: parentsOf(parent('m'), [parent('f')]),
    ...over,
  });

  test('2026-12-18：批量标注只改完整系统标注；待标注（未标注/系统不完整）与手动跳过；作用域=当前角色+同物种', () => {
    const state = baseState([
      eggOf('open'),
      systemComplete('system'),
      eggOf('system-incomplete', { nature: '平和', body: '大块头', voice: 'unknown', labelSource: 'system', confidence: 'system' }),
      eggOf('manual', { nature: '冷静', body: '小不点', voice: '-100', labelSource: 'manual', confidence: 'manual' }),
      eggOf('other-role', { gameAccountKey: 'uid:2' }),
      eggOf('other-species', { eggGameId: 3436 }),
    ], [recordOf('r1')]);
    const scope = batchLabelScope(state, 'a', 'uid:1', 3062);
    expect(scope.editable).toEqual(['system']);
    expect(scope.skipped).toEqual({ labeled: 1, pending: 2 });

    const result = batchLabelEggs(state, 'a', 'uid:1', labelInput);
    expect(result.changed).toBe(1);
    expect(result.skipped).toEqual({ labeled: 1, pending: 2 });
    expect(result.state.eggs.find(egg => egg.id === 'open')).toMatchObject({ labelSource: 'unknown' });
    expect(result.state.eggs.find(egg => egg.id === 'system')).toMatchObject({ nature: '固执', labelSource: 'manual' });
    expect(result.state.eggs.find(egg => egg.id === 'system-incomplete')).toMatchObject({ labelSource: 'system' });
    expect(result.state.eggs.find(egg => egg.id === 'manual')).toMatchObject({ nature: '冷静', labelSource: 'manual' });
    expect(result.state.eggs.find(egg => egg.id === 'other-role')).toMatchObject({ nature: '', labelSource: 'unknown' });
    expect(result.state.eggs.find(egg => egg.id === 'other-species')).toMatchObject({ nature: '', labelSource: 'unknown' });
  });

  test('AC-H3 在待标注列表里的蛋，批量标注跳过', () => {
    const records = [
      recordOf('r1'),
      recordOf('r2', { parents: parentsOf(
        parent('m', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 }),
        [parent('f2', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 })],
      ) }),
    ];
    const state = baseState([eggOf('pending-1'), eggOf('pending-2')], records);
    expect(pendingLabelEggIds(state, 'a', 'uid:1').sort()).toEqual(['pending-1', 'pending-2']);
    const scope = batchLabelScope(state, 'a', 'uid:1', 3062);
    expect(scope.editable).toEqual([]);
    expect(scope.skipped).toEqual({ labeled: 0, pending: 2 });
    const result = batchLabelEggs(state, 'a', 'uid:1', labelInput);
    expect(result.changed).toBe(0);
    expect(result.state.eggs.every(egg => egg.labelSource === 'unknown')).toBe(true);
  });

  test('AC-H5 绿窝不批量写：完整系统蛋批量后每颗蛋保留自己的绿窝标记', () => {
    const state = baseState([
      systemComplete('green', { greenNest: true }),
      systemComplete('plain'),
    ], [recordOf('r1')]);
    const result = batchLabelEggs(state, 'a', 'uid:1', labelInput);
    expect(result.changed).toBe(2);
    expect(result.state.eggs.find(egg => egg.id === 'green')?.greenNest).toBe(true);
    expect(result.state.eggs.find(egg => egg.id === 'plain')?.greenNest).toBeUndefined();
  });

  test('多选（2026-12-08）：传角色数组时批量标注跨角色合并，跳过其它角色', () => {
    const state = baseState([
      systemComplete('r1-open'),
      systemComplete('r2-open', { gameAccountKey: 'uid:2' }),
      systemComplete('r3-open', { gameAccountKey: 'uid:3' }),
      eggOf('r2-manual', { gameAccountKey: 'uid:2', nature: '冷静', labelSource: 'manual', confidence: 'manual' }),
    ], [recordOf('r1')]);
    const scope = batchLabelScope(state, 'a', ['uid:1', 'uid:2'], 3062);
    expect(scope.editable.sort()).toEqual(['r1-open', 'r2-open']);
    expect(scope.skipped).toEqual({ labeled: 1, pending: 0 });
    const result = batchLabelEggs(state, 'a', ['uid:1', 'uid:2'], labelInput);
    expect(result.changed).toBe(2);
    expect(result.state.eggs.find(egg => egg.id === 'r3-open')?.labelSource).toBe('system');
  });
});

describe('T-20261226-07 活动蛋不自动标注 + 旧误标自愈（2026-12-26 用户口径）', () => {
  const activityParents = parentsOf(
    parent('mother', { gameId: 3064, name: '耳翎瑰魅', nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 }),
    [parent('father', { gameId: 3062, name: '瑰眼仔', nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 })],
  );
  const activityEggOf = (id: string, over: Partial<WorkflowEgg> = {}): WorkflowEgg => eggOf(id, {
    eggGameId: 3062, kind: 'special', specialCategory: 'activity', provenance: 'unknown', ...over,
  });
  /** 旧规则误标后的礼包活动蛋：system 标注 + 亲本 + 推断值 + 自动 birthRecordId。 */
  const legacyLabeled = (id: string, over: Partial<WorkflowEgg> = {}): WorkflowEgg => activityEggOf(id, {
    nature: '平和', body: '大块头', voice: '+100', greenNest: true, chuanwo: true,
    parents: activityParents, labelSource: 'system', confidence: 'system', birthRecordId: 'r1', ...over,
  });
  const activityRecord = (over: Partial<BirthRecord> = {}): BirthRecord =>
    recordOf('r1', { parents: activityParents, ...over });

  test('S1 活动蛋（瑰眼仔，special/activity/unknown）+ 唯一同物种生蛋记录：不标不占，保持 unknown 无亲本', () => {
    const state = stateOf([activityEggOf('activity-1')], [activityRecord()]);
    const result = autoLabelEggs(state, 'a', 'uid:1');
    expect(result.labeled).toBe(0);
    expect(result.pending).toBe(0);
    expect(result.chuanwo).toBe(0);
    const egg = result.state.eggs.find(item => item.id === 'activity-1');
    expect(egg).toMatchObject({ labelSource: 'unknown', confidence: 'unknown', nature: '', body: 'unknown', voice: 'unknown' });
    expect(egg?.parents).toBeUndefined();
    expect(egg?.birthRecordId).toBeUndefined();
    expect(egg?.greenNest).toBeUndefined();
    expect(egg?.chuanwo).toBeUndefined();
    expect(result.state.birthLog?.[0].matchedEggId).toBeUndefined();
    // 特殊蛋不进待标注的既有口径不变。
    expect(pendingLabelEggIds(result.state, 'a', 'uid:1')).not.toContain('activity-1');
  });

  test('S0 没有生蛋记录时活动蛋保持原样（不误标）', () => {
    const state = stateOf([activityEggOf('activity-1')]);
    const result = autoLabelEggs(state, 'a', 'uid:1');
    expect(result.state).toBe(state);
    expect(result.labeled).toBe(0);
    expect(result.state.eggs[0].labelSource).toBe('unknown');
  });

  test('S2 同物种活动蛋 + 自产未标普通蛋 + 唯一记录：记录只标给自产普通蛋', () => {
    const state = stateOf([
      activityEggOf('activity-1'),
      eggOf('ordinary-1', { provenance: 'self-bred' }),
    ], [activityRecord()]);
    const result = autoLabelEggs(state, 'a', 'uid:1');
    expect(result.labeled).toBe(1);
    const activity = result.state.eggs.find(item => item.id === 'activity-1');
    expect(activity).toMatchObject({ labelSource: 'unknown', confidence: 'unknown', nature: '', body: 'unknown', voice: 'unknown' });
    expect(activity?.parents).toBeUndefined();
    expect(activity?.birthRecordId).toBeUndefined();
    const ordinary = result.state.eggs.find(item => item.id === 'ordinary-1');
    expect(ordinary).toMatchObject({
      labelSource: 'system', confidence: 'system', nature: '平和', body: '大块头', voice: '+100',
      birthRecordId: 'r1', parents: { mother: { id: 'mother' }, fathers: [{ id: 'father' }] },
    });
    expect(result.state.birthLog?.[0].matchedEggId).toBe('ordinary-1');
  });

  test('S2b 家园自产异色蛋（kind=shiny, self-bred）+ 唯一记录：正常自动标注，重跑也不被清', () => {
    const shiny = eggOf('shiny-home', { kind: 'shiny', specialCategory: 'shiny', provenance: 'self-bred' });
    const result = autoLabelEggs(stateOf([shiny], [activityRecord()]), 'a', 'uid:1');
    expect(result.labeled).toBe(1);
    expect(result.state.eggs[0]).toMatchObject({
      labelSource: 'system', confidence: 'system', nature: '平和', body: '大块头', voice: '+100',
      birthRecordId: 'r1', parents: { mother: { id: 'mother' }, fathers: [{ id: 'father' }] },
    });
    expect(result.state.birthLog?.[0].matchedEggId).toBe('shiny-home');
    const again = autoLabelEggs(result.state, 'a', 'uid:1');
    expect(again.state).toBe(result.state);
    expect(again.state.eggs[0]).toMatchObject({ labelSource: 'system', birthRecordId: 'r1' });
    expect(again.state.eggs[0].parents?.mother?.id).toBe('mother');
  });

  test('S2c 自产特殊蛋（无自身父母）同样不因 kind 被排除，可按唯一记录自动标注', () => {
    const openSpecial = eggOf('self-special-open', {
      kind: 'special', specialCategory: 'boss', provenance: 'self-bred',
    });
    const result = autoLabelEggs(stateOf([openSpecial], [activityRecord()]), 'a', 'uid:1');
    expect(result.labeled).toBe(1);
    expect(result.state.eggs[0]).toMatchObject({
      labelSource: 'system', confidence: 'system', birthRecordId: 'r1', nature: '平和', body: '大块头',
    });
  });

  test('S3 旧规则误标的活动蛋自愈：清自动字段、释放记录、幂等；external 旧误标同样自愈', () => {
    const state = stateOf([legacyLabeled('activity-1')], [activityRecord({ matchedEggId: 'activity-1' })]);
    const result = autoLabelEggs(state, 'a', 'uid:1');
    expect(result.labeled).toBe(0);
    expect(result.pending).toBe(0);
    const egg = result.state.eggs.find(item => item.id === 'activity-1');
    expect(egg).toMatchObject({ labelSource: 'unknown', confidence: 'unknown', nature: '', body: 'unknown', voice: 'unknown' });
    expect(egg?.parents).toBeUndefined();
    expect(egg?.birthRecordId).toBeUndefined();
    expect(egg?.greenNest).toBeUndefined();
    expect(egg?.chuanwo).toBeUndefined();
    expect(result.state.birthLog?.[0].matchedEggId).toBeUndefined();
    // 幂等：第二次没有任何变化。
    const again = autoLabelEggs(result.state, 'a', 'uid:1');
    expect(again.state).toBe(result.state);
    expect(again.labeled).toBe(0);
    expect(again.state.eggs[0]).toEqual(egg);

    const external = stateOf(
      [legacyLabeled('activity-ext', { provenance: 'external' })],
      [activityRecord({ matchedEggId: 'activity-ext' })],
    );
    const healed = autoLabelEggs(external, 'a', 'uid:1');
    expect(healed.state.eggs[0]).toMatchObject({ labelSource: 'unknown', confidence: 'unknown', nature: '', body: 'unknown', voice: 'unknown' });
    expect(healed.state.eggs[0].parents).toBeUndefined();
    expect(healed.state.eggs[0].birthRecordId).toBeUndefined();
    expect(healed.state.birthLog?.[0].matchedEggId).toBeUndefined();
  });

  test('S3b 旧误标活动蛋释放记录后，同物种自产普通蛋可在同一次自动标注里认领该记录', () => {
    const state = stateOf([
      legacyLabeled('activity-1'),
      eggOf('ordinary-1', { provenance: 'self-bred' }),
    ], [activityRecord({ matchedEggId: 'activity-1' })]);
    const result = autoLabelEggs(state, 'a', 'uid:1');
    expect(result.labeled).toBe(1);
    const activity = result.state.eggs.find(item => item.id === 'activity-1');
    expect(activity?.labelSource).toBe('unknown');
    expect(activity?.parents).toBeUndefined();
    expect(activity?.birthRecordId).toBeUndefined();
    const ordinary = result.state.eggs.find(item => item.id === 'ordinary-1');
    expect(ordinary).toMatchObject({ labelSource: 'system', confidence: 'system', birthRecordId: 'r1' });
    expect(ordinary?.parents?.mother?.id).toBe('mother');
    expect(result.state.birthLog?.[0].matchedEggId).toBe('ordinary-1');
  });

  test('S4 真正自产特殊/异色蛋保留：self-bred 带自身 parents、系统标注、birthRecordId 均不清', () => {
    const selfParents = parentsOf(
      parent('sm', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 }),
      [parent('sf', { nature: '平和', body: '大块头', voice: '+100', voiceDb: 100 })],
    );
    const selfSpecial = eggOf('self-special', {
      kind: 'special', specialCategory: 'special', provenance: 'self-bred',
      nature: '固执', body: '小不点', voice: '-100', greenNest: true, parents: selfParents,
      labelSource: 'system', confidence: 'system',
    });
    const selfShinyLabeled = eggOf('self-shiny-system', {
      kind: 'shiny', specialCategory: 'shiny', provenance: 'self-bred',
      nature: '平和', body: '大块头', voice: '+100', parents: selfParents,
      labelSource: 'system', confidence: 'system', birthRecordId: 'r-self',
    });
    const state = stateOf([selfSpecial, selfShinyLabeled], [
      recordOf('r-self', { parents: selfParents, matchedEggId: 'self-shiny-system' }),
    ]);
    const result = autoLabelEggs(state, 'a', 'uid:1');
    expect(result.state).toBe(state);
    expect(result.labeled).toBe(0);
    expect(result.state.eggs.find(item => item.id === 'self-special')).toEqual(selfSpecial);
    expect(result.state.eggs.find(item => item.id === 'self-shiny-system')).toEqual(selfShinyLabeled);
    expect(result.state.birthLog?.[0].matchedEggId).toBe('self-shiny-system');
  });

  test('S5 非家园来源的普通蛋（unknown / external）不自动标、不占记录', () => {
    const state = stateOf([
      eggOf('unknown-ordinary', { provenance: 'unknown' }),
      eggOf('external-ordinary', { provenance: 'external' }),
    ], [activityRecord()]);
    const result = autoLabelEggs(state, 'a', 'uid:1');
    expect(result.labeled).toBe(0);
    expect(result.pending).toBe(0);
    for (const id of ['unknown-ordinary', 'external-ordinary']) {
      const egg = result.state.eggs.find(item => item.id === id);
      expect(egg).toMatchObject({ labelSource: 'unknown', confidence: 'unknown', nature: '', body: 'unknown', voice: 'unknown' });
      expect(egg?.parents).toBeUndefined();
      expect(egg?.birthRecordId).toBeUndefined();
    }
    expect(result.state.birthLog?.[0].matchedEggId).toBeUndefined();
  });
});
