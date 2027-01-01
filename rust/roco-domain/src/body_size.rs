//! 成体体重/身高区间换算（对应 `src/shared/bodySize.js` 中备份解析用到的三个纯函数）。
//!
//! 口径与 TypeScript 逐项对齐：
//! - 奖牌：`<= small + 1e-9` 小不点、`>= big - 1e-9` 大块头（消除浮点边界误差）；
//! - 体重百分位：大块头阈值对应 98%、小不点阈值对应 2%，`Math.round(clamp(0,100,p)*100)/100`；
//! - 身高百分位：区间 `[min, max]` 米，`percent.toFixed(2)` 保留两位。

use crate::species::{SpeciesBodySize, SpeciesHeightSize};

fn positive(value: Option<f64>) -> bool {
    matches!(value, Some(v) if v.is_finite() && v > 0.0)
}

/// 体型奖牌（按体重判定）；无图鉴阈值或体重非法时返回空串。
pub fn body_medal_of(size: Option<SpeciesBodySize>, weight_kg: Option<f64>) -> String {
    let Some(size) = size else {
        return String::new();
    };
    if !positive(weight_kg) {
        return String::new();
    }
    let weight = weight_kg.unwrap_or(0.0);
    if weight <= size.small + 1e-9 {
        return "小不点".to_string();
    }
    if weight >= size.big - 1e-9 {
        return "大块头".to_string();
    }
    String::new()
}

/// 体重百分位（0~100，两位小数）；缺阈值、体重非正或区间非法时返回 `None`。
pub fn weight_percent_of(size: Option<SpeciesBodySize>, weight_kg: Option<f64>) -> Option<f64> {
    let size = size?;
    let weight = weight_kg?;
    if !weight.is_finite() || weight <= 0.0 {
        return None;
    }
    let span = (size.big - size.small) / 0.96;
    if !(span > 0.0) {
        return None;
    }
    let percent = ((weight - (size.small - span * 0.02)) / span) * 100.0;
    let clamped = percent.clamp(0.0, 100.0);
    Some((clamped * 100.0).round() / 100.0)
}

/// 身高百分位（0~100，两位小数）；缺区间、身高非正或区间非法时返回 `None`（判不了就不猜）。
pub fn height_percent_of(size: Option<SpeciesHeightSize>, height_cm: Option<f64>) -> Option<f64> {
    let size = size?;
    if !positive(height_cm) || !(size.max > size.min) {
        return None;
    }
    let height = height_cm.unwrap_or(0.0);
    let percent = ((height / 100.0 - size.min) / (size.max - size.min)) * 100.0;
    let clamped = percent.clamp(0.0, 100.0);
    // 模拟 JS `Number(x.toFixed(2))`：非负数四舍五入到两位小数（0.005 进位）。
    // toFixed rounds the exact binary input. Multiplication may turn a
    // value just below a half-cent into an apparent tie (0.015 -> 1.5).
    let scaled = clamped * 100.0;
    let cents = if scaled.fract() == 0.5 && clamped.mul_add(100.0, -scaled) < 0.0 {
        scaled.floor()
    } else {
        scaled.round()
    };
    Some(cents / 100.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(small: f64, big: f64) -> Option<SpeciesBodySize> {
        Some(SpeciesBodySize { small, big })
    }

    #[test]
    fn medal_thresholds_and_tolerance() {
        let s = body(2.862, 3.498);
        assert_eq!(body_medal_of(s, Some(2.862)), "小不点");
        assert_eq!(body_medal_of(s, Some(2.862 + 1e-10)), "小不点");
        assert_eq!(body_medal_of(s, Some(2.863)), "");
        assert_eq!(body_medal_of(s, Some(3.498)), "大块头");
        assert_eq!(body_medal_of(s, Some(3.497)), "");
        assert_eq!(body_medal_of(s, Some(0.0)), "");
        assert_eq!(body_medal_of(s, None), "");
        assert_eq!(body_medal_of(None, Some(5.0)), "");
    }

    #[test]
    fn weight_percent_matches_two_percent_thresholds() {
        let s = body(2.862, 3.498);
        assert_eq!(weight_percent_of(s, Some(2.862)), Some(2.0));
        assert_eq!(weight_percent_of(s, Some(3.498)), Some(98.0));
        assert_eq!(weight_percent_of(s, Some(1.0)), Some(0.0));
        assert_eq!(weight_percent_of(s, Some(100.0)), Some(100.0));
        assert_eq!(weight_percent_of(s, Some(0.0)), None);
        assert_eq!(weight_percent_of(s, None), None);
        assert_eq!(weight_percent_of(body(5.0, 5.0), Some(5.0)), None);
        assert_eq!(weight_percent_of(None, Some(3.0)), None);
    }

    #[test]
    fn height_percent_two_decimal_rounding() {
        let s = Some(SpeciesHeightSize { min: 0.5, max: 1.0 });
        assert_eq!(height_percent_of(s, Some(100.0)), Some(100.0));
        assert_eq!(height_percent_of(s, Some(50.0)), Some(0.0));
        assert_eq!(height_percent_of(s, Some(75.0)), Some(50.0));
        assert_eq!(height_percent_of(s, Some(60.0)), Some(20.0));
        assert_eq!(height_percent_of(s, Some(42.0)), Some(0.0));
        assert_eq!(height_percent_of(s, Some(0.0)), None);
        assert_eq!(height_percent_of(s, None), None);
        assert_eq!(height_percent_of(None, Some(60.0)), None);
        assert_eq!(
            height_percent_of(Some(SpeciesHeightSize { min: 1.0, max: 1.0 }), Some(100.0)),
            None
        );
    }
}
