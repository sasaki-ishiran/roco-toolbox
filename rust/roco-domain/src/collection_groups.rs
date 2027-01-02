//! 小组收集二期：母本组 / 种公组的跨端类型、常量与纯校验（移植自 `src/shared/collectionGroups.ts`）。
use crate::mother_groups::{SharedProductionLine, MOTHER_CRITERIA_ID};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

pub const COLLECTION_GROUP_SCHEMA_VERSION: i64 = 1;
pub const COLLECTION_GROUP_TYPES: [&str; 2] = ["mother", "stud"];
pub const TARGET_MODES: [&str; 3] = ["single", "medal", "perfect"];
pub const SINGLE_MEDAL_GRADES: [&str; 6] = ["大块头","小不点","婉转声","+100","粗嗓门","-100"];
pub const TARGET_GRADES: [&str; 4] = ["大婉", "小婉", "大粗", "小粗"];
pub const MOTHER_TARGET_VOICES: [&str; 4] = ["婉转声", "+100", "-100", "粗嗓门"];
pub const MOTHER_TARGET_BODIES: [&str; 2] = ["大块头", "小不点"];
pub const STUD_TARGET_MAX_SLOTS: usize = 256;
pub const STUD_RESOURCE_MAX_SLOTS_PER_ACCOUNT: usize = 512;
pub const STUD_RESOURCE_MAX_ACCOUNTS: usize = 50;
pub const STUD_RESOURCE_MAX_BODY_BYTES: usize = 256 * 1024;
pub const TASK_STATUSES: [&str; 3] = ["open", "claimed", "closed"];
pub const DEMAND_STATUSES: [&str; 3] = ["open", "claimed", "done"];
pub const DEMAND_NATURE_MAX: usize = 6;
pub const DEMAND_NATURE_LENGTH_MAX: usize = 8;
pub const DEMAND_LIMIT_PER_ACCOUNT: i64 = 10;
pub const DEMAND_LIMIT_PER_MEMBER_CAP: i64 = 40;
pub const DEMAND_LIMIT_PER_GROUP: i64 = 400;
pub const DEMAND_GENDERS: [&str; 3] = ["母", "公", ""];
pub const DEMAND_BODIES: [&str; 5] = ["大块头", "小不点", "满体重", "零体重", ""];
pub const DEMAND_VOICES: [&str; 5] = ["+100", "-100", "婉转声", "粗嗓门", ""];
pub const DEFAULT_DEMAND_GENDER: &str = "母";
pub const DEFAULT_DEMAND_BODY: &str = "大块头";
pub const DEFAULT_DEMAND_VOICE: &str = "+100";
pub const DEMAND_RECENT_COMPLETED_LIMIT: usize = 20;
pub const NATURE_OVERRIDE_MAX_EGGS: usize = 900;
pub const NATURE_OVERRIDE_MAX_NATURES: usize = 6;

pub fn target_mode_label(mode: &str) -> &'static str {
    match mode {
        "single" => "单牌",
        "medal" => "双牌",
        "perfect" => "满分双牌",
        _ => "",
    }
}

pub fn demand_status_label(status: &str) -> &'static str {
    match status {
        "open" => "待承接",
        "claimed" => "已接单",
        "done" => "已完成",
        _ => "",
    }
}

pub fn mother_voices_for_target_mode(mode: &str) -> Vec<&'static str> {
    if mode == "perfect" {
        vec!["+100", "-100"]
    } else {
        vec!["婉转声", "粗嗓门"]
    }
}

/// FNV-1a 32bit（按 UTF-16 码元，与 JS `charCodeAt` 一致），仅用于生成短标识。
pub fn fnv1a(text: &str) -> String {
    let mut hash: u32 = 0x811c9dc5;
    for unit in text.encode_utf16() {
        hash ^= u32::from(unit);
        hash = hash.wrapping_mul(0x01000193);
    }
    format!("{:08x}", hash)
}

/// 推荐性格覆盖表的稳定签名：键排序、值去重排序，空值忽略。
pub fn nature_overrides_signature(overrides: Option<&HashMap<String, Vec<String>>>) -> String {
    let Some(overrides) = overrides else {
        return String::new();
    };
    let mut keys: Vec<&String> = overrides
        .iter()
        .filter(|(_, values)| !values.is_empty())
        .map(|(key, _)| key)
        .collect();
    keys.sort_by(|a, b| {
        let na = a.parse::<f64>().ok().filter(|v| v.is_finite());
        let nb = b.parse::<f64>().ok().filter(|v| v.is_finite());
        match (na, nb) {
            (Some(x), Some(y)) if x != y => x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal),
            _ => a.cmp(b),
        }
    });
    keys.into_iter()
        .map(|key| {
            let mut values: Vec<String> = overrides[key].clone();
            values.sort();
            values.dedup();
            format!("{}:{}", key, values.join("/"))
        })
        .collect::<Vec<_>>()
        .join("|")
}

#[derive(Debug, Clone, Default)]
pub struct MotherCriteriaInput<'a> {
    pub mode: String,
    pub bodies: Vec<String>,
    pub voices: Vec<String>,
    pub require_recommended_natures: Option<bool>,
    pub nature_overrides: Option<&'a HashMap<String, Vec<String>>>,
    pub catalog_version: String,
}

pub fn mother_criteria_id_of(input: &MotherCriteriaInput) -> String {
    let mut bodies: Vec<String> = input.bodies.clone();
    bodies.sort();
    bodies.dedup();
    let mut voices: Vec<String> = input.voices.clone();
    voices.sort();
    voices.dedup();
    let bodies = bodies.join(",");
    let voices = voices.join(",");
    let require = input.require_recommended_natures == Some(true);
    let is_default = input.mode == "perfect" && bodies == "大块头" && voices == "+100";
    if is_default && !require {
        return MOTHER_CRITERIA_ID.to_string();
    }
    let natures = if require {
        format!(
            "|natures|{}",
            nature_overrides_signature(input.nature_overrides)
        )
    } else {
        String::new()
    };
    format!(
        "mother-v3-{}",
        fnv1a(&format!("{}|{}|{}{}", input.mode, bodies, voices, natures))
    )
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MotherTargetConfig {
    pub kind: String,
    pub criteria_id: String,
    pub mode: String,
    pub bodies: Vec<String>,
    pub voices: Vec<String>,
    pub catalog_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub require_recommended_natures: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nature_overrides: Option<HashMap<String, Vec<String>>>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct StudTargetSlot {
    pub group_id: i64,
    pub nature_id: i64,
    pub nature_name: String,
    pub grade: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct StudTargetConfig {
    pub kind: String,
    pub mode: String,
    pub catalog_version: String,
    pub slots: Vec<StudTargetSlot>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum GroupTargetConfig {
    Mother(MotherTargetConfig),
    Stud(StudTargetConfig),
}

pub fn parent_label(target: &MotherTargetConfig) -> String {
    let bodies = if target.bodies.is_empty() {
        "体型不限".to_string()
    } else {
        target.bodies.join("/")
    };
    let voices = if target.voices.is_empty() {
        "声音不限".to_string()
    } else {
        target.voices.join("/")
    };
    format!(
        "母 · {} · {} · {}{}",
        bodies,
        voices,
        target_mode_label(&target.mode),
        if target.require_recommended_natures == Some(true) {
            " · 推荐性格"
        } else {
            ""
        }
    )
}

pub fn mother_target_label<'a>(target: &'a MotherTargetConfig) -> String {
    parent_label(target)
}

pub fn slot_key_of(slot: &StudTargetSlot) -> String {
    format!("{}:{}:{}", slot.group_id, slot.nature_id, slot.grade)
}

pub fn stud_slot_set_id_of(mode: &str, slots: &[StudTargetSlot]) -> String {
    let mut keys: Vec<String> = slots.iter().map(slot_key_of).collect();
    keys.sort();
    format!("stud-{}", fnv1a(&format!("{}|{}", mode, keys.join(","))))
}

pub fn mother_target_key(egg_game_id: &str) -> String {
    format!("mother:{}", egg_game_id)
}

pub fn stud_target_key(slot: &StudTargetSlot) -> String {
    format!("stud:{}", slot_key_of(slot))
}

pub fn default_mother_target(catalog_version: &str) -> MotherTargetConfig {
    MotherTargetConfig {
        kind: "mother".into(),
        criteria_id: MOTHER_CRITERIA_ID.into(),
        mode: "perfect".into(),
        bodies: vec!["大块头".into()],
        voices: vec!["+100".into()],
        catalog_version: catalog_version.into(),
        ..Default::default()
    }
}

pub fn empty_stud_target(catalog_version: &str) -> StudTargetConfig {
    StudTargetConfig {
        kind: "stud".into(),
        mode: "perfect".into(),
        catalog_version: catalog_version.into(),
        slots: vec![],
    }
}

pub fn demand_limit_per_member(account_count: f64) -> i64 {
    let accounts = if account_count.is_finite() && account_count > 0.0 {
        account_count.floor()
    } else {
        1.0
    };
    let accounts = if accounts > 1e9 {
        1_000_000_000i64
    } else {
        accounts as i64
    };
    (DEMAND_LIMIT_PER_ACCOUNT.saturating_mul(accounts)).min(DEMAND_LIMIT_PER_MEMBER_CAP)
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SharedStudSlotCoverage {
    pub group_id: i64,
    pub nature_id: i64,
    pub grade: String,
    pub game_id: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SharedStudAccount {
    pub account_key: String,
    pub account_name: String,
    pub source_exported_at: String,
    pub covered: Vec<SharedStudSlotCoverage>,
    pub breedable: Vec<SharedStudSlotCoverage>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DemandCriteria {
    pub egg_game_id: f64,
    pub nature: String,
    pub gender: String,
    pub body: String,
    pub voice: String,
}

pub fn demand_key_of(demand: &DemandCriteria) -> String {
    format!(
        "{}:{}:{}:{}:{}",
        demand.egg_game_id, demand.nature, demand.gender, demand.body, demand.voice
    )
}

pub fn is_demand_gender(value: &str) -> bool {
    DEMAND_GENDERS.contains(&value)
}

pub fn is_valid_demand_natures(value: &serde_json::Value) -> bool {
    let Some(items) = value.as_array() else {
        return false;
    };
    if items.len() > DEMAND_NATURE_MAX {
        return false;
    }
    items.iter().all(|item| match item.as_str() {
        Some(nature) => {
            !nature.trim().is_empty() && nature.encode_utf16().count() <= DEMAND_NATURE_LENGTH_MAX
        }
        None => false,
    })
}

pub fn is_collection_group_type(value: &str) -> bool {
    COLLECTION_GROUP_TYPES.contains(&value)
}

pub fn is_target_mode(value: &str) -> bool {
    TARGET_MODES.contains(&value)
}

pub fn is_target_grade(value: &str) -> bool {
    TARGET_GRADES.contains(&value) || SINGLE_MEDAL_GRADES.contains(&value)
}
pub fn is_target_grade_for_mode(value:&str,mode:&str)->bool {
    if mode=="single" {SINGLE_MEDAL_GRADES.contains(&value)} else {TARGET_GRADES.contains(&value)}
}

fn valid_nature_name(value: &str) -> bool {
    !value.trim().is_empty() && value.encode_utf16().count() <= 8
}

pub fn overrides_are_valid(overrides: &HashMap<String, Vec<String>>) -> bool {
    if overrides.len() > NATURE_OVERRIDE_MAX_EGGS {
        return false;
    }
    overrides.iter().all(|(key, natures)| {
        let bytes = key.as_bytes();
        !bytes.is_empty()
            && bytes[0] != b'0'
            && bytes.iter().all(|b| b.is_ascii_digit())
            && !natures.is_empty()
            && natures.len() <= NATURE_OVERRIDE_MAX_NATURES
            && natures.iter().all(|n| valid_nature_name(n))
    })
}

pub fn is_valid_nature_overrides(value: &serde_json::Value) -> bool {
    let Some(obj) = value.as_object() else {
        return false;
    };
    if obj.len() > NATURE_OVERRIDE_MAX_EGGS {
        return false;
    }
    obj.iter().all(|(key, natures)| {
        let bytes = key.as_bytes();
        if bytes.is_empty() || bytes[0] == b'0' || !bytes.iter().all(|b| b.is_ascii_digit()) {
            return false;
        }
        let Some(items) = natures.as_array() else {
            return false;
        };
        if items.is_empty() || items.len() > NATURE_OVERRIDE_MAX_NATURES {
            return false;
        }
        items
            .iter()
            .all(|n| n.as_str().is_some_and(valid_nature_name))
    })
}

pub fn is_valid_mother_target(target: &MotherTargetConfig) -> bool {
    let allowed = mother_voices_for_target_mode(&target.mode);
    if target.voices.is_empty() || target.bodies.is_empty() {
        return false;
    }
    if target
        .voices
        .iter()
        .any(|voice| !allowed.contains(&voice.as_str()))
    {
        return false;
    }
    if !target
        .bodies
        .iter()
        .all(|body| MOTHER_TARGET_BODIES.contains(&body.as_str()))
    {
        return false;
    }
    if let Some(overrides) = &target.nature_overrides {
        if !overrides_are_valid(overrides) {
            return false;
        }
    }
    true
}

pub fn is_valid_stud_target(target: &StudTargetConfig) -> bool {
    if !is_target_mode(&target.mode) {
        return false;
    }
    if target.slots.is_empty() || target.slots.len() > STUD_TARGET_MAX_SLOTS {
        return false;
    }
    let mut seen = HashSet::new();
    for slot in &target.slots {
        if slot.group_id <= 0
            || slot.group_id > 9_007_199_254_740_991
            || slot.nature_id <= 0
            || slot.nature_id > 9_007_199_254_740_991
            || !is_target_grade_for_mode(&slot.grade,&target.mode)
            || slot.nature_name.trim().is_empty()
        {
            return false;
        }
        if !seen.insert(slot_key_of(slot)) {
            return false;
        }
    }
    true
}

pub fn is_target_ready(group_type: &str, target: Option<&GroupTargetConfig>) -> bool {
    let Some(target) = target else {
        return false;
    };
    if group_type == "mother" {
        matches!(target, GroupTargetConfig::Mother(m) if !m.criteria_id.is_empty())
    } else {
        matches!(target, GroupTargetConfig::Stud(s) if !s.slots.is_empty())
    }
}

/// 保留给上层复用：共享资源类型别名（字段与 TS 同名 camelCase）。
pub type SharedProductionLines = Vec<SharedProductionLine>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn criteria_ids_labels_and_slot_ids() {
        let mut default_input = MotherCriteriaInput {
            mode: "perfect".into(),
            bodies: vec!["大块头".into()],
            voices: vec!["+100".into()],
            ..Default::default()
        };
        assert_eq!(mother_criteria_id_of(&default_input), MOTHER_CRITERIA_ID);
        default_input.require_recommended_natures = Some(true);
        assert!(mother_criteria_id_of(&default_input).starts_with("mother-v3-"));
        let mut overrides = HashMap::new();
        overrides.insert(
            "10".to_string(),
            vec!["固执".to_string(), "固执".to_string(), "开朗".to_string()],
        );
        overrides.insert("2".to_string(), vec!["胆小".to_string()]);
        overrides.insert("3".to_string(), vec![]);
        assert_eq!(
            nature_overrides_signature(Some(&overrides)),
            "2:胆小|10:固执/开朗"
        );
        let mut target = default_mother_target("v1");
        assert_eq!(
            mother_target_label(&target),
            "母 · 大块头 · +100 · 满分双牌"
        );
        target.require_recommended_natures = Some(true);
        assert_eq!(
            mother_target_label(&target),
            "母 · 大块头 · +100 · 满分双牌 · 推荐性格"
        );
        target.bodies = vec![];
        assert_eq!(
            mother_target_label(&target),
            "母 · 体型不限 · +100 · 满分双牌 · 推荐性格"
        );
        assert_eq!(
            mother_voices_for_target_mode("medal"),
            vec!["婉转声", "粗嗓门"]
        );
        assert_eq!(
            mother_voices_for_target_mode("perfect"),
            vec!["+100", "-100"]
        );
        let slot_a = StudTargetSlot {
            group_id: 2,
            nature_id: 5,
            nature_name: "固执".into(),
            grade: "大婉".into(),
        };
        let slot_b = StudTargetSlot {
            group_id: 1,
            nature_id: 3,
            nature_name: "胆小".into(),
            grade: "小婉".into(),
        };
        assert_eq!(slot_key_of(&slot_a), "2:5:大婉");
        assert_eq!(stud_target_key(&slot_a), "stud:2:5:大婉");
        assert_eq!(mother_target_key("3775"), "mother:3775");
        assert_eq!(
            stud_slot_set_id_of("perfect", &[slot_a.clone(), slot_b.clone()]),
            stud_slot_set_id_of("perfect", &[slot_b, slot_a])
        );
        assert_eq!(fnv1a("hello"), "4f9f2cab");
        assert_eq!(demand_limit_per_member(0.0), 10);
        assert_eq!(demand_limit_per_member(2.9), 20);
        assert_eq!(demand_limit_per_member(4.0), 40);
        assert_eq!(demand_limit_per_member(99.0), 40);
        let d = DemandCriteria {
            egg_game_id: 3775.0,
            nature: "固执".into(),
            gender: "母".into(),
            body: "大块头".into(),
            voice: "+100".into(),
        };
        assert_eq!(demand_key_of(&d), "3775:固执:母:大块头:+100");
    }

    #[test]
    fn target_validators_and_overrides() {
        let mother = default_mother_target("v");
        assert!(is_valid_mother_target(&mother));
        assert_eq!(empty_stud_target("v").slots.len(), 0);
        assert!(!is_target_ready(
            "stud",
            Some(&GroupTargetConfig::Stud(empty_stud_target("v")))
        ));
        assert!(is_target_ready(
            "mother",
            Some(&GroupTargetConfig::Mother(mother.clone()))
        ));
        let mut bad = mother.clone();
        bad.voices = vec!["婉转声".into()];
        assert!(!is_valid_mother_target(&bad));
        let mut stud = StudTargetConfig {
            kind: "stud".into(),
            mode: "perfect".into(),
            catalog_version: "v".into(),
            slots: vec![StudTargetSlot {
                group_id: 1,
                nature_id: 2,
                nature_name: "固执".into(),
                grade: "大婉".into(),
            }],
        };
        assert!(is_valid_stud_target(&stud));
        assert!(is_target_ready(
            "stud",
            Some(&GroupTargetConfig::Stud(stud.clone()))
        ));
        stud.slots.push(stud.slots[0].clone());
        assert!(!is_valid_stud_target(&stud));
        let valid = serde_json::json!({"1": ["固执"], "22": ["开朗", "大胆"]});
        assert!(is_valid_nature_overrides(&valid));
        for invalid in [
            serde_json::json!({"0": ["固执"]}),
            serde_json::json!({"a": ["固执"]}),
            serde_json::json!({"1": []}),
            serde_json::json!({"1": [" "]}),
        ] {
            assert!(!is_valid_nature_overrides(&invalid));
        }
        assert!(is_valid_demand_natures(&serde_json::json!([
            "固执", "开朗"
        ])));
        assert!(is_valid_demand_natures(&serde_json::json!([])));
        assert!(!is_valid_demand_natures(&serde_json::json!(["123456789"])));
        assert!(!is_valid_demand_natures(&serde_json::json!([" "])));
    }
}
