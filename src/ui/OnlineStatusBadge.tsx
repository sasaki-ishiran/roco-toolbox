import { useEffect, useState } from 'react';
import {
  extractGameUid,
  ONLINE_STATUS_CACHE_TTL_MS,
  ONLINE_STATUS_COST,
  OnlineStatusApiError,
  queryOnlineStatus,
  readLocalOnlineStatus,
  type OnlineStatusPreview,
  type OnlineStatusView,
} from '../api/onlineStatus';

export interface OnlineStatusBadgeProps {
  /** 目标游戏账号的数字 UID（或 `uid:<digits>`）；无有效数字 UID 时不渲染。 */
  uid?: string | null;
  /** 可选：列表接口附带的上次在线状态缓存（10 分钟内直接展示胶囊，超时展示历史参考并保留刷新入口）。 */
  initialStatus?: OnlineStatusPreview | null;
  /** 紧凑样式（用于卡片底部等空间较紧处）。 */
  compact?: boolean;
  className?: string;
  testId?: string;
}

export function formatCheckedAgo(checkedAt: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - checkedAt) / 1000));
  if (diffSec < 60) return '刚刚';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}小时前`;
  const days = Math.floor(hours / 24);
  return `${days}天前`;
}

export function formatLogoutAgo(lastLogoutTimeSec: number, now = Date.now()): string {
  const tsMs = lastLogoutTimeSec >= 1e11 ? lastLogoutTimeSec : lastLogoutTimeSec * 1000;
  const diffSec = Math.max(0, Math.floor((now - tsMs) / 1000));
  if (diffSec < 60) return '刚刚下线';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}分钟前下线`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}小时前下线`;
  const days = Math.floor(hours / 24);
  return `${days}天前下线`;
}

function resolveLastLogoutTime(status: OnlineStatusPreview | null | undefined): number | null {
  const raw = status?.lastLogoutTime ?? status?.detail?.lastLogoutTime ?? null;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  return raw >= 1e11 ? Math.floor(raw / 1000) : Math.trunc(raw);
}

function pickNewerStatus(
  ...candidates: Array<OnlineStatusPreview | null | undefined>
): OnlineStatusPreview | null {
  let best: OnlineStatusPreview | null = null;
  for (const item of candidates) {
    if (!item || !Number.isFinite(item.checkedAt)) continue;
    if (!best || item.checkedAt > best.checkedAt) {
      best = item;
    }
  }
  return best;
}

function isFreshStatus(status: OnlineStatusPreview | null, now: number): status is OnlineStatusPreview {
  if (!status) return false;
  return now < status.expiresAt && now - status.checkedAt < ONLINE_STATUS_CACHE_TTL_MS;
}

/**
 * 付费查游戏在线状态通用组件（2027-01-01）。
 *
 * - 绝不自动发请求；只有用户主动点击「查在线 · 5 积分」才调用后端；
 * - 命中本地/服务端 10 分钟共享缓存时直接展示状态胶囊，无需重复点查；
 * - 超过 10 分钟的历史缓存会在「查在线 · 5 积分」旁以轻柔小字展示上次结果，并保留主动刷新入口；
 * - 实时查成功展示「● 在线 · N 分钟前」/「● 离线 · N 分钟前」，并轻提示「已扣 5 积分」；
 * - 上游失败、余额不足或未登录均给清晰提示（0 扣分）。
 */
export function OnlineStatusBadge({
  uid,
  initialStatus,
  compact = false,
  className = '',
  testId = 'online-status-badge',
}: OnlineStatusBadgeProps) {
  const normalizedUid = extractGameUid(uid);
  const [queriedStatus, setQueriedStatus] = useState<OnlineStatusView | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setQueriedStatus(null);
    setLoading(false);
    setNotice('');
    setError('');
  }, [normalizedUid]);

  if (!normalizedUid) return null;

  const now = Date.now();
  const localStatus = readLocalOnlineStatus(normalizedUid, now);
  const matchedInitial =
    initialStatus && extractGameUid(initialStatus.uid) === normalizedUid ? initialStatus : null;
  const matchedQueried =
    queriedStatus && extractGameUid(queriedStatus.uid) === normalizedUid ? queriedStatus : null;
  const effectiveStatus = pickNewerStatus(localStatus, matchedInitial, matchedQueried);
  const freshStatus = isFreshStatus(effectiveStatus, now) ? effectiveStatus : null;
  const historyStatus = !freshStatus && effectiveStatus ? effectiveStatus : null;
  const freshLastLogoutTime = resolveLastLogoutTime(freshStatus);
  const historyLastLogoutTime = resolveLastLogoutTime(historyStatus);

  const handleQuery = async () => {
    if (loading) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const result = await queryOnlineStatus(normalizedUid);
      setQueriedStatus(result.status);
      if (result.cached) {
        setNotice('命中缓存，本次免费');
      } else if (result.charged > 0) {
        setNotice(`已扣 ${result.charged} 积分`);
      } else {
        setNotice('已刷新在线状态');
      }
    } catch (err) {
      if (err instanceof OnlineStatusApiError) {
        if (err.code === 'UNAUTHENTICATED') {
          setError('请先登录后查询');
        } else if (err.code === 'insufficient_points') {
          setError(`积分不足，需要 ${err.required ?? ONLINE_STATUS_COST} 积分`);
        } else {
          setError(err.message || '查询失败，未扣积分');
        }
      } else {
        setError('查询失败，未扣积分');
      }
    } finally {
      setLoading(false);
    }
  };

  // 2027-01-01：不再只靠一个小灰点，按钮与结果都带完整文字，紧凑位也保证可读。
  const sizeClass = compact
    ? 'min-h-7 px-2.5 py-1 text-[11px]'
    : 'min-h-8 px-3 py-1 text-[12px]';

  return (
    <span
      className={`inline-flex flex-wrap items-center gap-x-2 gap-y-1 align-middle ${className}`.trim()}
      data-testid={testId}
      data-uid={normalizedUid}
    >
      {freshStatus ? (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border font-semibold ${sizeClass} ${
            freshStatus.online
              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
              : 'border-slate-200 bg-slate-100 text-slate-600'
          }`}
          data-testid={`${testId}-result`}
        >
          <span
            aria-hidden="true"
            className={`text-[13px] leading-none ${freshStatus.online ? 'text-emerald-500' : 'text-slate-400'}`}
          >
            ●
          </span>
          {' '}
          <span>
            {freshStatus.online
              ? `${freshStatus.statusText || '在线'} · ${formatCheckedAgo(freshStatus.checkedAt, now)}`
              : freshLastLogoutTime != null
                ? `离线 · ${formatLogoutAgo(freshLastLogoutTime, now)}`
                : `离线 · ${formatCheckedAgo(freshStatus.checkedAt, now)}`}
          </span>
        </span>
      ) : (
        <>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleQuery()}
            data-testid={`${testId}-btn`}
            className={`inline-flex items-center justify-center gap-1 rounded-full border border-emerald-600 bg-emerald-600 font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-60 ${sizeClass}`}
          >
            {loading ? '查询中…' : `查在线 · ${ONLINE_STATUS_COST} 积分`}
          </button>
          {historyStatus ? (
            <span
              className="text-[11px] font-normal text-slate-500"
              data-testid={`${testId}-history`}
            >
              {!historyStatus.online && historyLastLogoutTime != null
                ? `上次：离线（${formatLogoutAgo(historyLastLogoutTime, now)}）`
                : `上次：${historyStatus.online ? (historyStatus.statusText || '在线') : '离线'} · ${formatCheckedAgo(historyStatus.checkedAt, now)}`}
            </span>
          ) : null}
        </>
      )}
      {notice ? (
        <span
          className="text-[11px] font-medium text-emerald-700"
          role="status"
          data-testid={`${testId}-notice`}
        >
          {notice}
        </span>
      ) : null}
      {error ? (
        <span
          className="text-[11px] font-medium text-rose-600"
          role="alert"
          data-testid={`${testId}-error`}
        >
          {error}
        </span>
      ) : null}
    </span>
  );
}
