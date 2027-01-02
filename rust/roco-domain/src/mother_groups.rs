//! 多人母本资源共享的跨端类型、常量与纯校验（移植自 `src/shared/motherGroups.ts`）。
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const MOTHER_CRITERIA_ID: &str = "female-huge-voice100-v3";
pub const MOTHER_RESOURCE_SCHEMA_VERSION: i64 = 1;
pub const MOTHER_GROUP_MAX_MEMBERS: usize = 20;
pub const MOTHER_RESOURCE_MAX_ACCOUNTS: usize = 50;
pub const MOTHER_RESOURCE_MAX_EGGS_PER_ACCOUNT: usize = 1024;
pub const MOTHER_RESOURCE_MAX_BODY_BYTES: usize = 256 * 1024;
pub const MOTHER_ACCOUNT_NAME_MAX: usize = 80;
pub const MOTHER_CATALOG_VERSION_MAX: usize = 80;
pub const MOTHER_GROUP_NAME_MAX: usize = 40;
pub const MOTHER_DISPLAY_NAME_MAX: usize = 6;
pub const MOTHER_INVITE_CODE_LENGTH: usize = 8;
pub const PRODUCTION_LINE_GRADES: [&str; 4] = ["大婉", "小婉", "大粗", "小粗"];
pub const PRODUCTION_LINE_MAX_PER_ACCOUNT: usize = 1024;
pub const PRODUCTION_LINE_MAX_NATURES: usize = 30;
pub const MOTHER_API_ERROR_CODES: [&str; 31] = [
    "UNAUTHENTICATED",
    "NOT_MEMBER",
    "MEMBER_NOT_FOUND",
    "NOT_OWNER",
    "GROUP_NOT_FOUND",
    "GROUP_TYPE_MISMATCH",
    "GROUP_FULL",
    "INVALID_INPUT",
    "PAYLOAD_TOO_LARGE",
    "RATE_LIMITED",
    "REVISION_CONFLICT",
    "STALE_SOURCE",
    "SOURCE_MISMATCH",
    "GAME_ACCOUNT_ALREADY_SHARED",
    "OWNER_MUST_DISSOLVE",
    "TARGET_CHANGED",
    "TARGET_NOT_READY",
    "TASK_TAKEN",
    "TASK_ALREADY_COVERED",
    "TASKS_NOT_CONFIRMED",
    "TASK_NOT_FOUND",
    "TASK_NOT_YOURS",
    "DEMAND_UNSUPPORTED",
    "DEMAND_NOT_FOUND",
    "DEMAND_LIMIT",
    "DEMAND_TAKEN",
    "DEMAND_SELF",
    "DEMAND_ALREADY_DONE",
    "DEMAND_NOT_CLAIMED",
    "DEMAND_NOT_YOURS",
    "INTERNAL",
];

pub fn mother_resource_criteria_id_of(mode: &str) -> String {
    match mode {
        "single" => "all-mothers-v4-single".into(),
        "medal" => "all-mothers-v4-medal".into(),
        _ => "all-mothers-v4-perfect".into(),
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SharedProductionLine {
    pub egg_game_id: i64,
    pub grade: String,
    pub natures: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SharedMotherAccount {
    pub account_key: String,
    pub account_name: String,
    pub source_exported_at: String,
    pub egg_game_ids: Vec<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lines: Option<Vec<SharedProductionLine>>,
}

/// 按蛋 + 档位聚合产线，合并性格并稳定排序；不做合法性校验。
pub fn canonical_production_lines(lines: &[SharedProductionLine]) -> Vec<SharedProductionLine> {
    let mut by_key: Vec<(String, HashSet<String>)> = Vec::new();
    for line in lines {
        let key = format!("{}|{}", line.egg_game_id, line.grade);
        let idx = match by_key.iter().position(|(k, _)| k == &key) {
            Some(i) => i,
            None => {
                by_key.push((key.clone(), HashSet::new()));
                by_key.len() - 1
            }
        };
        for nature in &line.natures {
            let trimmed = nature.trim();
            if !trimmed.is_empty() {
                by_key[idx].1.insert(trimmed.to_string());
            }
        }
    }
    let mut out: Vec<SharedProductionLine> = by_key
        .into_iter()
        .map(|(key, natures)| {
            let (egg_game_id, grade) = key.split_once('|').unwrap();
            let mut natures: Vec<String> = natures.into_iter().collect();
            // 与既有模块一致：Unicode 码点序近似 localeCompare('zh-Hans-CN')。
            natures.sort();
            SharedProductionLine {
                egg_game_id: egg_game_id.parse().unwrap_or(0),
                grade: grade.to_string(),
                natures,
            }
        })
        .collect();
    let grade_index = |grade: &str| {
        PRODUCTION_LINE_GRADES
            .iter()
            .position(|g| *g == grade)
            .map(|i| i as i32)
            .unwrap_or(-1)
    };
    out.sort_by(|a, b| {
        a.egg_game_id
            .cmp(&b.egg_game_id)
            .then_with(|| grade_index(&a.grade).cmp(&grade_index(&b.grade)))
    });
    out
}

pub fn is_production_line_grade(value: &str) -> bool {
    PRODUCTION_LINE_GRADES.contains(&value)
}

pub fn is_mother_api_error_code(value: &str) -> bool {
    MOTHER_API_ERROR_CODES.contains(&value)
}

fn all_ascii_digits(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit())
}

/// 游戏账号键是否规范：`uid:<正整数>`（且能安全表示为整数）。
pub fn is_canonical_mother_account_key(key: &str) -> bool {
    let Some(rest) = key.strip_prefix("uid:") else {
        return false;
    };
    if rest.is_empty() || rest.starts_with('0') || !all_ascii_digits(rest) {
        return false;
    }
    match rest.parse::<u64>() {
        Ok(n) => n > 0 && n <= 9007199254740991,
        Err(_) => false,
    }
}

fn parse_2(bytes: &[u8], i: usize) -> Option<u32> {
    if bytes.get(i).is_some_and(u8::is_ascii_digit)
        && bytes.get(i + 1).is_some_and(u8::is_ascii_digit)
    {
        Some(u32::from(bytes[i] - b'0') * 10 + u32::from(bytes[i + 1] - b'0'))
    } else {
        None
    }
}

fn days_in_month(year: u32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ => {
            if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 {
                29
            } else {
                28
            }
        }
    }
}

/// 是否是有效 ISO 时间（带日期与时间、允许毫秒与时区）。
pub fn is_valid_iso_timestamp(value: &str) -> bool {
    let b = value.as_bytes();
    if b.len() < 20
        || b[4] != b'-'
        || b[7] != b'-'
        || b[10] != b'T'
        || b[13] != b':'
        || b[16] != b':'
    {
        return false;
    }
    let (Some(year), Some(month), Some(day), Some(hour), Some(minute), Some(second)) = (
        value.get(0..4).and_then(|s| s.parse::<u32>().ok()),
        parse_2(b, 5),
        parse_2(b, 8),
        parse_2(b, 11),
        parse_2(b, 14),
        parse_2(b, 17),
    ) else {
        return false;
    };
    if !b[0..4].iter().all(u8::is_ascii_digit)
        || month < 1
        || month > 12
        || day < 1
        || day > days_in_month(year, month)
        || hour > 23
        || minute > 59
        || second > 59
    {
        return false;
    }
    let mut i = 19;
    if b.get(i) == Some(&b'.') {
        i += 1;
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == start || i - start > 9 {
            return false;
        }
    }
    match b.get(i) {
        Some(b'Z') => i == b.len() - 1,
        Some(b'+') | Some(b'-') => {
            i + 6 == b.len()
                && b.get(i + 3) == Some(&b':')
                && parse_2(b, i + 1).is_some_and(|h| h <= 23)
                && parse_2(b, i + 4).is_some_and(|m| m <= 59)
        }
        _ => false,
    }
}

/// 蛋血脉 ID 规范化：只留正安全整数，去重并升序。
pub fn canonical_egg_game_ids(ids: &[f64]) -> Vec<i64> {
    let mut set: HashSet<i64> = HashSet::new();
    for id in ids {
        if id.is_finite() && id.fract() == 0.0 && id.abs() <= 9007199254740991.0 && *id > 0.0 {
            set.insert(*id as i64);
        }
    }
    let mut out: Vec<i64> = set.into_iter().collect();
    out.sort_unstable();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_lines_trim_merge_and_sort() {
        let lines = vec![
            SharedProductionLine {
                egg_game_id: 20,
                grade: "大婉".into(),
                natures: vec![" 开朗 ".into(), "".into(), "固执".into(), "开朗".into()],
            },
            SharedProductionLine {
                egg_game_id: 10,
                grade: "小婉".into(),
                natures: vec!["大胆".into()],
            },
            SharedProductionLine {
                egg_game_id: 20,
                grade: "大婉".into(),
                natures: vec!["固执".into(), "淘气".into()],
            },
            SharedProductionLine {
                egg_game_id: 10,
                grade: "大婉".into(),
                natures: vec!["胆小".into()],
            },
        ];
        let out = canonical_production_lines(&lines);
        assert_eq!(out.len(), 3);
        assert_eq!(out[0].egg_game_id, 10);
        assert_eq!(out[0].grade, "大婉");
        assert_eq!(out[0].natures, vec!["胆小"]);
        assert_eq!(out[1].egg_game_id, 10);
        assert_eq!(out[1].grade, "小婉");
        assert_eq!(out[2].egg_game_id, 20);
        assert!(out[2].natures.contains(&"开朗".to_string()));
        assert!(out[2].natures.contains(&"固执".to_string()));
        assert!(out[2].natures.contains(&"淘气".to_string()));
        assert_eq!(out[2].natures.len(), 3);
        assert!(is_production_line_grade("大粗"));
        assert!(!is_production_line_grade("大婉 "));
    }

    #[test]
    fn keys_timestamps_and_egg_ids() {
        assert_eq!(
            mother_resource_criteria_id_of("single"),
            "all-mothers-v4-single"
        );
        assert_eq!(
            mother_resource_criteria_id_of("medal"),
            "all-mothers-v4-medal"
        );
        assert_eq!(
            mother_resource_criteria_id_of("perfect"),
            "all-mothers-v4-perfect"
        );
        assert!(is_canonical_mother_account_key("uid:123"));
        assert!(!is_canonical_mother_account_key("uid:0"));
        assert!(!is_canonical_mother_account_key("uid:01"));
        assert!(!is_canonical_mother_account_key("uid:9007199254740992"));
        assert!(is_valid_iso_timestamp("2026-12-06T10:40:00Z"));
        assert!(is_valid_iso_timestamp(
            "2026-12-06T10:40:00.123456789+08:00"
        ));
        assert!(!is_valid_iso_timestamp("2026-12-06"));
        assert!(!is_valid_iso_timestamp("2026-02-30T00:00:00Z"));
        assert!(!is_valid_iso_timestamp("2026-12-06T10:40:00.Z"));
        assert!(!is_valid_iso_timestamp(""));
        assert_eq!(
            canonical_egg_game_ids(&[3.0, 1.0, 3.0, 0.0, -2.0, 1.5, 9007199254740992.0, 2.0]),
            vec![1, 2, 3]
        );
    }
}
