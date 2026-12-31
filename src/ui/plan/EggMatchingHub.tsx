import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { track } from '../../api/analytics';
import type { SpeciesEntry } from '../../domain/types';
import type { AccountSnapshot } from '../../domain/parseBackup';
import { groupSpeciesFamilies } from '../../domain/speciesFamily';
import { isBreedableGroup } from '../../domain/eggs';
import { speciesDisplayName } from '../../domain/speciesName';
import { emptyEggWorkflow } from '../../shared/eggWorkflow';
import { PetAvatar } from '../PetAvatar';
import { ModalSurface } from '../primitives/ModalSurface';
import { BlessingPane } from '../blessing/BlessingPane';
import { EmptyState } from '../EmptyState';
import { Button } from '../primitives/Button';
import { SearchField } from '../primitives/SearchField';
import { EggDemandCard } from './EggDemandCard';
import { EggDemandEditor } from './EggDemandEditor';
import { useEggMatching } from './useEggMatching';
import { EggMedals } from './EggStockPanel';
import { EggStoreScreen } from './EggStockView';
import { useEggStockSync } from './useEggStockSync';
import { useLandscape } from '../useWideLandscape';
import { MarketPane } from '../market/MarketPane';
import { countOnShelf, pricedEggIdsOf } from '../market/tradable';
import { marketStore } from '../market/marketStore';
import { useServerMarket } from '../market/serverMarketStore';
import { eggCharactersOf } from './eggCharacter';
import { applyEggStoreOverlay, eggStoreOverlayKey, readEggStoreOverlay, subscribeEggStoreOverlay } from './eggStoreOverlay';
import { deriveEggStoreState, eggStockCountOf, stockEggsOf } from './eggStoreView';
import { RailLayout, RailAside, RailNav, RailNavItem, useRailCollapsed } from '../primitives/RailLayout';
import { useSlidingHighlight } from '../primitives/useSlidingHighlight';
import { setMarketIntent } from '../market/marketIntent';
import { countDemandListings, demandToMarketIntent } from '../market/marketDemandMatch';
import { useDemandAlerts } from '../market/demandAlertStore';
import { takeDemandDraftIntent } from '../market/demandDraftIntent';
import { useFirstScreenStagger } from '../primitives/useStagger';

/** 换蛋页右侧筛选列是否收起（2026-11-22 规范：按设备记，收起后主区变宽）。 */
const SWAP_RAIL_KEY = 'roco.swapRailCollapsed';
/** 换蛋蛋仓右侧账号/角色选择缓存（2026-12-19）：JSON map，按登录账号 me 隔离。 */
export const STOCK_CHARACTER_CACHE_KEY = 'roco.eggStockCharacter';

function readStockCharacterCache(): Record<string, string> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(STOCK_CHARACTER_CACHE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const entries = Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[0] === 'string' && typeof entry[1] === 'string' && entry[1] !== '');
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
}

function readStockCharacter(me: string): string {
  return readStockCharacterCache()[me] ?? '';
}

function writeStockCharacter(me: string, character: string): void {
  if (!me || !character) return;
  try {
    if (typeof window === 'undefined') return;
    const cache = readStockCharacterCache();
    if (cache[me] === character) return;
    cache[me] = character;
    window.localStorage.setItem(STOCK_CHARACTER_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // 隐私模式 / 配额不足：缓存失败不影响当前页面选择。
  }
}

export interface EggMatchingHubProps {
  groupId: string;
  viewerAccountId: string;
  species: readonly SpeciesEntry[];
  snapshots?: readonly AccountSnapshot[];
  onGoPlan?: () => void;
  /** 「我的」页的蛋仓入口直达到这里（2026-11-25 U2）：请求一次 → 打开蛋仓屏 */
  openStock?: boolean;
  /** 打开后回报上层，避免用户返回后又被弹回蛋仓 */
  onStockOpened?: () => void;
  /**
   * 蛋仓屏「返回」去哪（2026-11-25 U3）：**不传 = 回换蛋页**（本页内的现有行为）；
   * 传了就把去向交给调用方——例如从「我的 → 蛋仓」进来时回「我的」，而不是掉回换蛋页。
   */
  onStockBack?: () => void;
  /** 蛋仓屏返回的文案（横屏右侧标题栏用）；默认「返回换蛋」，从别处进来时按来源给，如「返回我的」 */
  stockBackLabel?: string;
  /** 「我的」页的货架 / 订单入口直达：打开集市并落到对应二级视图（2026-12-07）。 */
  marketView?: import('../navigation').MarketView | null;
  /** 2026-12-23 M3：缺口/配窝卡片「发布想收」→ 打开计划收集的新需求编辑器。 */
  openPlanDraft?: boolean;
  onPlanOpened?: () => void;
  /** 2026-12-31：首页「精灵赐福」快捷入口直达换蛋 → 赐福。 */
  openBlessing?: boolean;
  onBlessingOpened?: () => void;
}

const empty = 'rounded-xl border border-dashed border-line bg-surface-sunken px-3 py-6 text-center text-xs text-ink-muted';

/**
 * 换蛋页内容（计划收集 / 集市 / 蛋仓 / 货架 / 订单）。
 *
 * 2026-12-08 S35 小组下线：
 * - 删除「组内广场」的最后一层形态——点开别人的需求、看他的需求、发起换蛋、换蛋记录（组内认领）；
 * - 删除「组内现蛋 / 组内能帮我孵 / 组内产线同步」等按成员撮合的块与写接口；
 * - 保留**自己**的计划收集（列表 / 调整 / 撤回）、集市、蛋仓、货架、订单。
 */
export function EggMatchingHub({
  groupId,
  viewerAccountId: me,
  species,
  snapshots = [],
  onGoPlan,
  openStock = false,
  marketView = null,
  openPlanDraft = false,
  onPlanOpened,
  openBlessing = false,
  onBlessingOpened,
  onStockOpened,
  onStockBack,
  stockBackLabel,
}: EggMatchingHubProps) {
  const api = useEggMatching(groupId, me);
  const state = api.data?.state ?? emptyEggWorkflow();
  // 横屏三栏：需求卡在左、搜索与条件收进右侧可折叠栏、最右纵向标题栏（2026-11-22 规范）
  const landscape = useLandscape();
  const swapRail = useRailCollapsed(SWAP_RAIL_KEY);
  // 从「我的」的货架 / 订单入口进来时直接落在集市（2026-12-07）
  const [tab, setTab] = useState<'mine' | 'market' | 'blessing'>(marketView ? 'market' : 'mine');
  const [marketTab, setMarketTab] = useState<'browse' | 'mine' | 'orders'>(marketView ?? 'browse');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<'stock' | null>(null);
  const currentSubview: 'plan' | 'market' | 'stock' | 'shelf' | 'orders' | 'blessing' = page === 'stock'
    ? 'stock'
    : tab === 'blessing'
      ? 'blessing'
      : tab === 'market'
        ? marketTab === 'mine'
          ? 'shelf'
          : marketTab === 'orders'
            ? 'orders'
            : 'market'
        : 'plan';
  const reportedSubviewRef = useRef<typeof currentSubview | null>(
    currentSubview === 'plan' ? 'plan' : null,
  );
  useEffect(() => {
    if (reportedSubviewRef.current === currentSubview) return;
    reportedSubviewRef.current = currentSubview;
    track('subview_open', { tab: 'groups', view: currentSubview });
  }, [currentSubview]);
  /** 2026-12-09 恢复计划收集三段筛选：全部 / 计划中 / 已完成 */
  const [planStatus, setPlanStatus] = useState<'all' | 'progress' | 'done'>('all');
  /** 换蛋页计划收集：只给首屏卡片 stagger；切三段筛选时重播当前首屏，滚动加载 / 搜索不重播 */
  const planStaggerRef = useFirstScreenStagger<HTMLDivElement>(
    `${page ?? 'plan'}|${tab}|${marketTab}|${planStatus}`,
  );
  const doneStaggerRef = useFirstScreenStagger<HTMLDivElement>(
    `done|${page ?? 'plan'}|${tab}|${marketTab}|${planStatus}`,
  );
  /**
   * 2026-12-10 用户口径「保持外观，只加动画」：选中底色由滑块滑过去，按钮外观一字不改。
   * 用 state 存元素（不是 ref）：state 变化会再提交一次，`useLayoutEffect` 才能量到真实尺寸；
   * 选中按钮卸载时 React 会把 ref 传 null，正好把 state 置空。
   */
  const [planStatusEl, setPlanStatusEl] = useState<HTMLButtonElement | null>(null);
  const planStatusBox = useSlidingHighlight(planStatusEl);
  const [focusEggId, setFocusEggId] = useState<string | null>(null);
  // focusEggId 只消费一次：蛋仓挂载拿到 initialSelectedId 后立即清空，切页/重进不再自动弹。
  useEffect(() => {
    if (page === 'stock' && focusEggId) setFocusEggId(null);
  }, [page, focusEggId]);
  const [overlayRevision, setOverlayRevision] = useState(0);
  useEffect(() => subscribeEggStoreOverlay(() => setOverlayRevision((value) => value + 1)), []);
  /** 角色选择按账号隔离并持久化：刷新/切顶级页签后从缓存恢复，换登录账号 me 读各自缓存（2026-12-19）。 */
  const [stockCharacter, setStockCharacter] = useState<{ me: string; key: string }>(() => ({
    me,
    key: readStockCharacter(me),
  }));
  const stockCharacterRef = useRef(stockCharacter);
  stockCharacterRef.current = stockCharacter;
  const previousStockMeRef = useRef(me);
  useEffect(() => {
    if (previousStockMeRef.current === me) return;
    previousStockMeRef.current = me;
    const cached = readStockCharacter(me);
    setStockCharacter((current) => (current.me === me ? current : { me, key: cached }));
  }, [me]);
  // me 刚变化的同一帧直接读目标 me 的缓存，避免先闪回第一个角色。
  const stockCharacterKey = stockCharacter.me === me ? stockCharacter.key : readStockCharacter(me);
  const handleStockCharacterChange = useCallback((character: string, characters?: readonly { key: string }[]) => {
    if (!character || (characters && !characters.some((item) => item.key === character))) return;
    const current = stockCharacterRef.current;
    const previousKey = current.me === me ? current.key : readStockCharacter(me);
    setStockCharacter((state) => (
      state.me === me && state.key === character ? state : { me, key: character }
    ));
    // 首次无缓存挂载时只同步内部状态，不把默认首个角色写成用户选择；已有有效选择才落缓存。
    if (previousKey) writeStockCharacter(me, character);
  }, [me]);
  /** 「我的」页蛋仓入口的直达请求：打开一次就回报，避免返回后被弹回来（2026-11-25 U2） */
  const stockOpenedRef = useRef(onStockOpened);
  stockOpenedRef.current = onStockOpened;
  useEffect(() => {
    if (!openStock) return;
    setPage('stock');
    stockOpenedRef.current?.();
  }, [openStock]);
  const blessingOpenedRef = useRef(onBlessingOpened);
  blessingOpenedRef.current = onBlessingOpened;
  useEffect(() => {
    if (!openBlessing) return;
    setPage(null);
    setTab('blessing');
    blessingOpenedRef.current?.();
  }, [openBlessing]);
  // 同一页内再点「货架 / 订单」时（marketView 变化）也要切回集市。
  useEffect(() => {
    if (!marketView) return;
    setTab('market');
    setMarketTab(marketView);
  }, [marketView]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [withdraw, setWithdraw] = useState(false);
  const [draftSeed, setDraftSeed] = useState<{ eggGameId: number | null; nonce: number } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  /** 2026-12-23 M3：「发布想收」从缺口卡片进来：消费一次性物种意图，开现有需求编辑器（不改已有需求）。 */
  const planOpenedRef = useRef(onPlanOpened);
  planOpenedRef.current = onPlanOpened;
  useEffect(() => {
    if (!openPlanDraft) return;
    const intent = takeDemandDraftIntent();
    setPage(null);
    setTab('mine');
    setMarketTab('browse');
    setQuery('');
    setDetailId(null);
    setDraftSeed({ eggGameId: intent?.eggGameId ?? null, nonce: Date.now() });
    planOpenedRef.current?.();
  }, [openPlanDraft]);
  const name = (id: number) => species.find((s) => s.gameId === id)?.name ?? '未收录精灵';
  const act = async (action: unknown) => {
    setError('');
    try {
      await api.mutate(action);
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
      throw e;
    }
  };
  const run = (action: unknown, done?: () => void) => {
    void act(action).then(done).catch(() => {});
  };

  // 蛋仓同步（2026-11-22 与家园页共用）：本机采集 → 服务器水印增量推送。
  const stock = useEggStockSync({ api, groupId, me, snapshots });

  const demand = state.demands.find((d) => d.id === detailId);
  const mine = demand?.demanderAccountId === me;
  const market = marketStore.use();
  /**
   * 蛋仓徽标 = 蛋仓总颗数（2026-12-08 口径更正）。
   *
   * 必须和蛋仓页同一份数据源：服务端状态 → 本机快照 → 本地叠加层，再取页面默认角色。
   * 不再数「待标注」；待标注只是蛋仓页内部的提示。
   */
  const stockState = useMemo(() => {
    const derived = deriveEggStoreState(state, snapshots, me).state;
    return applyEggStoreOverlay(derived, readEggStoreOverlay(eggStoreOverlayKey(groupId, me)));
  }, [state, snapshots, me, groupId, overlayRevision]);
  const stockCharacters = useMemo(
    () => eggCharactersOf(stockEggsOf(stockState, me), snapshots),
    [stockState, snapshots, me],
  );
  const effectiveStockCharacterKey = stockCharacters.some((character) => character.key === stockCharacterKey)
    ? stockCharacterKey
    : stockCharacters[0]?.key || '';
  const eggStockCount = useMemo(
    () => eggStockCountOf(stockState, me, effectiveStockCharacterKey),
    [stockState, me, effectiveStockCharacterKey],
  );
  // 货架 / 订单与服务端同一份快照；未就绪时退回本地演示口径。
  const serverMarket = useServerMarket(me);
  const serverReady = serverMarket.loaded && serverMarket.status === 'ready';
  /** 服务端真实 listing/订单的蛋 key；蛋仓卡以它为准，避免本地自动挂出造成假「已上架」。 */
  const serverListedEggIds = useMemo(
    () => serverReady
      ? new Set(serverMarket.listings.map((listing) => listing.eggKey))
      : undefined,
    [serverReady, serverMarket.listings],
  );
  /** 已上架 + 未结单 / 已完成订单的蛋：不再属于蛋仓。 */
  const serverHiddenEggIds = useMemo(
    () => serverReady
      ? new Set([
        ...serverMarket.listings.map((listing) => listing.eggKey),
        ...serverMarket.orders
          .filter((order) => order.status !== 'cancelled')
          .flatMap((order) => order.eggKey ? [order.eggKey] : []),
      ])
      : undefined,
    [serverReady, serverMarket.listings, serverMarket.orders],
  );
  const shelfCount = useMemo(() => {
    if (serverReady) {
      return serverMarket.listings.filter((listing) =>
        listing.accountId === me && listing.status === 'active').length;
    }
    return countOnShelf(stockState.eggs, pricedEggIdsOf(market.prices), me);
  }, [serverReady, serverMarket.listings, stockState.eggs, market.prices, me]);
  const orderCount = serverReady
    ? serverMarket.orders.filter((order) =>
      (order.sellerAccountId === me && order.status === 'settling') ||
      (order.buyerAccountId === me && (order.status === 'settling' || order.status === 'shipped'))).length
    : market.orders.filter(
      (order) =>
        order.buyerAccountId === me &&
        (order.status === 'placed' || order.status === 'delivered'),
    ).length;
  /** 计划收集：只列自己发的需求（2026-12-06 组内广场已换成集市）。 */
  const visible = useMemo(
    () =>
      state.demands.filter(
        (d) =>
          d.demanderAccountId === me &&
          d.status === 'open' &&
          (!query || name(d.eggGameId).includes(query)),
      ),
    [state.demands, me, query],
  );
  const completed = state.demands.filter((d) => d.demanderAccountId === me && d.status === 'fulfilled');
  /**
   * 计划收集 open 需求卡的「集市匹配」计数（T-20261223-01 · AC-05）：
   * 只读同一份 serverMarket.listings 快照，服务端未就绪时不猜数字。
   */
  const demandMatchCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!serverReady) return counts;
    for (const d of visible) counts.set(d.id, countDemandListings(serverMarket.listings, d, me));
    return counts;
  }, [serverReady, serverMarket.listings, visible, me]);
  /** 2026-12-23 M3：到货/降价提醒（只发请求、有登录令牌时才读；未登录/测试默认空）。 */
  const demandAlertsState = useDemandAlerts(me);
  const demandAlerts = demandAlertsState.alerts;
  /** 新建需求时的物种选择器（与现有 name() 同口径：base species gameId；附带同家族搜索词）。 */
  const demandSpeciesOptions = useMemo(() => {
    const baseEntries: SpeciesEntry[] = [];
    const seen = new Set<number>();
    for (const entry of species) {
      if (entry.eggGameId !== entry.gameId || !entry.eggGroups.some(isBreedableGroup)) continue;
      if (seen.has(entry.gameId)) continue;
      seen.add(entry.gameId);
      baseEntries.push(entry);
    }
    const familyTerms = new Map<string, Set<string>>();
    for (const family of groupSpeciesFamilies([...species])) {
      const tokens = new Set<string>();
      for (const member of family) {
        if (member.name) tokens.add(member.name);
        const display = speciesDisplayName(member, member.name);
        if (display) tokens.add(display);
        if (member.officialName) tokens.add(member.officialName);
        if (member.form) tokens.add(member.form);
        if (member.number) tokens.add(member.number);
      }
      for (const member of family) familyTerms.set(member.key, tokens);
    }
    const byGameId = new Map<number, SpeciesEntry[]>();
    for (const entry of species) {
      const list = byGameId.get(entry.gameId) ?? [];
      list.push(entry);
      byGameId.set(entry.gameId, list);
    }
    return baseEntries.map((entry) => {
      const aliases = new Set<string>();
      const family = familyTerms.get(entry.key);
      if (family) for (const token of family) aliases.add(token);
      for (const member of byGameId.get(entry.gameId) ?? []) {
        if (member.name) aliases.add(member.name);
        const display = speciesDisplayName(member, member.name);
        if (display) aliases.add(display);
        if (member.officialName) aliases.add(member.officialName);
        if (member.form) aliases.add(member.form);
        if (member.number) aliases.add(member.number);
      }
      for (const other of species) {
        if (other.eggGameId === entry.gameId && other.gameId !== entry.gameId) {
          if (other.name) aliases.add(other.name);
          const display = speciesDisplayName(other, other.name);
          if (display) aliases.add(display);
          if (other.officialName) aliases.add(other.officialName);
          if (other.form) aliases.add(other.form);
          if (other.number) aliases.add(other.number);
        }
      }
      aliases.delete(entry.name);
      return {
        gameId: entry.gameId,
        name: entry.name,
        ...(entry.number ? { number: entry.number } : {}),
        searchTerms: [...aliases],
      };
    });
  }, [species]);

  // 2026-12-06 入口改版：原来的「组内广场」位置直接换成「集市」，不再有第三个 tab。
  const openMarket = (view: 'browse' | 'mine' | 'orders') => {
    setTab('market');
    setMarketTab(view);
    setQuery('');
  };
  /** 点需求卡上的匹配摘要：写入一次性筛选意图（replace 保证集合与卡上计数同口径）再跳集市。 */
  const openDemandMatch = (d: (typeof state.demands)[number]) => {
    setMarketIntent(demandToMarketIntent(d));
    setDetailId(null);
    setPage(null);
    openMarket('browse');
  };
  const demandMatchSummary = (d: (typeof state.demands)[number]) => {
    const count = demandMatchCounts.get(d.id) ?? 0;
    const label = !serverReady
      ? '正在读取集市…'
      : count > 0
        ? `集市有 ${count} 只符合你的条件`
        : '暂时没有符合的在售';
    return (
      <button
        type="button"
        data-testid={`demand-match-${d.id}`}
        disabled={!serverReady}
        onClick={() => {
          if (serverReady) openDemandMatch(d);
        }}
        style={{ marginTop: 'calc(4px + 121px * (var(--demand-scale, 1) - 1))' }}
        className={
          'flex min-h-[30px] w-full items-center justify-center rounded-lg border px-1 py-0.5 text-center text-[10px] leading-[13px] ' +
          (serverReady && count > 0
            ? 'border-accent-line bg-accent-soft font-medium text-accent-strong'
            : 'border-line bg-surface text-ink-soft')
        }
      >
        {label}
      </button>
    );
  };
  /**
   * 带计数的入口（2026-12-08 口径更正，以用户 07:5x 口述为准）：
   * - 标签与计数**同一行**（朋友版是上下两行）；
   * - 不再带小 `›`（蛋仓 / 货架 / 订单 三个后面的箭头全部去掉）。
   */
  const navEntry = (label: string, count: number, onClick: () => void, testId: string, active: boolean, last = false) => (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className={
        'relative z-10 flex min-h-[38px] items-center justify-center gap-0.5 whitespace-nowrap px-0.5 ' +
        (last ? '' : 'border-r border-slate-200 ') +
        (active ? 'font-semibold text-emerald-700' : 'text-slate-600')
      }
    >
      <span>{label}</span>
      <b className="font-semibold tabular-nums text-emerald-700">{count}</b>
    </button>
  );
  // 2026-12-18 SWAP2：五个入口合并进同一个 RailNav（用户确认「五个同级」）。
  // 2026-12-28：末尾加第 6 个入口「赐福」（云端云端清单：可赐福精灵发布 / 筛选 / 手动改性格）。
  // 顺序与 activeIndex（0~5）/竖屏 navRow 一致：计划收集 ｜ 集市 ｜ 蛋仓 ｜ 货架 ｜ 订单 ｜ 赐福。
  const railContent = (
    <div data-testid="egg-hub-entries">
      <RailNav label="换蛋入口">
        {(['mine', 'market'] as const).map((t) => (
          <RailNavItem
            key={t}
            active={t === 'market' ? !page && tab === 'market' && marketTab === 'browse' : !page && tab === t}
            title={t === 'mine' ? '计划收集' : '集市'}
            testId={`egg-hub-tab-${t}`}
            onClick={() => {
              setPage(null);
              if (t === 'market') openMarket('browse');
              else {
                setTab('mine');
                setQuery('');
              }
            }}
          >
            {t === 'mine' ? '计划收集' : '集市'}
          </RailNavItem>
        ))}
        <RailNavItem
          active={page === 'stock'}
          title={`蛋仓 ${eggStockCount}`}
          testId="egg-hub-entry-stock"
          onClick={() => setPage('stock')}
        >
          蛋仓
          <b className="rail-nav-count">{eggStockCount}</b>
        </RailNavItem>
        <RailNavItem
          active={tab === 'market' && !page && marketTab === 'mine'}
          title={`货架 ${shelfCount}`}
          testId="egg-hub-entry-shelf"
          onClick={() => {
            setPage(null);
            openMarket('mine');
          }}
        >
          货架
          <b className="rail-nav-count">{shelfCount}</b>
        </RailNavItem>
        <RailNavItem
          active={tab === 'market' && !page && marketTab === 'orders'}
          title={`订单 ${orderCount}`}
          testId="egg-hub-entry-orders"
          onClick={() => {
            setPage(null);
            openMarket('orders');
          }}
        >
          订单
          <b className="rail-nav-count">{orderCount}</b>
        </RailNavItem>
        <RailNavItem
          active={!page && tab === 'blessing'}
          title="精灵赐福"
          testId="egg-hub-tab-blessing"
          onClick={() => {
            setPage(null);
            setTab('blessing');
            setQuery('');
          }}
        >
          赐福
        </RailNavItem>
      </RailNav>
    </div>
  );
  const searchField = (
    <SearchField
      label="搜索需求"
      value={query}
      onValueChange={setQuery}
      placeholder="搜索精灵名"
      className="text-left [&_input]:text-left"
    />
  );
  // 2026-12-08 用户标注（425 宽）：入口合并为一行；2026-12-28 追加第 6 个「赐福」。
  // 标签口径：计划收集 ｜ 集市 ｜ 蛋仓 ｜ 货架 ｜ 订单 ｜ 赐福
  /** 2026-12-10：选中底色改由滑块提供，这里只算滑块该停在第几格（0~5）。 */
  const activeIndex = page === 'stock'
    ? 2
    : tab === 'blessing'
      ? 5
      : tab === 'market' && !page
        ? marketTab === 'mine'
          ? 3
          : marketTab === 'orders'
            ? 4
            : 1
        : 0;
  const navRow = (
    <div className="relative grid min-w-0 grid-cols-6 overflow-hidden rounded-lg border border-slate-200 bg-white text-[11px]" data-testid="egg-hub-nav">
      {/* 2026-12-10：选中底色滑块，随 activeIndex 平移；按钮在它上面（z-10）。 */}
      <span
        aria-hidden="true"
        data-testid="egg-hub-slider"
        className="pointer-events-none absolute inset-y-0 left-0 w-1/6 rounded-md bg-emerald-50 transition-transform duration-200 ease-out motion-reduce:transition-none"
        style={{ transform: `translateX(${activeIndex * 100}%)` }}
      />
      <button
        type="button"
        aria-pressed={tab === 'mine' && !page}
        data-testid="egg-hub-tab-mine"
        onClick={() => {
          setPage(null);
          setTab('mine');
          setQuery('');
        }}
        className={
          'relative z-10 flex min-h-[38px] items-center justify-center whitespace-nowrap border-r border-slate-200 px-0.5 ' +
          (tab === 'mine' && !page ? 'font-semibold text-emerald-700' : 'text-slate-500')
        }
      >
        计划收集
      </button>
      <button
        type="button"
        aria-pressed={tab === 'market' && !page && marketTab === 'browse'}
        data-testid="egg-hub-tab-market"
        data-tour="egg-hub-market-tab"
        onClick={() => {
          setPage(null);
          openMarket('browse');
        }}
        className={
          'relative z-10 flex min-h-[38px] items-center justify-center whitespace-nowrap border-r border-slate-200 px-0.5 ' +
          (tab === 'market' && !page && marketTab === 'browse' ? 'font-semibold text-emerald-700' : 'text-slate-500')
        }
      >
        集市
      </button>
      {navEntry('蛋仓', eggStockCount, () => setPage('stock'), 'egg-hub-entry-stock', page === 'stock')}
      {navEntry('货架', shelfCount, () => {
        setPage(null);
        openMarket('mine');
      }, 'egg-hub-entry-shelf', tab === 'market' && !page && marketTab === 'mine')}
      {navEntry('订单', orderCount, () => {
        setPage(null);
        openMarket('orders');
      }, 'egg-hub-entry-orders', tab === 'market' && !page && marketTab === 'orders')}
      <button
        type="button"
        aria-pressed={tab === 'blessing' && !page}
        data-testid="egg-hub-tab-blessing"
        onClick={() => {
          setPage(null);
          setTab('blessing');
          setQuery('');
        }}
        className={
          'relative z-10 flex min-h-[38px] items-center justify-center whitespace-nowrap px-0.5 ' +
          (tab === 'blessing' && !page ? 'font-semibold text-emerald-700' : 'text-slate-500')
        }
      >
        赐福
      </button>
    </div>
  );
  // 计划收集：搜索 + 去计划添加；集市有自己的搜索/筛选，不共用这一行。
  const planAction = (
    <div className="flex shrink-0 items-center justify-end gap-0.5">
      <Button
        variant="text"
        size="sm"
        className="-my-2 min-h-[44px] shrink-0 whitespace-nowrap"
        data-testid="egg-hub-publish-demand"
        onClick={() => setDraftSeed({ eggGameId: null, nonce: Date.now() })}
      >
        发布想收
      </Button>
      <Button
        variant="text"
        size="sm"
        className="-my-2 min-h-[44px] shrink-0 whitespace-nowrap"
        disabled={!onGoPlan}
        onClick={onGoPlan}
      >
        去计划添加
      </Button>
    </div>
  );
  /** 2026-12-23 M3：到货提醒列表（只显示当前账号自己的提醒；内容为公开挂单摘要 + 价格）。 */
  const demandAlertsNode = demandAlerts.length ? (
    <div
      data-testid="demand-alerts"
      className="rounded-xl border border-emerald-200 bg-emerald-50 p-2"
    >
      <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-800">
        <span>到货提醒</span>
        <span data-testid="demand-alert-count">{demandAlerts.length}</span>
      </div>
      <ul className="mt-1 space-y-1">
        {demandAlerts.slice(0, 5).map((alert) => {
          const current = serverMarket.listings.find((listing) => listing.id === alert.listingId);
          const active = current?.status === 'active';
          const attrs = [alert.summary.nature, alert.summary.body, alert.summary.voice]
            .filter(Boolean)
            .join(' · ');
          return (
            <li key={alert.id}>
              <button
                type="button"
                data-testid={`demand-alert-${alert.id}`}
                onClick={() => {
                  track('demand_alert_click');
                  setMarketIntent({
                    species: [String(alert.eggGameId)],
                    activeOnly: true,
                    replace: true,
                  });
                  setDetailId(null);
                  setPage(null);
                  openMarket('browse');
                }}
                className="flex w-full flex-wrap items-center gap-x-1 rounded-lg border border-emerald-200 bg-white px-1.5 py-1 text-left text-[10px] leading-4 text-emerald-900"
              >
                <strong>{alert.eggName}</strong>
                <span>{alert.listingKind === 'free' || alert.price === 0 ? '免费送' : `${alert.price} 分`}</span>
                {attrs ? <span className="text-emerald-700">{attrs}</span> : null}
                <span className="ml-auto text-emerald-600">{active ? '还在售' : '已下架或已售出'}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {demandAlerts.length > 5 ? (
        <p className="mt-1 text-[10px] text-emerald-700">仅显示最近 5 条</p>
      ) : null}
    </div>
  ) : null;
  const cardList = api.loading ? (
    <div className={empty}>正在读取…</div>
  ) : visible.length ? (
    <div
      className={`egg-demand-grid grid grid-cols-4 gap-1${visible.length <= 4 ? ' is-sparse-cards' : ''}`}
      data-stagger-grid
      ref={planStaggerRef}
    >
      {visible.map((d) => (
        <div key={d.id} className="egg-demand-slot" style={{ height: 'auto' }}>
        <EggDemandCard
          demand={d}
          name={name(d.eggGameId)}
          statusLabel={`已收 ${d.fulfilled}/${d.quantity}`}
          onOpen={(value) => {
            setDetailId(value.id);
            setError('');
          }}
        />
        {demandMatchSummary(d)}
        {d.notifyEnabled === true ? (
          <div
            data-testid={`demand-notify-${d.id}`}
            className="mt-0.5 text-center text-[10px] leading-3 text-emerald-700"
          >
            {d.budgetPoints != null
              ? `到货提醒已开 · 预算 ≤ ${d.budgetPoints} 分`
              : '到货提醒已开 · 不限预算'}
          </div>
        ) : null}
        </div>
      ))}
    </div>
  ) : (
    <EmptyState actionLabel="去计划添加" actionOnly onGoImport={onGoPlan} />
  );
  const doneCards = completed.length ? (
    <div
      className={`egg-demand-grid grid grid-cols-4 gap-1${completed.length <= 4 ? ' is-sparse-cards' : ''}`}
      data-stagger-grid
      ref={doneStaggerRef}
      data-testid="egg-hub-done-grid"
    >
      {completed.map((d) => (
        <div key={d.id} className="egg-demand-slot">
        <EggDemandCard
          demand={d}
          name={name(d.eggGameId)}
          statusLabel="已完成"
          onOpen={(value) => setDetailId(value.id)}
        />
        </div>
      ))}
    </div>
  ) : (
    <div className={empty}>还没有完成的需求</div>
  );
  /** 2026-12-12 用户标注：去掉可折叠的「已完成 · N」details，已完成卡片直接平铺。 */
  const completedList = completed.length ? doneCards : null;
  /** 2026-12-09：全部 / 计划中 / 已完成 三段筛选。2026-12-12：换成蛋仓页签同款下划线。 */
  const planStatusFilter = (
    <div className="relative flex min-w-0 items-center gap-1 border-b border-line pb-1" data-testid="egg-hub-status-filter">
      <span
        aria-hidden="true"
        data-testid="egg-hub-status-highlight"
        className="pointer-events-none absolute bottom-0 h-[2px] rounded bg-emerald-500 transition-all duration-200 ease-out motion-reduce:transition-none"
        style={{ left: planStatusBox.left, width: planStatusBox.width }}
      />
      {([
        ['all', '全部', visible.length + completed.length, 'egg-hub-status-all'],
        ['progress', '计划中', visible.length, 'egg-hub-status-progress'],
        ['done', '已完成', completed.length, 'egg-hub-status-done'],
      ] as const).map(([value, label, count, testId]) => (
        <button
          key={value}
          type="button"
          aria-pressed={planStatus === value}
          data-testid={testId}
          ref={planStatus === value ? setPlanStatusEl : undefined}
          onClick={() => setPlanStatus(value)}
          className={
            planStatus === value
              ? 'relative z-10 -my-2 min-h-[44px] shrink-0 whitespace-nowrap rounded-lg px-1.5 text-[10.5px] font-semibold text-accent-strong'
              : 'relative z-10 -my-2 min-h-[44px] shrink-0 whitespace-nowrap rounded-lg px-1.5 text-[10.5px] text-ink-muted'
          }
        >
          <span>{label}</span>
          <b className="ml-0.5 font-semibold tabular-nums">{count}</b>
        </button>
      ))}
    </div>
  );
  const planLists = (
    <>
      {planStatus === 'done' ? null : cardList}
      {planStatus === 'all' ? completedList : planStatus === 'done' ? doneCards : null}
    </>
  );
  // 竖屏仍走 navRow（一行五入口，未改动）；横屏 railContent 已是合并后的单个 RailNav，
  // 两个 RailAside（普通 / 蛋仓）共用同一份，切换时不再出现两组各自渲染的跳变。
  const rail = (
    <RailAside
      title="换蛋"
      hideTitle
      collapse={{ collapsed: swapRail.collapsed, toggle: swapRail.toggle }}
      testIds={{ aside: 'egg-hub-rail', toggle: 'egg-hub-rail-toggle' }}
    >
      {railContent}
    </RailAside>
  );
  /**
   * 换蛋页内进蛋仓：主区只留蛋卡，上方控件全部收进右侧筛选列；标题栏的
   * 「收起筛选」控制这一列。从「我的」直达且带 onStockBack 时，蛋仓仍走
   * 自己的「返回我的 / 我的蛋仓」标题栏，不叠两条。
   */
  const stockRail = (
    <RailAside
      title="换蛋"
      hideTitle
      collapse={{ collapsed: swapRail.collapsed, toggle: swapRail.toggle }}
      testIds={{ aside: 'egg-hub-rail', toggle: 'egg-hub-rail-toggle' }}
    >
      {railContent}
    </RailAside>
  );

  const stockScreen = (
    <EggStoreScreen
      key={`stock-${me}`}
      api={api}
      groupId={groupId}
      me={me}
      snapshots={snapshots}
      onRetrySync={stock.retrySync}
      onBack={onStockBack}
      backLabel={stockBackLabel ?? '返回换蛋'}
      initialCharacter={effectiveStockCharacterKey}
      initialSelectedId={focusEggId}
      listedEggIds={serverListedEggIds}
      hiddenEggIds={serverHiddenEggIds}
      onCharacterChange={handleStockCharacterChange}
      sidePanel={landscape && !onStockBack}
      sideCollapsed={swapRail.collapsed}
      hideBirthTab
    />
  );


  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="egg-matching-hub" data-tour="egg-matching-hub">
      {stock.syncError ? (
        <div role="alert" className="flex items-center justify-between rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
          <span>蛋仓同步失败：{stock.syncError}</span>
          <Button size="sm" variant="text" className="-my-2 min-h-[44px]" disabled={api.busy} onClick={stock.retrySync}>
            重试同步
          </Button>
        </div>
      ) : null}
      {api.error || error ? (
        <div role="alert" className="flex items-center justify-between rounded-lg bg-rose-50 p-2 text-xs text-rose-800">
          <span>{error || api.error}</span>
          <Button variant="text" size="sm" className="-my-2 min-h-[44px]" onClick={() => void api.refresh()}>
            重试
          </Button>
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="text-xs text-emerald-700">
          {notice}
          <button type="button" aria-label="关闭提示" onClick={() => setNotice('')} className="ml-2 min-h-7 px-2">
            ×
          </button>
        </div>
      ) : null}
      {/* 2026-12-10：导航行只渲染一次，放在所有分支外。之前它被嵌进三个分支，切页签会卸载重建，
          滑块 transition 不触发（只有集市/货架/订单有动画，计划收集/蛋仓直接跳）。 */}
      {landscape ? null : <div className="flex flex-col gap-1.5">{navRow}</div>}
      {/* 2026-12-09 用户口径：蛋仓就是 tab，任何入口进来都不再显示「‹ 返回 + 标题」 */}
      {page ? null : landscape ? (
        tab === 'blessing' ? (
          <RailLayout
            collapsed={swapRail.collapsed}
            onCollapsedChange={swapRail.toggle}
            className="egg-hub-blessing-layout"
            aside={rail}
            testIds={{ scope: 'egg-hub-scope', main: 'egg-hub-main' }}
          >
            <BlessingPane me={me} snapshots={snapshots} />
          </RailLayout>
        ) : tab === 'market' ? (
          <RailLayout
            collapsed={swapRail.collapsed}
            onCollapsedChange={swapRail.toggle}
            className="egg-hub-market-layout"
            aside={rail}
            testIds={{ scope: 'egg-hub-scope', main: 'egg-hub-main' }}
          >
            <MarketPane
              eggs={stockState.eggs}
              me={me}
              busy={api.busy}
              sideCollapsed={swapRail.collapsed}
              tab={marketTab}
              initialTab={marketTab}
              onTabChange={setMarketTab}
              shelfV4={marketTab === 'mine'}
              onGoOrders={() => openMarket('orders')}
              onGoStock={() => setPage('stock')}
              onToggleListed={async (eggId, listed) => {
                await api.mutate({ type: 'list', id: eggId, listed });
              }}
              onOpenEggDetail={(egg) => {
                setFocusEggId(egg.id);
                setPage('stock');
              }}
            />
          </RailLayout>
        ) : (
          <RailLayout
            collapsed={swapRail.collapsed}
            onCollapsedChange={swapRail.toggle}
            className="egg-hub-plan-layout"
            filters={
              <>
                {searchField}
                {planAction}
              </>
            }
            aside={rail}
            testIds={{ scope: 'egg-hub-scope', main: 'egg-hub-main', filters: 'egg-hub-filters' }}
          >
            {demandAlertsNode}
            {cardList}
            {completedList}
          </RailLayout>
        )
      ) : tab === 'blessing' ? (
        <BlessingPane me={me} snapshots={snapshots} />
      ) : tab === 'market' ? (
        <>
          <MarketPane
            eggs={stockState.eggs}
            me={me}
            busy={api.busy}
            sideCollapsed={swapRail.collapsed}
            tab={marketTab}
            initialTab={marketTab}
            onTabChange={setMarketTab}
            shelfV4={marketTab === 'mine'}
            onGoOrders={() => openMarket('orders')}
            onGoStock={() => setPage('stock')}
            onToggleListed={async (eggId, listed) => {
              await api.mutate({ type: 'list', id: eggId, listed });
            }}
            onOpenEggDetail={(egg) => {
              setFocusEggId(egg.id);
              setPage('stock');
            }}
          />
        </>
      ) : (
        <>
          {demandAlertsNode}
          {/* 2026-12-12 用户标注：全部 / 计划中 / 已完成 移到搜索框上面 */}
          {planStatusFilter}
          <div className="flex items-center gap-1.5" data-testid="egg-hub-search-row">
            <div className="min-w-0 flex-1">{searchField}</div>
            <div className="shrink-0">{planAction}</div>
          </div>
          {planLists}
        </>
      )}
      {page === 'stock' ? (
        landscape && !onStockBack ? (
          <RailLayout
            collapsed={swapRail.collapsed}
            onCollapsedChange={swapRail.toggle}
            className="egg-hub-stock-layout"
            aside={stockRail}
            testIds={{ scope: 'egg-hub-scope', main: 'egg-hub-main' }}
          >
            {stockScreen}
          </RailLayout>
        ) : stockScreen
      ) : null}
      {demand ? (
        <ModalSurface
          open
          title={mine && demand.status === 'open' ? '调整需求' : '需求详情'}
          onClose={() => setDetailId(null)}
          size="lg"
          testId="demand-detail-dialog"
          panelClassName="max-w-[calc(100vw-1.5rem)]"
        >
          <div className="flex min-w-0 flex-col gap-2.5 p-3">
            {/* 顶部紧凑通栏信息条：消灭旧版窄左栏造成的左下角大块空白 */}
            <div
              className="flex min-w-0 items-center gap-2.5 rounded-xl border border-line bg-surface-sunken px-2.5 py-2"
              data-testid="demand-detail-card"
            >
              <div className="shrink-0">
                <PetAvatar gameId={demand.eggGameId} name={name(demand.eggGameId)} size={44} />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[13px] font-semibold leading-4 text-ink-strong">
                    {name(demand.eggGameId)}
                  </span>
                  <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[10px] font-medium leading-3 text-ink-soft">
                    已收 {demand.fulfilled}/{demand.quantity}
                  </span>
                  <div className="ml-auto flex shrink-0 items-center">
                    <EggMedals body={demand.body} voice={demand.voice} />
                  </div>
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] leading-4 text-ink-soft">
                  <span className="truncate">
                    {demand.natures.join(' / ') || '不挑性格'}
                  </span>
                  <span className="text-ink-faint" aria-hidden="true">·</span>
                  <span className="min-w-0 truncate text-ink-muted" data-testid="demand-detail-notify">
                    到货提醒：
                    {demand.notifyEnabled === true
                      ? demand.budgetPoints != null
                        ? `已开启 · 预算 ≤ ${demand.budgetPoints} 分`
                        : '已开启 · 不限预算'
                      : '未开启'}
                  </span>
                </div>
              </div>
            </div>
            {mine && demand.status === 'open' ? (
              <div className="flex w-full min-w-0 flex-col" data-testid="demand-detail-edit">
                <EggDemandEditor
                  inline
                  demand={demand}
                  busy={api.busy}
                  onClose={() => setDetailId(null)}
                  onSave={async (drafts) => {
                    const incoming = drafts[0];
                    const isNew = !!incoming && incoming.id !== demand.id;
                    if (isNew && drafts.length > 1) {
                      await act({ type: 'publish-batch', demands: drafts });
                      return;
                    }
                    await act({ type: isNew ? 'publish' : 'edit', demand: incoming });
                  }}
                  leadingActions={
                    <Button
                      variant="danger"
                      size="sm"
                      className="shrink-0 whitespace-nowrap !px-1.5 !text-[11px]"
                      onClick={() => setWithdraw(true)}
                    >
                      撤回
                    </Button>
                  }
                  extraActions={
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="demand-go-market"
                      className="shrink-0 whitespace-nowrap !px-1.5 !text-[11px]"
                      onClick={() => {
                        setMarketIntent({
                          query: name(demand.eggGameId),
                          natures: demand.natures,
                          bodies: demand.body ? [demand.body] : [],
                          voices: demand.voice ? [demand.voice] : [],
                        });
                        setDetailId(null);
                        openMarket('browse');
                      }}
                    >
                      去集市筛选
                    </Button>
                  }
                />
              </div>
            ) : null}
            <p className="border-t border-line-soft pt-2 text-[11px] leading-4 text-ink-muted">
              需求只影响自己的计划收集；集市里能直接买到的蛋不必再发需求。
            </p>
          </div>
        </ModalSurface>
      ) : null}
      {withdraw && demand ? (
        <ModalSurface
          open
          title="撤回需求"
          onClose={() => setWithdraw(false)}
          footer={
            <div className="flex w-full flex-wrap items-center justify-center gap-2">
              <Button
                variant="danger"
                busy={api.busy}
                className="shrink-0 whitespace-nowrap"
                onClick={() =>
                  run({ type: 'withdraw', id: demand.id }, () => {
                    setWithdraw(false);
                    setDetailId(null);
                  })
                }
              >
                确认撤回
              </Button>
              <Button variant="secondary" className="shrink-0 whitespace-nowrap" onClick={() => setWithdraw(false)}>
                取消
              </Button>
            </div>
          }
        >
          <p className="p-3 text-center text-sm">撤回{name(demand.eggGameId)}需求？</p>
          {error ? <p role="alert" className="px-3 text-xs text-rose-600">{error}</p> : null}
        </ModalSurface>
      ) : null}
      {draftSeed ? (
        <EggDemandEditor
          key={`draft-${draftSeed.nonce}`}
          demand={null}
          busy={api.busy}
          initialEggGameId={draftSeed.eggGameId}
          speciesOptions={demandSpeciesOptions}
          onClose={() => setDraftSeed(null)}
          onSave={async (drafts) => {
            const incoming = drafts[0];
            if (!incoming) return;
            await act({ type: 'publish', demand: incoming });
            setDraftSeed(null);
            setNotice('已发布想收需求');
          }}
        />
      ) : null}
    </div>
  );
}
