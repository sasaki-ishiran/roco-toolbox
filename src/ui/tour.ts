/**
 * 新手引导（2026-11-29 v7：跟着「我的」页 Phase 1.5 改版重写）。
 *
 * 这一版仍是一条任务线，但落点全部换成改版后的首屏结构：
 *   身份卡（注册 / 登录，或同步 / 切换账号 + 角色 chips）
 *   → 蛋仓 / 积分 / 货架 / 订单（四个入口）→ 采集 / 附近（一行两个）→ 设置四行。
 *
 * 与 v6 的差别（改版后过时的描述一律删掉）：
 * - 不再有独立的「本机采集」「私有同步」卡：采集在采集卡里就地展开，同步收进身份卡的「同步」；
 * - 首启第 2 步指到采集卡上真实存在的「单次采集」按钮，点开就在卡下看进度，不跳页；
 * - 「我的」分段重写为 5 步：身份卡 / 单次采集 / 持续采集 / 悬浮窗跟随模式 / 设置；
 * - 网页版首启 6 步（没有采集这一步），有采集桥的版本 7 步。
 *
 * 结构：
 * - `start`：首启主线，跨「我的 → 看板 → 家园」三个页面；
 * - 其余分段跟着页签走：第一次进入看板 / 收集 / 附近 / 换蛋 / 家园 / 我的时各弹一次；
 * - 顶部「教程」按钮 = 直接重播**当前页**那一段（文字教程已下线）。
 *
 * 条件步骤：只有「已登录 + 已入组 / 有数据」才渲染的锚点（蛋仓、换蛋广场、雷达等）标
 * `skipWhenMissing`，找不到锚点时由浮层自动跳到下一步，不把卡片飘在屏幕中间。
 *
 * 已读按**分段 + 版本号**记：改文案或步骤时把 `TOUR_VERSION` +1，让老用户再看一次。
 */
import { readShared, syncShared, writeShared } from '../api/sharedPrefs';
import { isEavonOffline } from '../shared/eavonOffline';

/** 旧版（固定 15 步）的已读键，只用于老用户迁移，不再写入 */
const LEGACY_TOUR_SEEN_KEY = 'roco.tourSeen';
const TOUR_SEEN_PREFIX = 'roco.tourSeen.';

/**
 * 引导版本：改任一分段的步骤时 +1。
 *
 * 7 = 2026-11-29「我的」页 Phase 1.5 改版（首屏换成身份卡 / 蛋仓·小组 / 采集·附近 / 设置，
 *     删掉独立的本机采集与私有同步卡）：旧文案与旧锚点全部对不上，所有分段让用户重看一次。
 * 8 = 2026-12-08 S35 小组下线：换蛋段重写（计划收集 / 集市 / 蛋仓 / 货架 / 订单），
 *     不再有「我的 · 小组」「组内广场」「我的收集」这些说法。
 */
export const TOUR_VERSION = '8';

/** 目标元素上挂的锚点属性；找不到时退化成居中说明卡（除非该步标了 skipWhenMissing）。 */
export const TOUR_ANCHOR_ATTR = 'data-tour';

/** 收尾「从教程重看」这一步的固定 id：跳过时会先跳到它，再点一次才真正关闭。 */
export const TOUR_HINT_STEP_ID = 'tour-hint';

/**
 * 这里刻意不 import `navigation.ts`：本文件要被 e2e 工程直接引用（读版本号/步骤），
 * 而 e2e 的 TS 工程只收自包含模块。下列字面量类型与导航合同结构兼容，由 App 转成意图。
 */
export type TourPage = 'dashboard' | 'home' | 'collection' | 'nearby' | 'groups' | 'profile';
export type TourCollection =
  | { kind: 'mothers'; status: 'missing' | 'collecting' | 'collected' }
  | { kind: 'studs'; view: 'coverage' }
  | { kind: 'inventory' };
export type TourProfileSection = 'identity' | 'data';

/** 引导分段：`start` 是首启主线，其余与页签名一一对应。 */
export type TourSegment = 'start' | TourPage;

export interface TourStep {
  id: string;
  title: string;
  body: string;
  /** 要高亮的元素的 data-tour 值（与 selector 二选一，selector 优先） */
  anchor?: string;
  /**
   * 直接用 CSS 选择器定位（2026-11-25）：页面里已有稳定的 `data-testid` 时用它，
   * 这样不必为了教程去改别人的组件。只允许 `[data-tour="..."]` / `[data-testid="..."]`，
   * 由 `tour.anchors.test.ts` 保证。
   */
  selector?: string;
  /**
   * 条件步骤（2026-11-25）：锚点只在「已登录 + 已入组 / 有数据」时渲染。
   * 找不到锚点时自动跳下一步，不在空位置飘一张居中说明卡。
   */
  skipWhenMissing?: boolean;
  /** 进入该步骤前要切到的页签（不填 = 停在当前页） */
  page?: TourPage;
  /** 切到收集页的某个视图（隐含 page = collection） */
  collection?: TourCollection;
  /** 切到「我的」的某个分区（隐含 page = profile） */
  profileSection?: TourProfileSection;
  /** 家园的三个分页由本机偏好记住，不属于导航合同 */
  homeView?: 'nests' | 'demands' | 'stock';
  /** 本机还没有数据时停在这一步，数据到位后自动继续 */
  waitForImport?: boolean;
  /** 收尾的「从教程重看」一步：按钮文案为「知道了」 */
  hint?: boolean;
}

/** 收尾步：高亮顶部「教程」，告诉用户随时可以重看引导（只在 start 段保留）。 */
const hintStep = (body: string): TourStep => ({
  id: TOUR_HINT_STEP_ID,
  title: '随时能重看引导',
  body,
  anchor: 'guide-open',
  hint: true,
});

/** 首启第 2 步要按环境二选一：有没有原生采集桥、是不是桌面壳。 */
export interface TourStartEnv {
  hasCapture: boolean;
  desktop: boolean;
}

/** 读当前环境的采集能力：安卓壳 / 桌面 Npcap 都挂 `window.RocoCapture`，网页版没有。 */
export function detectStartEnv(): TourStartEnv {
  if (typeof window === 'undefined') return { hasCapture: false, desktop: false };
  // 本文件要被 e2e 工程单独引用（只收自包含模块），所以不用 nativeCollector 里的
  // `declare global` 增强，按结构读一下就好。
  const bridge = window as unknown as { RocoCapture?: unknown; rocoDesktop?: unknown };
  return { hasCapture: Boolean(bridge.RocoCapture), desktop: Boolean(bridge.rocoDesktop) };
}

/** 首启第 2 步：有采集桥就指到采集卡里的「单次采集」；网页版没有采集桥，只讲登录 / 同步。 */
function collectStep(env: TourStartEnv): TourStep {
  if (!env.hasCapture) {
    return {
      id: 'start-collect',
      title: '网页版怎么拿到数据',
      body:
        '网页版不能采集，也没有文件导入：点身份卡的「登录」/「注册」，用同一账号登录后点「同步」→「立即同步」，' +
        '云端数据就会拉下来。想自己采，就用安卓版 / 电脑版采一次。',
      profileSection: 'data',
      anchor: 'profile-identity',
      // 网页版没有采集桥：不卡在这一步等数据，让用户继续看后面的页面
    };
  }
  if (env.desktop) {
    return {
      id: 'start-collect',
      title: '点「单次采集」',
      body:
        '到「我的」的采集卡点「单次采集」：桌面版先选抓包网卡（默认自动）；打开游戏走一遍精灵仓库、背包与蛋仓，' +
        '进度走满会自动停止、保存并导入，进度就在卡下展开，不跳页。',
      profileSection: 'data',
      selector: '[data-testid="profile-entry-collect"]',
      waitForImport: true,
    };
  }
  return {
    id: 'start-collect',
    title: '点「单次采集」',
    body:
      '到「我的」的采集卡点「单次采集」：同意 VPN 授权 → 打开游戏看一遍精灵仓库、背包与蛋仓；' +
      '进度走满会自动停止、保存并导入，进度就在卡下展开，不跳页。',
    profileSection: 'data',
    selector: '[data-testid="profile-entry-collect"]',
    waitForImport: true,
  };
}

/** 首启第 3 步（只在有采集桥时出现）：换设备 / 换手机用同一账号登录同步。 */
const syncStep: TourStep = {
  id: 'start-sync',
  title: '换设备用同一账号同步',
  body:
    '在身份卡点「登录」（已登录就点「同步」）→「立即同步」把云端快照拉下来；' +
    '角色 chips 会列在本机已有的角色。不用再传抓包文件或备份。',
  profileSection: 'data',
  anchor: 'profile-identity',
};

/**
 * 首启主线（v7 任务线：采集 → 登录同步 → 看缺口）：
 * 有采集桥 7 步（6 步内容 + 收尾），网页版 6 步（没有采集这一步，登录同步合并进第 2 步）。
 * `TOUR_SEGMENTS.start` 用本机环境渲染一份并缓存，App 仍然只取 `TOUR_SEGMENTS[segment]`。
 */
export function startStepsFor(env: TourStartEnv): TourStep[] {
  const steps: TourStep[] = [
    {
      id: 'start-profile',
      title: '先让数据进来',
      body:
        '这个工具的一切都按你采集 / 同步进来的数据算，没有数据等于全空。先到「我的」：' +
        '最上面是身份卡，下面是蛋仓 / 积分 / 货架 / 订单四个入口，最下面是设置。',
      // 顶部页签是动态渲染的（data-tour={`tab-${id}`}），框整条导航比框单个页签稳
      anchor: 'tab-nav',
    },
    collectStep(env),
  ];
  if (env.hasCapture) steps.push(syncStep);
  steps.push(
    {
      id: 'start-gap',
      title: '这就是你的缺口',
      body: '我们跳到「看板」：这块「种公全收集」和右边「母本全收集」就是你的缺口；上面的「追满分 / 追双牌」决定怎么算达标。',
      page: 'dashboard',
      selector: '[data-testid="progress-card-action-stud"]',
    },
    {
      id: 'start-fix',
      title: '点开一张卡看「怎么补」',
      body: '点开任意一张配窝卡 →「怎么补」：本号直配、跨号传蛋、加入计划。',
      anchor: 'dashboard-nest',
    },
    {
      id: 'start-egg',
      title: '你孵的蛋在这儿',
      body: '我们跳到「家园」：右上角「蛋仓」要登录后才看得到；自产 / 绿窝会打标，点开能标注和挂出。',
      page: 'home',
      homeView: 'nests',
      selector: '[data-testid="home-egg-stock"]',
    },
    hintStep(
      '点顶部「教程」能重看当前页的引导；想从头再走一遍，到「我的」最下面的设置点「新手引导 · 重看一遍」。',
    ),
  );
  return steps;
}

/** 首启按环境缓存一份：同一环境里 `TOUR_SEGMENTS.start` 始终是同一个数组。 */
let cachedStart: { key: string; steps: TourStep[] } | null = null;

function cachedStartSteps(): TourStep[] {
  const env = detectStartEnv();
  const key = `${env.hasCapture}:${env.desktop}`;
  if (!cachedStart || cachedStart.key !== key) cachedStart = { key, steps: startStepsFor(env) };
  return cachedStart.steps;
}

/**
 * 分段步骤。
 * - `start` 只保证「第一次完整导一次数据 + 知道缺口和蛋仓在哪」；
 * - 页内分段讲这一页的进阶用法（目标模式、覆盖矩阵、蛋仓细节、换蛋流程…）。
 */
export const TOUR_SEGMENTS: Record<TourSegment, TourStep[]> = {
  get start() {
    return cachedStartSteps();
  },
  dashboard: [
    {
      id: 'dashboard-target',
      title: '先定你的目标',
      body: '追满分看声音 ±100，追双牌看声音奖牌；四档组合决定种公覆盖和配窝怎么算。右上角账号可多选，只看某几个号。',
      page: 'dashboard',
      anchor: 'dashboard-target',
    },
    {
      id: 'dashboard-transfer',
      title: '跨号传蛋',
      body: '多号时这里会列出「跨号传蛋」：窝记在出蛋号，记得去那个号勾占窝。',
      selector: '[data-testid="transfer-task-list"]',
      skipWhenMissing: true,
    },
  ],
  collection: [
    {
      id: 'collection-kinds',
      title: '收集页三个视图',
      body: '精灵背包（现有的）/ 母本（还缺哪些蛋）/ 种公（覆盖度）。',
      collection: { kind: 'mothers', status: 'missing' },
      anchor: 'collection-kinds',
    },
    {
      id: 'collection-mothers',
      title: '母本三种状态',
      body: '未收集（含「其他号可补」）/ 收集中（计划·进度）/ 已收集；点未收集的卡进「怎么补」。',
      collection: { kind: 'mothers', status: 'missing' },
      anchor: 'collection-mothers',
    },
    {
      id: 'collection-studs',
      title: '覆盖矩阵怎么读',
      body: '绿 = 这个蛋组已有达标种公，点一行展开看缺哪只。',
      collection: { kind: 'studs', view: 'coverage' },
      anchor: 'collection-studs',
    },
  ],
  nearby: [
    {
      id: 'nearby-status',
      title: '附近在哪',
      body: '在「我的 · 附近精灵」或底部「附近」：顶部筛选 全部/稀有/需求/目标，可切地图或列表。',
      page: 'nearby',
      selector: '[data-testid="nearby-status"]',
    },
    {
      id: 'nearby-radar',
      title: '雷达怎么读',
      body: '圆点 = 精灵，越靠外越远；橙 / 紫 / 粉是稀有，红圈是可主动提醒。普通精灵离开视野即清理，高价值保留 10 分钟。',
      page: 'nearby',
      anchor: 'nearby-radar',
      skipWhenMissing: true,
    },
  ],
  groups: [
    {
      id: 'group-hub',
      title: '换蛋页的五个入口',
      body:
        '计划收集 / 集市 / 蛋仓 / 货架 / 订单 都在这一行：' +
        '集市是买卖现蛋的地方，蛋仓按账号同步本机采集到的蛋，货架是你在卖的，订单是买卖记录。',
      page: 'groups',
      selector: '[data-testid="egg-hub-nav"]',
      skipWhenMissing: true,
    },
    {
      id: 'group-plaza',
      title: '集市在哪',
      body: '切「集市」看挂出的蛋：同物种合成一张 ×N 卡，点开看价格和卖家，再点「买」。',
      page: 'groups',
      anchor: 'egg-hub-market-tab',
      skipWhenMissing: true,
    },
    {
      id: 'group-trade',
      title: '签到与积分',
      body: '集市顶部是可用 / 结算中；每天点「签到 +50」，买蛋先记结算中，卖家交付后确认才归卖家。',
      page: 'groups',
      anchor: 'market-balance',
      skipWhenMissing: true,
    },
  ],
  home: [
    {
      id: 'home-tabs',
      title: '家园分三块',
      body: '家园现状（窝和实际配对）/ 接单上窝（接的单上哪个窝）/ 我的蛋仓（手上的蛋）。',
      page: 'home',
      homeView: 'nests',
      anchor: 'home-tabs',
    },
    {
      id: 'home-pairs',
      title: '配窝卡',
      body: '每对父母、窝位、预计能出几只；卡底三格是个体三维，没采到会显「—」。',
      page: 'home',
      homeView: 'nests',
      selector: '[data-testid="home-pair-cards"]',
      skipWhenMissing: true,
    },
    {
      id: 'home-stock-character',
      title: '蛋仓先选角色',
      body: '一次只看一个角色：下拉里带每个号的蛋数，没有「全部角色」；主号没蛋也停在主号，免得以为丢蛋。',
      page: 'home',
      homeView: 'stock',
      selector: '[aria-label="按游戏角色筛选"]',
      skipWhenMissing: true,
    },
    {
      id: 'home-stock-label',
      title: '标注与挂出',
      body: '点开一颗蛋 → 标注性格/体型/声音/绿窝，或「标注所有同类蛋」；「挂出」后才会进集市。五项齐全会自动挂出，你手动下架过的不会被挂回。',
      page: 'home',
      homeView: 'stock',
      selector: '[data-testid="egg-stock-grid"]',
      skipWhenMissing: true,
    },
  ],
  // 2026-11-29 v7：「我的」首屏按 Phase 1.5 改版重写（身份卡 / 采集卡就地展开 / 持续采集 /
  // 悬浮窗跟随模式 / 设置四行）；旧的「本机采集」「私有同步」两张卡已从页面移除。
  profile: [
    {
      id: 'profile-identity',
      title: '身份卡：先看登录态',
      body:
        '最上面是身份卡：未登录点「注册」「登录」；已登录点「同步」→「立即同步」拉云端，或「切换账号」。' +
        '下面一行是角色 chips，点开能备注、删除、手动添加。',
      profileSection: 'data',
      anchor: 'profile-identity',
    },
    {
      id: 'profile-collect',
      title: '单次采集就地看进度',
      body:
        '采集卡上点「单次采集」：进度面板就在卡下展开，角色 / 背包 / 蛋仓三项检查都看得到；' +
        '走满自动停止、保存并导入，不跳页。',
      profileSection: 'data',
      anchor: 'profile-collect-card',
    },
    {
      id: 'profile-live',
      title: '持续采集：卡下实时面板',
      body:
        '「持续采集」也在卡下展开实时面板：当前模式、已采大小、三项检查；点「停止并保存」结束。' +
        '跑图和战斗采的内容不同，面板跟着你选的模式走。',
      profileSection: 'data',
      anchor: 'profile-collect-live',
    },
    {
      id: 'profile-overlay',
      title: '悬浮窗跟着模式走',
      body:
        '「战斗 / 跑图」也决定悬浮窗显示什么：战斗时只显示战斗卡；跑图时显示附近列表和小地图。',
      profileSection: 'data',
      anchor: 'profile-nearby-card',
    },
    {
      id: 'profile-settings',
      title: '设置在这四行',
      body:
        '最下面是设置：新手引导（重看一遍）、导出 / 数据来源、使用统计、清空本机数据。',
      profileSection: 'data',
      anchor: 'profile-settings-list',
    },
  ],
};

/** 分段顺序（首启主线在最前）；e2e 也按它预置「全部已读」。 */
export const TOUR_SEGMENT_ORDER: TourSegment[] = [
  'start',
  'dashboard',
  'collection',
  'nearby',
  'groups',
  'home',
  'profile',
];

/** 页签 → 分段（两边的 id 故意保持一致，重播当前页时直接取）。 */
export function segmentOfPage(page: TourPage): TourSegment {
  return page;
}

function readSeen(segment: TourSegment): string | null {
  if (typeof window === 'undefined') return null;
  // 经共享层读取：测试站与正式站各自一个 origin，切服后不该重弹教程
  return readShared(TOUR_SEEN_PREFIX + segment);
}

function writeSeen(segment: TourSegment): void {
  if (typeof window === 'undefined') return;
  writeShared(TOUR_SEEN_PREFIX + segment, TOUR_VERSION);
}

/** 这一段是否还没看过（版本号变了也算没看过）。 */
export function segmentPending(segment: TourSegment): boolean {
  return readSeen(segment) !== TOUR_VERSION;
}

export function markSegmentSeen(segment: TourSegment): void {
  writeSeen(segment);
}

/** 把本环境已有的「已读」同步进壳，切服后不再重弹（首次装新版时调用一次即可）。 */
export function syncTourSeen(): void {
  for (const segment of TOUR_SEGMENT_ORDER) syncShared(TOUR_SEEN_PREFIX + segment);
}

/** 首启主线是否还没走（只有它会在打开应用时自动弹）。 */
export function startTourPending(): boolean {
  return segmentPending('start');
}

/**
 * 测试版不自动弹新手引导（2026-11-09 用户口径：故意设计，别改）。
 *
 * `test.` / `internal.` 子域是给自己验收用的，每个页签都弹一次很打断；
 * 只关自动弹，顶部「教程」入口保留，仍可手动重播。正式域名与本地开发不受影响。
 */
export function tourSuppressed(hostname?: string): boolean {
  // 离线自持包没有新手引导：首启自动弹、切页自动弹一律关（顶栏「教程」按钮也不渲染）。
  if (isEavonOffline()) return true;
  const host = hostname ?? (typeof window === 'undefined' ? '' : window.location.hostname);
  return host.startsWith('test.') || host.startsWith('internal.');
}

/** 是否还有任一分段待看（更新弹窗据此让路，避免两层浮层叠加）。 */
export function anyTourPending(): boolean {
  return TOUR_SEGMENT_ORDER.some(segmentPending);
}

/**
 * 老用户迁移（2026-11-01 拍板：重弹一次新的首启主线）。
 *
 * 旧键 `roco.tourSeen` 有值 = 看过旧版固定 15 步：这些用户已熟悉各页，
 * 分页引导不再自动打扰（标为已看），只把新的首启主线再弹一次。
 */
export function migrateLegacyTourSeen(): void {
  if (typeof window === 'undefined') return;
  let legacy: string | null = null;
  try {
    legacy = window.localStorage.getItem(LEGACY_TOUR_SEEN_KEY);
  } catch {
    return;
  }
  if (legacy === null) return;
  for (const segment of TOUR_SEGMENT_ORDER) {
    if (segment === 'start') continue;
    if (readSeen(segment) === null) writeSeen(segment);
  }
}
