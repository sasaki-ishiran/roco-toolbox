import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decodeValue } from './golden-harness.mjs';
import { withProbeServer } from './p3-delta-probe.mjs';

const { entries } = JSON.parse(readFileSync(
  new URL('./golden/suites/nearby-990664ce6.json', import.meta.url), 'utf8'));
entries.push(...JSON.parse(readFileSync(
  new URL('./golden/suites/body-51f71b70a.json', import.meta.url), 'utf8')).entries);
const hostOnly = new Set(['bodyKindsOf', 'isOverlayTarget']);

// Math.hypot and atan2 differ by a few ulps across runtimes. All keys, labels,
// ordering and all non-geometric values still have to match exactly.
function compare(actual, expected, key = '') {
  if (typeof expected === 'number' && Number.isFinite(expected)
    && ['x', 'y', 'distanceM', 'bearingDeg', 'nx', 'ny'].includes(key)) {
    assert.equal(typeof actual, 'number');
    assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
      key + ': ' + actual + ' vs ' + expected);
  } else if (expected && typeof expected === 'object') {
    assert.equal(Array.isArray(actual), Array.isArray(expected));
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
    for (const k of Object.keys(expected)) compare(actual[k], expected[k], k);
  } else assert.deepEqual(actual, expected);
}

function callArgs(op, args) {
  const classify = pet => ({ highValue: pet.rare || pet.key === 'focus' });
  if (op === 'updateNearbyFrame') args.push(new Map(args[2].map(p => [p, p.key === 'focus'])));
  if (op === 'retainablePets' || op === 'composeNearbyRows') args.push(classify);
  if (op === 'pruneRetained') args.splice(3, 0, classify);
  return args;
}
for (const mode of ['native', 'wasm', 'missing']) {
  await withProbeServer(mode, async server => {
    globalThis.__p3 = (op, args, real) => real(op, args);
    const modules = new Map();
    for (const { mod } of entries) {
      if (!modules.has(mod)) modules.set(mod, await server.ssrLoadModule('/src/' + mod + '.ts'));
    }
    if (mode === 'missing') (await server.ssrLoadModule('/src/shared/rustBridge.js')).disconnect();
    for (const entry of entries) {
      const { op, mod } = entry;
      if (mode === 'missing' && hostOnly.has(op)) continue;
      await test(mode + ' ' + entry.id, () => {
        const args = callArgs(op, decodeValue(entry.args));
        const run = () => modules.get(mod)[op](...args);
        if (mode === 'missing') return assert.throws(run, { name: 'RocoBridgeError', reason: 'bridge-unavailable' });
        const seen = [];
        globalThis.__p3 = (name, payload, real) => {
          seen.push(name);
          return real(name, payload);
        };
        const result = run();
        compare(result, decodeValue(entry.expect));
        if (op === 'buildRadar') {
          for (const p of result.unplaced) assert.ok(args[0].includes(p));
          for (const point of result.points) assert.equal(point.kinds, args[0].find(p => p.key === point.key).kinds);
        }
        if (op === 'retainablePets') for (const p of result) assert.ok(args[0].includes(p));
        if (op === 'updateNearbyFrame') {
          for (const row of [...result.retained, ...result.rows]) {
            assert.ok(args[2].includes(row.pet) || args[1].some(prev => prev.pet === row.pet));
          }
        }
        if (hostOnly.has(op)) return;
        assert.deepEqual(seen, [op]);
        globalThis.__p3 = () => ({ unsupported: true });
        assert.throws(run, { name: 'RocoBridgeError', reason: 'unsupported' });
      });
    }
  });
}

for (const mode of ['native', 'wasm']) {
  await withProbeServer(mode, async server => {
    globalThis.__p3 = (name, args, real) => real(name, args);
    const retain = await server.ssrLoadModule('/src/pcap/nearbyRetain.ts');
    const radar = await server.ssrLoadModule('/src/pcap/nearbyRadar.ts');
    const attrs = await server.ssrLoadModule('/src/collector/battleTargetStore.ts');
    const rare = await server.ssrLoadModule('/src/pcap/rareRules.ts');
    const pets = [0, 1, 2].map(i => ({
      key: 'k' + i, name: '甲', level: 1, rare: false, kinds: [], pos: { x: i * 100, y: 0, z: 0 },
    }));
    await test(mode + ' compact rare rows preserve legacy values and empty batches', () => {
      const input = [{ mutation: 1, glassType: 0, voiceDb: 95, small: true, big: false },
        { weightKg: 15, lowKg: 10, highKg: 20, heightCm: 75, heightMin: 0.5, heightMax: 1 }, {}];
      let legacy;
      globalThis.__p3 = (op, args, real) => {
        assert.equal(op, 'evaluateRareBatch');
        assert.equal(args[1], 1);
        legacy = real(op, [args[0]]);
        const packed = real(op, args);
        assert.deepEqual(packed, legacy.map(r => [r.weightPct, r.heightPct, r.kinds, r.rare, r.alertReason]));
        return packed;
      };
      try {
        assert.deepEqual(rare.evaluateRareBatch([]), []);
        assert.deepEqual(rare.evaluateRareBatch(input), legacy);
        globalThis.__p3 = () => legacy;
        assert.deepEqual(rare.evaluateRareBatch(input), legacy);
      } finally {
        globalThis.__p3 = (op, args, real) => real(op, args);
      }
    });
    await test(mode + ' frame shrinks default facts without changing retained rows', () => {
      const current = Array.from({ length: 32 }, (_, i) => ({
        ...pets[0], key: 'pet-' + i, rare: !!(i & 1), alertReason: i & 2 ? 'alert' : null,
        kinds: i & 4 ? ['colorful'] : i & 8 ? ['big'] : [],
      }));
      const hits = new Map(current.map((pet, i) => [pet, i >= 16]));
      const old = current.map(p => [p.key, [p.rare, Boolean(p.alertReason), p.kinds], hits.get(p)]);
      let calls = 0;
      globalThis.__p3 = (op, args, real) => {
        calls++;
        assert.equal(op, 'updateNearbyFrame');
        const result = real(op, args);
        assert.deepEqual(result, real(op, [args[0], args[1], old, ...args.slice(3)]));
        assert.ok(JSON.stringify(args[2]).length < JSON.stringify(old).length, 'expected smaller live payload');
        return result;
      };
      try {
        const result = retain.updateNearbyFrame([], [], current, 123, hits);
        assert.equal(calls, 1);
        assert.equal(result.rows.length, current.length);
        result.rows.forEach((row, i) => assert.equal(row.pet, current[i]));
      } finally {
        globalThis.__p3 = (op, args, real) => real(op, args);
      }
    });
    await test(mode + ' retention calls classifier once per pet in source order', () => {
      for (const call of [
        fn => retain.retainablePets(pets, fn),
        fn => retain.composeNearbyRows([], [], pets, 10, fn),
        fn => retain.pruneRetained([], pets, 10, fn),
      ]) {
        const seen = [];
        call(pet => { seen.push(pet); return { highValue: seen.length === 2 }; });
        assert.equal(seen.length, pets.length);
        pets.forEach((p, i) => assert.equal(p, seen[i]));
      }
    });
    await test(mode + ' trusted radar includes exact edge and keeps original origin', () => {
      const origin = { x: 0, y: 0 };
      const data = radar.buildRadar(pets, { origin, radiusM: 1, trustOrigin: true });
      assert.equal(data.origin, origin);
      assert.equal(data.outsideRadius, 1);
      assert.deepEqual(data.points.map(p => p.key), ['k0', 'k1']);
    });
    await test(mode + ' reject malformed batch responses and reordered indices', () => {
      const bad = (op, result, call) => {
        globalThis.__p3 = () => result;
        assert.throws(call, { name: 'RocoBridgeError', reason: 'invalid-result', op });
      };
      const classify = () => ({ highValue: true });
      bad('retainablePets', [1, 0], () => retain.retainablePets(pets, classify));
      bad('retainablePets', [3], () => retain.retainablePets(pets, classify));
      bad('composeNearbyRows', [[0, 0, true], [0, 0, true]], () => retain.composeNearbyRows([], [], pets, 1, classify));
      bad('battleTargetAllowsBatch', [true], () => attrs.battleTargetAllowsBatch({}, []));
      for (const row of [[null, null, [], false], [null, null, [], 0, null],
        [null, null, [], false, null, true], [null, null, [], false, 1]]) {
        bad('evaluateRareBatch', [row], () => rare.evaluateRareBatch([{}]));
      }
      bad('evaluateRareBatch', [{}], () => rare.evaluateRareBatch([{}]));
      bad('buildRadar', {}, () => radar.buildRadar(pets));
    });
  });
}
