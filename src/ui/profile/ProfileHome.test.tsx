import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ProfileHome } from './ProfileHome';
import { PROFILE_ACTIVE, PROFILE_CARDS_V3 } from './recipes';
import { makeCtx } from './testContext';
import type { SectionDef } from './types';

/**
 * 配方层（2026-11-28，2026-11-29 我的页 Phase 1.5 按原型 v2 收敛）：
 * 页面 = 区块数组。这里验证三件事：默认配方顺序（身份 → 四入口 → 采集/附近 → 设置）、
 * 无数据时四块照常渲染（卡片不再被 when 藏起来）、删块/换配方不炸。
 */
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('「我的」页配方', () => {
  test('有数据：顺序是 身份 → 四入口 → 采集/附近 → 设置', () => {
    render(<ProfileHome ctx={makeCtx()} />);

    const home = screen.getByTestId('profile-home');
    expect(home.getAttribute('data-sections')).toBe('identity,quick-entries,collect-nearby,settings');
    expect(screen.getByTestId('profile-egg-card')).toBeTruthy();
    expect(screen.getByTestId('profile-entry-points')).toBeTruthy();
    expect(screen.getByTestId('profile-shelf-card')).toBeTruthy();
    expect(screen.getByTestId('profile-order-card')).toBeTruthy();
    expect(screen.queryByTestId('profile-group-card')).toBeNull();
    expect(screen.getByTestId('profile-collect-card')).toBeTruthy();
    expect(screen.getByTestId('profile-nearby-card')).toBeTruthy();
    expect(screen.queryByTestId('profile-todos')).toBeNull();
    expect(screen.getByTestId('profile-quick-entries')).toBeTruthy();
    expect(screen.queryByTestId('profile-new-user')).toBeNull();
  });

  test('没有数据：四块照常渲染（原型恒显示），不再有「还没有数据」大虚线块', () => {
    render(
      <ProfileHome
        ctx={makeCtx({
          snapshots: [],
          accountId: null,
          accountName: null,
          todos: { ...makeCtx().todos, claims: 0, confirm: 0 },
        })}
      />,
    );

    expect(screen.getByTestId('profile-home').getAttribute('data-sections')).toBe(
      'identity,quick-entries,collect-nearby,settings',
    );
    expect(screen.getByTestId('profile-egg-card')).toHaveTextContent('待标注 0');
    expect(screen.queryByText('我的小组')).toBeNull();
    expect(screen.getByTestId('profile-collect-card')).toHaveTextContent('暂无采集记录');
    expect(screen.getByTestId('profile-nearby-count')).toHaveTextContent('0');
    expect(screen.queryByTestId('profile-new-user')).toBeNull();
    expect(screen.queryByTestId('profile-new-user-empty')).toBeNull();
    // 没有旧的两张独立卡
    expect(screen.queryByTestId('profile-sync-block')).toBeNull();
    expect(screen.queryByText('本机采集')).toBeNull();
    expect(screen.queryByText('私有同步')).toBeNull();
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

  test('PROFILE_ACTIVE 指向卡片版；四个区块都没有 when（无数据也渲染）', () => {
    expect(PROFILE_ACTIVE).toBe(PROFILE_CARDS_V3);
    expect(PROFILE_CARDS_V3.map((section) => section.id)).toEqual([
      'identity',
      'quick-entries',
      'collect-nearby',
      'settings',
    ]);
    for (const section of PROFILE_CARDS_V3) {
      expect(typeof section.id).toBe('string');
      expect(typeof section.render).toBe('function');
      expect(section.when).toBeUndefined();
    }
  });

  test('删掉任意一个区块，页面仍渲染（可回退的最低保证）', () => {
    for (const drop of PROFILE_CARDS_V3) {
      const recipe = PROFILE_CARDS_V3.filter((section) => section.id !== drop.id);
      const { unmount } = render(<ProfileHome ctx={makeCtx()} recipe={recipe} />);
      expect(screen.getByTestId('profile-home')).toBeTruthy();
      unmount();
    }
  });

  test('离线自持包（VITE_EAVON_OFFLINE=1）：隐藏四入口，剩 身份 → 采集/附近 → 设置；身份卡与设置走离线口径', () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    render(<ProfileHome ctx={makeCtx()} />);

    const home = screen.getByTestId('profile-home');
    expect(home.getAttribute('data-sections')).toBe('identity,collect-nearby,settings');
    expect(screen.queryByTestId('profile-quick-entries')).toBeNull();
    for (const id of ['profile-egg-card', 'profile-entry-points', 'profile-shelf-card', 'profile-order-card']) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
    expect(home).not.toHaveTextContent('我的蛋仓');
    expect(home).not.toHaveTextContent('我的货架');
    expect(home).not.toHaveTextContent('登录后查看');

    // 身份卡：纯本机模式，没有登录 / 注册 / 同步 / 切换账号
    expect(screen.getByTestId('profile-header-name')).toHaveTextContent('本机模式');
    expect(screen.queryByTestId('profile-header-register')).toBeNull();
    expect(screen.queryByTestId('profile-header-action')).toBeNull();
    expect(screen.queryByTestId('profile-header-sync')).toBeNull();
    expect(screen.queryByTestId('profile-header-switch')).toBeNull();
    // 设置：没有新手引导行
    expect(screen.queryByTestId('profile-guide')).toBeNull();
    // 采集 / 附近与设置照常在
    expect(screen.getByTestId('profile-collect-card')).toBeTruthy();
    expect(screen.getByTestId('profile-nearby-card')).toBeTruthy();
    expect(screen.getByTestId('profile-settings-list')).toBeTruthy();
  });
});
