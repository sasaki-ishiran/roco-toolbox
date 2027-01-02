import { healAutoLabeledActivityEggs } from './eggLabeling';
import type { EggWorkflowState, WorkflowEgg } from './eggWorkflow';

/** 一次手动标注需要写回服务端的 action；`eggIds` 用于成功后的 overlay 清理。 */
export interface LabelSyncAction {
  action: Record<string, unknown>;
  eggIds: string[];
}

const LABEL_FIELDS = [
  'nature', 'body', 'voice', 'greenNest', 'parents', 'chuanwo', 'labelSource', 'confidence',
] as const;
const BATCH_FIELDS = new Set<string>(['nature', 'body', 'voice', 'labelSource', 'confidence']);

const json = (value: unknown): string => {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
};

function changedLabelFields(before: WorkflowEgg, after: WorkflowEgg): string[] {
  const changed: string[] = [];
  for (const field of LABEL_FIELDS) {
    if (json((before as unknown as Record<string, unknown>)[field]) !==
        json((after as unknown as Record<string, unknown>)[field])) {
      changed.push(field);
    }
  }
  return changed;
}

function labelActionOf(egg: WorkflowEgg, changed: readonly string[]): Record<string, unknown> {
  const action: Record<string, unknown> = {
    type: 'label',
    id: egg.id,
    nature: egg.nature,
    body: egg.body,
    voice: egg.voice,
  };
  if (egg.greenNest !== undefined) action.greenNest = egg.greenNest;
  if (egg.parents !== undefined) action.parents = egg.parents;
  if (egg.chuanwo === true || changed.includes('chuanwo')) action.chuanwo = egg.chuanwo === true;
  return action;
}

/**
 * 比较「派生状态（服务端 + 快照）」与「页面动作后的状态」，生成要写回服务端的标注 action。
 *
 * 只挑手动标注字段：保存父母、高重/分贝、绿窝、串窝；生蛋记录增删、listed 等由现有
 * 接口 / overlay 管，不在这里发 label。多颗同类同值的批量标注合并成一条 `label-many`
 * 并带 ids，其它多颗（例如待标注一次给多颗换同一对父母）逐颗发 `label`。
 */
export function labelSyncActions(
  base: EggWorkflowState,
  next: EggWorkflowState,
  accountId: string,
): LabelSyncAction[] {
  // RV-162：旧活动蛋的系统自愈是展示层归一化，不是用户改标；比较前两边按同一口径自愈，
  // 避免把「base 未自愈 / next 已自愈」的差异生成 body/voice=unknown 的 label action。
  const baseHealed = healAutoLabeledActivityEggs(base);
  const nextHealed = healAutoLabeledActivityEggs(next);
  const beforeById = new Map(
    baseHealed.eggs.filter(egg => egg.accountId === accountId).map(egg => [egg.id, egg] as const),
  );
  const changes: Array<{ egg: WorkflowEgg; changed: string[] }> = [];
  for (const egg of nextHealed.eggs) {
    if (egg.accountId !== accountId) continue;
    const before = beforeById.get(egg.id);
    if (!before) continue;
    const changed = changedLabelFields(before, egg);
    if (changed.length) changes.push({ egg, changed });
  }
  if (!changes.length) return [];

  const first = changes[0].egg;
  const batchable = changes.length > 1 && changes.every(({ egg, changed }) =>
    changed.every(field => BATCH_FIELDS.has(field)) &&
    egg.eggGameId === first.eggGameId &&
    egg.gameAccountKey === first.gameAccountKey &&
    egg.nature === first.nature &&
    egg.body === first.body &&
    egg.voice === first.voice);
  if (batchable) {
    return [{
      eggIds: changes.map(({ egg }) => egg.id),
      action: {
        type: 'label-many',
        eggGameId: first.eggGameId,
        ...(first.gameAccountKey ? { gameAccountKey: first.gameAccountKey } : {}),
        nature: first.nature,
        body: first.body,
        voice: first.voice,
        ids: changes.map(({ egg }) => egg.id),
      },
    }];
  }
  return changes.map(({ egg, changed }) => ({
    eggIds: [egg.id],
    action: labelActionOf(egg, changed),
  }));
}
