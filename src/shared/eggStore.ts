import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
import { healAutoLabeledActivityEggs } from './eggLabeling';
import type { EggRecord } from './eggMatching';
import type { EggWorkflowState, WorkflowEgg } from './eggWorkflow';

/**
 * 蛋仓 = 背包快照（2026-12-06）。
 *
 * 口径见 `docs/方案/蛋仓快照-生蛋记录-待标注-共识-v3-2026-12-06.md` §1：
 * - 采集成功就整体替换当前账号 + 当前角色的蛋；
 * - 采集不完整（快照无效）**不覆盖**，只置「数据可能过期」标记；
 * - 采集没给获得时间就空着，不猜；
 * - 不再自动挂出。
 *
 * 2027-01-01：合并、上架资格、批量挂出整体在 Rust `egg_store`，这里只做桥调用。
 */
export interface BagSnapshotEgg {
  id: string;
  eggGameId: number;
  nature?: string;
  body?: EggRecord['body'];
  voice?: EggRecord['voice'];
  kind?: WorkflowEgg['kind'];
  specialCategory?: WorkflowEgg['specialCategory'];
  provenance?: WorkflowEgg['provenance'];
  obtainedAt?: string;
  heightCm?: number;
  weightGrams?: number;
  itemConfId?: number;
  accountName?: string;
  /** 仍在孵化装置里（2026-12-18）：不进蛋仓。 */
  incubating?: boolean;
  incubatorPlacedAt?: number;
  hatchRemainingSeconds?: number;
}

export interface BagSnapshot {
  gameAccountKey: string;
  /** 采集时间（ms）。 */
  capturedAt: number;
  /** 背包页是否解析完整；false / 缺失都按「快照无效」处理。 */
  complete: boolean;
  /** 解析不了、被跳过的蛋条数；> 0 说明快照不完整。 */
  unresolvedCount?: number;
  eggs: readonly BagSnapshotEgg[];
}

export interface BagSnapshotResult {
  state: EggWorkflowState;
  /** 本次是否真的替换了蛋仓。 */
  replaced: boolean;
  /** 快照无效、保留上一次内容时为 true。 */
  stale: boolean;
  count: number;
}

function bagResultOf(op: string, previous: EggWorkflowState, value: unknown): BagSnapshotResult {
  const outcome = value as
    | { state: EggWorkflowState | null; replaced: boolean; stale: boolean; count: number }
    | null
    | undefined;
  if (!outcome || typeof outcome !== 'object' || typeof outcome.replaced !== 'boolean' ||
      typeof outcome.stale !== 'boolean' || typeof outcome.count !== 'number') {
    throw new RocoBridgeError(op, 'invalid-result');
  }
  const next = outcome.state ?? previous;
  if (!next || typeof next !== 'object') throw new RocoBridgeError(op, 'invalid-result');
  return { state: next, replaced: outcome.replaced, stale: outcome.stale, count: outcome.count };
}

/** 采集成功就整体替换；快照无效就保留上一次并打「数据可能过期」。 */
export function applyBagSnapshot(
  state: EggWorkflowState,
  accountId: string,
  snapshot: BagSnapshot,
): BagSnapshotResult {
  return bagResultOf('applyBagSnapshot', state,
    invokeOrThrow('applyBagSnapshot', [state, accountId, snapshot]));
}

export interface CaptureApplyResult extends BagSnapshotResult {
  /** 用采集获取时间回填了几条生蛋记录。 */
  backfilled: number;
  /** 本次自动标注了几颗蛋。 */
  autoLabeled: number;
  /** 候选不唯一、需要用户精确标注的蛋数。 */
  pending: number;
}

/** 采集一次走完：整体替换蛋仓 → 回填取蛋时间 → 自动标注（不自动挂出）。 */
export function applyCaptureSnapshot(
  state: EggWorkflowState,
  accountId: string,
  snapshot: BagSnapshot,
): CaptureApplyResult {
  const outcome = invokeOrThrow('applyCaptureSnapshot', [state, accountId, snapshot]) as
    | (BagSnapshotResult & { state: EggWorkflowState | null; backfilled: number; autoLabeled: number; pending: number })
    | null
    | undefined;
  const base = bagResultOf('applyCaptureSnapshot', state, outcome);
  if (!outcome || typeof outcome.backfilled !== 'number' || typeof outcome.autoLabeled !== 'number' ||
      typeof outcome.pending !== 'number') {
    throw new RocoBridgeError('applyCaptureSnapshot', 'invalid-result');
  }
  // Rust 的 auto_label_eggs 未内置旧规则误标活动蛋自愈；与上游 TS 自动标注前置自愈保持同口径。
  const healed = healAutoLabeledActivityEggs(base.state);
  return {
    state: healed,
    replaced: base.replaced,
    stale: base.stale,
    count: base.count,
    backfilled: outcome.backfilled,
    autoLabeled: outcome.autoLabeled,
    pending: outcome.pending,
  };
}

/* ── 批量挂出（2026-12-06，取消自动挂出之后唯一的上架入口） ─────────────── */

/** 上架要求的体型 / 声音奖牌（集市服务端与前端 selector 共用同一份）。 */
export const LIST_BODY_MEDALS: readonly string[] = ['大块头', '小不点', '满体重', '零体重'];
export const LIST_VOICE_MEDALS: readonly string[] = ['+100', '-100', '婉转声', '粗嗓门'];

export type ListBlockedReason = 'chuanwo' | 'unlabeled' | 'medal' | 'unavailable';

const BLOCKED_REASONS = new Set<string>(['chuanwo', 'unlabeled', 'medal', 'unavailable']);

/** 上架资格：非串窝 + 双奖牌 + 已标注；返回原因便于界面提示。 */
export function listBlockedReason(egg: WorkflowEgg): ListBlockedReason | null {
  const result = invokeOrThrow('listBlockedReason', [egg]);
  if (result === null || result === undefined) return null;
  if (typeof result !== 'string' || !BLOCKED_REASONS.has(result)) {
    throw new RocoBridgeError('listBlockedReason', 'invalid-result');
  }
  return result as ListBlockedReason;
}

export interface BatchListResult {
  state: EggWorkflowState;
  listed: string[];
  skipped: { chuanwo: number; unlabeled: number; medal: number; unavailable: number };
}

/** 角色筛选：新调用方传数组（多选）；旧的单字符串调用也兼容（2026-12-08）。 */
export type GameAccountKeys = readonly string[] | string;

/** 批量挂出：把选中角色下满足「非串窝 + 双奖牌 + 已标注」的蛋一次挂出（跨角色合并，2026-12-08）。 */
export function batchListEggs(
  state: EggWorkflowState,
  accountId: string,
  gameAccountKeys: GameAccountKeys,
): BatchListResult {
  const outcome = invokeOrThrow('batchListEggs', [state, accountId, gameAccountKeys]) as
    | { state: EggWorkflowState | null; listed: string[]; skipped: BatchListResult['skipped'] }
    | null
    | undefined;
  if (!outcome || typeof outcome !== 'object' || !Array.isArray(outcome.listed) ||
      !outcome.skipped || typeof outcome.skipped !== 'object') {
    throw new RocoBridgeError('batchListEggs', 'invalid-result');
  }
  const next = outcome.state ?? state;
  if (!next || typeof next !== 'object') throw new RocoBridgeError('batchListEggs', 'invalid-result');
  return { state: next, listed: outcome.listed, skipped: outcome.skipped };
}
