import { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { CATALOG_VERSION, species } from '../../data/catalog';
import type { AccountSnapshot } from '../../domain/parseBackup';
import { voiceLabelOf } from '../../shared/eggLabels';
import { saveCurrentGroupId } from '../motherGroupStore';
import { Button } from '../primitives/Button';
import { CARD } from '../primitives/styles';
import { useMotherGroups } from '../useMotherGroups';
import { EggCharacterSelect } from './EggCharacterSelect';
import type { ParentPoolPet } from './EggParentPicker';
import { EggStorePage } from './EggStorePage';
import { deriveEggStoreState, sameAccount, stockEggsOf } from './eggStoreView';
import { useEggStoreOverlay } from './useEggStore';
import { syncEggListings } from '../market/marketListings';
import { useEggMatching } from './useEggMatching';
import { useEggStockCharacter } from './useEggStockCharacter';
import { useEggStockSync } from './useEggStockSync';
import { useLandscape } from '../useWideLandscape';

/**
 * 家园页记住的页内分页（与 Home.tsx 的 HOME_VIEW_KEY 同一个键）。
 * 蛋仓屏渲染不出来时（未登录 / 未入组）把这个记忆抹掉：横屏顶栏整块隐藏，
 * 用户没有别的出口，若还把「上次停在蛋仓」记进下次启动，会一直困在空态。
 * 有账号有小组时不动它，保留「上次在哪就在哪」；**加载中 / 读失败也不算空态**。
 */
const HOME_VIEW_KEY = 'roco.homeView';

function forgetEggStockView(): void {
  try {
    window.localStorage.removeItem(HOME_VIEW_KEY);
  } catch {
    // 隐私模式 / 配额满：本次仍有空态里的返回出口，不影响离开。
  }
}

/** 空态在横屏下复用蛋仓的纵向标题栏（竖屏顶栏有「返回家园」，不重复给）。 */
function EmptyStockState({ testId, reason, action, onBack, hideReason = false }: {
  testId: string;
  reason: string;
  action?: { label: string; onClick: () => void };
  onBack?: () => void;
  /** 横屏只留动作（未登录这种一句话说得清的空态，不再占两行说明） */
  hideReason?: boolean;
}) {
  const landscape = useLandscape();
  /** 横屏说明只占 16rem、按钮 1/3 宽；hideReason 的空态把按钮居中。 */
  const hideText = landscape && hideReason;
  const body = (
    <div
      className={`flex flex-col gap-2${landscape ? (hideText ? ' items-center' : ' items-start') : ''}`}
      data-testid={testId}
    >
      {hideText ? null : (
        <p className={`text-xs text-slate-600${landscape ? ' max-w-[16rem]' : ''}`}>{reason}</p>
      )}
      {action ? (
        <Button
          size="sm"
          className={landscape ? `w-1/3${hideText ? ' mx-auto' : ''}` : undefined}
          onClick={action.onClick}
        >
          {action.label}
        </Button>
      ) : null}
    </div>
  );
  if (!landscape || !onBack) return body;
  return (
    <div className="egg-stock-layout" data-collapsed="true">
      {/* 横屏空态（未登录 / 未入组 / 读失败）：卡片在整个内容区正中，不贴着左上角 */}
      <div className="egg-stock-main stock-empty-center flex min-w-0 flex-col gap-2">{body}</div>
      <aside className="egg-stock-rail" data-testid="egg-stock-rail" aria-label="蛋仓标题栏">
        <button
          type="button"
          onClick={onBack}
          title="返回家园"
          className="egg-stock-rail-back"
          data-testid="egg-stock-rail-back"
        >返回家园</button>
        <h2 className="egg-stock-rail-title" data-testid="egg-stock-rail-title">我的蛋仓</h2>
      </aside>
    </div>
  );
}

/**
 * 家园页的「蛋仓」屏（2026-11-22 用户口径）。
 *
 * 和「换蛋页 → 蛋仓」是同一份数据、同一个 `EggStorePage`：进来时按当前小组把本机采集的
 * 背包蛋补同步一次，标注改完也同步回去。所以这里不另存一份本机蛋仓。
 * **是页内的一屏，不是悬浮窗**：由家园页的 view 切换进来，靠顶栏「返回家园」出去。
 * 没登录 / 没加入小组时说明原因并给出口，不让用户对着空列表猜。
 */
export interface EggStockViewProps {
  snapshots: readonly AccountSnapshot[];
  onGoAccount?: () => void;
  /** 回家园页（横屏标题栏里的「返回家园」） */
  onBack?: () => void;
  /**
   * 「我的蛋仓」标题行里放角色筛选的位置（Home 提供）。
   * 竖屏时把选择器挂进去，横屏标题在右侧栏、改由面板筛选栏出选择器。
   */
  headerSlot?: HTMLElement | null;
}

/**
 * 蛋仓正文（快照口径），给两个入口共用：
 * - 家园页「我的蛋仓」→ `EggStockView` 里的 `StockBody`；
 * - 换蛋页「蛋仓」屏 → `EggMatchingHub` 直接传自己的 `api`，避免再起一套同步。
 */
/**
 * 「选择亲本」的候选池（2026-12-11 收口）：
 * `gameAccountKeys` 是当前账号/角色蛋集合里实际出现的游戏账号 key（uid:...）；
 * 只取这些 key 命中的快照，绝不拿应用账号 UUID 去和 uid 比。
 * 能判角色时再按当前角色收口；同一只精灵按 `captureId` 去重、后者覆盖前者。
 */
export function parentPoolOf(
  snapshots: readonly AccountSnapshot[],
  gameAccountKeys: readonly string[],
  character = '',
): ParentPoolPet[] {
  const byId = new Map<string, ParentPoolPet>();
  for (const snapshot of snapshots) {
    const inAccount = gameAccountKeys.some((key) => sameAccount(snapshot.accountKey, key));
    if (!inAccount) continue;
    if (character && !sameAccount(snapshot.accountKey, character)) continue;
    /** 2026-12-12：住户里住学院小窝的精灵，采集池里标成「绿窝亲本」。 */
    const academyNames = new Set(
      (snapshot.home?.residents ?? [])
        .filter((resident) => resident.nest?.nestType === 'academy')
        .map((resident) => resident.name),
    );
    for (const pet of snapshot.pets ?? []) {
      if (!pet.captureId) continue;
      byId.set(pet.captureId, {
        id: pet.captureId,
        gameId: pet.gameId,
        name: pet.name,
        nature: pet.nature ?? '',
        body: pet.medalBody ?? '',
        voice: voiceLabelOf(pet.voiceDb),
        gender: pet.gender,
        voiceDb: pet.voiceDb,
        medalBody: pet.medalBody,
        heightPercent: pet.heightPercent ?? null,
        weightPercent: pet.weightPercent ?? null,
        ...(pet.individualBonuses?.length ? { individualBonuses: pet.individualBonuses } : {}),
        ...(academyNames.has(pet.name) ? { academy: true } : {}),
      });
    }
  }
  return [...byId.values()];
}

export function EggStoreScreen({ api, groupId, me, snapshots, syncError, onRetrySync, onBack, backLabel, headerSlot, onCharacterChange, initialSelectedId, listedEggIds, hiddenEggIds }: {
  api: ReturnType<typeof useEggMatching>;
  groupId: string;
  me: string;
  snapshots: readonly AccountSnapshot[];
  syncError?: string;
  onRetrySync: () => void;
  onBack?: () => void;
  backLabel?: string;
  headerSlot?: HTMLElement | null;
  onCharacterChange?: (character: string, characters: readonly { key: string; name: string; count: number }[]) => void;
  initialSelectedId?: string | null;
  listedEggIds?: ReadonlySet<string>;
  hiddenEggIds?: ReadonlySet<string>;
}) {
  const landscape = useLandscape();
  /**
   * 蛋仓 = 背包快照：把本机采集叠到服务端状态上，再叠本地标注层。
   * 没有本机采集时退回服务端背包蛋（仍是上一次采集的快照），不读家园里的蛋。
   */
  const derived = useMemo(
    () => deriveEggStoreState(api.data?.state ?? { demands: [], eggs: [], trades: [], watermarks: {}, orders: {} }, snapshots, me),
    [api.data, snapshots, me],
  );
  const store = useEggStoreOverlay({ groupId, accountId: me, base: derived.state });
  const myEggs = useMemo(() => stockEggsOf(store.state, me), [store.state, me]);
  /**
   * 一次只显示一个角色（2026-11-24 用户口径）：默认账号角色列表的第一个（一般是主号），
   * 有多个角色时标题行/筛选栏可切换，没有「全部角色」。
   * 状态从 2026-11-25 起抽进 `useEggStockCharacter`，换蛋广场的蛋仓也用同一份（别再抄一遍）。
   */
  const { characters, activeCharacter, setCharacter } = useEggStockCharacter({ eggs: myEggs, snapshots });
  const parentGameAccountKeys = useMemo(
    () => [...new Set(
      myEggs
        .filter((egg) => !activeCharacter || sameAccount(egg.gameAccountKey, activeCharacter))
        .map((egg) => egg.gameAccountKey ?? '')
        .filter(Boolean),
    )],
    [myEggs, activeCharacter],
  );
  const parentPool = useMemo(
    () => parentPoolOf(snapshots, parentGameAccountKeys, activeCharacter),
    [snapshots, parentGameAccountKeys, activeCharacter],
  );
  // 快照里查不到名字时不要再把 UUID / uid 原样显示给用户（2026-12-09）
  const accountKeys = [
    me,
    ...myEggs
      .filter((egg) => sameAccount(egg.accountId, me))
      .map((egg) => egg.gameAccountKey ?? ''),
  ].filter(Boolean);
  const accountName =
    snapshots.find((snapshot) => accountKeys.some((key) => sameAccount(snapshot.accountKey, key)))?.accountName?.trim() ||
    '未命名账号';

  const characterSelect = characters.length >= 1
    ? <EggCharacterSelect value={activeCharacter} characters={characters} onChange={setCharacter} />
    : null;
  useEffect(() => {
    onCharacterChange?.(activeCharacter, characters);
  }, [activeCharacter, characters, onCharacterChange]);
  return (
    <div className="flex flex-col gap-2" data-testid="egg-stock-body">
      {headerSlot && !landscape && characterSelect ? createPortal(characterSelect, headerSlot) : null}
      {syncError ? (
        <div role="alert" className="flex items-center justify-between rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
          <span>蛋仓同步失败：{syncError}</span>
          <Button size="sm" variant="text" disabled={api.busy} onClick={onRetrySync}>重试同步</Button>
        </div>
      ) : null}
      {api.error ? (
        <div role="alert" className="flex items-center justify-between rounded-lg bg-rose-50 p-2 text-xs text-rose-700">
          <span>{api.error}</span>
          <Button size="sm" variant="text" onClick={() => void api.refresh()}>重试</Button>
        </div>
      ) : null}
      {!api.data ? (
        <p className="py-6 text-center text-xs text-slate-500">{api.loading ? '正在读取蛋仓…' : '蛋仓还没读出来，点上面的重试'}</p>
      ) : (
        <EggStorePage
          state={store.state}
          accountId={me}
          gameAccountKey={activeCharacter}
          parentPool={parentPool}
          initialSelectedId={initialSelectedId}
          listedEggIds={listedEggIds}
          hiddenEggIds={hiddenEggIds}
          species={species}
          busy={api.busy}
          stale={derived.stale}
          onChange={store.commit}
          railBack={onBack?{ label: backLabel, onClick:onBack }:undefined}
          characterSelect={landscape ? characterSelect : undefined}
          accountLabel={
            accountName ? (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] leading-none text-slate-600">{accountName}</span>
            ) : undefined
          }
          onPublishListings={(eggIds) => { void syncEggListings({ eggIds, listed: true }); }}
        />
      )}
    </div>
  );
}

function StockBody({ groupId, me, snapshots, onBack, headerSlot }: {
  groupId: string;
  me: string;
  snapshots: readonly AccountSnapshot[];
  onBack?: () => void;
  headerSlot?: HTMLElement | null;
}) {
  const api = useEggMatching(groupId, me);
  const sync = useEggStockSync({ api, groupId, me, snapshots });
  return (
    <EggStoreScreen
      api={api}
      groupId={groupId}
      me={me}
      snapshots={snapshots}
      syncError={sync.syncError}
      onRetrySync={sync.retrySync}
      onBack={onBack}
      headerSlot={headerSlot}
    />
  );
}

export function EggStockView({ snapshots, onGoAccount, onBack, headerSlot }: EggStockViewProps) {
  /**
   * 成员资格以**服务端返回的组列表**为准（2026-11-23 F2 线上 bug）。
   *
   * 以前用 `readCurrentGroupId()` 判空——那只是「上次在组内广场选了哪个组」的本机偏好：
   * 账号在组里、但这台设备从没进过组内广场时本地没有记录，整屏会被误拦成「先加入一个小组」。
   * 组内广场用的是这份 hook，`groups` 才是权威来源。
   */
  const mothers = useMotherGroups({
    snapshots: useMemo(() => [...snapshots], [snapshots]),
    species,
    catalogVersion: CATALOG_VERSION,
  });
  const { accountId, groups, groupsLoaded, currentGroupId, loading, error } = mothers;

  /**
   * 有小组：取当前组；本机记住的组不在列表里（退出 / 解散 / 换号）就回落到第一个，
   * 绝不拿一个服务端不认的组去拉蛋仓。列表没回来之前先不认组，等它回来再定。
   */
  const groupId = useMemo(() => {
    if (!groupsLoaded) return null;
    return groups.find((group) => group.id === currentGroupId)?.id ?? groups[0]?.id ?? null;
  }, [currentGroupId, groups, groupsLoaded]);

  // 有小组但本机没记住（或记的不是列表里的）：把回落的组记下来，下次进来不用再等列表。
  useEffect(() => {
    if (!accountId || !groupId || groupId === currentGroupId) return;
    saveCurrentGroupId(accountId, groupId);
  }, [accountId, currentGroupId, groupId]);

  /**
   * 只有「未登录」和「服务端确实一个组都没有」才算空态：加载中、列表读失败都不抹分页记忆，
   * 否则网络慢一次就把用户「上次停在蛋仓」冲掉（E1 的约束，别回退）。
   */
  const empty = !accountId || (groupsLoaded && !groupId);
  useEffect(() => {
    if (empty) forgetEggStockView();
  }, [empty]);

  return (
    <section className={CARD} data-testid="home-egg-stock-view">
      {!accountId ? (
        <EmptyStockState
          testId="egg-stock-need-account"
          reason="蛋仓跟着账号走：先登录，蛋仓才会同步到这台设备。"
          action={onGoAccount ? { label: '去登录', onClick: onGoAccount } : undefined}
          onBack={onBack}
          hideReason
        />
      ) : groupId ? (
        <StockBody
          key={`${groupId}:${accountId}`}
          groupId={groupId}
          me={accountId}
          snapshots={snapshots}
          onBack={onBack}
          headerSlot={headerSlot}
        />
      ) : groupsLoaded ? (
        <EmptyStockState
          testId="egg-stock-need-group"
          reason="这个账号还没有可同步的蛋仓数据：先在「我的 · 游戏数据」里采集或同步一次。"
          action={{ label: '重新同步', onClick: () => void mothers.refresh() }}
          onBack={onBack}
        />
      ) : error ? (
        <EmptyStockState
          testId="egg-stock-group-error"
          reason={`蛋仓数据没读出来：${error}`}
          action={{ label: '重试', onClick: () => void mothers.refresh() }}
          onBack={onBack}
        />
      ) : (
        // 数据还在路上：只说读取中，不先闪「没有蛋仓」。
        <p className="text-xs text-slate-600" data-testid="egg-stock-loading-groups">
          {loading ? '正在读取蛋仓…' : '蛋仓数据还没读出来，稍等一下'}
        </p>
      )}
    </section>
  );
}
