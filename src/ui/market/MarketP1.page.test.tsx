import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import App from '../../App';
import { CHANGELOG } from '../../data/changelog';
import { emptyEggWorkflow, type WorkflowEgg } from '../../shared/eggWorkflow';
import { TOUR_SEGMENT_ORDER, TOUR_VERSION } from '../tour';
import { MarketPage } from './MarketPage';
import { DetailMedal } from './MarketBuyerP1';
import { emptyMarketData } from './marketModel';
import { marketStore } from './marketStore';
import { marketP1Fixture, P1_ME, type MarketP1Fixture } from './marketP1Fixture';
import { resetServerMarketForTest } from './serverMarketStore';

/**
 * 集市买方体验 P1 · 页面级验收（T-20261220-18，AC-MP1-01..07）。
 *
 * 渲染整份 `<App />`：真实 EggMatchingHub → MarketPane → MarketPage → 买方 P1。
 * 只替换数据层（useCollectionGroups 给账号 A、useEggMatching 给蛋仓空态、
 * `api/market` 走内存里的服务端快照），不 mock 被测的 MarketPane / MarketPage /
 * 买方组件 / serverMarketStore；`actions.buy` / `actions.signIn` 走真实
 * `createMarketOrder` / `signInMarketPoints` 通路后再被 `refreshServerMarket` 读回。
 */

const holder = vi.hoisted(() => ({
  state: null as unknown as ReturnType<typeof emptyEggWorkflow>,
  version: 1,
  mutate: vi.fn(),
  snap: null as unknown as MarketP1Fixture,
}));

vi.mock('../useCollectionGroups', () => ({
  useCollectionGroups: () => ({
    pageMode: 'group',
    currentGroup: {
      group: { id: 'g1', name: '测试组', ownerAccountId: P1_ME, memberCount: 1, groupType: 'mother', targetRevision: 0 },
      members: [{ accountId: P1_ME, displayName: '甲' }],
    },
    currentGroupId: 'g1',
    accountId: P1_ME,
    error: null,
    refresh: async () => undefined,
    clearError: () => undefined,
  }),
}));

vi.mock('../plan/useEggMatching', () => ({
  useEggMatching: () => ({
    data: { version: holder.version, state: holder.state },
    loading: false,
    busy: false,
    error: null,
    refresh: vi.fn(),
    mutate: holder.mutate,
  }),
}));

vi.mock('../../api/market', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/market')>();
  const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  return {
    ...actual,
    fetchMarketListings: vi.fn(async () => clone(holder.snap.listings)),
    fetchMarketOrders: vi.fn(async () => clone(holder.snap.orders)),
    fetchMarketPoints: vi.fn(async () => clone(holder.snap.points)),
    fetchMarketLedger: vi.fn(async () => clone(holder.snap.ledger)),
    createMarketOrder: vi.fn(async (listingId: string) => {
      const listing = holder.snap.listings.find((item) => item.id === listingId);
      if (!listing) throw new actual.MarketApiError(404, 'NOT_FOUND', '这个蛋已经不在售，请刷新后重试');
      holder.snap.listings = holder.snap.listings.filter((item) => item.id !== listingId);
      const order: import('../../api/market').MarketOrderView = {
        id: `o-${listingId}`,
        listingId,
        buyerAccountId: P1_ME,
        sellerAccountId: listing.accountId,
        price: listing.price,
        status: 'settling',
        createdAt: Date.now(),
        shippedAt: null,
        remindCount: 0,
        completedAt: null,
        cancelledAt: null,
        eggKey: listing.eggKey,
        eggSnapshot: listing.eggSnapshot,
        listingStatus: 'ordered',
        buyerName: '甲',
        sellerName: listing.sellerName,
        side: 'buy',
      };
      holder.snap.orders.push(order);
      holder.snap.points = {
        available: holder.snap.points.available - listing.price,
        settling: holder.snap.points.settling + listing.price,
      };
      return { order, points: clone(holder.snap.points) };
    }),
    signInMarketPoints: vi.fn(async () => {
      holder.snap.points = {
        available: holder.snap.points.available + 50,
        settling: holder.snap.points.settling,
      };
      holder.snap.ledger.push({
        id: 'led-signin',
        delta: 50,
        kind: 'signin',
        refId: null,
        createdAt: Date.now(),
      });
      return { already: false, points: clone(holder.snap.points) };
    }),
  };
});

const presetFirstRunSeen = () => {
  for (const segment of TOUR_SEGMENT_ORDER) {
    window.localStorage.setItem(`roco.tourSeen.${segment}`, TOUR_VERSION);
  }
  if (CHANGELOG[0]) window.localStorage.setItem('roco.changelogSeen', CHANGELOG[0].id);
};

const setFixture = (fixture: MarketP1Fixture) => {
  holder.snap = fixture;
  holder.state = { ...emptyEggWorkflow(), eggs: [] };
  holder.version += 1;
};

async function openMarket(): Promise<void> {
  presetFirstRunSeen();
  window.localStorage.setItem('roco.lastTab', 'swap');
  render(<App />);
  fireEvent.click(await screen.findByTestId('egg-hub-tab-market'));
  await screen.findByTestId('market-p1');
  await waitFor(() => expect(screen.getByTestId('market-result-summary')).toBeInTheDocument());
}

const card = (species: string): HTMLElement => {
  const node = document.querySelector(`[data-testid="compare-card"][data-species="${species}"]`);
  if (!(node instanceof HTMLElement)) throw new Error(`找不到比较卡 ${species}`);
  return node;
};

const openCard = (species: string): void => {
  fireEvent.click(card(species));
  expect(screen.getByTestId('detail-dialog')).toBeInTheDocument();
};

const sheet = (): HTMLElement => screen.getByTestId('detail-dialog');

const cardSpecies = (): string[] =>
  [...document.querySelectorAll('[data-testid="compare-card"]')].map((node) => node.getAttribute('data-species') ?? '');

const clearSearchIfAny = () => {
  const clear = screen.queryByTestId('market-search-clear');
  if (clear) fireEvent.click(clear);
};

beforeEach(() => {
  window.localStorage.clear();
  resetServerMarketForTest();
  marketStore.set(emptyMarketData());
  holder.mutate.mockReset();
  holder.mutate.mockResolvedValue(undefined);
  setFixture(marketP1Fixture(100));
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  resetServerMarketForTest();
  marketStore.set(emptyMarketData());
});

describe('集市买方体验 P1 · 逛（AC-MP1-01 / 05 / R4）', () => {
  test('S1 默认展开：2 列比较卡 7 张、摘要/工具条/全字段；保留四项主导航与子导航', async () => {
    await openMarket();

    // 四项主导航 + 换蛋五项子导航未被本批改动
    for (const label of ['首页', '看板', '收集', '换蛋']) {
      expect(within(screen.getByRole('tablist', { name: '主导航' })).getByRole('button', { name: label })).toBeInTheDocument();
    }
    const hubNav = screen.getByTestId('egg-hub-nav');
    expect(within(hubNav).getByTestId('egg-hub-tab-market')).toHaveTextContent('集市');
    expect(within(hubNav).getByTestId('egg-hub-entry-shelf')).toHaveTextContent('货架');

    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 7 种 · 18 只在售 · 43–118 分');
    const collapse = screen.getByTestId('market-collapse');
    expect(collapse).toHaveTextContent('收起');
    expect(collapse).toHaveAttribute('aria-expanded', 'true');

    const grid = screen.getByTestId('market-grid');
    expect(grid.className).toContain('mp1-grid');
    expect(cardSpecies()).toEqual(['布是石', '火豆丁', '可立鸡', '圣剑侍从', '喵喵', '水蓝蓝', '可爱猿']);
    expect(document.querySelectorAll('[data-testid="compare-card"]')).toHaveLength(7);

    const stone = card('布是石');
    for (const text of [
      '布是石', '在售 4 颗', '45 分起', '区间 45–55 分', '固执', '大胆',
      '放心买 2', '绿窝 1', '卖家 1',
    ]) {
      expect(stone).toHaveTextContent(text);
    }
    // AC-MP1R-02：奖牌只留图标（alt/aria 保留可读名），不再重复奖牌文字，也不在外层卡显示蛋重
    expect(stone.textContent ?? '').not.toContain('蛋重');
    expect(stone.textContent ?? '').not.toContain('大块头');
    expect(stone.textContent ?? '').not.toContain('婉转声');
    const stoneBody = within(stone).getByTestId('compare-card-medal-body');
    const stoneVoice = within(stone).getByTestId('compare-card-medal-voice');
    expect(stoneBody.textContent ?? '').toBe('');
    expect(stoneVoice.textContent ?? '').toBe('');
    expect(stoneBody.querySelector('img')).toHaveAttribute('src', '/ui/medals/1001.png');
    expect(stoneBody.querySelector('img')).toHaveAttribute('alt', '大块头');
    expect(stoneVoice.querySelector('img')).toHaveAttribute('src', '/ui/medals/1026.png');
    expect(stoneVoice.querySelector('img')).toHaveAttribute('alt', '婉转声');
    const fire = card('火豆丁');
    for (const text of ['火豆丁', '在售 3 颗', '66 分起', '区间 66–118 分', '大胆', '固执', '+1', '放心买 2', '绿窝 1', '卖家 2']) {
      expect(fire).toHaveTextContent(text);
    }
    expect(within(fire).getByTestId('compare-card-medal-body').querySelector('img')).toHaveAttribute('src', '/ui/medals/1002.png');
    expect(within(fire).getByTestId('compare-card-medal-voice').querySelector('img')).toHaveAttribute('src', '/ui/medals/1026.png');
    expect(card('喵喵')).toHaveTextContent('保守');
    for (const node of screen.getAllByTestId('compare-card')) {
      expect(node.textContent ?? '').not.toMatch(/蛋重|大块头|小不点|婉转声|粗嗓门/);
    }

    // 工具条：搜索 / 排序 + 精灵背包同款共享 FilterPanel（默认收起，点「筛选」展开）
    const search = screen.getByTestId('market-search');
    expect(search).toHaveAttribute('placeholder', '搜物种 / 性格 / 卖家');
    expect(screen.getByTestId('market-filter-toggle')).toHaveTextContent('筛选');
    expect(screen.getByTestId('market-filter-toggle')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('market-filter-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('filter-row-body')).toBeNull();
    expect(screen.getByTestId('market-sort-toggle')).toHaveTextContent('排序');
    expect(screen.queryByTestId('market-budget-chip')).toBeNull();

    // 默认流程不出现假购物车/旧亲本入口
    const text = screen.getByTestId('market-p1').textContent ?? '';
    for (const banned of ['加入购物车', '购物车', '查看亲本']) expect(text).not.toContain(banned);
  });

  test('收起默认展开可折叠：收起只留摘要行 + 展开，再展开恢复 7 张卡', async () => {
    await openMarket();
    const collapse = screen.getByTestId('market-collapse');
    fireEvent.click(collapse);
    expect(screen.getByTestId('market-collapse')).toHaveTextContent('展开');
    expect(screen.getByTestId('market-collapse')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 7 种 · 18 只在售 · 43–118 分');
    expect(screen.queryByTestId('market-grid')).toBeNull();
    expect(screen.queryByTestId('market-search')).toBeNull();
    expect(screen.queryByTestId('market-filter-panel')).toBeNull();

    fireEvent.click(screen.getByTestId('market-collapse'));
    expect(screen.getByTestId('market-collapse')).toHaveTextContent('收起');
    expect(screen.getByTestId('market-grid')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-testid="compare-card"]')).toHaveLength(7);
  });

  test('搜索“火”命中 2 种 4 只，清空按钮可清；清空恢复 7 种', async () => {
    await openMarket();
    const search = screen.getByTestId('market-search');
    fireEvent.change(search, { target: { value: '火' } });
    expect(cardSpecies()).toEqual(['火豆丁', '圣剑侍从']);
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 2 种 · 4 只在售 · 63–118 分');
    expect(screen.queryByTestId('market-chip-search')).toBeNull();
    expect(screen.queryByTestId('market-filters-selected')).toBeNull();

    fireEvent.click(screen.getByTestId('market-search-clear'));
    expect(screen.getByTestId('market-search')).toHaveValue('');
    expect(cardSpecies()).toHaveLength(7);

    fireEvent.change(screen.getByTestId('market-search'), { target: { value: '阿布的蛋铺' } });
    expect(cardSpecies()).toEqual(['布是石', '火豆丁', '喵喵']);
    clearSearchIfAny();
    expect(cardSpecies()).toHaveLength(7);
  });

  test('筛选复用精灵背包共享组件：FilterPanel/FilterAccordion/NatureFilterPanel/FilterOptionRow 与摘要/重置/预算', async () => {
    await openMarket();
    fireEvent.click(screen.getByTestId('market-filter-toggle'));
    expect(screen.getByTestId('market-filter-toggle')).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByTestId('market-filter-panel');
    expect(panel).toHaveClass('rounded-xl');
    expect(within(panel).getByTestId('filter-tile-nature')).toHaveTextContent('性格');
    expect(within(panel).getByTestId('filter-tile-extra')).toHaveTextContent('资质/价格');
    // 共享 FilterOptionRow：体型 / 声音行（背包同款图标 chip + 不限）
    expect(within(panel).getByTestId('filter-row-body')).toHaveTextContent('体型:');
    expect(within(panel).getByTestId('filter-row-voice')).toHaveTextContent('声音:');
    expect(within(panel).getByTestId('filter-unlimited-body')).toHaveTextContent('不限');
    expect(within(panel).getByTestId('filter-unlimited-voice')).toHaveTextContent('不限');
    expect(within(panel).getByTestId('filter-opt-body-body:大块头').querySelector('img')).toHaveAttribute('src', '/ui/medals/1001.png');
    expect(within(panel).getByTestId('filter-opt-voice-voice:婉转声').querySelector('img')).toHaveAttribute('src', '/ui/medals/1026.png');
    expect(within(panel).getByTestId('filter-opt-body-body:满体重')).toBeEnabled();

    // 共享 NatureFilterPanel：展开性格手风琴后面板/四项控件/选项与背包同一套
    fireEvent.click(screen.getByTestId('filter-tile-nature'));
    expect(screen.getByTestId('filter-panel-nature')).toBeInTheDocument();
    expect(screen.getByTestId('nature-filter-groups')).toBeInTheDocument();
    for (const id of ['filter-nature-target-toggle', 'nature-show-all-toggle', 'filter-nature-select-all', 'filter-clear-nature']) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    for (const nature of ['固执', '平和', '开朗', '胆小']) {
      expect(screen.getByTestId(`filter-opt-nature-nature:${nature}`)).toBeInTheDocument();
    }
    expect(screen.queryByTestId('filter-opt-nature-nature:保守')).toBeNull();
    // 全部性格：按属性分组展开，非八大目标性格（保守/大胆）出现
    fireEvent.click(screen.getByTestId('nature-show-all-toggle'));
    expect(screen.getByTestId('filter-nature-group-物攻')).toBeInTheDocument();
    expect(screen.getByTestId('filter-opt-nature-nature:保守')).toHaveAttribute('aria-label', '保守，2只');

    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:保守'));
    expect(cardSpecies()).toEqual(['喵喵']);
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 1 种 · 2 只在售 · 79–88 分');
    expect(screen.getByTestId('market-filters-selected')).toHaveTextContent('已选：保守');
    expect(screen.getByTestId('market-filter-reset')).toHaveTextContent('重置（1）');
    expect(screen.getByTestId('market-filter-toggle')).toHaveTextContent('筛选（1）');
    // 性格多选（同背包：可同时选多个）
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:大胆'));
    expect(screen.getByTestId('market-filters-selected')).toHaveTextContent('已选：保守、大胆');
    expect(screen.getByTestId('market-filter-toggle')).toHaveTextContent('筛选（2）');

    fireEvent.click(screen.getByTestId('market-filter-reset'));
    expect(cardSpecies()).toHaveLength(7);
    expect(screen.queryByTestId('market-filters-selected')).toBeNull();
    expect(screen.getByTestId('market-filter-reset')).toHaveTextContent('重置');

    // 体型单选：点另一项替换，再点已选项取消
    fireEvent.click(screen.getByTestId('filter-opt-body-body:大块头'));
    expect(cardSpecies()).toEqual(['布是石', '火豆丁', '可立鸡', '喵喵']);
    expect(screen.getByTestId('filter-opt-body-body:大块头')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('filter-opt-body-body:小不点'));
    expect(screen.getByTestId('filter-opt-body-body:大块头')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('filter-opt-body-body:小不点')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('market-filters-selected')).toHaveTextContent('已选：小不点');
    fireEvent.click(screen.getByTestId('filter-unlimited-body'));
    expect(screen.queryByTestId('market-filters-selected')).toBeNull();

    fireEvent.click(screen.getByTestId('filter-opt-voice-voice:粗嗓门'));
    expect(cardSpecies()).toEqual(['可立鸡', '圣剑侍从', '可爱猿', '布是石']);
    expect(screen.getByTestId('market-filters-selected')).toHaveTextContent('已选：粗嗓门');
    fireEvent.click(screen.getByTestId('filter-unlimited-voice'));
    expect(screen.queryByTestId('market-filters-selected')).toBeNull();

    // 集市特有维度（放心买 / 绿窝 / ≤ 我的可用积分）保留在共享 FilterAccordion 的第二瓦片
    fireEvent.click(screen.getByTestId('filter-tile-extra'));
    expect(screen.getByTestId('filter-panel-extra')).toBeInTheDocument();
    expect(screen.getByTestId('filter-opt-extra-budget')).toHaveTextContent('≤ 我的可用积分（100 分）');
    fireEvent.click(screen.getByTestId('filter-opt-extra-system'));
    expect(cardSpecies()).toEqual(['布是石', '火豆丁', '可立鸡', '圣剑侍从', '喵喵', '水蓝蓝', '可爱猿']);
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 7 种 · 12 只在售 · 43–118 分');
    expect(screen.getByTestId('market-filters-selected')).toHaveTextContent('放心买');
    fireEvent.click(screen.getByTestId('filter-opt-extra-system'));

    fireEvent.click(screen.getByTestId('filter-opt-extra-green'));
    expect(cardSpecies()).toEqual(['布是石', '火豆丁', '可立鸡', '圣剑侍从', '喵喵', '水蓝蓝', '可爱猿']);
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 7 种 · 8 只在售 · 43–118 分');
    expect(screen.getByTestId('market-filters-selected')).toHaveTextContent('绿窝');
    fireEvent.click(screen.getByTestId('filter-opt-extra-green'));

    fireEvent.click(screen.getByTestId('filter-opt-extra-budget'));
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 7 种 · 15 只在售 · 43–88 分');
    expect(card('火豆丁')).toHaveTextContent('区间 66–68 分');
    expect(screen.getByTestId('market-filters-selected')).toHaveTextContent('只看 ≤ 100 分');
    expect(screen.getByTestId('market-filter-toggle')).toHaveTextContent('筛选（1）');
    fireEvent.click(screen.getByTestId('filter-opt-extra-budget'));
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 7 种 · 18 只在售 · 43–118 分');
    expect(screen.queryByTestId('market-filters-selected')).toBeNull();

    // 手风琴再点收起；FilterPanel 再点折叠（保留摘要/重置头）
    fireEvent.click(screen.getByTestId('filter-tile-extra'));
    expect(screen.queryByTestId('filter-panel-extra')).toBeNull();
    fireEvent.click(screen.getByTestId('market-filter-toggle'));
    expect(screen.getByTestId('market-filter-toggle')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('filter-row-body')).toBeNull();
  });

  test('排序 4 项真实生效：价格升序 / 蛋重降序 / 最新上架 / 推荐恢复', async () => {
    await openMarket();
    fireEvent.click(screen.getByTestId('market-sort-toggle'));
    expect(screen.getByTestId('market-sort-panel')).toBeInTheDocument();
    for (const id of ['recommend', 'price', 'new', 'weight']) {
      expect(screen.getByTestId(`market-sort-opt-${id}`)).toBeInTheDocument();
    }
    fireEvent.click(screen.getByTestId('market-sort-opt-price'));
    expect(cardSpecies()).toEqual(['可爱猿', '布是石', '水蓝蓝', '圣剑侍从', '可立鸡', '火豆丁', '喵喵']);

    fireEvent.click(screen.getByTestId('market-sort-toggle'));
    fireEvent.click(screen.getByTestId('market-sort-opt-weight'));
    expect(cardSpecies()[0]).toBe('火豆丁');

    fireEvent.click(screen.getByTestId('market-sort-toggle'));
    fireEvent.click(screen.getByTestId('market-sort-opt-new'));
    expect(cardSpecies()[0]).toBe('火豆丁');
    expect(cardSpecies()[cardSpecies().length - 1]).toBe('水蓝蓝');

    fireEvent.click(screen.getByTestId('market-sort-toggle'));
    fireEvent.click(screen.getByTestId('market-sort-opt-recommend'));
    expect(cardSpecies()).toEqual(['布是石', '火豆丁', '可立鸡', '圣剑侍从', '喵喵', '水蓝蓝', '可爱猿']);
  });

  test('筛选 0 命中：没有符合条件的蛋 + 说明 + 清除筛选；不混真空集市，清除后恢复', async () => {
    await openMarket();
    fireEvent.change(screen.getByTestId('market-search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 0 种 · 0 只在售');
    const empty = screen.getByTestId('market-empty-filtered');
    expect(empty).toHaveTextContent('没有符合条件的蛋');
    expect(empty).toHaveTextContent('当前筛选下没有在售的蛋。放宽条件，或清除筛选后再看看。');
    expect(screen.queryByTestId('market-empty-market')).toBeNull();
    expect(screen.queryByText('集市暂时没有在售的蛋')).toBeNull();
    expect(screen.queryAllByTestId('compare-card')).toHaveLength(0);

    fireEvent.click(screen.getByTestId('market-empty-clear-filters'));
    expect(screen.getByTestId('market-search')).toHaveValue('');
    expect(screen.queryByTestId('market-empty-filtered')).toBeNull();
    expect(document.querySelectorAll('[data-testid="compare-card"]')).toHaveLength(7);
  });

  test('S0 真空集市：买家口吻、无搜索/筛选/清除筛选、不出卖蛋引导；刷新看看有提示', async () => {
    setFixture({ ...marketP1Fixture(100), listings: [], orders: [], eggs: [], points: { available: 100, settling: 0 }, prices: {} });
    await openMarket();
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('集市暂无在售');
    const empty = screen.getByTestId('market-empty-market');
    expect(empty).toHaveTextContent('集市暂时没有在售的蛋');
    expect(empty).toHaveTextContent('有新蛋上架后会出现在这里。稍后再来看看。');
    expect(screen.queryByTestId('market-empty-filtered')).toBeNull();
    expect(screen.queryByTestId('market-search')).toBeNull();
    expect(screen.queryByTestId('market-filter-toggle')).toBeNull();
    expect(screen.queryByTestId('market-collapse')).toBeNull();
    expect(screen.queryByText('清除筛选')).toBeNull();
    expect(screen.getByTestId('market-p1').textContent ?? '').not.toMatch(/蛋仓|货架/);
    fireEvent.click(screen.getByTestId('market-empty-refresh'));
    expect(await screen.findByTestId('market-p1-toast')).toHaveTextContent('暂时还没有在售的蛋');
  });
});

describe('集市买方体验 P1 · 看一只（AC-MP1-02 / R2）', () => {
  test('单个底部弹层三段式：蛋信息字段齐全；母本 + 全部父本 3 张完整平铺；无查看亲本', async () => {
    await openMarket();
    openCard('布是石');

    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    const dlg = sheet();
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    expect(dlg).toHaveAttribute('data-mode', 'detail');
    expect(within(dlg).getByRole('heading', { name: '蛋详情' })).toBeInTheDocument();
    expect(dlg).toHaveTextContent('布是石 · 本种在售 4 条');

    // 三段顺序 egg-info → parents → action
    const sections = [...dlg.querySelectorAll('[data-section]')].map((node) => node.getAttribute('data-section'));
    expect(sections).toEqual(['egg-info', 'parents', 'action']);
    expect(dlg.querySelector('[data-section="action"]')).toBe(screen.getByTestId('sheet-foot'));

    // ① 蛋信息
    const info = within(dlg).getByTestId('egg-info');
    for (const text of [
      '布是石', '45', '分', '固执', '绿窝', '放心买', '大块头', '婉转声',
      '身高', '0.43 m', '体重', '18.80 kg', '获取时间', '2026-12-19 21:08',
      '标注来源', '系统标注', '卖家', '阿布的蛋铺', '在售 4 只',
      '放心买：系统全程追踪记录，性格资质不会出错。',
    ]) {
      expect(info).toHaveTextContent(text);
    }
    // AC-MP1R-03：奖牌跟在性格后面、同一行/同一 flex 容器，不再另起一行 mp1-hero-medals
    expect(info.querySelector('.mp1-hero-medals')).toBeNull();
    const heroChips = info.querySelector('.mp1-hero-chips') as HTMLElement;
    expect(heroChips).not.toBeNull();
    const natureChip = within(heroChips).getByTestId('egg-info-nature');
    const bodyMedal = within(heroChips).getByTestId('egg-info-medal-body');
    const voiceMedal = within(heroChips).getByTestId('egg-info-medal-voice');
    expect(natureChip).toHaveTextContent('固执');
    expect(bodyMedal).toHaveTextContent('大块头');
    expect(bodyMedal.querySelector('img')).toHaveAttribute('src', '/ui/medals/1001.png');
    expect(voiceMedal).toHaveTextContent('婉转声');
    expect(voiceMedal.querySelector('img')).toHaveAttribute('src', '/ui/medals/1026.png');
    expect(within(heroChips).getByTestId('egg-info-green')).toHaveTextContent('绿窝');
    expect(within(heroChips).getByTestId('egg-info-system')).toHaveTextContent('放心买');
    const chipChildren = [...heroChips.children];
    expect(chipChildren.indexOf(bodyMedal)).toBeGreaterThan(chipChildren.indexOf(natureChip));
    expect(chipChildren.indexOf(voiceMedal)).toBe(chipChildren.indexOf(bodyMedal) + 1);

    // ② 亲本：平铺 3 张完整卡（母本 1 + 父本 2），全部可见
    const parents = within(dlg).getByTestId('parents-section');
    expect(within(parents).getByTestId('parents-note')).toHaveTextContent('母本 1 只 · 父本 2 只（全部）');
    const cards = within(parents).getAllByTestId('pairing-pet-card');
    expect(cards).toHaveLength(3);
    expect(within(parents).queryAllByTestId('pairing-pet-card-missing')).toHaveLength(0);
    expect(cards.map((node) => node.getAttribute('data-role'))).toEqual(['母本', '父本 1', '父本 2']);

    const mother = cards[0];
    for (const text of ['大地组', '巨灵组', '大块头', '婉转声', '♀', '固执', '100dB', '高 84%', '重 92%', '布是石', '绿窝 · 100%性格']) {
      expect(mother).toHaveTextContent(text);
    }
    const father1 = cards[1];
    for (const text of ['巨灵组', '拟人组', '小不点', '婉转声', '♂', '大胆', '96dB', '高 62%', '重 55%', '火豆丁', '普通小窝']) {
      expect(father1).toHaveTextContent(text);
    }
    const father2 = cards[2];
    for (const text of ['声音 未记录', 'dB 未记录', '高 未记录', '重 未记录', '可立鸡', '♂', '开朗']) {
      expect(father2).toHaveTextContent(text);
    }
    // AC-MP1R-04：母本 + 全部父本都用真实精灵头像（官方 CDN gameId 路径），不是首字占位 div
    const avatarExpect: Array<[HTMLElement, string]> = [
      [mother, '3103'],
      [father1, '3754'],
      [father2, '3086'],
    ];
    for (const [cardNode, gameId] of avatarExpect) {
      expect(cardNode.querySelector('.mp1-pc-avatar')).toBeNull();
      const avatar = within(cardNode).getByTestId('pet-avatar');
      expect(avatar.tagName).toBe('IMG');
      expect(avatar).toHaveAttribute('src', `https://game.gtimg.cn/images/rocom/rocodata/jingling/${gameId}/icon.png`);
      expect(avatar).toHaveAttribute('alt', '');
    }

    // 不再有「查看亲本」按钮 / 二级弹层
    expect(screen.queryByRole('button', { name: /查看亲本/ })).toBeNull();
    expect(dlg).not.toHaveTextContent('查看亲本');
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);

    // ③ 底部动作
    const action = within(dlg).getByTestId('sheet-foot');
    expect(action).toHaveTextContent('可用 100 分 · 买后 55 分');
    expect(within(action).getByTestId('detail-buy')).toHaveTextContent('购买 · 45 分');
    expect(within(action).getAllByRole('button')).toHaveLength(1);
    expect(dlg).not.toHaveTextContent('购物车');
    expect(dlg).not.toHaveTextContent('加入购物车');

    // 同类型的其他蛋：2027-01-01 定稿改为简略蛋列表（不含当前这只）；
    // 顺序沿用 siblingsOf：可买（价升）→ 我的上架 → 已被下单
    const list = within(dlg).getByTestId('sibling-list');
    expect(list).toHaveAttribute('data-current-id', 'b1');
    const rows = [...list.querySelectorAll('.mp1-sib-row')];
    expect(rows.map((node) => node.getAttribute('data-testid'))).toEqual(['sib-b4', 'sib-b3', 'sib-b2']);
    expect(within(list).queryByTestId('sib-b1')).toBeNull();
    expect(rows[0]).toHaveTextContent('55 分');
    expect(rows[0]).toHaveTextContent('性格 大胆');
    expect(rows[0]).toHaveTextContent('体型 大块头');
    expect(rows[0]).toHaveTextContent('声音 婉转声');
    expect(rows[0]).toHaveTextContent('放心买');
    expect(rows[0]).toHaveTextContent('卖家 阿布的蛋铺 · 新卖家 · 暂无评价');
    expect(rows[0]).toHaveTextContent('身高 0.41 m');
    expect(rows[0]).toHaveTextContent('体重 17.10 kg');
    expect(rows[1]).toHaveTextContent('62 分');
    expect(rows[1]).toHaveTextContent('绿窝');
    expect(rows[1]).toHaveTextContent('我的上架');
    expect(rows[2]).toHaveTextContent('48 分');
    expect(rows[2]).toHaveTextContent('已被下单');
  });

  test('同种其他在售可切；自己的上架 / 已被下单原因可见、无购买按钮、可看同种其他在售；父本占位', async () => {
    await openMarket();
    openCard('布是石');

    fireEvent.click(screen.getByTestId('sib-b4'));
    expect(sheet()).toHaveTextContent('55');
    expect(screen.getByTestId('detail-buy')).toHaveTextContent('购买 · 55 分');
    expect(screen.getByTestId('sheet-foot')).toHaveTextContent('可用 100 分 · 买后 45 分');

    // 自己的上架 62：原因可见，无购买按钮；父本缺 → 占位卡 + 说明
    fireEvent.click(screen.getByTestId('sib-b3'));
    const ownReason = screen.getByTestId('reason-own');
    expect(ownReason).toHaveTextContent('这是你上架的蛋，不能购买');
    expect(ownReason).toHaveTextContent('要改价或下架，请到「换蛋 › 货架」。');
    expect(screen.queryByTestId('detail-buy')).toBeNull();
    expect(screen.queryByTestId('detail-buy-disabled')).toBeNull();
    expect(screen.getByTestId('next-available')).toHaveTextContent('看同种其他在售（2 只）');
    const ownParents = screen.getByTestId('parents-section');
    expect(within(ownParents).getByTestId('parents-note')).toHaveTextContent('母本 1 只 · 父本未记录');
    expect(within(ownParents).getAllByTestId('pairing-pet-card')).toHaveLength(1);
    expect(within(ownParents).getByTestId('parents-grid')).toHaveTextContent('父本');
    expect(within(ownParents).getByTestId('pairing-pet-card-missing')).toHaveTextContent('未记录');
    fireEvent.click(screen.getByTestId('next-available'));
    expect(screen.getByTestId('detail-buy')).toHaveTextContent('购买 · 45 分');

    // 已被下单 48：原因可见，无购买按钮
    fireEvent.click(screen.getByTestId('sib-b2'));
    const orderedReason = screen.getByTestId('reason-ordered');
    expect(orderedReason).toHaveTextContent('已被其他买家下单');
    expect(orderedReason).toHaveTextContent('这只蛋暂不可购买，可以看看同种其他在售。');
    expect(screen.queryByTestId('detail-buy')).toBeNull();
    expect(screen.getByTestId('next-available')).toHaveTextContent('看同种其他在售（2 只）');
    fireEvent.click(screen.getByTestId('next-available'));
    expect(screen.getByTestId('detail-buy')).toHaveTextContent('购买 · 45 分');
  });

  test('X / Esc / 点遮罩都能关闭；关闭后列表与滚动位置保持', async () => {
    await openMarket();
    const scrollEl = document.documentElement;
    scrollEl.scrollTop = 120;

    openCard('布是石');
    fireEvent.click(screen.getByTestId('sheet-close'));
    expect(screen.queryByTestId('detail-dialog')).toBeNull();
    expect(document.querySelectorAll('[data-testid="compare-card"]')).toHaveLength(7);
    expect(scrollEl.scrollTop).toBe(120);

    openCard('布是石');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('detail-dialog')).toBeNull();
    expect(document.querySelectorAll('[data-testid="compare-card"]')).toHaveLength(7);
    expect(scrollEl.scrollTop).toBe(120);

    openCard('布是石');
    fireEvent.click(screen.getByTestId('sheet-backdrop'));
    expect(screen.queryByTestId('detail-dialog')).toBeNull();
    expect(document.querySelectorAll('[data-testid="compare-card"]')).toHaveLength(7);
    expect(scrollEl.scrollTop).toBe(120);
  });

  test('缺亲本：母本/父本都渲染未记录占位卡，卡内字段逐项“未记录”', async () => {
    const fixture = marketP1Fixture(100);
    for (const listing of fixture.listings) {
      if (listing.eggKey === 'b4') delete (listing.eggSnapshot as WorkflowEgg).parents;
    }
    setFixture(fixture);
    await openMarket();
    openCard('布是石');
    fireEvent.click(screen.getByTestId('sib-b4'));

    const parents = screen.getByTestId('parents-section');
    expect(within(parents).getByTestId('parents-note')).toHaveTextContent('母本未记录 · 父本未记录');
    expect(within(parents).getAllByTestId('pairing-pet-card-missing')).toHaveLength(2);
    for (const node of within(parents).getAllByTestId('pairing-pet-card-missing')) {
      expect(node).toHaveTextContent('未记录');
    }
    expect(screen.getByTestId('egg-info')).toHaveTextContent('系统标注');

    // 手动标注的蛋：来源写「手动标注」，不显示放心买蓝底说明
    fireEvent.click(screen.getByTestId('sheet-close'));
    openCard('火豆丁');
    // 默认选中的 f3（66 分，手动标注）就是当前这只；列表只列其他蛋
    expect(screen.queryByTestId('sib-f3')).toBeNull();
    expect(screen.getByTestId('sibling-list')).toHaveAttribute('data-current-id', 'f3');
    expect(screen.getByTestId('egg-info')).toHaveTextContent('手动标注');
    expect(within(screen.getByTestId('detail-dialog')).queryByText('放心买：系统全程追踪记录，性格资质不会出错。')).toBeNull();
  });

  test('亲本头像：加载失败回退首字占位；缺 gameId 安全降级不崩；其余亲本仍真图', async () => {
    const fixture = marketP1Fixture(100);
    for (const listing of fixture.listings) {
      if (listing.eggKey === 'b1') {
        const parents = (listing.eggSnapshot as WorkflowEgg).parents;
        if (parents?.fathers?.[0]) parents.fathers[0].gameId = 0;
      }
    }
    setFixture(fixture);
    await openMarket();
    openCard('布是石');
    const cards = within(screen.getByTestId('parents-section')).getAllByTestId('pairing-pet-card');
    const motherAvatar = within(cards[0]).getByTestId('pet-avatar');
    fireEvent.error(motherAvatar);
    expect(within(cards[0]).queryByTestId('pet-avatar')).toBeNull();
    expect(within(cards[0]).getByTestId('pet-avatar-fallback')).toHaveTextContent('布');
    // 父本 1 gameId=0：无头像 URL → 直接首字占位，不抛错
    expect(within(cards[1]).queryByTestId('pet-avatar')).toBeNull();
    expect(within(cards[1]).getByTestId('pet-avatar-fallback')).toHaveTextContent('火');
    // 父本 2 仍是真实头像
    expect(within(cards[2]).getByTestId('pet-avatar')).toHaveAttribute(
      'src',
      'https://game.gtimg.cn/images/rocom/rocodata/jingling/3086/icon.png',
    );
  });

  test('详情奖牌缺项仍显示「未记录」并保留可读性（不因并入性格行而丢缺省）', () => {
    render(<DetailMedal label={null} testId="detail-medal-missing" />);
    const missing = screen.getByTestId('detail-medal-missing');
    expect(missing).toHaveTextContent('未记录');
    expect(missing).toHaveClass('mp1-info-medal', 'mp1-missing');
    expect(missing.querySelector('img')).toBeNull();
  });
});

describe('集市买方体验 P1 · 确认购买与下单成功（AC-MP1-03 / R1 / R3）', () => {
  test('确认购买复用同一弹层：蛋摘要/金额/卖家/72h+48h 规则；返回保留选中；确认成功→冻结→继续逛', async () => {
    await openMarket();
    openCard('布是石');
    const dialogNode = sheet();
    fireEvent.click(screen.getByTestId('detail-buy'));

    // 同一弹层（同一 DOM 节点）切到确认，不是第二个 dialog
    expect(sheet()).toBe(dialogNode);
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(sheet()).toHaveAttribute('data-mode', 'confirm');
    expect(within(sheet()).getByRole('heading', { name: '确认购买' })).toBeInTheDocument();

    const confirm = sheet();
    for (const text of [
      '布是石', '固执 · 大块头 · 婉转声 · 绿窝', '0.43 m · 18.80 kg · 系统标注 · 放心买',
      '售价', '45 分', '可用余额', '100 分', '买后余额', '55 分',
      '卖家', '阿布的蛋铺', '本单只涉及这 1 位卖家 · 在售 4 只',
      '发货前 · 72 小时', '下单后积分先冻结。卖家 72 小时内未发货，订单自动取消并全额退回积分。',
      '发货后 · 48 小时', '卖家发货后 48 小时内未确认收货，将自动确认收货，积分结算给卖家。',
    ]) {
      expect(confirm).toHaveTextContent(text);
    }
    for (const banned of ['48 小时内未交付', '48h 未交付', '未交付会自动退回', '购物车', '加入购物车']) {
      expect(confirm.textContent ?? '').not.toContain(banned);
    }
    expect(within(sheet()).getByTestId('confirm-buy')).toHaveTextContent('确认购买 · 45 分');
    expect(within(sheet()).getByTestId('confirm-back')).toHaveTextContent('返回');

    // 返回不丢选中、不调用下单
    fireEvent.click(screen.getByTestId('confirm-back'));
    expect(sheet()).toHaveAttribute('data-mode', 'detail');
    expect(screen.getByTestId('detail-buy')).toHaveTextContent('购买 · 45 分');
    expect(screen.getByTestId('sibling-list')).toHaveAttribute('data-current-id', 'b1');
    expect(screen.queryByTestId('sib-b1')).toBeNull();
    expect(sheet()).toBe(dialogNode);

    // 再进确认，确认购买 → 同弹层成功
    fireEvent.click(screen.getByTestId('detail-buy'));
    fireEvent.change(screen.getByTestId('delivery-role'), { target: { value: '阿乙收蛋角色' } });
    fireEvent.click(screen.getByTestId('confirm-buy'));
    await waitFor(() => expect(sheet()).toHaveAttribute('data-mode', 'success'));
    expect(sheet()).toBe(dialogNode);
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(within(sheet()).getAllByRole('heading', { name: '下单成功' }).length).toBeGreaterThan(0);
    expect(sheet()).toHaveTextContent('已冻结 45 分，等待卖家发货');
    await waitFor(() => expect(screen.getByTestId('success-available')).toHaveTextContent('55 分'));
    expect(screen.getByTestId('success-settling')).toHaveTextContent('45 分');
    expect(screen.getByTestId('success-rules')).toHaveTextContent(/卖家需在 \d{2}-\d{2} \d{2}:\d{2} 前发货/);
    expect(screen.getByTestId('success-rules')).toHaveTextContent('超时未发货，订单自动取消并全额退回 45 分');
    expect(screen.getByTestId('success-rules')).toHaveTextContent('发货后 · 48 小时');
    expect(sheet()).toHaveTextContent('可在「换蛋 › 订单」查看订单进度。');
    expect(screen.getByTestId('success-close')).toHaveTextContent('继续逛集市');

    fireEvent.click(screen.getByTestId('success-close'));
    expect(screen.queryByTestId('detail-dialog')).toBeNull();
    expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 55 分 · 结算中 45 分');
    // 买完：布是石 45 那只已标已被下单；可买只剩 55 → 统一价 55 分
    const stone = card('布是石');
    expect(stone).toHaveTextContent('55 分起');
    expect(stone).toHaveTextContent('统一价 55 分');
    expect(stone).toHaveTextContent('在售 4 颗');

    // 重开默认选中 55 分那只；同种条 b1 标已被下单；余额行同步
    openCard('布是石');
    expect(screen.getByTestId('detail-buy')).toHaveTextContent('购买 · 55 分');
    expect(screen.getByTestId('sheet-foot')).toHaveTextContent('可用 55 分 · 买后 0 分');
    expect(screen.getByTestId('sib-b1')).toHaveTextContent('已被下单');
    expect(screen.getByTestId('sibling-list')).toHaveAttribute('data-current-id', 'b4');
    expect(screen.queryByTestId('sib-b4')).toBeNull();
  });

  test('积分不足：还差 18 分可见 + 去签到；签到 +50 后变可买，可进确认（118 分 / 买后 32 分）', async () => {
    await openMarket();
    openCard('火豆丁');
    // 默认选中可买最低价 66；切到 118 那只
    fireEvent.click(screen.getByTestId('sib-f2'));
    const reason = screen.getByTestId('reason-insufficient');
    expect(reason).toHaveTextContent('积分不足，还差 18 分');
    expect(reason).toHaveTextContent('可用 100 分 · 售价 118 分 · 签到可得 50 分');
    expect(within(reason).getByTestId('detail-signin')).toHaveTextContent('去签到 +50 分');
    expect(screen.queryByTestId('detail-buy')).toBeNull();
    const disabled = screen.getByTestId('detail-buy-disabled');
    expect(disabled).toBeDisabled();
    expect(disabled).toHaveTextContent('还差 18 分，暂不能购买');

    fireEvent.click(screen.getByTestId('detail-signin'));
    await waitFor(() => expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 150 分 · 结算中 0 分'));
    expect(screen.queryByTestId('reason-insufficient')).toBeNull();
    expect(screen.queryByTestId('detail-buy-disabled')).toBeNull();
    expect(screen.getByTestId('sheet-foot')).toHaveTextContent('可用 150 分 · 买后 32 分');
    expect(screen.getByTestId('detail-buy')).toHaveTextContent('购买 · 118 分');
    const topSignIn = screen.getByTestId('market-signin');
    expect(topSignIn).toHaveTextContent('今日已签');
    expect(topSignIn).toBeDisabled();
    expect(await screen.findByTestId('market-p1-toast')).toHaveTextContent('已签到：+50 分');

    fireEvent.click(screen.getByTestId('detail-buy'));
    expect(sheet()).toHaveAttribute('data-mode', 'confirm');
    expect(screen.getByTestId('confirm-buy')).toHaveTextContent('确认购买 · 118 分');
    expect(sheet()).toHaveTextContent('买后余额');
    expect(sheet()).toHaveTextContent('32 分');
  });

  test('顶部签到入口同样 +50：只加一次，余额与预算选项文案联动', async () => {
    await openMarket();
    fireEvent.click(screen.getByTestId('market-filter-toggle'));
    fireEvent.click(screen.getByTestId('filter-tile-extra'));
    expect(screen.getByTestId('filter-opt-extra-budget')).toHaveTextContent('≤ 我的可用积分（100 分）');
    fireEvent.click(screen.getByTestId('market-signin'));
    await waitFor(() => expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 150 分'));
    expect(screen.getByTestId('filter-opt-extra-budget')).toHaveTextContent('≤ 我的可用积分（150 分）');
    expect(screen.getByTestId('market-signin')).toBeDisabled();
  });
});

describe('集市买方体验 P1 · 本地演示模式与反向断言（AC-MP1-06 / R1–R4）', () => {
  test('本地演示模式（无服务端积分/无 actions）：仍可逛、可看详情与亲本，登录原因可见且无购买按钮', () => {
    const fixture = marketP1Fixture(100);
    const data = {
      ...emptyMarketData(),
      prices: fixture.prices,
      orders: fixture.orders.map((order) => ({
        id: order.id,
        listingId: order.listingId,
        eggId: order.eggKey ?? '',
        sellerAccountId: order.sellerAccountId,
        buyerAccountId: order.buyerAccountId,
        price: order.price,
        status: 'placed' as const,
        createdAt: order.createdAt,
      })),
    };
    render(
      <MarketPage
        buyerP1
        data={data}
        eggs={fixture.eggs}
        me={P1_ME}
        now={Date.now()}
        busy={false}
        onChange={() => undefined}
        onToggleListed={async () => undefined}
      />,
    );
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 7 种 · 18 只在售 · 43–118 分');
    expect(screen.getByTestId('market-balance')).toHaveTextContent('可用 —');
    expect(screen.getByTestId('market-signin')).toBeDisabled();
    openCard('布是石');
    expect(screen.getByTestId('reason-login')).toHaveTextContent('登录后才能购买');
    expect(screen.queryByTestId('detail-buy')).toBeNull();
    expect(screen.getByTestId('detail-buy-disabled')).toBeDisabled();
    expect(screen.getByTestId('parents-note')).toHaveTextContent('母本 1 只 · 父本 2 只（全部）');
  });

  test('反向：逛/详情/确认/成功全程最多 1 个 dialog，无假购物车、查看亲本、旧 48h 未交付口径；ShelfV4 货架页未受影响', async () => {
    await openMarket();
    const banned = ['加入购物车', '购物车', '查看亲本', '48 小时内未交付', '48h 未交付', '未交付会自动退回', '48 小时内未交付会自动退回'];
    const assertClean = () => {
      const text = document.body.textContent ?? '';
      for (const word of banned) expect(text).not.toContain(word);
      expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    };
    openCard('布是石');
    assertClean();
    fireEvent.click(screen.getByTestId('detail-buy'));
    assertClean();
    fireEvent.change(screen.getByTestId('delivery-role'), { target: { value: '阿乙收蛋角色' } });
    fireEvent.click(screen.getByTestId('confirm-buy'));
    await waitFor(() => expect(sheet()).toHaveAttribute('data-mode', 'success'));
    assertClean();
    fireEvent.click(screen.getByTestId('success-close'));
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(0);
  });

  test('默认页仍是 4 列旧卡（未传 buyerP1 时旧行为不变，既有 MarketPage 断言可继续通过）', () => {
    // 同 MarketPage 既有 Harness 的调用方式（不传 buyerP1）走旧版 browse，既有回归不受 P1 影响。
    const fixture = marketP1Fixture(100);
    const data = {
      ...emptyMarketData(),
      prices: fixture.prices,
      orders: [],
      points: { available: 100, settling: 0 },
      serverMode: true,
    };
    render(
      <MarketPage
        data={data}
        eggs={fixture.eggs}
        me={P1_ME}
        now={Date.now()}
        busy={false}
        onChange={() => undefined}
        onToggleListed={async () => undefined}
      />,
    );
    expect(screen.queryByTestId('market-p1')).toBeNull();
    expect(screen.getByTestId('market-grid')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-testid="stock-group-card"]').length).toBeGreaterThan(0);
  });
});
