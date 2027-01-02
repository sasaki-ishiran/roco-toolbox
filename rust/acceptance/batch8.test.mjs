import { frozen } from './frozen-suites.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { test } from 'node:test';


const bridgeReplacement =
  'const real=resolveBridge(); export const invoke=real && ((op,args)=>globalThis.__qaValue(op,real(op,args)));';

const normalize = value => {
  assert.ok(value instanceof Map);
  return [...value.entries()];
};
const species = [{ key: 'sea', gameId: 201, name: '海枝枝', number: '201',
  eggGameId: 201, eggGroups: [2, 6], stage: 1, maleCapable: true }];
const pet = (account, gender, patch = {}) => ({ gameId: 201, name: '海枝枝', gender,
  account, nature: '固执', voiceDb: 100, medalBody: '大块头', isShiny: false, ...patch });
const pets = [
  pet('张', '母', { captureId: 'capture_1_1' }), pet('张', '公', { nature: '开朗' }),
  pet('张', '公', { captureId: 'capture_1_2' }), pet('张', '公', { captureId: 'capture_1_3' }),
  pet('阿', '母'), pet('阿', '公'), pet('乙', '母'), pet('乙', '公', { nature: '开朗' }),
];
const cells = [6, 2, 6, 4].map(groupId => ({ groupId, natureName: '固执' }));
const vectors = { transferPairsForCells: [
  [[], [], '大婉', []], [pets, cells, '大婉', species],
  [[pet('甲', '母'), pet('乙', '公')], cells, '大婉', species],
  [pets, cells, '小粗', species], [pets, [{ groupId: 2, natureName: '开朗' }], '大婉', species],
  // Same egg and probability: the second entry must replace the single-group pair.
  [[pet('甲', '母'), pet('甲', '公')], [cells[1]], '大婉',
    [{ ...species[0], eggGroups: [2] }, species[0]]],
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
      name: 'bridge-result-probe-batch8',
      transform(code, id) {
        if (id.endsWith('/src/shared/rustBridge.js')) {
          return code.replace('export const invoke = resolveBridge();', bridgeReplacement);
        }
      },
    }],
  });
  try {
    const api = {};
    for (const name of ['studTransfer']) {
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

const ts = frozen('batch8');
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
