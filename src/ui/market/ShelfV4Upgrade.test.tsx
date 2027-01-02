import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { MarketListing } from '../../api/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { emptyMarketData, type MarketData } from './marketModel';
import { priceReferenceText } from './marketUpgradeModel';
import type { MarketActions } from './MarketPage';
import { ShelfV4 } from './ShelfV4';

/**
 * 卖家货架 v4 升级夜间批（T-20261223-01）：
 * 挂单类型（积分出售 / 免费赠送）、挂单说明、成交参考、卖家自报可交付。
 */

const T = Date.parse('2026-12-23T12:00:00+08:00');
const ME = 'A';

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

const makeEgg = (id: string, gameId: number, listed: boolean): WorkflowEgg => ({
  id,
  accountId: ME,
  gameAccountKey: 'uid:1001',
  accountName: '甲',
  eggGameId: gameId,
  nature: '固执',
  body: '大块头',
  voice: '婉转声',
  provenance: 'self-bred',
  confidence: 'manual',
  labelSource: 'manual',
  kind: 'ordinary',
  status: 'available',
  listed,
  location: 'bag',
  greenNest: false,
  heightCm: 40,
  weightGrams: 18000,
  obtainedAt: '2026-12-22T21:08:00+08:00',
  lastConfirmedAt: T,
  parents: { mother, fathers: [father] },
});

const EGGS: WorkflowEgg[] = [
  makeEgg('w1', 3103, false),
  makeEgg('w2', 3754, false),
  makeEgg('s1', 3754, true),
  makeEgg('s2', 3545, true),
  makeEgg('s3', 3083, true),
];

const eggOf = (id: string): WorkflowEgg => {
  const egg = EGGS.find((item) => item.id === id);
  if (!egg) throw new Error(`missing egg ${id}`);
  return egg;
};

const PRICE_STATS = {
  eggGameId: 3754,
  sampleCount: 6,
  minPrice: 40,
  maxPrice: 70,
  medianPrice: 55,
  lowSample: false,
  windowDays: 30,
};

const listing = (overrides: Partial<MarketListing> & { id: string; eggKey: string }): MarketListing => ({
  accountId: ME,
  eggSnapshot: eggOf(overrides.eggKey),
  price: 0,
  status: 'active',
  createdAt: T - 5000,
  updatedAt: T - 5000,
  sellerName: '甲',
  kind: 'points',
  ...overrides,
});

function fixture(): MarketData {
  return {
    ...emptyMarketData(),
    prices: {
      s1: { price: 45, at: T - 1000 },
      s2: { price: 0, at: T - 900 },
      s3: { price: 60, at: T - 800 },
    },
    listings: [
      listing({
        id: 'l-s1',
        eggKey: 's1',
        price: 45,
        kind: 'points',
        note: '晚上八点后交付',
        priceStats: PRICE_STATS,
      }),
      listing({ id: 'l-s2', eggKey: 's2', price: 0, kind: 'free', note: '送有缘人' }),
      listing({ id: 'l-s3', eggKey: 's3', price: 60, kind: 'points' }),
    ],
  };
}

function makeActions() {
  return {
    list: vi.fn(
      async (
        _egg: WorkflowEgg,
        _price: number,
        _options?: { kind?: 'points' | 'free'; note?: string },
      ) => undefined,
    ),
    reprice: vi.fn(async (_egg: WorkflowEgg, _price: number, _note?: string) => undefined),
    unlist: vi.fn(async () => undefined),
    buy: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    ship: vi.fn(async () => undefined),
    confirm: vi.fn(async () => undefined),
    signIn: vi.fn(async () => undefined),
    setDeliverable: vi.fn(
      async (_input: { available?: boolean; scheduleText?: string }) => undefined,
    ),
  } satisfies MarketActions;
}

function renderShelf(data: MarketData = fixture(), actions?: MarketActions) {
  const onChange = vi.fn();
  const onToggleListed = vi.fn(async () => undefined);
  render(
    <ShelfV4
      data={data}
      eggs={EGGS}
      me={ME}
      now={T}
      busy={false}
      actions={actions}
      onChange={onChange}
      onToggleListed={onToggleListed}
    />,
  );
  return { onChange, onToggleListed };
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('卖家货架 v4 升级 · 挂单类型 / 说明 / 成交参考 / 可交付', () => {
  test('选免费赠送并填说明：价格固定 0，actions.list 收到 kind=free、note 与 0 价', async () => {
    const actions = makeActions();
    renderShelf(fixture(), actions);

    fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
    fireEvent.click(screen.getByTestId('warehouse-list-w1'));

    const sheet = screen.getByTestId('price-sheet');
    expect(within(sheet).getByTestId('sheet-kind-points')).toHaveAttribute('aria-checked', 'true');
    expect(within(sheet).getByTestId('sheet-kind-free')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('price-input')).toBeEnabled();

    fireEvent.click(screen.getByTestId('sheet-kind-free'));
    expect(screen.getByTestId('sheet-kind-free')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('sheet-kind-points')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('price-input')).toBeDisabled();
    expect(screen.getByTestId('price-input')).toHaveValue(0);
    expect(screen.queryByTestId('price-quick')).toBeNull();
    expect(screen.queryByTestId('price-reference')).toBeNull();

    fireEvent.change(screen.getByTestId('note-input'), { target: { value: '自提，今晚在线' } });
    fireEvent.click(screen.getByTestId('price-confirm'));

    await waitFor(() => expect(actions.list).toHaveBeenCalledTimes(1));
    expect(actions.list).toHaveBeenCalledWith(eggOf('w1'), 0, {
      kind: 'free',
      note: '自提，今晚在线',
      skipRefresh: true,
    });
    await waitFor(() => expect(screen.queryByTestId('price-sheet')).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('已上架：1 颗，免费赠送');
  });

  test('挂单说明超过 80 字：原位报错、弹层不关且不调用 actions.list', async () => {
    const actions = makeActions();
    renderShelf(fixture(), actions);

    fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
    fireEvent.click(screen.getByTestId('warehouse-list-w1'));
    fireEvent.change(screen.getByTestId('note-input'), { target: { value: '字'.repeat(81) } });
    fireEvent.click(screen.getByTestId('price-confirm'));

    expect(screen.getByTestId('note-error')).toHaveTextContent('挂单说明最多 80 字');
    expect(screen.getByTestId('price-sheet')).toBeInTheDocument();
    expect(actions.list).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('note-input'), { target: { value: '字'.repeat(80) } });
    expect(screen.queryByTestId('note-error')).toBeNull();
    fireEvent.change(screen.getByTestId('price-input'), { target: { value: '50' } });
    fireEvent.click(screen.getByTestId('price-confirm'));

    await waitFor(() => expect(actions.list).toHaveBeenCalledTimes(1));
    expect(actions.list.mock.calls[0]?.[2]).toEqual({ kind: 'points', note: '字'.repeat(80), skipRefresh: true });
  });

  test('成交参考：同物种无数据时显示「暂无成交」，有 priceStats 时展示参考文案', () => {
    renderShelf(fixture(), makeActions());

    fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
    fireEvent.click(screen.getByTestId('warehouse-list-w1'));
    expect(screen.getByTestId('price-reference')).toHaveTextContent('暂无成交');
    expect(screen.getByTestId('price-reference')).not.toHaveTextContent('0%');
    fireEvent.click(screen.getByTestId('price-cancel'));

    fireEvent.click(screen.getByTestId('warehouse-list-w2'));
    const expected = priceReferenceText(PRICE_STATS);
    expect(expected).toBeTruthy();
    expect(screen.getByTestId('price-reference')).toHaveTextContent(expected as string);
    expect(screen.getByTestId('price-reference')).not.toHaveTextContent('暂无成交');
  });

  test('卖家侧不再展示或要求「现在可交付」「常在时段」这类自报状态', () => {
    renderShelf(fixture(), makeActions());
    for (const id of ['seller-delivery-panel', 'seller-available-toggle', 'seller-schedule-input', 'seller-delivery-self-report']) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
    cleanup();
    renderShelf(fixture(), undefined);
    expect(screen.queryByTestId('seller-delivery-panel')).toBeNull();
  });
  test('在售卡展示挂单说明，免费挂单显示「免费送」；备货卡也能看到旧的挂单说明', () => {
    renderShelf();
    expect(screen.getByTestId('onsale-note-s1')).toHaveTextContent('晚上八点后交付');
    expect(screen.getByTestId('onsale-price-s2')).toHaveTextContent('免费送');
    expect(screen.getByTestId('onsale-price-s2')).not.toHaveTextContent('0 分');
    expect(screen.getByTestId('onsale-note-s2')).toHaveTextContent('送有缘人');
    expect(screen.queryByTestId('onsale-edit-s2')).toBeNull();

    cleanup();
    const data = fixture();
    data.listings = [
      ...(data.listings ?? []),
      listing({
        id: 'l-w1-old',
        eggKey: 'w1',
        price: 30,
        kind: 'points',
        note: '旧的挂单说明',
        status: 'cancelled',
      }),
    ];
    renderShelf(data);
    fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
    expect(screen.getByTestId('warehouse-note-w1')).toHaveTextContent('旧的挂单说明');
    expect(screen.queryByTestId('warehouse-note-w2')).toBeNull();
  });

  test('改价弹层预填说明并可带 note 调用 actions.reprice', async () => {
    const actions = makeActions();
    renderShelf(fixture(), actions);

    fireEvent.click(screen.getByTestId('onsale-edit-s1'));
    expect(screen.getByTestId('price-input')).toHaveValue(45);
    expect(screen.getByTestId('note-input')).toHaveValue('晚上八点后交付');
    expect(screen.getByTestId('price-reference')).toHaveTextContent(
      priceReferenceText(PRICE_STATS) as string,
    );

    fireEvent.change(screen.getByTestId('price-input'), { target: { value: '50' } });
    fireEvent.change(screen.getByTestId('note-input'), { target: { value: '今晚九点后交付' } });
    fireEvent.click(screen.getByTestId('price-confirm'));

    await waitFor(() =>
      expect(actions.reprice).toHaveBeenCalledWith(eggOf('s1'), 50, '今晚九点后交付'),
    );
    await waitFor(() => expect(screen.queryByTestId('price-sheet')).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('已改价为 50 分');
  });

  test('批量上架选免费并填同一条说明：逐颗调用 actions.list，均带同一 note 与 0 价', async () => {
    const actions = makeActions();
    renderShelf(fixture(), actions);

    fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
    fireEvent.click(screen.getByTestId('warehouse-check-w1'));
    fireEvent.click(screen.getByTestId('warehouse-check-w2'));
    fireEvent.click(screen.getByTestId('warehouse-batch-button'));

    expect(screen.getByTestId('price-sheet-title')).toHaveTextContent('批量上架 2 颗');
    fireEvent.click(screen.getByTestId('sheet-kind-free'));
    fireEvent.change(screen.getByTestId('note-input'), { target: { value: '同一条挂单说明' } });
    fireEvent.click(screen.getByTestId('price-confirm'));

    await waitFor(() => expect(actions.list).toHaveBeenCalledTimes(2));
    expect(actions.list).toHaveBeenNthCalledWith(1, eggOf('w1'), 0, {
      kind: 'free',
      note: '同一条挂单说明',
      skipRefresh: true,
    });
    expect(actions.list).toHaveBeenNthCalledWith(2, eggOf('w2'), 0, {
      kind: 'free',
      note: '同一条挂单说明',
      skipRefresh: true,
    });
  });

  test('批量上架逐颗实时反馈：第一颗成功立即展示，第二颗仍排队中', async () => {
    let resolveSecond: () => void = () => {};
    const second = new Promise<void>((resolve) => {
      resolveSecond = resolve;
    });
    const actions = makeActions();
    actions.list.mockImplementation(async (egg) => {
      if (egg.id === 'w2') await second;
    });
    renderShelf(fixture(), actions);

    fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
    fireEvent.click(screen.getByTestId('warehouse-check-w1'));
    fireEvent.click(screen.getByTestId('warehouse-check-w2'));
    fireEvent.click(screen.getByTestId('warehouse-batch-button'));
    fireEvent.click(screen.getByTestId('price-quick-45'));
    fireEvent.click(screen.getByTestId('price-confirm'));

    await waitFor(() =>
      expect(screen.getByTestId('price-result-w1')).toHaveAttribute('data-status', 'success'),
    );
    expect(screen.getByTestId('price-result-w1')).toHaveTextContent('已上架 ✓（售价 45 分）');
    expect(screen.getByTestId('price-result-w2')).toHaveAttribute('data-status', 'pending');
    expect(screen.getByTestId('price-result-w2')).toHaveTextContent('排队上架中…');
    expect(screen.getByTestId('batch-progress-text')).toHaveTextContent(
      '正在上架：已成功 1 颗 · 失败 0 颗 / 共 2 颗',
    );
    // 乐观在售：刚成功的 w1 立刻离开备货并计入在售，不等整批结束。
    expect(screen.queryByTestId('warehouse-row-w1')).toBeNull();
    expect(screen.getByTestId('shelf-tab-onsale-count')).toHaveTextContent('4');

    resolveSecond();
    await waitFor(() => expect(screen.queryByTestId('price-sheet')).toBeNull());
    expect(actions.list).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status')).toHaveTextContent('已上架 2 颗，售价 45 分');
  });
});
