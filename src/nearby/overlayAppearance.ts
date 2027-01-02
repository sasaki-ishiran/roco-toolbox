/**
 * 手机悬浮窗 HUD 外观（2027-01-01 定稿）：主题 / 透明度 / 大小。
 *
 * 只存本机偏好，随下一次 nearby overlay payload 的 `appearance` 字段推给安卓壳。
 * 没有装新版壳也照常工作（网页只保存，不影响页面）。
 */
export type OverlayTheme = 'light' | 'dark' | 'system';
export type OverlaySize = 'compact' | 'standard' | 'relaxed';

export interface OverlayAppearance {
  theme: OverlayTheme;
  /** 背景/整体透明度百分比 60–100 */
  opacity: number;
  size: OverlaySize;
}

export const OVERLAY_APPEARANCE_KEY = 'roco.overlayAppearance.v1';
export const DEFAULT_OVERLAY_APPEARANCE: OverlayAppearance = {
  theme: 'light',
  opacity: 92,
  size: 'standard',
};

const listeners = new Set<() => void>();

/** 监听本机外观设置变化；「悬浮窗外观」改一项就立即触发 nearby payload 重推。 */
export function subscribeOverlayAppearance(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function normalize(raw: unknown): OverlayAppearance {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_OVERLAY_APPEARANCE };
  const item = raw as Partial<Record<keyof OverlayAppearance, unknown>>;
  const theme: OverlayTheme = item.theme === 'dark' || item.theme === 'system' ? item.theme : 'light';
  const size: OverlaySize = item.size === 'compact' || item.size === 'relaxed' ? item.size : 'standard';
  const rawOpacity = typeof item.opacity === 'number' && Number.isFinite(item.opacity)
    ? item.opacity
    : DEFAULT_OVERLAY_APPEARANCE.opacity;
  return {
    theme,
    size,
    opacity: Math.max(60, Math.min(100, Math.round(rawOpacity / 5) * 5)),
  };
}

export function readOverlayAppearance(): OverlayAppearance {
  if (typeof window === 'undefined') return { ...DEFAULT_OVERLAY_APPEARANCE };
  try {
    const raw = window.localStorage.getItem(OVERLAY_APPEARANCE_KEY);
    return raw ? normalize(JSON.parse(raw)) : { ...DEFAULT_OVERLAY_APPEARANCE };
  } catch {
    return { ...DEFAULT_OVERLAY_APPEARANCE };
  }
}

export function writeOverlayAppearance(next: OverlayAppearance): OverlayAppearance {
  const normalized = normalize(next);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(OVERLAY_APPEARANCE_KEY, JSON.stringify(normalized));
    } catch {
      // localStorage 不可用（隐私模式）时至少保留当前会话的选择。
    }
  }
  for (const listener of listeners) listener();
  return normalized;
}
