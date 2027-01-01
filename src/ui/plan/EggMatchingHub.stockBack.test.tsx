import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { emptyEggWorkflow } from '../../shared/eggWorkflow';
import { EggMatchingHub } from './EggMatchingHub';

/**
 * 2026-12-22 用户口径：「我的 → 我的蛋仓」复用换蛋页的蛋仓。
 * 入口不同不换外壳——横屏都是右侧换蛋入口栏 + 可收起的筛选列，
 * 不再出现「返回我的 / 我的蛋仓」那条单独的蛋仓标题栏。
 */
const mutate = vi.fn().mockResolvedValue(undefined);
const state = emptyEggWorkflow();
vi.mock('./useEggMatching', () => ({
  useEggMatching: () => ({ data: { version: 0, state }, loading: false, busy: false, error: null, refresh: vi.fn(), mutate }),
}));
const props = {
  groupId: 'g', viewerAccountId: 'a',
  species: [{ gameId: 3227, eggGameId: 3227, name: '菊花梨', key: '3227', number: '1', eggGroups: [2] }],
  members: [{ accountId: 'a', displayName: '我' }], snapshots: [],
};

const openStock = () => fireEvent.click(screen.getByTestId('egg-hub-entry-stock'));

const forceLandscape = (): (() => void) => {
  const original = window.matchMedia;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('landscape'), media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return () => { window.matchMedia = original; };
};

test('蛋仓屏有「‹ 返回」、标题和角色切换槽位', () => {
  render(<EggMatchingHub {...props} />);
  openStock();
  // 2026-12-09 用户口径：hub 内蛋仓按 tab 处理，不再显示「‹ 返回」
  expect(screen.queryByRole('button', { name: '‹ 返回' })).toBeNull();
  expect(screen.getByTestId('egg-hub-entry-stock')).toBeTruthy();
  // 2026-12-09 用户口径：hub 内蛋仓是 tab，不渲染标题与角色槽位
  expect(screen.queryByRole('heading', { name: '我的蛋仓' })).toBeNull();
});

test('openStock（我的 → 蛋仓）与点入口进蛋仓，横屏外壳一致：换蛋入口栏 + 筛选列', () => {
  const restore = forceLandscape();
  try {
    const fromProfile = render(<EggMatchingHub {...props} openStock />);
    expect(screen.getByTestId('egg-hub-rail')).toBeTruthy();
    expect(screen.getByTestId('egg-hub-entry-stock').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('egg-store-side-filters')).toBeTruthy();
    expect(screen.queryByTestId('egg-stock-rail')).toBeNull();
    expect(screen.queryByTestId('egg-stock-rail-back')).toBeNull();
    expect(screen.queryByRole('heading', { name: '我的蛋仓' })).toBeNull();
    fromProfile.unmount();

    render(<EggMatchingHub {...props} />);
    openStock();
    expect(screen.getByTestId('egg-hub-rail')).toBeTruthy();
    expect(screen.getByTestId('egg-hub-entry-stock').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('egg-store-side-filters')).toBeTruthy();
    expect(screen.queryByTestId('egg-stock-rail')).toBeNull();
  } finally {
    restore();
  }
});

test('openStock 只回报一次 onStockOpened，入口栏收起筛选仍归换蛋栏控制', () => {
  const restore = forceLandscape();
  try {
    const onStockOpened = vi.fn();
    render(<EggMatchingHub {...props} openStock onStockOpened={onStockOpened} />);
    expect(onStockOpened).toHaveBeenCalledTimes(1);
    const toggle = screen.getByTestId('egg-hub-rail-toggle');
    fireEvent.click(toggle);
    expect(screen.queryByTestId('egg-store-side-filters')).toBeNull();
    fireEvent.click(screen.getByTestId('egg-hub-rail-toggle'));
    expect(screen.getByTestId('egg-store-side-filters')).toBeTruthy();
  } finally {
    restore();
  }
});
