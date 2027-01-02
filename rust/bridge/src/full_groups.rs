use roco_domain::{collection_groups as groups, eavon_offline, home_pairs};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

fn read<T: DeserializeOwned>(value: &Value) -> Option<T> {
    serde_json::from_value(value.clone()).ok()
}

/// 旧 TS `${slot.groupId}:${slot.natureId}:${slot.grade}`：缺字段的 `undefined` 与 `null` 要按 JS 字符串化保留。
fn js_template_part(value: Option<&Value>) -> String {
    match value {
        None => "undefined".to_string(),
        Some(Value::Null) => "null".to_string(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(f) = n.as_f64() {
                if f.fract() == 0.0 && f.abs() < 1e21 {
                    format!("{:.0}", f)
                } else {
                    n.to_string()
                }
            } else {
                n.to_string()
            }
        }
        Some(Value::Array(a)) => a.iter().map(|v| js_template_part(Some(v))).collect::<Vec<_>>().join(","),
        Some(Value::Object(_)) => "[object Object]".to_string(),
    }
}

fn js_template_slot_key(slot: &Value) -> String {
    let field = |name: &str| slot.get(name);
    format!(
        "{}:{}:{}",
        js_template_part(field("groupId")),
        js_template_part(field("natureId")),
        js_template_part(field("grade"))
    )
}

pub(crate) fn dispatch(op: &str, args: &[Value]) -> Option<Value> {
    let first = args.first()?;
    Some(match op {
        "isEavonOffline" => json!(eavon_offline::offline_flag(first.as_str())),
        "remoteHomeFromScene" => {
            let scene = args.get(2)?;
            if !scene["capturedAt"].is_number() {
                return Some(json!({"error":"Invalid time value"}));
            }
            match home_pairs::remote_home_from_scene(
                first.as_str()?,
                args.get(1)?.as_str()?,
                &read(scene)?,
                args.get(3)?.as_str()?,
            ) {
                Ok(remote) => home_pairs::remote_home_to_json(&remote),
                Err(error) => json!({"error": error}),
            }
        }
        "motherVoicesForTargetMode" => {
            json!(groups::mother_voices_for_target_mode(first.as_str()?))
        }
        "motherCriteriaIdOf" => {
            let target: groups::MotherTargetConfig = read(first)?;
            json!(groups::mother_criteria_id_of(
                &groups::MotherCriteriaInput {
                    mode: target.mode,
                    bodies: target.bodies,
                    voices: target.voices,
                    require_recommended_natures: target.require_recommended_natures,
                    nature_overrides: target.nature_overrides.as_ref(),
                    catalog_version: target.catalog_version,
                }
            ))
        }
        "natureOverridesSignature" => {
            json!(groups::nature_overrides_signature(read(first).as_ref()))
        }
        "motherTargetLabel" => json!(groups::mother_target_label(&read(first)?)),
        "studSlotSetIdOf" => {
            let target: groups::StudTargetConfig = read(first)?;
            json!(groups::stud_slot_set_id_of(&target.mode, &target.slots))
        }
        "slotKeyOf" => json!(js_template_slot_key(first)),
        "motherTargetKey" => json!(groups::mother_target_key(first.as_str()?)),
        "studTargetKey" => json!(groups::stud_target_key(&read(first)?)),
        "defaultMotherTarget" => json!(groups::default_mother_target(first.as_str()?)),
        "emptyStudTarget" => json!(groups::empty_stud_target(first.as_str()?)),
        "demandLimitPerMember" => json!(groups::demand_limit_per_member(
            first.as_f64().unwrap_or_default()
        )),
        "isDemandGender" => json!(first.as_str().is_some_and(groups::is_demand_gender)),
        "isDemandVoice" => json!(first
            .as_str()
            .is_some_and(|s| groups::DEMAND_VOICES.contains(&s))),
        "isDemandBody" => json!(first
            .as_str()
            .is_some_and(|s| groups::DEMAND_BODIES.contains(&s))),
        "demandKeyOf" => json!(groups::demand_key_of(&read(first)?)),
        "isValidDemandNatures" => json!(groups::is_valid_demand_natures(first)),
        "isCollectionGroupType" => {
            json!(first.as_str().is_some_and(groups::is_collection_group_type))
        }
        "isTargetMode" => json!(first.as_str().is_some_and(groups::is_target_mode)),
        "isTargetGradeForMode" => json!(first.as_str().is_some_and(|v|groups::is_target_grade_for_mode(v,args[1].as_str().unwrap_or_default()))),
        "isTargetGrade" => json!(first.as_str().is_some_and(groups::is_target_grade)),
        "isTargetReady" => json!(groups::is_target_ready(
            first.as_str()?,
            read(args.get(1)?).as_ref()
        )),
        "isValidNatureOverrides" => json!(groups::is_valid_nature_overrides(first)),
        "isValidMotherTarget" => json!(
            first
                .get("natureOverrides")
                .is_none_or(groups::is_valid_nature_overrides)
                && read(first)
                    .as_ref()
                    .is_some_and(groups::is_valid_mother_target)
        ),
        "isValidStudTarget" => json!(read(first)
            .as_ref()
            .is_some_and(groups::is_valid_stud_target)),
        _ => return None,
    })
}
