//! 蛋仓自动/手动标注（移植自 `src/shared/eggLabeling.ts`）。
use crate::egg_labels::{average_voice, voice_label_of};
use crate::egg_matching::{can_circulate_egg, is_demand_body, is_demand_voice};
use crate::egg_workflow::{EggParentInfo, EggParentsInfo, EggWorkflowState, WorkflowEgg};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ParentConclusion {
    pub nature: String,
    pub body: String,
    pub voice: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub voice_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub green_nest: Option<bool>,
    pub chuanwo: bool,
}

fn parents_from_value(value: Option<&Value>) -> Option<EggParentsInfo> {
    let value = value?;
    if value.is_null() {
        return None;
    }
    serde_json::from_value(value.clone()).ok()
}

fn parents_of_egg(egg: &WorkflowEgg) -> Option<EggParentsInfo> {
    parents_from_value(egg.base.parents.as_ref())
}

fn all_parents(parents: Option<&EggParentsInfo>) -> Vec<&EggParentInfo> {
    let mut out = Vec::new();
    let Some(parents) = parents else {
        return out;
    };
    if let Some(mother) = &parents.mother {
        out.push(mother);
    }
    if let Some(fathers) = &parents.fathers {
        out.extend(fathers.iter());
    }
    out
}

fn known_values<'a>(values: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for value in values {
        if !value.is_empty() && value != "unknown" && !out.iter().any(|v| v == value) {
            out.push(value.to_string());
        }
    }
    out
}

fn nest_flag_of(parent: &EggParentInfo) -> Option<bool> {
    if parent.academy == Some(true) || parent.nest_name.as_deref() == Some("学院小窝") {
        return Some(true);
    }
    if parent.academy == Some(false) || parent.nest_name.as_deref() == Some("普通小窝") {
        return Some(false);
    }
    None
}

/// 多亲本且性格 / 体型 / 声音任一项结论冲突。单父本一律不标。
pub fn chuanwo_of_parents(parents: Option<&EggParentsInfo>) -> bool {
    let fathers_len = parents
        .and_then(|p| p.fathers.as_ref())
        .map(|f| f.len())
        .unwrap_or(0);
    if fathers_len < 2 {
        return false;
    }
    let all = all_parents(parents);
    known_values(all.iter().map(|p| p.nature.as_str())).len() > 1
        || known_values(all.iter().map(|p| p.body.as_str())).len() > 1
        || known_values(all.iter().map(|p| p.voice.as_str())).len() > 1
}

/// 子代窝型（绿窝 = 学院小窝）；判不了返回 None。
pub fn green_nest_of_parents(parents: Option<&EggParentsInfo>) -> Option<bool> {
    let all = all_parents(parents);
    let flags: Vec<bool> = all.iter().filter_map(|p| nest_flag_of(p)).collect();
    if flags.is_empty() {
        return None;
    }
    let academy = flags.iter().filter(|f| **f).count();
    if academy == 0 {
        return Some(false);
    }
    let fathers_len = parents
        .and_then(|p| p.fathers.as_ref())
        .map(|f| f.len())
        .unwrap_or(0);
    if fathers_len >= 2 && academy < all.len() {
        return Some(false);
    }
    Some(true)
}

fn parent_voice_label_parent_conclusion(parents: Option<&EggParentsInfo>) -> ParentConclusion {
    let mother = parents.and_then(|p| p.mother.as_ref());
    let fathers: &[EggParentInfo] = parents.and_then(|p| p.fathers.as_deref()).unwrap_or(&[]);
    let all = all_parents(parents);

    let mut academy_natures: Vec<String> = Vec::new();
    for parent in &all {
        if nest_flag_of(parent) == Some(true)
            && !parent.nature.is_empty()
            && !academy_natures.contains(&parent.nature)
        {
            academy_natures.push(parent.nature.clone());
        }
    }
    let nature = if academy_natures.len() == 1 {
        academy_natures[0].clone()
    } else if mother.is_some_and(|m| !m.nature.is_empty())
        && !fathers.is_empty()
        && fathers
            .iter()
            .all(|f| Some(&f.nature) == mother.map(|m| &m.nature))
    {
        mother.map(|m| m.nature.clone()).unwrap_or_default()
    } else {
        String::new()
    };

    let mother_body = mother.and_then(|m| {
        if is_demand_body(&m.body) && !m.body.is_empty() {
            Some(m.body.clone())
        } else {
            None
        }
    });
    let father_bodies: Vec<Option<String>> = fathers
        .iter()
        .map(|f| {
            if is_demand_body(&f.body) && !f.body.is_empty() {
                Some(f.body.clone())
            } else {
                None
            }
        })
        .collect();
    let body = if let Some(mb) = &mother_body {
        if !father_bodies.is_empty()
            && father_bodies
                .iter()
                .all(|v| v.as_deref() == Some(mb.as_str()))
        {
            mb.clone()
        } else {
            "unknown".into()
        }
    } else {
        "unknown".into()
    };

    let mut voice = "unknown".to_string();
    let mut voice_reason: Option<String> = None;
    let mother_db = mother.and_then(|m| m.voice_db);
    let father_dbs: Vec<Option<f64>> = fathers.iter().map(|f| f.voice_db).collect();
    if all.is_empty() {
        voice_reason = Some("no-parents".into());
    } else if let (Some(mother), Some(mdb)) = (mother, mother_db) {
        let _ = mother;
        if !fathers.is_empty() && father_dbs.iter().all(|db| db.is_some()) {
            let mut labels: Vec<String> = Vec::new();
            for db in father_dbs.iter().flatten() {
                let label = voice_label_of(Some(average_voice(*db, mdb)));
                if !labels.contains(&label) {
                    labels.push(label);
                }
            }
            if labels.len() == 1 {
                voice = labels[0].clone();
            } else {
                voice_reason = Some("voice-mismatch".into());
            }
        } else {
            // mother 有分贝但缺父本/父本分贝时走字符串回退。
            let labels = known_values(all.iter().map(|p| p.voice.as_str()));
            if labels.len() == 1 && all.iter().all(|p| is_demand_voice(&p.voice)) {
                voice = labels[0].clone();
            } else {
                let has_any = all
                    .iter()
                    .any(|p| p.voice_db.is_some() || (!p.voice.is_empty() && p.voice != "unknown"));
                voice_reason = Some(if has_any {
                    "voice-mismatch".into()
                } else {
                    "no-voice-data".into()
                });
            }
        }
    } else {
        let labels = known_values(all.iter().map(|p| p.voice.as_str()));
        if !all.is_empty() && labels.len() == 1 && all.iter().all(|p| is_demand_voice(&p.voice)) {
            voice = labels[0].clone();
        } else {
            let has_any = all
                .iter()
                .any(|p| p.voice_db.is_some() || (!p.voice.is_empty() && p.voice != "unknown"));
            voice_reason = Some(if has_any {
                "voice-mismatch".into()
            } else {
                "no-voice-data".into()
            });
        }
    }

    ParentConclusion {
        nature,
        body,
        voice,
        voice_reason,
        green_nest: green_nest_of_parents(parents),
        chuanwo: chuanwo_of_parents(parents),
    }
}

/// 父母 → 子代推算值；拿不到 / 不一致的不写。
pub fn infer_labels_from_parents(parents: Option<&EggParentsInfo>) -> ParentConclusion {
    parent_voice_label_parent_conclusion(parents)
}

fn conclusion_key(record: &crate::birth_log::BirthRecord) -> String {
    let parents = &record.parents;
    let inferred = infer_labels_from_parents(Some(parents));
    let mother_id = parents
        .mother
        .as_ref()
        .map(|m| m.id.clone())
        .unwrap_or_default();
    let mut father_ids: Vec<String> = parents
        .fathers
        .iter()
        .flatten()
        .map(|f| f.id.clone())
        .collect();
    father_ids.sort();
    let mut arr: Vec<Value> = vec![json!(mother_id)];
    arr.extend(father_ids.into_iter().map(Value::String));
    arr.push(json!(inferred.nature));
    arr.push(json!(inferred.body));
    arr.push(json!(inferred.chuanwo));
    arr.push(match inferred.green_nest {
        Some(v) => json!(v),
        None => json!("unknown"),
    });
    serde_json::to_string(&Value::Array(arr)).unwrap_or_default()
}

fn eligible_eggs(
    state: &EggWorkflowState,
    account_id: &str,
    game_account_key: &str,
) -> Vec<WorkflowEgg> {
    state
        .eggs
        .iter()
        .filter(|egg| {
            egg.base.account_id == account_id
                && egg.game_account_key == game_account_key
                && egg.base.incubating != Some(true)
                && egg.base.location.as_deref().unwrap_or("bag") == "bag"
                && egg.base.label_source.as_deref() != Some("manual")
                && egg.base.label_source.as_deref() != Some("system")
                && egg.chuanwo != Some(true)
        })
        .cloned()
        .collect()
}

fn label_candidates(
    state: &EggWorkflowState,
    account_id: &str,
    game_account_key: &str,
    egg_game_id: i64,
) -> Vec<crate::birth_log::BirthRecord> {
    state
        .birth_log
        .clone()
        .unwrap_or_default()
        .into_iter()
        .filter(|record| {
            record.account_id == account_id
                && record.game_account_key == game_account_key
                && record.egg_game_id == egg_game_id
                && record.taken_at.is_some()
                && record.matched_egg_id.is_none()
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq)]
pub struct AutoLabelResult {
    pub state: EggWorkflowState,
    pub labeled: usize,
    pub pending: usize,
    pub chuanwo: usize,
}

/// 自动标注：按生蛋记录匹配背包蛋。
pub fn auto_label_eggs(
    state: &EggWorkflowState,
    account_id: &str,
    game_account_key: &str,
) -> AutoLabelResult {
    let eggs: Vec<WorkflowEgg> = eligible_eggs(state, account_id, game_account_key)
        .into_iter()
        .filter(|egg| {
            !(egg.base.provenance == "self-bred"
                && parents_of_egg(egg).and_then(|p| p.mother).is_some())
        })
        .collect();
    if eggs.is_empty() {
        return AutoLabelResult {
            state: state.clone(),
            labeled: 0,
            pending: 0,
            chuanwo: 0,
        };
    }

    let mut by_species: Vec<(i64, Vec<WorkflowEgg>)> = Vec::new();
    for egg in eggs {
        if let Some((_, batch)) = by_species
            .iter_mut()
            .find(|(id, _)| *id == egg.base.egg_game_id)
        {
            batch.push(egg);
        } else {
            by_species.push((egg.base.egg_game_id, vec![egg]));
        }
    }

    let mut next_eggs: HashMap<String, WorkflowEgg> = HashMap::new();
    let mut next_log: HashMap<String, crate::birth_log::BirthRecord> = HashMap::new();
    let mut labeled = 0usize;
    let mut pending = 0usize;
    let mut chuanwo = 0usize;

    for (egg_game_id, batch) in by_species {
        let candidates = label_candidates(state, account_id, game_account_key, egg_game_id);
        if candidates.is_empty() {
            continue;
        }
        let mut distinct: Vec<(String, Vec<crate::birth_log::BirthRecord>)> = Vec::new();
        for record in candidates {
            let key = conclusion_key(&record);
            if let Some((_, list)) = distinct.iter_mut().find(|(k, _)| *k == key) {
                list.push(record);
            } else {
                distinct.push((key, vec![record]));
            }
        }
        if distinct.len() != 1 {
            pending += batch.len();
            continue;
        }
        let mut records = distinct.remove(0).1;
        let inferred = infer_labels_from_parents(Some(&records[0].parents));
        if inferred.chuanwo {
            for egg in &batch {
                let mut next = egg.clone();
                next.chuanwo = Some(true);
                next_eggs.insert(egg.base.id.clone(), next);
                chuanwo += 1;
            }
            continue;
        }
        let has_value = !inferred.nature.is_empty()
            || inferred.body != "unknown"
            || inferred.voice != "unknown";
        if !has_value {
            pending += batch.len();
            continue;
        }
        // 稳定排序：最近发现（firstSeenAt 大）的记录先认领。
        records.sort_by(|a, b| {
            b.first_seen_at
                .partial_cmp(&a.first_seen_at)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        for egg in &batch {
            let record = if records.is_empty() {
                None
            } else {
                Some(records.remove(0))
            };
            let mut next = egg.clone();
            if !inferred.nature.is_empty() {
                next.base.nature = inferred.nature.clone();
            }
            if inferred.body != "unknown" {
                next.base.body = inferred.body.clone();
            }
            if inferred.voice != "unknown" {
                next.base.voice = inferred.voice.clone();
            }
            if let Some(green) = inferred.green_nest {
                next.base.green_nest = Some(green);
            }
            if let Some(record) = &record {
                if let Ok(value) = serde_json::to_value(&record.parents) {
                    next.base.parents = Some(value);
                }
                next.birth_record_id = Some(record.id.clone());
                let mut updated = record.clone();
                updated.matched_egg_id = Some(egg.base.id.clone());
                next_log.insert(record.id.clone(), updated);
            }
            next.base.label_source = Some("system".into());
            next.base.confidence = "system".into();
            next_eggs.insert(egg.base.id.clone(), next);
            labeled += 1;
        }
    }

    if labeled == 0 && chuanwo == 0 {
        return AutoLabelResult {
            state: state.clone(),
            labeled,
            pending,
            chuanwo,
        };
    }
    let eggs_out: Vec<WorkflowEgg> = state
        .eggs
        .iter()
        .map(|egg| {
            next_eggs
                .get(&egg.base.id)
                .cloned()
                .unwrap_or_else(|| egg.clone())
        })
        .collect();
    let mut next_state = state.clone();
    next_state.eggs = eggs_out;
    if let Some(log) = &state.birth_log {
        next_state.birth_log = Some(
            log.iter()
                .map(|r| next_log.get(&r.id).cloned().unwrap_or_else(|| r.clone()))
                .collect(),
        );
    }
    AutoLabelResult {
        state: next_state,
        labeled,
        pending,
        chuanwo,
    }
}

/// 已标注（手动 / 系统）+ 双奖牌 + 父母齐全；性格不参与。
pub fn is_egg_fully_annotated(egg: &WorkflowEgg) -> bool {
    (egg.base.label_source.as_deref() == Some("manual")
        || egg.base.label_source.as_deref() == Some("system"))
        && is_demand_body(&egg.base.body)
        && !egg.base.body.is_empty()
        && is_demand_voice(&egg.base.voice)
        && !egg.base.voice.is_empty()
        && parents_of_egg(egg).and_then(|p| p.mother).is_some()
}

pub fn is_egg_labelable(egg: &WorkflowEgg) -> bool {
    if egg.base.incubating == Some(true) || egg.listed {
        return false;
    }
    if egg.base.kind.as_deref() == Some("shiny")
        || egg.base.kind.as_deref() == Some("special")
        || egg.chuanwo == Some(true)
    {
        return false;
    }
    if !can_circulate_egg(&egg.base) || egg.base.location.as_deref().unwrap_or("bag") != "bag" {
        return false;
    }
    !is_egg_fully_annotated(egg)
}

pub fn needs_no_pending_label(egg: &WorkflowEgg) -> bool {
    egg.base.incubating == Some(true)
        || egg.base.kind.as_deref() == Some("special")
        || (egg.base.provenance == "self-bred" && is_egg_fully_annotated(egg))
}

pub fn pending_label_egg_ids(
    state: &EggWorkflowState,
    account_id: &str,
    game_account_key: &str,
) -> Vec<String> {
    state
        .eggs
        .iter()
        .filter(|egg| egg.base.account_id == account_id && egg.game_account_key == game_account_key)
        .filter(|egg| {
            egg.base.incubating != Some(true)
                && !needs_no_pending_label(egg)
                && is_egg_labelable(egg)
        })
        .map(|egg| egg.base.id.clone())
        .collect()
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ManualLabelInput {
    pub nature: String,
    pub body: String,
    pub voice: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parents: Option<EggParentsInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub green_nest: Option<bool>,
}

pub fn label_egg_manually(
    state: &EggWorkflowState,
    account_id: &str,
    egg_id: &str,
    input: &ManualLabelInput,
) -> Result<EggWorkflowState, String> {
    let target = state
        .eggs
        .iter()
        .find(|egg| egg.base.account_id == account_id && egg.base.id == egg_id)
        .ok_or_else(|| "蛋不存在或不属于当前账号".to_string())?;
    let parents = input.parents.clone().or_else(|| parents_of_egg(target));
    let chuanwo = target.chuanwo == Some(true)
        || (input.parents.is_some() && chuanwo_of_parents(input.parents.as_ref()));
    let green_nest = if input.parents.is_some() {
        green_nest_of_parents(input.parents.as_ref())
    } else {
        input.green_nest.or(target.base.green_nest)
    };
    let eggs: Vec<WorkflowEgg> = state
        .eggs
        .iter()
        .map(|egg| {
            if egg.base.id != target.base.id {
                return egg.clone();
            }
            let mut next = egg.clone();
            next.base.nature = input.nature.clone();
            next.base.body = input.body.clone();
            next.base.voice = input.voice.clone();
            if let Some(green) = green_nest {
                next.base.green_nest = Some(green);
            }
            if let Some(p) = &parents {
                next.base.parents = serde_json::to_value(p).ok();
            }
            next.base.label_source = Some("manual".into());
            next.base.confidence = "manual".into();
            if chuanwo {
                next.chuanwo = Some(true);
            }
            next
        })
        .collect();
    let mut next_state = state.clone();
    next_state.eggs = eggs;
    Ok(next_state)
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BatchLabelInput {
    pub egg_game_id: i64,
    pub nature: String,
    pub body: String,
    pub voice: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BatchLabelSkipped {
    pub labeled: usize,
    pub pending: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BatchLabelScope {
    pub editable: Vec<String>,
    pub skipped: BatchLabelSkipped,
}

#[derive(Debug, Clone, PartialEq)]
pub enum GameAccountKeys {
    Single(String),
    Multiple(Vec<String>),
}

impl GameAccountKeys {
    fn to_vec(&self) -> Vec<String> {
        match self {
            GameAccountKeys::Single(s) => vec![s.clone()],
            GameAccountKeys::Multiple(v) => v.clone(),
        }
    }
}

pub fn batch_label_scope(
    state: &EggWorkflowState,
    account_id: &str,
    game_account_keys: &GameAccountKeys,
    egg_game_id: i64,
) -> BatchLabelScope {
    let mut editable = Vec::new();
    let mut skipped = BatchLabelSkipped::default();
    for key in game_account_keys.to_vec() {
        let scope = batch_label_scope_of_role(state, account_id, &key, egg_game_id);
        editable.extend(scope.editable);
        skipped.labeled += scope.skipped.labeled;
        skipped.pending += scope.skipped.pending;
    }
    BatchLabelScope { editable, skipped }
}

fn batch_label_scope_of_role(
    state: &EggWorkflowState,
    account_id: &str,
    game_account_key: &str,
    egg_game_id: i64,
) -> BatchLabelScope {
    let pending: HashSet<String> = pending_label_egg_ids(state, account_id, game_account_key)
        .into_iter()
        .collect();
    let mut editable = Vec::new();
    let mut labeled = 0usize;
    let mut pending_count = 0usize;
    for egg in &state.eggs {
        if egg.base.account_id != account_id
            || egg.game_account_key != game_account_key
            || egg.base.egg_game_id != egg_game_id
        {
            continue;
        }
        if egg.base.incubating == Some(true) {
            continue;
        }
        if egg.base.label_source.as_deref() == Some("manual") {
            labeled += 1;
            continue;
        }
        if pending.contains(&egg.base.id) {
            pending_count += 1;
            continue;
        }
        if egg.listed {
            continue;
        }
        if !can_circulate_egg(&egg.base) {
            continue;
        }
        editable.push(egg.base.id.clone());
    }
    BatchLabelScope {
        editable,
        skipped: BatchLabelSkipped {
            labeled,
            pending: pending_count,
        },
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct BatchLabelResult {
    pub state: EggWorkflowState,
    pub changed: usize,
    pub skipped: BatchLabelSkipped,
}

pub fn batch_label_eggs(
    state: &EggWorkflowState,
    account_id: &str,
    game_account_keys: &GameAccountKeys,
    input: &BatchLabelInput,
) -> BatchLabelResult {
    let scope = batch_label_scope(state, account_id, game_account_keys, input.egg_game_id);
    if scope.editable.is_empty() {
        return BatchLabelResult {
            state: state.clone(),
            changed: 0,
            skipped: scope.skipped,
        };
    }
    let targets: HashSet<String> = scope.editable.iter().cloned().collect();
    let eggs: Vec<WorkflowEgg> = state
        .eggs
        .iter()
        .map(|egg| {
            if !targets.contains(&egg.base.id) {
                return egg.clone();
            }
            let mut next = egg.clone();
            next.base.nature = input.nature.clone();
            next.base.body = input.body.clone();
            next.base.voice = input.voice.clone();
            next.base.label_source = Some("manual".into());
            next.base.confidence = "manual".into();
            next
        })
        .collect();
    let mut next_state = state.clone();
    next_state.eggs = eggs;
    BatchLabelResult {
        state: next_state,
        changed: targets.len(),
        skipped: scope.skipped,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::birth_log::BirthRecord;
    use serde_json::json;

    fn parent(
        id: &str,
        nature: &str,
        body: &str,
        voice: &str,
        db: Option<f64>,
        nest: Option<(&str, bool)>,
    ) -> EggParentInfo {
        EggParentInfo {
            id: id.into(),
            nature: nature.into(),
            body: body.into(),
            voice: voice.into(),
            voice_db: db,
            nest_name: nest.map(|n| n.0.to_string()),
            academy: nest.map(|n| n.1),
            ..Default::default()
        }
    }

    fn work_egg(id: &str, account: &str, game_id: i64) -> WorkflowEgg {
        let mut egg = WorkflowEgg::default();
        egg.base.id = id.into();
        egg.base.account_id = account.into();
        egg.base.egg_game_id = game_id;
        egg.base.status = "available".into();
        egg.base.provenance = "external".into();
        egg.game_account_key = "uid:1".into();
        egg
    }

    #[test]
    fn conclusions_from_parents() {
        let mother = parent(
            "m",
            "开朗",
            "大块头",
            "+100",
            Some(100.0),
            Some(("学院小窝", true)),
        );
        let father = parent("f", "开朗", "大块头", "婉转声", Some(96.0), None);
        let parents = EggParentsInfo {
            mother: Some(mother.clone()),
            fathers: Some(vec![father.clone()]),
            confirmed: None,
            stale: None,
        };
        let c = infer_labels_from_parents(Some(&parents));
        assert_eq!(c.nature, "开朗");
        assert_eq!(c.body, "大块头");
        assert_eq!(c.voice, "婉转声");
        assert_eq!(c.voice_reason, None);
        assert_eq!(c.green_nest, Some(true));
        assert!(!c.chuanwo);
        assert_eq!(green_nest_of_parents(None), None);
        let no_parents = infer_labels_from_parents(None);
        assert_eq!(no_parents.voice, "unknown");
        assert_eq!(no_parents.voice_reason.as_deref(), Some("no-parents"));
        assert_eq!(no_parents.body, "unknown");
        assert_eq!(no_parents.nature, "");
        // 多父本冲突 → 串窝；绿窝混合降级普窝
        let f2 = parent(
            "f2",
            "固执",
            "小不点",
            "粗嗓门",
            Some(-98.0),
            Some(("普通小窝", false)),
        );
        let multi = EggParentsInfo {
            mother: Some(mother),
            fathers: Some(vec![father.clone(), f2]),
            confirmed: None,
            stale: None,
        };
        assert!(chuanwo_of_parents(Some(&multi)));
        assert_eq!(green_nest_of_parents(Some(&multi)), Some(false));
        assert!(infer_labels_from_parents(Some(&multi)).chuanwo);
        let mismatch = EggParentsInfo {
            mother: Some(parent("m", "开朗", "大块头", "婉转声", Some(100.0), None)),
            fathers: Some(vec![
                parent("f", "开朗", "大块头", "婉转声", Some(96.0), None),
                parent("f2", "开朗", "大块头", "婉转声", Some(100.0), None),
            ]),
            ..Default::default()
        };
        let c2 = infer_labels_from_parents(Some(&mismatch));
        assert_eq!(c2.voice, "unknown");
        assert_eq!(c2.voice_reason.as_deref(), Some("voice-mismatch"));
    }

    #[test]
    fn auto_label_claims_recent_records_and_marks_chuanwo() {
        let mut state = EggWorkflowState::default();
        let mut egg = work_egg("e1", "acc", 1);
        egg.base.body = "unknown".into();
        egg.base.voice = "unknown".into();
        state.eggs = vec![egg.clone(), {
            let mut e = work_egg("e2", "acc", 1);
            e.base.body = "unknown".into();
            e.base.voice = "unknown".into();
            e
        }];
        let mut rec1 = BirthRecord {
            id: "r1".into(),
            account_id: "acc".into(),
            game_account_key: "uid:1".into(),
            egg_game_id: 1,
            first_seen_at: 100.0,
            taken_at: Some(110.0),
            ..Default::default()
        };
        rec1.parents = EggParentsInfo {
            mother: Some(parent("m", "开朗", "大块头", "+100", Some(100.0), None)),
            fathers: Some(vec![parent(
                "f",
                "开朗",
                "大块头",
                "婉转声",
                Some(96.0),
                None,
            )]),
            ..Default::default()
        };
        let rec2 = BirthRecord {
            id: "r2".into(),
            first_seen_at: 200.0,
            ..rec1.clone()
        };
        state.birth_log = Some(vec![rec1, rec2]);
        let result = auto_label_eggs(&state, "acc", "uid:1");
        assert_eq!(result.labeled, 2);
        assert_eq!(result.pending, 0);
        let e1 = result
            .state
            .eggs
            .iter()
            .find(|e| e.base.id == "e1")
            .unwrap();
        assert_eq!(e1.base.nature, "开朗");
        assert_eq!(e1.base.body, "大块头");
        assert_eq!(e1.base.voice, "婉转声");
        assert_eq!(e1.base.label_source.as_deref(), Some("system"));
        assert_eq!(e1.birth_record_id.as_deref(), Some("r2"));
        let e2 = result
            .state
            .eggs
            .iter()
            .find(|e| e.base.id == "e2")
            .unwrap();
        assert_eq!(e2.birth_record_id.as_deref(), Some("r1"));
        let log = result.state.birth_log.as_ref().unwrap();
        assert_eq!(
            log.iter()
                .find(|r| r.id == "r2")
                .unwrap()
                .matched_egg_id
                .as_deref(),
            Some("e1")
        );
        assert_eq!(
            log.iter()
                .find(|r| r.id == "r1")
                .unwrap()
                .matched_egg_id
                .as_deref(),
            Some("e2")
        );
        // 再跑一次不应重复标注
        let none = auto_label_eggs(&result.state, "acc", "uid:1");
        assert_eq!(none.labeled, 0);
    }

    #[test]
    fn manual_label_batch_scope_and_flags() {
        let mut state = EggWorkflowState::default();
        let mut pending_egg = work_egg("p1", "acc", 5);
        pending_egg.base.body = "unknown".into();
        pending_egg.base.voice = "unknown".into();
        let mut manual = work_egg("m1", "acc", 5);
        manual.base.label_source = Some("manual".into());
        let mut full = work_egg("full", "acc", 5);
        full.base.body = "大块头".into();
        full.base.voice = "+100".into();
        full.base.label_source = Some("manual".into());
        full.base.parents = Some(
            json!({"mother": {"id": "m", "gameId": 1, "nature": "开朗", "body": "大块头", "voice": "+100"}}),
        );
        let mut sys = full.clone();
        sys.base.id = "sys".into();
        sys.base.label_source = Some("system".into());
        state.eggs = vec![pending_egg.clone(), manual, full.clone(), sys];
        assert!(is_egg_fully_annotated(&full));
        assert!(is_egg_labelable(&pending_egg));
        assert_eq!(
            pending_label_egg_ids(&state, "acc", "uid:1"),
            vec!["p1".to_string(), "m1".to_string()]
        );
        let scope = batch_label_scope(&state, "acc", &GameAccountKeys::Single("uid:1".into()), 5);
        assert_eq!(scope.editable, vec!["sys".to_string()]);
        assert_eq!(scope.skipped.labeled, 2);
        assert_eq!(scope.skipped.pending, 1);
        let out = batch_label_eggs(
            &state,
            "acc",
            &GameAccountKeys::Single("uid:1".into()),
            &BatchLabelInput {
                egg_game_id: 5,
                nature: "固执".into(),
                body: "大块头".into(),
                voice: "+100".into(),
            },
        );
        assert_eq!(out.changed, 1);
        let sys_out = out.state.eggs.iter().find(|e| e.base.id == "sys").unwrap();
        assert_eq!(sys_out.base.nature, "固执");
        assert_eq!(sys_out.base.label_source.as_deref(), Some("manual"));
        let missing = label_egg_manually(
            &state,
            "acc",
            "nope",
            &ManualLabelInput {
                nature: "开朗".into(),
                body: "大块头".into(),
                voice: "+100".into(),
                ..Default::default()
            },
        );
        assert_eq!(missing.unwrap_err(), "蛋不存在或不属于当前账号");
        let ok = label_egg_manually(
            &state,
            "acc",
            "p1",
            &ManualLabelInput {
                nature: "开朗".into(),
                body: "小不点".into(),
                voice: "婉转声".into(),
                green_nest: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
        let p = ok.eggs.iter().find(|e| e.base.id == "p1").unwrap();
        assert_eq!(p.base.label_source.as_deref(), Some("manual"));
        assert_eq!(p.base.green_nest, Some(false));
    }
}

pub fn is_auto_mislabeled_activity_egg(egg: &Value) -> bool {
    egg["kind"] == "special"
        && egg["specialCategory"] == "activity"
        && egg["provenance"] != "self-bred"
        && egg["labelSource"] == "system"
}

/// Return sparse replacements to keep unrelated rows and log records referentially stable.
pub fn heal_auto_labeled_activity_eggs(state: &Value) -> Option<Value> {
    let mut records = HashMap::new();
    let mut eggs = Vec::new();
    let mut log = Vec::new();
    for (index, egg) in state["eggs"].as_array()?.iter().enumerate() {
        if !is_auto_mislabeled_activity_egg(egg) {
            continue;
        }
        if let Some(id) = egg["birthRecordId"].as_str().filter(|id| !id.is_empty()) {
            records.insert(id, &egg["id"]);
        }
        let mut next = egg.as_object()?.clone();
        next.insert("nature".into(), json!(""));
        for field in ["body", "voice", "labelSource", "confidence"] {
            next.insert(field.into(), json!("unknown"));
        }
        for field in ["parents", "birthRecordId", "chuanwo", "greenNest"] {
            next.remove(field);
        }
        eggs.push((index, next));
    }
    if let Some(rows) = state["birthLog"].as_array() {
        for (index, row) in rows.iter().enumerate() {
            if row["id"]
                .as_str()
                .and_then(|id| records.get(id))
                .is_some_and(|egg| **egg == row["matchedEggId"])
            {
                let mut next = row.as_object()?.clone();
                next.remove("matchedEggId");
                log.push((index, next));
            }
        }
    }
    Some(json!({"eggs":eggs,"log":log}))
}

pub fn auto_label_indices(eggs: &[Value], account: &str, key: &str) -> Vec<(usize, bool)> {
    eggs.iter()
        .enumerate()
        .filter(|(_, egg)| {
            egg["accountId"] == account
                && egg["gameAccountKey"] == key
                && egg["provenance"] == "self-bred"
                && egg["incubating"] != true
                && (egg["location"].is_null() || egg["location"] == "bag")
                && egg["labelSource"] != "manual"
                && egg["labelSource"] != "system"
                && egg["chuanwo"] != true
                && egg["parents"]["mother"].is_null()
        })
        .map(|(i, e)| (i, !matches!(e["body"].as_str(), Some("满体重" | "零体重"))))
        .collect()
}
