/**
 * 匿名使用统计（自建埋点，2026-10-06）
 *
 * 只上报「随机设备 id + 事件名 + 少量参数」：不采集精灵内容、不做用户画像、不用 cookie。
 * 用户可以在「设置」里关掉（localStorage `roco.analyticsOff`）。
 *
 * 攒批上报：满 20 条 / 每 15 秒 / 页面切到后台时各发一次；失败就留在队列里下次重试
 * （不影响任何功能，网络不通时静默丢弃）。
 */
import { newUuid } from '../shared/uuid';

const DEVICE_KEY = 'roco.deviceId';
const OPT_OUT_KEY = 'roco.analyticsOff';
const TOKEN_KEY = 'roco.deviceToken';
/** 浏览器里「服务器地址」的覆盖值；换站等于换身份，保存后由页面重载生效 */
export const API_BASE_KEY = 'roco.apiBase';
const MAX_QUEUE = 200;
const BATCH_SIZE = 20;
const FLUSH_INTERVAL_MS = 15_000;

/** 去掉首尾空白和末尾斜杠：所有调用方都直接拼 `${API_BASE}/api/...`。 */
export function normalizeApiBase(raw: string | null | undefined): string {
  return (raw ?? '').trim().replace(/\/+$/, '');
}

/** 构建期指定的 API 基址（`VITE_API_BASE`），没有就是空串。 */
export function envApiBase(): string {
  return normalizeApiBase(import.meta.env.VITE_API_BASE);
}

/**
 * 浏览器里保存的服务器地址覆盖是否允许生效（RV-23）：只认测试构建 `VITE_ANNOTATOR=1`。
 *
 * 正式包（不带该变量）完全忽略 `localStorage.roco.apiBase`，避免任何人在正式站写一个键
 * 就把接口指到别处；设置里的「服务器地址」行也用同一个构建开关。
 */
export function apiOverrideAllowed(): boolean {
  return import.meta.env.VITE_ANNOTATOR === '1';
}

/** 浏览器里保存的 API 基址覆盖；正式构建 / 没有覆盖都返回空串。 */
export function storedApiBase(): string {
  if (!apiOverrideAllowed()) return '';
  if (typeof window === 'undefined') return '';
  try {
    return normalizeApiBase(window.localStorage.getItem(API_BASE_KEY));
  } catch {
    return '';
  }
}

export function setStoredApiBase(base: string): string {
  const normalized = normalizeApiBase(base);
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(API_BASE_KEY, normalized);
  }
  return normalized;
}

export function clearStoredApiBase(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(API_BASE_KEY);
}

/**
 * 解析当前 API 基址：浏览器覆盖 > 构建期 `VITE_API_BASE` > dev 兜底 > 同源相对路径。
 *
 * 生产构建默认是空串，所有接口走同源 `/api/...`；自托管（dist 放在别的域名下）时
 * 用 `VITE_API_BASE=https://... npm run build` 指定，或在测试构建里从设置里改。
 */
export function resolveApiBase(input: {
  storedBase?: string | null;
  envBase?: string | null;
  isDev?: boolean;
}): string {
  return (
    normalizeApiBase(input.storedBase) ||
    normalizeApiBase(input.envBase) ||
    (input.isDev ? 'https://roco-toolbox.pages.dev' : '')
  );
}

/** 本地 dev 时前端跑在 vite（没有 /api），指向线上 Pages；线上与 API 同域，走相对路径 */
export const API_BASE = resolveApiBase({
  storedBase: storedApiBase(),
  envBase: import.meta.env.VITE_API_BASE,
  isDev: import.meta.env.DEV,
});

interface QueuedEvent {
  name: string;
  props?: Record<string, unknown>;
  ts: number;
}

let queue: QueuedEvent[] = [];
let timer: ReturnType<typeof setInterval> | null = null;

/** 匿名设备 id：首次使用时生成并长期保存（换设备/清数据就是新设备） */
export function deviceId(): string {
  if (typeof window === 'undefined') return '';
  let id = window.localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = newUuid();
    window.localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export function analyticsEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(OPT_OUT_KEY) !== '1';
  } catch {
    // 隐私模式 / 存储被禁用时按「不可上报」处理，埋点绝不能影响正常功能。
    return false;
  }
}

/**
 * 只有线上构建才上报：本地 dev / e2e（vite dev）不上报，免得把测试流量算进真实数据。
 * 想本地调试时，控制台执行 localStorage.setItem('roco.analyticsForce', '1') 即可放开。
 */
function canSend(): boolean {
  if (typeof window === 'undefined') return false;
  if (import.meta.env.PROD) return true;
  try {
    return window.localStorage.getItem('roco.analyticsForce') === '1';
  } catch {
    return false;
  }
}

export function setAnalyticsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(OPT_OUT_KEY, enabled ? '0' : '1');
  if (!enabled) queue = [];
}

/** 运行环境：装了壳的 APK / 装成 PWA / 普通浏览器 */
export function platform(): 'apk' | 'pwa' | 'web' {
  if (typeof window === 'undefined') return 'web';
  if (window.RocoShare) return 'apk';
  if (window.matchMedia?.('(display-mode: standalone)').matches) return 'pwa';
  return 'web';
}

export function track(name: string, props?: Record<string, unknown>): void {
  try {
    if (!analyticsEnabled() || !canSend() || typeof fetch === 'undefined') return;
    queue.push({ name, props, ts: Date.now() });
    if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
    if (queue.length >= BATCH_SIZE) {
      void flushEvents();
      return;
    }
    if (timer === null) {
      timer = setInterval(() => {
        void flushEvents();
      }, FLUSH_INTERVAL_MS);
    }
  } catch {
    // 统计是旁路能力：任何异常（含存储不可用）都不能冒泡打断页面交互。
  }
}

/** 上报队列里的事件（可手动调用；页面切到后台时也会调） */
export async function flushEvents(): Promise<void> {
  if (queue.length === 0 || !analyticsEnabled() || !canSend()) return;
  const batch = queue.slice(0, BATCH_SIZE);
  queue = queue.slice(batch.length);
  try {
    const token = window.localStorage.getItem(TOKEN_KEY);
    const response = await fetch(`${API_BASE}/api/event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        deviceId: deviceId(),
        appVersion: typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : '',
        platform: platform(),
        events: batch,
      }),
      keepalive: true,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch {
    // 上报失败不打扰用户：把没发出去的塞回队首，下次再试（队列有上限）
    queue = [...batch, ...queue].slice(-MAX_QUEUE);
  }
}

/** App 启动时挂一次：切到后台/关页面前把队列发出去 */
export function installFlushOnHide(): () => void {
  if (typeof document === 'undefined') return () => {};
  const onHidden = () => {
    if (document.visibilityState === 'hidden') void flushEvents();
  };
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('pagehide', onHidden);
  return () => {
    document.removeEventListener('visibilitychange', onHidden);
    window.removeEventListener('pagehide', onHidden);
  };
}
