import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { resetBattleTargetForTest, setBattleTarget } from '../collector/battleTargetStore';
import { resetCaptureFocusForTest, setCaptureFocus } from '../collector/captureFocusStore';
import type { NearbySnapshot } from '../collector/nearbyStore';
import {
  NEARBY_SNAPSHOT_TTL_MS,
  resetNearbyStoreForTest,
  writeNearbySnapshot,
} from '../collector/nearbyStore';
import { resetNearbyOverlayBridgeForTest } from './overlayBridge';
import {
  resetNearbyOverlayPanelsForTest,
  setNearbyOverlayPanel,
  setNearbyOverlayPanels,
} from './overlayPanels';
import { useNearbyOverlayPush } from './useNearbyOverlayPush';

function Harness() {
  useNearbyOverlayPush();
  return null;
}

const snapshot: NearbySnapshot = {
  session: 'capture-1.pcap',
  scene: 10003,
  pets: [{
    key: 'rare', cfgId: 10001, petId: 3002, name: '护主犬', level: 37, voiceDb: 100,
    weightPct: 99, kinds: ['big', 'high'], rare: true, alertReason: '+100dB 婉转声',
    distanceM: null, pos: { x: 100, y: 0, z: 0 },
  }],
  self: null,
  encounter: null,
  updatedAt: Date.now(),
};

type Phase = 'idle' | 'starting' | 'capturing' | 'stopping' | 'failed';

function installShell(phase: () => Phase) {
  const update = vi.fn((_json: string) => 'ok');
  (window as unknown as { RocoCapture: unknown }).RocoCapture = {
    getState: () => JSON.stringify({
      version: 1, supported: true, phase: phase(), message: '',
      packets: 1, bytes: 1, files: [], progressVersion: 1,
      fileId: 'capture-1.pcap', savedBytes: 1,
    }),
    updateNearbyOverlay: update,
  };
  return update;
}

function lastPayload(update: ReturnType<typeof vi.fn>) {
  return JSON.parse(String(update.mock.calls[update.mock.calls.length - 1][0]));
}

describe('useNearbyOverlayPush（应用级悬浮面板推送）', () => {
  beforeEach(() => {
    resetNearbyStoreForTest();
    resetNearbyOverlayBridgeForTest();
    resetNearbyOverlayPanelsForTest();
    resetCaptureFocusForTest();
    resetBattleTargetForTest();
    delete (window as unknown as { RocoCapture?: unknown }).RocoCapture;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    delete (window as unknown as { RocoCapture?: unknown }).RocoCapture;
  });

  test('采集从「我的」页开始（附近页没挂载）也会把面板推给安卓壳', async () => {
    const update = installShell(() => 'capturing');
    writeNearbySnapshot(snapshot);

    render(<Harness />);

    await waitFor(() => expect(update).toHaveBeenCalled());
    const sent = lastPayload(update);
    expect(sent.visible).toBe(true);
    expect(sent.pets.length).toBe(1);
    // 没手动改过开关 → 跟随采集模式；默认跑图模式，所以只开附近
    expect(sent.panels).toEqual({ battle: false, nearby: true });
  });

  test('切换采集模式后立即按新模式重推（战斗模式不画跑图小地图）', async () => {
    const update = installShell(() => 'capturing');
    writeNearbySnapshot(snapshot);
    render(<Harness />);
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(lastPayload(update).panels).toEqual({ battle: false, nearby: true });

    act(() => {
      setCaptureFocus('battle');
    });

    await waitFor(() => expect(lastPayload(update).panels).toEqual({ battle: true, nearby: false }));

    act(() => {
      setCaptureFocus('nearby');
    });

    await waitFor(() => expect(lastPayload(update).panels).toEqual({ battle: false, nearby: true }));
  });

  test('手动改过开关后切模式也按手动值推（手动优先）', async () => {
    const update = installShell(() => 'capturing');
    writeNearbySnapshot(snapshot);
    render(<Harness />);
    await waitFor(() => expect(update).toHaveBeenCalled());

    act(() => {
      setNearbyOverlayPanel('nearby', true);
      setNearbyOverlayPanel('battle', true);
    });
    await waitFor(() => expect(lastPayload(update).panels).toEqual({ battle: true, nearby: true }));

    act(() => {
      setCaptureFocus('battle');
    });
    // 手动两块都开后，切到战斗模式也不会把附近面板吞掉
    await waitFor(() => expect(lastPayload(update).panels).toEqual({ battle: true, nearby: true }));
  });

  test('停更超过 TTL 也不清空：仍推最后一帧，只带 paused 标记', async () => {
    const update = installShell(() => 'capturing');
    writeNearbySnapshot({ ...snapshot, updatedAt: Date.now() - NEARBY_SNAPSHOT_TTL_MS - 1 });

    render(<Harness />);

    await waitFor(() => expect(update).toHaveBeenCalled());
    const sent = lastPayload(update);
    expect(sent.visible).toBe(true);
    expect(sent.paused).toBe(true);
    expect(sent.pets.length).toBe(1);
    expect(sent.total).toBe(1);
  });

  test('停止采集时推一次 visible=false，壳侧据此收起', async () => {
    let phase: Phase = 'capturing';
    const update = installShell(() => phase);
    writeNearbySnapshot(snapshot);
    render(<Harness />);
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(lastPayload(update).visible).toBe(true);

    phase = 'stopping';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await waitFor(() => expect(lastPayload(update).visible).toBe(false));
  });

  test('页面卸载时也兜底推一次收起，壳不会停在最后一帧', async () => {
    const update = installShell(() => 'capturing');
    writeNearbySnapshot(snapshot);
    const view = render(<Harness />);
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(lastPayload(update).visible).toBe(true);

    view.unmount();

    expect(lastPayload(update).visible).toBe(false);
  });

  test('切换面板开关后立即重推配置', async () => {
    const update = installShell(() => 'capturing');
    writeNearbySnapshot(snapshot);
    render(<Harness />);
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(lastPayload(update).panels).toEqual({ battle: false, nearby: true });

    act(() => {
      // 主界面当前是跑图雷达：在抽屉里把另一项（战斗）也打开 → 显式双开
      setNearbyOverlayPanel('battle', true);
    });

    await waitFor(() => expect(lastPayload(update).panels).toEqual({ battle: true, nearby: true }));
  });

  test('主界面切 Tab 自动联动悬浮窗：单项跟随模式切换，显式双开保持不变', async () => {
    const update = installShell(() => 'capturing');
    writeNearbySnapshot(snapshot);
    render(<Harness />);
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(lastPayload(update).panels).toEqual({ battle: false, nearby: true });

    // 旧版留下的「只开战斗」单项设置不再锁死：主界面是跑图雷达，悬浮窗就是跑图
    act(() => {
      setNearbyOverlayPanels({ battle: true, nearby: false });
    });
    await waitFor(() => expect(lastPayload(update).panels).toEqual({ battle: false, nearby: true }));

    act(() => {
      setCaptureFocus('battle');
    });
    await waitFor(() => expect(lastPayload(update).panels).toEqual({ battle: true, nearby: false }));

    // 用户主动勾成双开后，主界面再切回跑图也保持双开不动
    act(() => {
      setNearbyOverlayPanels({ battle: true, nearby: true });
    });
    await waitFor(() => expect(lastPayload(update).panels).toEqual({ battle: true, nearby: true }));

    act(() => {
      setCaptureFocus('nearby');
    });
    await waitFor(() => expect(lastPayload(update).panels).toEqual({ battle: true, nearby: true }));
    expect(lastPayload(update).panels).toEqual({ battle: true, nearby: true });
  });

  test('节流窗口内到达的新坐标不丢：窗口结束时尾随补推最新一帧', async () => {
    vi.useFakeTimers();
    const update = installShell(() => 'capturing');
    writeNearbySnapshot(snapshot);
    render(<Harness />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(update).toHaveBeenCalledTimes(1);

    // 窗口内又来一帧：立即推被节流挡住，但不能像以前那样直接丢掉
    act(() => {
      writeNearbySnapshot({ ...snapshot, self: { x: 100, y: 200 } });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(update).toHaveBeenCalledTimes(1);

    // 窗口（250ms）一结束补推，且补的是最新快照
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(update).toHaveBeenCalledTimes(2);
    expect(lastPayload(update).self).toEqual({ x: 100, y: 200 });
  });

  test('安卓壳保底心跳：__rocoOverlayTick 绕过节流，强制推最新一帧（2026-11-29 R8）', async () => {
    vi.useFakeTimers();
    const update = installShell(() => 'capturing');
    writeNearbySnapshot(snapshot);
    render(<Harness />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(update).toHaveBeenCalledTimes(1);
    expect(typeof window.__rocoOverlayTick).toBe('function');

    act(() => {
      writeNearbySnapshot({ ...snapshot, self: { x: 7, y: 8 } });
    });
    // 网页定时器被隐藏页节流、尾随补发还没到点：只靠壳的原生心跳推一次
    await act(async () => {
      window.__rocoOverlayTick?.();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(update).toHaveBeenCalledTimes(2);
    expect(lastPayload(update).self).toEqual({ x: 7, y: 8 });
  });

  test('需求下线后普通精灵不再被标成 demand，reason 只按提醒 / 稀有', async () => {
    const update = installShell(() => 'capturing');
    writeNearbySnapshot({
      ...snapshot,
      pets: [
        ...snapshot.pets,
        {
          key: 'plain', cfgId: 10003, petId: 99999, name: '普通精灵', level: 6, voiceDb: 0,
          weightPct: 50, kinds: [], rare: false, alertReason: null,
          distanceM: null, pos: { x: 200, y: 0, z: 0 },
        },
      ],
      self: { x: 0, y: 0 },
    });

    render(<Harness />);

    await waitFor(() => expect(update).toHaveBeenCalled());
    const sent = lastPayload(update);
    expect(sent.pets.map((item: { key: string }) => item.key)).toEqual(['rare', 'plain']);
    expect(sent.pets.map((item: { reason: string | null }) => item.reason)).toEqual(['alert', null]);
    expect(sent.pets.some((item: { reason: string | null }) => item.reason === 'demand')).toBe(false);
    expect(sent.matched).toBe(2);
    expect(sent.total).toBe(2);
  });

  test('推给原生悬浮窗的 battle 补齐 kinds/mutation/负分贝/强提醒色，且仅遇敌变化也会重推', async () => {
    vi.useFakeTimers();
    const update = installShell(() => 'capturing');
    // 附近无强提醒宠物，先推一次空遇敌
    const quietSnapshot: NearbySnapshot = {
      ...snapshot,
      pets: [{
        key: 'plain', cfgId: 10003, petId: 99999, name: '普通精灵', level: 6, voiceDb: 0,
        weightPct: 50, kinds: [], rare: false, alertReason: null,
        distanceM: null, pos: { x: 200, y: 0, z: 0 },
      }],
      encounter: null,
    };
    writeNearbySnapshot(quietSnapshot);
    render(<Harness />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(update).toHaveBeenCalledTimes(1);
    expect(lastPayload(update).battle).toBeNull();
    expect(lastPayload(update).alertTone).toBeNull();

    // 仅遇敌变化（S6 守卫 1660 奇妙的记忆 = 奇异，负分贝 -13，命中战斗目标）→ 必须立即重推
    act(() => {
      setBattleTarget({
        natures: ['大胆'], gender: '', voices: [], bodies: [], mode: 'any',
      });
      writeNearbySnapshot({
        ...quietSnapshot,
        encounter: {
          guardName: '奇妙的记忆',
          rewardPetId: 3002,
          rewardName: '护主犬',
          level: 42,
          natureId: 5,
          natureConfirmed: true,
          nature: '大胆',
          gender: '母',
          height: 150,
          weight: 50000,
          heightPct: 88.5,
          weightPct: 92.3,
          bodyKinds: ['big'],
          voiceDb: -13,
          mutation: 0,
          kinds: ['exotic', 'big'],
        },
      });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(update.mock.calls.length).toBeGreaterThanOrEqual(2);
    const sent = lastPayload(update);
    expect(sent.battle).toMatchObject({
      guardName: '奇妙的记忆',
      name: '护主犬',
      level: 42,
      gender: '母',
      nature: '大胆',
      heightPct: 88.5,
      weightPct: 92.3,
      voiceDb: -13,
      bodyKinds: ['big'],
      kinds: ['exotic', 'big'],
      mutation: 0,
      hitTarget: true,
    });
    expect(sent.alertTone).toBe('green');
  });

  test('未命中战斗目标但附近有强提醒精灵时 alertTone 为 red', async () => {
    const update = installShell(() => 'capturing');
    // snapshot 默认有一只 alertReason='+100dB 婉转声' 的精灵
    writeNearbySnapshot(snapshot);
    render(<Harness />);
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(lastPayload(update).alertTone).toBe('red');
  });
});
