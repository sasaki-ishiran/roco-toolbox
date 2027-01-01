import { frozen } from './frozen-suites.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const mother = { account: '甲', gameId: 201, name: '甲兽', gender: '母', nature: '开朗', medalBody: '大块头', voiceDb: 100 };
const father = { ...mother, gender: '公', nature: '固执' };
const stud = { ...father, account: '乙', nature: '开朗', captureId: 'id1' };
const pets = [mother, father, stud];
const slot = { grade: '大婉', groupId: 2, natureId: 3, natureName: '开朗' };
const candidates = [father, stud].map((pet, petIndex) => ({ ...pet, petIndex, key: 'id' + petIndex,
  grade: slot.grade, isShiny: false, isColorful: false }));
const cell = { ...slot, targeted: true, candidates };
const species = [{ gameId: 201, eggGroups: [1, 2, 16, 15], maleCapable: true },
  { gameId: 202, eggGroups: [3], maleCapable: false }];
const group = { chainKey: 'egg:201', eggGameId: 201, collected: true, quality: true, motherClass: '大婉',
  formLabel: '甲兽', number: '201', eggGroups: [2], memberIndexes: [1, 0, 2] };
const criteria = { bodies: ['大块头'], voices: ['+100'] };
const type = 'roco-toolbox-backup';
const account = { accountName: '甲', gameId: '12', pets: [mother, null, { name: '' }],
  eggs: [{ petName: '甲兽', extra: 3 }], eggInventoryComplete: true };
const partners = new Map([['2', new Set(['3'])]]);
const origin = { x: 0, y: 0 };
const cases = {
  backup: {
    parseToolboxBackup: [[{}], [{ type, accounts: [null, account], targetMode: 'single', motherPlan: ['x', null] }],
      [{ type }], [{ type, accounts: [] }], [{ type: 'locke-toolbox-backup', accounts: [{ accountName: '乙', pets: [] }] }]],
  },
  motherCriteria: {
    countQualifiedMotherChains: [[[], [], criteria], [[group], pets, criteria],
      [[group], [mother, father, { ...mother, gameId: 202 }], { ...criteria, recommendedNatures: true }],
      [[group], [mother, father, { ...mother, gameId: 202 }], { ...criteria, recommendedNatures: true }, false]],
  },
  pokedex: {
    canPairWithSelection: [[partners, '9', ['2']], [partners, '3', ['2']], [new Map(), '3', []]],
  },
  recommendedNatures: {
    activeNatureOverrides: [[undefined], [{ 201: ['', '开朗', '开朗', ' 胆小 '], 202: [' '], 203: [] }]],
  },
  nestGeometry: {
    centerDistance: [[origin, origin], [origin, { x: 3, y: 4 }], [origin, { x: -8, y: 15 }]],
    nestsOverlap: [[origin, { x: 8, y: 0 }], [origin, { x: -7, y: 7 }]],
    nestsConnect: [[origin, { x: 18, y: 0 }], [origin, { x: 8, y: 15 }]],
  },
  studCoverage: {
    isGroupPassed: [[{ covered: 0, total: 0 }], [{ covered: 2, total: 2 }], [{ covered: 1, total: 2 }]],
    cellStateFor: [[[], slot], [[mother, father], slot], [pets, slot], [[mother, { ...father, account: '乙' }], slot]],
    ownerAccountFor: [[[mother], slot], [pets, slot], [[], slot]],
    buildCoverageIndex: [[[]], [species]],
    matchedPetsOfCell: [[pets, new Map(), slot, 'perfect'], [pets, new Map([[201, [2]]]), slot, 'perfect'],
      [[{ ...mother, voiceDb: 95 }], new Map([[201, [2]]]), slot, 'perfect']],
  },
  studMatrix: {
    studMatrixPickKey: [['大婉', 2, slot], ['大婉', 2, { ...slot, natureId: 0 }]],
    studMatrixPetKey: [[father, 3], [stud, 5]],
    representativeOf: [[cell, {}, '大婉'], [cell, { '大婉::2::3': 'id1' }, '大婉'],
      [{ ...cell, candidates: [] }, undefined, '大婉']],
  },
};

function evaluate(api, op, row) {
  const args = structuredClone(row);
  const reads = [];
  const [first, second] = args;
  if (op === 'countQualifiedMotherChains') {
    const onlyMother = args[3] ?? true;
    args[3] = id => { reads.push(id); return ['开朗']; };
    args.push(onlyMother);
  }
  if (op === 'cellStateFor') args.push(pet => { reads.push(first.indexOf(pet)); return true; });
  if (op === 'matchedPetsOfCell') args[1] = { gameToEggGroups: second, canBreedMale: () => true };
  let result;
  try {
    result = api[op](...args);
  } catch (error) {
    return { result: { error: error.message }, reads };
  }
  if (op === 'buildCoverageIndex') result = {
    groups: [...result.gameToEggGroups], capable: [201, 202, 999].map(gameId => result.canBreedMale({ gameId })),
  };
  if (op === 'representativeOf' && result !== null) {
    result = first.candidates.indexOf(result);
    assert.notEqual(result, -1, 'candidate identity');
  }
  if (op === 'matchedPetsOfCell') {
    result = result.map(pet => first.indexOf(pet));
    assert.ok(!result.includes(-1), 'pet identity');
  }
  if (op === 'parseToolboxBackup' && first.accounts?.[1] === second && first.accounts?.length === 1) {
    assert.deepEqual(result.accounts[0].eggs, []);
  }
  if (op === 'parseToolboxBackup' && first.accounts?.[1]?.eggs) {
    assert.equal(result.accounts[0].eggs, first.accounts[1].eggs);
  }
  return { result, reads };
}

const oracle = new Map(Object.entries(frozen('batch15')));
for (const mode of ['native', 'wasm']) {
  process.env.ROCO_TS_ORACLE = '0';
  if (mode === 'wasm') globalThis.__ROCO_WASM__ = readFileSync(new URL('../bridge/dist/roco.wasm', import.meta.url)).toString('base64');
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{ name: 'batch15-probe', transform(code, id) {
      if (id.endsWith('/src/shared/rustBridge.js')) return code.replace('export const invoke = resolveBridge();',
        'const real = resolveBridge(); export const invoke = real && ((op,args) => globalThis.__batch15(op,real(op,args)));');
    } }],
  });
  try {
    globalThis.__batch15 = (_, raw) => raw;
    for (const [file, suite] of Object.entries(cases)) {
      const api = await server.ssrLoadModule('/src/domain/' + file + '.ts');
      for (const [op, rows] of Object.entries(suite)) {
        await test(mode + ' ' + op, () => {
          let replay;
          const runs = rows.map((row, index) => {
            const raw = [];
            globalThis.__batch15 = (name, value) => {
              if (name === op) raw.push(structuredClone(value));
              return value;
            };
            const run = evaluate(api, op, row);
            {
              const invalid = op === 'parseToolboxBackup' && [0, 2, 3].includes(index);
              assert.equal(Boolean(run.result?.error), invalid, JSON.stringify(run));

              assert.ok(raw.length, op + ' missing call ' + index);
              assert.ok(raw.every(value => !value?.unsupported), op + ' unsupported ' + index);
              if (run.result?.error) assert.deepEqual(raw.at(-1), run.result);
              if (!index) replay = raw.at(-1);
            }
            return run;
          });
          {
            assert.notDeepEqual(runs[0].result, runs[1].result);
            if (op === 'cellStateFor') assert.deepEqual(runs.map(run => run.reads), [[], [0], [], [0]]);
            if (op === 'countQualifiedMotherChains') assert.deepEqual(runs.map(run => run.reads), [[], [], [201], [201, 201]]);
          }
          assert.deepEqual(runs, oracle.get(op));
          // A real bridge result for case zero must take priority over case one's TS answer.
          globalThis.__batch15 = (name, value) => name === op ? structuredClone(replay) : value;
          assert.deepEqual(evaluate(api, op, rows[1]).result, runs[0].result, op + ' ignored Rust');
        });
      }
    }
  } finally {
    await server.close();
    delete globalThis.__batch15;
    delete globalThis.__ROCO_WASM__;
    delete process.env.ROCO_TS_ORACLE;
  }
}
