import type { SpeciesEntry } from './types';

/**
 * 把图鉴物种按「同进化链（evolutionId）或同蛋家族（eggGameId）」聚合。
 *
 * 部分分支/多形态进化链（如加油海葵 / 加油蟹两只海葵 / 加油蟹单只海葵）共享同一个
 * `eggGameId`，但各自带不同的 `evolutionId`；只按 `evolutionId` 分组会把这些同族形态拆散。
 * 这里用并查集把两种情况合并成同一个搜索家族，供背包搜索与图鉴搜索共用。
 */
export function groupSpeciesFamilies(catalogSpecies: readonly SpeciesEntry[]): SpeciesEntry[][] {
  const parent = catalogSpecies.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root];
    let current = index;
    while (parent[current] !== current) {
      const next = parent[current];
      parent[current] = root;
      current = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };

  const firstByEvolution = new Map<string, number>();
  const firstByEgg = new Map<number, number>();
  const firstByGameId = new Map<number, number>();

  catalogSpecies.forEach((entry, index) => {
    if (entry.evolutionId) {
      const existing = firstByEvolution.get(entry.evolutionId);
      if (existing === undefined) firstByEvolution.set(entry.evolutionId, index);
      else union(existing, index);
    }
    if (entry.eggGameId != null) {
      const existing = firstByEgg.get(entry.eggGameId);
      if (existing === undefined) firstByEgg.set(entry.eggGameId, index);
      else union(existing, index);
    }
    if (!firstByGameId.has(entry.gameId)) firstByGameId.set(entry.gameId, index);
  });

  catalogSpecies.forEach((entry, index) => {
    if (entry.eggGameId == null) return;
    const eggSpeciesIndex = firstByGameId.get(entry.eggGameId);
    if (eggSpeciesIndex !== undefined) union(index, eggSpeciesIndex);
  });

  const families = new Map<number, SpeciesEntry[]>();
  catalogSpecies.forEach((entry, index) => {
    const root = find(index);
    const family = families.get(root);
    if (family) family.push(entry);
    else families.set(root, [entry]);
  });
  return [...families.values()];
}
