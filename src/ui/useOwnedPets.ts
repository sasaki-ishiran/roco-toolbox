import { useMemo } from 'react';
import type { AccountSnapshot } from '../domain/parseBackup';
import type { OwnedPet } from '../domain/types';
import { useSnapshots } from './useSnapshots';
import { filterByAccounts, useAccountFilter } from './accountFilterStore';
import { sortAccountNames } from './accountOrder';

/**
 * 账号的显示名。重名时补 UID 后缀：
 * 账号身份是游戏 UID，两个同名但不同 UID 的真实账号是**两个账号**，
 * 直接显示同一个名字会让它们在界面上被当成一个（筛选也分不开）。
 */
export const labelerFor =
  (snapshots: AccountSnapshot[]) =>
  (snapshot: AccountSnapshot): string => {
    const sameName = snapshots.filter((item) => item.accountName === snapshot.accountName).length;
    return sameName > 1 ? `${snapshot.accountName}(${snapshot.gameId})` : snapshot.accountName;
  };

export interface OwnedPetsResult {
  owned: OwnedPet[];
  accounts: string[];
  all: OwnedPet[];
}

let lastSnapshots: AccountSnapshot[] | null = null;
let lastExcluded: ReadonlySet<string> | null = null;
let lastResult: OwnedPetsResult | null = null;

function sameExcluded(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
}

/**
 * 纯计算 + 模块级 last-input 缓存：同一 (snapshots, excluded) 只算一次并返回同一引用。
 * 精灵背包页至少 3 个调用方（Collection / AccountFilterBar / MyPets）共享这一份，
 * 切账号时不再各自 flatMap + filter 整份全量列表。
 * 输入变化（snapshots 引用变了，或排除集内容变了）就重算，不会读到旧数据。
 */
export function selectOwnedPets(
  snapshots: AccountSnapshot[],
  excluded: ReadonlySet<string>,
): OwnedPetsResult {
  if (
    lastResult &&
    snapshots === lastSnapshots &&
    lastExcluded &&
    sameExcluded(lastExcluded, excluded)
  ) {
    return lastResult;
  }
  const labelOf = labelerFor(snapshots);
  // 账号按数字排序（2026-11-20 用户口径）：看板 / 收集 / 覆盖度 / 我的精灵共用这一份，
  // 不再各自按导入顺序排。
  const accounts = sortAccountNames([...new Set(snapshots.map(labelOf))]);
  // 精灵上的 account 就是显示名（领域层按它聚账号：配窝不能跨账号配对）
  const all = snapshots.flatMap((snapshot) => {
    const label = labelOf(snapshot);
    return snapshot.pets.map((pet) => (pet.account === label ? pet : { ...pet, account: label }));
  });
  // `all` 给种公阵列的跨号补缺用（要找被筛掉的号）；其余页面继续用筛过的 owned
  const result: OwnedPetsResult = { owned: filterByAccounts(all, excluded), accounts, all };
  lastSnapshots = snapshots;
  lastExcluded = excluded;
  lastResult = result;
  return result;
}

/** 单测隔离用：清掉模块级 last-input 缓存。 */
export function resetOwnedPetsMemoForTest(): void {
  lastSnapshots = null;
  lastExcluded = null;
  lastResult = null;
}

/**
 * 本机全部账号的精灵，并**按账号筛选**（看板 / 覆盖度 / 换什么共用）。
 * 三个页面的数字都从这里出，账号一改就一起改，不会出现「这页筛了那页没筛」。
 */
export function useOwnedPets(): OwnedPetsResult {
  const { snapshots } = useSnapshots();
  const { excluded } = useAccountFilter();

  return useMemo(() => selectOwnedPets(snapshots, excluded), [snapshots, excluded]);
}
