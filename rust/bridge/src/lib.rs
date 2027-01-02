mod full_groups;
mod full_shared;
mod batch15;
mod batch16;
mod batch14;
mod batch4;
mod batch5;
mod collection;
mod display;
mod upstream0101;
mod catalog_delta;
mod market;
mod planning;
mod recommend;
mod remaining;
mod supply;
mod workflow;
use roco_domain::{demand_criteria, nearby_radar, nearby_retain, rare_rules, unified_target};
use roco_domain::{backup, body_size, egg_weight, gender, geometry, species};
use roco_domain::{egg_gift, egg_labels, egg_matching, egg_obtained_at, neutral_copy};
use serde_json::{json, Value};

#[cfg(all(not(target_arch = "wasm32"), not(test)))]
mod node;
#[cfg(target_arch = "wasm32")]
mod wasm;

fn stock_for_demand(op: &str, args: Value) -> Option<bool> {
    let [snapshots, demand, species]: [Value; 3] = serde_json::from_value(args).ok()?;
    let snapshots: Vec<demand_criteria::AccountSnapshot> =
        serde_json::from_value(snapshots).ok()?;
    let species: Vec<species::Species> = serde_json::from_value(species).ok()?;
    Some(if op == "hasStockForStudDemand" {
        demand_criteria::has_stock_for_stud_demand(
            &snapshots,
            &serde_json::from_value(demand).ok()?,
            &species,
        )
    } else {
        demand_criteria::has_stock_for_demand(
            &snapshots,
            &serde_json::from_value(demand).ok()?,
            &species,
        )
    })
}

fn transfer_pairs(args: Value) -> Option<Value> {
    use roco_domain::{
        pet_filters::{OwnedPet, TargetGrade},
        stud_transfer::{transfer_pairs_in_source_order, TransferCell},
    };
    type Input = (
        Vec<OwnedPet>,
        Vec<TransferCell>,
        TargetGrade,
        Vec<species::Species>,
    );
    let (pets, cells, grade, species): Input = serde_json::from_value(args).ok()?;
    serde_json::to_value(transfer_pairs_in_source_order(
        &pets, &cells, grade, &species,
    ))
    .ok()
}

fn stud_matrix(args: Value) -> Option<Value> {
    use roco_domain::{
        pet_filters::{OwnedPet, TargetGrade, TargetMode},
        species::Species,
        stud_coverage::CoverageSlot,
        stud_matrix::{build_stud_matrix_in_hit_order, BuildStudMatrixInput, NatureColumnGroup},
    };
    use std::collections::HashMap;

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Input {
        slots: Vec<CoverageSlot>,
        owned: Vec<OwnedPet>,
        species: Vec<Species>,
        species_by_game_id: HashMap<u32, Species>,
        egg_group_names: HashMap<u32, String>,
        mode: TargetMode,
        grade: TargetGrade,
        nature_groups: Option<Vec<NatureColumnGroup>>,
    }
    let [input]: [Input; 1] = serde_json::from_value(args).ok()?;
    serde_json::to_value(build_stud_matrix_in_hit_order(BuildStudMatrixInput {
        slots: &input.slots,
        owned: &input.owned,
        species: &input.species,
        species_by_game_id: &input.species_by_game_id,
        egg_group_names: &input.egg_group_names,
        mode: input.mode,
        grade: input.grade,
        nature_groups: input.nature_groups.as_deref(),
    }))
    .ok()
}

fn stud_candidates(args: Value) -> Option<Value> {
    use roco_domain::{
        pet_filters::OwnedPet,
        species::Species,
        stud_candidates::{candidates_in_source_order, CandidatePairing, StudGapCell},
    };
    #[derive(serde::Deserialize)]
    struct Input {
        cell: StudGapCell,
        pairings: Vec<CandidatePairing>,
        accounts: Vec<String>,
        owned: Vec<OwnedPet>,
        species: Vec<Species>,
    }
    let [input]: [Input; 1] = serde_json::from_value(args).ok()?;
    serde_json::to_value(candidates_in_source_order(
        &input.cell,
        input.pairings,
        &input.accounts,
        &input.owned,
        &input.species,
    ))
    .ok()
}

fn dispatch(op: &str, args: Value) -> Option<Value> {
    let argv = args.as_array()?;
    match op {
        "geometricMedian" | "niceCeil" | "buildRadar" => return nearby_radar::run(op, &args),
        "isHighValuePet" | "retainablePets" | "composeNearbyRows" | "pruneRetained"
        | "updateNearbyFrame" => return nearby_retain::run(op, &args),
        "weightPercentile" | "kindsOf" | "isRare" | "rareAlertReason" | "rareAlertTitle"
        | "classifyBodySize" | "evaluateRareBatch" => return rare_rules::run(op, &args),
        "isBattleTargetEmpty" => return Some(json!(!unified_target::has_target(&[], argv.first()?))),
        "battleTargetHit" => return Some(json!(unified_target::matches_target(
            argv.get(1)?, &[], argv.first()?, unified_target::Source::Encounter,
        ))),
        "battleTargetAllows" => return Some(json!(unified_target::allows(argv.first()?, argv.get(1)?))),
        "battleTargetAllowsBatch" => {
            let target = argv.first()?;
            let facts = argv.get(1)?.as_array()?;
            return Some(json!(facts.iter().map(|f| unified_target::allows(target, f)).collect::<Vec<_>>()));
        }
        _ => {}
    }
    if let Some(result) = display::run(op, &args) {
        return Some(result);
    }
    if let Some(result) = catalog_delta::run(op, &args).or_else(|| upstream0101::run(op, &args)) {
        return Some(result);
    }
    if let Some(result) = full_groups::dispatch(op, argv).or_else(|| full_shared::dispatch(op, argv)) {
        return Some(result);
    }
    if let Some(result) = batch16::run(op, &args) {
        return Some(result);
    }
    if let Some(result) = batch15::run(op, &args) {
        return Some(result);
    }
    if let Some(result) = batch14::run(op, &args) {
        return Some(result);
    }
    if let Some(result) = market::run(op, &args) {
        return Some(result);
    }
    if let Some(result) = remaining::run(op, &args) {
        return Some(result);
    }
    if let Some(result) = supply::run(op, &args) {
        return Some(result);
    }
    if let Some(result) = recommend::run(op, &args) {
        return Some(result);
    }
    if matches!(
        op,
        "matchesMotherVoice"
            | "matchesMotherBody"
            | "sortIndividualBonuses"
            | "individualBonusesFromRawHex"
            | "coverageNatureGroups"
            | "groupRecommendedNatures"
            | "buildCoverageSlots"
            | "describeStudTargets"
            | "capturedEggKind"
    ) {
        return batch4::run(op, args);
    }
    if matches!(
        op,
        "FindMotherGapFill"
            | "FindStudGapFill"
            | "PendingMothersForStuds"
            | "BuildCollectionPlanCards"
            | "IsQualifiedMother"
            | "IsChainCollected"
            | "DescribeCoverageCells"
            | "BuildStudCoverage"
            | "SelectStudSharingViews"
            | "BuildDemandPlacements"
    ) {
        return batch5::run(op, args);
    }
    if matches!(
        op,
        "computeStudCoverage"
            | "computeStudCoverageByAccount"
            | "buildPriorityStuds"
            | "completedDemandCounts"
            | "buildTagIndex"
            | "filterByTags"
            | "computeFacetCounts"
            | "buildChainSearchIndex"
            | "buildEggSearchIndex"
    ) {
        return Some(collection::run(op, args).unwrap_or(Value::Null));
    }
    if op == "buildStudCandidates" {
        return Some(stud_candidates(args).unwrap_or(Value::Null));
    }
    if op == "buildStudMatrix" {
        return Some(stud_matrix(args).unwrap_or(Value::Null));
    }
    if op == "transferPairsForCells" {
        return Some(transfer_pairs(args).unwrap_or(Value::Null));
    }
    if matches!(op, "hasStockForDemand" | "hasStockForStudDemand") {
        return Some(json!(stock_for_demand(op, args)));
    }
    let a = args.as_array()?;
    let first = a.first()?;
    let number = a.get(1).and_then(Value::as_f64);
    let size = || serde_json::from_value(first.clone()).ok();
    Some(match op {
        "memberFreshness" => json!(demand_criteria::member_freshness(
            &serde_json::from_value(first.clone()).ok()?,
            a.get(1)?.as_i64()?,
            a.get(2)?.as_i64()?
        )),
        "groupFreshness" => {
            let members: Vec<demand_criteria::GroupFreshnessMember> =
                serde_json::from_value(first.clone()).ok()?;
            json!(demand_criteria::group_freshness(
                &members,
                a.get(1)?.as_i64()?,
                demand_criteria::FRESH_DAYS
            ))
        }
        "buildNestPlans" | "buildMotherNestSuggestions" => {
            planning::build(op, first.clone()).unwrap_or_else(|| json!({"unsupported":true}))
        }
        "hasUnifiedTarget" => json!(unified_target::has_target(first.as_array()?, a.get(1)?)),
        "nearbyPetsHitUnifiedTarget" => json!(unified_target::nearby_hits(
            first.as_array()?, a.get(1)?.as_array()?, a.get(2)?
        )),
        "nearbyPetHitsUnifiedTarget" => json!(unified_target::matches_target(
            first, a.get(1)?.as_array()?, a.get(2)?, unified_target::Source::Nearby
        )),
        "encounterHitsUnifiedTarget" => json!(unified_target::matches_target(
            first, a.get(1)?.as_array()?, a.get(2)?, unified_target::Source::Encounter
        )),
        "normalizeKnownEggCompat" | "applyStockSyncAction" | "applyStockBackfillAction" => workflow::stock(op,a).unwrap_or_else(||json!({"unsupported":true})),
        "applyEggAction" => workflow::apply(a).unwrap_or_else(|| json!({"unsupported":true})),
        "voiceLabelOf" => json!(egg_labels::voice_label_of(first.as_f64())),
        "averageVoice" => json!(egg_labels::average_voice(first.as_f64()?, number?)),
        "memberPairKeyOf" => json!(egg_gift::member_pair_key_of(
            first.as_str()?,
            a.get(1)?.as_str()?
        )),
        "exchangeKeyOf" => json!(egg_gift::exchange_key_of(
            first.as_str()?,
            a.get(1)?.as_str()?,
            a.get(2)?.as_str()?,
            a.get(3)?.as_str()?
        )),
        "giftClaimBlockedReason" => json!(egg_gift::gift_claim_blocked_reason(
            first.as_str()?,
            a.get(1)?.as_str()?,
            a.get(2)?.as_str()?
        )),
        "neutralGroupWords" => json!(neutral_copy::neutral_group_words(first.as_str()?)),
        "obtainedAtOf" => json!(egg_obtained_at::obtained_at_of(first.as_str())),
        "canCirculateEgg" => {
            // EggRecord deliberately skips runtime-only incubator state when persisted.
            let mut egg: egg_matching::EggRecord = serde_json::from_value(first.clone()).ok()?;
            egg.incubating = first.get("incubating").and_then(Value::as_bool);
            json!(egg_matching::can_circulate_egg(&egg))
        }
        "canMatchDemand" => json!(egg_matching::can_match_demand_egg(
            &serde_json::from_value(first.clone()).ok()?,
            &serde_json::from_value(a.get(1)?.clone()).ok()?
        )),
        "bodyMedalOf" => json!(body_size::body_medal_of(size(), number)),
        "weightPercentOf" => json!(body_size::weight_percent_of(size(), number)),
        "heightPercentOf" => json!(body_size::height_percent_of(
            serde_json::from_value(first.clone()).ok(),
            number
        )),
        "backupFileName" => json!(backup::backup_file_name(first.as_str()?)),
        "isToolboxBackup" => json!(backup::is_toolbox_backup(first)),

        "genderShareOf" | "canProduceGender" | "genderFactorOf" | "isSkewedGender" => {
            let entry: Option<species::Species> = serde_json::from_value(first.clone()).ok()?;
            if op == "isSkewedGender" {
                return Some(json!(gender::is_skewed_gender(entry.as_ref())));
            }
            let sex = serde_json::from_value(a.get(1)?.clone()).ok()?;
            match op {
                "genderShareOf" => json!(gender::gender_share_of(entry.as_ref(), sex)),
                "canProduceGender" => json!(gender::can_produce_gender(entry.as_ref(), sex)),
                _ => json!(gender::gender_factor_of(entry.as_ref(), sex)),
            }
        }
        "speciesDisplayName" => {
            let entry: Option<species::Species> = serde_json::from_value(first.clone()).ok()?;
            json!(species::species_display_name(
                entry.as_ref(),
                a.get(1)?.as_str()?
            ))
        }
        "eggWeightOf" => json!(egg_weight::egg_weight_of(first.as_str())),
        "requiredEggWeight" => json!(egg_weight::required_egg_weight(
            first.as_str()?,
            a.get(1)?.as_str()
        )),
        "nearestFreeSpot" => {
            let positions: Vec<geometry::NestPosition> =
                serde_json::from_value(first.clone()).ok()?;
            json!(geometry::nearest_free_spot(&positions))
        }
        "arrangeClusters" => {
            let clusters: Vec<Vec<geometry::NestPosition>> =
                serde_json::from_value(first.clone()).ok()?;
            json!(geometry::arrange_clusters(&clusters))
        }
        "buildClusterOffsets" => {
            let size = first.as_u64()?;
            if size > 128 {
                return None;
            }
            json!(geometry::build_cluster_offsets(size as usize))
        }
        _ => return None,
    })
}

#[cfg(test)]
mod market_tests {
    use super::*;

    #[test]
    fn market_and_egg_bridge() {
        assert_eq!(
            dispatch("breedableGroupBounds", json!([])),
            Some(json!([2, 15]))
        );
        assert_eq!(
            dispatch("shanghaiDayKey", json!([57600000])),
            Some(json!("1970-01-02"))
        );
        assert_eq!(
            dispatch("hasSignedInToday", json!([{}, "a", 0])),
            Some(json!(false))
        );
        assert_eq!(
            dispatch("signIn", json!([{}, "a", 0])).unwrap()["ledger"][0]["delta"],
            50
        );
        assert_eq!(
            dispatch("chargeBotFeature", json!([{}, "a", 0])),
            Some(json!({"error": "积分不足，先签到"}))
        );
        assert_eq!(
            dispatch("shanghaiDayKey", json!([null])),
            Some(json!({"unsupported":true}))
        );
    }
}

#[cfg(test)]
mod backup_resource_tests {
    use super::*;

    #[test]
    fn merge_and_resource_bridge() {
        assert_eq!(
            dispatch("petIdentityOf", json!([{"captureId":"A"}])),
            Some(json!("id:A"))
        );
        let plan = dispatch(
            "mergeSnapshots",
            json!([
                [{"gameId":1,"accountName":"甲","time":20}],
                [{"gameId":1,"accountName":"乙","time":21}], false
            ]),
        )
        .unwrap();
        assert_eq!(plan["snapshots"], json!([1]));
        assert_eq!(plan["merges"], json!([[1, 0]]));
        assert_eq!(dispatch("buildMotherResource", json!([{
            "snapshots":[],"selectedAccountKeys":[],"species":[],"mode":"medal","catalogVersion":"v"
        }])).unwrap()["code"], "NO_SELECTED_ACCOUNTS");
        assert_eq!(
            dispatch("recommendedNatureChance", json!(["A", "B", ["A"]])),
            Some(json!(0.3))
        );
    }
}

#[cfg(test)]
mod batch15_tests {
    use super::*;

    #[test]
    fn backup_and_filter_adapters() {
        let raw=json!({"type":"roco-toolbox-backup","accounts":[null,{"accountName":"甲","pets":[{"name":"A","gameId":-1}]}]});
        let result=dispatch("parseToolboxBackup",json!([raw])).unwrap();
        assert_eq!(result["sources"],json!([1]));
        assert_eq!(result["pets"],json!([[0]]));
        assert_eq!(dispatch("canPairWithSelection",json!([{"a":["b"]},"b",["a"]])), Some(json!(true)));
        assert_eq!(dispatch("activeNatureOverrides",json!([{"a":[" x ",null," x ",""],"b":[" "]}])),Some(json!({"a":[" x "]})));
        assert_eq!(dispatch("countQualifiedMotherChains",json!([[],[{"gender":"母"}],{},null,true])),Some(json!(0)));
    }
}
