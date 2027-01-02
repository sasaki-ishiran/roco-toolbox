//! 采集蛋库存：把备份快照里的蛋条目转成可流通库存（移植自 `src/domain/eggInventory.ts`）。
//!
//! 不制造合成 ID、不推断性格/声音/父母；普通蛋默认口径按用户策略；
//! 不完整分类只增加 `unresolvedCount`，绝不删除已有库存。

use crate::account_identity::account_key_of;
use crate::demand_criteria::parse_iso_to_ms;
use crate::egg_weight::egg_weight_of;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// 原始备份蛋条目（只声明本模块用到的字段；未知字段忽略）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BackupEgg {
    pub pet_name: String,
    pub weight_grams: f64,
    pub obtained_at: String,
    pub external_egg_id: Option<String>,
    pub instance_id: Option<f64>,
    pub species_pet_id: Option<f64>,
    pub pet_conf_id: Option<f64>,
    pub item_conf_id: Option<f64>,
    pub source_type: Option<String>,
    pub is_ordinary: Option<bool>,
    pub is_shiny: Option<bool>,
    pub precious_egg_type: Option<f64>,
    pub special_egg_conf_id: Option<f64>,
    pub appearance_type: Option<f64>,
    pub extension_type: Option<f64>,
    pub activity_egg_type: Option<String>,
    pub nature: Option<String>,
    pub voice_db: Option<f64>,
    pub height_cm: Option<f64>,
    pub quantity: Option<f64>,
    pub incubating: Option<bool>,
    pub incubator_placed_at: Option<f64>,
    pub hatch_remaining_seconds: Option<f64>,
}

/// 带蛋库存的备份快照切片（与 `demand_criteria::AccountSnapshot` 区分，避免破坏既有投影）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct InventorySnapshot {
    pub account_name: String,
    pub game_id: i64,
    pub exported_at: String,
    pub imported_at: String,
    pub eggs: Vec<BackupEgg>,
    pub egg_inventory_complete: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CapturedEggKind {
    Ordinary,
    Shiny,
    Special,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CapturedEggSpecialCategory {
    Shiny,
    Boss,
    Activity,
    Rare,
    Special,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum EggProvenance {
    SelfBred,
    External,
    Unknown,
}

/// 进入库存的采集蛋（字段与 TS `CapturedStockEgg` 的序列化形状一致）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedStockEgg {
    pub id: String,
    pub account_id: String,
    pub game_account_key: String,
    pub account_name: String,
    pub egg_game_id: i64,
    pub nature: String,
    pub body: String,
    pub voice: String,
    pub provenance: EggProvenance,
    pub confidence: String,
    pub kind: CapturedEggKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub special_category: Option<CapturedEggSpecialCategory>,
    pub status: String,
    pub listed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_ordinary: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_shiny: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub precious_egg_type: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub special_egg_conf_id: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub appearance_type: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extension_type: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity_egg_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height_cm: Option<f64>,
    pub weight_grams: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub obtained_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_conf_id: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub incubating: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub incubator_placed_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hatch_remaining_seconds: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryFromSnapshotResult {
    pub game_account_key: String,
    pub captured_at: Option<i64>,
    pub complete: bool,
    pub eggs: Vec<CapturedStockEgg>,
    pub unresolved_count: usize,
}

/// 只接受可解析的时间串；缺失、空串、纯空白、超长（>40 code unit）、坏值一律当作「没有」。
pub fn obtained_at_of(value: Option<&str>) -> Option<String> {
    let value = value?;
    let text = value.trim();
    if text.is_empty() || text.encode_utf16().count() > 40 {
        return None;
    }
    parse_iso_to_ms(text)?;
    Some(text.to_string())
}

fn is_safe_integer(value: f64) -> bool {
    value.is_finite() && value.trunc() == value && value.abs() <= 9_007_199_254_740_991.0
}

fn js_number_to_string(value: f64) -> String {
    if value.trunc() == value && value.abs() <= 9_007_199_254_740_991.0 {
        format!("{}", value as i64)
    } else {
        format!("{value}")
    }
}

/// 分类优先级：异色信号优先，其次任一特殊/活动信号，否则普通。
pub fn captured_egg_kind(egg: &BackupEgg) -> CapturedEggKind {
    let source_is = |value: &str| egg.source_type.as_deref() == Some(value);
    if egg.is_shiny == Some(true)
        || egg.precious_egg_type == Some(2.0)
        || source_is("异色")
        || crate::egg_shiny_compat::is_known_shiny_activity_egg_item(Some(&serde_json::json!(
            egg.item_conf_id
        )))
    {
        return CapturedEggKind::Shiny;
    }
    if egg.is_ordinary == Some(false)
        || matches!(egg.precious_egg_type, Some(value) if value != 0.0)
        || egg.special_egg_conf_id.unwrap_or(0.0) > 0.0
        || egg.appearance_type.unwrap_or(0.0) > 0.0
        || egg.extension_type.unwrap_or(0.0) > 0.0
        || ["特殊", "活动", "首领"]
            .iter()
            .any(|value| source_is(value))
    {
        return CapturedEggKind::Special;
    }
    CapturedEggKind::Ordinary
}

pub fn captured_egg_special_category(egg: &BackupEgg) -> Option<CapturedEggSpecialCategory> {
    let kind = captured_egg_kind(egg);
    let source_is = |value: &str| egg.source_type.as_deref() == Some(value);
    if kind == CapturedEggKind::Shiny {
        return Some(CapturedEggSpecialCategory::Shiny);
    }
    if source_is("首领") {
        return Some(CapturedEggSpecialCategory::Boss);
    }
    if source_is("稀有") {
        return Some(CapturedEggSpecialCategory::Rare);
    }
    if source_is("活动")
        || egg
            .activity_egg_type
            .as_deref()
            .is_some_and(|value| !value.is_empty())
    {
        return Some(CapturedEggSpecialCategory::Activity);
    }
    if kind == CapturedEggKind::Special {
        return Some(CapturedEggSpecialCategory::Special);
    }
    None
}

/// 把快照蛋转成库存；缺失身份/物种或重复实例计为未解析，`complete` 仅当采集完整且无未解析。
pub fn inventory_from_snapshot(
    snapshot: &InventorySnapshot,
    account_id: &str,
) -> InventoryFromSnapshotResult {
    let game_account_key = account_key_of(&snapshot.account_name, snapshot.game_id);
    let mut unresolved_count = 0usize;
    let mut eggs = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for raw in &snapshot.eggs {
        let instance = match raw.external_egg_id.as_deref() {
            Some(value) if !value.is_empty() => value.to_string(),
            _ => match raw.instance_id {
                Some(value) if is_safe_integer(value) && value > 0.0 => js_number_to_string(value),
                _ => String::new(),
            },
        };
        let species_ok = raw
            .species_pet_id
            .is_some_and(|value| is_safe_integer(value) && value > 0.0);
        if instance.is_empty() || !species_ok || seen.contains(&instance) {
            unresolved_count += 1;
            continue;
        }
        seen.insert(instance.clone());

        let voice = match raw.voice_db {
            Some(value) if value == 100.0 => "+100",
            Some(value) if value == -100.0 => "-100",
            Some(value) if (96.0..100.0).contains(&value) => "婉转声",
            Some(value) if (-100.0..=-96.0).contains(&value) => "粗嗓门",
            _ => "unknown",
        }
        .to_string();

        let weight = egg_weight_of(Some(raw.pet_name.as_str()));
        let grams = raw.weight_grams;
        let body = match weight {
            None => "unknown",
            Some(_) if grams.is_nan() || grams <= 0.0 => "unknown",
            Some(weight) => {
                if grams == (weight.max * 1000.0).round() {
                    "满体重"
                } else if grams == (weight.min * 1000.0).round() {
                    "零体重"
                } else if weight
                    .big
                    .is_some_and(|big| grams >= (big * 1000.0).round())
                {
                    "大块头"
                } else if weight
                    .small
                    .is_some_and(|small| grams <= (small * 1000.0).round())
                {
                    "小不点"
                } else {
                    ""
                }
            }
        }
        .to_string();

        let species_pet_id = raw.species_pet_id.unwrap_or_default() as i64;
        let id = serde_json::to_string(&vec![game_account_key.clone(), instance])
            .unwrap_or_else(|_| "[]".to_string());
        let provenance = match raw.source_type.as_deref() {
            Some("交换") | Some("赠送") => EggProvenance::External,
            Some("巢穴") => EggProvenance::SelfBred,
            _ => EggProvenance::Unknown,
        };
        let kind = captured_egg_kind(raw);
        let special_category = captured_egg_special_category(raw);

        eggs.push(CapturedStockEgg {
            id,
            account_id: account_id.to_string(),
            game_account_key: game_account_key.clone(),
            account_name: snapshot.account_name.clone(),
            egg_game_id: species_pet_id,
            nature: raw.nature.clone().unwrap_or_default(),
            body,
            voice,
            provenance,
            confidence: "system".to_string(),
            kind,
            special_category,
            status: "available".to_string(),
            listed: false,
            is_ordinary: raw.is_ordinary,
            is_shiny: raw.is_shiny,
            precious_egg_type: raw.precious_egg_type,
            special_egg_conf_id: raw.special_egg_conf_id,
            appearance_type: raw.appearance_type,
            extension_type: raw.extension_type,
            activity_egg_type: raw.activity_egg_type.clone(),
            height_cm: raw.height_cm,
            weight_grams: raw.weight_grams,
            obtained_at: obtained_at_of(Some(raw.obtained_at.as_str())),
            item_conf_id: raw.item_conf_id,
            incubating: if raw.incubating == Some(true) {
                Some(true)
            } else {
                None
            },
            incubator_placed_at: raw.incubator_placed_at.filter(|value| value.is_finite()),
            hatch_remaining_seconds: raw
                .hatch_remaining_seconds
                .filter(|value| value.is_finite()),
        });
    }

    let captured_at = if !snapshot.exported_at.is_empty() {
        parse_iso_to_ms(&snapshot.exported_at)
    } else {
        parse_iso_to_ms(&snapshot.imported_at)
    };
    let complete = snapshot.egg_inventory_complete == Some(true) && unresolved_count == 0;

    InventoryFromSnapshotResult {
        game_account_key,
        captured_at,
        complete,
        eggs,
        unresolved_count,
    }
}

/// 可流通：`status == available`、非异色/特殊、且不在孵化装置里。
pub fn can_circulate_captured_egg(egg: &CapturedStockEgg) -> bool {
    egg.status == "available"
        && !matches!(egg.kind, CapturedEggKind::Shiny | CapturedEggKind::Special)
        && egg.incubating != Some(true)
}

/// 已上架且可流通的蛋（保输入顺序）。
pub fn listed_matching_eggs(eggs: &[CapturedStockEgg]) -> Vec<CapturedStockEgg> {
    eggs.iter()
        .filter(|egg| egg.listed && can_circulate_captured_egg(egg))
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot(eggs: Vec<BackupEgg>) -> InventorySnapshot {
        InventorySnapshot {
            account_name: "甲".into(),
            game_id: 1001,
            exported_at: "2026-11-16T00:00:00Z".into(),
            imported_at: "2026-11-16T00:00:01Z".into(),
            eggs,
            egg_inventory_complete: Some(true),
        }
    }

    fn egg(name: &str, species: Option<f64>, external: Option<&str>) -> BackupEgg {
        BackupEgg {
            pet_name: name.into(),
            species_pet_id: species,
            external_egg_id: external.map(ToString::to_string),
            ..Default::default()
        }
    }

    fn sample_egg() -> BackupEgg {
        BackupEgg {
            pet_name: "菊花梨".into(),
            weight_grams: 2320.0,
            source_type: Some("交换".into()),
            is_ordinary: Some(true),
            ..egg("菊花梨", Some(3227.0), Some("887"))
        }
    }

    #[test]
    fn real_instance_ids_and_classification_survive() {
        let result = inventory_from_snapshot(&snapshot(vec![sample_egg()]), "cloud-me");
        assert!(result.complete);
        let egg = &result.eggs[0];
        assert_eq!(egg.id, "[\"uid:1001\",\"887\"]");
        assert_eq!(egg.account_id, "cloud-me");
        assert_eq!(egg.game_account_key, "uid:1001");
        assert_eq!(egg.egg_game_id, 3227);
        assert_eq!(egg.provenance, EggProvenance::External);
        assert_eq!(egg.nature, "");
        assert_eq!(egg.body, "满体重");
        assert_eq!(egg.kind, CapturedEggKind::Ordinary);
        assert_eq!(egg.confidence, "system");
        assert_eq!(egg.status, "available");
        assert!(!egg.listed);
        assert!(egg.special_category.is_none());
    }

    #[test]
    fn special_variants_are_excluded_by_every_signal() {
        let base = egg("蛋", None, None);
        assert_eq!(
            captured_egg_kind(&BackupEgg {
                is_shiny: Some(true),
                ..base.clone()
            }),
            CapturedEggKind::Shiny
        );
        assert_eq!(
            captured_egg_kind(&BackupEgg {
                precious_egg_type: Some(2.0),
                ..base.clone()
            }),
            CapturedEggKind::Shiny
        );
        assert_eq!(
            captured_egg_kind(&BackupEgg {
                special_egg_conf_id: Some(15.0),
                ..base.clone()
            }),
            CapturedEggKind::Special
        );
        assert_eq!(
            captured_egg_kind(&BackupEgg {
                is_ordinary: Some(false),
                ..base.clone()
            }),
            CapturedEggKind::Special
        );
        assert_eq!(captured_egg_kind(&base), CapturedEggKind::Ordinary);
    }

    #[test]
    fn missing_identity_never_invents_data_and_makes_incomplete() {
        let result = inventory_from_snapshot(
            &snapshot(vec![BackupEgg {
                weight_grams: 10.0,
                ..egg("未知蛋", None, None)
            }]),
            "me",
        );
        assert!(result.eggs.is_empty());
        assert!(!result.complete);
        assert_eq!(result.unresolved_count, 1);
    }

    #[test]
    fn duplicate_instance_counts_unresolved_once_kept_first() {
        let mut first = sample_egg();
        first.external_egg_id = Some("same".into());
        let second = first.clone();
        let result = inventory_from_snapshot(&snapshot(vec![first, second]), "a");
        assert_eq!(result.eggs.len(), 1);
        assert_eq!(result.unresolved_count, 1);
        assert!(!result.complete);
    }

    #[test]
    fn nest_source_is_self_bred_and_exchange_is_external() {
        let mut nest = sample_egg();
        nest.source_type = Some("巢穴".into());
        nest.external_egg_id = Some("nest-1".into());
        let mut trade = sample_egg();
        trade.source_type = Some("交换".into());
        trade.external_egg_id = Some("trade-1".into());
        let result = inventory_from_snapshot(&snapshot(vec![nest, trade]), "a");
        assert_eq!(
            result
                .eggs
                .iter()
                .map(|egg| egg.provenance)
                .collect::<Vec<_>>(),
            vec![EggProvenance::SelfBred, EggProvenance::External]
        );
    }

    #[test]
    fn all_source_types_map_to_three_provenances() {
        let sources = ["巢穴", "交换", "赠送", "普通", "活动", "首领", "特殊"];
        let eggs: Vec<BackupEgg> = sources
            .iter()
            .enumerate()
            .map(|(index, source)| {
                let mut item = sample_egg();
                item.source_type = Some((*source).into());
                item.external_egg_id = Some(format!("e-{index}"));
                item.is_ordinary = Some(true);
                item
            })
            .collect();
        let result = inventory_from_snapshot(&snapshot(eggs), "a");
        assert_eq!(
            result
                .eggs
                .iter()
                .map(|egg| egg.provenance)
                .collect::<Vec<_>>(),
            vec![
                EggProvenance::SelfBred,
                EggProvenance::External,
                EggProvenance::External,
                EggProvenance::Unknown,
                EggProvenance::Unknown,
                EggProvenance::Unknown,
                EggProvenance::Unknown,
            ]
        );
    }

    #[test]
    fn weight_grams_determines_body_grade_with_game_thresholds() {
        let mut full = sample_egg();
        full.weight_grams = 2320.0;
        full.external_egg_id = Some("1".into());
        full.source_type = None;
        let mut big = full.clone();
        big.external_egg_id = Some("2".into());
        big.weight_grams = 2303.0;
        let result = inventory_from_snapshot(&snapshot(vec![full, big]), "a");
        assert_eq!(
            result
                .eggs
                .iter()
                .map(|egg| egg.body.as_str())
                .collect::<Vec<_>>(),
            vec!["满体重", "大块头"]
        );
    }

    #[test]
    fn obtained_time_is_trimmed_and_only_forwarded_when_parsable() {
        let mut valid = sample_egg();
        valid.obtained_at = " 2026-11-17T22:31:00Z ".into();
        let mut empty = sample_egg();
        empty.obtained_at = String::new();
        empty.external_egg_id = Some("2".into());
        let mut bad = sample_egg();
        bad.obtained_at = "不是时间".into();
        bad.external_egg_id = Some("3".into());
        let result = inventory_from_snapshot(&snapshot(vec![valid, empty, bad]), "a");
        assert_eq!(
            result.eggs[0].obtained_at.as_deref(),
            Some("2026-11-17T22:31:00Z")
        );
        assert_eq!(result.eggs[1].obtained_at, None);
        assert_eq!(result.eggs[2].obtained_at, None);
    }

    #[test]
    fn measurements_flags_and_shiny_category_are_forwarded() {
        let mut raw = sample_egg();
        raw.pet_name = "异色粉粉星".into();
        raw.species_pet_id = Some(3198.0);
        raw.external_egg_id = Some("2".into());
        raw.weight_grams = 900.0;
        raw.obtained_at = "2026-11-17T22:31:00Z".into();
        raw.height_cm = Some(23.0);
        raw.is_shiny = Some(true);
        raw.source_type = Some("活动".into());
        raw.activity_egg_type = Some("赛季异色活动蛋".into());
        let result = inventory_from_snapshot(&snapshot(vec![raw]), "a");
        let egg = &result.eggs[0];
        assert_eq!(egg.kind, CapturedEggKind::Shiny);
        assert_eq!(
            egg.special_category,
            Some(CapturedEggSpecialCategory::Shiny)
        );
        assert_eq!(egg.height_cm, Some(23.0));
        assert_eq!(egg.weight_grams, 900.0);
        assert_eq!(egg.activity_egg_type.as_deref(), Some("赛季异色活动蛋"));
    }

    #[test]
    fn incubating_markers_are_forwarded_only_when_present() {
        let mut first = sample_egg();
        first.external_egg_id = Some("4793".into());
        first.obtained_at = "2026-12-14T06:49:18.000Z".into();
        first.source_type = Some("巢穴".into());
        first.incubating = Some(true);
        first.hatch_remaining_seconds = Some(86076.0);
        first.incubator_placed_at = Some(1797433002.0);
        let mut second = sample_egg();
        second.external_egg_id = Some("4777".into());
        second.source_type = Some("巢穴".into());
        let result = inventory_from_snapshot(&snapshot(vec![first, second]), "a");
        assert_eq!(result.eggs[0].incubating, Some(true));
        assert_eq!(result.eggs[0].hatch_remaining_seconds, Some(86076.0));
        assert_eq!(result.eggs[0].incubator_placed_at, Some(1797433002.0));
        assert_eq!(result.eggs[1].incubating, None);
    }

    #[test]
    fn listed_matching_excludes_shiny_special_and_incubating() {
        let mut ordinary = sample_egg();
        ordinary.external_egg_id = Some("1".into());
        let mut shiny = sample_egg();
        shiny.external_egg_id = Some("2".into());
        shiny.is_shiny = Some(true);
        let mut incubating = sample_egg();
        incubating.external_egg_id = Some("3".into());
        incubating.incubating = Some(true);
        let mut not_listed = sample_egg();
        not_listed.external_egg_id = Some("4".into());
        let mut result = inventory_from_snapshot(
            &snapshot(vec![ordinary, shiny, incubating, not_listed]),
            "a",
        );
        result.eggs[0].listed = true;
        result.eggs[1].listed = true;
        result.eggs[2].listed = true;
        let listed = listed_matching_eggs(&result.eggs);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, "[\"uid:1001\",\"1\"]");
    }
}

#[cfg(test)]
#[test]
fn recognizes_new_activity_shiny_item() {
    let mut egg = BackupEgg::default();
    egg.item_conf_id = Some(420009.);
    assert_eq!(
        serde_json::json!(captured_egg_kind(&egg)),
        serde_json::json!("shiny")
    );
}
