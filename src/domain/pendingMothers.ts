import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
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
  const rust = invokeOrThrow('PendingMothersForStuds', [{
    studGameIds,
    studVoiceDbs,
    studNatures,
    targetVoiceDb,
    targetBody,
    currentAccount,
    // Rust OwnedPet.voice_db 为 f64；缺声音字段时归一为 0，再按下方原字段口径剔除
    currentPets: currentPets.map((pet) => (pet.voiceDb == null ? { ...pet, voiceDb: 0 } : pet)),
    allPets: allPets.map((pet) => (pet.voiceDb == null ? { ...pet, voiceDb: 0 } : pet)),
    species: [...speciesByGameId.values()],
  }]);
  if (
    Array.isArray(rust) &&
    rust.every((item) =>
      typeof item === 'object' && item !== null &&
      typeof (item as PendingMother).eggGameId === 'number' &&
      Array.isArray((item as PendingMother).groupIds) &&
      Array.isArray((item as PendingMother).targets) &&
      typeof (item as PendingMother).pet === 'object' &&
      (item as PendingMother).pet !== null &&
      typeof (item as PendingMother).pet.gameId === 'number',
    )
  ) {
    const items = rust as PendingMother[];
    const byCaptureId = new Map<string, OwnedPet>();
    for (const pet of currentPets) {
      if (pet.captureId) byCaptureId.set(pet.captureId, pet);
    }
    const fatherVoices = studVoiceDbs.filter(
      (voice): voice is number => typeof voice === 'number' && Number.isFinite(voice),
    );
    return items.map((item) => {
      const original = item.pet.captureId ? byCaptureId.get(item.pet.captureId) : undefined;
      return original ? { ...item, pet: original } : item;
    }).filter((item) => (
      // test 独有校验（2026-12-15）：筛声音时母本缺 voiceDb 不能按 0 参与计算
      targetVoiceDb == null || fatherVoices.length === 0 || item.pet.voiceDb != null
    ));
  }
  throw new RocoBridgeError('PendingMothersForStuds', 'invalid-result');
}
