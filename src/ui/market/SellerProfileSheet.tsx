import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { fetchSellerProfile, type SellerProfile } from '../../api/market';
import { extractGameUid, type OnlineStatusPreview } from '../../api/onlineStatus';
import { useBackStackEntry } from '../historyBackStack';
import { OnlineStatusBadge } from '../OnlineStatusBadge';
import { marketErrorText } from './marketServerModel';
import { ratingLabelOf, sellerTrustText } from './marketUpgradeModel';
import './MarketBuyerP1.css';

/**
 * 卖家公开名片（T-20261223-01 · 方案 §4.2⑤ / AC-02 / AC-11）。
 *
 * 复用买方 P1 的底部弹层样式；打开即读 `fetchSellerProfile`，处理 loading / error / retry。
 * 只展示公开信息：展示名、加入日期、聚合统计、常在时段、匿名评价摘要；
 * 2027-01-01：买家端只展示公开资料、常在时段与匿名评价；「查在线」移到名片抬头右侧。
 * 不展示任何买家身份（接口的 recentRatings 本身不含买家字段，这里也不补）。
 */

export interface SellerProfileSheetProps {
  sellerId: string;
  sellerName: string;
  /** 可选：来自当前挂单蛋快照的卖家游戏 UID（仅用于用户主动点击查在线）。 */
  sellerGameUid?: string | null;
  /** 可选：列表接口带回的上次在线状态缓存。 */
  lastOnlineStatus?: OnlineStatusPreview | null;
  onClose: () => void;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; profile: SellerProfile }
  | { status: 'error'; message: string };

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const pad = (value: number): string => String(value).padStart(2, '0');

/** 加入日期 / 评价日期：本地时区 YYYY-MM-DD；缺失或非法返回空串（不显示假日期）。 */
function formatDay(at: number | null | undefined): string {
  if (at == null || !Number.isFinite(at)) return '';
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function SellerProfileSheet({
  sellerId,
  sellerName,
  sellerGameUid,
  lastOnlineStatus,
  onClose,
}: SellerProfileSheetProps) {
  const titleId = useId();
  const sheetRef = useRef<HTMLElement>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  useBackStackEntry(true, onClose, 'seller-profile');

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    fetchSellerProfile(sellerId)
      .then((profile) => {
        if (!cancelled) setState({ status: 'ready', profile });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ status: 'error', message: marketErrorText(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [sellerId, reloadKey]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => sheetRef.current?.focus({ preventScroll: true }), 0);
    return () => {
      window.clearTimeout(timer);
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab') return;
    const nodes = sheetRef.current
      ? [...sheetRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
      : [];
    if (nodes.length === 0) {
      event.preventDefault();
      sheetRef.current?.focus();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (!event.shiftKey && (active === last || !sheetRef.current?.contains(active))) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && (active === first || active === sheetRef.current)) {
      event.preventDefault();
      last.focus();
    }
  };

  const profile = state.status === 'ready' ? state.profile : null;
  const displayName = profile?.name?.trim() || sellerName || '卖家';
  const joinedText = formatDay(profile?.joinedAt);
  const ratings = profile?.recentRatings ?? [];
  const status = profile?.status ?? null;
  const scheduleText = status?.scheduleText?.trim() ?? '';
  const profileOnlineUid = extractGameUid(sellerGameUid);

  return createPortal(
    <div className="mp1-root mp1-overlay mp1-profile-overlay" data-testid="seller-profile-overlay">
      <button
        type="button"
        className="mp1-backdrop"
        data-testid="seller-profile-backdrop"
        aria-label="关闭卖家名片"
        tabIndex={-1}
        onClick={onClose}
      />
      <section
        className="mp1-sheet mp1-profile-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="seller-profile"
        ref={sheetRef}
        onKeyDown={onKeyDown}
      >
        <header className="mp1-sheet-head">
          <h2 id={titleId}>卖家名片</h2>
          <span className="mp1-sheet-sub">{displayName}</span>
          <button
            type="button"
            className="mp1-sheet-x"
            data-testid="seller-profile-close"
            aria-label="关闭"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="mp1-sheet-body" data-testid="seller-profile-body">
          {state.status === 'loading' ? (
            <div className="mp1-profile-state" data-testid="seller-profile-loading" role="status">
              正在读取卖家名片…
            </div>
          ) : null}
          {state.status === 'error' ? (
            <div className="mp1-profile-state mp1-profile-error" data-testid="seller-profile-error" role="alert">
              <p>卖家名片读取失败：{state.message}</p>
              <button
                type="button"
                className="mp1-btn-secondary"
                data-testid="seller-profile-retry"
                onClick={() => setReloadKey((value) => value + 1)}
              >
                重试
              </button>
            </div>
          ) : null}
          {profile ? (
            <>
              <div className="mp1-profile-hero">
                <span className="mp1-profile-avatar" aria-hidden="true">{displayName.slice(0, 1)}</span>
                <div className="mp1-profile-hero-main">
                  <h3 className="mp1-profile-name" data-testid="seller-profile-name">{displayName}</h3>
                  <p className="mp1-profile-trust" data-testid="seller-profile-trust">
                    {sellerTrustText(profile.stats)}
                  </p>
                  {joinedText ? (
                    <p className="mp1-profile-joined" data-testid="seller-profile-joined">
                      {`加入于 ${joinedText}`}
                    </p>
                  ) : null}
                </div>
                {profileOnlineUid ? (
                  <div className="mp1-profile-online" data-testid="seller-profile-online">
                    <OnlineStatusBadge
                      uid={profileOnlineUid}
                      initialStatus={lastOnlineStatus}
                      testId="seller-profile-online-status"
                    />
                  </div>
                ) : null}
              </div>
              <div className="mp1-profile-stats" data-testid="seller-profile-stats">
                <span className="mp1-profile-stat" data-testid="seller-profile-completed">
                  {`成交 ${profile.stats.completedCount} 笔`}
                </span>
                <span className="mp1-profile-stat" data-testid="seller-profile-rate">
                  {profile.stats.goodRate == null
                    ? '好评率 暂无评价'
                    : `好评率 ${profile.stats.goodRate}%`}
                </span>
                <span className="mp1-profile-stat" data-testid="seller-profile-active">
                  {`在售 ${profile.activeListingCount} 只`}
                </span>
                {profile.stats.freeGivenCount > 0 ? (
                  <span className="mp1-profile-stat mp1-profile-free" data-testid="seller-profile-free">
                    {`免费送出 ${profile.stats.freeGivenCount} 次`}
                  </span>
                ) : null}
              </div>
              {scheduleText ? (
                <section className="mp1-profile-status" data-testid="seller-profile-status">
                  <p className="mp1-profile-schedule" data-testid="seller-profile-schedule">
                    {`常在时段：${scheduleText}`}
                  </p>
                </section>
              ) : null}
              <section className="mp1-profile-ratings" data-testid="seller-profile-ratings">
                <h3>匿名评价</h3>
                {ratings.length === 0 ? (
                  <p className="mp1-profile-no-ratings" data-testid="seller-profile-no-ratings">暂无评价</p>
                ) : (
                  <ul className="mp1-profile-rating-list">
                    {ratings.map((rating, index) => {
                      const noteText = rating.note?.trim() ?? '';
                      const dateText = formatDay(rating.createdAt);
                      return (
                        <li
                          key={`${rating.createdAt}-${index}`}
                          className="mp1-profile-rating"
                          data-testid="seller-rating"
                        >
                          <span className={`mp1-rating-tag mp1-rating-${rating.rating}`}>
                            {ratingLabelOf(rating.rating)}
                          </span>
                          {noteText ? <span className="mp1-rating-note">{noteText}</span> : null}
                          {dateText ? <span className="mp1-rating-date">{dateText}</span> : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </>
          ) : null}
        </div>
      </section>
    </div>,
    document.body,
  );
}
