//! 种公覆盖度：槽位展开、每格状态与按账号统计（对应 `src/domain/studCoverage.ts`）。
//!
//! 口径与 TypeScript 实现逐项对齐：
//! - 槽位 = 蛋组 × 目标性格 × 档位（`TargetGrade`）；
//! - 档位判定复用 `petFilters::matches_target_grade`（含单牌 / 双牌 / 满分双牌）；
//! - 精灵按自己的性格归格：公带该性格 → `covered`；同账号有公 + 带该性格且能出公的母 → `breedable`；
//!   只有带该性格的母 → `missingStud`；否则 `empty`；
//! - 母方物种 `maleCapable !== true` 时不能出公，她在这格上不算「有母本」；
//! - 覆盖度与明细共用 `build_coverage_index` / `matched_pets_of_cell`，不写第二套判定。

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::eggs::is_breedable_group;
use crate::pet_filters::{matches_target_grade, OwnedPet, PetGender, TargetGrade, TargetMode};
use crate::species::Species;

/// 图鉴里「每个蛋组推荐的目标性格」（数据推导，每蛋组前 3）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetNature {
    pub group_id: u32,
    pub nature_id: i64,
    pub name: String,
}

/// 一个目标槽位：某个蛋组 × 某个目标性格 × 某个档位。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageSlot {
    pub group_id: u32,
    pub nature_id: i64,
    pub nature_name: String,
    pub grade: TargetGrade,
}

/// 覆盖格状态；序列化值与 TS 相同。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CoverageState {
    Covered,
    Breedable,
    MissingStud,
    Empty,
}

impl CoverageState {
    pub fn as_str(self) -> &'static str {
        match self {
            CoverageState::Covered => "covered",
            CoverageState::Breedable => "breedable",
            CoverageState::MissingStud => "missingStud",
            CoverageState::Empty => "empty",
        }
    }
}

/// 状态优先级：`covered` 最好，`empty` 最差；组状态取最差的一格。
const STATE_RANK: [CoverageState; 4] = [
    CoverageState::Covered,
    CoverageState::Breedable,
    CoverageState::MissingStud,
    CoverageState::Empty,
];

fn rank(state: CoverageState) -> usize {
    STATE_RANK
        .iter()
        .position(|&candidate| candidate == state)
        .unwrap_or(STATE_RANK.len() - 1)
}

fn worst(a: CoverageState, b: CoverageState) -> CoverageState {
    if rank(a) >= rank(b) {
        a
    } else {
        b
    }
}

/// 一个覆盖矩阵格子（槽位字段平铺，另带状态、归属账号与命中的精灵）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageCell<T = OwnedPet> {
    #[serde(flatten)]
    pub slot: CoverageSlot,
    pub state: CoverageState,
    /// 支撑这一格的精灵所属账号（没有命中精灵时为 `None`）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
    /// 这一格「算数的精灵」（同蛋组 + 同档位），保持背包输入顺序。
    pub matched: Vec<T>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupSummary {
    pub group_id: u32,
    pub covered: usize,
    pub total: usize,
    pub state: CoverageState,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudCoverageResult<T = OwnedPet> {
    pub total: usize,
    pub covered: usize,
    pub cells: Vec<CoverageCell<T>>,
    pub group_summary: Vec<GroupSummary>,
    /// 已通的蛋组数（组内所有目标槽位都已覆盖）。
    pub passed_groups: usize,
    /// 参与统计的蛋组数。
    pub group_count: usize,
}

/// 一个蛋组「已通」= 该组选中的目标槽位全部覆盖、缺口为 0。
pub fn is_group_passed(row: &GroupSummary) -> bool {
    group_counts_passed(row.covered, row.total)
}

pub fn group_counts_passed(covered: usize, total: usize) -> bool {
    total > 0 && covered == total
}

/// 这个号的种公目标是否已经全齐：有目标格且每一格都 `covered`。
///
/// 没有设目标（0 格）不算全齐；`None` 也不算。
pub fn is_stud_coverage_complete(coverage: Option<&StudCoverageResult>) -> bool {
    coverage.is_some_and(|result| is_cells_complete(&result.cells))
}

/// 只看格子列表的全齐判定（方便调用方复用已有 `cells`）。
pub fn is_cells_complete(cells: &[CoverageCell]) -> bool {
    coverage_states_complete(cells.iter().map(|cell| cell.state))
}

pub fn coverage_states_complete(mut states: impl ExactSizeIterator<Item = CoverageState>) -> bool {
    states.len() > 0 && states.all(|state| state == CoverageState::Covered)
}

/// 覆盖度用的图鉴索引：精灵 gameId → 可孵蛋组，以及「母方物种能不能出公」。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CoverageIndex {
    pub game_to_egg_groups: HashMap<u32, Vec<u32>>,
    male_capable: HashSet<u32>,
}

/// Return each eligible game ID once, in order of its first positive entry.
pub fn male_capable_ids(entries: impl IntoIterator<Item = (u32, Option<bool>)>) -> Vec<u32> {
    let mut seen = HashSet::new();
    entries
        .into_iter()
        .filter_map(|(id, capable)| (capable == Some(true) && seen.insert(id)).then_some(id))
        .collect()
}

impl CoverageIndex {
    /// 母方物种能不能出公：后代随母方，母方出不了公就永远孵不出种公。
    pub fn can_breed_male(&self, pet: &OwnedPet) -> bool {
        self.male_capable.contains(&pet.game_id)
    }

    pub fn groups_of(&self, game_id: u32) -> &[u32] {
        self.game_to_egg_groups
            .get(&game_id)
            .map(Vec::as_slice)
            .unwrap_or(&[])
    }
}

/// 构建索引；`maleCapable === true` 才算出公（缺字段按出不了公处理）。
pub fn build_coverage_index(species: &[Species]) -> CoverageIndex {
    let mut game_to_egg_groups: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut male_capable: HashSet<u32> = HashSet::new();
    for entry in species {
        game_to_egg_groups.insert(
            entry.game_id,
            entry
                .egg_groups
                .iter()
                .copied()
                .filter(|&group| is_breedable_group(group))
                .map(|group| group as u32)
                .collect(),
        );
        if entry.male_capable == Some(true) {
            male_capable.insert(entry.game_id);
        }
    }
    CoverageIndex {
        game_to_egg_groups,
        male_capable,
    }
}

/// 一个格子在「手上是这些精灵」时的状态。
///
/// - `covered`：有带这个性格的公 → 种公到位；
/// - `breedable`：带该性格的母（且母方物种能出公）+ **同账号**任意性格的一只公；
/// - `missingStud`：有带该性格的母，但本账号内一只公都没有；
/// - `empty`：连一只带该性格的（可出公）母都没有。
pub fn cell_state_for<F>(
    matched: &[OwnedPet],
    slot: &CoverageSlot,
    can_breed_male: F,
) -> CoverageState
where
    F: Fn(&OwnedPet) -> bool,
{
    cell_state_for_nature(matched.iter(), &slot.nature_name, |_, pet| can_breed_male(pet))
}

pub fn cell_state_for_nature<'a>(
    matched: impl Iterator<Item = &'a OwnedPet> + Clone,
    nature: &str,
    mut can_breed_male: impl FnMut(usize, &OwnedPet) -> bool,
) -> CoverageState {
    let mut male_accounts = HashSet::new();
    for pet in matched.clone().filter(|pet| pet.gender == PetGender::Male) {
        if pet.nature == nature {
            return CoverageState::Covered;
        }
        male_accounts.insert(pet.account.as_str());
    }
    let mut state = CoverageState::Empty;
    for (_, pet) in matched.enumerate().filter(|(i, p)| {
        p.gender == PetGender::Female && p.nature == nature && can_breed_male(*i, p)
    }) {
        if male_accounts.contains(pet.account.as_str()) {
            return CoverageState::Breedable;
        }
        state = CoverageState::MissingStud;
    }
    state
}

pub fn owner_account_for(matched: &[OwnedPet], slot: &CoverageSlot) -> Option<String> {
    owner_for_nature(matched.iter(), &slot.nature_name)
}

pub fn owner_for_nature<'a>(
    matched: impl Iterator<Item = &'a OwnedPet>,
    nature: &str,
) -> Option<String> {
    matched
        .min_by_key(|pet| match (pet.gender, pet.nature == nature) {
            (PetGender::Male, true) => 0,
            (PetGender::Female, true) => 1,
            (PetGender::Unknown, _) => 3,
            _ => 2,
        })
        .map(|pet| pet.account.clone())
}

/// 某一格「算数的精灵」：同蛋组 + 档位正好是这个槽位要求的个体。
pub fn matched_pets_of_cell(
    owned: &[OwnedPet],
    index: &CoverageIndex,
    group_id: u32,
    grade: TargetGrade,
    mode: TargetMode,
) -> Vec<OwnedPet> {
    matched_indices_of_cell(owned, &index.game_to_egg_groups, group_id, grade, mode)
        .into_iter()
        .map(|i| owned[i].clone())
        .collect()
}

pub fn matched_indices_of_cell(
    owned: &[OwnedPet],
    groups: &HashMap<u32, Vec<u32>>,
    group_id: u32,
    grade: TargetGrade,
    mode: TargetMode,
) -> Vec<usize> {
    owned
        .iter()
        .enumerate()
        .filter(|(_, pet)| {
            matches_target_grade(pet, grade, mode)
                && groups.get(&pet.game_id).is_some_and(|ids| ids.contains(&group_id))
        })
        .map(|(i, _)| i)
        .collect()
}

/// 计算覆盖度矩阵。
///
/// 档位判定按槽位去重后每档只扫一遍背包（与 TS 的 `buckets` 一致）；
/// 每格的 `matched` 保持输入背包顺序，且彼此独立（Vec 克隆），调用方可安全修改。
pub fn compute_stud_coverage(
    slots: &[CoverageSlot],
    species: &[Species],
    owned: &[OwnedPet],
    _egg_group_names: &HashMap<u32, String>,
    mode: TargetMode,
) -> StudCoverageResult {
    let index = build_coverage_index(species);
    coverage_for(slots, &index, owned, mode, 0..owned.len(), |i| {
        owned[i].clone()
    })
}

/// The bridge transports original inventory offsets, avoiding a full pet clone
/// for every nature column. Account subsets keep the global offset space.
pub fn indexed_coverage(
    slots: &[CoverageSlot],
    index: &CoverageIndex,
    owned: &[OwnedPet],
    mode: TargetMode,
    indices: impl Iterator<Item = usize>,
) -> StudCoverageResult<usize> {
    coverage_for(slots, index, owned, mode, indices, |i| i)
}

fn coverage_for<T>(
    slots: &[CoverageSlot],
    index: &CoverageIndex,
    owned: &[OwnedPet],
    mode: TargetMode,
    indices: impl Iterator<Item = usize>,
    project: impl Fn(usize) -> T,
) -> StudCoverageResult<T> {
    let mut buckets: HashMap<TargetGrade, HashMap<u32, Vec<usize>>> = HashMap::new();
    for slot in slots {
        buckets
            .entry(slot.grade)
            .or_default()
            .entry(slot.group_id)
            .or_default();
    }
    for i in indices {
        let Some(pet) = owned.get(i) else { continue };
        let groups = index.groups_of(pet.game_id);
        for (grade, rows) in &mut buckets {
            if !matches_target_grade(pet, *grade, mode) {
                continue;
            }
            for (j, group) in groups.iter().enumerate() {
                if groups[..j].contains(group) {
                    continue;
                }
                if let Some(row) = rows.get_mut(group) {
                    row.push(i);
                }
            }
        }
    }
    let cells: Vec<CoverageCell<T>> = slots
        .iter()
        .map(|slot| {
            let ids = &buckets[&slot.grade][&slot.group_id];
            let pets = ids.iter().map(|&id| &owned[id]);
            CoverageCell {
                slot: slot.clone(),
                state: cell_state_for_nature(pets.clone(), &slot.nature_name, |_, pet| index.can_breed_male(pet)),
                owner: owner_for_nature(pets, &slot.nature_name),
                matched: ids.iter().copied().map(&project).collect(),
            }
        })
        .collect();
    let covered = cells
        .iter()
        .filter(|cell| cell.state == CoverageState::Covered)
        .count();

    let mut group_order: Vec<u32> = Vec::new();
    let mut group_map: HashMap<u32, GroupSummary> = HashMap::new();
    for cell in &cells {
        let group_id = cell.slot.group_id;
        match group_map.get_mut(&group_id) {
            Some(existing) => {
                existing.total += 1;
                if cell.state == CoverageState::Covered {
                    existing.covered += 1;
                }
                existing.state = worst(existing.state, cell.state);
            }
            None => {
                group_order.push(group_id);
                group_map.insert(
                    group_id,
                    GroupSummary {
                        group_id,
                        covered: if cell.state == CoverageState::Covered {
                            1
                        } else {
                            0
                        },
                        total: 1,
                        state: cell.state,
                    },
                );
            }
        }
    }
    let group_summary: Vec<GroupSummary> = group_order
        .into_iter()
        .filter_map(|group_id| group_map.remove(&group_id))
        .collect();
    let passed_groups = group_summary
        .iter()
        .filter(|row| is_group_passed(row))
        .count();

    let group_count = group_summary.len();
    StudCoverageResult {
        total: cells.len(),
        covered,
        cells,
        group_summary,
        passed_groups,
        group_count,
    }
}

/// 按账号各算一份覆盖度，保持账号在 `owned` 中首次出现的顺序。
///
/// 种公是成体、不能跨号传，所以「甲号有这只公」不等于「乙号这一格也齐了」。
pub fn compute_stud_coverage_by_account(
    slots: &[CoverageSlot],
    species: &[Species],
    owned: &[OwnedPet],
    _egg_group_names: &HashMap<u32, String>,
    mode: TargetMode,
) -> Vec<(String, StudCoverageResult)> {
    let index = build_coverage_index(species);
    account_indices(owned)
        .into_iter()
        .map(|(account, indices)| {
            (
                account,
                coverage_for(slots, &index, owned, mode, indices.into_iter(), |i| {
                    owned[i].clone()
                }),
            )
        })
        .collect()
}

/// Stable insertion order, including numeric-looking account names.
pub fn account_indices(owned: &[OwnedPet]) -> Vec<(String, Vec<usize>)> {
    let mut offsets = HashMap::new();
    let mut rows: Vec<(String, Vec<usize>)> = Vec::new();
    for (i, pet) in owned.iter().enumerate() {
        let row = *offsets.entry(pet.account.as_str()).or_insert_with(|| {
            rows.push((pet.account.clone(), Vec::new()));
            rows.len() - 1
        });
        rows[row].1.push(i);
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn male_capable_ids_preserve_first_true_order() {
        assert_eq!(
            male_capable_ids([
                (2, None),
                (5, Some(true)),
                (2, Some(true)),
                (5, Some(true)),
                (1, Some(false)),
            ]),
            vec![5, 2]
        );
    }
    use crate::pet_filters::{PetGender, SingleMedal};

    const GOLDEN: &str = "固执";

    fn species(id: u32, groups: &[i32], male_capable: bool) -> Species {
        Species {
            key: format!("k{id}"),
            game_id: id,
            name: format!("S{id}"),
            number: format!("{id:03}"),
            egg_groups: groups.to_vec(),
            male_capable: Some(male_capable),
            ..Default::default()
        }
    }

    fn fixture_species() -> Vec<Species> {
        vec![
            species(101, &[2], true),
            species(102, &[5], true),
            species(103, &[6], true),
            species(104, &[2, 6], true),
            species(105, &[6], true),
        ]
    }

    fn names() -> HashMap<u32, String> {
        HashMap::from([
            (2, "巨灵组".to_string()),
            (5, "天空组".to_string()),
            (6, "动物组".to_string()),
        ])
    }

    fn slot(group_id: u32, nature: &str, grade: TargetGrade) -> CoverageSlot {
        CoverageSlot {
            group_id,
            nature_id: 0,
            nature_name: nature.to_string(),
            grade,
        }
    }

    fn pet(game_id: u32) -> OwnedPet {
        OwnedPet {
            game_id,
            name: "x".to_string(),
            gender: PetGender::Male,
            nature: GOLDEN.to_string(),
            voice_db: 100.0,
            medal_body: "大块头".to_string(),
            account: "账号A".to_string(),
            ..Default::default()
        }
    }

    fn pet_with(game_id: u32, f: impl FnOnce(&mut OwnedPet)) -> OwnedPet {
        let mut pet = pet(game_id);
        f(&mut pet);
        pet
    }

    fn grade(value: &str) -> TargetGrade {
        crate::pet_filters::parse_target_grade(value).unwrap()
    }

    #[test]
    fn complete_requires_cells_and_all_covered() {
        assert!(!is_stud_coverage_complete(None));
        assert!(!is_cells_complete(&[]));
        // 空结果（0 格）不算全齐。
        let empty = StudCoverageResult {
            total: 0,
            covered: 0,
            cells: vec![],
            group_summary: vec![],
            passed_groups: 0,
            group_count: 0,
        };
        assert!(!is_stud_coverage_complete(Some(&empty)));

        let result = compute_stud_coverage(
            &[slot(2, GOLDEN, grade("大婉"))],
            &fixture_species(),
            &[pet(101)],
            &names(),
            TargetMode::Perfect,
        );
        assert!(is_stud_coverage_complete(Some(&result)));
        assert!(is_cells_complete(&result.cells));

        let partial = compute_stud_coverage(
            &[
                slot(2, GOLDEN, grade("大婉")),
                slot(2, "开朗", grade("大婉")),
            ],
            &fixture_species(),
            &[pet(101)],
            &names(),
            TargetMode::Perfect,
        );
        assert!(!is_stud_coverage_complete(Some(&partial)));
    }

    #[test]
    fn covered_requires_same_group_nature_grade_and_male() {
        let result = compute_stud_coverage(
            &[slot(2, GOLDEN, grade("大婉"))],
            &fixture_species(),
            &[pet_with(101, |p| {
                p.gender = PetGender::Male;
                p.nature = GOLDEN.to_string();
                p.voice_db = 100.0;
                p.medal_body = "大块头".to_string();
            })],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(result.cells[0].state, CoverageState::Covered);
        assert_eq!(result.covered, 1);
        assert_eq!(result.cells[0].owner.as_deref(), Some("账号A"));
    }

    #[test]
    fn breedable_when_mother_carries_and_same_account_male_exists() {
        let result = compute_stud_coverage(
            &[slot(5, GOLDEN, grade("大婉"))],
            &fixture_species(),
            &[
                pet_with(102, |p| {
                    p.gender = PetGender::Female;
                    p.nature = GOLDEN.to_string();
                }),
                pet_with(102, |p| {
                    p.gender = PetGender::Male;
                    p.nature = "开朗".to_string();
                }),
            ],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(result.cells[0].state, CoverageState::Breedable);
        assert_eq!(result.covered, 0);
        assert_eq!(result.passed_groups, 0);
        assert_eq!(result.cells[0].owner.as_deref(), Some("账号A"));
    }

    #[test]
    fn cross_account_mother_and_male_is_missing_stud_not_breedable() {
        let result = compute_stud_coverage(
            &[slot(5, GOLDEN, grade("大婉"))],
            &fixture_species(),
            &[
                pet_with(102, |p| {
                    p.gender = PetGender::Female;
                    p.account = "手机".to_string();
                }),
                pet_with(102, |p| {
                    p.gender = PetGender::Male;
                    p.nature = "开朗".to_string();
                    p.account = "平板".to_string();
                }),
            ],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(result.cells[0].state, CoverageState::MissingStud);
    }

    #[test]
    fn female_species_that_cannot_produce_male_is_not_a_mother_source() {
        let mut all = fixture_species();
        // 102 改成只能出母。
        if let Some(entry) = all.iter_mut().find(|entry| entry.game_id == 102) {
            entry.male_capable = Some(false);
        }
        let result = compute_stud_coverage(
            &[slot(5, GOLDEN, grade("大婉"))],
            &all,
            &[
                pet_with(102, |p| {
                    p.gender = PetGender::Female;
                }),
                pet_with(102, |p| {
                    p.gender = PetGender::Unknown;
                    p.nature = "开朗".to_string();
                }),
            ],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(result.cells[0].state, CoverageState::Empty);
        // 补上同账号公也不能 breedable，因为母不给力。
        let result = compute_stud_coverage(
            &[slot(5, GOLDEN, grade("大婉"))],
            &all,
            &[
                pet_with(102, |p| {
                    p.gender = PetGender::Female;
                }),
                pet_with(102, |p| {
                    p.gender = PetGender::Male;
                    p.nature = "开朗".to_string();
                }),
            ],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(result.cells[0].state, CoverageState::Empty);
    }

    #[test]
    fn empty_when_no_pet_carries_target_nature() {
        let result = compute_stud_coverage(
            &[slot(6, GOLDEN, grade("大婉"))],
            &fixture_species(),
            &[pet_with(103, |p| p.nature = "开朗".to_string())],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(result.cells[0].state, CoverageState::Empty);
    }

    #[test]
    fn empty_when_no_same_grade_pet_exists() {
        let result = compute_stud_coverage(
            &[slot(6, GOLDEN, grade("大婉"))],
            &fixture_species(),
            &[pet_with(103, |p| p.voice_db = 50.0)],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(result.cells[0].state, CoverageState::Empty);
    }

    #[test]
    fn wrong_body_grade_does_not_count() {
        let result = compute_stud_coverage(
            &[slot(2, GOLDEN, grade("小婉"))],
            &fixture_species(),
            &[pet(101)],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(result.cells[0].state, CoverageState::Empty);
    }

    #[test]
    fn wrong_voice_direction_does_not_count() {
        let result = compute_stud_coverage(
            &[slot(2, GOLDEN, grade("大婉"))],
            &fixture_species(),
            &[pet_with(101, |p| p.voice_db = -100.0)],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(result.cells[0].state, CoverageState::Empty);
    }

    #[test]
    fn grades_are_independent_within_same_cell() {
        let result = compute_stud_coverage(
            &[
                slot(2, GOLDEN, grade("大婉")),
                slot(2, GOLDEN, grade("小婉")),
            ],
            &fixture_species(),
            &[pet_with(101, |p| p.medal_body = "小不点".to_string())],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(
            result.cells.iter().map(|c| c.state).collect::<Vec<_>>(),
            vec![CoverageState::Empty, CoverageState::Covered]
        );
        assert_eq!(result.covered, 1);
    }

    #[test]
    fn dual_group_pet_counts_in_both_groups() {
        let result = compute_stud_coverage(
            &[
                slot(2, GOLDEN, grade("大婉")),
                slot(6, GOLDEN, grade("大婉")),
            ],
            &fixture_species(),
            &[pet(104)],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(
            result.cells.iter().map(|c| c.state).collect::<Vec<_>>(),
            vec![CoverageState::Covered, CoverageState::Covered]
        );
        assert_eq!(result.covered, 2);
    }

    #[test]
    fn group_summary_uses_worst_state() {
        let result = compute_stud_coverage(
            &[
                slot(6, GOLDEN, grade("大婉")),
                slot(6, "开朗", grade("大婉")),
            ],
            &fixture_species(),
            &[pet(103)],
            &names(),
            TargetMode::Perfect,
        );
        let summary = result
            .group_summary
            .iter()
            .find(|row| row.group_id == 6)
            .unwrap();
        assert_eq!(summary.covered, 1);
        assert_eq!(summary.total, 2);
        assert_eq!(summary.state, CoverageState::Empty);
        assert!(!is_group_passed(summary));
    }

    #[test]
    fn empty_slots_produce_empty_matrix() {
        let result =
            compute_stud_coverage(&[], &fixture_species(), &[], &names(), TargetMode::Perfect);
        assert_eq!(result.total, 0);
        assert!(result.cells.is_empty());
        assert!(result.group_summary.is_empty());
        assert_eq!(result.group_count, 0);
        assert_eq!(result.passed_groups, 0);
    }

    #[test]
    fn medal_mode_accepts_97_db_but_perfect_does_not() {
        let near_full = pet_with(101, |p| p.voice_db = 97.0);
        let slots = [slot(2, GOLDEN, grade("大婉"))];
        let medal = compute_stud_coverage(
            &slots,
            &fixture_species(),
            std::slice::from_ref(&near_full),
            &names(),
            TargetMode::Medal,
        );
        assert_eq!(medal.cells[0].state, CoverageState::Covered);
        let perfect = compute_stud_coverage(
            &slots,
            &fixture_species(),
            &[near_full],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(perfect.cells[0].state, CoverageState::Empty);
    }

    #[test]
    fn single_medal_mode_uses_matching_body_medal_only() {
        let slots = [CoverageSlot {
            group_id: 2,
            nature_id: 0,
            nature_name: GOLDEN.to_string(),
            grade: TargetGrade::Single(SingleMedal::BigBody),
        }];
        // 只有体型牌也能命中，即使声音只有 50。
        let result = compute_stud_coverage(
            &slots,
            &fixture_species(),
            &[pet_with(101, |p| p.voice_db = 50.0)],
            &names(),
            TargetMode::Single,
        );
        assert_eq!(result.cells[0].state, CoverageState::Covered);
    }

    #[test]
    fn passed_groups_counts_only_fully_covered_groups() {
        let result = compute_stud_coverage(
            &[
                slot(2, GOLDEN, grade("大婉")),
                slot(6, GOLDEN, grade("大婉")),
                slot(6, "开朗", grade("大婉")),
            ],
            &fixture_species(),
            &[pet(104)],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(result.group_count, 2);
        assert_eq!(result.passed_groups, 1);
        // groupSummary 顺序 = 槽位里组首次出现顺序。
        assert_eq!(
            result
                .group_summary
                .iter()
                .map(|row| row.group_id)
                .collect::<Vec<_>>(),
            vec![2, 6]
        );
    }

    #[test]
    fn passed_groups_is_zero_when_everything_empty() {
        let result = compute_stud_coverage(
            &[
                slot(2, GOLDEN, grade("大婉")),
                slot(6, GOLDEN, grade("大婉")),
            ],
            &fixture_species(),
            &[],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(result.group_count, 2);
        assert_eq!(result.passed_groups, 0);
    }

    #[test]
    fn by_account_does_not_share_progress() {
        let result = compute_stud_coverage_by_account(
            &[slot(2, GOLDEN, grade("大婉"))],
            &fixture_species(),
            &[
                pet_with(101, |p| {
                    p.gender = PetGender::Male;
                    p.account = "账号甲".to_string();
                }),
                pet_with(101, |p| {
                    p.gender = PetGender::Female;
                    p.account = "账号乙".to_string();
                }),
            ],
            &names(),
            TargetMode::Perfect,
        );
        let find = |account: &str| {
            result
                .iter()
                .find(|(name, _)| name == account)
                .map(|(_, coverage)| &coverage.cells[0].state)
        };
        assert_eq!(find("账号甲"), Some(&CoverageState::Covered));
        assert_eq!(find("账号乙"), Some(&CoverageState::MissingStud));
        assert_eq!(
            result
                .iter()
                .map(|(account, _)| account.as_str())
                .collect::<Vec<_>>(),
            vec!["账号甲", "账号乙"]
        );
    }

    #[test]
    fn accounts_without_pets_are_omitted_preserving_order() {
        let result = compute_stud_coverage_by_account(
            &[slot(2, GOLDEN, grade("大婉"))],
            &fixture_species(),
            &[
                pet_with(101, |p| p.account = "乙".to_string()),
                pet_with(101, |p| p.account = "甲".to_string()),
                pet_with(101, |p| p.account = "乙".to_string()),
            ],
            &names(),
            TargetMode::Perfect,
        );
        assert_eq!(
            result
                .iter()
                .map(|(account, _)| account.as_str())
                .collect::<Vec<_>>(),
            vec!["乙", "甲"]
        );
        assert_eq!(result[0].1.cells[0].matched.len(), 2);
    }

    #[test]
    fn matched_keeps_input_order_and_cells_are_independent() {
        let first = pet(104);
        let second = pet_with(104, |p| p.gender = PetGender::Female);
        let slots: Vec<CoverageSlot> = ["固执", "开朗", "胆小", "急躁"]
            .iter()
            .flat_map(|name| [slot(2, name, grade("大婉")), slot(6, name, grade("大婉"))])
            .collect();
        let result = compute_stud_coverage(
            &slots,
            &fixture_species(),
            &[first.clone(), second.clone()],
            &names(),
            TargetMode::Perfect,
        );
        for cell in &result.cells {
            assert_eq!(cell.matched, vec![first.clone(), second.clone()]);
        }
        // 每格是独立 Vec，不是共享同一块内存。
        assert_ne!(
            result.cells[0].matched.as_ptr(),
            result.cells[2].matched.as_ptr()
        );
        // 修一份不影响另一份。
        let mut result = result;
        result.cells[0].matched.clear();
        assert_eq!(result.cells[2].matched.len(), 2);
    }

    #[test]
    fn matched_pets_of_cell_and_owner_fallback() {
        let index = build_coverage_index(&fixture_species());
        let owned = vec![
            pet_with(104, |p| {
                p.gender = PetGender::Unknown;
                p.account = "未知号".to_string();
            }),
            pet_with(104, |p| {
                p.gender = PetGender::Male;
                p.nature = "开朗".to_string();
                p.account = "甲".to_string();
            }),
            pet_with(101, |p| p.account = "别组".to_string()),
            pet_with(104, |p| {
                p.account = "别组".to_string();
                p.nature = "急躁".to_string();
            }),
        ];
        let matched = matched_pets_of_cell(&owned, &index, 6, grade("大婉"), TargetMode::Perfect);
        assert_eq!(matched.len(), 3); // 未知、开朗公、双组公；101 不在 6 组
        assert_eq!(matched[0].account, "未知号");
        let slot = slot(6, GOLDEN, grade("大婉"));
        // 未知性别的固执不算公母；第一只非未知是开朗公 → 归开朗公账号。
        assert_eq!(owner_account_for(&matched, &slot).as_deref(), Some("甲"));
        assert_eq!(owner_account_for(&[], &slot), None);
        // 没有带性格的公时，带性格的母优先于其他非未知性别。
        let mother = pet_with(104, |p| {
            p.gender = PetGender::Female;
            p.account = "母号".to_string();
        });
        assert_eq!(
            owner_account_for(&[matched[1].clone(), mother.clone()], &slot).as_deref(),
            Some("母号")
        );
    }

    #[test]
    fn worst_rank_orders_states() {
        assert_eq!(
            worst(CoverageState::Covered, CoverageState::Empty),
            CoverageState::Empty
        );
        assert_eq!(
            worst(CoverageState::Empty, CoverageState::Covered),
            CoverageState::Empty
        );
        assert_eq!(
            worst(CoverageState::Covered, CoverageState::Breedable),
            CoverageState::Breedable
        );
        assert_eq!(
            worst(CoverageState::Breedable, CoverageState::MissingStud),
            CoverageState::MissingStud
        );
        assert_eq!(
            worst(CoverageState::MissingStud, CoverageState::MissingStud),
            CoverageState::MissingStud
        );
    }
}
