import { useMemo } from 'react';
import { eggGroupNames, species, species as catalogSpecies } from '../data/catalog';
import { buildNestPlans } from '../domain/nestPlan';
import {
  DEFAULT_SINGLE_MEDAL,
  groupMothersByEgg,
  type MotherGroup,
  type TargetGrade,
  type TargetMode,
} from '../domain/petFilters';
import {
  countQualifiedMotherChains,
  effectiveMotherVoices,
} from '../domain/motherCriteria';
import { createNaturesResolver } from '../domain/recommendedNatures';
import { computeStudCoverage, computeStudCoverageByAccount } from '../domain/studCoverage';
import { buildShinyMotherGroups, isTrueShinyPet } from '../domain/shinyCollection';
import { computeStudRecommendations } from '../domain/suggestions';
import type { OwnedPet } from '../domain/types';
import { useCoverageSlots } from './useCoverageSlots';
import { useCoverageFilter } from './coverageFilterStore';
import { useMotherCriteria } from './motherCriteriaStore';
import { useNatureOverrides } from './natureOverrideStore';
import { useOwnedPets } from './useOwnedPets';
import { useSnapshots } from './useSnapshots';
import { useSwapWishes } from './useSwapWishes';
import { useTargetMode } from './targetModeStore';

/**
 * 个人收集摘要（2026-10-24 重构任务 5）：看板 / 收集详情共用这一份计算结果。
 *
 * 数字全部来自既有领域函数与用户既有条件（账号范围、种公目标、个人母本达标条件），
 * 不在这里另定口径，也**不在 App 全站后台运行**——只由真正展示摘要的页面调用。
 */
export interface CollectionSummary {
  loaded: boolean;
  owned: OwnedPet[];
  /**
   * 全部账号的精灵（不按账号筛选）。母本「怎么补 / 配窝建议」要用它算跨号来源，
   * 否则单选一个号时看不到其他号能补的线（2026-11-24 用户口径）。
   */
  allOwned?: OwnedPet[];
  motherGroups: MotherGroup[];
  mode: TargetMode;
  mother: { collected: number; total: number };
  stud: ReturnType<typeof computeStudCoverage>;
  /** 每个号自己那份种公覆盖度（2026-11-18 修正：缺口按号各算） */
  coverageByAccount: ReadonlyMap<string, ReturnType<typeof computeStudCoverage>>;
  plans: ReturnType<typeof buildNestPlans>;
  recommendations: ReturnType<typeof computeStudRecommendations>;
}

/**
 * 2026-12-22：跨挂载缓存重型摘要。收集页三个子视图与看板各自挂载都会调用本 hook，
 * 以前每次切子页（背包 → 母本 → 种公）都整份重算分组 / 覆盖度 / 配窝计划，切页明显卡顿。
 * 以输入引用做键：数据或筛选没变就复用同一结果；任何输入换了引用都会重算，不会读到旧数据。
 */
type MemoEntry = { key: readonly unknown[]; value: unknown };
const summaryMemo = new Map<string, MemoEntry[]>();
/**
 * 2026-12-22：图鉴物种索引是常量，必须放在模块级。
 * 以前放在 hook 里的 useMemo 每次挂载都新建一个 Map，导致下游所有以它做键的缓存永远 miss。
 */
const SPECIES_BY_GAME_ID = new Map(catalogSpecies.map((entry) => [entry.gameId, entry]));

function cachedByInputs<T>(name: string, key: readonly unknown[], compute: () => T): T {
  const entries = summaryMemo.get(name) ?? [];
  const index = entries.findIndex((entry) =>
    entry.key.length === key.length && entry.key.every((item, i) => Object.is(item, key[i])),
  );
  if (index >= 0) {
    const hit = entries[index];
    if (index > 0) entries.unshift(...entries.splice(index, 1));
    return hit.value as T;
  }
  const value = compute();
  // 最多保留最近两套昂贵结果，避免每次切回上一条件都重建。背包仍按引用隔离。
  const keep = name === 'stud' || name === 'coverageByAccount' || name === 'plans' ? 2 : 1;
  summaryMemo.set(name, [{ key, value }, ...entries].slice(0, keep));
  return value;
}

export function resetCollectionSummaryMemoForTest(): void {
  summaryMemo.clear();
}

const EMPTY_PLANS: CollectionSummary['plans'] = [];

export interface CollectionSummaryOptions {
  /** 条件「只看真异色」：只认本来的样子，地区异色与首领/其他样子都不算。 */
  shinyOnly?: boolean;
  /** 异色看板用独立配窝算法，保留普通覆盖度供卡片蛋组标记使用。 */
  skipNestPlans?: boolean;
}

export function useCollectionSummary(options: CollectionSummaryOptions = {}): CollectionSummary {
  const shinyOnly = options.shinyOnly === true;
  const { loaded } = useSnapshots();
  const { owned: rawOwned, all: rawAllOwned } = useOwnedPets();
  const owned = useMemo(
    () => (shinyOnly ? rawOwned.filter((pet) => isTrueShinyPet(pet, SPECIES_BY_GAME_ID)) : rawOwned),
    [rawOwned, shinyOnly],
  );
  const allOwned = useMemo(
    () =>
      shinyOnly && rawAllOwned
        ? rawAllOwned.filter((pet) => isTrueShinyPet(pet, SPECIES_BY_GAME_ID))
        : rawAllOwned,
    [rawAllOwned, shinyOnly],
  );
  const mode = useTargetMode();
  const motherCriteria = useMotherCriteria();
  /** 2026-12-02：看板 / 母本 / 收集汇总共用同一个奖牌档位 */
  const coverageFilter = useCoverageFilter();
  const sharedGrade: TargetGrade | null =
    mode === 'single'
      ? (coverageFilter.singleMedal ?? DEFAULT_SINGLE_MEDAL)
      : (coverageFilter.grades[0] ?? null);
  const natureOverrides = useNatureOverrides();
  const slots = useCoverageSlots();
  // 切回相同筛选时 useCoverageSlots 会重建数组。只比较有序的蛋组、性格和奖牌，不序列化背包。
  const slotKey = useMemo(() => JSON.stringify(slots), [slots]);

  const speciesByGameId = SPECIES_BY_GAME_ID;

  /** 推荐性格解析器（与母本页、小组同一口径）：按覆盖表引用跨挂载缓存 */
  const naturesOf = cachedByInputs('naturesOf', [natureOverrides], () =>
    createNaturesResolver({ species: catalogSpecies, overrides: natureOverrides }),
  );

  const rawMotherGroups = cachedByInputs('motherGroups', [owned, speciesByGameId, mode], () =>
    groupMothersByEgg(owned, speciesByGameId, species, mode),
  );
  // 异色条件：母本清单按「异色形态链」（同一颗蛋 + 同一条进化链）分目标，
  // 同一颗蛋的多个异色形态（海盔虫 本来的/磨损、加油蟹 两只/单只海葵等）各自保留、各算各的。
  const motherGroups = useMemo(
    () => (shinyOnly ? buildShinyMotherGroups(species, owned, mode) : rawMotherGroups),
    [rawMotherGroups, shinyOnly, speciesByGameId, owned, mode],
  );

  const mother = cachedByInputs(
    'mother',
    [motherGroups, owned, motherCriteria, mode, naturesOf, sharedGrade],
    () => ({
      collected: countQualifiedMotherChains(
        motherGroups,
        owned,
        {
          bodies: motherCriteria.bodies,
          voices: effectiveMotherVoices(motherCriteria.voices, mode),
          // 2026-12-02：母本与看板共用同一档（原先读母本自己那份）
          grades: sharedGrade ? [sharedGrade] : motherCriteria.grades,
          targetMode: mode,
          recommendedNatures: motherCriteria.recommendedNatures === true,
        },
        naturesOf,
      ),
      total: motherGroups.length,
    }),
  );

  const stud = cachedByInputs('stud', [owned, slotKey, mode], () =>
    computeStudCoverage(slots, species, owned, eggGroupNames, mode),
  );

  const coverageByAccount = cachedByInputs('coverageByAccount', [owned, slotKey, mode], () =>
    computeStudCoverageByAccount(slots, species, owned, eggGroupNames, mode),
  );

  const wishes = useSwapWishes(stud, owned);
  const recommendations = cachedByInputs('recommendations', [wishes], () =>
    computeStudRecommendations(wishes),
  );

  const plans = options.skipNestPlans ? EMPTY_PLANS : cachedByInputs('plans', [owned, stud, coverageByAccount, mode], () =>
    buildNestPlans({ species, owned, coverage: stud, coverageByAccount, mode }),
  );

  return {
    loaded,
    owned,
    allOwned,
    motherGroups,
    mode,
    mother,
    stud,
    coverageByAccount,
    plans,
    recommendations,
  };
}
