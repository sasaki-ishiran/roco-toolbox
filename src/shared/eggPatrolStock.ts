import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
import type { EggWorkflowState, WorkflowEgg } from './eggWorkflow';
import type { PatrolEgg, PatrolObservation, PatrolTask } from './eggPatrol';
import { labelIndexArg, restoreParentsConfirmed, type EggLabelIndex } from './eggParentInfo';

export { inferEggLabels, isGreenNestEgg, parentsInfo, type EggLabelIndex, type InferredLabels } from './eggParentInfo';

/**
 * 家园蛋巡查入库（2027-01-01 起整体在 Rust `egg_patrol_stock`：三态判定、父母合并、
 * 自动挂出资格、生蛋记录同步与自动标注都按原 TS 口径移植，这里只做桥调用）。
 */
export interface IngestedHomeEgg {
  egg: PatrolEgg;
  eggGameId: number;
}

function stateOf(op: string, previous: EggWorkflowState, value: unknown): EggWorkflowState {
  if (value === null || value === undefined) return previous;
  if (typeof value !== 'object') throw new RocoBridgeError(op, 'invalid-result');
  return restoreParentsConfirmed(value as EggWorkflowState);
}

/** 家园蛋的变异名 → 蛋仓分类：异色 = shiny，炫彩等其它非普通 = special。 */
export function mutationKindOf(name: string | undefined): {
  kind: WorkflowEgg['kind'];
  specialCategory?: WorkflowEgg['specialCategory'];
} {
  const result = invokeOrThrow('mutationKindOf', [name]) as
    | { kind: WorkflowEgg['kind']; specialCategory?: WorkflowEgg['specialCategory'] }
    | null
    | undefined;
  if (!result || typeof result !== 'object' || typeof result.kind !== 'string') {
    throw new RocoBridgeError('mutationKindOf', 'invalid-result');
  }
  return result;
}

/**
 * 巡查确认的蛋补进蛋仓。
 *
 * 三态（2026-12-06，见 `docs/方案/家园蛋时间与新旧判定-2026-12-06.md`）：
 * - 第一次看到这只宠的蛋 → 新建行，`firstSeenAt = now`；
 * - 已经有「当前这颗」的行 → 只刷新 `lastConfirmedAt`，`firstSeenAt` 不动；
 * - 旧行已标 `leftHomeAt`（或待认领）而同一 `actorId` 又出现 → 另起一行（新蛋），旧行留作历史。
 */
export function recordPatrolProducedEgg(
  previous: EggWorkflowState,
  task: PatrolTask,
  observation: PatrolObservation,
  egg: PatrolEgg,
  now: number,
  index?: EggLabelIndex,
): EggWorkflowState {
  const value = invokeOrThrow('recordPatrolProducedEgg',
    [previous, task, observation, egg, now, labelIndexArg(index)]);
  return stateOf('recordPatrolProducedEgg', previous, value);
}

/**
 * 一次完整家园巡查之后的「离开判定」：本轮不在 `presentActorIds` 里的家园蛋行写上 `leftHomeAt`。
 *
 * 只认本模块 / 抓包导入共用的家园行 id（`[游戏账号,'home',actorId]`）；已标过离开的行不再刷新。
 */
export function markDepartedHomeEggs(
  previous: EggWorkflowState,
  accountId: string,
  uid: string,
  presentActorIds: readonly string[],
  now: number,
): EggWorkflowState {
  const value = invokeOrThrow('markDepartedHomeEggs', [previous, accountId, uid, [...presentActorIds], now]);
  return stateOf('markDepartedHomeEggs', previous, value);
}

export interface IngestStockResult {
  state: EggWorkflowState;
  written: number;
  labeled: number;
}

/**
 * 机器人「生蛋了吗」看到的家园蛋补进蛋仓。
 *
 * 与巡查、抓包导入共用同一个 ID（uid + home + actorId），三条入口会合并成
 * 同一条记录；重复上报不会产生新记录，也不会覆盖用户的手工标注和占用状态。
 * 没有任何变化时 state 返回原对象，调用方据此跳过写库。
 */
export function recordIngestedHomeEggs(
  previous: EggWorkflowState,
  accountId: string,
  uid: string,
  eggs: readonly IngestedHomeEgg[],
  now: number,
  index?: EggLabelIndex,
  /**
   * 本轮**完整**家园场景里还在的窝位（`scene.eggs.map(nestId)`）。
   * 仅完整场景传入：用来把不在本轮的未取走生蛋记录标已取走；
   * 不传 = 场景不完整/未知，不误标离开。
   */
  presentNestKeys?: readonly string[],
): IngestStockResult {
  const outcome = invokeOrThrow('recordIngestedHomeEggs', [
    previous, accountId, uid, [...eggs], now, labelIndexArg(index),
    presentNestKeys === undefined ? null : [...presentNestKeys],
  ]) as { state: EggWorkflowState | null; written: number; labeled: number } | null | undefined;
  if (!outcome || typeof outcome !== 'object' || typeof outcome.written !== 'number' ||
      typeof outcome.labeled !== 'number') {
    throw new RocoBridgeError('recordIngestedHomeEggs', 'invalid-result');
  }
  return {
    state: stateOf('recordIngestedHomeEggs', previous, outcome.state),
    written: outcome.written,
    labeled: outcome.labeled,
  };
}
