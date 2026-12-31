import {
  DEFAULT_SINGLE_MEDAL,
  isSingleMedal,
  type PetGrade,
  type SingleMedal,
  type TargetGrade,
  type TargetMode,
} from './petFilters';
import type { CoverageSlot, TargetNature } from './studCoverage';
import { SHINY_FACES, SHINY_NATURE_TYPES } from './shinyCollection';

/**
 * 覆盖矩阵的筛选条件（用户 2026-10-03 确认要做成可筛选）。
 *
 * 三个维度互相独立，槽位 = 蛋组 × 性格 × 档位：
 * - 蛋组：14 个可孵蛋组
 * - 性格：三种模式（2026-11-19 用户口径；2026-11-22 起默认改成「推荐性格」）——
 *   `recommended` 推荐性格：每个蛋组各取推荐前 3（保留组间差异），**默认模式**；
 *   `eight` 八大性格：固定用池里 8 个性格；
 *   `custom` 自选性格：全局勾选的 `customNatures` 应用到全部蛋组（可含池外性格）。
 * - 档位：目标 4 档，默认只追「大婉」（追满分时显示为「满分大婉」）
 */
export interface CoverageFilter {
  groupIds: number[];
  /** 每个蛋组选中的性格名（推荐模式用；custom 模式忽略） */
  naturesByGroup: Record<number, string[]>;
  grades: PetGrade[];
  /** 单牌模式（mode === 'single'）下用图标单选的单奖牌目标；旧数据 / 其它模式可缺省。 */
  singleMedal?: SingleMedal;
  /**
   * 推荐模式（默认，每蛋组前 3）/ 八大性格（池里 8 个）/ 自选模式（全局性格应用到所有蛋组）/
   * 六大类（异色六种增益类）/ 表情（异色四类表情）。后两种是聚合分组：槽位仍按组内每个性格展开，
   * 矩阵展示时再按分组归并成一列，保证任意组内性格都可被真实命中。
   */
  natureMode: CoverageNatureMode;
  /** 自选模式下要集齐的全局性格 */
  customNatures: string[];
}

export type CoverageNatureMode = 'eight' | 'recommended' | 'custom' | 'six' | 'face';

/** 种公页 / 条件筛选的性格分组：在原三种之上多加「六大类」「表情」。 */
export interface CoverageNatureModeOption {
  value: CoverageNatureMode;
  label: string;
  hint: string;
}

export const COVERAGE_NATURE_MODES: readonly CoverageNatureModeOption[] = [
  { value: 'recommended', label: '推荐性格', hint: '每个蛋组各取推荐前 3 个性格' },
  { value: 'eight', label: '八大性格', hint: '固定追踪 8 个通用热门性格' },
  { value: 'custom', label: '自选性格', hint: '所有蛋组共用你勾选的性格' },
  { value: 'six', label: '六大类', hint: '按异色六种增益类分组：同类内任一性格都算命中' },
  { value: 'face', label: '表情', hint: '按异色表情分组：同表情内任一性格都算命中' },
];

/** 矩阵的一列如何归并（六类 / 表情时使用；其余模式为 null = 一个性格一列）。 */
export interface NatureColumnGroup {
  label: string;
  natures: readonly string[];
}

export function coverageNatureGroups(mode: CoverageNatureMode): readonly NatureColumnGroup[] | null {
  if (mode === 'six') return SHINY_NATURE_TYPES.map((item) => ({ label: item.label, natures: item.natures }));
  if (mode === 'face') return SHINY_FACES.map((item) => ({ label: item.label, natures: item.natures }));
  return null;
}

function dedupeNames(names: readonly string[]): string[] {
  return [...new Set(names)];
}

/** 4 个档位，顺序与展示一致（展示时按模式加「满分」前缀）。 */
export const ALL_GRADES: PetGrade[] = ['大婉', '小婉', '大粗', '小粗'];

/**
 * 默认只追「大婉」（大块头 + 婉转声）。粗嗓门玩家少很多，小不点也不是主流目标（用户口径），
 * 所以默认矩阵规模与过去（每蛋组前 3 性格 ≈ 42 格）基本一致，不会一上来糊满一屏。
 */
export const DEFAULT_GRADES: PetGrade[] = ['大婉'];

/** 14 个可孵蛋组（id 2~15；1 是「未发现」，不可孵蛋）。 */
export const ALL_EGG_GROUP_IDS: number[] = Array.from({ length: 14 }, (_, i) => i + 2);

/**
 * 每个蛋组的**推荐性格**（数据推导，来自 PVP 统计的每蛋组前 3）。
 *
 * 它的作用只剩两个：给组内筛选当默认勾选项，以及在界面上标注「推荐」。
 * 不再是矩阵规模的决定者——用户可以在任何一组里自由增减。
 */
export function groupRecommendedNatures(
  targetNatures: TargetNature[],
): Record<number, string[]> {
  const byGroup: Record<number, string[]> = {};
  for (const groupId of ALL_EGG_GROUP_IDS) byGroup[groupId] = [];
  for (const target of targetNatures) (byGroup[target.groupId] ??= []).push(target.name);
  return byGroup;
}

/** 默认筛选：蛋组全选、每蛋组取推荐前 3、档位只勾「大婉」，性格走「推荐模式」。 */
export function buildDefaultFilter(targetNatures: TargetNature[]): CoverageFilter {
  return {
    groupIds: [...ALL_EGG_GROUP_IDS],
    naturesByGroup: groupRecommendedNatures(targetNatures),
    grades: [...DEFAULT_GRADES],
    singleMedal: DEFAULT_SINGLE_MEDAL,
    natureMode: 'recommended',
    customNatures: [],
  };
}

/** 把筛选条件展开成覆盖矩阵的槽位。 */
export function buildCoverageSlots(
  filter: CoverageFilter,
  naturePool: Array<{ id: number; name: string }>,
  mode: TargetMode = 'medal',
): CoverageSlot[] {
  const natureIdByName = new Map(naturePool.map((entry) => [entry.name, entry.id]));
  const slots: CoverageSlot[] = [];
  // 八大性格：池里 8 个性格应用到所有蛋组；
  // 自选模式：全局勾选的性格应用到所有蛋组（用户拍板 2026-10-05）；
  // 推荐模式（默认）：每蛋组用自己的推荐前 3
  const poolNames = naturePool.map((entry) => entry.name);
  const grouped = coverageNatureGroups(filter.natureMode);
  const groupedNatures = grouped ? dedupeNames(grouped.flatMap((item) => [...item.natures])) : null;
  const naturesOf = (groupId: number): string[] =>
    filter.natureMode === 'custom'
      ? filter.customNatures
      : filter.natureMode === 'eight'
        ? poolNames
        : groupedNatures ?? filter.naturesByGroup[groupId] ?? [];
  // 单牌模式：拆成 6 种单奖牌，每格只追踪当前选中的那一张，不再套「体型 × 声音」四组合。
  const targetGrades: TargetGrade[] =
    mode === 'single'
      ? [isSingleMedal(filter.singleMedal) ? filter.singleMedal : DEFAULT_SINGLE_MEDAL]
      : filter.grades;
  for (const groupId of filter.groupIds) {
    for (const natureName of naturesOf(groupId)) {
      for (const grade of targetGrades) {
        slots.push({ groupId, natureId: natureIdByName.get(natureName) ?? 0, natureName, grade });
      }
    }
  }
  return slots;
}
