import { describe, expect, test } from 'vitest';
import type { NestPet } from '../domain/nestPlan';
import type { OwnedPet } from '../domain/types';
import type { HomePairNode } from './HomePairDiagram';
import { homeNodeOfNestPet, petCardOf } from './HomePairPets';

const owned = (over: Partial<OwnedPet> = {}): OwnedPet => ({
  gameId: 3001,
  name: '喵喵',
  gender: '母',
  nature: '胆小',
  voiceDb: 97,
  medalBody: '大块头',
  weightPercent: 60,
  heightPercent: 50,
  isShiny: false,
  account: '测试甲',
  ...over,
});

const nodeOf = (pet?: OwnedPet): HomePairNode => ({
  actorId: 'actor-1',
  name: '喵喵',
  gender: '母',
  academy: false,
  missing: false,
  pet,
});

const nestPet = (): NestPet => ({
  key: 'nest-1',
  gameId: 3001,
  name: '喵喵',
  account: '测试甲',
  gender: '母',
  nature: '胆小',
  voiceDb: 97,
  medalBody: '大块头',
  box: '盒子1 第1位',
});

describe('家园配窝卡异色标记接线（2026-12-26）', () => {
  test('petCardOf 映射真实个体的 isShiny', () => {
    expect(petCardOf(nodeOf(owned({ isShiny: true }))).isShiny).toBe(true);
    expect(petCardOf(nodeOf(owned({ isShiny: false }))).isShiny).toBe(false);
    expect(petCardOf(nodeOf()).isShiny).toBe(false);
  });

  test('homeNodeOfNestPet 命中真实背包个体时保留 isShiny；找不到个体不伪造', () => {
    const real = homeNodeOfNestPet(nestPet(), [owned({ isShiny: true })]);
    expect(real.pet?.isShiny).toBe(true);

    const fallback = homeNodeOfNestPet(nestPet(), []);
    expect(fallback.pet?.isShiny).toBe(false);
    expect(fallback.pet?.gameId).toBe(3001);
  });
});
