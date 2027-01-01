/**
 * 优质种公推荐与空清单提示（Rust 域实现，经 rustBridge 调用）。
 *
 * 去 TS 兼容（P1，T-20270101-01）：所有计算走 Rust 桥，无 TS 回退。
 * - `invokeOrThrow` 是唯一桥入口：桥不可用 → RocoBridgeError(op, 'bridge-unavailable')；
 *   桥判不支持（undefined / 显式 { unsupported: true }）→ 'unsupported'；桥自身抛错原样传播。
 * - 结果形状由本模块按各 op 语义校验（computeStudRecommendations → Array，
 *   emptyRecommendationsNote / studEmptyNote → string，findUncataloguedCount → number），
 *   不符 → RocoBridgeError(op, 'invalid-result')。
 * - 入参仍按原口径整形后 JSON 序列化传给 Rust（wishes 投影 / stud 投影 / speciesGameIds 展开为数组）。
 */
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import type { SwapWish } from './swapPlan';
import type { TargetGrade } from './petFilters';

/** 优质种公推荐里的一条：一只「性格精灵（组别）」的待办 */
export interface StudRecommendation {
  id: string;
  natureName: string;
  /** 建议去要的精灵显示名（有形态时带形态） */
  displayName: string;
  /** 这条推荐能补的蛋组 id（1~2 个）。 */
  groupIds: number[];
  groupLabels: string[];
  /** 想换的这个性格蛋产出的档位 */
  grade: TargetGrade;
  gameId: number;
}

/**
 * 优质种公推荐（2026-10-04 改版）：看板「下一步建议」改成「优质种公推荐」，
 * 每一条是结构化待办（性格 + 精灵 + 组别），可勾选标记「已换到」。
 *
 * 性格 = **缺口（槽位）需要的那个性格**，与「换什么」清单完全同源：
 * swapPlan 产的 wish 里 `natureName` 就是槽位性格，且建议物种已保证「能孵出该性格的蛋」
 * （用进化链最高形态的 PVP 推荐 top2 过滤）。所以这里直接透传，不再自己挑性格。
 *
 * 2026-10-05 修正：此前这里用「建议物种自己的推荐性格」覆盖了缺口性格，导致
 * **显示的性格不是缺口要的那个**（用户报的：有平和种公，却被推荐「平和 XXX」，
 * 实际缺口要的是沉默/固执）。现在显示的性格与缺口一一对应。
 *
 * 去重：多个缺口（不同蛋组）可能收敛到同一只精灵的同一性格同一档位，
 * 按 (gameId, natureName, grade) 聚合成一条，组别合并展示（组A × 组B）。
 * 去重与聚合在 Rust 侧完成；本模块只做 wishes 投影后传桥。
 */
export function computeStudRecommendations(wishes: SwapWish[]): StudRecommendation[] {
  const input = wishes.map(({ suggested, fillGroups, groupLabels, natureName, grade }) => ({
    suggested: { gameId: suggested.gameId, displayName: suggested.displayName, name: '', number: '', owned: false },
    fillGroups, groupLabels, natureName, grade,
    score: 0, optionCount: 0, unownedOptionCount: 0, unlockedCells: 0, unlockedCellKeys: [],
  }));
  const result = invokeOrThrow('computeStudRecommendations', [input]);
  if (!Array.isArray(result)) throw new RocoBridgeError('computeStudRecommendations', 'invalid-result');
  return result as StudRecommendation[];
}

/** 当推荐清单为空时给一句收尾说明。 */
export function emptyRecommendationsNote(
  stud: { groupCount: number; passedGroups: number },
): string {
  const result = invokeOrThrow('emptyRecommendationsNote', [
    { groupCount: stud.groupCount, passedGroups: stud.passedGroups },
  ]);
  if (typeof result !== 'string') throw new RocoBridgeError('emptyRecommendationsNote', 'invalid-result');
  return result;
}

/**
 * 推荐 / 换蛋清单为空时的提示语（2026-10-24 修）。
 *
 * 以前界面一律写「导入抓包数据后给出建议」，种公已经全收齐的用户会以为数据没导进来。
 * 这里按三层区分：没导数据 → 没设目标 → 目标全收齐 / 当前没有缺口。
 * 看板「优质种公推荐」与「换什么」共用这份口径。
 */
export function studEmptyNote(input: {
  hasData: boolean;
  stud: { groupCount: number; passedGroups: number };
}): string {
  const result = invokeOrThrow('studEmptyNote', [{
    hasData: input.hasData,
    stud: { groupCount: input.stud.groupCount, passedGroups: input.stud.passedGroups },
  }]);
  if (typeof result !== 'string') throw new RocoBridgeError('studEmptyNote', 'invalid-result');
  return result;
}

export function findUncataloguedCount(
  ownedGameIds: number[],
  speciesGameIds: Set<number>,
): number {
  const result = invokeOrThrow('findUncataloguedCount', [ownedGameIds, [...speciesGameIds]]);
  if (typeof result !== 'number') throw new RocoBridgeError('findUncataloguedCount', 'invalid-result');
  return result;
}
