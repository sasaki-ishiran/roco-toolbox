//! 推荐性格（对应 `src/domain/recommendedNatures.ts` 的默认口径，2026-10-25 母本口径）。
//!
//! 一颗蛋的默认推荐性格优先级：
//! 1. 图鉴烘焙好的 `eggRecommendedNatures`；
//! 2. 进化链最高形态的 PVP 推荐（排除首领形态；无推荐时选最高阶第一只）；
//! 3. 种族值兜底（`fallbackNature`）；最后空。
//!
//! 用户覆盖表、本地存储与云同步不在本内核范围内；调用方拿默认值后再自行套覆盖。

use std::collections::HashMap;

use crate::species::{PetStats, Species};

/// 按种族值兜底推荐性格（`src/domain/studRecommendations.ts` 的 `fallbackNature`）。
pub fn fallback_nature(stats: &PetStats) -> String {
    if stats.spe > stats.atk.max(stats.spa) + 10.0 {
        return "胆小".to_string();
    }
    if stats.spa > stats.atk {
        return "聪明".to_string();
    }
    if stats.atk > stats.spa {
        return "固执".to_string();
    }
    if stats.hp >= stats.def.max(stats.spd)
        && (stats.atk + stats.spa) * 2.0 < stats.hp + stats.def + stats.spd
    {
        return "沉默".to_string();
    }
    "踏实".to_string()
}

fn is_lord_form(entry: &Species) -> bool {
    entry.form.as_deref() == Some("首领形态") || entry.is_lord_evolution == Some(true)
}

fn has_natures(list: Option<&Vec<String>>) -> bool {
    list.is_some_and(|items| !items.is_empty())
}

/// 一颗蛋的默认推荐性格（不含用户覆盖）。
///
/// 图鉴按 gameId 顺序传入；找不到蛋物种返回空。`eggGameId == 0` 会被视为有效查询值，
/// 但不会命中正常物种（与原实现的 `find` 一致）。
pub fn default_egg_natures(species: &[Species], egg_game_id: u32) -> Vec<String> {
    let Some(base) = species.iter().find(|entry| entry.game_id == egg_game_id) else {
        return Vec::new();
    };
    if let Some(baked) = base
        .egg_recommended_natures
        .as_ref()
        .filter(|v| !v.is_empty())
    {
        return baked.clone();
    }
    let chain: Vec<&Species> = match base.evolution_id.as_deref().filter(|id| !id.is_empty()) {
        Some(evolution_id) => species
            .iter()
            .filter(|entry| entry.evolution_id.as_deref() == Some(evolution_id))
            .collect(),
        None => vec![base],
    };
    let normal: Vec<&Species> = chain.iter().copied().filter(|e| !is_lord_form(e)).collect();
    let pool: Vec<&Species> = if normal.is_empty() {
        chain.clone()
    } else {
        normal
    };
    let max_stage = pool
        .iter()
        .map(|entry| entry.stage.unwrap_or(0))
        .max()
        .unwrap_or(0);
    let top: Vec<&Species> = pool
        .iter()
        .copied()
        .filter(|entry| entry.stage.unwrap_or(0) == max_stage)
        .collect();
    let chosen = top
        .iter()
        .copied()
        .find(|entry| has_natures(entry.recommended_natures.as_ref()))
        .or_else(|| top.first().copied())
        .unwrap_or(base);
    if let Some(natures) = chosen
        .recommended_natures
        .as_ref()
        .filter(|v| !v.is_empty())
    {
        return natures.clone();
    }
    if let Some(stats) = chosen.stats.as_ref() {
        return vec![fallback_nature(stats)];
    }
    if let Some(stats) = base.stats.as_ref() {
        return vec![fallback_nature(stats)];
    }
    Vec::new()
}

/// 用户 / 组长按蛋覆盖的推荐性格表（键是蛋 gameId 的字符串形式）。
pub type NatureOverrides = HashMap<String, Vec<String>>;

/// 一颗蛋当前的推荐性格：用户覆盖（非空）优先，否则图鉴默认。
pub fn egg_natures(
    species: &[Species],
    egg_game_id: u32,
    overrides: Option<&NatureOverrides>,
) -> Vec<String> {
    if let Some(override_natures) = overrides
        .and_then(|map| map.get(&egg_game_id.to_string()))
        .filter(|list| !list.is_empty())
    {
        return override_natures.clone();
    }
    default_egg_natures(species, egg_game_id)
}

/// 生成「物种 gameId → 默认推荐性格」的解析器（对应 `createNaturesResolver` 不带覆盖）。
///
/// 按精灵自己的物种查：先取其 `eggGameId`，再按蛋物种算默认推荐；无蛋血脉返回空。
pub fn natures_resolver(species: &[Species]) -> impl Fn(u32) -> Vec<String> + '_ {
    let by_game_id: HashMap<u32, u32> = species
        .iter()
        .filter_map(|entry| entry.egg_game_id.map(|egg| (entry.game_id, egg)))
        .collect();
    move |game_id| match by_game_id.get(&game_id) {
        Some(&egg_game_id) => default_egg_natures(species, egg_game_id),
        None => Vec::new(),
    }
}

/// 单物种推荐性格（有 PVP 推荐取全部；否则种族值兜底；无数据为空）。
pub fn recommended_natures_for_species(entry: Option<&Species>) -> Vec<String> {
    let Some(entry) = entry else {
        return Vec::new();
    };
    if let Some(list) = entry.recommended_natures.as_ref().filter(|v| !v.is_empty()) {
        return list.clone();
    }
    entry
        .stats
        .as_ref()
        .map(|stats| vec![fallback_nature(stats)])
        .unwrap_or_default()
}

/// 图鉴烘焙口径：`物种 gameId → 整条进化链顶端形态的推荐性格`。
pub fn build_chain_top_natures(species: &[Species]) -> HashMap<u32, Vec<String>> {
    let mut chain_keys: Vec<String> = Vec::new();
    let mut by_chain: HashMap<String, Vec<&Species>> = HashMap::new();
    for entry in species {
        let key = match entry.evolution_id.as_deref().filter(|id| !id.is_empty()) {
            Some(id) => id.to_string(),
            None => format!("solo:{}", entry.game_id),
        };
        if !by_chain.contains_key(&key) {
            chain_keys.push(key.clone());
        }
        by_chain.entry(key).or_default().push(entry);
    }
    let mut result: HashMap<u32, Vec<String>> = HashMap::new();
    for key in chain_keys {
        let members = &by_chain[&key];
        let normal: Vec<&Species> = members
            .iter()
            .copied()
            .filter(|entry| !is_lord_form(entry))
            .collect();
        let pool: Vec<&Species> = if normal.is_empty() {
            members.clone()
        } else {
            normal
        };
        let max_stage = pool
            .iter()
            .map(|entry| entry.stage.unwrap_or(0))
            .max()
            .unwrap_or(0);
        let top: Vec<&Species> = pool
            .into_iter()
            .filter(|entry| entry.stage.unwrap_or(0) == max_stage)
            .collect();
        let chosen = top
            .iter()
            .copied()
            .find(|entry| has_natures(entry.recommended_natures.as_ref()))
            .or_else(|| top.first().copied());
        if let Some(chosen) = chosen {
            let natures = chosen.recommended_natures.clone().unwrap_or_default();
            result.insert(chosen.game_id, natures.clone());
            for entry in members {
                result.insert(entry.game_id, natures.clone());
            }
        }
    }
    result
}

/// 一只精灵自己能换到的性格：链顶推荐优先，整链无推荐时退回单物种种族值兜底。
pub fn swappable_natures_for_species(
    entry: Option<&Species>,
    chain_top: Option<&HashMap<u32, Vec<String>>>,
) -> Vec<String> {
    let Some(entry) = entry else {
        return Vec::new();
    };
    if let Some(list) = chain_top
        .and_then(|map| map.get(&entry.game_id))
        .filter(|v| !v.is_empty())
    {
        return list.clone();
    }
    recommended_natures_for_species(Some(entry))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stats(hp: f64, atk: f64, def: f64, spa: f64, spd: f64, spe: f64) -> PetStats {
        PetStats {
            hp,
            atk,
            def,
            spa,
            spd,
            spe,
        }
    }

    fn mk(game_id: u32, evolution_id: Option<&str>, stage: i32) -> Species {
        Species {
            key: format!("k{game_id}"),
            game_id,
            name: format!("种{game_id}"),
            egg_game_id: Some(1),
            evolution_id: evolution_id.map(str::to_string),
            stage: Some(stage),
            ..Species::default()
        }
    }

    #[test]
    fn fallback_nature_matches_ts_table() {
        // 速度超过双攻最大值 10 以上 → 胆小
        assert_eq!(
            fallback_nature(&stats(50.0, 60.0, 50.0, 70.0, 50.0, 81.0)),
            "胆小"
        );
        // 恰好 +10 不算「超过」
        assert_eq!(
            fallback_nature(&stats(50.0, 60.0, 50.0, 70.0, 50.0, 80.0)),
            "聪明"
        );
        // 特攻高 → 聪明；物攻高 → 固执
        assert_eq!(
            fallback_nature(&stats(50.0, 60.0, 50.0, 70.0, 50.0, 60.0)),
            "聪明"
        );
        assert_eq!(
            fallback_nature(&stats(50.0, 70.0, 50.0, 60.0, 50.0, 60.0)),
            "固执"
        );
        // 双攻相等且肉 → 沉默
        assert_eq!(
            fallback_nature(&stats(100.0, 50.0, 100.0, 50.0, 100.0, 50.0)),
            "沉默"
        );
        // 双攻相等但不肉 → 踏实
        assert_eq!(
            fallback_nature(&stats(50.0, 60.0, 50.0, 60.0, 50.0, 50.0)),
            "踏实"
        );
    }

    #[test]
    fn baked_egg_natures_take_priority_over_chain() {
        let mut base = mk(1, Some("chain"), 1);
        base.egg_recommended_natures = Some(vec!["固执".into(), "开朗".into()]);
        let top = mk(2, Some("chain"), 3);
        // 空数组的烘焙值视为没有
        let mut empty_baked = mk(10, Some("chain2"), 1);
        empty_baked.egg_recommended_natures = Some(vec![]);
        let mut top2 = mk(11, Some("chain2"), 2);
        top2.recommended_natures = Some(vec!["胆小".into()]);
        let species = vec![base, top, empty_baked, top2];
        assert_eq!(default_egg_natures(&species, 1), vec!["固执", "开朗"]);
        assert_eq!(default_egg_natures(&species, 10), vec!["胆小"]);
    }

    #[test]
    fn picks_highest_stage_non_lord_with_pvp_natures() {
        let base = mk(1, Some("c1"), 1);
        let mut mid = mk(2, Some("c1"), 2);
        mid.recommended_natures = Some(vec!["开朗".into()]);
        let mut top_no_pvp = mk(3, Some("c1"), 3);
        top_no_pvp.form = Some("普通".into());
        let mut lord = mk(4, Some("c1"), 4);
        lord.form = Some("首领形态".into());
        lord.recommended_natures = Some(vec!["首领推荐".into()]);
        let mut lord2 = mk(5, Some("c1"), 4);
        lord2.is_lord_evolution = Some(true);
        lord2.recommended_natures = Some(vec!["首领推荐2".into()]);
        let species = vec![base, mid, top_no_pvp, lord, lord2];
        // 最高阶普通形态是 3（无 PVP 推荐）→ fallback top[0] 无 stats → base 无 stats → 空；
        // 不应回落去取低阶 2 的推荐，也不应取首领形态的推荐。
        assert_eq!(default_egg_natures(&species, 1), Vec::<String>::new());
    }

    #[test]
    fn top_stage_picks_first_with_natures_even_if_no_stats() {
        let base = mk(1, Some("c2"), 1);
        let mut top_a = mk(2, Some("c2"), 2);
        top_a.stats = Some(stats(100.0, 50.0, 100.0, 50.0, 100.0, 50.0));
        let mut top_b = mk(3, Some("c2"), 2);
        top_b.recommended_natures = Some(vec!["固执".into()]);
        let species = vec![base, top_a, top_b];
        assert_eq!(default_egg_natures(&species, 1), vec!["固执"]);
        // 移除 top_b 的推荐后选 top_a 的种族值兜底（不回落 base）
        let mut species2 = species.clone();
        species2[2].recommended_natures = Some(vec![]);
        assert_eq!(default_egg_natures(&species2, 1), vec!["沉默"]);
    }

    #[test]
    fn falls_back_to_base_stats_when_chosen_has_none() {
        let mut base = mk(1, Some("c3"), 1);
        base.stats = Some(stats(60.0, 80.0, 50.0, 70.0, 50.0, 60.0));
        let top = mk(2, Some("c3"), 2);
        let species = vec![base, top];
        assert_eq!(default_egg_natures(&species, 1), vec!["固执"]);
    }

    #[test]
    fn when_every_chain_entry_is_lord_uses_chain_itself() {
        let mut base = mk(1, Some("c4"), 1);
        base.form = Some("首领形态".into());
        base.recommended_natures = Some(vec!["开朗".into()]);
        let mut other = mk(2, Some("c4"), 2);
        other.is_lord_evolution = Some(true);
        other.recommended_natures = Some(vec!["胆小".into()]);
        let species = vec![base, other];
        assert_eq!(default_egg_natures(&species, 1), vec!["胆小"]);
    }

    #[test]
    fn empty_or_missing_evolution_id_treats_base_as_chain() {
        let mut base = mk(1, Some(""), 1);
        base.recommended_natures = Some(vec!["固执".into()]);
        let mut sibling = mk(2, Some(""), 5);
        sibling.recommended_natures = Some(vec!["开朗".into()]);
        let species = vec![base, sibling];
        assert_eq!(default_egg_natures(&species, 1), vec!["固执"]);
        assert_eq!(default_egg_natures(&species, 999), Vec::<String>::new());
    }

    #[test]
    fn missing_stage_defaults_to_zero_and_missing_egg_returns_empty() {
        let mut base = mk(1, Some("c5"), 0);
        base.stage = None;
        let mut top = mk(2, Some("c5"), 0);
        top.stage = None;
        top.recommended_natures = Some(vec!["踏实".into()]);
        let species = vec![base, top];
        assert_eq!(default_egg_natures(&species, 1), vec!["踏实"]);
        let mut no_egg = mk(7, None, 1);
        no_egg.recommended_natures = Some(vec!["聪明".into()]);
        no_egg.egg_game_id = None;
        let species2 = vec![no_egg];
        assert_eq!(default_egg_natures(&species2, 7), vec!["聪明"]);
    }

    #[test]
    fn resolver_maps_form_to_its_egg_defaults() {
        let base = mk(1, Some("c6"), 1);
        let mut evolved = mk(2, Some("c6"), 2);
        evolved.recommended_natures = Some(vec!["固执".into()]);
        evolved.egg_game_id = Some(1);
        let no_egg = Species {
            game_id: 9,
            egg_game_id: None,
            ..Species::default()
        };
        let species = vec![base, evolved, no_egg];
        let resolver = natures_resolver(&species);
        assert_eq!(resolver(2), vec!["固执"]);
        assert_eq!(resolver(9), Vec::<String>::new());
        assert_eq!(resolver(404), Vec::<String>::new());
    }
}
