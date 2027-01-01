use super::{read, OwnedPet, Species};
use roco_domain::{geometry, stud_coverage as coverage, stud_matrix as matrix};
use serde_json::{json, Value};

pub(super) fn run(op: &str, args: &Value) -> Option<Value> {
    let result = || {
        Some(Some(match op {
            "centerDistance" | "nestsConnect" | "nestsOverlap" => {
                let a: [f64; 2] = read(&args[0])?;
                let b: [f64; 2] = read(&args[1])?;
                match op {
                    "centerDistance" => json!(geometry::position_distance(a, b)),
                    "nestsConnect" => {
                        json!(geometry::position_distance(a, b) <= geometry::PAIR_RANGE as f64)
                    }
                    _ => json!((0..2).all(|i| (a[i] - b[i]).abs() < geometry::NEST_SIZE as f64)),
                }
            }
            "isGroupPassed" => json!(coverage::group_counts_passed(
                read(&args[0])?,
                read(&args[1])?
            )),
            "ownerAccountFor" => {
                let pets = read::<Vec<OwnedPet>>(&args[0])?;
                json!(coverage::owner_for_nature(pets.iter(), args[1].as_str()?))
            }
            "cellStateFor" => {
                let pets = read::<Vec<OwnedPet>>(&args[0])?;
                let answers: Option<Vec<bool>> = read(&args[2])?;
                let mut requests = Vec::new();
                // Probe with all-false answers. This visits each eligible mother
                // once unless a male already covers the slot, as in Array.filter.
                let state =
                    coverage::cell_state_for_nature(pets.iter(), args[1].as_str()?, |i, _| {
                        if let Some(flags) = &answers {
                            return flags.get(i).copied().unwrap_or(false);
                        }
                        requests.push(i);
                        false
                    });
                if requests.is_empty() {
                    json!(state)
                } else {
                    json!(requests)
                }
            }
            "matchedPetsOfCell" => json!(coverage::matched_indices_of_cell(
                &read::<Vec<_>>(&args[0])?,
                &read(&args[1])?,
                read(&args[2])?,
                read(&args[3])?,
                read(&args[4])?,
            )),
            "buildCoverageIndex" => {
                let species = read::<Vec<Species>>(&args[0])?;
                let index = coverage::build_coverage_index(&species);
                let groups: Vec<_> = species
                    .iter()
                    .map(|s| (s.game_id, index.groups_of(s.game_id)))
                    .collect();
                let capable =
                    coverage::male_capable_ids(species.iter().map(|s| (s.game_id, s.male_capable)));
                json!({"groups":groups,"capable":capable})
            }
            "studMatrixPickKey" => json!(matrix::stud_matrix_pick_key(
                read(&args[0])?,
                read(&args[1])?,
                read(&args[2])?,
                args[3].as_str()?
            )),
            "studMatrixPetKey" => json!(matrix::stud_matrix_pet_key(
                &read(&args[0])?,
                read(&args[1])?
            )),
            "representativeOf" => {
                let keys: Vec<String> = read(&args[0])?;
                json!(matrix::representative_index(
                    keys.iter().map(String::as_str),
                    args[1].as_str()
                ))
            }
            _ => return Some(None),
        }))
    };
    result().unwrap_or_else(|| Some(json!({"unsupported":true})))
}
