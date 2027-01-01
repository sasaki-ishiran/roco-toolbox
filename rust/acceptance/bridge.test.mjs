import { frozen } from './frozen-suites.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const native = () => require('../bridge/dist/roco.node');
const weight = { small: 2, big: 98 };
const height = { min: 1, max: 2 };
// Frozen against the original TS-facing JS exports before Rust routing.
const vectors = [
  ['bodyMedalOf', [null, null], ''],
  ['bodyMedalOf', [weight, 2], '小不点'],
  ['bodyMedalOf', [weight, 98], '大块头'],
  ['bodyMedalOf', [weight, 94.96], ''],
  ['weightPercentOf', [null, null], undefined],
  ['weightPercentOf', [weight, 94.96], 94.96],
  ['weightPercentOf', [weight, 200], 100],
  ['heightPercentOf', [null, null], null],
  ['heightPercentOf', [height, 100], 0],
  ['heightPercentOf', [height, 199.96], 99.96],
  ['heightPercentOf', [height, 220], 100],
];
assert.deepEqual(vectors, frozen('bridge'));

function parity(invoke) {
  for (const [op, args, expected] of vectors) {
    assert.deepEqual(invoke(op, args), expected ?? null, JSON.stringify([op, args]));
  }
}

test('NAPI directly executes baseline vectors', () => {
  const addon = native();
  parity((op, args) => JSON.parse(addon.invoke(op, JSON.stringify(args))));
});

test('standalone WASM executes the same vectors', () => {
  const bytes = readFileSync(new URL('../bridge/dist/roco.wasm', import.meta.url));
  const wasm = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  parity((op, args) => {
    const input = Buffer.from(JSON.stringify([op, args]));
    const ptr = wasm.alloc(input.length);
    try {
      new Uint8Array(wasm.memory.buffer, ptr, input.length).set(input);
      const packed = wasm.invoke(ptr, input.length);
      const out = Number(packed & 0xffffffffn);
      const len = Number(packed >> 32n);
      try {
        return JSON.parse(Buffer.from(wasm.memory.buffer, out, len).toString());
      } finally { wasm.free(out, len); }
    } finally { wasm.free(ptr, input.length); }
  });
});

test('production bodySize uses native results and preserves missing values', async () => {
  const addon = native();
  const original = addon.invoke;
  const calls = [];
  let probe = false;
  const spy = (op, json) => {
    calls.push([op, JSON.parse(json)]);
    return probe ? JSON.stringify('probe') : original.call(addon, op, json);
  };
  const cached = require.cache[require.resolve('../bridge/dist/roco.node')];
  cached.exports = { invoke: spy };
  try {
    const api = await import('../../src/shared/bodySize.js');
    for (const [op, args, expected] of vectors) {
      calls.length = 0;
      assert.equal(api[op](...args), expected);
      if (args[0]) assert.deepEqual(calls, [[op, args]]);
    }
    probe = true;
    assert.equal(api.bodyMedalOf(weight, 2), 'probe');
  } finally { cached.exports = addon; }
});
