import { invoke, invokeOrThrow, RocoBridgeError } from './rustBridge.js';
import { healAutoLabeledActivityEggs } from './eggLabeling';
import type { EggWorkflowState } from './eggWorkflow';

/** 一次手动标注需要写回服务端的 action；`eggIds` 用于成功后的 overlay 清理。 */
export interface LabelSyncAction {
  action: Record<string, unknown>;
  eggIds: string[];
}

/**
 * 比较「派生状态（服务端 + 快照）」与「页面动作后的状态」，生成要写回服务端的标注 action。
 *
 * 只挑手动标注字段：保存父母、高重/分贝、绿窝、串窝；生蛋记录增删、listed 等由现有
 * 接口 / overlay 管，不在这里发 label。多颗同类同值的批量标注合并成一条 `label-many`
 * 并带 ids，其它多颗（例如待标注一次给多颗换同一对父母）逐颗发 `label`。
 *
 * 2027-01-01：判定与拼装整体在 Rust `egg_label_sync`，这里只做桥调用。
 */
export function labelSyncActions(
  base: EggWorkflowState,
  next: EggWorkflowState,
  accountId: string,
): LabelSyncAction[] {
  // RV-162：旧活动蛋的系统自愈是展示层归一化，不是用户改标；比较前两边按同一口径自愈，
  // 避免把「base 未自愈 / next 已自愈」的差异生成 body/voice=unknown 的 label action。
  // 桥不可用时跳过自愈，让 labelSyncActions 先抛 bridge-unavailable（不抢先报 healAutoLabeledActivityEggs）。
  const baseHealed = invoke !== null ? healAutoLabeledActivityEggs(base) : base;
  const nextHealed = invoke !== null ? healAutoLabeledActivityEggs(next) : next;
  const result = invokeOrThrow('labelSyncActions', [baseHealed, nextHealed, accountId]);
  if (!Array.isArray(result)) throw new RocoBridgeError('labelSyncActions', 'invalid-result');
  return result as LabelSyncAction[];
}
