import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { AcceptanceNav } from './ui/dev/AcceptancePanel';
import { installFlushOnHide, platform, track } from './api/analytics';
import { CHANGELOG, markChangelogSeen, pendingChangelog, readChangelogSeen } from './data/changelog';
import { refreshApp } from './pwa/hardRefresh';
import { ChangelogModal } from './ui/ChangelogModal';
import { TourOverlay } from './ui/TourOverlay';
import {
  TOUR_SEGMENTS,
  anyTourPending,
  markSegmentSeen,
  migrateLegacyTourSeen,
  segmentOfPage,
  segmentPending,
  startTourPending,
  syncTourSeen,
  tourSuppressed,
  type TourSegment,
  type TourStep,
} from './ui/tour';
import { Dashboard } from './ui/Dashboard';
import { saveHomeView } from './ui/homeView';
import { Collection } from './ui/Collection';
import { BattleHudOrb } from './ui/BattleHudOrb';
import { isDesktopShell } from './collector/nativeCollector';
import { PageErrorBoundary } from './ui/PageErrorBoundary';
import { NearbyErrorBoundary } from './ui/NearbyErrorBoundary';
import { useNearbyOverlayPush } from './nearby/useNearbyOverlayPush';
import { TabNav } from './ui/TabNav';
import { readLastTab, saveLastTab } from './ui/lastTab';
import { rememberProfileScroll, restoreProfileScroll } from './ui/profileScroll';
import { readSwapMainView, saveSwapMainView } from './ui/swapViewStore';
import { getImportOutcome, useImportOutcome } from './ui/importOutcomeStore';
import { usePlanBadge } from './ui/plan/usePlanBadge';
import { useSnapshots } from './ui/useSnapshots';
import { useHideOnScrollHeader } from './ui/useHideOnScrollHeader';
import { useMotionComponentOn } from './ui/primitives/useMotionComponentOn';
import { useGlobalMotionEffects } from './ui/primitives/useGlobalMotionEffects';
import { useLandscape } from './ui/useWideLandscape';
import { useTabViewTracking } from './ui/useTabViewTracking';
import { SnapshotRefreshNotice } from './ui/SnapshotRefreshNotice';
import {
  ExtensionOverlay,
  ExtensionOverlayFallback,
  useExtensionOverlayOpen,
} from './ui/ExtensionOverlay';
import { SubpageHeader } from './ui/SubpageHeader';
import { cleanupLegacyGroupStorage } from './ui/groupsLegacyCleanup';
import { useBackStackEntry } from './ui/historyBackStack';
import {
  blessingOpenPending,
  eggStockPending,
  focusPending,
  initialNavigation,
  isSubpageNavigation,
  legacyLocation,
  planOpenPending,
  resolveNavigation,
  type AppNavigation,
  type AppPage,
  type CollectionLocation,
  type NavigationIntent,
} from './ui/navigation';

/**
 * 页面级错误边界的兜底文案用页面名（2026-11-29 摘取 friend PR #24）。
 * 「附近」挂在「我的 · 游戏数据」下，顶栏高亮也算「我的」，所以共用「我的页」。
 */
const PAGE_NAMES: Record<AppPage, string> = {
  dashboard: '看板页',
  home: '家园页',
  collection: '收集页',
  groups: '换蛋页',
  profile: '首页',
  nearby: '首页',
};

/**
 * 主导航页签顺序（2026-12-29 收敛为 4 主 Tab：首页 / 看板 / 收集 / 换蛋）。
 * 「附近」与「家园」不再是独立顶栏页签，由首页直达，归 profile 不参与主导航排序。
 */
export const MAIN_TAB_ORDER: readonly AppPage[] = [
  'profile',
  'dashboard',
  'collection',
  'groups',
];

const LazyAcceptancePanel =
  import.meta.env.VITE_ACCEPTANCE_PANEL === '1'
    ? lazy(() => import('./ui/dev/AcceptancePanel'))
    : null;

const loadHomeLand = () => import('./ui/Home').then((m) => ({ default: m.HomeLand }));
const loadCollectionGroups = () =>
  import('./ui/CollectionGroups').then((m) => ({ default: m.CollectionGroups }));
const loadNearby = () => import('./ui/Nearby').then((m) => ({ default: m.Nearby }));

const LazyHomeLand = lazy(loadHomeLand);
const LazyCollectionGroups = lazy(loadCollectionGroups);
const LazyProfile = lazy(() => import('./ui/Profile').then((m) => ({ default: m.Profile })));
const LazyNearby = lazy(loadNearby);

export type NavDirection = 'forward' | 'backward';

/** 主导航序号；nearby / home 归 profile，未知页返回 -1。 */
function mainTabIndex(page: AppPage): number {
  const normalized: AppPage = page === 'nearby' || page === 'home' ? 'profile' : page;
  return MAIN_TAB_ORDER.indexOf(normalized);
}

/** 从首页进入收集子功能页时顶部返回栏显示的标题。 */
function collectionSubpageTitle(location: CollectionLocation): string {
  switch (location.kind) {
    case 'pokedex':
      return '精灵图鉴';
    case 'inventory':
      return '精灵背包';
    case 'mothers':
    case 'studs':
      return '母本种公';
  }
}

/** 切页方向：序号变大 forward、变小 backward；同页 / 未知顺序默认 forward。 */
export function navDirection(prev: AppPage, next: AppPage): NavDirection {
  const from = mainTabIndex(prev);
  const to = mainTabIndex(next);
  return from >= 0 && to >= 0 && to < from ? 'backward' : 'forward';
}

/**
 * 页面方向转场舞台（2026-12-29）：
 * `roco-page-in-forward/backward` 在入场瞬间会施加 ±12px 横向位移，未裁切时会在
 * 320/375/390/1280 视口撑出 12px 横向溢出。这里只在动画运行期间给外层挂
 * `overflow-x: clip`，动画结束立即移除，避免掩盖稳态横向溢出，也不破坏 `position: sticky`。
 */
function PageTransitionStage({
  pageKey,
  navDir,
  children,
}: {
  pageKey: string;
  navDir: NavDirection;
  children: ReactNode;
}) {
  const [transitioning, setTransitioning] = useState(true);
  const innerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = innerRef.current;
    if (!el || typeof el.getAnimations !== 'function') {
      setTransitioning(false);
      return;
    }
    const running = el
      .getAnimations()
      .filter((anim) => anim.playState === 'running');
    if (running.length === 0) {
      setTransitioning(false);
      return;
    }
    let cancelled = false;
    void Promise.all(running.map((anim) => anim.finished.catch(() => undefined))).then(() => {
      if (!cancelled) setTransitioning(false);
    });
    return () => {
      cancelled = true;
    };
  }, [pageKey]);

  return (
    <div className="roco-page-stage" data-transitioning={transitioning ? 'true' : undefined}>
      <div
        ref={innerRef}
        className={transitioning ? 'roco-page-in' : undefined}
        data-nav-dir={navDir}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) setTransitioning(false);
        }}
      >
        {children}
      </div>
    </div>
  );
}

export default function App() {
  const [navigation, setNavigation] = useState<AppNavigation>(() =>
    initialNavigation(readLastTab(), readSwapMainView()),
  );
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  /**
   * 页面方向转场（2026-12-22 材质与动效 · T-20261222-01）：
   * 用 ref 记住「上一次已提交的主导航页」及方向；只有 page 真正变化才重算。
   * 同页重渲染（刷新忙碌态、快照到达等）不重置方向——否则已挂载的 .roco-page-in
   * 会因 data-nav-dir 翻转而重播动画。初始页默认 forward。
   */
  const navDirRef = useRef<{ page: AppPage; dir: NavDirection }>({
    page: navigation.page,
    dir: 'forward',
  });
  if (navDirRef.current.page !== navigation.page) {
    navDirRef.current = {
      page: navigation.page,
      dir: navDirection(navDirRef.current.page, navigation.page),
    };
  }
  const navDir = navDirRef.current.dir;
  /**
   * 「我的」页进二级分区前记住的滚动位置（2026-11-28 FX1 ③）。
   * 只服务「首页 → 身份/积分 → 返回」这一次来回，不是全局路由的滚动记忆。
   */
  const profileScrollY = useRef<number | null>(null);
  /** 统一入口：页面只发意图，状态变化全部走纯函数（见 ui/navigation.ts）。 */
  const navigate = useCallback((intent: NavigationIntent) => {
    // 分享正在解析／保存期间不要卸载消费页面（否则这次分享会被静默搁置）；
    // 普通私有同步不锁导航（2026-10-24）。
    if (getImportOutcome().local === 'importing' && intent.type !== 'consume-focus') return;
    const current = navigationRef.current;
    const next = resolveNavigation(current, intent);
    // 进二级分区或拓展玩法浮层前记住当前滚动位置；返回首页时由下面的 useLayoutEffect 消费（2026-11-28 FX1）
    const remembered = rememberProfileScroll(current, next, window.scrollY ?? 0);
    if (remembered != null) profileScrollY.current = remembered;
    // 记下的位置在停留在拓展玩法浮层内（如 consume-blessing-open）或回到首页期间有效；切去其他一级页才作废
    else if (
      !isSubpageNavigation(next) &&
      !(next.page === 'profile' && next.profileSection === 'data')
    ) {
      profileScrollY.current = null;
    }
    setNavigation((latest) => resolveNavigation(latest, intent));
  }, []);
  const openAcceptanceTarget = useCallback((nav: AcceptanceNav) => {
    if (nav.page === 'profile') {
      navigate({ type: 'open-profile', section: 'data' });
    } else if (nav.page === 'home') {
      navigate({ type: 'tab', page: 'home' });
    } else if (nav.page === 'dashboard') {
      navigate({ type: 'tab', page: 'dashboard' });
    } else if (nav.page === 'collection') {
      navigate({
        type: 'open-collection',
        location: nav.collectionTab === 'pokedex' ? { kind: 'pokedex' } : { kind: 'inventory' },
      });
    } else if (nav.groupsView === 'eggs') {
      navigate({ type: 'open-egg-stock' });
    } else if (nav.groupsView === 'shelf') {
      navigate({ type: 'open-market', view: 'mine' });
    } else {
      navigate({ type: 'open-market', view: 'browse' });
    }
  }, [navigate]);
  const importOutcome = useImportOutcome();
  // 安卓壳悬浮面板推送：应用级，跟随采集状态而不是跟随「附近」页
  useNearbyOverlayPush();
  // 下滑隐藏顶栏：横屏顶部是左侧固定导航，不启用；组件开关由设置里的动效开关控制。
  const headerRef = useRef<HTMLDivElement>(null);
  const landscape = useLandscape();
  const hideHeaderOn = useMotionComponentOn('hideHeader');
  // 「附近」与「家园」不再是独立页签：由首页进入，顶栏高亮算作「首页」。
  const activeTab =
    navigation.page === 'nearby' || navigation.page === 'home' ? 'profile' : navigation.page;
  // 6+4（2027-01-01）：只有 4 个扩展玩法（珍稀日历 / 精灵赐福 / 附近奇遇 / 家园记录）
  // 走独立二级页壳——保留「小布助手」最顶部一行，只隐藏 4 个主 Tab；
  // 6 个核心常用都在原页内跳转（见 navigation.ts）。
  const inSubpage = isSubpageNavigation(navigation);
  // 首页保活（Keep-Alive）：从首页进入 4 拓展玩法二级页（nearby / home / blessing / 珍稀日历）期间，
  // 保持已挂载的首页 <LazyProfile> 不卸载（仅 hidden 隐藏），返回首页时直接露出并恢复滚动位置，
  // 不重挂、不重新拉数、不重播动画；切换到其他一级主 Tab 时正常释放。
  const isProfilePage = navigation.page === 'profile';
  const [profileMounted, setProfileMounted] = useState(() => isProfilePage);
  if (isProfilePage && !profileMounted) {
    setProfileMounted(true);
  } else if (!isProfilePage && !inSubpage && profileMounted) {
    setProfileMounted(false);
  }
  const keepProfileAlive = profileMounted && (isProfilePage || inSubpage);
  // 仅当真正进入首页（从其他一级 Tab 切来）时更新首页转场方向；进入/返回拓展玩法二级页时不改方向，避免重播动画。
  const profileNavDirRef = useRef<NavDirection>(navDir);
  if (isProfilePage) {
    profileNavDirRef.current = navDir;
  }
  const extensionOverlayOpen = useExtensionOverlayOpen();
  const overlayActive = inSubpage || extensionOverlayOpen;
  // 仅在一级 4 主页且无拓展浮层覆盖时启用下滑隐藏；拓展浮层打开时常显顶部通栏，避免顶栏错位。
  useHideOnScrollHeader(headerRef, { enabled: !landscape && hideHeaderOn && !overlayActive });
  // 首页空闲轻预加载 3 个拓展玩法分块，不增加首屏负担，点击进入更接近零等待。
  useEffect(() => {
    if (!isProfilePage || typeof window === 'undefined') return;
    if (import.meta.env.MODE === 'test') return;
    const preload = () => {
      void loadNearby();
      void loadHomeLand();
      void loadCollectionGroups();
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(preload, { timeout: 2000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(preload, 1200);
    return () => window.clearTimeout(timer);
  }, [isProfilePage]);
  // 点击涟漪等全站级动效（按组件开关实时生效）。
  useGlobalMotionEffects();
  useBackStackEntry(
    inSubpage,
    () => navigate({ type: 'open-profile', section: 'data' }),
    'app-profile-subpage',
  );
  /** 手动刷新按钮的忙碌态（真正刷新会让页面重载，这里只防连点） */
  const [refreshing, setRefreshing] = useState(false);
  const { snapshots, loaded, refreshError, refreshedAt } = useSnapshots();
  usePlanBadge();
  // 壳（APK）把采集内容注入**当前页面**，而消费分享的监听挂在「我的 · 游戏数据」首页里（只挂载当前页）：
  // 应用开着且停在别的页签时，分享会被静默搁置（看起来像「分享过来什么都没发生」）。
  // 所以一收到分享事件就切到「我的」；入库完成后**不再自动跳看板**（2026-10-25 用户要求）：
  // 现在用户多在工具箱内采集导入，更关心采集/入库/上传是否成功，应留在原页看进度。
  useEffect(() => {
    const onShare = () => {
      navigate({ type: 'open-profile', section: 'data' });
    };
    window.addEventListener('roco-share', onShare);
    return () => window.removeEventListener('roco-share', onShare);
  }, [navigate]);
  // 切页面（含看板卡片跳转）时回到页面顶部：否则新页面会沿用上一页的滚动偏移，
  // 跳转落点不准（2026-10-05 修）。用 useLayoutEffect 在浏览器绘制前复位，避免闪现旧位置。
  // 例外：进入/离开拓展玩法 fixed 浮层时，底层 window 滚动位完全保留不动，绝不调用 scrollTo(0)。
  const prevInSubpageRef = useRef(inSubpage);
  useLayoutEffect(() => {
    const wasInSubpage = prevInSubpageRef.current;
    prevInSubpageRef.current = inSubpage;
    if (typeof window === 'undefined') return;
    if (inSubpage) return;
    const backToProfileHome = navigation.page === 'profile' && navigation.profileSection === 'data';
    if (wasInSubpage && backToProfileHome) {
      profileScrollY.current = null;
      return;
    }
    const saved = profileScrollY.current;
    if (backToProfileHome && saved != null) {
      profileScrollY.current = null;
      const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
      const target = restoreProfileScroll(saved, maxScroll);
      if (window.scrollY !== target) {
        window.scrollTo({ top: target, left: 0, behavior: 'auto' });
      }
      return;
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [navigation.page, navigation.profileSection, inSubpage]);
  // 更新内容弹窗：启动时算一次「本机没看过的更新」，点「知道了」后记住已读（2026-10-05 起固定做法）
  // 引导与更新弹窗不叠加：还有任一分段待引导时先不讲更新，等下次启动再看（同教程互斥的处理）
  const [changelog, setChangelog] = useState(() =>
    anyTourPending() ? [] : pendingChangelog(readChangelogSeen()),
  );
  const closeChangelog = () => {
    if (CHANGELOG[0]) markChangelogSeen(CHANGELOG[0].id);
    setChangelog([]);
  };
  /**
   * 新手引导（2026-11-01 第二轮）：按场景分段，不再固定一条 15 步主线。
   * - 首启只自动弹 `start`（先打开「开始采集」，数据到位后收尾提示「教程」入口）；
   * - 看板 / 收集 / 小组 / 家园 / 我的：第一次进入该页各弹一次；
   * - 顶部「教程」= 直接重播当前页那一段（文字教程已下线）。
   */
  const [tour, setTour] = useState<TourSegment | null>(() => {
    migrateLegacyTourSeen();
    // 测试站（以及带「跳过引导」参数的预览）不自动弹，但顶部「教程」仍可手动重播
    if (tourSuppressed()) return null;
    return startTourPending() ? 'start' : null;
  });
  const closeTour = () => {
    if (tour) markSegmentSeen(tour);
    setTour(null);
  };
  const replayTour = () => {
    // 引导进行中点赞「教程」：先按已看结束当前这段，再重播当前页，避免两层浮层
    if (tour) markSegmentSeen(tour);
    setTour(segmentOfPage(navigation.page));
  };
  const startTour = () => {
    if (tour) markSegmentSeen(tour);
    setTour('start');
  };
  // 首次进入某个页签 → 自动弹该页的引导。引导自己切页时只记下位置，不叠加触发；
  // 初值取当前页，避免「刚走完引导 / 刷新页面」立刻又弹一次。
  const tourPageRef = useRef<AppPage>(navigation.page);
  useEffect(() => {
    const page = navigation.page;
    if (tourPageRef.current === page) return;
    tourPageRef.current = page;
    if (tour) return;
    if (tourSuppressed()) return;
    const segment = segmentOfPage(page);
    if (segmentPending(segment)) setTour(segment);
  }, [navigation.page, tour]);
  /** 引导切页面：家园页内分页不在导航合同里，先写偏好再切页签 */
  const enterTourStep = useCallback(
    (step: TourStep) => {
      if (step.homeView) saveHomeView(step.homeView);
      if (step.collection) {
        navigate({ type: 'open-collection', location: step.collection });
      } else if (step.profileSection) {
        navigate({ type: 'open-profile', section: step.profileSection });
      } else if (step.page) {
        navigate({ type: 'tab', page: step.page });
      }
    },
    [navigate],
  );
  // 匿名使用统计（2026-10-06 自建埋点）：启动报一次、切页签各报一次，页面隐藏前把队列发出去
  useEffect(() => {
    track('app_open', { platform: platform() });
    // 把本环境已有的「看过教程」灌进壳：切服后壳里没有记录时会重新弹教程（R9-5b-M01）
    syncTourSeen();
    // 小组下线（2026-12-08 S35）：本机残留的组偏好 / 组缓存 / 蛋仓缓存按批清一次。
    // 幂等、失败静默（清缓存不该拦住启动）；服务端 D1 不动，重新登录会重新拉回。
    cleanupLegacyGroupStorage();
    return installFlushOnHide();
  }, []);
  // 页签曝光：只在页签名变化时上报（同一次进页不重复），引导期间不上报。
  // 「附近」顶栏高亮归「我的」，但埋点必须独立记为 nearby，不能折进 profile。
  useTabViewTracking(navigation.page, navigation.page, Boolean(tour));
  useEffect(() => {
    // 记住停留的页签：关后台后重开不会莫名其妙回到「导入数据」。
    // **不把四个新 page 字符串直接写进旧键**：旧版安装升级 / 降级都要能理解。
    const legacy = legacyLocation(navigation);
    saveLastTab(legacy.lastTab);
    if (legacy.lastTab === 'swap') saveSwapMainView(legacy.swapView);
  }, [navigation, activeTab, tour]);
  // 覆盖度矩阵的展开态放在这里，切页签回来不会收起
  const [expandedGroupId, setExpandedGroupId] = useState<number | null>(null);
  /**
   * 精准直达的聚焦（2026-10-24）：看板「看缺口」带着蛋组跳过来时，展开它并滚到视野中间；
   * 「看推荐种公」（view = eggs）滚到种公阵列卡（2026-11-01 R2-5-M02：这两个入口此前落点完全相同）。
   * 等数据读完后才滚；成功后消费这次 revision，用户手动离开再回来不会被旧聚焦重新改列表。
   */
  useEffect(() => {
    if (!focusPending(navigation) || navigation.page !== 'collection') return;
    const location = navigation.collection;
    if (location.kind !== 'studs') return;
    if (!loaded) return;
    const revision = navigation.focusRevision;
    const toStudMatrix = location.view === 'eggs';
    const groupId = location.view === 'coverage' ? location.groupId : undefined;
    if (!toStudMatrix && groupId == null) {
      navigate({ type: 'consume-focus', revision });
      return;
    }
    if (groupId != null) setExpandedGroupId(groupId);
    // 等这次渲染提交完再滚（顶部栏是 sticky，所以用 center 而不是 start）
    const timer = window.setTimeout(() => {
      const selector = toStudMatrix
        ? '[data-testid="stud-matrix"]'
        : `[data-testid="coverage-group-row"][data-group-id="${groupId}"]`;
      document.querySelector(selector)?.scrollIntoView({ block: 'center' });
      navigate({ type: 'consume-focus', revision });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [navigation, loaded, navigate]);

  const collection = navigation.collection;
  // 我的蛋仓是换蛋页的页内子视图（不再 standalone），只有精灵赐福是独立二级页。
  const standaloneGroupsView = navigation.blessingFromProfile ? 'blessing' : undefined;
  const backToProfileHome = useCallback(
    () => navigate({ type: 'open-profile', section: 'data' }),
    [navigate],
  );
  return (
    <>
      {/* 顶部常显「小布助手」一行；4 个拓展玩法浮层打开期间不卸载 <TabNav>（杜绝退出时 44px 高度跳动），
          由 z-40 的 ExtensionOverlay 直接覆盖在 z-30 的 TabNav 之上，0~47px 的「小布助手」通栏完整露出。 */}
      <div
        ref={headerRef}
        className={`sticky top-0 ${
          overlayActive ? 'z-30' : 'z-50'
        } bg-[color-mix(in_srgb,var(--color-surface)_95%,transparent)] backdrop-blur-md`}
        data-testid={overlayActive ? 'app-topbar' : 'app-chrome'}
      >
        <header
          data-mat="appbar"
          data-app-header="true"
          className={`flex items-center justify-between gap-2 bg-transparent px-4 py-2 ${
            overlayActive ? '' : 'border-b border-line-soft'
          }`}
        >
          <h1 className="roco-text-shimmer text-base font-semibold text-ink-strong">小布助手</h1>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (refreshing) return;
                setRefreshing(true);
                void refreshApp();
              }}
              data-testid="app-refresh"
              title="刷新到最新版本（清掉旧缓存）"
              className="min-h-[30px] rounded-lg border border-line-soft bg-[color-mix(in_srgb,var(--color-surface-sunken)_55%,transparent)] px-2.5 text-xs text-ink-soft transition-colors active:bg-surface-sunken disabled:opacity-50"
              disabled={refreshing}
            >
              {refreshing ? '刷新中…' : '刷新'}
            </button>
            <button
              type="button"
              onClick={replayTour}
              data-testid="guide-open"
              data-tour="guide-open"
              className="min-h-[30px] rounded-lg border border-line-soft bg-[color-mix(in_srgb,var(--color-surface-sunken)_55%,transparent)] px-2.5 text-xs text-ink-soft transition-colors active:bg-surface-sunken"
            >
              教程
            </button>
          </div>
        </header>
        <TabNav
          active={activeTab}
          onChange={(page) => navigate({ type: 'tab', page })}
          hiddenByOverlay={overlayActive}
        />
      </div>
      <SnapshotRefreshNotice error={refreshError} refreshedAt={refreshedAt} />
      {/* 首页保活外壳：进入 4 拓展玩法浮层期间始终保持挂载与可见（不设 display:none），由上方 fixed 浮层覆盖，返回瞬间原样露出零位移零闪烁。 */}
      {keepProfileAlive ? (
        <div
          aria-hidden={!isProfilePage ? true : undefined}
          data-testid="profile-keepalive-shell"
        >
          <PageErrorBoundary pageName={PAGE_NAMES.profile}>
            <PageTransitionStage pageKey="profile" navDir={profileNavDirRef.current}>
              <Suspense fallback={null}>
                <LazyProfile
                  section={isProfilePage ? navigation.profileSection : 'data'}
                  dataView="import"
                  onNavigate={navigate}
                  onStartTour={startTour}
                />
              </Suspense>
            </PageTransitionStage>
          </PageErrorBoundary>
        </div>
      ) : null}
      {/* 3 个路由级拓展玩法（家园记录 / 附近奇遇 / 精灵赐福）：统一走 ExtensionOverlay，顶栏在 Suspense 外第 1 帧即时弹出。 */}
      {inSubpage ? (
        navigation.page === 'home' ? (
          <ExtensionOverlay
            open
            title="家园记录"
            onBack={backToProfileHome}
            backTestId="home-back-to-profile"
            overlayTestId="home-overlay"
          >
            <PageErrorBoundary key="page-home" pageName={PAGE_NAMES.home}>
              <Suspense fallback={<ExtensionOverlayFallback />}>
                <LazyHomeLand
                  onGoImport={backToProfileHome}
                  onGoAccount={() => navigate({ type: 'open-profile', section: 'identity' })}
                />
              </Suspense>
            </PageErrorBoundary>
          </ExtensionOverlay>
        ) : navigation.page === 'nearby' ? (
          <ExtensionOverlay
            open
            title="附近奇遇"
            onBack={backToProfileHome}
            backTestId="nearby-back-home"
            headerTestId="nearby-topbar"
            overlayTestId="nearby-overlay"
          >
            <PageErrorBoundary key="page-nearby" pageName={PAGE_NAMES.nearby}>
              <Suspense fallback={<ExtensionOverlayFallback />}>
                <NearbyErrorBoundary>
                  <LazyNearby embedded={false} hideHeader onNavigate={navigate} />
                </NearbyErrorBoundary>
              </Suspense>
            </PageErrorBoundary>
          </ExtensionOverlay>
        ) : (
          <ExtensionOverlay
            open
            title="精灵赐福"
            onBack={backToProfileHome}
            backTestId="blessing-back-to-profile"
            overlayTestId="blessing-overlay"
          >
            <PageErrorBoundary key="page-blessing" pageName={PAGE_NAMES.groups}>
              <Suspense fallback={<ExtensionOverlayFallback />}>
                <LazyCollectionGroups
                  onNavigate={navigate}
                  marketView={navigation.marketView}
                  openEggStock={eggStockPending(navigation)}
                  openPlanDraft={planOpenPending(navigation)}
                  openBlessing={blessingOpenPending(navigation)}
                  onPlanOpened={() =>
                    navigate({ type: 'consume-plan-open', revision: navigation.planOpenRevision })
                  }
                  onBlessingOpened={() =>
                    navigate({ type: 'consume-blessing-open', revision: navigation.blessingOpenRevision })
                  }
                  onEggStockOpened={() =>
                    navigate({ type: 'consume-egg-stock', revision: navigation.eggStockRevision })
                  }
                  standaloneView="blessing"
                  hideStandaloneHeader
                  onSubpageBack={backToProfileHome}
                />
              </Suspense>
            </PageErrorBoundary>
          </ExtensionOverlay>
        )
      ) : null}
      {/* 其他一级主 Tab（看板 / 收集 / 换蛋） */}
      {!isProfilePage && !inSubpage ? (
        <PageErrorBoundary key={`page-${navigation.page}`} pageName={PAGE_NAMES[navigation.page]}>
          <PageTransitionStage key={navigation.page} pageKey={navigation.page} navDir={navDir}>
            <Suspense fallback={null}>
              {navigation.page === 'dashboard' ? (
                <Dashboard onNavigate={navigate} />
              ) : navigation.page === 'groups' ? (
                <LazyCollectionGroups
                  onNavigate={navigate}
                  marketView={navigation.marketView}
                  openEggStock={eggStockPending(navigation)}
                  openPlanDraft={planOpenPending(navigation)}
                  openBlessing={blessingOpenPending(navigation)}
                  onPlanOpened={() =>
                    navigate({ type: 'consume-plan-open', revision: navigation.planOpenRevision })
                  }
                  onBlessingOpened={() =>
                    navigate({ type: 'consume-blessing-open', revision: navigation.blessingOpenRevision })
                  }
                  onEggStockOpened={() =>
                    navigate({ type: 'consume-egg-stock', revision: navigation.eggStockRevision })
                  }
                  // 从「我的 → 蛋仓」进来时，蛋仓的「返回」要回「我的」（2026-11-25 U3）；
                  // 普通从换蛋页进蛋仓不传，仍是回换蛋页。
                  onEggStockBack={
                    navigation.eggStockFromProfile ? backToProfileHome : undefined
                  }
                  standaloneView={standaloneGroupsView}
                  onSubpageBack={standaloneGroupsView ? backToProfileHome : undefined}
                />
              ) : (
                <div>
                  {navigation.collectionFromProfile ? (
                    <SubpageHeader
                      title={collectionSubpageTitle(collection)}
                      onBack={backToProfileHome}
                      backTestId="collection-back-to-profile"
                    />
                  ) : null}
                  <Collection
                    location={collection}
                    onNavigate={navigate}
                    expandedGroupId={expandedGroupId}
                    onToggleGroup={setExpandedGroupId}
                    tourActive={Boolean(tour)}
                  />
                </div>
              )}
            </Suspense>
          </PageTransitionStage>
        </PageErrorBoundary>
      ) : null}
      {changelog.length > 0 ? <ChangelogModal entries={changelog} onClose={closeChangelog} /> : null}
      {/* 首启自动走「先导入一次」主线；其余分段在第一次进入对应页时弹，顶部「教程」重播当前页 */}
      {tour ? (
        <TourOverlay
          key={`tour-${tour}`}
          steps={TOUR_SEGMENTS[tour]}
          onClose={closeTour}
          onEnter={enterTourStep}
          importReady={snapshots.length > 0}
        />
      ) : null}
      {/* 战斗采集悬浮球（2026-11-07 剥离）：采集进行中全局显示，命中强提醒目标时变色。
          桌面版没有悬浮球，改由置顶悬浮小窗同时显示战斗 + 跑图（2026-11-29 R12）；
          手机（安卓壳 / 纯网页）保持原样。 */}
      {isDesktopShell() ? null : <BattleHudOrb />}
      {importOutcome.local === 'importing' ? (
        <div
          className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900/85 px-4 py-2 text-xs text-surface shadow-lg"
          role="status"
          data-testid="import-busy"
        >
          正在保存导入的数据…
        </div>
      ) : null}
      {LazyAcceptancePanel ? (
        <Suspense fallback={null}>
          <LazyAcceptancePanel onNavigate={openAcceptanceTarget} />
        </Suspense>
      ) : null}
    </>
  );
}
