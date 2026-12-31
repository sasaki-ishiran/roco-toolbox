import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AccountSnapshot } from '../domain/parseBackup';
import { clearAccountFilter, toggleAccount } from './accountFilterStore';
import { HomeLand } from './Home';
import { saveHomeView } from './homeView';

const h = vi.hoisted(() => ({
  snapshots: [] as AccountSnapshot[],
  loaded: true,
}));

vi.mock('./useSnapshots', () => ({
  useSnapshots: () => ({
    snapshots: h.snapshots,
    loaded: h.loaded,
    refreshError: null,
    refreshedAt: null,
  }),
}));

vi.mock('./useClaimedDemands', () => ({
  useClaimedDemands: () => ({
    accountId: null,
    items: [],
    loading: false,
    error: '',
    reload: () => {},
  }),
}));

const snapshotWithHome = (): AccountSnapshot => ({
  accountName: '测试甲',
  gameId: 151910,
  accountKey: 'uid:151910',
  exportedAt: '2026-10-27T00:00:00.000Z',
  importedAt: '2026-10-27T00:00:00.000Z',
  pets: [
    {
      gameId: 2201,
      name: '母本甲',
      captureId: 'capture_151910_1101',
      gender: '母',
      nature: '固执',
      voiceDb: 100,
      medalBody: '大块头',
      heightPercent: 50,
      weightPercent: 99,
      isShiny: false,
      account: '测试甲',
    },
  ],
  eggs: [],
  home: {
    schemaVersion: 1,
    gameId: '151910',
    capturedAt: '2026-10-27T00:00:00.000Z',
    homeLevel: 2,
    roomLevel: 3,
    couplesStale: false,
    snapshotKind: 'full',
    residents: [
      {
        instanceId: '1101',
        baseId: '2201',
        furnitureGuid: '8801',
        actorId: '7001',
        name: '母本甲',
        nature: '固执',
        gender: '母',
        nest: {
          furnitureGuid: '8801',
          configId: 1001071,
          nestType: 'ordinary',
          nestName: '普通小窝',
          roomName: '一楼',
        },
      },
      {
        instanceId: '1102',
        baseId: '2202',
        furnitureGuid: '8802',
        actorId: '7002',
        name: '公本乙',
        gender: '公',
        nest: {
          furnitureGuid: '8802',
          configId: 1001072,
          nestType: 'academy',
          nestName: '学院小窝',
          roomName: '一楼',
        },
      },
    ],
    nests: [
      {
        furnitureGuid: '8801',
        configId: 1001071,
        nestType: 'ordinary',
        nestName: '普通小窝',
        residentIds: ['1101'],
        roomName: '一楼',
      },
      {
        furnitureGuid: '8802',
        configId: 1001072,
        nestType: 'academy',
        nestName: '学院小窝',
        residentIds: ['1102'],
        roomName: '一楼',
      },
    ],
    layEggCouples: [{ femaleActorId: '7002', maleActorIds: ['7001'] }],
    sceneEggs: [{ actorId: '7009', furnitureGuid: '8801', npcConfigId: 301 }],
  },
});

afterEach(() => {
  cleanup();
  clearAccountFilter();
  window.localStorage.removeItem('roco.homeView');
  h.snapshots = [];
  h.loaded = true;
});

describe('家园页', () => {
  test('显示实际配对和有没有蛋', () => {
    h.snapshots = [snapshotWithHome()];
    render(<HomeLand />);

    // 配窝卡片（2026-11-19）：跟配窝建议同一张大卡，两张精灵卡也带小头像
    expect(screen.getAllByTestId('pet-avatar')).toHaveLength(2);
    expect(screen.getByTestId('home-pair-card-list')).toHaveTextContent('公本乙');
    expect(screen.getByTestId('home-pair-card-list')).toHaveTextContent('母本甲');
    expect(screen.getAllByTestId('breed-pet-card')).toHaveLength(2);
    expect(screen.getByTestId('home-egg-count')).toHaveTextContent('有 1 枚蛋');
    // 2026-11-19 用户口径：家园下方的精灵卡和地上的蛋列表整块去掉
    expect(screen.queryByTestId('home-residents')).toBeNull();
    expect(screen.queryByTestId('home-eggs')).toBeNull();
    expect(screen.queryByTestId('home-no-eggs')).toBeNull();
  });

  test('没有家园记录时给出采集提示', () => {
    const snapshot = snapshotWithHome();
    delete snapshot.home;
    h.snapshots = [snapshot];
    render(<HomeLand />);

    expect(screen.getByTestId('home-no-capture')).toHaveTextContent('暂无家园记录');
    expect(screen.getByTestId('home-no-capture')).toHaveTextContent('采集时请进入家园');
  });

  test('没有蛋时明确显示没有蛋', () => {
    const snapshot = snapshotWithHome();
    if (snapshot.home) snapshot.home.sceneEggs = [];
    h.snapshots = [snapshot];
    render(<HomeLand />);

    expect(screen.getByTestId('home-egg-count')).toHaveTextContent('没有蛋');
  });

  test('小窝总数按 nests 全量计，nestType 未知的小窝也算', () => {
    const snapshot = snapshotWithHome();
    snapshot.home!.nests.push({
      furnitureGuid: '8803',
      configId: 1001073,
      nestType: null,
      nestName: '木桩小窝',
      residentIds: [],
      roomName: '二楼',
    });
    h.snapshots = [snapshot];
    render(<HomeLand />);

    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByText('小窝（学院 1）')).toBeTruthy();
  });

  test('学院小窝的精灵卡有绿框', () => {
    h.snapshots = [snapshotWithHome()];
    render(<HomeLand />);

    const cards = screen.getAllByTestId('breed-pet-card');
    expect(cards.filter((card) => card.className.includes('border-emerald-500'))).toHaveLength(1);
    expect(screen.getByText('小窝（学院 1）')).toBeTruthy();
  });

  test('采集期间有精灵进出时提示配对可能过期', () => {
    const snapshot = snapshotWithHome();
    if (snapshot.home) snapshot.home.couplesStale = true;
    h.snapshots = [snapshot];
    render(<HomeLand />);

    expect(screen.getByTestId('home-stale')).toHaveTextContent('重新采集一次家园会更准');
  });

  test('增量快照提示可能不含全部住户', () => {
    const snapshot = snapshotWithHome();
    if (snapshot.home) snapshot.home.snapshotKind = 'delta';
    h.snapshots = [snapshot];
    render(<HomeLand />);

    expect(screen.getByText(/这份是增量快照/)).toBeTruthy();
  });

  test('默认只展示首个账号；从二级卡切换后只展示选中的家园', () => {
    const first = snapshotWithHome();
    const second = snapshotWithHome();
    second.accountName = '测试乙';
    second.gameId = 151911;
    second.accountKey = 'uid:151911';
    second.home!.gameId = '151911';
    second.home!.residents[0].name = '母本乙';
    second.home!.residents[1].name = '公本丙';
    h.snapshots = [first, second];
    render(<HomeLand />);

    expect(screen.getByTestId('home-account-summary')).toHaveTextContent('测试甲');
    expect(screen.getByTestId('home-account-switcher').parentElement).toBe(
      screen.getByTestId('home-header'),
    );
    // 2026-11-22 修横向溢出：账号器必须可收缩（flex-1 + min-w-0），不能写死宽度 + shrink-0，
    // 否则右侧「接单上窝 / 刷新家园 / ?」会把问号挤出屏幕
    const switcher = screen.getByTestId('home-account-switcher');
    const cls = switcher.className.split(/\s+/);
    expect(cls).toContain('flex-1');
    expect(cls).toContain('min-w-0');
    expect(cls).not.toContain('shrink-0');
    expect(cls).not.toContain('w-[14rem]');
    expect(screen.getByTestId('home-account-151910')).toBeTruthy();
    expect(screen.queryByTestId('home-account-151911')).toBeNull();

    fireEvent.click(screen.getByTestId('home-account-summary'));
    expect(screen.getByTestId('home-account-options')).toBeTruthy();
    fireEvent.click(screen.getByTestId('home-account-option-测试乙'));

    expect(screen.getByTestId('home-account-summary')).toHaveTextContent('测试乙');
    expect(screen.queryByTestId('home-account-151910')).toBeNull();
    expect(screen.getByTestId('home-account-151911')).toBeTruthy();
    expect(screen.getByTestId('home-pair-card-list')).toHaveTextContent('母本乙');
  });

  test('账号胶囊宽度交给文本：不写死固定宽度，只保留 60% 上限', () => {
    h.snapshots = [snapshotWithHome()];
    render(<HomeLand />);

    const switcher = screen.getByTestId('home-account-switcher');
    const summary = screen.getByTestId('home-account-summary');
    const hasFixedWidth = (el: HTMLElement) =>
      el.className.split(/\s+/).some((token) => token.startsWith('w-['));
    // 2026-11-22 用户口径：宽度自适应账号名长度（以前写死 w-[14rem]，「莱茵」右边空一大块）
    expect(hasFixedWidth(switcher)).toBe(false);
    expect(hasFixedWidth(summary)).toBe(false);
    expect(summary.className).toContain('w-auto');
    expect(summary.className).toContain('max-w-full');
    // 长名字仍要留上限，别把右边的「接单上窝 / 刷新家园」挤出屏幕
    expect(switcher.className).toContain('max-w-[60%]');
  });

  test('账号后面跟生蛋记录入口，刷新家园在账号卡标题行右侧，接单上窝入口不存在', () => {
    h.snapshots = [snapshotWithHome()];
    render(<HomeLand />);

    const entry = screen.getByTestId('home-egg-stock');
    // 位置：账号胶囊之后；刷新家园已从页头移到账号卡标题行右侧（2026-12-21 用户口径）
    expect(entry.previousElementSibling).toBe(screen.getByTestId('home-account-switcher'));
    expect(screen.getByTestId('home-header').contains(screen.getByTestId('home-refresh'))).toBe(false);
    expect(within(screen.getByTestId(`home-account-${snapshotWithHome().gameId}`)).getByTestId('home-refresh')).toBeTruthy();
    expect(screen.queryByTestId('home-view-demands')).toBeNull();
    expect(screen.queryByRole('button', { name: /接单上窝/ })).toBeNull();
    expect(entry).toHaveTextContent('生蛋记录');

    fireEvent.click(entry);
    // 2026-12-18 用户标注：家园入口的「蛋仓」改为只显示生蛋记录，不再有蛋仓 tab / 蛋卡 / 批量流
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('home-title')).toHaveTextContent('生蛋记录');
    // 角色筛选紧跟在「生蛋记录」后面：生蛋记录屏把选择器挂进这个插槽（2026-11-23 用户口径）
    expect(screen.getByTestId('home-title').nextElementSibling)
      .toBe(screen.getByTestId('home-stock-character-slot'));
    // 横屏把标题让给右侧的生蛋记录标题栏（home-stock-title 由 index.css 在横屏隐藏）
    expect(screen.getByTestId('home-title').className).toContain('home-stock-title');
    // 横屏「返回家园」跟着靠右，和右侧标题栏同一列（data-view 供 index.css 用）
    expect(screen.getByTestId('home-header')).toHaveAttribute('data-view', 'stock');
    expect(screen.getByTestId('home-egg-stock-view')).toBeTruthy();
    expect(screen.queryByTestId('egg-store-tabs')).toBeNull();
    expect(screen.queryByTestId('egg-store-tab-pending')).toBeNull();
    expect(screen.queryByTestId('egg-stock-card')).toBeNull();
    expect(screen.queryByTestId('egg-batch-list')).toBeNull();
    // 本机没登录时说明原因，不拿空列表糊弄
    expect(screen.getByTestId('egg-stock-need-account')).toBeTruthy();

    fireEvent.click(screen.getByTestId('home-view-nests'));
    expect(screen.getByTestId('home-account-switcher')).toBeTruthy();
  });

  test('生蛋记录二级屏单独挂入场动画，家园主内容不挂', () => {
    h.snapshots = [snapshotWithHome()];
    render(<HomeLand />);

    // 家园主内容不加入场动画，避免整页重播 / 影响已挂载的浮层
    expect(screen.getByTestId('home-page').querySelector('.roco-page-in')).toBeNull();

    fireEvent.click(screen.getByTestId('home-egg-stock'));
    const stockPage = screen.getByTestId('home-stock-page');
    expect(stockPage.className).toContain('roco-page-in');
    expect(within(stockPage).getByTestId('home-egg-stock-view')).toBeTruthy();
  });

  test('账号切换器按数字排序：没数字的号在前，2号在6号前', () => {
    h.snapshots = ['洛乌（6号）', '洛筱（2号）', '莱茵'].map((name, index) => {
      const snapshot = snapshotWithHome();
      snapshot.accountName = name;
      snapshot.gameId = 151910 + index;
      snapshot.accountKey = `uid:${snapshot.gameId}`;
      snapshot.home!.gameId = String(snapshot.gameId);
      return snapshot;
    });
    render(<HomeLand />);

    expect(screen.getByTestId('home-account-summary')).toHaveTextContent('莱茵');
    fireEvent.click(screen.getByTestId('home-account-summary'));
    const options = within(screen.getByTestId('home-account-options')).getAllByRole('button');
    expect(options.map((option) => option.textContent)).toEqual([
      '莱茵',
      '洛筱（2号）',
      '洛乌（6号）',
    ]);
  });

  test('配窝卡片同样只写基础名，完整名字放 title', () => {
    const snapshot = snapshotWithHome();
    snapshot.home!.residents[1].name = '雪绒鸟_夏天的样子';
    h.snapshots = [snapshot];
    render(<HomeLand />);

    const card = screen
      .getAllByTestId('breed-pet-card')
      .find((item) => item.querySelector('h4')?.getAttribute('title') === '雪绒鸟_夏天的样子');
    expect(card).toBeTruthy();
    expect(card).not.toHaveTextContent('夏天的样子');
    expect(card).toHaveTextContent('雪绒鸟');
  });

  test('配对里缺少公本时降级成「公本未知」，不崩也不空白', () => {
    const snapshot = snapshotWithHome();
    if (snapshot.home) snapshot.home.layEggCouples = [{ femaleActorId: '7002', maleActorIds: ['7999'] }];
    h.snapshots = [snapshot];
    render(<HomeLand />);

    expect(screen.getByTestId('home-pair-card-list')).toHaveTextContent('公本未知');
  });

  test('刷新说明默认收在问号按钮中，点击后显示并可收起', () => {
    h.snapshots = [snapshotWithHome()];
    render(<HomeLand />);

    expect(screen.queryByRole('button', { name: '家园现状' })).toBeNull();
    expect(screen.queryByTestId('home-title')).toBeNull();
    expect(screen.getByTestId('home-account-summary')).toHaveTextContent('测试甲');
    expect(screen.getByTestId('home-refresh-start')).toBeDisabled();
    expect(screen.queryByRole('note')).toBeNull();
    const hint = document.getElementById('home-refresh-hint');
    expect(hint).toHaveClass('roco-collapse-body');
    expect(hint).toHaveAttribute('data-open', 'false');
    expect(hint).toHaveAttribute('aria-hidden', 'true');
    // 2026-12-22 AC-EXP：外层只做 grid 过渡与定位，内层 roco-collapse-inner 承担气泡视觉
    const hintInner = hint?.querySelector('.roco-collapse-inner');
    expect(hintInner).toBeTruthy();
    expect(hintInner).toHaveTextContent('只在安卓版小布助手安装包内可用');
    expect(hintInner).toHaveClass('rounded-lg');
    expect(hintInner).not.toHaveClass('absolute');

    fireEvent.click(screen.getByTestId('home-refresh-help'));
    expect(screen.getByRole('note')).toHaveTextContent('只在安卓版小布助手安装包内可用');
    expect(hint).toHaveAttribute('data-open', 'true');
    expect(hint).toHaveAttribute('aria-hidden', 'false');
    expect(hintInner).toHaveTextContent('只在安卓版小布助手安装包内可用');
    fireEvent.click(screen.getByTestId('home-refresh-help'));
    expect(screen.queryByRole('note')).toBeNull();
    expect(hint).toHaveAttribute('data-open', 'false');

    // 2026-12-20「第7条先隐藏入口」：页头不再渲染接单上窝入口；刷新家园 2026-12-21 移到账号卡标题行
    expect(screen.queryByTestId('home-view-demands')).toBeNull();
    const header = screen.getByTestId('home-header');
    expect(header.contains(screen.getByTestId('home-refresh'))).toBe(false);
    expect(within(screen.getByTestId(`home-account-${snapshotWithHome().gameId}`)).getByTestId('home-refresh')).toBeTruthy();
    expect(header).not.toHaveTextContent('接单上窝');
  });

  test('刷新提示排在页头下面一行，不挤刷新按钮，也能手动关掉复原', async () => {
    h.snapshots = [snapshotWithHome()];
    const bridge = { startCapture: () => '请先允许小布助手使用 VPN' };
    (window as unknown as { RocoCapture?: unknown }).RocoCapture = bridge;
    try {
      render(<HomeLand />);
      await act(async () => {
        fireEvent.click(screen.getByTestId('home-refresh-start'));
      });

      // 2026-11-23 用户报障：文案原来挤在页头「刷新家园」下面，长句把页头撑宽，
      // 刷新按钮被推到屏幕外、点不回来。现在提示单独一行放在页头下方。
      const message = screen.getByTestId('home-refresh-message');
      expect(message).toHaveTextContent('请先允许小布助手使用 VPN');
      expect(screen.getByTestId('home-header').contains(message)).toBe(false);
      expect(message.parentElement).toBe(screen.getByTestId('home-page'));
      expect(message.className).toContain('max-w-full');

      // 关掉提示，页头恢复成一行
      fireEvent.click(within(message).getByRole('button', { name: '关闭提示' }));
      expect(screen.queryByTestId('home-refresh-message')).toBeNull();
    } finally {
      delete (window as unknown as { RocoCapture?: unknown }).RocoCapture;
    }
  });

  test('家园分页：默认家园现状，只有生蛋记录可切换，接单上窝入口不存在', () => {
    h.snapshots = [snapshotWithHome()];
    render(<HomeLand />);

    expect(screen.queryByTestId('home-title')).toBeNull();
    expect(screen.getByTestId('home-account-summary')).toHaveTextContent('测试甲');
    expect(screen.queryByTestId('home-view-nests')).toBeNull();
    expect(screen.getByTestId('home-pair-card-list')).toBeTruthy();
    expect(screen.queryByTestId('home-view-demands')).toBeNull();
    expect(screen.queryByTestId('home-rail-demands')).toBeNull();
    expect(screen.queryByRole('button', { name: /接单上窝/ })).toBeNull();
    expect(screen.queryByText('接单上窝')).toBeNull();

    fireEvent.click(screen.getByTestId('home-egg-stock'));
    expect(screen.getByTestId('home-title')).toHaveTextContent('生蛋记录');
    expect(screen.getByTestId('home-page')).toHaveAttribute('data-view', 'stock');
    expect(screen.queryByTestId('home-demand-placements')).toBeNull();

    fireEvent.click(screen.getByTestId('home-view-nests'));
    expect(screen.getByTestId('home-pair-card-list')).toBeTruthy();
    expect(window.localStorage.getItem('roco.homeView')).toBe('nests');
  });

  test('旧本地状态 roco.homeView=demands 时进入家园仍落家园现状', () => {
    h.snapshots = [snapshotWithHome()];
    window.localStorage.setItem('roco.homeView', 'demands');
    render(<HomeLand />);

    expect(screen.getByTestId('home-page')).toHaveAttribute('data-view', 'nests');
    expect(screen.getByTestId('home-pair-card-list')).toBeTruthy();
    expect(screen.queryByTestId('home-demand-placements')).toBeNull();
    expect(screen.queryByTestId('home-view-demands')).toBeNull();
    expect(screen.queryByRole('button', { name: /接单上窝/ })).toBeNull();
    expect(screen.queryByText('接单上窝')).toBeNull();
  });

  test('禁止访问本地存储时仍显示家园窝', () => {
    h.snapshots = [snapshotWithHome()];
    const storage = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage is disabled', 'SecurityError');
    });
    try {
      render(<HomeLand />);
      expect(screen.getByTestId('home-pair-cards')).toBeTruthy();
      expect(screen.getByText('母本甲')).toBeTruthy();
    } finally {
      storage.mockRestore();
    }
  });

  test('没导入数据时仍显示空态与导入引导，不出现接单上窝入口', () => {
    render(<HomeLand />);

    expect(screen.queryByTestId('home-view-demands')).toBeNull();
    expect(screen.queryByRole('button', { name: /接单上窝/ })).toBeNull();
    expect(screen.queryByText('接单上窝')).toBeNull();
    expect(screen.getByTestId('empty-state')).toBeTruthy();
    // RV-111：家园默认空态保留 #106 之前的标题与采集/登录引导
    expect(screen.getByTestId('empty-state')).toHaveTextContent('还没有数据');
    expect(screen.getByTestId('empty-state')).toHaveTextContent('到电脑版或安卓版采集一次');
    expect(screen.getByTestId('empty-state')).toHaveTextContent('登录同一账号同步');
    expect(screen.queryByTestId('home-demand-placements')).toBeNull();
  });

  test('全局账号筛选不影响家园现状显示，接单上窝入口仍不可达', () => {
    h.snapshots = [snapshotWithHome()];
    toggleAccount('测试甲');
    render(<HomeLand />);

    expect(screen.getByTestId('home-page')).toHaveAttribute('data-view', 'nests');
    expect(screen.getByTestId('home-pair-card-list')).toBeTruthy();
    expect(screen.queryByTestId('home-view-demands')).toBeNull();
    expect(screen.queryByTestId('home-demand-placements')).toBeNull();
    expect(screen.queryByTestId('home-demand-no-account')).toBeNull();
    expect(screen.queryByTestId('home-demand-scope')).toBeNull();
  });

  test('外部切分页（新手引导）时，saveHomeView(demands) 不把已挂载家园切到接单上窝；stock 照旧', () => {
    h.snapshots = [snapshotWithHome()];
    render(<HomeLand />);

    expect(screen.getByTestId('home-pair-card-list')).toBeTruthy();
    act(() => saveHomeView('demands'));
    expect(screen.getByTestId('home-page')).toHaveAttribute('data-view', 'nests');
    expect(screen.getByTestId('home-pair-card-list')).toBeTruthy();
    expect(screen.queryByTestId('home-title')).toBeNull();
    expect(screen.queryByTestId('home-view-nests')).toBeNull();
    expect(screen.queryByTestId('home-demand-placements')).toBeNull();
    expect(screen.queryByText('接单上窝')).toBeNull();
    expect(window.localStorage.getItem('roco.homeView')).toBe('nests');

    act(() => saveHomeView('stock'));
    expect(screen.getByTestId('home-page')).toHaveAttribute('data-view', 'stock');
    expect(screen.getByTestId('home-title')).toHaveTextContent('生蛋记录');
  });
});

describe('家园横屏（2026-11-24 右侧纵向标题栏）', () => {
  const original = window.matchMedia;
  const setOrientation = (landscape: boolean) => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('landscape') ? landscape : false,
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
    window.localStorage.removeItem('roco.homeView');
  });

  test('账号 / 生蛋记录在右侧标题栏，刷新家园移到主区账号卡标题行右侧，接单上窝入口不存在', () => {
    setOrientation(true);
    h.snapshots = [snapshotWithHome()];
    render(<HomeLand />);

    const rail = screen.getByTestId('home-rail');
    // 顶栏整行让给内容：竖屏那排按钮不再出现
    expect(screen.queryByTestId('home-header')).toBeNull();
    expect(within(rail).getByTestId('home-account-summary')).toHaveTextContent('测试甲');
    expect(within(rail).queryByTestId('home-rail-demands')).toBeNull();
    expect(within(rail).queryByTestId('home-view-demands')).toBeNull();
    expect(within(rail).queryByRole('button', { name: /接单上窝/ })).toBeNull();
    expect(within(rail).queryByText('接单上窝')).toBeNull();
    expect(screen.queryByTestId('home-rail-demands')).toBeNull();
    expect(screen.queryByTestId('home-view-demands')).toBeNull();
    expect(screen.queryByRole('button', { name: /接单上窝/ })).toBeNull();
    expect(screen.queryByText('接单上窝')).toBeNull();
    // 2026-12-21：生蛋记录入口放在右侧栏账号下方，点击切到生蛋记录
    const stock = within(rail).getByTestId('home-rail-stock');
    expect(stock).toHaveTextContent('生蛋记录');
    expect(stock.previousElementSibling).toBe(within(rail).getByTestId('home-account-switcher'));
    // 2026-12-21：刷新家园从右侧栏移到主区账号卡「{label} 的家园」标题行右侧
    const card = screen.getByTestId(`home-account-${snapshotWithHome().gameId}`);
    const refresh = within(card).getByTestId('home-refresh');
    expect(within(refresh).getByTestId('home-refresh-start')).toHaveTextContent('刷新家园');
    expect(within(refresh).getByTestId('home-refresh-help')).toBeTruthy();
    // 刷新入口只出现一次；右侧栏不再重复一份
    expect(screen.getAllByTestId('home-refresh')).toHaveLength(1);
    expect(within(rail).queryByTestId('home-refresh')).toBeNull();
    expect(screen.getByTestId('home-pair-cards')).toBeTruthy();

    fireEvent.click(stock);
    expect(screen.getByTestId('home-page')).toHaveAttribute('data-view', 'stock');
    expect(screen.getByTestId('home-title')).toHaveTextContent('生蛋记录');
  });

  test('右侧标题栏的生蛋记录是按钮样式（白底描边圆角），不再是纯文本项', () => {
    setOrientation(true);
    h.snapshots = [snapshotWithHome()];
    render(<HomeLand />);

    const stock = within(screen.getByTestId('home-rail')).getByTestId('home-rail-stock');
    expect(stock.className).toContain('home-rail-stock');
    expect(stock.className).not.toContain('rail-nav-item');
  });

  test('生蛋记录按钮带入场动画与 hover / 按下反馈，减少动态时关掉', () => {
    const css = readFileSync(resolve(process.cwd(), 'src', 'ui', 'primitives', 'rail.css'), 'utf8');
    const base = /\.rail-aside\s*>\s*\.home-rail-stock\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(base).toMatch(/border:\s*1px solid/);
    expect(base).toMatch(/border-radius:/);
    expect(base).toMatch(/background:/);
    expect(base).toMatch(/box-shadow:/);
    expect(base).toMatch(/animation:\s*home-rail-stock-in\b/);
    expect(css).toMatch(/@keyframes\s+home-rail-stock-in\s*\{/);
    const hover = /\.rail-aside\s*>\s*\.home-rail-stock:hover\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(hover).toMatch(/transform:\s*translateY\(-1px\)/);
    expect(hover).toMatch(/border-color:/);
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.rail-aside\s*>\s*\.home-rail-stock\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(reduced).toMatch(/animation:\s*none/);
    expect(reduced).toMatch(/transform:\s*none/);
  });

  test('横屏 + 旧本地状态 demands：仍落家园现状，右栏没有接单上窝入口', () => {
    setOrientation(true);
    h.snapshots = [snapshotWithHome()];
    window.localStorage.setItem('roco.homeView', 'demands');
    render(<HomeLand />);

    expect(screen.getByTestId('home-page')).toHaveAttribute('data-view', 'nests');
    expect(screen.getByTestId('home-pair-card-list')).toBeTruthy();
    expect(screen.queryByTestId('home-demand-placements')).toBeNull();
    const rail = screen.getByTestId('home-rail');
    expect(within(rail).queryByTestId('home-rail-demands')).toBeNull();
    expect(within(rail).queryByRole('button', { name: /接单上窝/ })).toBeNull();
    expect(screen.queryByText('接单上窝')).toBeNull();
  });

  test('横屏 + 这份数据里没有家园记录：刷新入口仍可点，挂在提示卡标题行右侧', () => {
    setOrientation(true);
    const snapshot = snapshotWithHome();
    snapshot.home = undefined;
    h.snapshots = [snapshot];
    const bridge = { startCapture: () => '' };
    (window as unknown as { RocoCapture?: unknown }).RocoCapture = bridge;
    try {
      render(<HomeLand />);

      // 横屏不渲染顶栏，刷新入口 2026-12-21 移到提示卡标题行右侧
      expect(screen.queryByTestId('home-header')).toBeNull();
      const rail = screen.getByTestId('home-rail');
      expect(within(rail).queryByTestId('home-refresh')).toBeNull();
      const card = screen.getByTestId('home-no-capture');
      const refresh = within(card).getByTestId('home-refresh-start');
      expect(refresh).toBeEnabled();
      expect(refresh).toHaveTextContent('刷新家园');
    } finally {
      delete (window as unknown as { RocoCapture?: unknown }).RocoCapture;
    }
  });

  test('家园账号卡在横屏主区居中显示', () => {
    setOrientation(true);
    h.snapshots = [snapshotWithHome()];
    render(<HomeLand />);
    const card = screen.getByTestId(`home-account-${snapshotWithHome().gameId}`);
    expect(card).toHaveClass('mx-auto', 'w-full', 'max-w-3xl');
  });
});
