/**
 * 种公组：由已发布摘要派生「谁覆盖了哪个槽位、谁缺、谁未知」。
 *
 * 与母本共享同一条原则：未发布 / 停止共享 / 目标修订或图鉴不一致 = 未知，
 * 不能当成「缺」。「可迭代」单独列出，不算已覆盖。
 */
import { studSlotSetIdOf, type CollectionGroupMember, type PublishedStudResource, type StudTargetConfig } from '../shared/collectionGroups';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

export interface StudHolder {
  accountId: string;
  accountKeys: string[];
}

export interface StudSlotRow {
  key: string;
  groupId: number;
  natureId: number;
  natureName: string;
  grade: string;
  /** 真实公精灵覆盖的成员与来源账号。 */
  holders: StudHolder[];
  /** 只能自己孵（母 + 公）的成员；不计入已覆盖。 */
  breedableHolders: StudHolder[];
  missingMemberIds: string[];
  unknownMemberIds: string[];
}

export interface StudSharingViews {
  missingForMe: StudSlotRow[] | null;
  mineForOthers: StudSlotRow[] | null;
  all: StudSlotRow[];
}

const isStudHolder = (value: unknown): boolean =>
  typeof value === 'object' && value !== null &&
  typeof (value as StudHolder).accountId === 'string' &&
  Array.isArray((value as StudHolder).accountKeys) &&
  (value as StudHolder).accountKeys.every((key) => typeof key === 'string');

const isStudSlotRow = (value: unknown): value is StudSlotRow =>
  typeof value === 'object' && value !== null &&
  typeof (value as StudSlotRow).key === 'string' &&
  typeof (value as StudSlotRow).groupId === 'number' &&
  typeof (value as StudSlotRow).natureId === 'number' &&
  typeof (value as StudSlotRow).natureName === 'string' &&
  typeof (value as StudSlotRow).grade === 'string' &&
  Array.isArray((value as StudSlotRow).holders) &&
  (value as StudSlotRow).holders.every(isStudHolder) &&
  Array.isArray((value as StudSlotRow).breedableHolders) &&
  (value as StudSlotRow).breedableHolders.every(isStudHolder) &&
  Array.isArray((value as StudSlotRow).missingMemberIds) &&
  (value as StudSlotRow).missingMemberIds.every((id) => typeof id === 'string') &&
  Array.isArray((value as StudSlotRow).unknownMemberIds) &&
  (value as StudSlotRow).unknownMemberIds.every((id) => typeof id === 'string');

/** 摘要能否与当前组目标比较：目标集合、修订、模式、图鉴版本必须全部一致。 */
export function isStudResourceComparable(
  resource: PublishedStudResource | null,
  target: StudTargetConfig,
  targetRevision: number,
  catalogVersion: string,
): boolean {
  return (
    resource != null &&
    resource.kind === 'stud' &&
    resource.targetId === studSlotSetIdOf(target) &&
    resource.targetRevision === targetRevision &&
    resource.mode === target.mode &&
    resource.catalogVersion === catalogVersion
  );
}

export function isStudMemberComparable(
  member: CollectionGroupMember,
  target: StudTargetConfig,
  targetRevision: number,
  catalogVersion: string,
): boolean {
  return isStudResourceComparable(member.studResource, target, targetRevision, catalogVersion);
}

export function buildStudCoverage(input: {
  target: StudTargetConfig;
  targetRevision: number;
  catalogVersion: string;
  members: readonly CollectionGroupMember[];
}): StudSlotRow[] {
  const rust = invokeOrThrow('BuildStudCoverage', [input]);
  if (Array.isArray(rust) && rust.every(isStudSlotRow)) return rust;
  throw new RocoBridgeError('BuildStudCoverage', 'invalid-result');
}

/** 三视图；查看者不可比较时前两项为 null（不是空数组）。 */
export function selectStudSharingViews(
  rows: StudSlotRow[],
  viewerAccountId: string,
  comparableMemberIds: readonly string[],
): StudSharingViews {
  const rust = invokeOrThrow('SelectStudSharingViews', [rows, viewerAccountId, comparableMemberIds]);
  const isViewRows = (value: unknown): boolean =>
    value === null || (Array.isArray(value) && value.every(isStudSlotRow));
  if (
    typeof rust === 'object' && rust !== null &&
    'missingForMe' in rust && 'mineForOthers' in rust && 'all' in rust
  ) {
    const views = rust as StudSharingViews;
    if (
      isViewRows(views.missingForMe) &&
      isViewRows(views.mineForOthers) &&
      Array.isArray(views.all) &&
      views.all.every(isStudSlotRow)
    ) {
      // 按 row.key 回绑原 rows 引用，保持对象同一性。
      const byKey = new Map<string, StudSlotRow>();
      for (const row of rows) byKey.set(row.key, row);
      const rebind = (list: StudSlotRow[] | null): StudSlotRow[] | null =>
        list === null ? null : list.map((row) => byKey.get(row.key) ?? row);
      return {
        missingForMe: rebind(views.missingForMe),
        mineForOthers: rebind(views.mineForOthers),
        all: views.all.map((row) => byKey.get(row.key) ?? row),
      };
    }
  }
  throw new RocoBridgeError('SelectStudSharingViews', 'invalid-result');
}

/** 目标槽位分组（按蛋组），供摘要展示。 */
export function groupRowsByGroupId(
  rows: readonly StudSlotRow[],
): Array<{ groupId: number; rows: StudSlotRow[] }> {
  const map = new Map<number, StudSlotRow[]>();
  for (const row of rows) {
    const list = map.get(row.groupId) ?? [];
    list.push(row);
    map.set(row.groupId, list);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a - b)
    .map(([groupId, list]) => ({ groupId, rows: list }));
}
