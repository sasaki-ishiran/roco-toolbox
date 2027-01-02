//! 第四批桥适配：把 TS 调用参数投影到 `roco_domain` 的纯函数。
//!
//! 契约表见 `rust/acceptance/batch4.test.mjs` 头部；所有返回均为纯 JSON 值。

use std::collections::HashMap;

use roco_domain::{
    bonuses, coverage_targets,
    coverage_targets::{CoverageFilter, CoverageNatureMode, NaturePoolEntry},
    egg_inventory::{self, BackupEgg},
    mother_criteria,
    pet_filters::{OwnedPet, TargetMode},
    species::Species,
    stud_coverage::{CoverageSlot, TargetNature},
    stud_targets::{self, DescribeStudTargetsInput},
};
use serde::Deserialize;
use serde_json::{from_value, json, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DescribeStudTargetsArgs {
    owned: Vec<OwnedPet>,
    species: Vec<StudSpecies>,
    slots: Vec<CoverageSlot>,
    egg_group_names: HashMap<u32, String>,
    mode: TargetMode,
}

/// 种公名单只消费 `gameId` 与 `eggGroups`；`number` 在 TS 输入里是数字，
/// 而 `Species.number` 是图鉴字符串，故只投影领域逻辑真正用到的字段。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StudSpecies {
    #[serde(default)]
    game_id: u32,
    #[serde(default, alias = "egg_groups")]
    egg_groups: Vec<i32>,
}

pub fn run(op: &str, args: Value) -> Option<Value> {
    let a = args.as_array()?;
    let first = a.first()?;
    Some(match op {
        "matchesMotherVoice" => {
            let voices: Vec<String> = from_value(a.get(1)?.clone()).ok()?;
            json!(mother_criteria::matches_mother_voice(first.as_f64()?, &voices))
        }
        "matchesMotherBody" => {
            let pet: OwnedPet = from_value(first.clone()).ok()?;
            let bodies: Vec<String> = from_value(a.get(1)?.clone()).ok()?;
            json!(mother_criteria::matches_mother_body(&pet, &bodies))
        }
        "sortIndividualBonuses" => {
            let bonuses: Vec<bonuses::IndividualBonus> = from_value(first.clone()).ok()?;
            json!(bonuses::sort_individual_bonuses(&bonuses))
        }
        "individualBonusesFromRawHex" => {
            // 非字符串 hex 与非法 hex 同为 []，而不是桥调用失败。
            let hex = first.as_str();
            json!(bonuses::individual_bonuses_from_raw_hex(hex))
        }
        "coverageNatureGroups" => {
            let mode: CoverageNatureMode = from_value(first.clone()).ok()?;
            json!(coverage_targets::coverage_nature_groups(mode))
        }
        "groupRecommendedNatures" => {
            let target_natures: Vec<TargetNature> = from_value(first.clone()).ok()?;
            json!(coverage_targets::group_recommended_natures(&target_natures))
        }
        "buildCoverageSlots" => {
            let filter: CoverageFilter = from_value(first.clone()).ok()?;
            let pool: Vec<NaturePoolEntry> = from_value(a.get(1)?.clone()).ok()?;
            let mode: TargetMode = from_value(a.get(2)?.clone()).ok()?;
            json!(coverage_targets::build_coverage_slots(&filter, &pool, mode))
        }
        "describeStudTargets" => {
            let input: DescribeStudTargetsArgs = from_value(first.clone()).ok()?;
            let species: Vec<Species> = input
                .species
                .into_iter()
                .map(|entry| Species {
                    game_id: entry.game_id,
                    egg_groups: entry.egg_groups,
                    ..Default::default()
                })
                .collect();
            let mut hits=json!(stud_targets::describe_stud_targets(DescribeStudTargetsInput {
                owned: &input.owned,
                species: &species,
                slots: &input.slots,
                egg_group_names: &input.egg_group_names,
                mode: input.mode,
            }));
            // Older bridge clients consume only the first grade.
            if first["includeGrades"]!=true {
                for hit in hits.as_array_mut()? {hit.as_object_mut()?.remove("grades");}
            }
            hits
        }
        "capturedEggKind" => {
            let egg: BackupEgg = from_value(first.clone()).ok()?;
            json!(egg_inventory::captured_egg_kind(&egg))
        }
        _ => return None,
    })
}
