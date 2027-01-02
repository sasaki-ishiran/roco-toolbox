//! Mirrors CatalogGen / SpeciesEntry and the decoder’s ConvertedPayload.
//! Unknown fields are intentional: the decoder exposes only part of its payload.
use roco_domain::{backup::parse_toolbox_backup, parse_backup::parse_backup};
use serde::Deserialize;
use serde_json::json;
use std::collections::BTreeMap;

pub fn run(args: &[String]) -> Result<String, String> {
    let [kind, flag, input] = args else {
        return Err("用法：validate <catalog|capture|backup> --input <json|@file>".into());
    };
    if flag != "--input" {
        return Err("需要 --input 参数".into());
    }
    let raw = super::load_json(input)?;
    let count = match kind.as_str() {
        "catalog" => serde_json::from_value::<Catalog>(raw)
            .map_err(|e| format!("图鉴格式错误：{e}"))?
            .species
            .len(),
        "capture" => {
            Capture::deserialize(&raw).map_err(|e| format!("抓包格式错误：{e}"))?;
            parse_backup(&raw, "", &[])?.pets.len()
        }
        "backup" => parse_toolbox_backup(&raw)?.accounts.len(),
        _ => return Err(format!("未知数据类型：{kind}")),
    };
    super::print_json(&json!({"kind":kind,"count":count}), false)
}

// These types are read solely for validation. Fields use the TS names on the wire.
macro_rules! schema {
    ($name:ident { $($field:ident : $ty:ty),* $(,)? })=>{
        #[derive(Deserialize)]
        #[serde(rename_all="camelCase")]
        #[allow(dead_code)]
        struct $name { $($field:$ty),* }
    }
}

schema!(Catalog {
    source:String, fetched_at:String, data_version:String,
    egg_group_names:BTreeMap<String,String>, natures:Vec<Nature>,
    species:Vec<Entry>, target_natures:Vec<TargetNature>,
});
schema!(Nature {
    id: f64,
    name: String
});
schema!(TargetNature {
    group_id: f64,
    nature_id: f64,
    name: String
});
schema!(Entry {
    key:String, game_id:f64, name:String, number:String, egg_groups:Vec<f64>,
    form:Option<String>, official_name:Option<String>, egg_game_id:Option<f64>,
    has_shiny:Option<bool>, stage:Option<f64>, is_lord_evolution:Option<bool>,
    evolution_id:Option<String>, catchable:Option<bool>, male_capable:Option<bool>,
    body_size:Option<Body>,height_size:Option<Height>,egg_size:Option<Egg>,
    stats:Option<Stats>,gender_ratio:Option<Ratio>,
    recommended_natures:Option<Vec<String>>,egg_recommended_natures:Option<Vec<String>>,
});
schema!(Body {
    small: f64,
    big: f64
});
schema!(Height { min: f64, max: f64 });
schema!(Egg {
    min: f64,
    mini_max: f64,
    huge_min: f64,
    max: f64
});
schema!(Stats {
    hp: f64,
    atk: f64,
    def: f64,
    spa: f64,
    spd: f64,
    spe: f64
});
schema!(Ratio {
    male: f64,
    female: f64
});
schema!(Capture {
    meta: Meta,
    collections: Collections
});
schema!(Meta {
    r#type: String,
    game_id: f64,
    player_name: String,
    exported_at: String
});
schema!(Collections {pet_backpack:Backpack,egg_inventory:Option<Inventory>});
schema!(Backpack {items:Vec<BTreeMap<String,serde::de::IgnoredAny>>});
schema!(Inventory {eggs:Vec<BTreeMap<String,serde::de::IgnoredAny>>});
