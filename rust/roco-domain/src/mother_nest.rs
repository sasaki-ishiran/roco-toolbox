//! 母本配窝建议（对应 `src/domain/motherNest.ts`）。
//!
//! 纯计算：本号已有目标档位母本、只差推荐性格 → 配一只带推荐性格的公；
//! 本号没有 → 跨号选最高真实概率的源号传蛋；都到不了 30% → 向小组求助。

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::eggs::is_breedable_group;
use crate::gender::{gender_factor_of, gender_share_of, Gender};
use crate::mother_criteria::{is_qualified_mother, MotherCriteria};
use crate::nest_pet::owned_to_nest_pet;
use crate::pet_filters::{matches_target_grade, OwnedPet, PetGender, TargetGrade, TargetMode};
use crate::species::{species_display_name, Species};
use crate::stud_coverage::{CoverageState, StudCoverageResult};

/// 母本线的**最低真实概率**（含公母比例）。
pub const MIN_MOTHER_CHANCE: f64 = 0.3;
/// 推荐性格的最低命中率（纯母蛋必须双方同性格）。
pub const MIN_NATURE_CHANCE: f64 = 0.6;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherNestPairing {
    pub account: String,
    pub grade: TargetGrade,
    pub egg_game_id: u32,
    pub egg_name: String,
    pub group_ids: Vec<i32>,
    pub recommended_natures: Vec<String>,
    pub mother: NestPetRef,
    pub father: NestPetRef,
    pub nature_chance: f64,
    pub female_chance: f64,
    pub mother_gain: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub academy: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub academy_parent: Option<String>,
    pub stud_gain: f64,
    pub expected_value: f64,
    pub same_species: bool,
    pub nests_needed: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherNestTask {
    pub account: String,
    pub grade: TargetGrade,
    pub egg_game_id: u32,
    pub egg_name: String,
    pub group_ids: Vec<i32>,
    pub recommended_natures: Vec<String>,
    pub source_account: String,
    pub mother: NestPetRef,
    pub father: NestPetRef,
    pub nature_chance: f64,
    pub female_chance: f64,
    pub chance: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub academy: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub academy_parent: Option<String>,
    pub same_species: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NatureChance {
    pub nature: String,
    pub chance: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherHelpItem {
    pub egg_game_id: u32,
    pub egg_name: String,
    pub group_ids: Vec<i32>,
    pub recommended_natures: Vec<String>,
    pub best_nature_chance: f64,
    pub female_chance: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mother: Option<NestPetRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub father: Option<NestPetRef>,
    #[serde(default)]
    pub nature_chances: Vec<NatureChance>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub best_source_account: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub best_mother: Option<NestPetRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub best_father: Option<NestPetRef>,
}

/// 与 `NestPet` 同构的展示单元别名（避免字段反复引用模块循环）。
pub type NestPetRef = crate::nest_pet::NestPet;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherNestAccount {
    pub gap_count: usize,
    pub pairings: Vec<MotherNestPairing>,
    pub tasks: Vec<MotherNestTask>,
    pub helps: Vec<MotherHelpItem>,
    #[serde(default)]
    pub low_pairings: Vec<MotherNestPairing>,
    #[serde(default)]
    pub no_room_pairings: Vec<MotherNestPairing>,
    pub nests_used: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherPlanPet {
    pub key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherNestPlanSlot {
    pub pet: MotherPlanPet,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherNestPlanUsage {
    pub account: String,
    #[serde(default)]
    pub slots: Vec<MotherNestPlanSlot>,
    #[serde(default)]
    pub nests_used: usize,
    #[serde(default)]
    pub nests_total: usize,
}

pub struct MotherNestInput<'a> {
    pub species: &'a [Species],
    pub owned: &'a [OwnedPet],
    pub mode: TargetMode,
    pub grade: TargetGrade,
    pub criteria: &'a MotherCriteria,
    pub natures_of: &'a dyn Fn(u32) -> Vec<String>,
    pub coverage_by_account: &'a HashMap<String, StudCoverageResult>,
    pub plans: &'a [MotherNestPlanUsage],
    pub academy_nest: bool,
    /// 「八大性格」集合（TS 取图鉴目标性格全集）。
    pub eight_natures: &'a HashSet<String>,
}

/// 返回「账号 → 母本配窝建议」，保持账号首次出现顺序。
pub fn build_mother_nest_suggestions(
    input: &MotherNestInput<'_>,
) -> Vec<(String, MotherNestAccount)> {
    build_mother_nest_suggestions_ordered(input, &str::cmp)
}

/// Rank egg names using the host's zh-Hans-CN order before allocating slots.
pub fn build_mother_nest_suggestions_ordered(
    input: &MotherNestInput<'_>,
    compare: &dyn Fn(&str, &str) -> std::cmp::Ordering,
) -> Vec<(String, MotherNestAccount)> {
    let mut by_game_id: HashMap<u32, &Species> = HashMap::new();
    for entry in input.species {
        by_game_id.insert(entry.game_id, entry);
    }
    let plans_by_account: HashMap<&str, &MotherNestPlanUsage> = input
        .plans
        .iter()
        .map(|plan| (plan.account.as_str(), plan))
        .collect();

    let mut owned_by_account: Vec<(String, Vec<&OwnedPet>)> = Vec::new();
    for pet in input.owned {
        match owned_by_account
            .iter_mut()
            .find(|(account, _)| account == &pet.account)
        {
            Some((_, pets)) => pets.push(pet),
            None => owned_by_account.push((pet.account.clone(), vec![pet])),
        }
    }
    let mut indexes: Vec<AccountIndex> = Vec::new();
    for (account, pets) in &owned_by_account {
        indexes.push(build_index(
            account,
            pets,
            &by_game_id,
            input.mode,
            input.grade,
            input.criteria,
            input.natures_of,
            plans_by_account.get(account.as_str()).copied(),
        ));
    }

    // 蛋物种全集：能孵、能出母。
    let egg_entries: Vec<&Species> = input
        .species
        .iter()
        .filter(|entry| {
            entry.egg_game_id == Some(entry.game_id)
                && entry.egg_groups.iter().any(|&g| is_breedable_group(g))
                && gender_share_of(Some(entry), Gender::Female) > 0.0
        })
        .collect();

    let mut result: Vec<(String, MotherNestAccount)> = Vec::new();
    for (index_pos, index) in indexes.iter().enumerate() {
        let account = &index.account;
        let mut uncovered: HashSet<String> = HashSet::new();
        if let Some(coverage) = input.coverage_by_account.get(account) {
            for cell in &coverage.cells {
                if cell.state != CoverageState::Covered && cell.slot.grade == input.grade {
                    uncovered.insert(format!(
                        "{}|{}|{}",
                        cell.slot.group_id,
                        cell.slot.nature_name,
                        cell.slot.grade.as_str()
                    ));
                }
            }
        }

        let mut pairings: Vec<MotherNestPairing> = Vec::new();
        let mut low_pairings: Vec<MotherNestPairing> = Vec::new();
        for (egg_game_id, mothers) in &index.females_by_egg {
            let egg_game_id = *egg_game_id;
            if index.qualified_eggs.contains(&egg_game_id) {
                continue;
            }
            let Some(egg) = by_game_id.get(&egg_game_id).copied() else {
                continue;
            };
            let egg_groups: Vec<i32> = egg
                .egg_groups
                .iter()
                .copied()
                .filter(|&g| is_breedable_group(g))
                .collect();
            let recommended = (input.natures_of)(egg_game_id);
            if recommended.is_empty() {
                continue;
            }
            let Some(best) = best_pair_for_egg(
                egg_game_id,
                mothers,
                index,
                &by_game_id,
                input.grade,
                &recommended,
                &uncovered,
                &egg_groups,
                input.eight_natures,
            ) else {
                continue;
            };
            let female_chance = gender_share_of(Some(egg), Gender::Female);
            let academy_gain = if best.nature_chance > 0.0 {
                female_chance
            } else {
                0.0
            };
            let use_academy = input.academy_nest
                && best.nature_chance < MIN_NATURE_CHANCE
                && academy_gain >= MIN_MOTHER_CHANCE;
            let mother_gain = if use_academy {
                academy_gain
            } else {
                best.nature_chance * female_chance
            };
            let same_species = egg_of(&index.pets[best.father], &by_game_id) == Some(egg_game_id);
            let mother_key = format!("{}#{}", account, best.mother);
            let father_key = format!("{}#{}", account, best.father);
            let carrier_is_mother = recommended.contains(&index.pets[best.mother].nature);
            let partner_placed = index.placed_keys.contains(&if carrier_is_mother {
                father_key.clone()
            } else {
                mother_key.clone()
            });
            let nests_needed = if use_academy {
                usize::from(!partner_placed)
            } else {
                usize::from(!index.placed_keys.contains(&mother_key))
                    + usize::from(!index.placed_keys.contains(&father_key))
            };
            let mut group_ids = egg_groups.clone();
            group_ids.sort_unstable();
            let pairing = MotherNestPairing {
                account: account.clone(),
                grade: input.grade,
                egg_game_id,
                egg_name: species_display_name(Some(egg), &egg.name),
                group_ids,
                recommended_natures: recommended.clone(),
                mother: owned_to_nest_pet(&index.pets[best.mother], mother_key, &by_game_id),
                father: owned_to_nest_pet(&index.pets[best.father], father_key, &by_game_id),
                nature_chance: if use_academy { 1.0 } else { best.nature_chance },
                female_chance,
                mother_gain,
                academy: use_academy.then_some(true),
                academy_parent: use_academy.then(|| {
                    if carrier_is_mother {
                        "mother"
                    } else {
                        "father"
                    }
                    .to_string()
                }),
                stud_gain: best.stud_gain,
                expected_value: mother_gain + best.stud_gain,
                same_species,
                nests_needed,
            };
            if mother_gain < MIN_MOTHER_CHANCE {
                low_pairings.push(pairing);
            } else {
                pairings.push(pairing);
            }
        }
        let by_value = |a: &MotherNestPairing, b: &MotherNestPairing| {
            b.expected_value
                .partial_cmp(&a.expected_value)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.same_species.cmp(&a.same_species))
                .then_with(|| compare(&a.egg_name, &b.egg_name))
        };
        pairings.sort_by(by_value);
        low_pairings.sort_by(by_value);

        let mut nests_left = index.nests_total.saturating_sub(index.nests_used);
        let mut accepted: Vec<MotherNestPairing> = Vec::new();
        let mut no_room: Vec<MotherNestPairing> = Vec::new();
        for pairing in pairings {
            if pairing.nests_needed > nests_left {
                no_room.push(pairing);
            } else {
                nests_left -= pairing.nests_needed;
                accepted.push(pairing);
            }
        }
        let served_eggs: HashSet<u32> = accepted.iter().map(|p| p.egg_game_id).collect();
        let low_eggs: HashSet<u32> = low_pairings.iter().map(|p| p.egg_game_id).collect();

        // —— 跨号传蛋 ——
        let mut tasks: Vec<MotherNestTask> = Vec::new();
        let mut task_eggs: HashSet<u32> = HashSet::new();
        for egg in &egg_entries {
            let egg_game_id = egg.game_id;
            if index.qualified_eggs.contains(&egg_game_id) {
                continue;
            }
            let egg_groups: Vec<i32> = egg
                .egg_groups
                .iter()
                .copied()
                .filter(|&g| is_breedable_group(g))
                .collect();
            let recommended = (input.natures_of)(egg_game_id);
            if recommended.is_empty() {
                continue;
            }
            let female_chance = gender_share_of(Some(egg), Gender::Female);
            let mut best_task: Option<MotherNestTask> = None;
            // 第一轮：普通窝就够 30% 的源号。
            for (source_idx, source) in indexes.iter().enumerate() {
                if source_idx == index_pos {
                    continue;
                }
                let Some(best_pair) = best_pair_in_account(
                    source,
                    egg_game_id,
                    &egg_groups,
                    &recommended,
                    &by_game_id,
                    input.eight_natures,
                ) else {
                    continue;
                };
                if best_pair.nature_chance < MIN_NATURE_CHANCE
                    || best_pair.nature_chance * female_chance < MIN_MOTHER_CHANCE
                {
                    continue;
                }
                let task = make_task(MakeTaskArgs {
                    target_account: account,
                    grade: input.grade,
                    egg,
                    egg_groups: &egg_groups,
                    recommended: &recommended,
                    female_chance,
                    source,
                    source_account: &source.account,
                    best_pair: &best_pair,
                    use_academy: false,
                    target_male_eggs: &index.male_eggs,
                    by_game_id: &by_game_id,
                });
                if best_task.as_ref().map_or(true, |best| {
                    is_better_task(&task, best, input.eight_natures)
                }) {
                    best_task = Some(task);
                }
            }
            // 第二轮：普通窝凑不出时，源号走学院小窝（性格 100%）。
            if input.academy_nest && best_task.is_none() && female_chance >= MIN_MOTHER_CHANCE {
                for (source_idx, source) in indexes.iter().enumerate() {
                    if source_idx == index_pos {
                        continue;
                    }
                    let Some(best_pair) = best_pair_in_account(
                        source,
                        egg_game_id,
                        &egg_groups,
                        &recommended,
                        &by_game_id,
                        input.eight_natures,
                    ) else {
                        continue;
                    };
                    if best_pair.nature_chance <= 0.0 {
                        continue;
                    }
                    let task = make_task(MakeTaskArgs {
                        target_account: account,
                        grade: input.grade,
                        egg,
                        egg_groups: &egg_groups,
                        recommended: &recommended,
                        female_chance,
                        source,
                        source_account: &source.account,
                        best_pair: &best_pair,
                        use_academy: true,
                        target_male_eggs: &index.male_eggs,
                        by_game_id: &by_game_id,
                    });
                    if best_task.as_ref().map_or(true, |best| {
                        is_better_task(&task, best, input.eight_natures)
                    }) {
                        best_task = Some(task);
                    }
                }
            }
            if let Some(task) = best_task {
                tasks.push(task);
                task_eggs.insert(egg_game_id);
            }
        }
        tasks.sort_by(|a, b| {
            b.chance
                .partial_cmp(&a.chance)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| {
                    input
                        .eight_natures
                        .contains(&b.father.nature)
                        .cmp(&input.eight_natures.contains(&a.father.nature))
                })
                .then_with(|| b.same_species.cmp(&a.same_species))
                .then_with(|| compare(&a.egg_name, &b.egg_name))
        });

        // —— 向小组求助 ——
        let mut helps: Vec<MotherHelpItem> = Vec::new();
        for egg in &egg_entries {
            let egg_game_id = egg.game_id;
            if served_eggs.contains(&egg_game_id)
                || low_eggs.contains(&egg_game_id)
                || task_eggs.contains(&egg_game_id)
                || index.qualified_eggs.contains(&egg_game_id)
            {
                continue;
            }
            let egg_groups: Vec<i32> = egg
                .egg_groups
                .iter()
                .copied()
                .filter(|&g| is_breedable_group(g))
                .collect();
            let recommended = (input.natures_of)(egg_game_id);
            if recommended.is_empty() {
                continue;
            }
            let female_chance = gender_share_of(Some(egg), Gender::Female);
            let self_pair = best_pair_in_account(
                index,
                egg_game_id,
                &egg_groups,
                &recommended,
                &by_game_id,
                input.eight_natures,
            );
            let mut best_pair = self_pair.clone();
            let mut best_source_idx: Option<usize> = self_pair.as_ref().map(|_| index_pos);
            let mut best_source_account: Option<String> =
                self_pair.as_ref().map(|_| account.clone());
            for (source_idx, source) in indexes.iter().enumerate() {
                if source_idx == index_pos {
                    continue;
                }
                if let Some(pair) = best_pair_in_account(
                    source,
                    egg_game_id,
                    &egg_groups,
                    &recommended,
                    &by_game_id,
                    input.eight_natures,
                ) {
                    if best_pair
                        .as_ref()
                        .map_or(true, |best| pair.nature_chance > best.nature_chance)
                    {
                        best_pair = Some(pair);
                        best_source_idx = Some(source_idx);
                        best_source_account = Some(source.account.clone());
                    }
                }
            }
            let Some(best_pair_ref) = best_pair.as_ref() else {
                continue;
            };
            let best_source = &indexes[best_source_idx.expect("best pair 必有来源账号")];
            let best_mother_nature = &best_source.pets[best_pair_ref.mother].nature;
            let best_father_nature = &best_source.pets[best_pair_ref.father].nature;
            let best_nature_chance = if input.academy_nest {
                1.0
            } else {
                recommended_nature_chance(best_mother_nature, best_father_nature, &recommended)
            };
            if best_nature_chance <= 0.0 {
                continue;
            }
            let nature_chances: Vec<NatureChance> = recommended
                .iter()
                .map(|nature| {
                    let chance = if input.academy_nest {
                        let carries = best_mother_nature == nature || best_father_nature == nature;
                        (if carries { 1.0 } else { 0.0 }) * female_chance
                    } else {
                        recommended_nature_chance(
                            best_mother_nature,
                            best_father_nature,
                            std::slice::from_ref(nature),
                        ) * female_chance
                    };
                    NatureChance {
                        nature: nature.clone(),
                        chance,
                    }
                })
                .collect();
            let mut group_ids = egg_groups.clone();
            group_ids.sort_unstable();
            let (mother, father) = match self_pair.as_ref() {
                Some(self_p) => {
                    let m_idx = self_p.mother;
                    let f_idx = self_p.father;
                    (
                        Some(owned_to_nest_pet(
                            &index.pets[m_idx],
                            format!("{}#{}", account, m_idx),
                            &by_game_id,
                        )),
                        Some(owned_to_nest_pet(
                            &index.pets[f_idx],
                            format!("{}#{}", account, f_idx),
                            &by_game_id,
                        )),
                    )
                }
                None => (None, None),
            };
            let (best_source_account, best_mother, best_father) =
                match (best_source_idx, best_source_account) {
                    (Some(src_idx), Some(src_account)) => {
                        let src = &indexes[src_idx];
                        (
                            Some(src_account.clone()),
                            Some(owned_to_nest_pet(
                                &src.pets[best_pair_ref.mother],
                                format!("{}#{}", src_account, best_pair_ref.mother),
                                &by_game_id,
                            )),
                            Some(owned_to_nest_pet(
                                &src.pets[best_pair_ref.father],
                                format!("{}#{}", src_account, best_pair_ref.father),
                                &by_game_id,
                            )),
                        )
                    }
                    _ => (None, None, None),
                };
            helps.push(MotherHelpItem {
                egg_game_id,
                egg_name: species_display_name(Some(egg), &egg.name),
                group_ids,
                recommended_natures: recommended.clone(),
                best_nature_chance,
                female_chance,
                mother,
                father,
                nature_chances,
                best_source_account,
                best_mother,
                best_father,
            });
        }
        let help_chance = |item: &MotherHelpItem| item.best_nature_chance * item.female_chance;
        helps.sort_by(|a, b| {
            let a_key = usize::from(a.female_chance >= 0.5);
            let b_key = usize::from(b.female_chance >= 0.5);
            a_key
                .cmp(&b_key)
                .then_with(|| {
                    help_chance(b)
                        .partial_cmp(&help_chance(a))
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .then_with(|| compare(&a.egg_name, &b.egg_name))
        });

        let gap_count = egg_entries
            .iter()
            .filter(|egg| !index.qualified_eggs.contains(&egg.game_id))
            .count();
        let nests_used = accepted.iter().map(|p| p.nests_needed).sum();
        result.push((
            account.clone(),
            MotherNestAccount {
                gap_count,
                pairings: accepted,
                tasks,
                helps,
                low_pairings,
                no_room_pairings: no_room,
                nests_used,
            },
        ));
    }
    result
}

/// 子代拿到推荐性格集合中任意一个的概率：双方同性格 0.6 / 单方带 0.3（不累加同一方）。
pub fn recommended_nature_chance(
    mother_nature: &str,
    father_nature: &str,
    recommended: &[String],
) -> f64 {
    let mut chance = 0.0;
    for nature in recommended {
        let m = mother_nature == nature;
        let f = father_nature == nature;
        if m && f {
            chance += 0.6;
        } else if m || f {
            chance += 0.3;
        }
    }
    chance
}

struct AccountIndex {
    account: String,
    pets: Vec<OwnedPet>,
    /// 目标档位母本，按蛋血脉分组；分组按首次出现顺序（Vec 保序）。
    females_by_egg: Vec<(u32, Vec<usize>)>,
    /// 目标档位公，按蛋组分组。
    males_by_group: HashMap<i32, Vec<usize>>,
    qualified_eggs: HashSet<u32>,
    male_eggs: HashSet<u32>,
    placed_keys: HashSet<String>,
    nests_used: usize,
    nests_total: usize,
}

fn egg_of(pet: &OwnedPet, by_game_id: &HashMap<u32, &Species>) -> Option<u32> {
    by_game_id
        .get(&pet.game_id)
        .and_then(|entry| entry.egg_game_id)
        .filter(|&egg| egg > 0)
}

fn groups_of(pet: &OwnedPet, by_game_id: &HashMap<u32, &Species>) -> Vec<i32> {
    by_game_id
        .get(&pet.game_id)
        .map(|entry| {
            entry
                .egg_groups
                .iter()
                .copied()
                .filter(|&g| is_breedable_group(g))
                .collect()
        })
        .unwrap_or_default()
}

fn shares_group(a: &OwnedPet, b: &OwnedPet, by_game_id: &HashMap<u32, &Species>) -> bool {
    let groups = groups_of(a, by_game_id);
    groups_of(b, by_game_id)
        .iter()
        .any(|group| groups.contains(group))
}

#[allow(clippy::too_many_arguments)]
fn build_index(
    account: &str,
    pets: &[&OwnedPet],
    by_game_id: &HashMap<u32, &Species>,
    mode: TargetMode,
    grade: TargetGrade,
    criteria: &MotherCriteria,
    natures_of: &dyn Fn(u32) -> Vec<String>,
    plan: Option<&MotherNestPlanUsage>,
) -> AccountIndex {
    let mut females_by_egg: Vec<(u32, Vec<usize>)> = Vec::new();
    let mut males_by_group: HashMap<i32, Vec<usize>> = HashMap::new();
    let mut qualified_eggs: HashSet<u32> = HashSet::new();
    let mut male_eggs: HashSet<u32> = HashSet::new();
    let pets: Vec<OwnedPet> = pets.iter().map(|pet| (*pet).clone()).collect();

    for (idx, pet) in pets.iter().enumerate() {
        let Some(egg) = egg_of(pet, by_game_id) else {
            continue;
        };
        if pet.gender == PetGender::Female
            && is_qualified_mother(pet, criteria, Some(natures_of), true)
        {
            qualified_eggs.insert(egg);
        }
        if !matches_target_grade(pet, grade, mode) {
            continue;
        }
        if pet.gender == PetGender::Female {
            match females_by_egg.iter_mut().find(|(id, _)| *id == egg) {
                Some((_, list)) => list.push(idx),
                None => females_by_egg.push((egg, vec![idx])),
            }
        } else if pet.gender == PetGender::Male {
            male_eggs.insert(egg);
            for group in groups_of(pet, by_game_id) {
                males_by_group.entry(group).or_default().push(idx);
            }
        }
    }

    let placed_keys: HashSet<String> = plan
        .map(|plan| plan.slots.iter().map(|slot| slot.pet.key.clone()).collect())
        .unwrap_or_default();
    AccountIndex {
        account: account.to_string(),
        pets,
        females_by_egg,
        males_by_group,
        qualified_eggs,
        male_eggs,
        placed_keys,
        nests_used: plan.map_or(0, |p| p.nests_used),
        nests_total: plan.map_or(0, |p| p.nests_total),
    }
}

#[derive(Debug, Clone)]
struct PairChoice {
    mother: usize,
    father: usize,
    nature_chance: f64,
    stud_gain: f64,
}

/// 该号里这只蛋可用的公（按蛋组并集去重，保留首次出现顺序）。
fn fathers_for_groups(index: &AccountIndex, egg_groups: &[i32]) -> Vec<usize> {
    let mut fathers: Vec<usize> = Vec::new();
    for group in egg_groups {
        if let Some(list) = index.males_by_group.get(group) {
            for &idx in list {
                if !fathers.contains(&idx) {
                    fathers.push(idx);
                }
            }
        }
    }
    fathers
}

#[allow(clippy::too_many_arguments)]
fn best_pair_for_egg(
    egg_game_id: u32,
    mothers: &[usize],
    index: &AccountIndex,
    by_game_id: &HashMap<u32, &Species>,
    grade: TargetGrade,
    recommended_natures: &[String],
    uncovered_cells: &HashSet<String>,
    egg_groups: &[i32],
    eight_natures: &HashSet<String>,
) -> Option<PairChoice> {
    let mut best: Option<PairChoice> = None;
    let fathers = fathers_for_groups(index, egg_groups);
    for &mother_idx in mothers {
        let mother = &index.pets[mother_idx];
        for &father_idx in &fathers {
            let father = &index.pets[father_idx];
            if mother_idx == father_idx || !shares_group(mother, father, by_game_id) {
                continue;
            }
            let nature_chance =
                recommended_nature_chance(&mother.nature, &father.nature, recommended_natures);
            if nature_chance <= 0.0 {
                continue;
            }
            let same_species = egg_of(father, by_game_id) == Some(egg_game_id);
            let mut stud_gain = 0.0;
            if same_species {
                let group_count = egg_groups
                    .iter()
                    .filter(|group| {
                        uncovered_cells.contains(&format!(
                            "{}|{}|{}",
                            group,
                            father.nature,
                            grade.as_str()
                        ))
                    })
                    .count();
                if group_count > 0 {
                    let rate = if father.nature == mother.nature {
                        0.6
                    } else {
                        0.3
                    };
                    stud_gain = rate
                        * group_count as f64
                        * gender_factor_of(by_game_id.get(&egg_game_id).copied(), Gender::Male);
                }
            }
            let candidate = PairChoice {
                mother: mother_idx,
                father: father_idx,
                nature_chance,
                stud_gain,
            };
            let better = match best.as_ref() {
                None => true,
                Some(current) => {
                    candidate.stud_gain > current.stud_gain
                        || (candidate.stud_gain == current.stud_gain
                            && candidate.nature_chance > current.nature_chance)
                        || (candidate.stud_gain == current.stud_gain
                            && candidate.nature_chance == current.nature_chance
                            && eight_natures.contains(&father.nature)
                            && !eight_natures.contains(&index.pets[current.father].nature))
                }
            };
            if better {
                best = Some(candidate);
            }
        }
    }
    best
}

fn best_pair_in_account(
    source: &AccountIndex,
    egg_game_id: u32,
    egg_groups: &[i32],
    recommended: &[String],
    by_game_id: &HashMap<u32, &Species>,
    eight_natures: &HashSet<String>,
) -> Option<PairChoice> {
    let mothers = source
        .females_by_egg
        .iter()
        .find(|(id, _)| *id == egg_game_id)
        .map(|(_, list)| list.as_slice())?;
    if mothers.is_empty() {
        return None;
    }
    let fathers = fathers_for_groups(source, egg_groups);
    let mut best: Option<PairChoice> = None;
    for &mother_idx in mothers {
        let mother = &source.pets[mother_idx];
        for &father_idx in &fathers {
            let father = &source.pets[father_idx];
            if mother_idx == father_idx || !shares_group(mother, father, by_game_id) {
                continue;
            }
            let nature_chance = if !recommended.is_empty() {
                recommended_nature_chance(&mother.nature, &father.nature, recommended)
            } else {
                1.0
            };
            if nature_chance <= 0.0 {
                continue;
            }
            let candidate = PairChoice {
                mother: mother_idx,
                father: father_idx,
                nature_chance,
                stud_gain: 0.0,
            };
            let better = match best.as_ref() {
                None => true,
                Some(current) => {
                    nature_chance > current.nature_chance
                        || (nature_chance == current.nature_chance
                            && eight_natures.contains(&father.nature)
                            && !eight_natures.contains(&source.pets[current.father].nature))
                }
            };
            if better {
                best = Some(candidate);
            }
        }
    }
    best
}

struct MakeTaskArgs<'a> {
    target_account: &'a str,
    grade: TargetGrade,
    egg: &'a Species,
    egg_groups: &'a [i32],
    recommended: &'a [String],
    female_chance: f64,
    source: &'a AccountIndex,
    source_account: &'a str,
    best_pair: &'a PairChoice,
    use_academy: bool,
    target_male_eggs: &'a HashSet<u32>,
    by_game_id: &'a HashMap<u32, &'a Species>,
}

fn make_task(args: MakeTaskArgs<'_>) -> MotherNestTask {
    let MakeTaskArgs {
        target_account,
        grade,
        egg,
        egg_groups,
        recommended,
        female_chance,
        source,
        source_account,
        best_pair,
        use_academy,
        target_male_eggs,
        by_game_id,
    } = args;
    let mut group_ids = egg_groups.to_vec();
    group_ids.sort_unstable();
    let mother_nature = &source.pets[best_pair.mother].nature;
    MotherNestTask {
        account: target_account.to_string(),
        grade,
        egg_game_id: egg.game_id,
        egg_name: species_display_name(Some(egg), &egg.name),
        group_ids,
        recommended_natures: recommended.to_vec(),
        source_account: source_account.to_string(),
        mother: owned_to_nest_pet(
            &source.pets[best_pair.mother],
            format!("{}#{}", source_account, best_pair.mother),
            by_game_id,
        ),
        father: owned_to_nest_pet(
            &source.pets[best_pair.father],
            format!("{}#{}", source_account, best_pair.father),
            by_game_id,
        ),
        nature_chance: if use_academy {
            1.0
        } else {
            best_pair.nature_chance
        },
        female_chance,
        chance: if use_academy {
            female_chance
        } else {
            best_pair.nature_chance * female_chance
        },
        academy: use_academy.then_some(true),
        academy_parent: use_academy.then(|| {
            if recommended.contains(mother_nature) {
                "mother"
            } else {
                "father"
            }
            .to_string()
        }),
        same_species: target_male_eggs.contains(&egg.game_id),
    }
}

fn is_better_task(
    task: &MotherNestTask,
    best: &MotherNestTask,
    eight_natures: &HashSet<String>,
) -> bool {
    if task.chance > best.chance {
        return true;
    }
    if task.chance < best.chance {
        return false;
    }
    let task_eight = eight_natures.contains(&task.father.nature);
    let best_eight = eight_natures.contains(&best.father.nature);
    if task_eight && !best_eight {
        return true;
    }
    if task_eight == best_eight && task.same_species && !best.same_species {
        return true;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::PetGrade;
    use crate::species::GenderRatio;
    use crate::stud_coverage::CoverageCell;
    use crate::swap_plan::make_coverage_cell;

    fn sp(
        game_id: u32,
        name: &str,
        egg_groups: Vec<i32>,
        male_capable: bool,
        male: f64,
        female: f64,
    ) -> Species {
        Species {
            key: format!("k{game_id}"),
            game_id,
            name: name.to_string(),
            number: game_id.to_string(),
            egg_game_id: Some(game_id),
            egg_groups,
            male_capable: Some(male_capable),
            gender_ratio: Some(GenderRatio { male, female }),
            ..Species::default()
        }
    }

    fn base_species() -> Vec<Species> {
        vec![
            sp(801, "喵喵", vec![6, 9], true, 5.0, 5.0),
            sp(802, "火苗", vec![12, 2], true, 8.0, 2.0),
            sp(803, "火神", vec![12, 2], true, 8.0, 2.0),
            sp(804, "云朵朵", vec![6, 9], false, 0.0, 10.0),
        ]
    }

    fn mk(game_id: u32, name: &str, gender: &str, nature: &str, account: &str) -> OwnedPet {
        OwnedPet {
            game_id,
            name: name.to_string(),
            gender: match gender {
                "公" => PetGender::Male,
                "母" => PetGender::Female,
                _ => PetGender::Unknown,
            },
            nature: nature.to_string(),
            voice_db: 100.0,
            medal_body: "大块头".to_string(),
            account: account.to_string(),
            is_shiny: false,
            ..OwnedPet::default()
        }
    }

    fn pet801(gender: &str, nature: &str, account: &str) -> OwnedPet {
        mk(801, "喵喵", gender, nature, account)
    }

    fn cell(group_id: u32, nature_name: &str, state: CoverageState) -> CoverageCell {
        make_coverage_cell(
            group_id,
            nature_name,
            TargetGrade::from(PetGrade::DaWan),
            state,
        )
    }

    fn coverage(cells: Vec<CoverageCell>) -> StudCoverageResult {
        let total = cells.len();
        StudCoverageResult {
            total,
            covered: 0,
            cells,
            group_summary: vec![],
            passed_groups: 0,
            group_count: total,
        }
    }

    fn criteria() -> MotherCriteria {
        MotherCriteria {
            voices: vec![],
            bodies: vec![],
            grades: Some(vec![TargetGrade::from(PetGrade::DaWan)]),
            target_mode: Some(TargetMode::Perfect),
            recommended_natures: true,
        }
    }

    fn plan(account: &str, nests_used: usize) -> MotherNestPlanUsage {
        MotherNestPlanUsage {
            account: account.to_string(),
            slots: vec![],
            nests_used,
            nests_total: 11,
        }
    }

    fn eight() -> HashSet<String> {
        [
            "固执", "平和", "沉默", "开朗", "踏实", "聪明", "胆小", "勇敢",
        ]
        .into_iter()
        .map(String::from)
        .collect()
    }

    fn natures_base(game_id: u32) -> Vec<String> {
        match game_id {
            801 => vec!["踏实".to_string()],
            802 => vec!["固执".to_string()],
            _ => vec![],
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn run(
        species: &[Species],
        owned: &[OwnedPet],
        academy: bool,
        natures_of: &dyn Fn(u32) -> Vec<String>,
        cov: Vec<(&str, Vec<CoverageCell>)>,
        plans: &[MotherNestPlanUsage],
        crit: &MotherCriteria,
    ) -> Vec<(String, MotherNestAccount)> {
        let cov_map: HashMap<String, StudCoverageResult> = cov
            .into_iter()
            .map(|(account, cells)| (account.to_string(), coverage(cells)))
            .collect();
        let eight = eight();
        build_mother_nest_suggestions(&MotherNestInput {
            species,
            owned,
            mode: TargetMode::Perfect,
            grade: TargetGrade::from(PetGrade::DaWan),
            criteria: crit,
            natures_of,
            coverage_by_account: &cov_map,
            plans,
            academy_nest: academy,
            eight_natures: &eight,
        })
    }

    fn account_of(result: Vec<(String, MotherNestAccount)>, account: &str) -> MotherNestAccount {
        result
            .into_iter()
            .find(|(key, _)| key == account)
            .expect("account present")
            .1
    }

    fn assert_close(actual: f64, expected: f64) {
        assert!(
            (actual - expected).abs() < 1e-9,
            "expected {expected}, got {actual}"
        );
    }

    #[test]
    fn academy_turns_single_recommended_parent_into_real_pairing() {
        let species = base_species();
        let owned = vec![pet801("母", "开朗", "甲"), pet801("公", "踏实", "甲")];
        let crit = criteria();
        let result = run(
            &species,
            &owned,
            true,
            &natures_base,
            vec![("甲", vec![cell(6, "踏实", CoverageState::Breedable)])],
            &[plan("甲", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert_eq!(account.pairings.len(), 1);
        let pairing = &account.pairings[0];
        assert_eq!(pairing.egg_name, "喵喵");
        assert_eq!(pairing.academy, Some(true));
        assert_close(pairing.nature_chance, 1.0);
        assert_close(pairing.mother_gain, 0.5);
        assert_eq!(pairing.nests_needed, 1);
        assert!(account.low_pairings.is_empty());
        assert!(account.helps.is_empty());
    }

    #[test]
    fn no_nest_room_is_kept_in_no_room_pairings() {
        let species = base_species();
        let owned = vec![
            mk(804, "云朵朵", "母", "开朗", "甲"),
            mk(804, "云朵朵", "公", "踏实", "甲"),
        ];
        let crit = criteria();
        let natures = |id: u32| {
            if id == 804 {
                vec!["踏实".to_string()]
            } else {
                vec![]
            }
        };
        let result = run(
            &species,
            &owned,
            false,
            &natures,
            vec![("甲", vec![])],
            &[plan("甲", 11)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert!(account.pairings.is_empty());
        assert_eq!(account.no_room_pairings.len(), 1);
        assert_close(account.no_room_pairings[0].mother_gain, 0.3);
    }

    #[test]
    fn cross_account_transfer_kept_even_with_local_pairing() {
        let species = base_species();
        let owned = vec![
            mk(804, "云朵朵", "母", "开朗", "甲"),
            mk(804, "云朵朵", "公", "踏实", "甲"),
            mk(804, "云朵朵", "母", "踏实", "乙"),
            mk(804, "云朵朵", "公", "踏实", "乙"),
        ];
        let crit = criteria();
        let natures = |id: u32| {
            if id == 804 {
                vec!["踏实".to_string()]
            } else {
                vec![]
            }
        };
        let result = run(
            &species,
            &owned,
            false,
            &natures,
            vec![("甲", vec![]), ("乙", vec![])],
            &[plan("甲", 0), plan("乙", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert_eq!(account.pairings.len(), 1);
        let task = account
            .tasks
            .iter()
            .find(|t| t.egg_game_id == 804)
            .expect("task 804");
        assert_eq!(task.source_account, "乙");
    }

    #[test]
    fn default_without_academy_lists_low_probability_pairing() {
        let species = base_species();
        let owned = vec![pet801("母", "开朗", "甲"), pet801("公", "踏实", "甲")];
        let crit = criteria();
        let result = run(
            &species,
            &owned,
            false,
            &natures_base,
            vec![("甲", vec![cell(6, "踏实", CoverageState::Breedable)])],
            &[plan("甲", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert!(account.pairings.is_empty());
        assert_eq!(account.low_pairings.len(), 1);
        assert_close(account.low_pairings[0].mother_gain, 0.15);
    }

    #[test]
    fn donor_with_one_recommended_parent_uses_academy() {
        let species = base_species();
        let owned = vec![
            pet801("公", "固执", "甲"),
            pet801("母", "开朗", "乙"),
            pet801("公", "固执", "乙"),
        ];
        let crit = criteria();
        let natures = |id: u32| {
            if id == 801 {
                vec!["固执".to_string()]
            } else {
                vec![]
            }
        };
        let result = run(
            &species,
            &owned,
            true,
            &natures,
            vec![("甲", vec![]), ("乙", vec![])],
            &[plan("甲", 0), plan("乙", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        let task = account.tasks.iter().find(|t| t.egg_game_id == 801).unwrap();
        assert_eq!(task.academy, Some(true));
        assert_close(task.nature_chance, 1.0);
        assert_close(task.female_chance, 0.5);
        assert_close(task.chance, 0.5);
    }

    #[test]
    fn unqualified_mother_body_gives_no_local_line() {
        let species = base_species();
        let mut mother = pet801("母", "开朗", "甲");
        mother.medal_body = "小不点".to_string();
        mother.voice_db = 60.0;
        let owned = vec![mother, mk(802, "火苗", "公", "固执", "甲")];
        let crit = criteria();
        let result = run(
            &species,
            &owned,
            false,
            &natures_base,
            vec![("甲", vec![cell(6, "踏实", CoverageState::Breedable)])],
            &[plan("甲", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert!(account.pairings.is_empty());
    }

    #[test]
    fn already_qualified_mother_suppresses_line() {
        let species = base_species();
        let owned = vec![pet801("母", "踏实", "甲"), pet801("公", "踏实", "甲")];
        let crit = criteria();
        let result = run(
            &species,
            &owned,
            false,
            &natures_base,
            vec![("甲", vec![cell(6, "踏实", CoverageState::Breedable)])],
            &[plan("甲", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert!(account.pairings.is_empty());
    }

    #[test]
    fn donor_reaching_thirty_percent_triggers_transfer() {
        let species = base_species();
        let owned = vec![
            pet801("公", "固执", "甲"),
            pet801("母", "固执", "乙"),
            pet801("公", "固执", "乙"),
        ];
        let crit = criteria();
        let natures = |id: u32| {
            if id == 801 {
                vec!["固执".to_string()]
            } else {
                vec![]
            }
        };
        let result = run(
            &species,
            &owned,
            false,
            &natures,
            vec![
                ("甲", vec![cell(6, "固执", CoverageState::Breedable)]),
                ("乙", vec![]),
            ],
            &[plan("甲", 0), plan("乙", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert!(account.pairings.is_empty());
        let task = account.tasks.iter().find(|t| t.egg_game_id == 801).unwrap();
        assert_eq!(task.source_account, "乙");
        assert_close(task.nature_chance, 0.6);
        assert_close(task.female_chance, 0.5);
        assert_close(task.chance, 0.3);
    }

    #[test]
    fn transfer_tasks_are_not_truncated_to_five() {
        let species: Vec<Species> = (0..6)
            .map(|index| {
                sp(
                    820 + index,
                    &format!("多蛋{index}"),
                    vec![6],
                    true,
                    5.0,
                    5.0,
                )
            })
            .collect();
        let mut owned = vec![mk(820, "多蛋0", "公", "固执", "甲")];
        for i in 0..6 {
            owned.push(mk(820 + i, &format!("多蛋{i}"), "母", "固执", "乙"));
            owned.push(mk(820 + i, &format!("多蛋{i}"), "公", "固执", "乙"));
        }
        let crit = criteria();
        let natures = |id: u32| {
            if (820..=825).contains(&id) {
                vec!["固执".to_string()]
            } else {
                vec![]
            }
        };
        let cells = (0..6)
            .map(|_| cell(6, "固执", CoverageState::Breedable))
            .collect();
        let result = run(
            &species,
            &owned,
            false,
            &natures,
            vec![("甲", cells), ("乙", vec![])],
            &[plan("甲", 0), plan("乙", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert_eq!(account.tasks.len(), 6);
        let got: HashSet<u32> = account.tasks.iter().map(|t| t.egg_game_id).collect();
        let expected: HashSet<u32> = (820..=825).collect();
        assert_eq!(got, expected);
    }

    #[test]
    fn two_to_eight_egg_falls_back_to_help_even_with_academy() {
        let species = base_species();
        let owned = vec![
            mk(802, "火苗", "公", "固执", "甲"),
            mk(802, "火苗", "母", "固执", "乙"),
            mk(802, "火苗", "公", "固执", "乙"),
        ];
        let crit = criteria();
        let result = run(
            &species,
            &owned,
            true,
            &natures_base,
            vec![("甲", vec![]), ("乙", vec![])],
            &[plan("甲", 0), plan("乙", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert!(account.tasks.is_empty());
        let help = account.helps.iter().find(|h| h.egg_game_id == 802).unwrap();
        assert_close(help.best_nature_chance, 1.0);
        assert_close(help.female_chance, 0.2);
        assert_eq!(
            help.nature_chances,
            vec![NatureChance {
                nature: "固执".to_string(),
                chance: 0.2,
            }]
        );
        assert_eq!(help.best_source_account.as_deref(), Some("乙"));
        assert_eq!(help.best_mother.as_ref().unwrap().account, "乙");
        assert_eq!(help.best_father.as_ref().unwrap().account, "乙");
    }

    #[test]
    fn female_only_egg_with_academy_reaches_full_mother_gain() {
        let species = base_species();
        let owned = vec![
            mk(804, "云朵朵", "母", "开朗", "甲"),
            mk(804, "云朵朵", "公", "踏实", "甲"),
        ];
        let crit = criteria();
        let natures = |id: u32| {
            if id == 804 {
                vec!["踏实".to_string()]
            } else {
                vec![]
            }
        };
        let result = run(
            &species,
            &owned,
            true,
            &natures,
            vec![("甲", vec![])],
            &[plan("甲", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert_eq!(account.pairings.len(), 1);
        assert_eq!(account.pairings[0].academy, Some(true));
        assert_close(account.pairings[0].nature_chance, 1.0);
        assert_close(account.pairings[0].mother_gain, 1.0);
        assert!(account.low_pairings.is_empty());
        assert!(account.helps.is_empty());
    }

    #[test]
    fn only_donor_pairs_at_or_above_thirty_percent_are_used() {
        let species = base_species();
        let owned = vec![
            pet801("公", "固执", "甲"),
            pet801("母", "开朗", "乙"),
            pet801("公", "固执", "乙"),
            pet801("母", "固执", "丙"),
            pet801("公", "固执", "丙"),
        ];
        let crit = criteria();
        let natures = |id: u32| {
            if id == 801 {
                vec!["固执".to_string()]
            } else {
                vec![]
            }
        };
        let result = run(
            &species,
            &owned,
            false,
            &natures,
            vec![("甲", vec![])],
            &[plan("甲", 0), plan("乙", 0), plan("丙", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        let task = account.tasks.iter().find(|t| t.egg_game_id == 801).unwrap();
        assert_eq!(task.source_account, "丙");
        assert_close(task.nature_chance, 0.6);
        assert_close(task.chance, 0.3);
    }

    #[test]
    fn equal_chance_prefers_eight_great_nature_father() {
        let species = base_species();
        let owned = vec![
            pet801("公", "固执", "甲"),
            pet801("母", "沉默", "乙"),
            pet801("公", "忧郁", "乙"),
            pet801("公", "沉默", "乙"),
        ];
        let crit = criteria();
        let natures = |id: u32| {
            if id == 801 {
                vec!["沉默".to_string(), "忧郁".to_string()]
            } else {
                vec![]
            }
        };
        let result = run(
            &species,
            &owned,
            false,
            &natures,
            vec![("甲", vec![]), ("乙", vec![])],
            &[plan("甲", 0), plan("乙", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        let task = account.tasks.iter().find(|t| t.egg_game_id == 801).unwrap();
        assert_eq!(task.father.nature, "沉默");
        assert_close(task.nature_chance, 0.6);
    }

    #[test]
    fn non_eight_parent_is_soft_preference_only() {
        let species = base_species();
        let owned = vec![
            pet801("公", "固执", "甲"),
            pet801("母", "忧郁", "乙"),
            pet801("公", "忧郁", "乙"),
        ];
        let crit = criteria();
        let natures = |id: u32| {
            if id == 801 {
                vec!["忧郁".to_string()]
            } else {
                vec![]
            }
        };
        let result = run(
            &species,
            &owned,
            false,
            &natures,
            vec![("甲", vec![]), ("乙", vec![])],
            &[plan("甲", 0), plan("乙", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        let task = account.tasks.iter().find(|t| t.egg_game_id == 801).unwrap();
        assert_eq!(task.father.nature, "忧郁");
        assert_close(task.nature_chance, 0.6);
    }

    #[test]
    fn help_only_lists_eggs_with_a_mother_already_owned() {
        let species = base_species();
        let owned = vec![mk(802, "火苗", "公", "固执", "甲")];
        let crit = criteria();
        let result = run(
            &species,
            &owned,
            false,
            &natures_base,
            vec![("甲", vec![])],
            &[plan("甲", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert!(account.helps.is_empty());
    }

    #[test]
    fn recommendation_switch_only_affects_mother_criteria_not_pairing_selection() {
        let species = base_species();
        let owned = vec![
            pet801("母", "开朗", "甲"),
            pet801("公", "踏实", "甲"),
            mk(802, "火苗", "公", "固执", "甲"),
            mk(802, "火苗", "母", "开朗", "乙"),
            mk(802, "火苗", "公", "固执", "乙"),
        ];
        let crit = MotherCriteria {
            recommended_natures: false,
            ..criteria()
        };
        let result = run(
            &species,
            &owned,
            false,
            &natures_base,
            vec![("甲", vec![])],
            &[plan("甲", 0), plan("乙", 0)],
            &crit,
        );
        let account = account_of(result, "甲");
        assert!(account.pairings.is_empty());
        let help = account.helps.iter().find(|h| h.egg_game_id == 802).unwrap();
        assert_close(help.best_nature_chance, 0.3);
        assert_close(help.female_chance, 0.2);
    }
}
