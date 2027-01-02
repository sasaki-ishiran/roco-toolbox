import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { decodeValue } from './golden-harness.mjs';

// T-20270101-02: preserve the pre-migration TS answers independently of the current bridge.
const bytes = readFileSync(new URL('./golden/suites/p1.json', import.meta.url));
assert.equal(createHash('sha256').update(bytes).digest('hex'), '8d5eac6609cd03bd154a12cf8b30f40ba82ee8841acecf40eba438dd4b27ff4e', 'P1 frozen reference changed');
const { suites } = JSON.parse(bytes);
export function frozen(name) {
  assert.ok(Object.hasOwn(suites, name), 'missing frozen suite: ' + name);
  return decodeValue(suites[name].expect);
}
