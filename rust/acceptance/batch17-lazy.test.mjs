import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

for (const valid of [false, true]) {
  const calls = [];
  globalThis.__b17Lazy = op => {
    calls.push(op);
    if (!valid) return { unsupported: true };
    return op === 'breedableGroupBounds' ? [4, 6] : [18, 20];
  };
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{ name: 'batch17-lazy', transform(code, id) {
      if (id.endsWith('/src/shared/rustBridge.js')) return code.replace('export const invoke = resolveBridge();', 'export const invoke = globalThis.__b17Lazy;');
    } }],
  });
  try {
    const { isBreedableGroup } = await server.ssrLoadModule('/src/domain/eggs.ts');
    const { PRIORITY_STUD_IDS, priorityStudRank } = await server.ssrLoadModule('/src/domain/studPriority.ts');
    const tag = valid ? 'override' : 'unsupported';
    await test(tag + ' lazy import', () => assert.deepEqual(calls, []));
    await test(tag + ' breedableGroupBounds', () => {
      if (!valid) {
        assert.throws(() => isBreedableGroup(2), { name: 'RocoBridgeError', op: 'breedableGroupBounds', reason: 'unsupported' });
        return assert.deepEqual(calls, ['breedableGroupBounds']);
      }
      const [min, max] = [4, 6];
      assert.deepEqual([min - 1, min, max, max + 1].map(isBreedableGroup), [false, true, true, false]);
      assert.equal(calls.filter(op => op === 'breedableGroupBounds').length, 1);
    });
    await test(tag + ' priorityStudIds', () => {
      if (!valid) {
        assert.throws(() => [...PRIORITY_STUD_IDS], { name: 'RocoBridgeError', op: 'priorityStudIds', reason: 'unsupported' });
        return assert.equal(calls.filter(op => op === 'priorityStudIds').length, 1);
      }
      const expected = [18, 20];
      assert.deepEqual([...PRIORITY_STUD_IDS], expected);
      assert.equal(priorityStudRank(expected[1]), 1);
      assert.equal(priorityStudRank(-1), Number.MAX_SAFE_INTEGER);
      assert.equal(calls.filter(op => op === 'priorityStudIds').length, 1);
    });
  } finally {
    await server.close();
    delete globalThis.__b17Lazy;
  }
}
