//! 异色收集全视图（对应 `src/domain/shinyCollection.ts`）。
//!
//! 只做纯规则：异色目标清单、异色配窝方案（主推 / 换种公 / 听天由命兜底 / 种公推荐）、
//! 子代迭代估算、异色母本形态链分组与看板进度。不读存储、不访问网络。

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};

pub use crate::coverage_targets::{
    ShinyFaceDef, ShinyNatureTypeDef, SHINY_EIGHT_NATURES, SHINY_FACES, SHINY_NATURE_TYPES,
};
use crate::eggs::is_breedable_group;
use crate::mother_criteria::{count_qualified_mother_chains, is_chain_collected, MotherCriteria};
use crate::pet_filters::{
    better_mother_class, classify_mother, grade_body, grade_voice, is_pet_grade, is_single_medal,
    MotherClass, MotherGroup, OwnedPet, PetGender, SingleMedal, TargetBody, TargetGrade,
    TargetMode, TargetVoice, MOTHER_CLASS_ORDER,
};
pub use crate::pet_filters::{
    is_lord_shiny_form, is_shiny_capable_species, is_true_shiny_form, is_true_shiny_pet,
};
use crate::species::{species_display_name, Species};
use crate::stud_coverage::{
    build_coverage_index, compute_stud_coverage, CoverageSlot, CoverageState,
};
use crate::stud_priority::{priority_stud_rank, NO_PRIORITY_RANK, PRIORITY_STUD_IDS};

/// 既有「八大性格」口径之外的六类全部性格（`ALL_SHINY_NATURES`，按六类顺序平铺）。
pub fn all_shiny_natures() -> Vec<&'static str> {
    SHINY_NATURE_TYPES
        .iter()
        .flat_map(|item| item.natures.iter().copied())
        .collect()
}

/// 异色性格所属的增益类；不在六类里返回 `None`。
pub fn shiny_nature_type_of(nature: &str) -> Option<ShinyNatureTypeDef> {
    SHINY_NATURE_TYPES
        .iter()
        .copied()
        .find(|item| item.natures.contains(&nature))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShinyTargetStatus {
    Done,
    Todo,
    Missing,
}

/// 一条异色形态目标（按异色形态链聚合）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShinyTarget {
    pub key: String,
    /// 蛋物种 id：按蛋组筛选 / 归属蛋用。
    pub egg_game_id: u32,
    /// 该异色形态的代表物种 id（多形态同蛋时用于显示对应形态的头像）。
    pub form_game_id: u32,
    pub name: String,
    pub number: String,
    pub egg_groups: Vec<i32>,
    pub recommended: Vec<String>,
    pub main_nature: String,
    pub main_type: Option<String>,
    pub status: ShinyTargetStatus,
    pub shiny_count: usize,
    pub shiny_male: usize,
    pub shiny_female: usize,
}

fn species_map(species_list: &[Species]) -> HashMap<u32, Species> {
    let mut map = HashMap::new();
    for entry in species_list {
        map.insert(entry.game_id, entry.clone());
    }
    map
}

// 保留账号首次出现的顺序和账号内顺序，后者决定无捕获 ID 时的精灵编号。
fn pets_by_account(owned: &[OwnedPet]) -> Vec<(&str, Vec<&OwnedPet>)> {
    let mut groups: Vec<(&str, Vec<&OwnedPet>)> = Vec::new();
    let mut positions = HashMap::new();
    let mut current = 0;
    for pet in owned {
        let account = pet.account.as_str();
        // 连续同账号时直接追加，避免为每只精灵计算哈希。
        if groups.is_empty() || groups[current].0 != account {
            current = *positions.entry(account).or_insert_with(|| {
                groups.push((account, Vec::new()));
                groups.len() - 1
            });
        }
        groups[current].1.push(pet);
    }
    groups
}

/// 异色形态链键：同一颗蛋 + 同一条进化链 = 同一个异色形态目标。
pub fn shiny_lineage_key(entry: Option<&Species>) -> Option<String> {
    let entry = entry?;
    let egg_game_id = entry.egg_game_id?;
    let chain = match entry.evolution_id.as_ref() {
        Some(id) => id.clone(),
        None => entry.key.clone(),
    };
    Some(format!("{egg_game_id}:{chain}"))
}

/// 精灵个体所属的异色形态链键。
pub fn shiny_lineage_of_pet(pet: &OwnedPet, by_id: &HashMap<u32, Species>) -> Option<String> {
    shiny_lineage_key(by_id.get(&pet.game_id))
}

fn js_trimmed_number(text: &str) -> f64 {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return 0.0;
    }
    trimmed.parse::<f64>().unwrap_or(f64::NAN)
}

fn js_number_order(a: f64, b: f64) -> Ordering {
    let diff = a - b;
    if diff.is_nan() {
        Ordering::Equal
    } else if diff < 0.0 {
        Ordering::Less
    } else if diff > 0.0 {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

fn rep_of(entries: &[Species], egg_game_id: u32) -> Species {
    if let Some(found) = entries.iter().find(|entry| entry.game_id == egg_game_id) {
        return found.clone();
    }
    let mut sorted: Vec<&Species> = entries.iter().collect();
    sorted.sort_by_key(|entry| entry.game_id);
    sorted[0].clone()
}

/// 可异色形态清单：按「异色形态链」（同一颗蛋 + 同一条进化链）聚合。
pub fn build_shiny_targets<N>(
    species_list: &[Species],
    owned: &[OwnedPet],
    natures_of: N,
) -> Vec<ShinyTarget>
where
    N: Fn(u32) -> Vec<String>,
{
    let by_id = species_map(species_list);
    let mut lineages: Vec<(String, u32, Vec<Species>)> = Vec::new();
    let mut lineage_pos: HashMap<String, usize> = HashMap::new();
    for entry in species_list {
        if entry.egg_game_id.is_none() || !is_shiny_capable_species(entry) {
            continue;
        }
        if !entry
            .egg_groups
            .iter()
            .any(|&group| is_breedable_group(group))
        {
            continue;
        }
        let Some(lineage_key) = shiny_lineage_key(Some(entry)) else {
            continue;
        };
        let pos = match lineage_pos.get(&lineage_key) {
            Some(&pos) => pos,
            None => {
                let pos = lineages.len();
                lineage_pos.insert(lineage_key.clone(), pos);
                lineages.push((
                    lineage_key.clone(),
                    entry.egg_game_id.unwrap_or_default(),
                    Vec::new(),
                ));
                pos
            }
        };
        lineages[pos].2.push(entry.clone());
    }
    let mut lineage_list: Vec<(String, u32, Species, f64)> = lineages
        .into_iter()
        .map(|(lineage_key, egg_game_id, entries)| {
            let rep = rep_of(&entries, egg_game_id);
            let number = js_trimmed_number(&rep.number);
            (lineage_key, egg_game_id, rep, number)
        })
        .collect();
    lineage_list.sort_by(|a, b| {
        js_number_order(a.3, b.3)
            .then_with(|| a.1.cmp(&b.1))
            .then_with(|| a.2.game_id.cmp(&b.2.game_id))
    });
    let mut shiny_by_lineage: HashMap<String, Vec<OwnedPet>> = HashMap::new();
    for pet in owned {
        if !is_true_shiny_pet(pet, &by_id) {
            continue;
        }
        let Some(lineage_key) = shiny_lineage_of_pet(pet, &by_id) else {
            continue;
        };
        shiny_by_lineage
            .entry(lineage_key)
            .or_default()
            .push(pet.clone());
    }
    lineage_list
        .into_iter()
        .map(|(lineage_key, egg_game_id, rep, _)| {
            let recommended: Vec<String> = natures_of(egg_game_id);
            let main_nature = recommended.first().cloned().unwrap_or_default();
            let nature_type = if main_nature.is_empty() {
                None
            } else {
                shiny_nature_type_of(&main_nature)
            };
            let empty: Vec<OwnedPet> = Vec::new();
            let shinies = shiny_by_lineage.get(&lineage_key).unwrap_or(&empty);
            let qualified = shinies.iter().any(|pet| {
                if main_nature.is_empty() {
                    true
                } else {
                    match nature_type {
                        Some(def) => def.natures.contains(&pet.nature.as_str()),
                        None => pet.nature == main_nature,
                    }
                }
            });
            let status = if qualified {
                ShinyTargetStatus::Done
            } else if !shinies.is_empty() {
                ShinyTargetStatus::Todo
            } else {
                ShinyTargetStatus::Missing
            };
            ShinyTarget {
                key: format!("shiny:{lineage_key}"),
                egg_game_id,
                form_game_id: rep.game_id,
                name: species_display_name(Some(&rep), &rep.name),
                number: rep.number.clone(),
                egg_groups: rep
                    .egg_groups
                    .iter()
                    .copied()
                    .filter(|&group| is_breedable_group(group))
                    .collect(),
                recommended,
                main_nature,
                main_type: nature_type.map(|def| def.key.to_string()),
                status,
                shiny_count: shinies.len(),
                shiny_male: shinies
                    .iter()
                    .filter(|pet| pet.gender == PetGender::Male)
                    .count(),
                shiny_female: shinies
                    .iter()
                    .filter(|pet| pet.gender == PetGender::Female)
                    .count(),
            }
        })
        .collect()
}

/// 体型 / 声音两张奖牌百分位的简化形状（迭代估算只用这两个字段）。
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PetShape {
    pub voice_db: f64,
    pub weight_percent: Option<f64>,
}

fn shape_of(pet: &OwnedPet) -> PetShape {
    PetShape {
        voice_db: pet.voice_db,
        weight_percent: pet.weight_percent,
    }
}

pub fn is_voice_double(voice_db: f64) -> bool {
    voice_db.abs() >= 96.0
}

pub fn is_voice_full(voice_db: f64) -> bool {
    voice_db.abs() >= 100.0
}

pub fn is_weight_double(weight_percent: Option<f64>) -> bool {
    weight_percent.is_some_and(|weight| weight >= 98.0 || weight <= 2.0)
}

pub fn is_weight_full(weight_percent: Option<f64>) -> bool {
    weight_percent.is_some_and(|weight| weight >= 100.0 || weight <= 0.0)
}

pub fn is_double_shape(shape: &PetShape) -> bool {
    is_voice_double(shape.voice_db) && is_weight_double(shape.weight_percent)
}

pub fn is_full_shape(shape: &PetShape) -> bool {
    is_voice_full(shape.voice_db) && is_weight_full(shape.weight_percent)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShinyPairState {
    Done,
    Double,
    Iter,
    Gap,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShinyPairEvaluation {
    pub state: ShinyPairState,
    pub gens: Option<u32>,
    pub child_voice: f64,
    pub child_weight: Option<f64>,
}

/// 当前看板目标条件：模式 + 选中的条件奖牌（单牌为六种单奖牌之一）。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShinyTargetScope {
    pub mode: TargetMode,
    pub grade: TargetGrade,
}

/// 声音：父母实际档值平均后向零取整；体重按平均百分位估算。
pub fn next_shiny_generation(seed: &PetShape, anchor: &PetShape) -> PetShape {
    let weight = match (seed.weight_percent, anchor.weight_percent) {
        (Some(a), Some(b)) => Some((a + b) / 2.0),
        _ => None,
    };
    PetShape {
        voice_db: ((seed.voice_db + anchor.voice_db) / 2.0).trunc(),
        weight_percent: weight,
    }
}

/// 预估子代是否命中当前目标奖牌（仅用于异色迭代估算，不是实际个体判定）。
pub fn meets_shiny_target(shape: &PetShape, mode: TargetMode, grade: TargetGrade) -> bool {
    let weight = shape.weight_percent;
    let voice = shape.voice_db;
    if is_single_medal(grade) {
        let TargetGrade::Single(medal) = grade else {
            return false;
        };
        return match medal {
            SingleMedal::BigBody => weight.is_some_and(|w| w >= 98.0),
            SingleMedal::SmallBody => weight.is_some_and(|w| w <= 2.0),
            SingleMedal::SweetVoice => voice >= 96.0 && voice <= 100.0,
            SingleMedal::GruffVoice => voice <= -96.0,
            SingleMedal::Plus100 => voice == 100.0,
            SingleMedal::Minus100 => voice == -100.0,
        };
    }
    let TargetGrade::Grade(pet_grade) = grade else {
        return false;
    };
    let want_big = grade_body(pet_grade) == TargetBody::Big;
    let want_sweet = grade_voice(pet_grade) == TargetVoice::Sweet;
    let voice_ok = if mode == TargetMode::Perfect {
        if want_sweet {
            voice == 100.0
        } else {
            voice == -100.0
        }
    } else if want_sweet {
        voice >= 96.0 && voice <= 100.0
    } else {
        voice <= -96.0
    };
    let Some(weight) = weight else {
        return false;
    };
    if !voice_ok {
        return false;
    }
    let big_limit = if mode == TargetMode::Perfect {
        100.0
    } else {
        98.0
    };
    let small_limit = if mode == TargetMode::Perfect {
        0.0
    } else {
        2.0
    };
    if want_big {
        weight >= big_limit
    } else {
        weight <= small_limit
    }
}

fn best_iteration_gens<A, G>(
    m_shape: PetShape,
    s_shape: PetShape,
    anchor_qualifies: A,
    goal_met: G,
) -> Option<u32>
where
    A: Fn(&PetShape) -> bool,
    G: Fn(&PetShape) -> bool,
{
    let mut candidates: Vec<(PetShape, PetShape)> = Vec::new();
    if anchor_qualifies(&s_shape) {
        candidates.push((m_shape, s_shape));
    }
    if anchor_qualifies(&m_shape) {
        candidates.push((s_shape, m_shape));
    }
    let mut best: Option<u32> = None;
    for (seed, anchor) in candidates {
        if anchor.weight_percent.is_none() || seed.weight_percent.is_none() {
            continue;
        }
        let mut current = seed;
        for gen in 1..=8u32 {
            let next = next_shiny_generation(&current, &anchor);
            if next.voice_db == current.voice_db && next.weight_percent == current.weight_percent {
                break;
            }
            current = next;
            if goal_met(&current) {
                best = Some(match best {
                    Some(old) => old.min(gen),
                    None => gen,
                });
                break;
            }
        }
    }
    best
}

/// 评估一对亲本预估出的子代（含迭代最少代数估算）。
pub fn evaluate_shiny_pair(
    mother: &OwnedPet,
    stud: &OwnedPet,
    scope: Option<&ShinyTargetScope>,
) -> ShinyPairEvaluation {
    let m_shape = shape_of(mother);
    let s_shape = shape_of(stud);
    let child = next_shiny_generation(&m_shape, &s_shape);
    let child_fields = (child.voice_db, child.weight_percent);
    if let Some(scope) = scope {
        let (mode, grade) = (scope.mode, scope.grade);
        if mode == TargetMode::Perfect {
            let both_full = meets_shiny_target(&m_shape, mode, grade)
                && meets_shiny_target(&s_shape, mode, grade);
            return ShinyPairEvaluation {
                state: if both_full {
                    ShinyPairState::Done
                } else {
                    ShinyPairState::Gap
                },
                gens: None,
                child_voice: child_fields.0,
                child_weight: child_fields.1,
            };
        }
        if meets_shiny_target(&child, mode, grade) {
            return ShinyPairEvaluation {
                state: ShinyPairState::Done,
                gens: None,
                child_voice: child_fields.0,
                child_weight: child_fields.1,
            };
        }
        let gens = best_iteration_gens(
            m_shape,
            s_shape,
            |shape| meets_shiny_target(shape, mode, grade),
            |shape| meets_shiny_target(shape, mode, grade),
        );
        return ShinyPairEvaluation {
            state: match gens {
                Some(_) => ShinyPairState::Iter,
                None => ShinyPairState::Gap,
            },
            gens,
            child_voice: child_fields.0,
            child_weight: child_fields.1,
        };
    }
    if is_full_shape(&m_shape) && is_full_shape(&s_shape) && is_full_shape(&child) {
        return ShinyPairEvaluation {
            state: ShinyPairState::Done,
            gens: None,
            child_voice: child_fields.0,
            child_weight: child_fields.1,
        };
    }
    if is_double_shape(&child) {
        return ShinyPairEvaluation {
            state: ShinyPairState::Double,
            gens: None,
            child_voice: child_fields.0,
            child_weight: child_fields.1,
        };
    }
    let m_double = is_double_shape(&m_shape);
    let s_double = is_double_shape(&s_shape);
    let mut candidates: Vec<(PetShape, PetShape)> = Vec::new();
    if s_double {
        candidates.push((m_shape, s_shape));
    }
    if m_double {
        candidates.push((s_shape, m_shape));
    }
    let mut best: Option<u32> = None;
    for (seed, anchor) in candidates {
        if anchor.weight_percent.is_none() || seed.weight_percent.is_none() {
            continue;
        }
        let mut current = seed;
        for gen in 1..=8u32 {
            current = next_shiny_generation(&current, &anchor);
            if is_double_shape(&current) {
                best = Some(match best {
                    Some(old) => old.min(gen),
                    None => gen,
                });
                break;
            }
            if current.voice_db == seed.voice_db && current.weight_percent == seed.weight_percent {
                break;
            }
        }
    }
    ShinyPairEvaluation {
        state: if best.is_some() {
            ShinyPairState::Iter
        } else {
            ShinyPairState::Gap
        },
        gens: best,
        child_voice: child_fields.0,
        child_weight: child_fields.1,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShinyPairGroup {
    Double,
    Single,
    Form,
}

/// 一张异色配窝方案。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShinyPlan {
    pub id: String,
    pub group: ShinyPairGroup,
    pub account: String,
    pub mother: OwnedPet,
    pub mother_key: String,
    pub stud: OwnedPet,
    pub stud_key: String,
    pub mother_base: Species,
    pub stud_base: Species,
    /// 仅种公推荐使用，按后代所属血脉排清单优先级。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stud_priority: Option<u64>,
    pub alternatives: Vec<OwnedPet>,
    pub main_nature: String,
    pub recommended: Vec<String>,
    pub main_hit: f64,
    pub shiny_rate: f64,
    pub overall: f64,
    pub evaluation: ShinyPairEvaluation,
}

/// 双异色 / 单异色 / 可异色形态（普通 × 普通的极低估值，非官方精确概率）。
pub const SHINY_GROUPS: [(&str, f64); 3] = [("double", 1.44), ("single", 0.72), ("form", 0.05)];

pub fn shiny_group_rate(group: ShinyPairGroup) -> f64 {
    match group {
        ShinyPairGroup::Double => 1.44,
        ShinyPairGroup::Single => 0.72,
        ShinyPairGroup::Form => 0.05,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShinyPanelFocus {
    All,
    Studs,
    Mothers,
}

fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}

fn overall_of(shiny_rate: f64, main_hit: f64) -> f64 {
    js_round(shiny_rate * main_hit * 10.0) / 1000.0
}

/// 看板并入后的路线口径：`studs` 去掉无路线的 `gap`；`mothers` 只留未达成；`all` 全量拷贝。
pub fn shiny_plans_for_focus(plans: &[ShinyPlan], focus: ShinyPanelFocus) -> Vec<ShinyPlan> {
    let mut result: Vec<ShinyPlan> = match focus {
        ShinyPanelFocus::Mothers => plans
            .iter()
            .filter(|plan| plan.evaluation.state != ShinyPairState::Done)
            .cloned()
            .collect(),
        ShinyPanelFocus::Studs => plans
            .iter()
            .filter(|plan| plan.evaluation.state != ShinyPairState::Gap)
            .cloned()
            .collect(),
        ShinyPanelFocus::All => plans.to_vec(),
    };
    if focus == ShinyPanelFocus::All {
        result = plans.to_vec();
    }
    result
}

/// 后代主性格命中率：双方都主性格 60%，单方 30%，都不中或主性格为空 0%。
pub fn main_nature_chance(mother_nature: &str, stud_nature: &str, main_nature: &str) -> f64 {
    if main_nature.is_empty() {
        return 0.0;
    }
    let mother_hit = mother_nature == main_nature;
    let stud_hit = stud_nature == main_nature;
    if mother_hit && stud_hit {
        60.0
    } else if mother_hit || stud_hit {
        30.0
    } else {
        0.0
    }
}

/// 奖牌质量分：声音满/双牌 2/1 分 + 体重满/双牌 2/1 分。
pub fn quality_score(pet: &OwnedPet) -> i32 {
    let voice = if is_voice_full(pet.voice_db) {
        2
    } else if is_voice_double(pet.voice_db) {
        1
    } else {
        0
    };
    let weight = match pet.weight_percent {
        None => 0,
        Some(weight) => {
            if is_weight_full(Some(weight)) {
                2
            } else if is_weight_double(Some(weight)) {
                1
            } else {
                0
            }
        }
    };
    voice + weight
}

/// 方案/背包个体的稳定键；`index` 为账号内（或传入切片内）下标。
pub fn pet_identity(pet: &OwnedPet, index: usize) -> String {
    if let Some(capture_id) = pet.capture_id.as_ref() {
        return capture_id.clone();
    }
    format!(
        "{}:{}:{}:{}:{}",
        pet.account,
        pet.game_id,
        pet.box_group.as_deref().unwrap_or(""),
        pet.box_number
            .map(|value| value.to_string())
            .unwrap_or_default(),
        pet.slot_order
            .map(|value| value.to_string())
            .unwrap_or_else(|| index.to_string()),
    )
}

fn common_egg_groups(a: &Species, b: &Species) -> bool {
    a.egg_groups
        .iter()
        .any(|&group| is_breedable_group(group) && b.egg_groups.contains(&group))
}

#[derive(Clone)]
struct AccountPet<'a> {
    pet: &'a OwnedPet,
    key: String,
}

struct FemaleEntry<'a> {
    item: AccountPet<'a>,
    base: Species,
    egg_id: u32,
}

struct RankedStud<'a> {
    item: AccountPet<'a>,
    base: Species,
    shiny: bool,
    priority: u64,
    quality: i32,
}

/// TS build_shiny_plans 的重复血脉分支对候选与现任各算一次 rank，每次 rank 都调用
/// 一次 naturesOf(eggId)；两个性格答案分别传给本函数（nat_candidate / nat_current）。
fn female_better<F: Fn(&OwnedPet) -> bool>(
    candidate: &OwnedPet,
    current: &OwnedPet,
    true_shiny: &F,
    nat_candidate: &str,
    nat_current: &str,
) -> bool {
    let a0 = i32::from(true_shiny(candidate));
    let b0 = i32::from(true_shiny(current));
    if a0 != b0 {
        return a0 > b0;
    }
    let a1 = quality_score(candidate);
    let b1 = quality_score(current);
    if a1 != b1 {
        return a1 > b1;
    }
    let a2 = i32::from(candidate.nature == nat_candidate);
    let b2 = i32::from(current.nature == nat_current);
    if a2 != b2 {
        return a2 > b2;
    }
    if candidate.voice_db != current.voice_db {
        return candidate.voice_db > current.voice_db;
    }
    false
}

fn compare_stud_rank(a: &RankedStud, b: &RankedStud, main_nature: &str) -> Ordering {
    b.shiny
        .cmp(&a.shiny)
        .then_with(|| a.priority.cmp(&b.priority))
        .then_with(|| b.quality.cmp(&a.quality))
        .then_with(|| {
            if main_nature.is_empty() {
                Ordering::Equal
            } else {
                let a_hit = a.item.pet.nature == main_nature;
                let b_hit = b.item.pet.nature == main_nature;
                b_hit.cmp(&a_hit)
            }
        })
        .then_with(|| {
            b.item
                .pet
                .voice_db
                .partial_cmp(&a.item.pet.voice_db)
                .unwrap_or(Ordering::Equal)
        })
}

fn group_rank(group: ShinyPairGroup) -> u8 {
    match group {
        ShinyPairGroup::Double => 0,
        ShinyPairGroup::Single => 1,
        ShinyPairGroup::Form => 2,
    }
}

fn state_rank(state: ShinyPairState) -> u8 {
    match state {
        ShinyPairState::Done => 0,
        ShinyPairState::Double => 1,
        ShinyPairState::Iter => 2,
        ShinyPairState::Gap => 3,
    }
}

fn sort_plans(plans: &mut [ShinyPlan]) {
    plans.sort_by(|a, b| {
        group_rank(a.group)
            .cmp(&group_rank(b.group))
            .then_with(|| state_rank(a.evaluation.state).cmp(&state_rank(b.evaluation.state)))
            .then_with(|| b.overall.partial_cmp(&a.overall).unwrap_or(Ordering::Equal))
            .then_with(|| {
                b.main_hit
                    .partial_cmp(&a.main_hit)
                    .unwrap_or(Ordering::Equal)
            })
            .then_with(|| a.id.cmp(&b.id))
    });
}

/// 从「本号」背包里生成异色配窝方案（每账号每个异色形态链一张主推卡）。
pub fn build_shiny_plans<N>(
    species_list: &[Species],
    owned: &[OwnedPet],
    natures_of: N,
    scope: Option<&ShinyTargetScope>,
) -> Vec<ShinyPlan>
where
    N: Fn(u32) -> Vec<String>,
{
    let by_id = species_map(species_list);
    let perfect_scope = scope.filter(|item| item.mode == TargetMode::Perfect);
    let fits_perfect_goal = |pet: &OwnedPet| -> bool {
        match perfect_scope {
            Some(item) => meets_shiny_target(&shape_of(pet), item.mode, item.grade),
            None => false,
        }
    };
    let mut plans: Vec<ShinyPlan> = Vec::new();
    for (account, local) in pets_by_account(owned) {
        let account_pets: Vec<AccountPet> = local
            .into_iter()
            .enumerate()
            .map(|(index, pet)| AccountPet {
                pet,
                key: pet_identity(pet, index),
            })
            .collect();
        let true_shiny = |pet: &OwnedPet| -> bool { is_true_shiny_pet(pet, &by_id) };
        let males: Vec<AccountPet> = account_pets
            .iter()
            .filter(|item| {
                let pet = item.pet;
                if pet.gender != PetGender::Male {
                    return false;
                }
                if perfect_scope.is_some() && !fits_perfect_goal(pet) {
                    return false;
                }
                by_id.get(&pet.game_id).is_some_and(|base| {
                    base.egg_groups
                        .iter()
                        .any(|&group| is_breedable_group(group))
                })
            })
            .cloned()
            .collect();
        let mut females: Vec<(String, FemaleEntry)> = Vec::new();
        for item in &account_pets {
            let pet = item.pet;
            if pet.gender != PetGender::Female {
                continue;
            }
            if perfect_scope.is_some() && !fits_perfect_goal(pet) {
                continue;
            }
            let Some(base) = by_id.get(&pet.game_id) else {
                continue;
            };
            let Some(egg_id) = base.egg_game_id else {
                continue;
            };
            if !is_shiny_capable_species(base) {
                continue;
            }
            if !base
                .egg_groups
                .iter()
                .any(|&group| is_breedable_group(group))
            {
                continue;
            }
            let Some(lineage_key) = shiny_lineage_key(Some(base)) else {
                continue;
            };
            match females.iter().position(|(key, _)| key == &lineage_key) {
                None => females.push((
                    lineage_key,
                    FemaleEntry {
                        item: item.clone(),
                        base: base.clone(),
                        egg_id,
                    },
                )),
                Some(pos) => {
                    // 与 TS 一致：rank(pet) 与 rank(current.pet) 各调用一次 natures_of（共 2 次）。
                    let nat_a = natures_of(egg_id).first().cloned().unwrap_or_default();
                    let nat_b = natures_of(egg_id).first().cloned().unwrap_or_default();
                    if female_better(
                        pet,
                        females[pos].1.item.pet,
                        &true_shiny,
                        &nat_a,
                        &nat_b,
                    ) {
                        females[pos].1 = FemaleEntry {
                            item: item.clone(),
                            base: base.clone(),
                            egg_id,
                        };
                    }
                }
            }
        }
        let ranked: Vec<RankedStud> = males
            .iter()
            .filter_map(|item| {
                let base = by_id.get(&item.pet.game_id)?.clone();
                Some(RankedStud {
                    shiny: true_shiny(item.pet),
                    priority: priority_stud_rank(item.pet.game_id),
                    quality: quality_score(item.pet),
                    item: item.clone(),
                    base,
                })
            })
            .collect();
        let mut orders: HashMap<String, Vec<usize>> = HashMap::new();
        for (lineage_key, mother_entry) in &females {
            let m_base = &mother_entry.base;
            let recommended: Vec<String> = natures_of(mother_entry.egg_id);
            let main_nature = recommended.first().cloned().unwrap_or_default();
            if !orders.contains_key(&main_nature) {
                let mut order: Vec<usize> = (0..ranked.len()).collect();
                order.sort_by(|&ia, &ib| compare_stud_rank(&ranked[ia], &ranked[ib], &main_nature));
                orders.insert(main_nature.clone(), order);
            }
            let order = &orders[&main_nature];
            let mut candidates: Vec<usize> = Vec::new();
            for &fi in order {
                let father = &ranked[fi];
                let share = m_base
                    .egg_groups
                    .iter()
                    .any(|&id| is_breedable_group(id) && father.base.egg_groups.contains(&id));
                if !share {
                    continue;
                }
                candidates.push(fi);
                if candidates.len() == 7 {
                    break;
                }
            }
            let Some(&stud_idx) = candidates.first() else {
                continue;
            };
            let stud_item = &ranked[stud_idx];
            let m_pet = mother_entry.item.pet;
            let m_shiny = true_shiny(m_pet);
            let s_shiny = stud_item.shiny;
            let group = if m_shiny && s_shiny {
                ShinyPairGroup::Double
            } else if m_shiny || s_shiny {
                ShinyPairGroup::Single
            } else {
                ShinyPairGroup::Form
            };
            let main_hit =
                main_nature_chance(&m_pet.nature, &stud_item.item.pet.nature, &main_nature);
            let shiny_rate = shiny_group_rate(group);
            plans.push(ShinyPlan {
                id: format!("{account}:{lineage_key}"),
                group,
                account: account.to_owned(),
                mother: m_pet.clone(),
                mother_key: mother_entry.item.key.clone(),
                stud: stud_item.item.pet.clone(),
                stud_key: stud_item.item.key.clone(),
                mother_base: mother_entry.base.clone(),
                stud_base: stud_item.base.clone(),
                stud_priority: None,
                alternatives: candidates
                    .iter()
                    .skip(1)
                    .take(6)
                    .map(|&index| ranked[index].item.pet.clone())
                    .collect(),
                main_nature: main_nature.clone(),
                recommended,
                main_hit,
                shiny_rate,
                overall: overall_of(shiny_rate, main_hit),
                evaluation: evaluate_shiny_pair(m_pet, stud_item.item.pet, scope),
            });
        }
    }
    sort_plans(&mut plans);
    plans
}

type ShapeKey = (String, bool, u64, Option<u64>);

fn norm_bits(value: f64) -> u64 {
    if value.is_nan() {
        f64::NAN.to_bits()
    } else if value == 0.0 {
        0
    } else {
        value.to_bits()
    }
}

fn shape_key_of(pet: &OwnedPet, shiny: bool) -> ShapeKey {
    (
        pet.nature.clone(),
        shiny,
        norm_bits(pet.voice_db),
        pet.weight_percent.map(norm_bits),
    )
}

#[derive(Clone)]
struct StudParent<'a> {
    pet: &'a OwnedPet,
    key: String,
    base: Option<Species>,
    shiny: bool,
    quality: i32,
}

struct StudCandidate {
    plan: ShinyPlan,
    slots: Vec<String>,
    quality: i32,
}

fn compare_candidates(a: &StudCandidate, b: &StudCandidate) -> Ordering {
    b.plan
        .overall
        .partial_cmp(&a.plan.overall)
        .unwrap_or(Ordering::Equal)
        .then_with(|| b.quality.cmp(&a.quality))
}

/// 种公推荐：先找本号未覆盖的目标，再比较能传该性格的所有同号配对；每只母本只分配一次。
pub fn build_shiny_stud_plans(
    species_list: &[Species],
    owned: &[OwnedPet],
    scope: &ShinyTargetScope,
    coverage_slots: &[CoverageSlot],
) -> Vec<ShinyPlan> {
    let slots: Vec<CoverageSlot> = coverage_slots
        .iter()
        .filter(|slot| slot.grade == scope.grade)
        .cloned()
        .collect();
    if slots.is_empty() {
        return Vec::new();
    }
    let catalog: Vec<Species> = species_list.to_vec();
    let index = build_coverage_index(&catalog);
    let by_id = species_map(&catalog);
    let mut ranks: HashMap<String, u64> = HashMap::new();
    for &id in PRIORITY_STUD_IDS.iter() {
        if let Some(lineage) = shiny_lineage_key(by_id.get(&id)) {
            if !ranks.contains_key(&lineage) {
                ranks.insert(lineage, priority_stud_rank(id));
            }
        }
    }
    let fits = |pet: &OwnedPet| -> bool {
        scope.mode != TargetMode::Perfect
            || meets_shiny_target(&shape_of(pet), scope.mode, scope.grade)
    };
    let mut selected: Vec<ShinyPlan> = Vec::new();
    for (account, local) in pets_by_account(owned) {
        let shiny: Vec<OwnedPet> = local
            .iter()
            .copied()
            .filter(|pet| is_true_shiny_pet(pet, &by_id))
            .cloned()
            .collect();
        let empty_names: HashMap<u32, String> = HashMap::new();
        let coverage = compute_stud_coverage(&slots, &catalog, &shiny, &empty_names, scope.mode);
        let mut missing: HashMap<u32, HashSet<String>> = HashMap::new();
        for cell in &coverage.cells {
            if cell.state == CoverageState::Covered {
                continue;
            }
            missing
                .entry(cell.slot.group_id)
                .or_default()
                .insert(cell.slot.nature_name.clone());
        }
        if missing.is_empty() {
            continue;
        }
        let parents: Vec<StudParent> = local
            .into_iter()
            .enumerate()
            .map(|(index, pet)| StudParent {
                pet,
                key: pet_identity(pet, index),
                base: by_id.get(&pet.game_id).cloned(),
                shiny: is_true_shiny_pet(pet, &by_id),
                quality: quality_score(pet),
            })
            .filter(|parent| fits(parent.pet))
            .collect();
        // 蛋组 -> 形状键 -> 父本下标（保持首次出现顺序）。
        let mut fathers: HashMap<i32, Vec<(ShapeKey, usize)>> = HashMap::new();
        for (index, father) in parents.iter().enumerate() {
            if father.pet.gender != PetGender::Male {
                continue;
            }
            let Some(base) = father.base.as_ref() else {
                continue;
            };
            let key = shape_key_of(father.pet, father.shiny);
            for &group in &base.egg_groups {
                if !is_breedable_group(group) {
                    continue;
                }
                let bucket = fathers.entry(group).or_default();
                if !bucket.iter().any(|(existing, _)| existing == &key) {
                    bucket.push((key.clone(), index));
                }
            }
        }
        let mut by_lineage: Vec<(String, Vec<StudCandidate>)> = Vec::new();
        for m in &parents {
            let mother = m.pet;
            if mother.gender != PetGender::Female {
                continue;
            }
            let Some(m_base) = m.base.as_ref() else {
                continue;
            };
            let Some(lineage) = shiny_lineage_key(Some(m_base)) else {
                continue;
            };
            if !is_shiny_capable_species(m_base) || !index.can_breed_male(mother) {
                continue;
            }
            let mut needs: HashSet<String> = HashSet::new();
            for &group in &m_base.egg_groups {
                if let Some(names) = missing.get(&(group as u32)) {
                    for name in names {
                        needs.insert(name.clone());
                    }
                }
            }
            if needs.is_empty() {
                continue;
            }
            let maternal = needs.contains(&mother.nature);
            let mut cand_order: Vec<usize> = Vec::new();
            let mut seen: HashSet<usize> = HashSet::new();
            for &group in &m_base.egg_groups {
                if let Some(bucket) = fathers.get(&group) {
                    for &(_, fi) in bucket {
                        let father = &parents[fi];
                        if maternal || needs.contains(&father.pet.nature) {
                            if seen.insert(fi) {
                                cand_order.push(fi);
                            }
                        }
                    }
                }
            }
            let mut by_nature: Vec<(String, StudCandidate)> = Vec::new();
            for &fi in &cand_order {
                let f = &parents[fi];
                let stud = f.pet;
                let Some(f_base) = f.base.as_ref() else {
                    continue;
                };
                let group = if m.shiny && f.shiny {
                    ShinyPairGroup::Double
                } else if m.shiny || f.shiny {
                    ShinyPairGroup::Single
                } else {
                    ShinyPairGroup::Form
                };
                let shiny_rate = shiny_group_rate(group);
                let paternal = needs.contains(&stud.nature);
                let main_nature = if maternal {
                    mother.nature.clone()
                } else {
                    stud.nature.clone()
                };
                let extra = if paternal && stud.nature != main_nature {
                    stud.nature.clone()
                } else {
                    String::new()
                };
                let main_hit = main_nature_chance(&mother.nature, &stud.nature, &main_nature);
                let overall = overall_of(shiny_rate, main_hit);
                let quality = f.quality + m.quality;
                let nature_key = if extra.is_empty() {
                    main_nature.clone()
                } else {
                    extra.clone()
                };
                if let Some((_, current)) = by_nature.iter().find(|(key, _)| key == &nature_key) {
                    if current.plan.overall > overall
                        || (current.plan.overall == overall && current.quality >= quality)
                    {
                        continue;
                    }
                }
                let evaluation = evaluate_shiny_pair(mother, stud, Some(scope));
                if evaluation.state == ShinyPairState::Gap
                    || (scope.mode == TargetMode::Perfect
                        && evaluation.state != ShinyPairState::Done)
                {
                    continue;
                }
                let recommended: Vec<String> = if extra.is_empty() {
                    vec![main_nature.clone()]
                } else {
                    vec![main_nature.clone(), extra.clone()]
                };
                let mut hit_slots: Vec<String> = Vec::new();
                for &group_id in &m_base.egg_groups {
                    for nature in &recommended {
                        if missing
                            .get(&(group_id as u32))
                            .is_some_and(|names| names.contains(nature))
                        {
                            hit_slots.push(format!("{group_id}:{nature}"));
                        }
                    }
                }
                let id = serde_json::json!(["stud", &account, &m.key, &f.key]).to_string();
                let plan = ShinyPlan {
                    id,
                    group,
                    account: account.to_owned(),
                    mother: mother.clone(),
                    mother_key: m.key.clone(),
                    stud: stud.clone(),
                    stud_key: f.key.clone(),
                    mother_base: m_base.clone(),
                    stud_base: f_base.clone(),
                    stud_priority: Some(ranks.get(&lineage).copied().unwrap_or(NO_PRIORITY_RANK)),
                    alternatives: Vec::new(),
                    main_nature: main_nature.clone(),
                    recommended,
                    main_hit,
                    shiny_rate,
                    overall,
                    evaluation,
                };
                let candidate = StudCandidate {
                    plan,
                    slots: hit_slots,
                    quality,
                };
                match by_nature.iter().position(|(key, _)| key == &nature_key) {
                    Some(pos) => by_nature[pos].1 = candidate,
                    None => by_nature.push((nature_key, candidate)),
                }
            }
            match by_lineage.iter().position(|(key, _)| key == &lineage) {
                Some(pos) => by_lineage[pos]
                    .1
                    .extend(by_nature.into_iter().map(|(_, item)| item)),
                None => {
                    if !by_nature.is_empty() {
                        by_lineage.push((
                            lineage,
                            by_nature.into_iter().map(|(_, item)| item).collect(),
                        ));
                    }
                }
            }
        }
        let mut used: HashSet<String> = HashSet::new();
        for (_, choices) in &by_lineage {
            let mut served: HashSet<String> = HashSet::new();
            loop {
                let mut best: Option<&StudCandidate> = None;
                let mut gain = 0usize;
                for choice in choices {
                    if used.contains(&choice.plan.mother_key) {
                        continue;
                    }
                    let count = choice
                        .slots
                        .iter()
                        .filter(|slot| !served.contains(*slot))
                        .count();
                    if count > gain
                        || (count == gain
                            && best.is_some_and(|current| {
                                compare_candidates(choice, current) == Ordering::Less
                            }))
                    {
                        best = Some(choice);
                        gain = count;
                    }
                }
                let Some(best) = best else {
                    break;
                };
                used.insert(best.plan.mother_key.clone());
                for slot in &best.slots {
                    served.insert(slot.clone());
                }
                selected.push(best.plan.clone());
            }
        }
    }
    selected.sort_by(|a, b| {
        a.stud_priority
            .unwrap_or(NO_PRIORITY_RANK)
            .cmp(&b.stud_priority.unwrap_or(NO_PRIORITY_RANK))
            .then_with(|| b.overall.partial_cmp(&a.overall).unwrap_or(Ordering::Equal))
    });
    selected
}

/// 用「换一只」后的新种公重算一张方案（保持母本 / 主性格 / 候选池）。
pub fn with_plan_stud(
    plan: &ShinyPlan,
    stud: &OwnedPet,
    stud_key: Option<&str>,
    scope: Option<&ShinyTargetScope>,
    stud_base: Option<&Species>,
) -> ShinyPlan {
    let main_hit = main_nature_chance(&plan.mother.nature, &stud.nature, &plan.main_nature);
    let mother_capable = is_shiny_capable_species(&plan.mother_base);
    let mother_shiny = plan.mother.is_shiny && mother_capable;
    let stud_shiny = stud.is_shiny
        && match stud_base {
            Some(base) => is_shiny_capable_species(base),
            None => true,
        };
    let group = if !mother_capable {
        ShinyPairGroup::Form
    } else if mother_shiny && stud_shiny {
        ShinyPairGroup::Double
    } else if mother_shiny || stud_shiny {
        ShinyPairGroup::Single
    } else {
        ShinyPairGroup::Form
    };
    let shiny_rate = shiny_group_rate(group);
    ShinyPlan {
        stud: stud.clone(),
        stud_key: stud_key
            .map(str::to_string)
            .unwrap_or_else(|| format!("swap:{}", pet_identity(stud, 0))),
        group,
        main_hit,
        shiny_rate,
        overall: overall_of(shiny_rate, main_hit),
        evaluation: evaluate_shiny_pair(&plan.mother, stud, scope),
        ..plan.clone()
    }
}

/// 「听天由命」兜底线：普通异色路线一条都没算出来时，为可异色形态、可繁育的母本
/// 找同账号、共享蛋组的可繁育公本生成兜底方案。
pub fn build_shiny_fallback_plans<N>(
    species_list: &[Species],
    owned: &[OwnedPet],
    natures_of: N,
) -> Vec<ShinyPlan>
where
    N: Fn(u32) -> Vec<String>,
{
    let by_id = species_map(species_list);
    let breedable_mother = |base: &Option<Species>| -> bool {
        base.as_ref().is_some_and(|entry| {
            is_shiny_capable_species(entry)
                && entry
                    .egg_groups
                    .iter()
                    .any(|&group| is_breedable_group(group))
        })
    };
    let breedable_stud = |base: &Option<Species>| -> bool {
        base.as_ref().is_some_and(|entry| {
            entry
                .egg_groups
                .iter()
                .any(|&group| is_breedable_group(group))
        })
    };
    let mut plans: Vec<ShinyPlan> = Vec::new();
    for (account, local) in pets_by_account(owned) {
        let account_pets: Vec<(AccountPet, Option<Species>)> = local
            .into_iter()
            .enumerate()
            .map(|(index, pet)| {
                (
                    AccountPet {
                        pet,
                        key: pet_identity(pet, index),
                    },
                    by_id.get(&pet.game_id).cloned(),
                )
            })
            .collect();
        let males: Vec<usize> = account_pets
            .iter()
            .enumerate()
            .filter(|(_, (item, base))| item.pet.gender == PetGender::Male && breedable_stud(base))
            .map(|(index, _)| index)
            .collect();
        for (mother_item, m_base_opt) in &account_pets {
            if mother_item.pet.gender != PetGender::Female {
                continue;
            }
            if !breedable_mother(m_base_opt) {
                continue;
            }
            let Some(m_base) = m_base_opt.as_ref() else {
                continue;
            };
            let egg_id = m_base.egg_game_id.unwrap_or(m_base.game_id);
            let recommended: Vec<String> = natures_of(egg_id);
            let main_nature = recommended.first().cloned().unwrap_or_default();
            let candidates: Vec<usize> = males
                .iter()
                .copied()
                .filter(|&mi| match account_pets[mi].1.as_ref() {
                    Some(s_base) => common_egg_groups(m_base, s_base),
                    None => false,
                })
                .collect();
            let Some(&stud_idx) = candidates.first() else {
                continue;
            };
            let (stud_item, stud_base_opt) = &account_pets[stud_idx];
            let Some(s_base) = stud_base_opt.as_ref() else {
                continue;
            };
            let mother_shiny = is_true_shiny_pet(mother_item.pet, &by_id);
            let stud_shiny = is_true_shiny_pet(stud_item.pet, &by_id);
            let group = if mother_shiny && stud_shiny {
                ShinyPairGroup::Double
            } else if mother_shiny || stud_shiny {
                ShinyPairGroup::Single
            } else {
                ShinyPairGroup::Form
            };
            let main_hit =
                main_nature_chance(&mother_item.pet.nature, &stud_item.pet.nature, &main_nature);
            let shiny_rate = shiny_group_rate(group);
            plans.push(ShinyPlan {
                id: format!("fallback:{}:{}", mother_item.key, stud_item.key),
                group,
                account: account.to_owned(),
                mother: mother_item.pet.clone(),
                mother_key: mother_item.key.clone(),
                stud: stud_item.pet.clone(),
                stud_key: stud_item.key.clone(),
                mother_base: m_base.clone(),
                stud_base: s_base.clone(),
                stud_priority: None,
                alternatives: Vec::new(),
                main_nature: main_nature.clone(),
                recommended,
                main_hit,
                shiny_rate,
                overall: overall_of(shiny_rate, main_hit),
                evaluation: evaluate_shiny_pair(mother_item.pet, stud_item.pet, None),
            });
        }
    }
    sort_plans(&mut plans);
    plans
}

/// 形态准入：只要求母本物种登记了可异色形态（种公不要求有异色形态）。
pub fn is_shiny_plan_admitted(plan: &ShinyPlan) -> bool {
    is_shiny_capable_species(&plan.mother_base)
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ShinyPlanVisibility {
    pub focus: ShinyPanelFocus,
    /// 当前账号 + 当前 mode 下异色母本图鉴已达标的异色形态链 `lineageKey` 集合。
    pub qualified_lineages: Option<HashSet<String>>,
}

impl Default for ShinyPanelFocus {
    fn default() -> Self {
        ShinyPanelFocus::All
    }
}

/// 单张方案（含 fallback）在看板当前 focus 下是否可见。
pub fn shiny_plan_visible(plan: &ShinyPlan, options: &ShinyPlanVisibility) -> bool {
    shiny_plan_fields_visible(&plan.mother_base, plan.evaluation.state, options)
}

/// The bridge need not copy whole pets or alternates to filter a list of plans.
pub fn shiny_plan_fields_visible(
    mother_base: &Species,
    state: ShinyPairState,
    options: &ShinyPlanVisibility,
) -> bool {
    if !is_shiny_capable_species(mother_base) {
        return false;
    }
    match options.focus {
        ShinyPanelFocus::Studs => state != ShinyPairState::Gap,
        ShinyPanelFocus::Mothers => match &options.qualified_lineages {
            None => state != ShinyPairState::Done,
            Some(lineages) => {
                let lineage_key = shiny_lineage_key(Some(mother_base));
                if lineage_key.is_some_and(|key| lineages.contains(&key)) {
                    return false;
                }
                true
            }
        },
        ShinyPanelFocus::All => true,
    }
}

/// 看板 focus 过滤的统一入口。
pub fn shiny_plans_for_view(plans: &[ShinyPlan], options: &ShinyPlanVisibility) -> Vec<ShinyPlan> {
    plans
        .iter()
        .filter(|plan| shiny_plan_visible(plan, options))
        .cloned()
        .collect()
}

/// 异色母本形态链分组结果（`qualifiedLineages` 供看板真实缺口判定）。
#[derive(Debug, Clone, PartialEq)]
pub struct ShinyMotherLineageAnalysis {
    pub groups: Vec<MotherGroup>,
    pub qualified_lineages: HashSet<String>,
    /// Preserve JS Set insertion order independently of the final group sort.
    pub lineage_order: Vec<String>,
}

struct LineageSlot {
    lineage_key: String,
    group: MotherGroup,
    best_class: Option<MotherClass>,
    has_mother: bool,
}

/// 异色母本清单：按「异色形态链」（同一颗蛋 + 同一条进化链）分组；只有真异色个体计入成员。
pub fn analyze_shiny_mother_lineages<F>(
    species_list: &[Species],
    owned: &[OwnedPet],
    mode: TargetMode,
    criteria: Option<&MotherCriteria>,
    natures_of: Option<F>,
) -> ShinyMotherLineageAnalysis
where
    F: Fn(u32) -> Vec<String>,
{
    analyze_shiny_mother_lineages_ordered(species_list, owned, mode, criteria, natures_of, &str::cmp)
}

pub fn analyze_shiny_mother_lineages_ordered<F>(
    species_list: &[Species],
    owned: &[OwnedPet],
    mode: TargetMode,
    criteria: Option<&MotherCriteria>,
    natures_of: Option<F>,
    compare: &dyn Fn(&str, &str) -> Ordering,
) -> ShinyMotherLineageAnalysis
where
    F: Fn(u32) -> Vec<String>,
{
    let by_id = species_map(species_list);
    let mut lineage_list: Vec<(String, u32, Vec<Species>)> = Vec::new();
    let mut lineage_pos: HashMap<String, usize> = HashMap::new();
    for entry in species_list {
        if entry.egg_game_id.is_none() || !is_shiny_capable_species(entry) {
            continue;
        }
        if !entry
            .egg_groups
            .iter()
            .any(|&group| is_breedable_group(group))
        {
            continue;
        }
        let Some(lineage_key) = shiny_lineage_key(Some(entry)) else {
            continue;
        };
        let pos = match lineage_pos.get(&lineage_key) {
            Some(&pos) => pos,
            None => {
                let pos = lineage_list.len();
                lineage_pos.insert(lineage_key.clone(), pos);
                lineage_list.push((
                    lineage_key.clone(),
                    entry.egg_game_id.unwrap_or_default(),
                    Vec::new(),
                ));
                pos
            }
        };
        lineage_list[pos].2.push(entry.clone());
    }
    let mut ordered: Vec<(String, u32, Vec<Species>, u8)> = lineage_list
        .into_iter()
        .map(|(lineage_key, egg_game_id, entries)| {
            let has_base = entries.iter().any(|entry| entry.game_id == egg_game_id);
            let order = if has_base { 0u8 } else { 1u8 };
            (lineage_key, egg_game_id, entries, order)
        })
        .collect();
    ordered.sort_by(|a, b| {
        a.3.cmp(&b.3)
            .then_with(|| a.1.cmp(&b.1))
            .then_with(|| compare(&a.0, &b.0))
    });
    let mut used_chain_keys: HashSet<String> = HashSet::new();
    let mut slots: Vec<LineageSlot> = Vec::new();
    let mut slot_pos: HashMap<String, usize> = HashMap::new();
    for (lineage_key, egg_game_id, entries, _) in ordered {
        let rep = rep_of(&entries, egg_game_id);
        let egg_len = egg_game_id.to_string().len();
        let suffix = lineage_key.get(egg_len + 1..).unwrap_or("").to_string();
        let plain = format!("egg:{egg_game_id}");
        let chain_key = if !used_chain_keys.contains(&plain) {
            plain.clone()
        } else {
            format!("{plain}#{suffix}")
        };
        used_chain_keys.insert(chain_key.clone());
        let mut egg_groups: Vec<i32> = rep
            .egg_groups
            .iter()
            .copied()
            .filter(|&group| is_breedable_group(group))
            .collect();
        egg_groups.sort_unstable();
        let group = MotherGroup {
            chain_key,
            egg_game_id,
            form_game_id: Some(rep.game_id),
            collected: false,
            quality: false,
            mother_class: None,
            form_label: species_display_name(Some(&rep), ""),
            number: rep.number.clone(),
            egg_groups,
            member_indexes: Vec::new(),
        };
        slot_pos.insert(lineage_key.clone(), slots.len());
        slots.push(LineageSlot {
            lineage_key,
            group,
            best_class: None,
            has_mother: false,
        });
    }
    for (index, pet) in owned.iter().enumerate() {
        let Some(entry) = by_id.get(&pet.game_id) else {
            continue;
        };
        if entry.egg_game_id.is_none() || !is_shiny_capable_species(entry) {
            continue;
        }
        let lineage_key = shiny_lineage_key(Some(entry));
        let Some(slot_index) = lineage_key
            .as_ref()
            .and_then(|key| slot_pos.get(key).copied())
        else {
            continue;
        };
        if !is_true_shiny_pet(pet, &by_id) {
            continue;
        }
        let slot = &mut slots[slot_index];
        slot.group.member_indexes.push(index);
        let mother_class = classify_mother(pet, mode);
        if let Some(mother_class) = mother_class {
            slot.has_mother = true;
            slot.best_class = better_mother_class(slot.best_class, Some(mother_class));
        }
    }
    let mut result: Vec<MotherGroup> = Vec::new();
    let mut qualified_lineages: HashSet<String> = HashSet::new();
    let mut lineage_order = Vec::with_capacity(slots.len());
    for slot in slots {
        let quality = is_pet_grade(slot.best_class);
        let qualified = match criteria {
            Some(criteria) => {
                is_chain_collected(&slot.group, owned, criteria, natures_of.as_ref(), true)
            }
            None => quality,
        };
        if qualified {
            qualified_lineages.insert(slot.lineage_key.clone());
        }
        lineage_order.push(slot.lineage_key);
        result.push(MotherGroup {
            collected: slot.has_mother,
            quality,
            mother_class: slot.best_class,
            ..slot.group
        });
    }
    result.sort_by(|a, b| {
        let rank_of = |group: &MotherGroup| -> usize {
            match group.mother_class {
                None => 99,
                Some(class) => MOTHER_CLASS_ORDER
                    .iter()
                    .position(|&item| item == class)
                    .unwrap_or(99),
            }
        };
        rank_of(a)
            .cmp(&rank_of(b))
            .then_with(|| {
                js_number_order(js_trimmed_number(&a.number), js_trimmed_number(&b.number))
            })
            .then_with(|| compare(&a.chain_key, &b.chain_key))
    });
    ShinyMotherLineageAnalysis {
        groups: result,
        qualified_lineages,
        lineage_order,
    }
}

pub fn build_shiny_mother_groups(
    species_list: &[Species],
    owned: &[OwnedPet],
    mode: TargetMode,
) -> Vec<MotherGroup> {
    analyze_shiny_mother_lineages::<fn(u32) -> Vec<String>>(species_list, owned, mode, None, None)
        .groups
}

/// 异色母本图鉴已达标（`quality === true`）的异色形态链 `lineageKey` 集合。
pub fn shiny_qualified_mother_lineages<F>(
    species_list: &[Species],
    owned: &[OwnedPet],
    mode: TargetMode,
    criteria: Option<&MotherCriteria>,
    natures_of: Option<F>,
) -> HashSet<String>
where
    F: Fn(u32) -> Vec<String>,
{
    analyze_shiny_mother_lineages(species_list, owned, mode, criteria, natures_of)
        .qualified_lineages
}

/// 种公矩阵单格（行蛋组 × 列性格类）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShinyStudCell {
    pub group_id: u32,
    pub col_key: String,
    pub pets: Vec<OwnedPet>,
}

/// 每格本号真异色公本：行蛋组（2~15）× 所属蛋组列表。
pub fn shiny_males_by_egg_group(
    species_list: &[Species],
    owned: &[OwnedPet],
) -> BTreeMap<u32, Vec<OwnedPet>> {
    shiny_male_indices_by_egg_group(species_list, owned)
        .into_iter().map(|(id, indices)| (id,indices.into_iter().map(|i|owned[i].clone()).collect())).collect()
}

/// Keep first-hit group order and original pet references across the JSON boundary.
pub fn shiny_male_indices_by_egg_group(species_list: &[Species], owned: &[OwnedPet]) -> Vec<(u32, Vec<usize>)> {
    let by_id = species_map(species_list);
    let mut result: Vec<(u32, Vec<usize>)> = Vec::new();
    for (index, pet) in owned.iter().enumerate() {
        if pet.gender != PetGender::Male || !is_true_shiny_pet(pet, &by_id) {
            continue;
        }
        let Some(entry) = by_id.get(&pet.game_id) else {
            continue;
        };
        for &group_id in &entry.egg_groups {
            if !(2..=15).contains(&group_id) {
                continue;
            }
            let id = group_id as u32;
            if let Some((_, indices)) = result.iter_mut().find(|(group, _)| *group == id) {
                indices.push(index);
            } else {
                result.push((id, vec![index]));
            }
        }
    }
    result
}

/// 看板「异色全收集 / 异色种公全收集」两个数字：只统计异色个体。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShinyCollectionProgress {
    pub stud_passed_groups: usize,
    pub stud_group_count: usize,
    pub mother_collected: usize,
    pub mother_total: usize,
}

/// `computeShinyCollectionProgress` 的输入投影。
pub struct ShinyCollectionProgressInput<'a, N> {
    pub owned: &'a [OwnedPet],
    pub species: &'a [Species],
    pub egg_group_names: &'a HashMap<u32, String>,
    pub slots: &'a [CoverageSlot],
    pub mode: TargetMode,
    pub mother_criteria: &'a MotherCriteria,
    pub mother_total: Option<usize>,
    pub natures_of: N,
}

pub fn compute_shiny_collection_progress<N>(
    input: &ShinyCollectionProgressInput<'_, N>,
) -> ShinyCollectionProgress
where
    N: Fn(u32) -> Vec<String>,
{
    compute_shiny_collection_progress_ordered(input, &str::cmp)
}

pub fn compute_shiny_collection_progress_ordered<N>(
    input: &ShinyCollectionProgressInput<'_, N>,
    compare: &dyn Fn(&str, &str) -> Ordering,
) -> ShinyCollectionProgress
where
    N: Fn(u32) -> Vec<String>,
{
    let species_list: Vec<Species> = input.species.to_vec();
    let by_id = species_map(&species_list);
    let shiny_owned: Vec<OwnedPet> = input
        .owned
        .iter()
        .filter(|pet| is_true_shiny_pet(pet, &by_id))
        .cloned()
        .collect();
    let stud = compute_stud_coverage(
        input.slots,
        &species_list,
        &shiny_owned,
        input.egg_group_names,
        input.mode,
    );
    let shiny_mother_groups = analyze_shiny_mother_lineages_ordered::<fn(u32) -> Vec<String>>(
        &species_list, &shiny_owned, input.mode, None, None, compare,
    ).groups;
    let mother_collected = count_qualified_mother_chains(
        &shiny_mother_groups,
        &shiny_owned,
        input.mother_criteria,
        Some(&input.natures_of),
        true,
    );
    ShinyCollectionProgress {
        stud_passed_groups: stud.passed_groups,
        stud_group_count: stud.group_count,
        mother_collected,
        mother_total: input.mother_total.unwrap_or(shiny_mother_groups.len()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::PetGrade;
    use serde_json::{json, Value};

    fn sp(v: Value) -> Species {
        serde_json::from_value(v).unwrap()
    }
    fn pet(v: Value) -> OwnedPet {
        serde_json::from_value(v).unwrap()
    }
    fn base_sp(id: u32, name: &str, groups: &[i32], has_shiny: bool) -> Species {
        sp(json!({
            "key": id.to_string(), "gameId": id, "name": name, "number": format!("{id:03}"),
            "eggGroups": groups, "eggGameId": id, "hasShiny": has_shiny
        }))
    }
    fn simple_pet(
        id: u32,
        gender: &str,
        shiny: bool,
        voice: f64,
        weight: Option<f64>,
        nature: &str,
    ) -> OwnedPet {
        pet(json!({
            "gameId": id, "name": format!("p{id}"), "gender": gender, "nature": nature,
            "voiceDb": voice, "weightPercent": weight, "medalBody": "", "isShiny": shiny, "account": "A"
        }))
    }
    fn species_three() -> Vec<Species> {
        vec![
            base_sp(1, "甲", &[2, 13], true),
            base_sp(2, "乙", &[2, 4], true),
            base_sp(3, "丙", &[13, 4], true),
        ]
    }
    fn natures() -> Vec<String> {
        vec!["固执".to_string(), "开朗".to_string()]
    }

    #[test]
    fn probability_and_nature_chance() {
        assert_eq!(main_nature_chance("固执", "固执", "固执"), 60.0);
        assert_eq!(main_nature_chance("固执", "开朗", "固执"), 30.0);
        assert_eq!(main_nature_chance("开朗", "开朗", "胆小"), 0.0);
        assert_eq!(main_nature_chance("固执", "固执", ""), 0.0);
        assert_eq!(shiny_group_rate(ShinyPairGroup::Double), 1.44);
        assert_eq!(shiny_group_rate(ShinyPairGroup::Single), 0.72);
        assert!((shiny_group_rate(ShinyPairGroup::Form) - 0.05).abs() < 1e-9);
        let all = all_shiny_natures();
        assert!(all.contains(&"固执"));
        assert!(all.iter().all(|n| !n.is_empty()));
        assert!(shiny_nature_type_of("固执").is_some());
        assert!(shiny_nature_type_of("不存在").is_none());
    }

    #[test]
    fn build_plans_double_probability() {
        let species = species_three();
        let owned = vec![
            simple_pet(1, "母", true, 92.0, Some(96.0), "固执"),
            simple_pet(2, "公", true, 100.0, Some(100.0), "固执"),
            simple_pet(3, "公", false, 96.0, Some(98.0), "固执"),
        ];
        let plans = build_shiny_plans(&species, &owned, |_| natures(), None);
        assert_eq!(plans.len(), 1);
        let plan = &plans[0];
        assert_eq!(plan.group, ShinyPairGroup::Double);
        assert_eq!(plan.shiny_rate, 1.44);
        assert_eq!(plan.main_hit, 60.0);
        assert_eq!(plan.overall, 0.864);
        assert_eq!(plan.evaluation.state, ShinyPairState::Double);
        assert_eq!(plan.mother.game_id, 1);
        assert_eq!(plan.stud.game_id, 2);
    }

    #[test]
    fn build_targets_status_done_todo_missing() {
        let species = vec![
            base_sp(1, "甲", &[2], true),
            base_sp(2, "乙", &[2], true),
            base_sp(3, "丙", &[2], true),
        ];
        let owned = vec![
            simple_pet(1, "母", true, 100.0, Some(100.0), "固执"),
            simple_pet(2, "母", true, 100.0, Some(100.0), "开朗"),
        ];
        let targets = build_shiny_targets(&species, &owned, |_| vec!["固执".to_string()]);
        let status = |egg: u32| {
            targets
                .iter()
                .find(|t| t.egg_game_id == egg)
                .map(|t| t.status)
        };
        assert_eq!(status(1), Some(ShinyTargetStatus::Done));
        assert_eq!(status(2), Some(ShinyTargetStatus::Todo));
        assert_eq!(status(3), Some(ShinyTargetStatus::Missing));
        let t1 = targets.iter().find(|t| t.egg_game_id == 1).unwrap();
        assert_eq!(t1.recommended, vec!["固执".to_string()]);
        assert_eq!(t1.main_nature, "固执");
        assert_eq!(t1.shiny_count, 1);
        assert_eq!(t1.shiny_female, 1);
        assert_eq!(t1.shiny_male, 0);
    }

    #[test]
    fn evaluate_pairs_done_double_iter_gap() {
        let eval = |v: f64, w: Option<f64>| {
            let m = simple_pet(1, "母", true, v, w, "固执");
            let s = simple_pet(2, "公", true, v, w, "固执");
            evaluate_shiny_pair(&m, &s, None)
        };
        assert_eq!(eval(100.0, Some(100.0)).state, ShinyPairState::Done);
        let trunc = evaluate_shiny_pair(
            &simple_pet(1, "母", true, -99.0, Some(100.0), "固执"),
            &simple_pet(2, "公", true, -100.0, Some(100.0), "固执"),
            None,
        );
        assert_eq!(trunc.child_voice, -99.0);
        let mixed = evaluate_shiny_pair(
            &simple_pet(1, "母", true, 100.0, Some(100.0), "固执"),
            &simple_pet(2, "公", true, -100.0, Some(0.0), "固执"),
            None,
        );
        assert_ne!(mixed.state, ShinyPairState::Done);
        assert_eq!(eval(96.0, Some(99.0)).state, ShinyPairState::Double);
        let iter = evaluate_shiny_pair(
            &simple_pet(1, "母", true, 80.0, Some(99.0), "固执"),
            &simple_pet(2, "公", true, 100.0, Some(100.0), "固执"),
            None,
        );
        assert_eq!(iter.state, ShinyPairState::Iter);
        let gens = iter.gens.expect("iter 应给出代数估算");
        assert!(gens > 0 && gens <= 8, "gens={gens}");
        let gap = evaluate_shiny_pair(
            &simple_pet(1, "母", true, 80.0, Some(99.0), "固执"),
            &simple_pet(2, "公", true, 100.0, Some(97.0), "固执"),
            None,
        );
        assert_eq!(gap.state, ShinyPairState::Gap);
    }

    #[test]
    fn stud_matrix_and_swap_stud() {
        let species = species_three();
        let mother = pet(json!({
            "gameId": 1, "name": "p1", "gender": "母", "nature": "固执", "voiceDb": 92,
            "weightPercent": 96, "medalBody": "", "isShiny": true, "account": "A", "captureId": "m1"
        }));
        let shiny_stud = pet(json!({
            "gameId": 2, "name": "p2", "gender": "公", "nature": "开朗", "voiceDb": 100,
            "weightPercent": 100, "medalBody": "", "isShiny": true, "account": "A", "captureId": "s1"
        }));
        let plain_stud = pet(json!({
            "gameId": 3, "name": "p3", "gender": "公", "nature": "开朗", "voiceDb": 100,
            "weightPercent": 100, "medalBody": "", "isShiny": false, "account": "A", "captureId": "s2"
        }));
        let owned = vec![mother.clone(), shiny_stud.clone(), plain_stud.clone()];
        let plans = build_shiny_plans(&species, &owned, |_| natures(), None);
        assert_eq!(plans.len(), 1);
        assert_eq!(plans[0].stud_key, "s1");
        let swapped = with_plan_stud(&plans[0], &plain_stud, Some("s2"), None, None);
        assert_eq!(swapped.group, ShinyPairGroup::Single);
        assert_eq!(swapped.shiny_rate, 0.72);
        assert_eq!(swapped.stud_key, "s2");
        assert_eq!(swapped.main_hit, 30.0);
        let males = shiny_males_by_egg_group(&species, &owned);
        assert_eq!(males.get(&2).map(Vec::len), Some(1));
        assert_eq!(males.get(&4).map(Vec::len), Some(1));
        assert_eq!(males.get(&13), None);
        assert_eq!(males[&2][0].capture_id.as_deref(), Some("s1"));
    }

    #[test]
    fn focus_filters_and_gap_after_scope() {
        let species = species_three();
        let owned = vec![
            simple_pet(1, "母", true, 100.0, Some(100.0), "固执"),
            simple_pet(2, "母", true, 92.0, Some(80.0), "固执"),
            simple_pet(3, "公", true, 100.0, Some(100.0), "固执"),
        ];
        let plans = build_shiny_plans(&species, &owned, |_| natures(), None);
        let mut states: Vec<String> = plans
            .iter()
            .map(|p| {
                serde_json::to_value(p.evaluation.state)
                    .unwrap()
                    .as_str()
                    .unwrap()
                    .to_string()
            })
            .collect();
        states.sort();
        assert_eq!(states, vec!["done".to_string(), "iter".to_string()]);
        assert_eq!(
            shiny_plans_for_focus(&plans, ShinyPanelFocus::Studs).len(),
            2
        );
        assert_eq!(shiny_plans_for_focus(&plans, ShinyPanelFocus::All).len(), 2);
        let mothers = shiny_plans_for_focus(&plans, ShinyPanelFocus::Mothers);
        assert_eq!(mothers.len(), 1);
        assert_eq!(mothers[0].evaluation.state, ShinyPairState::Iter);
        let done_plan = plans
            .iter()
            .find(|p| p.evaluation.state == ShinyPairState::Done)
            .unwrap();
        let scope = ShinyTargetScope {
            mode: TargetMode::Medal,
            grade: TargetGrade::Grade(PetGrade::XiaoWan),
        };
        let gap_plan = with_plan_stud(
            done_plan,
            &simple_pet(3, "公", true, 100.0, Some(10.0), "固执"),
            Some("s-gap"),
            Some(&scope),
            None,
        );
        assert_eq!(gap_plan.evaluation.state, ShinyPairState::Gap);
        assert!(
            shiny_plans_for_focus(std::slice::from_ref(&gap_plan), ShinyPanelFocus::Studs)
                .is_empty()
        );
        assert_eq!(
            shiny_plans_for_focus(std::slice::from_ref(&gap_plan), ShinyPanelFocus::Mothers).len(),
            1
        );
        assert_eq!(
            shiny_plans_for_focus(std::slice::from_ref(&gap_plan), ShinyPanelFocus::All).len(),
            1
        );
    }

    #[test]
    fn target_registry_only_has_shiny_and_form_probability() {
        let species = vec![
            base_sp(1, "甲", &[2], true),
            base_sp(2, "乙", &[2], false),
            base_sp(3, "丙", &[2], false),
        ];
        let targets = build_shiny_targets(
            &species,
            &[simple_pet(2, "母", true, 100.0, Some(100.0), "固执")],
            |_| vec!["固执".to_string()],
        );
        assert_eq!(
            targets.iter().map(|t| t.egg_game_id).collect::<Vec<_>>(),
            vec![1]
        );
        let plans = build_shiny_plans(
            &species,
            &[
                simple_pet(1, "母", false, 99.0, Some(99.0), "固执"),
                simple_pet(3, "公", false, 99.0, Some(99.0), "固执"),
            ],
            |_| natures(),
            None,
        );
        assert_eq!(plans.len(), 1);
        assert_eq!(plans[0].mother.game_id, 1);
        assert_eq!(plans[0].stud.game_id, 3);
        assert_eq!(plans[0].group, ShinyPairGroup::Form);
        assert!((plans[0].shiny_rate - 0.05).abs() < 1e-9);
    }

    fn sample_plan(mother_has_shiny: bool, state: &str) -> ShinyPlan {
        let mut mother_base = base_sp(1, "甲", &[2], mother_has_shiny);
        mother_base.has_shiny = Some(mother_has_shiny);
        let stud_base = base_sp(2, "乙", &[2], true);
        let mother = simple_pet(1, "母", true, 96.0, Some(98.0), "固执");
        let stud = simple_pet(2, "公", true, 100.0, Some(100.0), "固执");
        let value = json!({
            "id": "p1", "group": "single", "account": "A",
            "mother": mother, "motherKey": "mk", "stud": stud, "studKey": "sk",
            "motherBase": mother_base, "studBase": stud_base, "alternatives": [],
            "mainNature": "固执", "recommended": ["固执"], "mainHit": 60.0, "shinyRate": 0.72, "overall": 0.432,
            "evaluation": { "state": state, "gens": null, "childVoice": 98.0, "childWeight": 99.0 }
        });
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn plan_visibility_admission_focus_and_qualified_lineages() {
        let visible =
            |plan: &ShinyPlan, focus: ShinyPanelFocus, qualified: Option<&HashSet<String>>| {
                shiny_plan_visible(
                    plan,
                    &ShinyPlanVisibility {
                        focus,
                        qualified_lineages: qualified.cloned(),
                    },
                )
            };
        let done = sample_plan(true, "done");
        let double = sample_plan(true, "double");
        let gap = sample_plan(true, "gap");
        let no_form = sample_plan(false, "double");
        assert!(!is_shiny_plan_admitted(&no_form));
        for focus in [
            ShinyPanelFocus::All,
            ShinyPanelFocus::Studs,
            ShinyPanelFocus::Mothers,
        ] {
            assert!(
                !visible(&no_form, focus, None),
                "无形态母本任何 focus 都不出卡: {focus:?}"
            );
        }
        assert!(is_shiny_plan_admitted(&done));
        assert!(visible(&done, ShinyPanelFocus::All, None));
        // studs 只过滤 gap：done / double / iter 都保留
        assert!(visible(&done, ShinyPanelFocus::Studs, None));
        assert!(!visible(&gap, ShinyPanelFocus::Studs, None));
        assert!(visible(&double, ShinyPanelFocus::Studs, None));
        // mothers：未选 mode（未提供 qualifiedLineages）时 done 不算缺口
        assert!(!visible(&done, ShinyPanelFocus::Mothers, None));
        assert!(visible(&double, ShinyPanelFocus::Mothers, None));
        // mothers：选了 mode，只隐藏 quality 达标的形态链
        let mut qualified = HashSet::new();
        qualified.insert("1:1".to_string());
        assert!(!visible(
            &double,
            ShinyPanelFocus::Mothers,
            Some(&qualified)
        ));
        assert!(
            !visible(&done, ShinyPanelFocus::Mothers, Some(&qualified)),
            "已达标链即使 done 也隐藏"
        );
        let mut other = HashSet::new();
        other.insert("9:9".to_string());
        assert!(visible(&done, ShinyPanelFocus::Mothers, Some(&other)));
        // all 准入后全部保留
        assert!(visible(&gap, ShinyPanelFocus::All, None));
        let plans = vec![done.clone(), double.clone(), gap.clone(), no_form.clone()];
        let all = shiny_plans_for_view(
            &plans,
            &ShinyPlanVisibility {
                focus: ShinyPanelFocus::All,
                qualified_lineages: None,
            },
        );
        assert_eq!(all.len(), 3);
    }

    #[test]
    fn mother_lineages_split_forms_and_only_true_shiny_count() {
        let species = vec![
            sp(
                json!({ "key": "1", "gameId": 1, "name": "海盔虫", "number": "001", "eggGroups": [2, 13], "eggGameId": 1, "hasShiny": true }),
            ),
            sp(
                json!({ "key": "10", "gameId": 10, "name": "海盔虫·磨损", "number": "001", "eggGroups": [2, 13], "eggGameId": 1, "evolutionId": "10", "hasShiny": true }),
            ),
            sp(
                json!({ "key": "11", "gameId": 11, "name": "海盔虫·另一", "number": "001", "eggGroups": [2, 13], "eggGameId": 1, "evolutionId": "11", "hasShiny": true }),
            ),
        ];
        let owned = vec![
            pet(
                json!({ "gameId": 10, "name": "a", "gender": "母", "nature": "固执", "voiceDb": 100, "weightPercent": 100, "medalBody": "大块头", "isShiny": true, "account": "A" }),
            ),
            pet(
                json!({ "gameId": 1, "name": "b", "gender": "母", "nature": "固执", "voiceDb": 100, "weightPercent": 100, "medalBody": "大块头", "isShiny": false, "account": "A" }),
            ),
        ];
        let groups = build_shiny_mother_groups(&species, &owned, TargetMode::Perfect);
        assert_eq!(groups.len(), 3);
        let keys: Vec<&str> = groups.iter().map(|g| g.chain_key.as_str()).collect();
        assert!(keys.contains(&"egg:1"));
        assert!(keys.contains(&"egg:1#10"));
        assert!(keys.contains(&"egg:1#11"));
        let g10 = groups.iter().find(|g| g.chain_key == "egg:1#10").unwrap();
        assert!(g10.collected);
        assert!(g10.quality);
        let g11 = groups.iter().find(|g| g.chain_key == "egg:1#11").unwrap();
        assert!(!g11.collected);
        assert!(!g11.quality);
        let g1 = groups.iter().find(|g| g.chain_key == "egg:1").unwrap();
        assert!(!g1.collected, "普通未异色个体不计入异色母本");
        // 达标（quality）的形态链排在前
        assert_eq!(groups[0].chain_key, "egg:1#10");
        let males = shiny_males_by_egg_group(&species, &owned);
        assert!(males.is_empty(), "母本不计入种公矩阵");
        let analysis = analyze_shiny_mother_lineages::<fn(u32) -> Vec<String>>(
            &species,
            &owned,
            TargetMode::Perfect,
            None,
            None,
        );
        assert_eq!(analysis.qualified_lineages.len(), 1);
        assert!(analysis.qualified_lineages.contains("1:10"));
    }

    #[test]
    fn fallback_plans_use_breedable_groups_and_real_shiny_flags() {
        let species = species_three();
        let owned = vec![
            simple_pet(1, "母", false, 96.0, Some(98.0), "固执"),
            simple_pet(2, "公", false, 100.0, Some(100.0), "开朗"),
            simple_pet(3, "公", true, 100.0, Some(100.0), "固执"),
        ];
        let plans = build_shiny_fallback_plans(&species, &owned, |_| natures());
        assert_eq!(plans.len(), 1);
        let plan = &plans[0];
        assert_eq!(plan.group, ShinyPairGroup::Form);
        assert_eq!(plan.shiny_rate, 0.05);
        assert_eq!(plan.mother.game_id, 1);
        assert_eq!(plan.stud.game_id, 2);
        assert_eq!(plan.main_nature, "固执");
        assert!(plan.id.starts_with("fallback:"));
        assert!(plan.main_hit == 30.0 || plan.main_hit == 60.0 || plan.main_hit == 0.0);
    }

    #[test]
    fn collection_progress_counts_true_shiny_only() {
        let species = species_three();
        let names: HashMap<u32, String> = [(2, "巨灵组"), (4, "海洋组"), (13, "妖精组")]
            .into_iter()
            .map(|(k, v)| (k, v.to_string()))
            .collect();
        let slots = vec![CoverageSlot {
            group_id: 2,
            nature_id: 2,
            nature_name: "固执".to_string(),
            grade: TargetGrade::Grade(PetGrade::DaWan),
        }];
        let criteria = MotherCriteria {
            voices: vec![],
            bodies: vec![],
            grades: Some(vec![TargetGrade::Grade(PetGrade::DaWan)]),
            target_mode: Some(TargetMode::Perfect),
            recommended_natures: false,
        };
        let run = |owned: Vec<OwnedPet>| {
            let input = ShinyCollectionProgressInput {
                owned: &owned,
                species: &species,
                egg_group_names: &names,
                slots: &slots,
                mode: TargetMode::Perfect,
                mother_criteria: &criteria,
                mother_total: None,
                natures_of: |_: u32| natures(),
            };
            compute_shiny_collection_progress(&input)
        };
        let empty = run(vec![]);
        assert_eq!(
            (
                empty.stud_passed_groups,
                empty.stud_group_count,
                empty.mother_collected,
                empty.mother_total
            ),
            (0, 1, 0, 3)
        );
        let normal = run(vec![
            pet(
                json!({ "gameId": 2, "name": "m", "gender": "公", "nature": "固执", "voiceDb": 100, "weightPercent": 100, "medalBody": "大块头", "isShiny": false, "account": "A" }),
            ),
            pet(
                json!({ "gameId": 1, "name": "f", "gender": "母", "nature": "固执", "voiceDb": 100, "weightPercent": 100, "medalBody": "大块头", "isShiny": false, "account": "A" }),
            ),
        ]);
        assert_eq!(
            (
                normal.stud_passed_groups,
                normal.stud_group_count,
                normal.mother_collected,
                normal.mother_total
            ),
            (0, 1, 0, 3)
        );
        let shiny = run(vec![
            pet(
                json!({ "gameId": 2, "name": "m", "gender": "公", "nature": "固执", "voiceDb": 100, "weightPercent": 100, "medalBody": "大块头", "isShiny": true, "account": "A" }),
            ),
            pet(
                json!({ "gameId": 3, "name": "f", "gender": "母", "nature": "固执", "voiceDb": 100, "weightPercent": 100, "medalBody": "大块头", "isShiny": true, "account": "A" }),
            ),
        ]);
        assert_eq!((shiny.stud_passed_groups, shiny.stud_group_count), (1, 1));
        assert_eq!(shiny.mother_collected, 1);
        assert_eq!(shiny.mother_total, 3);
    }

    #[test]
    fn with_plan_stud_keeps_plan_stud_base() {
        // TS `withPlanStud` 返回 `{ ...plan, stud, studKey, group, mainHit, shinyRate, overall, evaluation }`：
        // 传入的 studBase 只参与 studShiny 能力判定，返回对象的 studBase 始终是 plan.studBase。
        let species = species_three();
        let mother = simple_pet(1, "母", true, 100.0, Some(100.0), "固执");
        let stud = simple_pet(2, "公", true, 100.0, Some(100.0), "固执");
        let owned = vec![mother, stud.clone()];
        let plans = build_shiny_plans(&species, &owned, |_| natures(), None);
        assert_eq!(plans.len(), 1);
        let plan = &plans[0];
        assert_eq!(plan.stud_base.game_id, 2);
        // 传入可异色的 studBase（丙 id 3）：只用于 studShiny → double；返回值 studBase 仍是 plan 的乙 id 2
        let passed = base_sp(3, "丙", &[13, 4], true);
        let swapped = with_plan_stud(plan, &stud, Some("s-x"), None, Some(&passed));
        assert_eq!(swapped.group, ShinyPairGroup::Double);
        assert_eq!(swapped.shiny_rate, 1.44);
        assert_eq!(swapped.stud_key, "s-x");
        assert_eq!(swapped.stud_base.game_id, 2);
        assert_eq!(swapped.stud_base.key, plan.stud_base.key);
        assert_eq!(swapped.stud_priority, plan.stud_priority);
        // 传入不可异色的 studBase：studShiny=false（母本异色）→ single/0.72；studBase 仍保留 plan 的
        let not_capable = base_sp(3, "丙", &[13, 4], false);
        let swapped2 = with_plan_stud(plan, &stud, None, None, Some(&not_capable));
        assert_eq!(swapped2.group, ShinyPairGroup::Single);
        assert_eq!(swapped2.shiny_rate, 0.72);
        assert_eq!(swapped2.stud_base.game_id, 2);
        assert_eq!(swapped2.stud_base.key, plan.stud_base.key);
        assert_eq!(swapped2.mother.capture_id, plan.mother.capture_id);
        assert_eq!(swapped2.mother_base.game_id, plan.mother_base.game_id);
        // 空路径（stud_base=None）不回归：新公本异色且形态未知按可异色 → double；studBase 仍不变
        let plain = simple_pet(3, "公", true, 100.0, Some(100.0), "固执");
        let swapped3 = with_plan_stud(plan, &plain, Some("s-plain"), None, None);
        assert_eq!(swapped3.group, ShinyPairGroup::Double);
        assert_eq!(swapped3.stud_key, "s-plain");
        assert_eq!(swapped3.stud_base.game_id, 2);
    }
}
