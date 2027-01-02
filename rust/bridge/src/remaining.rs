use roco_domain::{
    collection_binding, egg_labeling, egg_patrol, egg_task_actions,
    egg_workflow::{EggWorkflowState, WorkflowEgg, WorkflowTrade},
    mother_groups,
};
use roco_domain::{
    home_remote, import_diff, mother_resource, mother_sharing, parse_backup, stud_resource,
};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

fn read<T: DeserializeOwned>(value: &Value) -> Option<T> {
    serde_json::from_value(value.clone()).ok()
}

// Only the presence of a line matters. Never deserialize a full trade snapshot.
fn task(t: &Value) -> WorkflowTrade {
    let id = |key: &str| {
        t[key]
            .as_str()
            .filter(|id| !id.is_empty())
            .map(str::to_owned)
    };
    WorkflowTrade {
        supplier_account_id: id("supplierAccountId").unwrap_or_default(),
        demander_account_id: id("demanderAccountId").unwrap_or_default(),
        initiator_account_id: id("initiatorAccountId"),
        status: id("status").unwrap_or_default(),
        placed: t["placed"].as_bool().unwrap_or_default(),
        legacy: t["legacy"].as_bool(),
        line: t["line"]
            .as_bool()
            .filter(|b| *b)
            .map(|_| Default::default()),
        return_line: t["returnLine"]
            .as_bool()
            .filter(|b| *b)
            .map(|_| Default::default()),
        return_placed: t["returnPlaced"].as_bool(),
        give_egg_id: id("giveEggId"),
        return_egg_id: id("returnEggId"),
        ..Default::default()
    }
}

fn label_egg(v: &Value) -> Option<WorkflowEgg> {
    let mut egg: WorkflowEgg = read(v)?;
    egg.base.incubating = v["incubating"].as_bool();
    Some(egg)
}

pub fn run(op: &str, args: &Value) -> Option<Value> {
    let v = &args[0];
    let result = || {
        Some(Some(match op {
            "buildCanBreedMale" => {
                #[derive(serde::Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Entry {
                    game_id: u32,
                    male_capable: Option<bool>,
                }
                let species: Vec<Entry> = read(&v["species"])?;
                json!(roco_domain::stud_coverage::male_capable_ids(
                    species.into_iter().map(|e| (e.game_id, e.male_capable))
                ))
            }
            "bindingStateOf" => json!(collection_binding::binding_state_of(
                v["selected"].as_bool()?,
                v["published"].as_bool()?
            )),
            "unbindConfirmText" => {
                json!(collection_binding::unbind_confirm_text(&read::<Vec<_>>(v)?))
            }
            "canonicalEggGameIds" => {
                json!(mother_groups::canonical_egg_game_ids(&read::<Vec<_>>(v)?))
            }
            "canonicalProductionLines" => json!(mother_groups::canonical_production_lines(
                &read::<Vec<_>>(v)?
            )),
            "eggTaskReady" => json!(egg_task_actions::egg_task_ready(&task(v))),
            "eggTaskNeedsPlacement" => json!(egg_task_actions::egg_task_needs_placement(
                &task(v),
                args[1].as_str()?
            )),
            "eggTaskActionable" => json!(egg_task_actions::egg_task_actionable(
                &task(v),
                args[1].as_str()?
            )),
            "patrolWindowOpen" => json!(egg_patrol::patrol_window_open(v.as_f64()?)),
            "parsePatrolScene" => match egg_patrol::parse_patrol_scene(v, args[1].as_f64()?) {
                Ok(scene) => json!(scene),
                Err(error) => json!({"error": error}),
            },
            "isEggFullyAnnotated" => json!(egg_labeling::is_egg_fully_annotated(&label_egg(v)?)),
            "isEggLabelable" => json!(egg_labeling::is_egg_labelable(&label_egg(v)?)),
            "needsNoPendingLabel" => json!(egg_labeling::needs_no_pending_label(&label_egg(v)?)),
            "pendingLabelEggIds" | "batchLabelScope" => {
                let state = EggWorkflowState {
                    eggs: v
                        .as_array()?
                        .iter()
                        .map(label_egg)
                        .collect::<Option<Vec<_>>>()?,
                    ..Default::default()
                };
                let account = args[1].as_str()?;
                if op == "pendingLabelEggIds" {
                    json!(egg_labeling::pending_label_egg_ids(
                        &state,
                        account,
                        args[2].as_str()?
                    ))
                } else {
                    let keys = egg_labeling::GameAccountKeys::Multiple(read(&args[2])?);
                    json!(egg_labeling::batch_label_scope(
                        &state,
                        account,
                        &keys,
                        args[3].as_i64()?
                    ))
                }
            }
            "computeAddedPets" if args[2] == "captureIds" => {
                use serde::Deserialize;
                let before = Vec::deserialize(v).ok()?;
                let after = Vec::deserialize(&args[1]).ok()?;
                json!(import_diff::added_capture_indices(&before, &after))
            }
            "computeAddedPets" => json!(import_diff::added_pet_indices(
                &read::<Vec<_>>(v)?,
                &read::<Vec<_>>(&args[1])?
            )),
            "diffMotherResources" => json!(mother_resource::diff_mother_resources(
                &read(v)?,
                &read(&args[1])?
            )),
            "diffStudResources" => json!(stud_resource::diff_coverage_keys(
                &read::<Vec<_>>(v)?,
                &read::<Vec<_>>(&args[1])?,
                args[2].as_bool()?
            )),
            "isMotherResourceComparable" => json!(mother_sharing::is_mother_resource_comparable(
                read::<Option<_>>(v)?.as_ref(),
                args[1].as_str()?,
                args[2].as_str()?
            )),
            "buildMotherCoverage" => json!(mother_sharing::build_mother_coverage_ordered(
                &mother_sharing::BuildMotherCoverageInput {
                    species: &read::<Vec<_>>(v)?,
                    members: &read::<Vec<_>>(&args[1])?,
                    catalog_version: args[2].as_str()?,
                    criteria_id: args[3].as_str(),
                },
                &crate::supply::host_order(&args[4]["names"]),
                &crate::supply::host_order(&args[4]["keys"]),
            )),
            "selectMotherSharingViews" => json!(mother_sharing::select_mother_sharing_views(
                &read::<Vec<_>>(v)?,
                args[1].as_str()?,
                &read::<Vec<_>>(&args[2])?
            )),
            "sanitizeRawFields" => json!({"value":parse_backup::sanitize_raw_fields(Some(v))}),
            "parseBackup" => {
                let catalog = match args.get(2) {
                    Some(entries) => read::<Vec<roco_domain::species::Species>>(entries)?,
                    None => Vec::new(),
                };
                match parse_backup::parse_backup(v, args[1].as_str()?, &catalog) {
                    Ok(snapshot) => {
                        let mut value = json!(snapshot);
                        // JS keeps numeric identifiers and positions even outside Rust's integer ranges.
                        let items = v["collections"]["petBackpack"]["items"].as_array()?;
                        let named = items.iter().filter(|item| {
                            item["name"].as_str().is_some_and(|name| !name.is_empty())
                        });
                        for (item, pet) in named.zip(value["pets"].as_array_mut()?) {
                            for (source, target) in [
                                ("speciesPetId", "gameId"),
                                ("boxNumber", "boxNumber"),
                                ("slotOrder", "slotOrder"),
                            ] {
                                if item[source].is_number() {
                                    pet[target] = item[source].clone();
                                }
                            }
                        }
                        json!({"value":value})
                    }
                    Err(error) => json!({"error":error}),
                }
            }
            "parseHomeSnapshot" => json!({"value":parse_backup::parse_home_snapshot(Some(v))}),
            "buildRemoteHome" => {
                let local: Option<parse_backup::ParsedAccountSnapshot> = read(&args[1])?;
                let built = home_remote::build_remote_home(
                    &read(v)?,
                    local.as_ref(),
                    &read::<Vec<_>>(&args[2])?,
                    &read(&args[3])?,
                );
                let count = local.map(|s| s.pets.len()).unwrap_or(0);
                json!({"home": built.home, "pets": &built.pets[count..]})
            }
            "mergeRemoteHomePairs" => json!(home_remote::remote_updates(
                read(v)?,
                &read::<Vec<_>>(&args[1])?
            )),
            _ => return Some(None),
        }))
    };
    result().unwrap_or(Some(Value::Null))
}
