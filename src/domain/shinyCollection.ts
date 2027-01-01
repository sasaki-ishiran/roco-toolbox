/**
 * 异色收集领域入口（Rust 域实现：rust/roco-domain/src/shiny_collection.rs，经 rustBridge 调用）。
 *
 * 去 TS 兼容（P1，T-20261231-03）后的约定：
 * - 所有计算都走 `invokeOrThrow` 调 Rust 桥，本模块不再保留 TS 回退或兼容副本。
 * - 桥不可用 → RocoBridgeError(op, 'bridge-unavailable')；桥判不支持（undefined / 显式 { unsupported: true }）→ 'unsupported'；
 *   null 是合法 JSON 空值，原样透传（本模块仅 shinyNatureTypeOf 的「未知性格」合法为 null，其余 op 遇 null 按各自 invalid-result 抛出）；
 *   桥返回值的形状不符合调用方契约 → 'invalid-result'（由本模块抛出）；桥自身抛错原样传播。
 * - 入参按普通 JSON 序列化：不再检测 accessor/getter，输出均为普通对象，不保留入参的引用身份。
 * - 多轮回调协议（buildShinyTargets / buildShinyPlans / buildShinyFallbackPlans / analyzeShinyMotherLineages /
 *   computeShinyCollectionProgress）保持原有请求次数、顺序与短路语义。
 *
 * origin/test 独有业务口径（Rust 域实现已覆盖，合并时保留说明）：
 * - 2026-12-26 第五轮：种公只看性别与能否繁育，不要求物种有异色形态（普通/无形态公本也可配）；
 * - 多形态（枯水期/储水时/磨损/上下弦等）只要图鉴登记 has_shiny 就各自建一条形态链，各算各的目标；
 * - 满分双牌要求父母双方都达到该奖牌组合的满分条件（预估子代满分不算）；
 * - 只有本号真异色母本在图鉴里达标才算 quality === true（待孵蛋、别号、被排除账号不算本号达成）。
 */
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import { collation } from './rustPlanning';
import type { OwnedPet, SpeciesEntry } from './types';
import type { MotherGroup, TargetGrade, TargetMode } from './petFilters';
import type { MotherCriteria } from './motherCriteria';
import type { CoverageSlot } from './studCoverage';

export {
  isShinyCapableSpecies,
  isLordShinyForm,
  isTrueShinyForm,
  isTrueShinyPet,
  shinyLineageKey,
  shinyLineageOfPet,
} from './shinyIdentity';

/** 异色收集的六大增益类（按性格加项属性分，2026-12-24 口径）。 */
export type ShinyNatureTypeKey = 'atk' | 'def' | 'spa' | 'spd' | 'spe' | 'hp';

export interface ShinyNatureType {
  key: ShinyNatureTypeKey;
  label: string;
  natures: readonly string[];
  preferred: string;
}

export const SHINY_NATURE_TYPES: readonly ShinyNatureType[] = [
  { key: 'atk', label: '物攻', preferred: '固执', natures: ['大胆', '固执', '调皮', '勇敢', '逞强'] },
  { key: 'def', label: '物防', preferred: '天真', natures: ['稳重', '天真', '懒散', '悠闲', '坦率'] },
  { key: 'spa', label: '魔攻', preferred: '聪明', natures: ['聪明', '专注', '偏执', '冷静', '理性'] },
  { key: 'spd', label: '魔防', preferred: '警惕', natures: ['警惕', '温顺', '害羞', '慎重', '焦虑'] },
  { key: 'spe', label: '速度', preferred: '胆小', natures: ['胆小', '急躁', '开朗', '莽撞', '热情'] },
  { key: 'hp', label: '生命', preferred: '沉默', natures: ['沉默', '忧郁', '平和', '粗心', '踏实'] },
];

/** 既有「八大性格」口径（看板/种公同款）。 */
export const SHINY_EIGHT_NATURES: readonly string[] = ['固执', '平和', '开朗', '沉默', '聪明', '胆小', '踏实', '急躁'];

/** 表情分组（开心/闭眼一个组含两个性格）。 */
export const SHINY_FACES: readonly { key: string; label: string; natures: readonly string[] }[] = [
  { key: 'sad', label: '伤心', natures: ['胆小'] },
  { key: 'angry', label: '生气', natures: ['急躁'] },
  { key: 'happy', label: '开心', natures: ['开朗', '天真'] },
  { key: 'eyes', label: '闭眼', natures: ['悠闲', '懒散'] },
];

export const ALL_SHINY_NATURES: readonly string[] = SHINY_NATURE_TYPES.flatMap((item) => item.natures);

export function shinyNatureTypeOf(nature: string): ShinyNatureType | null {
  // Rust 对未收录的性格返回合法 JSON null（域内不支持 / 非字符串入参才是 {"unsupported":true}，由 invokeOrThrow 抛 unsupported）。
  const key = invokeOrThrow('shinyNatureTypeOf', [nature]);
  if (key === null) return null;
  if (typeof key !== 'string') throw new RocoBridgeError('shinyNatureTypeOf', 'invalid-result');
  return SHINY_NATURE_TYPES.find((item) => item.key === key) ?? null;
}

export type ShinyTargetStatus = 'done' | 'todo' | 'missing';

export interface ShinyTarget {
  key: string;
  /** 蛋物种 id：按蛋组筛选 / 归属蛋用 */
  eggGameId: number;
  /** 该异色形态的代表物种 id（多形态同蛋时用于显示对应形态的头像） */
  formGameId: number;
  name: string;
  number: string;
  eggGroups: number[];
  recommended: string[];
  mainNature: string;
  mainType: ShinyNatureTypeKey | null;
  status: ShinyTargetStatus;
  shinyCount: number;
  shinyMale: number;
  shinyFemale: number;
}

/**
 * 可异色形态清单：按「异色形态链」（同一颗蛋 + 同一条进化链）聚合。
 * 同一个蛋可能有多个异色形态（如海盔虫 本来的样子 / 磨损的样子、加油蟹 两只 / 单只海葵），
 * 每个形态各是一条独立目标；异色个体只给它所属的那条形态链计数，不能顶替别的形态。
 */
export function buildShinyTargets(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  naturesOf: (gameId: number) => readonly string[],
): ShinyTarget[] {
  const request = invokeOrThrow('buildShinyTargets', [speciesList, []]);
  if (Array.isArray(request)) return request as ShinyTarget[];
  if (hasRequests<number>(request)) {
    // Each form triggers its own lookup even when two forms share an egg.
    const responses = request.requests.map(([id]) => [...naturesOf(id)]);
    const rows = invokeOrThrow('buildShinyTargets', [speciesList, owned.map(shinyPetInput), responses]);
    if (Array.isArray(rows)) return rows as ShinyTarget[];
  }
  throw new RocoBridgeError('buildShinyTargets', 'invalid-result');
}

export interface PetShape {
  voiceDb: number | null;
  weightPercent?: number | null;
}

export function isVoiceDouble(voiceDb: number | null): boolean {
  return Math.abs(voiceDb ?? 0) >= 96;
}

export function isVoiceFull(voiceDb: number | null): boolean {
  return Math.abs(voiceDb ?? 0) >= 100;
}

export function isWeightDouble(weightPercent: number | null | undefined): boolean {
  return weightPercent != null && (weightPercent >= 98 || weightPercent <= 2);
}

export function isWeightFull(weightPercent: number | null | undefined): boolean {
  return weightPercent != null && (weightPercent >= 100 || weightPercent <= 0);
}

export function isDoubleShape(shape: PetShape): boolean {
  return isVoiceDouble(shape.voiceDb) && isWeightDouble(shape.weightPercent);
}

export function isFullShape(shape: PetShape): boolean {
  return isVoiceFull(shape.voiceDb) && isWeightFull(shape.weightPercent);
}

export type ShinyPairState = 'done' | 'double' | 'iter' | 'gap';

export interface ShinyPairEvaluation {
  state: ShinyPairState;
  gens: number | null;
  childVoice: number;
  childWeight: number | null;
}

/** 当前看板目标条件：模式 + 选中的条件奖牌（单牌为六种单奖牌之一）。 */
export interface ShinyTargetScope {
  mode: TargetMode;
  grade: TargetGrade;
}

/** 声音：父母实际档值平均后向零取整；体重按平均百分位估算（标「估」）。 */
export function nextShinyGeneration(seed: PetShape, anchor: PetShape): PetShape {
  const child = invokeOrThrow('nextShinyGeneration', [shapeInput(seed), shapeInput(anchor)]);
  if (
    child === null ||
    typeof child !== 'object' ||
    Array.isArray(child) ||
    typeof (child as PetShape).voiceDb !== 'number' ||
    ((child as PetShape).weightPercent != null && typeof (child as PetShape).weightPercent !== 'number')
  ) {
    throw new RocoBridgeError('nextShinyGeneration', 'invalid-result');
  }
  return child as PetShape;
}

/**
 * 预估子代是否命中当前目标奖牌（仅用于异色迭代估算，不是实际个体判定）：
 * - 单牌：按所选单奖牌判定（体型牌以体重向 98%/2% 逼近估算，声音牌同现有阈值）；
 * - 双牌：按 GRADE_BODY/GRADE_VOICE 的方向（大/小、婉/粗），声音 |dB|>=96、体重 98%/2%；
 * - 满分双牌：同方向，声音必须 ±100、体重 100%/0%。
 */
export function meetsShinyTarget(shape: PetShape, mode: TargetMode, grade: TargetGrade): boolean {
  const result = invokeOrThrow('meetsShinyTarget', [shapeInput(shape), mode, grade]);
  if (typeof result !== 'boolean') throw new RocoBridgeError('meetsShinyTarget', 'invalid-result');
  return result;
}

export function evaluateShinyPair(
  mother: PetShape,
  stud: PetShape,
  scope?: ShinyTargetScope | null,
): ShinyPairEvaluation {
  const result = invokeOrThrow('evaluateShinyPair', [shapeInput(mother), shapeInput(stud), scope ?? null]);
  if (
    result === null ||
    typeof result !== 'object' ||
    typeof (result as ShinyPairEvaluation).state !== 'string' ||
    !(result as ShinyPairEvaluation).state ||
    typeof (result as ShinyPairEvaluation).childVoice !== 'number'
  ) {
    throw new RocoBridgeError('evaluateShinyPair', 'invalid-result');
  }
  return result as ShinyPairEvaluation;
}

export type ShinyPairGroup = 'double' | 'single' | 'form';

export interface ShinyPlan {
  id: string;
  group: ShinyPairGroup;
  account: string;
  mother: OwnedPet;
  motherKey: string;
  stud: OwnedPet;
  studKey: string;
  motherBase: SpeciesEntry;
  studBase: SpeciesEntry;
  /** 仅种公推荐使用，按后代所属血脉排清单优先级。 */
  studPriority?: number;
  alternatives: OwnedPet[];
  mainNature: string;
  recommended: string[];
  mainHit: number;
  shinyRate: number;
  overall: number;
  evaluation: ShinyPairEvaluation;
}

export const SHINY_GROUPS: readonly { key: ShinyPairGroup; label: string; rate: number }[] = [
  { key: 'double', label: '双异色', rate: 1.44 },
  { key: 'single', label: '单异色', rate: 0.72 },
  // 普通 × 普通也能极小概率孵出异色蛋；这里只给一个极低估值用于排序与展示，不是官方精确概率。
  { key: 'form', label: '可异色形态', rate: 0.05 },
];


export const shinyGroupRate = (group: ShinyPairGroup): number => {
  const value = invokeOrThrow('shinyGroupRate', [group]);
  if (typeof value !== 'number') throw new RocoBridgeError('shinyGroupRate', 'invalid-result');
  return value;
};

export type ShinyPanelFocus = 'all' | 'studs' | 'mothers';

/**
 * 看板并入后的路线口径：
 * - studs：种公推荐只保留可直接达成或可迭代的路线，gap（无路线）不占推荐位；
 * - mothers：母本缺口只保留未达成的路线（double / iter / gap），已达成的不再算缺口；
 * - all：图鉴面板用的全量拷贝。
 */
export function shinyPlansForFocus(
  plans: readonly ShinyPlan[],
  focus: ShinyPanelFocus,
): ShinyPlan[] {
  if (focus === 'mothers') return plans.filter((plan) => plan.evaluation.state !== 'done');
  if (focus === 'studs') return plans.filter((plan) => plan.evaluation.state !== 'gap');
  return [...plans];
}

export function mainNatureChance(motherNature: string, studNature: string, mainNature: string): number {
  const result = invokeOrThrow('mainNatureChance', [motherNature, studNature, mainNature]);
  if (typeof result !== 'number') throw new RocoBridgeError('mainNatureChance', 'invalid-result');
  return result;
}

/** 奖牌质量分（声音满/双牌 2/1 分 + 体重满/双牌 2/1 分）：异色面板优先补区块选公排序复用，不读 OwnedPet 上不存在的字段。 */
export function qualityScore(pet: OwnedPet): number {
  const result = invokeOrThrow('qualityScore', [shapeInput(pet)]);
  if (typeof result !== 'number') throw new RocoBridgeError('qualityScore', 'invalid-result');
  return result;
}

/**
 * 从「本号」背包里生成异色配窝方案：
 * - 同一账号内，按每个母本蛋链挑一只最优母本（有异色先用异色）；
 * - 在同账号、共享蛋组的公本里自动挑综合最优的一只（先双异色/单异色，再品质，再主性格）；
 * - 一只母本只配一个种公；同一只种公可被多张卡共用（只提醒不拦截）。
 * - 2026-12-26 第五轮口径：母本物种仍须登记可异色形态；种公只要求是同账号、能繁育的公本，
 *   不要求物种有异色形态（无形态物种/形态的公本也可配，按真实异色标记落 single / form）。
 * - 传入 `scope` 且 `scope.mode === 'perfect'`（满分双牌）时，母本与种公候选先按当前目标
 *   `meetsShinyTarget` 过滤（双方都必须满分且方向正确），再在合格候选里按既有排序挑最优；
 *   非 perfect（medal / single）与不传 scope 时保持原排序，不做目标过滤。
 */
/** 稳定序列化键：忽略键序与 undefined，用来把桥返回的 JSON 宠物贴回原入参引用。 */
function canonicalPetJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalPetJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().filter((key) => obj[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalPetJson(obj[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** 一次性固化 owned 的异色 getter（多轮桥调用只读取一次），并保留原始引用以便回填。 */
function snapshotOwnedForBridge(owned: readonly OwnedPet[]): {
  snapshot: OwnedPet[];
  restore: (pet: OwnedPet) => OwnedPet;
} {
  const snapshot = owned.map((pet) => {
    // 先解构再展开：直接 `{...pet}` 会触发 getter，再读一次就变成每只两次。
    const { isShiny, ...rest } = pet;
    return { ...rest, isShiny: Boolean(isShiny) };
  });
  const byKey = new Map<string, OwnedPet>();
  const byCaptureId = new Map<string, OwnedPet>();
  for (let index = 0; index < owned.length; index += 1) {
    const snap = snapshot[index];
    byKey.set(canonicalPetJson(snap), owned[index]);
    if (typeof snap.captureId === 'string' && snap.captureId) byCaptureId.set(snap.captureId, owned[index]);
  }
  const restore = (pet: OwnedPet): OwnedPet =>
    byKey.get(canonicalPetJson(pet)) ??
    (typeof pet?.captureId === 'string' ? byCaptureId.get(pet.captureId) : undefined) ??
    pet;
  return { snapshot, restore };
}

export function buildShinyPlans(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  naturesOf: (gameId: number) => readonly string[],
  scope?: ShinyTargetScope | null,
): ShinyPlan[] {
  const scopeArg = scope ?? null;
  const { snapshot, restore } = snapshotOwnedForBridge(owned);
  let result = invokeOrThrow('buildShinyPlans', [speciesList, snapshot, scopeArg]);
  const answers: string[][] = [];
  for (let round = 0; round < 50; round += 1) {
    if (Array.isArray(result)) {
      const plans = result as ShinyPlan[];
      for (const plan of plans) {
        plan.mother = restore(plan.mother);
        plan.stud = restore(plan.stud);
        plan.alternatives = plan.alternatives.map(restore);
      }
      return plans;
    }
    if (!hasRequests<number>(result) || result.requests.length === 0) break;
    for (const group of result.requests) {
      for (const eggId of group) answers.push([...naturesOf(eggId)]);
    }
    result = invokeOrThrow('buildShinyPlans', [speciesList, snapshot, scopeArg, answers]);
  }
  throw new RocoBridgeError('buildShinyPlans', 'invalid-result');
}

/** 先找本号未覆盖的目标，再比较能传该性格的所有同号配对。每只母本只分配一次，同血脉优先补更多未分配的蛋组与性格。 */
export function buildShinyStudPlans(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  scope: ShinyTargetScope,
  coverageSlots: readonly CoverageSlot[],
): ShinyPlan[] {
  const result = invokeOrThrow('buildShinyStudPlans', [speciesList, owned, scope, coverageSlots]);
  if (Array.isArray(result)) return result as ShinyPlan[];
  throw new RocoBridgeError('buildShinyStudPlans', 'invalid-result');
}

/** 用「换一只」后的新种公重算一张方案（保持母本/主性格/候选池）。 */
export function withPlanStud(
  plan: ShinyPlan,
  stud: OwnedPet,
  studKey?: string,
  scope?: ShinyTargetScope | null,
  studBase?: SpeciesEntry | null,
): ShinyPlan {
  const result = invokeOrThrow('withPlanStud', [plan, stud, studKey ?? null, scope ?? null, studBase ?? null]);
  if (
    result !== null &&
    typeof result === 'object' &&
    !Array.isArray(result) &&
    'mother' in result &&
    'stud' in result &&
    'studKey' in result &&
    'group' in result &&
    'mainHit' in result &&
    'shinyRate' in result &&
    'overall' in result &&
    'evaluation' in result
  ) {
    return result as ShinyPlan;
  }
  throw new RocoBridgeError('withPlanStud', 'invalid-result');
}

/**
 * 「听天由命」兜底线（2026-12-26 口径）：
 * 当普通异色配窝路线一条都没算出来时，为当前账号里可异色形态、可繁育的母本，
 * 找同账号、共享蛋组的可繁育公本，生成兜底方案。
 * - 形态准入（第五轮口径）：母本物种必须是 isShinyCapableSpecies 为真；种公不要求有异色形态，
 *   只要物种存在、蛋组可繁育、与母本共享蛋组即可；
 * - 实际异色状态仍按双方真实异色标记落入 double / single / form 三组，套用原概率公式
 *   （无形态公本即使标了 isShiny 也不算真异色）；
 * - 没有合格公本的母本不出卡。
 */
export function buildShinyFallbackPlans(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  naturesOf: (gameId: number) => readonly string[],
): ShinyPlan[] {
  let result = invokeOrThrow('buildShinyFallbackPlans', [speciesList, owned]);
  const answers: string[][] = [];
  for (let round = 0; round < 50; round += 1) {
    if (Array.isArray(result)) return result as ShinyPlan[];
    if (!hasRequests<number>(result) || result.requests.length === 0) break;
    for (const group of result.requests) {
      for (const eggId of group) answers.push([...naturesOf(eggId)]);
    }
    result = invokeOrThrow('buildShinyFallbackPlans', [speciesList, owned, answers]);
  }
  throw new RocoBridgeError('buildShinyFallbackPlans', 'invalid-result');
}

/**
 * 形态准入（2026-12-26 第五轮口径）：只要求母本物种登记了可异色形态（isShinyCapableSpecies 为真）。
 * 种公不要求有异色形态——无形态物种/形态的公本只要可繁育也可作种公；
 * 普通未异色母本也允许；这里只看物种形态，不看个体当前是否异色。
 */
export function isShinyPlanAdmitted(plan: ShinyPlan): boolean {
  const result = invokeOrThrow('isShinyPlanAdmitted', [plan]);
  if (typeof result !== 'boolean') throw new RocoBridgeError('isShinyPlanAdmitted', 'invalid-result');
  return result;
}

export interface ShinyPlanVisibility {
  focus: ShinyPanelFocus;
  /**
   * 当前账号（scopedOwned）+ 当前 mode 下，异色母本图鉴已达标（quality === true）的异色形态链 lineageKey 集合，
   * 由 shinyQualifiedMotherLineages / buildShinyMotherGroups 的结果给出。
   * 不传（例如没有选目标模式）时母本缺口只按 evaluation.state !== 'done' 判定。
   */
  qualifiedLineages?: ReadonlySet<string>;
}

/**
 * 单张方案（含 fallback「听天由命」线）在看板当前 focus 下是否可见（2026-12-26 口径）：
 * - 先过形态准入：母本物种没有异色形态 → 任何 focus 都不出卡（种公不要求有异色形态）；
 * - studs：只留可直接达成/可迭代（state !== 'gap'），不受母本图鉴 quality 过滤；
 * - mothers：选了 mode（提供 qualifiedLineages）时真实缺口只看质量 —— 该方案母本所属异色形态链
 *   在当前账号 + 当前 mode 下 quality === true（异色母本图鉴已达标）→ 不出卡（即使 state !== 'done'）；
 *   未收录 / 未达标（quality === false）仍出卡（即使配对已 done，再由看板目标门槛如满分来筛）；
 *   没选 mode（未提供 qualifiedLineages）时沿用旧口径：state === 'done' 不算缺口；
 * - all：准入后全部保留。
 */
export function shinyPlanVisible(plan: ShinyPlan, options: ShinyPlanVisibility): boolean {
  const result = invokeOrThrow('shinyPlanVisible', [
    plan,
    {
      focus: options.focus,
      qualifiedLineages: options.qualifiedLineages === undefined ? null : [...options.qualifiedLineages],
    },
  ]);
  if (typeof result !== 'boolean') throw new RocoBridgeError('shinyPlanVisible', 'invalid-result');
  return result;
}

/** 看板 focus 过滤的统一入口：所有方案（含 fallback）都走同一套形态准入 + 真实缺口判定。 */
export function shinyPlansForView(plans: readonly ShinyPlan[], options: ShinyPlanVisibility): ShinyPlan[] {
  const indices = invokeOrThrow('shinyPlansForView', [
    plans.map(({ motherBase: base, evaluation }) => ({
      motherBase: {
        form: base.form?.trim(), isLordEvolution: base.isLordEvolution, hasShiny: base.hasShiny,
        eggGameId: base.eggGameId, key: base.key ?? String(base.gameId), evolutionId: base.evolutionId,
      },
      state: evaluation.state,
    })),
    { focus: options.focus, qualifiedLineages: options.qualifiedLineages && [...options.qualifiedLineages] },
  ]);
  if (
    !Array.isArray(indices) ||
    !indices.every((index) => typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < plans.length)
  ) {
    throw new RocoBridgeError('shinyPlansForView', 'invalid-result');
  }
  return (indices as number[]).map((index) => plans[index]);
}

function shinyPetInput(pet: OwnedPet) {
  const { gameId, nature, gender, isShiny, voiceDb, heightPercent, weightPercent, medalBody } = pet;
  return { account: pet.account, gameId, nature, gender, isShiny, voiceDb, heightPercent, weightPercent, medalBody };
}

function hasRequests<T>(value: unknown): value is { requests: T[][] } {
  return !!value && typeof value === 'object' && 'requests' in value && Array.isArray(value.requests);
}

function motherInput(species: readonly SpeciesEntry[], owned: readonly OwnedPet[], mode: TargetMode) {
  const keys = species.flatMap(({ eggGameId, gameId, evolutionId, key }) => {
    if (eggGameId == null) return [];
    const suffix = evolutionId ?? key ?? String(gameId);
    return [`${eggGameId}:${suffix}`, `egg:${eggGameId}`, `egg:${eggGameId}#${suffix}`];
  });
  return { species, owned: owned.map(shinyPetInput), mode, collation: collation(keys) };
}

function motherResult(
  op: 'analyzeShinyMotherLineages' | 'computeShinyCollectionProgress',
  input: ReturnType<typeof motherInput> & { motherCriteria?: MotherCriteria },
  naturesOf?: (gameId: number) => readonly string[],
): unknown {
  const result = invokeOrThrow(op, [input, naturesOf ? null : []]);
  if (!naturesOf || !hasRequests<[number, string]>(result)) return result;
  // Rust 先给出待查的候选母本；按 Array.some 的短路语义逐个解析回调，重复的 gameId 不做合并。
  const responses: string[][] = [];
  for (const group of result.requests) {
    for (const [id, nature] of group) {
      const answer = [...naturesOf(id)];
      responses.push(answer);
      if (answer.includes(nature)) break;
    }
  }
  return invokeOrThrow(op, [input, responses]);
}

/**
 * 异色母本清单：按「异色形态链」（同一颗蛋 + 同一条进化链）分组。
 * 与普通母本按蛋分组不同——同一颗蛋的多个异色形态（如海盔虫 本来的 / 磨损的样子、
 * 加油蟹 两只 / 单只海葵）在异色口径下是多个独立目标，必须各自保留、各自统计已收集。
 * 只有异色个体计入成员，非异色/首领异色不计。
 */
export function analyzeShinyMotherLineages(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  mode: TargetMode,
  criteria?: MotherCriteria,
  naturesOf?: (gameId: number) => readonly string[],
): { groups: MotherGroup[]; qualifiedLineages: ReadonlySet<string> } {
  const rows = motherResult('analyzeShinyMotherLineages', {
    ...motherInput(speciesList, owned, mode), motherCriteria: criteria,
  }, naturesOf);
  if (rows !== null && typeof rows === 'object' && !Array.isArray(rows)) {
    const { groups, qualifiedLineages } = rows as { groups?: unknown; qualifiedLineages?: unknown };
    if (Array.isArray(groups) && Array.isArray(qualifiedLineages)) {
      return { groups: groups as MotherGroup[], qualifiedLineages: new Set(qualifiedLineages as string[]) };
    }
  }
  throw new RocoBridgeError('analyzeShinyMotherLineages', 'invalid-result');
}

export function buildShinyMotherGroups(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  mode: TargetMode,
): MotherGroup[] {
  const groups = invokeOrThrow('buildShinyMotherGroups', [motherInput(speciesList, owned, mode)]);
  if (Array.isArray(groups)) return groups as MotherGroup[];
  throw new RocoBridgeError('buildShinyMotherGroups', 'invalid-result');
}

/**
 * 当前账号（scopedOwned）+ 当前 mode 下，异色母本图鉴已达标（buildShinyMotherGroups 的 quality === true）
 * 的异色形态链 lineageKey 集合，供看板母本缺口「真实缺口」判定（仅 focus === 'mothers' 生效）。
 */
export function shinyQualifiedMotherLineages(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
  mode: TargetMode,
  criteria?: MotherCriteria,
  naturesOf?: (gameId: number) => readonly string[],
): ReadonlySet<string> {
  return analyzeShinyMotherLineages(speciesList, owned, mode, criteria, naturesOf).qualifiedLineages;
}

/** 种公矩阵：行蛋组 × 列（六类/八大/表情/自选），返回每格本号异色公本。 */
export interface ShinyStudCell {
  groupId: number;
  colKey: string;
  pets: OwnedPet[];
}

export function shinyMalesByEggGroup(
  speciesList: readonly SpeciesEntry[],
  owned: readonly OwnedPet[],
): Map<number, OwnedPet[]> {
  const pairs = invokeOrThrow('shinyMalesByEggGroup', [
    speciesList.map(({ gameId, eggGroups, form, isLordEvolution, hasShiny }) =>
      ({ gameId, eggGroups: eggGroups ?? [], form: form?.trim(), isLordEvolution, hasShiny })),
    owned.map(({ gameId, gender, isShiny }) => ({ gameId, gender, isShiny: Boolean(isShiny) })),
  ]);
  if (
    !Array.isArray(pairs) ||
    !pairs.every((pair) =>
      Array.isArray(pair) &&
      pair.length === 2 &&
      typeof pair[0] === 'number' &&
      Array.isArray(pair[1]) &&
      pair[1].every((index: unknown) => typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < owned.length))
  ) {
    throw new RocoBridgeError('shinyMalesByEggGroup', 'invalid-result');
  }
  return new Map((pairs as [number, number[]][]).map(([id, indices]) => [id, indices.map((index) => owned[index])]));
}

/** 看板「异色全收集 / 异色种公全收集」两个数字：只统计异色个体，口径与普通全收集一致。 */
export interface ShinyCollectionProgress {
  /** 组内全部目标槽位都已有达标异色种公的蛋组数 */
  studPassedGroups: number;
  /** 参与统计的蛋组数（与普通种公卡同一个分母） */
  studGroupCount: number;
  /** 有达标异色母本的蛋组数 */
  motherCollected: number;
  /** 可繁育的异色形态链总数 */
  motherTotal: number;
}

export function computeShinyCollectionProgress(input: {
  owned: readonly OwnedPet[];
  species: readonly SpeciesEntry[];
  eggGroupNames: Record<number, string>;
  slots: readonly CoverageSlot[];
  mode: TargetMode;
  motherCriteria: MotherCriteria;
  /** 兼容旧调用方预先统计的异色目标数。 */
  motherTotal?: number;
  naturesOf: (gameId: number) => readonly string[];
}): ShinyCollectionProgress {
  const data = {
    ...motherInput(input.species, input.owned, input.mode),
    eggGroupNames: input.eggGroupNames,
    slots: input.slots,
    motherCriteria: input.motherCriteria,
    motherTotal: input.motherTotal,
  };
  const result = motherResult('computeShinyCollectionProgress', data, input.naturesOf);
  if (result !== null && typeof result === 'object' && !Array.isArray(result)) {
    const progress = result as Record<string, unknown>;
    if (
      typeof progress.studPassedGroups === 'number' &&
      typeof progress.studGroupCount === 'number' &&
      typeof progress.motherCollected === 'number' &&
      typeof progress.motherTotal === 'number'
    ) {
      return result as unknown as ShinyCollectionProgress;
    }
  }
  throw new RocoBridgeError('computeShinyCollectionProgress', 'invalid-result');
}

function shapeInput({ voiceDb, weightPercent }: PetShape) {
  // Rust PetShape.voice_db 为 f64；test 侧允许 null，按 0 归一化
  return { voiceDb: voiceDb ?? 0, weightPercent };
}
