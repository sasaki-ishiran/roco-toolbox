import { describe, expect, test } from 'vitest';
import { columnsForCollapsedRail, inventoryColumns, MAX_COLLAPSED_COLUMNS } from './petGridColumns';

/** 四列 / 五列时，收起前后卡片区宽度来自真机实测（844×390、1120、1280×720 横屏）。 */
describe('columnsForCollapsedRail（收起筛选后加列，卡片宽度不变）', () => {
  test('手机横屏 844×390：展开三列、收起仍约 156（2026-11-30 用户口径：与宽横屏一致）', () => {
    // 实测：筛选页 1fr 时主区 ≈428、收起后 ≈650。套上 128 卡宽下限，收起后应排四列 ≈156，
    // 而不是把卡压到 103（那会落进卡内窄档、字号比展开态小一档）。
    const columns = columnsForCollapsedRail({
      baseColumns: 3,
      expandedWidth: 428,
      collapsedWidth: 650,
      gap: 6,
      minCardWidth: 128,
    });
    expect(columns).toBe(4);
    const width = (650 - 6 * (columns - 1)) / columns;
    expect(width).toBeGreaterThan(145);
    expect(width).toBeLessThan(165);
    // 不传下限时函数会为了「卡宽不变」排到五列（≈125），这正是要避开的窄档
    expect(
      columnsForCollapsedRail({ baseColumns: 3, expandedWidth: 428, collapsedWidth: 650, gap: 6 }),
    ).toBe(5);
  });

  test('1280×720 横屏：五列收起后排八列，卡片不被拉宽', () => {
    const columns = columnsForCollapsedRail({
      baseColumns: 5,
      expandedWidth: 695,
      collapsedWidth: 1064,
      gap: 6,
    });
    expect(columns).toBe(8);
    const width = (1064 - 6 * (columns - 1)) / columns;
    expect(width).toBeGreaterThan(120);
    expect(width).toBeLessThan(140);
  });

  test('1120 宽横屏：五列收起后排八列', () => {
    expect(
      columnsForCollapsedRail({
        baseColumns: 5,
        expandedWidth: 567,
        collapsedWidth: 915,
        gap: 5.68,
      }),
    ).toBe(8);
  });

  test('三列放大模式收起后同样只加列、不拉宽', () => {
    const columns = columnsForCollapsedRail({
      baseColumns: 3,
      expandedWidth: 297,
      collapsedWidth: 642,
      gap: 5.625,
    });
    expect(columns).toBe(6);
  });

  test('收起后不比原来宽（竖屏 / 没右栏）时保持用户选的列数', () => {
    expect(
      columnsForCollapsedRail({
        baseColumns: 4,
        expandedWidth: 642,
        collapsedWidth: 642,
        gap: 6,
      }),
    ).toBe(4);
    expect(
      columnsForCollapsedRail({
        baseColumns: 4,
        expandedWidth: 0,
        collapsedWidth: 642,
        gap: 6,
      }),
    ).toBe(4);
  });

  test('超宽屏也最多排 12 列', () => {
    expect(
      columnsForCollapsedRail({
        baseColumns: 6,
        expandedWidth: 600,
        collapsedWidth: 4000,
        gap: 6,
      }),
    ).toBe(MAX_COLLAPSED_COLUMNS);
  });
});

describe('inventoryColumns（展开筛选与收起筛选卡片比例一致）', () => {
  test('竖屏固定四列', () => {
    expect(inventoryColumns({ landscape: false, sixteenTen: false, railCollapsed: false })).toBe(4);
    expect(inventoryColumns({ landscape: false, sixteenTen: false, railCollapsed: true })).toBe(4);
  });

  test('16:10 横屏：展开 4 列、收起 6 列（两态卡宽一致）', () => {
    expect(inventoryColumns({ landscape: true, sixteenTen: true, railCollapsed: false })).toBe(4);
    expect(inventoryColumns({ landscape: true, sixteenTen: true, railCollapsed: true })).toBe(6);
  });

  test('4:3 横屏没有 2fr / 1fr 分栏，展开与收起都保持六列', () => {
    expect(inventoryColumns({ landscape: true, sixteenTen: false, railCollapsed: false })).toBe(6);
    expect(inventoryColumns({ landscape: true, sixteenTen: false, railCollapsed: true })).toBe(6);
  });
});
