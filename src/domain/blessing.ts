import type { OnlineStatusPreview } from '../api/onlineStatus';
import { allNatureNames, species } from '../data/catalog';
import { SPECIES_CHAR_PINYIN } from '../data/rareShinySpecies';
import { POKEDEX_ENTRIES } from './pokedex';
import type { AccountSnapshot } from './parseBackup';
import { speciesDisplayName } from './speciesName';
import type { OwnedPet, SpeciesEntry } from './types';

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

/** 权威图鉴物种表（按 gameId 索引），避免把玩家自定义昵称混入物种名。 */
const SPECIES_BY_GAME_ID: ReadonlyMap<number, SpeciesEntry> = new Map(
  species.map((entry) => [entry.gameId, entry]),
);

/** 按 speciesId 取权威图鉴物种名；图鉴未收录时再回退到 fallback。 */
export function canonicalBlessingSpeciesName(speciesId: number, fallback = ''): string {
  const entry = SPECIES_BY_GAME_ID.get(speciesId);
  return speciesDisplayName(entry, fallback.trim());
}

/** 物种是否有异色形态；图鉴未收录的物种按「有」处理，避免误隐藏。 */
export function speciesHasShiny(speciesId: number): boolean {
  return !NO_SHINY_SPECIES.has(speciesId);
}

/** 特长筛选的固定展示顺序（10 个已登记名字；目录外旧值在列表末尾追加）。 */
export const BLESSING_SPECIALITY_ORDER = [
  '同乘', '疾行', '奇袭', '灵巧', '无畏', '亲密', '家里蹲', '爱分享', '热心教', '慈悲为怀',
];

/** 筛选值：特长「无」 */
export const NO_SPECIALITY = '__none__';
/** 筛选值：任意带特长的精灵（发布弹层的快捷筛选） */
export const HAS_SPECIALITY = '__has__';

export function isBlessExcluded(speciesId: number): boolean {
  return BLESSING_EXCLUDED_SPECIES.has(speciesId);
}

/** 赐福目标 / 消耗：异色精灵 → 异色蛋 3 个项坠；普通精灵 → 普通蛋 1 个项坠。 */
export function blessingCostOf(isShiny: boolean): { target: string; cost: number; label: string } {
  return isShiny
    ? { target: '异色蛋', cost: 3, label: '可赐福异色蛋 · 3 个祝福项坠' }
    : { target: '普通蛋', cost: 1, label: '可赐福普通蛋 · 1 个祝福项坠' };
}

export function blessingSpeciesKey(speciesId: number, isShiny: boolean): string {
  return `${speciesId}:${isShiny ? 's' : 'n'}`;
}

const bonusKey = (bonuses: readonly BlessingBonus[]): BlessingBonus[] =>
  bonuses
    .filter((bonus) => typeof bonus?.name === 'string' && Number.isFinite(bonus.value))
    .slice(0, 3)
    .map((bonus) => ({ name: bonus.name, value: Math.round(bonus.value) }));

export function formatBlessingBonuses(bonuses: readonly BlessingBonus[]): string {
  if (bonuses.length === 0) return '—';
  return bonuses.map((bonus) => `${bonus.name}+${bonus.value}`).join(' · ');
}

const petKeyOf = (account: string, pet: OwnedPet): string => {
  const captureId = typeof pet.captureId === 'string' && pet.captureId.trim() ? pet.captureId.trim() : '';
  const fallback = [
    pet.gameId,
    pet.boxGroup ?? '',
    pet.boxNumber ?? '',
    pet.slotOrder ?? '',
    pet.obtainedAt ?? '',
    pet.name,
  ].join('-');
  return `${account}:${captureId || fallback}`;
};

/**
 * 本机快照 → 可发布的可赐福精灵（允许任意异色精灵与带特长的普通精灵；自动剔除普通无特长及传说 / 通行证 / 典藏等不可生蛋物种）。
 * 老备份没有 captureId 时用 物种+盒子+槽位+获得时间+名字 生成稳定 key。
 */
export function blessablePetsOf(snapshots: readonly AccountSnapshot[]): BlessablePet[] {
  const map = new Map<string, BlessablePet>();
  for (const snap of snapshots) {
    for (const pet of snap.pets) {
      const speciesId = Number(pet.gameId) || 0;
      if (speciesId <= 0 || isBlessExcluded(speciesId)) continue;
      const name = canonicalBlessingSpeciesName(speciesId, pet.name ?? '');
      if (!name) continue;
      const isShiny = pet.isShiny === true;
      const specialityText = (pet.specialityText ?? '').trim();
      const speciality = specialityText === '无' ? '' : specialityText;
      if (!isShiny && !speciality) continue;
      const petKey = petKeyOf(snap.accountName, pet);
      if (map.has(petKey)) continue;
      const specialityId = speciality && typeof pet.specialityId === 'number' && pet.specialityId > 1
        ? pet.specialityId
        : null;
      map.set(petKey, {
        petKey,
        account: snap.accountName,
        uid: snap.gameId > 0 ? String(snap.gameId) : '',
        speciesId,
        name,
        isShiny,
        originalNature: pet.nature ?? '',
        nature: pet.nature ?? '',
        natureByItem: false,
        speciality,
        specialityId,
        bonuses: bonusKey(pet.individualBonuses ?? []),
        boxGroup: pet.boxGroup,
        boxNumber: pet.boxNumber,
        slotOrder: pet.slotOrder,
      });
    }
  }
  return [...map.values()];
}

export function toBlessingPublishInput(pet: BlessablePet): BlessingPublishInput {
  return {
    petKey: pet.petKey,
    gameAccount: pet.account,
    speciesId: pet.speciesId,
    speciesName: pet.name,
    isShiny: pet.isShiny,
    nature: pet.nature,
    natureByItem: pet.natureByItem,
    speciality: pet.speciality,
    specialityId: pet.specialityId,
    bonuses: pet.bonuses,
    note: '',
  };
}

/** 单个值（旧单选兼容）或一组值（多选，组内 OR）；Set 来自 UI 状态。 */
export type BlessingFilterValue = string | readonly string[] | ReadonlySet<string>;

export interface BlessingFilter {
  nature?: BlessingFilterValue;
  speciality?: BlessingFilterValue;
  /** `${speciesId}:s|n`；空 = 全部 */
  species?: string;
}

/** 把单选/多选值统一展开成非空值列表；空 = 该维度不限。 */
export function blessingFilterValues(value?: BlessingFilterValue): string[] {
  if (!value) return [];
  if (typeof value === 'string') return value ? [value] : [];
  return [...value].filter(Boolean);
}

/** 条目是否命中特长筛选：具名特长、无特长、任意带特长都按并集处理。 */
export function blessingSpecialityMatches(
  speciality: string,
  selected: readonly string[] | ReadonlySet<string>,
): boolean {
  const values = [...selected];
  if (values.length === 0) return true;
  for (const value of values) {
    if (value === NO_SPECIALITY) {
      if (!speciality) return true;
    } else if (value === HAS_SPECIALITY) {
      if (speciality) return true;
    } else if (speciality === value) {
      return true;
    }
  }
  return false;
}

export function filterBlessings(items: readonly BlessingItem[], filter: BlessingFilter): BlessingItem[] {
  const natures = blessingFilterValues(filter.nature);
  const specialities = blessingFilterValues(filter.speciality);
  const species = filter.species ?? '';
  return items.filter((item) => {
    if (natures.length > 0 && !natures.includes(item.nature)) return false;
    if (!blessingSpecialityMatches(item.speciality, specialities)) return false;
    if (species && blessingSpeciesKey(item.speciesId, item.isShiny) !== species) return false;
    return true;
  });
}

export interface BlessingSpeciesOption {
  key: string;
  speciesId: number;
  speciesName: string;
  isShiny: boolean;
  count: number;
}

/** 精灵筛选项：同一种精灵的异色 / 原色分开两条（各自用自己的头像）。 */
export function blessingSpeciesOptions(items: readonly BlessingItem[]): BlessingSpeciesOption[] {
  const map = new Map<string, BlessingSpeciesOption>();
  for (const item of items) {
    const key = blessingSpeciesKey(item.speciesId, item.isShiny);
    const existing = map.get(key);
    if (existing) existing.count += 1;
    else {
      map.set(key, {
        key,
        speciesId: item.speciesId,
        speciesName: canonicalBlessingSpeciesName(item.speciesId, item.speciesName),
        isShiny: item.isShiny,
        count: 1,
      });
    }
  }
  return [...map.values()].sort((a, b) => (
    b.count - a.count
    || a.speciesName.localeCompare(b.speciesName, 'zh-Hans-CN')
    || Number(b.isShiny) - Number(a.isShiny)
  ));
}

/**
 * 性格筛选项（2027-01-01 筛选面板改版）：始终给完整目录，不随接口返回数据缺项。
 * 旧调用无需传 items；保留可选参数兼容旧签名。
 */
export function blessingNatureOptions(_items?: readonly BlessingItem[]): string[] {
  return [...allNatureNames];
}

/**
 * 特长筛选项：固定 10 个完整目录；数据里出现过的目录外旧值排在末尾。
 * 以前只返回 present 造成「只有全部特长/无特长」，现改为目录优先。
 */
export function blessingSpecialityOptions(items: ReadonlyArray<{ speciality: string }> = []): string[] {
  const present = new Set(items.map((item) => item.speciality).filter(Boolean));
  const extra = [...present]
    .filter((name) => !BLESSING_SPECIALITY_ORDER.includes(name))
    .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
  return [...BLESSING_SPECIALITY_ORDER, ...extra];
}

export function blessingHasNoSpeciality(items: readonly BlessingItem[]): boolean {
  return items.some((item) => !item.speciality);
}

/** 筛选按钮上的中文摘要（null = 全部）。 */
export function blessingSpeciesFilterLabel(options: readonly BlessingSpeciesOption[], key: string): string {
  const found = options.find((option) => option.key === key);
  if (!found) return '全部精灵';
  return blessingSpeciesOptionLabel(found);
}

const pinyinSyllables = (text: string): string[] => {
  const out: string[] = [];
  for (const ch of text.toLowerCase()) {
    if (SPECIES_CHAR_PINYIN[ch]) out.push(SPECIES_CHAR_PINYIN[ch]);
    else if (/[a-z0-9]/.test(ch)) out.push(ch);
  }
  return out;
};

/** 精灵名模糊匹配打分：越小越准，99 = 不匹配（支持中文片段、拼音全拼/首字母、同音字如 毛豆→帽兜、子序列）。 */
export function fuzzySpeciesScore(name: string, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 0;
  const n = name.toLowerCase();
  if (n === q) return 1;
  if (n.startsWith(q)) return 5;
  if (n.includes(q)) return 10;
  const syl = pinyinSyllables(name);
  const full = syl.join('');
  const initials = syl.map((s) => s[0] || '').join('');
  if (/^[a-z0-9]+$/.test(q)) {
    if (initials === q) return 12;
    if (initials.startsWith(q)) return 14;
    if (full.startsWith(q)) return 16;
    if (full.includes(q)) return 18;
    if (q.length >= 2 && initials.includes(q)) return 24;
  } else {
    const qSyl = pinyinSyllables(q);
    const qFull = qSyl.join('');
    if (qFull && qFull !== q) {
      if (full.startsWith(qFull)) return 15;
      if (full.includes(qFull)) return 17;
    }
  }
  let cursor = 0;
  for (const ch of n) {
    if (ch === q[cursor]) cursor += 1;
    if (cursor === q.length) return 40;
  }
  return 99;
}

/** 在已发布精灵的物种选项里模糊搜索（名字 / 拼音 / 首字母 / 同音字，按相关度与条数排序）。 */
export function searchBlessingSpecies(options: readonly BlessingSpeciesOption[], query: string): BlessingSpeciesOption[] {
  if (!query.trim()) return [...options];
  return options
    .map((option) => ({ option, score: fuzzySpeciesScore(option.speciesName, query) }))
    .filter((entry) => entry.score < 99)
    .sort((a, b) => (
      a.score - b.score
      || b.option.count - a.option.count
      || a.option.speciesName.localeCompare(b.option.speciesName, 'zh-Hans-CN')
      || Number(b.option.isShiny) - Number(a.option.isShiny)
    ))
    .map((entry) => entry.option);
}

/** 物种筛选项的显示名：有异色的物种带「（异色）/（原色）」，没有异色的物种只写名字。 */
export function blessingSpeciesOptionLabel(option: Pick<BlessingSpeciesOption, 'speciesId' | 'speciesName' | 'isShiny'>): string {
  if (!speciesHasShiny(option.speciesId)) return option.speciesName;
  return `${option.speciesName}（${option.isShiny ? '异色' : '原色'}）`;
}
