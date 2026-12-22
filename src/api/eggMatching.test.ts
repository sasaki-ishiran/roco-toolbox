import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  EggMatchingError,
  clearEggMatchingSharedCache,
  getEggMatching,
  getEggMatchingEggPage,
  getEggMatchingMeta,
  mutateEggMatching,
  type EggMatchingPatchResponse,
} from './eggMatching';
import { emptyEggWorkflow, type EggWorkflowState, type WorkflowEgg } from '../shared/eggWorkflow';
import { eggIdentityKey } from '../shared/eggPages';

vi.mock('./session', () => ({ authFetch: vi.fn(), readAccountId: () => 'acc-a' }));
import { authFetch } from './session';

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

const metaBody = (
  version: number,
  state: EggWorkflowState = emptyEggWorkflow(),
  total = 0,
): Record<string, unknown> => ({
  ok: true,
  version,
  state: { ...state, eggs: [] },
  eggPaging: { limit: 100, maxLimit: 200, total },
});

const pageBody = (
  version: number,
  eggs: WorkflowEgg[],
  nextCursor: string | null,
  limit = 100,
): Record<string, unknown> => ({ ok: true, version, eggs, nextCursor, limit });

const patchBody = (
  version: number,
  state: EggWorkflowState = emptyEggWorkflow(),
  eggChanges: Record<string, unknown> = { upserted: [], deleted: [], appended: [] },
): Record<string, unknown> => ({ ok: true, version, state: { ...state, eggs: [] }, eggChanges });

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const mockedAuthFetch = vi.mocked(authFetch);
const calls: string[] = [];

/** 记录 URL，并按 handler 返回指定响应。 */
function routeFetch(handler: (url: string, init?: RequestInit) => Promise<Response> | Response): void {
  mockedAuthFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    return handler(url, init);
  });
}

beforeEach(() => {
  clearEggMatchingSharedCache();
  calls.length = 0;
  mockedAuthFetch.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  clearEggMatchingSharedCache();
});

test('getEggMatchingMeta 只打 ?view=meta 新接口；缺 eggPaging/含蛋/旧全量响应都判格式不完整', async () => {
  const state = { ...emptyEggWorkflow(), demands: [] };
  routeFetch(() => json(metaBody(4, state, 7)));
  const meta = await getEggMatchingMeta('g');
  expect(meta.version).toBe(4);
  expect(meta.state.eggs).toEqual([]);
  expect(meta.eggPaging).toEqual({ limit: 100, maxLimit: 200, total: 7 });
  expect(calls).toEqual(['/api/collection-groups/g/egg-matching?view=meta']);

  // 旧服务端忽略 view 返回旧全量（有蛋、无 eggPaging）→ 502 格式错误，不静默当 meta
  routeFetch(() => json({ ok: true, version: 1, state: { ...emptyEggWorkflow(), eggs: [egg('x')] } }));
  await expect(getEggMatchingMeta('g')).rejects.toMatchObject({ status: 502 });
  await expect(getEggMatchingMeta('g')).rejects.toThrow(/数据/);
  // 带蛋的伪 meta 同样拒绝
  routeFetch(() => json({ ...metaBody(1, state, 1), state: { ...state, eggs: [egg('x')] } }));
  await expect(getEggMatchingMeta('g')).rejects.toThrow(/数据/);
  // 缺少 total/paging
  routeFetch(() => json({ ok: true, version: 1, state: { ...state, eggs: [] } }));
  await expect(getEggMatchingMeta('g')).rejects.toThrow(/数据/);
  // 畸形历史记录不能进入任务面板（沿用原校验）
  routeFetch(() => json(metaBody(1, { ...emptyEggWorkflow(), legacyHistory: [{ id: 'bad' }] as never }, 0)));
  await expect(getEggMatchingMeta('g')).rejects.toThrow(/数据/);
  // 畸形 published lines 同样拒绝
  routeFetch(() => json(metaBody(1, { ...emptyEggWorkflow(), lines: [{ id: 'l', accountId: 'a', motherId: 'm', fatherId: 'f' }] as never }, 0)));
  await expect(getEggMatchingMeta('g')).rejects.toThrow(/数据/);
});

test('getEggMatching 用 meta + 分页蛋聚合为完整 EggMatchingResponse；不再调用旧全量 GET', async () => {
  const state: EggWorkflowState = {
    ...emptyEggWorkflow(),
    trades: [],
    watermarks: { '["acc-a","uid:1","bag"]': 123 },
  };
  const e1 = egg('e1');
  const e2 = egg('e2', 'acc-b', { listed: true });
  const e3 = egg('e3');
  routeFetch((url) => {
    if (url === '/api/collection-groups/g/egg-matching?view=meta') return json(metaBody(5, state, 3));
    if (url.includes('/egg-matching/eggs?')) {
      const parsed = new URL(url, 'http://local');
      expect(parsed.searchParams.get('version')).toBe('5');
      expect(parsed.searchParams.get('limit')).toBe('100');
      const cursor = parsed.searchParams.get('cursor');
      if (!cursor) return json(pageBody(5, [e1, e2], 'cur-1'));
      if (cursor === 'cur-1') {
        expect(parsed.searchParams.get('version')).toBe('5'); // 后续页也带期望版本
        return json(pageBody(5, [e3], null));
      }
    }
    return json({ error: 'unexpected ' + url }, 500);
  });
  const data = await getEggMatching('g');
  expect(data).toEqual({ version: 5, state: { ...state, eggs: [e1, e2, e3] } });
  expect(calls).toHaveLength(3);
  expect(calls[0]).toBe('/api/collection-groups/g/egg-matching?view=meta');
  expect(calls[1]).toMatch(/\/api\/collection-groups\/g\/egg-matching\/eggs\?/);
  expect(calls[1]).toContain('limit=100');
  expect(calls[1]).toContain('version=5');
  expect(calls[2]).toContain('cursor=cur-1');
  // 新客户端正常路径没有无 view 的旧全量 GET
  expect(calls.some((url) => /\/egg-matching$/.test(url))).toBe(false);
});

test('并发聚合单飞：同一 group 同时调用只发一套 meta+页请求；完成后 maxAgeMs 内复用完整快照', async () => {
  let releaseMeta!: (r: Response) => void;
  let releasePage!: (r: Response) => void;
  const metaPromise = new Promise<Response>((resolve) => { releaseMeta = resolve; });
  const pagePromise = new Promise<Response>((resolve) => { releasePage = resolve; });
  const e1 = egg('e1');
  routeFetch((url) => {
    if (url.includes('view=meta')) return metaPromise;
    if (url.includes('/eggs?')) return pagePromise;
    return json({ error: 'unexpected' }, 500);
  });
  const first = getEggMatching('g');
  const second = getEggMatching('g');
  await Promise.resolve();
  releaseMeta(json(metaBody(3, emptyEggWorkflow(), 1)));
  await new Promise((resolve) => setTimeout(resolve, 0));
  releasePage(json(pageBody(3, [e1], null)));
  const [a, b] = await Promise.all([first, second]);
  expect(a).toBe(b); // 同一 Promise 结果对象
  expect(a).toEqual({ version: 3, state: { ...emptyEggWorkflow(), eggs: [e1] } });
  expect(calls.filter((url) => url.includes('view=meta'))).toHaveLength(1);
  expect(calls.filter((url) => url.includes('/eggs?'))).toHaveLength(1);

  const reused = await getEggMatching('g', undefined, { maxAgeMs: 5000 });
  expect(reused).toBe(a);
  expect(calls).toHaveLength(2);
});

test('分页期间版本漂移 409 EGG_PAGE_STALE：丢弃已取页，从新 meta 重新聚合，不混版本', async () => {
  const oldEgg = egg('old-1');
  const newEgg1 = egg('new-1', 'acc-a', { listed: true });
  const newEgg2 = egg('new-2');
  let metaCount = 0;
  routeFetch((url) => {
    if (url.includes('view=meta')) {
      metaCount += 1;
      return json(metaBody(metaCount === 1 ? 1 : 2, emptyEggWorkflow(), 2));
    }
    const parsed = new URL(url, 'http://local');
    if (parsed.searchParams.get('version') === '1') {
      if (!parsed.searchParams.get('cursor')) return json(pageBody(1, [oldEgg], 'stale-cursor'));
      return json({ ok: false, code: 'EGG_PAGE_STALE', error: '蛋仓数据已更新，请重新读取', version: 2 }, 409);
    }
    if (parsed.searchParams.get('version') === '2') return json(pageBody(2, [newEgg1, newEgg2], null));
    return json({ error: 'unexpected' }, 500);
  });
  const data = await getEggMatching('g');
  expect(data.version).toBe(2);
  expect(data.state.eggs).toEqual([newEgg1, newEgg2]);
  expect(data.state.eggs.some((item) => item.id === 'old-1')).toBe(false);
  expect(calls.filter((url) => url.includes('view=meta'))).toHaveLength(2);

  // 持续漂移：最多 3 次尝试后抛 409 EGG_PAGE_STALE，且不安装半份/旧快照
  clearEggMatchingSharedCache();
  calls.length = 0;
  let n = 0;
  routeFetch((url) => {
    if (url.includes('view=meta')) { n += 1; return json(metaBody(n, emptyEggWorkflow(), 1)); }
    return json({ ok: false, code: 'EGG_PAGE_STALE', error: '蛋仓数据已更新，请重新读取', version: n + 1 }, 409);
  });
  await expect(getEggMatching('g')).rejects.toMatchObject({ status: 409, code: 'EGG_PAGE_STALE' });
  expect(n).toBe(3);
  // 没有缓存半份：maxAgeMs 仍会重新请求
  const before = calls.length;
  routeFetch((url) => (url.includes('view=meta')
    ? json(metaBody(9, emptyEggWorkflow(), 0))
    : json(pageBody(9, [], null))));
  const recovered = await getEggMatching('g', undefined, { maxAgeMs: 5000 });
  expect(recovered.version).toBe(9);
  expect(calls.length).toBeGreaterThan(before);
});

test('聚合数量与 meta.total 不一致/重复 key：不安装半份，重试后仍不完整抛 502，且不写共享快照', async () => {
  const e1 = egg('e1');
  const e2 = egg('e2');
  routeFetch((url) => {
    if (url.includes('view=meta')) return json(metaBody(4, emptyEggWorkflow(), 3));
    return json(pageBody(4, [e1], null)); // 只有 1 颗，缺 2 颗且 nextCursor=null
  });
  await expect(getEggMatching('g')).rejects.toMatchObject({ status: 502 });
  await expect(getEggMatching('g')).rejects.toThrow(/不完整|数据/);
  expect(calls.filter((url) => url.includes('view=meta')).length).toBeGreaterThanOrEqual(3);
  // 未写共享快照：后续 maxAgeMs 调用仍会联网，并拿到完整结果
  calls.length = 0;
  routeFetch((url) => {
    if (url.includes('view=meta')) return json(metaBody(4, emptyEggWorkflow(), 2));
    return json(pageBody(4, [e1, e2], null));
  });
  const complete = await getEggMatching('g', undefined, { maxAgeMs: 5000 });
  expect(complete.state.eggs).toEqual([e1, e2]);
  expect(calls.length).toBe(2);

  // 重复 key 也判不完整
  clearEggMatchingSharedCache();
  calls.length = 0;
  routeFetch((url) => {
    if (url.includes('view=meta')) return json(metaBody(4, emptyEggWorkflow(), 2));
    return json(pageBody(4, [e1, e1], null));
  });
  await expect(getEggMatching('g')).rejects.toMatchObject({ status: 502 });

  // 页面 5xx / 畸形蛋直接失败，不安装半份
  clearEggMatchingSharedCache();
  calls.length = 0;
  routeFetch((url) => {
    if (url.includes('view=meta')) return json(metaBody(4, emptyEggWorkflow(), 2));
    return json({ error: 'boom' }, 500);
  });
  await expect(getEggMatching('g')).rejects.toMatchObject({ status: 500 });
  calls.length = 0;
  routeFetch((url) => {
    if (url.includes('view=meta')) return json(metaBody(4, emptyEggWorkflow(), 1));
    return json(pageBody(4, [{ id: 'bad' } as unknown as WorkflowEgg], null));
  });
  await expect(getEggMatching('g')).rejects.toThrow(/数据/);
});

test('getEggMatchingEggPage 校验响应形状与 409 语义', async () => {
  routeFetch(() => json(pageBody(2, [egg('e1')], 'next', 50)));
  const page = await getEggMatchingEggPage('g', { version: 2, limit: 50 });
  expect(page).toEqual({ version: 2, eggs: [egg('e1')], nextCursor: 'next', limit: 50 });
  expect(calls[0]).toContain('/egg-matching/eggs?');
  expect(calls[0]).toContain('limit=50');
  expect(calls[0]).toContain('version=2');

  routeFetch(() => json({ ok: false, code: 'EGG_PAGE_STALE', error: '蛋仓数据已更新，请重新读取', version: 7 }, 409));
  await expect(getEggMatchingEggPage('g', { version: 2 })).rejects.toMatchObject({
    status: 409, code: 'EGG_PAGE_STALE', currentVersion: 7,
  });
  routeFetch(() => json({ ok: true, version: 2, eggs: 'nope', nextCursor: null, limit: 100 }));
  await expect(getEggMatchingEggPage('g', { version: 2 })).rejects.toThrow(/数据/);
});

test('mutateEggMatching 走 POST ?view=patch；版本连续时应用补丁合并并保持完整形状，重复空操作不变', async () => {
  clearEggMatchingSharedCache();
  const e1 = egg('e1');
  const e2 = egg('e2');
  const e3 = egg('e3');
  const state = { ...emptyEggWorkflow(), trades: [] };
  const changed = vi.fn();
  window.addEventListener('roco:egg-workflow-changed', changed);
  routeFetch((url, init) => {
    if (url === '/api/collection-groups/g/egg-matching?view=meta') return json(metaBody(5, state, 2));
    if (url.includes('/egg-matching/eggs?')) return json(pageBody(5, [e1, e2], null));
    if (url === '/api/collection-groups/g/egg-matching?view=patch' && init?.method === 'POST') {
      expect(JSON.parse(String(init.body))).toEqual({ baseVersion: 5, action: { type: 'list', id: 'e1', listed: true } });
      const updatedE1 = { ...e1, listed: true };
      return json(patchBody(6, { ...state, demands: [] }, {
        upserted: [updatedE1, e3],
        deleted: [{ accountId: 'acc-a', eggId: 'e2' }],
        appended: [eggIdentityKey(e3)],
      }));
    }
    return json({ error: 'unexpected ' + url }, 500);
  });
  const baseline = await getEggMatching('g');
  expect(baseline.state.eggs).toEqual([e1, e2]);

  const merged = await mutateEggMatching('g', 5, { type: 'list', id: 'e1', listed: true });
  expect(changed).toHaveBeenCalledTimes(1);
  expect(merged.version).toBe(6);
  expect(merged.state.eggs).toEqual([{ ...e1, listed: true }, e3]);
  expect(merged.state.demands).toEqual([]);
  expect(merged.state.trades).toEqual([]);
  expect(merged.state.eggs.some((item) => item.id === 'e2')).toBe(false);
  const postCall = calls.find((url) => url.includes('view=patch'));
  expect(postCall).toBe('/api/collection-groups/g/egg-matching?view=patch');
  // 合并结果写入共享快照：立即复用不再联网
  const countBefore = calls.length;
  expect(await getEggMatching('g', undefined, { maxAgeMs: 5000 })).toBe(merged);
  expect(calls.length).toBe(countBefore);

  // 同版本幂等空操作：保留蛋，只换 meta，不触发重拉
  const eggCallsBeforeNoop = calls.filter((url) => url.includes('/eggs?')).length;
  routeFetch(() => json(patchBody(6, { ...state, demands: [] })));
  const noop = await mutateEggMatching('g', 6, { type: 'noop' });
  expect(noop.version).toBe(6);
  expect(noop.state.eggs).toEqual(merged.state.eggs);
  expect(calls.filter((url) => url.includes('/eggs?')).length).toBe(eggCallsBeforeNoop);
  window.removeEventListener('roco:egg-workflow-changed', changed);
});

test('mutateEggMatching 版本跳跃/无基准/同版本非空补丁：走新分页聚合重拉完整快照（绝不旧全量 GET）', async () => {
  clearEggMatchingSharedCache();
  const beforeEgg = egg('before');
  const afterEgg = egg('after');
  let phase: 'baseline' | 'jump' | 'noop' = 'baseline';
  routeFetch((url, init) => {
    if (url === '/api/collection-groups/g/egg-matching?view=meta') {
      if (phase === 'baseline') return json(metaBody(1, emptyEggWorkflow(), 1));
      return json(metaBody(9, emptyEggWorkflow(), 1));
    }
    if (url.includes('/egg-matching/eggs?')) {
      return json(pageBody(phase === 'baseline' ? 1 : 9, [phase === 'baseline' ? beforeEgg : afterEgg], null));
    }
    if (url.endsWith('?view=patch') && init?.method === 'POST') {
      return json(patchBody(9, emptyEggWorkflow(), {
        upserted: [egg('patch-only')], deleted: [], appended: [eggIdentityKey(egg('patch-only'))],
      }));
    }
    return json({ error: 'unexpected ' + url }, 500);
  });
  const baseline = await getEggMatching('g');
  expect(baseline.version).toBe(1);

  // 服务端版本已经跳到 9：不能用旧蛋 + 补丁伪造 v9
  phase = 'jump';
  const jumped = await mutateEggMatching('g', 1, { type: 'stock-sync', gameAccountKey: 'uid:1' });
  expect(jumped.version).toBe(9);
  expect(jumped.state.eggs).toEqual([afterEgg]);
  expect(jumped.state.eggs.some((item) => item.id === 'patch-only')).toBe(false);
  // 确实用新分页接口重拉：meta + eggs
  expect(calls.filter((url) => url.includes('view=meta')).length).toBe(2);
  expect(calls.filter((url) => url.includes('/eggs?')).length).toBe(2);

  // 同版本却带非空补丁（异常）：不合并，重拉
  phase = 'noop';
  const odd = await mutateEggMatching('g', 9, { type: 'odd' });
  expect(odd.version).toBe(9);
  expect(odd.state.eggs).toEqual([afterEgg]);
  expect(calls.filter((url) => url.includes('/eggs?')).length).toBe(3);

  // 完全没有基准快照时：mutate 后走分页聚合
  clearEggMatchingSharedCache();
  const fresh = await mutateEggMatching('g', 1, { type: 'list', id: 'x', listed: true });
  expect(fresh.version).toBe(9);
  expect(fresh.state.eggs).toEqual([afterEgg]);
});

test('mutateEggMatching 409/畸形响应语义保留：带 code/currentVersion；坏格式抛数据错误且不派发事件', async () => {
  const changed = vi.fn();
  window.addEventListener('roco:egg-workflow-changed', changed);
  routeFetch(() => json({ ok: false, code: 'REVISION_CONFLICT', error: '小组数据已变化', version: 9 }, 409));
  await expect(mutateEggMatching('g', 1, {})).rejects.toMatchObject({
    status: 409, code: 'REVISION_CONFLICT', currentVersion: 9,
  });
  expect(changed).not.toHaveBeenCalled();
  routeFetch(() => json({ ok: false, error: '换蛋服务暂不可用' }, 503));
  await expect(mutateEggMatching('g', 1, {})).rejects.toMatchObject({ status: 503 });
  // 畸形成功体：state 无效 / eggChanges 缺失 → 抛 /数据/ 且不派发事件
  routeFetch(() => json({ ok: true, version: 1, state: {} }));
  await expect(mutateEggMatching('g', 0, {})).rejects.toThrow(/数据/);
  routeFetch(() => json({ ok: true, version: 2, state: { ...emptyEggWorkflow(), eggs: [] } }));
  await expect(mutateEggMatching('g', 0, {})).rejects.toThrow(/数据/);
  routeFetch(() => json({ ...patchBody(2), eggChanges: { upserted: [{ id: 'bad' }], deleted: [], appended: [] } }));
  await expect(mutateEggMatching('g', 0, {})).rejects.toThrow(/数据/);
  expect(changed).not.toHaveBeenCalled();
  // 错误响应保留 neutral 文案映射
  routeFetch(() => json({ error: '换蛋服务暂不可用' }, 503));
  await expect(mutateEggMatching('g', 0, {})).rejects.toBeInstanceOf(EggMatchingError);
  window.removeEventListener('roco:egg-workflow-changed', changed);
});

test('mutateEggMatching 支持传入调用方本地完整快照（页面刷新后无内存共享快照也可合并）；版本倒退响应不覆盖新快照', async () => {
  clearEggMatchingSharedCache();
  const e1 = egg('e1');
  const current = { version: 10, state: { ...emptyEggWorkflow(), eggs: [e1] } };
  routeFetch(() => json(patchBody(11, emptyEggWorkflow(), {
    upserted: [{ ...e1, listed: true }], deleted: [], appended: [],
  })));
  const merged = await mutateEggMatching('g', 10, { type: 'list', id: 'e1', listed: true }, current);
  expect(merged.version).toBe(11);
  expect(merged.state.eggs).toEqual([{ ...e1, listed: true }]);
  // 只发了 POST，没有为合并再拉页
  expect(calls).toEqual(['/api/collection-groups/g/egg-matching?view=patch']);

  // 版本倒退的补丁响应不覆盖当前快照
  routeFetch(() => json(patchBody(10, emptyEggWorkflow(), {
    upserted: [], deleted: [{ accountId: 'acc-a', eggId: 'e1' }], appended: [],
  })));
  const stale = await mutateEggMatching('g', 10, { type: 'list', id: 'e1', listed: false }, merged);
  expect(stale).toBe(merged);
  expect(calls).toHaveLength(2);
});

test('mutateEggMatching 合并 patched 字段级增量（不重传整个蛋对象）；畸形 patched 拒绝', async () => {
  clearEggMatchingSharedCache();
  const e1 = egg('e1');
  const e2 = egg('e2');
  routeFetch((url) => {
    if (url.includes('view=meta')) return json(metaBody(1, emptyEggWorkflow(), 2));
    if (url.includes('/eggs?')) return json(pageBody(1, [e1, e2], null));
    if (url.includes('view=patch')) {
      return json(patchBody(2, emptyEggWorkflow(), {
        upserted: [],
        patched: [{ accountId: 'acc-a', id: 'e1', set: { lastConfirmedAt: 12345, listingOptOut: true } }],
        deleted: [],
        appended: [],
      }));
    }
    return json({ error: 'unexpected ' + url }, 500);
  });
  await getEggMatching('g');
  const merged = await mutateEggMatching('g', 1, { type: 'stock-sync', gameAccountKey: 'uid:1' });
  expect(merged.version).toBe(2);
  expect(merged.state.eggs[0]).toMatchObject({ id: 'e1', lastConfirmedAt: 12345, listingOptOut: true });
  expect(merged.state.eggs[0]).not.toBe(e1);
  expect(merged.state.eggs[1]).toEqual(e2);

  // 畸形 patched（set 不是对象 / unset 不是字符串数组）→ 502 格式错误，不派发事件
  clearEggMatchingSharedCache();
  const changed = vi.fn();
  window.addEventListener('roco:egg-workflow-changed', changed);
  routeFetch(() => json(patchBody(2, emptyEggWorkflow(), {
    upserted: [], patched: [{ accountId: 'acc-a', id: 'e1', set: 'bad' }], deleted: [], appended: [],
  })));
  await expect(mutateEggMatching('g', 1, {})).rejects.toThrow(/数据/);
  routeFetch(() => json(patchBody(2, emptyEggWorkflow(), {
    upserted: [], patched: [{ accountId: 'acc-a', id: 'e1', set: {}, unset: [1] }], deleted: [], appended: [],
  })));
  await expect(mutateEggMatching('g', 1, {})).rejects.toThrow(/数据/);
  expect(changed).not.toHaveBeenCalled();
  window.removeEventListener('roco:egg-workflow-changed', changed);
});

test('EggMatchingPatchResponse 类型形状固定（编译期断言）', () => {
  const sample: EggMatchingPatchResponse = {
    version: 1,
    state: { ...emptyEggWorkflow(), eggs: [] },
    eggChanges: { upserted: [], deleted: [], appended: [] },
  };
  expect(sample.version).toBe(1);
});
