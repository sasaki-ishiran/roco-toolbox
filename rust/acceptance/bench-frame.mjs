// Copy the release bridges built at 976c0adf4 to target/before-frame before rebuilding.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const ref = '976c0adf4';
const root = process.cwd().replaceAll('\\', '/') + '/';
async function load(mode, old) {
  const dir = old ? 'target/before-frame' : 'rust/bridge/dist';
  if (mode === 'wasm') globalThis.__ROCO_WASM__ = readFileSync(dir + '/roco.wasm').toString('base64');
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'frame-probe', enforce: 'pre',
      load(id) {
        if (!old || !id.startsWith(root + 'src/')) return;
        const path = id.slice(root.length);
        const code = execFileSync('git', ['show', ref + ':' + path], { encoding: 'utf8' });
        return path === 'src/shared/rocoRuntimeDefault.js'
          ? code.replace('rust/bridge/dist/roco.node', dir + '/roco.node') : code;
      },
      transform(code, id) {
        if (id.endsWith('/src/shared/rustBridge.js')) return code.replace(
          'export const invoke = resolveBridge();',
          'const real = resolveBridge(); export const invoke = (op,args) => { globalThis.__frameCalls?.push([op,args]); return real(op,args); };',
        );
      },
    }],
  });
  try {
    const { buildRadar } = await server.ssrLoadModule('/src/pcap/nearbyRadar.ts');
    const { updateNearbyFrame } = await server.ssrLoadModule('/src/pcap/nearbyRetain.ts');
    return { buildRadar, updateNearbyFrame };
  } finally {
    await server.close();
    delete globalThis.__ROCO_WASM__;
  }
}

const frames = Array.from({ length: 116 }, (_, t) => {
  const now = 1700000000000 + t * 1000;
  const pets = Array.from({ length: 100 }, (_, i) => ({
    key: 'pet-' + (i + t), name: '甲', level: 37,
    rare: i % 7 === 0, alertReason: i % 19 ? null : 'alert',
    kinds: i % 11 === 0 ? ['colorful'] : [],
    pos: { x: (i % 2) * 30000 + i * 37 + t * 13, y: (i * 311 + t * 19) % 4000, z: 0 },
  }));
  const hits = new Map(pets.map((pet, i) => [pet, i % 13 === 0]));
  const options = { radiusM: 115, heading: t * 3, trustOrigin: true, origin: { x: t * 13, y: 0 } };
  const drift = { ...options, trustOrigin: false, origin: { x: -50000, y: 0 } };
  return { pets, hits, now, options, drift };
});

for (const mode of ['native', 'wasm']) {
  const versions = [await load(mode, true), await load(mode, false)];
  let previous = { retained: [], rows: [] };
  const jobs = frames.map(({ pets, hits, now, options, drift }) => {
    const { rows, retained } = previous;
    previous = versions[0].updateNearbyFrame(rows, retained, pets, now, hits);
    return {
      trusted: v => v.buildRadar(pets, options),
      drift: v => v.buildRadar(pets, drift),
      retain: v => v.updateNearbyFrame(rows, retained, pets, now, hits),
    };
  });
  for (const key of ['trusted', 'drift', 'retain']) {
    const sizes = [0, 0];
    for (const [t, job] of jobs.entries()) {
      const results = versions.map((v, i) => {
        globalThis.__frameCalls = [];
        const result = job[key](v);
        const calls = globalThis.__frameCalls;
        delete globalThis.__frameCalls;
        assert.deepEqual(calls.map(c => c[0]), [key === 'retain' ? 'updateNearbyFrame' : 'buildRadar']);
        sizes[i] += Buffer.byteLength(JSON.stringify(calls[0][1]));
        return result;
      });
      assert.deepEqual(results[1], results[0]);
      if (key === 'drift') {
        // Two disjoint groups of 50. The earliest point must win the tie.
        const { x, y } = frames[t].pets[0].pos;
        assert.deepEqual(results[0].origin, { x, y });
        assert.equal(results[0].points.length, 50);
      }
    }
    if (key === 'retain') assert.ok(sizes[1] < sizes[0]);
    const times = [[], []];
    jobs.forEach((job, t) => {
      for (const i of t % 2 ? [0, 1] : [1, 0]) {
        const start = performance.now();
        job[key](versions[i]);
        const elapsed = performance.now() - start;
        if (t >= 15) times[i].push(elapsed);
      }
    });
    for (const [i, series] of times.entries()) {
      series.sort((a, b) => a - b);
      console.log(mode, key, i ? 'new' : ref, sizes[i], series[50].toFixed(3), series[95].toFixed(3));
    }
  }
}
