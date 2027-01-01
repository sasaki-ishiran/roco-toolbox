//! ABI for egg stock, patrol and birth-log operations.
use roco_domain::{
    birth_log as births, egg_label_sync,
    egg_labeling::GameAccountKeys,
    egg_migration,
    egg_parent_info::{self as parents, EggLabelIndex},
    egg_patrol::{PatrolObservation, PatrolTask},
    egg_patrol_stock as patrol, egg_store as store, egg_store_migration,
    egg_workflow::{EggWorkflowState, WorkflowEgg},
};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

fn read<T: DeserializeOwned>(v: &Value) -> Option<T> {
    serde_json::from_value(v.clone()).ok()
}

fn state(v: &Value) -> Option<EggWorkflowState> {
    let mut state: EggWorkflowState = read(v)?;
    for (i, egg) in state.eggs.iter_mut().enumerate() {
        egg.base.incubating = v["eggs"][i]["incubating"].as_bool();
    }
    Some(state)
}

// Keep input-only fields, runtime incubator state and omitted defaults across
// the typed domain boundary. Only changed state branches are serialized.
fn project(source: &Value, before: &EggWorkflowState, next: EggWorkflowState) -> Value {
    // 引用相等语义按可见 JSON 判断：领域层可能重建了结构完全相同的状态，
    // 或只改动了不参与序列化的运行期字段；此时调用方必须拿回原对象。
    let same_visible = json_same(&json!(before), &json!(&next));
    let same_incubating = before
        .eggs
        .iter()
        .zip(next.eggs.iter())
        .all(|(a, b)| a.base.incubating == b.base.incubating);
    if *before == next || (same_visible && same_incubating && before.eggs.len() == next.eggs.len()) {
        return Value::Null; // the caller reuses the original object
    }
    let mut out = source.clone();
    if before.eggs != next.eggs {
        let original: std::collections::HashMap<_, _> = before
            .eggs
            .iter()
            .enumerate()
            .map(|(i, e)| ((&e.base.account_id, &e.base.id), i))
            .collect();
        let rows: Vec<Value> = next
            .eggs
            .iter()
            .map(|egg| {
                let mut row = json!(egg);
                if let Some(flag) = egg.base.incubating {
                    row["incubating"] = json!(flag);
                }
                if let Some(&i) = original.get(&(&egg.base.account_id, &egg.base.id)) {
                    let old = &before.eggs[i];
                    let raw = &source["eggs"][i];
                    if old == egg {
                        return raw.clone();
                    }
                    let previous = json!(old);
                    if let (Some(fields), Some(input)) = (row.as_object_mut(), raw.as_object()) {
                        fields.retain(|k, v| input.contains_key(k) || previous.get(k) != Some(v));
                        for (k, v) in input {
                            if k != "incubating"
                                && previous.get(k).is_none()
                                && !fields.contains_key(k)
                            {
                                fields.insert(k.clone(), v.clone());
                            }
                        }
                    }
                }
                row
            })
            .collect();
        out["eggs"] = Value::Array(rows);
    }
    if before.birth_log != next.birth_log {
        out["birthLog"] = json!(next.birth_log);
    }
    if before.bag_snapshot_stale != next.bag_snapshot_stale {
        if let Some(stale) = next.bag_snapshot_stale {
            out["bagSnapshotStale"] = stale;
        } else if let Some(obj) = out.as_object_mut() {
            obj.remove("bagSnapshotStale");
        }
    }
    out
}

// JS 的 ===/JSON.stringify 语义里 1000 与 1000.0 是同一个数；serde_json::Value 的
// PartialEq 却区分整数与浮点字面量。领域层重建 parents 时会把旧值里的整数写成浮点，
// 可见 JSON 完全一致，不能因此当成发生了改动。
fn json_same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => match (x.as_f64(), y.as_f64()) {
            (Some(l), Some(r)) => l == r,
            _ => x == y,
        },
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(l, r)| json_same(l, r))
        }
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len()
                && x.iter()
                    .all(|(k, v)| y.get(k).is_some_and(|other| json_same(v, other)))
        }
        _ => a == b,
    }
}

fn read_index(v: &Value) -> Option<Option<EggLabelIndex>> {
    if v.is_null() {
        return Some(None);
    }
    Some(Some(EggLabelIndex {
        body_size_by_game_id: read(&v["bodySizeByGameId"])?,
        nature_name_by_id: read(&v["natureNameById"])?,
        height_size_by_game_id: read(&v["heightSizeByGameId"])?,
        species_name_by_game_id: read(&v["speciesNameByGameId"])?,
    }))
}

pub(crate) fn dispatch(op: &str, args: &[Value]) -> Option<Value> {
    let arg = |i: usize| args.get(i).unwrap_or(&Value::Null);
    let v = arg(0);
    let text = |i| arg(i).as_str();
    let index = |i| read_index(arg(i));
    let change = |before: &EggWorkflowState, next| project(v, before, next);
    Some(match op {
        "recordBirthFromHomeEgg" => {
            let prev = state(v)?;
            change(
                &prev,
                births::record_birth_from_home_egg(
                    &prev,
                    &read(arg(1))?,
                    index(2)?.as_ref(),
                    read::<Option<_>>(arg(3))?.as_ref(),
                ),
            )
        }
        "recordBirthFromPatrol" | "recordPatrolProducedEgg" => {
            let prev = state(v)?;
            let task: PatrolTask = read(arg(1))?;
            let observation = PatrolObservation {
                task: task.clone(),
                actor_id: arg(2)["actorId"].as_str().unwrap_or_default().to_owned(),
                status: arg(2)["status"].as_str()?.to_owned(),
            };
            let record = if op == "recordBirthFromPatrol" {
                births::record_birth_from_patrol
            } else {
                patrol::record_patrol_produced_egg
            };
            change(
                &prev,
                record(
                    &prev,
                    &task,
                    &observation,
                    &read(arg(3))?,
                    arg(4).as_f64()?,
                    index(5)?.as_ref(),
                ),
            )
        }
        "markBirthDeparted" | "markDepartedHomeEggs" => {
            let prev = state(v)?;
            let mark = if op == "markBirthDeparted" {
                births::mark_birth_departed
            } else {
                patrol::mark_departed_home_eggs
            };
            change(
                &prev,
                mark(
                    &prev,
                    text(1)?,
                    text(2)?,
                    &read::<Vec<_>>(arg(3))?,
                    arg(4).as_f64()?,
                ),
            )
        }
        "backfillBirthTakenAt" => {
            let prev = state(v)?;
            let (next, filled) = births::backfill_birth_taken_at(
                &prev,
                text(1)?,
                text(2)?,
                &read::<Vec<_>>(arg(3))?,
            );
            json!({"state":change(&prev,next),"filled":filled})
        }
        "deleteBirthRecord" => {
            let prev = state(v)?;
            change(
                &prev,
                births::delete_birth_record(&prev, text(1)?, text(2)?),
            )
        }
        "birthLogOf" => json!(births::birth_log_of(&state(v)?, text(1)?, text(2))),
        "labelSyncActions" => json!(egg_label_sync::label_sync_actions(
            &state(v)?,
            &state(arg(1))?,
            text(2)?
        )),
        "migrateEggDemands" => match egg_migration::migrate_egg_demands(
            &read::<Vec<_>>(v)?,
            &read::<Vec<_>>(arg(1))?,
            &read::<Vec<_>>(arg(2))?,
        ) {
            Ok(next) => json!(next),
            Err(error) => json!({"error":error}),
        },
        "parentsInfo" => json!(parents::parents_info(&read(v)?, index(1)?.as_ref())),
        "mergeParentsInfo" => parents::merge_parents_json(
            (!v.is_null()).then_some(v),
            (!arg(1).is_null()).then_some(arg(1)),
        ),
        "isGreenNestEgg" => json!(parents::is_green_nest_egg(
            &read(v)?,
            read::<Option<_>>(arg(1))?.as_ref()
        )),
        "inferEggLabels" => json!(parents::infer_egg_labels(&read(v)?, &index(1)??)),
        "mutationKindOf" => json!(patrol::mutation_kind_of(text(0))),
        "recordIngestedHomeEggs" => {
            let prev = state(v)?;
            let r = patrol::record_ingested_home_eggs(
                &prev,
                text(1)?,
                text(2)?,
                &read::<Vec<_>>(arg(3))?,
                arg(4).as_f64()?,
                index(5)?.as_ref(),
                read::<Option<Vec<String>>>(arg(6))?.as_deref(),
            );
            json!({"state":change(&prev,r.state),"written":r.written,"labeled":r.labeled})
        }
        "applyBagSnapshot" => {
            let prev = state(v)?;
            let r = store::apply_bag_snapshot(&prev, text(1)?, &read(arg(2))?);
            json!({"state":change(&prev,r.state),"replaced":r.replaced,"stale":r.stale,"count":r.count})
        }
        "applyCaptureSnapshot" => {
            let prev = state(v)?;
            let r = store::apply_capture_snapshot(&prev, text(1)?, &read(arg(2))?);
            json!({"state":change(&prev,r.state),"replaced":r.replaced,"stale":r.stale,"count":r.count,"backfilled":r.backfilled,"autoLabeled":r.auto_labeled,"pending":r.pending})
        }
        "listBlockedReason" => {
            let mut egg: WorkflowEgg = read(v)?;
            egg.base.incubating = v["incubating"].as_bool();
            json!(store::list_blocked_reason(&egg))
        }
        "batchListEggs" => {
            let prev = state(v)?;
            let keys = match text(2) {
                Some(key) => GameAccountKeys::Single(key.to_owned()),
                None => GameAccountKeys::Multiple(read(arg(2))?),
            };
            let r = store::batch_list_eggs(&prev, text(1)?, &keys);
            json!({"state":change(&prev,r.state),"listed":r.listed,"skipped":r.skipped})
        }
        "migrateEggStore" => {
            let prev = state(v)?;
            let r = egg_store_migration::migrate_egg_store(&prev);
            let mut st = change(&prev, r.state);
            if st.is_null() {
                st = v.clone();
            }
            // 迁移把所有留下的蛋显式写成 listed=false（即使原行没有该键、值也与默认一致）。
            if let Some(rows) = st.get_mut("eggs").and_then(Value::as_array_mut) {
                for row in rows {
                    if let Some(obj) = row.as_object_mut() {
                        obj.insert("listed".into(), Value::Bool(false));
                    }
                }
            }
            json!({"state":st,"kept":r.kept,"movedToLog":r.moved_to_log,"dropped":r.dropped,"listedCleared":r.listed_cleared})
        }
        _ => return None,
    })
}
