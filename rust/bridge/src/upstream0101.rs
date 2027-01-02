//! JSON 桥接：上游新增的低耦合纯函数（eggPages / speciesFamily / eggShinyCompat）。

use roco_domain::{egg_labeling, egg_matching, egg_patrol, pokedex};
use roco_domain::{egg_pages, egg_shiny_compat, species_family};
use serde_json::{json, Value};

pub fn run(op: &str, args: &Value) -> Option<Value> {
    let result = match op {
        "mutationTypeOf" => json!(egg_patrol::mutation_type_of(args.get(0))),
        "mutationNameFrom" => json!(egg_patrol::mutation_name_from(
            args[0].as_str(),
            egg_patrol::mutation_type_of(args.get(1))
        )),
        "isShinyMutation" => json!(egg_patrol::is_shiny_mutation(
            args[0].as_str(),
            egg_patrol::mutation_type_of(args.get(1))
        )),
        "isAutoMislabeledActivityEgg" => {
            json!(egg_labeling::is_auto_mislabeled_activity_egg(&args[0]))
        }
        "healAutoLabeledActivityEggs" => egg_labeling::heal_auto_labeled_activity_eggs(&args[0])?,
        "autoLabelIndices" => json!(egg_labeling::auto_label_indices(
            args[0].as_array()?,
            args[1].as_str()?,
            args[2].as_str()?
        )),
        "natureMatches" => json!(pokedex::nature_matches(
            &serde_json::from_value(args[0].clone()).ok()?,
            args[1].as_str()?
        )),
        "createDemand" => match egg_matching::create_from_json(&args[0]) {
            Ok(demand) => json!(demand),
            Err(error) => json!({"error":error}),
        },
        "eggIdentityKey"
        | "emptyEggChanges"
        | "isEmptyEggChanges"
        | "diffEggFields"
        | "buildEggChanges"
        | "applyEggChanges"
        | "encodeEggPageCursor"
        | "decodeEggPageCursor" => egg_pages::run(op, args)?,
        "groupSpeciesFamilies" => species_family::run(op, args)?,
        "isKnownShinyActivityEggItem"
        | "isKnownShinyActivityEggPetConf"
        | "eggIconFallbackItemId"
        | "eggArtCandidates" => egg_shiny_compat::run(op, args)?,
        _ => return None,
    };
    Some(result)
}
