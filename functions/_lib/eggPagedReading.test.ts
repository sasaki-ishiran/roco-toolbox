// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { handleEggMatching, handleEggMatchingEggs } from './eggMatching';
import { createGroupState, loadGroupState } from './eggGroupState';
import { asD1, openFullDb, type SqliteDatabase } from './market/testing/sqliteD1';
import type { Env } from './util';
import type { EggWorkflowState, WorkflowEgg, WorkflowTrade } from '../../src/shared/eggWorkflow';
import { emptyEggWorkflow } from '../../src/shared/eggWorkflow';
import { createDemand } from '../../src/shared/eggMatching';
import { applyEggChanges, type EggChanges } from '../../src/shared/eggPages';

/**
 * T-20261222-04 二期：轻量 meta + keyset 分页蛋 + 轻量写补丁。
 * 生产规模 2507 / 10,000 夹具只读内存 SQLite；兼容旧默认 GET/POST 仍由 T-03 既有测试覆盖。
 */

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const GROUP = 'g1';
const VIEWER = 'acc-seller';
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

const eggOf = (id: string, accountId: string, key: string, index: number, overrides: Partial<ProbeEgg> = {}): ProbeEgg => ({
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
  lastConfirmedAt: NOW - index,
  heightCm: 30 + (index % 9) * 2,
  weightGrams: 1200 + (index % 7) * 150,
  __eggProbe: 'egg-paged-test',
  ...overrides,
});

function insertMembers(db: SqliteDatabase, groupId = GROUP): void {
  const statement = db.prepare('INSERT OR IGNORE INTO mother_group_members (group_id, account_id, display_name, joined_at) VALUES (?, ?, ?, ?)');
  for (const accountId of MEMBERS) statement.run(groupId, accountId, `成员-${accountId}`, NOW);
}

function buildState(totalEggs: number, groupId = GROUP): { state: EggWorkflowState; visibleCount: number; viewerCount: number; supplyCount: number; privateIds: string[] } {
  const eggs: ProbeEgg[] = [];
  for (let index = 0; index < 691; index += 1) {
    const egg = eggOf(`viewer-egg-${index}`, VIEWER, VIEWER_KEY, index);
    if (index === 1) egg.status = 'reserved';
    if (index === 2) egg.location = 'home';
    if (index % 13 === 0) egg.listed = true;
    if (index % 17 === 0) delete egg.__eggProbe; // 不改结构，仅验证原始字符串拼接不依赖 probe
    eggs.push(egg);
  }
  const others = totalEggs - 5 - 691;
  const otherAccounts = ['acc-buyer', 'acc-other', 'acc-4', 'acc-5'];
  let supplyLeft = 64;
  let seq = 1000;
  for (let local = 0; local < others; local += 1) {
    const accountId = otherAccounts[local % otherAccounts.length];
    const egg = eggOf(`${accountId}-egg-${local}`, accountId, KEY_OF[accountId], seq);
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
  for (let index = 0; index < 5; index += 1) {
    eggs.push(eggOf(`outsider-egg-${index}`, 'acc-outsider', KEY_OF['acc-outsider'], 3000 + index, {
      listed: true, status: 'available',
    }));
  }
  const demands = Array.from({ length: 40 }, (_, index) => createDemand({
    id: `demand-${index}`,
    groupId,
    demanderAccountId: MEMBERS[index % MEMBERS.length],
    eggGameId: [3001, 3003, 3062, 3227][index % 4],
    natures: ['平和'],
    body: index % 3 === 0 ? '大块头' : '',
    voice: index % 4 === 0 ? '婉转声' : '',
    quantity: 1 + (index % 3),
  }));
  const trades: WorkflowTrade[] = Array.from({ length: 24 }, (_, index) => {
    const give = eggOf(`give-${index}`, MEMBERS[index % MEMBERS.length], VIEWER_KEY, index);
    delete give.__eggProbe;
    return {
      id: `trade-${index}`,
      groupId,
      demandId: `demand-${index}`,
      supplierAccountId: MEMBERS[index % MEMBERS.length],
      demanderAccountId: MEMBERS[(index + 1) % MEMBERS.length],
      give,
      receive: null,
      type: 'spot',
      status: index % 4 === 0 ? 'accepted' : 'proposed',
      placed: false,
      createdAt: NOW - index * 2000,
    };
  });
  const lines = Array.from({ length: 60 }, (_, index) => ({
    id: `line-${index}`,
    accountId: MEMBERS[index % MEMBERS.length],
    eggGameId: 3001,
    nature: '平和',
    body: '大块头' as const,
    voice: '婉转声' as const,
    gameAccountKey: KEY_OF[MEMBERS[index % MEMBERS.length]],
    motherId: `lm-${index}`,
    fatherId: `lf-${index}`,
  }));
  const state: EggWorkflowState = {
    ...emptyEggWorkflow(),
    demands,
    trades,
    lines,
    eggs,
    chances: { [VIEWER]: { balance: 2, grantedTotal: 4, claimedTotal: 2 } },
    orders: { [JSON.stringify(VIEWER)]: ['viewer-egg-0'] },
    watermarks: { [JSON.stringify([VIEWER, VIEWER_KEY, 'bag'])]: NOW - 1000 },
  };
  return {
    state,
    visibleCount: 691 + 64,
    viewerCount: 691,
    supplyCount: 64,
    privateIds: ['acc-buyer-egg-97', 'acc-other-egg-98', 'outsider-egg-0'].filter((id) => id !== 'outsider-egg-0'),
  };
}

interface Seeded {
  db: SqliteDatabase;
  visibleCount: number;
  privateIds: string[];
}

async function seed(totalEggs: number, groupId = GROUP, viewer = VIEWER): Promise<Seeded> {
  const db = openFullDb();
  insertMembers(db, groupId);
  const fixture = buildState(totalEggs, groupId);
  await createGroupState(asD1(db), { groupId, state: fixture.state, now: NOW });
  // 异常/边界行：坏 JSON、非对象、非成员 listed、listed 真值非布尔。都不得出错或泄露。
  const insertRaw = db.prepare('INSERT INTO egg_matching_group_eggs (group_id, account_id, egg_id, ord, data_json) VALUES (?, ?, ?, ?, ?)');
  insertRaw.run(groupId, viewer, 'bad-json', 900001, '{not json');
  insertRaw.run(groupId, viewer, 'json-array', 900002, '[1,2,3]');
  insertRaw.run(groupId, 'acc-outsider', 'outsider-listed-row', 900003, JSON.stringify({
    id: 'outsider-listed-row', accountId: 'acc-outsider', gameAccountKey: KEY_OF['acc-outsider'], listed: true, status: 'available',
  }));
  insertRaw.run(groupId, 'acc-buyer', 'odd-truthy-listed', 900004, JSON.stringify({
    id: 'odd-truthy-listed', accountId: 'acc-buyer', gameAccountKey: KEY_OF['acc-buyer'], listed: 1, status: 'available',
  }));
  return { db, visibleCount: fixture.visibleCount + 1, privateIds: fixture.privateIds };
}

const envOf = (db: SqliteDatabase): Env => ({ DB: asD1(db) } as unknown as Env);

function groupRequest(groupId: string, suffix = '', method = 'GET', body?: unknown): Request {
  return new Request(`https://example.com/api/collection-groups/${groupId}/egg-matching${suffix}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
}

async function callRoute(db: SqliteDatabase, suffix = '', method = 'GET', body?: unknown, groupId = GROUP, viewer = VIEWER): Promise<Response> {
  return handleEggMatching(groupRequest(groupId, suffix, method, body), envOf(db), null, viewer, groupId, NOW);
}

async function callEggs(db: SqliteDatabase, query = '', groupId = GROUP, viewer = VIEWER): Promise<Response> {
  return handleEggMatchingEggs(groupRequest(groupId, `/eggs${query}`), envOf(db), null, viewer, groupId);
}

async function jsonOf(response: Response): Promise<Record<string, any>> {
  return (await response.json()) as Record<string, any>;
}

/** 按默认 limit 跟随 nextCursor 读完一份快照。 */
async function readAllPages(db: SqliteDatabase, version: number, limit?: number, groupId = GROUP): Promise<{ eggs: WorkflowEgg[]; pages: number; versions: number[] }> {
  const eggs: WorkflowEgg[] = [];
  const versions: number[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const params = new URLSearchParams();
    if (limit !== undefined) params.set('limit', String(limit));
    if (cursor) params.set('cursor', cursor); else params.set('version', String(version));
    const response = await callEggs(db, `?${params.toString()}`, groupId);
    expect(response.status, `page ${pages + 1}`).toBe(200);
    const body = await jsonOf(response);
    expect(body.ok).toBe(true);
    versions.push(body.version);
    eggs.push(...(body.eggs as WorkflowEgg[]));
    cursor = body.nextCursor as string | null;
    pages += 1;
    if (pages > 500) throw new Error('pagination loop');
  } while (cursor);
  return { eggs, pages, versions };
}

const EMPTY_CHANGES: EggChanges = { upserted: [], patched: [], deleted: [], appended: [] };

describe('AC-PAGE-01 服务端：轻量 meta + keyset 分页蛋', () => {
  test('2507 夹具：meta 只回轻量 state（eggs=[]），与旧全量 GET 除 eggs 外逐字段相等，不泄露私有蛋/坏行', async () => {
    const { db, visibleCount, privateIds } = await seed(2507);
    expect(visibleCount).toBe(756); // 691 本人 + 64 listed available + 1 条 listed 真值(1)
    const legacyRes = await callRoute(db);
    expect(legacyRes.status).toBe(200);
    const legacy = await jsonOf(legacyRes);
    expect(Number.isSafeInteger(legacy.version)).toBe(true);
    expect(legacy.version).toBeGreaterThanOrEqual(0);
    expect(legacy.state.eggs).toHaveLength(visibleCount);

    const metaRes = await callRoute(db, '?view=meta');
    expect(metaRes.status).toBe(200);
    const meta = await jsonOf(metaRes);
    expect(meta.ok).toBe(true);
    expect(meta.version).toBe(legacy.version);
    expect(meta.state.eggs).toEqual([]);
    expect(meta.eggPaging).toEqual({ limit: 100, maxLimit: 200, total: visibleCount });
    const { eggs: _legacyEggs, ...legacyMetaFields } = legacy.state;
    const { eggs: _metaEggs, ...metaFields } = meta.state;
    expect(metaFields).toEqual(legacyMetaFields);
    const text = JSON.stringify(meta);
    expect(text).not.toContain('__eggProbe');
    for (const id of [...privateIds, 'acc-buyer-egg-97', 'acc-other-egg-98', 'outsider-egg-0', 'outsider-listed-row']) {
      expect(text).not.toContain(`"${id}"`);
    }
    // 轻量 meta 明显小于全量
    expect(text.length).toBeLessThan(JSON.stringify(legacy).length / 2);

    // 旧默认 GET 仍完整兼容
    expect(legacy.state.eggs.find((egg: WorkflowEgg) => egg.id === 'outsider-listed-row')).toBeUndefined();
    expect(legacy.state.eggs.some((egg: WorkflowEgg) => egg.id === 'odd-truthy-listed')).toBe(true);
  });

  test('分页：默认 limit=100，跟随 nextCursor 无重无漏，聚合结果与旧全量 GET 的 eggs 数组 deep-equal（含顺序）', async () => {
    const { db, visibleCount, privateIds } = await seed(2507);
    const legacy = await jsonOf(await callRoute(db));
    const meta = await jsonOf(await callRoute(db, '?view=meta'));

    const firstRes = await callEggs(db, `?version=${meta.version}`);
    expect(firstRes.status).toBe(200);
    const first = await jsonOf(firstRes);
    expect(first.version).toBe(meta.version);
    expect(first.limit).toBe(100);
    expect(first.eggs).toHaveLength(100);
    expect(typeof first.nextCursor).toBe('string');

    const { eggs, pages, versions } = await readAllPages(db, meta.version);
    expect(pages).toBe(Math.ceil(visibleCount / 100));
    expect(versions.every((value) => value === meta.version)).toBe(true);
    expect(eggs).toEqual(legacy.state.eggs);
    expect(eggs.map((egg) => `${egg.accountId}:${egg.id}`).length).toBe(new Set(eggs.map((egg) => `${egg.accountId}:${egg.id}`)).size);
    expect(eggs.filter((egg) => egg.accountId === VIEWER)).toHaveLength(691);
    const others = eggs.filter((egg) => egg.accountId !== VIEWER);
    expect(others).toHaveLength(65);
    expect(others.every((egg) => egg.listed === true || (egg.listed as unknown) === 1)).toBe(true);
    expect(others.every((egg) => egg.status === 'available')).toBe(true);
    for (const id of privateIds) expect(eggs.find((egg) => egg.id === id)).toBeUndefined();
    expect(eggs.find((egg) => egg.id === 'bad-json' || egg.id === 'json-array' || egg.id === 'outsider-listed-row')).toBeUndefined();

    // limit=200（硬上限）也允许，且页数更少
    const maxPage = await jsonOf(await callEggs(db, `?version=${meta.version}&limit=200`));
    expect(maxPage.eggs).toHaveLength(200);
    const all200 = await readAllPages(db, meta.version, 200);
    expect(all200.pages).toBe(Math.ceil(visibleCount / 200));
    expect(all200.eggs).toEqual(legacy.state.eggs);
  });

  test('limit 非法/越界 → 400 INVALID_LIMIT，不返回任何蛋；缺省 100、上限 200 合法', async () => {
    const { db } = await seed(300);
    const meta = await jsonOf(await callRoute(db, '?view=meta'));
    for (const limit of ['0', '-1', 'abc', '1.5', '201', '1000', '1e2', ' 100', '+100', '999999999999999999999999999']) {
      const res = await callEggs(db, `?version=${meta.version}&limit=${encodeURIComponent(limit)}`);
      expect(res.status, `limit=${limit}`).toBe(400);
      const body = await jsonOf(res);
      expect(body.code).toBe('INVALID_LIMIT');
      expect(body.eggs).toBeUndefined();
    }
    for (const limit of ['1', '100', '200']) {
      const res = await callEggs(db, `?version=${meta.version}&limit=${limit}`);
      expect(res.status, `limit=${limit}`).toBe(200);
      const body = await jsonOf(res);
      expect(body.limit).toBe(Number(limit));
      expect(body.eggs.length).toBeLessThanOrEqual(Number(limit));
    }
  });

  test('cursor 非法/跨组/伪造 → 400 INVALID_CURSOR 且不返回蛋；跨组绝不读到别组数据', async () => {
    const { db } = await seed(400);
    const meta = await jsonOf(await callRoute(db, '?view=meta'));
    const page1 = await jsonOf(await callEggs(db, `?version=${meta.version}&limit=10`));
    const cursor = page1.nextCursor as string;
    const encode = (value: unknown): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
    const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Record<string, unknown>;

    const badCursors = [
      'not-a-cursor!!', 'e30', encode([]), encode({}), encode({ ...decoded, t: 'eggpage2' }),
      encode({ ...decoded, g: 'another-group' }), encode({ ...decoded, v: -1 }), encode({ ...decoded, o: -5 }),
      encode({ ...decoded, o: '10' }), encode({ ...decoded, a: '' }), encode({ ...decoded, i: 12 }),
    ];
    for (const bad of badCursors) {
      const res = await callEggs(db, `?limit=10&cursor=${encodeURIComponent(bad)}`);
      expect(res.status, bad.slice(0, 30)).toBe(400);
      const body = await jsonOf(res);
      expect(body.code).toBe('INVALID_CURSOR');
      expect(body.eggs).toBeUndefined();
    }
    // cursor 与显式 version 不一致 → 非法
    const mismatch = await callEggs(db, `?limit=10&version=${meta.version + 1}&cursor=${encodeURIComponent(cursor)}`);
    expect(mismatch.status).toBe(400);
    expect((await jsonOf(mismatch)).code).toBe('INVALID_CURSOR');
    // version 非法
    for (const version of ['abc', '-1', '1.5']) {
      const res = await callEggs(db, `?version=${encodeURIComponent(version)}`);
      expect(res.status).toBe(400);
      expect((await jsonOf(res)).code).toBe('INVALID_VERSION');
    }
    // 跨组：B 组有自己数据；带 A 组游标访问 B 组 → 400 且无蛋；B 组正常分页也只有自己的蛋
    const otherGroup = 'g-other';
    insertMembers(db, otherGroup);
    const otherState: EggWorkflowState = {
      ...emptyEggWorkflow(),
      eggs: [
        eggOf('other-group-egg-1', 'acc-buyer', KEY_OF['acc-buyer'], 0),
        eggOf('other-group-egg-2', VIEWER, VIEWER_KEY, 1),
      ],
    };
    await createGroupState(asD1(db), { groupId: otherGroup, state: otherState, now: NOW });
    const cross = await callEggs(db, `?limit=10&cursor=${encodeURIComponent(cursor)}`, otherGroup);
    expect(cross.status).toBe(400);
    const crossText = await cross.text();
    expect(crossText).not.toContain('other-group-egg');
    expect(crossText).not.toContain('viewer-egg');
    const own = await jsonOf(await callEggs(db, '?limit=10', otherGroup));
    expect(own.eggs.map((egg: WorkflowEgg) => egg.id)).toEqual(['other-group-egg-2']);
    // 伪造极大位置：只会在本组可见集内得到空页，不会泄露
    const forged = encode({ ...decoded, o: 999999999 });
    const forgedRes = await callEggs(db, `?limit=10&version=${meta.version}&cursor=${encodeURIComponent(forged)}`);
    expect(forgedRes.status).toBe(200);
    const forgedBody = await jsonOf(forgedRes);
    expect(forgedBody.eggs).toEqual([]);
    expect(forgedBody.nextCursor).toBeNull();
  });

  test('版本漂移：旧游标/旧 version → 409 EGG_PAGE_STALE + 当前 version 且无蛋；从新 meta 重拉得到一致新快照', async () => {
    const { db, visibleCount } = await seed(2507);
    const meta = await jsonOf(await callRoute(db, '?view=meta'));
    const page1 = await jsonOf(await callEggs(db, `?version=${meta.version}&limit=100`));
    const oldCursor = page1.nextCursor as string;

    const sync = await callRoute(db, '?view=patch', 'POST', {
      action: {
        type: 'stock-sync', gameAccountKey: VIEWER_KEY, capturedAt: NOW + 5000, complete: false, homeComplete: false,
        eggs: [{ id: 'drift-new-egg', eggGameId: 3062, nature: '固执', body: '大块头', voice: '+100', location: 'bag', provenance: 'self-bred', labelSource: 'system', obtainedAt: new Date(NOW).toISOString() }],
      },
    });
    expect(sync.status).toBe(200);
    const synced = await jsonOf(sync);
    expect(synced.version).toBe(meta.version + 1);

    for (const query of [
      `?limit=100&cursor=${encodeURIComponent(oldCursor)}`,
      `?limit=100&version=${meta.version}`,
    ]) {
      const res = await callEggs(db, query);
      expect(res.status).toBe(409);
      const body = await jsonOf(res);
      expect(body.code).toBe('EGG_PAGE_STALE');
      expect(body.version).toBe(meta.version + 1);
      expect(body.eggs).toBeUndefined();
      expect(body.nextCursor).toBeUndefined();
    }

    const newMeta = await jsonOf(await callRoute(db, '?view=meta'));
    expect(newMeta.version).toBe(meta.version + 1);
    expect(newMeta.eggPaging.total).toBe(visibleCount + 1);
    const legacy = await jsonOf(await callRoute(db));
    const all = await readAllPages(db, newMeta.version);
    expect(all.eggs).toEqual(legacy.state.eggs);
    expect(all.eggs.filter((egg) => egg.accountId === VIEWER)).toHaveLength(692);
    expect(all.eggs[all.eggs.length - 1].id).toBe('drift-new-egg');
  });

  test('同 ord 多行也能 keyset 稳定分页（不重不漏，含一条不可见同 ord 行）', async () => {
    const db = openFullDb();
    insertMembers(db, GROUP);
    const eggs: ProbeEgg[] = Array.from({ length: 7 }, (_, index) => eggOf(`tie-egg-${index}`, VIEWER, VIEWER_KEY, index));
    const state: EggWorkflowState = { ...emptyEggWorkflow(), eggs };
    await createGroupState(asD1(db), { groupId: GROUP, state, now: NOW });
    db.prepare('UPDATE egg_matching_group_eggs SET ord = 7 WHERE group_id = ?').run(GROUP);
    db.prepare('INSERT INTO egg_matching_group_eggs (group_id, account_id, egg_id, ord, data_json) VALUES (?, ?, ?, ?, ?)').run(
      GROUP, 'acc-buyer', 'tie-hidden-private', 7,
      JSON.stringify({ id: 'tie-hidden-private', accountId: 'acc-buyer', gameAccountKey: KEY_OF['acc-buyer'], listed: false, status: 'available' }),
    );
    const meta = await jsonOf(await callRoute(db, '?view=meta'));
    expect(meta.eggPaging.total).toBe(7);
    const all = await readAllPages(db, meta.version, 2);
    expect(all.pages).toBe(4);
    expect(all.eggs.map((egg) => egg.id)).toEqual(['tie-egg-0', 'tie-egg-1', 'tie-egg-2', 'tie-egg-3', 'tie-egg-4', 'tie-egg-5', 'tie-egg-6']);
    expect(all.eggs.some((egg) => egg.id === 'tie-hidden-private')).toBe(false);
  });

  test('旧结构 meta（$.eggs 仍在、子表为空）meta / 分页 / 兜底补丁都不丢蛋', async () => {
    const db = openFullDb();
    insertMembers(db, GROUP);
    const legacyEggs: ProbeEgg[] = [
      eggOf('legacy-own-1', VIEWER, VIEWER_KEY, 0),
      eggOf('legacy-own-2', VIEWER, VIEWER_KEY, 1, { listed: true }),
      eggOf('legacy-buyer-listed', 'acc-buyer', KEY_OF['acc-buyer'], 2, { listed: true, status: 'available' }),
      eggOf('legacy-buyer-private', 'acc-buyer', KEY_OF['acc-buyer'], 3, { listed: false }),
    ];
    const state: EggWorkflowState = { ...emptyEggWorkflow(), eggs: legacyEggs };
    await createGroupState(asD1(db), { groupId: GROUP, state, now: NOW });
    // 还原成旧结构：state_json 里带 $.eggs，子表清空（模拟未迁移/恢复备份）。
    const metaJson = JSON.stringify({ ...emptyEggWorkflow(), eggs: legacyEggs });
    db.prepare('UPDATE egg_matching_groups SET state_json = ? WHERE group_id = ?').run(metaJson, GROUP);
    db.prepare('DELETE FROM egg_matching_group_eggs WHERE group_id = ?').run(GROUP);

    const legacy = await jsonOf(await callRoute(db));
    expect(legacy.state.eggs.map((egg: WorkflowEgg) => egg.id)).toEqual(['legacy-own-1', 'legacy-own-2', 'legacy-buyer-listed']);

    const meta = await jsonOf(await callRoute(db, '?view=meta'));
    expect(meta.state.eggs).toEqual([]);
    expect(meta.eggPaging.total).toBe(3);
    const all = await readAllPages(db, meta.version, 2);
    expect(all.eggs.map((egg) => egg.id)).toEqual(['legacy-own-1', 'legacy-own-2', 'legacy-buyer-listed']);
    expect(all.eggs).toEqual(legacy.state.eggs);

    // legacy 兜底写路径（full）在 patch 模式下也返回可合并补丁
    const patchRes = await callRoute(db, '?view=patch', 'POST', {
      action: {
        type: 'stock-sync', gameAccountKey: VIEWER_KEY, capturedAt: NOW + 1000, complete: false, homeComplete: false,
        eggs: [{ id: 'legacy-new', eggGameId: 3001, nature: '平和', body: '大块头', voice: '婉转声', location: 'bag', provenance: 'self-bred', labelSource: 'system' }],
      },
    });
    expect(patchRes.status).toBe(200);
    const patched = await jsonOf(patchRes);
    expect(patched.version).toBe(meta.version + 1);
    expect(patched.state.eggs).toEqual([]);
    const merged = applyEggChanges(legacy.state.eggs, patched.eggChanges as EggChanges);
    const freshLegacy = await jsonOf(await callRoute(db));
    expect(merged).toEqual(freshLegacy.state.eggs);
    expect(merged.some((egg) => egg.id === 'legacy-new')).toBe(true);
    // 写入后旧结构应已被迁移掉（state_json 不再含 $.eggs），新 meta/分页可走轻路径
    const freshMeta = await jsonOf(await callRoute(db, '?view=meta'));
    expect(freshMeta.eggPaging.total).toBe(4);
    expect((await readAllPages(db, freshMeta.version)).eggs).toEqual(freshLegacy.state.eggs);
  });

  test('未初始化旧组：meta/分页自动初始化且不报错；非成员 403', async () => {
    const db = openFullDb();
    insertMembers(db, GROUP);
    // 尚无 egg_matching_groups 行（旧组未迁移）
    const metaRes = await callRoute(db, '?view=meta');
    expect(metaRes.status).toBe(200);
    const meta = await jsonOf(metaRes);
    expect(meta.version).toBeGreaterThanOrEqual(0);
    expect(meta.eggPaging.total).toBe(0);
    const page = await callEggs(db, `?version=${meta.version}`);
    expect(page.status).toBe(200);
    expect((await jsonOf(page)).eggs).toEqual([]);
    expect((await callRoute(db, '?view=meta', 'GET', undefined, GROUP, 'acc-outsider')).status).toBe(403);
    expect((await callEggs(db, '', GROUP, 'acc-outsider')).status).toBe(403);
    expect((await callRoute(db, '?view=patch', 'POST', { baseVersion: meta.version, action: { type: 'label-many', ids: [] } }, GROUP, 'acc-outsider')).status).toBe(403);
  });
});

describe('AC-PAGE-03 / AC-PAGE-05 服务端：轻量写补丁 + 规模夹具', () => {
  test('stock-sync?view=patch：响应 state.eggs=[]，仅变更蛋补丁；合并后与同版本全量 GET deep-equal；旧默认 POST 仍全量', async () => {
    const { db, visibleCount } = await seed(2507);
    const base = await jsonOf(await callRoute(db));
    const before = base.state.eggs as WorkflowEgg[];
    const baseVersion = base.version as number;
    const action = {
      type: 'stock-sync', gameAccountKey: VIEWER_KEY, capturedAt: NOW + 6000, complete: false, homeComplete: false,
      eggs: [{ id: 'patch-new-1', eggGameId: 3062, nature: '固执', body: '大块头', voice: '+100', location: 'bag', provenance: 'self-bred', labelSource: 'system', obtainedAt: new Date(NOW).toISOString(), heightCm: 33.2, weightGrams: 711, itemConfId: 100002 }],
    };
    const res = await callRoute(db, '?view=patch', 'POST', { action });
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    expect(body.version).toBe(baseVersion + 1);
    expect(body.state.eggs).toEqual([]);
    expect(body.state.trades).toEqual((await jsonOf(await callRoute(db))).state.trades);
    const changes = body.eggChanges as EggChanges;
    expect(changes.upserted.map((egg) => egg.id)).toEqual(['patch-new-1']);
    expect(changes.deleted).toEqual([]);
    expect(changes.appended).toHaveLength(1);
    const text = JSON.stringify(body);
    expect(text).not.toContain('viewer-egg-100');
    expect(text).not.toContain('acc-buyer-egg');
    const legacySize = (await (await callRoute(db)).text()).length;
    expect(text.length).toBeLessThan(legacySize / 3);
    const fresh = await jsonOf(await callRoute(db));
    expect(fresh.version).toBe(baseVersion + 1);
    expect(fresh.state.eggs).toHaveLength(visibleCount + 1);
    expect(applyEggChanges(before, changes)).toEqual(fresh.state.eggs);

    // 旧默认 POST（无 view）仍返回全量可见蛋：兼容旧客户端，且合并后的新全量是一致的
    const legacyPost = await callRoute(db, '', 'POST', {
      baseVersion: baseVersion + 1,
      action: { type: 'list', id: 'viewer-egg-0', listed: false },
    });
    expect(legacyPost.status).toBe(200);
    const legacyBody = await jsonOf(legacyPost);
    expect(legacyBody.state.eggs).toHaveLength(visibleCount + 1);
    expect(legacyBody.version).toBe(baseVersion + 2);

    // 空操作：重复同一 stock-sync 不写库、不 +version、空补丁
    const repeat = await callRoute(db, '?view=patch', 'POST', { action });
    expect(repeat.status).toBe(200);
    const repeatBody = await jsonOf(repeat);
    expect(repeatBody.version).toBe(baseVersion + 2);
    expect(repeatBody.state.eggs).toEqual([]);
    expect(repeatBody.eggChanges).toEqual(EMPTY_CHANGES);
  });

  test('stock-sync?view=patch 一次 691 个自有蛋入参：响应不含未变更自有蛋/他人蛋，补丁只含变更项，合并等于全量', async () => {
    const { db } = await seed(2507);
    const base = await jsonOf(await callRoute(db));
    const before = base.state.eggs as WorkflowEgg[];
    const baseVersion = base.version as number;
    const incoming = Array.from({ length: 691 }, (_, index) => ({
      id: `bulk-new-${index}`, eggGameId: 3062, nature: '固执', body: '大块头', voice: '+100', location: 'bag',
      provenance: 'self-bred', labelSource: 'system', obtainedAt: new Date(NOW + index * 1000).toISOString(),
      heightCm: 33.2, weightGrams: 711, itemConfId: 100002,
    }));
    const res = await callRoute(db, '?view=patch', 'POST', {
      action: { type: 'stock-sync', gameAccountKey: VIEWER_KEY, capturedAt: NOW + 90000, complete: false, homeComplete: false, eggs: incoming },
    });
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    expect(body.state.eggs).toEqual([]);
    const changes = body.eggChanges as EggChanges;
    expect(changes.upserted).toHaveLength(691);
    expect(changes.upserted.every((egg) => egg.id.startsWith('bulk-new-'))).toBe(true);
    expect(changes.appended).toHaveLength(691);
    const text = JSON.stringify(body);
    expect(text).not.toContain('viewer-egg-100');
    expect(text).not.toContain('"acc-buyer-egg-');
    const fresh = await jsonOf(await callRoute(db));
    expect(fresh.version).toBe(baseVersion + 1);
    expect(applyEggChanges(before, changes)).toEqual(fresh.state.eggs);
    expect(fresh.state.eggs.filter((egg: WorkflowEgg) => egg.accountId === VIEWER)).toHaveLength(691 + 691);
  });

  test('stock-sync?view=patch 691 个已有自有蛋重同步（新 lastConfirmedAt）：只回字段级增量，不重复回传整个蛋对象；合并等于全量', async () => {
    const { db } = await seed(2507);
    // 去掉测试探针字段（生产存储行没有）；让「只改 lastConfirmedAt」的增量场景与生产一致。
    db.prepare("UPDATE egg_matching_group_eggs SET data_json = json_remove(data_json, '$.__eggProbe') WHERE group_id = ? AND json_valid(data_json)").run(GROUP);
    db.prepare("UPDATE egg_matching_group_eggs SET data_json = json_set(data_json, '$.confidence', 'system') WHERE group_id = ? AND json_valid(data_json) AND json_extract(data_json, '$.labelSource') = 'system'").run(GROUP);
    const base = await jsonOf(await callRoute(db));
    const before = base.state.eggs as WorkflowEgg[];
    const capturedAt = NOW + 180000;
    const incoming = (base.state.eggs as WorkflowEgg[])
      .filter((egg) => egg.accountId === VIEWER)
      .map((egg) => ({ ...egg, lastConfirmedAt: capturedAt }));
    expect(incoming).toHaveLength(691);
    const res = await callRoute(db, '?view=patch', 'POST', {
      action: { type: 'stock-sync', gameAccountKey: VIEWER_KEY, capturedAt, complete: false, homeComplete: false, eggs: incoming },
    });
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    expect(body.version).toBe(base.version + 1);
    expect(body.state.eggs).toEqual([]);
    const changes = body.eggChanges as EggChanges;
    expect(changes.upserted).toEqual([]);
    expect(changes.deleted).toEqual([]);
    // 既有 691 颗被本次快照接手换到末尾（沿用 T-03 的 appendedKeys 语义）：只回 key，不重传整个蛋对象
    expect(changes.appended).toHaveLength(691);
    expect(changes.appended!.every((key) => key.includes('viewer-egg-'))).toBe(true);
    expect(changes.patched).toHaveLength(691);
    expect(changes.patched!.every((patch) => Object.keys(patch.set).length === 1 && patch.set.lastConfirmedAt === capturedAt && patch.unset === undefined)).toBe(true);
    const text = JSON.stringify(body);
    // 不是全量蛋对象：只有 id + 变化的 lastConfirmedAt（没有 accountId 等整蛋字段重复 691 份）
    expect(text).not.toContain('"parents"');
    expect(text).not.toContain('"__eggProbe"');
    const legacyText = await (await callRoute(db)).text();
    expect(text.length).toBeLessThan(legacyText.length * 0.6);
    const fresh = await callRoute(db);
    const freshBody = await fresh.json() as Record<string, any>;
    expect(applyEggChanges(before, changes)).toEqual(freshBody.state.eggs);
    expect(freshBody.version).toBe(base.version + 1);
    expect((freshBody.state.eggs as WorkflowEgg[]).find((egg) => egg.id === 'viewer-egg-5')?.lastConfirmedAt).toBe(capturedAt);
  });

  test('stock-backfill?view=patch：只补空 obtainedAt 的变更蛋补丁；合并等于全量', async () => {
    const { db } = await seed(2507);
    // 清掉几颗本人背包蛋的 obtainedAt 作为回填目标（初始 fixture 未写 obtainedAt，全部为空；仍只处理入参命中项）
    const base = await jsonOf(await callRoute(db));
    const before = base.state.eggs as WorkflowEgg[];
    const baseVersion = base.version as number;
    const res = await callRoute(db, '?view=patch', 'POST', {
      action: {
        type: 'stock-backfill', gameAccountKey: VIEWER_KEY,
        eggs: [
          { id: 'viewer-egg-13', obtainedAt: new Date(NOW + 10000).toISOString() },
          { id: 'viewer-egg-26', obtainedAt: new Date(NOW + 20000).toISOString() },
          { id: 'viewer-egg-39', obtainedAt: new Date(NOW + 30000).toISOString() },
          { id: 'viewer-egg-2', obtainedAt: new Date(NOW + 40000).toISOString() },
          null,
        ],
      },
    });
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    expect(body.version).toBe(baseVersion + 1);
    expect(body.state.eggs).toEqual([]);
    const changes = body.eggChanges as EggChanges;
    // 已存在可见蛋走字段级增量（不重复回传整个蛋对象）
    expect(changes.upserted).toEqual([]);
    expect((changes.patched ?? []).map((patch) => patch.id)).toEqual(['viewer-egg-13', 'viewer-egg-26', 'viewer-egg-39']);
    expect((changes.patched ?? []).every((patch) => Object.keys(patch.set).length === 1 && typeof patch.set.obtainedAt === 'string' && patch.unset === undefined)).toBe(true);
    expect(changes.deleted).toEqual([]);
    expect(changes.appended).toEqual([]);
    const fresh = await jsonOf(await callRoute(db));
    expect(applyEggChanges(before, changes)).toEqual(fresh.state.eggs);

    // 再次回填：无变化 → 不 +version、空补丁
    const again = await jsonOf(await callRoute(db, '?view=patch', 'POST', {
      action: { type: 'stock-backfill', gameAccountKey: VIEWER_KEY, eggs: [{ id: 'viewer-egg-13', obtainedAt: new Date(NOW + 99000).toISOString() }] },
    }));
    expect(again.version).toBe(baseVersion + 1);
    expect(again.eggChanges).toEqual(EMPTY_CHANGES);
  });

  test('普通状态机动作?view=patch：list/label 等只回变更蛋；publish 只回 meta；空操作不 +version；409 仍带 version', async () => {
    const { db, visibleCount } = await seed(2507);
    const base = await jsonOf(await callRoute(db));
    const before = base.state.eggs as WorkflowEgg[];
    const v0 = base.version as number;

    const listed = await jsonOf(await callRoute(db, '?view=patch', 'POST', {
      baseVersion: v0,
      action: { type: 'list', id: 'viewer-egg-5', listed: true },
    }));
    expect(listed.version).toBe(v0 + 1);
    expect(listed.state.eggs).toEqual([]);
    expect((listed.eggChanges as EggChanges).upserted.map((egg) => egg.id)).toEqual(['viewer-egg-5']);
    expect((listed.eggChanges as EggChanges).appended).toEqual([]);
    const afterList = await jsonOf(await callRoute(db));
    expect(applyEggChanges(before, listed.eggChanges as EggChanges)).toEqual(afterList.state.eggs);
    expect(afterList.state.eggs).toHaveLength(visibleCount);

    const labeled = await jsonOf(await callRoute(db, '?view=patch', 'POST', {
      baseVersion: v0 + 1,
      action: { type: 'label', id: 'viewer-egg-6', nature: '固执', body: '大块头', voice: '婉转声' },
    }));
    expect(labeled.version).toBe(v0 + 2);
    expect(labeled.state.eggs).toEqual([]);
    expect((labeled.eggChanges as EggChanges).upserted.map((egg) => egg.id)).toEqual(['viewer-egg-6']);
    const afterLabel = await jsonOf(await callRoute(db));
    expect(applyEggChanges(afterList.state.eggs, labeled.eggChanges as EggChanges)).toEqual(afterLabel.state.eggs);
    expect(afterLabel.state.eggs.find((egg: WorkflowEgg) => egg.id === 'viewer-egg-6').labelSource).toBe('manual');

    // 发布需求：蛋不变 → 补丁为空但 version +1、meta 变化
    const published = await jsonOf(await callRoute(db, '?view=patch', 'POST', {
      baseVersion: v0 + 2,
      action: { type: 'publish', demand: { id: 'demand-new', eggGameId: 3062, natures: ['固执'], body: '大块头', voice: '婉转声', quantity: 1 } },
    }));
    expect(published.version).toBe(v0 + 3);
    expect(published.state.eggs).toEqual([]);
    expect(published.eggChanges).toEqual(EMPTY_CHANGES);
    expect(published.state.demands.some((demand: { id: string }) => demand.id === 'demand-new')).toBe(true);

    // 409：旧 baseVersion 不落库、回带当前 version，不返回蛋
    const conflict = await callRoute(db, '?view=patch', 'POST', {
      baseVersion: v0 + 2, action: { type: 'list', id: 'viewer-egg-7', listed: true },
    });
    expect(conflict.status).toBe(409);
    const conflictBody = await jsonOf(conflict);
    expect(conflictBody.code).toBe('REVISION_CONFLICT');
    expect(conflictBody.version).toBe(v0 + 3);
    expect(conflictBody.eggs).toBeUndefined();
    expect(conflictBody.state).toBeUndefined();

  });

  test('2507 与 10,000 夹具：meta/单页/库存写补丁工作量不随总蛋数增长；聚合结果仍等于全量', async () => {
    for (const totalEggs of [2507, 10000]) {
      const { db, visibleCount } = await seed(totalEggs);
      const metaRes = await callRoute(db, '?view=meta');
      const metaText = await metaRes.clone().text();
      const meta = JSON.parse(metaText) as Record<string, any>;
      expect(meta.eggPaging.total, `total=${totalEggs}`).toBe(visibleCount);
      expect(meta.state.eggs).toEqual([]);
      expect(metaText).not.toContain('"viewer-egg-100"');
      // meta 体积只由 meta 状态决定（同一套 meta 数据），不随总蛋数增长
      expect(metaText.length).toBeLessThan(80_000);

      const pageRes = await callEggs(db, `?version=${meta.version}&limit=100`);
      const pageText = await pageRes.clone().text();
      const page = JSON.parse(pageText) as Record<string, any>;
      expect(page.eggs).toHaveLength(100);
      expect(page.version).toBe(meta.version);
      expect(pageText).not.toContain('acc-buyer-egg');

      const before = (await jsonOf(await callRoute(db))).state.eggs as WorkflowEgg[];
      const patchRes = await callRoute(db, '?view=patch', 'POST', {
        action: {
          type: 'stock-sync', gameAccountKey: VIEWER_KEY, capturedAt: NOW + 6000, complete: false, homeComplete: false,
          eggs: [{ id: 'scale-new', eggGameId: 3062, nature: '固执', body: '大块头', voice: '+100', location: 'bag', provenance: 'self-bred', labelSource: 'system' }],
        },
      });
      const patch = await jsonOf(patchRes);
      expect(patch.state.eggs).toEqual([]);
      expect((patch.eggChanges as EggChanges).upserted.map((egg) => egg.id)).toEqual(['scale-new']);
      expect(JSON.stringify(patch).length).toBeLessThan(metaText.length + 5000);
      const fresh = await jsonOf(await callRoute(db));
      expect(applyEggChanges(before, patch.eggChanges as EggChanges)).toEqual(fresh.state.eggs);
      expect(fresh.state.eggs).toHaveLength(visibleCount + 1);

      // 全量分页聚合与旧全量 GET 相等（10k 也只返回 756 可见蛋）
      const all = await readAllPages(db, fresh.version);
      expect(all.eggs).toHaveLength(visibleCount + 1);
      expect(all.eggs).toEqual(fresh.state.eggs);
      db.close();
    }
  }, 60_000);
});
