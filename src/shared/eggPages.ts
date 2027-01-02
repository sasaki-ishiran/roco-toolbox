import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const invalidEggPagesResult = (op: string): never => {
  throw new RocoBridgeError(op, 'invalid-result');
};

export const eggIdentityKey = (egg: Pick<WorkflowEgg, 'accountId' | 'id'>): string => {
  const key = invokeOrThrow('eggIdentityKey', [egg]);
  return typeof key === 'string' ? key : invalidEggPagesResult('eggIdentityKey');
};

export const emptyEggChanges = (): EggChanges => {
  const changes = invokeOrThrow('emptyEggChanges', []);
  if (
    !isRecord(changes)
    || !Array.isArray(changes.upserted)
    || !Array.isArray(changes.patched)
    || !Array.isArray(changes.deleted)
    || !Array.isArray(changes.appended)
  ) return invalidEggPagesResult('emptyEggChanges');
  return changes as unknown as EggChanges;
};

export const isEmptyEggChanges = (changes: EggChanges): boolean => {
  const empty = invokeOrThrow('isEmptyEggChanges', [changes]);
  return typeof empty === 'boolean' ? empty : invalidEggPagesResult('isEmptyEggChanges');
};

/** 计算 oldEgg → newEgg 的字段级增量；完全相同返回 null（不会把 undefined 当字段写出）。 */
export function diffEggFields(oldEgg: WorkflowEgg, newEgg: WorkflowEgg): { set: Record<string, unknown>; unset?: string[] } | null {
  const diff = invokeOrThrow('diffEggFields', [oldEgg, newEgg]);
  if (diff === null) return null;
  if (
    !isRecord(diff)
    || !isRecord(diff.set)
    || (diff.unset !== undefined && (!Array.isArray(diff.unset) || diff.unset.some((key) => typeof key !== 'string')))
  ) return invalidEggPagesResult('diffEggFields');
  return diff as unknown as { set: Record<string, unknown>; unset?: string[] };
}

/**
 * 由「变更前可见蛋列表」与「变更后可见蛋列表」（均已按服务端可见顺序 ord,account_id,egg_id 排序）
 * 计算最小补丁。结果经 `applyEggChanges` 合并后必须与 after 逐项、按顺序 deep-equal。
 */
export function buildEggChanges(before: readonly WorkflowEgg[], after: readonly WorkflowEgg[]): EggChanges {
  const changes = invokeOrThrow('buildEggChanges', [before, after]);
  if (
    !isRecord(changes)
    || !Array.isArray(changes.upserted)
    || !Array.isArray(changes.patched)
    || !Array.isArray(changes.deleted)
    || !Array.isArray(changes.appended)
  ) return invalidEggPagesResult('buildEggChanges');
  return changes as unknown as EggChanges;
}

/**
 * 客户端合并：删除 deleted / appended 的旧位置 → 原位替换其余 upserted → 按 appended 顺序追加。
 * 不修改入参；输出无重复 key；结果顺序与生成补丁的 after 列表一致。
 */
export function applyEggChanges(
  currentEggs: readonly WorkflowEgg[],
  changes: EggChanges,
): WorkflowEgg[] {
  const merged = invokeOrThrow('applyEggChanges', [currentEggs, changes]);
  return Array.isArray(merged) ? (merged as WorkflowEgg[]) : invalidEggPagesResult('applyEggChanges');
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

export function encodeEggPageCursor(cursor: Omit<EggPageCursor, 't'>): string {
  const token = invokeOrThrow('encodeEggPageCursor', [cursor]);
  return typeof token === 'string' ? token : invalidEggPagesResult('encodeEggPageCursor');
}

/** 返回 null = 非法游标（调用方映射 400 INVALID_CURSOR）；绝不抛异常。 */
export function decodeEggPageCursor(token: string): EggPageCursor | null {
  const cursor = invokeOrThrow('decodeEggPageCursor', [token]);
  if (cursor === null) return null;
  if (
    !isRecord(cursor)
    || cursor.t !== 'eggpage1'
    || typeof cursor.g !== 'string'
    || typeof cursor.v !== 'number'
    || typeof cursor.o !== 'number'
    || typeof cursor.a !== 'string'
    || typeof cursor.i !== 'string'
  ) return invalidEggPagesResult('decodeEggPageCursor');
  return { t: 'eggpage1', g: cursor.g, v: cursor.v, o: cursor.o, a: cursor.a, i: cursor.i };
}
