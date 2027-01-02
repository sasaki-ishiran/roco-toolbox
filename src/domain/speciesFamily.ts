import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge.js';
import type { SpeciesEntry } from './types';

/**
 * 把图鉴物种按「同进化链（evolutionId）或同蛋家族（eggGameId）」聚合。
 *
 * 部分分支/多形态进化链（如加油海葵 / 加油蟹两只海葵 / 加油蟹单只海葵）共享同一个
 * `eggGameId`，但各自带不同的 `evolutionId`；只按 `evolutionId` 分组会把这些同族形态拆散。
 * 这里用并查集把两种情况合并成同一个搜索家族，供背包搜索与图鉴搜索共用。
 */
export function groupSpeciesFamilies(catalogSpecies: readonly SpeciesEntry[]): SpeciesEntry[][] {
  const families = invokeOrThrow('groupSpeciesFamilies', [catalogSpecies]);
  if (
    !Array.isArray(families)
    || families.some(
      (family) =>
        !Array.isArray(family)
        || family.some((entry) => typeof entry !== 'object' || entry === null || Array.isArray(entry)),
    )
  ) throw new RocoBridgeError('groupSpeciesFamilies', 'invalid-result');
  return families as SpeciesEntry[][];
}
