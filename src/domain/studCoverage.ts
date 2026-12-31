import { matchesTargetGrade, type TargetGrade, type TargetMode } from './petFilters';
import { isBreedableGroup } from './eggs';
import { buildCanBreedMale } from './breedAbility';
import type { OwnedPet, SpeciesEntry } from './types';

export type CoverageState = 'covered' | 'breedable' | 'missingStud' | 'empty';

/**
 * 图鉴里「每个蛋组推荐的目标性格」（数据推导，每蛋组前 3）。
 * 这是**默认值**来源；用户可在筛选里增减，可选项来自八大性格池。
 */
export interface TargetNature {
  groupId: number;
  natureId: number;
  name: string;
}

/**
 * 一个目标槽位：**某个蛋组 × 某个目标性格 × 某个档位**。
 *
 * 三个维度互相独立（用户 2026-10-03 确认）：
 * - 蛋组：14 个可孵蛋组，保留组间差异（不同组的目标性格不同）
 * - 性格：来自八大性格池，默认取该组推荐的前 3
 * - 档位：大婉 / 小婉 / 大粗 / 小粗（体型 × 声音方向的 4 种组合）；
 *   声音阈值随全局模式（追满分 |dB|==100 / 追双牌 |dB|>=96）
 *
 * 槽位由用户的筛选条件生成，见 coverageTargets.ts。
 */
export interface CoverageSlot {
  groupId: number;
  natureId: number;
  natureName: string;
  /** 双牌 / 满分为四组合；单牌为选中的单奖牌（大块头 / 小不点 / 婉转声 / +100 / 粗嗓门 / -100）。 */
  grade: TargetGrade;
}

export interface CoverageCell extends CoverageSlot {
  state: CoverageState;
  /** 支撑这个格的精灵所属账号（便于用户回游戏里找） */
  owner?: string;
  /**
   * 这一格「算数的精灵」（同蛋组 + 同档位），由统计层算好交给明细层（2026-11-01 R2-4-M04）。
   * 手工构造的旧数据没有该字段时，明细会退回用同一判定现算，不会出现第二套口径。
   */
  matched?: OwnedPet[];
}

export interface StudCoverageResult {
  total: number;
  covered: number;
  cells: CoverageCell[];
  groupSummary: Array<{ groupId: number; covered: number; total: number; state: CoverageState }>;
  /** 已通的蛋组数（组内所有目标槽位都已覆盖） */
  passedGroups: number;
  /** 参与统计的蛋组数（随筛选变化，默认 14） */
  groupCount: number;
}

/**
 * 一个蛋组「已通」= 该组选中的目标槽位全部覆盖、缺口为 0。
 * 主数字（已通 N / 14 组）用它，而不是「已覆盖 N / 42」——蛋组数才是玩家能拿去说的进度。
 */
export const isGroupPassed = (row: { covered: number; total: number }): boolean =>
  row.total > 0 && row.covered === row.total;

/**
 * 这个号的种公目标是否已经全齐（2026-11-20 用户口径）。
 *
 * 「全齐」= 有目标格、且每一格都 `covered`。没有设目标（0 格）不算全齐，
 * 否则看板会把「还没设目标」误报成「全都收齐了」。
 */
export function isStudCoverageComplete(
  coverage: Pick<StudCoverageResult, 'cells'> | null | undefined,
): boolean {
  return (
    coverage != null &&
    coverage.cells.length > 0 &&
    coverage.cells.every((cell) => cell.state === 'covered')
  );
}

// 状态优先级：covered 最好，empty 最差
const STATE_RANK: Record<CoverageState, number> = {
  covered: 0,
  breedable: 1,
  missingStud: 2,
  empty: 3,
};

const worst = (a: CoverageState, b: CoverageState): CoverageState =>
  STATE_RANK[a] >= STATE_RANK[b] ? a : b;

/**
 * 一个格子在「手上是这些精灵」时的状态（2026-10-05 与用户逐条对齐）。
 *
 * 判定只看**该蛋组 + 该档位**的精灵（`matched`），并且精灵按**它自己的性格**归格：
 * - `covered`：有**带这个性格的公** → 种公到位，不用动
 * - `breedable`：能凑出「一公一母」，且带这个性格的是**母**（公随便什么性格）
 *   → 自己孵就能出（用学院小窝放那只母，性格 100% 遗传）→ 界面叫「可迭代」
 * - `missingStud`：有**带这个性格的母**，但**同一个账号里**一只公都没有 → 「有母本」（只差一只公）
 * - `empty`：连一只带这个性格的都没有 → 「要去弄」（双方都不带，永远出不来）
 *
 * 覆盖度、配窝建议、换蛋收益共用这一份判定，避免两处口径走偏。
 * `canBreedMale`：母方物种能不能出公（后代随母方，出不了公就永远孵不出种公）。
 *
 * **配对必须同账号**（2026-10-07 修）：不同账号的精灵不能一起孵蛋，
 * 之前在全账号混池里挑「母 + 公」→ 会把两个账号的精灵配成一对、错报成「可迭代」。
 */
export function cellStateFor(
  matched: OwnedPet[],
  slot: CoverageSlot,
  canBreedMale: (pet: OwnedPet) => boolean,
): CoverageState {
  const carries = (pet: OwnedPet): boolean => pet.nature === slot.natureName;
  const males = matched.filter((pet) => pet.gender === '公');
  // 1) 种公到位：同档位 + 公 + 该性格
  if (males.some(carries)) return 'covered';
  // 母方物种出不了公的（如只能出母的物种），后代永远不是种公 → 她在这格上不算「有母本」
  const mothers = matched.filter(
    (pet) => pet.gender === '母' && carries(pet) && canBreedMale(pet),
  );
  // 2) 带该性格的母 + **同账号**的一只公 → 自己孵
  if (mothers.some((mother) => males.some((male) => male.account === mother.account))) {
    return 'breedable';
  }
  // 3) 有母本、本账号内缺公
  if (mothers.length > 0) return 'missingStud';
  return 'empty';
}

/** 覆盖度里那只「起作用」的精灵所属账号（便于用户回游戏里找）。 */
export function ownerAccountFor(matched: OwnedPet[], slot: CoverageSlot): string | undefined {
  const carries = (pet: OwnedPet): boolean => pet.nature === slot.natureName;
  const stud = matched.find((pet) => pet.gender === '公' && carries(pet));
  if (stud) return stud.account;
  const mother = matched.find((pet) => pet.gender === '母' && carries(pet));
  if (mother) return mother.account;
  return matched.find((pet) => pet.gender !== '未知')?.account ?? matched[0]?.account;
}

/**
 * 覆盖度用的图鉴索引：精灵 gameId → 可孵蛋组，以及「母方物种能不能出公」。
 * 统计层与明细层共用一份，避免各自建一份索引、各写一套「哪些精灵属于这一格」（R2-4-M04）。
 */
export interface CoverageIndex {
  gameToEggGroups: Map<number, number[]>;
  canBreedMale: (pet: OwnedPet) => boolean;
}

export function buildCoverageIndex(species: SpeciesEntry[]): CoverageIndex {
  const gameToEggGroups = new Map<number, number[]>();
  for (const entry of species) {
    gameToEggGroups.set(entry.gameId, entry.eggGroups.filter(isBreedableGroup));
  }
  // 母方物种能不能出公：后代随母方，母方出不了公就永远孵不出种公（`maleCapable` 由管线烘焙）
  return { gameToEggGroups, canBreedMale: buildCanBreedMale(species) };
}

/**
 * 某一格「算数的精灵」：同蛋组 + 档位正好是这个槽位要求的个体（档位含体型要求，声音阈值随模式）。
 * 覆盖矩阵状态与展开后的精灵明细都只认这一处判定。
 */
export function matchedPetsOfCell(
  owned: OwnedPet[],
  index: CoverageIndex,
  slot: Pick<CoverageSlot, 'groupId' | 'grade'>,
  mode: TargetMode,
): OwnedPet[] {
  return owned.filter(
    (pet) =>
      matchesTargetGrade(pet, slot.grade, mode) &&
      (index.gameToEggGroups.get(pet.gameId) ?? []).includes(slot.groupId),
  );
}

export function computeStudCoverage(
  slots: CoverageSlot[],
  species: SpeciesEntry[],
  owned: OwnedPet[],
  _eggGroupNames: Record<number, string>,
  mode: TargetMode,
): StudCoverageResult {
  const index = buildCoverageIndex(species);

  // 档位决定哪些个体合格，蛋组决定它们在哪些行。性格列只改变判定，不重扫背包。
  const buckets = new Map<TargetGrade, Map<number, OwnedPet[]>>();
  for (const { grade, groupId } of slots) {
    const rows = buckets.get(grade) ?? new Map<number, OwnedPet[]>();
    if (!rows.has(groupId)) rows.set(groupId, []);
    buckets.set(grade, rows);
  }
  for (const [grade, rows] of buckets) {
    for (const pet of owned) {
      if (!matchesTargetGrade(pet, grade, mode)) continue;
      const groups = index.gameToEggGroups.get(pet.gameId) ?? [];
      groups.forEach((groupId, i) => {
        // 保持 includes 的语义，图鉴重复蛋组也只放一次。
        if (groups.indexOf(groupId) === i) rows.get(groupId)?.push(pet);
      });
    }
  }
  const cells: CoverageCell[] = slots.map((slot) => {
    const matched = buckets.get(slot.grade)!.get(slot.groupId)!.slice();
    return {
      ...slot,
      matched,
      state: cellStateFor(matched, slot, index.canBreedMale),
      owner: ownerAccountFor(matched, slot),
    };
  });

  const covered = cells.filter((c) => c.state === 'covered').length;

  const groupMap = new Map<number, { covered: number; total: number; state: CoverageState }>();
  for (const cell of cells) {
    const existing = groupMap.get(cell.groupId);
    if (!existing) {
      groupMap.set(cell.groupId, {
        covered: cell.state === 'covered' ? 1 : 0,
        total: 1,
        state: cell.state,
      });
    } else {
      existing.total += 1;
      if (cell.state === 'covered') existing.covered += 1;
      existing.state = worst(existing.state, cell.state);
    }
  }

  const groupSummary = [...groupMap.entries()].map(([groupId, summary]) => ({
    groupId,
    ...summary,
  }));

  return {
    total: cells.length,
    covered,
    cells,
    groupSummary,
    passedGroups: groupSummary.filter(isGroupPassed).length,
    groupCount: groupSummary.length,
  };
}

/**
 * 按账号各算一份覆盖度（2026-11-18 修正）。
 *
 * 种公是**成体**、不能跨号传，所以「甲号有这只公」不等于「乙号这一格也齐了」。
 * 配窝补全、看板缺口都按本号的判定算；合并算会把别的号的种公误算成本号的进度。
 */
export function computeStudCoverageByAccount(
  slots: CoverageSlot[],
  species: SpeciesEntry[],
  owned: OwnedPet[],
  eggGroupNames: Record<number, string>,
  mode: TargetMode,
): Map<string, StudCoverageResult> {
  const byAccount = new Map<string, OwnedPet[]>();
  for (const pet of owned) {
    const list = byAccount.get(pet.account) ?? [];
    list.push(pet);
    byAccount.set(pet.account, list);
  }
  const result = new Map<string, StudCoverageResult>();
  for (const [account, pets] of byAccount) {
    result.set(account, computeStudCoverage(slots, species, pets, eggGroupNames, mode));
  }
  return result;
}
