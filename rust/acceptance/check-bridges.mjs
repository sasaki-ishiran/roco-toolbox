import { frozen } from './frozen-suites.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { test } from 'node:test';

// First two inputs must produce distinct results: replay #0 on #1 to catch silent fallback.
//
// options.migrated: array/Set of suite keys (e.g. 'domain/importDiff') whose TS compatibility path has been
// removed (P1 de-TS-compat). Those suites are NOT run in 'ts' oracle mode (ROCO_TS_ORACLE=1 has no bridge and the
// production code throws bridge-unavailable by design). They run under both real bridge modes only:
//  - native: normal calls must all succeed and produce distinct results for inputs #0/#1; that run is the baseline.
//  - native + wasm: the bridge probe (replay of the first result) must be visible in the output (proves the wrapper
//    really calls the real bridge, no hidden pure implementation) and every normal result must equal the baseline.
export async function checkBridges(suiteName, suites, calls = {}, options = {}) {
  const reference = frozen(suiteName);
  const migrated = new Set(options.migrated ?? []);
  for (const mode of ['native', 'wasm']) {
    process.env.ROCO_TS_ORACLE = '0';
    if (mode === 'wasm') globalThis.__ROCO_WASM__ = readFileSync(new URL('../bridge/dist/roco.wasm', import.meta.url)).toString('base64');
    const server = await createServer({
      configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true },
      plugins: [{ name: 'bridge-probe', transform(code, id) {
        if (id.endsWith('/src/shared/rustBridge.js')) return code.replace('export const invoke = resolveBridge();',
          'const real=resolveBridge(); export const invoke=real && ((op,args)=>globalThis.__qaValue(op,real(op,args)));');
      } }],
    });
    try {
      for (const [path, tests] of Object.entries(suites)) {
        const api = await server.ssrLoadModule('/src/' + path + '.ts');
        for (const [op, inputs] of Object.entries(tests)) {
          let first;
          const seen = new Set();
          function run(i, replay = false) {
            globalThis.__qaValue = (name, result) => {
              if (name !== op) return result;
              assert.notEqual(result?.unsupported, true, 'unsupported ' + op);
              if (replay) return structuredClone(first);
              seen.add(i);
              if (!i) first = structuredClone(result);
              return result;
            };
            try {
              const args = structuredClone(inputs[i]);
              return calls[op] ? calls[op](api, ...args) : api[op](...args);
            }
            catch (error) { return { __error: error.message }; }
          }
          const runs = inputs.map((_, i) => run(i));
          if (migrated.has(path)) {
            // Real-bridge-only suite: the native normal run is the baseline (no TS oracle exists anymore).
            if (mode === 'native') {
              assert.equal(seen.size, inputs.length, 'missing Rust operation ' + op);
              assert.ok(runs.every(r => !r?.__error), op + JSON.stringify(runs));
              assert.notDeepEqual(runs[0], runs[1], op);
              inputs.oracle = runs;
            }
            assert.ok(inputs.oracle, 'native baseline missing for migrated ' + path + '#' + op);
            const probe = run(1, true);
            test('migrated ' + mode + ' ' + op, () => {
              assert.equal(seen.size, inputs.length, 'missing Rust operation ' + op);
              assert.deepEqual(runs, inputs.oracle, 'real-bridge results differ between native/wasm for ' + op);
              assert.deepEqual(probe, inputs.oracle[0], 'probe replay not reflected in wrapper output for ' + op);
            });
          } else {
            inputs.oracle = reference[op];
            assert.ok(inputs.oracle, 'missing frozen vectors: ' + op);
            assert.ok(inputs.oracle.every(r => !r?.__error), op);
            assert.notDeepEqual(inputs.oracle[0], inputs.oracle[1], op);
            const probe = run(1, true);
            test(mode + ' ' + op, () => {
              assert.equal(seen.size, inputs.length, 'missing Rust operation ' + op);
              assert.deepEqual(runs, inputs.oracle);
              assert.deepEqual(probe, inputs.oracle[0]);
            });
          }
        }
      }
    } finally {
      await server.close();
      delete process.env.ROCO_TS_ORACLE;
      delete globalThis.__qaValue;
      delete globalThis.__ROCO_WASM__;
    }
  }
}
