import { useEffect, useState, type FormEvent } from 'react';
import {
  claimPointsInviteCode,
  type PointsInviteSummary,
  type PointsRewardsSummary,
} from '../../../api/pointsRewards';
import { marketErrorText } from '../../market/marketServerModel';
import { refreshServerMarket } from '../../market/serverMarketStore';

/**
 * 「邀请新人」区块：我的邀请码 / 复制 / 新用户填码。
 *
 * 奖励数值与说明全部来自 `/api/points/rewards` 返回的 `invite`，前端不改口径。
 * 积分与任务融合页和历史的「任务与礼包」弹窗共用这一份区块。
 */
export function PointsInviteSection({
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

  if (!invite.myCode) {
    return (
      <section
        id="points-anchor-invite"
        data-testid="points-invite-section"
        className="space-y-2 rounded-card border border-accent-line bg-surface p-s3 shadow-card"
      >
        <h2 data-testid="points-invite-title" className="text-body font-semibold text-ink-strong">
          邀请新人
        </h2>
        <p className="text-meta text-ink-muted">邀请信息暂时不可用，请稍后重试。</p>
      </section>
    );
  }

  const handleCopy = () => {
    if (!invite.myCode) return;
    const write = navigator.clipboard?.writeText;
    if (typeof write === 'function') {
      void write
        .call(navigator.clipboard, invite.myCode)
        .then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        })
        .catch(() => {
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
    <section
      id="points-anchor-invite"
      data-testid="points-invite-section"
      className="space-y-2 rounded-card border border-accent-line bg-surface p-s3 shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 data-testid="points-invite-title" className="text-body font-semibold text-ink-strong">
          邀请新人
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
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
