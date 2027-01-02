import { checkBridges } from './check-bridges.mjs';
const pet = { gameId: 3001, account: '甲', name: '喵喵', gender: '公', nature: '踏实',
  voiceDb: 50, medalBody: '', isShiny: true };
const pets = [{ ...pet, gameId: 3002 }, pet, { ...pet, gender: '母' }, { ...pet, form: '首领形态' }];
const sp = { key: 'pet_000001', gameId: 3001, name: '喵喵', number: '001',
  eggGameId: 3001, eggGroups: [6, 2], hasShiny: true, evolutionId: '苗' };
const byId = new Map([[3001, sp]]);
const a = { voiceDb: -97, weightPercent: 4 }, b = { voiceDb: 100, weightPercent: 100 };
const entries = api => ['pet_000001', 'pet_000715'].map(key => api.POKEDEX_ENTRIES.find(e => e.key === key));
const refs = (source, result) => result.map(item => source.indexOf(item));
await checkBridges('batch11c', {
  'domain/pokedex': {
    ownedCountsByEntry: [[[]], [pets]], ownedPetsForEntry: [[[]], [pets]],
    ownedPetsForEvolutionChain: [[[]], [pets]],
    filterPokedex: [['unowned', 1], ['owned', 1], ['owned', 0]],
    sortPokedex: [[false], [true]],
    formatGenderRatio: [[{ male: 1, female: 1 }], [{ male: 1, female: 3 }], [null]],
  },
  'domain/shinyCollection': {
    evaluateShinyPair: [[a, b], [b, b]], nextShinyGeneration: [[a, b], [b, b], [{ voiceDb: -98 }, a]],
    shinyMalesByEggGroup: [[[], []], [[sp], pets]],
  },
  'domain/shinyIdentity': {
    shinyLineageKey: [[undefined], [sp], [{ ...sp, evolutionId: undefined }]],
    shinyLineageOfPet: [[pet, new Map()], [pet, byId]],
    isTrueShinyPet: [[{ ...pet, isShiny: false }, byId], [pet, byId], [pet, new Map([[3001, { form: '首领形态' }]])]],
  },
}, {
  ownedCountsByEntry: (api, owned) => [...api.ownedCountsByEntry(entries(api), owned).entries()],
  ownedPetsForEntry: (api, owned) => refs(owned, api.ownedPetsForEntry(entries(api)[0], owned)),
  ownedPetsForEvolutionChain: (api, owned) => refs(owned, api.ownedPetsForEvolutionChain(entries(api)[0], owned, entries(api))),
  filterPokedex(api, owned, count) {
    const list = entries(api);
    return refs(list, api.filterPokedex(list, { ...api.DEFAULT_POKEDEX_FILTERS, owned }, () => count));
  },
  sortPokedex(api, populated) {
    const list = populated ? entries(api).reverse() : [];
    return refs(list, api.sortPokedex(list, 'number', 'asc'));
  },
  shinyMalesByEggGroup: (api, species, owned) => [...api.shinyMalesByEggGroup(species, owned).entries()]
    .map(([group, members]) => [group, refs(owned, members)]),
}, {
  migrated: ['domain/shinyCollection', 'domain/shinyIdentity'],
});
