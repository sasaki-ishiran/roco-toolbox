import { describe, expect, test } from 'vitest';
import type { EggParentInfo } from './eggMatching';
import { emptyEggWorkflow, type EggWorkflowState, type WorkflowEgg } from './eggWorkflow';
import type { BirthRecord } from './birthLog';
import {
  autoLabelEggs, batchLabelEggs, batchLabelScope, chuanwoOfParents, inferLabelsFromParents, labelEggManually,
  pendingLabelEggIds,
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
  voice: 'unknown', provenance: 'unknown', confidence: 'unknown', status: 'available', listed: false,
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

  test('2026-12-09：奖牌不齐且没有候选记录的蛋进待标注，手动标注后退出待标注', () => {
    // 这颗蛋系统标注过但体型/声音奖牌不齐（capture 给了非奖牌值），也没有生蛋记录候选。
    const medalShort = eggOf('medal-short', {
      nature: '平和', body: 'unknown', voice: 'unknown',
      labelSource: 'system', confidence: 'system',
    });
    const state = stateOf([medalShort]);
    expect(pendingLabelEggIds(state, 'a', 'uid:1')).toEqual(['medal-short']);

    const labeled = labelEggManually(state, 'a', 'medal-short', {
      nature: '平和', body: '大块头', voice: '婉转声',
    });
    expect(labeled.eggs[0]).toMatchObject({
      nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'manual',
    });
    expect(pendingLabelEggIds(labeled, 'a', 'uid:1')).toEqual([]);
  });
});

describe('E. 串窝与绿窝', () => {
  test('2026-12-12：特殊蛋与自产带亲本的蛋不进待标注', () => {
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
      eggOf('plain', { nature: '平和', body: 'unknown', voice: 'unknown', labelSource: 'system', confidence: 'system' }),
    ], records);
    expect(pendingLabelEggIds(state, 'a', 'uid:1')).toEqual(['plain']);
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

  test('AC-H1/H2/H4/H6 只改未标注与系统标注；跳过手动；作用域=当前角色+同物种', () => {
    const state = baseState([
      eggOf('open'),
      eggOf('system', { nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'system', confidence: 'system' }),
      eggOf('manual', { nature: '冷静', body: '小不点', voice: '-100', labelSource: 'manual', confidence: 'manual' }),
      eggOf('other-role', { gameAccountKey: 'uid:2' }),
      eggOf('other-species', { eggGameId: 3436 }),
    ], [recordOf('r1')]);
    const scope = batchLabelScope(state, 'a', 'uid:1', 3062);
    expect(scope.editable.sort()).toEqual(['open', 'system']);
    expect(scope.skipped).toEqual({ labeled: 1, pending: 0 });

    const result = batchLabelEggs(state, 'a', 'uid:1', labelInput);
    expect(result.changed).toBe(2);
    expect(result.skipped).toEqual({ labeled: 1, pending: 0 });
    expect(result.state.eggs.find(egg => egg.id === 'open')).toMatchObject({ nature: '固执', labelSource: 'manual' });
    expect(result.state.eggs.find(egg => egg.id === 'system')).toMatchObject({ nature: '固执', labelSource: 'manual' });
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

  test('AC-H5 绿窝不批量写：批量后每颗蛋保留自己的绿窝标记', () => {
    const state = baseState([
      eggOf('green', { greenNest: true }),
      eggOf('plain'),
    ], [recordOf('r1')]);
    const result = batchLabelEggs(state, 'a', 'uid:1', labelInput);
    expect(result.changed).toBe(2);
    expect(result.state.eggs.find(egg => egg.id === 'green')?.greenNest).toBe(true);
    expect(result.state.eggs.find(egg => egg.id === 'plain')?.greenNest).toBeUndefined();
  });

  test('多选（2026-12-08）：传角色数组时批量标注跨角色合并，跳过其它角色', () => {
    const state = baseState([
      eggOf('r1-open'),
      eggOf('r2-open', { gameAccountKey: 'uid:2' }),
      eggOf('r3-open', { gameAccountKey: 'uid:3' }),
      eggOf('r2-manual', { gameAccountKey: 'uid:2', nature: '冷静', labelSource: 'manual', confidence: 'manual' }),
    ], [recordOf('r1')]);
    const scope = batchLabelScope(state, 'a', ['uid:1', 'uid:2'], 3062);
    expect(scope.editable.sort()).toEqual(['r1-open', 'r2-open']);
    expect(scope.skipped).toEqual({ labeled: 1, pending: 0 });
    const result = batchLabelEggs(state, 'a', ['uid:1', 'uid:2'], labelInput);
    expect(result.changed).toBe(2);
    expect(result.state.eggs.find(egg => egg.id === 'r3-open')?.labelSource).toBe('unknown');
  });
});
