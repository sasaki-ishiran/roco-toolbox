import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withProbeServer } from './p3-delta-probe.mjs';

import { decodeValue } from './golden-harness.mjs';

// Catalog baseline 87e4c3b10, with the two option lists updated from 811db5c41.
const entries = JSON.parse(readFileSync(new URL('./golden/suites/catalog-87e4c3b10.json', import.meta.url), 'utf8')).entries;
const filters = JSON.parse(readFileSync(new URL('./golden/suites/bless-811db5c41.json', import.meta.url), 'utf8'));
for (const entry of filters.entries) entries.push({ ...entry, args: decodeValue(entry.args) });
const plain = value => JSON.parse(JSON.stringify(value));
for (const mode of ['native', 'wasm', 'missing']) {
  await withProbeServer(mode, async server => {
    // Pokedex loads bridge-backed constants before blessing exports can be tested.
    // Disconnect after startup to verify every call independently.
    if (mode === 'missing') {
      for (const mod of new Set(entries.map(e => e.mod))) await server.ssrLoadModule('/src/domain/' + mod + '.ts');
      (await server.ssrLoadModule('/src/shared/rustBridge.js')).disconnect();
    }
    for (const {mod, op, args, expect} of entries) {
      await test(mode + ' catalog ' + op + JSON.stringify(args), async () => {
        let invoked = false;
        globalThis.__p3 = (name, values, real) => {
          invoked ||= name === op;
          return real(name, values);
        };
        const api = await server.ssrLoadModule('/src/domain/' + mod + '.ts');
        invoked = false;
        const call = () => api[op](...args);
        if (mode === 'missing') return assert.throws(call, {name:'RocoBridgeError', reason:'bridge-unavailable'});
        const result = call();
        assert.deepEqual(plain(result), expect);
        if (op === 'filterBlessings') {
          for (const row of result) assert.ok(args[0].includes(row), 'preserve original item references');
        }
        assert.ok(invoked, 'Rust invocation expected');
      });
    }
  });
}
