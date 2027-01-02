/**
 * 付费查游戏在线状态（2027-01-01）。
 *
 * 口径：
 * - 严禁定时/自动批量轮询，只由用户主动点击按钮、花自己的 5 积分查询；
 * - 10 分钟全站共享缓存（命中缓存免费、不计限流、不调上游）；
 * - 上游失败 / 超时 / 返回无效数据时 0 扣分；
 * - 仅当上游成功返回有效在线状态后才原子扣减 5 积分并写缓存；
 * - 纯增量表 `online_status_cache`、`online_status_queries`，不改 `points_ledger` 的 CHECK 约束，
 *   扣分流水通过 `mergeOnlineStatusLedger` 合并进 `GET /api/points/ledger`，缺表时优雅降级。
 */
import { peekPoints } from './market/store';
import { authenticate, type Env, json, newId, rateLimit, readJson } from './util';

export const ONLINE_STATUS_COST = 5;
export const ONLINE_STATUS_CACHE_TTL_MS = 10 * 60 * 1000;
export const OFFLINE_STATUS_CACHE_TTL_MS = 30 * 60 * 1000;
export const ONLINE_STATUS_HOURLY_LIMIT = 30;
export const ONLINE_STATUS_HOUR_MS = 60 * 60 * 1000;
export const ONLINE_STATUS_UPSTREAM_TIMEOUT_MS = 10_000;

export function cacheTtlForOnlineStatus(online: boolean): number {
  return online ? ONLINE_STATUS_CACHE_TTL_MS : OFFLINE_STATUS_CACHE_TTL_MS;
}

const UPSTREAM_SEARCH_URL = 'https://wegame.shallow.ink/api/v1/games/rocom/ingame/player/search';
const VALID_UID_RE = /^[1-9]\d{4,19}$/;
const PREFIXED_UID_RE = /^uid:([1-9]\d{4,19})$/i;
const CACHE_BATCH_LIMIT = 50;

export interface OnlineStatusDetail {
  uid: string;
  nick: string;
  battleStateName: string;
  lastLogoutTime: number | null;
}

export interface OnlineStatusView {
  uid: string;
  online: boolean;
  statusText: string;
  detail: OnlineStatusDetail;
  checkedAt: number;
  expiresAt: number;
}

export interface CachedOnlineStatusSummary {
  uid: string;
  online: boolean;
  statusText: string;
  lastLogoutTime?: number | null;
  checkedAt: number;
  expiresAt: number;
}

export interface OnlineStatusLedgerEntry {
  id: string;
  delta: number;
  kind: 'online-status';
  refId: string;
  createdAt: number;
  label: string;
}

interface CacheRow {
  game_uid: string;
  online: number;
  status_text: string;
  detail_json: string;
  checked_at: number;
}

interface QueryRow {
  request_id: string;
  account_id: string;
  game_uid: string;
  cost: number;
  created_at: number;
}

export interface OnlineStatusOptions {
  now?: number;
  fetcher?: typeof fetch;
}

function isMissingTableError(error: unknown): boolean {
  return /no such table/i.test(String(error));
}

function noStoreJson(data: unknown, status: number, origin: string | null): Response {
  const response = json(data, status, origin);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export function normalizeGameUid(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim();
  return VALID_UID_RE.test(text) ? text : null;
}

/** 兼容纯数字 UID 与 `uid:<digits>` 格式。 */
export function extractGameUid(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim();
  if (VALID_UID_RE.test(text)) return text;
  const prefixed = PREFIXED_UID_RE.exec(text);
  return prefixed ? prefixed[1] : null;
}

function coerceBool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && (value === 0 || value === 1)) return value === 1;
  if (typeof value === 'string') {
    const lowered = value.trim().toLowerCase();
    if (lowered === 'true' || lowered === '1' || lowered === 'yes' || lowered === 'online') return true;
    if (lowered === 'false' || lowered === '0' || lowered === 'no' || lowered === 'offline') return false;
  }
  return null;
}

function coerceTimestampSeconds(value: unknown): number | null {
  if (value == null || typeof value === 'boolean') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  let ts = Math.trunc(num);
  if (ts >= 1e11) ts = Math.floor(ts / 1000);
  return ts > 0 ? ts : null;
}

function pickStr(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = record[key];
    if (val == null) continue;
    const text = String(val).trim();
    if (text) return text;
  }
  return '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 解析魔法书 `/api/v1/games/rocom/ingame/player/search` 返回数据。
 * 兼容直接传 `data` 或完整 `{ code: 0, data: {...} }`；无法判定 online 布尔值时返回 null（按上游失败处理，0 扣分）。
 */
export function parseUpstreamOnlineStatus(
  payload: unknown,
  fallbackUid: string,
  checkedAt: number,
): OnlineStatusView | null {
  if (!isRecord(payload)) return null;
  if ('code' in payload && payload.code !== 0) return null;

  const data = isRecord(payload.data) ? payload.data : payload;
  if (!isRecord(data)) return null;

  // 202 排队结构直接视为未拿到结果
  if (data.status === 'running' || data.status === 'queued') return null;

  const playerInfo = data.player_info;
  if (!isRecord(playerInfo)) return null;

  const online = coerceBool(playerInfo.online);
  if (online === null) return null;

  const battleInfo = isRecord(data.battle_brief_info)
    ? data.battle_brief_info
    : isRecord(playerInfo.battle_brief_info)
      ? playerInfo.battle_brief_info
      : {};

  const uid = pickStr(playerInfo, 'uid', 'player_id', 'role_id') || fallbackUid;
  const nick = pickStr(playerInfo, 'nick', 'nickname', 'name', 'player_name', 'role_name');
  const battleStateName = pickStr(battleInfo, 'battle_state_name', 'state_name');
  const lastLogoutTime = coerceTimestampSeconds(
    playerInfo.last_logout_time ?? playerInfo.last_offline_time,
  );

  const statusText = online ? (battleStateName || '在线') : '离线';
  return {
    uid,
    online,
    statusText,
    detail: {
      uid,
      nick,
      battleStateName,
      lastLogoutTime,
    },
    checkedAt,
    expiresAt: checkedAt + cacheTtlForOnlineStatus(online),
  };
}

function parseCachedDetail(
  gameUid: string,
  detailJson: string | null | undefined,
): OnlineStatusDetail {
  const fallback: OnlineStatusDetail = {
    uid: gameUid,
    nick: '',
    battleStateName: '',
    lastLogoutTime: null,
  };
  if (!detailJson) return fallback;
  try {
    const parsed = JSON.parse(detailJson) as unknown;
    if (!isRecord(parsed)) return fallback;
    return {
      uid: typeof parsed.uid === 'string' && parsed.uid ? parsed.uid : gameUid,
      nick: typeof parsed.nick === 'string' ? parsed.nick : '',
      battleStateName: typeof parsed.battleStateName === 'string' ? parsed.battleStateName : '',
      lastLogoutTime: coerceTimestampSeconds(
        parsed.lastLogoutTime ?? parsed.last_logout_time ?? parsed.last_offline_time,
      ),
    };
  } catch {
    // 坏 JSON 时使用默认 detail，不阻断缓存读取
    return fallback;
  }
}

function cacheRowToView(row: CacheRow): OnlineStatusView {
  const detail = parseCachedDetail(row.game_uid, row.detail_json);
  const online = row.online === 1;
  return {
    uid: row.game_uid,
    online,
    statusText: row.status_text || (online ? '在线' : '离线'),
    detail,
    checkedAt: row.checked_at,
    expiresAt: row.checked_at + cacheTtlForOnlineStatus(online),
  };
}

export async function readFreshOnlineStatusCache(
  db: D1Database,
  uid: string,
  now = Date.now(),
): Promise<OnlineStatusView | null> {
  try {
    const row = await db
      .prepare(
        `SELECT game_uid, online, status_text, detail_json, checked_at
           FROM online_status_cache
          WHERE game_uid = ?`,
      )
      .bind(uid)
      .first<CacheRow>();
    if (!row) return null;
    const ttl = cacheTtlForOnlineStatus(row.online === 1);
    if (now - row.checked_at >= ttl) return null;
    return cacheRowToView(row);
  } catch (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
}

/**
 * 批量读取全站在线状态有效缓存（在线 10 分钟、离线 30 分钟；过期直接丢弃，不展示过时提示）。
 *
 * - 主键 IN (...) 分批查询（每批上限 50 个），极低 D1 行读；
 * - 绝不调用任何外部上游接口、绝不扣分；
 * - `online_status_cache` 缺表时优雅降级返回空 Map。
 */
export async function loadCachedOnlineStatuses(
  db: D1Database,
  rawUids: Iterable<unknown>,
  now = Date.now(),
): Promise<Map<string, CachedOnlineStatusSummary>> {
  const uniqueUids: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawUids) {
    const uid = extractGameUid(raw);
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    uniqueUids.push(uid);
  }
  const result = new Map<string, CachedOnlineStatusSummary>();
  if (uniqueUids.length === 0) return result;

  try {
    for (let i = 0; i < uniqueUids.length; i += CACHE_BATCH_LIMIT) {
      const chunk = uniqueUids.slice(i, i + CACHE_BATCH_LIMIT);
      const placeholders = chunk.map(() => '?').join(', ');
      const res = await db
        .prepare(
          `SELECT game_uid, online, status_text, detail_json, checked_at
             FROM online_status_cache
            WHERE game_uid IN (${placeholders})`,
        )
        .bind(...chunk)
        .all<CacheRow>();
      for (const row of res.results ?? []) {
        const online = row.online === 1;
        const ttl = cacheTtlForOnlineStatus(online);
        const expiresAt = row.checked_at + ttl;
        if (now >= expiresAt) continue;
        const detail = parseCachedDetail(row.game_uid, row.detail_json);
        result.set(row.game_uid, {
          uid: row.game_uid,
          online,
          statusText: row.status_text || (online ? '在线' : '离线'),
          lastLogoutTime: detail.lastLogoutTime,
          checkedAt: row.checked_at,
          expiresAt,
        });
      }
    }
  } catch (error) {
    if (isMissingTableError(error)) return new Map();
    throw error;
  }
  return result;
}

async function writeOnlineStatusCache(db: D1Database, view: OnlineStatusView): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO online_status_cache (game_uid, online, status_text, detail_json, checked_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(game_uid) DO UPDATE SET
           online = excluded.online,
           status_text = excluded.status_text,
           detail_json = excluded.detail_json,
           checked_at = excluded.checked_at`,
      )
      .bind(
        view.uid,
        view.online ? 1 : 0,
        view.statusText,
        JSON.stringify(view.detail),
        view.checkedAt,
      )
      .run();
  } catch (error) {
    if (isMissingTableError(error)) return;
    throw error;
  }
}

async function fetchUpstreamOnlineStatus(
  uid: string,
  apiKey: string,
  now: number,
  fetcher: typeof fetch,
): Promise<OnlineStatusView | null> {
  try {
    const response = await fetcher(UPSTREAM_SEARCH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
      },
      body: JSON.stringify({ uid, wait_ms: 5000 }),
      signal: AbortSignal.timeout(ONLINE_STATUS_UPSTREAM_TIMEOUT_MS),
      redirect: 'manual',
    });
    if (response.status !== 200) return null;
    const raw: unknown = await response.json().catch(() => null);
    return parseUpstreamOnlineStatus(raw, uid, now);
  } catch {
    return null;
  }
}

async function checkHourlyLimit(env: Env, accountId: string, now: number): Promise<boolean> {
  const since = now - ONLINE_STATUS_HOUR_MS;
  try {
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS n
         FROM online_status_queries
        WHERE account_id = ? AND created_at > ?`,
    )
      .bind(accountId, since)
      .first<{ n: number }>();
    return (row?.n ?? 0) < ONLINE_STATUS_HOURLY_LIMIT;
  } catch (error) {
    if (isMissingTableError(error)) {
      return rateLimit(env, `online-status:${accountId}`, ONLINE_STATUS_HOURLY_LIMIT, ONLINE_STATUS_HOUR_MS);
    }
    throw error;
  }
}

async function findExistingQuery(
  db: D1Database,
  requestId: string,
  accountId: string,
): Promise<QueryRow | null> {
  try {
    const row = await db
      .prepare(
        `SELECT request_id, account_id, game_uid, cost, created_at
           FROM online_status_queries
          WHERE request_id = ? AND account_id = ?`,
      )
      .bind(requestId, accountId)
      .first<QueryRow>();
    return row ?? null;
  } catch (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
}

async function readQueryLedgerEntries(
  db: D1Database,
  accountId: string,
  limit = 100,
): Promise<OnlineStatusLedgerEntry[]> {
  const capped = Math.max(1, Math.min(200, Math.trunc(limit)));
  try {
    const res = await db
      .prepare(
        `SELECT request_id, game_uid, cost, created_at
           FROM online_status_queries
          WHERE account_id = ?
          ORDER BY created_at DESC, request_id DESC
          LIMIT ?`,
      )
      .bind(accountId, capped)
      .all<{ request_id: string; game_uid: string; cost: number; created_at: number }>();
    return (res.results ?? []).map((row) => ({
      id: `online:${row.request_id}`,
      delta: -Math.abs(row.cost),
      kind: 'online-status' as const,
      refId: row.game_uid,
      createdAt: row.created_at,
      label: `查游戏在线 · UID ${row.game_uid}`,
    }));
  } catch (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }
}

/** 把查游戏在线扣分流水合并进 GET /api/points/ledger；新表未建时静默回退。 */
export async function mergeOnlineStatusLedger<T extends { id: string; createdAt: number }>(
  db: D1Database,
  accountId: string,
  entries: T[],
  limit = 100,
): Promise<Array<T | OnlineStatusLedgerEntry>> {
  let queryEntries: OnlineStatusLedgerEntry[];
  try {
    queryEntries = await readQueryLedgerEntries(db, accountId, limit);
  } catch {
    return entries;
  }
  if (queryEntries.length === 0) return entries;
  return [...entries, ...queryEntries]
    .sort((a, b) => b.createdAt - a.createdAt || String(b.id).localeCompare(String(a.id)))
    .slice(0, Math.max(1, Math.min(200, Math.trunc(limit))));
}

function normalizeRequestId(raw: unknown): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length >= 1 && trimmed.length <= 128) return trimmed;
  }
  return newId();
}

export async function handleOnlineStatus(
  request: Request,
  env: Env,
  origin: string | null,
  options: OnlineStatusOptions = {},
): Promise<Response> {
  const now = options.now ?? Date.now();
  const fetcher = options.fetcher ?? fetch;
  const accountId = await authenticate(request, env);
  if (!accountId) {
    return noStoreJson({ ok: false, code: 'UNAUTHENTICATED', error: '未登录' }, 401, origin);
  }

  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  // GET /api/online-status?uid=<gameUid>：仅查 10 分钟内有效缓存（0 积分、绝不调上游）
  if (url.pathname === '/api/online-status' && method === 'GET') {
    const uid = normalizeGameUid(url.searchParams.get('uid'));
    if (!uid) {
      return noStoreJson(
        { ok: false, code: 'INVALID_UID', error: '请输入合法的数字游戏 UID' },
        400,
        origin,
      );
    }
    const cachedStatus = await readFreshOnlineStatusCache(env.DB, uid, now);
    if (!cachedStatus) {
      return noStoreJson({ ok: true, cached: false }, 200, origin);
    }
    return noStoreJson({ ok: true, cached: true, status: cachedStatus }, 200, origin);
  }

  // POST /api/online-status/query：缓存命中免费；未命中则验限流→验余额→调上游→成功才扣 5 积分
  if (url.pathname === '/api/online-status/query' && method === 'POST') {
    const body = (await readJson<Record<string, unknown>>(request)) ?? {};
    const uid = normalizeGameUid(body.uid);
    if (!uid) {
      return noStoreJson(
        { ok: false, code: 'INVALID_UID', charged: 0, error: '请输入合法的数字游戏 UID' },
        400,
        origin,
      );
    }

    const explicitRequestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
    const requestId = normalizeRequestId(explicitRequestId);

    // 幂等重放：同一 requestId 已扣分直接返回缓存状态与当前余额，不再扣分也不再调上游
    if (explicitRequestId) {
      const existing = await findExistingQuery(env.DB, requestId, accountId);
      if (existing) {
        const [points, cached] = await Promise.all([
          peekPoints(env.DB, accountId),
          readFreshOnlineStatusCache(env.DB, existing.game_uid, now),
        ]);
        return noStoreJson(
          {
            ok: true,
            cached: true,
            charged: 0,
            deduplicated: true,
            balance: points.available,
            ...(cached ? { status: cached } : {}),
          },
          200,
          origin,
        );
      }
    }

    const force = body.force === true;

    // 1. 优先命中共享缓存：免费、不计限流、不调上游；用户主动点「刷新 · 5 积分」传 force=true 时跳过缓存实时查
    if (!force) {
      const cachedStatus = await readFreshOnlineStatusCache(env.DB, uid, now);
      if (cachedStatus) {
        return noStoreJson(
          { ok: true, cached: true, charged: 0, status: cachedStatus },
          200,
          origin,
        );
      }
    }

    // 2. 未配置上游密钥时返回 503 且 0 扣分
    const apiKey = env.ROCOM_PATROL_API_KEY?.trim() ?? '';
    if (!apiKey) {
      return noStoreJson(
        { ok: false, code: 'service_unavailable', charged: 0, error: '在线查询服务暂未启用' },
        503,
        origin,
      );
    }

    // 3. 限流防刷：每小时最多 30 次实时查询
    const allowed = await checkHourlyLimit(env, accountId, now);
    if (!allowed) {
      return noStoreJson(
        {
          ok: false,
          code: 'rate_limited',
          charged: 0,
          error: '查询过于频繁，每小时最多实时查询 30 次，请稍后再试',
        },
        429,
        origin,
      );
    }

    // 4. 余额校验：不足 5 积分直接拦截，0 扣分、不调上游
    const beforePoints = await peekPoints(env.DB, accountId);
    if (beforePoints.available < ONLINE_STATUS_COST) {
      return noStoreJson(
        {
          ok: false,
          code: 'insufficient_points',
          balance: beforePoints.available,
          required: ONLINE_STATUS_COST,
          charged: 0,
          error: `积分不足，查询在线需要 ${ONLINE_STATUS_COST} 积分`,
        },
        409,
        origin,
      );
    }

    // 5. 调用魔法书上游 player/search（超时 10s）；任何失败/无效数据一律 0 扣分
    const upstreamStatus = await fetchUpstreamOnlineStatus(uid, apiKey, now, fetcher);
    if (!upstreamStatus) {
      return noStoreJson(
        {
          ok: false,
          code: 'upstream_failed',
          charged: 0,
          error: '上游查询失败，未扣除积分，请稍后再试',
        },
        502,
        origin,
      );
    }

    // 6. 上游成功：先占位记账（防并发重复扣），再原子扣减 5 积分，最后写 10 分钟共享缓存
    let queryTableAvailable = true;
    let inserted = false;
    try {
      const insertRes = await env.DB.prepare(
        `INSERT OR IGNORE INTO online_status_queries (request_id, account_id, game_uid, cost, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(requestId, accountId, uid, ONLINE_STATUS_COST, now)
        .run();
      inserted = (insertRes.meta.changes ?? 0) === 1;
    } catch (error) {
      if (isMissingTableError(error)) {
        queryTableAvailable = false;
        inserted = true;
      } else {
        throw error;
      }
    }

    if (!inserted) {
      // 同一 requestId 并发到达且已被另一个请求扣分：写缓存并幂等返回，不二次扣分
      await writeOnlineStatusCache(env.DB, upstreamStatus);
      const afterPoints = await peekPoints(env.DB, accountId);
      return noStoreJson(
        {
          ok: true,
          cached: false,
          charged: 0,
          deduplicated: true,
          balance: afterPoints.available,
          status: upstreamStatus,
        },
        200,
        origin,
      );
    }

    const deduct = await env.DB.prepare(
      `UPDATE points_accounts
          SET available = available - ?, updated_at = ?
        WHERE account_id = ? AND available >= ?`,
    )
      .bind(ONLINE_STATUS_COST, now, accountId, ONLINE_STATUS_COST)
      .run();

    if ((deduct.meta.changes ?? 0) !== 1) {
      if (queryTableAvailable) {
        await env.DB.prepare('DELETE FROM online_status_queries WHERE request_id = ?')
          .bind(requestId)
          .run()
          .catch(() => undefined);
      }
      const latestPoints = await peekPoints(env.DB, accountId);
      return noStoreJson(
        {
          ok: false,
          code: 'insufficient_points',
          balance: latestPoints.available,
          required: ONLINE_STATUS_COST,
          charged: 0,
          error: `积分不足，查询在线需要 ${ONLINE_STATUS_COST} 积分`,
        },
        409,
        origin,
      );
    }

    await writeOnlineStatusCache(env.DB, upstreamStatus);
    const afterPoints = await peekPoints(env.DB, accountId);
    return noStoreJson(
      {
        ok: true,
        cached: false,
        charged: ONLINE_STATUS_COST,
        balance: afterPoints.available,
        status: upstreamStatus,
      },
      200,
      origin,
    );
  }

  return noStoreJson({ ok: false, code: 'NOT_FOUND', error: '没有这个接口' }, 404, origin);
}
