import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { MotherGroup } from '../domain/petFilters';
import type { OwnedPet } from '../domain/types';
import { DEFAULT_MOTHER_CRITERIA } from '../domain/motherCriteria';
import { MotherView } from './MotherView';
import { setMotherCriteria } from './motherCriteriaStore';
import { setTargetMode } from './targetModeStore';
import { clearMotherPlan } from './motherPlanStore';
import { setTargetGrade } from './coverageFilterStore';
import { resetPersonalListViewsForTest } from './listViewStore';

/**
 * 母本页整屏 stagger（2026-12-19 PERF3 修复轮）。
 *
 * 线上问题：切「已收集」先提交 2 行种子 → stagger 在种子上先播一轮并记进 seen →
 * 随后窗口扩展到「可见行 + overscan」但 trigger 没变，扩展出来的屏内卡片永远不播。
 * 新契约：
 * - 每次屏幕级 trigger（切筛选/排序/搜索等）后，视口内可见的整屏母本卡（含底部半行、
 *   跨分区网格）按 DOM 顺序一个连续队列各播一次，delay = 0,35,70,…；
 * - overscan 等屏外行不播；
 * - 普通滚动平移窗口新挂出来的行不播；
 * - 同一屏内无关重渲染（如点计划）不重播已播节点。
 *
 * jsdom 没有布局：给行元素提供确定性的 getBoundingClientRect（按所在分区/行/列排布），
 * 让 useFirstScreenStagger 走「有真实布局」分支；MotherView 自己的窗口仍走 fallback 几何。
 */

interface AnimCall {
  el: Element;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
}
let animCalls: AnimCall[] = [];
const originalAnimate = Element.prototype.animate;
const originalRect = Element.prototype.getBoundingClientRect;
const originalInnerWidth = window.innerWidth;
const originalInnerHeight = window.innerHeight;

const WIDTH = 390;
const HEIGHT = 844;
const ROW_HEIGHT = 104;
const ROW_STRIDE = 108;
const SECTION_MOCK_GAP = 400;

/** 每个分区在 mock 布局里的纵向起点：ul 序号 × 400（保证一屏能跨多个分区） */
function mockRowRect(this: Element): DOMRect {
  const el = this as HTMLElement;
  if (el.dataset.testid !== 'mother-chain-row') {
    return originalRect.call(this);
  }
  const ul = el.closest('ul');
  if (!ul) return originalRect.call(this);
  const lists = Array.from(document.querySelectorAll('[data-testid^="mother-chain-group-list-"]'));
  const ulIndex = Math.max(0, lists.indexOf(ul));
  const match = /repeat\((\d+)/.exec((ul as HTMLElement).style.gridTemplateColumns || '');
  const columns = Math.max(1, match ? Number(match[1]) : 4);
  const padTop = parseFloat((ul as HTMLElement).style.paddingTop) || 0;
  const index = Array.from(ul.children).indexOf(el);
  const row = Math.floor(index / columns);
  const top = ulIndex * SECTION_MOCK_GAP + padTop + row * ROW_STRIDE;
  const rect = {
    x: 0,
    y: top,
    top,
    bottom: top + ROW_HEIGHT,
    left: 0,
    right: 80,
    width: 80,
    height: ROW_HEIGHT,
    toJSON: () => ({}),
  };
  return rect as DOMRect;
}

function rowCalls(): AnimCall[] {
  return animCalls.filter(
    (call) => (call.el as HTMLElement).dataset?.testid === 'mother-chain-row',
  );
}

function rowRects(): Array<{ li: HTMLElement; rect: DOMRect }> {
  return screen.getAllByTestId('mother-chain-row').map((li) => ({
    li,
    rect: mockRowRect.call(li),
  }));
}

/** 与 useStagger 相同的可见判断：与视口纵向范围有交集（含底部只露出一部分的半行） */
function visibleRowEls(bounds: { top: number; bottom: number }): HTMLElement[] {
  return rowRects()
    .filter(({ rect }) => rect.bottom > bounds.top && rect.top < bounds.bottom)
    .map(({ li }) => li);
}

function makeDataset(): { motherGroups: MotherGroup[]; owned: OwnedPet[]; eggGroupNames: Record<number, string> } {
  const total = 209;
  const owned: OwnedPet[] = Array.from({ length: total }, (_, i) => ({
    gameId: 1000 + i,
    name: `精灵${i}`,
    gender: i < 198 ? '母' : '公',
    nature: '固执',
    voiceDb: 100,
    medalBody: '大块头',
    weightPercent: 100,
    isShiny: false,
    account: '账号甲',
  }));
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
      // 20 个蛋组：已收集每组 9~10 条（>4 列，各占 3 个 grid 行），一屏可见会跨多个分区
      eggGroups: [1 + (i % 20)],
      memberIndexes: [i],
    };
  });
  return {
    motherGroups,
    owned,
    eggGroupNames: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, `蛋组${i + 1}`])),
  };
}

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

function renderView(
  data: { motherGroups: MotherGroup[]; owned: OwnedPet[]; eggGroupNames?: Record<number, string> },
  status: 'missing' | 'collecting' | 'collected',
) {
  return render(
    <MotherView
      owned={data.owned}
      searchIndex={new Map()}
      eggGroupNames={data.eggGroupNames ?? { 1: '蛋组1' }}
      motherGroups={data.motherGroups}
      mode="perfect"
      status={status}
    />,
  );
}

function setScrollY(value: number) {
  Object.defineProperty(window, 'scrollY', { value, configurable: true, writable: true });
}

async function settle(ms = 80) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

beforeEach(() => {
  clearMotherPlan();
  setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA });
  setTargetMode('perfect');
  setTargetGrade('大婉');
  resetPersonalListViewsForTest();
  Object.defineProperty(window, 'innerWidth', { value: WIDTH, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: HEIGHT, configurable: true });
  setScrollY(0);
  animCalls = [];
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: function animate(this: Element, frames: Keyframe[], options?: KeyframeAnimationOptions) {
      animCalls.push({ el: this, frames, options: options ?? {} });
      return { cancel: () => {}, finished: Promise.resolve() };
    },
  });
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value: mockRowRect,
  });
});

afterEach(() => {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: originalAnimate,
  });
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value: originalRect,
  });
  Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: originalInnerHeight, configurable: true });
  delete (window as unknown as { scrollY?: number }).scrollY;
});

describe('MotherView 整屏 stagger（虚拟化窗口下）', () => {
  test('切已收集：整屏可见（跨分区 + 底部半行）只取前 8 张各播一次，delay 24ms 连续，屏外 overscan 不播', async () => {
    const data = makeDataset();
    renderView(data, 'missing');
    await settle();
    animCalls = [];

    act(() => {
      fireEvent.click(screen.getByTestId('mother-chain-filter-collected'));
    });
    await settle();

    const bounds = { top: 0, bottom: HEIGHT };
    const allRows = rowRects();
    const visible = visibleRowEls(bounds);
    const visibleSet = new Set(visible);
    const offscreen = allRows.map(({ li }) => li).filter((li) => !visibleSet.has(li));
    const gridCount = new Set(visible.map((li) => li.closest('ul'))).size;

    // 屏内可见应覆盖多个分区、且包含底部只露出一部分的半行（rect.bottom > 视口底）
    expect(gridCount).toBeGreaterThanOrEqual(2);
    expect(visible.some((li) => mockRowRect.call(li).bottom > HEIGHT)).toBe(true);
    // 窗口里还有屏外 overscan 行（不播）
    expect(offscreen.length).toBeGreaterThan(0);
    expect(allRows.length).toBeLessThan(198);

    const calls = rowCalls();
    const expected = visible.slice(0, 8);
    expect(visible.length).toBeGreaterThan(8);
    // 只给前 8 张可见卡错峰；调用顺序 = 可见卡的 DOM 顺序；delay 0,24,48,…；时长 180ms
    expect(calls.map((call) => call.el)).toEqual(expected);
    expect(calls).toHaveLength(8);
    expect(calls.map((call) => Number(call.options.delay))).toEqual(
      expected.map((_, index) => index * 24),
    );
    expect(calls.every((call) => Number(call.options.duration) === 180)).toBe(true);
    // 位移仅 6px，无过冲
    expect(calls.every((call) => call.frames[0]?.translate === '0 6px')).toBe(true);
    expect(calls.every((call) => call.frames[1]?.translate === '0 0')).toBe(true);
    // 第 9 张及以后的可见卡、屏外 overscan 行都不播
    for (const li of [...visible.slice(8), ...offscreen]) {
      expect(calls.some((call) => call.el === li)).toBe(false);
    }
  });

  test('已收集下切按图鉴号：整屏可见 32 张（含半行）只取前 8 张错峰，overscan 4 张不播', async () => {
    const data = makeDataset();
    renderView(data, 'collected');
    await settle();
    animCalls = [];

    act(() => {
      fireEvent.click(screen.getByTestId('mother-sort-number'));
    });
    await settle();

    const visible = visibleRowEls({ top: 0, bottom: HEIGHT });
    const calls = rowCalls();
    // 单分区按图鉴号：窗口 9 行×4=36 张，屏内可见 8 行（第 8 行只露半行）=32 张，仅前 8 张播，overscan 1 行=4 张不播
    expect(visible).toHaveLength(32);
    const expected = visible.slice(0, 8);
    expect(calls).toHaveLength(8);
    expect(calls.map((call) => call.el)).toEqual(expected);
    expect(calls.map((call) => call.options.delay)).toEqual(
      expected.map((_, index) => index * 24),
    );
    expect(calls.every((call) => Number(call.options.duration) === 180)).toBe(true);
    const visibleSet = new Set(visible);
    const offscreen = rowRects()
      .map(({ li }) => li)
      .filter((li) => !visibleSet.has(li));
    expect(offscreen.length).toBe(4);
    for (const li of offscreen) {
      expect(calls.some((call) => call.el === li)).toBe(false);
    }
  });

  test('切回未收集：11 张可见卡只取前 8 张错峰（不沿用上一屏的 seen）', async () => {
    const data = makeDataset();
    renderView(data, 'collected');
    await settle();
    animCalls = [];

    act(() => {
      fireEvent.click(screen.getByTestId('mother-chain-filter-uncollected'));
    });
    await settle();

    const visible = visibleRowEls({ top: 0, bottom: HEIGHT });
    const calls = rowCalls();
    expect(visible).toHaveLength(11);
    const expected = visible.slice(0, 8);
    expect(calls).toHaveLength(8);
    expect(calls.map((call) => call.el)).toEqual(expected);
    expect(calls.map((call) => call.options.delay)).toEqual(
      expected.map((_, index) => index * 24),
    );
  });

  test('普通滚动导致窗口平移：新挂出来的行不播 stagger', async () => {
    const data = makeDataset();
    renderView(data, 'collected');
    await settle();
    const initialRowCount = screen.getAllByTestId('mother-chain-row').length;
    expect(initialRowCount).toBeLessThan(198);
    animCalls = [];

    // 向下滚动（jsdom 走 window fallback 几何），窗口平移到后面的分区
    setScrollY(1400);
    act(() => {
      fireEvent.scroll(window);
    });
    await settle(120);

    const newRows = screen.getAllByTestId('mother-chain-row');
    expect(newRows.length).toBeGreaterThan(0);
    expect(newRows.length).toBeLessThan(198);
    // 新挂出来的行、以及所有留存行都不应再播动画
    expect(rowCalls()).toHaveLength(0);
  });

  test('同一屏内点计划（无关重渲染）不重播已播节点', async () => {
    const data = makeMissingDataset(198);
    renderView(data, 'missing');
    await settle();
    const firstCalls = rowCalls().length;
    expect(firstCalls).toBeGreaterThan(0);

    animCalls = [];
    act(() => {
      fireEvent.click(screen.getAllByTestId('mother-plan-toggle')[0]);
    });
    await settle();
    expect(rowCalls()).toHaveLength(0);
    expect(screen.getAllByTestId('mother-chain-row')[0]).toHaveAttribute('data-mother-status', 'planned');
  });
});
