import { authFetch } from './session';
import * as sessionModule from './session';
import { neutralGroupWords } from '../shared/neutralCopy';
import type { EggWorkflowState, WorkflowEgg } from '../shared/eggWorkflow';
import { isDemandBody, isDemandVoice } from '../shared/collectionGroups';
import {
  EGG_AGGREGATE_MAX_ATTEMPTS,
  EGG_PAGE_FETCH_CONCURRENCY,
  EGG_PAGE_LIMIT_DEFAULT,
  EGG_PAGE_LIMIT_MAX,
  applyEggChanges,
  eggIdentityKey,
  isEmptyEggChanges,
  type EggChanges,
  type EggPagingInfo,
} from '../shared/eggPages';

/**
 * 蛋仓/换蛋 API（T-20261222-04 二期）。
 *
 * 新客户端的正常路径：
 * - 读：`GET .../egg-matching?view=meta`（轻量 meta）+ `GET .../egg-matching/eggs`（keyset 分页蛋），
 *   在 `getEggMatching` 里聚合成既有组件使用的完整 `EggMatchingResponse`；旧默认全量 GET 不再调用。
 * - 写：`POST .../egg-matching?view=patch` 只回轻量 meta + `eggChanges` 补丁；连续版本时本地合并，
 *   版本跳跃/无基准/重试冲突后走新的分页聚合重拉完整快照，绝不用旧全量 GET。
 *
 * 保持不变：`EggMatchingResponse` 形状、`EggMatchingError` 的 status/code/currentVersion 语义、
 * `roco:egg-workflow-changed` 事件、`getEggMatching`/`mutateEggMatching` 导出名。
 */

export interface EggMatchingResponse {
  version: number;
  state: EggWorkflowState;
}

export interface EggMatchingMetaResponse {
  version: number;
  /** 可见 meta 字段；`eggs` 固定为 `[]`（蛋数据由分页接口提供）。 */
  state: EggWorkflowState;
  eggPaging: EggPagingInfo;
}

export interface EggMatchingEggPage {
  version: number;
  eggs: WorkflowEgg[];
  nextCursor: string | null;
  limit: number;
}

export interface EggMatchingPatchResponse {
  version: number;
  state: EggWorkflowState;
  eggChanges: EggChanges;
}

/**
 * 换蛋接口错误。
 *
 * `code` / `currentVersion` 来自服务端错误响应：409 会带回 `{ code, version }`，
 * 客户端据此用最新版本自动重试一次，不必再补拉一次完整状态（2026-11-26 D3 / R2+R3）。
 */
export class EggMatchingError extends Error {
  constructor(message: string, public status: number, public code?: string, public currentVersion?: number) { super(message); }
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const validLine = (value: unknown): boolean => object(value) && Number.isSafeInteger(value.eggGameId) && Number(value.eggGameId) > 0 &&
  typeof value.nature === 'string' && (isDemandBody(value.body) || value.body === 'unknown') && (isDemandVoice(value.voice) || value.voice === 'unknown') &&
  typeof value.gameAccountKey === 'string' && typeof value.motherId === 'string' && typeof value.fatherId === 'string' && value.motherId !== value.fatherId &&
  (value.greenParentId === undefined || typeof value.greenParentId === 'string' && [value.motherId, value.fatherId].includes(value.greenParentId)) &&
  (value.parents === undefined || Array.isArray(value.parents) && value.parents.length === 2 && value.parents.every(p => object(p) &&
    [value.motherId, value.fatherId].includes(p.id) && Number.isSafeInteger(p.gameId) && typeof p.name === 'string' && typeof p.nature === 'string' && typeof p.body === 'string' && typeof p.voice === 'string'));
const validEgg = (value: unknown): boolean => object(value) && typeof value.id === 'string' && typeof value.accountId === 'string' && Number.isSafeInteger(value.eggGameId) &&
  typeof value.nature === 'string' && typeof value.listed === 'boolean' && typeof value.gameAccountKey === 'string' &&
  (isDemandBody(value.body) || value.body === 'unknown') && (isDemandVoice(value.voice) || value.voice === 'unknown') &&
  ['available', 'reserved', 'transferred'].includes(String(value.status)) && ['ordinary', 'shiny', 'special'].includes(String(value.kind ?? 'ordinary'));
function validState(value: unknown): value is EggWorkflowState {
  if (!object(value) || !Array.isArray(value.demands) || !Array.isArray(value.eggs) || !Array.isArray(value.trades) || !object(value.watermarks) || !object(value.orders)) return false;
  return (value.lines === undefined || Array.isArray(value.lines) && value.lines.every(l => object(l) && typeof l.id === 'string' && typeof l.accountId === 'string' && validLine(l))) &&
    (value.patrol === undefined || Array.isArray(value.patrol) && value.patrol.every(p => object(p) && typeof p.tradeId === 'string' && ['give', 'return'].includes(String(p.side)) &&
      (p.checkedAt === null || typeof p.checkedAt === 'number') && ['pending', 'ok', 'queued', 'error', 'quota', 'placed', 'produced', 'ambiguous', 'quiet'].includes(String(p.status)) &&
      (p.notification === null || ['pending', 'leased', 'sent', 'failed', 'unbound'].includes(String(p.notification))))) &&
    (value.legacyHistory === undefined || Array.isArray(value.legacyHistory) && value.legacyHistory.every(h => object(h) && typeof h.id === 'string' && typeof h.groupId === 'string' && typeof h.demanderAccountId === 'string' &&
      (h.supplierAccountId === undefined || typeof h.supplierAccountId === 'string') && Number.isInteger(h.eggGroupId) && Number(h.eggGroupId) > 0 && typeof h.nature === 'string' && typeof h.body === 'string' && typeof h.voice === 'string' &&
      ['cancelled', 'done', 'needs-species'].includes(String(h.status)) && typeof h.createdAt === 'number')) &&
    value.demands.every(d => object(d) && typeof d.id === 'string' && typeof d.groupId === 'string' &&
      typeof d.demanderAccountId === 'string' && Number.isSafeInteger(d.eggGameId) && Array.isArray(d.natures) && d.natures.every(n => typeof n === 'string') &&
      isDemandBody(d.body) && isDemandVoice(d.voice) && Number.isInteger(d.quantity) && Number(d.quantity) > 0 &&
      Number.isInteger(d.fulfilled) && Number(d.fulfilled) >= 0 && Number(d.fulfilled) <= Number(d.quantity) && ['open', 'fulfilled', 'withdrawn'].includes(String(d.status))) &&
    value.eggs.every(validEgg) &&
    value.trades.every(t => object(t) && typeof t.id === 'string' && typeof t.demandId === 'string' && typeof t.groupId === 'string' &&
      typeof t.supplierAccountId === 'string' && typeof t.demanderAccountId === 'string' && object(t.give) &&
      (t.receive === null || object(t.receive)) && ['spot', 'custom'].includes(String(t.type)) &&
      ['proposed', 'accepted', 'done', 'cancelled'].includes(String(t.status)) && typeof t.placed === 'boolean' &&
      (t.line === undefined || validLine(t.line)) && (t.returnLine === undefined || validLine(t.returnLine))) &&
    Object.values(value.orders).every(ids => Array.isArray(ids) && ids.every(id => typeof id === 'string')) &&
    Object.values(value.watermarks).every(time => typeof time === 'number' && Number.isFinite(time));
}

const badFormat = (): EggMatchingError => new EggMatchingError('换蛋数据格式不完整，请刷新重试', 502);

async function failureOf(response: Response): Promise<EggMatchingError> {
  const data: unknown = await response.json().catch(() => null);
  const detail = object(data) ? data : null;
  return new EggMatchingError(
    detail && typeof detail.error === 'string' ? neutralGroupWords(detail.error) : '换蛋服务暂不可用',
    response.status,
    detail && typeof detail.code === 'string' ? detail.code : undefined,
    detail && Number.isSafeInteger(detail.version) ? Number(detail.version) : undefined,
  );
}

function parseVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw badFormat();
  return value;
}

async function readMeta(response: Response): Promise<EggMatchingMetaResponse> {
  if (!response.ok) throw await failureOf(response);
  const data: unknown = await response.json().catch(() => null);
  if (!object(data) || typeof data.ok !== 'boolean' || !data.ok) throw badFormat();
  const version = parseVersion(data.version);
  if (!validState(data.state) || data.state.eggs.length !== 0) throw badFormat();
  const paging = data.eggPaging;
  if (!object(paging) || !Number.isSafeInteger(paging.limit) || Number(paging.limit) < 1 || Number(paging.limit) > EGG_PAGE_LIMIT_MAX ||
      !Number.isSafeInteger(paging.maxLimit) || Number(paging.maxLimit) < EGG_PAGE_LIMIT_MAX ||
      !Number.isSafeInteger(paging.total) || Number(paging.total) < 0) throw badFormat();
  return {
    version,
    state: data.state,
    eggPaging: { limit: Number(paging.limit), maxLimit: Number(paging.maxLimit), total: Number(paging.total) },
  };
}

async function readEggPage(response: Response): Promise<EggMatchingEggPage> {
  if (!response.ok) throw await failureOf(response);
  const data: unknown = await response.json().catch(() => null);
  if (!object(data) || data.ok !== true) throw badFormat();
  const version = parseVersion(data.version);
  if (!Array.isArray(data.eggs) || !data.eggs.every(validEgg)) throw badFormat();
  if (!(data.nextCursor === null || (typeof data.nextCursor === 'string' && data.nextCursor.length > 0 && data.nextCursor.length <= 4096))) throw badFormat();
  if (!Number.isSafeInteger(data.limit) || Number(data.limit) < 1 || Number(data.limit) > EGG_PAGE_LIMIT_MAX) throw badFormat();
  return {
    version,
    eggs: data.eggs as WorkflowEgg[],
    nextCursor: data.nextCursor as string | null,
    limit: Number(data.limit),
  };
}

async function readPatch(response: Response): Promise<EggMatchingPatchResponse> {
  if (!response.ok) throw await failureOf(response);
  const data: unknown = await response.json().catch(() => null);
  if (!object(data) || data.ok !== true) throw badFormat();
  const version = parseVersion(data.version);
  if (!validState(data.state) || data.state.eggs.length !== 0) throw badFormat();
  const changes = data.eggChanges;
  if (!object(changes) || !Array.isArray(changes.upserted) || !changes.upserted.every(validEgg) ||
      (changes.patched !== undefined && (!Array.isArray(changes.patched) || !changes.patched.every(patch => object(patch)
        && typeof patch.accountId === 'string' && typeof patch.id === 'string' && object(patch.set)
        && (patch.unset === undefined || Array.isArray(patch.unset) && patch.unset.every(key => typeof key === 'string'))))) ||
      !Array.isArray(changes.deleted) || !changes.deleted.every(item => object(item) && typeof item.accountId === 'string' && typeof item.eggId === 'string') ||
      !Array.isArray(changes.appended) || !changes.appended.every(key => typeof key === 'string')) throw badFormat();
  return {
    version,
    state: data.state,
    eggChanges: {
      upserted: changes.upserted as WorkflowEgg[],
      patched: ((changes.patched ?? []) as Array<{ accountId: string; id: string; set: Record<string, unknown>; unset?: string[] }>)
        .map(patch => ({ accountId: patch.accountId, id: patch.id, set: { ...patch.set }, ...(patch.unset ? { unset: [...patch.unset] } : {}) })),
      deleted: (changes.deleted as Array<{ accountId: string; eggId: string }>).map(item => ({ accountId: item.accountId, eggId: item.eggId })),
      appended: [...(changes.appended as string[])],
    },
  };
}

function currentViewerId(): string {
  const read = (sessionModule as { readAccountId?: () => string | null }).readAccountId;
  try {
    return typeof read === 'function' ? read() ?? '' : '';
  } catch {
    return '';
  }
}

const sharedKey = (groupId: string): string => `${currentViewerId()}:${groupId}`;

/* ------------------------------------------------------------------ *
 * 模块级共享：meta 单飞 + 完整快照 store / 聚合单飞（按 viewer+group）
 * ------------------------------------------------------------------ */
const metaInflight = new Map<string, Promise<EggMatchingMetaResponse>>();
const snapshotInflight = new Map<string, Promise<EggMatchingResponse>>();
const sharedSnapshots = new Map<string, { data: EggMatchingResponse; at: number }>();

/** 仅测试/清理用：清掉共享 in-flight 记录与完整快照内存缓存。 */
export function clearEggMatchingSharedCache(): void {
  metaInflight.clear();
  snapshotInflight.clear();
  sharedSnapshots.clear();
}

function storeSnapshot(key: string, data: EggMatchingResponse): EggMatchingResponse {
  const existing = sharedSnapshots.get(key);
  if (existing && existing.data.version > data.version) return existing.data;
  // 同版本但内容不同（理论上不应出现）：以最新完整快照为准，保证后续补丁合并基准正确。
  sharedSnapshots.set(key, { data, at: Date.now() });
  return data;
}

/** getEggMatching 的最新一次完整网络聚合结果：同 key 单飞串行，完成后总是权威快照。 */
function storeFreshSnapshot(key: string, data: EggMatchingResponse): EggMatchingResponse {
  sharedSnapshots.set(key, { data, at: Date.now() });
  return data;
}

async function fetchMetaNetwork(groupId: string): Promise<EggMatchingMetaResponse> {
  const response = await authFetch(`/api/collection-groups/${encodeURIComponent(groupId)}/egg-matching?view=meta`);
  return readMeta(response);
}

/** 轻量 meta：只打 `?view=meta`；同 viewer+group 并发共享一个 in-flight Promise。 */
export async function getEggMatchingMeta(groupId: string, signal?: AbortSignal): Promise<EggMatchingMetaResponse> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const key = sharedKey(groupId);
  const existing = metaInflight.get(key);
  if (existing) return existing;
  let task!: Promise<EggMatchingMetaResponse>;
  task = fetchMetaNetwork(groupId).finally(() => {
    if (metaInflight.get(key) === task) metaInflight.delete(key);
  });
  metaInflight.set(key, task);
  return task;
}

export interface EggPageRequestOptions {
  version?: number;
  cursor?: string;
  limit?: number;
}

/** 单页可见蛋：`GET .../egg-matching/eggs?cursor=&version=&limit=`；409 抛带 currentVersion 的 EggMatchingError。 */
export async function getEggMatchingEggPage(
  groupId: string,
  options: EggPageRequestOptions = {},
  signal?: AbortSignal,
): Promise<EggMatchingEggPage> {
  const params = new URLSearchParams();
  if (options.cursor) params.set('cursor', options.cursor);
  if (options.version !== undefined) params.set('version', String(options.version));
  params.set('limit', String(options.limit ?? EGG_PAGE_LIMIT_DEFAULT));
  const response = await authFetch(
    `/api/collection-groups/${encodeURIComponent(groupId)}/egg-matching/eggs?${params.toString()}`,
    signal ? { signal } : {},
  );
  return readEggPage(response);
}

/**
 * 分页聚合：meta → 顺序跟随 nextCursor 拉页（单组同时最多 1 个在途页请求；页链天然串行）→
 * 校验每页 version、总数与 key 唯一 → 得到完整 `{version, state}`。
 * 分页期间版本漂移（409 EGG_PAGE_STALE）丢弃已取页从 meta 重来；不完整/重复不安装半份。
 */
async function aggregateEggMatching(groupId: string): Promise<EggMatchingResponse> {
  let lastProblem: 'stale' | 'incomplete' | null = null;
  for (let attempt = 0; attempt < EGG_AGGREGATE_MAX_ATTEMPTS; attempt += 1) {
    try {
      const meta = await getEggMatchingMeta(groupId);
      const eggs: WorkflowEgg[] = [];
      const seen = new Set<string>();
      let cursor: string | null = null;
      let pages = 0;
      let malformed = false;
      do {
        const page = await getEggMatchingEggPage(groupId, {
          version: meta.version,
          ...(cursor ? { cursor } : {}),
          limit: EGG_PAGE_LIMIT_DEFAULT,
        });
        if (page.version !== meta.version) {
          throw new EggMatchingError('蛋仓数据已更新，请重新读取', 409, 'EGG_PAGE_STALE', page.version);
        }
        for (const egg of page.eggs) {
          const key = eggIdentityKey(egg);
          if (seen.has(key)) { malformed = true; break; }
          seen.add(key);
          eggs.push(egg);
        }
        if (malformed) break;
        cursor = page.nextCursor;
        pages += 1;
        if (pages > 100_000) { malformed = true; break; }
        // 页链串行：本实现同时只允许 EGG_PAGE_FETCH_CONCURRENCY(=1) 个在途页请求。
        if (EGG_PAGE_FETCH_CONCURRENCY !== 1) throw new Error('unsupported page concurrency');
      } while (cursor);
      if (malformed || eggs.length !== meta.eggPaging.total) {
        lastProblem = 'incomplete';
        continue;
      }
      return { version: meta.version, state: { ...meta.state, eggs } };
    } catch (error) {
      if (error instanceof EggMatchingError && error.code === 'EGG_PAGE_STALE') {
        lastProblem = 'stale';
        continue;
      }
      throw error;
    }
  }
  if (lastProblem === 'stale') throw new EggMatchingError('蛋仓数据已更新，请重新读取', 409, 'EGG_PAGE_STALE');
  throw new EggMatchingError('换蛋数据不完整，请刷新重试', 502);
}

/**
 * 完整读取（新分页路径）：meta + 全部页聚合成既有 `EggMatchingResponse`。
 * 同 viewer+group 并发单飞；已完成快照在 `maxAgeMs` 内可直接复用（默认 0 = 总是重新校验网络）。
 */
export async function getEggMatching(
  groupId: string,
  signal?: AbortSignal,
  options: { maxAgeMs?: number } = {},
): Promise<EggMatchingResponse> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const key = sharedKey(groupId);
  if (typeof options.maxAgeMs === 'number' && options.maxAgeMs > 0) {
    const cached = sharedSnapshots.get(key);
    if (cached && Date.now() - cached.at <= options.maxAgeMs) return cached.data;
  }
  const existing = snapshotInflight.get(key);
  if (existing) return existing;
  let task!: Promise<EggMatchingResponse>;
  task = aggregateEggMatching(groupId)
    .then((data) => storeFreshSnapshot(key, data))
    .finally(() => {
      if (snapshotInflight.get(key) === task) snapshotInflight.delete(key);
    });
  snapshotInflight.set(key, task);
  return task;
}

async function refreshAfterMutation(groupId: string, minimumVersion: number): Promise<EggMatchingResponse> {
  let latest: EggMatchingResponse | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const fresh = await getEggMatching(groupId);
    latest = fresh;
    if (fresh.version >= minimumVersion) return fresh;
  }
  return latest ?? getEggMatching(groupId);
}

/**
 * 写入（新补丁路径）：POST `?view=patch`，只回轻量 meta + 蛋变更补丁。
 * - 传入/共享的基准快照版本与响应连续（同版本空补丁 no-op 或 +1）→ `applyEggChanges` 合并成完整响应；
 * - 版本倒退 → 保留当前快照；版本跳跃/无基准/同版本却带非空补丁 → 走新分页聚合重拉完整快照。
 * 返回始终是完整 `EggMatchingResponse`；409 等错误语义与旧契约一致。
 */
export async function mutateEggMatching(
  groupId: string,
  baseVersion: number,
  action: unknown,
  current?: EggMatchingResponse | null,
): Promise<EggMatchingResponse> {
  const response = await authFetch(`/api/collection-groups/${encodeURIComponent(groupId)}/egg-matching?view=patch`, {
    method: 'POST', body: JSON.stringify({ baseVersion, action }),
  });
  const patch = await readPatch(response);
  window.dispatchEvent(new Event('roco:egg-workflow-changed'));

  const key = sharedKey(groupId);
  const baseline = current ?? sharedSnapshots.get(key)?.data ?? null;
  let next: EggMatchingResponse;
  if (!baseline) {
    next = await refreshAfterMutation(groupId, patch.version);
  } else if (patch.version < baseline.version) {
    next = baseline;
  } else if (patch.version === baseline.version) {
    next = isEmptyEggChanges(patch.eggChanges)
      ? { version: patch.version, state: { ...patch.state, eggs: baseline.state.eggs } }
      : await refreshAfterMutation(groupId, patch.version);
  } else if (patch.version === baseline.version + 1) {
    next = {
      version: patch.version,
      state: { ...patch.state, eggs: applyEggChanges(baseline.state.eggs, patch.eggChanges) },
    };
  } else {
    next = await refreshAfterMutation(groupId, patch.version);
  }
  return storeSnapshot(key, next);
}
