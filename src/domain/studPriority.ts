import type { SpeciesEntry } from './types';
import { isBreedableGroup } from './eggs';
import { speciesDisplayName } from './speciesName';

/**
 * 种公优先推荐清单（用户 2026-12-26 给定）：
 * 7 只双蛋组「桥接种公」恰好覆盖全部 14 个可孵蛋组，种公缺口优先按这个顺序推荐。
 */
export const PRIORITY_STUD_IDS = [3814, 3386, 3678, 3044, 3183, 3593, 3367] as const;

const RANK_BY_ID = new Map<number, number>(PRIORITY_STUD_IDS.map((id, index) => [id, index]));

/** 越小越优先；不在清单里返回 Number.MAX_SAFE_INTEGER。 */
export function priorityStudRank(gameId: number): number {
  return RANK_BY_ID.get(gameId) ?? Number.MAX_SAFE_INTEGER;
}

export interface PriorityStud {
  entry: SpeciesEntry;
  gameId: number;
  displayName: string;
  /** 该物种可孵的真实蛋组（2..15）。 */
  groups: number[];
  groupLabels: string[];
}

/** 按清单顺序返回这些物种及其蛋组；species 缺某只时跳过。 */
export function buildPriorityStuds(
  speciesList: readonly SpeciesEntry[],
  eggGroupNames: Record<number, string> = {},
): PriorityStud[] {
  const byId = new Map<number, SpeciesEntry>();
  for (const entry of speciesList) byId.set(entry.gameId, entry);
  const result: PriorityStud[] = [];
  for (const id of PRIORITY_STUD_IDS) {
    const entry = byId.get(id);
    if (!entry) continue;
    const groups = (entry.eggGroups ?? []).filter(isBreedableGroup);
    result.push({
      entry,
      gameId: entry.gameId,
      displayName: speciesDisplayName(entry, entry.name),
      groups,
      groupLabels: groups.map((groupId) => eggGroupNames[groupId] ?? `${groupId}组`),
    });
  }
  return result;
}
