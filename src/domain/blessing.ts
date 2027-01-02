import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge.js';
import type { OnlineStatusPreview } from '../api/onlineStatus';
import { allNatureNames, species } from '../data/catalog';
import { SPECIES_CHAR_PINYIN } from '../data/rareShinySpecies';
import { POKEDEX_ENTRIES } from './pokedex';
import type { AccountSnapshot } from './parseBackup';
import { speciesDisplayName } from './speciesName';

/**
 * 精灵赐福（2026-12-28）
 *
 * 用户口径：
 * - 异色精灵可以赐福异色蛋，一次消耗 3 个祝福项坠；普通精灵只能赐福普通蛋，一次 1 个，不能赐福异色蛋；
 * - 赐福复制：性格、三维（个体资质种类）、特长；
 * - 传说、通行证、典藏等不能生蛋的特殊精灵不能赐福（蛋尺寸为空 / 蛋组只有 1 的 60 个物种整条链排除）；
 * - 抓包分辨不出性格是否用道具改过：发布时允许手动改性格，改了自动标注「使用道具修改」；
 * - 可赐福精灵只由发布者手动发出（云端云端清单），不同登录账号发布的互相可见。
 */

export interface BlessingBonus {
  name: string;
  value: number;
}

/** 服务端 `/api/blessings` 返回的一条可赐福精灵。 */
export interface BlessingItem {
  id: string;
  ownerId: string;
  ownerName: string;
  petKey: string;
  gameAccount: string;
  /** 可选：发布者对应游戏账号的数字 UID（用于按需查在线） */
  gameUid?: string | null;
  /** 可选：发布者游戏 UID 上次被查到的在线状态缓存（仅读缓存，不自动查上游） */
  lastOnlineStatus?: OnlineStatusPreview | null;
  speciesId: number;
  speciesName: string;
  isShiny: boolean;
  nature: string;
  /** true = 性格是发布者手动改的（使用道具修改） */
  natureByItem: boolean;
  speciality: string;
  specialityId: number | null;
  bonuses: BlessingBonus[];
  note: string;
  createdAt: number;
  updatedAt: number;
  mine: boolean;
}

/** 发布请求的单条内容（`POST /api/blessings` 的 items[]）。 */
export interface BlessingPublishInput {
  petKey: string;
  gameAccount: string;
  /** 可选：发布者对应游戏账号的数字 UID（用于按需查在线） */
  gameUid?: string | null;
  /** 可选：发布者游戏 UID 上次被查到的在线状态缓存（仅读缓存，不自动查上游） */
  lastOnlineStatus?: OnlineStatusPreview | null;
  speciesId: number;
  speciesName: string;
  isShiny: boolean;
  nature: string;
  natureByItem: boolean;
  speciality: string;
  specialityId: number | null;
  bonuses: BlessingBonus[];
  note: string;
}

/** 本机按采集快照整理出的「可发布精灵」。 */
export interface BlessablePet {
  petKey: string;
  account: string;
  /** 账号游戏 UID（用于导出图片时标注「账号（UID）」） */
  uid: string;
  speciesId: number;
  name: string;
  isShiny: boolean;
  /** 抓包里的性格（未手动修改前） */
  originalNature: string;
  /** 当前生效性格：手动改过后 = 改后的性格 */
  nature: string;
  natureByItem: boolean;
  speciality: string;
  specialityId: number | null;
  bonuses: BlessingBonus[];
  boxGroup?: string;
  boxNumber?: number;
  slotOrder?: number;
}

/**
 * 不能赐福的物种（不能生蛋的特殊精灵，共 60 个；与 `functions/_lib/blessings.ts` 同一份名单，改动两边同步）。
 * 判定来源：`data/pets.json` 里没有蛋重尺寸（`egg_size` 为空）的物种——传说挑战、通行证、迪莫、学院呱呱、阿布等典藏特殊精灵：
 * - 传说：诅咒狼灵/新月狼灵/银月狼王、小帕尔/帕尔萨斯/龙息帕尔、里奥/灵羽勇士/圣羽翼王、
 *   凡雀/紫翎鹰/凡鹰、加灵/加益、加尔/黑化加尔；
 * - 通行证：绒绒/小绒茧/绒仙子、犀角鸟/光纤兽/疾光千兽、小雪人/雪怪、爆焰仔/爆焰喷喷、
 *   咬咬小子/胡桃王子、足尖元件/离心舞者、热团团/焰米龙/圣凯布米龙、新月鹭/月辉鹭/月使鹭纳、
 *   地银链/地底银鳞/地绡银龙、沉金兽/龙头金/龙嵴金脉；
 * - 典藏/特殊：迪莫/圣光迪莫/圣草迪莫/圣火迪莫/圣水迪莫、学院呱呱、阿布/超能阿布、
 *   钨丝贝贝/辉光幕机/机幕方舟、睡铃雪影娃娃、果实立方人、小冥龙/冥古龙、琉璃君主/圣冠布鲁斯、涟漪白发路路。
 */
export const BLESSING_EXCLUDED_SPECIES: ReadonlySet<number> = new Set([
  // 迪莫系 / 学院呱呱 / 阿布系
  3004, 5025, 5026, 5027, 5028, 3620, 3168, 5068,
  // 传说链
  3180, 3181, 3182, 3230, 3231, 3232, 3233, 3392, 3393, 3394, 3395, 3396, 3397, 3761, 3762, 3763,
  // 通行证链
  3244, 3245, 3246, 3309, 3310, 3311, 3531, 3532, 3572, 3573, 3574, 3575, 3576, 3710, 3711, 3718, 3719,
  3764, 3765, 3766, 3799, 3800, 3801, 3802, 3803, 3804,
  // 其它不能生蛋的特殊/典藏精灵
  3733, 3734, 3735, 3746, 3796, 3797, 3798, 3831, 5066, 5067,
]);

/** 图鉴里没有异色形态的物种（如 阿布 / 阿米亚特 / 星尘虫）：这类精灵不显示「原色」标签。 */
const NO_SHINY_SPECIES: ReadonlySet<number> = new Set(
  POKEDEX_ENTRIES.filter((entry) => !entry.hasShiny && entry.gameId > 0).map((entry) => entry.gameId),
);

/** 特长筛选的固定展示顺序（10 个已登记名字；目录外旧值在列表末尾追加）。 */
export const BLESSING_SPECIALITY_ORDER = [
  '同乘', '疾行', '奇袭', '灵巧', '无畏', '亲密', '家里蹲', '爱分享', '热心教', '慈悲为怀',
];

/** 筛选值：特长「无」 */
export const NO_SPECIALITY = '__none__';

/** 筛选值：任意带特长的精灵（发布弹层的快捷筛选） */
export const HAS_SPECIALITY = '__has__';

/** 单个值（旧单选兼容）或一组值（多选，组内 OR）；Set 来自 UI 状态。 */
export type BlessingFilterValue = string | readonly string[] | ReadonlySet<string>;

export interface BlessingFilter {
  nature?: BlessingFilterValue;
  speciality?: BlessingFilterValue;
  /** `${speciesId}:s|n`；空 = 全部 */
  species?: string;
}

export interface BlessingSpeciesOption {
  key: string;
  speciesId: number;
  speciesName: string;
  isShiny: boolean;
  count: number;
}

const excluded = [...BLESSING_EXCLUDED_SPECIES];
const noShiny = [...NO_SHINY_SPECIES];
const catalog = Object.fromEntries(species.map(({ gameId, name, form, officialName }) =>
  [gameId, { name, form, officialName }]));
const collator = new Intl.Collator('zh-Hans-CN');
function ranks(names: string[]) {
  return Object.fromEntries([...new Set(names)].sort(collator.compare).map((name, i) => [name, i]));
}

function selected<T>(op: string, items: readonly T[], indices: unknown): T[] {
  if (!Array.isArray(indices) || indices.some(i => !Number.isInteger(i) || i < 0 || i >= items.length)) {
    throw new RocoBridgeError(op, 'invalid-result');
  }
  return indices.map(i => items[i]);
}

export function canonicalBlessingSpeciesName(speciesId: number, fallback = ''): string {
  const value = invokeOrThrow('canonicalBlessingSpeciesName', [speciesId, fallback, { [speciesId]: catalog[speciesId] }]);
  if (typeof value === 'string') return value;
  throw new RocoBridgeError('canonicalBlessingSpeciesName', 'invalid-result');
}

export function speciesHasShiny(speciesId: number): boolean {
  const value = invokeOrThrow('speciesHasShiny', [speciesId, noShiny]);
  if (typeof value === 'boolean') return value;
  throw new RocoBridgeError('speciesHasShiny', 'invalid-result');
}

export function isBlessExcluded(speciesId: number): boolean {
  const value = invokeOrThrow('isBlessExcluded', [speciesId, excluded]);
  if (typeof value === 'boolean') return value;
  throw new RocoBridgeError('isBlessExcluded', 'invalid-result');
}

interface BlessingCost { target: string; cost: number; label: string }
export function blessingCostOf(isShiny: boolean): BlessingCost {
  const value = invokeOrThrow('blessingCostOf', [isShiny]) as BlessingCost | null;
  if (value && typeof value.cost === 'number' && typeof value.target === 'string' && typeof value.label === 'string') return value;
  throw new RocoBridgeError('blessingCostOf', 'invalid-result');
}

export function blessingSpeciesKey(speciesId: number, isShiny: boolean): string {
  const value = invokeOrThrow('blessingSpeciesKey', [speciesId, isShiny]);
  if (typeof value === 'string') return value;
  throw new RocoBridgeError('blessingSpeciesKey', 'invalid-result');
}

export function formatBlessingBonuses(bonuses: readonly BlessingBonus[]): string {
  const value = invokeOrThrow('formatBlessingBonuses', [bonuses]);
  if (typeof value === 'string') return value;
  throw new RocoBridgeError('formatBlessingBonuses', 'invalid-result');
}

export function blessablePetsOf(snapshots: readonly AccountSnapshot[]): BlessablePet[] {
  const projected = snapshots.map(({ accountName, gameId, pets }) => ({
    accountName, gameId,
    pets: pets.map(({ gameId, name, captureId, nature, isShiny, specialityText, specialityId,
      boxGroup, boxNumber, slotOrder, obtainedAt, individualBonuses }) =>
      ({ gameId, name, captureId, nature, isShiny, specialityText, specialityId,
        boxGroup, boxNumber, slotOrder, obtainedAt, individualBonuses })),
  }));
  const value = invokeOrThrow('blessablePetsOf', [projected, excluded, catalog]);
  if (Array.isArray(value) && value.every(item => typeof item?.petKey === 'string')) return value;
  throw new RocoBridgeError('blessablePetsOf', 'invalid-result');
}

export function toBlessingPublishInput(pet: BlessablePet): BlessingPublishInput {
  const value = invokeOrThrow('toBlessingPublishInput', [pet]) as BlessingPublishInput | null;
  if (value && typeof value.petKey === 'string' && Array.isArray(value.bonuses)) return { ...value, bonuses: pet.bonuses };
  throw new RocoBridgeError('toBlessingPublishInput', 'invalid-result');
}

// 仅展开宿主 Set，空值及匹配规则交由 Rust 统一处理。
function filterPayload(value?: BlessingFilterValue) {
  return value == null || typeof value === 'string' ? value : [...value];
}

export function blessingFilterValues(value?: BlessingFilterValue): string[] {
  const result = invokeOrThrow('blessingFilterValues', [filterPayload(value)]);
  if (Array.isArray(result) && result.every(x => typeof x === 'string')) return result;
  throw new RocoBridgeError('blessingFilterValues', 'invalid-result');
}

export function blessingSpecialityMatches(
  speciality: string,
  selected: readonly string[] | ReadonlySet<string>,
): boolean {
  const result = invokeOrThrow('blessingSpecialityMatches', [speciality, [...selected]]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('blessingSpecialityMatches', 'invalid-result');
}

// 每行只传性格、特长两个字典码。物种筛选启用时再附加编号和异色列。
// 首码与 Rust 的 filter_blessings 约定为 A，避开 JSON 需要转义的字符。
function blessingRows(items: readonly BlessingItem[], withSpecies: boolean) {
  const codes = new Map<string, number>();
  const values: string[] = [];
  function code(value: string): number {
    const known = codes.get(value);
    if (known !== undefined) return known;
    const next = 65 + values.length;
    codes.set(value, next);
    values.push(value);
    return next;
  }

  let pairs = '';
  for (const item of items) {
    const nature = code(item.nature ?? '');
    const speciality = code(item.speciality ?? '');
    // 字典过大将进入 UTF-16 代理区，改用同一 Rust 操作的原始行格式。
    if (nature >= 0xd800 || speciality >= 0xd800) return items;
    pairs += String.fromCharCode(nature, speciality);
  }
  return withSpecies
    ? { values, pairs, speciesIds: items.map(i => i.speciesId), shiny: items.map(i => i.isShiny) }
    : { values, pairs };
}

export function filterBlessings(items: readonly BlessingItem[], filter: BlessingFilter): BlessingItem[] {
  const payload = {
    nature: filterPayload(filter.nature),
    speciality: filterPayload(filter.speciality),
    species: filter.species,
  };
  const rows = blessingRows(items, !!filter.species);
  const indices = invokeOrThrow('filterBlessings', [rows, payload]);
  if (Array.isArray(indices) && indices.some((v, i) => i > 0 && v <= indices[i - 1])) {
    throw new RocoBridgeError('filterBlessings', 'invalid-result');
  }
  return selected('filterBlessings', items, indices);
}

export function blessingSpeciesOptions(items: readonly BlessingItem[]): BlessingSpeciesOption[] {
  const names = items.map(item => speciesDisplayName(catalog[item.speciesId], item.speciesName.trim()));
  const value = invokeOrThrow('blessingSpeciesOptions', [items, catalog, ranks(names)]);
  if (Array.isArray(value) && value.every(item => typeof item?.key === 'string')) return value;
  throw new RocoBridgeError('blessingSpeciesOptions', 'invalid-result');
}

export function blessingNatureOptions(_items?: readonly BlessingItem[]): string[] {
  const value = invokeOrThrow('blessingNatureOptions', [[], allNatureNames]);
  if (Array.isArray(value) && value.every(x => typeof x === 'string')) return value;
  throw new RocoBridgeError('blessingNatureOptions', 'invalid-result');
}

export function blessingSpecialityOptions(items: ReadonlyArray<{ speciality: string }> = []): string[] {
  const value = invokeOrThrow('blessingSpecialityOptions', [items, BLESSING_SPECIALITY_ORDER, ranks(items.map(i => i.speciality))]);
  if (Array.isArray(value) && value.every(x => typeof x === 'string')) return value;
  throw new RocoBridgeError('blessingSpecialityOptions', 'invalid-result');
}

export function blessingHasNoSpeciality(items: readonly BlessingItem[]): boolean {
  const value = invokeOrThrow('blessingHasNoSpeciality', [items]);
  if (typeof value === 'boolean') return value;
  throw new RocoBridgeError('blessingHasNoSpeciality', 'invalid-result');
}

export function blessingSpeciesFilterLabel(options: readonly BlessingSpeciesOption[], key: string): string {
  const value = invokeOrThrow('blessingSpeciesFilterLabel', [options, key, noShiny]);
  if (typeof value === 'string') return value;
  throw new RocoBridgeError('blessingSpeciesFilterLabel', 'invalid-result');
}

export function fuzzySpeciesScore(name: string, rawQuery: string): number {
  const value = invokeOrThrow('fuzzySpeciesScore', [name, rawQuery, SPECIES_CHAR_PINYIN]);
  if (typeof value === 'number') return value;
  throw new RocoBridgeError('fuzzySpeciesScore', 'invalid-result');
}

export function searchBlessingSpecies(options: readonly BlessingSpeciesOption[], query: string): BlessingSpeciesOption[] {
  const indices = invokeOrThrow('searchBlessingSpecies', [options, query, SPECIES_CHAR_PINYIN, ranks(options.map(o => o.speciesName))]);
  return selected('searchBlessingSpecies', options, indices);
}

export function blessingSpeciesOptionLabel(option: Pick<BlessingSpeciesOption, 'speciesId' | 'speciesName' | 'isShiny'>): string {
  const value = invokeOrThrow('blessingSpeciesOptionLabel', [option, noShiny]);
  if (typeof value === 'string') return value;
  throw new RocoBridgeError('blessingSpeciesOptionLabel', 'invalid-result');
}
