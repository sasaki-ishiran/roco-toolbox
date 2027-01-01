import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge.js';
import type { TargetMode } from './petFilters';
import { accountKeyOf, parseHomeSnapshot, sanitizeRawFields, type AccountSnapshot } from './parseBackup';
import { individualBonusesOfItem } from './individualBonuses';
import type { OwnedPet, PetEvolutionEvent } from './types';

type UnknownRecord = Record<string, unknown>;

/** 「共同冒险的经历」+ 炫彩色卡 + 特长：Rust OwnedPet 不携带这些字段，由 TS 侧按身份字段级保留。 */
const ADVENTURE_KEYS = [
  'obtainedAt', 'sourceType', 'sourceTypeId', 'acquisitionLevel',
  'acquisitionLocationName', 'acquisitionBallName', 'coCaptured',
  'worldOwnerName', 'worldOwnerGameId', 'partnerName', 'partnerGameId',
  'colorfulParticle', 'colorfulColorNo', 'colorfulColor', 'colorfulCardKey',
  'colorfulCardImage', 'evolutionEvents', 'specialityId', 'specialityText',
] as const;

const asRecord = (value: unknown): UnknownRecord | undefined =>
  typeof value === 'object' && value !== null ? (value as UnknownRecord) : undefined;

const asString = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;

const asNumber = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const asBoolean = (value: unknown): boolean => value === true;

const asOptionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const asOptionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** 进化经历（与 parseBackup.ts 同口径清洗）：坏条目逐条丢弃。 */
const evolutionEventsOfItem = (item: UnknownRecord): PetEvolutionEvent[] | undefined => {
  const raw = item.evolutionEvents;
  if (!Array.isArray(raw)) return undefined;
  const events: PetEvolutionEvent[] = [];
  for (const entry of raw) {
    const record = asRecord(entry);
    if (!record) continue;
    const event: PetEvolutionEvent = {
      occurredAt: asOptionalString(record.occurredAt),
      fromPetName: asOptionalString(record.fromPetName),
      toPetName: asOptionalString(record.toPetName),
    };
    if (event.occurredAt || event.fromPetName || event.toPetName) events.push(event);
  }
  return events.length ? events : undefined;
};

const normalizeGender = (value: string): OwnedPet['gender'] =>
  value === '公' || value === '母' || value === '未知' ? value : '未知';

/**
 * 早期工具箱备份可能没写 `medalBody`（但一般已有 `weightPercent`）：
 * 用与 `shared/bodySize.bodyMedalOf` 相同的 98% / 2% 阈值补回，
 * 避免恢复备份后「达标母本 / 档位」比抓包导入少（2026-10-29 代码审查 B2-L02）。
 */
const medalFromWeightPercent = (percent: number | undefined): string => {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return '';
  if (percent >= 98) return '大块头';
  if (percent <= 2) return '小不点';
  return '';
};

/**
 * 单只宠物条目清洗（2026-10-06 修复 m3）：备份 JSON 是外部输入，单条损坏
 * （null / 数字 / 缺 name）不能整组 pets 全部跟着失效，也不能把坏对象
 * 原样塞进领域层。字段口径与 parseBackup 完全一致；无 name 的条目丢弃
 * （name 是精灵的唯一可读标识，没有它领域逻辑全部失明）。
 */
const sanitizePet = (value: unknown, accountName: string): OwnedPet | undefined => {
  const item = asRecord(value);
  if (!item) return undefined;
  const name = asString(item.name);
  if (!name) return undefined;
  const weightPercent = asOptionalNumber(item.weightPercent);
  const pet: OwnedPet = {
    gameId: asNumber(item.gameId),
    name,
    captureId: asOptionalString(item.captureId),
    gender: normalizeGender(asString(item.gender)),
    nature: asString(item.nature),
    voiceDb: asNumber(item.voiceDb),
    medalBody: asString(item.medalBody) || medalFromWeightPercent(weightPercent),
    weightPercent,
    heightPercent: asOptionalNumber(item.heightPercent),
    individualBonuses: individualBonusesOfItem(item),
    // 三维的原始 field 14（只留这一个键，见 sanitizeRawFields）：清理旧备份时也不能丢掉，
    // 否则「导入一次 1.6.0 的备份」就把本机三维洗没了（2026-11-24）。
    rawFields: sanitizeRawFields(item.rawFields),
    // 「共同冒险的经历」：老备份没有这些字段 → 保持 undefined，不补假值（2026-12-26）。
    obtainedAt: asOptionalString(item.obtainedAt),
    sourceType: asOptionalString(item.sourceType),
    sourceTypeId: asOptionalNumber(item.sourceTypeId),
    acquisitionLevel: asOptionalNumber(item.acquisitionLevel),
    acquisitionLocationName: asOptionalString(item.acquisitionLocationName),
    acquisitionBallName: asOptionalString(item.acquisitionBallName),
    coCaptured: typeof item.coCaptured === 'boolean' ? item.coCaptured : undefined,
    worldOwnerName: asOptionalString(item.worldOwnerName),
    worldOwnerGameId: asOptionalNumber(item.worldOwnerGameId),
    partnerName: asOptionalString(item.partnerName),
    partnerGameId: asOptionalNumber(item.partnerGameId),
    evolutionEvents: evolutionEventsOfItem(item),
    specialityId: asOptionalNumber(item.specialityId),
    specialityText: asOptionalString(item.specialityText),
    isShiny: asBoolean(item.isShiny),
    isColorful: item.isColorful === true,
    colorfulParticle: asOptionalString(item.colorfulParticle),
    colorfulColorNo: asOptionalString(item.colorfulColorNo),
    colorfulColor: asOptionalString(item.colorfulColor),
    colorfulCardKey: asOptionalString(item.colorfulCardKey),
    colorfulCardImage: asOptionalString(item.colorfulCardImage),
    account: accountName,
    boxGroup: asOptionalString(item.boxGroup),
    boxNumber: asOptionalNumber(item.boxNumber),
    slotOrder: asOptionalNumber(item.slotOrder),
  };
  // 老备份没有这些字段 → 不写 undefined 自有键（2026-12-26）。
  for (const key of ADVENTURE_KEYS) {
    if (pet[key] === undefined) delete pet[key];
  }
  return pet;
};

/** 备份文件类型标记，用来和抓包文件区分 */
export const BACKUP_TYPE = 'roco-toolbox-backup';

export const BACKUP_VERSION = 1;

export interface ToolboxBackup {
  type: typeof BACKUP_TYPE;
  version: number;
  exportedAt: string;
  catalogVersion: string;
  accounts: AccountSnapshot[];
  /** 目标模式（可选）：导入时本地优先，本机从没选过才采用备份里的值 */
  targetMode?: TargetMode;
  /** 「计划收集」的链 key（可选）：多设备合并取并集 */
  motherPlan?: string[];
}

export function buildBackup(
  snapshots: AccountSnapshot[],
  options: {
    exportedAt: string;
    catalogVersion: string;
    targetMode?: TargetMode;
    motherPlan?: readonly string[];
  },
): ToolboxBackup {
  const { exportedAt, catalogVersion, targetMode, motherPlan } = options;
  const header = invokeOrThrow('buildBackup', [
    { exportedAt, catalogVersion, targetMode, motherPlan },
  ]) as ToolboxBackup | null;
  if (header?.type === BACKUP_TYPE && typeof header.version === 'number') return { ...header, accounts: snapshots };
  throw new RocoBridgeError('buildBackup', 'invalid-result');
}

/** 备份文件名，例如 小布助手备份-2026-09-26.json */
export function backupFileName(exportedAt: string): string {
  const result = invokeOrThrow('backupFileName', [exportedAt]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('backupFileName', 'invalid-result');
}

export function isToolboxBackup(raw: unknown): boolean {
  const type = typeof raw === 'object' && raw !== null ? (raw as { type?: unknown }).type : undefined;
  const result = invokeOrThrow('isToolboxBackup', [{ type }]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isToolboxBackup', 'invalid-result');
}

/**
 * 解析备份文件。不是备份文件、或里面没有账号数据时抛出可读错误。
 */
export function parseToolboxBackup(raw: unknown): ToolboxBackup {
  const plan = invokeOrThrow('parseToolboxBackup', [raw]) as
    | { sources: number[]; pets: number[][] }
    | { error: string }
    | undefined;
  if (plan && typeof plan === 'object' && 'error' in plan) throw new Error(plan.error);
  if (plan && Array.isArray(plan.sources) && Array.isArray(plan.pets)) {
    const backup = raw as Partial<ToolboxBackup>;
    const sourceAccounts = backup.accounts as unknown[];
    const accounts = plan.sources.map((sourceIndex, k) => {
      const src = sourceAccounts[sourceIndex] as unknown as Record<string, unknown>;
      const accountName = src.accountName as string;
      const gameId = asNumber(src.gameId);
      const home = parseHomeSnapshot(src.home);
      const rawPets = Array.isArray(src.pets) ? src.pets : [];
      return {
        accountName,
        gameId,
        accountKey: accountKeyOf({ accountName, gameId }),
        exportedAt: asString(src.exportedAt),
        importedAt: asString(src.importedAt),
        pets: (plan.pets[k] ?? [])
          .map((petIndex) => sanitizePet(rawPets[petIndex], accountName))
          .filter((pet): pet is OwnedPet => pet !== undefined),
        // Keep the original eggs array identity (batch15 acceptance checks `===`).
        eggs: Array.isArray(src.eggs) ? (src.eggs as AccountSnapshot['eggs']) : [],
        ...(typeof src.eggInventoryComplete === 'boolean'
          ? { eggInventoryComplete: src.eggInventoryComplete }
          : {}),
        ...(home ? { home } : {}),
      };
    });
    return {
      type: BACKUP_TYPE,
      version: typeof backup.version === 'number' ? backup.version : BACKUP_VERSION,
      exportedAt: typeof backup.exportedAt === 'string' ? backup.exportedAt : '',
      catalogVersion: typeof backup.catalogVersion === 'string' ? backup.catalogVersion : '',
      accounts,
      targetMode:
        backup.targetMode === 'single' ||
        backup.targetMode === 'medal' ||
        backup.targetMode === 'perfect'
          ? backup.targetMode
          : undefined,
      motherPlan: Array.isArray(backup.motherPlan)
        ? backup.motherPlan.filter((key): key is string => typeof key === 'string')
        : undefined,
    };
  }
  throw new RocoBridgeError('parseToolboxBackup', 'invalid-result');
}

export interface MergeResult {
  /** 合并后的完整快照列表：按账号身份（游戏 UID）唯一 */
  snapshots: AccountSnapshot[];
  /** 本地没有、备份里有的账号 */
  added: string[];
  /** 两边都有、备份里的更新 → 已用备份替换 */
  updated: string[];
  /** 两边都有、本地的更新或时间无法比较 → 保留本地 */
  kept: string[];
}

export interface MergeOptions {
  /**
   * 两边「数据时刻」**完全相同**（平局）时用哪一份：
   * - `'local'`（默认）：保留本机。备份 / 抓包导入沿用——反复导入同一份不会变成「更新」，
   *   也不用来路不明的文件覆盖本机。
   * - `'incoming'`：用对方那份。**云同步专用**（2026-10-07 修）：云端是两台设备共享的同一份源，
   *   拉云端那台必须采用云端那份；否则两边各留各的、永远合不到一起。
   *   注意「平局」不等于「数据相同」——同一账号在两边各采一份时，采集器很可能给出完全相同的时间戳，
   *   但内容不同，这正是跨设备出现「精灵不一样」的那种情况。
   */
  tieBreak?: 'local' | 'incoming';
}

/** 解析时间戳；空值或非法值返回 null（表示不可比较） */
const parseTime = (value: string | undefined): number | null => {
  const time = Date.parse(value ?? '');
  return Number.isFinite(time) ? time : null;
};

/**
 * 一份快照的「数据时刻」：优先取抓包自己的导出时间（`meta.exportedAt`，
 * 数据是什么时候采的），取不到才退回本机导入时间。
 *
 * 不能直接用 `importedAt`：它是**本机导入那一刻**，今天重新导入一份很旧的抓包
 * 也会拿到最新时间，从而顶掉另一台设备更完整的数据（跨设备最容易踩的坑）。
 */
const freshness = (snapshot: AccountSnapshot): number | null =>
  parseTime(snapshot.exportedAt) ?? parseTime(snapshot.importedAt);

/**
 * 新数据没带家园（这次抓包没进家园场景）时，保留本机原有的家园（2026-11-01 用户反馈：
 * 导入一次背包数据后家园整个消失）。家园只能靠进场景重新采，丢了要用户再跑一趟；
 * 新数据带家园时仍以新的为准。
 *
 * 2026-11-24 追加：pets 的三维字段（`individualBonuses` / `rawFields`）也按宠物身份做字段级保留。
 * 一份快照整体仍然取较新的那份（放生不复活），但「新快照没带三维」不能当成「三维被取消」——
 * 正式版客户端（没有该功能）上传的快照会把本机的三维整份抹掉，正是用户报的「时有时无」。
 */
export function mergeImportedSnapshot(
  incoming: AccountSnapshot,
  existing: AccountSnapshot | undefined,
): AccountSnapshot {
  const project = (snapshot: AccountSnapshot) => ({
    hasHome: Boolean(snapshot.home), pets: (snapshot.pets ?? []).map(petMergeInput),
  });
  const result = invokeOrThrow('mergeImportedSnapshot', [project(incoming), existing && project(existing)]) as
    { patches?: PetPatch[]; previousHome?: boolean } | null;
  if (result && typeof result === 'object' && (!existing || Array.isArray(result.patches))) {
    if (!existing) return incoming;
    return {
      ...incoming,
      pets: applyPetPatches(incoming.pets ?? [], existing.pets ?? [], result.patches ?? []),
      ...(result.previousHome ? { home: existing.home } : {}),
    };
  }
  throw new RocoBridgeError('mergeImportedSnapshot', 'invalid-result');
}

// Only indices and presence flags cross the bridge. The JS objects may carry
// fields from newer clients which are unknown to the Rust schema.
const petIdentityInput = ({ gameId, captureId, name, boxGroup, boxNumber, slotOrder }: OwnedPet) =>
  ({ gameId, captureId, name, boxGroup, boxNumber, slotOrder });
const petMergeInput = (pet: OwnedPet) => ({
  ...petIdentityInput(pet),
  bonusCount: pet.individualBonuses?.length,
  hasRaw: pet.rawFields != null,
});
type PetPatch = [current: number, previous: number, bonuses: boolean, raw: boolean];
function applyPetPatches(
  pets: readonly OwnedPet[], previous: readonly OwnedPet[], patches: PetPatch[],
): OwnedPet[] {
  const result = [...pets];
  const matched = new Map<number, number>();
  const patchedWith = new Map<number, { j: number; bonuses: boolean; raw: boolean }>();
  for (const [i, j, bonuses, raw] of patches) {
    matched.set(i, j);
    patchedWith.set(i, { j, bonuses, raw });
  }
  // individualBonuses / rawFields 严格按 Rust 桥返回的补丁应用；
  // adventureKeys 由 JS 侧按宠物身份字段级保留（2026-12-26），仅写入已定义值。
  const fallbackByIdentity = new Map<string, OwnedPet>();
  const ambiguous = new Set<string>();
  for (const pet of previous) {
    const key = petIdentityOf(pet);
    if (!key) continue;
    if (fallbackByIdentity.has(key)) ambiguous.add(key);
    else fallbackByIdentity.set(key, pet);
  }
  for (const key of ambiguous) fallbackByIdentity.delete(key);
  const counts = new Map<string, number>();
  for (const pet of pets) {
    const key = petIdentityOf(pet);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (let i = 0; i < pets.length; i++) {
    const patch = patchedWith.get(i);
    const j = matched.get(i);
    let old = j !== undefined ? previous[j] : undefined;
    if (old === undefined) {
      const key = petIdentityOf(pets[i]);
      if (key && counts.get(key) === 1) old = fallbackByIdentity.get(key);
    }
    let merged = pets[i];
    if (patch && j !== undefined) {
      const from = previous[j];
      if (patch.bonuses && from && (merged.individualBonuses?.length ?? 0) === 0 && from.individualBonuses) {
        merged = { ...merged, individualBonuses: from.individualBonuses };
      }
      if (patch.raw && from && merged.rawFields == null && from.rawFields != null) {
        merged = { ...merged, rawFields: from.rawFields };
      }
    }
    if (old) merged = retainAdventureFields(merged, old);
    if (merged !== pets[i]) result[i] = merged;
  }
  return result;
}

/** 宠物身份：优先抓包给的唯一编号 `captureId`；老数据没有时退回「物种 + 名字 + 盒子位置」。 */
export const petIdentityOf = (pet: OwnedPet): string | undefined => {
  const result = invokeOrThrow('petIdentityOf', [petIdentityInput(pet)]);
  if (typeof result === 'string' || result === null) return result ?? undefined;
  throw new RocoBridgeError('petIdentityOf', 'invalid-result');
};

/**
 * 「共同冒险的经历」字段级保留（2026-12-26）：新值有就用新值，新值没有才用旧值。
 * 别的字段一律以 `preferred` 为准——快照仍是「整份取较新」，这里只补缺失字段。
 */
const retainAdventureFields = (preferred: OwnedPet, fallback: OwnedPet): OwnedPet => {
  let merged: OwnedPet = preferred;
  for (const key of ADVENTURE_KEYS) {
    if (merged[key] === undefined && fallback[key] !== undefined) {
      if (merged === preferred) merged = { ...preferred };
      (merged as unknown as Record<string, unknown>)[key] = fallback[key];
    }
  }
  return merged;
};

/**
 * 把旧快照里同一只宠物的三维补到新快照上（`pets` 为采用的那份）。
 *
 * - **只补字段，不增删宠物**：旧快照独有的精灵不会被带回来（放生不复活，与既有口径一致）；
 * - 身份在任意一边不唯一 → 跳过该只，不猜。
 */
export function mergePetBonusFields(
  pets: readonly OwnedPet[],
  previous: readonly OwnedPet[],
): OwnedPet[] {
  const patches = invokeOrThrow('mergePetBonusFields', [pets.map(petMergeInput), previous.map(petMergeInput)]);
  if (Array.isArray(patches)) return applyPetPatches(pets, previous, patches);
  throw new RocoBridgeError('mergePetBonusFields', 'invalid-result');
}

/**
 * 把另一台设备的备份合并进本地数据（多设备用）。
 *
 * 规则：
 * - **账号身份 = 游戏 UID**（`accountKeyOf`），不是账号名：两个重名但不同 UID 的
 *   真实账号是两个账号，两边都保留（2026-10-06 改；此前按账号名比，第二份会被丢弃）。
 *   游戏内改过名、UID 不变 → 仍算同一个账号，按下面的时间规则取较新的那份。
 * - 备份里独有的账号 → 并入；
 * - **本地独有的账号 → 保留**（这是与旧「导入备份」最大的差别：旧实现是清空后覆盖，
 *   在平板上导入手机的备份会把平板自己的数据清掉）；
 * - 两边都有 → 比「数据时刻」（抓包的 `exportedAt`，见 freshness）较新的那份生效。
 *   一份快照就是「该账号在那一刻的全量」，所以取较新的与现有语义一致；
 *   求并集会让已经放生掉的精灵「复活」；
 * - 时间不可比较（缺失 / 不合法）→ 保留本地，不用来路不明的数据覆盖本地；
 * - 时间相同（平局）→ 默认保留本地（导入用）；云同步传 `tieBreak: 'incoming'` 取云端那份
 *   （见 `MergeOptions`，2026-10-07 修跨设备不收敛）。
 */
export function mergeSnapshots(
  local: AccountSnapshot[],
  incoming: AccountSnapshot[],
  options: MergeOptions = {},
): MergeResult {
  const preferIncomingOnTie = options.tieBreak === 'incoming';
  // Date.parse handles the host's historical date formats. Rust compares the
  // timestamps and returns the merge steps in input order, including repeats.
  const project = (snapshot: AccountSnapshot) => ({
    accountName: snapshot.accountName, gameId: snapshot.gameId, time: freshness(snapshot),
  });
  const plan = invokeOrThrow('mergeSnapshots', [
    local.map(project), incoming.map(project), preferIncomingOnTie,
  ]) as (Omit<MergeResult, 'snapshots'> & { snapshots: number[]; merges: [number, number][] }) | null;
  if (plan && Array.isArray(plan.snapshots) && Array.isArray(plan.merges) &&
        Array.isArray(plan.added) && Array.isArray(plan.updated) && Array.isArray(plan.kept)) {
    const sources = [...local, ...incoming];
    for (const [next, old] of plan.merges) {
      sources[next] = mergeImportedSnapshot(sources[next], sources[old]);
    }
    const { added, updated, kept } = plan;
    return { snapshots: plan.snapshots.map(i => sources[i]), added, updated, kept };
  }
  throw new RocoBridgeError('mergeSnapshots', 'invalid-result');
}
