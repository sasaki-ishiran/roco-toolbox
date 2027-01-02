// Golden-sample regression for all migrated P1 modules.
//   node --test rust/acceptance/golden.test.mjs
//   node rust/acceptance/golden.test.mjs
//
// Replays every frozen entry from rust/acceptance/golden/*.json through the REAL production TS entry in
// native (roco.node) and wasm (globalThis.__ROCO_WASM__) bridge modes — ROCO_TS_ORACLE is NOT set —
// and deep-compares the canonical result with the frozen native-bridge expectation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadAllEntries, goldenFiles, openModules, replayEntry, expectEqual, describeDiff,
} from './golden-harness.mjs';

import { MIGRATED_SMALL } from './golden-scenarios.mjs';
const entries = loadAllEntries();

test('golden fixtures exist and cover all migrated P1 modules', () => {
  const files = goldenFiles().map((f) => f.name);
  assert.ok(files.includes('importDiff.json'), 'missing golden/importDiff.json');
  assert.ok(files.includes('shinyCollection.json'), 'missing golden/shinyCollection.json');
  assert.ok(entries.length > 0, 'no golden entries loaded');
  for (const module of ['src/domain/importDiff.ts', 'src/domain/shinyCollection.ts', ...MIGRATED_SMALL]) {
    const own = entries.filter((e) => e.module === module);
    assert.ok(own.length > 0, `no entries for ${module}`);
    assert.ok(own.every(e => e.fileMigrated), module + " must use strict migrated expectations");
    const ops = new Set(own.map((e) => e.op));
    assert.ok(ops.size > 0, `no ops recorded for ${module}`);
  }
  const ids = new Set();
  for (const e of entries) {
    assert.ok(e.id && !ids.has(e.id), `duplicate or missing golden id: ${e.id}`);
    ids.add(e.id);
    assert.ok(e.expect && (e.expect.kind === 'value' || e.expect.kind === 'error'), `bad expect envelope in ${e.id}`);
  }
});

for (const mode of ['native', 'wasm']) {
  test(`golden replay in ${mode} bridge mode (ROCO_TS_ORACLE unset)`, async () => {
    assert.notEqual(process.env.ROCO_TS_ORACLE, '1', 'test must run without ROCO_TS_ORACLE=1');
    const handle = await openModules(mode);
      const failures = [];
      const messageDrifts = [];
      let checked = 0;
      try {
        assert.notEqual(process.env.ROCO_TS_ORACLE, '1');
        if (mode === 'wasm') assert.equal(typeof globalThis.__ROCO_WASM__, 'string', 'wasm bridge base64 must be installed');
        // HARD GATE (D1): a replay is only meaningful when the REAL production bridge is active. If the bridge
        // artifact is missing (or ROCO_TS_ORACLE suppresses it), rustBridge.js exports invoke=null and every
        // production entry silently falls back to pure TS — values would still match the golden and the test
        // would go falsely green. Assert the resolved bridge and the mode-specific construction evidence
        // BEFORE replaying a single entry; any fallback must fail the test even if the outputs are equal.
        const evidence = handle.evidence;
        const evidenceText = `rustBridge.invoke=${evidence.bridgeInvokeType}, wasmInstances=${evidence.wasmInstances}, nativeLoaded=${evidence.nativeLoaded}, ROCO_TS_ORACLE=${process.env.ROCO_TS_ORACLE ?? 'unset'}`;
        assert.equal(
          typeof handle.bridge?.invoke,
          'function',
          `[${mode}] real bridge is NOT loaded (invoke is ${String(handle.bridge?.invoke)}): production TS would fall back to pure TS and produce a false green (${evidenceText})`,
        );
        if (mode === 'wasm') {
          assert.ok(
            evidence.wasmInstances >= 1,
            `[${mode}] wasm bridge implementation was never constructed (${evidenceText})`,
          );
        } else {
          assert.equal(
            evidence.nativeLoaded,
            true,
            `[${mode}] native addon rust/bridge/dist/roco.node is not in Node's require cache (${evidenceText})`,
          );
        }
        for (const entry of entries) {
          const actual = replayEntry(handle.mods, entry);
          checked += 1;
          if (entry.expect.kind === 'error') {
            if (!actual.expect || actual.expect.kind !== 'error') {
              failures.push(`[${mode}] ${entry.id}\n  expected error ${entry.expect.name}: ${entry.expect.message}\n  actual value: ${JSON.stringify(actual.expect).slice(0, 600)}`);
              continue;
            }
            if (entry.fileMigrated) {
              // Migrated module (de-TS-compat, golden.migrated=true). Two kinds of expected errors are pinned:
              // - RocoBridgeError: bridge/wrapper rejection -> full failure identity (op + reason + message).
              // - pre-bridge JS errors (e.g. TypeError from malformed null array/callback/species inputs that
              //   never reach the bridge or fail in JS while consuming callback requests) -> name + message.
              // An old TS fallback value must NOT pass here.
              const got = actual.expect;
              if (entry.expect.name === 'RocoBridgeError') {
                if (typeof entry.expect.op !== 'string' || typeof entry.expect.reason !== 'string') {
                  failures.push(`[${mode}] ${entry.id}\n  golden entry is invalid for a migrated module: expected error envelope {name:'RocoBridgeError', op, reason}, got ${JSON.stringify(entry.expect)}`);
                  continue;
                }
              }
              if (got.name !== entry.expect.name || got.message !== entry.expect.message) {
                failures.push(`[${mode}] ${entry.id}\n  error identity differs\n  expected: name=${entry.expect.name} op=${String(entry.expect.op)} reason=${String(entry.expect.reason)} message=${JSON.stringify(entry.expect.message)}\n  actual  : name=${got.name} op=${String(got.op)} reason=${String(got.reason)} message=${JSON.stringify(got.message)}`);
                continue;
              }
              if (entry.expect.name === 'RocoBridgeError') {
                if (got.op !== entry.expect.op || got.reason !== entry.expect.reason) {
                  failures.push(`[${mode}] ${entry.id}\n  strict bridge-error identity differs\n  expected: name=${entry.expect.name} op=${entry.expect.op} reason=${entry.expect.reason} message=${JSON.stringify(entry.expect.message)}\n  actual  : name=${got.name} op=${String(got.op)} reason=${String(got.reason)} message=${JSON.stringify(got.message)}`);
                  continue;
                }
              }
            } else {
              // Non-migrated (TS-oracle) modules: expected-error entries assert the error CLASS (name) only: the
              // frozen message was observed on the TS-oracle pure path; V8 can phrase the same TypeError
              // differently across neighbouring production-TS statements, so only the recorded drift is logged.
              if (actual.expect.name !== entry.expect.name) {
                failures.push(`[${mode}] ${entry.id}\n  error name differs: expected ${entry.expect.name}, got ${actual.expect.name} (${actual.expect.message})`);
                continue;
              }
              if (actual.expect.message !== entry.expect.message) {
                messageDrifts.push(`${entry.id}: oracle "${entry.expect.message}" vs bridge "${actual.expect.message}"`);
              }
            }
          } else if (!expectEqual(actual.expect, entry.expect)) {
            failures.push(`[${mode}] ${entry.id}\n${describeDiff(actual.expect, entry.expect)}`);
            continue;
          }
          if (entry.naturesCalls) {
            const got = JSON.stringify(actual.calls);
            const want = JSON.stringify(entry.naturesCalls);
            if (got !== want) {
              failures.push(`[${mode}] ${entry.id}\n  naturesOf call log differs\n  expected: ${want}\n  actual  : ${got}`);
            }
          }
        }
      } finally {
        await handle.close();
      }
      if (messageDrifts.length) {
        console.log(`[${mode}] expected-error entries whose engine message differs on the bridge path (class asserted, message recorded):\n` + messageDrifts.map((l) => '  - ' + l).join('\n'));
      }
    assert.equal(checked, entries.length, 'every golden entry must be replayed');
    assert.equal(failures.length, 0, `${failures.length}/${checked} golden entries diverged in ${mode} mode:\n` + failures.join('\n'));
  });
}
