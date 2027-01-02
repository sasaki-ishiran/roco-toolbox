import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
import type { EggDemand, EggRecord } from './eggMatching';

export interface LegacyDemandRow {
  group_id: string; demander_account_id: string; egg_game_id: number; nature: string;
  gender: string; body: string; voice: string; status: string; claimer_account_id: string | null;
  placed_at: number | null; created_at: number;
  require_green_nest?: number;
}
export interface LegacyPlanRow {
  id: string; group_id: string; member_account_id: string; egg_game_id: number; status: string;
}
export interface LegacyCompletionRow extends LegacyDemandRow { completed_at: number }
/** A carried obligation, not an invented egg exchange or received inventory. */
export interface LegacyEggTask {
  id: string; demandId: string; groupId: string; supplierAccountId: string; demanderAccountId: string;
  status: 'accepted' | 'done'; type: 'custom'; placed: boolean;
  createdAt: number; completedAt?: number;
}
export interface LegacyEggHistory {
  id: string; groupId: string; demanderAccountId: string; supplierAccountId?: string;
  eggGroupId: number; nature: string; body: string; voice: string;
  status: 'cancelled' | 'done' | 'needs-species'; createdAt: number; completedAt?: number;
}
export interface MigratedEggState {
  demands: EggDemand[]; eggs: EggRecord[]; trades: LegacyEggTask[]; legacyHistory: LegacyEggHistory[];
}

/**
 * 旧需求/计划/完成记录 → 现行需求与历史任务（2027-01-01 起整体在 Rust `egg_migration`）。
 *
 * 迁移失败（档位无法识别、合并数量超 99、收货记录缺认领人等）Rust 返回 `{ error }`，
 * 这里原样抛出 `Error(error)`，与旧 TS 实现的报错文案一致。
 */
export function migrateEggDemands(
  rows: readonly LegacyDemandRow[],
  plans: readonly LegacyPlanRow[],
  completions: readonly LegacyCompletionRow[] = [],
): MigratedEggState {
  const result = invokeOrThrow('migrateEggDemands', [rows, plans, completions]) as
    | MigratedEggState
    | { error: string }
    | null
    | undefined;
  if (!result || typeof result !== 'object') throw new RocoBridgeError('migrateEggDemands', 'invalid-result');
  if ('error' in result) {
    if (typeof result.error !== 'string') throw new RocoBridgeError('migrateEggDemands', 'invalid-result');
    throw new Error(result.error);
  }
  const state = result as MigratedEggState;
  if (!Array.isArray(state.demands) || !Array.isArray(state.eggs) || !Array.isArray(state.trades) ||
      !Array.isArray(state.legacyHistory)) {
    throw new RocoBridgeError('migrateEggDemands', 'invalid-result');
  }
  return state;
}
