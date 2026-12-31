import { shanghaiDayKey, type PointsEntry } from '../../../domain/market';
import { formatPoints, pointsReasonLabel } from './pointsFormat';
import { useProfilePoints } from './useProfilePoints';

/**
 * 积分明细页（2026-12-07，2026-12-08 改为只读服务端）。
 *
 * 结构来自已确认原型 `my-page.html` 的第二页：
 * 返回行 → 可用 / 结算中 → 积分流水 → 签到记录。
 * 数字与流水全部来自服务端（见 `useProfilePoints`）；未登录只写「登录后查看」，不读本地账本。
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
      <span className="shrink-0 text-meta font-semibold text-accent-strong">+50</span>
    </div>
  );
}

export function PointsDetail({
  accountId,
  onBack,
}: {
  accountId: string | null;
  /** 传了才显示「‹ 我的」返回；悬浮窗里不传（2026-12-08 标注） */
  onBack?: () => void;
}) {
  const points = useProfilePoints(accountId);
  const now = Date.now();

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
            className="min-h-8 rounded-lg border border-line px-2 text-[11px] text-ink-muted active:bg-surface-sunken"
          >
            ‹ 我的
          </button>
        ) : null}
        <h1 className="min-w-0 flex-1 text-[16px] font-semibold text-ink-strong" data-testid="profile-points-title">
          积分明细
        </h1>
        {points.available != null ? (
          <button
            type="button"
            data-testid="points-detail-signin"
            disabled={points.signedToday || points.pending}
            onClick={() => points.signIn()}
            className={`inline-flex min-h-7 shrink-0 items-center justify-center rounded-tile px-2.5 text-meta font-semibold transition-colors ${
              points.signedToday
                ? 'border border-line bg-surface-sunken text-ink-muted'
                : 'border border-accent bg-accent text-on-accent active:opacity-80'
            }`}
          >
            {points.signedToday ? '今日已签' : points.pending ? '签到中…' : '签到 +50'}
          </button>
        ) : null}
      </div>

      {points.error ? (
        <p role="alert" data-testid="points-error" className="rounded-lg bg-rose-50 px-2 py-1 text-meta text-rose-700">
          {points.error}
        </p>
      ) : null}
      {points.available == null ? (
        <p data-testid="points-login-hint" className="rounded-lg bg-amber-50 px-2 py-1 text-meta text-amber-800">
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
    </div>
  );
}
