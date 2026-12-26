import { describe, expect, test } from 'vitest';
import type { AccountSnapshot } from './parseBackup';
import { mergeRemoteHomePairs } from './homeRemote';
import type { PatrolParent } from '../shared/eggPatrol';
import type { RemoteHomePairs } from '../shared/homePairs';
import type { OwnedPet } from './types';

const parent = (
  petId: string,
  speciesGameId: number,
  overrides: Partial<PatrolParent> = {},
): PatrolParent => ({
  petId,
  nestId: `nest-${petId}`,
  speciesGameId,
  natureId: 2,
  voiceDb: 100,
  weightKg: 1.389,
  heightCm: 120,
  nestConfigId: 1001072,
  ...overrides,
});

const remoteHome = (overrides: Partial<RemoteHomePairs> = {}): RemoteHomePairs => ({
  uid: '151910',
  accountName: '测试甲',
  capturedAt: '2026-12-19T12:00:00.000Z',
  source: 'rc-ingest',
  pairs: [{
    mother: parent('rc-mother', 3810),
    fathers: [parent('rc-father', 3215, { nestConfigId: 1001071 })],
  }],
  sceneEggs: [{ actorId: 'egg-rc', furnitureGuid: 'nest-rc-mother', npcConfigId: null }],
  ...overrides,
});

const localSnapshot = (capturedAt: string, overrides: Partial<AccountSnapshot> = {}): AccountSnapshot => ({
  accountName: '测试甲',
  gameId: 151910,
  accountKey: 'uid:151910',
  exportedAt: capturedAt,
  importedAt: capturedAt,
  pets: [],
  eggs: [],
  home: {
    schemaVersion: 1,
    gameId: '151910',
    capturedAt,
    homeLevel: 2,
    roomLevel: 3,
    residents: [],
    nests: [],
    layEggCouples: [{ femaleActorId: 'local-mother', maleActorIds: ['local-father'] }],
    sceneEggs: [],
    couplesStale: false,
    snapshotKind: 'full',
  },
  ...overrides,
});

const localPet: OwnedPet = {
  gameId: 3810,
  name: '本机母本',
  captureId: 'capture_151910_500',
  gender: '母',
  nature: '固执',
  voiceDb: 100,
  medalBody: '大块头',
  isShiny: false,
  account: '测试甲',
};

describe('Home 两路来源合并（本机抓包 + 服务端 rc/巡查配窝）', () => {
  test('服务端更新且有效：用服务端配窝/住户/时间/来源，本机背包保留并补合成亲本', () => {
    const local = localSnapshot('2026-12-19T11:00:00.000Z', { pets: [localPet] });
    const merged = mergeRemoteHomePairs([local], [remoteHome()]);
    expect(merged).toHaveLength(1);
    const home = merged[0].home!;
    expect(home.capturedAt).toBe('2026-12-19T12:00:00.000Z');
    expect(home.source).toBe('rc-ingest');
    expect(home.layEggCouples).toEqual([
      { femaleActorId: 'rc-mother', maleActorIds: ['rc-father'] },
    ]);
    expect(home.residents.map((resident) => resident.actorId)).toEqual(['rc-mother', 'rc-father']);
    expect(home.residents[0]).toMatchObject({
      gender: '母',
      baseId: '3810',
      nature: '固执',
      nest: { nestType: 'academy', configId: 1001072 },
    });
    expect(home.nests.some((nest) => nest.nestType === 'academy')).toBe(true);
    expect(home.sceneEggs).toHaveLength(1);
    expect(home.homeLevel).toBe(2);
    expect(home.roomLevel).toBe(3);

    // 本机背包记录不被覆盖；缺的 rc 亲本补一个带声音/性格/高重的合成个体。
    expect(merged[0].pets).toHaveLength(3);
    expect(merged[0].pets[0]).toBe(localPet);
    const mother = merged[0].pets.find((pet) => pet.captureId === 'capture_rc_rc-mother');
    expect(mother).toMatchObject({
      gameId: 3810,
      gender: '母',
      nature: '固执',
      voiceDb: 100,
      medalBody: '大块头',
      account: '测试甲',
    });
    expect(mother?.weightPercent).toBeGreaterThan(0);
    expect(mother?.heightPercent).toBeGreaterThan(0);
  });

  test('本机抓包更新：保留本机家园与抓包时间，不被旧的服务端快照覆盖', () => {
    const local = localSnapshot('2026-12-19T12:30:00.000Z');
    const merged = mergeRemoteHomePairs([local], [remoteHome({ capturedAt: '2026-12-19T12:00:00.000Z' })]);
    expect(merged).toHaveLength(1);
    expect(merged[0].home).toBe(local.home);
    expect(merged[0].home?.capturedAt).toBe('2026-12-19T12:30:00.000Z');
    expect(merged[0].home?.layEggCouples[0].femaleActorId).toBe('local-mother');
    expect(merged[0].pets).toHaveLength(0);
  });

  test('本机没有该账号快照：服务端 rc 配窝也能单独显示（虚拟账号快照只带家园/亲本）', () => {
    const merged = mergeRemoteHomePairs([], [remoteHome({ source: 'patrol' })]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      accountName: '测试甲',
      gameId: 151910,
      accountKey: 'uid:151910',
      eggs: [],
    });
    expect(merged[0].home).toMatchObject({
      capturedAt: '2026-12-19T12:00:00.000Z',
      source: 'patrol',
    });
    expect(merged[0].home?.layEggCouples[0].femaleActorId).toBe('rc-mother');
    expect(merged[0].pets).toHaveLength(2);
  });

  test('本机已有账号但还没有家园记录：用服务端配窝补上', () => {
    const local = localSnapshot('2026-12-19T11:00:00.000Z', { home: undefined });
    const merged = mergeRemoteHomePairs([local], [remoteHome()]);
    expect(merged).toHaveLength(1);
    expect(merged[0].home?.layEggCouples[0].femaleActorId).toBe('rc-mother');
    expect(merged[0].home?.source).toBe('rc-ingest');
    expect(merged[0].pets).toHaveLength(2);
  });

  test('rc 缺声音时不造 0dB 假数据：仍显示住户/配窝，只是没有合成背包个体', () => {
    const remote = remoteHome({
      pairs: [{
        mother: parent('rc-mother', 3810, { voiceDb: null }),
        fathers: [parent('rc-father', 3215, { voiceDb: null })],
      }],
    });
    const merged = mergeRemoteHomePairs([], [remote]);
    expect(merged[0].home?.layEggCouples).toEqual([
      { femaleActorId: 'rc-mother', maleActorIds: ['rc-father'] },
    ]);
    expect(merged[0].home?.residents.map((resident) => resident.actorId)).toEqual(['rc-mother', 'rc-father']);
    expect(merged[0].pets).toHaveLength(0);
  });

  test('无远程数据时原样返回本机快照（离线/未登录回退）', () => {
    const local = localSnapshot('2026-12-19T11:00:00.000Z');
    const merged = mergeRemoteHomePairs([local], []);
    expect(merged).toEqual([local]);
    expect(merged[0]).toBe(local);
  });
});

describe('远程家园住户异色解析（parent.mutationName）', () => {
  const remoteWith = (
    motherOverrides: Partial<PatrolParent>,
    fatherOverrides: Partial<PatrolParent> = {},
  ): RemoteHomePairs => remoteHome({
    pairs: [{
      mother: parent('rc-mother', 3810, motherOverrides),
      fathers: [parent('rc-father', 3215, fatherOverrides)],
    }],
  });
  const syntheticById = (remote: RemoteHomePairs): Map<string, OwnedPet> => {
    const merged = mergeRemoteHomePairs([], [remote]);
    const map = new Map<string, OwnedPet>();
    for (const pet of merged[0].pets) if (pet.captureId) map.set(pet.captureId, pet);
    return map;
  };

  test('仅远程（无本机 pet）异色 mutationName → synthetic OwnedPet.isShiny=true', () => {
    for (const mutationName of ['异色', ' 异色 ', '异色炫彩']) {
      const pets = syntheticById(remoteWith({ mutationName }, { mutationName }));
      expect(pets.size).toBe(2);
      expect(pets.get('capture_rc_rc-mother')?.isShiny).toBe(true);
      expect(pets.get('capture_rc_rc-father')?.isShiny).toBe(true);
    }
  });

  test('普通/炫彩/空串/空白/缺失 mutationName → synthetic isShiny=false，不伪造', () => {
    for (const mutationName of ['普通', '炫彩', '', '   ', undefined]) {
      const override = mutationName === undefined ? {} : { mutationName };
      const pets = syntheticById(remoteWith(override, override));
      expect(pets.size).toBe(2);
      expect(pets.get('capture_rc_rc-mother')?.isShiny).toBe(false);
      expect(pets.get('capture_rc_rc-father')?.isShiny).toBe(false);
    }
  });

  test('无 voice 时即使 mutationName 是异色仍不合成 OwnedPet（不绕过既有限制）', () => {
    const merged = mergeRemoteHomePairs([], [
      remoteWith(
        { mutationName: '异色', voiceDb: null },
        { mutationName: '异色', voiceDb: null },
      ),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].home?.residents).toHaveLength(2);
    expect(merged[0].pets).toHaveLength(0);
  });

  test('经 JSON 序列化/反序列化（/api/home-pairs 响应边界）后 mutationName 仍驱动 isShiny', () => {
    const remote = remoteWith({ mutationName: ' 异色 ' }, { mutationName: '炫彩' });
    const fromApi = JSON.parse(JSON.stringify(remote)) as RemoteHomePairs;
    const pets = syntheticById(fromApi);
    expect(pets.get('capture_rc_rc-mother')?.isShiny).toBe(true);
    expect(pets.get('capture_rc_rc-father')?.isShiny).toBe(false);
  });
});

describe('远程家园住户个体三维（parent.individualBonuses → synthetic OwnedPet）', () => {
  const syntheticById = (remote: RemoteHomePairs): Map<string, OwnedPet> => {
    const merged = mergeRemoteHomePairs([], [remote]);
    const map = new Map<string, OwnedPet>();
    for (const pet of merged[0].pets) if (pet.captureId) map.set(pet.captureId, pet);
    return map;
  };

  test('远程-only parent.individualBonuses 原值/顺序映射到合成 OwnedPet，JSON 往返仍保留', () => {
    const motherBonuses = [
      { name: '生命', value: 10 },
      { name: '物防', value: 9 },
      { name: '魔防', value: 7 },
    ];
    const remote = remoteHome({
      pairs: [{
        mother: parent('rc-mother', 3810, {
          mutationName: '异色',
          individualBonuses: motherBonuses,
        }),
        fathers: [parent('rc-father', 3215, { individualBonuses: [{ name: '速度', value: 8 }] })],
      }],
    });
    // 模拟 /api/home-pairs 响应边界：JSON 往返不应丢掉三维。
    const pets = syntheticById(JSON.parse(JSON.stringify(remote)) as RemoteHomePairs);
    const mother = pets.get('capture_rc_rc-mother');
    expect(mother?.individualBonuses).toEqual(motherBonuses);
    expect(mother?.isShiny).toBe(true);
    expect(pets.get('capture_rc_rc-father')?.individualBonuses).toEqual([{ name: '速度', value: 8 }]);
  });

  test('空/无效三维不生成 individualBonuses 字段，不伪造', () => {
    const invalid: Array<Partial<PatrolParent>['individualBonuses']> = [
      undefined,
      [],
      [{ name: '生命', value: 0 }],
      [{ name: '生命', value: -1 }],
      [{ name: '未知', value: 9 }],
      [{ name: '物攻', value: Number.NaN }],
      [{ name: '物攻', value: '8' as unknown as number }],
    ];
    for (const individualBonuses of invalid) {
      const override = individualBonuses === undefined ? {} : { individualBonuses };
      const pets = syntheticById(remoteHome({
        pairs: [{
          mother: parent('rc-mother', 3810, override),
          fathers: [parent('rc-father', 3215)],
        }],
      }));
      const mother = pets.get('capture_rc_rc-mother');
      expect(mother).toBeTruthy();
      expect(mother?.individualBonuses).toBeUndefined();
      expect(mother).not.toHaveProperty('individualBonuses');
      expect(pets.get('capture_rc_rc-father')).not.toHaveProperty('individualBonuses');
    }
  });

  test('混合有效/无效只保留有效项：六维顺序、去重、最多 3 项', () => {
    const pets = syntheticById(remoteHome({
      pairs: [{
        mother: parent('rc-mother', 3810, {
          mutationName: '异色',
          individualBonuses: [
            { name: '速度', value: 8 },
            { name: '生命', value: -1 },
            { name: '生命', value: 10 },
            { name: '生命', value: 2 },
            { name: '不存在', value: 9 },
            { name: '物防', value: 9 },
          ],
        }),
        fathers: [parent('rc-father', 3215)],
      }],
    }));
    const mother = pets.get('capture_rc_rc-mother');
    expect(mother?.isShiny).toBe(true);
    expect(mother?.individualBonuses).toEqual([
      { name: '生命', value: 10 },
      { name: '物防', value: 9 },
      { name: '速度', value: 8 },
    ]);
  });

  test('本机匹配到同一实例时继续用本机 OwnedPet 三维，不被远程 individualBonuses 覆盖', () => {
    const own: OwnedPet = {
      ...localPet,
      name: '本机母本',
      captureId: 'capture_151910_rc-mother',
      individualBonuses: [{ name: '生命', value: 1 }],
    };
    const local = localSnapshot('2026-12-19T11:00:00.000Z', { pets: [own] });
    const remote = remoteHome({
      pairs: [{
        mother: parent('rc-mother', 3810, {
          individualBonuses: [
            { name: '生命', value: 10 },
            { name: '物防', value: 9 },
            { name: '魔防', value: 7 },
          ],
        }),
        fathers: [parent('rc-father', 3215, { individualBonuses: [{ name: '速度', value: 8 }] })],
      }],
    });
    const merged = mergeRemoteHomePairs([local], [remote]);
    expect(merged).toHaveLength(1);
    const mother = merged[0].pets.filter((pet) => pet.captureId === 'capture_151910_rc-mother');
    expect(mother).toEqual([own]);
    expect(mother[0].individualBonuses).toEqual([{ name: '生命', value: 1 }]);
    expect(merged[0].pets.find((pet) => pet.captureId === 'capture_rc_rc-father')?.individualBonuses)
      .toEqual([{ name: '速度', value: 8 }]);
  });
});
