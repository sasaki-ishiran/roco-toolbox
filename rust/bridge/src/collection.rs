use roco_domain::{
    demand_stats,
    pet_filters::{self, OwnedPet, TagIndex, TargetMode},
    species::Species,
    stud_coverage::{self, CoverageSlot},
    stud_priority,
};
use serde_json::{from_value, json, Value};
use std::collections::HashMap;

pub fn run(op: &str, args: Value) -> Option<Value> {
    Some(match op {
        "computeStudCoverage" | "computeStudCoverageByAccount" => {
            let (slots, species, owned, mode): (
                Vec<CoverageSlot>,
                Vec<Species>,
                Vec<OwnedPet>,
                TargetMode,
            ) = from_value(args).ok()?;
            let index = stud_coverage::build_coverage_index(&species);
            if op == "computeStudCoverage" {
                json!(stud_coverage::indexed_coverage(
                    &slots,
                    &index,
                    &owned,
                    mode,
                    0..owned.len()
                ))
            } else {
                let rows = stud_coverage::account_indices(&owned)
                    .into_iter()
                    .map(|(name, indices)| {
                        (
                            name,
                            stud_coverage::indexed_coverage(
                                &slots,
                                &index,
                                &owned,
                                mode,
                                indices.into_iter(),
                            ),
                        )
                    })
                    .collect::<Vec<_>>();
                json!(rows)
            }
        }
        "buildPriorityStuds" => {
            let (species, groups): (Vec<Species>, HashMap<i32, String>) = from_value(args).ok()?;
            json!(stud_priority::build_priority_studs(&species, &groups))
        }
        "completedDemandCounts" => {
            let (items,): (Vec<demand_stats::DemandStatItem>,) = from_value(args).ok()?;
            json!(demand_stats::completed_demand_counts(&items))
        }
        "buildTagIndex" => {
            let (owned, species, groups): (
                Vec<OwnedPet>,
                HashMap<u32, Species>,
                HashMap<i32, String>,
            ) = from_value(args).ok()?;
            json!(pet_filters::build_tag_index(&owned, &species, &groups))
        }
        "filterByTags" => {
            let (index, selected): (TagIndex, Vec<String>) = from_value(args).ok()?;
            json!(pet_filters::filter_by_tags(&index, &selected))
        }
        "computeFacetCounts" => {
            let (index, selected, within, kind): (
                TagIndex,
                Vec<String>,
                Option<Vec<usize>>,
                Option<String>,
            ) = from_value(args).ok()?;
            json!(pet_filters::compute_facet_counts(
                &index,
                &selected,
                within.as_deref(),
                kind.as_deref()
            ))
        }
        "buildChainSearchIndex" | "buildEggSearchIndex" => {
            let (species,): (Vec<Species>,) = from_value(args).ok()?;
            let chain = op == "buildChainSearchIndex";
            let mut lookup = if chain {
                pet_filters::build_chain_search_index(&species)
            } else {
                pet_filters::build_egg_search_index(&species)
            };
            // A sorted Rust map must not reorder a JavaScript Map with numeric keys.
            let pairs: Vec<_> = species
                .iter()
                .filter_map(|s| {
                    let key = if chain {
                        pet_filters::chain_key_of(Some(s), s.game_id)
                    } else {
                        format!("egg:{}", s.egg_game_id?)
                    };
                    lookup.remove(&key).map(|value| (key, value))
                })
                .collect();
            json!(pairs)
        }
        _ => return None,
    })
}
