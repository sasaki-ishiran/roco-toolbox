import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { EggMatchingError, type EggMatchingResponse } from '../../api/eggMatching';
import { inventoryFromSnapshot } from '../../domain/eggInventory';
import type { AccountSnapshot } from '../../domain/parseBackup';
import { homeStockFromSnapshot } from './homeEggAdapter';
import { emptyEggStock, reconcileEggStock, type EggStockState, type StockEgg } from './eggStockModel';

/**
 * 蛋仓同步（2026-11-22 提取自组内广场）。
 *
 * 组内广场和家园页的「蛋仓」弹层是同一份数据：把本机采集到的背包蛋 / 家园蛋
 * 按「水印 + 部位时间」增量推到服务器，服务器确认后才推进基线。
 * 提取成 hook 是为了两处入口共用同一套幂等逻辑，而不是各自猜一份。
 */
export interface EggStockSyncApi {
  data: EggMatchingResponse | null;
  busy: boolean;
  mutate: (action: unknown) => Promise<unknown>;
}

export interface EggStockSync {
  syncError: string;
  /** 正在推蛋：调用方在别处写数据前要先让路 */
  syncing: MutableRefObject<boolean>;
  retrySync: () => void;
}

/**
 * 远程失败的说明（2026-11-26 D3 / R4）。
 *
 * 以前把服务端原话直接甩在「蛋仓同步失败：」后面，用户会先看到一个玫红的
 * 「小组数据已变化」再看到一条琥珀的「蛋仓同步失败」——其实是同一件事。
 * 现在这里只留一句人话：版本冲突（客户端已经自动重试过一次）/ 同步繁忙 / 其它原样透出。
 */
function describeRemoteError(failure: unknown): string {
  if (failure instanceof EggMatchingError && failure.status === 409) {
    if (failure.code === 'SYNC_BUSY') return '同步繁忙（已自动重试，请稍后再试）';
    // 没有 code 的是老服务端 / 测试替身，同样按版本冲突理解。
    if (failure.code === undefined || failure.code === 'REVISION_CONFLICT') return '版本冲突（已自动重试一次）';
  }
  return failure instanceof Error ? failure.message : '蛋仓同步失败';
}

/** 本地合并（抓包 → reconcile → 服务端 payload）出错时用的说明，和远程失败分开。 */
function describeLocalError(failure: unknown): string {
  const message = failure instanceof Error ? failure.message : '未知错误';
  return `本地合并异常：${message}`;
}

/** 获得时间回填标记（按 group + 账号 + 游戏角色）。成功过就不再自动重发。 */
const BACKFILL_MARKER = 'roco.eggTimeBackfill.v1';
type BackfillPair = { id: string; obtainedAt: string };

const backfillKeyOf = (groupId: string, me: string, key: string): string =>
  JSON.stringify([groupId, me, key]);

function backfillStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;   // 隐私模式 / 配额满：退回「本次运行内只试一次」，不影响同步
  }
}

function readBackfillMarkers(): Record<string, number> {
  const store = backfillStorage();
  if (!store) return {};
  try {
    const raw = store.getItem(BACKFILL_MARKER);
    const parsed = raw ? JSON.parse(raw) as unknown : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, number> : {};
  } catch {
    return {};
  }
}

function hasBackfillMarker(key: string): boolean {
  return Number.isFinite(readBackfillMarkers()[key]);
}

function writeBackfillMarker(key: string): void {
  const store = backfillStorage();
  if (!store) return;
  try {
    store.setItem(BACKFILL_MARKER, JSON.stringify({ ...readBackfillMarkers(), [key]: Date.now() }));
  } catch {
    // 写不进标记只影响「下次是否再试一次」，回填本身已经成功
  }
}

export function useEggStockSync({ api, groupId, me, snapshots }: {
  api: EggStockSyncApi;
  groupId: string;
  me: string;
  snapshots: readonly AccountSnapshot[];
}): EggStockSync {
  const stockRef = useRef<EggStockState>(emptyEggStock());
  const partTimes = useRef<Record<string, { bag: number; home: number }>>({});
  const syncing = useRef(false);
  const attemptedCaptures = useRef(new Set<string>());
  /** 本次挂载已经试过的回填键：失败后不自动风暴，等 retrySync / 下次挂载。 */
  const attemptedBackfills = useRef(new Set<string>());
  const hydrated = useRef(false);
  const [syncError, setSyncError] = useState('');
  const [syncRetry, setSyncRetry] = useState(0);

  // Read only real imported captures. The server watermark makes repeated visits idempotent.
  useEffect(() => {
    if (!groupId || !me) return;
    if (!api.data || api.busy || syncing.current) return;
    if (!hydrated.current) {
      // 先用服务端库存水合，避免把已经同步过的蛋当成新蛋重新发一遍。
      const eggs = api.data.state.eggs.map(egg => ({
        ...egg,
        location: egg.location ?? 'bag',
        lastConfirmedAt: egg.lastConfirmedAt ?? 0,
      } as StockEgg));
      stockRef.current = { eggs, captureWatermarks: {}, provenanceHistory: {} };
      for (const egg of eggs) {
        const key = egg.gameAccountKey ?? '';
        const times = partTimes.current[key] ?? { bag: -1, home: -1 };
        if (egg.location === 'home') times.home = Math.max(times.home, egg.lastConfirmedAt);
        else times.bag = Math.max(times.bag, egg.lastConfirmedAt);
        partTimes.current[key] = times;
      }
      hydrated.current = true;
    }
    /**
     * 旧行回填：服务端行缺 `obtainedAt`，本机同一实例的采集包里有值。
     *
     * 只在「这次采集不比水位新、普通 stock-sync 会被跳过」时走这条；真正的新采集仍走
     * 普通 stock-sync（payload 本来就会带时间）。只补空、不覆盖非空，成功写标记。
     */
    const startBackfill = (localEggs: readonly { id: string; obtainedAt?: string }[], key: string): boolean => {
      const markerKey = backfillKeyOf(groupId, me, key);
      if (hasBackfillMarker(markerKey) || attemptedBackfills.current.has(markerKey)) return false;
      const localTimes = new Map<string, string>();
      for (const egg of localEggs) {
        if (egg.obtainedAt && !localTimes.has(egg.id)) localTimes.set(egg.id, egg.obtainedAt);
      }
      if (localTimes.size === 0) return false;
      const pairs: BackfillPair[] = [];
      for (const egg of stockRef.current.eggs) {
        if (egg.accountId !== me || (egg.gameAccountKey ?? '') !== key || egg.obtainedAt) continue;
        const obtainedAt = localTimes.get(egg.id);
        if (obtainedAt) pairs.push({ id: egg.id, obtainedAt });
      }
      if (pairs.length === 0) return false;
      attemptedBackfills.current.add(markerKey);
      syncing.current = true;
      // 服务端单次上限 2000；超过就按 2000 分片顺序发，整体成功才写标记。
      const chunks: BackfillPair[][] = [];
      for (let index = 0; index < pairs.length; index += 2000) chunks.push(pairs.slice(index, index + 2000));
      void (async () => {
        for (const chunk of chunks) {
          await api.mutate({ type: 'stock-backfill', gameAccountKey: key, eggs: chunk });
        }
      })()
        .then(() => {
          writeBackfillMarker(markerKey);
          const times = new Map(pairs.map(pair => [pair.id, pair.obtainedAt]));
          // 本地基线也补上，避免下一次普通 sync 又带着空值去覆盖 / 影响候选合并判断。
          stockRef.current = {
            ...stockRef.current,
            eggs: stockRef.current.eggs.map(egg => {
              const obtainedAt = times.get(egg.id);
              return obtainedAt && egg.accountId === me && (egg.gameAccountKey ?? '') === key && !egg.obtainedAt
                ? { ...egg, obtainedAt } : egg;
            }),
          };
          setSyncError('');
        })
        .catch(e => {
          const message = e instanceof Error && e.message ? e.message : '请稍后重试';
          setSyncError(`获得时间回填失败：${message}`);
        })
        .finally(() => { syncing.current = false; setSyncRetry(n => n + 1); });
      return true;
    };
    for (const snapshot of snapshots) {
      try {
        const bag = inventoryFromSnapshot(snapshot, me);
        const home = homeStockFromSnapshot(snapshot, me);
        const key = bag.gameAccountKey;
        const times = partTimes.current[key] ?? { bag: -1, home: -1 };
        const bagTime = Number.isFinite(bag.capturedAt) ? bag.capturedAt : -1;
        const homeTime = home?.capturedAt ?? -1;
        const bagChanged = bagTime > times.bag;
        const homeChanged = homeTime > times.home;
        if (!bagChanged && !homeChanged) {
          if (startBackfill(bag.eggs, key)) break;
          continue;
        }
        const attempt = JSON.stringify([groupId, me, key, bagChanged ? bagTime : -1, homeChanged ? homeTime : -1]);
        if (attemptedCaptures.current.has(attempt)) continue;
        attemptedCaptures.current.add(attempt);
        const capturedAt = Math.max(bagChanged ? bagTime : -1, homeChanged ? homeTime : -1);
        const nextStock = reconcileEggStock(stockRef.current, {
          accountId: me, gameAccountKey: key, capturedAt,
          ...(bagChanged ? { bag: { eggs: bag.eggs, complete: bag.complete, capturedAt: bagTime } } : {}),
          ...(homeChanged && home ? { home: { eggs: home.eggs, complete: home.complete, capturedAt: homeTime } } : {}),
        });
        syncing.current = true;
        void api.mutate({ type: 'stock-sync', gameAccountKey: key, capturedAt,
          complete: bagChanged ? bag.complete : false,
          homeComplete: homeChanged ? !!home?.complete : false,
          eggs: nextStock.eggs
            .filter(egg => egg.accountId === me && (egg.gameAccountKey ?? '') === key)
            .map(egg => ({ ...egg, gameAccountKey: key })) })
          .then(() => {
            // 只有服务端确认成功才推进本地基线与部位时间，失败时重试仍能重发同一批。
            stockRef.current = nextStock;
            partTimes.current[key] = { bag: bagChanged ? bagTime : times.bag, home: homeChanged ? homeTime : times.home };
            setSyncError('');
          })
          .catch(e => setSyncError(describeRemoteError(e)))
          .finally(() => { syncing.current = false; setSyncRetry(n => n + 1); });
        break;
      } catch (e) {
        setSyncError(describeLocalError(e));
      }
    }
  }, [api.data, api.busy, api.mutate, snapshots, me, groupId, syncRetry]);

  const retrySync = () => {
    attemptedCaptures.current.clear();
    attemptedBackfills.current.clear();
    setSyncError('');
    setSyncRetry(n => n + 1);
  };

  return { syncError, syncing, retrySync };
}
