import { frozen } from './frozen-suites.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { test } from 'node:test';


const bridgeReplacement =
  'const real=resolveBridge(); export const invoke=real && ((op,args)=>globalThis.__qaValue(op,real(op,args)));';

const normalize = (value) => JSON.parse(JSON.stringify(value === undefined ? null : value));

// T-20261230-16. Exercise public entry points and replay empty bridge results.
const species = [{ key: 'pet-102', gameId: 102, name: '进化形', number: '102',
  eggGameId: 101, eggGroups: [2, 3], stage: 2, maleCapable: true }];
const pet = { gameId: 102, name: '进化形', gender: '公', nature: '开朗', voiceDb: 100,
  medalBody: '大块头', weightPercent: 100, isShiny: false, account: '同名' };
const time = '2026-12-30T00:00:00Z';
const snapshot = (id, patch) => ({ accountName: '同名', gameId: id, accountKey: 'uid:' + id,
  exportedAt: time, importedAt: time, pets: [{ ...pet, ...patch }], eggs: [] });
const cases = (criteria) => [
  [[], criteria, []],
  [[snapshot(1, { gender: '母' }), snapshot(2, {})], criteria, species],
  ...[{ gender: '母' }, { nature: '固执' }, { voiceDb: 99 }, { weightPercent: 99 },
      { gameId: 999 }].map(patch => [[snapshot(1, patch)], criteria, species]),
  [[snapshot(1, {})], { ...criteria, eggGameId: 777 }, species],
  [[snapshot(1, {})], { ...criteria, voice: '', body: '', nature: '' }, species],
];
const demand = { nature: '开朗', body: '满体重', voice: '+100' };
const vectors = {
  hasStockForDemand: cases({ ...demand, eggGameId: 101, gender: '公' }),
  hasStockForStudDemand: [...cases({ ...demand, eggGameId: -3 }),
    [[snapshot(1, {})], { ...demand, eggGameId: -4 }, species]],
};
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
      name: 'bridge-result-probe-batch7',
      transform(code, id) {
        if (id.endsWith('/src/shared/rustBridge.js')) {
          return code.replace('export const invoke = resolveBridge();', bridgeReplacement);
        }
      },
    }],
  });
  try {
    const api = {};
    for (const name of ['demandCriteria']) {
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
      results[op] = { runs, seen, probe };
    }
    return results;
  } finally {
    await server.close();
    delete globalThis.__qaValue;
    delete globalThis.__ROCO_WASM__;
    delete process.env.ROCO_TS_ORACLE;
  }
}

const ts = frozen('batch7');
for (const op of Object.keys(vectors)) {
  assert.equal(ts[op].seen, 0, 'TS oracle must not call invoke: ' + op);
  assert.ok(!ts[op].runs.some((r) => r && r.__error), 'TS oracle vector error for ' + op + ': ' + JSON.stringify(ts[op].runs));
  assert.notDeepEqual(ts[op].runs[0], ts[op].runs[1], 'empty and populated vectors must differ: ' + op);
}

for (const mode of ['native', 'wasm']) {
  const results = await evaluate(mode);
  for (const op of Object.keys(vectors)) {
    const { runs, seen, probe } = results[op];
    test(mode + ' ' + op, () => {
      assert.equal(ts[op].seen, 0);
      assert.ok(seen >= vectors[op].length, 'missing Rust operation ' + op);
      assert.deepEqual(runs, ts[op].runs);
      assert.deepEqual(probe, ts[op].runs[0]);
    });
  }
}
