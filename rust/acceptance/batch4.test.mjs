import { frozen } from './frozen-suites.mjs';
/**
 * 第四批先红验收 + 桥契约定义（T-20261230-16 / D7 独立验收）。
 *
 * 机制沿用 rust/acceptance/coverage.test.mjs：Vite 插件替换 invoke 为
 * `__qaValue(op, real(op, args))`；ROCO_TS_ORACLE=1 取 TS 基准；wasm 模式注入
 * rust/bridge/dist/roco.wasm 的 base64；native/wasm 双桥断言 `ts[op].seen===0`、
 * `seen>0`、与 TS oracle deepEqual，并用第 0 组空结果回放到第 1 组输入做反向断言。
 *
 * 精确桥契约表（参数均为 JSON 数组，调用端 `invoke(op, args)`）：
 * | op | TS 入口 | Rust 实现 | 参数 JSON 形状 | 返回 JSON 形状 | 需还原语义 |
 * | matchesMotherVoice | src/domain/motherCriteria.ts:66 matchesMotherVoice | rust/roco-domain/src/mother_criteria.rs:55 matches_mother_voice | [voiceDb:number, voices:string[]] | boolean | 任一声音选项命中即 true；'+100'=100、'-100'=-100、'婉转声'=96..100、'粗嗓门'<=-96；空数组=false |
 * | matchesMotherBody | src/domain/motherCriteria.ts:75 matchesMotherBody | rust/roco-domain/src/mother_criteria.rs:61 matches_mother_body | [pet:OwnedPet, bodies:string[]] | boolean | bodies 为空恒 true；否则按 breedingBodyGradeOf（medalBody 优先，其次 heightPercent 100/0）判定包含关系 |
 * | sortIndividualBonuses | src/domain/individualBonuses.ts:89 sortIndividualBonuses | rust/roco-domain/src/bonuses.rs:29 sort_individual_bonuses | [bonuses:Array<{name:string,value:number}>] | Array<{name:string,value:number}> | 稳定排序；顺序为 生命/物攻/魔攻/物防/魔防/速度，未知名排末位；不修改原数组 |
 * | individualBonusesFromRawHex | src/domain/individualBonuses.ts:96 individualBonusesFromRawHex | rust/roco-domain/src/bonuses.rs:118 individual_bonuses_from_raw_hex | [hex:unknown] | Array<{name:string,value:number}> | 非字符串/非法 hex 返回 []；protobuf 顶层 field 1..6、嵌套 field 7 >0，按六维顺序取最多三项 |
 * | coverageNatureGroups | src/domain/coverageTargets.ts:63 coverageNatureGroups | rust/roco-domain/src/coverage_targets.rs:208 coverage_nature_groups | [mode:'eight'|'recommended'|'custom'|'six'|'face'] | Array<{label:string,natures:string[]}> | null | 'six'/'face' 返回聚合分组常量；其余模式返回 null（JSON null） |
 * | groupRecommendedNatures | src/domain/coverageTargets.ts:91 groupRecommendedNatures | rust/roco-domain/src/coverage_targets.rs:244 group_recommended_natures | [targetNatures:Array<{groupId:number,natureId:number,name:string}>] | Record<string,string[]> | 预置蛋组 2..15 空数组，按输入顺序追加；JSON 对象键为数值字符串升序（Rust BTreeMap 与 TS 整数键一致） |
 * | buildCoverageSlots | src/domain/coverageTargets.ts:113 buildCoverageSlots | rust/roco-domain/src/coverage_targets.rs:274 build_coverage_slots | [filter:CoverageFilter, naturePool:Array<{id:number,name:string}>, mode:'medal'|'single'] | Array<{groupId:number,natureId:number,natureName:string,grade:string}> | CoverageFilter={groupIds,naturesByGroup,grades,singleMedal?,natureMode,customNatures}；槽位按 groupIds→naturesOf→targetGrades 三重顺序展开；推荐模式按 naturesByGroup，eight 用池内名称，custom 用 customNatures，six/face 用聚合分组去重；单牌模式目标档位取 singleMedal（缺省默认）；池外性格 natureId=0 |
 * | describeStudTargets | src/domain/studTargets.ts:42 describeStudTargets | rust/roco-domain/src/stud_targets.rs:49 describe_stud_targets | [input:{owned:OwnedPet[],species:SpeciesEntry[],slots:Array<{groupId:number,natureId:number,natureName:string,grade:string}>,eggGroupNames:Record<string,string>,mode:'medal'|'single'}] | Array<{petIndex:number,grade:string|null,targets:Array<{groupId:number,groupLabel:string,natureName:string,grade:string}>}> | petIndex 为传入 owned 数组原始下标；仅公精灵可命中，grade 为首条命中槽位的档位；species.eggGroups 仅保留可孵蛋组；eggGroupNames 缺省标签为 `蛋组${groupId}`；结果按 targets.length 降序、同数按 petIndex 升序 |
 * | capturedEggKind | src/domain/eggInventory.ts:17 capturedEggKind | rust/roco-domain/src/egg_inventory.rs:161 captured_egg_kind | [egg:BackupEgg] | 'ordinary'|'shiny'|'special' | BackupEgg 以 camelCase + serde(default) 反序列化；异色信号优先（isShiny/preciousEggType===2/sourceType='异色'），其次特殊/活动/首领信号，否则 ordinary |
 *
 * 注：所有返回均为纯 JSON 值（无 Map/Set/对象引用/键序依赖），normalize 仅做
 * JSON 往返以消除 undefined；调用端需恢复的语义见上表最后一列。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { test } from 'node:test';


const bridgeReplacement =
  'const real=resolveBridge(); export const invoke=real && ((op,args)=>globalThis.__qaValue(op,real(op,args)));';

const normalize = (value) => JSON.parse(JSON.stringify(value === undefined ? null : value));

// 每个向量组第 0 组为空输入（空结果），第 1 组及以后为有数据 / 边界场景。
const vectors = {
  matchesMotherVoice: [
    [0, []],
    [98, ['婉转声']],
    [100, ['粗嗓门', '+100']],
  ],
  matchesMotherBody: [
    [{}, ['大块头']],
    [{ heightPercent: 100 }, ['大块头']],
    [{ medalBody: '小不点', heightPercent: 50 }, ['大块头']],
  ],
  sortIndividualBonuses: [
    [[]],
    [[{ name: '速度', value: 10 }, { name: '物攻', value: 8 }, { name: '生命', value: 9 }]],
    [[{ name: '未知', value: 1 }, { name: '魔防', value: 2 }]],
  ],
  individualBonusesFromRawHex: [
    [null],
    ['0a023809120238083202380a'],
    ['zz'],
  ],
  coverageNatureGroups: [
    ['recommended'],
    ['six'],
    ['face'],
  ],
  groupRecommendedNatures: [
    [[]],
    [[{ groupId: 2, natureId: 1, name: '勇敢' }, { groupId: 2, natureId: 2, name: '固执' }, { groupId: 99, natureId: 3, name: '大胆' }]],
  ],
  buildCoverageSlots: [
    [{ groupIds: [], naturesByGroup: {}, grades: [], natureMode: 'recommended', customNatures: [] }, [{ id: 1, name: '勇敢' }], 'medal'],
    [{ groupIds: [2], naturesByGroup: { 2: ['勇敢', '固执'] }, grades: ['大婉'], natureMode: 'recommended', customNatures: [] }, [{ id: 1, name: '勇敢' }, { id: 2, name: '固执' }], 'medal'],
    [{ groupIds: [3], naturesByGroup: {}, grades: ['大婉'], singleMedal: '大块头', natureMode: 'custom', customNatures: ['大胆'] }, [{ id: 1, name: '勇敢' }], 'single'],
  ],
  describeStudTargets: [
    [{ owned: [], species: [], slots: [], eggGroupNames: {}, mode: 'perfect' }],
    [{
      owned: [
        { gameId: 1, name: '甲', gender: '公', nature: '勇敢', voiceDb: 100, medalBody: '大块头', heightPercent: 100 },
        { gameId: 2, name: '乙', gender: '母', nature: '勇敢', voiceDb: 100, medalBody: '大块头', heightPercent: 100 },
      ],
      species: [
        { gameId: 1, name: '甲种', number: 1, eggGroups: [2, 15] },
        { gameId: 2, name: '乙种', number: 2, eggGroups: [2] },
      ],
      slots: [{ groupId: 2, natureId: 1, natureName: '勇敢', grade: '大婉' }],
      eggGroupNames: { 2: '陆上组' },
      mode: 'perfect',
    }],
  ],
  capturedEggKind: [
    [{}],
    [{ isShiny: true }],
    [{ specialEggConfId: 123 }],
  ],
};

const modules = {
  matchesMotherVoice: 'motherCriteria',
  matchesMotherBody: 'motherCriteria',
  sortIndividualBonuses: 'individualBonuses',
  individualBonusesFromRawHex: 'individualBonuses',
  coverageNatureGroups: 'coverageTargets',
  groupRecommendedNatures: 'coverageTargets',
  buildCoverageSlots: 'coverageTargets',
  describeStudTargets: 'studTargets',
  capturedEggKind: 'eggInventory',
};

async function evaluate(mode) {
  process.env.ROCO_TS_ORACLE = '0';
  if (mode === 'wasm') {
    globalThis.__ROCO_WASM__ = readFileSync(new URL('../bridge/dist/roco.wasm', import.meta.url)).toString('base64');
  }
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'bridge-result-probe-batch4',
      transform(code, id) {
        if (id.endsWith('/src/shared/rustBridge.js')) {
          return code.replace('export const invoke = resolveBridge();', bridgeReplacement);
        }
      },
    }],
  });
  try {
    const api = {};
    for (const name of new Set(Object.values(modules))) {
      Object.assign(api, await server.ssrLoadModule('/src/domain/' + name + '.ts'));
    }
    const results = {};
    for (const [op, inputs] of Object.entries(vectors)) {
      let empty, seen = 0;
      const runs = inputs.map((args, i) => {
        globalThis.__qaValue = (name, value) => {
          if (name === op) {
            if (i === 0) empty = structuredClone(value);
            if (i === 1) seen++;
          }
          return value;
        };
        try { return normalize(api[op](...args)); }
        catch (e) { return { __error: String(e && e.message || e) }; }
      });
      // Replay the actual empty Rust result on populated input: a call followed
      // by recomputation in TS would still return the populated result.
      globalThis.__qaValue = (name, value) =>
        name === op && empty !== undefined ? structuredClone(empty) : value;
      let probe;
      try { probe = normalize(api[op](...inputs[1])); }
      catch (e) { probe = { __error: String(e && e.message || e) }; }
      results[op] = { runs, seen, probe };
    }
    return results;
  } finally {
    await server.close();
    delete globalThis.__qaValue;
    delete globalThis.__ROCO_WASM__;
    delete process.env.ROCO_TS_ORACLE;
  }
}

const ts = frozen('batch4');
for (const op of Object.keys(vectors)) {
  assert.equal(ts[op].seen, 0, 'TS oracle must not call invoke: ' + op);
  assert.ok(!ts[op].runs.some((r) => r && r.__error), 'TS oracle vector error for ' + op + ': ' + JSON.stringify(ts[op].runs));
  assert.notDeepEqual(ts[op].runs[0], ts[op].runs[1], 'empty and populated vectors must differ: ' + op);
}

for (const mode of ['native', 'wasm']) {
  const results = await evaluate(mode);
  for (const op of Object.keys(vectors)) {
    const { runs, seen, probe } = results[op];
    test(mode + ' ' + op, () => {
      assert.equal(ts[op].seen, 0);
      assert.ok(seen > 0, 'missing Rust operation ' + op);
      assert.deepEqual(runs, ts[op].runs);
      assert.deepEqual(probe, ts[op].runs[0]);
    });
  }
}
