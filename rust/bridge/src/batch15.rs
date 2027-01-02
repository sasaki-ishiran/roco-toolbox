//! batch15 的 15 个领域薄桥（契约见 `docs/汇报/batch15-桥契约.md`）。
//!
//! 与 TS 领域函数的口径一一对应：Map / Set / 函数在 JSON 线上不存在，
//! 由 TS 适配层负责序列化入参、把返回的索引/标记还原为对象身份或 `undefined`。

use roco_domain::{
    backup,
    geometry,
    mother_criteria::{self, MotherCriteria},
    pet_filters::{MotherGroup, OwnedPet, TargetGrade, TargetMode},
    species::Species,
    stud_coverage::{self, CoverageSlot},
    stud_matrix::{self, StudMatrixCell},
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

fn read<T: serde::de::DeserializeOwned>(v: &Value) -> Option<T> {
    T::deserialize(v).ok()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GroupWire {
    #[serde(default)]
    member_indexes: Vec<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CriteriaWire {
    #[serde(default)]
    voices: Vec<String>,
    #[serde(default)]
    bodies: Vec<String>,
    #[serde(default)]
    grades: Option<Vec<TargetGrade>>,
    #[serde(default)]
    target_mode: Option<TargetMode>,
    #[serde(default)]
    recommended_natures: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CoverageIndexWire {
    #[serde(default)]
    groups: Vec<(u32, Vec<u32>)>,
}

fn point(v: &Value) -> Option<[f64; 2]> {
    Some([read(&v["x"])?, read(&v["y"])?])
}

fn groups_from(v: &Value) -> Option<Vec<MotherGroup>> {
    let rows = read::<Vec<GroupWire>>(v)?;
    Some(
        rows.into_iter()
            .map(|w| MotherGroup {
                chain_key: String::new(),
                egg_game_id: 0,
                form_game_id: None,
                collected: false,
                quality: false,
                mother_class: None,
                form_label: String::new(),
                number: String::new(),
                egg_groups: Vec::new(),
                member_indexes: w.member_indexes,
            })
            .collect(),
    )
}

fn criteria_from(v: &Value) -> Option<MotherCriteria> {
    let wire: CriteriaWire = read(v)?;
    Some(MotherCriteria {
        voices: wire.voices,
        bodies: wire.bodies,
        grades: wire.grades,
        target_mode: wire.target_mode,
        recommended_natures: wire.recommended_natures,
    })
}

/// 逐条血脉按 `memberIndexes` 顺序模拟 `is_qualified_mother`。
/// 遇到第一个尚无 `naturesOf` 回答的候选就返回 `{"requests": [gameId]}`；
/// 全部有回答（或不需要性格筛选）时返回达标血脉数。
fn evaluate_chains(
    groups: &[MotherGroup],
    owned: &[OwnedPet],
    criteria: &MotherCriteria,
    answers: Option<&[Vec<String>]>,
    only_mother: bool,
) -> Value {
    let mut precheck = criteria.clone();
    precheck.recommended_natures = false;
    let mut call = 0usize;
    let mut count = 0usize;
    'groups: for group in groups {
        for &index in &group.member_indexes {
            let Some(pet) = owned.get(index) else {
                continue;
            };
            if !mother_criteria::is_qualified_mother::<fn(u32) -> Vec<String>>(
                pet,
                &precheck,
                None,
                only_mother,
            ) {
                continue;
            }
            if !criteria.recommended_natures {
                count += 1;
                continue 'groups;
            }
            let Some(allowed) = answers.and_then(|a| a.get(call)) else {
                return json!({"requests": [pet.game_id]});
            };
            call += 1;
            if allowed.iter().any(|nature| nature == &pet.nature) {
                count += 1;
                continue 'groups;
            }
        }
    }
    json!(count)
}

pub(super) fn run(op: &str, args: &Value) -> Option<Value> {
    let result = || {
        Some(Some(match op {
            "parseToolboxBackup" => {
                let raw = &args[0];
                match backup::parse_toolbox_backup(raw) {
                    Err(message) => json!({"error": message}),
                    Ok(parsed) => {
                        let raw_accounts = raw["accounts"].as_array()?;
                        let sources: Vec<usize> = raw_accounts
                            .iter()
                            .enumerate()
                            .filter(|(_, account)| {
                                account.as_object().is_some_and(|o| {
                                    o.get("accountName")
                                        .and_then(Value::as_str)
                                        .is_some()
                                        && o.get("pets").and_then(Value::as_array).is_some()
                                })
                            })
                            .map(|(index, _)| index)
                            .collect();
                        debug_assert_eq!(sources.len(), parsed.accounts.len());
                        let pets: Vec<Vec<usize>> = sources
                            .iter()
                            .map(|&index| {
                                raw_accounts[index]["pets"]
                                    .as_array()
                                    .map(|items| {
                                        items
                                            .iter()
                                            .enumerate()
                                            .filter(|(_, pet)| {
                                                pet.as_object()
                                                    .and_then(|o| {
                                                        o.get("name").and_then(Value::as_str)
                                                    })
                                                    .is_some_and(|name| !name.is_empty())
                                            })
                                            .map(|(pet_index, _)| pet_index)
                                            .collect()
                                    })
                                    .unwrap_or_default()
                            })
                            .collect();
                        json!({"sources": sources, "pets": pets})
                    }
                }
            }
            "countQualifiedMotherChains" => {
                let groups = groups_from(&args[0])?;
                let owned = read::<Vec<OwnedPet>>(&args[1])?;
                let criteria = criteria_from(&args[2])?;
                let answers: Option<Vec<Vec<String>>> = if args[3].is_null() {
                    None
                } else {
                    Some(read(&args[3])?)
                };
                let only_mother = args[4].as_bool()?;
                evaluate_chains(&groups, &owned, &criteria, answers.as_deref(), only_mother)
            }
            "canPairWithSelection" => {
                let partners: HashMap<String, Vec<String>> = read(&args[0])?;
                let candidate = args[1].as_str()?;
                let chosen = read::<Vec<String>>(&args[2])?;
                json!(if chosen.len() != 1 {
                    true
                } else {
                    partners
                        .get(&chosen[0])
                        .is_some_and(|values| values.iter().any(|v| v == candidate))
                })
            }
            "activeNatureOverrides" => {
                let empty = serde_json::Map::new();
                let overrides = args[0].as_object().unwrap_or(&empty);
                let mut result = serde_json::Map::new();
                for (key, value) in overrides {
                    let mut kept = Vec::new();
                    if let Some(items) = value.as_array() {
                        for item in items {
                            if let Some(text) = item.as_str().filter(|s| !s.trim().is_empty()) {
                                if !kept.iter().any(|prev: &String| prev == text) {
                                    kept.push(text.to_string());
                                }
                            }
                        }
                    }
                    if !kept.is_empty() {
                        result.insert(key.clone(), json!(kept));
                    }
                }
                json!(result)
            }
            "centerDistance" => json!(geometry::position_distance(point(&args[0])?, point(&args[1])?)),
            "nestsOverlap" => {
                let a = point(&args[0])?;
                let b = point(&args[1])?;
                json!((a[0] - b[0]).abs() < geometry::NEST_SIZE as f64
                    && (a[1] - b[1]).abs() < geometry::NEST_SIZE as f64)
            }
            "nestsConnect" => {
                json!(geometry::position_distance(point(&args[0])?, point(&args[1])?)
                    <= geometry::PAIR_RANGE as f64)
            }
            "isGroupPassed" => {
                let covered = read::<usize>(&args[0]["covered"])?;
                let total = read::<usize>(&args[0]["total"])?;
                json!(stud_coverage::group_counts_passed(covered, total))
            }
            "cellStateFor" => {
                let pets = read::<Vec<OwnedPet>>(&args[0])?;
                let slot = read::<CoverageSlot>(&args[1])?;
                if let Some(answers) = args[2].as_array() {
                    let mut iter = answers.iter().filter_map(Value::as_bool);
                    let state = stud_coverage::cell_state_for_nature(
                        pets.iter(),
                        &slot.nature_name,
                        |_, _| iter.next().unwrap_or(false),
                    );
                    json!(state.as_str())
                } else {
                    let mut requests = Vec::new();
                    let state = stud_coverage::cell_state_for_nature(
                        pets.iter(),
                        &slot.nature_name,
                        |i, _| {
                            requests.push(i);
                            false
                        },
                    );
                    json!({"requests": requests, "state": state.as_str()})
                }
            }
            "ownerAccountFor" => {
                let pets = read::<Vec<OwnedPet>>(&args[0])?;
                let slot = read::<CoverageSlot>(&args[1])?;
                json!(stud_coverage::owner_account_for(&pets, &slot))
            }
            "buildCoverageIndex" => {
                let species = read::<Vec<Species>>(&args[0])?;
                let index = stud_coverage::build_coverage_index(&species);
                let groups: Vec<_> = species
                    .iter()
                    .map(|s| (s.game_id, index.groups_of(s.game_id).to_vec()))
                    .collect();
                let capable =
                    stud_coverage::male_capable_ids(species.iter().map(|s| (s.game_id, s.male_capable)));
                json!({"groups": groups, "capable": capable})
            }
            "matchedPetsOfCell" => {
                let owned = read::<Vec<OwnedPet>>(&args[0])?;
                let index: CoverageIndexWire = read(&args[1])?;
                let slot = read::<CoverageSlot>(&args[2])?;
                let mode = read::<TargetMode>(&args[3])?;
                let groups: std::collections::HashMap<u32, Vec<u32>> =
                    index.groups.into_iter().collect();
                json!(stud_coverage::matched_indices_of_cell(
                    &owned,
                    &groups,
                    slot.group_id,
                    slot.grade,
                    mode,
                ))
            }
            "studMatrixPickKey" => {
                let grade = read::<TargetGrade>(&args[0])?;
                let group_id = read::<u32>(&args[1])?;
                let nature = &args[2];
                let nature_id = nature["natureId"].as_i64().filter(|&id| id > 0);
                let nature_name = nature["natureName"].as_str()?;
                json!(stud_matrix::stud_matrix_pick_key(
                    grade,
                    group_id,
                    nature_id,
                    nature_name,
                ))
            }
            "studMatrixPetKey" => {
                let pet = read::<OwnedPet>(&args[0])?;
                let pet_index = read::<usize>(&args[1])?;
                json!(stud_matrix::stud_matrix_pet_key(&pet, pet_index))
            }
            "representativeOf" => {
                let cell = read::<StudMatrixCell>(&args[0])?;
                let picks: Option<std::collections::HashMap<String, String>> = if args[1].is_null() {
                    None
                } else {
                    Some(read(&args[1])?)
                };
                let grade = read::<TargetGrade>(&args[2])?;
                let picked = picks.as_ref().and_then(|picks| {
                    picks.get(&stud_matrix::stud_matrix_pick_key(
                        grade,
                        cell.group_id,
                        cell.nature_id,
                        &cell.nature_name,
                    ))
                });
                json!(stud_matrix::representative_index(
                    cell.candidates.iter().map(|p| p.key.as_str()),
                    picked.map(String::as_str),
                ))
            }
            _ => return Some(None),
        }))
    };
    result().unwrap_or_else(|| Some(json!({"unsupported": true})))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_projection_and_errors() {
        assert_eq!(
            run("parseToolboxBackup", &json!([{}])),
            Some(json!({"error": "这不是小布助手的备份文件（缺少 type 标记）"}))
        );
        let raw = json!({"type": "roco-toolbox-backup", "accounts": [null,
            {"accountName": "甲", "gameId": "12", "pets": [{"name": "A"}, null, {"name": ""}]}]});
        assert_eq!(
            run("parseToolboxBackup", &json!([raw])),
            Some(json!({"sources": [1], "pets": [[0]]}))
        );
    }

    #[test]
    fn callback_rounds_match_ts_reads() {
        let group = json!({"memberIndexes": [1, 0, 2]});
        let mother = json!({"gender": "母", "nature": "开朗", "gameId": 201, "medalBody": "大块头", "voiceDb": 100});
        let father = json!({"gender": "公", "nature": "固执", "gameId": 201, "medalBody": "大块头", "voiceDb": 100});
        let other = json!({"gender": "母", "nature": "开朗", "gameId": 202, "medalBody": "大块头", "voiceDb": 100});
        let criteria = json!({"bodies": ["大块头"], "voices": ["+100"], "recommendedNatures": true});
        assert_eq!(
            run("countQualifiedMotherChains", &json!([[group], [mother, father, other], criteria, null, true])),
            Some(json!({"requests": [201]}))
        );
        assert_eq!(
            run("countQualifiedMotherChains", &json!([[group], [mother, father, other], criteria, [["开朗"]], true])),
            Some(json!(1))
        );
        assert_eq!(
            run("countQualifiedMotherChains", &json!([[group], [mother, father, other], criteria, [["开朗"]], false])),
            Some(json!({"requests": [201]}))
        );
        assert_eq!(
            run("countQualifiedMotherChains", &json!([[group], [mother, father, other], criteria, [["开朗"], ["开朗"]], false])),
            Some(json!(1))
        );
    }

    #[test]
    fn geometry_coverage_and_matrix_shapes() {
        let origin = json!({"x": 0, "y": 0});
        assert_eq!(run("centerDistance", &json!([origin, {"x": 3, "y": 4}])), Some(json!(5.0)));
        assert_eq!(run("nestsOverlap", &json!([origin, {"x": 8, "y": 0}])), Some(json!(false)));
        assert_eq!(run("nestsConnect", &json!([origin, {"x": 8, "y": 15}])), Some(json!(true)));
        assert_eq!(run("isGroupPassed", &json!([{"covered": 0, "total": 0}])), Some(json!(false)));
        assert_eq!(run("studMatrixPickKey", &json!(["大婉", 2, {"natureId": 0, "natureName": "开朗"}])), Some(json!("大婉::2::开朗")));
        assert_eq!(run("studMatrixPetKey", &json!([{"account": "乙", "gameId": 201, "captureId": "id1"}, 5])), Some(json!("乙|id1")));
    }
}
