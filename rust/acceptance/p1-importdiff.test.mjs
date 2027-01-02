// P1 去 TS 兼容（importDiff 迁移）后的桥错误协议验收（含 null 合法化修订）。
//   node --test rust/acceptance/p1-importdiff.test.mjs
//
// 契约（2026-12-31 23:55 修订）：合法空值 raw null 原样透传；invokeOrThrow 只把 undefined / {unsupported:true}
// 判 unsupported；非可空 op 的调用方（如 computeAddedPets/analyzeImport）遇到 null 或形状不符 → invalid-result；
// 未知 op / JSON 序列化异常不做包装，原样传播（native/wasm 实测均 TypeError）。
//
// 覆盖：
// 1. ROCO_TS_ORACLE=1（或桥产物缺失）时生产函数必须抛 RocoBridgeError{op, reason:'bridge-unavailable'}，绝不回落纯 TS。
// 2. 真桥（native + wasm）下显式 unsupported 信封（bridge 校验拒绝的入参，如 analyzeImport bad mode / previous:null、
//    shinyNatureTypeOf(非字符串)）→ RocoBridgeError{op, reason:'unsupported'}，带确定性 message。
// 3. 真桥合法空值：raw shinyNatureTypeOf('不存在')/('不存在的性格') === null；invokeOrThrow 返回 null 透传；
//    生产 shinyNatureTypeOf(未知性格) 返回 null。
// 4. 非可空 op：raw computeAddedPets(null,[]) === null，invokeOrThrow 仍返回 null（不被误判 unsupported），
//    生产 computeAddedPets(null,[]) 包装为 RocoBridgeError{op:'computeAddedPets', reason:'invalid-result'}。
// 5. 未知 op、JSON 循环引用异常原样传播，不是 RocoBridgeError。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openModules } from './golden-harness.mjs';

const VALID_IMPORT = () => ({ previous: [], imported: [], species: [], eggGroupNames: {}, mode: 'perfect' });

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

test('p1 importDiff: ROCO_TS_ORACLE=1 → RocoBridgeError(bridge-unavailable)，无 TS 回落', async () => {
  process.env.ROCO_TS_ORACLE = '1';
  const handle = await openModules('ts');
  try {
    assert.equal(process.env.ROCO_TS_ORACLE, '1');
    assert.equal(handle.bridge.invoke, null, 'ts oracle mode must resolve invoke=null (no bridge)');
    assert.equal(handle.evidence.bridgeInvokeType, 'object');
    assert.equal(handle.evidence.wasmInstances, 0);
    const cases = [
      ['computeAddedPets', 'computeAddedPets', () => handle.mods.importDiff.computeAddedPets([], [])],
      ['computeAddedPets(null previous)', 'computeAddedPets', () => handle.mods.importDiff.computeAddedPets(null, [])],
      ['analyzeImport', 'analyzeImport', () => handle.mods.importDiff.analyzeImport(VALID_IMPORT())],
      ['analyzeImport(bad mode)', 'analyzeImport', () => handle.mods.importDiff.analyzeImport({ ...VALID_IMPORT(), mode: 'bogus' })],
      ['analyzeImport(previous null)', 'analyzeImport', () => handle.mods.importDiff.analyzeImport({ ...VALID_IMPORT(), previous: null })],
    ];
    for (const [label, op, fn] of cases) {
      const r = capture(fn);
      assert.equal('returned' in r, false, `${label}: must throw bridge-unavailable, got value ${JSON.stringify(r.returned)}`);
      const err = r.err;
      assert.equal(err?.name, 'RocoBridgeError', `${label}: error class ${err?.name}`);
      assert.equal(err?.op, op, `${label}: err.op`);
      assert.equal(err?.reason, 'bridge-unavailable', `${label}: err.reason`);
      assert.equal(err?.message, `Rust 桥调用失败 op=${op} reason=bridge-unavailable`, `${label}: err.message`);
    }
  } finally {
    await handle.close();
    delete process.env.ROCO_TS_ORACLE;
  }
});

for (const mode of ['native', 'wasm']) {
  test(`p1 importDiff: ${mode} 真桥错误协议 + null 合法化 + 未知 op / JSON 序列化异常透传`, async () => {
    const handle = await openModules(mode);
    try {
      // 真桥硬门：必须真的构造/加载了对应实现，否则下面的 unsupported / null 断言没有意义。
      assert.equal(process.env.ROCO_TS_ORACLE ?? 'unset', 'unset');
      assert.equal(typeof handle.bridge.invoke, 'function', 'real bridge invoke must be active');
      if (mode === 'native') assert.equal(handle.evidence.nativeLoaded, true, 'roco.node not loaded');
      else assert.ok(handle.evidence.wasmInstances >= 1, 'wasm bridge was not constructed');

      // (a) 显式 unsupported 信封 / 桥校验拒绝：仍包装为 RocoBridgeError{op, reason:'unsupported'}，确定性 message。
      const bogus = capture(() => handle.mods.importDiff.analyzeImport({ ...VALID_IMPORT(), mode: 'bogus' }));
      assertBridgeError(bogus, 'analyzeImport', 'unsupported', 'analyzeImport bad mode');

      // analyzeImport 的 ImportAnalysisInput.previous 是 Vec<AccountSnapshot>：桥把 JSON null 当域内不支持，
      // 返回显式 {"unsupported":true} 信封（实测 native/wasm 一致）→ 仍必须是 unsupported，不能改写成 invalid-result。
      const rawPrevNull = handle.bridge.invoke('analyzeImport', [{ previous: null, imported: [], species: [], mode: 'perfect' }]);
      assert.deepEqual(rawPrevNull, { unsupported: true }, 'analyzeImport previous:null raw envelope must stay {unsupported:true}');
      const nullPrevAnalyze = capture(() => handle.mods.importDiff.analyzeImport({ ...VALID_IMPORT(), previous: null }));
      assertBridgeError(nullPrevAnalyze, 'analyzeImport', 'unsupported', 'analyzeImport previous null');

      // shinyNatureTypeOf(非字符串)：域内不支持 → 显式信封 → unsupported；raw invokeOrThrow 与生产入口都如此。
      const rawShinyBad = handle.bridge.invoke('shinyNatureTypeOf', [123]);
      assert.deepEqual(rawShinyBad, { unsupported: true }, 'shinyNatureTypeOf(123) raw envelope must be {unsupported:true}');
      const wrappedShinyBad = capture(() => handle.bridge.invokeOrThrow('shinyNatureTypeOf', [123]));
      assertBridgeError(wrappedShinyBad, 'shinyNatureTypeOf', 'unsupported', 'invokeOrThrow shinyNatureTypeOf(123)');
      const prodShinyBad = capture(() => handle.mods.shiny.shinyNatureTypeOf(123));
      assertBridgeError(prodShinyBad, 'shinyNatureTypeOf', 'unsupported', 'production shinyNatureTypeOf(123)');

      // (b) 合法空值 null：raw === null，invokeOrThrow 原样返回 null，生产 shinyNatureTypeOf(未知性格) === null。
      for (const unknownNature of ['不存在', '不存在的性格']) {
        const raw = handle.bridge.invoke('shinyNatureTypeOf', [unknownNature]);
        assert.equal(raw, null, `raw shinyNatureTypeOf(${JSON.stringify(unknownNature)}) must be null`);
        const passthrough = handle.bridge.invokeOrThrow('shinyNatureTypeOf', [unknownNature]);
        assert.equal(passthrough, null, `invokeOrThrow must pass legal null through (${unknownNature})`);
        const prod = handle.mods.shiny.shinyNatureTypeOf(unknownNature);
        assert.equal(prod, null, `production shinyNatureTypeOf(${JSON.stringify(unknownNature)}) must return null, not throw`);
      }
      // 合法性格仍能命中：raw 返回分类 key 'atk'，生产入口映射为 ShinyNatureType 对象，确保上面的 null 不是因为整条链路坏了。
      assert.equal(handle.bridge.invoke('shinyNatureTypeOf', ['固执']), 'atk');
      assert.equal(handle.mods.shiny.shinyNatureTypeOf('固执')?.key, 'atk');

      // (c) 非可空 op：raw computeAddedPets(null,[]) 返回 null；invokeOrThrow 不能把它误判为 unsupported，
      // 必须原样透传 null，由 computeAddedPets 自己的形状校验抛 invalid-result。
      const rawComputeNull = handle.bridge.invoke('computeAddedPets', [null, []]);
      assert.equal(rawComputeNull, null, 'raw computeAddedPets(null,[]) must be null');
      const passthroughComputeNull = handle.bridge.invokeOrThrow('computeAddedPets', [null, []]);
      assert.equal(passthroughComputeNull, null, 'invokeOrThrow must pass null through for non-nullable ops; shape check belongs to caller');
      const nullPrev = capture(() => handle.mods.importDiff.computeAddedPets(null, []));
      assertBridgeError(nullPrev, 'computeAddedPets', 'invalid-result', 'computeAddedPets(null,[])');
      // 反证：若 invokeOrThrow 误把 null 当 unsupported，上面 raw/passthrough 或 reason 断言会失败。
      assert.notEqual(nullPrev.err?.reason, 'unsupported');

      // (d) 未知 op（直接经真桥 invoke）：native/wasm 实测均 TypeError，原样传播，不包装成 RocoBridgeError。
      const unknown = capture(() => handle.bridge.invoke('definitely_not_a_roco_op', []));
      assert.ok(unknown.err instanceof Error, 'unknown op must throw an Error, got ' + JSON.stringify(unknown.returned));
      assert.equal(unknown.err.name, 'TypeError', 'unknown op must throw TypeError in both native and wasm');
      assert.notEqual(unknown.err.name, 'RocoBridgeError', 'unknown op error must pass through unwrapped');

      // (e) JSON 序列化异常（循环引用）：原样透传 TypeError，不是 RocoBridgeError；生产包装函数与裸桥 invoke 同类同消息。
      const circular = {}; circular.self = circular;
      const rawCircular = capture(() => handle.bridge.invoke('analyzeImport', [circular]));
      assert.ok(rawCircular.err instanceof Error, 'raw circular JSON must throw');
      assert.notEqual(rawCircular.err.name, 'RocoBridgeError');
      assert.equal(rawCircular.err.name, 'TypeError');
      const prodCircular = capture(() => handle.mods.importDiff.analyzeImport(circular));
      assert.ok(prodCircular.err instanceof Error, 'production circular JSON must throw');
      assert.notEqual(prodCircular.err.name, 'RocoBridgeError');
      assert.equal(prodCircular.err.name, rawCircular.err.name, 'production wrapper must pass JSON serialization error through unchanged');
      assert.equal(prodCircular.err.message, rawCircular.err.message);

      console.log(`P1_BRIDGE_ERROR_EVIDENCE ${mode} ` + JSON.stringify({
        bogus: { name: bogus.err.name, op: bogus.err.op, reason: bogus.err.reason, message: bogus.err.message },
        analyzeImportPreviousNull: { raw: rawPrevNull, name: nullPrevAnalyze.err.name, op: nullPrevAnalyze.err.op, reason: nullPrevAnalyze.err.reason, message: nullPrevAnalyze.err.message },
        shinyUnknownNature: { raw: handle.bridge.invoke('shinyNatureTypeOf', ['不存在的性格']), passthrough: handle.bridge.invokeOrThrow('shinyNatureTypeOf', ['不存在的性格']), prod: handle.mods.shiny.shinyNatureTypeOf('不存在的性格') },
        shinyNonString: { raw: rawShinyBad, reason: prodShinyBad.err.reason, message: prodShinyBad.err.message },
        computeAddedPetsNull: { raw: rawComputeNull, passthrough: passthroughComputeNull, name: nullPrev.err.name, op: nullPrev.err.op, reason: nullPrev.err.reason, message: nullPrev.err.message },
        unknownOp: { name: unknown.err.name, message: unknown.err.message },
        circular: { name: prodCircular.err.name, messageFirstLine: String(prodCircular.err.message).split('\n')[0] },
      }));
    } finally {
      await handle.close();
    }
  });
}

// 防回归：op-manifest 是「Rust 去 TS 兼容」的进度台账。迁移后的 op 必须继续登记（required-call），
// 总数/金样本数不能因迁移而缩水；以后每迁一批，这些数字只能升不能降。
test('op-manifest 台账保留 invokeOrThrow 已迁移 op，不回退总数与金样本统计', () => {
  const manifest = JSON.parse(readFileSync(new URL('./ops-manifest.json', import.meta.url), 'utf8'));
  const rows = new Map(manifest.ops.map((o) => [o.op, o]));

  assert.equal(manifest.ops.length, manifest.summary.totalOps, 'ops 行数应与 summary.totalOps 一致');
  assert.ok(manifest.summary.totalOps >= 206, `totalOps 不得低于 206（实际 ${manifest.summary.totalOps}）`);
  assert.ok(manifest.summary.totalCallSites >= 212, `totalCallSites 不得低于 212（实际 ${manifest.summary.totalCallSites}）`);
  assert.equal(manifest.summary.missingInRust, 0);
  assert.ok(Array.isArray(manifest.requiredCallEntries) && manifest.requiredCallEntries.includes('invokeOrThrow'));

  for (const op of ['computeAddedPets', 'analyzeImport']) {
    const row = rows.get(op);
    assert.ok(row, `manifest 丢失已迁移 op: ${op}`);
    assert.ok(
      row.calls.some((c) => c.via === 'required-call' && c.file === 'src/domain/importDiff.ts'),
      `${op} 应记录 required-call 调用点`,
    );
    assert.ok(row.calls.every((c) => c.via === 'required-call'), `${op} 迁移后不应再有旧调用类型`);
    assert.notEqual(row.tsFallback?.value, 'yes', `${op} 不应被判为带 TS 回退`);
    assert.equal(row.tsFallback?.value, 'no');
    assert.equal(row.tsFallback?.migrated, true);
    assert.deepEqual(row.tsFallback?.evidence, []);
    assert.equal(row.missingInRust, false);
    assert.equal(row.hasGolden, true);
    assert.ok(row.golden.length > 0);
  }

  const goldenTotal = manifest.ops.reduce((n, o) => n + o.golden.length, 0);
  assert.equal(manifest.summary.goldenEntries, goldenTotal, 'goldenEntries 应与逐 op golden 合计一致');
  assert.ok(manifest.summary.goldenEntries >= 78, `goldenEntries 不得低于 78（实际 ${manifest.summary.goldenEntries}）`);
  assert.ok(manifest.summary.opsWithGolden >= 21, `opsWithGolden 不得低于 21（实际 ${manifest.summary.opsWithGolden}）`);
  assert.ok(manifest.summary.requiredCallOps >= 2, `requiredCallOps 不得低于 2（实际 ${manifest.summary.requiredCallOps}）`);

  const yes = manifest.ops.filter((o) => o.tsFallback?.value === 'yes').length;
  const no = manifest.ops.filter((o) => o.tsFallback?.value === 'no').length;
  assert.equal(yes, manifest.summary.opsWithTsFallback);
  assert.equal(no, manifest.summary.opsWithoutTsFallback);
  assert.equal(yes + no, manifest.ops.length);
});
