import { authFetch, readToken } from './session';

/**
 * 付费查游戏在线状态客户端 API（2027-01-01）。
 *
 * - 绝不做任何自动/定时轮询；只由用户主动点击按钮调用 `queryOnlineStatus`；
 * - 带 10 分钟客户端内存缓存（与服务端全站 10 分钟缓存对齐），同一会话切页无需重复点击。
 */

export const ONLINE_STATUS_COST = 5;
export const ONLINE_STATUS_CACHE_TTL_MS = 10 * 60 * 1000;
export const OFFLINE_STATUS_CACHE_TTL_MS = 30 * 60 * 1000;

export function onlineStatusTtlMs(online: boolean): number {
  return online ? ONLINE_STATUS_CACHE_TTL_MS : OFFLINE_STATUS_CACHE_TTL_MS;
}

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

/** 列表接口附带的轻量在线状态缓存（兼容 OnlineStatusView）。 */
export interface OnlineStatusPreview {
  uid: string;
  online: boolean;
  statusText: string;
  lastLogoutTime?: number | null;
  checkedAt: number;
  expiresAt: number;
  detail?: OnlineStatusDetail;
}

export interface OnlineStatusQueryResult {
  cached: boolean;
  charged: number;
  deduplicated?: boolean;
  balance?: number;
  status: OnlineStatusView;
}

export class OnlineStatusApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly balance?: number,
    readonly required?: number,
  ) {
    super(message);
    this.name = 'OnlineStatusApiError';
  }
}

const VALID_UID_RE = /^[1-9]\d{4,19}$/;
const UID_PREFIX_RE = /^uid:([1-9]\d{4,19})$/i;
const EMBEDDED_UID_RE = /(?:uid[:：\s#]*|\b)([1-9]\d{5,14})\b/i;

/**
 * 从 `uid:123456789`、纯数字 UID 或包含 UID 的角色说明文本里提取合法数字游戏 UID。
 */
export function extractGameUid(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (VALID_UID_RE.test(trimmed)) return trimmed;
  const prefixed = UID_PREFIX_RE.exec(trimmed);
  if (prefixed) return prefixed[1];
  const embedded = EMBEDDED_UID_RE.exec(trimmed);
  return embedded ? embedded[1] : null;
}

const memoryCache = new Map<string, OnlineStatusView>();

export function readLocalOnlineStatus(uid: string, now = Date.now()): OnlineStatusView | null {
  const entry = memoryCache.get(uid);
  if (!entry) return null;
  if (now >= entry.expiresAt || now - entry.checkedAt >= onlineStatusTtlMs(entry.online)) {
    memoryCache.delete(uid);
    return null;
  }
  return entry;
}

export function writeLocalOnlineStatus(status: OnlineStatusView): void {
  memoryCache.set(status.uid, status);
}

export function clearLocalOnlineStatusCache(): void {
  memoryCache.clear();
}

function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `os-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 主动查询目标游戏 UID 的在线状态（默认优先命中全站共享缓存免费；传 `force: true` 时跳过缓存强制实时刷新并扣 5 积分，上游失败 0 扣分）。
 */
export async function queryOnlineStatus(
  uid: string,
  options: { force?: boolean } = {},
): Promise<OnlineStatusQueryResult> {
  const normalized = extractGameUid(uid);
  if (!normalized) {
    throw new OnlineStatusApiError(400, 'INVALID_UID', '请输入合法的数字游戏 UID');
  }
  if (!readToken()) {
    throw new OnlineStatusApiError(401, 'UNAUTHENTICATED', '请先登录后再查询在线状态');
  }

  let response: Response;
  try {
    response = await authFetch('/api/online-status/query', {
      method: 'POST',
      body: JSON.stringify({
        uid: normalized,
        requestId: newRequestId(),
        ...(options.force ? { force: true } : {}),
      }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/登录|401|UNAUTHENTICATED/i.test(message)) {
      throw new OnlineStatusApiError(401, 'UNAUTHENTICATED', '请先登录后再查询在线状态');
    }
    throw new OnlineStatusApiError(0, 'NETWORK', '查询失败，未扣积分，请检查网络后重试');
  }

  const text = await response.text().catch(() => '');
  let data: Record<string, unknown> | null = null;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    data = null;
  }

  if (!response.ok || !data || data.ok !== true || !data.status) {
    const code = typeof data?.code === 'string' ? data.code : `HTTP_${response.status}`;
    const error = typeof data?.error === 'string' && data.error
      ? data.error
      : '查询失败，未扣积分，请稍后再试';
    const balance = typeof data?.balance === 'number' ? data.balance : undefined;
    const required = typeof data?.required === 'number' ? data.required : undefined;
    throw new OnlineStatusApiError(response.status, code, error, balance, required);
  }

  const status = data.status as OnlineStatusView;
  writeLocalOnlineStatus(status);
  return {
    cached: data.cached === true,
    charged: typeof data.charged === 'number' ? data.charged : 0,
    ...(data.deduplicated === true ? { deduplicated: true } : {}),
    ...(typeof data.balance === 'number' ? { balance: data.balance } : {}),
    status,
  };
}
