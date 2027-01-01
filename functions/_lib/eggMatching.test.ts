// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { handleEggMatching } from './eggMatching';
import { createGroupState, loadGroupState } from './eggGroupState';
import { emptyEggWorkflow, type EggWorkflowState, type WorkflowEgg, type WorkflowTrade } from '../../src/shared/eggWorkflow';
import { asD1, openFullDb } from './market/testing/sqliteD1';
import type { Env } from './util';

/**
 * 2026-12-18 状态拆表后的 `/api/egg-matching` 真实链路：
 * GET / POST(label) / stock-sync 都走 group-state 存取层；version 乐观锁、空操作不 +1、
 * 2208 颗蛋的组也能读出来。
 */

const NOW = Date.UTC(2026, 11, 18, 0, 0, 0);

const eggOf = (id: string, accountId = 'acc-seller', gameAccountKey = 'uid:100001', overrides: Partial<WorkflowEgg> = {}): WorkflowEgg => ({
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
  ...overrides,
});

const stateWith = (eggs: WorkflowEgg[], overrides: Partial<EggWorkflowState> = {}): EggWorkflowState => ({
  ...emptyEggWorkflow(),
  eggs,
  ...overrides,
});

const tradeOf = (): WorkflowTrade => ({
  id: 'trade-1',
  groupId: 'g1',
  demandId: 'demand-1',
  supplierAccountId: 'acc-seller',
  demanderAccountId: 'acc-buyer',
  give: eggOf('give', 'acc-seller'),
  receive: eggOf('receive', 'acc-buyer'),
  type: 'spot',
  status: 'proposed',
  placed: false,
  createdAt: NOW,
});

const request = (method: string, body?: unknown): Request =>
  new Request('https://example.com/api/collection-groups/g1/egg-matching', {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });

const envOf = (db: ReturnType<typeof openFullDb>): Env => ({ DB: asD1(db) } as Env);

const read = async (response: Response): Promise<Record<string, any>> =>
  (await response.json()) as Record<string, any>;

describe('GET / POST 状态仍从拆表后的层读', () => {
  test('GET 返回 eggs、trades、demands、lines 与 version', async () => {
    const db = openFullDb();
    await createGroupState(asD1(db), {
      groupId: 'g1',
      state: stateWith([eggOf('egg-a'), eggOf('egg-b', 'acc-buyer', 'uid:200002')], {
        trades: [tradeOf()],
        lines: [{
          id: 'line-1', accountId: 'acc-seller', eggGameId: 3001, nature: '平和', body: '大块头',
          voice: '婉转声', gameAccountKey: 'uid:100001', motherId: 'm1', fatherId: 'f1',
        }],
      }),
      now: NOW,
    });
    const response = await handleEggMatching(request('GET'), envOf(db), null, 'acc-seller', 'g1', NOW);
    expect(response.status).toBe(200);
    const body = await read(response);
    expect(body.version).toBe(0);
    expect(body.state.eggs.map((egg: Record<string, any>) => egg.id)).toEqual(['egg-a']);
    expect(body.state.trades).toHaveLength(1);
    expect(body.state.lines).toHaveLength(1);
    expect(body.state.trades[0]).toMatchObject({ id: 'trade-1' });
    db.close();
  });

  test('POST label 走 baseVersion：成功后 version + 1，子表更新；旧 version 再提交 409', async () => {
    const db = openFullDb();
    await createGroupState(asD1(db), {
      groupId: 'g1',
      state: stateWith([eggOf('egg-a')]),
      now: NOW,
    });

    const labelled = await handleEggMatching(
      request('POST', {
        baseVersion: 0,
        action: { type: 'label', id: 'egg-a', nature: '固执', body: '大块头', voice: '婉转声' },
      }),
      envOf(db),
      null,
      'acc-seller',
      'g1',
      NOW + 1000,
    );
    expect(labelled.status).toBe(200);
    const body = await read(labelled);
    expect(body.version).toBe(1);
    expect(body.state.eggs[0]).toMatchObject({ nature: '固执', labelSource: 'manual' });

    const stored = await loadGroupState(asD1(db), 'g1');
    expect(stored?.version).toBe(1);
    expect(stored?.state.eggs[0].nature).toBe('固执');
    const meta = db.prepare("SELECT state_json FROM egg_matching_groups WHERE group_id = 'g1'").get() as { state_json: string };
    expect(JSON.parse(meta.state_json)).not.toHaveProperty('eggs');

    const stale = await handleEggMatching(
      request('POST', {
        baseVersion: 0,
        action: { type: 'label', id: 'egg-a', nature: '冷静', body: '大块头', voice: '婉转声' },
      }),
      envOf(db),
      null,
      'acc-seller',
      'g1',
      NOW + 2000,
    );
    expect(stale.status).toBe(409);
    expect(await read(stale)).toMatchObject({ ok: false, code: 'REVISION_CONFLICT', version: 1 });
    db.close();
  });

  test('stock-sync 走合并写入：新蛋入子表；重复提交是空操作、不推进 version', async () => {
    const db = openFullDb();
    await createGroupState(asD1(db), { groupId: 'g1', state: stateWith([]), now: NOW });
    const action = {
      type: 'stock-sync',
      gameAccountKey: 'uid:100001',
      capturedAt: NOW,
      complete: true,
      homeComplete: false,
      eggs: [{ id: 'egg-new', eggGameId: 3001, nature: '', body: '', voice: '', location: 'bag' }],
    };
    const first = await handleEggMatching(request('POST', { action }), envOf(db), null, 'acc-seller', 'g1', NOW);
    expect(first.status).toBe(200);
    const firstBody = await read(first);
    expect(firstBody.version).toBe(1);
    expect(firstBody.state.eggs).toHaveLength(1);
    expect(firstBody.state.eggs[0]).toMatchObject({ id: 'egg-new', accountId: 'acc-seller' });

    const stored = await loadGroupState(asD1(db), 'g1');
    expect(stored?.state.eggs).toHaveLength(1);
    expect(stored?.state.eggs[0].id).toBe('egg-new');

    const second = await handleEggMatching(request('POST', { action }), envOf(db), null, 'acc-seller', 'g1', NOW + 1000);
    expect(second.status).toBe(200);
    const secondBody = await read(second);
    expect(secondBody.version).toBe(1);
    expect(secondBody.state.eggs).toHaveLength(1);
    expect((await loadGroupState(asD1(db), 'g1'))?.version).toBe(1);
    db.close();
  });

  test('含 2208 颗蛋的组 GET 成功，meta 行仍远小于 2MB', async () => {
    const db = openFullDb();
    const eggs = Array.from({ length: 2208 }, (_, index) => eggOf(`egg-${index}`));
    await createGroupState(asD1(db), { groupId: 'g1', state: stateWith(eggs), now: NOW });
    const response = await handleEggMatching(request('GET'), envOf(db), null, 'acc-seller', 'g1', NOW);
    expect(response.status).toBe(200);
    const body = await read(response);
    expect(body.state.eggs).toHaveLength(2208);
    expect(body.state.eggs[0].id).toBe('egg-0');
    expect(body.state.eggs[2207].id).toBe('egg-2207');
    const meta = db.prepare("SELECT state_json FROM egg_matching_groups WHERE group_id = 'g1'").get() as { state_json: string };
    expect(meta.state_json.length).toBeLessThan(100_000);
    db.close();
  });

  test('RV-124：旧结构 meta 含 $.eggs 时 GET 能读，POST label 首次保存不丢蛋', async () => {
    const db = openFullDb();
    db.prepare(
      `INSERT INTO egg_matching_groups (group_id, version, state_json, mutation_id, updated_at)
       VALUES ('g1', 0, ?, '', ?)`,
    ).run(JSON.stringify(stateWith([eggOf('legacy-0')])), NOW);

    const first = await handleEggMatching(request('GET'), envOf(db), null, 'acc-seller', 'g1', NOW);
    expect(first.status).toBe(200);
    expect((await read(first)).state.eggs.map((egg: Record<string, any>) => egg.id)).toEqual(['legacy-0']);

    const labelled = await handleEggMatching(
      request('POST', {
        baseVersion: 0,
        action: { type: 'label', id: 'legacy-0', nature: '固执', body: '大块头', voice: '婉转声' },
      }),
      envOf(db),
      null,
      'acc-seller',
      'g1',
      NOW + 1000,
    );
    expect(labelled.status).toBe(200);
    expect((await read(labelled)).version).toBe(1);

    const count = db
      .prepare("SELECT COUNT(*) AS n FROM egg_matching_group_eggs WHERE group_id = 'g1'")
      .get() as { n: number };
    expect(Number(count.n)).toBe(1);
    const meta = db.prepare("SELECT state_json FROM egg_matching_groups WHERE group_id = 'g1'").get() as { state_json: string };
    expect(JSON.parse(meta.state_json)).not.toHaveProperty('eggs');
    const stored = await loadGroupState(asD1(db), 'g1');
    expect(stored?.state.eggs.map((egg) => egg.id)).toEqual(['legacy-0']);
    expect(stored?.state.eggs[0].nature).toBe('固执');
    db.close();
  });
});

test('POST label 写回完整父母高重/分贝/绿窝/串窝，重新读取仍在，stock-sync 不覆盖', async () => {
  const db = openFullDb();
  await createGroupState(asD1(db), { groupId: 'g1', state: stateWith([eggOf('egg-full')]), now: NOW });
  const parents = {
    mother: {
      id: 'm1', gameId: 3062, name: '小独角兽', nature: '固执', body: '大块头', voice: '+100',
      voiceDb: 100, heightPercent: 51.16, weightPercent: 98.21,
      academy: true, nestName: '学院小窝', individualBonuses: [{ name: '生命', value: 9 }],
    },
    fathers: [{
      id: 'f1', gameId: 3744, name: '火红尾', nature: '固执', body: '大块头', voice: '+100',
      voiceDb: 98, heightPercent: 50, weightPercent: 98.13, nestName: '普通小窝',
    }],
    confirmed: true,
    stale: false,
  };
  const labelled = await handleEggMatching(
    request('POST', {
      baseVersion: 0,
      action: {
        type: 'label', id: 'egg-full', nature: '固执', body: '大块头', voice: '+100',
        greenNest: true, parents, chuanwo: true,
      },
    }),
    envOf(db), null, 'acc-seller', 'g1', NOW + 1000,
  );
  expect(labelled.status).toBe(200);
  const body = await read(labelled);
  expect(body.version).toBe(1);
  expect(body.state.eggs[0]).toMatchObject({
    id: 'egg-full', labelSource: 'manual', confidence: 'manual', greenNest: true, chuanwo: true,
  });
  expect(body.state.eggs[0].parents).toEqual(parents);

  const reread = await handleEggMatching(request('GET'), envOf(db), null, 'acc-seller', 'g1', NOW + 1500);
  const rereadBody = await read(reread);
  expect(rereadBody.state.eggs[0].parents).toEqual(parents);

  const synced = await handleEggMatching(
    request('POST', {
      action: {
        type: 'stock-sync', gameAccountKey: 'uid:100001', capturedAt: NOW + 2000, complete: true,
        eggs: [{ id: 'egg-full', eggGameId: 3001, nature: '', body: '', voice: '', location: 'bag',
          parents: { mother: { id: 'm1', gameId: 3062, name: '', nature: '', body: '', voice: '' }, confirmed: true } }],
      },
    }),
    envOf(db), null, 'acc-seller', 'g1', NOW + 2000,
  );
  expect(synced.status).toBe(200);
  const stored = await loadGroupState(asD1(db), 'g1');
  expect(stored?.state.eggs[0]).toMatchObject({
    labelSource: 'manual', chuanwo: true, greenNest: true, nature: '固执', body: '大块头', voice: '+100',
  });
  expect(stored?.state.eggs[0].parents).toEqual(parents);
  db.close();
});

describe('非业务异常不回显原始错误信息', () => {
  test('存储异常 DUPLICATE_EGG_KEY 返回 500 通用文案，不当 400 INVALID_ACTION 回显', async () => {
    const db = openFullDb();
    await createGroupState(asD1(db), {
      groupId: 'g1',
      state: stateWith([eggOf('egg-a')]),
      now: NOW,
    });
    const env = {
      ...envOf(db),
      DB: new Proxy(asD1(db), {
        get(target, prop) {
          return prop === 'batch'
            ? async (): Promise<never> => { throw new Error('DUPLICATE_EGG_KEY'); }
            : Reflect.get(target, prop);
        },
      }),
    } as unknown as Env;
    const response = await handleEggMatching(
      request('POST', {
        baseVersion: 0,
        action: { type: 'label', id: 'egg-a', nature: '固执', body: '大块头', voice: '婉转声' },
      }),
      env, null, 'acc-seller', 'g1', NOW + 1000,
    );
    expect(response.status).toBe(500);
    const body = await read(response);
    expect(body.code).not.toBe('INVALID_ACTION');
    expect(JSON.stringify(body)).not.toContain('DUPLICATE_EGG_KEY');
    db.close();
  });
});
