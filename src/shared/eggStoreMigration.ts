import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
import type { EggWorkflowState } from './eggWorkflow';

/**
 * 存量数据迁移（2026-12-06，一次性）：
 *
 * - A 背包蛋（`location !== 'home'`、无待认领）→ 原样留在蛋仓，清掉家园时间字段；
 * - B 家园蛋（`location === 'home'`）→ 移出蛋仓，转成一条生蛋记录；
 * - C 待认领行 → 直接清掉（它们本来就是家园蛋的副本）；
 * - 所有上架状态一律清空。
 *
 * 纯函数，不写库：调用方拿 `state` 落库，`kept / movedToLog / dropped / listedCleared`
 * 是给用户核对用的对账数字。口径见 `docs/方案/蛋仓数据迁移方案-2026-12-06.md`。
 * 2027-01-01 起判定在 Rust `egg_store_migration`，这里只做桥调用。
 */
export interface EggStoreMigrationReport {
  state: EggWorkflowState;
  /** 留在蛋仓的背包蛋数。 */
  kept: number;
  /** 转成生蛋记录的家园蛋数。 */
  movedToLog: number;
  /** 被清掉的待认领行数。 */
  dropped: number;
  /** 被取消上架状态的蛋数。 */
  listedCleared: number;
}

export function migrateEggStore(state: EggWorkflowState): EggStoreMigrationReport {
  const outcome = invokeOrThrow('migrateEggStore', [state]) as
    | { state: EggWorkflowState | null; kept: number; movedToLog: number; dropped: number; listedCleared: number }
    | null
    | undefined;
  if (!outcome || typeof outcome !== 'object' || typeof outcome.kept !== 'number' ||
      typeof outcome.movedToLog !== 'number' || typeof outcome.dropped !== 'number' ||
      typeof outcome.listedCleared !== 'number') {
    throw new RocoBridgeError('migrateEggStore', 'invalid-result');
  }
  const next = outcome.state ?? state;
  if (typeof next !== 'object') throw new RocoBridgeError('migrateEggStore', 'invalid-result');
  return {
    state: next,
    kept: outcome.kept,
    movedToLog: outcome.movedToLog,
    dropped: outcome.dropped,
    listedCleared: outcome.listedCleared,
  };
}
