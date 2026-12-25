import petsRaw from '../../data/pets.json';
import { allNatureNames, eggGroupNames, species } from '../data/catalog';
import type { OwnedPet, SpeciesEntry } from './types';

/** 图鉴条目里的六维（与 species.stats 同键）。 */
export interface PokedexStats {
  hp: number;
  atk: number;
  def: number;
  spa: number;
  spd: number;
  spe: number;
}

/** 蛋重区间（克）：小不点蛋 ≤ miniMax，大块头蛋 ≥ hugeMin。 */
export interface PokedexEggSize {
  min: number;
  miniMax: number;
  hugeMin: number;
  max: number;
}

/** 成体体重的大小体型边界（kg）。 */
export interface PokedexBodySize {
  small: number;
  big: number;
}

/** 成体身高区间（米）。 */
export interface PokedexHeightSize {
  min: number;
  max: number;
}

/** 性别比例原始值（10 分制，如 5:5），展示前用 formatGenderRatio 换算百分比。 */
export interface PokedexGenderRatio {
  male: number;
  female: number;
}

export interface PokedexFruit {
  name: string;
  description: string;
  sources: string[];
}

export interface PokedexEgg {
  name: string;
  description: string;
  sources: string[];
  /** 活动蛋固定出的性格（数据有才给出）。 */
  fixedNature?: string;
}

export interface PokedexActivity {
  name: string;
  window: string;
  note: string;
}

export interface PokedexEcology {
  activities: PokedexActivity[];
  eggs: PokedexEgg[];
  fruits: PokedexFruit[];
}

export interface PokedexImage {
  head: string;
  illustration: string;
  egg: string;
  fruits: string[];
}

/** 图鉴形态条目：species（结构化数值/推荐性格）+ pets.json（简介/生态/图片）合并后的只读视图。 */
export interface PokedexEntry {
  key: string;
  gameId: number;
  name: string;
  officialName: string;
  /** 没形态的物种为空字符串（与 pets.json 对齐）。 */
  form: string;
  number: string;
  stage: number | null;
  types: string[];
  eggGroups: number[];
  description: string;
  ecology: PokedexEcology;
  image: PokedexImage;
  hasShiny: boolean;
  className: string;
  release: { date: string; version: string } | null;
  genderRatio: PokedexGenderRatio | null;
  eggSize: PokedexEggSize | null;
  bodySize: PokedexBodySize | null;
  heightSize: PokedexHeightSize | null;
  /** 原始展示文本（如 `0.53~0.75M` / `3.62~4.6KG`），数据只给文本时兜底。 */
  heightText: string;
  weightText: string;
  stats: PokedexStats | null;
  recommendedNatures: string[];
  eggRecommendedNatures: string[];
}

export type PokedexOwnedFilter = 'all' | 'owned' | 'unowned';

/** 图鉴筛选条件；多个条件之间是 AND。 */
export interface PokedexFilters {
  query: string;
  type: string | null;
  eggGroup: number | null;
  owned: PokedexOwnedFilter;
  stage: number | null;
  /** 命中 recommendedNatures 或 eggRecommendedNatures 任一即算命中。 */
  nature: string | null;
}

export const DEFAULT_POKEDEX_FILTERS: PokedexFilters = {
  query: '',
  type: null,
  eggGroup: null,
  owned: 'all',
  stage: null,
  nature: null,
};

export const POKEDEX_ATTRIBUTION = {
  sourceName: '洛克王国：世界 Wiki',
  sourceUrl: 'https://wiki.biligame.com/nrc/',
  license: 'CC BY-SA 4.0',
} as const;

export const POKEDEX_STAT_LABELS: ReadonlyArray<{ key: keyof PokedexStats; label: string }> = [
  { key: 'hp', label: '生命' },
  { key: 'atk', label: '物攻' },
  { key: 'def', label: '物防' },
  { key: 'spa', label: '魔攻' },
  { key: 'spd', label: '魔防' },
  { key: 'spe', label: '速度' },
];

type RawRecord = Record<string, unknown>;

function isRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): RawRecord {
  return isRecord(value) ? value : {};
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function asNumberArray(value: unknown): number[] {
  return Array.isArray(value)
    ? value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item))
    : [];
}

function normalizeStats(value: unknown): PokedexStats | null {
  if (!isRecord(value)) return null;
  const stats = {
    hp: asFiniteNumber(value.hp),
    atk: asFiniteNumber(value.atk),
    def: asFiniteNumber(value.def),
    spa: asFiniteNumber(value.spa),
    spd: asFiniteNumber(value.spd),
    spe: asFiniteNumber(value.spe),
  };
  if (Object.values(stats).some((item) => item === null)) return null;
  return stats as PokedexStats;
}

function normalizeEggSize(value: unknown, snakeCase: boolean): PokedexEggSize | null {
  if (!isRecord(value)) return null;
  const miniMax = asFiniteNumber(snakeCase ? value.mini_max : value.miniMax);
  const hugeMin = asFiniteNumber(snakeCase ? value.huge_min : value.hugeMin);
  const min = asFiniteNumber(value.min);
  const max = asFiniteNumber(value.max);
  if (min === null || max === null || miniMax === null || hugeMin === null) return null;
  return { min, miniMax, hugeMin, max };
}

function normalizeBodySize(value: unknown): PokedexBodySize | null {
  if (!isRecord(value)) return null;
  const small = asFiniteNumber(value.small);
  const big = asFiniteNumber(value.big);
  if (small === null || big === null) return null;
  return { small, big };
}

function normalizeHeightSize(value: unknown): PokedexHeightSize | null {
  if (!isRecord(value)) return null;
  const min = asFiniteNumber(value.min);
  const max = asFiniteNumber(value.max);
  if (min === null || max === null) return null;
  return { min, max };
}

/** 从 `0.53~0.75M` 这类展示文本里解析身高区间；解析不了返回 null。 */
function parseHeightRange(text: string): PokedexHeightSize | null {
  const match = /([\d.]+)\s*[~〜-]\s*([\d.]+)/.exec(text);
  if (!match) return null;
  const min = Number(match[1]);
  const max = Number(match[2]);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return { min, max };
}

function normalizeGenderRatio(value: unknown): PokedexGenderRatio | null {
  if (!isRecord(value)) return null;
  const male = asFiniteNumber(value.male);
  const female = asFiniteNumber(value.female);
  if (male === null || female === null) return null;
  return { male, female };
}

function normalizeEcology(value: unknown): PokedexEcology {
  const ecology = asRecord(value);
  const activities = (Array.isArray(ecology.activities) ? ecology.activities : [])
    .map(asRecord)
    .map((item) => ({
      name: asString(item.name),
      window: asString(item.window),
      note: asString(item.note),
    }))
    .filter((item) => item.name.length > 0 || item.note.length > 0 || item.window.length > 0);
  const eggs = (Array.isArray(ecology.eggs) ? ecology.eggs : [])
    .map(asRecord)
    .map((item) => {
      const fixedNature = asString(item.fixed_nature);
      return {
        name: asString(item.name),
        description: asString(item.description),
        sources: asStringArray(item.sources),
        ...(fixedNature ? { fixedNature } : {}),
      };
    })
    .filter((item) => item.name.length > 0 || item.description.length > 0);
  const fruits = (Array.isArray(ecology.fruits) ? ecology.fruits : [])
    .map(asRecord)
    .map((item) => ({
      name: asString(item.name),
      description: asString(item.description),
      sources: asStringArray(item.sources),
    }))
    .filter((item) => item.name.length > 0 || item.description.length > 0);
  return { activities, eggs, fruits };
}

function normalizeImage(value: unknown): PokedexImage {
  const image = asRecord(value);
  return {
    head: asString(image.head),
    illustration: asString(image.illustration),
    egg: asString(image.egg),
    fruits: asStringArray(image.fruits),
  };
}

function normalizeRelease(value: unknown): { date: string; version: string } | null {
  if (!isRecord(value)) return null;
  const date = asString(value.date);
  const version = asString(value.version);
  if (!date && !version) return null;
  return { date, version };
}

function buildEntryFromSpecies(item: SpeciesEntry, rawValue: unknown): PokedexEntry {
  const raw = asRecord(rawValue);
  const rawEggSize = normalizeEggSize(raw.egg_size, true);
  const rawStats = normalizeStats(raw.stats);
  const heightText = asString(raw.height);
  return {
    key: item.key,
    gameId: item.gameId,
    name: asString(item.name) || asString(raw.name),
    officialName: asString(item.officialName),
    form: asString(item.form),
    number: asString(item.number) || asString(raw.number),
    stage: asFiniteNumber(item.stage),
    types: asStringArray(raw.types),
    eggGroups: item.eggGroups.length > 0 ? [...item.eggGroups] : asNumberArray(raw.egg_group),
    description: asString(raw.description),
    ecology: normalizeEcology(raw.ecology),
    image: normalizeImage(raw.image),
    hasShiny: raw.has_shiny === true,
    className: asString(raw.class),
    release: normalizeRelease(raw.release),
    genderRatio: normalizeGenderRatio(item.genderRatio ?? raw.gender_ratio),
    eggSize: normalizeEggSize(item.eggSize, false) ?? rawEggSize,
    bodySize: normalizeBodySize(item.bodySize),
    heightSize: normalizeHeightSize(item.heightSize) ?? parseHeightRange(heightText),
    heightText,
    weightText: asString(raw.weight),
    stats: normalizeStats(item.stats) ?? rawStats,
    recommendedNatures: asStringArray(item.recommendedNatures),
    eggRecommendedNatures: asStringArray(item.eggRecommendedNatures),
  };
}

function buildEntryFromRaw(raw: RawRecord): PokedexEntry {
  const heightText = asString(raw.height);
  return {
    key: asString(raw.key),
    gameId: asFiniteNumber(raw.game_id) ?? 0,
    name: asString(raw.name),
    officialName: '',
    form: asString(raw.form),
    number: asString(raw.number),
    stage: asFiniteNumber(raw.stage),
    types: asStringArray(raw.types),
    eggGroups: asNumberArray(raw.egg_group),
    description: asString(raw.description),
    ecology: normalizeEcology(raw.ecology),
    image: normalizeImage(raw.image),
    hasShiny: raw.has_shiny === true,
    className: asString(raw.class),
    release: normalizeRelease(raw.release),
    genderRatio: normalizeGenderRatio(raw.gender_ratio),
    eggSize: normalizeEggSize(raw.egg_size, true),
    bodySize: null,
    heightSize: parseHeightRange(heightText),
    heightText,
    weightText: asString(raw.weight),
    stats: normalizeStats(raw.stats),
    recommendedNatures: [],
    eggRecommendedNatures: [],
  };
}

function buildPokedexEntries(): PokedexEntry[] {
  const rawPets: unknown[] = Array.isArray(petsRaw.pets) ? (petsRaw.pets as unknown[]) : [];
  const rawByKey = new Map<string, RawRecord>();
  const rawByGameForm = new Map<string, RawRecord>();
  const rawRecords: RawRecord[] = [];
  for (const item of rawPets) {
    if (!isRecord(item)) continue;
    rawRecords.push(item);
    const key = asString(item.key);
    if (key) rawByKey.set(key, item);
    const gameId = asFiniteNumber(item.game_id);
    if (gameId !== null) rawByGameForm.set(`${gameId}|${asString(item.form)}`, item);
  }

  const speciesKeys = new Set(species.map((item) => item.key));
  const entries: PokedexEntry[] = species.map((item) => {
    const raw =
      rawByKey.get(item.key) ?? rawByGameForm.get(`${item.gameId}|${asString(item.form)}`) ?? null;
    return buildEntryFromSpecies(item, raw);
  });

  // 数据侧多出来的形态（species 未收录）也保留，避免静默丢条。
  for (const raw of rawRecords) {
    const key = asString(raw.key);
    if (key && speciesKeys.has(key)) continue;
    entries.push(buildEntryFromRaw(raw));
  }

  const numberValue = (entry: PokedexEntry): number => {
    const parsed = Number.parseInt(entry.number, 10);
    return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
  };
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const diff = numberValue(a.entry) - numberValue(b.entry);
      if (diff !== 0) return diff;
      if (a.entry.gameId !== b.entry.gameId) return a.entry.gameId - b.entry.gameId;
      return a.index - b.index;
    })
    .map(({ entry }) => entry);
}

/** 惰性模块级缓存：674 条合并结果只构建一次。 */
let cachedEntries: PokedexEntry[] | null = null;
export function getPokedexEntries(): PokedexEntry[] {
  if (cachedEntries === null) cachedEntries = buildPokedexEntries();
  return cachedEntries;
}

/** 674 个形态条目（按编号升序）。 */
export const POKEDEX_ENTRIES: PokedexEntry[] = getPokedexEntries();

/** 系别单选选项：去重并保持数据首次出现顺序。 */
export const POKEDEX_TYPES: string[] = [...new Set(POKEDEX_ENTRIES.flatMap((entry) => entry.types))];

/** 蛋组单选选项：只列出图鉴条目里实际出现过的蛋组，按 id 升序并带中文名。 */
export const POKEDEX_EGG_GROUPS: Array<{ id: number; name: string }> = [
  ...new Set(POKEDEX_ENTRIES.flatMap((entry) => entry.eggGroups)),
]
  .sort((a, b) => a - b)
  .map((id) => ({ id, name: eggGroupNames[id] ?? `蛋组${id}` }));

/** 阶数选项（1–4 阶），只列出现过的。 */
export const POKEDEX_STAGES: number[] = [
  ...new Set(
    POKEDEX_ENTRIES.map((entry) => entry.stage).filter(
      (stage): stage is number => stage !== null,
    ),
  ),
].sort((a, b) => a - b);

/** 性格选项：全部游戏性格，再补数据里出现但不在基础表里的（去重）。 */
export const POKEDEX_NATURES: string[] = (() => {
  const seen = new Set<string>();
  const result: string[] = [];
  const push = (name: string) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    result.push(name);
  };
  allNatureNames.forEach(push);
  for (const entry of POKEDEX_ENTRIES) {
    entry.recommendedNatures.forEach(push);
    entry.eggRecommendedNatures.forEach(push);
  }
  return result;
})();

/**
 * 性格过滤的口径：普通推荐性格与孵蛋推荐性格任一命中即算命中。
 * 返回是否命中，供列表筛选与测试共用。
 */
export function natureMatches(entry: PokedexEntry, nature: string): boolean {
  return entry.recommendedNatures.includes(nature) || entry.eggRecommendedNatures.includes(nature);
}

/**
 * 按拥有精灵统计每个图鉴条目的拥有数量（Map<entry.key, count>）。
 * 匹配规则：`pet.gameId === entry.gameId` 且（`pet.form` 为空 或 等于 `entry.form`）。
 * 传入的 `owned` 应是已按账号筛选后的列表；同一条目多只（含跨账号）累计。
 */
export function ownedCountsByEntry(
  entries: readonly PokedexEntry[],
  owned: readonly OwnedPet[],
): Map<string, number> {
  const counts = new Map<string, number>();
  if (owned.length === 0 || entries.length === 0) return counts;
  const entriesByGameId = new Map<number, PokedexEntry[]>();
  for (const entry of entries) {
    const list = entriesByGameId.get(entry.gameId);
    if (list) list.push(entry);
    else entriesByGameId.set(entry.gameId, [entry]);
  }
  for (const pet of owned) {
    const candidates = entriesByGameId.get(pet.gameId);
    if (!candidates) continue;
    const petForm = pet.form ?? '';
    for (const entry of candidates) {
      if (petForm === '' || petForm === entry.form) {
        counts.set(entry.key, (counts.get(entry.key) ?? 0) + 1);
      }
    }
  }
  return counts;
}

/** 图鉴筛选：搜索词（名称/形态/官方名/编号，去首尾空格、忽略大小写）+ 各条件 AND。 */
export function filterPokedex(
  entries: readonly PokedexEntry[],
  filters: PokedexFilters,
  ownedCount: (key: string) => number,
): PokedexEntry[] {
  const query = filters.query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (query) {
      const haystacks = [entry.name, entry.form, entry.officialName, entry.number];
      if (!haystacks.some((value) => value.toLowerCase().includes(query))) return false;
    }
    if (filters.type !== null && !entry.types.includes(filters.type)) return false;
    if (filters.eggGroup !== null && !entry.eggGroups.includes(filters.eggGroup)) return false;
    if (filters.owned === 'owned' && ownedCount(entry.key) <= 0) return false;
    if (filters.owned === 'unowned' && ownedCount(entry.key) > 0) return false;
    if (filters.stage !== null && entry.stage !== filters.stage) return false;
    if (filters.nature !== null && !natureMatches(entry, filters.nature)) return false;
    return true;
  });
}

/** 10 分制性别比例 → 百分比（公 + 母恒为 100）；缺数据 / 全 0 / 非法返回 null。 */
export function formatGenderRatio(
  ratio: PokedexGenderRatio | null | undefined,
): { male: number; female: number } | null {
  if (!ratio) return null;
  const { male, female } = ratio;
  if (!Number.isFinite(male) || !Number.isFinite(female) || male < 0 || female < 0) return null;
  const total = male + female;
  if (total <= 0) return null;
  const malePercent = Math.round((male / total) * 100);
  return { male: malePercent, female: 100 - malePercent };
}
