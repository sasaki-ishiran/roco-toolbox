import type { OwnedPet, SpeciesEntry } from './types';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import { groupSpeciesFamilies } from './speciesFamily';

// Exclude unrelated raw fields and inventory metadata from the hot grading path.
// `voiceDb` is `number | null` in TS fixtures; Rust `OwnedPet.voice_db` is `f64`,
// so normalize null to 0 (the same fallback used by the former TS logic).
const gradeInput = ({ gender, voiceDb, medalBody, heightPercent, weightPercent }: OwnedPet) =>
  ({ gender, voiceDb: voiceDb ?? 0, medalBody, heightPercent, weightPercent });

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
  const result = invokeOrThrow('matchesHeightRange', [heightPercent, range]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('matchesHeightRange', 'invalid-result');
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
  const result = invokeOrThrow('heightMetersOf', [size, percent]);
  if (result === null || typeof result === 'number') return result;
  throw new RocoBridgeError('heightMetersOf', 'invalid-result');
}

/** 百分位 → 真实体重（公斤）；缺图鉴区间或百分位时返回 null。 */
export function weightKgOf(
  size: { small: number; big: number } | null | undefined,
  percent: number | null | undefined,
): number | null {
  const result = invokeOrThrow('weightKgOf', [size, percent]);
  if (result === null || typeof result === 'number') return result;
  throw new RocoBridgeError('weightKgOf', 'invalid-result');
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
  const result = invokeOrThrow('isSingleMedal', [typeof value === 'string' ? value : null]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isSingleMedal', 'invalid-result');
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
  const result = invokeOrThrow('gradeLabel', [grade, mode]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('gradeLabel', 'invalid-result');
}

/** 母本分级：落在 4 档之一，或「其他」（不够档）。 */
export type MotherClass = PetGrade | '其他';

/** 母本等级从高到低；用于在一堆母本里挑代表。 */
export const MOTHER_CLASS_ORDER: MotherClass[] = ['大婉', '小婉', '大粗', '小粗', '其他'];

/** 返回两者中更好的那一档（用于挑代表母本）。 */
export function betterMotherClass(
  a: MotherClass | null,
  b: MotherClass | null,
): MotherClass | null {
  const result = invokeOrThrow('betterMotherClass', [a, b]);
  if (result === null || typeof result === 'string') return result as MotherClass | null;
  throw new RocoBridgeError('betterMotherClass', 'invalid-result');
}

/**
 * 档位判定，与性别无关。不够档返回 null。
 * - 满分双牌 / 双牌：声音阈值分别为 100 / 96，且必须同时有体型牌；
 * - 单牌：体型牌、声音牌任一即可。为了沿用下游四档覆盖/配窝结构，
 *   单牌也按已有方向归到四档之一：缺声音牌时用当前声音正负分婉/粗，
 *   缺体型牌时用身高百分位（缺省 50%）分大/小。
 */
export function classifyGrade(pet: OwnedPet, mode: TargetMode): PetGrade | null {
  const result = invokeOrThrow('classifyGrade', [gradeInput(pet), mode]);
  if (result === null || typeof result === 'string') return result as PetGrade | null;
  throw new RocoBridgeError('classifyGrade', 'invalid-result');
}

export function classifyMother(pet: OwnedPet, mode: TargetMode): MotherClass | null {
  const result = invokeOrThrow('classifyMother', [gradeInput(pet), mode]);
  if (result === null || typeof result === 'string') return result as MotherClass | null;
  throw new RocoBridgeError('classifyMother', 'invalid-result');
}

const KIND_ORDER: Record<TagKind, number> = {
  account: 0,
  body: 1,
  voice: 2,
  gender: 3,
  shiny: 4,
  eggGroup: 5,
  nature: 6,
};

const TAG_KINDS = new Set<string>(Object.keys(KIND_ORDER));
const speciesMapInput = (speciesByGameId: ReadonlyMap<number, SpeciesEntry>): Record<string, SpeciesEntry> =>
  Object.fromEntries(speciesByGameId);

/** 把 Rust 返回的 JSON pairs 数组或普通对象还原为标签索引的数值 Record。 */
function recordFromRust(raw: unknown, mode: 'list' | 'count'): Record<string, number[]> | Record<string, number> | null {
  if (!raw || typeof raw !== 'object') return null;
  const entries: [string, unknown][] = Array.isArray(raw)
    ? raw.map((pair) => {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') return null;
        return [pair[0], pair[1]] as [string, unknown];
      }).filter((pair): pair is [string, unknown] => pair !== null)
    : Object.entries(raw as Record<string, unknown>);
  if (Array.isArray(raw) && entries.length !== raw.length) return null;
  const out: Record<string, number[]> | Record<string, number> = {};
  for (const [key, value] of entries) {
    if (mode === 'list') {
      if (!Array.isArray(value) || value.some((n) => typeof n !== 'number' || !Number.isInteger(n))) return null;
      (out as Record<string, number[]>)[key] = value as number[];
    } else {
      if (typeof value !== 'number' || !Number.isInteger(value)) return null;
      (out as Record<string, number>)[key] = value;
    }
  }
  return out;
}

/** buildTagIndex 的 tags 需按 TS 的 KIND_ORDER + localeCompare 重排，保证 UI 顺序一致。 */
function tagIndexFromRust(raw: unknown): BuildResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (!Array.isArray(value.tags)) return null;
  const tags: PetTag[] = [];
  for (const item of value.tags) {
    if (!item || typeof item !== 'object') return null;
    const tag = item as Record<string, unknown>;
    if (
      typeof tag.id !== 'string' ||
      typeof tag.kind !== 'string' ||
      !TAG_KINDS.has(tag.kind) ||
      typeof tag.label !== 'string'
    ) return null;
    tags.push({ id: tag.id, kind: tag.kind as TagKind, label: tag.label });
  }
  const index = recordFromRust(value.index, 'list') as Record<string, number[]> | null;
  const tagCounts = recordFromRust(value.tagCounts, 'count') as Record<string, number> | null;
  if (!index || !tagCounts) return null;
  tags.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id.localeCompare(b.id));
  const orderedCounts: Record<string, number> = {};
  for (const tag of tags) orderedCounts[tag.id] = tagCounts[tag.id] ?? 0;
  for (const [key, count] of Object.entries(tagCounts)) if (!(key in orderedCounts)) orderedCounts[key] = count;
  return { tags, tagCounts: orderedCounts, index };
}

function searchIndexFromRust(raw: unknown): Map<string, string> | null {
  if (!Array.isArray(raw)) return null;
  const result = new Map<string, string>();
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') {
      return null;
    }
    result.set(pair[0], pair[1]);
  }
  return result;
}

/**
 * 声音选项匹配（2026-10-05 修正，与抓包解析器 core.js 口径一致：
 * 婉转声 ≥96、粗嗓门 ≤-96，满分 ±100 单独一档）。
 * 各筛选器共用这一个函数，避免三处复制逻辑又改漏。
 */
export function matchesVoiceOption(voiceDb: number, option: string): boolean {
  const result = invokeOrThrow('matchesVoiceOption', [voiceDb, option]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('matchesVoiceOption', 'invalid-result');
}

/** 这只精灵命中哪些单奖牌（单牌模式可同时命中多张，比如大块头 + 婉转声）。 */
export function singleMedalsOfPet(pet: OwnedPet): SingleMedal[] {
  const result = invokeOrThrow('singleMedalsOfPet', [gradeInput(pet)]);
  if (Array.isArray(result)) return result;
  throw new RocoBridgeError('singleMedalsOfPet', 'invalid-result');
}

export function matchesSingleMedal(pet: OwnedPet, medal: SingleMedal): boolean {
  const result = invokeOrThrow('matchesSingleMedal', [gradeInput(pet), medal]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('matchesSingleMedal', 'invalid-result');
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
  const result = invokeOrThrow('matchesTargetGrade', [gradeInput(pet), grade, mode]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('matchesTargetGrade', 'invalid-result');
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
  const result = invokeOrThrow('countTargetMedals', [pets.map(gradeInput), mode, gender]);
  if (result && typeof result === 'object' && '大婉' in result) return result as TargetMedalCounts;
  throw new RocoBridgeError('countTargetMedals', 'invalid-result');
}

/** 组合目标对应的体型方向；单牌目标没有组合方向时返回 null。 */
export function targetBodyOfGrade(grade: TargetGrade): TargetBody | null {
  const result = invokeOrThrow('targetBodyOfGrade', [grade]);
  if (result === null || typeof result === 'string') return result as TargetBody | null;
  throw new RocoBridgeError('targetBodyOfGrade', 'invalid-result');
}

/** 组合目标对应的声音方向；单牌目标原样返回声音单牌，否则 null。 */
export function targetVoiceOfGrade(grade: TargetGrade): string | null {
  const result = invokeOrThrow('targetVoiceOfGrade', [grade]);
  if (result === null || typeof result === 'string') return result;
  throw new RocoBridgeError('targetVoiceOfGrade', 'invalid-result');
}

export function buildTagIndex(
  owned: OwnedPet[],
  speciesByGameId: Map<number, SpeciesEntry>,
  eggGroupNames: Record<number, string>,
): BuildResult {
  const result = tagIndexFromRust(invokeOrThrow('buildTagIndex', [
    owned.map((pet) => ({ ...pet, voiceDb: pet.voiceDb ?? 0 })),
    speciesMapInput(speciesByGameId),
    eggGroupNames,
  ]));
  if (result) return result;
  throw new RocoBridgeError('buildTagIndex', 'invalid-result');
}

/**
 * 叠加筛选：**同一个类别的多个标签取并集**（例如同时选四个账号＝看这四个账号的合集），
 * 不同类别之间取交集（例如「大块头 + 满分 + 公」= 三个条件都满足）。
 * 未选任何标签时返回空数组。
 */
export function filterByTags(index: BuildResult['index'], selectedTagIds: string[]): number[] {
  const raw = invokeOrThrow('filterByTags', [index, selectedTagIds]);
  if (Array.isArray(raw) && raw.every((n) => typeof n === 'number' && Number.isInteger(n))) {
    return raw as number[];
  }
  throw new RocoBridgeError('filterByTags', 'invalid-result');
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
  const raw = invokeOrThrow('computeFacetCounts', [
    index,
    selectedTagIds,
    withinIndices ?? null,
    intersectingKind ?? null,
  ]);
  const counts = recordFromRust(raw, 'count');
  if (counts) return counts as Record<string, number>;
  throw new RocoBridgeError('computeFacetCounts', 'invalid-result');
}

/**
 * 一只精灵/一条链所属的进化链键（与 `buildChainSearchIndex` 的键同一口径）：
 * 有 evolutionId 用它，否则退回物种 key，再退回 gameId（图鉴未收录的精灵）。
 */
export const chainKeyOf = (entry: SpeciesEntry | undefined, gameId: number): string => {
  const result = invokeOrThrow('chainKeyOf', [
    entry && { key: entry.key ?? String(gameId), evolutionId: entry.evolutionId }, gameId,
  ]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('chainKeyOf', 'invalid-result');
};

/**
 * 进化链搜索索引（2026-10-05 用户拍板）：链 → 该链**全部成员**的可搜索文本
 * （每个成员的官方显示名 + 物种名 + 图鉴号，小写空格连接）。
 *
 * 为什么要有它：有些精灵进化后名称变化很大（火花 → 焰火 → 火神），
 * 按当前视角里的那一个名字搜不到同链的其它形态。搜链上任一成员名/图鉴号，
 * 都应命中整条链上的精灵。三个页面的搜索（全部 / 种公 / 母本）共用这一份索引。
 */
export function buildChainSearchIndex(catalogSpecies: SpeciesEntry[]): Map<string, string> {
  const result = searchIndexFromRust(invokeOrThrow('buildChainSearchIndex', [catalogSpecies]));
  if (!result) throw new RocoBridgeError('buildChainSearchIndex', 'invalid-result');
  // Rust 内核按 evolutionId 分组，已产出每个链成员的显示名（含 officialName/form）、
  // 物种名与图鉴号。2026-12-28 test 增量：同 eggGameId 的分支形态可能带不同
  // evolutionId，这里只把同一家族内**不同链键**的 Rust 结果合并，不额外合成字段 token，
  // 以保证未跨链时与 Rust 返回值严格一致。
  if (result.size === 0) return result;
  for (const family of groupSpeciesFamilies(catalogSpecies)) {
    const keys = [...new Set(family.map(entry => chainKeyOf(entry, entry.gameId)))].filter(key => result.has(key));
    if (keys.length <= 1) continue;
    const tokens = new Set<string>();
    for (const key of keys) {
      for (const token of (result.get(key) ?? '').split(' ')) if (token) tokens.add(token);
    }
    const text = [...tokens].join(' ');
    for (const key of keys) result.set(key, text);
  }
  return result;
}

/**
 * **蛋搜索索引**（2026-10-05）：`egg:<蛋物种 gameId>` → 归属这颗蛋的**全部形态名 + 图鉴号**，
 * 供母本清单的搜索用（搜「火神」能命中「火花」那颗蛋，因为它也归这颗蛋）。
 * 与 `buildChainSearchIndex` 的区别：那个按进化形态链（搜火神命中火花），
 * 这个按蛋（把古卷执政官/海盔虫_磨损等分支形态也算进同一颗蛋）。
 */
export function buildEggSearchIndex(catalogSpecies: SpeciesEntry[]): Map<string, string> {
  const result = searchIndexFromRust(invokeOrThrow('buildEggSearchIndex', [catalogSpecies]));
  if (result) return result;
  throw new RocoBridgeError('buildEggSearchIndex', 'invalid-result');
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
  const result = invokeOrThrow('isPetGrade', [value]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isPetGrade', 'invalid-result');
}

/**
 * 「计划收集」里**已达成**的蛋：用户挑了它，而且这个蛋已有合格母本（当前模式口径）。
 * 达成状态实时算，不额外存——导入新数据后自动反映。
 */
export function plannedAchievements(groups: MotherGroup[], plan: readonly string[]): MotherGroup[] {
  const indices = invokeOrThrow('plannedAchievements', [groups.map(g => [g.chainKey, g.quality]), plan]);
  if (Array.isArray(indices)) return indices.map(i => groups[i]);
  throw new RocoBridgeError('plannedAchievements', 'invalid-result');
}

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
  const rows = invokeOrThrow('groupMothersByEgg', [
    owned.map(pet => ({ ...gradeInput(pet), gameId: pet.gameId })),
    speciesMapInput(speciesByGameId), catalogSpecies, mode,
  ]);
  if (Array.isArray(rows)) return rows;
  throw new RocoBridgeError('groupMothersByEgg', 'invalid-result');
}
