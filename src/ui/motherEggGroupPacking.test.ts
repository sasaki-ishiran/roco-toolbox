import { describe, expect, it } from 'vitest';
import {
  eggGroupRowCapacity,
  packEggGroupsIntoRows,
  type EggGroupChunk,
} from './motherEggGroupPacking';

const groupsOf = (rows: ReturnType<typeof packEggGroupsIntoRows>) =>
  rows.map((row) => [...new Set(row.map((item) => item.groupId))]);

describe('母本蛋组整块打包', () => {
  it('AC-01 小组合计≤4 共享一行：水族3 + 虫1 = 4', () => {
    const rows = packEggGroupsIntoRows(
      [{ groupId: 1, count: 3 }, { groupId: 4, count: 1 }] as EggGroupChunk[],
      4,
    );
    expect(rows).toHaveLength(1);
    expect(groupsOf(rows)).toEqual([[1, 4]]);
    expect(rows[0]).toHaveLength(4);
  });

  it('AC-02 小组合计>4 换行：水族3 + 飞行2 拆成两行', () => {
    const rows = packEggGroupsIntoRows(
      [{ groupId: 1, count: 3 }, { groupId: 2, count: 2 }] as EggGroupChunk[],
      4,
    );
    expect(groupsOf(rows)).toEqual([[1], [2]]);
  });

  it('AC-03 大组>4 独占并切成 4+1 两行，不与其他组共享', () => {
    const rows = packEggGroupsIntoRows(
      [
        { groupId: 1, count: 2 },
        { groupId: 3, count: 5 },
        { groupId: 4, count: 1 },
      ] as EggGroupChunk[],
      4,
    );
    expect(groupsOf(rows)).toEqual([[1], [3], [3], [4]]);
    expect(rows[1]).toHaveLength(4);
    expect(rows[2]).toHaveLength(1);
  });

  it('横屏容量变大：按容量共享更多蛋组', () => {
    const rows = packEggGroupsIntoRows(
      [
        { groupId: 1, count: 3 },
        { groupId: 2, count: 2 },
        { groupId: 3, count: 1 },
      ] as EggGroupChunk[],
      6,
    );
    expect(groupsOf(rows)).toEqual([[1, 2, 3]]);
    expect(rows[0]).toHaveLength(6);
  });

  it('AC-07 反向：小组不被拆散填满（3+2 不出现 3+1 / 1）', () => {
    const rows = packEggGroupsIntoRows(
      [{ groupId: 1, count: 3 }, { groupId: 2, count: 2 }] as EggGroupChunk[],
      4,
    );
    // 每组整块：第一行只有组1的3只，第二行只有组2的2只；无跨组混排
    expect(rows.every((row) => new Set(row.map((i) => i.groupId)).size === 1)).toBe(true);
  });

  it('跳过空组，容量至少 1', () => {
    const rows = packEggGroupsIntoRows(
      [{ groupId: 1, count: 0 }, { groupId: 2, count: 2 }] as EggGroupChunk[],
      0,
    );
    expect(rows).toEqual([
      [{ groupId: 2, index: 0 }],
      [{ groupId: 2, index: 1 }],
    ]);
  });

  /**
   * AC-05 的容量算法：竖屏固定 4；横屏按可用宽度 / 竖屏卡宽反推，
   * 结果 clamp 到 [4,12]。卡宽固定由渲染层 `repeat(N, base px)` 保证。
   */
  describe('eggGroupRowCapacity', () => {
    it('AC-04 竖屏固定 4，不看宽度', () => {
      expect(eggGroupRowCapacity({ landscape: false, viewportWidth: 390 })).toBe(4);
      expect(eggGroupRowCapacity({ landscape: false, viewportWidth: 1366 })).toBe(4);
    });

    it('AC-05 横屏按宽度反推：844→~6，1366→~10，上限 12', () => {
      expect(eggGroupRowCapacity({ landscape: true, viewportWidth: 844 })).toBeGreaterThan(4);
      expect(eggGroupRowCapacity({ landscape: true, viewportWidth: 1366 })).toBeGreaterThan(
        eggGroupRowCapacity({ landscape: true, viewportWidth: 844 }),
      );
      expect(eggGroupRowCapacity({ landscape: true, viewportWidth: 3840 })).toBeLessThanOrEqual(12);
      expect(eggGroupRowCapacity({ landscape: true, viewportWidth: 360 })).toBeGreaterThanOrEqual(4);
    });

    it('有效宽度小于四列基准时仍保底 4', () => {
      expect(eggGroupRowCapacity({ landscape: true, viewportWidth: 0 })).toBe(4);
    });
  });
});

describe('少数组优先聚拢', () => {
  it('少数组优先聚拢：小蛋组先于大蛋组，小蛋组之间按数量升序', () => {
    const rows = packEggGroupsIntoRows(
      [{ groupId: 1, count: 5 }, { groupId: 2, count: 3 },
       { groupId: 3, count: 1 }, { groupId: 4, count: 2 }] as EggGroupChunk[],
      4, { preferFewFirst: true },
    );
    expect(groupsOf(rows)).toEqual([[3, 4], [2], [1], [1]]);
  });

  it('少数组聚拢不拆散小组，大组仍独占切行', () => {
    const rows = packEggGroupsIntoRows(
      [{ groupId: 1, count: 3 }, { groupId: 2, count: 5 },
       { groupId: 3, count: 1 }] as EggGroupChunk[],
      4, { preferFewFirst: true },
    );
    expect(groupsOf(rows)).toEqual([[3, 1], [2], [2]]);
    expect(rows[0]).toHaveLength(4);
    expect(rows[2]).toHaveLength(1);
  });
});
