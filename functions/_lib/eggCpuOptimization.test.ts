// @vitest-environment node
import { afterEach, describe, expect, test } from 'vitest';
import { handleEggMatching } from './eggMatching';
import {
  createGroupState,
  loadGroupState,
  planGroupStateSave,
  serializeEggStateMeta,
} from './eggGroupState';
import { readReminderStatus } from './eggReminders';
import { patrolTaskKey, readPatrolStatus } from './eggPatrolStore';
import { asD1, openFullDb, type SqliteDatabase } from './market/testing/sqliteD1';
import type { Env } from './util';
import {
  applyEggAction,
  emptyEggWorkflow,
  type EggWorkflowState,
  type PublishedEggLine,
  type WorkflowEgg,
  type WorkflowTrade,
} from '../../src/shared/eggWorkflow';
import { createDemand, type EggDemand, type EggGift } from '../../src/shared/eggMatching';
import type { LegacyEggHistory } from '../../src/shared/eggMigration';

/**
 * T-20261222-03 免费计划 CPU 优化：生产规模等价 + 轻读/轻写证明。
 *
 * 这里的 Node/内存 SQLite 数字只用于证明「工作集大小」随可见集 / actor 集而不是全组增长；
 * 线上 workerd CPU 仍由 lead 发版后 tail 验证，本测试不声称任何线上实测。
 */

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const PROBE = 'egg-cpu-01';
const VIEWER = 'acc-seller';
const GROUP = 'g1';
const VIEWER_KEY = 'uid:100001';
const MEMBERS = ['acc-seller', 'acc-buyer', 'acc-other', 'acc-4', 'acc-5'] as const;
const KEY_OF: Record<string, string> = {
  'acc-seller': 'uid:100001',
  'acc-buyer': 'uid:200002',
  'acc-other': 'uid:300003',
  'acc-4': 'uid:400004',
  'acc-5': 'uid:500005',
  'acc-outsider': 'uid:900009',
};

type ProbeEgg = WorkflowEgg & { __eggProbe?: string };

const probeEgg = (id: string, accountId: string, gameAccountKey: string, overrides: Partial<ProbeEgg> = {}): ProbeEgg => ({
  id,
  accountId,
  gameAccountKey,
  eggGameId: 3001,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  provenance: 'self-bred',
  confidence: 'manual',
  status: 'available',
  kind: 'ordinary',
  listed: false,
  location: 'bag',
  labelSource: 'manual',
  __eggProbe: PROBE,
  ...overrides,
});

/** Meta trade/gift summaries are not egg rows; keep the row-only probe off them. */
const summaryEgg = (id: string, accountId: string, gameAccountKey: string): WorkflowEgg => {
  const egg = probeEgg(id, accountId, gameAccountKey);
  delete egg.__eggProbe;
  return egg;
};

const parentsOf = (id: string, academy = false) => ({
  mother: {
    id: `mother-${id}`,
    gameId: 3062,
    name: '小独角兽',
    nature: '固执',
    body: '大块头',
    voice: '+100',
    voiceDb: 100,
    heightPercent: 51.16,
    weightPercent: 98.21,
    ...(academy ? { academy: true, nestName: '学院小窝' } : { nestName: '普通小窝' }),
    individualBonuses: [{ name: '生命', value: 9 }],
  },
  fathers: [{
    id: `father-${id}`,
    gameId: 3744,
    name: '火红尾',
    nature: '开朗',
    body: '大块头',
    voice: '+100',
    voiceDb: 98,
    heightPercent: 50,
    weightPercent: 98.13,
    nestName: '普通小窝',
  }],
  confirmed: true,
  stale: false,
});

const richEgg = (index: number, id: string, accountId: string, key: string): ProbeEgg => {
  const gameIds = [3001, 3003, 3062, 3227, 3266];
  const natures = ['平和', '固执', '开朗', '冷静', '胆小'];
  const bodies = ['大块头', '小不点', '满体重', '零体重', ''] as const;
  const voices = ['婉转声', '粗嗓门', '警备', '+100', '-100'] as const;
  const statuses: WorkflowEgg['status'][] = ['available', 'available', 'available', 'reserved', 'transferred'];
  const location: WorkflowEgg['location'] = index % 43 === 0 ? 'home' : 'bag';
  const withParents = index % 17 === 0 || location === 'home';
  return probeEgg(id, accountId, key, {
    eggGameId: gameIds[index % gameIds.length],
    nature: natures[index % natures.length],
    body: bodies[index % bodies.length],
    voice: voices[index % voices.length],
    provenance: index % 4 === 0 ? 'external' : 'self-bred',
    confidence: index % 11 === 0 ? 'system' : 'manual',
    status: statuses[index % statuses.length],
    kind: index % 71 === 0 ? 'special' : index % 89 === 0 ? 'shiny' : 'ordinary',
    specialCategory: index % 71 === 0 ? 'special' : index % 89 === 0 ? 'shiny' : undefined,
    listed: false,
    location,
    labelSource: index % 11 === 0 ? 'system' : 'manual',
    obtainedAt: index % 13 === 0 ? undefined : new Date(NOW - index * 60_000).toISOString(),
    lastConfirmedAt: NOW - index * 1000,
    heightCm: 28.5 + (index % 20) / 10,
    weightGrams: 520 + (index % 300),
    itemConfId: 100001 + (index % 200),
    ...(withParents ? { parents: parentsOf(id, index % 34 === 0) } : {}),
    ...(index % 34 === 0 ? { greenNest: true } : {}),
    ...(index % 37 === 0 ? { chuanwo: true } : {}),
    ...(index % 47 === 0 ? { capturedEggId: `capture-${id}` } : {}),
    ...(index % 53 === 0 ? { listingOptOut: true } : {}),
    ...(index % 59 === 0 ? { missingFromCapture: true } : {}),
    ...(index % 61 === 0 ? { autoListEligible: true } : {}),
  });
};

const makeDemand = (index: number): EggDemand => {
  const accountId = MEMBERS[index % MEMBERS.length];
  return createDemand({
    id: `demand-${index}`,
    groupId: GROUP,
    demanderAccountId: accountId,
    eggGameId: [3001, 3003, 3062, 3227][index % 4],
    natures: index % 5 === 0 ? ['平和', '固执'] : ['平和'],
    body: index % 3 === 0 ? '大块头' : '',
    voice: index % 4 === 0 ? '婉转声' : '',
    quantity: 1 + (index % 3),
    ...(index % 7 === 0 ? { greenNest: true } : {}),
  });
};

const makeTrade = (index: number, notifications: Array<{ id: string; tradeId: string; createdAt: number; status: string; error: string | null; leaseUntil: number }>): WorkflowTrade => {
  const supplier = MEMBERS[index % MEMBERS.length];
  const demander = MEMBERS[(index + 1) % MEMBERS.length];
  const hasReminder = index % 10 === 0;
  const reminderAt = NOW - (index + 1) * 1000;
  if (hasReminder) {
    notifications.push(
      { id: `rem-${index}-a`, tradeId: `trade-${index}`, createdAt: reminderAt, status: index % 20 === 0 ? 'sent' : 'pending', error: null, leaseUntil: 0 },
      { id: `rem-${index}-b`, tradeId: `trade-${index}`, createdAt: reminderAt - 1, status: 'failed', error: null, leaseUntil: 0 },
    );
  }
  return {
    id: `trade-${index}`,
    groupId: GROUP,
    demandId: `demand-${index % 240}`,
    supplierAccountId: supplier,
    demanderAccountId: demander,
    initiatorAccountId: supplier,
    give: summaryEgg(`give-${index}`, supplier, KEY_OF[supplier]),
    receive: summaryEgg(`receive-${index}`, demander, KEY_OF[demander]),
    type: 'spot',
    status: index % 5 === 0 ? 'done' : 'proposed',
    placed: false,
    createdAt: NOW - index * 2000,
    ...(hasReminder ? { reminderAt, reminderBy: supplier } : {}),
  };
};

function insertMembers(db: SqliteDatabase): void {
  const statement = db.prepare('INSERT OR IGNORE INTO mother_group_members (group_id, account_id, display_name, joined_at) VALUES (?, ?, ?, ?)');
  for (const accountId of MEMBERS) statement.run(GROUP, accountId, `成员-${accountId}`, NOW);
}

interface ScaleFixture {
  state: EggWorkflowState;
  viewerCount: number;
  visibleSupplyCount: number;
  totalValidEggs: number;
  visibleEggIdsExpected: number;
  privateProbeIds: string[];
  metaBytes: number;
}

function buildScaleState(): ScaleFixture {
  const eggs: ProbeEgg[] = [];
  // viewer 691 eggs, all under the viewer's target key.
  for (let index = 0; index < 691; index += 1) {
    const egg = richEgg(index, `viewer-egg-${index}`, VIEWER, VIEWER_KEY);
    if (index === 0) {
      egg.labelSource = 'manual';
      egg.confidence = 'manual';
      egg.status = 'available';
      egg.listed = false;
      egg.missingFromCapture = undefined;
      egg.parents = parentsOf('viewer-egg-0');
      egg.greenNest = true;
      egg.chuanwo = true;
      egg.location = 'bag';
      egg.autoListEligible = true;
    }
    if (index === 1) egg.status = 'reserved';
    if (index === 2) egg.location = 'home';
    if (index === 3) {
      egg.location = 'bag';
      egg.status = 'available';
      egg.listed = false;
      egg.missingFromCapture = undefined;
      egg.listingOptOut = undefined;
      egg.autoListEligible = true;
      egg.labelSource = 'system';
      egg.obtainedAt = new Date(NOW - 1000).toISOString();
      egg.heightCm = 31;
      egg.weightGrams = 620;
      egg.nature = '固执';
      egg.body = '大块头';
      egg.voice = '婉转声';
    }
    eggs.push(egg);
  }
  const otherCounts: Array<[string, number]> = [
    ['acc-buyer', 600],
    ['acc-other', 600],
    ['acc-4', 400],
    ['acc-5', 211],
  ];
  let supplyLeft = 64;
  let otherIndex = 0;
  for (const [accountId, count] of otherCounts) {
    for (let local = 0; local < count; local += 1) {
      const id = `${accountId}-egg-${local}`;
      const egg = richEgg(1000 + otherIndex, id, accountId, KEY_OF[accountId]);
      egg.listed = false;
      egg.status = 'available';
      if (supplyLeft > 0) {
        egg.listed = true;
        egg.status = 'available';
        egg.missingFromCapture = undefined;
        supplyLeft -= 1;
      } else if (local % 23 === 0) {
        // A truthy non-boolean `listed` must stay visible exactly as old `visibleState` did.
        if (accountId === 'acc-buyer' && local === 100) {
          (egg as unknown as Record<string, unknown>).listed = 1;
        }
      } else if (local % 5 === 0) {
        egg.status = 'reserved';
        egg.listed = false;
      } else if (local % 7 === 0) {
        egg.status = 'transferred';
        egg.listed = false;
      } else if (local % 11 === 0) {
        egg.location = 'home';
        egg.listed = false;
      }
      eggs.push(egg);
      otherIndex += 1;
    }
  }
  // Listed-available eggs from a non-member must never leak.
  for (let index = 0; index < 5; index += 1) {
    const outside = probeEgg(`outsider-egg-${index}`, 'acc-outsider', KEY_OF['acc-outsider'], {
      listed: true,
      status: 'available',
    });
    eggs.push(outside);
  }
  const totalValidEggs = eggs.length;
  const viewerCount = 691;
  const visibleSupplyCount = 64 + 1; // 64 listed available + one truthy listed=1 member row below
  const visibleEggIdsExpected = viewerCount + visibleSupplyCount;

  const demands: EggDemand[] = Array.from({ length: 300 }, (_, index) => makeDemand(index));
  const notifications: Array<{ id: string; tradeId: string; createdAt: number; status: string; error: string | null; leaseUntil: number }> = [];
  const trades: WorkflowTrade[] = Array.from({ length: 160 }, (_, index) => makeTrade(index, notifications));
  const lines: PublishedEggLine[] = [];
  const gifts: EggGift[] = [
    {
      id: 'gift-open', groupId: GROUP, giverAccountId: 'acc-buyer', eggId: 'acc-buyer-egg-0',
      egg: summaryEgg('gift-src', 'acc-buyer', KEY_OF['acc-buyer']), wasListed: true, status: 'open', createdAt: NOW - 100,
    },
    {
      id: 'gift-claimed', groupId: GROUP, giverAccountId: 'acc-other', eggId: 'acc-other-egg-0',
      egg: summaryEgg('gift-src-2', 'acc-other', KEY_OF['acc-other']), wasListed: true, status: 'claimed',
      claimerAccountId: 'acc-buyer', claimId: 'claim-x', claimedAt: NOW - 50, createdAt: NOW - 1000,
    },
    {
      id: 'gift-outsider', groupId: GROUP, giverAccountId: 'acc-outsider', eggId: 'outsider-egg-0',
      egg: summaryEgg('gift-src-3', 'acc-outsider', KEY_OF['acc-outsider']), wasListed: true, status: 'open', createdAt: NOW - 10,
    },
  ];
  const legacyHistory = Array.from({ length: 20 }, (_, index) => ({
    id: `legacy-${index}`,
    groupId: GROUP,
    demanderAccountId: index % 2 === 0 ? VIEWER : 'acc-buyer',
    supplierAccountId: index % 3 === 0 ? 'acc-other' : VIEWER,
    eggGameId: 3001,
    nature: '平和',
    body: '大块头',
    voice: '婉转声',
    status: 'done',
    createdAt: NOW - index * 5000,
    completedAt: NOW - index * 4000,
  })) as unknown as LegacyEggHistory[];
  const baseMeta: EggWorkflowState = {
    ...emptyEggWorkflow(),
    demands,
    trades,
    gifts,
    lines,
    legacyHistory,
    chances: {
      [VIEWER]: { balance: 2, grantedTotal: 4, claimedTotal: 2 },
      'acc-buyer': { balance: 5, grantedTotal: 5, claimedTotal: 0 },
    },
    orders: {
      [JSON.stringify(VIEWER)]: ['viewer-egg-0', 'viewer-egg-1'],
      [JSON.stringify('acc-buyer')]: ['secret-buyer-order'],
    },
    watermarks: {
      [JSON.stringify([VIEWER, VIEWER_KEY, 'bag'])]: NOW - 1000,
      [JSON.stringify([VIEWER, VIEWER_KEY, 'home'])]: NOW - 2000,
      [JSON.stringify(['acc-buyer', KEY_OF['acc-buyer'], 'bag'])]: NOW - 3000,
    },
  };
  // Fill meta to production 273KB level with realistic egg-production lines.
  for (let index = 0; index < 2200; index += 10) {
    for (let offset = 0; offset < 10; offset += 1) {
      const lineIndex = index + offset;
      const accountId = MEMBERS[lineIndex % MEMBERS.length];
      lines.push({
        id: `line-${lineIndex}`,
        accountId,
        eggGameId: [3001, 3003, 3062, 3227][lineIndex % 4],
        nature: '平和',
        body: '大块头',
        voice: '婉转声',
        gameAccountKey: KEY_OF[accountId],
        motherId: `line-mother-${lineIndex}`,
        fatherId: `line-father-${lineIndex}`,
        ...(lineIndex % 2 === 0 ? { greenParentId: `line-father-${lineIndex}` } : {}),
        natureChance: 0.25,
        parents: [
          { id: `line-mother-${lineIndex}`, gameId: 3062, name: '小独角兽', nature: '固执', body: '大块头', voice: '+100' },
          { id: `line-father-${lineIndex}`, gameId: 3744, name: '火红尾', nature: '开朗', body: '大块头', voice: '+100' },
        ],
      });
    }
    if (serializeEggStateMeta({ ...baseMeta, lines }).length >= 273_000) break;
  }
  const state: EggWorkflowState = { ...baseMeta, eggs };
  return {
    state,
    viewerCount,
    visibleSupplyCount,
    totalValidEggs,
    visibleEggIdsExpected,
    privateProbeIds: ['acc-buyer-egg-150', 'acc-other-egg-200', 'outsider-egg-0'].filter((id) => id !== 'outsider-egg-0'),
    metaBytes: serializeEggStateMeta(state).length,
  };
}

function seedScaleDb(db: SqliteDatabase): ScaleFixture {
  const fixture = buildScaleState();
  insertMembers(db);
  const state = fixture.state;
  // Synchronous batch create is what createGroupState does internally; use the same public layer.
  // It is called from an async helper below.
  return fixture;
}

async function seedScaleDbAsync(db: SqliteDatabase): Promise<ScaleFixture> {
  const fixture = seedScaleDb(db);
  await createGroupState(asD1(db), { groupId: GROUP, state: fixture.state, now: NOW });
  const insertRaw = db.prepare('INSERT INTO egg_matching_group_eggs (group_id, account_id, egg_id, ord, data_json) VALUES (?, ?, ?, ?, ?)');
  insertRaw.run(GROUP, VIEWER, 'bad-json', 4000, '{not json');
  insertRaw.run(GROUP, VIEWER, 'json-array', 4001, '[1,2,3]');
  insertRaw.run(GROUP, 'acc-buyer', 'odd-listed', 4002, JSON.stringify({
    id: 'odd-listed', accountId: 'acc-buyer', gameAccountKey: KEY_OF['acc-buyer'], listed: 1, status: 'available',
    __eggProbe: PROBE,
  }));
  insertRaw.run(GROUP, 'acc-buyer', 'odd-zero', 4003, JSON.stringify({
    id: 'odd-zero', accountId: 'acc-buyer', gameAccountKey: KEY_OF['acc-buyer'], listed: 0, status: 'available',
    __eggProbe: PROBE,
  }));
  seedScaleNotifications(db);
  return fixture;
}

function seedScaleNotifications(db: SqliteDatabase): void {
  const insert = db.prepare(
    `INSERT INTO egg_patrol_notifications
       (id, group_id, binding_version, trade_id, side, uid, actor_id, payload_json, status, next_at, created_at, lease_until, error_code)
     VALUES (?, ?, ?, ?, 'reminder', '100001', ?, '{}', ?, ?, ?, ?, ?)`,
  );
  // Notifications for trades 0,10,20... created deterministically from the same formula as makeTrade.
  for (let index = 0; index < 160; index += 10) {
    const reminderAt = NOW - (index + 1) * 1000;
    const status = index % 20 === 0 ? 'sent' : index % 30 === 0 ? 'leased' : 'pending';
    insert.run(
      `rem-${index}-a`, GROUP, 'binding-1', `trade-${index}`, 'acc-seller', status,
      reminderAt, reminderAt, 0, index % 30 === 0 ? 'failed' : null,
    );
    insert.run(
      `rem-${index}-b`, GROUP, 'binding-1', `trade-${index}`, 'acc-seller', 'failed',
      reminderAt - 1, reminderAt - 1, 0, null,
    );
  }
}

function makeRequest(method: string, body?: unknown): Request {
  return new Request(`https://example.com/api/collection-groups/${GROUP}/egg-matching`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
}

function membersOf(db: SqliteDatabase): Set<string> {
  const rows = db.prepare('SELECT account_id FROM mother_group_members WHERE group_id = ?').all(GROUP) as Array<{ account_id: string }>;
  return new Set(rows.map((row) => row.account_id));
}

/** Exact copy of the pre-optimization response projection, kept only as the test oracle. */
function legacyVisibleState(state: EggWorkflowState, accountId: string, members: Set<string>): EggWorkflowState {
  return {
    ...state,
    demands: state.demands.filter((d) => members.has(d.demanderAccountId)),
    legacyHistory: (state.legacyHistory ?? []).filter((row) => [row.demanderAccountId, row.supplierAccountId].includes(accountId)),
    lines: (state.lines ?? []).filter((l) => members.has(l.accountId)),
    eggs: state.eggs.filter((e) => e.accountId === accountId || (members.has(e.accountId) && e.listed && e.status === 'available')),
    trades: state.trades.filter((t) => [t.demanderAccountId, t.supplierAccountId].includes(accountId)),
    gifts: (state.gifts ?? [])
      .filter((g) => members.has(g.giverAccountId) &&
        (g.giverAccountId === accountId || g.claimerAccountId === accountId || g.status === 'open'))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 60),
    chances: { [accountId]: state.chances?.[accountId] ?? { balance: 0, grantedTotal: 0, claimedTotal: 0 } },
    orders: { [JSON.stringify(accountId)]: state.orders[JSON.stringify(accountId)] ?? [] },
    watermarks: Object.fromEntries(Object.entries(state.watermarks).filter(([key]) => {
      try { return JSON.parse(key)[0] === accountId; } catch { return false; }
    })),
  };
}

async function legacyGetBody(db: SqliteDatabase, accountId: string, now: number): Promise<Record<string, unknown>> {
  const d1 = asD1(db);
  const record = await loadGroupState(d1, GROUP);
  if (!record) throw new Error('missing fixture group state');
  const members = membersOf(db);
  const state = legacyVisibleState(record.state, accountId, members);
  const patrol = await readPatrolStatus(d1, GROUP, accountId, now);
  const reminders = await readReminderStatus(d1, GROUP, state);
  return { ok: true, version: record.version, state: { ...state, patrol, reminders } };
}

interface DbSnapshot {
  version: number;
  stateJson: string;
  updatedAt: number;
  eggs: Array<{ accountId: string; eggId: string; ord: number; dataJson: string }>;
}

function snapshotDb(db: SqliteDatabase): DbSnapshot {
  const group = db.prepare('SELECT version, state_json, updated_at FROM egg_matching_groups WHERE group_id = ?').get(GROUP) as {
    version: number; state_json: string; updated_at: number;
  };
  const eggs = db.prepare(
    `SELECT account_id, egg_id, ord, data_json
       FROM egg_matching_group_eggs
      WHERE group_id = ?
      ORDER BY ord ASC, account_id ASC, egg_id ASC`,
  ).all(GROUP) as Array<{ account_id: string; egg_id: string; ord: number; data_json: string }>;
  return {
    version: Number(group.version),
    stateJson: group.state_json,
    updatedAt: Number(group.updated_at),
    eggs: eggs.map((row) => ({
      accountId: row.account_id,
      eggId: row.egg_id,
      ord: Number(row.ord),
      dataJson: row.data_json,
    })),
  };
}

/**
 * 旧 full plan 在某颗旧蛋被 accepted 接手、顺序变化时会把全组 ord 压成 0..n-1 并重写
 * 未变更行的 ord；新轻路径只写 actor 变更/新增/删除行并保留无关行旧 ord。
 * 两者 load 出来的逻辑状态（行顺序 + data_json + meta）必须完全一致；这里不把内部 ord
 * 编号绝对值当作对外状态，但逐行核对 data_json 与按 ord 排列的实例顺序。
 */
function expectStorageEquivalent(actual: DbSnapshot, expected: DbSnapshot): void {
  expect(actual.version).toBe(expected.version);
  expect(actual.stateJson).toBe(expected.stateJson);
  expect(actual.updatedAt).toBe(expected.updatedAt);
  const keyOf = (row: { accountId: string; eggId: string }) => `${row.accountId}\u0000${row.eggId}`;
  const isLoadedEgg = (row: { dataJson: string }): boolean => {
    try {
      const parsed = JSON.parse(row.dataJson) as unknown;
      return !!parsed && typeof parsed === 'object' && !Array.isArray(parsed);
    } catch {
      return false;
    }
  };
  // loadGroupState ignores malformed/non-object rows; they are untouched by both paths.
  const actualValid = actual.eggs.filter(isLoadedEgg);
  const expectedValid = expected.eggs.filter(isLoadedEgg);
  expect(actualValid.map(keyOf)).toEqual(expectedValid.map(keyOf));
  expect(new Map(actualValid.map((row) => [keyOf(row), row.dataJson])))
    .toEqual(new Map(expectedValid.map((row) => [keyOf(row), row.dataJson])));
  const invalidRows = (snapshot: DbSnapshot) => snapshot.eggs.filter((row) => !isLoadedEgg(row));
  expect(invalidRows(actual)).toEqual(invalidRows(expected));
}

async function legacyExpectedStock(
  db: SqliteDatabase,
  accountId: string,
  action: Record<string, unknown>,
  now: number,
): Promise<{ body: Record<string, unknown>; snapshot: DbSnapshot; version: number }> {
  const d1 = asD1(db);
  const record = await loadGroupState(d1, GROUP);
  if (!record) throw new Error('missing fixture group state');
  const members = membersOf(db);
  const next = applyEggAction(record.state, GROUP, accountId, action, now);
  let responseState: EggWorkflowState;
  let version: number;
  if (next === record.state) {
    responseState = record.state;
    version = record.version;
  } else {
    const plan = planGroupStateSave(d1, {
      groupId: GROUP,
      expectedVersion: record.version,
      previousSnapshots: record.eggSnapshots,
      nextState: next,
      now,
      mutationId: 'legacy-expected-mutation',
    });
    await d1.batch(plan.statements);
    responseState = next;
    version = plan.version;
  }
  const visible = legacyVisibleState(responseState, accountId, members);
  const reminders = await readReminderStatus(d1, GROUP, visible);
  return {
    body: { ok: true, version, state: { ...visible, reminders } },
    snapshot: snapshotDb(db),
    version,
  };
}

interface ObservedD1 {
  d1: D1Database;
  dataRows: Array<{ sql: string; dataJson: string }>;
}

function observeD1(db: SqliteDatabase): ObservedD1 {
  const base = asD1(db);
  const state: ObservedD1 = { d1: null as unknown as D1Database, dataRows: [] };
  const recordRows = (sql: string, rows: unknown[] | null | undefined): void => {
    if (!rows) return;
    for (const row of rows) {
      if (row && typeof row === 'object' && 'data_json' in row) {
        state.dataRows.push({ sql, dataJson: String((row as { data_json: unknown }).data_json) });
      }
    }
  };
  const wrap = (stmt: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const wrapper = {
      bind(...params: unknown[]) {
        return wrap(stmt.bind(...params), sql);
      },
      async all<T>() {
        const result = await stmt.all<T>();
        recordRows(sql, (result as { results?: unknown[] }).results);
        return result;
      },
      async first<T>() {
        const row = await stmt.first<T>();
        recordRows(sql, row ? [row] : []);
        return row;
      },
      async run() {
        return stmt.run();
      },
      async raw<T>() {
        return stmt.raw<T>();
      },
    } as unknown as D1PreparedStatement;
    return wrapper;
  };
  state.d1 = {
    prepare(sql: string) {
      return wrap(base.prepare(sql), sql);
    },
    async batch(statements: D1PreparedStatement[]) {
      return base.batch(statements as unknown as Parameters<D1Database['batch']>[0]);
    },
    async exec(sql: string) {
      return base.exec(sql);
    },
    async dump() {
      return base.dump();
    },
  } as unknown as D1Database;
  return state;
}

interface ParseCount {
  parsedEggs: number;
  stringifiedEggs: number;
}

async function countEggJsonWork<T>(run: () => Promise<T>): Promise<{ result: T; counts: ParseCount }> {
  const originalParse = JSON.parse;
  const originalStringify = JSON.stringify;
  const counts: ParseCount = { parsedEggs: 0, stringifiedEggs: 0 };
  const marker = `"__eggProbe":"${PROBE}"`;
  JSON.parse = function patchedParse(text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) {
    if (typeof text === 'string' && text.includes(marker)) counts.parsedEggs += 1;
    return originalParse.call(JSON, text, reviver as never);
  } as typeof JSON.parse;
  JSON.stringify = function patchedStringify(value: unknown, replacer?: unknown, space?: unknown) {
    if (value && typeof value === 'object' && !Array.isArray(value) && (value as { __eggProbe?: unknown }).__eggProbe === PROBE) {
      counts.stringifiedEggs += 1;
    }
    return originalStringify.call(JSON, value, replacer as never, space as never);
  } as typeof JSON.stringify;
  try {
    const result = await run();
    return { result, counts };
  } finally {
    JSON.parse = originalParse;
    JSON.stringify = originalStringify;
  }
}

afterEach(() => {
  // JSON hooks are restored inside countEggJsonWork's finally; this is a guard for failed fixtures.
});

describe('GET 生产规模：轻读与旧响应等价', () => {
  test('2507 蛋 / 691 本人 / 64 listed available / 273KB meta：响应 parsed 等价，且只取可见集、不 JSON.parse 蛋', async () => {
    const db = openFullDb();
    const fixture = await seedScaleDbAsync(db);
    expect(fixture.totalValidEggs).toBeGreaterThanOrEqual(2507);
    expect(fixture.viewerCount).toBe(691);
    expect(fixture.metaBytes).toBeGreaterThan(240_000);
    expect(fixture.metaBytes).toBeLessThan(320_000);

    const expected = await legacyGetBody(db, VIEWER, NOW);
    expect((expected.state as { eggs: unknown[] }).eggs).toHaveLength(fixture.visibleEggIdsExpected);

    const observed = observeD1(db);
    const env = { DB: observed.d1 } as Env;
    const { result: response, counts } = await countEggJsonWork(() =>
      handleEggMatching(makeRequest('GET'), env, null, VIEWER, GROUP, NOW),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual(expected);

    const visible = (body.state as { eggs: Array<Record<string, unknown>> }).eggs;
    expect(visible).toHaveLength(fixture.visibleEggIdsExpected);
    // No private other-member egg is exposed.
    expect(visible.some((egg) => egg.id === 'acc-buyer-egg-150')).toBe(false);
    expect(visible.some((egg) => egg.id === 'acc-other-egg-200')).toBe(false);
    expect(visible.some((egg) => egg.accountId === 'acc-outsider')).toBe(false);
    // Malformed data_json did not crash and weird truthy listed matches old truthiness.
    expect(visible.some((egg) => egg.id === 'odd-listed')).toBe(true);
    expect(visible.some((egg) => egg.id === 'bad-json')).toBe(false);

    // AC-CPU-01/02: SQL/raw path must not hydrate/parse all group eggs.
    expect(counts.parsedEggs).toBe(0);
    expect(observed.dataRows).toHaveLength(fixture.visibleEggIdsExpected);
    expect(observed.dataRows.some((row) => row.dataJson.includes('"__eggProbe":"egg-cpu-01"') && row.dataJson.includes('acc-buyer-egg-150'))).toBe(false);
    expect(observed.dataRows.some((row) => row.dataJson.includes('acc-other-egg-200'))).toBe(false);

    // meta state_json row itself must stay egg-free.
    const meta = db.prepare('SELECT state_json FROM egg_matching_groups WHERE group_id = ?').get(GROUP) as { state_json: string };
    expect(JSON.parse(meta.state_json)).not.toHaveProperty('eggs');
    db.close();
  });

  test('旧结构 meta 仍含 $.eggs 时 GET 退回完整旧语义（不丢蛋、响应等价）', async () => {
    const db = openFullDb();
    insertMembers(db);
    const legacyEggs = [
      probeEgg('legacy-viewer', VIEWER, VIEWER_KEY),
      probeEgg('legacy-private', 'acc-buyer', KEY_OF['acc-buyer'], { status: 'reserved' }),
      probeEgg('legacy-public', 'acc-buyer', KEY_OF['acc-buyer'], { listed: true, status: 'available' }),
    ];
    const metaState: EggWorkflowState = {
      ...emptyEggWorkflow(),
      demands: [makeDemand(0)],
      trades: [makeTrade(0, [])],
    };
    db.prepare(
      `INSERT INTO egg_matching_groups (group_id, version, state_json, mutation_id, updated_at)
       VALUES (?, 3, ?, '', ?)`,
    ).run(GROUP, JSON.stringify({ ...metaState, eggs: legacyEggs }), NOW);

    const expected = await legacyGetBody(db, VIEWER, NOW);
    const response = await handleEggMatching(makeRequest('GET'), { DB: asD1(db) } as Env, null, VIEWER, GROUP, NOW);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(expected);
    db.close();
  });

  test('GET 有生效巡查任务时，复用已读 meta 的 patrol 上下文与旧查询结果一致', async () => {
    const db = openFullDb();
    insertMembers(db);
    const trade: WorkflowTrade = {
      id: 'trade-patrol-1',
      groupId: GROUP,
      demandId: 'demand-0',
      supplierAccountId: VIEWER,
      demanderAccountId: 'acc-buyer',
      initiatorAccountId: 'acc-buyer',
      give: probeEgg('patrol-give', VIEWER, VIEWER_KEY),
      receive: probeEgg('patrol-receive', 'acc-buyer', KEY_OF['acc-buyer']),
      line: {
        eggGameId: 3001, nature: '平和', body: '大块头', voice: '婉转声',
        gameAccountKey: VIEWER_KEY, motherId: 'm1', fatherId: 'f1',
      },
      type: 'custom',
      status: 'accepted',
      placed: true,
      createdAt: NOW - 1000,
    };
    const state: EggWorkflowState = {
      ...emptyEggWorkflow(),
      eggs: [
        probeEgg('patrol-give', VIEWER, VIEWER_KEY, { parents: parentsOf('patrol-give') }),
        probeEgg('patrol-receive', 'acc-buyer', KEY_OF['acc-buyer']),
      ],
      demands: [makeDemand(0)],
      trades: [trade],
      watermarks: {},
    };
    await createGroupState(asD1(db), { groupId: GROUP, state, now: NOW - 2000 });
    const taskKey = patrolTaskKey({
      groupId: GROUP, tradeId: trade.id, side: 'give', uid: '100001',
      producerAccountId: VIEWER, recipientAccountId: 'acc-buyer',
      motherId: 'm1', fatherId: 'f1', eggGameId: 3001,
      nature: '平和', body: '大块头', voice: '婉转声',
    });
    db.prepare(
      `INSERT INTO egg_patrol_cache (uid, next_at, success_at, status)
       VALUES ('100001', ?, ?, 'placed')`,
    ).run(0, NOW - 500);
    db.prepare(
      `INSERT INTO egg_patrol_observations
         (uid, actor_id, task_key, group_id, trade_id, side, status, observed_at)
       VALUES ('100001', '', ?, ?, ?, 'give', 'produced', ?)`,
    ).run(taskKey, GROUP, trade.id, NOW - 400);
    db.prepare(
      `INSERT INTO egg_patrol_notifications
         (id, group_id, binding_version, trade_id, side, uid, actor_id, payload_json, status, next_at, created_at)
       VALUES ('patrol-note-1', ?, 'binding-1', ?, 'give', '100001', ?, ?, 'sent', 0, ?)`,
    ).run(GROUP, trade.id, VIEWER, JSON.stringify({ taskKey }), NOW - 300);

    const expected = await legacyGetBody(db, VIEWER, NOW);
    expect((expected.state as { patrol: unknown[] }).patrol).toEqual([
      { tradeId: trade.id, side: 'give', checkedAt: NOW - 500, status: 'produced', notification: 'sent' },
    ]);
    const observed = observeD1(db);
    const response = await handleEggMatching(
      makeRequest('GET'), { DB: observed.d1 } as Env, null, VIEWER, GROUP, NOW,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(expected);
    // Only the single visible egg row is read; patrol context avoids re-reading group state/members.
    expect(observed.dataRows).toHaveLength(1);
    db.close();
  });
});

describe('stock-sync / stock-backfill 生产规模：轻写与旧实现等价', () => {
  test('stock-sync 2507 蛋组：不加载/解析无关私有蛋，DB 状态/写入行/响应与旧 applyEggAction 等价', async () => {
    const actualDb = openFullDb();
    const expectedDb = openFullDb();
    await seedScaleDbAsync(actualDb);
    await seedScaleDbAsync(expectedDb);
    const fixture = buildScaleState();
    const action = {
      type: 'stock-sync',
      gameAccountKey: VIEWER_KEY,
      capturedAt: NOW + 60_000,
      complete: true,
      homeComplete: false,
      eggs: [
        {
          id: 'viewer-egg-0', eggGameId: 3001, nature: '', body: 'unknown', voice: 'unknown',
          location: 'bag', provenance: 'unknown', labelSource: 'unknown', obtainedAt: null,
          heightCm: 29.9, weightGrams: 650, itemConfId: 100009, greenNest: false,
        },
        {
          id: 'sync-new-1', eggGameId: 3062, nature: '固执', body: '大块头', voice: '+100',
          location: 'bag', provenance: 'self-bred', labelSource: 'system',
          obtainedAt: new Date(NOW + 50_000).toISOString(), heightCm: 33.2, weightGrams: 711,
          itemConfId: 100002, parents: parentsOf('sync-new-1', true),
        },
        {
          id: 'viewer-egg-1', eggGameId: 3003, nature: '开朗', body: '小不点', voice: '粗嗓门',
          location: 'bag', provenance: 'external', labelSource: 'manual',
          obtainedAt: new Date(NOW + 40_000).toISOString(), heightCm: 30, weightGrams: 600, itemConfId: 100010,
        },
      ],
    };
    const expected = await legacyExpectedStock(expectedDb, VIEWER, action, NOW + 60_000);
    expect(expected.snapshot.version).toBe(1);
    // Sanity: old full path serialized/wrote only changed/new rows but parsed/cloned all 2507.
    expect(expected.snapshot.eggs.some((row) => row.eggId === 'sync-new-1')).toBe(true);

    const beforeActual = snapshotDb(actualDb);
    const observed = observeD1(actualDb);
    const env = { DB: observed.d1 } as Env;
    const { result: response, counts } = await countEggJsonWork(() =>
      handleEggMatching(makeRequest('POST', { action }), env, null, VIEWER, GROUP, NOW + 60_000),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual(expected.body);
    const actualSnapshot = snapshotDb(actualDb);
    expectStorageEquivalent(actualSnapshot, expected.snapshot);

    // Only the actor+key rows are parsed for the merge (691), none for the response assembly.
    expect(counts.parsedEggs).toBeLessThanOrEqual(fixture.viewerCount);
    expect(counts.parsedEggs).toBeGreaterThan(0);
    // Only changed/new actor eggs are individually JSON.stringify'd (this fixture has ~260
    // reserved/transferred actor eggs that genuinely gain missingFromCapture), never all 2507.
    expect(counts.stringifiedEggs).toBeLessThan(300);
    // Rows returned by D1 contain no private non-viewer eggs.
    for (const row of observed.dataRows) {
      expect(row.dataJson.includes('"id":"acc-buyer-egg-150"')).toBe(false);
      expect(row.dataJson.includes('"id":"acc-other-egg-200"')).toBe(false);
      expect(row.dataJson.includes('"id":"outsider-egg-0"')).toBe(false);
    }
    expect(observed.dataRows.length).toBeLessThan(fixture.totalValidEggs);
    // Written rows equal old plan's diff: 3 changed/new + all complete-bag missing transitions on kept old rows.
    const changedActorRows = actualSnapshot.eggs.filter((row) =>
      ['viewer-egg-0', 'viewer-egg-1', 'sync-new-1'].includes(row.eggId)
      || row.dataJson.includes('"missingFromCapture":true'));
    expect(changedActorRows.length).toBeGreaterThan(3);
    // Others untouched.
    const beforeOther = fixture.state.eggs.find((egg) => egg.id === 'acc-buyer-egg-150')!;
    const afterOther = actualSnapshot.eggs.find((row) => row.eggId === 'acc-buyer-egg-150')!;
    expect(JSON.parse(afterOther.dataJson)).toEqual(beforeOther);
    // Unrelated accounts' rows keep both data_json and ord untouched.
    const beforeMap = new Map(beforeActual.eggs.map((row) => [`${row.accountId}\u0000${row.eggId}`, row]));
    for (const after of actualSnapshot.eggs.filter((row) => row.accountId !== VIEWER)) {
      expect(after, after.eggId).toEqual(beforeMap.get(`${after.accountId}\u0000${after.eggId}`));
    }
    actualDb.close();
    expectedDb.close();
  });

  test('stock-backfill 2507 蛋组：只补 actor 该角色空 obtainedAt，不碰家园/其它字段/水位，等价旧实现', async () => {
    const actualDb = openFullDb();
    const expectedDb = openFullDb();
    await seedScaleDbAsync(actualDb);
    await seedScaleDbAsync(expectedDb);
    const fixture = buildScaleState();
    const action = {
      type: 'stock-backfill',
      gameAccountKey: VIEWER_KEY,
      eggs: [
        { id: 'viewer-egg-13', obtainedAt: new Date(NOW + 10_000).toISOString() },
        { id: 'viewer-egg-26', obtainedAt: new Date(NOW + 20_000).toISOString() },
        { id: 'viewer-egg-2', obtainedAt: new Date(NOW + 30_000).toISOString() }, // home: skip
        { id: 'viewer-egg-0', obtainedAt: new Date(NOW + 40_000).toISOString() }, // already has value: skip
        { id: 'not-exist', obtainedAt: new Date(NOW + 50_000).toISOString() },
        null,
        'bad-entry',
        { id: 'viewer-egg-39', obtainedAt: 'not-a-date' },
        { id: [], obtainedAt: '2026-12-22T00:00:00.000Z' },
      ],
    };
    const expected = await legacyExpectedStock(expectedDb, VIEWER, action, NOW + 70_000);
    expect(expected.snapshot.version).toBe(1);
    // Backfill changed only the two empty bag eggs (all other rows unchanged).
    const changedBefore = fixture.state.eggs.filter((egg) =>
      egg.accountId === VIEWER && egg.gameAccountKey === VIEWER_KEY && !egg.obtainedAt && egg.location !== 'home');
    expect(changedBefore.length).toBeGreaterThan(5);

    const beforeActual = snapshotDb(actualDb);
    const observed = observeD1(actualDb);
    const env = { DB: observed.d1 } as Env;
    const { result: response, counts } = await countEggJsonWork(() =>
      handleEggMatching(makeRequest('POST', { action }), env, null, VIEWER, GROUP, NOW + 70_000),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual(expected.body);
    const actualSnapshot = snapshotDb(actualDb);
    expectStorageEquivalent(actualSnapshot, expected.snapshot);

    expect(counts.parsedEggs).toBeLessThanOrEqual(fixture.viewerCount);
    expect(counts.parsedEggs).toBeGreaterThan(0);
    expect(counts.stringifiedEggs).toBeLessThan(10);
    for (const row of observed.dataRows) {
      expect(row.dataJson.includes('"id":"acc-buyer-egg-150"')).toBe(false);
      expect(row.dataJson.includes('"id":"acc-other-egg-200"')).toBe(false);
    }
    // Watermarks/meta untouched apart from version/updated_at.
    const beforeStateJson = JSON.parse(
      (expectedDb.prepare('SELECT state_json FROM egg_matching_groups WHERE group_id = ?').get(GROUP) as { state_json: string }).state_json,
    );
    const actualMeta = JSON.parse(
      (actualDb.prepare('SELECT state_json FROM egg_matching_groups WHERE group_id = ?').get(GROUP) as { state_json: string }).state_json,
    );
    expect(actualMeta).toEqual(beforeStateJson);
    expect(actualMeta.watermarks).toEqual(fixture.state.watermarks);
    const beforeMap = new Map(beforeActual.eggs.map((row) => [`${row.accountId}\u0000${row.eggId}`, row]));
    for (const after of actualSnapshot.eggs.filter((row) => row.accountId !== VIEWER)) {
      expect(after, after.eggId).toEqual(beforeMap.get(`${after.accountId}\u0000${after.eggId}`));
    }
    actualDb.close();
    expectedDb.close();
  });

  test('stock-sync 空操作不写库、不 +version；重复 incoming id 仍报错且不写', async () => {
    const db = openFullDb();
    await seedScaleDbAsync(db);
    const before = snapshotDb(db);
    const duplicate = await handleEggMatching(
      makeRequest('POST', {
        action: {
          type: 'stock-sync', gameAccountKey: VIEWER_KEY, capturedAt: NOW + 60_000, complete: true,
          eggs: [
            { id: 'dup', eggGameId: 3001, location: 'bag' },
            { id: 'dup', eggGameId: 3001, location: 'bag' },
          ],
        },
      }),
      { DB: asD1(db) } as Env,
      null, VIEWER, GROUP, NOW + 60_000,
    );
    expect(duplicate.status).toBe(400);
    expect(await duplicate.json()).toMatchObject({ ok: false, code: 'INVALID_ACTION', error: '库存实例重复' });
    expect(snapshotDb(db)).toEqual(before);

    // Replaying an already-applied lower capturedAt snapshot is a no-op response.
    const applied = {
      type: 'stock-sync', gameAccountKey: VIEWER_KEY, capturedAt: NOW + 80_000, complete: true,
      eggs: [{ id: 'noop-new', eggGameId: 3001, location: 'bag', obtainedAt: new Date(NOW + 70_000).toISOString() }],
    };
    const first = await handleEggMatching(makeRequest('POST', { action: applied }), { DB: asD1(db) } as Env, null, VIEWER, GROUP, NOW + 80_000);
    expect(first.status).toBe(200);
    const afterFirst = snapshotDb(db);
    expect(afterFirst.version).toBe(1);
    const second = await handleEggMatching(makeRequest('POST', { action: applied }), { DB: asD1(db) } as Env, null, VIEWER, GROUP, NOW + 81_000);
    expect(second.status).toBe(200);
    const body = (await second.json()) as { version: number; state: { eggs: Array<{ id: string }> } };
    expect(body.version).toBe(1);
    expect(body.state.eggs.some((egg) => egg.id === 'noop-new')).toBe(true);
    expect(snapshotDb(db)).toEqual(afterFirst);
    db.close();
  });

  test('stock-sync CAS 冲突重读 actor 集重试；4 次仍冲突返回 SYNC_BUSY 且子表/version 不被本请求改写', async () => {
    const makeConflictDb = (db: SqliteDatabase, conflicts: number) => {
      const base = asD1(db);
      let calls = 0;
      let injected = 0;
      const wrapped = {
        prepare(sql: string) { return base.prepare(sql); },
        async batch(statements: D1PreparedStatement[]) {
          calls += 1;
          if (injected < conflicts) {
            injected += 1;
            db.prepare("UPDATE egg_matching_groups SET version = version + 1 WHERE group_id = 'g1'").run();
          }
          return base.batch(statements as unknown as Parameters<D1Database['batch']>[0]);
        },
      } as unknown as D1Database;
      return { d1: wrapped, calls: () => calls };
    };
    const action = {
      type: 'stock-sync', gameAccountKey: VIEWER_KEY, capturedAt: NOW + 90_000,
      complete: false, homeComplete: false,
      eggs: [{ id: 'cas-retry-new', eggGameId: 3001, location: 'bag', nature: '固执', body: '大块头', voice: '婉转声' }],
    };

    const retryDb = openFullDb();
    await seedScaleDbAsync(retryDb);
    const retryWrap = makeConflictDb(retryDb, 1);
    const retried = await handleEggMatching(
      makeRequest('POST', { action }), { DB: retryWrap.d1 } as Env, null, VIEWER, GROUP, NOW + 90_000,
    );
    expect(retried.status).toBe(200);
    const retriedBody = await retried.json() as { version: number; state: { eggs: Array<{ id: string }> } };
    expect(retriedBody.version).toBe(2);
    expect(retryWrap.calls()).toBe(2);
    expect(retriedBody.state.eggs.some((egg) => egg.id === 'cas-retry-new')).toBe(true);
    expect(snapshotDb(retryDb).eggs.some((row) => row.eggId === 'cas-retry-new')).toBe(true);
    expect(snapshotDb(retryDb).version).toBe(2);
    retryDb.close();

    const busyDb = openFullDb();
    await seedScaleDbAsync(busyDb);
    const busyBefore = snapshotDb(busyDb);
    const busyWrap = makeConflictDb(busyDb, 4);
    const busy = await handleEggMatching(
      makeRequest('POST', { action }), { DB: busyWrap.d1 } as Env, null, VIEWER, GROUP, NOW + 90_000,
    );
    expect(busy.status).toBe(409);
    expect(await busy.json()).toEqual({ ok: false, code: 'SYNC_BUSY', error: '蛋仓正在被其他人更新，请稍后再试', version: 4 });
    expect(busyWrap.calls()).toBe(4);
    const busyAfter = snapshotDb(busyDb);
    expect(busyAfter.version).toBe(4);
    expect(busyAfter.eggs.some((row) => row.eggId === 'cas-retry-new')).toBe(false);
    expect(busyAfter.eggs.map((row) => row.eggId)).toEqual(busyBefore.eggs.map((row) => row.eggId));
    busyDb.close();
  });
});

function smallState(seed: number): EggWorkflowState {
  const rand = (n: number) => {
    let x = (seed + 1) * 2654435761;
    x ^= x >>> 16;
    return Math.abs(x) % n;
  };
  const eggs: ProbeEgg[] = [];
  const keys = [VIEWER_KEY, 'uid:100002'];
  for (let index = 0; index < 22; index += 1) {
    const accountId = index % 5 === 0 ? 'acc-buyer' : index % 7 === 0 ? 'acc-other' : VIEWER;
    const key = KEY_OF[accountId];
    const egg = richEgg(index, `small-${seed}-${index}`, accountId, key);
    egg.parents = index % 3 === 0 ? parentsOf(`${seed}-${index}`, index % 6 === 0) : undefined;
    egg.greenNest = index % 6 === 0 ? true : undefined;
    egg.chuanwo = index % 9 === 0 ? true : undefined;
    egg.listed = index % 4 === 0;
    egg.status = index % 8 === 0 ? 'reserved' : index % 11 === 0 ? 'transferred' : 'available';
    egg.location = index % 6 === 0 ? 'home' : 'bag';
    egg.obtainedAt = index % 3 === 0 ? undefined : new Date(NOW - index * 10_000).toISOString();
    egg.labelSource = index % 5 === 0 ? 'system' : 'manual';
    egg.missingFromCapture = index % 13 === 0 ? true : undefined;
    eggs.push(egg);
  }
  // Add target-key viewer eggs under the alternative key too.
  eggs.push(probeEgg(`small-${seed}-alt-0`, VIEWER, 'uid:100002', { parents: parentsOf(`alt-${seed}`), labelSource: 'system' }));
  eggs.push(probeEgg(`small-${seed}-alt-1`, VIEWER, 'uid:100002', { obtainedAt: undefined }));
  // 旧行已具备自动挂出条件：stock-sync 后经 autoListStock 改成 listed=true，必须被轻读候选集纳入。
  for (const key of [VIEWER_KEY, 'uid:100002']) {
    eggs.push(probeEgg(`small-${seed}-autolist-${key === VIEWER_KEY ? 'a' : 'b'}`, VIEWER, key, {
      autoListEligible: true,
      listed: false,
      status: 'available',
      location: 'bag',
      nature: '固执',
      body: '大块头',
      voice: '婉转声',
      obtainedAt: new Date(NOW - 1234).toISOString(),
      heightCm: 31,
      weightGrams: 640,
      labelSource: 'system',
      missingFromCapture: undefined,
      listingOptOut: undefined,
    }));
  }

  const demands = [makeDemand(seed % 5), makeDemand((seed + 2) % 5)];
  const trades: WorkflowTrade[] = [];
  for (let index = 0; index < 8; index += 1) {
    const notifications: Array<{ id: string; tradeId: string; createdAt: number; status: string; error: string | null; leaseUntil: number }> = [];
    trades.push(makeTrade(index + (seed % 3) * 10, notifications));
  }
  return {
    ...emptyEggWorkflow(),
    eggs,
    demands,
    trades,
    lines: [{
      id: `small-line-${seed}`, accountId: VIEWER, eggGameId: 3001, nature: '平和', body: '大块头',
      voice: '婉转声', gameAccountKey: VIEWER_KEY, motherId: 'm1', fatherId: 'f1',
    }],
    watermarks: {
      [JSON.stringify([VIEWER, 'uid:100002', 'bag'])]: NOW - 50_000,
      [JSON.stringify([VIEWER, VIEWER_KEY, 'bag'])]: seed % 2 === 0 ? NOW - 100_000 : -1,
    },
    orders: { [JSON.stringify(VIEWER)]: [`small-${seed}-0`] },
    chances: { [VIEWER]: { balance: 1, grantedTotal: 1, claimedTotal: 0 } },
    gifts: [],
    legacyHistory: [],
    ...(rand(2) === 0 ? { bagSnapshotStale: { at: NOW - 999, reason: 'incomplete' as const } } : {}),
  };
}

async function seedSmallDb(state: EggWorkflowState): Promise<void> {
  const db = openFullDb();
  insertMembers(db);
  await createGroupState(asD1(db), { groupId: GROUP, state, now: NOW + 1000 });
  // schema fixture has no extra notification rows; reminders default exercise no-row path.
  db.close();
}

function randomIncomingEgg(seed: number, index: number, existingId?: string): Record<string, unknown> {
  const choices = [0, 1, 2, 3, 4];
  let x = (seed + 11) * 1103515245 + index * 12345;
  const pick = (n: number) => {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    return x % n;
  };
  const id = existingId ?? `rand-${seed}-${index}`;
  const location = pick(2) === 0 ? 'home' : 'bag';
  const labelSource = pick(3) === 0 ? 'manual' : pick(2) === 0 ? 'system' : 'unknown';
  const egg: Record<string, unknown> = {
    id,
    eggGameId: [3001, 3003, 3062][pick(3)],
    nature: pick(2) === 0 ? '固执' : '',
    body: pick(2) === 0 ? '大块头' : 'unknown',
    voice: pick(2) === 0 ? '+100' : 'unknown',
    location,
    provenance: pick(2) === 0 ? 'self-bred' : 'external',
    labelSource,
  };
  if (pick(2) === 0) egg.obtainedAt = new Date(NOW + pick(100) * 1000).toISOString();
  if (pick(2) === 0) egg.heightCm = 20 + pick(30);
  if (pick(2) === 0) egg.weightGrams = 400 + pick(500);
  if (pick(2) === 0) egg.itemConfId = 100000 + pick(50);
  if (pick(2) === 0) egg.greenNest = pick(2) === 0;
  if (pick(2) === 0) egg.parents = parentsOf(`rand-parent-${seed}-${index}`, pick(2) === 0);
  if (pick(5) === 0) egg.kind = choices[(seed + index) % choices.length] === 0 ? 'shiny' : 'special';
  if (pick(4) === 0) egg.listingOptOut = true;
  if (pick(6) === 0) egg.capturedEggId = `cap-${id}`;
  if (pick(3) === 0) egg.lastConfirmedAt = NOW + pick(80_000);
  return egg;
}

function randomAction(seed: number, state: EggWorkflowState): Record<string, unknown> {
  let x = (seed + 7) * 2246822519;
  const pick = (n: number) => {
    x = (x * 1664525 + 1013904223) & 0x7fffffff;
    return x % n;
  };
  const key = pick(2) === 0 ? VIEWER_KEY : 'uid:100002';
  const actorEggs = state.eggs.filter((egg) => egg.accountId === VIEWER && egg.gameAccountKey === key);
  if (pick(4) === 0) {
    const entries: unknown[] = [];
    const count = pick(5);
    for (let index = 0; index < count; index += 1) {
      const roll = pick(5);
      if (roll === 0) { entries.push(null); continue; }
      if (roll === 1) { entries.push({ id: 'missing-id', obtainedAt: '2026-12-22T00:00:00.000Z' }); continue; }
      const eggId = actorEggs.length && pick(2) === 0 ? actorEggs[pick(actorEggs.length)].id : `backfill-missing-${index}`;
      entries.push({
        id: eggId,
        obtainedAt: roll === 2 ? 'bad-date' : new Date(NOW + 100_000 + index * 1000).toISOString(),
      });
    }
    return { type: 'stock-backfill', gameAccountKey: key, eggs: entries };
  }
  const incoming: Record<string, unknown>[] = [];
  const used = new Set<string>();
  const count = pick(6);
  for (let index = 0; index < count; index += 1) {
    const reuse = actorEggs.length > 0 && pick(2) === 0 ? actorEggs[pick(actorEggs.length)].id : undefined;
    let id = reuse ?? `rand-${seed}-${index}`;
    if (used.has(id)) id = `rand-${seed}-${index}-x`;
    used.add(id);
    incoming.push(randomIncomingEgg(seed, index, id));
  }
  const action: Record<string, unknown> = {
    type: 'stock-sync',
    gameAccountKey: key,
    capturedAt: NOW + 60_000 + pick(70_000),
    complete: pick(2) === 0,
    eggs: incoming,
  };
  if (pick(2) === 0) action.homeComplete = pick(2) === 0;
  return action;
}

describe('stock-sync / stock-backfill 随机等价（旧 applyEggAction vs 新轻路径）', () => {
  test('20 组随机快照/回填：响应、version、meta 与所有蛋行逐项一致', async () => {
    for (let seed = 0; seed < 20; seed += 1) {
      const initial = smallState(seed);
      const actualDb = openFullDb();
      const expectedDb = openFullDb();
      insertMembers(actualDb);
      insertMembers(expectedDb);
      await createGroupState(asD1(actualDb), { groupId: GROUP, state: structuredClone(initial), now: NOW });
      await createGroupState(asD1(expectedDb), { groupId: GROUP, state: structuredClone(initial), now: NOW });
      const action = randomAction(seed, initial);
      const now = NOW + 200_000 + seed * 1000;
      let expected: Awaited<ReturnType<typeof legacyExpectedStock>>;
      let expectedError: Error | null = null;
      try {
        expected = await legacyExpectedStock(expectedDb, VIEWER, action, now);
      } catch (error) {
        expectedError = error as Error;
        expected = null as never;
      }
      const response = await handleEggMatching(
        makeRequest('POST', { action }),
        { DB: asD1(actualDb) } as Env,
        null, VIEWER, GROUP, now,
      );
      if (expectedError) {
        expect(response.status, `seed ${seed}`).toBe(400);
        const body = await response.json() as { error?: string };
        expect(body.error, `seed ${seed}`).toBe(expectedError.message);
        expect(snapshotDb(actualDb), `seed ${seed} unchanged on error`).toEqual(snapshotDb(expectedDb));
      } else {
        expect(response.status, `seed ${seed}`).toBe(200);
        const body = await response.json() as Record<string, unknown>;
        expect(body, `seed ${seed} body`).toEqual(expected.body);
        expectStorageEquivalent(snapshotDb(actualDb), expected.snapshot);
      }
      actualDb.close();
      expectedDb.close();
    }
  }, 60_000);

  test('legacy meta（$.eggs 仍在）走完整兜底：stock-sync 等价旧 applyEggAction', async () => {
    const actualDb = openFullDb();
    const expectedDb = openFullDb();
    for (const db of [actualDb, expectedDb]) {
      insertMembers(db);
      const legacy = [
        probeEgg('legacy-sync-viewer', VIEWER, VIEWER_KEY, { parents: parentsOf('legacy-sync-viewer') }),
        probeEgg('legacy-sync-other', 'acc-buyer', KEY_OF['acc-buyer'], { listed: true }),
      ];
      const meta = { ...emptyEggWorkflow(), demands: [makeDemand(0)], trades: [] };
      db.prepare(
        `INSERT INTO egg_matching_groups (group_id, version, state_json, mutation_id, updated_at)
         VALUES (?, 5, ?, '', ?)`,
      ).run(GROUP, JSON.stringify({ ...meta, eggs: legacy }), NOW);
    }
    const action = {
      type: 'stock-sync', gameAccountKey: VIEWER_KEY, capturedAt: NOW + 10_000, complete: true,
      eggs: [{ id: 'legacy-sync-viewer', eggGameId: 3001, location: 'bag', nature: '', body: 'unknown', voice: 'unknown' }],
    };
    const expected = await legacyExpectedStock(expectedDb, VIEWER, action, NOW + 10_000);
    // legacyExpectedStock reads through loadGroupState which merges $.eggs and writes child rows on plan.
    const response = await handleEggMatching(
      makeRequest('POST', { action }), { DB: asD1(actualDb) } as Env, null, VIEWER, GROUP, NOW + 10_000,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(expected.body);
    expect(snapshotDb(actualDb)).toEqual(expected.snapshot);
    actualDb.close();
    expectedDb.close();
  });
});

describe('readReminderStatus 索引化后行为等价', () => {
  test('通知行按 trade×createdAt 建索引，不改变排序、状态映射与无匹配语义', async () => {
    const db = openFullDb();
    insertMembers(db);
    const trades: WorkflowTrade[] = [];
    for (let index = 0; index < 120; index += 1) {
      trades.push(makeTrade(index * 10, []));
    }
    // Ensure every 10th trade has reminderAt matching one inserted notification.
    const state: EggWorkflowState = { ...emptyEggWorkflow(), trades, demands: [makeDemand(0)], eggs: [] };
    await createGroupState(asD1(db), { groupId: GROUP, state, now: NOW });
    const insert = db.prepare(
      `INSERT INTO egg_patrol_notifications
         (id, group_id, binding_version, trade_id, side, uid, actor_id, payload_json, status, next_at, created_at, lease_until, error_code)
       VALUES (?, ?, 'binding-1', ?, 'reminder', '100001', 'acc-seller', '{}', ?, ?, ?, ?, ?)`,
    );
    const statuses = ['pending', 'sent', 'failed', 'leased'];
    for (let index = 0; index < 120; index += 2) {
      const trade = trades[index];
      if (!trade.reminderAt) continue;
      const status = statuses[index % statuses.length];
      insert.run(`n-${index}`, GROUP, trade.id, status, trade.reminderAt + 123, trade.reminderAt, 0,
        status === 'failed' ? null : status === 'leased' ? 'unbound' : null);
      insert.run(`n-${index}-wrong`, GROUP, trade.id, 'failed', trade.reminderAt, trade.reminderAt - 1, 0, null);
    }
    const d1 = asD1(db);
    const rows = await d1.prepare(`SELECT trade_id, created_at, status, error_code, lease_until
      FROM egg_patrol_notifications WHERE group_id = ? AND side = 'reminder' ORDER BY created_at DESC`)
      .bind(GROUP).all<{ trade_id: string; created_at: number; status: string; error_code: string | null; lease_until: number }>();
    const legacy = state.trades.flatMap((trade) => {
      const row = rows.results.find((r) => r.trade_id === trade.id && r.created_at === trade.reminderAt);
      if (!row) return [];
      const status = row.status === 'sent' ? 'sent' : row.error_code === 'unbound' ? 'unbound'
        : row.status === 'failed' || row.status === 'leased' && row.lease_until < Date.now() ? 'failed' : 'pending';
      return [{ tradeId: trade.id, reminderAt: row.created_at, status }];
    });
    expect(await readReminderStatus(d1, GROUP, state)).toEqual(legacy);
    db.close();
  });
});
