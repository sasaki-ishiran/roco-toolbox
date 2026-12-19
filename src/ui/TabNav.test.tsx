import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { MarketOrderView } from '../api/market';
import { TabNav, type TabId } from './TabNav';
import { resetServerMarketForTest, seedServerMarketForTest } from './market/serverMarketStore';

const order = (id: string, status: MarketOrderView['status']): MarketOrderView => ({
  id,
  listingId: `l-${id}`,
  buyerAccountId: 'buyer',
  sellerAccountId: 'A',
  price: 10,
  status,
  createdAt: 1,
  shippedAt: null,
  remindCount: 0,
  completedAt: null,
  cancelledAt: null,
  eggKey: `e-${id}`,
  eggSnapshot: {},
  listingStatus: 'ordered',
  buyerName: '买家',
  sellerName: '我',
  side: 'sell',
});

beforeEach(() => {
  window.localStorage.clear();
  resetServerMarketForTest();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  resetServerMarketForTest();
  vi.unstubAllEnvs();
});

test('底部恢复 5 个页签：看板 / 家园 / 收集 / 换蛋 / 我的', () => {
  render(<TabNav active="groups" onChange={() => undefined} />);
  const nav = screen.getByRole('navigation');
  // 2026-12-10：内部改用 SegmentedTabs 后，按钮上的 aria-label 不再单独输出，
  // 页签名就是按钮的可见文字（可访问名仍然等于页签名），所以改成断言文字内容。
  expect(within(nav).getAllByRole('button').map((button) => button.textContent)).toEqual([
    '看板',
    '家园',
    '收集',
    '换蛋',
    '我的',
  ]);
  expect(within(nav).getByRole('button', { name: '看板' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '集市' })).toBeNull();
});

test('当前页签带 aria-current="page"，其余不带', () => {
  render(<TabNav active="collection" onChange={() => undefined} />);
  expect(screen.getByRole('button', { name: '收集' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('button', { name: '看板' })).not.toHaveAttribute('aria-current');
});

test('换蛋的红点 = 待发货 + 待确认收货；与标签同一行、徽标不压缩', () => {
  window.localStorage.setItem('roco.accountId', 'A');
  seedServerMarketForTest('A', {
    orders: [
      order('o1', 'settling'),
      { ...order('o2', 'shipped'), buyerAccountId: 'A', sellerAccountId: 'B', side: 'buy' },
      order('o3', 'settling'),
    ],
    points: { available: 100, settling: 20 },
  });
  render(<TabNav active="groups" onChange={() => undefined} />);
  const button = screen.getByRole('button', { name: /换蛋/ });
  expect(button).toHaveClass('whitespace-nowrap');
  const badge = within(button).getByTestId('tab-badge-groups');
  expect(badge).toHaveTextContent('3');
  expect(badge).toHaveClass('shrink-0');
  // 标签与红点同一个按钮、同一样式行（SegmentedTabs 把 label 与 countNode 直接放在按钮里）
  expect(button).toContainElement(badge);
  expect(button).toHaveTextContent(/换蛋\s*3/);
});

test('没有登录 / 没有订单：不显示红点', () => {
  render(<TabNav active="groups" onChange={() => undefined} />);
  expect(screen.queryByTestId('tab-badge-groups')).toBeNull();
});

test('离线自持包（VITE_EAVON_OFFLINE=1）隐藏「换蛋」页签，剩 看板 / 家园 / 收集 / 我的 4 项', () => {
  vi.stubEnv('VITE_EAVON_OFFLINE', '1');
  render(<TabNav active="dashboard" onChange={() => undefined} />);
  const nav = screen.getByRole('navigation');
  expect(within(nav).getAllByRole('button').map((button) => button.textContent)).toEqual([
    '看板',
    '家园',
    '收集',
    '我的',
  ]);
  expect(within(nav).queryByRole('button', { name: /换蛋/ })).toBeNull();
  expect(nav.querySelector('[data-tour="tab-groups"]')).toBeNull();
});

function TabNavHarness() {
  const [active, setActive] = useState<TabId>('home');
  return <TabNav active={active} onChange={setActive} />;
}

test('切页后滑块按页签下标平移：家园 100% → 收集 200%', () => {
  render(<TabNavHarness />);
  const slider = screen.getByTestId('tab-nav-slider');
  expect(slider.style.transform).toBe('translateX(100%)');

  fireEvent.click(screen.getByRole('button', { name: '收集' }));
  expect(screen.getByTestId('tab-nav-slider').style.transform).toBe('translateX(200%)');

  fireEvent.click(screen.getByRole('button', { name: '我的' }));
  expect(screen.getByTestId('tab-nav-slider').style.transform).toBe('translateX(400%)');
});
