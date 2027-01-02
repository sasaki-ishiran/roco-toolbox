//! 手动标注写回动作生成（移植自 `src/shared/eggLabelSync.ts`）。
use crate::egg_workflow::{EggWorkflowState, WorkflowEgg};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelSyncAction {
    pub action: Value,
    pub egg_ids: Vec<String>,
}

const LABEL_FIELDS: [&str; 8] = [
    "nature",
    "body",
    "voice",
    "greenNest",
    "parents",
    "chuanwo",
    "labelSource",
    "confidence",
];

fn json_string(value: &Value) -> String {
    serde_json::to_string(value).unwrap_or_default()
}

/// 对应 TS 的 `JSON.stringify(field)`；`None` 表示 `undefined`（序列化结果为 undefined，不等于字符串）。
fn field_json(egg: &WorkflowEgg, field: &str) -> Option<String> {
    match field {
        "nature" => Some(json_string(&Value::String(egg.base.nature.clone()))),
        "body" => Some(json_string(&Value::String(egg.base.body.clone()))),
        "voice" => Some(json_string(&Value::String(egg.base.voice.clone()))),
        "greenNest" => egg
            .base
            .green_nest
            .map(|b| if b { "true".into() } else { "false".into() }),
        "parents" => egg.base.parents.as_ref().map(json_string),
        "chuanwo" => egg
            .chuanwo
            .map(|b| if b { "true".into() } else { "false".into() }),
        "labelSource" => egg
            .base
            .label_source
            .as_ref()
            .map(|s| json_string(&Value::String(s.clone()))),
        "confidence" => Some(json_string(&Value::String(egg.base.confidence.clone()))),
        _ => None,
    }
}

fn changed_label_fields(before: &WorkflowEgg, after: &WorkflowEgg) -> Vec<String> {
    let mut changed = Vec::new();
    for field in LABEL_FIELDS {
        if field_json(before, field) != field_json(after, field) {
            changed.push(field.to_string());
        }
    }
    changed
}

fn label_action_of(egg: &WorkflowEgg, changed: &[String]) -> Value {
    let mut action = Map::new();
    action.insert("type".into(), json!("label"));
    action.insert("id".into(), json!(egg.base.id));
    action.insert("nature".into(), json!(egg.base.nature));
    action.insert("body".into(), json!(egg.base.body));
    action.insert("voice".into(), json!(egg.base.voice));
    if let Some(green) = egg.base.green_nest {
        action.insert("greenNest".into(), json!(green));
    }
    if let Some(parents) = &egg.base.parents {
        action.insert("parents".into(), parents.clone());
    }
    if egg.chuanwo == Some(true) || changed.iter().any(|f| f == "chuanwo") {
        action.insert("chuanwo".into(), json!(egg.chuanwo == Some(true)));
    }
    Value::Object(action)
}

pub fn label_sync_actions(
    base: &EggWorkflowState,
    next: &EggWorkflowState,
    account_id: &str,
) -> Vec<LabelSyncAction> {
    let mut before_by_id: HashMap<&str, &WorkflowEgg> = HashMap::new();
    for egg in base.eggs.iter().filter(|e| e.base.account_id == account_id) {
        before_by_id.insert(egg.base.id.as_str(), egg);
    }
    let mut changes: Vec<(&WorkflowEgg, Vec<String>)> = Vec::new();
    for egg in next.eggs.iter().filter(|e| e.base.account_id == account_id) {
        let Some(before) = before_by_id.get(egg.base.id.as_str()) else {
            continue;
        };
        let changed = changed_label_fields(before, egg);
        if !changed.is_empty() {
            changes.push((egg, changed));
        }
    }
    if changes.is_empty() {
        return Vec::new();
    }
    let first = changes[0].0;
    let batch_fields: HashSet<&str> = ["nature", "body", "voice", "labelSource", "confidence"]
        .into_iter()
        .collect();
    let batchable = changes.len() > 1
        && changes.iter().all(|(egg, changed)| {
            changed
                .iter()
                .all(|field| batch_fields.contains(field.as_str()))
                && egg.base.egg_game_id == first.base.egg_game_id
                && egg.game_account_key == first.game_account_key
                && egg.base.nature == first.base.nature
                && egg.base.body == first.base.body
                && egg.base.voice == first.base.voice
        });
    if batchable {
        let ids: Vec<Value> = changes.iter().map(|(egg, _)| json!(egg.base.id)).collect();
        let mut action = Map::new();
        action.insert("type".into(), json!("label-many"));
        action.insert("eggGameId".into(), json!(first.base.egg_game_id));
        if !first.game_account_key.is_empty() {
            action.insert("gameAccountKey".into(), json!(first.game_account_key));
        }
        action.insert("nature".into(), json!(first.base.nature));
        action.insert("body".into(), json!(first.base.body));
        action.insert("voice".into(), json!(first.base.voice));
        action.insert("ids".into(), Value::Array(ids));
        return vec![LabelSyncAction {
            action: Value::Object(action),
            egg_ids: changes.iter().map(|(egg, _)| egg.base.id.clone()).collect(),
        }];
    }
    changes
        .iter()
        .map(|(egg, changed)| LabelSyncAction {
            action: label_action_of(egg, changed),
            egg_ids: vec![egg.base.id.clone()],
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::egg_matching::EggRecord;

    fn egg(id: &str, account: &str, game: i64) -> WorkflowEgg {
        WorkflowEgg {
            base: EggRecord {
                id: id.into(),
                account_id: account.into(),
                egg_game_id: game,
                nature: "开朗".into(),
                body: "大块头".into(),
                voice: "婉转声".into(),
                confidence: "manual".into(),
                ..Default::default()
            },
            game_account_key: "uid:1".into(),
            ..Default::default()
        }
    }

    #[test]
    fn merges_batch_same_label_into_label_many() {
        let base = EggWorkflowState {
            eggs: vec![egg("a", "acc", 7), egg("b", "acc", 7), egg("c", "other", 7)],
            ..Default::default()
        };
        let mut next = base.clone();
        next.eggs[0].base.body = "小不点".into();
        next.eggs[1].base.body = "小不点".into();
        next.eggs[1].base.confidence = "manual".into();
        next.eggs[2].base.body = "小不点".into();
        let actions = label_sync_actions(&base, &next, "acc");
        assert_eq!(actions.len(), 1);
        assert_eq!(actions[0].egg_ids, vec!["a".to_string(), "b".to_string()]);
        assert_eq!(
            actions[0].action,
            json!({"type": "label-many", "eggGameId": 7, "gameAccountKey": "uid:1", "nature": "开朗", "body": "小不点", "voice": "婉转声", "ids": ["a", "b"]})
        );
    }

    #[test]
    fn individual_actions_for_parents_or_green_nest() {
        let mut base = EggWorkflowState {
            eggs: vec![egg("a", "acc", 7)],
            ..Default::default()
        };
        base.eggs[0].base.green_nest = Some(false);
        let mut next = base.clone();
        next.eggs[0].base.green_nest = Some(true);
        next.eggs[0].base.parents = Some(json!({"mother": {"id": "m"}}));
        next.eggs[0].chuanwo = Some(false);
        let actions = label_sync_actions(&base, &next, "acc");
        assert_eq!(actions.len(), 1);
        assert_eq!(actions[0].egg_ids, vec!["a".to_string()]);
        assert_eq!(
            actions[0].action,
            json!({"type": "label", "id": "a", "nature": "开朗", "body": "大块头", "voice": "婉转声", "greenNest": true, "parents": {"mother": {"id": "m"}}, "chuanwo": false})
        );
    }

    #[test]
    fn ignores_unrelated_account_and_unchanged() {
        let base = EggWorkflowState {
            eggs: vec![egg("a", "acc", 7), egg("b", "acc", 7)],
            ..Default::default()
        };
        let mut next = base.clone();
        next.eggs[0].base.nature = "固执".into();
        next.eggs[1].base.parents = Some(json!({"mother": {"id": "m"}}));
        let actions = label_sync_actions(&base, &next, "acc");
        assert_eq!(actions.len(), 2);
        assert_eq!(actions[0].action["type"], json!("label"));
        assert_eq!(actions[1].action["type"], json!("label"));
        assert!(actions[1].action.get("greenNest").is_none());
        assert_eq!(label_sync_actions(&base, &base, "acc").len(), 0);
        assert_eq!(label_sync_actions(&base, &next, "nobody").len(), 0);
    }
}
