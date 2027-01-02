import { useEffect, useState } from 'react';
import { shanghaiDayKey, type PointsEntry } from '../../../domain/market';
import { ModalSurface } from '../../primitives/ModalSurface';
import { BotPointsBindSection } from './BotPointsBindSection';
import {
  PointsSigninBonusSection,
  PointsSigninSection,
  PointsTasksSection,
} from './PointsActivitySections';
import { PointsInviteSection } from './PointsInviteSection';
import {
  formatPoints,
  pointsReasonLabel,
} from './pointsFormat';
import type { PointsTaskAction } from './PointsRewardsSection';
import { usePointsRewards } from './usePointsRewards';
import { useProfilePoints } from './useProfilePoints';

/**
 * 积分明细页（2026-12-07，2026-12-08 改为只读服务端；2027-01-01 融合签到 / 任务 / 邀请）。
 *
 * 一个页面内按顺序展示：
 * 签到日历（每日签到 +50）→ 签到额外奖励（服务端周期任务）→ 任务栏 →
 * 邀请新人 → 积分流水 → 签到记录。
 * 数字、任务状态、邀请奖励全部来自服务端（`useProfilePoints` / `usePointsRewards`）；
 * 未登录只写「登录后查看」，不读本地账本，也不伪造任务 / 邀请状态。
 */
const CLOCK = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function dayPart(at: number): string {
  return shanghaiDayKey(at).slice(5);
}

function timeLabel(at: number, now: number): string {
  const day = shanghaiDayKey(at);
  const today = shanghaiDayKey(now);
  const yesterday = shanghaiDayKey(now - 86_400_000);
  const head = day === today ? '今天' : day === yesterday ? '昨天' : dayPart(at);
  return `${head} ${CLOCK.format(new Date(at))}`;
}

function signedPoints(value: number): string {
  return `${value > 0 ? '+' : ''}${formatPoints(value)}`;
}

function Delta({ value }: { value: number }) {
  return (
    <span
      className={`w-10 shrink-0 text-meta font-semibold ${
        value >= 0 ? 'text-accent-strong' : 'text-danger'
      }`}
    >
      {signedPoints(value)}
    </span>
  );
}

function LedgerRow({ entry, now }: { entry: PointsEntry; now: number }) {
  return (
    <div
      data-testid="points-ledger-row"
      data-reason={entry.reason}
      className="flex min-h-[40px] items-center gap-s2 border-t border-line-soft"
    >
      <Delta value={entry.delta} />
      <span className="min-w-0 flex-1 truncate text-meta text-ink">
        {entry.label || pointsReasonLabel(entry.reason)}
        <small className="ml-1 text-caption text-ink-faint">{timeLabel(entry.at, now)}</small>
      </span>
    </div>
  );
}

function SignInRow({ entry, now }: { entry: PointsEntry; now: number }) {
  return (
    <div
      data-testid="signin-record-row"
      className="flex min-h-[40px] items-center gap-s2 border-t border-line-soft"
    >
      <span className="min-w-0 flex-1 truncate text-meta text-ink">{timeLabel(entry.at, now)}</span>
      <span className="shrink-0 text-meta font-semibold text-accent-strong">
        +{formatPoints(entry.delta)}
      </span>
    </div>
  );
}

export function PointsDetail({
  accountId,
  onBack,
  onTaskAction,
}: {
  accountId: string | null;
  /** 传了才显示「‹ 我的」返回；悬浮窗里不传（2026-12-08 标注） */
  onBack?: () => void;
  /** 可选：调用方有页面级快捷动作时（例如去赐福 / 去上架）可接走其他任务直达。 */
  onTaskAction?: (action: PointsTaskAction) => void;
}) {
  const points = useProfilePoints(accountId);
  const rewards = usePointsRewards(accountId);
  const [botOpen, setBotOpen] = useState(false);
  const now = Date.now();

  // 只在账号被清空 / 切换时收起绑定弹窗；任务或积分数据刷新不重置弹窗状态。
  useEffect(() => {
    if (!accountId) setBotOpen(false);
  }, [accountId]);

  const handleSignIn = () => {
    void points.signIn().then((result) => {
      if (result?.signedIn) rewards.reload();
    });
  };

  const handleTaskAction = (action: PointsTaskAction) => {
    if (action === 'bind_bot') {
      setBotOpen(true);
      return;
    }
    if (action === 'signin') {
      handleSignIn();
      return;
    }
    onTaskAction?.(action);
  };

  const canHandleAction = (action: PointsTaskAction): boolean =>
    action === 'bind_bot' || action === 'signin' || Boolean(onTaskAction);

  const closeBotModal = () => {
    setBotOpen(false);
    // 关闭后重新评估一次任务，绑定完成后「首次绑定小阿布」状态能及时更新。
    if (accountId) rewards.reload();
  };

  const weeklySigninBonus = rewards.summary?.periodic.find(
    (item) => item.id === 'weekly_signin5',
  );
  const invite = rewards.summary?.invite;
  const jumpTo = (id: string) => {
    const target = document.getElementById(id);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'start' });
    }
  };

  return (
    <div data-testid="profile-points-detail" className="space-y-2.5">
      <div
        data-testid="profile-points-head"
        className="flex items-center gap-2 border-b border-line-soft pb-2"
      >
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            data-testid="profile-points-back"
            className="min-h-8 shrink-0 rounded-lg border border-line px-2 text-[11px] text-ink-muted active:bg-surface-sunken"
          >
            ‹ 我的
          </button>
        ) : null}
        <h1
          className="min-w-0 flex-1 text-[16px] font-semibold text-ink-strong"
          data-testid="profile-points-title"
        >
          积分明细
        </h1>
        <span className="shrink-0 text-caption text-ink-muted">签到 · 任务 · 邀请</span>
      </div>

      {points.error ? (
        <p
          role="alert"
          data-testid="points-error"
          className="rounded-lg bg-rose-50 px-2 py-1 text-meta text-rose-700"
        >
          {points.error}
        </p>
      ) : null}
      {points.available == null ? (
        <p
          data-testid="points-login-hint"
          className="rounded-lg bg-amber-50 px-2 py-1 text-meta text-amber-800"
        >
          登录后查看积分与流水
        </p>
      ) : null}

      <section
        data-testid="points-summary"
        className="rounded-card border border-line bg-surface p-s3 shadow-card"
      >
        <div className="grid grid-cols-2 gap-s2" data-testid="profile-points-summary-grid">
          <div data-testid="points-available-box">
            <p className="text-meta text-ink-muted">可用积分</p>
            <b
              data-testid="points-available"
              className={`mt-0.5 block leading-8 text-ink-strong tabular-nums ${
                points.available == null ? 'text-[14px]' : 'text-[24px]'
              }`}
            >
              {points.available == null ? '登录后查看' : formatPoints(points.available)}
            </b>
          </div>
          <div data-testid="points-settling-box">
            <p className="text-meta text-ink-muted">结算中积分</p>
            <b
              data-testid="points-settling"
              className={`mt-0.5 block leading-8 text-ink-strong tabular-nums ${
                points.settling == null ? 'text-[14px]' : 'text-[24px]'
              }`}
            >
              {points.settling == null ? '—' : formatPoints(points.settling)}
            </b>
          </div>
        </div>
      </section>

      {accountId ? (
        <nav
          data-testid="points-section-jump"
          aria-label="积分页快捷入口"
          className="grid grid-cols-3 gap-1.5"
        >
          {[
            { id: 'points-anchor-signin', label: '签到', testId: 'points-jump-signin' },
            { id: 'points-anchor-tasks', label: '任务', testId: 'points-jump-tasks' },
            { id: 'points-anchor-invite', label: '邀请新人', testId: 'points-jump-invite' },
          ].map((entry, index) => (
            <button
              key={entry.id}
              type="button"
              data-testid={entry.testId}
              onClick={() => jumpTo(entry.id)}
              className={`inline-flex min-h-8 min-w-0 items-center justify-center rounded-tile border px-1 text-meta font-semibold transition-colors active:bg-surface-sunken ${
                index === 2
                  ? 'border-accent-line bg-accent-soft text-accent-strong'
                  : 'border-line bg-surface text-ink'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </nav>
      ) : null}

      <PointsSigninSection
        available={points.available}
        signedToday={points.signedToday}
        pending={points.pending}
        signIns={points.signIns}
        onSignIn={handleSignIn}
        now={now}
      />

      {accountId ? (
        <PointsSigninBonusSection
          item={weeklySigninBonus}
          loading={rewards.loading && !rewards.summary}
          error={rewards.summary ? '' : rewards.error}
          onRetry={rewards.reload}
        />
      ) : null}

      {accountId ? (
        <PointsTasksSection
          summary={rewards.summary}
          loading={rewards.loading}
          pending={rewards.pending}
          error={rewards.error}
          onRetry={rewards.reload}
          onClaim={rewards.claim}
          onTaskAction={handleTaskAction}
          canHandleAction={canHandleAction}
        />
      ) : null}

      {accountId ? (
        invite ? (
          <PointsInviteSection
            invite={invite}
            accountId={accountId}
            onUpdated={rewards.applySummary}
          />
        ) : (
          <section
            id="points-anchor-invite"
            data-testid="points-invite-section"
            className="space-y-2 rounded-card border border-accent-line bg-surface p-s3 shadow-card"
          >
            <h2
              data-testid="points-invite-title"
              className="text-body font-semibold text-ink-strong"
            >
              邀请新人
            </h2>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-meta text-ink-muted">
                {rewards.summary
                  ? '邀请信息暂时不可用，请稍后重试。'
                  : rewards.error
                    ? '邀请信息暂时读取不到，请稍后重试。'
                    : '正在读取邀请信息…'}
              </p>
              {rewards.error && !rewards.summary ? (
                <button
                  type="button"
                  data-testid="points-invite-retry"
                  onClick={rewards.reload}
                  className="inline-flex min-h-7 shrink-0 items-center rounded-tile border border-line px-2.5 text-caption font-semibold text-ink active:bg-surface-sunken"
                >
                  重试
                </button>
              ) : null}
            </div>
          </section>
        )
      ) : null}

      <section
        data-testid="points-ledger"
        className="rounded-card border border-line bg-surface px-s3 shadow-card"
      >
        <h2 className="py-2 text-body font-semibold text-ink-strong">积分流水</h2>
        <div data-testid="points-ledger-rows">
          {points.ledger.length === 0 ? (
            <p className="py-3 text-center text-meta text-ink-muted">还没有积分记录</p>
          ) : (
            points.ledger.map((entry) => (
              <LedgerRow key={entry.id} entry={entry} now={now} />
            ))
          )}
        </div>
      </section>

      <section
        data-testid="signin-records"
        className="rounded-card border border-line bg-surface px-s3 shadow-card"
      >
        <h2 className="py-2 text-body font-semibold text-ink-strong">签到记录</h2>
        <div data-testid="signin-record-rows">
          {points.signIns.length === 0 ? (
            <p className="py-3 text-center text-meta text-ink-muted">还没有签到记录</p>
          ) : (
            points.signIns.map((entry) => <SignInRow key={entry.id} entry={entry} now={now} />)
          )}
        </div>
      </section>

      <ModalSurface
        open={botOpen}
        title="绑定小阿布"
        size="md"
        onClose={closeBotModal}
        testId="bot-bind-modal"
        closeTestId="bot-bind-close"
        backdropTestId="bot-bind-backdrop"
      >
        <div className="space-y-3 p-4">
          <p className="text-meta leading-relaxed text-ink-muted">
            绑定 QQ 机器人「小阿布」后，群内查价、查积分与工具箱账号自动同步。
          </p>
          {accountId ? <BotPointsBindSection accountId={accountId} /> : null}
        </div>
      </ModalSurface>
    </div>
  );
}
