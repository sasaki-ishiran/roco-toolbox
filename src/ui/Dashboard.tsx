import { useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SINGLE_MEDAL,
  TARGET_MODE_LABELS,
  TARGET_MODE_ORDER,
  type SingleMedal,
  type TargetMode,
} from '../domain/petFilters';
import {
  effectiveMotherVoices,
  isChainCollected,
  type MotherCriteria,
} from '../domain/motherCriteria';
import { isStudCoverageComplete } from '../domain/studCoverage';
import { computeShinyCollectionProgress } from '../domain/shinyCollection';
import {
  computeStudRecommendations,
  findUncataloguedCount,
} from '../domain/suggestions';
import { rankSwapWishes } from '../domain/swapPlan';
import { eggGroupNames, maleCapableGameIds, species } from '../data/catalog';
import { ImportAdditionCard } from './ImportAdditionCard';
import { ProgressCard } from './ProgressCard';
import {
  NestPlanCard,
  type MotherTab,
  type StudRecommendationGroup,
  type StudTab,
} from './NestPlanCard';
import { HomeMotherDetailDialog } from './HomeMotherDetailDialog';
import { homeNodeOfNestPet } from './HomePairPets';
import type { HomePairNode } from './HomePairDiagram';
import type { NestPet } from '../domain/nestPlan';
import { GapFillDialog, type GapTargetView } from './GapFillDialog';
import { findStudGapFill, type GapFill } from '../domain/gapFill';
import { mergeMotherPlan } from './motherPlanStore';
import { useMotherSuggestions } from './useMotherSuggestions';
import { useCoverageSlots } from './useCoverageSlots';
import { useLandscape } from './useWideLandscape';
import { useInertialScroll } from './primitives/useInertialScroll';
import { useSlidePanel } from './primitives/useSlidePanel';
import './primitives/slidePanel.css';
import { SegmentedControl } from './primitives/SegmentedControl';
import { setShinyTarget, useShinyTarget } from './shinyTargetStore';
import { useOwnedPets } from './useOwnedPets';
import { sortAccountNames } from './accountOrder';
import { useCollectionSummary } from './useCollectionSummary';
import { setSingleMedal, setTargetGrade, useCoverageFilter } from './coverageFilterStore';
import { useMotherCriteria } from './motherCriteriaStore';
import { setTargetMode } from './targetModeStore';
import { toggleAccount, toggleAllAccounts, useAccountFilter } from './accountFilterStore';
import { removeStudTransferTask, useStudTransferTasks } from './studTransferTaskStore';
import { TargetGradeSelector } from './TargetGradeSelector';
import type { NavigationIntent } from './navigation';
import { STUDIO } from './studioSkin';
import { setMarketIntent } from './market/marketIntent';
import { gapMarketIntentOf } from './market/gapMarketIntent';
import { setDemandDraftIntent } from './market/demandDraftIntent';

export interface DashboardProps {
  /** 统一导航入口（2026-10-24）：看板只发意图，不直接改别页状态 */
  onNavigate: (intent: NavigationIntent) => void;
}

/**
 * 看板（2026-10-24 重构任务 8）：回答「我收集到哪了，接下来做什么」。
 *
 * 顺序：账号范围 → 目标与进度 → 近期新增 → 推荐与缺口清单。
 * 奖牌目标直接在看板调整；蛋组 / 性格设置保留在目标弹层。
 */
const LEFT_COLLAPSED_KEY = 'roco.dashboardLeftCollapsed.v2';

function readLeftCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(LEFT_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveLeftCollapsed(collapsed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LEFT_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // 隐私模式 / 配额满：本次照样生效，只是下次打开不记住
  }
}

export function Dashboard({ onNavigate }: DashboardProps) {
  /** 横屏才允许折叠右侧信息栏；竖屏保持原来的上下堆叠（2026-11-21 用户口径） */
  const landscape = useLandscape();
  /** 竖屏看板：滚轮 / 触控板限速 + 惯性自动减速（触屏仍用浏览器原生惯性）。 */
  useInertialScroll(!landscape);
  /** 右栏（账号 / 目标 / 进度）默认展开；只有新版键里明确收起过才收起 */
  const [accountRailOpen, setAccountRailOpen] = useState(() => !readLeftCollapsed());
  const leftCollapsed = landscape && !accountRailOpen;
  const setLeftCollapsed = (collapsed: boolean) => {
    saveLeftCollapsed(collapsed);
    setAccountRailOpen(!collapsed);
  };
  const [actionPanel, setActionPanel] = useState<'mothers' | 'studs'>('studs');
  /**
   * 母本缺口按需加载：默认停在种公推荐，首次切到母本缺口才全量计算配窝建议；
   * 之后保持开启，来回切页签不重复算、也不丢已有结果。
   */
  const [motherSuggestionsLoaded, setMotherSuggestionsLoaded] = useState(false);
  const selectActionPanel = (next: 'mothers' | 'studs') => {
    setActionPanel(next);
    if (next === 'mothers') setMotherSuggestionsLoaded(true);
  };
  /**
   * 母本缺口内层页签（配窝建议 / 一公二母 / 低概率）提到看板持有：
   * 收起/展开右栏时配窝面板会在右栏与主区之间换位置重挂载（2026-12-19 用户反馈：
   * 收起右栏后一公二母、低概率会变回配窝建议），状态放在这里重挂载不丢。
   */
  const [motherTab, setMotherTab] = useState<MotherTab>('high');
  /** 种公推荐内层页签（配窝建议 / 一公二母 / 低概率）同样提到看板持有，收起/展开右栏不丢 */
  const [studTab, setStudTab] = useState<StudTab>('high');
  const [accountSelectorOpen, setAccountSelectorOpen] = useState(false);
  /** 标题栏点账号时把右栏滚回顶部，否则账号选择器可能开在视口外 */
  const accountColumnRef = useRef<HTMLDivElement | null>(null);
  const railSlide = useSlidePanel(accountColumnRef, {
    open: landscape && accountRailOpen,
    enabled: landscape,
    side: 'right',
    onOpenChange: (open) => setLeftCollapsed(!open),
  });
  /** 横屏主区里给「种公配窝建议」列表用的挂载点：标题/筛选在右栏，卡片在主区居中 */
  const [listHost, setListHost] = useState<HTMLElement | null>(null);
  /** 奖牌口径说明默认收起：点「追双牌」右边的问号再展开（2026-11-20 用户口径） */
  const [targetHelpOpen, setTargetHelpOpen] = useState(false);
  const shinyTarget = useShinyTarget();
  /**
   * 「母本缺口怎么补」悬浮窗（2026-11-19 用户口径）：点缺口卡打开，
   * 内容是目标卡 + 小组求助卡 + 本号直配 / 跨号传蛋两段。
   */
  const [gapDialog, setGapDialog] = useState<{
    chainKey: string;
    eyebrow: string;
    target: GapTargetView;
    fill: GapFill;
    /** 只有母本缺口能把这条链加入「计划收集」；种公推荐没有对应的落库动作 */
    canAddToPlan: boolean;
  } | null>(null);
  /**
   * 配窝建议里的母本卡点开 → 家园同款「母本详情」悬浮窗（2026-12-07 用户口径）。
   * 母本配窝建议给的是 `NestPet`，渲染前换成 `HomePairNode`。
   */
  const [motherDetail, setMotherDetail] = useState<{
    mother: HomePairNode;
    partners: HomePairNode[];
  } | null>(null);

  const { owned, allOwned, motherGroups, mode, stud, coverageByAccount, plans } =
    useCollectionSummary({ skipNestPlans: shinyTarget });
  const { accounts: rawAccounts } = useOwnedPets();
  /**
   * 母本详情悬浮窗用**全账号**背包：待补母本要判断别的号缺不缺这颗蛋（2026-12-05 家园口径）。
   * 老数据没有 allOwned 时退回 owned，至少本号能看。
   */
  const allPetsForMother = allOwned ?? owned;
  /** 点配窝建议里的母本卡：把母本 + 她的种公换成家园节点后开悬浮窗 */
  const openMotherDetail = (mother: NestPet, partners: readonly NestPet[]): void => {
    setMotherDetail({
      mother: homeNodeOfNestPet(mother, allPetsForMother),
      partners: partners.map((partner) => homeNodeOfNestPet(partner, allPetsForMother)),
    });
  };
  /** 看板账号选择器按数字排序（2026-11-20 用户口径）。 */
  const accounts = useMemo(() => sortAccountNames(rawAccounts), [rawAccounts]);
  const { excluded } = useAccountFilter();
  const selectedAccountNames = accounts.filter((name) => !excluded.has(name));
  const selectedAccountCount = selectedAccountNames.length;
  const noSelectedAccounts = accounts.length > 0 && selectedAccountCount === 0;
  const coverageFilter = useCoverageFilter();
  /**
   * 目标条件、母本建议与目标卡文案都和收集页共用一份（2026-11-19）：
   * 同一个缺口在看板与收集页给的概率必须一致。
   */
  const {
    selectedGrade,
    naturesOf,
    suggestions: motherSuggestions,
    targetLabel: gapTargetLabel,
    bodyMedal: gapTargetBody,
    voiceTarget: gapTargetVoiceTarget,
    voiceDb: gapTargetVoiceDb,
    weightPercent: gapTargetWeight,
  } = useMotherSuggestions(
    { owned, allOwned, mode, coverageByAccount, plans },
    selectedAccountNames,
    { enabled: motherSuggestionsLoaded && !shinyTarget },
  );
  const motherCriteria = useMotherCriteria();
  /**
   * 2026-12-02 用户口径：母本与看板「目标奖牌组合」共用同一档。
   * 以前这里读母本页自己的 `motherCriteria.grades`，看板改档位母本卡不动；
   * 现在统一取共享档位，只在共享档位为空（旧数据）时退回母本旧口径。
   */
  const motherEffectiveCriteria: MotherCriteria = useMemo(
    () => ({
      bodies: motherCriteria.bodies,
      voices: effectiveMotherVoices(motherCriteria.voices, mode),
      grades: selectedGrade ? [selectedGrade] : motherCriteria.grades,
      targetMode: mode,
      recommendedNatures: motherCriteria.recommendedNatures === true,
    }),
    [motherCriteria, mode, selectedGrade],
  );
  /** 种公阵列里手动加入的跨号补种公任务（2026-11-03） */
  const transferTasks = useStudTransferTasks();
  /** 母本缺口只报**个人事实**；小组未加载时不在看板声称某成员拥有 */
  const missingMothers = useMemo(
    () =>
      motherGroups.filter((group) =>
        !isChainCollected(group, owned, motherEffectiveCriteria, naturesOf),
      ),
    [motherGroups, owned, motherEffectiveCriteria, naturesOf],
  );
  const collectedMothers = motherGroups.length - missingMothers.length;
  const coverageSlots = useCoverageSlots();
  /** 异色常驻开关打开时，顶部两张全收集卡只统计异色个体，字样同步改成异色口径。 */
  const shinyProgress = useMemo(
    () =>
      shinyTarget
        ? computeShinyCollectionProgress({
            owned,
            species,
            eggGroupNames,
            slots: coverageSlots,
            mode,
            motherCriteria: motherEffectiveCriteria,
            naturesOf,
          })
        : null,
    [
      shinyTarget,
      owned,
      coverageSlots,
      mode,
      motherEffectiveCriteria,
      naturesOf,
    ],
  );
  /** 母本缺口卡（移进配窝卡的「缺口」横条，2026-11-20 用户口径） */
  /**
   * 缺口按号各算（2026-11-18 修正）：种公是成体、不能传，合并所有号算出来的「还差几个」
   * 会把别的号的种公误算成本号的进度，数字偏小。看板按每个号自己的覆盖度报缺口。
   */
  const gapsByAccount = useMemo(
    () =>
      selectedAccountNames.map((name) => {
        const coverage = coverageByAccount.get(name);
        const remaining = (coverage?.cells ?? []).filter((cell) => cell.state !== 'covered');
        return {
          account: name,
          gap: remaining.length,
          iterable: remaining.filter((cell) => cell.state === 'breedable').length,
          known: coverage != null,
        };
      }),
    [selectedAccountNames, coverageByAccount],
  );
  const gapTotal = gapsByAccount.reduce((sum, item) => sum + item.gap, 0);
  const allGapsKnown = gapsByAccount.every((item) => item.known);
  /**
   * 种公已经全齐的号（2026-11-20 用户口径）：配窝建议里不能把这种号藏掉，
   * 它们还能替别的号出蛋补种公。只认当前选中、且有目标槽位的号。
   */
  const studCompleteAccounts = useMemo(() => {
    const set = new Set<string>();
    for (const name of selectedAccountNames) {
      if (isStudCoverageComplete(coverageByAccount.get(name))) set.add(name);
    }
    return set;
  }, [selectedAccountNames, coverageByAccount]);
  const gapsByAccountMap = useMemo(
    () => new Map(gapsByAccount.map((item) => [item.account, item.gap])),
    [gapsByAccount],
  );
  /**
   * 每个号的种公推荐（2026-11-20 用户口径）：按**这个号自己的覆盖度 + 自己的精灵**算，
   * 不能拿全设备合并的推荐顶替——那个口径下别的号有就算通，本号的缺口会看不到。
   */
  const studRecommendationsByAccount = useMemo(() => {
    const byGameId = new Map(species.map((entry) => [entry.gameId, entry]));
    const map = new Map<string, ReturnType<typeof computeStudRecommendations>>();
    if (shinyTarget) return map;
    for (const [account, coverage] of coverageByAccount) {
      const accountOwned = owned.filter((pet) => pet.account === account);
      const ownedEggGameIds = new Set<number>();
      for (const pet of accountOwned) {
        const eggGameId = byGameId.get(pet.gameId)?.eggGameId;
        if (eggGameId != null) ownedEggGameIds.add(eggGameId);
      }
      const wishes = rankSwapWishes({
        species,
        coverage,
        owned: accountOwned,
        mode,
        ownedEggGameIds,
        maleCapableGameIds,
        eggGroupNames,
      });
      map.set(account, computeStudRecommendations(wishes));
    }
    return map;
  }, [coverageByAccount, owned, mode, shinyTarget]);
  /** 每个号已经收齐的蛋组：配窝卡里的蛋组标签标绿（2026-11-18 用户口径） */
  const collectedGroupsByAccount = useMemo(() => {
    const map = new Map<string, Set<number>>();
    for (const [account, coverage] of coverageByAccount) {
      const collected = new Set<number>();
      for (const row of coverage.groupSummary) {
        if (row.total > 0 && row.covered === row.total) collected.add(row.groupId);
      }
      map.set(account, collected);
    }
    return map;
  }, [coverageByAccount]);
  const nestEmptyNote =
    actionPanel === 'mothers'
      ? missingMothers.length === 0
        ? '母本已全部收集，没有要补的缺口。'
        : '当前没有能排的母本配窝建议。'
      : stud.groupCount === 0
        ? '未设置种公目标，请先调整体型、声音目标、蛋组和性格。'
        : gapTotal === 0 && allGapsKnown
          ? '种公目标已全部收集，没有要补的缺口。'
          : '没有能自己孵的方案：缺可配对的母本 / 公本，先去覆盖度看每个缺口的判定。';
  /**
   * 2026-11-22 用户口径：看板不再放「种公推荐」网格，种公推荐去「收集 → 种公」的矩阵和分类看；
   * 这里只保留配窝建议。原 showStudRecommendationCard / suggestionEmptyNote 随之删除。
   */

  const speciesGameIds = useMemo(() => new Set(species.map((entry) => entry.gameId)), []);
  const speciesByGameId = useMemo(() => new Map(species.map((entry) => [entry.gameId, entry])), []);
  const uncataloguedCount = useMemo(
    () => findUncataloguedCount(owned.map((pet) => pet.gameId), speciesGameIds),
    [owned, speciesGameIds],
  );

  /**
   * 种公推荐卡 → 「怎么补」悬浮窗。accountNames 决定本号直配 / 跨号传蛋的范围：
   * 上方推荐卡用当前选中账号，配窝建议「缺口」页签只传当前这个号。
   */
  const openStudGap = (group: StudRecommendationGroup, accountNames: string[]): void => {
    const first = group.records[0];
    if (!first) return;
    const groupId = first.groupIds[0];
    setGapDialog({
      chainKey: `stud:${group.gameId}`,
      eyebrow: '种公推荐 · 怎么补',
      canAddToPlan: false,
      target: {
        kind: 'stud',
        name: group.displayName,
        number: speciesByGameId.get(group.gameId)?.number,
        gameId: group.gameId,
        natures: group.natureNames,
        eggGroupLabels: group.groupLabels,
        tag: '推荐',
        targetLabel: gapTargetLabel,
        bodyMedal: gapTargetBody,
        voiceTarget: gapTargetVoiceTarget,
        voiceDb: gapTargetVoiceDb,
        weightPercent: gapTargetWeight,
      },
      fill:
        groupId == null
          ? { self: null, transfer: null, helpChance: null }
          : findStudGapFill(
              { groupId, natureName: first.natureName, grade: first.grade },
              plans,
              accountNames,
            ),
    });
  };

  /** 配窝卡区块：宽屏双面板与窄屏共用，section 决定种公 / 母本口径。 */
  const nestCard = (section: 'studs' | 'mothers') => (
            <section
              className={`${STUDIO.card} p-4`}
              data-testid="nest-summary"
              data-tour="dashboard-nest"
            >
              <NestPlanCard
                    shiny={
                      shinyTarget
                        ? {
                            owned,
                            accounts: selectedAccountNames,
                            mode,
                            coverageSlots,
                            motherCriteria: motherEffectiveCriteria,
                            targetGrade: selectedGrade,
                          }
                        : null
                    }
                    plans={plans}
                    emptyNote={nestEmptyNote}
                    gapsByAccount={gapsByAccountMap}
                    studCompleteAccounts={studCompleteAccounts}
                    studRecommendationsByAccount={studRecommendationsByAccount}
                    onOpenStudRecommendation={(account, group) => openStudGap(group, [account])}
                    collectedGroupIdsByAccount={collectedGroupsByAccount}
                    motherSuggestions={motherSuggestions}
                    selectedAccounts={selectedAccountNames}
                    accountFilterActive={selectedAccountCount < accounts.length}
                    section={section}
                    tone="studio"
                    onOpenMother={openMotherDetail}
                    listHost={landscape && !leftCollapsed ? listHost : null}
                    cardsOnly={landscape && leftCollapsed}
                    motherTab={motherTab}
                    onMotherTabChange={setMotherTab}
                    studTab={studTab}
                    onStudTabChange={setStudTab}
              />
              {!shinyTarget && transferTasks.length > 0 ? (
                <div
                  className="mt-2 border-t border-dashed border-slate-200 pt-2"
                  data-testid="transfer-task-list"
                >
                  <h3 className="text-xs font-semibold text-slate-600">跨号传蛋</h3>
                  <ul className="mt-1 space-y-1">
                    {transferTasks.map((task) => (
                      <li
                        key={task.id}
                        className="flex items-center gap-2 rounded-lg bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800"
                        data-testid="transfer-task-item"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">
                            {task.sourceAccount} → {task.targetAccount}
                          </p>
                          <p className="truncate text-amber-700">
                            {task.motherName} × {task.fatherName} · {task.natureName}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeStudTransferTask(task.id)}
                          data-testid="transfer-task-remove"
                          className="shrink-0 rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[10px]"
                        >
                          移除
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
  );

  /** 右栏开关：固定在「母本缺口」下方（2026-11-29 用户口径）。 */
  const railToggle = (
    <button
      type="button"
      onClick={(event) => railSlide.requestToggle(event.currentTarget)}
      aria-expanded={accountRailOpen}
      data-testid="dashboard-rail-toggle"
      className="dashboard-rail-toggle"
    >
      {accountRailOpen ? '收起右栏' : '展开右栏'}
    </button>
  );
  /** 配窝建议卡：横屏展开右栏时放进右侧信息栏，右栏收起 / 竖屏时留在主区 */
  /** 异色看板页的种公推荐 / 母本缺口直接复用普通的配窝面板。 */
  const nestPanel = owned.length > 0 ? nestCard(actionPanel) : null;
  /** 账号选择浮层：竖屏挂在顶部摘要按钮下；横屏挂到最右账号按钮左侧，共用同一套选项样式 */
  const accountSelectorPanel = accountSelectorOpen && accounts.length > 0 ? (
    <div
      className={
        landscape
          ? 'rail-account-popover'
          : 'absolute left-0 top-full z-30 mt-1 w-36 max-w-full rounded-xl border border-[color:var(--color-hero-line)] bg-[color:var(--color-hero)] p-2 shadow-lg ring-1 ring-black/5'
      }
      data-testid="dashboard-account-selector"
      id="dashboard-account-options"
    >
      {selectedAccountCount < accounts.length ? (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => toggleAllAccounts(accounts)}
            className="rail-account-select-all"
            data-testid="dashboard-account-select-all"
          >
            全选
          </button>
        </div>
      ) : null}
      <div className="flex flex-col gap-1" role="group" aria-label="看板账号选择">
        {accounts.map((account) => {
          const selected = !excluded.has(account);
          const isLastSelected = selected && selectedAccountCount === 1;
          return (
            <button
              key={account}
              type="button"
              aria-pressed={selected}
              disabled={isLastSelected}
              title={isLastSelected ? '至少保留一个已选账号' : account}
              onClick={() => toggleAccount(account)}
              className="rail-account-option"
              data-testid={`dashboard-account-${account}`}
            >
              {account}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  return (
    <main
      className={`mx-auto max-w-md space-y-3 p-3 ${STUDIO.page}`}
      data-testid="dashboard-page"
      data-left-collapsed={leftCollapsed ? 'true' : 'false'}
      data-account-open={accountRailOpen ? 'true' : 'false'}
    >
      {/* 右侧信息栏：账号 / 目标奖牌 / 进度 / 本次新增。横屏时这一栏自己滚（2026-11-21 用户口径） */}
      <div className="dashboard-left-slot">
      <div
        className="dashboard-left sp-panel space-y-2"
        ref={accountColumnRef}
        data-side="right"
        data-open={landscape && accountRailOpen ? 'true' : 'false'}
      >
      <section
        className={`${STUDIO.hero} border border-line-soft p-4`}
        data-testid="target-mode"
      >
        <div
          className="relative flex items-center gap-2"
          data-testid="dashboard-target-header"
        >
          {!landscape && accounts.length > 0 ? (
            <button
              type="button"
              onClick={() => setAccountSelectorOpen((open) => !open)}
              aria-expanded={accountSelectorOpen}
              aria-controls={accountSelectorOpen ? 'dashboard-account-options' : undefined}
              className="flex min-h-[32px] min-w-0 max-w-full items-center gap-1.5 rounded-full border border-[color:var(--color-hero-line)] bg-transparent pl-1 pr-2.5 text-xs text-[color:var(--color-hero-ink)]"
              data-testid="dashboard-account-summary"
              title={`${selectedAccountNames.join('、')} (${selectedAccountCount}/${accounts.length})`}
            >
              {/* 2026-12-08 标注：只显示一个名字，不截断；左侧留 2px */}
              <span className="flex min-w-0 items-center pl-[2px]">
                <span className="shrink-0 whitespace-nowrap">
                  {selectedAccountNames[0] ?? '选择账号'}
                </span>
              </span>
              <span className="shrink-0">({selectedAccountCount}/{accounts.length})</span>
              <span aria-hidden className="shrink-0 text-[10px] text-[color:var(--color-hero-sub)]">
                {accountSelectorOpen ? '⌃' : '⌄'}
              </span>
            </button>
          ) : null}
          {!landscape ? accountSelectorPanel : null}
        </div>
          <div className="mt-3 grid grid-cols-2 gap-3" data-testid="dashboard-collect-stats">
          <ProgressCard
            title={shinyTarget ? '异色种公' : '种公全收集'}
            numerator={shinyProgress ? shinyProgress.studPassedGroups : stud.passedGroups}
            denominator={shinyProgress ? shinyProgress.studGroupCount : stud.groupCount}
            hint={
              shinyTarget
                ? `仅统计异色种公 · ${coverageFilter.groupIds.length} 个蛋组 · 组内目标全达标才算通`
                : `${coverageFilter.groupIds.length} 个蛋组 · 组内目标全达标才算通`
            }
            onClick={() =>
              onNavigate({ type: 'open-collection', location: { kind: 'studs', view: 'coverage' } })
            }
            actionTestId="progress-card-action-stud"
            tone="studio-dark"
          />
          <ProgressCard
            title={shinyTarget ? '异色母本' : '母本全收集'}
            numerator={shinyProgress ? shinyProgress.motherCollected : collectedMothers}
            denominator={shinyProgress ? shinyProgress.motherTotal : motherGroups.length}
            hint={
              shinyTarget
                ? '已收集 = 有达标异色母本的蛋；达标条件可自定义'
                : '已收集 = 有达标母本的蛋；达标条件可自定义'
            }
            onClick={() =>
              onNavigate({ type: 'open-collection', location: { kind: 'mothers', status: 'missing' } })
            }
            actionTestId="progress-card-action-mother"
            tone="studio-dark"
          />
        </div>
      </section>

      <section
        className={`${STUDIO.card} p-3`}
        data-tour="dashboard-target"
        data-testid="dashboard-target-grades"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="shrink-0 whitespace-nowrap text-[11px] tracking-[0.06em] text-ink-muted">目标奖牌</h2>
          <div className="flex shrink-0 items-center gap-2">
            <SegmentedControl
              label="目标模式"
              value={mode}
              options={TARGET_MODE_ORDER.map((value) => ({
                value,
                label: TARGET_MODE_LABELS[value],
              }))}
              onValueChange={(next) => setTargetMode(next as TargetMode)}
              optionTestId={(value) => `target-mode-${value}`}
              sliderTestId="dashboard-target-mode-slider"
              tone="studio"
              className="w-[160px] shrink-0"
            />

            <button
              type="button"
              role="checkbox"
              aria-checked={shinyTarget}
              aria-label="异色"
              title="目标条件包含异色蛋（可与单牌 / 双牌 / 满分双牌叠加）"
              data-testid="dashboard-shiny-toggle"
              onClick={() => setShinyTarget(!shinyTarget)}
              className={`flex h-7 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium ${
                shinyTarget
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                  : 'border-line bg-surface text-ink-muted'
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-3.5 w-3.5 items-center justify-center rounded border text-[9px] leading-none ${
                  shinyTarget
                    ? 'border-emerald-500 bg-emerald-500 text-white'
                    : 'border-slate-300 bg-white text-transparent'
                }`}
              >
                ✓
              </span>
              异色
            </button>

            <button
              type="button"
              onClick={() => setTargetHelpOpen((open) => !open)}
              aria-expanded={targetHelpOpen}
              aria-label="目标说明"
              title="目标说明"
              data-testid="dashboard-target-help"
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[12px] font-semibold ${
                targetHelpOpen
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                  : 'border-slate-300 bg-white text-slate-600'
              }`}
            >
              ?
            </button>
          </div>
        </div>
        {targetHelpOpen ? (
          <div
            className="mt-2 space-y-1 rounded-xl border border-white/10 bg-white/[0.06] p-2 text-[11px] leading-4 text-slate-500"
            data-testid="dashboard-target-help-panel"
          >
            <p data-testid="dashboard-target-voice-note">
              {mode === 'single'
                ? `单牌：只按选中的单奖牌判定（当前：${coverageFilter.singleMedal ?? DEFAULT_SINGLE_MEDAL}）。`
                : mode === 'perfect'
                  ? '满分双牌即满声：婉转声 +100、粗嗓门 -100。'
                  : '双牌按声音奖牌判定：婉转声 ≥96、粗嗓门 ≤-96。'}
            </p>
            <p data-testid="dashboard-target-body-note">
              大块头对应身高 100%，小不点对应身高 0%。
            </p>
            {shinyTarget ? (
              <p data-testid="dashboard-shiny-target-note">
                已勾选异色：在{TARGET_MODE_LABELS[mode]}目标上叠加异色蛋条件。
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="mt-2" data-testid="dashboard-target-combinations">
          <TargetGradeSelector
            mode={mode}
            selectedGrades={selectedGrade ? [selectedGrade] : []}
            onSelect={(grade) => setTargetGrade(grade)}
            singleMedal={coverageFilter.singleMedal}
            onSingleMedalChange={(medal: SingleMedal) => setSingleMedal(medal)}
            label="目标奖牌组合（公母共用）"
            tone="studio"
            testIdPrefix="dashboard-target"
          />
        </div>
        {mode !== 'single' && coverageFilter.grades.length === 0 ? (
          <p className="mt-1 text-[11px] text-amber-600" data-testid="target-grade-empty">
            未选体型或声音目标：种公覆盖度与配窝没有槽位；母本按旧默认（四档全含）计算。
          </p>
        ) : null}
      </section>

      {/* 本次新增：最新一次导入的明细，可收起；历史在「我的 · 游戏数据」 */}
      <ImportAdditionCard tone="studio" />

      {uncataloguedCount > 0 ? (
        <section className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">
          <h2 className="font-medium text-slate-500">图鉴未收录</h2>
          <p className="mt-1">
            {uncataloguedCount} 只精灵的 game_id 暂不在图鉴中，已单独列出、不计入进度分母。
          </p>
        </section>
      ) : null}

      {landscape && !leftCollapsed ? nestPanel : null}

      </div>
      </div>

      {/*
        横屏右侧标题栏（2026-11-29 用户口径）：账号 / 种公推荐 / 母本缺口 / 收起右栏。
        账号行显示当前账号名与 (x/n)，点开时展开右栏并打开账号选择器；
        两块面板不再并排，主区一次只显示标题栏选中的一块。
      */}
      {landscape ? (
        <aside
          className="dashboard-rail"
          data-testid="dashboard-rail"
          aria-label="看板标题栏"
        >
          <div className="relative">
            <button
              type="button"
              onClick={(event) => {
                const opening = !accountSelectorOpen;
                setAccountSelectorOpen(opening);
                if (opening) {
                  if (!accountRailOpen) railSlide.requestOpen(event.currentTarget);
                  if (accountColumnRef.current) accountColumnRef.current.scrollTop = 0;
                }
              }}
              aria-expanded={accountSelectorOpen}
              aria-controls={accountSelectorOpen ? 'dashboard-account-options' : undefined}
              disabled={accounts.length === 0}
              title={
                accounts.length > 0
                  ? `${selectedAccountNames.join('、')} (${selectedAccountCount}/${accounts.length})`
                  : '还没有账号'
              }
              data-testid="dashboard-rail-account"
              className="dashboard-rail-account"
            >
              <span className="dashboard-rail-account-name">
                {selectedAccountNames[0] ?? (accounts.length > 0 ? '选择账号' : '无账号')}
              </span>
              <span className="dashboard-rail-account-count">
                ({selectedAccountCount}/{accounts.length})
              </span>
            </button>
            {accountSelectorPanel}
          </div>
          <button
            type="button"
            onClick={() => selectActionPanel('studs')}
            aria-pressed={actionPanel === 'studs'}
            data-testid="dashboard-rail-studs"
            className="dashboard-rail-item"
          >
            种公推荐
          </button>
          <button
            type="button"
            onClick={() => selectActionPanel('mothers')}
            aria-pressed={actionPanel === 'mothers'}
            data-testid="dashboard-rail-mothers"
            className="dashboard-rail-item"
          >
            母本缺口
          </button>
          {railToggle}
        </aside>
      ) : null}

      <div
        className={landscape ? 'dashboard-narrow-body' : 'dashboard-body'}
        data-testid="dashboard-main-column"
      >
        {!landscape ? (
          <div className="dashboard-narrow-switch" data-testid="dashboard-action-switch" data-tour="dashboard-actions">
            <SegmentedControl
              label="看板行动"
              value={actionPanel}
              options={[
                { value: 'studs', label: '种公推荐' },
                { value: 'mothers', label: '母本缺口' },
              ]}
              onValueChange={(value) => selectActionPanel(value as 'mothers' | 'studs')}
              optionTestId={(value) => `dashboard-action-${value}`}
              sliderTestId="dashboard-action-slider"
              tone="studio"
              className="w-full"
            />
          </div>
        ) : null}

        <div className="dashboard-narrow-scroll space-y-2">
      {/* 配窝建议是产品亮点（2026-10-25 用户要求放回看板）：直接展示完整摆位与配对，
          不再只给一个「去配窝」入口；收集页的完整视图仍然保留。
          2026-11-22：种公推荐网格已从这里撤掉（去「收集 → 种公」看）。 */}
          <div className="dashboard-panel">
            {noSelectedAccounts ? (
              <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800" data-testid="dashboard-empty-accounts">
                当前未选中任何账号，请先选择账号。
              </p>
            ) : owned.length === 0 ? (
              <p className={`${STUDIO.card} p-4 text-center text-xs text-ink-muted`} data-testid="dashboard-empty-pets">
                {accounts.length === 0 ? '暂无账号数据' : '所选账号暂无精灵'}
              </p>
            ) : null}
            {!landscape || leftCollapsed ? nestPanel : null}
            {landscape && !leftCollapsed ? (
              <div
                ref={setListHost}
                className="dashboard-main-cards"
                data-testid="dashboard-main-cards"
              />
            ) : null}
          </div>
        </div>
      </div>

      <GapFillDialog
        target={gapDialog?.target ?? null}
        fill={gapDialog?.fill ?? null}
        onClose={() => setGapDialog(null)}
        eyebrow={gapDialog?.eyebrow}
        targetReady={selectedGrade != null}
        onGoMarket={() => {
          const target = gapDialog?.target;
          setGapDialog(null);
          if (target) setMarketIntent(gapMarketIntentOf(target));
          onNavigate({ type: 'open-market', view: 'browse' });
        }}
        onPublishDemand={
          gapDialog?.target.gameId != null
            ? () => {
                const target = gapDialog.target;
                if (target.gameId == null) return;
                setDemandDraftIntent({ eggGameId: target.gameId });
                setGapDialog(null);
                onNavigate({ type: 'open-plan-draft' });
              }
            : undefined
        }
        onAddToPlan={
          gapDialog?.canAddToPlan
            ? () => {
                mergeMotherPlan([gapDialog.chainKey]);
                setGapDialog(null);
              }
            : undefined
        }
      />

      {motherDetail ? (
        <HomeMotherDetailDialog
          mother={motherDetail.mother}
          partners={motherDetail.partners}
          currentPets={allPetsForMother.filter(
            (pet) => pet.account === motherDetail.mother.pet?.account,
          )}
          allPets={allPetsForMother}
          currentAccount={motherDetail.mother.pet?.account ?? ''}
          onClose={() => setMotherDetail(null)}
        />
      ) : null}
    </main>
  );
}
