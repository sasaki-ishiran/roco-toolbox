import { frozen } from './frozen-suites.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { test } from 'node:test';


const bridgeReplacement =
  'const real=resolveBridge(); export const invoke=real && ((op,args)=>globalThis.__qaValue(op,real(op,args)));';

const normalize = value => value;
const cell = { groupId: 2, natureName: '固执', grade: '大婉' };
const pet = (account, gameId, patch = {}) => ({ account, gameId, name: '兽' + gameId,
  gender: '公', nature: '固执', voiceDb: 100, medalBody: '大块头', isShiny: false, ...patch });
const owned = [pet('本', 101, { gender: '母' }), pet('外', 102),
  pet('本', 101, { isShiny: true, captureId: 'capture_1_1' }), pet('本', 103)];
const pair = (account, gameId, index, natureChance, patch = {}) => ({
  account, natureChance, grade: cell.grade, groupIds: [6, 2], natureName: cell.natureName,
  father: pet(account, gameId, { key: account + '#' + index, weightPercent: 97 }), ...patch,
});
const plan = (account, ...pairings) => ({ account, pairings });
const empty = { cell, accounts: ['本'], plans: [], owned: [], species: [] };
const species = [[101, '张'], [103, '阿'], [102, '王']].map(([gameId, name]) =>
  ({ key: String(gameId), gameId, name, number: String(gameId), eggGroups: [1, 2, 6] }));
const self = plan('本', pair('本', 101, 1, 0.3), pair('本', 101, 0, 0.6), pair('本', 103, 2, 0.6));
const abroad = plan('外', pair('外', 101, 9, 0.6), pair('外', 102, 0, 0.6),
  pair('外', 3386, 9, 0.3), pair('外', 3814, 9, 0.3, { father: { key: 'bad', gameId: 3814, name: '优先' } }));
const other = plan('乙', pair('乙', 102, 0, 0.3));
const miss = plan('本', pair('本', 101, 1, 0.6, { grade: '小粗' }),
  pair('本', 102, 0, 0.6, { groupIds: [6] }), pair('本', 103, 2, 0.6, { natureName: '开朗' }));
const vectors = { buildStudCandidates: [
  [empty], [{ ...empty, species, owned, plans: [other, abroad, self, miss] }],
  [{ ...empty, species, owned, plans: [self, abroad, other] }], [{ ...empty, owned, plans: [miss] }],
] };
async function evaluate(mode) {
  process.env.ROCO_TS_ORACLE = '0';
  if (mode === 'wasm') {
    globalThis.__ROCO_WASM__ = readFileSync(new URL('../bridge/dist/roco.wasm', import.meta.url)).toString('base64');
  }
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'bridge-result-probe-batch10',
      transform(code, id) {
        if (id.endsWith('/src/shared/rustBridge.js')) {
          return code.replace('export const invoke = resolveBridge();', bridgeReplacement);
        }
      },
    }],
  });
  try {
    const api = {};
    for (const name of ['studCandidates']) {
      Object.assign(api, await server.ssrLoadModule('/src/domain/' + name + '.ts'));
    }
    const results = {};
    for (const [op, inputs] of Object.entries(vectors)) {
      let empty, seen = 0;
      const adapt = (args) => args;
      const runs = inputs.map((args, i) => {
        globalThis.__qaValue = (name, value) => {
          if (name === op) {
            if (i === 0) empty = structuredClone(value);
            seen++;
          }
          return value;
        };
        try { return normalize(api[op](...adapt(args))); }
        catch (e) { return { __error: String(e && e.message || e) }; }
      });
      // Replay the actual empty Rust result on populated input: a call followed
      // by recomputation in TS would still return the populated result.
      globalThis.__qaValue = (name, value) =>
        name === op && empty !== undefined ? structuredClone(empty) : value;
      let probe;
      try { probe = normalize(api[op](...adapt(inputs[1]))); }
      catch (e) { probe = { __error: String(e && e.message || e) }; }
      // JSON cannot preserve object identity. TS uses owned.indexOf(pet) for this key.
      const samePet = pet('本', 101);
      let aliasCalls = 0;
      globalThis.__qaValue = (name, value) => {
        if (name === op) aliasCalls++;
        return value;
      };
      const alias = api[op]({ ...inputs[0][0], owned: [samePet, samePet],
        plans: [plan('本', pair('本', 101, 1, 0.6))] });
      results[op] = { runs, seen, probe, alias, aliasCalls };
    }
    return results;
  } finally {
    await server.close();
    delete globalThis.__qaValue;
    delete globalThis.__ROCO_WASM__;
    delete process.env.ROCO_TS_ORACLE;
  }
}

const ts = frozen('batch10');
for (const op of Object.keys(vectors)) {
  assert.equal(ts[op].seen, 0, 'TS oracle must not call invoke: ' + op);
  assert.ok(!ts[op].runs.some((r) => r && r.__error), 'TS oracle vector error for ' + op + ': ' + JSON.stringify(ts[op].runs));
  assert.notDeepEqual(ts[op].runs[0], ts[op].runs[1], 'empty and populated vectors must differ: ' + op);
}

for (const mode of ['native', 'wasm']) {
  const results = await evaluate(mode);
  for (const op of Object.keys(vectors)) {
    const { runs, seen, probe, alias, aliasCalls } = results[op];
    test(mode + ' repeated pet reference keeps TS indexOf semantics', () => {
      assert.ok(aliasCalls > 0, 'repeated pet must use Rust');
      assert.equal(alias[0].petKey, '本|101|0');
      assert.deepEqual(alias, ts[op].alias);
    });
    test(mode + ' ' + op, () => {
      assert.equal(ts[op].seen, 0);
      assert.ok(seen >= vectors[op].length, 'missing Rust operation ' + op);
      assert.deepEqual(runs, ts[op].runs);
      assert.deepEqual(probe, ts[op].runs[0]);
    });
  }
}
