import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { emptyMarketData } from './marketModel';
import { ShelfV4, type ShelfV4Props } from './ShelfV4';

/**
 * T-20261228-07 / C2 + C4：
 * - 批量上架中途失败只重试剩余项，已成功项不再重复提交，并记住已成功项的价格；
 * - 服务端模式（传入 actions）不写本地集市数据 / 本地快照，但仍记住已成功项的价格。
 */
const LAST_PRICE_KEY = 'roco.shelfV4.lastPrice';

const mother = {
  id: 'mother-1',
  gameId: 3103,
  name: '布是石',
  nature: '固执',
  body: '大块头',
  voice: '婉转声',
};

const makeEgg = (id: string): WorkflowEgg => ({
  id,
  accountId: 'A',
  gameAccountKey: 'uid:1001',
  accountName: '甲',
  eggGameId: 3103,
  nature: '固执',
  body: '大块头',
  voice: '婉转声',
  provenance: 'self-bred',
  confidence: 'system',
  labelSource: 'system',
  kind: 'ordinary',
  status: 'available',
  listed: false,
  location: 'bag',
  weightGrams: 18800,
  obtainedAt: '2026-12-19T21:08:00+08:00',
  parents: { mother },
});

const mockActions = (list: (egg: WorkflowEgg, price: number) => Promise<void>) => ({
  list,
  reprice: vi.fn(async () => undefined),
  unlist: vi.fn(async () => undefined),
  buy: vi.fn(async () => undefined),
  cancel: vi.fn(async () => undefined),
  ship: vi.fn(async () => undefined),
  confirm: vi.fn(async () => undefined),
  signIn: vi.fn(async () => undefined),
});

const setup = (props: Partial<ShelfV4Props> = {}) => {
  const eggs = [makeEgg('w1'), makeEgg('w2')];
  const onChange = vi.fn();
  const onToggleListed = vi.fn(async () => undefined);
  const view = render(
    <ShelfV4
      data={emptyMarketData()}
      eggs={eggs}
      me="A"
      now={Date.parse('2026-12-20T12:00:00+08:00')}
      busy={false}
      onChange={onChange}
      onToggleListed={onToggleListed}
      {...props}
    />,
  );
  fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
  fireEvent.click(screen.getByTestId('warehouse-check-w1'));
  fireEvent.click(screen.getByTestId('warehouse-check-w2'));
  fireEvent.click(screen.getByTestId('warehouse-batch-button'));
  fireEvent.change(screen.getByTestId('price-input'), { target: { value: '45' } });
  return { ...view, eggs, onChange, onToggleListed };
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('批量上架中途失败：已成功项被剔除，重试只提交剩余项，服务端模式不写本地集市数据', async () => {
  const list = vi.fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('服务端失败：w2'))
    .mockResolvedValueOnce(undefined);
  const { onChange, onToggleListed } = setup({ actions: mockActions(list) });

  fireEvent.click(screen.getByTestId('price-confirm'));
  await waitFor(() => expect(screen.getByTestId('price-error').textContent)
    .toBe('已成功上架 1 颗，1 颗未能上架（见下方原因与处理建议）'));
  expect(screen.getByTestId('price-result-w1').getAttribute('data-status')).toBe('success');
  expect(screen.getByTestId('price-result-msg-w2').textContent).toContain('服务端失败：w2');
  expect(list).toHaveBeenCalledTimes(2);
  expect(list.mock.calls.map((call) => call[0].id)).toEqual(['w1', 'w2']);
  expect(screen.getByTestId('price-sheet-title').textContent).toContain('批量上架 2 颗');
  expect(screen.getByTestId('price-confirm').textContent).toContain('重试未成功（1 颗）');
  expect(onChange).not.toHaveBeenCalled();
  expect(onToggleListed).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(LAST_PRICE_KEY) ?? '{}')).toEqual({ w1: 45 });

  fireEvent.click(screen.getByTestId('price-confirm'));
  await waitFor(() => expect(screen.queryByTestId('price-sheet')).toBeNull());
  expect(list).toHaveBeenCalledTimes(3);
  expect(list.mock.calls.map((call) => call[0].id)).toEqual(['w1', 'w2', 'w2']);
  expect(onChange).not.toHaveBeenCalled();
  expect(onToggleListed).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(LAST_PRICE_KEY) ?? '{}')).toEqual({ w1: 45, w2: 45 });
});

test('批量上架全部失败：抛首个错误，价格浮层保留全部待上架项', async () => {
  const list = vi.fn()
    .mockRejectedValueOnce(new Error('首个错误'))
    .mockRejectedValueOnce(new Error('第二个错误'));
  const { onChange, onToggleListed } = setup({ actions: mockActions(list) });

  fireEvent.click(screen.getByTestId('price-confirm'));
  await waitFor(() => expect(screen.getByTestId('price-error').textContent)
    .toBe('已成功上架 0 颗，2 颗未能上架（见下方原因与处理建议）'));
  expect(screen.getByTestId('price-result-msg-w1').textContent).toContain('首个错误');
  expect(screen.getByTestId('price-result-msg-w2').textContent).toContain('第二个错误');
  expect(list).toHaveBeenCalledTimes(2);
  expect(list.mock.calls.map((call) => call[0].id)).toEqual(['w1', 'w2']);
  expect(screen.getByTestId('price-sheet-title').textContent).toContain('批量上架 2 颗');
  expect(screen.getByTestId('price-confirm').textContent).toContain('重试未成功（2 颗）');
  expect(onChange).not.toHaveBeenCalled();
  expect(onToggleListed).not.toHaveBeenCalled();
  expect(localStorage.getItem(LAST_PRICE_KEY)).toBeNull();
});

test('本地模式批量上架部分失败：只重试剩余项，已成功项价格写入本地缓存', async () => {
  const onToggleListed = vi.fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('本地失败：w2'))
    .mockResolvedValueOnce(undefined);
  const onChange = vi.fn();
  setup({ onToggleListed, onChange });

  fireEvent.click(screen.getByTestId('price-confirm'));
  await waitFor(() => expect(screen.getByTestId('price-error').textContent)
    .toBe('已成功上架 1 颗，1 颗未能上架（见下方原因与处理建议）'));
  expect(screen.getByTestId('price-result-w1').getAttribute('data-status')).toBe('success');
  expect(screen.getByTestId('price-result-msg-w2').textContent).toContain('本地失败：w2');
  expect(screen.getByTestId('price-sheet-title').textContent).toContain('批量上架 2 颗');
  expect(screen.getByTestId('price-confirm').textContent).toContain('重试未成功（1 颗）');
  expect(onToggleListed.mock.calls.map((call) => call[0])).toEqual(['w1', 'w2']);
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(JSON.parse(localStorage.getItem(LAST_PRICE_KEY) ?? '{}')).toEqual({ w1: 45 });

  fireEvent.click(screen.getByTestId('price-confirm'));
  await waitFor(() => expect(screen.queryByTestId('price-sheet')).toBeNull());
  expect(onToggleListed.mock.calls.map((call) => call[0])).toEqual(['w1', 'w2', 'w2']);
  expect(JSON.parse(localStorage.getItem(LAST_PRICE_KEY) ?? '{}')).toEqual({ w1: 45, w2: 45 });
});
