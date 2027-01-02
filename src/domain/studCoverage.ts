import { type TargetGrade, type TargetMode } from './petFilters';
import type { OwnedPet, SpeciesEntry } from './types';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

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
  {
  const result = invokeOrThrow('isGroupPassed', [row]);
    if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isGroupPassed', 'invalid-result');
};

/**
 * 这个号的种公目标是否已经全齐（2026-11-20 用户口径）。
 *
 * 「全齐」= 有目标格、且每一格都 `covered`。没有设目标（0 格）不算全齐，
 * 否则看板会把「还没设目标」误报成「全都收齐了」。
 */
export function isStudCoverageComplete(
  coverage: Pick<StudCoverageResult, 'cells'> | null | undefined,
): boolean {
  const result = invokeOrThrow('isStudCoverageComplete', [coverage?.cells.map(cell => cell.state) ?? []]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isStudCoverageComplete', 'invalid-result');
}

const COVERAGE_STATES = new Set<string>(['covered', 'breedable', 'missingStud', 'empty']);

/**
 * Rust 桥返回的是「背包下标」版覆盖结果；还原成与 TS 同形状的 JS 对象，
 * 并让 `matched` 直接引用入参 `owned` 的精灵对象（保持对象引用语义）。
 * 形状不符返回 null，由调用方回退原 TS 计算。
 */
function coverageResultFromRust(raw: unknown, owned: readonly OwnedPet[]): StudCoverageResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (
    !Array.isArray(value.cells) ||
    !Array.isArray(value.groupSummary) ||
    typeof value.total !== 'number' ||
    typeof value.covered !== 'number' ||
    typeof value.passedGroups !== 'number' ||
    typeof value.groupCount !== 'number'
  ) return null;

  const cells: CoverageCell[] = [];
  for (const item of value.cells) {
    if (!item || typeof item !== 'object') return null;
    const cell = item as Record<string, unknown>;
    if (
      typeof cell.groupId !== 'number' ||
      typeof cell.natureId !== 'number' ||
      typeof cell.natureName !== 'string' ||
      typeof cell.grade !== 'string' ||
      typeof cell.state !== 'string' ||
      !COVERAGE_STATES.has(cell.state) ||
      !Array.isArray(cell.matched)
    ) return null;
    const matched: OwnedPet[] = [];
    for (const index of cell.matched) {
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= owned.length) {
        return null;
      }
      matched.push(owned[index]);
    }
    cells.push({
      groupId: cell.groupId,
      natureId: cell.natureId,
      natureName: cell.natureName,
      grade: cell.grade as TargetGrade,
      matched,
      state: cell.state as CoverageState,
      owner: typeof cell.owner === 'string' ? cell.owner : undefined,
    });
  }

  const groupSummary: StudCoverageResult['groupSummary'] = [];
  for (const item of value.groupSummary) {
    if (!item || typeof item !== 'object') return null;
    const row = item as Record<string, unknown>;
    if (
      typeof row.groupId !== 'number' ||
      typeof row.covered !== 'number' ||
      typeof row.total !== 'number' ||
      typeof row.state !== 'string' ||
      !COVERAGE_STATES.has(row.state)
    ) return null;
    groupSummary.push({
      groupId: row.groupId,
      covered: row.covered,
      total: row.total,
      state: row.state as CoverageState,
    });
  }

  return {
    total: value.total,
    covered: value.covered,
    cells,
    groupSummary,
    passedGroups: value.passedGroups,
    groupCount: value.groupCount,
  };
}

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
  const plan = invokeOrThrow('cellStateFor', [matched, slot, null]) as
    | { requests?: number[]; state?: CoverageState }
    | undefined;
  if (plan && Array.isArray(plan.requests)) {
    if (plan.requests.length > 0) {
      const answers = plan.requests.map((index) => Boolean(canBreedMale(matched[index])));
      const state = invokeOrThrow('cellStateFor', [matched, slot, answers]);
      if (typeof state === 'string') return state as CoverageState;
    } else if (typeof plan.state === 'string') {
      return plan.state;
    }
  }
  throw new RocoBridgeError('cellStateFor', 'invalid-result');
}

/** 覆盖度里那只「起作用」的精灵所属账号（便于用户回游戏里找）。 */
export function ownerAccountFor(matched: OwnedPet[], slot: CoverageSlot): string | undefined {
  const result = invokeOrThrow('ownerAccountFor', [matched, slot]);
  if (typeof result === 'string') return result;
  if (result === null) return undefined;
  throw new RocoBridgeError('ownerAccountFor', 'invalid-result');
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
  const plan = invokeOrThrow('buildCoverageIndex', [species]) as
    | { groups: [number, number[]][]; capable: number[] }
    | undefined;
  if (
    plan &&
    Array.isArray(plan.groups) &&
    Array.isArray(plan.capable) &&
    plan.groups.every((row) => Array.isArray(row) && typeof row[0] === 'number' && Array.isArray(row[1]))
  ) {
    const capable = new Set<number>(plan.capable);
    return {
      gameToEggGroups: new Map(plan.groups),
      canBreedMale: ({ gameId }) => capable.has(gameId),
    };
  }
  throw new RocoBridgeError('buildCoverageIndex', 'invalid-result');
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
  const groups = [...index.gameToEggGroups].map(([gameId, groupIds]) => [gameId, [...groupIds]]);
  const plan = invokeOrThrow('matchedPetsOfCell', [owned, { groups }, slot, mode]);
  if (Array.isArray(plan) && plan.every((i) => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < owned.length)) {
    return plan.map((i) => owned[i]);
  }
  throw new RocoBridgeError('matchedPetsOfCell', 'invalid-result');
}

export function computeStudCoverage(
  slots: CoverageSlot[],
  species: SpeciesEntry[],
  owned: OwnedPet[],
  _eggGroupNames: Record<number, string>,
  mode: TargetMode,
): StudCoverageResult {
  // Rust tuple 只取 (slots, species, owned, mode)，蛋组名不参与覆盖度计算。
  const result = coverageResultFromRust(
    invokeOrThrow('computeStudCoverage', [slots, species, owned, mode]),
    owned,
  );
  if (result) return result;
  throw new RocoBridgeError('computeStudCoverage', 'invalid-result');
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
  _eggGroupNames: Record<number, string>,
  mode: TargetMode,
): Map<string, StudCoverageResult> {
  // Rust 返回 [[account, coverage], ...] pairs，保持首次出现顺序还原为 Map。
  const raw = invokeOrThrow('computeStudCoverageByAccount', [slots, species, owned, mode]);
  if (Array.isArray(raw)) {
    const result = new Map<string, StudCoverageResult>();
    let valid = true;
    for (const pair of raw) {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') {
        valid = false;
        break;
      }
      const coverage = coverageResultFromRust(pair[1], owned);
      if (!coverage) {
        valid = false;
        break;
      }
      result.set(pair[0], coverage);
    }
    if (valid) return result;
  }
  throw new RocoBridgeError('computeStudCoverageByAccount', 'invalid-result');
}
