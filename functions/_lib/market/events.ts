/**
 * 集市事件 → 小阿布队列（2026-12-08）。
 *
 * 复用 `egg_patrol_notifications` 的 claim / lease / ack 通道（见 `eggBotBridge.ts`），
 * 只是把 `payload.kind` 扩展成 `market.*` 事件。事件 id 稳定，机器人按 eventId 去重。
 * 2026-12-23 新增：`market.dispute.opened` / `market.dispute.resolved`（@双方）、
 * `market.order.note`（卖家快捷备注，@买家；按备注 id 去重，不冒充实时 IM）。
 *
 * 集市是全局的，而队列行必须挂在一个已绑定机器人的小组上，所以投递组按这个顺序选：
 * 1) 买卖双方共同在、且机器人已启用的组（一条消息能同时 @ 到双方）；
 * 2) 收件人所在、且机器人已启用的组（按入组时间最早）。
 * 找不到绑定组就不产事件，订单动作照常成功。
 */
import catalog from '../../../src/data/catalog.gen.json';

export type MarketEventKind =
  | 'market.order.created'
  | 'market.ship.remind'
  | 'market.confirm.remind'
  | 'market.confirm.overdue'
  | 'market.ship.timeout'
  | 'market.dispute.opened'
  | 'market.dispute.resolved'
  | 'market.order.note';

export interface MarketEventOrder {
  id: string;
  buyerAccountId: string;
  sellerAccountId: string;
  price: number;
  createdAt: number;
  eggSnapshot: unknown;
}

export interface MarketEventPayload {
  eventId: string;
  kind: MarketEventKind;
  orderId: string;
  eggName: string;
  price: number;
  /** 目标 QQ 对应的游戏 uid 列表（BOT 按它 @ 人）。 */
  uids: string[];
  sellerUid?: string;
  buyerUid?: string;
  sellerAccountId: string;
  buyerAccountId: string;
  attempt?: number;
  autoConfirmAt?: number;
  refundAmount?: number;
  resolution?: 'refund' | 'release';
  message?: string;
  createdAt: number;
}

export interface EnqueueMarketEventInput {
  order: MarketEventOrder;
  kind: MarketEventKind;
  /** 这条消息主要 @ 谁：created / remind / timeout = 卖家，overdue = 买家。 */
  targetAccountId: string;
  /** 另一个参与人；给「双方共同群」优先用。 */
  otherAccountId?: string;
  attempt?: number;
  autoConfirmAt?: number;
  refundAmount?: number;
  message: string;
  /** 一条订单多条事件时（如卖家多次备注）的稳定区分键；不传就走 attempt。 */
  eventKey?: string;
  resolution?: 'refund' | 'release';
  now: number;
}

interface BindingRow {
  group_id: string;
  binding_version: string;
}

interface SnapshotShape {
  eggGameId?: unknown;
  gameAccountKey?: unknown;
}

const snapshotOf = (value: unknown): SnapshotShape => {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as SnapshotShape;
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' ? (value as SnapshotShape) : {};
};

export function marketEggName(eggSnapshot: unknown): string {
  const gameId = snapshotOf(eggSnapshot).eggGameId;
  if (typeof gameId !== 'number') return '精灵蛋';
  return catalog.species.find((entry) => entry.gameId === gameId)?.name ?? '精灵蛋';
}

const uidFromKey = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const match = /^uid:(\d{5,24})$/.exec(value);
  return match?.[1];
};

async function uidOf(db: D1Database, accountId: string, eggSnapshot?: unknown): Promise<string | undefined> {
  const fromEgg = uidFromKey(snapshotOf(eggSnapshot).gameAccountKey);
  if (fromEgg) return fromEgg;
  const row = await db
    .prepare(
      `SELECT game_account_key FROM mother_group_accounts
        WHERE member_account_id = ? AND game_account_key LIKE 'uid:%'
        ORDER BY group_id LIMIT 1`,
    )
    .bind(accountId)
    .first<{ game_account_key: string }>();
  return uidFromKey(row?.game_account_key);
}

async function pickBinding(
  db: D1Database,
  targetAccountId: string,
  otherAccountId?: string,
): Promise<BindingRow | null> {
  if (otherAccountId) {
    const shared = await db
      .prepare(
        `SELECT b.group_id, b.binding_version
           FROM egg_bot_bindings b
           JOIN mother_group_members me ON me.group_id = b.group_id AND me.account_id = ?
           JOIN mother_group_members other ON other.group_id = b.group_id AND other.account_id = ?
          WHERE b.enabled = 1
          ORDER BY b.group_id ASC
          LIMIT 1`,
      )
      .bind(targetAccountId, otherAccountId)
      .first<BindingRow>();
    if (shared) return shared;
  }
  return db
    .prepare(
      `SELECT b.group_id, b.binding_version
         FROM egg_bot_bindings b
         JOIN mother_group_members me ON me.group_id = b.group_id AND me.account_id = ?
        WHERE b.enabled = 1
        ORDER BY me.joined_at ASC, b.group_id ASC
        LIMIT 1`,
    )
    .bind(targetAccountId)
    .first<BindingRow>();
}

/** 写一条事件；同一 eventId 重复调用只落一条。返回是否真的新插入。 */
export async function enqueueMarketEvent(
  db: D1Database,
  input: EnqueueMarketEventInput,
): Promise<boolean> {
  const binding = await pickBinding(db, input.targetAccountId, input.otherAccountId);
  if (!binding) return false;

  const { order } = input;
  const [sellerUid, buyerUid] = await Promise.all([
    uidOf(db, order.sellerAccountId, order.eggSnapshot),
    uidOf(db, order.buyerAccountId),
  ]);
  const eventId = eventIdOf(input.kind, order.id, input.attempt, input.eventKey);
  const uids = uidsOf(input.kind, sellerUid, buyerUid);
  const side = sideOf(input.kind);
  // 同一订单同一 kind 只留一条（提醒按 attempt 分档，所以两类 remind 不套这个守卫）。
  // 这是 eventId 主键之外的第二道保险：老数据 / 改过 id 规则时也不会重复通知。
  // 卖家备注按备注 id 一条一次，也不套「同订单一条」的守卫。
  if (
    input.kind !== 'market.ship.remind' &&
    input.kind !== 'market.confirm.remind' &&
    input.kind !== 'market.order.note'
  ) {
    const existing = await db
      .prepare('SELECT 1 AS found FROM egg_patrol_notifications WHERE trade_id = ? AND side = ? LIMIT 1')
      .bind(order.id, side)
      .first<{ found: number }>();
    if (existing) return false;
  }
  const payload: MarketEventPayload = {
    eventId,
    kind: input.kind,
    orderId: order.id,
    eggName: marketEggName(order.eggSnapshot),
    price: order.price,
    uids,
    ...(sellerUid ? { sellerUid } : {}),
    ...(buyerUid ? { buyerUid } : {}),
    sellerAccountId: order.sellerAccountId,
    buyerAccountId: order.buyerAccountId,
    ...(input.attempt == null ? {} : { attempt: input.attempt }),
    ...(input.autoConfirmAt == null ? {} : { autoConfirmAt: input.autoConfirmAt }),
    ...(input.refundAmount == null ? {} : { refundAmount: input.refundAmount }),
    ...(input.resolution == null ? {} : { resolution: input.resolution }),
    message: input.message,
    createdAt: input.now,
  };
  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO egg_patrol_notifications
         (id, group_id, binding_version, trade_id, side, uid, actor_id, payload_json, next_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      eventId,
      binding.group_id,
      binding.binding_version,
      order.id,
      side,
      uids[0] ?? '',
      input.targetAccountId,
      JSON.stringify(payload),
      input.now,
      input.now,
    )
    .run();
  return (result.meta.changes ?? 0) > 0;
}

/** 事件 id 稳定：同订单同 kind（提醒再加 attempt）永远是同一个 id。
 *  BOT 对齐（2026-12-08）：统一四段 `market:<kind>:<orderId>:<attempt>`，非提醒用 0。 */
export function eventIdOf(
  kind: MarketEventKind,
  orderId: string,
  attempt?: number,
  eventKey?: string,
): string {
  return `market:${kind.slice('market.'.length)}:${orderId}:${eventKey ?? attempt ?? 0}`;
}

/** BOT 对齐（2026-12-08）：通知行 side 用固定四值，payload 里同时带 uids。 */
export const MARKET_EVENT_SIDES: Record<MarketEventKind, string> = {
  'market.order.created': 'market-order-created',
  'market.ship.remind': 'market-ship-remind',
  'market.confirm.remind': 'market-confirm-remind',
  'market.confirm.overdue': 'market-confirm-overdue',
  'market.ship.timeout': 'market-ship-timeout',
  'market.dispute.opened': 'market-dispute-opened',
  'market.dispute.resolved': 'market-dispute-resolved',
  'market.order.note': 'market-order-note',
};

export function sideOf(kind: MarketEventKind): string {
  return MARKET_EVENT_SIDES[kind];
}

/** 目标 QQ 对应的游戏 uid 列表：created=卖家，ship.remind=卖家，confirm.remind=买家，overdue/timeout=双方。 */
export function uidsOf(
  kind: MarketEventKind,
  sellerUid: string | undefined,
  buyerUid: string | undefined,
): string[] {
  if (kind === 'market.order.created' || kind === 'market.ship.remind') {
    return sellerUid ? [sellerUid] : [];
  }
  if (kind === 'market.confirm.remind') return buyerUid ? [buyerUid] : [];
  if (kind === 'market.order.note') return buyerUid ? [buyerUid] : [];
  return [...new Set([sellerUid, buyerUid].filter((uid): uid is string => Boolean(uid)))];
}

/**
 * claim / ack 时的「事件是否仍然成立」检查（与 exchange / reminder 同一套）。
 * 订单状态变了就不再把旧提醒发给机器人。
 */
export async function marketNotificationCurrent(
  db: D1Database,
  payload: Record<string, unknown>,
): Promise<boolean> {
  if (typeof payload.orderId !== 'string') return false;
  const row = await db
    .prepare('SELECT status FROM market_orders WHERE id = ?')
    .bind(payload.orderId)
    .first<{ status: string }>();
  if (!row) return false;
  const dispute =
    payload.kind === 'market.dispute.opened' || payload.kind === 'market.dispute.resolved'
      ? await db
          .prepare('SELECT status FROM market_disputes WHERE order_id = ?')
          .bind(payload.orderId)
          .first<{ status: string }>()
      : null;
  switch (payload.kind) {
    case 'market.order.created':
      return row.status === 'settling' || row.status === 'shipped';
    case 'market.ship.remind':
      return row.status === 'settling';
    case 'market.confirm.remind':
      return row.status === 'shipped';
    case 'market.confirm.overdue':
      return row.status === 'completed';
    case 'market.ship.timeout':
      return row.status === 'cancelled';
    case 'market.dispute.opened':
      return row.status === 'shipped' && dispute?.status === 'open';
    case 'market.dispute.resolved':
      return Boolean(dispute && dispute.status !== 'open');
    case 'market.order.note':
      return row.status === 'settling' || row.status === 'shipped' || row.status === 'completed';
    default:
      return false;
  }
}
