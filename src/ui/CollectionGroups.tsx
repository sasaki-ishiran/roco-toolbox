import { useEffect, useRef, useState } from 'react';
import { CATALOG_VERSION, species } from '../data/catalog';
import { BlessingPane } from './blessing/BlessingPane';
import type { MarketView, NavigationIntent } from './navigation';
import { GroupPlanHub } from './plan/GroupPlanHub';
import { SubpageHeader } from './SubpageHeader';
import { useCollectionGroups } from './useCollectionGroups';
import { useSnapshots } from './useSnapshots';
import { useLandscape } from './useWideLandscape';

export interface CollectionGroupsProps {
  onNavigate?: (intent: NavigationIntent) => void;
  /** 「我的」页的货架 / 订单入口直达：落到集市对应的二级视图（2026-12-07）。 */
  marketView?: MarketView | null;
  /** 2026-12-23 M3：缺口卡片「发布想收」→ 打开计划收集的新需求编辑器（物种走 demandDraftIntent）。 */
  openPlanDraft?: boolean;
  onPlanOpened?: () => void;
  /** 2026-12-31：首页「精灵赐福」直达换蛋 → 赐福。 */
  openBlessing?: boolean;
  onBlessingOpened?: () => void;
  /** 「我的」页的蛋仓入口直达：打开换蛋页的蛋仓屏（2026-11-25 U2） */
  openEggStock?: boolean;
  onEggStockOpened?: () => void;
  /**
   * 这次蛋仓是从「我的」进来的（2026-11-25 U3）：蛋仓屏的「返回」回「我的」，
   * 不传 = 回换蛋页（`EggMatchingHub` 的默认行为）。
   */
  onEggStockBack?: () => void;
  /** 方案 A：从首页直达「我的蛋仓 / 精灵赐福」时，以独立全屏二级页展示。 */
  standaloneView?: 'egg-stock' | 'blessing';
  /** 外层已由 ExtensionOverlay 渲染统一顶栏时隐藏内部重复顶栏 */
  hideStandaloneHeader?: boolean;
  onSubpageBack?: () => void;
}

/**
 * 「换蛋」页签（2026-11-21 前叫「小组」页；2026-12-08 S35 小组下线后收敛）。
 *
 * ⚠️ 文件名 / 组件名仍叫 `CollectionGroups`，但**实际是换蛋页壳**：
 * 计划收集 / 集市 / 蛋仓 / 货架 / 订单都挂在这里（经 `GroupPlanHub` → `EggMatchingHub`）。
 * 小组功能已下线，**不要按名字理解成「还有小组」**；删这个文件会连带删掉集市与蛋仓。
 *
 * 2026-12-08 口径：小组的「新建 / 加入 / 成员 / 邀请 / 资源发布 / 解散」整块删除，
 * 这里只剩**换蛋页的内容壳**：账号已同步到蛋仓时渲染 `GroupPlanHub`
 * （计划收集 / 集市 / 蛋仓 / 货架 / 订单）；没有数据时给一张中性的落点卡。
 *
 * 底层仍用 `useCollectionGroups` 取「当前账号的蛋仓作用域」（换蛋与蛋仓服务端按它存取），
 * 但它不再有任何界面入口，也不再向用户暴露「小组」这个概念。
 */
export function CollectionGroups({
  onNavigate,
  marketView = null,
  openPlanDraft = false,
  onPlanOpened,
  openBlessing = false,
  onBlessingOpened,
  openEggStock = false,
  onEggStockOpened,
  onEggStockBack,
  standaloneView,
  hideStandaloneHeader = false,
  onSubpageBack,
}: CollectionGroupsProps) {
  const { snapshots } = useSnapshots();
  const hook = useCollectionGroups({ snapshots, species, catalogVersion: CATALOG_VERSION });
  const landscape = useLandscape();
  /** 没有蛋仓作用域（未入组 / 未同步）时也能在换蛋页内切到「精灵赐福」页签（2026-12-28，不跳新页面）。 */
  const [blessingFallbackOpen, setBlessingFallbackOpen] = useState(false);
  const inGroup = hook.pageMode === 'group' && hook.currentGroup != null;
  /** 作用域还在读取：显示加载态，不先闪空落点。 */
  const groupLoading =
    hook.pageMode === 'group' && hook.currentGroup == null && hook.currentGroupId != null;
  const blessingOpenedRef = useRef(onBlessingOpened);
  blessingOpenedRef.current = onBlessingOpened;
  useEffect(() => {
    if (!openBlessing) return;
    if (standaloneView === 'blessing') {
      blessingOpenedRef.current?.();
      return;
    }
    if (groupLoading || inGroup) return;
    setBlessingFallbackOpen(true);
    blessingOpenedRef.current?.();
  }, [openBlessing, standaloneView, groupLoading, inGroup]);

  const backToHome = onSubpageBack ?? onEggStockBack;

  if (standaloneView === 'blessing') {
    return (
      <div data-testid="blessing-subpage">
        {backToHome && !hideStandaloneHeader ? (
          <SubpageHeader
            title="精灵赐福"
            onBack={backToHome}
            backTestId="blessing-back-to-profile"
            stickyTopClass="top-0"
          />
        ) : null}
        <section
          className="mx-auto max-w-md space-y-2 p-4"
          data-testid="collection-groups"
        >
          <BlessingPane me={hook.accountId ?? ''} snapshots={snapshots} />
        </section>
      </div>
    );
  }

  // 横屏且已入组时，EggStorePage 自身会在右侧标题栏渲染 egg-stock-rail-back，不再叠第二个返回顶栏
  const showEggStockHeader =
    standaloneView === 'egg-stock' &&
    Boolean(backToHome) &&
    !(inGroup && landscape && Boolean(onEggStockBack));

  return (
    <div data-testid={standaloneView === 'egg-stock' ? 'egg-stock-subpage' : undefined}>
      {showEggStockHeader && backToHome ? (
        <SubpageHeader
          title="我的蛋仓"
          onBack={backToHome}
          backTestId="egg-stock-back-to-profile"
          maxWidthClass="max-w-md"
        />
      ) : null}
      <section
        className="mx-auto max-w-md space-y-2 p-4"
        data-testid="collection-groups"
      >
      {hook.error ? (
        <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-800" data-testid="group-error">
          {hook.error}
          <button
            type="button"
            onClick={() => void hook.refresh()}
            data-testid="group-error-retry"
            className="ml-2 underline"
          >
            重试
          </button>
          <button type="button" onClick={hook.clearError} className="ml-2 underline">
            知道了
          </button>
        </p>
      ) : null}

      {groupLoading ? (
        <div
          className="rounded-2xl bg-white p-4 text-xs text-slate-500 shadow-sm"
          data-testid="group-loading"
        >
          正在读取蛋仓…
        </div>
      ) : inGroup && hook.currentGroup ? (
        <GroupPlanHub
          key={`egg-hub:${hook.currentGroup.group.id}:${hook.accountId}`}
          group={hook.currentGroup}
          viewerAccountId={hook.accountId ?? ''}
          species={species}
          snapshots={snapshots}
          marketView={marketView}
          openPlanDraft={openPlanDraft}
          onPlanOpened={onPlanOpened}
          openBlessing={openBlessing}
          onBlessingOpened={onBlessingOpened}
          openStock={openEggStock}
          onStockOpened={onEggStockOpened}
          onStockBack={onEggStockBack}
          stockBackLabel={onEggStockBack ? '返回首页' : undefined}
          onGoPlan={() =>
            onNavigate?.({
              type: 'open-collection',
              location: { kind: 'mothers', status: 'collecting' },
            })
          }
        />
      ) : (
        <div className="space-y-2" data-testid="group-fallback-tabs">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="换蛋功能">
            <button
              type="button"
              role="tab"
              aria-selected={!blessingFallbackOpen}
              aria-pressed={!blessingFallbackOpen}
              onClick={() => setBlessingFallbackOpen(false)}
              data-testid="group-tab-egg"
              className={`min-h-[38px] rounded-xl border px-4 text-sm font-semibold transition-colors ${!blessingFallbackOpen ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line bg-surface text-ink-soft active:bg-surface-sunken'}`}
            >
              换蛋
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={blessingFallbackOpen}
              aria-pressed={blessingFallbackOpen}
              onClick={() => setBlessingFallbackOpen(true)}
              data-testid="group-open-blessing"
              className={`min-h-[38px] rounded-xl border px-4 text-sm font-semibold transition-colors ${blessingFallbackOpen ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line bg-surface text-ink-soft active:bg-surface-sunken'}`}
            >
              精灵赐福
            </button>
          </div>
          {blessingFallbackOpen ? (
            <div data-testid="group-blessing-fallback">
              <BlessingPane me={hook.accountId ?? ''} snapshots={snapshots} />
            </div>
          ) : (
            <EggHubIntro
              loggedIn={hook.accountId != null}
              onGoData={() => onNavigate?.({ type: 'open-profile', section: 'data' })}
            />
          )}
        </div>
      )}
      </section>
    </div>
  );
}

/**
 * 换蛋页落点卡（2026-12-08）：没有可用的蛋仓作用域时，只说明「去哪把数据弄进来」。
 * 不再出现「小组 / 去我的 · 小组 / 组内广场」的字样。
 */
function EggHubIntro({
  loggedIn,
  onGoData,
}: {
  loggedIn: boolean;
  onGoData: () => void;
}) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm" data-testid="group-feed-hint">
      <p className="text-sm font-medium text-slate-800">集市 · 蛋仓</p>
      <p className="mt-1 text-xs text-slate-500">
        {loggedIn
          ? '这个账号还没有同步到蛋仓数据。先在「我的 · 游戏数据」采集或同步一次，蛋仓、货架和订单都会出现在这里。'
          : '登录并同步后，蛋仓、货架和订单都在这里。'}
      </p>
      {/* 2026-12-14 设计检查：白字按钮底色改 accent-strong，触区 44px */}
      <button
        type="button"
        onClick={onGoData}
        data-testid="group-go-profile"
        className="mt-2 min-h-[36px] w-full rounded-lg bg-accent-strong text-sm font-medium text-white"
      >
        {loggedIn ? '去我的 · 游戏数据' : '去登录 / 同步'}
      </button>
    </div>
  );
}
