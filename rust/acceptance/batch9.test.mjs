import { frozen } from './frozen-suites.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { test } from 'node:test';


const bridgeReplacement =
  'const real=resolveBridge(); export const invoke=real && ((op,args)=>globalThis.__qaValue(op,real(op,args)));';

const normalize = value => value;
const species = [{ key: 'b', gameId: 102, name: '双组兽', number: '002', eggGroups: [2, 6] }];
const speciesByGameId = new Map([[102, { ...species[0], name: '显示名' }]]);
const pet = (account, patch = {}) => ({ gameId: 102, name: 'x', gender: '公', nature: '固执',
  account, medalBody: '大块头', voiceDb: 100, isShiny: false, ...patch });
const slot = (groupId, natureName, natureId = 0, grade = '大婉') => ({ groupId, natureName, natureId, grade });
const base = { slots: [], owned: [], species, speciesByGameId, eggGroupNames: { 2: '巨灵组' },
  grade: '大婉', mode: 'perfect' };
const full = { ...base, slots: [slot(6, '固执', 7), slot(2, '开朗'), slot(2, '固执'), slot(2, '固执'),
  slot(3, '大胆', 1, '小婉')], owned: [pet('张'), pet('阿', { captureId: 'capture_1_1', isShiny: true }),
    pet('乙', { weightPercent: 100, isColorful: true }), pet('甲', { nature: '开朗' }),
    pet('排除母', { gender: '母' }), pet('排除档', { voiceDb: -100 }), pet('排除性格', { nature: '大胆' })] };
const vectors = { buildStudMatrix: [
  [base], [full], [{ ...full, natureGroups: [{ label: '合并', natures: ['开朗', '固执'] },
    { label: '无关', natures: ['大胆'] }] }], [{ ...full, owned: full.owned.slice(4) }],
  [{ ...full, speciesByGameId: new Map(), natureGroups: [] }],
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
      name: 'bridge-result-probe-batch9',
      transform(code, id) {
        if (id.endsWith('/src/shared/rustBridge.js')) {
          return code.replace('export const invoke = resolveBridge();', bridgeReplacement);
        }
      },
    }],
  });
  try {
    const api = {};
    for (const name of ['studMatrix']) {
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

const ts = frozen('batch9');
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
      const [first, second] = runs[1].rows.map(row => row.cells.find(c => c.natureName === '固执').candidates);
      assert.equal(first.length, 3);
      assert.deepEqual(first, second);
      assert.notStrictEqual(first[0], second[0]);
      assert.deepEqual(probe, ts[op].runs[0]);
    });
  }
}
