import { checkBridges } from './check-bridges.mjs';
const stats = { hp: 86, atk: 102, def: 68, spa: 111, spd: 100, spe: 100 };
const species = [{ key: 'x', name: '甲', number: '001', gameId: 1, stage: 1, eggGameId: 1,
  maleCapable: true, eggGroups: [9, 2], recommendedNatures: ['固执', '沉默'] }];
const entries = [[undefined], [species[0]], [{ ...species[0], recommendedNatures: [], stats }]];
const wish = { suggested: { gameId: 1, displayName: '甲' }, natureName: '固执', grade: '大婉',
  fillGroups: [2], groupLabels: ['巨灵组'] };
const none = { groupCount: 0, passedGroups: 0 }, all = { groupCount: 2, passedGroups: 2 };
const base = { ownedEggGameIds: new Set(), maleCapableGameIds: new Set([1]), owned: [],
  eggGroupNames: { 2: '巨灵组', 9: '拟人组' }, mode: 'perfect', species };
const coverage = cells => ({ cells, total: cells.length, covered: 0, groupSummary: [], ...none });
const cells = [2, 9].map(groupId => ({ groupId, natureId: 1, natureName: '固执', grade: '大婉', state: 'empty' }));
await checkBridges('batch11a', {
  'domain/studRecommendations': {
    fallbackNature: [[stats], [{ ...stats, atk: 200 }], [{ ...stats, spe: 220 }]],
    recommendedNaturesForSpecies: entries, swappableNaturesForSpecies: entries.map(args => [...args]),
  },
  'domain/recommendedNatures': {
    defaultEggNatures: [[[], 1], [species, 1]],
    eggNatures: [[[], 1], [species, 1, { 1: ['开朗'] }], [species, 1, { 1: [] }]],
  },
  'domain/suggestions': {
    computeStudRecommendations: [[[]], [[wish, { ...wish, fillGroups: [9], groupLabels: ['拟人组'] }, wish]]],
    emptyRecommendationsNote: [[none], [all]],
    studEmptyNote: [[{ hasData: false, stud: none }], [{ hasData: true, stud: all }], [{ hasData: true, stud: none }]],
    findUncataloguedCount: [[[], new Set()], [[1, 2, 2], new Set([1])]],
  },
  'domain/swapPlan': { rankSwapWishes: [[{ ...base, coverage: coverage([]) }], [{ ...base, coverage: coverage(cells) }]] },
}, {}, { migrated: ['domain/suggestions'] });
