import { act, fireEvent, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { MotherGroup } from '../domain/petFilters';
import { DEFAULT_MOTHER_CRITERIA } from '../domain/motherCriteria';
import { MotherView } from './MotherView';
import { setMotherCriteria } from './motherCriteriaStore';
import { setTargetMode } from './targetModeStore';
import { clearMotherPlan } from './motherPlanStore';
import { resetPersonalListViewsForTest } from './listViewStore';
import { MOTHER_OVERSCAN_ROWS, fallbackMotherRowMetrics } from './motherChainVirtual';

/**
 * 母本长列表行级虚拟化契约（2026-12-19 PERF3；取代 2026-11-25 的「首帧 2 组 + 骨架，空闲补齐到 10 组」）。
 *
 * 旧行为把全部分区的全部卡片逐步挂满 DOM（宽横屏 300 条 = 300 行常驻）；
 * 现在只挂视口附近的行（窗口 + overscan 行），上下用等高 padding 撑住全量高度，
 * 分区外壳/标题全部保留，滚动平移窗口、旧行回收，DOM 行数有界且内容完整可达。
 */

/** 模拟宽横屏（匹配 contains('landscape')）；jsdom 没有 matchMedia。 */
function stubWideLandscape(): () => void {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query.includes('landscape'),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
}

const CHAINS_PER_GROUP = 30;
const GROUP_COUNT = 10;
const TOTAL_CHAINS = CHAINS_PER_GROUP * GROUP_COUNT; // 300

/** 10 个蛋组、每组 30 条链：宽横屏容量 6 时每组 5 个 grid 行，共 50 行，远超首屏窗口。 */
const groups: MotherGroup[] = Array.from({ length: GROUP_COUNT }).flatMap((_, groupIndex) => {
  const groupId = groupIndex + 1;
  return Array.from({ length: CHAINS_PER_GROUP }, (_, i) => {
    const id = groupId * 1000 + i;
    return {
      chainKey: `egg:${id}`,
      eggGameId: id,
      collected: false,
      quality: false,
      motherClass: null,
      formLabel: `测试精灵${id}`,
      number: String(groupIndex * CHAINS_PER_GROUP + i + 1).padStart(3, '0'),
      eggGroups: [groupId],
      memberIndexes: [],
    };
  });
});

const eggGroupNames = Object.fromEntries(
  Array.from({ length: GROUP_COUNT }, (_, index) => [index + 1, `蛋组${index + 1}`]),
);

function viewProps() {
  return {
    owned: [],
    searchIndex: new Map<string, string>(),
    eggGroupNames,
    motherGroups: groups,
    mode: 'perfect' as const,
    status: 'missing' as const,
  };
}

function renderView() {
  return render(<MotherView {...viewProps()} />);
}

/** 带 Profiler 渲染：每次提交记录「当时屏上有几行卡片」 */
function renderViewProfiled(commits: number[]) {
  return render(
    <Profiler
      id="mothers"
      onRender={() => {
        commits.push(document.querySelectorAll('[data-testid="mother-chain-row"]').length);
      }}
    >
      <MotherView {...viewProps()} />
    </Profiler>,
  );
}

/** 当前宽横屏容量（由第一份分区 ul 的 data-chain-capacity 读出） */
function capacity(): number {
  const lists = screen.getAllByTestId(/^mother-chain-group-list-/);
  return Number(lists[0].getAttribute('data-chain-capacity'));
}

/** 首屏 + overscan 的窗口上界：(ceil(768/108) + MOTHER_OVERSCAN_ROWS) 行 × 列数 */
function maxMountedRows(cols: number): number {
  const stride = fallbackMotherRowMetrics(false).stride;
  const visibleRows = Math.ceil(768 / stride);
  return (visibleRows + MOTHER_OVERSCAN_ROWS) * cols;
}

function setWindowScrollY(value: number) {
  Object.defineProperty(window, 'scrollY', { value, configurable: true, writable: true });
}

async function settle(ms = 60) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function parsePx(value: string): number {
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

let restoreMatchMedia: () => void;

beforeEach(() => {
  clearMotherPlan();
  setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA });
  setTargetMode('perfect');
  resetPersonalListViewsForTest();
  restoreMatchMedia = stubWideLandscape();
});

afterEach(() => {
  restoreMatchMedia();
  delete (window as unknown as { scrollY?: number }).scrollY;
});

describe('母本列表窗口虚拟化（宽横屏 300 条）', () => {
  test('首帧只挂窗口行（无骨架、无显示更多），10 个分区标题仍全部齐全', () => {
    renderView();
    const cols = capacity();
    expect(cols).toBe(6);

    const rows = screen.getAllByTestId('mother-chain-row');
    // 首屏窗口（可见行 + overscan）≈ 8~9 行 × 6 列 = 48~54 张；全量 300 张不挂
    expect(rows.length).toBeLessThanOrEqual(maxMountedRows(cols));
    expect(rows.length).toBeGreaterThan(cols * 4);
    expect(rows.length).toBeLessThan(TOTAL_CHAINS / 2);

    // 旧机制（2 组 + 8 个骨架、空闲补齐）被行级窗口取代
    expect(screen.queryAllByTestId('mother-chain-skeleton')).toHaveLength(0);
    expect(screen.queryByTestId('mother-chain-show-more')).toBeNull();
    // 分区外壳与标题一个不少（内容完整可达，不靠削减分区）
    expect(screen.getAllByTestId('mother-chain-group-title')).toHaveLength(GROUP_COUNT);
    expect(screen.getAllByTestId(/^mother-chain-group-list-/)).toHaveLength(GROUP_COUNT);

    // 后面的分区没有卡片，但用等高占位撑住（上/下 padding 至少一侧 > 0）
    const later = screen.getByTestId('mother-chain-group-list-8');
    expect(later.querySelectorAll('[data-testid="mother-chain-row"]')).toHaveLength(0);
    expect(parsePx(later.style.paddingTop) + parsePx(later.style.paddingBottom)).toBeGreaterThan(0);
  });

  test('静置后行数不爬升；滚到底部窗口平移、旧行卸载，每分区上下占位守恒总高', async () => {
    renderView();
    const cols = capacity();
    const initialCount = screen.getAllByTestId('mother-chain-row').length;
    expect(initialCount).toBeGreaterThan(cols * 4);
    expect(initialCount).toBeLessThanOrEqual(maxMountedRows(cols));

    // 空闲等待：旧实现会逐片补齐到 300；新契约必须保持不变
    await settle(160);
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(initialCount);

    const firstRow = screen.getAllByTestId('mother-chain-row')[0];
    // 滚到列表末尾（jsdom 无滚动夹取，超界按列表底行处理）
    setWindowScrollY(999999);
    act(() => {
      fireEvent.scroll(window);
    });
    await settle(80);

    const rows = screen.getAllByTestId('mother-chain-row');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(maxMountedRows(cols));
    const titles = rows.map((row) => row.querySelector('article')?.getAttribute('title'));
    expect(titles).toContain('测试精灵10029'); // 最后一组最后一条
    expect(titles).not.toContain('测试精灵1000'); // 首条已卸载
    expect(firstRow.isConnected).toBe(false);

    // 每个分区：paddingTop + 窗口行高 + paddingBottom = 全量 5 行高度（5*104 + 4*4 = 536）
    const metrics = fallbackMotherRowMetrics(false);
    const totalGroups = CHAINS_PER_GROUP;
    const totalRows = Math.ceil(totalGroups / cols); // 5
    const fullHeight = totalRows * metrics.height + (totalRows - 1) * metrics.gap;
    for (let groupId = 1; groupId <= GROUP_COUNT; groupId += 1) {
      const list = screen.getByTestId(`mother-chain-group-list-${groupId}`);
      const liCount = list.querySelectorAll('[data-testid="mother-chain-row"]').length;
      const renderedRows = liCount > 0 ? Math.ceil(liCount / cols) : 0;
      const top = parsePx(list.style.paddingTop);
      const bottom = parsePx(list.style.paddingBottom);
      const windowHeight =
        renderedRows > 0 ? renderedRows * metrics.height + (renderedRows - 1) * metrics.gap : 0;
      expect(top + windowHeight + bottom).toBe(fullHeight);
    }
    // 首分区完全在视口上方：整段占位在 paddingTop；末分区滚到底后 paddingBottom 归零
    const firstList = screen.getByTestId('mother-chain-group-list-1');
    expect(firstList.querySelectorAll('[data-testid="mother-chain-row"]')).toHaveLength(0);
    expect(parsePx(firstList.style.paddingTop)).toBe(fullHeight);
    const lastList = screen.getByTestId('mother-chain-group-list-10');
    expect(parsePx(lastList.style.paddingBottom)).toBe(0);
    expect(parsePx(lastList.style.paddingTop)).toBeGreaterThan(0);
  });

  /**
   * 旧回归（PERF-01）：换搜索词后的第一次提交不能先把旧的全量/整屏铺一遍。
   * 现在任何一次提交的挂载行数都必须 ≤ 窗口上界；且滚到底部后再搜索，第一次提交仍是首屏窗口大小。
   */
  test('任何提交挂载行数都有界；滚到底部后换搜索词的第一次提交回到首屏窗口', async () => {
    const commits: number[] = [];
    renderViewProfiled(commits);
    await settle(120);
    const cols = capacity();
    expect(commits.length).toBeGreaterThan(0);
    expect(Math.max(...commits)).toBeLessThanOrEqual(maxMountedRows(cols));

    // 先滚到底部（窗口位于列表末尾）
    setWindowScrollY(999999);
    act(() => {
      fireEvent.scroll(window);
    });
    await settle(80);

    commits.length = 0;
    fireEvent.change(screen.getByTestId('mother-search'), { target: { value: '测试精灵' } });
    await settle(160);

    expect(commits.length).toBeGreaterThan(0);
    // 第一次提交已按新签名的首屏窗口渲染，而不是旧窗口或全量
    expect(commits[0]).toBeLessThanOrEqual(maxMountedRows(cols));
    expect(Math.max(...commits)).toBeLessThanOrEqual(maxMountedRows(cols));
    expect(screen.getAllByTestId('mother-chain-row').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('mother-chain-row').length).toBeLessThanOrEqual(maxMountedRows(cols));
  });
});
