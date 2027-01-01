import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { decodeValue, encodeValue } from './golden-harness.mjs';

// P3：eggPages / speciesFamily / eggShinyCompat / unifiedTarget 的强制桥验收（无 TS 回退）。
// 每个金样本在 native / wasm / missing 三种桥模式下回放：
// - native / wasm：必须真实调用同名 Rust op、结果与迁移前冻结的 TS 输出逐项相等，并拒绝 { unsupported: true }；
// - missing：桥不可用时必须抛 RocoBridgeError('bridge-unavailable')，绝不静默沿用旧值。
const entries = JSON.parse(readFileSync(
  new URL('./golden/suites/upstream0101.json', import.meta.url), 'utf8')).entries;
const nearby = JSON.parse(readFileSync(
  new URL('./golden/suites/nearby-b088f79de.json', import.meta.url), 'utf8')).entries;
const batch = JSON.parse(readFileSync(
  new URL('./golden/suites/nearby-batch.json', import.meta.url), 'utf8')).entries;
entries.push(...nearby, ...batch);
const MODULE_URL = {
  unifiedTarget: '/src/nearby/unifiedTarget.ts',
  eggPages: '/src/shared/eggPages.ts',
  eggShinyCompat: '/src/shared/eggShinyCompat.ts',
  speciesFamily: '/src/domain/speciesFamily.ts',
};

const failure = (op, reason) => ({
  name: 'RocoBridgeError',
  op,
  reason,
  message: 'Rust 桥调用失败 op=' + op + ' reason=' + reason,
});

async function withProbeServer(mode, run) {
  if (mode === 'wasm') {
    globalThis.__ROCO_WASM__ = readFileSync(
      new URL('../bridge/dist/roco.wasm', import.meta.url)).toString('base64');
  }
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'p3-upstream0101-probe',
      transform(code, id) {
        if (!id.endsWith('/src/shared/rustBridge.js')) return;
        return code.replace(
          'export const invoke = resolveBridge();',
          mode === 'missing'
            ? 'export const invoke = null;'
            : 'const real = resolveBridge(); export const invoke = (op,args) => globalThis.__p3(op,args,real);',
        );
      },
    }],
  });
  try {
    await run(server);
  } finally {
    await server.close();
    delete globalThis.__p3;
    delete globalThis.__ROCO_WASM__;
  }
}

for (const mode of ['native', 'wasm', 'missing']) {
  await withProbeServer(mode, async (server) => {
    const modules = new Map();
    for (const entry of entries) {
      const { op, id, module: moduleName } = entry;
      let api = modules.get(moduleName);
      if (!api) {
        api = await server.ssrLoadModule(MODULE_URL[moduleName]);
        modules.set(moduleName, api);
      }
      await test(mode + ' ' + id, () => {
        const args = decodeValue(entry.args);
        const seen = [];
        let tamper = false;
        globalThis.__p3 = (name, callArgs, real) => {
          if (name === op) {
            seen.push(name);
            if (tamper) return { unsupported: true };
          }
          return real(name, callArgs);
        };
        const call = () => api[op](...args);
        if (mode === 'missing') return assert.throws(call, failure(op, 'bridge-unavailable'));
        const actual = call();
        assert.deepEqual(encodeValue(actual), entry.expect);
        assert.ok(seen.length, 'missing Rust invocation ' + op);
        tamper = true;
        assert.throws(call, failure(op, 'unsupported'));
        if (moduleName === 'unifiedTarget') {
          // 反转合法布尔值，确认包装层采用桥结果。
          const inverted = Array.isArray(entry.expect) ? entry.expect.map(x => !x) : !entry.expect;
          globalThis.__p3 = name => {
            assert.equal(name, op);
            return inverted;
          };
          assert.deepEqual(call(), inverted);
          if (op === 'nearbyPetsHitUnifiedTarget') {
            for (const bad of [[...entry.expect, false], entry.expect.map(() => 1), null]) {
              if (Array.isArray(bad) && !bad.length) continue;
              globalThis.__p3 = () => bad;
              assert.throws(call, failure(op, 'invalid-result'));
            }
          }
        }
      });
    }
  });
}

// invalid-result：桥返回了不符合契约的值时必须显式失败（RocoBridgeError(op,'invalid-result')）。
await withProbeServer('native', async (server) => {
  const modules = {};
  for (const [name, url] of Object.entries(MODULE_URL)) modules[name] = await server.ssrLoadModule(url);
  const cases = [
    ...['hasUnifiedTarget', 'nearbyPetHitsUnifiedTarget', 'encounterHitsUnifiedTarget']
      .map(op => ['unifiedTarget', op, nearby.find(entry => entry.op === op).args]),
    ['eggShinyCompat', 'isKnownShinyActivityEggItem', [420009]],
    ['eggShinyCompat', 'isKnownShinyActivityEggPetConf', [3121009]],
    ['eggShinyCompat', 'eggIconFallbackItemId', [420009]],
    ['eggShinyCompat', 'eggArtCandidates', ['shiny', 420009, 'https://example.test/a.png']],
    ['speciesFamily', 'groupSpeciesFamilies', [[]]],
    ['eggPages', 'eggIdentityKey', [{ accountId: 'a', id: 'e' }]],
    ['eggPages', 'emptyEggChanges', []],
    ['eggPages', 'isEmptyEggChanges', [{ upserted: [], patched: [], deleted: [], appended: [] }]],
    ['eggPages', 'diffEggFields', [{}, {}]],
    ['eggPages', 'buildEggChanges', [[], []]],
    ['eggPages', 'applyEggChanges', [[], { upserted: [], patched: [], deleted: [], appended: [] }]],
    ['eggPages', 'encodeEggPageCursor', [{ g: 'g', v: 0, o: 0, a: 'a', i: 'i' }]],
    ['eggPages', 'decodeEggPageCursor', ['token']],
  ];
  for (const [moduleName, op, args] of cases) {
    await test('invalid-result ' + moduleName + '.' + op, () => {
      const api = modules[moduleName];
      globalThis.__p3 = (name) => {
        if (name === op) return {};
        throw new Error('unexpected op ' + name);
      };
      assert.throws(() => api[op](...args), failure(op, 'invalid-result'));
    });
  }
});
