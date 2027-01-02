//! 种公共享摘要（从 `src/domain/studResource.ts` 移植）。
//!
//! 口径（2026-10-25 评审修正）：
//! - 单位是「个体自己的蛋组 × 性格 × 档位」，**不是** `eggGameId`；
//! - `covered`：公 + 档位吻合 + 性格吻合 + 物种属于该蛋组；
//! - `breedable`：同一账号内「带目标性格且母方物种能出公的母」+「任意一只公」；
//! - 一律按账号快照逐账号计算，不跨账号拼父母；不使用 `account` 显示名。
use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::account_identity::account_key_of;
use crate::eggs::is_breedable_group;
use crate::home_remote::iso_to_ms;
use crate::parse_backup::ParsedAccountSnapshot;
use crate::pet_filters::{classify_grade, PetGender, PetGrade, TargetMode};
use crate::species::Species;

pub const STUD_RESOURCE_MAX_SLOTS_PER_ACCOUNT: usize = 512;
pub const STUD_RESOURCE_MAX_ACCOUNTS: usize = 50;
pub const MOTHER_CATALOG_VERSION_MAX: usize = 80;

/// 槽位键：蛋组 × 性格 × 档位。性格用 id，图鉴改名不影响。
pub fn slot_key_of(group_id: i64, nature_id: i64, grade: PetGrade) -> String {
    format!("{}:{}:{}", group_id, nature_id, grade_str(grade))
}

fn grade_str(grade: PetGrade) -> &'static str {
    match grade {
        PetGrade::DaWan => "大婉",
        PetGrade::XiaoWan => "小婉",
        PetGrade::DaCu => "大粗",
        PetGrade::XiaoCu => "小粗",
    }
}

/// Node `localeCompare`（zh 拼音序）下四个档位的顺序。
fn grade_rank(grade: PetGrade) -> u8 {
    match grade {
        PetGrade::DaCu => 0,
        PetGrade::DaWan => 1,
        PetGrade::XiaoCu => 2,
        PetGrade::XiaoWan => 3,
    }
}

fn fnv1a(text: &str) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    for unit in text.encode_utf16() {
        hash ^= unit as u32;
        hash = hash.wrapping_mul(0x0100_0193);
    }
    format!("{:08x}", hash)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudTargetSlot {
    pub group_id: i64,
    pub nature_id: i64,
    /// 性格显示名只用于展示；判定与比较都用 natureId。
    pub nature_name: String,
    pub grade: PetGrade,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudTargetConfig {
    pub mode: TargetMode,
    pub catalog_version: String,
    pub slots: Vec<StudTargetSlot>,
}

impl StudTargetConfig {
    pub fn is_ready(&self) -> bool {
        !self.slots.is_empty()
    }
}

/// 目标槽位集合的稳定标识；与服务器目标不一致时拒绝。
pub fn stud_slot_set_id_of(target: &StudTargetConfig) -> String {
    let mut keys: Vec<String> = target
        .slots
        .iter()
        .map(|slot| slot_key_of(slot.group_id, slot.nature_id, slot.grade))
        .collect();
    keys.sort();
    format!(
        "stud-{}",
        fnv1a(&format!("{}|{}", target.mode.as_str(), keys.join(",")))
    )
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudSlotCoverage {
    pub group_id: i64,
    pub nature_id: i64,
    pub grade: PetGrade,
    /// 来源物种 gameId，仅用于回游戏里找。
    pub game_id: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedStudAccount {
    pub account_key: String,
    pub account_name: String,
    pub source_exported_at: String,
    pub covered: Vec<StudSlotCoverage>,
    pub breedable: Vec<StudSlotCoverage>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudResourceDraft {
    pub schema_version: u32,
    pub kind: String,
    pub mode: TargetMode,
    pub catalog_version: String,
    pub target_id: String,
    pub target_revision: i64,
    pub accounts: Vec<SharedStudAccount>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StudResourceError {
    pub code: &'static str,
    pub message: String,
}

impl std::fmt::Display for StudResourceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for StudResourceError {}

fn err(code: &'static str, message: impl Into<String>) -> StudResourceError {
    StudResourceError {
        code,
        message: message.into(),
    }
}

pub fn is_canonical_mother_account_key(key: &str) -> bool {
    let Some(rest) = key.strip_prefix("uid:") else {
        return false;
    };
    let bytes = rest.as_bytes();
    !bytes.is_empty()
        && bytes[0] != b'0'
        && bytes.iter().all(|b| b.is_ascii_digit())
        && rest
            .parse::<u64>()
            .map(|v| v <= 9_007_199_254_740_991)
            .unwrap_or(false)
}

fn is_valid_iso_timestamp(text: &str) -> bool {
    iso_to_ms(text).is_some()
}

fn compare_account_key(a: &str, b: &str) -> std::cmp::Ordering {
    let num = |s: &str| -> i64 {
        s.get(4..)
            .and_then(|rest| rest.parse::<i64>().ok())
            .unwrap_or(0)
    };
    num(a).cmp(&num(b)).then_with(|| a.cmp(b))
}

fn sort_slots(mut slots: Vec<StudSlotCoverage>) -> Vec<StudSlotCoverage> {
    slots.sort_by(|a, b| {
        a.group_id
            .cmp(&b.group_id)
            .then_with(|| a.nature_id.cmp(&b.nature_id))
            .then_with(|| grade_rank(a.grade).cmp(&grade_rank(b.grade)))
    });
    slots
}

pub struct BuildStudResourceInput<'a> {
    pub snapshots: &'a [ParsedAccountSnapshot],
    pub selected_account_keys: &'a [String],
    pub species: &'a [Species],
    pub catalog_version: &'a str,
    pub target: &'a StudTargetConfig,
    pub target_revision: i64,
}

/// 生成可发布的种公摘要；任何缺失账号 / 非法输入都返回错误，不产出半份。
pub fn build_stud_resource(
    input: &BuildStudResourceInput<'_>,
) -> Result<StudResourceDraft, StudResourceError> {
    let target = input.target;
    if !target.is_ready() {
        return Err(err("TARGET_NOT_READY", "本组目标还没确认"));
    }
    if input.catalog_version.trim().is_empty()
        || input.catalog_version.encode_utf16().count() > MOTHER_CATALOG_VERSION_MAX
    {
        return Err(err("INVALID_CATALOG_VERSION", "图鉴版本无效"));
    }
    if !target.catalog_version.is_empty() && target.catalog_version != input.catalog_version {
        return Err(err(
            "INVALID_CATALOG_VERSION",
            "图鉴已更新，请先更新本组目标",
        ));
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
    if keys.len() > STUD_RESOURCE_MAX_ACCOUNTS {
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

    let mut egg_groups_by_game_id: HashMap<u32, Vec<i64>> = HashMap::new();
    for entry in input.species {
        let groups: Vec<i64> = entry
            .egg_groups
            .iter()
            .copied()
            .filter(|group| is_breedable_group(*group))
            .map(i64::from)
            .collect();
        egg_groups_by_game_id.insert(entry.game_id, groups);
    }
    let male_capable: HashSet<u32> = input
        .species
        .iter()
        .filter(|entry| entry.male_capable == Some(true))
        .map(|entry| entry.game_id)
        .collect();

    let mut accounts: Vec<SharedStudAccount> = Vec::new();
    for key in &keys {
        let Some(snapshot) = snapshots_by_key.get(key) else {
            return Err(err(
                "ACCOUNT_NOT_FOUND",
                format!("本机没有账号 {}，请先导入或云同步", key),
            ));
        };
        if !is_valid_iso_timestamp(&snapshot.exported_at) {
            return Err(err(
                "INVALID_EXPORTED_AT",
                format!("账号 {} 的数据导出时间无效", key),
            ));
        }

        let mut covered: Vec<StudSlotCoverage> = Vec::new();
        let mut breedable: Vec<StudSlotCoverage> = Vec::new();
        for slot in &target.slots {
            let matched: Vec<_> = snapshot
                .pets
                .iter()
                .filter(|pet| {
                    egg_groups_by_game_id
                        .get(&pet.game_id)
                        .map(|groups| groups.contains(&slot.group_id))
                        .unwrap_or(false)
                        && classify_grade(pet, target.mode) == Some(slot.grade)
                })
                .collect();
            let carriers: Vec<_> = matched
                .iter()
                .copied()
                .filter(|pet| pet.nature == slot.nature_name)
                .collect();
            let males: Vec<_> = matched
                .iter()
                .copied()
                .filter(|pet| pet.gender == PetGender::Male)
                .collect();
            if let Some(stud) = carriers
                .iter()
                .copied()
                .find(|pet| pet.gender == PetGender::Male)
            {
                covered.push(StudSlotCoverage {
                    group_id: slot.group_id,
                    nature_id: slot.nature_id,
                    grade: slot.grade,
                    game_id: stud.game_id,
                });
                continue;
            }
            let mother = carriers
                .iter()
                .copied()
                .find(|pet| pet.gender == PetGender::Female && male_capable.contains(&pet.game_id));
            if let Some(mother) = mother {
                if !males.is_empty() {
                    breedable.push(StudSlotCoverage {
                        group_id: slot.group_id,
                        nature_id: slot.nature_id,
                        grade: slot.grade,
                        game_id: mother.game_id,
                    });
                }
            }
        }
        if covered.len() + breedable.len() > STUD_RESOURCE_MAX_SLOTS_PER_ACCOUNT {
            return Err(err(
                "TOO_MANY_SLOTS",
                format!("账号 {} 的覆盖格超过上限", key),
            ));
        }
        accounts.push(SharedStudAccount {
            account_key: key.clone(),
            account_name: snapshot.account_name.clone(),
            source_exported_at: snapshot.exported_at.clone(),
            covered: sort_slots(covered),
            breedable: sort_slots(breedable),
        });
    }
    accounts.sort_by(|a, b| compare_account_key(&a.account_key, &b.account_key));

    Ok(StudResourceDraft {
        schema_version: 1,
        kind: "stud".to_string(),
        mode: target.mode,
        catalog_version: input.catalog_version.to_string(),
        target_id: stud_slot_set_id_of(target),
        target_revision: input.target_revision,
        accounts,
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedAccount {
    pub account_key: String,
    pub added_slots: Vec<String>,
    pub removed_slots: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudResourceDiff {
    pub added_slots: Vec<String>,
    pub removed_slots: Vec<String>,
    pub added_accounts: Vec<String>,
    pub removed_accounts: Vec<String>,
    pub changed_accounts: Vec<ChangedAccount>,
    /// 同一格在「已覆盖 / 仅可迭代」之间迁移的槽位（需要重新发布）。
    pub reclassified_slots: Vec<String>,
    pub unchanged: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSlotKeys {
    account_key: String,
    covered: Vec<String>,
    breedable: Vec<String>,
}

fn coverage_keys(draft: &StudResourceDraft) -> Vec<AccountSlotKeys> {
    let key = |s: &StudSlotCoverage| slot_key_of(s.group_id, s.nature_id, s.grade);
    draft
        .accounts
        .iter()
        .map(|a| AccountSlotKeys {
            account_key: a.account_key.clone(),
            covered: a.covered.iter().map(key).collect(),
            breedable: a.breedable.iter().map(key).collect(),
        })
        .collect()
}

pub fn diff_stud_resources(
    previous: &StudResourceDraft,
    next: &StudResourceDraft,
) -> StudResourceDiff {
    let same_identity = previous.mode == next.mode
        && previous.target_id == next.target_id
        && previous.target_revision == next.target_revision
        && previous.catalog_version == next.catalog_version;
    diff_coverage_keys(
        &coverage_keys(previous),
        &coverage_keys(next),
        same_identity,
    )
}

/// Compare projected slot keys without discarding older clients' missing nature IDs.
pub fn diff_coverage_keys(
    previous: &[AccountSlotKeys],
    next: &[AccountSlotKeys],
    same_identity: bool,
) -> StudResourceDiff {
    let slots = |accounts: &[AccountSlotKeys]| {
        accounts
            .iter()
            .map(|a| {
                (
                    a.account_key.clone(),
                    a.covered
                        .iter()
                        .chain(&a.breedable)
                        .cloned()
                        .collect::<HashSet<_>>(),
                )
            })
            .collect::<HashMap<_, _>>()
    };
    let categories = |accounts: &[AccountSlotKeys]| {
        accounts
            .iter()
            .map(|a| {
                let mut seen = HashSet::new();
                let items = a
                    .covered
                    .iter()
                    .map(|key| format!("covered:{key}"))
                    .chain(a.breedable.iter().map(|key| format!("breedable:{key}")))
                    .filter(|key| seen.insert(key.clone()))
                    .collect::<Vec<_>>();
                (a.account_key.clone(), items)
            })
            .collect::<HashMap<_, _>>()
    };
    let (prev, after) = (slots(previous), slots(next));
    let (prev_cat_lists, after_cat_lists) = (categories(previous), categories(next));
    let mut added_accounts: Vec<String> = after
        .keys()
        .filter(|key| !prev.contains_key(*key))
        .cloned()
        .collect();
    added_accounts.sort_by(|a, b| compare_account_key(a, b));
    let mut removed_accounts: Vec<String> = prev
        .keys()
        .filter(|key| !after.contains_key(*key))
        .cloned()
        .collect();
    removed_accounts.sort_by(|a, b| compare_account_key(a, b));

    let mut changed_accounts: Vec<ChangedAccount> = Vec::new();
    let mut shared_keys: Vec<String> = after
        .keys()
        .filter(|key| prev.contains_key(*key))
        .cloned()
        .collect();
    shared_keys.sort_by(|a, b| compare_account_key(a, b));
    for key in shared_keys {
        let empty: HashSet<String> = HashSet::new();
        let before = prev.get(&key).unwrap_or(&empty);
        let current = after.get(&key).unwrap_or(&empty);
        let mut added: Vec<String> = current
            .iter()
            .filter(|slot| !before.contains(*slot))
            .cloned()
            .collect();
        added.sort();
        let mut removed: Vec<String> = before
            .iter()
            .filter(|slot| !current.contains(*slot))
            .cloned()
            .collect();
        removed.sort();
        if !added.is_empty() || !removed.is_empty() {
            changed_accounts.push(ChangedAccount {
                account_key: key,
                added_slots: added,
                removed_slots: removed,
            });
        }
    }

    let union_slots = |accounts: &HashMap<String, HashSet<String>>| -> HashSet<String> {
        accounts
            .values()
            .flat_map(|slots| slots.iter().cloned())
            .collect()
    };
    let before_all = union_slots(&prev);
    let after_all = union_slots(&after);
    let mut added_slots: Vec<String> = after_all
        .iter()
        .filter(|slot| !before_all.contains(*slot))
        .cloned()
        .collect();
    added_slots.sort();
    let mut removed_slots: Vec<String> = before_all
        .iter()
        .filter(|slot| !after_all.contains(*slot))
        .cloned()
        .collect();
    removed_slots.sort();

    let category_of_bare = |draft: &[AccountSlotKeys],
                            sets: &HashMap<String, Vec<String>>|
     -> HashMap<String, String> {
        let mut map: HashMap<String, String> = HashMap::new();
        for account in draft {
            if let Some(items) = sets.get(&account.account_key) {
                for item in items {
                    if let Some(separator) = item.find(':') {
                        let bare = &item[separator + 1..];
                        let category = &item[..separator];
                        let next = match map.get(bare) {
                            None => category.to_string(),
                            Some(current) => format!("{}+{}", current, category),
                        };
                        map.insert(bare.to_string(), next);
                    }
                }
            }
        }
        map
    };
    let before_categories = category_of_bare(previous, &prev_cat_lists);
    let after_categories = category_of_bare(next, &after_cat_lists);
    let mut reclassified_slots: Vec<String> = after_categories
        .iter()
        .filter(|(bare, category)| {
            before_categories
                .get(*bare)
                .map(|b| b != *category)
                .unwrap_or(false)
        })
        .map(|(bare, _)| bare.clone())
        .collect();
    reclassified_slots.sort();

    let same_categories = prev_cat_lists.len() == after_cat_lists.len()
        && after_cat_lists.iter().all(|(key, set)| {
            prev_cat_lists
                .get(key)
                .map(|before| {
                    let before_set: HashSet<&String> = before.iter().collect();
                    let after_set: HashSet<&String> = set.iter().collect();
                    before_set == after_set
                })
                .unwrap_or(false)
        });

    let unchanged = same_identity
        && same_categories
        && added_slots.is_empty()
        && removed_slots.is_empty()
        && added_accounts.is_empty()
        && removed_accounts.is_empty()
        && changed_accounts.is_empty();

    StudResourceDiff {
        added_slots,
        removed_slots,
        added_accounts,
        removed_accounts,
        changed_accounts,
        reclassified_slots,
        unchanged,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SignatureAccount {
    account_key: String,
    account_name: String,
    source_exported_at: String,
    covered: Vec<StudSlotCoverage>,
    breedable: Vec<StudSlotCoverage>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SignatureResource {
    schema_version: u32,
    kind: String,
    mode: TargetMode,
    catalog_version: String,
    target_id: String,
    target_revision: i64,
    accounts: Vec<SignatureAccount>,
}

pub fn stud_resource_signature(resource: &StudResourceDraft) -> String {
    let mut accounts: Vec<SignatureAccount> = resource
        .accounts
        .iter()
        .map(|account| SignatureAccount {
            account_key: account.account_key.clone(),
            account_name: account.account_name.clone(),
            source_exported_at: account.source_exported_at.clone(),
            covered: sort_slots(account.covered.clone()),
            breedable: sort_slots(account.breedable.clone()),
        })
        .collect();
    accounts.sort_by(|a, b| compare_account_key(&a.account_key, &b.account_key));
    let signature = SignatureResource {
        schema_version: resource.schema_version,
        kind: resource.kind.clone(),
        mode: resource.mode,
        catalog_version: resource.catalog_version.clone(),
        target_id: resource.target_id.clone(),
        target_revision: resource.target_revision,
        accounts,
    };
    serde_json::to_string(&signature).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn species(game_id: u32, groups: &[i32], male_capable: Option<bool>) -> Species {
        let mut sp: Species =
            serde_json::from_value(serde_json::json!({ "gameId": game_id })).unwrap();
        sp.egg_groups = groups.to_vec();
        sp.male_capable = male_capable;
        sp
    }

    fn pet(game_id: u32, gender: PetGender, nature: &str) -> crate::pet_filters::OwnedPet {
        let mut p: crate::pet_filters::OwnedPet = serde_json::from_value(serde_json::json!({
            "gameId": game_id,
            "name": "测试兽",
        }))
        .unwrap();
        p.gender = gender;
        p.nature = nature.to_string();
        p.voice_db = 120.0;
        p.medal_body = "大块头".to_string();
        p
    }

    fn snapshot(
        key: &str,
        game_id: f64,
        pets: Vec<crate::pet_filters::OwnedPet>,
    ) -> ParsedAccountSnapshot {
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

    fn target(mode: TargetMode, groups: &[(i64, i64, &str, PetGrade)]) -> StudTargetConfig {
        StudTargetConfig {
            mode,
            catalog_version: "v1".to_string(),
            slots: groups
                .iter()
                .map(|(group_id, nature_id, nature_name, grade)| StudTargetSlot {
                    group_id: *group_id,
                    nature_id: *nature_id,
                    nature_name: nature_name.to_string(),
                    grade: *grade,
                })
                .collect(),
        }
    }

    #[test]
    fn target_id_stable_and_mode_sensitive() {
        let t = target(
            TargetMode::Medal,
            &[
                (5, 1, "固执", PetGrade::DaWan),
                (2, 3, "开朗", PetGrade::XiaoCu),
            ],
        );
        let id = stud_slot_set_id_of(&t);
        let mut reversed = t.clone();
        reversed.slots.reverse();
        assert_eq!(id, stud_slot_set_id_of(&reversed));
        assert!(id.starts_with("stud-") && id.len() == 13);
        let mut other_mode = t.clone();
        other_mode.mode = TargetMode::Perfect;
        assert_ne!(id, stud_slot_set_id_of(&other_mode));
    }

    #[test]
    fn build_covered_breedable_and_sort() {
        let sp = vec![
            species(201, &[5], Some(true)),
            species(202, &[5], Some(false)),
            species(203, &[16], Some(true)),
        ];
        // 201 公（固执，大块头+声音 120 → 大奖 DaWan）→ covered
        // 201 母（固执）可出公，账号内有任意公 → breedable
        let pets = vec![
            pet(201, PetGender::Male, "固执"),
            pet(201, PetGender::Female, "固执"),
        ];
        let snaps = vec![snapshot("uid:2", 2.0, pets)];
        let t = target(TargetMode::Medal, &[(5, 1, "固执", PetGrade::DaWan)]);
        let draft = build_stud_resource(&BuildStudResourceInput {
            snapshots: &snaps,
            selected_account_keys: &["uid:2".to_string()],
            species: &sp,
            catalog_version: "v1",
            target: &t,
            target_revision: 3,
        })
        .unwrap();
        assert_eq!(draft.target_id, stud_slot_set_id_of(&t));
        assert_eq!(draft.kind, "stud");
        assert_eq!(draft.target_revision, 3);
        assert_eq!(draft.accounts.len(), 1);
        let account = &draft.accounts[0];
        assert_eq!(account.covered.len(), 1);
        assert_eq!(account.covered[0].game_id, 201);
        assert!(
            account.breedable.is_empty(),
            "covered 优先，不再计 breedable"
        );
    }

    #[test]
    fn build_breedable_when_no_stud() {
        let sp = vec![
            species(201, &[5], Some(true)),
            species(202, &[5], Some(false)),
        ];
        // 只有母的 201（能出公）+ 一只不同性格的公 202 → breedable
        let pets = vec![
            pet(201, PetGender::Female, "固执"),
            pet(202, PetGender::Male, "开朗"),
        ];
        let snaps = vec![snapshot("uid:7", 7.0, pets)];
        let t = target(TargetMode::Medal, &[(5, 1, "固执", PetGrade::DaWan)]);
        let draft = build_stud_resource(&BuildStudResourceInput {
            snapshots: &snaps,
            selected_account_keys: &["uid:7".to_string()],
            species: &sp,
            catalog_version: "v1",
            target: &t,
            target_revision: 1,
        })
        .unwrap();
        assert_eq!(draft.accounts[0].covered.len(), 0);
        assert_eq!(draft.accounts[0].breedable.len(), 1);
        assert_eq!(draft.accounts[0].breedable[0].game_id, 201);
    }

    #[test]
    fn build_rejects_invalid_inputs() {
        let sp = vec![species(201, &[5], Some(true))];
        let t = target(TargetMode::Medal, &[(5, 1, "固执", PetGrade::DaWan)]);
        let snaps = vec![snapshot("uid:1", 1.0, vec![])];
        let call = |keys: &[&str], catalog: &str| {
            let keys: Vec<String> = keys.iter().map(|k| k.to_string()).collect();
            build_stud_resource(&BuildStudResourceInput {
                snapshots: &snaps,
                selected_account_keys: &keys,
                species: &sp,
                catalog_version: catalog,
                target: &t,
                target_revision: 1,
            })
            .err()
            .map(|e| e.code)
        };
        assert_eq!(call(&[], "v1"), Some("NO_SELECTED_ACCOUNTS"));
        assert_eq!(call(&["name:abc"], "v1"), Some("INVALID_ACCOUNT_KEY"));
        assert_eq!(call(&["uid:9"], "v1"), Some("ACCOUNT_NOT_FOUND"));
        assert_eq!(call(&["uid:1"], " "), Some("INVALID_CATALOG_VERSION"));
        assert_eq!(call(&["uid:1"], "v2"), Some("INVALID_CATALOG_VERSION"));
        let mut empty = t.clone();
        empty.slots.clear();
        let keys = vec!["uid:1".to_string()];
        let e = build_stud_resource(&BuildStudResourceInput {
            snapshots: &snaps,
            selected_account_keys: &keys,
            species: &sp,
            catalog_version: "v1",
            target: &empty,
            target_revision: 1,
        })
        .err()
        .unwrap();
        assert_eq!(e.code, "TARGET_NOT_READY");
        // 没有游戏 UID
        let mut bad = snapshot("uid:1", 0.0, vec![]);
        bad.account_name = "号甲".into();
        let snaps_bad = vec![bad];
        let e = build_stud_resource(&BuildStudResourceInput {
            snapshots: &snaps_bad,
            selected_account_keys: &keys,
            species: &sp,
            catalog_version: "v1",
            target: &t,
            target_revision: 1,
        })
        .err()
        .unwrap();
        assert_eq!(e.code, "MISSING_GAME_ID");
    }

    #[test]
    fn diff_detects_add_remove_reclassify_and_identity() {
        let sp = vec![
            species(201, &[5], Some(true)),
            species(202, &[5], Some(false)),
        ];
        let t = target(TargetMode::Medal, &[(5, 1, "固执", PetGrade::DaWan)]);
        let snaps_full = vec![snapshot(
            "uid:2",
            2.0,
            vec![pet(201, PetGender::Male, "固执")],
        )];
        let snaps_breed = vec![snapshot(
            "uid:2",
            2.0,
            vec![
                pet(201, PetGender::Female, "固执"),
                pet(202, PetGender::Male, "开朗"),
            ],
        )];
        let build = |snaps: &[ParsedAccountSnapshot], target: &StudTargetConfig, rev: i64| {
            let keys = vec!["uid:2".to_string()];
            build_stud_resource(&BuildStudResourceInput {
                snapshots: snaps,
                selected_account_keys: &keys,
                species: &sp,
                catalog_version: "v1",
                target,
                target_revision: rev,
            })
            .unwrap()
        };
        let covered = build(&snaps_full, &t, 1);
        let breedable = build(&snaps_breed, &t, 1);
        let same = covered.clone();
        let d = diff_stud_resources(&covered, &same);
        assert!(d.unchanged);
        assert!(d.changed_accounts.is_empty());
        let d2 = diff_stud_resources(&covered, &breedable);
        assert!(!d2.unchanged);
        assert!(d2.added_slots.is_empty() && d2.removed_slots.is_empty());
        assert!(
            d2.changed_accounts.is_empty(),
            "同格 covered↔breedable 集合相同，不进 changedAccounts"
        );
        assert_eq!(d2.reclassified_slots, vec!["5:1:大婉".to_string()]);
        // 仅修订变化 → unchanged=false
        let covered_rev2 = build(&snaps_full, &t, 2);
        let d3 = diff_stud_resources(&covered, &covered_rev2);
        assert!(!d3.unchanged);
        assert_eq!(d3.reclassified_slots.len(), 0);
        // 增删槽位
        let t2 = target(
            TargetMode::Medal,
            &[
                (5, 1, "固执", PetGrade::DaWan),
                (5, 2, "开朗", PetGrade::DaWan),
            ],
        );
        let snaps_more = vec![snapshot(
            "uid:2",
            2.0,
            vec![
                pet(201, PetGender::Male, "固执"),
                pet(201, PetGender::Male, "开朗"),
            ],
        )];
        let more = build(&snaps_more, &t2, 1);
        let d4 = diff_stud_resources(&covered, &more);
        assert_eq!(d4.added_slots, vec!["5:2:大婉".to_string()]);
        assert_eq!(d4.changed_accounts.len(), 1);
        assert_eq!(
            d4.changed_accounts[0].added_slots,
            vec!["5:2:大婉".to_string()]
        );
        let d5 = diff_stud_resources(&more, &covered);
        assert_eq!(d5.removed_slots, vec!["5:2:大婉".to_string()]);
    }

    #[test]
    fn signature_is_canonical_json() {
        let draft = StudResourceDraft {
            schema_version: 1,
            kind: "stud".to_string(),
            mode: TargetMode::Perfect,
            catalog_version: "v1".to_string(),
            target_id: "stud-00000000".to_string(),
            target_revision: 2,
            accounts: vec![SharedStudAccount {
                account_key: "uid:9".to_string(),
                account_name: "甲".to_string(),
                source_exported_at: "2026-12-30T08:00:00.000Z".to_string(),
                covered: vec![StudSlotCoverage {
                    group_id: 5,
                    nature_id: 1,
                    grade: PetGrade::DaWan,
                    game_id: 201,
                }],
                breedable: vec![],
            }],
        };
        let sig = stud_resource_signature(&draft);
        assert!(sig.starts_with("{\"schemaVersion\":1,\"kind\":\"stud\",\"mode\":\"perfect\",\"catalogVersion\":\"v1\",\"targetId\":\"stud-00000000\",\"targetRevision\":2,\"accounts\":[{\"accountKey\":\"uid:9\""));
        assert!(sig.contains("\"grade\":\"大婉\""));
        assert_eq!(sig, stud_resource_signature(&draft.clone()));
    }
}
