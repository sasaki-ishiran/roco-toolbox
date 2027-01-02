import type { CaptureFocus } from '../collector/captureFocusStore';
import type { NearbyOverlayPanels } from './overlayPanels';

/**
 * 悬浮面板跟随主界面模式（2026-11-29 AC-51；2027-01-01 二期：尊重双开）。
 *
 * 用户明确口径（二期）：
 * - 在悬浮窗设置里主动勾成「双开」（战斗 + 跑图两项都开）→ 切 Tab 保持双开不动；
 * - 没双开（未手动设置，或只开单项）→ 跟随主界面：切到「跑图雷达」只显示跑图块、
 *   切到「赛季奇遇」只显示战斗块，主界面切 Tab 时自动把悬浮窗带过去。
 *
 * 这里只做纯计算，不读 store、不碰 localStorage：调用方给什么就算什么。
 */
const BATTLE_ONLY: NearbyOverlayPanels = { battle: true, nearby: false };
const NEARBY_ONLY: NearbyOverlayPanels = { battle: false, nearby: true };

export function isManualDualPanels(manual: NearbyOverlayPanels | null): boolean {
  return manual != null && manual.battle && manual.nearby;
}

/**
 * PC 悬浮小窗默认显示两块（2026-11-29 R12）。
 *
 * 手机上的「跟随采集模式」是因为只有一颗球、展开后要跟当前玩法；PC 是没有悬浮球的
 * 独立置顶窗，用户要的是同时看到战斗 + 跑图，所以未手动设置时默认双开。
 * 用户手动改过「悬浮窗显示」开关时，仍以手动值为准。
 */
export const DESKTOP_OVERLAY_PANELS: NearbyOverlayPanels = { battle: true, nearby: true };

export function resolveDesktopOverlayPanels(manual: NearbyOverlayPanels | null): NearbyOverlayPanels {
  if (manual !== null) return { battle: manual.battle, nearby: manual.nearby };
  return DESKTOP_OVERLAY_PANELS;
}

export function resolveOverlayPanels(
  focus: CaptureFocus,
  manual: NearbyOverlayPanels | null,
): NearbyOverlayPanels {
  // 只有用户显式双开才锁成两块都显示；其它情况（含旧版留下的单项设置）都跟随主界面模式。
  if (isManualDualPanels(manual)) return { battle: true, nearby: true };
  const followed = focus === 'battle' ? BATTLE_ONLY : NEARBY_ONLY;
  return { battle: followed.battle, nearby: followed.nearby };
}
