//! 需求口径的纯函数（对应 `src/domain/demandCriteria.ts`）：
//! 本地背包匹配、同账号可孵配对、种公需求的蛋组选项、成员数据新鲜度。
//!
//! 空字符串 = 不挑 / 不限，直接跳过该字段，不是去找空值。
//! 这里不读网络、不写库；只服务客户端校验与展示。

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::eggs::is_breedable_group;
use crate::gender::{gender_share_of, Gender};
use crate::pet_filters::{
    breeding_body_grade_of, matches_voice_option, OwnedPet, PetGender, TargetBody,
};
use crate::recommended_natures::default_egg_natures;
use crate::species::Species;

pub const FRESH_DAYS: i64 = 7;
pub const DAY_MS: i64 = 24 * 60 * 60 * 1000;

// ───────────────────────────── 输入投影 ─────────────────────────────

/// 需求筛选条件（对应 `DemandCriteria`）。`egg_game_id` 允许负数：`-groupId` 表示种公需求。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DemandCriteria {
    pub egg_game_id: i64,
    /// 空字符串 = 不挑性格。
    pub nature: String,
    /// `"母"` / `"公"` / `""`（不限）。
    pub gender: String,
    /// `"大块头"` / `"小不点"` / `"满体重"` / `"零体重"` / `""`（不限）。
    pub body: String,
    /// `"+100"` / `"-100"` / `"婉转声"` / `"粗嗓门"` / `""`（不限）。
    pub voice: String,
}

/// 种公需求（`StudHatchDemand` / `findStudBreedableSupply` 的 demand 形状）。
///
/// `egg_game_id < 0` 表示蛋组需求；`require_green_nest` 只在 `stud_hatch_options` 里生效。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct StudDemand {
    pub egg_game_id: i64,
    pub nature: String,
    /// `"公"` / `"母"` / `""`；仅影响 `stud_hatch_options` 的出性别折算。
    pub gender: String,
    pub body: String,
    pub voice: String,
    #[serde(skip_serializing_if = "is_false")]
    pub require_green_nest: bool,
}

fn is_false(value: &bool) -> bool {
    !*value
}

/// 需求匹配用到的最小账号快照投影。
///
/// 对应原 `AccountSnapshot` 的 `accountName` / `gameId` / `accountKey` / `pets` 四个字段；
/// 其余字段（eggs、home 等）不参与需求匹配。`account_key` 缺省时按 `uid:{gameId}` 现算。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AccountSnapshot {
    pub account_name: String,
    pub game_id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_key: Option<String>,
    pub pets: Vec<OwnedPet>,
}

// ───────────────────────────── 结果形状 ─────────────────────────────

/// 命中的个体及其所属快照（快照为完整克隆，便于调用方直接展示 / 序列化）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PetMatch {
    pub snapshot: AccountSnapshot,
    pub pet: OwnedPet,
}

/// 一组同账号、可孵出目标蛋的配对。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemandPairOption {
    pub mother_pet: PetMatch,
    pub male_pet: PetMatch,
    /// 目标性格的遗传概率：不挑 1 / 学院小窝 1 / 双亲同性格 0.6 / 单方 0.3。
    pub nature_chance: f64,
    /// 这组配对是否走绿窝（学院小窝）：性格由学院那只 100% 遗传。
    pub green_nest: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SupplyKind {
    #[serde(rename = "breedable")]
    Breedable,
    #[serde(rename = "none")]
    None,
}

/// 本机能否接单及选中的具体母本 / 公本。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemandSupply {
    pub kind: SupplyKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mother_game_id: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub male_game_id: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mother_pet: Option<PetMatch>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub male_pet: Option<PetMatch>,
}

impl DemandSupply {
    pub fn none() -> Self {
        DemandSupply {
            kind: SupplyKind::None,
            account_key: None,
            mother_game_id: None,
            male_game_id: None,
            mother_pet: None,
            male_pet: None,
        }
    }
}

/// 种公需求结果：在 `DemandSupply` 基础上带命中的蛋 id。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudDemandSupply {
    #[serde(flatten)]
    pub supply: DemandSupply,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub egg_game_id: Option<u32>,
}

impl StudDemandSupply {
    pub fn none() -> Self {
        StudDemandSupply {
            supply: DemandSupply::none(),
            egg_game_id: None,
        }
    }
}

/// 种公需求里「我能用哪颗蛋接」的一个选项。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudHatchOption {
    #[serde(flatten)]
    pub pair: DemandPairOption,
    pub egg_game_id: u32,
    pub name: String,
    /// 这颗蛋的可孵蛋组 id（双蛋组时有两个，保持图鉴顺序）。
    pub group_ids: Vec<u32>,
    /// 整体概率 = 性格概率 × 出目标性别的比例（按蛋物种性别比例，缺数据 5:5）。
    pub chance: f64,
}

// ───────────────────────────── 基础口径 ─────────────────────────────

pub fn account_key_of_snapshot(snapshot: &AccountSnapshot) -> String {
    snapshot
        .account_key
        .clone()
        .unwrap_or_else(|| format!("uid:{}", snapshot.game_id))
}

fn breedable_groups_of(entry: &Species) -> Vec<u32> {
    entry
        .egg_groups
        .iter()
        .copied()
        .filter(|group| is_breedable_group(*group))
        .map(|group| group as u32)
        .collect()
}

fn matches_demand_voice(pet: &OwnedPet, voice: &str) -> bool {
    voice.is_empty() || matches_voice_option(pet.voice_db, voice)
}

/// 体型口径是否命中需求（`满体重 / 零体重` 要求体重百分位正好 100% / 0%）。
fn body_matches_criteria(pet: &OwnedPet, body: &str) -> bool {
    if body.is_empty() {
        return true;
    }
    let grade = breeding_body_grade_of(pet);
    if body == "大块头" {
        return grade == Some(TargetBody::Big);
    }
    if body == "小不点" {
        return grade == Some(TargetBody::Small);
    }
    let Some(percent) = pet.weight_percent.filter(|value| value.is_finite()) else {
        return false;
    };
    if body == "满体重" {
        return grade == Some(TargetBody::Big) && percent >= 100.0;
    }
    if body == "零体重" {
        return grade == Some(TargetBody::Small) && percent <= 0.0;
    }
    false
}

/// 父母匹配用的体型：满体重 → 大块头、零体重 → 小不点，其余原样。
fn parent_body_of(body: &str) -> &str {
    match body {
        "满体重" => "大块头",
        "零体重" => "小不点",
        other => other,
    }
}

/// 亲本是否满足需求里选的体型 / 声音。
///
/// 父母双方都要满足；`满体重 / 零体重` 在这里只按大块头 / 小不点算（孵蛋规则与普通体型一致），
/// 满分只作为交付要求，由 [`pet_matches_demand`] 结单校验。
pub fn matches_parent_grade(pet: &OwnedPet, criteria: &DemandCriteria) -> bool {
    body_matches_criteria(pet, parent_body_of(&criteria.body))
        && matches_demand_voice(pet, &criteria.voice)
}

/// 这只个体是否满足需求的所有已选字段（空字段跳过）。
pub fn pet_matches_demand(
    pet: &OwnedPet,
    criteria: &DemandCriteria,
    egg_of_game_id: &HashMap<u32, u32>,
) -> bool {
    if egg_of_game_id.get(&pet.game_id).map(|id| i64::from(*id)) != Some(criteria.egg_game_id) {
        return false;
    }
    if !criteria.nature.is_empty() && pet.nature != criteria.nature {
        return false;
    }
    if !criteria.gender.is_empty() && pet.gender.as_str() != criteria.gender {
        return false;
    }
    if !criteria.body.is_empty() && !body_matches_criteria(pet, &criteria.body) {
        return false;
    }
    matches_demand_voice(pet, &criteria.voice)
}

/// 物种 gameId → 所属蛋 gameId（只收 `eggGameId` 存在且 > 0 的条目）。
pub fn egg_map_of(species: &[Species]) -> HashMap<u32, u32> {
    let mut map = HashMap::new();
    for entry in species {
        if let Some(egg_game_id) = entry.egg_game_id.filter(|id| *id > 0) {
            map.insert(entry.game_id, egg_game_id);
        }
    }
    map
}

/// 找第一只完全匹配的现货（按快照顺序、背包顺序）。
pub fn find_matching_pet(
    snapshots: &[AccountSnapshot],
    criteria: &DemandCriteria,
    species: &[Species],
) -> Option<PetMatch> {
    let egg_of_game_id = egg_map_of(species);
    for snapshot in snapshots {
        for pet in &snapshot.pets {
            if pet_matches_demand(pet, criteria, &egg_of_game_id) {
                return Some(PetMatch {
                    snapshot: snapshot.clone(),
                    pet: pet.clone(),
                });
            }
        }
    }
    None
}

/// 本机是否有现货（完全匹配的个体）。
pub fn has_stock_for_demand(
    snapshots: &[AccountSnapshot],
    criteria: &DemandCriteria,
    species: &[Species],
) -> bool {
    find_matching_pet(snapshots, criteria, species).is_some()
}

// ───────────────────────────── 同账号配对 ─────────────────────────────

#[derive(Debug, Clone)]
struct EggGroupInfo {
    groups: Vec<u32>,
    male_capable: bool,
}

fn egg_info_of(species: &[Species]) -> HashMap<u32, EggGroupInfo> {
    let mut map = HashMap::new();
    for entry in species {
        if entry.egg_game_id != Some(entry.game_id) {
            continue;
        }
        map.insert(
            entry.game_id,
            EggGroupInfo {
                groups: breedable_groups_of(entry),
                male_capable: entry.male_capable == Some(true),
            },
        );
    }
    map
}

/// 性格遗传概率 → 档位描述（界面写概率分解用）。
pub fn nature_chance_label(chance: f64) -> Option<&'static str> {
    if chance == 1.0 {
        Some("性格不挑")
    } else if chance == 0.6 {
        Some("双亲同性格 60%")
    } else if chance == 0.3 {
        Some("单方带性格 30%")
    } else {
        None
    }
}

/// 本机能用来孵这颗蛋的所有配对，按性格概率降序排列。
///
/// - `limit` 参数在 TS 默认 3（`cap = max(1, limit)`）；
/// - `green_nest` 对应需求要求绿窝（学院小窝），指定性格时性格概率恒为 1；
/// - `preferred_natures` 仅在需求不挑性格时用于排序（双亲都带推荐 > 一方带 > 都不带）；
///   传 `None` 取图鉴默认推荐性格；界面可传已套用用户覆盖表的结果。
///
/// 排序稳定：同概率时保留「先导入的账号 → 先出现的个体」顺序。
/// 名额按母本限流（每个母本先给 `ceil(cap / 2)` 组），不足时再按排序补满。
pub fn pair_options_for_egg(
    snapshots: &[AccountSnapshot],
    criteria: &DemandCriteria,
    species: &[Species],
    limit: usize,
    green_nest: bool,
    preferred_natures: Option<&[String]>,
) -> Vec<DemandPairOption> {
    let computed_preferred: Vec<String>;
    let preferred_source: &[String] = if criteria.nature.is_empty() {
        match preferred_natures {
            Some(list) => list,
            None => {
                computed_preferred = if let Ok(egg_id) = u32::try_from(criteria.egg_game_id) {
                    default_egg_natures(species, egg_id)
                } else {
                    Vec::new()
                };
                &computed_preferred
            }
        }
    } else {
        &[]
    };
    let preferred: HashSet<&str> = preferred_source
        .iter()
        .map(String::as_str)
        .filter(|value| !value.is_empty())
        .collect();

    let egg_of_game_id = egg_map_of(species);
    let info_by_game_id = egg_info_of(species);
    let mut groups_by_game_id: HashMap<u32, Vec<u32>> = HashMap::new();
    for entry in species {
        groups_by_game_id.insert(entry.game_id, breedable_groups_of(entry));
    }
    let Some(info) = u32::try_from(criteria.egg_game_id)
        .ok()
        .and_then(|egg_id| info_by_game_id.get(&egg_id))
    else {
        // 负蛋 id 或超出 u32 的键不会命中任何蛋物种
        return Vec::new();
    };
    if info.groups.is_empty() {
        return Vec::new();
    }
    if criteria.gender == "公" && !info.male_capable {
        return Vec::new();
    }

    // Keep candidates borrowed until selection: a full snapshot per possible
    // pairing makes memory grow cubically with the size of a backpack.
    struct Candidate<'a> {
        snapshot: &'a AccountSnapshot,
        mother: &'a OwnedPet,
        male: &'a OwnedPet,
        nature_chance: f64,
        green_nest: bool,
    }
    let mut options = Vec::new();
    for snapshot in snapshots {
        let females: Vec<&OwnedPet> = snapshot
            .pets
            .iter()
            .filter(|pet| {
                egg_of_game_id.get(&pet.game_id).map(|id| i64::from(*id))
                    == Some(criteria.egg_game_id)
                    && pet.gender == PetGender::Female
                    && matches_parent_grade(pet, criteria)
            })
            .collect();
        if females.is_empty() {
            continue;
        }
        let males: Vec<&OwnedPet> = snapshot
            .pets
            .iter()
            .filter(|pet| {
                pet.gender == PetGender::Male
                    && matches_parent_grade(pet, criteria)
                    && groups_by_game_id.get(&pet.game_id).is_some_and(|groups| {
                        groups.iter().any(|group| info.groups.contains(group))
                    })
            })
            .collect();
        if males.is_empty() {
            continue;
        }

        for female in &females {
            for male in &males {
                let mother_hit = !criteria.nature.is_empty() && female.nature == criteria.nature;
                let male_hit = !criteria.nature.is_empty() && male.nature == criteria.nature;
                if !criteria.nature.is_empty() && !mother_hit && !male_hit {
                    continue;
                }
                let via_green_nest = green_nest && !criteria.nature.is_empty();
                let nature_chance = if criteria.nature.is_empty() || via_green_nest {
                    1.0
                } else if mother_hit && male_hit {
                    0.6
                } else {
                    0.3
                };
                options.push(Candidate {
                    snapshot,
                    mother: female,
                    male,
                    nature_chance,
                    green_nest: via_green_nest,
                });
            }
        }
    }

    let preferred_score = |option: &Candidate<'_>| -> usize {
        usize::from(preferred.contains(option.mother.nature.as_str()))
            + usize::from(preferred.contains(option.male.nature.as_str()))
    };
    options.sort_by(|a, b| {
        b.nature_chance
            .partial_cmp(&a.nature_chance)
            .unwrap_or(Ordering::Equal)
            .then_with(|| preferred_score(b).cmp(&preferred_score(a)))
    });

    let cap = limit.max(1);
    let per_mother = ((cap + 1) / 2).max(1);
    let mother_key_of = |option: &Candidate<'_>| -> String {
        let pet = option.mother;
        format!(
            "{}:{}",
            account_key_of_snapshot(option.snapshot),
            pet.capture_id
                .clone()
                .unwrap_or_else(|| pet.game_id.to_string())
        )
    };
    let mut picked_idx: Vec<usize> = Vec::new();
    let mut count_by_mother: HashMap<String, usize> = HashMap::new();
    for (index, option) in options.iter().enumerate() {
        let key = mother_key_of(option);
        let used = count_by_mother.get(&key).copied().unwrap_or(0);
        if used >= per_mother {
            continue;
        }
        count_by_mother.insert(key, used + 1);
        picked_idx.push(index);
        if picked_idx.len() >= cap {
            break;
        }
    }
    if picked_idx.len() < cap {
        let seen: HashSet<usize> = picked_idx.iter().copied().collect();
        for index in 0..options.len() {
            if seen.contains(&index) {
                continue;
            }
            picked_idx.push(index);
            if picked_idx.len() >= cap {
                break;
            }
        }
    }
    picked_idx
        .into_iter()
        .map(|index| {
            let option = &options[index];
            let matched = |pet: &OwnedPet| PetMatch { snapshot: option.snapshot.clone(), pet: pet.clone() };
            DemandPairOption {
                mother_pet: matched(option.mother),
                male_pet: matched(option.male),
                nature_chance: option.nature_chance,
                green_nest: option.green_nest,
            }
        })
        .collect()
}

/// 本机同账号能否孵出这条需求（只认配对孵蛋，取概率最高的一对）。
pub fn find_breedable_supply(
    snapshots: &[AccountSnapshot],
    criteria: &DemandCriteria,
    species: &[Species],
) -> DemandSupply {
    let best = pair_options_for_egg(snapshots, criteria, species, 1, false, None)
        .into_iter()
        .next();
    let Some(best) = best else {
        return DemandSupply::none();
    };
    DemandSupply {
        kind: SupplyKind::Breedable,
        account_key: Some(account_key_of_snapshot(&best.mother_pet.snapshot)),
        mother_game_id: Some(best.mother_pet.pet.game_id),
        male_game_id: Some(best.male_pet.pet.game_id),
        mother_pet: Some(best.mother_pet.clone()),
        male_pet: Some(best.male_pet.clone()),
    }
}

// ───────────────────────────── 种公需求（负数蛋组 id） ─────────────────────────────

/// 种公需求在需求表里的键：`eggGameId < 0` 即 `-groupId`。
pub fn is_stud_demand_key(egg_game_id: i64) -> bool {
    egg_game_id < 0
}

/// 种公需求对应的蛋组 id（`-eggGameId`）。
pub fn egg_group_id_of_demand(egg_game_id: i64) -> i64 {
    egg_game_id.wrapping_neg()
}

fn stud_egg_groups_match(egg: &Species, group_id: i64) -> bool {
    egg.egg_groups
        .iter()
        .any(|&group| i64::from(group) == group_id && is_breedable_group(group))
}

fn is_stud_egg_base(egg: &Species, group_id: i64) -> bool {
    egg.egg_game_id == Some(egg.game_id)
        && egg.male_capable == Some(true)
        && stud_egg_groups_match(egg, group_id)
}

/// 种公需求在本机能用的蛋，按「真能孵出需求」的概率降序。
///
/// 只认蛋物种本体、可出公（`maleCapable == true`）、蛋组命中且可孵；
/// 概率 = 性格概率 × 出目标性别的比例；同概率时双蛋组优先，再按图鉴号稳定排序。
pub fn stud_hatch_options(
    snapshots: &[AccountSnapshot],
    demand: &StudDemand,
    species: &[Species],
) -> Vec<StudHatchOption> {
    if !is_stud_demand_key(demand.egg_game_id) {
        return Vec::new();
    }
    let group_id = egg_group_id_of_demand(demand.egg_game_id);
    let eggs: Vec<&Species> = species
        .iter()
        .filter(|egg| is_stud_egg_base(egg, group_id))
        .collect();
    let mut options: Vec<StudHatchOption> = Vec::new();
    for egg in eggs {
        let gender_factor = match demand.gender.as_str() {
            "公" => gender_share_of(Some(egg), Gender::Male),
            "母" => gender_share_of(Some(egg), Gender::Female),
            _ => 1.0,
        };
        let criteria = DemandCriteria {
            egg_game_id: i64::from(egg.game_id),
            nature: demand.nature.clone(),
            gender: "公".to_string(),
            body: demand.body.clone(),
            voice: demand.voice.clone(),
        };
        let best = pair_options_for_egg(
            snapshots,
            &criteria,
            species,
            1,
            demand.require_green_nest,
            None,
        )
        .into_iter()
        .next();
        let Some(best) = best else {
            continue;
        };
        options.push(StudHatchOption {
            egg_game_id: egg.game_id,
            name: egg.name.clone(),
            group_ids: breedable_groups_of(egg),
            chance: best.nature_chance * gender_factor,
            pair: best,
        });
    }
    options.sort_by(|a, b| {
        b.chance
            .partial_cmp(&a.chance)
            .unwrap_or(Ordering::Equal)
            .then_with(|| (b.group_ids.len() >= 2).cmp(&(a.group_ids.len() >= 2)))
            .then_with(|| a.egg_game_id.cmp(&b.egg_game_id))
    });
    options
}

/// 种公需求：组内任意一颗蛋能凑出同账号、双方达标的一对即算可接（找到第一颗就停，不排序）。
pub fn find_stud_breedable_supply(
    snapshots: &[AccountSnapshot],
    demand: &StudDemand,
    species: &[Species],
) -> StudDemandSupply {
    if !is_stud_demand_key(demand.egg_game_id) {
        return StudDemandSupply::none();
    }
    let group_id = egg_group_id_of_demand(demand.egg_game_id);
    for egg in species {
        if !is_stud_egg_base(egg, group_id) {
            continue;
        }
        let criteria = DemandCriteria {
            egg_game_id: i64::from(egg.game_id),
            nature: demand.nature.clone(),
            gender: "公".to_string(),
            body: demand.body.clone(),
            voice: demand.voice.clone(),
        };
        let best = pair_options_for_egg(snapshots, &criteria, species, 1, false, None)
            .into_iter()
            .next();
        let Some(best) = best else {
            continue;
        };
        return StudDemandSupply {
            supply: DemandSupply {
                kind: SupplyKind::Breedable,
                account_key: Some(account_key_of_snapshot(&best.mother_pet.snapshot)),
                mother_game_id: Some(best.mother_pet.pet.game_id),
                male_game_id: Some(best.male_pet.pet.game_id),
                mother_pet: Some(best.mother_pet.clone()),
                male_pet: Some(best.male_pet.clone()),
            },
            egg_game_id: Some(egg.game_id),
        };
    }
    StudDemandSupply::none()
}

/// 需求方背包里是否已有「该蛋组任意物种 + 公 + 性格 + 体型 + 声音」的个体。
pub fn has_stock_for_stud_demand(
    snapshots: &[AccountSnapshot],
    demand: &StudDemand,
    species: &[Species],
) -> bool {
    if !is_stud_demand_key(demand.egg_game_id) {
        return false;
    }
    let group_id = egg_group_id_of_demand(demand.egg_game_id);
    let mut groups_by_game_id: HashMap<u32, Vec<u32>> = HashMap::new();
    for entry in species {
        groups_by_game_id.insert(entry.game_id, breedable_groups_of(entry));
    }
    for snapshot in snapshots {
        for pet in &snapshot.pets {
            if pet.gender != PetGender::Male {
                continue;
            }
            if !demand.nature.is_empty() && pet.nature != demand.nature {
                continue;
            }
            if !body_matches_criteria(pet, &demand.body) {
                continue;
            }
            if !matches_demand_voice(pet, &demand.voice) {
                continue;
            }
            let in_group = groups_by_game_id
                .get(&pet.game_id)
                .is_some_and(|groups| groups.iter().any(|&group| i64::from(group) == group_id));
            if in_group {
                return true;
            }
        }
    }
    false
}

// ───────────────────────────── 数据新鲜度 ─────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberFreshness {
    pub published: bool,
    /// 最旧账号的未更新天数；没有有效账号时间时为 null。
    pub days: Option<i64>,
    pub stale: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FreshnessAccount {
    pub source_exported_at: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FreshnessResource {
    pub accounts: Option<Vec<FreshnessAccount>>,
}

/// 新鲜度只看这两份摘要的账号导出时间；母本组 / 种公组的成员结构都能直接用。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FreshnessMemberLike {
    pub resource: Option<FreshnessResource>,
    pub stud_resource: Option<FreshnessResource>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupFreshnessMember {
    pub account_id: String,
    #[serde(flatten)]
    pub member: FreshnessMemberLike,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupFreshness {
    pub fresh: usize,
    pub stale: usize,
    pub total: usize,
    pub stale_member_ids: Vec<String>,
}

/// 成员数据新鲜度：按账号的 `sourceExportedAt` 算，只要有一个账号旧就整组判旧。
///
/// `now_ms` 为调用方传入的当前毫秒时间戳（内核不读系统时钟）；`fresh_days` 对应 TS 默认
/// [`FRESH_DAYS`]（7 天）。没有任何账号时间 → 未发布；全部无效 → 已发布但天数未知，均算旧。
pub fn member_freshness(
    member: &FreshnessMemberLike,
    now_ms: i64,
    fresh_days: i64,
) -> MemberFreshness {
    let mut parsed: Vec<i64> = Vec::new();
    for resource in [member.resource.as_ref(), member.stud_resource.as_ref()]
        .into_iter()
        .flatten()
    {
        if let Some(accounts) = resource.accounts.as_ref() {
            for account in accounts {
                if let Some(ms) = parse_iso_to_ms(&account.source_exported_at) {
                    parsed.push(ms);
                }
            }
        }
    }
    if parsed.is_empty() {
        // 区分「没有任何账号」与「有账号但时间全无效」需要先看原始条数。
        let has_any = [member.resource.as_ref(), member.stud_resource.as_ref()]
            .into_iter()
            .flatten()
            .filter_map(|resource| resource.accounts.as_ref())
            .any(|accounts| !accounts.is_empty());
        if !has_any {
            return MemberFreshness {
                published: false,
                days: None,
                stale: true,
            };
        }
        return MemberFreshness {
            published: true,
            days: None,
            stale: true,
        };
    }
    let oldest = parsed.into_iter().min().unwrap_or(i64::MAX);
    let days = ((now_ms - oldest).div_euclid(DAY_MS)).max(0);
    MemberFreshness {
        published: true,
        days: Some(days),
        stale: days > fresh_days,
    }
}

/// 组新鲜度：按输入顺序收集不新鲜成员的 accountId。
pub fn group_freshness(
    members: &[GroupFreshnessMember],
    now_ms: i64,
    fresh_days: i64,
) -> GroupFreshness {
    let stale_member_ids: Vec<String> = members
        .iter()
        .filter(|member| member_freshness(&member.member, now_ms, fresh_days).stale)
        .map(|member| member.account_id.clone())
        .collect();
    GroupFreshness {
        fresh: members.len() - stale_member_ids.len(),
        stale: stale_member_ids.len(),
        total: members.len(),
        stale_member_ids,
    }
}

// ───────────────────────────── ISO 时间解析（无第三方依赖） ─────────────────────────────

fn parse_digits(bytes: &[u8], start: usize, len: usize) -> Option<i64> {
    let slice = bytes.get(start..start + len)?;
    let mut value: i64 = 0;
    for &byte in slice {
        if !byte.is_ascii_digit() {
            return None;
        }
        value = value * 10 + i64::from(byte - b'0');
    }
    Some(value)
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: i64, month: i64) -> i64 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => 0,
    }
}

/// 公历日期 → 1970-01-01 起的天数（Howard Hinnant 算法）。
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// 解析常见的 ISO-8601 时间（`YYYY-MM-DD`、`YYYY-MM-DDTHH:mm[:ss[.sss]][Z|±HH:MM]`）
/// 为 UTC 毫秒时间戳；无效输入返回 `None`（对应 TS `Date.parse` 的 NaN）。
///
/// 支持 `T`/`t`/空格分隔、小数秒（超过 3 位截断到毫秒）、`Z` 与 `±HH:MM` / `±HHMM` 偏移。
/// 不解析 RFC 2822 等其它 `Date.parse` 可接受格式——项目内时间统一为 `toISOString()` 输出。
pub fn parse_iso_to_ms(raw: &str) -> Option<i64> {
    let bytes = raw.trim().as_bytes();
    if bytes.len() < 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let year = parse_digits(bytes, 0, 4)?;
    let month = parse_digits(bytes, 5, 2)?;
    let day = parse_digits(bytes, 8, 2)?;
    if !(1..=12).contains(&month) || day < 1 || day > days_in_month(year, month) {
        return None;
    }
    let mut idx = 10;
    let mut hour = 0i64;
    let mut minute = 0i64;
    let mut second = 0i64;
    let mut millis = 0i64;
    let mut offset_minutes = 0i64;
    if idx < bytes.len() {
        if !matches!(bytes[idx], b'T' | b't' | b' ') {
            return None;
        }
        idx += 1;
        hour = parse_digits(bytes, idx, 2)?;
        idx += 2;
        if bytes.get(idx) != Some(&b':') {
            return None;
        }
        idx += 1;
        minute = parse_digits(bytes, idx, 2)?;
        idx += 2;
        if bytes.get(idx) == Some(&b':') {
            idx += 1;
            second = parse_digits(bytes, idx, 2)?;
            idx += 2;
        }
        if hour > 23 || minute > 59 || second > 59 {
            return None;
        }
        if bytes.get(idx) == Some(&b'.') {
            idx += 1;
            let start = idx;
            let mut count = 0usize;
            let mut frac = 0i64;
            while idx < bytes.len() && bytes[idx].is_ascii_digit() {
                if count < 3 {
                    frac = frac * 10 + i64::from(bytes[idx] - b'0');
                }
                count += 1;
                idx += 1;
            }
            if idx == start {
                return None;
            }
            while count < 3 {
                frac *= 10;
                count += 1;
            }
            millis = frac;
        }
        match bytes.get(idx) {
            None => {}
            Some(b'Z') | Some(b'z') => idx += 1,
            Some(sign @ (b'+' | b'-')) => {
                let positive = *sign == b'+';
                idx += 1;
                let off_h = parse_digits(bytes, idx, 2)?;
                idx += 2;
                if bytes.get(idx) == Some(&b':') {
                    idx += 1;
                }
                let off_m = parse_digits(bytes, idx, 2)?;
                idx += 2;
                if off_h > 23 || off_m > 59 {
                    return None;
                }
                let minutes = off_h * 60 + off_m;
                offset_minutes = if positive { minutes } else { -minutes };
            }
            Some(_) => return None,
        }
        if idx != bytes.len() {
            return None;
        }
    }
    let days = days_from_civil(year, month, day);
    let time_ms = ((hour * 60 + minute) * 60 + second) * 1000 + millis;
    Some(days * DAY_MS + time_ms - offset_minutes * 60_000)
}
