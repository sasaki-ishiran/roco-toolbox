import { useEffect, useState, type FormEvent } from 'react';
import {
  claimPointsInviteCode,
  claimPointsRewards,
  fetchPointsRewards,
  type PointsInviteSummary,
  type PointsRewardItem,
  type PointsRewardsSummary,
} from '../../../api/pointsRewards';
import { marketErrorText } from '../../market/marketServerModel';
import { refreshServerMarket } from '../../market/serverMarketStore';
import { ModalSurface } from '../../primitives/ModalSurface';

const ENTRY_BTN =
  'flex min-h-8 w-full items-center justify-between gap-1 rounded-tile border border-line bg-surface px-2 py-1 text-left text-meta font-semibold text-ink transition-colors active:bg-surface-sunken';

const CLAIM_BTN =
  'inline-flex min-h-10 w-full items-center justify-center rounded-tile border border-line bg-surface px-3 text-body font-semibold text-ink transition-colors active:bg-surface-sunken disabled:opacity-60';

export type PointsTaskAction =
  | 'blessing'
  | 'shelf'
  | 'bind_bot'
  | 'sync'
  | 'goal'
  | 'market'
  | 'signin';

export interface PointsTaskShortcut {
  action: PointsTaskAction;
  label: string;
}

const TASK_SHORTCUTS: Readonly<Record<string, readonly PointsTaskShortcut[]>> = {
  daily_community: [
    { action: 'blessing', label: '去赐福' },
    { action: 'shelf', label: '去上架' },
  ],
  onboard_bind_bot: [{ action: 'bind_bot', label: '去绑定' }],
  migration_qq: [{ action: 'bind_bot', label: '去绑定' }],
  onboard_sync: [{ action: 'sync', label: '去同步' }],
  daily_sync: [{ action: 'sync', label: '去同步' }],
  weekly_sync3: [{ action: 'sync', label: '去同步' }],
  onboard_goal: [{ action: 'goal', label: '去设定' }],
  onboard_market: [{ action: 'market', label: '去集市' }],
  weekly_trade: [{ action: 'market', label: '去集市' }],
  weekly_signin5: [{ action: 'signin', label: '去签到' }],
};

export function taskShortcutsFor(itemId: string): readonly PointsTaskShortcut[] {
  return TASK_SHORTCUTS[itemId] ?? [];
}

function statusText(status: PointsRewardItem['status']): string {
  if (status === 'claimed') return '已领';
  if (status === 'available') return '可领';
  return '待完成';
}

export function PointsRewardGroup({
  title,
  items,
  onTaskAction,
  canHandleAction,
}: {
  title: string;
  items: PointsRewardItem[];
  onTaskAction?: (action: PointsTaskAction) => void;
  canHandleAction?: (action: PointsTaskAction) => boolean;
}) {
  if (items.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-meta font-semibold text-ink-muted">{title}</h3>
      <div className="space-y-2">
        {items.map((item) => {
          const shortcuts =
            item.status !== 'claimed' && onTaskAction
              ? taskShortcutsFor(item.id).filter((s) =>
                  canHandleAction ? canHandleAction(s.action) : true,
                )
              : [];
          return (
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
                    {statusText(item.status)}
                  </span>
                </span>
              </div>
              <p className="mt-1.5 text-meta leading-relaxed text-ink-muted">{item.hint}</p>
              {shortcuts.length > 0 ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {shortcuts.map((shortcut) => (
                    <button
                      key={shortcut.action}
                      type="button"
                      data-testid={`points-task-action-${item.id}-${shortcut.action}`}
                      data-task-action={shortcut.action}
                      onClick={() => onTaskAction?.(shortcut.action)}
                      className="inline-flex min-h-7 items-center gap-0.5 rounded-tile border border-accent-line bg-accent-soft px-2.5 py-0.5 text-caption font-semibold text-accent-strong transition-colors active:opacity-80"
                    >
                      <span>{shortcut.label}</span>
                      <span aria-hidden>›</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function InviteSection({
  invite,
  accountId,
  onUpdated,
}: {
  invite: PointsInviteSummary;
  accountId: string;
  onUpdated: (next: PointsRewardsSummary) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [inviteError, setInviteError] = useState('');

  useEffect(() => {
    setCopied(false);
    setCodeInput('');
    setInviteError('');
  }, [accountId]);

  if (!invite.myCode) return null;

  const handleCopy = () => {
    if (!invite.myCode) return;
    const write = navigator.clipboard?.writeText;
    if (typeof write === 'function') {
      void write.call(navigator.clipboard, invite.myCode).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      }).catch(() => {
        setCopied(false);
      });
    } else {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const trimmed = codeInput.trim();
    if (!trimmed) {
      setInviteError('请先输入好友邀请码');
      return;
    }
    setSubmitting(true);
    setInviteError('');
    claimPointsInviteCode(trimmed)
      .then((next) => {
        setCodeInput('');
        onUpdated(next);
        if (next.newlyGrantedTotal > 0) {
          void refreshServerMarket(accountId);
        }
      })
      .catch((failure: unknown) => setInviteError(marketErrorText(failure)))
      .finally(() => setSubmitting(false));
  };

  return (
    <section data-testid="points-invite-section" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-meta font-semibold text-ink-muted">邀请新人</h3>
        <div className="flex items-center gap-1.5">
          {invite.totalEarned > 0 ? (
            <span
              data-testid="points-invite-earned"
              className="rounded-chip bg-accent-soft px-1.5 py-0.5 text-caption font-semibold text-accent-strong tabular-nums"
            >
              累计 +{invite.totalEarned} 分
            </span>
          ) : null}
          <span
            data-testid="points-invite-progress"
            className="rounded-chip bg-surface-sunken px-1.5 py-0.5 text-caption font-semibold text-ink-muted tabular-nums"
          >
            已邀 {invite.invitedCount} 人
          </span>
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-line bg-surface p-3">
        <div className="flex items-center justify-between gap-2 rounded-lg border border-line-soft bg-surface-sunken px-3 py-2">
          <div className="min-w-0">
            <p className="text-caption text-ink-muted">我的邀请码</p>
            <p
              data-testid="points-invite-my-code"
              className="mt-0.5 font-mono text-body font-bold tracking-wider text-ink-strong"
            >
              {invite.myCode}
            </p>
          </div>
          <button
            type="button"
            data-testid="points-invite-copy"
            onClick={handleCopy}
            className="inline-flex min-h-8 shrink-0 items-center justify-center rounded-tile border border-line bg-surface px-2.5 text-meta font-semibold text-ink transition-colors active:bg-surface-sunken"
          >
            {copied ? '已复制' : '复制邀请码'}
          </button>
        </div>

        <p data-testid="points-invite-desc" className="text-meta leading-relaxed text-ink-muted">
          好友注册 7 天内填码，每完成 1 项新手任务你即得对应返利，4 项全完成额外加赠 +100 满贯奖（单人最高 +{invite.inviterDelta} 分，邀请人数不设上限！好友首同步另得 +{invite.inviteeDelta} 见面礼）
        </p>

        {invite.claimStatus === 'rewarded' ? (
          <p
            data-testid="points-invite-claimed-status"
            className="rounded-lg bg-accent-soft px-2.5 py-1.5 text-meta font-medium text-accent-strong"
          >
            已绑定邀请码 {invite.claimedCode}，受邀奖励 +{invite.inviteeDelta} 已到账
          </p>
        ) : invite.claimStatus === 'pending' ? (
          <p
            data-testid="points-invite-claimed-status"
            className="rounded-lg bg-surface-sunken px-2.5 py-1.5 text-meta text-ink-muted"
          >
            已绑定邀请码 {invite.claimedCode}，完成首次采集同步后自动到账 +{invite.inviteeDelta}
          </p>
        ) : invite.canClaim ? (
          <form onSubmit={handleSubmit} className="space-y-1.5">
            <div className="flex items-center gap-2">
              <input
                type="text"
                data-testid="points-invite-input"
                value={codeInput}
                onChange={(event) => {
                  setCodeInput(event.target.value.toUpperCase());
                  if (inviteError) setInviteError('');
                }}
                placeholder="输入好友邀请码"
                maxLength={12}
                aria-label="好友邀请码"
                className="min-h-9 min-w-0 flex-1 rounded-tile border border-line bg-surface-sunken px-2.5 font-mono text-meta uppercase tracking-wider text-ink-strong placeholder:font-sans placeholder:tracking-normal placeholder:text-ink-faint focus:border-accent focus:outline-none"
              />
              <button
                type="submit"
                data-testid="points-invite-submit"
                disabled={submitting}
                className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-tile border border-accent bg-accent px-3 text-meta font-semibold text-on-accent transition-opacity active:opacity-80 disabled:opacity-60"
              >
                {submitting ? '提交中...' : '绑定'}
              </button>
            </div>
            {inviteError ? (
              <p
                role="alert"
                data-testid="points-invite-error"
                className="text-caption text-danger"
              >
                {inviteError}
              </p>
            ) : null}
          </form>
        ) : null}
      </div>
    </section>
  );
}

function PointsRewardsSectionInner({
  accountId,
  onTaskAction,
  canHandleAction,
}: {
  accountId: string;
  onTaskAction?: (action: PointsTaskAction) => void;
  canHandleAction?: (action: PointsTaskAction) => boolean;
}) {
  const [summary, setSummary] = useState<PointsRewardsSummary | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const handleTaskAction = onTaskAction
    ? (action: PointsTaskAction) => {
        setOpen(false);
        onTaskAction(action);
      }
    : undefined;

  useEffect(() => {
    let alive = true;
    setSummary(null);
    setOpen(false);
    setError('');
    fetchPointsRewards()
      .then((next) => {
        if (!alive) return;
        setSummary(next);
        if (next.newlyGrantedTotal > 0) {
          void refreshServerMarket(accountId);
        }
      })
      .catch(() => {
        // 首次静默加载失败不挤占积分卡版面
      });
    return () => {
      alive = false;
    };
  }, [accountId]);

  if (!summary) return null;

  const allItems = [...summary.migration, ...summary.onboarding, ...summary.periodic];
  const claimedCount = allItems.filter((item) => item.status === 'claimed').length;
  const totalCount = allItems.length;

  const handleClaim = () => {
    if (pending) return;
    setPending(true);
    setError('');
    claimPointsRewards()
      .then((next) => {
        setSummary(next);
        if (next.newlyGrantedTotal > 0) {
          void refreshServerMarket(accountId);
        }
      })
      .catch((failure: unknown) => setError(marketErrorText(failure)))
      .finally(() => setPending(false));
  };

  return (
    <div
      data-testid="profile-points-rewards"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      className="mt-1.5 w-full"
    >
      {summary.newlyGrantedTotal > 0 ? (
        <div
          data-testid="points-rewards-new-pill"
          className="mb-1 flex items-center justify-center rounded-md border border-accent-line bg-accent-soft px-1.5 py-0.5 text-caption font-semibold text-accent-strong"
        >
          已自动发放 +{summary.newlyGrantedTotal} 分
        </div>
      ) : null}

      <button
        type="button"
        data-testid="points-rewards-toggle"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={ENTRY_BTN}
      >
        <span className="min-w-0 truncate">任务与礼包</span>
        <span className="flex shrink-0 items-center gap-0.5 text-caption font-semibold text-ink-muted tabular-nums">
          <span>
            {claimedCount}/{totalCount}
          </span>
          <span aria-hidden>›</span>
        </span>
      </button>

      <ModalSurface
        open={open}
        title="积分任务与礼包"
        size="md"
        onClose={() => setOpen(false)}
        testId="points-rewards-modal"
        closeTestId="points-rewards-close"
        backdropTestId="points-rewards-backdrop"
        footer={
          <div className="space-y-2">
            {error ? (
              <p
                role="alert"
                data-testid="points-rewards-error"
                className="text-center text-meta text-danger"
              >
                {error}
              </p>
            ) : null}
            <button
              type="button"
              data-testid="points-rewards-claim"
              disabled={pending}
              onClick={handleClaim}
              className={CLAIM_BTN}
            >
              {pending ? '检查中...' : '刷新可领奖励'}
            </button>
          </div>
        }
      >
        <div data-testid="points-rewards-panel" className="space-y-4 p-4 text-left">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-sunken px-3 py-2">
            <span className="text-meta font-semibold text-ink">
              已领 {claimedCount} / {totalCount} 项
            </span>
            {summary.newlyGrantedTotal > 0 ? (
              <span className="rounded-chip bg-accent-soft px-2 py-0.5 text-caption font-semibold text-accent-strong">
                本次到账 +{summary.newlyGrantedTotal} 分
              </span>
            ) : (
              <span className="text-caption text-ink-muted">达标后自动发放</span>
            )}
          </div>

          <PointsRewardGroup
            title="过渡礼包"
            items={summary.migration}
            onTaskAction={handleTaskAction}
            canHandleAction={canHandleAction}
          />
          <PointsRewardGroup
            title="新手里程碑"
            items={summary.onboarding}
            onTaskAction={handleTaskAction}
            canHandleAction={canHandleAction}
          />
          <PointsRewardGroup
            title="轻量周期"
            items={summary.periodic}
            onTaskAction={handleTaskAction}
            canHandleAction={canHandleAction}
          />
          {summary.invite ? (
            <InviteSection
              invite={summary.invite}
              accountId={accountId}
              onUpdated={(next) => setSummary(next)}
            />
          ) : null}
        </div>
      </ModalSurface>
    </div>
  );
}

/** 「积分」卡片上的积分任务与过渡礼包入口（点击弹出独立窗口）；未登录不显示。 */
export function PointsRewardsSection({
  accountId,
  onTaskAction,
  canHandleAction,
}: {
  accountId: string | null;
  onTaskAction?: (action: PointsTaskAction) => void;
  canHandleAction?: (action: PointsTaskAction) => boolean;
}) {
  if (!accountId) return null;
  return (
    <PointsRewardsSectionInner
      accountId={accountId}
      onTaskAction={onTaskAction}
      canHandleAction={canHandleAction}
    />
  );
}
