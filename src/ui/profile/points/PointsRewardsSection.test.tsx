import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PointsRewardsSummary } from '../../../api/pointsRewards';
import { PointsRewardsSection } from './PointsRewardsSection';

vi.mock('../../../api/pointsRewards', () => ({
  fetchPointsRewards: vi.fn(),
  claimPointsRewards: vi.fn(),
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
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedApi.fetchPointsRewards.mockResolvedValue(SAMPLE_SUMMARY);
  mockedApi.claimPointsRewards.mockResolvedValue({
    ...SAMPLE_SUMMARY,
    newlyGranted: [],
    newlyGrantedTotal: 0,
  });
});

afterEach(() => {
  cleanup();
});

describe('积分卡片 · 积分任务与过渡礼包', () => {
  test('未登录不渲染、不发请求', () => {
    render(<PointsRewardsSection accountId={null} />);
    expect(screen.queryByTestId('profile-points-rewards')).toBeNull();
    expect(mockedApi.fetchPointsRewards).not.toHaveBeenCalled();
  });

  test('默认折叠展示已领数量与自动发放高亮提示，并刷新服务端积分快照', async () => {
    render(<PointsRewardsSection accountId="acc-1" />);

    expect(await screen.findByTestId('points-rewards-new-pill')).toHaveTextContent('已自动发放 +150 分');
    expect(screen.getByTestId('points-rewards-toggle')).toHaveTextContent('积分任务与礼包 · 已领 2 项');
    expect(screen.queryByTestId('points-rewards-panel')).toBeNull();
    await waitFor(() => expect(mockedRefresh).toHaveBeenCalledWith('acc-1'));
  });

  test('展开后展示过渡礼包 / 新手里程碑 / 轻量周期进度，点击不冒泡至父卡片', async () => {
    const parentClick = vi.fn();
    render(
      <div onClick={parentClick}>
        <PointsRewardsSection accountId="acc-1" />
      </div>,
    );

    const toggle = await screen.findByTestId('points-rewards-toggle');
    fireEvent.click(toggle);

    const panel = await screen.findByTestId('points-rewards-panel');
    expect(panel).toHaveTextContent('过渡礼包');
    expect(panel).toHaveTextContent('老用户过渡礼包');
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
  });

  test('手动刷新失败时展示错误提示', async () => {
    mockedApi.claimPointsRewards.mockRejectedValue(new Error('服务繁忙'));
    render(<PointsRewardsSection accountId="acc-1" />);

    fireEvent.click(await screen.findByTestId('points-rewards-toggle'));
    fireEvent.click(await screen.findByTestId('points-rewards-claim'));

    expect(await screen.findByTestId('points-rewards-error')).toHaveTextContent('服务繁忙');
  });
});
