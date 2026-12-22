import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { MarketOrder } from '../../domain/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { MarketPage, type MarketActions } from './MarketPage';
import { emptyMarketData, type MarketData } from './marketModel';

/**
 * T-20261223-01 我的订单 UI 升级：
 * 待办分组、免费单、交付信息 / 挂单说明 / 备注时间线、卖家快捷备注、买家申诉与评价、争议中禁用操作。
 */
const T = Date.parse('2026-12-23T02:00:00Z');

afterEach(cleanup);

const egg = (id = 'e1'): WorkflowEgg => ({
  id,
  accountId: 'seller',
  gameAccountKey: 'uid:seller',
  accountName: '阿甲',
  eggGameId: 3227,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  provenance: 'external',
  confidence: 'system',
  kind: 'ordinary',
  status: 'available',
  listed: true,
  location: 'bag',
  labelSource: 'system',
  lastConfirmedAt: 1,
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

type Dispute = NonNullable<MarketOrder['dispute']>;

const openDispute = (overrides: Partial<Dispute> = {}): Dispute => ({
  reason: 'not_received',
  statement: '没收到蛋',
  status: 'open',
  createdAt: T + 3,
  resolvedAt: null,
  resolver: null,
  resolutionNote: null,
  openedBy: 'me',
  ...overrides,
});

const allActions = (overrides: Partial<MarketActions> = {}): MarketActions => ({
  list: vi.fn().mockResolvedValue(undefined),
  reprice: vi.fn().mockResolvedValue(undefined),
  unlist: vi.fn().mockResolvedValue(undefined),
  buy: vi.fn().mockResolvedValue(undefined),
  cancel: vi.fn().mockResolvedValue(undefined),
  ship: vi.fn().mockResolvedValue(undefined),
  confirm: vi.fn().mockResolvedValue(undefined),
  signIn: vi.fn().mockResolvedValue(undefined),
  rate: vi.fn().mockResolvedValue(undefined),
  dispute: vi.fn().mockResolvedValue(undefined),
  orderNote: vi.fn().mockResolvedValue(undefined),
  ...overrides,
});

function Harness({
  initial,
  eggs,
  actions,
  initialTab = 'orders',
}: {
  initial: MarketData;
  eggs: readonly WorkflowEgg[];
  actions?: MarketActions;
  initialTab?: 'browse' | 'mine' | 'orders';
}) {
  const [data, setData] = useState(initial);
  return (
    <MarketPage
      data={data}
      eggs={eggs}
      me="me"
      now={T}
      busy={false}
      initialTab={initialTab}
      onChange={setData}
      onToggleListed={async () => undefined}
      actions={actions}
    />
  );
}

const orderCard = (id: string): HTMLElement => {
  const card = document.querySelector(`[data-testid="market-my-order"][data-order-id="${id}"]`);
  if (!(card instanceof HTMLElement)) throw new Error(`找不到订单卡 ${id}`);
  return card;
};

const dialogNow = (): HTMLElement => screen.getByTestId('market-order-dialog');

describe('我的订单升级：待办分组', () => {
  test('待办计数与分组筛选：争议优先置顶，再点同一项恢复全部，可与状态筛选组合', () => {
    const data: MarketData = {
      ...emptyMarketData(),
      orders: [
        order({ id: 'o-done', status: 'done', price: 35, confirmedAt: T + 10 }),
        order({
          id: 'o-confirm',
          sellerAccountId: 'a',
          buyerAccountId: 'me',
          status: 'delivered',
          deliveredAt: T + 2,
          createdAt: T + 2,
        }),
        order({
          id: 'o-deliver',
          sellerAccountId: 'me',
          buyerAccountId: 'a',
          status: 'placed',
          createdAt: T + 1,
        }),
        order({
          id: 'o-dispute',
          sellerAccountId: 'a',
          buyerAccountId: 'me',
          status: 'delivered',
          deliveredAt: T + 3,
          createdAt: T + 3,
          dispute: openDispute(),
        }),
      ],
    };
    render(<Harness initial={data} eggs={[egg()]} />);

    const todo = screen.getByTestId('market-order-todo');
    expect(within(todo).getByTestId('market-order-todo-toDeliver')).toHaveTextContent('待我送出（1）');
    expect(within(todo).getByTestId('market-order-todo-toConfirm')).toHaveTextContent('等买家确认（1）');
    expect(within(todo).getByTestId('market-order-todo-disputed')).toHaveTextContent('申诉/争议（1）');

    const idsOf = () =>
      screen.getAllByTestId('market-my-order').map((row) => row.getAttribute('data-order-id'));
    expect(idsOf()).toEqual(['o-dispute', 'o-deliver', 'o-confirm', 'o-done']);

    fireEvent.click(screen.getByTestId('market-order-todo-toDeliver'));
    expect(idsOf()).toEqual(['o-deliver']);
    fireEvent.click(screen.getByTestId('market-order-todo-toDeliver'));
    expect(idsOf()).toEqual(['o-dispute', 'o-deliver', 'o-confirm', 'o-done']);

    fireEvent.click(screen.getByTestId('market-order-todo-toConfirm'));
    expect(idsOf()).toEqual(['o-confirm']);
    fireEvent.click(screen.getByTestId('market-order-todo-toConfirm'));

    fireEvent.click(screen.getByTestId('market-order-todo-disputed'));
    expect(idsOf()).toEqual(['o-dispute']);
    fireEvent.click(screen.getByTestId('order-filter-done'));
    expect(screen.queryAllByTestId('market-my-order')).toHaveLength(0);
    expect(screen.getByTestId('market-order-group-empty')).toBeTruthy();
    fireEvent.click(screen.getByTestId('order-filter-all'));
    expect(idsOf()).toEqual(['o-dispute']);
    fireEvent.click(screen.getByTestId('market-order-todo-disputed'));
    expect(idsOf()).toContain('o-done');
  });

  test('空订单不显示待办分组', () => {
    render(<Harness initial={{ ...emptyMarketData(), orders: [] }} eggs={[egg()]} />);
    expect(screen.getByTestId('market-empty-orders')).toBeTruthy();
    expect(screen.queryByTestId('market-order-todo')).toBeNull();
  });
});

describe('我的订单升级：订单弹层展示', () => {
  test('弹层展示收蛋信息、挂单说明、统一进度与已发生时间；空角色显示未填写', () => {
    const data: MarketData = {
      ...emptyMarketData(),
      orders: [
        order({
          id: 'o-info',
          sellerAccountId: 'a',
          buyerAccountId: 'me',
          status: 'delivered',
          deliveredAt: T + 1,
          price: 30,
          buyerRole: '阿布',
          buyerContact: '游戏号 2233',
          buyerNote: '晚上八点在线',
          listingNote: '只换绿窝蛋',
        }),
        order({
          id: 'o-blank',
          sellerAccountId: 'a',
          buyerAccountId: 'me',
          status: 'placed',
          price: 30,
          buyerRole: '   ',
        }),
      ],
    };
    render(<Harness initial={data} eggs={[egg()]} />);

    fireEvent.click(orderCard('o-info'));
    const dialog = dialogNow();
    const info = within(dialog).getByTestId('market-order-delivery-info');
    expect(info).toHaveTextContent('收蛋角色');
    expect(within(dialog).getByTestId('market-order-buyer-role')).toHaveTextContent('阿布');
    expect(within(dialog).getByTestId('market-order-buyer-contact')).toHaveTextContent('游戏号 2233');
    expect(within(dialog).getByTestId('market-order-buyer-note')).toHaveTextContent('晚上八点在线');
    expect(within(dialog).getByTestId('market-order-listing-note')).toHaveTextContent('只换绿窝蛋');
    expect(within(dialog).getByTestId('market-order-next')).toHaveTextContent('48h 未确认自动确认');
    expect(within(dialog).getByTestId('market-order-next')).toHaveTextContent('积分立即结算给卖家');
    expect(within(dialog).getByTestId('market-order-deadline')).toBeTruthy();
    const times = within(dialog).getByTestId('order-times');
    expect(times).toHaveTextContent('下单时间');
    expect(times).toHaveTextContent('交付时间');
    expect(within(times).queryByText('确认时间')).toBeNull();
    expect(within(times).queryByText('取消时间')).toBeNull();
    fireEvent.click(within(dialog).getByText('关闭'));

    fireEvent.click(orderCard('o-blank'));
    const blankDialog = dialogNow();
    expect(within(blankDialog).getByTestId('market-order-buyer-role')).toHaveTextContent('未填写');
    expect(within(blankDialog).getByTestId('market-order-next')).toHaveTextContent('72h 未送出自动取消并退回');
  });

  test('免费单价格位显示免费送，已完成免费单不显示评价入口', () => {
    const data: MarketData = {
      ...emptyMarketData(),
      orders: [
        order({
          id: 'o-free',
          kind: 'free',
          price: 0,
          sellerAccountId: 'a',
          buyerAccountId: 'me',
          status: 'done',
          confirmedAt: T + 1,
        }),
        order({
          id: 'o-paid',
          price: 30,
          sellerAccountId: 'a',
          buyerAccountId: 'me',
          status: 'done',
          confirmedAt: T + 2,
        }),
      ],
    };
    render(<Harness initial={data} eggs={[egg()]} actions={allActions()} />);

    const freeCard = orderCard('o-free');
    expect(within(freeCard).getByTestId('market-order-price')).toHaveTextContent('免费送');
    expect(within(freeCard).getByTestId('market-order-status')).toHaveTextContent('已完成');
    fireEvent.click(freeCard);
    const dialog = dialogNow();
    expect(within(dialog).getAllByText('免费送').length).toBeGreaterThan(0);
    expect(within(dialog).getByTestId('market-order-next')).toHaveTextContent('免费赠送已完成，不涉及积分');
    expect(within(dialog).queryByTestId('market-order-rating')).toBeNull();
    fireEvent.click(within(dialog).getByText('关闭'));

    fireEvent.click(orderCard('o-paid'));
    expect(within(dialogNow()).getByTestId('market-order-rating')).toBeTruthy();
  });
});

describe('我的订单升级：卖家快捷备注', () => {
  test('快捷语写剪贴板并调用 actions.orderNote，超长原位报错；备注时间线展示', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      const orderNote = vi.fn().mockResolvedValue(undefined);
      const data: MarketData = {
        ...emptyMarketData(),
        orders: [
          order({
            id: 'o-sell',
            sellerAccountId: 'me',
            buyerAccountId: 'a',
            status: 'delivered',
            deliveredAt: T + 1,
            notes: [
              { id: 'n2', body: '收到啦', createdAt: T + 6, authorSide: 'buy' },
              { id: 'n1', body: '已送出，请确认', createdAt: T + 5, authorSide: 'sell' },
            ],
          }),
        ],
      };
      render(<Harness initial={data} eggs={[egg()]} actions={allActions({ orderNote })} />);
      fireEvent.click(orderCard('o-sell'));
      const dialog = dialogNow();

      const timeline = within(dialog).getByTestId('market-order-notes');
      const entries = within(timeline).getAllByTestId('market-order-note');
      expect(entries).toHaveLength(2);
      expect(entries[0]).toHaveTextContent('已送出，请确认');
      expect(entries[1]).toHaveTextContent('收到啦');
      expect(timeline).toHaveTextContent('卖家');
      expect(timeline).toHaveTextContent('买家');

      const quick0 = within(dialog).getByTestId('market-order-note-quick-0');
      expect(quick0).toHaveTextContent('我现在可以送，你在吗');
      expect(within(dialog).getByTestId('market-order-note-quick-1')).toHaveTextContent('请告诉我你在哪个家园');
      expect(within(dialog).getByTestId('market-order-note-quick-2')).toHaveTextContent('已送出，请确认');

      fireEvent.click(quick0);
      expect(writeText).toHaveBeenCalledWith('我现在可以送，你在吗');
      await waitFor(() => expect(orderNote).toHaveBeenCalledWith('o-sell', '我现在可以送，你在吗'));
      await waitFor(() =>
        expect(within(dialog).getByTestId('market-order-note-notice')).toHaveTextContent('已记入订单并提醒买家'),
      );

      const input = within(dialog).getByTestId('market-order-note-input');
      fireEvent.change(input, { target: { value: 'a'.repeat(81) } });
      expect(within(dialog).getByTestId('market-order-note-error')).toHaveTextContent('备注最多 80 字');
      fireEvent.click(within(dialog).getByTestId('market-order-note-submit'));
      expect(orderNote).toHaveBeenCalledTimes(1);

      fireEvent.change(input, { target: { value: '  快来吧  ' } });
      fireEvent.click(within(dialog).getByTestId('market-order-note-submit'));
      await waitFor(() => expect(orderNote).toHaveBeenCalledWith('o-sell', '快来吧'));
      expect(writeText).toHaveBeenCalledWith('快来吧');
      expect(orderNote).toHaveBeenCalledTimes(2);
    } finally {
      if (originalClipboard) {
        Object.defineProperty(navigator, 'clipboard', originalClipboard);
      } else {
        delete (navigator as unknown as { clipboard?: unknown }).clipboard;
      }
    }
  });
});

describe('我的订单升级：买家申诉与评价', () => {
  test('shipped 买家可申诉：原因 + 陈述校验并调用 actions.dispute', async () => {
    const dispute = vi.fn().mockResolvedValue(undefined);
    const data: MarketData = {
      ...emptyMarketData(),
      orders: [
        order({
          id: 'o-ship',
          sellerAccountId: 'a',
          buyerAccountId: 'me',
          status: 'delivered',
          deliveredAt: T + 1,
          price: 30,
        }),
      ],
    };
    render(<Harness initial={data} eggs={[egg()]} actions={allActions({ dispute })} />);
    fireEvent.click(orderCard('o-ship'));
    const dialog = dialogNow();
    expect(within(dialog).getByTestId('market-order-dispute-form')).toBeTruthy();
    expect(within(dialog).getByTestId('market-order-dispute-reason-not_received')).toBeChecked();

    fireEvent.change(within(dialog).getByTestId('market-order-dispute-statement'), {
      target: { value: '字'.repeat(201) },
    });
    expect(within(dialog).getByTestId('market-order-dispute-error')).toHaveTextContent('申诉陈述最多 200 字');
    fireEvent.click(within(dialog).getByTestId('market-order-dispute-submit'));
    expect(dispute).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByTestId('market-order-dispute-reason-wrong_egg'));
    expect(within(dialog).getByTestId('market-order-dispute-reason-wrong_egg')).toBeChecked();
    fireEvent.change(within(dialog).getByTestId('market-order-dispute-statement'), {
      target: { value: '  送错了蛋  ' },
    });
    fireEvent.click(within(dialog).getByTestId('market-order-dispute-submit'));
    await waitFor(() => expect(dispute).toHaveBeenCalledWith('o-ship', 'wrong_egg', '送错了蛋'));
    await waitFor(() =>
      expect(within(dialog).getByTestId('market-order-dispute-notice')).toHaveTextContent('已提交申诉'),
    );
  });

  test('completed 付费买家可评价：好/一般/差 + 备注校验并调用 actions.rate；已评价不显示', async () => {
    const rate = vi.fn().mockResolvedValue(undefined);
    const data: MarketData = {
      ...emptyMarketData(),
      orders: [
        order({
          id: 'o-rate',
          sellerAccountId: 'a',
          buyerAccountId: 'me',
          status: 'done',
          price: 45,
          confirmedAt: T + 1,
        }),
        order({
          id: 'o-rated',
          sellerAccountId: 'a',
          buyerAccountId: 'me',
          status: 'done',
          price: 45,
          confirmedAt: T + 2,
          rated: true,
        }),
      ],
    };
    render(<Harness initial={data} eggs={[egg()]} actions={allActions({ rate })} />);
    fireEvent.click(orderCard('o-rate'));
    const dialog = dialogNow();
    expect(within(dialog).getByTestId('market-order-rate-good')).toHaveTextContent('好');
    expect(within(dialog).getByTestId('market-order-rate-neutral')).toHaveTextContent('一般');
    expect(within(dialog).getByTestId('market-order-rate-bad')).toHaveTextContent('差');

    fireEvent.change(within(dialog).getByTestId('market-order-rate-note'), {
      target: { value: '好'.repeat(61) },
    });
    expect(within(dialog).getByTestId('market-order-rate-error')).toHaveTextContent('评价备注最多 60 字');
    fireEvent.click(within(dialog).getByTestId('market-order-rate-good'));
    fireEvent.click(within(dialog).getByTestId('market-order-rate-submit'));
    expect(rate).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByTestId('market-order-rate-note'), {
      target: { value: '  很快  ' },
    });
    fireEvent.click(within(dialog).getByTestId('market-order-rate-submit'));
    await waitFor(() => expect(rate).toHaveBeenCalledWith('o-rate', 'good', '很快'));
    await waitFor(() =>
      expect(within(dialog).getByTestId('market-order-rate-notice')).toHaveTextContent('已提交评价'),
    );
    fireEvent.click(within(dialog).getByText('关闭'));

    fireEvent.click(orderCard('o-rated'));
    expect(within(dialogNow()).queryByTestId('market-order-rating')).toBeNull();
  });
});

describe('我的订单升级：争议中锁定操作', () => {
  test('open 争议买卖双方都显示争议中，确认 / 取消 / 发货按钮不显示；已裁定展示裁定结果', () => {
    const data: MarketData = {
      ...emptyMarketData(),
      orders: [
        order({
          id: 'o-buy-dispute',
          sellerAccountId: 'a',
          buyerAccountId: 'me',
          status: 'delivered',
          deliveredAt: T + 1,
          price: 30,
          dispute: openDispute(),
        }),
        order({
          id: 'o-sell-dispute',
          sellerAccountId: 'me',
          buyerAccountId: 'a',
          status: 'delivered',
          deliveredAt: T + 1,
          price: 30,
          dispute: openDispute({ openedBy: 'a' }),
        }),
        order({
          id: 'o-resolved',
          sellerAccountId: 'a',
          buyerAccountId: 'me',
          status: 'done',
          price: 30,
          confirmedAt: T + 2,
          dispute: {
            reason: 'not_received',
            statement: '一直没收到',
            status: 'resolved_release',
            createdAt: T + 3,
            resolvedAt: T + 4,
            resolver: 'admin',
            resolutionNote: '已放款给卖家',
            openedBy: 'me',
          },
        }),
      ],
    };
    render(<Harness initial={data} eggs={[egg()]} actions={allActions()} />);

    for (const id of ['o-buy-dispute', 'o-sell-dispute']) {
      const card = orderCard(id);
      expect(within(card).getByTestId('market-order-status')).toHaveTextContent('争议中');
      fireEvent.click(card);
      const dialog = dialogNow();
      expect(within(dialog).getByTestId('market-order-progress-label')).toHaveTextContent('争议中');
      expect(within(dialog).getByTestId('market-order-dispute-status')).toHaveTextContent('争议中');
      expect(within(dialog).getByTestId('market-order-dispute-view')).toHaveTextContent('没收到');
      expect(within(dialog).getByTestId('market-order-dispute-statement-text')).toHaveTextContent('没收到蛋');
      expect(within(dialog).queryByTestId('market-confirm-order')).toBeNull();
      expect(within(dialog).queryByTestId('market-cancel-order')).toBeNull();
      expect(within(dialog).queryByTestId('market-ship-order')).toBeNull();
      expect(within(dialog).queryByTestId('market-order-dispute-form')).toBeNull();
      fireEvent.click(within(dialog).getByText('关闭'));
    }

    fireEvent.click(orderCard('o-resolved'));
    const resolvedDialog = dialogNow();
    expect(within(resolvedDialog).getByTestId('market-order-dispute-status')).toHaveTextContent('已裁定放款');
    expect(within(resolvedDialog).getByTestId('market-order-dispute-resolution')).toHaveTextContent('已放款给卖家');
    expect(within(resolvedDialog).queryByTestId('market-order-dispute-form')).toBeNull();
  });
});
