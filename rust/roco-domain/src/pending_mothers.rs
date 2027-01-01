//! 待补母本（移植自 `src/domain/pendingMothers.ts`）。
//!
//! 方向固定为「当前号 → 别的号」：从当前号已有的母本里挑出能配这张种公卡、子代达标、
//! 且别的号还缺这颗蛋母本的个体。

use crate::eggs::is_breedable_group;
use crate::pet_filters::{breeding_body_grade_of, OwnedPet};
use crate::species::Species;
use serde::{Deserialize, Serialize};

/// 一条待补母本建议。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingMother {
    pub pet: OwnedPet,
    pub egg_game_id: u32,
    pub group_ids: Vec<i32>,
    pub targets: Vec<String>,
}

/// 待补母本输入。
pub struct PendingMotherInput<'a> {
    pub stud_game_ids: &'a [Option<u32>],
    pub stud_voice_dbs: &'a [Option<f64>],
    pub stud_natures: &'a [Option<String>],
    /// 当前配窝卡卡头的子代平均分贝；`None` 表示不筛声音。
    pub target_voice_db: Option<f64>,
    /// 当前配窝卡母本的体型档（大块头 / 小不点）；空串表示不筛体型。
    pub target_body: &'a str,
    pub current_account: &'a str,
    pub current_pets: &'a [OwnedPet],
    pub all_pets: &'a [OwnedPet],
    pub species: &'a [Species],
}

fn push_unique<T: PartialEq>(values: &mut Vec<T>, value: T) {
    if !values.contains(&value) {
        values.push(value);
    }
}

/// 计算当前号可以传给别的号的待补母本（保持当前号背包顺序；一颗蛋只列第一只达标的）。
pub fn pending_mothers_for_studs(input: &PendingMotherInput<'_>) -> Vec<PendingMother> {
    let species_by_game_id: std::collections::HashMap<u32, &Species> = input
        .species
        .iter()
        .map(|entry| (entry.game_id, entry))
        .collect();

    let mut stud_groups: Vec<i32> = Vec::new();
    for game_id in input.stud_game_ids.iter().flatten() {
        let Some(entry) = species_by_game_id.get(game_id) else {
            continue;
        };
        for group_id in &entry.egg_groups {
            if is_breedable_group(*group_id) {
                push_unique(&mut stud_groups, *group_id);
            }
        }
    }
    if stud_groups.is_empty() {
        return Vec::new();
    }

    let father_voices: Vec<f64> = input
        .stud_voice_dbs
        .iter()
        .flatten()
        .copied()
        .filter(|voice| voice.is_finite())
        .collect();

    let recommended_natures_of = |egg_game_id: u32| -> Vec<String> {
        let Some(egg) = species_by_game_id.get(&egg_game_id) else {
            return Vec::new();
        };
        if let Some(list) = &egg.egg_recommended_natures {
            if !list.is_empty() {
                return list.clone();
            }
        }
        egg.recommended_natures.clone().unwrap_or_default()
    };

    // 每个号已经有母本的蛋。
    let mut mother_eggs_by_account: std::collections::HashMap<&str, Vec<u32>> =
        std::collections::HashMap::new();
    for pet in input.all_pets {
        if pet.gender != crate::pet_filters::PetGender::Female {
            continue;
        }
        let Some(egg_game_id) = species_by_game_id
            .get(&pet.game_id)
            .and_then(|entry| entry.egg_game_id)
        else {
            continue;
        };
        let eggs = mother_eggs_by_account
            .entry(pet.account.as_str())
            .or_default();
        push_unique(eggs, egg_game_id);
    }
    let mut other_accounts: Vec<&str> = Vec::new();
    for pet in input.all_pets {
        push_unique(&mut other_accounts, pet.account.as_str());
    }
    let other_accounts: Vec<&str> = other_accounts
        .into_iter()
        .filter(|account| *account != input.current_account)
        .collect();

    let mut result = Vec::new();
    let mut used_eggs: Vec<u32> = Vec::new();
    for pet in input.current_pets {
        if pet.gender != crate::pet_filters::PetGender::Female {
            continue;
        }
        let Some(entry) = species_by_game_id.get(&pet.game_id) else {
            continue;
        };
        let Some(egg_game_id) = entry.egg_game_id else {
            continue;
        };
        if used_eggs.contains(&egg_game_id) {
            continue;
        }

        let shared_group_ids: Vec<i32> = entry
            .egg_groups
            .iter()
            .copied()
            .filter(|group_id| is_breedable_group(*group_id) && stud_groups.contains(group_id))
            .collect();
        if shared_group_ids.is_empty() {
            continue;
        }

        if !input.target_body.is_empty() {
            let body = breeding_body_grade_of(pet).map(|body| body.as_str());
            if body != Some(input.target_body) {
                continue;
            }
        }

        let recommended = recommended_natures_of(egg_game_id);
        if !recommended.is_empty() {
            if !recommended.contains(&pet.nature) {
                continue;
            }
            let stud_natures: Vec<&str> = input
                .stud_natures
                .iter()
                .filter_map(|nature| nature.as_deref())
                .filter(|nature| !nature.is_empty())
                .collect();
            if !stud_natures.is_empty()
                && !stud_natures
                    .iter()
                    .all(|nature| recommended.iter().any(|item| item == nature))
            {
                continue;
            }
        }

        if let Some(target_voice_db) = input.target_voice_db {
            if !father_voices.is_empty() {
                let best_child_voice = father_voices
                    .iter()
                    .map(|voice| ((voice + pet.voice_db) / 2.0).trunc())
                    .fold(f64::NEG_INFINITY, f64::max);
                if best_child_voice < target_voice_db {
                    continue;
                }
            }
        }

        let targets: Vec<String> = other_accounts
            .iter()
            .filter(|account| {
                !mother_eggs_by_account
                    .get(*account)
                    .map(|eggs| eggs.contains(&egg_game_id))
                    .unwrap_or(false)
            })
            .map(|account| (*account).to_string())
            .collect();
        if targets.is_empty() {
            continue;
        }

        used_eggs.push(egg_game_id);
        result.push(PendingMother {
            pet: pet.clone(),
            egg_game_id,
            group_ids: shared_group_ids,
            targets,
        });
    }
    result
}
