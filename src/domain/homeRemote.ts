import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import { natureNameById, species } from '../data/catalog';
import { sanitizeIndividualBonuses } from './individualBonuses';
import type { AccountSnapshot } from './parseBackup';
import type { HomeSnapshot, OwnedPet } from './types';
import type { RemoteHomePairs } from '../shared/homePairs';

/** Rust `OwnedPet.voiceDb` 为必填 f64，TS 允许 null；用负分贝哨兵传递缺声，返回后再还原。 */
const MISSING_VOICE_DB = -1;

const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
};

interface RemoteHomeBuild {
  home: HomeSnapshot;
  pets: OwnedPet[];
}

/** 把服务端配窝快照投影成 Home 可渲染的 AccountSnapshot 片段（带本机住户/背包兜底）。 */
export function buildRemoteHome(
  remote: RemoteHomePairs,
  local?: AccountSnapshot,
): RemoteHomeBuild {
  const localPets = local?.pets ?? [];
  // Rust 桥按 `local.pets.len()` 裁掉返回 pets 的前缀，因此本机 pets 随 remote 传入，
  // 让桥直接返回完整的 `[...mergedLocalPets, ...syntheticPets]`。
  const bridgeRemote = {
    ...remote,
    localPets: localPets.map((pet) => ({
      ...pet,
      voiceDb: typeof pet.voiceDb === 'number' && Number.isFinite(pet.voiceDb)
        ? pet.voiceDb
        : MISSING_VOICE_DB,
      individualBonuses: sanitizeIndividualBonuses(pet.individualBonuses),
    })),
  };
  const bridgeLocal = local ? { ...local, pets: [] } : null;
  const built = invokeOrThrow('buildRemoteHome', [
    bridgeRemote,
    bridgeLocal,
    species,
    Object.fromEntries(natureNameById),
  ]) as RemoteHomeBuild | null;
  if (!built || !built.home || !Array.isArray(built.pets)) {
    throw new RocoBridgeError('buildRemoteHome', 'invalid-result');
  }
  // 仅做类型/缺声哨兵与对象身份适配，不再由 TS 计算覆盖 residents/nests/pets。
  const pets = built.pets.map((pet, index) => {
    const original = localPets[index];
    const restored = pet.voiceDb === MISSING_VOICE_DB ? { ...pet, voiceDb: null } : pet;
    const candidate = original && original.voiceDb === undefined
      ? { ...restored, voiceDb: undefined }
      : restored;
    if (original && canonicalJson(candidate) === canonicalJson(original)) return original;
    return restored;
  });
  return { home: built.home, pets };
}

/**
 * Home 的两路来源合并：
 * - 本机抓包快照仍然由原链路更新；
 * - 服务端有该账号的 rc 上报 / 巡查配窝快照，且 capturedAt 比本机家园新（或本机没有家园记录）时，
 *   用服务端配窝；否则保持本机抓包；
 * - 没有本机快照但服务端有数据时，虚拟一个只带家园配窝/住户的账号快照（不假装有本机蛋仓/背包）。
 */
export function mergeRemoteHomePairs(
  snapshots: readonly AccountSnapshot[],
  remoteHomes: readonly RemoteHomePairs[],
): AccountSnapshot[] {
  const msOf = (stamp: string | undefined): number | null => {
    const ms = stamp === undefined ? Number.NaN : Date.parse(stamp);
    return Number.isFinite(ms) ? ms : null;
  };
  const updates = invokeOrThrow('mergeRemoteHomePairs', [
    snapshots.map((snapshot) => ({
      accountKey: snapshot.accountKey,
      gameId: String(snapshot.gameId),
      time: msOf(snapshot.home?.capturedAt),
    })),
    remoteHomes.map((remote) => ({
      uid: remote?.uid ?? '',
      time: msOf(remote?.capturedAt),
    })),
  ]) as Array<[number, number]> | null;
  if (Array.isArray(updates)) {
    const result = [...snapshots];
    for (const [source, dest] of updates) {
      const remote = remoteHomes[source];
      const local = result[dest];
      const built = buildRemoteHome(remote, local);
      if (local) {
        result[dest] = { ...local, pets: built.pets, home: built.home };
        continue;
      }
      const gameId = Number(remote.uid);
      result.push({
        accountName: remote.accountName || remote.uid,
        gameId: Number.isSafeInteger(gameId) && gameId > 0 ? gameId : 0,
        accountKey: `uid:${remote.uid}`,
        exportedAt: remote.capturedAt,
        importedAt: remote.capturedAt,
        pets: built.pets,
        eggs: [],
        home: built.home,
      });
    }
    return result;
  }
  throw new RocoBridgeError('mergeRemoteHomePairs', 'invalid-result');
}
