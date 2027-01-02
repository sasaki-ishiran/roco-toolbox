import { checkBridges } from './check-bridges.mjs';
const line = { eggGameId: 3062, grade: '大婉', natures: [' 固执 ', '开朗'] };
const trade = { supplierAccountId: 'a', demanderAccountId: 'b', initiatorAccountId: 'a',
  status: 'accepted', placed: false, line };
const done = { ...trade, placed: true, giveEggId: '1' };
const egg = { id: '1', accountId: 'a', gameAccountKey: 'uid:1', eggGameId: 3062, nature: '',
  body: 'unknown', voice: 'unknown', provenance: 'unknown', confidence: 'unknown',
  status: 'available', listed: false, location: 'bag', labelSource: 'unknown' };
const labeled = { ...egg, id: '2', labelSource: 'manual', body: '大块头', voice: '+100',
  parents: { mother: { name: '甲' } }, provenance: 'self-bred' };
const state = { eggs: [egg, labeled, { ...egg, id: '3', gameAccountKey: 'uid:2' }], birthLog: [] };
const scene = eggs => [{ code: 0, data: { home_scene_info: { snapshot_status: 'valid',
  eggs, egg_count: eggs.length, breeding_pairs: [null] } } }, 1700000000000];
await checkBridges('batch11b', {
  'domain/collectionBinding': {
    bindingStateOf: [false, true].flatMap(published => [false, true].map(selected => [{ selected, published }])),
    unbindConfirmText: [[[]], [['甲', '乙']]],
  },
  'shared/motherGroups': {
    canonicalEggGameIds: [[[]], [[3, 2, 3, -1, 0, '2', null, 2.5]]],
    canonicalProductionLines: [[[]], [[line, { ...line, natures: ['固执', '沉默', ''] }]]],
  },
  'shared/eggTaskActions': {
    eggTaskReady: [[trade], [done], [{ ...done, returnLine: line }]],
    eggTaskNeedsPlacement: [[done, 'a'], [trade, 'a'], [{ ...done, returnLine: line }, 'b']],
    eggTaskActionable: [[trade, 'b'], [done, 'b'], [{ ...trade, status: 'proposed' }, 'b'], [done, 'c']],
  },
  'shared/eggPatrol': {
    patrolWindowOpen: [[Date.parse('2026-12-29T23:59:59Z')], [Date.parse('2026-12-30T00:00:00Z')]],
    parsePatrolScene: [scene([]), scene([{ actor_id: '123', nest_furniture_guid: '234', father_candidates: [] }])],
  },
  'shared/eggLabeling': {
    isEggFullyAnnotated: [[egg], [labeled], [{ ...labeled, parents: null }]],
    isEggLabelable: [[labeled], [egg], [{ ...egg, listed: true }], [{ ...egg, kind: 'special' }]],
    needsNoPendingLabel: [[egg], [labeled], [{ ...egg, incubating: true }]],
    pendingLabelEggIds: [[{ eggs: [] }, 'a', 'uid:1'], [state, 'a', 'uid:1']],
    batchLabelScope: [[{ eggs: [] }, 'a', 'uid:1', 3062], [state, 'a', ['uid:2', 'uid:1'], 3062]],
  },
});