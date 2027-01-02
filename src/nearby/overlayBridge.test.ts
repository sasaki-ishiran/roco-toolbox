import { beforeEach, describe, expect, test, vi } from 'vitest';
import { resetCaptureFocusForTest, setCaptureFocus } from '../collector/captureFocusStore';
import type { NearbyOverlayPayload } from './overlayPayload';
import {
  NEARBY_OVERLAY_BRIDGE_VERSION,
  hasNearbyOverlayShell,
  installNearbyOverlayBridge,
  pushNearbyOverlayToShell,
  readNearbyOverlayState,
  resetNearbyOverlayBridgeForTest,
} from './overlayBridge';
import { resetNearbyOverlayPanelsForTest, setNearbyOverlayPanels } from './overlayPanels';

const payload = (overrides: Partial<NearbyOverlayPayload> = {}): NearbyOverlayPayload => ({
  visible: true,
  capturing: true,
  paused: false,
  hasKey: true,
  scene: 10003,
  self: { x: 0, y: 0 },
  pets: [{
    key: 'a', name: '雪豆丁', level: 45, kinds: ['shiny'], rare: true, alert: true,
    nature: '保守', gender: '母', distanceM: 8.8, bearingLabel: '西南', bearingArrow: '↙',
    heightPct: 12.3, weightPct: 8.1, voiceDb: 12,
    x: 100, y: -100,
  }],
  total: 1,
  matched: 1,
  mapPets: [{
    key: 'a', kinds: ['shiny'], rare: true, alert: true, reason: 'shiny', x: 100, y: -100, distanceM: 8.8,
  }],
  rareTotal: 1,
  alertTotal: 1,
  selfEstimated: false,
  selfSource: 'packet' as const,
  selfAt: 1234,
  selfHeading: 90,
  perf: { readAvg: 4, readMax: 9, decodeAvg: 30, decodeMax: 70, bytes: 8192, gapAvg: 260, rounds: 40 },
  updatedAt: 1234,
  ...overrides,
});

const shellWith = (updateNearbyOverlay: (json: string) => string | Promise<string>) => {
  // 新壳才有的桥方法，测试里按结构断言，不改共享的 Window 类型（别的任务在改它）
  window.RocoCapture = { getState: () => '{}', updateNearbyOverlay } as unknown as Window['RocoCapture'];
};

beforeEach(() => {
  resetNearbyOverlayPanelsForTest();
  resetCaptureFocusForTest();
  resetNearbyOverlayBridgeForTest();
  window.localStorage.clear();
  delete window.RocoCapture;
  delete window.RocoNearbyOverlay;
  installNearbyOverlayBridge();
});

describe('网页侧读取接口 window.RocoNearbyOverlay', () => {
  test('安装后壳能读到完整状态：版本 + 面板配置 + 当前 payload', () => {
    const bridge = window.RocoNearbyOverlay;
    expect(bridge?.version).toBe(NEARBY_OVERLAY_BRIDGE_VERSION);
    const state = JSON.parse(bridge!.read());
    expect(state).toEqual({
      version: NEARBY_OVERLAY_BRIDGE_VERSION,
      // 没手动设置过 → 跟随采集模式；默认是跑图模式，所以只有附近面板
      panels: { battle: false, nearby: true },
      payload: null,
    });
    expect(JSON.parse(bridge!.getPanels())).toEqual({ battle: false, nearby: true });
    expect(bridge!.getPayload()).toBe('null');
  });

  test('切换采集模式后读到的面板跟着变（未手动设置时）', () => {
    setCaptureFocus('battle');
    expect(JSON.parse(window.RocoNearbyOverlay!.getPanels())).toEqual({ battle: true, nearby: false });
    setCaptureFocus('nearby');
    expect(JSON.parse(window.RocoNearbyOverlay!.getPanels())).toEqual({ battle: false, nearby: true });
  });

  test('重复安装不报错，手动设置优先于采集模式', () => {
    expect(() => installNearbyOverlayBridge()).not.toThrow();
    setCaptureFocus('battle');
    setNearbyOverlayPanels({ battle: true, nearby: false });
    expect(JSON.parse(window.RocoNearbyOverlay!.getPanels())).toEqual({ battle: true, nearby: false });
    expect(JSON.parse(window.RocoNearbyOverlay!.read()).panels).toEqual({ battle: true, nearby: false });
  });

  test('网页侧桥未安装 / 壳侧桥不存在时读取也不报错', () => {
    delete window.RocoNearbyOverlay;
    expect(() => readNearbyOverlayState()).not.toThrow();
    expect(readNearbyOverlayState()).toEqual({
      version: NEARBY_OVERLAY_BRIDGE_VERSION,
      panels: { battle: false, nearby: true },
      payload: null,
    });
  });

  test('推送后读取接口能拿到带面板配置的 payload', async () => {
    setCaptureFocus('battle');
    setNearbyOverlayPanels({ battle: true, nearby: false });
    const sent = await pushNearbyOverlayToShell(payload());
    expect(sent).toBe(false);
    const state = JSON.parse(window.RocoNearbyOverlay!.read());
    expect(state.payload).toMatchObject({
      visible: true,
      scene: 10003,
      panels: { battle: true, nearby: false },
    });
    expect(state.payload.pets[0]).toMatchObject({ name: '雪豆丁', distanceM: 8.8, bearingLabel: '西南' });
  });
});

describe('推送给安卓壳 updateNearbyOverlay', () => {
  test('旧壳 / 网页没有该方法时静默跳过', async () => {
    expect(hasNearbyOverlayShell()).toBe(false);
    await expect(pushNearbyOverlayToShell(payload())).resolves.toBe(false);
  });

  test('有桥时把同一份字段（含 panels）JSON 推给原生', async () => {
    setCaptureFocus('battle');
    const update = vi.fn((_json: string) => 'ok');
    shellWith(update);
    expect(hasNearbyOverlayShell()).toBe(true);
    await expect(pushNearbyOverlayToShell(payload())).resolves.toBe(true);
    expect(update).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(String(update.mock.calls[0][0]));
    expect(sent).toMatchObject({
      visible: true,
      capturing: true,
      hasKey: true,
      scene: 10003,
      selfEstimated: false,
      // 战斗模式 + 未手动设置 → 壳不画跑图小地图
      panels: { battle: true, nearby: false },
    });
    expect(sent.pets).toHaveLength(1);
    expect(sent.total).toBe(1);
    expect(sent.updatedAt).toBe(1234);
  });

  test('手动改过开关时按手动值推（战斗模式也能强制打开附近）', async () => {
    setCaptureFocus('battle');
    setNearbyOverlayPanels({ battle: true, nearby: true });
    const update = vi.fn((_json: string) => 'ok');
    shellWith(update);
    await pushNearbyOverlayToShell(payload());
    expect(JSON.parse(String(update.mock.calls[0][0])).panels).toEqual({ battle: true, nearby: true });
  });

  test('壳桥抛错 / 拒绝时网页不受影响', async () => {
    shellWith(() => { throw new Error('bridge boom'); });
    await expect(pushNearbyOverlayToShell(payload())).resolves.toBe(false);
    shellWith(() => Promise.reject(new Error('bridge reject')));
    await expect(pushNearbyOverlayToShell(payload())).resolves.toBe(false);
  });

  test('停止采集时推送 visible=false，壳侧据此收起并隐藏', async () => {
    const update = vi.fn((_json: string) => 'ok');
    shellWith(update);
    await pushNearbyOverlayToShell(payload({ visible: false, capturing: false }));
    const sent = JSON.parse(String(update.mock.calls[0][0]));
    expect(sent.visible).toBe(false);
    expect(sent.capturing).toBe(false);
  });
});
