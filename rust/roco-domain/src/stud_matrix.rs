//! 种公阵列：蛋组（行）× 目标性格（列）× 档位（tab）（对应 `src/domain/studMatrix.ts`）。
//!
//! 列不是固定八大性格，而是「当前档位下，所有选中蛋组的目标性格并集」；
//! 某组没把这个性格列为目标时，格子 `targeted = false`（界面显示淡灰「—」），不会算缺种公。
//! 覆盖判定复用 `studTargets::describe_stud_targets` 与 `petFilters::matches_target_grade`。

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::pet_filters::{OwnedPet, TargetGrade, TargetMode};
use crate::species::{species_display_name, Species};
use crate::stud_coverage::CoverageSlot;
use crate::stud_targets::{describe_stud_targets, DescribeStudTargetsInput};

/// 矩阵的一列如何归并（六类 / 表情时使用）；非聚合模式不传。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NatureColumnGroup {
    pub label: String,
    pub natures: Vec<String>,
}

/// 阵列里的一只种公（已经按展示优先级排好序）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudMatrixPet {
    /// 本机 override 用的稳定键（账号 + 抓包 id；没有 captureId 时退回序号）。
    pub key: String,
    pub pet_index: usize,
    pub game_id: u32,
    pub name: String,
    pub account: String,
    pub nature: String,
    pub grade: TargetGrade,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weight_percent: Option<f64>,
    pub voice_db: f64,
    pub medal_body: String,
    pub is_shiny: bool,
    pub is_colorful: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudMatrixCell {
    pub group_id: u32,
    /// 目标槽位里的性格 id；旧数据可能没有，此时代表记忆退回用名字。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nature_id: Option<i64>,
    pub nature_name: String,
    /// 该蛋组是否把这一列性格列为目标（false = 淡灰「—」，不参与统计）。
    pub targeted: bool,
    pub candidates: Vec<StudMatrixPet>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudMatrixRow {
    pub group_id: u32,
    pub group_label: String,
    pub cells: Vec<StudMatrixCell>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudMatrix {
    pub grade: TargetGrade,
    /// 列：当前档位下所有目标性格的并集（出现次数多的在前）。
    pub natures: Vec<String>,
    pub rows: Vec<StudMatrixRow>,
}

/// `build_stud_matrix` 的输入；`species_by_game_id` 与 TS 一样单独传入（避免重复建索引）。
#[derive(Debug, Clone, Copy)]
pub struct BuildStudMatrixInput<'a> {
    pub slots: &'a [CoverageSlot],
    pub owned: &'a [OwnedPet],
    pub species: &'a [Species],
    pub species_by_game_id: &'a HashMap<u32, Species>,
    pub egg_group_names: &'a HashMap<u32, String>,
    pub mode: TargetMode,
    /// 当前 tab 的档位。
    pub grade: TargetGrade,
    /// 「六大类 / 表情」等聚合列；不传时一性格一列。
    pub nature_groups: Option<&'a [NatureColumnGroup]>,
}

/// 代表选择的键：档位、蛋组、性格三者定位一格。
///
/// 有 `natureId`（> 0）时优先用它（与 `slotKeyOf` 一致），改名后本机记忆仍然有效；
/// 旧数据没有 id 时才退回名字。
pub fn stud_matrix_pick_key(
    grade: TargetGrade,
    group_id: u32,
    nature_id: Option<i64>,
    nature_name: &str,
) -> String {
    let key = match nature_id {
        Some(id) if id > 0 => id.to_string(),
        _ => nature_name.to_string(),
    };
    format!("{}::{}::{}", grade.as_str(), group_id, key)
}

/// 一只种公的稳定键：优先抓包 id，避免重新导入后序号变化。
pub fn stud_matrix_pet_key(pet: &OwnedPet, pet_index: usize) -> String {
    match pet.capture_id.as_deref().filter(|id| !id.is_empty()) {
        Some(capture_id) => format!("{}|{}", pet.account, capture_id),
        None => format!("{}|{}|{}", pet.account, pet.game_id, pet_index),
    }
}

/// 全局出现的目标性格（出现次数多的在前，同次数保持首次出现顺序）。
fn union_natures(slots: &[CoverageSlot]) -> Vec<String> {
    let mut count: HashMap<&str, usize> = HashMap::new();
    let mut order: Vec<&str> = Vec::new();
    for slot in slots {
        let name = slot.nature_name.as_str();
        if !count.contains_key(name) {
            order.push(name);
        }
        *count.entry(name).or_insert(0) += 1;
    }
    // Rust 的 slice::sort_by 是稳定排序，同次数保持 order 里的首次出现顺序。
    order.sort_by(|a, b| count[b].cmp(&count[a]));
    order.into_iter().map(str::to_string).collect()
}

fn desc_f64(a: f64, b: f64) -> Ordering {
    b.partial_cmp(&a).unwrap_or(Ordering::Equal)
}

/// 候选排序：体重更满 → 声音更极端（|dB| 更大）→ 账号 → 名字。
///
/// 账号/名字的 `localeCompare('zh-CN')` 在无 ICU 的纯 Rust 内核里以 Unicode 码点顺序近似；
/// 仅在体重与声音完全相同的并列时才参与决定先后。
fn compare_candidates(a: &StudMatrixPet, b: &StudMatrixPet) -> Ordering {
    let weight = desc_f64(
        a.weight_percent.unwrap_or(-1.0),
        b.weight_percent.unwrap_or(-1.0),
    );
    if weight != Ordering::Equal {
        return weight;
    }
    let voice = desc_f64(a.voice_db.abs(), b.voice_db.abs());
    if voice != Ordering::Equal {
        return voice;
    }
    a.account.cmp(&b.account).then_with(|| a.name.cmp(&b.name))
}

/// 构建种公阵列。
pub fn build_stud_matrix(input: BuildStudMatrixInput<'_>) -> StudMatrix {
    let mut matrix = build_stud_matrix_in_hit_order(input);
    for row in &mut matrix.rows {
        for cell in &mut row.cells {
            cell.candidates.sort_by(compare_candidates);
        }
    }
    matrix
}

/// Preserve stable hit order for hosts with their own locale-aware comparator.
pub fn build_stud_matrix_in_hit_order(input: BuildStudMatrixInput<'_>) -> StudMatrix {
    let BuildStudMatrixInput {
        slots,
        owned,
        species,
        species_by_game_id,
        egg_group_names,
        mode,
        grade,
        nature_groups,
    } = input;

    let grade_slots: Vec<CoverageSlot> = slots
        .iter()
        .filter(|slot| slot.grade == grade)
        .cloned()
        .collect();
    let raw_natures = union_natures(&grade_slots);
    // 聚合列只保留「当前档位下确有目标槽位落入该组」的分组，顺序跟分组定义一致。
    let groups: Option<Vec<&NatureColumnGroup>> = match nature_groups {
        Some(list) if !list.is_empty() => Some(
            list.iter()
                .filter(|group| {
                    group
                        .natures
                        .iter()
                        .any(|name| raw_natures.iter().any(|raw| raw == name))
                })
                .collect(),
        ),
        _ => None,
    };
    let natures: Vec<String> = match &groups {
        Some(list) => list.iter().map(|group| group.label.clone()).collect(),
        None => raw_natures,
    };
    let mut column_of_nature: HashMap<String, String> = HashMap::new();
    if let Some(list) = &groups {
        for group in list {
            for name in &group.natures {
                column_of_nature
                    .entry(name.clone())
                    .or_insert_with(|| group.label.clone());
            }
        }
    }
    let column_of = |nature_name: &str| -> Option<String> {
        if groups.is_some() {
            column_of_nature.get(nature_name).cloned()
        } else {
            Some(nature_name.to_string())
        }
    };

    let mut row_order: Vec<u32> = Vec::new();
    let mut targeted: HashSet<String> = HashSet::new();
    let mut nature_ids: HashMap<String, i64> = HashMap::new();
    for slot in &grade_slots {
        if !row_order.contains(&slot.group_id) {
            row_order.push(slot.group_id);
        }
        let Some(column) = column_of(&slot.nature_name).filter(|s| !s.is_empty()) else {
            continue;
        };
        targeted.insert(format!("{}::{}", slot.group_id, column));
        if slot.nature_id > 0 && !nature_ids.contains_key(&slot.nature_name) {
            nature_ids.insert(slot.nature_name.clone(), slot.nature_id);
        }
    }

    let hits = describe_stud_targets(DescribeStudTargetsInput {
        owned,
        species,
        slots: &grade_slots,
        egg_group_names,
        mode,
    });
    let mut by_cell: HashMap<String, Vec<StudMatrixPet>> = HashMap::new();
    for hit in &hits {
        if hit.grade != Some(grade) {
            continue;
        }
        let Some(pet) = owned.get(hit.pet_index) else {
            continue;
        };
        for target in &hit.targets {
            if target.grade != grade {
                continue;
            }
            let Some(column) = column_of(&target.nature_name).filter(|s| !s.is_empty()) else {
                continue;
            };
            let key = format!("{}::{}", target.group_id, column);
            let list = by_cell.entry(key).or_default();
            // 同一只种公只能属于一个性格，但同格内仍去重，防止自定义性格重复槽位重复计数。
            if list.iter().any(|item| item.pet_index == hit.pet_index) {
                continue;
            }
            list.push(StudMatrixPet {
                key: stud_matrix_pet_key(pet, hit.pet_index),
                pet_index: hit.pet_index,
                game_id: pet.game_id,
                name: species_display_name(species_by_game_id.get(&pet.game_id), &pet.name),
                account: pet.account.clone(),
                nature: pet.nature.clone(),
                grade,
                weight_percent: pet.weight_percent,
                voice_db: pet.voice_db,
                medal_body: pet.medal_body.clone(),
                is_shiny: pet.is_shiny,
                is_colorful: pet.is_colorful.unwrap_or(false),
            });
        }
    }

    let rows: Vec<StudMatrixRow> = row_order
        .into_iter()
        .map(|group_id| {
            let group_label = egg_group_names
                .get(&group_id)
                .cloned()
                .unwrap_or_else(|| format!("蛋组{}", group_id));
            let cells = natures
                .iter()
                .map(|nature_name| {
                    let key = format!("{}::{}", group_id, nature_name);
                    StudMatrixCell {
                        group_id,
                        nature_id: if groups.is_some() {
                            None
                        } else {
                            nature_ids.get(nature_name).copied()
                        },
                        nature_name: nature_name.clone(),
                        targeted: targeted.contains(&key),
                        candidates: by_cell.get(&key).cloned().unwrap_or_default(),
                    }
                })
                .collect();
            StudMatrixRow {
                group_id,
                group_label,
                cells,
            }
        })
        .collect();

    StudMatrix {
        grade,
        natures,
        rows,
    }
}

/// 阵列一格实际展示的那只：本机记住的代表还在候选里就用它，否则自动取排序第一只。
pub fn representative_of<'a>(
    cell: &'a StudMatrixCell,
    picks: Option<&HashMap<String, String>>,
    grade: TargetGrade,
) -> Option<&'a StudMatrixPet> {
    let picked_key = picks
        .and_then(|picks| {
            picks.get(&stud_matrix_pick_key(
                grade,
                cell.group_id,
                cell.nature_id,
                &cell.nature_name,
            ))
        })
        .map(String::as_str);
    representative_index(cell.candidates.iter().map(|p| p.key.as_str()), picked_key)
        .map(|index| &cell.candidates[index])
}

pub fn representative_index<'a>(
    mut keys: impl ExactSizeIterator<Item = &'a str>,
    picked: Option<&str>,
) -> Option<usize> {
    if keys.len() == 0 {
        return None;
    }
    picked.filter(|key| !key.is_empty())
        .and_then(|key| keys.position(|candidate| candidate == key))
        .or(Some(0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::{parse_target_grade, PetGender};

    fn grade(value: &str) -> TargetGrade {
        parse_target_grade(value).unwrap()
    }

    fn species_fixture() -> Vec<Species> {
        vec![
            Species {
                key: "a".into(),
                game_id: 101,
                name: "单组兽".into(),
                number: "001".into(),
                egg_groups: vec![2],
                ..Default::default()
            },
            Species {
                key: "b".into(),
                game_id: 102,
                name: "双组兽".into(),
                number: "002".into(),
                egg_groups: vec![2, 6],
                ..Default::default()
            },
        ]
    }

    fn names() -> HashMap<u32, String> {
        HashMap::from([(2, "巨灵组".to_string()), (6, "动物组".to_string())])
    }

    fn pet(game_id: u32, nature: &str) -> OwnedPet {
        OwnedPet {
            game_id,
            name: "x".into(),
            gender: PetGender::Male,
            nature: nature.into(),
            voice_db: 100.0,
            medal_body: "大块头".into(),
            is_shiny: false,
            account: "甲".into(),
            ..Default::default()
        }
    }

    fn slot(group_id: u32, nature: &str, grade_value: &str) -> CoverageSlot {
        CoverageSlot {
            group_id,
            nature_id: 0,
            nature_name: nature.into(),
            grade: grade(grade_value),
        }
    }

    fn build(
        slots: &[CoverageSlot],
        owned: &[OwnedPet],
        grade_value: &str,
        nature_groups: Option<&[NatureColumnGroup]>,
    ) -> StudMatrix {
        build_mode(
            slots,
            owned,
            grade_value,
            TargetMode::Perfect,
            nature_groups,
        )
    }

    fn build_mode(
        slots: &[CoverageSlot],
        owned: &[OwnedPet],
        grade_value: &str,
        mode: TargetMode,
        nature_groups: Option<&[NatureColumnGroup]>,
    ) -> StudMatrix {
        let species = species_fixture();
        let by_id: HashMap<u32, Species> = species
            .iter()
            .map(|entry| (entry.game_id, entry.clone()))
            .collect();
        let names = names();
        build_stud_matrix(BuildStudMatrixInput {
            slots,
            owned,
            species: &species,
            species_by_game_id: &by_id,
            egg_group_names: &names,
            mode,
            grade: grade(grade_value),
            nature_groups,
        })
    }

    fn default_slots() -> Vec<CoverageSlot> {
        vec![
            slot(2, "固执", "大婉"),
            slot(2, "开朗", "大婉"),
            slot(6, "固执", "大婉"),
        ]
    }

    #[test]
    fn columns_are_union_of_target_natures_sorted_by_count() {
        let matrix = build(&default_slots(), &[pet(101, "固执")], "大婉", None);
        assert_eq!(matrix.natures, vec!["固执", "开朗"]);
        assert_eq!(
            matrix
                .rows
                .iter()
                .map(|r| r.group_label.as_str())
                .collect::<Vec<_>>(),
            vec!["巨灵组", "动物组"]
        );
        assert_eq!(matrix.grade, grade("大婉"));
    }

    #[test]
    fn untargeted_cell_is_gray_and_has_no_candidates() {
        let matrix = build(&default_slots(), &[pet(101, "固执")], "大婉", None);
        let animal = matrix.rows.iter().find(|r| r.group_id == 6).unwrap();
        let open = animal
            .cells
            .iter()
            .find(|c| c.nature_name == "开朗")
            .unwrap();
        assert!(!open.targeted);
        assert!(open.candidates.is_empty());
    }

    #[test]
    fn candidates_sorted_by_weight_then_voice_and_dual_group_recorded_twice() {
        let mut a = pet(102, "固执");
        a.account = "甲".into();
        a.weight_percent = Some(80.0);
        let mut b = pet(101, "固执");
        b.account = "乙".into();
        b.weight_percent = Some(99.0);
        let matrix = build(&default_slots(), &[a, b], "大婉", None);
        let giant = matrix.rows.iter().find(|r| r.group_id == 2).unwrap();
        let cell = giant
            .cells
            .iter()
            .find(|c| c.nature_name == "固执")
            .unwrap();
        assert_eq!(
            cell.candidates
                .iter()
                .map(|p| p.account.as_str())
                .collect::<Vec<_>>(),
            vec!["乙", "甲"]
        );
        // 甲（双组兽）在动物组同性格里也出现，且 key 没 captureId 时退回序号。
        let animal = matrix.rows.iter().find(|r| r.group_id == 6).unwrap();
        let cell = animal
            .cells
            .iter()
            .find(|c| c.nature_name == "固执")
            .unwrap();
        assert_eq!(cell.candidates.len(), 1);
        assert_eq!(cell.candidates[0].pet_index, 0);
        assert_eq!(cell.candidates[0].key, "甲|102|0");

        // 声音更极端的排前面；体重缺省按 -1 排最后（双牌模式下 96/99.5 都过阈值）。
        let mut quiet = pet(101, "固执");
        quiet.account = "丙".into();
        quiet.weight_percent = Some(90.0);
        quiet.voice_db = 96.0;
        let mut loud = pet(101, "固执");
        loud.account = "丁".into();
        loud.weight_percent = Some(90.0);
        loud.voice_db = 99.5;
        let mut no_weight = pet(101, "固执");
        no_weight.account = "戊".into();
        no_weight.voice_db = 100.0;
        let matrix = build_mode(
            &default_slots(),
            &[quiet, loud, no_weight],
            "大婉",
            TargetMode::Medal,
            None,
        );
        let cell = &matrix.rows[0]
            .cells
            .iter()
            .find(|c| c.nature_name == "固执")
            .unwrap();
        assert_eq!(
            cell.candidates
                .iter()
                .map(|p| p.account.as_str())
                .collect::<Vec<_>>(),
            vec!["丁", "丙", "戊"]
        );
    }

    #[test]
    fn pick_key_prefers_positive_nature_id_and_falls_back_to_name() {
        let slots = vec![CoverageSlot {
            group_id: 2,
            nature_id: 11,
            nature_name: "固执".into(),
            grade: grade("大婉"),
        }];
        let matrix = build(&slots, &[pet(101, "固执")], "大婉", None);
        let cell = &matrix.rows[0].cells[0];
        assert_eq!(cell.nature_id, Some(11));
        assert_eq!(
            stud_matrix_pick_key(grade("大婉"), 2, cell.nature_id, &cell.nature_name),
            "大婉::2::11"
        );
        // 旧数据 natureId=0 -> 用名字；负数也按名字。
        assert_eq!(
            stud_matrix_pick_key(grade("大婉"), 2, None, "固执"),
            "大婉::2::固执"
        );
        assert_eq!(
            stud_matrix_pick_key(grade("小婉"), 6, Some(0), "开朗"),
            "小婉::6::开朗"
        );
        assert_eq!(
            stud_matrix_pick_key(grade("大婉"), 2, Some(-1), "固执"),
            "大婉::2::固执"
        );
    }

    #[test]
    fn only_current_grade_slots_are_counted() {
        let slots = vec![slot(2, "固执", "大婉"), slot(2, "开朗", "小婉")];
        let matrix = build(&slots, &[pet(101, "固执")], "大婉", None);
        assert_eq!(matrix.natures, vec!["固执"]);
        assert_eq!(matrix.rows[0].cells.len(), 1);
        let matrix = build(&slots, &[pet(101, "固执")], "小婉", None);
        assert_eq!(matrix.natures, vec!["开朗"]);
        assert_eq!(matrix.rows[0].cells[0].candidates, vec![]);
    }

    #[test]
    fn representative_prefers_remembered_candidate_then_first() {
        let mut a = pet(101, "固执");
        a.account = "甲".into();
        a.weight_percent = Some(99.0);
        a.capture_id = Some("c1".into());
        let mut b = pet(101, "固执");
        b.account = "乙".into();
        b.weight_percent = Some(80.0);
        b.capture_id = Some("c2".into());
        let matrix = build(&default_slots(), &[a, b], "大婉", None);
        let cell = matrix.rows[0]
            .cells
            .iter()
            .find(|c| c.nature_name == "固执")
            .unwrap();
        let auto = representative_of(cell, None, grade("大婉")).unwrap();
        assert_eq!(auto.account, "甲");
        assert_eq!(auto.key, "甲|c1");

        let pick_key = stud_matrix_pick_key(grade("大婉"), 2, cell.nature_id, &cell.nature_name);
        let picks = HashMap::from([(pick_key.clone(), "乙|c2".to_string())]);
        let picked = representative_of(cell, Some(&picks), grade("大婉")).unwrap();
        assert_eq!(picked.account, "乙");

        let missing = HashMap::from([(pick_key, "不存在".to_string())]);
        let fallback = representative_of(cell, Some(&missing), grade("大婉")).unwrap();
        assert_eq!(fallback.account, "甲");

        let empty_cell = StudMatrixCell {
            group_id: 9,
            nature_id: None,
            nature_name: "开朗".into(),
            targeted: false,
            candidates: vec![],
        };
        assert_eq!(representative_of(&empty_cell, None, grade("大婉")), None);
    }

    #[test]
    fn pet_key_prefers_non_empty_capture_id() {
        let mut pet = pet(101, "固执");
        pet.account = "甲".into();
        assert_eq!(stud_matrix_pet_key(&pet, 7), "甲|101|7");
        pet.capture_id = Some("cap-9".into());
        assert_eq!(stud_matrix_pet_key(&pet, 7), "甲|cap-9");
        pet.capture_id = Some("".into());
        assert_eq!(stud_matrix_pet_key(&pet, 7), "甲|101|7");
    }

    #[test]
    fn nature_groups_merge_columns_and_drop_unused_groups() {
        let groups = vec![
            NatureColumnGroup {
                label: "物理组".into(),
                natures: vec!["固执".into(), "开朗".into()],
            },
            NatureColumnGroup {
                label: "特攻组".into(),
                natures: vec!["胆小".into()],
            },
            NatureColumnGroup {
                label: "未用组".into(),
                natures: vec!["温和".into()],
            },
        ];
        let slots = vec![
            slot(2, "固执", "大婉"),
            slot(2, "开朗", "大婉"),
            slot(6, "胆小", "大婉"),
            slot(6, "开朗", "大婉"),
        ];
        let owned = vec![pet(101, "固执"), pet(102, "开朗")];
        let matrix = build(&slots, &owned, "大婉", Some(&groups));
        assert_eq!(matrix.natures, vec!["物理组", "特攻组"]);
        assert_eq!(matrix.grade, grade("大婉"));
        // 巨灵组行：物理组列同时收固执与开朗两只；特攻组列为 false（巨灵组没有胆小目标）。
        let giant = matrix.rows.iter().find(|r| r.group_id == 2).unwrap();
        let physical = &giant.cells[0];
        assert_eq!(physical.nature_name, "物理组");
        assert!(physical.targeted);
        assert_eq!(physical.nature_id, None);
        assert_eq!(physical.candidates.len(), 2);
        // 101 单组兽只覆盖巨灵组；102 双组兽覆盖巨灵组 + 动物组，所以物理列应含 102 但动物组不把开朗列为目标。
        let special = &giant.cells[1];
        assert_eq!(special.nature_name, "特攻组");
        assert!(!special.targeted);
        assert!(special.candidates.is_empty());
        let animal = matrix.rows.iter().find(|r| r.group_id == 6).unwrap();
        let physical = &animal.cells[0];
        assert_eq!(physical.candidates.len(), 1);
        assert_eq!(physical.candidates[0].game_id, 102);
        let special = &animal.cells[1];
        assert!(special.targeted);
        assert!(special.candidates.is_empty()); // 102 性格开朗，不是胆小；且 102 不覆盖特攻列
        assert_eq!(special.nature_id, None);
        // 聚合模式下 natureId 始终不输出，即使槽位带 id。
        let mut with_id = slots.clone();
        with_id[0].nature_id = 11;
        let matrix = build(&with_id, &owned, "大婉", Some(&groups));
        assert!(matrix
            .rows
            .iter()
            .flat_map(|r| &r.cells)
            .all(|c| c.nature_id.is_none()));
    }

    #[test]
    fn unknown_species_and_missing_group_name_are_tolerated() {
        let slots = vec![slot(2, "固执", "大婉"), slot(6, "固执", "大婉")];
        let species = vec![];
        let by_id: HashMap<u32, Species> = HashMap::new();
        let mut group = pet(101, "固执");
        group.weight_percent = Some(50.0);
        // 没有 species：describeStudTargets 找不到蛋组 → 所有格无候选。
        let matrix = build_stud_matrix(BuildStudMatrixInput {
            slots: &slots,
            owned: std::slice::from_ref(&group),
            species: &species,
            species_by_game_id: &by_id,
            egg_group_names: &HashMap::new(),
            mode: TargetMode::Perfect,
            grade: grade("大婉"),
            nature_groups: None,
        });
        assert_eq!(
            matrix
                .rows
                .iter()
                .map(|r| r.group_label.as_str())
                .collect::<Vec<_>>(),
            vec!["蛋组2", "蛋组6"]
        );
        assert!(matrix
            .rows
            .iter()
            .flat_map(|r| &r.cells)
            .all(|c| c.candidates.is_empty()));
    }
}
