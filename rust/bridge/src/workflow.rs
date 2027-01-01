use roco_domain::{egg_workflow::EggWorkflowState, egg_workflow_apply::apply_egg_action};
use serde_json::{json, Value};

// Persisted EggRecord skips incubator state. Carry it through this runtime ABI.
fn snapshot(state: &EggWorkflowState) -> Value {
    let mut value = json!(state);
    for (index, egg) in state.eggs.iter().enumerate() {
        if let Some(flag) = egg.base.incubating {
            value["eggs"][index]["incubating"] = json!(flag);
        }
    }
    value
}

// A newer client may supply fields this version does not understand (e.g. futureFlag).
// Old TS returned a spread of the previous state, so carry unknown fields through
// the round-trip instead of dropping them or refusing the action.
#[allow(dead_code)]
fn retained(input: &Value, roundtrip: &Value) -> bool {
    match (input, roundtrip) {
        (Value::Object(a), Value::Object(b)) => a
            .iter()
            .all(|(k, v)| b.get(k).is_some_and(|w| retained(v, w))),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(v, w)| retained(v, w))
        }
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        _ => input == roundtrip,
    }
}

fn merge_unknown(target: &mut Value, original: &Value, known: Option<&Value>) {
    match (target, original) {
        (Value::Object(t), Value::Object(o)) => {
            let known_obj = match known {
                Some(Value::Object(k)) => Some(k),
                _ => None,
            };
            for (key, v) in o {
                let known_child = known_obj.and_then(|map| map.get(key));
                match t.get_mut(key) {
                    Some(slot) => merge_unknown(slot, v, known_child),
                    None => {
                        // Only truly unknown fields are carried over. A field known to the
                        // typed model that is absent from the next value was deliberately
                        // removed by the transition (e.g. claimPending / claimerAccountId).
                        if known_child.is_none() {
                            t.insert(key.clone(), v.clone());
                        }
                    }
                }
            }
        }
        // Arrays may be reordered by the domain (e.g. stock-sync moves untouched eggs to the front
        // and appends accepted ones), so align objects by their `id` instead of by position.
        (Value::Array(t), Value::Array(o)) => {
            let known_arr = match known {
                Some(Value::Array(k)) => Some(k),
                _ => None,
            };
            for slot in t.iter_mut() {
                let Some(id) = slot.get("id").and_then(Value::as_str) else {
                    continue;
                };
                if let Some(v) = o
                    .iter()
                    .find(|v| v.get("id").and_then(Value::as_str) == Some(id))
                {
                    let known_item = known_arr.and_then(|list| {
                        list.iter()
                            .find(|v| v.get("id").and_then(Value::as_str) == Some(id))
                    });
                    merge_unknown(slot, v, known_item);
                }
            }
        }
        _ => {}
    }
}

pub fn apply(a: &[Value]) -> Option<Value> {
    let source = a.first()?;
    let mut previous: EggWorkflowState = serde_json::from_value(source.clone()).ok()?;
    for (i, egg) in previous.eggs.iter_mut().enumerate() {
        egg.base.incubating = source["eggs"][i]["incubating"].as_bool();
    }
    match apply_egg_action(
        &previous,
        a.get(1)?.as_str()?,
        a.get(2)?.as_str()?,
        a.get(3)?,
        a.get(4)?.as_f64()?,
    ) {
        Ok(state) => {
            let mut value = snapshot(&state);
            if source.get("gifts").is_none() && state.gifts.is_empty() {
                value.as_object_mut()?.remove("gifts");
            }
            if source.get("chances").is_none() && state.chances.is_empty() {
                value.as_object_mut()?.remove("chances");
            }
            // Callers use reference equality to avoid committing stale or repeated actions.
            let idempotent = matches!(
                a[3]["type"].as_str(),
                Some(
                    "stock-sync"
                        | "stock-backfill"
                        | "label-many"
                        | "accept"
                        | "receive"
                        | "confirm-return"
                        | "gift-claim"
                        | "gift-cancel"
                )
            );
            let before_value = snapshot(&previous);
            merge_unknown(&mut value, source, Some(&before_value));
            // A newly published gift embeds a snapshot of the giver's egg taken before the egg was
            // reserved. The domain serializes the typed workflow fields; carry any unknown fields
            // the previous raw egg had into that snapshot as the old TS spread did.
            if let Some(Value::Array(gifts)) = value.get_mut("gifts") {
                let previous_gifts = source.get("gifts").and_then(Value::as_array);
                let previous_eggs = source.get("eggs").and_then(Value::as_array);
                for gift in gifts.iter_mut() {
                    let (Some(id), Some(egg_id), Some(giver)) = (
                        gift.get("id").and_then(Value::as_str).map(str::to_string),
                        gift.get("eggId")
                            .and_then(Value::as_str)
                            .map(str::to_string),
                        gift.get("giverAccountId")
                            .and_then(Value::as_str)
                            .map(str::to_string),
                    ) else {
                        continue;
                    };
                    let existed = previous_gifts.is_some_and(|list| {
                        list.iter()
                            .any(|g| g.get("id").and_then(Value::as_str) == Some(id.as_str()))
                    });
                    if existed {
                        continue;
                    }
                    if let Some(previous_egg) = previous_eggs.and_then(|list| {
                        list.iter().find(|e| {
                            e.get("id").and_then(Value::as_str) == Some(egg_id.as_str())
                                && e.get("accountId").and_then(Value::as_str)
                                    == Some(giver.as_str())
                        })
                    }) {
                        if let Some(egg) = gift.get_mut("egg") {
                            let known_egg = previous
                                .eggs
                                .iter()
                                .find(|e| e.base.id == egg_id && e.base.account_id == giver)
                                .map(|e| json!(e));
                            merge_unknown(egg, previous_egg, known_egg.as_ref());
                        }
                    }
                }
            }
            if idempotent && state == previous {
                Some(json!({"ok":true,"value":value,"unchanged":true}))
            } else {
                Some(json!({"ok":true,"value":value}))
            }
        }
        Err(error) => Some(json!({"ok":false,"error":error})),
    }
}

pub fn stock(op: &str, a: &[Value]) -> Option<Value> {
    let source = a.first()?;
    if op == "normalizeKnownEggCompat" {
        let change = roco_domain::egg_shiny_compat::is_known_shiny_activity_egg_item(
            source.get("itemConfId"),
        ) && (source["kind"] != "shiny" || source["specialCategory"] != "shiny");
        return Some(
            json!({"patch":if change {json!({"kind":"shiny","specialCategory":"shiny"})} else {Value::Null}}),
        );
    }
    let mut state = EggWorkflowState::default();
    state.eggs = serde_json::from_value(source["eggs"].clone()).ok()?;
    for (i, egg) in state.eggs.iter_mut().enumerate() {
        egg.base.incubating = source["eggs"][i]["incubating"].as_bool();
    }
    state.watermarks = serde_json::from_value(source["watermarks"].clone()).ok()?;
    let typ = if op == "applyStockSyncAction" {
        "stock-sync"
    } else {
        "stock-backfill"
    };
    Some(
        match roco_domain::egg_workflow_apply::apply_stock(
            &state,
            a.get(1)?.as_str()?,
            a.get(2)?,
            typ,
        ) {
            Err(error) => json!({"error":error}),
            Ok(None) => json!({"edits":null}),
            Ok(Some((_, edits))) => json!({"edits":edits}),
        },
    )
}
