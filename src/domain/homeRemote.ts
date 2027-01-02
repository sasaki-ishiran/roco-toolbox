import { natureNameById, species } from '../data/catalog';
import { sanitizeIndividualBonuses } from './individualBonuses';
import type { AccountSnapshot } from './parseBackup';
import { speciesDisplayName } from './speciesName';
import type { HomeEgg, HomeNest, HomePair, HomeResident, HomeSnapshot, OwnedPet } from './types';
import {
  ACADEMY_NEST_CONFIG_ID,
  ORDINARY_NEST_CONFIG_ID,
  isShinyMutation,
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

const finiteVoiceDb = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const speciesGameIdOf = (
  parent: PatrolParent,
  localResident: HomeResident | undefined,
): number => {
  if (typeof parent.speciesGameId === 'number' && Number.isSafeInteger(parent.speciesGameId) && parent.speciesGameId > 0) {
    return parent.speciesGameId;
  }
  const localId = Number(localResident?.baseId);
  return Number.isSafeInteger(localId) && localId > 0 ? localId : 0;
};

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
  // 缺声音时不再整只丢弃：异色 / 个体三维仍要照常显示，声音留 null（不伪造 0dB）。
  const gameId = speciesGameIdOf(parent, localResident);
  const entry = gameId > 0 ? speciesByGameId.get(gameId) : undefined;
  const speciesName = speciesDisplayName(entry, '');
  const individualBonuses = sanitizeIndividualBonuses(parent.individualBonuses);
  return {
    gameId,
    name: localResident?.name || speciesName || '未知精灵',
    captureId: `capture_rc_${parent.petId}`,
    gender: role === 'mother' ? '母' : '公',
    nature: natureNameById.get(parent.natureId ?? -1) ?? localResident?.nature ?? '',
    voiceDb: finiteVoiceDb(parent.voiceDb),
    medalBody: entry ? bodyMedalOf(entry.bodySize, parent.weightKg) : '',
    weightPercent: entry && parent.weightKg != null
      ? weightPercentOf(entry.bodySize, parent.weightKg)
      : undefined,
    heightPercent: entry && parent.heightCm != null
      ? heightPercentOf(entry.heightSize, parent.heightCm) ?? undefined
      : undefined,
    isShiny: isShinyMutation(parent.mutationName, parent.mutationType),
    account: accountName,
    ...(individualBonuses ? { individualBonuses } : {}),
  };
};

/** 远程 parent 比本机旧快照新：把异色（true 优先）与缺失的三维补进本机个体，不丢本机已有有效三维。 */
const mergeLocalPetWithParent = (localPet: OwnedPet, parent: PatrolParent): OwnedPet => {
  const localBonuses = sanitizeIndividualBonuses(localPet.individualBonuses);
  const bonuses = localBonuses ?? sanitizeIndividualBonuses(parent.individualBonuses);
  const remoteGameId = typeof parent.speciesGameId === 'number' && Number.isSafeInteger(parent.speciesGameId)
    && parent.speciesGameId > 0 ? parent.speciesGameId : localPet.gameId;
  const { individualBonuses: _ignored, ...rest } = localPet;
  return {
    ...rest,
    gameId: remoteGameId > 0 ? remoteGameId : localPet.gameId,
    isShiny: localPet.isShiny === true || isShinyMutation(parent.mutationName, parent.mutationType),
    ...(bonuses ? { individualBonuses: bonuses } : {}),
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
  const localResidents = new Map<string, HomeResident>();
  for (const resident of localHome?.residents ?? []) {
    if (resident.actorId) localResidents.set(resident.actorId, resident);
    if (resident.instanceId && !localResidents.has(resident.instanceId)) {
      localResidents.set(resident.instanceId, resident);
    }
  }
  const localPets = local?.pets ?? [];
  const localPetsByActor = new Map<string, OwnedPet>();
  for (const pet of localPets) {
    const actorId = actorIdOfPet(pet);
    if (actorId) localPetsByActor.set(actorId, pet);
  }

  const parents = new Map<string, { parent: PatrolParent; role: 'mother' | 'father' }>();
  const register = (parent: PatrolParent | null | undefined, role: 'mother' | 'father'): void => {
    if (!parent || typeof parent.petId !== 'string' || !parent.petId) return;
    const existing = parents.get(parent.petId);
    if (!existing) {
      parents.set(parent.petId, { parent, role });
      return;
    }
    // 同一只亲本在多组出现：把后出现的有效变异 / 三维补进先出现的那份，避免先注册的残缺对象丢掉信息。
    const merged: PatrolParent = { ...existing.parent };
    if (merged.mutationName === undefined && parent.mutationName !== undefined) merged.mutationName = parent.mutationName;
    if (merged.mutationType == null && parent.mutationType != null) merged.mutationType = parent.mutationType;
    if (merged.speciesGameId == null && parent.speciesGameId != null) merged.speciesGameId = parent.speciesGameId;
    const existingBonuses = sanitizeIndividualBonuses(merged.individualBonuses);
    if (!existingBonuses) {
      const incomingBonuses = sanitizeIndividualBonuses(parent.individualBonuses);
      if (incomingBonuses) merged.individualBonuses = incomingBonuses;
    }
    parents.set(parent.petId, { ...existing, parent: merged });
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
  const localPetOverrides = new Map<string, OwnedPet>();
  for (const { parent, role } of parents.values()) {
    const localResident = localResidents.get(parent.petId);
    const localPet = localPetsByActor.get(parent.petId);
    const speciesGameId = speciesGameIdOf(parent, localResident);
    const entry = speciesGameId > 0 ? speciesByGameId.get(speciesGameId) : undefined;
    const speciesName = speciesDisplayName(entry, '');
    const nest = remoteNestOf(parent, localResident);
    const resident: HomeResident = {
      instanceId: parent.petId,
      baseId: speciesGameId > 0
        ? String(speciesGameId)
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

    if (localPet) {
      localPetOverrides.set(parent.petId, mergeLocalPetWithParent(localPet, parent));
    } else {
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
  const mergedLocalPets = localPets.map((pet) => {
    const actorId = actorIdOfPet(pet);
    return actorId ? localPetOverrides.get(actorId) ?? pet : pet;
  });
  return { home, pets: [...mergedLocalPets, ...syntheticPets] };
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
