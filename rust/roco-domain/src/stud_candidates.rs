//! 种公缺口格的候选种公（对应 `src/domain/studCandidates.ts`）。
//!
//! 格子里的性格已经锁定，所以这里不按性格排序，只回答「这一格能拿谁当种公、怎么拿到」：
//! - `own`（TS `self`）：本号的配窝方案里已经有补这一格的线（父本就在本号）；
//! - `transfer`：别的号方案里有这一格，蛋传过来孵；
//! - `help`（TS `none`）：谁都没排上这一格。
//!
//! 权重（悬浮窗默认展示谁、列表怎么排）：能配 > 能跨号传 > 只能求助，再看能覆盖几个真实蛋组、
//! 手里有几只同种公。性格不参与权重。
//!
//! 入参直接使用真实的 [`NestPlan`] / [`NestPairing`] / [`NestPet`]，与 TS 读取同一份配窝结果。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::eggs::is_breedable_group;
use crate::nest_plan::NestPlan;
use crate::pet_filters::{OwnedPet, PetGender, TargetGrade};
use crate::species::{species_display_name, Species};
use crate::stud_matrix::stud_matrix_pet_key;
use crate::stud_priority::priority_stud_rank;

/// 种公缺口的一格：蛋组 + 性格 + 档位。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudGapCell {
    pub group_id: u32,
    pub nature_name: String,
    pub grade: TargetGrade,
}

/// 获得种公的路线；JSON 值与 TS 的 `route` 字面量一致（`self` / `transfer` / `none`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum StudRoute {
    #[serde(rename = "self")]
    Own,
    #[serde(rename = "transfer")]
    Transfer,
    #[serde(rename = "none")]
    Help,
}

impl StudRoute {
    pub fn as_str(self) -> &'static str {
        match self {
            StudRoute::Own => "self",
            StudRoute::Transfer => "transfer",
            StudRoute::Help => "none",
        }
    }

    fn rank(self) -> i64 {
        match self {
            StudRoute::Own => 3,
            StudRoute::Transfer => 2,
            StudRoute::Help => 1,
        }
    }
}

/// `build_stud_candidates` 的输入；字段与原 TS 输入对象一一对应。
#[derive(Debug, Clone, Copy)]
pub struct StudCandidatesInput<'a> {
    pub cell: &'a StudGapCell,
    pub plans: &'a [NestPlan],
    /// 当前选中的号（不在这个列表里的号算「跨号」）。
    pub accounts: &'a [String],
    pub owned: &'a [OwnedPet],
    pub species: &'a [Species],
}

/// 候选种公排序所需的产品字段 + 排序权重。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudCandidate {
    pub game_id: u32,
    pub name: String,
    /// 这只公占的可孵蛋组（真实组名由界面查 eggGroupNames）。
    pub group_ids: Vec<u32>,
    /// 手里这只精灵的公有几只（跨号时含别的号）。
    pub males: usize,
    pub route: StudRoute,
    /// 跨号时哪个号能传。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_account: Option<String>,
    /// 这一格的概率（性格概率；缺口格不乘性别比例）。
    pub chance: f64,
    /// 选中后写回种公阵列的稳定键；找不到对应背包个体时为 null。
    pub pet_key: Option<String>,
    /// 卡片展示用（与配窝卡同源），缺失时为 null。
    pub voice_db: Option<f64>,
    pub medal_body: Option<String>,
    pub weight_percent: Option<f64>,
    pub weight: i64,
    /// 候选种公是否异色（头像走异色立绘）。
    pub is_shiny: bool,
}

/// Only the pairing fields used for selecting a father, without the full nest layout.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidatePairing {
    account: String,
    group_ids: Vec<u32>,
    grade: TargetGrade,
    nature_name: String,
    nature_chance: f64,
    game_id: u32,
    name: String,
    key: String,
    voice_db: Option<f64>,
    medal_body: Option<String>,
    weight_percent: Option<f64>,
}

fn matches_cell(pairing: &CandidatePairing, cell: &StudGapCell) -> bool {
    pairing.grade == cell.grade
        && pairing.nature_name == cell.nature_name
        && pairing.group_ids.contains(&cell.group_id)
}

fn weight_of(route: StudRoute, group_count: usize, males: usize) -> i64 {
    route.rank() * 100 + group_count as i64 * 10 + males.min(3) as i64
}

fn count_males(owned: &[OwnedPet], game_id: u32) -> usize {
    owned
        .iter()
        .filter(|pet| pet.game_id == game_id && pet.gender == PetGender::Male)
        .count()
}

/// JS `Number(rawIndex)` 的近似：去空白、空串为 0、支持十进制 / 科学计数 / 0x 十六进制。
fn js_number(raw: &str) -> Option<f64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Some(0.0);
    }
    if let Some(hex) = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
    {
        return u64::from_str_radix(hex, 16).ok().map(|value| value as f64);
    }
    trimmed.parse::<f64>().ok()
}

/// 把 `NestPet.key` 的 `账号#账号内序号` 解析成「账号 + 非负整数序号」。
fn parse_nest_key(nest_key: &str) -> Option<(&str, usize)> {
    let mut parts = nest_key.split('#');
    let account = parts.next().unwrap_or("");
    let raw_index = parts.next()?;
    if account.is_empty() {
        return None;
    }
    let value = js_number(raw_index)?;
    if !value.is_finite() || value.fract() != 0.0 || value < 0.0 {
        return None;
    }
    // 超过 usize 范围的超大序号在背包里必然取不到，按越界处理。
    if value > usize::MAX as f64 {
        return None;
    }
    Some((account, value as usize))
}

/// 取某账号筛出列表里第 `index` 只精灵及其在原始 `owned` 里的下标。
fn pet_of_account_at<'a>(
    owned: &'a [OwnedPet],
    account: &str,
    index: usize,
) -> Option<(usize, &'a OwnedPet)> {
    owned
        .iter()
        .enumerate()
        .filter(|(_, pet)| pet.account == account)
        .nth(index)
}

/// `NestPet.key`（`账号#账号内序号`）→ 种公阵列稳定键（`账号|captureId` 或 `账号|gameId|原下标`）。
fn pick_key_of(nest_key: &str, owned: &[OwnedPet]) -> Option<String> {
    let (account, index) = parse_nest_key(nest_key)?;
    let (original_index, pet) = pet_of_account_at(owned, account, index)?;
    // 旧 TS 用 `owned.indexOf(pet)`：同一对象引用在列表里出现多次时取**首次**下标。
    // JSON 传输不保留引用身份，这里以结构相等的首项近似。
    let first_index = owned
        .iter()
        .position(|candidate| candidate == pet)
        .unwrap_or(original_index);
    Some(stud_matrix_pet_key(pet, first_index))
}

/// 方案里的父本是否异色：按 `NestPet.key` 回查当前 owned 个体，并保留真实异色物种口径。
fn is_shiny_at(
    nest_key: &str,
    owned: &[OwnedPet],
    species_by_game_id: &HashMap<u32, Species>,
) -> bool {
    let Some((account, index)) = parse_nest_key(nest_key) else {
        return false;
    };
    pet_of_account_at(owned, account, index)
        .map(|(_, pet)| crate::pet_filters::is_true_shiny_pet(pet, species_by_game_id))
        .unwrap_or(false)
}

/// 种公缺口格的候选种公列表。
///
/// 同一只公可能被几个号排上：本号优先，其次概率高的；同 `gameId` 只保留一条，
/// 结果顺序保持该 `gameId` 首次出现的插入位置，再做稳定排序：
/// 优先清单排名 → 权重降序 → 名字（`localeCompare` 以 Unicode 码点顺序近似）。
pub fn build_stud_candidates(input: StudCandidatesInput<'_>) -> Vec<StudCandidate> {
    let StudCandidatesInput {
        cell,
        plans,
        accounts,
        owned,
        species,
    } = input;

    let pairings = plans.iter().flat_map(|plan| {
        plan.pairings.iter().map(move |pairing| {
            let father = &pairing.father;
            CandidatePairing {
                account: plan.account.clone(),
                group_ids: pairing.group_ids.clone(),
                grade: pairing.grade,
                nature_name: pairing.nature_name.clone(),
                nature_chance: pairing.nature_chance,
                game_id: father.game_id,
                name: father.name.clone(),
                key: father.key.clone(),
                voice_db: Some(father.voice_db),
                medal_body: Some(father.medal_body.clone()),
                weight_percent: father.weight_percent,
            }
        })
    });
    let mut result = candidates_in_source_order(cell, pairings, accounts, owned, species);
    result.sort_by(|a, b| {
        priority_stud_rank(a.game_id)
            .cmp(&priority_stud_rank(b.game_id))
            .then_with(|| b.weight.cmp(&a.weight))
            .then_with(|| a.name.cmp(&b.name))
    });
    result
}

/// Preserve the first occurrence of each species for stable locale-aware sorting.
pub fn candidates_in_source_order(
    cell: &StudGapCell,
    pairings: impl IntoIterator<Item = CandidatePairing>,
    accounts: &[String],
    owned: &[OwnedPet],
    species: &[Species],
) -> Vec<StudCandidate> {
    let species_by_game_id: HashMap<u32,Species> =
        species.iter().map(|entry| (entry.game_id,entry.clone())).collect();
    let mut order: Vec<u32> = Vec::new();
    let mut by_game_id: HashMap<u32, StudCandidate> = HashMap::new();

    for pairing in pairings {
        let is_self = accounts.iter().any(|account| account == &pairing.account);

        if !matches_cell(&pairing, cell) {
            continue;
        }

        if let Some(exist) = by_game_id.get(&pairing.game_id) {
            // 同一只公可能被几个号排上：本号优先，其次概率高的。
            if exist.route == StudRoute::Own || (!is_self && pairing.nature_chance <= exist.chance)
            {
                continue;
            }
        }
        let entry = species_by_game_id.get(&pairing.game_id);
        let group_ids: Vec<u32> = entry
            .map(|species_entry| {
                species_entry
                    .egg_groups
                    .iter()
                    .copied()
                    .filter(|&group| is_breedable_group(group))
                    .map(|group| group as u32)
                    .collect()
            })
            .unwrap_or_default();
        let males = count_males(owned, pairing.game_id);
        let route = if is_self {
            StudRoute::Own
        } else {
            StudRoute::Transfer
        };
        let weight = weight_of(route, group_ids.len(), males);
        let candidate = StudCandidate {
            game_id: pairing.game_id,
            name: species_display_name(entry, &pairing.name),
            group_ids,
            males,
            route,
            source_account: if is_self {
                None
            } else {
                Some(pairing.account.clone())
            },
            chance: pairing.nature_chance,
            pet_key: pick_key_of(&pairing.key, owned),
            voice_db: pairing.voice_db,
            medal_body: pairing.medal_body,
            weight_percent: pairing.weight_percent,
            weight,
            is_shiny: is_shiny_at(&pairing.key, owned, &species_by_game_id),
        };
        if !by_game_id.contains_key(&pairing.game_id) {
            order.push(pairing.game_id);
        }
        by_game_id.insert(pairing.game_id, candidate);
    }

    order
        .into_iter()
        .filter_map(|game_id| by_game_id.remove(&game_id))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::NestPosition;
    use crate::nest_pet::NestPet;
    use crate::nest_plan::{ExpectedOutcome, NestPairing, NestTier};
    use crate::pet_filters::parse_target_grade;

    fn grade(value: &str) -> TargetGrade {
        parse_target_grade(value).unwrap()
    }

    fn father_pet(key: &str, game_id: u32, name: &str) -> NestPet {
        let account = key.split_once('#').map(|(head, _)| head).unwrap_or(key);
        NestPet {
            key: key.into(),
            game_id,
            name: name.into(),
            account: account.into(),
            gender: PetGender::Male,
            nature: "固执".into(),
            voice_db: 100.0,
            medal_body: "大块头".into(),
            weight_percent: Some(100.0),
            ..Default::default()
        }
    }

    fn plan(account: &str, fathers: Vec<NestPet>) -> NestPlan {
        NestPlan {
            account: account.into(),
            pairings: fathers
                .into_iter()
                .map(|father| NestPairing {
                    tier: NestTier::Normal60,
                    group_ids: vec![2],
                    nature_name: "固执".into(),
                    grade: grade("大婉"),
                    account: account.into(),
                    mother: NestPet::default(),
                    father,
                    academy_parent: None,
                    partner: NestPet::default(),
                    nature_chance: 0.6,
                    expected_value: 0.0,
                    distance: 0.0,
                    father_position: NestPosition { x: 0, y: 0 },
                    mother_position: NestPosition { x: 0, y: 0 },
                    expected: ExpectedOutcome {
                        species: String::new(),
                        nature: String::new(),
                        body: String::new(),
                        voice: String::new(),
                    },
                })
                .collect(),
            ..Default::default()
        }
    }

    fn species_fixture() -> Vec<Species> {
        vec![
            Species {
                game_id: 3006,
                name: "火神".into(),
                egg_groups: vec![2, 12],
                ..Default::default()
            },
            Species {
                game_id: 3003,
                name: "火花".into(),
                egg_groups: vec![12, 2],
                ..Default::default()
            },
        ]
    }

    fn owned_pet(game_id: u32, account: &str, gender: PetGender) -> OwnedPet {
        OwnedPet {
            game_id,
            account: account.into(),
            gender,
            ..Default::default()
        }
    }

    fn owned_fixture() -> Vec<OwnedPet> {
        vec![
            owned_pet(3006, "昭昭", PetGender::Male),
            owned_pet(3006, "昭昭", PetGender::Male),
            owned_pet(3003, "云舟", PetGender::Male),
        ]
    }

    fn cell() -> StudGapCell {
        StudGapCell {
            group_id: 2,
            nature_name: "固执".into(),
            grade: grade("大婉"),
        }
    }

    fn accounts(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    fn run_with(
        plans: &[NestPlan],
        owned: &[OwnedPet],
        species: &[Species],
        accounts: &[String],
    ) -> Vec<StudCandidate> {
        let cell = cell();
        build_stud_candidates(StudCandidatesInput {
            cell: &cell,
            plans,
            accounts,
            owned,
            species,
        })
    }

    #[test]
    fn self_route_first_transfer_has_source_and_weight_formula() {
        let species = species_fixture();
        let owned = owned_fixture();
        let plans = vec![
            plan("昭昭", vec![father_pet("昭昭#1", 3006, "火神")]),
            plan("云舟", vec![father_pet("云舟#0", 3003, "火花")]),
        ];
        let list = run_with(&plans, &owned, &species, &accounts(&["昭昭"]));
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].game_id, 3006);
        assert_eq!(list[0].route, StudRoute::Own);
        assert_eq!(list[0].males, 2);
        assert_eq!(list[0].source_account, None);
        // 3006 在 species 里组顺序 [2,12] 保留输入顺序；权重 = 3*100 + 2*10 + min(2,3)。
        assert_eq!(list[0].group_ids, vec![2, 12]);
        assert_eq!(list[0].weight, 322);
        // owned 里两只 3006 公宠结构相同；TS `owned.indexOf(pet)` 对同值引用取首次下标 0。
        assert_eq!(list[0].pet_key.as_deref(), Some("昭昭|3006|0"));
        assert!(!list[0].is_shiny);

        assert_eq!(list[1].game_id, 3003);
        assert_eq!(list[1].route, StudRoute::Transfer);
        assert_eq!(list[1].source_account.as_deref(), Some("云舟"));
        assert_eq!(list[1].males, 1);
        assert_eq!(list[1].weight, 221);
        assert!(list[0].weight > list[1].weight);
        // 无 captureId 时用原 owned 下标（云舟的个体在 owned[2]）。
        assert_eq!(list[1].pet_key.as_deref(), Some("云舟|3003|2"));
        // 未知物种 / 优先清单外：两条都是 NO_PRIORITY_RANK，按权重降序。
    }

    #[test]
    fn same_father_scheduled_by_two_accounts_prefers_self_and_dedupes() {
        let species = species_fixture();
        let owned = owned_fixture();
        let plans = vec![
            plan("云舟", vec![father_pet("云舟#1", 3006, "火神")]),
            plan("昭昭", vec![father_pet("昭昭#1", 3006, "火神")]),
        ];
        let list = run_with(&plans, &owned, &species, &accounts(&["昭昭"]));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].route, StudRoute::Own);
        assert_eq!(list[0].source_account, None);

        // 反过来（本号先出现）也不能被跨号覆盖。
        let plans = vec![
            plan("昭昭", vec![father_pet("昭昭#1", 3006, "火神")]),
            plan("云舟", vec![father_pet("云舟#1", 3006, "火神")]),
        ];
        let list = run_with(&plans, &owned, &species, &accounts(&["昭昭"]));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].route, StudRoute::Own);
    }

    #[test]
    fn transfer_keeps_higher_chance() {
        let species = species_fixture();
        let owned = owned_fixture();
        let mut p1 = plan("甲", vec![father_pet("甲#0", 3006, "火神")]);
        p1.pairings[0].nature_chance = 0.6;
        let mut p2 = plan("乙", vec![father_pet("乙#0", 3006, "火神")]);
        p2.pairings[0].nature_chance = 0.8;
        let mut p3 = plan("丙", vec![father_pet("丙#0", 3006, "火神")]);
        p3.pairings[0].nature_chance = 0.7;
        let list = run_with(&[p1, p2, p3], &owned, &species, &accounts(&["昭昭"]));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].chance, 0.8);
        assert_eq!(list[0].source_account.as_deref(), Some("乙"));
        // 3006：transfer 200 + 2 组 * 10 + 2 只公。
        assert_eq!(list[0].weight, 222);
    }

    #[test]
    fn no_matching_plan_returns_empty() {
        let species = species_fixture();
        let owned = owned_fixture();
        let plans = vec![plan("昭昭", vec![father_pet("昭昭#1", 3006, "火神")])];
        let mut other_cell = cell();
        other_cell.nature_name = "开朗".into();
        let list = build_stud_candidates(StudCandidatesInput {
            cell: &other_cell,
            plans: &plans,
            accounts: &accounts(&["昭昭"]),
            owned: &owned,
            species: &species,
        });
        assert!(list.is_empty());
        // 档位或蛋组不同也不匹配。
        let mut wrong_grade = cell();
        wrong_grade.grade = grade("小婉");
        let wrong_grade_list = build_stud_candidates(StudCandidatesInput {
            cell: &wrong_grade,
            plans: &plans,
            accounts: &accounts(&["昭昭"]),
            owned: &owned,
            species: &species,
        });
        assert!(wrong_grade_list.is_empty());
        let mut wrong_group = cell();
        wrong_group.group_id = 12;
        let wrong_group_list = build_stud_candidates(StudCandidatesInput {
            cell: &wrong_group,
            plans: &plans,
            accounts: &accounts(&["昭昭"]),
            owned: &owned,
            species: &species,
        });
        assert!(wrong_group_list.is_empty());
    }

    #[test]
    fn priority_list_rank_beats_weight() {
        let species = vec![Species {
            game_id: 3367,
            egg_groups: vec![2, 12],
            ..Default::default()
        }];
        let owned = vec![
            owned_pet(3367, "甲", PetGender::Male),
            owned_pet(3367, "甲", PetGender::Male),
            owned_pet(3367, "甲", PetGender::Male),
            owned_pet(3814, "甲", PetGender::Male),
        ];
        let mut r = plan("甲", vec![father_pet("甲#0", 3367, "后")]);
        r.pairings[0].group_ids = vec![2, 12];
        let mut f = plan("甲", vec![father_pet("甲#1", 3814, "前")]);
        f.pairings[0].group_ids = vec![2];
        let list = run_with(&[r, f], &owned, &species, &accounts(&["甲"]));
        assert_eq!(list.len(), 2);
        // 3367 清单排名 6 但权重更高；3814 排名 0，仍排第一。
        assert_eq!(list[0].game_id, 3814);
        assert_eq!(list[0].weight, 301); // 300 + 0 组 + 1 公
        assert_eq!(list[1].game_id, 3367);
        assert_eq!(list[1].weight, 323); // 300 + 20 组 + 3 公封顶
                                         // 清单外名字按码点：A 在 B 前。
        let plans = vec![
            plan("甲", vec![father_pet("甲#0", 9002, "B")]),
            plan("甲", vec![father_pet("甲#0", 9001, "A")]),
        ];
        let list = run_with(&plans, &owned, &[], &accounts(&["甲"]));
        assert_eq!(
            list.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(),
            vec!["A", "B"]
        );
    }

    #[test]
    fn pet_key_uses_account_filtered_index_and_prefers_capture_id() {
        let species = species_fixture();
        let owned = vec![
            owned_pet(3003, "别号", PetGender::Male),
            owned_pet(3006, "甲", PetGender::Male),
            OwnedPet {
                game_id: 3006,
                account: "甲".into(),
                gender: PetGender::Male,
                is_shiny: true,
                capture_id: Some("cap-7".into()),
                ..Default::default()
            },
            owned_pet(3006, "甲", PetGender::Female),
        ];
        let plans = vec![plan("甲", vec![father_pet("甲#1", 3006, "火神")])];
        let list = run_with(&plans, &owned, &species, &accounts(&["别号"]));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].route, StudRoute::Transfer);
        // 账号「甲」的筛出列表是 [owned[1], owned[2], owned[3]]，序号 1 → owned[2]。
        assert_eq!(list[0].pet_key.as_deref(), Some("甲|cap-7"));
        assert!(list[0].is_shiny);
        // 公有 2 只（甲两只；别号是 3003），母的不算。
        assert_eq!(list[0].males, 2);
    }

    #[test]
    fn invalid_or_out_of_range_nest_keys_give_null_key_and_non_shiny() {
        let species = species_fixture();
        let owned = owned_fixture();
        for key in ["无井号", "#0", "昭昭#x", "昭昭#-1", "昭昭#1.5", "昭昭#999"] {
            let plans = vec![plan("昭昭", vec![father_pet(key, 3006, "火神")])];
            let list = run_with(&plans, &owned, &species, &accounts(&["昭昭"]));
            assert_eq!(list[0].pet_key, None, "key {key}");
            assert!(!list[0].is_shiny, "key {key}");
        }
        // JS Number 语义：空串为 0、" 1 " 与 "1.0" 为 1、0x 前缀按十六进制。
        let plans = vec![plan("昭昭", vec![father_pet("昭昭#", 3006, "火神")])];
        let list = run_with(&plans, &owned, &species, &accounts(&["昭昭"]));
        assert_eq!(list[0].pet_key.as_deref(), Some("昭昭|3006|0"));
        let plans = vec![plan("昭昭", vec![father_pet("昭昭# 1 ", 3006, "火神")])];
        let list = run_with(&plans, &owned, &species, &accounts(&["昭昭"]));
        // 账号内序号 1 指向第二只 3006；与第一只结构相同，按 TS indexOf 取首次下标 0。
        assert_eq!(list[0].pet_key.as_deref(), Some("昭昭|3006|0"));
        let plans = vec![plan("昭昭", vec![father_pet("昭昭#0x1", 3006, "火神")])];
        let list = run_with(&plans, &owned, &species, &accounts(&["昭昭"]));
        assert_eq!(list[0].pet_key.as_deref(), Some("昭昭|3006|0"));
    }

    #[test]
    fn unknown_species_falls_back_to_father_name_and_filters_non_breedable_groups() {
        let species = vec![Species {
            game_id: 3006,
            egg_groups: vec![1, 2, 16, -3, 15],
            ..Default::default()
        }];
        let owned = owned_fixture();
        let plans = vec![plan("昭昭", vec![father_pet("昭昭#1", 3006, "别名")])];
        let list = run_with(&plans, &owned, &species, &accounts(&["昭昭"]));
        // 与 speciesDisplayName 一致：有物种条目时只认条目的 officialName / name，不用父本名。
        assert_eq!(list[0].name, "");
        assert_eq!(list[0].group_ids, vec![2, 15]);
        let plans = vec![plan("昭昭", vec![father_pet("昭昭#1", 4242, "未知兽")])];
        let list = run_with(&plans, &owned, &species, &accounts(&["昭昭"]));
        assert_eq!(list[0].name, "未知兽");
        assert!(list[0].group_ids.is_empty());
        // 没物种条目：没有可孵蛋组，权重只剩路线分 + 公数。
        assert_eq!(list[0].males, 0);
        assert_eq!(list[0].weight, 300);
        assert_eq!(list[0].voice_db, Some(100.0));
        assert_eq!(list[0].medal_body.as_deref(), Some("大块头"));
        assert_eq!(list[0].weight_percent, Some(100.0));
    }
}
