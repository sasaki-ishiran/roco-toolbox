import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { statSync } from 'node:fs';
import { transformManifest } from 'workbox-build/build/lib/transform-manifest.js';

// Capture the actual VitePWA options without building the application.
const hooks = registerHooks({
  resolve(id, context, next) {
    if (id === 'vite-plugin-pwa') {
      return { shortCircuit: true, url: 'data:text/javascript,export const VitePWA = options => options' };
    }
    return next(id, context);
  },
});
const { default: config } = await import('../../vite.config.ts');
hooks.deregister();
const options = config.plugins.find(plugin => plugin.injectManifest).injectManifest;
const check = (file, size) => transformManifest({
  ...options, fileDetails: [{ file, size, hash: 'test' }],
});
const limit = 4 * 1024 * 1024;
const rust = 'assets/roco-rust-ab12cd34.js';

test('inline bridge fits the offline manifest', async () => {
  const bytes = statSync(new URL('../bridge/dist/roco.wasm', import.meta.url)).size;
  const result = await check(rust, 4 * Math.ceil(bytes / 3) + 8192);
  assert.deepEqual(result.manifestEntries.map(e => e.url), [rust]);
  assert.deepEqual(result.warnings, []);
});

test('ordinary chunks retain the 4 MiB limit and decoder worker stays runtime-only', async () => {
  assert.equal((await check('assets/index-a.js', limit)).count, 1);
  await assert.rejects(check('assets/index-a.js', limit + 1), /index-a.js/);
  assert.ok(options.globIgnores.includes('**/decodeCapture.worker-*.js'));
  assert.equal((await check(rust, 2 * limit + 1)).count, 0);
});
