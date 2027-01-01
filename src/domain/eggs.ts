import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge.js';

/**
 * 可孵蛋蛋组范围的**单源**定义（2026-10-04 收敛：此前 breedPlan / coverageDetail /
 * importDiff / petFilters / studTargets / swapPlan 各自重复一份 `2 <= group <= 15`）。
 *
 * 洛克王国可孵蛋的蛋组是 2~15（1 是「未发现」，不可孵蛋）。
 */
export const EGG_GROUP_MIN = 2;
export const EGG_GROUP_MAX = 15;

// Read the shared bounds lazily: module evaluation must not call the bridge
// before acceptance harnesses install their global probe.
let bounds: readonly [number, number] | null = null;
function groupBounds(): readonly [number, number] {
  if (!bounds) {
    const raw = invokeOrThrow('breedableGroupBounds', []);
    if (!Array.isArray(raw) || raw.length !== 2 || !raw.every(Number.isSafeInteger) || raw[0] > raw[1]) {
      throw new RocoBridgeError('breedableGroupBounds', 'invalid-result');
    }
    bounds = [raw[0], raw[1]];
  }
  return bounds;
}

/** 该蛋组是否可孵蛋（蛋组 2~15）。 */
export const isBreedableGroup = (groupId: number): boolean => {
  const [min, max] = groupBounds();
  return groupId >= min && groupId <= max;
};
