import type { OwnedPet, SpeciesEntry } from './types';
import { isBreedableGroup } from './eggs';
import { speciesDisplayName } from './speciesName';
import { groupSpeciesFamilies } from './speciesFamily';
import { breedingBodyGradeOf, heightBodyOf } from '../shared/bodySize.js';
import { isTrueShinyPet } from './shinyIdentity';

export type TagKind = 'account' | 'body' | 'voice' | 'gender' | 'shiny' | 'eggGroup' | 'nature';

export interface HeightRange {
  min: number;
  max: number;
}

export const DEFAULT_HEIGHT_RANGE: HeightRange = { min: 0, max: 100 };

export function matchesHeightRange(
  heightPercent: number | null | undefined,
  range: HeightRange,
): boolean {
  if (range.min === 0 && range.max === 100) return true;
  return (
    typeof heightPercent === 'number' &&
    Number.isFinite(heightPercent) &&
    heightPercent >= range.min &&
    heightPercent <= range.max
  );
}

/** 体重百分位范围（与身高同一套 0~100 口径）。 */
export type WeightRange = HeightRange;
export const DEFAULT_WEIGHT_RANGE: WeightRange = { min: 0, max: 100 };

/** 体型筛选的两个维度（2026-11-17 用户口径：身高 / 体重可切换）。 */
export type SizeField = 'height' | 'weight';
/** 体型筛选的两种单位：百分比（0~100）/ 数值（身高米、体重公斤）。 */
export type SizeUnit = 'percent' | 'value';

/** 数值档的默认区间（米 / 公斤），按图鉴里的实际跨度给一个略宽松的范围。 */
export const DEFAULT_SIZE_VALUE_RANGES: Record<SizeField, HeightRange> = {
  height: { min: 0, max: 1.2 },
  weight: { min: 0, max: 20 },
};

/** 百分位 → 真实身高（米）；缺图鉴区间或百分位时返回 null。 */
export function heightMetersOf(
  size: { min: number; max: number } | null | undefined,
  percent: number | null | undefined,
): number | null {
  if (!size || typeof percent !== 'number' || !Number.isFinite(percent)) return null;
  return size.min + (size.max - size.min) * (percent / 100);
}

/** 百分位 → 真实体重（公斤）；缺图鉴区间或百分位时返回 null。 */
export function weightKgOf(
  size: { small: number; big: number } | null | undefined,
  percent: number | null | undefined,
): number | null {
  if (!size || typeof percent !== 'number' || !Number.isFinite(percent)) return null;
  return size.small + (size.big - size.small) * (percent / 100);
}

export interface PetTag {
  id: string;
  kind: TagKind;
  label: string;
}

export interface BuildResult {
  tags: PetTag[]; // 所有可选标签（含每种标签的命中数）
  tagCounts: Record<string, number>; // 标签 id → 命中精灵数（不受当前筛选影响）
  index: Record<string, number[]>; // 标签 id → 精灵在 owned 数组中的下标
}

const BIG_BODY = '大块头';
const SMALL_BODY = '小不点';

/**
 * 目标模式（全局生效）：
 * - `single` 单牌：体型牌或声音牌任意拿到一张即达标；
 * - `medal` 双牌：体型牌 + 声音牌（`|dB| >= 96`）；
 * - `perfect` 满分双牌：体型牌 + 满声（`|dB| == 100`）。
 * 顺序按界面分段：单牌 → 双牌 → 满分双牌。
 */
export type TargetMode = 'single' | 'medal' | 'perfect';

export const TARGET_MODE_LABELS: Record<TargetMode, string> = {
  single: '单牌',
  medal: '双牌',
  perfect: '满分双牌',
};

/** 目标模式在界面上的固定顺序（单牌放在双牌左边，满分双牌在双牌右边）。 */
export const TARGET_MODE_ORDER: readonly TargetMode[] = ['single', 'medal', 'perfect'];

const PERFECT_DB = 100;
const MEDAL_DB = 96;

/**
 * 4 个档位，id 用上游的叫法（大婉 / 小婉 / 大粗 / 小粗）。
 * 展示时按模式加前缀：追满分 → 「满分大婉」，追双牌 → 「大婉」。
 *
 * - `大婉`：大块头 + 婉转声；`小婉`：小不点 + 婉转声；
 * - `大粗` / `小粗`：大块头 / 小不点 + 粗嗓门。
 *
 * 体型与声音方向是两类独立目标，所以 4 档各自算一类。
 */
export type PetGrade = '大婉' | '小婉' | '大粗' | '小粗';

/**
 * 单牌模式下可单独追踪的 6 种单奖牌（用户 2026-12-25：按图标单选）。
 * 它们是独立的单牌目标，不再强行归到「体型 × 声音」四组合里。
 */
export type SingleMedal = '大块头' | '小不点' | '婉转声' | '+100' | '粗嗓门' | '-100';

/** 单奖牌图标选择器的固定顺序：体型牌、声音牌、满声牌。 */
export const SINGLE_MEDAL_ORDER: readonly SingleMedal[] = [
  '大块头',
  '小不点',
  '婉转声',
  '+100',
  '粗嗓门',
  '-100',
];

export const DEFAULT_SINGLE_MEDAL: SingleMedal = '大块头';

/** 覆盖度 / 配窝的奖牌目标：双牌、满分为四组合，单牌为六种单奖牌。 */
export type TargetGrade = PetGrade | SingleMedal;

export function isSingleMedal(value: unknown): value is SingleMedal {
  return (SINGLE_MEDAL_ORDER as readonly unknown[]).includes(value);
}

export type TargetBody = '大块头' | '小不点';
export type TargetVoice = '婉转声' | '粗嗓门';

/** 每个档位对应的体型与声音方向（判定 / 目标编辑用）。 */
export const GRADE_BODY: Record<PetGrade, TargetBody> = {
  大婉: BIG_BODY,
  小婉: SMALL_BODY,
  大粗: BIG_BODY,
  小粗: SMALL_BODY,
};

export const GRADE_VOICE: Record<PetGrade, TargetVoice> = {
  大婉: '婉转声',
  小婉: '婉转声',
  大粗: '粗嗓门',
  小粗: '粗嗓门',
};

/** 档位在界面上的写法：满分双牌带「满分」前缀，其余直接用简名。 */
export function gradeLabel(grade: TargetGrade, mode: TargetMode): string {
  return mode === 'perfect' && !isSingleMedal(grade) ? `满分${grade}` : grade;
}

/** 母本分级：落在 4 档之一，或「其他」（不够档）。 */
export type MotherClass = PetGrade | '其他';

/** 等级高低（用于一条链里挑代表母本）。 */
const MOTHER_CLASS_RANK: Record<MotherClass, number> = {
  大婉: 0,
  小婉: 1,
  大粗: 2,
  小粗: 3,
  其他: 4,
};

/** 母本等级从高到低；用于在一堆母本里挑代表。 */
export const MOTHER_CLASS_ORDER: MotherClass[] = ['大婉', '小婉', '大粗', '小粗', '其他'];

/** 返回两者中更好的那一档（用于挑代表母本）。 */
export function betterMotherClass(
  a: MotherClass | null,
  b: MotherClass | null,
): MotherClass | null {
  if (a === null) return b;
  if (b === null) return a;
  return MOTHER_CLASS_RANK[a] <= MOTHER_CLASS_RANK[b] ? a : b;
}

/**
 * 档位判定，与性别无关。不够档返回 null。
 * - 满分双牌 / 双牌：声音阈值分别为 100 / 96，且必须同时有体型牌；
 * - 单牌：体型牌、声音牌任一即可。为了沿用下游四档覆盖/配窝结构，
 *   单牌也按已有方向归到四档之一：缺声音牌时用当前声音正负分婉/粗，
 *   缺体型牌时用身高百分位（缺省 50%）分大/小。
 */
export function classifyGrade(pet: OwnedPet, mode: TargetMode): PetGrade | null {
  const threshold = mode === 'perfect' ? PERFECT_DB : MEDAL_DB;
  const body = breedingBodyGradeOf(pet);
  const big = body === BIG_BODY;
  const small = body === SMALL_BODY;
  const sweet = (pet.voiceDb ?? 0) > 0;
  if (mode === 'single') {
    const hasVoice = Math.abs(pet.voiceDb ?? 0) >= MEDAL_DB;
    if (!big && !small && !hasVoice) return null;
    // 只有体型牌：声音按正负（不足牌也保留方向）区分婉 / 粗。
    if ((big || small) && !hasVoice) {
      return big ? (sweet ? '大婉' : '大粗') : sweet ? '小婉' : '小粗';
    }
    // 只有声音牌：身高中线以上算大，以下算小。
    if (!big && !small) {
      const size = pet.heightPercent ?? pet.weightPercent ?? 50;
      const large = size >= 50;
      return large ? (sweet ? '大婉' : '大粗') : sweet ? '小婉' : '小粗';
    }
  }
  // 双牌 / 满分双牌，以及单牌双牌都有：声音过阈值且体型已够档。
  if (Math.abs(pet.voiceDb ?? 0) < threshold) return null;
  if (!big && !small) return null;
  if (big) return sweet ? '大婉' : '大粗';
  return sweet ? '小婉' : '小粗';
}

export function classifyMother(pet: OwnedPet, mode: TargetMode): MotherClass | null {
  if (pet.gender !== '母') return null;
  return classifyGrade(pet, mode) ?? '其他';
}

// 固定标签全集：命中数为 0 时也保留在 tags 里
const FIXED_TAGS: Array<{ id: string; kind: TagKind; label: string }> = [
  { id: 'body:大块头', kind: 'body', label: '大块头' },
  { id: 'body:小不点', kind: 'body', label: '小不点' },
  { id: 'body:满体重', kind: 'body', label: '满体重' },
  { id: 'body:零体重', kind: 'body', label: '零体重' },
  // 身高到顶 / 到底单独两档（2026-10-29 用户要求）：奖牌按体重判，这两档按身高判
  { id: 'body:满身高', kind: 'body', label: '满身高' },
  { id: 'body:零身高', kind: 'body', label: '零身高' },
  { id: 'voice:婉转声', kind: 'voice', label: '婉转声' },
  // 满分按方向拆开（2026-10-04 用户拍板）：+100 婉转声满分 / -100 粗嗓门满分
  { id: 'voice:+100', kind: 'voice', label: '+100' },
  { id: 'voice:-100', kind: 'voice', label: '-100' },
  { id: 'voice:粗嗓门', kind: 'voice', label: '粗嗓门' },
  { id: 'gender:公', kind: 'gender', label: '公' },
  { id: 'gender:母', kind: 'gender', label: '母' },
  { id: 'shiny:炫彩', kind: 'shiny', label: '炫彩' },
  { id: 'shiny:异色', kind: 'shiny', label: '异色' },
  { id: 'shiny:异色炫彩', kind: 'shiny', label: '异色炫彩' },
];

const KIND_ORDER: Record<TagKind, number> = {
  account: 0,
  body: 1,
  voice: 2,
  gender: 3,
  shiny: 4,
  eggGroup: 5,
  nature: 6,
};

/**
 * 声音选项匹配（2026-10-05 修正，与抓包解析器 core.js 口径一致：
 * 婉转声 ≥96、粗嗓门 ≤-96，满分 ±100 单独一档）。
 * 各筛选器共用这一个函数，避免三处复制逻辑又改漏。
 */
export function matchesVoiceOption(voiceDb: number, option: string): boolean {
  switch (option) {
    case '+100':
      return voiceDb === 100;
    case '-100':
      return voiceDb === -100;
    case '婉转声':
      return voiceDb >= 96 && voiceDb <= 100;
    case '粗嗓门':
      return voiceDb <= -96;
    default:
      return false;
  }
}

/** 这只精灵命中哪些单奖牌（单牌模式可同时命中多张，比如大块头 + 婉转声）。 */
export function singleMedalsOfPet(pet: OwnedPet): SingleMedal[] {
  const body = breedingBodyGradeOf(pet);
  const medals: SingleMedal[] = [];
  if (body === '大块头' || body === '小不点') medals.push(body);
  for (const voice of ['婉转声', '+100', '粗嗓门', '-100'] as const) {
    if (matchesVoiceOption(pet.voiceDb ?? 0, voice)) medals.push(voice);
  }
  return medals;
}

export function matchesSingleMedal(pet: OwnedPet, medal: SingleMedal): boolean {
  if (medal === '大块头' || medal === '小不点') return breedingBodyGradeOf(pet) === medal;
  return matchesVoiceOption(pet.voiceDb ?? 0, medal);
}

/**
 * 目标奖牌匹配的统一入口：
 * - 双牌 / 满分双牌：仍按四组合的 `classifyGrade` 判定，行为不变；
 * - 单牌：直接看是否拥有指定单奖牌（大块头 / 小不点 / 婉转声 / +100 / 粗嗓门 / -100）。
 */
export function matchesTargetGrade(
  pet: OwnedPet,
  grade: TargetGrade,
  mode: TargetMode,
): boolean {
  if (isSingleMedal(grade)) return matchesSingleMedal(pet, grade);
  return classifyGrade(pet, mode) === grade;
}

export type TargetMedalCounts = Record<PetGrade | SingleMedal, number>;

/**
 * 当前目标档位下，每张奖牌命中的真实精灵数量。
 * 单牌模式一只精灵可同时命中多张奖牌（如大块头 + 婉转声），各奖牌分别计数；
 * 双牌 / 满分双牌按 classifyGrade 的四组合方向计数。
 */
export function countTargetMedals(
  pets: readonly OwnedPet[],
  mode: TargetMode,
  gender?: '公' | '母',
): TargetMedalCounts {
  const counts: TargetMedalCounts = {
    大块头: 0,
    小不点: 0,
    婉转声: 0,
    '+100': 0,
    粗嗓门: 0,
    '-100': 0,
    大婉: 0,
    大粗: 0,
    小婉: 0,
    小粗: 0,
  };
  for (const pet of pets) {
    if (gender && pet.gender !== gender) continue;
    if (mode === 'single') {
      for (const medal of singleMedalsOfPet(pet)) counts[medal] += 1;
      continue;
    }
    const grade = classifyGrade(pet, mode);
    if (grade) counts[grade] += 1;
  }
  return counts;
}

/** 组合目标对应的体型方向；单牌目标没有组合方向时返回 null。 */
export function targetBodyOfGrade(grade: TargetGrade): TargetBody | null {
  if (grade === '大块头' || grade === '小不点') return grade;
  if (isSingleMedal(grade)) return null;
  return GRADE_BODY[grade];
}

/** 组合目标对应的声音方向；单牌目标原样返回声音单牌，否则 null。 */
export function targetVoiceOfGrade(grade: TargetGrade): string | null {
  if (grade === '婉转声' || grade === '+100' || grade === '粗嗓门' || grade === '-100') {
    return grade;
  }
  if (isSingleMedal(grade)) return null;
  return GRADE_VOICE[grade];
}

export function buildTagIndex(
  owned: OwnedPet[],
  speciesByGameId: Map<number, SpeciesEntry>,
  eggGroupNames: Record<number, string>,
): BuildResult {
  const index: Record<string, number[]> = {};
  const tagMeta = new Map<string, PetTag>();

  for (const fixed of FIXED_TAGS) {
    index[fixed.id] = [];
    tagMeta.set(fixed.id, { id: fixed.id, kind: fixed.kind, label: fixed.label });
  }

  const addTag = (id: string, kind: TagKind, label: string, petIndex: number) => {
    if (!index[id]) index[id] = [];
    index[id].push(petIndex);
    if (!tagMeta.has(id)) tagMeta.set(id, { id, kind, label });
  };

  owned.forEach((pet, i) => {
    addTag(`account:${pet.account}`, 'account', pet.account, i);

    if (pet.medalBody === '大块头') addTag('body:大块头', 'body', '大块头', i);
    else if (pet.medalBody === '小不点') addTag('body:小不点', 'body', '小不点', i);
    if (
      (pet.medalBody === '大块头' && (pet.weightPercent ?? -Infinity) >= 100) ||
      (pet.medalBody === '小不点' && (pet.weightPercent ?? Infinity) <= 0)
    ) {
      addTag(
        pet.medalBody === '大块头' ? 'body:满体重' : 'body:零体重',
        'body',
        pet.medalBody === '大块头' ? '满体重' : '零体重',
        i,
      );
    }

    // 身高正好到顶 / 到底（与合格口径同一个判定，100% / 0% 才算）
    const heightExtreme = heightBodyOf(pet.heightPercent);
    if (heightExtreme === BIG_BODY) addTag('body:满身高', 'body', '满身高', i);
    else if (heightExtreme === SMALL_BODY) addTag('body:零身高', 'body', '零身高', i);

    if (pet.voiceDb != null && matchesVoiceOption(pet.voiceDb ?? 0, '婉转声')) {
      addTag('voice:婉转声', 'voice', '婉转声', i);
    }
    // 满分按方向拆开（2026-10-04 用户拍板）：+100 / -100；粗嗓门 = 负向低音（≤-96，2026-10-05 修正过宽）
    if (pet.voiceDb != null && matchesVoiceOption(pet.voiceDb ?? 0, '+100')) addTag('voice:+100', 'voice', '+100', i);
    if (pet.voiceDb != null && matchesVoiceOption(pet.voiceDb ?? 0, '-100')) addTag('voice:-100', 'voice', '-100', i);
    if (pet.voiceDb != null && matchesVoiceOption(pet.voiceDb ?? 0, '粗嗓门')) addTag('voice:粗嗓门', 'voice', '粗嗓门', i);

    // 性别「未知」不再生成标签（2026-10-04 用户拍板去掉）
    if (pet.gender !== '未知') addTag(`gender:${pet.gender}`, 'gender', pet.gender, i);

    // 稀有度（2026-10-05 增加炫彩，用户拍板直接从导入内容读 isColorful）：
    // 异色 + 炫彩 → 卡片上只显示「异色炫彩」一个标签，不再同时显示两个；
    // 但**筛选**要按包含关系算（2026-11-22 用户口径）：异色炫彩既算炫彩也算异色，
    // 单独筛「炫彩」或「异色」时不能把它排除在外。
    // 2026-12-26 用户口径：地区异色 / 其他样子不算异色，只有真异色才进异色标签。
    const trueShiny = isTrueShinyPet(pet, speciesByGameId);
    const shinyKind = trueShiny && pet.isColorful ? '异色炫彩' : pet.isColorful ? '炫彩' : trueShiny ? '异色' : null;
    if (shinyKind) {
      addTag(`shiny:${shinyKind}`, 'shiny', shinyKind, i);
      if (shinyKind === '异色炫彩') {
        addTag('shiny:炫彩', 'shiny', '炫彩', i);
        addTag('shiny:异色', 'shiny', '异色', i);
      }
    }

    const species = speciesByGameId.get(pet.gameId);
    if (species) {
      for (const group of species.eggGroups) {
        if (isBreedableGroup(group)) {
          addTag(`eggGroup:${group}`, 'eggGroup', eggGroupNames[group] ?? `蛋组${group}`, i);
        }
      }
    }

    addTag(`nature:${pet.nature}`, 'nature', pet.nature, i);
  });

  const tags = [...tagMeta.values()].sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id.localeCompare(b.id),
  );
  const tagCounts: Record<string, number> = {};
  for (const tag of tags) tagCounts[tag.id] = (index[tag.id] ?? []).length;

  return { tags, tagCounts, index };
}

const kindOfTag = (tagId: string): string => tagId.split(':')[0];

function unionOf(index: BuildResult['index'], tagIds: string[]): Set<number> {
  const union = new Set<number>();
  for (const id of tagIds) for (const i of index[id] ?? []) union.add(i);
  return union;
}

function groupSelectedByKind(selectedTagIds: string[]): Map<string, string[]> {
  const byKind = new Map<string, string[]>();
  for (const id of selectedTagIds) {
    const kind = kindOfTag(id);
    const list = byKind.get(kind) ?? [];
    list.push(id);
    byKind.set(kind, list);
  }
  return byKind;
}

/**
 * 叠加筛选：**同一个类别的多个标签取并集**（例如同时选四个账号＝看这四个账号的合集），
 * 不同类别之间取交集（例如「大块头 + 满分 + 公」= 三个条件都满足）。
 * 未选任何标签时返回空数组。
 */
export function filterByTags(index: BuildResult['index'], selectedTagIds: string[]): number[] {
  if (selectedTagIds.length === 0) return [];
  const kindUnions = [...groupSelectedByKind(selectedTagIds).values()].map((ids) => unionOf(index, ids));
  const [first, ...rest] = kindUnions;
  return [...first].filter((i) => rest.every((set) => set.has(i))).sort((a, b) => a - b);
}

/**
 * 分面计数（动态标签数量）：某个标签的计数 = 在"其他类别已选条件"下命中该标签的精灵数。
 * 同类已选**不计入**，这样在同一类里切换或多选时仍能看到各选项的数量。
 * 计数为 0 的标签由界面置灰。
 */
export function computeFacetCounts(
  index: BuildResult['index'],
  selectedTagIds: string[],
  withinIndices?: readonly number[],
  intersectingKind?: string,
): Record<string, number> {
  const byKind = groupSelectedByKind(selectedTagIds);
  const baseCache = new Map<string, Set<number> | null>();

  const baseFor = (excludeKind: string): Set<number> | null => {
    if (baseCache.has(excludeKind)) return baseCache.get(excludeKind) ?? null;
    let base: Set<number> | null = withinIndices === undefined ? null : new Set(withinIndices);
    for (const [kind, ids] of byKind) {
      if (kind === excludeKind) continue;
      const matches = kind === intersectingKind
        ? ids.map((id) => new Set(index[id] ?? []))
        : [unionOf(index, ids)];
      for (const match of matches) {
        base = base === null ? match : new Set<number>([...base].filter((index) => match.has(index)));
      }
    }
    baseCache.set(excludeKind, base);
    return base;
  };

  const counts: Record<string, number> = {};
  for (const tagId of Object.keys(index)) {
    const base = baseFor(kindOfTag(tagId));
    const list = index[tagId] ?? [];
    counts[tagId] = base === null ? list.length : list.filter((i) => base.has(i)).length;
  }
  return counts;
}

/**
 * 一只精灵/一条链所属的进化链键（与 `buildChainSearchIndex` 的键同一口径）：
 * 有 evolutionId 用它，否则退回物种 key，再退回 gameId（图鉴未收录的精灵）。
 */
export const chainKeyOf = (entry: SpeciesEntry | undefined, gameId: number): string =>
  entry?.evolutionId ?? entry?.key ?? String(gameId);

/**
 * 进化链搜索索引（2026-10-05 用户拍板）：链 → 该链**全部成员**的可搜索文本
 * （每个成员的官方显示名 + 物种名 + 官方名 + 形态 + 图鉴号，小写空格连接）。
 *
 * 为什么要有它：有些精灵进化后名称变化很大（火花 → 焰火 → 火神），
 * 按当前视角里的那一个名字搜不到同链的其它形态。搜链上任一成员名/图鉴号，
 * 都应命中整条链上的精灵。同 eggGameId 的分支形态（加油海葵 / 加油蟹等）
 * 也合并成同一搜索家族。三个页面的搜索（全部 / 种公 / 母本）共用这一份索引。
 */
export function buildChainSearchIndex(catalogSpecies: SpeciesEntry[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const family of groupSpeciesFamilies(catalogSpecies)) {
    const tokens = new Set<string>();
    for (const entry of family) {
      tokens.add(speciesDisplayName(entry, entry.name));
      if (entry.name) tokens.add(entry.name);
      if (entry.officialName) tokens.add(entry.officialName);
      if (entry.form) tokens.add(entry.form);
      if (entry.number) tokens.add(entry.number);
    }
    const text = [...tokens].join(' ').toLowerCase();
    for (const entry of family) {
      index.set(chainKeyOf(entry, entry.gameId), text);
    }
  }
  return index;
}

/**
 * **蛋搜索索引**（2026-10-05）：`egg:<蛋物种 gameId>` → 归属这颗蛋的**全部形态名 + 图鉴号**，
 * 供母本清单的搜索用（搜「火神」能命中「火花」那颗蛋，因为它也归这颗蛋）。
 * 与 `buildChainSearchIndex` 的区别：那个按进化形态链（搜火神命中火花），
 * 这个按蛋（把古卷执政官/海盔虫_磨损等分支形态也算进同一颗蛋）。
 */
export function buildEggSearchIndex(catalogSpecies: SpeciesEntry[]): Map<string, string> {
  const byEgg = new Map<string, Set<string>>();
  for (const entry of catalogSpecies) {
    if (entry.eggGameId == null) continue;
    const key = `egg:${entry.eggGameId}`;
    const set = byEgg.get(key) ?? new Set<string>();
    set.add(speciesDisplayName(entry, entry.name));
    if (entry.name) set.add(entry.name);
    if (entry.number) set.add(entry.number);
    byEgg.set(key, set);
  }
  return new Map(
    [...byEgg.entries()].map(([key, set]) => [key, [...set].join(' ').toLowerCase()]),
  );
}

export interface MotherGroup {
  /**
   * 分组键：`egg:<蛋物种 gameId>`。
   * 母本清单的单位是**一颗蛋**（不是一个进化形态）——「能孵蛋获得」与「有以它命名的蛋」
   * 是两回事：火神没有自己的蛋，但孵火花的蛋再进化就能得到它，所以归到火花那颗蛋上。
   */
  chainKey: string;
  /** 蛋物种的 gameId（`chainKey` 去掉 `egg:` 前缀）：用来查这条血脉的推荐性格 */
  eggGameId: number;
  /**
   * 该异色形态链的代表物种 gameId（展示头像 / 形态名用）。
   * 普通母本按蛋分组时与 eggGameId 相同；异色多形态（如加油蟹单只海葵 3743、
   * 两只海葵 3660）需要按具体形态画头像，不能都画成蛋基物种加油海葵。
   */
  formGameId?: number;
  collected: boolean;
  /** 该蛋是否有满分档位母本（4 档之一）—— 只有这种母本才配得上满分种公 */
  quality: boolean;
  /** 该蛋最好的一只母本的等级；没有母本时为 null */
  motherClass: MotherClass | null;
  /** 蛋物种的显示名（蛋名去掉「的蛋」，如「火花」「雪绒鸟_春天的样子」） */
  formLabel: string;
  /** 图鉴号，未收集清单里用它定位图鉴 */
  number: string;
  /** 该蛋物种的可孵蛋组（未收集清单要按它分批去抓，所以必须带出来） */
  eggGroups: number[];
  /** 归属这颗蛋的、已拥有的精灵下标（含没进化的其它形态，如持有火神也算火花的母本） */
  memberIndexes: number[];
}

/** 是否落在 4 档里（「其他」不算）。 */
export function isPetGrade(value: MotherClass | null): value is PetGrade {
  return value !== null && value !== '其他';
}

/**
 * 「计划收集」里**已达成**的蛋：用户挑了它，而且这个蛋已有合格母本（当前模式口径）。
 * 达成状态实时算，不额外存——导入新数据后自动反映。
 */
export function plannedAchievements(groups: MotherGroup[], plan: readonly string[]): MotherGroup[] {
  const planned = new Set(plan);
  return groups.filter((group) => planned.has(group.chainKey) && group.quality);
}

const eggKeyOf = (eggGameId: number): string => `egg:${eggGameId}`;

/**
 * 按**蛋**分组母本（2026-10-05 用户拍板：分组单位从「进化链」改成「蛋」）。
 *
 * 一颗蛋 = 一个收集目标（蛋名 = `{物种名}的蛋`）；归属它的精灵包括所有「孵这颗蛋再进化
 * 能得到的形态」（火神/焰火 → 火花；古卷执政官/古卷匣魔像 → 书魔虫；海盔虫_磨损的样子
 * → 海盔虫_本来的样子），由图鉴烘焙的 `SpeciesEntry.eggGameId` 决定。
 * `eggGameId == null` 的精灵（首领形态等无蛋血脉）不参与母本清单。
 *
 * 传入 `catalogSpecies` 时以**图鉴里的蛋物种**为全集（完全没拥有的蛋也会出现在未收集里）；
 * 不传时退化为按「拥有的精灵」反推（仅供单元测试用）。
 * 排序：优质母本（大块头+满分）→ 有母本 → 未收集。
 */
export function groupMothersByEgg(
  owned: OwnedPet[],
  speciesByGameId: Map<number, SpeciesEntry>,
  catalogSpecies: SpeciesEntry[] = [],
  mode: TargetMode,
): MotherGroup[] {
  const groups = new Map<
    string,
    {
      eggGameId: number;
      species?: SpeciesEntry;
      memberIndexes: number[];
      hasMother: boolean;
      bestClass: MotherClass | null;
    }
  >();

  const ensure = (eggGameId: number, species?: SpeciesEntry) => {
    const key = eggKeyOf(eggGameId);
    let group = groups.get(key);
    if (!group) {
      group = { eggGameId, species, memberIndexes: [], hasMother: false, bestClass: null };
      groups.set(key, group);
    } else if (species && !group.species) {
      group.species = species;
    }
    return group;
  };

  const restrictToCatalog = catalogSpecies.length > 0;
  if (restrictToCatalog) {
    for (const entry of catalogSpecies) {
      // 只以「蛋物种」本身为全集（一个蛋物种一行）；归属它的其它形态靠成员下标带出来
      if (entry.eggGameId == null || entry.eggGameId !== entry.gameId) continue;
      ensure(entry.eggGameId, entry);
    }
  }

  owned.forEach((pet, index) => {
    const species = speciesByGameId.get(pet.gameId);
    const eggGameId = species?.eggGameId;
    if (eggGameId == null) return; // 无蛋血脉（首领形态等）不进母本清单
    if (restrictToCatalog && !groups.has(eggKeyOf(eggGameId))) return; // 图鉴未收录的精灵不参与
    const group = ensure(eggGameId, speciesByGameId.get(eggGameId) ?? species);
    group.memberIndexes.push(index);
    const motherClass = classifyMother(pet, mode);
    if (motherClass !== null) {
      group.hasMother = true;
      if (group.bestClass === null || MOTHER_CLASS_RANK[motherClass] < MOTHER_CLASS_RANK[group.bestClass]) {
        group.bestClass = motherClass;
      }
    }
  });

  const result: MotherGroup[] = [...groups.entries()].map(([chainKey, group]) => ({
    chainKey,
    eggGameId: group.eggGameId,
    collected: group.hasMother,
    quality: isPetGrade(group.bestClass),
    motherClass: group.bestClass,
    formLabel: speciesDisplayName(group.species, ''),
    number: group.species?.number ?? '',
    eggGroups: (group.species?.eggGroups ?? [])
      .filter(isBreedableGroup)
      .sort((a, b) => a - b),
    memberIndexes: group.memberIndexes,
  }));

  const rankOf = (group: MotherGroup): number =>
    group.motherClass === null ? 99 : MOTHER_CLASS_RANK[group.motherClass];
  result.sort((a, b) => rankOf(a) - rankOf(b));
  return result;
}
