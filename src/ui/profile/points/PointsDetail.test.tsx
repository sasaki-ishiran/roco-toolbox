import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { MarketLedgerEntry, SignInResult } from '../../../api/market';
import type { PointsRewardsSummary } from '../../../api/pointsRewards';
import { resetBackStack } from '../../historyBackStack';
import { emptyMarketData } from '../../market/marketModel';
import { marketStore, resetMarketStoreForTest } from '../../market/marketStore';
import { resetServerMarketForTest, seedServerMarketForTest } from '../../market/serverMarketStore';
import { PointsDetail } from './PointsDetail';

/**
 * 积分明细页（2027-01-01 融合签到 / 任务 / 邀请）：
 * 可用 / 结算中 / 签到日历 / 签到额外奖励 / 任务栏 / 邀请新人 / 流水 / 签到记录。
 * 数字与状态只读服务端（`useProfilePoints` / `usePointsRewards`）。
 */
const NOW = Date.now();
const DAY = 86_400_000;

vi.mock('../../../api/pointsRewards', () => ({
  fetchPointsRewards: vi.fn(),
  claimPointsRewards: vi.fn(),
  claimPointsInviteCode: vi.fn(),
}));

vi.mock('../../../api/botPoints', () => ({
  fetchBotPointsBinding: vi.fn(),
  createBotPointsBindCode: vi.fn(),
  unbindBotPoints: vi.fn(),
}));

vi.mock('../../../api/market', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/market')>();
  return {
    ...actual,
    fetchMarketListings: vi.fn(),
    fetchMarketOrders: vi.fn(),
    fetchMarketPoints: vi.fn(),
    fetchMarketLedger: vi.fn(),
    signInMarketPoints: vi.fn(),
  };
});

import * as botApi from '../../../api/botPoints';
import * as marketApi from '../../../api/market';
import * as rewardsApi from '../../../api/pointsRewards';

const mockedBot = vi.mocked(botApi);
const mockedMarket = vi.mocked(marketApi);
const mockedRewards = vi.mocked(rewardsApi);
const clipboardWrite = vi.fn().mockResolvedValue(undefined);

function sampleRewards(overrides: Partial<PointsRewardsSummary> = {}): PointsRewardsSummary {
  return {
    balance: 185,
    newlyGranted: [],
    newlyGrantedTotal: 0,
    migration: [],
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
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetMarketStoreForTest();
  resetServerMarketForTest();
  resetBackStack();
  window.localStorage.clear();
  window.history.replaceState(null, '');
  document.documentElement.setAttribute('data-motion', 'off');
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: clipboardWrite },
    configurable: true,
  });
  clipboardWrite.mockReset().mockResolvedValue(undefined);

  mockedRewards.fetchPointsRewards.mockResolvedValue(sampleRewards());
  mockedRewards.claimPointsRewards.mockResolvedValue(sampleRewards());
  mockedRewards.claimPointsInviteCode.mockResolvedValue(sampleRewards());
  mockedBot.fetchBotPointsBinding.mockResolvedValue({ bound: false });
  mockedBot.createBotPointsBindCode.mockResolvedValue({
    code: 'AB23CD',
    expiresAt: NOW + 600_000,
  });
  mockedBot.unbindBotPoints.mockResolvedValue(undefined);
  mockedMarket.fetchMarketListings.mockResolvedValue([]);
  mockedMarket.fetchMarketOrders.mockResolvedValue([]);
  mockedMarket.fetchMarketPoints.mockResolvedValue({ available: 185, settling: 75 });
  mockedMarket.fetchMarketLedger.mockResolvedValue([]);
  mockedMarket.signInMarketPoints.mockResolvedValue({
    signedIn: true,
    alreadySignedIn: false,
    pointsAwarded: 50,
    day: '2027-01-01',
    points: { available: 235, settling: 75 },
  });
});

afterEach(() => {
  cleanup();
  resetBackStack();
  resetServerMarketForTest();
  window.history.replaceState(null, '');
  document.documentElement.removeAttribute('data-motion');
  vi.restoreAllMocks();
});

const ledgerEntry = (
  id: string,
  delta: number,
  kind: MarketLedgerEntry['kind'],
  createdAt: number,
  label?: string,
): MarketLedgerEntry => ({ id, delta, kind, refId: null, createdAt, ...(label ? { label } : {}) });

function seedServer() {
  seedServerMarketForTest('acc-1', {
    points: { available: 185, settling: 75 },
    ledger: [
      ledgerEntry('s-sign-today', 50, 'signin', NOW - 60_000),
      ledgerEntry('s-sign-yesterday', 50, 'signin', NOW - DAY),
      ledgerEntry('s-buy', -45, 'buy', NOW - 2 * DAY),
      ledgerEntry('s-sell', 30, 'sell', NOW - 2 * DAY),
      ledgerEntry('s-init', 100, 'initial', NOW - 3 * DAY),
    ],
    orders: [],
  });
}

/** 今天未签到、只有初始流水的服务端快照。 */
function seedUnsignedServer() {
  seedServerMarketForTest('acc-1', {
    points: { available: 100, settling: 0 },
    ledger: [ledgerEntry('s-init', 100, 'initial', NOW - 3 * DAY)],
    orders: [],
  });
}

/** 模拟关闭弹窗后浏览器异步派发 popstate。 */
function mockAsyncHistory() {
  const stack: unknown[] = [window.history.state];
  vi.spyOn(window.history, 'pushState').mockImplementation((state: unknown) => {
    stack.push(state);
    window.history.replaceState(state, '');
  });
  vi.spyOn(window.history, 'back').mockImplementation(() => {
    window.setTimeout(() => {
      stack.pop();
      const previous = stack[stack.length - 1] ?? null;
      window.history.replaceState(previous, '');
      window.dispatchEvent(new PopStateEvent('popstate', { state: previous }));
    }, 0);
  });
}

describe('积分明细页 · 融合签到 / 任务 / 邀请', () => {
  test('顶部有可用 / 结算中，签到日历 / 签到额外奖励 / 任务栏 / 邀请依次融合，流水与签到记录来自服务端快照', async () => {
    seedServer();
    render(<PointsDetail accountId="acc-1" onBack={vi.fn()} />);

    expect(screen.getByTestId('profile-points-title')).toHaveTextContent('积分明细');
    expect(screen.getByTestId('points-available')).toHaveTextContent('185');
    expect(screen.getByTestId('points-settling')).toHaveTextContent('75');

    const signin = screen.getByTestId('points-signin');
    const bonus = await screen.findByTestId('points-signin-bonus');
    const tasks = await screen.findByTestId('points-tasks');
    const invite = await screen.findByTestId('points-invite-section');
    const ledger = screen.getByTestId('points-ledger');
    expect(screen.getByTestId('points-jump-invite')).toHaveTextContent('邀请新人');
    expect(signin).toHaveTextContent('签到日历');
    expect(bonus).toHaveTextContent('签到额外奖励');
    expect(tasks).toHaveTextContent('任务栏');
    expect(invite).toHaveTextContent('邀请新人');
    expect(ledger).toHaveTextContent('积分流水');
    for (const [before, after] of [
      [signin, bonus],
      [bonus, tasks],
      [tasks, invite],
      [invite, ledger],
    ] as const) {
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    const rows = screen.getAllByTestId('points-ledger-row');
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent('签到');
    expect(rows[0]).toHaveTextContent('+50');
    expect(rows.some((row) => row.textContent?.includes('买蛋'))).toBe(true);
    expect(rows.some((row) => row.textContent?.includes('卖蛋'))).toBe(true);
    expect(rows.some((row) => row.textContent?.includes('初始积分'))).toBe(true);

    const records = screen.getAllByTestId('signin-record-row');
    expect(records).toHaveLength(2);
    expect(records[0]).toHaveTextContent('+50');
  });

  test('签到日历显示本周已签天数、今日已签标灰；签到额外奖励沿用服务端 80 分 / 5 天并说明不要求连续', async () => {
    seedServer();
    render(<PointsDetail accountId="acc-1" />);

    expect(screen.getByTestId('points-detail-signin')).toBeDisabled();
    expect(screen.getByTestId('points-detail-signin')).toHaveTextContent('今日已签');
    expect(screen.getByTestId('points-signin-count')).toHaveTextContent(/本周已签\s*\d+\s*天/);
    expect(screen.getByTestId('points-signin-calendar').children).toHaveLength(7);
    // 今天一定是已签到状态（高亮）。
    const today = [...screen.getByTestId('points-signin-calendar').children].find(
      (day) => day.getAttribute('aria-label')?.includes('今天'),
    );
    expect(today).toHaveAttribute('data-state', 'signed');

    const bonus = await screen.findByTestId('points-signin-bonus');
    expect(bonus).toHaveTextContent('签到额外奖励');
    expect(bonus).toHaveTextContent('本周累计签到满 5 天');
    expect(screen.getByTestId('points-signin-bonus-reward')).toHaveTextContent('+80');
    expect(screen.getByTestId('points-signin-bonus-progress')).toHaveTextContent('2/5 天');
    expect(screen.getByTestId('points-signin-bonus-hint')).toHaveTextContent('不要求连续签到');
    // weekly_signin5 已上移到签到额外奖励，不在任务栏重复出现。
    expect(screen.getByTestId('points-tasks')).not.toHaveTextContent('本周累计签到满 5 天');
  });

  test('未登录：只写登录后查看，不请求任务、不渲染任务 / 邀请 / 额外奖励，不读本地账本数字', async () => {
    marketStore.set({
      ...emptyMarketData(),
      ledger: [{ id: 'local', accountId: 'local', delta: 88, reason: 'init', at: NOW }],
    });
    render(<PointsDetail accountId={null} onBack={vi.fn()} />);

    expect(screen.getByTestId('points-login-hint')).toHaveTextContent('登录后查看积分与流水');
    expect(screen.getByTestId('points-available')).toHaveTextContent('登录后查看');
    expect(screen.getByTestId('points-settling')).toHaveTextContent('—');
    expect(screen.getByTestId('points-signin-count')).toHaveTextContent('登录后查看本周签到');
    expect(screen.queryByTestId('points-detail-signin')).toBeNull();
    expect(screen.queryByTestId('points-signin-bonus')).toBeNull();
    expect(screen.queryByTestId('points-tasks')).toBeNull();
    expect(screen.queryByTestId('points-invite-section')).toBeNull();
    expect(screen.getByTestId('points-ledger')).toHaveTextContent('还没有积分记录');
    expect(screen.getByTestId('signin-records')).toHaveTextContent('还没有签到记录');
    expect(screen.queryByText('88')).toBeNull();
    expect(mockedRewards.fetchPointsRewards).not.toHaveBeenCalled();
  });

  test('返回按钮回「我的」', async () => {
    const onBack = vi.fn();
    render(<PointsDetail accountId="acc-1" onBack={onBack} />);
    await screen.findByTestId('points-invite-section');
    fireEvent.click(screen.getByTestId('profile-points-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('已登录：只读服务端积分与流水（本地账本不参与）', async () => {
    marketStore.set({
      ...emptyMarketData(),
      ledger: [{ id: 'local', accountId: 'acc-1', delta: 1, reason: 'init', at: NOW }],
    });
    seedServerMarketForTest('acc-1', {
      points: { available: 321, settling: 45 },
      ledger: [
        { id: 's-init', delta: 100, kind: 'initial', refId: null, createdAt: NOW - 3 * DAY },
        { id: 's-sign', delta: 50, kind: 'signin', refId: null, createdAt: NOW - 60_000 },
      ],
      orders: [],
    });
    render(<PointsDetail accountId="acc-1" onBack={vi.fn()} />);
    await screen.findByTestId('points-invite-section');
    expect(screen.getByTestId('points-available')).toHaveTextContent('321');
    expect(screen.getByTestId('points-settling')).toHaveTextContent('45');
    const rows = screen.getAllByTestId('points-ledger-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('签到');
    expect(screen.queryByText(/本地/)).toBeNull();
  });

  test('小阿布扣分 / 退分流水：显示服务端 label 与正负变化，不显示成未知类型', async () => {
    seedServerMarketForTest('acc-1', {
      points: { available: 100, settling: 0 },
      ledger: [
        ledgerEntry('bot:req-1:charge', -5, 'bot', NOW, '小阿布 · 生蛋了吗'),
        ledgerEntry('bot:req-1:refund', 5, 'bot', NOW - 10_000, '小阿布 · 退回'),
      ],
      orders: [],
    });
    render(<PointsDetail accountId="acc-1" onBack={vi.fn()} />);
    await screen.findByTestId('points-invite-section');

    const rows = screen.getAllByTestId('points-ledger-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('小阿布 · 生蛋了吗');
    expect(rows[0]).toHaveTextContent('-5');
    expect(rows[0]).not.toHaveTextContent('初始积分');
    expect(rows[1]).toHaveTextContent('小阿布 · 退回');
    expect(rows[1]).toHaveTextContent('+5');
  });

  test('401：写「登录后查看」，不回退本地演示账本', async () => {
    marketStore.set({
      ...emptyMarketData(),
      ledger: [{ id: 'local', accountId: 'acc-1', delta: 88, reason: 'init', at: NOW }],
    });
    seedServerMarketForTest('acc-1', { status: 'unauthorized', points: { available: 0, settling: 0 } });
    mockedRewards.fetchPointsRewards.mockRejectedValue(new Error('请先登录'));
    render(<PointsDetail accountId="acc-1" onBack={vi.fn()} />);
    expect(screen.getByTestId('points-login-hint')).toBeInTheDocument();
    expect(screen.getByTestId('points-available')).toHaveTextContent('登录后查看');
    expect(screen.queryByText('88')).toBeNull();
    await waitFor(() =>
      expect(screen.getByTestId('points-tasks-error')).toHaveTextContent('请先登录'),
    );
  });

  test('任务栏展示各组任务、状态、进度与去绑定小阿布入口；刷新可领奖励更新状态', async () => {
    seedServer();
    mockedRewards.claimPointsRewards.mockResolvedValue(
      sampleRewards({
        newlyGrantedTotal: 50,
        onboarding: sampleRewards().onboarding.map((item) =>
          item.id === 'onboard_bind_bot' ? { ...item, status: 'claimed' as const } : item,
        ),
        periodic: sampleRewards().periodic.map((item) =>
          item.id === 'weekly_signin5' ? { ...item, status: 'claimed' as const, progress: { current: 5, target: 5 } } : item,
        ),
      }),
    );
    const onTaskAction = vi.fn();
    render(<PointsDetail accountId="acc-1" onTaskAction={onTaskAction} />);

    const tasks = await screen.findByTestId('points-tasks');
    expect(tasks).toHaveTextContent('任务栏');
    expect(tasks).toHaveTextContent('已领 1 / 3 项');
    expect(tasks).toHaveTextContent('新手里程碑');
    expect(tasks).toHaveTextContent('首次绑定小阿布');
    expect(tasks).toHaveTextContent('轻量周期');
    expect(tasks).toHaveTextContent('每日采集同步');
    // 已领任务不展示直达按钮；未完成任务按钮清晰可见。
    expect(screen.getByTestId('points-task-action-onboard_bind_bot-bind_bot')).toHaveTextContent(
      '去绑定小阿布',
    );
    expect(screen.getByTestId('points-task-action-daily_sync-sync')).toHaveTextContent('去同步');
    expect(
      screen.getAllByTestId('points-reward-item').find(
        (item) => item.getAttribute('data-reward-id') === 'onboard_sync',
      ),
    ).toHaveAttribute('data-status', 'claimed');

    fireEvent.click(screen.getByTestId('points-detail-task-claim'));
    await waitFor(() => expect(mockedRewards.claimPointsRewards).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId('points-tasks-new')).toHaveTextContent('本次到账 +50 分');
    expect(screen.getByTestId('points-tasks-count')).toHaveTextContent('已领 2 / 3 项');
    expect(screen.getByTestId('points-signin-bonus-progress')).toHaveTextContent('5/5 天');
    expect(onTaskAction).not.toHaveBeenCalled();
  });

  test('点「签到 +50」立即调用服务端发放并刷新积分，同时重新读取签到额外奖励进度', async () => {
    seedUnsignedServer();
    let signedLedger = [ledgerEntry('s-init', 100, 'initial', NOW - 3 * DAY)];
    mockedMarket.signInMarketPoints.mockImplementation(async (): Promise<SignInResult> => {
      signedLedger = [...signedLedger, ledgerEntry('s-sign-today', 50, 'signin', NOW)];
      return {
        signedIn: true,
        alreadySignedIn: false,
        pointsAwarded: 50,
        day: '2027-01-01',
        points: { available: 150, settling: 0 },
      };
    });
    mockedMarket.fetchMarketPoints.mockResolvedValue({ available: 150, settling: 0 });
    mockedMarket.fetchMarketLedger.mockImplementation(async () => signedLedger);
    mockedRewards.fetchPointsRewards
      .mockResolvedValueOnce(sampleRewards())
      .mockResolvedValue(
        sampleRewards({
          periodic: sampleRewards().periodic.map((item) =>
            item.id === 'weekly_signin5' ? { ...item, progress: { current: 3, target: 5 } } : item,
          ),
        }),
      );

    render(<PointsDetail accountId="acc-1" />);
    await screen.findByTestId('points-invite-section');
    expect(screen.getByTestId('points-available')).toHaveTextContent('100');
    expect(screen.getByTestId('points-detail-signin')).toHaveTextContent('签到 +50');
    expect(screen.getByTestId('points-signin-bonus-progress')).toHaveTextContent('2/5 天');

    fireEvent.click(screen.getByTestId('points-detail-signin'));

    await waitFor(() => expect(mockedMarket.signInMarketPoints).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('150')).toBeInTheDocument();
    expect(await screen.findByText('今日已签')).toBeInTheDocument();
    expect(screen.getByTestId('points-signin-count')).toHaveTextContent('本周已签 1 天');
    await waitFor(() =>
      expect(screen.getByTestId('points-signin-bonus-progress')).toHaveTextContent('3/5 天'),
    );
    expect(screen.getByTestId('points-signin-bonus-reward')).toHaveTextContent('+80');
    expect(mockedRewards.fetchPointsRewards).toHaveBeenCalledTimes(2);
  });

  test('邀请新人入口直接可见，可复制邀请码并绑定好友邀请码', async () => {
    seedServer();
    mockedRewards.claimPointsInviteCode.mockResolvedValue(
      sampleRewards({
        newlyGrantedTotal: 100,
        invite: {
          ...sampleRewards().invite!,
          canClaim: false,
          claimedCode: 'ABCD6789',
          claimStatus: 'rewarded',
        },
      }),
    );
    render(<PointsDetail accountId="acc-1" />);

    const invite = await screen.findByTestId('points-invite-section');
    expect(invite).toHaveTextContent('邀请新人');
    expect(screen.getByTestId('points-invite-my-code')).toHaveTextContent('ROCO2345');
    expect(screen.getByTestId('points-invite-progress')).toHaveTextContent('已邀 2 人');
    expect(screen.getByTestId('points-invite-earned')).toHaveTextContent('累计 +650 分');
    expect(screen.getByTestId('points-invite-desc')).toHaveTextContent(
      '好友注册 7 天内填码，每完成 1 项新手任务你即得对应返利，4 项全完成额外加赠 +100 满贯奖（单人最高 +500 分，邀请人数不设上限！好友首同步另得 +100 见面礼）',
    );

    fireEvent.click(screen.getByTestId('points-invite-copy'));
    await waitFor(() => expect(clipboardWrite).toHaveBeenCalledWith('ROCO2345'));
    await waitFor(() =>
      expect(screen.getByTestId('points-invite-copy')).toHaveTextContent('已复制'),
    );

    fireEvent.change(screen.getByTestId('points-invite-input'), { target: { value: 'abcd6789' } });
    fireEvent.click(screen.getByTestId('points-invite-submit'));
    await waitFor(() => expect(mockedRewards.claimPointsInviteCode).toHaveBeenCalledWith('ABCD6789'));
    expect(await screen.findByTestId('points-invite-claimed-status')).toHaveTextContent(
      '已绑定邀请码 ABCD6789，受邀奖励 +100 已到账',
    );
  });

  test('点「去绑定小阿布」弹窗保持打开：外部 pointerdown / 任务刷新不关闭，可生成绑定码并正常关闭、返回键关闭', async () => {
    seedServer();
    // 用同步 mock 记录返回栈：push 累加，back 派发系统返回事件。
    const historyStack: unknown[] = [window.history.state];
    vi.spyOn(window.history, 'pushState').mockImplementation((state: unknown) => {
      historyStack.push(state);
      window.history.replaceState(state, '');
    });
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      if (historyStack.length > 1) historyStack.pop();
      const previous = historyStack[historyStack.length - 1] ?? null;
      window.history.replaceState(previous, '');
      window.dispatchEvent(new PopStateEvent('popstate', { state: previous }));
    });
    const { rerender } = render(<PointsDetail accountId="acc-1" />);

    const bindShortcut = await screen.findByTestId(
      'points-task-action-onboard_bind_bot-bind_bot',
    );
    expect(bindShortcut).toHaveTextContent('去绑定小阿布');
    fireEvent.click(bindShortcut);

    const modal = await screen.findByTestId('bot-bind-modal');
    expect(modal).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '绑定小阿布' })).toBeInTheDocument();

    // 外部 pointerdown 不得关闭；重渲染 / 任务摘要更新也不得重置弹窗。
    fireEvent.pointerDown(document.body, { bubbles: true });
    rerender(<PointsDetail accountId="acc-1" />);
    expect(screen.getByTestId('bot-bind-modal')).toBeInTheDocument();

    // 模拟任务刷新完成：弹窗与已生成的绑定码仍要保持。
    mockedRewards.claimPointsRewards.mockResolvedValue(
      sampleRewards({ newlyGrantedTotal: 15 }),
    );
    fireEvent.click(screen.getByTestId('points-detail-task-claim'));
    await waitFor(() => expect(mockedRewards.claimPointsRewards).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('bot-bind-modal')).toBeInTheDocument();

    fireEvent.click(await screen.findByTestId('bot-points-generate'));
    expect(await screen.findByTestId('bot-points-code')).toHaveTextContent('AB23CD');
    expect(screen.getByTestId('bot-points-command')).toHaveTextContent('rc绑定小布 AB23CD');
    fireEvent.pointerDown(document.body, { bubbles: true });
    expect(screen.getByTestId('bot-bind-modal')).toBeInTheDocument();

    // 关闭按钮：正常关闭。
    fireEvent.click(screen.getByTestId('bot-bind-close'));
    await waitFor(() => expect(screen.queryByTestId('bot-bind-modal')).toBeNull());

    // 再次打开，系统返回键：只关闭绑定弹窗。
    fireEvent.click(screen.getByTestId('points-task-action-onboard_bind_bot-bind_bot'));
    await screen.findByTestId('bot-bind-modal');
    act(() => {
      window.history.back();
    });
    await waitFor(() => expect(screen.queryByTestId('bot-bind-modal')).toBeNull());
    expect(screen.getByTestId('profile-points-detail')).toBeInTheDocument();
  });

  test('我的积分进入任务页，关闭绑定弹窗后立即重开，异步返回回声不误关新弹窗', async () => {
    const { IdentitySection } = await import('../sections/IdentitySection');
    const { makeCtx } = await import('../testContext');
    seedServer();
    mockAsyncHistory();
    const onGoPoints = vi.fn();
    const ctx = makeCtx({ onGoPoints });
    const { rerender } = render(<IdentitySection ctx={ctx} />);
    expect(screen.queryByTestId('points-rewards-toggle')).toBeNull();
    expect(screen.queryByText('任务与礼包')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /我的积分/ }));
    expect(onGoPoints).toHaveBeenCalledTimes(1);
    rerender(<PointsDetail accountId="acc-1" />);

    const bindShortcut = await screen.findByTestId(
      'points-task-action-onboard_bind_bot-bind_bot',
    );
    expect(bindShortcut).toHaveTextContent('去绑定小阿布');
    fireEvent.click(bindShortcut);
    expect(screen.getByTestId('bot-bind-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('bot-bind-close'));
    expect(screen.queryByTestId('bot-bind-modal')).toBeNull();
    expect(window.history.back).toHaveBeenCalledTimes(1);
    // 不等待旧 popstate，立即从真实任务入口打开新弹窗。
    fireEvent.click(bindShortcut);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(screen.getByTestId('bot-bind-modal')).toBeInTheDocument();
    expect(screen.queryByTestId('points-rewards-modal')).toBeNull();

    // 绑定结果仍可正常生成，返回键只关闭绑定弹窗。
    fireEvent.click(await screen.findByTestId('bot-points-generate'));
    expect(await screen.findByTestId('bot-points-code')).toHaveTextContent('AB23CD');
    expect(screen.getByTestId('bot-bind-modal')).toBeInTheDocument();
    act(() => {
      window.history.back();
    });
    await waitFor(() => expect(screen.queryByTestId('bot-bind-modal')).toBeNull());
    expect(screen.getByTestId('profile-points-detail')).toBeInTheDocument();
  });
});
