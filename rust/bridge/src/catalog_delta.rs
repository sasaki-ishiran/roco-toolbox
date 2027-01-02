use serde_json::Value;

pub fn run(op: &str, args: &Value) -> Option<Value> {
    match op {
        "beijingDateTime"
        | "isOtherWorldWild"
        | "worldAccountOf"
        | "isWildSource"
        | "isPrismBallName"
        | "isAutoRarePet"
        | "colorfulStyleOf"
        | "autoRareEventOf"
        | "autoRareEvents"
        | "listWildShinyCandidates"
        | "pickedEntryOf"
        | "eventOfManualEntry"
        | "mergeRareEvents"
        | "beijingToIso"
        | "searchRareShinySpecies"
        | "rareShinyChainOf"
        | "canonicalBlessingSpeciesName"
        | "speciesHasShiny"
        | "isBlessExcluded"
        | "blessingCostOf"
        | "blessingSpeciesKey"
        | "formatBlessingBonuses"
        | "blessablePetsOf"
        | "toBlessingPublishInput"
        | "blessingFilterValues"
        | "blessingSpecialityMatches"
        | "filterBlessings"
        | "blessingSpeciesOptions"
        | "blessingNatureOptions"
        | "blessingSpecialityOptions"
        | "blessingHasNoSpeciality"
        | "blessingSpeciesFilterLabel"
        | "fuzzySpeciesScore"
        | "searchBlessingSpecies"
        | "blessingSpeciesOptionLabel" => roco_domain::catalog_delta::run(op, args),
        _ => None,
    }
}
