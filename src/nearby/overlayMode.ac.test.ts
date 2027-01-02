import { describe, expect, test } from 'vitest';
import { resolveOverlayPanels } from './overlayMode';

/**
 * AC-51（2026-11-29 用户实机反馈；A=审核方写）
 *
 * 用户原话：「我选择战斗，悬浮窗还是把跑图的小地图展示出来了，这里优化一下」
 * 用户已确认规则：「跟随当前采集模式；悬浮窗设置里的两个开关仍然可手动强制打开」。
 *
 * 规则（被测纯函数；2027-01-01 二期补充「尊重双开」）：
 * - 用户没手动改过面板开关（prefs 为 null）→ **只显示当前采集模式那一块**
 *   - 战斗模式：`{ battle: true, nearby: false }`
 *   - 跑图模式：`{ battle: false, nearby: true }`
 * - 用户手动设为「双开」（两项都开）→ 切模式也保持双开不动
 * - 只开单项（含旧版留下的单项设置）→ 跟随主界面模式自动切换
 *
 * 被测模块（由实现方按此签名实现）：`src/nearby/overlayMode.ts`
 */
describe('AC-51 悬浮窗跟随采集模式', () => {
  test('AC-51 战斗模式 + 未手动设置 → 只显示战斗，不显示小地图/附近', () => {
    expect(resolveOverlayPanels('battle', null)).toEqual({ battle: true, nearby: false });
  });

  test('AC-51 跑图模式 + 未手动设置 → 只显示附近（含小地图），不显示战斗', () => {
    expect(resolveOverlayPanels('nearby', null)).toEqual({ battle: false, nearby: true });
  });

  test('AC-51 用户手动设置优先：战斗模式下手动打开附近 → 两块都显示', () => {
    expect(resolveOverlayPanels('battle', { battle: true, nearby: true })).toEqual({
      battle: true,
      nearby: true,
    });
  });

  test('二期：只开单项不锁死，跑图模式自动切为跑图块', () => {
    expect(resolveOverlayPanels('nearby', { battle: true, nearby: false })).toEqual({
      battle: false,
      nearby: true,
    });
    expect(resolveOverlayPanels('battle', { battle: false, nearby: true })).toEqual({
      battle: true,
      nearby: false,
    });
  });

  test('二期：显式双开在两种模式下都保持双开', () => {
    expect(resolveOverlayPanels('nearby', { battle: true, nearby: true })).toEqual({
      battle: true,
      nearby: true,
    });
    expect(resolveOverlayPanels('battle', { battle: true, nearby: true })).toEqual({
      battle: true,
      nearby: true,
    });
  });
});
