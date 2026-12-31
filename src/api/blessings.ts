import { authFetch } from './session';
import type { BlessingItem, BlessingPublishInput } from '../domain/blessing';

/**
 * 精灵赐福 API（2026-12-28，服务端 `functions/_lib/blessings.ts`）。
 *
 * - GET 列表：登录可选；带登录令牌时每条返回 `mine`；
 * - POST 发布 / PATCH 改性格 / DELETE 下架 / POST revoke 批量撤回：必须登录（发布者只能动自己的）。
 */
export class BlessingsApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'BlessingsApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await authFetch(path, init);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/登录|401|UNAUTHENTICATED/i.test(message)) {
      throw new BlessingsApiError(401, 'UNAUTHENTICATED', message || '请先登录');
    }
    throw new BlessingsApiError(0, 'NETWORK', '网络连接失败，请重试');
  }
  const text = await response.text().catch(() => '');
  let data: Record<string, unknown> | null = null;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const code = typeof data?.code === 'string' ? data.code : `HTTP_${response.status}`;
    const message = typeof data?.error === 'string' ? data.error : `请求失败（${response.status}）`;
    throw new BlessingsApiError(response.status, code, message);
  }
  if (!data || data.ok !== true) {
    throw new BlessingsApiError(502, 'INVALID_RESPONSE', '服务返回格式不正确，请刷新重试');
  }
  return data as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** GET /api/blessings：已发布的可赐福精灵（合并公共分页与当前账号全量发布，避免超 500 条截断自己的条目）。 */
export async function fetchBlessings(): Promise<BlessingItem[]> {
  const data = await request<{ items?: BlessingItem[]; mineItems?: BlessingItem[] }>('/api/blessings');
  const pool = Array.isArray(data.items) ? data.items : [];
  const mine = Array.isArray(data.mineItems) ? data.mineItems : [];
  if (mine.length === 0) return pool;
  const byId = new Map<string, BlessingItem>();
  for (const item of pool) byId.set(item.id, item);
  for (const item of mine) byId.set(item.id, item);
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
}

/** POST /api/blessings：发布选中的可赐福精灵（重复发布同一只 = 更新原条目）。 */
export async function publishBlessings(items: BlessingPublishInput[]): Promise<BlessingItem[]> {
  const data = await request<{ items: BlessingItem[] }>('/api/blessings', json('POST', { items }));
  return Array.isArray(data.items) ? data.items : [];
}

/** PATCH /api/blessings/:id：发布者手动改性格，服务端自动标注「使用道具修改」。 */
export async function updateBlessingNature(id: string, nature: string): Promise<BlessingItem> {
  const data = await request<{ item: BlessingItem }>(
    `/api/blessings/${encodeURIComponent(id)}`,
    json('PATCH', { nature }),
  );
  return data.item;
}

/** DELETE /api/blessings/:id：下架自己发布的精灵。 */
export async function deleteBlessing(id: string): Promise<void> {
  await request<{ id: string }>(`/api/blessings/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** POST /api/blessings/revoke：批量撤回自己发布的精灵（一次最多 500 个 id），返回服务端实际删除数量。 */
export async function revokeBlessings(ids: string[]): Promise<number> {
  const data = await request<{ removed?: number }>('/api/blessings/revoke', json('POST', { ids }));
  return typeof data.removed === 'number' ? data.removed : 0;
}
