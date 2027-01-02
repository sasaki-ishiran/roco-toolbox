import { describe, expect, test } from 'vitest';
import type { SpeciesEntry } from './types';
import { groupSpeciesFamilies } from './speciesFamily';

const species = (key: string, gameId: number, extra: Partial<SpeciesEntry> = {}): SpeciesEntry => ({
  key,
  gameId,
  name: key,
  number: String(gameId),
  eggGroups: [],
  ...extra,
});

const keysOf = (families: SpeciesEntry[][]): string[][] => families.map((family) => family.map((entry) => entry.key));

describe('speciesFamily.groupSpeciesFamilies（迁移后经 Rust 桥）', () => {
  test('空图鉴返回空家族列表', () => {
    expect(groupSpeciesFamilies([])).toEqual([]);
  });

  test('单条图鉴独立成族，保持原对象内容', () => {
    const only = species('solo', 1, { evolutionId: 'evo-solo', eggGameId: null });
    expect(groupSpeciesFamilies([only])).toEqual([[only]]);
  });

  test('同 evolutionId 的不同形态合并成一条进化链', () => {
    const list = [
      species('a1', 10, { evolutionId: 'evo-a', eggGameId: 10 }),
      species('b1', 20, { evolutionId: 'evo-b', eggGameId: 20 }),
      species('a2', 11, { evolutionId: 'evo-a', eggGameId: 10 }),
      species('a3', 12, { evolutionId: 'evo-a', eggGameId: 10 }),
    ];
    expect(keysOf(groupSpeciesFamilies(list))).toEqual([['a1', 'a2', 'a3'], ['b1']]);
  });

  test('共享 eggGameId 但不同 evolutionId 的分支形态归入同一蛋家族', () => {
    const list = [
      species('branch-1', 101, { evolutionId: 'branch-shell-a', eggGameId: 100 }),
      species('branch-2', 102, { evolutionId: 'branch-shell-b', eggGameId: 100 }),
      species('branch-3', 103, { evolutionId: 'branch-crab-both', eggGameId: 100 }),
    ];
    expect(keysOf(groupSpeciesFamilies(list))).toEqual([['branch-1', 'branch-2', 'branch-3']]);
  });

  test('eggGameId 指向后出现的产蛋物种时仍与它合并（并传递合并进化链）', () => {
    const list = [
      species('evo-la', 201, { evolutionId: 'lead-evo', eggGameId: null }),
      species('child', 202, { evolutionId: 'lead-evo', eggGameId: 301 }),
      species('producer', 301, { eggGameId: 301 }),
      species('lonely', 401, { evolutionId: 'solo-evo' }),
    ];
    expect(keysOf(groupSpeciesFamilies(list))).toEqual([['evo-la', 'child', 'producer'], ['lonely']]);
  });

  test('交错出现的多个家族按图鉴首次出现顺序输出，成员保持图鉴顺序', () => {
    const list = [
      species('x1', 1, { evolutionId: 'x', eggGameId: 1 }),
      species('y1', 2, { evolutionId: 'y', eggGameId: 2 }),
      species('x2', 3, { evolutionId: 'x', eggGameId: 1 }),
      species('z1', 4, { evolutionId: 'z', eggGameId: 4 }),
      species('y2', 5, { evolutionId: 'y', eggGameId: 2 }),
    ];
    expect(keysOf(groupSpeciesFamilies(list))).toEqual([['x1', 'x2'], ['y1', 'y2'], ['z1']]);
  });

  test('evolutionId 为空的条目不会仅因空值被串在一起', () => {
    const list = [
      species('empty-1', 1, { evolutionId: '', eggGameId: 1 }),
      species('empty-2', 2, { evolutionId: '', eggGameId: 2 }),
      species('none-1', 3, { eggGameId: 3 }),
      species('none-2', 4, { eggGameId: 4 }),
    ];
    expect(keysOf(groupSpeciesFamilies(list))).toEqual([['empty-1'], ['empty-2'], ['none-1'], ['none-2']]);
  });

  test('eggGameId 缺失/null 不参与合并；重复 gameId 取首次出现的物种作为合并目标', () => {
    const list = [
      species('first', 7, { eggGameId: null }),
      species('duplicate', 7, { eggGameId: 7 }),
      species('no-egg', 8),
    ];
    expect(keysOf(groupSpeciesFamilies(list))).toEqual([['first', 'duplicate'], ['no-egg']]);
  });

  test('eggGameId 为 0 仍按 != null 语义参与合并', () => {
    const list = [
      species('zero-producer', 0),
      species('zero-egg', 9, { eggGameId: 0 }),
    ];
    expect(keysOf(groupSpeciesFamilies(list))).toEqual([['zero-producer', 'zero-egg']]);
  });
});
