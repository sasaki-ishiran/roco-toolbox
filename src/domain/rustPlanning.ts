import type { OwnedPet, SpeciesEntry } from './types';

type Coverage = { cells: readonly {
  groupId: number; grade: string; state: string; natureName: string; natureId?: number;
}[] };

// Matched pets and unrelated capture metadata can be several times larger
// than the plan itself. Only transfer the fields read by the two planners.
export const coverageInput = ({ cells }: Coverage) => ({
  cells: cells.map(({ groupId, grade, state, natureName, natureId }) =>
    ({ groupId, grade, state, natureName, natureId })),
});

export function planningInput(input: {
  species: SpeciesEntry[]; owned: OwnedPet[]; coverageByAccount?: ReadonlyMap<string, Coverage>;
}) {
  return {
    species: input.species.map(({ gameId, name, form, officialName, eggGroups, eggGameId, genderRatio, maleCapable }) =>
      ({ gameId, name, form, officialName, eggGroups, eggGameId, genderRatio, maleCapable })),
    owned: input.owned.map(({ gameId, name, form, gender, nature, voiceDb, medalBody, account, isShiny,
      weightPercent, heightPercent, captureId, individualBonuses, boxGroup, boxNumber, slotOrder }) =>
      ({ gameId, name, form, gender, nature, voiceDb, medalBody, account, isShiny,
        weightPercent, heightPercent, captureId, individualBonuses, boxGroup, boxNumber, slotOrder })),
    coverageByAccount: input.coverageByAccount &&
      Object.fromEntries(Array.from(input.coverageByAccount, ([id, row]) => [id, coverageInput(row)])),
  };
}

// The host's locale affects equal-score choices as well as display order.
export function collation(values: Iterable<string>, locale?: string) {
  const compare = new Intl.Collator(locale).compare;
  const sorted = [...new Set(values)].sort(compare);
  let rank = 0;
  return Object.fromEntries(sorted.map((text, index) => {
    if (index && compare(text, sorted[index - 1])) rank++;
    return [text, rank];
  }));
}
