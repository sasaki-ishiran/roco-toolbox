//! 覆盖度明细：把每个目标格展开成「具体是哪几只精灵」（移植自 `src/domain/coverageDetail.ts`）。

use crate::nest_pet::box_label;
use crate::pet_filters::{OwnedPet, TargetGrade, TargetMode};
use crate::species::{species_display_name, Species};
use crate::stud_coverage::{
    build_coverage_index, matched_pets_of_cell, CoverageCell, CoverageState,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// 明细里展示的一只精灵。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PetRef {
    /// 形态 gameId：只用于取头像。
    pub game_id: u32,
    pub name: String,
    pub account: String,
    /// 如「盒子01 第3位」；缺字段时为「位置未知」。
    #[serde(rename = "box")]
    pub box_: String,
    pub gender: String,
    pub voice_db: f64,
    pub medal_body: String,
    pub nature: String,
    /// 个体是否异色（头像按它走异色立绘）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_shiny: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_colorful: Option<bool>,
}

/// 一条目标格的明细。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageCellDetail {
    pub group_id: u32,
    pub nature_id: i64,
    pub nature_name: String,
    pub grade: TargetGrade,
    pub state: CoverageState,
    /// 已有种公时：**所有**命中该格的种公。
    pub studs: Vec<PetRef>,
    /// 有满分个体时：随便哪只母本（仅「有满分缺种公」会在界面上用到）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mother: Option<PetRef>,
    /// 要放进学院小窝的那只（必须自带目标性格）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub academy_parent: Option<PetRef>,
    /// 与学院小窝那只配对的另一只（同档位异性）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub partner: Option<PetRef>,
}

/// `describe_coverage_cells` 的输入。
pub struct CoverageDetailInput<'a> {
    pub cells: &'a [CoverageCell],
    pub species: &'a [Species],
    pub owned: &'a [OwnedPet],
    pub mode: TargetMode,
}

fn to_ref(pet: &OwnedPet, label: &str) -> PetRef {
    PetRef {
        game_id: pet.game_id,
        name: label.to_string(),
        account: pet.account.clone(),
        box_: box_label(pet),
        gender: pet.gender.as_str().to_string(),
        voice_db: pet.voice_db,
        medal_body: pet.medal_body.clone(),
        nature: pet.nature.clone(),
            is_shiny: Some(pet.is_shiny),
        is_colorful: pet.is_colorful,
    }
}

/// 把覆盖度的每个目标展开成「具体是哪几只精灵」。
///
/// 口径与 TS 一致：
/// - 格子自带 `matched` 时直接使用（统计层同源）；空 `matched` 才按同组 + 同档位现算
///   （对应 TS 旧数据 `cell.matched == null` 的兜底）。
/// - `covered` / 任意状态都列出所有「公 + 自带目标性格」的命中个体。
/// - `mother` 取第一只「母 + 自带目标性格 + 母方物种可出公」的命中个体。
/// - 没有任何种公时，按命中顺序的账号分组，找第一个「账号内既有自带目标性格、能出公、
///   非未知性别的学院亲本，又有同账号同档位异性」的账号，给出 `academy_parent` / `partner`。
pub fn describe_coverage_cells(input: &CoverageDetailInput<'_>) -> Vec<CoverageCellDetail> {
    let mut species_by_game_id: HashMap<u32, &Species> = HashMap::new();
    for entry in input.species {
        species_by_game_id.insert(entry.game_id, entry);
    }

    let index = build_coverage_index(input.species);

    let label_for = |pet: &OwnedPet| -> String {
        species_display_name(species_by_game_id.get(&pet.game_id).copied(), &pet.name)
    };

    input
        .cells
        .iter()
        .map(|cell| {
            let computed: Vec<OwnedPet>;
            let matched: &[OwnedPet] = if !cell.matched.is_empty() {
                &cell.matched
            } else {
                computed = matched_pets_of_cell(
                    input.owned,
                    &index,
                    cell.slot.group_id,
                    cell.slot.grade,
                    input.mode,
                );
                &computed
            };

            let studs: Vec<PetRef> = matched
                .iter()
                .filter(|pet| {
                    pet.gender == crate::pet_filters::PetGender::Male
                        && pet.nature == cell.slot.nature_name
                })
                .map(|pet| to_ref(pet, &label_for(pet)))
                .collect();

            let mother = matched.iter().find(|pet| {
                pet.gender == crate::pet_filters::PetGender::Female
                    && pet.nature == cell.slot.nature_name
                    && index.can_breed_male(pet)
            });

            let mut academy_parent: Option<&OwnedPet> = None;
            let mut partner: Option<&OwnedPet> = None;
            if studs.is_empty() {
                let mut account_order: Vec<&str> = Vec::new();
                let mut by_account: HashMap<&str, Vec<&OwnedPet>> = HashMap::new();
                for pet in matched {
                    let account = pet.account.as_str();
                    if !by_account.contains_key(account) {
                        account_order.push(account);
                    }
                    by_account.entry(account).or_default().push(pet);
                }
                for account in account_order {
                    let pets = &by_account[account];
                    let Some(parent_idx) = pets.iter().position(|pet| {
                        pet.nature == cell.slot.nature_name
                            && pet.gender != crate::pet_filters::PetGender::Unknown
                            && index.can_breed_male(pet)
                    }) else {
                        continue;
                    };
                    let parent = pets[parent_idx];
                    let Some(mate) = pets.iter().enumerate().find_map(|(i, pet)| {
                        if i != parent_idx
                            && pet.gender != parent.gender
                            && pet.gender != crate::pet_filters::PetGender::Unknown
                        {
                            Some(*pet)
                        } else {
                            None
                        }
                    }) else {
                        continue;
                    };
                    academy_parent = Some(parent);
                    partner = Some(mate);
                    break;
                }
            }

            CoverageCellDetail {
                group_id: cell.slot.group_id,
                nature_id: cell.slot.nature_id,
                nature_name: cell.slot.nature_name.clone(),
                grade: cell.slot.grade,
                state: cell.state,
                studs,
                mother: mother.map(|pet| to_ref(pet, &label_for(pet))),
                academy_parent: academy_parent.map(|pet| to_ref(pet, &label_for(pet))),
                partner: partner.map(|pet| to_ref(pet, &label_for(pet))),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::{PetGender, PetGrade};
    use crate::stud_coverage::CoverageSlot;

    fn species_list(no_male: bool) -> Vec<Species> {
        vec![
            Species {
                key: "a".into(),
                game_id: 901,
                name: "母方兽".into(),
                number: "901".into(),
                egg_groups: vec![2],
                male_capable: Some(!no_male),
                ..Default::default()
            },
            Species {
                key: "b".into(),
                game_id: 902,
                name: "种公兽".into(),
                number: "902".into(),
                egg_groups: vec![2],
                male_capable: Some(true),
                ..Default::default()
            },
            Species {
                key: "c".into(),
                game_id: 903,
                name: "别组兽".into(),
                number: "903".into(),
                egg_groups: vec![7],
                male_capable: Some(true),
                ..Default::default()
            },
        ]
    }

    fn pet(game_id: u32, name: &str, gender: PetGender, nature: &str, account: &str) -> OwnedPet {
        OwnedPet {
            game_id,
            name: name.into(),
            gender,
            nature: nature.into(),
            voice_db: 100.0,
            medal_body: "大块头".into(),
            account: account.into(),
            ..Default::default()
        }
    }

    fn cell_with(state: CoverageState, matched: Vec<OwnedPet>, nature_name: &str) -> CoverageCell {
        CoverageCell {
            slot: CoverageSlot {
                group_id: 2,
                nature_id: 2,
                nature_name: nature_name.into(),
                grade: TargetGrade::from(PetGrade::DaWan),
            },
            state,
            owner: None,
            matched,
        }
    }

    fn cell(state: CoverageState, nature_name: &str) -> CoverageCell {
        cell_with(state, vec![], nature_name)
    }

    fn run(
        cells: &[CoverageCell],
        species: &[Species],
        owned: &[OwnedPet],
    ) -> Vec<CoverageCellDetail> {
        describe_coverage_cells(&CoverageDetailInput {
            cells,
            species,
            owned,
            mode: TargetMode::Perfect,
        })
    }

    #[test]
    fn matched_pets_are_used_without_rescanning_owned() {
        let mother = pet(901, "母方兽", PetGender::Female, "固执", "甲");
        let father = pet(902, "种公兽", PetGender::Male, "认真", "甲");
        let cells = [cell_with(
            CoverageState::Breedable,
            vec![mother, father],
            "固执",
        )];
        let out = run(&cells, &species_list(false), &[]);
        assert_eq!(out[0].mother.as_ref().unwrap().name, "母方兽");
        assert_eq!(out[0].academy_parent.as_ref().unwrap().name, "母方兽");
        assert_eq!(out[0].partner.as_ref().unwrap().name, "种公兽");
    }

    #[test]
    fn reports_iterable_pair_with_account_and_box_position() {
        let mut mother = pet(901, "母方兽", PetGender::Female, "固执", "测试甲");
        mother.box_group = Some("盒子03".into());
        mother.slot_order = Some(5);
        let father = pet(902, "种公兽", PetGender::Male, "认真", "测试甲");
        let cells = [cell(CoverageState::Breedable, "固执")];
        let out = run(&cells, &species_list(false), &[mother, father]);
        assert_eq!(
            out[0].mother,
            Some(PetRef {
                game_id: 901,
                name: "母方兽".into(),
                account: "测试甲".into(),
                box_: "盒子03 第5位".into(),
                gender: "母".into(),
                voice_db: 100.0,
                medal_body: "大块头".into(),
                nature: "固执".into(),
                is_shiny: Some(false),
                is_colorful: None,
            })
        );
        assert_eq!(out[0].academy_parent.as_ref().unwrap().name, "母方兽");
        assert_eq!(out[0].partner.as_ref().unwrap().name, "种公兽");
        assert_eq!(out[0].partner.as_ref().unwrap().account, "测试甲");
    }

    #[test]
    fn never_pairs_pets_from_different_accounts() {
        let mother = pet(901, "母方兽", PetGender::Female, "固执", "手机");
        let father = pet(902, "种公兽", PetGender::Male, "认真", "平板");
        let cells = [cell(CoverageState::MissingStud, "固执")];
        let out = run(&cells, &species_list(false), &[mother, father]);
        assert!(out[0].academy_parent.is_none());
        assert!(out[0].partner.is_none());
    }

    #[test]
    fn falls_back_to_another_account_where_both_parents_exist() {
        let lonely = pet(901, "母方兽", PetGender::Female, "固执", "甲");
        let paired = pet(901, "母方兽", PetGender::Female, "固执", "乙");
        let father = pet(902, "种公兽", PetGender::Male, "认真", "乙");
        let cells = [cell(CoverageState::Breedable, "固执")];
        let out = run(&cells, &species_list(false), &[lonely, paired, father]);
        assert_eq!(out[0].academy_parent.as_ref().unwrap().account, "乙");
        assert_eq!(out[0].partner.as_ref().unwrap().account, "乙");
        assert_eq!(out[0].partner.as_ref().unwrap().name, "种公兽");
    }

    #[test]
    fn same_grade_pets_without_target_nature_produce_no_pair() {
        let mother = pet(901, "母方兽", PetGender::Female, "平和", "账号甲");
        let father = pet(902, "种公兽", PetGender::Male, "平和", "账号甲");
        let cells = [cell(CoverageState::MissingStud, "固执")];
        let out = run(&cells, &species_list(false), &[mother, father]);
        assert!(out[0].academy_parent.is_none());
        assert!(out[0].partner.is_none());
        assert!(out[0].mother.is_none());
    }

    #[test]
    fn missing_box_fields_show_unknown_position() {
        let mother = pet(901, "母方兽", PetGender::Female, "固执", "账号甲");
        let cells = [cell(CoverageState::Breedable, "固执")];
        let out = run(&cells, &species_list(false), &[mother]);
        assert_eq!(out[0].mother.as_ref().unwrap().box_, "位置未知");
    }

    #[test]
    fn covered_cell_lists_existing_studs() {
        let stud = pet(902, "种公兽", PetGender::Male, "固执", "测试丙");
        let cells = [cell(CoverageState::Covered, "固执")];
        let out = run(&cells, &species_list(false), &[stud]);
        assert_eq!(out[0].studs.len(), 1);
        assert_eq!(out[0].studs[0].name, "种公兽");
        assert_eq!(out[0].studs[0].account, "测试丙");
    }

    #[test]
    fn empty_cell_reports_no_pets() {
        let cells = [cell(CoverageState::Empty, "固执")];
        let out = run(&cells, &species_list(false), &[]);
        assert!(out[0].studs.is_empty());
        assert!(out[0].mother.is_none());
        assert!(out[0].academy_parent.is_none());
        assert!(out[0].partner.is_none());
    }

    #[test]
    fn pet_from_another_group_does_not_count() {
        let other = pet(903, "别组兽", PetGender::Female, "固执", "账号甲");
        let cells = [cell(CoverageState::Breedable, "固执")];
        let out = run(&cells, &species_list(false), &[other]);
        assert!(out[0].mother.is_none());
    }

    #[test]
    fn mother_species_without_males_cannot_be_academy_parent() {
        let mother = pet(901, "母方兽", PetGender::Female, "固执", "账号甲");
        let father = pet(902, "种公兽", PetGender::Male, "平和", "账号甲");
        let cells = [cell(CoverageState::Breedable, "固执")];
        let out = run(&cells, &species_list(true), &[mother, father]);
        assert!(out[0].mother.is_none());
        assert!(out[0].academy_parent.is_none());
        assert!(out[0].partner.is_none());
    }
}
