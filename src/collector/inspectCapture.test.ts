import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { captureFingerprint, inspectCaptureBytes, seasonEncounterOf } from './inspectCapture';

afterEach(() => vi.unstubAllGlobals());
describe('真实 PCAP 进度摘要', () => {
  test('复用解析器识别角色、精灵与仓库，缺少蛋仓时不能暗示已经收齐', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const result = await inspectCaptureBytes(new Uint8Array(readFileSync('src/pcap/__fixtures__/synthetic-capture.pcap')));
    expect(result.hasProfile).toBe(true);
    expect(result.records).toBe(1);
    expect(result.boxes).toBe(1);
    expect(result.hasEggInventory).toBe(false);
    expect(result.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });
  test('同一内容重复到达不改变指纹，字段值改变则必须改变', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const first = { records: [{ instance_id: 1, int_fields: { 9: [3] }, occurrences: 1, raw_source: { lastPacket: 10 } }] };
    const repeat = { records: [{ raw_source: { lastPacket: 20 }, occurrences: 2, int_fields: { 9: [3] }, instance_id: 1 }] };
    const changed = { records: [{ instance_id: 1, int_fields: { 9: [4] }, occurrences: 2 }] };
    expect(await captureFingerprint(first)).toBe(await captureFingerprint(repeat));
    expect(await captureFingerprint(first)).not.toBe(await captureFingerprint(changed));
  });
  test('蛋仓数量不变但孵化内容变化必须改变指纹', async () => {
    vi.stubGlobal('crypto', webcrypto);
    expect(await captureFingerprint({ eggInventory: { eggs: [{ instanceId: 1, nature: 3 }] } }))
      .not.toBe(await captureFingerprint({ eggInventory: { eggs: [{ instanceId: 1, nature: 4 }] } }));
  });
});

/**
 * AC-55（2026-11-29 用户实机反馈）：悬浮窗战斗卡上的体重百分位也在这条链上。
 *
 * petId 3209 小翼龙：体重 25.1~36.5kg（小不点阈值 25.328、大块头阈值 36.272），
 * 身高 0.61~0.87m（阈值 0.6152 / 0.8648）。
 * 旧实现拿阈值当区间端点 → 25.33kg 算成 ≈0%（还被 ≥98/≤2 高亮成小不点）。
 */
describe('AC-55 战斗卡：体重百分位用真实区间、体型牌按真实阈值', () => {
  const encounterOf = (weight: number, height: number) => seasonEncounterOf({
    formId: 1646, guardName: '龙棋士', unitId: 3209, level: 42, natureId: 23,
    natureConfirmed: true, genderId: 1, height, weight, bloodId: 24, voiceDb: 0,
  })!;

  test('25.33kg 小翼龙 → 2%（不是 0%），且不判小不点', () => {
    const encounter = encounterOf(25330, 61);
    expect(encounter.rewardPetId).toBe(3209);
    // 真实区间分母：(25.33 − 25.1) / (36.5 − 25.1) ≈ 2.02% → 四舍五入 2%；旧口径是 0%。
    expect(encounter.weightPct).toBe(2);
    expect(encounter.bodyKinds).toEqual([]);
  });

  test('25.32kg + 身高到底（0.61m）才是小不点', () => {
    const encounter = encounterOf(25320, 61);
    expect(encounter.weightPct).toBe(2);
    expect(encounter.bodyKinds).toEqual(['small']);
  });

  test('36.28kg + 身高到顶（0.87m）才是大块头，36.27kg 不是', () => {
    expect(encounterOf(36280, 87).bodyKinds).toEqual(['big']);
    expect(encounterOf(36270, 87).bodyKinds).toEqual([]);
  });

  test('体重到底但身高正常 → 不算小不点（必须两维同时）', () => {
    expect(encounterOf(25320, 70).bodyKinds).toEqual([]);
  });

  test('field 45 变异位掩码与 bloodId=24 奇异血脉映射到 mutation 与 kinds', () => {
    const shiny = seasonEncounterOf({
      formId: 1662, guardName: '美好的记忆', unitId: 3070, level: 43, natureId: 2,
      natureConfirmed: true, genderId: 1, height: 79, weight: 15745, bloodId: 0, voiceDb: 0, mutation: 1,
    })!;
    expect(shiny.mutation).toBe(1);
    expect(shiny.kinds).toEqual(['shiny']);

    const polluted = seasonEncounterOf({
      formId: 1659, guardName: '酸涩的记忆', unitId: 3209, level: 42, natureId: 23,
      natureConfirmed: true, genderId: 2, height: 87, weight: 36280, bloodId: 0, voiceDb: 98, mutation: 32,
    })!;
    expect(polluted.mutation).toBe(32);
    expect(polluted.kinds).toEqual(['pollution', 'big', 'high']);

    const exotic = seasonEncounterOf({
      formId: 1660, guardName: '奇妙的记忆', unitId: 3070, level: 41, natureId: 10,
      natureConfirmed: true, genderId: 1, height: 81, weight: 15865, bloodId: 24, voiceDb: 59, mutation: 0,
    })!;
    expect(exotic.kinds).toEqual(['exotic']);

    const colorful = seasonEncounterOf({
      formId: 1662, guardName: '美好的记忆', unitId: 3209, level: 42, natureId: 23,
      natureConfirmed: true, genderId: 1, height: 70, weight: 30000, bloodId: 0, voiceDb: -97, mutation: 8,
    })!;
    expect(colorful.kinds).toEqual(['colorful', 'low']);
  });
});
