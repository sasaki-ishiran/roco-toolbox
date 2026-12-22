import { describe, expect, test } from 'vitest';
import {
  EGG_PAGE_LIMIT_DEFAULT,
  EGG_PAGE_LIMIT_MAX,
  applyEggChanges,
  buildEggChanges,
  decodeEggPageCursor,
  diffEggFields,
  emptyEggChanges,
  encodeEggPageCursor,
  eggIdentityKey,
  isEmptyEggChanges,
} from './eggPages';
import type { WorkflowEgg } from './eggWorkflow';

const egg = (id: string, accountId = 'acc-a', overrides: Partial<WorkflowEgg> = {}): WorkflowEgg => ({
  id,
  accountId,
  gameAccountKey: 'uid:1',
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

describe('eggChanges 补丁构建/合并', () => {
  test('空到空/无变化 → 空补丁', () => {
    expect(isEmptyEggChanges(buildEggChanges([], []))).toBe(true);
    const before = [egg('a'), egg('b')];
    const changes = buildEggChanges(before, before.map((e) => ({ ...e })));
    expect(changes).toEqual(emptyEggChanges());
    expect(isEmptyEggChanges(changes)).toBe(true);
  });

  test('原位更新不改变顺序；新增追加到末尾；删除移除；应用后与 after 逐项相等', () => {
    const before = [egg('a'), egg('b'), egg('c')];
    const after = [egg('a'), egg('b', 'acc-a', { listed: true }), egg('d')];
    const changes = buildEggChanges(before, after);
    expect(changes.deleted).toEqual([{ accountId: 'acc-a', eggId: 'c' }]);
    expect(changes.upserted.map((e) => e.id)).toEqual(['b', 'd']);
    expect(changes.appended).toEqual([eggIdentityKey(egg('d'))]);
    expect(applyEggChanges(before, changes)).toEqual(after);
    // 不改入参
    expect(before.map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect(before[1].listed).toBe(false);
  });

  test('已有蛋被移动到末尾（appended）时原位删除后追加，顺序与 after 一致', () => {
    const before = [egg('a'), egg('b'), egg('c')];
    const movedB = { ...egg('b'), status: 'transferred' as const };
    const after = [egg('a'), egg('c'), movedB];
    const changes = buildEggChanges(before, after);
    expect(changes.appended).toEqual([eggIdentityKey(egg('b'))]);
    const merged = applyEggChanges(before, changes);
    expect(merged).toEqual(after);
    expect(merged.map((e) => e.id)).toEqual(['a', 'c', 'b']);
  });

  test('旧蛋相对顺序重排/新蛋插在中间：后缀重排也能合并回 after（含顺序、无重复）', () => {
    const reorderedBefore = [egg('a'), egg('b'), egg('c')];
    const reorderedAfter = [egg('c'), egg('b'), egg('a')];
    const reordered = buildEggChanges(reorderedBefore, reorderedAfter);
    expect(reordered.appended.length).toBeGreaterThan(0);
    expect(reordered.upserted.length).toBeGreaterThanOrEqual(reordered.appended.length);
    expect(applyEggChanges(reorderedBefore, reordered)).toEqual(reorderedAfter);
    expect(applyEggChanges(reorderedBefore, reordered)).toEqual(reorderedAfter); // 同一补丁结果确定
    expect(new Set(applyEggChanges(reorderedBefore, reordered).map(eggIdentityKey)).size).toBe(3);

    const insertedBefore = [egg('a'), egg('b')];
    const insertedAfter = [egg('a'), egg('x'), egg('b')];
    const inserted = buildEggChanges(insertedBefore, insertedAfter);
    expect(applyEggChanges(insertedBefore, inserted)).toEqual(insertedAfter);
    expect(new Set(applyEggChanges(insertedBefore, inserted).map(eggIdentityKey)).size).toBe(3);
  });

  test('delete 与 upsert 同时发生、重复应用同一补丁仍无重复（幂等）', () => {
    const before = [egg('a'), egg('b'), egg('c')];
    const after = [egg('a', 'acc-a', { status: 'reserved' }), egg('d')];
    const changes = buildEggChanges(before, after);
    const once = applyEggChanges(before, changes);
    expect(once).toEqual(after);
    expect(applyEggChanges(once, changes)).toEqual(after);
    expect(new Set(once.map(eggIdentityKey)).size).toBe(once.length);
    expect(applyEggChanges(once, emptyEggChanges())).toEqual(after);
  });

  test('跨账号同名 egg id 用 (accountId,id) 作 key 不串', () => {
    const before = [egg('same', 'acc-a'), egg('same', 'acc-b')];
    const after = [egg('same', 'acc-a'), egg('same', 'acc-b', { listed: true })];
    const changes = buildEggChanges(before, after);
    expect(changes.upserted).toHaveLength(1);
    expect(changes.upserted[0].accountId).toBe('acc-b');
    expect(applyEggChanges(before, changes)).toEqual(after);
  });

  test('字段级增量 diffEggFields：只含变化字段/删除字段；patched 可与 upserted/deleted/appended 共同合并', () => {
    const beforeEgg = egg('a', 'acc-a', { lastConfirmedAt: 1 });
    const afterEgg = { ...beforeEgg, lastConfirmedAt: 5 };
    expect(diffEggFields(beforeEgg, afterEgg)).toEqual({ set: { lastConfirmedAt: 5 } });
    expect(diffEggFields(beforeEgg, { ...beforeEgg })).toBeNull();
    // 新增字段 / 删除字段（undefined 不算字段）
    const withField = { ...beforeEgg, listingOptOut: true } as WorkflowEgg;
    expect(diffEggFields(beforeEgg, withField)).toEqual({ set: { listingOptOut: true } });
    expect(diffEggFields(withField, beforeEgg)).toEqual({ set: {}, unset: ['listingOptOut'] });
    expect(diffEggFields({ ...beforeEgg, capturedEggId: undefined }, beforeEgg)).toBeNull();

    const before = [egg('a', 'acc-a', { lastConfirmedAt: 1 }), egg('b'), egg('keep')];
    const a2 = egg('a', 'acc-a', { lastConfirmedAt: 5 });
    const c = egg('c');
    const changes = {
      upserted: [c],
      patched: [{ accountId: 'acc-a', id: 'a', set: { lastConfirmedAt: 5 } }],
      deleted: [{ accountId: 'acc-a', eggId: 'b' }],
      appended: [eggIdentityKey(c)],
    };
    const merged = applyEggChanges(before, changes);
    expect(merged).toEqual([a2, egg('keep'), c]);
    expect(applyEggChanges(merged, { ...emptyEggChanges(), patched: changes.patched })).toEqual(merged);
    // 不改入参
    expect(before[0].lastConfirmedAt).toBe(1);
  });
});

describe('分页游标编码/解码', () => {
  test('往返保持字段；常量默认 100、硬上限 200', () => {
    expect(EGG_PAGE_LIMIT_DEFAULT).toBe(100);
    expect(EGG_PAGE_LIMIT_MAX).toBe(200);
    const token = encodeEggPageCursor({ g: 'group-1', v: 12, o: 106, a: 'acc-seller', i: 'viewer-egg-106' });
    expect(token).not.toMatch(/[+/=]/);
    expect(decodeEggPageCursor(token)).toEqual({
      t: 'eggpage1', g: 'group-1', v: 12, o: 106, a: 'acc-seller', i: 'viewer-egg-106',
    });
    // 非 ASCII 字段也安全（UTF-8 字节）
    const unicode = encodeEggPageCursor({ g: '组-1', v: 1, o: 0, a: '账号甲', i: '蛋-1' });
    expect(decodeEggPageCursor(unicode)?.g).toBe('组-1');
  });

  test('非法/篡改结构返回 null，不抛异常', () => {
    const valid = encodeEggPageCursor({ g: 'g', v: 1, o: 2, a: 'a', i: 'i' });
    const mutate = (patch: Record<string, unknown>): string => {
      const raw = JSON.parse(Buffer.from(valid, 'base64url').toString('utf8')) as Record<string, unknown>;
      return Buffer.from(JSON.stringify({ ...raw, ...patch }), 'utf8').toString('base64url');
    };
    for (const bad of [
      '', 'not base64!!', 'abc', 'e30', // e30 = {}
      Buffer.from('[]', 'utf8').toString('base64url'),
      Buffer.from(JSON.stringify({ t: 'other', g: 'g', v: 1, o: 0, a: 'a', i: 'i' }), 'utf8').toString('base64url'),
      mutate({ g: '' }), mutate({ g: 12 }), mutate({ v: -1 }), mutate({ v: 1.5 }), mutate({ o: -1 }),
      mutate({ o: '2' }), mutate({ a: '' }), mutate({ i: 9 }), mutate({ i: 'x'.repeat(2049) }),
      'A'.repeat(2049),
    ]) {
      expect(decodeEggPageCursor(bad), String(bad).slice(0, 40)).toBeNull();
    }
  });
});
