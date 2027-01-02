import { type MotherGroup, type TargetGrade, type TargetMode } from './petFilters';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import type { OwnedPet } from './types';

/**
 * 「母本达标」的统一口径（2026-10-06 抽出）。
 *
 * 新版按所选体型 + 声音组合档位判断；缺少组合字段的旧数据仍按体型 / 声音维度解释。
 *
 * 之所以要抽到领域层：「看板 · 母本全收集」卡的分子与「我的精灵 · 母本」页的
 * 「已收集」必须是**同一口径**——此前看板卡按单一档位算、母本页按达标条件算，
 * 卡上显示「满分大婉 12/142」、点进去却是「已收集 60/142」，用户会以为工具算错。
 */
export type MotherVoice = '婉转声' | '+100' | '-100' | '粗嗓门';
export type MotherBody = '大块头' | '小不点';

export interface MotherCriteria {
  voices: MotherVoice[];
  bodies: MotherBody[];
  /** 精确组合选择；缺失时按旧版体型 / 声音条件解释，空数组表示没有选中组合。 */
  grades?: TargetGrade[];
  /** 计算 grades 时使用的全局档位模式，仅作为计算参数，不持久化。 */
  targetMode?: TargetMode;
  /**
   * 是否要求母本性格为「推荐性格」（2026-10-25）。个人页与小组同一开关：
   * 小组由组长在目标里开启，组员按组长那份推荐性格表判定。
   */
  recommendedNatures?: boolean;
}

export const MOTHER_VOICE_OPTIONS: MotherVoice[] = ['婉转声', '+100', '-100', '粗嗓门'];
export const MOTHER_BODY_OPTIONS: MotherBody[] = ['大块头', '小不点'];

/** 默认 = 大块头+小不点 × +100/-100（即原「任意满分 4 档」口径）。 */
export const DEFAULT_MOTHER_CRITERIA: MotherCriteria = {
  voices: ['+100', '-100'],
  bodies: ['大块头', '小不点'],
};

/** 每个目标模式可用的声音档（与母本页筛选选项一致）。 */
export const motherVoicesForMode = (mode: TargetMode): MotherVoice[] => {
  const result = invokeOrThrow('motherVoicesForMode', [mode]);
  if (Array.isArray(result)) return result;
  throw new RocoBridgeError('motherVoicesForMode', 'invalid-result');
};

/**
 * 该模式下的**有效**声音选择：把与当前模式无交集的选择换成该模式的全集
 * （与母本页「模式切换后重置为该模式默认全选」的行为对齐，避免两处口径不一致）。
 * 原始选择为空（用户主动清空）= 不限，仍然返回空。
 */
export const effectiveMotherVoices = (
  voices: MotherVoice[],
  mode: TargetMode,
): MotherVoice[] => {
  const result = invokeOrThrow('effectiveMotherVoices', [voices, mode]);
  if (Array.isArray(result)) return result;
  throw new RocoBridgeError('effectiveMotherVoices', 'invalid-result');
};

/** 声音数字是否命中某个声音选项（统一走 petFilters.matchesVoiceOption）。 */
export const matchesMotherVoice = (voiceDb: number, voices: readonly string[]): boolean => {
  const rust = invokeOrThrow('matchesMotherVoice', [voiceDb, voices]);
  if (typeof rust === 'boolean') return rust;
  throw new RocoBridgeError('matchesMotherVoice', 'invalid-result');
};

/**
 * 该精灵是否命中选中的体型。
 *
 * 口径与档位 / 种公完全一致（孵蛋口径）：奖牌优先；没有奖牌时，身高 100% / 0%
 * 分别等效大块头 / 小不点，不再要求体重阈值。奖牌拥有与展示仍按体重 98% / 2%。
 */
export function matchesMotherBody(pet: OwnedPet, bodies: readonly MotherBody[]): boolean {
  const rust = invokeOrThrow('matchesMotherBody', [pet, bodies]);
  if (typeof rust === 'boolean') return rust;
  throw new RocoBridgeError('matchesMotherBody', 'invalid-result');
}

/** 单只精灵是否是「达标母本」。`naturesOf` 只在要求推荐性格时才会被用到。 */
export function isQualifiedMother(
  pet: OwnedPet,
  criteria: MotherCriteria,
  naturesOf?: (gameId: number) => readonly string[],
  onlyMother = true,
): boolean {
  const naturesByGameId: Record<string, string[]> = {};
  if (criteria.recommendedNatures && naturesOf) {
    naturesByGameId[String(pet.gameId)] = [...(naturesOf(pet.gameId) ?? [])];
  }
  const rust = invokeOrThrow('IsQualifiedMother', [pet, criteria, naturesByGameId, onlyMother]);
  if (typeof rust === 'boolean') return rust;
  throw new RocoBridgeError('IsQualifiedMother', 'invalid-result');
}

/** 这条蛋（血脉）是否已收集 = 归属它的任意一只精灵是达标母本。 */
export function isChainCollected(
  group: MotherGroup,
  owned: OwnedPet[],
  criteria: MotherCriteria,
  naturesOf?: (gameId: number) => readonly string[],
  onlyMother = true,
): boolean {
  const naturesByGameId: Record<string, string[]> = {};
  if (criteria.recommendedNatures && naturesOf) {
    // 只预计算本条血脉成员实际会查的 gameId，避免无谓调用回调。
    const gameIds = new Set<number>();
    for (const index of group.memberIndexes) {
      const member = owned[index];
      if (member) gameIds.add(member.gameId);
    }
    for (const gameId of gameIds) {
      naturesByGameId[String(gameId)] = [...(naturesOf(gameId) ?? [])];
    }
  }
  // 桥的 MotherGroupWire.member_indexes 反序列化为 Vec<usize>，负下标会让整次调用失败；
  // 与 2026-12-28 口径一致：越界/负下标直接忽略，只把合法非负下标交给 Rust。
  const safeGroup: MotherGroup = {
    ...group,
    memberIndexes: group.memberIndexes.filter((index) => Number.isInteger(index) && index >= 0),
  };
  const rust = invokeOrThrow('IsChainCollected', [safeGroup, owned, criteria, naturesByGameId, onlyMother]);
  if (typeof rust === 'boolean') return rust;
  throw new RocoBridgeError('IsChainCollected', 'invalid-result');
}

/** 已收集的蛋数（看板卡与母本页共用这一个计数）。 */
export function countQualifiedMotherChains(
  groups: MotherGroup[],
  owned: OwnedPet[],
  criteria: MotherCriteria,
  naturesOf?: (gameId: number) => readonly string[],
  onlyMother = true,
): number {
  const safeGroups = groups.map((group) => ({
    ...group,
    memberIndexes: group.memberIndexes.filter((index) => Number.isInteger(index) && index >= 0),
  }));
  let reply = invokeOrThrow('countQualifiedMotherChains', [
    safeGroups,
    owned,
    criteria,
    null,
    onlyMother,
  ]) as number | { requests?: number[] } | undefined;
  const answers: string[][] = [];
  let guard = 0;
  while (reply && typeof reply === 'object' && Array.isArray(reply.requests) && reply.requests.length > 0) {
    if (++guard > 10000) break;
    for (const id of reply.requests) {
      answers.push([...(naturesOf ? naturesOf(id) ?? [] : [])]);
    }
    reply = invokeOrThrow('countQualifiedMotherChains', [
      safeGroups,
      owned,
      criteria,
      answers,
      onlyMother,
    ]) as number | { requests?: number[] } | undefined;
  }
  if (typeof reply === 'number') return reply;
  throw new RocoBridgeError('countQualifiedMotherChains', 'invalid-result');
}
