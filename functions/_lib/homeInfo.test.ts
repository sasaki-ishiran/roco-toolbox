// @vitest-environment node
import { describe, expect, test } from 'vitest';
import {
  applyHomeInfoToScene,
  applyStoredParentDetails,
  HOME_INFO_TIMEOUT_MS,
  HOME_INFO_WAIT_MS,
  parentDetailsFromStoredScene,
  parseHomeInfo,
  sanitizeParentBonuses,
} from './homeInfo';
import type { PatrolParent, PatrolScene } from '../../src/shared/eggPatrol';

/** 只按真实 home/info 的字段关系拼最小 fixture；不含任何真实玩家数据。 */
const homeInfo = (pets: unknown[]) => ({
  code: 0,
  data: { home_info: { friend_cell_home_brief_info: { home_pets: pets } } },
});

const homeInfoPet = (
  petGid: unknown,
  attributeInfo: unknown,
  display: Record<string, unknown> = {},
) => ({
  home_pet_info: { pet_gid: petGid },
  display_info: { attribute_info: attributeInfo, ...display },
});

const mkParent = (petId: string, overrides: Partial<PatrolParent> = {}): PatrolParent => ({
  petId,
  nestId: null,
  speciesGameId: 3001,
  natureId: 2,
  voiceDb: 100,
  weightKg: 1.2,
  heightCm: 100,
  ...overrides,
});

const mkScene = (): PatrolScene => ({
  capturedAt: 123,
  pairs: [{
    mother: mkParent('mother', {
      individualBonuses: [{ name: '生命', value: 1 }],
      mutationName: '普通',
    }),
    fathers: [mkParent('father'), mkParent('unrelated')],
  }],
  eggs: [{
    actorId: 'egg-1',
    nestId: 'nest-e',
    mother: mkParent('egg-mother'),
    fathers: [mkParent('mother')],
    biologicalParentageConfirmed: false,
  }],
});

describe('parseHomeInfo：home/info → 按 pet_gid 精确索引的三维/变异名', () => {
  test('取正 talent_add_value（0/负数回退 talent），按六维顺序取前 3 个，不足不补', () => {
    const index = parseHomeInfo(homeInfo([
      homeInfoPet('101', {
        hp: { talent_add_value: 10, talent: 1 },
        attack: { talent_add_value: 0, talent: 6 },
        special_attack: { talent_add_value: -4, talent: 4 },
        defense: { talent_add_value: 9 },
        special_defense: { talent_add_value: 7 },
        speed: { talent_add_value: 8 },
        break_enhance_enum: { 0: 1 },
      }),
      homeInfoPet(102, {
        hp: { talent_add_value: 10 },
        attack: { talent_add_value: 0, talent: 0 },
        special_attack: {},
        defense: { talent_add_value: 9 },
        special_defense: { talent_add_value: 7 },
        speed: { talent_add_value: 8 },
      }),
    ]));

    expect(index.get('101')?.individualBonuses).toEqual([
      { name: '生命', value: 10 },
      { name: '物攻', value: 6 },
      { name: '魔攻', value: 4 },
    ]);
    // 只有 3 个正值：生命→物防→魔防（速度排第四被截掉）。
    expect(index.get('102')?.individualBonuses).toEqual([
      { name: '生命', value: 10 },
      { name: '物防', value: 9 },
      { name: '魔防', value: 7 },
    ]);
    expect(index.has('102 ')).toBe(false);
    expect(index.has(' 102')).toBe(false);
    expect(index.size).toBe(2);
  });

  test('字符串数字 / 小数 / 非有限 / 非正 / 缺字段 / 坏形状都不产生假值', () => {
    const index = parseHomeInfo(homeInfo([
      homeInfoPet('201', {
        hp: { talent_add_value: '10' },
        attack: { talent_add_value: 10.5 },
        special_attack: { talent_add_value: Infinity },
        defense: { talent: 0 },
        special_defense: { talent_add_value: -1, talent: 5 },
        speed: { talent_add_value: 3 },
      }),
      homeInfoPet('202', {}),
      homeInfoPet('203', { hp: {}, attack: null, defense: [] }),
      { home_pet_info: { pet_gid: '204' }, display_info: {} },
      homeInfoPet('205', {
        hp: { talent_add_value: 4 },
        attack: { talent_add_value: 5 },
        special_attack: { talent_add_value: 6 },
        defense: { talent_add_value: 7 },
      }),
      homeInfoPet('', { hp: { talent_add_value: 9 } }),
      null,
      'broken',
    ]));

    expect(index.get('201')?.individualBonuses).toEqual([
      { name: '魔防', value: 5 },
      { name: '速度', value: 3 },
    ]);
    for (const id of ['202', '203', '204']) expect(index.has(id)).toBe(false);
    expect(index.get('205')?.individualBonuses).toEqual([
      { name: '生命', value: 4 },
      { name: '物攻', value: 5 },
      { name: '魔攻', value: 6 },
    ]);
    expect(index.has('')).toBe(false);
  });

  test('坏根形状 / 非 0 code / 缺 home_pets 都是空索引；兼容 friend_home_brief_info.home_pets', () => {
    expect(parseHomeInfo(null).size).toBe(0);
    expect(parseHomeInfo([]).size).toBe(0);
    expect(parseHomeInfo({ code: 1, data: { home_info: { friend_cell_home_brief_info: { home_pets: [] } } } }).size).toBe(0);
    expect(parseHomeInfo({ code: 0, data: {} }).size).toBe(0);
    expect(parseHomeInfo({ code: 0, data: { home_info: { friend_cell_home_brief_info: { home_pets: 'nope' } } } }).size).toBe(0);

    const compat = parseHomeInfo({
      code: 0,
      data: { home_info: { friend_home_brief_info: { home_pets: [
        homeInfoPet('301', { speed: { talent_add_value: 8 } }),
      ] } } },
    });
    expect(compat.get('301')?.individualBonuses).toEqual([{ name: '速度', value: 8 }]);
  });
});

describe('home/info 超时窗口必须覆盖长轮询等待', () => {
  test('HOME_INFO_TIMEOUT_MS 至少为 wait_ms 20000 + 5 秒网络余量，不能在上游返回前 abort', () => {
    expect(HOME_INFO_WAIT_MS).toBe(20000);
    expect(HOME_INFO_TIMEOUT_MS).toBeGreaterThanOrEqual(HOME_INFO_WAIT_MS + 5000);
  });
});

describe('home/info → PatrolScene parents：只按 petId 精确贴、mutation 只补缺', () => {
  test('pairs 与 eggs 的父母都能贴；已有 individualBonuses / mutationName 不被覆盖', () => {
    const scene = mkScene();
    const index = parseHomeInfo(homeInfo([
      homeInfoPet('mother', {
        hp: { talent_add_value: 10 },
        defense: { talent_add_value: 9 },
        special_defense: { talent_add_value: 7 },
      }, { mutation_name: '异色' }),
      homeInfoPet('father', { speed: { talent_add_value: 8 } }, { mutation_name: '炫彩' }),
      homeInfoPet('egg-mother', { attack: { talent_add_value: 5 } }),
      homeInfoPet('not-in-scene', { hp: { talent_add_value: 99 } }, { mutation_name: '异色' }),
    ]));

    applyHomeInfoToScene(scene, index);

    // 已有新值（哪怕值小/变异名不是异色）优先，不被 home/info 覆盖。
    expect(scene.pairs[0].mother.individualBonuses).toEqual([{ name: '生命', value: 1 }]);
    expect(scene.pairs[0].mother.mutationName).toBe('普通');
    // 缺的才补；已有「炫彩」不被 home/info 的「异色」改写。
    expect(scene.pairs[0].fathers[0].individualBonuses).toEqual([{ name: '速度', value: 8 }]);
    expect(scene.pairs[0].fathers[0].mutationName).toBe('炫彩');
    expect(scene.pairs[0].fathers[1].individualBonuses).toBeUndefined();
    expect(scene.pairs[0].fathers[1].mutationName).toBeUndefined();
    expect(scene.eggs[0].mother.individualBonuses).toEqual([{ name: '物攻', value: 5 }]);
    // 同一个 petId 出现在 eggs 的 father 上也要补齐（即使对象不是同一个引用）。
    expect(scene.eggs[0].fathers[0].individualBonuses).toEqual([
      { name: '生命', value: 10 },
      { name: '物防', value: 9 },
      { name: '魔防', value: 7 },
    ]);
    expect(scene.eggs[0].fathers[0].mutationName).toBe('异色');
  });
});

describe('旧 scene_json 合并（临时 home/info 失败 / rc 覆盖时保留三维）', () => {
  test('旧值仅有效项；新值优先不覆盖；旧 mutationName 只补缺', () => {
    const scene = mkScene();
    const old = JSON.stringify({
      pairs: [{
        mother: {
          petId: 'mother',
          individualBonuses: [{ name: '生命', value: 10 }, { name: '物攻', value: 0 }, { name: '不存在', value: 5 }],
          mutationName: '异色',
        },
        fathers: [
          { petId: 'father', individualBonuses: [{ name: '速度', value: 8 }], mutationName: '   ' },
        ],
      }],
      eggs: [{
        mother: { petId: 'egg-mother', individualBonuses: [{ name: '魔攻', value: 4 }] },
        fathers: [],
      }],
    });

    applyStoredParentDetails(scene, old);

    expect(scene.pairs[0].mother.individualBonuses).toEqual([{ name: '生命', value: 1 }]);
    expect(scene.pairs[0].mother.mutationName).toBe('普通');
    expect(scene.pairs[0].fathers[0].individualBonuses).toEqual([{ name: '速度', value: 8 }]);
    expect(scene.pairs[0].fathers[0].mutationName).toBeUndefined();
    expect(scene.eggs[0].mother.individualBonuses).toEqual([{ name: '魔攻', value: 4 }]);
  });

  test('坏旧 JSON / 非对象 / 非数组 pairs 不抛且当无旧值；坏项被清洗', () => {
    const scene = mkScene();
    for (const raw of ['not-json', '', 'null', '[]', JSON.stringify({ pairs: 'nope', eggs: 3 })]) {
      expect(() => applyStoredParentDetails(scene, raw)).not.toThrow();
    }
    expect(scene.pairs[0].mother.individualBonuses).toEqual([{ name: '生命', value: 1 }]);
    expect(scene.pairs[0].fathers[0].individualBonuses).toBeUndefined();

    const dirty = parentDetailsFromStoredScene(JSON.stringify({
      pairs: [{
        mother: {
          petId: 'm',
          individualBonuses: [
            { name: '生命', value: -1 },
            { name: '物攻', value: '8' },
            { name: '速度', value: 5 },
            { name: '生命', value: 7 },
          ],
        },
      }],
    }));
    expect(dirty.get('m')?.individualBonuses).toEqual([
      { name: '生命', value: 7 },
      { name: '速度', value: 5 },
    ]);
  });

  test('sanitizeParentBonuses：六维白名单、正整数、去重、固定顺序最多 3 项', () => {
    expect(sanitizeParentBonuses([
      { name: '速度', value: 5 },
      { name: '生命', value: 10 },
      { name: '生命', value: 1 },
      { name: '未知', value: 4 },
      { name: '魔攻', value: 3 },
      { name: '物防', value: 4 },
      { name: '物攻', value: 2 },
      { name: '魔防', value: 0 },
    ])).toEqual([
      { name: '生命', value: 10 },
      { name: '物攻', value: 2 },
      { name: '魔攻', value: 3 },
    ]);
    expect(sanitizeParentBonuses([])).toBeUndefined();
    expect(sanitizeParentBonuses('nope')).toBeUndefined();
  });
});
