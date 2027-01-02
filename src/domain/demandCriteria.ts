import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import type { DemandCriteria } from '../shared/collectionGroups';
import type { AccountSnapshot } from './parseBackup';
import { defaultEggNatures } from './recommendedNatures';
import type { OwnedPet, SpeciesEntry } from './types';

/**
 * 需求口径的纯函数：本地背包匹配、同账号可孵、成员数据新鲜度。
 *
 * 空字符串 = 不挑 / 不限，**直接跳过该字段**，不是去找空值。
 * 这里不读网络、不写库；只服务客户端校验与展示。
 */

export const FRESH_DAYS = 7;

export interface PetMatch {
  snapshot: AccountSnapshot;
  pet: OwnedPet;
}

export interface DemandSupply {
  /** 只认**配对孵蛋**；已有现货但配不出另一半时不算能接单（2026-10-28 用户口径）。 */
  kind: 'breedable' | 'none';
  accountKey?: string;
  /** 可孵时用来配对的母本 / 种公，便于界面展示「谁能孵」。 */
  motherGameId?: number;
  maleGameId?: number;
  /**
   * 被选中的**具体个体**（2026-10-29 代码审查 B1-H01）。
   *
   * 同图鉴号可能有多只，体型 / 声音达标的往往只有其中一只；调用方必须直接展示这两只，
   * 不要再按图鉴号 + 性别重新挑，否则会把不达标的那只展示成「推荐配对」。
   */
  motherPet?: PetMatch;
  malePet?: PetMatch;
}

/**
 * 亲本是否满足需求里选的体型 / 声音。
 *
 * 注意是**父母双方都要满足**：声音遗传是 (父 + 母) / 2 向零取整，
 * 要 +100 / -100 必须父母双双同号满分；体型同理（双大块头才出大块头蛋）。
 * 体型认奖牌，也认身高到顶 / 到底（2026-10-26 用户口径）。
 *
 * 「满体重 / 零体重」在这里**只按大块头 / 小不点算**（2026-11-01 用户口径）：
 * 孵蛋规则和普通体型一致，出满体重 / 零体重是概率事件，不要求父母本身就满分；
 * 满分只作为交付要求，由 `petMatchesDemand` 在结单时校验。
 *
 * 导出给 `demandPlacement.isMotherCandidate` / `isFatherCandidate` 共用
 * （2026-11-01 代码审查 R2-1-M09：那边曾手抄一份，声音档位改口径必然漏改）。
 */
export const matchesParentGrade = (pet: OwnedPet, criteria: DemandCriteria): boolean => {
  const { voiceDb, medalBody, weightPercent, heightPercent } = pet;
  const result = invokeOrThrow('matchesParentGrade', [
    { voiceDb, medalBody, weightPercent, heightPercent }, { body: criteria.body, voice: criteria.voice },
  ]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('matchesParentGrade', 'invalid-result');
};

/** 这只个体是否满足需求的所有已选字段（空字段跳过）。 */
export function petMatchesDemand(
  pet: OwnedPet,
  criteria: DemandCriteria,
  eggOfGameId: ReadonlyMap<number, number>,
): boolean {
  const result = invokeOrThrow('petMatchesDemand', [pet, criteria, Object.fromEntries(eggOfGameId)]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('petMatchesDemand', 'invalid-result');
}

export function eggMapOf(species: readonly SpeciesEntry[]): Map<number, number> {
  const result = invokeOrThrow('eggMapOf', [species]);
  if (Array.isArray(result) && result.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite))) {
      return new Map(result as Array<[number, number]>);
    }
  throw new RocoBridgeError('eggMapOf', 'invalid-result');
}

export function findMatchingPet(
  snapshots: readonly AccountSnapshot[],
  criteria: DemandCriteria,
  species: readonly SpeciesEntry[],
): PetMatch | null {
  const result = invokeOrThrow('findMatchingPet', [snapshots, criteria, species]);
  if (result === null) return null;
  const match = matchFromRust(result, snapshots);
  if (match) return match;
  throw new RocoBridgeError('findMatchingPet', 'invalid-result');
}

function stockFromRust(
  op: 'hasStockForDemand' | 'hasStockForStudDemand',
  snapshots: readonly AccountSnapshot[],
  demand: { eggGameId: number; nature: string; gender?: string; body: string; voice: string },
  species: readonly SpeciesEntry[],
): boolean {
  const stud = op === 'hasStockForStudDemand';
  const ids = new Set<number>();
  const accounts = snapshots.map(({ pets }) => ({
    pets: pets.map(({ gameId, gender, nature, medalBody, heightPercent, weightPercent, voiceDb }) => {
      ids.add(gameId);
      return {
        gameId,
        gender: stud || demand.gender ? gender : undefined,
        nature: demand.nature ? nature : undefined,
        medalBody: demand.body ? medalBody : undefined,
        heightPercent: demand.body ? heightPercent : undefined,
        weightPercent: demand.body ? weightPercent : undefined,
        voiceDb: demand.voice ? voiceDb : undefined,
      };
    }),
  }));
  const { eggGameId, nature, body, voice } = demand;
  const criteria = { eggGameId, nature, body, voice, gender: stud ? undefined : demand.gender };
  const entries = species.filter(({ gameId }) => ids.has(gameId)).map((entry) => stud
    ? { gameId: entry.gameId, eggGroups: entry.eggGroups ?? [] }
    : { gameId: entry.gameId, eggGameId: entry.eggGameId });
  const result = invokeOrThrow(op, [accounts, criteria, entries]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError(op, 'invalid-result');
}

const matchFromRust = (ref: unknown, snapshots: readonly AccountSnapshot[]): PetMatch | null => {
  if (!Array.isArray(ref) || ref.length < 2) return null;
  const snapshot = snapshots[Number(ref[0])];
  const pet = snapshot?.pets[Number(ref[1])];
  return snapshot && pet ? { snapshot, pet } : null;
};

const pairOptionFromRust = (
  raw: Record<string, unknown>,
  snapshots: readonly AccountSnapshot[],
): DemandPairOption => ({
  motherPet: matchFromRust(raw.motherPet, snapshots)!,
  malePet: matchFromRust(raw.malePet, snapshots)!,
  natureChance: raw.natureChance as number,
  greenNest: raw.greenNest as boolean,
});

const supplyFromRust = (
  raw: Record<string, unknown>,
  snapshots: readonly AccountSnapshot[],
): DemandSupply => ({
  kind: raw.kind as DemandSupply['kind'],
  ...('accountKey' in raw ? { accountKey: raw.accountKey as string } : {}),
  ...('motherGameId' in raw ? { motherGameId: raw.motherGameId as number } : {}),
  ...('maleGameId' in raw ? { maleGameId: raw.maleGameId as number } : {}),
  ...('motherPet' in raw ? { motherPet: matchFromRust(raw.motherPet, snapshots)! } : {}),
  ...('malePet' in raw ? { malePet: matchFromRust(raw.malePet, snapshots)! } : {}),
});

/** 本机是否有现货（完全匹配的个体）。 */
export function hasStockForDemand(
  snapshots: readonly AccountSnapshot[],
  criteria: DemandCriteria,
  species: readonly SpeciesEntry[],
): boolean {
  return stockFromRust('hasStockForDemand', snapshots, criteria, species);
}

export interface DemandPairOption {
  motherPet: PetMatch;
  malePet: PetMatch;
  /** 目标性格的遗传概率：不挑 1 / 学院小窝 1 / 双亲同性格 0.6 / 单方 0.3。 */
  natureChance: number;
  /** 这组配对是否走绿窝（学院小窝）：性格由学院那只 100% 遗传。 */
  greenNest: boolean;
}

/** 性格遗传概率 → 档位描述（界面写概率分解用）。 */
export const NATURE_CHANCE_LABELS: Record<number, string> = {
  1: '性格不挑',
  0.6: '双亲同性格 60%',
  0.3: '单方带性格 30%',
};

/**
 * 本机能用来孵这颗蛋的所有配对（2026-10-30 用户口径：**必须按概率排序**）。
 *
 * 之前是「第一个能配的账号 / 第一个能配的公就返回」，多账号时会把 30% 那对
 * 当成推荐，而放过另一个号上的 60%（石岚号克莱因龙 + 莫比乌乌那次就是这个原因）。
 *
 * 规则与 `findBreedableSupply` 完全一致：只认同账号配对、父母双方体型 / 声音都达标、
 * 性格指定时至少一方带。区别只在于这里把所有可用组合都算出来并按性格概率降序，
 * 交给界面挑最优的那对。
 */
export function pairOptionsForEgg(
  snapshots: readonly AccountSnapshot[],
  criteria: DemandCriteria,
  species: readonly SpeciesEntry[],
  limit = 3,
  /**
   * 需求要求绿窝（学院小窝）时传 true：性格由学院那只 100% 遗传，
   * 不再按「双亲同性格 60% / 单方 30%」算（2026-11-01 用户口径）。
   */
  greenNest = false,
  /**
   * 需求**不挑性格**时用来排序的推荐性格（2026-11-03 用户口径）：
   * 接单人默认按推荐性格配（双亲都带推荐性格的排最前），一组都没有时才用其它配对。
   * 不传时取图鉴的默认推荐性格；界面可传已解析过用户覆盖表的结果。
   */
  preferredNatures: readonly string[] = defaultEggNatures(species, criteria.eggGameId),
): DemandPairOption[] {
  const preferred = criteria.nature ? [] : preferredNatures.filter(Boolean);
  const result = invokeOrThrow('pairOptionsForEgg', [
    snapshots,
    criteria,
    species,
    limit,
    greenNest,
    preferred,
  ]);
  if (Array.isArray(result)) {
    return (result as Array<Record<string, unknown>>).map((row) =>
      pairOptionFromRust(row, snapshots),
    );
  }
  throw new RocoBridgeError('pairOptionsForEgg', 'invalid-result');
}

/**
 * 本机同账号能否孵出这条需求。
 *
 * - **只认配对孵蛋**：必须找**同账号**的「该蛋母本 + 同蛋组公」，且父母双方都满足体型 / 声音；
 *   自己已有一只、但配不出另一只时不算能接（2026-10-28 用户口径：不交割精灵）；
 * - 性格指定时，父母至少一方带目标性格（学院小窝 100% 遗传）；
 * - 需求为公时，该蛋物种必须能出公（`maleCapable`）。
 *
 * 不能跨账号拼父母；公也不能只按蛋组筛——非大婉公 + 大婉母孵不出大婉蛋。
 * 取的是**概率最高**的那一对（2026-10-30 修：原来取第一个能配的账号）。
 */
export function findBreedableSupply(
  snapshots: readonly AccountSnapshot[],
  criteria: DemandCriteria,
  species: readonly SpeciesEntry[],
): DemandSupply {
  const result = invokeOrThrow('findBreedableSupply', [snapshots, criteria, species]);
  if (result && typeof result === 'object' && 'kind' in result) {
    return supplyFromRust(result as Record<string, unknown>, snapshots);
  }
  throw new RocoBridgeError('findBreedableSupply', 'invalid-result');
}

/**
 * 种公需求在现有需求表里的键：用**负数蛋 id** 表示蛋组（`-groupId`）。
 * 这样母本需求（正蛋 id）与种公需求（负蛋组 id）共用一张表 / 一套接口，
 * 不需要改主键；`eggGameId < 0` 即种公需求。
 */
export const isStudDemandKey = (eggGameId: number): boolean => eggGameId < 0;
export const eggGroupIdOfDemand = (eggGameId: number): number => -eggGameId;

export interface StudDemandSupply extends DemandSupply {
  /** 满足条件的蛋（蛋组里任意一只）。 */
  eggGameId?: number;
}

/** 种公需求里「我能用哪颗蛋接」的一个选项（2026-10-30 用户口径）。 */
export interface StudHatchOption extends DemandPairOption {
  eggGameId: number;
  name: string;
  /** 这颗蛋的可配蛋组 id（双蛋组时有两个）。 */
  groupIds: number[];
  /** 命中需求的整体概率 = 性格概率 × 出目标性别的比例（按蛋物种性别比例，缺数据 5:5）。 */
  chance: number;
}

/**
 * 种公需求在**本机**能用的蛋，按「真能孵出需求」的概率降序（2026-10-30 用户口径）。
 *
 * 种公需求只认「蛋组 + 性格 + 性别 + 体型 + 声音」，蛋组里任何一颗蛋都可能满足，
 * 所以必须把所有蛋各算一遍再比概率；原来按图鉴顺序取第一个能孵的蛋，
 * 会把 30% 的小翼龙当成推荐，漏掉 60% 的莫比乌乌（用户实测）。
 */
export function studHatchOptions(
  snapshots: readonly AccountSnapshot[],
  demand: {
    eggGameId: number;
    nature: string;
    gender: string;
    body: string;
    voice: string;
    requireGreenNest?: boolean;
  },
  species: readonly SpeciesEntry[],
): StudHatchOption[] {
  const result = invokeOrThrow('studHatchOptions', [snapshots, demand, species]);
  if (Array.isArray(result)) {
    return (result as Array<Record<string, unknown>>).map((row) => ({
      ...pairOptionFromRust(row, snapshots),
      eggGameId: row.eggGameId as number,
      name: row.name as string,
      groupIds: row.groupIds as number[],
      chance: row.chance as number,
    }));
  }
  throw new RocoBridgeError('studHatchOptions', 'invalid-result');
}

/**
 * 组内任意一只蛋里，是否能凑出同账号、双方同档位的一对（**只判能不能**，找到就停）。
 * 要按概率挑蛋请用 `studHatchOptions`；这里给「能不能接」这种布尔判断用，避免白算全部候选。
 */
export function findStudBreedableSupply(
  snapshots: readonly AccountSnapshot[],
  demand: { eggGameId: number; nature: string; body: string; voice: string },
  species: readonly SpeciesEntry[],
): StudDemandSupply {
  const result = invokeOrThrow('findStudBreedableSupply', [snapshots, demand, species]);
  if (result && typeof result === 'object' && 'kind' in result) {
    return {
      ...supplyFromRust(result as Record<string, unknown>, snapshots),
      ...('eggGameId' in result ? { eggGameId: (result as { eggGameId: number }).eggGameId } : {}),
    } as StudDemandSupply;
  }
  throw new RocoBridgeError('findStudBreedableSupply', 'invalid-result');
}

/** 需求方背包里是否已经有「该蛋组任意物种 + 公 + 性格 + 体型 + 声音」的个体。 */
export function hasStockForStudDemand(
  snapshots: readonly AccountSnapshot[],
  demand: { eggGameId: number; nature: string; body: string; voice: string },
  species: readonly SpeciesEntry[],
): boolean {
  return stockFromRust('hasStockForStudDemand', snapshots, demand, species);
}

export interface MemberFreshness {
  published: boolean;
  /** 最旧账号的未更新天数；没有账号时为 null。 */
  days: number | null;
  stale: boolean;
}

/** 新鲜度只看这两份摘要的账号导出时间；母本组 / 种公组的成员结构都能直接用。 */
export interface FreshnessMemberLike {
  resource?: { accounts?: readonly { sourceExportedAt: string }[] } | null;
  studResource?: { accounts?: readonly { sourceExportedAt: string }[] } | null;
}

// Preserve host timezone parsing while projecting out unrelated account data.
function freshnessInput(member: FreshnessMemberLike) {
  const accounts = [];
  for (const resource of [member.resource, member.studResource]) {
    for (const account of resource?.accounts ?? []) {
      const ms = Date.parse(account.sourceExportedAt);
      const sourceExportedAt = Number.isFinite(ms) ? new Date(ms).toISOString() : '';

      accounts.push({ sourceExportedAt });
    }
  }
  return { resource: { accounts } };
}

/**
 * 成员数据新鲜度：按账号的 `sourceExportedAt` 算。
 * 只要有一个账号旧，就不能下「全组都没有」的结论，因此用最旧账号判定。
 */
export function memberFreshness(
  member: FreshnessMemberLike,
  now: number = Date.now(),
  freshDays: number = FRESH_DAYS,
): MemberFreshness {
  const input = freshnessInput(member);
  const result = invokeOrThrow('memberFreshness', [input, now, freshDays]) as MemberFreshness | null;
  if (result && typeof result.published === 'boolean' && typeof result.stale === 'boolean'
    && (result.days === null || Number.isInteger(result.days))) return result;
  throw new RocoBridgeError('memberFreshness', 'invalid-result');
}

export interface GroupFreshness {
  fresh: number;
  stale: number;
  total: number;
  staleMemberIds: string[];
}

export function groupFreshness(
  members: readonly (FreshnessMemberLike & { accountId: string })[],
  now: number = Date.now(),
): GroupFreshness {
  const inputs = members.map(member => ({ accountId: member.accountId, ...freshnessInput(member) }));
  const result = invokeOrThrow('groupFreshness', [inputs, now]) as GroupFreshness | null;
  if (result && Number.isInteger(result.fresh) && Number.isInteger(result.stale)
    && Number.isInteger(result.total) && Array.isArray(result.staleMemberIds)) return result;
  throw new RocoBridgeError('groupFreshness', 'invalid-result');
}
