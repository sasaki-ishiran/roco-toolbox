//! 抓包备份 / 家园快照解析（对应 `src/domain/parseBackup.ts` 与 `src/shared/bodySize.js` 的换算切片）。
//!
//! 与 TypeScript 口径逐项对齐：
//! - `parse_backup(raw, importedAt, species)`：校验顶层结构、清洗精灵/蛋仓/家园，缺失字段按 TS `as*` 口径回退；
//! - `parse_home_snapshot(value)`：只接受四类数组有内容的对象，坏条目逐条丢弃；
//! - `sanitize_raw_fields(value)`：只白名单保留 `bytes["14"]` 的 hex 字符串；
//! - 老抓包缺 `medalBody` / `weightPercent` / `heightPercent` 时按图鉴阈值与抓包克数/厘米补算。
//!
//! 与 TS 的已知表示差异：`gameId` 在 TS 是 number，这里 `OwnedPet.game_id` 仍是 `u32`
//! （仅接受非负整数物种 id；负数/小数 id 不在真实抓包口径内）。

use serde::{Deserialize, Serialize};
use serde_json::{Number, Value};

use crate::account_identity::account_key_of;
use crate::body_size::{body_medal_of, height_percent_of, weight_percent_of};
use crate::bonuses::individual_bonuses_of_item;
use crate::pet_filters::{OwnedPet, PetGender, RawFields, RawFieldsBytes};
use crate::species::{Species, SpeciesBodySize, SpeciesHeightSize};

// ───────────────────────────── 输出类型 ─────────────────────────────

/// 三维坐标。
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct HomePosition {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// 小窝类型；其它值归一为 `None`（序列化为 null）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NestType {
    Ordinary,
    Academy,
}

/// 家园小窝。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HomeNest {
    pub furniture_guid: String,
    pub config_id: f64,
    /// 非 ordinary/academy 时为 `None`，序列化为 `null`（键始终存在）。
    pub nest_type: Option<NestType>,
    pub nest_name: String,
    pub resident_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub room_id: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub room_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<HomePosition>,
}

/// 住户身上挂的小窝引用（无 `residentIds`）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HomeNestRef {
    pub furniture_guid: String,
    pub config_id: f64,
    pub nest_type: Option<NestType>,
    pub nest_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub room_id: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub room_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<HomePosition>,
}

/// 家园住户。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HomeResident {
    pub instance_id: String,
    pub base_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conf_id: Option<f64>,
    pub furniture_guid: String,
    pub actor_id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nature: Option<String>,
    /// 只保留 `"公"` / `"母"`，其余省略。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gender: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<HomePosition>,
    /// 没有小窝时为 `None`，序列化为 `null`（键始终存在）。
    pub nest: Option<HomeNestRef>,
}

/// 家园地上的蛋。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HomeEgg {
    pub actor_id: String,
    pub furniture_guid: String,
    /// 缺失时序列化为 `null`（键始终存在）。
    pub npc_config_id: Option<f64>,
}

/// 生蛋配对（一只母本 + 多只公本）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HomePair {
    pub female_actor_id: String,
    pub male_actor_ids: Vec<String>,
}

/// 快照类型。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SnapshotKind {
    Delta,
    Full,
}

/// 清洗后的家园场景快照。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeSnapshot {
    pub schema_version: u32,
    pub game_id: String,
    pub captured_at: String,
    pub home_level: Option<f64>,
    pub room_level: Option<f64>,
    pub residents: Vec<HomeResident>,
    pub nests: Vec<HomeNest>,
    pub lay_egg_couples: Vec<HomePair>,
    pub scene_eggs: Vec<HomeEgg>,
    pub couples_stale: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot_kind: Option<SnapshotKind>,
    /// 服务端配窝投影的来源（`patrol` / `rc-ingest`）；本机抓包快照没有该字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

/// 抓包蛋仓里的一颗蛋。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ParsedBackupEgg {
    pub pet_name: String,
    pub weight_grams: f64,
    pub obtained_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub external_egg_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instance_id: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub species_pet_id: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pet_conf_id: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_conf_id: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_ordinary: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_shiny: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub precious_egg_type: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub special_egg_conf_id: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub appearance_type: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extension_type: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub activity_egg_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nature: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub voice_db: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height_cm: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quantity: Option<f64>,
    /// 仍在孵化装置里（`rawDetailFields["4"] > 0`）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub incubating: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hatch_remaining_seconds: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub incubator_placed_at: Option<f64>,
}

/// 解析后的账号快照（`accountKey` 为派生字段）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ParsedAccountSnapshot {
    pub account_name: String,
    pub game_id: f64,
    pub account_key: String,
    pub exported_at: String,
    pub imported_at: String,
    pub pets: Vec<OwnedPet>,
    pub eggs: Vec<ParsedBackupEgg>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub egg_inventory_complete: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home: Option<HomeSnapshot>,
}

// ───────────────────────────── JS 值语义辅助 ─────────────────────────────

fn get<'a>(record: &'a Value, key: &str) -> Option<&'a Value> {
    record.as_object().and_then(|map| map.get(key))
}

/// TS `asRecord`：`typeof value === 'object' && value !== null`（数组也算 record）。
fn as_record(value: Option<&Value>) -> Option<&Value> {
    match value {
        Some(v) if v.is_object() || v.is_array() => Some(v),
        _ => None,
    }
}

fn as_string(value: Option<&Value>, fallback: &str) -> String {
    match value {
        Some(Value::String(s)) => s.clone(),
        _ => fallback.to_string(),
    }
}

fn as_number(value: Option<&Value>, fallback: f64) -> f64 {
    match value {
        Some(Value::Number(n)) => n.as_f64().filter(|v| v.is_finite()).unwrap_or(fallback),
        _ => fallback,
    }
}

fn as_boolean(value: Option<&Value>) -> bool {
    matches!(value, Some(Value::Bool(true)))
}

fn as_optional_string(value: Option<&Value>) -> Option<String> {
    match value {
        Some(Value::String(s)) => Some(s.clone()),
        _ => None,
    }
}

fn as_optional_number(value: Option<&Value>) -> Option<f64> {
    match value {
        Some(Value::Number(n)) => n.as_f64().filter(|v| v.is_finite()),
        _ => None,
    }
}

fn as_position(value: Option<&Value>) -> Option<HomePosition> {
    let item = as_record(value)?;
    let x = as_optional_number(get(item, "x"))?;
    let y = as_optional_number(get(item, "y"))?;
    let z = as_optional_number(get(item, "z"))?;
    Some(HomePosition { x, y, z })
}

fn as_nest_type(value: Option<&Value>) -> Option<NestType> {
    match value {
        Some(Value::String(s)) if s == "ordinary" => Some(NestType::Ordinary),
        Some(Value::String(s)) if s == "academy" => Some(NestType::Academy),
        _ => None,
    }
}

/// JS `String(value)` 的最小子集（用于 `residentIds` / `maleActorIds` 的逐项转换）。
fn js_string(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(u) = n.as_u64() {
                u.to_string()
            } else {
                let f = n.as_f64().unwrap_or(0.0);
                if f.fract() == 0.0 && f.abs() < 1e21 {
                    format!("{}", f as i128)
                } else {
                    format!("{f}")
                }
            }
        }
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".to_string(),
        Value::Array(items) => items
            .iter()
            .map(|item| match item {
                Value::Null => String::new(),
                other => js_string(other),
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".to_string(),
    }
}

fn id_list(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .map(js_string)
            .filter(|id| !id.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}

/// JS `Number(string)` 的常用子集：首尾空白、空串 0、Infinity/NaN、十六/二/八进制、`.5`/`1.`。
fn js_number_from_str(input: &str) -> f64 {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return 0.0;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower == "infinity" || lower == "+infinity" {
        return f64::INFINITY;
    }
    if lower == "-infinity" {
        return f64::NEG_INFINITY;
    }
    if lower == "nan" || lower == "+nan" || lower == "-nan" {
        return f64::NAN;
    }
    for (prefix, radix) in [("0x", 16u32), ("0b", 2), ("0o", 8)] {
        if lower.starts_with(prefix) {
            let digits = &lower[2..];
            if digits.is_empty() {
                return f64::NAN;
            }
            let mut value = 0.0_f64;
            for c in digits.chars() {
                match c.to_digit(radix) {
                    Some(d) => value = value * radix as f64 + d as f64,
                    None => return f64::NAN,
                }
            }
            return value;
        }
    }
    let mut text = trimmed.to_string();
    if text.starts_with('+') {
        text.remove(0);
    }
    if text.starts_with('.') {
        text.insert(0, '0');
    }
    if text.ends_with('.') {
        text.push('0');
    }
    // Rust 的 parse 接受 "inf"/"infinity"/"NaN"，而 JS Number("inf") 是 NaN。
    if text
        .chars()
        .any(|c| c.is_ascii_alphabetic() && c != 'e' && c != 'E')
    {
        return f64::NAN;
    }
    text.parse::<f64>().unwrap_or(f64::NAN)
}

/// JS `Number(value ?? 0)` 的最小子集。
fn js_number_coerced(value: Option<&Value>) -> f64 {
    match value {
        None | Some(Value::Null) => 0.0,
        Some(Value::Bool(true)) => 1.0,
        Some(Value::Bool(false)) => 0.0,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => js_number_from_str(s),
        Some(Value::Array(items)) => match items.as_slice() {
            [] => 0.0,
            [Value::String(s)] => js_number_from_str(s),
            [other] => js_number_coerced(Some(other)),
            _ => f64::NAN,
        },
        Some(Value::Object(_)) => f64::NAN,
    }
}

fn is_safe_integer(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Number(n)) => match n.as_f64() {
            Some(f) if f.is_finite() && f.fract() == 0.0 && f.abs() <= 9_007_199_254_740_991.0 => {
                true
            }
            _ => false,
        },
        _ => false,
    }
}

/// JS 严格相等 `===`：两边都必须是 number 且数值相等。
fn strict_number_eq(left: Option<&Value>, right: Option<&Value>) -> bool {
    match (left, right) {
        (Some(Value::Number(a)), Some(Value::Number(b))) => match (a.as_f64(), b.as_f64()) {
            (Some(x), Some(y)) => x == y,
            _ => false,
        },
        _ => false,
    }
}

/// 抓包蛋的 `rawDetailFields` 是按 protobuf 字段号分组的数组（如 `{ "4": [86072], "5": [1797433002] }`）。
fn detail_field_number(raw_detail_fields: Option<&Value>, field: &str) -> Option<f64> {
    let detail = as_record(raw_detail_fields)?;
    let raw = get(detail, field)?;
    let list: Vec<&Value> = match raw {
        Value::Array(items) => items.iter().collect(),
        other => vec![other],
    };
    for item in list {
        let number = match item {
            Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
            Value::String(s) if !s.trim().is_empty() => js_number_from_str(s),
            _ => f64::NAN,
        };
        if number.is_finite() {
            return Some(number);
        }
    }
    None
}

// ───────────────────────────── sanitizeRawFields ─────────────────────────────

/// 三维原始字段清洗：只白名单保留 `bytes["14"]` 的非空字符串；没有则返回 `None`（不写空壳字段）。
pub fn sanitize_raw_fields(value: Option<&Value>) -> Option<RawFields> {
    let record = as_record(value)?;
    let bytes = as_record(get(record, "bytes"))?;
    let raw = get(bytes, "14")?;
    let list: Vec<String> = match raw {
        Value::Array(items) => items.iter().collect(),
        other => vec![other],
    }
    .into_iter()
    .filter_map(|item| match item {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        _ => None,
    })
    .collect();
    if list.is_empty() {
        return None;
    }
    Some(RawFields {
        bytes: RawFieldsBytes { field14: list },
    })
}

// ───────────────────────────── parseHomeSnapshot ─────────────────────────────

/// 家园快照清洗：四类数组（住户/小窝/配对/地上的蛋）全空 → `None`；坏条目逐条丢弃。
pub fn parse_home_snapshot(value: Option<&Value>) -> Option<HomeSnapshot> {
    let raw = as_record(value)?;
    let array_of = |key: &str| -> Vec<&Value> {
        match get(raw, key) {
            Some(Value::Array(items)) => items.iter().collect(),
            _ => Vec::new(),
        }
    };
    let residents_raw = array_of("residents");
    let nests_raw = array_of("nests");
    let couples_raw = array_of("layEggCouples");
    let scene_eggs_raw = array_of("sceneEggs");
    if residents_raw.is_empty()
        && nests_raw.is_empty()
        && couples_raw.is_empty()
        && scene_eggs_raw.is_empty()
    {
        return None;
    }

    let nests: Vec<HomeNest> = nests_raw
        .into_iter()
        .filter_map(|item| as_record(Some(item)))
        .map(|item| HomeNest {
            furniture_guid: as_string(get(item, "furnitureGuid"), ""),
            config_id: as_number(get(item, "configId"), 0.0),
            nest_type: as_nest_type(get(item, "nestType")),
            nest_name: as_string(get(item, "nestName"), ""),
            resident_ids: id_list(get(item, "residentIds")),
            room_id: as_optional_number(get(item, "roomId")),
            room_name: as_optional_string(get(item, "roomName")),
            position: as_position(get(item, "position")),
        })
        .filter(|nest| !nest.furniture_guid.is_empty())
        .collect();

    let residents: Vec<HomeResident> = residents_raw
        .into_iter()
        .filter_map(|item| as_record(Some(item)))
        .map(|item| {
            let nest_raw = as_record(get(item, "nest"));
            let gender_raw = as_string(get(item, "gender"), "");
            let gender = if gender_raw == "公" || gender_raw == "母" {
                Some(gender_raw)
            } else {
                None
            };
            let instance_id = {
                let direct = as_string(get(item, "instanceId"), "");
                if !direct.is_empty() {
                    direct
                } else {
                    as_string(get(item, "gid"), "")
                }
            };
            let name = {
                let direct = as_string(get(item, "name"), "");
                if !direct.is_empty() {
                    direct
                } else {
                    as_string(get(item, "petName"), "")
                }
            };
            HomeResident {
                instance_id,
                base_id: as_string(get(item, "baseId"), ""),
                conf_id: as_optional_number(get(item, "confId")),
                furniture_guid: as_string(get(item, "furnitureGuid"), ""),
                actor_id: as_string(get(item, "actorId"), ""),
                name,
                nature: as_optional_string(get(item, "nature")),
                gender,
                position: as_position(get(item, "position")),
                nest: nest_raw.map(|nest| HomeNestRef {
                    furniture_guid: as_string(get(nest, "furnitureGuid"), ""),
                    config_id: as_number(get(nest, "configId"), 0.0),
                    nest_type: as_nest_type(get(nest, "nestType")),
                    nest_name: as_string(get(nest, "nestName"), ""),
                    room_id: as_optional_number(get(nest, "roomId")),
                    room_name: as_optional_string(get(nest, "roomName")),
                    position: as_position(get(nest, "position")),
                }),
            }
        })
        .filter(|resident| !resident.instance_id.is_empty())
        .collect();

    let lay_egg_couples: Vec<HomePair> = couples_raw
        .into_iter()
        .filter_map(|item| as_record(Some(item)))
        .map(|item| HomePair {
            female_actor_id: as_string(get(item, "femaleActorId"), ""),
            male_actor_ids: id_list(get(item, "maleActorIds")),
        })
        .filter(|pair| !pair.female_actor_id.is_empty() && !pair.male_actor_ids.is_empty())
        .collect();

    let scene_eggs: Vec<HomeEgg> = scene_eggs_raw
        .into_iter()
        .filter_map(|item| as_record(Some(item)))
        .map(|item| HomeEgg {
            actor_id: as_string(get(item, "actorId"), ""),
            furniture_guid: as_string(get(item, "furnitureGuid"), ""),
            npc_config_id: as_optional_number(get(item, "npcConfigId")),
        })
        .filter(|egg| !egg.actor_id.is_empty())
        .collect();

    Some(HomeSnapshot {
        schema_version: 1,
        game_id: as_string(get(raw, "gameId"), ""),
        captured_at: as_string(get(raw, "capturedAt"), ""),
        home_level: as_optional_number(get(raw, "homeLevel")),
        room_level: as_optional_number(get(raw, "roomLevel")),
        residents,
        nests,
        lay_egg_couples,
        scene_eggs,
        couples_stale: as_boolean(get(raw, "couplesStale")),
        snapshot_kind: match get(raw, "snapshotKind") {
            Some(Value::String(s)) if s == "delta" => Some(SnapshotKind::Delta),
            Some(Value::String(s)) if s == "full" => Some(SnapshotKind::Full),
            _ => None,
        },
        source: None,
    })
}

// ───────────────────────────── parseBackup ─────────────────────────────

fn normalize_gender(value: &str) -> PetGender {
    match value {
        "公" => PetGender::Male,
        "母" => PetGender::Female,
        _ => PetGender::Unknown,
    }
}

/// 解析抓包备份；三类结构性错误返回与 TS `throw new Error(...)` 相同的中文文案。
pub fn parse_backup(
    raw: &Value,
    imported_at: &str,
    species_list: &[Species],
) -> Result<ParsedAccountSnapshot, String> {
    let root =
        as_record(Some(raw)).ok_or_else(|| "不是有效的抓包备份文件（缺少顶层对象）".to_string())?;

    let meta = as_record(get(root, "meta"))
        .filter(|meta| matches!(get(meta, "type"), Some(Value::String(s)) if s == "hatch-backup"))
        .ok_or_else(|| "不是有效的抓包备份文件（meta.type 不是 hatch-backup）".to_string())?;

    let collections = as_record(get(root, "collections"));
    let pet_backpack = collections.and_then(|c| as_record(get(c, "petBackpack")));
    let items = pet_backpack.and_then(|p| get(p, "items"));
    let Some(Value::Array(item_list)) = items else {
        return Err("不是有效的抓包备份文件（缺少 collections.petBackpack.items）".to_string());
    };

    let account_name = {
        let fallback = as_string(get(meta, "gameId"), "未知账号");
        as_string(get(meta, "playerName"), &fallback)
    };
    let game_id = as_number(get(meta, "gameId"), 0.0);

    let body_size_entry =
        |game_id_value: f64| -> (Option<SpeciesBodySize>, Option<SpeciesHeightSize>) {
            match species_list
                .iter()
                .find(|entry| entry.game_id as f64 == game_id_value)
            {
                Some(entry) => (entry.body_size, entry.height_size),
                None => (None, None),
            }
        };

    let mut pets: Vec<OwnedPet> = Vec::new();
    for raw_item in item_list {
        let Some(item) = as_record(Some(raw_item)) else {
            continue;
        };
        let gender = normalize_gender(&as_string(get(item, "gender"), ""));
        let name = as_string(get(item, "name"), "");
        if name.is_empty() {
            continue;
        }
        let pet_game_id = as_number(get(item, "speciesPetId"), 0.0);
        let weight_kg = match get(item, "weightGrams") {
            Some(Value::Number(n)) => {
                let grams = n.as_f64().unwrap_or(f64::NAN);
                if grams.is_finite() && grams > 0.0 {
                    Some(grams / 1000.0)
                } else {
                    as_optional_number(get(item, "weightKg"))
                }
            }
            _ => as_optional_number(get(item, "weightKg")),
        };
        let (size, height_size) = body_size_entry(pet_game_id);
        let explicit_medal = as_string(get(item, "medalBody"), "");
        let medal_body = if !explicit_medal.is_empty() {
            explicit_medal
        } else {
            body_medal_of(size, weight_kg)
        };
        let weight_percent = as_optional_number(get(item, "weightPercent"))
            .or_else(|| weight_percent_of(size, weight_kg));
        let height_percent = as_optional_number(get(item, "heightPercent"))
            .or_else(|| height_percent_of(height_size, as_optional_number(get(item, "heightCm"))));
        pets.push(OwnedPet {
            game_id: pet_game_id as u32,
            name,
            form: None,
            gender,
            nature: as_string(get(item, "nature"), ""),
            voice_db: as_number(get(item, "voiceDb"), 0.0),
            medal_body,
            weight_percent,
            height_percent,
            is_shiny: as_boolean(get(item, "isShiny")),
            // TS：`isColorful: item.isColorful === true` —— 永远是布尔（缺失写 false），不是省略字段。
            is_colorful: Some(matches!(get(item, "isColorful"), Some(Value::Bool(true)))),
            account: account_name.clone(),
            capture_id: as_optional_string(get(item, "id")),
            individual_bonuses: individual_bonuses_of_item(item),
            box_group: as_optional_string(get(item, "group")),
            box_number: as_optional_number(get(item, "boxNumber")).map(|v| v as i64),
            slot_order: as_optional_number(get(item, "slotOrder")).map(|v| v as i64),
            raw_fields: sanitize_raw_fields(get(item, "rawFields")),
        });
    }

    let egg_inventory = collections.and_then(|c| as_record(get(c, "eggInventory")));
    let eggs_raw = egg_inventory.and_then(|inv| get(inv, "eggs"));
    let eggs: Vec<ParsedBackupEgg> = match eggs_raw {
        Some(Value::Array(egg_list)) => egg_list
            .iter()
            .filter_map(|raw_egg| as_record(Some(raw_egg)))
            .map(|egg| {
                let hatch_remaining_seconds = detail_field_number(get(egg, "rawDetailFields"), "4");
                let incubator_placed_at = detail_field_number(get(egg, "rawDetailFields"), "5");
                let (incubating, hatch_remaining_seconds) =
                    match hatch_remaining_seconds.filter(|v| *v > 0.0) {
                        Some(value) => (Some(true), Some(value)),
                        None => (None, None),
                    };
                let incubator_placed_at = incubator_placed_at.filter(|v| *v > 0.0);
                ParsedBackupEgg {
                    pet_name: as_string(get(egg, "petName"), ""),
                    weight_grams: as_number(get(egg, "weightGrams"), 0.0),
                    obtained_at: as_string(get(egg, "obtainedAt"), ""),
                    external_egg_id: as_optional_string(get(egg, "externalEggId")),
                    instance_id: as_optional_number(get(egg, "instanceId")),
                    species_pet_id: as_optional_number(get(egg, "speciesPetId")),
                    pet_conf_id: as_optional_number(get(egg, "petConfId")),
                    item_conf_id: as_optional_number(get(egg, "itemConfId")),
                    source_type: as_optional_string(get(egg, "sourceType")),
                    is_ordinary: match get(egg, "isOrdinary") {
                        Some(Value::Bool(b)) => Some(*b),
                        _ => None,
                    },
                    is_shiny: match get(egg, "isShiny") {
                        Some(Value::Bool(b)) => Some(*b),
                        _ => None,
                    },
                    precious_egg_type: as_optional_number(get(egg, "preciousEggType")),
                    special_egg_conf_id: as_optional_number(get(egg, "specialEggConfId")),
                    appearance_type: as_optional_number(get(egg, "appearanceType")),
                    extension_type: as_optional_number(get(egg, "extensionType")),
                    activity_egg_type: as_optional_string(get(egg, "activityEggType")),
                    nature: as_optional_string(get(egg, "nature")),
                    voice_db: as_optional_number(get(egg, "voiceDb")),
                    height_cm: as_optional_number(get(egg, "heightCm")),
                    quantity: as_optional_number(get(egg, "quantity")),
                    incubating,
                    hatch_remaining_seconds,
                    incubator_placed_at,
                }
            })
            .collect(),
        _ => Vec::new(),
    };

    let capture_home = get(meta, "captureHome").filter(|value| !value.is_null());
    let home = parse_home_snapshot(capture_home.or_else(|| get(meta, "home")));

    let egg_inventory_complete = match egg_inventory {
        None => None,
        Some(inventory) => match get(inventory, "complete") {
            Some(Value::Bool(complete)) => Some(*complete),
            _ => match get(inventory, "countReliable") {
                Some(Value::Bool(reliable)) => {
                    if !*reliable {
                        Some(false)
                    } else {
                        let declared = get(inventory, "declaredCount");
                        let received = get(inventory, "receivedCount");
                        let received_eggs = Value::Number(Number::from(eggs.len() as u64));
                        Some(
                            is_safe_integer(declared)
                                && strict_number_eq(declared, received)
                                && strict_number_eq(declared, Some(&received_eggs))
                                && js_number_coerced(get(inventory, "unrecognizedCount")) == 0.0
                                && js_number_coerced(get(inventory, "skippedCount")) == 0.0,
                        )
                    }
                }
                _ => None,
            },
        },
    };

    let account_key = account_key_of(&account_name, game_id as i64);
    Ok(ParsedAccountSnapshot {
        account_name,
        game_id,
        account_key,
        exported_at: as_string(get(meta, "exportedAt"), ""),
        imported_at: imported_at.to_string(),
        pets,
        eggs,
        egg_inventory_complete,
        home,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn species() -> Vec<Species> {
        vec![
            Species {
                game_id: 3775,
                name: "布灵".into(),
                body_size: Some(SpeciesBodySize {
                    small: 1.038,
                    big: 2.862,
                }),
                height_size: Some(SpeciesHeightSize {
                    min: 0.38,
                    max: 0.51,
                }),
                ..Species::default()
            },
            Species {
                game_id: 3200,
                name: "机械方方".into(),
                body_size: Some(SpeciesBodySize {
                    small: 8.06,
                    big: 10.94,
                }),
                height_size: Some(SpeciesHeightSize {
                    min: 0.42,
                    max: 0.6,
                }),
                ..Species::default()
            },
        ]
    }

    fn root_with(meta_extra: Value, items: Value, egg_inventory: Option<Value>) -> Value {
        let mut meta = json!({ "type": "hatch-backup", "playerName": "小布", "gameId": 1001 });
        if let (Some(base), Some(extra)) = (meta.as_object_mut(), meta_extra.as_object()) {
            for (k, v) in extra {
                base.insert(k.clone(), v.clone());
            }
        }
        let mut collections = serde_json::Map::new();
        collections.insert("petBackpack".into(), json!({ "items": items }));
        if let Some(inv) = egg_inventory {
            collections.insert("eggInventory".into(), inv);
        }
        json!({ "meta": meta, "collections": Value::Object(collections) })
    }

    #[test]
    fn rejects_structured_errors_with_ts_messages() {
        assert_eq!(
            parse_backup(&json!(null), "t", &species()).unwrap_err(),
            "不是有效的抓包备份文件（缺少顶层对象）"
        );
        assert_eq!(
            parse_backup(&json!({ "meta": { "type": "other" } }), "t", &species()).unwrap_err(),
            "不是有效的抓包备份文件（meta.type 不是 hatch-backup）"
        );
        assert_eq!(
            parse_backup(
                &json!({ "meta": { "type": "hatch-backup" }, "collections": { "petBackpack": { "items": {} } } }),
                "t",
                &species()
            )
            .unwrap_err(),
            "不是有效的抓包备份文件（缺少 collections.petBackpack.items）"
        );
    }

    #[test]
    fn account_fallbacks_and_pet_cleaning() {
        let raw = root_with(
            json!({ "playerName": 7, "gameId": "无编号", "exportedAt": "2026-01-01T00:00:00Z" }),
            json!([
                1,
                { "name": "", "speciesPetId": 3775 },
                {
                    "name": "老布灵",
                    "speciesPetId": 3775,
                    "gender": "公",
                    "weightGrams": 2862,
                    "voiceDb": 96,
                    "id": "c1",
                    "group": "盒子01",
                    "boxNumber": 2,
                    "slotOrder": 3,
                    "isShiny": true,
                    "isColorful": true,
                    "rawFields": { "ints": { "1": 2 }, "bytes": { "14": ["deadbeef", "", 5, "cafe"], "15": ["x"] } },
                    "individualBonuses": [
                        { "name": "生命", "value": 5 },
                        { "name": "物攻", "value": 7 },
                        { "name": "不存在", "value": 1 }
                    ]
                },
                { "name": "半成品", "speciesPetId": 3200, "gender": "母", "heightCm": 51, "weightKg": 1.038, "isColorful": "true", "medalBody": "  " },
                { "name": "未知种", "speciesPetId": 999999, "gender": "无", "weightGrams": 0, "weightKg": 2.5 }
            ]),
            None,
        );
        let parsed = parse_backup(&raw, "2026-12-30T00:00:00Z", &species()).unwrap();
        assert_eq!(parsed.account_name, "无编号");
        assert_eq!(parsed.game_id, 0.0);
        assert_eq!(parsed.account_key, "name:无编号");
        assert_eq!(parsed.exported_at, "2026-01-01T00:00:00Z");
        assert_eq!(parsed.imported_at, "2026-12-30T00:00:00Z");
        assert_eq!(parsed.pets.len(), 3);

        let first = &parsed.pets[0];
        assert_eq!(first.name, "老布灵");
        assert_eq!(first.gender, PetGender::Male);
        assert_eq!(first.medal_body, "大块头");
        assert_eq!(first.weight_percent, Some(98.0));
        assert_eq!(first.height_percent, None);
        assert_eq!(first.capture_id.as_deref(), Some("c1"));
        assert_eq!(first.box_group.as_deref(), Some("盒子01"));
        assert_eq!(first.box_number, Some(2));
        assert_eq!(first.is_colorful, Some(true));
        assert_eq!(first.is_shiny, true);
        assert_eq!(
            first.individual_bonuses.as_ref().unwrap().len(),
            2,
            "只保留生命/物攻两条合法三维"
        );
        let raw_fields = first.raw_fields.as_ref().expect("rawFields");
        assert_eq!(raw_fields.bytes.field14, vec!["deadbeef", "cafe"]);
        let serialized = serde_json::to_value(raw_fields).unwrap();
        assert_eq!(
            serialized,
            json!({ "bytes": { "14": ["deadbeef", "cafe"] } })
        );

        let second = &parsed.pets[1];
        assert_eq!(second.gender, PetGender::Female);
        assert_eq!(second.medal_body, "  ", "空白奖牌是 JS 真值，保留原串");
        assert_eq!(second.weight_percent, Some(0.0));
        assert_eq!(second.height_percent, Some(50.0));
        assert_eq!(second.is_colorful, Some(false), "非布尔 true 一律写 false");
        assert_eq!(second.account, "无编号");

        let third = &parsed.pets[2];
        assert_eq!(third.gender, PetGender::Unknown);
        assert_eq!(third.medal_body, "");
        assert_eq!(third.weight_percent, None);
        assert_eq!(third.height_percent, None);
    }

    #[test]
    fn explicit_fields_win_over_derived() {
        let raw = root_with(
            json!({ "gameId": 1001 }),
            json!([
                {
                    "name": "填过奖牌",
                    "speciesPetId": 3775,
                    "gender": "公",
                    "weightGrams": 2862,
                    "medalBody": "小不点",
                    "weightPercent": 12.5,
                    "heightPercent": 77,
                    "heightCm": 60
                }
            ]),
            None,
        );
        let pet = &parse_backup(&raw, "t", &species()).unwrap().pets[0];
        assert_eq!(pet.medal_body, "小不点");
        assert_eq!(pet.weight_percent, Some(12.5));
        assert_eq!(pet.height_percent, Some(77.0));
        assert_eq!(pet.account, "小布");
        assert_eq!(pet.game_id, 3775);
    }

    #[test]
    fn eggs_detail_fields_and_incubating_flags() {
        let eggs = json!([
            7,
            {
                "petName": "蛋一",
                "weightGrams": 1234,
                "obtainedAt": "2026-12-01",
                "externalEggId": "e1",
                "instanceId": 9,
                "speciesPetId": 3775.0,
                "isOrdinary": false,
                "isShiny": "yes",
                "rawDetailFields": { "4": ["abc", "1797433002"], "5": [100, 200] }
            },
            {
                "petName": "蛋二",
                "rawDetailFields": { "4": [0, 86072], "5": ["0"] }
            },
            {
                "petName": "蛋三",
                "rawDetailFields": { "4": " 0x10 ", "5": [null, true] }
            }
        ]);
        let raw = root_with(
            json!({ "gameId": 1001 }),
            json!([]),
            Some(json!({ "eggs": eggs })),
        );
        let parsed = parse_backup(&raw, "t", &species()).unwrap();
        assert_eq!(parsed.account_key, "uid:1001");
        assert_eq!(parsed.eggs.len(), 3);
        let first = &parsed.eggs[0];
        assert_eq!(first.pet_name, "蛋一");
        assert_eq!(first.weight_grams, 1234.0);
        assert_eq!(first.external_egg_id.as_deref(), Some("e1"));
        assert_eq!(first.instance_id, Some(9.0));
        assert_eq!(first.is_ordinary, Some(false));
        assert_eq!(first.is_shiny, None);
        assert_eq!(first.incubating, Some(true));
        assert_eq!(first.hatch_remaining_seconds, Some(1797433002.0));
        assert_eq!(first.incubator_placed_at, Some(100.0));

        let second = &parsed.eggs[1];
        assert_eq!(
            second.hatch_remaining_seconds, None,
            "首个可解析值 0 即返回，不再看后面的 86072"
        );
        assert_eq!(second.incubating, None);
        assert!(second.incubator_placed_at.is_none());

        let third = &parsed.eggs[2];
        assert_eq!(third.hatch_remaining_seconds, Some(16.0));
        assert_eq!(third.incubating, Some(true));
        assert!(third.incubator_placed_at.is_none());
    }

    #[test]
    fn egg_inventory_complete_rules() {
        let item = |inv: Value| {
            parse_backup(
                &root_with(json!({ "gameId": 1001 }), json!([]), Some(inv)),
                "t",
                &species(),
            )
            .unwrap()
            .egg_inventory_complete
        };
        assert_eq!(
            item(json!({ "eggs": [], "complete": false, "countReliable": true })),
            Some(false)
        );
        assert_eq!(item(json!({ "eggs": [], "complete": "yes" })), None);
        assert_eq!(
            item(
                json!({ "eggs": [], "countReliable": true, "declaredCount": 0, "receivedCount": 0, "unrecognizedCount": "0", "skippedCount": null })
            ),
            Some(true)
        );
        assert_eq!(
            item(
                json!({ "eggs": [], "countReliable": true, "declaredCount": -0.0, "receivedCount": 0 })
            ),
            Some(true)
        );
        assert_eq!(
            item(
                json!({ "eggs": [{}], "countReliable": true, "declaredCount": 2, "receivedCount": 2 })
            ),
            Some(false),
            "declaredCount 必须等于解析后的蛋数"
        );
        assert_eq!(
            item(
                json!({ "eggs": [], "countReliable": true, "declaredCount": 0, "receivedCount": "0" })
            ),
            Some(false),
            "receivedCount 必须是 number 才严格相等"
        );
        assert_eq!(
            item(
                json!({ "eggs": [], "countReliable": true, "declaredCount": 0, "receivedCount": 0, "unrecognizedCount": "  " })
            ),
            Some(true)
        );
        assert_eq!(
            item(
                json!({ "eggs": [], "countReliable": true, "declaredCount": 0, "receivedCount": 0, "skippedCount": [1] })
            ),
            Some(false)
        );
        assert_eq!(
            item(
                json!({ "eggs": [], "countReliable": false, "declaredCount": 0, "receivedCount": 0 })
            ),
            Some(false)
        );
        assert_eq!(item(json!({ "eggs": [] })), None);
    }

    #[test]
    fn home_snapshot_keeps_partial_data_and_drops_bad_rows() {
        let snapshot = json!({
            "gameId": "99",
            "capturedAt": "2026-12-01T10:00:00Z",
            "homeLevel": "x",
            "roomLevel": 2,
            "couplesStale": 1,
            "snapshotKind": "delta",
            "residents": [
                "bad",
                { "baseId": 5, "petName": "无实例号" },
                { "gid": "r0", "petName": "名字回退", "gender": "无", "position": { "x": 1, "y": 2 } },
                {
                    "instanceId": "r1",
                    "baseId": "b1",
                    "confId": 11,
                    "furnitureGuid": "f1",
                    "actorId": "a1",
                    "name": "布灵",
                    "gender": "母",
                    "nature": null,
                    "position": { "x": 1.5, "y": 2, "z": -3 },
                    "nest": { "furnitureGuid": "nest1", "configId": "bad", "nestType": "academy", "nestName": "窝", "roomId": 4, "roomName": "房间", "position": { "x": 0, "y": 0, "z": 0 } }
                },
                { "name": "无实例号", "gid": "" }
            ],
            "nests": [
                null,
                { "furnitureGuid": "", "configId": 1 },
                { "furnitureGuid": "n1", "configId": 3, "nestType": "other", "nestName": "普通窝", "residentIds": [1, 0, false, null, "", "x"], "roomId": 2, "roomName": "房", "position": { "x": 1.5, "y": 1.5, "z": 1.5 } }
            ],
            "layEggCouples": [
                { "femaleActorId": "f", "maleActorIds": [] },
                { "femaleActorId": "f2", "maleActorIds": ["m1", 2, false] }
            ],
            "sceneEggs": [
                { "furnitureGuid": "f", "npcConfigId": 3 },
                { "actorId": "e1", "furnitureGuid": "f1", "npcConfigId": "bad" },
                { "actorId": "e2", "npcConfigId": 5, "rawProtocol": { "secret": true } }
            ]
        });
        let home = parse_home_snapshot(Some(&snapshot)).expect("有内容应保留");
        assert_eq!(home.schema_version, 1);
        assert_eq!(home.game_id, "99");
        assert_eq!(home.home_level, None);
        assert_eq!(home.room_level, Some(2.0));
        assert_eq!(home.couples_stale, false);
        assert_eq!(home.snapshot_kind, Some(SnapshotKind::Delta));

        assert_eq!(home.residents.len(), 2);
        let fallback = &home.residents[0];
        assert_eq!(fallback.instance_id, "r0");
        assert_eq!(fallback.name, "名字回退");
        assert_eq!(fallback.gender, None);
        assert_eq!(fallback.position, None);
        assert!(fallback.nest.is_none());
        let serialized_fallback = serde_json::to_value(fallback).unwrap();
        assert_eq!(serialized_fallback["nest"], serde_json::Value::Null);

        let resident = &home.residents[1];
        assert_eq!(resident.instance_id, "r1");
        assert_eq!(resident.gender.as_deref(), Some("母"));
        assert_eq!(resident.nature, None);
        assert_eq!(
            resident.position,
            Some(HomePosition {
                x: 1.5,
                y: 2.0,
                z: -3.0
            })
        );
        let nest = resident.nest.as_ref().expect("nest 对象");
        assert_eq!(nest.nest_type, Some(NestType::Academy));
        assert_eq!(nest.config_id, 0.0);
        assert_eq!(nest.room_name.as_deref(), Some("房间"));

        assert_eq!(home.nests.len(), 1);
        let nest = &home.nests[0];
        assert_eq!(nest.furniture_guid, "n1");
        assert_eq!(nest.nest_type, None);
        assert_eq!(nest.resident_ids, vec!["1", "0", "false", "null", "x"]);

        assert_eq!(home.lay_egg_couples.len(), 1);
        assert_eq!(home.lay_egg_couples[0].female_actor_id, "f2");
        assert_eq!(
            home.lay_egg_couples[0].male_actor_ids,
            vec!["m1", "2", "false"]
        );

        assert_eq!(home.scene_eggs.len(), 2);
        assert_eq!(home.scene_eggs[0].npc_config_id, None);
        assert_eq!(home.scene_eggs[1].npc_config_id, Some(5.0));
        let serialized = serde_json::to_value(home).unwrap();
        assert!(serialized["residents"][0]["nest"]
            .get("residentIds")
            .is_none());
        assert!(serialized["sceneEggs"][1].get("rawProtocol").is_none());

        // 仅配对/地上的蛋也算有内容（增量快照）。
        assert!(parse_home_snapshot(Some(&json!({ "sceneEggs": [{ "actorId": "e" }] }))).is_some());
        // 全部为空 / 非对象 → None。
        assert_eq!(
            parse_home_snapshot(Some(&json!({ "residents": [], "nests": [] }))),
            None
        );
        assert_eq!(parse_home_snapshot(Some(&json!("x"))), None);
        assert_eq!(parse_home_snapshot(None), None);
    }

    #[test]
    fn home_prefers_capture_home_over_legacy_home() {
        let raw = root_with(
            json!({
                "gameId": 1001,
                "captureHome": null,
                "home": { "nests": [{ "furnitureGuid": "legacyNest" }] }
            }),
            json!([]),
            None,
        );
        let parsed = parse_backup(&raw, "t", &species()).unwrap();
        let home = parsed.home.expect("应取回退的 home");
        assert_eq!(home.nests[0].furniture_guid, "legacyNest");

        let raw = root_with(
            json!({
                "gameId": 1001,
                "captureHome": { "nests": [{ "furnitureGuid": "captureNest" }] },
                "home": { "nests": [{ "furnitureGuid": "legacyNest" }] }
            }),
            json!([]),
            None,
        );
        let home = parse_backup(&raw, "t", &species())
            .unwrap()
            .home
            .expect("captureHome");
        assert_eq!(home.nests[0].furniture_guid, "captureNest");
    }

    #[test]
    fn sanitize_raw_fields_whitelist() {
        assert_eq!(sanitize_raw_fields(Some(&json!(null))), None);
        assert_eq!(sanitize_raw_fields(Some(&json!({ "bytes": "x" }))), None);
        assert_eq!(
            sanitize_raw_fields(Some(&json!({ "bytes": { "14": [] } }))),
            None
        );
        assert_eq!(
            sanitize_raw_fields(Some(&json!({ "bytes": { "14": 5 } }))),
            None
        );
        assert_eq!(
            sanitize_raw_fields(Some(&json!({ "bytes": { "14": "ab" }, "source": "x" }))),
            Some(RawFields {
                bytes: RawFieldsBytes {
                    field14: vec!["ab".into()]
                }
            })
        );
    }

    #[test]
    fn js_number_string_conversion_subset() {
        assert_eq!(js_number_from_str(""), 0.0);
        assert_eq!(js_number_from_str("  "), 0.0);
        assert_eq!(js_number_from_str(" 12 "), 12.0);
        assert_eq!(js_number_from_str("+3"), 3.0);
        assert_eq!(js_number_from_str(".5"), 0.5);
        assert_eq!(js_number_from_str("1."), 1.0);
        assert_eq!(js_number_from_str("0x10"), 16.0);
        assert_eq!(js_number_from_str("0b11"), 3.0);
        assert_eq!(js_number_from_str("0o17"), 15.0);
        assert_eq!(js_number_from_str("Infinity"), f64::INFINITY);
        assert_eq!(js_number_from_str("-Infinity"), f64::NEG_INFINITY);
        assert!(js_number_from_str("NaN").is_nan());
        assert!(js_number_from_str("inf").is_nan());
        assert!(js_number_from_str("nan").is_nan());
        assert_eq!(js_number_from_str("1e3"), 1000.0);
    }
}
