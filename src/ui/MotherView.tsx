import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GRADE_BODY, GRADE_VOICE, type MotherGroup, type PetGrade, type TargetMode } from '../domain/petFilters';
import type { OwnedPet } from '../domain/types';
import { species as catalogSpecies } from '../data/catalog';
import {
  effectiveMotherVoices,
  isChainCollected as chainCollectedBy,
  isQualifiedMother as isQualifiedMotherBy,
  motherVoicesForMode,
  type MotherCriteria,
} from '../domain/motherCriteria';
import { useLandscape, useTabletLandscape, useViewportWidth, useWideLandscape } from './useWideLandscape';import { PetAvatar } from './PetAvatar';
import { PetCardLayout, type PetCardStatus } from './PetCardLayout';
import { shouldUseThreeColumnsEstimated } from './motherColumnLayout';
import {
  eggGroupRowCapacity,
  packEggGroupsIntoRows,
} from './motherEggGroupPacking';
import { SearchField } from './primitives/SearchField';
import { InlineMultiSelect } from './primitives/InlineMultiSelect';
import { useNoScrollThrough } from './primitives/useNoScrollThrough';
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
import { MotherCollectingView } from './plan/MotherCollectingView';
import type { NavigationIntent } from './navigation';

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
  /** 收集页右侧筛选栏是否收起：收起后才考虑把蛋组排成三列（2026-11-21 用户口径） */
  filterCollapsed?: boolean;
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
const INITIAL_CHAIN_SECTIONS = 2;

/** 2026-12-02: 未收集/已收集排序档位（收集中不改） */
const SORT_OPTIONS = [
  { value: 'group', label: '按蛋组' },
  { value: 'number', label: '按图鉴号' },
] as const;
type ChainSort = (typeof SORT_OPTIONS)[number]['value'];

/**
 * 渐进渲染（2026-11-25 P1，用户口径：平板横着用）。
 *
 * 横屏「首屏多给蛋组」的内容**不削减**（宽横屏仍到 10 组、4:3 横屏 6 组），但不在首帧一次挂完：
 * 首帧只挂 `FIRST_PAINT_SECTIONS` 组（和手机一个量级，点进去立刻有东西、没有长任务），
 * 其余在空闲时间一片 1～2 组补上，补的过程中用等高骨架占位，页面高度不跳。
 */
const FIRST_PAINT_SECTIONS = 2;
/** 一次空闲追加最多几张卡 / 几个组：追加本身也不能变成长任务 */
const IDLE_SLICE_MAX_CARDS = 20;
const IDLE_SLICE_MAX_SECTIONS = 2;
/**
 * 骨架高度：**和分区自己声明的占位高度一致**（`containIntrinsicSize: 'auto 180px'`）。
 *
 * 分区带 `content-visibility: auto`，没滚到视口里时浏览器按 180px 占位；
 * 骨架也取 180px，那么「骨架 → 真分区」这一步在屏外高度完全不变，滚动条不会跳。
 */
const SECTION_SKELETON_HEIGHT_PX = 180;

/**
 * 空闲调度：有 `requestIdleCallback` 就用（带 300ms 超时兜底），
 * 没有就退回 `setTimeout(0)`（jsdom、老 WebView）。返回值用于取消。
 */
function scheduleIdleTask(run: () => void): () => void {
  const scope = globalThis as unknown as {
    requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  if (typeof scope.requestIdleCallback === 'function') {
    const handle = scope.requestIdleCallback(run, { timeout: 300 });
    return () => scope.cancelIdleCallback?.(handle);
  }
  const timer = window.setTimeout(run, 0);
  return () => window.clearTimeout(timer);
}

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
  accountNames = [],
  gapTarget,
  onNavigate,
  filterCollapsed = false,
}: MotherViewProps) {
  /** 「未收集母本怎么补」悬浮窗（2026-11-19 用户口径）：与看板共用同一块内容 */
  const [gapDialog, setGapDialog] = useState<{ chainKey: string; target: GapTargetView; fill: GapFill } | null>(
    null,
  );
  const plan = useMotherPlan();
  const criteria = useMotherCriteria();
  /**
   * 2026-12-02 用户口径：母本达标判定与看板「目标奖牌组合」共用同一档。
   * 共享档位为空（旧数据 / 云端清空）时才回退到母本自己的旧口径。
   */
  const coverageFilter = useCoverageFilter();
  const sharedGrade = (coverageFilter.grades[0] ?? null) as PetGrade | null;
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
  /**
   * 首屏蛋组数（2026-11-21 用户口径）：宽横屏 10 组；4:3 这类 1000px 起的横屏给 6 组，
   * 避免只渲染 2 组、半屏空白；竖屏仍是 2 组。
   */
  const wideLandscape = useWideLandscape();
  const tabletLandscape = useTabletLandscape();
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
  /** 分段用的容量：按整屏宽算，不随筛选展开/收起变化，
      否则分段重组会让卡片整段重挂，头像闪一下。 */
  const packCapacity = eggGroupRowCapacity({ landscape, viewportWidth });
  /** 排版用的容量：按左栏实际宽度算，展开筛选时少排几列，卡片不被压扁。 */
  const eggGroupCapacity = eggGroupRowCapacity({ landscape, viewportWidth: usableForCards });
  const initialSections = wideLandscape
    ? 10
    : tabletLandscape
      ? 6
      : INITIAL_CHAIN_SECTIONS;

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
    isQualifiedMotherBy(pet, effectiveCriteria, naturesOf);
  const isChainCollected = (group: MotherGroup): boolean =>
    chainCollectedBy(group, owned, effectiveCriteria, naturesOf);

  /**
   * 「查看」带到精灵背包的公共条件：按钮上显示的那一档奖牌（强制单选）。
   *
   * 体型按**奖牌 或 身高到顶 / 到底**取并集，与母本达标口径（`breedingBodyGradeOf`）一致：
   * - 有奖牌：真实数据里存在身高不是 100% / 0% 的个体（如大块头 98.48%），只按身高筛会漏；
   * - 无奖牌：身高 100% / 0% 也算大块头 / 小不点，只按奖牌标签筛会漏。
   * 两个标签同属 body 类，`filterByTags` 内取并集，所以不再额外设身高范围。
   */
  const jumpBase = useMemo(() => {
    const grade = sharedGrade ?? selectedGradesFor(criteria, mode)[0] ?? '大婉';
    const body = GRADE_BODY[grade];
    const voice =
      mode === 'medal' ? GRADE_VOICE[grade] : GRADE_VOICE[grade] === '婉转声' ? '+100' : '-100';
    const heightTag = body === '大块头' ? 'body:满身高' : 'body:零身高';
    return {
      tags: ['gender:母', `body:${body}`, heightTag, `voice:${voice}`],
    };
  }, [criteria, mode, sharedGrade]);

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
  const naturesOfEgg = (eggGameId: number): readonly string[] =>
    naturesByEgg.get(eggGameId) ?? EMPTY_NATURES;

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
  }, [motherGroups, owned, effectiveCriteria, naturesOf, naturesByEgg]);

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
      if (!isQualifiedMotherBy(pet, effectiveCriteria, naturesOf)) continue;
      if (!pet.nature) continue;
      const bucket = map.get(eggGameId) ?? new Set<string>();
      bucket.add(pet.nature);
      map.set(eggGameId, bucket);
    }
    return map;
  }, [allOwned, owned, speciesByGameId, effectiveCriteria, naturesOf]);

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

  /** 归属这颗蛋的合格母本（可能多只，含火神这类已进化形态） */
  const mothersOf = (group: MotherGroup): OwnedPet[] =>
    group.memberIndexes.map((i) => owned[i]).filter(isQualifiedMother);

  /** 命中链总数 / 已收集数（列表顶部给一行整体进度） */
  const collectedChainCount = matchedGroups.filter(isChainCollected).length;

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
    const suggestions = motherSuggestions ?? new Map();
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
  }, [fillRoutes, matchedGroups, owned, effectiveCriteria, naturesOf]);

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
        packCapacity,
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
          const isLargeChunk = ids.length === 1 && (matchCounts.get(ids[0]) ?? 0) > packCapacity;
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
  }, [matchedGroups, chainFilter, chainSort, owned, effectiveCriteria, naturesOf, plannedSet, natureOverrides, eggGroupNames, packCapacity]);
  /**
   * 目标组数（横屏 10 / 6，竖屏 2）与「已经挂上」的组数分开：
   * 首帧只挂 `FIRST_PAINT_SECTIONS` 组，其余靠下面的空闲任务补齐到目标。
   *
   * 2026-11-26 PERF-01：**筛选签名一变，就在这一次渲染里直接按首帧窗口取数**，不等 useEffect。
   * 原来重置写在 effect 里，换筛选/搜索后的**第一次提交**还会按上一次的组数（宽横屏 10）
   * 把新结果整屏铺一遍，再塌回 2 组 + 骨架长回来 —— 宽横屏下每敲一个字抖一次，
   * 那次整屏提交也白付了一遍成本（见 `docs/code-review/2026-11-26/R-04-性能与死代码.md` PERF-01）。
   */
  const sectionsKey = `${chainFilter}|${chainSort}|${keyword}|${eggGroupFilter.join(',')}|${initialSections}`;
  const firstPaintWindow = {
    // 2026-12-02 用户口径：不再有「显示更多蛋组」——目标就是全部组，首帧先挂几组、其余空闲补齐
    requested: chainSections.length,
    mounted: Math.min(FIRST_PAINT_SECTIONS, chainSections.length),
  };
  const [sectionWindow, setSectionWindow] = useState(() => ({
    key: sectionsKey,
    ...firstPaintWindow,
  }));
  const sectionWindowStale = sectionWindow.key !== sectionsKey;
  if (sectionWindowStale) {
    // 渲染期同步（React「渲染期调整 state」写法）：这次按旧窗口的渲染结果会被丢弃，
    // 立刻按新签名重渲染 —— 所以第一次提交就已经是首帧组数，不会先整屏再塌。
    setSectionWindow({ key: sectionsKey, ...firstPaintWindow });
  }
  const requestedSections = chainSections.length;
  // 首帧至少挂 FIRST_PAINT_SECTIONS 组（有那么多的话）：换档 / 改筛选后新出来的
  // 分区要能第一眼看到，不能先一片空白等空闲回调
  const mountedSections = Math.min(
    requestedSections,
    sectionWindowStale
      ? firstPaintWindow.mounted
      : Math.max(sectionWindow.mounted, FIRST_PAINT_SECTIONS),
  );

  /** 空闲追加：一片最多 2 组 / 20 张卡，补到目标组数就停 */
  useEffect(() => {
    if (chainFilter === 'collecting' || mountedSections >= requestedSections) return;
    const cardsOf = (index: number) => chainSections[index]?.groups.length ?? 0;
    const nextMounted = (current: number): number => {
      let count = current;
      let cards = 0;
      while (count < requestedSections && count - current < IDLE_SLICE_MAX_SECTIONS) {
        const sectionCards = cardsOf(count);
        if (count > current && cards + sectionCards > IDLE_SLICE_MAX_CARDS) break;
        cards += sectionCards;
        count += 1;
      }
      return Math.min(requestedSections, count);
    };
    return scheduleIdleTask(() =>
      setSectionWindow((current) =>
        // 片还没跑就换了筛选：这次作废（新签名会自己从首帧窗口重来）
        current.key === sectionsKey ? { ...current, mounted: nextMounted(current.mounted) } : current,
      ),
    );
  }, [chainFilter, mountedSections, requestedSections, chainSections, sectionsKey]);

  const visibleChainSections = chainSections.slice(0, mountedSections);
  /** 目标组数内、还没挂上的：先用等高骨架占位（追加时页面不跳） */
  const pendingChainSections = chainSections.slice(mountedSections, requestedSections);

  /**
   * 三列蛋组（2026-11-21 用户口径）：收起筛选且屏幕够宽时，
   * 只有「两列一屏放不下全部蛋组」才排三列；两列能一屏放下就保持两列大卡。
   *
   * P4（2026-11-27）：不再在 useLayoutEffect 里临时改两列、逐个
   * getBoundingClientRect 量真实高度（≥1200px 宽横屏一次收起筛选要 149.5ms，
   * 因为测量本身便宜但引起整页重排贵）。改用估算高度：分区高度 = header 30px
   * + ceil(链数/4) × 108px，gap 固定 8px，列表顶部按视口 15% 估算。
   *
   * 仍然留在 useLayoutEffect：估算只是算术，不读 DOM 就不会强制重排；
   * 放回 layout 阶段才能保持「收起/展开筛选时列数在第一帧就是对的」，不会 2 列闪一下再跳 3 列。
   */
  const [threeColumns, setThreeColumns] = useState(false);
  const [layoutTick, setLayoutTick] = useState(0);
  const chainListRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onResize = () => setLayoutTick((tick) => tick + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useLayoutEffect(() => {
    if (!filterCollapsed || chainFilter === 'collecting') {
      setThreeColumns(false);
      return;
    }
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      setThreeColumns(false);
      return;
    }
    if (!window.matchMedia('(orientation: landscape) and (min-width: 1200px)').matches) {
      setThreeColumns(false);
      return;
    }
    // 2026-12-02：不再保留「显示更多蛋组」，所有组都会被挂上，只按估算高度决定三列
    setThreeColumns(
      shouldUseThreeColumnsEstimated({
        sectionGroupCounts: chainSections.map((section) => section.groups.length),
        viewportHeight: window.innerHeight,
        listTopRatio: 0.15,
      }),
    );
    // layoutTick 只在 resize 时变化，用于重算；chainListRef 不再需要读 DOM
  }, [filterCollapsed, chainFilter, chainSections, layoutTick, plan.length]);

  /** 打开「未收集母本怎么补」悬浮窗：目标卡用当前目标奖牌，路线按本号优先找 */
  const openGapFor = (group: MotherGroup) => {
    if (!gapTarget) return;
    const name = group.formLabel || '未知精灵';
    setGapDialog({
      chainKey: group.chainKey,
      target: {
        kind: 'mother',
        name,
        number: group.number,
        gameId: group.eggGameId,
        natures: [...naturesOfEgg(group.eggGameId)],
        eggGroupLabels: group.eggGroups.map((groupId) => eggGroupNames[groupId] ?? `蛋组${groupId}`),
        tag: '未收集',
        targetLabel: gapTarget.label,
        bodyMedal: gapTarget.bodyMedal,
        voiceTarget: gapTarget.voiceTarget ?? null,
        voiceDb: gapTarget.voiceDb,
        weightPercent: gapTarget.weightPercent,
      },
      fill: findMotherGapFill(group.eggGameId, motherSuggestions ?? new Map(), accountNames),
    });
  };

  useNoScrollThrough(landscape);

  return (
    <div className="collection-layout" data-tour="collection-mothers">
      <div className="collection-rail space-y-2">
      {/* 搜索 + 蛋组筛选同一行：蛋组用页内下拉多选，不再单开一段面板（2026-10-25 用户要求） */}
      <div className="flex items-center gap-1.5">
        <SearchField
          className="min-w-0 flex-1"
          label="搜索母本"
          value={query}
          onValueChange={setQuery}
          placeholder="搜索母本名称或图鉴号（支持进化链）"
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
      <MotherCriteriaMedals testIdPrefix="mother-criteria" />
        <div className="flex flex-wrap items-center justify-between gap-1 px-1">
          <span className="text-[11px] text-slate-400" data-testid="mother-chain-summary">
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
              className={`min-h-[28px] rounded-lg border px-1.5 text-[11px] ${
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
              className="min-h-[28px] rounded-lg border border-slate-200 bg-white px-1.5 text-[11px] text-slate-500"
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
              <span className="text-[11px] text-slate-400">排序</span>
              <SegmentedControl
                label="母本列表排序"
                value={chainSort}
                options={SORT_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
                onValueChange={(next) => setChainSort(next as ChainSort)}
                optionTestId={(value) => `mother-sort-${value}`}
                className="flex-1"
              />
            </div>
          ) : null}
        </div>
        {otherFillCount > 0 && chainFilter === 'uncollected' ? (
          <p
            className="mx-1 rounded-lg border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] text-sky-700"
            data-testid="mother-fill-summary"
          >
            未收集 {matchedGroups.length - collectedChainCount} · 其他号可补 {otherFillCount}
          </p>
        ) : null}
      </div>

      <div className="collection-main space-y-2">
      {/* 链清单按蛋组分区，每行四只；收集中使用同一母本卡但不按蛋组分区 */}
      <section
        ref={chainListRef}
        className="space-y-2"
        data-testid={chainFilter === 'collecting' ? 'mother-collecting-shell' : 'mother-chain-list'}
        data-three-columns={threeColumns ? 'true' : undefined}
      >
        {chainFilter === 'collecting' ? (
          <MotherCollectingView
            motherGroups={motherGroups}
            missingNaturesByEgg={missingNaturesByEgg}
            eggGroupNames={eggGroupNames}
            targetBody={targetBody}
            targetVoice={targetVoice}
            mode={mode}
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
          visibleChainSections.map((section) => (
            <div
              key={section.groupId}
              className="overflow-hidden rounded-2xl bg-white shadow-sm"
              style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 180px' }}
              data-testid={`mother-chain-group-${section.groupId === -1 ? 'all' : section.groupId}`}
            >
              {/* 2026-12-02 用户口径：每个蛋组一条独立标题，横跨它自己的卡片；左组名、右 x/y */}
              {(() => {
                const columns = Math.max(1, packCapacity);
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
                    className="grid gap-1 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-500"
                    style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
                    data-testid="mother-chain-group-title"
                  >
                    {fallback ? (
                      <p
                        className="flex min-w-0 items-center justify-between gap-1"
                        style={{ gridColumn: `1 / span ${columns}` }}
                        data-testid="mother-group-title-all"
                      >
                        <span className="min-w-0 truncate">{fallback.name}</span>
                        <span className="shrink-0 text-slate-400">
                          {fallback.collected}/{fallback.total}
                        </span>
                      </p>
                    ) : (
                      blocks.map(({ part, info }) => (
                        <p
                          key={part.groupId}
                          className="flex min-w-0 items-center justify-between gap-1"
                          style={{
                            gridColumn: `${Math.min(info.start + 1, columns)} / span ${Math.max(1, Math.min(info.count, columns - info.start))}`,
                          }}
                          data-testid={`mother-group-title-${part.groupId}`}
                        >
                          <span className="min-w-0 truncate">{part.name}</span>
                          <span className="shrink-0 text-slate-400">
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
                style={
                  chainSort === 'group'
                    ? { gridTemplateColumns: 'repeat(auto-fill, minmax(44px, 1fr))' }
                    : { gridTemplateColumns: 'repeat(auto-fill, minmax(44px, 1fr))' }
                }
                data-testid={`mother-chain-group-list-${section.groupId === -1 ? 'all' : section.groupId}`}
                data-chain-capacity={chainSort === 'group' ? eggGroupCapacity : undefined}
              >
                {(() => {
                  // 2026-12-05：卡片平铺，换行交给 CSS grid（见上方平铺说明）。
                  const ordered = section.groups;
                  // 2026-12-02 用户口径：卡片只写组名，计数统一在分区标题（合并行标题带每组 x/y）
                  const cardOf = (group: MotherGroup) => {
                    const labels = group.eggGroups.map(
                      (groupId) => eggGroupNames[groupId] ?? `蛋组${groupId}`,
                    );
                    return (
                      <MotherEggRow
                        key={group.chainKey}
                        eggName={group.formLabel || '未知精灵'}
                        eggGameId={group.eggGameId}
                        number={group.number}
                        recommendedNatures={naturesOfEgg(group.eggGameId)}
                        mothers={mothersOf(group)}
                        collectedElsewhere={collectedNaturesAnyAccount.get(group.eggGameId)}
                        eggGroupLabels={labels}
                        planned={plannedSet.has(group.chainKey)}
                        onTogglePlan={() => toggleMotherPlan(group.chainKey)}
                        jumpBase={jumpBase}
                        fill={fillRoutes.get(group.eggGameId) ?? null}
                        onOpenInventory={onOpenInventory}
                        onOpenGap={gapTarget ? () => openGapFor(group) : undefined}
                      />
                    );
                  };
                  // 2026-12-05：卡片直接平铺，换行交给 CSS grid（grid-template-columns 已按容量设）。
                  // 之前按容量切 li 行，展开/收起时卡片跨父节点移动 → React 整批重挂 → 闪边框。
                  // 平铺后容量变化只改 grid 列数，卡片节点稳定不重挂。
                  return ordered.map(cardOf);
                })()}
              </ul>
            </div>
          ))
        )}
        {/*
          目标组数内还没挂上的分区：等高骨架占位（2026-11-25 P1）。
          高度与分区自己声明的占位高度（containIntrinsicSize 180px）一致，
          所以「骨架 → 真分区」在屏外高度不变，追加时页面不跳。
        */}
        {chainFilter !== 'collecting'
          ? pendingChainSections.map((section) => (
              <div
                key={`skeleton-${section.groupId}`}
                className="overflow-hidden rounded-2xl bg-white shadow-sm"
                style={{ height: `${SECTION_SKELETON_HEIGHT_PX}px` }}
                data-testid="mother-chain-skeleton"
                aria-hidden
              />
            ))
          : null}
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
          const speciesName = gapTarget?.gameId
            ? catalogSpecies.find((entry) => entry.gameId === gapTarget.gameId)?.name
            : undefined;
          setMarketIntent({
            query: speciesName ?? gapTarget?.name ?? '',
            natures: gapTarget?.natures ?? [],
            bodies: gapTarget?.bodyMedal ? [gapTarget.bodyMedal] : [],
            voices: gapTarget?.voiceTarget ? [gapTarget.voiceTarget] : [],
          });
          setGapDialog(null);
          onNavigate?.({ type: 'open-market', view: 'browse' });
        }}
      />

      <RecommendedNatureEditor open={natureEditorOpen} onClose={() => setNatureEditorOpen(false)} />
    </div>
  );
}

/**
 * 母本清单卡片（四列）：已收集点「查看」跳精灵背包，未收集可加入计划。
 */
function MotherEggRow({
  eggName,
  eggGameId,
  number,
  recommendedNatures,
  mothers,
  collectedElsewhere,
  eggGroupLabels,
  planned,
  onTogglePlan,
  jumpBase,
  fill,
  onOpenInventory,
  onOpenGap,
}: {
  eggName: string;
  eggGameId: number;
  number: string;
  recommendedNatures: readonly string[];
  mothers: OwnedPet[];
  /** 别的号已收的推荐性格（本号未收集时参与上色，2026-12-05） */
  collectedElsewhere?: ReadonlySet<string>;
  eggGroupLabels: string[];
  planned: boolean;
  onTogglePlan: () => void;
  jumpBase: { tags: string[] };
  /** 这条未收集母本怎么补（本号直配 / 其他号传蛋）；null = 没有过线的线 */
  fill?: MotherFillRoute | null;
  onOpenInventory?: (jump: MotherInventoryJump) => void;
  /** 未收集的卡点开「怎么补」悬浮窗 */
  onOpenGap?: () => void;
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

  return (
    <li data-testid="mother-chain-row" data-mother-status={cardStatus} className="min-w-0">
      <PetCardLayout
        name={eggName}
        number={number}
        eggGroups={eggGroupLabels}
        natures={recommendedNatures}
        natureCollected={isNatureCollected}
        size="gap"
        status={cardStatus}
        fitName
        avatar={<PetAvatar gameId={eggGameId} name={eggName} size={48} />}
        eggGroupsTestId="mother-card-egg-groups"
        naturesTestId="mother-card-natures"
        title={collected || !onOpenGap ? eggName : `${eggName} · 点卡片看怎么补`}
        onClick={collected ? undefined : onOpenGap}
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
              className="h-full w-full truncate bg-emerald-50 px-1 text-center text-[10px] font-medium leading-[18px] text-emerald-700"
            >
              查看
            </button>
          ) : (
            <button
              type="button"
              onClick={(event) => {
                // 卡片本身是「怎么补」入口，点底部的计划按钮不要顺手把悬浮窗也打开
                event.stopPropagation();
                onTogglePlan();
              }}
              className={`h-full w-full truncate px-1 text-center text-[10px] leading-[18px] ${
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
}



