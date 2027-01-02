import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { decodeValue, encodeValue } from './golden-harness.mjs';

// P3：petIcons / petAvatar 展示辅助的强制桥验收（无 TS 回退）。
// 每个 golden 用例在 native / wasm / missing 三种桥模式下回放：
// - native / wasm：必须真实调用 Rust op、结果与冻结的 TS 期望逐项相等，并拒绝 { unsupported: true }；
// - missing：桥不可用时必须抛 RocoBridgeError('bridge-unavailable')，绝不静默沿用旧值。
const entries = JSON.parse(readFileSync(
  new URL('./golden/suites/display.json', import.meta.url), 'utf8')).entries;
const MODULE_URL = { petIcons: '/src/domain/petIcons.ts', petAvatar: '/src/domain/petAvatar.ts' };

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
      name: 'p3-display-probe',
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
      });
    }
  });
}

// invalid-result：桥返回了不符合契约的值时必须显式失败（voiceMedalLabel 按原 TS `??` 语义透传，不校验）。
await withProbeServer('native', async (server) => {
  const [icons, avatar] = await Promise.all([
    server.ssrLoadModule(MODULE_URL.petIcons),
    server.ssrLoadModule(MODULE_URL.petAvatar),
  ]);
  const cases = [
    ['petIcons', icons, 'bodyMedalIcon', ['大块头']],
    ['petIcons', icons, 'voiceMedalIcon', [100]],
    ['petIcons', icons, 'petBodyMedalIcon', ['大块头', 100]],
    ['petIcons', icons, 'petVoiceMedalIcon', [100]],
    ['petIcons', icons, 'voiceMedalName', [100]],
    ['petIcons', icons, 'voiceMedalIconByLabel', ['+100']],
    ['petIcons', icons, 'bodyMedalIconByLabel', ['满体重']],
    ['petIcons', icons, 'rarityIcon', ['shiny']],
    ['petAvatar', avatar, 'petAvatarUrl', [3001]],
  ];
  for (const [moduleName, api, op, args] of cases) {
    await test('invalid-result ' + moduleName + '.' + op, () => {
      globalThis.__p3 = (name, callArgs) => {
        if (name === op) return {};
        throw new Error('unexpected op ' + name);
      };
      assert.throws(() => api[op](...args), failure(op, 'invalid-result'));
    });
  }
});
