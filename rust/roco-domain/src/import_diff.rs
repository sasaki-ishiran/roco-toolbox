//! 导入差异分析（移植自 `src/domain/importDiff.ts`）。
//!
//! 纯规则：按账号身份（`accountKeyOf` 现算）对比"导入前 / 导入后"快照，
//! 用抓包唯一编号（缺失时退回内容指纹的多重集合）算出新增精灵，
//! 再把够格进看板分类的新增整理成种公 / 母本两组展示行。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::account_identity::account_key_of;
use crate::demand_criteria::AccountSnapshot;
use crate::eggs::is_breedable_group;
use crate::nest_pet::box_label;
use crate::pet_filters::{
    classify_grade, classify_mother, MotherClass, OwnedPet, PetGender, PetGrade, TargetMode,
    MOTHER_CLASS_ORDER,
};
use crate::species::{species_display_name, Species};

/// 单个账号这次新抓到的精灵。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AccountAddition {
    pub account_name: String,
    pub account_key: String,
    pub is_first_import: bool,
    pub added: Vec<OwnedPet>,
}

/// 一条"够格进看板分类"的新增记录，直接带着位置。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct QualifiedPetRow {
    /// 精灵名（有形态时带形态）。
    pub label: String,
    /// 盒子位置，如「盒子01 第3位」。
    #[serde(rename = "box")]
    #[serde(default)]
    pub box_: String,
    pub nature: String,
    pub voice_db: f64,
    pub gender: String,
    /// 仅种公：它能当种公的蛋组（双蛋组可能跨组）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_labels: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudGroup {
    pub stud_class: PetGrade,
    pub pets: Vec<QualifiedPetRow>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherGroupResult {
    pub mother_class: MotherClass,
    pub pets: Vec<QualifiedPetRow>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AccountImportResult {
    pub account_name: String,
    pub account_key: String,
    pub is_first_import: bool,
    pub studs: Vec<StudGroup>,
    pub mothers: Vec<MotherGroupResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportAnalysisInput {
    pub previous: Vec<AccountSnapshot>,
    pub imported: Vec<AccountSnapshot>,
    pub species: Vec<Species>,
    #[serde(default)]
    pub egg_group_names: HashMap<u32, String>,
    pub mode: TargetMode,
}

/// JS `String(number)` 对常见有限数的呈现（整数不带 `.0`，-0 归一为 "0"）。
fn js_number(value: f64) -> String {
    if value == 0.0 {
        return "0".to_string();
    }
    if value.is_nan() {
        return "NaN".to_string();
    }
    if value.is_infinite() {
        return if value > 0.0 { "Infinity" } else { "-Infinity" }.to_string();
    }
    format!("{}", value)
}

/// 内容指纹：老数据没有唯一编号时用来兜底配对。
fn fingerprint(pet: &OwnedPet) -> String {
    let weight = match pet.weight_percent {
        Some(value) => js_number(value),
        None => String::new(),
    };
    [
        pet.game_id.to_string(),
        pet.gender.as_str().to_string(),
        pet.nature.clone(),
        js_number(pet.voice_db),
        pet.medal_body.clone(),
        if pet.is_shiny {
            "1".to_string()
        } else {
            "0".to_string()
        },
        weight,
    ]
    .join("|")
}

/// 一只精灵的身份：优先抓包唯一编号，缺失时退回内容指纹。
pub fn pet_identity(pet: &OwnedPet) -> String {
    match pet.capture_id.as_deref().filter(|id| !id.is_empty()) {
        Some(capture_id) => format!("id:{capture_id}"),
        None => format!("fp:{}", fingerprint(pet)),
    }
}

/// 按账号对比"导入前 / 导入后"，算出这次新抓到的精灵。
pub fn compute_added_pets(
    previous: &[AccountSnapshot],
    imported: &[AccountSnapshot],
) -> Vec<AccountAddition> {
    added_pet_indices(previous, imported)
        .into_iter()
        .zip(imported)
        .map(
            |((account_key, is_first_import, indices), snapshot)| AccountAddition {
                account_key,
                is_first_import,
                account_name: snapshot.account_name.clone(),
                added: indices
                    .into_iter()
                    .map(|index| snapshot.pets[index].clone())
                    .collect(),
            },
        )
        .collect()
}

/// For fully identified snapshots the bridge borrows IDs from the parsed request,
/// avoiding per-pet struct deserialization and identity string allocations.
pub type CaptureSnapshot<'a> = (&'a str, i64, Vec<&'a str>);

pub fn added_capture_indices(
    previous: &[CaptureSnapshot<'_>],
    imported: &[CaptureSnapshot<'_>],
) -> Vec<(String, bool, Vec<usize>)> {
    let by_account: HashMap<_, _> = previous
        .iter()
        .map(|(name, uid, ids)| (account_key_of(name, *uid), ids))
        .collect();
    imported
        .iter()
        .map(|(name, uid, ids)| {
            let key = account_key_of(name, *uid);
            let Some(before) = by_account.get(&key) else {
                return (key, true, (0..ids.len()).collect());
            };
            let mut counts = HashMap::with_capacity(before.len());
            for &id in before.iter() {
                *counts.entry(id).or_insert(0usize) += 1;
            }
            let mut added = Vec::new();
            for (i, &id) in ids.iter().enumerate() {
                match counts.get_mut(id) {
                    Some(count) if *count > 0 => *count -= 1,
                    _ => added.push(i),
                }
            }
            (key, false, added)
        })
        .collect()
}

/// Index results let the host keep the original pet references and extra metadata.
pub fn added_pet_indices(
    previous: &[AccountSnapshot],
    imported: &[AccountSnapshot],
) -> Vec<(String, bool, Vec<usize>)> {
    let mut previous_by_account: HashMap<String, &AccountSnapshot> = HashMap::new();
    for snapshot in previous {
        previous_by_account.insert(
            account_key_of(&snapshot.account_name, snapshot.game_id),
            snapshot,
        );
    }

    imported
        .iter()
        .map(|snapshot| {
            let account_key = account_key_of(&snapshot.account_name, snapshot.game_id);
            let Some(before) = previous_by_account.get(&account_key) else {
                return (account_key, true, (0..snapshot.pets.len()).collect());
            };

            let use_fingerprint = !before.pets.iter().any(|pet| {
                pet.capture_id
                    .as_deref()
                    .map(|id| !id.is_empty())
                    .unwrap_or(false)
            }) || !snapshot.pets.iter().any(|pet| {
                pet.capture_id
                    .as_deref()
                    .map(|id| !id.is_empty())
                    .unwrap_or(false)
            });
            let key_of = |pet: &OwnedPet| -> String {
                if use_fingerprint {
                    format!("fp:{}", fingerprint(pet))
                } else {
                    pet_identity(pet)
                }
            };

            let mut remaining: HashMap<String, usize> = HashMap::new();
            for pet in &before.pets {
                *remaining.entry(key_of(pet)).or_insert(0) += 1;
            }

            let mut added = Vec::new();
            for (index, pet) in snapshot.pets.iter().enumerate() {
                let key = key_of(pet);
                let left = remaining.get(&key).copied().unwrap_or(0);
                if left > 0 {
                    remaining.insert(key, left - 1);
                } else {
                    added.push(index);
                }
            }

            (account_key, false, added)
        })
        .collect()
}

fn grade_of(class: MotherClass) -> Option<PetGrade> {
    match class {
        MotherClass::DaWan => Some(PetGrade::DaWan),
        MotherClass::XiaoWan => Some(PetGrade::XiaoWan),
        MotherClass::DaCu => Some(PetGrade::DaCu),
        MotherClass::XiaoCu => Some(PetGrade::XiaoCu),
        MotherClass::Other => None,
    }
}

/// 把"这次新增"过滤成符合看板分类的精灵（种公按当前模式档位、母本按 4 档；其余丢弃）。
pub fn analyze_import(input: &ImportAnalysisInput) -> Vec<AccountImportResult> {
    let ImportAnalysisInput {
        previous,
        imported,
        species,
        egg_group_names,
        mode,
    } = input;
    let mode = *mode;

    let mut species_by_game_id: HashMap<u32, &Species> = HashMap::new();
    let mut groups_by_game_id: HashMap<u32, Vec<i32>> = HashMap::new();
    for entry in species {
        species_by_game_id.insert(entry.game_id, entry);
        groups_by_game_id.insert(
            entry.game_id,
            entry
                .egg_groups
                .iter()
                .copied()
                .filter(|group| is_breedable_group(*group))
                .collect(),
        );
    }

    let label_of = |pet: &OwnedPet| -> String {
        species_display_name(species_by_game_id.get(&pet.game_id).copied(), &pet.name)
    };
    let stud_groups = |pet: &OwnedPet| -> Vec<i32> {
        if pet.gender != PetGender::Male || classify_grade(pet, mode).is_none() {
            return Vec::new();
        }
        groups_by_game_id
            .get(&pet.game_id)
            .cloned()
            .unwrap_or_default()
    };

    let mut name_count: HashMap<&str, usize> = HashMap::new();
    for snapshot in imported {
        *name_count
            .entry(snapshot.account_name.as_str())
            .or_insert(0) += 1;
    }
    let mut game_id_by_key: HashMap<String, i64> = HashMap::new();
    for snapshot in imported {
        game_id_by_key.insert(
            account_key_of(&snapshot.account_name, snapshot.game_id),
            snapshot.game_id,
        );
    }
    let display_name_of = |addition: &AccountAddition| -> String {
        if name_count
            .get(addition.account_name.as_str())
            .copied()
            .unwrap_or(0)
            <= 1
        {
            return addition.account_name.clone();
        }
        match game_id_by_key.get(&addition.account_key) {
            None => addition.account_name.clone(),
            Some(game_id) => format!("{}({})", addition.account_name, game_id),
        }
    };

    compute_added_pets(previous, imported)
        .iter()
        .map(|addition| {
            let mut stud_buckets: HashMap<PetGrade, Vec<QualifiedPetRow>> = HashMap::new();
            let mut mother_buckets: HashMap<MotherClass, Vec<QualifiedPetRow>> = HashMap::new();

            for pet in &addition.added {
                let groups = stud_groups(pet);
                if !groups.is_empty() {
                    let stud_class = classify_grade(pet, mode).expect("studGroups 已保证达标");
                    stud_buckets
                        .entry(stud_class)
                        .or_default()
                        .push(QualifiedPetRow {
                            label: label_of(pet),
                            box_: box_label(pet),
                            nature: pet.nature.clone(),
                            voice_db: pet.voice_db,
                            gender: "公".to_string(),
                            group_labels: Some(
                                groups
                                    .iter()
                                    .map(|group_id| {
                                        egg_group_names
                                            .get(&(*group_id as u32))
                                            .cloned()
                                            .unwrap_or_else(|| format!("蛋组{group_id}"))
                                    })
                                    .collect(),
                            ),
                        });
                }

                let mother_class = classify_mother(pet, mode);
                if let Some(class) = mother_class.filter(|class| *class != MotherClass::Other) {
                    mother_buckets
                        .entry(class)
                        .or_default()
                        .push(QualifiedPetRow {
                            label: label_of(pet),
                            box_: box_label(pet),
                            nature: pet.nature.clone(),
                            voice_db: pet.voice_db,
                            gender: "母".to_string(),
                            group_labels: None,
                        });
                }
            }

            let studs = MOTHER_CLASS_ORDER
                .iter()
                .filter_map(|class| grade_of(*class))
                .filter_map(|stud_class| {
                    stud_buckets.get(&stud_class).map(|pets| StudGroup {
                        stud_class,
                        pets: pets.clone(),
                    })
                })
                .collect();

            let mothers = MOTHER_CLASS_ORDER
                .iter()
                .filter(|class| **class != MotherClass::Other)
                .filter_map(|mother_class| {
                    mother_buckets
                        .get(mother_class)
                        .map(|pets| MotherGroupResult {
                            mother_class: *mother_class,
                            pets: pets.clone(),
                        })
                })
                .collect();

            AccountImportResult {
                account_key: addition.account_key.clone(),
                account_name: display_name_of(addition),
                is_first_import: addition.is_first_import,
                studs,
                mothers,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compact_ids_preserve_account_order_and_duplicate_counts() {
        let before = [
            ("first", 7, vec!["ignored"]),
            ("last", 7, vec!["a", "a", "c"]),
            ("n", 0, vec!["a"]),
        ];
        let after = [
            ("n", 0, vec!["a", "a"]),
            ("new", 8, vec!["q", "q"]),
            ("renamed", 7, vec!["a", "x", "c", "a", "a"]),
            ("renamed", 7, vec!["a", "a"]),
            ("empty", 9, vec![]),
        ];
        assert_eq!(
            added_capture_indices(&before, &after),
            vec![
                ("name:n".into(), false, vec![1]),
                ("uid:8".into(), true, vec![0, 1]),
                ("uid:7".into(), false, vec![1, 4]),
                ("uid:7".into(), false, vec![]),
                ("uid:9".into(), true, vec![]),
            ]
        );
    }


    fn pet(game_id: u32, name: &str, gender: PetGender) -> OwnedPet {
        OwnedPet {
            game_id,
            name: name.to_string(),
            gender,
            nature: "固执".to_string(),
            voice_db: 100.0,
            medal_body: "大块头".to_string(),
            weight_percent: Some(60.0),
            is_shiny: false,
            capture_id: None,
            box_group: Some("盒子01".to_string()),
            slot_order: Some(3),
            ..Default::default()
        }
    }

    fn snap(name: &str, uid: i64, pets: Vec<OwnedPet>) -> AccountSnapshot {
        AccountSnapshot {
            account_name: name.to_string(),
            game_id: uid,
            account_key: Some(format!("stale:{uid}")),
            pets,
        }
    }

    fn species(game_id: u32, name: &str, groups: Vec<i32>) -> Species {
        let mut entry: Species = serde_json::from_value(serde_json::json!({
            "gameId": game_id,
            "name": name,
        }))
        .unwrap();
        entry.egg_groups = groups;
        entry
    }

    #[test]
    fn identity_prefers_capture_id_and_falls_back_to_fingerprint() {
        let mut a = pet(5, "火神", PetGender::Female);
        assert_eq!(pet_identity(&a), "fp:5|母|固执|100|大块头|0|60");
        a.capture_id = Some("c1".to_string());
        assert_eq!(pet_identity(&a), "id:c1");
        a.capture_id = Some(String::new());
        assert_eq!(pet_identity(&a), "fp:5|母|固执|100|大块头|0|60");
        a.weight_percent = None;
        a.is_shiny = true;
        assert_eq!(pet_identity(&a), "fp:5|母|固执|100|大块头|1|");
    }

    #[test]
    fn first_import_keeps_every_pet_and_uses_computed_account_key() {
        let imported = vec![snap("小明", 7, vec![pet(1, "甲", PetGender::Male)])];
        let added = compute_added_pets(&[], &imported);
        assert_eq!(added.len(), 1);
        assert!(added[0].is_first_import);
        assert_eq!(added[0].account_key, "uid:7");
        assert_eq!(added[0].added.len(), 1);
        let nameless = vec![snap("无名", 0, vec![pet(1, "甲", PetGender::Male)])];
        assert_eq!(
            compute_added_pets(&[], &nameless)[0].account_key,
            "name:无名"
        );
    }

    #[test]
    fn rename_keeps_same_uid_and_duplicate_names_stay_separate() {
        let previous = vec![snap("旧名", 7, vec![pet(1, "甲", PetGender::Male)])];
        let imported = vec![
            snap("新名", 7, vec![pet(1, "甲", PetGender::Male)]),
            snap("同名", 8, vec![pet(2, "乙", PetGender::Female)]),
            snap("同名", 9, vec![pet(2, "乙", PetGender::Female)]),
        ];
        let added = compute_added_pets(&previous, &imported);
        assert!(!added[0].is_first_import);
        assert!(added[0].added.is_empty());
        assert!(added[1].is_first_import);
        assert_eq!(added[1].account_key, "uid:8");
        assert_eq!(added[2].account_key, "uid:9");
        assert_eq!(added[1].added.len(), 1);
    }

    #[test]
    fn multiset_matching_counts_duplicates_and_released_pets_are_not_added() {
        let before_pet = pet(1, "甲", PetGender::Male);
        let previous = vec![snap("A", 1, vec![before_pet.clone(), before_pet.clone()])];
        let mut extra = before_pet.clone();
        extra.capture_id = Some("same".to_string());
        let imported = vec![snap(
            "A",
            1,
            vec![
                before_pet.clone(),
                before_pet.clone(),
                before_pet.clone(),
                extra,
            ],
        )];
        let added = compute_added_pets(&previous, &imported);
        assert!(!added[0].is_first_import);
        assert_eq!(added[0].added.len(), 2);
        // 放生掉一只只会从新数据里消失，不算新增
        let fewer = vec![snap("A", 1, vec![before_pet.clone()])];
        assert!(compute_added_pets(&previous, &fewer)[0].added.is_empty());
    }

    #[test]
    fn any_side_without_capture_ids_falls_back_to_fingerprint_on_both_sides() {
        let mut old_pet = pet(1, "甲", PetGender::Male);
        old_pet.capture_id = None;
        let mut new_pet = old_pet.clone();
        new_pet.capture_id = Some("new-id".to_string());
        let added = compute_added_pets(
            &[snap("A", 1, vec![old_pet.clone()])],
            &[snap("A", 1, vec![new_pet.clone()])],
        );
        assert!(added[0].added.is_empty());

        let mut renamed = new_pet.clone();
        renamed.nature = "胆小".to_string();
        let added = compute_added_pets(
            &[snap("A", 1, vec![old_pet])],
            &[snap("A", 1, vec![new_pet, renamed])],
        );
        assert_eq!(added[0].added.len(), 1);
        assert_eq!(added[0].added[0].nature, "胆小");
    }

    #[test]
    fn capture_id_mode_pairs_by_id_not_content() {
        let mut before = pet(1, "甲", PetGender::Male);
        before.capture_id = Some("c1".to_string());
        let mut imported_pet = before.clone();
        imported_pet.nature = "胆小".to_string();
        let added = compute_added_pets(
            &[snap("A", 1, vec![before])],
            &[snap("A", 1, vec![imported_pet])],
        );
        assert!(added[0].added.is_empty());
    }

    fn analysis_fixture() -> ImportAnalysisInput {
        let mut stud = pet(10, "原始名", PetGender::Male);
        stud.voice_db = 96.0;
        stud.medal_body = "大块头".to_string();
        stud.capture_id = Some("m1".to_string());
        let female = {
            let mut p = pet(20, "母本名", PetGender::Female);
            p.capture_id = Some("f1".to_string());
            p.box_group = Some("盒子02".to_string());
            p.slot_order = None;
            p
        };
        let mut ordinary = pet(10, "普通", PetGender::Male);
        ordinary.capture_id = Some("m2".to_string());
        ordinary.voice_db = 10.0;
        ordinary.medal_body = String::new();
        ordinary.box_group = None;
        ordinary.weight_percent = None;
        let unknown = pet(30, "神秘", PetGender::Unknown);

        let imported = vec![
            snap("小红", 2, vec![stud, female, ordinary, unknown]),
            snap("小红", 3, vec![pet(10, "二号", PetGender::Male)]),
        ];
        let species = vec![
            species(10, "火神", vec![1, 2, 15, 99]),
            species(20, "水灵", vec![2]),
            species(30, "未知种", vec![1]),
        ];
        let egg_group_names: HashMap<u32, String> =
            [(1u32, "怪兽".to_string()), (2u32, " Flying ".to_string())]
                .into_iter()
                .collect();
        ImportAnalysisInput {
            previous: Vec::new(),
            imported,
            species,
            egg_group_names,
            mode: TargetMode::Single,
        }
    }

    #[test]
    fn analyze_import_buckets_studs_mothers_and_display_names() {
        let input = analysis_fixture();
        let results = analyze_import(&input);
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].account_name, "小红(2)");
        assert_eq!(results[1].account_name, "小红(3)");
        assert_eq!(results[0].account_key, "uid:2");
        assert!(results[0].is_first_import);

        let studs = &results[0].studs;
        assert_eq!(studs.len(), 1);
        assert_eq!(studs[0].stud_class, PetGrade::DaWan);
        assert_eq!(studs[0].pets.len(), 1);
        let row = &studs[0].pets[0];
        assert_eq!(row.label, "火神");
        assert_eq!(row.box_, "盒子01 第3位");
        assert_eq!(row.nature, "固执");
        assert_eq!(row.voice_db, 96.0);
        assert_eq!(row.gender, "公");
        // 蛋组 1 不是可繁育蛋组（2~15），99 越界：只剩 2 与 15；2 有名字，15 退回「蛋组15」。
        assert_eq!(
            row.group_labels.as_deref(),
            Some(&[" Flying ".to_string(), "蛋组15".to_string()][..])
        );

        let mothers = &results[0].mothers;
        assert_eq!(mothers.len(), 1);
        assert_eq!(mothers[0].mother_class, MotherClass::DaWan);
        assert_eq!(mothers[0].pets.len(), 1);
        let mrow = &mothers[0].pets[0];
        assert_eq!(mrow.gender, "母");
        assert_eq!(mrow.box_, "盒子02");
        assert_eq!(mrow.group_labels, None);
        // 不足档的普通个体两条桶都不进
        let added = &compute_added_pets(&input.previous, &input.imported)[0].added;
        assert_eq!(added.len(), 4);
    }

    #[test]
    fn unknown_group_falls_back_to_id_label_and_other_mother_is_excluded() {
        let mut input = analysis_fixture();
        input.egg_group_names.clear();
        input.imported = vec![snap(
            "A",
            1,
            vec![{
                let mut p = pet(10, "火神", PetGender::Male);
                p.capture_id = Some("x".to_string());
                p.voice_db = 96.0;
                p
            }],
        )];
        let results = analyze_import(&input);
        let row = &results[0].studs[0].pets[0];
        assert_eq!(
            row.group_labels.as_deref(),
            Some(&["蛋组2".to_string(), "蛋组15".to_string()][..])
        );

        let mut female = pet(20, "水灵", PetGender::Female);
        female.voice_db = 10.0;
        female.medal_body = String::new();
        female.weight_percent = None;
        female.height_percent = None;
        female.capture_id = Some("f".to_string());
        input.imported = vec![snap("A", 1, vec![female])];
        let results = analyze_import(&input);
        assert!(results[0].studs.is_empty());
        // 母本无体型、低嗓音 → 「其他」/无档：其他一律不进看板分组
        assert!(results[0].mothers.is_empty());
    }

    #[test]
    fn second_import_only_reports_new_pets() {
        let mut input = analysis_fixture();
        let owned: Vec<OwnedPet> = input.imported[0].pets[..3].to_vec();
        input.previous = vec![snap("小红", 2, owned)];
        let next = input.imported[0].clone();
        input.imported = vec![next];
        let results = analyze_import(&input);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].account_name, "小红");
        assert!(!results[0].is_first_import);
        assert!(results[0].studs.is_empty());
        assert!(results[0].mothers.is_empty());
    }
}
