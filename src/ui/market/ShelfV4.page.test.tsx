import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import App from '../../App';
import { CHANGELOG } from '../../data/changelog';
import type { MarketOrder } from '../../domain/market';
import { emptyEggWorkflow, type WorkflowEgg } from '../../shared/eggWorkflow';
import { TOUR_SEGMENT_ORDER, TOUR_VERSION } from '../tour';
import { emptyMarketData, type MarketData } from './marketModel';
import { marketStore } from './marketStore';

/**
 * 货架与备货仓库 v4 页面级验收（T-20261220-11）。
 *
 * 渲染整份 `<App />`：主导航 / 换蛋页 / 五项换蛋子导航 / 集市壳 / 货架 v4 都在。
 * 只替换数据层（useCollectionGroups 给当前账号作用域、useEggMatching 给蛋仓状态、
 * serverMarketStore 强制离线），不 mock 被测的 MarketPane / MarketPage / ShelfV4。
 */

const holder = vi.hoisted(() => {
  const state = { ...{ demands: [], eggs: [] as WorkflowEgg[], trades: [], lines: [], orders: {}, watermarks: {} } };
  return {
    state: state as unknown as ReturnType<typeof emptyEggWorkflow>,
    version: 1,
    mutate: vi.fn(),
  };
});

vi.mock('../useCollectionGroups', () => ({
  useCollectionGroups: () => ({
    pageMode: 'group',
    currentGroup: {
      group: { id: 'g1', name: '测试组', ownerAccountId: 'A', memberCount: 1, groupType: 'mother', targetRevision: 0 },
      members: [{ accountId: 'A', displayName: '甲' }],
    },
    currentGroupId: 'g1',
    accountId: 'A',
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

vi.mock('./serverMarketStore', () => ({
  useServerMarket: () => ({
    loaded: false,
    status: 'idle',
    listings: [],
    orders: [],
    ledger: [],
    points: { available: 0, settling: 0 },
  }),
  refreshServerMarket: vi.fn(async () => undefined),
}));

const T = Date.parse('2026-12-20T12:00:00+08:00');
const ME = 'A';
const OTHER = 'B';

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

type EggSpec = {
  name: string;
  gameId: number;
  nature: string;
  body: WorkflowEgg['body'];
  voice: WorkflowEgg['voice'];
  heightCm: number;
  weightGrams: number;
  greenNest?: boolean;
  selfBred?: boolean;
  labelSource: 'system' | 'manual' | 'unknown';
  listed: boolean;
  accounts?: string;
  obtainedAt?: string;
};

const makeEgg = (id: string, spec: EggSpec): WorkflowEgg => ({
  id,
  accountId: ME,
  gameAccountKey: 'uid:1001',
  accountName: '甲',
  eggGameId: spec.gameId,
  nature: spec.nature,
  body: spec.body,
  voice: spec.voice,
  provenance: spec.selfBred ? 'self-bred' : 'external',
  confidence: spec.labelSource === 'system' ? 'system' : 'manual',
  labelSource: spec.labelSource,
  kind: 'ordinary',
  status: 'available',
  listed: spec.listed,
  location: 'bag',
  greenNest: spec.greenNest === true,
  heightCm: spec.heightCm,
  weightGrams: spec.weightGrams,
  obtainedAt: spec.obtainedAt ?? '2026-12-19T21:08:00+08:00',
  lastConfirmedAt: T,
  ...(spec.labelSource === 'unknown' ? {} : { parents: { mother, fathers: [father] } }),
});

const SPECS: Record<string, EggSpec> = {
  s1: { name: '布是石', gameId: 3103, nature: '固执', body: '大块头', voice: '婉转声', heightCm: 43, weightGrams: 18800, greenNest: true, selfBred: true, labelSource: 'system', listed: true },
  s2: { name: '火豆丁', gameId: 3754, nature: '急躁', body: '大块头', voice: '+100', heightCm: 39, weightGrams: 17200, greenNest: true, selfBred: true, labelSource: 'manual', listed: true },
  s3: { name: '可爱猿', gameId: 3083, nature: '平和', body: '小不点', voice: '粗嗓门', heightCm: 28, weightGrams: 14900, greenNest: false, selfBred: true, labelSource: 'manual', listed: true },
  s4: { name: '圣剑侍从', gameId: 3545, nature: '固执', body: '大块头', voice: '婉转声', heightCm: 45, weightGrams: 19100, greenNest: true, selfBred: true, labelSource: 'system', listed: true },
  s5: { name: '白发懒人', gameId: 3049, nature: '平和', body: '大块头', voice: '粗嗓门', heightCm: 41, weightGrams: 17900, greenNest: true, selfBred: false, labelSource: 'manual', listed: true },
  s6: { name: '可立鸡', gameId: 3086, nature: '开朗', body: '小不点', voice: '+100', heightCm: 30, weightGrams: 15200, greenNest: false, selfBred: true, labelSource: 'system', listed: true },
  s7: { name: '柴渣虫', gameId: 3436, nature: '开朗', body: '小不点', voice: '粗嗓门', heightCm: 31, weightGrams: 14200, greenNest: false, selfBred: false, labelSource: 'system', listed: true },
  s8: { name: '火豆丁', gameId: 3754, nature: '急躁', body: '大块头', voice: '婉转声', heightCm: 39.5, weightGrams: 17500, greenNest: true, selfBred: true, labelSource: 'manual', listed: true },
  o1: { name: '柴渣虫', gameId: 3436, nature: '冷静', body: '大块头', voice: '婉转声', heightCm: 37, weightGrams: 16500, greenNest: true, selfBred: false, labelSource: 'manual', listed: true },
  w1: { name: '布是石', gameId: 3103, nature: '冷静', body: '大块头', voice: '婉转声', heightCm: 41, weightGrams: 18300, greenNest: true, selfBred: true, labelSource: 'system', listed: false },
  w2: { name: '火豆丁', gameId: 3754, nature: '胆小', body: '小不点', voice: '婉转声', heightCm: 35, weightGrams: 13800, greenNest: false, selfBred: true, labelSource: 'manual', listed: false },
  w3: { name: '圣剑侍从', gameId: 3545, nature: '固执', body: '大块头', voice: '粗嗓门', heightCm: 44, weightGrams: 18900, greenNest: false, selfBred: true, labelSource: 'system', listed: false },
  w4: { name: '白发懒人', gameId: 3049, nature: '平和', body: '大块头', voice: '婉转声', heightCm: 40, weightGrams: 17600, greenNest: true, selfBred: false, labelSource: 'manual', listed: false },
  w5: { name: '可立鸡', gameId: 3086, nature: '开朗', body: '小不点', voice: '+100', heightCm: 29, weightGrams: 15400, greenNest: false, selfBred: true, labelSource: 'system', listed: false },
  w6: { name: '可爱猿', gameId: 3083, nature: '胆小', body: '小不点', voice: '粗嗓门', heightCm: 28.5, weightGrams: 14600, greenNest: true, selfBred: true, labelSource: 'system', listed: false },
  w7: { name: '柴渣虫', gameId: 3436, nature: '平和', body: '大块头', voice: '婉转声', heightCm: 36, weightGrams: 16200, greenNest: true, selfBred: false, labelSource: 'manual', listed: false },
  w8: { name: '布是石', gameId: 3103, nature: '固执', body: '大块头', voice: '粗嗓门', heightCm: 42, weightGrams: 18500, greenNest: false, selfBred: true, labelSource: 'manual', listed: false },
};

const ACTIVE_IDS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
const WAREHOUSE_IDS = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8'];
const ACTIVE_PRICES: Record<string, number> = { s1: 45, s2: 60, s3: 30, s4: 88, s5: 52, s6: 28, s7: 20, s8: 120 };
const WAREHOUSE_LAST: Record<string, number> = { w1: 55, w3: 42, w5: 38, w8: 60 };

function fixture(): { eggs: WorkflowEgg[]; data: MarketData } {
  const eggs: WorkflowEgg[] = [
    ...ACTIVE_IDS.map((id) => makeEgg(id, SPECS[id])),
    makeEgg('o1', SPECS.o1),
    ...WAREHOUSE_IDS.map((id) => makeEgg(id, SPECS[id])),
    // 不可卖 / 待标注 / 父母不全 / 缺奖牌：只在蛋仓处理，不得进入备货或在售。
    makeEgg('bad-unlabeled', { ...SPECS.w2, labelSource: 'unknown' }),
    makeEgg('bad-noparents', { ...SPECS.w2, labelSource: 'manual' }),
    makeEgg('bad-nomedal', { ...SPECS.w2, voice: 'unknown' }),
    makeEgg('bad-shiny', { ...SPECS.w2, listed: false }),
    makeEgg('other-egg', { ...SPECS.s1, accounts: OTHER }),
  ];
  // 父母不全的那颗把 parents 去掉（makeEgg 只给完整标注补父母）。
  const noParents = eggs.find((egg) => egg.id === 'bad-noparents');
  if (noParents) delete noParents.parents;
  const shiny = eggs.find((egg) => egg.id === 'bad-shiny');
  if (shiny) shiny.kind = 'shiny';
  const other = eggs.find((egg) => egg.id === 'other-egg');
  if (other) {
    other.accountId = OTHER;
    other.gameAccountKey = 'uid:2002';
    other.accountName = '乙';
  }

  const prices: MarketData['prices'] = {};
  ACTIVE_IDS.forEach((id, index) => {
    prices[id] = { price: ACTIVE_PRICES[id], at: T + (ACTIVE_IDS.length - index) * 10 };
  });
  prices.o1 = { price: 65, at: T + 100 };
  // 备货里「有过定价」的蛋：价仍留档（未 listed，不算在售）。
  Object.entries(WAREHOUSE_LAST).forEach(([id, price], index) => {
    prices[id] = { price, at: T + index };
  });

  const orders: MarketOrder[] = [{
    id: 'o-1',
    listingId: 'l-o1',
    eggId: 'o1',
    sellerAccountId: ME,
    buyerAccountId: OTHER,
    price: 65,
    status: 'placed',
    createdAt: T + 101,
  }];
  return { eggs, data: { ...emptyMarketData(), prices, orders } };
}

const presetFirstRunSeen = () => {
  for (const segment of TOUR_SEGMENT_ORDER) {
    window.localStorage.setItem(`roco.tourSeen.${segment}`, TOUR_VERSION);
  }
  if (CHANGELOG[0]) window.localStorage.setItem('roco.changelogSeen', CHANGELOG[0].id);
};

function resetTo(state: 's0' | 's1') {
  if (state === 's0') {
    holder.state = { ...emptyEggWorkflow(), eggs: [] };
    marketStore.set(emptyMarketData());
  } else {
    const { eggs, data } = fixture();
    holder.state = { ...emptyEggWorkflow(), eggs };
    marketStore.set(data);
  }
  holder.version += 1;
  holder.mutate.mockReset();
  holder.mutate.mockImplementation(async (action: { type?: string; id?: string; listed?: boolean }) => {
    if (action?.type === 'list' && action.id) {
      const egg = holder.state.eggs.find((item) => item.id === action.id);
      if (egg) egg.listed = action.listed === true;
      holder.version += 1;
    }
    return undefined;
  });
}

/** 整份 App → 换蛋 → 货架。 */
async function openShelf(): Promise<void> {
  presetFirstRunSeen();
  window.localStorage.setItem('roco.lastTab', 'swap');
  render(<App />);
  // 首次进入会冷加载换蛋页懒加载块，Windows/CI 上可能超过 findBy 默认的 1s。
  fireEvent.click(await screen.findByTestId('egg-hub-entry-shelf', {}, { timeout: 5000 }));
  await screen.findByTestId('shelf-sub-tabs');
}

async function openWarehouse(): Promise<void> {
  await openShelf();
  fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
  await screen.findByTestId('warehouse-tools');
}

const cardIds = () =>
  [...document.querySelectorAll('[data-testid^="onsale-card-"]')].map((el) => el.getAttribute('data-egg-id'));

const warehouseIds = () =>
  [...document.querySelectorAll('[data-testid^="warehouse-row-"]')].map((el) => el.getAttribute('data-egg-id'));

beforeEach(() => {
  window.localStorage.clear();
  resetTo('s1');
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  marketStore.set(emptyMarketData());
});

describe('货架与备货仓库 v4 · 页面级（整份 App）', () => {
  test('AC-V4-S0a/S0b：S0 在售/备货空态文案、去备货上架、全选上架禁用、去蛋仓', async () => {
    resetTo('s0');
    await openShelf();

    expect(screen.getByTestId('shelf-sub-tabs')).toHaveTextContent('在售货架0');
    expect(screen.getByTestId('shelf-sub-tabs')).toHaveTextContent('备货仓库0');
    expect(screen.queryByTestId('onsale-list')).toBeNull();
    expect(screen.getByTestId('shelf-empty')).toHaveTextContent('在售货架是空的');
    expect(screen.getByTestId('shelf-empty')).toHaveTextContent('备货仓库有 0 颗可卖，填好价格即可上架。');

    fireEvent.click(screen.getByTestId('shelf-empty-go-warehouse'));
    expect(screen.getByTestId('shelf-tab-warehouse')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('warehouse-empty')).toHaveTextContent('备货仓库是空的');
    expect(screen.getByTestId('warehouse-empty')).toHaveTextContent('新标注好、可卖的蛋会出现在这里；待标注的蛋先在蛋仓处理。');
    expect(screen.getByTestId('warehouse-all-list')).toBeDisabled();
    expect(screen.getByTestId('warehouse-unsellable-note')).toHaveTextContent('待标注、父母不全或缺奖牌的蛋不在这里，统一在蛋仓处理。');
    expect(screen.getByTestId('warehouse-go-stock')).toHaveTextContent('去蛋仓');

    fireEvent.click(screen.getByTestId('warehouse-empty-go-stock'));
    expect(await screen.findByTestId('egg-store-page')).toBeInTheDocument();
  });

  test('AC-V4-S1/01/02/03/04/R1/R4/R7：在售 8 卡、无在售 pill、标签/放心买位置、双动作不误开弹窗、已下单提示、四项主导航不变', async () => {
    await openShelf();

    // 四项主导航 & 五项换蛋子导航保留
    for (const label of ['首页', '看板', '收集', '换蛋']) {
      expect(within(screen.getByRole('tablist', { name: '主导航' })).getByRole('button', { name: label })).toBeInTheDocument();
    }
    const hubNav = screen.getByTestId('egg-hub-nav');
    expect(within(hubNav).getByTestId('egg-hub-tab-mine')).toHaveTextContent('计划收集');
    expect(within(hubNav).getByTestId('egg-hub-tab-market')).toHaveTextContent('集市');
    expect(within(hubNav).getByTestId('egg-hub-entry-stock')).toHaveTextContent('蛋仓');
    expect(within(hubNav).getByTestId('egg-hub-entry-shelf')).toHaveTextContent('货架');
    expect(within(hubNav).getByTestId('egg-hub-entry-orders')).toHaveTextContent('订单');

    const tabs = screen.getByTestId('shelf-sub-tabs');
    expect(tabs).toHaveTextContent('在售货架8');
    expect(tabs).toHaveTextContent('备货仓库8');
    expect(screen.getByTestId('shelf-tab-onsale')).toHaveAttribute('aria-selected', 'true');

    const list = screen.getByTestId('onsale-list');
    const cards = [...list.querySelectorAll('[data-testid^="onsale-card-"]')];
    expect(cards).toHaveLength(8);
    expect(cardIds()).toEqual(ACTIVE_IDS);
    for (const card of cards) {
      expect(card.className).toContain('sv4-listing-card');
      expect(card).toHaveAttribute('role', 'listitem');
    }
    // 无「在售」pill / onsale-status-*
    expect(list.querySelector('[data-testid^="onsale-status"]')).toBeNull();
    expect(list.textContent).not.toContain('在售');
    expect(screen.queryByTestId('onsale-status-s1')).toBeNull();
    // 价格只留售价
    expect(screen.getByTestId('onsale-price-s1')).toHaveTextContent('45 分');
    expect(screen.getByTestId('onsale-price-s8')).toHaveTextContent('120 分');

    // s1：绿窝/自产在标题行右端（onsale-badges），放心买在下一行右端（不在 badges 里）
    const badges1 = screen.getByTestId('onsale-badges-s1');
    expect(badges1).toHaveTextContent('绿窝');
    expect(badges1).toHaveTextContent('自产');
    expect(within(badges1).queryByTestId('onsale-trust-s1')).toBeNull();
    expect(screen.getByTestId('onsale-trust-s1')).toHaveTextContent('放心买');
    // s7：无绿窝/自产时放心买在右上第一行 badges 内
    const badges7 = screen.getByTestId('onsale-badges-s7');
    expect(within(badges7).getByTestId('onsale-trust-s7')).toHaveTextContent('放心买');
    // manual 蛋在在售卡没有放心买
    expect(screen.queryByTestId('onsale-trust-s2')).toBeNull();
    expect(screen.queryByTestId('onsale-trust-s3')).toBeNull();
    // 特征与高重
    expect(screen.getByTestId('onsale-traits-s1')).toHaveTextContent('固执');
    expect(screen.getByTestId('onsale-traits-s1')).toHaveTextContent('大块头');
    expect(screen.getByTestId('onsale-traits-s1')).toHaveTextContent('婉转声');
    expect(screen.getByTestId('onsale-measure-s1')).toHaveTextContent('高 0.430m · 重 18.800kg');

    // 已下单蛋不进在售卡，只留提示条 + 去订单
    expect(screen.queryByTestId('onsale-card-o1')).toBeNull();
    expect(screen.getByTestId('shelf-ordered-notice')).toHaveTextContent('1 颗已被下单，不在在售货架；去订单页处理');
    expect(screen.getByTestId('shelf-ordered-go')).toHaveTextContent('去订单');

    // 每张在售卡两个按钮；点改价不误开蛋详情
    const card1 = screen.getByTestId('onsale-card-s1');
    expect(within(card1).getByTestId('onsale-edit-s1')).toHaveTextContent('改价');
    expect(within(card1).getByTestId('onsale-delist-s1')).toHaveTextContent('下架');
    fireEvent.click(screen.getByTestId('onsale-edit-s1'));
    expect(screen.getByTestId('price-sheet-title')).toHaveTextContent('改价 · 布是石');
    expect(screen.queryByTestId('egg-detail')).toBeNull();
    fireEvent.click(screen.getByTestId('price-cancel'));

    // 点下架直接执行，不误开蛋详情
    fireEvent.click(screen.getByTestId('onsale-delist-s3'));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已下架，可在备货仓库重新上架'));
    expect(screen.queryByTestId('egg-detail')).toBeNull();
    expect(screen.getByTestId('shelf-tab-warehouse')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('warehouse-row-s3')).toHaveTextContent('上次定价 30 分');
  });

  test('AC-V4-S1b/13/14/16/R5/R6：备货 8 行、工具条顺序与页尾、筛选/搜索命中、全选上架只上命中项并清空', async () => {
    await openWarehouse();

    expect(screen.getByTestId('shelf-tab-warehouse')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('shelf-tab-warehouse')).toHaveTextContent('备货仓库8');
    expect(warehouseIds()).toEqual(WAREHOUSE_IDS);
    const rows = [...screen.getByTestId('warehouse-list').querySelectorAll('[data-testid^="warehouse-row-"]')];
    expect(rows).toHaveLength(8);
    for (const row of rows) {
      const id = row.getAttribute('data-egg-id')!;
      const rowEl = row as HTMLElement;
      expect(within(rowEl).getByTestId(`warehouse-check-${id}`)).toBeInTheDocument();
      expect(within(rowEl).getByTestId(`warehouse-list-${id}`)).toHaveTextContent('上架');
    }
    // 统一勾选按钮：每个独立 checkbox；行内放心买仅 system；上次定价仅有过定价的蛋
    expect(screen.getByTestId('warehouse-trust-w1')).toHaveTextContent('放心买');
    expect(screen.queryByTestId('warehouse-trust-w2')).toBeNull();
    expect(screen.getByTestId('warehouse-trust-w3')).toHaveTextContent('放心买');
    expect(screen.queryByTestId('warehouse-trust-w4')).toBeNull();
    expect(screen.getByTestId('warehouse-lastprice-w1')).toHaveTextContent('上次定价 55 分');
    expect(screen.getByTestId('warehouse-lastprice-w3')).toHaveTextContent('上次定价 42 分');
    expect(screen.getByTestId('warehouse-lastprice-w5')).toHaveTextContent('上次定价 38 分');
    expect(screen.getByTestId('warehouse-lastprice-w8')).toHaveTextContent('上次定价 60 分');
    expect(screen.queryByTestId('warehouse-lastprice-w2')).toBeNull();
    expect(screen.queryByTestId('warehouse-lastprice-w4')).toBeNull();

    // 工具条从左到右：全选上架（搜索框前）→ 搜索框 → 全部/绿窝/自产
    const tools = screen.getByTestId('warehouse-tools');
    const children = [...tools.children].map((el) => el.getAttribute('data-testid'));
    expect(children).toEqual(['warehouse-all-list', 'warehouse-search-box', 'warehouse-filters']);
    expect(screen.getByTestId('warehouse-all-list')).toHaveTextContent('全选上架');
    expect(screen.getByTestId('warehouse-all-list')).toBeEnabled();
    expect(within(tools).getByTestId('warehouse-search')).toHaveAttribute('placeholder', '搜索蛋名 / 性格 / 体型');
    for (const [id, label] of [['warehouse-filter-all', '全部'], ['warehouse-filter-green', '绿窝'], ['warehouse-filter-self', '自产']] as const) {
      expect(screen.getByTestId(id)).toHaveTextContent(label);
      expect(screen.getByTestId(id)).toHaveAttribute('aria-pressed', id === 'warehouse-filter-all' ? 'true' : 'false');
    }
    expect(screen.getByTestId('warehouse-unsellable-note')).toHaveTextContent('待标注、父母不全或缺奖牌的蛋不在这里，统一在蛋仓处理。');
    expect(screen.getByTestId('warehouse-go-stock')).toHaveTextContent('去蛋仓');
    // 不可卖 / 待标注 / 父母不全 / 缺奖牌 / 别人的蛋都不在备货
    for (const bad of ['bad-unlabeled', 'bad-noparents', 'bad-nomedal', 'bad-shiny', 'other-egg']) {
      expect(screen.queryByTestId(`warehouse-row-${bad}`)).toBeNull();
    }

    // 搜索「小不点」命中 3/8（w2/w5/w6）
    const search = screen.getByTestId('warehouse-search');
    fireEvent.change(search, { target: { value: '小不点' } });
    expect(screen.getByTestId('warehouse-hit-count')).toHaveTextContent('命中 3 / 8 颗');
    expect(warehouseIds()).toEqual(['w2', 'w5', 'w6']);

    // 先手选未命中的 w1：已被搜索清掉；再手动勾 w2，随后全选上架替换旧选择
    fireEvent.click(screen.getByTestId('warehouse-check-w2'));
    expect(screen.getByTestId('warehouse-check-w2')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('warehouse-all-list'));
    const sheet = screen.getByTestId('price-sheet');
    expect(sheet).toBeInTheDocument();
    expect(screen.getByTestId('price-sheet-title')).toHaveTextContent('批量上架 3 颗');
    expect(screen.getByTestId('price-sheet-sub')).toHaveTextContent('填统一售价后上架');
    expect(screen.getByTestId('price-sheet-summary')).toHaveTextContent('3 颗待上架');
    expect(screen.getByTestId('price-sheet-summary')).toHaveTextContent('火豆丁、可立鸡、可爱猿');
    expect(screen.getByTestId('price-input')).toHaveValue(null);
    expect(screen.getByTestId('price-sheet-summary')).not.toHaveTextContent('查看详情');
    expect(screen.queryByText('查看详情')).toBeNull();

    // 取消后：搜索词 / 筛选 / 命中项勾选保留
    fireEvent.click(screen.getByTestId('price-cancel'));
    expect(screen.queryByTestId('price-sheet')).toBeNull();
    expect(screen.getByTestId('warehouse-search')).toHaveValue('小不点');
    expect(warehouseIds()).toEqual(['w2', 'w5', 'w6']);
    for (const id of ['w2', 'w5', 'w6']) {
      expect(screen.getByTestId(`warehouse-check-${id}`)).toHaveAttribute('aria-checked', 'true');
    }
    expect(screen.getByTestId('warehouse-batch-count')).toHaveTextContent('已选 3 颗');

    // 校验：空 / 非正整数 / 超上限沿用现行口径
    fireEvent.click(screen.getByTestId('warehouse-all-list'));
    fireEvent.click(screen.getByTestId('price-confirm'));
    expect(screen.getByTestId('price-error')).toHaveTextContent('价格必须是 1~999 的整数');
    fireEvent.change(screen.getByTestId('price-input'), { target: { value: '0' } });
    fireEvent.click(screen.getByTestId('price-confirm'));
    expect(screen.getByTestId('price-error')).toHaveTextContent('价格必须是 1~999 的整数');
    fireEvent.change(screen.getByTestId('price-input'), { target: { value: '1000' } });
    fireEvent.click(screen.getByTestId('price-confirm'));
    expect(screen.getByTestId('price-error')).toHaveTextContent('价格必须是 1~999 的整数');
    // 快捷价
    fireEvent.click(screen.getByTestId('price-quick-45'));
    expect(screen.getByTestId('price-input')).toHaveValue(45);
    fireEvent.click(screen.getByTestId('price-confirm'));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已上架 3 颗，售价 45 分'));
    expect(screen.queryByTestId('price-sheet')).toBeNull();
    // 在售 11 / 备货 5；完成后搜索/筛选/选择清空
    expect(screen.getByTestId('shelf-tab-onsale')).toHaveTextContent('在售货架11');
    expect(screen.getByTestId('shelf-tab-warehouse')).toHaveTextContent('备货仓库5');
    expect(screen.getByTestId('shelf-tab-onsale')).toHaveAttribute('aria-selected', 'true');
    expect(cardIds()).toEqual([...ACTIVE_IDS, 'w2', 'w5', 'w6']);
    expect(screen.queryByTestId('warehouse-batch-bar')).toBeNull();

    fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
    expect(warehouseIds()).toEqual(['w1', 'w3', 'w4', 'w7', 'w8']);
    expect(screen.getByTestId('warehouse-search')).toHaveValue('');
    expect(screen.getByTestId('warehouse-filter-all')).toHaveAttribute('aria-pressed', 'true');
    // 未命中项 w1 仍在备货、未改价
    expect(screen.queryByTestId('onsale-card-w1')).toBeNull();
    expect(screen.queryByTestId('onsale-price-w1')).toBeNull();

    // 第二个等价场景（回到初始 8/8 夹具）：筛选绿窝 4 → 全选 → 66 → 在售 12 / 备货 4
    cleanup();
    resetTo('s1');
    await openWarehouse();
    fireEvent.click(screen.getByTestId('warehouse-filter-green'));
    expect(screen.getByTestId('warehouse-hit-count')).toHaveTextContent('命中 4 / 8 颗');
    expect(warehouseIds()).toEqual(['w1', 'w4', 'w6', 'w7']);
    fireEvent.click(screen.getByTestId('warehouse-all-list'));
    expect(screen.getByTestId('price-sheet-title')).toHaveTextContent('批量上架 4 颗');
    fireEvent.change(screen.getByTestId('price-input'), { target: { value: '66' } });
    fireEvent.click(screen.getByTestId('price-confirm'));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已上架 4 颗，售价 66 分'));
    expect(screen.getByTestId('shelf-tab-onsale')).toHaveTextContent('在售货架12');
    expect(screen.getByTestId('shelf-tab-warehouse')).toHaveTextContent('备货仓库4');
    fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
    expect(warehouseIds()).toEqual(['w2', 'w3', 'w5', 'w8']);
  });

  test('AC-V4-12/15：备货行不误开弹窗；搜索无命中全选禁用；手动多选/不跨筛选带隐藏项/取消保持；单颗上架预填', async () => {
    await openWarehouse();

    // 备货行点击只切换勾选，不打开蛋详情
    fireEvent.click(screen.getByTestId('warehouse-row-w2'));
    expect(screen.queryByTestId('egg-detail')).toBeNull();
    expect(screen.getByTestId('warehouse-check-w2')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('warehouse-batch-bar')).toHaveTextContent('已选 1 颗');
    expect(screen.getByTestId('warehouse-batch-button')).toHaveTextContent('批量上架');

    // 切筛选：隐藏项 w2（非绿窝）不得被带进选择
    fireEvent.click(screen.getByTestId('warehouse-filter-green'));
    expect(screen.queryByTestId('warehouse-batch-bar')).toBeNull();
    expect(screen.queryByTestId('warehouse-check-w2')).toBeNull();
    fireEvent.click(screen.getByTestId('warehouse-filter-all'));
    expect(screen.getByTestId('warehouse-check-w2')).toHaveAttribute('aria-checked', 'false');

    // 手动多选 2 颗 → 批量栏 / 批量浮层只列所选
    fireEvent.click(screen.getByTestId('warehouse-check-w1'));
    fireEvent.click(screen.getByTestId('warehouse-check-w3'));
    expect(screen.getByTestId('warehouse-batch-count')).toHaveTextContent('已选 2 颗');
    expect(screen.getByTestId('warehouse-batch-bar')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('warehouse-batch-button'));
    expect(screen.getByTestId('price-sheet-title')).toHaveTextContent('批量上架 2 颗');
    expect(screen.getByTestId('price-sheet-summary')).toHaveTextContent('2 颗待上架');
    fireEvent.click(screen.getByTestId('price-cancel'));
    // 取消后状态保持
    expect(screen.getByTestId('warehouse-check-w1')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('warehouse-check-w3')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('warehouse-batch-count')).toHaveTextContent('已选 2 颗');
    // 取消选中直到空选，批量栏消失
    fireEvent.click(screen.getByTestId('warehouse-check-w1'));
    fireEvent.click(screen.getByTestId('warehouse-check-w3'));
    expect(screen.queryByTestId('warehouse-batch-bar')).toBeNull();

    // 单颗上架：w1 有上次定价 → 预填 55 + 提示；取消不改
    fireEvent.click(screen.getByTestId('warehouse-list-w1'));
    expect(screen.getByTestId('price-sheet-title')).toHaveTextContent('上架到货架');
    expect(screen.getByTestId('price-sheet-sub')).toHaveTextContent('填好售价后买家可见');
    expect(screen.getByTestId('price-sheet-summary')).toHaveTextContent('布是石');
    expect(screen.getByTestId('price-last-hint')).toHaveTextContent('上次定价 55 分，已预填');
    expect(screen.getByTestId('price-input')).toHaveValue(55);
    expect(screen.getByTestId('price-confirm')).toHaveTextContent('确认上架');
    fireEvent.click(screen.getByTestId('price-cancel'));
    expect(warehouseIds()).toContain('w1');
    // w2 无上次定价 → 输入为空
    fireEvent.click(screen.getByTestId('warehouse-list-w2'));
    expect(screen.getByTestId('price-input')).toHaveValue(null);
    expect(screen.queryByTestId('price-last-hint')).toBeNull();
    fireEvent.change(screen.getByTestId('price-input'), { target: { value: '50' } });
    fireEvent.click(screen.getByTestId('price-confirm'));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已上架：1 颗，售价 50 分'));
    expect(screen.getByTestId('shelf-tab-onsale')).toHaveTextContent('在售货架9');
    expect(screen.getByTestId('shelf-tab-warehouse')).toHaveTextContent('备货仓库7');
    expect(screen.getByTestId('onsale-card-w2')).toBeInTheDocument();

    // 搜索无命中：全选上架 disabled、不能提交；清空筛选恢复
    fireEvent.click(screen.getByTestId('shelf-tab-warehouse'));
    fireEvent.change(screen.getByTestId('warehouse-search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('warehouse-no-match')).toHaveTextContent('没有符合条件的备货');
    expect(screen.getByTestId('warehouse-all-list')).toBeDisabled();
    fireEvent.click(screen.getByTestId('warehouse-all-list'));
    expect(screen.queryByTestId('price-sheet')).toBeNull();
    fireEvent.click(screen.getByTestId('warehouse-clear-filters'));
    expect(screen.getByTestId('warehouse-search')).toHaveValue('');
    expect(screen.getByTestId('warehouse-all-list')).toBeEnabled();
  });

  test('AC-V4-05/06/07/08/09/R2/R3/R4：整卡打开居中 dialog、底层同节点列表仍在、只读无编辑、仅 X/改价/下架、X/遮罩/Esc 三路关闭', async () => {
    await openShelf();
    const listBefore = screen.getByTestId('onsale-list');
    const cardsBefore = listBefore.querySelectorAll('[data-testid^="onsale-card-"]').length;
    expect(cardsBefore).toBe(8);

    fireEvent.click(screen.getByTestId('onsale-name-s1'));
    const dialog = screen.getByTestId('egg-detail');
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)).toHaveTextContent('蛋详情');
    expect(dialog.className).toContain('sv4-detail-dialog');
    expect(dialog).toHaveAttribute('tabindex', '-1');
    // 不是整页：底层列表仍是同一 DOM 节点、8 张卡仍在；没有整页详情/返回箭头
    expect(screen.getByTestId('onsale-list')).toBe(listBefore);
    expect(listBefore.querySelectorAll('[data-testid^="onsale-card-"]')).toHaveLength(8);
    expect(document.querySelector('.detail-page')).toBeNull();
    expect(document.querySelector('[data-testid="detail-back"]')).toBeNull();
    expect(screen.queryByTestId('detail-back')).toBeNull();
    expect(screen.queryByText('查看详情')).toBeNull();
    // 遮罩、标题、只读胶囊、关闭
    expect(screen.getByTestId('egg-detail-mask')).toBeInTheDocument();
    expect(screen.getByTestId('detail-backdrop')).toHaveAttribute('aria-label', '关闭弹层');
    expect(screen.getByTestId('detail-title')).toHaveTextContent('蛋详情');
    expect(screen.getByTestId('detail-readonly')).toHaveTextContent('已标注，信息只读');
    const close = screen.getByTestId('detail-close');
    expect(close).toHaveAttribute('aria-label', '关闭');
    expect(close).toHaveTextContent('×');
    // 正文只读信息
    expect(screen.getByTestId('detail-hero')).toBeInTheDocument();
    expect(screen.getByTestId('detail-mini-card')).toBeInTheDocument();
    expect(screen.getByTestId('detail-name')).toHaveTextContent('布是石');
    expect(screen.getByTestId('detail-facts')).toHaveTextContent('身高');
    expect(screen.getByTestId('detail-facts')).toHaveTextContent('0.430 m');
    expect(screen.getByTestId('detail-facts')).toHaveTextContent('体重');
    expect(screen.getByTestId('detail-facts')).toHaveTextContent('18.800 kg');
    expect(screen.getByTestId('detail-facts')).toHaveTextContent('声音');
    expect(screen.getByTestId('detail-facts')).toHaveTextContent('婉转声');
    expect(screen.getByTestId('detail-obtained')).toHaveTextContent('2026-12-19 21:08');
    expect(screen.getByTestId('detail-label-source')).toHaveTextContent('系统标注');
    expect(screen.getByTestId('detail-price')).toHaveTextContent('45 分');
    expect(screen.getByTestId('detail-trust')).toHaveTextContent('放心买');
    expect(screen.getByTestId('detail-trust-note')).toHaveTextContent('放心买：系统全程追踪记录，性格资质不会出错。');
    expect(screen.getByTestId('detail-parents')).toHaveTextContent('亲本信息');
    expect(screen.getByTestId('detail-parents').querySelectorAll('.sv4-dt-parent')).toHaveLength(2);
    // 无输入控件 / 无编辑标注亲本入口
    expect(dialog.querySelectorAll('input, textarea, select, [contenteditable="true"]')).toHaveLength(0);
    const text = dialog.textContent ?? '';
    for (const forbidden of ['选择亲本', '更换亲本', '标注此蛋', '保存标注', '批量标注同类蛋', '查看详情']) {
      expect(text).not.toContain(forbidden);
    }
    expect(text).not.toContain('编辑');
    // 整层按钮只有 X + 改价 + 下架
    const buttons = [...dialog.querySelectorAll('button')].map((el) => el.textContent?.trim());
    expect(buttons).toEqual(['×', '改价', '下架']);
    expect(within(dialog).getByTestId('detail-edit')).toHaveTextContent('改价');
    expect(within(dialog).getByTestId('detail-delist')).toHaveTextContent('下架');
    // 底部动作栏在面板内、正文区独立滚动
    expect(within(dialog).getByTestId('detail-actions')).toBeInTheDocument();
    const scroll = within(dialog).getByTestId('detail-scroll');
    expect(scroll.className).toContain('sv4-dt-scroll');
    expect(dialog.contains(screen.getByTestId('detail-actions'))).toBe(true);

    // 关闭 X
    fireEvent.click(close);
    expect(screen.queryByTestId('egg-detail')).toBeNull();
    expect(screen.getByTestId('onsale-list')).toBe(listBefore);

    // manual 蛋：无放心买 / 无说明
    fireEvent.click(screen.getByTestId('onsale-card-s2'));
    expect(screen.getByTestId('detail-label-source')).toHaveTextContent('手动标注');
    expect(screen.queryByTestId('detail-trust')).toBeNull();
    expect(screen.queryByTestId('detail-trust-note')).toBeNull();
    expect(screen.getByTestId('egg-detail').textContent).not.toContain('放心买');

    // 遮罩关闭
    fireEvent.click(screen.getByTestId('detail-backdrop'));
    expect(screen.queryByTestId('egg-detail')).toBeNull();
    expect(screen.getByTestId('onsale-list')).toBe(listBefore);

    // Esc 关闭
    fireEvent.click(screen.getByTestId('onsale-card-s1'));
    expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('egg-detail')).toBeNull();
    expect(screen.getByTestId('onsale-list')).toBe(listBefore);
    expect(listBefore.querySelectorAll('[data-testid^="onsale-card-"]')).toHaveLength(8);
  });

  test('AC-V4-10/R2/R3：弹窗内改价 → 现有浮层预填/快捷价/校验；Esc 先关浮层；保存后弹窗保持且弹窗与卡价同步', async () => {
    await openShelf();
    fireEvent.click(screen.getByTestId('onsale-card-s1'));
    fireEvent.click(screen.getByTestId('detail-edit'));

    // 改价浮层（既有语义：标题/正在售卖/预填/快捷价/整数校验/无查看详情）
    expect(screen.getByTestId('price-sheet')).toBeInTheDocument();
    expect(screen.getByTestId('price-sheet-title')).toHaveTextContent('改价 · 布是石');
    expect(screen.getByTestId('price-sheet-sub')).toHaveTextContent('正在售卖 45 分');
    expect(screen.getByTestId('price-input')).toHaveValue(45);
    for (const quick of ['30', '45', '60', '65']) {
      expect(screen.getByTestId(`price-quick-${quick}`)).toHaveTextContent(quick);
    }
    expect(screen.getByTestId('price-sheet').textContent).not.toContain('查看详情');
    expect(screen.queryByText('查看详情')).toBeNull();
    // 弹窗仍在浮层上方
    expect(screen.getByTestId('egg-detail')).toBeInTheDocument();

    // Esc 先关浮层，不越级关弹窗
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('price-sheet')).toBeNull();
    expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
    expect(screen.getByTestId('detail-price')).toHaveTextContent('45 分');

    // 取消不改价，弹窗保持
    fireEvent.click(screen.getByTestId('detail-edit'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('price-sheet')).toBeNull();
    expect(screen.getByTestId('detail-price')).toHaveTextContent('45 分');

    fireEvent.click(screen.getByTestId('detail-edit'));
    fireEvent.click(screen.getByTestId('price-cancel'));
    expect(screen.queryByTestId('price-sheet')).toBeNull();
    expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
    expect(screen.getByTestId('detail-price')).toHaveTextContent('45 分');

    // 校验：空 / 非正整数
    fireEvent.click(screen.getByTestId('detail-edit'));
    fireEvent.change(screen.getByTestId('price-input'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('price-confirm'));
    expect(screen.getByTestId('price-error')).toHaveTextContent('价格必须是 1~999 的整数');
    fireEvent.change(screen.getByTestId('price-input'), { target: { value: '1.5' } });
    fireEvent.click(screen.getByTestId('price-confirm'));
    expect(screen.getByTestId('price-error')).toHaveTextContent('价格必须是 1~999 的整数');
    expect(screen.getByTestId('detail-price')).toHaveTextContent('45 分');

    // 保存 48：浮层关闭、弹窗保持、弹窗售价与背后卡价同步、toast
    fireEvent.change(screen.getByTestId('price-input'), { target: { value: '48' } });
    fireEvent.click(screen.getByTestId('price-confirm'));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已改价为 48 分'));
    expect(screen.queryByTestId('price-sheet')).toBeNull();
    expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
    expect(screen.getByTestId('detail-price')).toHaveTextContent('48 分');
    expect(screen.getByTestId('onsale-price-s1')).toHaveTextContent('48 分');

    // 关弹窗后卡价仍是 48
    fireEvent.click(screen.getByTestId('detail-close'));
    expect(screen.queryByTestId('egg-detail')).toBeNull();
    expect(screen.getByTestId('onsale-price-s1')).toHaveTextContent('48 分');

    // 快捷价 60 也可用
    fireEvent.click(screen.getByTestId('onsale-edit-s1'));
    fireEvent.click(screen.getByTestId('price-quick-60'));
    expect(screen.getByTestId('price-input')).toHaveValue(60);
    fireEvent.click(screen.getByTestId('price-confirm'));
    await waitFor(() => expect(screen.getByTestId('onsale-price-s1')).toHaveTextContent('60 分'));
  });

  test('AC-V4-11/16/R4：弹窗内下架 → 关弹窗回备货、计数 −1/+1、首行上次定价、toast；重新上架回到在售且标签/来源保留', async () => {
    await openShelf();
    fireEvent.click(screen.getByTestId('onsale-card-s1'));
    expect(screen.getByTestId('egg-detail')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('detail-delist'));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已下架，可在备货仓库重新上架'));
    expect(screen.queryByTestId('egg-detail')).toBeNull();
    expect(screen.getByTestId('shelf-tab-warehouse')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('shelf-tab-onsale')).toHaveTextContent('在售货架7');
    expect(screen.getByTestId('shelf-tab-warehouse')).toHaveTextContent('备货仓库9');
    expect(screen.queryByTestId('onsale-card-s1')).toBeNull();
    expect(warehouseIds()[0]).toBe('s1');
    expect(screen.getByTestId('warehouse-row-s1')).toHaveTextContent('上次定价 45 分');
    expect(screen.getByTestId('warehouse-trust-s1')).toHaveTextContent('放心买');

    // 从备货单颗上架：预填上次定价；标签/来源保留
    fireEvent.click(screen.getByTestId('warehouse-list-s1'));
    expect(screen.getByTestId('price-input')).toHaveValue(45);
    expect(screen.getByTestId('price-last-hint')).toHaveTextContent('上次定价 45 分，已预填');
    fireEvent.change(screen.getByTestId('price-input'), { target: { value: '46' } });
    fireEvent.click(screen.getByTestId('price-confirm'));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已上架：1 颗，售价 46 分'));
    expect(screen.getByTestId('shelf-tab-onsale')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('shelf-tab-onsale')).toHaveTextContent('在售货架8');
    expect(screen.getByTestId('shelf-tab-warehouse')).toHaveTextContent('备货仓库8');
    const card1 = screen.getByTestId('onsale-card-s1');
    expect(card1).toHaveAttribute('data-label-source', 'system');
    expect(screen.getByTestId('onsale-price-s1')).toHaveTextContent('46 分');
    expect(within(card1).getByTestId('onsale-trust-s1')).toHaveTextContent('放心买');
    expect(within(card1).getByTestId('onsale-badges-s1')).toHaveTextContent('绿窝');
    expect(within(card1).getByTestId('onsale-badges-s1')).toHaveTextContent('自产');

    // 重新打开弹窗：来源仍是系统标注，放心买仍在
    fireEvent.click(card1);
    expect(screen.getByTestId('detail-label-source')).toHaveTextContent('系统标注');
    expect(screen.getByTestId('detail-trust')).toHaveTextContent('放心买');
    expect(screen.getByTestId('detail-price')).toHaveTextContent('46 分');
  });
});
