import type { PatrolParent, PatrolScene } from '../../src/shared/eggPatrol';

type ParentBonuses = NonNullable<PatrolParent['individualBonuses']>;

export interface HomeInfoParentDetails {
  individualBonuses?: ParentBonuses;
  mutationName?: string;
}

export type HomeInfoIndex = ReadonlyMap<string, HomeInfoParentDetails>;

/** 与背包三维同一口径与展示顺序：生命 → 物攻 → 魔攻 → 物防 → 魔防 → 速度。 */
const BONUS_FIELDS = [
  ['hp', '生命'],
  ['attack', '物攻'],
  ['special_attack', '魔攻'],
  ['defense', '物防'],
  ['special_defense', '魔防'],
  ['speed', '速度'],
] as const;
const BONUS_ORDER = new Map(BONUS_FIELDS.map(([, name], index) => [name, index]));
const MAX_BONUSES = 3;
export const HOME_INFO_WAIT_MS = 20000;
// home/info 按 wait_ms 长轮询：fetch 超时必须覆盖整个等待窗口（再留 5 秒网络余量），
// 否则会在上游返回前 abort，既拿不到三维又白耗一次配额。
export const HOME_INFO_TIMEOUT_MS = 25000;

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const positiveInteger = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value > 0
    ? value : undefined;

const mutationNameOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value : undefined;

/** 与 parsePatrolScene 的 pet_gid 读取口径一致：字符串原样，安全整数转十进制字符串。 */
function petGidOf(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length > 0 && value.length <= 128) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  return undefined;
}

/** 清洗旧缓存里的 individualBonuses：只留六维白名单内的正整数、去重、固定顺序、最多 3 项。 */
export function sanitizeParentBonuses(value: unknown): ParentBonuses | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: ParentBonuses = [];
  for (const item of value) {
    if (!isObject(item)) continue;
    const name = typeof item.name === 'string' ? item.name : '';
    if (!BONUS_ORDER.has(name) || result.some((entry) => entry.name === name)) continue;
    const amount = positiveInteger(item.value);
    if (amount === undefined) continue;
    result.push({ name, value: amount });
  }
  if (result.length === 0) return undefined;
  result.sort((left, right) => (BONUS_ORDER.get(left.name) ?? 99) - (BONUS_ORDER.get(right.name) ?? 99));
  return result.slice(0, MAX_BONUSES);
}

/** 单维取 talent_add_value；缺失/非有限/非正时回退 talent；两者都必须是正整数。 */
function bonusValueOf(stat: unknown): number | undefined {
  if (!isObject(stat)) return undefined;
  return positiveInteger(stat.talent_add_value) ?? positiveInteger(stat.talent);
}

function bonusesOfAttributeInfo(attributeInfo: unknown): ParentBonuses | undefined {
  if (!isObject(attributeInfo)) return undefined;
  const bonuses: ParentBonuses = [];
  for (const [field, name] of BONUS_FIELDS) {
    const value = bonusValueOf(attributeInfo[field]);
    if (value !== undefined) bonuses.push({ name, value });
    if (bonuses.length === MAX_BONUSES) break;
  }
  return bonuses.length > 0 ? bonuses : undefined;
}

function homeInfoData(raw: unknown): Record<string, unknown> | null {
  if (!isObject(raw)) return null;
  if (raw.code !== undefined && raw.code !== 0) return null;
  if (isObject(raw.home_info)) return raw;
  const data = raw.data;
  if (!isObject(data)) return null;
  if (isObject(data.home_info)) return data;
  // 兼容任务包装：{ data: { result: { code, data: { home_info } } } }。
  if (isObject(data.result)) return homeInfoData(data.result);
  return null;
}

function addDetails(
  target: Map<string, HomeInfoParentDetails>,
  petId: string,
  details: HomeInfoParentDetails,
): void {
  const existing = target.get(petId);
  if (!existing) {
    target.set(petId, {
      ...(details.individualBonuses ? { individualBonuses: details.individualBonuses } : {}),
      ...(details.mutationName !== undefined ? { mutationName: details.mutationName } : {}),
    });
    return;
  }
  if (!existing.individualBonuses && details.individualBonuses) {
    existing.individualBonuses = details.individualBonuses;
  }
  if (existing.mutationName === undefined && details.mutationName !== undefined) {
    existing.mutationName = details.mutationName;
  }
}

/**
 * 解析 home/info：`data.home_info.friend_cell_home_brief_info.home_pets[]`（兼容
 * `friend_home_brief_info.home_pets`）。每条按 `home_pet_info.pet_gid` 精确索引，
 * 无有效三维/变异名的条目不进入索引；任何坏形状都只当没解析到，不抛错。
 */
export function parseHomeInfo(raw: unknown): Map<string, HomeInfoParentDetails> {
  const result = new Map<string, HomeInfoParentDetails>();
  const data = homeInfoData(raw);
  if (!data) return result;
  const homeInfo = data.home_info;
  if (!isObject(homeInfo)) return result;
  const containers = [homeInfo.friend_cell_home_brief_info, homeInfo.friend_home_brief_info];
  for (const container of containers) {
    if (!isObject(container) || !Array.isArray(container.home_pets)) continue;
    for (const entry of container.home_pets) {
      if (!isObject(entry)) continue;
      const info = entry.home_pet_info;
      const display = entry.display_info;
      if (!isObject(info) || !isObject(display)) continue;
      const petId = petGidOf(info.pet_gid);
      if (petId === undefined) continue;
      const individualBonuses = bonusesOfAttributeInfo(display.attribute_info);
      const mutationName = mutationNameOf(display.mutation_name);
      const details: HomeInfoParentDetails = {
        ...(individualBonuses ? { individualBonuses } : {}),
        ...(mutationName !== undefined ? { mutationName } : {}),
      };
      if (!details.individualBonuses && details.mutationName === undefined) continue;
      addDetails(result, petId, details);
    }
  }
  return result;
}

function fillParentDetails(parent: PatrolParent, details: HomeInfoParentDetails): void {
  if (!Array.isArray(parent.individualBonuses) || parent.individualBonuses.length === 0) {
    if (details.individualBonuses && details.individualBonuses.length > 0) {
      parent.individualBonuses = details.individualBonuses.map((item) => ({ ...item }));
    }
  }
  const existingMutation = typeof parent.mutationName === 'string' ? parent.mutationName.trim() : '';
  if (!existingMutation && details.mutationName !== undefined) {
    parent.mutationName = details.mutationName;
  }
}

function eachSceneParent(scene: PatrolScene, visit: (parent: PatrolParent) => void): void {
  const pairs = Array.isArray(scene?.pairs) ? scene.pairs : [];
  for (const pair of pairs) {
    if (!isObject(pair)) continue;
    if (isObject(pair.mother)) visit(pair.mother as unknown as PatrolParent);
    if (Array.isArray(pair.fathers)) {
      for (const father of pair.fathers) if (isObject(father)) visit(father as unknown as PatrolParent);
    }
  }
  const eggs = Array.isArray(scene?.eggs) ? scene.eggs : [];
  for (const egg of eggs) {
    if (!isObject(egg)) continue;
    if (isObject(egg.mother)) visit(egg.mother as unknown as PatrolParent);
    if (Array.isArray(egg.fathers)) {
      for (const father of egg.fathers) if (isObject(father)) visit(father as unknown as PatrolParent);
    }
  }
}

/** 按 petId 把 home/info 的三维/变异名贴到 pairs 与 eggs 的 parents：只补缺失，不覆盖已有。 */
export function applyHomeInfoToScene(scene: PatrolScene, details: HomeInfoIndex): void {
  if (!scene || details.size === 0) return;
  eachSceneParent(scene, (parent) => {
    const parentId = typeof parent.petId === 'string' ? parent.petId : '';
    if (!parentId) return;
    const info = details.get(parentId);
    if (info) fillParentDetails(parent, info);
  });
}

function isQueuedResponse(raw: unknown): boolean {
  return isObject(raw) && isObject(raw.data)
    && ['running', 'queued'].includes(String(raw.data.status));
}

/**
 * 额外 1 次 home/info 调用：同一 ENDPOINT / X-API-Key，长轮询等待上限 `HOME_INFO_WAIT_MS`。
 * fetch 超时 `HOME_INFO_TIMEOUT_MS`（25s）覆盖该等待窗口并留 5s 网络余量。
 * 非 200、202/queued、坏 JSON、缺字段、网络异常、超时都返回空索引，不向巡查抛错。
 */
export async function fetchHomeInfo(
  fetcher: typeof fetch,
  endpoint: string,
  apiKey: string,
  uid: string,
): Promise<Map<string, HomeInfoParentDetails>> {
  try {
    const response = await fetcher(
      endpoint + 'home/info?uid=' + encodeURIComponent(uid) + '&wait_ms=' + HOME_INFO_WAIT_MS,
      {
        headers: { 'X-API-Key': apiKey },
        signal: AbortSignal.timeout(HOME_INFO_TIMEOUT_MS),
        redirect: 'manual',
      },
    );
    if (response.status !== 200) return new Map();
    const raw: unknown = await response.json();
    if (isQueuedResponse(raw)) return new Map();
    return parseHomeInfo(raw);
  } catch {
    return new Map();
  }
}

/** 从旧 `scene_json` 里取同 petId 的有效三维/变异名；坏 JSON、坏项一律忽略。 */
export function parentDetailsFromStoredScene(
  rawStoredScene: string | null | undefined,
): Map<string, HomeInfoParentDetails> {
  const result = new Map<string, HomeInfoParentDetails>();
  if (typeof rawStoredScene !== 'string' || rawStoredScene.length === 0) return result;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawStoredScene);
  } catch {
    return result;
  }
  if (!isObject(parsed)) return result;

  const visit = (value: unknown): void => {
    if (!isObject(value)) return;
    const petId = petGidOf(value.petId);
    if (petId === undefined) return;
    const bonuses = sanitizeParentBonuses(value.individualBonuses);
    const mutationName = mutationNameOf(value.mutationName);
    if (!bonuses && mutationName === undefined) return;
    addDetails(result, petId, {
      ...(bonuses ? { individualBonuses: bonuses } : {}),
      ...(mutationName !== undefined ? { mutationName } : {}),
    });
  };

  for (const list of [parsed.pairs, parsed.eggs]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!isObject(item)) continue;
      visit(item.mother);
      if (Array.isArray(item.fathers)) for (const father of item.fathers) visit(father);
    }
  }
  return result;
}

/** 旧 `scene_json` 里同 petId 的有效三维/缺失 mutationName 合入本轮 scene（新值优先）。 */
export function applyStoredParentDetails(
  scene: PatrolScene,
  rawStoredScene: string | null | undefined,
): void {
  const details = parentDetailsFromStoredScene(rawStoredScene);
  if (details.size > 0) applyHomeInfoToScene(scene, details);
}
