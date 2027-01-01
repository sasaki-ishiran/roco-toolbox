//! 多人母本共享摘要（从 `src/domain/motherResource.ts` 与 `src/shared/motherGroups.ts` 的纯规则切片移植）。
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::account_identity::account_key_of;
use crate::demand_criteria::AccountSnapshot;
use crate::eggs::is_breedable_group;
use crate::home_remote::iso_to_ms;
use crate::parse_backup::ParsedAccountSnapshot;
use crate::pet_filters::{PetGender, PetGrade, TargetMode};
use crate::production_lines::{build_production_lines, BuildProductionLinesInput, ProductionLine};
use crate::species::Species;
use crate::stud_resource::{is_canonical_mother_account_key, MOTHER_CATALOG_VERSION_MAX};

pub const MOTHER_RESOURCE_SCHEMA_VERSION: u32 = 1;
pub const MOTHER_RESOURCE_MAX_ACCOUNTS: usize = 50;
pub const MOTHER_RESOURCE_MAX_EGGS_PER_ACCOUNT: usize = 1024;
pub const MOTHER_RESOURCE_MAX_BODY_BYTES: usize = 256 * 1024;
pub const PRODUCTION_LINE_MAX_PER_ACCOUNT: usize = 1024;
pub const PRODUCTION_LINE_MAX_NATURES: usize = 30;

pub fn mother_resource_criteria_id_of(mode: TargetMode) -> &'static str {
    match mode {
        TargetMode::Single => "all-mothers-v4-single",
        TargetMode::Medal => "all-mothers-v4-medal",
        TargetMode::Perfect => "all-mothers-v4-perfect",
    }
}

fn grade_index(grade: PetGrade) -> u8 {
    match grade {
        PetGrade::DaWan => 0,
        PetGrade::XiaoWan => 1,
        PetGrade::DaCu => 2,
        PetGrade::XiaoCu => 3,
    }
}

fn grade_str(grade: PetGrade) -> &'static str {
    match grade {
        PetGrade::DaWan => "大婉",
        PetGrade::XiaoWan => "小婉",
        PetGrade::DaCu => "大粗",
        PetGrade::XiaoCu => "小粗",
    }
}

pub fn canonical_egg_game_ids(ids: impl IntoIterator<Item = u32>) -> Vec<u32> {
    let set: BTreeSet<u32> = ids.into_iter().filter(|id| *id > 0).collect();
    set.into_iter().collect()
}

/// 按蛋 + 档位聚合产线，合并性格并稳定排序；不做合法性校验。
pub fn canonical_production_lines(lines: &[ProductionLine]) -> Vec<ProductionLine> {
    let mut by_key: BTreeMap<(u32, u8), BTreeSet<String>> = BTreeMap::new();
    for line in lines {
        let entry = by_key
            .entry((line.egg_game_id, grade_index(line.grade)))
            .or_default();
        for nature in &line.natures {
            let trimmed = nature.trim();
            if !trimmed.is_empty() {
                entry.insert(trimmed.to_string());
            }
        }
    }
    by_key
        .into_iter()
        .map(|((egg_game_id, grade), natures)| ProductionLine {
            egg_game_id,
            grade: match grade {
                0 => PetGrade::DaWan,
                1 => PetGrade::XiaoWan,
                2 => PetGrade::DaCu,
                _ => PetGrade::XiaoCu,
            },
            natures: natures.into_iter().collect(),
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedMotherAccount {
    pub account_key: String,
    pub account_name: String,
    pub source_exported_at: String,
    pub egg_game_ids: Vec<u32>,
    /// `None` = 旧摘要没带（未知，需要重新发布）；`Some([])` = 已发布但确实没有产线。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lines: Option<Vec<ProductionLine>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherResourceDraft {
    #[serde(default)]
    pub schema_version: u32,
    pub criteria_id: String,
    pub catalog_version: String,
    pub accounts: Vec<SharedMotherAccount>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MotherResourceError {
    pub code: &'static str,
    pub message: String,
}

impl std::fmt::Display for MotherResourceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}
impl std::error::Error for MotherResourceError {}

fn err(code: &'static str, message: impl Into<String>) -> MotherResourceError {
    MotherResourceError {
        code,
        message: message.into(),
    }
}

fn compare_account_key(a: &str, b: &str) -> Ordering {
    let uid_of = |key: &str| -> i64 {
        if is_canonical_mother_account_key(key) {
            key[4..].parse::<i64>().unwrap_or(0)
        } else {
            0
        }
    };
    uid_of(a).cmp(&uid_of(b)).then_with(|| a.cmp(b))
}

pub fn assert_mother_resource_within_limits(
    resource: &MotherResourceDraft,
) -> Result<(), MotherResourceError> {
    for account in &resource.accounts {
        let lines = account.lines.as_deref().unwrap_or(&[]);
        if lines.len() > PRODUCTION_LINE_MAX_PER_ACCOUNT {
            return Err(err(
                "TOO_MANY_LINES",
                format!(
                    "账号 {} 的产线超过 {} 条，请减少共享账号后重试",
                    account.account_key, PRODUCTION_LINE_MAX_PER_ACCOUNT
                ),
            ));
        }
        for line in lines {
            if line.natures.is_empty() || line.natures.len() > PRODUCTION_LINE_MAX_NATURES {
                return Err(err(
                    "TOO_MANY_NATURES",
                    format!(
                        "账号 {} 有产线的性格超过 {} 个",
                        account.account_key, PRODUCTION_LINE_MAX_NATURES
                    ),
                ));
            }
        }
    }
    let bytes = serde_json::to_string(resource)
        .map(|s| s.len())
        .unwrap_or(0);
    if bytes > MOTHER_RESOURCE_MAX_BODY_BYTES - 1024 {
        let kib = (bytes as f64 / 1024.0).ceil() as i64;
        let limit = (MOTHER_RESOURCE_MAX_BODY_BYTES as f64 / 1024.0).round() as i64;
        return Err(err(
            "PAYLOAD_TOO_LARGE",
            format!(
                "共享资源约 {}KiB，超过 {}KiB 上限；请减少共享账号后重试",
                kib, limit
            ),
        ));
    }
    Ok(())
}

pub struct BuildMotherResourceInput<'a> {
    pub snapshots: &'a [ParsedAccountSnapshot],
    pub selected_account_keys: &'a [String],
    pub species: &'a [Species],
    pub catalog_version: &'a str,
    pub mode: TargetMode,
}

/// 生成一份可发布的摘要；任何选中的账号缺失、UID 非规范或导出时间无效都直接返回错误。
pub fn build_mother_resource(
    input: &BuildMotherResourceInput<'_>,
) -> Result<MotherResourceDraft, MotherResourceError> {
    let criteria_id = mother_resource_criteria_id_of(input.mode);
    if input.catalog_version.trim().is_empty()
        || input.catalog_version.encode_utf16().count() > MOTHER_CATALOG_VERSION_MAX
    {
        return Err(err("INVALID_CATALOG_VERSION", "图鉴版本无效"));
    }
    let mut keys: Vec<String> = Vec::new();
    for key in input.selected_account_keys {
        if !keys.contains(key) {
            keys.push(key.clone());
        }
    }
    if keys.is_empty() {
        return Err(err("NO_SELECTED_ACCOUNTS", "没有选择要共享的游戏账号"));
    }
    if keys.len() > MOTHER_RESOURCE_MAX_ACCOUNTS {
        return Err(err("TOO_MANY_ACCOUNTS", "共享的游戏账号超过上限"));
    }
    let mut snapshots_by_key: HashMap<String, &ParsedAccountSnapshot> = HashMap::new();
    for snapshot in input.snapshots {
        let key = if snapshot.account_key.is_empty() {
            account_key_of(&snapshot.account_name, snapshot.game_id as i64)
        } else {
            snapshot.account_key.clone()
        };
        snapshots_by_key.insert(key, snapshot);
    }
    for key in &keys {
        if let Some(snapshot) = snapshots_by_key.get(key) {
            if !(snapshot.game_id > 0.0) {
                return Err(err(
                    "MISSING_GAME_ID",
                    format!(
                        "账号「{}」还没有游戏 UID：先在采集 / 导入里读一次，再发布",
                        snapshot.account_name
                    ),
                ));
            }
        }
        if !is_canonical_mother_account_key(key) {
            return Err(err(
                "INVALID_ACCOUNT_KEY",
                format!("账号键不是规范的 uid 形式：{}", key),
            ));
        }
    }

    let demand_snapshots: Vec<AccountSnapshot> = input
        .snapshots
        .iter()
        .map(|snapshot| AccountSnapshot {
            account_name: snapshot.account_name.clone(),
            game_id: snapshot.game_id as i64,
            account_key: Some(if snapshot.account_key.is_empty() {
                account_key_of(&snapshot.account_name, snapshot.game_id as i64)
            } else {
                snapshot.account_key.clone()
            }),
            pets: snapshot.pets.clone(),
        })
        .collect();
    let built = build_production_lines(&BuildProductionLinesInput {
        snapshots: &demand_snapshots,
        species: input.species,
        mode: input.mode,
    });
    let lines_by_account: HashMap<String, Vec<ProductionLine>> = built
        .iter()
        .map(|account| {
            (
                account.account_key.clone(),
                canonical_production_lines(&account.lines),
            )
        })
        .collect();

    let mut by_game_id: HashMap<u32, &Species> = HashMap::new();
    let mut egg_species_ids: HashSet<u32> = HashSet::new();
    for entry in input.species {
        by_game_id.insert(entry.game_id, entry);
        let is_base_egg = entry.egg_game_id == Some(entry.game_id);
        if !is_base_egg {
            continue;
        }
        if !entry
            .egg_groups
            .iter()
            .any(|group| is_breedable_group(*group))
        {
            continue;
        }
        egg_species_ids.insert(entry.game_id);
    }

    let mut accounts: Vec<SharedMotherAccount> = Vec::new();
    for key in &keys {
        let Some(snapshot) = snapshots_by_key.get(key) else {
            return Err(err(
                "ACCOUNT_NOT_FOUND",
                format!("本机没有账号 {}，请先导入或云同步", key),
            ));
        };
        if iso_to_ms(&snapshot.exported_at).is_none() {
            return Err(err(
                "INVALID_EXPORTED_AT",
                format!("账号 {} 的数据导出时间无效", key),
            ));
        }
        let mut egg_game_ids: BTreeSet<u32> = BTreeSet::new();
        for pet in &snapshot.pets {
            if pet.gender != PetGender::Female {
                continue;
            }
            let Some(egg_game_id) = by_game_id
                .get(&pet.game_id)
                .and_then(|entry| entry.egg_game_id)
            else {
                continue;
            };
            if !egg_species_ids.contains(&egg_game_id) {
                continue;
            }
            egg_game_ids.insert(egg_game_id);
        }
        if egg_game_ids.len() > MOTHER_RESOURCE_MAX_EGGS_PER_ACCOUNT {
            return Err(err(
                "TOO_MANY_EGG_IDS",
                format!("账号 {} 的蛋血脉数量超过上限", key),
            ));
        }
        accounts.push(SharedMotherAccount {
            account_key: key.clone(),
            account_name: snapshot.account_name.clone(),
            source_exported_at: snapshot.exported_at.clone(),
            egg_game_ids: canonical_egg_game_ids(egg_game_ids),
            lines: Some(lines_by_account.get(key).cloned().unwrap_or_default()),
        });
    }
    accounts.sort_by(|a, b| compare_account_key(&a.account_key, &b.account_key));
    let resource = MotherResourceDraft {
        schema_version: MOTHER_RESOURCE_SCHEMA_VERSION,
        criteria_id: criteria_id.to_string(),
        catalog_version: input.catalog_version.to_string(),
        accounts,
    };
    assert_mother_resource_within_limits(&resource)?;
    Ok(resource)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherResourceAccountDiff {
    pub account_key: String,
    pub added_egg_game_ids: Vec<u32>,
    pub removed_egg_game_ids: Vec<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub added_lines: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub removed_lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherResourceDiff {
    pub added_egg_game_ids: Vec<u32>,
    pub removed_egg_game_ids: Vec<u32>,
    pub added_accounts: Vec<String>,
    pub removed_accounts: Vec<String>,
    pub changed_accounts: Vec<MotherResourceAccountDiff>,
    #[serde(default)]
    pub added_lines: Vec<String>,
    #[serde(default)]
    pub removed_lines: Vec<String>,
    pub unchanged: bool,
}

fn line_key_of(line: &ProductionLine) -> String {
    let mut natures = line.natures.clone();
    natures.sort();
    format!(
        "{}|{}|{}",
        line.egg_game_id,
        grade_str(line.grade),
        natures.join("/")
    )
}

fn egg_map(resource: &MotherResourceDraft) -> HashMap<String, BTreeSet<u32>> {
    resource
        .accounts
        .iter()
        .map(|account| {
            (
                account.account_key.clone(),
                canonical_egg_game_ids(account.egg_game_ids.iter().copied())
                    .into_iter()
                    .collect(),
            )
        })
        .collect()
}

fn lines_map(resource: &MotherResourceDraft) -> HashMap<String, BTreeSet<String>> {
    resource
        .accounts
        .iter()
        .map(|account| {
            let canonical = canonical_production_lines(account.lines.as_deref().unwrap_or(&[]));
            (
                account.account_key.clone(),
                canonical.iter().map(line_key_of).collect(),
            )
        })
        .collect()
}

pub fn diff_mother_resources(
    previous: &MotherResourceDraft,
    next: &MotherResourceDraft,
) -> MotherResourceDiff {
    let prev = egg_map(previous);
    let after = egg_map(next);
    let prev_lines = lines_map(previous);
    let after_lines = lines_map(next);

    let mut added_accounts: Vec<String> = after
        .keys()
        .filter(|k| !prev.contains_key(*k))
        .cloned()
        .collect();
    added_accounts.sort_by(|a, b| compare_account_key(a, b));
    let mut removed_accounts: Vec<String> = prev
        .keys()
        .filter(|k| !after.contains_key(*k))
        .cloned()
        .collect();
    removed_accounts.sort_by(|a, b| compare_account_key(a, b));

    let mut changed_accounts: Vec<MotherResourceAccountDiff> = Vec::new();
    let mut shared: Vec<String> = after
        .keys()
        .filter(|k| prev.contains_key(*k))
        .cloned()
        .collect();
    shared.sort_by(|a, b| compare_account_key(a, b));
    for key in shared {
        let empty_ids: BTreeSet<u32> = BTreeSet::new();
        let empty_lines: BTreeSet<String> = BTreeSet::new();
        let before = prev.get(&key).unwrap_or(&empty_ids);
        let current = after.get(&key).unwrap_or(&empty_ids);
        let added: Vec<u32> = current.difference(before).copied().collect();
        let removed: Vec<u32> = before.difference(current).copied().collect();
        let before_line_set = prev_lines.get(&key).unwrap_or(&empty_lines);
        let current_line_set = after_lines.get(&key).unwrap_or(&empty_lines);
        let added_lines: Vec<String> = current_line_set
            .difference(before_line_set)
            .cloned()
            .collect();
        let removed_lines: Vec<String> = before_line_set
            .difference(current_line_set)
            .cloned()
            .collect();
        if !added.is_empty()
            || !removed.is_empty()
            || !added_lines.is_empty()
            || !removed_lines.is_empty()
        {
            changed_accounts.push(MotherResourceAccountDiff {
                account_key: key,
                added_egg_game_ids: added,
                removed_egg_game_ids: removed,
                added_lines,
                removed_lines,
            });
        }
    }
    let union_ids = |m: &HashMap<String, BTreeSet<u32>>| -> BTreeSet<u32> {
        m.values().flat_map(|s| s.iter().copied()).collect()
    };
    let union_lines = |m: &HashMap<String, BTreeSet<String>>| -> BTreeSet<String> {
        m.values().flat_map(|s| s.iter().cloned()).collect()
    };
    let before_ids = union_ids(&prev);
    let after_ids = union_ids(&after);
    let added_egg_game_ids: Vec<u32> = after_ids.difference(&before_ids).copied().collect();
    let removed_egg_game_ids: Vec<u32> = before_ids.difference(&after_ids).copied().collect();
    let before_line_union = union_lines(&prev_lines);
    let after_line_union = union_lines(&after_lines);
    let added_lines: Vec<String> = after_line_union
        .difference(&before_line_union)
        .cloned()
        .collect();
    let removed_lines: Vec<String> = before_line_union
        .difference(&after_line_union)
        .cloned()
        .collect();
    let unchanged = previous.criteria_id == next.criteria_id
        && added_egg_game_ids.is_empty()
        && removed_egg_game_ids.is_empty()
        && added_accounts.is_empty()
        && removed_accounts.is_empty()
        && changed_accounts.is_empty()
        && added_lines.is_empty()
        && removed_lines.is_empty();
    MotherResourceDiff {
        added_egg_game_ids,
        removed_egg_game_ids,
        added_accounts,
        removed_accounts,
        changed_accounts,
        added_lines,
        removed_lines,
        unchanged,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SignatureAccount {
    account_key: String,
    account_name: String,
    source_exported_at: String,
    egg_game_ids: Vec<u32>,
    lines: Option<Vec<ProductionLine>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SignatureResource {
    schema_version: u32,
    criteria_id: String,
    catalog_version: String,
    accounts: Vec<SignatureAccount>,
}

pub fn mother_resource_signature(resource: &MotherResourceDraft) -> String {
    let mut accounts: Vec<SignatureAccount> = resource
        .accounts
        .iter()
        .map(|account| SignatureAccount {
            account_key: account.account_key.clone(),
            account_name: account.account_name.clone(),
            source_exported_at: account.source_exported_at.clone(),
            egg_game_ids: canonical_egg_game_ids(account.egg_game_ids.iter().copied()),
            lines: account.lines.as_deref().map(canonical_production_lines),
        })
        .collect();
    accounts.sort_by(|a, b| compare_account_key(&a.account_key, &b.account_key));
    serde_json::to_string(&SignatureResource {
        schema_version: resource.schema_version,
        criteria_id: resource.criteria_id.clone(),
        catalog_version: resource.catalog_version.clone(),
        accounts,
    })
    .unwrap_or_default()
}

// 供下游模块复用的辅助（与 TS 同名函数语义一致）。
pub fn canonical_lines_from_json(value: &serde_json::Value) -> Vec<ProductionLine> {
    serde_json::from_value(value.clone()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::OwnedPet;

    fn species(game_id: u32, egg_game_id: u32, groups: &[i32]) -> Species {
        let mut sp: Species =
            serde_json::from_value(serde_json::json!({ "gameId": game_id })).unwrap();
        sp.egg_game_id = Some(egg_game_id);
        sp.egg_groups = groups.to_vec();
        sp.male_capable = Some(true);
        sp
    }

    fn pet(game_id: u32, gender: PetGender, nature: &str) -> OwnedPet {
        let mut p: OwnedPet =
            serde_json::from_value(serde_json::json!({ "gameId": game_id, "name": "测试兽" }))
                .unwrap();
        p.gender = gender;
        p.nature = nature.to_string();
        p.voice_db = 120.0;
        p.medal_body = "大块头".to_string();
        p
    }

    fn snapshot(key: &str, game_id: f64, pets: Vec<OwnedPet>) -> ParsedAccountSnapshot {
        ParsedAccountSnapshot {
            account_name: format!("号{}", key),
            game_id,
            account_key: key.to_string(),
            exported_at: "2026-12-30T08:00:00.000Z".to_string(),
            imported_at: "2026-12-30T08:00:00.000Z".to_string(),
            pets,
            eggs: vec![],
            egg_inventory_complete: None,
            home: None,
        }
    }

    #[test]
    fn criteria_ids_follow_mode() {
        assert_eq!(
            mother_resource_criteria_id_of(TargetMode::Single),
            "all-mothers-v4-single"
        );
        assert_eq!(
            mother_resource_criteria_id_of(TargetMode::Medal),
            "all-mothers-v4-medal"
        );
        assert_eq!(
            mother_resource_criteria_id_of(TargetMode::Perfect),
            "all-mothers-v4-perfect"
        );
    }

    #[test]
    fn canonical_lines_merge_natures_and_sort() {
        let lines = vec![
            ProductionLine {
                egg_game_id: 300,
                grade: PetGrade::XiaoWan,
                natures: vec![" 开朗 ".into(), "".into()],
            },
            ProductionLine {
                egg_game_id: 300,
                grade: PetGrade::XiaoWan,
                natures: vec!["固执".into(), "开朗".into(), "   ".into()],
            },
            ProductionLine {
                egg_game_id: 100,
                grade: PetGrade::DaWan,
                natures: vec!["胆小".into()],
            },
            ProductionLine {
                egg_game_id: 300,
                grade: PetGrade::DaWan,
                natures: vec!["固执".into()],
            },
        ];
        let out = canonical_production_lines(&lines);
        assert_eq!(out.len(), 3);
        assert_eq!(out[0].egg_game_id, 100);
        assert_eq!(out[1].grade, PetGrade::DaWan);
        assert_eq!(out[2].grade, PetGrade::XiaoWan);
        assert_eq!(out[2].natures.len(), 2, "trim + 去重 + 去空");
        assert_eq!(canonical_egg_game_ids(vec![5, 3, 5, 0, 9]), vec![3, 5, 9]);
    }

    #[test]
    fn build_extracts_female_egg_ids_and_lines() {
        let sp = vec![
            species(100, 100, &[5]),
            species(101, 100, &[5]),
            species(200, 200, &[1]),
        ];
        let pets = vec![
            pet(100, PetGender::Female, "固执"),
            pet(101, PetGender::Female, "开朗"),
            pet(101, PetGender::Female, "开朗"), // 重复只算一次
            pet(100, PetGender::Male, "固执"),
            pet(200, PetGender::Female, "固执"), // 蛋组 1 非可孵 → 忽略
        ];
        let snaps = vec![snapshot("uid:10", 10.0, pets)];
        let keys = vec!["uid:10".to_string()];
        let draft = build_mother_resource(&BuildMotherResourceInput {
            snapshots: &snaps,
            selected_account_keys: &keys,
            species: &sp,
            catalog_version: "v1",
            mode: TargetMode::Medal,
        })
        .unwrap();
        assert_eq!(draft.schema_version, 1);
        assert_eq!(draft.criteria_id, "all-mothers-v4-medal");
        assert_eq!(draft.accounts.len(), 1);
        assert_eq!(draft.accounts[0].egg_game_ids, vec![100]);
        let lines = draft.accounts[0].lines.as_ref().unwrap();
        assert!(!lines.is_empty());
        assert!(lines.iter().all(|l| l.egg_game_id == 100));
    }

    #[test]
    fn build_rejects_invalid_and_limits() {
        let sp = vec![species(100, 100, &[5])];
        let snaps = vec![snapshot("uid:1", 1.0, vec![])];
        let run = |keys: &[&str], catalog: &str| {
            let keys: Vec<String> = keys.iter().map(|s| s.to_string()).collect();
            build_mother_resource(&BuildMotherResourceInput {
                snapshots: &snaps,
                selected_account_keys: &keys,
                species: &sp,
                catalog_version: catalog,
                mode: TargetMode::Perfect,
            })
            .err()
            .map(|e| e.code)
        };
        assert_eq!(run(&[], "v1"), Some("NO_SELECTED_ACCOUNTS"));
        assert_eq!(run(&["name:甲"], "v1"), Some("INVALID_ACCOUNT_KEY"));
        assert_eq!(run(&["uid:2"], "v1"), Some("ACCOUNT_NOT_FOUND"));
        assert_eq!(run(&["uid:1"], " "), Some("INVALID_CATALOG_VERSION"));
        let too_many_keys: Vec<String> = (1..=51).map(|i| format!("uid:{}", i)).collect();
        let e = build_mother_resource(&BuildMotherResourceInput {
            snapshots: &snaps,
            selected_account_keys: &too_many_keys,
            species: &sp,
            catalog_version: "v1",
            mode: TargetMode::Perfect,
        })
        .err()
        .unwrap();
        assert_eq!(e.code, "TOO_MANY_ACCOUNTS");

        // 限额预检
        let mut draft = MotherResourceDraft {
            schema_version: 1,
            criteria_id: "all-mothers-v4-perfect".into(),
            catalog_version: "v1".into(),
            accounts: vec![SharedMotherAccount {
                account_key: "uid:1".into(),
                account_name: "甲".into(),
                source_exported_at: "2026-12-30T08:00:00.000Z".into(),
                egg_game_ids: vec![],
                lines: Some(vec![ProductionLine {
                    egg_game_id: 1,
                    grade: PetGrade::DaWan,
                    natures: vec![],
                }]),
            }],
        };
        assert_eq!(
            assert_mother_resource_within_limits(&draft)
                .err()
                .unwrap()
                .code,
            "TOO_MANY_NATURES"
        );
        let ok_line = ProductionLine {
            egg_game_id: 1,
            grade: PetGrade::DaWan,
            natures: vec!["固执".into()],
        };
        draft.accounts[0].lines = Some(vec![ok_line.clone(); 1025]);
        assert_eq!(
            assert_mother_resource_within_limits(&draft)
                .err()
                .unwrap()
                .code,
            "TOO_MANY_LINES"
        );
        draft.accounts[0].lines = Some(vec![ok_line]);
        assert!(assert_mother_resource_within_limits(&draft).is_ok());
        let long_name = "很长的名字".repeat(30000);
        draft.accounts[0].lines = None;
        draft.accounts[0].account_name = long_name;
        assert_eq!(
            assert_mother_resource_within_limits(&draft)
                .err()
                .unwrap()
                .code,
            "PAYLOAD_TOO_LARGE"
        );
    }

    #[test]
    fn diff_and_signature() {
        let line = |egg: u32, grade: PetGrade, natures: &[&str]| ProductionLine {
            egg_game_id: egg,
            grade,
            natures: natures.iter().map(|s| s.to_string()).collect(),
        };
        let acct =
            |key: &str, eggs: Vec<u32>, lines: Option<Vec<ProductionLine>>| SharedMotherAccount {
                account_key: key.into(),
                account_name: format!("名{}", key),
                source_exported_at: "2026-12-30T08:00:00.000Z".into(),
                egg_game_ids: eggs,
                lines,
            };
        let a = MotherResourceDraft {
            schema_version: 1,
            criteria_id: "all-mothers-v4-perfect".into(),
            catalog_version: "v1".into(),
            accounts: vec![acct(
                "uid:9",
                vec![100],
                Some(vec![line(100, PetGrade::DaWan, &["开朗", "固执"])]),
            )],
        };
        assert!(diff_mother_resources(&a, &a.clone()).unchanged);
        let mut b = a.clone();
        b.criteria_id = "all-mothers-v4-medal".into();
        assert!(
            !diff_mother_resources(&a, &b).unchanged,
            "criteriaId 变了不算同一份摘要"
        );
        let mut c = a.clone();
        c.accounts[0].egg_game_ids = vec![100, 101];
        c.accounts[0].lines = Some(vec![line(101, PetGrade::XiaoCu, &["胆小"])]);
        let d = diff_mother_resources(&a, &c);
        assert_eq!(d.added_egg_game_ids, vec![101]);
        assert_eq!(d.changed_accounts.len(), 1);
        assert_eq!(d.added_lines, vec!["101|小粗|胆小".to_string()]);
        let d2 = diff_mother_resources(&c, &a);
        assert_eq!(d2.removed_egg_game_ids, vec![101]);
        assert_eq!(d2.removed_lines, vec!["101|小粗|胆小".to_string()]);
        // 只改账号名/时间 → unchanged
        let mut renamed = a.clone();
        renamed.accounts[0].account_name = "新名字".into();
        assert!(diff_mother_resources(&a, &renamed).unchanged);
        // 签名
        let sig = mother_resource_signature(&a);
        assert!(sig.starts_with("{\"schemaVersion\":1,\"criteriaId\":\"all-mothers-v4-perfect\",\"catalogVersion\":\"v1\",\"accounts\":[{\"accountKey\":\"uid:9\""));
        assert!(sig.contains(
            "\"lines\":[{\"eggGameId\":100,\"grade\":\"大婉\",\"natures\":[\"固执\",\"开朗\"]}]"
        ));
        let mut no_lines = a.clone();
        no_lines.accounts[0].lines = None;
        assert!(mother_resource_signature(&no_lines).contains("\"lines\":null"));
    }
}
