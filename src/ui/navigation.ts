/**
 * 全应用导航合同（2026-10-24 重构任务 1；2026-12-08 小组下线后收敛）。
 *
 * 目的：跳转要说明「去哪个页面的哪个任务」，而不是只切一个大页签。
 *
 * 2026-12-08 S35：小组（我的 · 小组）整页下线——
 * - `ProfileSection` 去掉 `'groups'`，`open-groups` 意图与 `returnToGroups` / `groupType` 一并删除；
 * - `page: 'groups'` 保留：它现在是「换蛋」页签（计划收集 / 集市 / 蛋仓 / 货架 / 订单），
 *   不再是小组页。
 *
 * 这里只放纯函数：App 持有唯一状态，页面只发意图（`NavigationIntent`），
 * 不直接改别页内部状态。新视图记忆放内存，不扩展云同步键。
 */
export type AppPage = 'dashboard' | 'home' | 'collection' | 'nearby' | 'groups' | 'profile';

/** 集市页内的二级视图：我的货架 / 我的订单（2026-12-07 我的页四入口）。 */
export type MarketView = 'browse' | 'mine' | 'orders';

export type CollectionLocation =
  | { kind: 'mothers'; status: 'missing' | 'collecting' | 'collected'; eggGameId?: number }
  | { kind: 'studs'; view: 'coverage' | 'eggs'; groupId?: number }
  /** 精灵背包只剩「全部精灵」（2026-10-29：「合格种公」页取消）。 */
  | { kind: 'inventory' }
  /** 图鉴：674 个形态的图鉴列表 / 筛选 / 详情（2026-12-25 收集页新子视图）。 */
  | { kind: 'pokedex' };

export type ProfileSection = 'identity' | 'data' | 'points';

export interface AppNavigation {
  page: AppPage;
  collection: CollectionLocation;
  profileSection: ProfileSection;
  /**
   * 集市页的落地二级视图（2026-12-07）：「我的」页的「我的货架 / 我的订单」直达。
   * null = 按集市自己的默认视图（集市首页）。
   */
  marketView: MarketView | null;
  /** 每次「精准直达」递增；页面据此重新聚焦（同一目标重复进入也要再聚焦） */
  focusRevision: number;
  /**
   * 已被页面消费的聚焦版本（成功后由 `consume-focus` 写入）。
   * 之后切走再回来不会被旧聚焦重新改列表。
   */
  consumedFocusRevision: number;
  /**
   * 「我的 · 我的蛋仓」直达换蛋页蛋仓屏（2026-11-25 U2）。
   * 蛋仓是换蛋页的页内视图，所以用「请求 + 消费」两段式：页面打开蛋仓后回报消费，
   * 之后切走再回来不会再被弹到蛋仓（同一个 `focusRevision` 的套路）。
   */
  eggStockRevision: number;
  consumedEggStockRevision: number;
  /**
   * 2026-12-23 M3：「发布想收」→ 换蛋页 · 计划收集并打开带物种预填的需求编辑器。
   * 与蛋仓直达同样的「请求 + 消费」两段式：消费后切走再回来不会重新弹编辑器。
   */
  planOpenRevision: number;
  consumedPlanOpenRevision: number;
  /**
   * 2026-12-31：首页常用功能「精灵赐福」→ 换蛋页 · 赐福。
   * 同样的「请求 + 消费」两段式：消费后切走再回来不会强行拉回赐福。
   */
  blessingOpenRevision: number;
  consumedBlessingOpenRevision: number;
  /**
   * 当前蛋仓屏是不是从「我的」进来的（2026-11-25 U3）：
   * 是的话，蛋仓里的「返回」要回「我的」，不能掉回换蛋页。
   * 消费只清「要不要自动打开」，来源要留到用户离开换蛋页为止。
   */
  eggStockFromProfile: boolean;
  /** 从首页直达「精灵赐福」独立全屏二级页。 */
  blessingFromProfile: boolean;
  /** 从首页直达「收集」子功能页（图鉴 / 背包 / 母本种公）时呈现独立全屏二级页。 */
  collectionFromProfile: boolean;
}

export type NavigationIntent =
  | { type: 'tab'; page: AppPage }
  | { type: 'open-collection'; location: CollectionLocation }
  | { type: 'open-profile'; section: ProfileSection }
  /** 我的 · 我的蛋仓 → 换蛋页的蛋仓屏 */
  | { type: 'open-egg-stock' }
  /** 我的 · 我的货架 / 我的订单 → 换蛋页·集市的二级视图 */
  | { type: 'open-market'; view: MarketView }
  /** 缺口/配窝卡片「发布想收」→ 换蛋页·计划收集（打开现需求编辑器，物种走 demandDraftIntent） */
  | { type: 'open-plan-draft' }
  /** 首页常用功能「精灵赐福」→ 换蛋页·赐福 */
  | { type: 'open-blessing' }
  | { type: 'consume-blessing-open'; revision: number }
  | { type: 'consume-plan-open'; revision: number }
  | { type: 'consume-egg-stock'; revision: number }
  | { type: 'consume-focus'; revision: number };

/** 初始收集落点 = 母本「未收集」（新人最常问「还缺什么」）。 */
export const DEFAULT_COLLECTION: CollectionLocation = { kind: 'mothers', status: 'missing' };

const BASE: AppNavigation = {
  page: 'dashboard',
  collection: DEFAULT_COLLECTION,
  profileSection: 'data',
  marketView: null,
  focusRevision: 0,
  consumedFocusRevision: 0,
  eggStockRevision: 0,
  consumedEggStockRevision: 0,
  planOpenRevision: 0,
  consumedPlanOpenRevision: 0,
  blessingOpenRevision: 0,
  consumedBlessingOpenRevision: 0,
  eggStockFromProfile: false,
  blessingFromProfile: false,
  collectionFromProfile: false,
};

/**
 * 启动落点：旧 `roco.lastTab` / `roco.swapView` 决定新结构里的页面。
 *
 * - `import` / 空 / 未知值 → 我的 · 游戏数据（首启默认）
 * - `myPets` → 收集 · 精灵库 · 全部（旧键 `swapView` 记录母本子视图时回到对应母本页）
 * - `coverage` → 收集 · 种公 · 覆盖矩阵
 * - `pokedex` → 收集 · 图鉴
 * - `swap` / `market` → 换蛋页（旧书签里的小组 / 集市都落到这里）
 */
function mothersStatusFromSwapView(swapView: string | null): 'missing' | 'collecting' | 'collected' | null {
  switch (swapView) {
    case 'mothers:missing':
      return 'missing';
    case 'mothers:collecting':
      return 'collecting';
    case 'mothers:collected':
      return 'collected';
    default:
      return null;
  }
}

export function initialNavigation(lastTab: string | null, swapView: string | null): AppNavigation {
  switch (lastTab) {
    case 'dashboard':
      return { ...BASE, page: 'dashboard' };
    case 'home':
      return { ...BASE, page: 'home' };
    case 'myPets':
      {
        const mothersStatus = mothersStatusFromSwapView(swapView);
        if (mothersStatus) {
          return {
            ...BASE,
            page: 'collection',
            collection: { kind: 'mothers', status: mothersStatus },
          };
        }
      }
      return { ...BASE, page: 'collection', collection: { kind: 'inventory' } };
    case 'coverage':
      return { ...BASE, page: 'collection', collection: { kind: 'studs', view: 'coverage' } };
    case 'pokedex':
      return { ...BASE, page: 'collection', collection: { kind: 'pokedex' } };
    case 'swap':
      // 旧「小组 / 求种公」书签统一落到换蛋页（`swapView` 不再影响落点）。
      return { ...BASE, page: 'groups' };
    // 2026-12-06 集市并进「换蛋」：旧书签里的 market 一律回落到换蛋页。
    case 'market':
      return { ...BASE, page: 'groups' };
    default:
      return { ...BASE, page: 'profile', profileSection: 'data' };
  }
}

export function resolveNavigation(
  current: AppNavigation,
  intent: NavigationIntent,
): AppNavigation {
  switch (intent.type) {
    case 'tab': {
      // 普通主导航只改 page：收集页的子视图保留（用户可能正在同一个子视图里翻）。
      // 但「我的」页签必须回到首页分区：否则从「我的 → 身份」切走再点「我的」，
      // 会继续停在上次的分区，看着像「别的页面的内容跑到了我的页」（2026-11-29 用户反馈）。
      const next = {
        ...current,
        page: intent.page,
        eggStockFromProfile: false,
        blessingFromProfile: false,
        collectionFromProfile: false,
        marketView: null,
      };
      if (intent.page === 'profile') next.profileSection = 'data';
      return next;
    }
    case 'open-collection':
      return {
        ...current,
        page: 'collection',
        collection: intent.location,
        eggStockFromProfile: false,
        blessingFromProfile: false,
        // 2027-01-01：只有 4 个扩展玩法是独立二级页；精灵背包 / 图鉴 / 母本种公
        // 都是收集页内部的子视图，切过去仍保留「小布助手」通栏与 4 主 Tab。
        collectionFromProfile: false,
        marketView: null,
        focusRevision: current.focusRevision + 1,
      };
    case 'open-profile':
      return {
        ...current,
        page: 'profile',
        profileSection: intent.section,
        eggStockFromProfile: false,
        blessingFromProfile: false,
        collectionFromProfile: false,
        marketView: null,
      };
    case 'open-egg-stock':
      // 蛋仓长在换蛋页里：切过去并挂一次「请打开蛋仓」请求，由换蛋页消费（见 eggStockPending）。
      // 同时记住来源：这次蛋仓是从「我的」进来的，返回要回「我的」（U3）。
      return {
        ...current,
        page: 'groups',
        eggStockFromProfile: true,
        blessingFromProfile: false,
        collectionFromProfile: false,
        marketView: null,
        eggStockRevision: current.eggStockRevision + 1,
      };
    case 'open-market':
      // 集市长在换蛋页里：切过去并告诉它落地到「我的货架 / 我的订单」。
      return {
        ...current,
        page: 'groups',
        eggStockFromProfile: false,
        blessingFromProfile: false,
        collectionFromProfile: false,
        marketView: intent.view,
      };
    case 'open-plan-draft':
      return {
        ...current,
        page: 'groups',
        eggStockFromProfile: false,
        blessingFromProfile: false,
        collectionFromProfile: false,
        marketView: null,
        planOpenRevision: current.planOpenRevision + 1,
      };
    case 'open-blessing':
      return {
        ...current,
        page: 'groups',
        eggStockFromProfile: false,
        blessingFromProfile: true,
        collectionFromProfile: false,
        marketView: null,
        blessingOpenRevision: current.blessingOpenRevision + 1,
      };
    case 'consume-blessing-open':
      return intent.revision === current.blessingOpenRevision
        ? { ...current, consumedBlessingOpenRevision: intent.revision }
        : current;
    case 'consume-plan-open':
      return intent.revision === current.planOpenRevision
        ? { ...current, consumedPlanOpenRevision: intent.revision }
        : current;
    case 'consume-egg-stock':
      // 只消费匹配当前版本的请求；晚到的旧消费不能清掉后来的新请求
      return intent.revision === current.eggStockRevision
        ? { ...current, consumedEggStockRevision: intent.revision }
        : current;
    case 'consume-focus':
      // 只消费匹配当前版本的聚焦；晚到的旧消费不能清掉后来的新直达。
      return intent.revision === current.focusRevision
        ? { ...current, consumedFocusRevision: intent.revision }
        : current;
  }
}

/** 聚焦是否还没被消费（页面据此决定滚不滚）。 */
export function focusPending(state: AppNavigation): boolean {
  return state.focusRevision > state.consumedFocusRevision;
}

/** 有没有一次「打开蛋仓」还没被换蛋页消费。 */
export function eggStockPending(state: AppNavigation): boolean {
  return state.eggStockRevision > state.consumedEggStockRevision;
}

/** 有没有一次「打开计划收集新需求编辑器」还没被换蛋页消费。 */
export function planOpenPending(state: AppNavigation): boolean {
  return state.planOpenRevision > state.consumedPlanOpenRevision;
}

/** 有没有一次「打开精灵赐福」还没被换蛋页消费。 */
export function blessingOpenPending(state: AppNavigation): boolean {
  return state.blessingOpenRevision > state.consumedBlessingOpenRevision;
}

/**
 * 方案 A：判断当前是否处于「独立全屏二级页」（隐藏外层小布助手通栏与 4 主 Tab）。
 * 一级 4 主页（首页工作台 / 看板 / 收集主视图 / 换蛋主视图）返回 false。
 */
export function isSubpageNavigation(state: AppNavigation): boolean {
  // 2027-01-01 6+4 分法：只有「珍稀日历 / 精灵赐福 / 附近奇遇 / 家园记录」
  // 脱离主 Tab 呈现；6 个核心常用（背包 / 蛋仓 / 集市 / 配窝看板 / 图鉴 / 母本种公）
  // 和「我的」内部分区都在原页内切换。珍稀日历由 Overlay 自己控制，不经过这里。
  if (state.page === 'nearby' || state.page === 'home') return true;
  if (state.page === 'groups' && state.blessingFromProfile) return true;
  return false;
}

export interface LegacyLocation {
  lastTab:
    | 'dashboard'
    | 'home'
    | 'myPets'
    | 'coverage'
    | 'swap'
    | 'import'
    | 'market'
    | 'pokedex';
  /** 旧值 'eggs' | 'sharing'；扩展 mothers:* 记录收集页母本子视图，旧版安装仍能按未知值回落到 eggs。 */
  swapView: 'eggs' | 'sharing' | 'mothers:missing' | 'mothers:collecting' | 'mothers:collected';
}

/**
 * 新页面 → 旧键可理解的值。**不把四个新 page 字符串直接写进 `roco.lastTab`**，
 * 保证旧版安装升级、降级都不至于落到未知页签。
 */
export function legacyLanding(
  page: AppPage,
  collection: CollectionLocation,
): LegacyLocation {
  if (page === 'groups') {
    // 换蛋页在旧版里最接近「小组 · 求种公」，统一写 swap/eggs。
    return { lastTab: 'swap', swapView: 'eggs' };
  }
  if (page === 'profile') return { lastTab: 'import', swapView: 'eggs' };
  // 附近 2026-11-21 已并入「我的 · 游戏数据」：落到我的（旧版认 import），
  // 避免写进旧版不认识的值。
  if (page === 'nearby') return { lastTab: 'import', swapView: 'eggs' };
  if (page === 'home') return { lastTab: 'home', swapView: 'eggs' };
  if (page === 'dashboard') return { lastTab: 'dashboard', swapView: 'eggs' };
  if (collection.kind === 'pokedex') {
    // 2026-12-25 图鉴是收集页第四个入口：单独记 'pokedex'，重开直接回到图鉴。
    return { lastTab: 'pokedex', swapView: 'eggs' };
  }
  if (collection.kind === 'studs') {
    // 2026-11-01 R2-5-M02：种公页的两个视图都在收集页里，「个人求蛋」下线后
    // 再写回 swap/eggs 会让重开应用落回已删除的小组·求种公，统一记成 coverage。
    return { lastTab: 'coverage', swapView: 'eggs' };
  }
  if (collection.kind === 'mothers') {
    // 旧 lastTab 'myPets' 无法区分母本子视图，借旧 swapView 记录状态：
    // 旧版安装读 roco.swapView 时把未知值当作 eggs，行为不变；新版可精确恢复母本子视图。
    return { lastTab: 'myPets', swapView: `mothers:${collection.status}` };
  }
  return { lastTab: 'myPets', swapView: 'eggs' };
}

export function legacyLocation(state: AppNavigation): LegacyLocation {
  return legacyLanding(state.page, state.collection);
}
