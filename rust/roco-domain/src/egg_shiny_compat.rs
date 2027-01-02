//! 游戏新增活动异色蛋的兼容识别与蛋图回退链（对应上游 `src/shared/eggShinyCompat.ts`）。
//!
//! 大耳帽兜 item 420009 / 牵线木偶 item 420056 是用户实测确认的异色活动蛋；
//! 旧快照与旧解码器仍会把它们标成普通活动蛋，这里只补这两条的识别与图标兜底。

use serde_json::{json, Value};

const KNOWN_ITEM_IDS: [f64; 2] = [420009.0, 420056.0];
const KNOWN_PET_CONF_IDS: [f64; 2] = [3121009.0, 3234007.0];
const ITEM_URL_PREFIX: &str = "https://wiki.biligame.com/nrc/Special:Redirect/file/Item_";

fn number_value(value: Option<&Value>) -> Option<f64> {
    match value? {
        Value::Number(number) => number.as_f64(),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn recognizes_only_confirmed_activity_shiny_ids() {
        assert!(is_known_shiny_activity_egg_item(Some(&json!(420009))));
        assert!(is_known_shiny_activity_egg_item(Some(&json!(420056))));
        assert!(!is_known_shiny_activity_egg_item(Some(&json!(420057))));
        assert!(!is_known_shiny_activity_egg_item(Some(&json!("420009"))));
        assert!(is_known_shiny_activity_egg_pet_conf(Some(&json!(3121009))));
        assert!(is_known_shiny_activity_egg_pet_conf(Some(&json!(3234007))));
        assert!(!is_known_shiny_activity_egg_pet_conf(None));
    }

    #[test]
    fn fallback_and_candidate_order_with_deduplication() {
        let url = |id: &str| format!("{ITEM_URL_PREFIX}{id}.png");
        assert_eq!(
            egg_icon_fallback_item_id(Some(&json!(420009))),
            Some(150703)
        );
        assert_eq!(
            egg_icon_fallback_item_id(Some(&json!(420056))),
            Some(150728)
        );
        assert_eq!(egg_icon_fallback_item_id(Some(&json!(420057))), None);
        assert_eq!(
            egg_art_candidates(
                Some(&json!("shiny")),
                Some(&json!(420009)),
                Some(&json!(url("150703")))
            ),
            vec![url("420009"), url("150703")]
        );
        assert_eq!(
            egg_art_candidates(
                Some(&json!("activity")),
                Some(&json!(420056)),
                Some(&json!(url("9")))
            ),
            vec![url("420056"), url("9")]
        );
        assert_eq!(
            egg_art_candidates(
                Some(&json!("ordinary")),
                Some(&json!(420009)),
                Some(&json!(url("9")))
            ),
            vec![url("9")]
        );
        assert!(
            egg_art_candidates(Some(&json!("ordinary")), Some(&json!(420009)), None).is_empty()
        );
    }
}

pub fn is_known_shiny_activity_egg_item(value: Option<&Value>) -> bool {
    number_value(value).is_some_and(|number| KNOWN_ITEM_IDS.contains(&number))
}

pub fn is_known_shiny_activity_egg_pet_conf(value: Option<&Value>) -> bool {
    number_value(value).is_some_and(|number| KNOWN_PET_CONF_IDS.contains(&number))
}

pub fn egg_icon_fallback_item_id(value: Option<&Value>) -> Option<u64> {
    match number_value(value)? {
        number if number == 420009.0 => Some(150703),
        number if number == 420056.0 => Some(150728),
        _ => None,
    }
}

fn js_number_to_string(value: f64) -> String {
    if value.is_nan() {
        return "NaN".to_string();
    }
    if value == f64::INFINITY {
        return "Infinity".to_string();
    }
    if value == f64::NEG_INFINITY {
        return "-Infinity".to_string();
    }
    if value == 0.0 {
        return "0".to_string();
    }
    if value.fract() == 0.0 && value.abs() < 1e21 {
        format!("{value:.0}")
    } else {
        value.to_string()
    }
}

fn item_url(id: &str) -> String {
    format!("{ITEM_URL_PREFIX}{id}.png")
}

pub fn egg_art_candidates(
    kind: Option<&Value>,
    item_conf_id: Option<&Value>,
    ordinary_icon_url: Option<&Value>,
) -> Vec<String> {
    let kind_text = kind.and_then(Value::as_str);
    let mut urls: Vec<String> = Vec::new();
    if kind_text != Some("ordinary") {
        if let Some(number) = number_value(item_conf_id) {
            if number > 0.0 {
                urls.push(item_url(&js_number_to_string(number)));
            }
        }
    }
    if kind_text == Some("shiny") {
        if let Some(fallback) = egg_icon_fallback_item_id(item_conf_id) {
            if fallback != 0 {
                urls.push(item_url(&fallback.to_string()));
            }
        }
    }
    if let Some(Value::String(ordinary)) = ordinary_icon_url {
        if !ordinary.is_empty() {
            urls.push(ordinary.clone());
        }
    }
    let mut unique: Vec<String> = Vec::new();
    for url in urls {
        if !unique.contains(&url) {
            unique.push(url);
        }
    }
    unique
}

pub fn run(op: &str, args: &Value) -> Option<Value> {
    let a = args.as_array()?;
    match op {
        "isKnownShinyActivityEggItem" => {
            Some(Value::Bool(is_known_shiny_activity_egg_item(a.first())))
        }
        "isKnownShinyActivityEggPetConf" => {
            Some(Value::Bool(is_known_shiny_activity_egg_pet_conf(a.first())))
        }
        "eggIconFallbackItemId" => Some(match egg_icon_fallback_item_id(a.first()) {
            Some(id) => json!(id),
            None => Value::Null,
        }),
        "eggArtCandidates" => Some(Value::Array(
            egg_art_candidates(a.first(), a.get(1), a.get(2))
                .into_iter()
                .map(Value::String)
                .collect(),
        )),
        _ => None,
    }
}
