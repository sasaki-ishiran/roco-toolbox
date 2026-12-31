import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ProfileHome } from './ProfileHome';
import { PROFILE_ACTIVE, PROFILE_WORKBENCH_V4 } from './recipes';
import { makeCtx } from './testContext';
import type { SectionDef } from './types';

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('首页工作台配方', () => {
  test('有数据：顺序是 身份 → 实时工作台 → 常用功能宫格 → 工具与设置宫格', () => {
    render(<ProfileHome ctx={makeCtx()} />);

    const home = screen.getByTestId('profile-home');
    expect(home.getAttribute('data-sections')).toBe(
      'identity,status-widget,common-grid,tools-grid',
    );
    expect(screen.getByTestId('identity-shortcuts')).toBeTruthy();
    expect(screen.getByTestId('profile-entry-points')).toBeTruthy();
    expect(screen.getByTestId('home-status-widget')).toBeTruthy();
    expect(screen.getByTestId('home-common-grid')).toBeTruthy();
    expect(screen.getByTestId('home-tools-grid')).toBeTruthy();
    expect(screen.queryByTestId('profile-group-card')).toBeNull();
    expect(screen.queryByTestId('profile-new-user')).toBeNull();
  });

  test('没有数据：四块照常渲染，不出现「还没有数据」大虚线块，核心常用显示空态副标题', () => {
    render(
      <ProfileHome
        ctx={makeCtx({
          snapshots: [],
          accountId: null,
          accountName: null,
          todos: { ...makeCtx().todos, claims: 0, confirm: 0, eggTotal: 0, eggPending: 0, eggListed: 0 },
        })}
      />,
    );

    expect(screen.getByTestId('profile-home').getAttribute('data-sections')).toBe(
      'identity,status-widget,common-grid,tools-grid',
    );
    expect(screen.queryByTestId('home-egg-market-card')).toBeNull();
    expect(screen.getByTestId('home-grid-sub-inventory')).toHaveTextContent('待同步');
    expect(screen.getByTestId('home-grid-sub-egg-stock')).toHaveTextContent('暂无蛋仓');
    expect(screen.getByTestId('home-grid-sub-market')).toHaveTextContent('逛逛集市');
    expect(screen.queryByText('我的小组')).toBeNull();
    expect(screen.queryByTestId('profile-new-user')).toBeNull();
    expect(screen.queryByTestId('profile-new-user-empty')).toBeNull();
    expect(screen.queryByTestId('profile-sync-block')).toBeNull();
    expect(screen.queryByText('本机采集')).toBeNull();
    expect(screen.queryByText('私有同步')).toBeNull();
  });

  test('核心常用 6 格支持自定义排序并持久化到 localStorage，支持恢复默认', () => {
    const first = render(<ProfileHome ctx={makeCtx()} />);
    const grid = screen.getByTestId('home-common-grid');
    const initialIds = within(grid)
      .getAllByRole('button')
      .map((btn) => btn.getAttribute('data-grid-id'));
    expect(initialIds).toEqual([
      'inventory',
      'egg-stock',
      'market',
      'dashboard',
      'pokedex',
      'mothers',
    ]);

    // 进入排序模式并互换第 1 项与第 5 项
    fireEvent.click(screen.getByTestId('home-grid-sort-toggle'));
    fireEvent.click(screen.getByTestId('home-grid-tile-inventory'));
    fireEvent.click(screen.getByTestId('home-grid-tile-pokedex'));
    fireEvent.click(screen.getByTestId('home-grid-sort-toggle'));

    const swappedIds = within(screen.getByTestId('home-common-grid'))
      .getAllByRole('button')
      .map((btn) => btn.getAttribute('data-grid-id'));
    expect(swappedIds[0]).toBe('pokedex');
    expect(swappedIds[4]).toBe('inventory');

    // 重新挂载仍保留顺序
    first.unmount();
    render(<ProfileHome ctx={makeCtx()} />);
    const persistedIds = within(screen.getByTestId('home-common-grid'))
      .getAllByRole('button')
      .map((btn) => btn.getAttribute('data-grid-id'));
    expect(persistedIds[0]).toBe('pokedex');
    expect(persistedIds[4]).toBe('inventory');

    // 恢复默认
    fireEvent.click(screen.getByTestId('home-grid-sort-toggle'));
    fireEvent.click(screen.getByTestId('home-grid-reset'));
    const resetIds = within(screen.getByTestId('home-common-grid'))
      .getAllByRole('button')
      .map((btn) => btn.getAttribute('data-grid-id'));
    expect(resetIds).toEqual(initialIds);
  });

  test('区块 when=false 时不渲染、不占高度', () => {
    const hidden: SectionDef = {
      id: 'never',
      title: '永不显示',
      render: () => <div data-testid="should-not-render" className="h-96" />,
      when: () => false,
    };
    const { container } = render(<ProfileHome ctx={makeCtx()} recipe={[hidden]} />);

    expect(screen.queryByTestId('should-not-render')).toBeNull();
    expect(screen.getByTestId('profile-home').getAttribute('data-sections')).toBe('');
    expect(container.querySelector('[data-testid="profile-home"]')?.children.length ?? 0).toBe(0);
  });

  test('任意子集都能渲染：空配方也不炸', () => {
    render(<ProfileHome ctx={makeCtx()} recipe={[]} />);
    expect(screen.getByTestId('profile-home')).toBeTruthy();
  });

  test('PROFILE_ACTIVE 指向工作台版；四个区块都没有 when（无数据也渲染）', () => {
    expect(PROFILE_ACTIVE).toBe(PROFILE_WORKBENCH_V4);
    expect(PROFILE_WORKBENCH_V4.map((section) => section.id)).toEqual([
      'identity',
      'status-widget',
      'common-grid',
      'tools-grid',
    ]);
    for (const section of PROFILE_WORKBENCH_V4) {
      expect(typeof section.id).toBe('string');
      expect(typeof section.render).toBe('function');
      expect(section.when).toBeUndefined();
    }
  });

  test('删掉任意一个区块，页面仍渲染（可回退的最低保证）', () => {
    for (const drop of PROFILE_WORKBENCH_V4) {
      const recipe = PROFILE_WORKBENCH_V4.filter((section) => section.id !== drop.id);
      const { unmount } = render(<ProfileHome ctx={makeCtx()} recipe={recipe} />);
      expect(screen.getByTestId('profile-home')).toBeTruthy();
      unmount();
    }
  });

  test('数据采集独立卡 + 核心常用/扩展玩法与工具设置边界清晰、零重复', () => {
    const onGoEggStock = vi.fn();
    const onGoMarket = vi.fn();
    const onGoCollection = vi.fn();
    const onGoBlessing = vi.fn();
    const onGoHome = vi.fn();
    render(
      <ProfileHome
        ctx={makeCtx({
          onGoEggStock,
          onGoMarket,
          onGoCollection,
          onGoBlessing,
          onGoHome,
        })}
      />,
    );

    const collectCard = screen.getByTestId('profile-collect-card');
    expect(collectCard).toHaveTextContent('数据采集');
    expect(screen.queryByTestId('home-egg-market-card')).toBeNull();
    expect(screen.queryByTestId('home-status-pills')).toBeNull();

    // 扩展玩法 4 格归属游戏功能区，工具与设置 6 格不含家园记录
    const extraGrid = screen.getByTestId('home-extra-grid');
    const toolsGrid = screen.getByTestId('home-tools-grid');
    expect(within(extraGrid).getAllByRole('button')).toHaveLength(4);
    expect(within(toolsGrid).getAllByRole('button')).toHaveLength(6);
    expect(within(toolsGrid).queryByText('家园记录')).toBeNull();
    expect(within(extraGrid).getByText('家园记录')).toBeTruthy();

    fireEvent.click(screen.getByTestId('home-grid-tile-egg-stock'));
    expect(onGoEggStock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('home-grid-tile-market'));
    expect(onGoMarket).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('home-grid-tile-inventory'));
    expect(onGoCollection).toHaveBeenCalledWith({ kind: 'inventory' });

    fireEvent.click(screen.getByTestId('home-extra-tile-blessing'));
    expect(onGoBlessing).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('home-extra-tile-homeland'));
    expect(onGoHome).toHaveBeenCalledTimes(1);
  });

  test('工具宫格「支持小布」打开弹窗，支持双渠道切换与图片缺失优雅降级', () => {
    render(<ProfileHome ctx={makeCtx()} />);

    expect(screen.queryByTestId('sponsor-dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('home-tool-sponsor'));

    const dialog = screen.getByTestId('sponsor-dialog');
    expect(dialog).toHaveTextContent('小布助手核心功能永久免费');
    expect(screen.getByTestId('sponsor-thanks')).toHaveTextContent('特别鸣谢');

    // 默认微信赞赏：图片加载失败后自动降级为占位提示
    const wechatImg = screen.getByTestId('sponsor-qr-image');
    expect(wechatImg.getAttribute('src')).toBe('/sponsor/wechat-pay.png');
    fireEvent.error(wechatImg);
    expect(screen.getByTestId('sponsor-qr-placeholder')).toHaveTextContent('微信赞赏码筹备中');

    // 切换到支付宝：默认显示支付宝收款码，失败同样降级
    fireEvent.click(screen.getByTestId('sponsor-tab-alipay'));
    const alipayImg = screen.getByTestId('sponsor-qr-image');
    expect(alipayImg.getAttribute('src')).toBe('/sponsor/alipay.png');
    fireEvent.error(alipayImg);
    expect(screen.getByTestId('sponsor-qr-placeholder')).toHaveTextContent('支付宝收款码筹备中');
  });
});
