import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PointsRewardsSummary } from '../../../api/pointsRewards';
import { PointsRewardsSection } from './PointsRewardsSection';

vi.mock('../../../api/pointsRewards', () => ({
  fetchPointsRewards: vi.fn(),
  claimPointsRewards: vi.fn(),
  claimPointsInviteCode: vi.fn(),
}));

vi.mock('../../market/serverMarketStore', () => ({
  refreshServerMarket: vi.fn().mockResolvedValue(undefined),
}));

import * as api from '../../../api/pointsRewards';
import { refreshServerMarket } from '../../market/serverMarketStore';

const mockedApi = vi.mocked(api);
const mockedRefresh = vi.mocked(refreshServerMarket);

const SAMPLE_SUMMARY: PointsRewardsSummary = {
  balance: 300,
  newlyGranted: [
    {
      grantKey: 'migration:v1:base:acc-1',
      rewardType: 'migration_base',
      delta: 150,
      label: '老用户过渡礼包',
    },
  ],
  newlyGrantedTotal: 150,
  migration: [
    {
      id: 'migration_base',
      title: '老用户过渡礼包',
      delta: 150,
      status: 'claimed',
      hint: '已有采集同步、历史流水或活跃 ≥2 天可领',
    },
    {
      id: 'migration_core',
      title: '老核心多号加成礼包',
      delta: 150,
      status: 'locked',
      hint: '多号绑定 ≥2 个、累计签到 ≥5 天或有集市记录可领',
    },
  ],
  onboarding: [
    {
      id: 'onboard_sync',
      title: '首次采集同步',
      delta: 50,
      status: 'claimed',
      hint: '完成 1 次游戏数据采集同步',
    },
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
      id: 'daily_sync',
      title: '每日采集同步',
      delta: 15,
      status: 'locked',
      progress: { current: 0, target: 1 },
      hint: '当日采集同步成功自动到账',
    },
    {
      id: 'weekly_signin5',
      title: '本周累计签到满 5 天',
      delta: 80,
      status: 'locked',
      progress: { current: 2, target: 5 },
      hint: '本周累计签到 5 天自动发放',
    },
  ],
  invite: {
    myCode: 'ROCO2345',
    invitedCount: 2,
    maxInvites: null,
    inviterDelta: 500,
    inviteeDelta: 100,
    totalEarned: 650,
    canClaim: true,
    claimedCode: null,
    claimStatus: null,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  document.documentElement.setAttribute('data-motion', 'off');
  mockedApi.fetchPointsRewards.mockResolvedValue(SAMPLE_SUMMARY);
  mockedApi.claimPointsRewards.mockResolvedValue({
    ...SAMPLE_SUMMARY,
    newlyGranted: [],
    newlyGrantedTotal: 0,
  });
});

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-motion');
});

describe('积分卡片 · 积分任务与过渡礼包弹窗', () => {
  test('未登录不渲染、不发请求', () => {
    render(<PointsRewardsSection accountId={null} />);
    expect(screen.queryByTestId('profile-points-rewards')).toBeNull();
    expect(mockedApi.fetchPointsRewards).not.toHaveBeenCalled();
  });

  test('默认只展示精简入口与自动发放高亮提示，不撑高父卡片', async () => {
    render(<PointsRewardsSection accountId="acc-1" />);

    expect(await screen.findByTestId('points-rewards-new-pill')).toHaveTextContent('已自动发放 +150 分');
    const toggle = screen.getByTestId('points-rewards-toggle');
    expect(toggle).toHaveTextContent('任务与礼包');
    expect(toggle).toHaveTextContent('2/6');
    expect(screen.queryByTestId('points-rewards-modal')).toBeNull();
    expect(screen.queryByTestId('points-rewards-panel')).toBeNull();
    await waitFor(() => expect(mockedRefresh).toHaveBeenCalledWith('acc-1'));
  });

  test('点击后弹出独立窗口完整展示各组任务、进度与说明，交互与关闭不冒泡至父卡片', async () => {
    const parentClick = vi.fn();
    render(
      <div onClick={parentClick}>
        <PointsRewardsSection accountId="acc-1" />
      </div>,
    );

    fireEvent.click(await screen.findByTestId('points-rewards-toggle'));

    const modal = await screen.findByTestId('points-rewards-modal');
    expect(modal).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '积分任务与礼包' })).toBeInTheDocument();

    const panel = screen.getByTestId('points-rewards-panel');
    expect(panel).toHaveTextContent('已领 2 / 6 项');
    expect(panel).toHaveTextContent('过渡礼包');
    expect(panel).toHaveTextContent('老用户过渡礼包');
    expect(panel).toHaveTextContent('老核心多号加成礼包');
    expect(panel).toHaveTextContent('多号绑定 ≥2 个、累计签到 ≥5 天或有集市记录可领');
    expect(panel).toHaveTextContent('新手里程碑');
    expect(panel).toHaveTextContent('首次采集同步');
    expect(panel).toHaveTextContent('轻量周期');
    expect(panel).toHaveTextContent('本周累计签到满 5 天');
    expect(panel).toHaveTextContent('2/5');
    expect(parentClick).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('points-rewards-claim'));
    await waitFor(() => expect(mockedApi.claimPointsRewards).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId('points-rewards-new-pill')).toBeNull());
    expect(parentClick).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('points-rewards-close'));
    await waitFor(() => expect(screen.queryByTestId('points-rewards-modal')).toBeNull());
    expect(parentClick).not.toHaveBeenCalled();
  });

  test('手动刷新失败时在弹窗底部展示错误提示', async () => {
    mockedApi.claimPointsRewards.mockRejectedValue(new Error('服务繁忙'));
    render(<PointsRewardsSection accountId="acc-1" />);

    fireEvent.click(await screen.findByTestId('points-rewards-toggle'));
    fireEvent.click(await screen.findByTestId('points-rewards-claim'));

    expect(await screen.findByTestId('points-rewards-error')).toHaveTextContent('服务繁忙');
  });

  test('展示邀请新人区块：我的邀请码、进度、复制按钮与新用户绑定邀请码流程', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    mockedApi.claimPointsInviteCode.mockResolvedValue({
      ...SAMPLE_SUMMARY,
      newlyGranted: [
        {
          grantKey: 'invite:invitee:acc-1',
          rewardType: 'invite_invitee',
          delta: 100,
          label: '受邀新人首同步奖励',
        },
      ],
      newlyGrantedTotal: 100,
      invite: {
        ...SAMPLE_SUMMARY.invite!,
        canClaim: false,
        claimedCode: 'ABCD6789',
        claimStatus: 'rewarded',
      },
    });

    render(<PointsRewardsSection accountId="acc-1" />);
    fireEvent.click(await screen.findByTestId('points-rewards-toggle'));

    expect(await screen.findByTestId('points-invite-section')).toBeInTheDocument();
    expect(screen.getByTestId('points-invite-my-code')).toHaveTextContent('ROCO2345');
    expect(screen.getByTestId('points-invite-progress')).toHaveTextContent('已邀 2 人');
    expect(screen.getByTestId('points-invite-earned')).toHaveTextContent('累计 +650 分');
    expect(screen.getByTestId('points-invite-desc')).toHaveTextContent(
      '好友注册 7 天内填码，每完成 1 项新手任务你即得对应返利，4 项全完成额外加赠 +100 满贯奖（单人最高 +500 分，邀请人数不设上限！好友首同步另得 +100 见面礼）',
    );

    fireEvent.click(screen.getByTestId('points-invite-copy'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('ROCO2345'));
    expect(screen.getByTestId('points-invite-copy')).toHaveTextContent('已复制');

    fireEvent.change(screen.getByTestId('points-invite-input'), { target: { value: 'abcd6789' } });
    fireEvent.click(screen.getByTestId('points-invite-submit'));

    await waitFor(() => expect(mockedApi.claimPointsInviteCode).toHaveBeenCalledWith('ABCD6789'));
    expect(await screen.findByTestId('points-invite-claimed-status')).toHaveTextContent(
      '已绑定邀请码 ABCD6789，受邀奖励 +100 已到账',
    );
  });

  test('绑定好友邀请码失败时展示错误提示', async () => {
    mockedApi.claimPointsInviteCode.mockRejectedValue(new Error('邀请码不存在，请核对后再试'));
    render(<PointsRewardsSection accountId="acc-1" />);
    fireEvent.click(await screen.findByTestId('points-rewards-toggle'));

    fireEvent.change(await screen.findByTestId('points-invite-input'), { target: { value: 'NOPE2345' } });
    fireEvent.click(screen.getByTestId('points-invite-submit'));

    expect(await screen.findByTestId('points-invite-error')).toHaveTextContent(
      '邀请码不存在，请核对后再试',
    );
  });

  test('未传 onTaskAction 时不渲染直达按钮，避免破坏历史调用方', async () => {
    render(<PointsRewardsSection accountId="acc-1" />);
    fireEvent.click(await screen.findByTestId('points-rewards-toggle'));
    await screen.findByTestId('points-rewards-panel');

    expect(screen.queryByTestId('points-task-action-onboard_bind_bot-bind_bot')).toBeNull();
    expect(screen.queryByTestId('points-task-action-weekly_signin5-signin')).toBeNull();
  });

  test('未领取任务展示对应直达按钮（含每日赐福 / 上架蛋双按钮），点击后自动关闭弹窗并触发回调', async () => {
    const richSummary: PointsRewardsSummary = {
      ...SAMPLE_SUMMARY,
      migration: [
        {
          id: 'migration_qq',
          title: 'QQ群老友绑定迁移礼',
          delta: 100,
          status: 'locked',
          hint: '14 天内绑定小阿布可领（同 QQ 限领 1 次）',
        },
      ],
      onboarding: [
        {
          id: 'onboard_sync',
          title: '首次采集同步',
          delta: 50,
          status: 'claimed',
          hint: '完成 1 次游戏数据采集同步',
        },
        {
          id: 'onboard_bind_bot',
          title: '首次绑定小阿布',
          delta: 50,
          status: 'locked',
          hint: '在 QQ 群发送绑定码完成绑定',
        },
        {
          id: 'onboard_goal',
          title: '首次设定配窝/想收目标',
          delta: 30,
          status: 'locked',
          hint: '添加 1 条手动配窝或集市想收提醒',
        },
        {
          id: 'onboard_market',
          title: '首次集市上架/成交',
          delta: 50,
          status: 'locked',
          hint: '在集市上架 1 颗蛋或完成 1 笔订单',
        },
      ],
      periodic: [
        {
          id: 'daily_sync',
          title: '每日采集同步',
          delta: 15,
          status: 'locked',
          progress: { current: 0, target: 1 },
          hint: '当日采集同步成功自动到账',
        },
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
          progress: { current: 2, target: 5 },
          hint: '本周累计签到 5 天自动发放',
        },
      ],
    };
    mockedApi.fetchPointsRewards.mockResolvedValue(richSummary);
    const onTaskAction = vi.fn();

    render(<PointsRewardsSection accountId="acc-1" onTaskAction={onTaskAction} />);

    // 1) 打开弹窗，校验「每日赐福 / 上架蛋」文案与双按钮、以及已领任务不显示按钮
    fireEvent.click(await screen.findByTestId('points-rewards-toggle'));
    const panel = await screen.findByTestId('points-rewards-panel');
    expect(panel).toHaveTextContent('每日赐福 / 上架蛋');
    expect(screen.queryByTestId('points-task-action-onboard_sync-sync')).toBeNull();
    expect(screen.getByTestId('points-task-action-daily_community-blessing')).toHaveTextContent('去赐福');
    expect(screen.getByTestId('points-task-action-daily_community-shelf')).toHaveTextContent('去上架');
    expect(screen.getByTestId('points-task-action-migration_qq-bind_bot')).toHaveTextContent('去绑定');
    expect(screen.getByTestId('points-task-action-onboard_bind_bot-bind_bot')).toHaveTextContent('去绑定');
    expect(screen.getByTestId('points-task-action-onboard_goal-goal')).toHaveTextContent('去设定');
    expect(screen.getByTestId('points-task-action-onboard_market-market')).toHaveTextContent('去集市');
    expect(screen.getByTestId('points-task-action-daily_sync-sync')).toHaveTextContent('去同步');
    expect(screen.getByTestId('points-task-action-weekly_signin5-signin')).toHaveTextContent('去签到');

    // 2) 依次验证点击「去赐福」「去上架」「去绑定」「去集市」「去签到」会关闭弹窗并触发回调
    const cases: Array<[string, string]> = [
      ['points-task-action-daily_community-blessing', 'blessing'],
      ['points-task-action-daily_community-shelf', 'shelf'],
      ['points-task-action-onboard_bind_bot-bind_bot', 'bind_bot'],
      ['points-task-action-onboard_market-market', 'market'],
      ['points-task-action-weekly_signin5-signin', 'signin'],
    ];

    for (const [testId, expectedAction] of cases) {
      if (!screen.queryByTestId('points-rewards-modal')) {
        fireEvent.click(screen.getByTestId('points-rewards-toggle'));
        await screen.findByTestId('points-rewards-modal');
      }
      fireEvent.click(screen.getByTestId(testId));
      expect(onTaskAction).toHaveBeenLastCalledWith(expectedAction);
      await waitFor(() => expect(screen.queryByTestId('points-rewards-modal')).toBeNull());
    }
    expect(onTaskAction).toHaveBeenCalledTimes(cases.length);
  });
});
