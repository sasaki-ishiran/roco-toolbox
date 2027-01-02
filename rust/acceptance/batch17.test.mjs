import { frozen } from './frozen-suites.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const importedAt = '2026-12-31T09:00:00Z';
const meta = { type: 'hatch-backup' };
const sample = JSON.parse(readFileSync(new URL('../../src/domain/__fixtures__/backup-sample.json', import.meta.url)));
const cases = [
  ['root', null, '缺少顶层对象'],
  ['meta', { meta: { type: 'other' } }, 'meta.type 不是 hatch-backup'],
  ['items', { meta, collections: { petBackpack: { items: {} } } }, '缺少 collections.petBackpack.items'],
  ['defaults', { meta, collections: { petBackpack: { items: [] } } }],
  ['capture', sample],
  ['mixed', { meta: { ...meta, gameId: 123, playerName: '甲🐾' }, collections: {
    petBackpack: { items: [null, {}, { name: '甲', gender: '?', weightGrams: 1530, isColorful: true }, ...sample.collections.petBackpack.items] },
    eggInventory: { declaredCount: 2, receivedCount: 2, countReliable: true, eggs: [
      null, {}, { petName: '乙', isShiny: false, quantity: 2, rawDetailFields: { 4: ['bad', '50'], 5: 88 } },
    ] },
  } }],
];
const oracle = new Map(Object.entries(frozen('batch17')));
function observe(parse, input) {
  try { return { value: parse(input, importedAt) }; }
  catch (e) { return { error: e.message }; }
}
for (const mode of ['native', 'wasm']) {
  process.env.ROCO_TS_ORACLE = '0';
  if (mode === 'wasm') globalThis.__ROCO_WASM__ = readFileSync(new URL('../bridge/dist/roco.wasm', import.meta.url)).toString('base64');
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{ name: 'batch17-probe', transform(code, id) {
      if (id.endsWith('/src/shared/rustBridge.js')) return code.replace('export const invoke = resolveBridge();',
        'const real = resolveBridge(); export const invoke = real && ((op,args) => globalThis.__b17(op,real(op,args)));');
    } }],
  });
  try {
    globalThis.__b17 = (_, result) => result;
    const { parseBackup } = await server.ssrLoadModule('/src/domain/parseBackup.ts');
    for (const [name, input, error] of cases) {
      await test(mode + ' parseBackup ' + name, () => {
        const calls = [];
        globalThis.__b17 = (op, result) => {
          if (op === 'parseBackup') calls.push(structuredClone(result));
          return result;
        };
        const raw = structuredClone(input);
        const actual = observe(parseBackup, raw);
        assert.deepEqual(raw, input);
        {
          if (error) assert.equal(actual.error, '不是有效的抓包备份文件（' + error + '）');
          else assert.equal(actual.value.importedAt, importedAt);

          assert.equal(calls.length, 1, 'expected one production parseBackup invocation');
          assert.deepEqual(calls[0], JSON.parse(JSON.stringify(oracle.get(name))));
          assert.deepEqual(actual, oracle.get(name));
          const override = error ? { error: 'probe' } : { value: { ...calls[0].value, accountName: 'probe' } };
          globalThis.__b17 = (op, result) => op === 'parseBackup' ? override : result;
          const changed = observe(parseBackup, raw);
          assert.equal(error ? changed.error : changed.value?.accountName, 'probe');
        }
      });
    }
  } finally {
    await server.close();
    delete globalThis.__b17;
    delete process.env.ROCO_TS_ORACLE;
    delete globalThis.__ROCO_WASM__;
  }
}
