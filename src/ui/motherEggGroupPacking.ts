/**
 * 母本「按蛋组」排序的整块打包（2026-12-02 用户口径）。
 *
 * 蛋组作为整块连续排列，不拆散：
 * - 小组（count ≤ capacity）：累加不超容量就并入当前行，超了先换行；
 * - 大组（count > capacity）：独占若干行，不与前后组共享。
 *
 * 横屏 capacity 由可用宽度反推（卡片宽度不变），竖屏固定 4。
 */

export interface EggGroupChunk {
  groupId: number;
  count: number;
}

export interface PackedRowItem {
  groupId: number;
  /** 该精灵在本蛋组内的序号（0 起） */
  index: number;
}

export interface PackEggGroupsOptions {
  /** 2026-12-02: 少数（数量少的蛋组）优先聚拢，不受蛋组编号顺序限制；仍守整块规则 */
  preferFewFirst?: boolean;
}

export function packEggGroupsIntoRows(
  chunks: readonly EggGroupChunk[],
  capacity: number,
  options: PackEggGroupsOptions = {},
): PackedRowItem[][] {
  const cap = Math.max(1, Math.floor(capacity));
  const ordered = options.preferFewFirst
    ? [...chunks].sort(
        (a, b) =>
          Number(a.count > cap) - Number(b.count > cap) ||
          a.count - b.count ||
          a.groupId - b.groupId,
      )
    : chunks;
  const rows: PackedRowItem[][] = [];
  let current: PackedRowItem[] = [];
  const flush = () => {
    if (current.length > 0) {
      rows.push(current);
      current = [];
    }
  };

  for (const chunk of ordered) {
    if (chunk.count <= 0) continue;
    if (chunk.count > cap) {
      // 大组独占：不与前后组共享行，自己按容量切成多行
      flush();
      let left = chunk.count;
      let index = 0;
      while (left > 0) {
        const take = Math.min(cap, left);
        const row: PackedRowItem[] = [];
        for (let k = 0; k < take; k += 1) row.push({ groupId: chunk.groupId, index: index++ });
        rows.push(row);
        left -= take;
      }
    } else {
      if (current.length + chunk.count > cap) flush();
      for (let i = 0; i < chunk.count; i += 1) {
        current.push({ groupId: chunk.groupId, index: i });
      }
      if (current.length >= cap) flush();
    }
  }
  flush();
  return rows;
}

/**
 * 每行容量（2026-12-02 口径）：竖屏固定 4；横屏按可用宽度反推，clamp 到 [4,12]。
 *
 * 以竖屏 4 列卡宽为基准（`baseCardWidth`），横屏把多出来的宽度换成更多列，
 * 卡片宽度由渲染层 `repeat(capacity, <base>px)` 固定，不随容量拉伸。
 * 输入是视口宽度（jsdom / 浏览器都是 `window.innerWidth`），padding 与 gap
 * 与原型 `原型/母本未收集-蛋组合并排序-2026-12-02.html` 一致（12 / 4）。
 */
export interface EggGroupRowCapacityInput {
  landscape: boolean;
  viewportWidth: number;
  baseCardWidth?: number;
  gap?: number;
  padding?: number;
  minColumns?: number;
  maxColumns?: number;
}

export function eggGroupRowCapacity({
  landscape,
  viewportWidth,
  baseCardWidth = 90,
  gap = 4,
  padding = 12,
  minColumns = 4,
  maxColumns = 12,
}: EggGroupRowCapacityInput): number {
  if (!landscape) return minColumns;
  const width = Number.isFinite(viewportWidth) ? viewportWidth : 0;
  const usable = Math.max(0, width - padding * 2);
  const base = Number.isFinite(baseCardWidth) && baseCardWidth > 0 ? baseCardWidth : 90;
  const safeGap = Number.isFinite(gap) && gap >= 0 ? gap : 4;
  const capacity = Math.floor((usable + safeGap) / (base + safeGap));
  return Math.max(minColumns, Math.min(maxColumns, capacity));
}
