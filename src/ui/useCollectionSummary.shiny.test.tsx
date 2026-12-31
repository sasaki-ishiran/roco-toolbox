import { setNatureMode } from './coverageFilterStore';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { OwnedPet } from '../domain/types';
import { species as catalogSpecies } from '../data/catalog';
import { buildShinyMotherGroups } from '../domain/shinyCollection';
import {
  resetCollectionSummaryMemoForTest,
  useCollectionSummary,
} from './useCollectionSummary';

const state = vi.hoisted(() => ({
  owned: [] as OwnedPet[],
  all: [] as OwnedPet[],
}));

vi.mock('./useSnapshots', () => ({
  useSnapshots: () => ({ loaded: true }),
}));
vi.mock('./useOwnedPets', () => ({
  useOwnedPets: () => ({ owned: state.owned, all: state.all, accounts: ['A'] }),
}));

function makePet(
  gameId: number,
  name: string,
  gender: OwnedPet['gender'],
  isShiny: boolean,
  captureId: string,
): OwnedPet {
  return {
    gameId,
    name,
    gender,
    nature: '固执',
    voiceDb: 100,
    weightPercent: 100,
    medalBody: '大块头',
    isShiny,
    account: 'A',
    captureId,
  };
}

// 真实图鉴数据：3010 恶魔叮（本来的样子，no form）、3039 叮叮恶魔（同蛋链成体）、
// 3020 地鼠_枯水期的样子（has_shiny=true 的地区异色形态，合法异色）、3003 火花（普通，非异色）。
const mother = makePet(3010, '恶魔叮', '母', true, 'm-3010');
const adultMale = makePet(3039, '叮叮恶魔', '公', true, 's-3039');
const regionalShinyMale = makePet(3020, '地鼠（枯水期的样子）', '公', true, 's-3020');
const plainMother = makePet(3003, '火花', '母', false, 'm-3003');

describe('useCollectionSummary 的异色条件', () => {
  beforeEach(() => {
    resetCollectionSummaryMemoForTest();
    state.owned = [mother, adultMale, regionalShinyMale, plainMother];
    state.all = [...state.owned];
  });

  test('切回等值筛选复用覆盖度和配窝，更新背包必须重算', () => {
    const { result, rerender } = renderHook(() => useCollectionSummary());
    const first = result.current;
    act(() => setNatureMode('eight'));
    expect(result.current.stud).not.toBe(first.stud);
    act(() => setNatureMode('recommended'));
    expect(result.current.stud === first.stud).toBe(true);
    expect(result.current.coverageByAccount === first.coverageByAccount).toBe(true);
    expect(result.current.plans === first.plans).toBe(true);
    state.owned = [mother];
    rerender();
    expect(result.current.stud).not.toBe(first.stud);
    expect(result.current.plans).not.toBe(first.plans);
  });

  test('shinyOnly 保留各个合法异色形态（含地区形态），只排除普通个体', () => {
    const { result } = renderHook(() => useCollectionSummary({ shinyOnly: true }));
    expect(result.current.owned.map((pet) => pet.gameId)).toEqual([3010, 3039, 3020]);
    expect(result.current.allOwned?.map((pet) => pet.gameId)).toEqual([3010, 3039, 3020]);
    const motherIds = result.current.motherGroups.flatMap((group) =>
      group.memberIndexes.map((index) => result.current.owned[index]?.gameId),
    );
    expect(motherIds).toContain(3010);
    expect(motherIds).toContain(3020);
    expect(motherIds).not.toContain(3003);
    for (const plan of result.current.plans) {
      for (const pairing of plan.pairings) {
        expect([3010, 3039, 3020]).toContain(pairing.mother.gameId);
        expect([3010, 3039, 3020]).toContain(pairing.father.gameId);
      }
    }
  });

  test('不勾异色时维持原口径，四种个体都在；勾上后立刻切到合法异色集合', () => {
    const { result, rerender } = renderHook(
      ({ shinyOnly }: { shinyOnly: boolean }) => useCollectionSummary({ shinyOnly }),
      { initialProps: { shinyOnly: false } },
    );
    expect(result.current.owned).toHaveLength(4);
    expect(result.current.allOwned).toHaveLength(4);

    rerender({ shinyOnly: true });
    expect(result.current.owned.map((pet) => pet.gameId)).toEqual([3010, 3039, 3020]);
    expect(result.current.allOwned?.map((pet) => pet.gameId)).toEqual([3010, 3039, 3020]);

    rerender({ shinyOnly: false });
    expect(result.current.owned).toHaveLength(4);
  });

  test('异色母本清单按形态链分开保留：同一颗蛋的多个异色形态各自建档，普通不可异色物种不出现', () => {
    const { result, rerender } = renderHook(
      ({ shinyOnly }: { shinyOnly: boolean }) => useCollectionSummary({ shinyOnly }),
      { initialProps: { shinyOnly: false } },
    );
    const allIds = result.current.motherGroups.map((group) => group.eggGameId);
    expect(allIds).toContain(3001);
    expect(allIds).toContain(3020);

    rerender({ shinyOnly: true });
    const groups = result.current.motherGroups;
    const ids = groups.map((group) => group.eggGameId);
    // 与领域构建结果一致：按「蛋 + 进化链」分组，而非按蛋合并。
    const expected = buildShinyMotherGroups(catalogSpecies, result.current.owned, result.current.mode);
    expect(groups.map((group) => group.chainKey)).toEqual(expected.map((group) => group.chainKey));

    // 真实多形态蛋：同一颗蛋保留多个独立形态目标。
    expect(ids.filter((id) => id === 3330)).toHaveLength(2);
    // 加油蟹蛋（3659）有 3 个登记可异色的形态：原貌 + 两只海葵 + 单只海葵。
    expect(ids.filter((id) => id === 3659)).toHaveLength(3);
    expect(groups.filter((group) => group.eggGameId === 3330).map((group) => group.chainKey).sort()).toEqual([
      'egg:3330',
      'egg:3330#evolution_b16df6444efd',
    ]);

    // 已收集状态按形态链各自计算：恶魔叮（3010）的蛋已收，地鼠枯水期（3020）是公本不算已收集。
    expect(groups.find((group) => group.eggGameId === 3010)?.collected).toBe(true);
    expect(groups.find((group) => group.eggGameId === 3020)?.collected).toBe(false);
    expect(result.current.mother.total).toBe(groups.length);

    rerender({ shinyOnly: false });
    const restored = result.current.motherGroups.map((group) => group.eggGameId);
    expect(restored).toContain(3001);
    expect(restored).toContain(3020);
  });
});
