import { describe, expect, test } from 'vitest';
import type { BattleTarget } from '../collector/battleTargetStore';
import type { LiveNearbyPet, SeasonEncounter } from '../collector/captureProgress';
import {
  encounterHitsUnifiedTarget,
  hasUnifiedTarget,
  nearbyPetHitsUnifiedTarget,
} from './unifiedTarget';

const target = (overrides: Partial<BattleTarget> = {}): BattleTarget => ({
  natures: [], gender: '', voices: [], bodies: [], mode: 'any', ...overrides,
});

const pet = (overrides: Partial<LiveNearbyPet> = {}): LiveNearbyPet => ({
  key: 'p1', cfgId: 10000, petId: 3002, name: '护主犬', level: 37, voiceDb: 100,
  weightPct: 50, kinds: [], rare: true, alertReason: null, distanceM: null,
  ...overrides,
});

const encounter: SeasonEncounter = {
  guardName: '奇妙的记忆', rewardPetId: 3002, rewardName: '护主犬', level: 42,
  natureId: 1, natureConfirmed: true, nature: '大胆', gender: '母',
  height: 150, weight: 50000, heightPct: 88, weightPct: 92,
  bodyKinds: ['big'], voiceDb: -13, kinds: ['exotic'],
};

describe('统一提醒目标（二期）', () => {
  test('两组都空 = 没有设置提醒目标', () => {
    expect(hasUnifiedTarget([], target())).toBe(false);
    expect(nearbyPetHitsUnifiedTarget(pet(), [], target())).toBe(false);
    expect(encounterHitsUnifiedTarget(encounter, [], target())).toBe(false);
  });

  test('只设精灵名单：跑图精灵与奇遇守卫按同一 gameId 判定', () => {
    expect(nearbyPetHitsUnifiedTarget(pet(), [3002], target())).toBe(true);
    expect(nearbyPetHitsUnifiedTarget(pet({ petId: 3001 }), [3002], target())).toBe(false);
    expect(nearbyPetHitsUnifiedTarget(pet({ petId: null }), [3002], target())).toBe(false);
    expect(encounterHitsUnifiedTarget(encounter, [3002], target())).toBe(true);
    expect(encounterHitsUnifiedTarget(encounter, [3001], target())).toBe(false);
    expect(encounterHitsUnifiedTarget({ ...encounter, rewardPetId: null }, [3002], target())).toBe(false);
  });

  test('只设属性条件：老战斗目标的性格/性别/声音/体型同时作用于跑图精灵与奇遇', () => {
    const brave = target({ natures: ['大胆'] });
    expect(nearbyPetHitsUnifiedTarget(pet({ nature: '大胆' }), [], brave)).toBe(true);
    expect(nearbyPetHitsUnifiedTarget(pet({ nature: '固执' }), [], brave)).toBe(false);
    expect(encounterHitsUnifiedTarget(encounter, [], brave)).toBe(true);

    const negativeVoice = target({ voices: ['-100'] });
    expect(nearbyPetHitsUnifiedTarget(pet({ voiceDb: -100 }), [], negativeVoice)).toBe(true);
    expect(nearbyPetHitsUnifiedTarget(pet({ voiceDb: -13 }), [], negativeVoice)).toBe(false);
    expect(encounterHitsUnifiedTarget({ ...encounter, voiceDb: -100 }, [], negativeVoice)).toBe(true);

    const big = target({ bodies: ['big'] });
    expect(nearbyPetHitsUnifiedTarget(pet({ kinds: ['big'] }), [], big)).toBe(true);
    expect(nearbyPetHitsUnifiedTarget(pet({ kinds: ['small'] }), [], big)).toBe(false);
    expect(encounterHitsUnifiedTarget(encounter, [], big)).toBe(true);
  });

  test('两组都设：名单与属性需同时命中（名单负责哪几只，属性负责什么样的个体）', () => {
    const braveFemale = target({ natures: ['大胆'], gender: '母', mode: 'all' });
    expect(nearbyPetHitsUnifiedTarget(
      pet({ petId: 3002, nature: '大胆', gender: '母' }), [3002], braveFemale,
    )).toBe(true);
    expect(nearbyPetHitsUnifiedTarget(
      pet({ petId: 3002, nature: '大胆', gender: '公' }), [3002], braveFemale,
    )).toBe(false);
    expect(nearbyPetHitsUnifiedTarget(
      pet({ petId: 3001, nature: '大胆', gender: '母' }), [3002], braveFemale,
    )).toBe(false);
    expect(encounterHitsUnifiedTarget(encounter, [3002], braveFemale)).toBe(true);
    expect(encounterHitsUnifiedTarget(encounter, [3002], target({ natures: ['固执'] }))).toBe(false);
    expect(encounterHitsUnifiedTarget(encounter, [3001], braveFemale)).toBe(false);
  });

  test('维度间 any/all 沿用 battleTargetStore 口径', () => {
    const any = target({ natures: ['固执'], gender: '母', mode: 'any' });
    const all = target({ natures: ['固执'], gender: '母', mode: 'all' });
    expect(encounterHitsUnifiedTarget(encounter, [], any)).toBe(true);
    expect(encounterHitsUnifiedTarget(encounter, [], all)).toBe(false);
  });
});
