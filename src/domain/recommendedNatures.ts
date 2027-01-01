import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import type { SpeciesEntry } from './types';

/**
 * 推荐性格（2026-10-25 母本口径）。
 *
 * 数据来源两级：
 * 1. 图鉴的 PVP 推荐（`SpeciesEntry.recommendedNatures`，来自 wiki 的 PVP 参考表）；
 * 2. 图鉴没有收录的物种（S4 新精灵等）按**种族值兜底**（`fallbackNature`，2026-10-04 就有，
 *    此前只用于种公推荐，母本这边一直没接）。
 *
 * 用户/组长按「蛋」覆盖：键是蛋的 gameId（`SpeciesEntry.eggGameId`），值是该蛋的推荐性格。
 * 覆盖为空 / 没覆盖 = 用默认。
 */
export type NatureOverrides = Record<string, string[]>;

/** 覆盖表的 localStorage 键（本机 + 云同步偏好键，见 `api/sync.ts`） */
export const NATURE_OVERRIDES_KEY = 'roco.natureOverrides';
/** 覆盖表最后一次在本机修改的时间（毫秒），云同步按它判断哪边更新 */
export const NATURE_OVERRIDES_UPDATED_AT_KEY = 'roco.natureOverridesUpdatedAt';

const eggKey = (eggGameId: number): string => String(eggGameId);

/**
 * 一颗蛋的默认推荐性格：
 * 1. 用图鉴烘焙好的 `eggRecommendedNatures`（按进化分支最终形态汇总，2026-10-25）；
 * 2. 没有烘焙值 → 取进化链最高形态的 PVP 推荐（排除首领形态，与 `chainTopNaturesByGameId` 同口径）；
 * 3. 仍没有 → 按种族值兜底，最后空。
 */
export function defaultEggNatures(
  species: readonly SpeciesEntry[],
  eggGameId: number,
): string[] {
  const result = invokeOrThrow('defaultEggNatures', [eggNatureChain(species, eggGameId), eggGameId]);
  if (Array.isArray(result) && result.every(item => typeof item === 'string')) return result;
  throw new RocoBridgeError('defaultEggNatures', 'invalid-result');
}

/** 一颗蛋当前的推荐性格：用户覆盖优先，否则默认。 */
export function eggNatures(
  species: readonly SpeciesEntry[],
  eggGameId: number,
  overrides?: NatureOverrides,
): string[] {
  const override = overrides?.[eggKey(eggGameId)];
  const result = invokeOrThrow('eggNatures', [
      override?.length ? [] : eggNatureChain(species, eggGameId), eggGameId,
      override ? { [eggGameId]: override } : {},
    ]);
  if (Array.isArray(result) && result.every(item => typeof item === 'string')) return result;
  throw new RocoBridgeError('eggNatures', 'invalid-result');
}

/**
 * 生成「物种 gameId → 推荐性格」的解析器（内部按蛋缓存）。
 * 母本达标判定按精灵自己的物种查，同一颗蛋的所有形态共用一份。
 */
export function createNaturesResolver(input: {
  species: readonly SpeciesEntry[];
  overrides?: NatureOverrides;
}): (speciesGameId: number) => string[] {
  const byGameId = new Map(input.species.map((entry) => [entry.gameId, entry]));
  const cache = new Map<number, string[]>();
  return (gameId) => {
    const cached = cache.get(gameId);
    if (cached) return cached;
    const eggGameId = byGameId.get(gameId)?.eggGameId;
    const result = eggGameId == null ? [] : eggNatures(input.species, eggGameId, input.overrides);
    cache.set(gameId, result);
    return result;
  };
}

/** 覆盖表里实际生效的部分（空数组视为未覆盖）。 */
export function activeNatureOverrides(overrides: NatureOverrides | undefined): NatureOverrides {
  const result = invokeOrThrow('activeNatureOverrides', [overrides]);
  if (
    result &&
    typeof result === 'object' &&
    !Array.isArray(result) &&
    !('unsupported' in result)
  ) return result as NatureOverrides;
  throw new RocoBridgeError('activeNatureOverrides', 'invalid-result');
}

// Avoid serializing the whole catalog for each egg in the resolver.
function eggNatureChain(species: readonly SpeciesEntry[], id: number) {
  const base = species.find((entry) => entry.gameId === id);
  if (!base) return [];
  const chain = base.evolutionId && !base.eggRecommendedNatures?.length
    ? species.filter((entry) => entry.evolutionId === base.evolutionId) : [base];
  return chain.map(({ gameId, evolutionId, stage, form, isLordEvolution, stats, recommendedNatures, eggRecommendedNatures }) =>
    ({ gameId, evolutionId, stage, form, isLordEvolution, stats, recommendedNatures, eggRecommendedNatures }));
}
