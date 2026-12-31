import { describe, expect, test } from 'vitest';
import {
  buildChainSearchIndex,
  buildTagIndex,
  chainKeyOf,
  classifyGrade,
  classifyMother,
  computeFacetCounts,
  countTargetMedals,
  DEFAULT_HEIGHT_RANGE,
  filterByTags,
  gradeLabel,
  groupMothersByEgg,
  matchesTargetGrade,
  matchesHeightRange,
  singleMedalsOfPet,
  targetBodyOfGrade,
  targetVoiceOfGrade,
} from './petFilters';
import { species as realSpecies } from '../data/catalog';
import { bodyGradeOf, breedingBodyGradeOf } from '../shared/bodySize.js';
import type { OwnedPet, SpeciesEntry } from './types';

const speciesByGameId = new Map<number, SpeciesEntry>([
  { key: 'a', gameId: 101, name: 'A', number: '001', eggGroups: [2], eggGameId: 101 },
  { key: 'b', gameId: 102, name: 'B', number: '002', eggGroups: [5, 6], eggGameId: 102 }, // 双蛋组
  { key: 'c', gameId: 103, name: 'C', number: '003', eggGroups: [1], eggGameId: 103 }, // 未发现组
  { key: 's1', gameId: 301, name: 'S1', number: '004', eggGroups: [2], eggGameId: 301 },
  { key: 's2', gameId: 302, name: 'S2', number: '005', eggGroups: [2], eggGameId: 302 },
  { key: 's3', gameId: 303, name: 'S3', number: '006', eggGroups: [2], eggGameId: 303 },
  { key: 'r1', gameId: 304, name: 'R1', number: '007', eggGroups: [2], eggGameId: 301, form: '枯水期' },
  { key: 'l1', gameId: 305, name: 'L1', number: '008', eggGroups: [2], eggGameId: 305, isLordEvolution: true, form: '首领形态' },
].map((s) => [s.gameId, s] as const));

const eggGroupNames: Record<number, string> = {
  1: '未发现',
  2: '巨灵组',
  5: '天空组',
  6: '动物组',
};

const pet = (partial: Partial<OwnedPet>): OwnedPet => ({
  gameId: 101,
  name: 'x',
  gender: '公',
  nature: '固执',
  voiceDb: 0,
  medalBody: '',
  isShiny: false,
  account: '账号A',
  ...partial,
});

const owned: OwnedPet[] = [
  pet({ gameId: 101, gender: '公', nature: '固执', voiceDb: 100, medalBody: '大块头', account: '账号A' }),
  pet({ gameId: 102, gender: '母', nature: '开朗', voiceDb: 96, medalBody: '', account: '账号B' }),
  pet({ gameId: 103, gender: '未知', nature: '踏实', voiceDb: 40, medalBody: '小不点', account: '账号A' }),
];

describe('buildTagIndex', () => {
  test('账号标签按账号分组', () => {
    const result = buildTagIndex(owned, speciesByGameId, eggGroupNames);
    expect(result.index['account:账号A']).toEqual([0, 2]);
    expect(result.index['account:账号B']).toEqual([1]);
  });

  test('体型 / 声音 / 性别 / 异色标签', () => {
    const result = buildTagIndex(owned, speciesByGameId, eggGroupNames);
    expect(result.index['body:大块头']).toEqual([0]);
    expect(result.index['voice:+100']).toEqual([0]); // 满分按方向拆开
    expect(result.index['voice:婉转声']).toEqual([0, 1]); // 96~100
    expect(result.index['gender:公']).toEqual([0]);
    expect(result.index['gender:母']).toEqual([1]);
    expect(result.index['gender:未知']).toBeUndefined(); // 2026-10-04 去掉「未知」性别标签
    expect(result.index['shiny:异色']).toEqual([]); // 无命中但标签仍存在
    expect(result.index['shiny:炫彩']).toEqual([]);
    expect(result.index['shiny:异色炫彩']).toEqual([]);
  });

  test('异色炫彩既算炫彩也算异色：单独筛炫彩/异色不能把它排除（2026-11-22 用户口径）', () => {
    const combo = pet({ gameId: 301, isShiny: true, isColorful: true, account: '账号E' });
    const colorfulOnly = pet({ gameId: 302, isShiny: false, isColorful: true, account: '账号E' });
    const shinyOnly = pet({ gameId: 303, isShiny: true, isColorful: false, account: '账号E' });
    const result = buildTagIndex([combo, colorfulOnly, shinyOnly], speciesByGameId, eggGroupNames);

    // 三只都能被自己的专属标签命中
    expect(result.index['shiny:异色炫彩']).toEqual([0]);
    expect(result.index['shiny:炫彩']).toEqual([0, 1]);
    expect(result.index['shiny:异色']).toEqual([0, 2]);

    // 筛「炫彩」能出异色炫彩那只；筛「异色」也能出
    expect(filterByTags(result.index, ['shiny:炫彩'])).toEqual([0, 1]);
    expect(filterByTags(result.index, ['shiny:异色'])).toEqual([0, 2]);
    // 只筛「异色炫彩」仍然只出它自己
    expect(filterByTags(result.index, ['shiny:异色炫彩'])).toEqual([0]);
    expect(result.tagCounts['shiny:炫彩']).toBe(2);
    expect(result.tagCounts['shiny:异色']).toBe(2);
  });

  test('异色口径：地区形态异色是合法异色，首领异色不算异色', () => {
    const normalShiny = pet({ gameId: 303, isShiny: true, isColorful: false, account: '账号E' });
    const regionShiny = pet({ gameId: 304, isShiny: true, isColorful: false, account: '账号E' });
    const lordShiny = pet({ gameId: 305, isShiny: true, isColorful: true, account: '账号E' });
    const plain = pet({ gameId: 101, isShiny: false, account: '账号E' });
    const result = buildTagIndex([normalShiny, regionShiny, lordShiny, plain], speciesByGameId, eggGroupNames);

    expect(result.index['shiny:异色']).toEqual([0, 1]);
    expect(result.index['shiny:异色炫彩']).toEqual([]);
    // 首领炫彩只按普通炫彩算，不进异色
    expect(result.index['shiny:炫彩']).toEqual([2]);
    expect(filterByTags(result.index, ['shiny:异色'])).toEqual([0, 1]);
    expect(filterByTags(result.index, ['shiny:炫彩'])).toEqual([2]);
  });

  test('粗嗓门标签命中 ≤-96 分贝，且 -100 单独成一档（2026-10-05 修正过宽）', () => {
    const rough = pet({ gameId: 101, gender: '公', nature: '固执', voiceDb: -100, medalBody: '大块头', account: '账号C' });
    // -50 不是粗嗓门（旧实现 voiceDb<0 会误标）
    const harsh = pet({ gameId: 104, gender: '母', nature: '开朗', voiceDb: -50, medalBody: '', account: '账号D' });
    const edge = pet({ gameId: 105, gender: '母', nature: '踏实', voiceDb: -96, medalBody: '', account: '账号E' });
    const result = buildTagIndex([...owned, rough, harsh, edge], speciesByGameId, eggGroupNames);
    expect(result.index['voice:-100']).toEqual([3]);
    expect(result.index['voice:粗嗓门']).toEqual([3, 5]); // -100 与 -96；-50 不算
  });

  test('身高到顶 / 到底单独成标签：满身高 = 身高 100%，零身高 = 身高 0%', () => {
    const full = pet({ gameId: 101, gender: '母', heightPercent: 100, weightPercent: 100 });
    const zero = pet({ gameId: 102, gender: '母', heightPercent: 0, weightPercent: 2 });
    const near = pet({ gameId: 103, gender: '母', heightPercent: 99.5, weightPercent: 90 });
    const result = buildTagIndex([...owned, full, zero, near], speciesByGameId, eggGroupNames);

    expect(result.index['body:满身高']).toEqual([3]);
    expect(result.index['body:零身高']).toEqual([4]);
    // 没到顶 / 到底的不进这两个标签，避免把「接近满身高」也当成满身高
    expect(result.index['body:满身高']).not.toContain(5);
    const bodyLabels = result.tags.filter((tag) => tag.kind === 'body').map((tag) => tag.label);
    expect(new Set(bodyLabels)).toEqual(
      new Set(['大块头', '小不点', '满体重', '零体重', '满身高', '零身高']),
    );
  });

  test('体型和声音的极限标签只命中对应最大 / 最小值', () => {
    const bigMax = pet({ gender: '公', medalBody: '大块头', weightPercent: 100, voiceDb: 100 });
    const smallMin = pet({ gender: '母', medalBody: '小不点', weightPercent: 0, voiceDb: -100 });
    const near = pet({ gender: '母', medalBody: '大块头', weightPercent: 99.99, voiceDb: 99 });
    const result = buildTagIndex([...owned, bigMax, smallMin, near], speciesByGameId, eggGroupNames);

    expect(result.index['body:满体重']).toEqual([3]);
    expect(result.index['body:零体重']).toEqual([4]);
    expect(result.index['voice:+100']).toEqual([0, 3]);
    expect(result.index['voice:-100']).toEqual([4]);
  });

  test('双蛋组精灵在两个蛋组标签都命中', () => {
    const result = buildTagIndex(owned, speciesByGameId, eggGroupNames);
    expect(result.index['eggGroup:5']).toEqual([1]);
    expect(result.index['eggGroup:6']).toEqual([1]);
    expect(result.index['eggGroup:1']).toBeUndefined(); // 未发现组被排除
  });

  test('性格标签按性格分组', () => {
    const result = buildTagIndex(owned, speciesByGameId, eggGroupNames);
    expect(result.index['nature:固执']).toEqual([0]);
    expect(result.index['nature:开朗']).toEqual([1]);
    expect(result.index['nature:踏实']).toEqual([2]);
  });

  test('命中数为 0 的固定标签仍出现在 tags 且 tagCounts 为 0', () => {
    const result = buildTagIndex(owned, speciesByGameId, eggGroupNames);
    const shiny = result.tags.find((t) => t.id === 'shiny:异色');
    expect(shiny).toBeDefined();
    expect(result.tagCounts['shiny:异色']).toBe(0);
  });
});

describe('filterByTags', () => {
  test('叠加筛选取交集', () => {
    const result = buildTagIndex(owned, speciesByGameId, eggGroupNames);
    expect(filterByTags(result.index, ['body:大块头', 'voice:+100'])).toEqual([0]);
    expect(filterByTags(result.index, ['account:账号A', 'nature:固执'])).toEqual([0]);
  });

  test('未选任何标签时返回空数组', () => {
    const result = buildTagIndex(owned, speciesByGameId, eggGroupNames);
    expect(filterByTags(result.index, [])).toEqual([]);
  });

  test('同类标签取并集：同时选多个账号不再得到空结果', () => {
    const result = buildTagIndex(owned, speciesByGameId, eggGroupNames);
    expect(filterByTags(result.index, ['account:账号A', 'account:账号B'])).toEqual([0, 1, 2]);
  });

  test('不同类之间仍是交集', () => {
    const result = buildTagIndex(owned, speciesByGameId, eggGroupNames);
    expect(filterByTags(result.index, ['account:账号A', 'account:账号B', 'gender:公'])).toEqual([0]);
  });

  test('蛋组同类多选取并集', () => {
    const result = buildTagIndex(owned, speciesByGameId, eggGroupNames);
    expect(filterByTags(result.index, ['eggGroup:5', 'eggGroup:6'])).toEqual([1]);
  });

  test('母本跳转的体型并集：奖牌与身高到顶 / 到底都能命中', () => {
    // 有奖牌但身高不是极端的（真实数据里存在），以及无奖牌但身高 100% / 0% 的，
    // 都要被同一组筛选（大块头 + 满身高）收进来。
    const medalNear = pet({
      gender: '母',
      voiceDb: 100,
      medalBody: '大块头',
      heightPercent: 98.48,
      weightPercent: 98.4,
    });
    const heightFull = pet({
      gender: '母',
      voiceDb: 100,
      medalBody: '',
      heightPercent: 100,
      weightPercent: 95,
    });
    const result = buildTagIndex([medalNear, heightFull], speciesByGameId, eggGroupNames);

    expect(
      filterByTags(result.index, ['gender:母', 'body:大块头', 'body:满身高', 'voice:+100']),
    ).toEqual([0, 1]);
  });
});

describe('computeFacetCounts（动态标签数量）', () => {
  const result = buildTagIndex(owned, speciesByGameId, eggGroupNames);

  test('没选任何标签时等于全库计数', () => {
    const counts = computeFacetCounts(result.index, []);
    expect(counts['gender:公']).toBe(1);
    expect(counts['gender:母']).toBe(1);
    expect(counts['body:大块头']).toBe(1);
  });

  test('选中「大块头」后，公母数量变成大块头里的公母数量', () => {
    const counts = computeFacetCounts(result.index, ['body:大块头']);
    expect(counts['gender:公']).toBe(1);
    expect(counts['gender:母']).toBe(0); // 0 的标签由界面置灰
    expect(counts['voice:+100']).toBe(1);
    expect(counts['shiny:异色']).toBe(0);
  });

  test('同类计数排除本类已选，方便在同类里切换或多选', () => {
    const counts = computeFacetCounts(result.index, ['account:账号A']);
    expect(counts['account:账号A']).toBe(2);
    expect(counts['account:账号B']).toBe(1);
  });

  test('同时选中多个账号时，其他类的计数按并集结果算', () => {
    const counts = computeFacetCounts(result.index, ['account:账号A', 'account:账号B']);
    expect(counts['gender:母']).toBe(1);
    expect(counts['body:小不点']).toBe(1);
  });

  test('身高范围限制其他筛选项的计数', () => {
    const counts = computeFacetCounts(result.index, [], [0, 2]);
    expect(counts['gender:公']).toBe(1);
    expect(counts['gender:母']).toBe(0);
    expect(counts['body:小不点']).toBe(1);
  });
});

describe('matchesHeightRange', () => {
  test('默认范围不排除缺少身高数据的精灵', () => {
    expect(matchesHeightRange(undefined, DEFAULT_HEIGHT_RANGE)).toBe(true);
  });

  test('限制范围时按上下界包含匹配', () => {
    expect(matchesHeightRange(0, { min: 0, max: 0 })).toBe(true);
    expect(matchesHeightRange(0.01, { min: 0, max: 0 })).toBe(false);
    expect(matchesHeightRange(75, { min: 25, max: 75 })).toBe(true);
    expect(matchesHeightRange(undefined, { min: 25, max: 75 })).toBe(false);
  });
});

describe('classifyMother（母本分级）', () => {
  test('奖牌 / 展示口径仍要求身高与体重同时满足，只有孵蛋口径才只看身高', () => {
    expect(bodyGradeOf({ heightPercent: 100, weightPercent: 60 })).toBe('');
    expect(bodyGradeOf({ heightPercent: 100, weightPercent: 96 })).toBe('大块头');
    expect(bodyGradeOf({ heightPercent: 0, weightPercent: 6 })).toBe('');
    expect(breedingBodyGradeOf({ heightPercent: 100, weightPercent: 60 })).toBe('大块头');
    expect(breedingBodyGradeOf({ heightPercent: 0, weightPercent: 40 })).toBe('小不点');
  });
  test('大块头 + 100dB、追满分 = 大婉', () => {
    expect(classifyMother(pet({ gender: '母', medalBody: '大块头', voiceDb: 100 }), 'perfect')).toBe(
      '大婉',
    );
  });

  test('追满分 4 档按体型与声音方向细分（都要求 |dB| == 100）', () => {
    expect(classifyMother(pet({ gender: '母', medalBody: '大块头', voiceDb: 100 }), 'perfect')).toBe('大婉');
    expect(classifyMother(pet({ gender: '母', medalBody: '小不点', voiceDb: 100 }), 'perfect')).toBe('小婉');
    expect(classifyMother(pet({ gender: '母', medalBody: '大块头', voiceDb: -100 }), 'perfect')).toBe('大粗');
    expect(classifyMother(pet({ gender: '母', medalBody: '小不点', voiceDb: -100 }), 'perfect')).toBe('小粗');
  });

  test('追满分下不够满分的一律算其他（96~99 那类不统计）', () => {
    expect(classifyMother(pet({ gender: '母', medalBody: '大块头', voiceDb: 99 }), 'perfect')).toBe('其他');
    expect(classifyMother(pet({ gender: '母', medalBody: '大块头', voiceDb: 98 }), 'perfect')).toBe('其他');
    expect(classifyMother(pet({ gender: '母', medalBody: '小不点', voiceDb: 96 }), 'perfect')).toBe('其他');
    expect(classifyMother(pet({ gender: '母', medalBody: '大块头', voiceDb: -97 }), 'perfect')).toBe('其他');
  });

  test('追双牌下 96~99 也够档（拿声音牌即可）', () => {
    expect(classifyMother(pet({ gender: '母', medalBody: '大块头', voiceDb: 97 }), 'medal')).toBe('大婉');
    expect(classifyMother(pet({ gender: '母', medalBody: '小不点', voiceDb: 96 }), 'medal')).toBe('小婉');
    expect(classifyMother(pet({ gender: '母', medalBody: '大块头', voiceDb: -99 }), 'medal')).toBe('大粗');
  });

  test('档位用孵蛋口径：无奖牌时身高到顶 / 到底即可，不再要求体重', () => {
    expect(
      classifyMother(
        pet({ gender: '母', medalBody: '', heightPercent: 100, weightPercent: 55, voiceDb: 100 }),
        'perfect',
      ),
    ).toBe('大婉');
    expect(
      classifyMother(
        pet({ gender: '母', medalBody: '', heightPercent: 0, weightPercent: 45, voiceDb: 100 }),
        'perfect',
      ),
    ).toBe('小婉');
    expect(
      classifyMother(
        pet({ gender: '母', medalBody: '', heightPercent: 99, weightPercent: 100, voiceDb: 100 }),
        'perfect',
      ),
    ).toBe('其他');
  });

  test('只有单牌或没有牌的算其他', () => {
    expect(classifyMother(pet({ gender: '母', medalBody: '大块头', voiceDb: 40 }), 'perfect')).toBe('其他');
    expect(classifyMother(pet({ gender: '母', medalBody: '', voiceDb: 100 }), 'perfect')).toBe('其他');
    expect(classifyMother(pet({ gender: '母', medalBody: '小不点', voiceDb: 0 }), 'perfect')).toBe('其他');
    // 追双牌同样要求体型牌
    expect(classifyMother(pet({ gender: '母', medalBody: '', voiceDb: 100 }), 'medal')).toBe('其他');
  });

  test('非母本返回 null', () => {
    expect(classifyMother(pet({ gender: '公', medalBody: '大块头', voiceDb: 100 }), 'perfect')).toBeNull();
  });

  test('同一链有多只母本时取等级最高的那档', () => {
    const mothers = [
      pet({ gameId: 101, gender: '母', medalBody: '小不点', voiceDb: 98 }),
      pet({ gameId: 101, gender: '母', medalBody: '大块头', voiceDb: 100 }),
    ];
    const groups = groupMothersByEgg(mothers, speciesByGameId, [], 'perfect');
    expect(groups[0].motherClass).toBe('大婉');
  });
});

describe('gradeLabel（档位显示名随模式）', () => {
  test('追满分带「满分」前缀', () => {
    expect(gradeLabel('大婉', 'perfect')).toBe('满分大婉');
    expect(gradeLabel('小粗', 'perfect')).toBe('满分小粗');
  });

  test('追双牌直接用简名', () => {
    expect(gradeLabel('大婉', 'medal')).toBe('大婉');
    expect(gradeLabel('小粗', 'medal')).toBe('小粗');
  });
});

describe('classifyGrade（档位判定随模式）', () => {
  test('97dB 大块头：追双牌算大婉，追满分不算', () => {
    const nearFull = pet({ gender: '母', medalBody: '大块头', voiceDb: 97 });
    expect(classifyGrade(nearFull, 'medal')).toBe('大婉');
    expect(classifyGrade(nearFull, 'perfect')).toBeNull();
  });

  test('正好 96dB 小不点负值：追双牌算小粗', () => {
    const justMedal = pet({ gender: '母', medalBody: '小不点', voiceDb: -96 });
    expect(classifyGrade(justMedal, 'medal')).toBe('小粗');
    expect(classifyGrade(justMedal, 'perfect')).toBeNull();
  });

  test('两种模式都要求体型牌', () => {
    const noBody = pet({ gender: '母', medalBody: '', voiceDb: 100 });
    expect(classifyGrade(noBody, 'medal')).toBeNull();
    expect(classifyGrade(noBody, 'perfect')).toBeNull();
  });

  test('没有体型奖牌时身高 100% / 0% 等效体型；已有奖牌时以奖牌为准', () => {
    // 无奖牌时精确的身高极值直接等效体型，不再校验体重。
    expect(
      classifyGrade(
        pet({ medalBody: '', heightPercent: 100, weightPercent: 1, voiceDb: 100 }),
        'perfect',
      ),
    ).toBe('大婉');
    expect(
      classifyGrade(
        pet({ medalBody: '', heightPercent: 0, weightPercent: 99, voiceDb: -100 }),
        'perfect',
      ),
    ).toBe('小粗');
    // 身高不在极值时不等效体型。
    expect(
      classifyGrade(
        pet({ medalBody: '', heightPercent: 96.4, weightPercent: 99, voiceDb: 100 }),
        'perfect',
      ),
    ).toBeNull();
    // 奖牌仍优先：小不点奖牌不会因身高 100% 变成大块头。
    expect(
      classifyGrade(
        pet({ medalBody: '小不点', heightPercent: 100, weightPercent: 100, voiceDb: 100 }),
        'perfect',
      ),
    ).toBe('小婉');
  });
});

describe('groupMothersByEgg（母本清单按「蛋」分组）', () => {
  const speciesByGameId2 = new Map<number, SpeciesEntry>([
    { key: 'x', gameId: 201, name: '岚鸟', form: '春天的样子', number: '020', evolutionId: 'evo_spring', eggGroups: [5], eggGameId: 201 },
    { key: 'y', gameId: 202, name: '岚鸟', form: '夏天的样子', number: '020', evolutionId: 'evo_summer', eggGroups: [5], eggGameId: 202 },
  ].map((s) => [s.gameId, s] as const));

  test('同一颗蛋的多只母本归为一组，collected 为 true 的排前面', () => {
    const owned2: OwnedPet[] = [
      pet({ gameId: 202, gender: '公' }), // 夏天的蛋，无母本
      pet({ gameId: 201, gender: '母' }), // 春天的蛋，母本1
      pet({ gameId: 201, gender: '母' }), // 春天的蛋，母本2
    ];
    const groups = groupMothersByEgg(owned2, speciesByGameId2, [], 'perfect');
    expect(groups[0].chainKey).toBe('egg:201');
    expect(groups[0].collected).toBe(true);
    expect(groups[0].memberIndexes).toEqual([1, 2]);
    expect(groups[1].chainKey).toBe('egg:202');
    expect(groups[1].collected).toBe(false);
  });

  test('区分优质母本：追满分下大块头 + 满分的母本才算 quality', () => {
    const groups = groupMothersByEgg(owned, speciesByGameId, [], 'perfect');
    // [0] 是大块头满分公，不是母本 → 该蛋未收集、也非优质
    const maleOnly = groups.find((g) => g.chainKey === 'egg:101');
    expect(maleOnly?.collected).toBe(false);
    expect(maleOnly?.quality).toBe(false);
    // [1] 是 96dB 母本（无体型牌）：算已收集，但追满分下不够档
    const weakMother = groups.find((g) => g.chainKey === 'egg:102');
    expect(weakMother?.collected).toBe(true);
    expect(weakMother?.quality).toBe(false);
  });

  test('追双牌下 96~99 的合格母本也算 quality', () => {
    const owned: OwnedPet[] = [
      pet({ gameId: 101, gender: '母', medalBody: '大块头', voiceDb: 97 }),
    ];
    expect(groupMothersByEgg(owned, speciesByGameId, [], 'medal')[0].quality).toBe(true);
    // 同一只母本在追满分下不够档
    expect(groupMothersByEgg(owned, speciesByGameId, [], 'perfect')[0].quality).toBe(false);
  });

  test('以图鉴的蛋物种为全集，完全没拥有的蛋也要出现在未收集里', () => {
    const speciesAll: SpeciesEntry[] = [
      { key: 'a', gameId: 101, name: 'A', number: '001', eggGroups: [2], eggGameId: 101 },
      { key: 'z', gameId: 999, name: 'Z 没人有', number: '999', eggGroups: [5], eggGameId: 999 },
    ];
    const groups = groupMothersByEgg(owned, speciesByGameId, speciesAll, 'perfect');
    expect(groups.map((g) => g.chainKey).sort()).toEqual(['egg:101', 'egg:999']);
    const missing = groups.find((g) => g.chainKey === 'egg:999');
    expect(missing?.collected).toBe(false);
    expect(missing?.formLabel).toBe('Z 没人有');
  });

  test('每颗蛋带上可孵蛋组：未收集清单要靠它分批去抓', () => {
    const dual: SpeciesEntry[] = [
      { key: 'd', gameId: 301, name: '双组兽', number: '301', eggGroups: [9, 2], eggGameId: 301 },
    ];
    const groups = groupMothersByEgg([], new Map(), dual, 'perfect');
    expect(groups[0].eggGroups).toEqual([2, 9]); // 升序，便于直接显示
  });

  test('每颗蛋带 eggGameId（页面靠它查这条血脉的推荐性格）', () => {
    const catalogOne: SpeciesEntry[] = [
      { key: 'e', gameId: 401, name: '单蛋兽', number: '401', eggGroups: [2], eggGameId: 401 },
    ];
    const groups = groupMothersByEgg([], new Map(), catalogOne, 'perfect');
    expect(groups[0].eggGameId).toBe(401);
  });

  test('未发现组（1）不算可孵蛋组', () => {
    const undiscovered: SpeciesEntry[] = [
      { key: 'u', gameId: 302, name: '未发现兽', number: '302', eggGroups: [1, 2], eggGameId: 302 },
    ];
    const groups = groupMothersByEgg([], new Map(), undiscovered, 'perfect');
    expect(groups[0].eggGroups).toEqual([2]);
  });

  test('无蛋血脉（eggGameId 为 null）不进母本清单', () => {
    const noEgg: SpeciesEntry[] = [
      { key: 'n', gameId: 303, name: '首领兽', number: '303', eggGroups: [2], eggGameId: null },
    ];
    const ownedNoEgg: OwnedPet[] = [pet({ gameId: 303, gender: '母' })];
    const groups = groupMothersByEgg(ownedNoEgg, new Map([[303, noEgg[0]]]), noEgg, 'perfect');
    expect(groups).toHaveLength(0);
  });

  // —— 真实数据回归（2026-10-05 用户报的错）——
  const realByGameId = new Map(realSpecies.map((s) => [s.gameId, s]));

  test('持有已进化的火神 → 归到「火花」那颗蛋，而不是自成一行', () => {
    const ownedReal: OwnedPet[] = [pet({ gameId: 3006, gender: '母', medalBody: '大块头', voiceDb: 100 })];
    const groups = groupMothersByEgg(ownedReal, realByGameId, realSpecies, 'perfect');
    const spark = groups.find((g) => g.chainKey === 'egg:3003');
    expect(spark?.formLabel).toBe('火花');
    expect(spark?.memberIndexes).toEqual([0]); // 火神算作火花的母本
  });

  test('古卷执政官/古卷匣魔像（书魔虫分支）归到「书魔虫」那颗蛋，不单独成行', () => {
    const groups = groupMothersByEgg([], realByGameId, realSpecies, 'perfect');
    expect(groups.find((g) => g.chainKey === 'egg:3612')).toBeUndefined();
    expect(groups.find((g) => g.chainKey === 'egg:3613')).toBeUndefined();
    expect(groups.find((g) => g.chainKey === 'egg:3610')?.formLabel).toBe('书魔虫');
  });

  test('雪绒鸟四季是四颗独立的蛋（春/夏/秋各自成行）', () => {
    const groups = groupMothersByEgg([], realByGameId, realSpecies, 'perfect');
    for (const [gameId, label] of [
      [3279, '雪绒鸟_春天的样子'],
      [3280, '雪绒鸟_夏天的样子'],
      [3533, '雪绒鸟_本来的样子'],
    ] as const) {
      expect(groups.find((g) => g.chainKey === `egg:${gameId}`)?.formLabel).toBe(label);
    }
  });

  test('海盔虫_磨损的样子（无自己的蛋）归到「海盔虫_本来的样子」那颗蛋', () => {
    const groups = groupMothersByEgg([], realByGameId, realSpecies, 'perfect');
    expect(groups.find((g) => g.chainKey === 'egg:3475')).toBeUndefined();
    expect(groups.find((g) => g.chainKey === 'egg:3330')?.formLabel).toBe('海盔虫_本来的样子');
  });
});

describe('buildChainSearchIndex（进化链全员搜索）', () => {
  const chain: SpeciesEntry[] = [
    { key: 'f1', gameId: 1, name: '火花', number: '005', evolutionId: 'evo_fire', eggGroups: [2], stage: 1 },
    { key: 'f2', gameId: 2, name: '焰火', number: '007', evolutionId: 'evo_fire', eggGroups: [2], stage: 2 },
    { key: 'f3', gameId: 3, name: '火神', number: '009', evolutionId: 'evo_fire', eggGroups: [2], stage: 3 },
  ];

  test('链上任一成员的名字都能命中整条链', () => {
    const index = buildChainSearchIndex(chain);
    const text = index.get('evo_fire') ?? '';
    expect(text).toContain('火花');
    expect(text).toContain('焰火');
    expect(text).toContain('火神');
  });

  test('图鉴号也能命中整条链', () => {
    const index = buildChainSearchIndex(chain);
    expect(index.get('evo_fire')).toContain('007');
  });

  test('没有 evolutionId 的物种按自身单独成链', () => {
    const solo: SpeciesEntry[] = [
      { key: 'solo:9001', gameId: 9001, name: '独行兽', number: '900', eggGroups: [2] },
    ];
    const index = buildChainSearchIndex(solo);
    expect(index.get('solo:9001')).toContain('独行兽');
  });

  test('同 eggGameId 但不同 evolutionId 的分支形态合并成同一搜索家族', () => {
    const branch: SpeciesEntry[] = [
      { key: 'a', gameId: 1, name: '加油海葵', officialName: '加油海葵', number: '360', evolutionId: 'evo_a', eggGameId: 1, eggGroups: [2] },
      { key: 'b', gameId: 2, name: '加油蟹', form: '两只海葵的样子', number: '361', evolutionId: 'evo_b', eggGameId: 1, eggGroups: [2] },
      { key: 'c', gameId: 3, name: '加油蟹', form: '单只海葵的样子', officialName: '加油蟹_单只海葵的样子', number: '361', evolutionId: 'evo_c', eggGameId: 1, eggGroups: [2] },
    ];
    const index = buildChainSearchIndex(branch);
    for (const key of ['evo_a', 'evo_b', 'evo_c']) {
      const text = index.get(key) ?? '';
      expect(text).toContain('加油海葵');
      expect(text).toContain('加油蟹');
      expect(text).toContain('两只海葵的样子');
      expect(text).toContain('单只海葵的样子');
      expect(text).toContain('加油蟹_单只海葵的样子');
      expect(text).toContain('360');
      expect(text).toContain('361');
    }
  });

  test('真实数据回归：搜加油蟹/加油海葵命中同蛋全族，搜抹茶布丁命中果冻', () => {
    const index = buildChainSearchIndex(realSpecies);
    const textByGameId = (gameId: number): string => {
      const entry = realSpecies.find((item) => item.gameId === gameId);
      expect(entry).toBeDefined();
      return index.get(chainKeyOf(entry, gameId)) ?? '';
    };
    for (const gameId of [3659, 3660, 3743]) {
      const text = textByGameId(gameId);
      expect(text).toContain('加油蟹');
      expect(text).toContain('加油海葵');
      expect(text).toContain('两只海葵的样子');
      expect(text).toContain('单只海葵的样子');
      expect(text).toContain('360');
      expect(text).toContain('361');
    }
    const jelly = textByGameId(3118);
    expect(jelly).toContain('果冻');
    expect(jelly).toContain('抹茶布丁');
  });
});

describe('chainKeyOf（取精灵所属进化链的键）', () => {
  test('有 evolutionId 用 evolutionId，否则退回 key，再退回 gameId', () => {
    expect(chainKeyOf({ key: 'k', gameId: 1, name: 'x', number: '1', eggGroups: [2], evolutionId: 'evo_x' }, 1)).toBe('evo_x');
    expect(chainKeyOf({ key: 'k', gameId: 2, name: 'x', number: '2', eggGroups: [2] }, 2)).toBe('k');
    expect(chainKeyOf(undefined, 3)).toBe('3');
  });
});

describe('单牌六奖牌（单牌模式直接按单奖牌判定）', () => {
  const bigOnly = pet({ medalBody: '大块头', voiceDb: 90, heightPercent: 80, weightPercent: 99 });
  const fullSweet = pet({ medalBody: '', voiceDb: 100, heightPercent: 50, weightPercent: 50 });
  const fullRough = pet({ medalBody: '', voiceDb: -100, heightPercent: 60, weightPercent: 60 });

  test('拥有哪张单奖牌就命中哪张，不再被四组合方向带跑', () => {
    expect(singleMedalsOfPet(bigOnly)).toEqual(['大块头']);
    expect(matchesTargetGrade(bigOnly, '大块头', 'single')).toBe(true);
    expect(matchesTargetGrade(bigOnly, '小不点', 'single')).toBe(false);
    expect(matchesTargetGrade(bigOnly, '婉转声', 'single')).toBe(false);
    expect(matchesTargetGrade(fullSweet, '+100', 'single')).toBe(true);
    expect(matchesTargetGrade(fullSweet, '婉转声', 'single')).toBe(true);
    expect(matchesTargetGrade(fullSweet, '大块头', 'single')).toBe(false);
    expect(matchesTargetGrade(fullRough, '-100', 'single')).toBe(true);
    expect(matchesTargetGrade(fullRough, '粗嗓门', 'single')).toBe(true);
    expect(matchesTargetGrade(fullRough, '+100', 'single')).toBe(false);
  });

  test('单牌目标的体型 / 声音标签互不污染', () => {
    expect(targetBodyOfGrade('大块头')).toBe('大块头');
    expect(targetBodyOfGrade('婉转声')).toBeNull();
    expect(targetVoiceOfGrade('+100')).toBe('+100');
    expect(targetVoiceOfGrade('小不点')).toBeNull();
    expect(gradeLabel('大块头', 'single')).toBe('大块头');
    expect(gradeLabel('婉转声', 'single')).toBe('婉转声');
  });

  test('双牌 / 满分双牌的旧四组合仍按组合判定', () => {
    const combo = pet({ medalBody: '大块头', voiceDb: 98, heightPercent: 80, weightPercent: 99 });
    expect(matchesTargetGrade(combo, '大婉', 'medal')).toBe(true);
    expect(matchesTargetGrade(combo, '大婉', 'perfect')).toBe(false);
  });
});

describe('countTargetMedals（目标奖牌真实数量）', () => {
  test('单牌模式一张精灵可同时计入多张奖牌；双牌 / 满分按方向组合计数，并可按性别过滤', () => {
    const fullSweetMale = pet({ gender: '公', medalBody: '大块头', voiceDb: 100, weightPercent: 100 });
    const fullSweetFemale = pet({ gender: '母', medalBody: '大块头', voiceDb: 100, weightPercent: 100 });
    const bigOnlyMale = pet({ gender: '公', medalBody: '大块头', voiceDb: 80, weightPercent: 100 });
    const smallRoughFemale = pet({ gender: '母', medalBody: '小不点', voiceDb: -96, weightPercent: 0 });
    const pets = [fullSweetMale, fullSweetFemale, bigOnlyMale, smallRoughFemale];

    const single = countTargetMedals(pets, 'single');
    expect(single['大块头']).toBe(3);
    expect(single['小不点']).toBe(1);
    expect(single['婉转声']).toBe(2);
    expect(single['+100']).toBe(2);
    expect(single['粗嗓门']).toBe(1);
    expect(single['-100']).toBe(0);
    expect(countTargetMedals(pets, 'single', '公')['大块头']).toBe(2);

    const medal = countTargetMedals(pets, 'medal');
    expect(medal['大婉']).toBe(2);
    expect(medal['小粗']).toBe(1);
    expect(medal['大粗']).toBe(0);
    expect(medal['小婉']).toBe(0);
    expect(countTargetMedals(pets, 'medal', '母')).toMatchObject({ 大婉: 1, 小粗: 1, 大粗: 0 });

    const perfect = countTargetMedals(pets, 'perfect');
    expect(perfect['大婉']).toBe(2);
    expect(perfect['小粗']).toBe(0);
  });
});
