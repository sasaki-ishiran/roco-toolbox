import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
import type { EggParentsInfo } from './eggMatching';
import type { PatrolEgg, PatrolObservation, PatrolTask } from './eggPatrol';
import { labelIndexArg, type EggLabelIndex } from './eggParentInfo';
import type { EggWorkflowState } from './eggWorkflow';

/**
 * 一条生蛋记录（2026-12-06）：家园巡查看到过的一颗蛋，独立于蛋仓、只增不减。
 *
 * 口径见 `docs/方案/生蛋记录-取蛋时间-待标注候选-v4-2026-12-06.md`：
 * - 同一颗蛋多次巡查只刷新「最近确认」；
 * - 蛋被取走不删记录，取蛋时间先用巡查发现时间，采集到实值后覆盖；
 * - 同一窝位再下一颗 → 新增一条。
 */
export interface BirthRecord {
  id: string;
  accountId: string;
  gameAccountKey: string;
  eggGameId: number;
  /** 蛋的 actorId（游戏内这颗蛋的实例标识）；同一窝位靠它区分「同一颗」。 */
  actorId?: string;
  /** 窝位：同一窝位多次巡查算同一颗。 */
  nestKey: string;
  /** 父母本（母 + 可能多个父）；生蛋记录必须照记，蛋仓拿不到父母。 */
  parents: EggParentsInfo;
  /** 原始窝型：蛋自己或任一亲本在学院小窝 = 绿窝。 */
  greenNest?: boolean;
  /** 首次巡查看到这颗蛋的时间（ms）。 */
  firstSeenAt: number;
  /** 最近一次巡查确认它还在的时间（ms）。 */
  lastConfirmedAt: number;
  /** 取蛋时间（ms）：先写巡查发现，采集到实值后用获取时间覆盖。 */
  takenAt?: number;
  /** 取蛋时间来源：巡查发现 / 采集。 */
  takenAtSource?: 'patrol' | 'capture';
  /** 取蛋时间只有「巡查发现」、没有采集实值时为 true（界面显示「约」）。 */
  takenAtApprox?: boolean;
  /** 已经标给蛋仓里的哪颗蛋（命中记录后回写，避免同一记录被重复认领）。 */
  matchedEggId?: string;
}

/** 家园蛋写入生蛋记录的输入（巡查 / 机器人 ingest 共用；不再绑死到巡查任务）。 */
export interface HomeEggBirthInput {
  accountId: string;
  gameAccountKey: string;
  eggGameId: number;
  egg: PatrolEgg;
  now: number;
}

export interface HomeEggBirthOptions {
  /**
   * 重复看到同一颗未取走的蛋时，确认时间至少间隔多久才刷新（ms）。
   * 默认 0 = 每次都刷新；机器人 ingest 传 30 分钟与家园行确认节流一致，避免重复上报反复写库。
   */
  minConfirmRefreshMs?: number;
}

/** Rust 的 project 约定：无变化时返回 null，调用方复用原对象；有变化时返回变更后的 state。 */
function stateOf(op: string, previous: EggWorkflowState, value: unknown): EggWorkflowState {
  if (value === null || value === undefined) return previous;
  if (typeof value !== 'object') throw new RocoBridgeError(op, 'invalid-result');
  return value as EggWorkflowState;
}

/**
 * 家园蛋 → 生蛋记录（2026-12-18 泛化自 `recordBirthFromPatrol`）：
 * - 同一账号 + 游戏号 + 同一 `actorId`（或同窝同物种）的未取走记录只刷新，不新建；
 * - 同一窝位换物种 → 先按巡查发现把旧记录标已取走，再新建；
 * - 首次发现只在 firstSeenAt 写一次；parents / 绿窝只在缺失时补，不覆盖已有。
 */
export function recordBirthFromHomeEgg(
  previous: EggWorkflowState,
  input: HomeEggBirthInput,
  index?: EggLabelIndex,
  options: HomeEggBirthOptions = {},
): EggWorkflowState {
  const value = invokeOrThrow('recordBirthFromHomeEgg', [previous, input, labelIndexArg(index), options ?? null]);
  return stateOf('recordBirthFromHomeEgg', previous, value);
}

/** 一次巡查看到的蛋 → 生蛋记录（同一颗只更新最近确认）。 */
export function recordBirthFromPatrol(
  previous: EggWorkflowState,
  task: PatrolTask,
  observation: PatrolObservation,
  egg: PatrolEgg,
  now: number,
  index?: EggLabelIndex,
): EggWorkflowState {
  const value = invokeOrThrow('recordBirthFromPatrol', [previous, task, observation, egg, now, labelIndexArg(index)]);
  return stateOf('recordBirthFromPatrol', previous, value);
}

/**
 * 一次完整家园巡查后的「已取走」判定：本轮不在 `presentNestKeys` 里的记录写取蛋时间。
 *
 * 只有完整家园快照才能说「这一窝空了」；已标过取走的记录不再刷新
 * （采集回填会把来源改成「采集」，之后巡查不能把它改回「巡查发现」）。
 */
export function markBirthDeparted(
  previous: EggWorkflowState,
  accountId: string,
  uid: string,
  presentNestKeys: readonly string[],
  now: number,
): EggWorkflowState {
  const value = invokeOrThrow('markBirthDeparted', [previous, accountId, uid, [...presentNestKeys], now]);
  return stateOf('markBirthDeparted', previous, value);
}

/** 采集里能用来回填的最小信息。 */
export interface CapturedEggTime {
  id: string;
  eggGameId: number;
  obtainedAt?: string;
}

/**
 * 取蛋时间第二段：采集到同物种新蛋后，用获取时间覆盖「巡查发现」。
 *
 * - 只回填「已取走」且还没被采集覆盖过的记录；
 * - 按时间先后 FIFO：最旧的未回填记录 ↔ 最早的未使用获取时间；
 * - 采集里的新蛋比记录少时只回填能对上的，剩下的保留「巡查发现」并标「约」。
 */
export function backfillBirthTakenAt(
  previous: EggWorkflowState,
  accountId: string,
  gameAccountKey: string,
  captured: readonly CapturedEggTime[],
): { state: EggWorkflowState; filled: number } {
  const outcome = invokeOrThrow('backfillBirthTakenAt', [previous, accountId, gameAccountKey, [...captured]]) as
    | { state: EggWorkflowState | null; filled: number }
    | null
    | undefined;
  if (!outcome || typeof outcome !== 'object' || typeof outcome.filled !== 'number') {
    throw new RocoBridgeError('backfillBirthTakenAt', 'invalid-result');
  }
  return { state: stateOf('backfillBirthTakenAt', previous, outcome.state), filled: outcome.filled };
}

/** 用户手动删单条（记错了）；不影响蛋仓。 */
export function deleteBirthRecord(previous: EggWorkflowState, accountId: string, recordId: string): EggWorkflowState {
  const value = invokeOrThrow('deleteBirthRecord', [previous, accountId, recordId]);
  return stateOf('deleteBirthRecord', previous, value);
}

/** 当前角色下的生蛋记录（展示 / 匹配共用）。 */
export function birthLogOf(
  state: EggWorkflowState,
  accountId: string,
  gameAccountKey?: string,
): BirthRecord[] {
  const result = invokeOrThrow('birthLogOf', [state, accountId, gameAccountKey ?? null]);
  if (!Array.isArray(result)) throw new RocoBridgeError('birthLogOf', 'invalid-result');
  return result as BirthRecord[];
}
