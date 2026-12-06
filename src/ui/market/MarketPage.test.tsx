import { fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { placeOrder } from '../../domain/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { MarketPage } from './MarketPage';
import { ensureAccountInit } from './marketActions';
import { MARKET_DEMO_DETAILS, marketDemoEggs, marketDemoMarketData } from './marketDemo';
import {
  emptyMarketData,
  listingIdOf,
  nameOf,
  stateWithListings,
  type MarketData,
  type MarketEggDetail,
} from './marketModel';

/**
 * 集市页级测试（2026-12-06）：蛋来自蛋仓（真实 `WorkflowEgg`），本地只存价格 / 订单 / 积分。
 *
 * 2026-12-06 卡片移植后：「点组卡」不再是行内展开（`market-group-expanded`），
 * 而是 `ModalSurface` 悬浮窗 + 两列 `market-egg-card`。三 tab / 筛选 / 排序 / 买 / 挂单 /
 * 撤单 / 签到这些行为断言一条没删，只把「展开行」的断言换成「悬浮窗 + 两列卡」。
 */
const T = Date.parse('2026-12-06T02:00:00Z'); // 北京时间 10:00

afterEach(cleanup);

const egg = (id: string, patch: Partial<WorkflowEgg> = {}): WorkflowEgg => ({
  id,
  accountId: 'me',
  gameAccountKey: 'uid:me',
  accountName: '我',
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
  lastConfirmedAt: 1,
  ...patch,
});

const otherEgg = (id: string, patch: Partial<WorkflowEgg> = {}): WorkflowEgg =>
  egg(id, { accountId: 'a', gameAccountKey: 'uid:a', accountName: '阿甲', ...patch });

const s0 = (): MarketData => ensureAccountInit(emptyMarketData(), 'me', T);

/** S1：我的 4 颗挂出（含 1 颗待定价、1 颗已被下单），阿甲 3 颗（含 1 颗特殊蛋），另有 1 颗我没挂出。 */
function s1States(): { data: MarketData; eggs: WorkflowEgg[] } {
  const eggs: WorkflowEgg[] = [
    egg('e1'),
    egg('e2', { nature: '冷静', body: '小不点', voice: '粗嗓门' }),
    egg('e5', { eggGameId: 3436, nature: '勇敢', body: '小不点' }),
    egg('e6', { nature: '冷静', listed: false }),
    egg('e8', { eggGameId: 3436, nature: '平和' }),
    otherEgg('e3', { eggGameId: 3436 }),
    otherEgg('e4', { voice: '粗嗓门' }),
    otherEgg('e7', { eggGameId: 3198, nature: '任性', body: '小不点', kind: 'special' }),
  ];
  const prices: MarketData['prices'] = {
    e1: { price: 30, at: T + 1 },
    e2: { price: 45, at: T + 2 },
    e3: { price: 30, at: T + 3 },
    e4: { price: 60, at: T + 4 },
    e7: { price: 42, at: T + 5 },
    e8: { price: 35, at: T + 6 },
  };
  let data: MarketData = { ...emptyMarketData(), prices };
  data = ensureAccountInit(data, 'me', T);
  data = ensureAccountInit(data, 'a', T);
  // e4（阿甲）被我下单；e8（我的）被阿甲下单（依次走领域层，账本与冻结自洽）
  const order4 = placeOrder(stateWithListings(data, eggs), {
    listingId: listingIdOf('e4'),
    buyerAccountId: 'me',
    at: T + 10,
  });
  data = { ...data, orders: order4.orders, ledger: order4.ledger };
  const order8 = placeOrder(stateWithListings(data, eggs), {
    listingId: listingIdOf('e8'),
    buyerAccountId: 'a',
    at: T + 11,
  });
  data = { ...data, orders: order8.orders, ledger: order8.ledger };
  return { data, eggs };
}

function Harness({
  initial,
  eggs,
  me = 'me',
  embedded = false,
  eggDetails,
  onToggleListed = async () => undefined,
}: {
  initial: MarketData;
  eggs: readonly WorkflowEgg[];
  me?: string;
  embedded?: boolean;
  eggDetails?: Record<string, MarketEggDetail>;
  onToggleListed?: (eggId: string, listed: boolean) => Promise<void>;
}) {
  const [data, setData] = useState(initial);
  return (
    <MarketPage
      data={data}
      eggs={eggs}
      me={me}
      now={T}
      busy={false}
      embedded={embedded}
      eggDetails={eggDetails}
      onChange={setData}
      onToggleListed={onToggleListed}
    />
  );
}

/** 组卡在普通文档里；蛋卡在弹层里（portal 到 body），两者都直接查 document。 */
const groupCard = (groupKey: string): HTMLElement => {
  const card = document.querySelector(`[data-group-key="${groupKey}"]`);
  if (!(card instanceof HTMLElement)) throw new Error(`找不到聚合卡 ${groupKey}`);
  return card;
};

const cardOf = (eggId: string): HTMLElement | null => {
  const card = document.querySelector(`[data-testid="market-egg-card"][data-egg-id="${eggId}"]`);
  return card instanceof HTMLElement ? card : null;
};

const openedCards = (): HTMLElement[] =>
  within(screen.getByTestId('market-egg-grid')).getAllByTestId('market-egg-card');

/** 「查看亲本」是卡面上的按钮（外层 wrapper 只做定位）。 */
const parentsButton = (eggId: string): HTMLElement =>
  within(cardOf(eggId)!).getByRole('button', { name: '查看亲本' });

const demoScene = () => (
  <Harness initial={marketDemoMarketData()} eggs={marketDemoEggs()} eggDetails={MARKET_DEMO_DETAILS} />
);

describe('集市页（吃蛋仓真实蛋）', () => {
  test('S0 无蛋：三 tab 都能进，空态不白屏、可用 100 / 冻结 0', () => {
    render(<Harness initial={s0()} eggs={[]} />);
    expect(screen.getByTestId('market-page')).toBeInTheDocument();
    expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 100 · 冻结 0');
    expect(screen.getByTestId('market-empty-browse')).toHaveTextContent('集市还没有挂单');

    fireEvent.click(screen.getByTestId('market-tab-mine'));
    expect(screen.getByTestId('market-empty-mine')).toHaveTextContent('你还没有挂出蛋');

    fireEvent.click(screen.getByTestId('market-tab-orders'));
    expect(screen.getByTestId('market-empty-orders')).toHaveTextContent('还没有订单');
  });

  test('嵌在换蛋页：不重复大标题和二级 tab，只留筛选 + 蛋卡 + 挂单/订单入口', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} embedded />);
    expect(screen.queryByRole('heading', { name: '集市' })).toBeNull();
    expect(screen.queryByTestId('market-tab-browse')).toBeNull();
    expect(screen.getByTestId('market-balance')).toBeInTheDocument();
    expect(screen.getByTestId('market-search')).toBeInTheDocument();
    expect(screen.getByTestId('market-grid')).toBeInTheDocument();
    expect(screen.getByTestId('market-entry-mine')).toBeInTheDocument();
    expect(screen.getByTestId('market-entry-orders')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('market-entry-mine'));
    // 2026-12-07：不切走集市列表，改用悬浮窗
    expect(screen.getByTestId('market-entries-overlay')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '我的挂单' })).toBeInTheDocument();
    expect(screen.getByTestId('market-grid')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('market-entries-overlay')).toBeNull();
  });

  test('蛋仓挂出后集市才出现；没挂出的蛋不出现', () => {
    const hidden = egg('e6', { listed: false });
    const { rerender } = render(<Harness initial={s0()} eggs={[hidden]} />);
    expect(document.querySelector('[data-egg-id="e6"]')).toBeNull();

    rerender(<Harness initial={s0()} eggs={[{ ...hidden, listed: true }]} />);
    fireEvent.click(groupCard('species:3227'));
    const card = cardOf('e6');
    expect(card).not.toBeNull();
    expect(card).toHaveAttribute('data-price', '');
    expect(within(card!).getByText('待定价')).toBeInTheDocument();
  });

  test('补价后从「待定价」变成可买（换买家视角点「买」）', () => {
    const { data, eggs } = s1States();
    const view = render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(groupCard('species:3436'));
    const unpriced = cardOf('e5');
    expect(unpriced).toHaveAttribute('data-price', '');
    fireEvent.click(within(unpriced!).getByTestId('market-set-price'));
    fireEvent.change(screen.getByTestId('market-price-input'), { target: { value: '70' } });
    fireEvent.click(screen.getByTestId('market-sheet-ok'));
    expect(screen.getByRole('status')).toHaveTextContent('已定价 70 分');
    expect(cardOf('e5')).toHaveAttribute('data-price', '70');

    // 换买家看同一份状态：这颗蛋的「买」可用
    view.rerender(<Harness initial={data} eggs={eggs} me="buyer" />);
    expect(within(cardOf('e5')!).getByTestId('market-buy')).toBeEnabled();
  });

  test('S1 集市：×N 聚合、悬浮窗两列卡、买下后余额与冻结变化', () => {
    const { data, eggs } = s1States();
    const { container } = render(<Harness initial={data} eggs={eggs} />);
    expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 40 · 冻结 60');
    expect(container.querySelectorAll('[data-testid="stock-group-card"]')).toHaveLength(3);
    expect(screen.getByText('3 颗在售')).toBeInTheDocument();
    expect(screen.getByText('2 在售 · 1 待定价')).toBeInTheDocument();
    // 不再有行内展开块
    expect(screen.queryByTestId('market-group-expanded')).toBeNull();

    fireEvent.click(groupCard('species:3227'));
    expect(screen.getByRole('dialog', { name: `集市 · ${nameOf(3227)}` })).toBeInTheDocument();
    expect(screen.getByTestId('market-egg-grid')).toHaveClass('grid', 'grid-cols-2');
    const cards = openedCards();
    expect(cards).toHaveLength(3);
    expect(within(cards[0]).getByText('30')).toBeInTheDocument();
    expect(within(cards[0]).getByText(/我/)).toBeInTheDocument();
    expect(within(cardOf('e4')!).getByText(/阿甲/)).toBeInTheDocument();

    // 阿甲的柴渣虫 30 分：余额 40 可买
    fireEvent.click(groupCard('species:3436'));
    fireEvent.click(within(cardOf('e3')!).getByTestId('market-buy'));
    expect(screen.getByRole('dialog', { name: '确认购买' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('market-sheet-ok'));
    expect(screen.getByRole('status')).toHaveTextContent('已下单：冻结 30 分');
    expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 10 · 冻结 90');
  });

  test('筛选：性格 / 价格区间作用在悬浮窗卡上，×N 显示命中数；无关维度不出现', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(groupCard('species:3227'));
    expect(openedCards()).toHaveLength(3);
    fireEvent.click(screen.getByTestId('market-filters-toggle'));

    // 性格：只留平和（e1/e4）
    fireEvent.click(screen.getByTestId('market-nature-平和'));
    expect(openedCards()).toHaveLength(2);
    expect(cardOf('e2')).toBeNull();
    expect(groupCard('species:3227')).toHaveAttribute('data-egg-count', '2');
    expect(within(groupCard('species:3227')).getByText(/×2\/3/)).toBeInTheDocument();

    // 价格区间 44~46：只剩 45 分的 e2
    fireEvent.click(screen.getByTestId('market-nature-平和'));
    fireEvent.change(screen.getByTestId('market-price-min'), { target: { value: '44' } });
    fireEvent.change(screen.getByTestId('market-price-max'), { target: { value: '46' } });
    expect(openedCards()).toHaveLength(1);
    expect(cardOf('e2')).not.toBeNull();
    expect(within(groupCard('species:3227')).getByText(/×1\/3/)).toBeInTheDocument();

    // 跟蛋无关的筛选不再出现（卡面的「尺寸 / 重量 / 声音」是蛋的数据列，不算筛选维度）
    for (const text of ['公母', '炫彩', '异色', '身高', '体重', '月龄', '亲密度']) {
      expect(screen.queryByText(text)).toBeNull();
    }
  });

  test('排序：上架时间让最新定价的卡排到前面', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(groupCard('species:3227'));
    const first = () => openedCards()[0];
    expect(first()).toHaveAttribute('data-egg-id', 'e1');

    fireEvent.click(screen.getByTestId('market-sort-listed'));
    expect(first()).toHaveAttribute('data-egg-id', 'e4');
  });

  test('排序：编号 / 蛋组可排，右侧正序↔倒序会反转顺序', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    const keys = () =>
      Array.from(document.querySelectorAll('[data-group-key]')).map((el) =>
        el.getAttribute('data-group-key'),
      );

    fireEvent.click(screen.getByTestId('market-sort-number'));
    const byNumber = keys();
    expect(byNumber.length).toBeGreaterThan(1);
    expect(screen.getByTestId('market-sort-asc')).toHaveAttribute('aria-pressed', 'true');

    // 正序右侧就是倒序，两个按钮并存
    expect(screen.getByTestId('market-sort-desc')).toHaveTextContent('倒序');
    fireEvent.click(screen.getByTestId('market-sort-desc'));
    expect(screen.getByTestId('market-sort-desc')).toHaveAttribute('aria-pressed', 'true');
    expect(keys()).toEqual([...byNumber].reverse());

    fireEvent.click(screen.getByTestId('market-sort-group'));
    const byGroup = keys();
    expect(byGroup.length).toBe(byNumber.length);
    fireEvent.click(screen.getByTestId('market-sort-asc'));
    expect(screen.getByTestId('market-sort-asc')).toHaveAttribute('aria-pressed', 'true');
    expect(keys()).toEqual([...byGroup].reverse());
  });

  test('排序：按编号时卡左上角显示编号；按蛋组时显示蛋组并按蛋组分区', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);

    fireEvent.click(screen.getByTestId('market-sort-number'));
    const numberBadges = screen.getAllByTestId('stock-group-badge');
    expect(numberBadges.length).toBeGreaterThan(0);
    expect(numberBadges[0].textContent).toMatch(/^\d+/);

    fireEvent.click(screen.getByTestId('market-sort-group'));
    const sections = screen.getAllByTestId('market-group-section');
    expect(sections.length).toBeGreaterThan(0);
    const label = sections[0].getAttribute('data-egg-group');
    expect(label).toBeTruthy();
    // 分区标题里的蛋组名 = 卡左上角角标
    expect(within(sections[0]).getAllByTestId('stock-group-badge')[0].textContent).toBe(label);
  });

  test('我的挂单：待定价可补价；已有订单的改价/下架都禁用；下架走蛋仓 action', async () => {
    const { data, eggs } = s1States();
    const onToggleListed = vi.fn().mockResolvedValue(undefined);
    render(<Harness initial={data} eggs={eggs} onToggleListed={onToggleListed} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));
    expect(screen.getAllByTestId('market-my-listing')).toHaveLength(4);

    const pending = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e5"]');
    expect(pending).toHaveTextContent('待定价');
    expect(within(pending as HTMLElement).getByTestId('market-set-price')).toBeInTheDocument();
    expect(within(pending as HTMLElement).getByTestId('market-unlist')).toBeInTheDocument();

    const ordered = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e8"]');
    expect(ordered).toHaveAttribute('data-ordered', 'true');
    expect(within(ordered as HTMLElement).getByTestId('market-reprice')).toBeDisabled();
    expect(within(ordered as HTMLElement).getByTestId('market-unlist')).toBeDisabled();
    expect(within(ordered as HTMLElement).getByTestId('market-reprice')).toHaveAttribute(
      'title',
      '已有订单，需先撤单',
    );

    const editable = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e1"]');
    fireEvent.click(within(editable as HTMLElement).getByTestId('market-unlist'));
    await waitFor(() => expect(onToggleListed).toHaveBeenCalledWith('e1', false));
    expect(screen.getByRole('status')).toHaveTextContent('已下架');
  });

  test('我的订单：交付前撤单，冻结全额退回', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-tab-orders'));
    const order = screen.getByTestId('market-my-order');
    expect(order).toHaveAttribute('data-status', 'placed');
    expect(order).toHaveTextContent('阿甲');
    fireEvent.click(within(order).getByTestId('market-cancel-order'));
    expect(screen.getByRole('status')).toHaveTextContent('已撤单：60 分退回');
    expect(screen.getByTestId('market-my-order')).toHaveAttribute('data-status', 'cancelled');
    expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 100 · 冻结 0');
  });

  test('签到：+50 后按钮变「今日已签」并置灰', () => {
    render(<Harness initial={s0()} eggs={[]} />);
    fireEvent.click(screen.getByTestId('market-signin'));
    expect(screen.getByRole('status')).toHaveTextContent('已签到：+50 分');
    expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 150 · 冻结 0');
    expect(screen.getByTestId('market-signin')).toHaveTextContent('今日已签');
    expect(screen.getByTestId('market-signin')).toBeDisabled();
  });
});

describe('集市蛋卡片（悬浮窗里的卡面）', () => {
  test('卡面元素顺序：头像→名字→亲本→奖牌→性格→尺寸→蛋重→声音→所有者→按钮→价格', () => {
    render(demoScene());
    fireEvent.click(groupCard('species:3227'));
    const parts = [...cardOf('demo:1')!.querySelectorAll('[data-part]')].map((element) =>
      element.getAttribute('data-testid'),
    );
    expect(parts).toEqual([
      'market-egg-avatar',
      'market-egg-name',
      'market-egg-parents',
      'market-egg-medals',
      'market-egg-nature',
      'market-egg-size',
      'market-egg-weight',
      'market-egg-voice',
      'market-egg-owner',
      'market-egg-acts',
      'market-egg-price',
    ]);
  });

  test('数据列：有数据写数值，缺数据写「—」', () => {
    render(demoScene());
    fireEvent.click(groupCard('species:3227'));

    const full = cardOf('demo:1')!;
    expect(within(full).getByTestId('market-egg-size')).toHaveTextContent('0.92m');
    expect(within(full).getByTestId('market-egg-weight')).toHaveTextContent('1.18kg');
    expect(within(full).getByTestId('market-egg-voice')).toHaveTextContent('+100dB');

    // demo:2 缺蛋重，但蛋高 / 分贝都有
    const partial = cardOf('demo:2')!;
    expect(within(partial).getByTestId('market-egg-size')).toHaveTextContent('0.41m');
    expect(within(partial).getByTestId('market-egg-weight')).toHaveTextContent('—');
    expect(within(partial).getByTestId('market-egg-voice')).toHaveTextContent('-45dB');

    // demo:3 蛋高 / 蛋重 / 分贝全缺：三列都是「—」
    expect(within(cardOf('demo:3')!).getAllByText('—')).toHaveLength(3);
  });

  test('没有亲本数据就不渲染「查看亲本」', () => {
    render(demoScene());
    fireEvent.click(groupCard('species:3227'));
    expect(within(cardOf('demo:3')!).queryByTestId('market-egg-parents')).toBeNull();
    expect(within(cardOf('demo:2')!).getByTestId('market-egg-parents')).toHaveTextContent('查看亲本');
    expect(within(cardOf('demo:1')!).getByTestId('market-egg-parents')).toBeInTheDocument();
  });

  test('亲本弹窗：标题「亲本 · 蛋名」，母 / 父各一行，缺项写「—」', () => {
    render(demoScene());
    fireEvent.click(groupCard('species:3227'));

    fireEvent.click(parentsButton('demo:1'));
    const full = screen.getByRole('dialog', { name: `亲本 · ${nameOf(3227)}` });
    expect(within(full).getByTestId('market-egg-parent-mother')).toHaveTextContent('阿花');
    expect(within(full).getByTestId('market-egg-parent-father')).toHaveTextContent('阿白');

    fireEvent.click(within(full).getByRole('button', { name: '关闭' }));
    expect(screen.queryByRole('dialog', { name: `亲本 · ${nameOf(3227)}` })).toBeNull();

    fireEvent.click(parentsButton('demo:2'));
    const partial = screen.getByRole('dialog', { name: `亲本 · ${nameOf(3227)}` });
    expect(within(partial).getByTestId('market-egg-parent-mother')).toHaveTextContent('青叶');
    expect(within(partial).getByTestId('market-egg-parent-father')).toHaveTextContent('—');
  });

  test('加入购物车只给提示：不动积分、不建订单、按钮不变成已加入', () => {
    render(demoScene());
    fireEvent.click(groupCard('species:3227'));
    const balanceBefore = screen.getByTestId('market-balance').textContent;
    const cart = within(cardOf('demo:1')!).getByTestId('market-add-cart');
    expect(cart).toHaveTextContent('加入购物车');

    fireEvent.click(cart);
    expect(screen.getByRole('status')).toHaveTextContent('购物车暂未开放');
    expect(screen.getByTestId('market-balance').textContent).toBe(balanceBefore);
    expect(within(cardOf('demo:1')!).getByTestId('market-add-cart')).toHaveTextContent('加入购物车');

    fireEvent.click(screen.getByTestId('market-tab-orders'));
    expect(screen.getByTestId('market-empty-orders')).toHaveTextContent('还没有订单');
  });
});
