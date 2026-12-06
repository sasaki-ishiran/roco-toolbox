import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { EggMatchingHub } from './EggMatchingHub';
import { createDemand } from '../../shared/eggMatching';
import { act } from '@testing-library/react';
import { emptyEggWorkflow } from '../../shared/eggWorkflow';
import { resetMarketStoreForTest } from '../market/marketStore';
const mutate = vi.fn().mockResolvedValue(undefined);
const state = { ...emptyEggWorkflow(), demands: [createDemand({ id: 'd', groupId: 'g', demanderAccountId: 'a',
  eggGameId: 3227, natures: ['固执','保守'], body: '大块头', voice: '婉转声', quantity: 2 })] };
vi.mock('./useEggMatching', () => ({ useEggMatching: () => ({ data: { version: 0, state }, loading: false,
  busy: false, error: null, refresh: vi.fn(), mutate }) }));
const props = { groupId: 'g', viewerAccountId: 'a', species: [{ gameId: 3227, eggGameId: 3227, name: '菊花梨',
  key: '3227', number: '1', eggGroups: [2] }], members: [{ accountId: 'a', displayName: '我' }], snapshots: [] };
test('2026-12-07 页头：四个入口合并成一个四段控件，同款样式且跳转正常', () => {
  render(<EggMatchingHub {...props} />);
  const header = screen.getByTestId('egg-hub-header');
  expect(header.children).toHaveLength(4);
  expect(within(header).getByTestId('egg-hub-tab-mine')).toHaveAttribute('aria-pressed', 'true');
  expect(within(header).getByTestId('egg-hub-tab-market')).toHaveAttribute('aria-pressed', 'false');
  expect(within(header).getByTestId('egg-hub-page-stock')).toHaveTextContent('蛋仓');
  expect(within(header).getByTestId('egg-hub-page-tasks')).toHaveTextContent('我的换蛋');
  // 四段同一套样式（同圆角、同分段底色容器），不再是描边按钮
  for (const id of ['egg-hub-tab-mine', 'egg-hub-tab-market', 'egg-hub-page-stock', 'egg-hub-page-tasks']) {
    const segment = within(header).getByTestId(id);
    expect(segment.className).toContain('rounded-md');
    expect(segment.className).not.toContain('border');
  }
  fireEvent.click(within(header).getByTestId('egg-hub-page-stock'));
  // 2026-12-07：不跳转新屏——页头常驻、蛋仓段点亮、没有返回按钮
  expect(screen.getByTestId('egg-hub-header')).toBeTruthy();
  expect(screen.getByTestId('egg-hub-page-stock')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('button', { name: '‹ 返回' })).toBeNull();
  expect(screen.getByTestId('egg-stock-filter-chips')).toBeTruthy();
  // 点「我的收集」就地切回，不需要返回按钮
  fireEvent.click(screen.getByTestId('egg-hub-tab-mine'));
  expect(screen.getByTestId('egg-hub-search-row')).toBeTruthy();
});

test('2026-12-07 搜索行：搜索框与「去计划添加」在同一行，且新建入口没被删', () => {
  const onGoPlan = vi.fn();
  render(<EggMatchingHub {...props} onGoPlan={onGoPlan} />);
  const row = screen.getByTestId('egg-hub-search-row');
  const input = within(row).getByRole('searchbox');
  const action = within(row).getByRole('button', { name: '去计划添加' });
  // AC-6：同一个 flex 行、同一个父节点
  expect(input.closest('[data-testid="egg-hub-search-row"]')).toBe(row);
  expect(action.closest('[data-testid="egg-hub-search-row"]')).toBe(row);
  fireEvent.click(action);
  expect(onGoPlan).toHaveBeenCalledTimes(1);
  // AC-6：搜索仍能过滤
  fireEvent.change(input, { target: { value: '菊花梨' } });
  expect(screen.getByText('菊花梨')).toBeTruthy();
  fireEvent.change(input, { target: { value: '不存在' } });
  expect(screen.getByText('还没有想收的精灵')).toBeTruthy();
});

test('uses approved hub levels and species names, with stock and tasks as utility entries', () => {
  const onGoPlan = vi.fn();
  render(<EggMatchingHub {...props} onGoPlan={onGoPlan} />);
  expect(screen.getByText('我的收集')).toBeTruthy();
  expect(screen.getByText('集市')).toBeTruthy();
  expect(screen.getByText('蛋仓')).toBeTruthy();
  expect(screen.getByText('菊花梨')).toBeTruthy();
  expect(screen.queryByText('＋ 添加想收')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '去计划添加' }));
  expect(onGoPlan).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('菊花梨蛋')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /菊花梨/ }));
  expect(screen.getByRole('dialog', { name: '需求详情' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '调整需求' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '撤回' })).toBeTruthy();
  expect(screen.queryByText('去旧需求中心')).toBeNull();
  expect(screen.getAllByRole('img',{name:'大块头'}).length).toBeGreaterThan(1);
});

test('换蛋默认我的收集；切「集市」显示蛋卡 / 筛选 / 我的挂单入口（不再有组内广场）', async () => {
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
    lastConfirmedAt: 0,
  }];
  window.localStorage.clear();
  resetMarketStoreForTest();
  try {
    render(<EggMatchingHub {...props} />);
    expect(screen.getByTestId('egg-hub-tab-mine')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('market-page')).toBeNull();

    fireEvent.click(screen.getByTestId('egg-hub-tab-market'));
    expect(await screen.findByTestId('market-page')).toHaveAttribute('data-embedded', 'true');
    // 不重复大标题和二级 tab
    expect(screen.queryByRole('heading', { name: '集市' })).toBeNull();
    expect(screen.queryByTestId('market-tab-browse')).toBeNull();
    expect(screen.getByTestId('market-entry-mine')).toBeInTheDocument();
    expect(screen.getByTestId('market-entry-orders')).toBeInTheDocument();
    expect(screen.getByTestId('market-grid')).toBeInTheDocument();
    expect(screen.getByTestId('market-search')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('market-entry-mine'));
    // 2026-12-07：我的挂单改悬浮窗，不再切走集市列表
    expect(screen.getByTestId('market-entries-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('market-grid')).toBeInTheDocument();
  } finally {
    state.eggs = previous;
  }
});

test('收到别人意向时卡片写明谁想换，不使用模糊占用提示', () => {
  const data = state as typeof state & { trades: unknown[] };
  data.trades = [{
    id: 'incoming',
    groupId: 'g',
    demandId: 'd',
    supplierAccountId: 'b',
    demanderAccountId: 'a',
    give: {
      id: 'egg-b',
      accountId: 'b',
      gameAccountKey: 'uid:b',
      eggGameId: 3227,
      nature: '固执',
      body: '大块头',
      voice: '婉转声',
      kind: 'ordinary',
      status: 'available',
      listed: true,
      provenance: 'unknown',
      confidence: 'manual',
      labelSource: 'unknown',
    },
    receive: null,
    type: 'spot',
    status: 'proposed',
    placed: false,
    createdAt: 1,
    initiatorAccountId: 'b',
  }];
  try {
    render(<EggMatchingHub {...props} members={[...props.members, { accountId: 'b', displayName: '小布' }]} />);
    expect(screen.getByText('小布想换')).toBeTruthy();
    expect(screen.queryByText(/已被其他交换占用/)).toBeNull();
    expect(screen.queryByText(/需求已满/)).toBeNull();
  } finally {
    data.trades = [];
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

test('my demand lists who has eggs and who can hatch, then opens their needs',()=>{
  const line={id:'l',accountId:'b',eggGameId:3227,nature:'固执',body:'大块头' as const,voice:'婉转声' as const,gameAccountKey:'uid:2',motherId:'m',fatherId:'f'};
  const data=state as typeof state & {lines:typeof line[]};data.lines=[line];
  render(<EggMatchingHub {...props} members={[...props.members,{accountId:'b',displayName:'乙'}]}/>);
  fireEvent.click(screen.getByRole('button',{name:/菊花梨/}));
  expect(screen.getByText('组内现蛋')).toBeTruthy();
  expect(screen.getByText('组内能帮我孵')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'看他的需求'}));
  expect(screen.getByRole('dialog',{name:'我能满足他的需求'})).toBeTruthy();
  expect(screen.getByRole('button',{name:'我的收集'}).getAttribute('aria-pressed')).toBe('true');
  data.lines=[];
});

test('demander picks my own egg for the peer and confirms before the trade is sent',()=>{
  mutate.mockClear();
  state.demands.push(createDemand({id:'d2',groupId:'g',demanderAccountId:'b',eggGameId:3227,natures:['固执'],body:'',voice:'',quantity:1}));
  const base={eggGameId:3227,nature:'固执',body:'大块头' as const,voice:'婉转声' as const,
    kind:'ordinary' as const,status:'available' as const,listed:true,provenance:'unknown' as const,confidence:'manual' as const,labelSource:'unknown' as const};
  const data=state as typeof state & {eggs:(typeof base & {id:string;accountId:string;gameAccountKey:string})[]};
  data.eggs=[{...base,id:'mine',accountId:'a',gameAccountKey:'uid:1'},{...base,id:'theirs',accountId:'b',gameAccountKey:'uid:2'}];
  render(<EggMatchingHub {...props} members={[...props.members,{accountId:'b',displayName:'乙'}]}/>);
  fireEvent.click(screen.getByRole('button',{name:/菊花梨/}));
  fireEvent.click(screen.getByRole('button',{name:'看他的需求'}));
  expect(screen.getByRole('dialog',{name:'我能满足他的需求'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'选这颗'}));
  expect(screen.getByRole('dialog',{name:'发起换蛋'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'确认发起'}));
  expect(mutate).toHaveBeenCalledTimes(1);
  expect(mutate.mock.calls[0][0]).toMatchObject({type:'request',supplierAccountId:'b'});
  data.eggs=[];state.demands.length=1;
});

test('completed collections remain accessible in a collapsed history',()=>{
  state.demands.push({...state.demands[0],id:'done',quantity:1,fulfilled:1,status:'fulfilled'});
  const view=render(<EggMatchingHub {...props}/>);
  const history=screen.getByText('已完成 · 1').closest('details');
  expect(history).toBeTruthy();
  expect(history?.open).toBe(false);
  expect(history?.querySelector('[data-demand-id="done"]')).toBeTruthy();
  view.unmount();state.demands.pop();
});

test('retry also retries a failed published-line sync',async()=>{
  mutate.mockClear();mutate.mockRejectedValueOnce(new Error('产线网络失败')).mockResolvedValue(undefined);
  const data=state as typeof state & {lines:{id:string;accountId:string}[]};data.lines=[{id:'old',accountId:'a',eggGameId:3227,nature:'',body:'',voice:'',gameAccountKey:'uid:1',motherId:'m',fatherId:'f'}];
  const view=render(<EggMatchingHub {...props}/>);
  await waitFor(()=>expect(screen.getByRole('button',{name:'重试同步'})).toBeTruthy());
  await act(async()=>fireEvent.click(screen.getByRole('button',{name:'重试同步'})));
  await waitFor(()=>expect(mutate).toHaveBeenCalledTimes(2));
  view.unmount();data.lines=[];
});

test('openStock：从「我的」直达到蛋仓时直接打开蛋仓，并回报已消费',()=>{
  const onStockOpened=vi.fn();
  const view=render(<EggMatchingHub {...props} openStock onStockOpened={onStockOpened}/>);
  // 2026-12-07：蛋仓不再是「跳转新屏」——页头常驻、蛋仓段点亮、没有返回按钮
  expect(screen.queryByText('‹ 返回')).toBeNull();
  expect(screen.getByTestId('egg-hub-page-stock')).toHaveAttribute('aria-pressed','true');
  expect(screen.getByTestId('egg-stock-filter-chips')).toBeTruthy();
  expect(onStockOpened).toHaveBeenCalledTimes(1);
  view.unmount();
});

test('openStock + onStockBack：竖屏不再给返回按钮，点「我的收集」就地切回',()=>{
  const onStockOpened=vi.fn();
  const onStockBack=vi.fn();
  const view=render(<EggMatchingHub {...props} openStock onStockOpened={onStockOpened} onStockBack={onStockBack} stockBackLabel="返回我的"/>);
  expect(screen.queryByRole('button',{name:'‹ 返回'})).toBeNull();
  expect(onStockBack).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('egg-hub-tab-mine'));
  expect(screen.getByTestId('egg-hub-search-row')).toBeTruthy();
  expect(screen.queryByTestId('egg-stock-filter-chips')).toBeNull();
  view.unmount();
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
    expect(within(rail).getByTestId('egg-hub-page-stock')).toBeTruthy();
    expect(within(rail).getByTestId('egg-hub-page-tasks')).toBeTruthy();
    expect(within(screen.getByTestId('egg-hub-main')).getByText('菊花梨')).toBeTruthy();

    fireEvent.click(within(rail).getByTestId('egg-hub-rail-toggle'));
    expect(screen.queryByTestId('egg-hub-filters')).toBeNull();
    expect(screen.getByTestId('egg-hub-scope')).toHaveAttribute('data-collapsed', 'true');
    expect(window.localStorage.getItem('roco.swapRailCollapsed')).toBe('1');

  });
});
