import { checkBridges } from './check-bridges.mjs';
const time = '2026-12-19T12:00:00.000Z';
const pet = { account: '甲', gameId: 3810, name: '甲兽', gender: '母', nature: '固执',
  voiceDb: 100, medalBody: '大块头', isShiny: false };
const snapshot = { accountName: '甲', gameId: 151910, accountKey: 'uid:151910',
  exportedAt: time, importedAt: time, pets: [pet], eggs: [] };
const account = { accountName: '甲', accountKey: snapshot.accountKey, sourceExportedAt: time };
const empty = { accounts: [], catalogVersion: 'v1', criteriaId: 'perfect' };
const resource = { ...empty, accounts: [{ ...account, eggGameIds: [3810], lines: [] }] };
const slot = { groupId: 2, grade: '大婉', nature: '固执', natureName: '固执' };
const studs = { ...empty, accounts: [{ ...account, covered: [slot], breedable: [] }] };
const species = [{ key: 'k', gameId: 3810, name: '甲兽', number: '001', eggGameId: 3810, eggGroups: [2] }];
const row = { eggGameId: 3810, name: '甲兽', holders: [{ accountId: 'a', accountKeys: [account.accountKey] }],
  missingMemberIds: ['b'], unknownMemberIds: [] };
const sceneEggs = [{ actorId: 'egg-rc', furnitureGuid: 'nest-rc-mother', npcConfigId: null }];
const parent = (petId, speciesGameId) => ({ petId, speciesGameId, nestId: 'nest-' + petId,
  natureId: 2, voiceDb: 100, weightKg: 1.389, heightCm: 120, nestConfigId: 1001072 });
const remote = { uid: '151910', accountName: '甲', capturedAt: time, source: 'rc-ingest',
  pairs: [{ mother: parent('rc-mother', 3810), fathers: [parent('rc-father', 3215)] }], sceneEggs };
await checkBridges('batch11d', {
  'domain/importDiff': { computeAddedPets: [[[], []], [[], [snapshot]],
    [[snapshot], [{ ...snapshot, pets: [pet, { ...pet, captureId: 'capture_1_2' }] }]]] },
  'domain/motherResource': { diffMotherResources: [[empty, empty], [empty, resource], [resource, empty]] },
  'domain/studResource': { diffStudResources: [[empty, empty], [empty, studs],
    [studs, { ...empty, accounts: [{ ...account, covered: [], breedable: [slot] }] }]] },
  'domain/motherSharing': {
    isMotherResourceComparable: [[null, 'v1', 'perfect'], [resource, 'v1', 'perfect'], [resource, 'v2', 'perfect']],
    buildMotherCoverage: [[{ ...empty, species: [], members: [] }],
      [{ ...empty, species, members: [{ accountId: 'a', resource }, { accountId: 'b', resource: null }] }]],
    selectMotherSharingViews: [[[], 'a', []], [[row], 'a', ['a', 'b']], [[row], 'b', ['a', 'b']]],
  },
  'domain/parseBackup': {
    sanitizeRawFields: [[{}], [{ bytes: { 14: ['x', '', 1, 'y'], 15: 'ignore' } }]],
    parseHomeSnapshot: [[{}], [{ schemaVersion: 1, gameId: '151910', capturedAt: time, sceneEggs }]],
  },
  'domain/homeRemote': {
    buildRemoteHome: [[{ ...remote, pairs: [], sceneEggs: [] }], [remote], [remote, snapshot]],
    mergeRemoteHomePairs: [[[], []], [[], [remote]], [[snapshot], [remote]]],
  },
}, {
  sanitizeRawFields: (api, raw) => ({ value: api.sanitizeRawFields(raw) }),
  parseHomeSnapshot: (api, raw) => ({ value: api.parseHomeSnapshot(raw) }),
}, {
  migrated: ['domain/importDiff'],
});
