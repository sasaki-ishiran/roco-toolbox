import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge.js';
import { planningInput, coverageInput, collation } from './rustPlanning';
import { type TargetGrade, type TargetMode } from './petFilters';
import { type NestPosition } from './nestGeometry';
import { type StudCoverageResult } from './studCoverage';
import type { IndividualBonus, OwnedPet, SpeciesEntry } from './types';

/**
 * 家园配窝方案（第一期：**可配建议** / 补齐种公）。
 *
 * 目标不是「产蛋越多越好」，而是**产出的每颗蛋都是我们要的**。
 *
 * 判定模型按 **M1（多路径）** 建模（用户 2026-10-05 拍板）：**每条公母连线各自独立判定**，
 * 连线越多机会越多。于是最优摆位不是「把每条配对隔离」，而是：
 * - **组内**：把目标相容的精灵摆成紧凑块 → 最大化连线（组内任意公母配对都是我们要的蛋）；
 * - **组间**：拉开 >4.25 格 → 不产生非目标连线（防串窝）。
 * 学院小窝（绿窝）放进它所在那组的紧凑块里、尽量多挂线：既提高它自己命中率（早进 CD），
 * 也让它在 CD 期间「仍计数但不产蛋」时把机会让给同组母窝（催化）。
 *
 * 三档（遗传概率）：学院 100% / 普通双方同性格 60% / 普通单方带 30%；双方都没目标性格 → 不生成。
 * 资源模型：**窝是资源、配对是边**——一只精灵占一个窝，但可以同时和附近多只异性配对。
 * 分配顺序：① 普通 60% 主力 → ② 学院补差（凑不出 60% 的缺口，最多 2 个配对方）→ ③ 普通 30% 兜底。
 * 每档内部再按**公母尽量均衡**收线（2026-10-06 用户口径：11 窝的最优是 5 公 6 母——M1 下公母
 * 连线最多、命中机会最大；**不强制 1:1**，|公−母| ≤ 1 就算均衡，只为避免「1 公挂 N 母」的失衡），
 * 同级里仍按这条线的期望产出从高到低；「补新缺口」仍是硬门槛，只收能补新缺口的线，不为凑数硬加线。
 */
export type NestTier = 'academy' | 'normal60' | 'normal30';

/** 默认窝位：11 = 1 个学院小窝 + 10 个普通小窝。 */
export const DEFAULT_NEST_COUNT = 11;

/** 学院小窝那只最多服务几只普通小窝（12h CD 限制，用户口径）。 */
export const MAX_ACADEMY_PARTNERS = 2;

/**
 * 声音遗传：子代分贝 =（父 + 母）/ 2 **向零取整**。
 * 因此 100 + 100 才是满分 100；100 + 99 只能得 99（不是四舍五入到 100）。
 */
export function averageVoice(fatherDb: number, motherDb: number): number {
  return Math.trunc((fatherDb + motherDb) / 2);
}

export interface NestPet {
  /** 唯一标识（用于判断「学院小窝那只」是母本还是配对方） */
  key: string;
  /** 形态 gameId：只用于取头像，不参与配对判断 */
  gameId: number;
  name: string;
  account: string;
  gender: '公' | '母';
  nature: string;
  voiceDb: number;
  medalBody: string;
  /** 身高 / 体重百分位（背包卡同款展示用；缺数据时为 null） */
  heightPercent?: number | null;
  weightPercent?: number | null;
  /**
   * 个体三维（2026-12-19：一公二母竖屏卡用背包竖屏同款卡，底部要把账号名换成个体）：
   * 从 OwnedPet 原样带过来；老备份没有这一项时不写这个键。
   */
  individualBonuses?: readonly IndividualBonus[];
  /** 游戏里的位置（如「盒子29 第4位」），方便去背包找 */
  box: string;
}

export interface NestPairing {
  tier: NestTier;
  /** 这一窝能补的缺口蛋组 */
  groupIds: number[];
  natureName: string;
  grade: TargetGrade;
  account: string;
  father: NestPet;
  mother: NestPet;
  /** 学院小窝那只（普通档为 null） */
  academyParent: NestPet | null;
  /** 配对方：学院档 = 非学院的那只；普通档 = 另一个亲本（父本） */
  partner: NestPet;
  /** 目标性格的遗传概率：学院 1 / 普通同性格 0.6 / 普通单方 0.3 */
  natureChance: number;
  /**
   * 期望补格数（2026-11-18）：`natureChance × 组数 × 母方性别折算`。
   * 排序与界面「期望 x.x」都用它；母方 8:2 出公时 > natureChance × 组数。
   */
  expectedValue: number;
  distance: number;
  /** 两只精灵所在窝位的坐标（给可视化画连线用） */
  fatherPosition: NestPosition;
  motherPosition: NestPosition;
  expected: { species: string; nature: string; body: string; voice: string };
}

/** 一个窝位：放到哪、放谁、属于哪个连通组（簇）、是不是学院小窝。 */
export interface NestSlot {
  position: NestPosition;
  pet: NestPet;
  cluster: number;
  academy: boolean;
}

/** 会产出非目标蛋的连线（理想情况下应为空；非空说明摆位还有缺陷） */
export interface BlockedLink {
  father: NestPet;
  mother: NestPet;
  distance: number;
  reason: string;
}

/** 这一格归别的号补（本号只是资源库）——界面写「由 X 号出蛋，孵好传过来」。 */
export interface DelegatedItem {
  groupId: number;
  natureName: string;
  grade: TargetGrade;
  byAccount: string;
}

export interface NestPlan {
  account: string;
  pairings: NestPairing[];
  blockedLinks: BlockedLink[];
  slots: NestSlot[];
  nestsUsed: number;
  nestsTotal: number;
  clusters: NestPosition[][];
  /** 没能排上的缺口（**带原因**，直接告诉用户缺什么） */
  unfilled: UnfilledItem[];
  /** 这一格已经分给别的号补：本号不用重复出窝，等蛋传过来孵就行（2026-11-18 多账号） */
  delegated: DelegatedItem[];
  /** 候选配对：生成过但没进方案的组合，供用户自行替换（默认在界面上收起） */
  alternatives: CandidateOption[];
}

/**
 * 缺口没排上的原因（与覆盖度、换蛋共用同一套格子判定）：
 * - `no-room`：手里这对本来能配（或已通），只是**这轮没排上**（窝位/学院名额被占）→ 算配窝候选
 * - `has-mother`：有带这个性格的母、缺公 → **要去弄**一只公
 * - `to-collect`：连一只带这个性格的都没有 → **要去弄**（不弄一只进来，连迭代都启动不了）
 * - `male-scarce`：有带性格的母，但那个蛋组里所有母方物种都 0 公 / 少公（2:8），孵不出种公
 *   （2026-11-18 配窝补全计划：这种缺口不是「没排上」，是这个组本身没有能出公的母方）
 */
export type UnfilledReason = 'no-room' | 'has-mother' | 'to-collect' | 'male-scarce';

export interface UnfilledItem {
  groupId: number;
  natureName: string;
  grade: TargetGrade;
  reason: UnfilledReason;
}

/** 候选配对（没进当前方案、可自行替换） */
export interface CandidateOption {
  tier: NestTier;
  groupIds: number[];
  natureName: string;
  grade: TargetGrade;
  mother: NestPet;
  father: NestPet;
  /** 学院档：学院小窝那只（普通档为 null） */
  academyParent: NestPet | null;
  /** 配对方：学院档 = 非学院的那只；普通档 = 另一个亲本（父本） */
  partner: NestPet;
  natureChance: number;
  /** 这一对精灵的个体标识（界面「换这条」原样回传给 `pinned`；数据变了会自然失效，不会指错精灵） */
  pairKey: string;
  /** 把它摆进来还要新占几个窝（两只都已在方案里就是 0） */
  newNests: number;
  /** 等价配法的条数：同名同性格同档位的几只个体合并成一条展示（选哪只上场没区别） */
  count: number;
  expected: { species: string; nature: string; body: string; voice: string };
}

/** 用户手动指定：某个缺口（性格 + 档位）改用哪一对精灵来配（界面「换这条」）。 */
export interface NestPin {
  account: string;
  natureName: string;
  grade: TargetGrade;
  /** 取自 `CandidateOption.pairKey` */
  pairKey: string;
}

export interface NestPlanInput {
  species: SpeciesEntry[];
  owned: OwnedPet[];
  coverage: StudCoverageResult;
  /**
   * 按账号各算一份覆盖度（2026-11-18 修正）：种公是成体、不能传，
   * 甲号已经有这一格的公，不代表乙号也齐了。缺这个字段时退回全局 `coverage`（老调用/测试）。
   */
  coverageByAccount?: ReadonlyMap<string, StudCoverageResult>;
  mode: TargetMode;
  nestCount?: number;
  /** 用户手动指定的配对（「换这条」）：这些缺口优先交给指定的那一对 */
  pinned?: NestPin[];
}

export function buildNestPlans(input: NestPlanInput): NestPlan[] {
  const { owned, coverage, mode, pinned = [] } = input;
  const order = new Set(owned.map(pet => pet.account));
  for (const row of [coverage, ...(input.coverageByAccount?.values() ?? [])]) {
    for (const cell of row.cells) order.add(cell.natureName);
  }
  const result = invokeOrThrow('buildNestPlans', [{
    ...planningInput(input), collation: collation(order), coverage: coverageInput(coverage), mode, pinned, nestCount: input.nestCount,
  }]);
  if (Array.isArray(result)) return result;
  throw new RocoBridgeError('buildNestPlans', 'invalid-result');
}
