import type { EggDemand } from '../shared/eggMatching';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import type { WorkflowTrade } from '../shared/eggWorkflow';

export type CollectionPlanStatus =
  | 'planned'
  | 'published'
  | 'proposal'
  | 'in_progress'
  | 'received';

export interface CollectionPlanMotherGroup {
  chainKey: string;
  eggGameId: number;
  formLabel: string;
  number: string;
  eggGroups: readonly number[];
}

export interface CollectionPlanMember {
  accountId: string;
  displayName: string;
}

export interface CollectionPlanCard {
  eggGameId: number;
  chainKey: string;
  name: string;
  number: string;
  eggGroups: readonly number[];
  natures: string[];
  publishedNatures: string[];
  status: CollectionPlanStatus;
  statusLabel: string;
  statusDetail: string;
  acceptedBy: string[];
  remaining: number;
}

export interface BuildCollectionPlanCardsInput {
  planKeys: readonly string[];
  motherGroups: readonly CollectionPlanMotherGroup[];
  naturesByEgg: ReadonlyMap<number, readonly string[]>;
  demands: readonly EggDemand[];
  trades: readonly WorkflowTrade[];
  members: readonly CollectionPlanMember[];
  viewerAccountId: string;
}

/**
 * 把本地母本计划和小组需求/交换聚合成「收集中」任务卡。
 *
 * 一个蛋一张卡；性格保留为子请求。这里不判断亲本占用或资源是否还能交换，
 * 那些事实由服务端在接受时裁决。本函数只把服务器已经给出的事实翻成用户能读懂的状态。
 */
export function buildCollectionPlanCards(
  input: BuildCollectionPlanCardsInput,
): CollectionPlanCard[] {
  const {
    planKeys,
    motherGroups,
    naturesByEgg,
    demands,
    trades,
    members,
    viewerAccountId,
  } = input;
  const rust = invokeOrThrow('BuildCollectionPlanCards', [{
    planKeys,
    motherGroups,
    naturesByEgg: [...naturesByEgg.entries()],
    demands,
    trades,
    members,
    viewerAccountId,
  }]);
  if (
    Array.isArray(rust) &&
    rust.every((item) => {
      if (typeof item !== 'object' || item === null) return false;
      const card = item as CollectionPlanCard;
      return (
        typeof card.eggGameId === 'number' &&
        typeof card.chainKey === 'string' &&
        typeof card.name === 'string' &&
        typeof card.number === 'string' &&
        Array.isArray(card.eggGroups) &&
        Array.isArray(card.natures) &&
        Array.isArray(card.publishedNatures) &&
        typeof card.status === 'string' &&
        typeof card.statusLabel === 'string' &&
        typeof card.statusDetail === 'string' &&
        Array.isArray(card.acceptedBy) &&
        typeof card.remaining === 'number'
      );
    })
  ) {
    // Rust 按 Unicode 码点排序；恢复 TS 的 status rank → localeCompare(number/name) 口径。
    const rank: Record<string, number> = {
      proposal: 0,
      in_progress: 1,
      published: 2,
      planned: 3,
      received: 4,
    };
    return (rust as CollectionPlanCard[]).sort(
      (a, b) =>
        (rank[a.status] ?? 99) - (rank[b.status] ?? 99) ||
        a.number.localeCompare(b.number) ||
        a.name.localeCompare(b.name),
    );
  }
  throw new RocoBridgeError('BuildCollectionPlanCards', 'invalid-result');
}
