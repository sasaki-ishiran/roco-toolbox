//! 服务端配窝快照投影（移植自 `src/domain/homeRemote.ts`）。
//!
//! 把「rc 上报 / 巡查缓存」里的家园配窝快照投影成可渲染的 `AccountSnapshot.home` 片段，
//! 并用本机住户 / 背包兜底；相对 TS 的差异仅在于：物种图鉴与性格名表由调用方传入
//! （TS 从全局 catalog 取），且 `RemoteHomePairs` 用强类型结构接收。

use crate::bonuses::{sanitize_individual_bonuses, IndividualBonus};
use crate::body_size::{body_medal_of, height_percent_of, weight_percent_of};
use crate::egg_patrol::is_shiny_mutation;
use crate::parse_backup::{
    HomeEgg, HomeNest, HomeNestRef, HomePair, HomeResident, HomeSnapshot, NestType,
    ParsedAccountSnapshot, SnapshotKind,
};
use crate::pet_filters::{OwnedPet, PetGender};
use crate::species::{species_display_name, Species};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

pub const ACADEMY_NEST_CONFIG_ID: i64 = 1_001_072;
pub const ORDINARY_NEST_CONFIG_ID: i64 = 1_001_071;
/// TS `OwnedPet.voiceDb` 可为 null，Rust 侧为必填 f64；用负分贝哨兵传递缺声，TS 层再还原为 null。
pub const MISSING_VOICE_DB: f64 = -1.0;
const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

/// 亲本（对应 `shared/eggPatrol.ts` 的 `PatrolParent`）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PatrolParent {
    pub pet_id: String,
    pub nest_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rounded_nest_id: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mutation_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mutation_type: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub species_game_id: Option<i64>,
    pub nature_id: Option<i64>,
    pub voice_db: Option<f64>,
    pub weight_kg: Option<f64>,
    pub height_cm: Option<f64>,
    pub nest_config_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub individual_bonuses: Option<Value>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PatrolPair {
    pub mother: PatrolParent,
    pub fathers: Vec<PatrolParent>,
}

/// 服务端返回的家园配窝快照（对应 `shared/homePairs.ts` 的 `RemoteHomePairs`）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RemoteHomePairs {
    pub uid: String,
    pub account_name: String,
    pub captured_at: String,
    pub source: String,
    pub pairs: Vec<PatrolPair>,
    pub scene_eggs: Vec<HomeEgg>,
    /// TS 桥适配传入的本机 pets（Rust 桥按 `local.pets.len()` 裁前缀，故走 remote 携带）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_pets: Option<Vec<OwnedPet>>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RemoteHomeBuild {
    pub home: HomeSnapshot,
    pub pets: Vec<OwnedPet>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Role {
    Mother,
    Father,
}

fn nest_type_of(config_id: Option<i64>) -> Option<NestType> {
    match config_id {
        Some(id) if id == ACADEMY_NEST_CONFIG_ID => Some(NestType::Academy),
        Some(id) if id == ORDINARY_NEST_CONFIG_ID => Some(NestType::Ordinary),
        _ => None,
    }
}

fn nest_name_of(nest_type: Option<NestType>) -> String {
    match nest_type {
        Some(NestType::Academy) => "学院小窝".to_string(),
        Some(NestType::Ordinary) => "普通小窝".to_string(),
        None => String::new(),
    }
}

fn actor_id_of_pet(pet: &OwnedPet) -> Option<String> {
    let capture = pet.capture_id.as_deref().filter(|s| !s.is_empty())?;
    let index = capture.rfind('_')?;
    Some(capture[index + 1..].to_string())
}

fn safe_positive_number(value: Option<i64>) -> Option<i64> {
    value.filter(|id| *id > 0 && (*id as f64) <= MAX_SAFE_INTEGER)
}

fn species_game_id_of(parent: &PatrolParent, local_resident: Option<&HomeResident>) -> i64 {
    if let Some(id) = safe_positive_number(parent.species_game_id) {
        return id;
    }
    let local_id = match local_resident.and_then(|r| r.base_id.as_str().parse::<f64>().ok()) {
        Some(id) => id,
        None => return 0,
    };
    if local_id.fract() == 0.0 && local_id > 0.0 && local_id <= MAX_SAFE_INTEGER {
        local_id as i64
    } else {
        0
    }
}

fn sanitize_typed_bonuses(bonuses: &Option<Vec<IndividualBonus>>) -> Option<Vec<IndividualBonus>> {
    let raw = serde_json::to_value(bonuses.as_ref()?).ok()?;
    sanitize_individual_bonuses(&raw)
}

fn remote_nest_of(parent: &PatrolParent, local: Option<&HomeResident>) -> Option<HomeNestRef> {
    let local_nest = local.and_then(|r| r.nest.as_ref());
    let has_remote = parent.nest_id.is_some() || parent.nest_config_id.is_some();
    if !has_remote && local_nest.is_none() {
        return None;
    }
    let furniture_guid = parent
        .nest_id
        .clone()
        .or_else(|| local_nest.map(|n| n.furniture_guid.clone()))
        .unwrap_or_default();
    let config_id = parent
        .nest_config_id
        .map(|v| v as f64)
        .or_else(|| local_nest.map(|n| n.config_id))
        .unwrap_or(0.0);
    let nest_type = if parent.nest_config_id.is_some() {
        nest_type_of(parent.nest_config_id)
    } else {
        local_nest.and_then(|n| n.nest_type)
    };
    let nest_name = if parent.nest_config_id.is_some() {
        nest_name_of(nest_type)
    } else {
        local_nest.map(|n| n.nest_name.clone()).unwrap_or_default()
    };
    let local_room_id = local_nest.and_then(|n| n.room_id);
    let local_room_name = local_nest
        .and_then(|n| n.room_name.clone())
        .filter(|name| !name.is_empty());
    let local_position = local_nest.and_then(|n| n.position);
    Some(HomeNestRef {
        furniture_guid,
        config_id,
        nest_type,
        nest_name,
        room_id: local_room_id,
        room_name: local_room_name,
        position: local_position,
    })
}

fn synthetic_pet_of(
    parent: &PatrolParent,
    role: Role,
    account_name: &str,
    local_resident: Option<&HomeResident>,
    species_by_game_id: &HashMap<u32, &Species>,
    nature_names: &HashMap<i64, String>,
) -> OwnedPet {
    let game_id = species_game_id_of(parent, local_resident);
    let entry = species_by_game_id.get(&(game_id as u32)).copied();
    let species_name = species_display_name(entry, "");
    let fallback_name = if species_name.is_empty() {
        "未知精灵"
    } else {
        species_name.as_str()
    };
    let name = local_resident
        .map(|r| r.name.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_name)
        .to_string();
    let nature_from_id = parent
        .nature_id
        .and_then(|id| nature_names.get(&id).cloned());
    let nature = nature_from_id
        .or_else(|| local_resident.and_then(|r| r.nature.clone()))
        .unwrap_or_default();
    let medal_body = entry
        .map(|e| body_medal_of(e.body_size, parent.weight_kg))
        .unwrap_or_default();
    let weight_percent = if entry.is_some() && parent.weight_kg.is_some() {
        weight_percent_of(entry.and_then(|e| e.body_size), parent.weight_kg)
    } else {
        None
    };
    let height_percent = if entry.is_some() && parent.height_cm.is_some() {
        height_percent_of(entry.and_then(|e| e.height_size), parent.height_cm)
    } else {
        None
    };
    let individual_bonuses = parent
        .individual_bonuses
        .as_ref()
        .and_then(sanitize_individual_bonuses);
    OwnedPet {
        game_id: game_id as u32,
        name,
        form: None,
        gender: if role == Role::Mother {
            PetGender::Female
        } else {
            PetGender::Male
        },
        nature,
        voice_db: parent
            .voice_db
            .filter(|v| v.is_finite())
            .unwrap_or(MISSING_VOICE_DB),
        medal_body,
        weight_percent,
        height_percent,
        is_shiny: is_shiny_mutation(parent.mutation_name.as_deref(), parent.mutation_type),
        is_colorful: None,
        account: account_name.to_string(),
        capture_id: Some(format!("capture_rc_{}", parent.pet_id)),
        individual_bonuses,
        box_group: None,
        box_number: None,
        slot_order: None,
        raw_fields: None,
    }
}

/// 远程 parent 比本机旧快照新：把异色（true 优先）、物种与缺失的三维补进本机个体。
fn merge_local_pet_with_parent(local_pet: &OwnedPet, parent: &PatrolParent) -> OwnedPet {
    let bonuses = sanitize_typed_bonuses(&local_pet.individual_bonuses).or_else(|| {
        parent
            .individual_bonuses
            .as_ref()
            .and_then(sanitize_individual_bonuses)
    });
    let remote_game_id = safe_positive_number(parent.species_game_id).unwrap_or(0);
    let mut merged = local_pet.clone();
    if remote_game_id > 0 {
        merged.game_id = remote_game_id as u32;
    }
    merged.is_shiny =
        local_pet.is_shiny || is_shiny_mutation(parent.mutation_name.as_deref(), parent.mutation_type);
    merged.individual_bonuses = bonuses;
    merged
}

/// 把服务端配窝快照投影成 Home 可渲染的账号片段（带本机住户/背包兜底）。
pub fn build_remote_home(
    remote: &RemoteHomePairs,
    local: Option<&ParsedAccountSnapshot>,
    species: &[Species],
    nature_names: &HashMap<i64, String>,
) -> RemoteHomeBuild {
    let species_by_game_id: HashMap<u32, &Species> =
        species.iter().map(|e| (e.game_id, e)).collect();
    let local_home = local.and_then(|l| l.home.as_ref());
    let mut local_residents: HashMap<&str, &HomeResident> = HashMap::new();
    if let Some(home) = local_home {
        for resident in &home.residents {
            if !resident.actor_id.is_empty() {
                local_residents.insert(resident.actor_id.as_str(), resident);
            }
            if !resident.instance_id.is_empty()
                && !local_residents.contains_key(resident.instance_id.as_str())
            {
                local_residents.insert(resident.instance_id.as_str(), resident);
            }
        }
    }
    let local_pets: &[OwnedPet] = remote
        .local_pets
        .as_deref()
        .or_else(|| local.map(|l| l.pets.as_slice()))
        .unwrap_or(&[]);
    let mut local_pets_by_actor: HashMap<String, &OwnedPet> = HashMap::new();
    for pet in local_pets {
        if let Some(actor_id) = actor_id_of_pet(pet) {
            if !actor_id.is_empty() {
                local_pets_by_actor.insert(actor_id, pet);
            }
        }
    }

    // 亲本去重：同一 petId 只记第一次出现的角色，后续出现的有效变异/三维补进第一份。
    let mut order: Vec<String> = Vec::new();
    let mut parents: HashMap<String, (PatrolParent, Role)> = HashMap::new();
    let mut register = |parent: &PatrolParent, role: Role| {
        if parent.pet_id.is_empty() {
            return;
        }
        if !parents.contains_key(&parent.pet_id) {
            order.push(parent.pet_id.clone());
            parents.insert(parent.pet_id.clone(), (parent.clone(), role));
            return;
        }
        let (merged, _) = parents.get_mut(&parent.pet_id).unwrap();
        if merged.mutation_name.is_none() && parent.mutation_name.is_some() {
            merged.mutation_name = parent.mutation_name.clone();
        }
        if merged.mutation_type.is_none() && parent.mutation_type.is_some() {
            merged.mutation_type = parent.mutation_type;
        }
        if merged.species_game_id.is_none() && parent.species_game_id.is_some() {
            merged.species_game_id = parent.species_game_id;
        }
        let existing_bonuses = merged
            .individual_bonuses
            .as_ref()
            .and_then(sanitize_individual_bonuses);
        if existing_bonuses.is_none() {
            if let Some(incoming) = parent
                .individual_bonuses
                .as_ref()
                .and_then(sanitize_individual_bonuses)
            {
                merged.individual_bonuses = serde_json::to_value(incoming).ok();
            }
        }
    };
    for pair in &remote.pairs {
        register(&pair.mother, Role::Mother);
        for father in &pair.fathers {
            register(father, Role::Father);
        }
    }

    let mut residents: Vec<HomeResident> = Vec::new();
    let mut nest_order: Vec<String> = Vec::new();
    let mut nests: HashMap<String, HomeNest> = HashMap::new();
    let mut synthetic_pets: Vec<OwnedPet> = Vec::new();
    let mut local_pet_overrides: HashMap<String, OwnedPet> = HashMap::new();
    for pet_id in &order {
        let (parent, role) = parents[pet_id].clone();
        let parent = &parent;
        let local_resident = local_residents.get(pet_id.as_str()).copied();
        let local_pet = local_pets_by_actor.get(pet_id).copied();
        let species_game_id = species_game_id_of(parent, local_resident);
        let entry = species_by_game_id.get(&(species_game_id as u32)).copied();
        let species_name = species_display_name(entry, "");
        let nest = remote_nest_of(parent, local_resident);
        let nature = parent
            .nature_id
            .and_then(|id| nature_names.get(&id).cloned())
            .or_else(|| local_resident.and_then(|r| r.nature.clone()))
            .or_else(|| local_pet.map(|p| p.nature.clone()))
            .unwrap_or_default();
        let name = local_resident
            .map(|r| r.name.clone())
            .filter(|s| !s.is_empty())
            .or_else(|| local_pet.map(|p| p.name.clone()).filter(|s| !s.is_empty()))
            .or_else(|| Some(species_name).filter(|s| !s.is_empty()))
            .unwrap_or_else(|| "未知精灵".to_string());
        let base_id = if species_game_id > 0 {
            species_game_id.to_string()
        } else {
            local_resident
                .map(|r| r.base_id.clone())
                .unwrap_or_default()
        };
        let furniture_guid = parent
            .nest_id
            .clone()
            .or_else(|| local_resident.map(|r| r.furniture_guid.clone()))
            .unwrap_or_default();
        let resident = HomeResident {
            instance_id: pet_id.clone(),
            base_id,
            conf_id: parent
                .species_game_id
                .map(|v| v as f64)
                .or_else(|| local_resident.and_then(|r| r.conf_id)),
            furniture_guid,
            actor_id: pet_id.clone(),
            name,
            nature: Some(nature),
            gender: Some(if role == Role::Mother { "母" } else { "公" }.to_string()),
            position: local_resident.and_then(|r| r.position),
            nest: nest.clone(),
        };
        residents.push(resident);

        if let Some(nest) = &nest {
            if !nest.furniture_guid.is_empty() {
                if !nests.contains_key(&nest.furniture_guid) {
                    nest_order.push(nest.furniture_guid.clone());
                    nests.insert(
                        nest.furniture_guid.clone(),
                        HomeNest {
                            furniture_guid: nest.furniture_guid.clone(),
                            config_id: nest.config_id,
                            nest_type: nest.nest_type,
                            nest_name: nest.nest_name.clone(),
                            resident_ids: Vec::new(),
                            room_id: nest.room_id,
                            room_name: nest.room_name.clone().filter(|s| !s.is_empty()),
                            position: nest.position,
                        },
                    );
                }
                let existing = nests.get_mut(&nest.furniture_guid).unwrap();
                if !existing.resident_ids.contains(pet_id) {
                    existing.resident_ids.push(pet_id.clone());
                }
            }
        }

        if let Some(local_pet) = local_pet {
            local_pet_overrides.insert(
                pet_id.clone(),
                merge_local_pet_with_parent(local_pet, parent),
            );
        } else {
            synthetic_pets.push(synthetic_pet_of(
                parent,
                role,
                &remote.account_name,
                local_resident,
                &species_by_game_id,
                nature_names,
            ));
        }
    }

    let mut couples: Vec<HomePair> = Vec::new();
    for pair in &remote.pairs {
        let female_actor_id = pair.mother.pet_id.clone();
        let male_actor_ids: Vec<String> = pair
            .fathers
            .iter()
            .map(|f| f.pet_id.clone())
            .filter(|id| !id.is_empty())
            .collect();
        if !female_actor_id.is_empty() && !male_actor_ids.is_empty() {
            couples.push(HomePair {
                female_actor_id,
                male_actor_ids,
            });
        }
    }

    let home = HomeSnapshot {
        schema_version: 1,
        game_id: remote.uid.clone(),
        captured_at: remote.captured_at.clone(),
        home_level: local_home.and_then(|h| h.home_level),
        room_level: local_home.and_then(|h| h.room_level),
        residents,
        nests: nest_order
            .iter()
            .filter_map(|k| nests.get(k).cloned())
            .collect(),
        lay_egg_couples: couples,
        scene_eggs: remote.scene_eggs.clone(),
        couples_stale: false,
        snapshot_kind: Some(SnapshotKind::Full),
        source: Some(remote.source.clone()).filter(|s| !s.is_empty()),
    };
    let mut pets: Vec<OwnedPet> = local_pets
        .iter()
        .map(|pet| {
            actor_id_of_pet(pet)
                .and_then(|id| local_pet_overrides.get(&id).cloned())
                .unwrap_or_else(|| pet.clone())
        })
        .collect();
    pets.extend(synthetic_pets);
    RemoteHomeBuild { home, pets }
}

pub(crate) fn iso_to_ms(text: &str) -> Option<i64> {
    let bytes = text.as_bytes();
    if bytes.len() < 19 || bytes[10] != b'T' {
        return None;
    }
    let num = |range: std::ops::Range<usize>| -> Option<i64> {
        let s = text.get(range)?;
        if !s.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        s.parse::<i64>().ok()
    };
    let year = num(0..4)?;
    let month = num(5..7)?;
    let day = num(8..10)?;
    let hour = num(11..13)?;
    let minute = num(14..16)?;
    let second = num(17..19)?;
    if !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || hour > 23
        || minute > 59
        || second > 60
    {
        return None;
    }
    let mut rest = &text[19..];
    let mut millis = 0i64;
    if rest.starts_with('.') {
        let digits: String = rest[1..]
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if digits.is_empty() {
            return None;
        }
        let padded: String = digits
            .chars()
            .chain(std::iter::repeat('0'))
            .take(3)
            .collect();
        millis = padded.parse::<i64>().ok()?;
        rest = &rest[1 + digits.len()..];
    }
    let offset_minutes: i64 = if rest == "Z" || rest == "z" {
        0
    } else if rest.len() == 6
        && (rest.starts_with('+') || rest.starts_with('-'))
        && rest.as_bytes()[3] == b':'
    {
        let sign = if rest.starts_with('-') { -1 } else { 1 };
        let hh: i64 = rest[1..3].parse().ok()?;
        let mm: i64 = rest[4..6].parse().ok()?;
        if hh > 23 || mm > 59 {
            return None;
        }
        sign * (hh * 60 + mm)
    } else {
        return None;
    };
    // Howard Hinnant days_from_civil
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + hour * 3600 + minute * 60 + second;
    Some((secs - offset_minutes * 60) * 1000 + millis)
}

/// Host timestamps have already been parsed using the source platform's date rules.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeVersion {
    account_key: String,
    game_id: String,
    time: Option<i64>,
}
#[derive(Deserialize)]
pub struct RemoteVersion {
    uid: String,
    time: Option<i64>,
}

fn numeric_uid(uid: &str) -> f64 {
    let value = uid.parse::<f64>().unwrap_or_default();
    if value.fract() == 0.0 && value > 0.0 && value <= 9_007_199_254_740_991.0 {
        value
    } else {
        0.0
    }
}

/// Retain the update order so a later packet can reuse the previous packet's residents.
pub fn remote_updates(
    mut local: Vec<HomeVersion>,
    remote: &[RemoteVersion],
) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    for (source, packet) in remote.iter().enumerate() {
        let Some(time) = packet.time else { continue };
        if packet.uid.is_empty() {
            continue;
        }
        let key = format!("uid:{}", packet.uid);
        let index = local
            .iter()
            .position(|s| s.account_key == key || s.game_id == packet.uid);
        let dest = match index {
            Some(i) => {
                if local[i].time.is_some_and(|previous| previous >= time) {
                    continue;
                }
                local[i].time = Some(time);
                i
            }
            None => {
                local.push(HomeVersion {
                    account_key: key,
                    game_id: numeric_uid(&packet.uid).to_string(),
                    time: Some(time),
                });
                local.len() - 1
            }
        };
        out.push((source, dest));
    }
    out
}

/// 两路来源合并：服务端配窝更新（或本机没有家园）时覆盖；否则保留本机。
pub fn merge_remote_home_pairs(
    snapshots: &[ParsedAccountSnapshot],
    remote_homes: &[RemoteHomePairs],
    species: &[Species],
    nature_names: &HashMap<i64, String>,
) -> Vec<ParsedAccountSnapshot> {
    let mut result: Vec<ParsedAccountSnapshot> = snapshots.to_vec();
    let versions = snapshots
        .iter()
        .map(|s| HomeVersion {
            account_key: s.account_key.clone(),
            game_id: s.game_id.to_string(),
            time: s.home.as_ref().and_then(|h| iso_to_ms(&h.captured_at)),
        })
        .collect();
    let incoming = remote_homes
        .iter()
        .map(|r| RemoteVersion {
            uid: r.uid.clone(),
            time: iso_to_ms(&r.captured_at),
        })
        .collect::<Vec<_>>();
    for (source, destination) in remote_updates(versions, &incoming) {
        let remote = &remote_homes[source];
        let local = result.get(destination);
        let uid_key = format!("uid:{}", remote.uid);
        let built = build_remote_home(remote, local, species, nature_names);
        if let Some(index) = local.map(|_| destination) {
            result[index].pets = built.pets;
            result[index].home = Some(built.home);
            continue;
        }
        let game_id = numeric_uid(&remote.uid);
        result.push(ParsedAccountSnapshot {
            account_name: if remote.account_name.is_empty() {
                remote.uid.clone()
            } else {
                remote.account_name.clone()
            },
            game_id,
            account_key: uid_key,
            exported_at: remote.captured_at.clone(),
            imported_at: remote.captured_at.clone(),
            pets: built.pets,
            eggs: Vec::new(),
            egg_inventory_complete: None,
            home: Some(built.home),
        });
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::species::{SpeciesBodySize, SpeciesHeightSize};

    fn species() -> Vec<Species> {
        vec![Species {
            game_id: 101,
            name: "火苗".into(),
            body_size: Some(SpeciesBodySize {
                small: 3775.0,
                big: 5000.0,
            }),
            height_size: Some(SpeciesHeightSize {
                min: 0.38,
                max: 0.51,
            }),
            ..Default::default()
        }]
    }

    fn natures() -> HashMap<i64, String> {
        HashMap::from([(3, "固执".to_string())])
    }

    fn parent(id: &str, nest: Option<&str>, cfg: Option<i64>) -> PatrolParent {
        PatrolParent {
            pet_id: id.into(),
            nest_id: nest.map(|s| s.into()),
            species_game_id: Some(101),
            nature_id: Some(3),
            voice_db: Some(42.0),
            weight_kg: Some(4400.0),
            height_cm: Some(0.45),
            nest_config_id: cfg,
            ..Default::default()
        }
    }

    fn remote() -> RemoteHomePairs {
        RemoteHomePairs {
            uid: "1001".into(),
            account_name: "小布".into(),
            captured_at: "2026-12-01T10:00:00.000Z".into(),
            source: "patrol".into(),
            pairs: vec![PatrolPair {
                mother: parent("m1", Some("nest-a"), Some(ACADEMY_NEST_CONFIG_ID)),
                fathers: vec![
                    parent("f1", Some("nest-a"), Some(ACADEMY_NEST_CONFIG_ID)),
                    parent("f2", None, None),
                ],
            }],
            scene_eggs: vec![HomeEgg {
                actor_id: "e1".into(),
                furniture_guid: "nest-a".into(),
                npc_config_id: Some(77.0),
            }],
            local_pets: None,
        }
    }

    #[test]
    fn projects_parents_nests_couples_and_synthetic_pets() {
        let built = build_remote_home(&remote(), None, &species(), &natures());
        let h = &built.home;
        assert_eq!(h.schema_version, 1);
        assert_eq!(h.game_id, "1001");
        assert_eq!(h.snapshot_kind, Some(SnapshotKind::Full));
        assert_eq!(h.source.as_deref(), Some("patrol"));
        assert_eq!(h.home_level, None);
        assert_eq!(h.residents.len(), 3);
        assert_eq!(h.residents[0].actor_id, "m1");
        assert_eq!(h.residents[0].gender.as_deref(), Some("母"));
        assert_eq!(h.residents[1].gender.as_deref(), Some("公"));
        assert_eq!(h.residents[0].name, "火苗");
        assert_eq!(h.residents[0].nature.as_deref(), Some("固执"));
        assert_eq!(
            h.residents[0].nest.as_ref().unwrap().nest_type,
            Some(NestType::Academy)
        );
        assert_eq!(h.residents[0].nest.as_ref().unwrap().nest_name, "学院小窝");
        // f2 无小窝 → nest 为 null
        assert!(h.residents[2].nest.is_none());
        // 只有 nest-a 上墙
        assert_eq!(h.nests.len(), 1);
        assert_eq!(h.nests[0].resident_ids, vec!["m1", "f1"]);
        assert_eq!(
            h.lay_egg_couples,
            vec![HomePair {
                female_actor_id: "m1".into(),
                male_actor_ids: vec!["f1".into(), "f2".into()]
            }]
        );
        assert_eq!(h.scene_eggs.len(), 1);
        assert!(!h.couples_stale);
        assert_eq!(built.pets.len(), 3);
        let pet = &built.pets[0];
        assert_eq!(pet.capture_id.as_deref(), Some("capture_rc_m1"));
        assert_eq!(pet.gender, PetGender::Female);
        assert_eq!(pet.nature, "固执");
        assert_eq!(pet.voice_db, 42.0);
        assert_eq!(pet.medal_body, "");
        assert!(pet.weight_percent.is_some());
        assert!(pet.height_percent.is_some());
        assert_eq!(built.pets[1].gender, PetGender::Male);
    }

    #[test]
    fn missing_voice_db_still_produces_synthetic_pet_with_null_sentinel() {
        let mut r = remote();
        r.pairs[0].mother.voice_db = None;
        r.pairs[0].fathers.clear();
        let built = build_remote_home(&r, None, &species(), &natures());
        // 住户仍保留，父本清空后没有可成对的母本；母本无 voiceDb 也照常合成（TS 口径）。
        assert_eq!(built.home.residents.len(), 1);
        assert_eq!(built.pets.len(), 1);
        assert_eq!(built.pets[0].voice_db, MISSING_VOICE_DB);
        assert!(built.home.lay_egg_couples.is_empty());
    }

    #[test]
    fn duplicate_parent_merges_mutation_and_bonuses() {
        let mut r = remote();
        let rich = PatrolParent {
            mutation_name: Some("异色".into()),
            mutation_type: Some(1),
            individual_bonuses: Some(serde_json::json!([
                { "name": "速度", "value": 8 },
                { "name": "生命", "value": 10 }
            ])),
            ..parent("m1", Some("nest-a"), Some(ACADEMY_NEST_CONFIG_ID))
        };
        r.pairs[0].mother = parent("m1", Some("nest-a"), Some(ACADEMY_NEST_CONFIG_ID));
        r.pairs.push(PatrolPair {
            mother: rich,
            fathers: vec![],
        });
        let built = build_remote_home(&r, None, &species(), &natures());
        assert_eq!(built.home.residents.len(), 3);
        let mom = &built.pets[0];
        assert!(mom.is_shiny);
        assert_eq!(
            mom.individual_bonuses,
            Some(vec![
                IndividualBonus { name: "生命".into(), value: 10 },
                IndividualBonus { name: "速度".into(), value: 8 },
            ])
        );
    }

    #[test]
    fn local_resident_instance_id_fallback_and_local_pet_merge() {
        let mut r = remote();
        r.pairs[0].mother.species_game_id = None;
        r.pairs[0].mother.mutation_name = Some("异色".into());
        r.pairs[0].mother.voice_db = None;
        r.pairs[0].mother.individual_bonuses = Some(serde_json::json!([{ "name": "生命", "value": 10 }]));
        r.pairs[0].fathers.clear();
        let local_home = HomeSnapshot {
            schema_version: 1,
            game_id: "1001".into(),
            captured_at: "2026-12-01T10:00:00.000Z".into(),
            home_level: None,
            room_level: None,
            residents: vec![HomeResident {
                instance_id: "m1".into(),
                base_id: "101".into(),
                actor_id: "other-actor".into(),
                name: "本地名".into(),
                ..Default::default()
            }],
            nests: vec![],
            lay_egg_couples: vec![],
            scene_eggs: vec![],
            couples_stale: false,
            snapshot_kind: None,
            source: None,
        };
        let own = OwnedPet {
            game_id: 101,
            name: "本机母本".into(),
            capture_id: Some("capture_151910_m1".into()),
            voice_db: 77.0,
            ..Default::default()
        };
        let local = ParsedAccountSnapshot {
            home: Some(local_home),
            pets: vec![own.clone()],
            ..Default::default()
        };
        let built = build_remote_home(&r, Some(&local), &species(), &natures());
        assert_eq!(built.home.residents[0].name, "本地名");
        assert_eq!(built.home.residents[0].base_id, "101");
        assert_eq!(built.pets.len(), 1);
        assert!(built.pets[0].is_shiny);
        assert_eq!(built.pets[0].voice_db, 77.0);
        assert_eq!(built.pets[0].individual_bonuses, Some(vec![IndividualBonus { name: "生命".into(), value: 10 }]));
        assert!(!own.is_shiny);
    }

    #[test]
    fn local_resident_and_pet_are_reused_as_fallback() {
        let mut r = remote();
        r.pairs[0].fathers.truncate(1);
        r.pairs[0].mother.nest_config_id = None;
        r.pairs[0].mother.nest_id = None;
        // 本机家园：母本已住 nest-a 学院小窝
        let local_home = build_remote_home(
            &RemoteHomePairs {
                pairs: vec![PatrolPair {
                    mother: parent("m1", Some("nest-a"), Some(ACADEMY_NEST_CONFIG_ID)),
                    fathers: vec![],
                }],
                scene_eggs: vec![],
                ..r.clone()
            },
            None,
            &species(),
            &natures(),
        )
        .home;
        let local = ParsedAccountSnapshot {
            account_name: "本机".into(),
            game_id: 1001.0,
            account_key: "uid:1001".into(),
            home: Some(local_home),
            pets: vec![],
            ..Default::default()
        };
        let built = build_remote_home(&r, Some(&local), &species(), &natures());
        let mom = &built.home.residents[0];
        // 远端没给窝 → 复用本机住户上的窝信息与房间信息
        assert_eq!(mom.nest.as_ref().unwrap().furniture_guid, "nest-a");
        assert_eq!(
            mom.nest.as_ref().unwrap().nest_type,
            Some(NestType::Academy)
        );
        assert_eq!(mom.instance_id, "m1");
        assert_eq!(built.pets.len(), 2);
    }

    #[test]
    fn merge_prefers_newer_remote_and_creates_virtual_account() {
        let species = species();
        let natures = natures();
        let remote = remote();
        let merged = merge_remote_home_pairs(&[], &[remote.clone()], &species, &natures);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].account_key, "uid:1001");
        assert_eq!(merged[0].game_id, 1001.0);
        assert_eq!(merged[0].exported_at, "2026-12-01T10:00:00.000Z");
        assert!(merged[0].eggs.is_empty());
        assert!(merged[0].home.is_some());

        // 本机已有更新的家园 → 保留本机
        let mut newer_local = merged[0].clone();
        newer_local.home.as_mut().unwrap().captured_at = "2026-12-02T00:00:00+08:00".into();
        let kept = merge_remote_home_pairs(
            &[newer_local.clone()],
            &[remote.clone()],
            &species,
            &natures,
        );
        assert_eq!(
            kept[0].home.as_ref().unwrap().captured_at,
            "2026-12-02T00:00:00+08:00"
        );
        assert_eq!(kept[0].account_name, "小布");

        // 远端恰好在同一时刻 → 不覆盖（严格大于）
        let same_local = ParsedAccountSnapshot {
            home: Some(HomeSnapshot {
                captured_at: "2026-12-01T18:00:00+08:00".into(),
                ..merged[0].home.clone().unwrap()
            }),
            ..merged[0].clone()
        };
        let same = merge_remote_home_pairs(&[same_local], &[remote], &species, &natures);
        assert_eq!(
            same[0].home.as_ref().unwrap().captured_at,
            "2026-12-01T18:00:00+08:00"
        );
        assert_eq!(same[0].pets.len(), 3);
    }

    #[test]
    fn iso_parser_handles_offsets_and_millis() {
        assert_eq!(iso_to_ms("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(iso_to_ms("1970-01-01T08:00:00+08:00"), Some(0));
        assert_eq!(iso_to_ms("2026-12-01T10:00:00.5Z"), Some(1_796_119_200_500));
        assert_eq!(iso_to_ms("not-a-date"), None);
        assert_eq!(iso_to_ms("2026-12-01"), None);
    }
}
