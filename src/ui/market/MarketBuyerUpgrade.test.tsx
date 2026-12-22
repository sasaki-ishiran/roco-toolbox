import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fetchSellerProfile, type MarketListing, type SellerProfile } from '../../api/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { MarketBuyerP1, type MarketBuyerActions } from './MarketBuyerP1';
import {
  buyerFilterCount,
  emptyBuyerFilters,
  hasActiveBuyerFilters,
  matchesBuyerFilters,
  type BuyerRow,
} from './marketBuyerModel';
import { setMarketIntent, takeMarketIntent } from './marketIntent';
import type { MarketData } from './marketModel';
import { marketP1Fixture, P1_ME, P1_NOW } from './marketP1Fixture';
import { serverMarketData } from './marketServerModel';
import { readDeliveryDraft, type DeliveryDraft } from './marketUpgradeModel';

/**
 * 换蛋集市升级夜间批 · 买方 P1（T-20261223-01）。
 *
 * 只渲染真实 MarketBuyerP1 + 真实 marketUpgradeModel / marketServerModel / marketBuyerModel；
 * `actions` 用 vi.fn，`fetchSellerProfile` mock 掉。覆盖：免费送/领、交付信息卡校验与草稿、
 * S0 信任/成交参考、挂单说明、卖家名片匿名评价、species intent。
 */

vi.mock('../../api/market', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/market')>();
  return {
    ...actual,
    fetchSellerProfile: vi.fn(),
  };
});

const DRAFT_KEY = 'roco.market.delivery.draft.v1';

const EMPTY_STATS = {
  completedCount: 0,
  ratedCount: 0,
  goodCount: 0,
  neutralCount: 0,
  badCount: 0,
  cancelledCount: 0,
  freeGivenCount: 0,
  goodRate: null as number | null,
};

function makeData(
  patch?: (listings: MarketListing[]) => void,
  points = { available: 100, settling: 0 },
): { data: MarketData; eggs: WorkflowEgg[] } {
  const fixture = marketP1Fixture(100);
  patch?.(fixture.listings);
  const data = serverMarketData(
    {
      listings: fixture.listings,
      orders: fixture.orders,
      points,
      ledger: fixture.ledger,
    },
    P1_ME,
  );
  return { data, eggs: fixture.eggs };
}

function renderBuyer(
  data: MarketData,
  eggs: WorkflowEgg[],
  overrides: Partial<{
    available: number | null;
    settling: number | null;
    actions: MarketBuyerActions;
  }> = {},
) {
  const actions: MarketBuyerActions = overrides.actions ?? {
    buy: vi.fn(async () => undefined),
    signIn: vi.fn(async () => undefined),
  };
  const view = render(
    <MarketBuyerP1
      data={data}
      eggs={eggs}
      me={P1_ME}
      now={P1_NOW}
      available={'available' in overrides ? overrides.available! : 100}
      settling={'settling' in overrides ? overrides.settling! : 0}
      signed={false}
      loggedIn
      busy={false}
      actions={actions}
    />,
  );
  return { actions, ...view };
}

const cardOf = (species: string): HTMLElement => {
  const node = document.querySelector(`[data-testid="compare-card"][data-species="${species}"]`);
  if (!(node instanceof HTMLElement)) throw new Error(`找不到比较卡 ${species}`);
  return node;
};

const cardSpecies = (): string[] =>
  [...document.querySelectorAll('[data-testid="compare-card"]')].map(
    (node) => node.getAttribute('data-species') ?? '',
  );

function openDetail(species: string): HTMLElement {
  fireEvent.click(cardOf(species));
  const dialog = screen.getByTestId('detail-dialog');
  expect(dialog).toHaveAttribute('data-mode', 'detail');
  return dialog;
}

const profileOf = (overrides: Partial<SellerProfile> = {}): SellerProfile => ({
  accountId: 'other-abu',
  name: '阿布的蛋铺',
  joinedAt: Date.parse('2026-06-15T12:00:00+08:00'),
  stats: {
    completedCount: 12,
    ratedCount: 3,
    goodCount: 2,
    neutralCount: 1,
    badCount: 0,
    cancelledCount: 0,
    freeGivenCount: 4,
    goodRate: 67,
  },
  status: { available: true, expiresAt: null, scheduleText: '20:00–23:00', updatedAt: 1 },
  activeListingCount: 5,
  recentRatings: [
    { rating: 'good', note: '送得很快', createdAt: Date.parse('2026-12-01T12:00:00+08:00') },
    { rating: 'neutral', note: '', createdAt: Date.parse('2026-11-20T12:00:00+08:00') },
  ],
  ...overrides,
});

beforeEach(() => {
  window.localStorage.clear();
  takeMarketIntent();
  vi.mocked(fetchSellerProfile).mockReset();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  takeMarketIntent();
});

describe('集市买方升级 · 免费挂单（AC-19）', () => {
  test('免费送：比较卡显示免费送、详情/确认显示免费领取，0 积分也不触发积分不足门槛', async () => {
    const { data, eggs } = makeData((listings) => {
      const b1 = listings.find((item) => item.eggKey === 'b1')!;
      b1.kind = 'free';
      b1.price = 0;
      b1.note = '今晚八点后家园送';
    }, { available: 0, settling: 0 });
    const { actions } = renderBuyer(data, eggs, { available: 0, settling: 0 });

    const stoneCard = cardOf('布是石');
    expect(within(stoneCard).getByTestId('compare-card-free')).toHaveTextContent('免费送');
    expect(stoneCard).toHaveTextContent('另有付费 55 分');
    expect(stoneCard.textContent ?? '').not.toContain('0 分起');
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('含免费送');
    expect(screen.getByTestId('market-result-summary').textContent ?? '').not.toContain('0–');

    const dialog = openDetail('布是石');
    expect(within(dialog).getByTestId('egg-info')).toHaveTextContent('免费送');
    expect(within(dialog).getByTestId('egg-info').textContent ?? '').not.toContain('0 分');
    expect(screen.queryByTestId('reason-insufficient')).toBeNull();
    expect(dialog.textContent ?? '').not.toContain('积分不足');
    expect(within(dialog).getByTestId('sib-b1')).toHaveTextContent('免费送');

    fireEvent.click(screen.getByTestId('detail-buy'));
    expect(screen.getByTestId('detail-dialog')).toHaveAttribute('data-mode', 'confirm');
    expect(within(screen.getByTestId('detail-dialog')).getByRole('heading', { name: '确认领取' })).toBeInTheDocument();
    const money = screen.getByTestId('confirm-money');
    expect(money).toHaveTextContent('免费领取');
    expect(money).toHaveTextContent('不扣积分');
    expect(money.textContent ?? '').not.toContain('售价');
    expect(money.textContent ?? '').not.toContain('买后余额');
    expect(screen.queryByTestId('reason-insufficient')).toBeNull();
    expect(screen.getByTestId('delivery-role')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('delivery-role'), { target: { value: ' 小布 ' } });
    fireEvent.click(screen.getByTestId('confirm-buy'));
    await waitFor(() => expect(actions.buy).toHaveBeenCalledTimes(1));
    expect(actions.buy).toHaveBeenCalledWith(expect.objectContaining({ id: 'b1' }), {
      buyerRole: '小布',
      buyerContact: '',
      buyerNote: '',
    });
    await waitFor(() => expect(screen.getByTestId('detail-dialog')).toHaveAttribute('data-mode', 'success'));
    const success = screen.getByTestId('success-view');
    expect(success).toHaveTextContent('领取成功');
    expect(success).toHaveTextContent('免费领取已提交');
    expect(success.textContent ?? '').not.toContain('已冻结');
    expect(success.textContent ?? '').not.toContain('0 分');
    expect(screen.queryByTestId('success-available')).toBeNull();
  });

  test('data.listings 找不到对应挂单（旧夹具/本地演示）按 points 处理，不崩', () => {
    const fixture = marketP1Fixture(100);
    const data: MarketData = {
      prices: fixture.prices,
      orders: [],
      ledger: [],
      points: fixture.points,
      serverMode: true,
    };
    renderBuyer(data, fixture.eggs, { available: 100, settling: 0 });
    const stoneCard = cardOf('布是石');
    expect(stoneCard).toHaveTextContent('45 分起');
    expect(stoneCard).not.toHaveTextContent('免费送');
    openDetail('布是石');
    expect(screen.getByTestId('detail-buy')).toHaveTextContent('购买 · 45 分');
    expect(screen.queryByTestId('egg-info-note')).toBeNull();
  });
});

describe('集市买方升级 · 交付信息卡（AC-07）', () => {
  test('空收蛋角色原位报错、超长报错，buy 不被调用且不扣分', async () => {
    const { data, eggs } = makeData();
    const { actions } = renderBuyer(data, eggs, { available: 100, settling: 0 });
    openDetail('布是石');
    fireEvent.click(screen.getByTestId('detail-buy'));
    expect(screen.getByTestId('detail-dialog')).toHaveAttribute('data-mode', 'confirm');

    const role = screen.getByTestId('delivery-role');
    expect(role).toHaveValue('');
    expect(role).toHaveAccessibleName(/收蛋角色/);

    fireEvent.click(screen.getByTestId('confirm-buy'));
    const roleError = await screen.findByTestId('delivery-role-error');
    expect(roleError).toHaveTextContent('请填写收蛋角色');
    expect(roleError).toHaveAttribute('role', 'alert');
    expect(role).toHaveAttribute('aria-invalid', 'true');
    expect(actions.buy).not.toHaveBeenCalled();
    expect(screen.getByTestId('detail-dialog')).toHaveAttribute('data-mode', 'confirm');
    expect(screen.getByTestId('confirm-money')).toHaveTextContent('可用余额');
    expect(screen.getByTestId('confirm-money')).toHaveTextContent('100 分');

    fireEvent.change(role, { target: { value: 'x'.repeat(31) } });
    expect(screen.getByTestId('delivery-role-error')).toHaveTextContent('收蛋角色最多 30 字');
    fireEvent.click(screen.getByTestId('confirm-buy'));
    expect(actions.buy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('delivery-contact'), { target: { value: 'y'.repeat(61) } });
    expect(screen.getByTestId('delivery-contact-error')).toHaveTextContent('联系说明最多 60 字');
    fireEvent.change(screen.getByTestId('delivery-note'), { target: { value: 'z'.repeat(101) } });
    expect(screen.getByTestId('delivery-note-error')).toHaveTextContent('给卖家留言最多 100 字');
    fireEvent.click(screen.getByTestId('confirm-buy'));
    expect(actions.buy).not.toHaveBeenCalled();
  });

  test('填写后 buy 收到 trim 后的 delivery，成功才保存 localStorage 草稿', async () => {
    const { data, eggs } = makeData();
    const { actions } = renderBuyer(data, eggs, { available: 100, settling: 0 });
    openDetail('布是石');
    fireEvent.click(screen.getByTestId('detail-buy'));

    expect(screen.getByTestId('delivery-role')).toHaveAccessibleName(/收蛋角色/);
    expect(screen.getByTestId('delivery-contact')).toHaveAccessibleName(/联系说明/);
    expect(screen.getByTestId('delivery-note')).toHaveAccessibleName(/给卖家留言/);

    fireEvent.change(screen.getByTestId('delivery-role'), { target: { value: '  小布  ' } });
    fireEvent.change(screen.getByTestId('delivery-contact'), { target: { value: '  站内留言  ' } });
    fireEvent.change(screen.getByTestId('delivery-note'), { target: { value: '  晚上八点后家园送  ' } });
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();

    fireEvent.click(screen.getByTestId('confirm-buy'));
    await waitFor(() => expect(actions.buy).toHaveBeenCalledTimes(1));
    const expected: DeliveryDraft = {
      buyerRole: '小布',
      buyerContact: '站内留言',
      buyerNote: '晚上八点后家园送',
    };
    expect(actions.buy).toHaveBeenCalledWith(expect.objectContaining({ id: 'b1' }), expected);
    await waitFor(() => expect(screen.getByTestId('detail-dialog')).toHaveAttribute('data-mode', 'success'));
    expect(JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? 'null')).toEqual(expected);
    expect(readDeliveryDraft()).toEqual(expected);
  });

  test('失败不保存草稿；草稿在本机预填下次确认弹层', async () => {
    const draft: DeliveryDraft = { buyerRole: '预填角色', buyerContact: '预填联系', buyerNote: '预填留言' };
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    const { data, eggs } = makeData();
    const actions: MarketBuyerActions = {
      buy: vi.fn(async () => {
        throw new Error('下单失败');
      }),
      signIn: vi.fn(async () => undefined),
    };
    renderBuyer(data, eggs, { available: 100, settling: 0, actions });
    openDetail('布是石');
    fireEvent.click(screen.getByTestId('detail-buy'));

    expect(screen.getByTestId('delivery-role')).toHaveValue('预填角色');
    expect(screen.getByTestId('delivery-contact')).toHaveValue('预填联系');
    expect(screen.getByTestId('delivery-note')).toHaveValue('预填留言');

    fireEvent.change(screen.getByTestId('delivery-role'), { target: { value: '失败角色' } });
    fireEvent.click(screen.getByTestId('confirm-buy'));
    await waitFor(() => expect(actions.buy).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId('market-p1-error')).toHaveTextContent('下单失败');
    expect(readDeliveryDraft()).toEqual(draft);
  });
});

describe('集市买方升级 · 信任 / 说明 / 成交参考（AC-02 / AC-06 / AC-11 / AC-12）', () => {
  test('S0 新卖家信任文案、无成交参考显示暂无成交；挂单说明纯文本转义；自报可交付与常在时段', () => {
    const rawNote = '今晚八点后家园送，<b>先加好友</b>';
    const { data, eggs } = makeData((listings) => {
      const b1 = listings.find((item) => item.eggKey === 'b1')!;
      b1.note = rawNote;
      b1.sellerStats = { ...EMPTY_STATS };
      b1.priceStats = null;
      b1.sellerStatus = {
        available: true,
        expiresAt: null,
        scheduleText: '20:00–23:00',
        updatedAt: 1,
      };
    });
    renderBuyer(data, eggs, { available: 100, settling: 0 });
    openDetail('布是石');
    const info = screen.getByTestId('egg-info');

    const trust = within(info).getByTestId('seller-trust');
    expect(trust).toHaveTextContent('新卖家 · 暂无评价');
    expect(trust.textContent ?? '').not.toContain('0%');
    expect(info.textContent ?? '').not.toContain('0%');

    const note = within(info).getByTestId('egg-info-note');
    expect(note).toHaveTextContent(rawNote);
    expect(note.querySelector('b')).toBeNull();
    expect(note.textContent ?? '').toContain('<b>先加好友</b>');

    expect(within(info).getByTestId('seller-deliverable')).toHaveTextContent('卖家自报现在可交付');
    expect(within(info).getByTestId('seller-schedule')).toHaveTextContent('常在时段：20:00–23:00');
    expect(info.textContent ?? '').not.toMatch(/系统在线|已检测|在线检测/);

    expect(within(info).getByTestId('egg-info-price-ref')).toHaveTextContent('近期成交参考：暂无成交');
    expect(screen.queryByTestId('egg-info-note')).not.toBeNull();
  });

  test('有统计时用 sellerTrustText 与 priceReferenceText；未开启可交付不显示状态', () => {
    const { data, eggs } = makeData((listings) => {
      const b1 = listings.find((item) => item.eggKey === 'b1')!;
      b1.note = '   ';
      b1.sellerStats = {
        completedCount: 8,
        ratedCount: 5,
        goodCount: 4,
        neutralCount: 1,
        badCount: 0,
        cancelledCount: 0,
        freeGivenCount: 2,
        goodRate: 80,
      };
      b1.priceStats = {
        eggGameId: 3103,
        sampleCount: 6,
        minPrice: 40,
        maxPrice: 60,
        medianPrice: 50,
        lowSample: false,
        windowDays: 30,
      };
      b1.sellerStatus = { available: false, expiresAt: null, scheduleText: '', updatedAt: 1 };
    });
    renderBuyer(data, eggs, { available: 100, settling: 0 });
    openDetail('布是石');
    expect(screen.getByTestId('seller-trust')).toHaveTextContent('已成交 8 笔 · 好评 80%');
    expect(screen.getByTestId('egg-info-price-ref')).toHaveTextContent(
      '近期成交参考：近 30 天成交 6 笔 · 中位 50 分（40–60）',
    );
    expect(screen.queryByTestId('egg-info-note')).toBeNull();
    expect(screen.queryByTestId('seller-deliverable')).toBeNull();
    expect(screen.queryByTestId('seller-schedule')).toBeNull();
  });
});

describe('集市买方升级 · 卖家名片（AC-02 / AC-10 / AC-11）', () => {
  test('点卖家名打开名片：loading → 展示加入日期/统计/免费送出/在售/自报状态/匿名评价；不露买家身份', async () => {
    const { data, eggs } = makeData();
    renderBuyer(data, eggs, { available: 100, settling: 0 });
    openDetail('布是石');

    let resolveProfile: ((profile: SellerProfile) => void) | undefined;
    vi.mocked(fetchSellerProfile).mockReturnValueOnce(
      new Promise<SellerProfile>((resolve) => {
        resolveProfile = resolve;
      }),
    );
    fireEvent.click(screen.getByTestId('seller-link'));
    expect(fetchSellerProfile).toHaveBeenCalledWith('other-abu');
    expect(screen.getByTestId('seller-profile-loading')).toHaveTextContent('正在读取卖家名片');

    await act(async () => {
      resolveProfile?.(profileOf());
    });
    const profile = await screen.findByTestId('seller-profile');
    expect(within(profile).getByTestId('seller-profile-name')).toHaveTextContent('阿布的蛋铺');
    expect(within(profile).getByTestId('seller-profile-joined')).toHaveTextContent('加入于 2026-06-15');
    expect(within(profile).getByTestId('seller-profile-trust')).toHaveTextContent('已成交 12 笔 · 好评 67%');
    expect(within(profile).getByTestId('seller-profile-completed')).toHaveTextContent('成交 12 笔');
    expect(within(profile).getByTestId('seller-profile-rate')).toHaveTextContent('好评率 67%');
    expect(within(profile).getByTestId('seller-profile-active')).toHaveTextContent('在售 5 只');
    expect(within(profile).getByTestId('seller-profile-free')).toHaveTextContent('免费送出 4 次');
    expect(within(profile).getByTestId('seller-profile-available')).toHaveTextContent('卖家自报现在可交付');
    expect(within(profile).getByTestId('seller-profile-schedule')).toHaveTextContent('常在时段：20:00–23:00');

    const ratings = within(profile).getAllByTestId('seller-rating');
    expect(ratings).toHaveLength(2);
    expect(ratings[0]).toHaveTextContent('好');
    expect(ratings[0]).toHaveTextContent('送得很快');
    expect(ratings[0]).toHaveTextContent('2026-12-01');
    expect(ratings[1]).toHaveTextContent('一般');
    expect(ratings[1]).toHaveTextContent('2026-11-20');
    expect(profile.textContent ?? '').not.toMatch(/买家|buyer|accountId/);

    fireEvent.click(within(profile).getByTestId('seller-profile-close'));
    expect(screen.queryByTestId('seller-profile')).toBeNull();
    expect(screen.getByTestId('detail-dialog')).toBeInTheDocument();
  });

  test('S0 名片：新卖家 · 暂无评价、好评率暂无评价、不显示 0%、无免费送出；评价为空显示暂无评价', async () => {
    vi.mocked(fetchSellerProfile).mockResolvedValueOnce(
      profileOf({
        stats: { ...EMPTY_STATS },
        status: null,
        activeListingCount: 0,
        recentRatings: [],
      }),
    );
    const { data, eggs } = makeData();
    renderBuyer(data, eggs, { available: 100, settling: 0 });
    openDetail('布是石');
    fireEvent.click(screen.getByTestId('seller-link'));
    const profile = await screen.findByTestId('seller-profile');
    expect(within(profile).getByTestId('seller-profile-trust')).toHaveTextContent('新卖家 · 暂无评价');
    expect(within(profile).getByTestId('seller-profile-rate')).toHaveTextContent('好评率 暂无评价');
    expect(within(profile).getByTestId('seller-profile-no-ratings')).toHaveTextContent('暂无评价');
    expect(profile.textContent ?? '').not.toContain('0%');
    expect(within(profile).queryByTestId('seller-profile-free')).toBeNull();
    expect(within(profile).queryByTestId('seller-profile-status')).toBeNull();
  });

  test('名片读取失败原位报错，可重试恢复', async () => {
    vi.mocked(fetchSellerProfile)
      .mockRejectedValueOnce(new Error('网络开小差'))
      .mockResolvedValueOnce(profileOf());
    const { data, eggs } = makeData();
    renderBuyer(data, eggs, { available: 100, settling: 0 });
    openDetail('布是石');
    fireEvent.click(screen.getByTestId('seller-link'));
    const error = await screen.findByTestId('seller-profile-error');
    expect(error).toHaveTextContent('卖家名片读取失败：网络开小差');
    fireEvent.click(screen.getByTestId('seller-profile-retry'));
    await waitFor(() => expect(fetchSellerProfile).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId('seller-profile-name')).toHaveTextContent('阿布的蛋铺');
    expect(screen.queryByTestId('seller-profile-error')).toBeNull();
  });
});

describe('集市买方升级 · 物种意图（计划收集匹配入口）', () => {
  test('species 按 eggGameId 数值字符串精确匹配，同名不同 gameId 不混入', () => {
    const rowOf = (eggGameId: number, species: string, overrides: Partial<BuyerRow> = {}): BuyerRow => ({
      egg: { voice: '婉转声' } as WorkflowEgg,
      id: `e-${eggGameId}`,
      price: 50,
      species,
      eggGameId,
      nature: '固执',
      body: '大块头',
      voice: '婉转声',
      system: false,
      green: false,
      status: 'active',
      hasOrder: false,
      seller: '同名卖家',
      weightGrams: null,
      listedAt: 1,
      ...overrides,
    });
    const filters = { ...emptyBuyerFilters(), species: ['3103'] };
    expect(matchesBuyerFilters(rowOf(3103, '布是石'), filters, '', 100)).toBe(true);
    expect(matchesBuyerFilters(rowOf(9999, '布是石'), filters, '', 100)).toBe(false);
    expect(matchesBuyerFilters(rowOf(3754, '火豆丁'), filters, '', 100)).toBe(false);
    expect(buyerFilterCount(filters)).toBe(1);
    expect(hasActiveBuyerFilters(filters, '')).toBe(true);
    expect(buyerFilterCount(emptyBuyerFilters())).toBe(0);
    expect(hasActiveBuyerFilters(emptyBuyerFilters(), '')).toBe(false);

    const activeOnly = { ...emptyBuyerFilters(), activeOnly: true };
    expect(matchesBuyerFilters(rowOf(3103, '布是石'), activeOnly, '', 100)).toBe(true);
    expect(matchesBuyerFilters(rowOf(3103, '布是石', { status: 'own' }), activeOnly, '', 100)).toBe(false);
    expect(matchesBuyerFilters(rowOf(3103, '布是石', { status: 'ordered' }), activeOnly, '', 100)).toBe(false);
    expect(buyerFilterCount(activeOnly)).toBe(1);
    expect(hasActiveBuyerFilters(activeOnly, '')).toBe(true);
    expect(buyerFilterCount({ ...emptyBuyerFilters(), activeOnly: false })).toBe(0);
  });

  test('挂载消费 intent：清空其它筛选后按物种/性格/query 过滤，清除筛选恢复全部', async () => {
    const { data, eggs } = makeData();
    setMarketIntent({
      query: '阿布',
      species: ['3103'],
      natures: ['固执'],
      bodies: [],
      voices: [],
      replace: true,
      activeOnly: true,
    });
    renderBuyer(data, eggs, { available: 100, settling: 0 });
    await waitFor(() => expect(cardSpecies()).toEqual(['布是石']));
    expect(screen.getByTestId('market-search')).toHaveValue('阿布');
    expect(screen.getByTestId('market-filter-toggle')).toHaveTextContent('筛选（3）');
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 1 种 · 1 只在售');
    expect(screen.getByTestId('market-filters-selected')).toHaveTextContent('已选：布是石、固执、只看可买');

    fireEvent.click(screen.getByTestId('market-filter-toggle'));
    fireEvent.click(screen.getByTestId('market-filter-reset'));
    await waitFor(() => expect(cardSpecies()).toHaveLength(7));
    expect(screen.getByTestId('market-search')).toHaveValue('');
    expect(screen.getByTestId('market-result-summary')).toHaveTextContent('共 7 种 · 18 只在售');
    expect(screen.getByTestId('market-filter-toggle')).toHaveTextContent('筛选');
    expect(screen.queryByTestId('market-filters-selected')).toBeNull();
  });
});
