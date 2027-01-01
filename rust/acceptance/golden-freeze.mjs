// Golden-sample freezer.
//   node rust/acceptance/golden-freeze.mjs           # (re)freeze TS-oracle modules; refresh migrated modules
//   node rust/acceptance/golden-freeze.mjs --write   # same
//   node rust/acceptance/golden-freeze.mjs --check   # verify disk goldens (no writes)
//   optional positional filter: golden file names, e.g. importDiff.json
//
// Two kinds of golden files live in rust/acceptance/golden/:
//  - TS-oracle modules (migrated !== true): the baseline is pure-TS behaviour
//    under ROCO_TS_ORACLE=1 (production TS module loaded through vite SSR, same loader as golden-harness).
//    --check regenerates in memory and compares entry-by-entry; write mode rewrites the file.
//  - Migrated modules (migrated: true; all five P1 files): the TS path
//    no longer exists, so the TS oracle is NEVER used for them. The baseline is the REAL native bridge
//    (src/shared/rustBridge.js invoke -> rust/bridge/dist/roco.node, ROCO_TS_ORACLE unset). --check validates
//    golden structure/entry count/meta and replays every stored entry through the native bridge; write mode
//    only refreshes expected-error envelopes observed as RocoBridgeError{op,reason} and stale metadata.
//    Value expectations are compared against the bridge and MUST stay equal — they are never recomputed or
//    overwritten (a mismatch aborts the write). Expected-error envelopes (bridge RocoBridgeError{op,reason}
//    or pre-bridge JS errors such as TypeError from malformed null inputs) may be refreshed from the native
//    replay; the old TS-oracle message of a pre-bridge TypeError is not part of the contract.
//
// The callback `naturesOf` is a deterministic stateful sequence declared per scenario (see golden-scenarios.mjs).
import './frozen-suites.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  ROOT, GOLDEN_DIR, openModules, replayEntry, encodeArgs, expectEqual, describeDiff, goldenFiles,
} from './golden-harness.mjs';
import { scenarios, MIGRATED_SMALL } from './golden-scenarios.mjs';

const args = process.argv.slice(2);
const CHECK = args.includes('--check');
const scoped = args.filter((a) => !a.startsWith('--'));

const FILES = [
  { file: 'importDiff.json', module: 'src/domain/importDiff.ts', migrated: true, goldenDate: '2026-12-31' },
  { file: 'shinyCollection.json', module: 'src/domain/shinyCollection.ts', migrated: true, goldenDate: '2026-12-31' },
  ...MIGRATED_SMALL.map(module => ({ file: module.split('/').at(-1).replace(/\.ts$/, '.json'), module, migrated: true })),
];
const GOLDEN_DATE = '2027-01-01';
const goldenDateOf = (target) => target.goldenDate ?? GOLDEN_DATE;
const FROZEN_TS = 'ROCO_TS_ORACLE=1 (vite SSR of production TS module; no probe plugins)';
const FROZEN_NATIVE = 'real native bridge (src/shared/rustBridge.js -> rust/bridge/dist/roco.node, ROCO_TS_ORACLE unset); migrated: value expectations verified equal to the original TS-oracle freeze and carried over unchanged; bridge failures recorded as RocoBridgeError{op,reason,message}; pre-bridge JS errors from malformed inputs recorded as {name,message} strictly';
const COMPARISON = 'rust/acceptance/golden-harness.mjs encodeValue: object keys sorted; undefined=$undef, NaN/-0/±Infinity=$num, Set=$set, Map=$map; expect is {kind:"value"|"error"}; migrated modules: error envelope is {name:"RocoBridgeError", op, reason, message} asserted strictly; callback call log compared when naturesCalls is present';
const CALLBACK_FIXTURE = 'naturesOf is the deterministic stateful sequence stored in entry.callback.seq (same role as batch16 seqA); it is NOT part of the production code';
const MIGRATED_META_KEYS = ['schema', 'module', 'migrated', 'goldenDate', 'frozenWith', 'source', 'comparison', 'callbackFixture', 'entryCount'];

function sh(cmd, cmdArgs) {
  try {
    return execFileSync(cmd, cmdArgs, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}
function sha256File(rel) {
  return createHash('sha256').update(readFileSync(join(ROOT, rel))).digest('hex');
}
function freshSource(module) {
  // Pin provenance to the last commit touching this module. A commit containing
  // only fixtures or unrelated changes must not invalidate its own metadata.
  const [gitHead, gitHeadTime] = sh('git', ['log', '-1', '--format=%H %cI', '--', module]).split(' ');
  if (!gitHead || !gitHeadTime) throw new Error('Missing source history: ' + module);
  return {
    file: module,
    sha256: sha256File(module),
    gitHead,
    gitHeadTime,
    fileLastCommitTime: gitHeadTime,
  };
}

/* ------------------------------------------------- E. TS-oracle (non-migrated) goldens */
const tsFiles = FILES.filter((f) => !f.migrated);
const migratedFiles = FILES.filter((f) => f.migrated);
const problems = [];
const legacyDocs = new Map();

async function freezeLegacy() {
  if (!tsFiles.length) return;
  const modsHandle = await openModules('ts');
  const mods = modsHandle.mods;
  const rawSamples = [
    JSON.parse(readFileSync(join(ROOT, 'src/domain/__fixtures__/backup-sample.json'), 'utf8')),
    JSON.parse(readFileSync(join(ROOT, 'src/domain/__fixtures__/backup-sample-2.json'), 'utf8')),
  ];
  const api = { ...mods, rawSamples };
  const out = new Map(tsFiles.map((f) => [f.file, []]));
  try {
    for (const scenario of scenarios) {
      const target = FILES.find((f) => f.module === scenario.module);
      if (!target) { problems.push(`${scenario.id}: unknown module ${scenario.module}`); continue; }
      // MIGRATED modules are never evaluated or regenerated through the TS oracle.
      if (target.migrated) continue;
      const schemaEntry = {
        id: scenario.id,
        module: scenario.module,
        entry: scenario.entry,
        op: scenario.op,
        args: encodeArgs(scenario.args(api)),
      };
      if (scenario.callback) {
        schemaEntry.callback = {
          placement: scenario.callback.placement,
          seq: scenario.callback.seq,
          mode: 'stateful-sequence: call #i returns seq[i % seq.length] copied',
        };
      }
      const observed = replayEntry(mods, schemaEntry);
      schemaEntry.expect = observed.expect;
      if (schemaEntry.callback && scenario.checkCalls !== false && observed.calls.length > 0) {
        schemaEntry.naturesCalls = observed.calls;
      }
      if (scenario.checkCalls === false) schemaEntry.naturesCallsAsserted = false;
      if (scenario.note) schemaEntry.note = scenario.note;
      out.get(target.file).push(schemaEntry);
    }
  } finally {
    await modsHandle.close();
  }
  for (const target of tsFiles) {
    const entries = out.get(target.file);
    const doc = {
      schema: 1,
      module: target.module,
      goldenDate: goldenDateOf(target),
      frozenWith: FROZEN_TS,
      source: freshSource(target.module),
      comparison: 'rust/acceptance/golden-harness.mjs encodeValue: object keys sorted; undefined=$undef, NaN/-0/±Infinity=$num, Set=$set, Map=$map; expect is {kind:"value"|"error"}; callback call log compared when naturesCalls is present',
      callbackFixture: CALLBACK_FIXTURE,
      entryCount: entries.length,
      entries: entries.map((e) => ({
        id: e.id, module: e.module, entry: e.entry, op: e.op,
        ...(e.callback ? { callback: e.callback } : {}),
        ...(e.naturesCallsAsserted === false ? { naturesCallsAsserted: false } : {}),
        args: e.args,
        ...(e.naturesCalls ? { naturesCalls: e.naturesCalls } : {}),
        expect: e.expect,
        ...(e.note ? { note: e.note } : {}),
      })),
    };
    legacyDocs.set(target.file, doc);
  }
}

/* ------------------------------------------------- migrated goldens: validation + native replay */
function expectedScenariosFor(module) {
  return scenarios.filter((s) => s.module === module);
}

function validateMigrated(target, doc, { strictErrors }) {
  const tag = target.file;
  const errs = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return [`${tag}: not a JSON object`];
  if (doc.schema !== 1) errs.push(`${tag}: schema must be 1, got ${JSON.stringify(doc.schema)}`);
  if (doc.module !== target.module) errs.push(`${tag}: module must be ${target.module}, got ${JSON.stringify(doc.module)}`);
  if (typeof doc.goldenDate !== 'string' || !doc.goldenDate) errs.push(`${tag}: goldenDate missing`);
  if (typeof doc.frozenWith !== 'string' || !doc.frozenWith) errs.push(`${tag}: frozenWith missing`);
  if (typeof doc.comparison !== 'string' || !doc.comparison) errs.push(`${tag}: comparison missing`);
  if (typeof doc.callbackFixture !== 'string' || !doc.callbackFixture) errs.push(`${tag}: callbackFixture missing`);
  if (!doc.source || typeof doc.source !== 'object') errs.push(`${tag}: source metadata missing`);
  if (!Array.isArray(doc.entries)) return [...errs, `${tag}: entries is not an array`];
  const expectedScenarios = expectedScenariosFor(target.module);
  const expectedIds = expectedScenarios.map((s) => s.id);
  if (doc.entryCount !== doc.entries.length) errs.push(`${tag}: entryCount ${doc.entryCount} != entries.length ${doc.entries.length}`);
  if (doc.entries.length !== expectedIds.length) errs.push(`${tag}: entries ${doc.entries.length} != scenarios ${expectedIds.length}`);
  const storedIds = doc.entries.map((e) => e?.id);
  if (JSON.stringify(storedIds) !== JSON.stringify(expectedIds)) {
    errs.push(`${tag}: entry ids differ from golden-scenarios.mjs\n    stored  : ${JSON.stringify(storedIds)}\n    expected: ${JSON.stringify(expectedIds)}`);
  }
  const seen = new Set();
  for (const e of doc.entries) {
    if (!e || typeof e !== 'object') { errs.push(`${tag}: entry is not an object`); continue; }
    if (seen.has(e.id)) errs.push(`${tag}: duplicate entry id ${e.id}`);
    seen.add(e.id);
    const sc = expectedScenarios.find((s) => s.id === e.id);
    if (sc) {
      if (e.module !== target.module) errs.push(`${e.id}: module ${JSON.stringify(e.module)} != ${target.module}`);
      if (e.entry !== sc.entry) errs.push(`${e.id}: entry ${JSON.stringify(e.entry)} != ${sc.entry}`);
      if (e.op !== sc.op) errs.push(`${e.id}: op ${JSON.stringify(e.op)} != ${JSON.stringify(sc.op)}`);
    }
    if (!Array.isArray(e.args)) errs.push(`${e.id}: args missing/not an array`);
    if (!e.expect || (e.expect.kind !== 'value' && e.expect.kind !== 'error')) { errs.push(`${e.id}: bad expect envelope`); continue; }
    if (e.expect.kind === 'value') {
      if (!('value' in e.expect)) errs.push(`${e.id}: value envelope without value`);
    } else {
      if (typeof e.expect.name !== 'string' || !e.expect.name) errs.push(`${e.id}: error envelope without name`);
      if (typeof e.expect.message !== 'string') errs.push(`${e.id}: error envelope without message`);
      if (strictErrors && e.expect.name === 'RocoBridgeError' && (typeof e.expect.op !== 'string' || typeof e.expect.reason !== 'string')) {
        errs.push(`${e.id}: RocoBridgeError envelopes must record {name:"RocoBridgeError", op, reason}; got ${JSON.stringify(e.expect)}`);
      }
    }
  }
  return errs;
}

const migratedResults = new Map(); // file -> { fatal?, failures:[], changed:[], total, doc }
let migratedHandle = null;

async function processMigrated() {
  if (!migratedFiles.length) return;
  migratedHandle = await openModules('native');
  const realBridge = typeof migratedHandle.bridge?.invoke === 'function'
    && migratedHandle.evidence.nativeLoaded === true
    && process.env.ROCO_TS_ORACLE !== '1';
  if (!realBridge) {
    const fatal = `native bridge is not active (invoke=${typeof migratedHandle.bridge?.invoke}, nativeLoaded=${migratedHandle.evidence.nativeLoaded}, ROCO_TS_ORACLE=${process.env.ROCO_TS_ORACLE ?? 'unset'}); migrated goldens can only be checked against the real native bridge`;
    for (const target of migratedFiles) migratedResults.set(target.file, { fatal, failures: [], changed: [], total: 0, doc: null });
    await migratedHandle.close();
    return;
  }
  for (const target of migratedFiles) {
    const res = { failures: [], changed: [], total: 0, doc: null };
    migratedResults.set(target.file, res);
    const diskPath = join(GOLDEN_DIR, target.file);
    if (!existsSync(diskPath)) { res.failures.push(`MISSING golden file: rust/acceptance/golden/${target.file}`); continue; }
    let disk;
    let raw;
    try {
      raw = readFileSync(diskPath, 'utf8');
      disk = JSON.parse(raw);
    } catch (e) {
      res.failures.push(`${target.file}: unparseable JSON (${e.message})`);
      continue;
    }
    const structural = validateMigrated(target, disk, { strictErrors: CHECK });
    if (structural.length) res.failures.push(...structural);
    const expectedIds = expectedScenariosFor(target.module).map((s) => s.id);
    const idsOk = Array.isArray(disk?.entries) && JSON.stringify(disk.entries.map((e) => e?.id)) === JSON.stringify(expectedIds);
    if (!idsOk) continue;

    for (const entry of disk.entries) {
      res.total += 1;
      let observed;
      try {
        observed = replayEntry(migratedHandle.mods, entry);
      } catch (e) {
        res.failures.push(`${entry.id}: harness replay threw ${e?.stack || e}`);
        continue;
      }
      if (CHECK) {
        if (!expectEqual(observed.expect, entry.expect)) {
          res.failures.push(`${entry.id}: NATIVE REPLAY DIFF\n${describeDiff(observed.expect, entry.expect)}`);
          continue;
        }
        if (entry.naturesCalls && JSON.stringify(entry.naturesCalls) !== JSON.stringify(observed.calls)) {
          res.failures.push(`${entry.id}: CALLS DIFF\n    stored : ${JSON.stringify(entry.naturesCalls)}\n    native : ${JSON.stringify(observed.calls)}`);
        }
      } else if (observed.expect.kind === 'error') {
        // Expected-error envelopes are refreshed from the real production entry. A value expectation is only
        // allowed to become a bridge error when it was the canonical empty array (malformed input probes
        // such as mode:'bogus' returned [] from the old TS path); any other value is never overwritten.
        // A stored expected-error may be refreshed to the observed error class/message: migrated modules can
        // throw both bridge errors (RocoBridgeError{op,reason,message}) and pre-bridge JS TypeErrors when the
        // malformed input violates the TS signature before/after a bridge round-trip (e.g. shinyCollection
        // owned=null, naturesOf=null, species=null). The old TS-oracle TypeError wording is not a contract.
        const stored = entry.expect;
        const mayRefresh = stored && (stored.kind === 'error'
          || (observed.expect.name === 'RocoBridgeError' && stored.kind === 'value' && Array.isArray(stored.value) && stored.value.length === 0));
        if (!mayRefresh) {
          res.failures.push(`${entry.id}: REFUSING to overwrite a non-empty golden value with a bridge error\n${describeDiff(observed.expect, stored)}`);
          continue;
        }
        if (!expectEqual(observed.expect, stored)) {
          res.changed.push(`${entry.id}: ${JSON.stringify(stored)} -> ${JSON.stringify(observed.expect)}`);
          entry.expect = observed.expect;
        }
        if (entry.naturesCalls && JSON.stringify(entry.naturesCalls) !== JSON.stringify(observed.calls)) {
          res.failures.push(`${entry.id}: CALLS DIFF\n    stored : ${JSON.stringify(entry.naturesCalls)}\n    native : ${JSON.stringify(observed.calls)}`);
        }
      } else if (!expectEqual(observed.expect, entry.expect)) {
        res.failures.push(`${entry.id}: REFUSING to overwrite golden expectation; real bridge differs\n${describeDiff(observed.expect, entry.expect)}`);
      }
    }

    const freshMeta = {
      schema: 1,
      module: target.module,
      migrated: true,
      goldenDate: goldenDateOf(target),
      frozenWith: FROZEN_NATIVE,
      source: freshSource(target.module),
      comparison: disk.comparison,
      callbackFixture: disk.callbackFixture,
      entryCount: disk.entries.length,
    };
    if (CHECK) {
      for (const k of MIGRATED_META_KEYS) {
        if (JSON.stringify(disk[k]) !== JSON.stringify(freshMeta[k])) {
          res.failures.push(`META DIFF ${target.file}.${k}: stored ${JSON.stringify(disk[k])} fresh ${JSON.stringify(freshMeta[k])}`);
        }
      }
      const unexpectedKeys = Object.keys(disk).filter((k) => k !== 'entries' && !MIGRATED_META_KEYS.includes(k));
      if (unexpectedKeys.length) res.failures.push(`UNEXPECTED meta keys in ${target.file}: ${unexpectedKeys.join(', ')}`);
      if (res.failures.length === 0) {
        const canonical = JSON.stringify({ ...freshMeta, entries: disk.entries }, null, 2) + '\n';
        if (raw !== canonical) res.failures.push(`SERIALIZED FORMAT DIFF in ${target.file}: stored file is not canonical (field order / 2-space JSON / trailing newline)`);
      }
    } else {
      res.doc = { ...freshMeta, entries: disk.entries };
    }
  }
  await migratedHandle.close();
}

await freezeLegacy();
await processMigrated();

const selected = (file) => !scoped.length || scoped.includes(file);

if (!CHECK) {
  const blockers = [...problems];
  for (const target of migratedFiles) {
    if (!selected(target.file)) continue;
    const res = migratedResults.get(target.file);
    if (res?.fatal) blockers.push(`${target.file}: ${res.fatal}`);
    for (const f of res?.failures ?? []) blockers.push(`${target.file}: ${f}`);
  }
  for (const f of scoped) if (!FILES.some((t) => t.file === f)) blockers.push(`unknown golden file in filter: ${f}`);
  if (blockers.length) {
    console.error('FREEZE REFUSED (nothing written):\n  ' + blockers.join('\n  '));
    process.exit(1);
  }
  if (!existsSync(GOLDEN_DIR)) mkdirSync(GOLDEN_DIR, { recursive: true });
  let total = 0;
  for (const target of FILES) {
    if (!selected(target.file)) continue;
    if (target.migrated) {
      const res = migratedResults.get(target.file);
      for (const line of res.changed) console.log(`  refreshed expected-error ${line}`);
      writeFileSync(join(GOLDEN_DIR, target.file), JSON.stringify(res.doc, null, 2) + '\n', 'utf8');
      const errors = res.doc.entries.filter((e) => e.expect.kind === 'error').length;
      const cbs = res.doc.entries.filter((e) => e.callback).length;
      console.log(`wrote rust/acceptance/golden/${target.file}: ${res.doc.entries.length} entries (value ${res.doc.entries.length - errors}, expected-error ${errors}, callback ${cbs}) [migrated: value entries verified via native bridge and kept; ${res.changed.length} expected-error envelope(s) refreshed]`);
      total += res.doc.entries.length;
    } else {
      const doc = legacyDocs.get(target.file);
      writeFileSync(join(GOLDEN_DIR, target.file), JSON.stringify(doc, null, 2) + '\n', 'utf8');
      const errors = doc.entries.filter((e) => e.expect.kind === 'error').length;
      const cbs = doc.entries.filter((e) => e.callback).length;
      console.log(`wrote rust/acceptance/golden/${target.file}: ${doc.entries.length} entries (value ${doc.entries.length - errors}, expected-error ${errors}, callback ${cbs})`);
      total += doc.entries.length;
    }
  }
  console.log(`golden freeze OK: ${total} entries`);
  process.exit(0);
}

/* ------------------------------------------------- --check: no writes */
let failures = problems.length;
for (const p of problems) console.error(`  ${p}`);
let total = 0;

// migrated goldens: results computed above against the real native bridge
for (const target of migratedFiles) {
  if (!selected(target.file)) continue;
  const res = migratedResults.get(target.file);
  if (res?.fatal) { console.error(`  ${res.fatal}`); failures += 1; continue; }
  total += res.total;
  for (const f of res.failures) { console.error(`  ${f}`); failures += 1; }
}

// TS-oracle goldens: compare regenerated entries with disk (entry-by-entry canonical comparison)
for (const target of tsFiles) {
  if (!selected(target.file)) continue;
  const doc = legacyDocs.get(target.file);
  const diskPath = join(GOLDEN_DIR, target.file);
  if (!existsSync(diskPath)) { console.error(`MISSING golden file: rust/acceptance/golden/${target.file}`); failures += 1; continue; }
  const before = JSON.parse(readFileSync(diskPath, 'utf8'));
  const diskById = new Map((before.entries ?? []).map((e) => [e.id, e]));
  const freshIds = new Set(doc.entries.map((e) => e.id));
  for (const entry of doc.entries) {
    total += 1;
    const old = diskById.get(entry.id);
    if (!old) { console.error(`  MISSING entry in ${target.file}: ${entry.id}`); failures += 1; continue; }
    if (!expectEqual(old.expect, entry.expect)) {
      console.error(`  EXPECT DIFF ${entry.id}:\n${describeDiff(entry.expect, old.expect)}`);
      failures += 1;
    }
    if (JSON.stringify(old.args) !== JSON.stringify(entry.args)) {
      console.error(`  ARGS DIFF ${entry.id} (stored args differ from scenario args; golden is stale)`);
      failures += 1;
    }
    if (old.naturesCalls && JSON.stringify(old.naturesCalls) !== JSON.stringify(entry.naturesCalls ?? [])) {
      console.error(`  CALLS DIFF ${entry.id}:\n    stored : ${JSON.stringify(old.naturesCalls)}\n    fresh  : ${JSON.stringify(entry.naturesCalls)}`);
      failures += 1;
    }
  }
  for (const old of before.entries ?? []) {
    if (!freshIds.has(old.id)) { console.error(`  STALE entry in ${target.file}: ${old.id}`); failures += 1; }
  }
  if (before.module !== doc.module) { console.error(`  MODULE DIFF in ${target.file}: ${before.module} != ${doc.module}`); failures += 1; }
  if (JSON.stringify(before.source) !== JSON.stringify(doc.source)) {
    console.error(`  SOURCE META DIFF in ${target.file} (module sha/git metadata changed since freeze):\n    stored : ${JSON.stringify(before.source)}\n    fresh  : ${JSON.stringify(doc.source)}`);
    failures += 1;
  }
  if (JSON.stringify(before.entries) !== JSON.stringify(doc.entries)) {
    console.error(`  SERIALIZED ENTRIES DIFF in ${target.file} (entry fields/notes/callback drift; re-freeze)`);
    failures += 1;
  }
}
for (const d of goldenFiles()) {
  if (!FILES.some((t) => t.file === d.name)) {
    if (!scoped.length) { console.error(`  UNEXPECTED golden file on disk: rust/acceptance/golden/${d.name}`); failures += 1; }
  }
}
for (const f of scoped) {
  if (!FILES.some((t) => t.file === f)) { console.error(`  UNKNOWN golden file in filter: ${f}`); failures += 1; }
}
if (failures) {
  console.error(`golden --check FAILED: ${failures} issue(s) across ${total} entries`);
  process.exit(1);
}
console.log(`golden --check OK: ${total} entries verified (TS-oracle modules against ROCO_TS_ORACLE=1; migrated modules against the real native bridge)`);
process.exit(0);
