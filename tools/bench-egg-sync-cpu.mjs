#!/usr/bin/env node
/**
 * T-20261222-03 · egg-matching CPU 优化本地基准（只读：内存 SQLite，不联网、不部署）。
 *
 * 对比旧全量路径（loadGroupState/applyEggAction/planGroupStateSave）与优化后的真实路由：
 * - GET 生产规模可见集 755（本人 691 + 他人 listed available 64）
 * - stock-sync / stock-backfill 只加载 actor+角色行
 *
 * 注意：Node + 内存 SQLite 的数字只作实现指示，不是 workerd/线上 CPU 实测；
 * 线上 10ms 预算必须由 lead 发版后查看 Cloudflare tail 的 cpuTime/outcome。
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { unlinkSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const entry = `
import { performance } from 'node:perf_hooks';
import { handleEggMatching } from './functions/_lib/eggMatching.ts';
import { createGroupState, loadGroupState, planGroupStateSave, serializeEggStateMeta } from './functions/_lib/eggGroupState.ts';
import { readReminderStatus } from './functions/_lib/eggReminders.ts';
import { readPatrolStatus } from './functions/_lib/eggPatrolStore.ts';
import { applyEggAction, emptyEggWorkflow } from './src/shared/eggWorkflow.ts';
import { createDemand } from './src/shared/eggMatching.ts';
import { asD1, openFullDb } from './functions/_lib/market/testing/sqliteD1.ts';

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const PROBE = 'egg-cpu-bench-01';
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

function buildState() {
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
  const otherCounts = [['acc-buyer', 600], ['acc-other', 600], ['acc-4', 400], ['acc-5', 211]];
  let supplyLeft = 64;
  let seq = 1000;
  for (const pair of otherCounts) {
    const accountId = pair[0];
    const count = pair[1];
    for (let local = 0; local < count; local += 1) {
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

async function freshDb() {
  const db = openFullDb();
  insertMembers(db);
  const state = buildState();
  await createGroupState(asD1(db), { groupId: GROUP, state, now: NOW });
  return { db, state };
}

function membersOf(db) {
  return new Set(db.prepare('SELECT account_id FROM mother_group_members WHERE group_id = ?').all(GROUP).map((r) => r.account_id));
}

function legacyVisible(state, accountId, members) {
  return {
    ...state,
    demands: state.demands.filter((d) => members.has(d.demanderAccountId)),
    legacyHistory: (state.legacyHistory || []).filter((row) => [row.demanderAccountId, row.supplierAccountId].includes(accountId)),
    lines: (state.lines || []).filter((l) => members.has(l.accountId)),
    eggs: state.eggs.filter((e) => e.accountId === accountId || (members.has(e.accountId) && e.listed && e.status === 'available')),
    trades: state.trades.filter((t) => [t.demanderAccountId, t.supplierAccountId].includes(accountId)),
    gifts: (state.gifts || []).filter((g) => members.has(g.giverAccountId) && (g.giverAccountId === accountId || g.claimerAccountId === accountId || g.status === 'open')).sort((a, b) => b.createdAt - a.createdAt).slice(0, 60),
    chances: { [accountId]: state.chances && state.chances[accountId] ? state.chances[accountId] : { balance: 0, grantedTotal: 0, claimedTotal: 0 } },
    orders: { [JSON.stringify(accountId)]: state.orders[JSON.stringify(accountId)] || [] },
    watermarks: Object.fromEntries(Object.entries(state.watermarks).filter(([key]) => {
      try { return JSON.parse(key)[0] === accountId; } catch { return false; }
    })),
  };
}

function observe(db) {
  const base = asD1(db);
  const observed = { d1: null, dataRows: 0, d1Ms: 0 };
  const wrap = (stmt, sql) => ({
    bind(...params) { return wrap(stmt.bind(...params), sql); },
    async all() {
      const started = performance.now();
      let r;
      try { r = await stmt.all(); } finally { observed.d1Ms += performance.now() - started; }
      if (Array.isArray(r.results)) observed.dataRows += r.results.filter((row) => row && typeof row === 'object' && 'data_json' in row).length;
      return r;
    },
    async first() {
      const started = performance.now();
      let row;
      try { row = await stmt.first(); } finally { observed.d1Ms += performance.now() - started; }
      if (row && typeof row === 'object' && 'data_json' in row) observed.dataRows += 1;
      return row;
    },
    async run() {
      const started = performance.now();
      try { return await stmt.run(); } finally { observed.d1Ms += performance.now() - started; }
    },
  });
  observed.d1 = {
    prepare(sql) { return wrap(base.prepare(sql), sql); },
    async batch(stmts) {
      const started = performance.now();
      try { return await base.batch(stmts); } finally { observed.d1Ms += performance.now() - started; }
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

async function timed(fn) {
  const started = performance.now();
  await fn();
  return performance.now() - started;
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

function request(method, body) {
  return new Request('https://example.com/api/collection-groups/g1/egg-matching', {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
}

const cases = {
  'legacy-get': async (db, observed) => {
    const d1 = observed.d1;
    const record = await loadGroupState(d1, GROUP);
    if (!record) throw new Error('missing state');
    const members = membersOf(db);
    const state = legacyVisible(record.state, VIEWER, members);
    const patrol = await readPatrolStatus(d1, GROUP, VIEWER, NOW);
    const reminders = await readReminderStatus(d1, GROUP, state);
    JSON.stringify({ ok: true, version: record.version, state: { ...state, patrol, reminders } });
  },
  'route-get': async (db, observed) => {
    const res = await handleEggMatching(request('GET'), { DB: observed.d1 }, null, VIEWER, GROUP, NOW);
    if (res.status !== 200) throw new Error('route-get status ' + res.status);
  },
  'legacy-stock-sync': async (db, observed) => {
    const d1 = observed.d1;
    const record = await loadGroupState(d1, GROUP);
    if (!record) throw new Error('missing state');
    const next = applyEggAction(record.state, GROUP, VIEWER, syncAction, NOW + 60000);
    if (next === record.state) throw new Error('unexpected no-op');
    const plan = planGroupStateSave(d1, {
      groupId: GROUP, expectedVersion: record.version, previousSnapshots: record.eggSnapshots,
      nextState: next, now: NOW + 60000,
    });
    await d1.batch(plan.statements);
  },
  'route-stock-sync': async (db, observed) => {
    const res = await handleEggMatching(request('POST', { action: syncAction }), { DB: observed.d1 }, null, VIEWER, GROUP, NOW + 60000);
    if (res.status !== 200) throw new Error('route-stock-sync status ' + res.status);
  },
  'legacy-stock-backfill': async (db, observed) => {
    const d1 = observed.d1;
    const record = await loadGroupState(d1, GROUP);
    if (!record) throw new Error('missing state');
    const next = applyEggAction(record.state, GROUP, VIEWER, backfillAction, NOW + 70000);
    if (next === record.state) throw new Error('unexpected no-op');
    const plan = planGroupStateSave(d1, {
      groupId: GROUP, expectedVersion: record.version, previousSnapshots: record.eggSnapshots,
      nextState: next, now: NOW + 70000,
    });
    await d1.batch(plan.statements);
  },
  'route-stock-backfill': async (db, observed) => {
    const res = await handleEggMatching(request('POST', { action: backfillAction }), { DB: observed.d1 }, null, VIEWER, GROUP, NOW + 70000);
    if (res.status !== 200) throw new Error('route-stock-backfill status ' + res.status);
  },
};

const rounds = Number(process.env.BENCH_ROUNDS || 3);
// 可选暖机重复诊断：BENCH_PROFILE_GET_REPEATS=200 在同一份内存库重复跑 GET 看均摊 JS 耗时。
if (process.env.BENCH_PROFILE_GET_REPEATS) {
  const repeats = Number(process.env.BENCH_PROFILE_GET_REPEATS);
  const { db } = await freshDb();
  const observed = observe(db);
  let totalMs = 0;
  for (let index = 0; index < repeats; index += 1) {
    const started = performance.now();
    await cases['route-get'](db, observed);
    totalMs += performance.now() - started;
  }
  console.log(JSON.stringify({ repeats, totalMs: Number(totalMs.toFixed(2)), avgMs: Number((totalMs / repeats).toFixed(3)), d1Ms: Number(observed.d1Ms.toFixed(2)), dataRows: observed.dataRows }));
  db.close();
  process.exit(0);
}
const results = {};
for (const name of Object.keys(cases)) {
  const times = [];
  const d1Times = [];
  const jsTimes = [];
  let lastCounts = null;
  let lastRows = 0;
  for (let round = 0; round < rounds; round += 1) {
    const { db } = await freshDb();
    const observed = observe(db);
    const restore = hookJson();
    try {
      const ms = await timed(() => cases[name](db, observed));
      const counts = restore();
      times.push(ms);
      lastCounts = counts;
      lastRows = observed.dataRows;
      d1Times.push(observed.d1Ms);
      jsTimes.push(Math.max(0, ms - observed.d1Ms));
    } finally {
      // In case timed() threw before restore().
      try { restore(); } catch {}
      db.close();
    }
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  d1Times.sort((a, b) => a - b);
  const medianD1 = d1Times[Math.floor(d1Times.length / 2)];
  jsTimes.sort((a, b) => a - b);
  // D1 wait time is not billed as Worker CPU in Cloudflare; this rough split is only a
  // local indicator (Node native SQLite executes synchronously in this process).
  const approxWorkerJsMs = jsTimes[Math.floor(jsTimes.length / 2)];
  results[name] = {
    medianTotalNodeMs: Number(median.toFixed(2)),
    medianD1SqliteMs: Number(medianD1.toFixed(2)),
    approxWorkerJsMs: Number(approxWorkerJsMs.toFixed(2)),
    runsMs: times.map((v) => Number(v.toFixed(2))),
    parsedEggJsons: lastCounts.parsedEggs,
    stringifiedEggObjects: lastCounts.stringifiedEggs,
    eggDataRowsReturnedByD1: lastRows,
  };
}

const state = buildState();
console.log(JSON.stringify({
  note: 'Node + in-memory SQLite local indicator only; not production/workerd CPU. Online 10ms must be verified by lead tail after deployment.',
  fixture: {
    validEggs: state.eggs.length,
    viewerEggs: 691,
    otherListedAvailable: 64,
    metaBytes: serializeEggStateMeta(state).length,
  },
  rounds,
  results,
}, null, 2));
`;

const result = await build({
  stdin: {
    contents: entry,
    resolveDir: root,
    sourcefile: 'bench-egg-sync-cpu-entry.mjs',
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
// Place one transient bundle file next to sqliteD1.ts so its `../../../migrations` relative reads
// resolve to the repo's real paths; the file is removed in `finally`.
const tempFile = path.join(
  root, 'functions', '_lib', 'market', 'testing',
  `.egg-bench-tmp-${process.pid}-${Date.now().toString(36)}.mjs`,
);
try {
  writeFileSync(tempFile, code, 'utf8');
  await import(pathToFileURL(tempFile).href);
} finally {
  try { unlinkSync(tempFile); } catch {}
}
