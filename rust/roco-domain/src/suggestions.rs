//! 优质种公推荐：把换蛋 wish 收敛成结构化待办（移植自 `src/domain/suggestions.ts`）。

use crate::swap_plan::SwapWish;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// 优质种公推荐里的一条：一只「性格精灵（组别）」的待办。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudRecommendation {
    pub id: String,
    /// 缺口需要的性格（不是建议物种自身的推荐性格）。
    pub nature_name: String,
    pub display_name: String,
    pub group_ids: Vec<u32>,
    pub group_labels: Vec<String>,
    pub grade: String,
    pub game_id: u32,
}

/// 只读的种公掌握度数字（`StudCoverageResult` 的最小子集）。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct StudProgress {
    pub group_count: i64,
    pub passed_groups: i64,
}

/// 每个 wish 变成一条待办；同一 (gameId, natureName, grade) 合并组别并保序去重。
pub fn compute_stud_recommendations(wishes: &[SwapWish]) -> Vec<StudRecommendation> {
    let mut result: Vec<StudRecommendation> = Vec::new();
    let mut index_by_key: std::collections::HashMap<String, usize> =
        std::collections::HashMap::new();
    for wish in wishes {
        let game_id = wish.suggested.game_id;
        let nature_name = wish.nature_name.clone();
        let grade = wish.grade.as_str().to_string();
        let key = format!("{game_id}|{nature_name}|{grade}");
        if let Some(index) = index_by_key.get(&key).copied() {
            let existing = &mut result[index];
            for label in &wish.group_labels {
                if !existing.group_labels.contains(label) {
                    existing.group_labels.push(label.clone());
                }
            }
            for group_id in &wish.fill_groups {
                if !existing.group_ids.contains(group_id) {
                    existing.group_ids.push(*group_id);
                }
            }
            continue;
        }
        let fill_groups: Vec<String> = wish.fill_groups.iter().map(ToString::to_string).collect();
        let id = format!("{game_id}|{nature_name}|{grade}|{}", fill_groups.join("+"));
        index_by_key.insert(key, result.len());
        result.push(StudRecommendation {
            id,
            nature_name,
            display_name: wish.suggested.display_name.clone(),
            group_ids: wish.fill_groups.clone(),
            group_labels: wish.group_labels.clone(),
            grade,
            game_id,
        });
    }
    result
}

/// 当推荐清单为空时给一句收尾说明。
pub fn empty_recommendations_note(stud: &StudProgress) -> &'static str {
    if stud.group_count > 0 && stud.passed_groups == stud.group_count {
        "种公网络已全通，没有要补的缺口"
    } else {
        "当前没有要换的缺口"
    }
}

/// 推荐 / 换蛋清单为空时的提示语：没导数据 → 没设目标 → 全通 / 当前没缺口。
pub fn stud_empty_note(has_data: bool, stud: &StudProgress) -> &'static str {
    if !has_data {
        return "采集或同步数据后给出建议";
    }
    if stud.group_count == 0 {
        return "还没设置有效的种公目标：先在看板勾目标档位、覆盖度勾蛋组";
    }
    empty_recommendations_note(stud)
}

/// 统计图鉴未收录的 gameId 数量。
pub fn find_uncatalogued_count(owned_game_ids: &[u32], species_game_ids: &HashSet<u32>) -> usize {
    owned_game_ids
        .iter()
        .filter(|id| !species_game_ids.contains(id))
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::PetGrade;
    use crate::swap_plan::{SwapOption, SwapWish};

    fn wish() -> SwapWish {
        SwapWish {
            fill_groups: vec![2],
            group_labels: vec!["巨灵组".into()],
            nature_name: "固执".into(),
            grade: PetGrade::DaWan.into(),
            score: 1,
            suggested: SwapOption {
                game_id: 3301,
                name: "白发懒人".into(),
                display_name: "白发懒人".into(),
                number: "073".into(),
                owned: false,
            },
            option_count: 5,
            unowned_option_count: 5,
            unlocked_cells: 0,
            unlocked_cell_keys: vec![],
        }
    }

    fn progress(cells: usize, group_count: i64) -> StudProgress {
        StudProgress {
            group_count,
            passed_groups: if cells == 0 { group_count } else { 0 },
        }
    }

    #[test]
    fn nature_is_the_gap_nature_not_species_own_recommendation() {
        let mut item = wish();
        item.nature_name = "沉默".into();
        let result = compute_stud_recommendations(&[item]);
        assert_eq!(
            result,
            vec![StudRecommendation {
                id: "3301|沉默|大婉|2".into(),
                nature_name: "沉默".into(),
                display_name: "白发懒人".into(),
                group_ids: vec![2],
                group_labels: vec!["巨灵组".into()],
                grade: "大婉".into(),
                game_id: 3301,
            }]
        );
    }

    #[test]
    fn two_groups_are_kept_in_id_groups_and_labels() {
        let mut item = wish();
        item.fill_groups = vec![2, 9];
        item.group_labels = vec!["巨灵组".into(), "拟人组".into()];
        item.score = 2;
        item.suggested = SwapOption {
            game_id: 3302,
            name: "雪豆丁".into(),
            display_name: "雪豆丁".into(),
            number: "134".into(),
            owned: false,
        };
        let result = compute_stud_recommendations(&[item]);
        assert_eq!(result[0].id, "3302|固执|大婉|2+9");
        assert_eq!(result[0].group_ids, vec![2, 9]);
        assert_eq!(result[0].group_labels, vec!["巨灵组", "拟人组"]);
    }

    #[test]
    fn same_species_nature_grade_across_groups_merges() {
        let mut second = wish();
        second.group_labels = vec!["拟人组".into()];
        second.fill_groups = vec![9];
        let result = compute_stud_recommendations(&[wish(), second]);
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].group_ids, vec![2, 9]);
        assert_eq!(result[0].group_labels, vec!["巨灵组", "拟人组"]);
        assert_eq!(result[0].id, "3301|固执|大婉|2");
    }

    #[test]
    fn different_natures_stay_separate() {
        let mut second = wish();
        second.nature_name = "平和".into();
        let result = compute_stud_recommendations(&[wish(), second]);
        assert_eq!(result.len(), 2);
    }

    #[test]
    fn empty_recommendations_note_defaults_to_no_gap() {
        assert_eq!(
            empty_recommendations_note(&progress(1, 14)),
            "当前没有要换的缺口"
        );
    }

    #[test]
    fn empty_recommendations_note_reports_all_groups_passed() {
        assert_eq!(
            empty_recommendations_note(&progress(0, 14)),
            "种公网络已全通，没有要补的缺口"
        );
    }

    #[test]
    fn empty_note_asks_for_data_when_missing() {
        assert_eq!(
            stud_empty_note(false, &progress(0, 14)),
            "采集或同步数据后给出建议"
        );
    }

    #[test]
    fn empty_note_prefers_all_passed_over_asking_for_data() {
        assert_eq!(
            stud_empty_note(true, &progress(0, 14)),
            "种公网络已全通，没有要补的缺口"
        );
    }

    #[test]
    fn empty_note_asks_to_configure_targets_when_group_count_zero() {
        assert!(stud_empty_note(true, &progress(0, 0)).contains("还没设置有效的种公目标"));
    }

    #[test]
    fn uncatalogued_count_counts_unknown_owned_ids() {
        let known: HashSet<u32> = [1, 2, 3].into_iter().collect();
        assert_eq!(find_uncatalogued_count(&[1, 2, 3, 999], &known), 1);
        assert_eq!(find_uncatalogued_count(&[1, 2], &known), 0);
    }
}
