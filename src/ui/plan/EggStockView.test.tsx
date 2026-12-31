import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as motherGroupsApi from '../../api/motherGroups';
import type { AccountSnapshot } from '../../domain/parseBackup';
import type { BirthRecord } from '../../shared/birthLog';
import { readCurrentGroupId, saveCurrentGroupId } from '../motherGroupStore';
import { EggStockView, parentPoolOf } from './EggStockView';

test('选择亲本候选池用蛋集合的 gameAccountKey 收口，不拿 app UUID 去比 uid', () => {
  const snapshotOf = (key: string, captureId: string): AccountSnapshot => ({
    accountKey: key,
    accountName: key,
    pets: [{ captureId, gameId: 3001, name: captureId, gender: '母', nature: '平和' }],
  } as unknown as AccountSnapshot);

  // me 是应用账号 UUID 时，调用方先从 stockEggsOf 拿到 uid:...，这里传的是该账号实际的角色 key。
  const pool = parentPoolOf(
    [snapshotOf('uid:a1', 'a1-pet'), snapshotOf('uid:b1', 'b1-pet')],
    ['uid:a1'],
  );
  expect(pool.map((pet) => pet.id)).toEqual(['a1-pet']);
  expect(pool.map((pet) => pet.id)).not.toContain('b1-pet');

  const characterPool = parentPoolOf(
    [snapshotOf('uid:a1', 'a1-pet'), snapshotOf('uid:a2', 'a2-pet')],
    ['uid:a1', 'uid:a2'],
    'uid:a1',
  );
  expect(characterPool.map((pet) => pet.id)).toEqual(['a1-pet']);
  expect(characterPool.map((pet) => pet.id)).not.toContain('a2-pet');
});

test('家园入口只渲染生蛋记录：无四个蛋仓 tab / 待标注 / 蛋卡 / 批量上架', async () => {
  h.eggs = [{
    ...eggOf('pending', 'uid:1'),
    labelSource: 'system', voice: 'unknown', parents: undefined,
  }];
  render(<SlotHarness />);
  expect(await screen.findAllByTestId('birth-record')).toHaveLength(2);
  expect(screen.queryByTestId('egg-store-tabs')).toBeNull();
  expect(screen.queryByTestId('egg-store-tab-stock-all')).toBeNull();
  expect(screen.queryByTestId('egg-store-tab-pending')).toBeNull();
  expect(screen.queryByTestId('egg-stock-card')).toBeNull();
  expect(screen.queryByTestId('egg-batch-list')).toBeNull();
  expect(screen.queryByTestId('egg-stock-only-tradable')).toBeNull();
});

/** jsdom 没有 matchMedia：横屏用例给一份方向判定。 */
const setLandscape = (landscape: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('landscape') ? landscape : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
};

/**
 * 小组接口按用例返回：这里 mock 的是**服务端**，不 mock `useMotherGroups`。
 * 线上 bug 的根因就是「本机偏好 ≠ 群组成员关系」，只有让真实 hook 跑起来
 * （本地没记住组 ID、服务端却返回了组）才测得到。
 */
vi.mock('../../api/motherGroups', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/motherGroups')>();
  return {
    ...actual,
    listMotherGroups: vi.fn(),
    getMotherGroup: vi.fn(),
  };
});

/** 手动配对走真实网络会在无令牌时收到 401 并 clearSession，异步污染后续用例；这里固定为空列表。 */
vi.mock('../../api/manualPairs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/manualPairs')>();
  return {
    ...actual,
    fetchManualPairs: vi.fn().mockResolvedValue([]),
    putManualPair: vi.fn(),
    deleteManualPair: vi.fn(),
  };
});

const summary = { id: 'g1', name: '周末互换', ownerAccountId: 'acc-1', memberCount: 1 };

const detail = {
  group: { id: 'g1', name: '周末互换', ownerAccountId: 'acc-1', createdAt: 1 },
  members: [{ accountId: 'acc-1', displayName: '甲', joinedAt: 1, resourceRevision: 0, resource: null }],
};

const h = vi.hoisted(() => ({ eggs: [] as Array<Record<string, unknown>>, birthLog: [] as BirthRecord[] }));

const eggOf = (id: string, gameAccountKey: string, accountName?: string, eggGameId = 3227): Record<string, unknown> => ({
  id, accountId: 'acc-1', gameAccountKey, ...(accountName ? { accountName } : {}),
  eggGameId, nature: '固执', body: '大块头', voice: '婉转声', kind: 'ordinary',
  status: 'available', listed: false, provenance: 'unknown', confidence: 'manual',
  labelSource: 'manual', location: 'bag', lastConfirmedAt: 1,
  parents: {
    mother: { id: `mother-${id}`, gameId: eggGameId, name: '母本', nature: '固执', body: '大块头', voice: '婉转声' },
  },
});

const birthOf = (id: string, gameAccountKey: string, overrides: Partial<BirthRecord> = {}): BirthRecord => ({
  id,
  accountId: 'acc-1',
  gameAccountKey,
  eggGameId: 3227,
  nestKey: `nest-${id}`,
  parents: {
    mother: { id: `m-${id}`, gameId: 3001, name: '', nature: '平和', body: '大块头', voice: '婉转声' },
  },
  greenNest: true,
  firstSeenAt: Date.UTC(2026, 11, 18, 1, 0),
  lastConfirmedAt: Date.UTC(2026, 11, 18, 1, 0),
  takenAt: Date.UTC(2026, 11, 18, 2, 0),
  takenAtSource: 'patrol',
  takenAtApprox: true,
  ...overrides,
});

const snapshotOf = (gameId: number, accountName: string): AccountSnapshot => ({
  accountName,
  gameId,
  accountKey: `uid:${gameId}`,
  exportedAt: '2026-11-23T00:00:00.000Z',
  importedAt: '2026-11-23T00:00:00.000Z',
  pets: [],
  eggs: [],
});

vi.mock('./useEggMatching', () => ({
  useEggMatching: () => ({
    data: { version: 1, state: { demands: [], eggs: h.eggs, birthLog: h.birthLog, lines: [], trades: [] } },
    loading: false,
    busy: false,
    error: null,
    refresh: vi.fn(),
    mutate: vi.fn().mockResolvedValue(undefined),
  }),
}));

/** 蛋仓屏在真实页面里由 Home 提供标题行的插槽；这里复刻同一份结构。 */
function SlotHarness({ snapshots = [] as readonly AccountSnapshot[] }: { snapshots?: readonly AccountSnapshot[] }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <div>
      <div data-testid="header-slot" ref={setSlot} />
      <EggStockView snapshots={snapshots} headerSlot={slot} />
    </div>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  // 已登录（身份是 localStorage 里的一行，不 mock 会话模块）
  window.localStorage.setItem('roco.accountId', 'acc-1');
  vi.mocked(motherGroupsApi.listMotherGroups).mockResolvedValue([summary]);
  vi.mocked(motherGroupsApi.getMotherGroup).mockResolvedValue(detail);
  h.eggs = [eggOf('e1', 'uid:1', '阿甲'), eggOf('e2', 'uid:1', '阿甲', 3436)];
  h.birthLog = [birthOf('birth-a1', 'uid:1'), birthOf('birth-a2', 'uid:1'), birthOf('birth-b1', 'uid:2')];
});

afterEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

test('账号 UUID 与快照 uid 混用：生蛋记录角色下拉显示快照账号名，不裸露 UUID', async () => {
  const uuid = '1597217b-8757-4577-9a20-31feb4cc5f66';
  window.localStorage.setItem('roco.accountId', uuid);
  saveCurrentGroupId(uuid, 'g1');
  h.eggs = [{ ...eggOf('e1', 'uid:1'), accountId: uuid }];
  h.birthLog = [birthOf('a1', 'uid:1', { accountId: uuid })];
  render(<SlotHarness snapshots={[snapshotOf(1, '阿甲')]} />);
  await screen.findByTestId('birth-record');
  const select = await within(screen.getByTestId('header-slot')).findByRole('combobox', { name: '按游戏角色筛选' }) as HTMLSelectElement;
  expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual(['阿甲（1）']);
  expect(document.body.textContent).not.toContain(uuid);
});

test('家园生蛋记录：无账号选择器 / 蛋仓 tab，只有生蛋记录内容', async () => {
  render(<SlotHarness />);
  await screen.findAllByTestId('birth-record');
  expect(screen.queryByTestId('egg-store-account')).toBeNull();
  expect(screen.queryByTestId('egg-store-tabs')).toBeNull();
  expect(screen.queryByTestId('egg-store-tab-pending')).toBeNull();
  expect(screen.queryByTestId('egg-stock-card')).toBeNull();
});

test('有小组时家园屏原样显示该角色的生蛋记录（不显示蛋仓列表）', async () => {
  saveCurrentGroupId('acc-1', 'g1');
  render(<EggStockView snapshots={[]} />);
  expect(await screen.findAllByTestId('birth-record')).toHaveLength(2);
  expect(screen.queryAllByTestId('egg-stock-card')).toHaveLength(0);
});

test('本地没记住作用域 ID、服务端有数据：照样渲染生蛋记录，不出现空态', async () => {
  // 线上场景：账号在组里，但这台设备从没进过组内广场 → localStorage 没有当前组
  expect(readCurrentGroupId('acc-1')).toBeNull();
  render(<EggStockView snapshots={[]} />);
  expect(await screen.findAllByTestId('birth-record')).toHaveLength(2);
  expect(screen.queryByTestId('egg-stock-need-group')).toBeNull();
  // 回落到的组要记住，下次进来不用再等列表
  expect(readCurrentGroupId('acc-1')).toBe('g1');
});

test('服务端一个作用域都没有：给重试出口，不再引导去别处', async () => {
  vi.mocked(motherGroupsApi.listMotherGroups).mockResolvedValue([]);
  render(<EggStockView snapshots={[]} />);
  expect(await screen.findByTestId('egg-stock-need-group')).toBeTruthy();
  expect(screen.getByRole('button', { name: '重新同步' })).toBeTruthy();
  expect(document.body.textContent).not.toContain('小组');
});

test('蛋仓数据还在加载时只说读取中，不先闪空态', async () => {
  let resolveList!: (value: typeof summary[]) => void;
  vi.mocked(motherGroupsApi.listMotherGroups).mockReturnValue(
    new Promise<typeof summary[]>((resolve) => { resolveList = resolve; }),
  );
  render(<EggStockView snapshots={[]} />);
  expect(screen.getByTestId('egg-stock-loading-groups')).toBeTruthy();
  expect(screen.queryByTestId('egg-stock-need-group')).toBeNull();
  await act(async () => { resolveList([summary]); });
  expect(await screen.findAllByTestId('birth-record')).toHaveLength(2);
});

test('数据读失败：不说没有蛋仓，给重试', async () => {
  vi.mocked(motherGroupsApi.listMotherGroups).mockRejectedValue(new Error('网络连接失败，请检查网络后重试'));
  render(<EggStockView snapshots={[]} />);
  expect(await screen.findByTestId('egg-stock-group-error')).toBeTruthy();
  expect(screen.queryByTestId('egg-stock-need-group')).toBeNull();
});

test('没登录时提示先登录，不渲染蛋仓列表', async () => {
  window.localStorage.removeItem('roco.accountId');
  const onGoAccount = vi.fn();
  render(<EggStockView snapshots={[]} onGoAccount={onGoAccount} />);
  expect(screen.getByTestId('egg-stock-need-account')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '去登录' }));
  expect(onGoAccount).toHaveBeenCalledTimes(1);
  expect(screen.queryAllByTestId('egg-stock-card')).toHaveLength(0);
  expect(screen.queryAllByTestId('birth-record')).toHaveLength(0);
  expect(screen.queryByTestId('egg-stock-need-group')).toBeNull();
});

test('角色切换：一次只显示一个角色生蛋记录，选项带蛋数，默认第一个', async () => {
  h.eggs = [eggOf('a1', 'uid:1', '阿甲'), eggOf('a2', 'uid:1', '阿甲', 3436), eggOf('b1', 'uid:2', '阿乙')];
  h.birthLog = [birthOf('a1-birth', 'uid:1'), birthOf('a2-birth', 'uid:1'), birthOf('b1-birth', 'uid:2')];
  render(<SlotHarness />);
  // 默认落在第一个角色（阿甲）的生蛋记录上，不再有「全部角色」
  expect(await screen.findAllByTestId('birth-record')).toHaveLength(2);
  expect(screen.getAllByTestId('birth-record').map((row) => row.getAttribute('data-record-id')))
    .toEqual(['a1-birth', 'a2-birth']);
  const slot = screen.getByTestId('header-slot');
  const select = await within(slot).findByRole('combobox', { name: '按游戏角色筛选' }) as HTMLSelectElement;
  expect(select.value).toBe('uid:1');
  expect(within(select).getAllByRole('option').map((option) => option.textContent))
    .toEqual(['阿甲（2）', '阿乙（1）']);
  expect(within(select).queryByRole('option', { name: '全部角色' })).toBeNull();
  fireEvent.change(select, { target: { value: 'uid:2' } });
  expect(screen.getAllByTestId('birth-record')).toHaveLength(1);
  expect(screen.getByTestId('birth-record')).toHaveAttribute('data-record-id', 'b1-birth');
});

test('默认展示账号角色列表的第一个（主号）：主号没蛋/没记录也不落到别的角色', async () => {
  h.eggs = [eggOf('b1', 'uid:2', '阿乙')];
  h.birthLog = [birthOf('b1-birth', 'uid:2')];
  render(<SlotHarness snapshots={[snapshotOf(1, '阿甲'), snapshotOf(2, '阿乙')]} />);
  // 主号阿甲没有生蛋记录：屏幕应停在他身上并说明，不是自动跳到有记录的阿乙
  expect(await screen.findByText('还没有生蛋记录')).toBeTruthy();
  expect(screen.queryAllByTestId('birth-record')).toHaveLength(0);
  const select = await within(screen.getByTestId('header-slot')).findByRole('combobox', { name: '按游戏角色筛选' }) as HTMLSelectElement;
  expect(select.value).toBe('uid:1');
  expect(within(select).getAllByRole('option').map((option) => option.textContent))
    .toEqual(['阿甲（0）', '阿乙（1）']);
});

test('蛋上没带角色名：用本机快照里的账号名顶上，顺序仍按账号列表', async () => {
  h.eggs = [eggOf('a1', 'uid:1', '阿甲'), eggOf('b1', 'uid:2')];
  render(<SlotHarness snapshots={[snapshotOf(2, '阿乙')]} />);
  expect(await screen.findAllByTestId('birth-record')).toHaveLength(1);
  const select = await within(screen.getByTestId('header-slot')).findByRole('combobox', { name: '按游戏角色筛选' }) as HTMLSelectElement;
  expect(select.value).toBe('uid:2');
  expect(within(select).getAllByRole('option').map((option) => option.textContent))
    .toEqual(['阿乙（1）', '阿甲（1）']);
});

test('只有一个游戏角色：仍显示当前角色，点开可确认', async () => {
  render(<SlotHarness />);
  expect(await screen.findAllByTestId('birth-record')).toHaveLength(2);
  const select = await within(screen.getByTestId('header-slot')).findByRole('combobox', { name: '按游戏角色筛选' }) as HTMLSelectElement;
  expect(select.value).toBe('uid:1');
  expect(within(select).getAllByRole('option')).toHaveLength(1);
});

test('多角色：切换后只显示该角色的生蛋记录', async () => {
  h.eggs = [eggOf('a1', 'uid:1', '阿甲'), eggOf('b1', 'uid:2', '阿乙')];
  h.birthLog = [birthOf('a1-birth', 'uid:1'), birthOf('b1-birth', 'uid:2')];
  render(<SlotHarness />);
  expect(await screen.findAllByTestId('birth-record')).toHaveLength(1);
  const select = await within(screen.getByTestId('header-slot')).findByRole('combobox', { name: '按游戏角色筛选' }) as HTMLSelectElement;
  fireEvent.change(select, { target: { value: 'uid:2' } });
  expect(await screen.findAllByTestId('birth-record')).toHaveLength(1);
  expect(screen.getByTestId('birth-record')).toHaveAttribute('data-record-id', 'b1-birth');
});

test('横屏家园生蛋记录标题栏写「生蛋记录」，返回按钮点了回家园页', async () => {
  setLandscape(true);
  saveCurrentGroupId('acc-1', 'g1');
  const onBack = vi.fn();
  render(<EggStockView snapshots={[]} onBack={onBack} />);
  await screen.findAllByTestId('birth-record');
  expect(screen.getByTestId('egg-stock-rail-title')).toHaveTextContent('生蛋记录');
  fireEvent.click(screen.getByRole('button', { name: '返回家园' }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('横屏 + 未登录：空态也能回到家园', () => {
  setLandscape(true);
  window.localStorage.removeItem('roco.accountId');
  const onBack = vi.fn();
  render(<EggStockView snapshots={[]} onGoAccount={() => {}} onBack={onBack} />);
  expect(screen.getByTestId('egg-stock-need-account')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回家园' }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('横屏未登录空态：不留说明，只放居中的去登录按钮', () => {
  setLandscape(true);
  window.localStorage.removeItem('roco.accountId');
  render(<EggStockView snapshots={[]} onGoAccount={() => {}} onBack={() => {}} />);

  const empty = screen.getByTestId('egg-stock-need-account');
  // 2026-11-24 用户口径：文案移除、按钮缩到 1/3 宽并居中
  expect(empty.querySelector('p')).toBeNull();
  expect(empty.className).toContain('items-center');
  const button = within(empty).getByRole('button', { name: '去登录' });
  expect(button.className).toContain('w-1/3');
  expect(button.className).toContain('mx-auto');
});

test('横屏 + 服务端没有数据：空态也能回到家园', async () => {
  setLandscape(true);
  vi.mocked(motherGroupsApi.listMotherGroups).mockResolvedValue([]);
  const onBack = vi.fn();
  render(<EggStockView snapshots={[]} onBack={onBack} />);
  expect(await screen.findByTestId('egg-stock-need-group')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回家园' }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('未登录空态不把蛋仓屏记进下次启动：重新挂载会回到家园', () => {
  window.localStorage.setItem('roco.homeView', 'stock');
  window.localStorage.removeItem('roco.accountId');
  // 模拟 Home 的读法：只有记住「stock」才会直接落在蛋仓屏
  const Mount = () =>
    window.localStorage.getItem('roco.homeView') === 'stock'
      ? <EggStockView snapshots={[]} />
      : <p>家园首页</p>;
  const first = render(<Mount />);
  expect(screen.getByTestId('egg-stock-need-account')).toBeTruthy();
  expect(window.localStorage.getItem('roco.homeView')).toBeNull();
  first.unmount();
  render(<Mount />);
  expect(screen.getByText('家园首页')).toBeTruthy();
  expect(screen.queryByTestId('home-egg-stock-view')).toBeNull();
});

test('没有小组的空态也不把蛋仓屏记进下次启动', async () => {
  window.localStorage.setItem('roco.homeView', 'stock');
  vi.mocked(motherGroupsApi.listMotherGroups).mockResolvedValue([]);
  const Mount = () =>
    window.localStorage.getItem('roco.homeView') === 'stock'
      ? <EggStockView snapshots={[]} />
      : <p>家园首页</p>;
  const first = render(<Mount />);
  expect(await screen.findByTestId('egg-stock-need-group')).toBeTruthy();
  expect(window.localStorage.getItem('roco.homeView')).toBeNull();
  first.unmount();
  render(<Mount />);
  expect(screen.getByText('家园首页')).toBeTruthy();
});

test('加载中不抹掉分页记忆：别把「还在读小组」当成空态', async () => {
  window.localStorage.setItem('roco.homeView', 'stock');
  let resolveList!: (value: typeof summary[]) => void;
  vi.mocked(motherGroupsApi.listMotherGroups).mockReturnValue(
    new Promise<typeof summary[]>((resolve) => { resolveList = resolve; }),
  );
  render(<EggStockView snapshots={[]} />);
  expect(screen.getByTestId('egg-stock-loading-groups')).toBeTruthy();
  expect(window.localStorage.getItem('roco.homeView')).toBe('stock');
  await act(async () => { resolveList([summary]); });
  await screen.findAllByTestId('birth-record');
  expect(window.localStorage.getItem('roco.homeView')).toBe('stock');
});

test('有账号有小组时保留分页记忆，不打扰正常回访', async () => {
  window.localStorage.setItem('roco.homeView', 'stock');
  saveCurrentGroupId('acc-1', 'g1');
  render(<EggStockView snapshots={[]} />);
  expect(await screen.findAllByTestId('birth-record')).toHaveLength(2);
  expect(window.localStorage.getItem('roco.homeView')).toBe('stock');
});
