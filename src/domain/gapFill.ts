import type { NestPet, NestPlan } from './nestPlan';
import type { MotherNestAccount } from './motherNest';
import type { TargetGrade } from './petFilters';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

/**
 * 「这个缺口怎么补」悬浮窗的数据（2026-11-19 用户口径）。
 *
 * 同一个悬浮窗复用到看板种公推荐 / 收集母本 / 收集种公三处，所以这里只做**查询**：
 * 把母本建议（`MotherNestAccount`）和配窝方案（`NestPlan`）里同一颗蛋 / 同一个缺口的线
 * 找出来，整理成「本号直配 + 跨号传蛋 + 只能求助」三段，界面只负责画。
 *
 * 口径与配窝卡完全一致：概率是**真实概率**（性格 × 公母比例），不是性格概率单算。
 */
export interface GapRoute {
  kind: 'self' | 'transfer';
  /** 需要这个缺口的号 */
  account: string;
  /** 跨号传蛋的源号（本号直配没有） */
  sourceAccount?: string;
  mother: NestPet;
  father: NestPet;
  recommendedNatures: string[];
  /** 子代拿到推荐性格的概率 */
  natureChance: number;
  /** 出母 / 出公比例（种公缺口拿不到性别比例时按 1） */
  genderChance: number;
  /** 真实概率 = 性格概率 × 性别比例 */
  chance: number;
  /** 学院小窝里放的是母本还是公（只有一个绿窝，界面只标这一只） */
  academyParent?: 'mother' | 'father';
}

export interface GapFill {
  self: GapRoute | null;
  transfer: GapRoute | null;
  /**
   * 只能求助时**最好的真实概率**（母本：性格 × 出母）；
   * `null` = 手里根本没有这只蛋的母本，连求助线索都没有。
   */
  helpChance: number | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isGapRoute = (value: unknown): value is GapRoute =>
  isRecord(value) &&
  (value.kind === 'self' || value.kind === 'transfer') &&
  typeof value.account === 'string' &&
  isRecord(value.mother) &&
  isRecord(value.father) &&
  Array.isArray(value.recommendedNatures) &&
  typeof value.natureChance === 'number' &&
  typeof value.genderChance === 'number' &&
  typeof value.chance === 'number' &&
  (value.sourceAccount === undefined || typeof value.sourceAccount === 'string') &&
  (value.academyParent === undefined ||
    value.academyParent === 'mother' ||
    value.academyParent === 'father');

const isGapFill = (value: unknown): value is GapFill =>
  isRecord(value) &&
  (value.self === null || isGapRoute(value.self)) &&
  (value.transfer === null || isGapRoute(value.transfer)) &&
  (value.helpChance === null || typeof value.helpChance === 'number');

/** 母本缺口：同一颗蛋在本号 / 别的号的建议里找「本号直配」和「跨号传蛋」。 */
export function findMotherGapFill(
  eggGameId: number,
  suggestions: ReadonlyMap<string, MotherNestAccount>,
  accounts: readonly string[],
): GapFill {
  const rust = invokeOrThrow('FindMotherGapFill', [eggGameId, [...suggestions.entries()], accounts]);
  if (isGapFill(rust)) return rust;
  throw new RocoBridgeError('FindMotherGapFill', 'invalid-result');
}

/** 种公缺口的一格：蛋组 + 目标性格 + 档位 */
export interface StudGapKey {
  groupId: number;
  natureName: string;
  grade: TargetGrade;
}

/**
 * 种公缺口：从配窝方案里找补这一格的线。
 *
 * - 本号直配 = 本号的方案里有这一格；跨号传蛋 = **别的号**的方案里有这一格
 *   （在别的号上配蛋、蛋传过来孵化，种公本身不能跨号搬）。
 * - 概率用 `natureChance`（拿到目标性格的概率）；缺口格没有物种性别比例，不再乘一层。
 */
export function findStudGapFill(
  cell: StudGapKey,
  plans: readonly NestPlan[],
  accounts: readonly string[],
): GapFill {
  const rust = invokeOrThrow('FindStudGapFill', [
    { groupId: cell.groupId, natureName: cell.natureName, grade: cell.grade },
    plans,
    accounts,
  ]);
  if (isGapFill(rust)) return rust;
  throw new RocoBridgeError('FindStudGapFill', 'invalid-result');
}
