//! 家园巡查场景解析与任务匹配（移植自 `src/shared/eggPatrol.ts`）。
use crate::body_size::body_medal_of;
use crate::pet_filters::matches_voice_option;
use crate::species::SpeciesBodySize;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

pub const ACADEMY_NEST_CONFIG_ID: i64 = 1001072;
pub const ORDINARY_NEST_CONFIG_ID: i64 = 1001071;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PatrolTask {
    pub group_id: String,
    pub trade_id: String,
    pub side: String,
    pub uid: String,
    pub producer_account_id: String,
    pub recipient_account_id: String,
    pub mother_id: String,
    pub father_id: String,
    pub egg_game_id: i64,
    pub nature: String,
    pub body: String,
    pub voice: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PatrolParent {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mutation_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mutation_type: Option<i64>,
    pub pet_id: String,
    pub nest_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rounded_nest_id: Option<f64>,
    pub species_game_id: Option<i64>,
    pub nature_id: Option<i64>,
    pub voice_db: Option<f64>,
    pub weight_kg: Option<f64>,
    pub height_cm: Option<f64>,
    pub nest_config_id: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PatrolEgg {
    pub actor_id: String,
    pub nest_id: String,
    pub mother: Option<PatrolParent>,
    pub fathers: Vec<PatrolParent>,
    pub biological_parentage_confirmed: Option<bool>,
    pub nest_config_id: Option<i64>,
    pub mutation_name: String,
    pub mutation_type: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PatrolPair {
    pub mother: PatrolParent,
    pub fathers: Vec<PatrolParent>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PatrolScene {
    pub eggs: Vec<PatrolEgg>,
    pub pairs: Vec<PatrolPair>,
    pub captured_at: f64,
    pub skipped_pairs: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct PatrolSpeciesIndex {
    pub egg_game_id_by_game_id: HashMap<i64, i64>,
    pub body_size_by_game_id: HashMap<i64, SpeciesBodySize>,
    pub nature_name_by_id: HashMap<i64, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatrolObservation {
    pub task: PatrolTask,
    pub actor_id: String,
    pub status: String,
}

fn object<'a>(
    value: Option<&'a Value>,
    message: &str,
) -> Result<&'a serde_json::Map<String, Value>, String> {
    match value {
        Some(Value::Object(map)) => Ok(map),
        _ => Err(message.to_string()),
    }
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

fn is_safe_integer(value: f64) -> bool {
    value.is_finite() && value.fract() == 0.0 && value.abs() <= 9007199254740991.0
}

fn exact_id(value: Option<&Value>) -> Result<String, String> {
    match value {
        Some(Value::String(s)) if !s.is_empty() && utf16_len(s) <= 128 => Ok(s.clone()),
        Some(Value::Number(n)) => match n.as_f64() {
            Some(x) if is_safe_integer(x) => Ok(format!("{}", x as i64)),
            _ => Err("家园场景标识无效".into()),
        },
        _ => Err("家园场景标识无效".into()),
    }
}

fn optional_number(value: Option<&Value>) -> Option<f64> {
    match value {
        Some(Value::Number(n)) => n.as_f64().filter(|x| x.is_finite()),
        _ => None,
    }
}

fn optional_integer(value: Option<&Value>) -> Option<i64> {
    match value {
        Some(Value::Number(n)) => n.as_f64().filter(|x| is_safe_integer(*x)).map(|x| x as i64),
        _ => None,
    }
}

pub fn mutation_type_of(value: Option<&Value>) -> Option<i64> {
    optional_integer(value)
}

pub fn mutation_name_from(name: Option<&str>, kind: Option<i64>) -> Option<String> {
    if let Some(s) = name.map(str::trim).filter(|s| !s.is_empty()) {
        return Some(s.to_string());
    }
    match kind.unwrap_or(0) & 9 {
        9 => Some("异色炫彩".into()),
        8 => Some("炫彩".into()),
        1 => Some("异色".into()),
        _ => None,
    }
}

pub fn is_shiny_mutation(name: Option<&str>, kind: Option<i64>) -> bool {
    name.is_some_and(|s| s.contains("异色")) || kind.unwrap_or(0) & 1 != 0
}

fn mutation_fields(o: &serde_json::Map<String, Value>) -> (Option<String>, Option<i64>) {
    let kind = mutation_type_of(o.get("mutation_type"));
    (
        mutation_name_from(o.get("mutation_name").and_then(Value::as_str), kind),
        kind,
    )
}

fn optional_nest(value: &serde_json::Map<String, Value>) -> Result<Option<String>, String> {
    let exact = value.get("furniture_guid_exact");
    if let Some(Value::String(s)) = exact {
        if !s.is_empty() {
            return Ok(Some(s.clone()));
        }
    }
    let furniture = value.get("furniture");
    let nested = match furniture {
        Some(Value::Object(m)) => m.get("furniture_guid"),
        _ => None,
    };
    let candidate = [exact, nested, value.get("furniture_guid")]
        .into_iter()
        .flatten()
        .find(|v| !v.is_null());
    let Some(candidate) = candidate else {
        return Ok(None);
    };
    if let Value::String(s) = candidate {
        if s.is_empty() {
            return Ok(None);
        }
    }
    if let Value::Number(n) = candidate {
        if let Some(x) = n.as_f64() {
            if x.is_finite() && !is_safe_integer(x) {
                return Ok(None);
            }
        }
    }
    Ok(Some(exact_id(Some(candidate))?))
}

fn nest_config_id_of(raw: &serde_json::Map<String, Value>) -> Option<i64> {
    if let Some(Value::Object(furniture)) = raw.get("furniture") {
        if let Some(id) = optional_integer(furniture.get("furniture_config_id")) {
            return Some(id);
        }
    }
    optional_integer(raw.get("furniture_config_id"))
}

fn parent(value: Option<&Value>) -> Result<PatrolParent, String> {
    let raw = object(value, "家园场景格式无效")?;
    let nest_id = optional_nest(raw)?;
    let rounded_nest_id = if nest_id.is_none() {
        match raw.get("furniture_guid") {
            Some(Value::Number(n)) => {
                let x = n.as_f64().unwrap_or(f64::NAN);
                if x.is_finite() {
                    Some(x)
                } else {
                    None
                }
            }
            _ => None,
        }
    } else {
        None
    };
    let (mutation_name, mutation_type) = mutation_fields(raw);
    Ok(PatrolParent {
        mutation_name,
        mutation_type,
        pet_id: exact_id(raw.get("pet_gid"))?,
        nest_id,
        rounded_nest_id,
        species_game_id: optional_integer(raw.get("pet_cfg_id")),
        nature_id: optional_integer(raw.get("nature")),
        voice_db: optional_number(raw.get("voice")),
        weight_kg: None,
        height_cm: None,
        nest_config_id: nest_config_id_of(raw),
    })
}

fn is_js_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|x| x != 0.0 && !x.is_nan()).unwrap_or(false),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// 解析家园场景；失败时返回 TS 侧同文案的中文错误。
pub fn parse_patrol_scene(raw: &Value, now: f64) -> Result<PatrolScene, String> {
    let root = object(Some(raw), "家园场景格式无效")?;
    let code_zero = matches!(root.get("code"), Some(Value::Number(n)) if n.as_f64() == Some(0.0));
    if !code_zero {
        return Err("家园场景读取失败".into());
    }
    let data = object(root.get("data"), "家园场景格式无效")?;
    let scene = object(data.get("home_scene_info"), "家园场景格式无效")?;
    let valid = scene.get("snapshot_status") == Some(&Value::String("valid".into()));
    let eggs_value = scene.get("eggs");
    if !valid || !matches!(eggs_value, Some(Value::Array(_))) {
        return Err("家园场景尚未完整".into());
    }
    let Some(Value::Array(egg_items)) = eggs_value else {
        unreachable!()
    };
    let egg_count = optional_integer(scene.get("egg_count"));
    if egg_count.is_none()
        || egg_count != Some(egg_items.len() as i64)
        || !now.is_finite()
        || now <= 0.0
    {
        return Err("家园场景尚未完整".into());
    }

    let mut mutations = HashMap::new();
    let mut weight_by_pet_id: HashMap<String, f64> = HashMap::new();
    let mut height_by_pet_id: HashMap<String, f64> = HashMap::new();
    if let Some(Value::Array(pets)) = scene.get("home_pets") {
        for value in pets {
            let Value::Object(pet) = value else {
                continue;
            };
            let Ok(pet_id) = exact_id(pet.get("pet_gid")) else {
                continue;
            };
            let fields = mutation_fields(pet);
            if fields.0.is_some() || fields.1.is_some() {
                mutations.insert(pet_id.clone(), fields);
            }
            let grams = optional_number(pet.get("weight"));
            if let Some(g) = grams {
                if g > 0.0 {
                    weight_by_pet_id.insert(pet_id.clone(), g / 1000.0);
                }
            }
            let height = optional_number(pet.get("height"));
            if let Some(h) = height {
                if h > 0.0 {
                    height_by_pet_id.insert(pet_id, h);
                }
            }
        }
    }

    let enrich = |parent: &mut PatrolParent| {
        parent.weight_kg = weight_by_pet_id.get(&parent.pet_id).copied();
        parent.height_cm = height_by_pet_id.get(&parent.pet_id).copied();
        if let Some((name, kind)) = mutations.get(&parent.pet_id) {
            if parent.mutation_name.is_none() {
                parent.mutation_name = name.clone();
            }
            if parent.mutation_type.is_none() {
                parent.mutation_type = *kind;
            }
        }
    };
    let mut eggs: Vec<PatrolEgg> = Vec::with_capacity(egg_items.len());
    for value in egg_items {
        let raw_egg = object(Some(value), "家园场景格式无效")?;
        let actor_id = exact_id(raw_egg.get("actor_id"))?;
        let nest_id = exact_id(raw_egg.get("nest_furniture_guid"))?;
        let mother = match raw_egg.get("mother_candidate") {
            None | Some(Value::Null) => None,
            other => Some(parent(other)?),
        };
        let Some(Value::Array(father_items)) = raw_egg.get("father_candidates") else {
            return Err("亲本信息不完整".into());
        };
        let mut fathers = Vec::with_capacity(father_items.len());
        for item in father_items {
            fathers.push(parent(Some(item))?);
        }
        {
            let mut seen = HashSet::new();
            for f in &fathers {
                if !seen.insert(f.pet_id.clone()) {
                    return Err("亲本信息重复".into());
                }
            }
        }
        let mut mother = mother;
        if let Some(m) = mother.as_mut() {
            enrich(m);
        }
        for f in fathers.iter_mut() {
            enrich(f);
        }
        eggs.push(PatrolEgg {
            actor_id,
            nest_id,
            mother,
            fathers,
            biological_parentage_confirmed: Some(
                raw_egg
                    .get("biological_parentage_confirmed")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            ),
            nest_config_id: optional_integer(raw_egg.get("nest_furniture_config_id")),
            mutation_name: mutation_fields(raw_egg).0.unwrap_or_default(),
            mutation_type: mutation_type_of(raw_egg.get("mutation_type")),
        });
    }
    {
        let mut seen_actors = HashSet::new();
        for e in &eggs {
            if !seen_actors.insert(e.actor_id.clone()) {
                return Err("蛋实例重复".into());
            }
        }
    }

    let mut pairs: Vec<PatrolPair> = Vec::new();
    let mut skipped_pairs: usize = 0;
    if let Some(Value::Array(pair_items)) = scene.get("breeding_pairs") {
        for value in pair_items {
            let Some(Value::Object(raw)) = (match value {
                Value::Object(_) => Some(value),
                _ => None,
            }) else {
                skipped_pairs += 1;
                continue;
            };
            if !raw.get("female").map(is_js_truthy).unwrap_or(false) {
                skipped_pairs += 1;
                continue;
            }
            let attempt: Result<Option<PatrolPair>, String> = (|| {
                let mut mother = parent(raw.get("female"))?;
                enrich(&mut mother);
                let raw_fathers: &[Value] = match raw.get("male_partners") {
                    Some(Value::Array(a)) => a.as_slice(),
                    _ => &[],
                };
                let mut fathers = Vec::with_capacity(raw_fathers.len());
                for v in raw_fathers {
                    let mut f = parent(Some(v))?;
                    enrich(&mut f);
                    fathers.push(f);
                }
                if fathers.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(PatrolPair { mother, fathers }))
                }
            })();
            match attempt {
                Ok(Some(pair)) => pairs.push(pair),
                _ => skipped_pairs += 1,
            }
        }
    }
    Ok(PatrolScene {
        eggs,
        pairs,
        captured_at: now,
        skipped_pairs,
        source: None,
    })
}

fn body_grade_of(value: &PatrolParent, index: &PatrolSpeciesIndex) -> String {
    let Some(id) = value.species_game_id else {
        return String::new();
    };
    let Some(size) = index.body_size_by_game_id.get(&id).copied() else {
        return String::new();
    };
    if value.weight_kg.is_none() {
        return String::new();
    }
    body_medal_of(Some(size), value.weight_kg)
}

fn body_matches(value: &PatrolParent, target: &str, index: &PatrolSpeciesIndex) -> bool {
    if target.is_empty() {
        return true;
    }
    let grade = body_grade_of(value, index);
    if grade.is_empty() {
        return false;
    }
    let want = match target {
        "满体重" => "大块头",
        "零体重" => "小不点",
        _ => target,
    };
    grade == want
}

fn voice_matches(value: &PatrolParent, target: &str) -> bool {
    if target.is_empty() {
        return true;
    }
    match value.voice_db {
        Some(db) => matches_voice_option(db, target),
        None => false,
    }
}

fn nature_of(value: &PatrolParent, index: &PatrolSpeciesIndex) -> String {
    match value.nature_id {
        Some(id) => index
            .nature_name_by_id
            .get(&id)
            .cloned()
            .unwrap_or_default(),
        None => String::new(),
    }
}

fn parents_match_target(
    mother: &PatrolParent,
    fathers: &[PatrolParent],
    task: &PatrolTask,
    index: &PatrolSpeciesIndex,
) -> bool {
    let Some(mid) = mother.species_game_id else {
        return false;
    };
    if index.egg_game_id_by_game_id.get(&mid) != Some(&task.egg_game_id) {
        return false;
    }
    if !body_matches(mother, &task.body, index) || !voice_matches(mother, &task.voice) {
        return false;
    }
    let passing: Vec<&PatrolParent> = fathers
        .iter()
        .filter(|f| body_matches(f, &task.body, index) && voice_matches(f, &task.voice))
        .collect();
    if passing.is_empty() {
        return false;
    }
    if task.nature.is_empty() {
        return true;
    }
    nature_of(mother, index) == task.nature
        || passing.iter().any(|f| nature_of(f, index) == task.nature)
}

fn js_number_of_str(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() {
        return 0.0;
    }
    if let Some(hex) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
        return u64::from_str_radix(hex, 16)
            .map(|v| v as f64)
            .unwrap_or(f64::NAN);
    }
    if t == "Infinity" || t == "+Infinity" {
        return f64::INFINITY;
    }
    if t == "-Infinity" {
        return f64::NEG_INFINITY;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

fn task_matches(
    task: &PatrolTask,
    egg: &PatrolEgg,
    scene: &PatrolScene,
    index: &PatrolSpeciesIndex,
) -> bool {
    let Some(mother) = egg.mother.as_ref() else {
        return false;
    };
    let mut mother_nest_matches = mother.nest_id.as_deref() == Some(egg.nest_id.as_str());
    if !mother_nest_matches {
        if let Some(rounded) = mother.rounded_nest_id {
            if js_number_of_str(&egg.nest_id) == rounded {
                let mut names = HashSet::new();
                for e in &scene.eggs {
                    if js_number_of_str(&e.nest_id) == rounded {
                        names.insert(e.nest_id.clone());
                    }
                }
                mother_nest_matches = names.len() == 1;
            }
        }
    }
    if !mother_nest_matches {
        return false;
    }
    let fathers: Vec<&PatrolParent> = egg
        .fathers
        .iter()
        .filter(|f| f.nest_id.as_deref() != Some(egg.nest_id.as_str()))
        .collect();
    if fathers.is_empty() {
        return false;
    }
    let own: Vec<PatrolParent> = fathers.into_iter().cloned().collect();
    parents_match_target(mother, &own, task, index)
}

pub fn observe_scene_placements(
    scene: &PatrolScene,
    tasks: &[PatrolTask],
    index: &PatrolSpeciesIndex,
) -> Vec<PatrolTask> {
    tasks
        .iter()
        .filter(|task| {
            scene
                .pairs
                .iter()
                .any(|pair| parents_match_target(&pair.mother, &pair.fathers, task, index))
        })
        .cloned()
        .collect()
}

pub fn observe_scene_eggs(
    scene: &PatrolScene,
    tasks: &[PatrolTask],
    index: &PatrolSpeciesIndex,
) -> Vec<PatrolObservation> {
    let mut observations = Vec::new();
    for egg in &scene.eggs {
        let matches: Vec<&PatrolTask> = tasks
            .iter()
            .filter(|t| task_matches(t, egg, scene, index))
            .collect();
        if matches.len() == 1 {
            observations.push(PatrolObservation {
                task: matches[0].clone(),
                actor_id: egg.actor_id.clone(),
                status: if egg.fathers.len() == 1 {
                    "produced".into()
                } else {
                    "ambiguous".into()
                },
            });
        } else if matches.len() > 1 {
            for task in matches {
                observations.push(PatrolObservation {
                    task: task.clone(),
                    actor_id: egg.actor_id.clone(),
                    status: "ambiguous".into(),
                });
            }
        }
    }
    observations
}

/// 巡查窗口：东八区 08:00 起开放；无效时间戳视为关闭。
pub fn patrol_window_open(timestamp: f64) -> bool {
    if !timestamp.is_finite() || timestamp.abs() > 8640000000000000.0 {
        return false;
    }
    let t = (timestamp + 8.0 * 60.0 * 60.0 * 1000.0).trunc();
    let hours = (t / 3600000.0).floor();
    let hour = hours.rem_euclid(24.0);
    hour >= 8.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn index() -> PatrolSpeciesIndex {
        let mut i = PatrolSpeciesIndex::default();
        i.egg_game_id_by_game_id.insert(3775, 9001);
        i.body_size_by_game_id.insert(
            3775,
            SpeciesBodySize {
                small: 1.038,
                big: 2.862,
            },
        );
        i.nature_name_by_id.insert(1, "开朗".into());
        i
    }

    fn raw_scene() -> Value {
        json!({
            "code": 0,
            "data": { "home_scene_info": {
                "snapshot_status": "valid",
                "egg_count": 1,
                "home_pets": [
                    {"pet_gid": "m1", "weight": 2862, "height": 51},
                    {"pet_gid": "f1", "weight": 2862, "height": 45},
                    {"pet_gid": "f2", "weight": 3}
                ],
                "eggs": [{
                    "actor_id": "egg1",
                    "nest_furniture_guid": 1001,
                    "mother_candidate": {"pet_gid": "m1", "pet_cfg_id": 3775, "nature": 1, "voice": 100, "furniture_guid": "1001", "furniture_config_id": 1001072},
                    "father_candidates": [
                        {"pet_gid": "f1", "pet_cfg_id": 3775, "nature": 1, "voice": 96, "furniture_guid_exact": "2002"},
                        {"pet_gid": "f2", "pet_cfg_id": 3775, "nature": 1, "voice": 96, "furniture": {"furniture_guid": "3003"}}
                    ],
                    "biological_parentage_confirmed": true,
                    "nest_furniture_config_id": 1001071,
                    "mutation_name": "异色"
                }],
                "breeding_pairs": [
                    {"female": {"pet_gid": "m1", "pet_cfg_id": 3775, "nature": 1, "voice": 100, "furniture_guid": "1001"}, "male_partners": [{"pet_gid": "f1", "pet_cfg_id": 3775, "nature": 1, "voice": 96, "furniture_guid": "2002"}]},
                    {"female": null},
                    {"female": {"pet_gid": "bad"}}
                ]
            }}
        })
    }

    fn task() -> PatrolTask {
        PatrolTask {
            egg_game_id: 9001,
            body: "满体重".into(),
            voice: "婉转声".into(),
            nature: "开朗".into(),
            producer_account_id: "acc".into(),
            uid: "100".into(),
            ..Default::default()
        }
    }

    #[test]
    fn parses_scene_and_joins_weights() {
        let scene = parse_patrol_scene(&raw_scene(), 1234.0).unwrap();
        assert_eq!(scene.captured_at, 1234.0);
        assert_eq!(scene.skipped_pairs, 2);
        assert_eq!(scene.pairs.len(), 1);
        assert_eq!(scene.pairs[0].mother.weight_kg, Some(2.862));
        assert_eq!(scene.pairs[0].fathers[0].weight_kg, Some(2.862));
        assert_eq!(scene.eggs.len(), 1);
        let egg = &scene.eggs[0];
        assert_eq!(egg.mother.as_ref().unwrap().weight_kg, Some(2.862));
        assert_eq!(egg.mother.as_ref().unwrap().height_cm, Some(51.0));
        assert_eq!(egg.mother.as_ref().unwrap().rounded_nest_id, None);
        assert_eq!(egg.fathers[0].nest_id.as_deref(), Some("2002"));
        assert_eq!(egg.fathers[1].nest_id.as_deref(), Some("3003"));
        assert_eq!(egg.fathers[1].weight_kg, Some(0.003));
        assert_eq!(egg.biological_parentage_confirmed, Some(true));
        assert_eq!(egg.nest_config_id, Some(1001071));
        assert_eq!(egg.mutation_name, "异色");
    }

    #[test]
    fn parse_errors_follow_ts_messages() {
        assert_eq!(
            parse_patrol_scene(&json!([]), 1.0).unwrap_err(),
            "家园场景格式无效"
        );
        let mut bad = raw_scene();
        bad["code"] = json!(1);
        assert_eq!(
            parse_patrol_scene(&bad, 1.0).unwrap_err(),
            "家园场景读取失败"
        );
        let mut bad = raw_scene();
        bad["data"]["home_scene_info"]["egg_count"] = json!(2);
        assert_eq!(
            parse_patrol_scene(&bad, 1.0).unwrap_err(),
            "家园场景尚未完整"
        );
        let mut bad = raw_scene();
        bad["data"]["home_scene_info"]["eggs"][0]["father_candidates"][1]["pet_gid"] = json!("f1");
        assert_eq!(parse_patrol_scene(&bad, 1.0).unwrap_err(), "亲本信息重复");
        let mut bad = raw_scene();
        bad["data"]["home_scene_info"]["eggs"][0]["father_candidates"] = json!("x");
        assert_eq!(parse_patrol_scene(&bad, 1.0).unwrap_err(), "亲本信息不完整");
        let mut bad = raw_scene();
        bad["data"]["home_scene_info"]["eggs"][0]["actor_id"] = json!("");
        assert_eq!(
            parse_patrol_scene(&bad, 1.0).unwrap_err(),
            "家园场景标识无效"
        );
    }

    #[test]
    fn observes_placements_and_eggs() {
        let scene = parse_patrol_scene(&raw_scene(), 100.0).unwrap();
        let idx = index();
        let t = task();
        let placed = observe_scene_placements(&scene, &[t.clone()], &idx);
        assert_eq!(placed.len(), 1);
        let obs = observe_scene_eggs(&scene, &[t.clone()], &idx);
        assert_eq!(obs.len(), 1);
        assert_eq!(obs[0].status, "ambiguous");
        assert_eq!(obs[0].actor_id, "egg1");
        let mut weak = t.clone();
        weak.voice = "+100".into();
        assert!(observe_scene_eggs(&scene, &[weak], &idx).is_empty());
    }

    #[test]
    fn single_father_produced_and_window() {
        let mut raw = raw_scene();
        raw["data"]["home_scene_info"]["eggs"][0]["father_candidates"] = json!([
            {"pet_gid": "f1", "pet_cfg_id": 3775, "nature": 1, "voice": 96, "furniture_guid": "2002"}
        ]);
        let scene = parse_patrol_scene(&raw, 100.0).unwrap();
        let obs = observe_scene_eggs(&scene, &[task()], &index());
        assert_eq!(obs.len(), 1);
        assert_eq!(obs[0].status, "produced");
        assert!(patrol_window_open(0.0));
        assert!(!patrol_window_open(-1.0));
        assert!(!patrol_window_open(f64::NAN));
    }
}
