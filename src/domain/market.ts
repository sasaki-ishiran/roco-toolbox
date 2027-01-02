import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge.js';

/**
 * 集市·积分账本与订单（2026-12-05，一期：全服市场、上架定价/改价/下架、购买/撤单）。
 *
 * 纯函数、无副作用：所有状态迁移都在这里判定，UI 与服务端只负责存取。
 * 口径来源 `docs/方案/积分制买蛋与集市-2026-12-05.md`：
 * - 积分按**账号**记；余额 = 账本求和（`hold` 为负、`release` 为正），冻结 = 未结订单的 hold 之和；
 * - 已有人下单的挂单**不能改价、不能下架**（用户 2026-12-05 口径）；
 * - 买家在卖家交付前可撤单，冻结分全额退回。
 */

export type PointsReason =
  | 'init'
  | 'hold'
  | 'release'
  | 'sell'
  | 'buy'
  | 'refund'
  /** 每日签到（+50/日，2026-12-06 口径） */
  | 'sign-in'
  /** 群内小阿布功能扣费（-2/次，2026-12-06 口径） */
  | 'bot-fee'
  /** 过渡礼包 / 新手里程碑 / 轻量周期任务奖励（2026-12-28） */
  | 'reward'
  /** 付费查游戏在线状态（-5/次，2027-01-01） */
  | 'online-status';

export interface PointsEntry {
  id: string;
  accountId: string;
  /** 正负皆可；hold 为负、release/refund/sell 为正。 */
  delta: number;
  reason: PointsReason;
  orderId?: string;
  /** 服务端给的现成流水文案（小阿布扣分 / 退分）。 */
  label?: string;
  at: number;
}

export type ListingStatus = 'active' | 'sold' | 'unlisted';

export interface MarketListing {
  id: string;
  eggId: string;
  sellerAccountId: string;
  price: number;
  status: ListingStatus;
  createdAt: number;
  updatedAt: number;
}

export type OrderStatus = 'placed' | 'delivered' | 'done' | 'cancelled';

export interface MarketOrder {
  id: string;
  listingId: string;
  eggId: string;
  sellerAccountId: string;
  buyerAccountId: string;
  price: number;
  status: OrderStatus;
  createdAt: number;
  deliveredAt?: number;
  confirmedAt?: number;
  cancelledAt?: number;
  /** 2026-12-23 升级：服务端订单投影带下来的新字段（旧数据/本地演示可缺省）。 */
  kind?: 'points' | 'free';
  listingNote?: string;
  buyerRole?: string;
  buyerContact?: string;
  buyerNote?: string;
  dispute?: {
    reason: 'not_received' | 'wrong_egg' | 'other';
    statement: string;
    status: 'open' | 'resolved_refund' | 'resolved_release';
    createdAt: number;
    resolvedAt: number | null;
    resolver: string | null;
    resolutionNote: string | null;
    openedBy: string;
  } | null;
  notes?: { id: string; body: string; createdAt: number; authorSide: 'buy' | 'sell' }[];
  rated?: boolean;
}

export interface MarketState {
  listings: MarketListing[];
  orders: MarketOrder[];
  ledger: PointsEntry[];
}

export const PRICE_MIN = 1;
export const PRICE_MAX = 999;

/** 签到一次加多少分（每日一次）。 */
export const SIGN_IN_POINTS = 50;
/** 调用一次群内小阿布功能扣多少分。 */
export const BOT_FEATURE_COST = 2;

/**
 * 「同一天」按北京时间算（2026-12-06 口径）：签到是给国内玩家的每日福利，
 * 不能按 UTC 或设备本地时区切日——设备时区乱设会让用户一天领两次或领不到。
 */
export function shanghaiDayKey(at: number): string {
  const result = invokeOrThrow('shanghaiDayKey', [at]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('shanghaiDayKey', 'invalid-result');
}

// The UI attaches display data to state and rows. Only transport domain fields.
const ledgerInput = (state: MarketState) => state.ledger.map(
  ({ id, accountId, delta, reason, orderId, at }) => ({ id, accountId, delta, reason, orderId, at }),
);
const orderInput = (state: MarketState) => state.orders.map(
  ({ id, listingId, eggId, sellerAccountId, buyerAccountId, price, status, createdAt,
    deliveredAt, confirmedAt, cancelledAt }) =>
    ({ id, listingId, eggId, sellerAccountId, buyerAccountId, price, status, createdAt,
      deliveredAt, confirmedAt, cancelledAt }),
);

const fail = (message: string): never => {
  throw new Error(message);
};

/**
 * 本地积分账本函数（2026-12-08 起 **deprecated**）。
 *
 * 用户口径：积分只存服务端，本地旧账本作废。UI 不得再用这些函数算余额；
 * 函数保留只因领域单测仍在覆盖历史规则，后续可整体删除。
 */
export const accountBalance = (state: MarketState, accountId: string): number => {
  const result = invokeOrThrow('accountBalance', [{ ledger: ledgerInput(state) }, accountId]);
  if (typeof result === 'number') return result;
  throw new RocoBridgeError('accountBalance', 'invalid-result');
};

/** @deprecated 2026-12-08：积分只存服务端，UI 不许用本地账本算冻结额。 */
export const frozenBalance = (state: MarketState, accountId: string): number => {
  const result = invokeOrThrow('frozenBalance', [{ orders: orderInput(state) }, accountId]);
  if (typeof result === 'number') return result;
  throw new RocoBridgeError('frozenBalance', 'invalid-result');
};

/** @deprecated 2026-12-08：积分只存服务端，UI 不许用本地账本算可用余额。 */
export const availableBalance = (state: MarketState, accountId: string): number => {
  const result = invokeOrThrow('availableBalance', [{ ledger: ledgerInput(state) }, accountId]);
  if (typeof result === 'number') return result;
  throw new RocoBridgeError('availableBalance', 'invalid-result');
};

const entry = (accountId: string, delta: number, reason: PointsReason, at: number, orderId?: string): PointsEntry => ({
  id: `${reason}-${accountId}-${at}-${Math.random().toString(36).slice(2, 8)}`,
  accountId,
  delta,
  reason,
  orderId,
  at,
});

// Rust appends records and updates existing rows in place. Reuse the caller's
// untouched rows and extensions, including references which cannot cross JSON.
function marketTransition<T extends MarketState>(op: string, state: T, ...args: unknown[]): T {
  const input = {
    listings: state.listings.map(({ id, eggId, sellerAccountId, price, status, createdAt, updatedAt }) =>
      ({ id, eggId, sellerAccountId, price, status, createdAt, updatedAt })),
    orders: orderInput(state),
    ledger: ledgerInput(state),
  };
  const next = invokeOrThrow(op, [input, ...args]) as MarketState | { error: string } | null;
  if (!next || typeof next !== 'object') throw new RocoBridgeError(op, 'invalid-result');
  if ('error' in next) return fail(next.error);
  if (!Array.isArray(next.ledger) || !Array.isArray(next.orders) || !Array.isArray(next.listings)) {
    throw new RocoBridgeError(op, 'invalid-result');
  }

  const added = next.ledger.slice(state.ledger.length);
  const timed = op === 'expireUnDelivered' || op === 'autoConfirmDelivered';
  if (timed && !added.length) return state;

  const result = { ...state };
  if (added.length) {
    result.ledger = [...state.ledger, ...added.map(row =>
      entry(row.accountId, row.delta, row.reason, row.at, row.orderId))];
  }
  const changedListings = new Set<string>();
  if (op === 'changePrice' || op === 'unlist') changedListings.add(args[0] as string);
  if (next.orders.length > state.orders.length) {
    result.orders = [...state.orders, ...next.orders.slice(state.orders.length)];
  } else if (timed || op === 'confirmOrder' || op === 'cancelByBuyer' || op === 'markDelivered') {
    result.orders = next.orders.map((row, index) => {
      const original = state.orders[index];
      if (row.status === original.status) return original;
      if (op !== 'markDelivered') changedListings.add(row.listingId);
      return { ...original, ...row };
    });
  }
  if (next.listings.length > state.listings.length) {
    result.listings = [...state.listings, ...next.listings.slice(state.listings.length)];
  } else if (changedListings.size) {
    result.listings = next.listings.map((row, index) =>
      changedListings.has(row.id) ? { ...state.listings[index], ...row } : state.listings[index]);
  }
  return result;
}

/**
 * 所有迁移都保持传入对象的具体类型（`T extends MarketState`）：UI 的展示数据
 * （蛋资料 / 上架池）挂在同一份 state 上，纯函数只改账本与单据，不能把它降级成 MarketState。
 */
/** @deprecated 2026-12-08：积分只存服务端，UI 不再补本地初始分。 */
export function initPoints<T extends MarketState>(state: T, accountId: string, at: number, amount = 100): T {
  return marketTransition('initPoints', state, accountId, at, amount);

}

/** 今天（北京时间）是否已经签到：UI 用它置灰按钮，签到本身仍由 `signIn` 兜底。 */
export function hasSignedInToday(state: MarketState, accountId: string, at: number): boolean {
  const result = invokeOrThrow('hasSignedInToday', [{ ledger: ledgerInput(state) }, accountId, at]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('hasSignedInToday', 'invalid-result');
}

/** 每日签到：+50，同一天第二次直接抛「今天已签到」（AC-10 / AC-12）。
 *  @deprecated 2026-12-08：签到只走 `POST /api/points/signin`，本地不再记「今天签过」。 */
export function signIn<T extends MarketState>(state: T, accountId: string, at: number): T {
  return marketTransition('signIn', state, accountId, at);

}

/** 群内小阿布功能扣费：-2/次；可用余额不足 2 时拒绝并提示先签到（AC-11）。 */
export function chargeBotFeature<T extends MarketState>(state: T, accountId: string, at: number): T {
  return marketTransition('chargeBotFeature', state, accountId, at);

}

export function createListing<T extends MarketState>(
  state: T,
  input: { eggId: string; sellerAccountId: string; price: number; at: number },
): T {
  return marketTransition('createListing', state, {
    eggId: input.eggId, sellerAccountId: input.sellerAccountId, price: input.price, at: input.at,
  });

}

/** 改价：无人下单才能改（用户 2026-12-05 口径：买下后就不准改了）。 */
export function changePrice<T extends MarketState>(state: T, listingId: string, price: number, at: number): T {
  return marketTransition('changePrice', state, listingId, price, at);

}

export function unlist<T extends MarketState>(state: T, listingId: string, at: number): T {
  return marketTransition('unlist', state, listingId, at);

}

/** @deprecated 2026-12-08：买卖只走 `/api/market/*`，本地不再写积分。 */
export function placeOrder<T extends MarketState>(
  state: T,
  input: { listingId: string; buyerAccountId: string; at: number },
): T {
  return marketTransition('placeOrder', state, {
    listingId: input.listingId, buyerAccountId: input.buyerAccountId, at: input.at,
  });

}

export function markDelivered<T extends MarketState>(state: T, orderId: string, at: number): T {
  return marketTransition('markDelivered', state, orderId, at);

}

/** 买家确认收到：把冻结的分正式转给卖家（hold 已在账上，这里只记一笔 sell 给卖家、一笔释放给买家）。 */
export function confirmOrder<T extends MarketState>(state: T, orderId: string, at: number): T {
  return marketTransition('confirmOrder', state, orderId, at);

}

/** 买家撤单：卖家交付前可用；交付后视为争议，走人工，不在本函数里自动处理。 */
/** @deprecated 2026-12-08：退款只走 `/api/market/orders/:id/cancel`，本地不再写积分。 */
export function cancelByBuyer<T extends MarketState>(state: T, orderId: string, at: number): T {
  return marketTransition('cancelByBuyer', state, orderId, at);

}

/** 卖家 48h 未交付：自动取消并全额退回。 */
export function expireUnDelivered<T extends MarketState>(state: T, now: number, hours = 48): T {
  return marketTransition('expireUnDelivered', state, now, hours);

}

/** 买家 72h 未确认：自动确认，分数归卖家。 */
export function autoConfirmDelivered<T extends MarketState>(state: T, now: number, hours = 72): T {
  return marketTransition('autoConfirmDelivered', state, now, hours);

}
