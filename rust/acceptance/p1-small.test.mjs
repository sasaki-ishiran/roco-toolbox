import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { decodeArgs, loadAllEntries, openModules, replayEntry } from './golden-harness.mjs';
import { MIGRATED_SMALL } from './golden-scenarios.mjs';

const entries = loadAllEntries().filter(e => MIGRATED_SMALL.includes(e.module));
const probes = [...new Map(entries.map(e => [e.op, e])).values()];
const nullable = new Set(['shinyLineageKey', 'shinyLineageOfPet']);
const failure = (op, reason) => ({
  name: 'RocoBridgeError', op, reason, message: 'Rust 桥调用失败 op=' + op + ' reason=' + reason,
});

test('P1 small: all 14 public ops refuse missing bridge even with valid arguments', async () => {
  const handle = await openModules('ts');
  try {
    assert.equal(process.env.ROCO_TS_ORACLE, '1');
    assert.equal(handle.bridge.invoke, null);
    assert.equal(probes.length, 14);
    for (const entry of probes) {
      assert.deepEqual(replayEntry(handle.mods, entry).expect, {
        kind: 'error', ...failure(entry.op, 'bridge-unavailable'),
      }, entry.id);
    }
  } finally { await handle.close(); }
});

for (const mode of ['native', 'wasm']) {
  test('P1 small: ' + mode + ' frozen values and real rejection', async () => {
    const handle = await openModules(mode);
    try {
      assert.equal(typeof handle.bridge.invoke, 'function');
      if (mode === 'native') assert.equal(handle.evidence.nativeLoaded, true);
      else assert.ok(handle.evidence.wasmInstances > 0);
      assert.equal(entries.length, 93);
      for (const entry of entries) {
        assert.ok(entry.fileMigrated);
        assert.deepEqual(replayEntry(handle.mods, entry).expect, entry.expect, entry.id);
      }
      for (const [op, bad] of [['isLordShinyForm', { isLordEvolution: 1 }], ['isShinyCapableSpecies', { hasShiny: 'bad' }]]) {
        assert.deepEqual(handle.bridge.invoke(op, [bad]), { unsupported: true });
        assert.throws(() => handle.mods.shinyIdentity[op](bad), failure(op, 'unsupported'));
      }
      assert.throws(() => handle.mods.suggestions.studEmptyNote(null), {
        name: 'TypeError', message: "Cannot read properties of null (reading 'hasData')",
      });
    } finally { await handle.close(); }
  });
}

test('P1 small: malformed results cannot activate a fallback, nullable lineages preserve null', async () => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{ name: 'p1-small-result-only', transform(source, id) {
      if (id.endsWith('/src/shared/rustBridge.js')) return source.replace('export const invoke = resolveBridge();',
        'export const invoke = (op) => globalThis.__p1Small(op);');
    } }],
  });
  try {
    for (const entry of probes) {
      const api = await server.ssrLoadModule('/' + entry.module);
      const run = () => api[entry.entry](...decodeArgs(entry.args));
      for (const result of [undefined, { unsupported: true }, {}, null]) {
        globalThis.__p1Small = op => { assert.equal(op, entry.op); return result; };
        if (result === null && nullable.has(entry.op)) assert.equal(run(), null);
        else assert.throws(run, failure(entry.op, result === undefined || result?.unsupported ? 'unsupported' : 'invalid-result'));
      }
      const thrown = new TypeError('bridge failure');
      globalThis.__p1Small = () => { throw thrown; };
      assert.throws(run, err => err === thrown);
    }
  } finally {
    delete globalThis.__p1Small;
    await server.close();
  }
});
