#!/usr/bin/env node
/**
 * T-20261222-04 · 蛋仓分页/分批读取二期本地基准（只读：内存 SQLite，不联网、不部署）。
 *
 * 夹具：2507（生产规模：本人 691、他人 listed available 64、总 2507）与 10,000 合成蛋；
 * meta 状态同 T-03 生产夹具（~273KB）。对比旧全量 GET 与二期 meta / 单页 limit=100 /
 * stock-sync?view=patch / stock-backfill?view=patch（含 691 入参批量 sync 诊断）的
 * Node 总耗时、D1(SQLite) 近似耗时、approxWorkerJsMs（总耗时-D1）、返回蛋行数、
 * parse/stringify 蛋对象数、响应字节。
 *
 * 注意：Node + 内存 SQLite 只作本地实现指示，**不是 workerd/线上 CPU 实测**；
 * 线上 10ms 预算由 lead 发布后查看 Cloudflare tail 的 cpuTime/outcome。
 */
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { unlinkSync, writeFileSync } from 'node:fs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const entry = `
import { performance } from 'node:perf_hooks';
import { handleEggMatching, handleEggMatchingEggs } from './functions/_lib/eggMatching.ts';
import { createGroupState, serializeEggStateMeta } from './functions/_lib/eggGroupState.ts';
import { emptyEggWorkflow } from './src/shared/eggWorkflow.ts';
import { createDemand } from './src/shared/eggMatching.ts';
import { asD1, openFullDb } from './functions/_lib/market/testing/sqliteD1.ts';

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const PROBE = 'egg-paged-bench-01';
const GROUP = 'g1';
const VIEWER = 'acc-seller';
const KEY = 'uid:100001';
const MEMBERS = ['acc-seller', 'acc-buyer', 'acc-other', 'acc-4', 'acc-5'];
const KEY_OF = {
  'acc-seller': 'uid:100001', 'acc-buyer': 'uid:200002', 'acc-other': 'uid:300003',
  'acc-4': 'uid:400004', 'acc-5': 'uid:500005', 'acc-outsider': 'uid:900009',
};

function eggOf(id, accountId, key, index, extras) {
  const base = {
    id,
    accountId,
    gameAccountKey: key,
    eggGameId: [3001, 3003, 3062, 3227, 3266][index % 5],
    nature: '平和',
    body: '大块头',
    voice: '婉转声',
    provenance: index % 4 === 0 ? 'external' : 'self-bred',
    confidence: 'manual',
    status: 'available',
    kind: 'ordinary',
    listed: false,
    location: 'bag',
    labelSource: index % 11 === 0 ? 'system' : 'manual',
    lastConfirmedAt: NOW - index * 1000,
    heightCm: 28.5 + (index % 20) / 10,
    weightGrams: 520 + (index % 300),
    itemConfId: 100001 + (index % 200),
    __eggProbe: PROBE,
  };
  if (index % 13 !== 0) base.obtainedAt = new Date(NOW - index * 60000).toISOString();
  if (index % 17 === 0 || index % 43 === 0) {
    base.parents = {
      mother: {
        id: 'mother-' + id, gameId: 3062, name: '小独角兽', nature: '固执', body: '大块头', voice: '+100',
        voiceDb: 100, heightPercent: 51.16, weightPercent: 98.21, academy: index % 34 === 0,
        nestName: '普通小窝', individualBonuses: [{ name: '生命', value: 9 }],
      },
      fathers: [{
        id: 'father-' + id, gameId: 3744, name: '火红尾', nature: '开朗', body: '大块头', voice: '+100',
        voiceDb: 98, heightPercent: 50, weightPercent: 98.13, nestName: '普通小窝',
      }],
      confirmed: true,
      stale: false,
    };
  }
  if (index % 43 === 0) base.location = 'home';
  if (index % 34 === 0) base.greenNest = true;
  if (index % 37 === 0) base.chuanwo = true;
  if (index % 53 === 0) base.listingOptOut = true;
  if (index % 61 === 0) base.autoListEligible = true;
  return Object.assign(base, extras || {});
}

function summaryEgg(id, accountId, key) {
  const egg = eggOf(id, accountId, key, 5, {});
  delete egg.__eggProbe;
  return egg;
}

function buildState(totalEggs) {
  const eggs = [];
  for (let i = 0; i < 691; i += 1) {
    const egg = eggOf('viewer-egg-' + i, VIEWER, KEY, i, {});
    if (i === 0) {
      egg.parents = {
        mother: { id: 'm0', gameId: 3062, name: '小独角兽', nature: '固执', body: '大块头', voice: '+100', academy: true },
        fathers: [{ id: 'f0', gameId: 3744, name: '火红尾', nature: '开朗', body: '大块头', voice: '+100' }],
        confirmed: true,
      };
      egg.greenNest = true;
      egg.chuanwo = true;
      egg.autoListEligible = true;
    }
    if (i === 1) egg.status = 'reserved';
    if (i === 2) egg.location = 'home';
    eggs.push(egg);
  }
  const otherAccounts = ['acc-buyer', 'acc-other', 'acc-4', 'acc-5'];
  const otherTotal = totalEggs - 5 - 691;
  let supplyLeft = 64;
  let seq = 1000;
  for (let local = 0; local < otherTotal; local += 1) {
    const accountId = otherAccounts[local % otherAccounts.length];
    const egg = eggOf(accountId + '-egg-' + local, accountId, KEY_OF[accountId], seq, {});
    if (supplyLeft > 0) {
      egg.listed = true;
      egg.status = 'available';
      supplyLeft -= 1;
    } else if (local % 5 === 0) {
      egg.status = 'reserved';
    } else if (local % 7 === 0) {
      egg.status = 'transferred';
    } else if (local % 11 === 0) {
      egg.location = 'home';
    }
    eggs.push(egg);
    seq += 1;
  }
  for (let i = 0; i < 5; i += 1) {
    eggs.push(eggOf('outsider-' + i, 'acc-outsider', KEY_OF['acc-outsider'], 2000 + i, {
      listed: true, status: 'available',
    }));
  }
  const demands = [];
  for (let i = 0; i < 300; i += 1) {
    const accountId = MEMBERS[i % MEMBERS.length];
    demands.push(createDemand({
      id: 'demand-' + i, groupId: GROUP, demanderAccountId: accountId,
      eggGameId: [3001, 3003, 3062, 3227][i % 4], natures: ['平和'],
      body: i % 3 === 0 ? '大块头' : '', voice: i % 4 === 0 ? '婉转声' : '', quantity: 1 + (i % 3),
    }));
  }
  const trades = [];
  for (let i = 0; i < 160; i += 1) {
    const supplier = MEMBERS[i % MEMBERS.length];
    const demander = MEMBERS[(i + 1) % MEMBERS.length];
    trades.push({
      id: 'trade-' + i, groupId: GROUP, demandId: 'demand-' + (i % 240),
      supplierAccountId: supplier, demanderAccountId: demander, initiatorAccountId: supplier,
      give: summaryEgg('give-' + i, supplier, KEY_OF[supplier]),
      receive: summaryEgg('receive-' + i, demander, KEY_OF[demander]),
      type: 'spot', status: i % 5 === 0 ? 'done' : 'proposed', placed: false,
      createdAt: NOW - i * 2000,
    });
  }
  const lines = [];
  const base = {
    ...emptyEggWorkflow(),
    demands,
    trades,
    lines,
    gifts: [],
    legacyHistory: [],
    chances: { [VIEWER]: { balance: 2, grantedTotal: 4, claimedTotal: 2 } },
    orders: { [JSON.stringify(VIEWER)]: ['viewer-egg-0'] },
    watermarks: {
      [JSON.stringify([VIEWER, KEY, 'bag'])]: NOW - 1000,
      [JSON.stringify([VIEWER, KEY, 'home'])]: NOW - 2000,
    },
  };
  for (let i = 0; i < 3000; i += 10) {
    for (let k = 0; k < 10; k += 1) {
      const n = i + k;
      const accountId = MEMBERS[n % MEMBERS.length];
      lines.push({
        id: 'line-' + n, accountId, eggGameId: [3001, 3003, 3062, 3227][n % 4],
        nature: '平和', body: '大块头', voice: '婉转声', gameAccountKey: KEY_OF[accountId],
        motherId: 'line-mother-' + n, fatherId: 'line-father-' + n,
        ...(n % 2 === 0 ? { greenParentId: 'line-father-' + n } : {}),
        natureChance: 0.25,
        parents: [
          { id: 'line-mother-' + n, gameId: 3062, name: '小独角兽', nature: '固执', body: '大块头', voice: '+100' },
          { id: 'line-father-' + n, gameId: 3744, name: '火红尾', nature: '开朗', body: '大块头', voice: '+100' },
        ],
      });
    }
    if (serializeEggStateMeta(base).length >= 273000) break;
  }
  return { ...base, eggs };
}

function insertMembers(db) {
  const s = db.prepare('INSERT OR IGNORE INTO mother_group_members (group_id, account_id, display_name, joined_at) VALUES (?, ?, ?, ?)');
  for (const id of MEMBERS) s.run(GROUP, id, '成员-' + id, NOW);
}

async function freshDb(totalEggs) {
  const db = openFullDb();
  insertMembers(db);
  const state = buildState(totalEggs);
  await createGroupState(asD1(db), { groupId: GROUP, state, now: NOW });
  return { db, state };
}

function observe(db) {
  const base = asD1(db);
  const observed = { d1: null, dataRows: 0, d1Ms: 0 };
  const mark = { active: 0, startedAt: 0 };
  const begin = () => {
    if (mark.active === 0) mark.startedAt = performance.now();
    mark.active += 1;
  };
  const finish = (startedAt) => {
    mark.active -= 1;
    if (mark.active === 0) observed.d1Ms += performance.now() - mark.startedAt;
    void startedAt;
  };
  const wrap = (stmt, sql) => ({
    bind(...params) { return wrap(stmt.bind(...params), sql); },
    async all() {
      begin();
      const started = performance.now();
      let r;
      try { r = await stmt.all(); } finally { finish(started); }
      if (Array.isArray(r.results)) observed.dataRows += r.results.filter((row) => row && typeof row === 'object' && 'data_json' in row && row.data_json != null).length;
      return r;
    },
    async first() {
      begin();
      const started = performance.now();
      let row;
      try { row = await stmt.first(); } finally { finish(started); }
      if (row && typeof row === 'object' && 'data_json' in row && row.data_json != null) observed.dataRows += 1;
      return row;
    },
    async run() {
      begin();
      const started = performance.now();
      try { return await stmt.run(); } finally { finish(started); }
    },
  });
  observed.d1 = {
    prepare(sql) { return wrap(base.prepare(sql), sql); },
    async batch(stmts) {
      begin();
      const started = performance.now();
      try { return await base.batch(stmts); } finally { finish(started); }
    },
  };
  return observed;
}

function hookJson() {
  const origParse = JSON.parse;
  const origStringify = JSON.stringify;
  const counts = { parsedEggs: 0, stringifiedEggs: 0 };
  const marker = '"__eggProbe":"' + PROBE + '"';
  JSON.parse = function (text, reviver) {
    if (typeof text === 'string' && text.includes(marker)) counts.parsedEggs += 1;
    return origParse.call(JSON, text, reviver);
  };
  JSON.stringify = function (value, replacer, space) {
    if (value && typeof value === 'object' && !Array.isArray(value)
        && typeof value.id === 'string' && typeof value.eggGameId === 'number'
        && typeof value.gameAccountKey === 'string' && typeof value.provenance === 'string'
        && typeof value.status === 'string') counts.stringifiedEggs += 1;
    return origStringify.call(JSON, value, replacer, space);
  };
  return () => {
    JSON.parse = origParse;
    JSON.stringify = origStringify;
    return counts;
  };
}

const syncAction = {
  type: 'stock-sync', gameAccountKey: KEY, capturedAt: NOW + 60000, complete: false, homeComplete: false,
  eggs: [
    {
      id: 'bench-sync-new', eggGameId: 3062, nature: '固执', body: '大块头', voice: '+100', location: 'bag',
      provenance: 'self-bred', labelSource: 'system', obtainedAt: new Date(NOW + 50000).toISOString(),
      heightCm: 33.2, weightGrams: 711, itemConfId: 100002,
    },
  ],
};
const backfillAction = {
  type: 'stock-backfill', gameAccountKey: KEY,
  eggs: [
    { id: 'viewer-egg-13', obtainedAt: new Date(NOW + 10000).toISOString() },
    { id: 'viewer-egg-26', obtainedAt: new Date(NOW + 20000).toISOString() },
    { id: 'viewer-egg-39', obtainedAt: new Date(NOW + 30000).toISOString() },
    { id: 'viewer-egg-2', obtainedAt: new Date(NOW + 40000).toISOString() },
    null,
  ],
};
const bulk691Action = {
  type: 'stock-sync', gameAccountKey: KEY, capturedAt: NOW + 120000, complete: false, homeComplete: false,
  eggs: Array.from({ length: 691 }, (_, index) => ({
    id: 'bench-bulk-' + index, eggGameId: 3062, nature: '固执', body: '大块头', voice: '+100', location: 'bag',
    provenance: 'self-bred', labelSource: 'system', obtainedAt: new Date(NOW + 100000 + index * 1000).toISOString(),
    heightCm: 33.2, weightGrams: 711, itemConfId: 100002,
  })),
};

/** 真实生产同步形状：客户端把本人该角色全部 691 颗蛋（含新 lastConfirmedAt）随 stock-sync 上传。 */
function resync691Action(state) {
  const capturedAt = NOW + 180000;
  return {
    type: 'stock-sync', gameAccountKey: KEY, capturedAt, complete: false, homeComplete: false,
    eggs: state.eggs
      .filter((egg) => egg.accountId === VIEWER && egg.gameAccountKey === KEY)
      .map((egg) => {
        const copy = { ...egg, lastConfirmedAt: capturedAt };
        delete copy.__eggProbe;
        return copy;
      }),
  };
}

function request(method, suffix, body) {
  return new Request('https://example.com/api/collection-groups/g1/egg-matching' + suffix, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
}

const envOf = (observed) => ({ DB: observed.d1 });
const cases = {
  'legacy-get': async (db, observed) => handleEggMatching(request('GET', ''), envOf(observed), null, VIEWER, GROUP, NOW),
  'meta': async (db, observed) => handleEggMatching(request('GET', '?view=meta'), envOf(observed), null, VIEWER, GROUP, NOW),
  'page-100': async (db, observed) => handleEggMatchingEggs(request('GET', '/eggs?version=0&limit=100'), envOf(observed), null, VIEWER, GROUP),
  'stock-sync-patch': async (db, observed) => handleEggMatching(request('POST', '?view=patch', { action: syncAction }), envOf(observed), null, VIEWER, GROUP, NOW + 60000),
  'stock-backfill-patch': async (db, observed) => handleEggMatching(request('POST', '?view=patch', { action: backfillAction }), envOf(observed), null, VIEWER, GROUP, NOW + 70000),
  'stock-sync-patch-bulk691': async (db, observed) => handleEggMatching(request('POST', '?view=patch', { action: bulk691Action }), envOf(observed), null, VIEWER, GROUP, NOW + 120000),
  'stock-sync-patch-resync691': async (db, observed, action) => handleEggMatching(request('POST', '?view=patch', { action }), envOf(observed), null, VIEWER, GROUP, NOW + 180000),
  'stock-sync-legacy-post': async (db, observed) => handleEggMatching(request('POST', '', { action: syncAction }), envOf(observed), null, VIEWER, GROUP, NOW + 60000),
};

const rounds = Number(process.env.BENCH_ROUNDS || 3);
const fixtures = (process.env.BENCH_FIXTURES || '2507,10000').split(',').map(Number).filter((n) => n > 0);
const selectedCases = (process.env.BENCH_CASES || '').split(',').filter(Boolean);
const caseNames = selectedCases.length ? Object.keys(cases).filter((name) => selectedCases.includes(name)) : Object.keys(cases);
const report = [];

for (const totalEggs of fixtures) {
  const results = {};
  for (const name of caseNames) {
    const preparedAction = name === 'stock-sync-patch-resync691' ? resync691Action(buildState(totalEggs)) : null;
    const times = [];
    const d1Times = [];
    const jsTimes = [];
    let lastCounts = null;
    let lastRows = 0;
    let lastBytes = 0;
    let breakdown = null;
    for (let round = 0; round < rounds; round += 1) {
      const { db } = await freshDb(totalEggs);
      const observed = observe(db);
      const restore = hookJson();
      try {
        observed.dataRows = 0;
        observed.d1Ms = 0;
        const started = performance.now();
        const res = await cases[name](db, observed, preparedAction);
        const ms = performance.now() - started;
        if (res.status !== 200) throw new Error(name + ' status ' + res.status);
        const text = await res.text();
        const counts = restore();
        times.push(ms);
        lastCounts = counts;
        lastRows = observed.dataRows;
        lastBytes = new TextEncoder().encode(text).byteLength;
        if (name === 'stock-sync-patch') {
          const parsed = origParseSafe(text);
          breakdown = {
            version: parsed.version,
            eggsInState: parsed.state && parsed.state.eggs ? parsed.state.eggs.length : null,
            changed: parsed.eggChanges
              ? parsed.eggChanges.upserted.length + (parsed.eggChanges.patched ? parsed.eggChanges.patched.length : 0)
              : null,
            upsertedEggs: parsed.eggChanges ? parsed.eggChanges.upserted.length : null,
            patchedEggs: parsed.eggChanges && parsed.eggChanges.patched ? parsed.eggChanges.patched.length : 0,
            appendedKeys: parsed.eggChanges ? parsed.eggChanges.appended.length : null,
          };
        }
        if (name === 'stock-sync-patch-resync691') {
          const parsed = origParseSafe(text);
          breakdown = {
            eggsInState: parsed.state && parsed.state.eggs ? parsed.state.eggs.length : null,
            upsertedEggs: parsed.eggChanges ? parsed.eggChanges.upserted.length : null,
            patchedEggs: parsed.eggChanges && parsed.eggChanges.patched ? parsed.eggChanges.patched.length : 0,
            appendedKeys: parsed.eggChanges ? parsed.eggChanges.appended.length : null,
          };
        }
        d1Times.push(observed.d1Ms);
        jsTimes.push(Math.max(0, ms - observed.d1Ms));
      } finally {
        try { restore(); } catch {}
        db.close();
      }
    }
    times.sort((a, b) => a - b);
    d1Times.sort((a, b) => a - b);
    jsTimes.sort((a, b) => a - b);
    const pick = (arr) => arr[Math.floor(arr.length / 2)];
    results[name] = {
      responseBytes: lastBytes,
      medianTotalNodeMs: Number(pick(times).toFixed(2)),
      medianD1SqliteMs: Number(pick(d1Times).toFixed(2)),
      approxWorkerJsMs: Number(pick(jsTimes).toFixed(2)),
      runsMs: times.map((v) => Number(v.toFixed(2))),
      parsedEggJsons: lastCounts.parsedEggs,
      stringifiedEggObjects: lastCounts.stringifiedEggs,
      dbRowsWithDataJson: lastRows,
      ...(breakdown || {}),
    };
  }
  const fixture = buildState(totalEggs);
  report.push({
    fixture: {
      totalEggs: fixture.eggs.length,
      viewerEggs: 691,
      otherListedAvailable: 64,
      otherListedAvailableVisible: 64,
      visibleEggs: 691 + 64,
      metaBytes: serializeEggStateMeta(fixture).length,
    },
    results,
  });
}

function origParseSafe(text) { try { return JSON.parse(text); } catch { return {}; } }

console.log(JSON.stringify({
  note: 'Node + in-memory SQLite local indicator only; NOT workerd/production CPU. Online 10ms must be verified by lead tail after deployment.',
  rounds,
  fixtures: report,
}, null, 2));
`;

const result = await build({
  stdin: {
    contents: entry,
    resolveDir: root,
    sourcefile: 'bench-egg-paged-entry.mjs',
    loader: 'js',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  write: false,
  logLevel: 'silent',
});
const code = result.outputFiles[0].text;
const tempFile = path.join(
  root, 'functions', '_lib', 'market', 'testing',
  `.egg-paged-bench-tmp-${process.pid}-${Date.now().toString(36)}.mjs`,
);
try {
  writeFileSync(tempFile, code, 'utf8');
  await import(pathToFileURL(tempFile).href);
} finally {
  try { unlinkSync(tempFile); } catch {}
}
