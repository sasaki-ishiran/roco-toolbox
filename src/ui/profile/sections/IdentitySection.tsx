import { useEffect, useState } from 'react';
import { fetchBotPointsBinding } from '../../../api/botPoints';
import {
  claimPointsRewards,
  fetchPointsRewards,
  type PointsRewardItem,
  type PointsRewardsSummary,
} from '../../../api/pointsRewards';
import { ImportOutcomeNotice } from '../../ImportOutcomeNotice';
import { marketErrorText } from '../../market/marketServerModel';
import { refreshServerMarket } from '../../market/serverMarketStore';
import { ModalSurface } from '../../primitives/ModalSurface';
import { ProfileHeader } from '../../ProfileHeader';
import { BotPointsBindSection } from '../points/BotPointsBindSection';
import { formatPoints } from '../points/pointsFormat';
import { useProfilePoints } from '../points/useProfilePoints';
import { toggleIdentityPanel, useProfilePanels } from '../profilePanelStore';
import type { SectionProps } from '../types';
import {
  CredentialPanel,
  GuidePanel,
  RolesPanel,
  SwitchPanel,
  SyncPanel,
} from './IdentityPanels';

function rewardStatusText(status: PointsRewardItem['status']): string {
  if (status === 'claimed') return '已领';
  if (status === 'available') return '可领';
  return '待完成';
}

function RewardGroup({ title, items }: { title: string; items: PointsRewardItem[] }) {
  if (items.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-meta font-semibold text-ink-muted">{title}</h3>
      <div className="space-y-2">
        {items.map((item) => (
          <div
            key={item.id}
            data-testid="points-reward-item"
            data-reward-id={item.id}
            data-status={item.status}
            className="rounded-xl border border-line bg-surface p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-body font-semibold leading-snug text-ink-strong">
                    {item.title}
                  </span>
                  {item.progress ? (
                    <span className="rounded-chip bg-surface-sunken px-1.5 py-0.5 text-caption font-semibold text-ink-muted tabular-nums">
                      {item.progress.current}/{item.progress.target}
                    </span>
                  ) : null}
                </div>
              </div>
              <span className="flex shrink-0 items-center gap-1.5">
                <span className="text-body font-bold text-accent-strong tabular-nums">
                  +{item.delta}
                </span>
                <span
                  className={`rounded-chip px-2 py-0.5 text-caption font-semibold ${
                    item.status === 'claimed'
                      ? 'bg-accent-soft text-accent-strong'
                      : item.status === 'available'
                        ? 'bg-accent text-on-accent'
                        : 'bg-surface-sunken text-ink-muted'
                  }`}
                >
                  {rewardStatusText(item.status)}
                </span>
              </span>
            </div>
            <p className="mt-1.5 text-meta leading-relaxed text-ink-muted">{item.hint}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * 顶部身份卡区块（2026-12-29 首页工作台改版）：
 * - 上半部：头像 / 账号名 / 角色 chips / 右侧紧凑胶囊按钮（同步·切换账号 或 注册·登录）
 * - 下半部：一行 3 等分快捷栏（我的积分 / 任务与礼包 / 绑定小阿布），带浅分隔线
 * - 卡下：登录 / 注册 / 同步 / 切换账号 / 我的角色 展开区（与采集面板互斥）
 */
export function IdentitySection({ ctx }: SectionProps) {
  const panels = useProfilePanels();
  const action = panels.identity;
  const [notice, setNotice] = useState<string | null>(null);
  const points = useProfilePoints(ctx.accountId);

  // 任务与礼包状态（独立弹窗）
  const [rewards, setRewards] = useState<PointsRewardsSummary | null>(null);
  const [rewardsOpen, setRewardsOpen] = useState(false);
  const [rewardsPending, setRewardsPending] = useState(false);
  const [rewardsError, setRewardsError] = useState('');

  // 绑定小阿布状态（独立弹窗）
  const [botBound, setBotBound] = useState<boolean | null>(null);
  const [botOpen, setBotOpen] = useState(false);

  useEffect(() => {
    if (!ctx.accountId) {
      setRewards(null);
      setRewardsOpen(false);
      setRewardsError('');
      setBotBound(null);
      setBotOpen(false);
      return;
    }
    let alive = true;
    const accId = ctx.accountId;
    fetchPointsRewards()
      .then((next) => {
        if (!alive) return;
        setRewards(next);
        if (next.newlyGrantedTotal > 0) void refreshServerMarket(accId);
      })
      .catch(() => {
        // 首次静默失败不阻塞首屏
      });
    fetchBotPointsBinding()
      .then((next) => {
        if (!alive) return;
        setBotBound(next.bound === true);
      })
      .catch(() => {
        if (!alive) return;
        setBotBound(false);
      });
    return () => {
      alive = false;
    };
  }, [ctx.accountId]);

  const openIdentity = (kind: Parameters<typeof toggleIdentityPanel>[0]) => {
    setNotice(null);
    toggleIdentityPanel(kind);
  };

  const activeAction =
    action === 'sync' ||
    action === 'switch' ||
    action === 'roles' ||
    action === 'login' ||
    action === 'register'
      ? action
      : null;

  const allRewards = rewards
    ? [...rewards.migration, ...rewards.onboarding, ...rewards.periodic]
    : [];
  const claimedCount = allRewards.filter((item) => item.status === 'claimed').length;
  const availableCount = allRewards.filter((item) => item.status === 'available').length;
  const totalRewards = allRewards.length;

  const handleClaimRewards = () => {
    if (!ctx.accountId || rewardsPending) return;
    setRewardsPending(true);
    setRewardsError('');
    const accId = ctx.accountId;
    claimPointsRewards()
      .then((next) => {
        setRewards(next);
        if (next.newlyGrantedTotal > 0) void refreshServerMarket(accId);
      })
      .catch((failure: unknown) => setRewardsError(marketErrorText(failure)))
      .finally(() => setRewardsPending(false));
  };

  const handleOpenRewards = () => {
    if (!ctx.accountId) {
      openIdentity('login');
      return;
    }
    setRewardsOpen(true);
    if (!rewards) {
      const accId = ctx.accountId;
      fetchPointsRewards()
        .then((next) => {
          setRewards(next);
          if (next.newlyGrantedTotal > 0) void refreshServerMarket(accId);
        })
        .catch((failure: unknown) => setRewardsError(marketErrorText(failure)));
    }
  };

  const handleOpenBot = () => {
    if (!ctx.accountId) {
      openIdentity('login');
      return;
    }
    setBotOpen(true);
  };

  const closeBotModal = () => {
    setBotOpen(false);
    if (ctx.accountId) {
      fetchBotPointsBinding()
        .then((next) => setBotBound(next.bound === true))
        .catch(() => undefined);
    }
  };

  const shortcutBar = (
    <div
      data-testid="identity-shortcuts"
      className="mt-2.5 grid grid-cols-3 divide-x divide-line-soft border-t border-line-soft pt-2.5"
    >
      <button
        type="button"
        data-testid="profile-entry-points"
        onClick={ctx.onGoPoints}
        className="flex min-h-[44px] min-w-0 flex-col items-center justify-center rounded-tile px-1 py-1 text-center transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="flex max-w-full items-baseline justify-center gap-0.5 truncate">
          {points.available == null ? (
            <span
              data-testid="profile-entry-points-value"
              className="text-meta font-semibold text-ink-muted"
            >
              登录后看
            </span>
          ) : (
            <>
              <span
                data-testid="profile-entry-points-value"
                className="text-body font-bold text-accent-strong tabular-nums"
              >
                {formatPoints(points.available)}
              </span>
              <span className="text-caption text-ink-muted" data-testid="profile-entry-points-unit">
                分
              </span>
            </>
          )}
        </span>
        <span
          data-testid="profile-entry-points-title"
          className="mt-0.5 flex items-center gap-1 text-caption text-ink-muted"
        >
          <span>我的积分</span>
          {points.available != null && !points.signedToday ? (
            <span className="inline-block size-1.5 rounded-full bg-accent" aria-label="可签到" />
          ) : null}
        </span>
      </button>

      <button
        type="button"
        data-testid="points-rewards-toggle"
        aria-haspopup="dialog"
        aria-expanded={rewardsOpen}
        onClick={handleOpenRewards}
        className="flex min-h-[44px] min-w-0 flex-col items-center justify-center rounded-tile px-1 py-1 text-center transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="max-w-full truncate text-meta font-semibold text-ink-strong tabular-nums">
          {!ctx.accountId ? (
            <span className="text-ink-muted">登录后领</span>
          ) : availableCount > 0 ? (
            <span className="text-accent-strong">待领 {availableCount}</span>
          ) : totalRewards > 0 ? (
            `${claimedCount}/${totalRewards}`
          ) : (
            '查看进度'
          )}
        </span>
        <span className="mt-0.5 text-caption text-ink-muted">任务与礼包</span>
      </button>

      <button
        type="button"
        data-testid="home-quick-bot-bind"
        aria-haspopup="dialog"
        aria-expanded={botOpen}
        onClick={handleOpenBot}
        className="flex min-h-[44px] min-w-0 flex-col items-center justify-center rounded-tile px-1 py-1 text-center transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span
          className={`max-w-full truncate text-meta font-semibold ${
            !ctx.accountId
              ? 'text-ink-muted'
              : botBound
                ? 'text-accent-strong'
                : 'text-ink-strong'
          }`}
        >
          {!ctx.accountId ? '未登录' : botBound === true ? '已绑定' : '未绑定'}
        </span>
        <span className="mt-0.5 text-caption text-ink-muted">绑定小阿布</span>
      </button>
    </div>
  );

  return (
    <div data-section="identity">
      <ProfileHeader
        snapshots={ctx.snapshots}
        accountId={ctx.accountId}
        accountName={ctx.accountName}
        avatar={ctx.avatar}
        onAvatarClick={ctx.onOpenAvatar}
        onGoIdentity={ctx.onGoIdentity}
        onRegister={() => openIdentity('register')}
        onLogin={() => openIdentity('login')}
        onSync={() => openIdentity('sync')}
        onSwitchAccount={() => openIdentity('switch')}
        onOpenRoles={() => openIdentity('roles')}
        activeAction={activeAction}
        notice={
          <>
            {notice ? (
              <p
                role="status"
                data-testid="profile-identity-notice"
                className="mt-s2 rounded-tile border border-accent-line bg-accent-soft px-2 py-1.5 text-caption leading-snug text-accent-strong"
              >
                {notice}
              </p>
            ) : null}
            <ImportOutcomeNotice onOpenSync={() => openIdentity('sync')} />
          </>
        }
        footer={shortcutBar}
      />

      {action ? (
        <div
          data-testid="profile-identity-panel"
          data-panel={action}
          className={`mt-2.5 flex flex-col rounded-card border border-line bg-surface p-s3 shadow-card ${
            action === 'sync' || action === 'switch' ? 'min-h-[17rem]' : ''
          }`}
        >
          {action === 'login' || action === 'register' ? (
            <CredentialPanel mode={action} ctx={ctx} onNotice={setNotice} />
          ) : null}
          {action === 'guide' ? <GuidePanel /> : null}
          {action === 'sync' ? <SyncPanel ctx={ctx} onNotice={setNotice} /> : null}
          {action === 'switch' ? <SwitchPanel ctx={ctx} onNotice={setNotice} /> : null}
          {action === 'roles' ? <RolesPanel ctx={ctx} onNotice={setNotice} /> : null}
        </div>
      ) : null}

      {ctx.avatarNotice ? (
        <p
          role="status"
          data-testid="profile-avatar-notice"
          className={`mt-s1 text-caption ${
            ctx.avatarNotice.tone === 'error' ? 'text-danger' : 'text-ink-muted'
          }`}
        >
          {ctx.avatarNotice.text}
        </p>
      ) : null}

      <ModalSurface
        open={rewardsOpen}
        title="积分任务与礼包"
        size="md"
        onClose={() => setRewardsOpen(false)}
        testId="points-rewards-modal"
        closeTestId="points-rewards-close"
        backdropTestId="points-rewards-backdrop"
        footer={
          <div className="space-y-2">
            {rewardsError ? (
              <p
                role="alert"
                data-testid="points-rewards-error"
                className="text-center text-meta text-danger"
              >
                {rewardsError}
              </p>
            ) : null}
            <button
              type="button"
              data-testid="points-rewards-claim"
              disabled={rewardsPending}
              onClick={handleClaimRewards}
              className="inline-flex min-h-10 w-full items-center justify-center rounded-tile border border-line bg-surface px-3 text-body font-semibold text-ink transition-colors active:bg-surface-sunken disabled:opacity-60"
            >
              {rewardsPending ? '检查中...' : '刷新可领奖励'}
            </button>
          </div>
        }
      >
        <div data-testid="points-rewards-panel" className="space-y-4 p-4 text-left">
          {rewards ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-sunken px-3 py-2">
                <span className="text-meta font-semibold text-ink">
                  已领 {claimedCount} / {totalRewards} 项
                </span>
                {rewards.newlyGrantedTotal > 0 ? (
                  <span className="rounded-chip bg-accent-soft px-2 py-0.5 text-caption font-semibold text-accent-strong">
                    本次到账 +{rewards.newlyGrantedTotal} 分
                  </span>
                ) : (
                  <span className="text-caption text-ink-muted">达标后自动发放</span>
                )}
              </div>
              <RewardGroup title="过渡礼包" items={rewards.migration} />
              <RewardGroup title="新手里程碑" items={rewards.onboarding} />
              <RewardGroup title="轻量周期" items={rewards.periodic} />
            </>
          ) : (
            <p className="py-6 text-center text-meta text-ink-muted">正在读取任务与礼包…</p>
          )}
        </div>
      </ModalSurface>

      <ModalSurface
        open={botOpen}
        title="绑定小阿布"
        size="md"
        onClose={closeBotModal}
        testId="bot-bind-modal"
        closeTestId="bot-bind-close"
      >
        <div className="space-y-3 p-4">
          <p className="text-meta leading-relaxed text-ink-muted">
            绑定 QQ 机器人「小阿布」后，群内查价、查积分与工具箱账号自动同步。
          </p>
          <BotPointsBindSection accountId={ctx.accountId} />
        </div>
      </ModalSurface>
    </div>
  );
}
