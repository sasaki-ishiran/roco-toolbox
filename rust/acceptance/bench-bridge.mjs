import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

// Run from the repository root after npm run rust:bridge. Requires the upstream
// baseline commit locally. Timings include the host adapters, never Vite startup.
const root = process.cwd().replaceAll('\\', '/') + '/';
const ref = '811db5c41';
const pets = Array.from({ length: 1000 }, (_, i) => ({
  captureId: 'p' + i, gameId: 3000 + i % 50, name: '测试',
  nature: ['大胆', '勇敢', '温和'][i % 3], gender: '母', voiceDb: 96,
}));
const before = [{ accountName: 'A', gameId: 1, pets: pets.slice(0, 900) }];
const after = [{ ...before[0], pets }];
const rows = pets.map((p, i) => ({
  id: p.captureId, nature: p.nature, speciality: ['同乘', '', '疾行', '旧名'][i % 4],
  speciesId: p.gameId, isShiny: false,
}));
const filter = { nature: new Set(['大胆', '温和']), speciality: new Set(['同乘', '疾行']) };
const target = { natures: ['大胆'], voices: [], bodies: [], gender: '母', mode: 'all' };
const ids = [3001, 3003, 3005];
const live = pets.slice(0, 100).map(p => ({ ...p, kinds: [], petId: p.gameId }));
// Count outgoing JSON separately, outside the timing loop. Both adapters
// serialize once per bridge call, with the op in the WASM envelope only.
function payloadSize(fn) {
  const stringify = JSON.stringify;
  let calls = 0, bytes = 0;
  JSON.stringify = (...args) => {
    const wire = stringify(...args);
    calls++;
    bytes += Buffer.byteLength(wire);
    return wire;
  };
  try { fn(); } finally { JSON.stringify = stringify; }
  return { calls, bytes };
}
const known = new Map();
for (const mode of ['TS', 'Native', 'WASM']) {
  if (mode === 'WASM') globalThis.__ROCO_WASM__ = readFileSync('rust/bridge/dist/roco.wasm').toString('base64');
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: mode === 'TS' ? [{
      name: 'baseline', enforce: 'pre',
      load(id) {
        if (id.startsWith(root + 'src/')) return execFileSync('git', ['show', ref + ':' + id.slice(root.length)],
          { encoding: 'utf8', maxBuffer: 3e7 });
      },
    }] : [],
  });
  try {
    const [a, b, c] = await Promise.all(['domain/importDiff', 'domain/blessing', 'nearby/unifiedTarget']
      .map(name => server.ssrLoadModule('/src/' + name + '.ts')));
    const calls = {
      import: () => a.computeAddedPets(before, after),
      blessing: () => b.filterBlessings(rows, filter),
      nearby: () => live.filter(p => c.nearbyPetHitsUnifiedTarget(p, ids, target)),
    };
    if (mode !== 'TS') calls.batch = () => {
      const hits = c.nearbyPetsHitUnifiedTarget(live, ids, target);
      return live.filter((_, i) => hits[i]);
    };
    for (const [key, fn] of Object.entries(calls)) {
      const answer = JSON.stringify(fn());
      if (mode === 'TS') known.set(key, answer);
      else assert.equal(answer, known.get(key === 'batch' ? 'nearby' : key));
      for (let i = 0; i < 15; i++) fn();
      const times = Array.from({ length: 101 }, () => {
        const start = performance.now();
        fn();
        return performance.now() - start;
      }).sort((x, y) => x - y);
      const payload = mode === 'TS' ? null : payloadSize(fn);
      if (payload) assert.equal(payload.calls, key === 'nearby' ? live.length : 1);
      console.log(mode, key, 'median / p95 (ms)', times[50].toFixed(3), times[95].toFixed(3), payload ?? '');
    }
  } finally {
    await server.close();
    delete globalThis.__ROCO_WASM__;
  }
}
