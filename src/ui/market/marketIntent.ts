/**
 * 「去集市筛选」的跳转意图：调用方写入搜索词与条件，集市页挂载时取走并应用（2026-12-08）。
 * 一次性消费，避免切回去又被重新应用。
 */
export interface MarketIntent {
  query?: string;
  species?: readonly string[];
  natures?: readonly string[];
  bodies?: readonly string[];
  voices?: readonly string[];
  greenNest?: boolean;
  /** true = 只看当前可买的 active 挂单（计划收集匹配入口用：结果集合 = 卡上 N 只可买候选）。 */
  activeOnly?: boolean;
  /** true = 先清空其它筛选再应用（计划收集匹配入口用，保证结果集合与卡上计数一致）。 */
  replace?: boolean;
}

let pending: MarketIntent | null = null;

export function setMarketIntent(next: MarketIntent): void {
  pending = next;
}

export function takeMarketIntent(): MarketIntent | null {
  const value = pending;
  pending = null;
  return value;
}
