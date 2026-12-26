import { natureNameById, species } from '../data/catalog';
import { sanitizeIndividualBonuses } from './individualBonuses';
import type { AccountSnapshot } from './parseBackup';
import { speciesDisplayName } from './speciesName';
import type { HomeEgg, HomeNest, HomePair, HomeResident, HomeSnapshot, OwnedPet } from './types';
import {
  ACADEMY_NEST_CONFIG_ID,
  ORDINARY_NEST_CONFIG_ID,
  type PatrolParent,
} from '../shared/eggPatrol';
import type { RemoteHomePairs } from '../shared/homePairs';
import { bodyMedalOf, heightPercentOf, weightPercentOf } from '../shared/bodySize.js';

const speciesByGameId = new Map(species.map((entry) => [entry.gameId, entry]));

const actorIdOfPet = (pet: OwnedPet): string | null => {
  if (!pet.captureId) return null;
  const index = pet.captureId.lastIndexOf('_');
  return index < 0 ? null : pet.captureId.slice(index + 1);
};

/** 与 eggPatrolStock.mutationKindOf 的异色口径一致：去空白后包含「异色」才算异色（普通/炫彩不算）。 */
const isShinyMutationName = (name: string | undefined): boolean =>
  (name ?? '').trim().includes('异色');

const nestTypeOf = (configId: number | null | undefined): 'academy' | 'ordinary' | null => {
  if (configId === ACADEMY_NEST_CONFIG_ID) return 'academy';
  if (configId === ORDINARY_NEST_CONFIG_ID) return 'ordinary';
  return null;
};

const nestNameOf = (type: 'academy' | 'ordinary' | null): string =>
  type === 'academy' ? '学院小窝' : type === 'ordinary' ? '普通小窝' : '';

const remoteNestOf = (
  parent: PatrolParent,
  localResident: HomeResident | undefined,
): HomeResident['nest'] => {
  const localNest = localResident?.nest ?? null;
  const hasRemote = parent.nestId != null || parent.nestConfigId != null;
  if (!hasRemote && !localNest) return null;
  const furnitureGuid = parent.nestId ?? localNest?.furnitureGuid ?? '';
  const configId = parent.nestConfigId ?? localNest?.configId ?? 0;
  const nestType = parent.nestConfigId != null
    ? nestTypeOf(parent.nestConfigId)
    : localNest?.nestType ?? null;
  const nestName = parent.nestConfigId != null
    ? nestNameOf(nestType)
    : localNest?.nestName ?? '';
  return {
    furnitureGuid,
    configId,
    nestType,
    nestName,
    ...(localNest?.roomId != null ? { roomId: localNest.roomId } : {}),
    ...(localNest?.roomName ? { roomName: localNest.roomName } : {}),
    ...(localNest?.position ? { position: localNest.position } : {}),
  };
};

const syntheticPetOf = (
  parent: PatrolParent,
  role: 'mother' | 'father',
  accountName: string,
  localResident: HomeResident | undefined,
): OwnedPet | null => {
  // OwnedPet.voiceDb 是必填 number；rc 没给声音时不造 0dB 假数据，只在卡片上保留已有的住户/性格信息。
  if (typeof parent.voiceDb !== 'number' || !Number.isFinite(parent.voiceDb)) return null;
  const gameId = parent.speciesGameId ?? 0;
  const entry = speciesByGameId.get(gameId);
  const speciesName = speciesDisplayName(entry, '');
  const individualBonuses = sanitizeIndividualBonuses(parent.individualBonuses);
  return {
    gameId,
    name: localResident?.name || speciesName || '未知精灵',
    captureId: `capture_rc_${parent.petId}`,
    gender: role === 'mother' ? '母' : '公',
    nature: natureNameById.get(parent.natureId ?? -1) ?? localResident?.nature ?? '',
    voiceDb: parent.voiceDb,
    medalBody: entry ? bodyMedalOf(entry.bodySize, parent.weightKg) : '',
    weightPercent: entry && parent.weightKg != null
      ? weightPercentOf(entry.bodySize, parent.weightKg)
      : undefined,
    heightPercent: entry && parent.heightCm != null
      ? heightPercentOf(entry.heightSize, parent.heightCm) ?? undefined
      : undefined,
    isShiny: isShinyMutationName(parent.mutationName),
    account: accountName,
    ...(individualBonuses ? { individualBonuses } : {}),
  };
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
  const localHome = local?.home;
  const localResidents = new Map(
    (localHome?.residents ?? []).map((resident) => [resident.actorId, resident]),
  );
  const localPets = local?.pets ?? [];
  const localPetsByActor = new Map<string, OwnedPet>();
  for (const pet of localPets) {
    const actorId = actorIdOfPet(pet);
    if (actorId) localPetsByActor.set(actorId, pet);
  }

  const parents = new Map<string, { parent: PatrolParent; role: 'mother' | 'father' }>();
  const register = (parent: PatrolParent | null | undefined, role: 'mother' | 'father'): void => {
    if (!parent || typeof parent.petId !== 'string' || !parent.petId) return;
    if (!parents.has(parent.petId)) parents.set(parent.petId, { parent, role });
  };
  const remotePairs = Array.isArray(remote.pairs) ? remote.pairs : [];
  for (const pair of remotePairs) {
    if (!pair || typeof pair !== 'object') continue;
    register(pair.mother, 'mother');
    for (const father of Array.isArray(pair.fathers) ? pair.fathers : []) register(father, 'father');
  }

  const residents: HomeResident[] = [];
  const nests = new Map<string, HomeNest>();
  const syntheticPets: OwnedPet[] = [];
  for (const { parent, role } of parents.values()) {
    const localResident = localResidents.get(parent.petId);
    const localPet = localPetsByActor.get(parent.petId);
    const entry = parent.speciesGameId != null ? speciesByGameId.get(parent.speciesGameId) : undefined;
    const speciesName = speciesDisplayName(entry, '');
    const nest = remoteNestOf(parent, localResident);
    const resident: HomeResident = {
      instanceId: parent.petId,
      baseId: parent.speciesGameId != null
        ? String(parent.speciesGameId)
        : localResident?.baseId ?? '',
      confId: parent.speciesGameId ?? localResident?.confId,
      furnitureGuid: parent.nestId ?? localResident?.furnitureGuid ?? '',
      actorId: parent.petId,
      name: localResident?.name || localPet?.name || speciesName || '未知精灵',
      nature: natureNameById.get(parent.natureId ?? -1) ?? localResident?.nature ?? localPet?.nature ?? '',
      gender: role === 'mother' ? '母' : '公',
      ...(localResident?.position ? { position: localResident.position } : {}),
      nest,
    };
    residents.push(resident);

    if (nest && nest.furnitureGuid) {
      const existing = nests.get(nest.furnitureGuid) ?? {
        furnitureGuid: nest.furnitureGuid,
        configId: nest.configId,
        nestType: nest.nestType,
        nestName: nest.nestName,
        residentIds: [],
        ...(nest.roomId != null ? { roomId: nest.roomId } : {}),
        ...(nest.roomName ? { roomName: nest.roomName } : {}),
        ...(nest.position ? { position: nest.position } : {}),
      };
      if (!existing.residentIds.includes(parent.petId)) existing.residentIds.push(parent.petId);
      nests.set(nest.furnitureGuid, existing);
    }

    if (!localPet) {
      const synthetic = syntheticPetOf(parent, role, remote.accountName, localResident);
      if (synthetic) syntheticPets.push(synthetic);
    }
  }

  const couples: HomePair[] = [];
  for (const pair of remotePairs) {
    if (!pair || typeof pair !== 'object') continue;
    const femaleActorId = pair.mother?.petId;
    const maleActorIds = (Array.isArray(pair.fathers) ? pair.fathers : [])
      .map((father) => father?.petId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    if (femaleActorId && maleActorIds.length > 0) {
      couples.push({ femaleActorId, maleActorIds });
    }
  }

  const home: HomeSnapshot = {
    schemaVersion: 1,
    gameId: remote.uid,
    capturedAt: remote.capturedAt,
    homeLevel: localHome?.homeLevel ?? null,
    roomLevel: localHome?.roomLevel ?? null,
    residents,
    nests: [...nests.values()],
    layEggCouples: couples,
    sceneEggs: Array.isArray(remote.sceneEggs) ? (remote.sceneEggs as HomeEgg[]) : [],
    couplesStale: false,
    snapshotKind: 'full',
    source: remote.source,
  };
  return { home, pets: [...localPets, ...syntheticPets] };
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
  const result = [...snapshots];
  for (const remote of remoteHomes) {
    if (!remote || typeof remote.uid !== 'string' || !remote.uid) continue;
    const remoteTime = Date.parse(remote.capturedAt);
    if (!Number.isFinite(remoteTime)) continue;
    const index = result.findIndex((snapshot) =>
      snapshot.accountKey === `uid:${remote.uid}` || String(snapshot.gameId) === remote.uid,
    );
    const local = index >= 0 ? result[index] : undefined;
    const localTime = local?.home ? Date.parse(local.home.capturedAt) : Number.NaN;
    const useRemote = !local?.home || !Number.isFinite(localTime) || remoteTime > localTime;
    if (!useRemote) continue;

    const built = buildRemoteHome(remote, local);
    if (local) {
      result[index] = { ...local, pets: built.pets, home: built.home };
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
