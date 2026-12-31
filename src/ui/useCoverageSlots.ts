import { useMemo } from 'react';
import { buildCoverageSlots } from '../domain/coverageTargets';
import { targetNaturePool } from '../data/catalog';
import type { CoverageSlot } from '../domain/studCoverage';
import { useCoverageFilter } from './coverageFilterStore';
import type { CoverageFilter } from '../domain/coverageTargets';
import type { TargetMode } from '../domain/petFilters';
import { useTargetMode } from './targetModeStore';

/**
 * 覆盖矩阵的目标槽位（蛋组 × 性格 × 满分档位），随筛选条件变化。
 * 筛选状态在 coverageFilterStore（三个页面共用，分母一致）。
 */
let lastFilter: CoverageFilter | null = null;
let lastMode: TargetMode | null = null;
let lastSlots: CoverageSlot[] | null = null;

/**
 * 2026-12-22：槽位数组按筛选对象引用跨挂载复用。
 * 以前 useMemo 挂在组件实例上，每次切页都得到新数组，下游以 slots 为键的覆盖度/配窝缓存全部失效。
 */
function selectCoverageSlots(filter: CoverageFilter, mode: TargetMode): CoverageSlot[] {
  if (filter === lastFilter && mode === lastMode && lastSlots) return lastSlots;
  lastFilter = filter;
  lastMode = mode;
  lastSlots = buildCoverageSlots(filter, targetNaturePool, mode);
  return lastSlots;
}

export function useCoverageSlots(): CoverageSlot[] {
  const filter = useCoverageFilter();
  const mode = useTargetMode();
  return useMemo(() => selectCoverageSlots(filter, mode), [filter, mode]);
}
