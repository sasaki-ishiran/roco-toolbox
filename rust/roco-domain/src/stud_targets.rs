//! 种公实际覆盖的目标（对应 `src/domain/studTargets.ts`）。
//!
//! 谁能进「种公名单」：现在种公 = 公 + 档位达标（体型 + 分贝，阈值随模式），性格不再当门槛；
//! 覆盖目标 `targets` 只用于排序与提示：性别公、档位正好吻合、性格是该蛋组选中的目标性格、
//! 物种属于该蛋组。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::eggs::is_breedable_group;
use crate::pet_filters::{matches_target_grade, OwnedPet, PetGender, TargetGrade, TargetMode};
use crate::species::Species;
use crate::stud_coverage::CoverageSlot;

/// 一只种公实际覆盖的一个目标：蛋组 × 性格 × 档位。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudTargetHit {
    pub group_id: u32,
    pub group_label: String,
    pub nature_name: String,
    pub grade: TargetGrade,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudPetHit {
    /// 在传入的 `owned` 数组里的下标。
    pub pet_index: usize,
    /// 这只精灵自己的档位（公且命中至少一个目标时才有；界面用它做四档筛选）。
    pub grade: Option<TargetGrade>,
    #[serde(default)]
    pub grades: Vec<TargetGrade>,
    pub targets: Vec<StudTargetHit>,
}

/// `describe_stud_targets` 的输入；字段与原 TS 输入对象一一对应。
#[derive(Debug, Clone, Copy)]
pub struct DescribeStudTargetsInput<'a> {
    pub owned: &'a [OwnedPet],
    pub species: &'a [Species],
    pub slots: &'a [CoverageSlot],
    pub egg_group_names: &'a HashMap<u32, String>,
    pub mode: TargetMode,
}

/// 逐只精灵算出它作为种公的档位与覆盖目标。
///
/// 返回顺序：覆盖目标多的在前，同数量按原 `owned` 下标升序（稳定排序）。
pub fn describe_stud_targets(input: DescribeStudTargetsInput<'_>) -> Vec<StudPetHit> {
    let DescribeStudTargetsInput {
        owned,
        species,
        slots,
        egg_group_names,
        mode,
    } = input;

    let mut groups_by_game_id: HashMap<u32, Vec<u32>> = HashMap::new();
    for entry in species {
        groups_by_game_id.insert(
            entry.game_id,
            entry
                .egg_groups
                .iter()
                .copied()
                .filter(|&group| is_breedable_group(group))
                .map(|group| group as u32)
                .collect(),
        );
    }

    let mut hits: Vec<StudPetHit> = owned
        .iter()
        .enumerate()
        .map(|(pet_index, pet)| {
            let mut targets: Vec<StudTargetHit> = Vec::new();
            let mut grades = Vec::new();
            if pet.gender == PetGender::Male {
                let groups = groups_by_game_id
                    .get(&pet.game_id)
                    .map(Vec::as_slice)
                    .unwrap_or(&[]);
                for slot in slots {
                    if !matches_target_grade(pet, slot.grade, mode) {
                        continue;
                    }
                    if slot.nature_name != pet.nature {
                        continue;
                    }
                    if !groups.contains(&slot.group_id) {
                        continue;
                    }
                    if !grades.contains(&slot.grade) {
                        grades.push(slot.grade);
                    }
                    targets.push(StudTargetHit {
                        group_id: slot.group_id,
                        group_label: egg_group_names
                            .get(&slot.group_id)
                            .cloned()
                            .unwrap_or_else(|| format!("蛋组{}", slot.group_id)),
                        nature_name: slot.nature_name.clone(),
                        grade: slot.grade,
                    });
                }
            }
            StudPetHit {
                pet_index,
                grade:grades.first().copied(),
                grades,
                targets,
            }
        })
        .collect();

    hits.sort_by(|a, b| {
        b.targets
            .len()
            .cmp(&a.targets.len())
            .then(a.pet_index.cmp(&b.pet_index))
    });
    hits
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::{parse_target_grade, PetGender};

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
                egg_groups: vec![2, 9],
                ..Default::default()
            },
            Species {
                key: "c".into(),
                game_id: 103,
                name: "别组兽".into(),
                number: "003".into(),
                egg_groups: vec![6],
                ..Default::default()
            },
        ]
    }

    fn names() -> HashMap<u32, String> {
        HashMap::from([
            (2, "巨灵组".to_string()),
            (6, "动物组".to_string()),
            (9, "拟人组".to_string()),
        ])
    }

    fn slot(group_id: u32, nature: &str, grade: &str) -> CoverageSlot {
        CoverageSlot {
            group_id,
            nature_id: 0,
            nature_name: nature.to_string(),
            grade: parse_target_grade(grade).unwrap(),
        }
    }

    fn pet(game_id: u32) -> OwnedPet {
        OwnedPet {
            game_id,
            name: "x".into(),
            gender: PetGender::Male,
            nature: "固执".into(),
            voice_db: 100.0,
            medal_body: "大块头".into(),
            is_shiny: false,
            account: "甲".into(),
            ..Default::default()
        }
    }

    fn describe(owned: &[OwnedPet], slots: &[CoverageSlot]) -> Vec<StudPetHit> {
        describe_stud_targets(DescribeStudTargetsInput {
            owned,
            species: &species_fixture(),
            slots,
            egg_group_names: &names(),
            mode: TargetMode::Perfect,
        })
    }

    #[test]
    fn grade_plus_target_nature_plus_male_records_one_target_with_label() {
        let hits = describe(&[pet(101)], &[slot(2, "固执", "大婉")]);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].pet_index, 0);
        assert_eq!(hits[0].grade, Some(parse_target_grade("大婉").unwrap()));
        assert_eq!(
            hits[0].targets,
            vec![StudTargetHit {
                group_id: 2,
                group_label: "巨灵组".into(),
                nature_name: "固执".into(),
                grade: parse_target_grade("大婉").unwrap(),
            }]
        );
    }

    #[test]
    fn nature_not_in_group_targets_is_zero_coverage() {
        let mut p = pet(101);
        p.nature = "急躁".into();
        let hits = describe(&[p], &[slot(2, "固执", "大婉")]);
        assert_eq!(hits[0].targets, vec![]);
        assert_eq!(hits[0].grade, None);
    }

    #[test]
    fn mother_or_wrong_grade_does_not_count() {
        let mut mother = pet(101);
        mother.gender = PetGender::Female;
        let mut small = pet(101);
        small.medal_body = "小不点".into();
        let hits = describe(&[mother, small], &[slot(2, "固执", "大婉")]);
        assert_eq!(hits[0].targets, vec![]);
        assert_eq!(hits[1].targets, vec![]);
        assert_eq!(hits[0].grade, None);
        assert_eq!(hits[1].grade, None);
    }

    #[test]
    fn dual_group_pet_is_recorded_once_per_matching_group_and_nowhere_else() {
        let hits = describe(
            &[pet(102)],
            &[
                slot(2, "固执", "大婉"),
                slot(9, "固执", "大婉"),
                slot(6, "固执", "大婉"),
            ],
        );
        assert_eq!(hits.len(), 1);
        assert_eq!(
            hits[0]
                .targets
                .iter()
                .map(|t| t.group_id)
                .collect::<Vec<_>>(),
            vec![2, 9]
        );
    }

    #[test]
    fn sorted_by_target_count_descending() {
        let hits = describe(
            &[pet(101), pet(102)],
            &[slot(2, "固执", "大婉"), slot(9, "固执", "大婉")],
        );
        assert_eq!(hits[0].pet_index, 1);
        assert_eq!(hits[0].targets.len(), 2);
        assert_eq!(hits[1].targets.len(), 1);
    }

    #[test]
    fn grade_only_records_matching_individual_grade() {
        let hits = describe(
            &[pet(101)],
            &[slot(2, "固执", "大婉"), slot(2, "固执", "小婉")],
        );
        assert_eq!(
            hits[0].targets.iter().map(|t| t.grade).collect::<Vec<_>>(),
            vec![parse_target_grade("大婉").unwrap()]
        );
        assert_eq!(hits[0].grade, Some(parse_target_grade("大婉").unwrap()));
    }

    #[test]
    fn label_falls_back_to_group_number_and_unknown_species_has_no_targets() {
        let hits = describe_stud_targets(DescribeStudTargetsInput {
            owned: &[pet(999)],
            species: &species_fixture(),
            slots: &[slot(2, "固执", "大婉")],
            egg_group_names: &HashMap::new(),
            mode: TargetMode::Perfect,
        });
        assert_eq!(hits[0].targets, vec![]);
        let hits = describe(&[pet(101)], &[slot(2, "固执", "大婉")]);
        assert_eq!(hits[0].targets[0].group_label, "巨灵组");
        let hits = describe(&[pet(103)], &[]);
        assert_eq!(hits[0].targets, vec![]);
        // 空蛋组名映射时用「蛋组N」占位。
        let hits = describe_stud_targets(DescribeStudTargetsInput {
            owned: &[pet(101)],
            species: &species_fixture(),
            slots: &[slot(2, "固执", "大婉")],
            egg_group_names: &HashMap::new(),
            mode: TargetMode::Perfect,
        });
        assert_eq!(hits[0].targets[0].group_label, "蛋组2");
    }

    #[test]
    fn equal_target_counts_keep_input_order() {
        let hits = describe(&[pet(101), pet(101), pet(101)], &[slot(2, "固执", "大婉")]);
        assert_eq!(
            hits.iter().map(|h| h.pet_index).collect::<Vec<_>>(),
            vec![0, 1, 2]
        );
    }
}
