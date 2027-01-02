//! 需求单上窝分配（移植自 `src/domain/demandPlacement.ts`，需求中心二期）。
//!
//! 把“我接的未完成需求”变成按账号的上窝名单：窝是资源、配对是边——一只精灵只占 1 窝；
//! 优先 1:1，只有窝不够 / 种公不够时才允许一只亲本服务第二条单（1:2）。学院小窝只有 1 只、
//! 最多 2 个配对方，且只遗传它自己的性格。不看家园现状。

use crate::account_identity::account_key_of;
use crate::demand_criteria::{matches_parent_grade, AccountSnapshot, DemandCriteria, PetMatch};
use crate::eggs::is_breedable_group;
use crate::nest_plan::DEFAULT_NEST_COUNT;
use crate::pet_filters::PetGender;
use crate::recommended_natures::{egg_natures, NatureOverrides};
use crate::species::Species;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

pub const DEFAULT_PLACEMENT_NESTS: i64 = DEFAULT_NEST_COUNT;
pub const MAX_PLACEMENT_SHARES: usize = 2;
/// 一个账号只有 1 个学院小窝，学院那只最多服务 2 条单（按“单”计数）。
pub const MAX_ACADEMY_PARTNERS: usize = 2;

/// 手动挑的候选配对（本机记忆）；命中时优先按这一对上窝，但仍受名额 / 窝数约束。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreferredPair {
    pub mother_capture_id: String,
    pub father_capture_id: String,
}

/// 一条需要上窝的需求单。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DemandPlacementDemand {
    #[serde(flatten)]
    pub criteria: DemandCriteria,
    pub group_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_name: Option<String>,
    pub demander_account_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub demander_name: Option<String>,
    pub claimed_at: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preferred_pair: Option<PreferredPair>,
}

impl DemandPlacementDemand {
    pub fn egg_game_id(&self) -> i64 {
        self.criteria.egg_game_id
    }

    pub fn nature(&self) -> &str {
        &self.criteria.nature
    }

    pub fn gender(&self) -> &str {
        &self.criteria.gender
    }
}

/// 一只亲本及其账号键。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemandPlacementParent {
    pub account_key: String,
    pub pet: OwnedPetAlias,
}

// 仅用于缩短字段名；真实类型为 pet_filters::OwnedPet。
pub type OwnedPetAlias = crate::pet_filters::OwnedPet;

/// 配对档位：学院 100% / 普通同性格 60% / 普通单方 30%。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DemandTier {
    Academy,
    Normal60,
    Normal30,
}

impl DemandTier {
    pub fn as_str(self) -> &'static str {
        match self {
            DemandTier::Academy => "academy",
            DemandTier::Normal60 => "normal60",
            DemandTier::Normal30 => "normal30",
        }
    }
}

/// 学院方案里谁住学院小窝。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AcademyResident {
    Mother,
    Father,
}

impl AcademyResident {
    pub fn as_str(self) -> &'static str {
        match self {
            AcademyResident::Mother => "mother",
            AcademyResident::Father => "father",
        }
    }
}

/// 一条可行配对候选。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemandPlacementOption {
    pub mother: DemandPlacementParent,
    pub father: DemandPlacementParent,
    pub tier: DemandTier,
    pub nature_chance: f64,
    pub new_nests: usize,
    pub academy_resident: Option<AcademyResident>,
}

/// 一条已经排上的需求。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemandPlacement {
    pub demand: DemandPlacementDemand,
    pub account_key: String,
    pub mother: DemandPlacementParent,
    pub father: DemandPlacementParent,
    pub tier: DemandTier,
    pub nature_chance: f64,
    pub new_nests: usize,
    pub academy_resident: Option<AcademyResident>,
    /// 第一条就是已选中的；界面角标用它的数量。
    pub options: Vec<DemandPlacementOption>,
}

/// 排不上的原因。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DemandPlacementReason {
    Impossible,
    NoMother,
    NoFather,
    Nature,
    NoRoom,
    NoData,
}

impl DemandPlacementReason {
    pub fn as_str(self) -> &'static str {
        match self {
            DemandPlacementReason::Impossible => "impossible",
            DemandPlacementReason::NoMother => "no-mother",
            DemandPlacementReason::NoFather => "no-father",
            DemandPlacementReason::Nature => "nature",
            DemandPlacementReason::NoRoom => "no-room",
            DemandPlacementReason::NoData => "no-data",
        }
    }

    pub fn message(self) -> &'static str {
        match self {
            DemandPlacementReason::Impossible => "这颗蛋（或蛋组）本身孵不出要求的性别",
            DemandPlacementReason::NoMother => "本机没有满足条件的母本",
            DemandPlacementReason::NoFather => "本机没有满足条件的种公",
            DemandPlacementReason::Nature => "没有带目标性格的亲本",
            DemandPlacementReason::NoRoom => "窝位不够，或可用的精灵已经被别的单占用",
            DemandPlacementReason::NoData => {
                "本机还没有账号数据：先采集一次或登录同步，或把账号勾回来"
            }
        }
    }

    pub fn rank(self) -> u8 {
        match self {
            DemandPlacementReason::Impossible => 0,
            DemandPlacementReason::NoMother => 1,
            DemandPlacementReason::NoFather => 2,
            DemandPlacementReason::Nature => 3,
            DemandPlacementReason::NoRoom => 4,
            DemandPlacementReason::NoData => 5,
        }
    }
}

/// 排不上的单及原因。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemandPlacementSkip {
    pub demand: DemandPlacementDemand,
    pub reason: DemandPlacementReason,
    pub message: String,
}

/// 一个账号的上窝结果。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemandPlacementAccount {
    pub account_key: String,
    pub label: String,
    pub placements: Vec<DemandPlacement>,
    pub nests_used: usize,
    pub nests_total: i64,
}

/// 全部账号的上窝结果。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemandPlacementResult {
    pub accounts: Vec<DemandPlacementAccount>,
    pub unassigned: Vec<DemandPlacementSkip>,
    pub total_demands: usize,
    pub placed_count: usize,
}

/// 输入。
pub struct DemandPlacementInput<'a> {
    pub demands: &'a [DemandPlacementDemand],
    pub snapshots: &'a [AccountSnapshot],
    pub species: &'a [Species],
    pub nest_count: Option<i64>,
    pub nature_overrides: Option<&'a NatureOverrides>,
}

#[derive(Clone)]
struct Target {
    egg_ids: Vec<u32>,
    groups: Vec<i32>,
}

#[derive(Clone)]
struct EggInfo {
    groups: Vec<i32>,
    male_capable: bool,
}

fn breedable_groups(entry: Option<&&Species>) -> Vec<i32> {
    entry
        .map(|entry| {
            entry
                .egg_groups
                .iter()
                .copied()
                .filter(|group| is_breedable_group(*group))
                .collect()
        })
        .unwrap_or_default()
}

struct AccountState {
    account_key: String,
    label: String,
    pets: Vec<crate::pet_filters::OwnedPet>,
    usage: HashMap<usize, usize>,
    used: HashSet<usize>,
    academy_pet_key: Option<usize>,
    academy_partners: usize,
    academy_reserved: HashSet<usize>,
    normal_used: HashSet<usize>,
    placements: Vec<DemandPlacement>,
}

impl AccountState {
    fn chip_key(&self, index: usize) -> String {
        format!("{}#{}", self.account_key, index)
    }
}

#[derive(Clone)]
struct PairPick {
    mother: usize,
    father: usize,
    tier: DemandTier,
    nature_chance: f64,
    new_nests: usize,
    academy_resident: Option<AcademyResident>,
    both_nature: i32,
    nature_fit: i32,
}

struct PairPickResult {
    best: PairPick,
    options: Vec<PairPick>,
    pref_honored: bool,
}

struct Indexes<'a> {
    species_by_game_id: HashMap<u32, &'a Species>,
}

fn resolve_target(
    demand: &DemandPlacementDemand,
    egg_info: &HashMap<u32, EggInfo>,
    egg_ids_by_group: &HashMap<i32, Vec<u32>>,
) -> Option<Target> {
    if demand.egg_game_id() > 0 {
        let egg_id = u32::try_from(demand.egg_game_id()).ok()?;
        let info = egg_info.get(&egg_id)?;
        if info.groups.is_empty() {
            return None;
        }
        if demand.gender() == "公" && !info.male_capable {
            return None;
        }
        return Some(Target {
            egg_ids: vec![egg_id],
            groups: info.groups.clone(),
        });
    }
    let group_id = -demand.egg_game_id();
    if group_id <= 0 {
        return None;
    }
    let Ok(group_i32) = i32::try_from(group_id) else {
        return None;
    };
    let eggs = egg_ids_by_group
        .get(&group_i32)
        .cloned()
        .unwrap_or_default();
    let usable: Vec<u32> = if demand.gender() == "公" {
        eggs.into_iter()
            .filter(|id| {
                egg_info
                    .get(id)
                    .map(|info| info.male_capable)
                    .unwrap_or(false)
            })
            .collect()
    } else {
        eggs
    };
    if usable.is_empty() {
        return None;
    }
    Some(Target {
        egg_ids: usable,
        groups: vec![group_i32],
    })
}

fn is_father_candidate(
    pet: &crate::pet_filters::OwnedPet,
    mother_groups: &[i32],
    demand: &DemandPlacementDemand,
    indexes: &Indexes<'_>,
) -> bool {
    if pet.gender != PetGender::Male {
        return false;
    }
    let groups = breedable_groups(indexes.species_by_game_id.get(&pet.game_id));
    if !groups.iter().any(|group| mother_groups.contains(group)) {
        return false;
    }
    matches_parent_grade(pet, &demand.criteria)
}

fn compare_f64_desc(a: f64, b: f64) -> std::cmp::Ordering {
    b.partial_cmp(&a).unwrap_or(std::cmp::Ordering::Equal)
}

fn pick_pair(
    target: &Target,
    demand: &DemandPlacementDemand,
    state: &AccountState,
    species_by_game_id: &HashMap<u32, &Species>,
    nests_total: i64,
    allow_second_share: bool,
    preferred_natures: &HashSet<String>,
) -> Option<PairPickResult> {
    let indexes = Indexes {
        species_by_game_id: species_by_game_id
            .iter()
            .map(|(key, value)| (*key, *value))
            .collect(),
    };
    let _ = &indexes;
    // 母本 / 父本候选只需要图鉴，不需要 egg_of_game_id（母本在前面已按账号状态筛过）。
    let mothers: Vec<usize> = state
        .pets
        .iter()
        .enumerate()
        .filter(|(_, pet)| {
            pet.gender == PetGender::Female && matches_parent_grade(pet, &demand.criteria)
        })
        .filter(|(_, pet)| {
            let Some(entry) = species_by_game_id.get(&pet.game_id) else {
                return target.egg_ids.contains(&pet.game_id);
            };
            match entry.egg_game_id {
                Some(egg) if egg > 0 => target.egg_ids.contains(&egg),
                _ => target.egg_ids.contains(&pet.game_id),
            }
        })
        .map(|(index, _)| index)
        .collect();
    let mut picks: Vec<PairPick> = Vec::new();
    let academy_has_room = state.academy_partners < MAX_ACADEMY_PARTNERS;
    let academy_free = state.academy_pet_key.is_none();

    for mother in mothers {
        let mother_pet = &state.pets[mother];
        let mother_groups = breedable_groups(species_by_game_id.get(&mother_pet.game_id));
        let breeding_groups = if mother_groups.is_empty() {
            target.groups.clone()
        } else {
            mother_groups
        };
        for father in 0..state.pets.len() {
            let father_pet = &state.pets[father];
            if !is_father_candidate(father_pet, &breeding_groups, demand, &indexes) {
                continue;
            }
            if mother == father || mother_pet.gender == father_pet.gender {
                continue;
            }
            let nature = demand.nature();
            let nature_ok =
                nature.is_empty() || mother_pet.nature == nature || father_pet.nature == nature;
            if !nature_ok {
                continue;
            }
            let mother_usage = state.usage.get(&mother).copied().unwrap_or(0);
            let father_usage = state.usage.get(&father).copied().unwrap_or(0);
            let mother_is_resident = state.academy_pet_key == Some(mother);
            let father_is_resident = state.academy_pet_key == Some(father);

            let (tier, academy_resident) = if mother_is_resident || father_is_resident {
                let (resident, partner) = if mother_is_resident {
                    (mother_pet, father_pet)
                } else {
                    (father_pet, mother_pet)
                };
                let partner_idx = if mother_is_resident { father } else { mother };
                if nature.is_empty() || resident.nature != nature {
                    continue;
                }
                if !academy_has_room {
                    continue;
                }
                if state.normal_used.contains(&partner_idx) {
                    continue;
                }
                let _ = partner;
                (
                    DemandTier::Academy,
                    Some(if mother_is_resident {
                        AcademyResident::Mother
                    } else {
                        AcademyResident::Father
                    }),
                )
            } else if state.academy_reserved.contains(&mother)
                || state.academy_reserved.contains(&father)
            {
                continue;
            } else if academy_free
                && academy_has_room
                && !nature.is_empty()
                && mother_usage == 0
                && father_usage == 0
                && (mother_pet.nature == nature || father_pet.nature == nature)
            {
                (
                    DemandTier::Academy,
                    Some(if mother_pet.nature == nature {
                        AcademyResident::Mother
                    } else {
                        AcademyResident::Father
                    }),
                )
            } else {
                let both = !nature.is_empty()
                    && mother_pet.nature == nature
                    && father_pet.nature == nature;
                (
                    if nature.is_empty() || both {
                        DemandTier::Normal60
                    } else {
                        DemandTier::Normal30
                    },
                    None,
                )
            };

            let limit = if allow_second_share {
                MAX_PLACEMENT_SHARES
            } else {
                1
            };
            if mother_usage >= limit || father_usage >= limit {
                continue;
            }
            let new_nests = usize::from(!state.used.contains(&mother))
                + usize::from(!state.used.contains(&father));
            if state.used.len() as i64 + new_nests as i64 > nests_total {
                continue;
            }
            let both_nature = i32::from(!nature.is_empty() && mother_pet.nature == nature)
                + i32::from(!nature.is_empty() && father_pet.nature == nature);
            let nature_fit = if nature.is_empty() {
                i32::from(preferred_natures.contains(&mother_pet.nature))
                    + i32::from(preferred_natures.contains(&father_pet.nature))
            } else {
                0
            };
            let nature_chance = if nature.is_empty() || tier == DemandTier::Academy {
                1.0
            } else if tier == DemandTier::Normal60 {
                0.6
            } else {
                0.3
            };
            picks.push(PairPick {
                mother,
                father,
                tier,
                nature_chance,
                new_nests,
                academy_resident,
                both_nature,
                nature_fit,
            });
        }
    }
    if picks.is_empty() {
        return None;
    }
    picks.sort_by(|a, b| {
        compare_f64_desc(a.nature_chance, b.nature_chance)
            .then_with(|| b.nature_fit.cmp(&a.nature_fit))
            .then_with(|| a.new_nests.cmp(&b.new_nests))
            .then_with(|| b.both_nature.cmp(&a.both_nature))
            .then_with(|| state.chip_key(a.mother).cmp(&state.chip_key(b.mother)))
            .then_with(|| state.chip_key(a.father).cmp(&state.chip_key(b.father)))
    });
    if let Some(preferred) = &demand.preferred_pair {
        let matches = |pick: &PairPick| -> bool {
            state.pets[pick.mother].capture_id.as_deref()
                == Some(preferred.mother_capture_id.as_str())
                && state.pets[pick.father].capture_id.as_deref()
                    == Some(preferred.father_capture_id.as_str())
        };
        if let Some(picked_index) = picks.iter().position(matches) {
            if picked_index > 0 {
                let picked = picks.remove(picked_index);
                picks.insert(0, picked);
            }
        }
    }
    let best = picks[0].clone();
    let pref_honored = match &demand.preferred_pair {
        None => true,
        Some(preferred) => {
            state.pets[best.mother].capture_id.as_deref()
                == Some(preferred.mother_capture_id.as_str())
                && state.pets[best.father].capture_id.as_deref()
                    == Some(preferred.father_capture_id.as_str())
        }
    };
    let top_chance = picks
        .iter()
        .map(|pick| pick.nature_chance)
        .fold(f64::NEG_INFINITY, f64::max);
    let options: Vec<PairPick> = picks
        .into_iter()
        .enumerate()
        .filter(|(index, pick)| *index == 0 || pick.nature_chance == top_chance)
        .map(|(_, pick)| pick)
        .collect();
    Some(PairPickResult {
        best,
        options,
        pref_honored,
    })
}

fn diagnose(
    target: Option<&Target>,
    demand: &DemandPlacementDemand,
    state: &AccountState,
    species_by_game_id: &HashMap<u32, &Species>,
) -> DemandPlacementReason {
    let Some(target) = target else {
        return DemandPlacementReason::Impossible;
    };
    let indexes = Indexes {
        species_by_game_id: species_by_game_id
            .iter()
            .map(|(key, value)| (*key, *value))
            .collect(),
    };
    let mothers: Vec<usize> = state
        .pets
        .iter()
        .enumerate()
        .filter(|(_, pet)| {
            pet.gender == PetGender::Female && matches_parent_grade(pet, &demand.criteria)
        })
        .filter(|(_, pet)| {
            let Some(entry) = species_by_game_id.get(&pet.game_id) else {
                return target.egg_ids.contains(&pet.game_id);
            };
            match entry.egg_game_id {
                Some(egg) if egg > 0 => target.egg_ids.contains(&egg),
                _ => target.egg_ids.contains(&pet.game_id),
            }
        })
        .map(|(index, _)| index)
        .collect();
    if mothers.is_empty() {
        return DemandPlacementReason::NoMother;
    }
    let fathers_of = |mother_idx: usize| -> Vec<usize> {
        let mother_pet = &state.pets[mother_idx];
        let mother_groups = breedable_groups(species_by_game_id.get(&mother_pet.game_id));
        let breeding_groups = if mother_groups.is_empty() {
            target.groups.clone()
        } else {
            mother_groups
        };
        state
            .pets
            .iter()
            .enumerate()
            .filter(|(_, pet)| is_father_candidate(pet, &breeding_groups, demand, &indexes))
            .map(|(index, _)| index)
            .collect()
    };
    if !mothers.iter().any(|mother| !fathers_of(*mother).is_empty()) {
        return DemandPlacementReason::NoFather;
    }
    let nature = demand.nature();
    let has_nature_pair = mothers.iter().any(|mother| {
        fathers_of(*mother).iter().any(|father| {
            *mother != *father
                && (nature.is_empty()
                    || state.pets[*mother].nature == nature
                    || state.pets[*father].nature == nature)
        })
    });
    if has_nature_pair {
        DemandPlacementReason::NoRoom
    } else {
        DemandPlacementReason::Nature
    }
}

/// 需求单上窝分配主入口。
pub fn build_demand_placements(input: &DemandPlacementInput<'_>) -> DemandPlacementResult {
    let nest_count = input.nest_count.unwrap_or(DEFAULT_PLACEMENT_NESTS);
    let mut species_by_game_id: HashMap<u32, &Species> = HashMap::new();
    let mut egg_of_game_id: HashMap<u32, u32> = HashMap::new();
    let mut egg_info: HashMap<u32, EggInfo> = HashMap::new();
    let mut egg_ids_by_group: HashMap<i32, Vec<u32>> = HashMap::new();
    for entry in input.species {
        species_by_game_id.insert(entry.game_id, entry);
        if let Some(egg) = entry.egg_game_id.filter(|egg| *egg > 0) {
            egg_of_game_id.insert(entry.game_id, egg);
            if egg == entry.game_id {
                let groups = breedable_groups(Some(&entry));
                egg_info.insert(
                    entry.game_id,
                    EggInfo {
                        groups: groups.clone(),
                        male_capable: entry.male_capable == Some(true),
                    },
                );
                for group in groups {
                    egg_ids_by_group
                        .entry(group)
                        .or_default()
                        .push(entry.game_id);
                }
            }
        }
    }

    let mut states: Vec<AccountState> = input
        .snapshots
        .iter()
        .map(|snapshot| AccountState {
            account_key: account_key_of(&snapshot.account_name, snapshot.game_id),
            label: snapshot.account_name.clone(),
            pets: snapshot.pets.clone(),
            usage: HashMap::new(),
            used: HashSet::new(),
            academy_pet_key: None,
            academy_partners: 0,
            academy_reserved: HashSet::new(),
            normal_used: HashSet::new(),
            placements: Vec::new(),
        })
        .collect();

    let mut demand_order: Vec<usize> = (0..input.demands.len()).collect();
    demand_order.sort_by(|a, b| {
        input.demands[*a]
            .claimed_at
            .partial_cmp(&input.demands[*b].claimed_at)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| input.demands[*a].group_id.cmp(&input.demands[*b].group_id))
    });
    let mut unassigned: Vec<DemandPlacementSkip> = Vec::new();

    let commit =
        |state: &mut AccountState, demand: &DemandPlacementDemand, result: &PairPickResult| {
            let pick = &result.best;
            *state.usage.entry(pick.mother).or_insert(0) += 1;
            *state.usage.entry(pick.father).or_insert(0) += 1;
            state.used.insert(pick.mother);
            state.used.insert(pick.father);
            if pick.tier == DemandTier::Academy {
                if state.academy_pet_key.is_none() {
                    state.academy_pet_key = Some(match pick.academy_resident {
                        Some(AcademyResident::Mother) => pick.mother,
                        _ => pick.father,
                    });
                }
                state.academy_partners += 1;
                state.academy_reserved.insert(pick.mother);
                state.academy_reserved.insert(pick.father);
            } else {
                state.normal_used.insert(pick.mother);
                state.normal_used.insert(pick.father);
            }
            let parent = |idx: usize| DemandPlacementParent {
                account_key: state.account_key.clone(),
                pet: state.pets[idx].clone(),
            };
            let options = result
                .options
                .iter()
                .map(|option| DemandPlacementOption {
                    mother: parent(option.mother),
                    father: parent(option.father),
                    tier: option.tier,
                    nature_chance: option.nature_chance,
                    new_nests: option.new_nests,
                    academy_resident: option.academy_resident,
                })
                .collect();
            state.placements.push(DemandPlacement {
                demand: demand.clone(),
                account_key: state.account_key.clone(),
                mother: parent(pick.mother),
                father: parent(pick.father),
                tier: pick.tier,
                nature_chance: pick.nature_chance,
                new_nests: pick.new_nests,
                academy_resident: pick.academy_resident,
                options,
            });
        };

    for demand_index in demand_order {
        let demand = &input.demands[demand_index];
        let Some(target) = resolve_target(demand, &egg_info, &egg_ids_by_group) else {
            let reason = DemandPlacementReason::Impossible;
            unassigned.push(DemandPlacementSkip {
                demand: demand.clone(),
                reason,
                message: reason.message().to_string(),
            });
            continue;
        };

        let preferred_natures: HashSet<String> =
            if !demand.nature().is_empty() || demand.egg_game_id() <= 0 {
                HashSet::new()
            } else {
                let Ok(egg_id) = u32::try_from(demand.egg_game_id()) else {
                    unreachable!();
                };
                egg_natures(input.species, egg_id, input.nature_overrides)
                    .into_iter()
                    .collect()
            };

        let pick_across_accounts = |allow_second_share: bool| -> Option<(usize, PairPickResult)> {
            let mut best: Option<(usize, PairPickResult)> = None;
            for (state_index, state) in states.iter().enumerate() {
                let Some(result) = pick_pair(
                    &target,
                    demand,
                    state,
                    &species_by_game_id,
                    nest_count,
                    allow_second_share,
                    &preferred_natures,
                ) else {
                    continue;
                };
                let Some((_, current_best)) = &best else {
                    best = Some((state_index, result));
                    continue;
                };
                let better = if result.pref_honored != current_best.pref_honored {
                    result.pref_honored
                } else {
                    result.best.nature_chance > current_best.best.nature_chance
                        || (result.best.nature_chance == current_best.best.nature_chance
                            && (result.best.nature_fit > current_best.best.nature_fit
                                || (result.best.nature_fit == current_best.best.nature_fit
                                    && result.best.new_nests < current_best.best.new_nests)))
                };
                if better {
                    best = Some((state_index, result));
                }
            }
            best
        };

        let first = pick_across_accounts(false);
        let need_second = !matches!(&first, Some((_, result)) if result.pref_honored);
        let second = if need_second {
            pick_across_accounts(true)
        } else {
            None
        };
        let chosen = if matches!(&second, Some((_, result)) if result.pref_honored) {
            second
        } else {
            first.or(second)
        };
        if let Some((state_index, result)) = chosen {
            commit(&mut states[state_index], demand, &result);
            continue;
        }

        let mut reason = if states.is_empty() {
            DemandPlacementReason::NoData
        } else {
            DemandPlacementReason::NoRoom
        };
        let mut best_rank = u8::MAX;
        for state in &states {
            let candidate = diagnose(Some(&target), demand, state, &species_by_game_id);
            if candidate.rank() < best_rank {
                best_rank = candidate.rank();
                reason = candidate;
            }
        }
        unassigned.push(DemandPlacementSkip {
            demand: demand.clone(),
            reason,
            message: reason.message().to_string(),
        });
    }

    let accounts: Vec<DemandPlacementAccount> = states
        .into_iter()
        .map(|state| DemandPlacementAccount {
            account_key: state.account_key,
            label: state.label,
            nests_used: state.used.len(),
            placements: state.placements,
            nests_total: nest_count,
        })
        .collect();
    let placed_count = accounts
        .iter()
        .map(|account| account.placements.len())
        .sum();
    DemandPlacementResult {
        accounts,
        unassigned,
        total_demands: input.demands.len(),
        placed_count,
    }
}

/// 种公需求「我能用哪颗蛋接」的一个选项。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudPlacementOption {
    pub egg_game_id: u32,
    pub name: String,
    pub group_ids: Vec<i32>,
    pub chance: f64,
    pub nature_chance: f64,
    pub green_nest: bool,
    pub mother_pet: PetMatch,
    pub male_pet: PetMatch,
}

/// 小组页「用这颗」的候选：直接把种公单交给 `build_demand_placements`，只保留最高概率档。
pub fn stud_placement_options(
    snapshots: &[AccountSnapshot],
    demand: &DemandPlacementDemand,
    species: &[Species],
    alongside: &[DemandPlacementDemand],
) -> Vec<StudPlacementOption> {
    if demand.egg_game_id() >= 0 {
        return Vec::new();
    }
    let mut egg_of_game_id: HashMap<u32, u32> = HashMap::new();
    let mut species_by_game_id: HashMap<u32, &Species> = HashMap::new();
    for entry in species {
        species_by_game_id.insert(entry.game_id, entry);
        if let Some(egg) = entry.egg_game_id.filter(|egg| *egg > 0) {
            egg_of_game_id.insert(entry.game_id, egg);
        }
    }
    let mut demands: Vec<DemandPlacementDemand> = alongside.to_vec();
    demands.push(demand.clone());
    let result = build_demand_placements(&DemandPlacementInput {
        demands: &demands,
        snapshots,
        species,
        nest_count: None,
        nature_overrides: None,
    });
    let mut snapshot_by_key: HashMap<String, &AccountSnapshot> = HashMap::new();
    for snapshot in snapshots {
        snapshot_by_key.insert(
            account_key_of(&snapshot.account_name, snapshot.game_id),
            snapshot,
        );
    }
    let gender_factor = if demand.gender().is_empty() { 1.0 } else { 0.5 };
    let mut best: Vec<StudPlacementOption> = Vec::new();
    let mut best_index: HashMap<String, usize> = HashMap::new();
    for account in &result.accounts {
        let Some(owner) = snapshot_by_key.get(&account.account_key) else {
            continue;
        };
        for placement in &account.placements {
            if placement.demand != *demand {
                continue;
            }
            for option in &placement.options {
                let egg_game_id = egg_of_game_id
                    .get(&option.mother.pet.game_id)
                    .copied()
                    .unwrap_or(option.mother.pet.game_id);
                let Some(entry) = species_by_game_id.get(&egg_game_id) else {
                    continue;
                };
                let chance = option.nature_chance * gender_factor;
                let key = format!(
                    "{}|{}",
                    option
                        .mother
                        .pet
                        .capture_id
                        .clone()
                        .unwrap_or_else(|| option.mother.pet.game_id.to_string()),
                    option
                        .father
                        .pet
                        .capture_id
                        .clone()
                        .unwrap_or_else(|| option.father.pet.game_id.to_string())
                );
                if let Some(&existing) = best_index.get(&key) {
                    if best[existing].chance >= chance {
                        continue;
                    }
                }
                let candidate = StudPlacementOption {
                    egg_game_id,
                    name: entry.name.clone(),
                    group_ids: breedable_groups(Some(entry)),
                    chance,
                    nature_chance: option.nature_chance,
                    green_nest: option.tier == DemandTier::Academy,
                    mother_pet: PetMatch {
                        snapshot: (*owner).clone(),
                        pet: option.mother.pet.clone(),
                    },
                    male_pet: PetMatch {
                        snapshot: (*owner).clone(),
                        pet: option.father.pet.clone(),
                    },
                };
                if let Some(&existing) = best_index.get(&key) {
                    best[existing] = candidate;
                } else {
                    best_index.insert(key, best.len());
                    best.push(candidate);
                }
            }
        }
    }
    best.sort_by(|a, b| {
        compare_f64_desc(a.chance, b.chance)
            .then_with(|| b.green_nest.cmp(&a.green_nest))
            .then_with(|| (b.group_ids.len() >= 2).cmp(&(a.group_ids.len() >= 2)))
            .then_with(|| a.egg_game_id.cmp(&b.egg_game_id))
            .then_with(|| a.mother_pet.pet.name.cmp(&b.mother_pet.pet.name))
            .then_with(|| a.male_pet.pet.name.cmp(&b.male_pet.pet.name))
    });
    let top = best.first().map(|option| option.chance).unwrap_or(-1.0);
    best.into_iter()
        .filter(|option| (option.chance - top).abs() < 1e-9)
        .collect()
}
