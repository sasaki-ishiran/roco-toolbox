//! 性别比例门（对应 `src/domain/genderRatio.ts`，2026-11-18 用户口径）。
//!
//! 1. 种公路线：0 公（0:10）和少公（2:8）不参与；8:2 公多，保留。
//! 2. 母本路线：只排除 0 母（10:0）；8:2 母少仍参与，只是概率被稀释。
//! 3. 图鉴缺性别比例的物种按 5:5 处理。

use serde::{Deserialize, Serialize};

use crate::species::Species;

/// 目标性别（JSON 序列化为「公」/「母」，并接受 male/female 输入）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Gender {
    #[serde(rename = "公", alias = "male", alias = "Male")]
    Male,
    #[serde(rename = "母", alias = "female", alias = "Female")]
    Female,
}

/// 标准比例：5:5。
const BASELINE_SHARE: f64 = 0.5;
/// 出目标性别 ≤ 2/10 视为「少」，不进对应路线。
const SCARCE_MAX_SHARE: f64 = 0.2;

/// 出某个性别的比例（0~1）。缺 `genderRatio` 或 male+female ≤ 0 时按 5:5。
pub fn gender_share_of(species: Option<&Species>, gender: Gender) -> f64 {
    let Some(ratio) = species.and_then(|s| s.gender_ratio.as_ref()) else {
        return BASELINE_SHARE;
    };
    if ratio.male + ratio.female <= 0.0 {
        return BASELINE_SHARE;
    }
    let share = match gender {
        Gender::Male => ratio.male,
        Gender::Female => ratio.female,
    };
    share / (ratio.male + ratio.female)
}

/// 这条路线是否可能产出目标性别。
/// - 种公：`maleCapable === false` 直接排除；否则出公需 > 2/10。
/// - 母本：出母需 > 0。
pub fn can_produce_gender(species: Option<&Species>, gender: Gender) -> bool {
    if gender == Gender::Male && species.and_then(|s| s.male_capable) == Some(false) {
        return false;
    }
    let share = gender_share_of(species, gender);
    match gender {
        Gender::Male => share > SCARCE_MAX_SHARE,
        Gender::Female => share > 0.0,
    }
}

/// 性别折算系数（相对 1:1）：5:5 / 缺数据 = 1，8:2 出公 1.6、出母 0.4。
pub fn gender_factor_of(species: Option<&Species>, gender: Gender) -> f64 {
    gender_share_of(species, gender) / BASELINE_SHARE
}

/// 是否「非标准比例」，界面据此决定要不要显示折算提示。
pub fn is_skewed_gender(species: Option<&Species>) -> bool {
    let Some(ratio) = species.and_then(|s| s.gender_ratio.as_ref()) else {
        return false;
    };
    ratio.male != ratio.female
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::species::GenderRatio;

    fn mk(game_id: u32, male: Option<f64>, female: Option<f64>) -> Species {
        let ratio = match (male, female) {
            (Some(m), f) => Some(GenderRatio {
                male: m,
                female: f.unwrap_or(0.0),
            }),
            (None, _) => None,
        };
        Species {
            key: format!("k{game_id}"),
            game_id,
            name: format!("种{game_id}"),
            gender_ratio: ratio,
            ..Species::default()
        }
    }

    fn close(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-12, "{a} != {b}");
    }

    #[test]
    fn baseline_5_5() {
        let pet = mk(1, Some(5.0), Some(5.0));
        close(gender_share_of(Some(&pet), Gender::Male), 0.5);
        close(gender_factor_of(Some(&pet), Gender::Male), 1.0);
        close(gender_factor_of(Some(&pet), Gender::Female), 1.0);
        assert!(!is_skewed_gender(Some(&pet)));
    }

    #[test]
    fn skewed_8_2() {
        let pet = mk(2, Some(8.0), Some(2.0));
        close(gender_factor_of(Some(&pet), Gender::Male), 1.6);
        close(gender_factor_of(Some(&pet), Gender::Female), 0.4);
        assert!(can_produce_gender(Some(&pet), Gender::Male));
        assert!(can_produce_gender(Some(&pet), Gender::Female));
        assert!(is_skewed_gender(Some(&pet)));
    }

    #[test]
    fn pure_female_cannot_be_stud() {
        let pet = mk(3, Some(0.0), Some(10.0));
        assert!(!can_produce_gender(Some(&pet), Gender::Male));
        assert!(can_produce_gender(Some(&pet), Gender::Female));
    }

    #[test]
    fn scarce_male_cannot_be_stud() {
        let pet = mk(4, Some(2.0), Some(8.0));
        assert!(!can_produce_gender(Some(&pet), Gender::Male));
        assert!(can_produce_gender(Some(&pet), Gender::Female));
    }

    #[test]
    fn pure_male_cannot_be_mother() {
        let pet = mk(5, Some(10.0), Some(0.0));
        assert!(can_produce_gender(Some(&pet), Gender::Male));
        assert!(!can_produce_gender(Some(&pet), Gender::Female));
    }

    #[test]
    fn missing_ratio_defaults_5_5() {
        let pet = mk(6, None, None);
        close(gender_share_of(Some(&pet), Gender::Male), 0.5);
        close(gender_factor_of(Some(&pet), Gender::Female), 1.0);
        assert!(can_produce_gender(Some(&pet), Gender::Male));
        assert!(can_produce_gender(Some(&pet), Gender::Female));
        assert!(!is_skewed_gender(Some(&pet)));
    }

    #[test]
    fn male_capable_false_overrides_ratio() {
        let mut pet = mk(7, Some(8.0), Some(2.0));
        pet.male_capable = Some(false);
        assert!(!can_produce_gender(Some(&pet), Gender::Male));
        assert!(can_produce_gender(Some(&pet), Gender::Female));
    }

    #[test]
    fn zero_ratio_falls_back_to_5_5() {
        let pet = mk(8, Some(0.0), Some(0.0));
        close(gender_share_of(Some(&pet), Gender::Female), 0.5);
    }
}
