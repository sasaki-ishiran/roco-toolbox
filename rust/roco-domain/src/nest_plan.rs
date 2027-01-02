//! 家园配窝方案（对应 `src/domain/nestPlan.ts`）：可配建议 / 补齐种公。
//!
//! 判定模型按 M1（多路径）建模：每条公母连线各自独立判定，连线越多机会越多。
//! 分配顺序：学院优先补低概率缺口 → 普通 60% 主力 → 学院补差（最多 2 个配对方）
//! → 普通 30% 兜底；同一档位内部按期望产出、并软偏好公母数量均衡。
//!
//! 与 TS 的一处有意差异：`localeCompare` 是随运行环境变化的本地化比较，
//! 这里统一按 Unicode 码点顺序比较账号名 / 性格名，保证跨平台结果确定。

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::gender::{can_produce_gender, gender_factor_of, Gender};
use crate::geometry::{
    arrange_clusters, center_distance, nests_connect, place_greedy, NestPosition, Placement,
    PAIR_RANGE,
};
use crate::nest_pet::{owned_to_nest_pet, NestPet};
use crate::pet_filters::{
    classify_grade, matches_target_grade, target_body_of_grade, OwnedPet, PetGender, TargetGrade,
    TargetMode,
};
use crate::species::Species;
use crate::stud_coverage::{
    build_coverage_index, cell_state_for, is_stud_coverage_complete, CoverageIndex, CoverageSlot,
    CoverageState, StudCoverageResult,
};

/// 默认窝位：11 = 1 个学院小窝 + 10 个普通小窝。
pub const DEFAULT_NEST_COUNT: i64 = 11;
/// 学院小窝那只最多服务几只普通小窝（12h CD 限制）。
pub const MAX_ACADEMY_PARTNERS: usize = 2;

/// 配窝三档：学院 100% / 普通双方同性格 60% / 普通单方带目标性格 30%。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NestTier {
    Academy,
    Normal60,
    Normal30,
}

impl NestTier {
    pub fn as_str(self) -> &'static str {
        match self {
            NestTier::Academy => "academy",
            NestTier::Normal60 => "normal60",
            NestTier::Normal30 => "normal30",
        }
    }

    pub fn chance(self) -> f64 {
        match self {
            NestTier::Academy => 1.0,
            NestTier::Normal60 => 0.6,
            NestTier::Normal30 => 0.3,
        }
    }

    pub fn rank(self) -> u8 {
        match self {
            NestTier::Academy => 0,
            NestTier::Normal60 => 1,
            NestTier::Normal30 => 2,
        }
    }
}

/// 声音遗传：子代分贝 =（父 + 母）/ 2 向零取整。
pub fn average_voice(father_db: f64, mother_db: f64) -> f64 {
    ((father_db + mother_db) / 2.0).trunc()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpectedOutcome {
    pub species: String,
    pub nature: String,
    pub body: String,
    pub voice: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NestPairing {
    pub tier: NestTier,
    pub group_ids: Vec<u32>,
    pub nature_name: String,
    pub grade: TargetGrade,
    pub account: String,
    pub father: NestPet,
    pub mother: NestPet,
    pub academy_parent: Option<NestPet>,
    pub partner: NestPet,
    pub nature_chance: f64,
    pub expected_value: f64,
    pub distance: f64,
    pub father_position: NestPosition,
    pub mother_position: NestPosition,
    pub expected: ExpectedOutcome,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NestSlot {
    pub position: NestPosition,
    pub pet: NestPet,
    pub cluster: usize,
    pub academy: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockedLink {
    pub father: NestPet,
    pub mother: NestPet,
    pub distance: f64,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DelegatedItem {
    pub group_id: u32,
    pub nature_name: String,
    pub grade: TargetGrade,
    pub by_account: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum UnfilledReason {
    NoRoom,
    HasMother,
    ToCollect,
    MaleScarce,
}

impl UnfilledReason {
    pub fn as_str(self) -> &'static str {
        match self {
            UnfilledReason::NoRoom => "no-room",
            UnfilledReason::HasMother => "has-mother",
            UnfilledReason::ToCollect => "to-collect",
            UnfilledReason::MaleScarce => "male-scarce",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnfilledItem {
    pub group_id: u32,
    pub nature_name: String,
    pub grade: TargetGrade,
    pub reason: UnfilledReason,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateOption {
    pub tier: NestTier,
    pub group_ids: Vec<u32>,
    pub nature_name: String,
    pub grade: TargetGrade,
    pub mother: NestPet,
    pub father: NestPet,
    pub academy_parent: Option<NestPet>,
    pub partner: NestPet,
    pub nature_chance: f64,
    pub pair_key: String,
    pub new_nests: usize,
    pub count: usize,
    pub expected: ExpectedOutcome,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NestPin {
    pub account: String,
    pub nature_name: String,
    pub grade: TargetGrade,
    pub pair_key: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NestPlan {
    pub account: String,
    pub pairings: Vec<NestPairing>,
    pub blocked_links: Vec<BlockedLink>,
    pub slots: Vec<NestSlot>,
    pub nests_used: usize,
    pub nests_total: i64,
    pub clusters: Vec<Vec<NestPosition>>,
    pub unfilled: Vec<UnfilledItem>,
    pub delegated: Vec<DelegatedItem>,
    pub alternatives: Vec<CandidateOption>,
}

/// `build_nest_plans` 入参（`pinned` 缺省传空切片）。
#[derive(Debug, Clone)]
pub struct NestPlanInput<'a> {
    pub species: &'a [Species],
    pub owned: &'a [OwnedPet],
    pub coverage: &'a StudCoverageResult,
    pub coverage_by_account: Option<&'a HashMap<String, StudCoverageResult>>,
    pub mode: TargetMode,
    pub nest_count: Option<i64>,
    pub pinned: &'a [NestPin],
}

#[derive(Debug, Clone, PartialEq)]
struct Candidate {
    tier: NestTier,
    nature_name: String,
    grade: TargetGrade,
    group_ids: Vec<u32>,
    academy: Option<usize>,
    p1: usize,
    p2: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct PlanCell {
    group_id: u32,
    nature_id: i64,
    nature_name: String,
    grade: TargetGrade,
}

#[derive(Debug, Clone)]
struct Pool {
    graded: Vec<usize>,
}

struct AcceptState {
    placed: HashSet<usize>,
    accepted: Vec<Candidate>,
    filled_cells: HashSet<String>,
    reserved: HashSet<usize>,
    nests_left: i64,
    academy_pet: Option<usize>,
    academy_partners: usize,
    used_by_normal: HashSet<usize>,
    pinned_cells: HashSet<String>,
}

impl AcceptState {
    fn new(nest_count: i64) -> Self {
        AcceptState {
            placed: HashSet::new(),
            accepted: Vec::new(),
            filled_cells: HashSet::new(),
            reserved: HashSet::new(),
            nests_left: nest_count,
            academy_pet: None,
            academy_partners: 0,
            used_by_normal: HashSet::new(),
            pinned_cells: HashSet::new(),
        }
    }
}

fn cell_key(nature_name: &str, grade: TargetGrade, group_id: u32) -> String {
    format!("{}|{}|{}", nature_name, grade.as_str(), group_id)
}

fn tier_key(tier: NestTier) -> &'static str {
    tier.as_str()
}

fn pair_pets_key(i: usize, j: usize) -> String {
    if i < j {
        format!("{}|{}", i, j)
    } else {
        format!("{}|{}", j, i)
    }
}

fn in_group(groups: &[u32], group_id: u32) -> bool {
    groups.contains(&group_id)
}

fn shares_group(all_groups: &[Vec<u32>], a: usize, b: usize) -> bool {
    all_groups[a]
        .iter()
        .any(|group_id| all_groups[b].contains(group_id))
}

fn compare_candidates(
    compare: &dyn Fn(&str, &str) -> Ordering,
    a: &Candidate,
    b: &Candidate,
) -> Ordering {
    b.group_ids
        .len()
        .cmp(&a.group_ids.len())
        .then_with(|| compare(&a.nature_name, &b.nature_name))
        .then_with(|| {
            a.group_ids
                .first()
                .copied()
                .unwrap_or(0)
                .cmp(&b.group_ids.first().copied().unwrap_or(0))
        })
}

fn try_accept(state: &mut AcceptState, candidate: &Candidate, is_pinned: bool) -> bool {
    if state.accepted.iter().any(|existing| existing == candidate) {
        return false;
    }
    if candidate.tier == NestTier::Academy {
        if state.academy_pet.is_some() && candidate.academy != state.academy_pet {
            return false;
        }
        if state.academy_partners >= MAX_ACADEMY_PARTNERS {
            return false;
        }
        if state.used_by_normal.contains(&candidate.p1)
            || state.used_by_normal.contains(&candidate.p2)
        {
            return false;
        }
    } else if state.reserved.contains(&candidate.p1) || state.reserved.contains(&candidate.p2) {
        return false;
    }
    let adds_new_gap = candidate.group_ids.iter().any(|group_id| {
        !state.filled_cells.contains(&cell_key(
            &candidate.nature_name,
            candidate.grade,
            *group_id,
        ))
    });
    if !adds_new_gap {
        return false;
    }
    if !is_pinned {
        let all_pinned = candidate.group_ids.iter().all(|group_id| {
            state.pinned_cells.contains(&cell_key(
                &candidate.nature_name,
                candidate.grade,
                *group_id,
            ))
        });
        if all_pinned {
            return false;
        }
    }
    let cost = usize::from(!state.placed.contains(&candidate.p1))
        + usize::from(!state.placed.contains(&candidate.p2));
    if cost as i64 > state.nests_left {
        return false;
    }
    state.placed.insert(candidate.p1);
    state.placed.insert(candidate.p2);
    state.nests_left -= cost as i64;
    for group_id in &candidate.group_ids {
        state
            .filled_cells
            .insert(cell_key(&candidate.nature_name, candidate.grade, *group_id));
    }
    state.accepted.push(candidate.clone());
    if candidate.tier == NestTier::Academy {
        state.academy_pet = candidate.academy;
        state.academy_partners += 1;
        state.reserved.insert(candidate.p1);
        state.reserved.insert(candidate.p2);
    } else {
        state.used_by_normal.insert(candidate.p1);
        state.used_by_normal.insert(candidate.p2);
    }
    true
}

fn equivalence_key(
    tier: NestTier,
    nature_name: &str,
    grade: TargetGrade,
    mother: &NestPet,
    father: &NestPet,
) -> String {
    format!(
        "{}|{}|{}|{}|{}|{}|{}|{}|{}",
        tier.as_str(),
        nature_name,
        grade.as_str(),
        mother.account,
        mother.gender.as_str(),
        mother.name,
        mother.nature,
        father.name,
        father.nature
    )
}

fn voice_text(value: f64) -> String {
    if value == 0.0 {
        "0".to_string()
    } else {
        value.to_string()
    }
}

fn expected_outcome(
    mother: &NestPet,
    nature_name: &str,
    grade: TargetGrade,
    father_voice: f64,
    mother_voice: f64,
) -> ExpectedOutcome {
    ExpectedOutcome {
        species: mother.name.clone(),
        nature: nature_name.to_string(),
        body: target_body_of_grade(grade)
            .map(|body| body.as_str().to_string())
            .unwrap_or_default(),
        voice: voice_text(average_voice(father_voice, mother_voice)),
    }
}

#[derive(Debug, Clone, Copy)]
struct PlacementCluster {
    pet: usize,
    position: NestPosition,
    cluster: usize,
}

/// 生成每个账号的家园配窝方案（按账号名升序返回）。
pub fn build_nest_plans(input: &NestPlanInput<'_>) -> Vec<NestPlan> {
    build_nest_plans_ordered(input, &str::cmp)
}

/// Use host collation for tie-breaking, including which account receives a gap.
pub fn build_nest_plans_ordered(
    input: &NestPlanInput<'_>,
    compare: &dyn Fn(&str, &str) -> Ordering,
) -> Vec<NestPlan> {
    let by_groups_then_stable = |a: &Candidate, b: &Candidate| compare_candidates(compare, a, b);
    let nest_count = input.nest_count.unwrap_or(DEFAULT_NEST_COUNT);
    let mode = input.mode;

    let mut species_by_game_id: HashMap<u32, &Species> = HashMap::new();
    let mut breedable_groups_by_game_id: HashMap<u32, Vec<u32>> = HashMap::new();
    for entry in input.species {
        species_by_game_id.insert(entry.game_id, entry);
        breedable_groups_by_game_id.insert(
            entry.game_id,
            entry
                .egg_groups
                .iter()
                .copied()
                .filter(|&group| crate::eggs::is_breedable_group(group))
                .map(|group| group as u32)
                .collect(),
        );
    }
    let coverage_index: CoverageIndex = build_coverage_index(input.species);

    // 按账号分组（保首次出现顺序）。
    let mut by_account: Vec<(String, Vec<usize>)> = Vec::new();
    for (index, pet) in input.owned.iter().enumerate() {
        if let Some((_, pets)) = by_account
            .iter_mut()
            .find(|(account, _)| account == &pet.account)
        {
            pets.push(index);
        } else {
            by_account.push((pet.account.clone(), vec![index]));
        }
    }
    let capability = |globals: &[usize]| -> usize {
        globals
            .iter()
            .filter(|&&global| classify_grade(&input.owned[global], mode).is_some())
            .count()
    };
    by_account.sort_by(|(account_a, pets_a), (account_b, pets_b)| {
        let complete_a =
            is_stud_coverage_complete(input.coverage_by_account.and_then(|map| map.get(account_a)));
        let complete_b =
            is_stud_coverage_complete(input.coverage_by_account.and_then(|map| map.get(account_b)));
        complete_a
            .cmp(&complete_b)
            .then_with(|| capability(pets_b).cmp(&capability(pets_a)))
            .then_with(|| compare(account_a, account_b))
    });

    let mut plans: Vec<NestPlan> = Vec::new();
    let mut pending_unfilled: Vec<UnfilledItem> = Vec::new();
    let mut pending_accounts: Vec<String> = Vec::new();

    for (account, globals) in &by_account {
        let account_owned: Vec<&OwnedPet> = globals.iter().map(|&g| &input.owned[g]).collect();
        let all_groups: Vec<Vec<u32>> = account_owned
            .iter()
            .map(|pet| {
                breedable_groups_by_game_id
                    .get(&pet.game_id)
                    .cloned()
                    .unwrap_or_default()
            })
            .collect();
        let groups_of = |idx: usize| -> &[u32] { &all_groups[idx] };
        let species_of = |idx: usize| -> Option<&Species> {
            species_by_game_id.get(&account_owned[idx].game_id).copied()
        };
        let mother_produces_stud =
            |idx: usize| -> bool { can_produce_gender(species_of(idx), Gender::Male) };
        let stud_gender_factor =
            |idx: usize| -> f64 { gender_factor_of(species_of(idx), Gender::Male) };

        let to_nest_pet = |idx: usize| -> NestPet {
            owned_to_nest_pet(
                account_owned[idx],
                format!("{}#{}", account, idx),
                &species_by_game_id,
            )
        };
        let pair_key_of = |a: usize, b: usize| -> String {
            let mother_pet = if account_owned[a].gender == PetGender::Female {
                a
            } else {
                b
            };
            let father_pet = if account_owned[a].gender == PetGender::Male {
                a
            } else {
                b
            };
            format!(
                "{}|{}×{}|{}",
                to_nest_pet(mother_pet).name,
                account_owned[mother_pet].nature,
                to_nest_pet(father_pet).name,
                account_owned[father_pet].nature
            )
        };
        let account_pins: Vec<&NestPin> = input
            .pinned
            .iter()
            .filter(|pin| pin.account == *account)
            .collect();
        let is_pinned = |candidate: &Candidate| -> bool {
            account_pins.iter().any(|pin| {
                pin.nature_name == candidate.nature_name
                    && pin.grade == candidate.grade
                    && pin.pair_key == pair_key_of(candidate.p1, candidate.p2)
            })
        };

        let account_coverage = input
            .coverage_by_account
            .and_then(|map| map.get(account))
            .unwrap_or(input.coverage);
        let own_cells: Vec<PlanCell> = account_coverage
            .cells
            .iter()
            .filter(|cell| cell.state != CoverageState::Covered)
            .map(|cell| PlanCell {
                group_id: cell.slot.group_id,
                nature_id: cell.slot.nature_id,
                nature_name: cell.slot.nature_name.clone(),
                grade: cell.slot.grade,
            })
            .collect();
        let account_complete =
            is_stud_coverage_complete(input.coverage_by_account.and_then(|map| map.get(account)));
        let mut supply_cells: Vec<PlanCell> = Vec::new();
        if own_cells.is_empty() && account_complete {
            let mut seen: HashSet<String> = HashSet::new();
            for (entry_account, item) in pending_accounts.iter().zip(pending_unfilled.iter()) {
                if entry_account == account || item.reason == UnfilledReason::NoRoom {
                    continue;
                }
                let key = cell_key(&item.nature_name, item.grade, item.group_id);
                if !seen.insert(key) {
                    continue;
                }
                supply_cells.push(PlanCell {
                    group_id: item.group_id,
                    nature_id: 0,
                    nature_name: item.nature_name.clone(),
                    grade: item.grade,
                });
            }
        }
        let cells: Vec<PlanCell> = if own_cells.is_empty() {
            supply_cells.clone()
        } else {
            own_cells
        };
        let supply_cell_keys: HashSet<String> = supply_cells
            .iter()
            .map(|cell| cell_key(&cell.nature_name, cell.grade, cell.group_id))
            .collect();

        // —— 候选配对 ——
        let mut grades: HashMap<TargetGrade, Vec<usize>> = HashMap::new();
        let mut pools: HashMap<(TargetGrade, u32), Pool> = HashMap::new();

        let mut by_pair: HashMap<String, usize> = HashMap::new();
        let mut candidates: Vec<Candidate> = Vec::new();

        for cell in &cells {
            let pool = pools
                .entry((cell.grade, cell.group_id))
                .or_insert_with(|| {
                    let all = grades.entry(cell.grade).or_insert_with(|| {
                        (0..account_owned.len())
                            .filter(|&idx| {
                                matches_target_grade(account_owned[idx], cell.grade, mode)
                            })
                            .collect()
                    });
                    let graded: Vec<usize> = all
                        .iter()
                        .copied()
                        .filter(|&idx| {
                            account_owned[idx].gender == PetGender::Male
                                || (account_owned[idx].gender == PetGender::Female
                                    && in_group(groups_of(idx), cell.group_id)
                                    && mother_produces_stud(idx))
                        })
                        .collect();
                    Pool { graded }
                })
                .clone();
            let graded = &pool.graded;
            let carriers: Vec<usize> = graded
                .iter()
                .enumerate()
                .filter(|(_, &idx)| account_owned[idx].nature == cell.nature_name)
                .map(|(position, _)| position)
                .collect();
            if carriers.is_empty() {
                continue;
            }
            let group_id = cell.group_id;
            let nature_name = cell.nature_name.clone();
            let grade = cell.grade;
            let mut push =
                |tier: NestTier, academy: Option<usize>, p1: usize, p2: usize, group_id: u32| {
                    let key = format!(
                        "{}|{}|{}|{}|{}",
                        tier_key(tier),
                        nature_name,
                        grade.as_str(),
                        p1,
                        p2
                    );
                    if let Some(&existing) = by_pair.get(&key) {
                        if !candidates[existing].group_ids.contains(&group_id) {
                            candidates[existing].group_ids.push(group_id);
                        }
                        return;
                    }
                    let index = candidates.len();
                    by_pair.insert(key, index);
                    candidates.push(Candidate {
                        tier,
                        nature_name: nature_name.clone(),
                        grade,
                        group_ids: vec![group_id],
                        academy,
                        p1,
                        p2,
                    });
                };

            // 学院小窝：带目标性格的那只 + 异性配对方。
            for &i in &carriers {
                let academy = graded[i];
                for &partner in graded {
                    if partner == academy {
                        continue;
                    }
                    if account_owned[partner].gender == account_owned[academy].gender
                        || !shares_group(&all_groups, partner, academy)
                    {
                        continue;
                    }
                    push(NestTier::Academy, Some(academy), academy, partner, group_id);
                }
            }

            // 普通小窝保留原始 i、j 顺序。
            for i in 0..graded.len() {
                let a = graded[i];
                let a_carrier = account_owned[a].nature == nature_name;
                let mut consider = |j: usize| {
                    if j <= i {
                        return;
                    }
                    let b = graded[j];
                    if account_owned[a].gender == account_owned[b].gender
                        || !shares_group(&all_groups, a, b)
                    {
                        return;
                    }
                    let tier = if a_carrier && account_owned[b].nature == nature_name {
                        NestTier::Normal60
                    } else {
                        NestTier::Normal30
                    };
                    push(tier, None, a, b, group_id);
                };
                if a_carrier {
                    for j in (i + 1)..graded.len() {
                        consider(j);
                    }
                } else {
                    for &j in &carriers {
                        consider(j);
                    }
                }
            }
        }

        let mut has60: HashSet<String> = HashSet::new();
        for candidate in &candidates {
            if candidate.tier != NestTier::Normal60 {
                continue;
            }
            for group_id in &candidate.group_ids {
                has60.insert(cell_key(&candidate.nature_name, candidate.grade, *group_id));
            }
        }

        let mut pair_value: HashMap<String, f64> = HashMap::new();
        for candidate in &candidates {
            if candidate.tier == NestTier::Academy {
                continue;
            }
            let chance = if candidate.tier == NestTier::Normal60 {
                0.6
            } else {
                0.3
            };
            let key = pair_pets_key(candidate.p1, candidate.p2);
            *pair_value.entry(key).or_insert(0.0) += chance * candidate.group_ids.len() as f64;
        }
        let pair_value_of = |candidate: &Candidate| -> f64 {
            pair_value
                .get(&pair_pets_key(candidate.p1, candidate.p2))
                .copied()
                .unwrap_or(0.0)
        };
        let by_value_then_stable = |a: &Candidate, b: &Candidate| -> Ordering {
            pair_value_of(b)
                .partial_cmp(&pair_value_of(a))
                .unwrap_or(Ordering::Equal)
                .then_with(|| by_groups_then_stable(a, b))
        };

        let academy_qualifies = |candidate: &Candidate| -> bool {
            candidate.tier == NestTier::Academy
                && candidate.group_ids.iter().any(|group_id| {
                    !has60.contains(&cell_key(
                        &candidate.nature_name,
                        candidate.grade,
                        *group_id,
                    ))
                })
        };
        let mut normal60_list: Vec<Candidate> = candidates
            .iter()
            .filter(|c| c.tier == NestTier::Normal60)
            .cloned()
            .collect();
        normal60_list.sort_by(by_value_then_stable);
        let mut normal30_list: Vec<Candidate> = candidates
            .iter()
            .filter(|c| c.tier == NestTier::Normal30)
            .cloned()
            .collect();
        normal30_list.sort_by(by_value_then_stable);
        let mut academy_list: Vec<Candidate> = candidates
            .iter()
            .filter(|c| academy_qualifies(c))
            .cloned()
            .collect();
        academy_list.sort_by(by_value_then_stable);

        let mut state = AcceptState::new(nest_count);

        // 用户「换这条」：先把指定候选收进来，这个缺口就交给它。
        for candidate in &candidates {
            if !is_pinned(candidate) {
                continue;
            }
            if !try_accept(&mut state, candidate, true) {
                continue;
            }
            for group_id in &candidate.group_ids {
                state.pinned_cells.insert(cell_key(
                    &candidate.nature_name,
                    candidate.grade,
                    *group_id,
                ));
            }
        }

        let mut normal_chance_by_cell: HashMap<String, f64> = HashMap::new();
        for candidate in normal60_list.iter().chain(normal30_list.iter()) {
            let chance = if candidate.tier == NestTier::Normal60 {
                0.6
            } else {
                0.3
            };
            for group_id in &candidate.group_ids {
                let key = cell_key(&candidate.nature_name, candidate.grade, *group_id);
                let entry = normal_chance_by_cell.entry(key).or_insert(0.0);
                if chance > *entry {
                    *entry = chance;
                }
            }
        }
        let mother_of = |candidate: &Candidate| -> usize {
            if account_owned[candidate.p1].gender == PetGender::Female {
                candidate.p1
            } else {
                candidate.p2
            }
        };
        let father_of = |candidate: &Candidate| -> usize {
            if account_owned[candidate.p1].gender == PetGender::Male {
                candidate.p1
            } else {
                candidate.p2
            }
        };
        let academy_gain = |candidate: &Candidate| -> f64 {
            let gain: f64 = candidate
                .group_ids
                .iter()
                .map(|group_id| {
                    1.0 - normal_chance_by_cell
                        .get(&cell_key(
                            &candidate.nature_name,
                            candidate.grade,
                            *group_id,
                        ))
                        .copied()
                        .unwrap_or(0.0)
                })
                .sum();
            gain * stud_gender_factor(mother_of(candidate))
        };

        // 候选按「坐学院小窝的那只」分组，组内按收益排，组间也按总收益排。
        let academy_by_pet: Vec<Vec<Candidate>> = {
            let mut by_pet: Vec<(usize, Vec<Candidate>)> = Vec::new();
            for candidate in &academy_list {
                let Some(academy) = candidate.academy else {
                    continue;
                };
                if let Some((_, list)) = by_pet.iter_mut().find(|(pet, _)| *pet == academy) {
                    list.push(candidate.clone());
                } else {
                    by_pet.push((academy, vec![candidate.clone()]));
                }
            }
            let score_of = |list: &[Candidate]| -> f64 {
                let mut by_cell: HashMap<String, f64> = HashMap::new();
                for candidate in list {
                    for group_id in &candidate.group_ids {
                        let key = cell_key(&candidate.nature_name, candidate.grade, *group_id);
                        let gain = 1.0 - normal_chance_by_cell.get(&key).copied().unwrap_or(0.0);
                        let entry = by_cell.entry(key).or_insert(0.0);
                        if gain > *entry {
                            *entry = gain;
                        }
                    }
                }
                let mut values: Vec<f64> = by_cell.values().copied().collect();
                values.sort_by(|a, b| b.partial_cmp(a).unwrap_or(Ordering::Equal));
                values.into_iter().take(MAX_ACADEMY_PARTNERS).sum()
            };
            let mut entries: Vec<(Vec<Candidate>, f64)> = by_pet
                .into_iter()
                .map(|(_, mut list)| {
                    list.sort_by(|a, b| {
                        academy_gain(b)
                            .partial_cmp(&academy_gain(a))
                            .unwrap_or(Ordering::Equal)
                            .then_with(|| by_groups_then_stable(a, b))
                    });
                    let score = score_of(&list);
                    (list, score)
                })
                .collect();
            entries.sort_by(|a, b| {
                b.1.partial_cmp(&a.1)
                    .unwrap_or(Ordering::Equal)
                    .then_with(|| by_groups_then_stable(&a.0[0], &b.0[0]))
            });
            entries.into_iter().map(|(list, _)| list).collect()
        };

        // 每只精灵在所有候选里出现的次数。
        let mut candidate_degree: HashMap<usize, usize> = HashMap::new();
        for candidate in &candidates {
            *candidate_degree.entry(candidate.p1).or_insert(0) += 1;
            *candidate_degree.entry(candidate.p2).or_insert(0) += 1;
        }

        let order_academy = |list: &[Candidate]| -> Vec<Candidate> {
            let partner_of = |candidate: &Candidate| -> usize {
                if Some(candidate.p1) == candidate.academy {
                    candidate.p2
                } else {
                    candidate.p1
                }
            };
            let mut ranked: Vec<Candidate> = list.to_vec();
            ranked.sort_by(|a, b| {
                candidate_degree
                    .get(&partner_of(a))
                    .copied()
                    .unwrap_or(0)
                    .cmp(&candidate_degree.get(&partner_of(b)).copied().unwrap_or(0))
            });
            let mut covered: HashSet<String> = HashSet::new();
            let mut fresh: Vec<Candidate> = Vec::new();
            let mut fallback: Vec<Candidate> = Vec::new();
            for candidate in ranked {
                let cells: Vec<String> = candidate
                    .group_ids
                    .iter()
                    .map(|group_id| cell_key(&candidate.nature_name, candidate.grade, *group_id))
                    .collect();
                if cells.iter().any(|key| !covered.contains(key)) {
                    for key in &cells {
                        covered.insert(key.clone());
                    }
                    fresh.push(candidate);
                } else {
                    fallback.push(candidate);
                }
            }
            fresh.extend(fallback);
            fresh
        };

        let accept_tier = |list: &[Candidate], state: &mut AcceptState| {
            let mut pending: Vec<bool> = vec![true; list.len()];
            for _ in 0..list.len() {
                let mut males: i64 = 0;
                let mut females: i64 = 0;
                for pet in &state.placed {
                    if account_owned[*pet].gender == PetGender::Male {
                        males += 1;
                    } else {
                        females += 1;
                    }
                }
                let gap = males - females;
                let mut best: Option<usize> = None;
                let mut best_gap = i64::MAX;
                for (index, candidate) in list.iter().enumerate() {
                    if !pending[index] {
                        continue;
                    }
                    let father_in = i64::from(state.placed.contains(&father_of(candidate)));
                    let mother_in = i64::from(state.placed.contains(&mother_of(candidate)));
                    let after = (gap + (1 - father_in) - (1 - mother_in)).abs();
                    if after < best_gap {
                        best_gap = after;
                        best = Some(index);
                    }
                }
                let Some(index) = best else {
                    break;
                };
                pending[index] = false;
                try_accept(state, &list[index], is_pinned(&list[index]));
            }
        };

        let expected_value_of = |candidate: &Candidate| -> f64 {
            candidate.tier.chance()
                * candidate.group_ids.len() as f64
                * stud_gender_factor(mother_of(candidate))
        };
        let blocked_value_of = |candidate: &Candidate| -> f64 {
            let mut sum = 0.0;
            for line in normal60_list.iter().chain(normal30_list.iter()) {
                if line.nature_name == candidate.nature_name && line.grade == candidate.grade {
                    continue;
                }
                let shares = line.p1 == candidate.p1
                    || line.p1 == candidate.p2
                    || line.p2 == candidate.p1
                    || line.p2 == candidate.p2;
                if shares {
                    sum += expected_value_of(line);
                }
            }
            sum
        };
        let mut early_academy: Vec<(Candidate, f64)> = academy_list
            .iter()
            .map(|candidate| {
                let net = expected_value_of(candidate) - blocked_value_of(candidate);
                (candidate.clone(), net)
            })
            .filter(|(_, net)| *net > 1e-9)
            .collect();
        early_academy.sort_by(|a, b| {
            b.1.partial_cmp(&a.1)
                .unwrap_or(Ordering::Equal)
                .then_with(|| by_groups_then_stable(&a.0, &b.0))
        });
        let mut early_by_pet: Vec<(usize, Vec<(Candidate, f64)>)> = Vec::new();
        for entry in early_academy {
            let Some(academy) = entry.0.academy else {
                continue;
            };
            if let Some((_, list)) = early_by_pet.iter_mut().find(|(pet, _)| *pet == academy) {
                list.push(entry);
            } else {
                early_by_pet.push((academy, vec![entry]));
            }
        }
        let mut early_groups: Vec<(Vec<(Candidate, f64)>, f64)> = early_by_pet
            .into_iter()
            .map(|(_, list)| {
                let score: f64 = list
                    .iter()
                    .take(MAX_ACADEMY_PARTNERS)
                    .map(|(_, net)| *net)
                    .sum();
                (list, score)
            })
            .collect();
        early_groups.sort_by(|a, b| {
            b.1.partial_cmp(&a.1)
                .unwrap_or(Ordering::Equal)
                .then_with(|| by_groups_then_stable(&a.0[0].0, &b.0[0].0))
        });
        if let Some((list, _)) = early_groups.first() {
            for (candidate, _) in list {
                if state.academy_partners >= MAX_ACADEMY_PARTNERS {
                    break;
                }
                if let Some(academy_pet) = state.academy_pet {
                    if candidate.academy != Some(academy_pet) {
                        break;
                    }
                }
                try_accept(&mut state, candidate, is_pinned(candidate));
            }
        }

        accept_tier(&normal60_list, &mut state);
        for list in &academy_by_pet {
            let pet = list.first().and_then(|candidate| candidate.academy);
            if let Some(academy_pet) = state.academy_pet {
                if pet != Some(academy_pet) {
                    continue;
                }
            }
            for candidate in order_academy(list) {
                try_accept(&mut state, &candidate, is_pinned(&candidate));
            }
            if state.academy_pet.is_some() {
                break;
            }
        }
        accept_tier(&normal30_list, &mut state);

        // —— 编组：学院簇单独成组，普通配对再按共享精灵并组 ——
        let mut component_of: HashMap<usize, usize> = HashMap::new();
        let mut component_count: usize = 0;
        if let Some(academy_pet) = state.academy_pet {
            component_of.insert(academy_pet, 0);
            for candidate in &state.accepted {
                if candidate.tier != NestTier::Academy {
                    continue;
                }
                component_of.insert(candidate.p1, 0);
                component_of.insert(candidate.p2, 0);
            }
            component_count = 1;
        }
        for candidate in &state.accepted {
            if candidate.tier == NestTier::Academy {
                continue;
            }
            let a = component_of.get(&candidate.p1).copied();
            let b = component_of.get(&candidate.p2).copied();
            match (a, b) {
                (None, None) => {
                    component_of.insert(candidate.p1, component_count);
                    component_of.insert(candidate.p2, component_count);
                    component_count += 1;
                }
                (Some(a), Some(b)) => {
                    if a != b {
                        for id in component_of.values_mut() {
                            if *id == b {
                                *id = a;
                            }
                        }
                    }
                }
                (Some(a), None) => {
                    component_of.insert(candidate.p2, a);
                }
                (None, Some(b)) => {
                    component_of.insert(candidate.p1, b);
                }
            }
        }
        let mut components: Vec<Vec<usize>> = vec![Vec::new(); component_count];
        for (&pet, &id) in &component_of {
            components[id].push(pet);
        }
        components.retain(|pets| !pets.is_empty());

        let nature_chance_for = |mother: usize, father: usize, nature_name: &str| -> f64 {
            if state.academy_pet == Some(mother) || state.academy_pet == Some(father) {
                let academy_pet = state
                    .academy_pet
                    .expect("academy comparison implies academy pet exists");
                return if account_owned[academy_pet].nature == nature_name {
                    1.0
                } else {
                    0.0
                };
            }
            let m = account_owned[mother].nature == nature_name;
            let f = account_owned[father].nature == nature_name;
            if m && f {
                0.6
            } else if m || f {
                0.3
            } else {
                0.0
            }
        };
        let mut target_links: HashMap<String, bool> = HashMap::new();
        let mut is_target_link = |mother: usize, father: usize| -> bool {
            let key = pair_pets_key(mother, father);
            if let Some(&hit) = target_links.get(&key) {
                return hit;
            }
            let mother_groups = groups_of(mother);
            let target = input.coverage.cells.iter().any(|cell| {
                mother_groups.contains(&cell.slot.group_id)
                    && nature_chance_for(mother, father, &cell.slot.nature_name) > 0.0
                    && matches_target_grade(account_owned[mother], cell.slot.grade, mode)
                    && matches_target_grade(account_owned[father], cell.slot.grade, mode)
            });
            target_links.insert(key, target);
            target
        };

        // —— 摆位 ——
        let accepted_pairs: HashSet<String> = state
            .accepted
            .iter()
            .map(|candidate| pair_pets_key(candidate.p1, candidate.p2))
            .collect();
        let mut degree: HashMap<usize, usize> = HashMap::new();
        for candidate in &state.accepted {
            *degree.entry(candidate.p1).or_insert(0) += 1;
            *degree.entry(candidate.p2).or_insert(0) += 1;
        }
        let mut score_placement =
            |pet: usize, position: NestPosition, already: &[Placement<usize>]| -> Vec<f64> {
                let mut accepted_realized: f64 = 0.0;
                let mut blocked: f64 = 0.0;
                let mut bonus_targets: f64 = 0.0;
                let mut span: f64 = 0.0;
                for other in already {
                    let distance = center_distance(position, other.position);
                    span += distance;
                    if distance > PAIR_RANGE as f64 {
                        continue;
                    }
                    if accepted_pairs.contains(&pair_pets_key(pet, other.item)) {
                        accepted_realized += 1.0;
                    }
                    if account_owned[pet].gender == PetGender::Unknown
                        || account_owned[other.item].gender == PetGender::Unknown
                    {
                        continue;
                    }
                    if account_owned[pet].gender == account_owned[other.item].gender {
                        continue;
                    }
                    if !shares_group(&all_groups, pet, other.item) {
                        continue;
                    }
                    let mother_pet = if account_owned[pet].gender == PetGender::Female {
                        pet
                    } else {
                        other.item
                    };
                    let father_pet = if account_owned[pet].gender == PetGender::Male {
                        pet
                    } else {
                        other.item
                    };
                    if is_target_link(mother_pet, father_pet) {
                        bonus_targets += 1.0;
                    } else {
                        blocked += 1.0;
                    }
                }
                vec![accepted_realized, -blocked, bonus_targets, -span]
            };
        let ordered_components: Vec<Vec<usize>> = components
            .iter()
            .map(|pets| {
                let mut ordered = pets.clone();
                ordered.sort_by(|a, b| {
                    let acad_a = usize::from(state.academy_pet != Some(*a));
                    let acad_b = usize::from(state.academy_pet != Some(*b));
                    acad_a
                        .cmp(&acad_b)
                        .then_with(|| {
                            degree
                                .get(b)
                                .copied()
                                .unwrap_or(0)
                                .cmp(&degree.get(a).copied().unwrap_or(0))
                        })
                        .then_with(|| a.cmp(b))
                });
                ordered
            })
            .collect();
        let mut clusters: Vec<Vec<NestPosition>> = Vec::new();
        for pets in &ordered_components {
            let placed = place_greedy(pets, |pet: &usize, position, already| {
                score_placement(*pet, position, already)
            });
            clusters.push(placed.into_iter().map(|item| item.position).collect());
        }
        let clusters = arrange_clusters(&clusters);
        let mut placements: Vec<PlacementCluster> = Vec::new();
        for (cluster, pets) in ordered_components.iter().enumerate() {
            for (index, &pet) in pets.iter().enumerate() {
                placements.push(PlacementCluster {
                    pet,
                    position: clusters[cluster][index],
                    cluster,
                });
            }
        }

        // —— 配窝建议：只保留摆位后真的连得上的边 ——
        let mut positions: HashMap<usize, NestPosition> = HashMap::new();
        for item in &placements {
            positions.insert(item.pet, item.position);
        }
        let mut pairings: Vec<NestPairing> = Vec::new();
        let mut active_pets: HashSet<usize> = HashSet::new();
        for candidate in &state.accepted {
            let mother_pet = if account_owned[candidate.p1].gender == PetGender::Female {
                candidate.p1
            } else {
                candidate.p2
            };
            let father_pet = if account_owned[candidate.p1].gender == PetGender::Male {
                candidate.p1
            } else {
                candidate.p2
            };
            let (Some(&mother_position), Some(&father_position)) =
                (positions.get(&mother_pet), positions.get(&father_pet))
            else {
                continue;
            };
            if !nests_connect(mother_position, father_position) {
                continue;
            }
            active_pets.insert(mother_pet);
            active_pets.insert(father_pet);
            let mother = to_nest_pet(mother_pet);
            let father = to_nest_pet(father_pet);
            let academy_parent = if candidate.tier == NestTier::Academy {
                candidate.academy.map(to_nest_pet)
            } else {
                None
            };
            let partner = match &academy_parent {
                Some(parent) if parent.key == mother.key => father.clone(),
                Some(_) => mother.clone(),
                None => father.clone(),
            };
            let mut group_ids = candidate.group_ids.clone();
            group_ids.sort_unstable();
            let chance = candidate.tier.chance();
            pairings.push(NestPairing {
                tier: candidate.tier,
                group_ids,
                nature_name: candidate.nature_name.clone(),
                grade: candidate.grade,
                account: account.clone(),
                expected: expected_outcome(
                    &mother,
                    &candidate.nature_name,
                    candidate.grade,
                    account_owned[father_pet].voice_db,
                    account_owned[mother_pet].voice_db,
                ),
                father,
                mother,
                academy_parent,
                partner,
                nature_chance: chance,
                expected_value: chance
                    * candidate.group_ids.len() as f64
                    * stud_gender_factor(mother_pet),
                distance: center_distance(mother_position, father_position),
                father_position,
                mother_position,
            });
        }

        let active_placements: Vec<&PlacementCluster> = placements
            .iter()
            .filter(|item| active_pets.contains(&item.pet))
            .collect();
        let active_clusters: Vec<Vec<NestPosition>> = (0..clusters.len())
            .map(|cluster| {
                active_placements
                    .iter()
                    .filter(|item| item.cluster == cluster)
                    .map(|item| item.position)
                    .collect()
            })
            .collect();

        // 摆位体检：摆出来的连线里有没有「不是目标」的。
        let mut blocked_links: Vec<BlockedLink> = Vec::new();
        for i in 0..active_placements.len() {
            for j in (i + 1)..active_placements.len() {
                let a = active_placements[i];
                let b = active_placements[j];
                if !nests_connect(a.position, b.position) {
                    continue;
                }
                if account_owned[a.pet].gender == PetGender::Unknown
                    || account_owned[b.pet].gender == PetGender::Unknown
                {
                    continue;
                }
                if account_owned[a.pet].gender == account_owned[b.pet].gender {
                    continue;
                }
                if !shares_group(&all_groups, a.pet, b.pet) {
                    continue;
                }
                let mother_pet = if account_owned[a.pet].gender == PetGender::Female {
                    a.pet
                } else {
                    b.pet
                };
                let father_pet = if account_owned[a.pet].gender == PetGender::Male {
                    a.pet
                } else {
                    b.pet
                };
                if is_target_link(mother_pet, father_pet) {
                    continue;
                }
                blocked_links.push(BlockedLink {
                    father: to_nest_pet(father_pet),
                    mother: to_nest_pet(mother_pet),
                    distance: center_distance(a.position, b.position),
                    reason: "这条连线产出的不是目标缺口（性格不对 / 档位不对 / 母方不在目标蛋组）"
                        .to_string(),
                });
            }
        }

        let mut filled_from_pairings: HashSet<String> = HashSet::new();
        for pairing in &pairings {
            for group_id in &pairing.group_ids {
                filled_from_pairings.insert(cell_key(
                    &pairing.nature_name,
                    pairing.grade,
                    *group_id,
                ));
            }
        }
        let reason_for = |cell: &PlanCell| -> UnfilledReason {
            let matched: Vec<usize> = (0..account_owned.len())
                .filter(|&idx| {
                    matches_target_grade(account_owned[idx], cell.grade, mode)
                        && in_group(groups_of(idx), cell.group_id)
                })
                .collect();
            if matched.is_empty() {
                return UnfilledReason::ToCollect;
            }
            let mother_carriers: Vec<usize> = matched
                .iter()
                .copied()
                .filter(|&idx| account_owned[idx].gender == PetGender::Female)
                .collect();
            if !mother_carriers.is_empty()
                && !mother_carriers.iter().any(|&idx| mother_produces_stud(idx))
            {
                return UnfilledReason::MaleScarce;
            }
            let matched_pets: Vec<OwnedPet> = matched
                .iter()
                .map(|&idx| account_owned[idx].clone())
                .collect();
            let slot = CoverageSlot {
                group_id: cell.group_id,
                nature_id: cell.nature_id,
                nature_name: cell.nature_name.clone(),
                grade: cell.grade,
            };
            let cell_state = cell_state_for(&matched_pets, &slot, |pet| {
                coverage_index.can_breed_male(pet)
            });
            if cell_state == CoverageState::Covered || cell_state == CoverageState::Breedable {
                UnfilledReason::NoRoom
            } else if cell_state == CoverageState::MissingStud {
                UnfilledReason::HasMother
            } else {
                UnfilledReason::ToCollect
            }
        };
        for cell in &cells {
            let key = cell_key(&cell.nature_name, cell.grade, cell.group_id);
            if filled_from_pairings.contains(&key) {
                continue;
            }
            if supply_cell_keys.contains(&key) {
                continue;
            }
            pending_accounts.push(account.clone());
            pending_unfilled.push(UnfilledItem {
                group_id: cell.group_id,
                nature_name: cell.nature_name.clone(),
                grade: cell.grade,
                reason: reason_for(cell),
            });
        }

        // —— 候选（没进当前方案、可自行替换）——
        let chosen_keys: HashSet<String> = pairings
            .iter()
            .map(|pairing| {
                equivalence_key(
                    pairing.tier,
                    &pairing.nature_name,
                    pairing.grade,
                    &pairing.mother,
                    &pairing.father,
                )
            })
            .collect();
        let mut alternatives: Vec<CandidateOption> = Vec::new();
        let mut alt_by_key: HashMap<String, usize> = HashMap::new();
        for candidate in &candidates {
            if candidate.tier == NestTier::Academy && !academy_list.contains(candidate) {
                continue;
            }
            let mother_pet = mother_of(candidate);
            let father_pet = father_of(candidate);
            let mother = to_nest_pet(mother_pet);
            let father = to_nest_pet(father_pet);
            let key = equivalence_key(
                candidate.tier,
                &candidate.nature_name,
                candidate.grade,
                &mother,
                &father,
            );
            if chosen_keys.contains(&key) {
                continue;
            }
            if let Some(&existing) = alt_by_key.get(&key) {
                alternatives[existing].count += 1;
                continue;
            }
            let academy_parent = candidate.academy.map(to_nest_pet);
            let partner = match &academy_parent {
                Some(parent) if parent.key == mother.key => father.clone(),
                Some(_) => mother.clone(),
                None => father.clone(),
            };
            let mut group_ids = candidate.group_ids.clone();
            group_ids.sort_unstable();
            let option = CandidateOption {
                tier: candidate.tier,
                group_ids,
                nature_name: candidate.nature_name.clone(),
                grade: candidate.grade,
                expected: expected_outcome(
                    &mother,
                    &candidate.nature_name,
                    candidate.grade,
                    account_owned[father_pet].voice_db,
                    account_owned[mother_pet].voice_db,
                ),
                mother,
                father,
                academy_parent,
                partner,
                nature_chance: candidate.tier.chance(),
                pair_key: pair_key_of(mother_pet, father_pet),
                new_nests: usize::from(!active_pets.contains(&mother_pet))
                    + usize::from(!active_pets.contains(&father_pet)),
                count: 1,
            };
            alt_by_key.insert(key, alternatives.len());
            alternatives.push(option);
        }
        alternatives.sort_by(|a, b| {
            a.tier
                .rank()
                .cmp(&b.tier.rank())
                .then_with(|| b.group_ids.len().cmp(&a.group_ids.len()))
                .then_with(|| {
                    a.group_ids
                        .first()
                        .copied()
                        .unwrap_or(0)
                        .cmp(&b.group_ids.first().copied().unwrap_or(0))
                })
                .then_with(|| compare(&a.nature_name, &b.nature_name))
        });

        pairings.sort_by(|a, b| {
            a.group_ids
                .first()
                .copied()
                .unwrap_or(0)
                .cmp(&b.group_ids.first().copied().unwrap_or(0))
                .then_with(|| compare(&a.nature_name, &b.nature_name))
        });
        let slots: Vec<NestSlot> = active_placements
            .iter()
            .map(|item| NestSlot {
                position: item.position,
                pet: to_nest_pet(item.pet),
                cluster: item.cluster,
                academy: state.academy_pet == Some(item.pet),
            })
            .collect();
        plans.push(NestPlan {
            account: account.clone(),
            pairings,
            blocked_links,
            slots,
            nests_used: active_placements.len(),
            nests_total: nest_count,
            clusters: active_clusters,
            unfilled: Vec::new(),
            delegated: Vec::new(),
            alternatives,
        });
    }

    // 收尾：每个号自己的缺口如实挂在自己名下。
    for plan in plans.iter_mut() {
        plan.unfilled = pending_unfilled
            .iter()
            .zip(pending_accounts.iter())
            .filter(|(_, entry_account)| *entry_account == &plan.account)
            .map(|(item, _)| item.clone())
            .collect();
    }
    // 跨号兜底：别的号方案里能出这一格 → 写成「由 X 号出蛋」。
    let delegated_all: Vec<Vec<DelegatedItem>> = (0..plans.len())
        .map(|index| {
            let plan = &plans[index];
            plan.unfilled
                .iter()
                .filter_map(|item| {
                    plans
                        .iter()
                        .enumerate()
                        .filter(|(other_index, _)| *other_index != index)
                        .find_map(|(_, other)| {
                            let donor = other.pairings.iter().any(|pairing| {
                                pairing.group_ids.contains(&item.group_id)
                                    && pairing.nature_name == item.nature_name
                                    && pairing.grade == item.grade
                            });
                            donor.then(|| DelegatedItem {
                                group_id: item.group_id,
                                nature_name: item.nature_name.clone(),
                                grade: item.grade,
                                by_account: other.account.clone(),
                            })
                        })
                })
                .collect()
        })
        .collect();
    for (index, delegated) in delegated_all.into_iter().enumerate() {
        plans[index].delegated = delegated;
    }

    plans.sort_by(|a, b| compare(&a.account, &b.account));
    plans
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::{check_layout, nests_overlap};
    use crate::pet_filters::PetGrade;
    use crate::stud_coverage::{CoverageCell, CoverageSlot, CoverageState};

    fn species_base() -> Vec<Species> {
        vec![
            Species {
                key: "a".into(),
                game_id: 801,
                name: "母方兽".into(),
                number: "801".into(),
                egg_groups: vec![2],
                male_capable: Some(true),
                ..Default::default()
            },
            Species {
                key: "b".into(),
                game_id: 802,
                name: "七号兽".into(),
                number: "802".into(),
                egg_groups: vec![7],
                male_capable: Some(true),
                ..Default::default()
            },
            Species {
                key: "c".into(),
                game_id: 803,
                name: "双组兽".into(),
                number: "803".into(),
                egg_groups: vec![2, 7],
                male_capable: Some(true),
                ..Default::default()
            },
        ]
    }

    fn species_of(id: u32, name: &str, groups: Vec<i32>) -> Species {
        Species {
            key: format!("s{id}"),
            game_id: id,
            name: name.into(),
            number: id.to_string(),
            egg_groups: groups,
            male_capable: Some(true),
            ..Default::default()
        }
    }

    fn mk(game_id: u32, name: &str, gender: PetGender, nature: &str, account: &str) -> OwnedPet {
        OwnedPet {
            game_id,
            name: name.into(),
            gender,
            nature: nature.into(),
            voice_db: 100.0,
            medal_body: "大块头".into(),
            account: account.into(),
            is_shiny: false,
            ..Default::default()
        }
    }

    fn cell_with(group_id: u32, nature_name: &str, state: CoverageState) -> CoverageCell {
        CoverageCell {
            slot: CoverageSlot {
                group_id,
                nature_id: 2,
                nature_name: nature_name.into(),
                grade: PetGrade::DaWan.into(),
            },
            state,
            owner: None,
            matched: Vec::new(),
        }
    }

    fn cell(group_id: u32, nature_name: &str) -> CoverageCell {
        cell_with(group_id, nature_name, CoverageState::Breedable)
    }

    fn coverage(cells: Vec<CoverageCell>) -> StudCoverageResult {
        let len = cells.len();
        StudCoverageResult {
            total: len,
            covered: 0,
            cells,
            group_summary: Vec::new(),
            passed_groups: 0,
            group_count: len,
        }
    }

    fn plans_with(
        species: &[Species],
        owned: &[OwnedPet],
        coverage: &StudCoverageResult,
        mode: TargetMode,
        nest_count: Option<i64>,
        coverage_by_account: Option<&HashMap<String, StudCoverageResult>>,
        pinned: &[NestPin],
    ) -> Vec<NestPlan> {
        build_nest_plans(&NestPlanInput {
            species,
            owned,
            coverage,
            coverage_by_account,
            mode,
            nest_count,
            pinned,
        })
    }

    fn run(
        species: &[Species],
        owned: &[OwnedPet],
        coverage: &StudCoverageResult,
    ) -> Vec<NestPlan> {
        plans_with(
            species,
            owned,
            coverage,
            TargetMode::Perfect,
            None,
            None,
            &[],
        )
    }

    fn unfilled(group_id: u32, nature: &str, reason: UnfilledReason) -> UnfilledItem {
        UnfilledItem {
            group_id,
            nature_name: nature.into(),
            grade: PetGrade::DaWan.into(),
            reason,
        }
    }

    #[test]
    fn average_voice_truncates_toward_zero() {
        assert_eq!(average_voice(100.0, 100.0), 100.0);
        assert_eq!(average_voice(100.0, 99.0), 99.0);
        assert_eq!(average_voice(99.0, 100.0), 99.0);
        assert_eq!(average_voice(-99.0, -100.0), -99.0);
    }

    #[test]
    fn academy_cluster_is_separate_and_no_second_line_for_same_cell() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "胆小", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "莽撞", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执"), cell(2, "认真")]);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        assert_eq!(plan.pairings.len(), 2);
        let academy: Vec<_> = plan
            .pairings
            .iter()
            .filter(|p| p.tier == NestTier::Academy)
            .collect();
        assert_eq!(academy.len(), 1);
        assert_eq!(academy[0].academy_parent.as_ref().unwrap().nature, "认真");
        assert_eq!(academy[0].nature_chance, 1.0);
        assert_eq!(
            plan.pairings
                .iter()
                .filter(|p| p.tier == NestTier::Normal60)
                .count(),
            1
        );
        let sizes: Vec<usize> = plan.clusters.iter().map(Vec::len).collect();
        assert_eq!(sizes, vec![2, 2]);
        for i in 0..plan.clusters.len() {
            for j in (i + 1)..plan.clusters.len() {
                for &a in &plan.clusters[i] {
                    for &b in &plan.clusters[j] {
                        assert!(!nests_overlap(a, b));
                        assert!(!nests_connect(a, b));
                    }
                }
            }
        }
        let pairs: Vec<(NestPosition, NestPosition)> = plan
            .pairings
            .iter()
            .map(|p| (p.father_position, p.mother_position))
            .collect();
        assert!(check_layout(&plan.clusters, &pairs).ok);
        assert!(plan.blocked_links.is_empty());
        assert_eq!(plan.nests_used, 4);
        assert!(plan.unfilled.is_empty());
        assert_eq!(plan.slots.iter().filter(|slot| slot.academy).count(), 1);
    }

    #[test]
    fn second_academy_slot_goes_to_uncovered_cell() {
        let owned = vec![
            mk(803, "双组兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(802, "七号兽", PetGender::Female, "认真", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执"), cell(7, "固执")]);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        let mut groups: Vec<u32> = plan
            .pairings
            .iter()
            .filter(|p| p.tier == NestTier::Academy)
            .flat_map(|p| p.group_ids.clone())
            .collect();
        groups.sort_unstable();
        assert_eq!(groups, vec![2, 7]);
        assert!(plan.unfilled.is_empty());
    }

    #[test]
    fn academy_takes_one_target_and_reserves_partner() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(802, "七号兽", PetGender::Female, "认真", "账号甲"),
            mk(803, "双组兽", PetGender::Male, "胆小", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "认真"), cell(7, "认真")]);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        assert_eq!(
            plan.pairings
                .iter()
                .filter(|p| p.tier == NestTier::Academy)
                .count(),
            1
        );
        assert_eq!(plan.pairings.len(), 1);
        assert!(plan.blocked_links.is_empty());
        assert_eq!(plan.nests_used, 2);
        assert_eq!(
            plan.unfilled,
            vec![unfilled(7, "认真", UnfilledReason::NoRoom)]
        );
    }

    #[test]
    fn unknown_gender_cannot_be_academy_parent() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Unknown, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执")]);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        assert!(plan.pairings.is_empty());
        assert!(plan.slots.is_empty());
        assert_eq!(
            plan.unfilled,
            vec![unfilled(2, "固执", UnfilledReason::ToCollect)]
        );
    }

    #[test]
    fn neither_parent_with_target_nature_produces_nothing() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "胆小", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执")]);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        assert!(plan.pairings.is_empty());
        assert_eq!(plan.nests_used, 0);
        assert!(plan.slots.is_empty());
        assert_eq!(
            plan.unfilled,
            vec![unfilled(2, "固执", UnfilledReason::ToCollect)]
        );
    }

    #[test]
    fn academy_wins_when_only_one_nest_is_affordable() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "胆小", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执"), cell(2, "认真")]);
        let plans = plans_with(
            &species_base(),
            &owned,
            &cov,
            TargetMode::Perfect,
            Some(2),
            None,
            &[],
        );
        let plan = &plans[0];
        assert_eq!(plan.pairings.len(), 1);
        assert_eq!(plan.pairings[0].tier, NestTier::Academy);
        assert_eq!(plan.pairings[0].nature_name, "认真");
        assert_eq!(plan.nests_used, 2);
        assert_eq!(
            plan.unfilled,
            vec![unfilled(2, "固执", UnfilledReason::NoRoom)]
        );
    }

    #[test]
    fn male_scarce_mother_species_is_not_a_stud_route() {
        let mut species = species_base();
        species.push(Species {
            key: "scarce".into(),
            game_id: 810,
            name: "少公兽".into(),
            number: "810".into(),
            egg_groups: vec![2],
            male_capable: Some(true),
            gender_ratio: Some(crate::species::GenderRatio {
                male: 2.0,
                female: 8.0,
            }),
            ..Default::default()
        });
        let owned = vec![
            mk(810, "少公兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执")]);
        let plans = run(&species, &owned, &cov);
        let plan = &plans[0];
        assert!(plan.pairings.is_empty());
        assert_eq!(
            plan.unfilled,
            vec![unfilled(2, "固执", UnfilledReason::MaleScarce)]
        );
    }

    #[test]
    fn academy_lifts_two_low_chance_groups_before_normal60() {
        let owned = vec![
            mk(803, "双组兽", PetGender::Female, "胆小", "账号甲"),
            mk(803, "双组兽", PetGender::Male, "固执", "账号甲"),
            mk(803, "双组兽", PetGender::Female, "固执", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "胆小"), cell(7, "胆小"), cell(2, "固执")]);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        let academy: Vec<_> = plan
            .pairings
            .iter()
            .filter(|p| p.tier == NestTier::Academy)
            .collect();
        assert_eq!(academy.len(), 1);
        assert_eq!(academy[0].nature_name, "胆小");
        assert!(academy[0]
            .academy_parent
            .as_ref()
            .unwrap()
            .name
            .contains("双组兽"));
        assert_eq!(academy[0].group_ids, vec![2, 7]);
        assert_eq!(
            plan.unfilled,
            vec![unfilled(2, "固执", UnfilledReason::NoRoom)]
        );
    }

    #[test]
    fn each_account_fills_same_cell_for_itself() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号乙"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号乙"),
        ];
        let cov = coverage(vec![cell(2, "固执")]);
        let plans = run(&species_base(), &owned, &cov);
        assert_eq!(plans.len(), 2);
        assert_eq!(plans.iter().map(|p| p.pairings.len()).sum::<usize>(), 2);
        assert!(plans
            .iter()
            .all(|p| p.unfilled.is_empty() && p.delegated.is_empty()));
    }

    #[test]
    fn per_account_coverage_reveals_gap_for_account_b() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号乙"),
            mk(801, "母方兽", PetGender::Male, "胆小", "账号乙"),
        ];
        let cov = coverage(vec![cell_with(2, "固执", CoverageState::Covered)]);
        let mut by = HashMap::new();
        by.insert(
            "账号甲".to_string(),
            coverage(vec![cell_with(2, "固执", CoverageState::Covered)]),
        );
        by.insert("账号乙".to_string(), coverage(vec![cell(2, "固执")]));
        let plans = plans_with(
            &species_base(),
            &owned,
            &cov,
            TargetMode::Perfect,
            None,
            Some(&by),
            &[],
        );
        let yi = plans.iter().find(|p| p.account == "账号乙").unwrap();
        assert!(!yi.pairings.is_empty());
        assert_eq!(yi.pairings[0].nature_name, "固执");
        let jia = plans.iter().find(|p| p.account == "账号甲").unwrap();
        assert!(jia.pairings.is_empty());
    }

    #[test]
    fn gap_other_account_can_hatch_is_delegated() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号乙"),
        ];
        let cov = coverage(vec![cell(2, "固执")]);
        let plans = run(&species_base(), &owned, &cov);
        let yi = plans.iter().find(|p| p.account == "账号乙").unwrap();
        assert!(yi.pairings.is_empty());
        assert_eq!(
            yi.unfilled,
            vec![unfilled(2, "固执", UnfilledReason::HasMother)]
        );
        assert_eq!(
            yi.delegated,
            vec![DelegatedItem {
                group_id: 2,
                nature_name: "固执".into(),
                grade: PetGrade::DaWan.into(),
                by_account: "账号甲".into(),
            }]
        );
    }

    #[test]
    fn complete_account_still_produces_eggs_for_other_account() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号乙"),
        ];
        let cov = coverage(vec![cell_with(2, "固执", CoverageState::Covered)]);
        let mut by = HashMap::new();
        by.insert(
            "账号甲".to_string(),
            coverage(vec![cell_with(2, "固执", CoverageState::Covered)]),
        );
        by.insert(
            "账号乙".to_string(),
            coverage(vec![cell_with(2, "固执", CoverageState::MissingStud)]),
        );
        let plans = plans_with(
            &species_base(),
            &owned,
            &cov,
            TargetMode::Perfect,
            None,
            Some(&by),
            &[],
        );
        let jia = plans.iter().find(|p| p.account == "账号甲").unwrap();
        let yi = plans.iter().find(|p| p.account == "账号乙").unwrap();
        assert!(jia.unfilled.is_empty());
        assert_eq!(jia.pairings.len(), 1);
        assert_eq!(jia.pairings[0].nature_name, "固执");
        assert!(jia.pairings[0].group_ids.contains(&2));
        assert!(yi.pairings.is_empty());
        assert_eq!(yi.delegated.len(), 1);
        assert_eq!(yi.delegated[0].by_account, "账号甲");
    }

    #[test]
    fn breeding_does_not_cross_accounts() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "固执", "账号乙"),
            mk(801, "母方兽", PetGender::Male, "胆小", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执")]);
        let plans = run(&species_base(), &owned, &cov);
        assert_eq!(plans.len(), 2);
        let jia = plans.iter().find(|p| p.account == "账号甲").unwrap();
        assert!(jia.pairings.is_empty());
    }

    #[test]
    fn no_redundant_lines_for_same_gap() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执")]);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        assert_eq!(plan.pairings.len(), 1);
        assert_eq!(plan.nests_used, 2);
        assert!(plan.unfilled.is_empty());
    }

    #[test]
    fn identical_looking_pets_are_distinct_individuals() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执")]);
        let plans = plans_with(
            &species_base(),
            &owned,
            &cov,
            TargetMode::Perfect,
            Some(1),
            None,
            &[],
        );
        let plan = &plans[0];
        assert_eq!(plan.alternatives.len(), 1);
        assert_eq!(plan.alternatives[0].count, 2);
    }

    #[test]
    fn one_line_can_fill_two_nature_gaps() {
        let species = vec![
            species_of(901, "噼啪鸟", vec![2]),
            species_of(902, "粉星仔", vec![2]),
            species_of(904, "鸭吉吉", vec![7, 8]),
            species_of(905, "七号兽母", vec![7]),
            species_of(906, "八号兽母", vec![8]),
        ];
        let owned = vec![
            mk(901, "噼啪鸟", PetGender::Female, "平和", "账号甲"),
            mk(902, "粉星仔", PetGender::Male, "开朗", "账号甲"),
            mk(904, "鸭吉吉", PetGender::Male, "胆小", "账号甲"),
            mk(905, "七号兽母", PetGender::Female, "认真", "账号甲"),
            mk(906, "八号兽母", PetGender::Female, "认真", "账号甲"),
        ];
        let cov = coverage(vec![
            cell(2, "开朗"),
            cell(2, "平和"),
            cell(7, "胆小"),
            cell(8, "胆小"),
        ]);
        let plans = run(&species, &owned, &cov);
        let plan = &plans[0];
        let mut natures: Vec<String> = plan
            .pairings
            .iter()
            .filter(|p| p.mother.name == "噼啪鸟" && p.father.name == "粉星仔")
            .map(|p| p.nature_name.clone())
            .collect();
        natures.sort();
        assert_eq!(natures, vec!["平和".to_string(), "开朗".to_string()]);
        assert!(plan.unfilled.is_empty());
    }

    #[test]
    fn academy_multi_group_not_dropped_when_one_group_has_60() {
        let owned = vec![
            mk(803, "双组兽", PetGender::Male, "固执", "账号甲"),
            mk(803, "双组兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执"), cell(7, "固执")]);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        let academy: Vec<_> = plan
            .pairings
            .iter()
            .filter(|p| p.tier == NestTier::Academy)
            .collect();
        assert_eq!(academy.len(), 1);
        assert_eq!(academy[0].group_ids, vec![2, 7]);
        assert!(plan.unfilled.is_empty());
    }

    #[test]
    fn pinned_candidate_takes_over_when_nests_are_short() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "认真", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执"), cell(2, "认真")]);
        let auto = plans_with(
            &species_base(),
            &owned,
            &cov,
            TargetMode::Perfect,
            Some(2),
            None,
            &[],
        );
        assert_eq!(auto[0].pairings.len(), 1);
        assert_eq!(auto[0].pairings[0].nature_name, "固执");
        let pair_key = "母方兽|认真×母方兽|认真";
        let wanted = auto[0]
            .alternatives
            .iter()
            .find(|o| o.nature_name == "认真" && o.pair_key == pair_key)
            .expect("wanted alternative");
        assert_eq!(wanted.new_nests, 2);
        let pinned = vec![NestPin {
            account: "账号甲".into(),
            nature_name: "认真".into(),
            grade: PetGrade::DaWan.into(),
            pair_key: pair_key.into(),
        }];
        let forced = plans_with(
            &species_base(),
            &owned,
            &cov,
            TargetMode::Perfect,
            Some(2),
            None,
            &pinned,
        );
        assert_eq!(forced[0].pairings.len(), 1);
        assert_eq!(forced[0].pairings[0].nature_name, "认真");
        assert_eq!(forced[0].pairings[0].tier, NestTier::Academy);
        let names: Vec<&str> = forced[0]
            .unfilled
            .iter()
            .map(|i| i.nature_name.as_str())
            .collect();
        assert_eq!(names, vec!["固执"]);
    }

    #[test]
    fn alternatives_report_new_nests_and_pair_key() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "认真", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执"), cell(2, "认真")]);
        let plans = plans_with(
            &species_base(),
            &owned,
            &cov,
            TargetMode::Perfect,
            Some(2),
            None,
            &[],
        );
        let alt = plans[0]
            .alternatives
            .iter()
            .find(|o| o.nature_name == "认真" && o.pair_key == "母方兽|认真×母方兽|认真")
            .unwrap();
        assert_eq!(alt.new_nests, 2);
    }

    #[test]
    fn abandoned_academy_tier_not_listed_as_alternative() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "认真", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执"), cell(2, "认真")]);
        let plans = plans_with(
            &species_base(),
            &owned,
            &cov,
            TargetMode::Perfect,
            Some(2),
            None,
            &[],
        );
        let plan = &plans[0];
        assert!(!plan.alternatives.is_empty());
        assert!(plan
            .alternatives
            .iter()
            .all(|o| o.tier != NestTier::Academy));
    }

    #[test]
    fn identical_name_nature_grade_candidates_merged_with_count() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执")]);
        let plans = plans_with(
            &species_base(),
            &owned,
            &cov,
            TargetMode::Perfect,
            Some(1),
            None,
            &[],
        );
        let plan = &plans[0];
        assert_eq!(plan.alternatives.len(), 1);
        assert_eq!(plan.alternatives[0].count, 2);
    }

    #[test]
    fn covered_cells_do_not_false_report_blocked_links() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
        ];
        let cov = coverage(vec![
            cell(2, "认真"),
            cell_with(2, "固执", CoverageState::Covered),
        ]);
        let plans = run(&species_base(), &owned, &cov);
        assert!(plans[0].blocked_links.is_empty());
    }

    #[test]
    fn academy_nest_goes_to_pet_covering_two_groups_not_first_come() {
        let species = vec![
            species_of(901, "火花", vec![2, 7]),
            species_of(902, "矮脚爬爬", vec![2]),
            species_of(903, "小独角兽", vec![7]),
            species_of(904, "鸭吉吉", vec![8]),
            species_of(905, "粉星仔", vec![8]),
        ];
        let owned = vec![
            mk(901, "火花", PetGender::Male, "开朗", "账号甲"),
            mk(902, "矮脚爬爬", PetGender::Female, "认真", "账号甲"),
            mk(903, "小独角兽", PetGender::Female, "认真", "账号甲"),
            mk(904, "鸭吉吉", PetGender::Male, "胆小", "账号甲"),
            mk(905, "粉星仔", PetGender::Female, "认真", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "开朗"), cell(7, "开朗"), cell(8, "胆小")]);
        let plans = run(&species, &owned, &cov);
        let plan = &plans[0];
        let academy: Vec<_> = plan
            .pairings
            .iter()
            .filter(|p| p.tier == NestTier::Academy)
            .collect();
        assert_eq!(academy.len(), 2);
        assert!(academy
            .iter()
            .all(|p| p.academy_parent.as_ref().unwrap().nature == "开朗"));
        let unique_groups: HashSet<u32> =
            academy.iter().flat_map(|p| p.group_ids.clone()).collect();
        assert_eq!(unique_groups.len(), 2);
        let normal: Vec<_> = plan
            .pairings
            .iter()
            .filter(|p| p.tier != NestTier::Academy)
            .collect();
        assert_eq!(normal.len(), 1);
        assert_eq!(normal[0].nature_name, "胆小");
        assert_eq!(normal[0].tier, NestTier::Normal30);
        assert!(plan.unfilled.is_empty());
    }

    #[test]
    fn gender_balance_spreads_two_cells_over_two_mothers() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(803, "双组兽", PetGender::Male, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "平和", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "开朗", "账号甲"),
            mk(803, "双组兽", PetGender::Female, "胆小", "账号甲"),
        ];
        let cov = coverage(vec![
            cell(2, "平和"),
            cell(2, "开朗"),
            cell(2, "胆小"),
            cell(7, "胆小"),
        ]);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        let males = plan
            .slots
            .iter()
            .filter(|s| s.pet.gender == PetGender::Male)
            .count();
        let females = plan
            .slots
            .iter()
            .filter(|s| s.pet.gender == PetGender::Female)
            .count();
        assert_eq!((males, females), (3, 3));
        assert!(plan.unfilled.is_empty());
    }

    #[test]
    fn prefers_one_to_one_gender_ratio_when_extra_fathers_exist() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "胆小", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "天真", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "调皮", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执"), cell(2, "认真"), cell(2, "胆小")]);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        let males = plan
            .slots
            .iter()
            .filter(|s| s.pet.gender == PetGender::Male)
            .count();
        let females = plan
            .slots
            .iter()
            .filter(|s| s.pet.gender == PetGender::Female)
            .count();
        assert_eq!((males, females), (3, 3));
        assert!(plan.unfilled.is_empty());
    }

    #[test]
    fn b10_large_cluster_all_edges_connected_and_non_overlapping() {
        let owned = vec![
            mk(801, "母方兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "认真", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "胆小", "账号甲"),
            mk(801, "母方兽", PetGender::Female, "莽撞", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "固执", "账号甲"),
        ];
        let cov = coverage(vec![
            cell(2, "固执"),
            cell(2, "认真"),
            cell(2, "胆小"),
            cell(2, "莽撞"),
        ]);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        assert_eq!(plan.clusters.len(), 1);
        assert!(plan.nests_used >= 5);
        let positions: Vec<NestPosition> = plan.slots.iter().map(|s| s.position).collect();
        for i in 0..positions.len() {
            for j in (i + 1)..positions.len() {
                assert!(!nests_overlap(positions[i], positions[j]));
            }
        }
        for p in &plan.pairings {
            assert!(nests_connect(p.father_position, p.mother_position));
        }
        let pairs: Vec<(NestPosition, NestPosition)> = plan
            .pairings
            .iter()
            .map(|p| (p.father_position, p.mother_position))
            .collect();
        assert!(check_layout(&plan.clusters, &pairs).ok);
        assert!(plan.blocked_links.is_empty());
    }

    #[test]
    fn pure_female_species_never_produces_studs() {
        let mut species = species_base();
        species.push(Species {
            key: "d".into(),
            game_id: 804,
            name: "纯母兽".into(),
            number: "804".into(),
            egg_groups: vec![2],
            male_capable: Some(false),
            ..Default::default()
        });
        let owned = vec![
            mk(804, "纯母兽", PetGender::Female, "固执", "账号甲"),
            mk(801, "母方兽", PetGender::Male, "胆小", "账号甲"),
        ];
        let cov = coverage(vec![cell(2, "固执")]);
        let plans = run(&species, &owned, &cov);
        let plan = &plans[0];
        assert!(plan.pairings.is_empty());
        assert!(plan.slots.is_empty());
        assert_eq!(
            plan.unfilled,
            vec![unfilled(2, "固执", UnfilledReason::MaleScarce)]
        );
    }

    #[test]
    fn unrelated_natures_do_not_break_reused_stud_pool() {
        let owned = vec![
            mk(802, "七号兽", PetGender::Male, "勤奋", "账号甲"),
            mk(803, "双组兽", PetGender::Female, "固执", "账号甲"),
        ];
        let mut cells: Vec<CoverageCell> = (0..16).map(|i| cell(2, &format!("缺口{i}"))).collect();
        cells.push(cell(2, "固执"));
        let cov = coverage(cells);
        let plans = run(&species_base(), &owned, &cov);
        let plan = &plans[0];
        assert_eq!(plan.pairings.len(), 1);
        assert_eq!(plan.pairings[0].nature_name, "固执");
        assert_eq!(plan.unfilled.len(), 16);
    }
}
