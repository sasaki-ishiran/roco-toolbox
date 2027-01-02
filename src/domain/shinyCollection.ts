import type { OwnedPet, SpeciesEntry } from './types';
import {
  betterMotherClass,
  classifyMother,
  GRADE_BODY,
  GRADE_VOICE,
  isPetGrade,
  isSingleMedal,
  MOTHER_CLASS_ORDER,
  type MotherClass,
  type MotherGroup,
  type TargetGrade,
  type TargetMode,
} from './petFilters';
import { countQualifiedMotherChains, isChainCollected, type MotherCriteria } from './motherCriteria';
import { buildCoverageIndex, computeStudCoverage, type CoverageSlot } from './studCoverage';
import {
  isShinyCapableSpecies,
  isTrueShinyPet,
  shinyLineageKey,
  shinyLineageOfPet,
} from './shinyIdentity';
import { isBreedableGroup } from './eggs';
import { speciesDisplayName } from './speciesName';
import { PRIORITY_STUD_IDS, priorityStudRank } from './studPriority';

export {
  isShinyCapableSpecies,
  isLordShinyForm,
  isTrueShinyForm,
  isTrueShinyPet,
  shinyLineageKey,
  shinyLineageOfPet,
} from './shinyIdentity';

/** 异色收集的六大增益类（按性格加项属性分，2026-12-24 口径）。 */
export type ShinyNatureTypeKey = 'atk' | 'def' | 'spa' | 'spd' | 'spe' | 'hp';

export interface ShinyNatureType {
  key: ShinyNatureTypeKey;
  label: string;
  natures: readonly string[];
  preferred: string;
}

export const SHINY_NATURE_TYPES: readonly ShinyNatureType[] = [
  { key: 'atk', label: '物攻', preferred: '固执', natures: ['大胆', '固执', '调皮', '勇敢', '逞强'] },
  { key: 'def', label: '物防', preferred: '天真', natures: ['稳重', '天真', '懒散', '悠闲', '坦率'] },
  { key: 'spa', label: '魔攻', preferred: '聪明', natures: ['聪明', '专注', '偏执', '冷静', '理性'] },
  { key: 'spd', label: '魔防', preferred: '警惕', natures: ['警惕', '温顺', '害羞', '慎重', '焦虑'] },
  { key: 'spe', label: '速度', preferred: '胆小', natures: ['胆小', '急躁', '开朗', '莽撞', '热情'] },
  { key: 'hp', label: '生命', preferred: '沉默', natures: ['沉默', '忧郁', '平和', '粗心', '踏实'] },
];

/** 既有「八大性格」口径（看板/种公同款）。 */
export const SHINY_EIGHT_NATURES: readonly string[] = ['固执', '平和', '开朗', '沉默', '聪明', '胆小', '踏实', '急躁'];

/** 表情分组（开心/闭眼一个组含两个性格）。 */
export const SHINY_FACES: readonly { key: string; label: string; natures: readonly string[] }[] = [
  { key: 'sad', label: '伤心', natures: ['胆小'] },
  { key: 'angry', label: '生气', natures: ['急躁'] },
  { key: 'happy', label: '开心', natures: ['开朗', '天真'] },
  { key: 'eyes', label: '闭眼', natures: ['悠闲', '懒散'] },
];

export const ALL_SHINY_NATURES: readonly string[] = SHINY_NATURE_TYPES.flatMap((item) => item.natures);

export function shinyNatureTypeOf(nature: string): ShinyNatureType | null {
  return SHINY_NATURE_TYPES.find((item) => item.natures.includes(nature)) ?? null;
}

export type ShinyTargetStatus = 'done' | 'todo' | 'missing';

export interface ShinyTarget {
  key: string;
  /** 蛋物种 id：按蛋组筛选 / 归属蛋用 */
  eggGameId: number;
  /** 该异色形态的代表物种 id（多形态同蛋时用于显示对应形态的头像） */
  formGameId: number;
  name: string;
  number: string;
  eggGroups: number[];
  recommended: string[];
  mainNature: string;
  mainType: ShinyNatureTypeKey | null;
  status: ShinyTargetStatus;
  shinyCount: number;
  shinyMale: number;
  shinyFemale: number;
}

/**
 * 可异色形态清单：按「异色形态链」（同一颗蛋 + 同一条进化链）聚合。
 * 同一个蛋可能有多个异色形态（如海盔虫 本来的样子 / 磨损的样子、加油蟹 两只 / 单只海葵），
 * 每个形态各是一条独立目标；异色个体只给它所属的那条形态链计数，不能顶替别的形态。
 */
export function buildShinyTargets(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  naturesOf: (gameId: number) => readonly string[],
): ShinyTarget[] {
  const byGameId = new Map(speciesList.map((entry) => [entry.gameId, entry]));
  const lineages = new Map<string, { eggGameId: number; entries: SpeciesEntry[] }>();
  for (const entry of speciesList) {
    if (entry.eggGameId == null || !isShinyCapableSpecies(entry)) continue;
    if (!entry.eggGroups.some(isBreedableGroup)) continue;
    const lineageKey = shinyLineageKey(entry);
    if (lineageKey == null) continue;
    const current = lineages.get(lineageKey) ?? { eggGameId: entry.eggGameId, entries: [] };
    current.entries.push(entry);
    lineages.set(lineageKey, current);
  }
  const lineageList = [...lineages.entries()].map(([lineageKey, info]) => {
    const rep =
      info.entries.find((entry) => entry.gameId === entry.eggGameId) ??
      [...info.entries].sort((a, b) => a.gameId - b.gameId)[0];
    return { lineageKey, eggGameId: info.eggGameId, rep };
  });
  lineageList.sort(
    (a, b) =>
      Number(a.rep.number) - Number(b.rep.number) ||
      a.eggGameId - b.eggGameId ||
      a.rep.gameId - b.rep.gameId,
  );
  const shinyByLineage = new Map<string, OwnedPet[]>();
  for (const pet of owned) {
    if (!isTrueShinyPet(pet, byGameId)) continue;
    const lineageKey = shinyLineageOfPet(pet, byGameId);
    if (lineageKey == null) continue;
    const list = shinyByLineage.get(lineageKey) ?? [];
    list.push(pet);
    shinyByLineage.set(lineageKey, list);
  }
  return lineageList.map(({ lineageKey, eggGameId, rep }) => {
    const recommended = [...naturesOf(eggGameId)];
    const mainNature = recommended[0] ?? '';
    const type = mainNature ? shinyNatureTypeOf(mainNature) : null;
    const shinies = shinyByLineage.get(lineageKey) ?? [];
    const qualified = shinies.some((pet) =>
      mainNature ? (type ? type.natures.includes(pet.nature) : pet.nature === mainNature) : true,
    );
    const status: ShinyTargetStatus = qualified ? 'done' : shinies.length > 0 ? 'todo' : 'missing';
    return {
      key: `shiny:${lineageKey}`,
      eggGameId,
      formGameId: rep.gameId,
      name: speciesDisplayName(rep, rep.name),
      number: rep.number,
      eggGroups: (rep.eggGroups ?? []).filter(isBreedableGroup),
      recommended,
      mainNature,
      mainType: type?.key ?? null,
      status,
      shinyCount: shinies.length,
      shinyMale: shinies.filter((pet) => pet.gender === '公').length,
      shinyFemale: shinies.filter((pet) => pet.gender === '母').length,
    };
  });
}

export interface PetShape {
  voiceDb: number | null;
  weightPercent?: number | null;
}

export function isVoiceDouble(voiceDb: number | null): boolean {
  return Math.abs(voiceDb ?? 0) >= 96;
}

export function isVoiceFull(voiceDb: number | null): boolean {
  return Math.abs(voiceDb ?? 0) >= 100;
}

export function isWeightDouble(weightPercent: number | null | undefined): boolean {
  return weightPercent != null && (weightPercent >= 98 || weightPercent <= 2);
}

export function isWeightFull(weightPercent: number | null | undefined): boolean {
  return weightPercent != null && (weightPercent >= 100 || weightPercent <= 0);
}

export function isDoubleShape(shape: PetShape): boolean {
  return isVoiceDouble(shape.voiceDb) && isWeightDouble(shape.weightPercent);
}

export function isFullShape(shape: PetShape): boolean {
  return isVoiceFull(shape.voiceDb) && isWeightFull(shape.weightPercent);
}

export type ShinyPairState = 'done' | 'double' | 'iter' | 'gap';

export interface ShinyPairEvaluation {
  state: ShinyPairState;
  gens: number | null;
  childVoice: number;
  childWeight: number | null;
}

/** 当前看板目标条件：模式 + 选中的条件奖牌（单牌为六种单奖牌之一）。 */
export interface ShinyTargetScope {
  mode: TargetMode;
  grade: TargetGrade;
}

/** 声音：父母实际档值平均后向零取整；体重按平均百分位估算（标「估」）。 */
export function nextShinyGeneration(seed: PetShape, anchor: PetShape): PetShape {
  const weight =
    seed.weightPercent != null && anchor.weightPercent != null
      ? (seed.weightPercent + anchor.weightPercent) / 2
      : null;
  return { voiceDb: Math.trunc(((seed.voiceDb ?? 0) + (anchor.voiceDb ?? 0)) / 2), weightPercent: weight };
}

/**
 * 预估子代是否命中当前目标奖牌（仅用于异色迭代估算，不是实际个体判定）：
 * - 单牌：按所选单奖牌判定（体型牌以体重向 98%/2% 逼近估算，声音牌同现有阈值）；
 * - 双牌：按 GRADE_BODY/GRADE_VOICE 的方向（大/小、婉/粗），声音 |dB|>=96、体重 98%/2%；
 * - 满分双牌：同方向，声音必须 ±100、体重 100%/0%。
 */
export function meetsShinyTarget(shape: PetShape, mode: TargetMode, grade: TargetGrade): boolean {
  const weight = shape.weightPercent;
  const voice = shape.voiceDb ?? 0;
  if (isSingleMedal(grade)) {
    switch (grade) {
      case '大块头':
        return weight != null && weight >= 98;
      case '小不点':
        return weight != null && weight <= 2;
      case '婉转声':
        return voice >= 96 && voice <= 100;
      case '粗嗓门':
        return voice <= -96;
      case '+100':
        return voice === 100;
      case '-100':
        return voice === -100;
      default:
        return false;
    }
  }
  const wantBig = GRADE_BODY[grade] === '大块头';
  const wantSweet = GRADE_VOICE[grade] === '婉转声';
  const voiceOk =
    mode === 'perfect'
      ? wantSweet
        ? voice === 100
        : voice === -100
      : wantSweet
        ? voice >= 96 && voice <= 100
        : voice <= -96;
  if (!voiceOk || weight == null) return false;
  const bigLimit = mode === 'perfect' ? 100 : 98;
  const smallLimit = mode === 'perfect' ? 0 : 2;
  return wantBig ? weight >= bigLimit : weight <= smallLimit;
}

function bestIterationGens(
  mShape: PetShape,
  sShape: PetShape,
  anchorQualifies: (shape: PetShape) => boolean,
  goalMet: (shape: PetShape) => boolean,
): number | null {
  const candidates: Array<{ seed: PetShape; anchor: PetShape }> = [];
  if (anchorQualifies(sShape)) candidates.push({ seed: mShape, anchor: sShape });
  if (anchorQualifies(mShape)) candidates.push({ seed: sShape, anchor: mShape });
  let best: number | null = null;
  for (const { seed, anchor } of candidates) {
    if (anchor.weightPercent == null || seed.weightPercent == null) continue;
    let current = seed;
    for (let gen = 1; gen <= 8; gen += 1) {
      const next = nextShinyGeneration(current, anchor);
      if (next.voiceDb === current.voiceDb && next.weightPercent === current.weightPercent) break;
      current = next;
      if (goalMet(current)) {
        best = best == null ? gen : Math.min(best, gen);
        break;
      }
    }
  }
  return best;
}

export function evaluateShinyPair(
  mother: PetShape,
  stud: PetShape,
  scope?: ShinyTargetScope | null,
): ShinyPairEvaluation {
  const child = nextShinyGeneration(mother, stud);
  const childFields = { childVoice: child.voiceDb ?? 0, childWeight: child.weightPercent ?? null };
  const mShape: PetShape = { voiceDb: mother.voiceDb, weightPercent: mother.weightPercent };
  const sShape: PetShape = { voiceDb: stud.voiceDb, weightPercent: stud.weightPercent };
  if (scope) {
    const { mode, grade } = scope;
    if (mode === 'perfect') {
      // 满分双牌要求父母双方都达到该奖牌组合的满分条件（预估子代满分不算，也不再把非满分父母降级成双牌或迭代路线）。
      const fullGoal = (shape: PetShape): boolean => meetsShinyTarget(shape, mode, grade);
      return {
        state: fullGoal(mShape) && fullGoal(sShape) ? 'done' : 'gap',
        gens: null,
        ...childFields,
      };
    }
    if (meetsShinyTarget(child, mode, grade)) return { state: 'done', gens: null, ...childFields };
    const gens = bestIterationGens(
      mShape,
      sShape,
      (shape) => meetsShinyTarget(shape, mode, grade),
      (shape) => meetsShinyTarget(shape, mode, grade),
    );
    return gens != null
      ? { state: 'iter', gens, ...childFields }
      : { state: 'gap', gens: null, ...childFields };
  }
  // 满分必须双方都是满分：只预估子代满分但父母一方未满，不能算配成。
  if (isFullShape(mShape) && isFullShape(sShape) && isFullShape(child)) {
    return { state: 'done', gens: null, ...childFields };
  }
  if (isDoubleShape(child)) return { state: 'double', gens: null, ...childFields };
  const mDouble = isDoubleShape(mShape);
  const sDouble = isDoubleShape(sShape);
  // 单牌种子 + 同向双牌锚点：逐代替换种子，模拟最小代数（最多 8 代）。
  const candidates: Array<{ seed: PetShape; anchor: PetShape }> = [];
  if (sDouble) candidates.push({ seed: mShape, anchor: sShape });
  if (mDouble) candidates.push({ seed: sShape, anchor: mShape });
  let best: number | null = null;
  for (const { seed, anchor } of candidates) {
    if (anchor.weightPercent == null || seed.weightPercent == null) continue;
    let current = seed;
    for (let gen = 1; gen <= 8; gen += 1) {
      current = nextShinyGeneration(current, anchor);
      if (isDoubleShape(current)) {
        best = best == null ? gen : Math.min(best, gen);
        break;
      }
      if (current.voiceDb === seed.voiceDb && current.weightPercent === seed.weightPercent) break;
    }
  }
  return best != null
    ? { state: 'iter', gens: best, ...childFields }
    : { state: 'gap', gens: null, ...childFields };
}

export type ShinyPairGroup = 'double' | 'single' | 'form';

export interface ShinyPlan {
  id: string;
  group: ShinyPairGroup;
  account: string;
  mother: OwnedPet;
  motherKey: string;
  stud: OwnedPet;
  studKey: string;
  motherBase: SpeciesEntry;
  studBase: SpeciesEntry;
  /** 仅种公推荐使用，按后代所属血脉排清单优先级。 */
  studPriority?: number;
  alternatives: OwnedPet[];
  mainNature: string;
  recommended: string[];
  mainHit: number;
  shinyRate: number;
  overall: number;
  evaluation: ShinyPairEvaluation;
}

export const SHINY_GROUPS: readonly { key: ShinyPairGroup; label: string; rate: number }[] = [
  { key: 'double', label: '双异色', rate: 1.44 },
  { key: 'single', label: '单异色', rate: 0.72 },
  // 普通 × 普通也能极小概率孵出异色蛋；这里只给一个极低估值用于排序与展示，不是官方精确概率。
  { key: 'form', label: '可异色形态', rate: 0.05 },
];

export const shinyGroupRate = (group: ShinyPairGroup): number =>
  group === 'double' ? 1.44 : group === 'single' ? 0.72 : 0.05;

export type ShinyPanelFocus = 'all' | 'studs' | 'mothers';

/**
 * 看板并入后的路线口径：
 * - studs：种公推荐只保留可直接达成或可迭代的路线，gap（无路线）不占推荐位；
 * - mothers：母本缺口只保留未达成的路线（double / iter / gap），已达成的不再算缺口；
 * - all：图鉴面板用的全量拷贝。
 */
export function shinyPlansForFocus(
  plans: readonly ShinyPlan[],
  focus: ShinyPanelFocus,
): ShinyPlan[] {
  if (focus === 'mothers') return plans.filter((plan) => plan.evaluation.state !== 'done');
  if (focus === 'studs') return plans.filter((plan) => plan.evaluation.state !== 'gap');
  return [...plans];
}

export function mainNatureChance(motherNature: string, studNature: string, mainNature: string): number {
  if (!mainNature) return 0;
  const motherHit = motherNature === mainNature;
  const studHit = studNature === mainNature;
  if (motherHit && studHit) return 60;
  return motherHit || studHit ? 30 : 0;
}

/** 奖牌质量分（声音满/双牌 2/1 分 + 体重满/双牌 2/1 分）：异色面板优先补区块选公排序复用，不读 OwnedPet 上不存在的字段。 */
export function qualityScore(pet: OwnedPet): number {
  const voice = isVoiceFull(pet.voiceDb) ? 2 : isVoiceDouble(pet.voiceDb) ? 1 : 0;
  const weight = pet.weightPercent == null
    ? 0
    : isWeightFull(pet.weightPercent)
      ? 2
      : isWeightDouble(pet.weightPercent)
        ? 1
        : 0;
  return voice + weight;
}

function petIdentity(pet: OwnedPet, index: number): string {
  return pet.captureId ?? `${pet.account}:${pet.gameId}:${pet.boxGroup ?? ''}:${pet.boxNumber ?? ''}:${pet.slotOrder ?? index}`;
}

function commonEggGroups(a: SpeciesEntry, b: SpeciesEntry): number[] {
  const bSet = new Set(b.eggGroups);
  return a.eggGroups.filter((groupId) => groupId >= 2 && groupId <= 15 && bSet.has(groupId));
}

/**
 * 从「本号」背包里生成异色配窝方案：
 * - 同一账号内，按每个母本蛋链挑一只最优母本（有异色先用异色）；
 * - 在同账号、共享蛋组的公本里自动挑综合最优的一只（先双异色/单异色，再品质，再主性格）；
 * - 一只母本只配一个种公；同一只种公可被多张卡共用（只提醒不拦截）。
 * - 2026-12-26 第五轮口径：母本物种仍须登记可异色形态；种公只要求是同账号、能繁育的公本，
 *   不要求物种有异色形态（无形态物种/形态的公本也可配，按真实异色标记落 single / form）。
 * - 传入 `scope` 且 `scope.mode === 'perfect'`（满分双牌）时，母本与种公候选先按当前目标
 *   `meetsShinyTarget` 过滤（双方都必须满分且方向正确），再在合格候选里按既有排序挑最优；
 *   非 perfect（medal / single）与不传 scope 时保持原排序，不做目标过滤。
 */
export function buildShinyPlans(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  naturesOf: (gameId: number) => readonly string[],
  scope?: ShinyTargetScope | null,
): ShinyPlan[] {
  const byGameId = new Map(speciesList.map((entry) => [entry.gameId, entry]));
  const perfectScope = scope?.mode === 'perfect' ? scope : null;
  const fitsPerfectGoal = (pet: OwnedPet): boolean =>
    perfectScope != null &&
    meetsShinyTarget(
      { voiceDb: pet.voiceDb, weightPercent: pet.weightPercent },
      perfectScope.mode,
      perfectScope.grade,
    );
  const accounts = [...new Set(owned.map((pet) => pet.account))];
  const plans: ShinyPlan[] = [];
  for (const account of accounts) {
    const trueShiny = (pet: OwnedPet): boolean => isTrueShinyPet(pet, byGameId);
    // 账号内下标与界面 scopedOwned.forEach 的顺序一致，换种公时才能准确排除当前个体。
    const accountPets = owned
      .filter((pet) => pet.account === account)
      .map((pet, index) => ({ pet, key: petIdentity(pet, index) }));
    const males = accountPets.filter(({ pet }) => {
      if (pet.gender !== '公') return false;
      if (perfectScope != null && !fitsPerfectGoal(pet)) return false;
      const base = byGameId.get(pet.gameId);
      // 2026-12-26 第五轮口径：种公只看性别与能否繁育，不要求物种有异色形态（普通/无形态公本也可配）。
      return base != null && base.eggGroups.some(isBreedableGroup);
    });
    const bestFemaleByLineage = new Map<
      string,
      { pet: OwnedPet; key: string; base: SpeciesEntry; lineageKey: string; eggId: number }
    >();
    for (const item of accountPets) {
      const { pet } = item;
      if (pet.gender !== '母') continue;
      if (perfectScope != null && !fitsPerfectGoal(pet)) continue;
      const base = byGameId.get(pet.gameId);
      const eggId = base?.eggGameId;
      if (!base || eggId == null) continue;
      // 单异色/双异色都要母亲自己属于可异色形态；多形态（枯水期/储水时/磨损/上下弦等）
      // 只要图鉴登记了 has_shiny 就各自建一条形态链，各算各的目标。
      if (!isShinyCapableSpecies(base)) continue;
      if (!base.eggGroups.some(isBreedableGroup)) continue;
      const lineageKey = shinyLineageKey(base);
      if (lineageKey == null) continue;
      const current = bestFemaleByLineage.get(lineageKey);
      if (!current) {
        bestFemaleByLineage.set(lineageKey, { ...item, base, lineageKey, eggId });
        continue;
      }
      const rank = (candidate: OwnedPet): number[] => [
        trueShiny(candidate) ? 1 : 0,
        qualityScore(candidate),
        candidate.nature === (naturesOf(eggId)[0] ?? '') ? 1 : 0,
        candidate.voiceDb ?? 0,
      ];
      const a = rank(pet);
      const b = rank(current.pet);
      let better = false;
      for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i]) {
          better = a[i] > b[i];
          break;
        }
      }
      if (better) bestFemaleByLineage.set(lineageKey, { ...item, base, lineageKey, eggId });
    }
    // 对固定主性格，母本贡献的命中率对所有公本相同。每个主性格只排一次，
    // 再按母本的蛋组取前七个。稳定排序保留同分公本在背包中的顺序。
    const ranked = males.map((item) => ({
      ...item, base: byGameId.get(item.pet.gameId)!, shiny: trueShiny(item.pet),
      priority: Number(priorityStudRank(item.pet.gameId) !== Number.MAX_SAFE_INTEGER),
      quality: qualityScore(item.pet),
    }));
    const orders = new Map<string, typeof ranked>();
    for (const motherItem of bestFemaleByLineage.values()) {
      const mBase = motherItem.base;
      const recommended = [...naturesOf(motherItem.eggId)];
      const mainNature = recommended[0] ?? '';
      let order = orders.get(mainNature);
      if (!order) {
        order = [...ranked].sort((a, b) =>
          Number(b.shiny) - Number(a.shiny) ||
          b.priority - a.priority ||
          b.quality - a.quality ||
          (mainNature ? Number(b.pet.nature === mainNature) - Number(a.pet.nature === mainNature) : 0) ||
          (b.pet.voiceDb ?? 0) - (a.pet.voiceDb ?? 0));
        orders.set(mainNature, order);
      }
      const candidates: typeof ranked = [];
      for (const father of order) {
        if (!mBase.eggGroups.some((id) => isBreedableGroup(id) && father.base.eggGroups.includes(id))) continue;
        candidates.push(father);
        if (candidates.length === 7) break;
      }
      const studItem = candidates[0];
      if (!studItem) continue;
      const mShiny = trueShiny(motherItem.pet);
      const sShiny = studItem.shiny;
      const sBase = studItem.base;
      const motherCapable = isShinyCapableSpecies(motherItem.base);
      if (!motherCapable) continue;
      // 母本可异色、种公无形态且非异色：双非异色落 form（听天由命）；母本真异色仍按 single 0.72%。
      const group: ShinyPairGroup = mShiny && sShiny ? 'double' : mShiny || sShiny ? 'single' : 'form';
      const mainHit = mainNatureChance(motherItem.pet.nature, studItem.pet.nature, mainNature);
      const shinyRate = shinyGroupRate(group);
      plans.push({
        id: `${account}:${motherItem.lineageKey}`,
        group,
        account,
        mother: motherItem.pet,
        motherKey: motherItem.key,
        stud: studItem.pet,
        studKey: studItem.key,
        motherBase: mBase,
        studBase: sBase,
        alternatives: candidates.slice(1, 7).map((item) => item.pet),
        mainNature,
        recommended,
        mainHit,
        shinyRate,
        overall: Math.round(shinyRate * mainHit * 10) / 1000,
        evaluation: evaluateShinyPair(motherItem.pet, studItem.pet, scope),
      });
    }
  }
  const groupRank: Record<ShinyPairGroup, number> = { double: 0, single: 1, form: 2 };
  const stateRank: Record<ShinyPairState, number> = { done: 0, double: 1, iter: 2, gap: 3 };
  return plans.sort(
    (a, b) =>
      groupRank[a.group] - groupRank[b.group] ||
      stateRank[a.evaluation.state] - stateRank[b.evaluation.state] ||
      b.overall - a.overall ||
      b.mainHit - a.mainHit ||
      a.id.localeCompare(b.id),
  );
}

/** 先找本号未覆盖的目标，再比较能传该性格的所有同号配对。每只母本只分配一次，同血脉优先补更多未分配的蛋组与性格。 */
export function buildShinyStudPlans(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  scope: ShinyTargetScope,
  coverageSlots: readonly CoverageSlot[],
): ShinyPlan[] {
  const slots = coverageSlots.filter((slot) => slot.grade === scope.grade);
  if (!slots.length) return [];
  const catalog = [...speciesList];
  const index = buildCoverageIndex(catalog);
  const byId = new Map(catalog.map((entry) => [entry.gameId, entry]));
  const ranks = new Map<string, number>();
  for (const id of PRIORITY_STUD_IDS) {
    const lineage = shinyLineageKey(byId.get(id));
    if (lineage && !ranks.has(lineage)) ranks.set(lineage, priorityStudRank(id));
  }
  const fits = (pet: OwnedPet) => scope.mode !== 'perfect' || meetsShinyTarget(pet, scope.mode, scope.grade);
  const selected: ShinyPlan[] = [];
  for (const account of new Set(owned.map((pet) => pet.account))) {
    const local = owned.filter((pet) => pet.account === account);
    const shiny = local.filter((pet) => isTrueShinyPet(pet, byId));
    const coverage = computeStudCoverage(slots, catalog, shiny, {}, scope.mode);
    const missing = new Map<number, Set<string>>();
    for (const cell of coverage.cells) {
      if (cell.state === 'covered') continue;
      const names = missing.get(cell.groupId) ?? new Set<string>();
      names.add(cell.natureName);
      missing.set(cell.groupId, names);
    }
    if (!missing.size) continue;
    const parents = local.map((pet, i) => ({
      pet, key: petIdentity(pet, i), base: byId.get(pet.gameId), shiny: isTrueShinyPet(pet, byId),
      quality: qualityScore(pet),
    })).filter(({ pet }) => fits(pet));
    // 同蛋组且传性格、异色率、奖牌迭代数值完全相同的父本只比较一次。
    // 换公仍从原背包枚举，保留每个个体。
    type Parent = (typeof parents)[number];
    const fathers = new Map<number, Map<string, Parent>>();
    const shapeKey = ({ pet, shiny }: Parent) =>
      JSON.stringify([pet.nature, shiny, pet.voiceDb, pet.weightPercent]);
    for (const father of parents) {
      if (father.pet.gender !== '公' || !father.base) continue;
      const key = shapeKey(father);
      for (const group of father.base.eggGroups) {
        if (!isBreedableGroup(group)) continue;
        const bucket = fathers.get(group) ?? new Map<string, Parent>();
        if (!bucket.has(key)) bucket.set(key, father);
        fathers.set(group, bucket);
      }
    }
    type Candidate = { plan: ShinyPlan; slots: string[]; quality: number };
    const byLineage = new Map<string, Candidate[]>();
    const compare = (a: Candidate, b: Candidate) =>
      b.plan.overall - a.plan.overall || b.quality - a.quality;
    for (const m of parents) {
      const mother = m.pet;
      const lineage = shinyLineageKey(m.base);
      if (mother.gender !== '母' || !lineage || !m.base || !isShinyCapableSpecies(m.base)
        || !index.canBreedMale(mother)) continue;
      const needs = new Set<string>();
      for (const group of m.base.eggGroups) {
        for (const nature of missing.get(group) ?? []) needs.add(nature);
      }
      if (!needs.size) continue;
      // 同形同名仍可能是不同个体。只合并同一母本能补相同目标的父本。
      const byNature = new Map<string, Candidate>();
      const maternal = needs.has(mother.nature);
      const candidates = new Set<Parent>();
      for (const group of m.base.eggGroups) {
        for (const father of fathers.get(group)?.values() ?? []) {
          if (maternal || needs.has(father.pet.nature)) candidates.add(father);
        }
      }
      for (const f of candidates) {
        const stud = f.pet;
        if (!f.base) continue;
        const group = m.shiny && f.shiny ? 'double' : m.shiny || f.shiny ? 'single' : 'form';
        const shinyRate = shinyGroupRate(group);
        const paternal = needs.has(stud.nature);
        const mainNature = maternal ? mother.nature : stud.nature;
        const extra = paternal && stud.nature !== mainNature ? stud.nature : '';
        const mainHit = mainNatureChance(mother.nature, stud.nature, mainNature);
        const overall = Math.round(shinyRate * mainHit * 10) / 1000;
        const quality = f.quality + m.quality;
        const current = byNature.get(extra || mainNature);
        if (current && (current.plan.overall > overall ||
          (current.plan.overall === overall && current.quality >= quality))) continue;
        // 已入选的同目标配对必定可行，只有排名能超越它时才需要模拟代际迭代。
        const evaluation = evaluateShinyPair(mother, stud, scope);
        if (evaluation.state === 'gap' || (scope.mode === 'perfect' && evaluation.state !== 'done')) continue;
        const recommended = extra ? [mainNature, extra] : [mainNature];
        const slots: string[] = [];
        for (const groupId of m.base.eggGroups) {
          for (const nature of recommended) {
            if (missing.get(groupId)?.has(nature)) slots.push(groupId + ':' + nature);
          }
        }
        const plan: ShinyPlan = {
          id: JSON.stringify(['stud', account, m.key, f.key]), account, mother, motherBase: m.base,
          motherKey: m.key, stud, studBase: f.base, studKey: f.key, group, evaluation,
          mainNature, recommended, mainHit, shinyRate, overall, alternatives: [],
          studPriority: ranks.get(lineage) ?? Number.MAX_SAFE_INTEGER,
        };
        byNature.set(extra || mainNature, { plan, slots, quality });
      }
      const choices = byLineage.get(lineage) ?? [];
      choices.push(...byNature.values());
      byLineage.set(lineage, choices);
    }
    const used = new Set<string>();
    for (const choices of byLineage.values()) {
      const served = new Set<string>();
      while (true) {
        let best: Candidate | undefined;
        let gain = 0;
        for (const choice of choices) {
          if (used.has(choice.plan.motherKey)) continue;
          let count = 0;
          for (const slot of choice.slots) if (!served.has(slot)) count++;
          if (count > gain || (count === gain && best && compare(choice, best) < 0)) {
            best = choice;
            gain = count;
          }
        }
        if (!best) break;
        used.add(best.plan.motherKey);
        for (const slot of best.slots) served.add(slot);
        selected.push(best.plan);
      }
    }
  }
  return selected.sort((a, b) => (a.studPriority! - b.studPriority!) || b.overall - a.overall);
}

/** 用「换一只」后的新种公重算一张方案（保持母本/主性格/候选池）。 */
export function withPlanStud(
  plan: ShinyPlan,
  stud: OwnedPet,
  studKey?: string,
  scope?: ShinyTargetScope | null,
  studBase?: SpeciesEntry | null,
): ShinyPlan {
  const mainHit = mainNatureChance(plan.mother.nature, stud.nature, plan.mainNature);
  const motherCapable = isShinyCapableSpecies(plan.motherBase);
  const motherShiny = plan.mother.isShiny && motherCapable;
  const studShiny =
    stud.isShiny && (studBase ? isShinyCapableSpecies(studBase) : true);
  const group: ShinyPairGroup = !motherCapable
    ? 'form'
    : motherShiny && studShiny
      ? 'double'
      : motherShiny || studShiny
        ? 'single'
        : 'form';
  const shinyRate = shinyGroupRate(group);
  return {
    ...plan,
    stud,
    studKey: studKey ?? `swap:${petIdentity(stud, 0)}`,
    group,
    mainHit,
    shinyRate,
    overall: Math.round(shinyRate * mainHit * 10) / 1000,
    evaluation: evaluateShinyPair(plan.mother, stud, scope),
  };
}

/**
 * 「听天由命」兜底线（2026-12-26 口径）：
 * 当普通异色配窝路线一条都没算出来时，为当前账号里可异色形态、可繁育的母本，
 * 找同账号、共享蛋组的可繁育公本，生成兜底方案。
 * - 形态准入（第五轮口径）：母本物种必须是 isShinyCapableSpecies 为真；种公不要求有异色形态，
 *   只要物种存在、蛋组可繁育、与母本共享蛋组即可；
 * - 实际异色状态仍按双方真实异色标记落入 double / single / form 三组，套用原概率公式
 *   （无形态公本即使标了 isShiny 也不算真异色）；
 * - 没有合格公本的母本不出卡。
 */
export function buildShinyFallbackPlans(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  naturesOf: (gameId: number) => readonly string[],
): ShinyPlan[] {
  const byGameId = new Map(speciesList.map((entry) => [entry.gameId, entry]));
  const accounts = [...new Set(owned.map((pet) => pet.account))];
  const plans: ShinyPlan[] = [];
  for (const account of accounts) {
    const accountPets = owned
      .filter((pet) => pet.account === account)
      .map((pet, index) => ({ pet, key: petIdentity(pet, index), base: byGameId.get(pet.gameId) }));
    const breedableMother = (base: SpeciesEntry | undefined): base is SpeciesEntry =>
      base != null && isShinyCapableSpecies(base) && base.eggGroups.some(isBreedableGroup);
    const breedableStud = (base: SpeciesEntry | undefined): base is SpeciesEntry =>
      base != null && base.eggGroups.some(isBreedableGroup);
    const males = accountPets.filter(
      (item): item is { pet: OwnedPet; key: string; base: SpeciesEntry } =>
        item.pet.gender === '公' && breedableStud(item.base),
    );
    for (const motherItem of accountPets) {
      if (motherItem.pet.gender !== '母') continue;
      const mBase = motherItem.base;
      if (!breedableMother(mBase)) continue;
      const eggId = mBase.eggGameId ?? mBase.gameId;
      const recommended = [...naturesOf(eggId)];
      const mainNature = recommended[0] ?? '';
      const candidates = males.filter(({ base }) => commonEggGroups(mBase, base).length > 0);
      const studItem = candidates[0];
      if (!studItem) continue;
      const motherShiny = isTrueShinyPet(motherItem.pet, byGameId);
      const studShiny = isTrueShinyPet(studItem.pet, byGameId);
      const group: ShinyPairGroup = motherShiny && studShiny ? 'double' : motherShiny || studShiny ? 'single' : 'form';
      const mainHit = mainNatureChance(motherItem.pet.nature, studItem.pet.nature, mainNature);
      const shinyRate = shinyGroupRate(group);
      plans.push({
        id: `fallback:${motherItem.key}:${studItem.key}`,
        group,
        account,
        mother: motherItem.pet,
        motherKey: motherItem.key,
        stud: studItem.pet,
        studKey: studItem.key,
        motherBase: mBase,
        studBase: studItem.base,
        alternatives: [],
        mainNature,
        recommended,
        mainHit,
        shinyRate,
        overall: Math.round(shinyRate * mainHit * 10) / 1000,
        evaluation: evaluateShinyPair(motherItem.pet, studItem.pet),
      });
    }
  }
  const groupRank: Record<ShinyPairGroup, number> = { double: 0, single: 1, form: 2 };
  const stateRank: Record<ShinyPairState, number> = { done: 0, double: 1, iter: 2, gap: 3 };
  return plans.sort(
    (a, b) =>
      groupRank[a.group] - groupRank[b.group] ||
      stateRank[a.evaluation.state] - stateRank[b.evaluation.state] ||
      b.overall - a.overall ||
      b.mainHit - a.mainHit ||
      a.id.localeCompare(b.id),
  );
}

/**
 * 形态准入（2026-12-26 第五轮口径）：只要求母本物种登记了可异色形态（isShinyCapableSpecies 为真）。
 * 种公不要求有异色形态——无形态物种/形态的公本只要可繁育也可作种公；
 * 普通未异色母本也允许；这里只看物种形态，不看个体当前是否异色。
 */
export function isShinyPlanAdmitted(plan: ShinyPlan): boolean {
  return isShinyCapableSpecies(plan.motherBase);
}

export interface ShinyPlanVisibility {
  focus: ShinyPanelFocus;
  /**
   * 当前账号（scopedOwned）+ 当前 mode 下，异色母本图鉴已达标（quality === true）的异色形态链 lineageKey 集合，
   * 由 shinyQualifiedMotherLineages / buildShinyMotherGroups 的结果给出。
   * 不传（例如没有选目标模式）时母本缺口只按 evaluation.state !== 'done' 判定。
   */
  qualifiedLineages?: ReadonlySet<string>;
}

/**
 * 单张方案（含 fallback「听天由命」线）在看板当前 focus 下是否可见（2026-12-26 口径）：
 * - 先过形态准入：母本物种没有异色形态 → 任何 focus 都不出卡（种公不要求有异色形态）；
 * - studs：只留可直接达成/可迭代（state !== 'gap'），不受母本图鉴 quality 过滤；
 * - mothers：选了 mode（提供 qualifiedLineages）时真实缺口只看质量 —— 该方案母本所属异色形态链
 *   在当前账号 + 当前 mode 下 quality === true（异色母本图鉴已达标）→ 不出卡（即使 state !== 'done'）；
 *   未收录 / 未达标（quality === false）仍出卡（即使配对已 done，再由看板目标门槛如满分来筛）；
 *   没选 mode（未提供 qualifiedLineages）时沿用旧口径：state === 'done' 不算缺口；
 * - all：准入后全部保留。
 */
export function shinyPlanVisible(plan: ShinyPlan, options: ShinyPlanVisibility): boolean {
  if (!isShinyPlanAdmitted(plan)) return false;
  const { focus, qualifiedLineages } = options;
  if (focus === 'studs') return plan.evaluation.state !== 'gap';
  if (focus === 'mothers') {
    // 没选 mode：没有质量数据，退回按 evaluation.state 判定「已达成不算缺口」。
    if (qualifiedLineages === undefined) return plan.evaluation.state !== 'done';
    const lineageKey = shinyLineageKey(plan.motherBase);
    if (lineageKey != null && qualifiedLineages.has(lineageKey)) return false;
    return true;
  }
  return true;
}

/** 看板 focus 过滤的统一入口：所有方案（含 fallback）都走同一套形态准入 + 真实缺口判定。 */
export function shinyPlansForView(plans: readonly ShinyPlan[], options: ShinyPlanVisibility): ShinyPlan[] {
  return plans.filter((plan) => shinyPlanVisible(plan, options));
}

/**
 * 异色母本清单：按「异色形态链」（同一颗蛋 + 同一条进化链）分组。
 * 与普通母本按蛋分组不同——同一颗蛋的多个异色形态（如海盔虫 本来的 / 磨损的样子、
 * 加油蟹 两只 / 单只海葵）在异色口径下是多个独立目标，必须各自保留、各自统计已收集。
 * 只有异色个体计入成员，非异色/首领异色不计。
 */
export function analyzeShinyMotherLineages(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  mode: TargetMode,
  criteria?: MotherCriteria,
  naturesOf?: (gameId: number) => readonly string[],
): { groups: MotherGroup[]; qualifiedLineages: ReadonlySet<string> } {
  const byGameId = new Map(speciesList.map((entry) => [entry.gameId, entry]));
  const lineages = new Map<
    string,
    { lineageKey: string; eggGameId: number; entries: SpeciesEntry[] }
  >();
  for (const entry of speciesList) {
    if (entry.eggGameId == null || !isShinyCapableSpecies(entry)) continue;
    if (!entry.eggGroups.some(isBreedableGroup)) continue;
    const lineageKey = shinyLineageKey(entry);
    if (lineageKey == null) continue;
    const current = lineages.get(lineageKey) ?? {
      lineageKey,
      eggGameId: entry.eggGameId,
      entries: [],
    };
    current.entries.push(entry);
    lineages.set(lineageKey, current);
  }
  const usedChainKeys = new Set<string>();
  const byLineage = new Map<
    string,
    { group: MotherGroup; bestClass: MotherClass | null; hasMother: boolean }
  >();
  // 先给"蛋物种本身"的形态链占住 egg:<id>（与普通页/搜索/计划收集同一 key），其它形态链加后缀。
  const ordered = [...lineages.values()].sort((a, b) => {
    const aBase = a.entries.some((entry) => entry.gameId === a.eggGameId) ? 0 : 1;
    const bBase = b.entries.some((entry) => entry.gameId === b.eggGameId) ? 0 : 1;
    return aBase - bBase || a.eggGameId - b.eggGameId || a.lineageKey.localeCompare(b.lineageKey);
  });
  for (const info of ordered) {
    const rep =
      info.entries.find((entry) => entry.gameId === info.eggGameId) ??
      [...info.entries].sort((a, b) => a.gameId - b.gameId)[0];
    const suffix = info.lineageKey.slice(String(info.eggGameId).length + 1);
    const plain = `egg:${info.eggGameId}`;
    const chainKey = !usedChainKeys.has(plain) ? plain : `${plain}#${suffix}`;
    usedChainKeys.add(chainKey);
    const group: MotherGroup = {
      chainKey,
      eggGameId: info.eggGameId,
      formGameId: rep.gameId,
      collected: false,
      quality: false,
      motherClass: null,
      formLabel: speciesDisplayName(rep, ''),
      number: rep.number,
      eggGroups: (rep.eggGroups ?? []).filter(isBreedableGroup).sort((a, b) => a - b),
      memberIndexes: [],
    };
    byLineage.set(info.lineageKey, { group, bestClass: null, hasMother: false });
  }
  owned.forEach((pet, index) => {
    const entry = byGameId.get(pet.gameId);
    if (entry == null || entry.eggGameId == null || !isShinyCapableSpecies(entry)) return;
    const lineageKey = shinyLineageKey(entry);
    const slot = lineageKey == null ? undefined : byLineage.get(lineageKey);
    if (slot == null) return;
    if (!isTrueShinyPet(pet, byGameId)) return;
    slot.group.memberIndexes.push(index);
    const motherClass = classifyMother(pet, mode);
    if (motherClass !== null) {
      slot.hasMother = true;
      slot.bestClass = betterMotherClass(slot.bestClass, motherClass);
    }
  });
  const result: MotherGroup[] = [];
  const members = criteria ? [...owned] : [];
  const qualifiedLineages = new Set<string>();
  for (const [lineageKey, slot] of byLineage) {
    const quality = isPetGrade(slot.bestClass);
    // 口径（2026-12-26）：只有本号真异色母本在图鉴里达标才算 quality === true；
    // 待孵蛋、别号、被排除账号都不在传进来的 owned 里，自然不算本号达成。
    const qualified = criteria
      ? isChainCollected(slot.group, members, criteria, naturesOf)
      : quality;
    if (qualified) qualifiedLineages.add(lineageKey);
    result.push({
      ...slot.group,
      collected: slot.hasMother,
      quality,
      motherClass: slot.bestClass,
    });
  }
  const rank = (group: MotherGroup): number =>
    group.motherClass === null ? 99 : MOTHER_CLASS_ORDER.indexOf(group.motherClass);
  result.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      Number(a.number) - Number(b.number) ||
      a.chainKey.localeCompare(b.chainKey),
  );
  return { groups: result, qualifiedLineages };
}

export function buildShinyMotherGroups(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  mode: TargetMode,
): MotherGroup[] {
  return analyzeShinyMotherLineages(speciesList, owned, mode).groups;
}

/**
 * 当前账号（scopedOwned）+ 当前 mode 下，异色母本图鉴已达标（buildShinyMotherGroups 的 quality === true）
 * 的异色形态链 lineageKey 集合，供看板母本缺口「真实缺口」判定（仅 focus === 'mothers' 生效）。
 */
export function shinyQualifiedMotherLineages(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  mode: TargetMode,
  criteria?: MotherCriteria,
  naturesOf?: (gameId: number) => readonly string[],
): ReadonlySet<string> {
  return analyzeShinyMotherLineages(speciesList, owned, mode, criteria, naturesOf).qualifiedLineages;
}

/** 种公矩阵：行蛋组 × 列（六类/八大/表情/自选），返回每格本号异色公本。 */
export interface ShinyStudCell {
  groupId: number;
  colKey: string;
  pets: OwnedPet[];
}

export function shinyMalesByEggGroup(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
): Map<number, OwnedPet[]> {
  const byGameId = new Map(speciesList.map((entry) => [entry.gameId, entry]));
  const result = new Map<number, OwnedPet[]>();
  for (const pet of owned) {
    if (pet.gender !== '公' || !isTrueShinyPet(pet, byGameId)) continue;
    const groups = byGameId.get(pet.gameId)?.eggGroups ?? [];
    for (const groupId of groups) {
      if (groupId < 2 || groupId > 15) continue;
      const list = result.get(groupId) ?? [];
      list.push(pet);
      result.set(groupId, list);
    }
  }
  return result;
}

/** 看板「异色全收集 / 异色种公全收集」两个数字：只统计异色个体，口径与普通全收集一致。 */
export interface ShinyCollectionProgress {
  /** 组内全部目标槽位都已有达标异色种公的蛋组数 */
  studPassedGroups: number;
  /** 参与统计的蛋组数（与普通种公卡同一个分母） */
  studGroupCount: number;
  /** 有达标异色母本的蛋组数 */
  motherCollected: number;
  /** 可繁育的异色形态链总数 */
  motherTotal: number;
}

export function computeShinyCollectionProgress(input: {
  owned: readonly OwnedPet[];
  species: readonly SpeciesEntry[];
  eggGroupNames: Record<number, string>;
  slots: readonly CoverageSlot[];
  mode: TargetMode;
  motherCriteria: MotherCriteria;
  /** 兼容旧调用方预先统计的异色目标数。 */
  motherTotal?: number;
  naturesOf: (gameId: number) => readonly string[];
}): ShinyCollectionProgress {
  const speciesList = [...input.species];
  const byGameId = new Map(speciesList.map((entry) => [entry.gameId, entry]));
  const shinyOwned = input.owned.filter((pet) => isTrueShinyPet(pet, byGameId));
  const stud = computeStudCoverage(
    [...input.slots],
    speciesList,
    shinyOwned,
    input.eggGroupNames,
    input.mode,
  );
  const shinyMotherGroups = buildShinyMotherGroups(speciesList, shinyOwned, input.mode);
  const motherCollected = countQualifiedMotherChains(
    shinyMotherGroups,
    shinyOwned,
    input.motherCriteria,
    input.naturesOf,
  );
  return {
    studPassedGroups: stud.passedGroups,
    studGroupCount: stud.groupCount,
    motherCollected,
    motherTotal: input.motherTotal ?? shinyMotherGroups.length,
  };
}
