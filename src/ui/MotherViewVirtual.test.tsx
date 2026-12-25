import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { MotherGroup } from '../domain/petFilters';
import type { OwnedPet } from '../domain/types';
import { DEFAULT_MOTHER_CRITERIA } from '../domain/motherCriteria';
import { MotherView } from './MotherView';
import { setMotherCriteria } from './motherCriteriaStore';
import { setTargetMode } from './targetModeStore';
import { clearMotherPlan, getMotherPlan } from './motherPlanStore';
import { setTargetGrade } from './coverageFilterStore';
import { resetPersonalListViewsForTest } from './listViewStore';
import {
  MOTHER_OVERSCAN_ROWS,
  computeNextMotherRowWindow,
  fallbackMotherRowMetrics,
  fallbackSectionContentTops,
  layoutMotherSections,
  sectionWindowPadding,
  visibleMotherRowRangeFromTops,
} from './motherChainVirtual';

/**
 * 母本长列表行级虚拟化（2026-12-19 PERF3）。
 *
 * 真实备份口径：母本 209 条链 / 已收集 198 / 未收集 11。
 * 旧实现把 198 行全部常驻 DOM（按图鉴号更是一次性挂 198 行），
 * 这里锁新契约：任何排序/筛选下都只挂视口窗口附近的行，上下等高占位守恒总高，
 * 滚动时窗口平移、旧行回收、内容完整可达；点计划只重渲染那一条链。
 */

const { petCardRenders } = vi.hoisted(() => ({ petCardRenders: [] as string[] }));

vi.mock('./PetCardLayout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./PetCardLayout')>();
  const Real = actual.PetCardLayout;
  return {
    ...actual,
    PetCardLayout: (props: Parameters<typeof actual.PetCardLayout>[0]) => {
      petCardRenders.push(String(props.name ?? '?'));
      return <Real {...props} />;
    },
  };
});

const WIDTH = 390;
const HEIGHT = 844;
const originalInnerWidth = window.innerWidth;
const originalInnerHeight = window.innerHeight;

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true });
}

/** 模拟真实备份：209 条链，前 198 条各有达标母本（已收集），后 11 条只有公的（未收集）。 */
function makeDataset(): { motherGroups: MotherGroup[]; owned: OwnedPet[]; eggGroupNames: Record<number, string> } {
  const total = 209;
  const owned: OwnedPet[] = Array.from({ length: total }, (_, i) => {
    const isMother = i < 198;
    return {
      gameId: 1000 + i,
      name: `精灵${i}`,
      gender: isMother ? '母' : '公',
      nature: '固执',
      voiceDb: 100,
      medalBody: '大块头',
      weightPercent: 100,
      isShiny: false,
      account: '账号甲',
    };
  });
  const motherGroups: MotherGroup[] = owned.map((pet, i) => {
    const isCollected = i < 198;
    return {
      chainKey: `egg:${pet.gameId}`,
      eggGameId: pet.gameId,
      collected: isCollected,
      quality: isCollected,
      motherClass: isCollected ? '大婉' : null,
      formLabel: `精灵${i}`,
      number: String(i + 1).padStart(3, '0'),
      // 6 个蛋组，每组 33 条已收集 + 1~2 条未收集
      eggGroups: [1 + (i % 6)],
      memberIndexes: [i],
    };
  });
  return {
    motherGroups,
    owned,
    eggGroupNames: { 1: '蛋组1', 2: '蛋组2', 3: '蛋组3', 4: '蛋组4', 5: '蛋组5', 6: '蛋组6' },
  };
}

/** 198 条全部未收集（用于点计划测试） */
function makeMissingDataset(count: number): { motherGroups: MotherGroup[]; owned: OwnedPet[] } {
  const owned: OwnedPet[] = Array.from({ length: count }, (_, i) => ({
    gameId: 2000 + i,
    name: `缺${i}`,
    gender: '公',
    nature: '固执',
    voiceDb: 100,
    medalBody: '大块头',
    weightPercent: 100,
    isShiny: false,
    account: '账号甲',
  }));
  const motherGroups: MotherGroup[] = owned.map((pet, i) => ({
    chainKey: `egg:${pet.gameId}`,
    eggGameId: pet.gameId,
    collected: false,
    quality: false,
    motherClass: null,
    formLabel: `缺${i}`,
    number: String(i + 1).padStart(3, '0'),
    eggGroups: [1],
    memberIndexes: [i],
  }));
  return { motherGroups, owned };
}

function setScrollY(value: number) {
  Object.defineProperty(window, 'scrollY', { value, configurable: true, writable: true });
}

function scrollWindowTo(value: number) {
  setScrollY(value);
  act(() => {
    fireEvent.scroll(window);
  });
}

async function settle(ms = 60) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function renderView(
  data: { motherGroups: MotherGroup[]; owned: OwnedPet[]; eggGroupNames?: Record<number, string> },
  status: 'missing' | 'collecting' | 'collected',
  allOwned?: OwnedPet[],
) {
  return render(
    <MotherView
      owned={data.owned}
      allOwned={allOwned}
      searchIndex={new Map()}
      eggGroupNames={data.eggGroupNames ?? { 1: '蛋组1' }}
      motherGroups={data.motherGroups}
      mode="perfect"
      status={status}
    />,
  );
}

function rowTitles(): string[] {
  return screen
    .getAllByTestId('mother-chain-row')
    .map((row) => row.querySelector('article')?.getAttribute('title') ?? '');
}

function parsePx(value: string): number {
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** 单个分区 ul 的高度守恒：paddingTop + 窗口行高 + paddingBottom = 全量行高 + 行距。 */
function expectSectionConservation(listTestId: string, totalGroups: number, columns: number) {
  const list = screen.getByTestId(listTestId);
  const metrics = fallbackMotherRowMetrics(false);
  const totalRows = Math.ceil(totalGroups / columns);
  const liCount = list.querySelectorAll('[data-testid="mother-chain-row"]').length;
  const renderedRows = liCount > 0 ? Math.ceil(liCount / columns) : 0;
  const top = parsePx(list.style.paddingTop);
  const bottom = parsePx(list.style.paddingBottom);
  const windowHeight =
    renderedRows > 0 ? renderedRows * metrics.height + (renderedRows - 1) * metrics.gap : 0;
  const fullHeight = totalRows * metrics.height + (totalRows - 1) * metrics.gap;
  expect(top + windowHeight + bottom).toBe(fullHeight);
  return { liCount, top, bottom, renderedRows };
}

beforeEach(() => {
  clearMotherPlan();
  setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA });
  setTargetMode('perfect');
  setTargetGrade('大婉');
  resetPersonalListViewsForTest();
  setViewport(WIDTH, HEIGHT);
  setScrollY(0);
  petCardRenders.length = 0;
});

afterEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: originalInnerHeight, configurable: true });
  delete (window as unknown as { scrollY?: number }).scrollY;
});

describe('母本长列表虚拟化（已收集 198 条）', () => {
  test('首帧与静置后都只挂视口窗口行（远小于 198），空闲不再逐片爬升到全量', async () => {
    const data = makeDataset();
    renderView(data, 'collected');

    const initial = screen.getAllByTestId('mother-chain-row').length;
    // 竖屏 390×844：可见约 8 行 + overscan 1 行 ≈ 9 行 × 4 列 = 36~40 张（上限给到 48）
    expect(initial).toBeGreaterThan(0);
    expect(initial).toBeLessThanOrEqual(48);
    expect(initial).toBeLessThan(198 / 2);

    // 等 160ms：旧实现会在空闲任务里一路追加到 198 行；新契约必须保持有界
    await settle(160);
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(initial);
    expect(screen.queryAllByTestId('mother-chain-skeleton')).toHaveLength(0);

    // 分区外壳/标题仍齐全（6 个蛋组），内容不是被削减
    expect(screen.getAllByTestId('mother-chain-group-title')).toHaveLength(6);
    // 摘要仍是真实全量计数
    expect(screen.getByTestId('mother-chain-summary').textContent).toContain('已收集 198');
  });

  test('按图鉴号排序同样只挂窗口行：首帧不整段挂出 198 行，顺序正确且底部可达', async () => {
    const data = makeDataset();
    renderView(data, 'collected');

    act(() => {
      fireEvent.click(screen.getByTestId('mother-sort-number'));
    });
    await settle();

    const list = screen.getByTestId('mother-chain-group-list-all');
    const rows = within(list).getAllByTestId('mother-chain-row');
    // 198 行 → 50 个 grid 行；窗口只挂前 10 行 × 4 列 = 40 张
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(48);
    expect(rows.length).toBeLessThan(198 / 2);
    // 全部（按图鉴号）分区仍在，且首行是第一号
    expect(screen.getByTestId('mother-group-title-all').textContent).toContain('全部（按图鉴号）');
    expect(rows[0].querySelector('article')?.getAttribute('title')).toBe('精灵0');
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(rows.length);
    expect(screen.queryAllByTestId('mother-chain-skeleton')).toHaveLength(0);

    // 静置后不爬升
    await settle(120);
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(rows.length);

    // 滚到底部：最后一行出现，窗口仍有界、总高守恒
    scrollWindowTo(999999);
    await settle();
    const bottomRows = screen.getAllByTestId('mother-chain-row');
    expect(bottomRows.length).toBeGreaterThan(0);
    expect(bottomRows.length).toBeLessThanOrEqual(48);
    const bottomTitles = bottomRows.map((row) => row.querySelector('article')?.getAttribute('title'));
    expect(bottomTitles).toContain('精灵197');
    expect(bottomTitles).not.toContain('精灵0');
    expectSectionConservation('mother-chain-group-list-all', 198, 4);
  });

  test('按蛋组滚动到中部/底部：窗口平移、旧行回收、目标行可见、每个分区上下占位守恒', async () => {
    const data = makeDataset();
    renderView(data, 'collected');

    const initialFirst = screen.getAllByTestId('mother-chain-row')[0];
    expect(initialFirst.querySelector('article')?.getAttribute('title')).toBe('精灵0');
    // 首屏：第 1 分区 33 条全挂出来（9 行），第 2 分区只挂 1 行；第 3 分区还早
    for (let groupId = 1; groupId <= 6; groupId += 1) {
      expectSectionConservation(`mother-chain-group-list-${groupId}`, 33, 4);
    }
    expect(screen.getByTestId('mother-chain-group-list-3').querySelectorAll('[data-testid="mother-chain-row"]')).toHaveLength(0);

    // 滚到中部（落进第 3 个蛋组分区的第 4 行附近）
    scrollWindowTo(2360);
    await settle();

    const midTitles = rowTitles();
    expect(midTitles).toContain('精灵86');
    expect(midTitles.length).toBeLessThanOrEqual(60);
    expect(midTitles).not.toContain('精灵0');
    // 旧行被回收：原来挂在 DOM 的第一张卡已脱离文档
    expect(initialFirst.isConnected).toBe(false);
    // 第 3 分区有上方占位（前面的行已卸载），第 2 分区完全在视口上方，整段占位撑住高度
    const third = expectSectionConservation('mother-chain-group-list-3', 33, 4);
    expect(third.top).toBeGreaterThan(0);
    expect(third.liCount).toBeGreaterThan(0);
    expect(third.liCount).toBeLessThan(33);
    const second = expectSectionConservation('mother-chain-group-list-2', 33, 4);
    expect(second.liCount).toBe(0);
    expect(second.top).toBe(9 * fallbackMotherRowMetrics(false).stride - fallbackMotherRowMetrics(false).gap);
    expect(second.bottom).toBe(0);
    // 第 5/6 分区在视口下方：没有卡片，整段占位在底部
    for (const groupId of [5, 6]) {
      const below = expectSectionConservation(`mother-chain-group-list-${groupId}`, 33, 4);
      expect(below.liCount).toBe(0);
      expect(below.top).toBe(0);
      expect(below.bottom).toBe(9 * fallbackMotherRowMetrics(false).stride - fallbackMotherRowMetrics(false).gap);
    }

    // 滚到底部
    scrollWindowTo(999999);
    await settle();
    const bottomTitles = rowTitles();
    expect(bottomTitles).toContain('精灵197');
    expect(bottomTitles.length).toBeLessThanOrEqual(48);
    expect(bottomTitles).not.toContain('精灵86');
    for (let groupId = 1; groupId <= 6; groupId += 1) {
      expectSectionConservation(`mother-chain-group-list-${groupId}`, 33, 4);
    }
    const last = expectSectionConservation('mother-chain-group-list-6', 33, 4);
    expect(last.bottom).toBe(0);
    expect(last.top).toBeGreaterThan(0);
    // 底部的最后一行就在 DOM 里
    expect(
      within(screen.getByTestId('mother-chain-group-list-6'))
        .getAllByTestId('mother-chain-row')
        .some((row) => row.querySelector('article')?.getAttribute('title') === '精灵197'),
    ).toBe(true);
  });

  test('搜索 / 清空 / 切回筛选：结果正确且挂载行数始终有界', async () => {
    const data = makeDataset();
    renderView(data, 'collected');
    scrollWindowTo(2360);
    await settle();

    const search = screen.getByTestId('mother-search');
    fireEvent.change(search, { target: { value: '精灵86' } });
    await settle(120);
    let rows = screen.getAllByTestId('mother-chain-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector('article')?.getAttribute('title')).toBe('精灵86');

    // 清空搜索：恢复 198 条，但仍只挂窗口（不整段挂出、空闲不爬升）
    fireEvent.change(search, { target: { value: '' } });
    await settle(160);
    rows = screen.getAllByTestId('mother-chain-row');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(48);
    expect(screen.queryAllByTestId('mother-chain-skeleton')).toHaveLength(0);
    await settle(120);
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(rows.length);

    // 回到顶部：首条仍是精灵0
    scrollWindowTo(0);
    await settle();
    expect(rowTitles()[0]).toBe('精灵0');

    // 切到未收集：11 条全部可见；再切回已收集：有界窗口
    act(() => {
      fireEvent.click(screen.getByTestId('mother-chain-filter-uncollected'));
    });
    await settle();
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(11);

    act(() => {
      fireEvent.click(screen.getByTestId('mother-chain-filter-collected'));
    });
    await settle(160);
    rows = screen.getAllByTestId('mother-chain-row');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(48);
    expect(screen.queryAllByTestId('mother-chain-skeleton')).toHaveLength(0);
    expect(screen.getByTestId('mother-chain-summary').textContent).toContain('已收集 198');
  });

  test('切到收集中后不再挂链清单行；切回已收集仍有界', async () => {
    const data = makeDataset();
    renderView(data, 'collected');
    act(() => {
      fireEvent.click(screen.getByTestId('mother-chain-filter-collecting'));
    });
    await settle();
    expect(screen.queryAllByTestId('mother-chain-row')).toHaveLength(0);
    expect(screen.getByTestId('mother-collecting-shell')).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByTestId('mother-chain-filter-collected'));
    });
    await settle(120);
    const rows = screen.getAllByTestId('mother-chain-row');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(48);
  });
});

describe('母本行 memo 化（点计划不重渲染整个窗口）', () => {
  test('198 条未收集：点计划/取消只重渲染对应一行，计划计数与状态正确', async () => {
    const data = makeMissingDataset(198);
    petCardRenders.length = 0;
    renderView(data, 'missing');
    const mounted = screen.getAllByTestId('mother-chain-row').length;
    expect(mounted).toBeGreaterThan(0);
    expect(mounted).toBeLessThanOrEqual(48);
    expect(within(screen.getByTestId('mother-chain-group-list-1')).getAllByTestId('mother-chain-row')).toHaveLength(mounted);

    // 清掉首屏挂载计数，点第一张卡的计划按钮
    petCardRenders.length = 0;
    const firstRow = screen.getAllByTestId('mother-chain-row')[0];
    const firstTitle = firstRow.querySelector('article')?.getAttribute('title') ?? '';
    expect(firstTitle).toBe('缺0');

    act(() => {
      fireEvent.click(within(firstRow).getByTestId('mother-plan-toggle'));
    });

    expect(getMotherPlan()).toEqual(['egg:2000']);
    expect(firstRow).toHaveAttribute('data-mother-status', 'planned');
    expect(within(firstRow).getByTestId('mother-plan-toggle')).toHaveAttribute('aria-pressed', 'true');
    expect(within(firstRow).getByTestId('mother-plan-toggle')).toHaveTextContent('已计划');
    // 其它窗口行保持未计划
    const buttons = screen.getAllByTestId('mother-plan-toggle');
    expect(buttons.filter((button) => button.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
    for (const row of screen.getAllByTestId('mother-chain-row').slice(1)) {
      expect(row).toHaveAttribute('data-mother-status', 'uncollected');
    }
    // 只有被点的那一行重渲染了卡片（不是整个窗口）
    expect(petCardRenders).toEqual([firstTitle]);

    // 取消计划：同样只有这一行重渲染
    petCardRenders.length = 0;
    act(() => {
      fireEvent.click(within(firstRow).getByTestId('mother-plan-toggle'));
    });
    expect(getMotherPlan()).toEqual([]);
    expect(firstRow).toHaveAttribute('data-mother-status', 'uncollected');
    expect(within(firstRow).getByTestId('mother-plan-toggle')).toHaveAttribute('aria-pressed', 'false');
    expect(within(firstRow).getByTestId('mother-plan-toggle')).toHaveTextContent('计划');
    expect(buttons.filter((button) => button.getAttribute('aria-pressed') === 'true')).toHaveLength(0);
    expect(petCardRenders).toEqual([firstTitle]);
  });

  test('已收集 198 条滚动后点窗口内计划不适用（已收集只显示查看），但滚动平移不重渲染已挂卡片', async () => {
    // 已收集卡的按钮是「查看」；这里验证滚动窗口平移时留存的卡片不重新渲染（只有新进入窗口的行挂载）
    const data = makeDataset();
    renderView(data, 'collected');
    // status→collected 的同步 effect 会多跑一次渲染（uncollected 空/少量 → collected），先等稳定
    await settle();
    expect(screen.getAllByTestId('mother-chain-row').length).toBeLessThanOrEqual(48);

    petCardRenders.length = 0;
    scrollWindowTo(2360);
    await settle();
    // 新窗口里的卡片：留存的旧卡不重渲染，只渲染新挂载的卡
    const mountedNow = screen.getAllByTestId('mother-chain-row').length;
    expect(petCardRenders.length).toBeGreaterThan(0);
    expect(petCardRenders.length).toBeLessThanOrEqual(mountedNow);
    // 至少有一个新进入窗口的卡被渲染，且不是全部窗口都重渲染（精灵86 所在的窗口行是新挂载的）
    expect(petCardRenders).toContain('精灵86');
    // 留存卡（如果窗口有重叠）：第二次滚动一小段只平移……
    petCardRenders.length = 0;
    scrollWindowTo(2600);
    await settle();
    expect(petCardRenders.length).toBeLessThan(mountedNow);
  });
});

describe('母本内部滚动容器（横屏 .collection-main）', () => {
  test('捕获阶段收到内部滚动后窗口平移且总高守恒', async () => {
    const data = makeDataset();
    renderView(data, 'collected');
    const main = document.querySelector('.collection-main') as HTMLElement;
    expect(main).toBeTruthy();

    // jsdom 没有布局：把 .collection-main 伪装成可滚容器
    main.style.overflowY = 'auto';
    let scrollTopValue = 0;
    Object.defineProperty(main, 'scrollTop', {
      configurable: true,
      get: () => scrollTopValue,
      set: (value: number) => {
        scrollTopValue = value;
      },
    });
    Object.defineProperty(main, 'clientHeight', { configurable: true, value: 390 });
    Object.defineProperty(main, 'scrollHeight', { configurable: true, value: 100000 });

    const first = screen.getAllByTestId('mother-chain-row')[0];
    expect(first.querySelector('article')?.getAttribute('title')).toBe('精灵0');

    // 内部滚动（不冒泡，只能靠 document 捕获阶段收到）滚到第 3 个蛋组分区
    scrollTopValue = 2360;
    await act(async () => {
      main.dispatchEvent(new Event('scroll', { bubbles: false }));
      await new Promise((resolve) => setTimeout(resolve, 80));
    });

    const titles = rowTitles();
    expect(titles).toContain('精灵86');
    expect(titles.length).toBeLessThanOrEqual(60);
    expect(first.isConnected).toBe(false);
    for (let groupId = 1; groupId <= 6; groupId += 1) {
      expectSectionConservation(`mother-chain-group-list-${groupId}`, 33, 4);
    }
  });
});

describe('母本行虚拟化纯函数', () => {
  test('分区布局：每分区行数 = ceil(条数/列数)，startRow 连续', () => {
    const { sections, totalRows } = layoutMotherSections([33, 33, 33, 10, 1], 4);
    expect(sections).toEqual([
      { startRow: 0, rows: 9 },
      { startRow: 9, rows: 9 },
      { startRow: 18, rows: 9 },
      { startRow: 27, rows: 3 },
      { startRow: 30, rows: 1 },
    ]);
    expect(totalRows).toBe(31);
  });

  test('占位守恒：窗口在分区内/跨越/完全不落分区（上方、下方）都等于全量高度', () => {
    const stride = 108;
    const gap = 4;
    const layout = { startRow: 9, rows: 5 };
    const full = 5 * 104 + 4 * 4; // 536
    const cases: Array<{ startRow: number; endRow: number; expectedTop: number; expectedBottom: number }> = [
      { startRow: 0, endRow: 10, expectedTop: 0, expectedBottom: 4 * stride }, // 只覆盖首行（local 0..1）
      { startRow: 11, endRow: 13, expectedTop: 2 * stride, expectedBottom: 1 * stride }, // 中间两行（local 2..4）
      { startRow: 12, endRow: 14, expectedTop: 3 * stride, expectedBottom: 0 }, // 尾部两行（local 3..5）
      { startRow: 0, endRow: 9, expectedTop: 0, expectedBottom: full }, // 整个分区在窗口下方
      { startRow: 14, endRow: 30, expectedTop: full, expectedBottom: 0 }, // 整个分区在窗口上方
    ];
    for (const item of cases) {
      const pad = sectionWindowPadding(layout, { startRow: item.startRow, endRow: item.endRow }, stride, gap);
      expect(pad).toEqual({ top: item.expectedTop, bottom: item.expectedBottom });
    }
  });

  test('滚动时仅在可见范围越过窗口缓冲边缘才平移，否则返回原窗口', () => {
    const current = { startRow: 10, endRow: 20 };
    // 可见 12..18 在窗口内且离上下边缘 ≥1 行 → 不平移
    expect(
      computeNextMotherRowWindow(current, { start: 12, end: 18 }, 50, {
        overscan: MOTHER_OVERSCAN_ROWS,
        edgeBuffer: 1,
      }),
    ).toBe(current);
    // 可见范围顶到窗口上边缘 → 以可见范围上下各扩 overscan 重新开窗
    expect(
      computeNextMotherRowWindow(current, { start: 10, end: 17 }, 50, {
        overscan: MOTHER_OVERSCAN_ROWS,
        edgeBuffer: 1,
      }),
    ).toEqual({ startRow: 10 - MOTHER_OVERSCAN_ROWS, endRow: 17 + MOTHER_OVERSCAN_ROWS });
    // 滚到列表末尾：窗口夹到 totalRows
    expect(
      computeNextMotherRowWindow(current, { start: 48, end: 50 }, 50, {
        overscan: MOTHER_OVERSCAN_ROWS,
        edgeBuffer: 1,
      }),
    ).toEqual({ startRow: 48 - MOTHER_OVERSCAN_ROWS, endRow: 50 });
  });

  test('根据分区内容顶边坐标求可见全局行范围（只算与视口相交的分区）', () => {
    const layouts = layoutMotherSections([33, 33, 33], 4).sections;
    const stride = 108;
    const gap = 4;
    const tops = fallbackSectionContentTops(layouts, stride, gap);
    // 首屏 0..844：第 1 分区 contentTop=28，8 行可见 → 全局 0..8
    expect(visibleMotherRowRangeFromTops(tops, layouts, 0, 844, stride, gap, 27)).toEqual({ start: 0, end: 8 });
    // 第 3 分区内部
    const thirdTop = tops[2];
    expect(
      visibleMotherRowRangeFromTops(tops, layouts, thirdTop + 2 * stride, thirdTop + 2 * stride + 300, stride, gap, 27),
    ).toEqual({ start: 18 + 2, end: 18 + 5 });
    // 远离所有分区 → null
    expect(visibleMotherRowRangeFromTops(tops, layouts, 999999, 1000000, stride, gap, 27)).toBeNull();
  });
});
