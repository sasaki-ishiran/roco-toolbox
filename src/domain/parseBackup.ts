import type { HomeSnapshot, OwnedPet, PetEvolutionEvent } from './types';
import { species } from '../data/catalog';

const bodySizeByGameId = new Map(species.map((entry) => [entry.gameId, entry.bodySize]));
const heightSizeByGameId = new Map(species.map((entry) => [entry.gameId, entry.heightSize]));

export interface BackupEgg {
  petName: string;
  weightGrams: number;
  obtainedAt: string;
  externalEggId?: string;
  instanceId?: number;
  speciesPetId?: number;
  petConfId?: number;
  itemConfId?: number;
  sourceType?: string;
  isOrdinary?: boolean;
  isShiny?: boolean;
  preciousEggType?: number;
  specialEggConfId?: number;
  appearanceType?: number;
  extensionType?: number;
  activityEggType?: string;
  nature?: string;
  voiceDb?: number;
  heightCm?: number;
  quantity?: number;
  /** 仍在孵化装置里（2026-12-18）：抓包 detail field 4（剩余孵化秒）> 0。 */
  incubating?: boolean;
  /** 放入孵化装置的时间（unix 秒）：抓包 detail field 5。 */
  incubatorPlacedAt?: number;
  /** 剩余孵化秒数：抓包 detail field 4。 */
  hatchRemainingSeconds?: number;
}

export interface AccountSnapshot {
  accountName: string;
  gameId: number;
  /**
   * 账号身份（存储主键）。**派生字段**：由 `accountKeyOf()` 从 `gameId`（游戏 UID）算出来，
   * 写库前统一补齐（见 `storage/snapshots.ts` 的 `withAccountKey`）。
   * 老备份 / 云端旧快照可能没有这个字段，逻辑里一律用 `accountKeyOf()` 现算，不要直接读它。
   */
  accountKey?: string;
  exportedAt: string;
  importedAt: string;
  pets: OwnedPet[];
  eggs: BackupEgg[];
  /** Missing/partial capture must not remove stock previously seen. */
  eggInventoryComplete?: boolean;
  /** 家园场景快照（抓包里带出来的住户/小窝/配对/地上的蛋）；没有采集过家园时为空。 */
  home?: HomeSnapshot;
}

/**
 * 账号身份键：**游戏 UID 是唯一的**，所以优先用它。
 *
 * 2026-10-06 改：此前账号身份就是账号名，两个重名但不同 UID 的真实账号会互相顶掉
 * （导入第二份时被判成「重名冲突」而丢弃，且重新导入也救不回来）。改成 UID 之后
 * 两个账号可以并存；没有 UID 的老数据才退回账号名。
 */
export const accountKeyOf = (snapshot: { accountName: string; gameId: number }): string =>
  snapshot.gameId > 0 ? `uid:${snapshot.gameId}` : `name:${snapshot.accountName}`;

type UnknownRecord = Record<string, unknown>;

const asRecord = (value: unknown): UnknownRecord | undefined =>
  typeof value === 'object' && value !== null ? (value as UnknownRecord) : undefined;

const asOptionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const asOptionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** 进化经历（field 70 解出来的数组）：坏条目逐条丢弃，不因一条脏数据丢整只精灵。 */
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

/**
 * 三维原始字段清洗（2026-11-24）：**只白名单保留 `bytes["14"]`**（三维 protobuf 的 hex）。
 *
 * 采集器导出的 `rawFields` 是全量协议记录（int / 其它 bytes / occurrences / source），
 * 原样塞进快照会随精灵数量放大 IndexedDB 与云同步体积；领域层只需要 field 14。
 * 没有 field 14 → 返回 undefined，不写空壳字段。
 */
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

export function sanitizeRawFields(value: unknown): OwnedPet['rawFields'] {
  const result = invokeOrThrow('sanitizeRawFields', [value]) as { value: OwnedPet['rawFields'] } | null;
  if (result && typeof result === 'object' && 'value' in result) return result.value ?? undefined;
  throw new RocoBridgeError('sanitizeRawFields', 'invalid-result');
}

/**
 * 家园快照清洗：只接受「有住户或有小窝」的对象。
 * 外部备份 / 云端旧快照都走这里，坏条目逐条丢弃，不让整份导入失败。
 */
export function parseHomeSnapshot(value: unknown): HomeSnapshot | undefined {
  const result = invokeOrThrow('parseHomeSnapshot', [value]) as { value: HomeSnapshot | undefined } | null;
  if (result && typeof result === 'object' && 'value' in result) {
    const parsed = result.value;
    if (parsed == null) return undefined;
    // Rust 的 Option::None 序列化会省略 snapshotKind；TS 路径显式保留该 undefined 键。
    return { ...parsed, snapshotKind: parsed.snapshotKind ?? undefined };
  }
  throw new RocoBridgeError('parseHomeSnapshot', 'invalid-result');
}

// Only the size columns are needed. Match the maps above when forms share a game ID.
const backupSizes = Array.from(bodySizeByGameId, ([gameId, bodySize]) => ({
  gameId, bodySize, heightSize: heightSizeByGameId.get(gameId),
}));

// JSON omits undefined properties. Preserve the own keys of the TS snapshot,
// including nested home records, without adding conditional incubator fields.
function restoreBackupKeys(snapshot: AccountSnapshot): AccountSnapshot {
  const nestDefaults = { roomId: undefined, roomName: undefined, position: undefined };
  const { home } = snapshot;
  return {
    ...snapshot,
    // Legacy numeric IDs can be fractional or outside the domain integer range.
    accountKey: Number.isSafeInteger(snapshot.gameId) ? snapshot.accountKey : accountKeyOf(snapshot),
    pets: snapshot.pets.map(pet => ({
      captureId: undefined, weightPercent: undefined, heightPercent: undefined,
      individualBonuses: undefined, rawFields: undefined, boxGroup: undefined,
      boxNumber: undefined, slotOrder: undefined, ...pet,
    })),
    eggs: snapshot.eggs.map(egg => ({
      externalEggId: undefined, instanceId: undefined, speciesPetId: undefined,
      petConfId: undefined, itemConfId: undefined, sourceType: undefined,
      isOrdinary: undefined, isShiny: undefined, preciousEggType: undefined,
      specialEggConfId: undefined, appearanceType: undefined, extensionType: undefined,
      activityEggType: undefined, nature: undefined, voiceDb: undefined,
      heightCm: undefined, quantity: undefined, ...egg,
    })),
    ...(home && { home: {
      snapshotKind: undefined, ...home,
      nests: home.nests.map(nest => ({ ...nestDefaults, ...nest })),
      residents: home.residents.map(resident => ({
        confId: undefined, nature: undefined, gender: undefined, position: undefined,
        ...resident, nest: resident.nest && { ...nestDefaults, ...resident.nest },
      })),
    } }),
  };
}

export function parseBackup(raw: unknown, importedAt: string): AccountSnapshot {
  type BackupResult = { error?: string; value?: AccountSnapshot } | null;
  const result = invokeOrThrow('parseBackup', [raw, importedAt, backupSizes]) as BackupResult;
  if (typeof result?.error === 'string') throw new Error(result.error);
  const snapshot = result?.value;
  if (snapshot && Array.isArray(snapshot.pets) && Array.isArray(snapshot.eggs)) {
    const restored = restoreBackupKeys(snapshot);
    // TODO: Rust 的 OwnedPet 尚未承载「共同冒险的经历」/特长/炫彩色卡等 test 独有字段；
    // 按 Rust 与桥接层的过滤顺序（有效记录且 name 非空）从原始抓包条目补回，待 Rust 扩字段后移除。
    const root = asRecord(raw);
    const items = asRecord(asRecord(root?.collections)?.petBackpack)?.items;
    const namedItems: UnknownRecord[] = [];
    if (Array.isArray(items)) {
      for (const rawItem of items) {
        const item = asRecord(rawItem);
        if (item && typeof item.name === 'string' && item.name !== '') namedItems.push(item);
      }
    }
    restored.pets = restored.pets.map((pet, index) => {
      const item = namedItems[index];
      if (!item) return pet;
      const extra: Partial<OwnedPet> = {};
      const put = (key: keyof OwnedPet, value: unknown) => {
        if (value !== undefined) (extra as Record<string, unknown>)[key] = value;
      };
      put('obtainedAt', asOptionalString(item.obtainedAt));
      put('sourceType', asOptionalString(item.sourceType));
      put('sourceTypeId', asOptionalNumber(item.sourceTypeId));
      put('acquisitionLevel', asOptionalNumber(item.acquisitionLevel));
      put('acquisitionLocationName', asOptionalString(item.acquisitionLocationName));
      put('acquisitionBallName', asOptionalString(item.acquisitionBallName));
      put('coCaptured', typeof item.coCaptured === 'boolean' ? item.coCaptured : undefined);
      put('worldOwnerName', asOptionalString(item.worldOwnerName));
      put('worldOwnerGameId', asOptionalNumber(item.worldOwnerGameId));
      put('partnerName', asOptionalString(item.partnerName));
      put('partnerGameId', asOptionalNumber(item.partnerGameId));
      put('evolutionEvents', evolutionEventsOfItem(item));
      put('specialityId', asOptionalNumber(item.specialityId));
      put('specialityText', asOptionalString(item.specialityText));
      // 炫彩：直接从导入内容读（备份 JSON 里是平铺的 isColorful 字段）——用户拍板不依赖采集器新字段
      put('isColorful', item.isColorful === true);
      put('colorfulParticle', asOptionalString(item.colorfulParticle));
      put('colorfulColorNo', asOptionalString(item.colorfulColorNo));
      put('colorfulColor', asOptionalString(item.colorfulColor));
      put('colorfulCardKey', asOptionalString(item.colorfulCardKey));
      put('colorfulCardImage', asOptionalString(item.colorfulCardImage));
      return { ...pet, ...extra };
    });
    return restored;
  }
  throw new RocoBridgeError('parseBackup', 'invalid-result');
}
