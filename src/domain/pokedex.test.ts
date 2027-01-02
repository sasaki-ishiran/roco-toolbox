import { describe, expect, test } from 'vitest';
import type { OwnedPet } from './types';
import {
  DEFAULT_POKEDEX_FILTERS,
  POKEDEX_ATTRIBUTION,
  POKEDEX_DUAL_HIDDEN_EGG_GROUPS,
  POKEDEX_EGG_GROUPS,
  POKEDEX_EGG_GROUP_PARTNERS,
  POKEDEX_ENTRIES,
  POKEDEX_NATURES,
  POKEDEX_STAGES,
  POKEDEX_STAT_LABELS,
  POKEDEX_TYPE_PARTNERS,
  POKEDEX_TYPES,
  canPairWithSelection,
  filterPokedex,
  formatGenderRatio,
  natureMatches,
  ownedCountsByEntry,
  ownedPetsForEvolutionChain,
  ownedPetsForEntry,
  sanitizeDualSelection,
  sortPokedex,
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
  test('783 个形态条目、key 唯一、按编号升序', () => {
    expect(POKEDEX_ENTRIES).toHaveLength(783);
    expect(new Set(POKEDEX_ENTRIES.map((entry) => entry.key)).size).toBe(783);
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
        description: '经过孵化可以得到“黑白炫彩”外观、“了不起”天分的喵喵（本来的样子）。',
        sources: [],
      },
      {
        name: '喵喵的蛋',
        description:
          '参与活动「重逢契约」获得的珍贵精灵蛋，经过孵化可以得到“炫彩”外观、“了不起”天分、开朗的喵喵。',
        sources: ['参与活动「重逢契约」'],
        fixedNature: '开朗',
      },
    ]);
    expect(miaomiao.ecology.activities.length).toBe(5);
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

  test('蛋组列表带中文名并升序排列，未发现组固定排最后', () => {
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
    expect(POKEDEX_EGG_GROUPS[POKEDEX_EGG_GROUPS.length - 1]).toEqual({ id: 1, name: '未发现' });
    const normal = ids.filter((id) => id !== 1);
    expect([...normal].sort((a, b) => a - b)).toEqual(normal);
    expect(ids[ids.length - 1]).toBe(1);
  });

  test('阶数列表 [1,2,3,4]', () => {
    expect(POKEDEX_STAGES).toEqual([1, 2, 3, 4]);
  });

  test('双选搭配表：只有真实成对出现过的系别/蛋组才可搭配', () => {
    expect(POKEDEX_TYPE_PARTNERS.get('草系')?.has('草系')).toBe(true);
    expect(POKEDEX_TYPE_PARTNERS.get('草系')?.has('火系')).toBe(true);
    expect(POKEDEX_TYPE_PARTNERS.get('草系')?.has('电系')).toBe(false);
    expect(canPairWithSelection(POKEDEX_TYPE_PARTNERS, '火系', ['草系'])).toBe(true);
    expect(canPairWithSelection(POKEDEX_TYPE_PARTNERS, '电系', ['草系'])).toBe(false);
    expect(canPairWithSelection(POKEDEX_TYPE_PARTNERS, '电系', [])).toBe(true);

    expect(POKEDEX_EGG_GROUP_PARTNERS.get('2')?.has('6')).toBe(true);
    expect(POKEDEX_EGG_GROUP_PARTNERS.get('2')?.has('10')).toBe(false);
    expect(canPairWithSelection(POKEDEX_EGG_GROUP_PARTNERS, '6', ['2'])).toBe(true);
    expect(canPairWithSelection(POKEDEX_EGG_GROUP_PARTNERS, '10', ['2'])).toBe(false);
    expect(POKEDEX_DUAL_HIDDEN_EGG_GROUPS).toEqual(['1']);
  });

  test('切到双选时清洗：去掉未发现蛋组与不搭配的后项，只保留合法搭配', () => {
    expect(sanitizeDualSelection(['草系', '电系', '火系'], POKEDEX_TYPE_PARTNERS)).toEqual([
      '草系',
      '火系',
    ]);
    expect(
      sanitizeDualSelection([1, 2, 10, 6], POKEDEX_EGG_GROUP_PARTNERS, POKEDEX_DUAL_HIDDEN_EGG_GROUPS),
    ).toEqual([2, 6]);
    expect(sanitizeDualSelection([1], POKEDEX_EGG_GROUP_PARTNERS, POKEDEX_DUAL_HIDDEN_EGG_GROUPS)).toEqual([]);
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

describe('ownedPetsForEntry：详情页对应背包精灵', () => {
  test('同 gameId + 同形态全部命中，保留原顺序且跨账号返回', () => {
    const first = pet({ form: '本来的样子', captureId: 'a-1' });
    const second = pet({ form: '本来的样子', account: '账号乙', captureId: 'b-1' });
    const result = ownedPetsForEntry(miaomiao, [first, second]);
    expect(result.map((item) => item.captureId)).toEqual(['a-1', 'b-1']);
  });

  test('形态不符 / 其他 gameId 不命中；陪伴形态只落在自己的条目', () => {
    const ownForm = pet({ form: '本来的样子' });
    const companion = pet({ gameId: 3891, form: '陪伴阿布的样子' });
    const wrongForm = pet({ gameId: 3001, form: '陪伴阿布的样子' });
    expect(ownedPetsForEntry(miaomiao, [companion, wrongForm])).toEqual([]);
    expect(ownedPetsForEntry(miaomiao, [ownForm, companion, wrongForm])).toEqual([ownForm]);
    expect(ownedPetsForEntry(companionMiaomiao, [ownForm, companion, wrongForm])).toEqual([companion]);
  });

  test('pet.form 为空时按 gameId 命中对应条目；未知 gameId 返回空', () => {
    const noForm = pet({ form: undefined });
    expect(ownedPetsForEntry(miaomiao, [noForm])).toEqual([noForm]);
    expect(ownedPetsForEntry(companionMiaomiao, [noForm])).toEqual([]);
    expect(ownedPetsForEntry(miaomiao, [pet({ gameId: 999999 })])).toEqual([]);
    expect(ownedPetsForEntry(miaomiao, [])).toEqual([]);
  });
});

describe('ownedPetsForEvolutionChain：详情页「我的精灵」展示同一进化链', () => {
  test('进化链标识随 species 合并进图鉴条目，喵喵一家共享同一条链', () => {
    expect(miaomiao.evolutionId).toBe('evolution_98e5367fac02');
    const chainKeys = POKEDEX_ENTRIES.filter(
      (entry) => entry.evolutionId === miaomiao.evolutionId,
    ).map((entry) => entry.key);
    expect(chainKeys).toEqual([
      'pet_000001',
      'pet_000022',
      'pet_000007',
      'pet_000536',
      'pet_000593',
    ]);
    expect(companionMiaomiao.evolutionId).not.toBe(miaomiao.evolutionId);
  });

  test('从任一链上形态进入，都返回整条链的背包精灵并保留原顺序', () => {
    const base = pet({ form: '本来的样子', captureId: 'base' });
    const stage2 = pet({ gameId: 3025, name: '喵呜', form: '本来的样子', captureId: 'stage2' });
    const stage3 = pet({ gameId: 3007, name: '魔力猫', form: '本来的样子', captureId: 'stage3' });
    const lord = pet({ gameId: 5003, name: '叶冕魔力猫', form: '本来的样子', captureId: 'lord' });
    const owned = [stage3, base, lord, stage2];
    for (const entryKey of ['pet_000001', 'pet_000022', 'pet_000007', 'pet_000536']) {
      const result = ownedPetsForEvolutionChain(byKey(entryKey), owned);
      expect(result.map((item) => item.captureId)).toEqual(['stage3', 'base', 'lord', 'stage2']);
    }
  });

  test('其他进化链 / 错形态 / 未知物种不混入；空形态按 gameId 通配且不重复', () => {
    const base = pet({ form: '本来的样子', captureId: 'base' });
    const companion = pet({ gameId: 3891, form: '陪伴阿布的样子', captureId: 'companion' });
    const wrongForm = pet({ gameId: 3001, form: '陪伴阿布的样子', captureId: 'wrong-form' });
    const unknown = pet({ gameId: 999999, captureId: 'unknown' });
    const noForm = pet({ form: undefined, captureId: 'no-form' });
    expect(ownedPetsForEvolutionChain(miaomiao, [companion, wrongForm, unknown])).toEqual([]);
    expect(ownedPetsForEvolutionChain(miaomiao, [base, companion, wrongForm, unknown, noForm])).toEqual([
      base,
      noForm,
    ]);
    expect(ownedPetsForEvolutionChain(companionMiaomiao, [base, companion, wrongForm])).toEqual([
      companion,
    ]);
    expect(ownedPetsForEvolutionChain(miaomiao, [])).toEqual([]);
  });

  test('链标识缺失时退化为按当前条目匹配', () => {
    const noEvolution = { ...miaomiao, evolutionId: '' };
    const base = pet({ form: '本来的样子' });
    const stage2 = pet({ gameId: 3025, name: '喵呜', form: '本来的样子' });
    expect(ownedPetsForEvolutionChain(noEvolution, [base, stage2])).toEqual([base]);
  });
});

describe('filterPokedex：搜索 / 常驻筛选 / 高级筛选 / AND 组合', () => {
  test('默认筛选返回全部 685 条且保持原顺序', () => {
    expect(DEFAULT_POKEDEX_FILTERS).toEqual({
      query: '',
      types: [],
      typeMode: 'multi',
      eggGroups: [],
      eggGroupMode: 'multi',
      owned: 'all',
      stage: null,
      nature: null,
      shinyOnly: false,
    });
    const result = filterPokedex(POKEDEX_ENTRIES, DEFAULT_POKEDEX_FILTERS, () => 0);
    expect(result).toHaveLength(783);
    expect(result[0]).toBe(POKEDEX_ENTRIES[0]);
    expect(result[782]).toBe(POKEDEX_ENTRIES[782]);
  });

  test('搜索 喵：按同进化链/同蛋家族聚合，命中 16 条', () => {
    const result = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, query: '喵' }, () => 0);
    expect(result).toHaveLength(16);
    // 先按编号、同编号保持数据顺序；同链的魔力猫、化蝶等也随家族命中
    expect(result.map((entry) => entry.key)).toEqual([
      'pet_000001',
      'pet_000715',
      'pet_000022',
      'pet_000716',
      'pet_000007',
      'pet_000717',
      'pet_000536',
      'pet_000593',
      'pet_000802',
      'pet_000805',
      'pet_000122',
      'pet_000123',
      'pet_000124',
      'pet_000371',
      'pet_000372',
      'pet_000373',
    ]);
    const formOnly = result.find((entry) => entry.key === 'pet_000372');
    expect(formOnly?.name).toBe('化蝶');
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
    expect(spaces).toHaveLength(783);
  });

  test('搜索编号 002 命中同家族编号 002~004 的 10 个形态', () => {
    const result = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, query: '002' }, () => 0);
    expect(result.map((entry) => entry.key)).toEqual([
      'pet_000001',
      'pet_000715',
      'pet_000022',
      'pet_000716',
      'pet_000007',
      'pet_000717',
      'pet_000536',
      'pet_000593',
      'pet_000802',
      'pet_000805',
    ]);
  });

  test('搜索形态 本来的样子 命中同家族带该形态的相关条目', () => {
    const result = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, query: '本来的样子' },
      () => 0,
    );
    expect(result.length).toBeGreaterThanOrEqual(38);
    expect(result.some((entry) => entry.form === '本来的样子')).toBe(true);
  });

  test('系别单选 草系：112 条且每条都含草系', () => {
    const result = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, types: ['草系'] }, () => 0);
    expect(result).toHaveLength(112);
    expect(result.every((entry) => entry.types.includes('草系'))).toBe(true);
    expect(result.some((entry) => entry.key === 'pet_000001')).toBe(true);
  });

  test('蛋组 2（巨灵组）：118 条且每条 eggGroups 含 2', () => {
    const result = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, eggGroups: [2] }, () => 0);
    expect(result).toHaveLength(118);
    expect(result.every((entry) => entry.eggGroups.includes(2))).toBe(true);
  });

  test('阶数 1 与 4 各自命中对应 stage 的条目（283 / 79）', () => {
    const stage1 = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, stage: 1 }, () => 0);
    expect(stage1).toHaveLength(283);
    expect(stage1.every((entry) => entry.stage === 1)).toBe(true);
    const stage4 = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, stage: 4 }, () => 0);
    expect(stage4).toHaveLength(79);
    expect(stage4.every((entry) => entry.stage === 4)).toBe(true);
  });

  test('性格 踏实：推荐性格或孵蛋推荐性格任一命中', () => {
    expect(POKEDEX_NATURES).toContain('踏实');
    const result = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, nature: '踏实' }, () => 0);
    expect(result.length).toBeGreaterThan(0);
    expect(result.length).toBeLessThan(783);
    expect(result.every((entry) => natureMatches(entry, '踏实'))).toBe(true);
    expect(result.some((entry) => entry.key === 'pet_000001')).toBe(true);
    const without = POKEDEX_ENTRIES.find((entry) => !natureMatches(entry, '踏实'));
    expect(without).toBeTruthy();
    expect(result.some((entry) => entry.key === without!.key)).toBe(false);
  });

  test('异色：只保留 hasShiny 的条目，并与阶数/系别 AND 组合', () => {
    const all = filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, shinyOnly: true }, () => 0);
    expect(all.length).toBeGreaterThan(200);
    expect(all.every((entry) => entry.hasShiny)).toBe(true);
    // 喵喵（pet_000001）数据里不可异色，开启异色后不出现
    expect(all.some((entry) => entry.key === 'pet_000001')).toBe(false);
    expect(POKEDEX_ENTRIES.find((entry) => entry.key === 'pet_000001')?.hasShiny).toBe(false);

    const stage1 = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, shinyOnly: true, stage: 1 },
      () => 0,
    );
    expect(stage1.length).toBeGreaterThan(0);
    expect(stage1.every((entry) => entry.hasShiny && entry.stage === 1)).toBe(true);
    const stage4 = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, shinyOnly: true, stage: 4 },
      () => 0,
    );
    expect(stage4.length).toBeGreaterThan(0);
    expect(stage4.every((entry) => entry.hasShiny && entry.stage === 4)).toBe(true);
    const grass = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, shinyOnly: true, types: ['草系'] },
      () => 0,
    );
    expect(grass.length).toBeGreaterThan(0);
    expect(grass.every((entry) => entry.hasShiny && entry.types.includes('草系'))).toBe(true);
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
    expect(unowned).toHaveLength(781);
    expect(unowned.some((entry) => entry.key === 'pet_000001')).toBe(false);
    expect(unowned.some((entry) => entry.key === 'pet_000715')).toBe(true);
    const all = filterPokedex(POKEDEX_ENTRIES, DEFAULT_POKEDEX_FILTERS, lookup);
    expect(all).toHaveLength(783);
  });

  test('多条件 AND：喵 + 草系 + 阶数 1 + 蛋组 6 + 已拥有；任一不满足即空', () => {
    const counts = ownedCountsByEntry(POKEDEX_ENTRIES, [
      pet({ form: '本来的样子' }),
      pet({ gameId: 3891, form: '陪伴阿布的样子' }),
    ]);
    const lookup = (key: string) => counts.get(key) ?? 0;
    const result = filterPokedex(
      POKEDEX_ENTRIES,
      {
        query: '喵',
        types: ['草系'],
        typeMode: 'multi',
        eggGroups: [6],
        eggGroupMode: 'multi',
        owned: 'owned',
        stage: 1,
        nature: null,
        shinyOnly: false,
      },
      lookup,
    );
    expect(result.map((entry) => entry.key)).toEqual(['pet_000001', 'pet_000715']);
    const withNature = filterPokedex(
      POKEDEX_ENTRIES,
      {
        query: '喵',
        types: ['草系'],
        typeMode: 'multi',
        eggGroups: [6],
        eggGroupMode: 'multi',
        owned: 'owned',
        stage: 1,
        nature: '踏实',
        shinyOnly: false,
      },
      lookup,
    );
    expect(withNature.map((entry) => entry.key)).toEqual(['pet_000001']);
    // 任一条件改成不满足 → 结果为空
    const misses = [
      { ...DEFAULT_POKEDEX_FILTERS, query: '喵', types: ['火系'], eggGroups: [6], owned: 'owned' as const, stage: 1 },
      { ...DEFAULT_POKEDEX_FILTERS, query: '喵', types: ['草系'], eggGroups: [2], owned: 'owned' as const, stage: 1 },
      { ...DEFAULT_POKEDEX_FILTERS, query: '喵', types: ['草系'], eggGroups: [6], owned: 'owned' as const, stage: 4 },
      { ...DEFAULT_POKEDEX_FILTERS, query: '喵', types: ['草系'], eggGroups: [6], owned: 'owned' as const, stage: 1, shinyOnly: true },
      { ...DEFAULT_POKEDEX_FILTERS, query: '喵', types: ['草系'], eggGroups: [6], owned: 'unowned' as const, stage: 1 },
      { ...DEFAULT_POKEDEX_FILTERS, query: '不存在', types: ['草系'], eggGroups: [6], owned: 'owned' as const, stage: 1 },
    ];
    for (const filters of misses) {
      expect(filterPokedex(POKEDEX_ENTRIES, filters, lookup)).toEqual([]);
    }
  });

  test('系别多选默认取并集；双系别取交集且最多同时命中两个系别', () => {
    const multi = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, types: ['草系', '火系'], typeMode: 'multi' },
      () => 0,
    );
    expect(multi.length).toBeGreaterThan(112);
    expect(multi.every((entry) => entry.types.includes('草系') || entry.types.includes('火系'))).toBe(true);
    expect(multi.some((entry) => entry.types.includes('草系'))).toBe(true);
    expect(multi.some((entry) => entry.types.includes('火系'))).toBe(true);

    const dual = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, types: ['草系', '火系'], typeMode: 'dual' },
      () => 0,
    );
    expect(dual.length).toBeGreaterThan(0);
    expect(dual.every((entry) => entry.types.includes('草系') && entry.types.includes('火系'))).toBe(true);

    const singleDual = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, types: ['草系'], typeMode: 'dual' },
      () => 0,
    );
    expect(singleDual).toHaveLength(112);
    // 空数组 = 不限制，模式不影响结果
    expect(
      filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, types: [], typeMode: 'dual' }, () => 0),
    ).toHaveLength(783);
  });

  test('蛋组多选取并集；双蛋组取交集；多选与双选都不改变原有其它筛选', () => {
    const multi = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, eggGroups: [2, 6], eggGroupMode: 'multi' },
      () => 0,
    );
    expect(multi.length).toBeGreaterThan(118);
    expect(multi.every((entry) => entry.eggGroups.includes(2) || entry.eggGroups.includes(6))).toBe(true);

    const dual = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, eggGroups: [2, 6], eggGroupMode: 'dual' },
      () => 0,
    );
    expect(dual.length).toBeGreaterThan(0);
    expect(dual.every((entry) => entry.eggGroups.includes(2) && entry.eggGroups.includes(6))).toBe(true);

    expect(
      filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, eggGroups: [], eggGroupMode: 'dual' }, () => 0),
    ).toHaveLength(783);
  });

  test('反向：无匹配 → 空数组；非法/超长空白查询不崩溃', () => {
    expect(
      filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, query: 'zzz不存在的精灵' }, () => 0),
    ).toEqual([]);
    expect(
      filterPokedex(POKEDEX_ENTRIES, { ...DEFAULT_POKEDEX_FILTERS, query: ' '.repeat(2000) }, () => 0),
    ).toHaveLength(783);
    expect(filterPokedex([], DEFAULT_POKEDEX_FILTERS, () => 0)).toEqual([]);
  });
});

describe('sortPokedex：编号与六维排序、正序倒序、缺失值与稳定性', () => {
  test('默认编号正序与原顺序一致；编号倒序数字从大到小且同编号保持原形态顺序', () => {
    const asc = sortPokedex(POKEDEX_ENTRIES, 'number', 'asc');
    expect(asc).toEqual([...POKEDEX_ENTRIES]);
    const desc = sortPokedex(POKEDEX_ENTRIES, 'number', 'desc');
    expect(desc).toHaveLength(783);
    expect(desc.map((entry) => entry.key).slice(0, 5)).toEqual([
      'pet_000695',
      'pet_000694',
      'pet_000749',
      'pet_000748',
      'pet_000747',
    ]);
    for (let i = 1; i < desc.length; i += 1) {
      expect(Number(desc[i - 1].number)).toBeGreaterThanOrEqual(Number(desc[i].number));
    }
    expect(desc.slice(-5).map((entry) => entry.key)).toEqual([
      'pet_000004',
      'pet_000558',
      'pet_000559',
      'pet_000560',
      'pet_000561',
    ]);
    // 同编号 493 的两种形态保持原始相对顺序，不被倒序反转
    expect(desc.findIndex((entry) => entry.key === 'pet_000710')).toBeLessThan(
      desc.findIndex((entry) => entry.key === 'pet_000714'),
    );
    // 不修改入参
    expect(POKEDEX_ENTRIES[0].key).toBe('pet_000004');
  });

  test('六维正序 / 倒序按数值排序；同值稳定；样例取值与预期一致', () => {
    const expectedAscTop: Record<string, string[]> = {
      hp: ['pet_000122', 'pet_000123', 'pet_000371'],
      atk: ['pet_000591', 'pet_000134', 'pet_000135'],
      def: ['pet_000050', 'pet_000204', 'pet_000051'],
      spa: ['pet_000240', 'pet_000081', 'pet_000384'],
      spd: ['pet_000050', 'pet_000525', 'pet_000586'],
      spe: ['pet_000050', 'pet_000525', 'pet_000183'],
    };
    const expectedDescTop: Record<string, string[]> = {
      hp: ['pet_000402', 'pet_000635', 'pet_000401'],
      atk: ['pet_000576', 'pet_000556', 'pet_000550'],
      def: ['pet_000574', 'pet_000578', 'pet_000554'],
      spa: ['pet_000535', 'pet_000331', 'pet_000555'],
      spd: ['pet_000554', 'pet_000430', 'pet_000524'],
      spe: ['pet_000348', 'pet_000593', 'pet_000805'],
    };
    for (const { key } of POKEDEX_STAT_LABELS) {
      const asc = sortPokedex(POKEDEX_ENTRIES, key, 'asc');
      const desc = sortPokedex(POKEDEX_ENTRIES, key, 'desc');
      expect(asc).toHaveLength(783);
      expect(desc).toHaveLength(783);
      expect(asc.slice(0, 3).map((entry) => entry.key)).toEqual(expectedAscTop[key]);
      expect(desc.slice(0, 3).map((entry) => entry.key)).toEqual(expectedDescTop[key]);
      for (let i = 1; i < asc.length; i += 1) {
        expect(asc[i - 1].stats![key]).toBeLessThanOrEqual(asc[i].stats![key]);
      }
      for (let i = 1; i < desc.length; i += 1) {
        expect(desc[i - 1].stats![key]).toBeGreaterThanOrEqual(desc[i].stats![key]);
      }
    }
  });

  test('缺六维数据的条目无论正序倒序都排在最后；同值保持传入顺序', () => {
    const missing = { ...POKEDEX_ENTRIES[0], key: 'missing-stats', stats: null };
    const entries = [missing, ...POKEDEX_ENTRIES.slice(1, 4)];
    for (const direction of ['asc', 'desc'] as const) {
      const sorted = sortPokedex(entries, 'hp', direction);
      expect(sorted[sorted.length - 1].key).toBe('missing-stats');
    }
    const equalStats = { ...POKEDEX_ENTRIES[1], key: 'same-hp', stats: { ...POKEDEX_ENTRIES[1].stats! } };
    const tied = sortPokedex([POKEDEX_ENTRIES[1], equalStats], 'hp', 'desc');
    expect(tied.map((entry) => entry.key)).toEqual([POKEDEX_ENTRIES[1].key, 'same-hp']);
  });
});
