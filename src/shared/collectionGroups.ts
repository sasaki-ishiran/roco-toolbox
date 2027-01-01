/**
 * 小组收集二期：母本组 / 种公组的跨端类型、常量与纯校验。
 *
 * 与 `motherGroups.ts` 的关系：旧接口与旧类型保持不动，本文件只描述二期新增的
 * 「组类型 + 组目标 + 种公摘要 + 认领任务」。Functions 会直接类型导入本文件，
 * 因此**不能有 React / DOM / IndexedDB 依赖**，也不能 import `src/domain/*`
 * （那里依赖图鉴与浏览器数据）。档位与模式的字面量在这里单独声明，领域层用结构化
 * 兼容的同名字面量赋值。
 *
 * 设计见 `docs/superpowers/specs/2026-10-25-小组收集二期-母本组与种公组-design.md`。
 */
import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
import type { PublishedMotherResource } from './motherGroups';

export const COLLECTION_GROUP_SCHEMA_VERSION = 1 as const;

/** 一个组只收一种目标；创建后不可修改。 */
export const COLLECTION_GROUP_TYPES = ['mother', 'stud'] as const;
export type CollectionGroupType = (typeof COLLECTION_GROUP_TYPES)[number];

export const TARGET_MODES = ['single', 'medal', 'perfect'] as const;
export type CollectionTargetMode = (typeof TARGET_MODES)[number];

/** 双牌 / 满分双牌的 4 个组合档位（与领域层 `PetGrade` 一致）。 */
export const PET_TARGET_GRADES = ['大婉', '小婉', '大粗', '小粗'] as const;
/** 单牌模式的 6 种单奖牌（与领域层 `SingleMedal` 一致，2026-12-28）。 */
export const SINGLE_MEDAL_GRADES = ['大块头', '小不点', '婉转声', '+100', '粗嗓门', '-100'] as const;
export const TARGET_GRADES = [...PET_TARGET_GRADES, ...SINGLE_MEDAL_GRADES] as const;
export type CollectionTargetGrade = (typeof TARGET_GRADES)[number];

export const TARGET_MODES_LABELS: Record<CollectionTargetMode, string> = {
  single: '单牌',
  medal: '双牌',
  perfect: '满分双牌',
};

/** 母本声音 / 体型选项（与领域层同名字面量一致）。 */
export const MOTHER_TARGET_VOICES = ['婉转声', '+100', '-100', '粗嗓门'] as const;
export const MOTHER_TARGET_BODIES = ['大块头', '小不点'] as const;

/** 每个模式允许的母本声音：满分双牌只看 ±100，双牌 / 单牌用婉转 / 粗嗓标签。 */
export const motherVoicesForTargetMode = (mode: CollectionTargetMode): string[] => {
  const result = invokeOrThrow('motherVoicesForTargetMode', [mode]);
  if (Array.isArray(result) && result.every(v => typeof v === 'string')) return result;
  throw new RocoBridgeError('motherVoicesForTargetMode', 'invalid-result');
};

/** 种公组目标槽位上限；超过显式报错，不截断。 */
export const STUD_TARGET_MAX_SLOTS = 256;
/** 种公摘要：单账号最多 512 个覆盖格（已覆盖 + 可迭代）。 */
export const STUD_RESOURCE_MAX_SLOTS_PER_ACCOUNT = 512;
/** 种公摘要：最多 50 个账号（与母本一致，便于共用选号界面）。 */
export const STUD_RESOURCE_MAX_ACCOUNTS = 50;
/** 种公摘要请求体上限 256KiB。 */
export const STUD_RESOURCE_MAX_BODY_BYTES = 256 * 1024;

/** 母本自选口径的 criteriaId：默认沿用固定口径，自选时用稳定的 FNV 短哈希。 */
export function motherCriteriaIdOf(input: {
  mode: CollectionTargetMode;
  bodies: readonly string[];
  voices: readonly string[];
  /** 组内是否要求母本性格为推荐性格（2026-10-25）。 */
  requireRecommendedNatures?: boolean;
  /** 组长那一份推荐性格覆盖（蛋 gameId → 性格名）。 */
  natureOverrides?: Record<string, string[]>;
}): string {
  const result = invokeOrThrow('motherCriteriaIdOf', [input]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('motherCriteriaIdOf', 'invalid-result');
}

/** 推荐性格覆盖表的稳定签名：键排序、值去重排序，空值忽略。 */
export function natureOverridesSignature(overrides?: Record<string, string[]>): string {
  const result = invokeOrThrow('natureOverridesSignature', [overrides]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('natureOverridesSignature', 'invalid-result');
}

/**
 * 母本组口径的展示文案（界面「小组口径」用）：模式 + 体型 + 声音 + 是否要求推荐性格。
 * 与目标本身同源，别再写死「母 · 大块头 · +100dB」。
 */
export function motherTargetLabel(
  target: Pick<MotherTargetConfig, 'mode' | 'bodies' | 'voices' | 'requireRecommendedNatures'>,
): string {
  const result = invokeOrThrow('motherTargetLabel', [target]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('motherTargetLabel', 'invalid-result');
}

/** 种公目标的可比性标识：模式 + 排序后的槽位集合。 */
export function studSlotSetIdOf(target: {
  mode: CollectionTargetMode;
  slots: readonly Pick<StudTargetSlot, 'groupId' | 'natureId' | 'grade'>[];
}): string {
  const result = invokeOrThrow('studSlotSetIdOf', [target]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('studSlotSetIdOf', 'invalid-result');
}

/** 槽位键：蛋组 × 性格 × 档位。性格用 id，图鉴改名不影响。 */
export const slotKeyOf = (slot: Pick<StudTargetSlot, 'groupId' | 'natureId' | 'grade'>): string => {
  const result = invokeOrThrow('slotKeyOf', [slot]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('slotKeyOf', 'invalid-result');
};

/** 认领任务的目标键：母本按蛋血脉，种公按槽位。 */
export const motherTargetKey = (eggGameId: number): string => {
  const result = invokeOrThrow('motherTargetKey', [String(eggGameId)]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('motherTargetKey', 'invalid-result');
};
export const studTargetKey = (slot: Pick<StudTargetSlot, 'groupId' | 'natureId' | 'grade'>): string => {
  const result = invokeOrThrow('studTargetKey', [slot]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('studTargetKey', 'invalid-result');
};

export interface MotherTargetConfig {
  kind: 'mother';
  /**
   * 组目标口径（`female-huge-voice100-v3` / `mother-v3-<hash>`）。
   * 与资源摘要的 `all-mothers-v4-*` **不是同一命名空间**，不要拿它当资源 `criteriaId` 用。
   */
  criteriaId: string;
  mode: CollectionTargetMode;
  bodies: string[];
  voices: string[];
  catalogVersion: string;
  /**
   * 组内是否要求母本性格为推荐性格（2026-10-25 用户拍板，旧组默认关闭）。
   * 开启后按「组长那一份推荐性格表」判定，没改过的蛋用图鉴推荐 / 种族值兜底。
   */
  requireRecommendedNatures?: boolean;
  /** 组长那一份推荐性格覆盖：蛋 gameId → 性格名（只存改过的蛋）。 */
  natureOverrides?: Record<string, string[]>;
}

export interface StudTargetSlot {
  groupId: number;
  natureId: number;
  /** 性格显示名只用于展示；判定与比较都用 natureId。 */
  natureName: string;
  grade: CollectionTargetGrade;
}

export interface StudTargetConfig {
  kind: 'stud';
  mode: CollectionTargetMode;
  catalogVersion: string;
  slots: StudTargetSlot[];
}

export type GroupTargetConfig = MotherTargetConfig | StudTargetConfig;

/** 旧组的默认目标：母 · 大块头 · +100dB，与一期固定口径一致。 */
export function defaultMotherTarget(catalogVersion: string): MotherTargetConfig {
  const result = invokeOrThrow('defaultMotherTarget', [catalogVersion]) as MotherTargetConfig | null;
  if (result?.kind === 'mother' && typeof result.criteriaId === 'string' && Array.isArray(result.voices) && Array.isArray(result.bodies)) return result;
  throw new RocoBridgeError('defaultMotherTarget', 'invalid-result');
}

/** 种公组尚未确认目标时的空目标（不计缺口，也不允许发布）。 */
export function emptyStudTarget(catalogVersion: string): StudTargetConfig {
  const result = invokeOrThrow('emptyStudTarget', [catalogVersion]) as StudTargetConfig | null;
  if (result?.kind === 'stud' && Array.isArray(result.slots)) return result;
  throw new RocoBridgeError('emptyStudTarget', 'invalid-result');
}

export interface CollectionGroupConfig {
  groupType: CollectionGroupType;
  targetRevision: number;
  resourceEpoch: number;
  target: GroupTargetConfig | null;
  updatedAt: number;
}

export interface CollectionGroupInfo {
  id: string;
  name: string;
  ownerAccountId: string;
  createdAt: number;
  groupType: CollectionGroupType;
  targetRevision: number;
  resourceEpoch: number;
  target: GroupTargetConfig | null;
}

export interface CollectionGroupSummary {
  id: string;
  name: string;
  ownerAccountId: string;
  memberCount: number;
  groupType: CollectionGroupType;
  targetRevision: number;
  /** 种公组是否已确认目标；母本组恒为 true。 */
  targetReady: boolean;
}

/** 种公摘要里的一格：覆盖或可迭代的槽位 + 来源物种。 */
export interface StudSlotCoverage {
  groupId: number;
  natureId: number;
  grade: CollectionTargetGrade;
  /** 来源物种 gameId，仅用于回游戏里找；不传个体 ID / 声音数值 / 背包。 */
  gameId: number;
}

export interface SharedStudAccount {
  accountKey: string;
  accountName: string;
  sourceExportedAt: string;
  /** 真实公精灵覆盖的槽位（去重、排序）。 */
  covered: StudSlotCoverage[];
  /** 同账号内可自己孵出的槽位（母方带目标性格 + 公方存在 + 母方物种能出公）。 */
  breedable: StudSlotCoverage[];
}

export interface StudResourceDraft {
  schemaVersion: typeof COLLECTION_GROUP_SCHEMA_VERSION;
  kind: 'stud';
  mode: CollectionTargetMode;
  catalogVersion: string;
  /** 目标槽位集合的稳定标识；与服务器目标不一致时拒绝。 */
  targetId: string;
  targetRevision: number;
  accounts: SharedStudAccount[];
}

export interface PublishedStudResource extends StudResourceDraft {
  revision: number;
  publishedAt: number;
}

/** 组详情里的成员：母本组只有 `resource`，种公组只有 `studResource`。 */
export interface CollectionGroupMember {
  accountId: string;
  displayName: string;
  joinedAt: number;
  resourceRevision: number;
  resource: PublishedMotherResource | null;
  studResource: PublishedStudResource | null;
}

export interface CollectionGroupDetail {
  group: CollectionGroupInfo;
  members: CollectionGroupMember[];
}

/* ---------- 认领任务 ---------- */

export const TASK_STATUSES = ['open', 'claimed', 'closed'] as const;
export type CollectionTaskStatus = (typeof TASK_STATUSES)[number];

export interface CollectionTaskRecord {
  groupId: string;
  targetRevision: number;
  targetKey: string;
  round: number;
  status: CollectionTaskStatus;
  ownerAccountId: string | null;
  /** 每次状态变化递增，用于客户端判断是否过期。 */
  version: number;
  updatedAt: number;
  closedAt: number | null;
}

export interface CollectionTaskView extends CollectionTaskRecord {
  /** 当前目标修订下、已发布成员是否都确认无来源。 */
  confirmed: boolean;
  /** 未确认时的原因：有人未发布 / 版本不兼容。 */
  pendingMemberIds: string[];
}

/* ---------- 需求承接（2026-10-26） ---------- */

/**
 * 成员发布的需求：某颗蛋 + 一个性格。
 *
 * 2026-10-26 用户口径：**一个性格算一条需求**。发需求时勾了两个性格就成了两条，
 * 接单也按单条（一个人可以接「固执」那条，另一个人接「平和」那条）。
 * `nature === ''` 表示不挑性格。
 */
export const DEMAND_STATUSES = ['open', 'claimed', 'done'] as const;
export type CollectionDemandStatus = (typeof DEMAND_STATUSES)[number];

export const DEMAND_STATUS_LABELS: Record<CollectionDemandStatus, string> = {
  open: '待承接',
  claimed: '已接单',
  done: '已完成',
};

/** 一条需求最多几个性格、单个性格名的长度上限（防异常请求体）。 */
export const DEMAND_NATURE_MAX = 6;
export const DEMAND_NATURE_LENGTH_MAX = 8;

/**
 * 需求 / 承接上限（2026-11-06 用户要求额度翻倍）：
 * 20 人 × 约 5 蛋 ≈ 100 份供给；附近页能按需求中心命中后，需求消耗更快，
 * 允许每人发 10 条（按「10 × 本人在本组发布的游戏账号数」算，多号多额度）。
 */
export const DEMAND_LIMIT_PER_ACCOUNT = 10;
/** 单成员绝对上限（防刷屏）。 */
export const DEMAND_LIMIT_PER_MEMBER_CAP = 40;
/** 单个小组需求总数上限（20 人 × 20）。 */
export const DEMAND_LIMIT_PER_GROUP = 400;

/** 某成员在当前小组的需求上限；账号数未发布时按 1 算。 */
export function demandLimitPerMember(accountCount: number): number {
  const result = invokeOrThrow('demandLimitPerMember', [accountCount]);
  if (typeof result === 'number' && Number.isSafeInteger(result)) return result;
  throw new RocoBridgeError('demandLimitPerMember', 'invalid-result');
}

/* ---------- 需求口径（2026-10-27 目标口径统一） ---------- */

/**
 * 需求单：蛋 + 性格 + 性别 + 体型 + 声音。
 * 空字符串统一表示「不挑 / 不限」，**不参与匹配**，不是去找一个空值个体。
 */
export const DEMAND_GENDERS = ['母', '公', ''] as const;
export type DemandGender = (typeof DEMAND_GENDERS)[number];
/**
 * 体型档位（2026-11-01 新增极端档）：
 * - 大块头 / 小不点：奖牌档（体重 98% / 2%）；
 * - 满体重 / 零体重：极端档，体重正好 100% / 0%，卡片上换带 MAX / MIN 缎带的奖牌图。
 */
export const DEMAND_BODIES = ['大块头', '小不点', '满体重', '零体重', ''] as const;
export type DemandBody = (typeof DEMAND_BODIES)[number];
export const DEMAND_VOICES = ['+100', '-100', '婉转声', '粗嗓门', ''] as const;
export type DemandVoice = (typeof DEMAND_VOICES)[number];

export const DEFAULT_DEMAND_GENDER: DemandGender = '母';
export const DEFAULT_DEMAND_BODY: DemandBody = '大块头';
export const DEFAULT_DEMAND_VOICE: DemandVoice = '+100';

export const isDemandGender = (value: unknown): value is DemandGender => {
  const result = invokeOrThrow('isDemandGender', [value]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isDemandGender', 'invalid-result');
};
export const isDemandBody = (value: unknown): value is DemandBody => {
  const result = invokeOrThrow('isDemandBody', [value]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isDemandBody', 'invalid-result');
};
export const isDemandVoice = (value: unknown): value is DemandVoice => {
  const result = invokeOrThrow('isDemandVoice', [value]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isDemandVoice', 'invalid-result');
};

export interface DemandCriteria {
  eggGameId: number;
  /** 空字符串 = 不挑性格。 */
  nature: string;
  gender: DemandGender;
  body: DemandBody;
  voice: DemandVoice;
}

export interface CollectionDemand extends DemandCriteria {
  groupId: string;
  demanderAccountId: string;
  status: CollectionDemandStatus;
  claimerAccountId: string | null;
  /**
   * 认领人标记「已上窝」的时间；null / 缺省 = 还没上窝（2026-11-08）。
   * 发布人据此看到「已上窝 → 待我确认」。
   */
  placedAt?: number | null;
  version: number;
  createdAt: number;
  updatedAt: number;
  /**
   * 是否要求这对亲本进学院小窝（绿窝，性格 100% 遗传）。2026-11-01 新增：
   * 旧需求 / 旧服务端没有这个字段时按 false 处理，不参与 demandKeyOf 与撤回条件。
   */
  requireGreenNest?: boolean;
}

/** 「你承接的需求已完成」回执只需要最近这些条，不做全量历史。 */
export const DEMAND_RECENT_COMPLETED_LIMIT = 20;

/**
 * 需求中心一次拉全的数据（2026-11-01）。
 *
 * 已完成的单不再随列表下发（归档行只增不减，会让长期小组的响应线性膨胀），
 * 改为：`completedCounts` 供成员区「已结单 N」，`myRecentCompleted` 供完成回执。
 */
export interface CollectionDemandFeed {
  /** 未完成的需求（open / claimed）。 */
  demands: CollectionDemand[];
  /** 按承接人累计的已结单数（全时段）。 */
  completedCounts: Record<string, number>;
  /** 当前身份承接的最近 N 条已完成。 */
  myRecentCompleted: CollectionDemand[];
}

/** 需求行的唯一标识（前端选择 / 撤回 / 接单共用，不依赖行号）。 */
export function demandKeyOf(demand: DemandCriteria): string {
  const result = invokeOrThrow('demandKeyOf', [demand]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('demandKeyOf', 'invalid-result');
}

/** 需求性格是否合法：0~6 个、非空、长度受限、去重后仍合法。 */
export function isValidDemandNatures(value: unknown): value is string[] {
  const result = invokeOrThrow('isValidDemandNatures', [value]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isValidDemandNatures', 'invalid-result');
}

/* ---------- 校验辅助（前后端共用） ---------- */

export const isCollectionGroupType = (value: unknown): value is CollectionGroupType => {
  const result = invokeOrThrow('isCollectionGroupType', [value]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isCollectionGroupType', 'invalid-result');
};

export const isTargetMode = (value: unknown): value is CollectionTargetMode => {
  const result = invokeOrThrow('isTargetMode', [value]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isTargetMode', 'invalid-result');
};

export const isTargetGrade = (value: unknown): value is CollectionTargetGrade => {
  const result = invokeOrThrow('isTargetGrade', [value]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isTargetGrade', 'invalid-result');
};

/** 按目标模式分级校验档位：单牌只认 6 种单奖牌，双牌 / 满分双牌只认 4 组合档位。 */
export const isTargetGradeForMode = (
  value: unknown,
  mode: CollectionTargetMode,
): value is CollectionTargetGrade => {
  const result = invokeOrThrow('isTargetGradeForMode', [value, mode]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isTargetGradeForMode', 'invalid-result');
};

/** 组目标是否可以用于计算缺口 / 发布：种公组必须至少一个槽位。 */
export function isTargetReady(
  groupType: CollectionGroupType,
  target: GroupTargetConfig | null,
): boolean {
  const result = invokeOrThrow('isTargetReady', [groupType, target]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isTargetReady', 'invalid-result');
}

/** 推荐性格覆盖：最多多少个蛋、每颗蛋最多几个性格（防止异常请求体）。 */
export const NATURE_OVERRIDE_MAX_EGGS = 900;
export const NATURE_OVERRIDE_MAX_NATURES = 6;

/** 覆盖表是否合法：键是正整数、值是 1~6 个非空性格名。 */
export function isValidNatureOverrides(value: unknown): value is Record<string, string[]> {
  const result = invokeOrThrow('isValidNatureOverrides', [value]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isValidNatureOverrides', 'invalid-result');
}

/** 母本目标是否合法：模式与声音/体型必须匹配，覆盖表结构合法。 */
export function isValidMotherTarget(target: MotherTargetConfig): boolean {
  const result = invokeOrThrow('isValidMotherTarget', [target]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isValidMotherTarget', 'invalid-result');
}

/** 种公目标是否合法：槽位不重复、数量与取值在范围内。 */
export function isValidStudTarget(target: StudTargetConfig): boolean {
  const result = invokeOrThrow('isValidStudTarget', [target]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isValidStudTarget', 'invalid-result');
}
