import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkBridges } from './check-bridges.mjs';

const species = [
  { gameId: 9, maleCapable: true },
  { gameId: 2, maleCapable: false },
  { gameId: 3 },
  { gameId: 9, maleCapable: true },
  { gameId: 1, maleCapable: false },
  { gameId: 1, maleCapable: true },
  { gameId: 9, maleCapable: false },
];
const inputs = [[[]], [species], [species.slice(1, 3)]];
await checkBridges('batch12', { 'domain/breedAbility': { buildCanBreedMale: inputs } }, {
  buildCanBreedMale(api, rows) {
    const allows = api.buildCanBreedMale(rows);
    return [1, 2, 3, 9, 99].map(gameId => allows({ gameId }));
  },
});
test('TS fallback matches strict male capability', () => {
  assert.deepEqual(inputs.oracle[1], [true, false, false, true, false]);
});

for (const mode of ['native', 'wasm']) {
  if (mode === 'wasm') globalThis.__ROCO_WASM__ = readFileSync(new URL('../bridge/dist/roco.wasm', import.meta.url)).toString('base64');
  try {
    const { invoke } = await import('../../src/shared/rustBridge.js?' + mode);
    test(mode + ' buildCanBreedMale raw stable unique ids', () => {
      assert.deepEqual(invoke('buildCanBreedMale', [{ species }]), [9, 1]);
      assert.deepEqual(invoke('buildCanBreedMale', [{ species: [] }]), []);
    });
  } finally {
    delete globalThis.__ROCO_WASM__;
  }
}
