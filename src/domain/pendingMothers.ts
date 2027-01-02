import { breedingBodyGradeOf } from '../shared/bodySize.js';
import { isBreedableGroup } from './eggs';
import type { OwnedPet, SpeciesEntry } from './types';

/**
 * 家园配窝卡 → 母本详情悬浮窗的「待补母本」（2026-12-05 用户口径）。
 *
 * 方向（2026-12-05 确认）：**当前号 → 别的号**。
 * - 来源是当前号手上已有的母本（能配这张卡的种公、子代达标）；
 * - 目标 = 别的号里缺这颗蛋母本的号（`targets`）；一个号都不缺就不列；
 * - 只算「当前号 → 别的号」，其他号之间互传不属于范围；
 * - 母本性格必须是该蛋的推荐性格（种公不一定是，靠母本补）；
 *   **不要求和种公同性格**：不同但都是推荐性格也算数；
 * - 子代要达得到当前配窝卡水平：声音 = (母 + 公)/2 向零取整 ≥ 卡头 dB；
 *   体型按母本达标口径（奖牌优先，没奖牌时身高 100% / 0% 等效）。
 */
export interface PendingMother {
  /** 真实母本个体（当前号的，带个体数据） */
  pet: OwnedPet;
  /** 这颗蛋（与种公共享蛋组的那颗） */
  eggGameId: number;
  /** 她与种公共享的可孵蛋组 */
  groupIds: number[];
  /** 需要这颗蛋母本的别的号（传给谁） */
  targets: string[];
}

export interface PendingMotherInput {
  /** 配窝卡上种公的 gameId（多只时取蛋组并集） */
  studGameIds: readonly (number | null | undefined)[];
  /** 种公的分贝（与 `studGameIds` 一一对应，用来算子代声音） */
  studVoiceDbs?: readonly (number | null | undefined)[];
  /** 种公的性格（与 `studGameIds` 对应）：也必须在这颗蛋的推荐性格里 */
  studNatures?: readonly (string | null | undefined)[];
  /** 当前配窝卡卡头的子代平均分贝；null = 不筛声音 */
  targetVoiceDb?: number | null;
  /** 当前配窝卡母本的体型档（大块头 / 小不点）；'' = 不筛体型 */
  targetBody?: string;
  /** 当前号名字（「我这边」，也是来源号） */
  currentAccount: string;
  /** **当前号**背包（母本来源） */
  currentPets: readonly OwnedPet[];
  /** **全账号**背包（用来判断别的号缺不缺这颗蛋） */
  allPets: readonly OwnedPet[];
  /** 图鉴索引 */
  speciesByGameId: ReadonlyMap<number, SpeciesEntry>;
}

export function pendingMothersForStuds({
  studGameIds,
  studVoiceDbs = [],
  studNatures = [],
  targetVoiceDb = null,
  targetBody = '',
  currentAccount,
  currentPets,
  allPets,
  speciesByGameId,
}: PendingMotherInput): PendingMother[] {
  const studGroups = new Set<number>();
  for (const gameId of studGameIds) {
    if (gameId == null) continue;
    for (const groupId of speciesByGameId.get(gameId)?.eggGroups ?? []) {
      if (isBreedableGroup(groupId)) studGroups.add(groupId);
    }
  }
  if (studGroups.size === 0) return [];

  const fatherVoices = studVoiceDbs.filter(
    (voice): voice is number => typeof voice === 'number' && Number.isFinite(voice),
  );

  // 该蛋的推荐性格（蛋覆盖优先，退回 PVP 推荐）：母本必须是推荐性格（2026-12-05）
  const recommendedNaturesOf = (eggGameId: number): readonly string[] => {
    const egg = speciesByGameId.get(eggGameId);
    if (!egg) return [];
    if (egg.eggRecommendedNatures && egg.eggRecommendedNatures.length > 0) {
      return egg.eggRecommendedNatures;
    }
    return egg.recommendedNatures ?? [];
  };

  // 每个号已经有母本的蛋：只有缺这颗蛋的号才需要传
  const motherEggsByAccount = new Map<string, Set<number>>();
  for (const pet of allPets) {
    if (pet.gender !== '母') continue;
    const eggGameId = speciesByGameId.get(pet.gameId)?.eggGameId;
    if (eggGameId == null) continue;
    const eggs = motherEggsByAccount.get(pet.account) ?? new Set<number>();
    eggs.add(eggGameId);
    motherEggsByAccount.set(pet.account, eggs);
  }
  const otherAccounts = [...new Set(allPets.map((pet) => pet.account))].filter(
    (account) => account !== currentAccount,
  );

  const result: PendingMother[] = [];
  const usedEggs = new Set<number>();
  for (const pet of currentPets) {
    if (pet.gender !== '母') continue;
    const species = speciesByGameId.get(pet.gameId);
    const eggGameId = species?.eggGameId;
    if (eggGameId == null) continue;
    // 一颗蛋只列一只（当前号手上同蛋多只时取第一只）
    if (usedEggs.has(eggGameId)) continue;

    const sharedGroupIds = (species?.eggGroups ?? []).filter(
      (groupId) => isBreedableGroup(groupId) && studGroups.has(groupId),
    );
    if (sharedGroupIds.length === 0) continue;

    // 子代体型：按母本达标口径（奖牌优先，没有奖牌时身高 100% / 0% 等效）
    if (targetBody && breedingBodyGradeOf(pet) !== targetBody) continue;

    // 种公、母本都必须是**这颗蛋**的推荐性格（不要求两者相同）
    const recommendedNatures = recommendedNaturesOf(eggGameId);
    if (recommendedNatures.length > 0) {
      if (!recommendedNatures.includes(pet.nature)) continue;
      const studNatureList = studNatures.filter(
        (nature): nature is string => typeof nature === 'string' && nature.length > 0,
      );
      if (studNatureList.length > 0 && !studNatureList.every((nature) => recommendedNatures.includes(nature))) {
        continue;
      }
    }

    // 子代声音：(母 + 公) / 2 向零取整，要达得到当前配窝卡的水平
    if (targetVoiceDb != null && fatherVoices.length > 0) {
      const motherVoiceDb = pet.voiceDb;
      if (motherVoiceDb == null) continue;
      const bestChildVoice = Math.max(
        ...fatherVoices.map((voice) => Math.trunc((voice + motherVoiceDb) / 2)),
      );
      if (bestChildVoice < targetVoiceDb) continue;
    }

    // 别的号里缺这颗蛋母本的才有传递对象；没有就不列
    const targets = otherAccounts.filter(
      (account) => !(motherEggsByAccount.get(account)?.has(eggGameId) ?? false),
    );
    if (targets.length === 0) continue;

    usedEggs.add(eggGameId);
    result.push({ pet, eggGameId, groupIds: sharedGroupIds, targets });
  }
  return result;
}
