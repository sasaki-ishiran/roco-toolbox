import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { decodeValue, encodeValue } from './golden-harness.mjs';

const entries = ['group', 'stock'].flatMap(name => JSON.parse(readFileSync(
  new URL('./golden/suites/' + name + '.json', import.meta.url), 'utf8')).entries);
for (const mode of ['native', 'wasm', 'missing']) {
  for (const offline of ['0', '1']) {
    const cases = entries.filter(e => e.offline === offline);
    if (!cases.length) continue;
    process.env.VITE_EAVON_OFFLINE = offline;
    if (mode === 'wasm') globalThis.__ROCO_WASM__ = readFileSync(new URL('../bridge/dist/roco.wasm', import.meta.url)).toString('base64');
    const server = await createServer({
      configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true },
      plugins: [{ name: 'p2-required', transform(code, id) {
        if (!id.endsWith('/src/shared/rustBridge.js')) return;
        return code.replace('export const invoke = resolveBridge();', mode === 'missing'
          ? 'export const invoke = null;'
          : 'const real = resolveBridge(); export const invoke = (op,args) => globalThis.__p2(op,args,real);');
      } }],
    });
    try {
      for (const entry of cases) {
        const { op, id } = entry;
        const seen = [];
        let tamper = false;
        globalThis.__p2 = (name, args, real) => {
          if (name === op) {
            seen.push(name);
            if (tamper) return { unsupported: true };
          }
          return real(name, args);
        };
        const api = await server.ssrLoadModule('/src/shared/' + entry.module + '.ts');
        await test(mode + ' ' + id, () => {
          const args = decodeValue(entry.args);
          const call = () => api[op](...args);
          const failure = reason => ({ name: 'RocoBridgeError', op, reason, message: 'Rust 桥调用失败 op=' + op + ' reason=' + reason });
          if (mode === 'missing') return assert.throws(call, failure('bridge-unavailable'));
          const actual = call();
          assert.deepEqual(encodeValue(actual), entry.expect);
          if (op === 'remoteHomeFromScene') assert.equal(actual.pairs, args[2].pairs);
          assert.ok(seen.length, 'missing Rust invocation ' + op);
          tamper = true;
          assert.throws(call, failure('unsupported'));
        });
      }
    } finally {
      await server.close();
      delete globalThis.__p2;
      delete globalThis.__ROCO_WASM__;
      delete process.env.VITE_EAVON_OFFLINE;
    }
  }
}
