import { isBreedableGroup } from './eggs';
import type { DemandCriteria } from '../shared/collectionGroups';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import { type PetMatch } from './demandCriteria';
import { DEFAULT_NEST_COUNT } from './nestPlan';
import { accountKeyOf, type AccountSnapshot } from './parseBackup';
import { type NatureOverrides } from './recommendedNatures';
import type { OwnedPet, SpeciesEntry } from './types';

/**
 * 需求单上窝分配（需求中心二期，2026-10-30）。
 *
 * 把「我接的未完成需求」变成按账号的上窝名单。思路沿用家园配窝（`nestPlan`）：
 * **窝是资源、配对是边**——一只精灵只占 1 窝；优先 1:1，只有窝不够 / 种公不够时才允许
 * 一只亲本服务第二条单（1:2）。学院小窝只有 1 只、最多 2 个配对方，且只遗传它自己的性格。
 *
 * **不看家园现状**（用户 2026-10-30 口径）：这里只回答「这些单该怎么上窝才满足需求」，
 * 至于那只精灵现在在哪个窝、是不是已经在学院小窝，都与分配无关——名单本身就是
 * 「该把哪只挪到哪个窝」。所以学院小窝按「谁自带目标性格」来派，而不是看谁已经住进去。
 *
 * 与 `findBreedableSupply` 的关系：那边的判定口径在这里逐条沿用（后代随母方、父母双方
 * 都要满足体型/声音、性格至少一方带），区别是这里做**全局分配**，不会让同一只精灵
 * 在两条单里各占一个窝。
 */

/** 默认每账号窝数：1 个学院小窝 + 10 个普通小窝（与家园配窝共用同一口径）。 */
export const DEFAULT_PLACEMENT_NESTS = DEFAULT_NEST_COUNT;

/** 一只亲本最多服务几条单（用户口径：优先 1:1，不够时 1:2）。 */
export const MAX_PLACEMENT_SHARES = 2;

/**
 * 一个账号只有 1 个学院小窝：**学院那只也只能有一只**，但它可以和 2 只异性配对（1:2），
 * 所以同一只精灵最多服务 2 条单（用户 2026-10-30 口径：共用同一只精灵可以，不能出现第二只绿窝）。
 *
 * 与 `nestPlan.MAX_ACADEMY_PARTNERS`（那边是「配对方个数」）同名不同物，这里按「单」计数。
 * 两个模块的数值目前都是 2 但语义不同，改一处前先确认另一处（2026-11-01 代码审查 R2-1-M08）。
 */
export const MAX_ACADEMY_PARTNERS = 2;

export interface DemandPlacementDemand extends DemandCriteria {
  groupId: string;
  groupName?: string;
  demanderAccountId: string;
  demanderName?: string;
  /** 接单时间：先到先得。 */
  claimedAt: number;
  /** 需求行的版本号（界面「已上窝」记忆按它区分同款重发）。 */
  version?: number;
  /**
   * 用户手动挑的候选配对（本机记忆，2026-11-01）：命中时优先按这一对上窝，
   * 但仍受 1:2 上限与窝数上限约束；排不上时回落到默认最优。
   */
  preferredPair?: { motherCaptureId: string; fatherCaptureId: string } | null;
}

export interface DemandPlacementParent {
  accountKey: string;
  pet: OwnedPet;
}

export type DemandTier = 'academy' | 'normal60' | 'normal30';

export interface DemandPlacementOption {
  mother: DemandPlacementParent;
  father: DemandPlacementParent;
  tier: DemandTier;
  /** 目标性格的遗传概率：不挑性格 1 / 学院 1 / 普通同性格 0.6 / 普通单方 0.3。 */
  natureChance: number;
  /** 这条单新占几个窝（0 = 父母都已在方案里）。 */
  newNests: number;
  /** 学院方案时：哪一方要放进学院小窝（另一只放普通窝）。 */
  academyResident: 'mother' | 'father' | null;
}

export interface DemandPlacement extends DemandPlacementOption {
  demand: DemandPlacementDemand;
  accountKey: string;
  /** 可行配对候选（第一条就是已选中的），界面右上角的数字角标用它。 */
  options: DemandPlacementOption[];
}

export type DemandPlacementReason =
  | 'impossible'
  | 'no-mother'
  | 'no-father'
  | 'nature'
  | 'no-room'
  | 'no-data';

export interface DemandPlacementSkip {
  demand: DemandPlacementDemand;
  reason: DemandPlacementReason;
  message: string;
}

export interface DemandPlacementAccount {
  accountKey: string;
  label: string;
  placements: DemandPlacement[];
  nestsUsed: number;
  nestsTotal: number;
}

export interface DemandPlacementResult {
  accounts: DemandPlacementAccount[];
  /** 所有账号都排不上的单（不属于任何账号）。 */
  unassigned: DemandPlacementSkip[];
  totalDemands: number;
  placedCount: number;
}

export interface DemandPlacementInput {
  demands: readonly DemandPlacementDemand[];
  snapshots: readonly AccountSnapshot[];
  species: readonly SpeciesEntry[];
  nestCount?: number;
  /**
   * 不挑性格的单默认按「推荐性格」配对（2026-11-03 用户口径）：
   * 传用户的按蛋覆盖表，没传就是图鉴默认推荐性格。
   */
  natureOverrides?: NatureOverrides;
}

export function buildDemandPlacements(input: DemandPlacementInput): DemandPlacementResult {
  const rust = invokeOrThrow('BuildDemandPlacements', [input]);
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const isPet = (value: unknown): boolean =>
    isRecord(value) &&
    typeof value.gameId === 'number' &&
    typeof value.name === 'string' &&
    typeof value.gender === 'string' &&
    typeof value.nature === 'string' &&
    typeof value.voiceDb === 'number' &&
    typeof value.medalBody === 'string';
  const isParent = (value: unknown): boolean =>
    isRecord(value) && typeof value.accountKey === 'string' && isPet(value.pet);
  const isOption = (value: unknown): boolean =>
    isRecord(value) &&
    typeof value.tier === 'string' &&
    typeof value.natureChance === 'number' &&
    typeof value.newNests === 'number' &&
    (value.academyResident === null ||
      value.academyResident === 'mother' ||
      value.academyResident === 'father') &&
    isParent(value.mother) &&
    isParent(value.father);
  const isDemand = (value: unknown): boolean =>
    isRecord(value) &&
    typeof value.groupId === 'string' &&
    typeof value.demanderAccountId === 'string' &&
    typeof value.eggGameId === 'number' &&
    typeof value.claimedAt === 'number';
  const isPlacement = (value: unknown): boolean =>
    isRecord(value) &&
    typeof value.accountKey === 'string' &&
    isDemand(value.demand) &&
    isParent(value.mother) &&
    isParent(value.father) &&
    Array.isArray(value.options) &&
    value.options.every(isOption);
  if (
    isRecord(rust) &&
    Array.isArray(rust.accounts) &&
    Array.isArray(rust.unassigned) &&
    typeof rust.totalDemands === 'number' &&
    typeof rust.placedCount === 'number' &&
    rust.accounts.every(
      (account) =>
        isRecord(account) &&
        typeof account.accountKey === 'string' &&
        typeof account.label === 'string' &&
        typeof account.nestsUsed === 'number' &&
        typeof account.nestsTotal === 'number' &&
        Array.isArray(account.placements) &&
        account.placements.every(isPlacement),
    ) &&
    rust.unassigned.every(
      (skip) =>
        isRecord(skip) &&
        isDemand(skip.demand) &&
        typeof skip.reason === 'string' &&
        typeof skip.message === 'string',
    )
  ) {
    const result = rust as unknown as DemandPlacementResult;
    // studPlacementOptions identifies the requested row by reference. Restore it after JSON transport.
    const demandKey = (row: DemandPlacementDemand) => JSON.stringify([
      row.groupId, row.demanderAccountId, row.claimedAt, row.version, row.eggGameId,
      row.nature, row.gender, row.body, row.voice,
    ]);
    const byDemand = new Map(input.demands.map(row => [demandKey(row), row]));
    const byCaptureId = new Map<string, OwnedPet>();
    for (const snapshot of input.snapshots) {
      for (const pet of snapshot.pets) {
        if (pet.captureId) byCaptureId.set(pet.captureId, pet);
      }
    }
    const rebindParent = (parent: DemandPlacementParent): DemandPlacementParent => {
      const original = parent.pet?.captureId ? byCaptureId.get(parent.pet.captureId) : undefined;
      return original ? { ...parent, pet: original } : parent;
    };
    const rebindOption = (option: DemandPlacementOption): DemandPlacementOption => ({
      ...option,
      mother: rebindParent(option.mother),
      father: rebindParent(option.father),
    });
    return {
      ...result,
      accounts: result.accounts.map((account) => ({
        ...account,
        placements: account.placements.map((placement) => ({
          ...placement,
          demand: byDemand.get(demandKey(placement.demand)) ?? placement.demand,
          mother: rebindParent(placement.mother),
          father: rebindParent(placement.father),
          options: placement.options.map(rebindOption),
        })),
      })),
    };
  }
  throw new RocoBridgeError('BuildDemandPlacements', 'invalid-result');
}

/** 种公需求「我能用哪颗蛋接」的一个选项（与上窝共用同一套分配口径）。 */
export interface StudPlacementOption {
  eggGameId: number;
  name: string;
  groupIds: number[];
  /** 命中需求的整体概率 = 性格概率 × 性别概率（挑性别 50%）。 */
  chance: number;
  natureChance: number;
  greenNest: boolean;
  motherPet: PetMatch;
  malePet: PetMatch;
}

/**
 * 小组页「用这颗」的候选（R2-8-N01 / N02，2026-11-01 拍板 A1）。
 *
 * 不再自己另算一套「我能孵的蛋」，而是直接把这条单交给 `buildDemandPlacements`：
 * 与家园「接单上窝」同一个函数、同一套窝位与学院规则，所以小组页选中的组合回到上窝一定排得上。
 * `alongside` 传「我承接的其它未完成需求」，让窝位 / 学院占用按真实情况一起算。
 *
 * 结果只保留最高概率档（N02）：有 50% 的组合就不列 30%；全是低档时才在同档里列其它组合。
 * 同一颗蛋配不同公是**不同组合**，都要列出来（2026-11-01 用户口径：所有种公 × 母本）。
 */
export function studPlacementOptions(
  snapshots: readonly AccountSnapshot[],
  demand: DemandPlacementDemand,
  species: readonly SpeciesEntry[],
  alongside: readonly DemandPlacementDemand[] = [],
): StudPlacementOption[] {
  if (demand.eggGameId >= 0) return [];
  const eggOfGameId = new Map<number, number>();
  const speciesByGameId = new Map<number, SpeciesEntry>();
  for (const entry of species) {
    speciesByGameId.set(entry.gameId, entry);
    if (entry.eggGameId != null && entry.eggGameId > 0) {
      eggOfGameId.set(entry.gameId, entry.eggGameId);
    }
  }

  const result = buildDemandPlacements({ demands: [...alongside, demand], snapshots, species });
  const snapshotByKey = new Map(snapshots.map((snapshot) => [accountKeyOf(snapshot), snapshot]));
  const genderFactor = demand.gender ? 0.5 : 1;
  /** 一对亲本一个候选：同一颗蛋的不同种公不再被合并掉。 */
  const best = new Map<string, StudPlacementOption>();
  for (const account of result.accounts) {
    const owner = snapshotByKey.get(account.accountKey);
    if (!owner) continue;
    for (const placement of account.placements) {
      if (placement.demand !== demand) continue;
      for (const option of placement.options) {
        const eggGameId = eggOfGameId.get(option.mother.pet.gameId) ?? option.mother.pet.gameId;
        const entry = speciesByGameId.get(eggGameId);
        if (!entry) continue;
        const chance = option.natureChance * genderFactor;
        const key = `${option.mother.pet.captureId ?? option.mother.pet.gameId}|${
          option.father.pet.captureId ?? option.father.pet.gameId
        }`;
        const previous = best.get(key);
        if (previous && previous.chance >= chance) continue;
        best.set(key, {
          eggGameId,
          name: entry.name,
          groupIds: (entry.eggGroups ?? []).filter(isBreedableGroup),
          chance,
          natureChance: option.natureChance,
          greenNest: option.tier === 'academy',
          motherPet: { snapshot: owner, pet: option.mother.pet },
          malePet: { snapshot: owner, pet: option.father.pet },
        });
      }
    }
  }

  const options = [...best.values()].sort(
    (a, b) =>
      b.chance - a.chance ||
      Number(b.greenNest) - Number(a.greenNest) ||
      Number(b.groupIds.length >= 2) - Number(a.groupIds.length >= 2) ||
      a.eggGameId - b.eggGameId ||
      a.motherPet.pet.name.localeCompare(b.motherPet.pet.name) ||
      a.malePet.pet.name.localeCompare(b.malePet.pet.name),
  );
  const top = options[0]?.chance ?? -1;
  return options.filter((option) => Math.abs(option.chance - top) < 1e-9);
}
