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
 * `en-CA` 输出 YYYY-MM-DD；用 formatToParts 拼，避免不同 ICU 版本的分隔符差异。
 */
const SHANGHAI_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function shanghaiDayKey(at: number): string {
  const parts = SHANGHAI_DATE.formatToParts(new Date(at));
  const pick = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

const fail = (message: string): never => {
  throw new Error(message);
};

/**
 * 本地积分账本函数（2026-12-08 起 **deprecated**）。
 *
 * 用户口径：积分只存服务端，本地旧账本作废。UI 不得再用这些函数算余额；
 * 函数保留只因领域单测仍在覆盖历史规则，后续可整体删除。
 */
export const accountBalance = (state: MarketState, accountId: string): number =>
  state.ledger.filter((e) => e.accountId === accountId).reduce((sum, e) => sum + e.delta, 0);

/** @deprecated 2026-12-08：积分只存服务端，UI 不许用本地账本算冻结额。 */
export const frozenBalance = (state: MarketState, accountId: string): number =>
  state.orders
    .filter((o) => o.buyerAccountId === accountId && (o.status === 'placed' || o.status === 'delivered'))
    .reduce((sum, o) => sum + o.price, 0);

/** @deprecated 2026-12-08：积分只存服务端，UI 不许用本地账本算可用余额。 */
export const availableBalance = (state: MarketState, accountId: string): number =>
  accountBalance(state, accountId);

const entry = (accountId: string, delta: number, reason: PointsReason, at: number, orderId?: string): PointsEntry => ({
  id: `${reason}-${accountId}-${at}-${Math.random().toString(36).slice(2, 8)}`,
  accountId,
  delta,
  reason,
  orderId,
  at,
});

/**
 * 所有迁移都保持传入对象的具体类型（`T extends MarketState`）：UI 的展示数据
 * （蛋资料 / 上架池）挂在同一份 state 上，纯函数只改账本与单据，不能把它降级成 MarketState。
 */
/** @deprecated 2026-12-08：积分只存服务端，UI 不再补本地初始分。 */
export function initPoints<T extends MarketState>(state: T, accountId: string, at: number, amount = 100): T {
  if (state.ledger.some((e) => e.accountId === accountId && e.reason === 'init')) {
    fail('该账号已经领过初始积分');
  }
  return { ...state, ledger: [...state.ledger, entry(accountId, amount, 'init', at)] };
}

/** 今天（北京时间）是否已经签到：UI 用它置灰按钮，签到本身仍由 `signIn` 兜底。 */
export function hasSignedInToday(state: MarketState, accountId: string, at: number): boolean {
  const day = shanghaiDayKey(at);
  return state.ledger.some(
    (e) => e.accountId === accountId && e.reason === 'sign-in' && shanghaiDayKey(e.at) === day,
  );
}

/** 每日签到：+50，同一天第二次直接抛「今天已签到」（AC-10 / AC-12）。
 *  @deprecated 2026-12-08：签到只走 `POST /api/points/signin`，本地不再记「今天签过」。 */
export function signIn<T extends MarketState>(state: T, accountId: string, at: number): T {
  if (hasSignedInToday(state, accountId, at)) fail('今天已签到');
  return { ...state, ledger: [...state.ledger, entry(accountId, SIGN_IN_POINTS, 'sign-in', at)] };
}

/** 群内小阿布功能扣费：-2/次；可用余额不足 2 时拒绝并提示先签到（AC-11）。 */
export function chargeBotFeature<T extends MarketState>(state: T, accountId: string, at: number): T {
  if (availableBalance(state, accountId) < BOT_FEATURE_COST) fail('积分不足，先签到');
  return { ...state, ledger: [...state.ledger, entry(accountId, -BOT_FEATURE_COST, 'bot-fee', at)] };
}

const assertPrice = (price: number) => {
  if (!Number.isInteger(price) || price < PRICE_MIN || price > PRICE_MAX) {
    fail(`价格必须是 ${PRICE_MIN}~${PRICE_MAX} 的整数`);
  }
};

const activeOrderOf = (state: MarketState, listingId: string) =>
  state.orders.find((o) => o.listingId === listingId && (o.status === 'placed' || o.status === 'delivered'));

export function createListing<T extends MarketState>(
  state: T,
  input: { eggId: string; sellerAccountId: string; price: number; at: number },
): T {
  assertPrice(input.price);
  if (state.listings.some((l) => l.eggId === input.eggId && l.status === 'active')) {
    fail('这颗蛋已经在售');
  }
  const listing: MarketListing = {
    id: `l-${input.eggId}-${input.at}`,
    eggId: input.eggId,
    sellerAccountId: input.sellerAccountId,
    price: input.price,
    status: 'active',
    createdAt: input.at,
    updatedAt: input.at,
  };
  return { ...state, listings: [...state.listings, listing] };
}

/** 改价：无人下单才能改（用户 2026-12-05 口径：买下后就不准改了）。 */
export function changePrice<T extends MarketState>(state: T, listingId: string, price: number, at: number): T {
  assertPrice(price);
  const listing = state.listings.find((l) => l.id === listingId) ?? fail('挂单不存在');
  if (listing.status !== 'active') fail('只有在售的挂单可以改价');
  if (activeOrderOf(state, listingId)) fail('已有订单，需先撤单或等单子结束');
  return {
    ...state,
    listings: state.listings.map((l) => (l.id === listingId ? { ...l, price, updatedAt: at } : l)),
  };
}

export function unlist<T extends MarketState>(state: T, listingId: string, at: number): T {
  const listing = state.listings.find((l) => l.id === listingId) ?? fail('挂单不存在');
  if (listing.status !== 'active') fail('只有在售的挂单可以下架');
  if (activeOrderOf(state, listingId)) fail('已有订单，需先撤单或等单子结束');
  return {
    ...state,
    listings: state.listings.map((l) => (l.id === listingId ? { ...l, status: 'unlisted', updatedAt: at } : l)),
  };
}

/** @deprecated 2026-12-08：买卖只走 `/api/market/*`，本地不再写积分。 */
export function placeOrder<T extends MarketState>(
  state: T,
  input: { listingId: string; buyerAccountId: string; at: number },
): T {
  const listing = state.listings.find((l) => l.id === input.listingId) ?? fail('挂单不存在');
  if (listing.status !== 'active') fail('这颗蛋已经不在售');
  if (listing.sellerAccountId === input.buyerAccountId) fail('不能买自己的挂单');
  if (activeOrderOf(state, listing.id)) fail('这颗蛋已经被下单');
  if (availableBalance(state, input.buyerAccountId) < listing.price) fail('积分不足');
  const order: MarketOrder = {
    id: `o-${listing.id}-${input.at}`,
    listingId: listing.id,
    eggId: listing.eggId,
    sellerAccountId: listing.sellerAccountId,
    buyerAccountId: input.buyerAccountId,
    price: listing.price,
    status: 'placed',
    createdAt: input.at,
  };
  return {
    ...state,
    orders: [...state.orders, order],
    ledger: [...state.ledger, entry(input.buyerAccountId, -listing.price, 'hold', input.at, order.id)],
  };
}

const moveOrder = <T extends MarketState>(state: T, orderId: string, patch: Partial<MarketOrder>): T => ({
  ...state,
  orders: state.orders.map((o) => (o.id === orderId ? { ...o, ...patch } : o)),
});

export function markDelivered<T extends MarketState>(state: T, orderId: string, at: number): T {
  const order = state.orders.find((o) => o.id === orderId) ?? fail('订单不存在');
  if (order.status !== 'placed') fail('只有待交付的订单可以标记已交付');
  return moveOrder(state, orderId, { status: 'delivered', deliveredAt: at });
}

/** 买家确认收到：把冻结的分正式转给卖家（hold 已在账上，这里只记一笔 sell 给卖家、一笔释放给买家）。 */
export function confirmOrder<T extends MarketState>(state: T, orderId: string, at: number): T {
  const order = state.orders.find((o) => o.id === orderId) ?? fail('订单不存在');
  if (order.status !== 'delivered') fail('卖家还没标记已交付');
  return {
    ...moveOrder(state, orderId, { status: 'done', confirmedAt: at }),
    listings: state.listings.map((l) => (l.id === order.listingId ? { ...l, status: 'sold', updatedAt: at } : l)),
    /* 买家的分在下单时就以 hold 扣掉了，确认时只把钱记给卖家；
       再给买家记一笔 release 会变成凭空多出。 */
    ledger: [...state.ledger, entry(order.sellerAccountId, order.price, 'sell', at, order.id)],
  };
}

const cancel = <T extends MarketState>(state: T, orderId: string, at: number): T => {
  const order = state.orders.find((o) => o.id === orderId) ?? fail('订单不存在');
  if (order.status !== 'placed' && order.status !== 'delivered') fail('只有进行中的订单可以取消');
  return {
    ...moveOrder(state, orderId, { status: 'cancelled', cancelledAt: at }),
    listings: state.listings.map((l) => (l.id === order.listingId ? { ...l, status: 'active', updatedAt: at } : l)),
    ledger: [...state.ledger, entry(order.buyerAccountId, order.price, 'refund', at, order.id)],
  };
};

/** 买家撤单：卖家交付前可用；交付后视为争议，走人工，不在本函数里自动处理。 */
/** @deprecated 2026-12-08：退款只走 `/api/market/orders/:id/cancel`，本地不再写积分。 */
export function cancelByBuyer<T extends MarketState>(state: T, orderId: string, at: number): T {
  const order = state.orders.find((o) => o.id === orderId) ?? fail('订单不存在');
  if (order.status !== 'placed') fail('卖家已交付，撤单需人工处理');
  return cancel(state, orderId, at);
}

/** 卖家 48h 未交付：自动取消并全额退回。 */
export function expireUnDelivered<T extends MarketState>(state: T, now: number, hours = 48): T {
  const deadline = now - hours * 3600_000;
  const due = state.orders.filter((o) => o.status === 'placed' && o.createdAt <= deadline);
  return due.reduce((acc, o) => cancel(acc, o.id, now), state);
}

/** 买家 72h 未确认：自动确认，分数归卖家。 */
export function autoConfirmDelivered<T extends MarketState>(state: T, now: number, hours = 72): T {
  const deadline = now - hours * 3600_000;
  const due = state.orders.filter((o) => o.status === 'delivered' && (o.deliveredAt ?? 0) <= deadline);
  return due.reduce((acc, o) => confirmOrder(acc, o.id, now), state);
}
