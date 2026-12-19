import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { ProfileHeader } from './ProfileHeader';
import type { AccountSnapshot } from '../domain/parseBackup';

/**
 * 「我的」页身份卡（2026-11-29 我的页 Phase 1.5，按原型 v2 修订版重做）。
 *
 * 原型（docs/preview/我的页-仿真v2-可标注-2026-11-29.html 的 `identity-card`）：
 * 头像 + 账号名；角色 chips 一行（前两个 + `+N 账号 ▾`）；
 * 右侧按钮：已登录 `同步` / `切换账号`，未登录 `注册` / `登录`。
 * 2026-11-29 用户标注：删掉「上次采集」chip 与名字下的副行；等级（Lv）本机快照里没有，
 * chip 只写昵称，UID 详情在展开卡里看。
 */
const snapshot = (overrides: Partial<AccountSnapshot> = {}): AccountSnapshot => ({
  accountName: '测试甲',
  gameId: 1,
  exportedAt: '2026-11-28T00:00:00.000Z',
  importedAt: '2026-11-28T03:28:00.000Z',
  pets: [],
  eggs: [],
  ...overrides,
});

const renderHeader = (overrides: Partial<Parameters<typeof ProfileHeader>[0]> = {}) =>
  render(
    <ProfileHeader
      snapshots={[snapshot()]}
      accountId={null}
      onGoIdentity={vi.fn()}
      onRegister={vi.fn()}
      onLogin={vi.fn()}
      onSync={vi.fn()}
      onSwitchAccount={vi.fn()}
      onOpenRoles={vi.fn()}
      {...overrides}
    />,
  );

describe('身份卡（原型 identity-card）', () => {
  test('未登录：头像写「本」，名字「本机模式 · 未登录」，没有名字下的副行', () => {
    renderHeader();

    expect(screen.getByTestId('profile-header')).toBeTruthy();
    expect(screen.getByTestId('profile-header-avatar')).toHaveTextContent('本');
    expect(screen.getByTestId('profile-header-name')).toHaveTextContent('本机模式 · 未登录');
    // 2026-11-29 标注：副行删掉（角色只在 chips 行、UID 在展开卡里）
    expect(screen.queryByTestId('profile-header-state')).toBeNull();
  });

  test('未登录：右侧是「注册」+「登录」，各自回调不互相顶替', () => {
    const onRegister = vi.fn();
    const onLogin = vi.fn();
    renderHeader({ onRegister, onLogin });

    fireEvent.click(screen.getByTestId('profile-header-register'));
    expect(onRegister).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('profile-header-action'));
    expect(onLogin).toHaveBeenCalledTimes(1);
  });

  test('已登录：右侧换成「同步」+「切换账号」，不再有登录/注册', () => {
    const onSync = vi.fn();
    const onSwitchAccount = vi.fn();
    renderHeader({ accountId: 'acc-1', accountName: '训练家小明', onSync, onSwitchAccount });

    expect(screen.getByTestId('profile-header-name')).toHaveTextContent('训练家小明');
    expect(screen.queryByTestId('profile-header-register')).toBeNull();
    expect(screen.queryByTestId('profile-header-action')).toBeNull();

    fireEvent.click(screen.getByTestId('profile-header-sync'));
    expect(onSync).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('profile-header-switch'));
    expect(onSwitchAccount).toHaveBeenCalledTimes(1);
  });

  test('角色 chips：最多列前两个（只写昵称），其余是「+N 账号 ▾」入口', () => {
    const onOpenRoles = vi.fn();
    renderHeader({
      onOpenRoles,
      snapshots: [
        snapshot({ accountName: '测试甲', gameId: 1000001 }),
        snapshot({ accountName: '阿布', gameId: 1000002 }),
        snapshot({ accountName: '小号一', gameId: 1000003 }),
      ],
    });

    const roles = screen.getByTestId('profile-header-roles');
    expect(roles).toHaveTextContent('测试甲');
    expect(roles).toHaveTextContent('阿布');
    expect(roles).not.toHaveTextContent('小号一');
    // 原型里 Lv 是副标识；本机没有等级，不编造，只写昵称
    expect(roles).not.toHaveTextContent('Lv.');

    fireEvent.click(screen.getByTestId('profile-header-more-roles'));
    expect(onOpenRoles).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('profile-header-more-roles')).toHaveTextContent('+1 账号');
  });

  test('两个以内角色不给「+N」入口；没有数据时 chips 行写「暂无角色」', () => {
    const two = renderHeader({ snapshots: [snapshot(), snapshot({ accountName: '阿布' })] });
    expect(screen.queryByTestId('profile-header-more-roles')).toBeNull();
    two.unmount();

    renderHeader({ snapshots: [] });
    expect(screen.getByTestId('profile-header-roles')).toHaveTextContent('暂无角色');
  });

  test('点名字/副行进「我的身份」，点头像交给上层开换头像', () => {
    const onGoIdentity = vi.fn();
    const onAvatarClick = vi.fn();
    renderHeader({ onGoIdentity, onAvatarClick });

    fireEvent.click(screen.getByTestId('profile-header-identity'));
    expect(onGoIdentity).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('profile-header-avatar'));
    expect(onAvatarClick).toHaveBeenCalledTimes(1);
  });

  test('断数据不炸：0 个角色也能渲染', () => {
    renderHeader({ snapshots: [] });
    expect(screen.getByTestId('profile-header')).toHaveTextContent('本机模式 · 未登录');
    expect(screen.getByTestId('profile-header-roles')).toHaveTextContent('暂无角色');
  });
});

describe('离线自持包（localOnly）身份卡', () => {
  test('localOnly：名字写「本机模式」（不含「未登录」），注册/登录/同步/切换账号都不渲染，名字与头像不可点', () => {
    const onAvatarClick = vi.fn();
    const onGoIdentity = vi.fn();
    renderHeader({ localOnly: true, onAvatarClick, onGoIdentity });

    const name = screen.getByTestId('profile-header-name');
    expect(name).toHaveTextContent('本机模式');
    expect(name.textContent ?? '').not.toContain('未登录');
    expect(screen.getByTestId('profile-header')).toHaveAttribute('data-logged-in', 'false');

    for (const id of [
      'profile-header-register',
      'profile-header-action',
      'profile-header-sync',
      'profile-header-switch',
    ]) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /注册|登录|同步|切换账号/ })).toBeNull();

    // 名字不是按钮（点不了，不会打开「我的身份」）；头像退化为不可点的 span
    expect(screen.queryByTestId('profile-header-identity')).toBeNull();
    expect(screen.getByTestId('profile-header-avatar').tagName).toBe('SPAN');
    fireEvent.click(screen.getByTestId('profile-header-avatar'));
    fireEvent.click(name);
    expect(onAvatarClick).not.toHaveBeenCalled();
    expect(onGoIdentity).not.toHaveBeenCalled();
  });

  test('localOnly：即便残留已登录账号 id / 名字，也只写「本机模式」；角色 chips 与展开角色面板保留', () => {
    const onOpenRoles = vi.fn();
    renderHeader({
      localOnly: true,
      accountId: 'acc-1',
      accountName: '训练家小明',
      snapshots: [
        snapshot({ accountName: '测试甲', gameId: 1000001 }),
        snapshot({ accountName: '阿布', gameId: 1000002 }),
        snapshot({ accountName: '小号一', gameId: 1000003 }),
      ],
      onOpenRoles,
    });

    expect(screen.getByTestId('profile-header-name')).toHaveTextContent('本机模式');
    expect(screen.getByTestId('profile-header-name')).not.toHaveTextContent('训练家小明');
    expect(screen.queryByTestId('profile-header-sync')).toBeNull();
    expect(screen.queryByTestId('profile-header-switch')).toBeNull();

    const roles = screen.getByTestId('profile-header-roles');
    expect(roles).toHaveTextContent('测试甲');
    expect(roles).toHaveTextContent('阿布');
    fireEvent.click(screen.getAllByTestId('profile-role-chip')[0]!);
    fireEvent.click(screen.getByTestId('profile-header-more-roles'));
    expect(onOpenRoles).toHaveBeenCalledTimes(2);
  });
});
