import type { SpeciesEntry } from './types';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

/**
 * 种公优先推荐清单（用户 2026-12-26 给定）：
 * 7 只双蛋组「桥接种公」恰好覆盖全部 14 个可孵蛋组，种公缺口优先按这个顺序推荐。
 */
let cachedIds: readonly number[] | null = null;
function priorityIds(): readonly number[] {
  if (!cachedIds) {
    const raw = invokeOrThrow('priorityStudIds', []);
    if (!Array.isArray(raw) || !raw.length || !raw.every(Number.isSafeInteger)) {
      throw new RocoBridgeError('priorityStudIds', 'invalid-result');
    }
    cachedIds = raw;
  }
  return cachedIds;
}

// Lazy array proxy: keep the exported binding array-like while avoiding any
// bridge call during module evaluation (harnesses install probes afterwards).
export const PRIORITY_STUD_IDS = new Proxy([] as readonly number[], {
  get: (_target, key, receiver) => Reflect.get(priorityIds(), key, receiver),
  has: (_target, key) => Reflect.has(priorityIds(), key),
  ownKeys: () => Reflect.ownKeys(priorityIds()),
  getOwnPropertyDescriptor: (_target, key) => {
    const descriptor = Reflect.getOwnPropertyDescriptor(priorityIds(), key);
    return descriptor && (key === 'length' ? descriptor : { ...descriptor, configurable: true });
  },
  getPrototypeOf: () => Array.prototype,
}) as readonly [3814, 3386, 3678, 3044, 3183, 3593, 3367];

let cachedRankById: Map<number, number> | null = null;
function rankById(): Map<number, number> {
  if (!cachedRankById) cachedRankById = new Map(priorityIds().map((id, index) => [id, index]));
  return cachedRankById;
}

/** 越小越优先；不在清单里返回 Number.MAX_SAFE_INTEGER。 */
export function priorityStudRank(gameId: number): number {
  return rankById().get(gameId) ?? Number.MAX_SAFE_INTEGER;
}

export interface PriorityStud {
  entry: SpeciesEntry;
  gameId: number;
  displayName: string;
  /** 该物种可孵的真实蛋组（2..15）。 */
  groups: number[];
  groupLabels: string[];
}

/** 按清单顺序返回这些物种及其蛋组；species 缺某只时跳过。 */
export function buildPriorityStuds(
  speciesList: readonly SpeciesEntry[],
  eggGroupNames: Record<number, string> = {},
): PriorityStud[] {
  const raw = invokeOrThrow('buildPriorityStuds', [speciesList, eggGroupNames]);
  if (Array.isArray(raw)) {
    const byId = new Map<number, SpeciesEntry>();
    for (const entry of speciesList) byId.set(entry.gameId, entry);
    const result: PriorityStud[] = [];
    let valid = true;
    for (const item of raw) {
      if (!item || typeof item !== 'object') { valid = false; break; }
      const row = item as Record<string, unknown>;
      if (
        typeof row.gameId !== 'number' ||
        typeof row.displayName !== 'string' ||
        !Array.isArray(row.groups) ||
        row.groups.some((group) => typeof group !== 'number') ||
        !Array.isArray(row.groupLabels) ||
        row.groupLabels.some((label) => typeof label !== 'string') ||
        !row.entry ||
        typeof row.entry !== 'object' ||
        (row.entry as Record<string, unknown>).gameId !== row.gameId
      ) { valid = false; break; }
      const entry = byId.get(row.gameId);
      if (!entry) { valid = false; break; }
      result.push({
        entry,
        gameId: row.gameId,
        displayName: row.displayName,
        groups: row.groups as number[],
        groupLabels: row.groupLabels as string[],
      });
    }
    if (valid) return result;
  }
  throw new RocoBridgeError('buildPriorityStuds', 'invalid-result');
}
