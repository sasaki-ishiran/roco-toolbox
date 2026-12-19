import { beforeEach, describe, expect, test } from 'vitest';
import type { AccountSnapshot } from '../domain/parseBackup';
import type { OwnedPet } from '../domain/types';
import { resetOwnedPetsMemoForTest, selectOwnedPets } from './useOwnedPets';

const makePet = (account: string, gameId: number): OwnedPet =>
  ({
    gameId,
    name: `精灵${gameId}`,
    gender: '母',
    nature: '开朗',
    voiceDb: 0,
    medalBody: '大块头',
    isShiny: false,
    account,
  }) as OwnedPet;

function makeSnapshot(accountName: string, gameId: number, pets: OwnedPet[]): AccountSnapshot {
  return {
    accountName,
    gameId,
    exportedAt: '2026-12-18T00:00:00.000Z',
    importedAt: '2026-12-18T00:00:00.000Z',
    pets,
    eggs: [],
  };
}

beforeEach(() => {
  resetOwnedPetsMemoForTest();
});

describe('useOwnedPets 同输入去重（selectOwnedPets）', () => {
  test('AC-5 同一 snapshots / excluded 返回同一引用，并且只计算一次', () => {
    const list = [makePet('账号甲', 1), makePet('账号甲', 2)];
    const snapshot = makeSnapshot('账号甲', 100, list);
    const snapshots = [snapshot];
    const excluded = new Set<string>();
    let petsReads = 0;
    Object.defineProperty(snapshot, 'pets', {
      configurable: true,
      get() {
        petsReads += 1;
        return list;
      },
    });

    const first = selectOwnedPets(snapshots, excluded);
    const second = selectOwnedPets(snapshots, excluded);

    expect(second).toBe(first);
    expect(second.owned).toBe(first.owned);
    expect(second.all).toBe(first.all);
    expect(second.accounts).toBe(first.accounts);
    expect(petsReads).toBe(1);
  });

  test('AC-5 排除集内容变化（或换了一个不同内容的 Set）后重新计算并更新结果', () => {
    const snapshotA = makeSnapshot('账号甲', 100, [makePet('账号甲', 1)]);
    const snapshotB = makeSnapshot('账号乙', 200, [makePet('账号乙', 2), makePet('账号乙', 3)]);
    const snapshots = [snapshotA, snapshotB];

    const all = selectOwnedPets(snapshots, new Set<string>());
    expect(all.owned).toHaveLength(3);
    expect(all.accounts).toEqual(['账号甲', '账号乙']);

    const onlyB = selectOwnedPets(snapshots, new Set(['账号甲']));
    expect(onlyB).not.toBe(all);
    expect(onlyB.owned).toHaveLength(2);
    expect(onlyB.owned.every((pet) => pet.account === '账号乙')).toBe(true);
    // all 始终给跨号补缺用，不随账号过滤变少
    expect(onlyB.all).toHaveLength(3);

    const onlyA = selectOwnedPets(snapshots, new Set(['账号乙']));
    expect(onlyA).not.toBe(onlyB);
    expect(onlyA.owned).toHaveLength(1);
    expect(onlyA.owned[0].account).toBe('账号甲');
  });

  test('AC-5 排除集内容相同但 Set 引用不同时复用结果；snapshots 变化后重新计算', () => {
    const snapshotA = makeSnapshot('账号甲', 100, [makePet('账号甲', 1)]);
    const snapshotB = makeSnapshot('账号乙', 200, [makePet('账号乙', 2)]);
    const snapshots = [snapshotA, snapshotB];

    const first = selectOwnedPets(snapshots, new Set(['账号甲']));
    const sameContent = selectOwnedPets(snapshots, new Set(['账号甲']));
    expect(sameContent).toBe(first);

    const replacedSnapshot = makeSnapshot('账号甲', 100, [
      makePet('账号甲', 1),
      makePet('账号甲', 9),
    ]);
    const nextSnapshots = [replacedSnapshot, snapshotB];
    const changed = selectOwnedPets(nextSnapshots, new Set(['账号甲']));
    expect(changed).not.toBe(first);
    expect(changed.owned).toHaveLength(1);
    expect(changed.all).toHaveLength(3);
  });
});
