import { checkBridges } from './check-bridges.mjs';
const species = [{ key: 'a', gameId: 201, name: '水蓝蓝', number: '201', eggGameId: 201,
  eggGroups: [3, 6], maleCapable: true, stage: 1, recommendedNatures: ['固执'] }];
const mother = { gameId: 201, account: '甲', gender: '母', nature: '固执', name: '水蓝蓝',
  isShiny: false, voiceDb: 100, medalBody: '大块头' };
const father = { ...mother, gender: '公' };
const time = '2026-12-19T12:00:00.000Z';
const snap = { gameId: 12, accountKey: 'uid:12', accountName: '甲', eggs: [],
  exportedAt: time, importedAt: time, pets: [mother, { ...father, nature: '开朗' }, father] };
const snapshots = [snap];
const criteria = { eggGameId: 201, nature: '固执', gender: '公', body: '大块头', voice: '+100' };
const stud = { ...criteria, eggGameId: -3 };
const target = { kind: 'stud', groupId: 3, nature: '固执', body: '大块头', voice: '+100' };
const bad = { ...target, nature: '胆小' };
const line = { eggGameId: 201, grade: '大婉', natures: ['固执'] };
const lines = new Map([[201, new Map([['大婉', new Set(['固执'])]])]]);
const index = { eggGroupsByGameId: new Map([[201, [3, 6]]]), maleCapableByGameId: new Map([[201, true]]),
  eggsByGroup: new Map([[3, [201]], [6, [201]]]) };
const demandCases = demand => [[[], demand, species], [snapshots, demand, species],
  [[{ ...snap, pets: [mother] }], demand, species]];
const projectMatches = op => (api, accounts, ...args) => {
  const value = api[op](accounts, ...args);
  const refs = [];
  for (const option of Array.isArray(value) ? value : [value]) {
    for (const match of [option?.motherPet, option?.malePet, option?.snapshot && option].filter(Boolean)) {
      refs.push([accounts.indexOf(match.snapshot), accounts.flatMap(s => s.pets).indexOf(match.pet)]);
    }
  }
  return { value, refs };
};
await checkBridges('batch11e', {
  'domain/productionLines': {
    buildProductionLines: [[{ snapshots: [], species, mode: 'perfect' }], [{ snapshots, species, mode: 'perfect' }]],
    lineSuppliesTarget: [[line, bad, index], [line, target, index]],
    linesSupplyTarget: [[[], target, index], [[line], target, index]],
    linesIndexSuppliesEgg: [[lines, 201, bad], [lines, 201, target]],
    linesIndexSuppliesTarget: [[new Map(), target, index], [lines, target, index]],
  },
  'domain/demandCriteria': {
    petMatchesDemand: [[mother, criteria, new Map([[201, 201]])], [father, criteria, new Map([[201, 201]])]],
    eggMapOf: [[[]], [[...species, { ...species[0], gameId: 101 }]]],
    findMatchingPet: demandCases(criteria),
    pairOptionsForEgg: [...demandCases(criteria), [snapshots, criteria, species, 1, true]],
    findBreedableSupply: demandCases(criteria),
    studHatchOptions: demandCases(stud), findStudBreedableSupply: demandCases(stud),
  },
}, {
  eggMapOf: (api, items) => [...api.eggMapOf(items).entries()],
  ...Object.fromEntries(['findMatchingPet', 'pairOptionsForEgg', 'findBreedableSupply',
    'studHatchOptions', 'findStudBreedableSupply'].map(op => [op, projectMatches(op)])),
});
