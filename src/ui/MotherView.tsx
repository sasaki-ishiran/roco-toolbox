import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  countTargetMedals,
  DEFAULT_SINGLE_MEDAL,
  targetBodyOfGrade,
  targetVoiceOfGrade,
  type MotherGroup,
  type TargetGrade,
  type TargetMode,
} from '../domain/petFilters';
import type { OwnedPet } from '../domain/types';
import { species as catalogSpecies } from '../data/catalog';
import {
  effectiveMotherVoices,
  isChainCollected as chainCollectedBy,
  isQualifiedMother as isQualifiedMotherBy,
  motherVoicesForMode,
  type MotherCriteria,
} from '../domain/motherCriteria';
import { useLandscape, useViewportWidth, useWideLandscape } from './useWideLandscape';
import { PetAvatar } from './PetAvatar';
import { PetCardLayout, type PetCardStatus } from './PetCardLayout';
import {
  eggGroupRowCapacity,
  packEggGroupsIntoRows,
} from './motherEggGroupPacking';
import { SearchField } from './primitives/SearchField';
import { InlineMultiSelect } from './primitives/InlineMultiSelect';
import { useNoScrollThrough } from './primitives/useNoScrollThrough';
import {
  useCollapsibleRailContext,
  useCollapsibleRailPanel,
} from './primitives/collapsibleRail';
import { useFirstScreenStagger } from './primitives/useStagger';
import { SegmentedControl } from './primitives/SegmentedControl';
import { setPersonalQuery, usePersonalList } from './listViewStore';
import {
  getMotherCriteria,
  setMotherCriteria,
  useMotherCriteria,
} from './motherCriteriaStore';
import { useCoverageFilter } from './coverageFilterStore';
import {
  mergeMotherPlan,
  toggleMotherPlan,
  useMotherPlan,
} from './motherPlanStore';
import { createNaturesResolver, eggNatures } from '../domain/recommendedNatures';
import { useNatureOverrides } from './natureOverrideStore';
import { RecommendedNatureEditor } from './RecommendedNatureEditor';
import { MotherCriteriaMedals, selectedGradesFor } from './MotherCriteriaMedals';
import { findMotherGapFill, type GapFill } from '../domain/gapFill';
import type { MotherNestAccount } from '../domain/motherNest';
import { GapFillDialog, type GapTargetView } from './GapFillDialog';
import { setMarketIntent } from './market/marketIntent';
import { gapMarketIntentOf } from './market/gapMarketIntent';
import { setDemandDraftIntent } from './market/demandDraftIntent';
import { MotherCollectingView } from './plan/MotherCollectingView';
import type { NavigationIntent } from './navigation';
import {
  MOTHER_EDGE_BUFFER_ROWS,
  MOTHER_OVERSCAN_ROWS,
  clampMotherRowWindow,
  computeNextMotherRowWindow,
  fallbackMotherRowMetrics,
  fallbackSectionContentTops,
  findMotherScrollContainer,
  layoutMotherSections,
  measureMotherRowMetrics,
  readWindowScrollY,
  sectionRowWindow,
  sectionWindowPadding,
  visibleMotherRowRangeFromTops,
  type MotherRowMetrics,
} from './motherChainVirtual';

/** 未收集母本的跨号/本号补法摘要（卡片角标与顶部统计共用）。 */
export interface MotherFillRoute {
  /** 真实概率：性格 × 出母 */
  chance: number;
  /** 跨号来源；本号直配为空 */
  sourceAccount?: string;
  /** 本号自己配（true）还是别的号传蛋（false） */
  self: boolean;
}

/** 点「查看」带到精灵背包的筛选：进化链名 + 标签（不再带身高范围，见 jumpBase）。 */
export interface MotherInventoryJump {
  name: string;
  tags: string[];
}

export interface MotherViewProps {
  owned: OwnedPet[];
  /**
   * 全部账号的精灵（账号筛选之前）。
   *
   * 2026-12-05 用户口径：筛选到单个号时，「未收集 / 别的号能补」的卡上，
   * 别的号已经收到同性格合格母本的也要显示绿色——绿色是「已收集」，不是「本号已有」。
   */
  allOwned?: OwnedPet[];
  /** 蛋搜索索引（`egg:<蛋物种 gameId>` → 归属这颗蛋的全部形态名 + 图鉴号） */
  searchIndex: Map<string, string>;
  eggGroupNames: Record<number, string>;
  motherGroups: MotherGroup[];
  mode: TargetMode;
  /** 从收集页直达的状态（未收集 / 收集中 / 已收集）；计划分区独立展示 */
  status?: 'missing' | 'collecting' | 'collected';
  /** 点卡片底部「查看」：带到精灵背包的筛选条件 */
  onOpenInventory?: (jump: MotherInventoryJump) => void;
  /** 母本配窝建议（与看板同一份口径）：未收集卡点开悬浮窗时找「本号直配 / 跨号传蛋」 */
  motherSuggestions?: ReadonlyMap<string, MotherNestAccount>;
  /** 当前选中的号（悬浮窗按号的顺序找线） */
  accountNames?: readonly string[];
  /** 悬浮窗目标卡：目标说明与奖牌图标 */
  gapTarget?: {
    label: string;
    bodyMedal: string | null;
    /** 声音目标标签（+100 / -100 / 婉转声 / 粗嗓门）：悬浮窗按它区分满分与双牌 */
    voiceTarget?: string | null;
    voiceDb: number | null;
    weightPercent: number | null;
  };
  /** 收集中页的返回 / 去换蛋引导 */
  onNavigate?: (intent: NavigationIntent) => void;
  /** 母本页异色条件开启：未收集等目标卡用异色头像，跳转背包带上异色条件。 */
  shinyOnly?: boolean;
  /** 收集页右侧筛选栏是否收起：收起后才考虑把蛋组排成三列（2026-11-21 用户口径） */
  filterCollapsed?: boolean;
  /** 仅限母本：勾选只算母的；取消后公母都算收集。不传时由本组件内部维护。 */
  onlyMother?: boolean;
  onOnlyMotherChange?: (next: boolean) => void;
}

/** 链清单的收/未收开关（2026-10-06 用户拍板：由「只看未收集」开关改成两态分段） */
const CHAIN_FILTERS = [
  { value: 'uncollected', label: '未收集' },
  { value: 'collecting', label: '收集中' },
  { value: 'collected', label: '已收集' },
] as const;
type ChainFilter = (typeof CHAIN_FILTERS)[number]['value'];
/** 没有推荐性格时的稳定空数组：避免每次查表都新建（保持引用一致） */
const EMPTY_NATURES: readonly string[] = [];
/** 空列表 / 缺省 props 的稳定引用：避免 memo 行被「每次新建的 [] / new Map()」打破浅比较 */
const EMPTY_ACCOUNT_NAMES: readonly string[] = [];
const EMPTY_PETS: readonly OwnedPet[] = [];
const EMPTY_EGG_GROUP_LABELS: readonly string[] = [];
const EMPTY_SUGGESTIONS: ReadonlyMap<string, MotherNestAccount> = new Map();

/** 2026-12-02: 未收集/已收集排序档位（收集中不改） */
const SORT_OPTIONS = [
  { value: 'group', label: '按蛋组' },
  { value: 'number', label: '按图鉴号' },
] as const;
type ChainSort = (typeof SORT_OPTIONS)[number]['value'];

/** 首帧 / 无布局环境下的视口高度（jsdom 默认 768） */
function readViewportHeight(): number {
  if (typeof window === 'undefined') return 768;
  return window.innerHeight || 768;
}
/**
 * 首次提交（及筛选/排序/搜索签名切换的第一次提交）先挂的种子行数：
 * 只挂 2 行立即有内容，紧接着的 useLayoutEffect 在**绘制前**按实测可见范围 + overscan
 * 重算窗口。这样竖屏列表起点在筛选栏下方时，不会先按「列表贴顶」多挂几十张又裁掉。
 */
const MOTHER_SEED_ROWS = 2;
/** 母本整屏 stagger 用连续 delay（0,35,70,…）；不沿用其它页的 12 步封顶 */
const MOTHER_STAGGER_MAX_DELAY_STEPS = Number.POSITIVE_INFINITY;

/**
 * 母本视角：
 *
 * - **已收集**：按满分四档各自一节（与看板的四档计数同口径），行是两列紧凑卡（PetCard）；
 * - **计划收集**：用户从「待补齐母本」里挑出来的待办（存 localStorage / 随备份走），
 *   自动判定达成（该链已有合格母本）并支持「清除已达成」；
 * - **待补齐母本**：所有还没有合格母本的链（无母本 ∪ 有母本但不够档），
 *   默认收起、可搜索、勾选即加入计划；
 * - **收集中**（2026-11-20 好友 UI）：挑中的链按收集计划卡展示求蛋进度，
 *   与小组需求联动，可直接发布 / 查看。
 */
export function MotherView({
  owned,
  allOwned,
  searchIndex,
  eggGroupNames,
  motherGroups,
  mode,
  status,
  onOpenInventory,
  motherSuggestions,
  accountNames = EMPTY_ACCOUNT_NAMES,
  gapTarget,
  onNavigate,
  shinyOnly = false,
  filterCollapsed = false,
  onlyMother,
  onOnlyMotherChange,
}: MotherViewProps) {
  /** 「仅限母本」：默认勾选（沿用只算母本的口径）；取消后公母都算收集。 */
  const [innerOnlyMother, setInnerOnlyMother] = useState(true);
  const effectiveOnlyMother = onlyMother ?? innerOnlyMother;
  const changeOnlyMother = onOnlyMotherChange ?? setInnerOnlyMother;
  const railPanelRef = useRef<HTMLDivElement>(null);
  const railSlide = useCollapsibleRailContext();
  useCollapsibleRailPanel(railPanelRef);
  /** 「未收集母本怎么补」悬浮窗（2026-11-19 用户口径）：与看板共用同一块内容 */
  const [gapDialog, setGapDialog] = useState<{ chainKey: string; target: GapTargetView; fill: GapFill } | null>(
    null,
  );
  const plan = useMotherPlan();
  const criteria = useMotherCriteria();
  /** 母本页目标奖牌右上角的真实数量：只数当前账号下、当前异色口径内的母本。 */
  const medalCounts = useMemo(() => countTargetMedals(owned, mode, '母'), [owned, mode]);
  /**
   * 2026-12-02 用户口径：母本达标判定与看板「目标奖牌组合」共用同一档。
   * 共享档位为空（旧数据 / 云端清空）时才回退到母本自己的旧口径。
   */
  const coverageFilter = useCoverageFilter();
  const sharedGrade: TargetGrade | null =
    mode === 'single'
      ? (coverageFilter.singleMedal ?? DEFAULT_SINGLE_MEDAL)
      : (coverageFilter.grades[0] ?? null);
  const natureOverrides = useNatureOverrides();
  /** 推荐性格解析器：蛋覆盖 → 图鉴 PVP → 种族值兜底（与小组同一口径） */
  const naturesOf = useMemo(
    () => createNaturesResolver({ species: catalogSpecies, overrides: natureOverrides }),
    [natureOverrides],
  );
  const [natureEditorOpen, setNatureEditorOpen] = useState(false);
  // 搜索是本次会话的临时查看条件（切页保留、重启清空）
  const query = usePersonalList('mothers').query;
  const setQuery = (value: string) => setPersonalQuery('mothers', value);
  // 默认看「未收集」（待补齐才是主场景；看板「母本全收集」卡跳过来也是它）
  const [chainFilter, setChainFilter] = useState<ChainFilter>('uncollected');
  /** 2026-12-02: 排序档位，默认按蛋组（原行为） */
  const [chainSort, setChainSort] = useState<ChainSort>('group');
  /** 宽横屏：决定筛选栏宽度（右栏 22rem 固定宽度），与行级窗口无关 */
  const wideLandscape = useWideLandscape();
  /** 2026-12-02 整块打包：横屏每行容量按可用宽度反推，竖屏固定 4 */
  const landscape = useLandscape();
  /* 窗口变化要重算每行容量（REV RV-2）：不能只在渲染那一下读 innerWidth */
  const viewportWidth = useViewportWidth();
  /** 2026-12-05：展开筛选时左侧只剩约 2/3（手机横屏）或扣掉 22rem 右栏（宽屏），
      容量要按左栏实际宽度算，否则卡片被压到 50px 宽。 */
  const filterRailWidth = wideLandscape ? 22 * 16 : viewportWidth / 3;
  const usableForCards = landscape && !filterCollapsed
    ? Math.max(0, viewportWidth - filterRailWidth)
    : viewportWidth;
  /** 大横屏（≥1200px）：母本卡片整体等比放大 1.5 倍，列数按放大后的卡宽反推。 */
  const bigWide = landscape && viewportWidth >= 1200;
  const cardBaseWidth = bigWide ? 135 : 90;
  /** 排版容量：按左栏实际宽度算，展开筛选时少排几列，卡片不被压扁。
      分段打包与标题列数也必须用这一份当前容量：展开筛选后若沿用整屏容量，
      一行会塞进超过左栏容量的蛋组，组标题被挤在一起、与下方卡片列对不齐。 */
  const eggGroupCapacity = eggGroupRowCapacity({ landscape, viewportWidth: usableForCards, baseCardWidth: cardBaseWidth });

  // 收集页的「未收集 / 收集中 / 已收集」直达：同步到本页的状态开关
  useEffect(() => {
    if (status === 'missing') setChainFilter('uncollected');
    else if (status === 'collecting') setChainFilter('collecting');
    else if (status === 'collected') setChainFilter('collected');
  }, [status]);

  /**
   * 声音选项随目标模式联动（2026-10-05 用户拍板）：
   * 追满分 → +100 / -100；追双牌 → 婉转声 / 粗嗓门。
   * 模式切换后若旧选择与此模式无交集，重置为该模式的默认全选（避免隐藏选项仍在暗中过滤）。
   */
  const modeVoices = motherVoicesForMode(mode);
  const activeVoices = effectiveMotherVoices(criteria.voices, mode);
  useEffect(() => {
    if (criteria.voices.length > 0 && !criteria.voices.some((voice) => modeVoices.includes(voice))) {
      setMotherCriteria({ ...getMotherCriteria(), voices: [...modeVoices] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  /**
   * 统一的「母本达标 = 已收集」口径（2026-10-05 用户拍板）。
   *
   * 定义本身在领域层 `src/domain/motherCriteria.ts`（看板「母本全收集」卡共用同一份），
   * 这里只是把当前模式下的有效声音选择传进去。
   */
  /**
   * 判定条件里唯一会随「换奖牌档位」变的是 `grades`。
   *
   * 2026-12-02 回归：下面这些 useMemo 的依赖里只有 `criteria`（母本自己的 store），
   * 而换档只写 `coverageFilter.grades`，于是顶部摘要（渲染期现算）变了、
   * 未收集 / 已收集清单（走 useMemo）还停在旧档位。
   * 把条件本身做成按档位重算的 memo，再让清单依赖它，就不会再漏一处。
   */
  const effectiveCriteria: MotherCriteria = useMemo(
    () => ({
      bodies: criteria.bodies,
      voices: activeVoices,
      grades: sharedGrade ? [sharedGrade] : criteria.grades,
      targetMode: mode,
      recommendedNatures: criteria.recommendedNatures === true,
    }),
    // activeVoices 由 criteria.voices + mode 派生，直接用它当依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [criteria, activeVoices.join(','), sharedGrade, mode],
  );
  const isQualifiedMother = (pet: OwnedPet): boolean =>
    isQualifiedMotherBy(pet, effectiveCriteria, naturesOf, effectiveOnlyMother);
  const isChainCollected = (group: MotherGroup): boolean =>
    chainCollectedBy(group, owned, effectiveCriteria, naturesOf, effectiveOnlyMother);

  /**
   * 「查看」带到精灵背包的公共条件：按钮上显示的那一档奖牌（强制单选）。
   *
   * 体型按**奖牌 或 身高到顶 / 到底**取并集，与母本达标口径（`breedingBodyGradeOf`）一致：
   * - 有奖牌：真实数据里存在身高不是 100% / 0% 的个体（如大块头 98.48%），只按身高筛会漏；
   * - 无奖牌：身高 100% / 0% 也算大块头 / 小不点，只按奖牌标签筛会漏。
   * 两个标签同属 body 类，`filterByTags` 内取并集，所以不再额外设身高范围。
   */
  const jumpBase = useMemo(() => {
    const grade: TargetGrade = sharedGrade ?? selectedGradesFor(criteria, mode)[0] ?? '大婉';
    const body = targetBodyOfGrade(grade);
    const rawVoice = targetVoiceOfGrade(grade);
    const voice = mode === 'perfect' && rawVoice ? (rawVoice === '婉转声' ? '+100' : '-100') : rawVoice;
    const heightTag = body === '大块头' ? 'body:满身高' : 'body:零身高';
    return {
      tags: [
        ...(effectiveOnlyMother ? ['gender:母'] : []),
        ...(shinyOnly ? ['shiny:异色'] : []),
        ...(body ? [`body:${body}`, heightTag] : []),
        ...(voice ? [`voice:${voice}`] : []),
      ],
    };
  }, [criteria, mode, sharedGrade, shinyOnly, effectiveOnlyMother]);

  const plannedSet = useMemo(() => new Set(plan), [plan]);

  const targetBody = criteria.bodies.includes('小不点') && !criteria.bodies.includes('大块头')
    ? '小不点'
    : '大块头';
  const targetVoice =
    mode === 'perfect'
      ? activeVoices.includes('-100') && !activeVoices.includes('+100')
        ? '-100'
        : '+100'
      : activeVoices.includes('粗嗓门') && !activeVoices.includes('婉转声')
        ? '粗嗓门'
        : '婉转声';

  /**
   * 每颗蛋的推荐性格：**一次建表**，行渲染 / 缺口汇总 / 悬浮窗都查这一份
   * （2026-11-25 P3：原来每渲染一次就按行现算一遍 `eggNatures`，
   * `defaultEggNatures` 内部是 665 条线性扫，165 行一帧 11～21ms；
   * 见 docs/分析-收集页卡顿-2026-11-25.md）。
   */
  const naturesByEgg = useMemo(() => {
    const map = new Map<number, readonly string[]>();
    for (const group of motherGroups) {
      map.set(group.eggGameId, eggNatures(catalogSpecies, group.eggGameId, natureOverrides));
    }
    return map;
  }, [motherGroups, natureOverrides]);
  const naturesOfEgg = useCallback(
    (eggGameId: number): readonly string[] => naturesByEgg.get(eggGameId) ?? EMPTY_NATURES,
    [naturesByEgg],
  );

  const missingNaturesByEgg = useMemo(() => {
    const map = new Map<number, readonly string[]>();
    for (const group of motherGroups) {
      const natures = naturesByEgg.get(group.eggGameId) ?? EMPTY_NATURES;
      map.set(
        group.eggGameId,
        natures.filter(
          (nature) =>
            !group.memberIndexes.some(
              (index) =>
                owned[index]?.nature === nature &&
                isQualifiedMother(owned[index]),
            ),
        ),
      );
    }
    return map;
  }, [motherGroups, owned, effectiveCriteria, naturesOf, naturesByEgg, effectiveOnlyMother]);

  /** 物种 → 图鉴条目：按蛋血脉归拢「别的号已收的性格」时要用 */
  const speciesByGameId = useMemo(
    () => new Map(catalogSpecies.map((entry) => [entry.gameId, entry])),
    [],
  );

  /**
   * 别的号已收的性格（2026-12-05 用户口径）。
   *
   * 账号筛选只剩本号时，未收集卡（多是「别的号能补」）按现状会把所有性格都画成灰色；
   * 但绿色表达的是「这个性格已经有合格母本」，别的号收到了就不该再算没有。
   * 按蛋血脉一次汇总，卡片渲染时直接查表，不在渲染期逐只扫。
   */
  const collectedNaturesAnyAccount = useMemo(() => {
    const map = new Map<number, Set<string>>();
    for (const pet of allOwned ?? owned) {
      const eggGameId = speciesByGameId.get(pet.gameId)?.eggGameId;
      if (eggGameId == null) continue;
      if (!isQualifiedMotherBy(pet, effectiveCriteria, naturesOf, effectiveOnlyMother)) continue;
      if (!pet.nature) continue;
      const bucket = map.get(eggGameId) ?? new Set<string>();
      bucket.add(pet.nature);
      map.set(eggGameId, bucket);
    }
    return map;
  }, [allOwned, owned, speciesByGameId, effectiveCriteria, naturesOf, effectiveOnlyMother]);

  /** 搜索（进化链全员命中）+ 蛋组筛选：同时作用于已收集 / 计划 / 待补齐 */
  const keyword = query.trim().toLowerCase();
  const [eggGroupFilter, setEggGroupFilter] = useState<string[]>([]);
  /** 空态判断用：有没有主动筛过（决定「清除筛选」是否可点） */
  const hasFilter = keyword.length > 0 || eggGroupFilter.length > 0;

  /** 蛋组筛选选项：按母本链实际覆盖的蛋组给（带链数） */
  const eggGroupOptions = useMemo(() => {
    const counts = new Map<number, number>();
    for (const group of motherGroups) {
      for (const groupId of group.eggGroups) counts.set(groupId, (counts.get(groupId) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([groupId, count]) => ({
        value: String(groupId),
        label: `${eggGroupNames[groupId] ?? `蛋组${groupId}`} (${count})`,
      }));
  }, [motherGroups, eggGroupNames]);

  const matchedGroups = useMemo(
    () =>
      motherGroups.filter((group) => {
        if (keyword) {
          const text =
            searchIndex.get(group.chainKey) ??
            `${group.formLabel} ${group.number}`.toLowerCase();
          if (!text.includes(keyword)) return false;
        }
        if (eggGroupFilter.length > 0) {
          const picked = new Set(eggGroupFilter);
          if (!group.eggGroups.some((groupId) => picked.has(String(groupId)))) return false;
        }
        return true;
      }),
    [motherGroups, keyword, searchIndex, eggGroupFilter],
  );

  /**
   * 归属这颗蛋的合格母本（可能多只，含火神这类已进化形态）。
   * 预计算成 Map：行组件拿到的数组引用稳定，React.memo 才不会被「每次渲染新 filter 数组」打破。
   */
  const mothersByChain = useMemo(() => {
    const map = new Map<string, OwnedPet[]>();
    for (const group of motherGroups) {
      map.set(
        group.chainKey,
        group.memberIndexes.map((i) => owned[i]).filter((pet) => pet != null && isQualifiedMother(pet)),
      );
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [motherGroups, owned, effectiveCriteria, naturesOf, effectiveOnlyMother]);

  /** 每张卡的蛋组名标签：同样预计算成稳定数组（memo 行浅比较需要） */
  const eggGroupLabelsByChain = useMemo(() => {
    const map = new Map<string, readonly string[]>();
    for (const group of motherGroups) {
      map.set(
        group.chainKey,
        group.eggGroups.map((groupId) => eggGroupNames[groupId] ?? `蛋组${groupId}`),
      );
    }
    return map;
  }, [motherGroups, eggGroupNames]);

  /** 命中链总数 / 已收集数（列表顶部给一行整体进度）：memo 化，点计划等交互不重复过滤判定 */
  const collectedChainCount = useMemo(
    () => matchedGroups.filter(isChainCollected).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [matchedGroups, owned, effectiveCriteria, naturesOf, effectiveOnlyMother],
  );

  /**
   * 未收集母本的可补路线（2026-11-24 用户口径，A+B）：
   *
   * - 账号筛选只决定“看哪个号”，不能决定“谁能补”；建议本身已经用全部账号算过，
   *   这里按选中的目标号汇总；
   * - 本号直配（pairings）和跨号传蛋（tasks）都算可补；同一条蛋取概率最高的一条；
   * - “其他号可补”只数跨号来源，用于顶部统计；卡片角标本号/跨号都显示。
   */
  const accountKey = accountNames.join('\u0000');
  const fillRoutes = useMemo(() => {
    const map = new Map<number, MotherFillRoute>();
    const suggestions = motherSuggestions ?? EMPTY_SUGGESTIONS;
    for (const account of accountKey ? accountKey.split('\u0000') : []) {
      const entry = suggestions.get(account);
      if (!entry) continue;
      for (const pairing of entry.pairings) {
        const current = map.get(pairing.eggGameId);
        if (!current || pairing.motherGain > current.chance) {
          map.set(pairing.eggGameId, { chance: pairing.motherGain, self: true });
        }
      }
      // 低概率、以及窝位排不下的本号线也算可补（2026-12-05：有配法就算）
      for (const pairing of [...(entry.lowPairings ?? []), ...(entry.noRoomPairings ?? [])]) {
        const current = map.get(pairing.eggGameId);
        if (!current || pairing.motherGain > current.chance) {
          map.set(pairing.eggGameId, { chance: pairing.motherGain, self: true });
        }
      }
      for (const task of entry.tasks) {
        const current = map.get(task.eggGameId);
        if (!current || task.chance > current.chance) {
          map.set(task.eggGameId, {
            chance: task.chance,
            sourceAccount: task.sourceAccount,
            self: false,
          });
        }
      }
      // 只能求助的线也是「有配法」：少母蛋概率低，但仍要标可补
      for (const help of entry.helps) {
        const chance = help.bestNatureChance * help.femaleChance;
        const current = map.get(help.eggGameId);
        if (!current || chance > current.chance) {
          map.set(help.eggGameId, { chance, self: help.mother != null });
        }
      }
    }
    return map;
  }, [motherSuggestions, accountKey]);

  /** 当前筛选下未收集、且其他号有跨号传蛋线的蛋数（同一条蛋只算一次） */
  /** 当前筛选下未收集、且别的号有可补路线的蛋数（低概率 / 只能求助也算，同一条蛋只算一次） */
  const otherFillCount = useMemo(() => {
    const uncollected = new Set(
      matchedGroups.filter((group) => !isChainCollected(group)).map((group) => group.eggGameId),
    );
    let count = 0;
    for (const [eggGameId, route] of fillRoutes) {
      if (!route.self && uncollected.has(eggGameId)) count += 1;
    }
    return count;
  }, [fillRoutes, matchedGroups, owned, effectiveCriteria, naturesOf, effectiveOnlyMother]);

  /**
   * 链清单（按蛋组分区、图鉴号排序；每行四张精灵卡）：
   * 按**主蛋组**（链的最小可孵蛋组）分区，组内按图鉴号排序；每条链一行。
   */
  const chainSections = useMemo(() => {
    /**
     * 分母口径（2026-11-22 用户拍板，未收集 / 已收集共用）：
     * - 分母 = **该蛋组内有多少只精灵**（按链算，不按性格分摊），不是"当前筛出来几条"；
     * - 开了「只算推荐性格」→ 分母只算**有推荐性格的精灵**；
     * - 分子 = 该蛋组**实际已收集**的数量，与筛选无关。
     */
    const recommendedOnly = criteria.recommendedNatures === true;
    const hasNatureTarget = (group: MotherGroup) => naturesOfEgg(group.eggGameId).length > 0;
    const byNumber = (a: MotherGroup, b: MotherGroup) =>
      a.number.localeCompare(b.number) || a.formLabel.localeCompare(b.formLabel);
    const sections: Array<{
      groupId: number;
      label: string;
      /** 这一行是不是由多个小蛋组共享（合并行不写「组名 + 组名」） */
      merged: boolean;
      /** 行内每个蛋组各自的名称与计数：合并行的计数落在各组第一张卡上 */
      parts: Array<{ groupId: number; name: string; collected: number; total: number }>;
      collected: number;
      total: number;
      groups: MotherGroup[];
    }> = [];
    const rowsOf = (all: MotherGroup[]) =>
      all.filter((group) =>
        chainFilter === 'collected' ? isChainCollected(group) : !isChainCollected(group),
      );
    if (chainSort === 'number') {
      // 2026-12-02「按图鉴号」：打散蛋组分区，整列按图鉴号升序
      const rows = rowsOf(matchedGroups);
      if (rows.length > 0) {
        sections.push({
          groupId: -1,
          label: '全部（按图鉴号）',
          merged: false,
          parts: [
            {
              groupId: -1,
              name: '全部（按图鉴号）',
              collected: matchedGroups.filter(isChainCollected).length,
              total: recommendedOnly ? matchedGroups.filter(hasNatureTarget).length : matchedGroups.length,
            },
          ],
          collected: matchedGroups.filter(isChainCollected).length,
          total: recommendedOnly ? matchedGroups.filter(hasNatureTarget).length : matchedGroups.length,
          groups: [...rows].sort(byNumber),
        });
      }
    } else {
      /**
       * 按主蛋组分区 + 整块打包（2026-12-02 用户口径）：
       * **未收集 / 已收集两档共用同一套规则** —— 相邻小组共享一行、大组独占多行；
       * 容量与计数都按「本档命中多少条」算（已收集时命中 = 已收集条数，
       * 一条都没收集的组不占位）。按图鉴号分支在上面保持原样。
       */
      const byGroup = new Map<number, MotherGroup[]>();
      for (const group of matchedGroups) {
        const primary = group.eggGroups[0];
        if (primary === undefined) continue;
        const bucket = byGroup.get(primary) ?? [];
        bucket.push(group);
        byGroup.set(primary, bucket);
      }
      const orderedGroups = [...byGroup.entries()].sort((a, b) => a[0] - b[0]);
      /** 每个蛋组在本档下要显示的条数：未收集 = 未收集条数，已收集 = 已收集条数 */
      const matchCounts = new Map(
        orderedGroups.map(([groupId, all]) => [groupId, rowsOf(all).length] as const),
      );
      const packedRows = packEggGroupsIntoRows(
        orderedGroups.map(([groupId]) => ({ groupId, count: matchCounts.get(groupId) ?? 0 })),
        eggGroupCapacity,
        // 2026-12-02 用户口径：少数蛋组先凑到一起，不受编号顺序限制，仍守整块规则
        { preferFewFirst: true },
      );
        /**
         * 构造一个 section：groupIds 为行内出现的蛋组（按首次顺序）。
         *
         * 2026-12-02 用户口径（合并行标题）：**不写成「组名 + 组名」**，
         * 每个蛋组各带自己的计数「组名 x/y」，用「·」连接；
         * 合并行的计数已经写在标题里，右侧不再重复整行合计。
         */
        const sectionOf = (rowGroupIds: number[]) => {
          const chains: MotherGroup[] = [];
          const parts = rowGroupIds.map((groupId) => {
            const all = byGroup.get(groupId) ?? [];
            const matching = rowsOf(all);
            const groupCollected = all.filter(isChainCollected).length;
            // 组内按图鉴号升序；多个蛋组按行内顺序拼接（2026-12-02 口径）
            chains.push(...[...matching].sort(byNumber));
            return {
              groupId,
              name: eggGroupNames[groupId] ?? `蛋组${groupId}`,
              collected: groupCollected,
              total: recommendedOnly ? all.filter(hasNatureTarget).length : all.length,
            };
          });
          return {
            groupId: rowGroupIds[0],
            // 2026-12-02 用户口径：合并行**标题**里写每组自己的 x/y；卡片上只留组名
            label:
              parts.length > 1
                ? parts.map((part) => `${part.name} ${part.collected}/${part.total}`).join(' · ')
                : parts[0].name,
            merged: parts.length > 1,
            parts,
            collected: parts.reduce((sum, part) => sum + part.collected, 0),
            total: parts.reduce((sum, part) => sum + part.total, 0),
            groups: chains,
          };
        };
        // 大组 (>容量) 连续多行合并成一个 section（渲染层再按容量切成 4+1 两行），
        // 小组合并的单行各自成一个 section。
        let pending: number[] | null = null;
        let pendingIds: number[] = [];
        const flushPending = () => {
          if (pending) sections.push(sectionOf(pendingIds));
          pending = null;
          pendingIds = [];
        };
        for (const row of packedRows) {
          if (row.length === 0) continue;
          const ids = [...new Set(row.map((item) => item.groupId))];
          const isLargeChunk = ids.length === 1 && (matchCounts.get(ids[0]) ?? 0) > eggGroupCapacity;
          if (isLargeChunk) {
            if (pending && pendingIds[0] === ids[0]) {
              pendingIds.push(...ids.slice(1));
            } else {
              flushPending();
              pending = ids;
              pendingIds = [...ids];
            }
          } else {
            flushPending();
            sections.push(sectionOf(ids));
          }
        }
        flushPending();
    }
    return sections;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchedGroups, chainFilter, chainSort, owned, effectiveCriteria, naturesOf, natureOverrides, eggGroupNames, eggGroupCapacity, effectiveOnlyMother]);

  /**
   * 2026-12-19 PERF3：长列表行级虚拟化（替代 2026-11-25 的「首帧 2 组 + 骨架，空闲补齐」）。
   *
   * - 所有分区外壳/标题照旧渲染（数量 = 蛋组数，量级 10 来个）；
   * - 每个分区只挂落在全局行窗口内的卡片，其余行用 ul 上下 padding 等高占位；
   * - 按蛋组 / 按图鉴号两种排序共用同一套窗口（按图鉴号只有一个分区，198 行也只挂窗口行）；
   * - 筛选/排序/搜索签名一变，渲染期直接重置成首屏窗口（同旧 PERF-01 写法），第一次提交就有界。
   */
  const sectionsKey = `${chainFilter}|${chainSort}|${keyword}|${eggGroupFilter.join(',')}`;
  const chainColumns = Math.max(1, eggGroupCapacity);
  const { sections: sectionLayouts, totalRows } = useMemo(
    () => layoutMotherSections(chainSections.map((section) => section.groups.length), chainColumns),
    [chainSections, chainColumns],
  );
  const layoutSignature = `${sectionsKey}|${chainColumns}|${sectionLayouts.map((item) => item.rows).join('.')}`;
  /**
   * 屏幕级 stagger（2026-12-19 PERF3 修复轮）：
   * - `staggerScreenKey` 只在列表内容/布局换新屏时变（筛选/排序/搜索/列数/数据分布）；
   *   滚动只平移窗口、点计划只改一行，都不变。
   * - trigger 用 `staggerSettled.epoch`，不是 screenKey 本身：新屏第一次提交只挂 2 行种子，
   *   必须等 layout effect 把窗口扩到「可见行 + overscan」并把 rowWindow 与 epoch 一起提交后
   *   才播放，避免在种子上先播一轮、扩展后的屏内卡片永远不播。
   * - `enabled` 在当前屏尚未结算时为 false（hook 直接 return，不把种子节点记进 seen）；
   * - 滚动平移不结算 epoch，所以滚出来新挂的行不播。
   */
  const staggerScreenKey = `${layoutSignature}|${totalRows}|${chainSections.reduce(
    (sum, section) => sum + section.groups.length,
    0,
  )}`;
  const [staggerSettled, setStaggerSettled] = useState<{ key: string | null; epoch: number }>({
    key: null,
    epoch: 0,
  });
  const staggerScreenRef = useRef<string | null>(null);
  const staggerRootRef = useFirstScreenStagger<HTMLDivElement>(staggerSettled.epoch, {
    // 新屏结算（epoch 变化）时清空已播记录，整屏可见卡重播一次；同一 epoch 内已播节点不重播
    replayOnTrigger: true,
    maxDelaySteps: MOTHER_STAGGER_MAX_DELAY_STEPS,
    enabled: staggerSettled.key === staggerScreenKey && staggerSettled.epoch > 0,
  });

  const listActive = chainFilter !== 'collecting' && chainSections.length > 0;
  const metricsKey = `${bigWide ? 'big' : 'std'}|${chainColumns}`;
  const fallbackMetrics = fallbackMotherRowMetrics(bigWide);
  const [measuredMetrics, setMeasuredMetrics] = useState<{ key: string; metrics: MotherRowMetrics } | null>(null);
  const rowMetrics =
    measuredMetrics && measuredMetrics.key === metricsKey ? measuredMetrics.metrics : fallbackMetrics;
  const { stride, gap } = rowMetrics;

  const [rowWindow, setRowWindow] = useState<{ key: string; startRow: number; endRow: number }>(() => ({
    key: sectionsKey,
    startRow: 0,
    endRow: Math.min(totalRows, MOTHER_SEED_ROWS),
  }));
  const rowWindowStale = rowWindow.key !== sectionsKey;
  let activeRowWindow: { startRow: number; endRow: number };
  if (rowWindowStale) {
    // 渲染期同步调整 state：这次按旧窗口的渲染结果被丢弃，第一次提交只挂种子行，
    // 随后 useLayoutEffect 在绘制前按新布局实测展开到「可见行 + overscan」。
    activeRowWindow = { startRow: 0, endRow: Math.min(totalRows, MOTHER_SEED_ROWS) };
    setRowWindow({ key: sectionsKey, ...activeRowWindow });
  } else {
    activeRowWindow = clampMotherRowWindow(rowWindow, totalRows);
  }

  const listRef = useRef<HTMLElement | null>(null);
  const sectionElsRef = useRef<Array<HTMLElement | null>>([]);
  const lastScrollEventRef = useRef<Event | null>(null);
  const geometryRef = useRef<{
    signature: string;
    scroller: HTMLElement | null;
    hasLayout: boolean;
    tops: number[];
  } | null>(null);
  /**
   * 滚动 rAF 回调读的最新**已提交**渲染参数（回调本身保持稳定，不随每次渲染重建监听）。
   * 注意只能在 commit 后的 useLayoutEffect 里更新，不能在渲染期直接写：
   * concurrent 渲染可能被中断/重放，渲染期写 ref 会让滚动回调读到没上屏的窗口。
   */
  const liveRef = useRef({
    active: listActive,
    layouts: sectionLayouts,
    totalRows,
    stride,
    gap,
    sectionsKey,
    layoutSignature,
    screenKey: staggerScreenKey,
    window: activeRowWindow,
  });

  /**
   * 读当前滚动位置与分区内容坐标，按需平移窗口。
   * 分区坐标缓存：窗口变化只改 padding，分区总高守恒 → 坐标不变，滚动时不需要反复量 rect；
   * 可见范围仍在窗口缓冲内时完全 return（不 setState）。
   */
  const syncWindow = useCallback((force: boolean) => {
    const live = liveRef.current;
    if (!live.active || live.totalRows <= 0) return;
    const listEl = listRef.current;
    if (!listEl) return;
    /** 只在布局强制同步（挂载/换屏/列数变化）时结算屏幕 stagger；滚动 false 不结算 */
    const screenNeedsStagger = force && staggerScreenRef.current !== live.screenKey;
    const settleStaggerScreen = () => {
      if (!screenNeedsStagger) return;
      staggerScreenRef.current = live.screenKey;
      setStaggerSettled((prev) => ({ key: live.screenKey, epoch: prev.epoch + 1 }));
    };
    const scroller = findMotherScrollContainer(listEl);
    const hasLayout = listEl.getBoundingClientRect().height > 0;
    const signature = `${live.layoutSignature}|${live.stride}|${live.gap}|${hasLayout ? 'dom' : 'fallback'}`;
    const cached = geometryRef.current;
    let tops: number[];
    if (cached && cached.signature === signature && cached.scroller === scroller) {
      tops = cached.tops;
    } else {
      if (hasLayout) {
        // 内容坐标：分区 ul 的顶边（= 该分区第 0 行的理论顶边；padding 只是把窗口首行往下推，
        // 不会移动 ul 自身顶边）+ 滚动偏移。与当前窗口/padding 无关，所以可跨滚动缓存。
        const base = scroller
          ? scroller.scrollTop - scroller.getBoundingClientRect().top
          : readWindowScrollY();
        tops = live.layouts.map((_, index) => {
          const el = sectionElsRef.current[index];
          const ul = el?.querySelector('ul') as HTMLElement | null;
          if (!ul) return Number.NaN;
          return ul.getBoundingClientRect().top + base;
        });
        if (tops.some((value) => !Number.isFinite(value))) {
          tops = fallbackSectionContentTops(live.layouts, live.stride, live.gap);
        }
      } else {
        tops = fallbackSectionContentTops(live.layouts, live.stride, live.gap);
      }
      geometryRef.current = { signature, scroller, hasLayout, tops };
    }
    const viewportHeight = scroller ? scroller.clientHeight || readViewportHeight() : readViewportHeight();
    const viewTop = scroller ? scroller.scrollTop : readWindowScrollY();
    const viewBottom = viewTop + viewportHeight;
    let visible = visibleMotherRowRangeFromTops(
      tops,
      live.layouts,
      viewTop,
      viewBottom,
      live.stride,
      live.gap,
      live.totalRows,
    );
    if (!visible) {
      // 视口滚过列表末尾（或列表完全在屏外）：只有越过末尾才切到最后一行附近，其余保留当前窗口
      const lastTop = tops[tops.length - 1];
      const lastLayout = live.layouts[live.layouts.length - 1];
      const contentBottom =
        lastLayout && Number.isFinite(lastTop)
          ? lastTop + lastLayout.rows * live.stride - live.gap
          : Number.NaN;
      if (Number.isFinite(contentBottom) && viewTop >= contentBottom) {
        visible = { start: Math.max(0, live.totalRows - 1), end: live.totalRows };
      } else {
        settleStaggerScreen();
        return;
      }
    }
    const current = { startRow: live.window.startRow, endRow: live.window.endRow };
    const next = computeNextMotherRowWindow(current, visible, live.totalRows, {
      force,
      overscan: MOTHER_OVERSCAN_ROWS,
      edgeBuffer: MOTHER_EDGE_BUFFER_ROWS,
    });
    if (next.startRow !== current.startRow || next.endRow !== current.endRow) {
      setRowWindow((prev) =>
        prev.key === live.sectionsKey ? { ...prev, startRow: next.startRow, endRow: next.endRow } : prev,
      );
    }
    // 与上面的 setRowWindow 同一批提交：新屏第一次有 DOM 的提交就是最终窗口 + 新 epoch
    settleStaggerScreen();
  }, []);

  /** 每次 commit 后把「已提交的窗口/布局参数」同步给滚动/测量回调 */
  useLayoutEffect(() => {
    liveRef.current = {
      active: listActive,
      layouts: sectionLayouts,
      totalRows,
      stride,
      gap,
      sectionsKey,
      layoutSignature,
      screenKey: staggerScreenKey,
      window: activeRowWindow,
    };
  });

  /**
   * 布局/数据变化后：先实测首行高度与 computed rowGap（与 fallback/当前值不同则更新 stride，
   * 下一次提交按新 stride 重算 padding 后本 effect 会再跑），再按当前滚动位置强制同步窗口。
   * 覆盖：首次挂载、筛选/排序/搜索、转屏、筛选栏收起展开改变列数、数据量变化。
   */
  useLayoutEffect(() => {
    if (!listActive) {
      // 收集中 / 空态没有行窗口扩展：DOM 已是本屏最终形态，直接结算屏幕 stagger
      if (staggerScreenRef.current !== staggerScreenKey) {
        staggerScreenRef.current = staggerScreenKey;
        setStaggerSettled((prev) => ({ key: staggerScreenKey, epoch: prev.epoch + 1 }));
      }
      return;
    }
    const measured = measureMotherRowMetrics(listRef.current, bigWide);
    if (
      measured &&
      (Math.abs(measured.height - rowMetrics.height) > 0.5 ||
        Math.abs(measured.gap - rowMetrics.gap) > 0.5)
    ) {
      setMeasuredMetrics({ key: metricsKey, metrics: measured });
      return;
    }
    // 布局 / 数据变化后分区坐标可能变（标题换行、字体、列数），强制同步前先让坐标缓存失效
    geometryRef.current = null;
    syncWindow(true);
  }, [
    listActive,
    sectionsKey,
    chainColumns,
    totalRows,
    layoutSignature,
    stride,
    gap,
    bigWide,
    metricsKey,
    rowMetrics.height,
    rowMetrics.gap,
    staggerScreenKey,
    syncWindow,
  ]);

  /**
   * 滚动监听：竖屏滚 window，横屏/桌面滚 `.collection-main`。
   * scroll 不冒泡但 document 捕获阶段能收到内部滚动；rAF 节流合并滚动事件；
   * resize / orientationchange / ResizeObserver 强制重算。
   */
  useEffect(() => {
    if (!listActive) return undefined;
    let frameHandle: number | null = null;
    let frameIsTimeout = false;
    let pendingForce = false;
    const run = () => {
      frameHandle = null;
      const force = pendingForce;
      pendingForce = false;
      syncWindow(force);
    };
    const requestSync = (force: boolean) => {
      pendingForce = pendingForce || force;
      if (force) geometryRef.current = null;
      if (frameHandle !== null) return;
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        frameIsTimeout = false;
        frameHandle = window.requestAnimationFrame(run);
      } else {
        frameIsTimeout = true;
        frameHandle = window.setTimeout(run, 0);
      }
    };
    const handleScroll = (event: Event) => {
      // document 捕获 + window 兜底可能收到同一个 scroll 事件，去重
      if (event === lastScrollEventRef.current) return;
      lastScrollEventRef.current = event;
      requestSync(false);
    };
    const handleResize = () => requestSync(true);
    document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    let resizeObserver: ResizeObserver | null = null;
    const listEl = listRef.current;
    if (listEl && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(listEl);
    }
    return () => {
      document.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      resizeObserver?.disconnect();
      if (frameHandle !== null) {
        if (frameIsTimeout) window.clearTimeout(frameHandle);
        else window.cancelAnimationFrame(frameHandle);
      }
    };
  }, [listActive, syncWindow]);

  /** 打开「未收集母本怎么补」悬浮窗：目标卡用当前目标奖牌，路线按本号优先找 */
  const openGapFor = useCallback((group: MotherGroup) => {
    if (!gapTarget) return;
    const name = group.formLabel || '未知精灵';
    setGapDialog({
      chainKey: group.chainKey,
      target: {
        kind: 'mother',
        name,
        number: group.number,
        gameId: group.formGameId ?? group.eggGameId,
        natures: [...naturesOfEgg(group.eggGameId)],
        eggGroupLabels: group.eggGroups.map((groupId) => eggGroupNames[groupId] ?? `蛋组${groupId}`),
        tag: '未收集',
        shiny: shinyOnly,
        targetLabel: gapTarget.label,
        bodyMedal: gapTarget.bodyMedal,
        voiceTarget: gapTarget.voiceTarget ?? null,
        voiceDb: gapTarget.voiceDb,
        weightPercent: gapTarget.weightPercent,
      },
      fill: findMotherGapFill(group.eggGameId, motherSuggestions ?? EMPTY_SUGGESTIONS, accountNames),
    });
  }, [gapTarget, naturesOfEgg, eggGroupNames, motherSuggestions, accountNames, shinyOnly]);

  /** 行回调按 chainKey 传参且引用稳定：点计划 / 开悬浮窗不重建所有行的闭包 props */
  const handleTogglePlan = useCallback((chainKey: string) => toggleMotherPlan(chainKey), []);
  const groupsByChain = useMemo(() => {
    const map = new Map<string, MotherGroup>();
    for (const section of chainSections) {
      for (const group of section.groups) map.set(group.chainKey, group);
    }
    return map;
  }, [chainSections]);
  const handleOpenGap = useCallback(
    (chainKey: string) => {
      const group = groupsByChain.get(chainKey);
      if (group) openGapFor(group);
    },
    [groupsByChain, openGapFor],
  );

  useNoScrollThrough(landscape);

  return (
    <div className="collection-layout" data-tour="collection-mothers" ref={staggerRootRef}>
      <div
        ref={railPanelRef}
        className="sp-panel collection-rail space-y-2"
        data-side="right"
        data-open={(railSlide ? railSlide.open : !filterCollapsed) ? 'true' : 'false'}
      >
      {/* 搜索 + 蛋组筛选同一行：蛋组用页内下拉多选，不再单开一段面板（2026-10-25 用户要求） */}
      <div className="flex items-center gap-1.5">
        <SearchField
          className="min-w-0 flex-1"
          label="搜索母本"
          value={query}
          onValueChange={setQuery}
          placeholder="搜索名称或图鉴号"
          testId="mother-search"
        />
        <InlineMultiSelect
          label="蛋组筛选"
          values={eggGroupFilter}
          options={eggGroupOptions}
          onValuesChange={setEggGroupFilter}
          allLabel="全部蛋组"
          unit="个蛋组"
          testId="mother-egg-group-filter"
          menuTestId="mother-egg-group-options"
          optionTestId={(value) => `mother-egg-filter-option-${value || 'all'}`}
          align="right"
          className="max-w-[116px] shrink-0"
        />
      </div>

      {/* 2026-12-02 用户口径：母本与看板共用同一档奖牌，这里换档等于改看板 / 覆盖度的目标档位 */}
      <MotherCriteriaMedals testIdPrefix="mother-criteria" counts={medalCounts} />
        <div className="flex flex-wrap items-center justify-between gap-1 px-1">
          {/* 2026-12-14 设计检查：承载正文的统计数字原 slate-400 对比 2.45:1 */}
          <span className="text-meta text-ink-muted" data-testid="mother-chain-summary">
            共 {matchedGroups.length} 条链 · 已收集 {collectedChainCount}
          </span>
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <button
              type="button"
              aria-pressed={criteria.recommendedNatures === true}
              onClick={() =>
                setMotherCriteria({ ...criteria, recommendedNatures: criteria.recommendedNatures !== true })
              }
              data-testid="mother-recommended-only"
              className={`min-h-[28px] rounded-lg border px-1.5 text-meta ${
                criteria.recommendedNatures
                  ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700'
                  : 'border-slate-200 bg-white text-slate-500'
              }`}
            >
              只算推荐性格
            </button>
            <button
              type="button"
              onClick={() => setNatureEditorOpen(true)}
              data-testid="mother-nature-editor"
              className="min-h-[28px] rounded-lg border border-slate-200 bg-white px-1.5 text-meta text-slate-500"
            >
              编辑推荐性格
            </button>
            <SegmentedControl
              label="母本收集状态"
              value={chainFilter}
              options={CHAIN_FILTERS.map((item) => ({ value: item.value, label: item.label }))}
              onValueChange={(next) => setChainFilter(next as ChainFilter)}
              optionTestId={(value) => `mother-chain-filter-${value}`}
              className="w-[186px]"
            />
          </div>
          {/* 2026-12-02：排序切换，仅未收集/已收集显示；收集中保持现状 */}
          {chainFilter !== 'collecting' ? (
            <div className="flex items-center gap-2 px-1 [&_button]:whitespace-nowrap" data-testid="mother-sort-bar">
              <span className="text-meta text-ink-muted">排序</span>
              <SegmentedControl
                label="母本列表排序"
                value={chainSort}
                options={SORT_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
                onValueChange={(next) => setChainSort(next as ChainSort)}
                optionTestId={(value) => `mother-sort-${value}`}
                className="flex-1"
              />
              <button
                type="button"
                role="checkbox"
                aria-checked={effectiveOnlyMother}
                aria-label="仅限母本"
                data-testid="mother-only-toggle"
                onClick={() => changeOnlyMother(!effectiveOnlyMother)}
                className={`flex h-7 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium ${
                  effectiveOnlyMother
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                    : 'border-line bg-surface text-ink-muted'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border text-[9px] leading-none ${
                    effectiveOnlyMother
                      ? 'border-emerald-500 bg-emerald-500 text-white'
                      : 'border-slate-300 bg-white text-transparent'
                  }`}
                >
                  ✓
                </span>
                仅限母本
              </button>
            </div>
          ) : null}
        </div>
        {otherFillCount > 0 && chainFilter === 'uncollected' ? (
          <p
            className="mx-1 rounded-lg border border-sky-200 bg-sky-50 px-2 py-1 text-meta text-sky-700"
            data-testid="mother-fill-summary"
          >
            未收集 {matchedGroups.length - collectedChainCount} · 其他号可补 {otherFillCount}
          </p>
        ) : null}
      </div>

      <div className="collection-main space-y-2">
      {/* 链清单按蛋组分区，每行四只；收集中使用同一母本卡但不按蛋组分区 */}
      <section
        ref={listRef}
        className="space-y-2"
        data-testid={chainFilter === 'collecting' ? 'mother-collecting-shell' : 'mother-chain-list'}
      >
        {chainFilter === 'collecting' ? (
          <MotherCollectingView
            motherGroups={motherGroups}
            missingNaturesByEgg={missingNaturesByEgg}
            eggGroupNames={eggGroupNames}
            targetBody={targetBody}
            targetVoice={targetVoice}
            mode={mode}
            shinyOnly={shinyOnly}
            onNavigate={onNavigate ?? (() => {})}
          />
        ) : chainSections.length === 0 ? (
          /* 已收集空态给两个出口：筛没了 → 清除筛选；真没有 → 去未收集挑计划（2026-11-22） */
          <div
            className="rounded-2xl bg-white p-3 shadow-sm"
            data-testid="mother-chain-empty"
          >
            <p className="text-xs text-slate-400">
              {chainFilter === 'collected'
                ? '当前筛选下没有已收集的母本链。'
                : '当前筛选下没有匹配的母本链。'}
            </p>
            {chainFilter === 'collected' ? (
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  disabled={!hasFilter}
                  onClick={() => {
                    setQuery('');
                    setEggGroupFilter([]);
                  }}
                  data-testid="mother-chain-empty-clear"
                  className="min-h-[32px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 disabled:text-slate-300"
                >
                  清除筛选
                </button>
                <button
                  type="button"
                  onClick={() => setChainFilter('uncollected')}
                  data-testid="mother-chain-empty-uncollected"
                  className="min-h-[32px] rounded-lg border border-emerald-500 bg-emerald-50 px-3 text-xs font-medium text-emerald-700"
                >
                  去未收集挑计划
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          chainSections.map((section, sectionIndex) => {
            const layout = sectionLayouts[sectionIndex] ?? { startRow: 0, rows: 0 };
            const pad = sectionWindowPadding(layout, activeRowWindow, stride, gap);
            const { localStartRow, localEndRow } = sectionRowWindow(layout, activeRowWindow);
            const startIndex = localStartRow * chainColumns;
            const endIndex = Math.min(section.groups.length, localEndRow * chainColumns);
            const windowGroups = section.groups.slice(startIndex, endIndex);
            const listTestId = `mother-chain-group-list-${section.groupId === -1 ? 'all' : section.groupId}`;
            return (
            <div
              key={section.groupId}
              ref={(el) => {
                sectionElsRef.current[sectionIndex] = el;
              }}
              className="overflow-hidden rounded-2xl"
              data-testid={`mother-chain-group-${section.groupId === -1 ? 'all' : section.groupId}`}
            >
              {/* 2026-12-02 用户口径：每个蛋组一条独立标题，横跨它自己的卡片；左组名、右 x/y */}
              {(() => {
                const columns = chainColumns;
                const spans = new Map<number, { start: number; count: number }>();
                section.groups.forEach((group, index) => {
                  const primary = group.eggGroups[0];
                  if (primary === undefined) return;
                  const entry = spans.get(primary);
                  if (entry) entry.count += 1;
                  else spans.set(primary, { start: index, count: 1 });
                });
                const blocks = section.parts
                  .map((part) => ({ part, info: spans.get(part.groupId) }))
                  .filter((item): item is { part: (typeof section.parts)[number]; info: { start: number; count: number } } => item.info !== undefined);
                // 按图鉴号模式只有一个「全部」分区，没有按组的块，回退成整条标题
                const fallback = blocks.length === 0 && section.parts[0];
                return (
                  <div
                    className="grid gap-1 bg-slate-50 px-2 py-1 text-meta font-medium text-slate-500"
                    style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
                    data-testid="mother-chain-group-title"
                  >
                    {/* 2026-12-14 设计检查：组名与计数叠字，显式给两者留 gap 并禁止计数换行 */}
                    {fallback ? (
                      <p
                        className="flex min-w-0 flex-nowrap items-center justify-between gap-1 overflow-hidden"
                        style={{ gridColumn: `1 / span ${columns}` }}
                        data-testid="mother-group-title-all"
                      >
                        {/* REGRESS 2026-12-19：去掉 truncate，组名完整显示（不再出省略号）；N/N 仍靠右不换行 */}
                        <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap" title={fallback.name}>
                          {fallback.name}
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-ink-muted">
                          {fallback.collected}/{fallback.total}
                        </span>
                      </p>
                    ) : (
                      blocks.map(({ part, info }) => (
                        <p
                          key={part.groupId}
                          className="flex min-w-0 flex-nowrap items-center justify-between gap-1 overflow-hidden"
                          style={{
                            gridColumn: `${Math.min(info.start + 1, columns)} / span ${Math.max(1, Math.min(info.count, columns - info.start))}`,
                          }}
                          data-testid={`mother-group-title-${part.groupId}`}
                        >
                          {/* REGRESS 2026-12-19：去掉 truncate，组名完整显示（不再出省略号）；N/N 仍靠右不换行 */}
                          <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap" title={part.name}>
                            {part.name}
                          </span>
                          <span className="shrink-0 whitespace-nowrap text-ink-muted">
                            {part.collected}/{part.total}
                            {part.total === 0 ? (
                              <span className="ml-1 text-amber-600" data-testid="mother-section-nodata">
                                本组暂无推荐性格数据
                              </span>
                            ) : null}
                          </span>
                        </p>
                      ))
                    )}
                  </div>
                );
              })()}
              <ul
                className="grid gap-1"
                data-stagger-grid
                style={{
                  gridTemplateColumns: `repeat(${eggGroupCapacity}, minmax(0, 1fr))`,
                  // 行级虚拟化：只挂窗口行，隐藏行用上下等高 padding 撑住（总高守恒见 motherChainVirtual.ts）
                  paddingTop: pad.top,
                  paddingBottom: pad.bottom,
                }}
                data-testid={listTestId}
                data-chain-capacity={chainSort === 'group' ? eggGroupCapacity : undefined}
              >
                {/* 2026-12-05：卡片平铺，换行交给 CSS grid（grid-template-columns 已按容量设）；
                    2026-12-19：只渲染窗口切片（windowGroups），同 key 留存卡片复用节点不重挂。 */}
                {windowGroups.map((group) => (
                  <MotherEggRow
                    key={group.chainKey}
                    chainKey={group.chainKey}
                    eggName={group.formLabel || '未知精灵'}
                    eggGameId={group.eggGameId}
                    avatarGameId={group.formGameId ?? group.eggGameId}
                    number={group.number}
                    recommendedNatures={naturesOfEgg(group.eggGameId)}
                    mothers={mothersByChain.get(group.chainKey) ?? EMPTY_PETS}
                    collectedElsewhere={collectedNaturesAnyAccount.get(group.eggGameId)}
                    eggGroupLabels={eggGroupLabelsByChain.get(group.chainKey) ?? EMPTY_EGG_GROUP_LABELS}
                    planned={plannedSet.has(group.chainKey)}
                    onTogglePlan={handleTogglePlan}
                    jumpBase={jumpBase}
                    fill={fillRoutes.get(group.eggGameId) ?? null}
                    shiny={shinyOnly}
                    onOpenInventory={onOpenInventory}
                    onOpenGap={gapTarget ? handleOpenGap : undefined}
                  />
                ))}
              </ul>
            </div>
            );
          })
        )}
      </section>

      </div>

      <GapFillDialog
        target={gapDialog?.target ?? null}
        fill={gapDialog?.fill ?? null}
        eyebrow="母本缺口 · 怎么补"
        targetReady={gapTarget != null && gapTarget.label !== '目标未选'}
        onClose={() => setGapDialog(null)}
        onAddToPlan={() => {
          if (gapDialog) mergeMotherPlan([gapDialog.chainKey]);
          setGapDialog(null);
        }}
        onGoMarket={() => {
          const gapTarget = gapDialog?.target ?? null;
          if (gapTarget) setMarketIntent(gapMarketIntentOf(gapTarget));
          setGapDialog(null);
          onNavigate?.({ type: 'open-market', view: 'browse' });
        }}
        onPublishDemand={
          gapDialog?.target.gameId != null
            ? () => {
                const gapTarget = gapDialog?.target;
                if (!gapTarget || gapTarget.gameId == null) return;
                setDemandDraftIntent({ eggGameId: gapTarget.gameId });
                setGapDialog(null);
                onNavigate?.({ type: 'open-plan-draft' });
              }
            : undefined
        }
      />

      <RecommendedNatureEditor open={natureEditorOpen} onClose={() => setNatureEditorOpen(false)} />
    </div>
  );
}

/**
 * 母本清单卡片（四列）：已收集点「查看」跳精灵背包，未收集可加入计划。
 *
 * 2026-12-19 PERF3：React.memo 化；所有可变数组（推荐性格 / 母本 / 蛋组名）都由父级
 * memo 查表给出稳定引用，回调统一按 chainKey 传参且父级 useCallback 稳定，
 * 所以点「计划」只重渲染被点的那一行，不重渲染整个窗口。
 */
const MotherEggRow = memo(function MotherEggRow({
  chainKey,
  eggName,
  eggGameId,
  avatarGameId,
  number,
  recommendedNatures,
  mothers,
  collectedElsewhere,
  eggGroupLabels,
  planned,
  onTogglePlan,
  jumpBase,
  fill,
  shiny = false,
  onOpenInventory,
  onOpenGap,
}: {
  chainKey: string;
  eggName: string;
  eggGameId: number;
  /** 卡面头像用：异色形态链按具体形态（如加油蟹单只海葵）画，不按蛋基物种画。 */
  avatarGameId?: number;
  number: string;
  recommendedNatures: readonly string[];
  mothers: readonly OwnedPet[];
  /** 别的号已收的推荐性格（本号未收集时参与上色，2026-12-05） */
  collectedElsewhere?: ReadonlySet<string>;
  eggGroupLabels: readonly string[];
  planned: boolean;
  onTogglePlan: (chainKey: string) => void;
  jumpBase: { tags: string[] };
  /** 这条未收集母本怎么补（本号直配 / 其他号传蛋）；null = 没有过线的线 */
  fill?: MotherFillRoute | null;
  /** 异色条件下，目标卡与已收集卡都展示异色头像 */
  shiny?: boolean;
  onOpenInventory?: (jump: MotherInventoryJump) => void;
  /** 未收集的卡点开「怎么补」悬浮窗 */
  onOpenGap?: (chainKey: string) => void;
}) {
  const collected = mothers.length > 0;
  const collectedNatures = new Set(mothers.map((mother) => mother.nature));
  /**
   * 卡片上的绿色 = 这个性格已经有达标母本：本号有，或（本号未收集时）别的号已经收到。
   * 2026-12-05 用户口径：「别的号能补」的卡上，别号已收的性格也要绿，不能因为账号筛选画成灰。
   */
  const isNatureCollected = (nature: string): boolean =>
    collectedNatures.has(nature) || (!collected && (collectedElsewhere?.has(nature) ?? false));
  // 只带卡片上显示为绿色的推荐性格：点「查看」就是看这几只已经达标母本的性格
  // （「查看」只出现在本号已收集的卡上，所以这里仍按本号的性格取，别号的性格不在本号背包里）
  const natureTags = recommendedNatures
    .filter((nature) => collectedNatures.has(nature))
    .map((nature) => `nature:${nature}`);

  /**
   * 底色（2026-11-24 用户口径）：未收集白底 / 计划中淡蓝 / 已收集淡绿 /
   * 可补浅绿（本号或其他号有能补的线）。计划中的卡仍用淡蓝，不抢计划状态。
   */
  const cardStatus: PetCardStatus = collected
    ? 'collected'
    : planned
      ? 'planned'
      : fill
        ? 'fillable'
        : 'uncollected';
  const gapClick = onOpenGap ? () => onOpenGap(chainKey) : undefined;

  return (
    <li data-testid="mother-chain-row" data-mother-status={cardStatus} className="mother-card-slot min-w-0">
      <PetCardLayout
        name={eggName}
        number={number}
        eggGroups={eggGroupLabels}
        natures={recommendedNatures}
        natureCollected={isNatureCollected}
        size="gap"
        status={cardStatus}
        fitName
        avatar={<PetAvatar gameId={avatarGameId ?? eggGameId} name={eggName} shiny={shiny} size={48} />}
        eggGroupsTestId="mother-card-egg-groups"
        naturesTestId="mother-card-natures"
        title={collected || !gapClick ? eggName : `${eggName} · 点卡片看怎么补`}
        onClick={collected ? undefined : gapClick}
        // 2026-12-14 设计检查：底部按钮触区 44×44（视觉仍由 18px 融合条裁剪，不改变排布）
        footer={
          collected ? (
            <button
              type="button"
              onClick={() =>
                onOpenInventory?.({
                  name: eggName,
                  tags: [...jumpBase.tags, ...natureTags],
                })
              }
              data-testid="mother-chain-open"
              className="h-full w-full truncate bg-emerald-50 px-1 text-center text-meta font-medium leading-[18px] text-emerald-700"
            >
              查看
            </button>
          ) : (
            <button
              type="button"
              onClick={(event) => {
                // 卡片本身是「怎么补」入口，点底部的计划按钮不要顺手把悬浮窗也打开
                event.stopPropagation();
                onTogglePlan(chainKey);
              }}
              className={`h-full w-full truncate px-1 text-center text-meta leading-[18px] ${
                planned
                  ? 'bg-sky-50 font-medium text-sky-700'
                  : 'bg-emerald-50 font-medium text-emerald-700'
              }`}
              data-testid="mother-plan-toggle"
              aria-pressed={planned}
            >
              {planned ? '已计划' : '计划'}
            </button>
          )
        }
      />
    </li>
  );
});
