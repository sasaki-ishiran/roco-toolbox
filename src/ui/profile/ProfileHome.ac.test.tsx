import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { MarketOrderView } from '../../api/market';
import { resetMarketStoreForTest } from '../market/marketStore';
import { resetServerMarketForTest, seedServerMarketForTest } from '../market/serverMarketStore';
import { ProfileHome } from './ProfileHome';
import { makeCtx, sampleSnapshot } from './testContext';
import type { ProfilePageContext } from './types';

const NOW = Date.UTC(2026, 11, 7, 1, 30);

beforeEach(() => {
  resetMarketStoreForTest();
  resetServerMarketForTest();
  window.localStorage.clear();
});

afterEach(cleanup);

const S1_ROLES = ['大号', '小号'];

function seedMarketForS1(): void {
  const order = (id: string, overrides: Partial<MarketOrderView> = {}): MarketOrderView => ({
    id,
    listingId: `l-${id}`,
    buyerAccountId: 'acc-1',
    sellerAccountId: 'seller',
    price: 10,
    status: 'shipped',
    createdAt: NOW,
    shippedAt: NOW,
    remindCount: 0,
    completedAt: null,
    cancelledAt: null,
    eggKey: `e-${id}`,
    eggSnapshot: null,
    listingStatus: 'ordered',
    buyerName: null,
    sellerName: null,
    side: 'buy',
    ...overrides,
  });
  seedServerMarketForTest('acc-1', {
    points: { available: 1240, settling: 0 },
    ledger: [{ id: 'init-1', delta: 1240, kind: 'initial', refId: null, createdAt: NOW }],
    orders: [
      order('placed-1', { sellerAccountId: 'acc-1', buyerAccountId: 'buyer', status: 'settling', shippedAt: null }),
      order('delivered-1'),
      order('delivered-2'),
    ],
  });
}

function s0(): ProfilePageContext {
  return makeCtx({
    loaded: true,
    snapshots: [],
    accountId: null,
    accountName: null,
    avatar: null,
    avatarNotice: null,
    todos: {
      loaded: true,
      known: true,
      claims: 0,
      confirm: 0,
      nearbyTargets: 0,
      eggPending: 0,
      eggListed: 0,
      eggTotal: 0,
      syncedAt: null,
    },
  });
}

function s1(): ProfilePageContext {
  seedMarketForS1();
  return makeCtx({
    snapshots: S1_ROLES.map((accountName, index) =>
      sampleSnapshot({ accountName, gameId: 1_000_001 + index }),
    ),
    accountId: 'acc-1',
    accountName: '测试甲',
    todos: {
      loaded: true,
      known: true,
      claims: 2,
      confirm: 1,
      nearbyTargets: 3,
      eggPending: 5,
      eggListed: 2,
      eggTotal: 12,
      syncedAt: Date.UTC(2026, 10, 28, 4, 30),
    },
  });
}

function s1ThreeRoles(): ProfilePageContext {
  seedMarketForS1();
  return makeCtx({
    snapshots: [...S1_ROLES, '三号'].map((accountName, index) =>
      sampleSnapshot({ accountName, gameId: 1_000_001 + index }),
    ),
    accountId: 'acc-1',
    accountName: '测试甲',
    todos: {
      loaded: true,
      known: true,
      claims: 2,
      confirm: 1,
      nearbyTargets: 3,
      eggPending: 5,
      eggListed: 2,
      eggTotal: 12,
      syncedAt: Date.UTC(2026, 10, 28, 4, 30),
    },
  });
}

function pageText(): string {
  return (screen.getByTestId('profile-home').textContent ?? '').replace(/\s+/g, ' ');
}

function expectText(pattern: RegExp): void {
  expect(pageText()).toMatch(pattern);
}

function expectNoText(pattern: RegExp): void {
  expect(pageText()).not.toMatch(pattern);
}

function deepestWithText(pattern: RegExp): HTMLElement | null {
  const home = screen.getByTestId('profile-home');
  const matched = Array.from(home.querySelectorAll<HTMLElement>('*')).filter((element) =>
    pattern.test((element.textContent ?? '').replace(/\s+/g, ' ')),
  );
  matched.sort((a, b) => (a.textContent?.length ?? 0) - (b.textContent?.length ?? 0));
  return matched[0] ?? null;
}

const STATES = [
  { name: 'S0', build: s0 },
  { name: 'S1', build: s1 },
] as const;

describe.each(STATES)('首页工作台 AC · $name', ({ name, build }) => {
  test(`AC-01 [${name}] 身份卡出现${name === 'S0' ? '「本机模式 · 未登录」' : '账号名'}`, () => {
    render(<ProfileHome ctx={build()} />);
    if (name === 'S0') {
      expectText(/本机模式\s*·\s*未登录/);
    } else {
      expectText(/测试甲/);
    }
  });

  if (name === 'S0') {
    test(`AC-02 [${name}] 身份卡有「注册」「登录」两个按钮`, () => {
      render(<ProfileHome ctx={build()} />);
      expect(screen.queryByRole('button', { name: /^注册$/ })).not.toBeNull();
      expect(screen.queryByRole('button', { name: /^登录$/ })).not.toBeNull();
    });
  }

  if (name === 'S1') {
    test(`AC-03 [${name}] 身份卡有「同步」「切换账号」两个按钮`, () => {
      render(<ProfileHome ctx={build()} />);
      expect(screen.queryByRole('button', { name: /^同步$/ })).not.toBeNull();
      expect(screen.queryByRole('button', { name: /^切换账号$/ })).not.toBeNull();
    });

    test(`AC-04 [${name}] 身份卡列出前 2 个角色 chips`, () => {
      render(<ProfileHome ctx={build()} />);
      for (const role of S1_ROLES) {
        expect(deepestWithText(new RegExp(role))).not.toBeNull();
      }
    });
  }

  test(`AC-05 [${name}] 身份卡不含「上次采集」chip 与 UID 副行`, () => {
    render(<ProfileHome ctx={build()} />);
    expectNoText(/上次采集/);
    expectNoText(/Lv\.\s*\d+\s*[·•]\s*UID/);
    expectNoText(/UID\s*[:：]?\s*\d{6,}/);
  });

  test(`AC-06 [${name}] 身份卡底部 2 等分快捷栏（我的积分 / 绑定小阿布），不再重复「任务与礼包」`, () => {
    render(<ProfileHome ctx={build()} />);
    expectText(/我的积分/);
    expectNoText(/任务与礼包/);
    expectText(/绑定小阿布/);
    if (name === 'S1') {
      expectText(/1,240/);
    }
  });

  test(`AC-07 [${name}] 数据采集卡与核心常用实时副标题状态一致`, () => {
    render(<ProfileHome ctx={build()} />);
    expect(screen.queryByRole('button', { name: /单次采集/ })).not.toBeNull();
    expect(screen.queryByRole('button', { name: /持续采集/ })).not.toBeNull();
    expectText(/附近雷达\s*›/);
    expectText(/历史\s*\d+\s*›/);
    expectNoText(/我的小组/);
    expect(screen.queryByTestId('home-egg-market-card')).toBeNull();
    if (name === 'S0') {
      expect(screen.getByTestId('home-grid-sub-inventory')).toHaveTextContent('待同步');
      expect(screen.getByTestId('home-grid-sub-egg-stock')).toHaveTextContent('暂无蛋仓');
      expect(screen.getByTestId('home-grid-sub-market')).toHaveTextContent('逛逛集市');
    } else {
      expect(screen.getByTestId('home-grid-sub-egg-stock')).toHaveTextContent('库存 12 · 待标 5');
      expect(screen.getByTestId('home-grid-sub-market')).toHaveTextContent('在售 2 · 订单 3');
      expect(screen.getByTestId('home-grid-dot-market')).toBeTruthy();
    }
  });

  test(`AC-08 [${name}] 「核心常用」6 格、「扩展玩法」4 格与「工具与设置」6 格齐全且边界清晰`, () => {
    render(<ProfileHome ctx={build()} />);
    for (const label of [
      '精灵背包',
      '我的蛋仓',
      '换蛋集市',
      '配窝看板',
      '精灵图鉴',
      '母本种公',
    ]) {
      expectText(new RegExp(label));
    }
    for (const label of [
      '珍稀日历',
      '精灵赐福',
      '附近奇遇',
      '家园记录',
    ]) {
      expectText(new RegExp(label));
    }
    for (const label of [
      '外观材质',
      '数据备份',
      '账号管理',
      '使用教程',
      '版本与关于',
      '交流换蛋群',
    ]) {
      expectText(new RegExp(label));
    }
  });

  test(`AC-12 [${name}] 页面不含独立的「本机采集」「私有同步」「还没有数据」块`, () => {
    render(<ProfileHome ctx={build()} />);
    expectNoText(/本机采集/);
    expectNoText(/私有同步/);
    expectNoText(/还没有数据/);
  });
});

describe('首页工作台 AC · 角色数量边界', () => {
  test('AC-04 [S1] 角色超过 2 个时出现「+N 账号 ▾」', () => {
    render(<ProfileHome ctx={s1ThreeRoles()} />);
    expectText(/\+1\s*账号/);
  });
});
