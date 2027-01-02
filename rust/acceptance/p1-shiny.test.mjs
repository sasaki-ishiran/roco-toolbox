// P1 去 TS 兼容（shinyCollection 迁移）后的桥协议反证。
//   node --test rust/acceptance/p1-shiny.test.mjs
//
// 覆盖：
// 1. ROCO_TS_ORACLE=1（桥不可用）时 19 个 op 的生产入口全部抛 RocoBridgeError{op, reason:'bridge-unavailable'}，
//    不回落 TS、不进入回调。
// 2. native + wasm 真桥：显式 unsupported 信封 → RocoBridgeError(unsupported)；
//    未知 op / JSON 循环引用异常原样传播 TypeError，不包装成 RocoBridgeError；
//    合法入参仍返回真实结果（反证桥确实在工作）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAllEntries, openModules, replayEntry } from './golden-harness.mjs';

const SHINY_OPS = [
  'analyzeShinyMotherLineages', 'buildShinyFallbackPlans', 'buildShinyMotherGroups', 'buildShinyPlans',
  'buildShinyStudPlans', 'buildShinyTargets', 'computeShinyCollectionProgress', 'evaluateShinyPair',
  'isShinyPlanAdmitted', 'mainNatureChance', 'meetsShinyTarget', 'nextShinyGeneration', 'qualityScore',
  'shinyGroupRate', 'shinyMalesByEggGroup', 'shinyNatureTypeOf', 'shinyPlanVisible', 'shinyPlansForView',
  'withPlanStud',
];

function capture(fn) {
  try { return { returned: fn() }; } catch (err) { return { err }; }
}

function assertBridgeError(r, op, reason, label) {
  assert.equal('returned' in r, false, `${label}: must throw ${reason}, got value ${JSON.stringify(r.returned)}`);
  const err = r.err;
  assert.equal(err?.name, 'RocoBridgeError', `${label}: error class ${err?.name}`);
  assert.ok(err instanceof Error, `${label}: error must be an Error instance`);
  assert.equal(err?.op, op, `${label}: err.op`);
  assert.equal(err?.reason, reason, `${label}: err.reason`);
  assert.equal(err?.message, `Rust 桥调用失败 op=${op} reason=${reason}`, `${label}: err.message`);
}

test('p1 shiny: 19 个 op 全部纳入（与清单一致）', () => {
  assert.equal(new Set(SHINY_OPS).size, 19);
});

test('p1 shiny: ROCO_TS_ORACLE=1 → 19 个 op 均抛 RocoBridgeError(bridge-unavailable)，无 TS 回落', async () => {
  const entries = loadAllEntries().filter((e) => e.module === 'src/domain/shinyCollection.ts' && e.expect.kind === 'value');
  const firstByOp = new Map();
  for (const entry of entries) {
    if (!firstByOp.has(entry.op)) firstByOp.set(entry.op, entry);
  }
  assert.deepEqual([...firstByOp.keys()].sort(), [...SHINY_OPS].sort(), 'golden value entries must cover every shiny op');

  const handle = await openModules('ts');
  try {
    assert.equal(process.env.ROCO_TS_ORACLE, '1');
    assert.equal(handle.bridge.invoke, null, 'ts oracle mode must resolve invoke=null (no bridge)');
    assert.equal(handle.evidence.wasmInstances, 0);
    for (const op of SHINY_OPS) {
      const entry = firstByOp.get(op);
      const actual = replayEntry(handle.mods, entry);
      assert.equal(actual.expect.kind, 'error', `${op}: must throw bridge-unavailable, got value ${JSON.stringify(actual.expect).slice(0, 200)}`);
      assert.equal(actual.expect.name, 'RocoBridgeError', `${op}: error class ${actual.expect.name}`);
      assert.equal(actual.expect.op, op, `${op}: err.op`);
      assert.equal(actual.expect.reason, 'bridge-unavailable', `${op}: err.reason`);
      assert.equal(actual.expect.message, `Rust 桥调用失败 op=${op} reason=bridge-unavailable`, `${op}: err.message`);
      assert.deepEqual(actual.calls, [], `${op}: callback must not run after bridge-unavailable`);
    }
  } finally {
    await handle.close();
  }
});

for (const mode of ['native', 'wasm']) {
  test(`p1 shiny: ${mode} 真桥 unsupported / 未知 op / 循环引用透传 / 合法调用`, async () => {
    const handle = await openModules(mode);
    try {
      assert.equal(process.env.ROCO_TS_ORACLE ?? 'unset', 'unset');
      assert.equal(typeof handle.bridge.invoke, 'function', 'real bridge invoke must be active');
      if (mode === 'native') assert.equal(handle.evidence.nativeLoaded, true, 'roco.node not loaded');
      else assert.ok(handle.evidence.wasmInstances >= 1, 'wasm bridge was not constructed');

      // 显式 unsupported 信封：raw 为 {unsupported:true}，invokeOrThrow 与生产入口包装为 unsupported。
      const rawBad = handle.bridge.invoke('shinyNatureTypeOf', [123]);
      assert.deepEqual(rawBad, { unsupported: true }, 'shinyNatureTypeOf(123) raw envelope');
      const wrappedBad = capture(() => handle.bridge.invokeOrThrow('shinyNatureTypeOf', [123]));
      assertBridgeError(wrappedBad, 'shinyNatureTypeOf', 'unsupported', 'invokeOrThrow shinyNatureTypeOf(123)');
      const prodBad = capture(() => handle.mods.shiny.shinyNatureTypeOf(123));
      assertBridgeError(prodBad, 'shinyNatureTypeOf', 'unsupported', 'production shinyNatureTypeOf(123)');

      // 多轮回调入口在首轮被桥拒绝时同样抛 unsupported，不试图走 TS 算法或回调。
      const rawPlanBad = handle.bridge.invoke('withPlanStud', [null, null]);
      assert.deepEqual(rawPlanBad, { unsupported: true }, 'withPlanStud(null,null) raw envelope');
      const prodPlanBad = capture(() => handle.mods.shiny.withPlanStud(null, null));
      assertBridgeError(prodPlanBad, 'withPlanStud', 'unsupported', 'production withPlanStud(null,null)');

      // 合法调用反证桥在工作：未知性格合法 null 透传，已知性格命中，概率值正确。
      const rawNull = handle.bridge.invoke('shinyNatureTypeOf', ['不存在的性格']);
      assert.equal(rawNull, null, 'raw shinyNatureTypeOf(unknown) must be null');
      assert.equal(handle.bridge.invokeOrThrow('shinyNatureTypeOf', ['不存在的性格']), null);
      assert.equal(handle.mods.shiny.shinyNatureTypeOf('不存在的性格'), null);
      assert.equal(handle.bridge.invoke('shinyNatureTypeOf', ['固执']), 'atk');
      assert.equal(handle.mods.shiny.shinyNatureTypeOf('固执')?.key, 'atk');
      assert.equal(handle.mods.shiny.shinyGroupRate('double'), 1.44);
      assert.equal(handle.mods.shiny.mainNatureChance('固执', '固执', '固执'), 60);

      // 未知 op：真桥抛 TypeError，原样传播，不包装成 RocoBridgeError。
      const unknown = capture(() => handle.bridge.invoke('definitely_not_a_roco_op', []));
      assert.ok(unknown.err instanceof Error, 'unknown op must throw an Error, got ' + JSON.stringify(unknown.returned));
      assert.equal(unknown.err.name, 'TypeError', 'unknown op must throw TypeError');
      assert.notEqual(unknown.err.name, 'RocoBridgeError', 'unknown op error must pass through unwrapped');

      // JSON 序列化异常（循环引用）：生产包装与裸桥同类同消息，不包装成 RocoBridgeError。
      const circular = {};
      circular.self = circular;
      const rawCircular = capture(() => handle.bridge.invoke('withPlanStud', [circular, null]));
      assert.equal(rawCircular.err?.name, 'TypeError', 'raw circular JSON must throw TypeError');
      const prodCircular = capture(() => handle.mods.shiny.withPlanStud(circular, null));
      assert.equal(prodCircular.err?.name, 'TypeError', 'production circular JSON must throw TypeError');
      assert.notEqual(prodCircular.err?.name, 'RocoBridgeError');
      assert.equal(prodCircular.err.message, rawCircular.err.message, 'production wrapper must pass JSON serialization error through unchanged');

      console.log(`P1_SHINY_BRIDGE_EVIDENCE ${mode} ` + JSON.stringify({
        unsupported: { raw: rawBad, name: prodBad.err.name, op: prodBad.err.op, reason: prodBad.err.reason, message: prodBad.err.message },
        withPlanStudUnsupported: { raw: rawPlanBad, op: prodPlanBad.err.op, reason: prodPlanBad.err.reason, message: prodPlanBad.err.message },
        legalNull: { raw: rawNull, prod: handle.mods.shiny.shinyNatureTypeOf('不存在的性格') },
        knownNature: { raw: 'atk', prod: handle.mods.shiny.shinyNatureTypeOf('固执')?.key },
        unknownOp: { name: unknown.err.name, message: unknown.err.message },
        circular: { name: prodCircular.err.name, messageFirstLine: String(prodCircular.err.message).split('\n')[0] },
      }));
    } finally {
      await handle.close();
    }
  });
}

test('p1 shiny: 生产源无 TS 回退/兼容残留', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../src/domain/shinyCollection.ts', import.meta.url), 'utf8');
  for (const banned of [/hasAccessor/, /anyHasAccessor/, /accessorCompat/, /WithoutBridge/, /\bCompat\b/, /ROCO_TS_ORACLE/, /invoke\?\./]) {
    assert.equal(banned.test(src), false, `shinyCollection.ts still matches ${banned}`);
  }
});
