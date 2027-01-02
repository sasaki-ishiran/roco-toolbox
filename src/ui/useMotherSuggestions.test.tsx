import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { species } from '../data/catalog';
import { eggNatures } from '../domain/recommendedNatures';
import type * as MotherNestModule from '../domain/motherNest';
import type { OwnedPet } from '../domain/types';
import { setTargetGrade } from './coverageFilterStore';
import { setTargetMode } from './targetModeStore';
import { useMotherSuggestions } from './useMotherSuggestions';

const builderCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock('../domain/motherNest', async (importOriginal) => {
  const actual = await importOriginal<typeof MotherNestModule>();
  return {
    ...actual,
    buildMotherNestSuggestions: (...args: Parameters<typeof actual.buildMotherNestSuggestions>) => {
      builderCalls.count += 1;
      return actual.buildMotherNestSuggestions(...args);
    },
  };
});

const NATURE = eggNatures(species, 3001, {})[0] ?? '固执';

const pet = (
  gender: '公' | '母',
  account: string,
  overrides: Partial<OwnedPet> = {},
): OwnedPet => ({
  gameId: 3001,
  name: '喵喵',
  gender,
  nature: NATURE,
  voiceDb: 100,
  medalBody: '大块头',
  account,
  isShiny: false,
  ...overrides,
});

beforeEach(() => {
  builderCalls.count = 0;
  setTargetMode('perfect');
  setTargetGrade('大婉');
});

describe('母本建议的账号范围', () => {
  test('单选一个号时，仍用全部账号算跨号传蛋（2026-11-24 用户口径）', () => {
    // 甲只有公，乙有这只蛋的母 + 公：单选甲时仍然要看到「乙 → 甲」的 30% 线，
    // 否则母本页会说「本号、跨号都无法配对」，其他号明明能补。
    const allOwned = [pet('公', '甲'), pet('母', '乙'), pet('公', '乙')];
    const selected = ['甲'];
    const summary = {
      owned: allOwned.filter((item) => item.account === '甲'),
      allOwned,
      mode: 'perfect' as const,
      coverageByAccount: new Map(),
      plans: [],
    };

    const { result } = renderHook(() => useMotherSuggestions(summary, selected));

    // 只把选中号作为「目标号」返回，其他号只作为来源
    expect([...result.current.suggestions.keys()]).toEqual(['甲']);
    const task = result.current.suggestions
      .get('甲')!
      .tasks.find((item) => item.eggGameId === 3001);
    expect(task?.sourceAccount).toBe('乙');
    expect(task?.chance).toBeCloseTo(0.3);
  });

  test('已按共享档位判为收集的蛋，不再被推成跨号缺口', () => {
    // 共享档位换成「小婉」：甲这只小不点 +100 的母本就算已收集。
    // 判定与配窝读同一档，不应再把已经算收集的蛋推成缺口。
    setTargetGrade('小婉');
    const allOwned = [
      pet('母', '甲', { medalBody: '小不点' }),
      pet('母', '乙'),
      pet('公', '乙'),
    ];
    const summary = {
      owned: allOwned.filter((item) => item.account === '甲'),
      allOwned,
      mode: 'perfect' as const,
      coverageByAccount: new Map(),
      plans: [],
    };

    const { result } = renderHook(() => useMotherSuggestions(summary, ['甲']));
    expect(
      result.current.suggestions
        .get('甲')!
        .tasks.find((item) => item.eggGameId === 3001),
    ).toBeUndefined();
  });

  test('enabled=false 不算母本建议，首次开启只算一次，关闭后不重算', () => {
    const allOwned = [pet('公', '甲'), pet('母', '乙'), pet('公', '乙')];
    const summary = {
      owned: allOwned.filter((item) => item.account === '甲'),
      allOwned,
      mode: 'perfect' as const,
      coverageByAccount: new Map(),
      plans: [],
    };

    const { result, rerender } = renderHook(
      ({ enabled }) => useMotherSuggestions(summary, ['甲'], { enabled }),
      { initialProps: { enabled: false } },
    );
    expect(builderCalls.count).toBe(0);
    expect(result.current.suggestions.size).toBe(0);

    rerender({ enabled: true });
    expect(builderCalls.count).toBe(1);
    expect(
      result.current.suggestions.get('甲')!.tasks.find((item) => item.eggGameId === 3001)?.sourceAccount,
    ).toBe('乙');

    rerender({ enabled: true });
    expect(builderCalls.count).toBe(1);
    expect(result.current.suggestions.size).toBe(1);

    rerender({ enabled: false });
    expect(builderCalls.count).toBe(1);
    expect(result.current.suggestions.size).toBe(0);
  });

  test('停用全部账号（空数组）返回空 Map，未传 selectedAccounts 才按全选', () => {
    const allOwned = [pet('公', '甲'), pet('母', '乙'), pet('公', '乙')];
    const summary = {
      owned: allOwned,
      allOwned,
      mode: 'perfect' as const,
      coverageByAccount: new Map(),
      plans: [],
    };

    const { result: none } = renderHook(() => useMotherSuggestions(summary, []));
    expect(none.current.suggestions.size).toBe(0);
    expect(builderCalls.count).toBe(0);

    const { result: all } = renderHook(() => useMotherSuggestions(summary, undefined));
    expect([...all.current.suggestions.keys()].sort()).toEqual(['乙', '甲'].sort());
    expect(builderCalls.count).toBe(1);
  });
});
