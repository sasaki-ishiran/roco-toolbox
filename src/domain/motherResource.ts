import { resourceInput } from './resourceInput';
import { MOTHER_RESOURCE_MAX_BODY_BYTES, PRODUCTION_LINE_MAX_NATURES, PRODUCTION_LINE_MAX_PER_ACCOUNT, canonicalEggGameIds, canonicalProductionLines, isCanonicalMotherAccountKey, type MotherResourceDraft } from '../shared/motherGroups';
import type { TargetMode } from './petFilters';
import { type AccountSnapshot } from './parseBackup';
import type { SpeciesEntry } from './types';

/**
 * 多人母本共享：从**原始账号快照**提取「全部母本 + 产线」摘要（2026-10-28 起不再有母本口径）。
 *
 * 产线的档位门槛依赖**组目标模式**（追满分 ±100 / 追双牌 ≥96），所以模式必须随摘要一起走：
 * 它被编进 `criteriaId`（v3），组里每个人读到的产线口径才一致。
 *
 * 单位是「蛋」（`SpeciesEntry.eggGameId`），不是进化形态；同一颗蛋的重复个体只算一次。
 * 这里刻意不使用 `useOwnedPets()` 的输出（它受顶部账号筛选影响，`account` 只是显示名）。
 */

export type MotherResourceErrorCode =
  | 'NO_SELECTED_ACCOUNTS'
  | 'INVALID_ACCOUNT_KEY'
  | 'MISSING_GAME_ID'
  | 'ACCOUNT_NOT_FOUND'
  | 'INVALID_EXPORTED_AT'
  | 'INVALID_CATALOG_VERSION'
  | 'TOO_MANY_ACCOUNTS'
  | 'TOO_MANY_EGG_IDS'
  | 'TOO_MANY_LINES'
  | 'TOO_MANY_NATURES'
  | 'PAYLOAD_TOO_LARGE';

export class MotherResourceError extends Error {
  readonly code: MotherResourceErrorCode;

  constructor(code: MotherResourceErrorCode, message: string) {
    super(message);
    this.name = 'MotherResourceError';
    this.code = code;
  }
}

export interface BuildMotherResourceInput {
  /** 完整账号快照（`listSnapshots()` 的结果），不是全局筛选后的精灵列表。 */
  snapshots: readonly AccountSnapshot[];
  /** 用户明确勾选的账号键，规范形式 `uid:<正整数>`。 */
  selectedAccountKeys: readonly string[];
  species: readonly SpeciesEntry[];
  catalogVersion: string;
  /**
   * 组目标模式（必传）：产线按双方同档位计算，并按它生成 `criteriaId`。
   * 漏传会让摘要用错模式、组内口径混用（2026-10-29 代码审查 B2-M01）。
   */
  mode: TargetMode;
}

/**
 * 生成一份可发布的摘要。任何选中的账号缺失、UID 非规范或导出时间无效都直接抛错，
 * **不产出半份摘要**（否则会把「本机没有这个号」静默变成「这个号没有母本」）。
 *
 * 2026-11-27 隐蔽坑口径（Rust `buildMotherResource` 同口径）：`accountKeyOf()` 在
 * `gameId <= 0` 时退化成 `name:<账号名>`，而机器人 ingest 查的是 `uid:<数字>`；
 * 真发布出去 = 界面显示「已发布」、机器人却查不到这个号的归属、无法同步蛋仓，
 * 所以直接拒绝并提示用户先补 UID。
 */
export function buildMotherResource(input: BuildMotherResourceInput): MotherResourceDraft {
  const result = invokeOrThrow('buildMotherResource', [{
    ...resourceInput(input), mode: input.mode,
  }]) as MotherResourceDraft | { error: string; code: MotherResourceErrorCode } | null;
  if (!result || typeof result !== 'object') throw new RocoBridgeError('buildMotherResource', 'invalid-result');
    if ('error' in result) throw new MotherResourceError(result.code, result.error);
  if (Array.isArray(result.accounts)) {
    for (const account of result.accounts) {
      for (const line of account.lines ?? []) {
        line.natures.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
      }
    }
    return result;
  }
  throw new RocoBridgeError('buildMotherResource', 'invalid-result');
}

/**
 * 发布前的本地预检：与服务端 `motherGroupsValidation` 同口径。
 *
 * 服务端的产线上限（单账号 1024 条、单条 30 个性格）和 256KiB 请求体上限，
 * 客户端不预检就只能等提交后收到 413 / INVALID_INPUT（2026-10-29 代码审查 B2-M02）。
 * 请求体还会包一层 `{ baseRevision, resource }`，这里留 1KiB 余量。
 */
export function assertMotherResourceWithinLimits(resource: MotherResourceDraft): void {
  for (const account of resource.accounts) {
    const lines = account.lines ?? [];
    if (lines.length > PRODUCTION_LINE_MAX_PER_ACCOUNT) {
      throw new MotherResourceError(
        'TOO_MANY_LINES',
        `账号 ${account.accountKey} 的产线超过 ${PRODUCTION_LINE_MAX_PER_ACCOUNT} 条，请减少共享账号后重试`,
      );
    }
    for (const line of lines) {
      if (line.natures.length === 0 || line.natures.length > PRODUCTION_LINE_MAX_NATURES) {
        throw new MotherResourceError(
          'TOO_MANY_NATURES',
          `账号 ${account.accountKey} 有产线的性格超过 ${PRODUCTION_LINE_MAX_NATURES} 个`,
        );
      }
    }
  }
  const bytes = new TextEncoder().encode(JSON.stringify(resource)).length;
  if (bytes > MOTHER_RESOURCE_MAX_BODY_BYTES - 1024) {
    throw new MotherResourceError(
      'PAYLOAD_TOO_LARGE',
      `共享资源约 ${Math.ceil(bytes / 1024)}KiB，超过 ${Math.round(
        MOTHER_RESOURCE_MAX_BODY_BYTES / 1024,
      )}KiB 上限；请减少共享账号后重试`,
    );
  }
}

/** 账号键按游戏 UID 数值排序，避免 `uid:100` 排在 `uid:99` 前面。 */
function compareAccountKey(a: string, b: string): number {
  const uidOf = (key: string): number => (isCanonicalMotherAccountKey(key) ? Number(key.slice(4)) : 0);
  return uidOf(a) - uidOf(b) || a.localeCompare(b);
}

export interface MotherResourceAccountDiff {
  accountKey: string;
  addedEggGameIds: number[];
  removedEggGameIds: number[];
  /** 产线变化（稳定键：`蛋|档位|性格/性格`）。 */
  addedLines?: string[];
  removedLines?: string[];
}

export interface MotherResourceDiff {
  /** 按人汇总后的蛋覆盖变化（所有账号取并集）。 */
  addedEggGameIds: number[];
  removedEggGameIds: number[];
  addedAccounts: string[];
  removedAccounts: string[];
  /** 账号仍在、但覆盖变了。 */
  changedAccounts: MotherResourceAccountDiff[];
  /** 产线变化（顶层并集），用于发布预览。 */
  addedLines?: string[];
  removedLines?: string[];
  /**
   * 覆盖完全没变（账号键集合、各自蛋 ID 集合与产线都一致）。
   * 只改账号名或导出时间不算变化——「摘要未变不重复提示」。
   */
  unchanged: boolean;
}

import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

/** 对比两份摘要的**覆盖**（忽略 revision / publishedAt / 账号名 / 导出时间）。 */
export function diffMotherResources(
  previous: MotherResourceDraft,
  next: MotherResourceDraft,
): MotherResourceDiff {
  const result = invokeOrThrow('diffMotherResources', [previous, next]) as MotherResourceDiff | null;
  if (result && typeof result.unchanged === 'boolean' && Array.isArray(result.changedAccounts)) {
    return {
      ...result,
      changedAccounts: result.changedAccounts.map((item) => ({
        ...item,
        addedLines: item.addedLines ?? [],
        removedLines: item.removedLines ?? [],
      })),
    };
  }
  throw new RocoBridgeError('diffMotherResources', 'invalid-result');
}

/**
 * 稳定序列化：账号与 ID 顺序不影响结果。
 * 用于判断「这份摘要和服务器上的是不是同一份覆盖」，以及服务端同源冲突比较。
 */
export function motherResourceSignature(resource: MotherResourceDraft): string {
  return JSON.stringify({
    schemaVersion: resource.schemaVersion,
    criteriaId: resource.criteriaId,
    catalogVersion: resource.catalogVersion,
    accounts: [...resource.accounts]
      .map((account) => ({
        accountKey: account.accountKey,
        accountName: account.accountName,
        sourceExportedAt: account.sourceExportedAt,
        eggGameIds: canonicalEggGameIds(account.eggGameIds),
        lines: account.lines === undefined ? null : canonicalProductionLines(account.lines),
      }))
      .sort((a, b) => compareAccountKey(a.accountKey, b.accountKey)),
  });
}
