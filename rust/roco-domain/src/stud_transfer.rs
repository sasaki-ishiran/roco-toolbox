//! 种公阵列的跨号补缺（对应 `src/domain/studTransfer.ts`）。
//!
//! 单账号视角下矩阵出现缺口时，回答「其他号能不能出这颗蛋」：
//! 只给配对（母 × 公），不估孵化次数、不算补格数、不做成本排序。
//! 成体不能传，所以候选一律是「在源号配出蛋 → 把蛋传过来孵」。
//!
//! 口径与需求中心一致：父母双方都要满足当前档位，至少一方带目标性格；
//! 双亲同为目标性格 60%，单方 30%（学院小窝 100% 不在本模块建模）。
//! 蛋物种必须能出公（`maleCapable === true`），否则孵不出种公。

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::demand_criteria::{matches_parent_grade, DemandCriteria};
use crate::eggs::is_breedable_group;
use crate::pet_filters::{
    is_single_medal, target_body_of_grade, target_voice_of_grade, OwnedPet, PetGender, TargetGrade,
};
use crate::species::Species;

/// 一个缺口格：蛋组 + 目标性格。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferCell {
    pub group_id: u32,
    pub nature_name: String,
}

/// 源号能出的一颗蛋及一对亲本。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudTransferPair {
    pub account: String,
    /// 蛋物种（母本所在的蛋血脉）。
    pub egg_game_id: u32,
    pub mother_game_id: u32,
    pub mother_name: String,
    pub mother_nature: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mother_capture_id: Option<String>,
    pub father_game_id: u32,
    pub father_name: String,
    pub father_nature: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub father_capture_id: Option<String>,
    /// 遗传目标性格的概率：双亲同性格 0.6，单方 0.3。
    pub chance: f64,
    /// 这颗蛋覆盖的蛋组（双蛋组会有两个）。
    pub group_ids: Vec<i32>,
}

/// 当前档位对应的亲本口径：体型 + 声音。
fn parent_criteria_of(grade: TargetGrade) -> DemandCriteria {
    let voice = target_voice_of_grade(grade);
    let single = is_single_medal(grade);
    let voice_target = match voice {
        Some("婉转声") => {
            if single {
                "婉转声"
            } else {
                "+100"
            }
        }
        Some("粗嗓门") => {
            if single {
                "粗嗓门"
            } else {
                "-100"
            }
        }
        Some("+100") => "+100",
        Some("-100") => "-100",
        _ => "",
    };
    DemandCriteria {
        egg_game_id: 0,
        nature: String::new(),
        gender: String::new(),
        body: target_body_of_grade(grade)
            .map(|body| body.as_str().to_string())
            .unwrap_or_default(),
        voice: voice_target.to_string(),
    }
}

#[derive(Debug, Default)]
struct AccountIndex {
    /// key = 蛋物种 id（母本蛋血脉）；value = 全局 pets 下标。
    females_by_egg: HashMap<u32, Vec<usize>>,
    /// key = 蛋组 id；value = 全局 pets 下标。
    males_by_group: HashMap<i32, Vec<usize>>,
}

fn build_index(
    pets: &[OwnedPet],
    pet_indices: &[usize],
    grade: TargetGrade,
    species_by_game_id: &HashMap<u32, &Species>,
) -> AccountIndex {
    let criterion = parent_criteria_of(grade);
    let mut index = AccountIndex::default();
    for &pet_index in pet_indices {
        let pet = &pets[pet_index];
        if !matches_parent_grade(pet, &criterion) {
            continue;
        }
        let Some(entry) = species_by_game_id.get(&pet.game_id).copied() else {
            continue;
        };
        match pet.gender {
            PetGender::Female => {
                let egg_game_id = entry
                    .egg_game_id
                    .filter(|id| *id > 0)
                    .unwrap_or(entry.game_id);
                index
                    .females_by_egg
                    .entry(egg_game_id)
                    .or_default()
                    .push(pet_index);
            }
            PetGender::Male => {
                for &group in &entry.egg_groups {
                    if is_breedable_group(group) {
                        index
                            .males_by_group
                            .entry(group)
                            .or_default()
                            .push(pet_index);
                    }
                }
            }
            PetGender::Unknown => {}
        }
    }
    index
}

fn better_pair(candidate: Option<&StudTransferPair>, next: &StudTransferPair) -> bool {
    let Some(candidate) = candidate else {
        return true;
    };
    if next.chance != candidate.chance {
        return next.chance > candidate.chance;
    }
    // 同概率时优先双蛋组（一颗蛋能同时补两个组）
    next.group_ids.len() > candidate.group_ids.len()
}

fn pairs_for_account(
    account: &str,
    index: &AccountIndex,
    pets: &[OwnedPet],
    cell: &TransferCell,
    egg_species: &[&Species],
) -> Vec<StudTransferPair> {
    let mut result: Vec<StudTransferPair> = Vec::new();
    for egg in egg_species {
        let groups: Vec<i32> = egg
            .egg_groups
            .iter()
            .copied()
            .filter(|group| is_breedable_group(*group))
            .collect();
        let hits_group = groups
            .iter()
            .any(|group| u32::try_from(*group).ok() == Some(cell.group_id));
        if !hits_group {
            continue;
        }
        let Some(mothers) = index.females_by_egg.get(&egg.game_id) else {
            continue;
        };
        if mothers.is_empty() {
            continue;
        }
        let mut fathers: Vec<usize> = Vec::new();
        let mut seen: HashSet<usize> = HashSet::new();
        for group in &groups {
            let Some(list) = index.males_by_group.get(group) else {
                continue;
            };
            for &father_index in list {
                if seen.insert(father_index) {
                    fathers.push(father_index);
                }
            }
        }
        if fathers.is_empty() {
            continue;
        }

        // 同一个号的同一种蛋只留一条（哪只母本上场没区别，用户按蛋选）。
        let mut best: Option<StudTransferPair> = None;
        for &mother_index in mothers {
            let mother = &pets[mother_index];
            for &father_index in &fathers {
                let father = &pets[father_index];
                let mother_hit = mother.nature == cell.nature_name;
                let father_hit = father.nature == cell.nature_name;
                if !mother_hit && !father_hit {
                    continue;
                }
                let next = StudTransferPair {
                    account: account.to_string(),
                    egg_game_id: egg.game_id,
                    mother_game_id: mother.game_id,
                    mother_name: mother.name.clone(),
                    mother_nature: mother.nature.clone(),
                    mother_capture_id: mother.capture_id.clone(),
                    father_game_id: father.game_id,
                    father_name: father.name.clone(),
                    father_nature: father.nature.clone(),
                    father_capture_id: father.capture_id.clone(),
                    chance: if mother_hit && father_hit { 0.6 } else { 0.3 },
                    group_ids: groups.clone(),
                };
                if better_pair(best.as_ref(), &next) {
                    best = Some(next);
                }
            }
        }
        if let Some(pair) = best {
            if let Some(current) = result
                .iter_mut()
                .find(|item| item.egg_game_id == pair.egg_game_id)
            {
                if better_pair(Some(current), &pair) {
                    *current = pair;
                }
            } else {
                result.push(pair);
            }
        }
    }
    result
}

fn set_result(
    result: &mut Vec<(String, Vec<StudTransferPair>)>,
    key: String,
    pairs: Vec<StudTransferPair>,
) {
    if let Some((_, existing)) = result
        .iter_mut()
        .find(|(existing_key, _)| *existing_key == key)
    {
        *existing = pairs;
    } else {
        result.push((key, pairs));
    }
}

/// 对每个缺口格，列出每个源号能出的**所有蛋**（同一号同一种蛋去重，保留最高概率的一对）。
///
/// 返回保持 TS `Map` 插入顺序的 `(key, pairs)` 列表，key = `"{groupId}::{natureName}"`；
/// 没有可补的格不出现。pairs 按概率降序 → 账号名（Unicode 码点序，近似 localeCompare）→ 蛋物种 id 升序。
/// 同一 key 重复出现时覆盖原值并保留首次位置（与 `Map.set` 一致）。
pub fn transfer_pairs_for_cells(
    pets: &[OwnedPet],
    cells: &[TransferCell],
    grade: TargetGrade,
    species: &[Species],
) -> Vec<(String, Vec<StudTransferPair>)> {
    let mut result = transfer_pairs_in_source_order(pets, cells, grade, species);
    for (_, pairs) in &mut result {
        pairs.sort_by(|a, b| {
            b.chance
                .partial_cmp(&a.chance)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.account.cmp(&b.account))
                .then_with(|| a.egg_game_id.cmp(&b.egg_game_id))
        });
    }
    result
}

/// Leave final stable sorting to the host when localeCompare is available.
pub fn transfer_pairs_in_source_order(
    pets: &[OwnedPet],
    cells: &[TransferCell],
    grade: TargetGrade,
    species: &[Species],
) -> Vec<(String, Vec<StudTransferPair>)> {
    let species_by_game_id: HashMap<u32, &Species> =
        species.iter().map(|entry| (entry.game_id, entry)).collect();

    let mut by_account: Vec<(String, Vec<usize>)> = Vec::new();
    for (pet_index, pet) in pets.iter().enumerate() {
        match by_account
            .iter_mut()
            .find(|(account, _)| account == &pet.account)
        {
            Some((_, indices)) => indices.push(pet_index),
            None => by_account.push((pet.account.clone(), vec![pet_index])),
        }
    }
    let indexes: Vec<AccountIndex> = by_account
        .iter()
        .map(|(_, indices)| build_index(pets, indices, grade, &species_by_game_id))
        .collect();

    let egg_species: Vec<&Species> = species
        .iter()
        .filter(|entry| {
            let egg_game_id = entry
                .egg_game_id
                .filter(|id| *id > 0)
                .unwrap_or(entry.game_id);
            egg_game_id == entry.game_id && entry.male_capable == Some(true)
        })
        .collect();

    let mut result: Vec<(String, Vec<StudTransferPair>)> = Vec::new();
    for cell in cells {
        let mut pairs: Vec<StudTransferPair> = Vec::new();
        for ((account, _), index) in by_account.iter().zip(indexes.iter()) {
            pairs.extend(pairs_for_account(account, index, pets, cell, &egg_species));
        }
        if pairs.is_empty() {
            continue;
        }
        set_result(
            &mut result,
            format!("{}::{}", cell.group_id, cell.nature_name),
            pairs,
        );
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::{PetGrade, SingleMedal};

    fn species() -> Vec<Species> {
        vec![
            Species {
                key: "fire".to_string(),
                game_id: 101,
                name: "火花".to_string(),
                number: "101".to_string(),
                egg_game_id: Some(101),
                egg_groups: vec![2],
                male_capable: Some(true),
                stage: Some(1),
                ..Default::default()
            },
            Species {
                key: "fire-evolved".to_string(),
                game_id: 102,
                name: "火神".to_string(),
                number: "102".to_string(),
                egg_game_id: Some(101),
                egg_groups: vec![2],
                stage: Some(3),
                ..Default::default()
            },
            Species {
                key: "sea".to_string(),
                game_id: 201,
                name: "海枝枝".to_string(),
                number: "201".to_string(),
                egg_game_id: Some(201),
                egg_groups: vec![2, 6],
                male_capable: Some(true),
                stage: Some(1),
                ..Default::default()
            },
            Species {
                key: "sea-evolved".to_string(),
                game_id: 202,
                name: "海枝枝进化".to_string(),
                number: "202".to_string(),
                egg_game_id: Some(201),
                egg_groups: vec![2, 6],
                stage: Some(2),
                ..Default::default()
            },
            Species {
                key: "female-only".to_string(),
                game_id: 301,
                name: "纯母兽".to_string(),
                number: "301".to_string(),
                egg_game_id: Some(301),
                egg_groups: vec![2],
                male_capable: Some(false),
                stage: Some(1),
                ..Default::default()
            },
        ]
    }

    fn pet(game_id: u32, gender: PetGender, nature: &str, account: &str) -> OwnedPet {
        OwnedPet {
            game_id,
            name: "x".to_string(),
            gender,
            nature: nature.to_string(),
            voice_db: 100.0,
            medal_body: "大块头".to_string(),
            account: account.to_string(),
            ..Default::default()
        }
    }

    fn cell(group_id: u32, nature: &str) -> TransferCell {
        TransferCell {
            group_id,
            nature_name: nature.to_string(),
        }
    }

    fn find<'a>(
        map: &'a [(String, Vec<StudTransferPair>)],
        key: &str,
    ) -> Option<&'a Vec<StudTransferPair>> {
        map.iter().find(|(k, _)| k == key).map(|(_, pairs)| pairs)
    }

    #[test]
    fn each_source_account_gets_only_its_highest_chance_pair() {
        let pets = vec![
            pet(101, PetGender::Female, "固执", "小号A"),
            pet(102, PetGender::Male, "开朗", "小号A"),
            pet(102, PetGender::Male, "固执", "小号A"),
            pet(101, PetGender::Female, "开朗", "小号B"),
            pet(102, PetGender::Male, "开朗", "小号B"),
        ];
        let map = transfer_pairs_for_cells(
            &pets,
            &[cell(2, "固执")],
            TargetGrade::from(PetGrade::DaWan),
            &species(),
        );
        let pairs = find(&map, "2::固执").unwrap();
        assert_eq!(pairs.len(), 1);
        assert_eq!(pairs[0].account, "小号A");
        assert_eq!(pairs[0].chance, 0.6);
        assert_eq!(pairs[0].father_nature, "固执");
        assert_eq!(pairs[0].father_game_id, 102);
        assert_eq!(pairs[0].egg_game_id, 101);
    }

    #[test]
    fn dual_group_species_can_fill_both_groups() {
        let pets = vec![
            pet(201, PetGender::Female, "固执", "小号A"),
            pet(101, PetGender::Male, "固执", "小号A"),
        ];
        let map = transfer_pairs_for_cells(
            &pets,
            &[cell(2, "固执"), cell(6, "固执")],
            TargetGrade::from(PetGrade::DaWan),
            &species(),
        );
        assert_eq!(map.len(), 2);
        for key in ["2::固执", "6::固执"] {
            let pairs = find(&map, key).unwrap();
            assert_eq!(pairs.len(), 1);
            assert_eq!(pairs[0].account, "小号A");
            assert_eq!(pairs[0].group_ids, vec![2, 6]);
            assert_eq!(pairs[0].egg_game_id, 201);
            assert_eq!(pairs[0].father_game_id, 101);
        }
    }

    #[test]
    fn multiple_accounts_sorted_by_chance_desc() {
        let pets = vec![
            pet(101, PetGender::Female, "固执", "小号A"),
            pet(102, PetGender::Male, "开朗", "小号A"),
            pet(101, PetGender::Female, "固执", "小号B"),
            pet(102, PetGender::Male, "固执", "小号B"),
        ];
        let map = transfer_pairs_for_cells(
            &pets,
            &[cell(2, "固执")],
            TargetGrade::from(PetGrade::DaWan),
            &species(),
        );
        let pairs = find(&map, "2::固执").unwrap();
        let accounts: Vec<&str> = pairs.iter().map(|pair| pair.account.as_str()).collect();
        assert_eq!(accounts, vec!["小号B", "小号A"]);
        assert_eq!(pairs[0].chance, 0.6);
        assert_eq!(pairs[1].chance, 0.3);
    }

    #[test]
    fn different_eggs_in_one_account_are_listed_but_same_egg_is_deduped() {
        let pets = vec![
            pet(101, PetGender::Female, "固执", "小号A"),
            pet(101, PetGender::Female, "固执", "小号A"),
            pet(102, PetGender::Male, "固执", "小号A"),
            pet(201, PetGender::Female, "固执", "小号A"),
        ];
        let map = transfer_pairs_for_cells(
            &pets,
            &[cell(2, "固执")],
            TargetGrade::from(PetGrade::DaWan),
            &species(),
        );
        let pairs = find(&map, "2::固执").unwrap();
        assert_eq!(pairs.len(), 2);
        let mut egg_ids: Vec<u32> = pairs.iter().map(|pair| pair.egg_game_id).collect();
        egg_ids.sort_unstable();
        assert_eq!(egg_ids, vec![101, 201]);
    }

    #[test]
    fn unqualified_parents_and_female_only_species_do_not_count() {
        let mut bad_voice = pet(101, PetGender::Female, "固执", "甲");
        bad_voice.voice_db = 0.0;
        let pets = vec![
            bad_voice,
            pet(102, PetGender::Male, "固执", "甲"),
            pet(301, PetGender::Female, "固执", "甲"),
            pet(102, PetGender::Male, "固执", "甲"),
        ];
        let map = transfer_pairs_for_cells(
            &pets,
            &[cell(2, "固执")],
            TargetGrade::from(PetGrade::DaWan),
            &species(),
        );
        assert!(map.is_empty());
    }

    #[test]
    fn single_medal_grade_uses_its_own_parent_criteria() {
        // 单牌 +100：只要求声音满分，不要求体型；单牌大块头：只要求体型，不限声音。
        let mut pet_loud_small = pet(101, PetGender::Female, "固执", "甲");
        pet_loud_small.medal_body = "小不点".to_string();
        pet_loud_small.voice_db = 100.0;
        let father = pet(102, PetGender::Male, "固执", "甲");
        let pets = vec![pet_loud_small, father];
        let plus100 = transfer_pairs_for_cells(
            &pets,
            &[cell(2, "固执")],
            TargetGrade::Single(SingleMedal::Plus100),
            &species(),
        );
        assert_eq!(find(&plus100, "2::固执").unwrap().len(), 1);

        let mut quiet_big = pet(201, PetGender::Female, "固执", "乙");
        quiet_big.voice_db = 0.0;
        let pets = vec![quiet_big, pet(101, PetGender::Male, "固执", "乙")];
        let big_body = transfer_pairs_for_cells(
            &pets,
            &[cell(2, "固执")],
            TargetGrade::Single(SingleMedal::BigBody),
            &species(),
        );
        assert_eq!(find(&big_body, "2::固执").unwrap().len(), 1);
    }
}
