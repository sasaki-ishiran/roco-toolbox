import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import type { NestPlan } from './nestPlan';
import type { OwnedPet, SpeciesEntry } from './types';
import type { TargetGrade } from './petFilters';
import { priorityStudRank } from './studPriority';
import { isTrueShinyPet } from './shinyIdentity';

/**
 * 种公缺口格的候选种公（2026-11-19 用户口径）。
 *
 * 格子里的性格已经锁定，所以这里不再按性格排序：只回答「这一格能拿谁当种公、怎么拿到」。
 * - 本号可配：本号的配窝方案里已经有补这一格的线（父本就在本号）；
 * - 跨号 · 账号：别的号方案里有这一格，蛋传过来孵；
 * - 只能求助：谁都没排上这一格。
 *
 * 权重（悬浮窗默认展示谁、列表怎么排）：
 * 能配 > 能跨号传 > 只能求助，再看能覆盖几个真实蛋组、手里有几只同种公。
 * 性格不参与权重——格子上已经定了。
 */
export interface StudGapCell {
  groupId: number;
  natureName: string;
  grade: TargetGrade;
}

export interface StudCandidate {
  gameId: number;
  name: string;
  /** 这只公占的可孵蛋组（真实组名由界面查 eggGroupNames） */
  groupIds: number[];
  /** 手里这只精灵的公有几只（跨号时含别的号） */
  males: number;
  route: 'self' | 'transfer' | 'none';
  /** 跨号时哪个号能传 */
  sourceAccount?: string;
  /** 这一格的概率（性格概率 × 出公比例拿不到时按性格概率） */
  chance: number;
  /** 选中后写回种公阵列的稳定键；找不到对应背包个体时为 null */
  petKey: string | null;
  /** 卡片展示用（与配窝卡同源） */
  voiceDb: number | null;
  medalBody: string | null;
  weightPercent: number | null;
  weight: number;
  /** 候选种公是否异色（头像走异色立绘） */
  isShiny?: boolean;
}

export interface StudCandidatesInput {
  cell: StudGapCell;
  plans: readonly NestPlan[];
  /** 当前选中的号（不在这个列表里的号算「跨号」） */
  accounts: readonly string[];
  owned: readonly OwnedPet[];
  species: readonly SpeciesEntry[];
}

export function buildStudCandidates({
  cell,
  plans,
  accounts,
  owned,
  species,
}: StudCandidatesInput): StudCandidate[] {
  const ids = new Set<number>();
  const pairings = plans.flatMap((plan) =>
    plan.pairings.map(({ groupIds, grade, natureName, natureChance, father }) => {
      const { gameId, name, key, voiceDb, medalBody, weightPercent } = father;
      ids.add(gameId);
      const [account, rawIndex] = key.split('#');
      return {
        account: plan.account, groupIds, grade, natureName, natureChance,
        gameId, name, voiceDb, medalBody, weightPercent,
        key: account + '#' + Number(rawIndex),
      };
    }),
  );
  const candidates = invokeOrThrow('buildStudCandidates', [{
    cell: { grade: cell.grade, natureName: cell.natureName, groupId: cell.groupId },
    pairings, accounts,
    owned: owned.map(({ gameId, account, gender, captureId, isShiny }) =>
      ({ gameId, account, gender, captureId, isShiny: isShiny === true })),
    species: species.filter(({ gameId }) => ids.has(gameId))
      .map(({ gameId, name, form, officialName, eggGroups }) =>
        ({ gameId, name, form, officialName, eggGroups: eggGroups ?? [] })),
  }]) as StudCandidate[] | null;
  if (Array.isArray(candidates)) {
    // 2026-12-28 test 增量：Rust 的 is_shiny_at 只看 pet.is_shiny，
    // 这里按 petKey 回查背包个体，复用 isTrueShinyPet 排除首领/未登记可异色形态。
    const speciesByGameId = new Map(species.map((entry) => [entry.gameId, entry]));
    const petByKey = new Map<string, OwnedPet>();
    owned.forEach((pet, index) => {
      const key = pet.captureId
        ? `${pet.account}|${pet.captureId}`
        : `${pet.account}|${pet.gameId}|${index}`;
      if (!petByKey.has(key)) petByKey.set(key, pet);
    });
    for (const candidate of candidates) {
      candidate.sourceAccount ??= undefined;
      const pet = candidate.petKey ? petByKey.get(candidate.petKey) : undefined;
      if (pet) candidate.isShiny = isTrueShinyPet(pet, speciesByGameId);
    }
    return candidates.sort(compareCandidates);
  }
  throw new RocoBridgeError('buildStudCandidates', 'invalid-result');
}

const compareCandidates = (a: StudCandidate, b: StudCandidate): number =>
  priorityStudRank(a.gameId) - priorityStudRank(b.gameId) ||
  b.weight - a.weight ||
  a.name.localeCompare(b.name, 'zh-Hans-CN');
