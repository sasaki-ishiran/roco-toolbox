import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { EggMatchingHub } from './EggMatchingHub';
import { EggStorePage } from './EggStorePage';
import { deriveEggStoreState } from './eggStoreView';
import { createDemand } from '../../shared/eggMatching';
import { emptyEggWorkflow, type WorkflowEgg } from '../../shared/eggWorkflow';
import { emptyMarketData } from '../market/marketModel';
import { marketStore, resetMarketStoreForTest } from '../market/marketStore';
const mutate = vi.fn().mockResolvedValue(undefined);
const state = { ...emptyEggWorkflow(), demands: [createDemand({ id: 'd', groupId: 'g', demanderAccountId: 'a',
  eggGameId: 3227, natures: ['固执','保守'], body: '大块头', voice: '婉转声', quantity: 2 })] };
vi.mock('./useEggMatching', () => ({ useEggMatching: () => ({ data: { version: 0, state }, loading: false,
  busy: false, error: null, refresh: vi.fn(), mutate }) }));
const props = { groupId: 'g', viewerAccountId: 'a', species: [{ gameId: 3227, eggGameId: 3227, name: '菊花梨',
  key: '3227', number: '1', eggGroups: [2] }], snapshots: [] };
test('uses approved hub levels and species names, with stock as a utility entry', () => {
  const onGoPlan = vi.fn();
  render(<EggMatchingHub {...props} onGoPlan={onGoPlan} />);
  expect(screen.getByText('计划收集')).toBeTruthy();
  expect(screen.getByText('集市')).toBeTruthy();
  expect(screen.getByText('蛋仓')).toBeTruthy();
  expect(screen.getByText('菊花梨')).toBeTruthy();
  expect(screen.queryByText('＋ 添加想收')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '去计划添加' }));
  expect(onGoPlan).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('菊花梨蛋')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /菊花梨/ }));
  expect(screen.getByRole('dialog', { name: '调整需求' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '撤回' })).toBeTruthy();
  expect(screen.queryByText('去旧需求中心')).toBeNull();
  expect(screen.getAllByRole('img',{name:'大块头'}).length).toBeGreaterThan(1);
});

test('EC1d：主列表空态只剩「去计划添加」按钮，点它调用 onGoPlan', () => {
  const onGoPlan = vi.fn();
  // 临时清空需求，让 visible.length === 0，命中「还没有想收的精灵」主列表空态
  const saved = state.demands;
  try {
    (state as { demands: typeof state.demands }).demands = [];
    render(<EggMatchingHub {...props} onGoPlan={onGoPlan} />);
    expect(screen.queryByText('还没有想收的精灵')).toBeNull();
    // 空态里的按钮带 empty-go-import 锚点（页面顶部还有一个同名「去计划添加」入口）
    const btn = screen.getByTestId('empty-go-import');
    expect(btn).toHaveTextContent('去计划添加');
    fireEvent.click(btn);
    expect(onGoPlan).toHaveBeenCalledTimes(1);
  } finally {
    (state as { demands: typeof state.demands }).demands = saved;
  }
});

test('竖屏搜索框与「去计划添加」在同一行', () => {
  render(<EggMatchingHub {...props} onGoPlan={() => {}} />);
  const row = screen.getByTestId('egg-hub-search-row');
  expect(within(row).getByRole('searchbox')).toBeTruthy();
  expect(within(row).getByRole('button', { name: '去计划添加' })).toBeTruthy();
});

test('竖屏五个入口合并为一行：计划收集 / 集市 / 蛋仓 / 货架 / 订单', () => {
  render(<EggMatchingHub {...props} />);
  const nav = screen.getByTestId('egg-hub-nav');
  expect(within(nav).getByTestId('egg-hub-tab-mine')).toHaveTextContent('计划收集');
  expect(within(nav).getByTestId('egg-hub-tab-market')).toHaveTextContent('集市');
  expect(within(nav).getByTestId('egg-hub-entry-stock')).toHaveTextContent('蛋仓');
  expect(within(nav).getByTestId('egg-hub-entry-shelf')).toHaveTextContent('货架');
  expect(within(nav).getByTestId('egg-hub-entry-orders')).toHaveTextContent('订单');
  fireEvent.click(within(nav).getByTestId('egg-hub-entry-stock'));
  // 换蛋页蛋仓必须走新页（EggStorePage），不再渲染旧 EggStockPanel
  expect(screen.getByTestId('egg-store-page')).toBeInTheDocument();
  // 2026-12-09：蛋仓恢复标题行 + 角色切换器，返回由标题行承担
  // 2026-12-09 用户口径：hub 内蛋仓是 tab（五入口保留），不再有二级页标题/角色槽位
  expect(screen.queryByRole('heading', { name: '我的蛋仓' })).toBeNull();
  expect(screen.getByTestId('egg-hub-entry-stock')).toBeTruthy();
  // 2026-12-09 用户口径：蛋仓是 tab，用顶部的「计划收集」离开
  fireEvent.click(screen.getByTestId('egg-hub-tab-mine'));
  fireEvent.click(screen.getByTestId('egg-hub-entry-shelf'));
  expect(screen.queryByTestId('egg-stock-filter-chips')).toBeNull();
  expect(screen.getByTestId('egg-hub-tab-mine')).toBeTruthy();
  fireEvent.click(screen.getByTestId('egg-hub-tab-mine'));
  expect(screen.getByText('菊花梨')).toBeTruthy();
});

/**
 * 用户 07:5x 口述的四条口径（覆盖朋友版的「两行计数 + 小箭头 + 旧标签」）：
 * 1) 一行五个，标签 = 计划收集 / 集市 / 蛋仓 / 货架 / 订单；
 * 2) 计数与名字同一行（不是名字下方）；
 * 3) 蛋仓 / 货架 / 订单 后面的小 `›` 全部去掉。
 */
test('口径：一行五个入口、计数与名字同一行、后面不带 ›', () => {
  render(<EggMatchingHub {...props} />);
  const nav = screen.getByTestId('egg-hub-nav');
  expect(nav.className).toContain('grid-cols-5');
  expect(within(nav).getAllByRole('button')).toHaveLength(5);
  expect(within(nav).queryByText('我的收集')).toBeNull();
  expect(within(nav).queryByText('我的货架')).toBeNull();
  expect(within(nav).queryByText('我的订单')).toBeNull();
  for (const id of ['egg-hub-entry-stock', 'egg-hub-entry-shelf', 'egg-hub-entry-orders']) {
    const button = within(nav).getByTestId(id) as HTMLElement;
    expect(button.textContent).not.toContain('›');
    const kids = [...button.children];
    const label = kids.find(el => el.tagName === 'SPAN');
    const count = kids.find(el => el.tagName === 'B');
    // 同一行 = 标签与数字都是按钮的直接子节点（朋友版把两者包进 flex-col 两行）
    expect(label?.parentElement).toBe(button);
    expect(count?.parentElement).toBe(button);
    expect(kids.some(el => el.className.includes('flex-col'))).toBe(false);
  }
});

test('蛋仓徽标 = 快照总颗数，与蛋仓页列表条数一致', () => {
  const previous = state.eggs;
  state.eggs = [];
  const snapshots = [{
    accountName: '我',
    gameId: 1,
    accountKey: 'uid:1',
    exportedAt: '2026-12-08T00:00:00.000Z',
    importedAt: '2026-12-08T00:00:00.000Z',
    pets: [],
    eggInventoryComplete: true,
    eggs: [
      { petName: '菊花梨', weightGrams: 40_000, obtainedAt: '2026-12-08T00:00:00.000Z', externalEggId: 'e1', speciesPetId: 3227 },
      { petName: '菊花梨', weightGrams: 40_000, obtainedAt: '2026-12-08T00:00:00.000Z', externalEggId: 'e2', speciesPetId: 3227 },
      { petName: '菊花梨', weightGrams: 40_000, obtainedAt: '2026-12-08T00:00:00.000Z', externalEggId: 'e3', speciesPetId: 3227 },
    ],
  }];
  try {
    const derivedForTest = deriveEggStoreState(state, snapshots, 'a');
    expect(derivedForTest.state.eggs).toHaveLength(3);
    expect(derivedForTest.state.eggs[0]).toMatchObject({ accountId: 'a', gameAccountKey: 'uid:1', location: 'bag' });
    const hub = render(<EggMatchingHub {...props} snapshots={snapshots} />);
    expect(screen.getByTestId('egg-hub-entry-stock')).toHaveTextContent('蛋仓3');
    hub.unmount();

    render(
      <EggStorePage
        state={deriveEggStoreState(state, snapshots, 'a').state}
        accountId="a"
        gameAccountKey="uid:1"
        species={props.species}
        busy={false}
        onChange={() => undefined}
      />,
    );
    // 默认「只看可上架」会隐藏未标注的采集蛋；这里验证总数，先展开全量
    fireEvent.click(screen.getByTestId('egg-stock-only-tradable'));
    expect(screen.getAllByTestId('egg-stock-card')).toHaveLength(3);
  } finally {
    state.eggs = previous;
  }
});

test('换蛋默认计划收集；切「集市」显示蛋卡 / 筛选 / 货架入口（不再有需求广场）', async () => {
  const previous = state.eggs;
  state.eggs = [{
    id: 'market-egg',
    accountId: 'a',
    gameAccountKey: 'uid:a',
    accountName: '我',
    eggGameId: 3227,
    nature: '固执',
    body: '大块头',
    voice: '婉转声',
    kind: 'ordinary',
    status: 'available',
    listed: true,
    location: 'bag',
    provenance: 'unknown',
    confidence: 'manual',
    labelSource: 'manual',
    lastConfirmedAt: 0,
  }];
  window.localStorage.clear();
  resetMarketStoreForTest();
  marketStore.set({
    ...emptyMarketData(),
    prices: { 'market-egg': { price: 30, at: 0 } },
  });
  try {
    render(<EggMatchingHub {...props} />);
    expect(screen.getByTestId('egg-hub-tab-mine')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('market-page')).toBeNull();

    fireEvent.click(screen.getByTestId('egg-hub-tab-market'));
    expect(await screen.findByTestId('market-page')).toHaveAttribute('data-embedded', 'true');
    // 不重复大标题和二级 tab
    expect(screen.queryByRole('heading', { name: '集市' })).toBeNull();
    expect(screen.queryByTestId('market-tab-browse')).toBeNull();
    // 2026-12-08 标注：集市子屏不再有「我的货架/我的订单」入口与返回；
    // 这属于集市页自身的收敛，断言在 MarketPage.test.tsx（本 PR 不依赖它）
    expect(screen.getByTestId('market-grid')).toBeInTheDocument();
    expect(screen.getByTestId('market-search')).toBeInTheDocument();

    // 切到货架靠顶部一行里的段
    fireEvent.click(screen.getByTestId('egg-hub-entry-shelf'));
    expect(await screen.findByTestId('market-page')).toHaveAttribute('data-embedded', 'true');
  } finally {
    state.eggs = previous;
    resetMarketStoreForTest();
  }
});


test('a home scene alone syncs its eggs with homeComplete',async()=>{
  mutate.mockClear();mutate.mockResolvedValue(undefined);
  const home={schemaVersion:1 as const,gameId:'1001',capturedAt:'2026-11-17T23:00:00+08:00',
    residents:[{instanceId:'11',baseId:'b',confId:10009,furnitureGuid:'nest1',actorId:'a1',name:'菊花梨',gender:'母' as const}],
    nests:[{furnitureGuid:'nest1',configId:1,nestType:'ordinary' as const,nestName:'普通小窝',residentIds:[]}],
    layEggCouples:[],sceneEggs:[{actorId:'e1',furnitureGuid:'nest1'}],couplesStale:false,snapshotKind:'full' as const};
  const snapshots=[{accountName:'甲',gameId:1001,exportedAt:'2026-11-17T14:00:00Z',importedAt:'2026-11-17T14:00:01Z',pets:[],eggs:[],eggInventoryComplete:true,home}];
  render(<EggMatchingHub {...props} snapshots={snapshots}/>);
  await waitFor(()=>expect(mutate).toHaveBeenCalledTimes(1));
  const action=mutate.mock.calls[0][0];
  expect(action).toMatchObject({type:'stock-sync',complete:true,homeComplete:true});
  expect(action.eggs).toHaveLength(1);
  expect(action.eggs[0]).toMatchObject({location:'home',eggGameId:3011,lastConfirmedAt:Date.parse('2026-11-17T23:00:00+08:00')});
});

test('a failed capture sync is attempted once until the user retries',async()=>{
  mutate.mockClear();mutate.mockRejectedValue(new Error('网络失败'));
  const snapshots=[{accountName:'甲',gameId:1001,exportedAt:'2026-11-16T00:00:00Z',importedAt:'2026-11-16T00:00:01Z',pets:[],eggs:[],eggInventoryComplete:true}];
  const view=render(<EggMatchingHub {...props} snapshots={snapshots}/>);
  await waitFor(()=>expect(mutate).toHaveBeenCalledTimes(1));
  view.rerender(<EggMatchingHub {...props} snapshots={[...snapshots]}/>);
  await new Promise(r=>setTimeout(r,30));
  expect(mutate).toHaveBeenCalledTimes(1);
  mutate.mockResolvedValue(undefined);
});



test('已完成的需求直接平铺显示（2026-12-12 用户标注：移除折叠块）',()=>{
  state.demands.push({...state.demands[0],id:'done',quantity:1,fulfilled:1,status:'fulfilled'});
  const view=render(<EggMatchingHub {...props}/>);
  // 不再有「已完成 · N」折叠块
  expect(screen.queryByText('已完成 · 1')).toBeNull();
  expect(view.container.querySelector('details')).toBeNull();
  // 已完成卡片在「全部」下直接可见
  expect(view.container.querySelector('[data-demand-id="done"]')).toBeTruthy();
  view.unmount();state.demands.pop();
});

test('竖屏：全部/计划中/已完成 三段筛选在搜索框上面（2026-12-12 用户标注）',()=>{
  const view=render(<EggMatchingHub {...props}/>);
  const filter=screen.getByTestId('egg-hub-status-filter');
  const row=screen.getByTestId('egg-hub-search-row');
  expect(filter.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  view.unmount();
});


test('openStock：打开蛋仓屏，标题行有返回与角色切换器',()=>{
  const onStockOpened=vi.fn();
  const view=render(<EggMatchingHub {...props} openStock onStockOpened={onStockOpened}/>);
  expect(onStockOpened).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('egg-store-page')).toBeInTheDocument();
  expect(screen.queryByTestId('egg-stock-filter-chips')).toBeNull();
  expect(screen.queryByRole('heading',{name:'我的蛋仓'})).toBeNull();
  expect(screen.queryByRole('button',{name:'‹ 返回'})).toBeNull();
  expect(screen.getByTestId('egg-hub-entry-stock')).toBeInTheDocument();
  view.unmount();
});

test('openStock + onStockBack：仍保留调用方给的道路（横屏 railBack 用）',()=>{
  const onStockOpened=vi.fn();
  const onStockBack=vi.fn();
  const original = window.matchMedia;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('landscape'), media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  try {
    const view=render(<EggMatchingHub {...props} openStock onStockOpened={onStockOpened} onStockBack={onStockBack} stockBackLabel="返回我的"/>);
    // 2026-12-09 上游口径：返回由标题栏承担（横屏）
    fireEvent.click(screen.getByTestId('egg-stock-rail-back'));
    expect(onStockBack).toHaveBeenCalledTimes(1);
    view.unmount();
  } finally {
    window.matchMedia = original;
  }
});

test('蛋仓屏只走 EggStorePage：家园蛋不进蛋仓，旧「已离开」不出现', () => {
  const previous = state.eggs;
  const stockEgg = (id: string, location: 'bag' | 'home', eggGameId: number): WorkflowEgg => ({
    id,
    accountId: 'a',
    gameAccountKey: 'uid:a',
    accountName: '我',
    eggGameId,
    nature: '固执',
    body: '大块头',
    voice: '婉转声',
    provenance: 'self-bred',
    confidence: 'manual',
    kind: 'ordinary',
    status: 'available',
    listed: false,
    location,
    labelSource: 'manual',
    leftHomeAt: location === 'home' ? 1 : undefined,
  });
  state.eggs = [stockEgg('home-egg', 'home', 3436)];
  try {
    const view = render(<EggMatchingHub {...props} openStock />);
    expect(screen.getByTestId('egg-store-page')).toBeInTheDocument();
    expect(screen.getByTestId('egg-stock-empty')).toBeInTheDocument();
    expect(document.querySelector('[data-egg-id="home-egg"]')).toBeNull();
    expect(screen.queryByText('已离开')).toBeNull();
    view.unmount();
  } finally {
    state.eggs = previous;
  }
});

test('没有 openStock 时停在换蛋主页（不擅自打开蛋仓）',()=>{
  const onStockOpened=vi.fn();
  const view=render(<EggMatchingHub {...props} onStockOpened={onStockOpened}/>);
  expect(screen.queryByTestId('egg-stock-main')).toBeNull();
  expect(onStockOpened).not.toHaveBeenCalled();
  view.unmount();
});

describe('EggMatchingHub 横屏（2026-11-22 三栏）', () => {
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
    window.localStorage.clear();
  });

  test('搜索收进右侧折叠栏，视角与页面入口进标题栏，收起后主区加宽', () => {
    setOrientation(true);
    render(<EggMatchingHub {...props} />);
    const rail = screen.getByTestId('egg-hub-rail');
    expect(within(rail).queryByTestId('egg-hub-rail-title')).toBeNull();
    expect(within(rail).getByTestId('egg-hub-tab-mine')).toHaveAttribute('aria-pressed', 'true');
    expect(within(rail).getByTestId('egg-hub-tab-market')).toHaveTextContent('集市');
    const filters = screen.getByTestId('egg-hub-filters');
    expect(within(filters).getByRole('searchbox')).toBeTruthy();
    expect(within(filters).queryByText('集市')).toBeNull();
    // 2026-12-08 用户标注：蛋仓 / 货架 / 订单的计数搬进右侧标题栏，主区不再重复一行
    expect(within(rail).getByTestId('egg-hub-entries')).toBeTruthy();
    expect(within(rail).getByTestId('egg-hub-entry-stock')).toHaveTextContent('蛋仓');
    expect(within(rail).getByTestId('egg-hub-entry-shelf')).toHaveTextContent('货架');
    expect(within(rail).getByTestId('egg-hub-entry-orders')).toHaveTextContent('订单');
    expect(within(screen.getByTestId('egg-hub-main')).queryByTestId('egg-hub-entries')).toBeNull();
    expect(within(screen.getByTestId('egg-hub-main')).getByText('菊花梨')).toBeTruthy();

    fireEvent.click(within(rail).getByTestId('egg-hub-rail-toggle'));
    // 2026-12-18 ANIM1：筛选列常驻 DOM 做滑出动画，收起态用 data-collapsed + visibility 隐藏
    expect(screen.getByTestId('egg-hub-filters')).toHaveAttribute('data-collapsed', 'true');
    expect(screen.getByTestId('egg-hub-scope')).toHaveAttribute('data-collapsed', 'true');
    expect(window.localStorage.getItem('roco.swapRailCollapsed')).toBe('1');

  });

  test('横屏进蛋仓：右侧换蛋标题栏保留，蛋仓高亮，标题栏还能切回计划收集', () => {
    setOrientation(true);
    const previous = state.eggs;
    state.eggs = [{
      id: 'stock-egg',
      accountId: 'a',
      gameAccountKey: '',
      accountName: '我',
      eggGameId: 3227,
      nature: '固执',
      body: '大块头',
      voice: '婉转声',
      kind: 'ordinary',
      status: 'available',
      listed: false,
      location: 'bag',
      provenance: 'self-bred',
      confidence: 'manual',
      labelSource: 'manual',
      parents: {
        mother: { id: 'm-1', gameId: 3227, name: '母本', nature: '开朗', body: '大块头', voice: '婉转声' },
        confirmed: true,
      },
      lastConfirmedAt: 0,
    }];
    try {
      render(<EggMatchingHub {...props} snapshots={[{ accountName: '我', gameId: 1, accountKey: 'uid:1', exportedAt: '2026-12-08T00:00:00.000Z', importedAt: '2026-12-08T00:00:00.000Z', pets: [], eggInventoryComplete: true, eggs: [{ petName: '菊花梨', weightGrams: 40_000, obtainedAt: '2026-12-08T00:00:00.000Z', externalEggId: 'e1', speciesPetId: 3227 }] }]} />);
      fireEvent.click(screen.getByTestId('egg-hub-entry-stock'));

      expect(screen.getByTestId('egg-store-page')).toHaveClass('egg-store-landscape-shell');
      const rail = screen.getByTestId('egg-hub-rail');
      expect(within(rail).getByTestId('egg-hub-entry-stock')).toHaveAttribute('aria-pressed', 'true');
      expect(within(rail).getByTestId('egg-hub-tab-mine')).toHaveAttribute('aria-pressed', 'false');
      expect(within(rail).getByTestId('egg-hub-tab-market')).toHaveAttribute('aria-pressed', 'false');
      expect(within(rail).getByTestId('egg-hub-rail-toggle')).toHaveTextContent('收起筛选');

      // 蛋卡上方控件全在右侧筛选列；主区只留蛋卡网格
      const side = screen.getByTestId('egg-store-side-filters');
      expect(within(side).getByTestId('egg-store-tabs')).toBeTruthy();
      expect(within(side).getByTestId('egg-stock-search')).toBeTruthy();
      expect(within(side).getByTestId('egg-batch-list')).toBeTruthy();
      expect(within(side).getByTestId('egg-stock-only-tradable')).toBeTruthy();
      expect(within(side).getByTestId('egg-stock-tools-toggle')).toBeTruthy();
      expect(within(side).queryByTestId('egg-stock-grid')).toBeNull();
      // 测试蛋未满可上架条件：关掉「只看可上架」让卡片进入网格
      fireEvent.click(within(side).getByTestId('egg-stock-only-tradable'));
      const main = screen.getByTestId('egg-store-main');
      expect(within(main).getByTestId('egg-stock-grid')).toBeTruthy();
      expect(within(main).queryByTestId('egg-store-tabs')).toBeNull();
      expect(within(main).queryByTestId('egg-stock-search')).toBeNull();
      expect(within(main).queryByTestId('egg-batch-list')).toBeNull();

      // 标题栏的「收起筛选」收起整列，主区加宽；再点一次恢复
      fireEvent.click(within(rail).getByTestId('egg-hub-rail-toggle'));
      const collapsedSide = screen.getByTestId('egg-store-side-filters');
      expect(collapsedSide).toHaveAttribute('data-open', 'false');
      expect(collapsedSide).toHaveAttribute('inert');
      expect(screen.getByTestId('egg-store-page')).toHaveAttribute('data-collapsed', 'true');
      fireEvent.click(screen.getByTestId('egg-hub-rail-toggle'));
      expect(screen.getByTestId('egg-store-side-filters')).toHaveAttribute('data-open', 'true');
      expect(screen.getByTestId('egg-store-side-filters')).not.toHaveAttribute('inert');

      fireEvent.click(within(rail).getByTestId('egg-hub-tab-mine'));
      expect(screen.queryByTestId('egg-store-page')).toBeNull();
      expect(screen.getByTestId('egg-hub-tab-mine')).toHaveAttribute('aria-pressed', 'true');

      fireEvent.click(screen.getByTestId('egg-hub-entry-stock'));
      const stockRailAgain = screen.getByTestId('egg-hub-rail');
      fireEvent.click(within(stockRailAgain).getByTestId('egg-hub-tab-market'));
      expect(screen.queryByTestId('egg-store-page')).toBeNull();
      expect(screen.getByTestId('egg-hub-tab-market')).toHaveAttribute('aria-pressed', 'true');
    } finally {
      state.eggs = previous;
    }
  });
});
