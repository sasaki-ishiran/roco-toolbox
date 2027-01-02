use roco_domain::{
    pet_filters::{OwnedPet, TargetMode},
    recommended_natures as nature,
    species::Species,
    stud_coverage::StudCoverageResult,
    suggestions, swap_plan,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
mod pet_rules;
mod coverage_rules;

#[cfg(test)]
mod coverage_rule_tests {
    use super::*;

    #[test]
    fn callback_request_order_and_covered_short_circuit() {
        let pets = json!([
            {"gender":"母","nature":"甲"},
            {"gender":"公","nature":"乙"},
            {"gender":"母","nature":"甲"}
        ]);
        assert_eq!(run("cellStateFor", &json!([pets,"甲"])), Some(json!([0,2])));
        assert_eq!(run("cellStateFor", &json!([pets,"乙"])), Some(json!("covered")));
        assert_eq!(run("cellStateFor", &json!([pets,"甲",[true,false,false]])), Some(json!("breedable")));
    }

    #[test]
    fn fractional_distance_and_candidate_identity() {
        assert_eq!(run("centerDistance", &json!([[0.5,1],[3.5,5]])), Some(json!(5.0)));
        assert_eq!(run("representativeOf", &json!([["a","b","b"],"b"])), Some(json!(1)));
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SwapInput {
    species: Vec<Species>,
    coverage: StudCoverageResult,
    owned: Vec<OwnedPet>,
    mode: TargetMode,
    owned_egg_game_ids: HashSet<u32>,
    male_capable_game_ids: HashSet<u32>,
    egg_group_names: HashMap<u32, String>,
    chain_top_natures: HashMap<u32, Vec<String>>,
}

fn read<T: serde::de::DeserializeOwned>(v: &Value) -> Option<T> {
    T::deserialize(v).ok()
}

#[cfg(test)]
mod pet_rule_tests {
    use super::*;

    #[test]
    fn grade_and_view_indices() {
        assert_eq!(run("classifyGrade", &json!([{"voiceDb":100,"heightPercent":100},"perfect"])), Some(json!("大婉")));
        let plans = json!([
            [{"motherBase":{"hasShiny":false},"state":"done"}, {"motherBase":{},"state":"double"}],
            {"focus":"mothers"}
        ]);
        assert_eq!(run("shinyPlansForView", &plans), Some(json!([1])));
    }

    #[test]
    fn shiny_targets_request_natures_per_form() {
        let species = json!([
            {"gameId":1,"eggGameId":1,"eggGroups":[2],"key":"a"},
            {"gameId":2,"eggGameId":1,"eggGroups":[2],"key":"b"}
        ]);
        assert_eq!(run("buildShinyTargets", &json!([species,[]])), Some(json!({"requests":[[1],[1]]})));
    }
}

pub fn run(op: &str, args: &Value) -> Option<Value> {
    match op {
        "fallbackNature"
        | "recommendedNaturesForSpecies"
        | "swappableNaturesForSpecies"
        | "defaultEggNatures"
        | "eggNatures"
        | "computeStudRecommendations"
        | "emptyRecommendationsNote"
        | "studEmptyNote"
        | "findUncataloguedCount"
        | "rankSwapWishes" => Some(recommend(op, args).unwrap_or(Value::Null)),
        "ownedCountsByEntry" | "ownedPetsForEntry" | "ownedPetsForEvolutionChain"
      | "filterPokedexCandidates" | "filterPokedex" | "sortPokedex" | "formatGenderRatio"
      | "isTrueShinyPet" | "shinyLineageKey" | "shinyLineageOfPet"
      | "evaluateShinyPair" | "nextShinyGeneration" | "shinyMalesByEggGroup"
      =>Some(catalog(op,args).unwrap_or_else(|| json!({"unsupported":true}))),
      _ => pet_rules::run(op, args).or_else(|| coverage_rules::run(op, args)),
    }
}

fn recommend(op: &str, args: &Value) -> Option<Value> {
    let a = args.as_array()?;
    let first = a.first()?;
    Some(match op {
        "fallbackNature" => json!(nature::fallback_nature(&read(first)?)),
        "recommendedNaturesForSpecies" | "swappableNaturesForSpecies" => {
            let entry: Option<Species> = read(first)?;
            if op == "swappableNaturesForSpecies" {
                json!(nature::swappable_natures_for_species(
                    entry.as_ref(),
                    Some(&read(a.get(1)?)?)
                ))
            } else {
                json!(nature::recommended_natures_for_species(entry.as_ref()))
            }
        }
        "defaultEggNatures" | "eggNatures" => {
            let entries: Vec<Species> = read(first)?;
            let id = read(a.get(1)?)?;
            if op == "defaultEggNatures" {
                json!(nature::default_egg_natures(&entries, id))
            } else {
                json!(nature::egg_natures(&entries, id, Some(&read(a.get(2)?)?)))
            }
        }
        "computeStudRecommendations" => {
            let wishes: Vec<swap_plan::SwapWish> = read(first)?;
            json!(suggestions::compute_stud_recommendations(&wishes))
        }
        "emptyRecommendationsNote" => json!(suggestions::empty_recommendations_note(&read(first)?)),
        "studEmptyNote" => json!(suggestions::stud_empty_note(
            first.get("hasData")?.as_bool()?,
            &read(first.get("stud")?)?
        )),
        "findUncataloguedCount" => {
            let ids: Vec<u32> = read(first)?;
            json!(suggestions::find_uncatalogued_count(
                &ids,
                &read(a.get(1)?)?
            ))
        }
        "rankSwapWishes" => {
            let input: SwapInput = read(first)?;
            json!(swap_plan::rank_swap_wishes(
                &swap_plan::RankSwapWishesInput {
                    species: &input.species,
                    coverage: &input.coverage,
                    owned: &input.owned,
                    mode: input.mode,
                    owned_egg_game_ids: &input.owned_egg_game_ids,
                    male_capable_game_ids: &input.male_capable_game_ids,
                    egg_group_names: &input.egg_group_names,
                    chain_top_natures: Some(&input.chain_top_natures),
                }
            ))
        }
        _ => return None,
    })
}

fn catalog(op:&str,args:&Value)->Option<Value>{
    use roco_domain::{pokedex::{self as dex,PokedexEntry},shiny_collection as shiny,pet_filters};
    let a=args.as_array()?;
    let first=a.first()?;
    Some(match op {
      "ownedCountsByEntry"=>{
        let entries:Vec<PokedexEntry>=read(first)?;
        let pets:Vec<OwnedPet>=read(a.get(1)?)?;
        json!(dex::ordered_owned_counts(&entries,&pets))
      }
      "ownedPetsForEntry" | "ownedPetsForEvolutionChain"=>{
        let entry:PokedexEntry=read(first)?;
        let pets:Vec<OwnedPet>=read(a.get(1)?)?;
        let selected=if op=="ownedPetsForEntry"{dex::owned_pets_for_entry(&entry,&pets)}
        else{
            let entries:Vec<PokedexEntry>=read(a.get(2)?)?;
            dex::owned_pets_for_evolution_chain(&entry,&pets,&entries)
        };
        let mut iter=selected.into_iter().peekable();
        let indices:Vec<usize>=pets.iter().enumerate().filter_map(|(index,pet)|{
          iter.next_if(|candidate|std::ptr::eq(pet,*candidate)).map(|_|index)
        }).collect();
        json!(indices)
      }
      "filterPokedexCandidates"|"filterPokedex"|"sortPokedex"=>{
        let entries:Vec<PokedexEntry>=read(first)?;
        if op=="sortPokedex"{
           let selected=dex::sort_pokedex(&entries,a.get(1)?.as_str()?,read(a.get(2)?)?);
           return Some(json!(selected.into_iter().map(|entry|entry.game_id).collect::<Vec<_>>()));
        }
        let filters:dex::PokedexFilters=read(a.get(1)?)?;
        if op=="filterPokedexCandidates"{
           let mut pre=filters.clone();
           pre.owned=dex::PokedexOwnedFilter::All;
           pre.stage=None;
           pre.nature=None;
           pre.shiny_only=false;
           return Some(json!(dex::filter_pokedex_indices(&entries,&pre,|_|0)));
        }
        let counts:Vec<i64>=read(a.get(2)?)?;
        let mut iter=counts.into_iter();
        json!(dex::filter_pokedex_indices(&entries,&filters,|_|iter.next().unwrap_or(0)))
      }
      "formatGenderRatio"=>json!(dex::format_gender_ratio(first["male"].as_f64(),first["female"].as_f64()).map(|(male,female)|json!({"male":male,"female":female}))),
      "shinyLineageKey" | "shinyLineageOfPet"=>{let entry:Option<Species>=read(first)?;json!(shiny::shiny_lineage_key(entry.as_ref()))}
      "isTrueShinyPet"=>{
         let pet:OwnedPet=read(first)?;
         let entry:Option<Species>=read(a.get(1)?)?;
         let map=entry.into_iter().map(|entry|(pet.game_id,entry)).collect();
         json!(pet_filters::is_true_shiny_pet(&pet,&map))
      }
      "nextShinyGeneration"=>json!(shiny::next_shiny_generation(&read(first)?,&read(a.get(1)?)?)),
      "evaluateShinyPair"=>{
        let scope:Option<shiny::ShinyTargetScope>=read(a.get(2)?)?;
        json!(shiny::evaluate_shiny_pair(&read(first)?,&read(a.get(1)?)?,scope.as_ref()))
      }
      "shinyMalesByEggGroup"=>{
        let species:Vec<Species>=read(first)?;
        let pets:Vec<OwnedPet>=read(a.get(1)?)?;
        json!(shiny::shiny_male_indices_by_egg_group(&species,&pets))
      }
      _=>return None,
    })
}
