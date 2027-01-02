//! 蛋重区间（对应 `src/domain/eggWeight.ts`）。
//!
//! 数据来自 `src/data/eggWeights.json`（构建时 `include_str!` 内嵌，无运行时 I/O）。
//! 交付目标取区间上下限 `max` / `min`：满体重 = 最大蛋重、零体重 = 最小蛋重；
//! 不使用 `big` / `small` 实测值。

use std::collections::HashMap;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

/// 一条蛋重区间记录（按蛋物种名索引）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EggWeightEntry {
    pub min: f64,
    pub max: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub small: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub big: Option<f64>,
}

/// 交付蛋重的方向。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EggWeightKind {
    Max,
    Min,
}

/// 一条需求应交付的蛋重（kg）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RequiredEggWeight {
    pub kind: EggWeightKind,
    pub weight: f64,
}

static TABLE: OnceLock<HashMap<String, EggWeightEntry>> = OnceLock::new();

fn table() -> &'static HashMap<String, EggWeightEntry> {
    TABLE.get_or_init(|| {
        serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../src/data/eggWeights.json"
        )))
        .expect("src/data/eggWeights.json 必须是合法的蛋重表")
    })
}

/// 蛋物种名（不含形态后缀）→ 蛋重区间；空名或查不到返回 `None`。
///
/// 与 TS 相同：`name.split('_')[0]` 去掉形态后缀（如 `火花_春节的样子` → `火花`）。
pub fn egg_weight_of(name: Option<&str>) -> Option<&'static EggWeightEntry> {
    let name = name.filter(|value| !value.is_empty())?;
    let key = name.split('_').next().unwrap_or("");
    table().get(key)
}

/// 这条需求要交付的蛋重（kg）：满体重 = 区间上限、零体重 = 区间下限；
/// 其他体型或查不到数据时返回 `None`。
pub fn required_egg_weight(body: &str, name: Option<&str>) -> Option<RequiredEggWeight> {
    if body != "满体重" && body != "零体重" {
        return None;
    }
    let entry = egg_weight_of(name)?;
    let (kind, weight) = if body == "满体重" {
        (EggWeightKind::Max, entry.max)
    } else {
        (EggWeightKind::Min, entry.min)
    };
    if !weight.is_finite() {
        return None;
    }
    Some(RequiredEggWeight { kind, weight })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_range_and_shape_suffix_is_ignored() {
        let entry = egg_weight_of(Some("火花")).expect("火花 should exist");
        assert_eq!(
            entry,
            &EggWeightEntry {
                min: 2.66,
                max: 3.4,
                small: Some(2.675),
                big: Some(3.385),
            }
        );
        assert_eq!(
            egg_weight_of(Some("火花_春节的样子")).and_then(|e| e.big),
            Some(3.385)
        );
        assert!(egg_weight_of(Some("还没收录的蛋")).is_none());
        assert!(egg_weight_of(None).is_none());
        assert!(egg_weight_of(Some("")).is_none());
    }

    #[test]
    fn required_weight_uses_interval_bounds_only_for_extreme_bodies() {
        assert_eq!(
            required_egg_weight("满体重", Some("火花")),
            Some(RequiredEggWeight {
                kind: EggWeightKind::Max,
                weight: 3.4
            })
        );
        assert_eq!(
            required_egg_weight("零体重", Some("火花")),
            Some(RequiredEggWeight {
                kind: EggWeightKind::Min,
                weight: 2.66
            })
        );
        assert!(required_egg_weight("大块头", Some("火花")).is_none());
        assert!(required_egg_weight("满体重", Some("还没收录的蛋")).is_none());
    }

    #[test]
    fn reads_bound_values_for_another_species() {
        assert_eq!(
            required_egg_weight("满体重", Some("水蓝蓝")).map(|value| value.weight),
            Some(1.36)
        );
        assert_eq!(
            required_egg_weight("零体重", Some("水蓝蓝")).map(|value| value.weight),
            Some(0.998)
        );
    }
}
