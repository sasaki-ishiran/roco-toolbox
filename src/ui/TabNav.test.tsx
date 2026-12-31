import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test } from 'vitest';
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
});

test('主导航收敛为 4 个页签：首页 / 看板 / 收集 / 换蛋', () => {
  render(<TabNav active="groups" onChange={() => undefined} />);
  const nav = screen.getByRole('navigation');
  expect(within(nav).getAllByRole('button').map((button) => button.textContent)).toEqual([
    '首页',
    '看板',
    '收集',
    '换蛋',
  ]);
  expect(within(nav).getByRole('button', { name: '首页' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '集市' })).toBeNull();
  expect(screen.queryByRole('button', { name: '家园' })).toBeNull();
  expect(screen.queryByRole('button', { name: '附近' })).toBeNull();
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

function TabNavHarness() {
  const [active, setActive] = useState<TabId>('dashboard');
  return <TabNav active={active} onChange={setActive} />;
}

test('切页后滑块按页签下标平移：看板 100% → 收集 200% → 换蛋 300% → 首页 0%', () => {
  render(<TabNavHarness />);
  const slider = screen.getByTestId('tab-nav-slider');
  expect(slider.style.transform).toBe('translateX(100%)');

  fireEvent.click(screen.getByRole('button', { name: '收集' }));
  expect(screen.getByTestId('tab-nav-slider').style.transform).toBe('translateX(200%)');

  fireEvent.click(screen.getByRole('button', { name: '换蛋' }));
  expect(screen.getByTestId('tab-nav-slider').style.transform).toBe('translateX(300%)');

  fireEvent.click(screen.getByRole('button', { name: '首页' }));
  expect(screen.getByTestId('tab-nav-slider').style.transform).toBe('translateX(0%)');
});
