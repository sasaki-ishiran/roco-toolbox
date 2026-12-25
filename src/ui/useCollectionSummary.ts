import { eggGroupNames, species, species as catalogSpecies } from '../data/catalog';
import { buildNestPlans } from '../domain/nestPlan';
import {
  groupMothersByEgg,
  type MotherGroup,
  type TargetMode,
} from '../domain/petFilters';
import {
  countQualifiedMotherChains,
  effectiveMotherVoices,
} from '../domain/motherCriteria';
import { createNaturesResolver } from '../domain/recommendedNatures';
import { computeStudCoverage, computeStudCoverageByAccount } from '../domain/studCoverage';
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
const summaryMemo = new Map<string, { key: readonly unknown[]; value: unknown }>();
/**
 * 2026-12-22：图鉴物种索引是常量，必须放在模块级。
 * 以前放在 hook 里的 useMemo 每次挂载都新建一个 Map，导致下游所有以它做键的缓存永远 miss。
 */
const SPECIES_BY_GAME_ID = new Map(catalogSpecies.map((entry) => [entry.gameId, entry]));

function cachedByInputs<T>(name: string, key: readonly unknown[], compute: () => T): T {
  const hit = summaryMemo.get(name);
  if (hit && hit.key.length === key.length && hit.key.every((item, index) => Object.is(item, key[index]))) {
    return hit.value as T;
  }
  const value = compute();
  summaryMemo.set(name, { key, value });
  return value;
}

export function resetCollectionSummaryMemoForTest(): void {
  summaryMemo.clear();
}

export function useCollectionSummary(): CollectionSummary {
  const { loaded } = useSnapshots();
  const { owned, all: allOwned } = useOwnedPets();
  const mode = useTargetMode();
  const motherCriteria = useMotherCriteria();
  /** 2026-12-02：看板 / 母本 / 收集汇总共用同一个奖牌档位 */
  const sharedGrade = useCoverageFilter().grades[0] ?? null;
  const natureOverrides = useNatureOverrides();
  const slots = useCoverageSlots();

  const speciesByGameId = SPECIES_BY_GAME_ID;

  /** 推荐性格解析器（与母本页、小组同一口径）：按覆盖表引用跨挂载缓存 */
  const naturesOf = cachedByInputs('naturesOf', [natureOverrides], () =>
    createNaturesResolver({ species: catalogSpecies, overrides: natureOverrides }),
  );

  const motherGroups = cachedByInputs('motherGroups', [owned, speciesByGameId, mode], () =>
    groupMothersByEgg(owned, speciesByGameId, species, mode),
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

  const stud = cachedByInputs('stud', [owned, slots, mode], () =>
    computeStudCoverage(slots, species, owned, eggGroupNames, mode),
  );

  const coverageByAccount = cachedByInputs('coverageByAccount', [owned, slots, mode], () =>
    computeStudCoverageByAccount(slots, species, owned, eggGroupNames, mode),
  );

  const wishes = useSwapWishes(stud, owned);
  const recommendations = cachedByInputs('recommendations', [wishes], () =>
    computeStudRecommendations(wishes),
  );

  const plans = cachedByInputs('plans', [owned, stud, coverageByAccount, mode], () =>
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
