use super::{read, OwnedPet, Species};
use roco_domain::{
    mother_criteria::{is_qualified_mother, MotherCriteria},
    pet_filters as pet, shiny_collection as shiny,
    stud_coverage::CoverageSlot,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{cell::RefCell, collections::HashMap};

// Distinguish a legitimate null (no grade) from an unsupported wire shape.
pub(super) fn run(op: &str, args: &Value) -> Option<Value> {
    let result = || {
        Some(Some(match op {
            "matchesHeightRange" => {
                json!(pet::matches_height_range(read(&args[0])?, read(&args[1])?))
            }
            "heightMetersOf" => json!(pet::height_meters_of(
                read::<Option<_>>(&args[0])?.as_ref(),
                read(&args[1])?
            )),
            "weightKgOf" => json!(pet::weight_kg_of(
                read::<Option<_>>(&args[0])?.as_ref(),
                read(&args[1])?
            )),
            "isSingleMedal" => json!(args[0]
                .as_str()
                .and_then(pet::parse_target_grade)
                .is_some_and(pet::is_single_medal)),
            "gradeLabel" => json!(pet::grade_label(read(&args[0])?, read(&args[1])?)),
            "betterMotherClass" => {
                json!(pet::better_mother_class(read(&args[0])?, read(&args[1])?))
            }
            "classifyGrade" => json!(pet::classify_grade(&read(&args[0])?, read(&args[1])?)),
            "classifyMother" => json!(pet::classify_mother(&read(&args[0])?, read(&args[1])?)),
            "matchesVoiceOption" => json!(pet::matches_voice_option(
                read(&args[0])?,
                args[1].as_str()?
            )),
            "singleMedalsOfPet" => json!(pet::single_medals_of_pet(&read(&args[0])?)),
            "matchesSingleMedal" => {
                json!(pet::matches_single_medal(&read(&args[0])?, read(&args[1])?))
            }
            "matchesTargetGrade" => json!(pet::matches_target_grade(
                &read(&args[0])?,
                read(&args[1])?,
                read(&args[2])?
            )),
            "countTargetMedals" => json!(pet::count_target_medals(
                &read::<Vec<_>>(&args[0])?,
                read(&args[1])?,
                read(&args[2])?
            )),
            "targetBodyOfGrade" => json!(pet::target_body_of_grade(read(&args[0])?)),
            "targetVoiceOfGrade" => json!(pet::target_voice_of_grade(read(&args[0])?)),
            "chainKeyOf" => json!(pet::chain_key_of(
                read::<Option<_>>(&args[0])?.as_ref(),
                read(&args[1])?
            )),
            "isPetGrade" => json!(pet::is_pet_grade(read(&args[0])?)),
            "plannedAchievements" => {
                let groups: Vec<(String, bool)> = read(&args[0])?;
                let plan = read::<Vec<String>>(&args[1])?;
                json!(pet::planned_achievement_indices(
                    groups.iter().map(|(key, quality)| (key.as_str(), *quality)),
                    &plan,
                ))
            }
            "groupMothersByEgg" => json!(pet::group_mothers_by_egg(
                &read::<Vec<_>>(&args[0])?,
                &read(&args[1])?,
                &read::<Vec<_>>(&args[2])?,
                read(&args[3])?,
            )),
            "isLordShinyForm" => json!(pet::is_lord_shiny_form(&read(&args[0])?)),
            "isTrueShinyForm" => json!(pet::is_true_shiny_form(&read(&args[0])?)),
            "isShinyCapableSpecies" => json!(pet::is_shiny_capable_species(&read(&args[0])?)),
            "shinyNatureTypeOf" => {
                json!(shiny::shiny_nature_type_of(args[0].as_str()?).map(|v| v.key))
            }
            "meetsShinyTarget" => json!(shiny::meets_shiny_target(
                &read(&args[0])?,
                read(&args[1])?,
                read(&args[2])?
            )),
            "mainNatureChance" => json!(shiny::main_nature_chance(
                args[0].as_str()?,
                args[1].as_str()?,
                args[2].as_str()?
            )),
            "qualityScore" => json!(shiny::quality_score(&read(&args[0])?)),
            "shinyPlansForView" => {
                let options = read(&args[1])?;
                let mut indices = Vec::new();
                for (i, plan) in args[0].as_array()?.iter().enumerate() {
                    if shiny::shiny_plan_fields_visible(
                        &read(&plan["motherBase"])?,
                        read(&plan["state"])?,
                        &options,
                    ) {
                        indices.push(i);
                    }
                }
                json!(indices)
            }
            "buildShinyTargets" => {
                let species = read::<Vec<Species>>(&args[0])?;
                if args[2].is_null() {
                    let targets = shiny::build_shiny_targets(&species, &[], |_| vec![]);
                    json!({"requests": targets.iter().map(|t| [t.egg_game_id]).collect::<Vec<_>>()})
                } else {
                    let responses = answers(&args[2])?;
                    json!(shiny::build_shiny_targets(
                        &species,
                        &read::<Vec<_>>(&args[1])?,
                        responses
                    ))
                }
            }
            "analyzeShinyMotherLineages"
            | "buildShinyMotherGroups"
            | "computeShinyCollectionProgress" => mothers(op, args)?,
            _ => return Some(None),
        }))
    };
    result().unwrap_or_else(|| Some(json!({"unsupported":true})))
}

fn answers(value: &Value) -> Option<impl Fn(u32) -> Vec<String>> {
    let rows = read::<Option<Vec<Vec<String>>>>(value)?.unwrap_or_default();
    let iter = RefCell::new(rows.into_iter());
    Some(move |_| iter.borrow_mut().next().unwrap_or_default())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MotherInput {
    species: Vec<Species>,
    owned: Vec<OwnedPet>,
    mode: pet::TargetMode,
    #[serde(default)]
    egg_group_names: HashMap<u32, String>,
    #[serde(default)]
    slots: Vec<CoverageSlot>,
    mother_total: Option<usize>,
}

fn mothers(op: &str, args: &Value) -> Option<Value> {
    let first = &args[0];
    let input: MotherInput = read(first)?;
    let compare = crate::supply::host_order(&first["collation"]);
    let value = &first["motherCriteria"];
    let criteria = if value.is_null() {
        None
    } else {
        Some(MotherCriteria {
            voices: read::<Option<_>>(&value["voices"])?.unwrap_or_default(),
            bodies: read::<Option<_>>(&value["bodies"])?.unwrap_or_default(),
            grades: read(&value["grades"])?,
            target_mode: read(&value["targetMode"])?,
            recommended_natures: value["recommendedNatures"].as_bool().unwrap_or(false),
        })
    };
    let progress = op == "computeShinyCollectionProgress";
    let resolve = answers(&args[1])?;
    if args[1].is_null() && criteria.as_ref().is_some_and(|c| c.recommended_natures) {
        // Only request natures for mothers passing the non-callback criteria.
        // Analysis visits lineages in insertion order, progress visits the sorted groups.
        let mut precheck = criteria?;
        precheck.recommended_natures = false;
        let mut analysis = shiny::analyze_shiny_mother_lineages_ordered::<fn(u32) -> Vec<String>>(
            &input.species,
            &input.owned,
            input.mode,
            None,
            None,
            &compare,
        );
        if !progress {
            let by_id: HashMap<_, _> = input.species.iter().map(|s| (s.game_id, s)).collect();
            let order: HashMap<_, _> = analysis
                .lineage_order
                .iter()
                .enumerate()
                .map(|(i, k)| (k, i))
                .collect();
            analysis.groups.sort_by_cached_key(|g| {
                let key = shiny::shiny_lineage_key(by_id.get(&g.form_game_id?).copied())?;
                order.get(&key).copied()
            });
        }
        let requests: Vec<Vec<_>> = analysis
            .groups
            .iter()
            .map(|group| {
                group
                    .member_indexes
                    .iter()
                    .map(|&i| &input.owned[i])
                    .filter(|p| {
                        is_qualified_mother::<fn(u32) -> Vec<String>>(p, &precheck, None, true)
                    })
                    .map(|p| (p.game_id, &p.nature))
                    .collect()
            })
            .collect();
        return Some(json!({"requests": requests}));
    }
    if progress {
        return Some(json!(shiny::compute_shiny_collection_progress_ordered(
            &shiny::ShinyCollectionProgressInput {
                species: &input.species,
                owned: &input.owned,
                mode: input.mode,
                slots: &input.slots,
                egg_group_names: &input.egg_group_names,
                mother_total: input.mother_total,
                mother_criteria: &criteria?,
                natures_of: resolve,
            },
            &compare
        )));
    }
    let analysis = shiny::analyze_shiny_mother_lineages_ordered(
        &input.species,
        &input.owned,
        input.mode,
        criteria.as_ref(),
        Some(resolve),
        &compare,
    );
    if op == "buildShinyMotherGroups" {
        return Some(json!(analysis.groups));
    }
    let qualified: Vec<_> = analysis
        .lineage_order
        .iter()
        .filter(|key| analysis.qualified_lineages.contains(*key))
        .collect();
    Some(json!({"groups":analysis.groups,"qualifiedLineages":qualified}))
}
