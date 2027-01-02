//! 备份构建/解析与多设备合并（移植自 `src/domain/backup.ts`）。
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::account_identity::account_key_of;
use crate::bonuses::individual_bonuses_of_item;
use crate::parse_backup::{
    parse_home_snapshot, sanitize_raw_fields, HomeSnapshot, ParsedAccountSnapshot, ParsedBackupEgg,
};
use crate::pet_filters::{OwnedPet, PetGender, TargetMode};

pub const BACKUP_TYPE: &str = "roco-toolbox-backup";
const LEGACY_BACKUP_TYPES: [&str; 1] = ["locke-toolbox-backup"];
pub const BACKUP_VERSION: f64 = 1.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolboxBackup {
    #[serde(rename = "type")]
    pub backup_type: String,
    pub version: f64,
    pub exported_at: String,
    pub catalog_version: String,
    pub accounts: Vec<ParsedAccountSnapshot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_mode: Option<TargetMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mother_plan: Option<Vec<String>>,
}

fn as_string(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str)
}

fn as_number(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64).filter(|n| n.is_finite())
}

fn medal_from_weight_percent(percent: Option<f64>) -> String {
    match percent {
        Some(p) if p >= 98.0 => "大块头".to_string(),
        Some(p) if p <= 2.0 => "小不点".to_string(),
        _ => String::new(),
    }
}

/// 单只宠物条目清洗：坏条目（非对象 / 缺 name）返回 None 丢弃。
fn sanitize_pet(item: &Value, account_name: &str) -> Option<OwnedPet> {
    if !item.is_object() {
        return None;
    }
    let name = as_string(item.get("name")).unwrap_or("").to_string();
    if name.is_empty() {
        return None;
    }
    let weight_percent = as_number(item.get("weightPercent"));
    let gender = match as_string(item.get("gender")) {
        Some("公") => PetGender::Male,
        Some("母") => PetGender::Female,
        _ => PetGender::Unknown,
    };
    let medal_body = match as_string(item.get("medalBody")) {
        Some(s) if !s.is_empty() => s.to_string(),
        _ => medal_from_weight_percent(weight_percent),
    };
    let box_number = as_number(item.get("boxNumber")).map(|n| n as i64);
    let slot_order = as_number(item.get("slotOrder")).map(|n| n as i64);
    Some(OwnedPet {
        game_id: as_number(item.get("gameId")).unwrap_or(0.0) as u32,
        name,
        form: None,
        gender,
        nature: as_string(item.get("nature")).unwrap_or("").to_string(),
        voice_db: as_number(item.get("voiceDb")).unwrap_or(0.0),
        medal_body,
        weight_percent,
        height_percent: as_number(item.get("heightPercent")),
        is_shiny: item.get("isShiny") == Some(&Value::Bool(true)),
        is_colorful: Some(item.get("isColorful") == Some(&Value::Bool(true))),
        account: account_name.to_string(),
        capture_id: as_string(item.get("captureId")).map(str::to_string),
        individual_bonuses: individual_bonuses_of_item(item),
        box_group: as_string(item.get("boxGroup")).map(str::to_string),
        box_number,
        slot_order,
        raw_fields: sanitize_raw_fields(item.get("rawFields")),
    })
}

pub fn build_backup(
    snapshots: Vec<ParsedAccountSnapshot>,
    exported_at: &str,
    catalog_version: &str,
    target_mode: Option<TargetMode>,
    mother_plan: Option<&[String]>,
) -> ToolboxBackup {
    ToolboxBackup {
        backup_type: BACKUP_TYPE.to_string(),
        version: BACKUP_VERSION,
        exported_at: exported_at.to_string(),
        catalog_version: catalog_version.to_string(),
        accounts: snapshots,
        target_mode,
        mother_plan: mother_plan
            .filter(|plan| !plan.is_empty())
            .map(|plan| plan.to_vec()),
    }
}

/// 备份文件名，例如 `小布助手备份-2026-09-26.json`。
pub fn backup_file_name(exported_at: &str) -> String {
    let prefix: String = exported_at.chars().take(10).collect();
    format!("小布助手备份-{prefix}.json")
}

pub fn is_toolbox_backup(raw: &Value) -> bool {
    let Some(map) = raw.as_object() else {
        return false;
    };
    match map.get("type") {
        Some(Value::String(s)) => s == BACKUP_TYPE || LEGACY_BACKUP_TYPES.contains(&s.as_str()),
        _ => false,
    }
}

/// 解析备份文件。不是备份文件、或里面没有账号数据时返回可读错误。
pub fn parse_toolbox_backup(raw: &Value) -> Result<ToolboxBackup, String> {
    if !is_toolbox_backup(raw) {
        return Err("这不是小布助手的备份文件（缺少 type 标记）".to_string());
    }
    let Some(map) = raw.as_object() else {
        return Err("这不是小布助手的备份文件（缺少 type 标记）".to_string());
    };
    let Some(Value::Array(raw_accounts)) = map.get("accounts") else {
        return Err("备份文件里没有账号数据（accounts）".to_string());
    };
    let mut accounts: Vec<ParsedAccountSnapshot> = Vec::new();
    for account in raw_accounts {
        let Some(obj) = account.as_object() else {
            continue;
        };
        let Some(account_name) = obj.get("accountName").and_then(Value::as_str) else {
            continue;
        };
        let Some(Value::Array(raw_pets)) = obj.get("pets") else {
            continue;
        };
        let game_id = as_number(obj.get("gameId")).unwrap_or(0.0);
        let home: Option<HomeSnapshot> = parse_home_snapshot(obj.get("home"));
        let pets: Vec<OwnedPet> = raw_pets
            .iter()
            .filter_map(|pet| sanitize_pet(pet, account_name))
            .collect();
        let eggs: Vec<ParsedBackupEgg> = match obj.get("eggs") {
            Some(Value::Array(items)) => {
                serde_json::from_value(Value::Array(items.clone())).unwrap_or_default()
            }
            _ => Vec::new(),
        };
        let egg_inventory_complete = obj.get("eggInventoryComplete").and_then(Value::as_bool);
        accounts.push(ParsedAccountSnapshot {
            account_name: account_name.to_string(),
            game_id,
            account_key: account_key_of(account_name, game_id as i64),
            exported_at: as_string(obj.get("exportedAt")).unwrap_or("").to_string(),
            imported_at: as_string(obj.get("importedAt")).unwrap_or("").to_string(),
            pets,
            eggs,
            egg_inventory_complete,
            home,
            ..Default::default()
        });
    }
    if accounts.is_empty() {
        return Err("备份文件里没有可用的账号数据".to_string());
    }
    let target_mode = match map.get("targetMode").and_then(Value::as_str) {
        Some("single") => Some(TargetMode::Single),
        Some("medal") => Some(TargetMode::Medal),
        Some("perfect") => Some(TargetMode::Perfect),
        _ => None,
    };
    let mother_plan = map
        .get("motherPlan")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect::<Vec<_>>()
        });
    Ok(ToolboxBackup {
        backup_type: BACKUP_TYPE.to_string(),
        version: as_number(map.get("version")).unwrap_or(BACKUP_VERSION),
        exported_at: as_string(map.get("exportedAt")).unwrap_or("").to_string(),
        catalog_version: as_string(map.get("catalogVersion"))
            .unwrap_or("")
            .to_string(),
        accounts,
        target_mode,
        mother_plan,
    })
}

// ───────────────────────────── 时间比较 ─────────────────────────────

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// 解析 ISO-8601 时间戳为毫秒；空值 / 非法值返回 None。支持 `Z` 与 `±HH:MM` / `±HHMM` 时区。
fn parse_time(value: &str) -> Option<i64> {
    let text = value.trim();
    if text.len() < 10 {
        return None;
    }
    let bytes = text.as_bytes();
    if bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let year: i64 = text[0..4].parse().ok()?;
    let month: i64 = text[5..7].parse().ok()?;
    let day: i64 = text[8..10].parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let mut rest = &text[10..];
    let mut hour: i64 = 0;
    let mut minute: i64 = 0;
    let mut second: i64 = 0;
    let mut millis: i64 = 0;
    if let Some(stripped) = rest.strip_prefix('T').or_else(|| rest.strip_prefix(' ')) {
        rest = stripped;
        if rest.len() < 5 || rest.as_bytes()[2] != b':' {
            return None;
        }
        hour = rest[0..2].parse().ok()?;
        minute = rest[3..5].parse().ok()?;
        rest = &rest[5..];
        if let Some(stripped) = rest.strip_prefix(':') {
            if stripped.len() < 2 {
                return None;
            }
            second = stripped[0..2].parse().ok()?;
            rest = &stripped[2..];
            if let Some(stripped) = rest.strip_prefix('.') {
                let digits: String = stripped
                    .chars()
                    .take_while(|c| c.is_ascii_digit())
                    .collect();
                if digits.is_empty() {
                    return None;
                }
                let padded = format!("{:0<3}", &digits[..digits.len().min(3)]);
                millis = padded.parse().ok()?;
                rest = &stripped[digits.len()..];
            }
        }
    }
    let mut offset_minutes: i64 = 0;
    if rest.is_empty() || rest == "Z" || rest == "z" {
        // UTC
    } else if rest.starts_with('+') || rest.starts_with('-') {
        let sign = if rest.starts_with('-') { -1 } else { 1 };
        let zone = &rest[1..];
        let zone = zone
            .strip_prefix("GMT")
            .or_else(|| zone.strip_prefix("UTC"))
            .unwrap_or(zone);
        let (hh, mm) = if zone.len() >= 5 && zone.as_bytes()[2] == b':' {
            (
                zone[0..2].parse::<i64>().ok()?,
                zone[3..5].parse::<i64>().ok()?,
            )
        } else if zone.len() >= 4 {
            (
                zone[0..2].parse::<i64>().ok()?,
                zone[2..4].parse::<i64>().ok()?,
            )
        } else if zone.len() == 2 {
            (zone.parse::<i64>().ok()?, 0)
        } else {
            return None;
        };
        if hh > 23 || mm > 59 {
            return None;
        }
        offset_minutes = sign * (hh * 60 + mm);
    } else {
        return None;
    }
    if hour > 24 || minute > 59 || second > 60 {
        return None;
    }
    let days = days_from_civil(year, month, day);
    Some(((days * 24 + hour) * 60 + minute - offset_minutes) * 60_000 + second * 1000 + millis)
}

fn freshness(snapshot: &ParsedAccountSnapshot) -> Option<i64> {
    parse_time(&snapshot.exported_at).or_else(|| parse_time(&snapshot.imported_at))
}

// ───────────────────────────── 导入合并 ─────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeResult {
    pub snapshots: Vec<ParsedAccountSnapshot>,
    pub added: Vec<String>,
    pub updated: Vec<String>,
    pub kept: Vec<String>,
}

/// 宠物身份：优先 `captureId`，否则「物种 + 名字 + 盒子位置」。
pub fn pet_identity_of(pet: &OwnedPet) -> Option<String> {
    if let Some(id) = pet.capture_id.as_deref().filter(|id| !id.is_empty()) {
        return Some(format!("id:{id}"));
    }
    if pet.name.is_empty() {
        return None;
    }
    let opt_i64 = |v: Option<i64>| v.map(|n| n.to_string()).unwrap_or_default();
    Some(format!(
        "slot:{}|{}|{}|{}|{}",
        pet.game_id,
        pet.name,
        pet.box_group.as_deref().unwrap_or(""),
        opt_i64(pet.box_number),
        opt_i64(pet.slot_order)
    ))
}

fn index_pets_by_identity(pets: &[OwnedPet]) -> std::collections::HashMap<String, usize> {
    let mut index: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut ambiguous: std::collections::HashSet<String> = std::collections::HashSet::new();
    for (i, pet) in pets.iter().enumerate() {
        let Some(key) = pet_identity_of(pet) else {
            continue;
        };
        if index.contains_key(&key) {
            ambiguous.insert(key);
            continue;
        }
        index.insert(key, i);
    }
    for key in ambiguous {
        index.remove(&key);
    }
    index
}

fn retain_bonus_fields(preferred: &OwnedPet, fallback: &OwnedPet) -> OwnedPet {
    let preferred_has_bonus = preferred
        .individual_bonuses
        .as_ref()
        .map(|v| !v.is_empty())
        .unwrap_or(false);
    let individual_bonuses = if preferred_has_bonus {
        preferred.individual_bonuses.clone()
    } else {
        fallback.individual_bonuses.clone()
    };
    let raw_fields = preferred
        .raw_fields
        .clone()
        .or_else(|| fallback.raw_fields.clone());
    if individual_bonuses == preferred.individual_bonuses && raw_fields == preferred.raw_fields {
        return preferred.clone();
    }
    let mut out = preferred.clone();
    out.individual_bonuses = individual_bonuses;
    out.raw_fields = raw_fields;
    out
}

/// 把旧快照里同一只宠物的三维补到新快照上（只补字段，不增删宠物；身份任一边不唯一则跳过）。
pub fn merge_pet_bonus_fields(pets: &[OwnedPet], previous: &[OwnedPet]) -> Vec<OwnedPet> {
    let mut merged = pets.to_vec();
    for (i, j) in unique_pet_matches(pets, previous) {
        merged[i] = retain_bonus_fields(&pets[i], &previous[j]);
    }
    merged
}

/// Source indices let JS retain the original bonus and raw-field objects.
pub fn unique_pet_matches(pets: &[OwnedPet], previous: &[OwnedPet]) -> Vec<(usize, usize)> {
    if pets.is_empty() || previous.is_empty() {
        return vec![];
    }
    let old = index_pets_by_identity(previous);
    let current = index_pets_by_identity(pets);
    current
        .into_iter()
        .filter_map(|(key, i)| Some((i, *old.get(&key)?)))
        .collect()
}

/// 新数据没带家园时保留旧家园；三维按宠物身份做字段级保留。
pub fn merge_imported_snapshot(
    incoming: &ParsedAccountSnapshot,
    existing: Option<&ParsedAccountSnapshot>,
) -> ParsedAccountSnapshot {
    let Some(existing) = existing else {
        return incoming.clone();
    };
    let mut out = incoming.clone();
    out.pets = merge_pet_bonus_fields(&incoming.pets, &existing.pets);
    if out.home.is_none() && existing.home.is_some() {
        out.home = existing.home.clone();
    }
    out
}

/// 把另一台设备的备份合并进本地数据。账号身份 = 游戏 UID；平局默认保留本地，云同步传 `prefer_incoming_on_tie`。
pub fn merge_snapshots(
    local: Vec<ParsedAccountSnapshot>,
    incoming: Vec<ParsedAccountSnapshot>,
    prefer_incoming_on_tie: bool,
) -> MergeResult {
    let split = local.len();
    let mut sources: Vec<_> = local.into_iter().chain(incoming).collect();
    let metadata = sources
        .iter()
        .map(|s| SnapshotMetadata {
            account_name: s.account_name.clone(),
            game_id: s.game_id as i64,
            time: freshness(s),
        })
        .collect::<Vec<_>>();
    let plan = snapshot_merge_plan(&metadata, split, prefer_incoming_on_tie);
    for (i, j) in plan.merges {
        sources[i] = merge_imported_snapshot(&sources[i], Some(&sources[j]));
    }
    MergeResult {
        snapshots: plan
            .snapshots
            .into_iter()
            .map(|i| std::mem::take(&mut sources[i]))
            .collect(),
        added: plan.added,
        updated: plan.updated,
        kept: plan.kept,
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotMetadata {
    pub account_name: String,
    pub game_id: i64,
    pub time: Option<i64>,
}

#[derive(Default, Serialize)]
pub struct SnapshotMergePlan {
    pub snapshots: Vec<usize>,
    pub merges: Vec<(usize, usize)>,
    pub added: Vec<String>,
    pub updated: Vec<String>,
    pub kept: Vec<String>,
}

/// Keep insertion order when replacing the same UID. When a legacy name key
/// becomes a UID, the replacement moves to the end, as in JS Map.
pub fn snapshot_merge_plan(
    rows: &[SnapshotMetadata],
    split: usize,
    prefer_incoming_on_tie: bool,
) -> SnapshotMergePlan {
    let mut plan = SnapshotMergePlan::default();
    let mut by_key = Vec::<(String, usize)>::new();
    for (i, row) in rows.iter().enumerate() {
        let key = account_key_of(&row.account_name, row.game_id);
        let direct = by_key.iter().position(|(k, _)| *k == key);
        if i < split {
            if let Some(pos) = direct {
                by_key[pos].1 = i;
            } else {
                by_key.push((key, i));
            }
            continue;
        }
        let found = direct.or_else(|| {
            by_key.iter().position(|(_, j)| {
                let old = &rows[*j];
                row.account_name == old.account_name && (row.game_id <= 0 || old.game_id <= 0)
            })
        });
        let Some(pos) = found else {
            by_key.push((key, i));
            plan.added.push(row.account_name.clone());
            continue;
        };
        let previous = by_key[pos].1;
        let replace = matches!((rows[previous].time,row.time),(Some(a),Some(b)) if b>a || (a==b && prefer_incoming_on_tie));
        if !replace {
            plan.kept.push(row.account_name.clone());
            continue;
        }
        plan.merges.push((i, previous));
        if direct.is_some() {
            by_key[pos].1 = i;
        } else {
            by_key.remove(pos);
            by_key.push((key, i));
        }
        plan.updated.push(row.account_name.clone());
    }
    plan.snapshots = by_key.into_iter().map(|(_, i)| i).collect();
    plan
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_pet(name: &str, capture: Option<&str>) -> OwnedPet {
        OwnedPet {
            game_id: 7,
            name: name.to_string(),
            capture_id: capture.map(str::to_string),
            account: "甲".to_string(),
            ..Default::default()
        }
    }

    #[test]
    fn parse_and_roundtrip_backup() {
        let raw = json!({
            "type": "locke-toolbox-backup", "version": 2, "exportedAt": "2026-09-26T10:00:00Z",
            "catalogVersion": "v3", "targetMode": "medal", "motherPlan": ["egg:1", 2, "egg:2"],
            "accounts": [
                null, 5, { "accountName": "缺Pets" },
                {
                    "accountName": "甲", "gameId": "bad", "exportedAt": "2026-09-26T10:00:00+08:00",
                    "pets": [ null, 3, { "name": "" }, { "name": "火苗", "gameId": 7, "weightPercent": 99, "gender": "母", "isShiny": true, "boxNumber": 2 } ],
                    "eggs": [{ "petName": "蛋" }], "home": { "unknown": 1 }
                }
            ]
        });
        let parsed = parse_toolbox_backup(&raw).unwrap();
        assert_eq!(parsed.backup_type, BACKUP_TYPE);
        assert_eq!(parsed.version, 2.0);
        assert_eq!(parsed.target_mode, Some(TargetMode::Medal));
        assert_eq!(
            parsed.mother_plan,
            Some(vec!["egg:1".to_string(), "egg:2".to_string()])
        );
        assert_eq!(parsed.accounts.len(), 1);
        let account = &parsed.accounts[0];
        assert_eq!(account.game_id, 0.0);
        assert!(account.account_key.starts_with("name:"));
        assert_eq!(account.pets.len(), 1);
        let pet = &account.pets[0];
        assert_eq!(pet.medal_body, "大块头");
        assert_eq!(pet.gender, PetGender::Female);
        assert!(pet.is_shiny);
        assert_eq!(pet.is_colorful, Some(false));
        assert_eq!(pet.box_number, Some(2));
        assert_eq!(account.eggs.len(), 1);
        let value = serde_json::to_value(&parsed).unwrap();
        assert_eq!(value["type"], BACKUP_TYPE);
        assert_eq!(parse_toolbox_backup(&value).unwrap(), parsed);
        assert_eq!(
            backup_file_name("2026-09-26T23:00:00Z"),
            "小布助手备份-2026-09-26.json"
        );
        for bad in [json!({}), json!("x")] {
            assert_eq!(
                parse_toolbox_backup(&bad).unwrap_err(),
                "这不是小布助手的备份文件（缺少 type 标记）"
            );
        }
        assert_eq!(
            parse_toolbox_backup(&json!({ "type": BACKUP_TYPE })).unwrap_err(),
            "备份文件里没有账号数据（accounts）"
        );
        assert_eq!(
            parse_toolbox_backup(
                &json!({ "type": BACKUP_TYPE, "accounts": [null, { "accountName": 1 }] })
            )
            .unwrap_err(),
            "备份文件里没有可用的账号数据"
        );
    }

    fn snap(
        account: &str,
        game_id: f64,
        exported: &str,
        imported: &str,
        pets: Vec<OwnedPet>,
    ) -> ParsedAccountSnapshot {
        ParsedAccountSnapshot {
            account_name: account.to_string(),
            game_id,
            account_key: account_key_of(account, game_id as i64),
            exported_at: exported.to_string(),
            imported_at: imported.to_string(),
            pets,
            ..Default::default()
        }
    }

    #[test]
    fn merge_rules_and_bonus_retention() {
        let mut old_pet = sample_pet("火苗", Some("c1"));
        old_pet.raw_fields = None;
        let mut new_pet = sample_pet("火苗", Some("c1"));
        new_pet.nature = "固执".into();
        let old = snap("甲", 100.0, "2026-01-01T00:00:00Z", "", vec![old_pet]);
        let mut incoming = snap("甲", 100.0, "2026-02-01T00:00:00Z", "", vec![new_pet]);
        incoming.home = None;
        let mut with_pets = incoming.clone();
        with_pets.pets = vec![{
            let mut p = sample_pet("火苗", Some("c1"));
            p.nature = "固执".into();
            p
        }];
        let merged = merge_imported_snapshot(&with_pets, Some(&old));
        assert_eq!(merged.pets.len(), 1);
        assert_eq!(merged.pets[0].nature, "固执");
        // 三维字段级保留：新值缺省时用旧值。
        let old_bonus = OwnedPet {
            individual_bonuses: Some(vec![]),
            ..sample_pet("火苗", Some("c1"))
        };
        let out = merge_pet_bonus_fields(&[sample_pet("火苗", Some("c1"))], &[old_bonus]);
        assert!(out[0].individual_bonuses.is_some());
        // 同名同身份去重：旧侧两只同身份 → 整组丢弃不补。
        let dup = vec![sample_pet("火苗", None), sample_pet("火苗", None)];
        let out = merge_pet_bonus_fields(&[sample_pet("火苗", None)], &dup);
        assert_eq!(out[0].individual_bonuses, None);

        let local = vec![
            snap("甲", 100.0, "2026-02-01T00:00:00Z", "", vec![]),
            snap("乙", 200.0, "", "", vec![]),
        ];
        let remote = vec![
            snap(
                "甲",
                100.0,
                "2026-02-01T00:00:00Z",
                "",
                vec![sample_pet("别处", None)],
            ),
            snap("乙", 200.0, "", "", vec![sample_pet("乙新", None)]),
            snap("丙", 0.0, "", "", vec![]),
        ];
        let result = merge_snapshots(local.clone(), remote.clone(), false);
        assert_eq!(result.kept, vec!["甲", "乙"]);
        assert_eq!(result.added, vec!["丙"]);
        assert!(result.updated.is_empty());
        assert_eq!(result.snapshots.len(), 3);
        let cloud = merge_snapshots(local, remote, true);
        assert_eq!(cloud.updated, vec!["甲"]);
        assert_eq!(cloud.kept, vec!["乙"]);
        // 平局取 incoming 时，甲采用远端内容。
        let jia = cloud.snapshots.iter().find(|s| s.game_id == 100.0).unwrap();
        assert_eq!(jia.pets.len(), 1);
        // 同 UID 不同名也算同一账号；旧键 name: 被新 uid: 顶掉时删旧键。
        let legacy = vec![snap("甲", 0.0, "2026-01-01T00:00:00Z", "", vec![])];
        let newer = vec![snap("甲", 100.0, "2026-02-01T00:00:00Z", "", vec![])];
        let r = merge_snapshots(legacy, newer, false);
        assert_eq!(r.snapshots.len(), 1);
        assert_eq!(r.snapshots[0].account_key, "uid:100");
        // 同名不同 UID：两个真实账号都保留；缺 exportedAt 退回 importedAt。
        let r = merge_snapshots(
            vec![snap("甲", 100.0, "", "2026-01-01T00:00:00+08:00", vec![])],
            vec![snap("甲", 300.0, "2026-01-01T00:00:00Z", "", vec![])],
            false,
        );
        assert_eq!(r.snapshots.len(), 2, "同名不同 UID 都保留");
        assert_eq!(r.added, vec!["甲"]);
        assert!(r.updated.is_empty() && r.kept.is_empty());
        let r = merge_snapshots(
            Vec::new(),
            vec![snap("乙", 400.0, "bad-time", "", vec![])],
            false,
        );
        assert_eq!(r.added, vec!["乙"]);
        let r = merge_snapshots(
            vec![snap("乙", 400.0, "", "2026-01-01T00:00:00Z", vec![])],
            vec![snap("乙", 400.0, "bad-time", "", vec![])],
            false,
        );
        assert_eq!(r.kept, vec!["乙"], "时间不可比较保留本地");
        assert!(parse_time("2026-01-01T00:00:00+08:00") < parse_time("2026-01-01T00:00:00Z"));
        assert_eq!(pet_identity_of(&sample_pet("", None)), None);
    }
}
