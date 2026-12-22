import type { WorkflowEgg } from './eggWorkflow';

/**
 * 蛋仓/换蛋二期（T-20261222-04）共享纯函数与契约常量：
 * - 分页默认/硬上限（服务端校验与客户端请求共用同一份常量）；
 * - 写响应「蛋变更补丁」的构建（服务端）与合并（客户端/测试）；
 * - 不透明 keyset 游标的编码/解码（服务端）；客户端只原样回传 nextCursor。
 *
 * 本文件不依赖 DOM / D1 / React，可同时在 Workers、Node 测试、浏览器和开发假后端使用。
 */

export const EGG_PAGE_LIMIT_DEFAULT = 100;
export const EGG_PAGE_LIMIT_MAX = 200;
/** 分页期间版本漂移（409 EGG_PAGE_STALE）时客户端从 meta 重新聚合的最大尝试次数。 */
export const EGG_AGGREGATE_MAX_ATTEMPTS = 3;
/** 单组聚合时同时在途的蛋页请求数上限（keyset 游标链天然串行；留常量便于断言与未来扩展）。 */
export const EGG_PAGE_FETCH_CONCURRENCY = 1;

export interface EggDeletedKey {
  accountId: string;
  eggId: string;
}

/** 对已有可见蛋的字段级增量：客户端在本地旧蛋上合并 set / 删除 unset 字段。 */
export interface EggFieldPatch {
  accountId: string;
  id: string;
  set: Record<string, unknown>;
  unset?: string[];
}

/**
 * 写响应里可见蛋的「变更补丁」：
 * - `deleted`：从可见集合消失的蛋；
 * - `upserted`：新增或内容变化的可见蛋完整对象（按新可见顺序）；
 * - `patched`：已存在可见蛋的字段级增量（新蛋/换位蛋仍走 upserted 完整对象）；
 * - `appended`：需要移动到/追加到可见列表末尾的 key（`JSON.stringify([accountId, id])`）。
 * 不变且位置不变的蛋不出现。
 */
export interface EggChanges {
  upserted: WorkflowEgg[];
  patched?: EggFieldPatch[];
  deleted: EggDeletedKey[];
  appended: string[];
}

export interface EggPagingInfo {
  limit: number;
  maxLimit: number;
  total: number;
}

export const eggIdentityKey = (egg: Pick<WorkflowEgg, 'accountId' | 'id'>): string =>
  JSON.stringify([egg.accountId, egg.id]);

export const emptyEggChanges = (): EggChanges => ({ upserted: [], patched: [], deleted: [], appended: [] });

export const isEmptyEggChanges = (changes: EggChanges): boolean =>
  changes.upserted.length === 0
  && (changes.patched ?? []).length === 0
  && changes.deleted.length === 0
  && changes.appended.length === 0;

const definedKeys = (value: object): string[] =>
  Object.keys(value).filter((key) => (value as Record<string, unknown>)[key] !== undefined);

/** 计算 oldEgg → newEgg 的字段级增量；完全相同返回 null（不会把 undefined 当字段写出）。 */
export function diffEggFields(oldEgg: WorkflowEgg, newEgg: WorkflowEgg): { set: Record<string, unknown>; unset?: string[] } | null {
  const oldValue = oldEgg as unknown as Record<string, unknown>;
  const newValue = newEgg as unknown as Record<string, unknown>;
  const keys = new Set([...definedKeys(oldValue), ...definedKeys(newValue)]);
  const set: Record<string, unknown> = {};
  const unset: string[] = [];
  for (const key of keys) {
    const had = oldValue[key] !== undefined;
    const has = newValue[key] !== undefined;
    if (has && !had) set[key] = newValue[key];
    else if (!has && had) unset.push(key);
    else if (has && had && JSON.stringify(oldValue[key]) !== JSON.stringify(newValue[key])) set[key] = newValue[key];
  }
  return Object.keys(set).length > 0 || unset.length > 0 ? { set, ...(unset.length ? { unset } : {}) } : null;
}

function applyEggFieldPatch(egg: WorkflowEgg, patch: EggFieldPatch): WorkflowEgg {
  const result: Record<string, unknown> = { ...(egg as unknown as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch.set)) result[key] = value;
  for (const key of patch.unset ?? []) delete result[key];
  return result as unknown as WorkflowEgg;
}

/**
 * 由「变更前可见蛋列表」与「变更后可见蛋列表」（均已按服务端可见顺序 ord,account_id,egg_id 排序）
 * 计算最小补丁。结果经 `applyEggChanges` 合并后必须与 after 逐项、按顺序 deep-equal。
 */
export function buildEggChanges(before: readonly WorkflowEgg[], after: readonly WorkflowEgg[]): EggChanges {
  const beforeByKey = new Map<string, WorkflowEgg>();
  for (const egg of before) beforeByKey.set(eggIdentityKey(egg), egg);
  const afterByKey = new Map<string, WorkflowEgg>();
  for (const egg of after) afterByKey.set(eggIdentityKey(egg), egg);

  const deleted: EggDeletedKey[] = [];
  for (const egg of before) {
    if (!afterByKey.has(eggIdentityKey(egg))) deleted.push({ accountId: egg.accountId, eggId: egg.id });
  }

  const afterKeys = after.map(eggIdentityKey);
  const beforeKeys = before.map(eggIdentityKey);
  const newKeys = new Set(afterKeys.filter((key) => !beforeByKey.has(key)));
  /**
   * 合并后顺序 = [before 中保留且不在 appended 里的旧蛋（按 before 顺序）] + [appended（按 appended 顺序）]。
   * 找最短的 after 后缀作为 appended，使该等式成立；所有新蛋必须在这个后缀里。
   * 代价：后缀里的旧蛋即使内容没变也必须进 upserted（客户端需要它的数据重新追加）。
   * 最坏情况 k = after.length（整体重建），总能成立，顺序必然与 after 一致。
   */
  let suffixStart = afterKeys.length;
  for (let start = afterKeys.length; start >= 0; start -= 1) {
    const suffix = new Set(afterKeys.slice(start));
    let valid = true;
    for (const key of newKeys) {
      if (!suffix.has(key)) { valid = false; break; }
    }
    if (!valid) continue;
    const prefix = afterKeys.slice(0, start);
    if (prefix.some((key) => !beforeByKey.has(key))) continue;
    const survivors = beforeKeys.filter((key) => afterByKey.has(key) && !suffix.has(key));
    if (survivors.length === prefix.length && survivors.every((key, index) => key === prefix[index])) {
      suffixStart = start;
      break;
    }
  }
  const appended = afterKeys.slice(suffixStart);
  const appendedSet = new Set(appended);
  const upserted: WorkflowEgg[] = [];
  for (const egg of after) {
    const key = eggIdentityKey(egg);
    const previous = beforeByKey.get(key);
    if (!previous || appendedSet.has(key) || JSON.stringify(previous) !== JSON.stringify(egg)) upserted.push(egg);
  }
  return { upserted, patched: [], deleted, appended };
}

/**
 * 客户端合并：删除 deleted / appended 的旧位置 → 原位替换其余 upserted → 按 appended 顺序追加。
 * 不修改入参；输出无重复 key；结果顺序与生成补丁的 after 列表一致。
 */
export function applyEggChanges(
  currentEggs: readonly WorkflowEgg[],
  changes: EggChanges,
): WorkflowEgg[] {
  const upsertedByKey = new Map<string, WorkflowEgg>();
  for (const egg of changes.upserted) upsertedByKey.set(eggIdentityKey(egg), egg);
  const patchedByKey = new Map<string, EggFieldPatch>();
  for (const patch of changes.patched ?? []) patchedByKey.set(JSON.stringify([patch.accountId, patch.id]), patch);
  const currentByKey = new Map<string, WorkflowEgg>();
  for (const egg of currentEggs) currentByKey.set(eggIdentityKey(egg), egg);
  const removed = new Set<string>();
  for (const item of changes.deleted) removed.add(JSON.stringify([item.accountId, item.eggId]));
  for (const key of changes.appended) removed.add(key);

  const result: WorkflowEgg[] = [];
  const emitted = new Set<string>();
  const push = (key: string, egg: WorkflowEgg): void => {
    if (emitted.has(key)) return;
    emitted.add(key);
    result.push(egg);
  };

  for (const egg of currentEggs) {
    const key = eggIdentityKey(egg);
    if (removed.has(key)) continue;
    const updated = upsertedByKey.get(key);
    if (updated) {
      upsertedByKey.delete(key);
      push(key, updated);
    } else if (patchedByKey.has(key)) {
      const patch = patchedByKey.get(key)!;
      patchedByKey.delete(key);
      push(key, applyEggFieldPatch(egg, patch));
    } else {
      push(key, egg);
    }
  }
  for (const key of changes.appended) {
    const updated = upsertedByKey.get(key);
    if (updated) {
      upsertedByKey.delete(key);
      push(key, updated);
      continue;
    }
    // 既有蛋只换位（内容未变或只走字段级 patch）：从本地当前列表取旧对象 + 应用 patch 后追加。
    const base = currentByKey.get(key);
    if (!base) continue;
    const patch = patchedByKey.get(key);
    if (patch) {
      patchedByKey.delete(key);
      push(key, applyEggFieldPatch(base, patch));
    } else {
      push(key, base);
    }
  }
  for (const egg of changes.upserted) {
    const key = eggIdentityKey(egg);
    if (!upsertedByKey.has(key)) continue;
    upsertedByKey.delete(key);
    push(key, egg);
  }
  return result;
}

/* ------------------------------------------------------------------ *
 * keyset 游标（服务端内部格式；客户端视为不透明字符串原样回传）
 * ------------------------------------------------------------------ */

export interface EggPageCursor {
  t: 'eggpage1';
  /** group id：跨组使用直接判非法，不泄露任何行。 */
  g: string;
  /** 快照版本：与当前 version 不同返回 409 EGG_PAGE_STALE。 */
  v: number;
  /** 上一页最后一行的排序键 (ord, account_id, egg_id)。 */
  o: number;
  a: string;
  i: string;
}

const CURSOR_MAX_LENGTH = 2048;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(token: string): Uint8Array | null {
  try {
    const padded = token.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (token.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

export function encodeEggPageCursor(cursor: Omit<EggPageCursor, 't'>): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ t: 'eggpage1', ...cursor })));
}

/** 返回 null = 非法游标（调用方映射 400 INVALID_CURSOR）；绝不抛异常。 */
export function decodeEggPageCursor(token: string): EggPageCursor | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > CURSOR_MAX_LENGTH) return null;
  if (!BASE64URL_RE.test(token)) return null;
  const bytes = base64UrlToBytes(token);
  if (!bytes) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const value = parsed as Record<string, unknown>;
  if (value.t !== 'eggpage1') return null;
  if (typeof value.g !== 'string' || value.g.length === 0 || value.g.length > 256) return null;
  if (typeof value.v !== 'number' || !Number.isSafeInteger(value.v) || value.v < 0) return null;
  if (typeof value.o !== 'number' || !Number.isSafeInteger(value.o) || value.o < 0) return null;
  if (typeof value.a !== 'string' || value.a.length === 0 || value.a.length > 2048) return null;
  if (typeof value.i !== 'string' || value.i.length === 0 || value.i.length > 2048) return null;
  return { t: 'eggpage1', g: value.g, v: value.v, o: value.o, a: value.a, i: value.i };
}
