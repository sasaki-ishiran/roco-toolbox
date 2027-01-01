import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge.js';
import { planningInput, collation } from './rustPlanning';
import { type TargetGrade, type TargetMode } from './petFilters';
import { type MotherCriteria } from './motherCriteria';
import { targetNatureNames } from '../data/catalog';
import type { NestPet } from './nestPlan';
import type { OwnedPet, SpeciesEntry } from './types';

/**
 * 玩家说的「八大性格」（2026-11-19 用户口径）。
 *
 * 公只有带这八种之一，才可能补上某个种公格；带其他性格的公对种公目标没有任何收益
 * （母本概率可能一样，但那只公白占一个窝）。所以**同等概率下优先八大公**；
 * 这一组实在没有八大公时才退回非八大——软门槛，不能因为卡八大把母本缺口丢掉。
 */
const EIGHT_NATURES: ReadonlySet<string> = new Set(targetNatureNames);

/**
 * 母本线的**最低真实概率**（2026-11-19 用户口径：包含公母比例）。
 *
 * 真实概率 = 子代拿到推荐性格的概率 × 这个蛋的出母比例，和配窝卡头写的是同一个数：
 * - 0.6（双方同性格）× 0.5（5:5）= 30% → 值当占窝；
 * - 0.3（只有一方带）× 0.5 = 15% → 太低，不占窝，也不推给别的号，改「向小组求助」；
 * - 0.3 × 1.0（出母 100%）= 30% → 也值当，本号自己配；
 * - 0.6 × 0.2（2:8 的蛋）= 12% → 再稳的性格也救不回来，同样改求助。
 *
 * 一句话：**看界面上的那个百分比**，低于这条线就不占窝。
 */
export const MIN_MOTHER_CHANCE = 0.3;

/**
 * 推荐性格的最低命中率（2026-11-20 用户口径）。
 *
 * 纯母蛋出母 100%，30%（只有一方带推荐性格）太低，要求双方都带 = 60%；
 * 5:5 的蛋 60% × 50% = 30%，刚好过真实概率门槛；2:8 的蛋 60% × 20% = 12%，仍不占窝。
 */
export const MIN_NATURE_CHANCE = 0.6;

/**
 * 母本配窝建议（2026-11-18 用户口径）。
 *
 * 现有配窝方案只补种公；母本缺口是另一条收集线。这里补上「这个号怎么把未收集的母本配出来」：
 * - 本号有目标档位母本、只是性格不对 → 配一只带推荐性格的公；同种（母本蛋血脉 = 种公蛋血脉）
 *   时这条线同时补种公格，记「一窝双收益」。
 * - 本号连目标档位母本都没有 → 别的号配蛋传过来；每个源号只取**最高概率**的那一对，
 *   再按「对性母」概率（推荐性格 × 出母率）排序，不再用固定的 15% / 30%。
 *
 * 2026-11-19 之后加了两条硬口径（见 `MIN_MOTHER_CHANCE`）：
 * 1. **真实概率低于 30% 的线不占窝**（真实概率 = 性格概率 × 出母比例，和卡头写的是同一个数）；
 * 2. 本号和别的号都到不了 30% → 既不自配也不传蛋，改成 `helps`（向小组求助）。
 *
 * 只做纯计算，不读网络、不写库。本号内的线要占窝：返回 `nestsNeeded`，由调用方从剩余窝位里扣。
 */
export interface MotherNestPairing {
  account: string;
  grade: TargetGrade;
  eggGameId: number;
  eggName: string;
  /** 这枚蛋的蛋组（后代随母方，蛋组也就是母方的蛋组） */
  groupIds: number[];
  /** 该蛋的推荐性格（母本达标条件要求推荐性格时，子代要命中其中之一） */
  recommendedNatures: string[];
  mother: NestPet;
  father: NestPet;
  /** 子代拿到推荐性格的概率（公带 0.3 / 双方同性格 0.6 / 学院小窝 1） */
  natureChance: number;
  /** 子代是母的概率（按蛋物种性别比例；缺数据按 5:5） */
  femaleChance: number;
  /** 母本收益 = 推荐性格概率 × 出母率 */
  motherGain: number;
  /** 这条线走学院小窝（带推荐性格的那只放进去，性格 100% 遗传） */
  academy?: boolean;
  /** 进学院小窝的是母本还是公（只有一个绿窝，界面只标这一只） */
  academyParent?: 'mother' | 'father';
  /** 同种时这条线同时补上的种公期望（否则 0） */
  studGain: number;
  /** 母本 + 种公，排序与界面「期望」都用它 */
  expectedValue: number;
  /** 公的蛋血脉 = 母本的蛋血脉（同一个精灵 / 同一颗蛋） */
  sameSpecies: boolean;
  /** 这条线新占几个窝（父/母已在种公方案里的不重复占） */
  nestsNeeded: number;
}

export interface MotherNestTask {
  /** 目标号（需要这只母本的账号） */
  account: string;
  grade: TargetGrade;
  eggGameId: number;
  eggName: string;
  groupIds: number[];
  recommendedNatures: string[];
  sourceAccount: string;
  mother: NestPet;
  father: NestPet;
  natureChance: number;
  femaleChance: number;
  /** 对性母概率 = natureChance × femaleChance（界面排序用这个，不用 15% / 30%） */
  chance: number;
  /** 源号走学院小窝：带推荐性格的那只放进去，性格 100% 遗传 */
  academy?: boolean;
  /** 进学院小窝的是母本还是公（只有一个绿窝，界面只标这一只） */
  academyParent?: 'mother' | 'father';
  /** 目标号已经有同种（同一颗蛋）的目标档位公：蛋到手孵成母本后直接和它配窝 */
  sameSpecies: boolean;
}

/**
 * 只能找小组帮忙的母本缺口（2026-11-19 用户口径）。
 *
 * 本号和别的号的最好配法都到不了 30%（性格 × 出母比例）：不值得占窝，也不推给别的号，
 * 改成「向小组求助」。
 */
export interface MotherHelpItem {
  eggGameId: number;
  eggName: string;
  groupIds: number[];
  recommendedNatures: string[];
  /** 现在能做出来的最好性格概率（不含公母比例；本号或别的号；乘上出母比例后仍不到 30% 才会进这里） */
  bestNatureChance: number;
  /** 这只蛋的出母比例（公母比例；缺数据按 5:5）：界面上要和性格概率相乘，和配窝卡一个口径 */
  femaleChance: number;
  /** 本号自己最好的一对；没有该母本时为空（2026-11-20 用户口径：右边改小组求助卡） */
  mother?: NestPet;
  father?: NestPet;
  /** 每个推荐性格的实际到手概率（已乘出母比例）；卡头按推荐性格逐个写 */
  natureChances?: Array<{ nature: string; chance: number }>;
  /** 全设备最好的一对在哪个号（可能不是本号）：悬浮窗拿它画低概率跨号线 */
  bestSourceAccount?: string;
  bestMother?: NestPet;
  bestFather?: NestPet;
}

export interface MotherNestAccount {
  /** 本号未收集的母本蛋数（没有达标母本的蛋；不等于下面能补的条数） */
  gapCount: number;
  pairings: MotherNestPairing[];
  /** 跨号建议：每个蛋只留最高概率的源号，按 chance 降序 */
  tasks: MotherNestTask[];
  /** 只能向小组求助的蛋（本号 / 别的号都只能 30%） */
  helps: MotherHelpItem[];
  /** 本号内概率不到 30% 的线：列出来让用户知道能配，但不占窝（2026-11-20 用户口径） */
  lowPairings?: MotherNestPairing[];
  /**
   * 概率够、但这一轮窝位排不下的本号线（2026-12-05）。
   * 不占窝、不进计划，但「怎么补」仍要能画出来。
   */
  noRoomPairings?: MotherNestPairing[];
  /** 本号母本配窝新占的窝数（已从剩余窝位里扣过） */
  nestsUsed: number;
}

export interface MotherNestInput {
  species: SpeciesEntry[];
  owned: OwnedPet[];
  mode: TargetMode;
  /** 当前目标档位；母本和公都要这个档位（体型 + 声音） */
  grade: TargetGrade;
  /**
   * 判定「已收集」的母本达标条件，应与母本页同一份（推荐性格开关也在这里）。
   * 配窝档位由 `grade` 单独决定：页面可能按更宽的达标条件算已收集，
   * 避免把页面已判为收集的蛋又推成缺口（2026-11-24）。
   */
  criteria: MotherCriteria;
  naturesOf: (gameId: number) => readonly string[];
  /** 每个号的种公覆盖度（同种双收要找未覆盖的种公格） */
  coverageByAccount: ReadonlyMap<
    string,
    { cells: ReadonlyArray<{ groupId: number; natureName: string; grade: TargetGrade; state: string }> }
  >;
  /** 每个号已排的种公方案：用来算新占几个窝，以及「这个号已有同种种公」 */
  plans?: readonly MotherNestPlanUsage[];
  /**
   * 是否把学院小窝（100% 遗传性格）计入判定（2026-12-05）。
   * 只在收集 → 母本页打开；看板保持原来的普通窝口径。
   */
  academyNest?: boolean;
}

interface MotherNestPlanUsage {
  account: string;
  slots: ReadonlyArray<{ pet: { key: string } }>;
  nestsUsed: number;
  nestsTotal: number;
}

/** 子代拿到推荐性格集合中任意一个的概率：双方同性格 0.6 / 单方带 0.3（不累加同一方）。 */
export function recommendedNatureChance(
  motherNature: string,
  fatherNature: string,
  recommended: readonly string[],
): number {
  const result = invokeOrThrow('recommendedNatureChance', [motherNature, fatherNature, recommended]);
  if (typeof result === 'number') return result;
  throw new RocoBridgeError('recommendedNatureChance', 'invalid-result');
}

export function buildMotherNestSuggestions(input: MotherNestInput): Map<string, MotherNestAccount> {
  const {
    species,
    owned,
    mode,
    grade,
    criteria,
    naturesOf,
    plans = [],
    academyNest = false,
  } = input;
  // Freeze the caller's nature choices once per relevant species.
  const ids = new Set(species.filter(s => s.gameId === s.eggGameId).map(s => s.gameId));
  if (criteria.recommendedNatures) {
    for (const pet of owned) if (pet.gender === '母') ids.add(pet.gameId);
  }
  const result = invokeOrThrow('buildMotherNestSuggestions', [{
    ...planningInput(input), mode, grade, criteria, academyNest,
    naturesOf: Object.fromEntries(Array.from(ids, id => [id, naturesOf(id)])),
    eightNatures: Array.from(EIGHT_NATURES),
    collation: collation(species.filter(s => ids.has(s.gameId)).map(s =>
      s.officialName || (s.form ? s.name + '_' + s.form : s.name)), 'zh-Hans-CN'),
    plans: plans.map(({ account, nestsTotal, nestsUsed, slots }) => ({
      account, nestsTotal, nestsUsed, slots: slots.map(({ pet }) => ({ pet: { key: pet.key } })),
    })),
  }]);
  if (Array.isArray(result) && result.every(row => Array.isArray(row) && typeof row[0] === 'string' && row[1])) {
      return new Map(result);
    }
  throw new RocoBridgeError('buildMotherNestSuggestions', 'invalid-result');
}
