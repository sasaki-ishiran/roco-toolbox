//! 多人母本共享：由已发布摘要派生「谁有、谁缺、谁未知」（移植自 `src/domain/motherSharing.ts`）。
//!
//! 未知（未发布 / 已停止共享 / 图鉴或口径不一致）不能当成缺；
//! 「已发布成员均无」与「小组都没有」是两句不同的话。

use crate::eggs::is_breedable_group;
use crate::species::{species_display_name, Species};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::HashMap;

/// 母本资源的口径模式。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MotherResourceMode {
    Single,
    Medal,
    Perfect,
}

/// 母本资源口径版本（2026-11-17 v4）。模式编进 criteriaId，切模式后旧摘要自动不可比较。
pub fn mother_resource_criteria_id_of(mode: MotherResourceMode) -> &'static str {
    match mode {
        MotherResourceMode::Single => "all-mothers-v4-single",
        MotherResourceMode::Medal => "all-mothers-v4-medal",
        MotherResourceMode::Perfect => "all-mothers-v4-perfect",
    }
}

/// 一个共享的游戏账号（只保留比较所需字段）。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SharedMotherAccount {
    pub account_key: String,
    pub account_name: String,
    pub source_exported_at: String,
    pub egg_game_ids: Vec<u32>,
}

/// 一份已发布的母本摘要（比较只用 criteriaId / catalogVersion / accounts）。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PublishedMotherResource {
    pub criteria_id: String,
    pub catalog_version: String,
    pub accounts: Vec<SharedMotherAccount>,
}

/// 母本组成员（只保留比较所需字段）。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MotherGroupMember {
    pub account_id: String,
    pub display_name: String,
    pub joined_at: i64,
    pub resource_revision: i64,
    pub resource: Option<PublishedMotherResource>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherCoverageHolder {
    pub account_id: String,
    pub account_keys: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherCoverageRow {
    pub egg_game_id: u32,
    /// 蛋物种的显示名（`speciesDisplayName()`）。
    pub name: String,
    pub holders: Vec<MotherCoverageHolder>,
    /// 已发布且口径/图鉴一致的成员里，没有这枚母本的。
    pub missing_member_ids: Vec<String>,
    /// 尚未发布、已停止共享或口径/图鉴不兼容的成员；未知不当成缺。
    pub unknown_member_ids: Vec<String>,
}

/// 三视图；自己的摘要不可比较时前两项为 `None`（不是空数组）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotherSharingViews {
    pub missing_for_me: Option<Vec<MotherCoverageRow>>,
    pub mine_for_others: Option<Vec<MotherCoverageRow>>,
    pub all: Vec<MotherCoverageRow>,
}

/// `build_mother_coverage` 的输入。
pub struct BuildMotherCoverageInput<'a> {
    pub species: &'a [Species],
    pub catalog_version: &'a str,
    pub members: &'a [MotherGroupMember],
    /// 本组口径；`None` 时按一期固定口径（大婉满分）。
    pub criteria_id: Option<&'a str>,
}

fn compare_account_key(a: &str, b: &str, compare: &dyn Fn(&str, &str) -> Ordering) -> Ordering {
    let number = |key: &str| -> f64 {
        key.get(4..)
            .and_then(|rest| rest.parse::<f64>().ok())
            .unwrap_or(f64::NAN)
    };
    let left = number(a);
    let right = number(b);
    if left.is_nan() || right.is_nan() {
        compare(a, b)
    } else {
        left.partial_cmp(&right)
            .unwrap_or(Ordering::Equal)
            .then_with(|| compare(a, b))
    }
}

/// 摘要是否可用于比较：口径标识与图鉴版本都必须和当前客户端一致。
pub fn is_mother_resource_comparable(
    resource: Option<&PublishedMotherResource>,
    catalog_version: &str,
    criteria_id: &str,
) -> bool {
    matches!(
        resource,
        Some(resource)
            if resource.criteria_id == criteria_id && resource.catalog_version == catalog_version
    )
}

/// 按人汇总的覆盖与缺口：目标全集只含「蛋号 == 自身且至少一个可孵蛋组」的物种。
pub fn build_mother_coverage(input: &BuildMotherCoverageInput<'_>) -> Vec<MotherCoverageRow> {
    build_mother_coverage_ordered(input, &str::cmp, &str::cmp)
}

/// 名称使用中文排序，账号数字相同时按宿主默认语言排序。
pub fn build_mother_coverage_ordered(
    input: &BuildMotherCoverageInput<'_>,
    compare_names: &dyn Fn(&str, &str) -> Ordering,
    compare_keys: &dyn Fn(&str, &str) -> Ordering,
) -> Vec<MotherCoverageRow> {
    let criteria_id = input
        .criteria_id
        .unwrap_or_else(|| mother_resource_criteria_id_of(MotherResourceMode::Perfect));

    // 目标全集：`eggGameId === gameId` 且至少有一个可孵蛋组；保 species 输入顺序。
    let mut eggs: Vec<&Species> = Vec::new();
    let mut egg_ids: HashMap<u32, usize> = HashMap::new();
    for entry in input.species {
        if entry.egg_game_id != Some(entry.game_id) {
            continue;
        }
        if !entry.egg_groups.iter().copied().any(is_breedable_group) {
            continue;
        }
        if let Some(&index) = egg_ids.get(&entry.game_id) {
            eggs[index] = entry;
        } else {
            egg_ids.insert(entry.game_id, eggs.len());
            eggs.push(entry);
        }
    }

    // 成员 → 蛋 ID → 该成员在此蛋上的来源游戏账号（只算可比较的摘要）。
    let mut coverage: HashMap<&str, HashMap<u32, Vec<String>>> = HashMap::new();
    for member in input.members {
        let mut by_egg: HashMap<u32, Vec<String>> = HashMap::new();
        if is_mother_resource_comparable(
            member.resource.as_ref(),
            input.catalog_version,
            criteria_id,
        ) {
            if let Some(resource) = &member.resource {
                for account in &resource.accounts {
                    for egg_game_id in &account.egg_game_ids {
                        if !egg_ids.contains_key(egg_game_id) {
                            continue;
                        }
                        let keys = by_egg.entry(*egg_game_id).or_default();
                        if !keys.contains(&account.account_key) {
                            keys.push(account.account_key.clone());
                        }
                    }
                }
            }
        }
        for keys in by_egg.values_mut() {
            keys.sort_by(|a, b| compare_account_key(a, b, compare_keys));
        }
        coverage.insert(member.account_id.as_str(), by_egg);
    }

    let mut rows: Vec<MotherCoverageRow> = eggs
        .iter()
        .map(|entry| {
            let mut holders = Vec::new();
            let mut missing_member_ids = Vec::new();
            let mut unknown_member_ids = Vec::new();

            for member in input.members {
                if !is_mother_resource_comparable(
                    member.resource.as_ref(),
                    input.catalog_version,
                    criteria_id,
                ) {
                    unknown_member_ids.push(member.account_id.clone());
                    continue;
                }
                let keys = coverage
                    .get(member.account_id.as_str())
                    .and_then(|by_egg| by_egg.get(&entry.game_id));
                if let Some(keys) = keys.filter(|keys| !keys.is_empty()) {
                    holders.push(MotherCoverageHolder {
                        account_id: member.account_id.clone(),
                        account_keys: keys.clone(),
                    });
                } else {
                    missing_member_ids.push(member.account_id.clone());
                }
            }

            MotherCoverageRow {
                egg_game_id: entry.game_id,
                name: species_display_name(Some(entry), &entry.name),
                holders,
                missing_member_ids,
                unknown_member_ids,
            }
        })
        .collect();

    rows.sort_by(|a, b| compare_names(&a.name, &b.name).then(a.egg_game_id.cmp(&b.egg_game_id)));
    rows
}

/// 三视图。`comparable_member_ids` = 当前有效、口径与图鉴一致的成员集合；
/// 查看者不在其中时前两项为 `None`——不能用空数组伪装「已经算完、什么都不缺」。
pub fn select_mother_sharing_views(
    rows: &[MotherCoverageRow],
    viewer_account_id: &str,
    comparable_member_ids: &[String],
) -> MotherSharingViews {
    let is_comparable = |id: &str| comparable_member_ids.iter().any(|item| item == id);
    if !is_comparable(viewer_account_id) {
        return MotherSharingViews {
            missing_for_me: None,
            mine_for_others: None,
            all: rows.to_vec(),
        };
    }

    let holds = |row: &MotherCoverageRow| -> bool {
        row.holders
            .iter()
            .any(|holder| holder.account_id == viewer_account_id)
    };
    let not_mine: Vec<MotherCoverageRow> = rows.iter().filter(|row| !holds(row)).cloned().collect();
    let mut missing_for_me: Vec<MotherCoverageRow> = Vec::new();
    missing_for_me.extend(
        not_mine
            .iter()
            .filter(|row| !row.holders.is_empty())
            .cloned(),
    );
    missing_for_me.extend(
        not_mine
            .iter()
            .filter(|row| row.holders.is_empty())
            .cloned(),
    );

    let mine_for_others: Vec<MotherCoverageRow> = rows
        .iter()
        .filter(|row| {
            holds(row)
                && row
                    .missing_member_ids
                    .iter()
                    .any(|member_id| is_comparable(member_id))
        })
        .cloned()
        .collect();

    MotherSharingViews {
        missing_for_me: Some(missing_for_me),
        mine_for_others: Some(mine_for_others),
        all: rows.to_vec(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::species::Species;

    const CATALOG_VERSION: &str = "test-v1";

    #[test]
    fn host_collation_orders_names_then_egg_ids() {
        let rows = build_mother_coverage_ordered(
            &BuildMotherCoverageInput {
                species: &[
                    species(1, "贝贝", Some(1), vec![2]),
                    species(3, "阿狸", Some(3), vec![2]),
                    species(2, "阿狸", Some(2), vec![2]),
                ],
                members: &[],
                catalog_version: CATALOG_VERSION,
                criteria_id: None,
            },
            &|a, b| b.cmp(a),
            &str::cmp,
        );
        assert_eq!(rows.iter().map(|row| row.egg_game_id).collect::<Vec<_>>(), [2, 3, 1]);
    }

    fn species(
        game_id: u32,
        name: &str,
        egg_game_id: Option<u32>,
        egg_groups: Vec<i32>,
    ) -> Species {
        Species {
            game_id,
            name: name.to_string(),
            egg_game_id,
            egg_groups,
            ..Default::default()
        }
    }

    fn catalog() -> Vec<Species> {
        vec![
            species(101, "火花", Some(101), vec![2]),
            species(102, "火神", Some(101), vec![2]),
            species(201, "水蓝蓝", Some(201), vec![3]),
            species(301, "纯母种", Some(301), vec![4]),
            species(401, "未发现蛋", Some(401), vec![1]),
            species(501, "无蛋血脉", None, vec![5]),
        ]
    }

    fn account(uid: u32, ids: &[u32]) -> SharedMotherAccount {
        SharedMotherAccount {
            account_key: format!("uid:{uid}"),
            account_name: format!("账号{uid}"),
            source_exported_at: "2026-12-28T00:00:00.000Z".to_string(),
            egg_game_ids: ids.to_vec(),
        }
    }

    fn resource(ids: &[u32], criteria_id: &str, catalog_version: &str) -> PublishedMotherResource {
        PublishedMotherResource {
            criteria_id: criteria_id.to_string(),
            catalog_version: catalog_version.to_string(),
            accounts: vec![account(9001, ids)],
        }
    }

    fn resource_with(_ids: &[u32], accounts: Vec<SharedMotherAccount>) -> PublishedMotherResource {
        PublishedMotherResource {
            criteria_id: mother_resource_criteria_id_of(MotherResourceMode::Perfect).to_string(),
            catalog_version: CATALOG_VERSION.to_string(),
            accounts,
        }
    }

    fn member(id: &str, resource: Option<PublishedMotherResource>) -> MotherGroupMember {
        MotherGroupMember {
            account_id: id.to_string(),
            display_name: id.to_string(),
            ..Default::default()
        }
        .with_resource(resource)
    }

    impl MotherGroupMember {
        fn with_resource(mut self, resource: Option<PublishedMotherResource>) -> Self {
            self.resource_revision = resource
                .as_ref()
                .map(|item| item.revision_or_zero())
                .unwrap_or(0);
            self.resource = resource;
            self
        }
    }

    impl PublishedMotherResource {
        fn revision_or_zero(&self) -> i64 {
            1
        }
    }

    fn coverage(members: &[MotherGroupMember]) -> Vec<MotherCoverageRow> {
        build_mother_coverage(&BuildMotherCoverageInput {
            species: &catalog(),
            catalog_version: CATALOG_VERSION,
            members,
            criteria_id: None,
        })
    }

    fn row_of(rows: &[MotherCoverageRow], egg_game_id: u32) -> MotherCoverageRow {
        rows.iter()
            .find(|row| row.egg_game_id == egg_game_id)
            .cloned()
            .expect("缺少覆盖行")
    }

    #[test]
    fn unknown_and_published_empty_are_different() {
        let rows = coverage(&[
            member(
                "A",
                Some(resource(&[101], "all-mothers-v4-perfect", CATALOG_VERSION)),
            ),
            member("B", None),
            member("C", Some(resource_with(&[], vec![account(9001, &[])]))),
        ]);
        let fire = row_of(&rows, 101);
        assert_eq!(
            fire.holders,
            vec![MotherCoverageHolder {
                account_id: "A".into(),
                account_keys: vec!["uid:9001".into()]
            }]
        );
        assert_eq!(fire.missing_member_ids, vec!["C"]);
        assert_eq!(fire.unknown_member_ids, vec!["B"]);
        let comparable = vec!["A".to_string(), "C".to_string()];
        assert_eq!(
            select_mother_sharing_views(&rows, "B", &comparable).missing_for_me,
            None
        );
    }

    #[test]
    fn targets_only_include_breedable_egg_species() {
        let rows = coverage(&[member(
            "A",
            Some(resource(
                &[101, 201, 301, 401],
                "all-mothers-v4-perfect",
                CATALOG_VERSION,
            )),
        )]);
        let mut ids: Vec<u32> = rows.iter().map(|row| row.egg_game_id).collect();
        ids.sort_unstable();
        assert_eq!(ids, vec![101, 201, 301]);
        assert!(!rows.iter().any(|row| row.egg_game_id == 401));
    }

    #[test]
    fn same_member_multiple_accounts_keeps_all_source_keys() {
        let rows = coverage(&[
            member(
                "A",
                Some(resource_with(
                    &[],
                    vec![account(1001, &[101]), account(1002, &[101, 201])],
                )),
            ),
            member("B", Some(resource_with(&[], vec![account(9001, &[])]))),
        ]);
        assert_eq!(
            row_of(&rows, 101).holders,
            vec![MotherCoverageHolder {
                account_id: "A".into(),
                account_keys: vec!["uid:1001".into(), "uid:1002".into()]
            }]
        );
        assert_eq!(
            row_of(&rows, 201).holders,
            vec![MotherCoverageHolder {
                account_id: "A".into(),
                account_keys: vec!["uid:1002".into()]
            }]
        );
    }

    #[test]
    fn member_categories_are_disjoint_and_cover_everyone() {
        let rows = coverage(&[
            member(
                "A",
                Some(resource(&[101], "all-mothers-v4-perfect", CATALOG_VERSION)),
            ),
            member(
                "B",
                Some(resource(&[201], "all-mothers-v4-perfect", CATALOG_VERSION)),
            ),
            member("C", None),
            member(
                "D",
                Some(resource(&[101], "all-mothers-v4-perfect", "test-v0")),
            ),
        ]);
        for row in &rows {
            let mut ids: Vec<String> = Vec::new();
            ids.extend(row.holders.iter().map(|holder| holder.account_id.clone()));
            ids.extend(row.missing_member_ids.clone());
            ids.extend(row.unknown_member_ids.clone());
            ids.sort();
            ids.dedup();
            assert_eq!(ids, vec!["A", "B", "C", "D"]);
        }
    }

    #[test]
    fn catalog_version_mismatch_is_unknown_not_missing() {
        let rows = coverage(&[
            member(
                "A",
                Some(resource(&[101], "all-mothers-v4-perfect", "test-v0")),
            ),
            member(
                "B",
                Some(resource(&[201], "all-mothers-v4-perfect", CATALOG_VERSION)),
            ),
        ]);
        assert_eq!(row_of(&rows, 101).unknown_member_ids, vec!["A"]);
        assert_eq!(row_of(&rows, 101).missing_member_ids, vec!["B"]);
        let comparable = vec!["B".to_string()];
        assert_eq!(
            select_mother_sharing_views(&rows, "A", &comparable).missing_for_me,
            None
        );
    }

    #[test]
    fn empty_catalog_still_preserves_published_state() {
        let members = vec![member(
            "A",
            Some(resource(&[101], "all-mothers-v4-perfect", CATALOG_VERSION)),
        )];
        let rows = build_mother_coverage(&BuildMotherCoverageInput {
            species: &[],
            catalog_version: CATALOG_VERSION,
            members: &members,
            criteria_id: None,
        });
        assert!(rows.is_empty());
        assert_eq!(
            select_mother_sharing_views(&rows, "A", &["A".to_string()]).missing_for_me,
            Some(vec![])
        );
        assert_eq!(
            select_mother_sharing_views(&rows, "B", &[]).missing_for_me,
            None
        );
    }

    #[test]
    fn name_uses_official_display_name() {
        let mut official = catalog();
        official.push(Species {
            game_id: 601,
            name: "地鼠".into(),
            official_name: Some("地鼠_储水期的样子".into()),
            egg_game_id: Some(601),
            egg_groups: vec![6],
            ..Default::default()
        });
        let members = vec![member(
            "A",
            Some(resource(&[], "all-mothers-v4-perfect", CATALOG_VERSION)),
        )];
        let rows = build_mother_coverage(&BuildMotherCoverageInput {
            species: &official,
            catalog_version: CATALOG_VERSION,
            members: &members,
            criteria_id: None,
        });
        assert_eq!(row_of(&rows, 601).name, "地鼠_储水期的样子");
    }

    #[test]
    fn missing_for_me_puts_owned_first_and_unknown_not_missing() {
        let rows = coverage(&[
            member(
                "A",
                Some(resource(
                    &[101, 201],
                    "all-mothers-v4-perfect",
                    CATALOG_VERSION,
                )),
            ),
            member(
                "B",
                Some(resource(&[101], "all-mothers-v4-perfect", CATALOG_VERSION)),
            ),
            member("C", None),
        ]);
        let views = select_mother_sharing_views(&rows, "B", &["A".to_string(), "B".to_string()]);
        assert_eq!(
            views
                .missing_for_me
                .unwrap()
                .iter()
                .map(|row| row.egg_game_id)
                .collect::<Vec<_>>(),
            vec![201, 301]
        );
        assert_eq!(views.all, rows);
        assert_eq!(row_of(&rows, 101).missing_member_ids, Vec::<String>::new());
    }

    #[test]
    fn mine_for_others_only_counts_published_missing_members() {
        let rows = coverage(&[
            member(
                "A",
                Some(resource(
                    &[101, 201],
                    "all-mothers-v4-perfect",
                    CATALOG_VERSION,
                )),
            ),
            member(
                "B",
                Some(resource(&[101], "all-mothers-v4-perfect", CATALOG_VERSION)),
            ),
            member("C", None),
        ]);
        let views = select_mother_sharing_views(&rows, "A", &["A".to_string(), "B".to_string()]);
        assert_eq!(
            views
                .mine_for_others
                .unwrap()
                .iter()
                .map(|row| row.egg_game_id)
                .collect::<Vec<_>>(),
            vec![201]
        );
    }

    #[test]
    fn own_resource_invalid_returns_null_views() {
        let rows = coverage(&[
            member("A", None),
            member(
                "B",
                Some(resource(&[101], "all-mothers-v4-perfect", CATALOG_VERSION)),
            ),
        ]);
        let views = select_mother_sharing_views(&rows, "A", &["B".to_string()]);
        assert_eq!(views.missing_for_me, None);
        assert_eq!(views.mine_for_others, None);
    }

    #[test]
    fn legacy_criteria_and_mode_switch_are_not_comparable() {
        let legacy = resource_with(&[101], vec![account(9001, &[101])]);
        let mut legacy = legacy;
        legacy.criteria_id = "female-huge-voice100-v2".into();
        assert_eq!(
            mother_resource_criteria_id_of(MotherResourceMode::Perfect),
            "all-mothers-v4-perfect"
        );
        assert_eq!(
            mother_resource_criteria_id_of(MotherResourceMode::Medal),
            "all-mothers-v4-medal"
        );
        assert!(!is_mother_resource_comparable(
            Some(&legacy),
            CATALOG_VERSION,
            mother_resource_criteria_id_of(MotherResourceMode::Perfect)
        ));
        let good = resource_with(&[101], vec![account(9001, &[101])]);
        assert!(is_mother_resource_comparable(
            Some(&good),
            CATALOG_VERSION,
            mother_resource_criteria_id_of(MotherResourceMode::Perfect)
        ));
        assert!(!is_mother_resource_comparable(
            Some(&good),
            CATALOG_VERSION,
            mother_resource_criteria_id_of(MotherResourceMode::Medal)
        ));
    }

    #[test]
    fn account_keys_are_sorted_numerically() {
        let rows = coverage(&[member(
            "A",
            Some(resource_with(
                &[],
                vec![account(10000, &[101]), account(999, &[101])],
            )),
        )]);
        assert_eq!(
            row_of(&rows, 101).holders[0].account_keys,
            vec!["uid:999".to_string(), "uid:10000".to_string()]
        );
    }
}
