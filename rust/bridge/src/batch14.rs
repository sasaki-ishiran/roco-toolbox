use roco_domain::{
    backup, demand_criteria, geometry, mother_criteria, mother_nest, mother_resource,
    parse_backup::ParsedAccountSnapshot, pet_filters::OwnedPet, pokedex, species::Species,
    stud_coverage, stud_priority, stud_resource,
};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

fn read<T: DeserializeOwned>(value: &Value) -> Option<T> {
    serde_json::from_value(value.clone()).ok()
}

// The JS host retains all source objects. Pass only identity fields and presence
// markers across the bridge so a merge never loses unknown or binary data.
fn patches(current: &Value, previous: &Value) -> Option<Value> {
    let pets: Vec<OwnedPet> = read(current)?;
    let old: Vec<OwnedPet> = read(previous)?;
    let mut changes = Vec::new();
    for (i, j) in backup::unique_pet_matches(&pets, &old) {
        let bonuses = current[i]["bonusCount"].as_u64().unwrap_or(0) == 0
            && (previous[j]["bonusCount"].is_number() || current[i]["bonusCount"].is_number());
        let raw = current[i]["hasRaw"] != true && previous[j]["hasRaw"] == true;
        if bonuses || raw {
            changes.push((i, j, bonuses, raw));
        }
    }
    changes.sort_by_key(|change| change.0);
    Some(json!(changes))
}

fn resource(v: &Value, mother: bool) -> Option<Value> {
    let snapshots: Vec<ParsedAccountSnapshot> = read(&v["snapshots"])?;
    let species: Vec<Species> = read(&v["species"])?;
    let keys: Vec<String> = read(&v["selectedAccountKeys"])?;
    let catalog = v["catalogVersion"].as_str()?;
    if mother {
        let input = mother_resource::BuildMotherResourceInput {
            snapshots: &snapshots,
            species: &species,
            selected_account_keys: &keys,
            catalog_version: catalog,
            mode: read(&v["mode"])?,
        };
        return Some(match mother_resource::build_mother_resource(&input) {
            Ok(draft) => json!(draft),
            Err(e) => json!({"error":e.message,"code":e.code}),
        });
    }
    if v["target"]["kind"] != "stud" || v["target"]["slots"].as_array()?.is_empty() {
        return Some(json!({"error":"本组目标还没确认","code":"TARGET_NOT_READY"}));
    }
    let target = read(&v["target"])?;
    let input = stud_resource::BuildStudResourceInput {
        snapshots: &snapshots,
        species: &species,
        selected_account_keys: &keys,
        catalog_version: catalog,
        target: &target,
        target_revision: v["targetRevision"].as_i64()?,
    };
    Some(match stud_resource::build_stud_resource(&input) {
        Ok(draft) => json!(draft),
        Err(e) => json!({"error":e.message,"code":e.code}),
    })
}

pub fn run(op: &str, args: &Value) -> Option<Value> {
    let first = &args[0];
    let second = &args[1];
    let result = || {
        Some(Some(match op {
            "petIdentityOf" => json!(backup::pet_identity_of(&read(first)?)),
            "buildBackup" => {
                let plan: Option<Vec<String>> = read(&first["motherPlan"])?;
                json!(backup::build_backup(
                    vec![],
                    first["exportedAt"].as_str()?,
                    first["catalogVersion"].as_str()?,
                    read(&first["targetMode"])?,
                    plan.as_deref()
                ))
            }
            "mergePetBonusFields" => patches(first, second)?,
            "mergeImportedSnapshot" => {
                if second.is_null() {
                    json!({})
                } else {
                    json!({"previousHome":first["hasHome"] != true && second["hasHome"]==true,
            "patches":patches(&first["pets"], &second["pets"])?})
                }
            }
            "mergeSnapshots" => {
                let mut rows: Vec<backup::SnapshotMetadata> = read(first)?;
                let split = rows.len();
                rows.extend(read::<Vec<backup::SnapshotMetadata>>(second)?);
                json!(backup::snapshot_merge_plan(
                    &rows,
                    split,
                    args[2].as_bool()?
                ))
            }
            "buildMotherResource" | "buildStudResource" => {
                resource(first, op == "buildMotherResource")?
            }
            "checkLayout" => json!(geometry::check_layout(
                &read::<Vec<_>>(first)?,
                &read::<Vec<_>>(second)?
            )),
            "motherVoicesForMode" => json!(mother_criteria::mother_voices_for_mode(read(first)?)),
            "effectiveMotherVoices" => json!(mother_criteria::effective_mother_voices(
                &read::<Vec<_>>(first)?,
                read(second)?
            )),
            "recommendedNatureChance" => json!(mother_nest::recommended_nature_chance(
                first.as_str()?,
                second.as_str()?,
                &read::<Vec<_>>(&args[2])?
            )),
            "matchesParentGrade" => json!(demand_criteria::matches_parent_grade(
                &read(first)?,
                &read(second)?
            )),
            "isStudCoverageComplete" => json!(stud_coverage::coverage_states_complete(
                read::<Vec<_>>(first)?.into_iter()
            )),
            "priorityStudIds" => json!(stud_priority::PRIORITY_STUD_IDS),
            "sanitizeDualSelection" => {
                let values: Vec<String> = read(first)?;
                let kept = pokedex::sanitize_dual_selection(
                    &values,
                    &read(second)?,
                    &read::<Vec<_>>(&args[2])?,
                );
                let mut source = values.iter().enumerate();
                let indices: Vec<_> = kept
                    .into_iter()
                    .filter_map(|key| source.find(|(_, value)| **value == key).map(|(i, _)| i))
                    .collect();
                json!(indices)
            }
            _ => return Some(None),
        }))
    };
    result().unwrap_or_else(|| Some(json!({"unsupported":true})))
}
