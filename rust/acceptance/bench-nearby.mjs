import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

// Run at repo root after npm run rust:bridge. The previous modules use
// the same runtime for pre-existing operations such as matchesVoiceOption.
const ref = '990664ce6';
const root = process.cwd().replaceAll('\\', '/') + '/';
const options = { origin: { x: 0, y: 0 }, radiusM: 115, heading: 30, trustOrigin: true };
const target = { natures: ['大胆'], gender: '母', bodies: [], voices: ['+100'], mode: 'any' };
const pets = Array.from({ length: 100 }, (_, i) => ({
  key: 'pet-' + i, name: '甲', level: 40, rare: i % 3 === 0, alertReason: null, kinds: [],
  nature: i % 2 ? '大胆' : '温和', gender: '公', voiceDb: i % 4 ? 96 : 100,
  pos: { x: i * 103, y: i * -79, z: 0 },
}));
const facts = pets.map(({ nature, gender, voiceDb }) => ({ nature, gender, voiceDb, bodyKinds: [] }));
const raw = pets.map(({ voiceDb }, i) => ({
  mutation: i % 4, glassType: 0, big: i % 3 === 0, small: false,
  voiceDb, weightKg: 15, lowKg: 10, highKg: 20,
}));
// Two known catalog IDs alternating over 100 synthetic records. Partial
// detail coverage exercises the former second decoration in inspectCapture.
const entities = pets.map((pet, i) => ({
  cfgId: i % 2 ? 10096 : 10065, actorId: i + 1, uniqueId: i + 1000, level: 37,
  height: i % 2 ? 78 : 61, weight: i % 2 ? 15513 : 4126, voiceDb: pet.voiceDb,
  mutation: i % 4, glassType: 0, glassValue: 0, pos: pet.pos,
}));
const detail = (id, row) => id != null && row.uniqueId % 2 === 0 ? { natureId: 7, genderId: 1 } : undefined;
const hits = new Map(pets.map((p, i) => [p, i % 7 === 0]));
const baseline = new Map();
function compare(x, y) {
  if (typeof x === 'number') {
    assert.ok(Number.isFinite(y) && Math.abs(x - y) <= Math.max(1, Math.abs(x)) * 1e-9);
  } else if (x && typeof x === 'object') {
    assert.equal(Array.isArray(x), Array.isArray(y));
    assert.deepEqual(Object.keys(x).sort(), Object.keys(y).sort());
    for (const key of Object.keys(x)) compare(x[key], y[key]);
  } else assert.deepEqual(x, y);
}
for (const mode of ['Native', 'WASM']) {
  if (mode === 'WASM') globalThis.__ROCO_WASM__ = readFileSync('rust/bridge/dist/roco.wasm').toString('base64');
  for (const old of [true, false]) {
    const server = await createServer({
      configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true },
      plugins: [{
        // Decoration begins after parsing. Keep the CJS decoder outside both SSR runs.
        name: 'no-decoding', enforce: 'pre',
        load(id) {
          if (id.endsWith('/pcap-json-app/src/core.js')) {
            return 'export function parseWildEntities(){throw Error("unexpected decoding")} export const parseSceneInfo = parseWildEntities;';
          }
        },
      }, ...(old ? [{
        name: 'old-rules', enforce: 'pre',
        load(id) {
          if (id.startsWith(root + 'src/')) return execFileSync('git', ['show', ref + ':' + id.slice(root.length)],
            { encoding: 'utf8', maxBuffer: 3e7 });
        },
      }] : [])],
    });
    try {
      const [a, b, c, d, wild] = await Promise.all(['collector/battleTargetStore', 'pcap/rareRules',
        'pcap/nearbyRadar', 'pcap/nearbyRetain', 'pcap/wildNearby'].map(m => server.ssrLoadModule('/src/' + m + '.ts')));
      const classify = p => ({ highValue: d.isHighValuePet(p) || hits.get(p) });
      const jobs = {
        attributes: () => old ? facts.map(f => a.battleTargetAllows(target, f)) : a.battleTargetAllowsBatch(target, facts),
        rare: () => old ? raw.map(r => {
          const kinds = b.kindsOf(r);
          return { kinds, weightPct: b.weightPercentile(r), heightPct: null, rare: b.isRare(kinds),
            alertReason: b.rareAlertReason({ voiceDb: r.voiceDb, kinds }) };
        }) : b.evaluateRareBatch(raw),
        decorate: () => old ? entities.map(row => wild.decorateWildPet(row)) : wild.decorateWildPets(entities),
        decorateWithDetails: () => old ? entities.map(row => {
          const base = wild.decorateWildPet(row);
          const info = detail(base.petId, row);
          return info ? wild.decorateWildPet(row, info) : base;
        }) : wild.decorateWildPets(entities, detail),
        radar: () => c.buildRadar(pets, options),
        retained: () => {
          if (!old) return d.updateNearbyFrame([], [], pets, 100, hits);
          const retained = d.pruneRetained([], d.retainablePets(pets, classify), 100, classify);
          return { retained, rows: d.composeNearbyRows([], retained, pets, 100, classify) };
        },
      };
      for (const [name, fn] of Object.entries(jobs)) {
        if (!baseline.has(name)) baseline.set(name, fn());
        compare(baseline.get(name), fn());
        for (let i = 0; i < 15; i++) fn();
        const times = Array.from({ length: 101 }, () => {
          const start = performance.now();
          fn();
          return performance.now() - start;
        }).sort((x, y) => x - y);
        console.log(mode, old ? ref : 'current', name, times[50].toFixed(3), times[95].toFixed(3));
      }
    } finally { await server.close(); }
  }
  delete globalThis.__ROCO_WASM__;
}
