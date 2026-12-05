import { describe, expect, test } from 'vitest';
import { pendingMothersForStuds } from './pendingMothers';
import type { OwnedPet, SpeciesEntry } from './types';

const speciesEntry = (
  gameId: number,
  name: string,
  eggGroups: number[],
  extra: Partial<SpeciesEntry> = {},
): SpeciesEntry => ({
  key: `pet_${gameId}`,
  gameId,
  name,
  number: String(gameId).padStart(3, '0'),
  eggGroups,
  eggGameId: gameId,
  ...extra,
});

const pet = (
  gameId: number,
  name: string,
  account: string,
  over: Partial<OwnedPet> = {},
): OwnedPet => ({
  gameId,
  name,
  gender: '母',
  nature: '固执',
  voiceDb: 100,
  medalBody: '大块头',
  heightPercent: 100,
  isShiny: false,
  account,
  ...over,
});

const EGGS = [speciesEntry(100, '甲蛋', [2]), speciesEntry(200, '乙蛋', [2, 4]), speciesEntry(300, '丙蛋', [4])];
const STUD = speciesEntry(900, '种公', [2], { eggGameId: 905 });
const allSpecies = [...EGGS, STUD];
const speciesByGameId = new Map(allSpecies.map((entry) => [entry.gameId, entry]));

const run = (input: Parameters<typeof pendingMothersForStuds>[0]) => pendingMothersForStuds(input);

describe('待补母本（当前号 → 别的号）', () => {
  test('当前号手上有的母本，传给缺这颗蛋的别的号；没人缺就不列', () => {
    const result = run({
      studGameIds: [900],
      currentAccount: '测试甲',
      currentPets: [pet(100, '甲母', '测试甲')],
      // 云舟缺甲蛋（只有乙蛋母本），昭昭已经有甲蛋母本
      allPets: [pet(100, '甲母', '测试甲'), pet(200, '乙母', '云舟'), pet(100, '昭昭甲母', '昭昭')],
      speciesByGameId,
    });
    expect(result.map((item) => item.pet.name)).toEqual(['甲母']);
    expect(result[0].targets).toEqual(['云舟']);
  });

  test('别的号都有这颗蛋母本时，不列（没有要补的人）', () => {
    expect(
      run({
        studGameIds: [900],
        currentAccount: '测试甲',
        currentPets: [pet(100, '甲母', '测试甲')],
        allPets: [pet(100, '甲母', '测试甲'), pet(100, '云舟甲母', '云舟'), pet(100, '昭昭甲母', '昭昭')],
        speciesByGameId,
      }),
    ).toEqual([]);
  });

  test('当前号没有这颗蛋的母本 → 不能传，不列', () => {
    expect(
      run({
        studGameIds: [900],
        currentAccount: '测试甲',
        currentPets: [pet(200, '乙母', '测试甲')],
        allPets: [pet(200, '乙母', '测试甲')],
        speciesByGameId,
      }),
    ).toEqual([]);
  });

  test('不能配上方种公的母本（蛋组无交集 / 不是母）不列', () => {
    expect(
      run({
        studGameIds: [900],
        currentAccount: '测试甲',
        currentPets: [pet(300, '丙母', '测试甲'), pet(100, '甲公', '测试甲', { gender: '公' })],
        allPets: [],
        speciesByGameId,
      }),
    ).toEqual([]);
  });

  test('子代声音达不到当前配窝卡水平时不列', () => {
    const low = pet(100, '甲母', '测试甲', { voiceDb: 97 });
    const base = {
      studGameIds: [900],
      studVoiceDbs: [100],
      currentAccount: '测试甲',
      currentPets: [low],
      allPets: [low, pet(200, '乙母', '云舟')],
      speciesByGameId,
    };
    expect(run({ ...base, targetVoiceDb: 100 })).toEqual([]);
    expect(run({ ...base, targetVoiceDb: 98 }).map((item) => item.pet.name)).toEqual(['甲母']);
  });

  test('子代体型与当前母本不一致时不列', () => {
    const small = pet(100, '小甲母', '测试甲', { medalBody: '', heightPercent: 0 });
    const base = {
      studGameIds: [900],
      currentAccount: '测试甲',
      currentPets: [small],
      allPets: [small, pet(200, '乙母', '云舟')],
      speciesByGameId,
    };
    expect(run({ ...base, targetBody: '大块头' })).toEqual([]);
    expect(run({ ...base, targetBody: '小不点' }).map((item) => item.pet.name)).toEqual(['小甲母']);
  });

  test('母本性格不是该蛋的推荐性格时不列', () => {
    const eggWithNatures = speciesEntry(100, '甲蛋', [2], { eggRecommendedNatures: ['固执'] });
    const map = new Map([
      [100, eggWithNatures],
      [900, STUD],
    ]);
    // 胆小不是推荐性格 → 不列
    const off = pet(100, '甲母', '测试甲', { nature: '胆小' });
    expect(run({ studGameIds: [900], currentAccount: '测试甲', currentPets: [off], allPets: [off, pet(200, '乙母', '云舟')], speciesByGameId: map })).toEqual([]);
    // 固执是推荐性格 → 列
    const good = pet(100, '甲母', '测试甲', { nature: '固执' });
    expect(
      run({ studGameIds: [900], currentAccount: '测试甲', currentPets: [good], allPets: [good, pet(200, '乙母', '云舟')], speciesByGameId: map }).map(
        (item) => item.pet.name,
      ),
    ).toEqual(['甲母']);
  });

  test('种公性格也必须在推荐性格里；公母不同但都推荐才算数', () => {
    const eggWithNatures = speciesEntry(100, '甲蛋', [2], { eggRecommendedNatures: ['固执', '开朗'] });
    const map = new Map([
      [100, eggWithNatures],
      [900, STUD],
    ]);
    const mother = pet(100, '甲母', '测试甲', { nature: '固执' });
    const other = pet(200, '乙母', '云舟');
    const base = {
      studGameIds: [900],
      currentAccount: '测试甲',
      currentPets: [mother],
      allPets: [mother, other],
      speciesByGameId: map,
    };
    // 公性格「胆小」不在这颗蛋的推荐里 → 不列
    expect(run({ ...base, studNatures: ['胆小'] })).toEqual([]);
    // 公性格「开朗」（推荐，与母本「固执」不同）→ 列
    expect(run({ ...base, studNatures: ['开朗'] }).map((item) => item.pet.name)).toEqual(['甲母']);
  });

  test('种公查不到图鉴 / 没有可孵蛋组时返回空', () => {
    expect(
      run({
        studGameIds: [12345],
        currentAccount: '测试甲',
        currentPets: [pet(100, '甲母', '测试甲')],
        allPets: [pet(100, '甲母', '测试甲')],
        speciesByGameId,
      }),
    ).toEqual([]);
  });
});
