import { frozen } from './frozen-suites.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const sp = { key: 'k', name: '甲兽', gameId: 201, number: '201', eggGameId: 201, eggGroups: [2],
  hasShiny: true, maleCapable: true, evolutionId: '甲', stage: 1, recommendedNatures: ['开朗'] };
const byId = new Map([[201, sp]]);
const mother = { gameId: 201, gender: '母', name: '甲兽', account: '甲', nature: '开朗',
  voiceDb: 100, weightPercent: 100, medalBody: '大块头', isShiny: true };
const father = { ...mother, captureId: 'father', gender: '公', nature: '固执' };
const ordinary = { ...mother, voiceDb: 20, weightPercent: 50, medalBody: '' };
const pets = [mother, father];
const mode = 'perfect';
const slot = { groupId: 2, natureId: 11, natureName: '开朗', grade: '大婉' };
const progress = { owned: [], species: [], eggGroupNames: { 2: '动物' }, slots: [], mode,
  motherCriteria: { voices: ['+100', '-100'], bodies: ['大块头', '小不点'] } };
const lord = { ...sp, form: '首领形态' };
const plan = { id: 'p', group: 'double', account: '甲', mother, motherKey: 'm', stud: father,
  studKey: 's', motherBase: sp, studBase: sp, evaluation: { state: 'gap' }, alternatives: [] };
const groups = [{ chainKey: 'egg:201', quality: true }, { chainKey: 'egg:202', quality: false }];
const range = { min: 5, max: 50 };
const cases = {
  petFilters: {
    matchesHeightRange: [[4, range], [5, range], [null, { min: 0, max: 100 }]],
    heightMetersOf: [[range, 0], [range, 50], [null, 80]],
    weightKgOf: [[{ small: 2, big: 4 }, 10], [{ small: 2, big: 4 }, 100], [null, null]],
    isSingleMedal: [['大婉'], ['+100'], [null]],
    gradeLabel: [['大婉', 'single'], ['大婉', mode], ['大块头', mode]],
    betterMotherClass: [[null, '其他'], ['大婉', '小粗'], [null, null]],
    classifyGrade: [[father, mode], [{ ...mother, voiceDb: -100 }, mode], [ordinary, mode]],
    classifyMother: [[ordinary, mode], [mother, mode], [father, mode]],
    matchesVoiceOption: [[95, '婉转声'], [96, '婉转声'], [100, '+100']],
    singleMedalsOfPet: [[ordinary], [mother]],
    matchesSingleMedal: [[ordinary, '+100'], [mother, '+100']],
    matchesTargetGrade: [[ordinary, '大婉', mode], [mother, '大婉', mode], [mother, '大块头', 'single']],
    countTargetMedals: [[[], mode], [pets, mode], [pets, 'single', '母']],
    targetBodyOfGrade: [['大婉'], ['小粗'], ['+100']],
    targetVoiceOfGrade: [['大婉'], ['小粗'], ['小不点']],
    chainKeyOf: [[undefined, 201], [sp, 201]],
    isPetGrade: [['其他'], ['大婉'], [null]],
    plannedAchievements: [[groups, []], [groups, ['egg:201', 'egg:202']]],
    groupMothersByEgg: [[[], new Map(), [], mode], [pets, byId, [sp], mode], [[], byId, [sp], mode]],
  },
  shinyIdentity: {
    isLordShinyForm: [[sp], [lord], [{ isLordEvolution: true }]],
    isTrueShinyForm: [[lord], [sp]],
    isShinyCapableSpecies: [[lord], [sp], [{ hasShiny: false }]],
  },
  shinyCollection: {
    shinyNatureTypeOf: [['开朗'], ['固执'], ['未知']],
    buildShinyTargets: [[[], []], [[sp], pets], [[sp], []]],
    meetsShinyTarget: [[ordinary, mode, '大婉'], [mother, mode, '大婉'], [father, 'single', '+100']],
    mainNatureChance: [['开朗', '固执', '胆小'], ['开朗', '固执', '开朗'], ['开朗', '开朗', '开朗']],
    qualityScore: [[ordinary], [father]],
    shinyPlansForView: [[[plan], { focus: 'studs' }], [[plan], { focus: 'all' }],
      [[{ ...plan, motherBase: lord }], { focus: 'all' }]],
    analyzeShinyMotherLineages: [[[], [], mode], [[sp], pets, mode], [[sp], [], mode]],
    buildShinyMotherGroups: [[[], [], mode], [[sp], pets, mode]],
    computeShinyCollectionProgress: [[progress], [{ ...progress, owned: pets, species: [sp], slots: [slot] }]],
  },
};

const time = '2026-12-20T00:00:00.000Z';
const options = { exportedAt: time, catalogVersion: 'v1' };
const snapshot = { exportedAt: time, importedAt: time, accountKey: 'uid:12', gameId: 12,
  accountName: '甲', eggs: [], pets, extra: { mustKeep: true } };
const changed = day => ({ ...snapshot, exportedAt: time.replace('-20T', '-' + day + 'T') });
const bonus = { ...mother, individualBonuses: [{ name: '力量', value: 5 }], rawFields: { bytes: { 14: ['abc'] } } };
const resource = { mode, catalogVersion: 'v1', species: [sp], snapshots: [snapshot], selectedAccountKeys: ['uid:12'] };
const stud = { ...resource, targetRevision: 3, target: { kind: 'stud', mode, catalogVersion: 'v1', slots: [slot] } };
Object.assign(cases, {
  nestGeometry: { checkLayout: [[[]], [[[{ x: 0, y: 0 }], [{ x: 3, y: 4 }]]]] },
  motherCriteria: {
    motherVoicesForMode: [['single'], [mode]],
    effectiveMotherVoices: [[[], mode], [['+100'], mode], [['+100'], 'single']],
  },
  motherNest: { recommendedNatureChance: [['开朗', '固执', []], ['开朗', '固执', ['固执']], ['开朗', '开朗', ['开朗']]] },
  demandCriteria: { matchesParentGrade: [[ordinary, { body: '满体重', voice: '+100' }], [mother, { body: '满体重', voice: '+100' }]] },
  studCoverage: { isStudCoverageComplete: [[{ cells: [] }], [{ cells: [{ state: 'covered' }] }], [null]] },
  pokedex: { sanitizeDualSelection: [[[1, 2], new Map(), ['1', '2']], [[1, 2], new Map([['1', new Set(['2'])]])]] },
  backup: {
    petIdentityOf: [[mother], [{ ...mother, captureId: 'capture' }], [{ ...mother, name: '' }]],
    buildBackup: [[[snapshot], { ...options, targetMode: 'single' }], [[snapshot], { ...options, targetMode: mode }],
      [[], options], [[snapshot], { ...options, motherPlan: ['egg:201'] }]],
    mergePetBonusFields: [[pets, [mother]], [pets, [bonus]], [[], []], [[mother, mother], [bonus]]],
    mergeImportedSnapshot: [[snapshot, snapshot], [snapshot, { ...snapshot, pets: [bonus] }], [snapshot, undefined]],
    mergeSnapshots: [[[snapshot], [changed(19)]], [[snapshot], [changed(21)]], [[], []],
      [[snapshot], [{ ...snapshot, accountKey: 'uid:13', gameId: 13 }]],
      [[snapshot], [snapshot], { tieBreak: 'incoming' }]],
  },
  motherResource: { buildMotherResource: [[{ ...resource, selectedAccountKeys: [] }], [resource]] },
  studResource: { buildStudResource: [[{ ...stud, target: { ...stud.target, slots: [] } }], [stud]] },
});

function evaluate(api, op, inputs) {
  const args = structuredClone(inputs);
  const naturesOf = () => ['开朗'];
  if (op === 'buildShinyTargets') args.push(naturesOf);
  if (op === 'computeShinyCollectionProgress') args[0].naturesOf = naturesOf;
  try {
    const result = api[op](...args);
    if (op === 'plannedAchievements') {
      return result.map(item => args[0].indexOf(item));
    }
    return result;
  } catch (error) {
    return { failure: error.message, code: error.code };
  }
}

// Run each case through the TS oracle and both real bridges. Replay case zero's
// raw output for case one to detect adapters that calculate and ignore Rust.
const oracle = new Map(Object.entries(frozen('batch14')));
const migratedSuites = new Set(['shinyCollection', 'shinyIdentity']);
for (const mode of ['native', 'wasm']) {
  process.env.ROCO_TS_ORACLE = '0';
  if (mode === 'wasm') globalThis.__ROCO_WASM__ = readFileSync(new URL('../bridge/dist/roco.wasm', import.meta.url)).toString('base64');
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{ name: 'batch14-probe', transform(code, id) {
      if (id.endsWith('/src/shared/rustBridge.js')) return code.replace('export const invoke = resolveBridge();',
        'const real = resolveBridge(); export const invoke = real && ((op,args) => globalThis.__batch14(op,real(op,args)));');
    } }],
  });
  try {
    globalThis.__batch14 = (_, raw) => raw;
    await test(mode + ' priorityStudIds', async () => {
      const expected = [3814, 3386, 3678, 3044, 3183, 3593, 3367];
      const calls = [];
      let reverse = false;
      globalThis.__batch14 = (op, value) => {
        if (op !== 'priorityStudIds') return value;
        calls.push(structuredClone(value));
        return reverse ? [...expected].reverse() : value;
      };
      try {
        const load = suffix => server.ssrLoadModule('/src/domain/studPriority.ts?' + suffix);
        assert.deepEqual((await load('ids')).PRIORITY_STUD_IDS, expected);
        assert.deepEqual(frozen('constants').priorityStudIds, expected);
        assert.deepEqual(calls, [expected]);
        reverse = true;
        assert.deepEqual((await load('reversed')).PRIORITY_STUD_IDS, [...expected].reverse());
      } finally { globalThis.__batch14 = (_, value) => value; }
    });
    for (const [file, suite] of Object.entries(cases)) {
      const api = await server.ssrLoadModule('/src/domain/' + file + '.ts');
      for (const [op, rows] of Object.entries(suite)) {
        const migrated = migratedSuites.has(file);
        await test((migrated ? 'migrated ' : '') + mode + ' ' + op, () => {
          const raw = [];
          const runs = rows.map((inputs, index) => {
            globalThis.__batch14 = (key, value) => {
              if (key === op) raw[index] = structuredClone(value);
              return value;
            };
            const result = evaluate(api, op, inputs);
            {
              assert.ok(index in raw, 'missing ' + op + ' case ' + index + ' ' + (result?.failure ?? ''));
              assert.ok(!raw[index]?.unsupported, 'unsupported ' + op + ' case ' + index);
            }
            return result;
          });
          if (!migrated) {
            runs.forEach((result, i) => {
              const errorExpected = file.endsWith('Resource') && i === 0;
              assert.equal(Boolean(result?.failure), errorExpected, op + ' ' + JSON.stringify(result));
            });
            assert.notDeepEqual(runs[0], runs[1]);
          }
          if (migrated) {
            // 去 TS 兼容后没有 TS oracle：native 真桥建立基线，wasm 必须逐值等价；探针仍验证桥结果被真正消费。
            for (const r of runs) assert.ok(!r?.failure, op + ' ' + JSON.stringify(r));
            if (mode === 'native') oracle.set(op, runs);
            else assert.deepEqual(runs, oracle.get(op));
          } else {
            assert.deepEqual(runs, oracle.get(op));
          }
          globalThis.__batch14 = (key, value) => key === op ? structuredClone(raw[0]) : value;
          assert.deepEqual(evaluate(api, op, rows[1]), runs[0], op + ' ignored Rust result');
        });
      }
    }
  } finally {
    await server.close();
    delete globalThis.__batch14;
    delete globalThis.__ROCO_WASM__;
    delete process.env.ROCO_TS_ORACLE;
  }
}

