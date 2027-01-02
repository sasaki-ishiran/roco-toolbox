import { SIGN_IN_POINTS, shanghaiDayKey, type PointsEntry } from '../../../domain/market';
import type {
  PointsRewardItem,
  PointsRewardsSummary,
} from '../../../api/pointsRewards';
import {
  PointsRewardGroup,
  type PointsTaskAction,
} from './PointsRewardsSection';

const DAY_MS = 86_400_000;
const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;

export interface SigninCalendarDay {
  /** 北京日期 YYYY-MM-DD */
  key: string;
  /** 周一 ~ 周日 */
  weekday: string;
  isToday: boolean;
  signed: boolean;
}

/**
 * 当前自然周（北京时间的周一到周日）的签到日历。
 * 只读服务端返回的近 7 天签到记录，不补造未返回的打卡状态。
 */
export function currentWeekSigninDays(
  now: number,
  signIns: readonly PointsEntry[],
): SigninCalendarDay[] {
  const todayKey = shanghaiDayKey(now);
  // 上海中午 12:00 = UTC 04:00，UTC 日期与上海日期一致，便于按时区无关方式做日历加减。
  const todayNoonUtc = Date.parse(`${todayKey}T04:00:00Z`);
  const dayOfWeek = new Date(todayNoonUtc).getUTCDay();
  const mondayUtc = todayNoonUtc - ((dayOfWeek + 6) % 7) * DAY_MS;
  const signedKeys = new Set(signIns.map((entry) => shanghaiDayKey(entry.at)));
  return WEEKDAY_LABELS.map((weekday, index) => {
    const key = new Date(mondayUtc + index * DAY_MS).toISOString().slice(0, 10);
    return { key, weekday, isToday: key === todayKey, signed: signedKeys.has(key) };
  });
}

function statusLabel(status: PointsRewardItem['status']): string {
  if (status === 'claimed') return '已领';
  if (status === 'available') return '可领';
  return '待完成';
}

function statusClass(status: PointsRewardItem['status']): string {
  if (status === 'claimed') return 'bg-accent-soft text-accent-strong';
  if (status === 'available') return 'bg-accent text-on-accent';
  return 'bg-surface-sunken text-ink-muted';
}

/** 签到日历 + 签到按钮：每天 +50 由 POST /api/points/signin 发放，签到后立即刷新服务端快照。 */
export function PointsSigninSection({
  available,
  signedToday,
  pending,
  signIns,
  onSignIn,
  now,
}: {
  available: number | null;
  signedToday: boolean;
  pending: boolean;
  signIns: readonly PointsEntry[];
  onSignIn: () => void;
  now: number;
}) {
  const days = currentWeekSigninDays(now, signIns);
  const signedCount = days.filter((day) => day.signed).length;
  const loggingIn = available == null;
  return (
    <section
      id="points-anchor-signin"
      data-testid="points-signin"
      className="rounded-card border border-line bg-surface p-s3 shadow-card"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2
            data-testid="points-signin-title"
            className="text-body font-semibold text-ink-strong"
          >
            签到日历
          </h2>
          <p
            data-testid="points-signin-count"
            className="mt-0.5 text-meta text-ink-muted"
          >
            {loggingIn ? (
              '登录后查看本周签到'
            ) : (
              <>
                本周已签{' '}
                <b className="font-semibold text-accent-strong tabular-nums">{signedCount}</b> 天
              </>
            )}
          </p>
        </div>
        {loggingIn ? null : (
          <button
            type="button"
            data-testid="points-detail-signin"
            disabled={signedToday || pending}
            onClick={onSignIn}
            className={`inline-flex min-h-9 shrink-0 items-center justify-center rounded-tile px-3 text-meta font-semibold transition-colors ${
              signedToday
                ? 'border border-line bg-surface-sunken text-ink-muted'
                : 'border border-accent bg-accent text-on-accent active:opacity-80 disabled:opacity-60'
            }`}
          >
            {signedToday ? '今日已签' : pending ? '签到中…' : `签到 +${SIGN_IN_POINTS}`}
          </button>
        )}
      </div>

      <div
        data-testid="points-signin-calendar"
        role="list"
        aria-label="本周签到日历"
        className="mt-2.5 grid grid-cols-7 gap-1"
      >
        {days.map((day) => {
          const state = day.signed ? 'signed' : day.isToday ? 'today' : 'unscheduled';
          return (
            <div
              key={day.key}
              role="listitem"
              data-testid={`points-signin-day-${day.key}`}
              data-state={state}
              aria-label={`周${day.weekday}${day.isToday ? ' 今天' : ''}${day.signed ? ' 已签到' : ''}`}
              className={`flex min-w-0 flex-col items-center rounded-lg border px-0.5 py-1 ${
                day.signed
                  ? 'border-accent-line bg-accent-soft text-accent-strong'
                  : day.isToday
                    ? 'border-accent bg-surface text-ink-strong'
                    : 'border-line-soft bg-surface-sunken text-ink-muted'
              }`}
            >
              <span className="text-caption leading-none">{day.isToday ? '今' : day.weekday}</span>
              <span className="mt-0.5 text-meta font-semibold leading-none tabular-nums">
                {Number(day.key.slice(8))}
              </span>
              <span
                aria-hidden
                className={`mt-0.5 text-caption leading-none ${
                  day.signed ? 'text-accent-strong' : 'text-transparent'
                }`}
              >
                ✓
              </span>
            </div>
          );
        })}
      </div>

      <p data-testid="points-signin-note" className="mt-2 text-caption leading-relaxed text-ink-muted">
        每日签到 +{SIGN_IN_POINTS} 分，签到后自动到账；同一账号每天可签 1 次。
      </p>
    </section>
  );
}

/** 签到额外奖励：展示服务端 `weekly_signin5` 周期任务，不新增或改动奖励数值。 */
export function PointsSigninBonusSection({
  item,
  loading,
  error,
  onRetry,
}: {
  item: PointsRewardItem | undefined;
  loading: boolean;
  error: string;
  onRetry: () => void;
}) {
  if (!item) {
    if (!loading && !error) return null;
    return (
      <section
        id="points-anchor-bonus"
        data-testid="points-signin-bonus"
        className="rounded-card border border-line bg-surface p-s3 shadow-card"
      >
        <h2 className="text-body font-semibold text-ink-strong">签到额外奖励</h2>
        {error ? (
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
            <p role="alert" className="text-meta text-danger">
              签到奖励暂时读取不到，请稍后重试
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex min-h-7 shrink-0 items-center rounded-tile border border-line px-2.5 text-caption font-semibold text-ink active:bg-surface-sunken"
            >
              重试
            </button>
          </div>
        ) : (
          <p className="mt-1.5 text-meta text-ink-muted">正在读取签到奖励…</p>
        )}
      </section>
    );
  }

  const current = item.progress?.current ?? 0;
  const target = item.progress?.target ?? 0;
  const ratio = target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 0;
  return (
    <section
      id="points-anchor-bonus"
      data-testid="points-signin-bonus"
      className="rounded-card border border-line bg-surface p-s3 shadow-card"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-body font-semibold text-ink-strong">签到额外奖励</h2>
          <p
            data-testid="points-signin-bonus-title"
            className="mt-0.5 text-meta font-medium text-ink"
          >
            {item.title}
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-1.5">
          <span
            data-testid="points-signin-bonus-reward"
            className="text-body font-bold text-accent-strong tabular-nums"
          >
            +{item.delta}
          </span>
          <span
            data-testid="points-signin-bonus-status"
            className={`rounded-chip px-2 py-0.5 text-caption font-semibold ${statusClass(item.status)}`}
          >
            {statusLabel(item.status)}
          </span>
        </span>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <div
          role="progressbar"
          aria-label={item.title}
          aria-valuemin={0}
          aria-valuemax={Math.max(1, target)}
          aria-valuenow={Math.min(current, Math.max(1, target))}
          className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-sunken"
        >
          <div
            className="h-full rounded-full bg-accent transition-[width]"
            style={{ width: `${ratio}%` }}
          />
        </div>
        {target > 0 ? (
          <span
            data-testid="points-signin-bonus-progress"
            className="shrink-0 text-caption font-semibold text-ink-muted tabular-nums"
          >
            {current}/{target} 天
          </span>
        ) : null}
      </div>

      <p
        data-testid="points-signin-bonus-hint"
        className="mt-1.5 text-meta leading-relaxed text-ink-muted"
      >
        {item.hint}（按自然周累计，不要求连续签到）
      </p>
    </section>
  );
}

/** 任务栏：把过渡礼包 / 新手里程碑 / 轻量周期任务直接铺在积分页内，不再藏进独立入口。 */
export function PointsTasksSection({
  summary,
  loading,
  pending,
  error,
  onRetry,
  onClaim,
  onTaskAction,
  canHandleAction,
}: {
  summary: PointsRewardsSummary | null;
  loading: boolean;
  pending: boolean;
  error: string;
  onRetry: () => void;
  onClaim: () => void;
  onTaskAction?: (action: PointsTaskAction) => void;
  canHandleAction?: (action: PointsTaskAction) => boolean;
}) {
  if (!summary) {
    return (
      <section
        id="points-anchor-tasks"
        data-testid="points-tasks"
        className="rounded-card border border-line bg-surface p-s3 shadow-card"
      >
        <h2 data-testid="points-tasks-title" className="text-body font-semibold text-ink-strong">
          任务栏
        </h2>
        {error ? (
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
            <p role="alert" data-testid="points-tasks-error" className="text-meta text-danger">
              {error}
            </p>
            <button
              type="button"
              data-testid="points-tasks-retry"
              onClick={onRetry}
              className="inline-flex min-h-7 shrink-0 items-center rounded-tile border border-line px-2.5 text-caption font-semibold text-ink active:bg-surface-sunken"
            >
              重新加载
            </button>
          </div>
        ) : (
          <p className="mt-1.5 text-meta text-ink-muted">
            {loading ? '正在读取任务…' : '暂时没有可展示的任务'}
          </p>
        )}
      </section>
    );
  }

  const periodic = summary.periodic.filter((item) => item.id !== 'weekly_signin5');
  const allItems = [...summary.migration, ...summary.onboarding, ...periodic];
  const claimedCount = allItems.filter((item) => item.status === 'claimed').length;
  const availableCount = allItems.filter((item) => item.status === 'available').length;

  return (
    <section
      id="points-anchor-tasks"
      data-testid="points-tasks"
      className="space-y-2.5 rounded-card border border-line bg-surface p-s3 shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 data-testid="points-tasks-title" className="text-body font-semibold text-ink-strong">
            任务栏
          </h2>
          <p data-testid="points-tasks-count" className="mt-0.5 text-meta text-ink-muted">
            已领 <b className="text-accent-strong tabular-nums">{claimedCount}</b> / {allItems.length} 项
            {availableCount > 0 ? (
              <span className="text-accent-strong"> · 待领 {availableCount}</span>
            ) : null}
          </p>
        </div>
        {summary.newlyGrantedTotal > 0 ? (
          <span
            data-testid="points-tasks-new"
            className="rounded-chip bg-accent-soft px-2 py-0.5 text-caption font-semibold text-accent-strong"
          >
            本次到账 +{summary.newlyGrantedTotal} 分
          </span>
        ) : (
          <span className="text-caption text-ink-muted">达标后自动发放</span>
        )}
      </div>

      {error ? (
        <p role="alert" data-testid="points-task-error" className="text-meta text-danger">
          {error}
        </p>
      ) : null}

      <PointsRewardGroup
        title="过渡礼包"
        items={summary.migration}
        onTaskAction={onTaskAction}
        canHandleAction={canHandleAction}
      />
      <PointsRewardGroup
        title="新手里程碑"
        items={summary.onboarding}
        onTaskAction={onTaskAction}
        canHandleAction={canHandleAction}
      />
      <PointsRewardGroup
        title="轻量周期"
        items={periodic}
        onTaskAction={onTaskAction}
        canHandleAction={canHandleAction}
      />

      <button
        type="button"
        data-testid="points-detail-task-claim"
        disabled={pending}
        onClick={onClaim}
        className="inline-flex min-h-9 w-full items-center justify-center rounded-tile border border-line bg-surface px-3 text-meta font-semibold text-ink transition-colors active:bg-surface-sunken disabled:opacity-60"
      >
        {pending ? '检查中...' : '刷新可领奖励'}
      </button>
    </section>
  );
}
