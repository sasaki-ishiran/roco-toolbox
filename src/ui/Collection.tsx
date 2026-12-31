import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { buildEggSearchIndex } from '../domain/petFilters';
import { track } from '../api/analytics';
import type { OwnedPet } from '../domain/types';
import { eggGroupNames, species } from '../data/catalog';
import type { CollectionLocation, NavigationIntent } from './navigation';
import { MyPets } from './MyPets';
import { SimulatedBackpack } from './SimulatedBackpack';
import { SimAccountSwitch } from './SimAccountSwitch';
import { MotherView } from './MotherView';
import { StudCollection } from './StudCollection';
import { ShinyNestPanel } from './ShinyNestPanel';

import { useCollectionSummary } from './useCollectionSummary';
import { useMotherSuggestions } from './useMotherSuggestions';
import { useAccountFilter } from './accountFilterStore';
import { useShinyTarget } from './shinyTargetStore';
import { AccountFilterBar } from './AccountFilterBar';
import { sortAccountNames } from './accountOrder';
import { useOwnedPets } from './useOwnedPets';
import {
  clearInventoryFilters,
  setMyPetsSelected,
} from './myPetsFilterStore';
import { setPersonalQuery } from './listViewStore';
import { useLandscape } from './useWideLandscape';
import {
  CollapsibleRailContext,
  useCollapsibleRailPanel,
  type CollapsibleRailContextValue,
} from './primitives/collapsibleRail';
import './primitives/slidePanel.css';

export interface CollectionProps {
  location: CollectionLocation;
  onNavigate: (intent: NavigationIntent) => void;
  expandedGroupId?: number | null;
  onToggleGroup?: (groupId: number | null) => void;
  /** 新手引导（任意 tour）是否处于打开状态 */
  tourActive?: boolean;
}

type Kind = CollectionLocation['kind'];

const Pokedex = lazy(() => import('./Pokedex').then((m) => ({ default: m.Pokedex })));

const RAIL_COLLAPSED_KEY = 'roco.collectionRailCollapsed';

/** 筛选栏是否收起：只影响横屏分栏，竖屏没有右栏、保持原样。 */
function readRailCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(RAIL_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveRailCollapsed(collapsed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RAIL_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // 隐私模式 / 配额满：本次照样生效，只是下次打开不记住
  }
}

function CollectionAccountSlot() {
  const { accounts } = useOwnedPets();
  return <AccountFilterBar accounts={accounts} compact />;
}

/** 仿真背包里的右侧筛选页：单独包一层，便于在挂载 / 卸载时重新接上滑入滑出控制器。 */
function SimFilterRail({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useCollapsibleRailPanel(ref);
  return (
    <div
      ref={ref}
      className="sp-panel sim-shell-filters"
      data-side="right"
      data-open={collapsed ? 'false' : 'true'}
      data-testid="sim-filter-rail"
    >
      {children}
    </div>
  );
}

/** 收集页的四类视图入口，仅显示居中的名称。 */
const KINDS: Array<{ value: Kind; label: string }> = [
  { value: 'inventory', label: '精灵背包' },
  { value: 'mothers', label: '母本' },
  { value: 'studs', label: '种公' },
  { value: 'pokedex', label: '图鉴' },
];

/**
 * 母本分支：只有这里需要整份摘要（母本分组 + 覆盖度）。放在子组件里，
 * 精灵背包分支就不会一进页先白算一遍覆盖度（R2-4-L07）。
 */
function MothersBranch({
  searchIndex,
  status,
  onNavigate,
  filterCollapsed,
  shinyOnly,
  onlyMother,
  onOnlyMotherChange,
}: {
  searchIndex: ReturnType<typeof buildEggSearchIndex>;
  status: Extract<CollectionLocation, { kind: 'mothers' }>['status'];
  onNavigate: (intent: NavigationIntent) => void;
  filterCollapsed: boolean;
  shinyOnly: boolean;
  onlyMother: boolean;
  onOnlyMotherChange: (next: boolean) => void;
}) {
  const summary = useCollectionSummary({ shinyOnly });
  const { owned, allOwned, motherGroups, mode } = summary;
  const { accounts } = useOwnedPets();
  const { excluded } = useAccountFilter();
  const accountNames = accounts.filter((name) => !excluded.has(name));
  /** 悬浮窗与看板共用同一份母本建议（2026-11-19） */
  const { suggestions, selectedGrade, targetLabel, bodyMedal, voiceTarget, voiceDb, weightPercent } =
    useMotherSuggestions(summary, accountNames, { academyNest: true });

  return (
    <main className="mx-auto max-w-md space-y-2 p-3">
      <MotherView
        owned={owned}
        allOwned={allOwned}
        searchIndex={searchIndex}
        eggGroupNames={eggGroupNames}
        motherGroups={motherGroups}
        mode={mode}
        status={status}
        motherSuggestions={suggestions}
        accountNames={accountNames}
        filterCollapsed={filterCollapsed}
        shinyOnly={shinyOnly}
        onlyMother={onlyMother}
        onOnlyMotherChange={onOnlyMotherChange}
        gapTarget={{ label: targetLabel, bodyMedal, voiceTarget, voiceDb, weightPercent }}
        /** 收集中页的返回 / 去换蛋引导 */
        onNavigate={onNavigate}
        onOpenInventory={(jump) => {
          // 点已收集卡 = 去精灵背包按这条进化链搜，带上奖牌 / 身高 / 性格条件
          clearInventoryFilters();
          setMyPetsSelected(new Set(jump.tags));
          setPersonalQuery('inventory-all', jump.name);
          onNavigate({ type: 'open-collection', location: { kind: 'inventory' } });
        }}
      />
      {shinyOnly ? (
        <section className="space-y-2 rounded-xl border border-dashed border-line bg-surface p-2" data-testid="collection-shiny-fill">
          <h3 className="text-xs font-semibold text-ink">异色怎么补</h3>
          <ShinyNestPanel
            owned={owned}
            accounts={accountNames}
            shinyTarget
            mode={mode}
            targetGrade={selectedGrade}
            focus="mothers"
          />
        </section>
      ) : null}
    </main>
  );
}

/**
 * 收集（2026-10-24 重构任务 7）：精灵背包 / 母本 / 种公三类目标工具。
 *
 * 2026-10-29 简化：精灵背包只放全部精灵（「合格种公」页取消，种公只留种公阵列）；
 * 母本看自己的所有母本；种公挑种公去孵蛋。
 */
export function Collection({
  location,
  onNavigate,
  expandedGroupId,
  onToggleGroup,
  tourActive = false,
}: CollectionProps) {
  const searchIndex = useMemo(() => buildEggSearchIndex(species), []);
  const [pokedexDetail, setPokedexDetail] = useState(false);
  const showTools = location.kind !== 'pokedex' || !pokedexDetail;
  const [inventoryCount, setInventoryCount] = useState(0);
  const [railCollapsed, setRailCollapsed] = useState(readRailCollapsed);
  /** 母本页 / 种公页的「异色」与看板共用常驻开关（不再随页面切换重置）。 */
  const shinyOn = useShinyTarget();
  /** 母本页「仅限母本」：默认勾选只算母的；取消后公母都算收集，上方页签改叫精灵收集/异色收集。 */
  const [onlyMother, setOnlyMother] = useState(true);
  // 教程打开时全屏遮罩挡住「收起筛选」：停在精灵背包就自动收起并记住偏好（2026-12-20）
  useEffect(() => {
    if (!tourActive || location.kind !== 'inventory') return;
    setRailCollapsed(true);
    saveRailCollapsed(true);
  }, [tourActive, location.kind]);
  const [simBagOpen, setSimBagOpen] = useState(false);
  /** 右侧筛选栏回传的精灵；null = 还没算，先用全量 */
  const [simFilteredPets, setSimFilteredPets] = useState<OwnedPet[] | null>(null);
  /** 仿真背包当前账号：由右侧标题栏的账号切换控制（2026-12-06 用户口径） */
  const [simAccount, setSimAccount] = useState('');
  const { accounts } = useOwnedPets();
  const { excluded, toggleAccount } = useAccountFilter();
  const sortedAccounts = useMemo(() => sortAccountNames(accounts), [accounts]);
  const visibleAccounts = useMemo(
    () => accounts.filter((account) => !excluded.has(account)),
    [accounts, excluded],
  );
  const activeSimAccount = visibleAccounts.includes(simAccount)
    ? simAccount
    : (visibleAccounts[0] ?? '');
  /** 切号时如果这个号被右侧账号筛选排除了，顺手纳入：否则切过去是空背包（2026-12-06 用户反馈） */
  const switchSimAccount = useCallback(
    (account: string) => {
      setSimAccount(account);
      if (excluded.has(account)) toggleAccount(account);
    },
    [excluded, toggleAccount],
  );
  // 仿真背包只在横屏提供；转到竖屏时直接收起，回到精灵背包（2026-12-06 用户口径）
  const landscape = useLandscape();
  useEffect(() => {
    if (!landscape) setSimBagOpen(false);
  }, [landscape]);

  /** 仿真页外壳：聚焦筛选输入框时锁住高度，输入法不压扁 30 格（2026-12-06） */
  const simShellRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!simBagOpen) return;
    const shell = simShellRef.current;
    if (!shell) return;
    const lockHeight = () => {
      if (shell.dataset.imeLock === '1') return;
      const height = shell.getBoundingClientRect().height;
      // jsdom / 尚未排版时高度为 0，不锁
      if (height < 200) return;
      shell.dataset.imeLock = '1';
      shell.style.height = `${Math.round(height)}px`;
    };
    const unlockHeight = () => {
      if (shell.dataset.imeLock !== '1') return;
      delete shell.dataset.imeLock;
      shell.style.height = '';
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) lockHeight();
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', unlockHeight);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', unlockHeight);
      unlockHeight();
    };
  }, [simBagOpen]);

  const toggleSimBag = useCallback(() => {
    setSimBagOpen((open) => {
      if (!open) setSimFilteredPets(null);
      return !open;
    });
  }, []);

  /** 竖屏点入口时的提示：仿真背包需要横屏（2026-12-06 用户口径） */
  const [orientationHint, setOrientationHint] = useState(false);
  useEffect(() => {
    if (!orientationHint) return;
    const timer = window.setTimeout(() => setOrientationHint(false), 2600);
    return () => window.clearTimeout(timer);
  }, [orientationHint]);

  /** 竖屏入口：放在精灵背包搜索框右侧（2026-12-09 标注）；竖屏点它只提示横屏，人留在精灵背包 */
  const simEntry = !landscape ? (
    <button
      type="button"
      onClick={() => setOrientationHint(true)}
      data-testid="collection-sim-backpack"
      className="inventory-sim-entry"
    >
      仿真背包
    </button>
  ) : undefined;
  const toggleRail = useCallback(() => {
    setRailCollapsed((collapsed) => {
      saveRailCollapsed(!collapsed);
      return !collapsed;
    });
  }, []);
  const lastRailTriggerRef = useRef<HTMLElement | null>(null);
  const setRailOpen = useCallback((open: boolean) => {
    const nextCollapsed = !open;
    setRailCollapsed((current) => {
      if (current === nextCollapsed) return current;
      saveRailCollapsed(nextCollapsed);
      return nextCollapsed;
    });
  }, []);
  const requestRailToggle = useCallback(
    (trigger?: HTMLElement | null) => {
      if (trigger) lastRailTriggerRef.current = trigger;
      toggleRail();
    },
    [toggleRail],
  );
  const railOpen = landscape && !railCollapsed;
  const railSlideContext = useMemo<CollapsibleRailContextValue>(
    () => ({
      open: railOpen,
      enabled: landscape,
      onOpenChange: setRailOpen,
      requestToggle: requestRailToggle,
      canToggle: true,
      getReturnTo: () => lastRailTriggerRef.current,
    }),
    [railOpen, landscape, setRailOpen, requestRailToggle],
  );
  const reportInventoryCount = useCallback((count: number) => setInventoryCount(count), []);

  const kind: Kind = location.kind;
  const currentSubview: 'pets' | 'mother' | 'studs' | 'pokedex' | 'sim_backpack' = simBagOpen
    ? 'sim_backpack'
    : kind === 'mothers'
      ? 'mother'
      : kind === 'studs'
        ? 'studs'
        : kind === 'pokedex'
          ? 'pokedex'
          : 'pets';
  const reportedSubviewRef = useRef<typeof currentSubview | null>(
    currentSubview === 'pets' ? 'pets' : null,
  );
  useEffect(() => {
    if (tourActive) return;
    if (reportedSubviewRef.current === currentSubview) return;
    reportedSubviewRef.current = currentSubview;
    track('subview_open', { tab: 'collection', view: currentSubview });
  }, [currentSubview, tourActive]);

  const switchKind = (next: Kind) => {
    setSimBagOpen(false);
    const target: CollectionLocation =
      next === 'mothers'
        ? { kind: 'mothers', status: 'missing' }
        : next === 'studs'
          ? { kind: 'studs', view: 'coverage' }
          : next === 'pokedex'
            ? { kind: 'pokedex' }
            : { kind: 'inventory' };
    onNavigate({ type: 'open-collection', location: target });
  };

  return (
    <CollapsibleRailContext.Provider value={railSlideContext}>
    <div
      className="collection-scope"
      data-rail-collapsed={railCollapsed ? 'true' : 'false'}
      data-sim-bag={simBagOpen ? 'true' : 'false'}
      data-testid="collection-scope"
    >
      <nav className="mx-auto max-w-md px-3 pt-2" aria-label="收集视图">
        <div
          className={`relative grid gap-1 ${accounts.length || simBagOpen ? 'grid-cols-[minmax(70px,0.8fr)_repeat(4,minmax(0,1fr))]' : 'grid-cols-4'}`}
          data-testid="collection-kinds"
          data-tour="collection-kinds"
        >
          {simBagOpen ? (
            <SimAccountSwitch
              accounts={sortedAccounts}
              value={activeSimAccount}
              onChange={switchSimAccount}
            />
          ) : (
            <CollectionAccountSlot />
          )}
          {KINDS.map((rawItem) => {
            const item =
              rawItem.value === 'mothers' && !onlyMother
                ? { ...rawItem, label: shinyOn ? '异色收集' : '精灵收集' }
                : rawItem;
            const active = !simBagOpen && item.value === kind;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => switchKind(item.value)}
                data-testid={`collection-kind-${item.value}`}
                className={`relative min-h-[48px] rounded-xl border px-1.5 py-1 text-center shadow-sm ${
                  active
                    ? 'border-emerald-500 bg-emerald-50'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <span
                  className={`block text-xs font-semibold leading-tight sm:text-sm ${
                    active ? 'text-emerald-700' : 'text-slate-700'
                  }`}
                >
                  {item.label}
                </span>
                {/* 2026-12-14 设计检查：原 10px / slate-500 对比 4.2:1，改语义字档 + ink-soft */}
                {active && item.value === 'inventory' ? (
                  <span className="block text-meta font-normal leading-tight text-ink-soft">
                    共 {inventoryCount} 只
                  </span>
                ) : null}
              </button>
            );
          })}
          {/* 横屏入口留在右侧视图栏；竖屏挪到精灵背包筛选头部（2026-12-06 用户口径） */}
          {landscape && showTools ? (
            <button
              type="button"
              onClick={toggleSimBag}
              aria-pressed={simBagOpen}
              data-testid="collection-sim-backpack"
              className="collection-sim-bag-toggle"
            >
              仿真背包
            </button>
          ) : null}
          {showTools && <button
            type="button"
            onClick={(event) => requestRailToggle(event.currentTarget)}
            aria-expanded={!railCollapsed}
            aria-label={railCollapsed ? '展开筛选' : '收起筛选'}
            title={railCollapsed ? '展开筛选' : '收起筛选'}
            data-testid="collection-rail-toggle"
            className="collection-rail-toggle"
          >
            {railCollapsed ? '展开筛选' : '收起筛选'}
          </button>}
        </div>
      </nav>

      {simBagOpen ? (
        <div
          className={`sim-shell${railCollapsed ? ' is-expanded' : ''}`}
          data-testid="sim-shell"
          ref={simShellRef}
        >
          <SimulatedBackpack
            pets={simFilteredPets ?? undefined}
            standardCards={railCollapsed}
            activeAccount={activeSimAccount}
          />
          <SimFilterRail collapsed={railCollapsed}>
            <MyPets filtersOnly onFilteredPetsChange={setSimFilteredPets} />
          </SimFilterRail>
        </div>
      ) : location.kind === 'mothers' || location.kind === 'studs' ? (
        <>
          {location.kind === 'mothers' ? (
            <MothersBranch
              searchIndex={searchIndex}
              status={location.status}
              onNavigate={onNavigate}
              filterCollapsed={railCollapsed}
              shinyOnly={shinyOn}
              onlyMother={onlyMother}
              onOnlyMotherChange={setOnlyMother}
            />
          ) : (
            <StudCollection
              expandedGroupId={expandedGroupId}
              onToggleGroup={onToggleGroup}
              onNavigate={onNavigate}
              shinyOnly={shinyOn}
            />
          )}
        </>
      ) : location.kind === 'pokedex' ? (
        <Suspense fallback={<div className="panel-loading">加载图鉴中…</div>}><Pokedex onDetailChange={setPokedexDetail} /></Suspense>
      ) : (
        <>
          <MyPets
            onGoImport={() => onNavigate({ type: 'open-profile', section: 'data' })}
            onTotalCountChange={reportInventoryCount}
            railCollapsed={railCollapsed}
            simEntry={simEntry}
          />
        </>
      )}

      {orientationHint ? (
        <p className="sim-orientation-hint" role="status" data-testid="sim-orientation-hint">
          仿真背包需要横屏，把手机横过来
        </p>
      ) : null}
    </div>
    </CollapsibleRailContext.Provider>
  );
}
