/**
 * 首页「核心常用」3×2 宫格的自定义顺序存储（localStorage）。
 *
 * 仅存 id 数组；读取时自动去重、过滤已移出核心区的旧 id、补全新增的默认项，
 * 隐私模式或存储损坏时静默回退默认顺序。
 */
export type HomeCommonId =
  | 'inventory'
  | 'egg-stock'
  | 'market'
  | 'dashboard'
  | 'pokedex'
  | 'mothers';

export const DEFAULT_HOME_GRID_ORDER: readonly HomeCommonId[] = [
  'inventory',
  'egg-stock',
  'market',
  'dashboard',
  'pokedex',
  'mothers',
];

const STORAGE_KEY = 'roco.homeGridOrder.v1';

const VALID_IDS: ReadonlySet<string> = new Set(DEFAULT_HOME_GRID_ORDER);

/** 归一化顺序：保留有效的已存项，补全缺失的默认项。 */
export function normalizeHomeGridOrder(raw: unknown): HomeCommonId[] {
  const result: HomeCommonId[] = [];
  const seen = new Set<HomeCommonId>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && VALID_IDS.has(item)) {
        const id = item as HomeCommonId;
        if (!seen.has(id)) {
          seen.add(id);
          result.push(id);
        }
      }
    }
  }
  for (const id of DEFAULT_HOME_GRID_ORDER) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function readHomeGridOrder(): HomeCommonId[] {
  if (typeof window === 'undefined') return [...DEFAULT_HOME_GRID_ORDER];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_HOME_GRID_ORDER];
    return normalizeHomeGridOrder(JSON.parse(raw));
  } catch {
    return [...DEFAULT_HOME_GRID_ORDER];
  }
}

export function saveHomeGridOrder(order: readonly HomeCommonId[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeHomeGridOrder(order)));
  } catch {
    // 隐私模式 / 配额满：本次仍生效
  }
}

export function resetHomeGridOrder(): HomeCommonId[] {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // 静默兜底
    }
  }
  return [...DEFAULT_HOME_GRID_ORDER];
}

export function swapHomeGridItems(
  order: readonly HomeCommonId[],
  firstIndex: number,
  secondIndex: number,
): HomeCommonId[] {
  if (
    firstIndex === secondIndex ||
    firstIndex < 0 ||
    secondIndex < 0 ||
    firstIndex >= order.length ||
    secondIndex >= order.length
  ) {
    return [...order];
  }
  const next = [...order];
  const temp = next[firstIndex]!;
  next[firstIndex] = next[secondIndex]!;
  next[secondIndex] = temp;
  return next;
}
