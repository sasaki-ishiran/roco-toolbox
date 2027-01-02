import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withProbeServer } from './p3-delta-probe.mjs';

// Inputs, outputs, in-place edits, reference identity and errors frozen from origin/test 87e4c3b10.
const entries = JSON.parse(readFileSync(new URL('./golden/suites/stock-87e4c3b10.json', import.meta.url), 'utf8')).entries;
const plain = value => value === undefined ? value : JSON.parse(JSON.stringify(value));
for (const mode of ['native', 'wasm', 'missing']) {
  await withProbeServer(mode, async server => {
    const modules = {};
    for (const name of ['eggWorkflow','eggLabeling','eggPatrol','eggMatching']) {
      modules[name] = await server.ssrLoadModule('/src/shared/' + name + '.ts');
    }
    if (mode === 'missing') (await server.ssrLoadModule('/src/shared/rustBridge.js')).disconnect();
    for (const entry of entries) {
      await test(mode + ' stock ' + entry.id, () => {
        const api = modules[entry.module ?? 'eggWorkflow'];
        const args = structuredClone(entry.args);
        let invoked = false;
        globalThis.__p3 = (name, values, real) => {
          invoked ||= name === entry.op;
          return real(name, values);
        };
        const call = () => api[entry.fn ?? entry.op](...args);
        if (mode === 'missing') {
          return assert.throws(call, {name:'RocoBridgeError', reason:'bridge-unavailable'});
        }
        if (entry.error) assert.throws(call, {message:entry.error});
        else {
          const result = call();
          assert.deepEqual(plain(result), entry.result);
          assert.deepEqual(plain(args), entry.after);
          assert.equal(result === args[0], entry.same);
        }
        assert.ok(invoked, 'Rust invocation expected');
      });
    }
  });
}
