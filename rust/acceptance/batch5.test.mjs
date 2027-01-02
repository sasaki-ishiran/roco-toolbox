import { frozen } from './frozen-suites.mjs';
/**
 * 第五批先红验收 + 桥契约定义（T-20261230-16 / D7 独立验收）。
 *
 * 机制沿用 rust/acceptance/batch4.test.mjs：Vite 插件替换 invoke 为
 * `__qaValue(op, real(op, args))`；ROCO_TS_ORACLE=1 取 TS 基准；wasm 模式注入
 * rust/bridge/dist/roco.wasm 的 base64；native/wasm 双桥断言 `ts[op].seen===0`、
 * `seen>0`、与 TS oracle deepEqual，并用第 0 组空结果回放到第 1 组输入做反向断言。
 *
 * 本批专门覆盖 Map / 回调参数的复杂入口：TS 调用端负责把 Map 序列化为 pairs、
 * 把回调预计算为映射表传给 invoke；返回后按 TS 语义还原 Map 键序、对象引用与排序。
 * 参数均为 JSON 数组，调用端 `invoke(op, args)`；`tsArgs` 仅用于 TS oracle 把契约
 * 参数还原为 TS 原生入参（Map / 回调），Rust 侧直接反序列化契约 JSON。
 *
 * 精确桥契约表（实现方唯一真相源）：
 * | op | TS 入口 | Rust 实现 | 参数 JSON 形状 | 返回 JSON 形状 | 调用端还原职责 |
 * | FindMotherGapFill | src/domain/gapFill.ts:46 findMotherGapFill | rust/roco-domain/src/gap_fill.rs:99 find_mother_gap_fill | [eggGameId:number, suggestions:Array<[string,MotherNestAccount]>, accounts:string[]] | GapFill={self:GapRoute|null,transfer:GapRoute|null,helpChance:number|null} | 调用端 `new Map(suggestions)` 传入 TS；Rust 返回纯 JSON，GapRoute 可选 sourceAccount/academyParent 省略等价于 undefined |
 * | FindStudGapFill | src/domain/gapFill.ts:156 findStudGapFill | rust/roco-domain/src/gap_fill.rs:256 find_stud_gap_fill | [cell:{groupId:number,natureName:string,grade:string}, plans:NestPlan[], accounts:string[]] | GapFill | 纯 JSON；NestPlan 全字段以 camelCase 传入，GapRoute 可选字段省略等价于 undefined |
 * | PendingMothersForStuds | src/domain/pendingMothers.ts:49 pendingMothersForStuds | rust/roco-domain/src/pending_mothers.rs:43 pending_mothers_for_studs | [input:{studGameIds:(number|null)[],studVoiceDbs:(number|null)[],studNatures:(string|null)[],targetVoiceDb:number|null,targetBody:string,currentAccount:string,currentPets:OwnedPet[],allPets:OwnedPet[],species:SpeciesEntry[]}] | PendingMother[]={pet:OwnedPet,eggGameId:number,groupIds:number[],targets:string[]}[] | 调用端把 `species` 数组还原为 `speciesByGameId=new Map(species.map(s=>[s.gameId,s]))`；Rust 自建同类索引；返回 pet 为原 OwnedPet 字段拷贝，调用端如需对象同一性应按 captureId 回绑原数组引用 |
 * | BuildCollectionPlanCards | src/domain/collectionPlan.ts:63 buildCollectionPlanCards | rust/roco-domain/src/collection_plan.rs:206 build_collection_plan_cards | [input:{planKeys:string[],motherGroups:CollectionPlanMotherGroup[],naturesByEgg:Array<[number,string[]]>,demands:EggDemand[],trades:WorkflowTrade[],members:CollectionPlanMember[],viewerAccountId:string}] | CollectionPlanCard[] | 调用端 `new Map(naturesByEgg)` 传入；Rust 按 eggGameId 查表不依赖 Map 键序，每个 key 的 string[] 保持输入顺序；返回卡片排序按 status rank→number→name，调用端如需 localeCompare 口径须按 number/name 重排（向量用 ASCII/数字避免分歧） |
 * | IsQualifiedMother | src/domain/motherCriteria.ts:92 isQualifiedMother | rust/roco-domain/src/mother_criteria.rs:71 is_qualified_mother | [pet:OwnedPet,criteria:MotherCriteria,naturesByGameId:Record<string,string[]>,onlyMother:boolean] | boolean | 调用端以 `(gameId)=>naturesByGameId[String(gameId)]??[]` 替代回调 `naturesOf(gameId)`；Rust 用捕获映射闭包；数值键统一为十进制字符串键 |
 * | IsChainCollected | src/domain/motherCriteria.ts:114 isChainCollected | rust/roco-domain/src/mother_criteria.rs:112 is_chain_collected | [group:{memberIndexes:number[],...},owned:OwnedPet[],criteria:MotherCriteria,naturesByGameId:Record<string,string[]>,onlyMother:boolean] | boolean | 同上回调映射约定；`owned[index]` 越界按 TS undefined 与 Rust None 同等跳过 |
 * | DescribeCoverageCells | src/domain/coverageDetail.ts:82 describeCoverageCells | rust/roco-domain/src/coverage_detail.rs:87 describe_coverage_cells | [input:{cells:Array<{groupId:number,natureId:number,natureName:string,grade:string,state:string,owner?:string,matched:OwnedPet[]}>,species:SpeciesEntry[],owned:OwnedPet[],mode:'single'|'medal'|'perfect'}] | CoverageCellDetail[] | 纯 JSON；`matched` 必传（Rust Vec 无 default），可提供空数组；PetRef.isShiny/isColorful 仅真值时带键（0101 上游口径）；mother/academyParent/partner 省略等价于 undefined |
 * | BuildStudCoverage | src/domain/studSharing.ts:69 buildStudCoverage | rust/roco-domain/src/stud_sharing.rs:213 build_stud_coverage | [input:{target:{kind:'stud',mode:string,catalogVersion:string,slots:StudTargetSlot[]},targetRevision:number,catalogVersion:string,members:CollectionGroupMember[]}] | StudSlotRow[] | 纯 JSON；成员 accountKeys 与 Holder.accountKeys 均按输入顺序保留；Rust 对账号名排序按 Unicode 码点，TS 用 localeCompare，向量用 ASCII 账号名避免分歧 |
 * | SelectStudSharingViews | src/domain/studSharing.ts:155 selectStudSharingViews | rust/roco-domain/src/stud_sharing.rs:301 select_stud_sharing_views | [rows:StudSlotRow[],viewerAccountId:string,comparableMemberIds:string[]] | {missingForMe:StudSlotRow[]|null,mineForOthers:StudSlotRow[]|null,all:StudSlotRow[]} | 纯 JSON；不可比时两视图为 JSON null；所有行按原 rows 顺序返回，调用端如需对象同一性按 row.key 回绑 |
 * | BuildDemandPlacements | src/domain/demandPlacement.ts:432 buildDemandPlacements | rust/roco-domain/src/demand_placement.rs:651 build_demand_placements | [input:{demands:DemandPlacementDemand[],snapshots:AccountSnapshot[],species:SpeciesEntry[],nestCount?:number,natureOverrides?:Record<string,string[]>}] | DemandPlacementResult={accounts:DemandPlacementAccount[],unassigned:DemandPlacementSkip[],totalDemands:number,placedCount:number} | 纯 JSON；DemandPlacementDemand 为 DemandCriteria 扁平字段 + groupId/demanderAccountId/claimedAt 等；natureOverrides 为数值蛋 species gameId 的字符串键→性格数组；返回 mother/father.pet 为字段拷贝，调用端如需对象同一性应按 captureId 回绑原 pets 引用 |
 *
 * 剔除（无法无损 JSON 对齐或语义不等价）：
 * - src/domain/studCandidates.ts:72 buildStudCandidates、src/domain/studMatrix.ts:115 buildStudMatrix：
 *   末位排序使用 localeCompare（随运行环境本地化，Rust 统一 Unicode 码点），且 StudCandidate.isShiny
 *   TS 可选/Rust 恒布尔；待契约层明确排序口径后再接入。
 * - src/domain/demandPlacement.ts:648 studPlacementOptions：
 *   依赖 `placement.demand !== demand` 的对象身份比较，跨 JSON 桥无法无损还原引用身份。
 * - src/domain/studResource.ts:66 buildStudResource / :208 diffStudResources：
 *   输入为 ParsedAccountSnapshot 与 StudResourceError 抛错语义，需先定义错误联合契约。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { test } from 'node:test';


const bridgeReplacement =
  'const real=resolveBridge(); export const invoke=real && ((op,args)=>globalThis.__qaValue(op,real(op,args)));';

const normalize = (value) => JSON.parse(JSON.stringify(value === undefined ? null : value));

const pet = (over = {}) => ({
  name: '精灵A',
  nature: '固执',
  voiceDb: 100,
  medalBody: '大块头',
  weightPercent: 99,
  heightPercent: 100,
  isShiny: false,
  account: '账号A',
  captureId: 'cap_1',
  ...over,
});

const nestPet = (over = {}) => ({
  key: '账号A#1',
  gameId: 100,
  name: '精灵A',
  account: '账号A',
  gender: '母',
  nature: '固执',
  voiceDb: 100,
  medalBody: '大块头',
  box: '盒子1',
  ...over,
});

const species = [
  { key: 'egg-a', gameId: 100, name: '火花', number: '001', eggGroups: [2], maleCapable: true, eggGameId: 100 },
  { key: 'form-a', gameId: 101, name: '火神', number: '002', eggGroups: [2], maleCapable: true, eggGameId: 100 },
  { key: 'egg-b', gameId: 200, name: '雪绒鸟', number: '003', eggGroups: [2], maleCapable: true, eggGameId: 200 },
];

const nestPlan = (pairing) => ({
  account: '账号A',
  pairings: pairing ? [pairing] : [],
  blockedLinks: [],
  slots: [],
  nestsUsed: 0,
  nestsTotal: 11,
  clusters: [],
  unfilled: [],
  delegated: [],
  alternatives: [],
});

const studPairing = () => ({
  tier: 'academy',
  groupIds: [2],
  natureName: '固执',
  grade: '大婉',
  account: '账号A',
  father: nestPet({ key: '账号A#2', gender: '公', box: '盒子2' }),
  mother: nestPet({ key: '账号A#1', gender: '母', box: '盒子1' }),
  academyParent: null,
  partner: nestPet({ key: '账号A#3', gender: '公', box: '盒子3' }),
  natureChance: 1,
  expectedValue: 0.5,
  distance: 0,
  fatherPosition: { x: 0, y: 0 },
  motherPosition: { x: 8, y: 0 },
  expected: { species: '火花', nature: '固执', body: '大块头', voice: '+100' },
});

// 每个向量组第 0 组为空输入（空结果），第 1 组为有数据场景。
const vectors = {
  FindMotherGapFill: [
    [100, [], []],
    [100, [['账号A', {
      gapCount: 1,
      pairings: [{
        account: '账号A',
        grade: '大婉',
        eggGameId: 100,
        eggName: '火花',
        groupIds: [2],
        recommendedNatures: ['固执'],
        mother: nestPet({ key: '账号A#1', gender: '母', box: '盒子1' }),
        father: nestPet({ key: '账号A#2', gender: '公', box: '盒子2' }),
        natureChance: 1,
        femaleChance: 0.5,
        motherGain: 0.5,
        studGain: 0,
        expectedValue: 0.5,
        sameSpecies: false,
        nestsNeeded: 1,
      }],
      tasks: [],
      helps: [],
      lowPairings: [],
      noRoomPairings: [],
      nestsUsed: 0,
    }]], ['账号A']],
  ],
  FindStudGapFill: [
    [{ groupId: 2, natureName: '固执', grade: '大婉' }, [], []],
    [{ groupId: 2, natureName: '固执', grade: '大婉' }, [nestPlan(studPairing())], ['账号A']],
  ],
  PendingMothersForStuds: [
    [{
      studGameIds: [],
      studVoiceDbs: [],
      studNatures: [],
      targetVoiceDb: null,
      targetBody: '',
      currentAccount: '账号A',
      currentPets: [],
      allPets: [],
      species: [],
    }],
    [{
      studGameIds: [101],
      studVoiceDbs: [100],
      studNatures: ['固执'],
      targetVoiceDb: 100,
      targetBody: '大块头',
      currentAccount: '账号A',
      currentPets: [
        pet({ gameId: 100, gender: '母', nature: '固执', captureId: 'cap_m1' }),
        pet({ gameId: 200, gender: '母', nature: '固执', captureId: 'cap_m2', account: '账号B' }),
      ],
      allPets: [
        pet({ gameId: 100, gender: '母', nature: '固执', captureId: 'cap_m1' }),
        pet({ gameId: 200, gender: '母', nature: '固执', captureId: 'cap_m2', account: '账号B' }),
      ],
      species,
    }],
  ],
  BuildCollectionPlanCards: [
    [{
      planKeys: [],
      motherGroups: [],
      naturesByEgg: [],
      demands: [],
      trades: [],
      members: [],
      viewerAccountId: '账号A',
    }],
    [{
      planKeys: ['100'],
      motherGroups: [{ chainKey: '100', eggGameId: 100, formLabel: '火花', number: '001', eggGroups: [2] }],
      naturesByEgg: [[100, ['固执']]],
      demands: [],
      trades: [],
      members: [{ accountId: '账号A', displayName: '账号A' }],
      viewerAccountId: '账号A',
    }],
  ],
  IsQualifiedMother: [
    [pet({ gender: '母' }), { voices: ['+100'], bodies: ['大块头'], recommendedNatures: true }, {}, true],
    [pet({ gender: '母', gameId: 100 }), { voices: ['+100'], bodies: ['大块头'], recommendedNatures: true }, { '100': ['固执', '勇敢'] }, true],
  ],
  IsChainCollected: [
    [{ memberIndexes: [] }, [], { voices: ['+100'], bodies: ['大块头'] }, {}, true],
    [
      { memberIndexes: [0, 1] },
      [pet({ gender: '公', captureId: 'cap_1' }), pet({ gender: '母', gameId: 100, captureId: 'cap_2' })],
      { voices: ['+100'], bodies: ['大块头'], recommendedNatures: true },
      { '100': ['固执'] },
      true,
    ],
  ],
  DescribeCoverageCells: [
    [{ cells: [], species, owned: [], mode: 'perfect' }],
    [{
      cells: [{
        groupId: 2,
        natureId: 1,
        natureName: '固执',
        grade: '大婉',
        state: 'covered',
        owner: '账号A',
        matched: [pet({ gameId: 101, gender: '公', nature: '固执', boxGroup: '盒子1', slotOrder: 3 })],
      }],
      species,
      owned: [pet({ gameId: 101, gender: '公', nature: '固执', boxGroup: '盒子1', slotOrder: 3 })],
      mode: 'perfect',
    }],
  ],
  BuildStudCoverage: [
    [{
      target: { kind: 'stud', mode: 'perfect', catalogVersion: 'v1', slots: [] },
      targetRevision: 1,
      catalogVersion: 'v1',
      members: [],
    }],
    [{
      target: {
        kind: 'stud',
        mode: 'perfect',
        catalogVersion: 'v1',
        slots: [{ groupId: 2, natureId: 1, natureName: '固执', grade: '大婉' }],
      },
      targetRevision: 1,
      catalogVersion: 'v1',
      members: [{ accountId: '账号A', accountKeys: ['uid:11'], targetRevision: 1, catalogVersion: 'v1' }],
    }],
  ],
  SelectStudSharingViews: [
    [[], '账号A', []],
    [
      [{
        key: '2|1|大婉',
        groupId: 2,
        natureId: 1,
        natureName: '固执',
        grade: '大婉',
        holders: [{ accountId: '账号A', accountKeys: ['uid:11'] }],
        breedableHolders: [],
        missingMemberIds: ['uid:22'],
        unknownMemberIds: [],
      }],
      '账号A',
      ['账号A', '账号B'],
    ],
  ],
  BuildDemandPlacements: [
    [{ demands: [], snapshots: [], species, nestCount: 11 }],
    [{
      demands: [{
        groupId: 'g1',
        demanderAccountId: 'm1',
        eggGameId: 100,
        nature: '固执',
        gender: '母',
        body: '大块头',
        voice: '+100',
        claimedAt: 1,
      }],
      snapshots: [{
        accountName: '账号A',
        gameId: 11,
        accountKey: 'uid:11',
        exportedAt: '2026-10-30T00:00:00.000Z',
        importedAt: '2026-10-30T00:00:00.000Z',
        pets: [
          pet({ gameId: 100, gender: '母', nature: '固执', captureId: 'cap_mother' }),
          pet({ gameId: 200, gender: '公', nature: '固执', captureId: 'cap_father' }),
        ],
        eggs: [],
      }],
      species,
      nestCount: 11,
    }],
  ],
};

const modules = {
  FindMotherGapFill: 'gapFill',
  FindStudGapFill: 'gapFill',
  PendingMothersForStuds: 'pendingMothers',
  BuildCollectionPlanCards: 'collectionPlan',
  IsQualifiedMother: 'motherCriteria',
  IsChainCollected: 'motherCriteria',
  DescribeCoverageCells: 'coverageDetail',
  BuildStudCoverage: 'studSharing',
  SelectStudSharingViews: 'studSharing',
  BuildDemandPlacements: 'demandPlacement',
};

// PascalCase op 名 → TS 导出函数名。
const tsFn = {
  FindMotherGapFill: 'findMotherGapFill',
  FindStudGapFill: 'findStudGapFill',
  PendingMothersForStuds: 'pendingMothersForStuds',
  BuildCollectionPlanCards: 'buildCollectionPlanCards',
  IsQualifiedMother: 'isQualifiedMother',
  IsChainCollected: 'isChainCollected',
  DescribeCoverageCells: 'describeCoverageCells',
  BuildStudCoverage: 'buildStudCoverage',
  SelectStudSharingViews: 'selectStudSharingViews',
  BuildDemandPlacements: 'buildDemandPlacements',
};

// 把契约 JSON 参数还原为 TS 原生入参（Map / 回调），仅用于 TS oracle。
const tsArgs = {
  FindMotherGapFill: (args) => [args[0], new Map(args[1]), args[2]],
  PendingMothersForStuds: (args) => [{
    ...args[0],
    speciesByGameId: new Map(args[0].species.map((entry) => [entry.gameId, entry])),
  }],
  BuildCollectionPlanCards: (args) => [{
    ...args[0],
    naturesByEgg: new Map(args[0].naturesByEgg),
  }],
  IsQualifiedMother: (args) => [
    args[0],
    args[1],
    (gameId) => args[2][String(gameId)] ?? [],
    args[3],
  ],
  IsChainCollected: (args) => [
    args[0],
    args[1],
    args[2],
    (gameId) => args[3][String(gameId)] ?? [],
    args[4],
  ],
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
      name: 'bridge-result-probe-batch5',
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
      const adapt = tsArgs[op] ?? ((args) => args);
      const runs = inputs.map((args, i) => {
        globalThis.__qaValue = (name, value) => {
          if (name === op) {
            if (i === 0) empty = structuredClone(value);
            if (i === 1) seen++;
          }
          return value;
        };
        try { return normalize(api[tsFn[op]](...adapt(args))); }
        catch (e) { return { __error: String(e && e.message || e) }; }
      });
      // Replay the actual empty Rust result on populated input: a call followed
      // by recomputation in TS would still return the populated result.
      globalThis.__qaValue = (name, value) =>
        name === op && empty !== undefined ? structuredClone(empty) : value;
      let probe;
      try { probe = normalize(api[tsFn[op]](...adapt(inputs[1]))); }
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

const ts = frozen('batch5');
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
