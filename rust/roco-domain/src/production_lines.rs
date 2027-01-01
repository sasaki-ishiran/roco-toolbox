//! 产线（移植自 `src/domain/productionLines.ts`）。
//!
//! 「产线」= 同一账号里能稳定产出的 蛋 × 档位 × 性格；不能跨账号，双方必须同档位，
//! 母本必须是这枚蛋的物种（或其进化形态），公本只要同蛋组、同档位。

use crate::account_identity::backup_account_key_of_snapshot;
use crate::demand_criteria::AccountSnapshot;
use crate::eggs::is_breedable_group;
use crate::pet_filters::{classify_grade, grade_body, PetGrade, TargetMode};
use crate::species::Species;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

/// 一条产线。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductionLine {
    pub egg_game_id: u32,
    pub grade: PetGrade,
    pub natures: Vec<String>,
}

/// 一个账号的产线。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountProductionLines {
    pub account_key: String,
    pub lines: Vec<ProductionLine>,
}

/// 生成产线的输入。
pub struct BuildProductionLinesInput<'a> {
    pub snapshots: &'a [AccountSnapshot],
    pub species: &'a [Species],
    pub mode: TargetMode,
}

/// 母本 / 种公两种目标。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum ProductionTarget {
    Mother {
        egg_game_id: u32,
        nature: String,
        body: String,
        voice: String,
    },
    Stud {
        group_id: i64,
        nature: String,
        body: String,
        voice: String,
    },
}

impl ProductionTarget {
    fn body(&self) -> &str {
        match self {
            ProductionTarget::Mother { body, .. } | ProductionTarget::Stud { body, .. } => body,
        }
    }

    fn voice(&self) -> &str {
        match self {
            ProductionTarget::Mother { voice, .. } | ProductionTarget::Stud { voice, .. } => voice,
        }
    }

    fn nature(&self) -> &str {
        match self {
            ProductionTarget::Mother { nature, .. } | ProductionTarget::Stud { nature, .. } => {
                nature
            }
        }
    }
}

/// 产线判定用的图鉴索引。
#[derive(Debug, Clone, Default)]
pub struct ProductionIndex {
    pub egg_groups_by_game_id: HashMap<u32, Vec<i32>>,
    pub male_capable_by_game_id: HashMap<u32, bool>,
    pub eggs_by_group: HashMap<i64, Vec<u32>>,
}

/// `eggGameId → 档位 → 性格集合`。
pub type ProductionLinesIndex = HashMap<u32, HashMap<PetGrade, HashSet<String>>>;

fn breedable_groups(entry: &Species) -> Vec<i32> {
    entry
        .egg_groups
        .iter()
        .copied()
        .filter(|group| is_breedable_group(*group))
        .collect()
}

/// 从账号快照生成产线（每个账号单独算，绝不跨账号拼父母）。
pub fn build_production_lines(
    input: &BuildProductionLinesInput<'_>,
) -> Vec<AccountProductionLines> {
    build_production_lines_ordered(input, &str::cmp, &str::cmp)
}

/// 性格使用中文排序，档位使用宿主默认语言排序。
pub fn build_production_lines_ordered(
    input: &BuildProductionLinesInput<'_>,
    compare_natures: &dyn Fn(&str, &str) -> Ordering,
    compare_grades: &dyn Fn(&str, &str) -> Ordering,
) -> Vec<AccountProductionLines> {
    let mut egg_of_game_id: HashMap<u32, u32> = HashMap::new();
    for entry in input.species {
        if let Some(egg_game_id) = entry.egg_game_id {
            if egg_game_id > 0 {
                egg_of_game_id.insert(entry.game_id, egg_game_id);
            }
        }
    }

    let mut groups_by_egg: HashMap<u32, Vec<i32>> = HashMap::new();
    let mut groups_by_game_id: HashMap<u32, Vec<i32>> = HashMap::new();
    for entry in input.species {
        let groups = breedable_groups(entry);
        groups_by_game_id.insert(entry.game_id, groups.clone());
        if entry.egg_game_id == Some(entry.game_id) {
            groups_by_egg.insert(entry.game_id, groups);
        }
    }

    input
        .snapshots
        .iter()
        .map(|snapshot| {
            struct MotherGroup {
                egg_game_id: u32,
                grade: PetGrade,
                natures: Vec<String>,
            }
            struct MaleLine {
                groups: Vec<i32>,
                nature: String,
            }

            let mut mothers: Vec<MotherGroup> = Vec::new();
            let mut mother_index: HashMap<(u32, PetGrade), usize> = HashMap::new();
            let mut males: HashMap<PetGrade, Vec<MaleLine>> = HashMap::new();

            for pet in &snapshot.pets {
                let Some(grade) = classify_grade(pet, input.mode) else {
                    continue;
                };
                if pet.gender == crate::pet_filters::PetGender::Male {
                    let groups = groups_by_game_id
                        .get(&pet.game_id)
                        .cloned()
                        .unwrap_or_default();
                    if groups.is_empty() {
                        continue;
                    }
                    males.entry(grade).or_default().push(MaleLine {
                        groups,
                        nature: pet.nature.clone(),
                    });
                    continue;
                }
                if pet.gender != crate::pet_filters::PetGender::Female {
                    continue;
                }
                let Some(egg_game_id) = egg_of_game_id.get(&pet.game_id).copied() else {
                    continue;
                };
                let key = (egg_game_id, grade);
                let index = *mother_index.entry(key).or_insert_with(|| {
                    mothers.push(MotherGroup {
                        egg_game_id,
                        grade,
                        natures: Vec::new(),
                    });
                    mothers.len() - 1
                });
                if !mothers[index].natures.contains(&pet.nature) {
                    mothers[index].natures.push(pet.nature.clone());
                }
            }

            let mut lines: Vec<ProductionLine> = Vec::new();
            for mother in &mothers {
                let egg_groups = groups_by_egg
                    .get(&mother.egg_game_id)
                    .cloned()
                    .unwrap_or_default();
                if egg_groups.is_empty() {
                    continue;
                }
                let compatible_males: Vec<&MaleLine> = males
                    .get(&mother.grade)
                    .map(|list| {
                        list.iter()
                            .filter(|male| {
                                male.groups.iter().any(|group| egg_groups.contains(group))
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                if compatible_males.is_empty() {
                    continue;
                }
                let mut natures = mother.natures.clone();
                for male in compatible_males {
                    if !natures.contains(&male.nature) {
                        natures.push(male.nature.clone());
                    }
                }
                natures.sort_by(|a, b| compare_natures(a, b));
                lines.push(ProductionLine {
                    egg_game_id: mother.egg_game_id,
                    grade: mother.grade,
                    natures,
                });
            }

            lines.sort_by(|a, b| {
                a.egg_game_id
                    .cmp(&b.egg_game_id)
                    .then_with(|| compare_grades(a.grade.as_str(), b.grade.as_str()))
            });
            AccountProductionLines {
                account_key: backup_account_key_of_snapshot(snapshot),
                lines,
            }
        })
        .collect()
}

fn grade_matches_target(grade: PetGrade, target: &ProductionTarget) -> bool {
    if !target.body().is_empty() && grade_body(grade).as_str() != target.body() {
        return false;
    }
    match target.voice() {
        "" => true,
        "+100" | "婉转声" => matches!(grade, PetGrade::DaWan | PetGrade::XiaoWan),
        "-100" | "粗嗓门" => matches!(grade, PetGrade::DaCu | PetGrade::XiaoCu),
        _ => false,
    }
}

/// 产线判定用的图鉴索引。
pub fn build_production_index(species: &[Species]) -> ProductionIndex {
    let mut index = ProductionIndex::default();
    for entry in species {
        let groups = breedable_groups(entry);
        index
            .egg_groups_by_game_id
            .insert(entry.game_id, groups.clone());
        if entry.egg_game_id == Some(entry.game_id) {
            let male_capable = entry.male_capable == Some(true);
            index
                .male_capable_by_game_id
                .insert(entry.game_id, male_capable);
            if male_capable {
                for group in groups {
                    index
                        .eggs_by_group
                        .entry(i64::from(group))
                        .or_default()
                        .push(entry.game_id);
                }
            }
        }
    }
    index
}

/// 一条产线能否满足目标。
pub fn line_supplies_target(
    line: &ProductionLine,
    target: &ProductionTarget,
    index: &ProductionIndex,
) -> bool {
    match target {
        ProductionTarget::Mother { egg_game_id, .. } => {
            if line.egg_game_id != *egg_game_id {
                return false;
            }
        }
        ProductionTarget::Stud { group_id, .. } => {
            let Some(groups) = index.egg_groups_by_game_id.get(&line.egg_game_id) else {
                return false;
            };
            if !groups.iter().any(|group| i64::from(*group) == *group_id) {
                return false;
            }
            if index.male_capable_by_game_id.get(&line.egg_game_id) != Some(&true) {
                return false;
            }
        }
    }
    let nature = target.nature();
    if !nature.is_empty() && !line.natures.iter().any(|item| item == nature) {
        return false;
    }
    grade_matches_target(line.grade, target)
}

/// 一组产线里是否有人能满足目标。
pub fn lines_supply_target(
    lines: &[ProductionLine],
    target: &ProductionTarget,
    index: &ProductionIndex,
) -> bool {
    lines
        .iter()
        .any(|line| line_supplies_target(line, target, index))
}

/// 产线索引：`eggGameId → 档位 → 性格集合`。
pub fn build_lines_index(lines: &[ProductionLine]) -> ProductionLinesIndex {
    let mut by_egg: ProductionLinesIndex = HashMap::new();
    for line in lines {
        let by_grade = by_egg.entry(line.egg_game_id).or_default();
        let natures = by_grade.entry(line.grade).or_default();
        for nature in &line.natures {
            natures.insert(nature.clone());
        }
    }
    by_egg
}

/// 索引版：指定的这一颗蛋的产线能否满足目标。
pub fn lines_index_supplies_egg(
    lines: Option<&ProductionLinesIndex>,
    egg_game_id: u32,
    target: &ProductionTarget,
) -> bool {
    let Some(by_grade) = lines.and_then(|lines| lines.get(&egg_game_id)) else {
        return false;
    };
    for (grade, natures) in by_grade {
        if !grade_matches_target(*grade, target) {
            continue;
        }
        if !target.nature().is_empty() && !natures.contains(target.nature()) {
            continue;
        }
        return true;
    }
    false
}

/// 索引版：这个成员的产线能否满足目标。
pub fn lines_index_supplies_target(
    lines: Option<&ProductionLinesIndex>,
    target: &ProductionTarget,
    production_index: &ProductionIndex,
) -> bool {
    let Some(lines) = lines else {
        return false;
    };
    match target {
        ProductionTarget::Mother { egg_game_id, .. } => {
            lines_index_supplies_egg(Some(lines), *egg_game_id, target)
        }
        ProductionTarget::Stud { group_id, .. } => production_index
            .eggs_by_group
            .get(group_id)
            .map(|eggs| {
                eggs.iter()
                    .any(|egg| lines_index_supplies_egg(Some(lines), *egg, target))
            })
            .unwrap_or(false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::{OwnedPet, PetGender, TargetMode};
    use crate::species::Species;

    #[test]
    fn host_collation_orders_natures() {
        let pets = vec![
            pet(201, PetGender::Female, "贝贝", "甲"),
            pet(701, PetGender::Male, "阿狸", "甲"),
        ];
        let accounts = build_production_lines_ordered(
            &BuildProductionLinesInput {
                snapshots: &[snapshot(1001, "甲", pets)],
                species: &catalog(),
                mode: TargetMode::Perfect,
            },
            &|a, b| b.cmp(a),
            &str::cmp,
        );
        assert_eq!(accounts[0].lines[0].natures, ["阿狸", "贝贝"]);
    }

    fn catalog() -> Vec<Species> {
        vec![
            Species {
                game_id: 201,
                name: "水蓝蓝".into(),
                egg_game_id: Some(201),
                egg_groups: vec![3],
                male_capable: Some(true),
                ..Default::default()
            },
            Species {
                game_id: 301,
                name: "纯母种".into(),
                egg_game_id: Some(301),
                egg_groups: vec![4],
                male_capable: Some(false),
                ..Default::default()
            },
            Species {
                game_id: 701,
                name: "三组公".into(),
                egg_game_id: Some(701),
                egg_groups: vec![3],
                male_capable: Some(true),
                ..Default::default()
            },
            Species {
                game_id: 801,
                name: "四组公".into(),
                egg_game_id: Some(801),
                egg_groups: vec![4],
                male_capable: Some(true),
                ..Default::default()
            },
        ]
    }

    fn pet(game_id: u32, gender: PetGender, nature: &str, account: &str) -> OwnedPet {
        OwnedPet {
            game_id,
            gender,
            nature: nature.into(),
            voice_db: 100.0,
            medal_body: "大块头".into(),
            height_percent: Some(100.0),
            weight_percent: Some(100.0),
            account: account.into(),
            ..Default::default()
        }
    }

    fn snapshot(game_id: i64, name: &str, pets: Vec<OwnedPet>) -> AccountSnapshot {
        AccountSnapshot {
            account_name: name.into(),
            game_id,
            account_key: None,
            pets,
        }
    }

    fn build_one(pets: Vec<OwnedPet>) -> AccountProductionLines {
        let species = catalog();
        build_production_lines(&BuildProductionLinesInput {
            snapshots: &[snapshot(1001, "甲", pets)],
            species: &species,
            mode: TargetMode::Perfect,
        })
        .remove(0)
    }

    fn target_mother(egg_game_id: u32, nature: &str) -> ProductionTarget {
        ProductionTarget::Mother {
            egg_game_id,
            nature: nature.into(),
            body: "大块头".into(),
            voice: "+100".into(),
        }
    }

    fn target_stud(group_id: i64, nature: &str) -> ProductionTarget {
        ProductionTarget::Stud {
            group_id,
            nature: nature.into(),
            body: "大块头".into(),
            voice: "+100".into(),
        }
    }

    #[test]
    fn merges_mother_and_father_natures_in_same_account() {
        let account = build_one(vec![
            pet(201, PetGender::Female, "固执", "甲"),
            pet(701, PetGender::Male, "开朗", "甲"),
        ]);
        assert_eq!(account.account_key, "uid:1001");
        assert_eq!(account.lines.len(), 1);
        assert_eq!(account.lines[0].egg_game_id, 201);
        assert_eq!(account.lines[0].grade, PetGrade::DaWan);
        assert_eq!(account.lines[0].natures, vec!["固执", "开朗"]);
    }

    #[test]
    fn requires_same_grade_and_both_parents() {
        let mut wrong_grade = pet(701, PetGender::Male, "开朗", "甲");
        wrong_grade.voice_db = 0.0;
        wrong_grade.medal_body.clear();
        wrong_grade.height_percent = Some(50.0);
        let account = build_one(vec![pet(201, PetGender::Female, "固执", "甲"), wrong_grade]);
        assert!(account.lines.is_empty());

        let mut small = pet(701, PetGender::Male, "开朗", "甲");
        small.medal_body = "小不点".into();
        let account = build_one(vec![pet(201, PetGender::Female, "固执", "甲"), small]);
        assert!(account.lines.is_empty());
    }

    #[test]
    fn height_100_without_medal_is_big_body() {
        let mut mother = pet(201, PetGender::Female, "固执", "甲");
        mother.medal_body.clear();
        let mut father = pet(701, PetGender::Male, "开朗", "甲");
        father.medal_body.clear();
        let account = build_one(vec![mother, father]);
        assert_eq!(account.lines.len(), 1);
        assert_eq!(account.lines[0].grade, PetGrade::DaWan);
    }

    #[test]
    fn does_not_cross_accounts() {
        let species = catalog();
        let accounts = build_production_lines(&BuildProductionLinesInput {
            snapshots: &[
                snapshot(1001, "甲", vec![pet(201, PetGender::Female, "固执", "甲")]),
                snapshot(1002, "乙", vec![pet(701, PetGender::Male, "开朗", "乙")]),
            ],
            species: &species,
            mode: TargetMode::Perfect,
        });
        assert!(accounts.iter().all(|account| account.lines.is_empty()));
        assert_eq!(accounts[1].account_key, "uid:1002");
    }

    #[test]
    fn line_supplies_target_checks_egg_nature_body_and_voice() {
        let species = catalog();
        let index = build_production_index(&species);
        let line = build_one(vec![
            pet(201, PetGender::Female, "固执", "甲"),
            pet(701, PetGender::Male, "开朗", "甲"),
        ])
        .lines
        .remove(0);
        assert!(line_supplies_target(
            &line,
            &target_mother(201, "固执"),
            &index
        ));
        assert!(!line_supplies_target(
            &line,
            &target_mother(201, "胆小"),
            &index
        ));
        assert!(!line_supplies_target(
            &line,
            &ProductionTarget::Mother {
                egg_game_id: 201,
                nature: "固执".into(),
                body: "小不点".into(),
                voice: "+100".into(),
            },
            &index
        ));
        assert!(!line_supplies_target(
            &line,
            &ProductionTarget::Mother {
                egg_game_id: 201,
                nature: "固执".into(),
                body: "大块头".into(),
                voice: "-100".into(),
            },
            &index
        ));
        assert!(line_supplies_target(
            &line,
            &ProductionTarget::Mother {
                egg_game_id: 201,
                nature: "固执".into(),
                body: String::new(),
                voice: String::new(),
            },
            &index
        ));
    }

    #[test]
    fn stud_target_checks_group_and_male_capability() {
        let species = catalog();
        let index = build_production_index(&species);
        let line = build_one(vec![
            pet(201, PetGender::Female, "固执", "甲"),
            pet(701, PetGender::Male, "开朗", "甲"),
        ])
        .lines
        .remove(0);
        assert!(line_supplies_target(&line, &target_stud(3, "开朗"), &index));
        assert!(!line_supplies_target(
            &line,
            &target_stud(2, "开朗"),
            &index
        ));
        assert!(!line_supplies_target(
            &line,
            &target_stud(3, "胆小"),
            &index
        ));

        let pure_line = build_one(vec![
            pet(301, PetGender::Female, "固执", "甲"),
            pet(801, PetGender::Male, "开朗", "甲"),
        ])
        .lines
        .remove(0);
        assert_eq!(pure_line.egg_game_id, 301);
        assert!(line_supplies_target(
            &pure_line,
            &target_mother(301, "固执"),
            &index
        ));
        assert!(!line_supplies_target(
            &pure_line,
            &target_stud(4, "开朗"),
            &index
        ));
    }

    #[test]
    fn voice_labels_are_interchangeable() {
        let species = catalog();
        let index = build_production_index(&species);
        let line = build_one(vec![
            pet(201, PetGender::Female, "固执", "甲"),
            pet(701, PetGender::Male, "开朗", "甲"),
        ])
        .lines
        .remove(0);
        for voice in ["婉转声", "+100"] {
            let mut target = target_mother(201, "固执");
            if let ProductionTarget::Mother { voice: v, .. } = &mut target {
                *v = voice.into();
            }
            assert!(line_supplies_target(&line, &target, &index));
        }
        let mut coarse_mother = pet(201, PetGender::Female, "固执", "甲");
        coarse_mother.voice_db = -100.0;
        let mut coarse_father = pet(701, PetGender::Male, "开朗", "甲");
        coarse_father.voice_db = -100.0;
        let coarse = build_one(vec![coarse_mother, coarse_father])
            .lines
            .remove(0);
        assert_eq!(coarse.grade, PetGrade::DaCu);
        for voice in ["-100", "粗嗓门"] {
            let mut target = target_mother(201, "固执");
            if let ProductionTarget::Mother { voice: v, .. } = &mut target {
                *v = voice.into();
            }
            assert!(line_supplies_target(&coarse, &target, &index));
        }
    }

    #[test]
    fn lines_supply_and_index_match_linear_logic() {
        let species = catalog();
        let index = build_production_index(&species);
        let account = build_one(vec![
            pet(201, PetGender::Female, "固执", "甲"),
            pet(201, PetGender::Male, "胆小", "甲"),
            pet(701, PetGender::Male, "开朗", "甲"),
            pet(301, PetGender::Female, "固执", "甲"),
        ]);
        let lines_index = build_lines_index(&account.lines);
        let targets = vec![
            target_mother(201, "固执"),
            target_mother(201, "开朗"),
            target_mother(301, "固执"),
            target_mother(301, "开朗"),
            ProductionTarget::Mother {
                egg_game_id: 201,
                nature: String::new(),
                body: "小不点".into(),
                voice: "+100".into(),
            },
            ProductionTarget::Mother {
                egg_game_id: 201,
                nature: String::new(),
                body: "大块头".into(),
                voice: "+100".into(),
            },
            target_stud(3, "固执"),
            target_stud(3, "开朗"),
            target_stud(4, "固执"),
            target_stud(2, "固执"),
        ];
        for target in &targets {
            assert_eq!(
                lines_index_supplies_target(Some(&lines_index), target, &index),
                lines_supply_target(&account.lines, target, &index)
            );
        }
        assert!(!lines_index_supplies_target(None, &targets[0], &index));
    }

    #[test]
    fn every_member_line_must_match_in_a_group() {
        let species = catalog();
        let index = build_production_index(&species);
        let other = build_one(vec![pet(201, PetGender::Female, "胆小", "甲")]);
        let account = build_one(vec![
            pet(201, PetGender::Female, "固执", "甲"),
            pet(701, PetGender::Male, "开朗", "甲"),
        ]);
        let target = target_mother(201, "固执");
        let mut combined = other.lines.clone();
        combined.extend(account.lines.clone());
        assert!(lines_supply_target(&combined, &target, &index));
        assert!(!lines_supply_target(&other.lines, &target, &index));
    }
}
