import { fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { MarketOrder } from '../../domain/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { MarketPage, type MarketActions } from './MarketPage';
import { countOnShelf, countTradable, isTradableEgg, pricedEggIdsOf } from './tradable';
import { QuickEntriesSection } from '../profile/sections/QuickEntriesSection';
import { makeCtx } from '../profile/testContext';
import { MARKET_DEMO_DETAILS, marketDemoEggs, marketDemoMarketData } from './marketDemo';
import {
  emptyMarketData,
  nameOf,
  type MarketData,
  type MarketEggDetail,
} from './marketModel';

/**
 * 集市页级测试（2026-12-06，2026-12-08 改为「积分只读服务端」）：
 * 蛋来自蛋仓（真实 `WorkflowEgg`），价格 / 订单仍可用本地演示数据；
 * 积分只认 `data.points`（服务端），没有就写「—」，购买 / 签到 / 撤单必须先登录。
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
  labelSource: 'system',
  lastConfirmedAt: 1,
  ...patch,
});

const otherEgg = (id: string, patch: Partial<WorkflowEgg> = {}): WorkflowEgg =>
  egg(id, { accountId: 'a', gameAccountKey: 'uid:a', accountName: '阿甲', ...patch });

const s0 = (): MarketData => emptyMarketData();

const orderOf = (
  listingId: string,
  eggId: string,
  sellerAccountId: string,
  buyerAccountId: string,
  price: number,
  at: number,
): MarketOrder => ({
  id: `o-${listingId}`,
  listingId,
  eggId,
  sellerAccountId,
  buyerAccountId,
  price,
  status: 'placed',
  createdAt: at,
});

/** S1：我的 4 颗在货架上（含 1 颗未上架、1 颗已被下单），阿甲 3 颗（含 1 颗特殊蛋），另有 1 颗我没挂出。 */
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
  // 订单只是展示数据（谁的上架被下单）；积分不从这里算。
  const orders = [
    orderOf('l-e4', 'e4', 'a', 'me', 60, T + 10),
    orderOf('l-e8', 'e8', 'me', 'a', 35, T + 11),
  ];
  return { data: { ...emptyMarketData(), prices, orders }, eggs };
}

function Harness({
  initial,
  eggs,
  me = 'me',
  embedded = false,
  initialTab,
  sideCollapsed = false,
  eggDetails,
  onToggleListed = async () => undefined,
  onOpenEggDetail,
  actions,}: {
  initial: MarketData;
  eggs: readonly WorkflowEgg[];
  me?: string;
  embedded?: boolean;
  initialTab?: 'browse' | 'mine' | 'orders';
  sideCollapsed?: boolean;
  eggDetails?: Record<string, MarketEggDetail>;
  onToggleListed?: (eggId: string, listed: boolean) => Promise<void>;
  onOpenEggDetail?: (egg: WorkflowEgg) => void;
  actions?: MarketActions;}) {
  const [data, setData] = useState(initial);
  return (
    <MarketPage
      data={data}
      eggs={eggs}
      me={me}
      now={T}
      busy={false}
      embedded={embedded}
      initialTab={initialTab}
      sideCollapsed={sideCollapsed}
      eggDetails={eggDetails}
      onChange={setData}
      onToggleListed={onToggleListed}
      onOpenEggDetail={onOpenEggDetail}
      actions={actions}    />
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

/** 货架里的卡片（这里面的卡才会开改价浮窗）；找不到就报出蛋 id，别让 fireEvent 拿到 null。 */
const shelfCardOf = (eggId: string): HTMLElement => {
  const card = [...document.querySelectorAll('[data-testid="market-my-listing"]')]
    .find((element) => element.getAttribute('data-egg-id') === eggId);
  if (!(card instanceof HTMLElement)) throw new Error(`找不到货架卡 ${eggId}`);
  return card;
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
  test('S0 无蛋：三 tab 都能进，空态不白屏；没有服务端积分就写「—」', () => {
    render(<Harness initial={s0()} eggs={[]} />);
    expect(screen.getByTestId('market-page')).toBeInTheDocument();
    expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 — · 结算中 —');
    expect(screen.getByTestId('market-signin')).toBeDisabled();
    expect(screen.getByTestId('market-empty-browse')).toHaveTextContent('集市还没有上架的蛋');

    fireEvent.click(screen.getByTestId('market-tab-mine'));
    expect(screen.getByTestId('market-empty-mine')).toHaveTextContent('你的货架还空着');

    fireEvent.click(screen.getByTestId('market-tab-orders'));
    expect(screen.getByTestId('market-empty-orders')).toHaveTextContent('还没有订单');
  });

  test('嵌在换蛋页：不重复大标题和二级 tab，也不再有二级入口 / 返回', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} embedded />);
    expect(screen.queryByRole('heading', { name: '集市' })).toBeNull();
    expect(screen.queryByTestId('market-tab-browse')).toBeNull();
    expect(screen.getByTestId('market-balance')).toBeInTheDocument();
    expect(screen.getByTestId('market-search')).toBeInTheDocument();
    expect(screen.getByTestId('market-grid')).toBeInTheDocument();
    // 2026-12-08 标注：入口与「‹ 集市」返回移除，切页交给换蛋页顶部一行
    expect(screen.queryByTestId('market-entry-mine')).toBeNull();
    expect(screen.queryByTestId('market-entry-orders')).toBeNull();
    expect(screen.queryByTestId('market-back-browse')).toBeNull();
  });

  test('AC-M8 集市没有「只看满分」开关', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    expect(screen.queryByTestId('market-filter-perfect')).toBeNull();
    expect(screen.queryAllByText(/只看满分/)).toHaveLength(0);
    fireEvent.click(screen.getByTestId('market-filters-toggle'));
    expect(screen.queryAllByText(/只看满分/)).toHaveLength(0);
  });

  test('搜索框 placeholder 完整，货架 / 订单也补同样 placeholder', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    const market = screen.getByTestId('market-search');
    expect(market).toHaveAttribute('placeholder', '搜索蛋名');
    expect(screen.getByLabelText('搜索蛋名')).toBe(market);
    // 空值不留 48px 清除位，否则 394 宽下 placeholder 会被挤掉
    expect(market.className).not.toContain('pr-12');
    fireEvent.change(market, { target: { value: '火' } });
    expect(screen.getByTestId('market-search').className).toContain('pr-12');

    fireEvent.click(screen.getByTestId('market-tab-mine'));
    expect(within(screen.getByTestId('shelf-search')).getByPlaceholderText('搜索蛋名')).toBeInTheDocument();
    expect(within(screen.getByTestId('shelf-search')).getByLabelText('搜索蛋名')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('market-tab-orders'));
    expect(within(screen.getByTestId('orders-search')).getByPlaceholderText('搜索蛋名')).toBeInTheDocument();
    expect(within(screen.getByTestId('orders-search')).getByLabelText('搜索蛋名')).toBeInTheDocument();
    const labels = [...document.querySelectorAll('label')].filter((label) => label.textContent === '搜索蛋名');
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(label.className).toContain('sr-only');
  });

  test('清除搜索只清词，不碰已选筛选', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-filters-toggle'));
    fireEvent.click(screen.getByTestId('filter-tile-nature'));
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:平和'));
    expect(screen.getByTestId('market-filters-toggle')).toHaveTextContent('筛选（1）');
    fireEvent.change(screen.getByTestId('market-search'), { target: { value: '火' } });
    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }));
    expect(screen.getByTestId('market-search')).toHaveValue('');
    expect(screen.getByTestId('market-filters-toggle')).toHaveTextContent('筛选（1）');
    expect(screen.getByTestId('market-filters-selected')).toHaveTextContent('平和');
  });

  test('蛋仓挂出只是标记；填价上架后才出现在集市', async () => {
    const marked = egg('e6', { listed: true });
    render(<Harness initial={s0()} eggs={[marked]} />);
    // 只有标记、没有价格：集市里不显示
    expect(document.querySelector('[data-egg-id="e6"]')).toBeNull();

    // 到我的货架补价上架
    fireEvent.click(screen.getByTestId('market-tab-mine'));
    const row = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e6"]');
    expect(row).toHaveTextContent('未上架');
    fireEvent.click(row as HTMLElement);
    fireEvent.change(screen.getByTestId('market-price-input'), { target: { value: '70' } });
    fireEvent.click(screen.getByTestId('market-sheet-ok'));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已上架：70 分'));
    fireEvent.click(screen.getByTestId('market-tab-browse'));
    fireEvent.click(groupCard('species:3227'));
    expect(cardOf('e6')).toHaveAttribute('data-price', '70');
  });

  test('上架必须带价：只写价格才上架，买家才看得到「买」', async () => {
    const { data, eggs } = s1States();
    const onToggleListed = vi.fn().mockResolvedValue(undefined);
    const view = render(<Harness initial={data} eggs={eggs} onToggleListed={onToggleListed} />);

    fireEvent.click(screen.getByTestId('market-tab-mine'));
    const pending = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e5"]');
    expect(pending).toHaveTextContent('未上架');
    fireEvent.click(pending as HTMLElement);
    fireEvent.change(screen.getByTestId('market-price-input'), { target: { value: '70' } });
    fireEvent.click(screen.getByTestId('market-sheet-ok'));

    await waitFor(() => expect(onToggleListed).toHaveBeenCalledWith('e5', true));
    expect(screen.getByRole('status')).toHaveTextContent('已上架：70 分');

    // 换买家看同一份状态：这颗蛋的「买」可用
    view.rerender(<Harness initial={data} eggs={eggs} me="buyer" />);
    fireEvent.click(screen.getByTestId('market-tab-browse'));
    fireEvent.click(groupCard('species:3436'));
    expect(within(cardOf('e5')!).getByTestId('market-buy')).toBeEnabled();
  });

  test('S1 集市：×N 聚合、悬浮窗两列卡；未登录买不了、不显示本地积分', () => {
    const { data, eggs } = s1States();
    const { container } = render(<Harness initial={data} eggs={eggs} />);
    expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 — · 结算中 —');
    // e7 是特殊蛋（不可交易）：不再出现在集市，只剩 3227 / 3436 两组。
    expect(container.querySelectorAll('[data-testid="stock-group-card"]')).toHaveLength(2);
    expect(screen.getByText('2 颗在售')).toBeInTheDocument();
    expect(screen.queryByText('未上架')).toBeNull();
    // 不再有行内展开块
    expect(screen.queryByTestId('market-group-expanded')).toBeNull();

    fireEvent.click(groupCard('species:3227'));
    expect(screen.getByRole('dialog', { name: `集市 · ${nameOf(3227)}` })).toBeInTheDocument();
    expect(screen.getByTestId('market-egg-grid')).toHaveClass('grid', 'grid-cols-2');
    const cards = openedCards();
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByText('30')).toBeInTheDocument();
    expect(within(cards[0]).getByText(/我/)).toBeInTheDocument();

    // 未登录：点购买只提示登录，不开确认弹层、不动余额
    fireEvent.click(groupCard('species:3436'));
    expect(within(cardOf('e3')!).getByTestId('market-buy')).toHaveAttribute('title', '登录后购买');
    fireEvent.click(within(cardOf('e3')!).getByTestId('market-buy'));
    expect(screen.queryByRole('dialog', { name: '确认购买' })).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('登录后才能购买');
    expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 — · 结算中 —');
  });

  test('不可交易的蛋不进集市：串窝 / 缺声音奖牌 / 异色 / 特殊；页面张数与 selector 一致', () => {
    const eggs = [
      egg('e-ok'),
      egg('e-chuanwo', { chuanwo: true }),
      egg('e-no-voice', { voice: 'unknown' }),
      egg('e-shiny', { kind: 'shiny' }),
      egg('e-special', { kind: 'special' }),
    ];
    const prices = Object.fromEntries(eggs.map((item) => [item.id, { price: 30, at: T }]));
    render(<Harness initial={{ ...emptyMarketData(), prices }} eggs={eggs} me="buyer" />);

    // 只剩 e-ok 一张聚合卡；selector 数出来的可交易颗数与页面一致。
    expect(countTradable(eggs)).toBe(1);
    expect(document.querySelectorAll('[data-testid="stock-group-card"]')).toHaveLength(countTradable(eggs));
    fireEvent.click(groupCard('species:3227'));
    const shown = openedCards().map((card) => card.getAttribute('data-egg-id'));
    expect(shown).toEqual(eggs.filter(isTradableEgg).map((item) => item.id));
    expect(shown).toEqual(['e-ok']);
  });

  test('我的货架：不可交易的蛋不进候选；可交易的上架 / 未上架才显示', () => {
    const eggs = [
      egg('e-ok'),
      egg('e-shiny', { kind: 'shiny' }),
      egg('e-chuanwo', { chuanwo: true }),
      egg('e-no-voice', { voice: 'unknown' }),
      egg('e-unlabeled', { labelSource: 'unknown' }),
    ];
    const prices = { 'e-ok': { price: 30, at: T }, 'e-shiny': { price: 10, at: T } };
    render(<Harness initial={{ ...emptyMarketData(), prices }} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));

    const rows = [...document.querySelectorAll('[data-testid="market-my-listing"]')];
    expect(rows.map((row) => row.getAttribute('data-egg-id'))).toEqual(
      eggs.filter(isTradableEgg).map((item) => item.id),
    );
    expect(rows.map((row) => row.getAttribute('data-egg-id'))).toEqual(['e-ok']);
    // 异色蛋有价也仍不显示（不冒充电架在售）
    expect(screen.getByTestId('market-page')).not.toHaveTextContent('不可交易');
  });

  test('集市「我的货架」入口已上移到换蛋页一行（market 内不再重复）', () => {
    const { data, eggs } = s1States();
    const count = countOnShelf(eggs, pricedEggIdsOf(data.prices), 'me');
    expect(count).toBe(3);

    const market = render(<Harness initial={data} eggs={eggs} embedded />);
    expect(screen.queryByTestId('market-entry-mine')).toBeNull();
    expect(screen.queryByTestId('market-entry-orders')).toBeNull();
    market.unmount();

    render(
      <QuickEntriesSection
        ctx={makeCtx({
          accountId: 'me',
          todos: { ...makeCtx().todos, eggPending: 0, eggListed: count },
        })}
      />,
    );
    expect(screen.getByTestId('profile-shelf-badge')).toHaveTextContent(String(count));
    expect(screen.getByTestId('profile-shelf-sub')).toHaveTextContent(`在售 ${count} 颗`);
  });

  test('筛选：性格 / 价格区间作用在悬浮窗卡上，×N 显示命中数；无关维度不出现', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(groupCard('species:3227'));
    expect(openedCards()).toHaveLength(2);
    fireEvent.click(screen.getByTestId('market-filters-toggle'));
    // 2026-12-09：性格改成与背包页一致的页内多选下拉
    fireEvent.click(screen.getByTestId('filter-tile-nature'));

    // 性格：只留平和（e1；e4 已被下单，不在集市）
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:平和'));
    expect(openedCards()).toHaveLength(1);
    expect(cardOf('e2')).toBeNull();
    expect(groupCard('species:3227')).toHaveAttribute('data-egg-count', '1');

    // 价格区间 44~46：只剩 45 分的 e2（多选下拉选完不收起，直接再点选项取消）
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:平和'));
    fireEvent.change(screen.getByTestId('market-price-min'), { target: { value: '44' } });
    fireEvent.change(screen.getByTestId('market-price-max'), { target: { value: '46' } });
    expect(openedCards()).toHaveLength(1);
    expect(cardOf('e2')).not.toBeNull();

    // 跟蛋无关的筛选不再出现（卡面的「尺寸 / 重量 / 声音」是蛋的数据列，不算筛选维度）
    for (const text of ['公母', '炫彩', '异色', '身高', '体重', '月龄', '亲密度']) {
      expect(screen.queryByText(text)).toBeNull();
    }
  });

  test('筛选面板复用背包手风琴：计数、摘要、0 不禁用、重置清搜索', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-filters-toggle'));

    // 体型/声音始终可见；集市是过滤器，0 命中的选项也要能选（A3）
    expect(screen.getByTestId('filter-row-body')).toBeInTheDocument();
    expect(screen.getByTestId('filter-row-voice')).toBeInTheDocument();
    expect(screen.getByTestId('market-body-满体重')).not.toBeDisabled();
    expect(screen.getByTestId('market-voice-+100')).not.toBeDisabled();
    expect(screen.queryByTestId('filter-tile-species')).toBeNull();
    // A1：筛选浮层横向铺满，不再固定 21rem 偏窄
    const panel = screen.getByTestId('market-filters');
    expect(panel.className).toContain('left-0');
    expect(panel.className).toContain('right-0');
    expect(panel.className).toContain('max-w-none');

    // 同一时刻只开一个维度：先开性格，再开蛋组，性格面板收起
    fireEvent.click(screen.getByTestId('filter-tile-nature'));
    expect(screen.getByTestId('filter-panel-nature')).toBeInTheDocument();
    expect(screen.getByTestId('filter-nature-target-toggle')).toHaveTextContent('八大性格');
    expect(screen.getByTestId('nature-show-all-toggle')).toHaveTextContent('全部性格');
    expect(screen.getByTestId('filter-nature-select-all')).toHaveTextContent('全选');
    expect(screen.getByTestId('filter-clear-nature')).toHaveTextContent('清除');
    expect(screen.getByTestId('filter-opt-nature-nature:平和')).toHaveTextContent('平和');
    fireEvent.click(screen.getByTestId('nature-show-all-toggle'));
    expect(screen.getByTestId('filter-nature-group-物攻')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('filter-tile-eggGroup'));
    expect(screen.queryByTestId('filter-panel-nature')).toBeNull();
    expect(screen.getByTestId('filter-panel-eggGroup')).toBeInTheDocument();
    expect(screen.getByTestId('egg-group-mode-multi')).toHaveTextContent('多选');
    expect(screen.getByTestId('egg-group-mode-dual')).toHaveTextContent('双组');
    expect(screen.getByTestId('egg-group-clear')).toHaveTextContent('清除');
    expect(screen.getByTestId('filter-panel-eggGroup').querySelector('.grid-cols-4')).not.toBeNull();
    expect(document.documentElement.scrollWidth).toBe(document.documentElement.clientWidth);

    fireEvent.click(screen.getByTestId('filter-tile-nature'));
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:平和'));
    expect(screen.getByTestId('market-filters-selected')).toHaveTextContent('已选：平和');
    expect(screen.getByTestId('market-filters-toggle')).toHaveTextContent('筛选（1）');

    // 重置清筛选和搜索框
    fireEvent.change(screen.getByTestId('market-search'), { target: { value: '火' } });
    fireEvent.click(screen.getByTestId('market-filters-reset'));
    expect(screen.getByTestId('market-filters-toggle')).toHaveTextContent('筛选');
    expect(screen.queryByTestId('market-filters-selected')).toBeNull();
    expect(screen.getByTestId('market-search')).toHaveValue('');
  });

  test('筛选维度只剩蛋组、性格：物种瓦片已移除（2026-12-09 标注）', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-filters-toggle'));

    const tiles = [...screen.getByTestId('market-filters').querySelectorAll('[data-testid^="filter-tile-"]')]
      .map((el) => el.getAttribute('data-testid'));
    expect(tiles).toEqual(['filter-tile-nature', 'filter-tile-eggGroup']);
    expect(screen.queryByTestId('filter-tile-species')).toBeNull();
  });

  test('绿窝筛选：开关带图标+文字，命中绿窝蛋、计数 +1、重置清空', () => {
    const priced = {
      e1: { price: 30, at: T + 1 },
      e2: { price: 45, at: T + 2 },
    };
    const eggs = [
      egg('e1', { greenNest: true }), // 绿窝
      egg('e2'),                      // 非绿窝
    ];
    render(<Harness initial={{ ...s0(), prices: priced }} eggs={eggs} />);
    fireEvent.click(groupCard('species:3227'));
    expect(openedCards()).toHaveLength(2);

    fireEvent.click(screen.getByTestId('market-filters-toggle'));
    // 绿窝开关是体型行的行尾，无需展开性格面板即可见。
    const green = screen.getByTestId('market-filter-green-nest');
    const bodyRow = screen.getByTestId('filter-row-body');
    expect(bodyRow).toContainElement(green);
    // 未收集移到声音行内，与声音奖牌同一行右侧（testid 不变）。
    const voiceRow = screen.getByTestId('filter-row-voice');
    const uncollectedSlot = screen.getByTestId('market-uncollected-slot');
    expect(voiceRow).toContainElement(uncollectedSlot);
    expect(within(voiceRow).getByTestId('market-filter-uncollected')).toBeInTheDocument();
    // 提示不是纯图标：有「绿窝」文字，且图标是绿窝资源。
    expect(green).toHaveTextContent('绿窝');
    expect(green.querySelector('img')).toHaveAttribute('src', '/ui/nest/green-nest.png');

    fireEvent.click(green);
    expect(green).toHaveAttribute('aria-pressed', 'true');
    expect(openedCards()).toHaveLength(1);
    expect(cardOf('e1')).not.toBeNull();
    expect(cardOf('e2')).toBeNull();
    expect(screen.getByTestId('market-filters-toggle')).toHaveTextContent('筛选（1）');
    expect(screen.getByTestId('market-filters-selected')).toHaveTextContent('绿窝');

    // 重置清空绿窝筛选。
    fireEvent.click(screen.getByTestId('market-filters-reset'));
    expect(screen.getByTestId('market-filters-toggle')).toHaveTextContent('筛选');
    expect(openedCards()).toHaveLength(2);
  });

  test('未收集 chip 在声音行行尾，与声音奖牌同行，不占搜索行', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    expect(within(screen.getByTestId('market-search-row')).queryByTestId('market-filter-uncollected')).toBeNull();

    fireEvent.click(screen.getByTestId('market-filters-toggle'));
    const slot = screen.getByTestId('market-uncollected-slot');
    const voiceRow = screen.getByTestId('filter-row-voice');
    expect(voiceRow).toContainElement(slot);
    expect(within(slot).getByTestId('market-filter-uncollected')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('market-filter-uncollected'));
    expect(screen.getByTestId('market-filter-uncollected')).toHaveAttribute('aria-pressed', 'true');
  });

  test('价格行整行居中（结构：标签+两输入+积分同一行）', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-filters-toggle'));

    const priceRow = screen.getByTestId('market-filter-price');
    expect(priceRow).toHaveClass('justify-center');
    expect(within(priceRow).getByTestId('market-price-min')).toBeInTheDocument();
    expect(within(priceRow).getByTestId('market-price-max')).toBeInTheDocument();
    expect(priceRow).toHaveTextContent('价格');
    expect(priceRow).toHaveTextContent('积分');
  });

  test('排序：上架时间让最新定价的卡排到前面', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(groupCard('species:3227'));
    const first = () => openedCards()[0];
    expect(first()).toHaveAttribute('data-egg-id', 'e1');

    // 排序项收进「排序▾」下拉；默认价格、展开后三项都可见并选中打勾（物种排序已移除）。
    fireEvent.click(screen.getByTestId('market-sort-toggle'));
    for (const id of ['market-sort-price', 'market-sort-listed', 'market-sort-number']) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    expect(screen.queryByTestId('market-sort-species')).toBeNull();
    expect(screen.getByTestId('market-sort-popover').children).toHaveLength(3);
    expect(screen.getByTestId('market-sort-price')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('market-sort-listed')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByTestId('market-sort-listed'));
    // 选中后浮层自动收起，不再查选项本身；验证排序结果与收起状态。
    expect(screen.queryByTestId('market-sort-listed')).toBeNull();
    expect(screen.getByTestId('market-sort-toggle')).toHaveAttribute('aria-expanded', 'false');
    expect(first()).toHaveAttribute('data-egg-id', 'e2');
  });

  test('排序：编号按蛋编号排，正序倒序仍工作；排序项默认收在下拉里', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    const keys = () => [...document.querySelectorAll('[data-group-key]')].map((el) => el.getAttribute('data-group-key'));

    // 未展开下拉时三项排序都不直接出现；方向 chip 仍在搜索行。
    for (const id of ['market-sort-price', 'market-sort-listed', 'market-sort-number']) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
    expect(screen.getByTestId('market-sort-asc')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('market-sort-toggle'));
    fireEvent.click(screen.getByTestId('market-sort-number'));
    const asc = keys();
    expect(asc).toEqual([...asc].sort((a, b) => Number(a!.split(':')[1]) - Number(b!.split(':')[1])));

    fireEvent.click(screen.getByTestId('market-sort-desc'));
    expect(screen.getByTestId('market-sort-desc')).toHaveAttribute('aria-pressed', 'true');
    expect(keys()).toEqual([...asc].reverse());
  });

  test('D2：货架筛选只有全部 / 在售 / 未上架，且各自集合正确', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));
    expect(screen.getByTestId('shelf-filter-all')).toBeInTheDocument();
    expect(screen.getByTestId('shelf-filter-on')).toHaveTextContent('在售');
    expect(screen.getByTestId('shelf-filter-unlisted')).toHaveTextContent('未上架');
    expect(screen.queryByTestId('shelf-filter-off')).toBeNull();
    expect(screen.queryByTestId('shelf-filter-pre')).toBeNull();
    expect(screen.queryByText(['预', '上架'].join(''))).toBeNull();
    expect(screen.queryByText('已成交')).toBeNull();

    fireEvent.click(screen.getByTestId('shelf-filter-on'));
    const onCards = screen.getAllByTestId('market-my-listing');
    expect(onCards.length).toBeGreaterThan(0);
    expect(onCards.every((card) => (card.getAttribute('data-price') ?? '') !== '')).toBe(true);

    fireEvent.click(screen.getByTestId('shelf-filter-unlisted'));
    const unlistedCards = screen.getAllByTestId('market-my-listing');
    expect(unlistedCards.length).toBeGreaterThan(0);
    expect(unlistedCards.every((card) => !card.getAttribute('data-price'))).toBe(true);
    expect(unlistedCards.every((card) => !card.textContent?.includes('积分'))).toBe(true);

    fireEvent.click(screen.getByTestId('shelf-filter-all'));
    expect(screen.getByTestId('shelf-filter-all')).toHaveAttribute('aria-pressed', 'true');
  });

  test('改价弹窗显示蛋详情，并可打开标注', () => {
    const { data } = s1States();
    const eggWithInfo = egg('e1', {
      heightCm: 31, weightGrams: 18_800, parents: {
        mother: {
          id: 'm1', gameId: 3227, name: '母本', nature: '平和', body: '大块头', voice: '婉转声',
          individualBonuses: [{ name: '物攻', value: 8 }, { name: '生命', value: 9 }],
        },
        fathers: [{
          id: 'f1', gameId: 3436, name: '父本', nature: '固执', body: '大块头', voice: '+100',
          individualBonuses: [{ name: '速度', value: 10 }],
        }],
      },
    });
    const onOpenEggDetail = vi.fn();
    render(<Harness initial={data} eggs={[eggWithInfo]} onOpenEggDetail={onOpenEggDetail} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));
    fireEvent.click(document.querySelector('[data-testid="market-my-listing"]') as HTMLElement);
    // 2026-12-10：浮窗上方的详情块整块删除；三格（尺寸 / 重量 / 声音）由下方 market-sheet-facts 承担
    const dialog = screen.getByRole('dialog');
    const facts = within(dialog).getByTestId('market-sheet-facts');
    expect(facts).toHaveTextContent('0.310 m');
    expect(facts).toHaveTextContent('18.800 kg');
    expect(facts).toHaveTextContent('婉转声');
    expect(dialog).toHaveTextContent('平和');
    // 体型奖牌仍在 95px 小卡上（卡面只画图标，体型名写在 alt / title）
    expect(within(dialog).getAllByAltText('大块头').length).toBeGreaterThan(0);
    // 父母行复用家园配窝卡（带个体三维），与「查看详情」一起在蛋卡下方
    const parentCards = within(dialog).getAllByTestId('market-sheet-parent-card');
    expect(parentCards).toHaveLength(2);
    expect(parentCards[0]).toHaveTextContent('母本');
    expect(parentCards[0]).toHaveTextContent('物攻+8');
    expect(parentCards[0]).toHaveTextContent('生命+9');
    expect(parentCards[1]).toHaveTextContent('父本');
    expect(parentCards[1]).toHaveTextContent('速度+10');
    // 原详情块整块删除：testid 与标题都不再出现
    expect(screen.queryByTestId('market-sheet-detail')).toBeNull();
    expect(dialog).not.toHaveTextContent(['蛋', '信息'].join(''));
    fireEvent.click(screen.getByTestId('market-sheet-view-detail'));
    expect(onOpenEggDetail).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1' }));
  });

  test('我的货架：未上架可填价；已有订单的改价/下架都禁用；下架走蛋仓 action', async () => {
    const { data, eggs } = s1States();
    const onToggleListed = vi.fn().mockResolvedValue(undefined);
    render(<Harness initial={data} eggs={eggs} onToggleListed={onToggleListed} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));
    expect(screen.getAllByTestId('market-my-listing')).toHaveLength(4);

    const pending = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e5"]');
    expect(pending).toHaveTextContent('未上架');
    expect(pending).not.toHaveTextContent('未定价');
    expect(pending).not.toHaveTextContent('积分');
    expect(pending).not.toBeNull();
    // 2026-12-08：卡片上不再有改价/下架按钮，改价与下架都在点开的悬浮窗里
    expect(within(pending as HTMLElement).queryByTestId('market-reprice')).toBeNull();
    expect(within(pending as HTMLElement).queryByTestId('market-unlist')).toBeNull();

    const ordered = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e8"]');
    expect(ordered).toHaveAttribute('data-ordered', 'true');

    const editable = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e1"]');
    fireEvent.click(editable as HTMLElement);
    fireEvent.click(screen.getByTestId('market-unlist'));
    await waitFor(() => expect(onToggleListed).toHaveBeenCalledWith('e1', false));
    expect(screen.getByRole('status')).toHaveTextContent('已撤下');
    const after = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e1"]');
    expect(after).toHaveAttribute('data-price', '');
    expect(after).toHaveTextContent('未上架');
    expect(after).not.toHaveTextContent('积分');
  });

  test('悬浮窗状态与外侧卡同一份：被下单的蛋两边都写「已被下单」', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));

    const ordered = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e8"]') as HTMLElement;
    expect(ordered).toHaveTextContent('已被下单');
    fireEvent.click(ordered);

    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText('已被下单')).toBeInTheDocument();
    expect(within(sheet).queryByText('在售')).toBeNull();
  });

  test('悬浮窗：listed 没价时只出「保存 / 下架」，不再同时出现「上架」', () => {
    // listed 只是蛋仓的「可挂出」标记，没填价不等于在售
    const marked = egg('e6', { listed: true });
    render(<Harness initial={s0()} eggs={[marked]} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));

    const row = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e6"]') as HTMLElement;
    expect(row).toHaveTextContent('未上架');
    fireEvent.click(row);

    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByTestId('market-sheet-ok')).toHaveTextContent('保存');
    expect(within(sheet).getByTestId('market-unlist')).toHaveTextContent('下架');
    expect(within(sheet).queryByText('上架')).toBeNull();
  });

  test('价格悬浮窗标题统一是「蛋详情」，按钮文案不变（2026-12-09 标注）', () => {
    // 两颗都要在货架上（`listed` 或“有价”）：e1 已上架，e6 已下架但存过价 → 主按钮分别是保存 / 上架
    const data: MarketData = {
      ...emptyMarketData(),
      prices: { e1: { price: 30, at: T + 1 }, e6: { price: 88, at: T + 2 } },
    };
    render(<Harness initial={data} eggs={[egg('e1'), egg('e6', { listed: false })]} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));

    // 已上架且有价：标题「蛋详情」，主按钮「保存」
    fireEvent.click(shelfCardOf('e1'));
    let sheet = screen.getByRole('dialog');
    expect(within(sheet).getByRole('heading', { name: '蛋详情' })).toBeInTheDocument();
    expect(within(sheet).queryByText('修改价格')).toBeNull();
    expect(within(sheet).getByTestId('market-sheet-ok')).toHaveTextContent('保存');

    // 已下架但有价：标题也是「蛋详情」，主按钮「上架」
    fireEvent.click(screen.getByTestId('market-sheet-cancel'));
    fireEvent.click(shelfCardOf('e6'));
    sheet = screen.getByRole('dialog');
    expect(within(sheet).getByRole('heading', { name: '蛋详情' })).toBeInTheDocument();
    expect(within(sheet).queryByText('上架到集市')).toBeNull();
    expect(within(sheet).getByTestId('market-sheet-ok')).toHaveTextContent('上架');
  });

  test('货架悬浮窗：性格在上、体型/声音用奖牌图标，底行只写价格', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));
    fireEvent.click(
      document.querySelector('[data-testid="market-my-listing"][data-egg-id="e1"]') as HTMLElement,
    );

    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText('平和')).toBeInTheDocument();
    const medals = within(sheet).getByTestId('market-sheet-medals');
    expect(within(medals).getByAltText('大块头')).toBeInTheDocument();
    expect(within(medals).getByAltText('婉转声')).toBeInTheDocument();
    // 不再把体型 / 声音拼成一行文字
    expect(sheet).not.toHaveTextContent('大块头 · 婉转声');
    expect(within(sheet).getByText('30 积分')).toBeInTheDocument();
  });

  test('货架悬浮窗：没价格时底行写「未定价」', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));
    fireEvent.click(
      document.querySelector('[data-testid="market-my-listing"][data-egg-id="e5"]') as HTMLElement,
    );

    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText('未定价')).toBeInTheDocument();
  });

  test('货架蛋卡：卡底只写尺寸 / 重量一行，价格加粗加深（2026-12-09 标注）', () => {
    const rich = egg('e-rich', { heightCm: 92, weightGrams: 1180, obtainedAt: '2026-12-08T10:30:00+08:00' });
    const bare = egg('e-bare', { heightCm: undefined, weightGrams: undefined, obtainedAt: undefined, lastConfirmedAt: undefined });
    render(<Harness initial={emptyMarketData()} eggs={[rich, bare]} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));

    const richRow = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e-rich"]') as HTMLElement;
    const bareRow = document.querySelector('[data-testid="market-my-listing"][data-egg-id="e-bare"]') as HTMLElement;
    // 尺寸 / 重量合并成一行；获取时间不再出现在卡面
    expect(within(richRow).getByTestId('market-listing-meta')).toHaveTextContent('高0.920 m');
    expect(within(richRow).getByTestId('market-listing-meta')).toHaveTextContent('重1.180 kg');
    expect(within(richRow).getByTestId('market-listing-meta')).not.toHaveTextContent('12-08 10:30');
    expect(within(bareRow).getByTestId('market-listing-meta')).toHaveTextContent('未采集');
    // 价格行加粗、颜色更深，比其它小字显眼
    // 2026-12-09 标注：积分字号与尺寸重量一致（9px），仍保留加粗强调
    expect(within(richRow).getByTestId('market-listing-price')).toHaveClass('font-semibold');
    expect(within(richRow).getByTestId('market-listing-price')).toHaveClass('text-[9px]');
  });

  test('货架悬浮窗：蛋详情写尺寸 / 重量 / 声音 / 获取时间，缺值写「—」（2026-12-09 标注）', () => {
    const rich = egg('e-rich', { heightCm: 92, weightGrams: 1180, obtainedAt: '2026-12-08T10:30:00+08:00' });
    const bare = egg('e-bare', { heightCm: undefined, weightGrams: undefined, obtainedAt: undefined, lastConfirmedAt: undefined });
    render(<Harness initial={emptyMarketData()} eggs={[rich, bare]} />);
    fireEvent.click(screen.getByTestId('market-tab-mine'));

    fireEvent.click(document.querySelector('[data-testid="market-my-listing"][data-egg-id="e-rich"]') as HTMLElement);
    const richDialog = screen.getByRole('dialog');
    const richFacts = within(richDialog).getByTestId('market-sheet-facts');
    // 2026-12-09 标注：尺寸 / 重量 / 声音 三个格子一行
    expect(richFacts.querySelectorAll('[data-fact]').length).toBe(3);
    expect(richFacts).toHaveTextContent('尺寸');
    expect(richFacts).toHaveTextContent('0.920 m');
    expect(richFacts).toHaveTextContent('重量');
    expect(richFacts).toHaveTextContent('1.180 kg');
    expect(richFacts).toHaveTextContent('声音');
    expect(richFacts).toHaveTextContent('婉转声');
    // 获取时间单独一行
    const richObtained = within(richDialog).getByTestId('market-sheet-obtained');
    expect(richObtained).toHaveTextContent('获取时间');
    expect(richObtained).toHaveTextContent('12-08 10:30');

    fireEvent.click(screen.getByTestId('market-sheet-cancel'));
    fireEvent.click(document.querySelector('[data-testid="market-my-listing"][data-egg-id="e-bare"]') as HTMLElement);
    const bareDialog = screen.getByRole('dialog');
    const bareFacts = within(bareDialog).getByTestId('market-sheet-facts');
    expect(bareFacts.querySelectorAll('[data-fact]').length).toBe(3);
    const bareObtained = within(bareDialog).getByTestId('market-sheet-obtained');
    expect(bareObtained).toHaveTextContent('获取时间');
    expect(bareObtained).toHaveTextContent('—');
  });

  test('我的订单：未登录只读，不出现撤单 / 发货 / 确认按钮', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-tab-orders'));
    const order = screen.getAllByTestId('market-my-order')
      .find((row) => row.getAttribute('data-side') === 'buy')!;
    expect(order).toHaveAttribute('data-status', 'placed');
    // 2026-12-08：可用/签到只在集市浏览页显示，订单子页不显示
    expect(screen.queryByTestId('market-balance')).toBeNull();
    expect(order).toHaveTextContent('阿甲');
    expect(within(order).queryByTestId('market-cancel-order')).toBeNull();
    expect(screen.queryByTestId('market-ship-order')).toBeNull();
    expect(screen.queryByTestId('market-confirm-order')).toBeNull();
  });

  test('订单筛选：已取消订单在「全部」和「已取消」出现，「已完成」不出现（2026-12-09 标注）', () => {
    const { data, eggs } = s1States();
    const cancelled = { ...orderOf('l-e8', 'e8', 'me', 'a', 35, T + 11), id: 'o-cancelled', status: 'cancelled' as const };
    const done = { ...orderOf('l-e8', 'e8', 'me', 'a', 35, T + 12), id: 'o-done', status: 'done' as const };
    const withStatuses: MarketData = { ...data, orders: [cancelled, done] };
    render(<Harness initial={withStatuses} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-tab-orders'));

    const idsOf = () => screen.getAllByTestId('market-my-order').map((row) => row.getAttribute('data-order-id'));
    expect(screen.getByTestId('order-filter-cancelled')).toBeTruthy();
    expect(idsOf()).toContain('o-cancelled');
    expect(idsOf()).toContain('o-done');

    fireEvent.click(screen.getByTestId('order-filter-cancelled'));
    expect(idsOf()).toEqual(['o-cancelled']);

    fireEvent.click(screen.getByTestId('order-filter-done'));
    expect(idsOf()).toEqual(['o-done']);
    expect(idsOf()).not.toContain('o-cancelled');
  });

  test('订单弹窗：撤单按钮文案是「撤单」（不是错字「撒单」）', () => {
    const { data, eggs } = s1States();
    const act: MarketActions = {
      list: vi.fn(),
      reprice: vi.fn(),
      unlist: vi.fn(),
      buy: vi.fn(),
      cancel: vi.fn(),
      ship: vi.fn(),
      confirm: vi.fn(),
      signIn: vi.fn(),
    };
    render(<Harness initial={data} eggs={eggs} actions={act} />);
    fireEvent.click(screen.getByTestId('market-tab-orders'));
    const order = screen.getAllByTestId('market-my-order')
      .find((row) => row.getAttribute('data-side') === 'buy')!;
    fireEvent.click(order);
    const dialog = screen.getByTestId('market-order-dialog');
    expect(within(dialog).getByTestId('market-cancel-order')).toHaveTextContent('撤单');
    expect(within(dialog).queryByText('撒单')).toBeNull();
  });

  test('订单弹窗：右侧时间行下方也显示蛋详情四项，共用同一实现（2026-12-09 标注）', () => {
    const ordered = egg('e9', { heightCm: 41, weightGrams: 500, voice: '婉转声', obtainedAt: '2026-12-08T10:30:00+08:00' });
    const data: MarketData = { ...emptyMarketData(), orders: [orderOf('l-e9', 'e9', 'me', 'a', 35, T + 1)] };
    render(<Harness initial={data} eggs={[ordered]} eggDetails={{ e9: { voiceDb: 100 } }} />);
    fireEvent.click(screen.getByTestId('market-tab-orders'));

    const order = screen.getAllByTestId('market-my-order')
      .find((row) => row.getAttribute('data-side') === 'sell')!;
    // 2026-12-09 标注：订单列表卡也补尺寸 / 重量
    expect(within(order).getByTestId('market-order-meta')).toHaveTextContent('高0.410 m');
    expect(within(order).getByTestId('market-order-meta')).toHaveTextContent('重0.500 kg');
    fireEvent.click(order);

    const dialog = screen.getByTestId('market-order-dialog');
    const orderFacts = within(dialog).getByTestId('market-order-facts');
    expect(orderFacts.querySelectorAll('[data-fact]').length).toBe(3);
    expect(orderFacts).toHaveTextContent('0.410 m');
    expect(orderFacts).toHaveTextContent('0.500 kg');
    // 声音与卡面同一口径：有分贝写分贝（不是档位文字）
    expect(orderFacts).toHaveTextContent('+100dB');
    const orderObtained = within(dialog).getByTestId('market-order-obtained');
    expect(orderObtained).toHaveTextContent('获取时间');
    expect(orderObtained).toHaveTextContent('12-08 10:30');
    // 2026-12-09 标注：蛋详情放在「下单时间」上方
    const times = within(dialog).getByTestId('order-times');
    expect(orderFacts.compareDocumentPosition(times) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 两个浮窗不会同时打开，也要求 testid 不重复
    expect(within(dialog).queryByTestId('market-sheet-obtained')).toBeNull();
  });

  test('签到：未登录按钮置灰，不写本地账本、不加分', () => {
    render(<Harness initial={s0()} eggs={[]} />);
    const button = screen.getByTestId('market-signin');
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 — · 结算中 —');
  });
});

describe('换蛋页横屏：蛋卡上方控件收进右侧筛选列', () => {
  const original = window.matchMedia;
  const setLandscape = () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('landscape'),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
  };
  afterEach(() => {
    if (original) window.matchMedia = original;
    else delete (window as unknown as { matchMedia?: typeof window.matchMedia }).matchMedia;
  });

  test('集市：积分、签到、搜索、筛选、排序都在右侧；主区只有蛋卡网格', () => {
    setLandscape();
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} embedded initialTab="browse" />);

    const side = screen.getByTestId('market-side-filters');
    const main = screen.getByTestId('market-main');
    for (const id of ['market-balance', 'market-signin', 'market-browse-filters', 'market-search', 'market-filters-toggle', 'market-filters-reset', 'market-sort-toggle', 'market-sort-order']) {
      expect(within(side).getByTestId(id)).toBeTruthy();
    }
    expect(within(main).getByTestId('market-grid')).toHaveClass('market-card-grid');
    expect(main.querySelectorAll('.egg-card-slot').length).toBeGreaterThan(0);
    expect(within(main).queryByTestId('market-browse-filters')).toBeNull();
    expect(within(main).queryByTestId('market-search')).toBeNull();
    expect(within(main).queryByTestId('market-balance')).toBeNull();

    // 筛选在右侧就地展开，不回到主区
    fireEvent.click(within(side).getByTestId('market-filters-toggle'));
    expect(within(side).getByTestId('market-filters')).toBeTruthy();
    expect(within(main).queryByTestId('market-filters')).toBeNull();
  });

  test('货架：状态筛选与搜索在右侧，主区只有货架蛋卡网格', () => {
    setLandscape();
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} embedded initialTab="mine" />);

    const side = screen.getByTestId('market-side-filters');
    const main = screen.getByTestId('market-main');
    expect(within(side).getByTestId('shelf-filter')).toBeTruthy();
    expect(within(side).getByTestId('shelf-search')).toBeTruthy();
    expect(within(main).getByTestId('shelf-grid')).toHaveClass('market-card-grid');
    expect(main.querySelectorAll('.egg-card-slot').length).toBeGreaterThan(0);
    expect(within(main).getAllByTestId('market-my-listing').length).toBeGreaterThan(0);
    expect(within(main).queryByTestId('shelf-filter')).toBeNull();
    expect(within(main).queryByTestId('shelf-search')).toBeNull();
  });

  test('订单：状态筛选与搜索在右侧，主区只有订单蛋卡网格', () => {
    setLandscape();
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} embedded initialTab="orders" />);

    const side = screen.getByTestId('market-side-filters');
    const main = screen.getByTestId('market-main');
    expect(within(side).getByTestId('order-filter')).toBeTruthy();
    expect(within(side).getByTestId('orders-search')).toBeTruthy();
    for (const id of ['order-filter-all', 'order-filter-placed', 'order-filter-delivered', 'order-filter-done', 'order-filter-cancelled']) {
      expect(within(side).getByTestId(id)).toHaveClass('whitespace-nowrap');
    }
    expect(within(main).getByTestId('orders-grid')).toHaveClass('market-card-grid');
    expect(main.querySelectorAll('.egg-card-slot').length).toBeGreaterThan(0);
    expect(within(main).getAllByTestId('market-my-order').length).toBeGreaterThan(0);
    expect(within(main).queryByTestId('order-filter')).toBeNull();
    expect(within(main).queryByTestId('orders-search')).toBeNull();
  });

  test('标题栏收起筛选后：右侧筛选列留 DOM 并标成关闭（滑出），蛋卡网格仍留在主区', () => {
    setLandscape();
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} embedded initialTab="browse" sideCollapsed />);

    const side = screen.getByTestId('market-side-filters');
    expect(side).toHaveAttribute('data-open', 'false');
    expect(side).toBeInTheDocument();
    expect(screen.getByTestId('market-landscape')).toHaveAttribute('data-collapsed', 'true');
    expect(within(screen.getByTestId('market-main')).getByTestId('market-grid')).toBeTruthy();
    expect(within(side).getByTestId('market-browse-filters')).toBeInTheDocument();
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

    // demo:3 蛋高 / 蛋重缺：尺寸 / 重量两列「—」；
    // 2026-12-08 标注后声音列不再只看分贝，有档位就显示档位文字。
    const bare = cardOf('demo:3')!;
    expect(within(bare).getAllByText('—')).toHaveLength(2);
    expect(within(bare).getByTestId('market-egg-voice')).toHaveTextContent('婉转声');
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
  });

  test('价格 / 积分 文案用黑色；体型声音选中只留描边、不再叠计数角标（2026-12-08 标注）', () => {
    const { data, eggs } = s1States();
    render(<Harness initial={data} eggs={eggs} />);
    fireEvent.click(screen.getByTestId('market-filters-toggle'));

    const priceRow = screen.getByTestId('market-filter-price');
    const labels = [...priceRow.querySelectorAll('span')];
    expect(labels[0]).toHaveTextContent('价格');
    expect(labels[0]).toHaveClass('text-black');
    expect(labels[labels.length - 1]).toHaveTextContent('积分');
    expect(labels[labels.length - 1]).toHaveClass('text-black');

    // 奖牌 chip：没有右上角计数角标
    const bodyRow = screen.getByTestId('filter-row-body');
    expect(bodyRow.querySelectorAll('.rounded-full')).toHaveLength(0);
    const voiceRow = screen.getByTestId('filter-row-voice');
    expect(voiceRow.querySelectorAll('.rounded-full')).toHaveLength(0);

    // 选中态：只留深色描边，不再盖绿色底（挑一个带奖牌图标的 chip）
    const medalChip = within(bodyRow)
      .getAllByRole('button')
      .find((button) => button.querySelector('img') && !(button as HTMLButtonElement).disabled);
    expect(medalChip).toBeTruthy();
    fireEvent.click(medalChip as HTMLElement);
    expect(medalChip).toHaveAttribute('aria-pressed', 'true');
    expect((medalChip as HTMLElement).className).not.toContain('bg-emerald-100');
    expect((medalChip as HTMLElement).className).toContain('border-slate-800');
  });
});
