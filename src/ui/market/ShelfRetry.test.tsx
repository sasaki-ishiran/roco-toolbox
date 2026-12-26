import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useMemo, useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { MarketApiError } from '../../api/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { MarketPage, type MarketActions } from './MarketPage';
import { setPrice } from './marketActions';
import { emptyMarketData, type MarketData } from './marketModel';
import { ShelfV4 } from './ShelfV4';

/**
 * T-20261224-01 集市上架回读与失败重试（Q-A = A1）。
 *
 * 直接渲染 ShelfV4 / MarketPage，用假 actions 模拟服务端上架回读：
 * - 成功 / 明确失败 / 超时或断网（待核对）/ 中止后的未尝试；
 * - 部分成功保留弹窗与逐颗结果，重试只发已失败 + 未尝试、可改价、已成功绝不重发；
 * - 只有待核对项时主按钮切为「刷新在售」并调用 server.onRetry；
 * - 已知 401 时不触碰蛋仓；只有未阻断的本地演示路径才提交蛋仓写入；
 * - serverBlocked='error' 不调本地写入、不显示已上架提示。
 */

const T = Date.parse('2026-12-20T12:00:00+08:00');

afterEach(cleanup);

const mother = {
  id: 'mother-1',
  gameId: 3103,
  name: '布是石',
  nature: '固执',
  body: '大块头',
  voice: '婉转声',
};
const father = {
  id: 'father-1',
  gameId: 3754,
  name: '火豆丁',
  nature: '胆小',
  body: '小不点',
  voice: '粗嗓门',
};

const SPECS: Record<string, { gameId: number; nature: string; body: WorkflowEgg['body']; voice: WorkflowEgg['voice']; heightCm: number; weightGrams: number }> = {
  w1: { gameId: 3103, nature: '冷静', body: '大块头', voice: '婉转声', heightCm: 41, weightGrams: 18300 },
  w2: { gameId: 3754, nature: '胆小', body: '小不点', voice: '婉转声', heightCm: 35, weightGrams: 13800 },
  w3: { gameId: 3545, nature: '固执', body: '大块头', voice: '粗嗓门', heightCm: 44, weightGrams: 18900 },
};

const makeEgg = (id: string): WorkflowEgg => {
  const spec = SPECS[id];
  return {
    id,
    accountId: 'A',
    gameAccountKey: 'uid:1001',
    accountName: '甲',
    eggGameId: spec.gameId,
    nature: spec.nature,
    body: spec.body,
    voice: spec.voice,
    provenance: 'external',
    confidence: 'manual',
    labelSource: 'manual',
    kind: 'ordinary',
    status: 'available',
    listed: false,
    location: 'bag',
    greenNest: false,
    heightCm: spec.heightCm,
    weightGrams: spec.weightGrams,
    obtainedAt: '2026-12-19T21:08:00+08:00',
    lastConfirmedAt: T,
    parents: { mother, fathers: [father] },
  };
};

/**
 * 假服务端：actions.list 成功 = 回读确认在售（蛋挂出 + 写入价格）；
 * 失败只把异常抛回 ShelfV4，不改蛋仓与价格。
 */
function StatefulShelf({
  ids,
  listImpl,
  onRefreshServer,
}: {
  ids: string[];
  listImpl: MarketActions['list'];
  onRefreshServer?: () => void;
}) {
  const [eggs, setEggs] = useState<WorkflowEgg[]>(() => ids.map(makeEgg));
  const [data, setData] = useState<MarketData>(() => emptyMarketData());
  const actions = useMemo<MarketActions>(
    () => ({
      list: async (egg, price, options) => {
        await listImpl(egg, price, options);
        setEggs((current) => current.map((item) => (item.id === egg.id ? { ...item, listed: true } : item)));
        setData((current) => {
          const priced = options?.kind === 'free'
            ? { ...current, prices: { ...current.prices, [egg.id]: { price, at: T } } }
            : setPrice(current, egg.id, price, T);
          return {
            ...priced,
            listings: [...(current.listings ?? []), {
              id: 'listing-' + egg.id, accountId: egg.accountId, eggKey: egg.id, eggSnapshot: egg,
              price, kind: options?.kind ?? 'points', note: options?.note ?? '', status: 'active',
              createdAt: T, updatedAt: T, sellerName: egg.accountName ?? null,
            }],
          };
        });
      },
      reprice: async () => undefined,
      unlist: async () => undefined,
      buy: async () => undefined,
      cancel: async () => undefined,
      ship: async () => undefined,
      confirm: async () => undefined,
      signIn: async () => undefined,
    }),
    [listImpl],
  );
  return (
    <ShelfV4
      data={data}
      eggs={eggs}
      me="A"
      now={T}
      busy={false}
      actions={actions}
      onChange={setData}
      onToggleListed={async () => undefined}
      onRefreshServer={onRefreshServer}
    />
  );
}

function renderBlocked(options: {
  serverBlocked: 'unauthorized' | 'error';
  onToggleListed: (eggId: string, listed: boolean) => Promise<void>;
  ids?: string[];
  onRefreshServer?: () => void;
}) {
  const onChange = vi.fn();
  render(
    <ShelfV4
      data={emptyMarketData()}
      eggs={(options.ids ?? ['w1']).map(makeEgg)}
      me="A"
      now={T}
      busy={false}
      onChange={onChange}
      onToggleListed={options.onToggleListed}
      serverBlocked={options.serverBlocked}
      onRefreshServer={options.onRefreshServer}
    />,
  );
  return { onChange };
}

function openAllAt45(): void {
  fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
  fireEvent.click(screen.getByTestId('warehouse-all-list'));
  fireEvent.click(screen.getByTestId('price-quick-45'));
  fireEvent.click(screen.getByTestId('price-confirm'));
}

function listedIds(listImpl: ReturnType<typeof vi.fn>): string[] {
  return (listImpl.mock.calls as unknown as Array<[WorkflowEgg, number]>).map(([egg]) => egg.id);
}

test('批量上架全部成功：按选择顺序逐颗提交，关弹窗、清选择、切在售并提示售价', async () => {
  const listImpl = vi.fn(async (_egg: WorkflowEgg, _price: number): Promise<void> => undefined);
  render(<StatefulShelf ids={['w1', 'w2', 'w3']} listImpl={listImpl} />);
  openAllAt45();
  await waitFor(() => expect(screen.queryByTestId('price-sheet')).toBeNull());

  expect(listedIds(listImpl)).toEqual(['w1', 'w2', 'w3']);
  expect((listImpl.mock.calls as unknown as Array<[WorkflowEgg, number]>).map(([, price]) => price)).toEqual([45, 45, 45]);
  expect(screen.getByRole('status')).toHaveTextContent('已上架 3 颗，售价 45 分');
  expect(screen.queryByTestId('price-error')).toBeNull();
  expect(screen.getByTestId('shelf-tab-onsale')).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByTestId('onsale-card-w1')).toBeInTheDocument();
  expect(screen.getByTestId('onsale-card-w2')).toBeInTheDocument();
  expect(screen.getByTestId('onsale-card-w3')).toBeInTheDocument();
  expect(screen.queryByTestId('warehouse-batch-bar')).toBeNull();
});

test('单颗全部成功使用单数提示文案', async () => {
  const listImpl = vi.fn(async (_egg: WorkflowEgg, _price: number): Promise<void> => undefined);
  render(<StatefulShelf ids={['w1']} listImpl={listImpl} />);
  openAllAt45();
  await waitFor(() => expect(screen.queryByTestId('price-sheet')).toBeNull());
  expect(screen.getByRole('status')).toHaveTextContent('已上架：1 颗，售价 45 分');
  expect(screen.getByTestId('onsale-card-w1')).toBeInTheDocument();
});

test('部分成功：保留弹窗与选择，逐颗呈现四态文案，重试只发失败与未尝试项并可改价', async () => {
  let w2Attempts = 0;
  const listImpl = vi.fn(async (egg: WorkflowEgg, _price: number): Promise<void> => {
    if (egg.id === 'w2' && w2Attempts === 0) {
      w2Attempts += 1;
      throw new Error('第二颗拒绝');
    }
    if (egg.id === 'w2') w2Attempts += 1;
    return undefined;
  });
  render(<StatefulShelf ids={['w1', 'w2', 'w3']} listImpl={listImpl} />);
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-error')).toBeInTheDocument());

  // 第一轮只发了 w1、w2；w3 未尝试。
  expect(listedIds(listImpl)).toEqual(['w1', 'w2']);
  expect(screen.getByTestId('price-sheet')).toBeInTheDocument();
  expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'success');
  expect(screen.getByTestId('price-result-w2')).toHaveAttribute('data-status', 'failed');
  expect(screen.getByTestId('price-result-w3')).toHaveAttribute('data-status', 'untried');
  expect(screen.getByTestId('price-result-w1')).toHaveTextContent('已成功');
  expect(screen.getByTestId('price-result-w2')).toHaveTextContent('已失败');
  expect(screen.getByTestId('price-result-w2')).toHaveTextContent('第二颗拒绝');
  expect(screen.getByTestId('price-result-w3')).toHaveTextContent('未尝试');
  const summary = screen.getByTestId('price-error');
  expect(summary).toHaveAttribute('role', 'alert');
  expect(summary.textContent).toMatch(/成功 1 颗.*失败 1 颗.*未尝试 1 颗/);
  expect(screen.getByTestId('price-input')).toHaveValue(45);
  expect(screen.getByTestId('price-confirm')).toHaveTextContent('重试未成功（2 颗）');
  expect(screen.getByTestId('price-confirm')).not.toBeDisabled();
  // 留在备货仓库、选择不丢（已成功的 w1 已离开备货）。
  expect(screen.getByTestId('shelf-tab-warehouse')).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByTestId('warehouse-check-w2')).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByTestId('warehouse-check-w3')).toHaveAttribute('aria-checked', 'true');

  // 改价 60 重试：只发 w2、w3，w1 绝不重发。
  fireEvent.change(screen.getByTestId('price-input'), { target: { value: '60' } });
  fireEvent.click(screen.getByTestId('price-confirm'));
  await waitFor(() => expect(screen.queryByTestId('price-sheet')).toBeNull());
  expect(listedIds(listImpl)).toEqual(['w1', 'w2', 'w2', 'w3']);
  expect((listImpl.mock.calls as unknown as Array<[WorkflowEgg, number]>).map(([egg, price]) => `${egg.id}@${price}`)).toEqual([
    'w1@45',
    'w2@45',
    'w2@60',
    'w3@60',
  ]);
  expect(screen.getByRole('status')).toHaveTextContent('已上架 3 颗，售价 60 分');
  expect(screen.queryByTestId('price-error')).toBeNull();
  expect(screen.getByTestId('shelf-tab-onsale')).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByTestId('warehouse-batch-bar')).toBeNull();
  expect(screen.getByTestId('onsale-card-w1')).toBeInTheDocument();
  expect(screen.getByTestId('onsale-card-w2')).toBeInTheDocument();
  expect(screen.getByTestId('onsale-card-w3')).toBeInTheDocument();
});

test('重试仍失败：已成功项不重发，未尝试项继续保留待重试', async () => {
  const listImpl = vi.fn(async (egg: WorkflowEgg, _price: number): Promise<void> => {
    if (egg.id !== 'w1') throw new Error(`拒绝 ${egg.id}`);
    return undefined;
  });
  render(<StatefulShelf ids={['w1', 'w2', 'w3']} listImpl={listImpl} />);
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-error')).toBeInTheDocument());
  expect(listedIds(listImpl)).toEqual(['w1', 'w2']);

  fireEvent.click(screen.getByTestId('price-confirm'));
  await waitFor(() => expect(screen.getByTestId('price-confirm')).not.toBeDisabled());
  expect(listedIds(listImpl)).toEqual(['w1', 'w2', 'w2']);
  expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'success');
  expect(screen.getByTestId('price-result-w2')).toHaveAttribute('data-status', 'failed');
  expect(screen.getByTestId('price-result-w3')).toHaveAttribute('data-status', 'untried');
  expect(screen.getByTestId('price-confirm')).toHaveTextContent('重试未成功（2 颗）');
  expect(screen.getByTestId('price-error').textContent).toMatch(/成功 1 颗.*失败 1 颗.*未尝试 1 颗/);
});

test('请求超时：标待核对、主按钮切为刷新在售并可回调，不出现已上架提示或重试按钮', async () => {
  const listImpl = vi.fn(async (_egg: WorkflowEgg, _price: number): Promise<void> => {
    throw new Error('请求超时');
  });
  const onRefreshServer = vi.fn();
  render(<StatefulShelf ids={['w1']} listImpl={listImpl} onRefreshServer={onRefreshServer} />);
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-error')).toBeInTheDocument());

  expect(listImpl).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'unverified');
  expect(screen.getByTestId('price-result-w1')).toHaveTextContent('待核对');
  expect(screen.getByTestId('price-error').textContent).toMatch(/待核对|核实/);
  expect(screen.getByTestId('price-error').textContent).toContain('请求超时，结果待核对，请刷新在售列表确认');
  expect(screen.getByTestId('price-error').textContent).not.toMatch(/已上架/);
  expect(screen.getByTestId('price-unverified-guide')).toBeInTheDocument();
  // 只剩待核对：不能重试，主按钮是「刷新在售」。
  expect(screen.queryByTestId('price-confirm')).toBeNull();
  expect(screen.getAllByTestId('price-refresh')).toHaveLength(1);
  const refresh = screen.getByTestId('price-refresh');
  expect(refresh).toHaveTextContent('刷新在售');
  fireEvent.click(refresh);
  expect(onRefreshServer).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('price-sheet')).toBeInTheDocument();
  expect(screen.queryByText(/已上架.*45 分/)).toBeNull();
  expect(listImpl).toHaveBeenCalledTimes(1);
});

test('MarketApiError(0, NETWORK) 归为待核对，不当作明确失败', async () => {
  const listImpl = vi.fn(async (_egg: WorkflowEgg, _price: number): Promise<void> => {
    throw new MarketApiError(0, 'NETWORK', '网络连接失败，请重试');
  });
  render(<StatefulShelf ids={['w1']} listImpl={listImpl} />);
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-error')).toBeInTheDocument());

  expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'unverified');
  expect(screen.getByTestId('price-error').textContent).toContain('网络中断，结果待核对，请刷新在售列表确认');
  expect(screen.getByTestId('price-error').textContent).toMatch(/待核对|核实/);
  expect(screen.getByTestId('price-error').textContent).not.toMatch(/已上架/);
  expect(screen.getByTestId('price-refresh')).toHaveTextContent('刷新在售');
  expect(screen.queryByTestId('price-confirm')).toBeNull();
});

test('服务端明确拒绝（4xx）归为已失败并可重试，不标待核对', async () => {
  const listImpl = vi.fn(async (_egg: WorkflowEgg, _price: number): Promise<void> => {
    throw new MarketApiError(409, 'LISTING_BLOCKED', '暂不可上架');
  });
  render(<StatefulShelf ids={['w1']} listImpl={listImpl} />);
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-error')).toBeInTheDocument());

  expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'failed');
  expect(screen.getByTestId('price-result-w1')).toHaveTextContent('暂不可上架');
  expect(screen.getByTestId('price-error').textContent).toBe('本次上架：成功 0 颗 · 失败 1 颗 · 未尝试 0 颗。暂不可上架');
  expect(screen.getByTestId('price-confirm')).toHaveTextContent('重试未成功（1 颗）');
  expect(screen.queryByTestId('price-refresh')).toBeNull();
  expect(screen.queryByTestId('price-unverified-guide')).toBeNull();
});

test('先成功后超时：未尝试项可重试，待核对不自动重试；重试后仅剩待核对则换刷新在售', async () => {
  const listImpl = vi.fn(async (egg: WorkflowEgg, _price: number): Promise<void> => {
    if (egg.id === 'w2') throw new Error('请求超时');
    return undefined;
  });
  const onRefreshServer = vi.fn();
  render(<StatefulShelf ids={['w1', 'w2', 'w3']} listImpl={listImpl} onRefreshServer={onRefreshServer} />);
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-error')).toBeInTheDocument());

  expect(listedIds(listImpl)).toEqual(['w1', 'w2']);
  expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'success');
  expect(screen.getByTestId('price-result-w2')).toHaveAttribute('data-status', 'unverified');
  expect(screen.getByTestId('price-result-w3')).toHaveAttribute('data-status', 'untried');
  expect(screen.getByTestId('price-confirm')).toHaveTextContent('重试未成功（1 颗）');
  expect(screen.getByTestId('price-error').textContent).toMatch(/成功 1 颗.*失败 0 颗.*未尝试 1 颗.*待核对 1 颗/);
  // 待核对与未尝试并存：仍以重试为主，另给次要的「刷新在售」。
  expect(screen.getByTestId('price-confirm')).toBeInTheDocument();
  expect(screen.getAllByTestId('price-refresh')).toHaveLength(1);
  fireEvent.click(screen.getByTestId('price-refresh'));
  expect(onRefreshServer).toHaveBeenCalledTimes(1);

  // 重试只发 w3，绝不重发待核对的 w2。
  fireEvent.click(screen.getByTestId('price-confirm'));
  await waitFor(() => expect(screen.queryByTestId('price-confirm')).toBeNull());
  expect(listedIds(listImpl)).toEqual(['w1', 'w2', 'w3']);
  expect(screen.getByTestId('price-sheet')).toBeInTheDocument();
  expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'success');
  expect(screen.getByTestId('price-result-w2')).toHaveAttribute('data-status', 'unverified');
  expect(screen.getByTestId('price-result-w3')).toHaveAttribute('data-status', 'success');
  expect(screen.getAllByTestId('price-refresh')).toHaveLength(1);
  expect(screen.getByTestId('price-refresh')).toHaveTextContent('刷新在售');
  const last = screen.getByTestId('price-error').textContent ?? '';
  expect(last).toMatch(/成功 2 颗.*失败 0 颗.*未尝试 0 颗.*待核对 1 颗/);
  expect(last).toMatch(/待核对|核实/);
  expect(last).not.toMatch(/已上架/);
  expect(screen.queryByText(/已上架.*45 分/)).toBeNull();
});

test('本地演示未阻断时，蛋仓拒绝写入只提交一次并透传原始错误', async () => {
  const onToggleListed = vi.fn(async (_eggId: string, _listed: boolean): Promise<void> => {
    throw new Error('蛋仓拒绝写入');
  });
  const onChange = vi.fn();
  render(
    <ShelfV4
      data={emptyMarketData()}
      eggs={[makeEgg('w1')]}
      me="A"
      now={T}
      busy={false}
      onChange={onChange}
      onToggleListed={onToggleListed}
    />,
  );
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-error')).toBeInTheDocument());

  expect(screen.getByTestId('price-error').textContent).toBe('本次上架：成功 0 颗 · 失败 1 颗 · 未尝试 0 颗。蛋仓拒绝写入');
  expect(onToggleListed.mock.calls).toEqual([['w1', true]]);
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'failed');
  expect(screen.getByTestId('price-result-msg-w1').textContent).toBe('蛋仓拒绝写入');
  expect(screen.getByTestId('price-confirm')).toHaveTextContent('重试未成功（1 颗）');
  expect(screen.queryByTestId('price-refresh')).toBeNull();
  expect(screen.getByTestId('price-sheet')).toBeInTheDocument();
  expect(screen.getByTestId('price-input')).toHaveValue(45);
  expect(screen.getByTestId('warehouse-check-w1')).toHaveAttribute('aria-checked', 'true');
  expect(screen.queryByText(/已上架/)).toBeNull();
});

function expectLoginExpired() {
  expect(screen.getByTestId('price-error').textContent).toBe('登录状态已失效，本次未上架');
  expect(screen.getByTestId('price-result-w1')).toHaveTextContent('登录状态已失效，本次未上架');
  expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'failed');
  expect(screen.getByTestId('price-confirm')).toHaveTextContent('重试未成功（1 颗）');
  expect(screen.queryByTestId('price-refresh')).toBeNull();
  expect(screen.getByTestId('price-sheet')).toBeInTheDocument();
  expect(screen.getByTestId('price-input')).toHaveValue(45);
  expect(screen.getByTestId('warehouse-check-w1')).toHaveAttribute('aria-checked', 'true');
  expect(screen.queryByTestId('onsale-card-w1')).toBeNull();
  expect(screen.queryByText(/已上架/)).toBeNull();
}

test.each(['可写', '拒绝写入'])('已知 401，蛋仓%s时不调用蛋仓且保留选择和售价', async (state) => {
  const onToggleListed = vi.fn(async (_eggId: string, _listed: boolean): Promise<void> => {
    if (state === '拒绝写入') throw new Error('蛋仓拒绝写入');
  });
  const { onChange } = renderBlocked({ serverBlocked: 'unauthorized', onToggleListed });
  openAllAt45();
  await screen.findByTestId('price-error');
  expect(onToggleListed).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  expectLoginExpired();
});

test('服务端 401 透传：actions 存在时即使 401 也按服务端拒绝处理并重试错误', async () => {
  const listImpl = vi.fn(async (_egg: WorkflowEgg, _price: number): Promise<void> => {
    throw new MarketApiError(401, 'AUTH', '登录失效');
  });
  const onToggleListed = vi.fn(async () => undefined);
  const onChange = vi.fn();
  render(
    <ShelfV4
      data={emptyMarketData()}
      eggs={[makeEgg('w1')]}
      me="A"
      now={T}
      busy={false}
      actions={{
        list: listImpl,
        reprice: async () => undefined,
        unlist: async () => undefined,
        buy: async () => undefined,
        cancel: async () => undefined,
        ship: async () => undefined,
        confirm: async () => undefined,
        signIn: async () => undefined,
      }}
      onChange={onChange}
      onToggleListed={onToggleListed}
    />,
  );
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-error')).toBeInTheDocument());
  expect(listImpl).toHaveBeenCalledTimes(1);
  expect(onToggleListed).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByTestId('price-error').textContent).toBe('登录状态已失效，本次未上架');
  expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'failed');
  expect(screen.queryByText(/已上架/)).toBeNull();
});

test('集市读取失败：提示集市数据读取失败、本次未上架，不调用本地写入', async () => {
  const onToggleListed = vi.fn(async (_eggId: string, _listed: boolean): Promise<void> => undefined);
  const { onChange } = renderBlocked({ serverBlocked: 'error', onToggleListed });
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-error')).toBeInTheDocument());

  expect(screen.getByTestId('price-error').textContent).toBe('集市数据读取失败，本次未上架');
  expect(onToggleListed).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'failed');
  expect(screen.getByTestId('price-result-w1')).toHaveTextContent('集市数据读取失败，本次未上架');
  expect(screen.queryByText(/已上架/)).toBeNull();
});

test('本地演示兜底（无 actions、无服务端阻断）：仍可逐颗挂出并成功提示', async () => {
  const onToggleListed = vi.fn(async (_eggId: string, _listed: boolean): Promise<void> => undefined);
  const onChange = vi.fn();
  render(
    <ShelfV4
      data={emptyMarketData()}
      eggs={[makeEgg('w1')]}
      me="A"
      now={T}
      busy={false}
      onChange={onChange}
      onToggleListed={onToggleListed}
    />,
  );
  openAllAt45();
  await waitFor(() => expect(screen.queryByTestId('price-sheet')).toBeNull());
  expect(onToggleListed.mock.calls).toEqual([['w1', true]]);
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('status')).toHaveTextContent('已上架：1 颗，售价 45 分');
});

test('MarketPage 接线：server.unauthorized 透传为 serverBlocked，401 时保留选择和售价且不写入蛋仓', async () => {
  const onToggleListed = vi.fn(async (_eggId: string, _listed: boolean): Promise<void> => {
    throw new Error('蛋仓拒绝写入');
  });
  const onChange = vi.fn();
  render(
    <MarketPage
      data={emptyMarketData()}
      eggs={[makeEgg('w1')]}
      me="A"
      now={T}
      busy={false}
      initialTab="mine"
      shelfV4
      onChange={onChange}
      onToggleListed={onToggleListed}
      server={{ unauthorized: true }}
    />,
  );
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-error')).toBeInTheDocument());
  expect(onToggleListed).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  expectLoginExpired();
});

test('MarketPage 接线：server.onRetry 透传为刷新在售回调', async () => {
  const onRetry = vi.fn();
  const list = vi.fn(async (_egg: WorkflowEgg, _price: number): Promise<void> => {
    throw new Error('请求超时');
  });
  render(
    <MarketPage
      data={emptyMarketData()}
      eggs={[makeEgg('w1')]}
      me="A"
      now={T}
      busy={false}
      initialTab="mine"
      shelfV4
      onChange={vi.fn()}
      onToggleListed={vi.fn(async () => undefined)}
      server={{ onRetry }}
      actions={{
        list,
        reprice: async () => undefined,
        unlist: async () => undefined,
        buy: async () => undefined,
        cancel: async () => undefined,
        ship: async () => undefined,
        confirm: async () => undefined,
        signIn: async () => undefined,
      }}
    />,
  );
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-refresh')).toBeInTheDocument());
  expect(screen.queryByTestId('price-confirm')).toBeNull();
  fireEvent.click(screen.getByTestId('price-refresh'));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

test('MarketPage 接线：server.error 透传为 serverBlocked=error，不发起上架', async () => {
  const list = vi.fn(async (_egg: WorkflowEgg, _price: number): Promise<void> => undefined);
  render(
    <MarketPage
      data={emptyMarketData()}
      eggs={[makeEgg('w1')]}
      me="A"
      now={T}
      busy={false}
      initialTab="mine"
      shelfV4
      onChange={vi.fn()}
      onToggleListed={vi.fn(async () => undefined)}
      server={{ error: '集市读取失败' }}
      actions={{
        list,
        reprice: async () => undefined,
        unlist: async () => undefined,
        buy: async () => undefined,
        cancel: async () => undefined,
        ship: async () => undefined,
        confirm: async () => undefined,
        signIn: async () => undefined,
      }}
    />,
  );
  openAllAt45();
  await waitFor(() => expect(screen.getByTestId('price-error')).toBeInTheDocument());
  expect(list).not.toHaveBeenCalled();
  expect(screen.getByTestId('price-error').textContent).toBe('集市数据读取失败，本次未上架');
});

test.each(['points', 'free'] as const)('%s 批量重试保留上架方式与备注，不重复提交已成功的蛋', async (kind) => {
  const note = '晚上八点交付';
  const price = kind === 'free' ? 0 : 45;
  const listImpl = vi.fn<MarketActions['list']>().mockResolvedValue(undefined)
    .mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('第二颗拒绝'));
  render(<StatefulShelf ids={['w1', 'w2', 'w3']} listImpl={listImpl} />);
  fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
  fireEvent.click(screen.getByTestId('warehouse-all-list'));
  fireEvent.click(screen.getByTestId('sheet-kind-' + kind));
  if (kind === 'points') fireEvent.click(screen.getByTestId('price-quick-45'));
  fireEvent.change(screen.getByTestId('note-input'), { target: { value: note } });
  fireEvent.click(screen.getByTestId('price-confirm'));
  await screen.findByTestId('price-error');
  expect(listedIds(listImpl)).toEqual(['w1', 'w2']);
  expect(screen.getByTestId('sheet-kind-' + kind)).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByTestId('note-input')).toHaveValue(note);
  expect(screen.getByTestId('price-result-w3')).toHaveAttribute('data-status', 'untried');
  fireEvent.click(screen.getByTestId('price-confirm'));
  await waitFor(() => expect(screen.queryByTestId('price-sheet')).toBeNull());
  expect(listedIds(listImpl)).toEqual(['w1', 'w2', 'w2', 'w3']);
  for (const [, amount, options] of listImpl.mock.calls) {
    expect(amount).toBe(price);
    expect(options).toEqual({ kind, note });
  }
  expect(screen.getByRole('status')).toHaveTextContent(
    kind === 'free' ? '已上架 3 颗，免费赠送' : '已上架 3 颗，售价 45 分',
  );
  for (const id of ['w1', 'w2', 'w3']) {
    expect(screen.getByTestId('onsale-card-' + id)).toHaveTextContent(note);
  }
});
