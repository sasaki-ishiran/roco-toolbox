import { isValidIsoTimestamp } from '../shared/motherGroups';
import type { AccountSnapshot } from './parseBackup';
import type { SpeciesEntry } from './types';

/** Only send fields used to compute coverage. A snapshot may also carry
 * portraits, eggs, home layouts and raw capture fields. */
export function resourceInput(input: {
  snapshots: readonly AccountSnapshot[];
  selectedAccountKeys: readonly string[];
  species: readonly SpeciesEntry[];
  catalogVersion: string;
}) {
  return {
    selectedAccountKeys: input.selectedAccountKeys,
    catalogVersion: input.catalogVersion,
    snapshots: input.snapshots.map(({ accountName, accountKey, gameId, exportedAt, pets }) => ({
      accountName, accountKey, gameId,
      exportedAt: isValidIsoTimestamp(exportedAt) ? exportedAt : '',
      pets: pets.map(({ gameId, gender, nature, voiceDb, medalBody, heightPercent, weightPercent }) =>
        ({ gameId, gender, nature, voiceDb, medalBody, heightPercent, weightPercent })),
    })),
    species: input.species.map(({ gameId, eggGameId, eggGroups, maleCapable }) =>
      ({ gameId, eggGameId, eggGroups: eggGroups ?? [], maleCapable })),
  };
}
