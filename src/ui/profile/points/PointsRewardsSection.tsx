import { useEffect, useState } from 'react';
import {
  claimPointsRewards,
  fetchPointsRewards,
  type PointsRewardItem,
  type PointsRewardsSummary,
} from '../../../api/pointsRewards';
import { marketErrorText } from '../../market/marketServerModel';
import { refreshServerMarket } from '../../market/serverMarketStore';

const TOGGLE_BTN =
  'flex min-h-7 w-full items-center justify-between gap-1 rounded-md border border-line bg-surface px-2 py-1 text-left text-caption font-semibold text-ink transition-colors active:bg-surface-sunken';

const CLAIM_BTN =
  'mt-2 inline-flex min-h-7 w-full items-center justify-center rounded-md border border-line bg-surface px-2 text-caption font-semibold text-ink-muted transition-colors active:bg-surface-sunken disabled:opacity-60';

function statusText(status: PointsRewardItem['status']): string {
  if (status === 'claimed') return '已领';
  if (status === 'available') return '可领';
  return '待完成';
}

function RewardGroup({ title, items }: { title: string; items: PointsRewardItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-1.5 first:mt-0">
      <p className="text-[10px] font-semibold text-ink-muted">{title}</p>
      <div className="mt-1 space-y-1">
        {items.map((item) => (
          <div
            key={item.id}
            data-testid="points-reward-item"
            data-reward-id={item.id}
            data-status={item.status}
            className="rounded-md border border-line bg-surface px-1.5 py-1"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="min-w-0 truncate text-caption font-semibold text-ink">
                {item.title}
                {item.progress ? (
                  <span className="ml-1 font-normal text-ink-muted">
                    {item.progress.current}/{item.progress.target}
                  </span>
                ) : null}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <span className="text-caption font-semibold text-accent-strong">+{item.delta}</span>
                <span
                  className={`rounded px-1 py-px text-[10px] font-semibold ${
                    item.status === 'claimed'
                      ? 'bg-accent-soft text-accent-strong'
                      : 'bg-surface-sunken text-ink-muted'
                  }`}
                >
                  {statusText(item.status)}
                </span>
              </span>
            </div>
            <p className="mt-0.5 truncate text-[10px] leading-tight text-ink-muted">{item.hint}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function PointsRewardsSectionInner({ accountId }: { accountId: string }) {
  const [summary, setSummary] = useState<PointsRewardsSummary | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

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
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={TOGGLE_BTN}
      >
        <span className="min-w-0 truncate">积分任务与礼包 · 已领 {claimedCount} 项</span>
        <span aria-hidden className="shrink-0 text-ink-muted">
          {open ? '▴' : '▾'}
        </span>
      </button>

      {open ? (
        <div
          data-testid="points-rewards-panel"
          className="mt-1.5 rounded-md border border-line bg-surface p-1.5 text-left"
        >
          <RewardGroup title="过渡礼包" items={summary.migration} />
          <RewardGroup title="新手里程碑" items={summary.onboarding} />
          <RewardGroup title="轻量周期" items={summary.periodic} />

          <button
            type="button"
            data-testid="points-rewards-claim"
            disabled={pending}
            onClick={handleClaim}
            className={CLAIM_BTN}
          >
            {pending ? '检查中...' : '刷新可领奖励'}
          </button>

          {error ? (
            <p role="alert" data-testid="points-rewards-error" className="mt-1 text-center text-caption text-danger">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** 「积分」卡片上的积分任务与过渡礼包折叠区块；未登录不显示。 */
export function PointsRewardsSection({ accountId }: { accountId: string | null }) {
  if (!accountId) return null;
  return <PointsRewardsSectionInner accountId={accountId} />;
}
