/**
 * 小阿布 QQ 群积分桥接（T-20261227-15）。
 *
 * - 用户端：生成 QQ 绑定码 / 查看绑定 / 解除绑定（复用 authenticate）。
 * - 机器人端：绑定、查余额、扣分、退分（由 eggBotBridge 复用 Bearer Token 鉴权后分发）。
 * - 流水：QQ 群扣分 / 退分合并进 GET /api/points/ledger。
 */
import { authenticate, json, sha256Hex } from './util';
import type { Env } from './util';
import { ensurePointsAccount, peekPoints } from './market/store';
import { evaluateAndGrantRewards } from './pointsRewards';

type Row = Record<string, unknown>;

export interface BotApiResult {
  status: number;
  body: Record<string, unknown>;
}

export interface BotBindingRow {
  qq_user_id: string;
  account_id: string;
  qq_group_id: string;
  bot_id: string;
  bound_at: number;
  updated_at: number;
}

export interface BotPointsEventRow {
  request_id: string;
  account_id: string;
  qq_user_id: string;
  qq_group_id: string;
  command: string;
  detail: string;
  amount: number;
  status: 'charged' | 'refunded';
  refunded_at: number | null;
  refund_reason: string | null;
  created_at: number;
}

export interface BotLedgerEntry {
  id: string;
  delta: number;
  kind: 'bot';
  refId: string;
  createdAt: number;
  label: string;
}

export const BIND_CODE_TTL_MS = 10 * 60 * 1000;
const BIND_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const BIND_CODE_LENGTH = 6;

/** 6 位大写字母数字绑定码（去掉 0/O/1/I 易混字符）。 */
export function generateBindCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(BIND_CODE_LENGTH));
  return [...bytes]
    .map((byte) => BIND_CODE_ALPHABET[byte % BIND_CODE_ALPHABET.length])
    .join('');
}

export function normalizeBindCode(input: string): string {
  return input.replace(/[-\s]/g, '').toUpperCase();
}

function requiredString(value: unknown, maxLength = 64): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > maxLength) return null;
  return text;
}

function optionalString(value: unknown, maxLength = 64): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

async function availableBalance(db: D1Database, accountId: string): Promise<number> {
  const row = await db
    .prepare('SELECT available FROM points_accounts WHERE account_id = ?')
    .bind(accountId)
    .first<{ available: number }>();
  return row?.available ?? 0;
}

export async function createBindCode(
  db: D1Database,
  accountId: string,
  now = Date.now(),
): Promise<{ code: string; expiresAt: number }> {
  const code = generateBindCode();
  const codeHash = await sha256Hex(code);
  const expiresAt = now + BIND_CODE_TTL_MS;
  await db
    .prepare('INSERT INTO qq_bot_bind_codes (code_hash, account_id, expires_at) VALUES (?, ?, ?)')
    .bind(codeHash, accountId, expiresAt)
    .run();
  return { code, expiresAt };
}

export async function readBinding(
  db: D1Database,
  accountId: string,
): Promise<{ qqUserId: string; boundAt: number } | null> {
  const row = await db
    .prepare(
      `SELECT qq_user_id AS qqUserId, bound_at AS boundAt
         FROM qq_bot_user_bindings
        WHERE account_id = ?
        ORDER BY updated_at DESC
        LIMIT 1`,
    )
    .bind(accountId)
    .first<{ qqUserId: string; boundAt: number }>();
  return row ?? null;
}

export async function unbindAccount(db: D1Database, accountId: string): Promise<void> {
  await db.prepare('DELETE FROM qq_bot_user_bindings WHERE account_id = ?').bind(accountId).run();
}

export async function bindQqAccount(
  db: D1Database,
  input: Row,
  now = Date.now(),
): Promise<BotApiResult> {
  const qqUserId = requiredString(input.qqUserId);
  if (!qqUserId) return { status: 400, body: { ok: false, code: 'invalid_input', error: '参数无效' } };
  const rawCode = typeof input.code === 'string' ? input.code : '';
  const code = normalizeBindCode(rawCode);
  const codeHash = await sha256Hex(code);
  const qqGroupId = optionalString(input.qqGroupId);
  const botId = optionalString(input.botId);

  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO qq_bot_user_bindings
           (qq_user_id, account_id, qq_group_id, bot_id, bound_at, updated_at)
         SELECT ?, c.account_id, ?, ?, ?, ?
           FROM qq_bot_bind_codes c
          WHERE c.code_hash = ? AND c.consumed_at IS NULL AND c.expires_at > ?
         ON CONFLICT(qq_user_id) DO UPDATE SET
           account_id = excluded.account_id,
           qq_group_id = excluded.qq_group_id,
           bot_id = excluded.bot_id,
           bound_at = CASE WHEN qq_bot_user_bindings.account_id = excluded.account_id
                           THEN qq_bot_user_bindings.bound_at ELSE excluded.bound_at END,
           updated_at = excluded.updated_at`,
      )
      .bind(qqUserId, qqGroupId, botId, now, now, codeHash, now),
    db
      .prepare(
        `DELETE FROM qq_bot_user_bindings
          WHERE account_id = (SELECT account_id FROM qq_bot_bind_codes WHERE code_hash = ?)
            AND qq_user_id <> ?
            AND EXISTS (
              SELECT 1 FROM qq_bot_bind_codes c
               WHERE c.code_hash = ? AND c.consumed_at IS NULL AND c.expires_at > ?
            )`,
      )
      .bind(codeHash, qqUserId, codeHash, now),
    db
      .prepare(
        `UPDATE qq_bot_bind_codes
            SET consumed_at = ?
          WHERE code_hash = ? AND consumed_at IS NULL AND expires_at > ?`,
      )
      .bind(now, codeHash, now),
  ]);
  if (!results[2]?.meta.changes) {
    return { status: 200, body: { ok: false, code: 'invalid_code', error: '绑定码无效或已过期' } };
  }
  const binding = await db
    .prepare('SELECT account_id AS accountId FROM qq_bot_user_bindings WHERE qq_user_id = ?')
    .bind(qqUserId)
    .first<{ accountId: string }>();
  if (!binding) {
    return { status: 200, body: { ok: false, code: 'invalid_code', error: '绑定码无效或已过期' } };
  }
  try {
    await evaluateAndGrantRewards(db, binding.accountId, now);
  } catch (error) {
    console.error('bot points bind rewards:', error);
  }
  const points = await ensurePointsAccount(db, binding.accountId, now);
  return { status: 200, body: { ok: true, balance: points.available } };
}

async function findBindingByQq(db: D1Database, qqUserId: string): Promise<BotBindingRow | null> {
  const row = await db
    .prepare('SELECT * FROM qq_bot_user_bindings WHERE qq_user_id = ?')
    .bind(qqUserId)
    .first<BotBindingRow>();
  return row ?? null;
}

export async function readQqBalance(
  db: D1Database,
  input: Row,
): Promise<BotApiResult> {
  const qqUserId = requiredString(input.qqUserId);
  if (!qqUserId) return { status: 400, body: { ok: false, code: 'invalid_input', error: '参数无效' } };
  const binding = await findBindingByQq(db, qqUserId);
  if (!binding) return { status: 200, body: { ok: true, bound: false, balance: 0 } };
  const points = await peekPoints(db, binding.account_id);
  return { status: 200, body: { ok: true, bound: true, balance: points.available } };
}

async function findEvent(db: D1Database, requestId: string): Promise<BotPointsEventRow | null> {
  const row = await db
    .prepare('SELECT * FROM qq_bot_points_events WHERE request_id = ?')
    .bind(requestId)
    .first<BotPointsEventRow>();
  return row ?? null;
}

export async function chargeQqPoints(
  db: D1Database,
  input: Row,
  now = Date.now(),
): Promise<BotApiResult> {
  const requestId = requiredString(input.requestId, 128);
  const qqUserId = requiredString(input.qqUserId);
  const amount = input.amount;
  const command = requiredString(input.command, 64);
  if (
    !requestId ||
    !qqUserId ||
    !command ||
    typeof amount !== 'number' ||
    !Number.isInteger(amount) ||
    amount < 1 ||
    amount > 500
  ) {
    return { status: 400, body: { ok: false, code: 'invalid_input', error: '参数无效' } };
  }

  const existing = await findEvent(db, requestId);
  if (existing) {
    const balance = await availableBalance(db, existing.account_id);
    return {
      status: 200,
      body: {
        ok: true,
        charged: existing.amount,
        balance,
        ledgerId: existing.request_id,
        idempotent: true,
      },
    };
  }

  const binding = await findBindingByQq(db, qqUserId);
  if (!binding) {
    return { status: 200, body: { ok: false, code: 'unbound', error: '尚未绑定小布助手账号' } };
  }

  const deducted = await db
    .prepare(
      'UPDATE points_accounts SET available = available - ?, updated_at = ? WHERE account_id = ? AND available >= ?',
    )
    .bind(amount, now, binding.account_id, amount)
    .run();
  if (!deducted.meta.changes) {
    const balance = await availableBalance(db, binding.account_id);
    return {
      status: 200,
      body: {
        ok: false,
        code: 'insufficient_points',
        balance,
        required: amount,
        error: '积分不足',
      },
    };
  }

  const detail = typeof input.detail === 'string' ? input.detail.slice(0, 200) : '';
  const inserted = await db
    .prepare(
      `INSERT OR IGNORE INTO qq_bot_points_events
         (request_id, account_id, qq_user_id, qq_group_id, command, detail, amount, status, refunded_at, refund_reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'charged', NULL, NULL, ?)`,
    )
    .bind(
      requestId,
      binding.account_id,
      qqUserId,
      optionalString(input.qqGroupId),
      command,
      detail,
      amount,
      now,
    )
    .run();
  if (!inserted.meta.changes) {
    // 并发同一 requestId：本次扣款作废，返回先到者结果。
    await db
      .prepare('UPDATE points_accounts SET available = available + ?, updated_at = ? WHERE account_id = ?')
      .bind(amount, now, binding.account_id)
      .run();
    const winner = await findEvent(db, requestId);
    const balance = await availableBalance(db, winner?.account_id ?? binding.account_id);
    if (winner) {
      return {
        status: 200,
        body: {
          ok: true,
          charged: winner.amount,
          balance,
          ledgerId: winner.request_id,
          idempotent: true,
        },
      };
    }
  }

  const balance = await availableBalance(db, binding.account_id);
  return {
    status: 200,
    body: { ok: true, charged: amount, balance, ledgerId: requestId },
  };
}

export async function refundQqPoints(
  db: D1Database,
  input: Row,
  now = Date.now(),
): Promise<BotApiResult> {
  const requestId = requiredString(input.requestId, 128);
  if (!requestId) return { status: 400, body: { ok: false, code: 'invalid_input', error: '参数无效' } };
  const event = await findEvent(db, requestId);
  if (!event) {
    return { status: 200, body: { ok: false, code: 'not_found', error: '未找到对应扣分记录' } };
  }
  if (event.status === 'refunded') {
    const balance = await availableBalance(db, event.account_id);
    return {
      status: 200,
      body: { ok: true, refunded: event.amount, balance, idempotent: true },
    };
  }

  const reason = typeof input.reason === 'string' && input.reason.trim()
    ? input.reason.trim().slice(0, 200)
    : null;
  const updated = await db
    .prepare(
      `UPDATE qq_bot_points_events
          SET status = 'refunded', refunded_at = ?, refund_reason = ?
        WHERE request_id = ? AND status = 'charged'`,
    )
    .bind(now, reason, requestId)
    .run();
  if (!updated.meta.changes) {
    const current = await findEvent(db, requestId);
    if (current?.status === 'refunded') {
      const balance = await availableBalance(db, current.account_id);
      return {
        status: 200,
        body: { ok: true, refunded: current.amount, balance, idempotent: true },
      };
    }
  }

  await db
    .prepare('UPDATE points_accounts SET available = available + ?, updated_at = ? WHERE account_id = ?')
    .bind(event.amount, now, event.account_id)
    .run();
  const balance = await availableBalance(db, event.account_id);
  return { status: 200, body: { ok: true, refunded: event.amount, balance } };
}

export async function handleBotPointsUser(
  request: Request,
  env: Env,
  origin: string | null,
  now = Date.now(),
): Promise<Response> {
  const accountId = await authenticate(request, env);
  if (!accountId) {
    return json({ ok: false, code: 'UNAUTHENTICATED', error: '未登录' }, 401, origin);
  }
  const method = request.method.toUpperCase();
  const rest = new URL(request.url).pathname.split('/').filter(Boolean).slice(2);

  if (rest.length === 1 && rest[0] === 'bind-code' && method === 'POST') {
    const { code, expiresAt } = await createBindCode(env.DB, accountId, now);
    const response = json({ ok: true, code, expiresAt }, 200, origin);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }
  if (rest.length === 1 && rest[0] === 'binding' && method === 'GET') {
    const binding = await readBinding(env.DB, accountId);
    const response = json(
      binding
        ? { ok: true, bound: true, qqUserId: binding.qqUserId, boundAt: binding.boundAt }
        : { ok: true, bound: false },
      200,
      origin,
    );
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }
  if (rest.length === 1 && rest[0] === 'binding' && method === 'DELETE') {
    await unbindAccount(env.DB, accountId);
    return json({ ok: true }, 200, origin);
  }
  return json({ ok: false, error: '没有这个接口' }, 404, origin);
}

export function handleEggBotPointsAction(
  action: string,
  input: Row,
  env: Env,
  now = Date.now(),
): Promise<BotApiResult> {
  if (action === 'bind') return bindQqAccount(env.DB, input, now);
  if (action === 'balance') return readQqBalance(env.DB, input);
  if (action === 'charge') return chargeQqPoints(env.DB, input, now);
  if (action === 'refund') return refundQqPoints(env.DB, input, now);
  return Promise.resolve({ status: 404, body: { ok: false, error: '没有这个接口' } });
}

export async function readBotPointsLedgerEntries(
  db: D1Database,
  accountId: string,
  limit = 100,
): Promise<BotLedgerEntry[]> {
  const { results } = await db
    .prepare(
      `SELECT request_id, account_id, command, amount, status, refunded_at, created_at
         FROM qq_bot_points_events
        WHERE account_id = ?
        ORDER BY created_at DESC
        LIMIT ?`,
    )
    .bind(accountId, Math.max(1, Math.min(500, Math.trunc(limit))))
    .all<{
      request_id: string;
      account_id: string;
      command: string;
      amount: number;
      status: 'charged' | 'refunded';
      refunded_at: number | null;
      created_at: number;
    }>();
  const entries: BotLedgerEntry[] = [];
  for (const row of results) {
    entries.push({
      id: `bot:${row.request_id}:charge`,
      delta: -row.amount,
      kind: 'bot',
      refId: row.request_id,
      createdAt: row.created_at,
      label: `小阿布 · ${row.command}`,
    });
    if (row.status === 'refunded') {
      entries.push({
        id: `bot:${row.request_id}:refund`,
        delta: row.amount,
        kind: 'bot',
        refId: row.request_id,
        createdAt: row.refunded_at ?? row.created_at,
        label: `小阿布 · ${row.command} 退回`,
      });
    }
  }
  return entries;
}

/** 把 QQ 群扣分 / 退分合并进集市积分流水；新表尚未创建时静默回退。 */
export async function mergeBotPointsLedger<T extends { id: string; createdAt: number }>(
  db: D1Database,
  accountId: string,
  entries: T[],
  limit = 100,
): Promise<Array<T | BotLedgerEntry>> {
  let botEntries: BotLedgerEntry[];
  try {
    botEntries = await readBotPointsLedgerEntries(db, accountId, limit);
  } catch {
    return entries;
  }
  return [...entries, ...botEntries]
    .sort((a, b) => b.createdAt - a.createdAt || String(b.id).localeCompare(String(a.id)))
    .slice(0, Math.max(1, Math.min(200, Math.trunc(limit))));
}
