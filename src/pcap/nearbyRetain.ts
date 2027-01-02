import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import type { LiveNearbyPet } from '../collector/captureProgress';

/**
 * 附近常驻列表的定期清理（2026-11-06）。
 *
 * 用户口径：常驻列表只保留高价值精灵（稀有 / 目标出现 / 炫彩异色污染），普通精灵离开视野就清掉；
 * 高价值精灵离开后再保留 10 分钟，避免刚走开就丢记录，也防止列表无限增长。
 * 2026-11-25 需求中心下线，不再有「命中需求」这条保留理由。
 *
 * 2026-11-28 口径修正：「全部」档展示的是**当前快照里的全部精灵**（见
 * {@link composeNearbyRows}）∪ 已离开视野的高价值常驻条目；常驻表本身仍然只收高价值，
 * 避免被普通精灵灌满（30s 定时清理也必须先过 {@link retainablePets}）。
 */
export const RETAIN_TTL_MS = 10 * 60 * 1000;
export const RETAIN_MAX_ENTRIES = 60;

export interface RetainedEntry {
  key: string;
  pet: LiveNearbyPet;
  firstSeenAt: number;
  lastSeenAt: number;
  /** 是否仍在当前附近列表里；false = 已离开视野，等待 TTL 清理 */
  present: boolean;
  /** 稀有或目标出现：离开后仍保留 */
  highValue: boolean;
}

export interface RetainClassify {
  highValue: boolean;
}

function invalid(op: string): never {
  throw new RocoBridgeError(op, 'invalid-result');
}

// 帧内仅传分类字段。名称、坐标、个体详情等始终保留在宿主。
function facts(pet: LiveNearbyPet) {
  return [pet.rare, Boolean(pet.alertReason), pet.kinds];
}

function shownKeys(shown: readonly RetainedEntry[]) {
  return shown.map(row => [row.key, row.firstSeenAt]);
}

function retainedKeys(rows: readonly RetainedEntry[]) {
  return rows.map(row => [row.key, row.firstSeenAt, row.lastSeenAt, row.highValue]);
}

// 回调由宿主依次调用一次，Rust 根据回调结果做排序、淘汰和保留判定。
function classified(current: readonly LiveNearbyPet[], classify: (pet: LiveNearbyPet) => RetainClassify) {
  return current.map(pet => [pet.key, classify(pet).highValue]);
}

// 在场行是 [当前下标, 首次出现时间, 高价值]，离场行只返回旧常驻下标。
// 两类下标各自保持原始顺序，恢复原始 pet 引用，拒绝越界、乱序和重复下标。
function restoreRows(
  op: string,
  result: unknown,
  current: readonly LiveNearbyPet[],
  previous: readonly RetainedEntry[],
  now: number,
): RetainedEntry[] {
  if (!Array.isArray(result)) return invalid(op);
  let lastCurrent = -1;
  let lastPrevious = -1;
  return result.map(row => {
    if (typeof row === 'number') {
      if (!Number.isInteger(row) || row <= lastPrevious || row >= previous.length) return invalid(op);
      lastPrevious = row;
      return { ...previous[row], present: false };
    }
    if (!Array.isArray(row) || row.length !== 3 || lastPrevious >= 0) return invalid(op);
    const [index, firstSeenAt, highValue] = row;
    if (!Number.isInteger(index) || index <= lastCurrent || index >= current.length
      || !Number.isFinite(firstSeenAt) || typeof highValue !== 'boolean') return invalid(op);
    lastCurrent = index;
    const pet = current[index];
    return { key: pet.key, pet, firstSeenAt, lastSeenAt: now, present: true, highValue };
  });
}

/**
 * 常驻列表的「高价值」口径（2026-11-06 用户反馈收紧，2026-11-09 补回稀有）：
 * - 可主动提醒（±100dB，或体重牌 + 声音牌）；
 * - 稀有（与附近页「稀有」筛选同一口径，雷达上能看到就必须能在列表里看到）；
 * - 炫彩 / 异色 / 污染。
 *
 * 只有单一「大块头 / 小不点 / 婉转声 / 粗嗓门」牌子的普通精灵只在雷达/当前视野显示，
 * 不再进入常驻列表。
 */
export function isHighValuePet(pet: LiveNearbyPet): boolean {
  const result = invokeOrThrow('isHighValuePet', [facts(pet)]);
  return typeof result === 'boolean' ? result : invalid('isHighValuePet');
}

export interface RetainOptions {
  ttlMs?: number;
  maxEntries?: number;
}

/**
 * 能进常驻表的精灵：只有高价值（`classify().highValue`，页面里包含稀有 / 目标出现 /
 * 炫彩异色污染 / 蹲守目标）。普通精灵不写常驻，否则离开视野后也清不掉、表会被灌满。
 */
export function retainablePets(
  current: readonly LiveNearbyPet[],
  classify: (pet: LiveNearbyPet) => RetainClassify,
): LiveNearbyPet[] {
  const flags = current.map(pet => classify(pet).highValue);
  const result = invokeOrThrow('retainablePets', [flags]);
  if (!Array.isArray(result)) return invalid('retainablePets');
  let last = -1;
  return result.map(index => {
    if (!Number.isInteger(index) || index <= last || index >= current.length) return invalid('retainablePets');
    last = index;
    return current[index];
  });
}

/**
 * 附近列表的展示数据（2026-11-28）：
 * 当前快照里的**全部**精灵 ∪ 已离开视野但仍在 TTL 内的高价值常驻条目。
 *
 * - 普通精灵只出现在 `current` 里，离开视野立刻消失（不进 {@link pruneRetained} 的常驻表）；
 * - 首次出现时间优先沿用上一轮展示行（`shown`），其次沿用常驻记录，最后取 `now`，
 *   这样普通精灵每次快照刷新不会把「首次」一直刷成当前时间；
 * - 排序由页面按 `present / alertReason / kinds / 距离` 再做，这里保持快照顺序。
 */
export function composeNearbyRows(
  shown: readonly RetainedEntry[],
  retained: readonly RetainedEntry[],
  current: readonly LiveNearbyPet[],
  now: number,
  classify: (pet: LiveNearbyPet) => RetainClassify,
): RetainedEntry[] {
  const result = invokeOrThrow('composeNearbyRows', [
    shownKeys(shown), retainedKeys(retained), classified(current, classify), now,
  ]);
  return restoreRows('composeNearbyRows', result, current, retained, now);
}

// JSON 将非有限数写成 null。保留显式 Infinity（无上限）及 NaN（比较恒假）的语义。
function numericLimit(value: number): number {
  if (Number.isFinite(value)) return value;
  return value === -Infinity ? -Number.MAX_VALUE : Number.MAX_VALUE;
}

export function pruneRetained(
  previous: readonly RetainedEntry[],
  current: readonly LiveNearbyPet[],
  now: number,
  classify: (pet: LiveNearbyPet) => RetainClassify,
  options: RetainOptions = {},
): RetainedEntry[] {
  const result = invokeOrThrow('pruneRetained', [
    [], retainedKeys(previous), classified(current, classify), now,
    numericLimit(options.ttlMs ?? RETAIN_TTL_MS), numericLimit(options.maxEntries ?? RETAIN_MAX_ENTRIES),
  ]);
  return restoreRows('pruneRetained', result, current, previous, now);
}

/** 同一批快照只跨桥一次，常驻与展示两份结果引用同一批原始精灵。 */
export function updateNearbyFrame(
  shown: readonly RetainedEntry[],
  previous: readonly RetainedEntry[],
  current: readonly LiveNearbyPet[],
  now: number,
  hits: ReadonlyMap<LiveNearbyPet, boolean>,
): { retained: RetainedEntry[]; rows: RetainedEntry[] } {
  // 旧桥按固定下标读取，只省略末尾的 false / 空标签；命中时保留分类占位。
  const live = current.map(pet => {
    const hit = hits.get(pet) === true;
    if (!hit && !pet.rare && !pet.alertReason && !pet.kinds?.length) return [pet.key];
    const flags = pet.kinds?.length ? facts(pet)
      : pet.alertReason ? [pet.rare, true]
      : pet.rare ? [true] : [];
    return hit ? [pet.key, flags, true] : [pet.key, flags];
  });
  const result = invokeOrThrow('updateNearbyFrame', [
    shownKeys(shown), retainedKeys(previous), live, now, RETAIN_TTL_MS, RETAIN_MAX_ENTRIES,
  ]);
  if (!Array.isArray(result) || result.length !== 2) return invalid('updateNearbyFrame');
  return {
    retained: restoreRows('updateNearbyFrame', result[0], current, previous, now),
    rows: restoreRows('updateNearbyFrame', result[1], current, previous, now),
  };
}
