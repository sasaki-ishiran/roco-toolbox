use roco_domain::{
    demand_criteria::{self as demand, AccountSnapshot, PetMatch, DemandPairOption, DemandSupply},
    production_lines::{self as lines, ProductionIndex, ProductionLine, ProductionLinesIndex},
    species::Species,
};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use std::cmp::Ordering;

/// Equal host ranks must remain tied. Older callers omit the rank tables.
pub(crate) fn host_order(ranks: &Value) -> impl Fn(&str, &str) -> Ordering + '_ {
    move |a, b| match (ranks[a].as_u64(), ranks[b].as_u64()) {
        (Some(x), Some(y)) => x.cmp(&y),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => a.cmp(b),
    }
}

fn read<T: DeserializeOwned>(input:&Value)->Option<T>{
    T::deserialize(input).ok()
}

pub fn run(op:&str,args:&Value)->Option<Value>{
    let result=match op{
        "buildProductionLines"|"lineSuppliesTarget"|"linesSupplyTarget"|
        "linesIndexSuppliesEgg"|"linesIndexSuppliesTarget"=>production(op,args),
        "petMatchesDemand"|"eggMapOf"|"findMatchingPet"|"pairOptionsForEgg"|
        "findBreedableSupply"|"studHatchOptions"|"findStudBreedableSupply"=>matches(op,args),
        _=>return None,
    };
    Some(result.unwrap_or_else(||json!({"unsupported":true})))
}

fn production(op:&str,args:&Value)->Option<Value>{
    let a=args.as_array()?;
    let first=a.first()?;
    if op=="buildProductionLines"{
        let accounts:Vec<AccountSnapshot>=read(&first["snapshots"])?;
        let species:Vec<Species>=read(&first["species"])?;
        return Some(json!(lines::build_production_lines_ordered(
            &lines::BuildProductionLinesInput {
                snapshots: &accounts, species: &species, mode: read(&first["mode"])?,
            },
            &host_order(&args[1]["natures"]),
            &host_order(&args[1]["grades"]),
        )));
    }
    let data=a.get(2)?;
    if op=="linesIndexSuppliesEgg"{
        let index:Option<ProductionLinesIndex>=read(first)?;
        return Some(json!(lines::lines_index_supplies_egg(index.as_ref(),read(a.get(1)?)?,&read(data)?)));
    }
    let target=read(a.get(1)?)?;
    let index=ProductionIndex{
        egg_groups_by_game_id:read(&data["groups"])?,
        male_capable_by_game_id:read(&data["capable"])?,
        eggs_by_group:read(&data["eggs"])?,
    };
    Some(json!(match op{
        "lineSuppliesTarget"=>lines::line_supplies_target(&read(first)?,&target,&index),
        "linesSupplyTarget"=>{
            let list:Vec<ProductionLine>=read(first)?;
            lines::lines_supply_target(&list,&target,&index)
        }
        "linesIndexSuppliesTarget"=>{
            let list:Option<ProductionLinesIndex>=read(first)?;
            lines::lines_index_supplies_target(list.as_ref(),&target,&index)
        }
        _=>return None,
    }))
}

// Matching uses accountKey, never the display labels. In the private projection
// these two labels carry ordinals so equal-looking objects keep distinct identities.
fn reference(m:&PetMatch)->Value{
    json!([m.snapshot.account_name,m.pet.account])
}

fn pair(option:&DemandPairOption)->Value{
    json!({"motherPet":reference(&option.mother_pet),"malePet":reference(&option.male_pet),
        "natureChance":option.nature_chance,"greenNest":option.green_nest})
}

fn supply(s:&DemandSupply)->Value{
    match (&s.mother_pet,&s.male_pet){
        (Some(mother),Some(male))=>json!({"kind":s.kind,"accountKey":s.account_key,
          "motherGameId":s.mother_game_id,"maleGameId":s.male_game_id,
          "motherPet":reference(mother),"malePet":reference(male)}),
        _=>json!({"kind":s.kind}),
    }
}

fn matches(op:&str,args:&Value)->Option<Value>{
    let a=args.as_array()?;
    let first=a.first()?;
    if op=="petMatchesDemand"{
        return Some(json!(demand::pet_matches_demand(&read(first)?,&read(a.get(1)?)?,&read(a.get(2)?)?)));
    }
    if op=="eggMapOf"{
        let species:Vec<Species>=read(first)?;
        let mut map=demand::egg_map_of(&species);
        let pairs:Vec<_>=species.iter().filter(|e|e.egg_game_id.unwrap_or(0)>0)
           .filter_map(|e|map.remove(&e.game_id).map(|egg|(e.game_id,egg))).collect();
        return Some(json!(pairs));
    }
    let mut accounts:Vec<AccountSnapshot>=read(first)?;
    for (i,account) in accounts.iter_mut().enumerate(){
        account.account_name=i.to_string();
        for (j,pet) in account.pets.iter_mut().enumerate(){pet.account=j.to_string();}
    }
    let criteria=a.get(1)?;
    let species:Vec<Species>=read(a.get(2)?)?;
    Some(match op{
        "findMatchingPet"=>json!(demand::find_matching_pet(&accounts,&read(criteria)?,&species).as_ref().map(reference)),
        "pairOptionsForEgg"=>{
            let preferred:Vec<String>=read(a.get(5)?)?;
            Value::Array(demand::pair_options_for_egg(&accounts,&read(criteria)?,&species,read(a.get(3)?)?,read(a.get(4)?)?,Some(&preferred))
                .iter().map(pair).collect())
        }
        "findBreedableSupply"=>supply(&demand::find_breedable_supply(&accounts,&read(criteria)?,&species)),
        "studHatchOptions"=>Value::Array(demand::stud_hatch_options(&accounts,&read(criteria)?,&species).iter().map(|option|{
            let mut row=pair(&option.pair);
            row["eggGameId"]=json!(option.egg_game_id);
            row["name"]=json!(option.name);
            row["groupIds"]=json!(option.group_ids);
            row["chance"]=json!(option.chance);
            row
        }).collect()),
        "findStudBreedableSupply"=>{
            let result=demand::find_stud_breedable_supply(&accounts,&read(criteria)?,&species);
            let mut item=supply(&result.supply);
            if let Some(id)=result.egg_game_id{item["eggGameId"]=json!(id);}
            item
        }
        _=>return None,
    })
}
