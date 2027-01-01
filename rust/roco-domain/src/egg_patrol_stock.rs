//! 家园巡查 / 机器人上报补进蛋仓（移植自 `src/shared/eggPatrolStock.ts`）。
use crate::birth_log::{
    mark_birth_departed, record_birth_from_home_egg, HomeEggBirthInput, HomeEggBirthOptions,
};
use crate::egg_labeling::auto_label_eggs;
use crate::egg_parent_info::{
    infer_egg_labels, is_green_nest_egg, merge_parents_info, parents_info, EggLabelIndex,
    InferredLabels,
};
use crate::egg_patrol::{PatrolEgg, PatrolObservation, PatrolTask};
use crate::egg_workflow::{auto_list_stock, EggParentsInfo, EggWorkflowState, WorkflowEgg};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

pub use crate::egg_parent_info::{
    EggLabelIndex as PatrolLabelIndex, InferredLabels as PatrolLabels,
};

const INGEST_CONFIRM_REFRESH_MS: f64 = 30.0 * 60.0 * 1000.0;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct IngestedHomeEgg {
    pub egg: PatrolEgg,
    pub egg_game_id: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MutationKind {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub special_category: Option<String>,
}

/// 家园蛋的变异名 → 蛋仓分类：异色 = shiny，炫彩等其它非普通 = special。
pub fn mutation_kind_of(name: Option<&str>) -> MutationKind {
    let text = name.unwrap_or("").trim();
    if text.is_empty() || text == "普通" {
        return MutationKind {
            kind: "ordinary".into(),
            special_category: None,
        };
    }
    if text.contains("异色") {
        MutationKind {
            kind: "shiny".into(),
            special_category: Some("shiny".into()),
        }
    } else {
        MutationKind {
            kind: "special".into(),
            special_category: Some("special".into()),
        }
    }
}

fn js_num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_991.0 {
        format!("{}", n as i64)
    } else {
        format!("{}", n)
    }
}

fn home_egg_id_of(game_account_key: &str, actor_id: &str, appeared_at: Option<f64>) -> String {
    let key = serde_json::to_string(game_account_key).unwrap_or_else(|_| "\"\"".into());
    let actor = serde_json::to_string(actor_id).unwrap_or_else(|_| "\"\"".into());
    match appeared_at {
        None => format!("[{},\"home\",{}]", key, actor),
        Some(at) => format!("[{},\"home\",{},{}]", key, actor, js_num(at)),
    }
}

fn home_egg_ref_of(id: &str) -> Option<(String, String)> {
    let value: Value = serde_json::from_str(id).ok()?;
    let arr = value.as_array()?;
    if arr.len() < 3 || arr.len() > 4 {
        return None;
    }
    if arr[1].as_str()? != "home" {
        return None;
    }
    let key = arr[0].as_str()?;
    let actor = arr[2].as_str()?;
    if key.is_empty() || actor.is_empty() {
        return None;
    }
    Some((key.to_string(), actor.to_string()))
}

fn current_home_egg<'a>(
    eggs: &'a [WorkflowEgg],
    account_id: &str,
    game_account_key: &str,
    actor_id: &str,
) -> Option<&'a WorkflowEgg> {
    let mut found: Option<&WorkflowEgg> = None;
    for egg in eggs {
        if egg.base.account_id != account_id
            || egg.left_home_at.is_some()
            || egg.claim_pending == Some(true)
        {
            continue;
        }
        let Some((key, actor)) = home_egg_ref_of(&egg.base.id) else {
            continue;
        };
        if key != game_account_key || actor != actor_id {
            continue;
        }
        let time = |v: &WorkflowEgg| v.first_seen_at.or(v.base.last_confirmed_at).unwrap_or(0.0);
        if found.map(|f| time(egg) >= time(f)).unwrap_or(true) {
            found = Some(egg);
        }
    }
    found
}

fn new_home_egg_id(
    eggs: &[WorkflowEgg],
    account_id: &str,
    game_account_key: &str,
    actor_id: &str,
    now: f64,
) -> String {
    let taken = |id: &str| {
        eggs.iter()
            .any(|egg| egg.base.account_id == account_id && egg.base.id == id)
    };
    let mut candidate = home_egg_id_of(game_account_key, actor_id, None);
    let mut offset = 0i64;
    while taken(&candidate) {
        candidate = home_egg_id_of(game_account_key, actor_id, Some(now + offset as f64));
        offset += 1;
    }
    candidate
}

fn parents_of_value(value: Option<&Value>) -> Option<EggParentsInfo> {
    let value = value?;
    if value.is_null() {
        return None;
    }
    serde_json::from_value(value.clone()).ok()
}

/// 巡查确认的蛋补进蛋仓（三种时间语义：首次 / 刷新 / 收了又生另起一行）。
pub fn record_patrol_produced_egg(
    previous: &EggWorkflowState,
    task: &PatrolTask,
    observation: &PatrolObservation,
    egg: &PatrolEgg,
    now: f64,
    index: Option<&EggLabelIndex>,
) -> EggWorkflowState {
    if observation.status != "produced" || observation.actor_id != egg.actor_id {
        return previous.clone();
    }
    let account_id = task.producer_account_id.as_str();
    let game_account_key = format!("uid:{}", task.uid);
    let parents = parents_info(egg, index);
    let green_nest = is_green_nest_egg(egg, parents.as_ref());
    let existing = current_home_egg(&previous.eggs, account_id, &game_account_key, &egg.actor_id);
    let mutation = mutation_kind_of(Some(&egg.mutation_name));

    if existing.is_none() {
        let id = new_home_egg_id(
            &previous.eggs,
            account_id,
            &game_account_key,
            &egg.actor_id,
            now,
        );
        let mut next = WorkflowEgg::default();
        next.base.id = id;
        next.base.account_id = account_id.to_string();
        next.game_account_key = game_account_key.clone();
        next.base.egg_game_id = task.egg_game_id;
        next.base.nature = String::new();
        next.base.body = "unknown".into();
        next.base.voice = "unknown".into();
        next.base.provenance = "self-bred".into();
        next.base.green_nest = Some(green_nest);
        next.base.confidence = "unknown".into();
        next.base.kind = Some(mutation.kind);
        next.base.special_category = mutation.special_category;
        next.base.status = "available".into();
        next.base.location = Some("home".into());
        next.listed = false;
        next.auto_list_eligible = Some(true);
        next.base.label_source = Some("unknown".into());
        next.first_seen_at = Some(now);
        next.base.last_confirmed_at = Some(now);
        if let Some(p) = &parents {
            next.base.parents = serde_json::to_value(p).ok();
        }
        let mut state = previous.clone();
        state.eggs.push(next);
        return auto_list_stock(&state, account_id, &game_account_key);
    }

    let existing = existing.unwrap().clone();
    let existing_parents = parents_of_value(existing.base.parents.as_ref());
    let merged_parents = merge_parents_info(existing_parents.as_ref(), parents.as_ref());
    let mut next = existing.clone();
    next.base.location = Some(
        existing
            .base
            .location
            .clone()
            .unwrap_or_else(|| "home".into()),
    );
    if next.first_seen_at.is_none() {
        let last = next.base.last_confirmed_at.unwrap_or(0.0);
        next.first_seen_at = Some(if last > 0.0 { last } else { now });
    }
    next.base.last_confirmed_at = Some(next.base.last_confirmed_at.unwrap_or(0.0).max(now));
    if next.base.provenance == "unknown" {
        next.base.provenance = "self-bred".into();
    }
    if let Some(merged) = &merged_parents {
        next.base.parents = serde_json::to_value(merged).ok();
    }
    if next.base.green_nest.is_none() && green_nest {
        next.base.green_nest = Some(true);
    }
    let existing_kind_is_ordinary = next.base.kind.as_deref().unwrap_or("ordinary") == "ordinary";
    if existing_kind_is_ordinary && mutation.kind != "ordinary" {
        next.base.kind = Some(mutation.kind);
        next.base.special_category = mutation.special_category;
    }
    let mut state = previous.clone();
    state.eggs = previous
        .eggs
        .iter()
        .map(|value| {
            if value.base.account_id == account_id && value.base.id == existing.base.id {
                next.clone()
            } else {
                value.clone()
            }
        })
        .collect();
    auto_list_stock(&state, account_id, &game_account_key)
}

/// 完整巡查后的「离开判定」：本轮不在 presentActorIds 的家园蛋写 leftHomeAt。
pub fn mark_departed_home_eggs(
    previous: &EggWorkflowState,
    account_id: &str,
    uid: &str,
    present_actor_ids: &[String],
    now: f64,
) -> EggWorkflowState {
    let game_account_key = format!("uid:{}", uid);
    let mut changed = false;
    let eggs: Vec<WorkflowEgg> = previous
        .eggs
        .iter()
        .map(|egg| {
            if egg.base.account_id != account_id
                || egg.base.location.as_deref() != Some("home")
                || egg.left_home_at.is_some()
            {
                return egg.clone();
            }
            let Some((key, actor)) = home_egg_ref_of(&egg.base.id) else {
                return egg.clone();
            };
            if key != game_account_key || present_actor_ids.iter().any(|a| a == &actor) {
                return egg.clone();
            }
            changed = true;
            let mut next = egg.clone();
            next.left_home_at = Some(now);
            next
        })
        .collect();
    if !changed {
        return previous.clone();
    }
    let mut next = previous.clone();
    next.eggs = eggs;
    next
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct IngestStockResult {
    pub state: EggWorkflowState,
    pub written: usize,
    pub labeled: usize,
}

/// 机器人「生蛋了吗」看到的家园蛋补进蛋仓；写入生蛋记录、离开判定与自动标注。
pub fn record_ingested_home_eggs(
    previous: &EggWorkflowState,
    account_id: &str,
    uid: &str,
    eggs: &[IngestedHomeEgg],
    now: f64,
    index: Option<&EggLabelIndex>,
    present_nest_keys: Option<&[String]>,
) -> IngestStockResult {
    if eggs.is_empty() && present_nest_keys.is_none() {
        return IngestStockResult {
            state: previous.clone(),
            written: 0,
            labeled: 0,
        };
    }
    let game_account_key = format!("uid:{}", uid);
    let mut next_eggs = previous.eggs.clone();
    let actor_key_of = |value: &WorkflowEgg| -> Option<String> {
        if value.base.account_id != account_id
            || value.left_home_at.is_some()
            || value.claim_pending == Some(true)
        {
            return None;
        }
        let (key, actor) = home_egg_ref_of(&value.base.id)?;
        if key != game_account_key {
            return None;
        }
        Some(format!("{}\n{}\n{}", account_id, game_account_key, actor))
    };
    let mut index_by_actor: HashMap<String, usize> = HashMap::new();
    for (i, value) in next_eggs.iter().enumerate() {
        if let Some(key) = actor_key_of(value) {
            index_by_actor.insert(key, i);
        }
    }
    let mut written = 0usize;
    let mut labeled = 0usize;
    let mut changed = false;

    for input in eggs {
        if !(input.egg_game_id > 0) {
            continue;
        }
        let key = format!(
            "{}\n{}\n{}",
            account_id, game_account_key, input.egg.actor_id
        );
        let position = index_by_actor.get(&key).copied();
        let parents = parents_info(&input.egg, index);
        let green_nest = is_green_nest_egg(&input.egg, parents.as_ref());
        let labels = match index {
            Some(index) => infer_egg_labels(&input.egg, index),
            None => InferredLabels {
                nature: String::new(),
                body: "unknown".into(),
                voice: "unknown".into(),
            },
        };
        let has_label =
            !labels.nature.is_empty() || labels.body != "unknown" || labels.voice != "unknown";
        let mutation = mutation_kind_of(Some(&input.egg.mutation_name));

        if position.is_none() {
            let id = new_home_egg_id(
                &next_eggs,
                account_id,
                &game_account_key,
                &input.egg.actor_id,
                now,
            );
            let mut next = WorkflowEgg::default();
            next.base.id = id;
            next.base.account_id = account_id.to_string();
            next.game_account_key = game_account_key.clone();
            next.base.egg_game_id = input.egg_game_id;
            next.base.nature = labels.nature;
            next.base.body = labels.body;
            next.base.voice = labels.voice;
            next.base.provenance = "self-bred".into();
            next.base.green_nest = Some(green_nest);
            next.base.confidence = if has_label {
                "system".into()
            } else {
                "unknown".into()
            };
            next.base.kind = Some(mutation.kind);
            next.base.special_category = mutation.special_category;
            next.base.status = "available".into();
            next.base.location = Some("home".into());
            next.listed = false;
            next.auto_list_eligible = Some(true);
            next.base.label_source = Some(if has_label {
                "system".into()
            } else {
                "unknown".into()
            });
            next.first_seen_at = Some(now);
            next.base.last_confirmed_at = Some(now);
            if let Some(p) = &parents {
                next.base.parents = serde_json::to_value(p).ok();
            }
            next_eggs.push(next);
            index_by_actor.insert(key, next_eggs.len() - 1);
            written += 1;
            changed = true;
            continue;
        }

        let pos = position.unwrap();
        let existing = next_eggs[pos].clone();
        let mut next = existing.clone();
        let existing_kind_is_ordinary =
            existing.base.kind.as_deref().unwrap_or("ordinary") == "ordinary";
        if existing_kind_is_ordinary && mutation.kind != "ordinary" {
            next.base.kind = Some(mutation.kind);
            next.base.special_category = mutation.special_category;
            changed = true;
        }
        if existing.base.label_source.as_deref() != Some("manual") {
            let nature = if existing.base.nature.is_empty() {
                labels.nature.clone()
            } else {
                existing.base.nature.clone()
            };
            let body = if existing.base.body == "unknown" {
                labels.body.clone()
            } else {
                existing.base.body.clone()
            };
            let voice = if existing.base.voice == "unknown" {
                labels.voice.clone()
            } else {
                existing.base.voice.clone()
            };
            if nature != existing.base.nature
                || body != existing.base.body
                || voice != existing.base.voice
            {
                next.base.nature = nature;
                next.base.body = body;
                next.base.voice = voice;
                next.base.confidence = "system".into();
                next.base.label_source = Some("system".into());
                labeled += 1;
                changed = true;
            }
        }
        if let Some(p) = &parents {
            let existing_parents = parents_of_value(next.base.parents.as_ref());
            if let Some(merged) = merge_parents_info(existing_parents.as_ref(), Some(p)) {
                if let Ok(value) = serde_json::to_value(&merged) {
                    if next.base.parents.as_ref() != Some(&value) {
                        next.base.parents = Some(value);
                        changed = true;
                    }
                }
            }
        }
        if next.base.green_nest.is_none() && green_nest {
            next.base.green_nest = Some(true);
            changed = true;
        }
        if next.first_seen_at.is_none() {
            let last = next.base.last_confirmed_at.unwrap_or(0.0);
            next.first_seen_at = Some(if last > 0.0 { last } else { now });
            changed = true;
        }
        let refresh = now - next.base.last_confirmed_at.unwrap_or(0.0) >= INGEST_CONFIRM_REFRESH_MS;
        if refresh {
            next.base.location = Some(next.base.location.clone().unwrap_or_else(|| "home".into()));
            next.base.last_confirmed_at = Some(next.base.last_confirmed_at.unwrap_or(0.0).max(now));
            if next.base.provenance == "unknown" {
                next.base.provenance = "self-bred".into();
            }
            changed = true;
        }
        next_eggs[pos] = next;
    }

    let merged_state = if changed {
        let mut s = previous.clone();
        s.eggs = next_eggs;
        s
    } else {
        previous.clone()
    };
    let mut state = auto_list_stock(&merged_state, account_id, &game_account_key);

    for input in eggs {
        if !(input.egg_game_id > 0) {
            continue;
        }
        state = record_birth_from_home_egg(
            &state,
            &HomeEggBirthInput {
                account_id: account_id.to_string(),
                game_account_key: game_account_key.clone(),
                egg_game_id: input.egg_game_id,
                egg: input.egg.clone(),
                now,
            },
            index,
            Some(&HomeEggBirthOptions {
                min_confirm_refresh_ms: Some(INGEST_CONFIRM_REFRESH_MS),
            }),
        );
    }
    if let Some(present) = present_nest_keys {
        state = mark_birth_departed(&state, account_id, uid, present, now);
    }
    let auto = auto_label_eggs(&state, account_id, &game_account_key);
    IngestStockResult {
        state: auto.state,
        written,
        labeled: labeled + auto.labeled,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::egg_patrol::PatrolParent;
    use crate::egg_workflow::EggParentInfo;
    use crate::species::SpeciesBodySize;

    fn parent(id: &str, _nature: &str, body: &str, _voice: &str, db: f64) -> PatrolParent {
        PatrolParent {
            pet_id: id.into(),
            nature_id: Some(1),
            voice_db: Some(db),
            weight_kg: Some(match body {
                "大块头" => 2.862,
                "小不点" => 0.0,
                _ => 1.5,
            }),
            ..Default::default()
        }
    }

    fn patrol_egg(actor: &str, mutation: &str) -> PatrolEgg {
        PatrolEgg {
            actor_id: actor.into(),
            mother: Some(parent("m", "开朗", "大块头", "+100", 100.0)),
            fathers: vec![parent("f", "开朗", "大块头", "婉转声", 96.0)],
            biological_parentage_confirmed: Some(true),
            mutation_name: mutation.into(),
            ..Default::default()
        }
    }

    fn task(uid: &str) -> PatrolTask {
        PatrolTask {
            uid: uid.into(),
            producer_account_id: "acc".into(),
            egg_game_id: 1,
            ..Default::default()
        }
    }

    fn label_index() -> EggLabelIndex {
        let mut body_size_by_game_id = HashMap::new();
        body_size_by_game_id.insert(
            3775,
            SpeciesBodySize {
                small: 1.038,
                big: 2.862,
            },
        );
        let mut nature_name_by_id = HashMap::new();
        nature_name_by_id.insert(1, "开朗".to_string());
        EggLabelIndex {
            body_size_by_game_id,
            nature_name_by_id,
            ..Default::default()
        }
    }

    #[test]
    fn mutation_kind() {
        assert_eq!(mutation_kind_of(None).kind, "ordinary");
        assert_eq!(mutation_kind_of(Some(" 普通 ")).kind, "ordinary");
        let shiny = mutation_kind_of(Some("异色"));
        assert_eq!(shiny.kind, "shiny");
        assert_eq!(shiny.special_category.as_deref(), Some("shiny"));
        let special = mutation_kind_of(Some("炫彩"));
        assert_eq!(special.kind, "special");
    }

    #[test]
    fn patrol_produced_egg_creates_refreshes_and_rebirths() {
        let mut state = EggWorkflowState::default();
        let egg = patrol_egg("e1", "普通");
        let obs = PatrolObservation {
            task: task("100"),
            actor_id: "e1".into(),
            status: "produced".into(),
        };
        let s1 = record_patrol_produced_egg(&state, &task("100"), &obs, &egg, 1000.0, None);
        assert_eq!(s1.eggs.len(), 1);
        assert_eq!(s1.eggs[0].base.id, "[\"uid:100\",\"home\",\"e1\"]");
        assert_eq!(s1.eggs[0].first_seen_at, Some(1000.0));
        assert_eq!(s1.eggs[0].base.location.as_deref(), Some("home"));
        let s2 = record_patrol_produced_egg(&s1, &task("100"), &obs, &egg, 2000.0, None);
        assert_eq!(s2.eggs.len(), 1);
        assert_eq!(s2.eggs[0].first_seen_at, Some(1000.0));
        assert_eq!(s2.eggs[0].base.last_confirmed_at, Some(2000.0));
        let mut marked = s2.eggs.clone();
        marked[0].left_home_at = Some(2000.0);
        state.eggs = marked;
        let s3 = record_patrol_produced_egg(&state, &task("100"), &obs, &egg, 3000.0, None);
        assert_eq!(s3.eggs.len(), 2);
        assert_eq!(s3.eggs[1].base.id, "[\"uid:100\",\"home\",\"e1\",3000]");
        let other = record_patrol_produced_egg(
            &s1,
            &task("100"),
            &PatrolObservation {
                status: "ambiguous".into(),
                ..obs.clone()
            },
            &egg,
            2000.0,
            None,
        );
        assert_eq!(other.eggs[0].base.last_confirmed_at, Some(1000.0));
    }

    #[test]
    fn ingested_home_egg_labels_and_departs() {
        let my_index = label_index();
        let mut egg = patrol_egg("e9", "异色");
        egg.mother.as_mut().unwrap().species_game_id = Some(3775);
        egg.fathers[0].species_game_id = Some(3775);
        let ingest = vec![IngestedHomeEgg {
            egg: egg.clone(),
            egg_game_id: 1,
        }];
        let out = record_ingested_home_eggs(
            &EggWorkflowState::default(),
            "acc",
            "100",
            &ingest,
            1000.0,
            Some(&my_index),
            None,
        );
        assert_eq!(out.written, 1);
        assert_eq!(out.state.eggs.len(), 1);
        let row = &out.state.eggs[0];
        assert_eq!(row.base.nature, "开朗");
        assert_eq!(row.base.body, "大块头");
        assert_eq!(row.base.kind.as_deref(), Some("shiny"));
        assert_eq!(row.base.label_source.as_deref(), Some("system"));
        assert_eq!(row.base.location.as_deref(), Some("home"));
        let births = out.state.birth_log.as_ref().unwrap();
        assert_eq!(births.len(), 1);
        assert!(births[0].taken_at.is_none());
        // 第二轮完整场景没有这颗蛋 → 记录离开 / 取走
        let out2 = record_ingested_home_eggs(
            &out.state,
            "acc",
            "100",
            &[],
            4000.0,
            Some(&my_index),
            Some(&[]),
        );
        assert_eq!(out2.state.eggs[0].left_home_at, None);
        assert!(out2.state.birth_log.as_ref().unwrap()[0].taken_at.is_some());
        let noop = record_ingested_home_eggs(&out.state, "acc", "100", &[], 4000.0, None, None);
        assert_eq!(noop.written, 0);
        assert_eq!(noop.state.eggs.len(), 1);
    }

    #[test]
    fn parents_info_roundtrip() {
        let mut egg = patrol_egg("e1", "普通");
        egg.mother.as_mut().unwrap().species_game_id = Some(3775);
        egg.fathers[0].species_game_id = Some(3775);
        let p = parents_info(&egg, Some(&label_index())).unwrap();
        let m: &EggParentInfo = p.mother.as_ref().unwrap();
        assert_eq!(m.nature, "开朗");
        assert_eq!(m.body, "大块头");
        assert_eq!(m.voice, "+100");
    }
}
