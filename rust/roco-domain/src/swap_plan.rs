//! 「缺 X 性格换什么蛋」候选排序与缺口聚合（对应 `src/domain/swapPlan.ts`）。

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::eggs::is_breedable_group;
use crate::pet_filters::{
    matches_target_grade, target_body_of_grade, target_voice_of_grade, OwnedPet, PetGender,
    TargetGrade, TargetMode,
};
use crate::recommended_natures::swappable_natures_for_species;
use crate::species::{species_display_name, Species};
use crate::stud_coverage::{
    cell_state_for, CoverageCell, CoverageSlot, CoverageState, StudCoverageResult,
};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SwapOption {
    pub game_id: u32,
    pub name: String,
    pub display_name: String,
    pub number: String,
    pub owned: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SwapWish {
    pub fill_groups: Vec<u32>,
    pub group_labels: Vec<String>,
    pub nature_name: String,
    pub grade: TargetGrade,
    pub score: usize,
    pub suggested: SwapOption,
    pub option_count: usize,
    pub unowned_option_count: usize,
    pub unlocked_cells: usize,
    pub unlocked_cell_keys: Vec<String>,
}

/// `rankSwapWishes` 的输入集合。TS 中由调用方传入的 `ownedEggGameIds` /
/// `maleCapableGameIds` 用集合引用；`chainTopNatures` 对应图鉴烘焙的
/// `chainTopNaturesByGameId`（缺省时退回单物种推荐）。
pub struct RankSwapWishesInput<'a> {
    pub species: &'a [Species],
    pub coverage: &'a StudCoverageResult,
    pub owned: &'a [OwnedPet],
    pub mode: TargetMode,
    pub owned_egg_game_ids: &'a HashSet<u32>,
    pub male_capable_game_ids: &'a HashSet<u32>,
    pub egg_group_names: &'a HashMap<u32, String>,
    pub chain_top_natures: Option<&'a HashMap<u32, Vec<String>>>,
}

fn needs_swap(state: CoverageState) -> bool {
    matches!(state, CoverageState::Empty | CoverageState::MissingStud)
}

struct Bucket {
    fill_groups: Vec<u32>,
    nature_name: String,
    grade: TargetGrade,
    options: Vec<SwapOption>,
    unlocked_by: HashMap<String, Vec<String>>,
}

fn candidate_pet(game_id: u32, gender: PetGender, nature: &str, grade: TargetGrade) -> OwnedPet {
    let voice_db = match target_voice_of_grade(grade) {
        Some("婉转声") | Some("+100") => 100.0,
        Some("粗嗓门") | Some("-100") => -100.0,
        _ => 100.0,
    };
    let medal_body = target_body_of_grade(grade)
        .map(|body| body.as_str().to_string())
        .unwrap_or_default();
    OwnedPet {
        game_id,
        gender,
        nature: nature.to_string(),
        voice_db,
        medal_body,
        account: "__candidate__".to_string(),
        ..OwnedPet::default()
    }
}

#[allow(clippy::too_many_arguments)]
fn unlocked_by_candidate(
    item: &Species,
    groups: &[u32],
    nature_name: &str,
    grade: TargetGrade,
    coverage: &StudCoverageResult,
    matched_for: &mut HashMap<(u32, TargetGrade), Vec<OwnedPet>>,
    owned: &[OwnedPet],
    mode: TargetMode,
    game_to_egg_groups: &HashMap<u32, Vec<u32>>,
    male_capable_game_ids: &HashSet<u32>,
) -> Vec<String> {
    let mut ready = Vec::new();
    for cell in &coverage.cells {
        if !needs_swap(cell.state) || cell.slot.grade != grade {
            continue;
        }
        if !groups.contains(&cell.slot.group_id) {
            continue;
        }
        let matched = matched_for
            .entry((cell.slot.group_id, cell.slot.grade))
            .or_insert_with(|| {
                owned
                    .iter()
                    .filter(|pet| {
                        matches_target_grade(pet, cell.slot.grade, mode)
                            && game_to_egg_groups
                                .get(&pet.game_id)
                                .is_some_and(|pet_groups| pet_groups.contains(&cell.slot.group_id))
                    })
                    .cloned()
                    .collect()
            });
        let mut gender_ready = false;
        for gender in [PetGender::Male, PetGender::Female] {
            let mut extended = matched.clone();
            extended.push(candidate_pet(
                item.game_id,
                gender,
                nature_name,
                cell.slot.grade,
            ));
            let state = cell_state_for(&extended, &cell.slot, |pet| {
                male_capable_game_ids.contains(&pet.game_id)
            });
            if matches!(state, CoverageState::Covered | CoverageState::Breedable) {
                gender_ready = true;
                break;
            }
        }
        if gender_ready {
            ready.push(format!(
                "{}|{}|{}",
                cell.slot.group_id,
                cell.slot.nature_name,
                cell.slot.grade.as_str()
            ));
        }
    }
    ready
}

fn ready_count(unlocked_by: &HashMap<String, Vec<String>>, display_name: &str) -> usize {
    unlocked_by.get(display_name).map_or(0, Vec::len)
}

pub fn rank_swap_wishes(input: &RankSwapWishesInput<'_>) -> Vec<SwapWish> {
    let mut game_to_egg_groups: HashMap<u32, Vec<u32>> = HashMap::new();
    for entry in input.species {
        let groups: Vec<u32> = entry
            .egg_groups
            .iter()
            .copied()
            .filter(|&group| is_breedable_group(group))
            .map(|group| group as u32)
            .collect();
        game_to_egg_groups.insert(entry.game_id, groups);
    }

    // 格子顺序与性格出现顺序都与 layers 一致。
    let mut state_by_slot: HashMap<(u32, String, TargetGrade), CoverageState> = HashMap::new();
    let mut natures_by_group: HashMap<u32, Vec<String>> = HashMap::new();
    let mut grades: Vec<TargetGrade> = Vec::new();
    for cell in &input.coverage.cells {
        state_by_slot.insert(
            (
                cell.slot.group_id,
                cell.slot.nature_name.clone(),
                cell.slot.grade,
            ),
            cell.state,
        );
        let natures = natures_by_group.entry(cell.slot.group_id).or_default();
        if !natures.iter().any(|n| n == &cell.slot.nature_name) {
            natures.push(cell.slot.nature_name.clone());
        }
        if !grades.contains(&cell.slot.grade) {
            grades.push(cell.slot.grade);
        }
    }

    let mut matched_for: HashMap<(u32, TargetGrade), Vec<OwnedPet>> = HashMap::new();
    let mut buckets: Vec<Bucket> = Vec::new();
    let mut bucket_index: HashMap<String, usize> = HashMap::new();

    for entry in input.species {
        if !input.male_capable_game_ids.contains(&entry.game_id) {
            continue;
        }
        if entry.egg_game_id != Some(entry.game_id) {
            continue;
        }
        let groups = match game_to_egg_groups.get(&entry.game_id) {
            Some(groups) if !groups.is_empty() => groups.clone(),
            _ => continue,
        };
        let option = SwapOption {
            game_id: entry.game_id,
            name: entry.name.clone(),
            display_name: species_display_name(Some(entry), &entry.name),
            number: entry.number.clone(),
            owned: input.owned_egg_game_ids.contains(&entry.game_id),
        };
        let swappable = swappable_natures_for_species(Some(entry), input.chain_top_natures);
        if swappable.is_empty() {
            continue;
        }
        let mut natures: Vec<String> = Vec::new();
        for group_id in &groups {
            if let Some(list) = natures_by_group.get(group_id) {
                for nature in list {
                    if swappable.iter().any(|n| n == nature) && !natures.contains(nature) {
                        natures.push(nature.clone());
                    }
                }
            }
        }
        if natures.is_empty() {
            continue;
        }
        for nature_name in &natures {
            for grade in &grades {
                let mut fill_groups: Vec<u32> = groups
                    .iter()
                    .copied()
                    .filter(|group_id| {
                        state_by_slot
                            .get(&(*group_id, nature_name.clone(), *grade))
                            .is_some_and(|state| needs_swap(*state))
                    })
                    .collect();
                fill_groups.sort_unstable();
                if fill_groups.is_empty() {
                    continue;
                }
                let joined = fill_groups
                    .iter()
                    .map(u32::to_string)
                    .collect::<Vec<_>>()
                    .join("+");
                let key = format!("{}|{}|{}", joined, nature_name, grade.as_str());
                let unlocked = unlocked_by_candidate(
                    entry,
                    &groups,
                    nature_name,
                    *grade,
                    input.coverage,
                    &mut matched_for,
                    input.owned,
                    input.mode,
                    &game_to_egg_groups,
                    input.male_capable_game_ids,
                );
                let idx = match bucket_index.get(&key) {
                    Some(&idx) => idx,
                    None => {
                        let idx = buckets.len();
                        buckets.push(Bucket {
                            fill_groups,
                            nature_name: nature_name.clone(),
                            grade: *grade,
                            options: Vec::new(),
                            unlocked_by: HashMap::new(),
                        });
                        bucket_index.insert(key, idx);
                        idx
                    }
                };
                let bucket = &mut buckets[idx];
                match bucket
                    .options
                    .iter_mut()
                    .find(|existing| existing.display_name == option.display_name)
                {
                    Some(existing) => {
                        if option.number < existing.number {
                            *existing = option.clone();
                        }
                    }
                    None => bucket.options.push(option.clone()),
                }
                bucket
                    .unlocked_by
                    .insert(option.display_name.clone(), unlocked);
            }
        }
    }

    let mut wishes: Vec<SwapWish> = Vec::new();
    for bucket in &mut buckets {
        if bucket.options.is_empty() {
            continue;
        }
        let unlocked_by = &bucket.unlocked_by;
        bucket.options.sort_by(|a, b| {
            ready_count(unlocked_by, &b.display_name)
                .cmp(&ready_count(unlocked_by, &a.display_name))
                .then_with(|| a.owned.cmp(&b.owned))
                .then_with(|| a.number.cmp(&b.number))
                .then_with(|| a.game_id.cmp(&b.game_id))
        });
        let suggested = bucket.options[0].clone();
        let unlocked = bucket
            .unlocked_by
            .get(&suggested.display_name)
            .cloned()
            .unwrap_or_default();
        let group_labels = bucket
            .fill_groups
            .iter()
            .map(|group_id| {
                input
                    .egg_group_names
                    .get(group_id)
                    .cloned()
                    .unwrap_or_else(|| format!("蛋组{}", group_id))
            })
            .collect();
        wishes.push(SwapWish {
            fill_groups: bucket.fill_groups.clone(),
            group_labels,
            nature_name: bucket.nature_name.clone(),
            grade: bucket.grade,
            score: bucket.fill_groups.len(),
            suggested,
            option_count: bucket.options.len(),
            unowned_option_count: bucket.options.iter().filter(|o| !o.owned).count(),
            unlocked_cells: unlocked.len(),
            unlocked_cell_keys: unlocked,
        });
    }

    wishes.sort_by(|a, b| {
        b.unlocked_cells
            .cmp(&a.unlocked_cells)
            .then_with(|| b.score.cmp(&a.score))
            .then_with(|| b.unowned_option_count.cmp(&a.unowned_option_count))
            .then_with(|| {
                let aj = a
                    .fill_groups
                    .iter()
                    .map(u32::to_string)
                    .collect::<Vec<_>>()
                    .join("+");
                let bj = b
                    .fill_groups
                    .iter()
                    .map(u32::to_string)
                    .collect::<Vec<_>>()
                    .join("+");
                aj.cmp(&bj)
            })
            .then_with(|| a.nature_name.cmp(&b.nature_name))
            .then_with(|| a.grade.as_str().cmp(b.grade.as_str()))
    });

    // 同性格同档位内：被更宽 fillGroups 覆盖的窄缺口并入宽缺口。
    let mut folded = vec![false; wishes.len()];
    for i in 0..wishes.len() {
        for j in 0..wishes.len() {
            if i == j
                || wishes[i].nature_name != wishes[j].nature_name
                || wishes[i].grade != wishes[j].grade
            {
                continue;
            }
            let host = &wishes[j].fill_groups;
            let guest = &wishes[i].fill_groups;
            if host.len() > guest.len() && guest.iter().all(|group| host.contains(group)) {
                folded[i] = true;
                break;
            }
        }
    }
    wishes
        .into_iter()
        .enumerate()
        .filter(|(i, _)| !folded[*i])
        .map(|(_, wish)| wish)
        .collect()
}

/// 构造一个空的 `CoverageSlot` 外的辅助：仅测试与上层拼装时使用。
pub fn swap_cell_key(nature_name: &str, grade: TargetGrade, group_id: u32) -> String {
    format!("{}|{}|{}", nature_name, grade.as_str(), group_id)
}

/// 便于测试：手工拼一个格子。
pub fn make_coverage_cell(
    group_id: u32,
    nature_name: &str,
    grade: TargetGrade,
    state: CoverageState,
) -> CoverageCell {
    CoverageCell {
        slot: CoverageSlot {
            group_id,
            nature_id: 2,
            nature_name: nature_name.to_string(),
            grade,
        },
        state,
        owner: None,
        matched: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::PetGrade;

    fn entry(game_id: u32, over: impl FnOnce(&mut Species)) -> Species {
        let mut s = Species {
            key: format!("pet_{game_id}"),
            game_id,
            name: format!("精灵{game_id}"),
            number: format!("{game_id:03}"),
            egg_groups: vec![2],
            male_capable: Some(true),
            stage: Some(1),
            egg_game_id: Some(game_id),
            recommended_natures: Some(vec![
                "固执".to_string(),
                "平和".to_string(),
                "沉默".to_string(),
                "开朗".to_string(),
            ]),
            ..Species::default()
        };
        over(&mut s);
        s
    }

    fn cell(group_id: u32, nature_name: &str, state: CoverageState) -> CoverageCell {
        make_coverage_cell(
            group_id,
            nature_name,
            TargetGrade::from(PetGrade::DaWan),
            state,
        )
    }

    fn coverage(cells: Vec<CoverageCell>) -> StudCoverageResult {
        StudCoverageResult {
            total: cells.len(),
            covered: cells
                .iter()
                .filter(|c| c.state == CoverageState::Covered)
                .count(),
            cells,
            group_summary: vec![],
            passed_groups: 0,
            group_count: 0,
        }
    }

    fn egg_group_names() -> HashMap<u32, String> {
        HashMap::from([
            (2u32, "巨灵组".to_string()),
            (6u32, "动物组".to_string()),
            (9u32, "拟人组".to_string()),
        ])
    }

    fn ids(xs: &[u32]) -> HashSet<u32> {
        xs.iter().copied().collect()
    }

    fn run(
        species: &[Species],
        cells: Vec<CoverageCell>,
        owned_eggs: &[u32],
        males: &[u32],
        owned: &[OwnedPet],
    ) -> Vec<SwapWish> {
        let cov = coverage(cells);
        let names = egg_group_names();
        let owned_eggs = ids(owned_eggs);
        let males = ids(males);
        rank_swap_wishes(&RankSwapWishesInput {
            species,
            coverage: &cov,
            owned,
            mode: TargetMode::Perfect,
            owned_egg_game_ids: &owned_eggs,
            male_capable_game_ids: &males,
            egg_group_names: &names,
            chain_top_natures: None,
        })
    }

    #[test]
    fn dual_group_shared_nature_missing_both_sides_is_one_wish_score_two() {
        let species = [entry(1, |s| s.egg_groups = vec![9, 2])];
        let wishes = run(
            &species,
            vec![
                cell(2, "固执", CoverageState::Empty),
                cell(9, "固执", CoverageState::Empty),
            ],
            &[],
            &[1],
            &[],
        );
        assert_eq!(wishes.len(), 1);
        assert_eq!(wishes[0].score, 2);
        assert_eq!(wishes[0].fill_groups, vec![2, 9]);
        assert_eq!(wishes[0].group_labels, vec!["巨灵组", "拟人组"]);
        assert_eq!(wishes[0].suggested.display_name, "精灵1");
    }

    #[test]
    fn one_side_missing_single_group_species_join_same_pool() {
        let species = [entry(1, |s| s.egg_groups = vec![2, 9]), entry(2, |_| {})];
        let wishes = run(
            &species,
            vec![
                cell(2, "固执", CoverageState::Empty),
                cell(9, "固执", CoverageState::Covered),
            ],
            &[],
            &[1, 2],
            &[],
        );
        assert_eq!(wishes.len(), 1);
        assert_eq!(wishes[0].fill_groups, vec![2]);
        assert_eq!(wishes[0].option_count, 2);
    }

    #[test]
    fn covered_and_breedable_cells_need_no_swap() {
        let species = [entry(1, |_| {})];
        let wishes = run(
            &species,
            vec![
                cell(2, "固执", CoverageState::Covered),
                cell(2, "平和", CoverageState::Breedable),
            ],
            &[],
            &[1],
            &[],
        );
        assert!(wishes.is_empty());
    }

    #[test]
    fn missing_stud_counts_as_swap_target() {
        let species = [entry(1, |_| {})];
        let wishes = run(
            &species,
            vec![cell(2, "沉默", CoverageState::MissingStud)],
            &[],
            &[1],
            &[],
        );
        assert_eq!(wishes.len(), 1);
        assert_eq!(wishes[0].nature_name, "沉默");
    }

    #[test]
    fn species_without_males_are_not_candidates() {
        let species = [entry(1, |s| s.male_capable = Some(false))];
        let wishes = run(
            &species,
            vec![cell(2, "固执", CoverageState::Empty)],
            &[],
            &[],
            &[],
        );
        assert!(wishes.is_empty());
    }

    #[test]
    fn evolved_forms_are_not_candidates() {
        let species = [
            entry(1, |s| {
                s.name = "火花".to_string();
                s.number = "005".to_string();
            }),
            entry(2, |s| {
                s.name = "火神".to_string();
                s.number = "007".to_string();
                s.stage = Some(3);
                s.egg_game_id = Some(1);
            }),
        ];
        let wishes = run(
            &species,
            vec![cell(2, "固执", CoverageState::Empty)],
            &[],
            &[1, 2],
            &[],
        );
        assert_eq!(wishes[0].option_count, 1);
        assert_eq!(wishes[0].suggested.name, "火花");
    }

    #[test]
    fn forms_without_own_egg_are_not_candidates() {
        let species = [
            entry(9475, |s| {
                s.name = "海盔虫_磨损的样子".to_string();
                s.egg_game_id = Some(9330);
            }),
            entry(9330, |s| s.name = "海盔虫_本来的样子".to_string()),
        ];
        let wishes = run(
            &species,
            vec![cell(2, "固执", CoverageState::Empty)],
            &[],
            &[9475, 9330],
            &[],
        );
        assert_eq!(wishes[0].option_count, 1);
        assert_eq!(wishes[0].suggested.name, "海盔虫_本来的样子");
    }

    #[test]
    fn species_not_hatching_the_missing_nature_are_filtered() {
        let species = [
            entry(10, |s| {
                s.recommended_natures = Some(vec!["平和".to_string()])
            }),
            entry(11, |s| {
                s.recommended_natures = Some(vec!["固执".to_string()])
            }),
        ];
        let wishes = run(
            &species,
            vec![cell(2, "固执", CoverageState::Empty)],
            &[],
            &[10, 11],
            &[],
        );
        assert_eq!(wishes.len(), 1);
        assert_eq!(wishes[0].nature_name, "固执");
        assert_eq!(wishes[0].option_count, 1);
        assert_eq!(wishes[0].suggested.game_id, 11);
    }

    #[test]
    fn suggests_smallest_unowned_number() {
        let species = [
            entry(1, |s| s.number = "001".to_string()),
            entry(2, |s| s.number = "002".to_string()),
            entry(3, |s| s.number = "003".to_string()),
        ];
        let wishes = run(
            &species,
            vec![cell(2, "固执", CoverageState::Empty)],
            &[1],
            &[1, 2, 3],
            &[],
        );
        assert_eq!(wishes[0].suggested.game_id, 2);
        assert!(!wishes[0].suggested.owned);
        assert_eq!(wishes[0].unowned_option_count, 2);
        assert_eq!(wishes[0].option_count, 3);
    }

    #[test]
    fn owned_is_by_egg_and_alternate_forms_count_as_owned() {
        let species = [
            entry(3106, |s| {
                s.name = "石肤蜥_本来的样子".to_string();
                s.number = "024".to_string();
            }),
            entry(3500, |s| {
                s.name = "石肤蜥_球球尾巴的样子".to_string();
                s.number = "024".to_string();
                s.egg_game_id = Some(3106);
            }),
            entry(3508, |s| {
                s.name = "波波螺".to_string();
                s.number = "171".to_string();
            }),
        ];
        let wishes = run(
            &species,
            vec![cell(2, "平和", CoverageState::Empty)],
            &[3106],
            &[3106, 3500, 3508],
            &[],
        );
        assert_eq!(wishes[0].option_count, 2);
        assert_eq!(wishes[0].suggested.game_id, 3508);
        assert_eq!(wishes[0].unowned_option_count, 1);
    }

    #[test]
    fn same_display_name_counts_once() {
        let species = [
            entry(1, |s| {
                s.name = "丢丢".to_string();
                s.number = "100".to_string();
            }),
            entry(2, |s| {
                s.name = "丢丢".to_string();
                s.number = "100".to_string();
            }),
            entry(3, |s| {
                s.name = "丢丢".to_string();
                s.number = "100".to_string();
            }),
        ];
        let wishes = run(
            &species,
            vec![cell(2, "固执", CoverageState::Empty)],
            &[],
            &[1, 2, 3],
            &[],
        );
        assert_eq!(wishes[0].option_count, 1);
        assert_eq!(wishes[0].suggested.display_name, "丢丢");
    }

    #[test]
    fn different_forms_of_same_name_are_distinct_targets() {
        let species = [
            entry(1, |s| {
                s.name = "雪绒鸟".to_string();
                s.form = Some("春天的样子".to_string());
                s.number = "100".to_string();
            }),
            entry(2, |s| {
                s.name = "雪绒鸟".to_string();
                s.form = Some("夏天的样子".to_string());
                s.number = "101".to_string();
            }),
        ];
        let wishes = run(
            &species,
            vec![cell(2, "固执", CoverageState::Empty)],
            &[],
            &[1, 2],
            &[],
        );
        assert_eq!(wishes[0].option_count, 2);
        assert_eq!(wishes[0].suggested.display_name, "雪绒鸟_春天的样子");
    }

    #[test]
    fn official_name_preferred_for_display() {
        let species = [entry(1, |s| {
            s.name = "地鼠".to_string();
            s.form = Some("储水时的样子".to_string());
            s.official_name = Some("地鼠_储水期的样子".to_string());
        })];
        let wishes = run(
            &species,
            vec![cell(2, "固执", CoverageState::Empty)],
            &[],
            &[1],
            &[],
        );
        assert_eq!(wishes[0].suggested.name, "地鼠");
        assert_eq!(wishes[0].suggested.display_name, "地鼠_储水期的样子");
    }

    #[test]
    fn sorting_prefers_more_groups_then_more_unowned_candidates() {
        let species = [
            entry(1, |s| s.egg_groups = vec![2, 9]),
            entry(2, |s| s.egg_groups = vec![6]),
        ];
        let wishes = run(
            &species,
            vec![
                cell(2, "固执", CoverageState::Empty),
                cell(9, "固执", CoverageState::Empty),
                cell(6, "开朗", CoverageState::Empty),
            ],
            &[],
            &[1, 2],
            &[],
        );
        assert_eq!(
            wishes.iter().map(|w| w.score).collect::<Vec<_>>(),
            vec![2, 1]
        );
    }

    #[test]
    fn chain_top_natures_limit_candidates() {
        let lazy = entry(100, |s| {
            s.name = "白发懒人".to_string();
            s.recommended_natures = Some(vec!["固执".to_string()]);
        });
        let chain_top: HashMap<u32, Vec<String>> =
            HashMap::from([(100, vec!["平和".to_string(), "固执".to_string()])]);
        let names = egg_group_names();
        let owned_eggs = ids(&[]);
        let males = ids(&[100]);
        let cov_ok = coverage(vec![cell(2, "平和", CoverageState::Empty)]);
        let ok = rank_swap_wishes(&RankSwapWishesInput {
            species: std::slice::from_ref(&lazy),
            coverage: &cov_ok,
            owned: &[],
            mode: TargetMode::Perfect,
            owned_egg_game_ids: &owned_eggs,
            male_capable_game_ids: &males,
            egg_group_names: &names,
            chain_top_natures: Some(&chain_top),
        });
        assert_eq!(ok.len(), 1);
        assert_eq!(ok[0].nature_name, "平和");
        let cov_bad = coverage(vec![cell(2, "开朗", CoverageState::Empty)]);
        let none = rank_swap_wishes(&RankSwapWishesInput {
            species: std::slice::from_ref(&lazy),
            coverage: &cov_bad,
            owned: &[],
            mode: TargetMode::Perfect,
            owned_egg_game_ids: &owned_eggs,
            male_capable_game_ids: &males,
            egg_group_names: &names,
            chain_top_natures: Some(&chain_top),
        });
        assert!(none.is_empty());
    }

    #[test]
    fn replacing_can_immediately_fill_a_missing_stud_cell() {
        let mother = OwnedPet {
            game_id: 1,
            name: "精灵1".to_string(),
            gender: PetGender::Female,
            nature: "固执".to_string(),
            voice_db: 100.0,
            medal_body: "大块头".to_string(),
            is_shiny: false,
            account: "账号甲".to_string(),
            ..OwnedPet::default()
        };
        let species = [entry(2, |_| {})];
        let wishes = run(
            &species,
            vec![cell(2, "固执", CoverageState::MissingStud)],
            &[],
            &[2],
            &[mother],
        );
        assert_eq!(wishes.len(), 1);
        assert_eq!(wishes[0].unlocked_cells, 1);
        assert_eq!(wishes[0].unlocked_cell_keys, vec!["2|固执|大婉"]);
    }

    #[test]
    fn fully_covered_group_range_absorbs_smaller_wish() {
        let species = [entry(1, |_| {}), entry(2, |s| s.egg_groups = vec![2, 6])];
        let wishes = run(
            &species,
            vec![
                cell(2, "固执", CoverageState::Empty),
                cell(6, "固执", CoverageState::Empty),
            ],
            &[],
            &[1, 2],
            &[],
        );
        assert_eq!(wishes.len(), 1);
        assert_eq!(wishes[0].fill_groups, vec![2, 6]);
    }

    #[test]
    fn each_nature_unlocks_only_its_own_cell() {
        let species = [entry(2, |_| {})];
        let wishes = run(
            &species,
            vec![
                cell(2, "固执", CoverageState::Empty),
                cell(2, "沉默", CoverageState::Empty),
            ],
            &[],
            &[2],
            &[],
        );
        assert_eq!(wishes.len(), 2);
        assert!(wishes.iter().all(|w| w.unlocked_cells == 1));
    }
}
