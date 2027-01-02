//! 精灵筛选、奖牌分级、母本按蛋分组与搜索索引（对应 `src/domain/petFilters.ts`）。
//!
//! 口径与 TypeScript 实现逐项对齐：
//! - 单牌：体型牌或声音牌任一即达标；双牌：|dB| ≥ 96 且体型达标；满分双牌：|dB| == 100 且体型达标；
//! - 合格体型用「孵蛋口径」`breeding_body_grade_of`：有奖牌按奖牌，无奖牌时身高 100% / 0% 即等效大/小；
//! - 异色只认「真异色」：首领形态不算，其他形态各自合法（`is_true_shiny_pet`）。

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fmt;

use serde::{Deserialize, Serialize};

use crate::bonuses::IndividualBonus;
use crate::eggs::is_breedable_group;
use crate::species::{species_display_name, Species};

// ───────────────────────────── 基础类型 ─────────────────────────────

/// 个体性别；「未知」不生成性别筛选标签，也不算母本。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub enum PetGender {
    #[serde(rename = "公", alias = "male", alias = "Male")]
    Male,
    #[serde(rename = "母", alias = "female", alias = "Female")]
    Female,
    #[default]
    #[serde(rename = "未知", alias = "unknown", alias = "Unknown")]
    Unknown,
}

impl PetGender {
    pub fn as_str(self) -> &'static str {
        match self {
            PetGender::Male => "公",
            PetGender::Female => "母",
            PetGender::Unknown => "未知",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RawFieldsBytes {
    /// 三维 protobuf 的 hex 字符串（原始字段号 14）。
    #[serde(rename = "14", skip_serializing_if = "Vec::is_empty")]
    pub field14: Vec<String>,
}

/// 清洗后的原始字段（只白名单保留 `bytes["14"]`）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RawFields {
    pub bytes: RawFieldsBytes,
}

/// 已拥有的精灵（领域内核关心的字段；其余抓包/备份字段不参与筛选）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct OwnedPet {
    pub game_id: u32,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub form: Option<String>,
    pub gender: PetGender,
    pub nature: String,
    pub voice_db: f64,
    /// `大块头` / `小不点` / 空串（体型奖牌，按体重判定）。
    pub medal_body: String,
    /// 体重百分位（0~100）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weight_percent: Option<f64>,
    /// 身高百分位（0~100）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height_percent: Option<f64>,
    pub is_shiny: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_colorful: Option<bool>,
    pub account: String,
    /// 抓包内的稳定个体 id；种公阵列的稳定键优先用它（没有时退回序号）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capture_id: Option<String>,
    /// 个体三维（配窝展示卡原样携带；老备份没有这一项）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub individual_bonuses: Option<Vec<IndividualBonus>>,
    /// 所在盒子（如「盒子01」）；缺省时位置显示为「位置未知」。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub box_group: Option<String>,
    /// 盒子序号（异色方案稳定键 `petIdentity` 使用；缺省时不写该键）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub box_number: Option<i64>,
    /// 盒子内位置序号。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slot_order: Option<i64>,
    /// 三维原始字段（只留 `bytes["14"]`；跨版本合并时不至于被旧客户端抹掉）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw_fields: Option<RawFields>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TagKind {
    Account,
    Body,
    Voice,
    Gender,
    Shiny,
    #[serde(rename = "eggGroup")]
    EggGroup,
    Nature,
}

impl TagKind {
    pub fn as_str(self) -> &'static str {
        match self {
            TagKind::Account => "account",
            TagKind::Body => "body",
            TagKind::Voice => "voice",
            TagKind::Gender => "gender",
            TagKind::Shiny => "shiny",
            TagKind::EggGroup => "eggGroup",
            TagKind::Nature => "nature",
        }
    }

    fn order(self) -> u8 {
        match self {
            TagKind::Account => 0,
            TagKind::Body => 1,
            TagKind::Voice => 2,
            TagKind::Gender => 3,
            TagKind::Shiny => 4,
            TagKind::EggGroup => 5,
            TagKind::Nature => 6,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct HeightRange {
    pub min: f64,
    pub max: f64,
}

impl Default for HeightRange {
    fn default() -> Self {
        DEFAULT_HEIGHT_RANGE
    }
}

pub const DEFAULT_HEIGHT_RANGE: HeightRange = HeightRange {
    min: 0.0,
    max: 100.0,
};

/// 体重百分位范围（与身高同一套 0~100 口径）。
pub type WeightRange = HeightRange;
pub const DEFAULT_WEIGHT_RANGE: WeightRange = DEFAULT_HEIGHT_RANGE;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SizeField {
    Height,
    Weight,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SizeUnit {
    Percent,
    Value,
}

/// 数值档默认区间：身高 0~1.2 米、体重 0~20 公斤（略宽松于图鉴实际跨度）。
pub fn default_size_value_range(field: SizeField) -> HeightRange {
    match field {
        SizeField::Height => HeightRange { min: 0.0, max: 1.2 },
        SizeField::Weight => HeightRange {
            min: 0.0,
            max: 20.0,
        },
    }
}

/// 成体身高区间（米）；`None` 表示缺数据。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct HeightSize {
    pub min: f64,
    pub max: f64,
}

/// 成体体重区间（公斤）：`small` / `big` 为大小体型阈值。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct WeightSize {
    pub small: f64,
    pub big: f64,
}

/// 默认范围（0~100）直接放行缺数据的精灵；其余范围要求有限数值且落在闭区间内。
pub fn matches_height_range(height_percent: Option<f64>, range: HeightRange) -> bool {
    if range.min == 0.0 && range.max == 100.0 {
        return true;
    }
    match height_percent {
        Some(h) if h.is_finite() => h >= range.min && h <= range.max,
        _ => false,
    }
}

/// 百分位 → 真实身高（米）；缺图鉴区间或百分位时返回 `None`。
pub fn height_meters_of(size: Option<&HeightSize>, percent: Option<f64>) -> Option<f64> {
    let size = size?;
    let percent = percent?;
    if !percent.is_finite() {
        return None;
    }
    Some(size.min + (size.max - size.min) * (percent / 100.0))
}

/// 百分位 → 真实体重（公斤）；缺图鉴区间或百分位时返回 `None`。
pub fn weight_kg_of(size: Option<&WeightSize>, percent: Option<f64>) -> Option<f64> {
    let size = size?;
    let percent = percent?;
    if !percent.is_finite() {
        return None;
    }
    Some(size.small + (size.big - size.small) * (percent / 100.0))
}

// ───────────────────────────── 体型口径 ─────────────────────────────

/// 体型方向（奖牌/合格口径共用）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum TargetBody {
    #[serde(rename = "大块头")]
    Big,
    #[serde(rename = "小不点")]
    Small,
}

impl TargetBody {
    pub fn as_str(self) -> &'static str {
        match self {
            TargetBody::Big => "大块头",
            TargetBody::Small => "小不点",
        }
    }
}

impl fmt::Display for TargetBody {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// 身高极端容差：必须正好 100% / 0%（2026-10-28 用户确认，无容差）。
pub const HEIGHT_EXTREME_TOLERANCE: f64 = 0.0;

/// 身高百分位 → 合格体型方向（只在正好到顶 / 到底时命中）。
pub fn height_body_of(height_percent: Option<f64>) -> Option<TargetBody> {
    let h = height_percent?;
    if !h.is_finite() {
        return None;
    }
    if h >= 100.0 - HEIGHT_EXTREME_TOLERANCE {
        Some(TargetBody::Big)
    } else if h <= HEIGHT_EXTREME_TOLERANCE {
        Some(TargetBody::Small)
    } else {
        None
    }
}

/// 孵蛋合格体型（母本 / 种公 / 档位判定）：
/// 有奖牌按奖牌；没有奖牌时身高 100% / 0% 单独等效大块头 / 小不点，不再要求体重。
pub fn breeding_body_grade_of(pet: &OwnedPet) -> Option<TargetBody> {
    match pet.medal_body.as_str() {
        "大块头" => Some(TargetBody::Big),
        "小不点" => Some(TargetBody::Small),
        _ => height_body_of(pet.height_percent),
    }
}

// ───────────────────────────── 异色口径 ─────────────────────────────

/// 首领形态是否参与异色：`isLordEvolution === true` 或 `form`（去空白）为「首领形态」。
pub fn is_lord_shiny_form(species: &Species) -> bool {
    if species.is_lord_evolution == Some(true) {
        return true;
    }
    species.form.as_deref().unwrap_or("").trim() == "首领形态"
}

/// 是否为可参与异色收集的形态（非首领形态）。
pub fn is_true_shiny_form(species: &Species) -> bool {
    !is_lord_shiny_form(species)
}

/// 图鉴是否登记了可异色形态；缺 `hasShiny` 时按「未知但允许」兜底。
pub fn is_shiny_capable_species(species: &Species) -> bool {
    species.has_shiny != Some(false) && !is_lord_shiny_form(species)
}

/// 个体是否真异色：自身是异色，且所属形态登记为可异色（地区/多形态各自合法）。
/// 图鉴查不到该物种时按宠物自身异色标记兜底。
pub fn is_true_shiny_pet(pet: &OwnedPet, species_by_game_id: &HashMap<u32, Species>) -> bool {
    if !pet.is_shiny {
        return false;
    }
    match species_by_game_id.get(&pet.game_id) {
        None => true,
        Some(entry) => is_shiny_capable_species(entry),
    }
}

// ───────────────────────────── 标签与索引 ─────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PetTag {
    pub id: String,
    pub kind: TagKind,
    pub label: String,
}

/// 标签筛选索引：标签 id → 精灵在 `owned` 数组中的下标。
pub type TagIndex = BTreeMap<String, Vec<usize>>;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildResult {
    /// 所有可选标签（含命中数为 0 的固定标签）。
    pub tags: Vec<PetTag>,
    /// 标签 id → 命中精灵数（不受当前筛选影响）。
    pub tag_counts: BTreeMap<String, usize>,
    /// 标签 id → 精灵下标。
    pub index: TagIndex,
}

const BIG_BODY: &str = "大块头";
const SMALL_BODY: &str = "小不点";

// 固定标签全集：命中数为 0 时也保留在 tags 里。
const FIXED_TAGS: [(&str, TagKind, &str); 15] = [
    ("body:大块头", TagKind::Body, "大块头"),
    ("body:小不点", TagKind::Body, "小不点"),
    ("body:满体重", TagKind::Body, "满体重"),
    ("body:零体重", TagKind::Body, "零体重"),
    ("body:满身高", TagKind::Body, "满身高"),
    ("body:零身高", TagKind::Body, "零身高"),
    ("voice:婉转声", TagKind::Voice, "婉转声"),
    ("voice:+100", TagKind::Voice, "+100"),
    ("voice:-100", TagKind::Voice, "-100"),
    ("voice:粗嗓门", TagKind::Voice, "粗嗓门"),
    ("gender:公", TagKind::Gender, "公"),
    ("gender:母", TagKind::Gender, "母"),
    ("shiny:炫彩", TagKind::Shiny, "炫彩"),
    ("shiny:异色", TagKind::Shiny, "异色"),
    ("shiny:异色炫彩", TagKind::Shiny, "异色炫彩"),
];

fn add_tag(
    index: &mut TagIndex,
    meta: &mut BTreeMap<String, PetTag>,
    id: String,
    kind: TagKind,
    label: &str,
    pet_index: usize,
) {
    index.entry(id.clone()).or_default().push(pet_index);
    meta.entry(id.clone()).or_insert_with(|| PetTag {
        id,
        kind,
        label: label.to_string(),
    });
}

/// 构建标签索引：账号、体型/身高/声音、性别、炫彩/异色、蛋组、性格。
///
/// 与 TS 的差异仅在排序：原实现用 `String.prototype.localeCompare`（随运行环境 locale 变化），
/// 这里按标签类别 + 标签 id 的 Unicode 码点序稳定排序，结果确定可复现。
pub fn build_tag_index(
    owned: &[OwnedPet],
    species_by_game_id: &HashMap<u32, Species>,
    egg_group_names: &HashMap<i32, String>,
) -> BuildResult {
    let mut index: TagIndex = BTreeMap::new();
    let mut meta: BTreeMap<String, PetTag> = BTreeMap::new();

    for (id, kind, label) in FIXED_TAGS {
        index.entry(id.to_string()).or_default();
        meta.insert(
            id.to_string(),
            PetTag {
                id: id.to_string(),
                kind,
                label: label.to_string(),
            },
        );
    }

    for (i, pet) in owned.iter().enumerate() {
        add_tag(
            &mut index,
            &mut meta,
            format!("account:{}", pet.account),
            TagKind::Account,
            &pet.account,
            i,
        );

        if pet.medal_body == BIG_BODY {
            add_tag(
                &mut index,
                &mut meta,
                "body:大块头".into(),
                TagKind::Body,
                BIG_BODY,
                i,
            );
        } else if pet.medal_body == SMALL_BODY {
            add_tag(
                &mut index,
                &mut meta,
                "body:小不点".into(),
                TagKind::Body,
                SMALL_BODY,
                i,
            );
        }

        // 满体重 / 零体重：只在已有对应体型奖牌且体重百分位达到 100 / 0 时命中。
        let full_weight =
            pet.medal_body == BIG_BODY && pet.weight_percent.is_some_and(|w| w >= 100.0);
        let zero_weight =
            pet.medal_body == SMALL_BODY && pet.weight_percent.is_some_and(|w| w <= 0.0);
        if full_weight {
            add_tag(
                &mut index,
                &mut meta,
                "body:满体重".into(),
                TagKind::Body,
                "满体重",
                i,
            );
        } else if zero_weight {
            add_tag(
                &mut index,
                &mut meta,
                "body:零体重".into(),
                TagKind::Body,
                "零体重",
                i,
            );
        }

        // 身高正好到顶 / 到底（与合格口径同一判定，100% / 0% 才算）。
        match height_body_of(pet.height_percent) {
            Some(TargetBody::Big) => add_tag(
                &mut index,
                &mut meta,
                "body:满身高".into(),
                TagKind::Body,
                "满身高",
                i,
            ),
            Some(TargetBody::Small) => add_tag(
                &mut index,
                &mut meta,
                "body:零身高".into(),
                TagKind::Body,
                "零身高",
                i,
            ),
            None => {}
        }

        if matches_voice_option(pet.voice_db, "婉转声") {
            add_tag(
                &mut index,
                &mut meta,
                "voice:婉转声".into(),
                TagKind::Voice,
                "婉转声",
                i,
            );
        }
        if matches_voice_option(pet.voice_db, "+100") {
            add_tag(
                &mut index,
                &mut meta,
                "voice:+100".into(),
                TagKind::Voice,
                "+100",
                i,
            );
        }
        if matches_voice_option(pet.voice_db, "-100") {
            add_tag(
                &mut index,
                &mut meta,
                "voice:-100".into(),
                TagKind::Voice,
                "-100",
                i,
            );
        }
        if matches_voice_option(pet.voice_db, "粗嗓门") {
            add_tag(
                &mut index,
                &mut meta,
                "voice:粗嗓门".into(),
                TagKind::Voice,
                "粗嗓门",
                i,
            );
        }

        // 性别「未知」不再生成标签（2026-10-04 用户口径）。
        if pet.gender != PetGender::Unknown {
            let label = pet.gender.as_str();
            add_tag(
                &mut index,
                &mut meta,
                format!("gender:{label}"),
                TagKind::Gender,
                label,
                i,
            );
        }

        // 异色 + 炫彩 → 卡片只显示「异色炫彩」，筛选按包含关系算：
        // 异色炫彩既计入炫彩也计入异色；首领异色的炫彩只算普通炫彩。
        let true_shiny = is_true_shiny_pet(pet, species_by_game_id);
        let colorful = pet.is_colorful == Some(true);
        let shiny_kind = match (true_shiny, colorful) {
            (true, true) => Some("异色炫彩"),
            (false, true) => Some("炫彩"),
            (true, false) => Some("异色"),
            (false, false) => None,
        };
        if let Some(kind) = shiny_kind {
            add_tag(
                &mut index,
                &mut meta,
                format!("shiny:{kind}"),
                TagKind::Shiny,
                kind,
                i,
            );
            if kind == "异色炫彩" {
                add_tag(
                    &mut index,
                    &mut meta,
                    "shiny:炫彩".into(),
                    TagKind::Shiny,
                    "炫彩",
                    i,
                );
                add_tag(
                    &mut index,
                    &mut meta,
                    "shiny:异色".into(),
                    TagKind::Shiny,
                    "异色",
                    i,
                );
            }
        }

        if let Some(species) = species_by_game_id.get(&pet.game_id) {
            for &group in &species.egg_groups {
                if is_breedable_group(group) {
                    let label = egg_group_names
                        .get(&group)
                        .cloned()
                        .unwrap_or_else(|| format!("蛋组{group}"));
                    add_tag(
                        &mut index,
                        &mut meta,
                        format!("eggGroup:{group}"),
                        TagKind::EggGroup,
                        &label,
                        i,
                    );
                }
            }
        }

        add_tag(
            &mut index,
            &mut meta,
            format!("nature:{}", pet.nature),
            TagKind::Nature,
            &pet.nature,
            i,
        );
    }

    let mut tags: Vec<PetTag> = meta.into_values().collect();
    tags.sort_by(|a, b| {
        a.kind
            .order()
            .cmp(&b.kind.order())
            .then_with(|| a.id.cmp(&b.id))
    });
    let mut tag_counts: BTreeMap<String, usize> = BTreeMap::new();
    for tag in &tags {
        tag_counts.insert(
            tag.id.clone(),
            index.get(&tag.id).map_or(0, |list| list.len()),
        );
    }

    BuildResult {
        tags,
        tag_counts,
        index,
    }
}

fn kind_of_tag(tag_id: &str) -> &str {
    tag_id.split(':').next().unwrap_or("")
}

fn union_of(index: &TagIndex, tag_ids: &[String]) -> BTreeSet<usize> {
    let mut union = BTreeSet::new();
    for id in tag_ids {
        if let Some(list) = index.get(id) {
            union.extend(list.iter().copied());
        }
    }
    union
}

fn group_selected_by_kind(selected_tag_ids: &[String]) -> BTreeMap<String, Vec<String>> {
    let mut by_kind: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for id in selected_tag_ids {
        by_kind
            .entry(kind_of_tag(id).to_string())
            .or_default()
            .push(id.clone());
    }
    by_kind
}

/// 叠加筛选：同类多个标签取并集，不同类别之间取交集；未选任何标签返回空数组。
pub fn filter_by_tags(index: &TagIndex, selected_tag_ids: &[String]) -> Vec<usize> {
    if selected_tag_ids.is_empty() {
        return Vec::new();
    }
    let by_kind = group_selected_by_kind(selected_tag_ids);
    let mut kind_unions: Vec<BTreeSet<usize>> =
        by_kind.values().map(|ids| union_of(index, ids)).collect();
    let first = kind_unions.remove(0);
    let mut result: Vec<usize> = first
        .into_iter()
        .filter(|i| kind_unions.iter().all(|set| set.contains(i)))
        .collect();
    result.sort_unstable();
    result
}

fn facet_base_for(
    exclude_kind: &str,
    by_kind: &BTreeMap<String, Vec<String>>,
    index: &TagIndex,
    within_indices: Option<&[usize]>,
    intersecting_kind: Option<&str>,
    cache: &mut HashMap<String, Option<BTreeSet<usize>>>,
) -> Option<BTreeSet<usize>> {
    if let Some(cached) = cache.get(exclude_kind) {
        return cached.clone();
    }
    let mut base: Option<BTreeSet<usize>> =
        within_indices.map(|indices| indices.iter().copied().collect());
    for (kind, ids) in by_kind {
        if kind == exclude_kind {
            continue;
        }
        let matches: Vec<BTreeSet<usize>> = if Some(kind.as_str()) == intersecting_kind {
            ids.iter()
                .map(|id| {
                    index
                        .get(id)
                        .map(|list| list.iter().copied().collect())
                        .unwrap_or_default()
                })
                .collect()
        } else {
            vec![union_of(index, ids)]
        };
        for m in matches {
            base = match base {
                None => Some(m),
                Some(current) => Some(current.intersection(&m).copied().collect()),
            };
        }
    }
    cache.insert(exclude_kind.to_string(), base.clone());
    base
}

/// 分面计数：某个标签的计数 = 在「其他类别已选条件」下命中该标签的精灵数。
/// 同类已选不计入；`withinIndices` 可先限定候选下标；`intersectingKind` 指定的类别在类内取交集。
pub fn compute_facet_counts(
    index: &TagIndex,
    selected_tag_ids: &[String],
    within_indices: Option<&[usize]>,
    intersecting_kind: Option<&str>,
) -> BTreeMap<String, usize> {
    let by_kind = group_selected_by_kind(selected_tag_ids);
    let mut cache: HashMap<String, Option<BTreeSet<usize>>> = HashMap::new();
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for (tag_id, list) in index {
        let base = facet_base_for(
            kind_of_tag(tag_id),
            &by_kind,
            index,
            within_indices,
            intersecting_kind,
            &mut cache,
        );
        let count = match base {
            None => list.len(),
            Some(set) => list.iter().filter(|i| set.contains(i)).count(),
        };
        counts.insert(tag_id.clone(), count);
    }
    counts
}

// ───────────────────────────── 搜索索引 ─────────────────────────────

/// 精灵/形态所属进化链键：有 `evolutionId` 用它（含空串，按 JS `??` 语义），
/// 否则退回 `key`，图鉴未收录时退回 `gameId`。
pub fn chain_key_of(entry: Option<&Species>, game_id: u32) -> String {
    match entry {
        None => game_id.to_string(),
        Some(e) => match &e.evolution_id {
            Some(id) => id.clone(),
            None => e.key.clone(),
        },
    }
}

fn ordered_set_add(items: &mut Vec<String>, seen: &mut HashSet<String>, value: &str) {
    if seen.insert(value.to_string()) {
        items.push(value.to_string());
    }
}

/// 进化链搜索索引：链键 → 该链**全部成员**的显示名 + 物种名 + 图鉴号（小写入空格连接）。
pub fn build_chain_search_index(catalog_species: &[Species]) -> BTreeMap<String, String> {
    let mut by_chain: HashMap<String, (Vec<String>, HashSet<String>)> = HashMap::new();
    for entry in catalog_species {
        let key = chain_key_of(Some(entry), entry.game_id);
        let (items, seen) = by_chain
            .entry(key)
            .or_insert_with(|| (Vec::new(), HashSet::new()));
        let display = species_display_name(Some(entry), &entry.name);
        ordered_set_add(items, seen, &display);
        if !entry.name.is_empty() {
            ordered_set_add(items, seen, &entry.name);
        }
        if !entry.number.is_empty() {
            ordered_set_add(items, seen, &entry.number);
        }
    }
    by_chain
        .into_iter()
        .map(|(key, (items, _))| (key, items.join(" ").to_lowercase()))
        .collect()
}

/// 蛋搜索索引：`egg:<蛋物种 gameId>` → 归属这颗蛋的全部形态名 + 物种名 + 图鉴号。
pub fn build_egg_search_index(catalog_species: &[Species]) -> BTreeMap<String, String> {
    let mut by_egg: HashMap<String, (Vec<String>, HashSet<String>)> = HashMap::new();
    for entry in catalog_species {
        let Some(egg_game_id) = entry.egg_game_id else {
            continue;
        };
        let key = format!("egg:{egg_game_id}");
        let (items, seen) = by_egg
            .entry(key)
            .or_insert_with(|| (Vec::new(), HashSet::new()));
        let display = species_display_name(Some(entry), &entry.name);
        ordered_set_add(items, seen, &display);
        if !entry.name.is_empty() {
            ordered_set_add(items, seen, &entry.name);
        }
        if !entry.number.is_empty() {
            ordered_set_add(items, seen, &entry.number);
        }
    }
    by_egg
        .into_iter()
        .map(|(key, (items, _))| (key, items.join(" ").to_lowercase()))
        .collect()
}

// ───────────────────────────── 目标模式与奖牌 ─────────────────────────────

/// 目标模式（全局生效）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TargetMode {
    Single,
    Medal,
    Perfect,
}

impl TargetMode {
    pub fn as_str(self) -> &'static str {
        match self {
            TargetMode::Single => "single",
            TargetMode::Medal => "medal",
            TargetMode::Perfect => "perfect",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            TargetMode::Single => "单牌",
            TargetMode::Medal => "双牌",
            TargetMode::Perfect => "满分双牌",
        }
    }
}

/// 目标模式界面固定顺序：单牌 → 双牌 → 满分双牌。
pub const TARGET_MODE_ORDER: [TargetMode; 3] =
    [TargetMode::Single, TargetMode::Medal, TargetMode::Perfect];

const PERFECT_DB: f64 = 100.0;
const MEDAL_DB: f64 = 96.0;

/// 四个组合档位（大婉 / 小婉 / 大粗 / 小粗）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum PetGrade {
    #[serde(rename = "大婉")]
    DaWan,
    #[serde(rename = "小婉")]
    XiaoWan,
    #[serde(rename = "大粗")]
    DaCu,
    #[serde(rename = "小粗")]
    XiaoCu,
}

impl PetGrade {
    pub const ALL: [PetGrade; 4] = [
        PetGrade::DaWan,
        PetGrade::XiaoWan,
        PetGrade::DaCu,
        PetGrade::XiaoCu,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            PetGrade::DaWan => "大婉",
            PetGrade::XiaoWan => "小婉",
            PetGrade::DaCu => "大粗",
            PetGrade::XiaoCu => "小粗",
        }
    }
}

impl fmt::Display for PetGrade {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// 单牌模式下可单独追踪的 6 种单奖牌（固定顺序：体型牌、声音牌、满声牌）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SingleMedal {
    #[serde(rename = "大块头")]
    BigBody,
    #[serde(rename = "小不点")]
    SmallBody,
    #[serde(rename = "婉转声")]
    SweetVoice,
    #[serde(rename = "+100")]
    Plus100,
    #[serde(rename = "粗嗓门")]
    GruffVoice,
    #[serde(rename = "-100")]
    Minus100,
}

impl SingleMedal {
    pub fn as_str(self) -> &'static str {
        match self {
            SingleMedal::BigBody => "大块头",
            SingleMedal::SmallBody => "小不点",
            SingleMedal::SweetVoice => "婉转声",
            SingleMedal::Plus100 => "+100",
            SingleMedal::GruffVoice => "粗嗓门",
            SingleMedal::Minus100 => "-100",
        }
    }

    fn from_str(value: &str) -> Option<Self> {
        match value {
            "大块头" => Some(SingleMedal::BigBody),
            "小不点" => Some(SingleMedal::SmallBody),
            "婉转声" => Some(SingleMedal::SweetVoice),
            "+100" => Some(SingleMedal::Plus100),
            "粗嗓门" => Some(SingleMedal::GruffVoice),
            "-100" => Some(SingleMedal::Minus100),
            _ => None,
        }
    }
}

impl fmt::Display for SingleMedal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

pub const SINGLE_MEDAL_ORDER: [SingleMedal; 6] = [
    SingleMedal::BigBody,
    SingleMedal::SmallBody,
    SingleMedal::SweetVoice,
    SingleMedal::Plus100,
    SingleMedal::GruffVoice,
    SingleMedal::Minus100,
];
pub const DEFAULT_SINGLE_MEDAL: SingleMedal = SingleMedal::BigBody;

/// 覆盖度 / 配窝的奖牌目标：四组合档位或六种单奖牌。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(untagged)]
pub enum TargetGrade {
    Grade(PetGrade),
    Single(SingleMedal),
}

impl TargetGrade {
    pub fn as_str(self) -> &'static str {
        match self {
            TargetGrade::Grade(g) => g.as_str(),
            TargetGrade::Single(m) => m.as_str(),
        }
    }
}

impl From<PetGrade> for TargetGrade {
    fn from(value: PetGrade) -> Self {
        TargetGrade::Grade(value)
    }
}

impl From<SingleMedal> for TargetGrade {
    fn from(value: SingleMedal) -> Self {
        TargetGrade::Single(value)
    }
}

pub fn is_single_medal(value: TargetGrade) -> bool {
    matches!(value, TargetGrade::Single(_))
}

/// 从字符串解析目标奖牌（单奖牌或四组合）；无法识别返回 `None`。
pub fn parse_target_grade(value: &str) -> Option<TargetGrade> {
    if let Some(m) = SingleMedal::from_str(value) {
        return Some(TargetGrade::Single(m));
    }
    match value {
        "大婉" => Some(TargetGrade::Grade(PetGrade::DaWan)),
        "小婉" => Some(TargetGrade::Grade(PetGrade::XiaoWan)),
        "大粗" => Some(TargetGrade::Grade(PetGrade::DaCu)),
        "小粗" => Some(TargetGrade::Grade(PetGrade::XiaoCu)),
        _ => None,
    }
}

/// 声音方向（婉转 / 粗嗓）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum TargetVoice {
    #[serde(rename = "婉转声")]
    Sweet,
    #[serde(rename = "粗嗓门")]
    Gruff,
}

impl TargetVoice {
    pub fn as_str(self) -> &'static str {
        match self {
            TargetVoice::Sweet => "婉转声",
            TargetVoice::Gruff => "粗嗓门",
        }
    }
}

/// 每个组合档位对应的体型方向。
pub fn grade_body(grade: PetGrade) -> TargetBody {
    match grade {
        PetGrade::DaWan | PetGrade::DaCu => TargetBody::Big,
        PetGrade::XiaoWan | PetGrade::XiaoCu => TargetBody::Small,
    }
}

/// 每个组合档位对应的声音方向。
pub fn grade_voice(grade: PetGrade) -> TargetVoice {
    match grade {
        PetGrade::DaWan | PetGrade::XiaoWan => TargetVoice::Sweet,
        PetGrade::DaCu | PetGrade::XiaoCu => TargetVoice::Gruff,
    }
}

/// 档位界面写法：满分双牌且非单奖牌时带「满分」前缀。
pub fn grade_label(grade: TargetGrade, mode: TargetMode) -> String {
    if mode == TargetMode::Perfect && !is_single_medal(grade) {
        format!("满分{}", grade.as_str())
    } else {
        grade.as_str().to_string()
    }
}

/// 母本分级：四组合档位之一，或「其他」（不够档）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum MotherClass {
    #[serde(rename = "大婉")]
    DaWan,
    #[serde(rename = "小婉")]
    XiaoWan,
    #[serde(rename = "大粗")]
    DaCu,
    #[serde(rename = "小粗")]
    XiaoCu,
    #[serde(rename = "其他")]
    Other,
}

impl MotherClass {
    pub const ALL: [MotherClass; 5] = [
        MotherClass::DaWan,
        MotherClass::XiaoWan,
        MotherClass::DaCu,
        MotherClass::XiaoCu,
        MotherClass::Other,
    ];

    /// 等级排名：越小越好（大婉 0 → 其他 4）。
    pub fn rank(self) -> u8 {
        match self {
            MotherClass::DaWan => 0,
            MotherClass::XiaoWan => 1,
            MotherClass::DaCu => 2,
            MotherClass::XiaoCu => 3,
            MotherClass::Other => 4,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            MotherClass::DaWan => "大婉",
            MotherClass::XiaoWan => "小婉",
            MotherClass::DaCu => "大粗",
            MotherClass::XiaoCu => "小粗",
            MotherClass::Other => "其他",
        }
    }
}

impl From<PetGrade> for MotherClass {
    fn from(grade: PetGrade) -> Self {
        match grade {
            PetGrade::DaWan => MotherClass::DaWan,
            PetGrade::XiaoWan => MotherClass::XiaoWan,
            PetGrade::DaCu => MotherClass::DaCu,
            PetGrade::XiaoCu => MotherClass::XiaoCu,
        }
    }
}

/// 母本等级从高到低。
pub const MOTHER_CLASS_ORDER: [MotherClass; 5] = MotherClass::ALL;

/// 返回两者中更好的那一档；`None` 视为没有。
pub fn better_mother_class(a: Option<MotherClass>, b: Option<MotherClass>) -> Option<MotherClass> {
    match (a, b) {
        (None, other) | (other, None) => other,
        (Some(x), Some(y)) => Some(if x.rank() <= y.rank() { x } else { y }),
    }
}

/// 是否落在 4 档里（「其他」与 `None` 都不算）。
pub fn is_pet_grade(value: Option<MotherClass>) -> bool {
    matches!(
        value,
        Some(MotherClass::DaWan | MotherClass::XiaoWan | MotherClass::DaCu | MotherClass::XiaoCu)
    )
}

// ───────────────────────────── 判定函数 ─────────────────────────────

/// 档位判定（与性别无关，不够档返回 `None`）。
///
/// - 满分双牌 / 双牌：声音阈值分别 100 / 96，且必须同时有体型牌；
/// - 单牌：体型牌、声音牌任一即可；为了沿用下游四档结构，缺声音牌时按当前声音正负分婉/粗，
///   缺体型牌时用身高百分位（缺省 50%）分大/小。
pub fn classify_grade(pet: &OwnedPet, mode: TargetMode) -> Option<PetGrade> {
    let threshold = if mode == TargetMode::Perfect {
        PERFECT_DB
    } else {
        MEDAL_DB
    };
    let body = breeding_body_grade_of(pet);
    let big = body == Some(TargetBody::Big);
    let small = body == Some(TargetBody::Small);
    let sweet = pet.voice_db > 0.0;
    if mode == TargetMode::Single {
        let has_voice = pet.voice_db.abs() >= MEDAL_DB;
        if !big && !small && !has_voice {
            return None;
        }
        // 只有体型牌：声音按正负（不足牌也保留方向）区分婉 / 粗。
        if (big || small) && !has_voice {
            return Some(if big {
                if sweet {
                    PetGrade::DaWan
                } else {
                    PetGrade::DaCu
                }
            } else if sweet {
                PetGrade::XiaoWan
            } else {
                PetGrade::XiaoCu
            });
        }
        // 只有声音牌：身高中线以上算大，以下算小。
        if !big && !small {
            let size = pet.height_percent.or(pet.weight_percent).unwrap_or(50.0);
            let large = size >= 50.0;
            return Some(if large {
                if sweet {
                    PetGrade::DaWan
                } else {
                    PetGrade::DaCu
                }
            } else if sweet {
                PetGrade::XiaoWan
            } else {
                PetGrade::XiaoCu
            });
        }
    }
    // 双牌 / 满分双牌，以及单牌双牌都有：声音过阈值且体型已够档。
    if pet.voice_db.abs() < threshold {
        return None;
    }
    if !big && !small {
        return None;
    }
    if big {
        Some(if sweet {
            PetGrade::DaWan
        } else {
            PetGrade::DaCu
        })
    } else {
        Some(if sweet {
            PetGrade::XiaoWan
        } else {
            PetGrade::XiaoCu
        })
    }
}

/// 母本分级：只有母的参与；不够档归「其他」，公/未知返回 `None`。
pub fn classify_mother(pet: &OwnedPet, mode: TargetMode) -> Option<MotherClass> {
    if pet.gender != PetGender::Female {
        return None;
    }
    Some(
        classify_grade(pet, mode)
            .map(MotherClass::from)
            .unwrap_or(MotherClass::Other),
    )
}

/// 声音选项匹配：婉转声 96~100、粗嗓门 ≤-96、满分 ±100 单独一档。
pub fn matches_voice_option(voice_db: f64, option: &str) -> bool {
    match option {
        "+100" => voice_db == 100.0,
        "-100" => voice_db == -100.0,
        "婉转声" => (96.0..=100.0).contains(&voice_db),
        "粗嗓门" => voice_db <= -96.0,
        _ => false,
    }
}

/// 这只精灵命中哪些单奖牌（单牌模式可同时命中多张，如大块头 + 婉转声）。
pub fn single_medals_of_pet(pet: &OwnedPet) -> Vec<SingleMedal> {
    let mut medals = Vec::new();
    match breeding_body_grade_of(pet) {
        Some(TargetBody::Big) => medals.push(SingleMedal::BigBody),
        Some(TargetBody::Small) => medals.push(SingleMedal::SmallBody),
        None => {}
    }
    for voice in [
        SingleMedal::SweetVoice,
        SingleMedal::Plus100,
        SingleMedal::GruffVoice,
        SingleMedal::Minus100,
    ] {
        if matches_voice_option(pet.voice_db, voice.as_str()) {
            medals.push(voice);
        }
    }
    medals
}

pub fn matches_single_medal(pet: &OwnedPet, medal: SingleMedal) -> bool {
    match medal {
        SingleMedal::BigBody => breeding_body_grade_of(pet) == Some(TargetBody::Big),
        SingleMedal::SmallBody => breeding_body_grade_of(pet) == Some(TargetBody::Small),
        _ => matches_voice_option(pet.voice_db, medal.as_str()),
    }
}

/// 目标奖牌匹配统一入口：单奖牌直接看是否拥有该单牌；四组合按 `classifyGrade` 判定。
pub fn matches_target_grade(pet: &OwnedPet, grade: TargetGrade, mode: TargetMode) -> bool {
    match grade {
        TargetGrade::Single(medal) => matches_single_medal(pet, medal),
        TargetGrade::Grade(g) => classify_grade(pet, mode) == Some(g),
    }
}

/// 当前目标档位下每张奖牌命中的真实精灵数量（单牌模式一只可同时计入多张）。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct TargetMedalCounts {
    #[serde(rename = "大块头")]
    pub big_body: usize,
    #[serde(rename = "小不点")]
    pub small_body: usize,
    #[serde(rename = "婉转声")]
    pub sweet_voice: usize,
    #[serde(rename = "+100")]
    pub plus_100: usize,
    #[serde(rename = "粗嗓门")]
    pub gruff_voice: usize,
    #[serde(rename = "-100")]
    pub minus_100: usize,
    #[serde(rename = "大婉")]
    pub da_wan: usize,
    #[serde(rename = "大粗")]
    pub da_cu: usize,
    #[serde(rename = "小婉")]
    pub xiao_wan: usize,
    #[serde(rename = "小粗")]
    pub xiao_cu: usize,
}

pub fn count_target_medals(
    pets: &[OwnedPet],
    mode: TargetMode,
    gender: Option<PetGender>,
) -> TargetMedalCounts {
    let mut counts = TargetMedalCounts::default();
    for pet in pets {
        if let Some(g) = gender {
            if pet.gender != g {
                continue;
            }
        }
        if mode == TargetMode::Single {
            for medal in single_medals_of_pet(pet) {
                match medal {
                    SingleMedal::BigBody => counts.big_body += 1,
                    SingleMedal::SmallBody => counts.small_body += 1,
                    SingleMedal::SweetVoice => counts.sweet_voice += 1,
                    SingleMedal::Plus100 => counts.plus_100 += 1,
                    SingleMedal::GruffVoice => counts.gruff_voice += 1,
                    SingleMedal::Minus100 => counts.minus_100 += 1,
                }
            }
            continue;
        }
        if let Some(grade) = classify_grade(pet, mode) {
            match grade {
                PetGrade::DaWan => counts.da_wan += 1,
                PetGrade::DaCu => counts.da_cu += 1,
                PetGrade::XiaoWan => counts.xiao_wan += 1,
                PetGrade::XiaoCu => counts.xiao_cu += 1,
            }
        }
    }
    counts
}

/// 组合目标对应的体型方向；单牌目标没有组合方向时返回 `None`。
pub fn target_body_of_grade(grade: TargetGrade) -> Option<TargetBody> {
    match grade {
        TargetGrade::Single(SingleMedal::BigBody) => Some(TargetBody::Big),
        TargetGrade::Single(SingleMedal::SmallBody) => Some(TargetBody::Small),
        TargetGrade::Single(_) => None,
        TargetGrade::Grade(g) => Some(grade_body(g)),
    }
}

/// 组合目标对应的声音方向；声音单牌原样返回（「婉转声」/「+100」/「粗嗓门」/「-100」），否则 `None`。
pub fn target_voice_of_grade(grade: TargetGrade) -> Option<&'static str> {
    match grade {
        TargetGrade::Single(SingleMedal::SweetVoice) => Some("婉转声"),
        TargetGrade::Single(SingleMedal::Plus100) => Some("+100"),
        TargetGrade::Single(SingleMedal::GruffVoice) => Some("粗嗓门"),
        TargetGrade::Single(SingleMedal::Minus100) => Some("-100"),
        TargetGrade::Single(_) => None,
        TargetGrade::Grade(g) => Some(grade_voice(g).as_str()),
    }
}

// ───────────────────────────── 母本按蛋分组 ─────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherGroup {
    /// 分组键：`egg:<蛋物种 gameId>`。
    pub chain_key: String,
    /// 蛋物种的 gameId（`chainKey` 去掉 `egg:` 前缀）。
    pub egg_game_id: u32,
    /// 异色多形态的代表形态 gameId（本函数不填，留给上层页面按形态展示头像）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub form_game_id: Option<u32>,
    pub collected: bool,
    /// 该蛋是否有满分档位母本（4 档之一）——只有这种母本才配得上满分种公。
    pub quality: bool,
    /// 该蛋最好的一只母本的等级；没有母本时为 `None`。
    pub mother_class: Option<MotherClass>,
    /// 蛋物种的显示名（蛋名去掉「的蛋」）。
    pub form_label: String,
    /// 图鉴号，未收集清单里用它定位图鉴。
    pub number: String,
    /// 该蛋物种的可孵蛋组（已过滤 1 并升序）。
    pub egg_groups: Vec<i32>,
    /// 归属这颗蛋的、已拥有的精灵下标（含没进化的其它形态）。
    pub member_indexes: Vec<usize>,
}

fn egg_key_of(egg_game_id: u32) -> String {
    format!("egg:{egg_game_id}")
}

struct GroupBuilder {
    egg_game_id: u32,
    species: Option<Species>,
    member_indexes: Vec<usize>,
    has_mother: bool,
    best_class: Option<MotherClass>,
}

fn ensure_group(
    order: &mut Vec<String>,
    index_of: &mut HashMap<String, usize>,
    builders: &mut Vec<GroupBuilder>,
    egg_game_id: u32,
    species: Option<&Species>,
) {
    let key = egg_key_of(egg_game_id);
    if let Some(&idx) = index_of.get(&key) {
        if builders[idx].species.is_none() {
            if let Some(s) = species {
                builders[idx].species = Some(s.clone());
            }
        }
        return;
    }
    let idx = builders.len();
    index_of.insert(key.clone(), idx);
    order.push(key);
    builders.push(GroupBuilder {
        egg_game_id,
        species: species.cloned(),
        member_indexes: Vec::new(),
        has_mother: false,
        best_class: None,
    });
}

/// 按**蛋**分组母本（不是按进化链）。一颗蛋 = 一个收集目标；归属它的精灵包括所有
/// 「孵这颗蛋再进化能得到的形态」，由图鉴的 `eggGameId` 决定；`eggGameId == None`
/// （首领形态等无蛋血脉）不参与。
///
/// 传入非空 `catalog_species` 时以图鉴里的蛋物种（`eggGameId == gameId`）为全集，
/// 完全没拥有的蛋也会出现在未收集里；传空切片则退化为按拥有的精灵反推（仅测试用）。
/// 排序稳定：优质母本 → 有母本 → 未收集（同档保持原顺序）。
pub fn group_mothers_by_egg(
    owned: &[OwnedPet],
    species_by_game_id: &HashMap<u32, Species>,
    catalog_species: &[Species],
    mode: TargetMode,
) -> Vec<MotherGroup> {
    let mut order: Vec<String> = Vec::new();
    let mut index_of: HashMap<String, usize> = HashMap::new();
    let mut builders: Vec<GroupBuilder> = Vec::new();

    let restrict_to_catalog = !catalog_species.is_empty();
    if restrict_to_catalog {
        for entry in catalog_species {
            // 只以「蛋物种」本身为全集（一个蛋物种一行）；归属它的其它形态靠成员下标带出来。
            if entry.egg_game_id.is_none() || entry.egg_game_id != Some(entry.game_id) {
                continue;
            }
            ensure_group(
                &mut order,
                &mut index_of,
                &mut builders,
                entry.egg_game_id.unwrap_or(entry.game_id),
                Some(entry),
            );
        }
    }

    for (i, pet) in owned.iter().enumerate() {
        let Some(species) = species_by_game_id.get(&pet.game_id) else {
            continue;
        };
        let Some(egg_game_id) = species.egg_game_id else {
            continue;
        };
        let key = egg_key_of(egg_game_id);
        if restrict_to_catalog && !index_of.contains_key(&key) {
            continue;
        }
        let group_species = species_by_game_id.get(&egg_game_id).unwrap_or(species);
        ensure_group(
            &mut order,
            &mut index_of,
            &mut builders,
            egg_game_id,
            Some(group_species),
        );
        let idx = index_of[&key];
        builders[idx].member_indexes.push(i);
        if let Some(mother_class) = classify_mother(pet, mode) {
            builders[idx].has_mother = true;
            builders[idx].best_class =
                better_mother_class(builders[idx].best_class, Some(mother_class));
        }
    }

    let mut result: Vec<MotherGroup> = builders
        .into_iter()
        .zip(order)
        .map(|(group, chain_key)| {
            let species = group.species.as_ref();
            let mut egg_groups: Vec<i32> = species
                .map(|s| {
                    s.egg_groups
                        .iter()
                        .copied()
                        .filter(|&g| is_breedable_group(g))
                        .collect()
                })
                .unwrap_or_default();
            egg_groups.sort_unstable();
            MotherGroup {
                chain_key,
                egg_game_id: group.egg_game_id,
                form_game_id: None,
                collected: group.has_mother,
                quality: is_pet_grade(group.best_class),
                mother_class: group.best_class,
                form_label: species_display_name(species, ""),
                number: species.map(|s| s.number.clone()).unwrap_or_default(),
                egg_groups,
                member_indexes: group.member_indexes,
            }
        })
        .collect();

    result.sort_by_key(|group| match group.mother_class {
        None => 99,
        Some(class) => i32::from(class.rank()),
    });
    result
}

/// 「计划收集」里已达成且优质的蛋（用户挑了它，并且当前已有合格母本）。
pub fn planned_achievements<S: AsRef<str>>(groups: &[MotherGroup], plan: &[S]) -> Vec<MotherGroup> {
    planned_achievement_indices(groups.iter().map(|g| (g.chain_key.as_str(), g.quality)), plan)
        .into_iter()
        .map(|i| groups[i].clone())
        .collect()
}

pub fn planned_achievement_indices<'a, S: AsRef<str>>(
    groups: impl Iterator<Item = (&'a str, bool)>,
    plan: &[S],
) -> Vec<usize> {
    let planned: HashSet<&str> = plan.iter().map(|s| s.as_ref()).collect();
    groups
        .enumerate()
        .filter_map(|(i, (key, quality))| (quality && planned.contains(key)).then_some(i))
        .collect()
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    fn s(id: u32, name: &str, number: &str, groups: &[i32], egg: Option<u32>) -> Species {
        Species {
            key: format!("k{id}"),
            game_id: id,
            name: name.into(),
            number: number.into(),
            egg_groups: groups.to_vec(),
            egg_game_id: egg,
            ..Species::default()
        }
    }

    fn base_pet() -> OwnedPet {
        OwnedPet {
            game_id: 101,
            name: "测试兽".into(),
            form: None,
            gender: PetGender::Male,
            nature: "固执".into(),
            voice_db: 0.0,
            medal_body: String::new(),
            weight_percent: None,
            height_percent: None,
            is_shiny: false,
            is_colorful: None,
            account: "账号A".into(),
            capture_id: None,
            individual_bonuses: None,
            box_group: None,
            box_number: None,
            slot_order: None,
            raw_fields: None,
        }
    }

    fn pet(f: impl FnOnce(&mut OwnedPet)) -> OwnedPet {
        let mut p = base_pet();
        f(&mut p);
        p
    }

    fn fixture_species() -> Vec<Species> {
        vec![
            s(101, "甲", "001", &[2], Some(101)),
            s(102, "乙", "002", &[5, 6], Some(102)),
            s(103, "丙", "003", &[1], Some(103)),
            s(104, "丁", "004", &[5], Some(104)),
            s(105, "戊", "005", &[5], None),
        ]
    }

    fn species_map(list: &[Species]) -> HashMap<u32, Species> {
        list.iter().map(|sp| (sp.game_id, sp.clone())).collect()
    }

    fn egg_names() -> HashMap<i32, String> {
        HashMap::from([
            (2, "巨灵组".to_string()),
            (5, "飞鸟组".to_string()),
            (6, "昆虫组".to_string()),
        ])
    }

    fn ids(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    // ───────────── 身高 / 体重换算与范围 ─────────────

    #[test]
    fn height_body_thresholds_are_inclusive() {
        assert_eq!(height_body_of(None), None);
        assert_eq!(height_body_of(Some(f64::NAN)), None);
        assert_eq!(height_body_of(Some(99.99)), None);
        assert_eq!(height_body_of(Some(100.0)), Some(TargetBody::Big));
        assert_eq!(height_body_of(Some(120.0)), Some(TargetBody::Big));
        assert_eq!(height_body_of(Some(0.01)), None);
        assert_eq!(height_body_of(Some(0.0)), Some(TargetBody::Small));
        assert_eq!(height_body_of(Some(-10.0)), Some(TargetBody::Small));
    }

    #[test]
    fn breeding_body_prefers_medal_then_height_then_none() {
        assert_eq!(breeding_body_grade_of(&base_pet()), None);
        assert_eq!(
            breeding_body_grade_of(&pet(|p| p.height_percent = Some(100.0))),
            Some(TargetBody::Big)
        );
        assert_eq!(
            breeding_body_grade_of(&pet(|p| p.height_percent = Some(0.0))),
            Some(TargetBody::Small)
        );
        assert_eq!(
            breeding_body_grade_of(&pet(|p| {
                p.medal_body = "小不点".into();
                p.height_percent = Some(100.0);
            })),
            Some(TargetBody::Small)
        );
        assert_eq!(
            breeding_body_grade_of(&pet(|p| {
                p.medal_body = "大块头".into();
                p.height_percent = Some(0.0);
            })),
            Some(TargetBody::Big)
        );
        assert_eq!(
            breeding_body_grade_of(&pet(|p| {
                p.medal_body = "其他牌".into();
                p.height_percent = Some(100.0);
            })),
            Some(TargetBody::Big)
        );
    }

    #[test]
    fn size_curves_and_range_defaults() {
        let hs = HeightSize { min: 0.9, max: 1.5 };
        assert_eq!(height_meters_of(Some(&hs), Some(0.0)), Some(0.9));
        assert_eq!(height_meters_of(Some(&hs), Some(100.0)), Some(1.5));
        assert_eq!(height_meters_of(Some(&hs), Some(50.0)), Some(1.2));
        assert_eq!(height_meters_of(Some(&hs), Some(120.0)), Some(1.62));
        assert_eq!(height_meters_of(Some(&hs), None), None);
        assert_eq!(height_meters_of(None, Some(50.0)), None);
        let ws = WeightSize {
            small: 10.0,
            big: 30.0,
        };
        assert_eq!(weight_kg_of(Some(&ws), Some(0.0)), Some(10.0));
        assert_eq!(weight_kg_of(Some(&ws), Some(100.0)), Some(30.0));
        assert_eq!(weight_kg_of(Some(&ws), Some(50.0)), Some(20.0));
        assert_eq!(weight_kg_of(Some(&ws), Some(120.0)), Some(34.0));
        assert_eq!(weight_kg_of(Some(&ws), None), None);
        assert_eq!(
            default_size_value_range(SizeField::Height),
            HeightRange { min: 0.0, max: 1.2 }
        );
        assert_eq!(
            default_size_value_range(SizeField::Weight),
            HeightRange {
                min: 0.0,
                max: 20.0
            }
        );
    }

    #[test]
    fn height_range_matching_handles_missing_and_bounds() {
        let r = HeightRange {
            min: 20.0,
            max: 80.0,
        };
        assert!(matches_height_range(Some(20.0), r));
        assert!(matches_height_range(Some(80.0), r));
        assert!(matches_height_range(Some(50.0), DEFAULT_HEIGHT_RANGE));
        assert!(!matches_height_range(Some(81.0), r));
        assert!(!matches_height_range(Some(19.9), r));
        assert!(!matches_height_range(None, r));
        assert!(matches_height_range(None, DEFAULT_HEIGHT_RANGE));
    }

    // ───────────── 真异色口径 ─────────────

    #[test]
    fn true_shiny_excludes_lord_and_disabled_species() {
        let plain = s(201, "普通", "1", &[2], Some(201));
        let disabled = Species {
            has_shiny: Some(false),
            ..plain.clone()
        };
        let lord_flag = Species {
            is_lord_evolution: Some(true),
            ..plain.clone()
        };
        let lord_form = Species {
            form: Some(" 首领形态 ".into()),
            ..plain.clone()
        };
        let lord_both = Species {
            form: Some("首领形态".into()),
            is_lord_evolution: Some(true),
            ..plain.clone()
        };
        let explicit_yes = Species {
            has_shiny: Some(true),
            ..plain.clone()
        };

        assert!(is_shiny_capable_species(&plain));
        assert!(!is_shiny_capable_species(&disabled));
        assert!(is_lord_shiny_form(&lord_flag));
        assert!(is_lord_shiny_form(&lord_form));
        assert!(is_lord_shiny_form(&lord_both));
        assert!(!is_lord_shiny_form(&plain));
        assert!(!is_shiny_capable_species(&lord_flag));
        assert!(!is_shiny_capable_species(&lord_form));
        assert!(!is_shiny_capable_species(&lord_both));
        assert!(is_shiny_capable_species(&explicit_yes));
        assert!(is_true_shiny_form(&disabled));
        assert!(!is_true_shiny_form(&lord_form));
        assert!(is_true_shiny_form(&plain));
        assert!(is_true_shiny_form(&explicit_yes));
    }

    #[test]
    fn true_shiny_pet_keeps_unknown_species_as_non_lord() {
        let list = vec![
            s(201, "普通", "1", &[2], Some(201)),
            Species {
                has_shiny: Some(false),
                ..s(202, "不可异色", "2", &[2], Some(202))
            },
            s(204, "首领", "4", &[2], None),
        ];
        let mut lord = list[2].clone();
        lord.is_lord_evolution = Some(true);
        let list = vec![list[0].clone(), list[1].clone(), lord];
        let map = species_map(&list);
        let shiny = |game_id: u32| {
            pet(move |p| {
                p.game_id = game_id;
                p.is_shiny = true;
            })
        };
        assert!(!is_true_shiny_pet(&base_pet(), &map));
        assert!(is_true_shiny_pet(&shiny(201), &map));
        assert!(!is_true_shiny_pet(&shiny(202), &map));
        assert!(!is_true_shiny_pet(&shiny(204), &map));
        assert!(is_true_shiny_pet(&shiny(999), &map));
    }

    // ───────────── 组合档位 / 母本分级 ─────────────

    #[test]
    fn classify_grade_perfect_medal_and_single() {
        let bigFull = pet(|p| {
            p.medal_body = "大块头".into();
            p.voice_db = 100.0;
        });
        let big96 = pet(|p| {
            p.medal_body = "大块头".into();
            p.voice_db = 96.0;
        });
        let big98 = pet(|p| {
            p.medal_body = "大块头".into();
            p.voice_db = 98.0;
        });
        let big99_9 = pet(|p| {
            p.medal_body = "大块头".into();
            p.voice_db = 99.9;
        });
        let smallFullRough = pet(|p| {
            p.medal_body = "小不点".into();
            p.voice_db = -100.0;
        });
        let small96_rough = pet(|p| {
            p.medal_body = "小不点".into();
            p.voice_db = -96.0;
        });
        let bigNegative = pet(|p| {
            p.medal_body = "大块头".into();
            p.voice_db = -96.0;
        });
        let bigHalf = pet(|p| {
            p.medal_body = "大块头".into();
            p.voice_db = 0.0;
        });
        let heightOnlyBig = pet(|p| {
            p.height_percent = Some(100.0);
            p.voice_db = 90.0;
        });
        let heightOnlyBigSweet = pet(|p| {
            p.height_percent = Some(100.0);
            p.voice_db = 90.5;
        });
        let heightOnlySmallRough = pet(|p| {
            p.height_percent = Some(0.0);
            p.voice_db = -90.5;
        });
        let weightOnly = pet(|p| p.weight_percent = Some(100.0));
        let heightNotExtreme = pet(|p| {
            p.height_percent = Some(99.5);
            p.voice_db = 96.0;
        });

        assert_eq!(
            classify_grade(&bigFull, TargetMode::Perfect),
            Some(PetGrade::DaWan)
        );
        assert_eq!(classify_grade(&big96, TargetMode::Perfect), None);
        assert_eq!(classify_grade(&big99_9, TargetMode::Perfect), None);
        assert_eq!(
            classify_grade(&big96, TargetMode::Medal),
            Some(PetGrade::DaWan)
        );
        assert_eq!(
            classify_grade(&big98, TargetMode::Medal),
            Some(PetGrade::DaWan)
        );
        assert_eq!(
            classify_grade(&bigFull, TargetMode::Medal),
            Some(PetGrade::DaWan)
        );
        assert_eq!(
            classify_grade(&smallFullRough, TargetMode::Perfect),
            Some(PetGrade::XiaoCu)
        );
        assert_eq!(
            classify_grade(&small96_rough, TargetMode::Medal),
            Some(PetGrade::XiaoCu)
        );
        assert_eq!(classify_grade(&bigNegative, TargetMode::Perfect), None);
        assert_eq!(classify_grade(&bigHalf, TargetMode::Medal), None);
        assert_eq!(
            classify_grade(&bigHalf, TargetMode::Single),
            Some(PetGrade::DaCu)
        );
        assert_eq!(
            classify_grade(&heightOnlyBig, TargetMode::Single),
            Some(PetGrade::DaWan)
        );
        assert_eq!(classify_grade(&heightOnlyBig, TargetMode::Medal), None);
        assert_eq!(classify_grade(&weightOnly, TargetMode::Single), None);
        assert_eq!(classify_grade(&heightNotExtreme, TargetMode::Medal), None);
        assert_eq!(
            classify_grade(&heightNotExtreme, TargetMode::Single),
            Some(PetGrade::DaWan)
        );
        assert_eq!(
            classify_grade(&heightOnlyBigSweet, TargetMode::Single),
            Some(PetGrade::DaWan)
        );
        assert_eq!(
            classify_grade(&heightOnlySmallRough, TargetMode::Single),
            Some(PetGrade::XiaoCu)
        );
        let zeroVoice = pet(|p| {
            p.voice_db = 0.0;
            p.medal_body = "大块头".into();
        });
        assert_eq!(
            classify_grade(&zeroVoice, TargetMode::Single),
            Some(PetGrade::DaCu)
        );
    }

    #[test]
    fn grade_helpers_and_labels() {
        assert_eq!(grade_body(PetGrade::DaWan), TargetBody::Big);
        assert_eq!(grade_body(PetGrade::XiaoWan), TargetBody::Small);
        assert_eq!(grade_body(PetGrade::DaCu), TargetBody::Big);
        assert_eq!(grade_body(PetGrade::XiaoCu), TargetBody::Small);
        assert_eq!(grade_voice(PetGrade::DaWan), TargetVoice::Sweet);
        assert_eq!(grade_voice(PetGrade::XiaoWan), TargetVoice::Sweet);
        assert_eq!(grade_voice(PetGrade::DaCu), TargetVoice::Gruff);
        assert_eq!(grade_voice(PetGrade::XiaoCu), TargetVoice::Gruff);

        assert_eq!(
            grade_label(TargetGrade::Grade(PetGrade::DaWan), TargetMode::Perfect),
            "满分大婉"
        );
        assert_eq!(
            grade_label(TargetGrade::Grade(PetGrade::DaWan), TargetMode::Medal),
            "大婉"
        );
        assert_eq!(
            grade_label(
                TargetGrade::Single(SingleMedal::BigBody),
                TargetMode::Perfect
            ),
            "大块头"
        );
        assert_eq!(
            grade_label(
                TargetGrade::Single(SingleMedal::SweetVoice),
                TargetMode::Single
            ),
            "婉转声"
        );
    }

    #[test]
    fn parse_target_grade_round_trips_all_ten() {
        let labels = [
            "大婉",
            "小婉",
            "大粗",
            "小粗",
            "大块头",
            "小不点",
            "婉转声",
            "+100",
            "粗嗓门",
            "-100",
        ];
        for label in labels {
            let g = parse_target_grade(label).expect(label);
            assert_eq!(g.as_str(), label);
        }
        assert!(parse_target_grade("其他").is_none());
        assert!(is_single_medal(TargetGrade::Single(SingleMedal::Minus100)));
        assert!(!is_single_medal(TargetGrade::Grade(PetGrade::DaCu)));
    }

    #[test]
    fn classify_mother_only_for_females() {
        let mother = pet(|p| {
            p.gender = PetGender::Female;
            p.medal_body = "大块头".into();
            p.voice_db = 97.0;
        });
        assert_eq!(
            classify_mother(&mother, TargetMode::Perfect),
            Some(MotherClass::Other)
        );
        assert_eq!(
            classify_mother(&mother, TargetMode::Medal),
            Some(MotherClass::DaWan)
        );
        let weak = pet(|p| p.gender = PetGender::Female);
        assert_eq!(
            classify_mother(&weak, TargetMode::Perfect),
            Some(MotherClass::Other)
        );
        assert_eq!(classify_mother(&base_pet(), TargetMode::Perfect), None);
        let unknown = pet(|p| p.gender = PetGender::Unknown);
        assert_eq!(classify_mother(&unknown, TargetMode::Perfect), None);
    }

    #[test]
    fn better_mother_class_ranks_and_is_pet_grade() {
        assert_eq!(
            better_mother_class(Some(MotherClass::Other), Some(MotherClass::XiaoCu)),
            Some(MotherClass::XiaoCu)
        );
        assert_eq!(
            better_mother_class(Some(MotherClass::DaCu), Some(MotherClass::DaWan)),
            Some(MotherClass::DaWan)
        );
        assert_eq!(
            better_mother_class(None, Some(MotherClass::Other)),
            Some(MotherClass::Other)
        );
        assert_eq!(better_mother_class(None, None), None);
        assert!(is_pet_grade(Some(MotherClass::XiaoWan)));
        assert!(is_pet_grade(Some(MotherClass::DaCu)));
        assert!(!is_pet_grade(Some(MotherClass::Other)));
        assert!(!is_pet_grade(None));
    }

    // ───────────── 单牌 / 目标奖牌计数 ─────────────

    #[test]
    fn single_medals_and_matching() {
        let bigOnly = pet(|p| {
            p.medal_body = "大块头".into();
            p.voice_db = 90.0;
            p.height_percent = Some(80.0);
            p.weight_percent = Some(99.0);
        });
        let fullSweet = pet(|p| {
            p.voice_db = 100.0;
            p.height_percent = Some(50.0);
            p.weight_percent = Some(50.0);
        });
        let fullRough = pet(|p| {
            p.voice_db = -100.0;
            p.height_percent = Some(60.0);
            p.weight_percent = Some(60.0);
        });
        let smallSweet = pet(|p| {
            p.medal_body = "小不点".into();
            p.voice_db = 96.0;
        });
        let smallRough = pet(|p| {
            p.medal_body = "小不点".into();
            p.voice_db = -96.0;
        });

        assert_eq!(single_medals_of_pet(&bigOnly), vec![SingleMedal::BigBody]);
        assert!(matches_single_medal(&bigOnly, SingleMedal::BigBody));
        assert!(!matches_single_medal(&bigOnly, SingleMedal::SmallBody));
        assert!(!matches_single_medal(&bigOnly, SingleMedal::SweetVoice));
        assert_eq!(
            single_medals_of_pet(&fullSweet),
            vec![SingleMedal::SweetVoice, SingleMedal::Plus100]
        );
        assert_eq!(
            single_medals_of_pet(&fullRough),
            vec![SingleMedal::GruffVoice, SingleMedal::Minus100]
        );
        assert!(matches_single_medal(&fullSweet, SingleMedal::Plus100));
        assert!(matches_single_medal(&fullSweet, SingleMedal::SweetVoice));
        assert!(!matches_single_medal(&fullRough, SingleMedal::Plus100));
        assert!(matches_single_medal(&fullRough, SingleMedal::Minus100));
        assert!(matches_single_medal(&fullRough, SingleMedal::GruffVoice));
        assert_eq!(
            single_medals_of_pet(&smallSweet),
            vec![SingleMedal::SmallBody, SingleMedal::SweetVoice]
        );
        assert_eq!(
            single_medals_of_pet(&smallRough),
            vec![SingleMedal::SmallBody, SingleMedal::GruffVoice]
        );
        assert!(matches_single_medal(&smallRough, SingleMedal::GruffVoice));
        assert!(!matches_single_medal(&smallRough, SingleMedal::Minus100));
        assert_eq!(single_medals_of_pet(&base_pet()), Vec::<SingleMedal>::new());
    }

    #[test]
    fn voice_option_boundaries() {
        assert!(matches_voice_option(100.0, "+100"));
        assert!(!matches_voice_option(99.9, "+100"));
        assert!(matches_voice_option(-100.0, "-100"));
        assert!(!matches_voice_option(-99.9, "-100"));
        assert!(matches_voice_option(96.0, "婉转声"));
        assert!(matches_voice_option(100.0, "婉转声"));
        assert!(!matches_voice_option(95.9, "婉转声"));
        assert!(!matches_voice_option(-96.0, "婉转声"));
        assert!(matches_voice_option(-96.0, "粗嗓门"));
        assert!(!matches_voice_option(-95.9, "粗嗓门"));
        assert!(!matches_voice_option(0.0, "不存在"));
        assert!(!matches_voice_option(100.0, "不存在"));
    }

    #[test]
    fn target_grade_matching_keeps_single_and_combo_separate() {
        let bigOnly = pet(|p| {
            p.medal_body = "大块头".into();
            p.voice_db = 90.0;
        });
        let combo = pet(|p| {
            p.medal_body = "大块头".into();
            p.voice_db = 98.0;
            p.height_percent = Some(80.0);
            p.weight_percent = Some(99.0);
        });
        assert!(matches_target_grade(
            &bigOnly,
            TargetGrade::Single(SingleMedal::BigBody),
            TargetMode::Single
        ));
        assert!(!matches_target_grade(
            &bigOnly,
            TargetGrade::Single(SingleMedal::SmallBody),
            TargetMode::Single
        ));
        assert!(!matches_target_grade(
            &bigOnly,
            TargetGrade::Single(SingleMedal::SweetVoice),
            TargetMode::Single
        ));
        assert!(matches_target_grade(
            &combo,
            TargetGrade::Grade(PetGrade::DaWan),
            TargetMode::Medal
        ));
        assert!(!matches_target_grade(
            &combo,
            TargetGrade::Grade(PetGrade::DaWan),
            TargetMode::Perfect
        ));
        assert!(matches_target_grade(
            &combo,
            TargetGrade::Single(SingleMedal::SweetVoice),
            TargetMode::Perfect
        ));
        assert!(!matches_target_grade(
            &combo,
            TargetGrade::Single(SingleMedal::Plus100),
            TargetMode::Medal
        ));

        let big = TargetGrade::Single(SingleMedal::BigBody);
        let sweet = TargetGrade::Single(SingleMedal::SweetVoice);
        let plus = TargetGrade::Single(SingleMedal::Plus100);
        let grade = TargetGrade::Grade(PetGrade::XiaoCu);
        assert_eq!(target_body_of_grade(big), Some(TargetBody::Big));
        assert_eq!(target_body_of_grade(grade), Some(TargetBody::Small));
        assert_eq!(target_body_of_grade(sweet), None);
        assert_eq!(target_voice_of_grade(plus), Some("+100"));
        assert_eq!(target_voice_of_grade(grade), Some("粗嗓门"));
        assert_eq!(target_voice_of_grade(big), None);
    }

    #[test]
    fn count_target_medals_single_medal_and_perfect_with_gender() {
        let fullSweetMale = pet(|p| {
            p.gender = PetGender::Male;
            p.medal_body = "大块头".into();
            p.voice_db = 100.0;
            p.weight_percent = Some(100.0);
        });
        let fullSweetFemale = pet(|p| {
            p.gender = PetGender::Female;
            p.medal_body = "大块头".into();
            p.voice_db = 100.0;
            p.weight_percent = Some(100.0);
        });
        let bigOnlyMale = pet(|p| {
            p.gender = PetGender::Male;
            p.medal_body = "大块头".into();
            p.voice_db = 80.0;
            p.weight_percent = Some(100.0);
        });
        let smallRoughFemale = pet(|p| {
            p.gender = PetGender::Female;
            p.medal_body = "小不点".into();
            p.voice_db = -96.0;
            p.weight_percent = Some(0.0);
        });
        let list = [
            fullSweetMale,
            fullSweetFemale,
            bigOnlyMale,
            smallRoughFemale,
        ];

        let single = count_target_medals(&list, TargetMode::Single, None);
        assert_eq!(single.big_body, 3);
        assert_eq!(single.small_body, 1);
        assert_eq!(single.sweet_voice, 2);
        assert_eq!(single.plus_100, 2);
        assert_eq!(single.gruff_voice, 1);
        assert_eq!(single.minus_100, 0);
        assert_eq!(
            count_target_medals(&list, TargetMode::Single, Some(PetGender::Male)).big_body,
            2
        );

        let medal = count_target_medals(&list, TargetMode::Medal, None);
        assert_eq!(medal.da_wan, 2);
        assert_eq!(medal.xiao_cu, 1);
        assert_eq!(medal.da_cu, 0);
        assert_eq!(medal.xiao_wan, 0);
        let medal_female = count_target_medals(&list, TargetMode::Medal, Some(PetGender::Female));
        assert_eq!(
            (
                medal_female.da_wan,
                medal_female.xiao_cu,
                medal_female.da_cu
            ),
            (1, 1, 0)
        );

        let perfect = count_target_medals(&list, TargetMode::Perfect, None);
        assert_eq!(perfect.da_wan, 2);
        assert_eq!(perfect.xiao_cu, 0);
    }

    // ───────────── 标签索引 / 筛选 / 分面 ─────────────

    #[test]
    fn tag_index_core_kinds_and_fixed_zero_tags() {
        let owned = vec![
            pet(|p| {
                p.account = "账号A".into();
                p.nature = "固执".into();
                p.medal_body = "大块头".into();
                p.voice_db = 100.0;
                p.height_percent = Some(100.0);
                p.weight_percent = Some(100.0);
            }),
            pet(|p| {
                p.account = "账号B".into();
                p.nature = "胆小".into();
                p.medal_body = "小不点".into();
                p.voice_db = -96.0;
                p.height_percent = Some(0.0);
                p.weight_percent = Some(0.0);
            }),
            pet(|p| {
                p.account = "账号A".into();
                p.nature = "固执".into();
                p.gender = PetGender::Female;
                p.medal_body = "大块头".into();
                p.voice_db = 96.0;
                p.height_percent = Some(99.9);
                p.weight_percent = Some(99.9);
            }),
        ];
        let ctx = build_tag_index(&owned, &species_map(&fixture_species()), &egg_names());
        assert_eq!(ctx.tags.len(), 20);
        assert_eq!(ctx.index.get("body:大块头"), Some(&vec![0, 2]));
        assert_eq!(ctx.index.get("body:小不点"), Some(&vec![1]));
        assert_eq!(ctx.index.get("body:满体重"), Some(&vec![0]));
        assert_eq!(ctx.index.get("body:零体重"), Some(&vec![1]));
        assert_eq!(ctx.index.get("body:满身高"), Some(&vec![0]));
        assert_eq!(ctx.index.get("body:零身高"), Some(&vec![1]));
        assert!(ctx
            .index
            .get("body:满身高")
            .unwrap()
            .iter()
            .all(|&i| i != 2));
        assert_eq!(ctx.index.get("voice:婉转声"), Some(&vec![0, 2]));
        assert_eq!(ctx.index.get("voice:+100"), Some(&vec![0]));
        assert_eq!(ctx.index.get("voice:-100"), Some(&Vec::<usize>::new()));
        assert_eq!(ctx.tag_counts.get("voice:-100"), Some(&0));
        assert_eq!(ctx.index.get("voice:粗嗓门"), Some(&vec![1]));
        assert_eq!(ctx.index.get("gender:公"), Some(&vec![0, 1]));
        assert_eq!(ctx.index.get("gender:母"), Some(&vec![2]));
        assert_eq!(ctx.index.get("account:账号A"), Some(&vec![0, 2]));
        assert_eq!(ctx.index.get("account:账号B"), Some(&vec![1]));
        assert_eq!(ctx.index.get("nature:固执"), Some(&vec![0, 2]));
        assert_eq!(ctx.index.get("nature:胆小"), Some(&vec![1]));

        // 固定标签全部存在且按 StateEnum 顺序排好
        let ids: Vec<&str> = ctx.tags.iter().map(|t| t.id.as_str()).collect();
        let fixed = [
            "body:大块头",
            "body:小不点",
            "body:满体重",
            "body:零体重",
            "body:满身高",
            "body:零身高",
            "voice:婉转声",
            "voice:+100",
            "voice:-100",
            "voice:粗嗓门",
            "gender:公",
            "gender:母",
            "shiny:炫彩",
            "shiny:异色",
            "shiny:异色炫彩",
        ];
        for id in fixed {
            assert!(ids.contains(&id), "missing {id}");
        }
        assert!(ids.contains(&"account:账号A") && ids.contains(&"nature:胆小"));
    }

    #[test]
    fn egg_group_gender_unknown_and_nature_tags() {
        let owned = vec![
            pet(|p| {
                p.game_id = 101;
            }),
            pet(|p| {
                p.game_id = 102;
            }),
            pet(|p| {
                p.game_id = 103;
            }),
            pet(|p| {
                p.game_id = 104;
                p.gender = PetGender::Female;
            }),
            pet(|p| {
                p.game_id = 105;
                p.gender = PetGender::Unknown;
                p.nature = "".into();
            }),
            pet(|p| {
                p.game_id = 999;
                p.nature = "勇敢".into();
            }),
        ];
        let ctx = build_tag_index(&owned, &species_map(&fixture_species()), &egg_names());
        assert_eq!(ctx.index.get("eggGroup:5"), Some(&vec![1, 3, 4]));
        assert_eq!(ctx.index.get("eggGroup:6"), Some(&vec![1]));
        assert_eq!(ctx.index.get("eggGroup:2"), Some(&vec![0]));
        assert_eq!(ctx.index.get("eggGroup:1"), None);
        assert_eq!(ctx.tag_counts.get("eggGroup:1"), None);
        let labels: HashMap<&str, &str> = ctx
            .tags
            .iter()
            .map(|t| (t.id.as_str(), t.label.as_str()))
            .collect();
        assert_eq!(labels.get("eggGroup:5"), Some(&"飞鸟组"));
        assert_eq!(labels.get("eggGroup:6"), Some(&"昆虫组"));
        assert_eq!(labels.get("eggGroup:2"), Some(&"巨灵组"));
        assert_eq!(ctx.index.get("gender:母"), Some(&vec![3]));
        assert_eq!(ctx.index.get("gender:公"), Some(&vec![0, 1, 2, 5]));
        assert!(ctx
            .tags
            .iter()
            .any(|t| t.id == "account:账号A" && t.label == "账号A"));
        // 原 TS 对空性格也加 `nature:` 标签，这里保持一致（固执 / 空 / 勇敢）
        assert_eq!(
            ctx.tags
                .iter()
                .filter(|t| t.kind == TagKind::Nature)
                .count(),
            3
        );
        assert!(ctx.index.contains_key("nature:勇敢"));
    }

    #[test]
    fn shiny_tags_use_true_shiny_identity() {
        let mut normal = fixture_species()[0].clone();
        normal.game_id = 201;
        let disabled = Species {
            game_id: 202,
            has_shiny: Some(false),
            ..normal.clone()
        };
        let mut regional = normal.clone();
        regional.game_id = 204;
        regional.egg_game_id = Some(204);
        let mut lord = normal.clone();
        lord.game_id = 205;
        lord.egg_game_id = None;
        lord.is_lord_evolution = Some(true);
        let list = vec![normal.clone(), disabled.clone(), regional, lord];
        let owned = vec![
            pet(|p| {
                p.game_id = 201;
                p.is_shiny = true;
                p.is_colorful = Some(true);
            }),
            pet(|p| {
                p.game_id = 202;
                p.is_shiny = false;
                p.is_colorful = Some(true);
            }),
            pet(|p| {
                p.game_id = 201;
                p.is_shiny = true;
                p.is_colorful = Some(false);
            }),
            pet(|p| {
                p.game_id = 204;
                p.is_shiny = true;
                p.is_colorful = Some(false);
            }),
            pet(|p| {
                p.game_id = 205;
                p.is_shiny = true;
                p.is_colorful = Some(true);
            }),
            pet(|p| {
                p.game_id = 201;
                p.is_shiny = false;
                p.is_colorful = Some(false);
            }),
            pet(|p| {
                p.game_id = 202;
                p.is_shiny = true;
            }),
            pet(|p| {
                p.game_id = 999;
                p.is_shiny = true;
                p.is_colorful = Some(true);
            }),
        ];
        let ctx = build_tag_index(&owned, &species_map(&list), &egg_names());
        assert_eq!(ctx.index.get("shiny:炫彩"), Some(&vec![0, 1, 4, 7]));
        assert_eq!(ctx.index.get("shiny:异色"), Some(&vec![0, 2, 3, 7]));
        assert_eq!(ctx.index.get("shiny:异色炫彩"), Some(&vec![0, 7]));
        assert_eq!(ctx.tag_counts.get("shiny:异色炫彩"), Some(&2));
    }

    #[test]
    fn filter_by_tags_unions_within_kind_and_intersects_across_kinds() {
        let owned = vec![
            pet(|p| {
                p.medal_body = "大块头".into();
                p.voice_db = 100.0;
            }),
            pet(|p| {
                p.gender = PetGender::Female;
                p.medal_body = "大块头".into();
                p.voice_db = 96.0;
                p.height_percent = Some(100.0);
                p.weight_percent = Some(95.0);
            }),
            pet(|p| {
                p.gender = PetGender::Female;
                p.voice_db = 90.0;
            }),
        ];
        let ctx = build_tag_index(&owned, &species_map(&fixture_species()), &egg_names());
        let f = |list: &[&str]| filter_by_tags(&ctx.index, &ids(list));
        assert_eq!(f(&[]), Vec::<usize>::new());
        assert_eq!(f(&["body:大块头"]), vec![0, 1]);
        assert_eq!(f(&["gender:母", "body:大块头"]), vec![1]);
        assert_eq!(f(&["body:大块头", "body:满身高"]), vec![0, 1]);
        assert_eq!(f(&["body:大块头", "body:满身高", "voice:+100"]), vec![0]);
        assert_eq!(f(&["body:大块头", "voice:+100"]), vec![0]);
        assert_eq!(f(&["body:大块头", "gender:母"]), vec![1]);
        assert_eq!(f(&["gender:母", "gender:公"]), vec![0, 1, 2]);
        assert_eq!(f(&["不存在的标签"]), Vec::<usize>::new());
        assert_eq!(f(&["不存在的标签", "voice:+100"]), Vec::<usize>::new());
        assert_eq!(f(&["body:大块头", "不存在的标签"]), Vec::<usize>::new());
    }

    #[test]
    fn facet_counts_respect_other_kinds_and_intersecting_kind() {
        let owned = vec![
            pet(|p| {
                p.account = "账号A".into();
                p.nature = "固执".into();
                p.medal_body = "大块头".into();
                p.voice_db = 100.0;
                p.weight_percent = Some(100.0);
            }),
            pet(|p| {
                p.account = "账号B".into();
                p.nature = "固执".into();
                p.medal_body = "小不点".into();
                p.voice_db = -96.0;
                p.weight_percent = Some(0.0);
            }),
            pet(|p| {
                p.account = "账号A".into();
                p.nature = "胆小".into();
                p.medal_body = "大块头".into();
                p.voice_db = 96.0;
                p.height_percent = Some(99.9);
            }),
        ];
        let ctx = build_tag_index(&owned, &species_map(&fixture_species()), &egg_names());
        let sel = ids(&["account:账号A"]);
        let facet = compute_facet_counts(&ctx.index, &sel, None, None);
        assert_eq!(facet.get("account:账号A"), Some(&2));
        assert_eq!(facet.get("account:账号B"), Some(&1));
        assert_eq!(facet.get("body:大块头"), Some(&2));
        assert_eq!(facet.get("body:小不点"), Some(&0));
        assert_eq!(facet.get("voice:+100"), Some(&1));

        let sel2 = ids(&["body:大块头"]);
        let facet2 = compute_facet_counts(&ctx.index, &sel2, None, None);
        assert_eq!(facet2.get("body:大块头"), Some(&2));
        assert_eq!(facet2.get("account:账号A"), Some(&2));
        assert_eq!(facet2.get("account:账号B"), Some(&0));
        assert_eq!(facet2.get("voice:+100"), Some(&1));
        assert_eq!(facet2.get("gender:母"), Some(&0));

        let facet_within = compute_facet_counts(&ctx.index, &[], Some(&[0]), None);
        assert_eq!(facet_within.get("gender:公"), Some(&1));
        assert_eq!(facet_within.get("gender:母"), Some(&0));
        assert_eq!(facet_within.get("nature:固执"), Some(&1));

        // 指定 voice 类内取交集：选了 +100（实际只有 0 号），但只按 voice 时不影响其它类别；
        // 把 nature 选成固执，再看 account：只按其它类别条件取交集。
        let facet3 = compute_facet_counts(&ctx.index, &ids(&["voice:+100"]), None, None);
        assert_eq!(facet3.get("gender:公"), Some(&1));
        let facet4 = compute_facet_counts(
            &ctx.index,
            &ids(&["account:账号A", "body:大块头"]),
            None,
            None,
        );
        assert_eq!(facet4.get("gender:公"), Some(&2));
        assert_eq!(facet4.get("voice:婉转声"), Some(&2));

        let inter = compute_facet_counts(
            &ctx.index,
            &ids(&["body:大块头", "body:小不点"]),
            None,
            Some("body"),
        );
        assert_eq!(inter.get("body:大块头"), Some(&2));
        assert_eq!(inter.get("voice:+100"), Some(&0));
    }

    #[test]
    fn facet_counts_intersecting_kind_takes_intersection_within_kind() {
        let owned = vec![
            pet(|p| {
                p.account = "账号A".into();
                p.medal_body = "大块头".into();
                p.voice_db = 100.0;
                p.weight_percent = Some(100.0);
            }),
            pet(|p| {
                p.account = "账号A".into();
                p.medal_body = "小不点".into();
                p.voice_db = -96.0;
                p.weight_percent = Some(0.0);
            }),
            pet(|p| {
                p.account = "账号B".into();
                p.medal_body = "大块头".into();
                p.nature = "固执".into();
                p.voice_db = 90.0;
            }),
        ];
        let ctx = build_tag_index(&owned, &species_map(&fixture_species()), &egg_names());
        // 交集 body 两标签 = 空，但其它类别（account）按并集正常计
        let c = compute_facet_counts(
            &ctx.index,
            &ids(&["body:大块头", "body:小不点"]),
            None,
            Some("body"),
        );
        assert_eq!(c.get("body:大块头"), Some(&2));
        assert_eq!(c.get("voice:+100"), Some(&0));
        // 两个 body 标签在通常模式取并集，但 +account:账号A 限定后：账号A 有 0,1，并集余 covered
        let union = compute_facet_counts(
            &ctx.index,
            &ids(&["account:账号A", "body:大块头"]),
            None,
            None,
        );
        assert_eq!(union.get("gender:公"), Some(&1));
        assert_eq!(union.get("gender:母"), Some(&0));
        assert_eq!(union.get("nature:固执"), Some(&1));
    }

    // ───────────── 搜索索引 ─────────────

    #[test]
    fn chain_and_egg_search_indexes() {
        let fire1 = Species {
            evolution_id: Some("evo_fire".into()),
            ..s(1, "火花", "005", &[2], Some(3003))
        };
        let fire2 = Species {
            evolution_id: Some("evo_fire".into()),
            ..s(2, "焰火", "007", &[2], Some(3003))
        };
        let fire3 = Species {
            evolution_id: Some("evo_fire".into()),
            ..s(3, "火神", "009", &[2], Some(3003))
        };
        let solo = s(9001, "独行兽", "900", &[2], None);
        let egg_chain_member = s(3006, "火神", "009", &[2], Some(3003));
        let catalog = vec![fire1, fire2, fire3, solo.clone(), egg_chain_member];
        let chain_idx = build_chain_search_index(&catalog);
        let text = chain_idx.get("evo_fire").unwrap();
        assert!(text.contains("火花") && text.contains("焰火") && text.contains("火神"));
        assert!(text.contains("007"));
        assert!(chain_idx.get("k9001").unwrap().contains("独行兽"));
        assert_eq!(chain_key_of(Some(&catalog[0]), 1), "evo_fire");
        assert_eq!(chain_key_of(Some(&solo), 9001), "k9001");
        assert_eq!(chain_key_of(None, 3), "3");

        let egg_idx = build_egg_search_index(&catalog);
        let text = egg_idx.get("egg:3003").unwrap();
        assert!(text.contains("火花"));
        assert!(text.contains("焰火"));
        assert!(text.contains("火神"));
        assert!(text.contains("009"));
        let fire1_egg = s(1, "火花", "005", &[2], Some(1));
        let fire2_egg = s(2, "焰火", "007", &[2], Some(2));
        let idx2 = build_egg_search_index(&[fire1_egg, fire2_egg]);
        assert!(idx2.get("egg:1").unwrap().contains("火花"));
        assert!(!idx2.get("egg:1").unwrap().contains("焰火"));
        assert!(idx2.get("egg:2").unwrap().contains("焰火"));
    }

    // ───────────── 母本按蛋分组 / 计划达成 ─────────────

    #[test]
    fn group_mothers_by_egg_basic_and_quality() {
        let owned = vec![
            pet(|p| {
                p.medal_body = "大块头".into();
                p.voice_db = 100.0;
            }),
            pet(|p| {
                p.gender = PetGender::Female;
                p.game_id = 102;
                p.voice_db = 96.0;
            }),
            pet(|p| {
                p.gender = PetGender::Female;
                p.voice_db = 100.0;
                p.medal_body = "大块头".into();
                p.height_percent = Some(100.0);
            }),
        ];
        let groups = group_mothers_by_egg(
            &owned,
            &species_map(&fixture_species()),
            &fixture_species(),
            TargetMode::Perfect,
        );
        let egg101 = groups.iter().find(|g| g.chain_key == "egg:101").unwrap();
        assert!(egg101.collected && egg101.quality);
        assert_eq!(egg101.mother_class, Some(MotherClass::DaWan));
        assert_eq!(egg101.member_indexes, vec![0, 2]);
        assert_eq!(egg101.egg_groups, vec![2]);
        assert_eq!(egg101.form_label, "甲");
        assert_eq!(egg101.number, "001");
        assert_eq!(egg101.egg_game_id, 101);
        let egg102 = groups.iter().find(|g| g.chain_key == "egg:102").unwrap();
        assert!(egg102.collected && !egg102.quality);
        assert_eq!(egg102.mother_class, Some(MotherClass::Other));
        assert_eq!(egg102.egg_groups, vec![5, 6]);
        let egg104 = groups.iter().find(|g| g.chain_key == "egg:104").unwrap();
        assert!(!egg104.collected && !egg104.quality);
        assert_eq!(egg104.member_indexes, Vec::<usize>::new());
        // 母本按档位排前：大婉 → 其他；未收集的 None 最后（稳定保留 103,104）
        assert_eq!(groups[0].chain_key, "egg:101");
        assert_eq!(groups[1].chain_key, "egg:102");
        let keys: Vec<&str> = groups.iter().map(|g| g.chain_key.as_str()).collect();
        assert_eq!(keys, vec!["egg:101", "egg:102", "egg:103", "egg:104"]);
        // 更早未档母本不入组，不算 collected
        let onlyWeak = vec![pet(|p| {
            p.gender = PetGender::Female;
            p.voice_db = 96.0;
        })];
        let g = group_mothers_by_egg(
            &onlyWeak,
            &species_map(&fixture_species()),
            &fixture_species(),
            TargetMode::Perfect,
        );
        let egg101 = g.iter().find(|x| x.chain_key == "egg:101").unwrap();
        assert!(egg101.collected && !egg101.quality);
    }

    #[test]
    fn group_mothers_quality_uses_best_class_and_medal_mode() {
        let one = vec![pet(|p| {
            p.gender = PetGender::Female;
            p.medal_body = "大块头".into();
            p.voice_db = 97.0;
        })];
        let medal = group_mothers_by_egg(
            &one,
            &species_map(&fixture_species()),
            &fixture_species(),
            TargetMode::Medal,
        );
        let g = medal.iter().find(|x| x.chain_key == "egg:101").unwrap();
        assert!(g.collected && g.quality);
        assert_eq!(g.mother_class, Some(MotherClass::DaWan));
        let perfect = group_mothers_by_egg(
            &one,
            &species_map(&fixture_species()),
            &fixture_species(),
            TargetMode::Perfect,
        );
        let g = perfect.iter().find(|x| x.chain_key == "egg:101").unwrap();
        assert!(g.collected && !g.quality);
        assert_eq!(g.mother_class, Some(MotherClass::Other));
        // 同蛋两只母本取更好档位
        let pair = vec![
            pet(|p| {
                p.gender = PetGender::Female;
                p.medal_body = "小不点".into();
                p.voice_db = 97.0;
            }),
            pet(|p| {
                p.gender = PetGender::Female;
                p.medal_body = "大块头".into();
                p.voice_db = 98.0;
            }),
        ];
        let g = group_mothers_by_egg(
            &pair,
            &species_map(&fixture_species()),
            &fixture_species(),
            TargetMode::Medal,
        );
        let egg = g.iter().find(|x| x.chain_key == "egg:101").unwrap();
        assert_eq!(egg.mother_class, Some(MotherClass::DaWan));
        assert_eq!(egg.member_indexes, vec![0, 1]);
        assert!(egg.quality);
    }

    #[test]
    fn group_mothers_real_data_rules_and_unrepresented_forms() {
        // 异形态同蛋归组；四时形态各自成蛋；已进化成员归到蛋物种；无蛋血脉不入组
        let spring = s(201, "岚鸟", "020", &[5], Some(201));
        let spring_alt = Species {
            form: Some("春天的样子".into()),
            ..spring.clone()
        };
        let summer = Species {
            form: Some("夏天的样子".into()),
            ..s(202, "岚鸟", "020", &[5], Some(202))
        };
        let owned = vec![
            pet(|p| {
                p.game_id = 201;
                p.gender = PetGender::Female;
                p.medal_body = "大块头".into();
                p.voice_db = 100.0;
            }),
            pet(|p| {
                p.game_id = 201;
                p.gender = PetGender::Female;
            }),
            pet(|p| {
                p.game_id = 202;
                p.gender = PetGender::Male;
            }),
        ];
        let catalog = vec![spring.clone(), spring_alt, summer.clone()];
        let groups = group_mothers_by_egg(
            &owned,
            &species_map(&catalog),
            &catalog,
            TargetMode::Perfect,
        );
        let keys: Vec<&str> = groups.iter().map(|g| g.chain_key.as_str()).collect();
        assert_eq!(keys, vec!["egg:201", "egg:202"]);
        assert_eq!(groups[0].member_indexes, vec![0, 1]);
        assert!(groups[0].collected);
        assert!(!groups[1].collected);

        // 已进化种 3006 归到 egg:3003（其蛋是本来的火花）
        let base = s(3003, "火花", "005", &[2], Some(3003));
        let evolved = s(3006, "火神", "009", &[2], Some(3003));
        let catalog2 = vec![base, evolved];
        let owned2 = vec![pet(|p| {
            p.game_id = 3006;
            p.gender = PetGender::Female;
            p.medal_body = "大块头".into();
            p.voice_db = 100.0;
        })];
        let groups = group_mothers_by_egg(
            &owned2,
            &species_map(&catalog2),
            &catalog2,
            TargetMode::Perfect,
        );
        let spark = groups.iter().find(|g| g.chain_key == "egg:3003").unwrap();
        assert_eq!(spark.form_label, "火花");
        assert_eq!(spark.member_indexes, vec![0]);
        assert!(groups.iter().all(|g| g.chain_key != "egg:3006"));

        // formGameId 不在此函数产生；eggGameId 为 None 的物种不出行
        let no_egg = s(303, "首领兽", "303", &[2], None);
        let owned3 = vec![pet(|p| {
            p.game_id = 303;
            p.gender = PetGender::Female;
        })];
        let groups = group_mothers_by_egg(
            &owned3,
            &species_map(&[no_egg.clone()]),
            &[no_egg],
            TargetMode::Perfect,
        );
        assert!(groups.is_empty());

        // catalog 非空 → 以图鉴为全集（未拥有也出现）；catalog 空 → 以 owned 为全集
        let catalog_all = vec![
            s(101, "A", "001", &[2], Some(101)),
            s(999, "Z 没人有", "999", &[5], Some(999)),
        ];
        let groups = group_mothers_by_egg(&[], &HashMap::new(), &catalog_all, TargetMode::Perfect);
        let keys: Vec<&str> = groups.iter().map(|g| g.chain_key.as_str()).collect();
        assert_eq!(keys, vec!["egg:101", "egg:999"]);
        let missing = groups.iter().find(|g| g.chain_key == "egg:999").unwrap();
        assert!(!missing.collected && !missing.quality);
        assert_eq!(missing.form_label, "Z 没人有");
        let groups_empty = group_mothers_by_egg(
            &owned,
            &species_map(&[spring_species(201, "岚鸟", "020", 5, Some(201), None)]),
            &[],
            TargetMode::Perfect,
        );
        // 入参 catalog 空时：由 owned 中取物种；只有 201 可见
        assert_eq!(
            groups_empty
                .iter()
                .map(|g| g.chain_key.as_str())
                .collect::<Vec<_>>(),
            vec!["egg:201"]
        );
    }

    fn spring_species(
        id: u32,
        name: &str,
        number: &str,
        group: i32,
        egg: Option<u32>,
        form: Option<&str>,
    ) -> Species {
        Species {
            form: form.map(str::to_string),
            ..s(id, name, number, &[group], egg)
        }
    }

    #[test]
    fn group_mothers_catalog_only_species_with_own_egg() {
        let dual = s(301, "双组兽", "301", &[9, 2], Some(301));
        let groups =
            group_mothers_by_egg(&[], &HashMap::new(), &[dual.clone()], TargetMode::Perfect);
        assert_eq!(groups[0].egg_groups, vec![2, 9]);
        assert_eq!(groups[0].egg_game_id, 301);
        let u = s(302, "未发现兽", "302", &[1, 2], Some(302));
        let groups = group_mothers_by_egg(&[], &HashMap::new(), &[u], TargetMode::Perfect);
        assert_eq!(groups[0].egg_groups, vec![2]);
        // 外部 species map 可以补齐 catalog 里没有的条目匹配
        let base = s(401, "单蛋兽", "401", &[2], Some(401));
        let map = species_map(&[base]);
        let owned401 = vec![pet(|p| p.game_id = 401)];
        let groups = group_mothers_by_egg(&owned401, &map, &[], TargetMode::Perfect);
        assert_eq!(groups[0].form_label, "单蛋兽");
        assert_eq!(groups[0].number, "401");
    }

    #[test]
    fn planned_achievements_only_planned_and_quality() {
        let owned = vec![
            pet(|p| {
                p.medal_body = "大块头".into();
                p.voice_db = 100.0;
            }),
            pet(|p| {
                p.gender = PetGender::Female;
                p.medal_body = "大块头".into();
                p.voice_db = 100.0;
            }),
            pet(|p| {
                p.gender = PetGender::Female;
                p.game_id = 102;
                p.voice_db = 96.0;
            }),
        ];
        let groups = group_mothers_by_egg(
            &owned,
            &species_map(&fixture_species()),
            &fixture_species(),
            TargetMode::Perfect,
        );
        let plan = ["egg:101", "egg:102", "egg:103", "egg:999"];
        let planned = planned_achievements(&groups, &plan);
        assert_eq!(planned.len(), 1);
        assert_eq!(planned[0].chain_key, "egg:101");
        assert!(planned_achievements(&groups, &[] as &[&str]).is_empty());
        assert!(planned_achievements(&groups, &["egg:104"]).is_empty());
    }
}
