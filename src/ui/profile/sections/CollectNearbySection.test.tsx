import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CollectNearbySection } from './CollectNearbySection';
import { makeCtx } from '../testContext';
import { resetCaptureHistoryForTest, pushCaptureHistory } from '../../../collector/captureHistoryStore';
import { resetNearbyStoreForTest, writeNearbySnapshot } from '../../../collector/nearbyStore';
import { resetCaptureFocusForTest } from '../../../collector/captureFocusStore';
import { resetProfilePanelsForTest } from '../profilePanelStore';
import type { LiveNearbyPet } from '../../../collector/captureProgress';
import { resetLiveCaptureForTest } from '../../../collector/liveCaptureStore';

/**
 * 采集 / 附近（2026-11-29，我的页 Phase 1.5，按原型 v2 修订版）：
 * 一行两个组件卡、底部按钮同排同高；两卡都**无数据也常驻**（数字 0 / 「暂无」）。
 * 采集卡多一行「历史 N 条 ›」：点它或卡片正文在整行下方展开历史，
 * 「单次采集」在下方就地展开本机采集面板（采集能力留在采集卡）。
 * 两张卡的展开区互斥，同一位置。
 */
const pet = (index: number, rare = false): LiveNearbyPet => ({
  key: `k${index}`,
  cfgId: 100 + index,
  name: `精灵${index}`,
  level: 10,
  voiceDb: 0,
  weightPct: 50,
  kinds: [],
  rare,
  alertReason: null,
  distanceM: 3,
});

const seedNearby = (pets: LiveNearbyPet[]) => {
  writeNearbySnapshot({
    session: 'capture-1.pcap',
    scene: 3,
    pets,
    self: null,
    encounter: null,
    updatedAt: Date.now(),
  });
};

beforeEach(() => {
  resetCaptureHistoryForTest();
  resetNearbyStoreForTest();
  resetCaptureFocusForTest();
  resetProfilePanelsForTest();
  resetLiveCaptureForTest();
  delete (window as unknown as { RocoCapture?: unknown }).RocoCapture;
  delete (window as unknown as { rocoDesktop?: unknown }).rocoDesktop;
});

afterEach(() => {
  cleanup();
  delete (window as unknown as { RocoCapture?: unknown }).RocoCapture;
  delete (window as unknown as { rocoDesktop?: unknown }).rocoDesktop;
  resetCaptureHistoryForTest();
  resetNearbyStoreForTest();
  resetCaptureFocusForTest();
  resetProfilePanelsForTest();
  resetLiveCaptureForTest();
});

describe('采集卡', () => {
  test('标题、状态、两行 meta、历史行与「单次采集」都在；没记录时写「暂无采集记录」', () => {
    render(<CollectNearbySection ctx={makeCtx()} />);

    const card = screen.getByTestId('profile-collect-card');
    expect(card).toHaveTextContent('采集');
    expect(card).toHaveTextContent('已停止');
    expect(card).toHaveTextContent(/上次 \d\d\/\d\d \d\d:\d\d/);
    expect(card).toHaveTextContent('暂无采集记录');
    expect(screen.getByTestId('profile-collect-history')).toHaveTextContent('历史 0 条');
    expect(screen.getByTestId('profile-entry-collect')).toHaveTextContent('单次采集');
  });

  test('有历史时状态变「已导入」，meta 用最近一条（时间 + 结果），历史条目数跟着变', () => {
    pushCaptureHistory({
      id: 'h1',
      at: '2026-11-28T03:28:00.000Z',
      kind: '单次',
      sizeMiB: 1.1,
      addedRoles: 2,
      status: 'ok',
    });
    render(<CollectNearbySection ctx={makeCtx()} />);

    const card = screen.getByTestId('profile-collect-card');
    expect(card).toHaveTextContent('已导入');
    expect(card).toHaveTextContent('上次 11/28 11:28');
    expect(card).toHaveTextContent('已导入 · 新增 2 个角色');
    expect(screen.getByTestId('profile-collect-history')).toHaveTextContent('历史 1 条');
  });

  test('点「历史 N 条 ›」展开采集历史，再点收起', () => {
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-history'));
    expect(screen.getByTestId('profile-collection-history')).toHaveTextContent('采集历史');
    fireEvent.click(screen.getByTestId('profile-collect-history'));
    expect(screen.queryByTestId('profile-collection-history')).toBeNull();
  });

  test('「单次采集」就地展开进度面板（原型 startSingle），不跳页 / 不滚页', () => {
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-single'));
    const view = screen.getByTestId('profile-collect-inline-panel');
    expect(view).toHaveAttribute('data-panel', 'single');
    expect(screen.getByTestId('profile-collect')).toBeTruthy();
    // 按钮变「采集中…」、chip 变「采集中」，四阶段指示在面板里
    expect(screen.getByTestId('profile-entry-collect')).toHaveTextContent('采集中…');
    expect(screen.getByTestId('profile-collect-status')).toHaveTextContent('采集中');
    expect(screen.getByTestId('profile-single-stages')).toHaveTextContent('采集数据');
    // 打开采集面板不展开历史，两块互斥
    expect(screen.queryByTestId('profile-collection-history')).toBeNull();
  });
});

describe('单次采集的手动停止出口（手机 / 安卓壳 / 桌面壳）', () => {
  /** 造一个安卓壳风格的采集桥（没有 window.rocoDesktop）。 */
  const installBridge = () => {
    let phase: 'idle' | 'capturing' = 'idle';
    const stopCapture = vi.fn(() => '');
    (window as unknown as { RocoCapture?: unknown }).RocoCapture = {
      getState: () =>
        JSON.stringify({
          version: 1,
          supported: true,
          phase,
          message: '',
          packets: 0,
          bytes: 0,
          files: [],
        }),
      startCapture: () => {
        phase = 'capturing';
        return '';
      },
      stopCapture,
    };
    return { stopCapture };
  };

  test('非桌面（无 rocoDesktop）：运行中出现真实可点的「停止采集」，点击调 stopCapture 并回历史列表', async () => {
    const { stopCapture } = installBridge();
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-single'));
    const stop = await screen.findByRole('button', { name: '停止采集' });
    expect(stop.tagName).toBe('BUTTON');
    expect(stop).not.toBeDisabled();
    expect(screen.getByTestId('profile-entry-collect')).toHaveTextContent('采集中…');
    expect(screen.getByTestId('profile-collect-status')).toHaveTextContent('采集中');

    fireEvent.click(stop);
    await waitFor(() => expect(stopCapture).toHaveBeenCalledTimes(1));
    // 停止走现有 stopSingleManual：关运行态 → 回历史列表 → 按钮恢复「单次采集」
    await waitFor(() =>
      expect(screen.getByTestId('profile-collect-inline-panel')).toHaveAttribute('data-panel', 'history'),
    );
    expect(screen.getByTestId('profile-entry-collect')).toHaveTextContent('单次采集');
  });

  test('桌面壳保留原行为与「停止并保存」文案', async () => {
    const { stopCapture } = installBridge();
    (window as unknown as { rocoDesktop?: unknown }).rocoDesktop = { platform: 'win32', version: '1' };
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-single'));
    const stop = await screen.findByRole('button', { name: '停止并保存' });
    expect(screen.queryByRole('button', { name: '停止采集' })).toBeNull();
    fireEvent.click(stop);
    await waitFor(() => expect(stopCapture).toHaveBeenCalledTimes(1));
  });
});

describe('附近卡', () => {
  test('大数字取附近只数，副行写稀有与目标数', () => {
    seedNearby([pet(1, true), pet(2)]);
    render(<CollectNearbySection ctx={makeCtx()} />);

    const card = screen.getByTestId('profile-nearby-card');
    expect(card).toHaveTextContent('附近精灵');
    expect(screen.getByTestId('profile-nearby-count')).toHaveTextContent('2');
    expect(card).toHaveTextContent('稀有 1 · 目标 3 只');
  });

  test('没有附近数据时也渲染，数字是 0', () => {
    render(<CollectNearbySection ctx={makeCtx({ snapshots: [] })} />);
    expect(screen.getByTestId('profile-nearby-count')).toHaveTextContent('0');
    expect(screen.getByTestId('profile-nearby-card')).toHaveTextContent('稀有 0 · 目标 3 只');
  });

  test('「完整列表」走 onGoNearby；「持续采集」就地开实时面板，不跳页', () => {
    const onGoNearby = vi.fn();
    render(<CollectNearbySection ctx={makeCtx({ onGoNearby })} />);

    fireEvent.click(screen.getByTestId('profile-nearby-more'));
    expect(onGoNearby).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('profile-collect-live'));
    expect(onGoNearby).toHaveBeenCalledTimes(1);
    const panel = screen.getByTestId('profile-collect-inline-panel');
    expect(panel).toHaveAttribute('data-panel', 'live');
    expect(screen.getByTestId('profile-live-progress')).toHaveTextContent('持续采集中');
    expect(screen.getByTestId('profile-nearby-live')).toHaveTextContent('停止');
    expect(screen.queryByTestId('profile-nearby-summary')).toBeNull();
  });

  test('分段只改本地态：切换不展开摘要，也不调任何回调', () => {
    const onGoNearby = vi.fn();
    render(<CollectNearbySection ctx={makeCtx({ onGoNearby })} />);

    const battle = screen.getByTestId('profile-nearby-mode-battle');
    const nearby = screen.getByTestId('profile-nearby-mode-nearby');
    expect(nearby).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(battle);
    expect(battle).toHaveAttribute('aria-pressed', 'true');
    expect(nearby).toHaveAttribute('aria-pressed', 'false');
    expect(onGoNearby).not.toHaveBeenCalled();
    expect(screen.queryByTestId('profile-nearby-summary')).toBeNull();
  });
});

describe('两卡同排同高（原型 .pair{align-items:stretch} + .widget{height:100%}）', () => {
  test('外层是两列拉伸网格，两张卡都撑满行高', () => {
    render(<CollectNearbySection ctx={makeCtx()} />);

    const row = screen.getByTestId('profile-collect-card').parentElement!;
    expect(row.className).toContain('grid-cols-2');
    expect(row.className).toContain('items-stretch');
    expect(screen.getByTestId('profile-collect-card').className).toContain('h-full');
    expect(screen.getByTestId('profile-nearby-card').className).toContain('h-full');
  });
});

describe('展开区（互斥、整宽）', () => {
  test('点采集卡展开历史；再点附近卡切成摘要，两块不同时出现', () => {
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-card'));
    const history = screen.getByTestId('profile-collection-history');
    expect(history).toHaveTextContent('采集历史');
    // 2026-11-29 R5：自动清理是内部规则，界面只留「只保留最近 10 条」
    expect(history).not.toHaveTextContent('自动清理');
    expect(history).toHaveTextContent('只保留最近 10 条');
    expect(history).toHaveTextContent('还没有记录');

    fireEvent.click(screen.getByTestId('profile-nearby-card'));
    expect(screen.queryByTestId('profile-collection-history')).toBeNull();
    const summary = screen.getByTestId('profile-nearby-summary');
    expect(summary).toHaveTextContent('附近筛选（来自附近页）');
    expect(summary).toHaveTextContent('去附近页调整');
  });

  test('再点同一张卡收起', () => {
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-card'));
    expect(screen.getByTestId('profile-collection-history')).toBeTruthy();
    fireEvent.click(screen.getByTestId('profile-collect-card'));
    expect(screen.queryByTestId('profile-collection-history')).toBeNull();
  });
});

describe('「收起」在展开面板自己的标题行里（AC-50，2026-11-29 用户反馈）', () => {
  /** 收起键必须在本面板卡片内部，且整个展开区只有一个（底部不再留第二个）。 */
  const onlyCollapse = (cardTestId: string) => {
    const collapse = screen.getByTestId('profile-inline-collapse');
    expect(screen.getByTestId(cardTestId).contains(collapse)).toBe(true);
    const panel = screen.getByTestId('profile-collect-inline-panel');
    expect(within(panel).getAllByRole('button', { name: '收起' })).toHaveLength(1);
    return collapse;
  };

  test('采集历史 / 附近筛选摘要：收起键各自在卡片标题行', () => {
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-history'));
    const historyCollapse = onlyCollapse('profile-collection-history');

    fireEvent.click(historyCollapse);
    expect(screen.queryByTestId('profile-collect-inline-panel')).toBeNull();

    fireEvent.click(screen.getByTestId('profile-nearby-card'));
    onlyCollapse('profile-nearby-summary');
  });

  test('单次采集进度：收起键在进度面板标题行', () => {
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-single'));
    onlyCollapse('profile-single-progress');
  });

  test('持续采集实时面板：收起键在标题行，底部只剩「停止并保存」', () => {
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-live'));
    onlyCollapse('profile-live-progress');
    const live = screen.getByTestId('profile-live-progress');
    expect(within(live).getAllByRole('button')).toHaveLength(2);
    expect(within(live).getByRole('button', { name: '停止并保存' })).toBeTruthy();
  });
});

describe('采集历史条目', () => {
  test('点一条展开详情（角色 / 背包·蛋仓 / 文件 / 结果），三个操作都在', () => {
    pushCaptureHistory({
      id: 'h1',
      at: '2026-11-28T03:28:00.000Z',
      kind: '单次',
      sizeMiB: 1.1,
      addedRoles: 2,
      status: 'ok',
    });
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-card'));
    expect(screen.getByTestId('profile-history-row-0')).toHaveTextContent('11/28 11:28');
    expect(screen.getByTestId('profile-history-row-0')).toHaveTextContent('已导入 · 新增 2 个角色');
    expect(screen.getByTestId('profile-history-row-0')).toHaveTextContent('单次 · 1.1 MiB');

    fireEvent.click(screen.getByTestId('profile-history-row-0'));
    const detail = screen.getByTestId('profile-history-detail-0');
    expect(detail).toHaveTextContent('角色');
    expect(detail).toHaveTextContent('背包 · 蛋仓');
    expect(detail).toHaveTextContent('文件');
    expect(detail).toHaveTextContent('结果');
    expect(detail).toHaveTextContent('单次 · 1.1 MiB');
    expect(screen.getByTestId('profile-history-reimport-0')).toBeTruthy();
    expect(screen.getByTestId('profile-history-board-0')).toBeTruthy();
    expect(screen.getByTestId('profile-history-delete-0')).toBeTruthy();
  });

  test('「重新导入」在本页就地打开采集进度面板；看看板仍交给上层；删除直接从 store 去掉', () => {
    const onGoDashboard = vi.fn();
    pushCaptureHistory({ id: 'h1', at: '2026-11-28T03:28:00.000Z', kind: '单次', sizeMiB: 1.1, addedRoles: 2, status: 'ok' });
    pushCaptureHistory({ id: 'h2', at: '2026-11-27T02:00:00.000Z', kind: '持续', sizeMiB: 2.5, addedRoles: null, status: 'partial' });
    render(<CollectNearbySection ctx={makeCtx({ onGoDashboard })} />);

    fireEvent.click(screen.getByTestId('profile-collect-card'));
    fireEvent.click(screen.getByTestId('profile-history-row-0'));
    fireEvent.click(screen.getByTestId('profile-history-reimport-0'));
    expect(screen.getByTestId('profile-collect-inline-panel')).toHaveAttribute('data-panel', 'single');

    fireEvent.click(screen.getByTestId('profile-collect-card'));
    fireEvent.click(screen.getByTestId('profile-history-row-0'));
    fireEvent.click(screen.getByTestId('profile-history-board-0'));
    expect(onGoDashboard).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('profile-history-delete-0'));
    expect(screen.queryByTestId('profile-history-row-1')).toBeNull();
    // 删掉的是最近一条（h2 · 11/27），剩下的 h1（11/28）补到第 0 行
    expect(screen.getByTestId('profile-history-row-0')).toHaveTextContent('11/28 11:28');
  });
});

describe('单次采集的手动停止出口（手机 / 安卓壳 / 桌面壳）', () => {
  /** 造一个安卓壳风格的采集桥（没有 window.rocoDesktop）。 */
  const installBridge = () => {
    let phase: 'idle' | 'capturing' = 'idle';
    const stopCapture = vi.fn(() => '');
    (window as unknown as { RocoCapture?: unknown }).RocoCapture = {
      getState: () =>
        JSON.stringify({
          version: 1,
          supported: true,
          phase,
          message: '',
          packets: 0,
          bytes: 0,
          files: [],
        }),
      startCapture: () => {
        phase = 'capturing';
        return '';
      },
      stopCapture,
    };
    return { stopCapture };
  };

  test('非桌面（无 rocoDesktop）：运行中出现真实可点的「停止采集」，点击调 stopCapture 并回历史列表', async () => {
    const { stopCapture } = installBridge();
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-single'));
    const stop = await screen.findByRole('button', { name: '停止采集' });
    expect(stop.tagName).toBe('BUTTON');
    expect(stop).not.toBeDisabled();
    expect(screen.getByTestId('profile-entry-collect')).toHaveTextContent('采集中…');
    expect(screen.getByTestId('profile-collect-status')).toHaveTextContent('采集中');

    fireEvent.click(stop);
    await waitFor(() => expect(stopCapture).toHaveBeenCalledTimes(1));
    // 停止走现有 stopSingleManual：关运行态 → 回历史列表 → 按钮恢复「单次采集」
    await waitFor(() =>
      expect(screen.getByTestId('profile-collect-inline-panel')).toHaveAttribute('data-panel', 'history'),
    );
    expect(screen.getByTestId('profile-entry-collect')).toHaveTextContent('单次采集');
  });

  test('桌面壳保留原行为与「停止并保存」文案', async () => {
    const { stopCapture } = installBridge();
    (window as unknown as { rocoDesktop?: unknown }).rocoDesktop = { platform: 'win32', version: '1' };
    render(<CollectNearbySection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-collect-single'));
    const stop = await screen.findByRole('button', { name: '停止并保存' });
    expect(screen.queryByRole('button', { name: '停止采集' })).toBeNull();
    fireEvent.click(stop);
    await waitFor(() => expect(stopCapture).toHaveBeenCalledTimes(1));
  });
});
