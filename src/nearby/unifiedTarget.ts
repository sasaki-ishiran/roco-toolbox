import {
  battleTargetAllows,
  battleTargetHit,
  bodyKindsOf,
  isBattleTargetEmpty,
  type BattleTarget,
} from '../collector/battleTargetStore';
import type { LiveNearbyPet, SeasonEncounter } from '../collector/captureProgress';
import { nearbyTargetAllows } from './nearbyTargetStore';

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

export function hasUnifiedTarget(
  targets: readonly number[],
  target: BattleTarget,
): boolean {
  return targets.length > 0 || !isBattleTargetEmpty(target);
}

/** 附近精灵是否命中统一提醒目标。 */
export function nearbyPetHitsUnifiedTarget(
  pet: LiveNearbyPet,
  targets: readonly number[],
  target: BattleTarget,
): boolean {
  const speciesSet = targets.length > 0;
  const attributesSet = !isBattleTargetEmpty(target);
  if (!speciesSet && !attributesSet) return false;
  if (speciesSet && !nearbyTargetAllows(targets, pet)) return false;
  if (attributesSet && !battleTargetAllows(target, {
    nature: pet.nature || null,
    gender: pet.gender || null,
    voiceDb: pet.voiceDb ?? null,
    bodyKinds: bodyKindsOf(pet.kinds),
  })) return false;
  return true;
}

/** 赛季奇遇守卫是否命中统一提醒目标。 */
export function encounterHitsUnifiedTarget(
  encounter: SeasonEncounter | null | undefined,
  targets: readonly number[],
  target: BattleTarget,
): boolean {
  if (!encounter) return false;
  const speciesSet = targets.length > 0;
  const attributesSet = !isBattleTargetEmpty(target);
  if (!speciesSet && !attributesSet) return false;
  if (speciesSet) {
    if (encounter.rewardPetId == null || !targets.includes(encounter.rewardPetId)) return false;
  }
  if (attributesSet && !battleTargetHit(target, encounter)) return false;
  return true;
}
