import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  EGG_MATCHING_CACHE_MAX_CHARS,
  EGG_MATCHING_FRESH_MS,
  clearEggMatchingCache,
  clearEggMatchingMemoryForTests,
  useEggMatching,
} from './useEggMatching';
import { emptyEggWorkflow, type EggWorkflowState } from '../../shared/eggWorkflow';
import { EggMatchingError, getEggMatching, getEggMatchingMeta, mutateEggMatching } from '../../api/eggMatching';
import { getPlanAlertBadge, publishPlanAlertBadge } from './planAlertsStore';

vi.mock('../../api/eggMatching', async (original) => ({
  ...(await original<typeof import('../../api/eggMatching')>()),
  getEggMatching: vi.fn(),
  getEggMatchingMeta: vi.fn(),
  mutateEggMatching: vi.fn(),
}));

const response = (version = 0, state: EggWorkflowState = emptyEggWorkflow()) => ({ version, state });
const metaOf = (version: number, state: EggWorkflowState = emptyEggWorkflow()) => ({
  version,
  state: { ...state, eggs: [] },
  eggPaging: { limit: 100, maxLimit: 200, total: 0 },
});
const cachedRecord = (key: string) => {
  const raw = window.localStorage.getItem(`roco.eggStockCache.${key}`);
  return raw ? JSON.parse(raw) as { v?: number; at?: number; data?: { version: number } } : null;
};

beforeEach(() => {
  clearEggMatchingCache();
  vi.mocked(getEggMatching).mockReset().mockResolvedValue(response());
  vi.mocked(getEggMatchingMeta).mockReset().mockResolvedValue(metaOf(0));
  vi.mocked(mutateEggMatching).mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

test('60 秒内再次进入：直接用上次数据，不再请求（不调 meta 也不拉页）', async () => {
  vi.mocked(getEggMatching).mockResolvedValueOnce({ ...response(), version: 3 });
  const first = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(first.result.current.data?.version).toBe(3));
  first.unmount();
  const second = renderHook(() => useEggMatching('g', 'a'));
  expect(second.result.current.data?.version).toBe(3);
  expect(second.result.current.loading).toBe(false);
  await new Promise((r) => setTimeout(r, 20));
  expect(getEggMatching).toHaveBeenCalledTimes(1);
  expect(getEggMatchingMeta).not.toHaveBeenCalled();
});

test('刷新页面后：先用 localStorage 的完整快照出内容；过期先 meta 检查，版本变化才拉新分页快照', async () => {
  vi.mocked(getEggMatching).mockResolvedValueOnce({ ...response(), version: 7 });
  const first = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(first.result.current.data?.version).toBe(7));
  first.unmount();
  // 本地缓存带格式版本 v:2（完整快照）
  expect(cachedRecord('g:a')).toMatchObject({ v: 2, data: { version: 7 } });
  // 模拟刷新：内存缓存没了，localStorage 还在
  clearEggMatchingMemoryForTests();
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + EGG_MATCHING_FRESH_MS + 1000);
  vi.mocked(getEggMatchingMeta).mockResolvedValueOnce(metaOf(8));
  let resolve!: (value: ReturnType<typeof response>) => void;
  vi.mocked(getEggMatching).mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
  const second = renderHook(() => useEggMatching('g', 'a'));
  expect(second.result.current.data?.version).toBe(7);
  expect(second.result.current.loading).toBe(false);
  await waitFor(() => expect(getEggMatchingMeta).toHaveBeenCalledWith('g'));
  expect(getEggMatching).toHaveBeenCalledTimes(2);
  await act(async () => { resolve({ ...response(), version: 8 }); });
  await waitFor(() => expect(second.result.current.data?.version).toBe(8));
  expect(cachedRecord('g:a')?.data?.version).toBe(8);
});

test('缓存超过 60 秒且 meta version 未变：不重拉全部页，清错误并恢复新鲜', async () => {
  vi.mocked(getEggMatching).mockResolvedValueOnce({ ...response(), version: 5 });
  const first = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(first.result.current.data?.version).toBe(5));
  first.unmount();
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + EGG_MATCHING_FRESH_MS + 1000);
  vi.mocked(getEggMatchingMeta).mockResolvedValueOnce(metaOf(5));
  const second = renderHook(() => useEggMatching('g', 'a'));
  expect(second.result.current.data?.version).toBe(5);
  await waitFor(() => expect(getEggMatchingMeta).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(second.result.current.loading).toBe(false));
  expect(getEggMatching).toHaveBeenCalledTimes(1);
  expect(second.result.current.error).toBeNull();
  // meta 成功且版本一致后内存时间戳恢复新鲜：马上再挂载（仍在 60s 窗口）不再请求
  second.unmount();
  clock.mockRestore();
  const third = renderHook(() => useEggMatching('g', 'a'));
  expect(third.result.current.data?.version).toBe(5);
  await new Promise((r) => setTimeout(r, 20));
  expect(getEggMatchingMeta).toHaveBeenCalledTimes(1);
  expect(getEggMatching).toHaveBeenCalledTimes(1);
});

test('缓存超过 60 秒：旧版本响应不覆盖新数据，也不写坏 localStorage', async () => {
  vi.mocked(getEggMatching).mockResolvedValueOnce({ ...response(), version: 5 });
  const first = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(first.result.current.data?.version).toBe(5));
  first.unmount();
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + EGG_MATCHING_FRESH_MS + 1000);
  vi.mocked(getEggMatchingMeta).mockResolvedValueOnce(metaOf(4));
  let resolve!: (value: ReturnType<typeof response>) => void;
  vi.mocked(getEggMatching).mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
  const second = renderHook(() => useEggMatching('g', 'a'));
  expect(second.result.current.data?.version).toBe(5);
  expect(second.result.current.loading).toBe(false);
  await waitFor(() => expect(getEggMatching).toHaveBeenCalledTimes(2));
  await act(async () => { resolve({ ...response(), version: 4 }); });
  await new Promise((r) => setTimeout(r, 0));
  expect(second.result.current.data?.version).toBe(5);
  expect(cachedRecord('g:a')?.data?.version).toBe(5);
});

test('20s 轮询只打轻量 meta：version 不变不拉页，变化才调用新分页聚合替换 data', async () => {
  let poll: (() => void) | null = null;
  const originalSetInterval = window.setInterval.bind(window);
  vi.spyOn(window, 'setInterval').mockImplementation(((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    if (timeout === 20_000 && typeof handler === 'function') {
      poll = () => (handler as (...a: unknown[]) => void)(...args);
      return 4242 as unknown as number;
    }
    return originalSetInterval(handler as TimerHandler, timeout, ...args);
  }) as typeof window.setInterval);
  vi.spyOn(window, 'clearInterval').mockImplementation(() => undefined);
  vi.mocked(getEggMatching).mockResolvedValueOnce(response(3));
  const hook = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(hook.result.current.data?.version).toBe(3));
  expect(typeof poll).toBe('function');
  expect(getEggMatching).toHaveBeenCalledTimes(1);

  // version 未变：只多一次 meta，不重拉页
  vi.mocked(getEggMatchingMeta).mockResolvedValueOnce(metaOf(3));
  await act(async () => { poll?.(); await new Promise((r) => setTimeout(r, 0)); });
  expect(getEggMatchingMeta).toHaveBeenCalledTimes(1);
  expect(getEggMatching).toHaveBeenCalledTimes(1);
  expect(hook.result.current.data?.version).toBe(3);

  // version 变化：调用 getEggMatching（新分页聚合）并替换
  vi.mocked(getEggMatchingMeta).mockResolvedValueOnce(metaOf(6));
  vi.mocked(getEggMatching).mockResolvedValueOnce(response(6));
  await act(async () => { poll?.(); await new Promise((r) => setTimeout(r, 0)); });
  await waitFor(() => expect(hook.result.current.data?.version).toBe(6));
  expect(getEggMatchingMeta).toHaveBeenCalledTimes(2);
  expect(getEggMatching).toHaveBeenCalledTimes(2);
  expect(cachedRecord('g:a')?.data?.version).toBe(6);
  hook.unmount();
});

test('meta 轮询失败保留旧 data 并显示错误；下次 meta 恢复同版本后清错误', async () => {
  let poll: (() => void) | null = null;
  const originalSetInterval = window.setInterval.bind(window);
  vi.spyOn(window, 'setInterval').mockImplementation(((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    if (timeout === 20_000 && typeof handler === 'function') {
      poll = () => (handler as (...a: unknown[]) => void)(...args);
      return 1 as unknown as number;
    }
    return originalSetInterval(handler as TimerHandler, timeout, ...args);
  }) as typeof window.setInterval);
  vi.spyOn(window, 'clearInterval').mockImplementation(() => undefined);
  vi.mocked(getEggMatching).mockResolvedValueOnce(response(2));
  const hook = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(hook.result.current.data?.version).toBe(2));

  vi.mocked(getEggMatchingMeta).mockRejectedValueOnce(new Error('meta 暂时不可用'));
  await act(async () => { poll?.(); await new Promise((r) => setTimeout(r, 0)); });
  await waitFor(() => expect(hook.result.current.error).toBe('meta 暂时不可用'));
  expect(hook.result.current.data?.version).toBe(2);

  vi.mocked(getEggMatchingMeta).mockResolvedValueOnce(metaOf(2));
  await act(async () => { poll?.(); await new Promise((r) => setTimeout(r, 0)); });
  await waitFor(() => expect(hook.result.current.error).toBeNull());
  expect(hook.result.current.data?.version).toBe(2);
  expect(getEggMatching).toHaveBeenCalledTimes(1);
  hook.unmount();
});

test('localStorage 不缓存半份：首次聚合失败不写缓存、显示错误并结束 loading', async () => {
  vi.mocked(getEggMatching).mockRejectedValueOnce(new Error('读取失败'));
  const hook = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  expect(hook.result.current.data).toBeNull();
  expect(hook.result.current.error).toBe('读取失败');
  expect(cachedRecord('g:a')).toBeNull();
});

test('旧格式 localStorage 记录（无 v:2）被忽略且不当作完整快照回放', async () => {
  window.localStorage.setItem('roco.eggStockCache.g:a', JSON.stringify({ at: Date.now(), data: response(9) }));
  vi.spyOn(Date, 'now').mockReturnValue(Date.now());
  vi.mocked(getEggMatching).mockResolvedValueOnce(response(10));
  const hook = renderHook(() => useEggMatching('g', 'a'));
  expect(hook.result.current.data).toBeNull();
  expect(hook.result.current.loading).toBe(true);
  await waitFor(() => expect(hook.result.current.data?.version).toBe(10));
  expect(getEggMatching).toHaveBeenCalledTimes(1);
  expect(cachedRecord('g:a')).toMatchObject({ v: 2, data: { version: 10 } });
});

test('localStorage 超限兜底：超过字符上限不写盘、setItem 抛配额异常不崩，内存数据仍可用', async () => {
  const huge = 'x'.repeat(EGG_MATCHING_CACHE_MAX_CHARS + 10);
  const bigState: EggWorkflowState = {
    ...emptyEggWorkflow(),
    eggs: [{
      id: 'big', accountId: 'a', gameAccountKey: 'uid:1', eggGameId: 3001, nature: '平和', body: '大块头', voice: '婉转声',
      provenance: 'self-bred', confidence: 'manual', status: 'available', kind: 'ordinary', listed: false, location: 'bag', labelSource: 'manual',
      note: huge,
    } as never],
  };
  vi.mocked(getEggMatching).mockResolvedValueOnce(response(11, bigState));
  const first = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(first.result.current.data?.version).toBe(11));
  expect(first.result.current.error).toBeNull();
  expect(cachedRecord('g:a')).toBeNull();
  // 内存缓存仍生效：60s 内重进不再请求
  first.unmount();
  const second = renderHook(() => useEggMatching('g', 'a'));
  expect(second.result.current.data?.version).toBe(11);
  await new Promise((r) => setTimeout(r, 10));
  expect(getEggMatching).toHaveBeenCalledTimes(1);
  second.unmount();

  // setItem 抛配额异常：不影响内存缓存/本次会话
  clearEggMatchingCache();
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
  vi.mocked(getEggMatching).mockResolvedValueOnce(response(12));
  const third = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(third.result.current.data?.version).toBe(12));
  expect(third.result.current.error).toBeNull();
  expect(third.result.current.loading).toBe(false);
  setItem.mockRestore();
});

test('changing identity cannot leave the new group busy or install an old mutation response', async () => {
  let resolve!: (value: ReturnType<typeof response>) => void;
  vi.mocked(mutateEggMatching).mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
  const hook = renderHook(({ group, me }) => useEggMatching(group, me), { initialProps: { group: 'g', me: 'a' } });
  await waitFor(() => expect(hook.result.current.data).toBeTruthy());
  let writing!: Promise<unknown>;
  act(() => { writing = hook.result.current.mutate({ type: 'order', ids: [] }); });
  expect(hook.result.current.busy).toBe(true);
  hook.rerender({ group: 'h', me: 'b' });
  await waitFor(() => expect(getEggMatching).toHaveBeenCalledWith('h'));
  await act(async () => { resolve({ ...response(), version: 9 }); await writing; });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  expect(hook.result.current.busy).toBe(false);
  expect(hook.result.current.data?.version).toBe(0);
});

test('committed mutations immediately clear resolved task alerts', async () => {
  const ready = {
    ...response(),
    state: {
      ...emptyEggWorkflow(),
      trades: [{ id: 't', groupId: 'g', demandId: 'd', supplierAccountId: 'b', demanderAccountId: 'a', give: { id: 'e', accountId: 'b', eggGameId: 3227, nature: '', body: '' as const, voice: '' as const, status: 'reserved' as const, confidence: 'manual' as const, provenance: 'unknown' as const }, receive: null, type: 'spot' as const, status: 'accepted' as const, placed: false, createdAt: 1 }],
    },
  };
  vi.mocked(getEggMatching).mockResolvedValue(ready);
  vi.mocked(mutateEggMatching).mockResolvedValue({ ...response(), version: 1 });
  const hook = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(hook.result.current.data).toBeTruthy());
  publishPlanAlertBadge(1);
  await act(async () => { await hook.result.current.mutate({ type: 'receive', id: 't' }); });
  expect(getPlanAlertBadge()).toBe(0);
  // 传入当前完整快照作为补丁合并基准（API 内部合并/必要时重拉）
  expect(vi.mocked(mutateEggMatching).mock.calls[0].slice(0, 3)).toEqual(['g', 0, { type: 'receive', id: 't' }]);
  expect(vi.mocked(mutateEggMatching).mock.calls[0][3]).toBe(ready);
});

test('没有小组时不发请求（不调 getEggMatching / meta），也不停在加载中', async () => {
  const hook = renderHook(() => useEggMatching('', 'a'));
  await new Promise((r) => setTimeout(r, 20));
  expect(getEggMatching).not.toHaveBeenCalled();
  expect(getEggMatchingMeta).not.toHaveBeenCalled();
  expect(hook.result.current.loading).toBe(false);
  expect(hook.result.current.data).toBeNull();
});

/* ------------------------------------------------------------------ *
 * 版本冲突自动重试（2026-11-26，D3 / R2+R3；二期补丁语义下保持）
 * ------------------------------------------------------------------ */
test('409 用服务端回带的 version 自动重试一次，成功就不报错', async () => {
  clearEggMatchingCache();
  vi.mocked(getEggMatching).mockReset().mockResolvedValue({ ...response(), version: 7 });
  vi.mocked(mutateEggMatching).mockReset()
    .mockRejectedValueOnce(new EggMatchingError('小组数据已变化，请刷新后重试', 409, 'REVISION_CONFLICT', 9))
    .mockResolvedValueOnce({ ...response(), version: 10 });
  const hook = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(hook.result.current.data?.version).toBe(7));
  let result: unknown;
  await act(async () => { result = await hook.result.current.mutate({ type: 'list', id: 'e', listed: true }); });
  expect(vi.mocked(mutateEggMatching).mock.calls.map((call) => call[1])).toEqual([7, 9]);
  expect(vi.mocked(getEggMatching)).toHaveBeenCalledTimes(1);   // 进页面那次；没有补拉旧全量
  expect(hook.result.current.data?.version).toBe(10);
  expect(hook.result.current.error).toBeNull();
  expect(result).toMatchObject({ version: 10 });
  // 409 hint 只用于重试 baseVersion，不会把本地旧快照单独改成 9
  expect(vi.mocked(mutateEggMatching).mock.calls[0][3]).toMatchObject({ version: 7 });
  expect(vi.mocked(mutateEggMatching).mock.calls[1][3]).toMatchObject({ version: 7 });
});

test('409 没回带 version 时先补拉（新分页聚合）再重试', async () => {
  clearEggMatchingCache();
  vi.mocked(getEggMatching).mockReset()
    .mockResolvedValueOnce({ ...response(), version: 7 })
    .mockResolvedValueOnce({ ...response(), version: 8 });
  vi.mocked(mutateEggMatching).mockReset()
    .mockRejectedValueOnce(new EggMatchingError('小组数据已变化，请刷新后重试', 409))
    .mockResolvedValueOnce({ ...response(), version: 9 });
  const hook = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(hook.result.current.data?.version).toBe(7));
  await act(async () => { await hook.result.current.mutate({ type: 'list', id: 'e', listed: true }); });
  expect(vi.mocked(getEggMatching)).toHaveBeenCalledTimes(2);   // 进页面 + 补拉
  expect(vi.mocked(mutateEggMatching).mock.calls.map((call) => call[1])).toEqual([7, 8]);
  expect(hook.result.current.error).toBeNull();
  expect(hook.result.current.data?.version).toBe(9);
});

test('自动重试只做一次：仍然冲突才报错；adoptHint 走新分页刷新而不是伪造 version', async () => {
  clearEggMatchingCache();
  vi.mocked(getEggMatching).mockReset().mockResolvedValue({ ...response(), version: 7 });
  vi.mocked(mutateEggMatching).mockReset().mockRejectedValue(new EggMatchingError('小组数据已变化，请刷新后重试', 409, 'REVISION_CONFLICT', 9));
  const hook = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(hook.result.current.data?.version).toBe(7));
  await act(async () => {
    await expect(hook.result.current.mutate({ type: 'list', id: 'e', listed: true })).rejects.toBeInstanceOf(EggMatchingError);
  });
  expect(vi.mocked(mutateEggMatching)).toHaveBeenCalledTimes(2);
  expect(hook.result.current.error).toBe('小组数据已变化，请刷新后重试');
  // adoptHint：请求了刷新（mock 返回旧 v7 < hint9，不安装坏状态），本地快照仍是完整的 v7
  expect(vi.mocked(getEggMatching).mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(hook.result.current.data?.version).toBe(7);
});

test('stock-sync 的失败不写进 api.error（交给蛋仓同步横幅，只弹一条）', async () => {
  clearEggMatchingCache();
  vi.mocked(getEggMatching).mockReset().mockResolvedValue({ ...response(), version: 7 });
  vi.mocked(mutateEggMatching).mockReset().mockRejectedValue(new EggMatchingError('小组数据已变化，请刷新后重试', 409, 'SYNC_BUSY', 9));
  const hook = renderHook(() => useEggMatching('g', 'a'));
  await waitFor(() => expect(hook.result.current.data?.version).toBe(7));
  await act(async () => {
    await expect(hook.result.current.mutate({ type: 'stock-sync', gameAccountKey: 'uid:1' })).rejects.toBeInstanceOf(EggMatchingError);
  });
  expect(hook.result.current.error).toBeNull();
});
