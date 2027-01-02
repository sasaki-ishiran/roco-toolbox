import { describe, expect, it } from 'vitest';
import type { OwnedPet, SpeciesEntry } from './types';
import {
  buildShinyFallbackPlans,
  buildShinyMotherGroups,
  buildShinyStudPlans,
  buildShinyPlans,
  buildShinyTargets,
  computeShinyCollectionProgress,
  evaluateShinyPair,
  isShinyCapableSpecies,
  isTrueShinyForm,
  isTrueShinyPet,
  mainNatureChance,
  meetsShinyTarget,
  shinyGroupRate,
  shinyMalesByEggGroup,
  shinyPlanVisible,
  shinyPlansForView,
  shinyPlansForFocus,
  shinyQualifiedMotherLineages,
  isShinyPlanAdmitted,
  withPlanStud,
} from './shinyCollection';
import type { CoverageSlot } from './studCoverage';
import { species as catalogSpecies } from '../data/catalog';

function sp(
  gameId: number,
  name: string,
  eggGroups: SpeciesEntry['eggGroups'],
  hasShiny = true,
  extra: Partial<SpeciesEntry> = {},
): SpeciesEntry {
  return {
    key: String(gameId),
    gameId,
    name,
    number: String(gameId),
    eggGameId: gameId,
    eggGroups,
    hasShiny,
    ...extra,
  };
}

function pet(
  gameId: number,
  gender: OwnedPet['gender'],
  shiny: boolean,
  voicePercent: [number, number | undefined],
  extra: Partial<OwnedPet> = {},
): OwnedPet {
  return {
    gameId,
    name: `p${gameId}`,
    gender,
    nature: '固执',
    voiceDb: voicePercent[0],
    weightPercent: voicePercent[1],
    medalBody: '',
    isShiny: shiny,
    account: 'A',
    ...extra,
  };
}

const speciesList = [
  sp(1, '甲', [2, 13]),
  sp(2, '乙', [2, 4]),
  sp(3, '丙', [13, 4]),
];
const natures = () => ['固执', '开朗'];

describe('异色种公真实缺口', () => {
  const list = [
    sp(1, '普通线', [2, 13], true, { maleCapable: true }),
    sp(3591, '优先前身', [2, 13], true, { maleCapable: true, evolutionId: '3591' }),
    sp(3593, '优先成体', [2, 13], true, { eggGameId: 3591, evolutionId: '3591' }),
    sp(4, '只出母', [2, 13], true, { maleCapable: false }),
    sp(2, '公本', [2, 4]),
  ];
  it('每只母本只出一张卡，优先补更多缺口，同形同名个体可分别补缺', () => {
    const first = pet(1, '母', false, [100, 100], { captureId: 'm1' });
    const runWith = (mothers: OwnedPet[]) => buildShinyStudPlans(list, [
      ...mothers,
      ...['固执', '开朗', '急躁'].map((nature) => pet(2, '公', false, [100, 100], { nature })),
    ], { mode: 'perfect', grade: '大婉' }, ['固执', '开朗', '急躁'].map((natureName, natureId) =>
      ({ groupId: 13, natureId, natureName, grade: '大婉' as const })));
    const one = runWith([first]);
    expect(one).toHaveLength(1);
    expect(one[0].recommended).toHaveLength(2);
    const two = runWith([first, { ...first, captureId: 'm2' }]);
    expect(two).toHaveLength(2);
    expect(new Set(two.map((p) => p.motherKey)).size).toBe(2);
    expect(new Set(two.flatMap((p) => p.recommended)).size).toBe(3);
  });
  const run = (more: OwnedPet[] = []) => buildShinyStudPlans(list, [
    ...[1, 3591, 4].map((id) => pet(id, '母', false, [100, 100], { medalBody: '大块头' })),
    pet(2, '公', true, [100, 100], { medalBody: '大块头' }),
    pet(2, '公', false, [100, 100], { medalBody: '大块头', nature: '开朗' }),
    pet(1, '公', true, [100, 100], { medalBody: '大块头', nature: '开朗', account: 'B' }),
    pet(1, '公', true, [-100, 100], { medalBody: '大块头', nature: '开朗' }),
    ...more,
  ], { mode: 'perfect', grade: '大婉' }, [
    { groupId: 13, natureId: 1, natureName: '开朗', grade: '大婉' },
    { groupId: 4, natureId: 2, natureName: '固执', grade: '大婉' },
  ]);
  it('优先清单按后代血脉排序，保留普通线，选能传缺失性格的父本', () => {
    const plans = run();
    expect(plans.map((p) => p.mother.gameId)).toEqual([3591, 1]);
    expect(plans.every((p) => p.stud.nature === '开朗' && p.mainNature === '开朗')).toBe(true);
    expect(run([pet(1, '公', true, [100, 100], { medalBody: '大块头', nature: '开朗' })])).toHaveLength(0);
  });
});

describe('shinyCollection 概率与迭代', () => {
  it('异色率由双方是否异色决定，主性格命中按母/公各 30%', () => {
    expect(mainNatureChance('固执', '固执', '固执')).toBe(60);
    expect(mainNatureChance('固执', '开朗', '固执')).toBe(30);
    expect(mainNatureChance('开朗', '开朗', '胆小')).toBe(0);
    const plans = buildShinyPlans(
      speciesList,
      [
        pet(1, '母', true, [92, 96]),
        pet(2, '公', true, [100, 100]),
        pet(3, '公', false, [96, 98]),
      ],
      natures,
    );
    expect(plans).toHaveLength(1);
    expect(plans[0].group).toBe('double');
    expect(plans[0].shinyRate).toBe(1.44);
    expect(plans[0].mainHit).toBe(60);
    expect(plans[0].overall).toBe(0.864);
    expect(plans[0].evaluation.state).toBe('double');
  });

  it('异色蛋不算达成：只认本号异色个体且性格在该增益类内', () => {
    const targets = buildShinyTargets(
      [sp(1, '甲', [2]), sp(2, '乙', [2]), sp(3, '丙', [2])],
      [
        pet(1, '母', true, [100, 100], { nature: '固执' }),
        pet(2, '母', true, [100, 100], { nature: '开朗' }),
      ],
      () => ['固执'],
    );
    expect(targets.find((item) => item.eggGameId === 1)?.status).toBe('done');
    expect(targets.find((item) => item.eggGameId === 2)?.status).toBe('todo');
    expect(targets.find((item) => item.eggGameId === 3)?.status).toBe('missing');
  });

  it('声音向零取整，双满分互配才直接出满分蛋', () => {
    expect(evaluateShinyPair({ voiceDb: 100, weightPercent: 100 }, { voiceDb: 100, weightPercent: 100 }).state).toBe('done');
    expect(evaluateShinyPair({ voiceDb: -99, weightPercent: 100 }, { voiceDb: -100, weightPercent: 100 }).childVoice).toBe(-99);
    expect(evaluateShinyPair({ voiceDb: 100, weightPercent: 100 }, { voiceDb: -100, weightPercent: 0 }).state).not.toBe('done');
    expect(evaluateShinyPair({ voiceDb: 96, weightPercent: 99 }, { voiceDb: 96, weightPercent: 99 }).state).toBe('double');
  });

  it('单牌靠同向双牌锚点逐代到双牌；没有锚点时不硬给代数', () => {
    const iter = evaluateShinyPair({ voiceDb: 80, weightPercent: 99 }, { voiceDb: 100, weightPercent: 100 });
    expect(iter.state).toBe('iter');
    expect(iter.gens).toBeGreaterThan(0);
    expect(iter.gens).toBeLessThanOrEqual(8);
    expect(evaluateShinyPair({ voiceDb: 80, weightPercent: 99 }, { voiceDb: 100, weightPercent: 97 }).state).toBe('gap');
  });

  it('种公矩阵按本号异色公本统计，并支持换种公重算', () => {
    const mother = pet(1, '母', true, [92, 96], { captureId: 'm1' });
    const shinyStud = pet(2, '公', true, [100, 100], { captureId: 's1', nature: '开朗' });
    const plainStud = pet(3, '公', false, [100, 100], { captureId: 's2', nature: '开朗' });
    const plans = buildShinyPlans(speciesList, [mother, shinyStud, plainStud], natures);
    expect(plans).toHaveLength(1);
    expect(plans[0].studKey).toBe('s1');
    const swapped = withPlanStud(plans[0], plainStud, 's2');
    expect(swapped.group).toBe('single');
    expect(swapped.shinyRate).toBe(0.72);
    expect(swapped.studKey).toBe('s2');
    const males = shinyMalesByEggGroup(speciesList, [mother, shinyStud, plainStud]);
    expect(males.get(2)).toEqual([shinyStud]);
    expect(males.get(4)).toEqual([shinyStud]);
    expect(males.get(13)).toBeUndefined();
  });

  it('异色图鉴目标仍只认 has_shiny 登记；母本可异色 + 无形态公本：普通公本也出 form 卡（听天由命 0.05%）', () => {
    const list = [sp(1, '甲', [2], true), sp(2, '乙', [2], false), sp(3, '丙', [2], false)];
    const targets = buildShinyTargets(
      list,
      [pet(2, '母', true, [100, 100], { nature: '固执' })],
      () => ['固执'],
    );
    expect(targets.map((item) => item.eggGameId)).toEqual([1]);
    const plans = buildShinyPlans(
      list,
      [pet(1, '母', false, [99, 99]), pet(3, '公', false, [99, 99])],
      natures,
    );
    // 2026-12-26 第五轮口径：母本物种必须有异色形态，种公不要求。
    expect(plans).toHaveLength(1);
    expect(plans[0].mother.gameId).toBe(1);
    expect(plans[0].stud.gameId).toBe(3);
    expect(plans[0].group).toBe('form');
    expect(plans[0].shinyRate).toBeCloseTo(0.05, 5);
  });

  it('普通 × 普通也有极小概率孵出异色蛋：可异色形态概率不再写 0', () => {
    expect(shinyGroupRate('form')).toBeGreaterThan(0);
    expect(shinyGroupRate('form')).toBeLessThan(0.72);
    const list = [sp(1, '甲', [2], true), sp(3, '丙', [2], true)];
    const plans = buildShinyPlans(
      list,
      [pet(1, '母', false, [92, 80]), pet(3, '公', false, [92, 80])],
      natures,
    );
    expect(plans).toHaveLength(1);
    expect(plans[0].group).toBe('form');
    expect(plans[0].shinyRate).toBeCloseTo(0.05, 5);
  });

  it('看板视角：种公推荐只留可达成/可迭代，母本缺口只留未达成，gap 不占种公推荐位', () => {
    const plans = buildShinyPlans(
      speciesList,
      [
        pet(1, '母', true, [100, 100]),
        pet(2, '母', true, [92, 80]),
        pet(3, '公', true, [100, 100]),
      ],
      natures,
    );
    expect(plans.map((plan) => plan.evaluation.state).sort()).toEqual(['done', 'iter']);
    expect(shinyPlansForFocus(plans, 'studs')).toHaveLength(2);
    expect(shinyPlansForFocus(plans, 'all')).toHaveLength(2);
    const mothers = shinyPlansForFocus(plans, 'mothers');
    expect(mothers).toHaveLength(1);
    expect(mothers[0].evaluation.state).toBe('iter');
    const gapPlan = withPlanStud(plans.find((plan) => plan.evaluation.state === 'done')!, pet(3, '公', true, [100, 10]), 's-gap', {
      mode: 'medal',
      grade: '小婉',
    });
    expect(gapPlan.evaluation.state).toBe('gap');
    expect(shinyPlansForFocus([gapPlan], 'studs')).toEqual([]);
    expect(shinyPlansForFocus([gapPlan], 'mothers')).toHaveLength(1);
    expect(shinyPlansForFocus([gapPlan], 'all')).toHaveLength(1);
  });
});

describe('看板异色全收集统计', () => {
  const slots: CoverageSlot[] = [
    { groupId: 2, natureId: 2, natureName: '固执', grade: '大婉' },
  ];
  const motherCriteria = {
    bodies: [],
    voices: [],
    grades: ['大婉'] as const,
    targetMode: 'perfect' as const,
    recommendedNatures: false,
  };
  const run = (owned: OwnedPet[]) =>
    computeShinyCollectionProgress({
      owned,
      species: speciesList,
      eggGroupNames: { 2: '巨灵组', 4: '海洋组', 13: '妖精组' },
      slots,
      mode: 'perfect',
      motherCriteria: { ...motherCriteria, grades: [...motherCriteria.grades] },
      motherTotal: 5,
      naturesOf: natures,
    });

  it('无精灵时按异色图鉴形态链算分母，排除没有异色形态的物种', () => {
    const species = speciesList.map((entry) => ({ ...entry, hasShiny: entry.gameId === 1 }));
    expect(computeShinyCollectionProgress({
      owned: [], species, slots, eggGroupNames: { 2: '巨灵组' }, mode: 'perfect',
      motherCriteria: { ...motherCriteria, grades: [...motherCriteria.grades] }, naturesOf: natures,
    })).toMatchObject({ motherCollected: 0, motherTotal: 1 });
  });

  it('只统计异色个体：普通满分公/母不算进异色全收集', () => {
    const progress = run([
      pet(2, '公', false, [100, 100], { medalBody: '大块头' }),
      pet(1, '母', false, [100, 100], { medalBody: '大块头' }),
    ]);
    expect(progress).toEqual({
      studPassedGroups: 0,
      studGroupCount: 1,
      motherCollected: 0,
      motherTotal: 5,
    });
  });

  it('异色达标种公覆盖整组目标、异色达标母本命中的蛋组都会计入', () => {
    const progress = run([
      pet(2, '公', true, [100, 100], { medalBody: '大块头' }),
      pet(3, '母', true, [100, 100], { medalBody: '大块头' }),
    ]);
    expect(progress.studPassedGroups).toBe(1);
    expect(progress.studGroupCount).toBe(1);
    expect(progress.motherCollected).toBe(1);
    expect(progress.motherTotal).toBe(5);
  });
});

describe('条件奖牌控制异色目标', () => {
  it('单牌六奖牌 / 双牌四方向 / 满分双牌都只认自己的阈值与方向', () => {
    expect(meetsShinyTarget({ voiceDb: 96, weightPercent: 98 }, 'single', '大块头')).toBe(true);
    expect(meetsShinyTarget({ voiceDb: 96, weightPercent: 97 }, 'single', '大块头')).toBe(false);
    expect(meetsShinyTarget({ voiceDb: 96, weightPercent: 10 }, 'single', '小不点')).toBe(false);
    expect(meetsShinyTarget({ voiceDb: 0, weightPercent: 2 }, 'single', '小不点')).toBe(true);
    expect(meetsShinyTarget({ voiceDb: 96, weightPercent: 50 }, 'single', '婉转声')).toBe(true);
    expect(meetsShinyTarget({ voiceDb: 95, weightPercent: 50 }, 'single', '婉转声')).toBe(false);
    expect(meetsShinyTarget({ voiceDb: -96, weightPercent: 50 }, 'single', '粗嗓门')).toBe(true);
    expect(meetsShinyTarget({ voiceDb: 96, weightPercent: 50 }, 'single', '粗嗓门')).toBe(false);
    expect(meetsShinyTarget({ voiceDb: 100, weightPercent: 50 }, 'single', '+100')).toBe(true);
    expect(meetsShinyTarget({ voiceDb: 99, weightPercent: 50 }, 'single', '+100')).toBe(false);
    expect(meetsShinyTarget({ voiceDb: -100, weightPercent: 50 }, 'single', '-100')).toBe(true);
    expect(meetsShinyTarget({ voiceDb: -99, weightPercent: 50 }, 'single', '-100')).toBe(false);

    expect(meetsShinyTarget({ voiceDb: 96, weightPercent: 98 }, 'medal', '大婉')).toBe(true);
    expect(meetsShinyTarget({ voiceDb: 100, weightPercent: 100 }, 'medal', '大婉')).toBe(true);
    expect(meetsShinyTarget({ voiceDb: 96, weightPercent: 2 }, 'medal', '大婉')).toBe(false);
    expect(meetsShinyTarget({ voiceDb: -96, weightPercent: 2 }, 'medal', '小粗')).toBe(true);
    expect(meetsShinyTarget({ voiceDb: 96, weightPercent: 98 }, 'medal', '小婉')).toBe(false);
    expect(meetsShinyTarget({ voiceDb: 100, weightPercent: 100 }, 'medal', '小婉')).toBe(false);

    expect(meetsShinyTarget({ voiceDb: 100, weightPercent: 100 }, 'perfect', '大婉')).toBe(true);
    expect(meetsShinyTarget({ voiceDb: 99, weightPercent: 100 }, 'perfect', '大婉')).toBe(false);
    expect(meetsShinyTarget({ voiceDb: 100, weightPercent: 98 }, 'perfect', '大婉')).toBe(false);
    expect(meetsShinyTarget({ voiceDb: -100, weightPercent: 0 }, 'perfect', '小粗')).toBe(true);
    expect(meetsShinyTarget({ voiceDb: -96, weightPercent: 0 }, 'perfect', '小粗')).toBe(false);
  });

  it('双牌目标按方向判定：同一对亲本在大婉达成、切到小婉变缺口', () => {
    const mother = { voiceDb: 96, weightPercent: 98 };
    const stud = { voiceDb: 100, weightPercent: 100 };
    expect(evaluateShinyPair(mother, stud, { mode: 'medal', grade: '大婉' })).toMatchObject({
      state: 'done',
      gens: null,
    });
    expect(evaluateShinyPair(mother, stud, { mode: 'medal', grade: '小婉' })).toMatchObject({
      state: 'gap',
      gens: null,
    });
  });

  it('单牌目标：单奖牌及格即达成；满分只认双方满分，不把非满分亲本降级成迭代路线', () => {
    const mother = { voiceDb: 92, weightPercent: 80 };
    const stud = { voiceDb: 100, weightPercent: 100 };
    expect(evaluateShinyPair(mother, stud, { mode: 'single', grade: '婉转声' })).toMatchObject({
      state: 'done',
      gens: null,
    });
    expect(evaluateShinyPair(mother, stud, { mode: 'single', grade: '大块头' })).toMatchObject({
      state: 'iter',
      gens: 4,
    });
    expect(evaluateShinyPair(mother, stud, { mode: 'single', grade: '+100' })).toMatchObject({
      state: 'gap',
      gens: null,
    });
    expect(evaluateShinyPair(mother, stud, { mode: 'medal', grade: '大婉' })).toMatchObject({
      state: 'iter',
      gens: 4,
    });
    expect(evaluateShinyPair(mother, stud, { mode: 'perfect', grade: '大婉' })).toMatchObject({
      state: 'gap',
      gens: null,
    });
  });

  it('满分目标：父母没到满分一律不是可配路线，不再降级成已稳出双牌', () => {
    const nearMother = { voiceDb: 98, weightPercent: 99 };
    const nearStud = { voiceDb: 100, weightPercent: 100 };
    expect(evaluateShinyPair(nearMother, nearStud, { mode: 'medal', grade: '大婉' })).toMatchObject({
      state: 'done',
      gens: null,
    });
    expect(evaluateShinyPair(nearMother, nearStud, { mode: 'perfect', grade: '大婉' })).toMatchObject({
      state: 'gap',
      gens: null,
    });
    expect(evaluateShinyPair(nearMother, nearStud, { mode: 'perfect', grade: '小婉' })).toMatchObject({
      state: 'gap',
      gens: null,
    });
  });

  it('满分目标：只有父母双方都满分才算配成，任何一方非满分都不能算已稳出双牌', () => {
    const full = { voiceDb: 100, weightPercent: 100 };
    const heavyFull = { voiceDb: 100, weightPercent: 102 };
    const nearFull = { voiceDb: 100, weightPercent: 98 };
    expect(evaluateShinyPair(heavyFull, nearFull, { mode: 'perfect', grade: '大婉' })).toMatchObject({
      state: 'gap',
      gens: null,
      childVoice: 100,
      childWeight: 100,
    });
    expect(evaluateShinyPair(nearFull, nearFull, { mode: 'perfect', grade: '大婉' })).toMatchObject({
      state: 'gap',
      gens: null,
    });
    expect(evaluateShinyPair(full, full, { mode: 'perfect', grade: '大婉' })).toMatchObject({
      state: 'done',
      gens: null,
    });
    // 未限定目标的基础口径同样要求双方满分，不能只看预估子代。
    expect(evaluateShinyPair(heavyFull, nearFull).state).toBe('double');
  });

  it('换种公时按当前目标重算；buildShinyPlans 仍只产出未限定目标的基础路线', () => {
    const mother = pet(1, '母', true, [96, 98], { captureId: 'm1' });
    const fullStud = pet(3, '公', true, [100, 100], { captureId: 's1' });
    const weakStud = pet(3, '公', true, [80, 60], { captureId: 's2' });
    const plans = buildShinyPlans(speciesList, [mother, fullStud, weakStud], natures);
    const plan = plans.find((item) => item.motherKey === 'm1')!;
    expect(plan.evaluation.state).toBe('double');
    const scope = { mode: 'perfect', grade: '大婉' } as const;
    const swapped = withPlanStud(plan, weakStud, 's2', scope);
    expect(swapped.evaluation.state).toBe('gap');
    const strong = withPlanStud(plan, fullStud, 's1', scope);
    expect(strong.evaluation.state).toBe('gap');
    const ruled = withPlanStud(plan, fullStud, 's1', scope);
    expect(shinyPlansForFocus([ruled], 'mothers')).toHaveLength(1);
    expect(shinyPlansForFocus([swapped], 'studs')).toEqual([]);

    // 双方满分才配成；满分母本换成非满分公本后立刻不成立。
    const fullMother = pet(1, '母', true, [100, 100], { name: '满母', captureId: 'm2' });
    const fullPlans = buildShinyPlans(speciesList, [fullMother, fullStud, weakStud], natures);
    const fullPlan = fullPlans.find((item) => item.motherKey === 'm2')!;
    expect(withPlanStud(fullPlan, fullStud, 's1', scope).evaluation.state).toBe('done');
    expect(withPlanStud(fullPlan, weakStud, 's2', scope).evaluation.state).toBe('gap');
    expect(shinyPlansForFocus([withPlanStud(fullPlan, fullStud, 's1', scope)], 'mothers')).toEqual([]);
  });
});

describe('异色口径：多个异色形态各自保留，首领与未登记不可异色不算', () => {
  it('形态判定：登记可异色且非首领都算，首领形态与未登记不可异色不算', () => {
    expect(isTrueShinyForm({ form: null })).toBe(true);
    expect(isTrueShinyForm({ form: '本来的样子' })).toBe(true);
    expect(isTrueShinyForm({ form: '枯水期的样子' })).toBe(true);
    expect(isTrueShinyForm({ form: '磨损的样子' })).toBe(true);
    expect(isTrueShinyForm({ form: '首领形态', isLordEvolution: true })).toBe(false);
    expect(isTrueShinyForm({ form: '首领形态' })).toBe(false);
    expect(isTrueShinyForm({ form: '本来的样子', isLordEvolution: true })).toBe(false);
    expect(isShinyCapableSpecies(sp(1, '甲', [2], true))).toBe(true);
    expect(isShinyCapableSpecies(sp(2, '甲地区', [2], true, { form: '枯水期的样子' }))).toBe(true);
    expect(isShinyCapableSpecies(sp(3, '甲磨损', [2], true, { form: '磨损的样子' }))).toBe(true);
    expect(isShinyCapableSpecies(sp(4, '甲首领', [2], true, { form: '首领形态', isLordEvolution: true }))).toBe(false);
    expect(isShinyCapableSpecies(sp(5, '普通', [2], false))).toBe(false);
  });

  it('同一颗蛋的多个异色形态链各自成为独立目标、母本分组与配窝方案，已收集互不顶替', () => {
    const original = sp(3330, '海盔虫', [2], true, { form: '本来的样子', evolutionId: 'evo-base' });
    const originalEvo = sp(3331, '刺盔虫', [2], true, { eggGameId: 3330, evolutionId: 'evo-base' });
    const worn = sp(3475, '海盔虫磨损', [2], true, { eggGameId: 3330, form: '磨损的样子', evolutionId: 'evo-worn' });
    const wornEvo = sp(3476, '刺盔虫磨损', [2], true, { eggGameId: 3330, evolutionId: 'evo-worn' });
    const lord = sp(9001, '海盔虫首领', [2], true, { eggGameId: 3330, form: '首领形态', isLordEvolution: true });
    const other = sp(3, '公种', [2], true);
    const list = [original, originalEvo, worn, wornEvo, lord, other];
    const map = new Map(list.map((entry) => [entry.gameId, entry]));

    // 首领形态异色仍不算；两个非首领形态都算。
    expect(isTrueShinyPet(pet(9001, '公', true, [100, 100]), map)).toBe(false);
    expect(isTrueShinyPet(pet(3331, '公', true, [100, 100]), map)).toBe(true);
    expect(isTrueShinyPet(pet(3476, '公', true, [100, 100]), map)).toBe(true);

    const originalMother = pet(3330, '母', true, [100, 100], { medalBody: '大块头' });
    const wornMother = pet(3476, '母', true, [100, 100], { medalBody: '大块头' });
    const shinyStud = pet(3, '公', true, [100, 100], { medalBody: '大块头' });

    // 两个形态链各自一个图鉴目标；只有原貌形态已收集时，磨损形态仍是未收集，不被顶替。
    const onlyOriginal = buildShinyTargets(list, [originalMother], natures);
    const originalForms = onlyOriginal.filter((target) => target.eggGameId === 3330);
    expect(originalForms.map((target) => target.key)).toEqual([
      'shiny:3330:evo-base',
      'shiny:3330:evo-worn',
    ]);
    expect(originalForms[0]).toMatchObject({ eggGameId: 3330, formGameId: 3330, shinyCount: 1, status: 'done' });
    expect(originalForms[1]).toMatchObject({ eggGameId: 3330, formGameId: 3475, shinyCount: 0, status: 'missing' });
    // 另一个形态的异色个体不会给原貌目标加数量。
    const onlyWorn = buildShinyTargets(list, [wornMother], natures);
    const wornForms = onlyWorn.filter((target) => target.eggGameId === 3330);
    expect(wornForms[0]).toMatchObject({ eggGameId: 3330, shinyCount: 0, status: 'missing' });
    expect(wornForms[1]).toMatchObject({ eggGameId: 3330, shinyCount: 1, status: 'done' });

    // 母本分组：同一颗蛋保留两个独立形态组，成员索引各归各的链。
    const groups = buildShinyMotherGroups(list, [originalMother, wornMother, shinyStud], 'perfect');
    const formGroups = groups.filter((group) => group.eggGameId === 3330);
    expect(formGroups.map((group) => group.chainKey).sort()).toEqual(['egg:3330', 'egg:3330#evo-worn']);
    expect(formGroups.find((group) => group.chainKey === 'egg:3330')).toMatchObject({
      collected: true,
      memberIndexes: [0],
    });
    expect(formGroups.find((group) => group.chainKey === 'egg:3330#evo-worn')).toMatchObject({
      collected: true,
      memberIndexes: [1],
    });

    // 配窝方案按形态链分别建档，不会把两个形态合成一条路线。
    const plans = buildShinyPlans(list, [originalMother, wornMother, shinyStud], natures);
    expect(plans.map((plan) => plan.id).sort()).toEqual(['A:3330:evo-base', 'A:3330:evo-worn']);

    // 全收集统计：异色母本按形态链计数，两个形态各算一个已收集。
    const progress = computeShinyCollectionProgress({
      owned: [originalMother, wornMother, shinyStud],
      species: list,
      eggGroupNames: { 2: '海洋组' },
      slots: [{ groupId: 2, natureId: 2, natureName: '固执', grade: '大婉' }],
      mode: 'perfect',
      naturesOf: natures,
      motherCriteria: {
        bodies: [],
        voices: [],
        grades: ['大婉'],
        targetMode: 'perfect',
        recommendedNatures: false,
      },
      motherTotal: 2,
    });
    expect(progress).toMatchObject({ studPassedGroups: 1, studGroupCount: 1, motherCollected: 2, motherTotal: 2 });
  });

  it('地区异色是合法异色：可做双异色配对与目标；首领异色仍被排除', () => {
    const original = sp(1, '甲', [2], true);
    const regional = sp(2, '乙地区', [2], true, { form: '枯水期的样子' });
    const lord = sp(4, '丁首领', [2], true, { form: '首领形态', isLordEvolution: true });
    const list = [original, regional, lord];
    const map = new Map(list.map((entry) => [entry.gameId, entry]));
    const mother = pet(1, '母', true, [100, 100]);
    const regionalMale = pet(2, '公', true, [100, 100]);
    const lordMale = pet(4, '公', true, [100, 100]);
    expect(isTrueShinyPet(mother, map)).toBe(true);
    expect(isTrueShinyPet(regionalMale, map)).toBe(true);
    expect(isTrueShinyPet(lordMale, map)).toBe(false);

    // 两个合法异色形态的公母在种公矩阵里都保留，首领异色不进。
    const males = shinyMalesByEggGroup(list, [pet(1, '公', true, [100, 100]), regionalMale, lordMale]);
    expect(males.get(2)?.map((item) => item.gameId).sort()).toEqual([1, 2].sort());

    const plans = buildShinyPlans(list, [mother, regionalMale], natures);
    expect(plans).toHaveLength(1);
    expect(plans[0].group).toBe('double');
    expect(plans[0].shinyRate).toBeCloseTo(1.44, 5);
    expect(plans[0].stud.gameId).toBe(2);

    // 换种公传了物种形态时也按合法异色算（地区异色仍是异色）。
    const swapped = withPlanStud(plans[0], regionalMale, 's-reg', undefined, regional);
    expect(swapped.group).toBe('double');
    expect(swapped.shinyRate).toBeCloseTo(1.44, 5);

    const targets = buildShinyTargets(list, [mother, regionalMale], natures);
    expect(targets.map((target) => target.eggGameId).sort()).toEqual([1, 2].sort());
  });

  it('乐乐鲨的分支进化（柠檬鲨 / 虎纹鲨）归回乐乐鲨的蛋并各算一个异色形态目标', () => {
    const mother = catalogSpecies.find((entry) => entry.gameId === 3805);
    const lemon = catalogSpecies.find((entry) => entry.gameId === 3806);
    const tiger = catalogSpecies.find((entry) => entry.gameId === 3807);
    expect(mother?.eggGameId).toBe(3805);
    expect(lemon?.eggGameId).toBe(3805);
    expect(tiger?.eggGameId).toBe(3805);

    const groups = buildShinyMotherGroups(catalogSpecies, [], 'perfect').filter(
      (group) => group.eggGameId === 3805,
    );
    expect(groups.map((group) => group.formGameId).sort()).toEqual([3805, 3806, 3807]);
    expect(groups.map((group) => group.formLabel).sort()).toEqual([
      '乐乐鲨',
      '阿瓦鲨_柠檬鲨的样子',
      '阿瓦鲨_虎纹鲨的样子',
    ]);

    const targets = buildShinyTargets(catalogSpecies, [], natures).filter(
      (target) => target.eggGameId === 3805,
    );
    expect(targets.map((target) => target.name).sort()).toEqual([
      '乐乐鲨',
      '阿瓦鲨_柠檬鲨的样子',
      '阿瓦鲨_虎纹鲨的样子',
    ]);

    const motherPet = pet(3806, '母', true, [100, 100], { name: '阿瓦鲨', medalBody: '大块头' });
    const studPet = pet(3807, '公', true, [100, 100], { name: '阿瓦鲨', medalBody: '大块头' });
    const plans = buildShinyPlans(catalogSpecies, [motherPet, studPet], natures);
    expect(plans).toHaveLength(1);
    expect(plans[0].group).toBe('double');
    expect(plans[0].shinyRate).toBeCloseTo(1.44, 5);
    expect(plans[0].mother.gameId).toBe(3806);
    expect(plans[0].stud.gameId).toBe(3807);
  });

  it('加油蟹单只 / 两只海葵、粉耳星兔 / 落陨星兔按各自形态出组，不混用蛋基物种头像', () => {
    const crabGroups = buildShinyMotherGroups(catalogSpecies, [], 'perfect').filter(
      (group) => group.eggGameId === 3659,
    );
    expect(crabGroups.map((group) => group.formLabel).sort()).toEqual([
      '加油海葵',
      '加油蟹_两只海葵的样子',
      '加油蟹_单只海葵的样子',
    ]);
    expect(crabGroups.map((group) => group.formGameId).sort()).toEqual([3659, 3660, 3743]);

    const rabbitGroups = buildShinyMotherGroups(catalogSpecies, [], 'perfect').filter(
      (group) => group.eggGameId === 3319,
    );
    expect(rabbitGroups.map((group) => group.formLabel).sort()).toEqual([
      '粉星仔',
      '粉耳星兔',
      '落陨星兔',
    ]);
    expect(rabbitGroups.map((group) => group.formGameId).sort()).toEqual([3319, 3320, 3485]);
  });

  it('种公推荐优先选优先清单里的物种：同为普通公本时压过声音更高的非清单公本', () => {
    const list = [
      sp(7101, '甲', [2, 13]),
      sp(7102, '乙', [2, 4]),
      sp(7103, '丙', [13, 4]),
      sp(3183, '瑰眼仔', [2, 4]),
    ];
    const mother = pet(7102, '母', false, [92, 80], { name: '乙母' });
    const normalHigh = pet(7103, '公', false, [96, 90], { name: '普通高公' });
    const priorityLow = pet(3183, '公', false, [80, 70], { name: '瑰眼仔公' });
    const plans = buildShinyPlans(list, [mother, normalHigh, priorityLow], () => ['固执']);
    expect(plans).toHaveLength(1);
    expect(plans[0].stud.gameId).toBe(3183);
    expect(plans[0].group).toBe('form');

    const shinyNonPriority = pet(7103, '公', true, [96, 90], { name: '异色普通公' });
    const plansWithShiny = buildShinyPlans(list, [mother, shinyNonPriority, priorityLow], () => ['固执']);
    expect(plansWithShiny[0].stud.gameId).toBe(7103);
    expect(plansWithShiny[0].group).toBe('single');
  });

  it('优先种公清单按 rank 数值升序，而非退化为 0/1（2026-12-28 修复）', () => {
    // 3814 是清单第 1 位（rank 0），3183 是第 5 位（rank 4）：
    // 低质量的高优先种公必须压过高质量的低优先种公。
    const list = [
      sp(7101, '母种', [2, 13]),
      sp(3814, '桥接甲', [2, 4]),
      sp(3183, '瑰眼仔', [2, 4]),
    ];
    const mother = pet(7101, '母', false, [96, 80], { name: '母种' });
    const rank0Weak = pet(3814, '公', false, [60, 50], { name: '优先第1公' });
    const rank4Strong = pet(3183, '公', false, [100, 100], { name: '优先第5公' });
    const plans = buildShinyPlans(list, [mother, rank4Strong, rank0Weak], () => ['固执']);
    expect(plans).toHaveLength(1);
    expect(plans[0].stud.gameId).toBe(3814);
    expect(plans[0].alternatives.map((item) => item.gameId)).toContain(3183);
  });
});

// 2026-12-26 口径修正（T-20261226-01）：形态准入 / 真实母本缺口 / fallback 不绕过 focus。
describe('异色看板口径修正：形态准入、真实缺口、fallback 统一过滤', () => {
  const capList = [
    sp(8801, '有形态母种', [2], true),
    sp(8802, '有形态公种', [2], true),
    sp(8803, '无形态公种', [2], false),
    sp(8804, '无形态母种', [2], false),
    sp(3386, '清单无形态公种', [2], false),
  ];
  const fallbackList = [
    sp(8811, '兜底有形态母种', [2], true, { eggGameId: null }),
    sp(8812, '兜底有形态公种', [2], true),
    sp(8813, '兜底无形态公种', [2], false),
    sp(8814, '兜底无形态母种', [2], false, { eggGameId: null }),
  ];
  const qualifiedList = [
    sp(8821, '达标甲', [2], true),
    sp(8822, '达标乙', [2], true),
    sp(8823, '普通母种', [2], true),
  ];

  it('buildShinyPlans：无形态公本可作种公并进 alternatives，但即使标了 isShiny 也不算真异色；母本普通落 form、母本真异色落 single', () => {
    const mother = pet(8801, '母', false, [96, 98], { captureId: 'm-8801' });
    const weakCapable = pet(8802, '公', false, [80, 60], { captureId: 's-8802' });
    const strongIncapable = pet(8803, '公', true, [100, 100], { captureId: 's-8803' });
    const priorityIncapable = pet(3386, '公', true, [100, 100], { captureId: 's-3386' });
    const plans = buildShinyPlans(capList, [mother, weakCapable, strongIncapable, priorityIncapable], natures);
    expect(plans).toHaveLength(1);
    // 公本不要求物种有异色形态：清单里的无形态公 3386 优先、8803 凭质量分压过 8802，都在候选里；标了 isShiny 也不算真异色。
    expect(plans[0].stud.gameId).toBe(3386);
    expect(plans[0].group).toBe('form');
    expect(plans[0].shinyRate).toBeCloseTo(0.05, 5);
    const alternatives = plans[0].alternatives.map((item) => item.gameId);
    expect(alternatives).toContain(8802);
    expect(alternatives).toContain(8803);
    expect(isShinyPlanAdmitted(plans[0])).toBe(true);

    // 母本真异色 + 唯一无形态公本 → 种公非真异色，仍落单异色 0.72%。
    const shinyMother = pet(8801, '母', true, [96, 98], { captureId: 'm-8801-shiny' });
    const singlePlans = buildShinyPlans(capList, [shinyMother, strongIncapable], natures);
    expect(singlePlans).toHaveLength(1);
    expect(singlePlans[0].stud.gameId).toBe(8803);
    expect(singlePlans[0].group).toBe('single');
    expect(singlePlans[0].shinyRate).toBeCloseTo(0.72, 5);
  });

  it('buildShinyPlans：无形态母本不出卡（即使它标了异色、有可配的有形态公本）', () => {
    const badMother = pet(8804, '母', true, [100, 100], { captureId: 'm-8804' });
    const goodStud = pet(8802, '公', false, [96, 98], { captureId: 's-8802' });
    expect(buildShinyPlans(capList, [badMother, goodStud], natures)).toEqual([]);
  });

  it('buildShinyFallbackPlans：母本必须有可异色形态，公本只要求可繁育（无形态公也可配）；分组仍按双方真实异色标记', () => {
    const mother = pet(8811, '母', false, [90, 80], { captureId: 'fm' });
    const incapableStud = pet(8813, '公', false, [96, 98], { captureId: 'fs-bad' });
    const capableStud = pet(8812, '公', false, [96, 98], { captureId: 'fs-ok' });
    const incapableShinyStud = pet(8813, '公', true, [100, 100], { captureId: 'fs-bad-shiny' });
    // 普通路线一条都算不出来（母本没有蛋链），才走兜底。
    expect(buildShinyPlans(fallbackList, [mother, capableStud], natures)).toEqual([]);
    // 只有无形态公本可配 → 也能出兜底卡；双普通落 form。
    const incapableOnly = buildShinyFallbackPlans(fallbackList, [mother, incapableStud], natures);
    expect(incapableOnly).toHaveLength(1);
    expect(incapableOnly[0].id.startsWith('fallback:')).toBe(true);
    expect(incapableOnly[0].stud.gameId).toBe(8813);
    expect(incapableOnly[0].group).toBe('form');
    expect(incapableOnly[0].shinyRate).toBeCloseTo(0.05, 5);
    expect(incapableOnly[0].evaluation.state).toBe('gap');
    // 有形态公本排在前 → 仍优先选它。
    const formPlans = buildShinyFallbackPlans(fallbackList, [mother, capableStud, incapableStud], natures);
    expect(formPlans).toHaveLength(1);
    expect(formPlans[0].id.startsWith('fallback:')).toBe(true);
    expect(formPlans[0].stud.gameId).toBe(8812);
    expect(formPlans[0].group).toBe('form');
    expect(formPlans[0].shinyRate).toBeCloseTo(0.05, 5);
    expect(formPlans[0].evaluation.state).toBe('gap');
    // 母本异色、公本普通（有形态）→ single 0.72。
    const shinyMother = pet(8811, '母', true, [90, 80], { captureId: 'fm-shiny' });
    const singlePlans = buildShinyFallbackPlans(fallbackList, [shinyMother, capableStud], natures);
    expect(singlePlans[0].group).toBe('single');
    expect(singlePlans[0].shinyRate).toBeCloseTo(0.72, 5);
    // 母本异色、公本无形态（即使标了 isShiny）→ 仍算单异色 0.72，不能当双异色。
    const singleIncapable = buildShinyFallbackPlans(fallbackList, [shinyMother, incapableShinyStud], natures);
    expect(singleIncapable).toHaveLength(1);
    expect(singleIncapable[0].stud.gameId).toBe(8813);
    expect(singleIncapable[0].group).toBe('single');
    expect(singleIncapable[0].shinyRate).toBeCloseTo(0.72, 5);
    // 双方实际异色（有形态）→ double 1.44。
    const shinyStud = pet(8812, '公', true, [100, 100], { captureId: 'fs-shiny' });
    const doublePlans = buildShinyFallbackPlans(fallbackList, [shinyMother, shinyStud], natures);
    expect(doublePlans[0].group).toBe('double');
    expect(doublePlans[0].shinyRate).toBeCloseTo(1.44, 5);
    // 母本无形态 → 不出卡（即使有可育公本）。
    const badMother = pet(8814, '母', false, [90, 80], { captureId: 'fm-bad' });
    expect(buildShinyFallbackPlans(fallbackList, [badMother, capableStud], natures)).toEqual([]);
  });

  it('shinyQualifiedMotherLineages：只认本号（scopedOwned）真异色母本在当前 mode 下达标的形态链；普通母 / 别号 / 未达标都不算', () => {
    const nearShiny = pet(8821, '母', true, [98, 99], { medalBody: '大块头', captureId: 'q-near' });
    const weakShiny = pet(8822, '母', true, [80, 80], { medalBody: '', captureId: 'q-weak' });
    const plainFull = pet(8823, '母', false, [100, 100], { medalBody: '大块头', captureId: 'q-plain' });
    const otherAccountFull = pet(8823, '母', true, [100, 100], { medalBody: '大块头', captureId: 'q-other', account: 'B' });
    // 大婉（非满分）：98/99 大块头真异色母本达标；普通满分母本、未达标真异色母本不算。
    const medalSet = shinyQualifiedMotherLineages(qualifiedList, [nearShiny, weakShiny, plainFull], 'medal');
    expect([...medalSet].sort()).toEqual(['8821:8821']);
    // 满分双牌：98/99 不算满分，达标集合里不再有它；别的账号的满分真异色母本不在 scopedOwned 里也不算本号达成。
    const owned = [nearShiny, weakShiny, plainFull, otherAccountFull];
    const forAccount = (account: string) =>
      shinyQualifiedMotherLineages(qualifiedList, owned.filter((item) => item.account === account), 'perfect');
    expect([...forAccount('B')]).toEqual(['8823:8823']);
    const perfectSet = forAccount('A');
    expect(perfectSet.has('8821:8821')).toBe(false);
    expect(perfectSet.has('8822:8822')).toBe(false);
    expect(perfectSet.has('8823:8823')).toBe(false);
    // 与 buildShinyMotherGroups 的 quality === true 判定保持一致。
    const groups = buildShinyMotherGroups(qualifiedList, [nearShiny, weakShiny, plainFull], 'medal');
    const qualityChainKeys = groups.filter((group) => group.quality).map((group) => group.chainKey);
    expect(qualityChainKeys).toEqual(['egg:8821']);
    const plainOnly = buildShinyMotherGroups(qualifiedList, [plainFull], 'medal');
    expect(plainOnly.every((group) => group.quality === false)).toBe(true);
    expect(shinyQualifiedMotherLineages(qualifiedList, [plainFull], 'medal').size).toBe(0);
  });

  it('shinyPlanVisible / shinyPlansForView：mothers 选了 mode（已提供达标集合）只隐藏已达标链；没选 mode 时 done 仍不算缺口；studs 不受 quality 过滤，无形态公本不拦截，无形态母本任何 focus 都不出卡', () => {
    const nearShiny = pet(8821, '母', true, [98, 99], { medalBody: '大块头', captureId: 'q-near' });
    const goodStud = pet(8822, '公', true, [100, 100], { medalBody: '大块头', captureId: 'q-stud' });
    const plan = buildShinyPlans(qualifiedList, [nearShiny, goodStud], natures).find((item) => item.motherKey === 'q-near')!;
    expect(plan.evaluation.state).not.toBe('done');
    expect(plan.evaluation.state).not.toBe('gap');
    // 没有达标信息 / 未达标：mothers 仍出卡。
    expect(shinyPlanVisible(plan, { focus: 'mothers' })).toBe(true);
    expect(shinyPlanVisible(plan, { focus: 'mothers', qualifiedLineages: new Set() })).toBe(true);
    // 该母本所属形态链已达标：mothers 不出卡（即使 state 不是 done）。
    expect(shinyPlanVisible(plan, { focus: 'mothers', qualifiedLineages: new Set(['8821:8821']) })).toBe(false);
    expect(shinyPlansForView([plan], { focus: 'mothers', qualifiedLineages: new Set(['8821:8821']) })).toEqual([]);
    // studs 不受母本图鉴 quality 过滤：同样输入仍可见。
    expect(shinyPlanVisible(plan, { focus: 'studs', qualifiedLineages: new Set(['8821:8821']) })).toBe(true);
    // 没选 mode（未提供达标集合）：已达成（done）不算母本缺口（沿用旧口径）。
    const donePlan = { ...plan, evaluation: { ...plan.evaluation, state: 'done' as const } };
    expect(shinyPlanVisible(donePlan, { focus: 'mothers' })).toBe(false);
    expect(shinyPlanVisible(donePlan, { focus: 'studs' })).toBe(true);
    // 选了 mode（提供达标集合）：真实缺口只按该形态链 quality 是否达标判定。
    // 母本链未达标（普通满分母 / 未达标真异色母，如本例 8821 不在集合里）→ 即使 done 仍是母本缺口候选，
    // 再由看板的满分门槛决定展示（2026-12-26 第三轮用户口径：满分双牌下母本缺口只展示双方满分的配对）。
    expect(shinyPlanVisible(donePlan, { focus: 'mothers', qualifiedLineages: new Set() })).toBe(true);
    expect(shinyPlanVisible(donePlan, { focus: 'mothers', qualifiedLineages: new Set(['8821:8821']) })).toBe(false);
    // 种公物种没有异色形态不再被准入拦截：按各自 focus 规则判定可见性（studs 看 state !== gap；mothers/all 保留）。
    const badStudPlan = { ...plan, studBase: sp(8899, '无形态公', [2], false) };
    expect(isShinyPlanAdmitted(badStudPlan)).toBe(true);
    expect(shinyPlanVisible(badStudPlan, { focus: 'studs' })).toBe(true);
    expect(shinyPlanVisible(badStudPlan, { focus: 'mothers', qualifiedLineages: new Set() })).toBe(true);
    expect(shinyPlanVisible(badStudPlan, { focus: 'all' })).toBe(true);
    const badStudGapPlan = { ...badStudPlan, evaluation: { ...badStudPlan.evaluation, state: 'gap' as const } };
    expect(shinyPlanVisible(badStudGapPlan, { focus: 'studs' })).toBe(false);
    expect(shinyPlanVisible(badStudGapPlan, { focus: 'mothers', qualifiedLineages: new Set() })).toBe(true);
    // 母本物种没有异色形态：同样任何 focus 都不出卡。
    const badMotherPlan = { ...plan, motherBase: sp(8898, '无形态母', [2], false) };
    expect(isShinyPlanAdmitted(badMotherPlan)).toBe(false);
    expect(shinyPlanVisible(badMotherPlan, { focus: 'all' })).toBe(false);
  });

  it('fallback「听天由命」线同样受形态准入与真实缺口约束：不绕过 focus，未收录（无图鉴链）仍可作母本缺口，无形态公本不拦截', () => {
    const mother = pet(8811, '母', false, [90, 80], { captureId: 'fm' });
    const capableStud = pet(8812, '公', false, [96, 98], { captureId: 'fs-ok' });
    const fb = buildShinyFallbackPlans(fallbackList, [mother, capableStud], natures)[0];
    expect(fb.evaluation.state).toBe('gap');
    // gap 在 studs 不出卡，在 mothers 出卡（母本 eggGameId 为空 → 未收录，永不 quality 达成）。
    expect(shinyPlanVisible(fb, { focus: 'studs' })).toBe(false);
    expect(shinyPlanVisible(fb, { focus: 'mothers', qualifiedLineages: new Set(['8821:8821']) })).toBe(true);
    // 反向-3：即便 id 是 fallback，只要母本链已达标，mothers 同样隐藏；不带达标集合时才按 state 显示。
    const fallbackOnQualified = {
      ...fb,
      id: 'fallback:q-near:q-stud',
      motherBase: sp(8821, '达标甲', [2], true),
    };
    expect(shinyPlanVisible(fallbackOnQualified, { focus: 'mothers', qualifiedLineages: new Set(['8821:8821']) })).toBe(false);
    expect(shinyPlanVisible(fallbackOnQualified, { focus: 'mothers' })).toBe(true);
    // fallback 的种公没有形态 → 仍可出 mothers/all，studs 仍按 state=gap 不出；母本链已达标则 mothers 隐藏。
    const fallbackBadStud = { ...fb, studBase: sp(8813, '兜底无形态公种', [2], false) };
    // 母本链未达标时 mothers 可见；all 也可见。
    expect(shinyPlansForView([fallbackBadStud], { focus: 'mothers' })).toHaveLength(1);
    expect(shinyPlansForView([fallbackBadStud], { focus: 'mothers', qualifiedLineages: new Set(['8821:8821']) })).toHaveLength(1);
    expect(shinyPlansForView([fallbackBadStud], { focus: 'all' })).toHaveLength(1);
    expect(shinyPlansForView([fallbackBadStud], { focus: 'studs' })).toEqual([]);
  });
});

describe('满分目标下先筛目标满分的母本/公本候选（2026-12-26 第四轮）', () => {
  it('A 母本遮罩：同链普通满分母 100/100 压过异色未满母 98/99，出单异色 done；无 scope 仍选异色母', () => {
    const nearMother = pet(1, '母', true, [98, 99], { captureId: 'near-m', name: '异色未满母' });
    const fullMother = pet(1, '母', false, [100, 100], { captureId: 'full-m', name: '普通满分母' });
    const fullStud = pet(3, '公', true, [100, 100], { captureId: 'full-s', name: '满异色公' });
    const perfectScope = { mode: 'perfect', grade: '大婉' } as const;

    const plans = buildShinyPlans(speciesList, [nearMother, fullMother, fullStud], natures, perfectScope);
    expect(plans).toHaveLength(1);
    expect(plans[0].mother.captureId).toBe('full-m');
    expect(plans[0].stud.captureId).toBe('full-s');
    expect(plans[0].group).toBe('single');
    expect(plans[0].evaluation.state).toBe('done');
    // 旧行为锁定：不传 scope 时仍按原有排序选异色未满母（双异色）。
    const legacy = buildShinyPlans(speciesList, [nearMother, fullMother, fullStud], natures);
    expect(legacy).toHaveLength(1);
    expect(legacy[0].mother.captureId).toBe('near-m');
    expect(legacy[0].group).toBe('double');
  });

  it('B 公本遮罩：普通满分母下，普通满分公 100/100 压过异色未满公 98/99，出可异色形态 done，非满分公不进 alternatives', () => {
    const fullMother = pet(1, '母', false, [100, 100], { captureId: 'full-m', name: '普通满分母' });
    const nearStud = pet(2, '公', true, [98, 99], { captureId: 'near-s', name: '异色未满公' });
    const fullStud = pet(2, '公', false, [100, 100], { captureId: 'full-s', name: '普通满分公' });
    const perfectScope = { mode: 'perfect', grade: '大婉' } as const;

    const plans = buildShinyPlans(speciesList, [fullMother, nearStud, fullStud], natures, perfectScope);
    expect(plans).toHaveLength(1);
    expect(plans[0].mother.captureId).toBe('full-m');
    expect(plans[0].stud.captureId).toBe('full-s');
    expect(plans[0].group).toBe('form');
    expect(plans[0].evaluation.state).toBe('done');
    expect(plans[0].alternatives.map((item) => item.captureId)).not.toContain('near-s');
  });

  it('C 方向：目标小粗时，正确方向普通满分公 [-100, 0] 压过错误方向满异色公 [+100, 100]', () => {
    const rightMother = pet(1, '母', false, [-100, 0], { captureId: 'c-m', name: '小粗满分母' });
    const wrongShinyStud = pet(2, '公', true, [100, 100], { captureId: 'c-wrong', name: '错方向异色公' });
    const rightStud = pet(2, '公', false, [-100, 0], { captureId: 'c-right', name: '小粗满分公' });
    const perfectScope = { mode: 'perfect', grade: '小粗' } as const;

    const plans = buildShinyPlans(speciesList, [rightMother, wrongShinyStud, rightStud], natures, perfectScope);
    expect(plans).toHaveLength(1);
    expect(plans[0].mother.captureId).toBe('c-m');
    expect(plans[0].stud.captureId).toBe('c-right');
    expect(plans[0].group).toBe('form');
    expect(plans[0].evaluation.state).toBe('done');
    expect(plans[0].alternatives.map((item) => item.captureId)).not.toContain('c-wrong');
  });

  it('D 母本方向：目标小粗时，同链正确方向满分母 [-100, 0] 压过错误方向满分母 [+100, 100]', () => {
    const wrongMother = pet(1, '母', false, [100, 100], { captureId: 'm-wrong', name: '错方向满分母' });
    const rightMother = pet(1, '母', false, [-100, 0], { captureId: 'm-right', name: '小粗满分母' });
    const rightStud = pet(3, '公', true, [-100, 0], { captureId: 'd-s', name: '小粗满公' });
    const perfectScope = { mode: 'perfect', grade: '小粗' } as const;

    const plans = buildShinyPlans(speciesList, [wrongMother, rightMother, rightStud], natures, perfectScope);
    expect(plans).toHaveLength(1);
    expect(plans[0].mother.captureId).toBe('m-right');
    expect(plans[0].stud.captureId).toBe('d-s');
    expect(plans[0].evaluation.state).toBe('done');
  });

  it('E 非 perfect 回归：medal 目标与无 scope 一样不筛候选，仍按原排序选异色未满母', () => {
    const nearMother = pet(1, '母', true, [98, 99], { captureId: 'near-m', name: '异色未满母' });
    const fullMother = pet(1, '母', false, [100, 100], { captureId: 'full-m', name: '普通满分母' });
    const fullStud = pet(3, '公', true, [100, 100], { captureId: 'full-s', name: '满异色公' });
    const medalScope = { mode: 'medal', grade: '大婉' } as const;

    const plans = buildShinyPlans(speciesList, [nearMother, fullMother, fullStud], natures, medalScope);
    expect(plans).toHaveLength(1);
    expect(plans[0].mother.captureId).toBe('near-m');
    expect(plans[0].stud.captureId).toBe('full-s');
  });
});

it('同一批公本只读一次异色身份，保持同分时的原始顺序和六个替补', () => {
  let reads = 0;
  const fathers = Array.from({ length: 16 }, (_, i) => ({
    ...pet(2, '公', false, [100, 100], { captureId: 'f' + i }),
    get isShiny() { reads++; return false; },
  }));
  const plans = buildShinyPlans(speciesList, [
    ...fathers, pet(1, '母', false, [100, 100]), pet(3, '母', false, [100, 100]),
  ], natures);
  expect(reads).toBeLessThanOrEqual(fathers.length);
  expect(plans).toHaveLength(2);
  for (const plan of plans) {
    expect(plan.stud).toBe(fathers[0]);
    expect(plan.alternatives.map((p) => p.captureId)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6']);
  }
});
