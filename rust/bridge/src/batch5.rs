//! 第五批桥适配：复杂入口（Map / 回调 / 大对象投影）到 `roco_domain` 的纯函数。
//!
//! 契约表见 `rust/acceptance/batch5.test.mjs` 头部；所有返回均为纯 JSON 值。

use std::collections::HashMap;

use roco_domain::{
    collection_plan::{self, BuildCollectionPlanCardsInput, CollectionPlanMotherGroup,
        CollectionPlanDemand, CollectionPlanMember, CollectionPlanTrade},
    coverage_detail::{self, CoverageDetailInput},
    demand_criteria::AccountSnapshot,
    demand_placement::{self, DemandPlacementDemand, DemandPlacementInput},
    gap_fill::{self, StudGapKey},
    mother_criteria::{self, MotherCriteria},
    mother_nest::MotherNestAccount,
    nest_plan::NestPlan,
    pending_mothers::{self, PendingMotherInput},
    pet_filters::{parse_target_grade, MotherGroup, TargetMode},
    species::Species,
    stud_coverage::CoverageCell,
    stud_sharing::{self, BuildStudCoverageInput, StudGroupMember, StudSlotRow, StudTargetConfig},
};
use serde::Deserialize;
use serde_json::{from_value, json, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CriteriaWire {
    #[serde(default)]
    voices: Vec<String>,
    #[serde(default)]
    bodies: Vec<String>,
    #[serde(default)]
    grades: Option<Vec<roco_domain::pet_filters::TargetGrade>>,
    #[serde(default)]
    target_mode: Option<TargetMode>,
    #[serde(default)]
    recommended_natures: bool,
}

fn criteria(value: Value) -> Option<MotherCriteria> {
    let wire: CriteriaWire = from_value(value).ok()?;
    Some(MotherCriteria {
        voices: wire.voices,
        bodies: wire.bodies,
        grades: wire.grades,
        target_mode: wire.target_mode,
        recommended_natures: wire.recommended_natures,
    })
}

fn nature_resolver(
    map: &HashMap<String, Vec<String>>,
) -> impl Fn(u32) -> Vec<String> + '_ {
    move |game_id| map.get(&game_id.to_string()).cloned().unwrap_or_default()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StudGapKeyWire {
    group_id: u32,
    nature_name: String,
    grade: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PendingMothersWire {
    #[serde(default)]
    stud_game_ids: Vec<Option<u32>>,
    #[serde(default)]
    stud_voice_dbs: Vec<Option<f64>>,
    #[serde(default)]
    stud_natures: Vec<Option<String>>,
    #[serde(default)]
    target_voice_db: Option<f64>,
    #[serde(default)]
    target_body: String,
    #[serde(default)]
    current_account: String,
    #[serde(default)]
    current_pets: Vec<roco_domain::pet_filters::OwnedPet>,
    #[serde(default)]
    all_pets: Vec<roco_domain::pet_filters::OwnedPet>,
    #[serde(default)]
    species: Vec<Species>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BuildCollectionPlanCardsWire {
    #[serde(default)]
    plan_keys: Vec<String>,
    #[serde(default)]
    mother_groups: Vec<CollectionPlanMotherGroup>,
    #[serde(default)]
    natures_by_egg: Vec<(u32, Vec<String>)>,
    #[serde(default)]
    demands: Vec<CollectionPlanDemand>,
    #[serde(default)]
    trades: Vec<CollectionPlanTrade>,
    #[serde(default)]
    members: Vec<CollectionPlanMember>,
    #[serde(default)]
    viewer_account_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MotherGroupWire {
    #[serde(default)]
    member_indexes: Vec<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CoverageDetailWire {
    #[serde(default)]
    cells: Vec<CoverageCell>,
    #[serde(default)]
    species: Vec<Species>,
    #[serde(default)]
    owned: Vec<roco_domain::pet_filters::OwnedPet>,
    mode: TargetMode,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BuildStudCoverageWire {
    target: StudTargetConfig,
    target_revision: i64,
    catalog_version: String,
    #[serde(default)]
    members: Vec<StudGroupMember>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BuildDemandPlacementsWire {
    #[serde(default)]
    demands: Vec<DemandPlacementDemand>,
    #[serde(default)]
    snapshots: Vec<AccountSnapshot>,
    #[serde(default)]
    species: Vec<Species>,
    #[serde(default)]
    nest_count: Option<i64>,
    #[serde(default)]
    nature_overrides: Option<HashMap<String, Vec<String>>>,
}

pub fn run(op: &str, args: Value) -> Option<Value> {
    let a = args.as_array()?;
    let first = a.first()?;
    Some(match op {
        "FindMotherGapFill" => {
            let egg_game_id = first.as_u64()? as u32;
            let suggestions: Vec<(String, MotherNestAccount)> =
                from_value(a.get(1)?.clone()).ok()?;
            let accounts: Vec<String> = from_value(a.get(2)?.clone()).ok()?;
            let map: HashMap<String, MotherNestAccount> = suggestions.into_iter().collect();
            json!(gap_fill::find_mother_gap_fill(egg_game_id, &map, &accounts))
        }
        "FindStudGapFill" => {
            let key: StudGapKeyWire = from_value(first.clone()).ok()?;
            let cell = StudGapKey {
                group_id: key.group_id,
                nature_name: key.nature_name,
                grade: parse_target_grade(&key.grade)?,
            };
            let plans: Vec<NestPlan> = from_value(a.get(1)?.clone()).ok()?;
            let accounts: Vec<String> = from_value(a.get(2)?.clone()).ok()?;
            json!(gap_fill::find_stud_gap_fill(&cell, &plans, &accounts))
        }
        "PendingMothersForStuds" => {
            let input: PendingMothersWire = from_value(first.clone()).ok()?;
            json!(pending_mothers::pending_mothers_for_studs(
                &PendingMotherInput {
                    stud_game_ids: &input.stud_game_ids,
                    stud_voice_dbs: &input.stud_voice_dbs,
                    stud_natures: &input.stud_natures,
                    target_voice_db: input.target_voice_db,
                    target_body: &input.target_body,
                    current_account: &input.current_account,
                    current_pets: &input.current_pets,
                    all_pets: &input.all_pets,
                    species: &input.species,
                }
            ))
        }
        "BuildCollectionPlanCards" => {
            let input: BuildCollectionPlanCardsWire = from_value(first.clone()).ok()?;
            let natures_by_egg: HashMap<u32, Vec<String>> =
                input.natures_by_egg.into_iter().collect();
            json!(collection_plan::build_collection_plan_cards(
                &BuildCollectionPlanCardsInput {
                    plan_keys: &input.plan_keys,
                    mother_groups: &input.mother_groups,
                    natures_by_egg: &natures_by_egg,
                    demands: &input.demands,
                    trades: &input.trades,
                    members: &input.members,
                    viewer_account_id: &input.viewer_account_id,
                }
            ))
        }
        "IsQualifiedMother" => {
            let pet: roco_domain::pet_filters::OwnedPet = from_value(first.clone()).ok()?;
            let criteria = criteria(a.get(1)?.clone())?;
            let natures_by_egg: HashMap<String, Vec<String>> =
                from_value(a.get(2)?.clone()).ok()?;
            let only_mother = a.get(3)?.as_bool()?;
            json!(mother_criteria::is_qualified_mother(
                &pet,
                &criteria,
                Some(nature_resolver(&natures_by_egg)),
                only_mother
            ))
        }
        "IsChainCollected" => {
            let wire: MotherGroupWire = from_value(first.clone()).ok()?;
            let group = MotherGroup {
                chain_key: String::new(),
                egg_game_id: 0,
                form_game_id: None,
                collected: false,
                quality: false,
                mother_class: None,
                form_label: String::new(),
                number: String::new(),
                egg_groups: Vec::new(),
                member_indexes: wire.member_indexes,
            };
            let owned: Vec<roco_domain::pet_filters::OwnedPet> =
                from_value(a.get(1)?.clone()).ok()?;
            let criteria = criteria(a.get(2)?.clone())?;
            let natures_by_egg: HashMap<String, Vec<String>> =
                from_value(a.get(3)?.clone()).ok()?;
            let only_mother = a.get(4)?.as_bool()?;
            json!(mother_criteria::is_chain_collected(
                &group,
                &owned,
                &criteria,
                Some(nature_resolver(&natures_by_egg)),
                only_mother
            ))
        }
        "DescribeCoverageCells" => {
            let input: CoverageDetailWire = from_value(first.clone()).ok()?;
            json!(coverage_detail::describe_coverage_cells(
                &CoverageDetailInput {
                    cells: &input.cells,
                    species: &input.species,
                    owned: &input.owned,
                    mode: input.mode,
                }
            ))
        }
        "BuildStudCoverage" => {
            let input: BuildStudCoverageWire = from_value(first.clone()).ok()?;
            json!(stud_sharing::build_stud_coverage(
                &BuildStudCoverageInput {
                    target: &input.target,
                    target_revision: input.target_revision,
                    catalog_version: &input.catalog_version,
                    members: &input.members,
                }
            ))
        }
        "SelectStudSharingViews" => {
            let rows: Vec<StudSlotRow> = from_value(first.clone()).ok()?;
            let viewer_account_id = a.get(1)?.as_str()?;
            let comparable_member_ids: Vec<String> = from_value(a.get(2)?.clone()).ok()?;
            json!(stud_sharing::select_stud_sharing_views(
                &rows,
                viewer_account_id,
                &comparable_member_ids
            ))
        }
        "BuildDemandPlacements" => {
            let input: BuildDemandPlacementsWire = from_value(first.clone()).ok()?;
            json!(demand_placement::build_demand_placements(
                &DemandPlacementInput {
                    demands: &input.demands,
                    snapshots: &input.snapshots,
                    species: &input.species,
                    nest_count: input.nest_count,
                    nature_overrides: input.nature_overrides.as_ref(),
                }
            ))
        }
        _ => return None,
    })
}
