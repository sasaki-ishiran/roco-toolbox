//! 种公优先推荐清单（对应 `src/domain/studPriority.ts`）。
//!
//! 7 只双蛋组「桥接种公」恰好覆盖全部 14 个可孵蛋组，种公缺口优先按这个顺序推荐。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::eggs::is_breedable_group;
use crate::species::{species_display_name, Species};

/// 用户 2026-12-26 给定的优先顺序。
pub const PRIORITY_STUD_IDS: [u32; 7] = [3814, 3386, 3678, 3044, 3183, 3593, 3367];

/// 清单外物种的优先级哨兵值（与 JS `Number.MAX_SAFE_INTEGER` 一致）。
pub const NO_PRIORITY_RANK: u64 = 9_007_199_254_740_991;

/// 越小越优先；不在清单里返回 `NO_PRIORITY_RANK`。
pub fn priority_stud_rank(game_id: u32) -> u64 {
    PRIORITY_STUD_IDS
        .iter()
        .position(|&id| id == game_id)
        .map_or(NO_PRIORITY_RANK, |index| index as u64)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriorityStud {
    pub entry: Species,
    pub game_id: u32,
    pub display_name: String,
    /// 该物种可孵的真实蛋组（2..15）。
    pub groups: Vec<i32>,
    pub group_labels: Vec<String>,
}

/// 按清单顺序返回这些物种及其蛋组；species 缺某只时跳过。
///
/// 同一 `gameId` 在入参里出现多次时，后出现的条目生效（与原 TS 的 Map 覆盖一致）。
pub fn build_priority_studs(
    species_list: &[Species],
    egg_group_names: &HashMap<i32, String>,
) -> Vec<PriorityStud> {
    let mut by_id: HashMap<u32, &Species> = HashMap::new();
    for entry in species_list {
        by_id.insert(entry.game_id, entry);
    }
    let mut result = Vec::new();
    for &id in &PRIORITY_STUD_IDS {
        let Some(entry) = by_id.get(&id) else {
            continue;
        };
        let groups: Vec<i32> = entry
            .egg_groups
            .iter()
            .copied()
            .filter(|&g| is_breedable_group(g))
            .collect();
        let group_labels: Vec<String> = groups
            .iter()
            .map(|g| {
                egg_group_names
                    .get(g)
                    .cloned()
                    .unwrap_or_else(|| format!("{g}组"))
            })
            .collect();
        result.push(PriorityStud {
            display_name: species_display_name(Some(entry), &entry.name),
            game_id: entry.game_id,
            groups,
            group_labels,
            entry: (*entry).clone(),
        });
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn species(id: u32, name: &str, groups: &[i32]) -> Species {
        Species {
            key: format!("k{id}"),
            game_id: id,
            name: name.into(),
            egg_groups: groups.to_vec(),
            ..Species::default()
        }
    }

    #[test]
    fn priority_ids_and_rank_order() {
        assert_eq!(
            PRIORITY_STUD_IDS,
            [3814, 3386, 3678, 3044, 3183, 3593, 3367]
        );
        assert_eq!(priority_stud_rank(3814), 0);
        assert_eq!(priority_stud_rank(3367), 6);
        assert!(priority_stud_rank(3183) < priority_stud_rank(3593));
        assert_eq!(priority_stud_rank(1), NO_PRIORITY_RANK);
    }

    #[test]
    fn builds_in_priority_order_skips_missing_and_filters_groups() {
        let list = vec![
            species(3367, "最后", &[15, 1]),
            species(3814, "第一", &[2, 3, 16]),
            species(9999, "清单外", &[2, 3]),
        ];
        let mut names = HashMap::new();
        names.insert(2, "巨灵组".to_string());
        let studs = build_priority_studs(&list, &names);
        assert_eq!(
            studs.iter().map(|s| s.game_id).collect::<Vec<_>>(),
            vec![3814, 3367]
        );
        assert_eq!(studs[0].display_name, "第一");
        assert_eq!(studs[0].groups, vec![2, 3]);
        assert_eq!(studs[0].group_labels, vec!["巨灵组", "3组"]);
        assert_eq!(studs[1].groups, vec![15]);
        assert_eq!(studs[1].group_labels, vec!["15组"]);
    }
}
