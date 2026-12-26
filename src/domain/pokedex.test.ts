import { describe, expect, test } from 'vitest';
import { allNatureNames } from '../data/catalog';
import type { OwnedPet } from './types';
import {
  DEFAULT_POKEDEX_FILTERS,
  POKEDEX_ATTRIBUTION,
  POKEDEX_EGG_GROUPS,
  POKEDEX_ENTRIES,
  POKEDEX_NATURES,
  POKEDEX_STAGES,
  POKEDEX_TYPES,
  filterPokedex,
  formatGenderRatio,
  ownedCountsByEntry,
} from './pokedex';

function pet(partial: Partial<OwnedPet>): OwnedPet {
  return {
    gameId: 3001,
    name: '喵喵',
    gender: '公',
    nature: '踏实',
    voiceDb: 50,
    medalBody: '',
    isShiny: false,
    account: '账号甲',
    ...partial,
  } as OwnedPet;
}

const byKey = (key: string) => {
  const entry = POKEDEX_ENTRIES.find((item) => item.key === key);
  if (!entry) throw new Error(`缺少图鉴条目 ${key}`);
  return entry;
};

const miaomiao = byKey('pet_000001');
const companionMiaomiao = byKey('pet_000715');

describe('POKEDEX_ENTRIES：species 与 pets.json 合并', () => {
  test('674 个形态条目、key 唯一、按编号升序', () => {
    expect(POKEDEX_ENTRIES).toHaveLength(674);
    expect(new Set(POKEDEX_ENTRIES.map((entry) => entry.key)).size).toBe(674);
    const numbers = POKEDEX_ENTRIES.map((entry) => Number(entry.number));
    expect(numbers.every((value) => Number.isFinite(value))).toBe(true);
    for (let i = 1; i < numbers.length; i += 1) {
      expect(numbers[i]).toBeGreaterThanOrEqual(numbers[i - 1]);
    }
  });

  test('每个条目都有非空名称、系别与简介，且繁殖/生态嵌套字段永远是安全数组', () => {
    for (const entry of POKEDEX_ENTRIES) {
      expect(entry.name.length).toBeGreaterThan(0);
      expect(entry.types.length).toBeGreaterThan(0);
      expect(entry.description.length).toBeGreaterThan(0);
      expect(Array.isArray(entry.ecology.activities)).toBe(true);
      expect(Array.isArray(entry.ecology.eggs)).toBe(true);
      expect(Array.isArray(entry.ecology.fruits)).toBe(true);
      expect(Array.isArray(entry.image.fruits)).toBe(true);
      expect(Array.isArray(entry.recommendedNatures)).toBe(true);
      expect(Array.isArray(entry.eggRecommendedNatures)).toBe(true);
    }
  });

  test('喵喵（pet_000001）：两源字段完整合并且数值精确', () => {
    expect(miaomiao).toMatchObject({
      key: 'pet_000001',
      gameId: 3001,
      name: '喵喵',
      officialName: '喵喵',
      form: '本来的样子',
      number: '002',
      stage: 1,
      types: ['草系'],
      eggGroups: [6, 9],
      className: '猫咪类精灵',
      hasShiny: false,
      heightText: '0.53~0.75M',
      weightText: '3.62~4.6KG',
    });
    expect(miaomiao.description).toContain('喜欢阳光');
    expect(miaomiao.stats).toEqual({ hp: 65, atk: 66, def: 49, spa: 66, spd: 91, spe: 33 });
    expect(miaomiao.recommendedNatures).toEqual(['踏实']);
    // catalog.ts 用 productEggNatures.json 覆盖孵蛋推荐性格（蛋 3001：急躁/开朗/踏实）
    expect(miaomiao.eggRecommendedNatures).toEqual(['急躁', '开朗', '踏实']);
    expect(miaomiao.genderRatio).toEqual({ male: 5, female: 5 });
    expect(miaomiao.eggSize).toEqual({ min: 1267, miniMax: 1278, hugeMin: 1829, max: 1840 });
    expect(miaomiao.bodySize).toEqual({ small: 3.639, big: 4.581 });
    expect(miaomiao.heightSize).toEqual({ min: 0.53, max: 0.75 });
    expect(miaomiao.release).toEqual({ date: '2026-03-26', version: '1.0.0' });
    expect(miaomiao.image).toMatchObject({
      head: 'PetAvatar_3001.png',
      illustration: 'PetPortrait_miaomiao.png',
      egg: 'Item_107001.png',
      fruits: ['Item_108001.png'],
    });
    expect(miaomiao.ecology.fruits).toEqual([
      {
        name: '喵喵的果实',
        description: '通过观察其花纹可以看出，这是喵喵的果实。',
        sources: ['完成风眠省魔法手册第一章必修课程获得'],
      },
    ]);
    expect(miaomiao.ecology.eggs).toEqual([
      {
        name: '喵喵的蛋',
        description:
          '参与活动「重逢契约」获得的珍贵精灵蛋，经过孵化可以得到“炫彩”外观、“了不起”天分、开朗的喵喵。',
        sources: ['参与活动「重逢契约」'],
        fixedNature: '开朗',
      },
    ]);
    expect(miaomiao.ecology.activities.length).toBe(4);
    expect(miaomiao.ecology.activities[0]).toEqual({
      name: '重逢契约-S2赛季回流活动',
      window: '2026-05-21 ~ 2026-07-31',
      note: '回归精灵自选蛋',
    });
  });

  test('陪伴阿布的样子是独立条目，拥有自己的 gameId', () => {
    expect(companionMiaomiao.key).toBe('pet_000715');
    expect(companionMiaomiao.gameId).toBe(3891);
    expect(companionMiaomiao.name).toBe('喵喵');
    expect(companionMiaomiao.form).toBe('陪伴阿布的样子');
  });

  test('缺 egg_size / ecology 的形态（pet_000004 迪莫）给出空值而不是崩溃', () => {
    const dimo = byKey('pet_000004');
    expect(dimo.name).toBe('迪莫');
    expect(dimo.form).toBe('');
    expect(dimo.eggSize).toBeNull();
    expect(dimo.ecology).toEqual({ activities: [], eggs: [], fruits: [] });
    expect(dimo.eggGroups).toEqual([1]);
    expect(dimo.heightText).toBeTruthy();
  });

  test('署名常量指向洛克王国：世界 Wiki 与 CC BY-SA 4.0', () => {
    expect(POKEDEX_ATTRIBUTION.sourceName).toContain('洛克王国：世界 Wiki');
    expect(POKEDEX_ATTRIBUTION.license).toBe('CC BY-SA 4.0');
    expect(POKEDEX_ATTRIBUTION.sourceUrl).toBe('https://wiki.biligame.com/nrc/');
  });
});

describe('派生筛选选项', () => {
  test('系别列表去重、18 系且包含草系/龙/机械', () => {
    expect(POKEDEX_TYPES).toHaveLength(18);
    expect(new Set(POKEDEX_TYPES).size).toBe(18);
    expect(POKEDEX_TYPES).toEqual(expect.arrayContaining(['草系', '龙系', '机械系', '光系']));
    // 首个条目 #001 迪莫是光系，选项顺序保持数据首次出现顺序
    expect(POKEDEX_TYPES[0]).toBe('光系');
  });

  test('蛋组列表带中文名并升序排列', () => {
    expect(POKEDEX_EGG_GROUPS).toEqual(
      expect.arrayContaining([
        { id: 2, name: '巨灵组' },
        { id: 6, name: '动物组' },
        { id: 9, name: '拟人组' },
        { id: 14, name: '龙组' },
      ]),
    );
    expect(POKEDEX_EGG_GROUPS).toHaveLength(15);
    const ids = POKEDEX_EGG_GROUPS.map((item) => item.id);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
  });

  test('阶数列表 [1,2,3,4]', () => {
    expect(POKEDEX_STAGES).toEqual([1, 2, 3, 4]);
  });

  test('性格列表覆盖全部游戏性格且去重', () => {
    expect(POKEDEX_NATURES).toHaveLength(allNatureNames.length);
    expect(POKEDEX_NATURES).toEqual(allNatureNames);
    expect(POKEDEX_NATURES).toEqual(expect.arrayContaining(['踏实', '开朗']));
  });
});

describe('formatGenderRatio', () => {
  test('5:5 → 50/50，8:2 → 80/20，0:10 → 0/100', () => {
    expect(formatGenderRatio({ male: 5, female: 5 })).toEqual({ male: 50, female: 50 });
    expect(formatGenderRatio({ male: 8, female: 2 })).toEqual({ male: 80, female: 20 });
    expect(formatGenderRatio({ male: 0, female: 10 })).toEqual({ male: 0, female: 100 });
    expect(formatGenderRatio({ male: 10, female: 0 })).toEqual({ male: 100, female: 0 });
  });

  test('缺失 / 非法比例返回 null；两百分比之和恒为 100', () => {
    expect(formatGenderRatio(null)).toBeNull();
    expect(formatGenderRatio(undefined)).toBeNull();
    expect(formatGenderRatio({ male: 0, female: 0 })).toBeNull();
    expect(formatGenderRatio({ male: -1, female: 5 })).toBeNull();
    expect(formatGenderRatio({ male: Number.NaN, female: 5 })).toBeNull();
    const result = formatGenderRatio({ male: 1, female: 2 });
    expect(result).not.toBeNull();
    expect((result?.male ?? 0) + (result?.female ?? 0)).toBe(100);
  });
});

describe('ownedCountsByEntry：拥有匹配', () => {
  test('空拥有列表 → 空计数', () => {
    expect(ownedCountsByEntry(POKEDEX_ENTRIES, []).size).toBe(0);
  });

  test('gameId 对 + 形态对才计数；同 key 多条累计', () => {
    const counts = ownedCountsByEntry(POKEDEX_ENTRIES, [
      pet({ form: '本来的样子' }),
      pet({ form: '本来的样子', account: '账号乙' }),
    ]);
    expect(counts.get('pet_000001')).toBe(2);
    expect(counts.get('pet_000715')).toBeUndefined();
    expect(counts.size).toBe(1);
  });

  test('形态不符的 pet 不计入；陪伴阿布的样子只命中自己的条目', () => {
    const counts = ownedCountsByEntry(POKEDEX_ENTRIES, [pet({ form: '陪伴阿布的样子' })]);
    expect(counts.size).toBe(0);
    const companion = ownedCountsByEntry(POKEDEX_ENTRIES, [
      pet({ gameId: 3891, form: '陪伴阿布的样子' }),
    ]);
    expect(companion.get('pet_000715')).toBe(1);
    expect(companion.get('pet_000001')).toBeUndefined();
    const wrongForm = ownedCountsByEntry(POKEDEX_ENTRIES, [
      pet({ gameId: 3001, form: '陪伴阿布的样子' }),
    ]);
    expect(wrongForm.size).toBe(0);
  });

  test('pet.form 为空时按 gameId 命中（不误伤其他 gameId 的同名形态）', () => {
    const counts = ownedCountsByEntry(POKEDEX_ENTRIES, [pet({ form: undefined })]);
    expect(counts.get('pet_000001')).toBe(1);
    expect(counts.get('pet_000715')).toBeUndefined();
    const companion = ownedCountsByEntry(POKEDEX_ENTRIES, [
      pet({ gameId: 3891, form: undefined }),
    ]);
    expect(companion.get('pet_000715')).toBe(1);
    expect(companion.get('pet_000001')).toBeUndefined();
  });

  test('不认识的 gameId 被忽略', () => {
    const counts = ownedCountsByEntry(POKEDEX_ENTRIES, [pet({ gameId: 999999 })]);
    expect(counts.size).toBe(0);
  });
});

describe('filterPokedex：搜索 / 常驻筛选 / 高级筛选 / AND 组合', () => {
  test('默认筛选返回全部 674 条且保持原顺序', () => {
    expect(DEFAULT_POKEDEX_FILTERS).toEqual({
      query: '',
      type: null,
      eggGroup: null,
      owned: 'all',
      stage: null,
      nature: null,
    });
    const result = filterPokedex(POKEDEX_ENTRIES, DEFAULT_POKEDEX_FILTERS, () => 0);
    expect(result).toHaveLength(674);
    expect(result[0]).toBe(POKEDEX_ENTRIES[0]);
    expect(result[673]).toBe(POKEDEX_ENTRIES[673]);
  });

  test('搜索 喵：匹配名称/形态/官方名，命中 5 条且含三种形态的喵喵', () => {
    const result = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, query: '喵' }, () => 0);
    expect(result).toHaveLength(5);
    for (const entry of result) {
      expect([entry.name, entry.form, entry.officialName].some((value) => value.includes('喵'))).toBe(
        true,
      );
    }
    // 先按编号、同编号保持数据顺序
    expect(result.map((entry) => entry.key)).toEqual([
      'pet_000001',
      'pet_000715',
      'pet_000022',
      'pet_000716',
      'pet_000372',
    ]);
    const formOnly = result.find((entry) => entry.name === '化蝶');
    expect(formOnly?.form).toBe('喵喵的样子');
    expect(formOnly?.number).toBe('034');
  });

  test('搜索去掉首尾空格；纯空格等于不搜索', () => {
    const trimmed = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, query: '  喵  ' }, () => 0);
    const raw = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, query: '喵' }, () => 0);
    expect(trimmed.map((entry) => entry.key)).toEqual(raw.map((entry) => entry.key));
    const spaces = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, query: '    ' },
      () => 0,
    );
    expect(spaces).toHaveLength(674);
  });

  test('搜索编号 002 命中编号为 002 的两个喵喵形态', () => {
    const result = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, query: '002' }, () => 0);
    expect(result.map((entry) => entry.key)).toEqual(['pet_000001', 'pet_000715']);
    expect(result.every((entry) => entry.number === '002')).toBe(true);
  });

  test('搜索形态 本来的样子 只命中带该形态的 38 条', () => {
    const result = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, query: '本来的样子' },
      () => 0,
    );
    expect(result).toHaveLength(38);
    expect(result.every((entry) => entry.form === '本来的样子')).toBe(true);
  });

  test('系别单选 草系：95 条且每条都含草系', () => {
    const result = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, type: '草系' }, () => 0);
    expect(result).toHaveLength(95);
    expect(result.every((entry) => entry.types.includes('草系'))).toBe(true);
    expect(result.some((entry) => entry.key === 'pet_000001')).toBe(true);
  });

  test('蛋组 2（巨灵组）：97 条且每条 eggGroups 含 2', () => {
    const result = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, eggGroup: 2 }, () => 0);
    expect(result).toHaveLength(97);
    expect(result.every((entry) => entry.eggGroups.includes(2))).toBe(true);
  });

  test('阶数 1 与 4 各自命中对应 stage 的条目（242 / 68）', () => {
    const stage1 = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, stage: 1 }, () => 0);
    expect(stage1).toHaveLength(242);
    expect(stage1.every((entry) => entry.stage === 1)).toBe(true);
    const stage4 = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, stage: 4 }, () => 0);
    expect(stage4).toHaveLength(68);
    expect(stage4.every((entry) => entry.stage === 4)).toBe(true);
  });

  test('性格 踏实：推荐性格或孵蛋推荐性格任一命中', () => {
    const result = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, nature: '踏实' }, () => 0);
    expect(result.length).toBeGreaterThan(0);
    expect(result.length).toBeLessThan(674);
    expect(
      result.every(
        (entry) =>
          entry.recommendedNatures.includes('踏实') || entry.eggRecommendedNatures.includes('踏实'),
      ),
    ).toBe(true);
    expect(result.some((entry) => entry.key === 'pet_000001')).toBe(true);
    // 反向：推荐里没有踏实的条目一定不出现
    const without = POKEDEX_ENTRIES.find(
      (entry) =>
        !entry.recommendedNatures.includes('踏实') && !entry.eggRecommendedNatures.includes('踏实'),
    );
    expect(without).toBeDefined();
    expect(result.some((entry) => entry.key === without?.key)).toBe(false);
  });

  test('拥有状态：已拥有只看计数 > 0；未拥有只排除计数 > 0；all 不过滤', () => {
    const counts = ownedCountsByEntry(POKEDEX_ENTRIES, [
      pet({ form: '本来的样子' }),
      pet({ gameId: 3002, form: '本来的样子' }),
    ]);
    const lookup = (key: string) => counts.get(key) ?? 0;
    const owned = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, owned: 'owned' }, lookup);
    expect(owned.map((entry) => entry.key).sort()).toEqual(['pet_000001', 'pet_000002']);
    const unowned = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, owned: 'unowned' },
      lookup,
    );
    expect(unowned).toHaveLength(672);
    expect(unowned.some((entry) => entry.key === 'pet_000001')).toBe(false);
    expect(unowned.some((entry) => entry.key === 'pet_000715')).toBe(true);
    const all = filterPokedex(POKEDEX_ENTRIES, DEFAULT_POKEDEX_FILTERS, lookup);
    expect(all).toHaveLength(674);
  });

  test('多条件 AND：喵 + 草系 + 阶数 1 + 性格踏实 + 蛋组 6 + 已拥有', () => {
    const counts = ownedCountsByEntry(POKEDEX_ENTRIES, [
      pet({ form: '本来的样子' }),
      pet({ gameId: 3891, form: '陪伴阿布的样子' }),
    ]);
    const lookup = (key: string) => counts.get(key) ?? 0;
    const result = filterPokedex(
      POKEDEX_ENTRIES,
      { query: '喵', type: '草系', eggGroup: 6, owned: 'owned', stage: 1, nature: '踏实' },
      lookup,
    );
    expect(result.map((entry) => entry.key)).toEqual(['pet_000001']);
    // 任一条件改成不满足 → 结果为空
    const misses = [
      { query: '喵', type: '火系', eggGroup: 6, owned: 'owned' as const, stage: 1, nature: '踏实' },
      { query: '喵', type: '草系', eggGroup: 2, owned: 'owned' as const, stage: 1, nature: '踏实' },
      { query: '喵', type: '草系', eggGroup: 6, owned: 'owned' as const, stage: 4, nature: '踏实' },
      { query: '喵', type: '草系', eggGroup: 6, owned: 'owned' as const, stage: 1, nature: '固执' },
      { query: '喵', type: '草系', eggGroup: 6, owned: 'unowned' as const, stage: 1, nature: '踏实' },
      { query: '不存在', type: '草系', eggGroup: 6, owned: 'owned' as const, stage: 1, nature: '踏实' },
    ];
    for (const filters of misses) {
      expect(filterPokedex(POKEDEX_ENTRIES, filters, lookup)).toEqual([]);
    }
  });

  test('反向：无匹配 → 空数组；非法/超长空白查询不崩溃', () => {
    expect(
      filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, query: 'zzz不存在的精灵' }, () => 0),
    ).toEqual([]);
    expect(
      filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, query: ' '.repeat(2000) }, () => 0),
    ).toHaveLength(674);
    expect(filterPokedex([], DEFAULT_POKEDEX_FILTERS, () => 0)).toEqual([]);
  });
});
