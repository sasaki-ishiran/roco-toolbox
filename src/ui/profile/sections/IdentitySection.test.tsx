import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { IdentitySection } from './IdentitySection';
import { makeCtx } from '../testContext';
import { resetMeCacheForTest } from '../../accountMe';
import { resetProfilePanelsForTest } from '../profilePanelStore';
import { resetRoleNotesForTest } from '../roleNotesStore';
import { listSnapshots } from '../../../storage/snapshots';

/** 展开同步面板会读 /api/me：单测不许真的打线上。 */
const stubFetch = (): void => {
  vi.stubGlobal('fetch', () =>
    Promise.resolve(
      new Response(JSON.stringify({ ok: true, accountId: 'acc-1', username: '训练家小明' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    ),
  );
};

beforeEach(() => {
  resetMeCacheForTest();
  resetProfilePanelsForTest();
  resetRoleNotesForTest();
  stubFetch();
});

/**
 * 身份区块（2026-11-29 我的页 Phase 1.5 第三轮，原型 v2 `FORMS`）：
 * 身份卡只做展示 + 六个动作；登录 / 注册 / 采集引导 / 同步 / 切换账号 / 我的角色
 * 都在卡下就地展开（同一个 `profile-identity-panel` 容器），不跳页。
 */
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  resetProfilePanelsForTest();
  resetMeCacheForTest();
  vi.unstubAllGlobals();
});

const roles = () => [
  makeCtx().snapshots[0]!,
  { ...makeCtx().snapshots[0]!, accountName: '阿布', gameId: 1000002 },
  { ...makeCtx().snapshots[0]!, accountName: '小号一', gameId: 1000003 },
];

describe('身份区块', () => {
  test('卡本身按原型：已登录写账号名、角色 chips 与同步/切换两个动作', () => {
    window.localStorage.setItem('roco.accountId', 'acc-1');
    render(<IdentitySection ctx={makeCtx()} />);

    expect(screen.getByTestId('profile-header-name')).toHaveTextContent('训练家小明');
    expect(screen.getByTestId('profile-header-roles')).toHaveTextContent('测试甲');
    expect(screen.getByTestId('profile-header-sync')).toHaveTextContent('同步');
    expect(screen.getByTestId('profile-header-switch')).toHaveTextContent('切换账号');
    // 默认不展开任何面板
    expect(screen.queryByTestId('profile-identity-panel')).toBeNull();
  });

  test('未登录点「注册」/「登录」：卡下展开账号表单，标题跟着点的那颗走', () => {
    render(<IdentitySection ctx={makeCtx({ accountId: null, accountName: null })} />);

    fireEvent.click(screen.getByTestId('profile-header-register'));
    let panel = screen.getByTestId('profile-identity-panel');
    expect(panel).toHaveTextContent('注册');
    expect(within(panel).getByPlaceholderText('用户名')).toBeTruthy();
    expect(within(panel).getByPlaceholderText('8–32 位')).toBeTruthy();
    expect(within(panel).getByTestId('account-register')).toHaveTextContent('注册');
    expect(within(panel).getByTestId('profile-form-cancel')).toHaveTextContent('取消');

    fireEvent.click(screen.getByTestId('profile-header-action'));
    panel = screen.getByTestId('profile-identity-panel');
    expect(panel).toHaveTextContent('登录');
    expect(within(panel).getByTestId('account-login')).toHaveTextContent('登录');
    // 再点一次同一颗收起
    fireEvent.click(screen.getByTestId('profile-header-action'));
    expect(screen.queryByTestId('profile-identity-panel')).toBeNull();
  });

  test('已登录点「同步」：展开四行清单面板（立即同步 / 收起在里面）', () => {
    window.localStorage.setItem('roco.accountId', 'acc-1');
    render(<IdentitySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-header-sync'));
    const panel = screen.getByTestId('profile-identity-panel');
    expect(panel).toHaveTextContent('同步（本机 → 云端）');
    for (const label of ['账号与角色', '目标与筛选', '悬浮窗设置', '本机快照']) {
      expect(panel).toHaveTextContent(label);
    }
    expect(within(panel).getByTestId('account-sync')).toHaveTextContent('立即同步');
    expect(panel).toHaveTextContent('收起');
  });

  test('点「切换账号」展开账号列表（当前账号 + 退出登录在里面）', () => {
    window.localStorage.setItem('roco.accountId', 'acc-1');
    render(<IdentitySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-header-switch'));
    const panel = screen.getByTestId('profile-identity-panel');
    expect(panel).toHaveTextContent('切换账号');
    expect(within(panel).getByTestId('profile-account-row')).toHaveTextContent('个角色');
    expect(within(panel).getByTestId('account-logout')).toHaveTextContent('退出登录');
  });

  test('点任意角色 chip 打开「我的角色」：昵称 + UID + 备注 + 删除', () => {
    render(<IdentitySection ctx={makeCtx({ snapshots: roles() })} />);

    const chips = screen.getAllByTestId('profile-role-chip');
    expect(chips).toHaveLength(2);
    fireEvent.click(chips[0]);

    const panel = screen.getByTestId('profile-identity-panel');
    expect(within(panel).getByTestId('profile-role-detail')).toHaveTextContent('我的角色（3）');
    expect(panel).toHaveTextContent('UID 1');
    expect(panel).toHaveTextContent('删除');
    expect(panel).toHaveTextContent('添加角色');
  });

  test('只有一个角色时点 chip 也进「我的角色」（不再只有 +N 能点）', () => {
    const only = makeCtx();
    render(<IdentitySection ctx={only} />);

    fireEvent.click(screen.getByTestId('profile-role-chip'));
    expect(screen.getByTestId('profile-identity-panel')).toHaveTextContent('我的角色（1）');
  });

  test('四个动作互斥：同时只展开一张面板', () => {
    window.localStorage.setItem('roco.accountId', 'acc-1');
    render(<IdentitySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-header-sync'));
    expect(screen.getByTestId('profile-identity-panel')).toHaveTextContent('同步（本机 → 云端）');
    fireEvent.click(screen.getByTestId('profile-header-switch'));
    expect(screen.getAllByTestId('profile-identity-panel')).toHaveLength(1);
    expect(screen.getByTestId('profile-identity-panel')).toHaveTextContent('切换账号');
  });

  test('添加角色：只填 UID 就能加（默认昵称「角色 N」，不查角色名、不编造等级）', async () => {
    render(<IdentitySection ctx={makeCtx({ snapshots: roles() })} />);
    fireEvent.click(screen.getAllByTestId('profile-role-chip')[0]!);
    const panel = screen.getByTestId('profile-identity-panel');
    expect(panel).not.toHaveTextContent('查角色名');

    fireEvent.change(within(panel).getByLabelText('UID'), { target: { value: '900000001' } });
    fireEvent.click(within(panel).getByRole('button', { name: '添加角色' }));

    await waitFor(() =>
      expect(screen.getByTestId('profile-identity-notice')).toHaveTextContent(
        '已添加角色 UID 900000001',
      ),
    );
    const saved = (await listSnapshots()).find((role) => role.gameId === 900000001);
    expect(saved?.accountName).toBe('角色 4');
  });

  test('添加角色：UID 不是 9 位数字时给提示，不写库', async () => {
    render(<IdentitySection ctx={makeCtx({ snapshots: roles() })} />);
    fireEvent.click(screen.getAllByTestId('profile-role-chip')[0]!);
    const panel = screen.getByTestId('profile-identity-panel');

    fireEvent.change(within(panel).getByLabelText('UID'), { target: { value: '123' } });
    fireEvent.click(within(panel).getByRole('button', { name: '添加角色' }));

    expect(panel).toHaveTextContent('UID 要填 9 位数字');
    expect((await listSnapshots()).some((role) => role.gameId === 123)).toBe(false);
  });

  test('断数据不炸：0 个角色也能渲染，点头像交给上层', () => {
    const onOpenAvatar = vi.fn();
    render(<IdentitySection ctx={makeCtx({ snapshots: [], onOpenAvatar })} />);

    expect(screen.getByTestId('profile-header-roles')).toHaveTextContent('暂无角色');
    fireEvent.click(screen.getByTestId('profile-header-avatar'));
    expect(onOpenAvatar).toHaveBeenCalledTimes(1);
  });

  test('头像提示（写云端失败）跟着身份块显示', () => {
    render(
      <IdentitySection
        ctx={makeCtx({ avatarNotice: { tone: 'error', text: '头像没保存成功，已恢复原样' } })}
      />,
    );
    expect(screen.getByTestId('profile-avatar-notice')).toHaveTextContent('已恢复原样');
  });

  test('任务与礼包弹窗支持直达「去赐福」「去绑定」「去签到」并自动关闭任务弹窗', async () => {
    document.documentElement.setAttribute('data-motion', 'off');
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/points/rewards')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              balance: 100,
              newlyGranted: [],
              newlyGrantedTotal: 0,
              migration: [],
              onboarding: [
                {
                  id: 'onboard_bind_bot',
                  title: '首次绑定小阿布',
                  delta: 50,
                  status: 'locked',
                  hint: '在 QQ 群发送绑定码完成绑定',
                },
              ],
              periodic: [
                {
                  id: 'daily_community',
                  title: '每日赐福 / 上架蛋',
                  delta: 10,
                  status: 'locked',
                  progress: { current: 0, target: 1 },
                  hint: '今天发布 1 条精灵赐福，或在集市上架 1 颗蛋即可自动到账',
                },
                {
                  id: 'weekly_signin5',
                  title: '本周累计签到满 5 天',
                  delta: 80,
                  status: 'locked',
                  progress: { current: 1, target: 5 },
                  hint: '本周累计签到 5 天自动发放',
                },
              ],
              invite: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, bound: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    const onGoBlessing = vi.fn();
    const onGoPoints = vi.fn();
    render(<IdentitySection ctx={makeCtx({ onGoBlessing, onGoPoints })} />);

    // 1) 去赐福
    fireEvent.click(screen.getByTestId('points-rewards-toggle'));
    fireEvent.click(await screen.findByTestId('points-task-action-daily_community-blessing'));
    expect(onGoBlessing).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId('points-rewards-modal')).toBeNull());

    // 2) 去绑定 → 打开绑定小阿布弹窗
    fireEvent.click(screen.getByTestId('points-rewards-toggle'));
    fireEvent.click(await screen.findByTestId('points-task-action-onboard_bind_bot-bind_bot'));
    await waitFor(() => expect(screen.queryByTestId('points-rewards-modal')).toBeNull());
    expect(await screen.findByTestId('bot-bind-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('bot-bind-close'));

    // 3) 去签到 → 打开我的积分弹窗
    fireEvent.click(screen.getByTestId('points-rewards-toggle'));
    fireEvent.click(await screen.findByTestId('points-task-action-weekly_signin5-signin'));
    expect(onGoPoints).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId('points-rewards-modal')).toBeNull());

    document.documentElement.removeAttribute('data-motion');
  });
});
