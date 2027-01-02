import type { CollectionDemand } from '../shared/collectionGroups';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

/**
 * 已结单：本组内 `status = done` 且承接人是该成员的需求条数（全时段）。
 *
 * 只统计已确认完成的单，不看需求方；已完成的需求不允许撤回，否则这个数会倒退。
 * 被移除的成员不再出现在成员列表里，但他当年结的单仍计入承接人的累计。
 */
export function completedDemandCounts(
  demands: readonly CollectionDemand[],
): Map<string, number> {
  // Rust 返回 [[account, count], ...] pairs，按首次出现顺序还原为 Map。
  const raw = invokeOrThrow('completedDemandCounts', [demands]);
  if (Array.isArray(raw)) {
    const counts = new Map<string, number>();
    let valid = true;
    for (const pair of raw) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== 'string' ||
        typeof pair[1] !== 'number'
      ) { valid = false; break; }
      counts.set(pair[0], pair[1]);
    }
    if (valid) return counts;
  }
  throw new RocoBridgeError('completedDemandCounts', 'invalid-result');
}
