//! 精灵展示辅助的 JSON 桥接：参数按 JS 口径宽松取值（非字符串 → None，非数值 → None）。

use roco_domain::pet_display;
use serde_json::{json, Value};

fn number_at(args: &[Value], index: usize) -> Option<f64> {
    args.get(index).and_then(Value::as_f64)
}

fn string_at(args: &[Value], index: usize) -> Option<&str> {
    args.get(index).and_then(Value::as_str)
}

/// `Number.isInteger(gameId) && gameId > 0` 的桥接口径；其余均视为非法。
fn positive_game_id(value: Option<&Value>) -> Option<u64> {
    let number = value?.as_number()?;
    if let Some(id) = number.as_u64() {
        return (id > 0).then_some(id);
    }
    let float = number.as_f64()?;
    if float.is_finite() && float.fract() == 0.0 && float > 0.0 && float <= u64::MAX as f64 {
        Some(float as u64)
    } else {
        None
    }
}

pub fn run(op: &str, args: &Value) -> Option<Value> {
    let a = args.as_array()?;
    match op {
        "bodyMedalIcon" => Some(json!(pet_display::body_medal_icon(string_at(a, 0)))),
        "voiceMedalIcon" => Some(json!(pet_display::voice_medal_icon(number_at(a, 0)))),
        "petBodyMedalIcon" => Some(json!(pet_display::pet_body_medal_icon(
            string_at(a, 0),
            number_at(a, 1),
        ))),
        "petVoiceMedalIcon" => Some(json!(pet_display::pet_voice_medal_icon(number_at(a, 0)))),
        "voiceMedalName" => Some(json!(pet_display::voice_medal_name(number_at(a, 0)))),
        "voiceMedalIconByLabel" => Some(json!(pet_display::voice_medal_icon_by_label(string_at(
            a, 0
        )))),
        "bodyMedalIconByLabel" => Some(json!(pet_display::body_medal_icon_by_label(string_at(
            a, 0
        )))),
        // TS 原实现是 `label ?? ''`：null/undefined → 空串，字符串走映射，其他值原样返回。
        "voiceMedalLabel" => Some(match a.first() {
            None | Some(Value::Null) => json!(""),
            Some(Value::String(label)) => json!(pet_display::voice_medal_label(Some(label))),
            Some(other) => other.clone(),
        }),
        "rarityIcon" => Some(json!(pet_display::rarity_icon(string_at(a, 0)))),
        "petAvatarUrl" => Some(json!(pet_display::pet_avatar_url(
            positive_game_id(a.first()),
            string_at(a, 1),
        ))),
        _ => None,
    }
}
