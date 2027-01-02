import { invokeOrThrow, RocoBridgeError } from './rustBridge';
import { bodyMedalOf } from './bodySize.js';
import { matchesVoiceOption } from '../domain/petFilters';

export interface PatrolTask {
  groupId: string;
  tradeId: string;
  side: 'give' | 'return';
  uid: string;
  producerAccountId: string;
  recipientAccountId: string;
  /** 发布时推荐的亲本，只用于展示与任务键；巡查判定不依赖这两个个体（2026-11-18）。 */
  motherId: string;
  fatherId: string;
  eggGameId: number;
  /** 任务目标：性格 / 体型 / 声音。空字符串 = 不挑。 */
  nature: string;
  body: string;
  voice: string;
}
export interface PatrolParent {
  mutationName?: string;
  mutationType?: number | null;
  petId: string;
  nestId: string | null;
  roundedNestId?: number;
  /** 亲本物种（scene 的 pet_cfg_id，等于图鉴 gameId）。缺失时判不了，宁漏。 */
  speciesGameId: number | null;
  natureId: number | null;
  voiceDb: number | null;
  /** home_pets 里的weight（克）换算成 kg；缺了算不出体型档位。 */
  weightKg: number | null;
  /** home_pets 里的height（厘米）；缺了算不出身高百分位。 */
  heightCm: number | null;
  /** 亲本所在小窝的家具配置 id：1001072 = 学院小窝（绿窝）。 */
  nestConfigId?: number | null;
  /** 个体三维（home/info 的 talent_add_value 补齐；最多三项，缺失就没有这个字段）。 */
  individualBonuses?: { name: string; value: number }[];
}
export interface PatrolEgg {
  actorId: string;
  nestId: string;
  mother: PatrolParent | null;
  fathers: PatrolParent[];
  biologicalParentageConfirmed: boolean;
  /** 蛋所在小窝的家具配置 id。 */
  nestConfigId?: number | null;
  /** 蛋的变异名：普通 / 异色 / 炫彩…（空 = 没给）。 */
  mutationName?: string;
  mutationType?: number | null;
}
export type PatrolSceneSource = 'patrol' | 'rc-ingest';
/** 家园里已经排上的一对亲本（breeding_pairs）。用于判定「已上窝」。 */
export interface PatrolPair { mother: PatrolParent; fathers: PatrolParent[] }
export interface PatrolScene { eggs: PatrolEgg[]; pairs: PatrolPair[]; capturedAt: number; /** 本轮解析失败被跳过的配窝条数（排查用） */ skippedPairs?: number; /** 最近一次写入 scene_json 的来源（rc 上报 / 服务端巡查）；老缓存没有 */ source?: PatrolSceneSource }
/**
 * 巡查判定用的图鉴索引（由服务端从 catalog 构建一次）。
 *
 * 只放判定必需的三样：物种 → 蛋、物种 → 体型阈值、性格 id → 名字。
 */
export interface PatrolSpeciesIndex {
  eggGameIdByGameId: ReadonlyMap<number, number>;
  bodySizeByGameId: ReadonlyMap<number, { small: number; big: number }>;
  natureNameById: ReadonlyMap<number, string>;
}
export interface PatrolObservation { task: PatrolTask; actorId: string; status: 'placed' | 'produced' | 'ambiguous' }
export interface PatrolTaskStatus {
  tradeId: string; side: 'give' | 'return'; checkedAt: number | null;
  status: 'pending' | 'ok' | 'queued' | 'error' | 'quota' | 'placed' | 'produced' | 'ambiguous' | 'quiet';
  notification: 'pending' | 'leased' | 'sent' | 'failed' | 'unbound' | null;
}

/** 家园小窝的家具配置 id：1001072 = 学院小窝（绿窝），1001071 = 普通小窝。 */
export const ACADEMY_NEST_CONFIG_ID = 1001072;
export const ORDINARY_NEST_CONFIG_ID = 1001071;

/**
 * 解析家园场景。
 *
 * 亲本的物种 / 性格 / 声音在蛋的候选亲本上就有；体重、身高只在 `home_pets` 里，
 * 所以按 pet_gid 关联一次补进去（2026-11-18：巡查改为按蛋目标判定，不再只认亲本编号）。
 */
export function parsePatrolScene(raw: unknown, now: number): PatrolScene {
  const result = invokeOrThrow('parsePatrolScene', [raw, now]) as PatrolScene | {error: string} | null;
  if (result && typeof result === 'object' && 'error' in result) {
    if (typeof result.error !== 'string') throw new RocoBridgeError('parsePatrolScene', 'invalid-result');
    throw new Error(result.error);
  }
  if (result && Array.isArray(result.eggs) && Array.isArray(result.pairs) && Number.isFinite(result.capturedAt)) return result;
  throw new RocoBridgeError('parsePatrolScene', 'invalid-result');
}

/** 亲本体型档位：按体重与物种阈值判，缺体重就判不了（返回空串）。 */
function bodyGradeOf(value: PatrolParent, index: PatrolSpeciesIndex): string {
  const size = value.speciesGameId === null ? undefined : index.bodySizeByGameId.get(value.speciesGameId);
  if (!size || value.weightKg === null) return '';
  return bodyMedalOf(size, value.weightKg);
}

/**
 * 目标体型是否命中。父母用的口径与需求配对一致：满体重 / 零体重按大块头 / 小不点算。
 * 判不了（物种未收录、体重缺失）一律不命中。
 */
function bodyMatches(value: PatrolParent, target: string, index: PatrolSpeciesIndex): boolean {
  if (!target) return true;
  const grade = bodyGradeOf(value, index);
  if (!grade) return false;
  const want = target === '满体重' ? '大块头' : target === '零体重' ? '小不点' : target;
  return grade === want;
}

function voiceMatches(value: PatrolParent, target: string): boolean {
  if (!target) return true;
  return value.voiceDb !== null && matchesVoiceOption(value.voiceDb, target);
}

function natureOf(value: PatrolParent, index: PatrolSpeciesIndex): string {
  return value.natureId === null ? '' : (index.natureNameById.get(value.natureId) ?? '');
}

/**
 * 一颗蛋是否满足任务目标（2026-11-18 用户口径：按蛋的目标匹配，不再硬绑发布时那一对）。
 *
 * - 蛋：母本物种所属的蛋 = 任务目标蛋（同进化链都算）
 * - 位置：母本在这颗蛋的窝上，父本在另一个窝
 * - 档位：父母双方体型、声音都达标（判不了视为不达标）
 * - 性格：任务指定时，父母至少一方带目标性格
 */
/**
 * 一对亲本是否满足任务目标：蛋链（同进化链）、父母双方档位、至少一方带目标性格。
 * 判不了的字段一律视为不达标。
 */
function parentsMatchTarget(
  mother: PatrolParent,
  fathers: readonly PatrolParent[],
  task: PatrolTask,
  index: PatrolSpeciesIndex,
): boolean {
  if (mother.speciesGameId === null || index.eggGameIdByGameId.get(mother.speciesGameId) !== task.eggGameId) return false;
  if (!bodyMatches(mother, task.body, index) || !voiceMatches(mother, task.voice)) return false;
  const passing = fathers.filter(father => bodyMatches(father, task.body, index) && voiceMatches(father, task.voice));
  if (passing.length === 0) return false;
  if (!task.nature) return true;
  return natureOf(mother, index) === task.nature || passing.some(father => natureOf(father, index) === task.nature);
}

/** 这颗蛋是否满足任务目标：位置关系之外的部分与「上窝」共用同一套判定。 */
function taskMatches(task: PatrolTask, egg: PatrolEgg, scene: PatrolScene, index: PatrolSpeciesIndex): boolean {
  const mother = egg.mother;
  if (!mother) return false;
  const motherNestMatches = mother.nestId === egg.nestId ||
    (mother.roundedNestId !== undefined && Number(egg.nestId) === mother.roundedNestId &&
      new Set(scene.eggs.filter(e => Number(e.nestId) === mother.roundedNestId).map(e => e.nestId)).size === 1);
  if (!motherNestMatches) return false;
  const fathers = egg.fathers.filter(father => father.nestId !== egg.nestId);
  if (fathers.length === 0) return false;
  return parentsMatchTarget(mother, fathers, task, index);
}

/**
 * 已经上窝的任务：家园当前排着一对满足任务目标的亲本。
 *
 * 只用于更新任务状态，不产生群提醒（2026-11-18 用户口径：上窝更新状态，产出才提醒）。
 */
export function observeScenePlacements(
  scene: PatrolScene,
  tasks: readonly PatrolTask[],
  index: PatrolSpeciesIndex,
): PatrolTask[] {
  return tasks.filter(task => scene.pairs.some(pair => parentsMatchTarget(pair.mother, pair.fathers, task, index)));
}

/** 每次巡查都按当前还在地上的蛋匹配；蛋收走后就匹配不到，提醒自然停止。 */
export function observeSceneEggs(
  scene: PatrolScene,
  tasks: readonly PatrolTask[],
  index: PatrolSpeciesIndex,
): PatrolObservation[] {
  const observations: PatrolObservation[] = [];
  for (const egg of scene.eggs) {
    const matches = tasks.filter(task => taskMatches(task, egg, scene, index));
    if (matches.length === 1) observations.push({ task: matches[0], actorId: egg.actorId,
      status: egg.fathers.length === 1 ? 'produced' : 'ambiguous' });
    else if (matches.length > 1) for (const task of matches) observations.push({ task, actorId: egg.actorId, status: 'ambiguous' });
  }
  return observations;
}

export function patrolWindowOpen(timestamp: number): boolean {
  const result = invokeOrThrow('patrolWindowOpen', [timestamp]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('patrolWindowOpen', 'invalid-result');
}

export function mutationTypeOf(value: unknown): number | null {
  const v = invokeOrThrow('mutationTypeOf', [value]);
  if (typeof v === 'number' || v === null) return v;
  throw new RocoBridgeError('mutationTypeOf','invalid-result');
}
export function mutationNameFrom(name: unknown, type: unknown): string | undefined {
  const v = invokeOrThrow('mutationNameFrom', [name, type]);
  if (v === null) return undefined;
  if (typeof v === 'string') return v;
  throw new RocoBridgeError('mutationNameFrom','invalid-result');
}
export function isShinyMutation(name: string | undefined, type?: number | null): boolean {
  const v = invokeOrThrow('isShinyMutation', [name, type]);
  if (typeof v === 'boolean') return v;
  throw new RocoBridgeError('isShinyMutation','invalid-result');
}
