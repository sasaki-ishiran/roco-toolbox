import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import type { MarketOrder } from '../../domain/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { MarketApiError } from '../../api/market';
import { MarketPage, type MarketActions } from './MarketPage';
import { emptyMarketData, type MarketData } from './marketModel';

/**
 * S30 集市服务端接线：页面只负责调 `actions`；请求路径 / body 由 `src/api/market.test.ts` 覆盖。
 * 这里验「按钮 → 对应 action」、订单侧按钮出现规则、401 / 网络失败提示。
 */
const T = Date.parse('2026-12-08T02:00:00Z');

const egg = (id: string, accountId = 'me', overrides: Partial<WorkflowEgg> = {}): WorkflowEgg => ({
  id,
  accountId,
  gameAccountKey: `uid:${accountId}`,
  accountName: accountId === 'me' ? '我' : '阿甲',
  eggGameId: 3227,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  provenance: 'external',
  confidence: 'manual',
  kind: 'ordinary',
  status: 'available',
  listed: false,
  location: 'bag',
  labelSource: 'manual',
  ...overrides,
});

const order = (overrides: Partial<MarketOrder> = {}): MarketOrder => ({
  id: 'o1',
  listingId: 'l1',
  eggId: 'e1',
  sellerAccountId: 'seller',
  buyerAccountId: 'me',
  price: 30,
  status: 'placed',
  createdAt: T,
  ...overrides,
});

const serverData = (input: {
  prices?: MarketData['prices'];
  orders?: MarketOrder[];
} = {}): MarketData => ({
  ...emptyMarketData(),
  prices: input.prices ?? {},
  orders: input.orders ?? [],
  points: { available: 100, settling: 0 },
  serverMode: true,
});

const actions = (overrides: Partial<MarketActions> = {}): MarketActions => ({
  list: vi.fn().mockResolvedValue(undefined),
  reprice: vi.fn().mockResolvedValue(undefined),
  unlist: vi.fn().mockResolvedValue(undefined),
  buy: vi.fn().mockResolvedValue(undefined),
  cancel: vi.fn().mockResolvedValue(undefined),
  ship: vi.fn().mockResolvedValue(undefined),
  confirm: vi.fn().mockResolvedValue(undefined),
  signIn: vi.fn().mockResolvedValue(undefined),
  ...overrides,
});

function Harness({
  initial,
  eggs,
  initialTab,
  act,
}: {
  initial: MarketData;
  eggs: readonly WorkflowEgg[];
  initialTab?: 'browse' | 'mine' | 'orders';
  act: MarketActions;
}) {
  const [data, setData] = useState(initial);
  return (
    <MarketPage
      data={data}
      eggs={eggs}
      me="me"
      now={T}
      busy={false}
      embedded
      initialTab={initialTab}
      onChange={setData}
      onToggleListed={vi.fn()}
      actions={act}
    />
  );
}

test('我的货架：未上架蛋填价 → actions.list(egg, price)', async () => {
  const act = actions();
  render(<Harness initial={serverData()} eggs={[egg('e1')]} initialTab="mine" act={act} />);
  fireEvent.click((document.querySelector('[data-testid="market-my-listing"]') as Element));
  fireEvent.change(screen.getByTestId('market-price-input'), { target: { value: '30' } });
  fireEvent.click(screen.getByTestId('market-sheet-ok'));
  await waitFor(() => expect(act.list).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1' }), 30));
  expect(screen.getByRole('status')).toHaveTextContent('已上架');
});

test('我的货架：改价 → actions.reprice；下架 → actions.unlist', async () => {
  const act = actions();
  const data = serverData({ prices: { e1: { price: 40, at: T } } });
  render(<Harness initial={data} eggs={[egg('e1', 'me', { listed: true })]} initialTab="mine" act={act} />);

  fireEvent.click((document.querySelector('[data-testid="market-my-listing"]') as Element));
  fireEvent.change(screen.getByTestId('market-price-input'), { target: { value: '50' } });
  fireEvent.click(screen.getByTestId('market-sheet-ok'));
  await waitFor(() => expect(act.reprice).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1' }), 50));

  fireEvent.click((document.querySelector('[data-testid="market-my-listing"]') as Element));
  fireEvent.click(screen.getByTestId('market-unlist'));
  await waitFor(() => expect(act.unlist).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1' })));
});

test('集市：买别人的蛋 → actions.buy(egg)', async () => {
  const act = actions();
  const other = egg('e2', 'seller', { listed: true });
  render(<Harness initial={serverData({ prices: { e2: { price: 60, at: T } } })} eggs={[other]} act={act} />);
  const card = document.querySelector('[data-group-key="species:3227"]');
  expect(card).toBeTruthy();
  fireEvent.click(card as HTMLElement);
  fireEvent.click(within(screen.getByTestId('market-egg-grid')).getByTestId('market-buy'));
  fireEvent.click(screen.getByTestId('market-sheet-ok'));
  await waitFor(() => expect(act.buy).toHaveBeenCalledWith(expect.objectContaining({ id: 'e2' })));
});

test('我的订单：卖家 placed 可发货；买家 placed 不可确认、delivered 才可确认；状态文案不互换', async () => {
  const act = actions();
  const data = serverData({
    orders: [
      order({ id: 'sell-1', sellerAccountId: 'me', buyerAccountId: 'a', status: 'placed' }),
      order({ id: 'buy-1', sellerAccountId: 'a', buyerAccountId: 'me', status: 'placed' }),
      order({ id: 'buy-2', sellerAccountId: 'a', buyerAccountId: 'me', status: 'delivered' }),
    ],
  });
  render(<Harness initial={data} eggs={[egg('e1')]} initialTab="orders" act={act} />);

  const row = (id: string) => document.querySelector(`[data-order-id="${id}"]`) as HTMLElement;
  // 2026-12-08：卡上不再有按钮，点卡片开弹窗再操作
  expect(within(row('sell-1')).queryByTestId('market-ship-order')).toBeNull();

  // placed 只能等卖家交付 / 撤单，不能确认收货（confirmOrder 只接受 delivered）
  fireEvent.click(row('buy-1'));
  const placedDialog = screen.getByTestId('market-order-dialog');
  expect(within(placedDialog).getByText('待交付')).toBeTruthy();
  expect(within(placedDialog).queryByText('待确认')).toBeNull();
  expect(within(placedDialog).queryByTestId('market-confirm-order')).toBeNull();
  expect(within(placedDialog).getByTestId('market-cancel-order')).toBeTruthy();

  fireEvent.click(row('sell-1'));
  fireEvent.click(screen.getByTestId('market-ship-order'));
  await waitFor(() => expect(act.ship).toHaveBeenCalledWith('sell-1'));
  fireEvent.click(row('sell-1'));
  fireEvent.click(screen.getByTestId('market-cancel-order'));
  await waitFor(() => expect(act.cancel).toHaveBeenCalledWith('sell-1'));

  fireEvent.click(row('buy-2'));
  const deliveredDialog = screen.getByTestId('market-order-dialog');
  expect(within(deliveredDialog).getByText('已交付，待确认')).toBeTruthy();
  fireEvent.click(within(deliveredDialog).getByTestId('market-confirm-order'));
  await waitFor(() => expect(act.confirm).toHaveBeenCalledWith('buy-2'));
});

test('401：按钮动作提示登录，不把服务端错误码甩给用户', async () => {
  const act = actions({
    unlist: vi.fn().mockRejectedValue(new MarketApiError(401, 'UNAUTHENTICATED', '未登录')),
  });
  const data = serverData({ prices: { e1: { price: 40, at: T } } });
  render(<Harness initial={data} eggs={[egg('e1', 'me', { listed: true })]} initialTab="mine" act={act} />);
  fireEvent.click((document.querySelector('[data-testid="market-my-listing"]') as Element));
  fireEvent.click(screen.getByTestId('market-unlist'));
  await waitFor(() => expect(screen.getByText('请先登录后再操作')).toBeTruthy());
  expect(screen.queryByText(/UNAUTHENTICATED/)).toBeNull();
});

test('网络失败：提示可重试文案，按钮恢复可用', async () => {
  const act = actions({
    unlist: vi.fn().mockRejectedValue(new MarketApiError(0, 'NETWORK', '网络连接失败，请重试')),
  });
  const data = serverData({ prices: { e1: { price: 40, at: T } } });
  render(<Harness initial={data} eggs={[egg('e1', 'me', { listed: true })]} initialTab="mine" act={act} />);
  fireEvent.click((document.querySelector('[data-testid="market-my-listing"]') as Element));
  fireEvent.click(screen.getByTestId('market-unlist'));
  await waitFor(() => expect(screen.getByText('网络连接失败，请重试')).toBeTruthy());
  expect(screen.getByTestId('market-unlist')).not.toBeDisabled();
});

test('服务端状态：401 提示登录、加载中 / 读取失败给状态与重试', () => {
  const retry = vi.fn();
  render(
    <MarketPage
      data={serverData()}
      eggs={[]}
      me="me"
      now={T}
      busy={false}
      embedded
      onChange={() => undefined}
      onToggleListed={vi.fn()}
      actions={actions()}
      server={{ unauthorized: true, loading: true, error: '网络连接失败，请重试', onRetry: retry }}
    />,
  );
  expect(screen.getByTestId('market-login-hint')).toHaveTextContent('登录后才能同步集市与积分');
  expect(screen.getByTestId('market-loading')).toHaveTextContent('正在读取集市');
  expect(screen.getByTestId('market-server-error')).toHaveTextContent('网络连接失败');
  fireEvent.click(within(screen.getByTestId('market-server-error')).getByRole('button', { name: '重试' }));
  expect(retry).toHaveBeenCalledTimes(1);
});
