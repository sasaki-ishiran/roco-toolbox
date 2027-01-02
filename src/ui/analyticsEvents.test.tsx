import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as analytics from '../api/analytics';
import * as botPointsApi from '../api/botPoints';
import * as sessionApi from '../api/session';
import * as syncApi from '../api/sync';
import type { DemandAlertView, MarketListing } from '../api/market';
import type { AccountSnapshot } from '../domain/parseBackup';
import type { OwnedPet } from '../domain/types';
import { createDemand } from '../shared/eggMatching';
import { emptyEggWorkflow, type WorkflowEgg } from '../shared/eggWorkflow';
import { CHANGELOG } from '../data/changelog';
import { TOUR_SEGMENT_ORDER, TOUR_VERSION } from './tour';
import App from '../App';
import { Collection } from './Collection';
import { Pokedex } from './Pokedex';
import { NearbyAlertCard } from './NearbyAlertCard';
import { EggDemandEditor } from './plan/EggDemandEditor';
import { EggMatchingHub } from './plan/EggMatchingHub';
import { ShelfV4 } from './market/ShelfV4';
import { MarketBuyerP1 } from './market/MarketBuyerP1';
import { emptyMarketData, type MarketData } from './market/marketModel';
import { resetDemandAlertsForTest, seedDemandAlertsForTest } from './market/demandAlertStore';
import { resetServerMarketForTest, seedServerMarketForTest } from './market/serverMarketStore';
import { takeMarketIntent } from './market/marketIntent';
import { BotPointsBindSection } from './profile/points/BotPointsBindSection';
import { CredentialPanel, SyncPanel } from './profile/sections/IdentityPanels';
import { RareCalendarSection } from './profile/sections/RareCalendarSection';
import { makeCtx } from './profile/testContext';
import { resetManualEntriesCache } from './rareCalendar/rareManualStore';
import { applyMaterial, applyMotion, applyTheme, setMaterial, setMotion, setTheme } from './theme/themeStore';

const hubState = vi.hoisted(() => ({
  workflow: null as unknown as ReturnType<typeof emptyEggWorkflow>,
  mutate: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./plan/useEggMatching', () => ({
  useEggMatching: () => ({
    data: { version: 0, state: hubState.workflow },
    loading: false,
    busy: false,
    error: null,
    refresh: vi.fn(),
    mutate: hubState.mutate,
  }),
}));

const NOW = 1_700_000_000_000;

const sampleEgg = (over: Partial<WorkflowEgg> = {}): WorkflowEgg => ({
  id: 'egg-1',
  accountId: 'me',
  gameAccountKey: 'role-1',
  accountName: '角色甲',
  eggGameId: 3103,
  nature: '固执',
  body: '大块头',
  voice: '婉转声',
  greenNest: false,
  listed: false,
  status: 'available',
  location: 'bag',
  confidence: 'manual',
  kind: 'ordinary',
  labelSource: 'manual',
  provenance: 'self-bred',
  obtainedAt: '2026-12-20T00:00:00.000Z',
  heightCm: 40,
  weightGrams: 18000,
  lastConfirmedAt: NOW,
  parents: {
    mother: { id: 'mother-1', gameId: 3103, name: '布是石', nature: '固执', body: '大块头', voice: '婉转声' },
    fathers: [{ id: 'father-1', gameId: 3754, name: '火豆丁', nature: '胆小', body: '小不点', voice: '粗嗓门' }],
  },
  ...over,
});

const presetFirstRunSeen = () => {
  for (const segment of TOUR_SEGMENT_ORDER) {
    window.localStorage.setItem(`roco.tourSeen.${segment}`, TOUR_VERSION);
  }
  if (CHANGELOG[0]) window.localStorage.setItem('roco.changelogSeen', CHANGELOG[0].id);
};

describe('功能级使用埋点（12 事件 + 2 漏报修复）', () => {
  let trackSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    window.localStorage.clear();
    resetManualEntriesCache();
    resetServerMarketForTest();
    resetDemandAlertsForTest();
    takeMarketIntent();
    hubState.workflow = emptyEggWorkflow();
    hubState.mutate.mockReset();
    hubState.mutate.mockResolvedValue(undefined);
    applyTheme('native');
    applyMaterial('glass');
    applyMotion('full');
    trackSpy = vi.spyOn(analytics, 'track').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    trackSpy.mockRestore();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  test('修复 1：App 进入附近页时上报 tab_view { tab: "nearby" } 而非 "profile"，并隐藏外层顶栏与 TabNav', async () => {
    presetFirstRunSeen();
    render(<App />);
    const nearbyMore = await screen.findByTestId('profile-nearby-more', {}, { timeout: 10000 });
    trackSpy.mockClear();

    fireEvent.click(nearbyMore);
    await waitFor(() => {
      expect(trackSpy).toHaveBeenCalledWith('tab_view', { tab: 'nearby' });
    });
    expect(trackSpy).not.toHaveBeenCalledWith('tab_view', { tab: 'profile' });
    // 进入附近雷达拓展玩法浮层后，TabNav 保持挂载不卸载但对辅助技术隐藏（由 z-40 浮层覆盖）
    expect(
      screen.getByTestId('tab-nav-segments').closest('nav[data-tour="tab-nav"]'),
    ).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('nearby-back-home')).toBeTruthy();

    fireEvent.click(screen.getByTestId('nearby-back-home'));
    await waitFor(() =>
      expect(
        screen.getByTestId('tab-nav-segments').closest('nav[data-tour="tab-nav"]'),
      ).not.toHaveAttribute('aria-hidden'),
    );
    expect(screen.getByRole('button', { name: '首页' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('修复 2：IdentityPanels 注册 / 登录恢复 / 同步 恢复上报', async () => {
    vi.spyOn(sessionApi, 'signUp').mockResolvedValue('tester');
    vi.spyOn(sessionApi, 'signIn').mockResolvedValue(undefined as never);
    vi.spyOn(syncApi, 'uploadSnapshot').mockResolvedValue({ ok: true, version: 1 } as never);
    vi.spyOn(syncApi, 'downloadSnapshot').mockResolvedValue({
      snapshot: { version: 1, accounts: [] },
      meta: { version: 7, updatedAt: NOW, bytes: 10 },
    } as never);
    vi.spyOn(syncApi, 'applySnapshot').mockResolvedValue(undefined as never);
    vi.spyOn(syncApi, 'syncNow').mockResolvedValue({
      ok: true,
      version: 8,
      seeded: false,
      added: ['a1'],
      updated: ['u1', 'u2'],
      prefsAdopted: [],
    } as never);

    const onNotice = vi.fn();
    const { unmount: u1 } = render(<CredentialPanel mode="register" ctx={makeCtx()} onNotice={onNotice} />);
    fireEvent.change(screen.getByTestId('account-username-input'), { target: { value: 'tester' } });
    fireEvent.change(screen.getByTestId('account-password-input'), { target: { value: 'password123' } });
    fireEvent.click(screen.getByTestId('account-register'));
    await waitFor(() => expect(trackSpy).toHaveBeenCalledWith('account_create'));
    u1();

    trackSpy.mockClear();
    const { unmount: u2 } = render(<CredentialPanel mode="login" ctx={makeCtx()} onNotice={onNotice} />);
    fireEvent.change(screen.getByTestId('account-username-input'), { target: { value: 'tester' } });
    fireEvent.change(screen.getByTestId('account-password-input'), { target: { value: 'password123' } });
    fireEvent.click(screen.getByTestId('account-login'));
    await waitFor(() => {
      expect(trackSpy).toHaveBeenCalledWith('account_recover');
      expect(trackSpy).toHaveBeenCalledWith('sync_download', { version: 7, restored: true });
    });
    u2();

    trackSpy.mockClear();
    render(<SyncPanel ctx={makeCtx()} onNotice={onNotice} />);
    fireEvent.click(screen.getByTestId('account-sync'));
    await waitFor(() => {
      expect(trackSpy).toHaveBeenCalledWith('sync_now', { added: 1, updated: 2 });
    });
  });

  test('收集子视图切换上报 subview_open 且重渲染去重', async () => {
    const onNavigate = vi.fn();
    const view = render(<Collection location={{ kind: 'inventory' }} onNavigate={onNavigate} />);
    // 默认精灵背包首挂不重复报
    expect(trackSpy).not.toHaveBeenCalledWith('subview_open', expect.anything());

    view.rerender(<Collection location={{ kind: 'pokedex' }} onNavigate={onNavigate} />);
    await screen.findByTestId('pokedex');
    expect(trackSpy).toHaveBeenCalledWith('subview_open', { tab: 'collection', view: 'pokedex' });

    // 同视图重渲染不重复报
    view.rerender(<Collection location={{ kind: 'pokedex' }} onNavigate={onNavigate} />);
    expect(trackSpy.mock.calls.filter(([name]) => name === 'subview_open')).toHaveLength(1);

    view.rerender(<Collection location={{ kind: 'mothers', status: 'missing' }} onNavigate={onNavigate} />);
    view.rerender(<Collection location={{ kind: 'studs', view: 'coverage' }} onNavigate={onNavigate} />);
    view.rerender(<Collection location={{ kind: 'inventory' }} onNavigate={onNavigate} />);
    expect(trackSpy).toHaveBeenCalledWith('subview_open', { tab: 'collection', view: 'mother' });
    expect(trackSpy).toHaveBeenCalledWith('subview_open', { tab: 'collection', view: 'studs' });
    expect(trackSpy).toHaveBeenCalledWith('subview_open', { tab: 'collection', view: 'pets' });
  });

  test('图鉴点开详情上报 pokedex_detail_open { number }', () => {
    render(<Pokedex />);
    const cards = screen.getAllByTestId(/^pokedex-card-/);
    fireEvent.click(cards[0]!);
    expect(trackSpy).toHaveBeenCalledWith(
      'pokedex_detail_open',
      expect.objectContaining({ number: expect.any(String) }),
    );
  });

  test('珍稀刷新日历：打开报 rare_calendar_open，保存手动记录报 rare_calendar_add', () => {
    const pet: OwnedPet = {
      gameId: 3083,
      name: '幽影树',
      captureId: 'cap-1',
      gender: '母',
      nature: '固执',
      voiceDb: 0,
      medalBody: '',
      isShiny: true,
      account: '哈基米',
      sourceTypeId: 1,
      sourceType: '野外捕捉·自己世界',
      acquisitionBallName: '失重球',
      obtainedAt: '2026-10-29T03:03:29.000Z',
    };
    const snap: AccountSnapshot = {
      accountName: '哈基米',
      gameId: 1,
      exportedAt: '2026-12-26T00:00:00.000Z',
      importedAt: '2026-12-26T00:00:00.000Z',
      pets: [pet],
      eggs: [],
    };
    render(<RareCalendarSection ctx={makeCtx({ snapshots: [snap] })} />);
    expect(trackSpy).not.toHaveBeenCalledWith('rare_calendar_open');

    fireEvent.click(screen.getByTestId('rare-calendar-card'));
    expect(trackSpy.mock.calls.filter(([n]) => n === 'rare_calendar_open')).toHaveLength(1);

    fireEvent.click(screen.getByTestId('rare-add-open'));
    const sheet = screen.getByTestId('rare-add-sheet');
    fireEvent.click(within(sheet).getByTestId('rare-pick-2026-10-29-幽影树'));
    fireEvent.click(within(sheet).getByText('加入日历（1）'));
    expect(trackSpy).toHaveBeenCalledWith('rare_calendar_add');
  });

  test('换蛋页子视图切换报 subview_open，点击到货提醒报 demand_alert_click', () => {
    const listing: MarketListing = {
      id: 'l-1',
      accountId: 'seller-2',
      eggKey: 'egg-l-1',
      eggSnapshot: { eggGameId: 3103, nature: '固执', body: '大块头', voice: '婉转声', labelSource: 'manual', kind: 'ordinary' },
      price: 30,
      status: 'active',
      createdAt: NOW,
      updatedAt: NOW,
      sellerName: '卖家',
      kind: 'points',
    };
    const alert: DemandAlertView = {
      id: 'al-1',
      demandId: 'd1',
      listingId: 'l-1',
      eggGameId: 3103,
      eggName: '布是石',
      price: 30,
      priceBand: '30',
      listingKind: 'points',
      summary: {
        eggGameId: 3103,
        name: '布是石',
        nature: '固执',
        body: '大块头',
        voice: '婉转声',
        greenNest: false,
        note: '',
        kind: 'points',
        price: 30,
      },
      listingStatus: 'active',
      createdAt: NOW,
    };
    seedServerMarketForTest('me', { listings: [listing], orders: [], points: { available: 100, settling: 0 } });
    seedDemandAlertsForTest('me', [alert]);

    render(
      <EggMatchingHub
        groupId="g1"
        viewerAccountId="me"
        species={[{ gameId: 3103, eggGameId: 3103, name: '布是石', key: '3103', number: '027', eggGroups: [11] }]}
      />,
    );
    expect(trackSpy).not.toHaveBeenCalledWith('subview_open', expect.anything());

    fireEvent.click(screen.getByTestId('demand-alert-al-1'));
    expect(trackSpy).toHaveBeenCalledWith('demand_alert_click');
    expect(trackSpy).toHaveBeenCalledWith('subview_open', { tab: 'groups', view: 'market' });

    fireEvent.click(screen.getByTestId('egg-hub-entry-stock'));
    expect(trackSpy).toHaveBeenCalledWith('subview_open', { tab: 'groups', view: 'stock' });

    fireEvent.click(screen.getByTestId('egg-hub-entry-shelf'));
    expect(trackSpy).toHaveBeenCalledWith('subview_open', { tab: 'groups', view: 'shelf' });

    fireEvent.click(screen.getByTestId('egg-hub-entry-orders'));
    expect(trackSpy).toHaveBeenCalledWith('subview_open', { tab: 'groups', view: 'orders' });

    fireEvent.click(screen.getByTestId('egg-hub-tab-mine'));
    expect(trackSpy).toHaveBeenCalledWith('subview_open', { tab: 'groups', view: 'plan' });
  });

  test('保存计划需求上报 plan_demand_save { notify, hasBudget }', async () => {
    const demand = createDemand({
      id: 'd1',
      groupId: 'g1',
      demanderAccountId: 'me',
      eggGameId: 3103,
      natures: ['固执'],
      body: '大块头',
      voice: '婉转声',
      quantity: 1,
    });
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EggDemandEditor inline demand={demand} busy={false} onSave={onSave} onClose={vi.fn()} />);

    fireEvent.change(screen.getByTestId('demand-budget-input'), { target: { value: '50' } });
    fireEvent.click(screen.getByTestId('demand-notify-toggle'));
    fireEvent.click(screen.getByRole('button', { name: '保存调整' }));

    await waitFor(() => {
      expect(trackSpy).toHaveBeenCalledWith('plan_demand_save', { notify: true, hasBudget: true });
    });
  });

  test('ShelfV4 单颗与批量上架上报 market_listing_create { kind, count }', async () => {
    const eggs = [sampleEgg({ id: 'egg-1' }), sampleEgg({ id: 'egg-2' })];
    const listMock = vi.fn().mockResolvedValue(undefined);
    const data: MarketData = emptyMarketData();

    render(
      <ShelfV4
        data={data}
        eggs={eggs}
        me="me"
        now={NOW}
        busy={false}
        view="warehouse"
        onChange={vi.fn()}
        onToggleListed={vi.fn().mockResolvedValue(undefined)}
        actions={{
          list: listMock,
          refresh: vi.fn().mockResolvedValue(undefined),
          reprice: vi.fn().mockResolvedValue(undefined),
          unlist: vi.fn().mockResolvedValue(undefined),
          buy: vi.fn().mockResolvedValue(undefined),
          cancel: vi.fn().mockResolvedValue(undefined),
          ship: vi.fn().mockResolvedValue(undefined),
          confirm: vi.fn().mockResolvedValue(undefined),
          signIn: vi.fn().mockResolvedValue(undefined),
        }}
      />,
    );

    fireEvent.click(screen.getByTestId('warehouse-all-list'));
    fireEvent.click(screen.getByTestId('sheet-kind-free'));
    fireEvent.click(screen.getByTestId('price-confirm'));

    await waitFor(() => {
      expect(trackSpy).toHaveBeenCalledWith('market_listing_create', { kind: 'free', count: 2 });
    });
  });

  test('MarketBuyerP1 下单上报 market_order_place { kind: "paid" | "free" }', async () => {
    const sellerEgg = sampleEgg({ id: 'egg-paid', accountId: 'seller-1', accountName: '卖家甲', listed: true });
    const listing: MarketListing = {
      id: 'listing-1',
      accountId: 'seller-1',
      eggKey: 'egg-paid',
      eggSnapshot: sellerEgg,
      price: 25,
      kind: 'points',
      note: '',
      status: 'active',
      createdAt: NOW,
      updatedAt: NOW,
      sellerName: '卖家甲',
    };
    const data: MarketData = {
      ...emptyMarketData(),
      prices: { 'egg-paid': { price: 25, at: NOW } },
      listings: [listing],
      serverMode: true,
      points: { available: 100, settling: 0 },
    };
    const buyMock = vi.fn().mockResolvedValue(undefined);
    render(
      <MarketBuyerP1
        data={data}
        eggs={[sellerEgg]}
        me="buyer-1"
        now={NOW}
        available={100}
        settling={0}
        signed={false}
        loggedIn
        busy={false}
        actions={{ buy: buyMock, signIn: vi.fn().mockResolvedValue(undefined) }}
      />,
    );

    fireEvent.click(screen.getByTestId('compare-card'));
    fireEvent.click(screen.getByTestId('detail-buy'));
    fireEvent.change(screen.getByTestId('delivery-role'), { target: { value: '收蛋角色' } });
    fireEvent.click(screen.getByTestId('confirm-buy'));

    await waitFor(() => {
      expect(trackSpy).toHaveBeenCalledWith('market_order_place', { kind: 'paid' });
    });
  });

  test('小阿布绑定生成绑定码报 bot_bind_code_create，确认解绑报 bot_unbind', async () => {
    vi.spyOn(botPointsApi, 'fetchBotPointsBinding')
      .mockResolvedValueOnce({ bound: false })
      .mockResolvedValueOnce({ bound: true, qqUserId: '10001' });
    vi.spyOn(botPointsApi, 'createBotPointsBindCode').mockResolvedValue({ code: 'XY1234', expiresAt: NOW + 600_000 });
    vi.spyOn(botPointsApi, 'unbindBotPoints').mockResolvedValue(undefined);

    const { unmount } = render(<BotPointsBindSection accountId="acc-1" />);
    fireEvent.click(await screen.findByTestId('bot-points-generate'));
    await waitFor(() => expect(trackSpy).toHaveBeenCalledWith('bot_bind_code_create'));
    unmount();

    trackSpy.mockClear();
    render(<BotPointsBindSection accountId="acc-1" />);
    const unbindBtn = await screen.findByTestId('bot-points-unbind');
    fireEvent.click(unbindBtn);
    expect(trackSpy).not.toHaveBeenCalledWith('bot_unbind');
    fireEvent.click(unbindBtn);
    await waitFor(() => expect(trackSpy).toHaveBeenCalledWith('bot_unbind'));
  });

  test('外观 / 材质 / 动效：仅显式 setter 变更时上报 theme_change，首屏 apply 不上报', () => {
    applyTheme('calm');
    applyMaterial('blur');
    applyMotion('off');
    expect(trackSpy).not.toHaveBeenCalled();

    setTheme('paper');
    expect(trackSpy).toHaveBeenCalledWith('theme_change', { theme: 'paper', material: 'blur', motion: 'off' });

    // 点当前同一档不重复报
    trackSpy.mockClear();
    setTheme('paper');
    expect(trackSpy).not.toHaveBeenCalled();

    setMaterial('glass');
    expect(trackSpy).toHaveBeenCalledWith('theme_change', { theme: 'paper', material: 'glass', motion: 'off' });

    setMotion('full');
    expect(trackSpy).toHaveBeenCalledWith('theme_change', { theme: 'paper', material: 'glass', motion: 'full' });
  });

  test('localStorage 抛异常时 track 与主题 setter 均静默降级，不影响页面', () => {
    trackSpy.mockRestore();
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage denied');
    });
    try {
      expect(() => analytics.track('theme_change', { theme: 'calm' })).not.toThrow();
      expect(() => setTheme('calm')).not.toThrow();
    } finally {
      getSpy.mockRestore();
    }
  });

  test('附近强提醒卡点「管理 ›」/「设置 ›」上报 nearby_alert_action', () => {
    const onManageTargets = vi.fn();
    const onManageBattle = vi.fn();
    render(<NearbyAlertCard onManageTargets={onManageTargets} onManageBattle={onManageBattle} />);

    fireEvent.click(screen.getByTestId('nearby-alert-toggle'));
    fireEvent.click(screen.getByTestId('nearby-alert-targets'));
    expect(trackSpy).toHaveBeenCalledWith('nearby_alert_action', { action: 'manage_targets' });

    fireEvent.click(screen.getByTestId('nearby-alert-toggle'));
    fireEvent.click(screen.getByTestId('nearby-alert-battle'));
    expect(trackSpy).toHaveBeenCalledWith('nearby_alert_action', { action: 'battle_settings' });
  });
});
