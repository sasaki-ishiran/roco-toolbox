import { resourceInput } from './resourceInput';
/**
 * 种公共享摘要：从**原始账号快照**生成「本组目标槽位」的已覆盖 / 可迭代证据。
 *
 * 口径（2026-10-25 评审修正）：
 * - 单位是「个体自己的蛋组 × 性格 × 档位」，**不是** `eggGameId`（蛋物种与血脉蛋组可能不同）；
 * - `covered`：公 + 档位吻合 + 性格吻合 + 物种属于该蛋组；
 * - `breedable`：同一账号内「带目标性格且母方物种能出公的母」+「任意一只公」，
 *   与 `cellStateFor` 的 `breedable` 同义；可迭代不计入已收齐，也不代表现货；
 * - 一律按 `AccountSnapshot` 逐账号计算，不跨账号拼父母；不使用 `account` 显示名。
 */
import { slotKeyOf, type StudResourceDraft, type StudSlotCoverage, type StudTargetConfig } from '../shared/collectionGroups';
import { type AccountSnapshot } from './parseBackup';
import type { SpeciesEntry } from './types';

export type StudResourceErrorCode =
  | 'NO_SELECTED_ACCOUNTS'
  | 'INVALID_ACCOUNT_KEY'
  | 'MISSING_GAME_ID'
  | 'ACCOUNT_NOT_FOUND'
  | 'INVALID_EXPORTED_AT'
  | 'INVALID_CATALOG_VERSION'
  | 'TOO_MANY_ACCOUNTS'
  | 'TOO_MANY_SLOTS'
  | 'TARGET_NOT_READY';

export class StudResourceError extends Error {
  readonly code: StudResourceErrorCode;

  constructor(code: StudResourceErrorCode, message: string) {
    super(message);
    this.name = 'StudResourceError';
    this.code = code;
  }
}

export interface BuildStudResourceInput {
  snapshots: readonly AccountSnapshot[];
  selectedAccountKeys: readonly string[];
  species: readonly SpeciesEntry[];
  catalogVersion: string;
  target: StudTargetConfig;
  /** 组级目标修订；服务端会比对。 */
  targetRevision: number;
}

export const isStudTargetReady = (target: StudTargetConfig | null): target is StudTargetConfig =>
  target != null && target.kind === 'stud' && target.slots.length > 0;

const compareAccountKey = (a: string, b: string): number =>
  Number(a.slice(4)) - Number(b.slice(4)) || a.localeCompare(b);

/** 生成可发布的种公摘要；任何缺失账号 / 非法输入都抛错，不产出半份。 */
export function buildStudResource(input: BuildStudResourceInput): StudResourceDraft {
  const result = invokeOrThrow('buildStudResource', [{
    ...resourceInput(input),
    target: input.target && {
      kind: input.target.kind, mode: input.target.mode,
      catalogVersion: input.target.catalogVersion ?? '', slots: input.target.slots,
    },
    targetRevision: input.targetRevision,
  }]) as StudResourceDraft | { error: string; code: StudResourceErrorCode } | { unsupported: true };
  if (!result || typeof result !== 'object') throw new RocoBridgeError('buildStudResource', 'invalid-result');
  if ('error' in result) throw new StudResourceError(result.code, result.error);
  if ('accounts' in result && Array.isArray(result.accounts)) {
    for (const account of result.accounts) {
      account.covered = sortSlots(account.covered);
      account.breedable = sortSlots(account.breedable);
    }
    return result;
  }
  throw new RocoBridgeError('buildStudResource', 'invalid-result');
}

const sortSlots = (slots: StudSlotCoverage[]): StudSlotCoverage[] =>
  [...slots].sort(
    (a, b) =>
      a.groupId - b.groupId ||
      a.natureId - b.natureId ||
      a.grade.localeCompare(b.grade),
  );

export interface StudResourceDiff {
  addedSlots: string[];
  removedSlots: string[];
  addedAccounts: string[];
  removedAccounts: string[];
  changedAccounts: Array<{ accountKey: string; addedSlots: string[]; removedSlots: string[] }>;
  /** 同一格在「已覆盖 / 仅可迭代」之间迁移的槽位（需要重新发布）。 */
  reclassifiedSlots: string[];
  unchanged: boolean;
}

import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

/**
 * 对比两份摘要的覆盖（忽略时间 / 账号名）。
 *
 * `unchanged` 还要看可比性四元组与「覆盖类别」：只改目标模式 / 修订 / 图鉴，
 * 或同一格从「已覆盖」变成「仅可迭代」，都必须允许重新发布，否则成员会把
 * 旧修订 / 旧类别一直留在组里。
 */
export function diffStudResources(
  previous: StudResourceDraft,
  next: StudResourceDraft,
): StudResourceDiff {
  const slotsOf = (draft: StudResourceDraft) => draft.accounts.map((account) => ({
    accountKey: account.accountKey,
    covered: account.covered.map(slotKeyOf),
    breedable: account.breedable.map(slotKeyOf),
  }));
  const sameIdentity =
    previous.mode === next.mode &&
    previous.targetId === next.targetId &&
    previous.targetRevision === next.targetRevision &&
    previous.catalogVersion === next.catalogVersion;
  const result = invokeOrThrow('diffStudResources', [slotsOf(previous), slotsOf(next), sameIdentity]) as
    | StudResourceDiff
    | null;
  if (result && typeof result.unchanged === 'boolean') return result;
  throw new RocoBridgeError('diffStudResources', 'invalid-result');
}

export function studResourceSignature(resource: StudResourceDraft): string {
  return JSON.stringify({
    schemaVersion: resource.schemaVersion,
    kind: resource.kind,
    mode: resource.mode,
    catalogVersion: resource.catalogVersion,
    targetId: resource.targetId,
    targetRevision: resource.targetRevision,
    accounts: [...resource.accounts]
      .map((account) => ({
        accountKey: account.accountKey,
        accountName: account.accountName,
        sourceExportedAt: account.sourceExportedAt,
        covered: sortSlots(account.covered),
        breedable: sortSlots(account.breedable),
      }))
      .sort((a, b) => compareAccountKey(a.accountKey, b.accountKey)),
  });
}
