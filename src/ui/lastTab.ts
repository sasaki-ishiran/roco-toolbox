/**
 * 记住上次停留的页签（旧键 `roco.lastTab`）。
 *
 * 2026-10-24 四入口重构后，新页面不再直接写自己的 page 名，而是经
 * `navigation.legacyLocation()` 换成旧版能理解的五个值——旧版安装升级 / 降级
 * 都不会落到未知页签。读取时这些旧值再由 `initialNavigation()` 映射回新页面。
 */
export type LegacyTab =
  | 'dashboard'
  | 'home'
  | 'myPets'
  | 'coverage'
  | 'swap'
  | 'import'
  | 'market'
  | 'pokedex';

const KEY = 'roco.lastTab';
// market 只读兼容：2026-12-06 集市并进换蛋后不会再写入，旧书签读到就回落 groups。
// pokedex：2026-12-25 收集 · 图鉴（旧版不认识会落回默认页，新版读到直接进图鉴）。
const TABS: LegacyTab[] = [
  'dashboard',
  'home',
  'myPets',
  'coverage',
  'swap',
  'import',
  'market',
  'pokedex',
];

export function readLastTab(): LegacyTab {
  if (typeof window === 'undefined') return 'import';
  // 2026-12-14 设计检查：开发环境下允许用 ?tab= 指定初始页签，
  // 供无头检查工具量到看板/收集/家园等非默认页（独立浏览器实例不共享手动切页）。
  // 仅 DEV 生效，线上打包后条件恒假。
  if (import.meta.env.DEV) {
    try {
      const forced = new URLSearchParams(window.location.search).get('tab');
      if (forced && TABS.includes(forced as LegacyTab)) return forced as LegacyTab;
    } catch {
      /* 读不到（隐私模式）就走下面的常规路径 */
    }
  }
  try {
    const raw = window.localStorage.getItem(KEY);
    return TABS.includes(raw as LegacyTab) ? (raw as LegacyTab) : 'import';
  } catch {
    // 隐私模式 / 存储被禁用：退回默认页，不白屏（2026-10-24）
    return 'import';
  }
}

/** 本机是否已经记过页签（= 不是第一次打开这个应用）。 */
export function hasSavedTab(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function saveLastTab(tab: LegacyTab): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(KEY, tab);
  } catch {
    // 隐私模式 / 配额满：记不住页签不影响功能
  }
}
