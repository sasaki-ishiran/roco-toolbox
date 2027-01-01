//! 个体三维（对应 `src/domain/individualBonuses.ts`）。
//!
//! 游戏里每只精灵最多三项个体加成，例如「物攻+8 · 生命+9 · 速度+10」。
//! 采集器导出的字段是 `individualBonuses`；旧抓包 / 备份的
//! `rawFields.bytes["14"]` 里是 protobuf：顶层 field 1~6 = 六项属性，
//! 嵌套消息 field 7 = 该属性的个体加成值（>0 才算有）。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// 固定显示顺序：生命 → 物攻 → 魔攻 → 物防 → 魔防 → 速度。
pub const STAT_NAMES: [&str; 6] = ["生命", "物攻", "魔攻", "物防", "魔防", "速度"];
/// 每只精灵最多三项个体加成。
pub const MAX_BONUSES: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IndividualBonus {
    pub name: String,
    pub value: i64,
}

fn stat_order(name: &str) -> usize {
    STAT_NAMES.iter().position(|n| *n == name).unwrap_or(99)
}

/// 按固定六维顺序排序（稳定排序，与原 JS `Array.prototype.sort` 一致）。
pub fn sort_individual_bonuses(bonuses: &[IndividualBonus]) -> Vec<IndividualBonus> {
    let mut out = bonuses.to_vec();
    out.sort_by_key(|bonus| stat_order(&bonus.name));
    out
}

fn hex_to_bytes(hex: &str) -> Option<Vec<u8>> {
    let clean: String = hex.chars().filter(|c| !c.is_whitespace()).collect();
    if clean.is_empty() || clean.len() % 2 != 0 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    (0..clean.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&clean[i..i + 2], 16).ok())
        .collect()
}

/// 读一个 varint；超过 64 位或截断时返回 None。
///
/// 数值用 f64 累加，复刻原 TS 的 `number` 语义。
fn read_varint(bytes: &[u8], offset: usize) -> Option<(f64, usize)> {
    let mut value = 0f64;
    let mut shift = 0i32;
    let mut cursor = offset;
    while cursor < bytes.len() && shift < 64 {
        let byte = bytes[cursor];
        value += (byte & 0x7f) as f64 * 2f64.powi(shift);
        cursor += 1;
        if byte & 0x80 == 0 {
            return Some((value, cursor));
        }
        shift += 7;
    }
    None
}

#[derive(Debug, Clone)]
enum ProtoValue {
    Number(f64),
    Bytes(Vec<u8>),
}

/// 极简 protobuf 解析：只保留 varint 与 length-delimited 字段，
/// wire type 1 / 5 按 8 / 4 字节跳过，其余（含 group）遇到就停。
fn parse_message(bytes: &[u8]) -> HashMap<u32, Vec<ProtoValue>> {
    let mut fields: HashMap<u32, Vec<ProtoValue>> = HashMap::new();
    let mut cursor = 0usize;
    while cursor < bytes.len() {
        let Some((tag, next)) = read_varint(bytes, cursor) else {
            break;
        };
        cursor = next;
        let field = (tag / 8.0).floor() as u32;
        let wire = tag % 8.0;
        if wire == 0.0 {
            let Some((scalar, next)) = read_varint(bytes, cursor) else {
                break;
            };
            cursor = next;
            fields
                .entry(field)
                .or_default()
                .push(ProtoValue::Number(scalar));
        } else if wire == 2.0 {
            let Some((length, next)) = read_varint(bytes, cursor) else {
                break;
            };
            cursor = next;
            if cursor as f64 + length > bytes.len() as f64 {
                break;
            }
            let end = cursor + length as usize;
            fields
                .entry(field)
                .or_default()
                .push(ProtoValue::Bytes(bytes[cursor..end].to_vec()));
            cursor = end;
        } else if wire == 1.0 {
            cursor = cursor.saturating_add(8);
        } else if wire == 5.0 {
            cursor = cursor.saturating_add(4);
        } else {
            break;
        }
    }
    fields
}

/// 从 `rawFields.bytes["14"]` 的 hex 里解出带数值的三维（按六维顺序、最多三项）。
pub fn individual_bonuses_from_raw_hex(hex: Option<&str>) -> Vec<IndividualBonus> {
    let Some(hex) = hex else {
        return Vec::new();
    };
    let Some(bytes) = hex_to_bytes(hex) else {
        return Vec::new();
    };
    let top = parse_message(&bytes);
    let mut result: Vec<IndividualBonus> = Vec::new();
    for field in 1..=STAT_NAMES.len() as u32 {
        let Some(nested_bytes) = top.get(&field).and_then(|list| list.first()) else {
            continue;
        };
        let ProtoValue::Bytes(nested_bytes) = nested_bytes else {
            continue;
        };
        let nested = parse_message(nested_bytes);
        let Some(value) = nested.get(&7).and_then(|list| list.first()) else {
            continue;
        };
        let ProtoValue::Number(value) = value else {
            continue;
        };
        if *value > 0.0 {
            result.push(IndividualBonus {
                name: STAT_NAMES[(field - 1) as usize].to_string(),
                value: *value as i64,
            });
        }
    }
    let mut sorted = sort_individual_bonuses(&result);
    sorted.truncate(MAX_BONUSES);
    sorted
}

/// 清洗外部传入的 `individualBonuses`（备份 / 云端旧快照都可能被手改）。
///
/// - 非数组 → None；空结果 → None；
/// - 未知属性 / 非正数 / 重复项都丢掉；保留首次出现的值；
/// - 数值按 JS `Math.round` 取整（正数四舍五入），排序后截断到三项。
pub fn sanitize_individual_bonuses(value: &Value) -> Option<Vec<IndividualBonus>> {
    let Value::Array(items) = value else {
        return None;
    };
    let mut result: Vec<IndividualBonus> = Vec::new();
    for item in items {
        let Value::Object(record) = item else {
            continue;
        };
        let name = record.get("name").and_then(Value::as_str).unwrap_or("");
        let bonus = match record.get("value").and_then(Value::as_f64) {
            Some(v) if v.is_finite() => v,
            _ => 0.0,
        };
        if !STAT_NAMES.contains(&name) || bonus <= 0.0 {
            continue;
        }
        if result.iter().any(|entry| entry.name == name) {
            continue;
        }
        result.push(IndividualBonus {
            name: name.to_string(),
            value: bonus.round() as i64,
        });
    }
    if result.is_empty() {
        return None;
    }
    let mut sorted = sort_individual_bonuses(&result);
    sorted.truncate(MAX_BONUSES);
    Some(sorted)
}

/// 一条抓包 / 备份里的精灵条目：优先读采集器导出的值，没有再回退到 rawFields。
pub fn individual_bonuses_of_item(item: &Value) -> Option<Vec<IndividualBonus>> {
    if let Some(direct) = item.get("individualBonuses") {
        if let Some(sanitized) = sanitize_individual_bonuses(direct) {
            return Some(sanitized);
        }
    }
    let raw_fields = item.get("rawFields")?;
    if !raw_fields.is_object() {
        return None;
    }
    let bytes = raw_fields.get("bytes")?;
    if !bytes.is_object() {
        return None;
    }
    let raw_hex = bytes.get("14")?;
    let hex_value = match raw_hex {
        Value::Array(list) => list.first(),
        other => Some(other),
    };
    let hex = hex_value.and_then(Value::as_str);
    let decoded = individual_bonuses_from_raw_hex(hex);
    if decoded.is_empty() {
        None
    } else {
        Some(decoded)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn nested(bonus: u32) -> String {
        format!("38{bonus:02x}")
    }

    fn field(index: u32, payload: &str) -> String {
        format!("{:02x}{:02x}{}", index * 8 + 2, payload.len() / 2, payload)
    }

    fn field14() -> String {
        [
            field(1, &nested(0)),
            field(2, &nested(8)),
            field(3, &nested(9)),
            field(4, &nested(0)),
            field(5, &nested(0)),
            field(6, &nested(10)),
        ]
        .join("")
    }

    fn bonus(name: &str, value: i64) -> IndividualBonus {
        IndividualBonus {
            name: name.to_string(),
            value,
        }
    }

    #[test]
    fn only_positive_bonuses_in_stat_order() {
        assert_eq!(
            individual_bonuses_from_raw_hex(Some(&field14())),
            vec![bonus("物攻", 8), bonus("魔攻", 9), bonus("速度", 10)]
        );
    }

    #[test]
    fn at_most_three_bonuses() {
        let hex = [
            field(1, &nested(8)),
            field(2, &nested(9)),
            field(3, &nested(10)),
            field(6, &nested(12)),
        ]
        .join("");
        let names: Vec<String> = individual_bonuses_from_raw_hex(Some(&hex))
            .into_iter()
            .map(|b| b.name)
            .collect();
        assert_eq!(names, vec!["生命", "物攻", "魔攻"]);
    }

    #[test]
    fn bad_hex_does_not_panic() {
        for case in [None, Some(""), Some("zz"), Some("0a"), Some("0a0")] {
            assert!(individual_bonuses_from_raw_hex(case).is_empty());
        }
        assert!(individual_bonuses_from_raw_hex(Some(" 0A 02 38 00 ")).is_empty());
        assert!(individual_bonuses_from_raw_hex(Some("0a02380012023808")).len() == 1);
    }

    #[test]
    fn item_prefers_direct_then_raw() {
        let hex = field14();
        let item = json!({
            "individualBonuses": [{"name": "物攻", "value": 8}],
            "rawFields": {"bytes": {"14": [hex]}}
        });
        assert_eq!(
            individual_bonuses_of_item(&item),
            Some(vec![bonus("物攻", 8)])
        );
        let legacy = json!({"rawFields": {"bytes": {"14": [field14()]}}});
        assert_eq!(
            individual_bonuses_of_item(&legacy),
            Some(vec![bonus("物攻", 8), bonus("魔攻", 9), bonus("速度", 10)])
        );
    }

    #[test]
    fn raw_hex_direct_string_form() {
        let item = json!({"rawFields": {"bytes": {"14": field14()}}});
        assert_eq!(individual_bonuses_of_item(&item).unwrap().len(), 3);
    }

    #[test]
    fn empty_or_missing_item_returns_none() {
        assert_eq!(individual_bonuses_of_item(&json!({})), None);
        assert_eq!(
            individual_bonuses_of_item(
                &json!({"individualBonuses": [], "rawFields": {"bytes": {"14": "0a"}}})
            ),
            None
        );
    }

    #[test]
    fn sorting_fixed_stat_order() {
        assert_eq!(
            sanitize_individual_bonuses(&json!([
                {"name": "速度", "value": 10},
                {"name": "物防", "value": 7},
                {"name": "生命", "value": 9}
            ])),
            Some(vec![bonus("生命", 9), bonus("物防", 7), bonus("速度", 10)])
        );
        assert_eq!(
            sanitize_individual_bonuses(&json!([
                {"name": "魔防", "value": 8},
                {"name": "魔攻", "value": 9},
                {"name": "物攻", "value": 10}
            ])),
            Some(vec![bonus("物攻", 10), bonus("魔攻", 9), bonus("魔防", 8)])
        );
    }

    #[test]
    fn sanitize_drops_invalid_and_duplicates() {
        assert_eq!(
            sanitize_individual_bonuses(&json!([
                {"name": "物攻", "value": 8},
                {"name": "物攻", "value": 9},
                {"name": "运气", "value": 3},
                {"name": "生命", "value": 0},
                {"name": "速度", "value": 10}
            ])),
            Some(vec![bonus("物攻", 8), bonus("速度", 10)])
        );
        assert_eq!(sanitize_individual_bonuses(&Value::Null), None);
        assert_eq!(sanitize_individual_bonuses(&json!([])), None);
    }

    #[test]
    fn sanitize_rounds_values() {
        assert_eq!(
            sanitize_individual_bonuses(&json!([{"name": "生命", "value": 8.6}])),
            Some(vec![bonus("生命", 9)])
        );
        assert_eq!(
            sanitize_individual_bonuses(&json!([{"name": "生命", "value": "8"}])),
            None
        );
    }

    #[test]
    fn full_legacy_hex_from_ts_test() {
        let raw = "0a023800120238081a023809220238002a0238003202380a";
        assert_eq!(
            individual_bonuses_from_raw_hex(Some(raw)),
            vec![bonus("物攻", 8), bonus("魔攻", 9), bonus("速度", 10)]
        );
    }
}
