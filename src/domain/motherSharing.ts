import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import { collation } from './rustPlanning';
import { motherResourceCriteriaIdOf, type MotherCoverageRow, type MotherGroupMember, type PublishedMotherResource } from '../shared/motherGroups';
import type { SpeciesEntry } from './types';

/**
 * 多人母本共享：由已发布摘要派生「谁有、谁缺、谁未知」。
 *
 * 这里只派生目录，不持久化任何进度；也不产生交换任务或完成状态。
 * 未知（未发布 / 已停止共享 / 图鉴或口径不一致）**不能当成缺**——
 * 「已发布成员均无」与「小组都没有」是两句不同的话。
 */
export interface MotherSharingViews {
  /** 我缺的；自己的摘要不可比较时为 null（不是空数组）。 */
  missingForMe: MotherCoverageRow[] | null;
  /** 我能补谁的；自己的摘要不可比较时为 null。 */
  mineForOthers: MotherCoverageRow[] | null;
  all: MotherCoverageRow[];
}

export interface BuildMotherCoverageInput {
  species: readonly SpeciesEntry[];
  catalogVersion: string;
  members: readonly MotherGroupMember[];
  /** 本组口径；旧组 / 不传时按一期固定口径。 */
  criteriaId?: string;
}

/** 摘要是否可用于比较：口径标识与图鉴版本都必须和当前客户端一致。 */
export function isMotherResourceComparable(
  resource: PublishedMotherResource | null,
  catalogVersion: string,
  criteriaId: string = motherResourceCriteriaIdOf('perfect'),
): boolean {
  const result = invokeOrThrow('isMotherResourceComparable', [resource, catalogVersion, criteriaId]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isMotherResourceComparable', 'invalid-result');
}

export function buildMotherCoverage(input: BuildMotherCoverageInput): MotherCoverageRow[] {
  const result = invokeOrThrow('buildMotherCoverage', [
    input.species,
    input.members,
    input.catalogVersion,
    input.criteriaId ?? null,
    {
      // Match speciesDisplayName without invoking the bridge once per species.
      names: collation(input.species.map(({ officialName, form, name }) =>
        officialName || (form ? `${name}_${form}` : name)), 'zh-Hans-CN'),
      keys: collation(input.members.flatMap(({ resource }) =>
        resource?.accounts?.map(({ accountKey }) => accountKey) ?? [])),
    },
  ]) as MotherCoverageRow[] | null;
  if (Array.isArray(result)) return result;
  throw new RocoBridgeError('buildMotherCoverage', 'invalid-result');
}

/**
 * 三视图。`comparableMemberIds` = 当前有效、口径与图鉴一致的成员集合；
 * 查看者不在其中时前两项为 `null`——不能用空数组伪装「已经算完、什么都不缺」。
 */
export function selectMotherSharingViews(
  rows: MotherCoverageRow[],
  viewerAccountId: string,
  comparableMemberIds: readonly string[],
): MotherSharingViews {
  const result = invokeOrThrow('selectMotherSharingViews', [rows, viewerAccountId, comparableMemberIds]) as
    | MotherSharingViews
    | null;
  // `all` 是调用方数组的原样透传（对象身份不可无损跨桥回写）：
  // Rust 结果与入参内容一致时还原入参身份，否则保留 Rust 返回值（回放断言可识别伪造结果）。
  if (result && Array.isArray(result.all) && 'missingForMe' in result) {
    const shape = (list: readonly MotherCoverageRow[]) =>
      JSON.stringify(
        list.map((row) => ({
          eggGameId: row.eggGameId,
          name: row.name,
          holders: row.holders.map((holder) => [holder.accountId, holder.accountKeys]),
          missingMemberIds: row.missingMemberIds,
          unknownMemberIds: row.unknownMemberIds,
        })),
      );
    return { ...result, all: shape(rows) === shape(result.all) ? rows : result.all };
  }
  throw new RocoBridgeError('selectMotherSharingViews', 'invalid-result');
}
