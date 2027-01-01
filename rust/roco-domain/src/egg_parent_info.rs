//! 蛋仓父母信息与标注推理（移植自 `src/shared/eggParentInfo.ts`）。
use crate::body_size::{height_percent_of, weight_percent_of};
use crate::egg_labels::{average_voice, body_medal_of_weight, voice_label_of};
use crate::egg_patrol::{PatrolEgg, PatrolParent, ACADEMY_NEST_CONFIG_ID, ORDINARY_NEST_CONFIG_ID};
use crate::egg_workflow::{has_academy_parent, EggParentInfo, EggParentsInfo};
use crate::species::{SpeciesBodySize, SpeciesHeightSize};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

#[derive(Debug, Clone, Default)]
pub struct EggLabelIndex {
    pub body_size_by_game_id: HashMap<i64, SpeciesBodySize>,
    pub nature_name_by_id: HashMap<i64, String>,
    pub species_name_by_game_id: HashMap<i64, String>,
    pub height_size_by_game_id: HashMap<i64, SpeciesHeightSize>,
}

fn nature_of(parent: &PatrolParent, index: Option<&EggLabelIndex>) -> String {
    match (parent.nature_id, index) {
        (Some(id), Some(idx)) => idx.nature_name_by_id.get(&id).cloned().unwrap_or_default(),
        _ => String::new(),
    }
}

fn body_of(parent: &PatrolParent, index: Option<&EggLabelIndex>) -> String {
    let Some(index) = index else {
        return "unknown".into();
    };
    let Some(game_id) = parent.species_game_id else {
        return "unknown".into();
    };
    let label = index
        .body_size_by_game_id
        .get(&game_id)
        .map(|size| body_medal_of_weight(Some(*size), parent.weight_kg))
        .unwrap_or_default();
    if label.is_empty() {
        "unknown".into()
    } else {
        label
    }
}

fn parent_info(parent: &PatrolParent, index: Option<&EggLabelIndex>) -> EggParentInfo {
    let academy = parent.nest_config_id == Some(ACADEMY_NEST_CONFIG_ID);
    let ordinary = parent.nest_config_id == Some(ORDINARY_NEST_CONFIG_ID);
    let height_percent = match (parent.species_game_id, index) {
        (Some(id), Some(idx)) => height_percent_of(
            idx.height_size_by_game_id.get(&id).copied(),
            parent.height_cm,
        ),
        _ => None,
    };
    let weight_percent = match (parent.species_game_id, index) {
        (Some(id), Some(idx)) => {
            weight_percent_of(idx.body_size_by_game_id.get(&id).copied(), parent.weight_kg)
        }
        _ => None,
    };
    let name = match (parent.species_game_id, index) {
        (Some(id), Some(idx)) => idx
            .species_name_by_game_id
            .get(&id)
            .cloned()
            .unwrap_or_default(),
        _ => String::new(),
    };
    let mut info = EggParentInfo {
        id: parent.pet_id.clone(),
        game_id: parent.species_game_id.unwrap_or(0) as f64,
        name,
        nature: nature_of(parent, index),
        body: body_of(parent, index),
        voice: voice_label_of(parent.voice_db),
        voice_db: parent.voice_db,
        height_percent,
        weight_percent,
        individual_bonuses: None,
        nest_name: None,
        academy: None,
    };
    if academy {
        info.nest_name = Some("学院小窝".into());
        info.academy = Some(true);
    } else if ordinary {
        info.nest_name = Some("普通小窝".into());
    }
    info
}

pub fn parents_info(egg: &PatrolEgg, index: Option<&EggLabelIndex>) -> Option<EggParentsInfo> {
    let mother = egg.mother.as_ref().map(|m| parent_info(m, index));
    let fathers: Vec<EggParentInfo> = egg.fathers.iter().map(|f| parent_info(f, index)).collect();
    if mother.is_none() && fathers.is_empty() {
        return None;
    }
    Some(EggParentsInfo {
        mother,
        fathers: if fathers.is_empty() {
            None
        } else {
            Some(fathers)
        },
        confirmed: egg.biological_parentage_confirmed,
        stale: None,
    })
}

fn merge_parent_info(existing: &EggParentInfo, incoming: &EggParentInfo) -> EggParentInfo {
    let body = if !existing.body.is_empty() && existing.body != "unknown" {
        existing.body.clone()
    } else {
        incoming.body.clone()
    };
    let voice = if !existing.voice.is_empty() && existing.voice != "unknown" {
        existing.voice.clone()
    } else {
        incoming.voice.clone()
    };
    let height_percent = existing.height_percent.or(incoming.height_percent);
    let weight_percent = existing.weight_percent.or(incoming.weight_percent);
    let voice_db = existing.voice_db.or(incoming.voice_db);
    let academy = existing.academy.or(incoming.academy);
    let nest_name = if !existing.nest_name.as_deref().unwrap_or("").is_empty() {
        existing.nest_name.clone()
    } else {
        incoming.nest_name.clone()
    };
    let individual_bonuses = existing
        .individual_bonuses
        .as_ref()
        .filter(|v| !v.is_empty())
        .cloned()
        .or_else(|| incoming.individual_bonuses.clone());
    let mut result = existing.clone();
    if result.id.is_empty() {
        result.id = incoming.id.clone();
    }
    if result.game_id == 0.0 {
        result.game_id = incoming.game_id;
    }
    if result.name.is_empty() {
        result.name = incoming.name.clone();
    }
    if result.nature.is_empty() {
        result.nature = incoming.nature.clone();
    }
    result.body = body;
    result.voice = voice;
    result.voice_db = voice_db;
    result.academy = academy;
    result.nest_name = nest_name.filter(|s| !s.is_empty());
    result.height_percent = height_percent;
    result.weight_percent = weight_percent;
    result.individual_bonuses = individual_bonuses;
    result
}

pub fn merge_parents_info(
    existing: Option<&EggParentsInfo>,
    incoming: Option<&EggParentsInfo>,
) -> Option<EggParentsInfo> {
    let Some(incoming) = incoming else {
        return existing.cloned();
    };
    let Some(existing) = existing else {
        return Some(incoming.clone());
    };
    let mother = match &existing.mother {
        Some(m) => match &incoming.mother {
            Some(im) if im.id == m.id => Some(merge_parent_info(m, im)),
            _ => Some(m.clone()),
        },
        None => incoming.mother.clone(),
    };
    let mut fathers = existing.fathers.clone().unwrap_or_default();
    for incoming_father in incoming.fathers.iter().flatten() {
        if let Some(position) = fathers.iter().position(|f| f.id == incoming_father.id) {
            fathers[position] = merge_parent_info(&fathers[position], incoming_father);
        } else {
            fathers.push(incoming_father.clone());
        }
    }
    let confirmed = existing.confirmed.or(incoming.confirmed);
    let stale = existing.stale.or(incoming.stale);
    let mut result = existing.clone();
    result.mother = mother;
    result.fathers = if fathers.is_empty() {
        None
    } else {
        Some(fathers)
    };
    result.confirmed = confirmed;
    result.stale = stale;
    Some(result)
}

pub fn is_green_nest_egg(egg: &PatrolEgg, parents: Option<&EggParentsInfo>) -> bool {
    egg.nest_config_id == Some(ACADEMY_NEST_CONFIG_ID) || has_academy_parent(parents)
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct InferredLabels {
    pub nature: String,
    pub body: String,
    pub voice: String,
}

pub fn infer_egg_labels(egg: &PatrolEgg, index: &EggLabelIndex) -> InferredLabels {
    let mother_opt = egg.mother.as_ref();
    let mother_nature = mother_opt
        .map(|m| nature_of(m, Some(index)))
        .unwrap_or_default();
    let father_natures: Vec<String> = egg
        .fathers
        .iter()
        .map(|f| nature_of(f, Some(index)))
        .collect();
    let academy: Vec<&PatrolParent> = mother_opt
        .into_iter()
        .chain(egg.fathers.iter())
        .filter(|p| {
            p.nest_config_id == Some(ACADEMY_NEST_CONFIG_ID)
                && !nature_of(p, Some(index)).is_empty()
        })
        .collect();
    let nature = if academy.len() == 1 {
        nature_of(academy[0], Some(index))
    } else if !mother_nature.is_empty()
        && !father_natures.is_empty()
        && father_natures.iter().all(|v| v == &mother_nature)
    {
        mother_nature
    } else {
        String::new()
    };

    let mother_body = mother_opt
        .map(|m| body_of(m, Some(index)))
        .unwrap_or_else(|| "unknown".into());
    let father_bodies: Vec<String> = egg
        .fathers
        .iter()
        .map(|f| body_of(f, Some(index)))
        .collect();
    let body = if mother_body != "unknown"
        && !father_bodies.is_empty()
        && father_bodies.iter().all(|v| v == &mother_body)
    {
        mother_body
    } else {
        "unknown".into()
    };

    let mut voice = "unknown".to_string();
    let mother_db = mother_opt.and_then(|m| m.voice_db);
    let father_dbs: Vec<Option<f64>> = egg.fathers.iter().map(|f| f.voice_db).collect();
    if let Some(mdb) = mother_db {
        if !father_dbs.is_empty() && father_dbs.iter().all(|d| d.is_some()) {
            let mut labels: Vec<String> = Vec::new();
            for db in father_dbs.iter().flatten() {
                let label = voice_label_of(Some(average_voice(*db, mdb)));
                if !labels.contains(&label) {
                    labels.push(label);
                }
            }
            if labels.len() == 1 {
                voice = labels[0].clone();
            }
        }
    }
    InferredLabels {
        nature,
        body,
        voice,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn index() -> EggLabelIndex {
        let mut idx = EggLabelIndex::default();
        idx.body_size_by_game_id.insert(
            3775,
            SpeciesBodySize {
                small: 1.038,
                big: 2.862,
            },
        );
        idx.height_size_by_game_id.insert(
            3775,
            SpeciesHeightSize {
                min: 0.38,
                max: 0.51,
            },
        );
        idx.nature_name_by_id.insert(1, "开朗".into());
        idx.nature_name_by_id.insert(2, "固执".into());
        idx.species_name_by_game_id.insert(3775, "布灵".into());
        idx
    }

    fn parent(
        id: &str,
        species: i64,
        nature: i64,
        voice: f64,
        weight: f64,
        height: f64,
        nest: Option<i64>,
    ) -> PatrolParent {
        PatrolParent {
            pet_id: id.into(),
            nest_id: None,
            rounded_nest_id: None,
            species_game_id: Some(species),
            nature_id: Some(nature),
            voice_db: Some(voice),
            weight_kg: Some(weight),
            height_cm: Some(height),
            nest_config_id: nest,
            mutation_name: None,
            mutation_type: None,
        }
    }

    fn egg_with(
        mother: Option<PatrolParent>,
        fathers: Vec<PatrolParent>,
        nest_config: Option<i64>,
    ) -> PatrolEgg {
        PatrolEgg {
            actor_id: "egg1".into(),
            nest_id: "n1".into(),
            mother,
            fathers,
            biological_parentage_confirmed: Some(true),
            nest_config_id: nest_config,
            mutation_name: String::new(),
            mutation_type: None,
        }
    }

    #[test]
    fn parents_info_maps_fields_and_nests() {
        let idx = index();
        let egg = egg_with(
            Some(parent(
                "m1",
                3775,
                1,
                100.0,
                2.862,
                51.0,
                Some(ACADEMY_NEST_CONFIG_ID),
            )),
            vec![parent(
                "f1",
                3775,
                1,
                96.0,
                2.862,
                38.0,
                Some(ORDINARY_NEST_CONFIG_ID),
            )],
            None,
        );
        let info = parents_info(&egg, Some(&idx)).unwrap();
        let m = info.mother.as_ref().unwrap();
        assert_eq!(m.id, "m1");
        assert_eq!(m.game_id, 3775.0);
        assert_eq!(m.name, "布灵");
        assert_eq!(m.nature, "开朗");
        assert_eq!(m.body, "大块头");
        assert_eq!(m.voice, "+100");
        assert_eq!(m.voice_db, Some(100.0));
        assert_eq!(m.height_percent, Some(100.0));
        assert_eq!(m.weight_percent, Some(98.0));
        assert_eq!(m.nest_name.as_deref(), Some("学院小窝"));
        assert_eq!(m.academy, Some(true));
        let f = &info.fathers.as_ref().unwrap()[0];
        assert_eq!(f.nest_name.as_deref(), Some("普通小窝"));
        assert_eq!(f.academy, None);
        assert_eq!(info.confirmed, Some(true));
        assert_eq!(info.stale, None);
        let empty = egg_with(None, vec![], None);
        assert!(parents_info(&empty, Some(&idx)).is_none());
        let bare = egg_with(
            Some(PatrolParent {
                pet_id: "x".into(),
                ..Default::default()
            }),
            vec![],
            None,
        );
        let b = parents_info(&bare, None).unwrap().mother.unwrap();
        assert_eq!(b.game_id, 0.0);
        assert_eq!(b.name, "");
        assert_eq!(b.nature, "");
        assert_eq!(b.body, "unknown");
        assert_eq!(b.voice, "");
        assert_eq!(b.voice_db, None);
        let v = serde_json::to_value(&bare_parents(&idx)).unwrap();
        assert_eq!(v, json!({}));
    }

    fn bare_parents(idx: &EggLabelIndex) -> EggParentsInfo {
        parents_info(&egg_with(None, vec![], None), Some(idx)).unwrap_or_default()
    }

    #[test]
    fn merge_fills_only_missing_fields() {
        let existing = EggParentInfo {
            id: "m1".into(),
            game_id: 3775.0,
            name: "旧名".into(),
            nature: "".into(),
            body: "unknown".into(),
            voice: "".into(),
            voice_db: Some(100.0),
            height_percent: None,
            weight_percent: Some(50.0),
            individual_bonuses: Some(vec![]),
            nest_name: None,
            academy: None,
        };
        let incoming = EggParentInfo {
            id: "m1".into(),
            game_id: 9.0,
            name: "新名".into(),
            nature: "开朗".into(),
            body: "大块头".into(),
            voice: "婉转声".into(),
            voice_db: Some(96.0),
            height_percent: Some(100.0),
            weight_percent: Some(100.0),
            individual_bonuses: Some(vec![json!({"name": "生命", "value": 1})]),
            nest_name: Some("普通小窝".into()),
            academy: Some(false),
        };
        let merged = merge_parent_info(&existing, &incoming);
        assert_eq!(merged.id, "m1");
        assert_eq!(merged.game_id, 3775.0);
        assert_eq!(merged.name, "旧名");
        assert_eq!(merged.nature, "开朗");
        assert_eq!(merged.body, "大块头");
        assert_eq!(merged.voice, "婉转声");
        assert_eq!(merged.voice_db, Some(100.0));
        assert_eq!(merged.height_percent, Some(100.0));
        assert_eq!(merged.weight_percent, Some(50.0));
        assert_eq!(merged.nest_name.as_deref(), Some("普通小窝"));
        assert_eq!(merged.academy, Some(false));
        assert_eq!(merged.individual_bonuses.unwrap().len(), 1);

        let e = EggParentsInfo {
            mother: Some(existing.clone()),
            fathers: Some(vec![existing.clone()]),
            confirmed: Some(false),
            stale: None,
        };
        let inc = EggParentsInfo {
            mother: Some(EggParentInfo {
                id: "other".into(),
                ..incoming.clone()
            }),
            fathers: Some(vec![
                incoming.clone(),
                EggParentInfo {
                    id: "f2".into(),
                    ..incoming.clone()
                },
            ]),
            confirmed: Some(true),
            stale: Some(true),
        };
        let merged_info = merge_parents_info(Some(&e), Some(&inc)).unwrap();
        assert_eq!(merged_info.mother.unwrap().id, "m1");
        assert_eq!(merged_info.fathers.as_ref().unwrap().len(), 2);
        assert_eq!(merged_info.fathers.as_ref().unwrap()[0].nature, "开朗");
        assert_eq!(merged_info.confirmed, Some(false));
        assert_eq!(merged_info.stale, Some(true));
        let inc_only = EggParentsInfo {
            confirmed: Some(true),
            ..Default::default()
        };
        let from_inc = merge_parents_info(None, Some(&inc_only)).unwrap();
        assert_eq!(from_inc.confirmed, Some(true));
        assert!(merge_parents_info(Some(&e), None).is_some());
    }

    #[test]
    fn infers_nature_body_voice_and_green_nest() {
        let idx = index();
        let m = parent(
            "m1",
            3775,
            1,
            100.0,
            2.862,
            0.51,
            Some(ACADEMY_NEST_CONFIG_ID),
        );
        let f = parent("f1", 3775, 2, 96.0, 2.862, 0.40, None);
        let egg = egg_with(Some(m.clone()), vec![f.clone()], None);
        let labels = infer_egg_labels(&egg, &idx);
        assert_eq!(labels.nature, "开朗");
        assert_eq!(labels.body, "大块头");
        assert_eq!(labels.voice, "婉转声");
        assert!(is_green_nest_egg(
            &egg,
            parents_info(&egg, Some(&idx)).as_ref()
        ));

        let mut m2 = m.clone();
        m2.nest_config_id = None;
        m2.nature_id = Some(1);
        let egg2 = egg_with(Some(m2), vec![f], None);
        assert_eq!(infer_egg_labels(&egg2, &idx).nature, "");
        assert!(!is_green_nest_egg(
            &egg2,
            parents_info(&egg2, Some(&idx)).as_ref()
        ));
        let mut f_mismatch = parent("f2", 3775, 1, 96.0, 1.038, 0.40, None);
        f_mismatch.nature_id = Some(1);
        let mut m_same = m.clone();
        m_same.nest_config_id = None;
        let egg3 = egg_with(Some(m_same), vec![f_mismatch], None);
        let l3 = infer_egg_labels(&egg3, &idx);
        assert_eq!(l3.nature, "开朗");
        assert_eq!(l3.body, "unknown");
    }
}

// ---------------------------------------------------------------------------
// JSON 级父母信息合并（bridge 用，逐字对齐旧 TS mergeParentsInfo/mergeParentInfo）
// 旧版对象里“键存在但值为 undefined”的结果以哨兵 {"$undef":true} 表达；
// 顶层 undefined 用 Value::Null 表示（wrapper 再转回 undefined）。
// ---------------------------------------------------------------------------

fn jfield<'a>(o: &'a Value, k: &str) -> Option<&'a Value> {
    o.as_object().and_then(|m| m.get(k))
}

fn js_truthy(v: Option<&Value>) -> bool {
    match v {
        None => false,
        Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|x| x != 0.0 && !x.is_nan()).unwrap_or(true),
        Some(Value::String(s)) => !s.is_empty(),
        _ => true,
    }
}

fn undef_sentinel() -> Value {
    serde_json::json!({"$undef": true})
}

fn js_or(a: Option<&Value>, b: Option<&Value>) -> Value {
    if js_truthy(a) {
        a.unwrap().clone()
    } else {
        b.cloned().unwrap_or_else(undef_sentinel)
    }
}

fn strict_eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x == y,
        _ => false,
    }
}

fn merge_parent_json(existing: &Value, incoming: &Value) -> Value {
    let ex = |k: &str| jfield(existing, k);
    let inc = |k: &str| jfield(incoming, k);
    let mut out = existing.as_object().cloned().unwrap_or_default();
    for key in ["id", "gameId", "name", "nature"] {
        out.insert(key.to_owned(), js_or(ex(key), inc(key)));
    }
    let unknown = Value::String("unknown".into());
    let body = if js_truthy(ex("body")) && ex("body") != Some(&unknown) {
        ex("body").cloned()
    } else {
        inc("body").cloned()
    };
    let voice = if js_truthy(ex("voice")) && ex("voice") != Some(&unknown) {
        ex("voice").cloned()
    } else {
        inc("voice").cloned()
    };
    out.insert("body".into(), body.unwrap_or_else(undef_sentinel));
    out.insert("voice".into(), voice.unwrap_or_else(undef_sentinel));
    let non_null_or = |a: Option<&Value>, b: Option<&Value>| -> Option<Value> {
        match a {
            Some(v) if !v.is_null() => Some(v.clone()),
            _ => b.cloned(),
        }
    };
    for key in ["voiceDb", "heightPercent", "weightPercent"] {
        if let Some(v) = non_null_or(ex(key), inc(key)) {
            out.insert(key.to_owned(), v);
        }
    }
    let academy = match ex("academy") {
        Some(v) => Some(v.clone()),
        None => inc("academy").cloned(),
    };
    if let Some(v) = academy {
        out.insert("academy".into(), v);
    }
    let nest = if js_truthy(ex("nestName")) {
        ex("nestName").cloned()
    } else {
        inc("nestName").cloned()
    };
    if js_truthy(nest.as_ref()) {
        out.insert("nestName".into(), nest.unwrap());
    }
    let has_len = |v: Option<&Value>| -> bool {
        match v {
            Some(Value::Array(a)) => !a.is_empty(),
            Some(Value::String(s)) => !s.is_empty(),
            _ => false,
        }
    };
    let bonuses = if has_len(ex("individualBonuses")) {
        ex("individualBonuses").cloned()
    } else {
        inc("individualBonuses").cloned()
    };
    if js_truthy(bonuses.as_ref()) {
        out.insert("individualBonuses".into(), bonuses.unwrap());
    }
    Value::Object(out)
}

pub fn merge_parents_json(existing: Option<&Value>, incoming: Option<&Value>) -> Value {
    if !js_truthy(incoming) {
        return existing.cloned().unwrap_or(Value::Null);
    }
    let Some(incoming) = incoming else {
        return Value::Null;
    };
    let Some(existing) = existing.filter(|v| js_truthy(Some(v))) else {
        return incoming.clone();
    };
    let ex = |k: &str| jfield(existing, k);
    let inc = |k: &str| jfield(incoming, k);
    let mut out = existing.as_object().cloned().unwrap_or_default();
    let mother: Option<Value> = if js_truthy(ex("mother")) {
        let m = ex("mother").unwrap();
        if js_truthy(inc("mother")) && strict_eq(jfield(m, "id"), jfield(inc("mother").unwrap(), "id")) {
            Some(merge_parent_json(m, inc("mother").unwrap()))
        } else {
            Some(m.clone())
        }
    } else {
        inc("mother").cloned()
    };
    if js_truthy(mother.as_ref()) {
        out.insert("mother".into(), mother.unwrap());
    }
    let mut fathers: Vec<Value> = match ex("fathers") {
        Some(Value::Array(a)) => a.clone(),
        _ => Vec::new(),
    };
    if let Some(Value::Array(in_fathers)) = inc("fathers") {
        for f in in_fathers {
            let pos = fathers
                .iter()
                .position(|x| strict_eq(jfield(x, "id"), jfield(f, "id")));
            match pos {
                Some(i) => {
                    let merged = merge_parent_json(&fathers[i], f);
                    fathers[i] = merged;
                }
                None => fathers.push(f.clone()),
            }
        }
    }
    if !fathers.is_empty() {
        out.insert("fathers".into(), Value::Array(fathers));
    }
    for key in ["confirmed", "stale"] {
        let computed: Option<Value> = match ex(key) {
            Some(v) => Some(v.clone()),
            None => inc(key).cloned(),
        };
        if let Some(v) = computed {
            out.insert(key.into(), v);
        }
    }
    Value::Object(out)
}
