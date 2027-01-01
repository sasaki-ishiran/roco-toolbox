/**
 * 异色形态口径（Rust 域实现，经 rustBridge 调用）。
 *
 * 去 TS 兼容（P1，T-20270101-01）：所有计算走 Rust 桥，无 TS 回退。
 * - `invokeOrThrow` 是唯一桥入口：桥不可用 → RocoBridgeError(op, 'bridge-unavailable')；
 *   桥判不支持（undefined / 显式 { unsupported: true }）→ 'unsupported'；桥自身抛错原样传播。
 * - 结果形状由本模块按各 op 语义校验，不符 → RocoBridgeError(op, 'invalid-result')；
 *   shinyLineageKey / shinyLineageOfPet 的合法结果为 string | null（null 原样返回，按 result === null 判定）。
 * - 入参按普通 JSON 序列化传给 Rust：form 先 trim；lineageInput 仍按原口径整形（key 缺省回退到 gameId 字符串）。
 *
 * 口径（2026-12-26 用户口径）：
 * - 首领形态（isLordEvolution 或 form=首领形态）不参与异色收集/配窝；
 * - 图鉴登记了 has_shiny 的地区形态、多形态（枯水期 / 储水时 / 磨损 / 上弦 / 下弦 /
 *   两只海葵 / 单只海葵 / 柠檬鲨 / 虎纹鲨 等）都是各自独立的异色形态，必须保留；
 * - 不同形态各算各的：不能用「磨损的样子」顶替「本来的样子」的目标。
 */
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import type { OwnedPet, SpeciesEntry } from './types';

export function isLordShinyForm(
  species: { form?: string | null; isLordEvolution?: boolean },
): boolean {
  const result = invokeOrThrow('isLordShinyForm', [
    { form: species.form?.trim(), isLordEvolution: species.isLordEvolution },
  ]);
  if (typeof result !== 'boolean') throw new RocoBridgeError('isLordShinyForm', 'invalid-result');
  return result;
}

/** 是否为可参与异色收集的形态（非首领形态）。 */
export function isTrueShinyForm(
  species: { form?: string | null; isLordEvolution?: boolean },
): boolean {
  const result = invokeOrThrow('isTrueShinyForm', [
    { form: species.form?.trim(), isLordEvolution: species.isLordEvolution },
  ]);
  if (typeof result !== 'boolean') throw new RocoBridgeError('isTrueShinyForm', 'invalid-result');
  return result;
}

/**
 * 图鉴是否登记了可异色形态。
 * hasShiny 缺省（旧夹具 / 未接数据的调用方）时的「未知但允许」口径由 Rust 侧处理。
 */
export function isShinyCapableSpecies(
  species: Pick<SpeciesEntry, 'hasShiny' | 'form' | 'isLordEvolution'>,
): boolean {
  const result = invokeOrThrow('isShinyCapableSpecies', [
    { hasShiny: species.hasShiny, form: species.form?.trim(), isLordEvolution: species.isLordEvolution },
  ]);
  if (typeof result !== 'boolean') throw new RocoBridgeError('isShinyCapableSpecies', 'invalid-result');
  return result;
}

/**
 * 个体是否异色：本身是异色，且所属形态登记为可异色（地区/多形态各自合法）。
 * 仅当宠物自身 isShiny 为真时才去图鉴取 entry；传参形状与 trim 口径保持不变。
 */
export function isTrueShinyPet(
  pet: Pick<OwnedPet, 'gameId' | 'isShiny'>,
  speciesByGameId: ReadonlyMap<
    number,
    Pick<SpeciesEntry, 'hasShiny' | 'form' | 'isLordEvolution'>
  >,
): boolean {
  const isShiny = Boolean(pet.isShiny);
  const entry = isShiny ? speciesByGameId.get(pet.gameId) : undefined;
  const result = invokeOrThrow('isTrueShinyPet', [
    { gameId: pet.gameId, isShiny },
    entry && { hasShiny: entry.hasShiny, form: entry.form?.trim(), isLordEvolution: entry.isLordEvolution },
  ]);
  if (typeof result !== 'boolean') throw new RocoBridgeError('isTrueShinyPet', 'invalid-result');
  return result;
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
  const result = invokeOrThrow('shinyLineageKey', [lineageInput(entry)]);
  if (result === null || typeof result === 'string') return result;
  throw new RocoBridgeError('shinyLineageKey', 'invalid-result');
}

/** 精灵个体所属的异色形态链键。 */
export function shinyLineageOfPet(
  pet: Pick<OwnedPet, 'gameId'>,
  speciesByGameId: ReadonlyMap<number, Pick<SpeciesEntry, 'gameId' | 'eggGameId' | 'evolutionId' | 'key'>>,
): string | null {
  const entry = speciesByGameId.get(pet.gameId);
  const result = invokeOrThrow('shinyLineageOfPet', [lineageInput(entry)]);
  if (result === null || typeof result === 'string') return result;
  throw new RocoBridgeError('shinyLineageOfPet', 'invalid-result');
}

function lineageInput(entry: Parameters<typeof shinyLineageKey>[0]) {
  return entry && { eggGameId: entry.eggGameId, key: entry.key ?? String(entry.gameId), evolutionId: entry.evolutionId };
}
