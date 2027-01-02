import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { useAutoImport, requestAutoImport } from '../collector/autoImportFlow';
import { isNearbyOwnedSession, resetCaptureOriginForTest } from '../collector/captureOriginStore';
import { resetCaptureFocusForTest, setCaptureFocus } from '../collector/captureFocusStore';
import { resetBattleTargetForTest, setBattleTarget } from '../collector/battleTargetStore';
import type { CaptureProgress, SeasonEncounter } from '../collector/captureProgress';
import { resetNearbyAlertGateForTest } from '../collector/nearbyAlert';
import { resetNearbyRetainedForTest, readNearbyRetained } from '../collector/nearbyRetainStore';
import type { NearbySnapshot } from '../collector/nearbyStore';
import { resetNearbyStoreForTest, writeNearbySnapshot } from '../collector/nearbyStore';
import { useRareAlert } from '../collector/rareAlertStore';
import { useNearbyFeed } from '../collector/useNearbyFeed';
import { readNearbyOverlayPanels, resetNearbyOverlayPanelsForTest } from '../nearby/overlayPanels';
import { resetNearbyFilterForTest, setNearbyFilter } from '../nearby/nearbyFilterStore';
import { resetNearbyTargetsForTest, setNearbyTargets } from '../nearby/nearbyTargetStore';
import { Nearby } from './Nearby';

vi.mock('../collector/useNearbyFeed', () => ({ useNearbyFeed: vi.fn() }));
vi.mock('../collector/rareAlertStore', () => ({
  useRareAlert: vi.fn(() => false),
  toggleRareAlert: vi.fn(),
}));
vi.mock('../collector/autoImportFlow', () => ({
  useAutoImport: vi.fn(() => ({ session: null, stage: 'idle', completion: null, completionError: null, error: null })),
  requestAutoImport: vi.fn(),
}));

const pets: NearbySnapshot['pets'] = [
  {
    key: 'rare', cfgId: 10001, petId: 3002, name: '护主犬', level: 37, voiceDb: 100,
    weightPct: 99, kinds: ['big', 'high'], rare: true, alertReason: '+100dB 婉转声',
    distanceM: null, pos: { x: 100, y: 0, z: 0 },
  },
  {
    key: 'normal', cfgId: 10002, petId: 3002, name: '蹦蹦种子', level: 12, voiceDb: 3,
    weightPct: 50, kinds: [], rare: false, alertReason: null,
    distanceM: null, pos: { x: -100, y: 100, z: 0 },
  },
  {
    key: 'wanted', cfgId: 10003, petId: 3001, name: '喵喵', level: 8, voiceDb: 2,
    weightPct: 50, kinds: [], rare: false, alertReason: null,
    distanceM: null, pos: { x: 0, y: 100, z: 0 },
  },
];
const snapshot: NearbySnapshot = {
  session: 'capture-1.pcap',
  scene: 10003,
  pets,
  self: null,
  encounter: null,
  updatedAt: Date.now(),
};

const encounter: SeasonEncounter = {
  guardName: '龙棋士',
  rewardPetId: 3011,
  rewardName: '恶魔狼',
  level: 41,
  natureId: 4,
  natureConfirmed: true,
  nature: '勇敢',
  gender: '公',
  height: 180,
  weight: 82000,
  heightPct: 45,
  weightPct: 30,
  voiceDb: 14,
};

const feed = (
  value: NearbySnapshot | null = snapshot,
  phase: 'capturing' | 'idle' = 'capturing',
  progress: CaptureProgress | null = null,
) => {
  vi.mocked(useNearbyFeed).mockReturnValue({
    state: {
      version: 1, supported: true, phase, message: '', packets: 1, bytes: 1,
      files: [], progressVersion: 1, fileId: 'capture-1.pcap', savedBytes: 1,
    },
    snapshot: value, checked: true, error: null, checking: false, refresh: vi.fn(), progress,
  });
};

const readyProgress: CaptureProgress = {
  session: 'capture-1.pcap',
  analysis: {
    fingerprint: 'f', hasGameTraffic: true, hasKey: true, hasProfile: true,
    accountCount: 1, boxes: 1, records: 1, missingRecords: 0,
    hasEggInventory: true, eggInventoryComplete: true, eggRecords: 1,
    completionCandidate: true, truncated: false, flowErrors: 0, stableWaitMs: 0,
  },
  checkedAt: 0, stableSince: 0, remainingMs: 0, stage: 'ready',
};

const shellWithOverlay = () => {
  const updateNearbyOverlay = vi.fn((_json: string) => 'ok');
  window.RocoCapture = {
    getState: () => '{}',
    updateBattleOverlay: vi.fn(() => 'ok'),
    updateNearbyOverlay,
  } as unknown as Window['RocoCapture'];
  return updateNearbyOverlay;
};

const openSettings = () => fireEvent.click(screen.getByTestId('nearby-alert-adjust'));
const expandNormal = () => fireEvent.click(screen.getByTestId('nearby-normal-toggle'));

beforeEach(() => {
  resetCaptureFocusForTest();
  resetBattleTargetForTest();
  resetNearbyRetainedForTest();
  resetNearbyStoreForTest();
  resetNearbyAlertGateForTest();
  resetCaptureOriginForTest();
  resetNearbyOverlayPanelsForTest();
  resetNearbyFilterForTest();
  resetNearbyTargetsForTest();
  window.localStorage.clear();
  vi.mocked(useRareAlert).mockReturnValue(false);
  vi.mocked(useAutoImport).mockReturnValue({
    session: null, stage: 'idle', completion: null, completionError: null, error: null,
  });
  vi.mocked(requestAutoImport).mockReset();
  delete window.RocoCapture;
  delete window.rocoDesktop;
});

describe('附近页（推倒重制版）', () => {
  test('顶部纯标题「附近奇遇」+ 正文最上方双模式切换（无齿轮）+ 下方独立「精灵出现提醒」卡片', () => {
    feed();
    const onNavigate = vi.fn();
    render(<Nearby onNavigate={onNavigate} />);

    const topbar = screen.getByTestId('nearby-topbar');
    expect(topbar.getAttribute('data-mat')).toBe('appbar');
    expect(topbar.className).not.toContain('rounded-2xl');
    expect(topbar.className).not.toContain('border-b');
    expect(topbar.textContent).toContain('附近奇遇');
    const backBtn = screen.getByTestId('nearby-back-home');
    expect(backBtn.getAttribute('aria-label')).toBe('返回');
    expect(backBtn.className).toContain('rounded-xl');
    // 分段滑块移至正文最上方（不在顶栏内）
    const switcher = screen.getByTestId('nearby-mode-switcher');
    expect(topbar.contains(switcher)).toBe(false);
    expect(screen.getByTestId('nearby-mode-nearby').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('nearby-mode-battle').getAttribute('aria-pressed')).toBe('false');
    // 已移除右上角齿轮触发器，改由独立「精灵出现提醒」卡片右上角「调整 ›」打开抽屉
    expect(screen.queryByTestId('nearby-settings-trigger')).toBeNull();

    const alertCard = screen.getByTestId('nearby-alert-summary-card');
    expect(Boolean(switcher.compareDocumentPosition(alertCard) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(alertCard.textContent).toContain('精灵出现提醒');
    expect(alertCard.textContent).toContain('显示范围');
    expect(alertCard.textContent).toContain('目标精灵');
    expect(alertCard.textContent).toContain('命中条件');
    expect(screen.getByTestId('nearby-alert-adjust').textContent).toContain('调整');

    fireEvent.click(screen.getByTestId('nearby-back-home'));
    expect(onNavigate).toHaveBeenCalledWith({ type: 'open-profile', section: 'data' });
  });

  test('双模式彻底隔离：跑图模式只见画布与野生流，切到赛季奇遇只见主角收藏卡', () => {
    feed({ ...snapshot, encounter });
    render(<Nearby onNavigate={vi.fn()} />);

    // 默认跑图雷达模式
    expect(screen.getByTestId('nearby-radar-view')).toBeTruthy();
    expect(screen.getByTestId('nearby-map')).toBeTruthy();
    expect(screen.queryByTestId('nearby-battle-view')).toBeNull();
    expect(screen.queryByTestId('nearby-battle-card')).toBeNull();

    // 画布角落可在地图与雷达之间轻巧切换
    fireEvent.click(screen.getByTestId('nearby-canvas-mode-radar'));
    expect(screen.getByTestId('nearby-radar')).toBeTruthy();
    fireEvent.click(screen.getByTestId('nearby-canvas-mode-map'));
    expect(screen.getByTestId('nearby-map')).toBeTruthy();

    // 切到赛季奇遇模式：跑图画布消失，主角收藏卡居中呈现
    fireEvent.click(screen.getByTestId('nearby-mode-battle'));
    expect(screen.queryByTestId('nearby-radar-view')).toBeNull();
    const card = screen.getByTestId('nearby-battle-card');
    expect(card.textContent).toContain('恶魔狼');
    expect(card.textContent).toContain('守卫 龙棋士');
    expect(card.textContent).toContain('Lv41');
    expect(card.textContent).toContain('公');
    expect(card.textContent).toContain('勇敢');
    expect(card.textContent).toContain('高45%');
    expect(card.textContent).toContain('重30%');
    expect(card.textContent).toContain('+14 dB');
  });

  test('赛季奇遇模式无战斗时展示优雅空态「等待进入赛季奇遇战…」', () => {
    setCaptureFocus('battle');
    feed({ ...snapshot, encounter: null });
    render(<Nearby onNavigate={vi.fn()} />);
    expect(screen.getByTestId('battle-encounter-idle').textContent).toContain('等待进入赛季奇遇战…');
    expect(screen.queryByTestId('nearby-radar-view')).toBeNull();
  });

  test('跑图模式分级展示：焦点命中卡直接呈现，普通野生默认折叠，展开可看单行与详情', () => {
    feed({ ...snapshot, self: { x: 0, y: 0 } });
    render(<Nearby onNavigate={vi.fn()} />);

    const focusTier = screen.getByTestId('nearby-tier-focus');
    expect(focusTier.textContent).toContain('焦点命中 · 1 只');
    const focusRow = within(focusTier).getByTestId('nearby-row');
    expect(focusRow.getAttribute('data-tier')).toBe('focus');
    expect(focusRow.textContent).toContain('护主犬');
    expect(focusRow.textContent).toContain('目标出现！');
    expect(focusRow.textContent).toContain('大块头');
    expect(focusRow.textContent).toContain('婉转声');
    expect(focusRow.textContent).toContain('重99%');

    // 普通野生默认折叠
    const normalTier = screen.getByTestId('nearby-tier-normal');
    expect(normalTier.textContent).toContain('普通野生 · 2 只');
    expect(within(normalTier).queryAllByTestId('nearby-row')).toHaveLength(0);

    // 展开普通野生
    expandNormal();
    const normalRows = within(normalTier).getAllByTestId('nearby-row');
    expect(normalRows).toHaveLength(2);
    expect(normalRows[0].getAttribute('data-tier')).toBe('normal');
    expect(normalRows[0].textContent).not.toContain('性格');

    // 点击普通野生行展开完整详情
    fireEvent.click(normalRows[0]);
    expect(normalRows[0].getAttribute('aria-expanded')).toBe('true');
    expect(normalRows[0].textContent).toContain('体重');
    expect(normalRows[0].textContent).toContain('50%');
  });

  test('焦点行有体型牌时高/重%点亮，无体型牌时不点亮', () => {
    const withBadge = {
      key: 'badge', cfgId: 10007, petId: 3209, name: '小翼龙', level: 42, voiceDb: 0,
      weightPct: 50, heightPct: 50, kinds: ['small'], rare: true, alertReason: null,
      distanceM: null, pos: { x: 0, y: 0, z: 0 },
    };
    const { rerender } = render(<Nearby onNavigate={vi.fn()} />);
    feed({ ...snapshot, pets: [withBadge], self: { x: 0, y: 0 } });
    rerender(<Nearby onNavigate={vi.fn()} />);
    expect(screen.getByText('重50%').className).toContain('text-warn');
    expect(screen.getByText('高50%').className).toContain('text-warn');

    const noBadge = { ...withBadge, key: 'no-badge', weightPct: 2, heightPct: 0, kinds: ['shiny'] };
    feed({ ...snapshot, pets: [noBadge], self: { x: 0, y: 0 } });
    rerender(<Nearby onNavigate={vi.fn()} />);
    expect(screen.getByText('重2%').className).not.toContain('text-warn');
    expect(screen.getByText('高0%').className).not.toContain('text-warn');
  });

  test('统一「精灵出现提醒」抽屉：只看稀有、目标精灵搜索勾选、摘要卡实时联动', () => {
    feed();
    render(<Nearby onNavigate={vi.fn()} />);

    const alertCard = screen.getByTestId('nearby-alert-summary-card');
    expect(alertCard.textContent).toContain('全部精灵（稀有优先）');

    // 打开统一抽屉 → 选仅稀有
    openSettings();
    expect(screen.getByTestId('nearby-settings-sheet')).toBeTruthy();
    expect(screen.getByTestId('nearby-settings-sheet').textContent).toContain('目标精灵');
    expect(screen.getByTestId('nearby-settings-sheet').textContent).toContain('命中条件');
    fireEvent.click(screen.getByTestId('nearby-filter-rare'));
    fireEvent.click(screen.getByTestId('nearby-settings-done'));

    expect(alertCard.textContent).toContain('仅看稀有');
    expect(screen.queryByTestId('nearby-tier-normal')).toBeNull();
    expect(screen.getByTestId('nearby-tier-focus').textContent).toContain('护主犬');

    // 再打开抽屉搜索并勾选「喵喵」作为目标精灵
    openSettings();
    fireEvent.change(screen.getByTestId('nearby-target-search'), { target: { value: '喵' } });
    fireEvent.click(screen.getByTestId('nearby-target-option-3001'));
    fireEvent.click(screen.getByTestId('nearby-filter-target'));
    fireEvent.click(screen.getByTestId('nearby-settings-done'));

    expect(alertCard.textContent).toContain('仅看指定精灵（喵喵）');
    expect(screen.getByTestId('nearby-target-status').textContent).toContain('指定精灵 1 只');
    expect(screen.getByTestId('nearby-tier-focus').textContent).toContain('喵喵');
    // 护主犬是 +100dB 声音极端值：即使切到目标档仅蹲守喵喵，也必须无条件强提醒放行
    expect(screen.getByTestId('nearby-tier-focus').textContent).toContain('护主犬');
    expect(screen.queryByTestId('nearby-tier-normal')).toBeNull();
  });

  test('目标精灵搜索支持中文片段、拼音全拼/首字母与同音错字', () => {
    feed();
    render(<Nearby onNavigate={vi.fn()} />);
    openSettings();

    const search = screen.getByTestId('nearby-target-search');
    fireEvent.change(search, { target: { value: 'maodou' } });
    expect(screen.getByTestId('nearby-target-option-3122')).toBeTruthy();

    fireEvent.change(search, { target: { value: 'mm' } });
    expect(screen.getByTestId('nearby-target-option-3001')).toBeTruthy();

    fireEvent.change(search, { target: { value: '毛豆' } });
    expect(screen.getByTestId('nearby-target-option-3122')).toBeTruthy();

    fireEvent.change(search, { target: { value: '喷火龙' } });
    expect(screen.queryByTestId(/^nearby-target-option-/)).toBeNull();
    expect(screen.getByText('没有匹配的精灵，换个关键词试试')).toBeTruthy();
  });

  test('目标都不在视野时只给等待提示，不列别的常规精灵（±100dB 除外）', () => {
    feed({
      ...snapshot,
      pets: pets.map((item) => (item.key === 'rare' ? { ...item, voiceDb: 96, alertReason: '大块头 + 婉转声' } : item)),
    });
    act(() => {
      setNearbyTargets([9999]);
      setNearbyFilter('target');
    });
    render(<Nearby onNavigate={vi.fn()} />);

    expect(screen.getByTestId('nearby-target-status').textContent).toContain('指定精灵的 1 只都不在视野内');
    expect(screen.getByTestId('nearby-target-status').textContent).toContain('已等待');
    expect(screen.queryAllByTestId('nearby-row')).toHaveLength(0);
  });

  test('赛季奇遇战遇到 -100dB 守卫：即使未设筛选目标也触发强提醒与系统通知', async () => {
    const notify = vi.fn((_title: string, _body: string) => '');
    window.RocoCapture = { getState: () => '{}', notifyRareAlert: notify };
    vi.mocked(useRareAlert).mockReturnValue(true);
    feed({
      ...snapshot,
      pets: [],
      encounter: { ...encounter, voiceDb: -100 },
    });
    render(<Nearby onNavigate={vi.fn()} />);
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(String(notify.mock.calls[0][1])).toContain('恶魔狼');
    expect(String(notify.mock.calls[0][1])).toContain('-100dB');
    expect(screen.getByTestId('nearby-alert')).toBeTruthy();
  });

  test('目标出现时弹强提示与系统通知', async () => {
    const notify = vi.fn((_title: string, _body: string) => '');
    window.RocoCapture = { getState: () => '{}', notifyRareAlert: notify };
    vi.mocked(useRareAlert).mockReturnValue(true);
    feed();
    render(<Nearby onNavigate={vi.fn()} />);
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(notify.mock.calls[0][0]).toBe('稀有精灵出现！');
    expect(String(notify.mock.calls[0][1])).toContain('护主犬');
    expect(screen.getByTestId('nearby-alert')).toBeTruthy();
  });

  test('全屏后显示概要与更新时间，可切换画布/列表，关闭退出', () => {
    feed();
    render(<Nearby onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByTestId('nearby-fullscreen-open'));
    const overlay = screen.getByTestId('nearby-fullscreen-view');
    expect(within(overlay).getByText(/附近精灵 · 采集中/)).toBeTruthy();
    expect(within(overlay).getByText(/场景 10003/)).toBeTruthy();

    fireEvent.click(screen.getByTestId('nearby-fullscreen-view-list'));
    expect(screen.getByTestId('nearby-fullscreen-list')).toBeTruthy();
    fireEvent.click(screen.getByTestId('nearby-fullscreen-view-map'));
    expect(screen.queryByTestId('nearby-fullscreen-list')).toBeNull();
    fireEvent.click(screen.getByTestId('nearby-fullscreen-close'));
    expect(screen.queryByTestId('nearby-fullscreen-view')).toBeNull();
  });

  test('网页端无采集桥且无数据时展示带同心雷达底纹的空态并引导「去开始采集」', () => {
    vi.mocked(useNearbyFeed).mockReturnValue({
      state: null, snapshot: null, checked: true, error: null, checking: false,
      refresh: vi.fn(), progress: null,
    });
    const onNavigate = vi.fn();
    render(<Nearby onNavigate={onNavigate} />);
    const emptyCanvas = screen.getByTestId('nearby-empty-canvas');
    expect(emptyCanvas.textContent).toContain('还没有附近精灵数据');
    expect(emptyCanvas.querySelector('svg')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '去开始采集' }));
    expect(onNavigate).toHaveBeenCalledWith({ type: 'open-profile', section: 'data' });
  });

  test('底部悬浮胶囊去双层白框且「开始采集」与「悬浮球已开」字号高度与居中完全一致', async () => {
    feed(null, 'idle');
    window.RocoCapture = {
      getState: () => '{}',
      canDrawOverlay: () => 'true',
      updateNearbyOverlay: vi.fn(() => 'ok'),
      readOrbHidden: () => 'false',
      setOrbHidden: vi.fn(() => 'true'),
    } as unknown as Window['RocoCapture'];
    render(<Nearby onNavigate={vi.fn()} />);

    const capsule = screen.getByTestId('nearby-bottom-capsule');
    expect(capsule.getAttribute('data-mat')).toBeNull();
    expect(capsule.className).not.toContain('border ');

    const captureBtn = screen.getByTestId('nearby-capture-toggle');
    const orbBtn = await screen.findByTestId('nearby-orb-toggle');
    expect(orbBtn.textContent).toBe('悬浮球已开');
    for (const btn of [captureBtn, orbBtn]) {
      expect(btn.className).toContain('inline-flex');
      expect(btn.className).toContain('items-center');
      expect(btn.className).toContain('justify-center');
      expect(btn.className).toContain('min-w-[112px]');
      expect(btn.className).toContain('text-center');
      expect(btn.className).toContain('h-10');
      expect(btn.className).toContain('text-[13px]');
      expect(btn.className).toContain('font-semibold');
      expect(btn.className).toContain('leading-none');
    }
    // 圆点绝对定位，不再占文本流宽度；两个按钮等宽，状态切换不推动另一颗。
    for (const btn of [captureBtn, orbBtn]) {
      const dot = btn.querySelector('span[aria-hidden="true"]');
      expect(dot?.className).toContain('absolute');
      expect(dot?.className).toContain('size-2');
    }
  });

  test('常驻表只存高价值：快照刷新与 30s 清理都不会把普通精灵写进常驻', async () => {
    vi.useFakeTimers();
    try {
      feed();
      writeNearbySnapshot(snapshot);
      render(<Nearby onNavigate={vi.fn()} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(readNearbyRetained().map((row) => row.key)).toEqual(['rare']);
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      expect(readNearbyRetained().map((row) => row.key)).toEqual(['rare']);
      expect(readNearbyRetained().every((row) => row.highValue)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test('底部单手悬浮胶囊：开始采集标记附近发起，权限未开先询问，返回自动开始', async () => {
    feed(null, 'idle');
    const bridge = {
      getState: () => '{}',
      canDrawOverlay: vi.fn(() => 'false'),
      startCapture: vi.fn(() => ''),
      requestOverlayPermission: vi.fn(() => ''),
    };
    window.RocoCapture = bridge;
    render(<Nearby onNavigate={vi.fn()} />);

    expect(screen.getByTestId('nearby-bottom-capsule')).toBeTruthy();
    fireEvent.click(screen.getByTestId('nearby-capture-toggle'));
    await waitFor(() => expect(screen.getByTestId('overlay-permission-dialog')).toBeTruthy());
    expect(bridge.startCapture).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '去开启权限' }));
    await waitFor(() => expect(bridge.requestOverlayPermission).toHaveBeenCalledTimes(1));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(bridge.startCapture).toHaveBeenCalledWith('battle'));
    expect(isNearbyOwnedSession()).toBe(true);
  });

  test('有悬浮面板桥时，统一抽屉内可切换悬浮球展开模块（至少留一项）', () => {
    shellWithOverlay();
    feed();
    render(<Nearby onNavigate={vi.fn()} />);
    openSettings();
    const battle = screen.getByTestId('nearby-alert-panel-battle') as HTMLButtonElement;
    const nearby = screen.getByTestId('nearby-alert-panel-nearby') as HTMLButtonElement;
    expect(nearby.disabled).toBe(true);
    expect(battle.disabled).toBe(false);

    fireEvent.click(battle);
    expect(readNearbyOverlayPanels()).toEqual({ battle: true, nearby: true });
    fireEvent.click(nearby);
    expect(readNearbyOverlayPanels()).toEqual({ battle: true, nearby: false });
    // 只开单项时跟随主界面模式（当前是跑图雷达）：面板实际只显示跑图，跑图开关成为最后一项
    expect((screen.getByTestId('nearby-alert-panel-nearby') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('nearby-alert-panel-battle') as HTMLButtonElement).disabled).toBe(false);
  });

  test('返回键只保留 Nearby 顶栏这一个（嵌入/独立都在），不再有外层占位', () => {
    feed();
    const onNavigate = vi.fn();
    const view = render(<Nearby onNavigate={onNavigate} embedded />);
    expect(screen.getByTestId('nearby-page')).toBeTruthy();
    expect(screen.getByTestId('nearby-back-home')).toBeTruthy();
    expect(screen.queryByTestId('nearby-back-spacer')).toBeNull();
    expect(screen.getByTestId('nearby-topbar')).toBeTruthy();
    fireEvent.click(screen.getByTestId('nearby-back-home'));
    expect(onNavigate).toHaveBeenCalledWith({ type: 'open-profile', section: 'data' });
    view.unmount();

    onNavigate.mockClear();
    render(<Nearby onNavigate={onNavigate} />);
    fireEvent.click(screen.getByTestId('nearby-back-home'));
    expect(onNavigate).toHaveBeenCalledWith({ type: 'open-profile', section: 'data' });
  });

  test('筛选抽屉懒挂载：未打开时不存在内容与订阅，打开才挂载', () => {
    feed();
    render(<Nearby onNavigate={vi.fn()} />);
    expect(screen.queryByTestId('nearby-settings-sheet')).toBeNull();
    expect(screen.queryByTestId('nearby-alert-rare')).toBeNull();
    openSettings();
    expect(screen.getByTestId('nearby-settings-sheet')).toBeTruthy();
    expect(screen.getByTestId('nearby-alert-rare')).toBeTruthy();
  });

  test('焦点命中卡压成两行：无框 52px 立绘 + 第 1 行徽章/距离 + 第 2 行等级/属性/时间', () => {
    feed({ ...snapshot, self: { x: 0, y: 0 } });
    render(<Nearby onNavigate={vi.fn()} />);
    const focusRow = within(screen.getByTestId('nearby-tier-focus')).getByTestId('nearby-row');
    const avatarBox = within(focusRow).getByTestId('nearby-focus-avatar');
    expect(avatarBox.className).not.toMatch(/border|bg-/);
    expect((avatarBox.firstElementChild as HTMLElement | null)?.className ?? '').toContain('h-[52px]');
    const primary = within(focusRow).getByTestId('nearby-row-primary');
    expect(primary.textContent).toContain('护主犬');
    expect(primary.textContent).toContain('目标出现！');
    expect(primary.textContent).toContain('大块头');
    expect(primary.textContent).toContain('婉转声');
    expect(within(primary).getByTestId('nearby-row-distance').textContent).toContain('m');
    const secondary = within(focusRow).getByTestId('nearby-row-secondary');
    expect(secondary.textContent).toContain('Lv37');
    expect(secondary.textContent).toContain('高—');
    expect(secondary.textContent).toContain('重99%');
    expect(secondary.textContent).toContain('+100dB');
    expect(within(secondary).getByTestId('nearby-row-time').textContent).toMatch(/\d{2}:\d{2}:\d{2}/);
    // 卡片主体只有这两行信息（展开前没有旧的第三行属性区）
    expect(focusRow.querySelectorAll('[data-testid="nearby-row-primary"], [data-testid="nearby-row-secondary"]')).toHaveLength(2);
    expect(within(focusRow).queryByText(/性格/)).toBeNull();
  });

  test('统一提醒目标：抽屉把性格改成内联折叠多选，不再弹二次弹窗', () => {
    feed();
    render(<Nearby onNavigate={vi.fn()} />);
    openSettings();
    expect(screen.getByText('提醒目标')).toBeTruthy();
    expect(screen.queryByText('跑图范围与蹲守名单')).toBeNull();
    expect(screen.queryByText('赛季奇遇筛选目标')).toBeNull();

    fireEvent.click(screen.getByTestId('battle-target-nature'));
    expect(screen.getByTestId('nearby-nature-filter')).toBeTruthy();
    expect(screen.queryByTestId('battle-target-nature-menu')).toBeNull();
    // 内联面板默认列出八大目标性格，可直接多选
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:胆小'));
    expect(screen.getByTestId('filter-opt-nature-nature:胆小').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:固执'));
    fireEvent.click(screen.getByTestId('nearby-settings-done'));
    expect(screen.getByTestId('nearby-alert-summary-card').textContent).toContain('胆小 · 固执');
  });

  test('统一提醒目标：属性条件命中普通跑图精灵也会强提醒并进入焦点卡', async () => {
    const notify = vi.fn((_title: string, _body: string) => '');
    window.RocoCapture = { getState: () => '{}', notifyRareAlert: notify };
    vi.mocked(useRareAlert).mockReturnValue(true);
    setBattleTarget({ natures: ['固执'], gender: '', voices: [], bodies: [], mode: 'any' });
    feed({
      ...snapshot,
      pets: [
        {
          key: 'attr-hit', cfgId: 10002, petId: 3002, name: '蹦蹦种子', level: 12, voiceDb: 3,
          weightPct: 50, kinds: [], rare: false, alertReason: null, nature: '固执',
          distanceM: null, pos: { x: -100, y: 100, z: 0 },
        },
      ],
      self: { x: 0, y: 0 },
    });
    render(<Nearby onNavigate={vi.fn()} />);
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(notify.mock.calls[0][0]).toBe('提醒目标命中！');
    expect(String(notify.mock.calls[0][1])).toContain('蹦蹦种子');
    expect(screen.getByTestId('nearby-tier-focus').textContent).toContain('蹦蹦种子');
    expect(screen.getByTestId('nearby-row-target').textContent).toBe('命中提醒目标');
  });

  test('统一提醒目标：赛季奇遇守卫命中精灵名单也走同一条强提醒', async () => {
    const notify = vi.fn((_title: string, _body: string) => '');
    window.RocoCapture = { getState: () => '{}', notifyRareAlert: notify };
    vi.mocked(useRareAlert).mockReturnValue(true);
    setNearbyTargets([3011]);
    feed({ ...snapshot, pets: [], encounter });
    render(<Nearby onNavigate={vi.fn()} />);
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(notify.mock.calls[0][0]).toBe('提醒目标命中！');
    expect(String(notify.mock.calls[0][1])).toContain('恶魔狼');
  });

  test('「数据已收齐」时触发全局自动导入，行内错误也在页内展示', () => {
    feed(null, 'idle', readyProgress);
    vi.mocked(useAutoImport).mockReturnValue({
      session: 'capture-1.pcap', stage: 'failed', completion: null, completionError: null,
      error: '停止采集失败，请重试',
    });
    render(<Nearby onNavigate={vi.fn()} />);
    expect(requestAutoImport).toHaveBeenCalledWith('capture-1.pcap');
    expect(screen.getByText('停止采集失败，请重试')).toBeTruthy();
  });
});

const desktopWithOverlay = () => {
  const updateNearbyOverlay = vi.fn((_text: string) => '');
  window.rocoDesktop = {
    platform: 'win32',
    version: '1',
    updateNearbyOverlay,
    showOverlay: vi.fn(() => ''),
    hideOverlay: vi.fn(() => ''),
    getOverlayState: vi.fn(() => '{}'),
  };
  return updateNearbyOverlay;
};

describe('桌面悬浮小窗', () => {
  test('推送与手机面板同一份口径，停止采集时收起小窗', async () => {
    feed({ ...snapshot, encounter });
    const update = desktopWithOverlay();
    const hideOverlay = vi.fn(() => '');
    window.rocoDesktop!.hideOverlay = hideOverlay;
    const view = render(<Nearby onNavigate={vi.fn()} />);

    await waitFor(() => expect(update).toHaveBeenCalled());
    const calls = update.mock.calls;
    const payload = JSON.parse(String(calls[calls.length - 1]?.[0]));
    expect(payload.battle).toMatchObject({
      guardName: '龙棋士',
      name: '恶魔狼',
      level: 41,
      gender: '公',
      nature: '勇敢',
      voiceDb: 14,
    });
    expect(payload.showBattle).toBe(true);
    expect(payload.showNearby).toBe(true);

    feed(null, 'idle');
    view.rerender(<Nearby onNavigate={vi.fn()} />);
    await waitFor(() => expect(hideOverlay).toHaveBeenCalled());
  });

  test('在统一抽屉里关掉战斗模块后立即重推：只留跑图块', async () => {
    feed({ ...snapshot, encounter });
    const update = desktopWithOverlay();
    render(<Nearby onNavigate={vi.fn()} />);
    await waitFor(() => expect(update).toHaveBeenCalled());

    openSettings();
    fireEvent.click(screen.getByTestId('nearby-alert-panel-battle'));
    await waitFor(() => {
      const calls = update.mock.calls;
      const latest = JSON.parse(String(calls[calls.length - 1]?.[0]));
      expect(latest.showBattle).toBe(false);
      expect(latest.showNearby).toBe(true);
    });
  });
});
