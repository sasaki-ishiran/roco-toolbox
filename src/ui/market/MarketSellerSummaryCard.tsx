import type { SellerStatsView } from '../../api/market';
import type { OnlineStatusPreview } from '../../api/onlineStatus';
import { OnlineStatusBadge } from '../OnlineStatusBadge';
import { sellerRateText } from './marketBuyerModel';

/**
 * 蛋详情里的「这只蛋的卖家」小卡（2027-01-01 蛋详情定稿）。
 *
 * 卖家只是当前蛋的属性：头像首字 + 卖家名 + 好评率（或新卖家）+ 在售/成交摘要，
 * 外加两个明确入口：查看卖家名片、查在线（5 积分，点后原位出结果，不跳页不打开名片）。
 * 买家端只展示公开资料与在线查询；后端旧状态字段保留，但不在买家 UI 渲染、也不要求卖家设置。
 */
export interface MarketSellerSummaryCardProps {
  sellerName: string;
  /** 当前蛋快照里的卖家游戏 UID；无有效数字 UID 时 OnlineStatusBadge 自行不渲染。 */
  sellerUid?: string | null;
  /** 可选：列表接口带回的上次在线状态缓存。 */
  lastOnlineStatus?: OnlineStatusPreview | null;
  stats?: SellerStatsView | null;
  /** 该卖家当前未被下单的挂单数（sellerActiveCount 口径）。 */
  activeListingCount: number;
  /** 常在时段（不承诺发货，原样展示）。 */
  scheduleText?: string;
  onOpenProfile: () => void;
}

export function MarketSellerSummaryCard({
  sellerName,
  sellerUid,
  lastOnlineStatus,
  stats,
  activeListingCount,
  scheduleText = '',
  onOpenProfile,
}: MarketSellerSummaryCardProps) {
  const name = sellerName.trim() || '卖家';
  const initial = name.slice(0, 1) || '卖';
  const completed = stats?.completedCount ?? 0;
  const schedule = scheduleText.trim();
  return (
    <section
      className="mp1-seller-card"
      data-testid="seller-summary-card"
      aria-label={`卖家 ${name}`}
    >
      <div className="mp1-sc-head">
        <span className="mp1-sc-avatar" aria-hidden="true">{initial}</span>
        <div className="mp1-sc-main">
          <div className="mp1-sc-name-row">
            <span className="mp1-sc-role">卖家</span>
            <b className="mp1-sc-name" data-testid="seller-summary-name">{name}</b>
            <span className="mp1-sc-stat" data-testid="seller-summary-active">
              {`在售 ${activeListingCount} 只`}
            </span>
            <span className="mp1-sc-stat" data-testid="seller-summary-completed">
              {`成交 ${completed} 笔`}
            </span>
          </div>
          <p className="mp1-sc-trust" data-testid="seller-trust">{sellerRateText(stats)}</p>
          {schedule ? (
            <p className="mp1-sc-schedule" data-testid="seller-schedule">{`常在时段：${schedule}`}</p>
          ) : null}
        </div>
      </div>
      <div className="mp1-sc-actions">
        <button
          type="button"
          className="mp1-sc-profile-btn"
          data-testid="seller-link"
          aria-label={`查看卖家 ${name} 的名片`}
          onClick={onOpenProfile}
        >
          查看卖家名片 ›
        </button>
        <OnlineStatusBadge
          uid={sellerUid}
          initialStatus={lastOnlineStatus}
          testId="seller-summary-online-status"
        />
      </div>
    </section>
  );
}
