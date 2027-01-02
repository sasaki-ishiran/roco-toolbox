import { frozen } from './frozen-suites.mjs';
// T-20261230-16（batch16）独立验收：8 个领域 op 的桥等价性、回调协议、反向形状、accessor 兼容与风险探针。
// 独立于实现回执编写；只通过 TS 生产入口与 rustBridge 公开 invoke 观察，不修改任何实现文件。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createServer } from 'vite';

const root = process.cwd();
const WASM_PATH = new URL('../bridge/dist/roco.wasm', import.meta.url);
const NODE_PATH = new URL('../bridge/dist/roco.node', import.meta.url);
const WASM_B64 = readFileSync(WASM_PATH).toString('base64');
const rawSample = JSON.parse(readFileSync(new URL('../../src/domain/__fixtures__/backup-sample.json', import.meta.url), 'utf8'));
const rawSample2 = JSON.parse(readFileSync(new URL('../../src/domain/__fixtures__/backup-sample-2.json', import.meta.url), 'utf8'));

/* ---------------- 夹具 ---------------- */
const sp = (gameId, name, eggGroups, hasShiny = true, extra = {}) => ({
  key: String(gameId), gameId, name, number: String(gameId), eggGameId: gameId, eggGroups, hasShiny, ...extra,
});
const pet = (gameId, gender, shiny, [voiceDb, weightPercent], extra = {}) => ({
  gameId, name: `p${gameId}`, gender, nature: '固执', voiceDb, weightPercent, medalBody: '',
  isShiny: shiny, account: 'A', ...extra,
});
const ALL_NATURES = ['固执', '开朗', '胆小', '急躁', '沉默', '聪明', '平和', '踏实'];

const richSpecies = () => [
  sp(11, '真异色母', [2, 13], true, {
    evolutionId: '11', catchable: true, eggSize: { min: 120, max: 230, miniMax: 116, hugeMin: 226 },
    unknownExt: { tag: 'x', list: [1, null, 'z'] },
  }),
  sp(12, '首领形态母', [2], true, { form: '首领形态', isLordEvolution: true, catchable: false }),
  sp(13, '磨损的样子', [2], true, { eggGameId: 11, evolutionId: '13b', form: '磨损的样子', unknownExt: 'form2' }),
  sp(14, '普通公本', [2, 4], false, { maleCapable: true }),
  sp(15, '无蛋形态', [13], true, { eggGameId: null, evolutionId: '15' }),
  sp(16, '枯水期母', [13, 4], true, { eggGameId: 16, evolutionId: '16x', form: '枯水期' }),
  sp(17, '二型公', [4, 2], true, { maleCapable: true, evolutionId: '17', extraSpeciesField: 's17' }),
  sp(18, '不可异色母', [2], false, { eggGameId: 18 }),
];
const richOwned = () => [
  pet(11, '母', true, [100, 100], { captureId: 'a-m11', name: '母甲', nature: '固执', medalBody: '大块头', account: 'A', boxGroup: '盒子01', boxNumber: 1, slotOrder: 1, heightPercent: 100, rawFields: { bytes: { '14': ['0a0b'] } }, qaExtra: 'mA1' }),
  pet(11, '母', false, [96, 98], { captureId: 'a-m11b', name: '母甲备', nature: '开朗', account: 'A', boxGroup: '盒子01', slotOrder: 2 }),
  pet(13, '母', true, [98, 98], { captureId: 'a-m13', name: '磨损母', nature: '固执', medalBody: '大块头', account: 'A', boxGroup: '盒子02', slotOrder: 1 }),
  pet(16, '母', true, [100, 98], { captureId: 'a-m16', name: '枯水母', nature: '固执', account: 'A', boxGroup: '盒子02', slotOrder: 2 }),
  pet(12, '母', true, [100, 100], { captureId: 'a-m12', name: '首领母', account: 'A' }),
  pet(15, '母', true, [100, 100], { captureId: 'a-m15', name: '无蛋母', account: 'A' }),
  pet(18, '母', false, [100, 100], { captureId: 'a-m18', name: '不可异色母', account: 'A' }),
  pet(11, '母', true, [100, 100], { captureId: 'b-m11', name: '乙号母甲', nature: '固执', medalBody: '大块头', account: 'B', boxGroup: '盒子03', slotOrder: 1 }),
  pet(17, '公', true, [100, 100], { captureId: 'a-s17-0', name: '公0', nature: '固执', medalBody: '大块头', account: 'A', slotOrder: 1, unknownPetExt: { i: 0 } }),
  pet(17, '公', true, [100, 100], { captureId: 'a-s17-1', name: '公1', nature: '开朗', medalBody: '大块头', account: 'A', slotOrder: 2 }),
  pet(17, '公', true, [100, 100], { captureId: 'a-s17-2', name: '公2', nature: '胆小', account: 'A', slotOrder: 3 }),
  pet(17, '公', true, [100, 98], { captureId: 'a-s17-3', name: '公3', nature: '固执', account: 'A', slotOrder: 4 }),
  pet(17, '公', false, [100, 100], { captureId: 'a-s17-4', name: '公4', nature: '固执', medalBody: '大块头', account: 'A', slotOrder: 5 }),
  pet(17, '公', true, [96, 96], { captureId: 'a-s17-5', name: '公5', nature: '固执', account: 'A', slotOrder: 6 }),
  pet(17, '公', true, [100, 60], { captureId: 'a-s17-6', name: '公6', nature: '开朗', account: 'A', slotOrder: 7 }),
  pet(17, '公', false, [80, 60], { captureId: 'a-s17-7', name: '公7', nature: '胆小', account: 'A', slotOrder: 8 }),
  pet(14, '公', false, [100, 100], { captureId: 'a-s14', name: '普通公', nature: '固执', medalBody: '大块头', account: 'A', slotOrder: 9 }),
  pet(17, '公', true, [100, 100], { captureId: 'b-s17', name: '乙号公', nature: '固执', account: 'B', slotOrder: 2 }),
];
const richExcludedSpecies = () => [sp(12, '首领形态母', [2], true, { form: '首领形态', isLordEvolution: true }), sp(17, '二型公', [4, 2], true, { maleCapable: true })];
const richIncapableSpecies = () => [sp(18, '不可异色母', [2], false), sp(17, '二型公', [4, 2], true, { maleCapable: true })];

const seqA = [['固执', '开朗'], ['开朗', '胆小'], [], ['胆小', '固执', '开朗'], ['急躁'], ALL_NATURES];
const seqEmptyFirst = [[], ['开朗', '固执'], ['固执'], [], ['胆小', '开朗', '急躁']];
const seqFallback = [['固执'], [], ['开朗', '固执'], ['胆小'], ALL_NATURES];
function statefulNatures(calls, seq) {
  return (eggId) => {
    const answer = [...seq[calls.length % seq.length]];
    calls.push({ eggId, answer });
    return answer.slice();
  };
}
function constNatures(calls, arr) {
  return (eggId) => {
    const answer = [...arr];
    calls.push({ eggId, answer });
    return answer.slice();
  };
}

const fallbackSpecies = () => [
  sp(21, '兜底母A', [2], true, { eggGameId: null, extraFallback: { a: 1 } }),
  sp(22, '兜底公A', [2], false, { hasShiny: false }),
  sp(23, '兜底母B', [13], true, { eggGameId: 23 }),
  sp(24, '兜底公B', [13], true),
  sp(25, '兜底无形态母', [2], false, { eggGameId: null }),
  sp(26, '兜底首领母', [2], true, { eggGameId: null, form: '首领形态', isLordEvolution: true }),
];
const fallbackOwned = () => [
  pet(21, '母', true, [100, 100], { captureId: 'fa-m21', name: '兜底母A', nature: '固执', account: 'A' }),
  pet(21, '母', false, [96, 98], { captureId: 'fa-m21b', name: '兜底母A备', nature: '开朗', account: 'A' }),
  pet(23, '母', false, [96, 98], { captureId: 'fa-m23', name: '兜底母B', nature: '固执', account: 'A' }),
  pet(25, '母', false, [100, 100], { captureId: 'fa-m25', account: 'A' }),
  pet(26, '母', true, [100, 100], { captureId: 'fa-m26', account: 'A' }),
  pet(22, '公', false, [100, 100], { captureId: 'fa-s22', name: '兜底公A', nature: '开朗', account: 'A' }),
  pet(24, '公', true, [96, 96], { captureId: 'fa-s24', name: '兜底公B', nature: '固执', account: 'A' }),
  pet(22, '公', true, [100, 100], { captureId: 'fb-s22', nature: '固执', account: 'B' }),
  pet(21, '母', false, [100, 100], { captureId: 'fb-m21', nature: '固执', account: 'B' }),
];

const studSpecies = () => [
  sp(3814, '优先0', [2, 13], true, { maleCapable: true, evolutionId: '3814', extraStudSpecies: 'p0' }),
  sp(3386, '优先1', [2, 13], true, { maleCapable: true, evolutionId: '3386' }),
  sp(3678, '优先2', [2, 13], true, { maleCapable: true, evolutionId: '3678' }),
  sp(31, '普通', [2, 13], true, { maleCapable: true }),
  sp(32, '只出母', [2, 13], true, { maleCapable: false }),
  sp(33, '公本', [2, 4], true, { maleCapable: true }),
  sp(34, '第二公本', [13], true, { maleCapable: true }),
];
const studOwned = () => [
  pet(3814, '母', true, [100, 100], { captureId: 'st-m3814', nature: '固执', medalBody: '大块头', account: 'A' }),
  pet(3678, '母', false, [98, 98], { captureId: 'st-m3678', nature: '固执', account: 'A' }),
  pet(3386, '母', false, [96, 96], { captureId: 'st-m3386', nature: '固执', account: 'A' }),
  pet(31, '母', false, [100, 100], { captureId: 'st-m31', nature: '固执', account: 'A' }),
  pet(32, '母', false, [100, 100], { captureId: 'st-m32', nature: '固执', account: 'A' }),
  pet(33, '公', true, [100, 100], { captureId: 'st-f33', nature: '开朗', medalBody: '大块头', account: 'A' }),
  pet(34, '公', true, [100, 100], { captureId: 'st-f34', nature: '固执', account: 'A' }),
  pet(33, '公', false, [96, 96], { captureId: 'st-f33b', nature: '固执', account: 'A' }),
  pet(31, '公', true, [100, 100], { captureId: 'st-f31', nature: '开朗', account: 'A' }),
];
const studSlots = () => [
  { groupId: 13, natureId: 1, natureName: '开朗', grade: '大婉' },
  { groupId: 4, natureId: 2, natureName: '固执', grade: '大婉' },
];

/* 可见性夹具：done / iter / gap / 首领（不准入）各一张 */
const visSpecies = () => [
  sp(41, '可达母', [2], true, { eggGameId: 41, evolutionId: '41' }),
  sp(44, '迭代母', [2], true, { eggGameId: 44, evolutionId: '44' }),
  sp(45, '缺口母', [2], true, { eggGameId: 45, evolutionId: '45' }),
  sp(42, '普通公', [2], true, { eggGameId: 42 }),
  sp(43, '首领母', [2], true, { form: '首领形态', isLordEvolution: true, eggGameId: 43 }),
];
function buildVisPlans(api, quiet) {
  return quiet(() => {
    const make = (motherId, voiceDb, weightPercent, shiny = true, studVoice = 100, studWeight = 100) => {
      const species = visSpecies().filter((entry) => [41, 42, 43, 44, 45].includes(entry.gameId));
      const mother = pet(motherId, '母', shiny, [voiceDb, weightPercent], { captureId: 'vis-m' + motherId, account: 'V', nature: '固执' });
      const stud = pet(42, '公', true, [studVoice, studWeight], { captureId: 'vis-s42', account: 'V', nature: '固执' });
      const plans = api.shiny.buildShinyPlans(species, [mother, stud], () => ['固执']);
      return plans[0];
    };
    const done = make(41, 100, 100);
    const iter = make(44, 94, 94);
    const gap = make(45, 70, 50, true, 70, 50);
    const inadmissible = { ...done, motherBase: visSpecies().find((entry) => entry.gameId === 43) };
    return { done, iter, gap, inadmissible };
  });
}

/* analyzeImport 夹具 */
const synSpecies = () => [
  { key: 'k101', gameId: 101, name: '熊熊', number: '101', eggGroups: [2], hasShiny: true, unknownSpeciesKey: 'x' },
  { key: 'k102', gameId: 102, name: '鸟鸟', number: '102', eggGroups: [12, 2], hasShiny: true },
  { key: 'k103', gameId: 103, name: '鱼鱼', number: '103', eggGroups: [13], hasShiny: false },
  { key: 'k104', gameId: 104, name: '海星', number: '104', eggGroups: [15, 13], hasShiny: true, form: '磨损的样子' },
];
const synGroups = { 2: '巨灵组', 12: '魔力组', 13: '海洋组' };
const importPet = (partial = {}) => ({ gameId: 101, name: 'x', gender: '公', nature: '固执', voiceDb: 100, medalBody: '大块头', isShiny: false, account: '甲', ...partial });
const importSnap = (accountName, pets, extra = {}) => ({
  accountName, gameId: [...accountName].reduce((sum, ch) => sum + ch.charCodeAt(0), 7),
  exportedAt: 'exported', importedAt: 'imported', pets, eggs: [], ...extra,
});
const iStud1 = () => importPet({ captureId: 'c-stud1', gameId: 102, name: '鸟鸟', boxGroup: '盒子03', slotOrder: 1, unknownPetKey: 'u1' });
const iStud2 = () => importPet({ captureId: 'c-stud2', gameId: 104, name: '海星', nature: '开朗', boxGroup: '盒子02', slotOrder: 4 });
const iMother1 = () => importPet({ captureId: 'c-mother1', gameId: 101, name: '熊熊', gender: '母', nature: '大胆', voiceDb: 100, weightPercent: 100, boxGroup: '盒子01', slotOrder: 2 });
const iMother2 = () => importPet({ captureId: 'c-mother2', gameId: 104, name: '海星', gender: '母', nature: '开朗', voiceDb: 96, weightPercent: 98, boxGroup: '盒子02', slotOrder: 3 });
const iPlain = () => importPet({ captureId: 'c-plain', gameId: 103, name: '鱼鱼', voiceDb: 40, medalBody: '', nature: '胆小' });

const getter16 = (api, h, useGetter) => {
  const list = [sp(1, '甲', [2, 13]), sp(2, '乙', [2, 4]), sp(3, '丙', [13, 4])];
  let reads = 0;
  const fathers = Array.from({ length: 16 }, (_, i) => {
    const base = pet(2, '公', false, [100, 100], { captureId: 'f' + i });
    if (!useGetter) return base;
    return { ...base, get isShiny() { reads += 1; return false; } };
  });
  const mothers = [pet(1, '母', false, [100, 100]), pet(3, '母', false, [100, 100])];
  const plans = api.shiny.buildShinyPlans(list, [...fathers, ...mothers], constNatures(h.calls, ['固执', '开朗']));
  h.notes.reads = reads;
  h.notes.planCount = plans.length;
  h.notes.altCaptureIds = plans.map((plan) => plan.alternatives.map((item) => item.captureId));
  if (useGetter) {
    h.notes.studIsFather0 = plans.length > 0 && plans.every((plan) => plan.stud === fathers[0]);
    h.notes.altAreFatherRefs = plans.length > 0 && plans.every((plan) => plan.alternatives.every((item, i) => item === fathers[i + 1]));
    h.notes.mothersAreRefs = plans.length > 0 && plans.every((plan) => mothers.includes(plan.mother));
  }
  return plans;
};

const heightMothers = (api, h, useGetter, call) => {
  const list = [sp(1, '甲', [2, 13]), sp(2, '乙', [2, 4]), sp(3, '丙', [13, 4])];
  let reads = 0;
  let heightReads = 0;
  const natures = ['固执', '急躁', '沉默', '平和', '开朗', '胆小'];
  const doneMother = pet(1, '母', true, [100, 100], { medalBody: '大块头', captureId: 'dm', nature: '固执' });
  const mothers = natures.map((nature, i) => {
    const plain = { ...doneMother, nature, captureId: 'm' + i };
    if (!useGetter) return plain;
    return { ...plain, get weightPercent() { reads += 1; return 100; } };
  });
  const fullStud = pet(3, '公', true, [100, 100], { medalBody: '大块头', captureId: 'fs', nature: '聪明' });
  const owned = [...mothers, { ...fullStud, nature: '聪明', isShiny: false }];
  let value;
  if (call === 'plans') {
    value = api.shiny.buildShinyPlans(list, owned, constNatures(h.calls, ['固执', '开朗']), { mode: 'perfect', grade: '大婉' });
  } else {
    const slots = natures.map((natureName, natureId) => ({ groupId: 13, natureName, natureId, grade: '大婉' }));
    value = api.shiny.buildShinyStudPlans(list, owned, { mode: 'perfect', grade: '大婉' }, slots);
  }
  h.notes.reads = reads;
  h.notes.heightReads = heightReads;
  h.notes.planCount = value.length;
  if (useGetter) {
    h.notes.motherRefs = value.length > 0 && value.every((plan) => mothers.includes(plan.mother));
    h.notes.studRef = value.length > 0 && value.every((plan) => plan.stud === owned[owned.length - 1]);
  }
  return value;
};

/* 真实异色筛选（perfect/大婉）下的 getter 兼容：rich 夹具的 studs/mothers 带 weightPercent/heightPercent getter，经 buildShinyStudPlans */
const richGetter = (api, h, useGetter) => {
  let reads = 0;
  let heightReads = 0;
  const owned = studOwned().map((base) => {
    if (!useGetter) return base;
    return { ...base, get weightPercent() { heightReads += 1; return base.weightPercent; } };
  });
  const plans = api.shiny.buildShinyStudPlans(studSpecies(), owned, { mode: 'perfect', grade: '大婉' }, studSlots());
  h.notes.reads = reads;
  h.notes.heightReads = heightReads;
  h.notes.planCount = plans.length;
  if (useGetter) {
    h.notes.motherRefs = plans.length > 0 && plans.every((plan) => owned.includes(plan.mother));
    h.notes.studRefs = plans.length > 0 && plans.every((plan) => owned.includes(plan.stud));
  }
  return plans;
};

const fallbackGetter = (api, h) => {
  let reads = 0;
  const owned = fallbackOwned().map((base) => ({ ...base, get isShiny() { reads += 1; return base.isShiny; } }));
  const plans = api.shiny.buildShinyFallbackPlans(fallbackSpecies(), owned, constNatures(h.calls, ['固执', '开朗']));
  h.notes.reads = reads;
  h.notes.planCount = plans.length;
  h.notes.motherRefs = plans.length > 0 && plans.every((plan) => owned.includes(plan.mother));
  h.notes.studRefs = plans.length > 0 && plans.every((plan) => owned.includes(plan.stud));
  return plans;
};

/* withPlanStud 通用运行器 */
const studNonShiny = () => pet(17, '公', false, [100, 100], { captureId: 'swap-s', nature: '开朗', medalBody: '大块头', account: 'A', boxGroup: '盒子09', slotOrder: 3, extraStudField: 'ns' });
const studShinyStrong = () => pet(17, '公', true, [100, 100], { captureId: 'swap-shiny', nature: '开朗', medalBody: '大块头', account: 'A' });
const studShinyWeak = () => pet(17, '公', true, [80, 60], { captureId: 'swap-weak', nature: '开朗', account: 'A' });

function withPlanRun(api, h, opts) {
  const basePlan = h.quiet(() => {
    const plans = api.shiny.buildShinyPlans(richSpecies(), richOwned(), constNatures([], ['固执', '开朗']), null);
    return plans.find((plan) => plan.group === 'double' && plan.account === 'A');
  });
  h.notes.basePlanFound = basePlan != null;
  const plan = { ...basePlan, studPriority: 7, extraPlanKey: { nested: [1, null, 'x'] }, extraPlanKey2: 'keep' };
  const stud = opts.stud();
  let out;
  if (opts.call === 'default') out = api.shiny.withPlanStud(plan, stud);
  else if (opts.call === 'nulls') out = api.shiny.withPlanStud(plan, stud, null, null, null);
  else out = api.shiny.withPlanStud(plan, stud, opts.studKey, opts.scope, opts.studBase ? opts.studBase() : opts.studBase);
  const changed = new Set(['stud', 'studKey', 'group', 'mainHit', 'shinyRate', 'overall', 'evaluation']);
  const planKeys = Object.keys(plan);
  const outKeys = Object.keys(out);
  h.notes.studBaseEqualsPlanBase = canonical(out.studBase) === canonical(plan.studBase);
  const passed = opts.studBase ? opts.studBase() : null;
  h.notes.passedStudBaseDiffers = passed != null ? canonical(passed) !== canonical(plan.studBase) : null;
  h.notes.resultStudBaseEqualsPassed = passed != null ? canonical(out.studBase) === canonical(passed) : null;
  h.notes.otherKeysPreserved = planKeys.filter((key) => !changed.has(key)).every((key) => canonical(out[key]) === canonical(plan[key]));
  h.notes.keySetSameAsPlan = outKeys.length === planKeys.length && planKeys.every((key) => key in out);
  h.notes.studIsArgValue = canonical(out.stud) === canonical(stud);
  h.notes.group = out.group;
  h.notes.studKey = out.studKey;
  h.notes.studPriority = out.studPriority;
  h.notes.overall = out.overall;
  h.notes.shinyRate = out.shinyRate;
  h.notes.mainHit = out.mainHit;
  h.notes.evaluationState = out.evaluation.state;
  h.notes.overallFormulaOk = out.overall === Math.round(out.shinyRate * out.mainHit * 10) / 1000;
  h.notes.evaluationChanged = canonical(out.evaluation) !== canonical(plan.evaluation);
  h.notes.extraPlanKeys = { extraPlanKey: out.extraPlanKey, extraPlanKey2: out.extraPlanKey2 };
  return out;
}
function verifyWithPlan(opts) {
  return (value, notes) => {
    assert.equal(notes.basePlanFound, true);
    assert.equal(notes.studBaseEqualsPlanBase, true, 'output.studBase 必须仍等于 plan.studBase');
    assert.equal(notes.keySetSameAsPlan, true, '输出键集应等于 plan 键集');
    assert.equal(notes.otherKeysPreserved, true, 'plan 其它键（含 studPriority/扩展键）应保留');
    assert.equal(notes.studIsArgValue, true);
    assert.equal(notes.overallFormulaOk, true);
    assert.equal(notes.studPriority, 7);
    assert.deepStrictEqual(notes.extraPlanKeys, { extraPlanKey: { nested: [1, null, 'x'] }, extraPlanKey2: 'keep' });
    if (opts.studKey !== undefined) assert.equal(notes.studKey, opts.studKey);
    if (opts.studKeyPrefix !== undefined) assert.ok(notes.studKey.startsWith(opts.studKeyPrefix), notes.studKey);
    if (opts.group !== undefined) assert.equal(notes.group, opts.group);
    if (opts.passedStudBase) {
      assert.equal(notes.passedStudBaseDiffers, true);
      assert.equal(notes.resultStudBaseEqualsPassed, false, '入参 studBase 不得回写输出');
    } else {
      assert.equal(notes.resultStudBaseEqualsPassed, null);
    }
    if (opts.evaluationChanged !== undefined) assert.equal(notes.evaluationChanged, opts.evaluationChanged);
    if (opts.evaluationState !== undefined) assert.equal(notes.evaluationState, opts.evaluationState);
  };
}

function verifyVisible(value, notes) {
  // value: [{ label, focus, ql, visible }]
  const lookup = new Map(value.map((row) => [`${row.label}|${row.focus}|${row.ql}`, row.visible]));
  const get = (label, focus, ql) => lookup.get(`${label}|${focus}|${ql}`);
  const variants = [...new Set(value.map((row) => row.ql))];
  for (const variant of variants) {
    assert.equal(get('inadmissible', 'all', variant), false, '不准入方案任何 focus 都不可见');
    assert.equal(get('inadmissible', 'studs', variant), false);
    assert.equal(get('inadmissible', 'mothers', variant), false);
    assert.equal(get('done', 'all', variant), true);
    assert.equal(get('done', 'studs', variant), true);
    assert.equal(get('iter', 'all', variant), true);
    assert.equal(get('iter', 'studs', variant), true);
    assert.equal(get('gap', 'all', variant), true);
    assert.equal(get('gap', 'studs', variant), false);
    if (variant === 'omitted' || variant === 'null') {
      assert.equal(get('done', 'mothers', variant), false);
      assert.equal(get('iter', 'mothers', variant), true);
      assert.equal(get('gap', 'mothers', variant), true);
    } else if (variant === 'empty') {
      assert.equal(get('done', 'mothers', variant), true);
      assert.equal(get('iter', 'mothers', variant), true);
      assert.equal(get('gap', 'mothers', variant), true);
    } else if (variant === 'keys-done') {
      assert.equal(get('done', 'mothers', variant), false);
      assert.equal(get('iter', 'mothers', variant), true);
      assert.equal(get('gap', 'mothers', variant), true);
    } else if (variant === 'keys-gap') {
      assert.equal(get('done', 'mothers', variant), false);
      assert.equal(get('iter', 'mothers', variant), true);
      assert.equal(get('gap', 'mothers', variant), false);
    }
  }
}

function visibilityScenario(api, h, variant) {
  const plans = buildVisPlans(api, h.quiet);
  const out = [];
  for (const [label, plan] of Object.entries(plans)) {
    for (const focus of ['all', 'studs', 'mothers']) {
      const options = { focus };
      let ql = 'omitted';
      if (variant === 'null') { options.qualifiedLineages = null; ql = 'null'; }
      else if (variant === 'empty') { options.qualifiedLineages = new Set(); ql = 'empty'; }
      else if (variant === 'keys-done') { options.qualifiedLineages = new Set(['41:41', 'other:lineage']); ql = variant; }
      else if (variant === 'keys-gap') { options.qualifiedLineages = new Set(['41:41', '45:45', 'other:lineage']); ql = variant; }
      out.push({ label, focus, ql, visible: api.shiny.shinyPlanVisible(plan, options) });
    }
  }
  return out;
}

/* ---------------- 场景表 ---------------- */
const scenarios = [
  /* 0. 基础方案夹具 */
  {
    name: 'fixture/base-plan', op: null,
    fn(api, h) {
      return h.quiet(() => {
        const plans = api.shiny.buildShinyPlans(richSpecies(), richOwned(), constNatures([], ['固执', '开朗']), null);
        return plans.find((plan) => plan.group === 'double' && plan.account === 'A');
      });
    },
  },

  /* 1. shinyGroupRate */
  { name: 'shinyGroupRate/double', op: 'shinyGroupRate', expectValue: 1.44, fn: (api) => api.shiny.shinyGroupRate('double') },
  { name: 'shinyGroupRate/single', op: 'shinyGroupRate', expectValue: 0.72, fn: (api) => api.shiny.shinyGroupRate('single') },
  { name: 'shinyGroupRate/form', op: 'shinyGroupRate', expectValue: 0.05, fn: (api) => api.shiny.shinyGroupRate('form') },
  { name: 'shinyGroupRate/unknown-string', op: 'shinyGroupRate', expectValue: 0.05, fn: (api) => api.shiny.shinyGroupRate('xxx') },
  { name: 'shinyGroupRate/empty-string', op: 'shinyGroupRate', expectValue: 0.05, fn: (api) => api.shiny.shinyGroupRate('') },
  { name: 'shinyGroupRate/uppercase', op: 'shinyGroupRate', expectValue: 0.05, fn: (api) => api.shiny.shinyGroupRate('DOUBLE') },
  { name: 'shinyGroupRate/non-string-number', op: 'shinyGroupRate', expectValue: 0.05, expectUnsupported: true, fn: (api) => api.shiny.shinyGroupRate(42) },
  { name: 'shinyGroupRate/non-string-null', op: 'shinyGroupRate', expectValue: 0.05, expectUnsupported: true, fn: (api) => api.shiny.shinyGroupRate(null) },
  { name: 'shinyGroupRate/non-string-object', op: 'shinyGroupRate', expectValue: 0.05, expectUnsupported: true, fn: (api) => api.shiny.shinyGroupRate({ key: 'double' }) },

  /* 2. buildShinyPlans */
  { name: 'buildShinyPlans/empty-species', op: 'buildShinyPlans', expectValue: [], fn(api, h) { return api.shiny.buildShinyPlans([], richOwned(), statefulNatures(h.calls, seqA)); } },
  { name: 'buildShinyPlans/empty-owned', op: 'buildShinyPlans', expectValue: [], fn(api, h) { return api.shiny.buildShinyPlans(richSpecies(), [], statefulNatures(h.calls, seqA)); } },
  { name: 'buildShinyPlans/lord-form-excluded', op: 'buildShinyPlans', expectValue: [], fn(api, h) { return api.shiny.buildShinyPlans(richExcludedSpecies(), [pet(12, '母', true, [100, 100], { captureId: 'lord-m' }), pet(17, '公', true, [100, 100], { captureId: 'lord-s' })], constNatures(h.calls, ['固执'])); } },
  { name: 'buildShinyPlans/incapable-mother-excluded', op: 'buildShinyPlans', expectValue: [], fn(api, h) { return api.shiny.buildShinyPlans(richIncapableSpecies(), [pet(18, '母', false, [100, 100], { captureId: 'inc-m' }), pet(17, '公', true, [100, 100], { captureId: 'inc-s' })], constNatures(h.calls, ['固执'])); } },
  {
    name: 'buildShinyPlans/rich-omitted-scope', op: 'buildShinyPlans',
    fn(api, h) { return api.shiny.buildShinyPlans(richSpecies(), richOwned(), statefulNatures(h.calls, seqA)); },
    verify(value) {
      assert.ok(Array.isArray(value) && value.length >= 3, 'rich plans should be non-empty');
      assert.ok(value.some((plan) => plan.alternatives.length === 6), '应出现六替补');
      assert.ok(value.every((plan) => plan.alternatives.length <= 6));
      for (const plan of value) {
        assert.ok(plan.mother && plan.stud && plan.motherBase && plan.studBase && plan.evaluation);
        assert.equal(plan.evaluation.state, plan.evaluation.state);
      }
      const hasUnknown = value.some((plan) =>
        plan.mother.qaExtra !== undefined || plan.mother.rawFields !== undefined || plan.stud.unknownPetExt !== undefined
        || plan.motherBase.unknownExt !== undefined || plan.studBase.unknownExt !== undefined || plan.motherBase.extraSpeciesField !== undefined
        || plan.studBase.extraSpeciesField !== undefined);
      assert.ok(hasUnknown, '夹具里的未知扩展字段应经 RawPool 原样回传');
      assert.ok(value.every((plan) => !('unsupported' in plan)));
    },
  },
  { name: 'buildShinyPlans/rich-null-scope', op: 'buildShinyPlans', fn(api, h) { return api.shiny.buildShinyPlans(richSpecies(), richOwned(), statefulNatures(h.calls, seqA), null); } },
  {
    name: 'buildShinyPlans/rich-perfect', op: 'buildShinyPlans',
    fn(api, h) { return api.shiny.buildShinyPlans(richSpecies(), richOwned(), statefulNatures(h.calls, seqA), { mode: 'perfect', grade: '大婉' }); },
    verify(value) {
      assert.ok(value.length >= 2, 'perfect scope 下仍有真实方案');
      for (const plan of value) assert.equal(plan.evaluation.state, 'done', 'perfect scope 下方案评估应为 done');
    },
  },
  { name: 'buildShinyPlans/rich-medal', op: 'buildShinyPlans', fn(api, h) { return api.shiny.buildShinyPlans(richSpecies(), richOwned(), statefulNatures(h.calls, seqA), { mode: 'medal', grade: '大婉' }); } },
  { name: 'buildShinyPlans/rich-single-body', op: 'buildShinyPlans', fn(api, h) { return api.shiny.buildShinyPlans(richSpecies(), richOwned(), statefulNatures(h.calls, seqA), { mode: 'single', grade: '大块头' }); } },
  { name: 'buildShinyPlans/rich-single-voice', op: 'buildShinyPlans', fn(api, h) { return api.shiny.buildShinyPlans(richSpecies(), richOwned(), statefulNatures(h.calls, seqA), { mode: 'single', grade: '婉转声' }); } },
  {
    name: 'buildShinyPlans/rich-empty-first-answer', op: 'buildShinyPlans',
    fn(api, h) { return api.shiny.buildShinyPlans(richSpecies(), richOwned(), statefulNatures(h.calls, seqEmptyFirst), { mode: 'medal', grade: '大婉' }); },
    verify(value, notes, ext) { assert.ok(ext.calls.some((call) => call.answer.length === 0), '本场景必须包含空数组答案'); },
  },
  {
    name: 'buildShinyPlans/rich-const-natures', op: 'buildShinyPlans',
    fn(api, h) { return api.shiny.buildShinyPlans(richSpecies(), richOwned(), constNatures(h.calls, ['固执', '开朗', '胆小']), { mode: 'perfect', grade: '大婉' }); },
  },
  {
    name: 'buildShinyPlans/real-catalog', op: 'buildShinyPlans', captureArgs: false, expectNonEmpty: true,
    fn(api, h) { return api.shiny.buildShinyPlans(api.catalog.species, realOwned(api), constNatures(h.calls, ALL_NATURES)); },
  },
  {
    name: 'buildShinyPlans/real-catalog-perfect', op: 'buildShinyPlans', captureArgs: false, expectNonEmpty: true,
    fn(api, h) { return api.shiny.buildShinyPlans(api.catalog.species, realOwned(api), constNatures(h.calls, ALL_NATURES), { mode: 'perfect', grade: '大婉' }); },
  },

  /* 3. buildShinyFallbackPlans */
  { name: 'buildShinyFallbackPlans/empty-both', op: 'buildShinyFallbackPlans', expectValue: [], fn(api, h) { return api.shiny.buildShinyFallbackPlans([], [], constNatures(h.calls, ['固执'])); } },
  { name: 'buildShinyFallbackPlans/empty-owned', op: 'buildShinyFallbackPlans', expectValue: [], fn(api, h) { return api.shiny.buildShinyFallbackPlans(fallbackSpecies(), [], constNatures(h.calls, ['固执'])); } },
  {
    name: 'buildShinyFallbackPlans/rich-stateful', op: 'buildShinyFallbackPlans',
    fn(api, h) { return api.shiny.buildShinyFallbackPlans(fallbackSpecies(), fallbackOwned(), statefulNatures(h.calls, seqFallback)); },
    verify(value) {
      assert.ok(value.length >= 3, '真实兜底方案应非空');
      assert.ok(value.some((plan) => plan.id.startsWith('fallback:')));
      assert.ok(value.every((plan) => plan.alternatives.length === 0 && plan.studPriority === undefined));
      assert.ok(value.some((plan) => plan.motherBase.extraFallback !== undefined), '兜底 plan 的母本未知扩展键应原样回传');
    },
  },
  {
    name: 'buildShinyFallbackPlans/rich-const-natures', op: 'buildShinyFallbackPlans',
    fn(api, h) { return api.shiny.buildShinyFallbackPlans(fallbackSpecies(), fallbackOwned(), constNatures(h.calls, ['固执', '开朗'])); },
  },
  {
    name: 'buildShinyFallbackPlans/rich-empty-first-answer', op: 'buildShinyFallbackPlans',
    fn(api, h) { return api.shiny.buildShinyFallbackPlans(fallbackSpecies(), fallbackOwned(), statefulNatures(h.calls, seqEmptyFirst)); },
  },
  {
    name: 'buildShinyFallbackPlans/real-catalog', op: 'buildShinyFallbackPlans', captureArgs: false, expectNonEmpty: true,
    fn(api, h) { return api.shiny.buildShinyFallbackPlans(api.catalog.species, realFallbackOwned(api), constNatures(h.calls, ALL_NATURES)); },
  },

  /* 4. buildShinyStudPlans */
  { name: 'buildShinyStudPlans/empty-slots', op: 'buildShinyStudPlans', expectValue: [], fn(api) { return api.shiny.buildShinyStudPlans(studSpecies(), studOwned(), { mode: 'perfect', grade: '大婉' }, []); } },
  { name: 'buildShinyStudPlans/empty-owned', op: 'buildShinyStudPlans', fn(api) { return api.shiny.buildShinyStudPlans(studSpecies(), [], { mode: 'perfect', grade: '大婉' }, studSlots()); } },
  { name: 'buildShinyStudPlans/grade-mismatch', op: 'buildShinyStudPlans', expectValue: [], fn(api) { return api.shiny.buildShinyStudPlans(studSpecies(), studOwned(), { mode: 'perfect', grade: '大婉' }, [{ groupId: 13, natureId: 1, natureName: '开朗', grade: '小婉' }]); } },
  {
    name: 'buildShinyStudPlans/rich-perfect', op: 'buildShinyStudPlans', expectNonEmpty: true,
    fn(api) { return api.shiny.buildShinyStudPlans(studSpecies(), studOwned(), { mode: 'perfect', grade: '大婉' }, studSlots()); },
    verify(value) {
      assert.ok(value.length >= 2);
      const priorities = value.map((plan) => plan.studPriority);
      assert.ok(priorities.every((p) => typeof p === 'number'));
      assert.ok(new Set(priorities).size >= 2, '应出现至少两档 studPriority');
      for (let i = 1; i < value.length; i += 1) {
        assert.ok(priorities[i] >= priorities[i - 1], 'studPriority 升序');
        if (priorities[i] === priorities[i - 1]) assert.ok(value[i].overall <= value[i - 1].overall, '同 priority 按 overall 降序');
      }
      assert.ok(value.some((plan) => plan.motherBase.extraStudSpecies === 'p0' || plan.motherBase.unknownExt !== undefined), '物种扩展字段应保留');
    },
  },
  {
    name: 'buildShinyStudPlans/rich-medal', op: 'buildShinyStudPlans', expectNonEmpty: true,
    fn(api) { return api.shiny.buildShinyStudPlans(studSpecies(), studOwned(), { mode: 'medal', grade: '大婉' }, studSlots()); },
  },
  {
    name: 'buildShinyStudPlans/rich-single', op: 'buildShinyStudPlans', expectNonEmpty: true,
    fn(api) { return api.shiny.buildShinyStudPlans(studSpecies(), studOwned(), { mode: 'single', grade: '大块头' }, [{ groupId: 13, natureId: 1, natureName: '开朗', grade: '大块头' }]); },
  },
  {
    name: 'buildShinyStudPlans/real-catalog', op: 'buildShinyStudPlans', captureArgs: false, expectNonEmpty: true,
    fn(api) { return api.shiny.buildShinyStudPlans(api.catalog.species, realStudOwned(api), { mode: 'perfect', grade: '大婉' }, realStudSlots(api)); },
    verify(value) {
      assert.ok(value.length >= 2, '真实图鉴应产出至少 2 个种公方案用于排序校验');
      for (let i = 1; i < value.length; i += 1) {
        assert.ok(value[i].studPriority >= value[i - 1].studPriority, 'studPriority 升序');
        if (value[i].studPriority === value[i - 1].studPriority) assert.ok(value[i].overall <= value[i - 1].overall, '同 priority 按 overall 降序');
      }
    },
  },

  /* 5. withPlanStud */
  {
    name: 'withPlanStud/default-studKey-omitted-optionals', op: 'withPlanStud',
    fn(api, h) { return withPlanRun(api, h, { call: 'default', stud: studNonShiny }); },
    verify: verifyWithPlan({ studKey: 'swap:swap-s', group: 'single' }),
  },
  {
    name: 'withPlanStud/null-optionals', op: 'withPlanStud',
    fn(api, h) { return withPlanRun(api, h, { call: 'nulls', stud: studNonShiny }); },
    verify: verifyWithPlan({ studKey: 'swap:swap-s', group: 'single' }),
  },
  {
    name: 'withPlanStud/explicit-key-and-medal-scope', op: 'withPlanStud',
    fn(api, h) { return withPlanRun(api, h, { call: 'custom', stud: studShinyStrong, studKey: 'swap:custom-key', scope: { mode: 'medal', grade: '大婉' }, studBase: null }); },
    verify: verifyWithPlan({ studKey: 'swap:custom-key', group: 'double', evaluationState: 'done' }),
  },
  {
    name: 'withPlanStud/scope-perfect-xiaocu', op: 'withPlanStud',
    fn(api, h) { return withPlanRun(api, h, { call: 'custom', stud: studShinyStrong, studKey: 'swap:xc', scope: { mode: 'perfect', grade: '小粗' }, studBase: null }); },
    verify: verifyWithPlan({ group: 'double', evaluationChanged: true, evaluationState: 'gap' }),
  },
  {
    name: 'withPlanStud/studBase-capable-shiny-stud', op: 'withPlanStud',
    fn(api, h) { return withPlanRun(api, h, { call: 'custom', stud: studShinyWeak, studKey: 'swap-cap', scope: null, studBase: () => sp(99, '传入可异色公种', [2], true, { extraPassed: 'capable' }) }); },
    verify: verifyWithPlan({ group: 'double', passedStudBase: true, evaluationChanged: true, evaluationState: 'iter' }),
  },
  {
    name: 'withPlanStud/studBase-incapable-shiny-stud', op: 'withPlanStud',
    fn(api, h) { return withPlanRun(api, h, { call: 'custom', stud: studShinyStrong, studKey: 'swap-incap', scope: null, studBase: () => sp(98, '传入不可异色公种', [2], false, { extraPassed: 'incapable' }) }); },
    verify: verifyWithPlan({ group: 'single', passedStudBase: true, evaluationChanged: false }),
  },
  {
    name: 'withPlanStud/studBase-lord-shiny-stud', op: 'withPlanStud',
    fn(api, h) { return withPlanRun(api, h, { call: 'custom', stud: studShinyStrong, studKey: 'swap-lord', scope: null, studBase: () => sp(97, '传入首领公种', [2], true, { form: '首领形态', isLordEvolution: true }) }); },
    verify: verifyWithPlan({ group: 'single', passedStudBase: true, evaluationChanged: false }),
  },
  {
    name: 'withPlanStud/non-shiny-stud-capable-base', op: 'withPlanStud',
    fn(api, h) { return withPlanRun(api, h, { call: 'custom', stud: studNonShiny, studKey: 'swap-non', scope: null, studBase: () => sp(99, '传入可异色公种', [2], true, { extraPassed: 'capable' }) }); },
    verify: verifyWithPlan({ group: 'single', passedStudBase: true }),
  },
  {
    name: 'withPlanStud/fallback-plan-default', op: 'withPlanStud',
    fn(api, h) {
      const base = h.quiet(() => api.shiny.buildShinyFallbackPlans(fallbackSpecies(), fallbackOwned(), constNatures([], ['固执', '开朗']))[0]);
      const plan = { ...base, studPriority: 7, extraPlanKey: { nested: [1, null, 'x'] }, extraPlanKey2: 'keep' };
      const stud = pet(24, '公', true, [98, 98], { captureId: 'fb-swap', nature: '开朗', account: 'A', extraStudField: 'fb' });
      const out = api.shiny.withPlanStud(plan, stud);
      const changed = new Set(['stud', 'studKey', 'group', 'mainHit', 'shinyRate', 'overall', 'evaluation']);
      const planKeys = Object.keys(plan);
      h.notes.basePlanFound = base != null;
      h.notes.studBaseEqualsPlanBase = canonical(out.studBase) === canonical(plan.studBase);
      h.notes.passedStudBaseDiffers = null;
      h.notes.resultStudBaseEqualsPassed = null;
      h.notes.otherKeysPreserved = planKeys.filter((key) => !changed.has(key)).every((key) => canonical(out[key]) === canonical(plan[key]));
      h.notes.keySetSameAsPlan = Object.keys(out).length === planKeys.length && planKeys.every((key) => key in out);
      h.notes.studIsArgValue = canonical(out.stud) === canonical(stud);
      h.notes.group = out.group;
      h.notes.studKey = out.studKey;
      h.notes.studPriority = out.studPriority;
      h.notes.overall = out.overall;
      h.notes.shinyRate = out.shinyRate;
      h.notes.mainHit = out.mainHit;
      h.notes.evaluationState = out.evaluation.state;
      h.notes.overallFormulaOk = out.overall === Math.round(out.shinyRate * out.mainHit * 10) / 1000;
      h.notes.evaluationChanged = canonical(out.evaluation) !== canonical(plan.evaluation);
      h.notes.extraPlanKeys = { extraPlanKey: out.extraPlanKey, extraPlanKey2: out.extraPlanKey2 };
      return out;
    },
    verify: verifyWithPlan({ studKey: 'swap:fb-swap' }),
  },

  /* 6. isShinyPlanAdmitted */
  {
    name: 'isShinyPlanAdmitted/done-capable', op: 'isShinyPlanAdmitted', expectValue: true,
    fn(api, h) { const plans = buildVisPlans(api, h.quiet); return api.shiny.isShinyPlanAdmitted(plans.done); },
  },
  {
    name: 'isShinyPlanAdmitted/lord-motherBase', op: 'isShinyPlanAdmitted', expectValue: false,
    fn(api, h) { const plans = buildVisPlans(api, h.quiet); return api.shiny.isShinyPlanAdmitted(plans.inadmissible); },
  },
  {
    name: 'isShinyPlanAdmitted/hasShiny-false', op: 'isShinyPlanAdmitted', expectValue: false,
    fn(api, h) { const plans = buildVisPlans(api, h.quiet); const plan = { ...plans.done, motherBase: { ...plans.done.motherBase, hasShiny: false } }; return api.shiny.isShinyPlanAdmitted(plan); },
  },
  {
    name: 'isShinyPlanAdmitted/iter-still-admitted', op: 'isShinyPlanAdmitted', expectValue: true,
    fn(api, h) { const plans = buildVisPlans(api, h.quiet); return api.shiny.isShinyPlanAdmitted(plans.iter); },
  },

  /* 7. shinyPlanVisible */
  { name: 'shinyPlanVisible/matrix-omitted', op: 'shinyPlanVisible', fn(api, h) { return visibilityScenario(api, h, 'omitted'); }, verify: verifyVisible },
  { name: 'shinyPlanVisible/matrix-empty', op: 'shinyPlanVisible', fn(api, h) { return visibilityScenario(api, h, 'empty'); }, verify: verifyVisible },
  { name: 'shinyPlanVisible/matrix-keys-done', op: 'shinyPlanVisible', fn(api, h) { return visibilityScenario(api, h, 'keys-done'); }, verify: verifyVisible },
  { name: 'shinyPlanVisible/matrix-keys-gap', op: 'shinyPlanVisible', fn(api, h) { return visibilityScenario(api, h, 'keys-gap'); }, verify: verifyVisible },
  {
    name: 'shinyPlanVisible/single-done-mothers-omitted', op: 'shinyPlanVisible', expectValue: false,
    fn(api, h) { const plans = buildVisPlans(api, h.quiet); return api.shiny.shinyPlanVisible(plans.done, { focus: 'mothers' }); },
  },

  /* 8. analyzeImport */
  { name: 'analyzeImport/empty-input', op: 'analyzeImport', expectValue: [], fn(api) { return api.importDiff.analyzeImport({ previous: [], imported: [], species: [], eggGroupNames: {}, mode: 'perfect' }); } },
  { name: 'analyzeImport/empty-imported', op: 'analyzeImport', expectValue: [], fn(api) { return api.importDiff.analyzeImport({ previous: [importSnap('甲', [iPlain()])], imported: [], species: synSpecies(), eggGroupNames: synGroups, mode: 'perfect' }); } },
  {
    name: 'analyzeImport/synthetic-first-import-perfect', op: 'analyzeImport',
    fn(api) { return api.importDiff.analyzeImport({ previous: [], imported: [importSnap('甲', [iStud1(), iMother1(), iPlain()])], species: synSpecies(), eggGroupNames: synGroups, mode: 'perfect' }); },
    verify(value) {
      assert.equal(value.length, 1);
      assert.equal(value[0].accountName, '甲');
      assert.equal(value[0].isFirstImport, true);
      assert.ok(typeof value[0].accountKey === 'string' && value[0].accountKey.length > 0);
      assert.ok(value[0].studs.length >= 1, '应至少有一个种公档位桶');
      assert.ok(value[0].mothers.length >= 1, '应至少有一个母本档位桶');
      for (const bucket of value[0].studs) {
        for (const row of bucket.pets) assert.deepEqual(Object.keys(row).sort(), ['box', 'gender', 'groupLabels', 'label', 'nature', 'voiceDb']);
      }
      for (const bucket of value[0].mothers) {
        for (const row of bucket.pets) assert.deepEqual(Object.keys(row).sort(), ['box', 'gender', 'label', 'nature', 'voiceDb']);
      }
      assert.ok(value[0].studs.some((bucket) => bucket.pets.some((row) => row.groupLabels.join('|') === '巨灵组|魔力组' || row.groupLabels.join('|') === '魔力组|巨灵组')));
    },
  },
  { name: 'analyzeImport/synthetic-first-import-medal', op: 'analyzeImport', expectNonEmpty: true, fn(api) { return api.importDiff.analyzeImport({ previous: [], imported: [importSnap('甲', [iStud1(), iStud2(), iMother1(), iMother2(), iPlain()])], species: synSpecies(), eggGroupNames: synGroups, mode: 'medal' }); } },
  { name: 'analyzeImport/synthetic-first-import-single', op: 'analyzeImport', expectNonEmpty: true, fn(api) { return api.importDiff.analyzeImport({ previous: [], imported: [importSnap('甲', [iStud1(), iStud2(), iMother1(), iMother2(), iPlain()])], species: synSpecies(), eggGroupNames: synGroups, mode: 'single' }); } },
  {
    name: 'analyzeImport/synthetic-second-import-perfect', op: 'analyzeImport',
    fn(api) { return api.importDiff.analyzeImport({ previous: [importSnap('甲', [iPlain()])], imported: [importSnap('甲', [iPlain(), iStud1(), iMother1()]), importSnap('乙', [iStud2(), iMother2()])], species: synSpecies(), eggGroupNames: synGroups, mode: 'perfect' }); },
    verify(value) {
      assert.equal(value.length, 2);
      const byName = new Map(value.map((row) => [row.accountName, row]));
      assert.equal(byName.get('甲').isFirstImport, false);
      assert.equal(byName.get('乙').isFirstImport, true);
      assert.ok(byName.get('乙').studs.some((bucket) => bucket.pets.some((row) => row.groupLabels.includes('蛋组15') || row.groupLabels.includes('海洋组'))));
      assert.ok(byName.get('甲').studs.some((bucket) => bucket.pets.some((row) => row.groupLabels.includes('巨灵组') || row.groupLabels.includes('魔力组'))));
    },
  },
  {
    name: 'analyzeImport/synthetic-duplicate-names-different-gameid', op: 'analyzeImport',
    fn(api) {
      const imported = [importSnap('甲', [iStud1()], { gameId: 111 }), importSnap('甲', [iMother1()], { gameId: 222 })];
      return api.importDiff.analyzeImport({ previous: [], imported, species: synSpecies(), eggGroupNames: synGroups, mode: 'perfect' });
    },
    verify(value) {
      assert.equal(value.length, 2);
      const names = value.map((row) => row.accountName).sort();
      assert.deepEqual(names, ['甲(111)', '甲(222)']);
    },
  },
  { name: 'analyzeImport/real-sample1-perfect', op: 'analyzeImport', captureArgs: false, expectNonEmpty: true, fn(api) { return realImport(api, [], [sample(api, rawSample)], 'perfect'); } },
  { name: 'analyzeImport/real-sample1-medal', op: 'analyzeImport', captureArgs: false, expectNonEmpty: true, fn(api) { return realImport(api, [], [sample(api, rawSample)], 'medal'); } },
  { name: 'analyzeImport/real-sample1-single', op: 'analyzeImport', captureArgs: false, fn(api) { return realImport(api, [], [sample(api, rawSample)], 'single'); } },
  { name: 'analyzeImport/real-sample2-perfect', op: 'analyzeImport', captureArgs: false, fn(api) { return realImport(api, [], [sample(api, rawSample2)], 'perfect'); } },
  { name: 'analyzeImport/real-both-first-import', op: 'analyzeImport', captureArgs: false, expectNonEmpty: true, fn(api) { return realImport(api, [], [sample(api, rawSample), sample(api, rawSample2)], 'perfect'); } },
  { name: 'analyzeImport/real-second-import', op: 'analyzeImport', captureArgs: false, fn(api) { return realImport(api, [sample(api, rawSample)], [sample(api, rawSample), sample(api, rawSample2)], 'perfect'); } },
  { name: 'analyzeImport/real-empty-imported', op: 'analyzeImport', captureArgs: false, expectValue: [], fn(api) { return realImport(api, [sample(api, rawSample)], [], 'perfect'); } },

  /* 9. accessor 兼容路径 */
  { name: 'accessor/getter-buildShinyPlans-16fathers', op: 'buildShinyPlans', accessor: true, captureArgs: false, fn(api, h) { return getter16(api, h, true); }, verify(value, notes) { assert.equal(notes.planCount, 2); assert.equal(notes.studIsFather0, true, '0101 上游口径：输出回绑输入 getter 对象引用，不共享对象图副本'); assert.equal(notes.altAreFatherRefs, true, '替补保持输入引用'); assert.equal(notes.mothersAreRefs, true, '母本保持输入引用'); assert.ok(notes.reads >= 16 && notes.reads % 16 === 0, `getter reads ${notes.reads} 应为 16 的正整数倍（每次桥序列化读一遍 16 个 getter）`); assert.deepEqual(notes.altCaptureIds, [['f1', 'f2', 'f3', 'f4', 'f5', 'f6'], ['f1', 'f2', 'f3', 'f4', 'f5', 'f6']]); } },
  { name: 'accessor/plain-buildShinyPlans-16fathers-mirror', op: 'buildShinyPlans', mirrorOf: 'accessor/getter-buildShinyPlans-16fathers', fn(api, h) { return getter16(api, h, false); }, verify(value, notes) { assert.equal(notes.planCount, 2); } },
  { name: 'accessor/getter-buildShinyPlans-height-6mothers', op: 'buildShinyPlans', accessor: true, notesDiffer: true, captureArgs: false, fn(api, h) { return heightMothers(api, h, true, 'plans'); }, verify(value, notes) { assert.ok(value.length > 0); assert.ok(notes.reads > 0, 'weightPercent getter 应被 JSON 序列化读取'); assert.equal(notes.motherRefs, true, '0101 上游口径：母本保持原对象引用'); } },
  { name: 'accessor/plain-buildShinyPlans-height-6mothers-mirror', op: 'buildShinyPlans', mirrorOf: 'accessor/getter-buildShinyPlans-height-6mothers', fn(api, h) { return heightMothers(api, h, false, 'plans'); } },
  { name: 'accessor/getter-buildShinyStudPlans-rich', op: 'buildShinyStudPlans', accessor: true, notesDiffer: true, captureArgs: false, fn(api, h) { return richGetter(api, h, true); }, verify(value, notes) { assert.ok(value.length > 0); assert.ok(notes.heightReads > 0, 'weightPercent getter 应被 JSON 序列化读取'); assert.equal(notes.motherRefs, false, '真桥路径母本为普通数据副本'); assert.equal(notes.studRefs, false, '真桥路径 stud 为普通数据副本'); } },
  { name: 'accessor/plain-buildShinyStudPlans-rich-mirror', op: 'buildShinyStudPlans', mirrorOf: 'accessor/getter-buildShinyStudPlans-rich', fn(api, h) { return richGetter(api, h, false); } },
  { name: 'accessor/getter-buildShinyPlans-species-getter', op: 'buildShinyPlans', accessor: true, captureArgs: false, fn(api, h) { let reads = 0; const species = richSpecies().map((entry) => ({ ...entry, get hasShiny() { reads += 1; return entry.hasShiny; } })); const value = api.shiny.buildShinyPlans(species, richOwned(), () => ['固执', '开朗']); h.notes.reads = reads; return value; } },
  { name: 'accessor/getter-buildShinyFallbackPlans-isShiny', op: 'buildShinyFallbackPlans', accessor: true, captureArgs: false, fn: fallbackGetter, verify(value, notes) { assert.ok(notes.reads > 0); assert.equal(notes.motherRefs, false, '真桥路径母本为普通数据副本'); assert.equal(notes.studRefs, false, '真桥路径 stud 为普通数据副本'); } },
  {
    name: 'accessor/getter-withPlanStud', op: 'withPlanStud', accessor: true, notesDiffer: true, captureArgs: false,
    fn(api, h) {
      const base = h.quiet(() => api.shiny.buildShinyPlans(richSpecies(), richOwned(), constNatures([], ['固执', '开朗']), null).find((plan) => plan.group === 'double' && plan.account === 'A'));
      let reads = 0;
      const plan = { ...base, mother: { ...base.mother, get isShiny() { reads += 1; return base.mother.isShiny; } }, studPriority: 3 };
      const stud = { ...studShinyStrong(), get weightPercent() { reads += 1; return studShinyStrong().weightPercent; } };
      const out = api.shiny.withPlanStud(plan, stud, 'swap:getter');
      h.notes.reads = reads;
      h.notes.group = out.group;
      h.notes.studBaseEqualsPlanBase = canonical(out.studBase) === canonical(plan.studBase);
      h.notes.motherRef = out.mother === plan.mother;
      h.notes.keySetSameAsPlan = Object.keys(out).length === Object.keys(plan).length;
      return out;
    },
    verify(value, notes) { assert.equal(notes.studBaseEqualsPlanBase, true); assert.equal(notes.motherRef, false, '真桥路径 mother 为普通数据副本，不共享输入引用'); assert.equal(notes.keySetSameAsPlan, true); assert.ok(notes.reads > 0); },
  },
  {
    // P1 去 TS 兼容后 accessor 不再特殊：getter 输入直接走 JSON 真桥（JSON.stringify 触发 getter），
    // 输出是 JSON.parse 的新对象图。断言见下方 migrated 分支：与 plain mirror 深等、且不与输入对象共享引用。
    name: 'accessor/getter-analyzeImport', op: 'analyzeImport', accessor: true, captureArgs: false,
    fn(api, h) {
      let reads = 0;
      const mk = (partial) => ({ ...importPet(partial), get voiceDb() { reads += 1; return 100; }, get weightPercent() { reads += 1; return 100; } });
      const studPet = mk({ captureId: 'g-stud', gameId: 102, name: '鸟鸟' });
      const motherPet = mk({ captureId: 'g-mother', gameId: 101, name: '熊熊', gender: '母', nature: '大胆', voiceDb: 100, weightPercent: 100 });
      const imported = [importSnap('甲', [studPet, motherPet])];
      const input = { previous: [], imported, species: synSpecies(), eggGroupNames: synGroups, mode: 'perfect' };
      const value = api.importDiff.analyzeImport(input);
      h.notes.reads = reads;
      h.notes.rows = value.length;
      // 输入对象图（含 getter 宠物对象）仅用于 migrated 断言里的引用共享检查，不与 ts oracle 比 notes。
      h.notes.inputObjects = [input, imported, imported[0], imported[0].pets, studPet, motherPet];
      return value;
    },
    verify(value, notes) { assert.equal(notes.rows, 1); assert.ok(notes.reads > 0); },
  },
  {
    name: 'accessor/plain-analyzeImport-mirror', op: 'analyzeImport', mirrorOf: 'accessor/getter-analyzeImport',
    fn(api) {
      const imported = [importSnap('甲', [importPet({ captureId: 'g-stud', gameId: 102, name: '鸟鸟' }), importPet({ captureId: 'g-mother', gameId: 101, name: '熊熊', gender: '母', nature: '大胆', voiceDb: 100, weightPercent: 100 })])];
      return api.importDiff.analyzeImport({ previous: [], imported, species: synSpecies(), eggGroupNames: synGroups, mode: 'perfect' });
    },
  },

  /* 10. 桥输出被扰动为 unsupported 时 TS 回退 */
  { name: 'tamper/shinyGroupRate-double', op: 'shinyGroupRate', tampered: true, mirror: 'shinyGroupRate/double', expectValue: 1.44, fn(api, h) { h.override((op, args, real) => op === 'shinyGroupRate' ? { unsupported: true } : real(op, args)); return api.shiny.shinyGroupRate('double'); } },
  { name: 'tamper/buildShinyPlans-rich-perfect', op: 'buildShinyPlans', tampered: true, mirror: 'buildShinyPlans/rich-perfect', fn(api, h) { h.override((op, args, real) => op === 'buildShinyPlans' ? { unsupported: true } : real(op, args)); return api.shiny.buildShinyPlans(richSpecies(), richOwned(), statefulNatures(h.calls, seqA), { mode: 'perfect', grade: '大婉' }); } },
  { name: 'tamper/buildShinyFallbackPlans-rich', op: 'buildShinyFallbackPlans', tampered: true, mirror: 'buildShinyFallbackPlans/rich-stateful', fn(api, h) { h.override((op, args, real) => op === 'buildShinyFallbackPlans' ? { unsupported: true } : real(op, args)); return api.shiny.buildShinyFallbackPlans(fallbackSpecies(), fallbackOwned(), statefulNatures(h.calls, seqFallback)); } },
  { name: 'tamper/buildShinyStudPlans-rich-perfect', op: 'buildShinyStudPlans', tampered: true, mirror: 'buildShinyStudPlans/rich-perfect', fn(api, h) { h.override((op, args, real) => op === 'buildShinyStudPlans' ? { unsupported: true } : real(op, args)); return api.shiny.buildShinyStudPlans(studSpecies(), studOwned(), { mode: 'perfect', grade: '大婉' }, studSlots()); } },
  {
    name: 'tamper/withPlanStud-explicit-key-scope', op: 'withPlanStud', tampered: true, mirror: 'withPlanStud/explicit-key-and-medal-scope',
    fn(api, h) { h.override((op, args, real) => op === 'withPlanStud' ? { unsupported: true } : real(op, args)); return withPlanRun(api, h, { call: 'custom', stud: studShinyStrong, studKey: 'swap:custom-key', scope: { mode: 'medal', grade: '大婉' }, studBase: null }); },
    verify: verifyWithPlan({ studKey: 'swap:custom-key', group: 'double', evaluationState: 'done' }),
  },
  { name: 'tamper/isShinyPlanAdmitted-done', op: 'isShinyPlanAdmitted', tampered: true, mirror: 'isShinyPlanAdmitted/done-capable', expectValue: true, fn(api, h) { h.override((op, args, real) => op === 'isShinyPlanAdmitted' ? { unsupported: true } : real(op, args)); const plans = buildVisPlans(api, h.quiet); return api.shiny.isShinyPlanAdmitted(plans.done); } },
  { name: 'tamper/shinyPlanVisible-single', op: 'shinyPlanVisible', tampered: true, mirror: 'shinyPlanVisible/single-done-mothers-omitted', expectValue: false, fn(api, h) { h.override((op, args, real) => op === 'shinyPlanVisible' ? { unsupported: true } : real(op, args)); const plans = buildVisPlans(api, h.quiet); return api.shiny.shinyPlanVisible(plans.done, { focus: 'mothers' }); } },
  {
    // 迁移后桥返回 unsupported 不再回落 TS：调用必须抛出 RocoBridgeError{op:'analyzeImport', reason:'unsupported'}。
    name: 'tamper/analyzeImport-synthetic-unsupported-explicit', op: 'analyzeImport', tampered: true, mirror: 'analyzeImport/synthetic-second-import-perfect',
    fn(api, h) { h.override((op, args, real) => op === 'analyzeImport' ? { unsupported: true } : real(op, args)); return api.importDiff.analyzeImport({ previous: [importSnap('甲', [iPlain()])], imported: [importSnap('甲', [iPlain(), iStud1(), iMother1()]), importSnap('乙', [iStud2(), iMother2()])], species: synSpecies(), eggGroupNames: synGroups, mode: 'perfect' }); },
  },

  /* 11. 风险探针：RawPool 同域指纹重复项（结果由单独测试记录，不参与三模式深等） */
  {
    name: 'risk/rawpool-duplicate-species-and-owned', op: null, risk: true, captureArgs: false,
    fn(api) {
      const dupSpecies = [
        sp(51, '同域异扩展', [2], true, { extra: 'first-species-extra', unknownNested: { v: 1 } }),
        sp(51, '同域异扩展', [2], true, { extra: 'second-species-extra', unknownNested: { v: 2 } }),
      ];
      const dupOwned = [pet(51, '母', true, [100, 100], { captureId: 'rm', account: 'R' }), pet(51, '公', true, [100, 100], { captureId: 'rs', account: 'R' })];
      const plans1 = api.shiny.buildShinyPlans(dupSpecies, dupOwned, () => ['固执']);

      const ownedSpecies = [sp(61, '母种', [2], true), sp(62, '公种', [2], true)];
      const ownedDup = [
        pet(61, '母', true, [100, 100], { captureId: 'om', account: 'O' }),
        pet(62, '公', true, [100, 100], { note: 'm1', account: 'O' }),
        pet(62, '公', true, [100, 100], { note: 'm2', account: 'O' }),
        pet(62, '公', true, [100, 100], { note: 'm3', account: 'O' }),
      ];
      const plans2 = api.shiny.buildShinyPlans(ownedSpecies, ownedDup, () => ['固执']);
      return {
        speciesBaseExtras: plans1.map((plan) => [plan.motherBase.extra ?? null, plan.studBase.extra ?? null]),
        ownedNotes: plans2.map((plan) => [plan.stud.note ?? null, plan.alternatives.map((item) => item.note ?? null)]),
      };
    },
  },
];

/* 真实图鉴下的 owned 夹具（按图鉴动态挑选） */
function pickReal(api) {
  if (api.__realPicked) return api.__realPicked;
  const list = api.catalog.species;
  const breedable = (entry) => Array.isArray(entry.eggGroups) && entry.eggGroups.some((g) => g >= 2 && g <= 15);
  const notLord = (entry) => entry.isLordEvolution !== true && (entry.form ?? '').trim() !== '首领形态';
  const mother = list.find((entry) => entry.hasShiny !== false && notLord(entry) && entry.eggGameId != null && breedable(entry));
  const studSpecies = list.find((entry) => entry !== mother && notLord(entry) && breedable(entry) && entry.eggGroups.some((g) => mother.eggGroups.includes(g)));
  let fallbackMother = list.find((entry) => entry.eggGameId == null && entry.hasShiny !== false && notLord(entry) && breedable(entry));
  if (!fallbackMother) {
    // 真实图鉴里没有「可异色却无蛋归属」的物种时，以真实可异色物种为底本把 eggGameId 置空作为兜底母本。
    const base = list.find((entry) => entry.hasShiny === true && notLord(entry) && entry.eggGameId != null && breedable(entry));
    fallbackMother = { ...base, key: base.key + '#noegg', eggGameId: null, eggRecommendedNatures: undefined };
  }
  const fallbackStud = list.find((entry) => entry !== fallbackMother && notLord(entry) && breedable(entry) && entry.eggGroups.some((g) => fallbackMother.eggGroups.includes(g)));
  const priority = [3814, 3386, 3678, 3044, 3183, 3593, 3367].map((id) => list.find((entry) => entry.gameId === id)).filter(Boolean);
  const studMother = list.find((entry) => entry.hasShiny !== false && notLord(entry) && breedable(entry) && entry.eggGroups.some((g) => g >= 2 && g <= 15));
  // 种公方案的「真实 slots+owned」角色：按真实图鉴的蛋组关系挑物种（与合成 studSpecies 同一配方）
  const pool = list.filter((entry) => breedable(entry) && notLord(entry) && entry.eggGameId != null);
  const both213 = pool.filter((entry) => entry.eggGroups.includes(2) && entry.eggGroups.includes(13));
  const used = new Set();
  const takeRole = (preferShiny) => {
    const e = both213.find((x) => !used.has(x.gameId) && (!preferShiny || (x.hasShiny === true && x.maleCapable !== false)));
    if (e) used.add(e.gameId);
    return e;
  };
  const studRoles = {
    3814: takeRole(true), 3386: takeRole(true), 3678: takeRole(true), 31: takeRole(false), 32: takeRole(false),
    33: pool.find((entry) => !used.has(entry.gameId) && entry.eggGroups.includes(2) && entry.eggGroups.includes(4) && !entry.eggGroups.includes(13)),
    34: pool.find((entry) => entry.eggGroups.includes(13) && entry.hasShiny === true && entry.maleCapable !== false && !used.has(entry.gameId)),
  };
  api.__realPicked = { mother, studSpecies, fallbackMother, fallbackStud, priority, studMother, studRoles };
  return api.__realPicked;
}
function realOwned(api) {
  const p = pickReal(api);
  return [
    pet(p.mother.gameId, '母', true, [100, 100], { captureId: 'real-m', name: p.mother.name, nature: '固执', medalBody: '大块头', account: 'R' }),
    pet(p.studSpecies.gameId, '公', true, [100, 100], { captureId: 'real-s', name: p.studSpecies.name, nature: '开朗', medalBody: '大块头', account: 'R' }),
    pet(p.studSpecies.gameId, '公', false, [80, 60], { captureId: 'real-s2', name: p.studSpecies.name, nature: '开朗', account: 'R' }),
  ];
}
function realFallbackOwned(api) {
  const p = pickReal(api);
  return [
    pet(p.fallbackMother.gameId, '母', false, [96, 98], { captureId: 'rfb-m', name: p.fallbackMother.name, account: 'R' }),
    pet(p.fallbackStud.gameId, '公', true, [100, 100], { captureId: 'rfb-s', name: p.fallbackStud.name, account: 'R' }),
  ];
}
function realStudOwned(api) {
  const p = pickReal(api);
  const R = p.studRoles;
  const id = (role) => { assert.ok(R[role], '真实图鉴缺少种公角色 ' + role); return R[role].gameId; };
  return [
    pet(id(3814), '母', true, [100, 100], { captureId: 'st-m3814', nature: '固执', medalBody: '大块头', account: 'A' }),
    pet(id(3678), '母', false, [98, 98], { captureId: 'st-m3678', nature: '固执', account: 'A' }),
    pet(id(3386), '母', false, [96, 96], { captureId: 'st-m3386', nature: '固执', account: 'A' }),
    pet(id(31), '母', false, [100, 100], { captureId: 'st-m31', nature: '固执', account: 'A' }),
    pet(id(32), '母', false, [100, 100], { captureId: 'st-m32', nature: '固执', account: 'A' }),
    pet(id(33), '公', true, [100, 100], { captureId: 'st-f33', nature: '开朗', medalBody: '大块头', account: 'A' }),
    pet(id(34), '公', true, [100, 100], { captureId: 'st-f34', nature: '固执', account: 'A' }),
    pet(id(33), '公', false, [96, 96], { captureId: 'st-f33b', nature: '固执', account: 'A' }),
    pet(id(31), '公', true, [100, 100], { captureId: 'st-f31', nature: '开朗', account: 'A' }),
  ];
}
function realStudSlots() {
  return [
    { groupId: 13, natureId: 1, natureName: '开朗', grade: '大婉' },
    { groupId: 4, natureId: 2, natureName: '固执', grade: '大婉' },
  ];
}
function sample(api, raw) {
  return JSON.parse(JSON.stringify(api.__parsedSamples[raw === rawSample ? 0 : 1]));
}
function realImport(api, previous, imported, mode) {
  return api.importDiff.analyzeImport({ previous, imported, species: api.catalog.species, eggGroupNames: api.catalog.eggGroupNames, mode });
}

/* ---------------- 工具 ---------------- */
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key]);
    return out;
  }
  return value;
}
const canonical = (value) => JSON.stringify(sortKeys(value));
function keyPaths(value, path = '$', out = []) {
  if (Array.isArray(value)) {
    out.push(path + '[]');
    for (const item of value) keyPaths(item, path + '[]', out);
  } else if (value && typeof value === 'object') {
    for (const key of Object.keys(value).sort()) {
      out.push(path + '.' + key);
      keyPaths(value[key], path + '.' + key, out);
    }
  }
  return out;
}

/* ---------------- 直接桥调用（反向形状 / 正向上限 / 可见性参数省略） ---------------- */
function rawPositive(invoke, validPlan) {
  return {
    rateDouble: invoke('shinyGroupRate', ['double']),
    rateSingle: invoke('shinyGroupRate', ['single']),
    rateUnknown: invoke('shinyGroupRate', ['weird']),
    rateNumberUnsupported: invoke('shinyGroupRate', [42]),
    admitted: invoke('isShinyPlanAdmitted', [validPlan]),
    visibleOmitted: invoke('shinyPlanVisible', [validPlan, { focus: 'mothers' }]),
    visibleNull: invoke('shinyPlanVisible', [validPlan, { focus: 'mothers', qualifiedLineages: null }]),
    visibleEmpty: invoke('shinyPlanVisible', [validPlan, { focus: 'mothers', qualifiedLineages: [] }]),
    visibleOther: invoke('shinyPlanVisible', [validPlan, { focus: 'mothers', qualifiedLineages: ['definitely:not:this'] }]),
    visibleInvalidFocus: invoke('shinyPlanVisible', [validPlan, { focus: 'bogus' }]),
    visibleDefaultFocus: invoke('shinyPlanVisible', [validPlan, { qualifiedLineages: null }]),
    studPlansEmptySlots: invoke('buildShinyStudPlans', [[], [], { mode: 'perfect', grade: '大婉' }, []]),
    plansEmpty: invoke('buildShinyPlans', [[], [], null]),
    fallbackEmpty: invoke('buildShinyFallbackPlans', [[], []]),
    importEmpty: invoke('analyzeImport', [{ previous: [], imported: [], species: [], eggGroupNames: {}, mode: 'perfect' }]),
    withPlanStudDefaultKey: invoke('withPlanStud', [validPlan, validPlan.stud]),
  };
}
function rawNegative(invoke, validPlan, validStud) {
  const P = validPlan;
  return [
    ['shinyGroupRate/no-args', 'shinyGroupRate', []],
    ['shinyGroupRate/number', 'shinyGroupRate', [42]],
    ['shinyGroupRate/null', 'shinyGroupRate', [null]],
    ['shinyGroupRate/object', 'shinyGroupRate', [{ group: 'double' }]],
    ['shinyGroupRate/array', 'shinyGroupRate', [['double']]],
    ['buildShinyPlans/no-args', 'buildShinyPlans', []],
    ['buildShinyPlans/species-not-array', 'buildShinyPlans', [{}, []]],
    ['buildShinyPlans/owned-not-array', 'buildShinyPlans', [[], 'x']],
    ['buildShinyPlans/scope-string', 'buildShinyPlans', [[], [], 'perfect']],
    ['buildShinyPlans/scope-bad-mode', 'buildShinyPlans', [[], [], { mode: 'bogus', grade: '大婉' }]],
    ['buildShinyPlans/scope-missing-grade', 'buildShinyPlans', [[], [], { mode: 'perfect' }]],
    ['buildShinyPlans/answers-string', 'buildShinyPlans', [[], [], null, 'answers']],
    ['buildShinyPlans/answers-flat-strings', 'buildShinyPlans', [[], [], null, ['固执', '开朗']]],
    ['buildShinyPlans/answers-non-string-cell', 'buildShinyPlans', [[], [], null, [['固执'], [1]]]],
    ['buildShinyPlans/answers-null-row', 'buildShinyPlans', [[], [], null, [null]]],
    ['buildShinyPlans/answers-object-row', 'buildShinyPlans', [[], [], null, [{}]]],
    ['buildShinyPlans/answers-3d', 'buildShinyPlans', [[], [], null, [[['a']]]]],
    ['buildShinyPlans/owned-element-bad', 'buildShinyPlans', [[], [{ gameId: 'x' }], null]],
    ['buildShinyPlans/species-element-bad', 'buildShinyPlans', [[{ gameId: 'x' }], [], null]],
    ['buildShinyFallbackPlans/no-args', 'buildShinyFallbackPlans', []],
    ['buildShinyFallbackPlans/species-null', 'buildShinyFallbackPlans', [null, []]],
    ['buildShinyFallbackPlans/answers-flat', 'buildShinyFallbackPlans', [[], [], ['a']]],
    ['buildShinyFallbackPlans/answers-null-row', 'buildShinyFallbackPlans', [[], [], [null]]],
    ['buildShinyFallbackPlans/answers-3d', 'buildShinyFallbackPlans', [[], [], [[['a']]]]],
    ['buildShinyFallbackPlans/answers-number', 'buildShinyFallbackPlans', [[], [], 123]],
    ['buildShinyFallbackPlans/answers-cell-number', 'buildShinyFallbackPlans', [[], [], [[7]]]],
    ['buildShinyStudPlans/no-args', 'buildShinyStudPlans', []],
    ['buildShinyStudPlans/scope-null', 'buildShinyStudPlans', [[], [], null, []]],
    ['buildShinyStudPlans/slots-not-array', 'buildShinyStudPlans', [[], [], { mode: 'perfect', grade: '大婉' }, 'slots']],
    ['buildShinyStudPlans/scope-bad-grade', 'buildShinyStudPlans', [[], [], { mode: 'perfect', grade: '不存在' }, []]],
    ['buildShinyStudPlans/slot-bad-grade', 'buildShinyStudPlans', [[], [], { mode: 'perfect', grade: '大婉' }, [{ groupId: 13, natureId: 1, natureName: '开朗', grade: '不存在' }]]],
    ['buildShinyStudPlans/slot-missing-fields', 'buildShinyStudPlans', [[], [], { mode: 'perfect', grade: '大婉' }, [{ groupId: 13 }]]],
    ['buildShinyStudPlans/owned-element-bad', 'buildShinyStudPlans', [[], [{ gameId: 'x' }], { mode: 'perfect', grade: '大婉' }, []]],
    ['withPlanStud/no-args', 'withPlanStud', []],
    ['withPlanStud/plan-null', 'withPlanStud', [null, validStud]],
    ['withPlanStud/plan-string', 'withPlanStud', ['plan', validStud]],
    ['withPlanStud/plan-empty-object', 'withPlanStud', [{}, validStud]],
    ['withPlanStud/stud-null', 'withPlanStud', [P, null]],
    ['withPlanStud/stud-string', 'withPlanStud', [P, 'stud']],
    ['withPlanStud/studKey-number', 'withPlanStud', [P, validStud, 5]],
    ['withPlanStud/studKey-object', 'withPlanStud', [P, validStud, {}]],
    ['withPlanStud/scope-string', 'withPlanStud', [P, validStud, null, 'scope']],
    ['withPlanStud/scope-bad-mode', 'withPlanStud', [P, validStud, null, { mode: 'bogus', grade: '大婉' }]],
    ['withPlanStud/scope-missing-grade', 'withPlanStud', [P, validStud, null, { mode: 'perfect' }]],
    ['withPlanStud/studBase-string', 'withPlanStud', [P, validStud, null, null, 'base']],
    ['withPlanStud/studBase-array', 'withPlanStud', [P, validStud, null, null, []]],
    ['withPlanStud/studBase-number', 'withPlanStud', [P, validStud, null, null, 5]],
    ['isShinyPlanAdmitted/no-args', 'isShinyPlanAdmitted', []],
    ['isShinyPlanAdmitted/null', 'isShinyPlanAdmitted', [null]],
    ['isShinyPlanAdmitted/string', 'isShinyPlanAdmitted', ['plan']],
    ['isShinyPlanAdmitted/empty-object', 'isShinyPlanAdmitted', [{}]],
    ['shinyPlanVisible/no-args', 'shinyPlanVisible', []],
    ['shinyPlanVisible/only-plan', 'shinyPlanVisible', [P]],
    ['shinyPlanVisible/options-null', 'shinyPlanVisible', [P, null]],
    ['shinyPlanVisible/options-string', 'shinyPlanVisible', [P, 'all']],
    ['shinyPlanVisible/focus-bogus', 'shinyPlanVisible', [P, { focus: 'bogus' }]],
    ['shinyPlanVisible/focus-number', 'shinyPlanVisible', [P, { focus: 1 }]],
    ['shinyPlanVisible/ql-string', 'shinyPlanVisible', [P, { focus: 'all', qualifiedLineages: 'x' }]],
    ['shinyPlanVisible/ql-number-element', 'shinyPlanVisible', [P, { focus: 'all', qualifiedLineages: [1] }]],
    ['shinyPlanVisible/ql-null-element', 'shinyPlanVisible', [P, { focus: 'mothers', qualifiedLineages: ['a', null] }]],
    ['shinyPlanVisible/ql-object', 'shinyPlanVisible', [P, { focus: 'mothers', qualifiedLineages: { a: 1 } }]],
    ['shinyPlanVisible/plan-empty-object-with-options', 'shinyPlanVisible', [{}, { focus: 'all' }]],
    ['analyzeImport/no-args', 'analyzeImport', []],
    ['analyzeImport/null', 'analyzeImport', [null]],
    ['analyzeImport/string', 'analyzeImport', ['x']],
    ['analyzeImport/empty-object', 'analyzeImport', [{}]],
    ['analyzeImport/missing-mode', 'analyzeImport', [{ previous: [], imported: [], species: [] }]],
    ['analyzeImport/bad-mode', 'analyzeImport', [{ previous: [], imported: [], species: [], mode: 'bogus' }]],
    ['analyzeImport/previous-null', 'analyzeImport', [{ previous: null, imported: [], species: [], mode: 'perfect' }]],
    ['analyzeImport/imported-object', 'analyzeImport', [{ previous: [], imported: {}, species: [], mode: 'perfect' }]],
    ['analyzeImport/species-string', 'analyzeImport', [{ previous: [], imported: [], species: 'x', mode: 'perfect' }]],
    ['analyzeImport/eggGroupNames-array', 'analyzeImport', [{ previous: [], imported: [], species: [], mode: 'perfect', eggGroupNames: [] }]],
    ['analyzeImport/eggGroupNames-bad-key', 'analyzeImport', [{ previous: [], imported: [], species: [], mode: 'perfect', eggGroupNames: { abc: 'x' } }]],
    ['analyzeImport/snapshot-bad', 'analyzeImport', [{ previous: ['x'], imported: [], species: [], mode: 'perfect' }]],
  ];
}

/* ---------------- 三模式运行 ---------------- */
// P1 去 TS 兼容（importDiff + shinyCollection 迁移）：TS 兼容实现已删除，所有相关 op 都不再进 ts oracle 模式。
// 迁到真桥基线：native 真桥跑全部场景建立基线；wasm 全量逐值/调用序列/回调/notes 与 native 等价。
// fixture/base-plan 与 risk 探针（op:null）也随 shinyCollection 走真桥；ts 模式仅保留 parseBackup 预解析真实备份。
const MIGRATED_OPS = new Set([
  'analyzeImport', 'computeAddedPets',
  'shinyNatureTypeOf', 'buildShinyTargets', 'meetsShinyTarget', 'mainNatureChance', 'qualityScore',
  'shinyPlansForView', 'analyzeShinyMotherLineages', 'buildShinyMotherGroups', 'computeShinyCollectionProgress',
  'evaluateShinyPair', 'nextShinyGeneration', 'shinyMalesByEggGroup', 'shinyGroupRate',
  'buildShinyPlans', 'buildShinyFallbackPlans', 'buildShinyStudPlans', 'withPlanStud',
  'isShinyPlanAdmitted', 'shinyPlanVisible',
]);
const isMigratedScenario = (sc) => sc.op === null || MIGRATED_OPS.has(sc.op);
const MIGRATED_WASM_SMOKE = new Set([
  'analyzeImport/empty-input',
  'analyzeImport/synthetic-first-import-perfect',
  'analyzeImport/synthetic-second-import-perfect',
  'analyzeImport/real-sample1-perfect',
  'analyzeImport/real-both-first-import',
  'accessor/getter-analyzeImport',
  'tamper/analyzeImport-synthetic-unsupported-explicit',
]);
const all = {};
const rawResults = {};
const { ts, parsedSamples } = frozen('batch16');
for (const mode of ['native', 'wasm']) {
  process.env.ROCO_TS_ORACLE = '0';
  if (mode === 'wasm') globalThis.__ROCO_WASM__ = WASM_B64;
  else delete globalThis.__ROCO_WASM__;
  let recording = true;
  let captureArgs = true;
  let overrideFn = null;
  let opLog = [];
  let unsupportedOps = [];
  let currentMode = mode;
  globalThis.__qa16 = (op, args, real) => {
    if (recording) {
      const entry = { op, argc: Array.isArray(args) ? args.length : -1 };
      if (captureArgs) {
        try { entry.args = JSON.parse(JSON.stringify(args)); } catch (error) { entry.argsError = String(error); }
      }
      opLog.push(entry);
    }
    const result = overrideFn ? overrideFn(op, args, real) : real(op, args);
    if (recording && result !== null && typeof result === 'object' && !Array.isArray(result) && result.unsupported === true) unsupportedOps.push(op);
    return result;
  };
  const server = await createServer({
    configFile: false, root, logLevel: 'silent',
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'qa16-probe',
      transform(code, id) {
        if (id.replaceAll('\\', '/').endsWith('/src/shared/rustBridge.js')) {
          return code.replace('export const invoke = resolveBridge();',
            'const real=resolveBridge(); export const invoke=real && ((op,args)=>globalThis.__qa16(op,args,real));');
        }
        return null;
      },
    }],
  });
  try {
    const api = {
      shiny: await server.ssrLoadModule('/src/domain/shinyCollection.ts'),
      importDiff: await server.ssrLoadModule('/src/domain/importDiff.ts'),
      catalog: await server.ssrLoadModule('/src/data/catalog.ts'),
      rawInvoke: null,
    };
    api.rawInvoke = (await server.ssrLoadModule('/src/shared/rustBridge.js')).invoke;
    api.__parsedSamples = parsedSamples;
    const results = {};
    for (const sc of scenarios) {
      opLog = [];
      unsupportedOps = [];
      recording = !sc.risk;
      captureArgs = sc.captureArgs !== false;
      overrideFn = null;
      const calls = [];
      const notes = {};
      const ctx = {
        calls, notes, mode: currentMode,
        quiet(fn) { const prev = recording; recording = false; try { return fn(); } finally { recording = prev; } },
        override(fn) { overrideFn = fn; },
      };
      let value;
      let error = null;
      let errorInfo = null;
      try {
        value = sc.fn(api, ctx);
      } catch (err) {
        error = String(err?.stack || err);
        errorInfo = err && typeof err === 'object'
          ? { name: err.name ?? 'Error', message: String(err.message ?? err), op: err.op, reason: err.reason, ctor: err.constructor?.name }
          : { name: typeof err, message: String(err), op: undefined, reason: undefined, ctor: undefined };
      }
      results[sc.name] = {
        value: error ? undefined : value, error, errorInfo, calls,
        ops: opLog.map((entry) => ({ ...entry })), unsupported: unsupportedOps.slice(), notes,
      };
    }
    all[mode] = results;
    {
      recording = false;
      overrideFn = null;
      captureArgs = false;
      const fixture = all.native['fixture/base-plan'];
      assert.ok(fixture && fixture.error === null, 'native fixture/base-plan missing: ' + fixture?.error);
      assert.ok(fixture.value && typeof fixture.value === 'object', 'native fixture/base-plan must be an object');
      const validPlan = JSON.parse(JSON.stringify(fixture.value));
      const validStud = JSON.parse(JSON.stringify(validPlan.stud));
      rawResults[mode] = {
        positive: rawPositive(api.rawInvoke, validPlan),
        negative: rawNegative(api.rawInvoke, validPlan, validStud).map(([name, op, args]) => {
          try { return { name, result: api.rawInvoke(op, args) }; } catch (error) { return { name, threw: String(error?.message || error) }; }
        }),
      };
    }
  } finally {
    await server.close();
    delete process.env.ROCO_TS_ORACLE;
    delete globalThis.__ROCO_WASM__;
    delete globalThis.__qa16;
  }
}

/* ---------------- 注册逐项测试 ---------------- */
const normalScenarios = scenarios.filter((sc) => !sc.risk);

function collectObjectRefs(root, out = new Set()) {
  const stack = [root];
  while (stack.length) {
    const cur = stack.pop();
    if (cur === null || typeof cur !== 'object' || out.has(cur)) continue;
    out.add(cur);
    if (cur instanceof Map) { for (const [k, v] of cur) stack.push(k, v); }
    else if (cur instanceof Set) { for (const v of cur) stack.push(v); }
    else { for (const k of Object.keys(cur)) stack.push(cur[k]); }
  }
  return out;
}
function assertNoSharedObjectRefs(inputs, value, label) {
  const inputRefs = new Set();
  for (const input of inputs) collectObjectRefs(input, inputRefs);
  const shared = [...collectObjectRefs(value)].filter((obj) => inputRefs.has(obj));
  assert.equal(shared.length, 0, `${label}: output shares ${shared.length} object reference(s) with input accessor objects`);
}

for (const sc of normalScenarios) {
  test(`batch16 ${sc.name}`, () => {
    const n = all.native[sc.name];
    const w = all.wasm[sc.name];
    assert.ok(n, 'native result missing for ' + sc.name);
    assert.ok(w, 'wasm result missing for ' + sc.name);
    if (sc.op === null) {
      // fixture（h.quiet 不记 ops）：真桥种子只校验 native/wasm 双真桥产出等值对象。
      assert.equal(n.error, null, 'native fixture error: ' + n.error);
      assert.equal(w.error, null, 'wasm fixture error: ' + w.error);
      assert.ok(n.value && typeof n.value === 'object', 'native fixture must be an object');
      assert.equal(n.ops.length, 0, 'fixture should be quiet (no recorded ops)');
      assert.deepStrictEqual(sortKeys(w.value), sortKeys(n.value), 'wasm fixture value != native');
      assert.deepStrictEqual(keyPaths(w.value), keyPaths(n.value), 'wasm fixture key paths != native');
      return;
    }
    if (!isMigratedScenario(sc)) return; // 当前 batch16 全部 op 场景已迁移；非迁移旧分支已退场
    const expectedUnsupported = Boolean(sc.tampered || sc.expectUnsupported);
    if (expectedUnsupported) {
      for (const [label, r] of [['native', n], ['wasm', w]]) {
        assert.notEqual(r.error, null, `${label} expected error for ${sc.name}`);
        assert.equal(r.value, undefined, `${label} unsupported must not return fallback value`);
        assert.equal(r.errorInfo?.name, 'RocoBridgeError', `${label} error class: ` + JSON.stringify(r.errorInfo));
        assert.equal(r.errorInfo?.op, sc.op);
        assert.equal(r.errorInfo?.reason, 'unsupported');
        assert.equal(r.errorInfo?.message, `Rust 桥调用失败 op=${sc.op} reason=unsupported`);
        assert.ok(r.unsupported.includes(sc.op), `${label} unsupported must include ${sc.op}`);
        assert.deepStrictEqual(r.calls, [], `${label} unsupported path must not call naturesOf`);
        assert.deepStrictEqual([...new Set(r.ops.map((e) => e.op))], [sc.op], `${label} only target op reaches bridge: ` + JSON.stringify(r.ops.map((e) => e.op)));
      }
      assert.deepStrictEqual(w.errorInfo, n.errorInfo, 'wasm/native error info differ');
      assert.deepStrictEqual(w.unsupported, n.unsupported, 'wasm/native unsupported list differ');
      assert.deepStrictEqual(w.calls, n.calls, 'wasm/native calls differ on unsupported path');
      return;
    }
    for (const [label, r] of [['native', n], ['wasm', w]]) {
      assert.equal(r.error, null, `${label} error: ` + r.error);
      assert.deepStrictEqual(r.unsupported, [], `${label} unexpected unsupported ops: ` + JSON.stringify(r.unsupported));
      assert.ok(r.ops.length > 0, `${label} did not call bridge`);
      assert.equal(r.ops[0].op, sc.op, `${label} first op should be target ${sc.op}`);
      assert.ok(r.ops.some((e) => e.op === sc.op), `${label} target op missing: ` + JSON.stringify(r.ops.map((e) => e.op)));
    }
    // wasm 全量对齐 native 真桥基线（值/键路径/回调/notes/桥调用序列与实参）。
    assert.deepStrictEqual(sortKeys(w.value), sortKeys(n.value), 'wasm value != native');
    assert.deepStrictEqual(keyPaths(w.value), keyPaths(n.value), 'wasm key paths != native');
    assert.deepStrictEqual(w.calls, n.calls, 'wasm naturesOf calls != native');
    assert.deepStrictEqual(w.notes, n.notes, 'wasm notes != native');
    assert.deepStrictEqual(w.unsupported, n.unsupported, 'wasm/native unsupported differ');
    assert.deepStrictEqual(w.ops.map((e) => [e.op, e.argc]), n.ops.map((e) => [e.op, e.argc]), 'wasm/native op sequence differ');
    if (sc.captureArgs !== false) assert.deepStrictEqual(w.ops, n.ops, 'wasm/native bridge args differ');
    if (sc.accessor) {
      const plainSc = normalScenarios.find((x) => x.mirrorOf === sc.name);
      if (plainSc) {
        const pn = all.native[plainSc.name];
        assert.equal(pn.error, null, 'plain mirror native error: ' + pn.error);
        assert.deepStrictEqual(sortKeys(n.value), sortKeys(pn.value), 'native accessor result != plain mirror native result');
        assert.deepStrictEqual(keyPaths(n.value), keyPaths(pn.value), 'native accessor key paths != plain mirror');
      }
      assert.ok(n.notes.reads > 0 || n.notes.heightReads > 0, 'getter input must be read by bridge JSON serialization');
      if (n.notes.inputObjects) assertNoSharedObjectRefs(n.notes.inputObjects, n.value, 'native ' + sc.name);
    } else if (sc.mirrorOf) {
      const gn = all.native[sc.mirrorOf];
      assert.equal(gn.error, null, 'getter fixture native error: ' + gn.error);
      assert.deepStrictEqual(sortKeys(n.value), sortKeys(gn.value), 'plain mirror native result != getter native result');
    } else {
      if ('expectValue' in sc) assert.deepStrictEqual(n.value, sc.expectValue);
      if (sc.expectNonEmpty) assert.ok(Array.isArray(n.value) && n.value.length > 0, 'expected non-empty result');
    }
    if (sc.verify) {
      sc.verify(n.value, n.notes, n);
      sc.verify(w.value, w.notes, w);
    }
    // 回调重放实参核对：buildShinyPlans / buildShinyFallbackPlans 的 answers 必须与 naturesOf 已返回答案前缀一致。
    if ((sc.op === 'buildShinyPlans' || sc.op === 'buildShinyFallbackPlans') && !sc.accessor) {
      const baseArgc = sc.op === 'buildShinyPlans' ? 3 : 2;
      const answerArgIndex = baseArgc;
      for (const entry of n.ops) {
        if (entry.op !== sc.op || entry.argc <= answerArgIndex) continue;
        if (sc.captureArgs === false || !entry.args) continue;
        const answers = entry.args[answerArgIndex];
        assert.ok(Array.isArray(answers), 'answers arg should be array');
        assert.deepStrictEqual(answers, n.calls.slice(0, answers.length).map((call) => call.answer), 'replayed answers must equal naturesOf responses in order');
      }
      const targetCalls = n.ops.filter((e) => e.op === sc.op);
      assert.ok(targetCalls.length >= 1);
      const last = targetCalls[targetCalls.length - 1];
      if (Array.isArray(n.value) && sc.captureArgs !== false) {
        if (last.argc > answerArgIndex && Array.isArray(last.args?.[answerArgIndex])) assert.equal(last.args[answerArgIndex].length, n.calls.length, 'final answers length must equal naturesOf call count');
        else assert.equal(n.calls.length, 0, 'no answers arg implies no naturesOf calls');
      }
    }
    // shinyPlanVisible：第二参必须显式带 focus 与 qualifiedLineages（缺位→null，[]→[]）。
    if (sc.op === 'shinyPlanVisible' && sc.name.startsWith('shinyPlanVisible/matrix')) {
      const calls = n.ops.filter((e) => e.op === 'shinyPlanVisible');
      assert.equal(calls.length, n.value.length, 'one bridge call per matrix row');
      calls.forEach((entry, i) => {
        const options = entry.args[1];
        assert.ok(options && typeof options === 'object', 'options object');
        assert.ok(Object.prototype.hasOwnProperty.call(options, 'focus'));
        assert.ok(Object.prototype.hasOwnProperty.call(options, 'qualifiedLineages'), 'qualifiedLineages key must always be present');
        const row = n.value[i];
        assert.equal(options.focus, row.focus);
        if (row.ql === 'omitted' || row.ql === 'null') assert.equal(options.qualifiedLineages, null);
        else if (row.ql === 'empty') assert.deepEqual(options.qualifiedLineages, []);
        else assert.ok(Array.isArray(options.qualifiedLineages) && options.qualifiedLineages.length >= 2);
      });
    }
  });
}

/* 真实图鉴 / 真实备份阶段：两条已迁移模块均以 native 真桥为基线保证夹具非空 */
test('batch16 真实备份与真实图鉴夹具非空', () => {
  assert.ok(all.native['buildShinyPlans/real-catalog'].value.length > 0);
  assert.ok(all.native['buildShinyFallbackPlans/real-catalog'].value.length > 0);
  assert.ok(all.native['buildShinyStudPlans/real-catalog'].value.length > 0);
  assert.ok(all.native['analyzeImport/real-sample1-perfect'].value.length > 0);
  assert.ok(all.native['analyzeImport/real-both-first-import'].value.length > 0);
  assert.equal(ts['buildShinyPlans/real-catalog'], undefined, 'migrated scenario must not be executed in ts mode');
  assert.equal(ts['buildShinyFallbackPlans/real-catalog'], undefined, 'migrated scenario must not be executed in ts mode');
  assert.equal(ts['buildShinyStudPlans/real-catalog'], undefined, 'migrated scenario must not be executed in ts mode');
  assert.equal(ts['analyzeImport/real-sample1-perfect'], undefined, 'migrated scenario must not be executed in ts mode');
  assert.equal(ts['analyzeImport/real-both-first-import'], undefined, 'migrated scenario must not be executed in ts mode');
});

/* 风险探针：RawPool 同域指纹重复项。去 TS 兼容后无 TS oracle，改为 native/wasm 双真桥一致性 + 结构自检。 */
test('batch16 风险探针 RawPool 同域指纹重复项', () => {
  const n = all.native['risk/rawpool-duplicate-species-and-owned'].value;
  const w = all.wasm['risk/rawpool-duplicate-species-and-owned'].value;
  assert.deepStrictEqual(n, w, 'native/wasm risk probe should agree');
  globalThis.__qa16Risk = {
    ts: null, native: n, wasm: w,
    speciesDiverges: canonical(n.speciesBaseExtras) !== canonical(w.speciesBaseExtras),
    ownedDiverges: canonical(n.ownedNotes) !== canonical(w.ownedNotes),
  };
  if (process.env.QA16_PRINT_RISK === '1') console.log('QA16_RISK', JSON.stringify(globalThis.__qa16Risk));
  assert.ok(Array.isArray(n.speciesBaseExtras) && n.speciesBaseExtras.length === 1);
  assert.ok(Array.isArray(n.ownedNotes) && n.ownedNotes.length === 1);
  assert.equal(globalThis.__qa16Risk.speciesDiverges, false, 'native/wasm speciesBaseExtras diverge');
  assert.equal(globalThis.__qa16Risk.ownedDiverges, false, 'native/wasm ownedNotes diverge');
});

/* 直接桥调用：反向形状 */
for (const mode of ['native', 'wasm']) {
  test(`batch16 ${mode} 直接桥反向参数形状 → unsupported 且不抛`, () => {
    const list = rawResults[mode].negative;
    assert.ok(list.length >= 60, 'negative case count ' + list.length);
    const bad = list.filter((item) => item.threw !== undefined || canonical(item.result) !== canonical({ unsupported: true }));
    assert.deepEqual(bad, [], 'non-unsupported responses: ' + JSON.stringify(bad.slice(0, 8)));
  });
}
test('batch16 native/wasm 直接桥正向上限与可见性参数一致', () => {
  const n = rawResults.native.positive;
  const w = rawResults.wasm.positive;
  assert.deepStrictEqual(n, w, 'native/wasm raw positive results differ');
  assert.equal(n.rateDouble, 1.44);
  assert.equal(n.rateSingle, 0.72);
  assert.equal(n.rateUnknown, 0.05);
  assert.deepStrictEqual(n.rateNumberUnsupported, { unsupported: true });
  assert.equal(typeof n.admitted, 'boolean');
  assert.equal(n.visibleOmitted, n.visibleNull, 'qualifiedLineages 缺位与 null 必须等价');
  assert.equal(n.visibleOmitted, false, 'qualifiedLineages 缺位 + focus=mothers：done 视为已达成，不显示');
  assert.equal(n.visibleEmpty, true, '[] 表示空集合，不筛');
  assert.equal(n.visibleOther, true, '不匹配的 lineage 不筛掉');
  assert.deepStrictEqual(n.visibleInvalidFocus, { unsupported: true });
  assert.equal(n.visibleDefaultFocus, n.admitted, 'focus 缺省按 all');
  assert.deepStrictEqual(n.studPlansEmptySlots, []);
  assert.deepStrictEqual(n.plansEmpty, []);
  assert.deepStrictEqual(n.fallbackEmpty, []);
  assert.deepStrictEqual(n.importEmpty, []);
  const t = all.native['fixture/base-plan'].value;
  assert.equal(n.admitted, true);
  assert.equal(canonical(n.withPlanStudDefaultKey.studBase), canonical(t.studBase), 'raw withPlanStud 默认应保留 plan.studBase');
  assert.ok(String(n.withPlanStudDefaultKey.studKey).startsWith('swap:'));
});

/* 产物指纹与体积 */
test('batch16 双产物大小/sha256/时间与回执一致，wasm base64 超 4MiB 预缓存阈值', () => {
  const expected = {
    node: { size: 8194048, sha: '3615a6cc576540af450f2708fbb39481e23625d64806a26b33d74c968bb66a53' },
    wasm: { size: 5572723, sha: 'bd3911646ec9624e556e6cd1f17d86128278538c80bac950ae68bdee4659f459' },
  };
  const nodeBytes = readFileSync(NODE_PATH);
  const wasmBytes = readFileSync(WASM_PATH);
  assert.equal(nodeBytes.length, expected.node.size);
  assert.equal(wasmBytes.length, expected.wasm.size);
  assert.equal(createHash('sha256').update(nodeBytes).digest('hex'), expected.node.sha);
  assert.equal(createHash('sha256').update(wasmBytes).digest('hex'), expected.wasm.sha);
  const nodeStat = statSync(NODE_PATH);
  const wasmStat = statSync(WASM_PATH);
  assert.ok(nodeStat.mtimeMs > 0 && wasmStat.mtimeMs > 0);
  console.log('QA16_ARTIFACTS', JSON.stringify({
    node: { size: nodeBytes.length, mtime: nodeStat.mtime.toISOString() },
    wasm: { size: wasmBytes.length, mtime: wasmStat.mtime.toISOString(), base64Length: WASM_B64.length, over4MiB: WASM_B64.length > 4 * 1024 * 1024 },
  }));
  assert.ok(WASM_B64.length > 4 * 1024 * 1024, 'base64 体积应已超过 vite 4MiB 预缓存上限（已知风险）');
});

/* 风险探针结果输出（供报告引用） */
test('batch16 风险探针结果记录', () => {
  const risk = globalThis.__qa16Risk;
  console.log('QA16_RISK_RESULT', JSON.stringify(risk));
  assert.ok(risk && risk.native && risk.wasm);
});
