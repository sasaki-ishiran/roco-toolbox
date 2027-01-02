import type { BattleTarget } from '../collector/battleTargetStore';
import type { LiveNearbyPet, SeasonEncounter } from '../collector/captureProgress';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

/**
 * 统一提醒目标（2027-01-01 二期）：
 *
 * 旧版把「跑图蹲守名单」（nearbyTargetStore）和「奇遇战斗属性条件」（battleTargetStore）
 * 拆成两套互不相干的设置。现在抽屉里只有一套「提醒目标」：
 * - 精灵名单：按图鉴 gameId 点名某几只精灵（原 nearbyTargetStore，原样兼容）；
 * - 属性条件：性格 / 性别 / 声音 / 体型，维度内多选取或、维度间按 any / all
 *   （原 battleTargetStore，原样兼容）。
 *
 * 两组都为空 → 没有设置提醒目标（保留原有的 ±100dB / 双牌稀有提醒，不算目标命中）。
 * 只设置其中一组 → 命中该组即算命中。
 * 两组都设置 → 两组都要命中（名单负责「哪几只」，属性负责「什么样的个体」）。
 *
 * 跑图附近精灵与赛季奇遇守卫共用这一份判定，设置页 / 列表高亮 / 通知 / 悬浮球都读它，
 * 不再各写一套近似规则；也不新建 store，老用户的本地配置原样继续生效。
 */

/**
 * 声音极端值判定（±100dB）：
 * 无论用户如何设置筛选范围、蹲守名单或属性提醒目标，±100dB 精灵都必须无条件触发强提醒。
 */
export function isExtremeVoice(voiceDb: number | null | undefined): boolean {
  return typeof voiceDb === 'number' && Number.isFinite(voiceDb) && Math.abs(voiceDb) >= 100;
}

export function hasUnifiedTarget(
  targets: readonly number[],
  target: BattleTarget,
): boolean {
  const result = invokeOrThrow('hasUnifiedTarget', [targets, target]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('hasUnifiedTarget', 'invalid-result');
}

// 与 Rust Source::Nearby 保持同一字段顺序，不传坐标、名称等展示数据。
function nearbyFacts(pet: LiveNearbyPet) {
  return [pet.petId, pet.nature, pet.gender, pet.voiceDb, pet.kinds] as const;
}

/** 返回与输入一一对应的命中结果，保留同物种不同个体的区别。 */
export function nearbyPetsHitUnifiedTarget(
  pets: readonly LiveNearbyPet[],
  targets: readonly number[],
  target: BattleTarget,
): boolean[] {
  const result = invokeOrThrow('nearbyPetsHitUnifiedTarget', [pets.map(nearbyFacts), targets, target]);
  if (!Array.isArray(result) || result.length !== pets.length) {
    throw new RocoBridgeError('nearbyPetsHitUnifiedTarget', 'invalid-result');
  }
  for (const hit of result) {
    if (typeof hit !== 'boolean') throw new RocoBridgeError('nearbyPetsHitUnifiedTarget', 'invalid-result');
  }
  return result;
}

/** 附近精灵是否命中统一提醒目标。 */
export function nearbyPetHitsUnifiedTarget(
  pet: LiveNearbyPet,
  targets: readonly number[],
  target: BattleTarget,
): boolean {
  const result = invokeOrThrow('nearbyPetHitsUnifiedTarget', [nearbyFacts(pet), targets, target]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('nearbyPetHitsUnifiedTarget', 'invalid-result');
}

/** 赛季奇遇守卫是否命中统一提醒目标。 */
export function encounterHitsUnifiedTarget(
  encounter: SeasonEncounter | null | undefined,
  targets: readonly number[],
  target: BattleTarget,
): boolean {
  const result = invokeOrThrow('encounterHitsUnifiedTarget', [encounter ?? null, targets, target]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('encounterHitsUnifiedTarget', 'invalid-result');
}
