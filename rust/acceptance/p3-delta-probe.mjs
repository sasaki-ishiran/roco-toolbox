import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
export async function withProbeServer(mode, run) {
  if (mode === 'wasm') {
    globalThis.__ROCO_WASM__ = readFileSync(
      new URL('../bridge/dist/roco.wasm', import.meta.url)).toString('base64');
  }
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'p3-delta-probe',
      transform(code, id) {
        if (!id.endsWith('/src/shared/rustBridge.js')) return;
        return code.replace(
          'export const invoke = resolveBridge();',
          mode === 'missing'
            ? 'export let invoke = resolveBridge(); export const disconnect = () => {invoke = null;};'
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
