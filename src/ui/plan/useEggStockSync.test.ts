import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { EggMatchingError } from '../../api/eggMatching';
import { useEggStockSync } from './useEggStockSync';
import { emptyEggWorkflow, type WorkflowEgg } from '../../shared/eggWorkflow';

/**
 * 蛋仓同步的错误口径（2026-11-26，D3 / R4）。
 *
 * 线上反馈「先弹小组数据已变化、再弹蛋仓同步失败」其实是同一个 409 被两处回显；
 * 现在远程 409 统一说成「版本冲突」（客户端已经自动重试过一次），
 * 本地合并异常单独标出来，别再让用户对着同一句话猜两次。
 */
const home = {
  schemaVersion: 1 as const, gameId: '1001', capturedAt: '2026-11-17T23:00:00+08:00',
  residents: [{ instanceId: '11', baseId: 'b', confId: 10009, furnitureGuid: 'nest1', actorId: 'a1', name: '菊花梨', gender: '母' as const }],
  nests: [{ furnitureGuid: 'nest1', configId: 1, nestType: 'ordinary' as const, nestName: '普通小窝', residentIds: [] }],
  layEggCouples: [], sceneEggs: [{ actorId: 'e1', furnitureGuid: 'nest1' }], couplesStale: false, snapshotKind: 'full' as const,
};
const snapshot = {
  accountName: '甲', gameId: 1001, exportedAt: '2026-11-17T14:00:00Z',
  importedAt: '2026-11-17T14:00:01Z', pets: [], eggs: [], eggInventoryComplete: true, home,
};
const api = (mutate: (action: unknown) => Promise<unknown>) => ({
  data: { version: 5, state: emptyEggWorkflow() }, busy: false, mutate,
});

test('远程 409：提示「版本冲突」而不是把服务端原话再抄一遍', async () => {
  const mutate = vi.fn().mockRejectedValue(new EggMatchingError('小组数据已变化，请刷新后重试', 409, 'REVISION_CONFLICT', 6));
  const { result } = renderHook(() => useEggStockSync({ api: api(mutate), groupId: 'g', me: 'a', snapshots: [snapshot] }));
  await waitFor(() => expect(result.current.syncError).not.toBe(''));
  expect(result.current.syncError).toBe('版本冲突（已自动重试一次）');
  expect(mutate).toHaveBeenCalledTimes(1);
});

test('本地合并异常：单独标出来，不和版本冲突混在一起', async () => {
  const broken = { ...snapshot, eggs: undefined } as unknown as typeof snapshot;
  const mutate = vi.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useEggStockSync({ api: api(mutate), groupId: 'g', me: 'a', snapshots: [broken] }));
  await waitFor(() => expect(result.current.syncError).not.toBe(''));
  expect(result.current.syncError.startsWith('本地合并异常：')).toBe(true);
  expect(mutate).not.toHaveBeenCalled();
});

test('数据正在更新：原样透出，提示稍后重试', async () => {
  const mutate = vi.fn().mockRejectedValue(new Error('数据正在更新，请稍后重试'));
  const { result } = renderHook(() => useEggStockSync({ api: api(mutate), groupId: 'g', me: 'a', snapshots: [snapshot] }));
  await waitFor(() => expect(result.current.syncError).not.toBe(''));
  expect(result.current.syncError).toBe('数据正在更新，请稍后重试');
});

test('失败的采集不会自己重发，人工重试才会', async () => {
  const mutate = vi.fn().mockRejectedValue(new EggMatchingError('小组数据已变化，请刷新后重试', 409));
  const { result } = renderHook(() => useEggStockSync({ api: api(mutate), groupId: 'g', me: 'a', snapshots: [snapshot] }));
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(mutate).toHaveBeenCalledTimes(1);
  await act(async () => { result.current.retrySync(); });
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
});

/* ── 获得时间回填（2026-12-02，S7） ─────────────────────────────────
 *
 * 旧行是修复前写进库的：有 lastConfirmedAt、没有 obtainedAt。本机快照里同一颗蛋
 * 明明有获得时间，但采集时间不再比服务端水位新，所以普通的 stock-sync 被跳过。
 * 这里要求升级后第一次打开蛋仓时补一次 stock-backfill；只补空，成功后写标记。
 */
const capturedAt = Date.parse('2026-11-25T00:06:50Z');
const eggId = JSON.stringify(['uid:1001', '900000']);
const stockEgg = (over: Partial<WorkflowEgg> = {}): WorkflowEgg => ({
  id: eggId, accountId: 'a', gameAccountKey: 'uid:1001', eggGameId: 3002,
  nature: '', body: 'unknown', voice: 'unknown', kind: 'ordinary', provenance: 'unknown',
  status: 'available', location: 'bag', listed: false, labelSource: 'unknown',
  confidence: 'system', lastConfirmedAt: capturedAt, weightGrams: 5000, heightCm: 50, ...over,
});
const capture = (over: Record<string, unknown> = {}) => ({
  accountName: '甲', gameId: 1001, exportedAt: new Date(capturedAt).toISOString(),
  importedAt: new Date(capturedAt + 1).toISOString(), pets: [], eggInventoryComplete: true,
  eggs: [{ petName: '水蓝蓝', speciesPetId: 3002, externalEggId: '900000', weightGrams: 5000,
    heightCm: 50, obtainedAt: '2026-08-22T09:01:40.000Z' }],
  ...over,
});
const apiWithEggs = (eggs: WorkflowEgg[], mutate: (action: unknown) => Promise<unknown>) => ({
  data: { version: 5, state: { ...emptyEggWorkflow(), eggs } }, busy: false, mutate,
});
const BACKFILL_MARKER = 'roco.eggTimeBackfill.v1';

test('服务端旧行缺获得时间、本机快照有值：即使采集时间不新也发一次 stock-backfill', async () => {
  localStorage.clear();
  const mutate = vi.fn().mockResolvedValue(undefined);
  renderHook(() => useEggStockSync({
    api: apiWithEggs([stockEgg()], mutate), groupId: 'g', me: 'a', snapshots: [capture()],
  }));
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
  expect(mutate.mock.calls[0][0]).toMatchObject({
    type: 'stock-backfill', gameAccountKey: 'uid:1001',
    eggs: [{ id: eggId, obtainedAt: '2026-08-22T09:01:40.000Z' }],
  });
});

test('超过 2000 条时按 2000 分片回填', async () => {
  localStorage.clear();
  const count = 2001;
  const idOf = (index: number) => JSON.stringify(['uid:1001', `egg-${index}`]);
  const eggs = Array.from({ length: count }, (_, index) => stockEgg({ id: idOf(index) }));
  const localEggs = Array.from({ length: count }, (_, index) => ({
    petName: '水蓝蓝', speciesPetId: 3002, externalEggId: `egg-${index}`,
    weightGrams: 5000, heightCm: 50, obtainedAt: '2026-08-22T09:01:40.000Z',
  }));
  const mutate = vi.fn().mockResolvedValue(undefined);
  renderHook(() => useEggStockSync({
    api: apiWithEggs(eggs, mutate), groupId: 'g', me: 'a',
    snapshots: [capture({ eggs: localEggs })],
  }));
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2), { timeout: 3000 });
  const sizes = mutate.mock.calls.map((call) => (call[0] as { eggs: unknown[] }).eggs.length);
  expect(sizes).toEqual([2000, 1]);
});

test('回填成功后写标记：同一 group+account+key 再次打开不再重复发', async () => {
  localStorage.clear();
  const first = vi.fn().mockResolvedValue(undefined);
  const one = renderHook(() => useEggStockSync({
    api: apiWithEggs([stockEgg()], first), groupId: 'g', me: 'a', snapshots: [capture()],
  }));
  await waitFor(() => expect(first).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(localStorage.getItem(BACKFILL_MARKER)).toContain('g'));
  await new Promise((resolve) => setTimeout(resolve, 30));
  one.unmount();

  const second = vi.fn().mockResolvedValue(undefined);
  renderHook(() => useEggStockSync({
    api: apiWithEggs([stockEgg()], second), groupId: 'g', me: 'a', snapshots: [capture()],
  }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(second).not.toHaveBeenCalled();
});

test('本机快照没有可补的时间时，不发回填请求', async () => {
  localStorage.clear();
  const mutate = vi.fn().mockResolvedValue(undefined);
  renderHook(() => useEggStockSync({
    api: apiWithEggs([stockEgg()], mutate), groupId: 'g', me: 'a',
    snapshots: [capture({ eggs: [{ petName: '水蓝蓝', speciesPetId: 3002, externalEggId: '900000',
      weightGrams: 5000, heightCm: 50 }] })],
  }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(mutate).not.toHaveBeenCalled();
  expect(localStorage.getItem(BACKFILL_MARKER)).toBeNull();
});

test('回填失败不写标记，retrySync 会重发', async () => {
  localStorage.clear();
  const mutate = vi.fn().mockRejectedValueOnce(new Error('网络异常')).mockResolvedValueOnce(undefined);
  const { result } = renderHook(() => useEggStockSync({
    api: apiWithEggs([stockEgg()], mutate), groupId: 'g', me: 'a', snapshots: [capture()],
  }));
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(result.current.syncError).toContain('获得时间回填失败'));
  expect(localStorage.getItem(BACKFILL_MARKER)).toBeNull();
  await act(async () => { result.current.retrySync(); });
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
});

test('已有非空获得时间的行不会被回填覆盖', async () => {
  localStorage.clear();
  const mutate = vi.fn().mockResolvedValue(undefined);
  renderHook(() => useEggStockSync({
    api: apiWithEggs([stockEgg({ obtainedAt: '2026-01-01T00:00:00.000Z' })], mutate),
    groupId: 'g', me: 'a', snapshots: [capture()],
  }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(mutate).not.toHaveBeenCalled();
});

test('真正更新的采集仍走普通 stock-sync，并带上获得时间', async () => {
  localStorage.clear();
  const newer = Date.parse('2026-12-02T00:00:00Z');
  const mutate = vi.fn().mockResolvedValue(undefined);
  renderHook(() => useEggStockSync({
    api: apiWithEggs([stockEgg({ lastConfirmedAt: Date.parse('2026-11-20T00:00:00Z') })], mutate),
    groupId: 'g', me: 'a',
    snapshots: [capture({ exportedAt: new Date(newer).toISOString(), importedAt: new Date(newer + 1).toISOString() })],
  }));
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
  const action = mutate.mock.calls[0][0] as { type: string; eggs: Array<{ id: string; obtainedAt?: string }> };
  expect(action.type).toBe('stock-sync');
  expect(action.eggs.find((egg) => egg.id === eggId)?.obtainedAt).toBe('2026-08-22T09:01:40.000Z');
});
