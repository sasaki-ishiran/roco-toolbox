import type { OwnedPet, SpeciesEntry } from './types';

/**
 * 异色形态口径（2026-12-26 用户口径）：
 * - 首领形态（isLordEvolution 或 form=首领形态）不参与异色收集/配窝；
 * - 图鉴登记了 has_shiny 的地区形态、多形态（枯水期 / 储水时 / 磨损 / 上弦 / 下弦 /
 *   两只海葵 / 单只海葵 / 柠檬鲨 / 虎纹鲨 等）都是各自独立的异色形态，必须保留；
 * - 不同形态各算各的：不能用「磨损的样子」顶替「本来的样子」的目标。
 */
export function isLordShinyForm(
  species: { form?: string | null; isLordEvolution?: boolean },
): boolean {
  if (species.isLordEvolution === true) return true;
  return (species.form ?? '').trim() === '首领形态';
}

/** 是否为可参与异色收集的形态（非首领形态）。 */
export function isTrueShinyForm(
  species: { form?: string | null; isLordEvolution?: boolean },
): boolean {
  return !isLordShinyForm(species);
}

/**
 * 图鉴是否登记了可异色形态。
 * catalog 的 species 会从 data/pets.json 的 has_shiny 补齐布尔值；
 * 旧测试夹具/未接数据的调用方没有 hasShiny 字段时按「未知但允许」兜底。
 */
export function isShinyCapableSpecies(
  species: Pick<SpeciesEntry, 'hasShiny' | 'form' | 'isLordEvolution'>,
): boolean {
  return species.hasShiny !== false && !isLordShinyForm(species);
}

/** 个体是否异色：本身是异色，且所属形态登记为可异色（地区/多形态各自合法）。 */
export function isTrueShinyPet(
  pet: Pick<OwnedPet, 'gameId' | 'isShiny'>,
  speciesByGameId: ReadonlyMap<
    number,
    Pick<SpeciesEntry, 'hasShiny' | 'form' | 'isLordEvolution'>
  >,
): boolean {
  if (!pet.isShiny) return false;
  const entry = speciesByGameId.get(pet.gameId);
  // 图鉴里查不到该物种（旧夹具/未收录新宠）时无法判断形态，按宠物自身异色标记兜底。
  return entry == null ? true : isShinyCapableSpecies(entry);
}

/**
 * 异色形态链键：同一颗蛋 + 同一条进化链 = 同一个异色形态目标。
 * 海盔虫（本来的样子）与海盔虫（磨损的样子）蛋相同但 evolutionId 不同 → 两条链、各算各的；
 * 地鼠（枯水期）的 3020/3021/3022 共用 evolutionId → 同一条链。
 * 没有蛋归属的形态（如陪伴阿布的样子）不是孵蛋目标，返回 null。
 */
export function shinyLineageKey(
  entry: Pick<SpeciesEntry, 'gameId' | 'eggGameId' | 'evolutionId' | 'key'> | undefined,
): string | null {
  if (entry == null || entry.eggGameId == null) return null;
  return `${entry.eggGameId}:${entry.evolutionId ?? entry.key ?? entry.gameId}`;
}

/** 精灵个体所属的异色形态链键。 */
export function shinyLineageOfPet(
  pet: Pick<OwnedPet, 'gameId'>,
  speciesByGameId: ReadonlyMap<number, Pick<SpeciesEntry, 'gameId' | 'eggGameId' | 'evolutionId' | 'key'>>,
): string | null {
  return shinyLineageKey(speciesByGameId.get(pet.gameId));
}
