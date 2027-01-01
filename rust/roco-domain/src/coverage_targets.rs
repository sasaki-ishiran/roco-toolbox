//! 覆盖矩阵的筛选与槽位展开（对应 `src/domain/coverageTargets.ts`）。
//!
//! 槽位 = 蛋组 × 性格 × 档位：
//! - 蛋组：14 个可孵蛋组（2..=15）；
//! - 性格：`recommended`（默认，每组推荐）/ `eight`（八大性格）/ `custom`（全局自选）/
//!   `six`（异色六大增益类）/ `face`（异色表情），后两者按分组归并展示；
//! - 档位：单牌模式只追踪选中的单奖牌；其余模式用 `grades` 展开。

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::pet_filters::{
    is_single_medal, PetGrade, SingleMedal, TargetGrade, TargetMode, DEFAULT_SINGLE_MEDAL,
};
use crate::stud_coverage::{CoverageSlot, TargetNature};

/// 覆盖矩阵的性格模式。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoverageNatureMode {
    /// 推荐性格（默认）：每个蛋组各取推荐前 3。
    #[default]
    Recommended,
    /// 八大性格：固定追踪 8 个通用热门性格。
    Eight,
    /// 自选性格：所有蛋组共用勾选的性格。
    Custom,
    /// 六大类：按异色六种增益类分组。
    Six,
    /// 表情：按异色表情分组。
    Face,
}

impl CoverageNatureMode {
    pub fn as_str(self) -> &'static str {
        match self {
            CoverageNatureMode::Recommended => "recommended",
            CoverageNatureMode::Eight => "eight",
            CoverageNatureMode::Custom => "custom",
            CoverageNatureMode::Six => "six",
            CoverageNatureMode::Face => "face",
        }
    }
}

/// 种公页 / 条件筛选的性格模式选项（固定展示顺序）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CoverageNatureModeOption {
    pub value: CoverageNatureMode,
    pub label: &'static str,
    pub hint: &'static str,
}

pub const COVERAGE_NATURE_MODES: [CoverageNatureModeOption; 5] = [
    CoverageNatureModeOption {
        value: CoverageNatureMode::Recommended,
        label: "推荐性格",
        hint: "每个蛋组各取推荐前 3 个性格",
    },
    CoverageNatureModeOption {
        value: CoverageNatureMode::Eight,
        label: "八大性格",
        hint: "固定追踪 8 个通用热门性格",
    },
    CoverageNatureModeOption {
        value: CoverageNatureMode::Custom,
        label: "自选性格",
        hint: "所有蛋组共用你勾选的性格",
    },
    CoverageNatureModeOption {
        value: CoverageNatureMode::Six,
        label: "六大类",
        hint: "按异色六种增益类分组：同类内任一性格都算命中",
    },
    CoverageNatureModeOption {
        value: CoverageNatureMode::Face,
        label: "表情",
        hint: "按异色表情分组：同表情内任一性格都算命中",
    },
];

/// 矩阵的一列如何归并（六类 / 表情时使用）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NatureColumnGroup {
    pub label: String,
    pub natures: Vec<String>,
}

/// 异色六种增益类的原始常量（`shinyCollection.ts` 的 `SHINY_NATURE_TYPES`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ShinyNatureTypeDef {
    pub key: &'static str,
    pub label: &'static str,
    pub preferred: &'static str,
    pub natures: &'static [&'static str],
}

pub const SHINY_NATURE_TYPES: [ShinyNatureTypeDef; 6] = [
    ShinyNatureTypeDef {
        key: "atk",
        label: "物攻",
        preferred: "固执",
        natures: &["大胆", "固执", "调皮", "勇敢", "逞强"],
    },
    ShinyNatureTypeDef {
        key: "def",
        label: "物防",
        preferred: "天真",
        natures: &["稳重", "天真", "懒散", "悠闲", "坦率"],
    },
    ShinyNatureTypeDef {
        key: "spa",
        label: "魔攻",
        preferred: "聪明",
        natures: &["聪明", "专注", "偏执", "冷静", "理性"],
    },
    ShinyNatureTypeDef {
        key: "spd",
        label: "魔防",
        preferred: "警惕",
        natures: &["警惕", "温顺", "害羞", "慎重", "焦虑"],
    },
    ShinyNatureTypeDef {
        key: "spe",
        label: "速度",
        preferred: "胆小",
        natures: &["胆小", "急躁", "开朗", "莽撞", "热情"],
    },
    ShinyNatureTypeDef {
        key: "hp",
        label: "生命",
        preferred: "沉默",
        natures: &["沉默", "忧郁", "平和", "粗心", "踏实"],
    },
];

/// 异色表情分组（`shinyCollection.ts` 的 `SHINY_FACES`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ShinyFaceDef {
    pub key: &'static str,
    pub label: &'static str,
    pub natures: &'static [&'static str],
}

pub const SHINY_FACES: [ShinyFaceDef; 4] = [
    ShinyFaceDef {
        key: "sad",
        label: "伤心",
        natures: &["胆小"],
    },
    ShinyFaceDef {
        key: "angry",
        label: "生气",
        natures: &["急躁"],
    },
    ShinyFaceDef {
        key: "happy",
        label: "开心",
        natures: &["开朗", "天真"],
    },
    ShinyFaceDef {
        key: "eyes",
        label: "闭眼",
        natures: &["悠闲", "懒散"],
    },
];

/// 既有「八大性格」口径（与 `SHINY_EIGHT_NATURES` 一致）。
pub const SHINY_EIGHT_NATURES: [&str; 8] = [
    "固执", "平和", "开朗", "沉默", "聪明", "胆小", "踏实", "急躁",
];

/// 4 个档位，顺序与展示一致。
pub const ALL_GRADES: [PetGrade; 4] = PetGrade::ALL;

/// 默认只追「大婉」（双牌）。
pub const DEFAULT_GRADES: [PetGrade; 1] = [PetGrade::DaWan];

/// 14 个可孵蛋组（id 2..=15；1 是「未发现」，不可孵蛋）。
pub const ALL_EGG_GROUP_IDS: [u32; 14] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/// 覆盖矩阵的筛选条件。字段与 TS `CoverageFilter` 一致（`singleMedal` 可缺省）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageFilter {
    pub group_ids: Vec<u32>,
    /// 每个蛋组选中的性格名（推荐模式用；聚合/自选模式忽略）。
    pub natures_by_group: BTreeMap<u32, Vec<String>>,
    pub grades: Vec<PetGrade>,
    /// 单牌模式下用图标单选的单奖牌目标；旧数据 / 其它模式可缺省。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub single_medal: Option<SingleMedal>,
    #[serde(default)]
    pub nature_mode: CoverageNatureMode,
    #[serde(default)]
    pub custom_natures: Vec<String>,
}

/// 性格池的一项（id + 名称）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NaturePoolEntry {
    pub id: i64,
    pub name: String,
}

/// 矩阵的一列如何归并（六类 / 表情时使用；其余模式为 `None` = 一个性格一列）。
pub fn coverage_nature_groups(mode: CoverageNatureMode) -> Option<Vec<NatureColumnGroup>> {
    match mode {
        CoverageNatureMode::Six => Some(
            SHINY_NATURE_TYPES
                .iter()
                .map(|item| NatureColumnGroup {
                    label: item.label.to_string(),
                    natures: item.natures.iter().map(|n| n.to_string()).collect(),
                })
                .collect(),
        ),
        CoverageNatureMode::Face => Some(
            SHINY_FACES
                .iter()
                .map(|item| NatureColumnGroup {
                    label: item.label.to_string(),
                    natures: item.natures.iter().map(|n| n.to_string()).collect(),
                })
                .collect(),
        ),
        _ => None,
    }
}

fn dedupe_names(names: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for name in names {
        if seen.insert(name.clone()) {
            out.push(name);
        }
    }
    out
}

/// 每个蛋组的推荐性格：先给 2..=15 每组空 vec，再按 `target_natures` 输入顺序追加。
pub fn group_recommended_natures(target_natures: &[TargetNature]) -> BTreeMap<u32, Vec<String>> {
    let mut by_group: BTreeMap<u32, Vec<String>> = BTreeMap::new();
    for group_id in ALL_EGG_GROUP_IDS {
        by_group.insert(group_id, Vec::new());
    }
    for target in target_natures {
        by_group
            .entry(target.group_id)
            .or_default()
            .push(target.name.clone());
    }
    by_group
}

/// 默认筛选：蛋组全选、每蛋组取推荐、档位只勾「大婉」、性格走「推荐模式」。
pub fn build_default_filter(target_natures: &[TargetNature]) -> CoverageFilter {
    CoverageFilter {
        group_ids: ALL_EGG_GROUP_IDS.to_vec(),
        natures_by_group: group_recommended_natures(target_natures),
        grades: DEFAULT_GRADES.to_vec(),
        single_medal: Some(DEFAULT_SINGLE_MEDAL),
        nature_mode: CoverageNatureMode::Recommended,
        custom_natures: Vec::new(),
    }
}

/// 把筛选条件展开成覆盖矩阵的槽位。
///
/// `mode == TargetMode::Single` 时只生成选中的单奖牌槽位（`single_medal` 缺失/非法时退回
/// [`DEFAULT_SINGLE_MEDAL`]）；其余模式按 `filter.grades` 展开。
pub fn build_coverage_slots(
    filter: &CoverageFilter,
    nature_pool: &[NaturePoolEntry],
    mode: TargetMode,
) -> Vec<CoverageSlot> {
    let nature_id_by_name: HashMap<&str, i64> = nature_pool
        .iter()
        .map(|entry| (entry.name.as_str(), entry.id))
        .collect();
    let pool_names: Vec<String> = nature_pool.iter().map(|entry| entry.name.clone()).collect();
    let grouped_natures: Option<Vec<String>> = coverage_nature_groups(filter.nature_mode)
        .map(|groups| dedupe_names(groups.into_iter().flat_map(|item| item.natures)));

    let target_grades: Vec<TargetGrade> = if mode == TargetMode::Single {
        vec![filter
            .single_medal
            .map(TargetGrade::Single)
            .filter(|grade| is_single_medal(*grade))
            .unwrap_or(TargetGrade::Single(DEFAULT_SINGLE_MEDAL))]
    } else {
        filter
            .grades
            .iter()
            .copied()
            .map(TargetGrade::from)
            .collect()
    };

    let mut slots = Vec::new();
    for &group_id in &filter.group_ids {
        let natures: Vec<String> = match filter.nature_mode {
            CoverageNatureMode::Custom => filter.custom_natures.clone(),
            CoverageNatureMode::Eight => pool_names.clone(),
            _ => match &grouped_natures {
                Some(names) => names.clone(),
                None => filter
                    .natures_by_group
                    .get(&group_id)
                    .cloned()
                    .unwrap_or_default(),
            },
        };
        for nature_name in &natures {
            let nature_id = nature_id_by_name
                .get(nature_name.as_str())
                .copied()
                .unwrap_or(0);
            for grade in &target_grades {
                slots.push(CoverageSlot {
                    group_id,
                    nature_id,
                    nature_name: nature_name.clone(),
                    grade: *grade,
                });
            }
        }
    }
    slots
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::PetGrade;

    fn pool() -> Vec<NaturePoolEntry> {
        vec![
            NaturePoolEntry {
                id: 2,
                name: "固执".to_string(),
            },
            NaturePoolEntry {
                id: 28,
                name: "平和".to_string(),
            },
            NaturePoolEntry {
                id: 23,
                name: "开朗".to_string(),
            },
            NaturePoolEntry {
                id: 22,
                name: "急躁".to_string(),
            },
        ]
    }

    fn targets() -> Vec<TargetNature> {
        vec![
            TargetNature {
                group_id: 2,
                nature_id: 2,
                name: "固执".to_string(),
            },
            TargetNature {
                group_id: 2,
                nature_id: 28,
                name: "平和".to_string(),
            },
            TargetNature {
                group_id: 2,
                nature_id: 23,
                name: "开朗".to_string(),
            },
            TargetNature {
                group_id: 5,
                nature_id: 23,
                name: "开朗".to_string(),
            },
        ]
    }

    #[test]
    fn egg_group_ids_are_14_breedable_groups() {
        assert_eq!(ALL_EGG_GROUP_IDS.len(), 14);
        assert_eq!(ALL_EGG_GROUP_IDS.iter().min(), Some(&2));
        assert_eq!(ALL_EGG_GROUP_IDS.iter().max(), Some(&15));
    }

    #[test]
    fn default_filter_uses_recommended_mode_and_dawan() {
        let filter = build_default_filter(&targets());
        assert_eq!(filter.group_ids.len(), 14);
        assert_eq!(filter.nature_mode, CoverageNatureMode::Recommended);
        assert_eq!(filter.natures_by_group[&2], vec!["固执", "平和", "开朗"]);
        assert!(filter.natures_by_group[&6].is_empty());
        assert_eq!(filter.grades, vec![PetGrade::DaWan]);
        assert_eq!(DEFAULT_GRADES.to_vec(), vec![PetGrade::DaWan]);
        assert_eq!(ALL_GRADES.len(), 4);
        assert_eq!(filter.single_medal, Some(DEFAULT_SINGLE_MEDAL));
        assert!(filter.custom_natures.is_empty());
    }

    #[test]
    fn eight_mode_expands_pool_across_all_groups() {
        let mut filter = build_default_filter(&targets());
        filter.nature_mode = CoverageNatureMode::Eight;
        let slots = build_coverage_slots(&filter, &pool(), TargetMode::Medal);
        assert_eq!(slots.len(), 14 * 4);
        assert_eq!(
            slots[0],
            CoverageSlot {
                group_id: 2,
                nature_id: 2,
                nature_name: "固执".to_string(),
                grade: TargetGrade::from(PetGrade::DaWan),
            }
        );
    }

    #[test]
    fn three_nature_modes_produce_expected_slots() {
        let mut eight = build_default_filter(&targets());
        eight.nature_mode = CoverageNatureMode::Eight;
        assert_eq!(
            build_coverage_slots(&eight, &pool(), TargetMode::Medal).len(),
            14 * 4
        );

        let recommended = build_default_filter(&targets());
        let slots = build_coverage_slots(&recommended, &pool(), TargetMode::Medal);
        assert_eq!(slots.len(), 4);
        assert_eq!(
            slots
                .iter()
                .map(|slot| slot.nature_name.as_str())
                .collect::<Vec<_>>(),
            vec!["固执", "平和", "开朗", "开朗"]
        );

        let mut custom = eight.clone();
        custom.nature_mode = CoverageNatureMode::Custom;
        custom.custom_natures = vec!["固执".to_string()];
        let slots = build_coverage_slots(&custom, &pool(), TargetMode::Medal);
        assert!(slots.iter().all(|slot| slot.nature_name == "固执"));
        assert_eq!(slots.len(), 14);
    }

    #[test]
    fn grades_expand_slots_multiplicatively() {
        let mut filter = build_default_filter(&targets());
        filter.nature_mode = CoverageNatureMode::Eight;
        filter.grades = ALL_GRADES.to_vec();
        let slots = build_coverage_slots(&filter, &pool(), TargetMode::Medal);
        assert_eq!(slots.len(), 14 * 4 * 4);
        let grades: HashSet<TargetGrade> = slots.iter().map(|slot| slot.grade).collect();
        assert_eq!(grades.len(), 4);
    }

    #[test]
    fn removing_a_group_stops_emitting_its_slots() {
        let mut filter = build_default_filter(&targets());
        filter.group_ids = vec![2];
        let slots = build_coverage_slots(&filter, &pool(), TargetMode::Medal);
        assert!(slots.iter().all(|slot| slot.group_id == 2));
        assert_eq!(slots.len(), 3);
    }

    #[test]
    fn single_mode_uses_selected_single_medal() {
        let mut filter = build_default_filter(&targets());
        filter.group_ids = vec![2];
        filter.single_medal = Some(SingleMedal::Plus100);
        let slots = build_coverage_slots(&filter, &pool(), TargetMode::Single);
        assert_eq!(slots.len(), 3);
        assert!(slots
            .iter()
            .all(|slot| slot.grade == TargetGrade::Single(SingleMedal::Plus100)));
        assert_eq!(slots[0].grade.as_str(), "+100");
    }

    #[test]
    fn single_mode_falls_back_to_default_medal_when_missing() {
        let mut filter = build_default_filter(&targets());
        filter.group_ids = vec![2];
        filter.single_medal = None;
        let slots = build_coverage_slots(&filter, &pool(), TargetMode::Single);
        assert_eq!(slots.len(), 3);
        assert!(slots
            .iter()
            .all(|slot| slot.grade == TargetGrade::Single(DEFAULT_SINGLE_MEDAL)));
    }

    #[test]
    fn unknown_nature_name_gets_zero_id() {
        let mut filter = build_default_filter(&[]);
        filter.group_ids = vec![2];
        filter.grades = DEFAULT_GRADES.to_vec();
        filter.nature_mode = CoverageNatureMode::Recommended;
        filter
            .natures_by_group
            .insert(2, vec!["不存在的性格".to_string()]);
        let slots = build_coverage_slots(&filter, &pool(), TargetMode::Medal);
        assert_eq!(slots[0].nature_id, 0);
        assert_eq!(slots[0].nature_name, "不存在的性格");
    }

    #[test]
    fn six_and_face_modes_group_and_dedupe_natures() {
        assert!(coverage_nature_groups(CoverageNatureMode::Recommended).is_none());
        let six = coverage_nature_groups(CoverageNatureMode::Six).unwrap();
        assert_eq!(six.len(), 6);
        assert_eq!(six[0].label, "物攻");
        assert_eq!(six[0].natures, vec!["大胆", "固执", "调皮", "勇敢", "逞强"]);
        let face = coverage_nature_groups(CoverageNatureMode::Face).unwrap();
        assert_eq!(face.len(), 4);
        assert_eq!(face[2].label, "开心");
        assert_eq!(face[2].natures, vec!["开朗", "天真"]);

        let mut filter = build_default_filter(&targets());
        filter.group_ids = vec![2];
        filter.nature_mode = CoverageNatureMode::Face;
        let slots = build_coverage_slots(&filter, &pool(), TargetMode::Medal);
        // 六个表情性格：胆小、急躁、开朗、天真、悠闲、懒散（去重后仍 6 个，全部进池外的 id=0 或池内 id）
        assert_eq!(slots.len(), 6);
        assert_eq!(slots[0].nature_name, "胆小");
        assert_eq!(slots[0].nature_id, 0);
        assert_eq!(slots[2].nature_name, "开朗");
        assert_eq!(slots[2].nature_id, 23);
    }

    #[test]
    fn mode_options_and_eight_natures_match_ts_constants() {
        assert_eq!(COVERAGE_NATURE_MODES.len(), 5);
        assert_eq!(
            COVERAGE_NATURE_MODES[0].value,
            CoverageNatureMode::Recommended
        );
        assert_eq!(COVERAGE_NATURE_MODES[4].label, "表情");
        assert_eq!(
            SHINY_EIGHT_NATURES.to_vec(),
            vec!["固执", "平和", "开朗", "沉默", "聪明", "胆小", "踏实", "急躁"]
        );
    }
}
