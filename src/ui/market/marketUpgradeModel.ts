/**
 * 换蛋集市升级夜间批（T-20261223-01）的前端展示辅助：全部是纯函数 / 本机草稿读写。
 * 只做展示与校验提示，不在这里算积分余额（余额以服务端 points 为准）。
 */
import type {
  MarketDisputeReason,
  MarketListing,
  PriceStatsView,
  SellerStatsView,
} from '../../api/market';
import type { MarketOrder } from '../../domain/market';
import type { MarketData } from './marketModel';

export type ListingKind = 'points' | 'free';

export const EMPTY_SELLER_STATS: SellerStatsView = {
  completedCount: 0,
  ratedCount: 0,
  goodCount: 0,
  neutralCount: 0,
  badCount: 0,
  cancelledCount: 0,
  freeGivenCount: 0,
  goodRate: null,
};

export function listingKindOf(listing?: Pick<MarketListing, 'kind'> | null): ListingKind {
  return listing?.kind === 'free' ? 'free' : 'points';
}

/** 从 MarketData 快照里找某颗蛋对应的服务端挂单（买家/卖家 UI 展示 note/kind/卖家信任用）。 */
export function listingOf(data: MarketData, eggId: string): MarketListing | undefined {
  return (data.listings ?? []).find((listing) => listing.eggKey === eggId);
}

export function sellerStatsOf(listing?: MarketListing | null): SellerStatsView {
  return listing?.sellerStats ?? EMPTY_SELLER_STATS;
}

/** 卖家信任摘要；S0 无评价显示「新卖家 · 暂无评价」，不显示 0% 假数据。 */
export function sellerTrustText(stats?: SellerStatsView | null): string {
  if (!stats || stats.ratedCount === 0) return '新卖家 · 暂无评价';
  return `已成交 ${stats.completedCount} 笔 · 好评 ${stats.goodRate ?? 0}%`;
}

export function priceReferenceText(stats?: PriceStatsView | null): string | null {
  if (!stats || stats.sampleCount === 0) return null;
  if (stats.lowSample) return `近 30 天成交 ${stats.sampleCount} 笔，近期成交少，仅供参考`;
  return `近 30 天成交 ${stats.sampleCount} 笔 · 中位 ${stats.medianPrice} 分（${stats.minPrice}–${stats.maxPrice}）`;
}

export function priceReferenceShort(stats?: PriceStatsView | null): string | null {
  if (!stats || stats.sampleCount === 0) return null;
  if (stats.lowSample) return '近期成交少，仅供参考';
  return `中位 ${stats.medianPrice} 分（${stats.minPrice}–${stats.maxPrice}）`;
}

export function disputeReasonText(reason: MarketDisputeReason): string {
  if (reason === 'not_received') return '没收到';
  if (reason === 'wrong_egg') return '送错蛋';
  return '其他';
}

export function disputeStatusText(status: 'open' | 'resolved_refund' | 'resolved_release'): string {
  if (status === 'resolved_refund') return '已裁定退回';
  if (status === 'resolved_release') return '已裁定放款';
  return '争议中';
}

export function ratingLabelOf(rating: 'good' | 'neutral' | 'bad'): string {
  if (rating === 'good') return '好';
  if (rating === 'neutral') return '一般';
  return '差';
}

const HOUR = 3_600_000;

function remainingText(deadlineAt: number, now: number): string {
  const left = deadlineAt - now;
  if (left <= 0) return '即将自动处理';
  const hours = Math.floor(left / HOUR);
  if (hours >= 1) return `剩余约 ${hours} 小时`;
  const minutes = Math.max(1, Math.ceil(left / 60_000));
  return `剩余约 ${minutes} 分钟`;
}

export interface OrderProgress {
  /** 角标 / 标题：待你送出 / 等你确认 / 等买家确认 / 已完成 / 已取消 / 争议中 */
  label: string;
  /** 下一步文案（双方统一、明示时限与积分去向）。 */
  nextText: string;
  deadlineAt: number | null;
  deadlineText: string;
  disputed: boolean;
}

/** 订单时间线 / 下一步（服务端状态 + 本地时钟算剩余时间，不猜钱）。 */
export function orderProgressOf(order: MarketOrder, side: 'buy' | 'sell', now: number): OrderProgress {
  const free = order.kind === 'free' || order.price === 0;
  if (order.dispute?.status === 'open') {
    return {
      label: '争议中',
      nextText: '等待管理员处理；处理前暂停自动确认，双方不能自行确认或取消',
      deadlineAt: null,
      deadlineText: '',
      disputed: true,
    };
  }
  if (order.status === 'placed') {
    const deadlineAt = order.createdAt + 72 * HOUR;
    return {
      label: side === 'sell' ? '待你送出' : '待卖家送出',
      nextText:
        side === 'sell'
          ? '请在游戏内送出后点「我已在游戏送出」；72h 内未送出自动取消'
          : '卖家送出后请确认；72h 未送出自动取消并退回',
      deadlineAt,
      deadlineText: remainingText(deadlineAt, now),
      disputed: false,
    };
  }
  if (order.status === 'delivered') {
    const deadlineAt = (order.deliveredAt ?? order.createdAt) + 48 * HOUR;
    return {
      label: side === 'buy' ? '等你确认' : '等买家确认',
      nextText: free
        ? side === 'buy'
          ? '卖家已送出，请在游戏里收蛋后确认；48h 未确认自动确认'
          : '已送出，等买家确认；48h 未确认自动确认'
        : side === 'buy'
          ? '卖家已送出，请在游戏里收蛋后确认；确认后积分立即结算给卖家（48h 未确认自动确认）'
          : '已送出，等买家确认；确认后积分结算给你（48h 未确认自动确认）',
      deadlineAt,
      deadlineText: remainingText(deadlineAt, now),
      disputed: false,
    };
  }
  if (order.status === 'done') {
    return {
      label: '已完成',
      nextText: free ? '免费赠送已完成，不涉及积分' : '已完成 · 积分已结算给卖家',
      deadlineAt: null,
      deadlineText: '',
      disputed: false,
    };
  }
  return {
    label: '已取消',
    nextText: free ? '已取消 · 免费赠送已退回挂单' : '已取消 · 积分已退回买家',
    deadlineAt: null,
    deadlineText: '',
    disputed: false,
  };
}

/** 我的订单顶部待办计数（卖家待送出 / 双方待确认 / 争议中）。 */
export function orderTodoCounts(
  orders: readonly MarketOrder[],
  me: string,
): { toDeliver: number; toConfirm: number; disputed: number; listed: number } {
  let toDeliver = 0;
  let toConfirm = 0;
  let disputed = 0;
  for (const order of orders) {
    if (order.dispute?.status === 'open') disputed += 1;
    else if (order.sellerAccountId === me && order.status === 'placed') toDeliver += 1;
    else if (order.buyerAccountId === me && (order.status === 'placed' || order.status === 'delivered')) {
      toConfirm += 1;
    }
  }
  return { toDeliver, toConfirm, disputed, listed: toDeliver + toConfirm + disputed };
}

export interface DeliveryDraft {
  buyerRole: string;
  buyerContact: string;
  buyerNote: string;
}

const DELIVERY_DRAFT_KEY = 'roco.market.delivery.draft.v1';

/** 读本机记住的上次交付信息（仅本机、只填表单默认值；不跨账号承诺）。 */
export function readDeliveryDraft(): DeliveryDraft {
  const empty: DeliveryDraft = { buyerRole: '', buyerContact: '', buyerNote: '' };
  if (typeof localStorage === 'undefined') return empty;
  try {
    const raw = localStorage.getItem(DELIVERY_DRAFT_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<DeliveryDraft> | null;
    return {
      buyerRole: typeof parsed?.buyerRole === 'string' ? parsed.buyerRole : '',
      buyerContact: typeof parsed?.buyerContact === 'string' ? parsed.buyerContact : '',
      buyerNote: typeof parsed?.buyerNote === 'string' ? parsed.buyerNote : '',
    };
  } catch {
    return empty;
  }
}

export function saveDeliveryDraft(draft: DeliveryDraft): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(DELIVERY_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // 本机存储不可用（隐私模式）时不影响下单
  }
}

export const DELIVERY_LIMITS = {
  buyerRole: 30,
  buyerContact: 60,
  buyerNote: 100,
  listingNote: 80,
  orderNote: 80,
  ratingNote: 60,
  disputeStatement: 200,
  scheduleText: 40,
} as const;

/** 交付信息表单校验（原位报错，不发起下单）。 */
export function validateDeliveryDraft(draft: DeliveryDraft): {
  roleError: string;
  contactError: string;
  noteError: string;
  ok: boolean;
} {
  const role = draft.buyerRole.trim();
  const roleError = !role
    ? '请填写收蛋角色'
    : role.length > DELIVERY_LIMITS.buyerRole
      ? `收蛋角色最多 ${DELIVERY_LIMITS.buyerRole} 字`
      : '';
  const contactError =
    draft.buyerContact.trim().length > DELIVERY_LIMITS.buyerContact
      ? `联系说明最多 ${DELIVERY_LIMITS.buyerContact} 字`
      : '';
  const noteError =
    draft.buyerNote.trim().length > DELIVERY_LIMITS.buyerNote
      ? `给卖家留言最多 ${DELIVERY_LIMITS.buyerNote} 字`
      : '';
  return { roleError, contactError, noteError, ok: !roleError && !contactError && !noteError };
}
