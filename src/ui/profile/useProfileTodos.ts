import { useEffect, useMemo, useState } from 'react';
import { getEggMatching } from '../../api/eggMatching';
import type { AccountSnapshot } from '../../domain/parseBackup';
import { pendingLabelEggIds } from '../../shared/eggLabeling';
import { deriveEggStoreState, stockEggsOf } from '../plan/eggStoreView';
import { applyEggStoreOverlay, eggStoreOverlayKey, readEggStoreOverlay, subscribeEggStoreOverlay } from '../plan/eggStoreOverlay';
import type { EggWorkflowState } from '../../shared/eggWorkflow';
import { useNearbyTargets } from '../../nearby/nearbyTargetStore';
import { readCollectionGroupCache } from '../collectionGroupCache';
import { readLastGroupId } from '../collectionGroupStore';
import { countOnShelf } from '../market/tradable';
import { useServerMarket } from '../market/serverMarketStore';

/**
 * 「我的」首屏的待办数字（2026-11-28 用户口径：**待办型**，不是收集进度）。
 *
 * 三件事只回答「我现在有什么要处理」：
 * 1. 蛋仓待认领 —— 服务端蛋仓里 `claimPending` 的行数（蛋仓线的数据，只读取）；
 * 2. 换蛋待确认 —— 已接受、但我这一侧还没点「已收到」的单数；
 * 3. 附近目标 —— 本机蹲守名单的数量。
 *
 * 口径细节：
 * - 收集进度已按用户要求移出「我的」，不在这里出现；
 * - 服务端两项要有一个小组才能取（蛋仓挂在组上）；没有组或取数失败时**不编造 0**，
 *   用 `known=false` 让区块隐藏，避免把「不知道」写成「没有要处理的」；
 * - 附近目标只读本机 localStorage，不发请求。
 */
export interface ProfileTodos {
  /** 取数结束（无论成功失败） */
  loaded: boolean;
  /** 三项都已知时才敢说「暂时没有需要处理的」 */
  known: boolean;
  /** 蛋仓待认领数（`eggClaims` 是同一事实的别名，两个字段都给时以 `eggClaims` 为准） */
  claims?: number | null;
  /** 换蛋待确认数（`groupClaims` 是同一事实的别名） */
  confirm?: number | null;
  /** 蛋仓待认领数（验收用例 / 文案里用的名字） */
  eggClaims?: number | null;
  /** 小组待我确认数（验收用例 / 文案里用的名字） */
  groupClaims?: number | null;
  nearbyTargets: number;
  /**
   * 蛋仓入口的数字（2026-12-07 四入口）：待标注 / 在售。
   * 和 claims 一样来自同一次 `egg-matching` 读取；取不到时是 null，卡片按 0 写。
   */
  eggPending?: number | null;
  eggListed?: number | null;
  /** 蛋仓总颗数（2026-12-18 蛋仓入口卡第二行）；按角色累加 `stockEggsOf`，不含孵化装置。 */
  eggTotal?: number | null;
  /** 服务端数据的时间（用于「什么时候」） */
  syncedAt?: number | null;
}

/**
 * 蛋仓快照的内存缓存（2026-12-07 真页面标注第 3 条）。
 *
 * 「我的」页切走再回来会重新挂载；每次先用上一次的快照把数字画出来，再去后台刷新，
 * 避免 0 → 9 的跳变。缓存只在本次会话有效，不落 localStorage（服务端仍是唯一真相）。
 */
const eggStateCache = new Map<string, EggWorkflowState>();
const EMPTY_PRICED_EGG_IDS: ReadonlySet<string> = new Set();

/** 只给测试用：模块级快照缓存跨用例共享，需要显式清空。 */
export function resetProfileEggCacheForTest(): void {
  eggStateCache.clear();
}

export function useProfileTodos(
  accountId: string | null,
  pricedEggIds: ReadonlySet<string> = EMPTY_PRICED_EGG_IDS,
  snapshots: readonly AccountSnapshot[] = [],
): ProfileTodos {
  const targets = useNearbyTargets();
  const serverMarket = useServerMarket(accountId);
  const [overlayRevision, setOverlayRevision] = useState(0);
  useEffect(() => subscribeEggStoreOverlay(() => setOverlayRevision((value) => value + 1)), []);

  const groupId = useMemo(() => {
    const cache = readCollectionGroupCache(accountId);
    if (!cache || cache.groups.length === 0) return null;
    return readLastGroupId(accountId, 'mother') ?? cache.groups[0]?.id ?? null;
  }, [accountId]);

  const cacheKey = accountId && groupId ? `${accountId}:${groupId}` : null;
  const [eggState, setEggState] = useState<EggWorkflowState | null>(() =>
    cacheKey ? (eggStateCache.get(cacheKey) ?? null) : null,
  );
  const [server, setServer] = useState<{
    claims: number | null;
    confirm: number | null;
    syncedAt: number | null;
  }>({
    claims: null,
    confirm: null,
    syncedAt: null,
  });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!accountId || !groupId) {
      setEggState(null);
      setServer({ claims: null, confirm: null, syncedAt: null });
      setLoading(false);
      return;
    }
    const key = `${accountId}:${groupId}`;
    // 先画缓存，再后台刷新；这样切换页面回来时数字不会先归零再跳回。
    setEggState(eggStateCache.get(key) ?? null);
    let alive = true;
    setLoading(true);
    // 二期：这里依赖完整蛋列表（待认领/总数/待标注），走新分页聚合 + 共享快照；
    // 5s 内其他 hook/页面刚拉到的完整快照直接复用，避免重复拉全页。
    void getEggMatching(groupId, undefined, { maxAgeMs: 5000 })
      .then(({ state }) => {
        if (!alive) return;
        eggStateCache.set(key, state);
        setEggState(state);
        const claims = state.eggs.filter((egg) => egg.claimPending === true).length;
        const confirm = state.trades.filter(
          (trade) =>
            trade.status === 'accepted' &&
            ((trade.supplierAccountId === accountId && !trade.returnConfirmedAt) ||
              (trade.demanderAccountId === accountId && !trade.giveConfirmedAt)),
        ).length;
        setServer({ claims, confirm, syncedAt: Date.now() });
      })
      .catch(() => {
        // 取数失败不写 0：保留 null，区块按「不知道」处理
        if (alive) {
          setServer({ claims: null, confirm: null, syncedAt: null });
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [accountId, groupId]);

  /** 与蛋仓/货架/集市同一份 canonical 状态：服务端读取 → 本机快照派生 → 未同步 overlay。 */
  const viewedState = useMemo(() => {
    if (!eggState) return null;
    const derived = accountId && snapshots.length
      ? deriveEggStoreState(eggState, snapshots, accountId).state
      : eggState;
    return accountId && groupId
      ? applyEggStoreOverlay(derived, readEggStoreOverlay(eggStoreOverlayKey(groupId, accountId)))
      : derived;
  }, [eggState, snapshots, accountId, groupId, overlayRevision]);

  // 待标注：同一份蛋仓快照里按角色算（取数失败保留 null，不写 0）。
  const eggPending = useMemo(() => {
    if (!viewedState || !accountId) return null;
    const mine = viewedState.eggs.filter((egg) => egg.accountId === accountId);
    const keys = [...new Set(mine.map((egg) => egg.gameAccountKey).filter(Boolean))];
    return keys.reduce(
      (sum, key) => sum + pendingLabelEggIds(viewedState, accountId, key).length,
      0,
    );
  }, [viewedState, accountId]);

  // 蛋仓总颗数：与 eggPending 同样遍历本账号角色 keys，按蛋仓库存口径累加（孵化装置不计）。
  const eggTotal = useMemo(() => {
    if (!viewedState || !accountId) return null;
    const mine = viewedState.eggs.filter((egg) => egg.accountId === accountId);
    const keys = [...new Set(mine.map((egg) => egg.gameAccountKey).filter(Boolean))];
    return keys.reduce(
      (sum, key) => sum + stockEggsOf(viewedState, accountId, key).length,
      0,
    );
  }, [viewedState, accountId]);

  // 在售：服务端有快照时读同一份在售记录；否则退回「蛋仓快照 + 本机价格」兜底。
  const eggListed = useMemo(() => {
    if (serverMarket.loaded && serverMarket.status === 'ready' && accountId) {
      return (serverMarket.listings ?? []).filter((listing) =>
        listing.accountId === accountId && listing.status === 'active').length;
    }
    if (!viewedState || !accountId) return null;
    return countOnShelf(viewedState.eggs, pricedEggIds, accountId);
  }, [serverMarket.loaded, serverMarket.listings, viewedState, accountId, pricedEggIds]);

  const known = server.claims !== null || !accountId || !groupId;
  return {
    loaded: !loading,
    known,
    claims: server.claims,
    confirm: server.confirm,
    nearbyTargets: targets.length,
    eggPending,
    eggListed,
    eggTotal,
    syncedAt: server.syncedAt,
  };
}
