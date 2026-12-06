import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { emptyEggWorkflow } from '../../shared/eggWorkflow';
import { EggMatchingHub } from './EggMatchingHub';

/**
 * 蛋仓屏「返回」的去向（2026-11-25 U3）。
 *
 * 原来 `EggMatchingHub` 里写死 `setPage(null)`：不管从哪进来，返回都掉回换蛋页。
 * U2 加了「我的 → 蛋仓」直达入口后，这会把用户送回换蛋页 —— 所以返回目标改成可传参。
 *
 * 2026-12-07 四段控件（PR#74）：蛋仓不再在竖屏跳「独立屏」——页头常驻、蛋仓段点亮，
 * 竖屏没有返回按钮，点「我的收集」就地切回；返回去向仍由横屏右侧标题栏的返回按钮
 * （`EggStockPanel` 的 `railBack` → `leaveStock`）交给 `onStockBack`。
 * 所以下面「返回后回到哪里」的三条断言在横屏下验证；竖屏的新交互单独覆盖。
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

const originalMatchMedia = window.matchMedia;
/** 模拟横屏（≥1120 的宽横屏会进三栏，但「是否横屏」只看 orientation，这里统一按横屏）。 */
function setOrientation(landscape: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('landscape') ? landscape : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  if (originalMatchMedia) window.matchMedia = originalMatchMedia;
  else delete (window as unknown as { matchMedia?: typeof window.matchMedia }).matchMedia;
  window.localStorage.clear();
});

test('竖屏四段控件：蛋仓入口点亮并就地显示蛋仓，点「我的收集」切回，没有「‹ 返回」', () => {
  const view = render(<EggMatchingHub {...props} />);
  const header = screen.getByTestId('egg-hub-header');
  const stockEntry = within(header).getByRole('button', { name: /^蛋仓/ });
  expect(stockEntry).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(stockEntry);
  // 竖屏切蛋仓时页头会换一个分支渲染，节点会重建，必须重新查一次
  const openedHeader = screen.getByTestId('egg-hub-header');
  expect(within(openedHeader).getByRole('button', { name: /^蛋仓/ })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('egg-stock-filter-chips')).toBeTruthy();
  // 页头常驻、竖屏不给返回按钮：返回靠四段控件里的「我的收集」
  expect(screen.queryByRole('button', { name: '‹ 返回' })).toBeNull();
  fireEvent.click(within(openedHeader).getByRole('button', { name: '我的收集' }));
  expect(screen.getByTestId('egg-hub-search-row')).toBeTruthy();
  expect(screen.queryByTestId('egg-stock-filter-chips')).toBeNull();
  view.unmount();
});

test('从「我的」进蛋仓：横屏标题栏点返回回「我的」（调用方给的去向），不掉回换蛋页', () => {
  setOrientation(true);
  const onStockBack = vi.fn();
  const view = render(<EggMatchingHub {...props} openStock onStockBack={onStockBack} stockBackLabel="返回我的" />);
  expect(screen.getByRole('heading', { name: '我的蛋仓' })).toBeTruthy();
  expect(screen.getByTestId('egg-stock-rail-back')).toHaveTextContent('返回我的');
  fireEvent.click(screen.getByTestId('egg-stock-rail-back'));
  expect(onStockBack).toHaveBeenCalledTimes(1);
  // 去向由调用方决定：本组件不自己跳回换蛋页（跳走是调用方的事）
  expect(screen.queryByText('我的收集')).toBeNull();
  view.unmount();
});

test('没传去向时返回仍然回换蛋页（现有行为不变）', () => {
  setOrientation(true);
  const view = render(<EggMatchingHub {...props} openStock />);
  expect(screen.getByTestId('egg-stock-rail-back')).toHaveTextContent('返回换蛋');
  fireEvent.click(screen.getByTestId('egg-stock-rail-back'));
  expect(screen.getByText('我的收集')).toBeTruthy();
  expect(screen.getByText('集市')).toBeTruthy();
  expect(screen.queryByTestId('egg-stock-rail')).toBeNull();
  view.unmount();
});

test('「我的换蛋」那屏的返回不受影响，始终回换蛋页', () => {
  setOrientation(true);
  const onStockBack = vi.fn();
  const view = render(<EggMatchingHub {...props} onStockBack={onStockBack} stockBackLabel="返回我的" />);
  fireEvent.click(screen.getByTestId('egg-hub-page-tasks'));
  expect(screen.getByRole('heading', { name: '我的换蛋' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '‹ 返回' }));
  expect(onStockBack).not.toHaveBeenCalled();
  expect(screen.getByText('我的收集')).toBeTruthy();
  view.unmount();
});

/** 「我的」页的简化替身：把 onStockBack 接成「回到我的」。 */
function ProfileWithStockEntry() {
  const [here, setHere] = useState<'profile' | 'stock'>('profile');
  return here === 'profile'
    ? <button type="button" onClick={() => setHere('stock')}>去蛋仓（我的页入口）</button>
    : <EggMatchingHub {...props} openStock onStockBack={() => setHere('profile')} stockBackLabel="返回我的" />;
}

test('从「我的」进蛋仓：点返回真的回到「我的」（去向由入口接管，不掉回换蛋页）', () => {
  setOrientation(true);
  render(<ProfileWithStockEntry />);
  fireEvent.click(screen.getByRole('button', { name: '去蛋仓（我的页入口）' }));
  // 真实链路里入口用 openStock 直达蛋仓；这里用同一个 openStock 请求做等价动作
  expect(screen.getByRole('heading', { name: '我的蛋仓' })).toBeTruthy();
  fireEvent.click(screen.getByTestId('egg-stock-rail-back'));
  expect(screen.getByRole('button', { name: '去蛋仓（我的页入口）' })).toBeTruthy();
  expect(screen.queryByText('我的收集')).toBeNull();
});
