//! 物种条目与显示名（对应 `src/domain/types.ts` 的最小字段 + `src/domain/speciesName.ts`）。

use serde::{Deserialize, Serialize};

/// 图鉴里某物种的性别比例（10 分制，male + female = 10，5:5 是标准比）。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct GenderRatio {
    pub male: f64,
    pub female: f64,
}

/// 种族值六围（推荐算法兜底用）。
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PetStats {
    pub hp: f64,
    pub atk: f64,
    pub def: f64,
    pub spa: f64,
    pub spd: f64,
    pub spe: f64,
}

/// 图鉴成体体重阈值（kg）：`<= small` 小不点、`>= big` 大块头。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct SpeciesBodySize {
    pub small: f64,
    pub big: f64,
}

/// 图鉴身高区间（米）：`min` 对应 0%、`max` 对应 100%。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct SpeciesHeightSize {
    pub min: f64,
    pub max: f64,
}

/// 领域内核关心的物种图鉴字段（其余图鉴字段保留在原 TypeScript / JSON 数据中）。
///
/// 字段同时接受 camelCase（原 TS JSON）与 snake_case。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Species {
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub game_id: u32,
    #[serde(default)]
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub form: Option<String>,
    #[serde(
        default,
        alias = "official_name",
        skip_serializing_if = "Option::is_none"
    )]
    pub official_name: Option<String>,
    #[serde(
        default,
        alias = "male_capable",
        skip_serializing_if = "Option::is_none"
    )]
    pub male_capable: Option<bool>,
    #[serde(
        default,
        alias = "gender_ratio",
        skip_serializing_if = "Option::is_none"
    )]
    pub gender_ratio: Option<GenderRatio>,
    /// 图鉴号（如 `001`）；运行时搜索索引用。
    #[serde(default)]
    pub number: String,
    /// 可孵蛋蛋组（1 是「未发现」，2~15 可孵蛋）。
    #[serde(default, alias = "egg_groups")]
    pub egg_groups: Vec<i32>,
    /// 该形态归属哪颗蛋（蛋物种的 gameId）；`None` = 无蛋血脉（首领形态等）。
    #[serde(
        default,
        alias = "egg_game_id",
        skip_serializing_if = "Option::is_none"
    )]
    pub egg_game_id: Option<u32>,
    /// 图鉴是否登记了可异色形态（缺失时按「未知」处理）。
    #[serde(default, alias = "has_shiny", skip_serializing_if = "Option::is_none")]
    pub has_shiny: Option<bool>,
    /// 首领进化标记（新版 wiki）。
    #[serde(
        default,
        alias = "is_lord_evolution",
        skip_serializing_if = "Option::is_none"
    )]
    pub is_lord_evolution: Option<bool>,
    /// 形态级进化链 id；搜索/异色血缘按它聚合。
    #[serde(
        default,
        alias = "evolution_id",
        skip_serializing_if = "Option::is_none"
    )]
    pub evolution_id: Option<String>,
    /// 进化阶段（越高越靠后）；缺失按 0 处理。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stage: Option<i32>,
    /// 种族值；缺图鉴推荐时用于兜底推荐性格。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stats: Option<PetStats>,
    /// 图鉴的 PVP 推荐性格（top2）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recommended_natures: Option<Vec<String>>,
    /// 按进化分支最终形态汇总好的「蛋推荐性格」。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub egg_recommended_natures: Option<Vec<String>>,
    /// 图鉴成体体重阈值（旧抓包/备份解析按它补算体型奖牌与体重百分位）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body_size: Option<SpeciesBodySize>,
    /// 图鉴身高区间（按抓包 `heightCm` 补算身高百分位）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height_size: Option<SpeciesHeightSize>,
}

/// 物种显示名：官方名优先；没有则 `名字_形态`；无形态就是物种名；查不到退回兜底。
///
/// 与原 TS 一致：空字符串按「没有」处理（JS 真值语义）。
pub fn species_display_name(entry: Option<&Species>, fallback: &str) -> String {
    let Some(entry) = entry else {
        return fallback.to_string();
    };
    if let Some(official) = entry.official_name.as_deref().filter(|s| !s.is_empty()) {
        return official.to_string();
    }
    match entry.form.as_deref().filter(|s| !s.is_empty()) {
        Some(form) => format!("{}_{}", entry.name, form),
        None => entry.name.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(over: impl FnOnce(&mut Species)) -> Species {
        let mut species = Species {
            key: "k".into(),
            game_id: 1,
            name: "雪绒鸟".into(),
            ..Species::default()
        };
        over(&mut species);
        species
    }

    #[test]
    fn official_name_wins() {
        let s = entry(|s| {
            s.form = Some("夏天的样子".into());
            s.official_name = Some("雪绒鸟_夏天的样子".into());
        });
        assert_eq!(species_display_name(Some(&s), "兜底"), "雪绒鸟_夏天的样子");
    }

    #[test]
    fn official_name_may_differ_from_form_text() {
        let s = entry(|s| {
            s.name = "地鼠".into();
            s.form = Some("储水时的样子".into());
            s.official_name = Some("地鼠_储水期的样子".into());
        });
        assert_eq!(species_display_name(Some(&s), "兜底"), "地鼠_储水期的样子");
    }

    #[test]
    fn official_name_may_drop_form_suffix() {
        let s = entry(|s| {
            s.name = "护主犬".into();
            s.form = Some("本来的样子".into());
            s.official_name = Some("护主犬".into());
        });
        assert_eq!(species_display_name(Some(&s), "兜底"), "护主犬");
    }

    #[test]
    fn falls_back_to_name_form_join() {
        let s = entry(|s| s.form = Some("秋天的样子".into()));
        assert_eq!(species_display_name(Some(&s), "兜底"), "雪绒鸟_秋天的样子");
    }

    #[test]
    fn without_form_uses_name() {
        assert_eq!(species_display_name(Some(&entry(|_| {})), "兜底"), "雪绒鸟");
    }

    #[test]
    fn missing_entry_uses_fallback() {
        assert_eq!(species_display_name(None, "未知精灵"), "未知精灵");
    }

    #[test]
    fn deserializes_ts_json_camel_case() {
        let s: Species = serde_json::from_str(
            r#"{"key":"k","gameId":7,"name":"地鼠","number":"007","officialName":"地鼠_储水期的样子","maleCapable":false,"genderRatio":{"male":8,"female":2},"eggGroups":[2,5],"eggGameId":7,"hasShiny":true,"isLordEvolution":false,"evolutionId":"evo_7"}"#,
        )
        .unwrap();
        assert_eq!(s.game_id, 7);
        assert_eq!(s.official_name.as_deref(), Some("地鼠_储水期的样子"));
        assert_eq!(s.male_capable, Some(false));
        assert_eq!(s.number, "007");
        assert_eq!(s.egg_groups, vec![2, 5]);
        assert_eq!(s.egg_game_id, Some(7));
        assert_eq!(s.has_shiny, Some(true));
        assert_eq!(s.is_lord_evolution, Some(false));
        assert_eq!(s.evolution_id.as_deref(), Some("evo_7"));
        assert_eq!(
            s.gender_ratio,
            Some(GenderRatio {
                male: 8.0,
                female: 2.0
            })
        );
    }
}
