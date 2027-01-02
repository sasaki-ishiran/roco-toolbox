//! 图鉴纯规则（从 `src/domain/pokedex.ts` 的筛选/排序/配对/拥有统计部分移植；静态图鉴数据仍由 TS 侧提供）。
use std::collections::{HashMap, HashSet};

use crate::pet_filters::OwnedPet;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PokedexEntry {
    #[serde(default)]
    pub recommended_natures: Vec<String>,
    #[serde(default)]
    pub egg_recommended_natures: Vec<String>,
    #[serde(default)]
    pub family_text: Option<String>,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub game_id: u32,
    #[serde(default)]
    pub form: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub official_name: String,
    #[serde(default)]
    pub number: String,
    #[serde(default)]
    pub types: Vec<String>,
    #[serde(default)]
    pub egg_groups: Vec<i32>,
    #[serde(default)]
    pub stage: Option<i32>,
    #[serde(default)]
    pub has_shiny: bool,
    #[serde(default)]
    pub stats: Option<HashMap<String, f64>>,
    #[serde(default)]
    pub evolution_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PokedexOwnedFilter {
    All,
    Owned,
    Unowned,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PokedexMatchMode {
    Multi,
    Dual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PokedexSortDirection {
    Asc,
    Desc,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PokedexFilters {
    #[serde(default)]
    pub nature: Option<String>,
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub types: Vec<String>,
    #[serde(default = "default_multi")]
    pub type_mode: PokedexMatchMode,
    #[serde(default)]
    pub egg_groups: Vec<i32>,
    #[serde(default = "default_multi")]
    pub egg_group_mode: PokedexMatchMode,
    #[serde(default = "default_all")]
    pub owned: PokedexOwnedFilter,
    #[serde(default)]
    pub stage: Option<i32>,
    #[serde(default)]
    pub shiny_only: bool,
}

fn default_multi() -> PokedexMatchMode {
    PokedexMatchMode::Multi
}
fn default_all() -> PokedexOwnedFilter {
    PokedexOwnedFilter::All
}

impl Default for PokedexFilters {
    fn default() -> Self {
        Self {
            query: String::new(),
            types: vec![],
            type_mode: PokedexMatchMode::Multi,
            egg_groups: vec![],
            egg_group_mode: PokedexMatchMode::Multi,
            owned: PokedexOwnedFilter::All,
            stage: None,
            nature: None,
            shiny_only: false,
        }
    }
}

pub fn can_pair_with_selection(
    partners: &HashMap<String, HashSet<String>>,
    candidate: &str,
    chosen: &[String],
) -> bool {
    if chosen.len() != 1 {
        return true;
    }
    partners
        .get(&chosen[0])
        .map(|set| set.contains(candidate))
        .unwrap_or(false)
}

/// 把多选结果收敛成合法的双选（去掉隐藏项以及与首项不搭配的后续项）。
pub fn sanitize_dual_selection<T: Clone + ToString>(
    values: &[T],
    partners: &HashMap<String, HashSet<String>>,
    hidden: &[String],
) -> Vec<T> {
    let hidden_set: HashSet<&String> = hidden.iter().collect();
    let mut kept: Vec<T> = Vec::new();
    for value in values {
        let key = value.to_string();
        if hidden_set.contains(&key) {
            continue;
        }
        if kept.is_empty() {
            kept.push(value.clone());
            continue;
        }
        if kept.len() == 1 {
            let first = kept[0].to_string();
            if partners
                .get(&first)
                .map(|set| set.contains(&key))
                .unwrap_or(false)
            {
                kept.push(value.clone());
            }
        }
    }
    kept
}

/// 按拥有精灵统计每个图鉴条目的拥有数量（`entry.key → count`）。
pub fn owned_counts_by_entry(entries: &[PokedexEntry], owned: &[OwnedPet]) -> HashMap<String, i64> {
    ordered_owned_counts(entries, owned).into_iter().collect()
}

/// Preserve first-hit insertion order for JavaScript Map consumers.
pub fn ordered_owned_counts(entries: &[PokedexEntry], owned: &[OwnedPet]) -> Vec<(String, i64)> {
    let mut counts = HashMap::new();
    let mut order = Vec::new();
    if owned.is_empty() || entries.is_empty() {
        return order;
    }
    let mut by_game_id: HashMap<u32, Vec<&PokedexEntry>> = HashMap::new();
    for entry in entries {
        by_game_id.entry(entry.game_id).or_default().push(entry);
    }
    for pet in owned {
        let Some(candidates) = by_game_id.get(&pet.game_id) else {
            continue;
        };
        let pet_form = pet.form.as_deref().unwrap_or("");
        for entry in candidates {
            if pet_form.is_empty() || pet_form == entry.form {
                let count = counts.entry(&entry.key).or_insert_with(|| {
                    order.push((entry.key.clone(), 0));
                    order.len() - 1
                });
                order[*count].1 += 1;
            }
        }
    }
    order
}

/// 某个图鉴条目对应的已拥有精灵（保留传入顺序；空形态视为通配）。
pub fn owned_pets_for_entry<'a>(entry: &PokedexEntry, owned: &'a [OwnedPet]) -> Vec<&'a OwnedPet> {
    owned
        .iter()
        .filter(|pet| {
            if pet.game_id != entry.game_id {
                return false;
            }
            let pet_form = pet.form.as_deref().unwrap_or("");
            pet_form.is_empty() || pet_form == entry.form
        })
        .collect()
}

/// 详情页「我的精灵」：同一进化链下所有图鉴形态对应的已拥有精灵；链标识缺失时退化为按当前条目匹配。
pub fn owned_pets_for_evolution_chain<'a>(
    entry: &PokedexEntry,
    owned: &'a [OwnedPet],
    entries: &[PokedexEntry],
) -> Vec<&'a OwnedPet> {
    let Some(evolution_id) = entry.evolution_id.as_deref().filter(|id| !id.is_empty()) else {
        return owned_pets_for_entry(entry, owned);
    };
    let mut forms_by_game_id: HashMap<u32, HashSet<String>> = HashMap::new();
    for candidate in entries {
        if candidate.evolution_id.as_deref() != Some(evolution_id) {
            continue;
        }
        forms_by_game_id
            .entry(candidate.game_id)
            .or_default()
            .insert(candidate.form.clone());
    }
    if forms_by_game_id.is_empty() {
        forms_by_game_id
            .entry(entry.game_id)
            .or_default()
            .insert(entry.form.clone());
    }
    owned
        .iter()
        .filter(|pet| {
            let Some(forms) = forms_by_game_id.get(&pet.game_id) else {
                return false;
            };
            let pet_form = pet.form.as_deref().unwrap_or("");
            pet_form.is_empty() || forms.contains(pet_form)
        })
        .collect()
}

/// 图鉴筛选：搜索词（名称/形态/官方名/编号，去首尾空格、忽略大小写）+ 各条件 AND。
pub fn filter_pokedex(
    entries: &[PokedexEntry],
    filters: &PokedexFilters,
    owned_count: impl FnMut(&str) -> i64,
) -> Vec<PokedexEntry> {
    filter_pokedex_indices(entries, filters, owned_count)
        .into_iter()
        .map(|index| entries[index].clone())
        .collect()
}

/// 与 `filter_pokedex` 完全同序、同短路的索引版：宿主按顺序提供 `owned_count` 计数时，
/// 回调次数与顺序（含重复 key）与 TS 原实现逐项一致。
pub fn filter_pokedex_indices(
    entries: &[PokedexEntry],
    filters: &PokedexFilters,
    mut owned_count: impl FnMut(&str) -> i64,
) -> Vec<usize> {
    let query = filters.query.trim().to_lowercase();
    entries
        .iter()
        .enumerate()
        .filter(|item| {
            let (_, entry) = *item;
            if !query.is_empty() {
                let haystacks = [
                    entry.name.as_str(),
                    entry.form.as_str(),
                    entry.official_name.as_str(),
                    entry.number.as_str(),
                ];
                if let Some(text) = &entry.family_text {
                    if !text.contains(&query) {
                        return false;
                    }
                } else if !haystacks
                    .iter()
                    .any(|value| value.to_lowercase().contains(&query))
                {
                    return false;
                }
            }
            if !filters.types.is_empty() {
                let hit = if filters.type_mode == PokedexMatchMode::Dual {
                    filters.types.iter().all(|t| entry.types.contains(t))
                } else {
                    filters.types.iter().any(|t| entry.types.contains(t))
                };
                if !hit {
                    return false;
                }
            }
            if !filters.egg_groups.is_empty() {
                let hit = if filters.egg_group_mode == PokedexMatchMode::Dual {
                    filters
                        .egg_groups
                        .iter()
                        .all(|g| entry.egg_groups.contains(g))
                } else {
                    filters
                        .egg_groups
                        .iter()
                        .any(|g| entry.egg_groups.contains(g))
                };
                if !hit {
                    return false;
                }
            }
            match filters.owned {
                PokedexOwnedFilter::Owned if owned_count(&entry.key) <= 0 => return false,
                PokedexOwnedFilter::Unowned if owned_count(&entry.key) > 0 => return false,
                _ => {}
            }
            if let Some(stage) = filters.stage {
                if entry.stage != Some(stage) {
                    return false;
                }
            }
            if filters
                .nature
                .as_deref()
                .is_some_and(|name| !nature_matches(entry, name))
            {
                return false;
            }
            if filters.shiny_only && !entry.has_shiny {
                return false;
            }
            true
        })
        .map(|(index, _)| index)
        .collect()
}

fn pokedex_number_order(entry: &PokedexEntry) -> f64 {
    // 与 Number.parseInt(entry.number, 10) 对齐：取前导整数，失败则 MAX_SAFE_INTEGER。
    entry
        .number
        .trim_start()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
        .unwrap_or(9_007_199_254_740_991.0)
}

/// 图鉴列表排序（不修改入参）：缺六维数据的条目无论正序倒序都排在最后；同值保持传入顺序。
pub fn sort_pokedex(
    entries: &[PokedexEntry],
    key: &str,
    direction: PokedexSortDirection,
) -> Vec<PokedexEntry> {
    let sign = if direction == PokedexSortDirection::Asc {
        1.0
    } else {
        -1.0
    };
    let mut indexed: Vec<(usize, &PokedexEntry)> = entries.iter().enumerate().collect();
    indexed.sort_by(|(a_index, a), (b_index, b)| {
        if key == "number" {
            let diff = (pokedex_number_order(a) - pokedex_number_order(b)) * sign;
            return if diff != 0.0 {
                diff.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
            } else {
                a_index.cmp(b_index)
            };
        }
        let a_value = a.stats.as_ref().and_then(|s| s.get(key)).copied();
        let b_value = b.stats.as_ref().and_then(|s| s.get(key)).copied();
        match (a_value, b_value) {
            (None, None) => a_index.cmp(b_index),
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (Some(_), None) => std::cmp::Ordering::Less,
            (Some(av), Some(bv)) => {
                let diff = (av - bv) * sign;
                if diff != 0.0 {
                    diff.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
                } else {
                    a_index.cmp(b_index)
                }
            }
        }
    });
    indexed.into_iter().map(|(_, e)| e.clone()).collect()
}

/// 10 分制性别比例 → 百分比（公 + 母恒为 100）；缺数据 / 全 0 / 非法返回 None。
pub fn format_gender_ratio(male: Option<f64>, female: Option<f64>) -> Option<(i64, i64)> {
    let (male, female) = (male?, female?);
    if !male.is_finite() || !female.is_finite() || male < 0.0 || female < 0.0 {
        return None;
    }
    let total = male + female;
    if total <= 0.0 {
        return None;
    }
    let male_percent = ((male / total) * 100.0).round() as i64;
    Some((male_percent, 100 - male_percent))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(key: &str, game_id: u32, form: &str, number: &str) -> PokedexEntry {
        PokedexEntry {
            key: key.into(),
            game_id,
            form: form.into(),
            name: format!("名{}", key),
            number: number.into(),
            ..Default::default()
        }
    }

    fn pet(game_id: u32, form: Option<&str>) -> OwnedPet {
        let mut p: OwnedPet =
            serde_json::from_value(serde_json::json!({ "gameId": game_id, "name": "兽" })).unwrap();
        p.form = form.map(|s| s.to_string());
        p
    }

    #[test]
    fn dual_selection_rules() {
        let mut partners: HashMap<String, HashSet<String>> = HashMap::new();
        partners.insert(
            "火".into(),
            HashSet::from(["草".to_string(), "风".to_string()]),
        );
        assert!(can_pair_with_selection(&partners, "草", &["火".into()]));
        assert!(!can_pair_with_selection(&partners, "水", &["火".into()]));
        assert!(can_pair_with_selection(&partners, "任意", &[]));
        let values = vec![
            "隐藏".to_string(),
            "火".into(),
            "水".into(),
            "草".into(),
            "风".into(),
        ];
        let out = sanitize_dual_selection(&values, &partners, &["隐藏".to_string()]);
        assert_eq!(out, vec!["火".to_string(), "草".to_string()]);
        let nums = vec![1i32, 2, 3];
        assert_eq!(
            sanitize_dual_selection(&nums, &HashMap::new(), &[]),
            vec![1]
        );
    }

    #[test]
    fn owned_counts_and_evolution_chain() {
        let entries = vec![
            entry("a", 10, "普通", "001"),
            entry("b", 10, "异色", "001"),
            entry("c", 11, "普通", "002"),
        ];
        let owned = vec![
            pet(10, None),
            pet(10, Some("异色")),
            pet(11, Some("普通")),
            pet(99, None),
        ];
        let counts = owned_counts_by_entry(&entries, &owned);
        assert_eq!(counts.get("a"), Some(&1));
        assert_eq!(counts.get("b"), Some(&2));
        assert_eq!(counts.get("c"), Some(&1));
        assert_eq!(owned_pets_for_entry(&entries[1], &owned).len(), 2);
        let mut chain = entries.clone();
        chain[0].evolution_id = Some("evo:1".into());
        chain[1].evolution_id = Some("evo:1".into());
        let got = owned_pets_for_evolution_chain(&chain[0], &owned, &chain);
        assert_eq!(got.len(), 2);
        assert_eq!(
            owned_pets_for_evolution_chain(&entries[2], &owned, &entries).len(),
            1
        );
    }

    #[test]
    fn filter_and_sort_and_gender() {
        let mut a = entry("a", 1, "", "010");
        a.name = "Alpha".into();
        a.types = vec!["火".into(), "风".into()];
        a.egg_groups = vec![2, 5];
        a.stage = Some(1);
        a.has_shiny = true;
        a.stats = Some(HashMap::from([("hp".to_string(), 50.0)]));
        let mut b = entry("b", 2, "", "002");
        b.name = "Beta".into();
        b.types = vec!["火".into()];
        b.egg_groups = vec![2];
        b.stage = Some(2);
        b.stats = Some(HashMap::from([("hp".to_string(), 70.0)]));
        let c = entry("c", 3, "", "003");
        let entries = vec![a, b, c];
        let counts = HashMap::from([("a".to_string(), 1i64)]);
        let owned_count = |key: &str| *counts.get(key).unwrap_or(&0);
        let mut f = PokedexFilters {
            query: "  alpha ".into(),
            ..Default::default()
        };
        assert_eq!(filter_pokedex(&entries, &f, owned_count).len(), 1);
        f = PokedexFilters {
            types: vec!["火".into(), "风".into()],
            type_mode: PokedexMatchMode::Dual,
            ..Default::default()
        };
        assert_eq!(filter_pokedex(&entries, &f, owned_count)[0].key, "a");
        f = PokedexFilters {
            egg_groups: vec![2],
            stage: Some(2),
            owned: PokedexOwnedFilter::Unowned,
            ..Default::default()
        };
        assert_eq!(filter_pokedex(&entries, &f, owned_count)[0].key, "b");
        f = PokedexFilters {
            shiny_only: true,
            ..Default::default()
        };
        assert_eq!(filter_pokedex(&entries, &f, owned_count).len(), 1);
        f = PokedexFilters {
            owned: PokedexOwnedFilter::Owned,
            ..Default::default()
        };
        assert_eq!(filter_pokedex(&entries, &f, owned_count).len(), 1);
        let desc = sort_pokedex(&entries, "hp", PokedexSortDirection::Desc);
        let keys: Vec<&str> = desc.iter().map(|e| e.key.as_str()).collect();
        assert_eq!(keys, vec!["b", "a", "c"], "缺数据排最后，倒序亦然");
        let asc = sort_pokedex(&entries, "number", PokedexSortDirection::Asc);
        assert_eq!(
            asc.iter().map(|e| e.key.as_str()).collect::<Vec<_>>(),
            vec!["b", "c", "a"]
        );
        assert_eq!(format_gender_ratio(Some(7.0), Some(3.0)), Some((70, 30)));
        assert_eq!(format_gender_ratio(Some(0.0), Some(0.0)), None);
        assert_eq!(format_gender_ratio(None, None), None);
        assert_eq!(format_gender_ratio(Some(-1.0), Some(2.0)), None);
    }
}

pub fn nature_matches(entry: &PokedexEntry, name: &str) -> bool {
    entry
        .recommended_natures
        .iter()
        .chain(&entry.egg_recommended_natures)
        .any(|n| n == name)
}
