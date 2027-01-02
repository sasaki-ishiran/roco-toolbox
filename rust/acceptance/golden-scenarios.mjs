// Scenario definitions for the five P1 modules.
// golden.test.mjs replays from the frozen JSON only.
// All five modules are migrated in de-TS-compat P1 (migrated:true in golden-freeze.mjs FILES): the TS oracle path is
// gone. golden-freeze.mjs NEVER evaluates these definitions for migrated modules; the frozen JSON (args + expect,
// baseline = real native bridge replay, native + wasm in golden.test.mjs) is the source of truth and
// golden-freeze.mjs --check replays the stored entries against the native bridge. The args/notes below are
// kept as documentation of the input probes and must keep the same ids/order as the frozen entries.
//
// Conventions:
// - `module` is the production TS entry file; `entry` is the exported function name; `op` is the bridge op exercised.
// - `args(api)` returns the JS argument list (without the naturesOf callback, which is described by `callback`).
// - `callback`: { placement: {type:'arg', index} | {type:'prop', argIndex, key}, seq: string[][] }
//   The naturesOf callback is a deterministic stateful sequence (same idea as batch16's seqA): call #i returns
//   [...seq[i % seq.length]] and its call log is compared when `checkCalls !== false`.
// - None of the golden inputs use getters/accessors (accessor behaviour is covered by batch16 through the real bridge).

export const MODULE_IMPORT_DIFF = 'src/domain/importDiff.ts';
export const MODULE_SHINY = 'src/domain/shinyCollection.ts';
export const MODULE_SHINY_IDENTITY = 'src/domain/shinyIdentity.ts';
export const MODULE_GENDER_RATIO = 'src/domain/genderRatio.ts';
export const MODULE_SUGGESTIONS = 'src/domain/suggestions.ts';
export const MIGRATED_SMALL = [MODULE_SHINY_IDENTITY, MODULE_GENDER_RATIO, MODULE_SUGGESTIONS];

/* ------------------------------------------------------------- fixtures */
const sp = (gameId, name, eggGroups, hasShiny = true, extra = {}) => ({
  key: String(gameId), gameId, name, number: String(gameId), eggGameId: gameId, eggGroups, hasShiny, ...extra,
});
const pet = (gameId, gender, shiny, [voiceDb, weightPercent], extra = {}) => ({
  gameId, name: `p${gameId}`, gender, nature: '固执', voiceDb, weightPercent, medalBody: '',
  isShiny: shiny, account: 'A', ...extra,
});
const ALL_NATURES = ['固执', '开朗', '胆小', '急躁', '沉默', '聪明', '平和', '踏实'];

const richSpecies = () => [
  sp(11, '真异色母', [2, 13], true, {
    evolutionId: '11', catchable: true, eggSize: { min: 120, max: 230, miniMax: 116, hugeMin: 226 },
    unknownExt: { tag: 'x', list: [1, null, 'z'] },
  }),
  sp(12, '首领形态母', [2], true, { form: '首领形态', isLordEvolution: true, catchable: false }),
  sp(13, '磨损的样子', [2], true, { eggGameId: 11, evolutionId: '13b', form: '磨损的样子', unknownExt: 'form2' }),
  sp(14, '普通公本', [2, 4], false, { maleCapable: true }),
  sp(15, '无蛋形态', [13], true, { eggGameId: null, evolutionId: '15' }),
  sp(16, '枯水期母', [13, 4], true, { eggGameId: 16, evolutionId: '16x', form: '枯水期' }),
  sp(17, '二型公', [4, 2], true, { maleCapable: true, evolutionId: '17', extraSpeciesField: 's17' }),
  sp(18, '不可异色母', [2], false, { eggGameId: 18 }),
];
const richOwned = () => [
  pet(11, '母', true, [100, 100], { captureId: 'a-m11', name: '母甲', nature: '固执', medalBody: '大块头', account: 'A', boxGroup: '盒子01', boxNumber: 1, slotOrder: 1, heightPercent: 100, rawFields: { bytes: { '14': ['0a0b'] } }, qaExtra: 'mA1' }),
  pet(11, '母', false, [96, 98], { captureId: 'a-m11b', name: '母甲备', nature: '开朗', account: 'A', boxGroup: '盒子01', slotOrder: 2 }),
  pet(13, '母', true, [98, 98], { captureId: 'a-m13', name: '磨损母', nature: '固执', medalBody: '大块头', account: 'A', boxGroup: '盒子02', slotOrder: 1 }),
  pet(16, '母', true, [100, 98], { captureId: 'a-m16', name: '枯水母', nature: '固执', account: 'A', boxGroup: '盒子02', slotOrder: 2 }),
  pet(12, '母', true, [100, 100], { captureId: 'a-m12', name: '首领母', account: 'A' }),
  pet(15, '母', true, [100, 100], { captureId: 'a-m15', name: '无蛋母', account: 'A' }),
  pet(18, '母', false, [100, 100], { captureId: 'a-m18', name: '不可异色母', account: 'A' }),
  pet(11, '母', true, [100, 100], { captureId: 'b-m11', name: '乙号母甲', nature: '固执', medalBody: '大块头', account: 'B', boxGroup: '盒子03', slotOrder: 1 }),
  pet(17, '公', true, [100, 100], { captureId: 'a-s17-0', name: '公0', nature: '固执', medalBody: '大块头', account: 'A', slotOrder: 1, unknownPetExt: { i: 0 } }),
  pet(17, '公', true, [100, 100], { captureId: 'a-s17-1', name: '公1', nature: '开朗', medalBody: '大块头', account: 'A', slotOrder: 2 }),
  pet(17, '公', true, [100, 100], { captureId: 'a-s17-2', name: '公2', nature: '胆小', account: 'A', slotOrder: 3 }),
  pet(17, '公', true, [100, 98], { captureId: 'a-s17-3', name: '公3', nature: '固执', account: 'A', slotOrder: 4 }),
  pet(17, '公', false, [100, 100], { captureId: 'a-s17-4', name: '公4', nature: '固执', medalBody: '大块头', account: 'A', slotOrder: 5 }),
  pet(17, '公', true, [96, 96], { captureId: 'a-s17-5', name: '公5', nature: '固执', account: 'A', slotOrder: 6 }),
  pet(17, '公', true, [100, 60], { captureId: 'a-s17-6', name: '公6', nature: '开朗', account: 'A', slotOrder: 7 }),
  pet(17, '公', false, [80, 60], { captureId: 'a-s17-7', name: '公7', nature: '胆小', account: 'A', slotOrder: 8 }),
  pet(14, '公', false, [100, 100], { captureId: 'a-s14', name: '普通公', nature: '固执', medalBody: '大块头', account: 'A', slotOrder: 9 }),
  pet(17, '公', true, [100, 100], { captureId: 'b-s17', name: '乙号公', nature: '固执', account: 'B', slotOrder: 2 }),
];

const seqA = [['固执', '开朗'], ['开朗', '胆小'], [], ['胆小', '固执', '开朗'], ['急躁'], ALL_NATURES];
const seqFallback = [['固执'], [], ['开朗', '固执'], ['胆小'], ALL_NATURES];

const fallbackSpecies = () => [
  sp(21, '兜底母A', [2], true, { eggGameId: null, extraFallback: { a: 1 } }),
  sp(22, '兜底公A', [2], false, { hasShiny: false }),
  sp(23, '兜底母B', [13], true, { eggGameId: 23 }),
  sp(24, '兜底公B', [13], true),
  sp(25, '兜底无形态母', [2], false, { eggGameId: null }),
  sp(26, '兜底首领母', [2], true, { eggGameId: null, form: '首领形态', isLordEvolution: true }),
];
const fallbackOwned = () => [
  pet(21, '母', true, [100, 100], { captureId: 'fa-m21', name: '兜底母A', nature: '固执', account: 'A' }),
  pet(21, '母', false, [96, 98], { captureId: 'fa-m21b', name: '兜底母A备', nature: '开朗', account: 'A' }),
  pet(23, '母', false, [96, 98], { captureId: 'fa-m23', name: '兜底母B', nature: '固执', account: 'A' }),
  pet(25, '母', false, [100, 100], { captureId: 'fa-m25', account: 'A' }),
  pet(26, '母', true, [100, 100], { captureId: 'fa-m26', account: 'A' }),
  pet(22, '公', false, [100, 100], { captureId: 'fa-s22', name: '兜底公A', nature: '开朗', account: 'A' }),
  pet(24, '公', true, [96, 96], { captureId: 'fa-s24', name: '兜底公B', nature: '固执', account: 'A' }),
  pet(22, '公', true, [100, 100], { captureId: 'fb-s22', nature: '固执', account: 'B' }),
  pet(21, '母', false, [100, 100], { captureId: 'fb-m21', nature: '固执', account: 'B' }),
];

const studSpecies = () => [
  sp(3814, '优先0', [2, 13], true, { maleCapable: true, evolutionId: '3814', extraStudSpecies: 'p0' }),
  sp(3386, '优先1', [2, 13], true, { maleCapable: true, evolutionId: '3386' }),
  sp(3678, '优先2', [2, 13], true, { maleCapable: true, evolutionId: '3678' }),
  sp(31, '普通', [2, 13], true, { maleCapable: true }),
  sp(32, '只出母', [2, 13], true, { maleCapable: false }),
  sp(33, '公本', [2, 4], true, { maleCapable: true }),
  sp(34, '第二公本', [13], true, { maleCapable: true }),
];
const studOwned = () => [
  pet(3814, '母', true, [100, 100], { captureId: 'st-m3814', nature: '固执', medalBody: '大块头', account: 'A' }),
  pet(3678, '母', false, [98, 98], { captureId: 'st-m3678', nature: '固执', account: 'A' }),
  pet(3386, '母', false, [96, 96], { captureId: 'st-m3386', nature: '固执', account: 'A' }),
  pet(31, '母', false, [100, 100], { captureId: 'st-m31', nature: '固执', account: 'A' }),
  pet(32, '母', false, [100, 100], { captureId: 'st-m32', nature: '固执', account: 'A' }),
  pet(33, '公', true, [100, 100], { captureId: 'st-f33', nature: '开朗', medalBody: '大块头', account: 'A' }),
  pet(34, '公', true, [100, 100], { captureId: 'st-f34', nature: '固执', account: 'A' }),
  pet(33, '公', false, [96, 96], { captureId: 'st-f33b', nature: '固执', account: 'A' }),
  pet(31, '公', true, [100, 100], { captureId: 'st-f31', nature: '开朗', account: 'A' }),
];
const studSlots = () => [
  { groupId: 13, natureId: 1, natureName: '开朗', grade: '大婉' },
  { groupId: 4, natureId: 2, natureName: '固执', grade: '大婉' },
];

/* 可见性夹具：done / iter / gap / 首领（不准入）各一张（与 batch16 同配方） */
const visSpecies = () => [
  sp(41, '可达母', [2], true, { eggGameId: 41, evolutionId: '41' }),
  sp(44, '迭代母', [2], true, { eggGameId: 44, evolutionId: '44' }),
  sp(45, '缺口母', [2], true, { eggGameId: 45, evolutionId: '45' }),
  sp(42, '普通公', [2], true, { eggGameId: 42 }),
  sp(43, '首领母', [2], true, { form: '首领形态', isLordEvolution: true, eggGameId: 43 }),
];
function visPlans(api) {
  const species = visSpecies().filter((entry) => [41, 42, 43, 44, 45].includes(entry.gameId));
  const make = (motherId, voiceDb, weightPercent, shiny = true, studVoice = 100, studWeight = 100) => {
    const mother = pet(motherId, '母', shiny, [voiceDb, weightPercent], { captureId: 'vis-m' + motherId, account: 'V', nature: '固执' });
    const stud = pet(42, '公', true, [studVoice, studWeight], { captureId: 'vis-s42', account: 'V', nature: '固执' });
    return api.shiny.buildShinyPlans(species, [mother, stud], () => ['固执'])[0];
  };
  const done = make(41, 100, 100);
  const iter = make(44, 94, 94);
  const gap = make(45, 70, 50, true, 70, 50);
  const inadmissible = { ...done, motherBase: visSpecies().find((entry) => entry.gameId === 43) };
  return { done, iter, gap, inadmissible };
}
const richPlans = (api) => api.shiny.buildShinyPlans(richSpecies(), richOwned(), () => ['固执']);

/* analyzeImport 夹具 */
const synSpecies = () => [
  { key: 'k101', gameId: 101, name: '熊熊', number: '101', eggGroups: [2], hasShiny: true, unknownSpeciesKey: 'x' },
  { key: 'k102', gameId: 102, name: '鸟鸟', number: '102', eggGroups: [12, 2], hasShiny: true },
  { key: 'k103', gameId: 103, name: '鱼鱼', number: '103', eggGroups: [13], hasShiny: false },
  { key: 'k104', gameId: 104, name: '海星', number: '104', eggGroups: [15, 13], hasShiny: true, form: '磨损的样子' },
];
const synGroups = () => ({ 2: '巨灵组', 12: '魔力组', 13: '海洋组' });
const importPet = (partial = {}) => ({
  gameId: 101, name: 'x', gender: '公', nature: '固执', voiceDb: 100, medalBody: '大块头', isShiny: false, account: '甲', ...partial,
});
const importSnap = (accountName, pets, extra = {}) => ({
  accountName,
  gameId: [...accountName].reduce((sum, c) => sum + c.charCodeAt(0), 0) + 7,
  exportedAt: 'exported', importedAt: 'imported', pets, eggs: [], ...extra,
});
const iStud1 = () => importPet({ captureId: 'c-stud1', gameId: 102, name: '鸟鸟', boxGroup: '盒子03', slotOrder: 1, unknownPetKey: 'u1' });
const iStud2 = () => importPet({ captureId: 'c-stud2', gameId: 104, name: '海星', nature: '开朗', boxGroup: '盒子02', slotOrder: 4 });
const iMother1 = () => importPet({ captureId: 'c-mother1', gameId: 101, name: '熊熊', gender: '母', nature: '大胆', voiceDb: 100, weightPercent: 100, boxGroup: '盒子01', slotOrder: 2 });
const iMother2 = () => importPet({ captureId: 'c-mother2', gameId: 104, name: '海星', gender: '母', nature: '开朗', voiceDb: 96, weightPercent: 98, boxGroup: '盒子02', slotOrder: 3 });
const iPlain = () => importPet({ captureId: 'c-plain', gameId: 103, name: '鱼鱼', voiceDb: 40, medalBody: '', nature: '胆小' });
const richImportSnap = () => importSnap('甲', [iStud1(), iStud2(), iMother1(), iMother2(), iPlain()]);

const DEFAULT_MOTHER_CRITERIA = { voices: ['+100', '-100'], bodies: ['大块头', '小不点'] };

let parsedSamplesCache = null;
function parsedSamples(api) {
  if (parsedSamplesCache) return parsedSamplesCache;
  const raw1 = api.rawSamples[0];
  const raw2 = api.rawSamples[1];
  parsedSamplesCache = [raw1, raw2].map((raw) => JSON.parse(JSON.stringify(api.parseBackup(JSON.parse(JSON.stringify(raw)), '2026-09-26T00:00:00.000Z'))));
  return parsedSamplesCache;
}
const realImport = (api, previous, imported, mode) => ({
  previous, imported, species: api.catalog.species, eggGroupNames: api.catalog.eggGroupNames, mode,
});

/* ------------------------------------------- P1 small modules fixtures */
const identityEntry = (extra = {}) => ({ gameId: 100, key: 'k100', eggGameId: 100, ...extra });
const identityMap = (...entries) => new Map(entries.map((entry) => [entry.gameId, entry]));
const identityPet = (gameId, isShiny) => ({ gameId, isShiny });
const genderSpecies = (male, female, extra = {}) => ({ genderRatio: { male, female }, ...extra });
const swapWish = ({ gameId, displayName, fillGroups, groupLabels, natureName, grade }) => ({
  fillGroups, groupLabels, natureName, grade, score: fillGroups.length,
  suggested: {
    gameId, name: displayName.split('_')[0], displayName,
    number: String(gameId), owned: false,
  },
  optionCount: 1, unownedOptionCount: 1, unlockedCells: 1, unlockedCellKeys: [],
});

/* ------------------------------------------------------------ scenarios */
export const scenarios = [
  /* ===================== importDiff.ts ===================== */
  // computeAddedPets
  {
    id: 'importDiff/computeAddedPets/S0-empty', module: MODULE_IMPORT_DIFF, entry: 'computeAddedPets', op: 'computeAddedPets',
    args: () => [[], []], note: 'S0: no previous, no imported',
  },
  {
    id: 'importDiff/computeAddedPets/S1-first-import', module: MODULE_IMPORT_DIFF, entry: 'computeAddedPets', op: 'computeAddedPets',
    args: () => [[], [richImportSnap()]], note: 'S1: first import adds all 5 pets',
  },
  {
    id: 'importDiff/computeAddedPets/S1-second-import-multiset', module: MODULE_IMPORT_DIFF, entry: 'computeAddedPets', op: 'computeAddedPets',
    args: () => [
      [importSnap('甲', [iStud1(), iMother1(), iPlain()])],
      [importSnap('甲', [iStud1(), iMother1(), iMother2(), iPlain()])],
    ],
    note: 'S1: second import adds only iMother2',
  },
  {
    id: 'importDiff/computeAddedPets/boundary-fingerprint-multiset', module: MODULE_IMPORT_DIFF, entry: 'computeAddedPets', op: 'computeAddedPets',
    args: () => {
      const legacy = importPet({ gameId: 101, name: '熊熊', gender: '母', nature: '大胆', voiceDb: 100, weightPercent: 100 });
      return [[importSnap('甲', [legacy])], [importSnap('甲', [legacy, { ...legacy }])]];
    },
    note: 'boundary: legacy snapshots without captureId use content fingerprint; two identical pets added counts once (multiset)',
  },
  {
    id: 'importDiff/computeAddedPets/malformed-previous-null', module: MODULE_IMPORT_DIFF, entry: 'computeAddedPets', op: 'computeAddedPets',
    args: () => [null, []], note: 'malformed: previous=null -> native raw bridge returns null (legal JSON null); computeAddedPets requires an array result -> RocoBridgeError{op:computeAddedPets, reason:invalid-result}',
  },
  // analyzeImport
  {
    id: 'importDiff/analyzeImport/S0-empty-input', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: () => [{ previous: [], imported: [], species: [], eggGroupNames: {}, mode: 'perfect' }],
    note: 'S0: everything empty',
  },
  {
    id: 'importDiff/analyzeImport/S0-empty-imported', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: () => [{ previous: [importSnap('甲', [iPlain()])], imported: [], species: synSpecies(), eggGroupNames: synGroups(), mode: 'perfect' }],
    note: 'S0: no imported snapshot',
  },
  {
    id: 'importDiff/analyzeImport/S1-first-import-perfect', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: () => [{ previous: [], imported: [richImportSnap()], species: synSpecies(), eggGroupNames: synGroups(), mode: 'perfect' }],
    note: 'S1: synthetic first import, mode=perfect',
  },
  {
    id: 'importDiff/analyzeImport/S1-first-import-medal', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: () => [{ previous: [], imported: [richImportSnap()], species: synSpecies(), eggGroupNames: synGroups(), mode: 'medal' }],
    note: 'S1: synthetic first import, mode=medal',
  },
  {
    id: 'importDiff/analyzeImport/S1-first-import-single', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: () => [{ previous: [], imported: [richImportSnap()], species: synSpecies(), eggGroupNames: synGroups(), mode: 'single' }],
    note: 'S1: synthetic first import, mode=single',
  },
  {
    id: 'importDiff/analyzeImport/S1-second-import-perfect', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: () => [{
      previous: [importSnap('甲', [iPlain(), iStud1()])],
      imported: [richImportSnap()],
      species: synSpecies(), eggGroupNames: synGroups(), mode: 'perfect',
    }],
    note: 'S1: second import only reports newly added pets',
  },
  {
    id: 'importDiff/analyzeImport/S1-duplicate-names-different-gameid', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: () => [{
      previous: [importSnap('甲', [iPlain()], { gameId: 5001 })],
      imported: [importSnap('甲', [iStud1(), iMother1()], { gameId: 5002 })],
      species: synSpecies(), eggGroupNames: synGroups(), mode: 'perfect',
    }],
    note: 'boundary: same accountName but different gameId/accountKey -> treated as separate accounts',
  },
  {
    id: 'importDiff/analyzeImport/S1-real-sample1-perfect', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: (api) => [realImport(api, [], [parsedSamples(api)[0]], 'perfect')],
    note: 'S1: real backup-sample.json, first import, mode=perfect (parsed with fixed importedAt 2026-09-26T00:00:00.000Z)',
  },
  {
    id: 'importDiff/analyzeImport/malformed-string', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: () => ['x'], note: 'malformed: string input -> bridge rejects invalid input: RocoBridgeError{op:analyzeImport, reason:unsupported}',
  },
  {
    id: 'importDiff/analyzeImport/malformed-empty-object', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: () => [{}], note: 'malformed: empty object (missing previous/imported/species/mode) -> bridge rejects invalid input: RocoBridgeError{op:analyzeImport, reason:unsupported}',
  },
  {
    id: 'importDiff/analyzeImport/malformed-bad-mode', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: () => [{ previous: [], imported: [], species: [], mode: 'bogus' }],
    note: 'malformed: unknown mode bogus with empty data -> bridge rejects: RocoBridgeError{op:analyzeImport, reason:unsupported} (no TS fallback value [])',
  },
  {
    id: 'importDiff/analyzeImport/malformed-previous-null', module: MODULE_IMPORT_DIFF, entry: 'analyzeImport', op: 'analyzeImport',
    args: () => [{ previous: null, imported: [], species: [], mode: 'perfect' }],
    note: 'malformed: previous=null -> bridge rejects invalid input: RocoBridgeError{op:analyzeImport, reason:unsupported}',
  },

  /* ===================== shinyCollection.ts: small leaves ===================== */
  {
    id: 'shinyCollection/shinyNatureTypeOf/S1-atk', module: MODULE_SHINY, entry: 'shinyNatureTypeOf', op: 'shinyNatureTypeOf',
    args: () => ['固执'], note: 'S1: 固执 belongs to atk type',
  },
  {
    id: 'shinyCollection/shinyNatureTypeOf/S0-unknown', module: MODULE_SHINY, entry: 'shinyNatureTypeOf', op: 'shinyNatureTypeOf',
    args: () => ['不存在的性格'], note: 'S0: unknown nature -> null',
  },
  {
    id: 'shinyCollection/shinyGroupRate/S1-double', module: MODULE_SHINY, entry: 'shinyGroupRate', op: 'shinyGroupRate',
    args: () => ['double'], note: 'S1: double=1.44',
  },
  {
    id: 'shinyCollection/shinyGroupRate/S1-single', module: MODULE_SHINY, entry: 'shinyGroupRate', op: 'shinyGroupRate',
    args: () => ['single'], note: 'S1: single=0.72',
  },
  {
    id: 'shinyCollection/shinyGroupRate/S1-form', module: MODULE_SHINY, entry: 'shinyGroupRate', op: 'shinyGroupRate',
    args: () => ['form'], note: 'S1: form=0.05',
  },
  {
    id: 'shinyCollection/mainNatureChance/S1-both-hit', module: MODULE_SHINY, entry: 'mainNatureChance', op: 'mainNatureChance',
    args: () => ['固执', '固执', '固执'], note: 'S1: both parents hit -> 60',
  },
  {
    id: 'shinyCollection/mainNatureChance/boundary-one-hit', module: MODULE_SHINY, entry: 'mainNatureChance', op: 'mainNatureChance',
    args: () => ['固执', '开朗', '固执'], note: 'boundary: mother hit only -> 30',
  },
  {
    id: 'shinyCollection/mainNatureChance/S0-none', module: MODULE_SHINY, entry: 'mainNatureChance', op: 'mainNatureChance',
    args: () => ['开朗', '胆小', '固执'], note: 'S0: nobody hits -> 0',
  },
  {
    id: 'shinyCollection/qualityScore/S1-full', module: MODULE_SHINY, entry: 'qualityScore', op: 'qualityScore',
    args: () => [pet(17, '公', true, [100, 100], { captureId: 'q-full' })], note: 'S1: voice full 2 + weight full 2 = 4',
  },
  {
    id: 'shinyCollection/qualityScore/boundary-double', module: MODULE_SHINY, entry: 'qualityScore', op: 'qualityScore',
    args: () => [pet(17, '公', true, [-96, 2], { captureId: 'q-double' })], note: 'boundary: negative voice -96 (double) + weight 2 (double) = 2',
  },
  {
    id: 'shinyCollection/qualityScore/S0-null-weight', module: MODULE_SHINY, entry: 'qualityScore', op: 'qualityScore',
    args: () => [{ voiceDb: 70, weightPercent: null }], note: 'S0: voice 70 + weight null -> 0',
  },
  {
    id: 'shinyCollection/nextShinyGeneration/S1-average', module: MODULE_SHINY, entry: 'nextShinyGeneration', op: 'nextShinyGeneration',
    args: () => [{ voiceDb: 100, weightPercent: 100 }, { voiceDb: 96, weightPercent: 98 }],
    note: 'S1: child voice 98, weight 99',
  },
  {
    id: 'shinyCollection/nextShinyGeneration/boundary-trunc-toward-zero', module: MODULE_SHINY, entry: 'nextShinyGeneration', op: 'nextShinyGeneration',
    args: () => [{ voiceDb: -97, weightPercent: 50 }, { voiceDb: -96, weightPercent: 49 }],
    note: 'boundary: -193/2 truncates toward zero to -96; weight 49.5',
  },
  {
    id: 'shinyCollection/meetsShinyTarget/S1-single-big-true', module: MODULE_SHINY, entry: 'meetsShinyTarget', op: 'meetsShinyTarget',
    args: () => [{ voiceDb: 100, weightPercent: 98 }, 'medal', '大块头'], note: 'S1: single 大块头 weight 98 -> true',
  },
  {
    id: 'shinyCollection/meetsShinyTarget/boundary-single-big-false', module: MODULE_SHINY, entry: 'meetsShinyTarget', op: 'meetsShinyTarget',
    args: () => [{ voiceDb: 100, weightPercent: 97 }, 'medal', '大块头'], note: 'boundary: weight 97 < 98 -> false',
  },
  {
    id: 'shinyCollection/meetsShinyTarget/S1-medal-dawan-true', module: MODULE_SHINY, entry: 'meetsShinyTarget', op: 'meetsShinyTarget',
    args: () => [{ voiceDb: 96, weightPercent: 98 }, 'medal', '大婉'], note: 'S1: medal 大婉 voice 96 & weight 98 -> true',
  },
  {
    id: 'shinyCollection/meetsShinyTarget/boundary-perfect-dawan-false', module: MODULE_SHINY, entry: 'meetsShinyTarget', op: 'meetsShinyTarget',
    args: () => [{ voiceDb: 100, weightPercent: 99 }, 'perfect', '大婉'], note: 'boundary: perfect requires weight 100 -> false at 99',
  },
  {
    id: 'shinyCollection/evaluateShinyPair/S1-done', module: MODULE_SHINY, entry: 'evaluateShinyPair', op: 'evaluateShinyPair',
    args: () => [{ voiceDb: 100, weightPercent: 100 }, { voiceDb: 100, weightPercent: 100 }],
    note: 'S1: both full, no scope -> state=done',
  },
  {
    id: 'shinyCollection/evaluateShinyPair/S1-double', module: MODULE_SHINY, entry: 'evaluateShinyPair', op: 'evaluateShinyPair',
    args: () => [{ voiceDb: 96, weightPercent: 98 }, { voiceDb: 100, weightPercent: 100 }],
    note: 'S1: child (98,99) both double-shaped, no scope -> state=double',
  },
  {
    id: 'shinyCollection/evaluateShinyPair/boundary-iter', module: MODULE_SHINY, entry: 'evaluateShinyPair', op: 'evaluateShinyPair',
    args: () => [{ voiceDb: 70, weightPercent: 50 }, { voiceDb: 100, weightPercent: 100 }],
    note: 'boundary: single-shaped seed + full anchor -> iteration to double',
  },
  {
    id: 'shinyCollection/evaluateShinyPair/S1-scope-medal-done', module: MODULE_SHINY, entry: 'evaluateShinyPair', op: 'evaluateShinyPair',
    args: () => [{ voiceDb: 100, weightPercent: 100 }, { voiceDb: 96, weightPercent: 98 }, { mode: 'medal', grade: '大婉' }],
    note: 'S1: scope medal 大婉, child (98,99) meets -> done',
  },
  {
    id: 'shinyCollection/evaluateShinyPair/S0-scope-medal-gap', module: MODULE_SHINY, entry: 'evaluateShinyPair', op: 'evaluateShinyPair',
    args: () => [{ voiceDb: 70, weightPercent: 50 }, { voiceDb: 70, weightPercent: 50 }, { mode: 'medal', grade: '大婉' }],
    note: 'S0: scope medal, neither parent qualifies as anchor -> gap',
  },

  /* ===================== shinyCollection.ts: batch16 core ===================== */
  {
    id: 'shinyCollection/buildShinyTargets/S0-empty-species', module: MODULE_SHINY, entry: 'buildShinyTargets', op: 'buildShinyTargets',
    args: () => [[], []],
    callback: { placement: { type: 'arg', index: 2 }, seq: seqA },
    note: 'S0: empty species & owned; naturesOf=seqA(stateful)',
  },
  {
    id: 'shinyCollection/buildShinyTargets/S1-rich', module: MODULE_SHINY, entry: 'buildShinyTargets', op: 'buildShinyTargets',
    args: () => [richSpecies(), richOwned()],
    callback: { placement: { type: 'arg', index: 2 }, seq: seqA },
    note: 'S1: richSpecies/richOwned (batch16 fixtures); naturesOf=seqA(stateful)',
  },
  {
    id: 'shinyCollection/buildShinyTargets/malformed-owned-null', module: MODULE_SHINY, entry: 'buildShinyTargets', op: 'buildShinyTargets',
    args: () => [richSpecies(), null],
    callback: { placement: { type: 'arg', index: 2 }, seq: seqA },
    checkCalls: false,
    note: 'malformed: owned=null (outside TS signature) -> after round-1 requests the JS wrapper calls owned.map(shinyPetInput) and throws TypeError (Cannot read properties of null (reading map)); pre-bridge JS error, not RocoBridgeError. naturesOf was already called for round-1 requests, so call log is not asserted',
  },
  {
    id: 'shinyCollection/buildShinyPlans/S0-empty', module: MODULE_SHINY, entry: 'buildShinyPlans', op: 'buildShinyPlans',
    args: () => [[], []],
    callback: { placement: { type: 'arg', index: 2 }, seq: seqA },
    note: 'S0: empty species & owned; naturesOf=seqA(stateful)',
  },
  {
    id: 'shinyCollection/buildShinyPlans/S1-rich', module: MODULE_SHINY, entry: 'buildShinyPlans', op: 'buildShinyPlans',
    args: () => [richSpecies(), richOwned()],
    callback: { placement: { type: 'arg', index: 2 }, seq: seqA },
    note: 'S1: richSpecies/richOwned; naturesOf=seqA(stateful)',
  },
  {
    id: 'shinyCollection/buildShinyPlans/S1-scope-medal', module: MODULE_SHINY, entry: 'buildShinyPlans', op: 'buildShinyPlans',
    args: () => [richSpecies(), richOwned(), undefined, { mode: 'medal', grade: '大婉' }],
    callback: { placement: { type: 'arg', index: 2 }, seq: seqA },
    note: 'S1: scope medal 大婉 (args[2] is the callback placeholder injected by the harness, args[3] carries the explicit undefined before scope)',
  },
  {
    id: 'shinyCollection/buildShinyPlans/S1-scope-perfect', module: MODULE_SHINY, entry: 'buildShinyPlans', op: 'buildShinyPlans',
    args: () => [richSpecies(), richOwned(), undefined, { mode: 'perfect', grade: '大婉' }],
    callback: { placement: { type: 'arg', index: 2 }, seq: seqA },
    note: 'S1: scope perfect 大婉 (perfect filters parents by meetsShinyTarget)',
  },
  {
    id: 'shinyCollection/buildShinyPlans/malformed-naturesOf-null', module: MODULE_SHINY, entry: 'buildShinyPlans', op: 'buildShinyPlans',
    args: () => [richSpecies(), richOwned(), null],
    note: 'malformed: naturesOf=null (no callback) -> the bridge accepts round 1 and returns requests; the JS wrapper iterates [...naturesOf(eggId)] and throws TypeError (naturesOf is not a function or its return value is not iterable); pre-bridge JS error, not RocoBridgeError',
  },
  {
    id: 'shinyCollection/buildShinyFallbackPlans/S0-empty', module: MODULE_SHINY, entry: 'buildShinyFallbackPlans', op: 'buildShinyFallbackPlans',
    args: () => [[], []],
    callback: { placement: { type: 'arg', index: 2 }, seq: seqFallback },
    note: 'S0: empty species & owned; naturesOf=seqFallback(stateful)',
  },
  {
    id: 'shinyCollection/buildShinyFallbackPlans/S1-fallback-fixture', module: MODULE_SHINY, entry: 'buildShinyFallbackPlans', op: 'buildShinyFallbackPlans',
    args: () => [fallbackSpecies(), fallbackOwned()],
    callback: { placement: { type: 'arg', index: 2 }, seq: seqFallback },
    note: 'S1: fallbackSpecies/fallbackOwned (batch16 fixtures); naturesOf=seqFallback(stateful)',
  },
  {
    id: 'shinyCollection/buildShinyFallbackPlans/S0-no-males', module: MODULE_SHINY, entry: 'buildShinyFallbackPlans', op: 'buildShinyFallbackPlans',
    args: () => [fallbackSpecies(), fallbackOwned().filter((p) => p.gender === '母')],
    callback: { placement: { type: 'arg', index: 2 }, seq: seqFallback },
    note: 'S0: only mothers, no male candidates -> no plans',
  },
  {
    id: 'shinyCollection/buildShinyFallbackPlans/malformed-naturesOf-null', module: MODULE_SHINY, entry: 'buildShinyFallbackPlans', op: 'buildShinyFallbackPlans',
    args: () => [fallbackSpecies(), fallbackOwned(), null],
    note: 'malformed: naturesOf=null (no callback) -> the bridge accepts round 1 and returns requests; the JS wrapper spreads naturesOf(eggId) and throws TypeError (naturesOf is not a function or its return value is not iterable); pre-bridge JS error, not RocoBridgeError',
  },
  {
    id: 'shinyCollection/buildShinyStudPlans/S0-empty', module: MODULE_SHINY, entry: 'buildShinyStudPlans', op: 'buildShinyStudPlans',
    args: () => [[], [], { mode: 'medal', grade: '大婉' }, studSlots()],
    note: 'S0: empty species/owned',
  },
  {
    id: 'shinyCollection/buildShinyStudPlans/S0-no-matching-slots', module: MODULE_SHINY, entry: 'buildShinyStudPlans', op: 'buildShinyStudPlans',
    args: () => [studSpecies(), studOwned(), { mode: 'medal', grade: '大块头' }, studSlots()],
    note: 'S0: slots exist but none has grade 大块头 -> []',
  },
  {
    id: 'shinyCollection/buildShinyStudPlans/S1-medal', module: MODULE_SHINY, entry: 'buildShinyStudPlans', op: 'buildShinyStudPlans',
    args: () => [studSpecies(), studOwned(), { mode: 'medal', grade: '大婉' }, studSlots()],
    note: 'S1: studSpecies/studOwned/studSlots (batch16 fixtures), scope medal 大婉',
  },
  {
    id: 'shinyCollection/buildShinyStudPlans/S1-single', module: MODULE_SHINY, entry: 'buildShinyStudPlans', op: 'buildShinyStudPlans',
    args: () => [studSpecies(), studOwned(), { mode: 'single', grade: '大块头' }, [{ groupId: 13, natureId: 1, natureName: '开朗', grade: '大块头' }]],
    note: 'S1: single mode, single slot 大块头',
  },
  {
    id: 'shinyCollection/withPlanStud/S1-swap-key', module: MODULE_SHINY, entry: 'withPlanStud', op: 'withPlanStud',
    args: (api) => [richPlans(api)[0], pet(17, '公', true, [100, 100], { captureId: 'a-s17-2', name: '公2', nature: '胆小', account: 'A', slotOrder: 3 }), 'swap:a-s17-2'],
    note: 'S1: base plan = buildShinyPlans(richSpecies,richOwned,()=>[固执])[0]; swap stud with explicit studKey',
  },
  {
    id: 'shinyCollection/withPlanStud/S1-swap-scope', module: MODULE_SHINY, entry: 'withPlanStud', op: 'withPlanStud',
    args: (api) => [richPlans(api)[0], pet(17, '公', true, [100, 100], { captureId: 'a-s17-0', name: '公0', nature: '固执', account: 'A', slotOrder: 1 }), 'swap:a-s17-0', { mode: 'medal', grade: '大婉' }],
    note: 'S1: swap stud with scope medal 大婉',
  },
  {
    id: 'shinyCollection/withPlanStud/S1-swap-studBase', module: MODULE_SHINY, entry: 'withPlanStud', op: 'withPlanStud',
    args: (api) => [richPlans(api)[0], pet(14, '公', false, [100, 100], { captureId: 'a-s14', name: '普通公', nature: '固执', medalBody: '大块头', account: 'A', slotOrder: 9 }), undefined, null, richSpecies().find((e) => e.gameId === 14)],
    note: 'S1: non-shiny stud with explicit studBase; studKey undefined (encoded as $undef), scope null',
  },
  {
    id: 'shinyCollection/isShinyPlanAdmitted/S1-capable', module: MODULE_SHINY, entry: 'isShinyPlanAdmitted', op: 'isShinyPlanAdmitted',
    args: (api) => [richPlans(api)[0]], note: 'S1: motherBase is a shiny-capable species -> true',
  },
  {
    id: 'shinyCollection/isShinyPlanAdmitted/S0-lord-form', module: MODULE_SHINY, entry: 'isShinyPlanAdmitted', op: 'isShinyPlanAdmitted',
    args: (api) => [{ ...richPlans(api)[0], motherBase: richSpecies().find((e) => e.gameId === 12) }],
    note: 'S0: 首领形态 mother -> not admitted (false)',
  },
  {
    id: 'shinyCollection/isShinyPlanAdmitted/S0-hasShiny-false', module: MODULE_SHINY, entry: 'isShinyPlanAdmitted', op: 'isShinyPlanAdmitted',
    args: (api) => [{ ...richPlans(api)[0], motherBase: richSpecies().find((e) => e.gameId === 18) }],
    note: 'S0: hasShiny=false mother -> not admitted (false)',
  },
  {
    id: 'shinyCollection/shinyPlanVisible/S1-done-all', module: MODULE_SHINY, entry: 'shinyPlanVisible', op: 'shinyPlanVisible',
    args: (api) => [visPlans(api).done, { focus: 'all' }],
    note: 'S1: done plan, focus=all -> true',
  },
  {
    id: 'shinyCollection/shinyPlanVisible/S0-done-mothers-no-qualified', module: MODULE_SHINY, entry: 'shinyPlanVisible', op: 'shinyPlanVisible',
    args: (api) => [visPlans(api).done, { focus: 'mothers' }],
    note: 'S0: done plan, focus=mothers, no qualifiedLineages -> false (state===done)',
  },
  {
    id: 'shinyCollection/shinyPlanVisible/S0-done-mothers-qualified-own', module: MODULE_SHINY, entry: 'shinyPlanVisible', op: 'shinyPlanVisible',
    args: (api) => {
      const p = visPlans(api);
      return [p.done, { focus: 'mothers', qualifiedLineages: new Set([api.shiny.shinyLineageKey(p.done.motherBase)]) }];
    },
    note: 'S0: done plan, focus=mothers, qualifiedLineages contains own lineage -> false (quality true hides)',
  },
  {
    id: 'shinyCollection/shinyPlanVisible/S1-done-mothers-qualified-other', module: MODULE_SHINY, entry: 'shinyPlanVisible', op: 'shinyPlanVisible',
    args: (api) => [visPlans(api).done, { focus: 'mothers', qualifiedLineages: new Set(['other:lineage']) }],
    note: 'S1: done plan, focus=mothers, qualifiedLineages lacks own lineage -> true (quality false still shows)',
  },
  {
    id: 'shinyCollection/shinyPlanVisible/S0-gap-studs', module: MODULE_SHINY, entry: 'shinyPlanVisible', op: 'shinyPlanVisible',
    args: (api) => [visPlans(api).gap, { focus: 'studs' }],
    note: 'S0: gap plan, focus=studs -> false',
  },
  {
    id: 'shinyCollection/shinyPlansForView/S1-mothers-qualified', module: MODULE_SHINY, entry: 'shinyPlansForView', op: 'shinyPlansForView',
    args: (api) => {
      const p = visPlans(api);
      return [[p.done, p.iter, p.gap, p.inadmissible], { focus: 'mothers', qualifiedLineages: new Set([api.shiny.shinyLineageKey(p.done.motherBase)]) }];
    },
    note: 'S1: 4 plans, focus=mothers with qualifiedLineages={done lineage}',
  },
  {
    id: 'shinyCollection/shinyPlansForView/S1-studs', module: MODULE_SHINY, entry: 'shinyPlansForView', op: 'shinyPlansForView',
    args: (api) => {
      const p = visPlans(api);
      return [[p.done, p.iter, p.gap, p.inadmissible], { focus: 'studs' }];
    },
    note: 'S1: 4 plans, focus=studs -> drops gap, keeps done/iter; inadmissible dropped',
  },

  /* ===================== shinyCollection.ts: mother / progress / males ===================== */
  {
    id: 'shinyCollection/analyzeShinyMotherLineages/S0-empty', module: MODULE_SHINY, entry: 'analyzeShinyMotherLineages', op: 'analyzeShinyMotherLineages',
    args: () => [[], [], 'perfect'], note: 'S0: empty species/owned, mode=perfect',
  },
  {
    id: 'shinyCollection/analyzeShinyMotherLineages/S1-medal-criteria-callback', module: MODULE_SHINY, entry: 'analyzeShinyMotherLineages', op: 'analyzeShinyMotherLineages',
    args: () => [
      richSpecies(), richOwned(), 'medal',
      { voices: ['婉转声', '粗嗓门'], bodies: ['大块头', '小不点'], targetMode: 'medal', recommendedNatures: true },
    ],
    callback: { placement: { type: 'arg', index: 4 }, seq: seqA },
    note: 'S1: mode=medal + MotherCriteria (recommendedNatures=true) + naturesOf=seqA(stateful)',
  },
  {
    id: 'shinyCollection/buildShinyMotherGroups/S0-empty', module: MODULE_SHINY, entry: 'buildShinyMotherGroups', op: 'buildShinyMotherGroups',
    args: () => [[], [], 'perfect'], note: 'S0: empty species/owned',
  },
  {
    id: 'shinyCollection/buildShinyMotherGroups/S1-rich-perfect', module: MODULE_SHINY, entry: 'buildShinyMotherGroups', op: 'buildShinyMotherGroups',
    args: () => [richSpecies(), richOwned(), 'perfect'], note: 'S1: richSpecies/richOwned, mode=perfect',
  },
  {
    id: 'shinyCollection/buildShinyMotherGroups/malformed-species-null', module: MODULE_SHINY, entry: 'buildShinyMotherGroups', op: 'buildShinyMotherGroups',
    args: () => [null, [], 'perfect'], note: 'malformed: species=null -> JS wrapper throws TypeError in motherInput before the bridge is called (species.flatMap: Cannot read properties of null (reading flatMap)); pre-bridge JS error, not RocoBridgeError',
  },
  {
    id: 'shinyCollection/shinyMalesByEggGroup/S0-empty', module: MODULE_SHINY, entry: 'shinyMalesByEggGroup', op: 'shinyMalesByEggGroup',
    args: () => [[], []], note: 'S0: empty species & owned -> empty Map',
  },
  {
    id: 'shinyCollection/shinyMalesByEggGroup/S1-rich', module: MODULE_SHINY, entry: 'shinyMalesByEggGroup', op: 'shinyMalesByEggGroup',
    args: () => [richSpecies(), richOwned()], note: 'S1: richSpecies/richOwned -> Map groupId -> shiny male pets',
  },
  {
    id: 'shinyCollection/computeShinyCollectionProgress/S0-empty', module: MODULE_SHINY, entry: 'computeShinyCollectionProgress', op: 'computeShinyCollectionProgress',
    args: () => [{
      owned: [], species: [], eggGroupNames: {}, slots: [], mode: 'perfect',
      motherCriteria: DEFAULT_MOTHER_CRITERIA,
    }],
    callback: { placement: { type: 'prop', argIndex: 0, key: 'naturesOf' }, seq: seqA },
    note: 'S0: everything empty; naturesOf injected as input.naturesOf=seqA(stateful)',
  },
  {
    id: 'shinyCollection/computeShinyCollectionProgress/S1-rich-perfect', module: MODULE_SHINY, entry: 'computeShinyCollectionProgress', op: 'computeShinyCollectionProgress',
    args: () => [{
      owned: richOwned(), species: richSpecies(),
      eggGroupNames: { 2: '巨灵组', 4: '魔力组', 12: '魔力组', 13: '海洋组', 15: '未知组' },
      slots: [
        { groupId: 2, natureId: 1, natureName: '固执', grade: '大婉' },
        { groupId: 13, natureId: 2, natureName: '开朗', grade: '大婉' },
      ],
      mode: 'perfect', motherCriteria: DEFAULT_MOTHER_CRITERIA,
    }],
    callback: { placement: { type: 'prop', argIndex: 0, key: 'naturesOf' }, seq: seqFallback },
    note: 'S1: richSpecies/richOwned, mode=perfect, two coverage slots; naturesOf=seqFallback(stateful)',
  },
  {
    id: 'shinyCollection/computeShinyCollectionProgress/S1-stud-medal-motherTotal', module: MODULE_SHINY, entry: 'computeShinyCollectionProgress', op: 'computeShinyCollectionProgress',
    args: () => [{
      owned: studOwned(), species: studSpecies(),
      eggGroupNames: { 2: '巨灵组', 4: '魔力组', 13: '海洋组' },
      slots: studSlots(), mode: 'medal',
      motherCriteria: { voices: ['婉转声'], bodies: ['大块头'] }, motherTotal: 99,
    }],
    callback: { placement: { type: 'prop', argIndex: 0, key: 'naturesOf' }, seq: seqA },
    note: 'S1: studSpecies/studOwned/studSlots, mode=medal, explicit motherTotal=99; naturesOf=seqA(stateful)',
  },

  /* ===================== shinyIdentity.ts ===================== */
  {
    id: 'shinyIdentity/isLordShinyForm/S0-empty-object', module: MODULE_SHINY_IDENTITY, entry: 'isLordShinyForm', op: 'isLordShinyForm',
    args: () => [{}], note: 'S0: 空对象，无 isLordEvolution 且 form 缺省 -> false',
  },
  {
    id: 'shinyIdentity/isLordShinyForm/S1-lord-flag-true', module: MODULE_SHINY_IDENTITY, entry: 'isLordShinyForm', op: 'isLordShinyForm',
    args: () => [{ isLordEvolution: true }], note: 'S1: isLordEvolution=true（form 缺省）-> true',
  },
  {
    id: 'shinyIdentity/isLordShinyForm/boundary-form-trimmed', module: MODULE_SHINY_IDENTITY, entry: 'isLordShinyForm', op: 'isLordShinyForm',
    args: () => [{ form: '  首领形态  ' }], note: '边界: 旧数据 form 带首尾空格「  首领形态  」，trim 后等于首领形态 -> true',
  },
  {
    id: 'shinyIdentity/isLordShinyForm/reverse-normal-form-false', module: MODULE_SHINY_IDENTITY, entry: 'isLordShinyForm', op: 'isLordShinyForm',
    args: () => [{ form: '普通形态', isLordEvolution: false }], note: '反向: 普通形态 + isLordEvolution=false -> false',
  },
  {
    id: 'shinyIdentity/isLordShinyForm/boundary-flag-wins-over-normal-form', module: MODULE_SHINY_IDENTITY, entry: 'isLordShinyForm', op: 'isLordShinyForm',
    args: () => [{ form: '普通形态', isLordEvolution: true }], note: '边界: isLordEvolution=true 优先于普通形态文案 -> true',
  },

  {
    id: 'shinyIdentity/isTrueShinyForm/S0-empty-object-true', module: MODULE_SHINY_IDENTITY, entry: 'isTrueShinyForm', op: 'isTrueShinyForm',
    args: () => [{}], note: 'S0: 空对象不是首领形态 -> 可参与异色形态 true',
  },
  {
    id: 'shinyIdentity/isTrueShinyForm/reverse-lord-flag-false', module: MODULE_SHINY_IDENTITY, entry: 'isTrueShinyForm', op: 'isTrueShinyForm',
    args: () => [{ form: '普通形态', isLordEvolution: true }], note: '反向: isLordEvolution=true -> 非可参与异色形态 false',
  },
  {
    id: 'shinyIdentity/isTrueShinyForm/boundary-lord-form-trimmed-false', module: MODULE_SHINY_IDENTITY, entry: 'isTrueShinyForm', op: 'isTrueShinyForm',
    args: () => [{ form: ' 首领形态 ' }], note: '边界: form 前后空格「 首领形态 」trim 后为首领形态 -> false',
  },
  {
    id: 'shinyIdentity/isTrueShinyForm/S1-multi-form-true', module: MODULE_SHINY_IDENTITY, entry: 'isTrueShinyForm', op: 'isTrueShinyForm',
    args: () => [{ form: '磨损的样子', isLordEvolution: false }], note: 'S1: 多形态「磨损的样子」不是首领形态 -> true',
  },
  {
    id: 'shinyIdentity/isTrueShinyForm/boundary-null-form-true', module: MODULE_SHINY_IDENTITY, entry: 'isTrueShinyForm', op: 'isTrueShinyForm',
    args: () => [{ form: null }], note: '边界: form=null 无首领标记 -> true',
  },

  {
    id: 'shinyIdentity/isShinyCapableSpecies/S1-hasShiny-true', module: MODULE_SHINY_IDENTITY, entry: 'isShinyCapableSpecies', op: 'isShinyCapableSpecies',
    args: () => [{ hasShiny: true }], note: 'S1: hasShiny=true 且非首领形态 -> true',
  },
  {
    id: 'shinyIdentity/isShinyCapableSpecies/reverse-hasShiny-false', module: MODULE_SHINY_IDENTITY, entry: 'isShinyCapableSpecies', op: 'isShinyCapableSpecies',
    args: () => [{ hasShiny: false }], note: '反向: hasShiny=false 明确登记不可异色 -> false',
  },
  {
    id: 'shinyIdentity/isShinyCapableSpecies/S0-hasShiny-undefined-fallback-true', module: MODULE_SHINY_IDENTITY, entry: 'isShinyCapableSpecies', op: 'isShinyCapableSpecies',
    args: () => [{}], note: 'S0: hasShiny 缺省 undefined，按「未知但允许」兜底 -> true',
  },
  {
    id: 'shinyIdentity/isShinyCapableSpecies/boundary-lord-form-trimmed-false', module: MODULE_SHINY_IDENTITY, entry: 'isShinyCapableSpecies', op: 'isShinyCapableSpecies',
    args: () => [{ hasShiny: true, form: ' 首领形态 ', isLordEvolution: false }], note: '边界: hasShiny=true 但 form 带空格的首领形态 -> false',
  },
  {
    id: 'shinyIdentity/isShinyCapableSpecies/boundary-lord-flag-false', module: MODULE_SHINY_IDENTITY, entry: 'isShinyCapableSpecies', op: 'isShinyCapableSpecies',
    args: () => [{ hasShiny: true, form: '普通形态', isLordEvolution: true }], note: '边界: hasShiny=true 但 isLordEvolution=true -> 首领形态不可参与 false',
  },
  {
    id: 'shinyIdentity/isShinyCapableSpecies/S0-normal-form-hasShiny-undefined-true', module: MODULE_SHINY_IDENTITY, entry: 'isShinyCapableSpecies', op: 'isShinyCapableSpecies',
    args: () => [{ form: '普通形态', hasShiny: undefined }], note: 'S0: 普通形态 + hasShiny=undefined -> 未知但允许 true',
  },

  {
    id: 'shinyIdentity/isTrueShinyPet/S0-not-shiny-skips-map-false', module: MODULE_SHINY_IDENTITY, entry: 'isTrueShinyPet', op: 'isTrueShinyPet',
    args: () => [identityPet(1, false), identityMap({ gameId: 1, hasShiny: true, isLordEvolution: true })],
    note: '反向/S0: pet.isShiny=false 即使图鉴条目是首领形态也直接 false（不查图鉴）',
  },
  {
    id: 'shinyIdentity/isTrueShinyPet/S1-shiny-normal-entry-true', module: MODULE_SHINY_IDENTITY, entry: 'isTrueShinyPet', op: 'isTrueShinyPet',
    args: () => [identityPet(1, true), identityMap({ gameId: 1, hasShiny: true, form: '普通形态' })],
    note: 'S1: isShiny=true + 图鉴正常可异色条目 -> true',
  },
  {
    id: 'shinyIdentity/isTrueShinyPet/reverse-shiny-lord-entry-false', module: MODULE_SHINY_IDENTITY, entry: 'isTrueShinyPet', op: 'isTrueShinyPet',
    args: () => [identityPet(2, true), identityMap({ gameId: 2, hasShiny: true, form: ' 首领形态 ', isLordEvolution: true })],
    note: '反向: isShiny=true 但图鉴条目为首领形态 -> false',
  },
  {
    id: 'shinyIdentity/isTrueShinyPet/reverse-shiny-hasShiny-false-false', module: MODULE_SHINY_IDENTITY, entry: 'isTrueShinyPet', op: 'isTrueShinyPet',
    args: () => [identityPet(3, true), identityMap({ gameId: 3, hasShiny: false, form: '普通形态' })],
    note: '反向: isShiny=true 但图鉴登记 hasShiny=false -> false',
  },
  {
    id: 'shinyIdentity/isTrueShinyPet/S0-shiny-uncatalogued-true', module: MODULE_SHINY_IDENTITY, entry: 'isTrueShinyPet', op: 'isTrueShinyPet',
    args: () => [identityPet(999, true), identityMap({ gameId: 1, hasShiny: true })],
    note: 'S0: isShiny=true + 图鉴未收录该 gameId（entry undefined）-> 按自身异色标记 true',
  },
  {
    id: 'shinyIdentity/isTrueShinyPet/S1-shiny-alternate-form-true', module: MODULE_SHINY_IDENTITY, entry: 'isTrueShinyPet', op: 'isTrueShinyPet',
    args: () => [identityPet(4, true), identityMap({ gameId: 4, hasShiny: true, form: '磨损的样子' })],
    note: 'S1: isShiny=true + 图鉴多形态（非首领）条目 -> 各形态独立，true',
  },

  {
    id: 'shinyIdentity/shinyLineageKey/S0-undefined-null', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageKey', op: 'shinyLineageKey',
    args: () => [undefined], note: 'S0: entry undefined -> null',
  },
  {
    id: 'shinyIdentity/shinyLineageKey/S0-eggGameId-null-null', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageKey', op: 'shinyLineageKey',
    args: () => [identityEntry({ gameId: 10, key: 'k10', eggGameId: null, evolutionId: '10x' })],
    note: 'S0: eggGameId=null（无蛋归属形态）即使有 evolutionId 也返回 null',
  },
  {
    id: 'shinyIdentity/shinyLineageKey/S1-evolutionId', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageKey', op: 'shinyLineageKey',
    args: () => [identityEntry({ gameId: 11, key: 'k11', eggGameId: 11, evolutionId: '13b' })],
    note: 'S1: 有 eggGameId 与 evolutionId -> `${eggGameId}:${evolutionId}` = 11:13b',
  },
  {
    id: 'shinyIdentity/shinyLineageKey/boundary-key-fallback', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageKey', op: 'shinyLineageKey',
    args: () => [identityEntry({ gameId: 13, key: 'k13', eggGameId: 11, evolutionId: undefined })],
    note: '边界: 无 evolutionId，落到 key -> 11:k13',
  },
  {
    id: 'shinyIdentity/shinyLineageKey/boundary-gameId-fallback', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageKey', op: 'shinyLineageKey',
    args: () => [identityEntry({ gameId: 14, key: undefined, eggGameId: 12, evolutionId: undefined })],
    note: '边界: 无 evolutionId 且 key undefined，落到 gameId -> 12:14',
  },
  {
    id: 'shinyIdentity/shinyLineageKey/boundary-zero-egg-id-is-not-null', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageKey', op: 'shinyLineageKey',
    args: () => [identityEntry({ gameId: 0, key: 'k0', eggGameId: 0, evolutionId: '0e' })],
    note: '边界: eggGameId=0 不是 null/undefined（仅 == null 才返回 null）-> 0:0e',
  },
  {
    id: 'shinyIdentity/shinyLineageKey/S0-missing-eggGameId-null', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageKey', op: 'shinyLineageKey',
    args: () => [{ gameId: 9, key: 'k9' }], note: 'S0: entry 缺 eggGameId（undefined）-> null',
  },

  {
    id: 'shinyIdentity/shinyLineageOfPet/S0-missing-gameId-null', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageOfPet', op: 'shinyLineageOfPet',
    args: () => [{ gameId: 999 }, identityMap(identityEntry({ gameId: 11, key: 'k11', eggGameId: 11, evolutionId: '13b' }))],
    note: 'S0: Map 中无该 pet.gameId -> entry undefined -> null',
  },
  {
    id: 'shinyIdentity/shinyLineageOfPet/S1-evolutionId', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageOfPet', op: 'shinyLineageOfPet',
    args: () => [{ gameId: 11 }, identityMap(identityEntry({ gameId: 11, key: 'k11', eggGameId: 11, evolutionId: '13b' }))],
    note: 'S1: Map 命中且 entry 有 eggGameId+evolutionId -> 11:13b',
  },
  {
    id: 'shinyIdentity/shinyLineageOfPet/boundary-key-fallback', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageOfPet', op: 'shinyLineageOfPet',
    args: () => [{ gameId: 13 }, identityMap(identityEntry({ gameId: 13, key: 'k13', eggGameId: 11, evolutionId: undefined }))],
    note: '边界: Map 命中但无 evolutionId，落到 key -> 11:k13',
  },
  {
    id: 'shinyIdentity/shinyLineageOfPet/boundary-gameId-fallback', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageOfPet', op: 'shinyLineageOfPet',
    args: () => [{ gameId: 14 }, identityMap(identityEntry({ gameId: 14, key: undefined, eggGameId: 12, evolutionId: undefined }))],
    note: '边界: Map 命中且 evolutionId/key 都缺，落到 gameId -> 12:14',
  },
  {
    id: 'shinyIdentity/shinyLineageOfPet/S0-eggGameId-null-null', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageOfPet', op: 'shinyLineageOfPet',
    args: () => [{ gameId: 15 }, identityMap(identityEntry({ gameId: 15, key: 'k15', eggGameId: null, evolutionId: '15' }))],
    note: 'S0: Map 命中但 eggGameId=null -> null',
  },
  {
    id: 'shinyIdentity/shinyLineageOfPet/boundary-zero-egg-id-is-not-null', module: MODULE_SHINY_IDENTITY, entry: 'shinyLineageOfPet', op: 'shinyLineageOfPet',
    args: () => [{ gameId: 0 }, identityMap(identityEntry({ gameId: 0, key: 'k0', eggGameId: 0, evolutionId: '0e' }))],
    note: '边界: gameId=0/eggGameId=0 有效（非 nullish）-> 0:0e',
  },

  /* ===================== genderRatio.ts ===================== */
  {
    id: 'genderRatio/genderShareOf/S0-undefined-male', module: MODULE_GENDER_RATIO, entry: 'genderShareOf', op: 'genderShareOf',
    args: () => [undefined, '公'], note: 'S0: species undefined + 公 -> 缺数据按 5:5 兜底 0.5',
  },
  {
    id: 'genderRatio/genderShareOf/S0-missing-ratio-female', module: MODULE_GENDER_RATIO, entry: 'genderShareOf', op: 'genderShareOf',
    args: () => [{}, '母'], note: 'S0: species 缺 genderRatio + 母 -> 0.5',
  },
  {
    id: 'genderRatio/genderShareOf/S1-five-five-male', module: MODULE_GENDER_RATIO, entry: 'genderShareOf', op: 'genderShareOf',
    args: () => [genderSpecies(5, 5), '公'], note: 'S1: 5:5 标准比出公 -> 5/(5+5)=0.5',
  },
  {
    id: 'genderRatio/genderShareOf/S1-eight-two-male', module: MODULE_GENDER_RATIO, entry: 'genderShareOf', op: 'genderShareOf',
    args: () => [genderSpecies(8, 2), '公'], note: 'S1: 8:2 公多出公 -> 8/10=0.8',
  },
  {
    id: 'genderRatio/genderShareOf/S1-eight-two-female', module: MODULE_GENDER_RATIO, entry: 'genderShareOf', op: 'genderShareOf',
    args: () => [genderSpecies(8, 2), '母'], note: 'S1: 8:2 公多出母 -> 2/10=0.2',
  },
  {
    id: 'genderRatio/genderShareOf/boundary-ten-zero-male-one', module: MODULE_GENDER_RATIO, entry: 'genderShareOf', op: 'genderShareOf',
    args: () => [genderSpecies(10, 0), '公'], note: '边界: 10:0 全公出公 -> 10/10=1',
  },
  {
    id: 'genderRatio/genderShareOf/reverse-ten-zero-female-zero', module: MODULE_GENDER_RATIO, entry: 'genderShareOf', op: 'genderShareOf',
    args: () => [genderSpecies(10, 0), '母'], note: '反向: 10:0 全公出母 -> 0/10=0',
  },
  {
    id: 'genderRatio/genderShareOf/boundary-zero-total-fallback', module: MODULE_GENDER_RATIO, entry: 'genderShareOf', op: 'genderShareOf',
    args: () => [genderSpecies(0, 0), '公'], note: '边界: male+female=0 无有效比例 -> 按缺数据 5:5 兜底 0.5',
  },

  {
    id: 'genderRatio/canProduceGender/S0-undefined-male-true', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [undefined, '公'], note: 'S0: species undefined 缺数据按 5:5，出公 0.5>0.2 -> true',
  },
  {
    id: 'genderRatio/canProduceGender/S0-missing-ratio-female-true', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [{}, '母'], note: 'S0: species 缺 genderRatio，出母 0.5>0 -> true',
  },
  {
    id: 'genderRatio/canProduceGender/S0-maleCapable-false-only-male-false', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [{ maleCapable: false }, '公'], note: 'S0: 只有 maleCapable=false 无性别比例，种公路线硬排除 -> false',
  },
  {
    id: 'genderRatio/canProduceGender/S0-maleCapable-false-only-female-true', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [{ maleCapable: false }, '母'], note: 'S0: 只有 maleCapable=false，母本路线不受该标志影响（缺比例按 5:5）-> true',
  },
  {
    id: 'genderRatio/canProduceGender/reverse-zero-male-false', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [genderSpecies(0, 10), '公'], note: '反向: 0 公（0:10）不参与种公路线 -> false',
  },
  {
    id: 'genderRatio/canProduceGender/boundary-two-eight-scarce-male-false', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [genderSpecies(2, 8), '公'], note: '边界: 少公 2:8 出公 share=0.2 不大于阈值 0.2 -> false',
  },
  {
    id: 'genderRatio/canProduceGender/S1-eight-two-male-true', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [genderSpecies(8, 2), '公'], note: 'S1: 8:2 公多出公 share=0.8>0.2 -> true',
  },
  {
    id: 'genderRatio/canProduceGender/S1-eight-two-female-true', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [genderSpecies(8, 2), '母'], note: 'S1: 8:2 母少但仍可产母 share=0.2>0 -> true',
  },
  {
    id: 'genderRatio/canProduceGender/reverse-ten-zero-female-false', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [genderSpecies(10, 0), '母'], note: '反向: 10:0 全公出母 share=0 -> 母本路线 false',
  },
  {
    id: 'genderRatio/canProduceGender/boundary-ten-zero-male-true', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [genderSpecies(10, 0), '公'], note: '边界: 10:0 全公出公 share=1>0.2 -> 种公路线 true',
  },
  {
    id: 'genderRatio/canProduceGender/boundary-maleCapable-false-ratio-male-false', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [genderSpecies(8, 2, { maleCapable: false }), '公'], note: '边界/实测 TS 口径: 比例 8:2 看似可出公，但 maleCapable=false 硬标志 -> 种公 false',
  },
  {
    id: 'genderRatio/canProduceGender/boundary-maleCapable-false-ratio-female-true', module: MODULE_GENDER_RATIO, entry: 'canProduceGender', op: 'canProduceGender',
    args: () => [genderSpecies(8, 2, { maleCapable: false }), '母'], note: '边界/实测 TS 口径: maleCapable=false 只作用于种公路线，母本看 share=0.2>0 -> true',
  },

  {
    id: 'genderRatio/genderFactorOf/S0-undefined-female-one', module: MODULE_GENDER_RATIO, entry: 'genderFactorOf', op: 'genderFactorOf',
    args: () => [undefined, '母'], note: 'S0: species undefined -> share 0.5 / 0.5 = 1',
  },
  {
    id: 'genderRatio/genderFactorOf/S0-missing-ratio-male-one', module: MODULE_GENDER_RATIO, entry: 'genderFactorOf', op: 'genderFactorOf',
    args: () => [{}, '公'], note: 'S0: 缺 genderRatio -> 0.5 / 0.5 = 1',
  },
  {
    id: 'genderRatio/genderFactorOf/S1-eight-two-male', module: MODULE_GENDER_RATIO, entry: 'genderFactorOf', op: 'genderFactorOf',
    args: () => [genderSpecies(8, 2), '公'], note: 'S1: 8:2 出公折算系数 0.8 / 0.5 = 1.6',
  },
  {
    id: 'genderRatio/genderFactorOf/S1-eight-two-female', module: MODULE_GENDER_RATIO, entry: 'genderFactorOf', op: 'genderFactorOf',
    args: () => [genderSpecies(8, 2), '母'], note: 'S1: 8:2 出母折算系数 0.2 / 0.5 = 0.4',
  },
  {
    id: 'genderRatio/genderFactorOf/boundary-five-five-male-one', module: MODULE_GENDER_RATIO, entry: 'genderFactorOf', op: 'genderFactorOf',
    args: () => [genderSpecies(5, 5), '公'], note: '边界: 5:5 标准比折算系数 0.5 / 0.5 = 1',
  },
  {
    id: 'genderRatio/genderFactorOf/boundary-ten-zero-female-zero', module: MODULE_GENDER_RATIO, entry: 'genderFactorOf', op: 'genderFactorOf',
    args: () => [genderSpecies(10, 0), '母'], note: '边界: 10:0 全公出母 share=0 -> 折算系数 0',
  },
  {
    id: 'genderRatio/genderFactorOf/boundary-six-four-male', module: MODULE_GENDER_RATIO, entry: 'genderFactorOf', op: 'genderFactorOf',
    args: () => [genderSpecies(6, 4), '公'], note: '边界: 6:4 出公 share=0.6 -> 系数 0.6 / 0.5 = 1.2',
  },
  {
    id: 'genderRatio/genderFactorOf/boundary-zero-total-female-one', module: MODULE_GENDER_RATIO, entry: 'genderFactorOf', op: 'genderFactorOf',
    args: () => [genderSpecies(0, 0), '母'], note: '边界: 总比例 0 按缺数据兜底 share=0.5 -> 系数 1',
  },

  {
    id: 'genderRatio/isSkewedGender/S0-undefined-false', module: MODULE_GENDER_RATIO, entry: 'isSkewedGender', op: 'isSkewedGender',
    args: () => [undefined], note: 'S0: species undefined 无比例 -> 非标准 false',
  },
  {
    id: 'genderRatio/isSkewedGender/S0-missing-ratio-false', module: MODULE_GENDER_RATIO, entry: 'isSkewedGender', op: 'isSkewedGender',
    args: () => [{}], note: 'S0: 缺 genderRatio -> false',
  },
  {
    id: 'genderRatio/isSkewedGender/S1-five-five-false', module: MODULE_GENDER_RATIO, entry: 'isSkewedGender', op: 'isSkewedGender',
    args: () => [genderSpecies(5, 5)], note: 'S1: 5:5 标准比 male===female -> false',
  },
  {
    id: 'genderRatio/isSkewedGender/S1-eight-two-true', module: MODULE_GENDER_RATIO, entry: 'isSkewedGender', op: 'isSkewedGender',
    args: () => [genderSpecies(8, 2)], note: 'S1: 8:2 非标准比 male!==female -> true',
  },
  {
    id: 'genderRatio/isSkewedGender/boundary-seven-seven-false', module: MODULE_GENDER_RATIO, entry: 'isSkewedGender', op: 'isSkewedGender',
    args: () => [genderSpecies(7, 7)], note: '边界: 7:7 不是 10 分制但公母相等 -> false（只看 male!==female）',
  },
  {
    id: 'genderRatio/isSkewedGender/S0-maleCapable-false-only-false', module: MODULE_GENDER_RATIO, entry: 'isSkewedGender', op: 'isSkewedGender',
    args: () => [{ maleCapable: false }], note: 'S0/实测 TS 口径: 只有 maleCapable=false 无 genderRatio -> false',
  },
  {
    id: 'genderRatio/isSkewedGender/boundary-ten-zero-true', module: MODULE_GENDER_RATIO, entry: 'isSkewedGender', op: 'isSkewedGender',
    args: () => [genderSpecies(10, 0)], note: '边界: 10:0 全公 -> true',
  },

  /* ===================== suggestions.ts ===================== */
  {
    id: 'suggestions/computeStudRecommendations/S0-empty', module: MODULE_SUGGESTIONS, entry: 'computeStudRecommendations', op: 'computeStudRecommendations',
    args: () => [[]], note: 'S0: wishes 空数组 -> 空推荐数组 []',
  },
  {
    id: 'suggestions/computeStudRecommendations/S1-single', module: MODULE_SUGGESTIONS, entry: 'computeStudRecommendations', op: 'computeStudRecommendations',
    args: () => [[swapWish({ gameId: 101, displayName: '雪绒鸟_夏天的样子', fillGroups: [2], groupLabels: ['巨灵组'], natureName: '固执', grade: '大婉' })]],
    note: 'S1: 单条 wish -> 单条推荐，displayName 取 suggested.displayName「雪绒鸟_夏天的样子」，id=gameId|natureName|grade|fillGroups.join(+)',
  },
  {
    id: 'suggestions/computeStudRecommendations/S1-aggregate-same-key', module: MODULE_SUGGESTIONS, entry: 'computeStudRecommendations', op: 'computeStudRecommendations',
    args: () => [[
      swapWish({ gameId: 101, displayName: '雪绒鸟_夏天的样子', fillGroups: [2, 4], groupLabels: ['巨灵组', '魔力组'], natureName: '固执', grade: '大婉' }),
      swapWish({ gameId: 101, displayName: '雪绒鸟_本来的样子', fillGroups: [13, 2], groupLabels: ['海洋组', '巨灵组'], natureName: '固执', grade: '大婉' }),
    ]],
    note: 'S1: 同 gameId+natureName+grade 的两条缺口聚合为一条；groupIds 取并集且保序 [2,4,13]，groupLabels 并集保序 [巨灵组,魔力组,海洋组]，重复的 2/巨灵组不重复追加；id 用首条 fillGroups [2,4]；displayName 保留首条',
  },
  {
    id: 'suggestions/computeStudRecommendations/boundary-diff-grade-not-merged', module: MODULE_SUGGESTIONS, entry: 'computeStudRecommendations', op: 'computeStudRecommendations',
    args: () => [[
      swapWish({ gameId: 102, displayName: '地鼠_枯水期', fillGroups: [2], groupLabels: ['巨灵组'], natureName: '固执', grade: '大婉' }),
      swapWish({ gameId: 102, displayName: '地鼠_枯水期', fillGroups: [2], groupLabels: ['巨灵组'], natureName: '固执', grade: '小婉' }),
    ]],
    note: '边界: 同 gameId+natureName 但 grade 不同（大婉/小婉）-> 不聚合，输出两条',
  },
  {
    id: 'suggestions/computeStudRecommendations/boundary-diff-nature-not-merged', module: MODULE_SUGGESTIONS, entry: 'computeStudRecommendations', op: 'computeStudRecommendations',
    args: () => [[
      swapWish({ gameId: 103, displayName: '海盔虫_本来的样子', fillGroups: [13], groupLabels: ['海洋组'], natureName: '固执', grade: '大婉' }),
      swapWish({ gameId: 103, displayName: '海盔虫_本来的样子', fillGroups: [13], groupLabels: ['海洋组'], natureName: '开朗', grade: '大婉' }),
    ]],
    note: '边界: 同 gameId+grade 但 natureName 不同（固执/开朗）-> 不聚合，输出两条',
  },
  {
    id: 'suggestions/computeStudRecommendations/boundary-display-name-first-wins', module: MODULE_SUGGESTIONS, entry: 'computeStudRecommendations', op: 'computeStudRecommendations',
    args: () => [[
      swapWish({ gameId: 202, displayName: '地鼠_枯水期', fillGroups: [13], groupLabels: ['海洋组'], natureName: '开朗', grade: '大婉' }),
      swapWish({ gameId: 202, displayName: '地鼠_本来的样子', fillGroups: [2], groupLabels: ['巨灵组'], natureName: '开朗', grade: '大婉' }),
    ]],
    note: '边界: 同 key 聚合时 displayName 取首条 suggested.displayName「地鼠_枯水期」，组别仍并集保序 [13,2] / [海洋组,巨灵组]',
  },

  {
    id: 'suggestions/emptyRecommendationsNote/S0-zero-groups', module: MODULE_SUGGESTIONS, entry: 'emptyRecommendationsNote', op: 'emptyRecommendationsNote',
    args: () => [{ groupCount: 0, passedGroups: 0 }], note: 'S0: groupCount=0（无目标）-> 非全通话术「当前没有要换的缺口」',
  },
  {
    id: 'suggestions/emptyRecommendationsNote/S1-all-passed', module: MODULE_SUGGESTIONS, entry: 'emptyRecommendationsNote', op: 'emptyRecommendationsNote',
    args: () => [{ groupCount: 3, passedGroups: 3 }], note: 'S1: groupCount>0 且 passedGroups===groupCount -> 「种公网络已全通，没有要补的缺口」',
  },
  {
    id: 'suggestions/emptyRecommendationsNote/reverse-some-gaps', module: MODULE_SUGGESTIONS, entry: 'emptyRecommendationsNote', op: 'emptyRecommendationsNote',
    args: () => [{ groupCount: 3, passedGroups: 2 }], note: '反向: 有组未通过（2<3）-> 「当前没有要换的缺口」',
  },
  {
    id: 'suggestions/emptyRecommendationsNote/boundary-zero-groups-one-passed', module: MODULE_SUGGESTIONS, entry: 'emptyRecommendationsNote', op: 'emptyRecommendationsNote',
    args: () => [{ groupCount: 0, passedGroups: 1 }], note: '边界: groupCount=0 即使 passedGroups=1 也不触发全通 -> 普通空提示',
  },
  {
    id: 'suggestions/emptyRecommendationsNote/boundary-passed-exceeds-groups', module: MODULE_SUGGESTIONS, entry: 'emptyRecommendationsNote', op: 'emptyRecommendationsNote',
    args: () => [{ groupCount: 3, passedGroups: 4 }], note: '边界: passedGroups>groupCount 仅严格相等才算全通 -> 普通空提示',
  },

  {
    id: 'suggestions/studEmptyNote/S0-no-data', module: MODULE_SUGGESTIONS, entry: 'studEmptyNote', op: 'studEmptyNote',
    args: () => [{ hasData: false, stud: { groupCount: 0, passedGroups: 0 } }], note: 'S0: hasData=false（无数据）-> 「采集或同步数据后给出建议」',
  },
  {
    id: 'suggestions/studEmptyNote/reverse-no-data-beats-all-passed', module: MODULE_SUGGESTIONS, entry: 'studEmptyNote', op: 'studEmptyNote',
    args: () => [{ hasData: false, stud: { groupCount: 3, passedGroups: 3 } }], note: '反向: hasData=false 优先级高于全通 -> 仍是无数据话术',
  },
  {
    id: 'suggestions/studEmptyNote/S0-no-targets', module: MODULE_SUGGESTIONS, entry: 'studEmptyNote', op: 'studEmptyNote',
    args: () => [{ hasData: true, stud: { groupCount: 0, passedGroups: 0 } }], note: 'S0: hasData=true 且 groupCount=0（没设有效目标）-> 提示先在看板勾目标档位、覆盖度勾蛋组',
  },
  {
    id: 'suggestions/studEmptyNote/S1-all-passed', module: MODULE_SUGGESTIONS, entry: 'studEmptyNote', op: 'studEmptyNote',
    args: () => [{ hasData: true, stud: { groupCount: 2, passedGroups: 2 } }], note: 'S1: hasData=true 且 groupCount>0 全通过 -> 「种公网络已全通，没有要补的缺口」',
  },
  {
    id: 'suggestions/studEmptyNote/reverse-some-gaps', module: MODULE_SUGGESTIONS, entry: 'studEmptyNote', op: 'studEmptyNote',
    args: () => [{ hasData: true, stud: { groupCount: 2, passedGroups: 1 } }], note: '反向: hasData=true、有目标但未全通 -> 「当前没有要换的缺口」',
  },
  {
    id: 'suggestions/studEmptyNote/boundary-zero-groups-one-passed', module: MODULE_SUGGESTIONS, entry: 'studEmptyNote', op: 'studEmptyNote',
    args: () => [{ hasData: true, stud: { groupCount: 0, passedGroups: 1 } }], note: '边界: hasData=true、groupCount=0 优先判无目标（不看 passedGroups=1）-> 勾目标提示',
  },

  {
    id: 'suggestions/findUncataloguedCount/S0-empty-owned', module: MODULE_SUGGESTIONS, entry: 'findUncataloguedCount', op: 'findUncataloguedCount',
    args: () => [[], new Set()], note: 'S0: 空 owned + 空 speciesGameIds -> 0',
  },
  {
    id: 'suggestions/findUncataloguedCount/S0-empty-species-catalog', module: MODULE_SUGGESTIONS, entry: 'findUncataloguedCount', op: 'findUncataloguedCount',
    args: () => [[101, 102], new Set()], note: 'S0: speciesGameIds 为空，owned 两只全部未收录 -> 2',
  },
  {
    id: 'suggestions/findUncataloguedCount/S1-all-catalogued-duplicates', module: MODULE_SUGGESTIONS, entry: 'findUncataloguedCount', op: 'findUncataloguedCount',
    args: () => [[101, 102, 101], new Set([101, 102, 103])], note: 'S1: owned 全部收录（含重复 101）-> 0',
  },
  {
    id: 'suggestions/findUncataloguedCount/S1-partial', module: MODULE_SUGGESTIONS, entry: 'findUncataloguedCount', op: 'findUncataloguedCount',
    args: () => [[101, 102, 103, 999], new Set([101, 103])], note: 'S1: 部分未收录：102 与 999 不在图鉴集合 -> 2',
  },
  {
    id: 'suggestions/findUncataloguedCount/boundary-empty-owned-nonempty-set', module: MODULE_SUGGESTIONS, entry: 'findUncataloguedCount', op: 'findUncataloguedCount',
    args: () => [[], new Set([101])], note: '边界: owned 为空但图鉴集合非空 -> 0',
  },
  {
    id: 'suggestions/findUncataloguedCount/boundary-duplicates-uncatalogued', module: MODULE_SUGGESTIONS, entry: 'findUncataloguedCount', op: 'findUncataloguedCount',
    args: () => [[101, 999, 999, 102], new Set([101])], note: '边界: 未收录的重复条目逐项计数（999 出现两次各算一次）-> 3',
  },
];
