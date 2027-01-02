//! 种公组：由已发布摘要派生「谁覆盖了哪个槽位、谁缺、谁未知」（移植自 `src/domain/studSharing.ts`）。
//!
//! 未发布 / 停止共享 / 目标修订或图鉴不一致 = 未知，不能当成「缺」；
//! 「可迭代」单独列出，不算已覆盖。

use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::HashMap;

/// 一个目标槽位。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudTargetSlot {
    pub group_id: i64,
    pub nature_id: i64,
    pub nature_name: String,
    pub grade: String,
}

/// 种公组当前目标。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct StudTargetConfig {
    pub kind: String,
    pub mode: String,
    pub catalog_version: String,
    pub slots: Vec<StudTargetSlot>,
}

/// 摘要里的单个槽位覆盖。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudSlotCoverage {
    pub group_id: i64,
    pub nature_id: i64,
    pub grade: String,
    pub game_id: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishedStudAccount {
    pub account_key: String,
    pub account_name: String,
    pub source_exported_at: String,
    pub covered: Vec<StudSlotCoverage>,
    pub breedable: Vec<StudSlotCoverage>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishedStudResource {
    pub schema_version: i64,
    pub kind: String,
    pub mode: String,
    pub catalog_version: String,
    pub target_id: String,
    pub target_revision: i64,
    pub accounts: Vec<PublishedStudAccount>,
}

/// 种公组成员（只保留比较所需字段）。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct StudGroupMember {
    pub account_id: String,
    pub display_name: String,
    pub stud_resource: Option<PublishedStudResource>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudHolder {
    pub account_id: String,
    pub account_keys: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudSlotRow {
    pub key: String,
    pub group_id: i64,
    pub nature_id: i64,
    pub nature_name: String,
    pub grade: String,
    /// 真实公精灵覆盖的成员与来源账号。
    pub holders: Vec<StudHolder>,
    /// 只能自己孵（母 + 公）的成员；不计入已覆盖。
    pub breedable_holders: Vec<StudHolder>,
    pub missing_member_ids: Vec<String>,
    pub unknown_member_ids: Vec<String>,
}

/// 三视图；自己的摘要不可比较时前两项为 `None`（不是空数组）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudSharingViews {
    pub missing_for_me: Option<Vec<StudSlotRow>>,
    pub mine_for_others: Option<Vec<StudSlotRow>>,
    pub all: Vec<StudSlotRow>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudGroupRows {
    pub group_id: i64,
    pub rows: Vec<StudSlotRow>,
}

/// `键 = groupId:natureId:grade`。
pub fn slot_key_of(slot: &StudTargetSlot) -> String {
    format!("{}:{}:{}", slot.group_id, slot.nature_id, slot.grade)
}

/// FNV-1a（32 位，按 UTF-16 code unit 迭代），返回 8 位小写十六进制。
pub fn fnv1a(text: &str) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    for unit in text.encode_utf16() {
        hash ^= u32::from(unit);
        hash = hash.wrapping_mul(0x0100_0193);
    }
    format!("{hash:08x}")
}

/// 目标槽位集合 ID：对 `mode|排序后的槽位键以逗号连接` 做 FNV-1a。
pub fn stud_slot_set_id_of(target: &StudTargetConfig) -> String {
    let mut keys: Vec<String> = target.slots.iter().map(slot_key_of).collect();
    keys.sort();
    format!(
        "stud-{}",
        fnv1a(&format!("{}|{}", target.mode, keys.join(",")))
    )
}

/// 摘要能否与当前组目标比较：目标集合、修订、模式、图鉴版本必须全部一致。
pub fn is_stud_resource_comparable(
    resource: Option<&PublishedStudResource>,
    target: &StudTargetConfig,
    target_revision: i64,
    catalog_version: &str,
) -> bool {
    matches!(
        resource,
        Some(resource)
            if resource.kind == "stud"
                && resource.target_id == stud_slot_set_id_of(target)
                && resource.target_revision == target_revision
                && resource.mode == target.mode
                && resource.catalog_version == catalog_version
    )
}

pub fn is_stud_member_comparable(
    member: &StudGroupMember,
    target: &StudTargetConfig,
    target_revision: i64,
    catalog_version: &str,
) -> bool {
    is_stud_resource_comparable(
        member.stud_resource.as_ref(),
        target,
        target_revision,
        catalog_version,
    )
}

pub struct BuildStudCoverageInput<'a> {
    pub target: &'a StudTargetConfig,
    pub target_revision: i64,
    pub catalog_version: &'a str,
    pub members: &'a [StudGroupMember],
}

fn compare_account_key(a: &str, b: &str) -> Ordering {
    let number = |key: &str| -> f64 {
        key.get(4..)
            .and_then(|rest| rest.parse::<f64>().ok())
            .unwrap_or(f64::NAN)
    };
    let left = number(a);
    let right = number(b);
    if left.is_nan() || right.is_nan() {
        a.cmp(b)
    } else {
        left.partial_cmp(&right)
            .unwrap_or(Ordering::Equal)
            .then_with(|| a.cmp(b))
    }
}

struct MemberIndex {
    covered: HashMap<String, Vec<String>>,
    breedable: HashMap<String, Vec<String>>,
}

fn index_slots<F>(accounts: &[PublishedStudAccount], field: F) -> HashMap<String, Vec<String>>
where
    F: Fn(&PublishedStudAccount) -> &[StudSlotCoverage],
{
    let mut map: HashMap<String, Vec<String>> = HashMap::new();
    for account in accounts {
        for item in field(account) {
            let key = format!("{}:{}:{}", item.group_id, item.nature_id, item.grade);
            map.entry(key)
                .or_default()
                .push(account.account_key.clone());
        }
    }
    map
}

/// 按目标槽位汇总覆盖；每个槽位的成员按输入顺序分成互斥的三类。
pub fn build_stud_coverage(input: &BuildStudCoverageInput<'_>) -> Vec<StudSlotRow> {
    let comparable: Vec<bool> = input
        .members
        .iter()
        .map(|member| {
            is_stud_member_comparable(
                member,
                input.target,
                input.target_revision,
                input.catalog_version,
            )
        })
        .collect();

    let mut indexed: Vec<Option<MemberIndex>> = Vec::with_capacity(input.members.len());
    for (member, is_comparable) in input.members.iter().zip(comparable.iter().copied()) {
        if !is_comparable {
            indexed.push(None);
            continue;
        }
        let resource = member
            .stud_resource
            .as_ref()
            .expect("可比较的成员必然带摘要");
        indexed.push(Some(MemberIndex {
            covered: index_slots(&resource.accounts, |account| &account.covered),
            breedable: index_slots(&resource.accounts, |account| &account.breedable),
        }));
    }

    input
        .target
        .slots
        .iter()
        .map(|slot| {
            let key = slot_key_of(slot);
            let mut holders = Vec::new();
            let mut breedable_holders = Vec::new();
            let mut missing_member_ids = Vec::new();
            let mut unknown_member_ids = Vec::new();

            for ((member, index), _) in input
                .members
                .iter()
                .zip(indexed.iter())
                .zip(comparable.iter())
            {
                let Some(index) = index else {
                    unknown_member_ids.push(member.account_id.clone());
                    continue;
                };
                let covered = index.covered.get(&key).filter(|keys| !keys.is_empty());
                let breedable = index.breedable.get(&key).filter(|keys| !keys.is_empty());
                if let Some(keys) = covered {
                    let mut keys = keys.clone();
                    keys.sort_by(|a, b| compare_account_key(a, b));
                    holders.push(StudHolder {
                        account_id: member.account_id.clone(),
                        account_keys: keys,
                    });
                } else if let Some(keys) = breedable {
                    let mut keys = keys.clone();
                    keys.sort_by(|a, b| compare_account_key(a, b));
                    breedable_holders.push(StudHolder {
                        account_id: member.account_id.clone(),
                        account_keys: keys,
                    });
                } else {
                    missing_member_ids.push(member.account_id.clone());
                }
            }

            StudSlotRow {
                key,
                group_id: slot.group_id,
                nature_id: slot.nature_id,
                nature_name: slot.nature_name.clone(),
                grade: slot.grade.clone(),
                holders,
                breedable_holders,
                missing_member_ids,
                unknown_member_ids,
            }
        })
        .collect()
}

/// 三视图；查看者不可比较时前两项为 `None`。
pub fn select_stud_sharing_views(
    rows: &[StudSlotRow],
    viewer_account_id: &str,
    comparable_member_ids: &[String],
) -> StudSharingViews {
    let is_comparable = |id: &str| comparable_member_ids.iter().any(|item| item == id);
    if !is_comparable(viewer_account_id) {
        return StudSharingViews {
            missing_for_me: None,
            mine_for_others: None,
            all: rows.to_vec(),
        };
    }
    let holds = |row: &StudSlotRow| -> bool {
        row.holders
            .iter()
            .any(|holder| holder.account_id == viewer_account_id)
    };
    let not_mine: Vec<StudSlotRow> = rows.iter().filter(|row| !holds(row)).cloned().collect();
    let mut missing_for_me = Vec::new();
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
    let mine_for_others: Vec<StudSlotRow> = rows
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
    StudSharingViews {
        missing_for_me: Some(missing_for_me),
        mine_for_others: Some(mine_for_others),
        all: rows.to_vec(),
    }
}

/// 目标槽位按蛋组分组（组号升序；组内保持输入顺序）。
pub fn group_rows_by_group_id(rows: &[StudSlotRow]) -> Vec<StudGroupRows> {
    let mut group_ids: Vec<i64> = Vec::new();
    let mut grouped: HashMap<i64, Vec<StudSlotRow>> = HashMap::new();
    for row in rows {
        if !grouped.contains_key(&row.group_id) {
            group_ids.push(row.group_id);
        }
        grouped.entry(row.group_id).or_default().push(row.clone());
    }
    group_ids.sort_unstable();
    group_ids
        .into_iter()
        .map(|group_id| StudGroupRows {
            group_id,
            rows: grouped.remove(&group_id).unwrap_or_default(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const CATALOG_VERSION: &str = "test-v1";

    fn target() -> StudTargetConfig {
        StudTargetConfig {
            kind: "stud".into(),
            mode: "perfect".into(),
            catalog_version: CATALOG_VERSION.into(),
            slots: vec![
                StudTargetSlot {
                    group_id: 2,
                    nature_id: 11,
                    nature_name: "开朗".into(),
                    grade: "大婉".into(),
                },
                StudTargetSlot {
                    group_id: 3,
                    nature_id: 12,
                    nature_name: "固执".into(),
                    grade: "大婉".into(),
                },
            ],
        }
    }

    fn slot(group_id: i64, nature_id: i64, grade: &str) -> StudSlotCoverage {
        StudSlotCoverage {
            group_id,
            nature_id,
            grade: grade.into(),
            game_id: if group_id == 2 { 102 } else { 201 },
        }
    }

    fn stud_resource(
        covered: Vec<StudSlotCoverage>,
        breedable: Vec<StudSlotCoverage>,
    ) -> PublishedStudResource {
        PublishedStudResource {
            schema_version: 1,
            kind: "stud".into(),
            mode: "perfect".into(),
            catalog_version: CATALOG_VERSION.into(),
            target_id: stud_slot_set_id_of(&target()),
            target_revision: 3,
            accounts: vec![PublishedStudAccount {
                account_key: "uid:9001".into(),
                account_name: "账号9001".into(),
                source_exported_at: "2026-12-28T00:00:00.000Z".into(),
                covered,
                breedable,
            }],
        }
    }

    fn member(id: &str, resource: Option<PublishedStudResource>) -> StudGroupMember {
        StudGroupMember {
            account_id: id.into(),
            display_name: id.into(),
            stud_resource: resource,
        }
    }

    fn build(members: &[StudGroupMember]) -> Vec<StudSlotRow> {
        build_stud_coverage(&BuildStudCoverageInput {
            target: &target(),
            target_revision: 3,
            catalog_version: CATALOG_VERSION,
            members,
        })
    }

    #[test]
    fn unknown_is_not_missing_and_empty_resource_is_missing() {
        let rows = build(&[
            member("A", Some(stud_resource(vec![slot(2, 11, "大婉")], vec![]))),
            member("B", None),
            member("C", Some(stud_resource(vec![], vec![]))),
        ]);
        let fire = rows.iter().find(|row| row.key == "2:11:大婉").unwrap();
        assert_eq!(
            fire.holders,
            vec![StudHolder {
                account_id: "A".into(),
                account_keys: vec!["uid:9001".into()],
            }]
        );
        assert_eq!(fire.missing_member_ids, vec!["C"]);
        assert_eq!(fire.unknown_member_ids, vec!["B"]);
    }

    #[test]
    fn breedable_is_listed_separately_and_is_not_a_holder() {
        let rows = build(&[
            member("A", Some(stud_resource(vec![], vec![slot(2, 11, "大婉")]))),
            member("B", Some(stud_resource(vec![], vec![]))),
        ]);
        let fire = rows.iter().find(|row| row.key == "2:11:大婉").unwrap();
        assert!(fire.holders.is_empty());
        assert_eq!(
            fire.breedable_holders,
            vec![StudHolder {
                account_id: "A".into(),
                account_keys: vec!["uid:9001".into()],
            }]
        );
        assert_eq!(fire.missing_member_ids, vec!["B"]);
    }

    #[test]
    fn revision_mode_and_catalog_version_mismatches_are_unknown() {
        let base = stud_resource(vec![], vec![]);
        assert!(is_stud_resource_comparable(
            Some(&base),
            &target(),
            3,
            CATALOG_VERSION
        ));
        assert!(!is_stud_resource_comparable(
            Some(&base),
            &target(),
            4,
            CATALOG_VERSION
        ));
        let mut medal = base.clone();
        medal.mode = "medal".into();
        assert!(!is_stud_resource_comparable(
            Some(&medal),
            &target(),
            3,
            CATALOG_VERSION
        ));
        assert!(!is_stud_resource_comparable(
            Some(&base),
            &target(),
            3,
            "test-v0"
        ));

        let mut stale = stud_resource(vec![slot(2, 11, "大婉")], vec![]);
        stale.target_revision = 2;
        let rows = build(&[member("A", Some(stale))]);
        assert_eq!(rows[0].unknown_member_ids, vec!["A"]);
    }

    #[test]
    fn three_categories_are_disjoint_and_cover_all_members() {
        let rows = build(&[
            member("A", Some(stud_resource(vec![slot(2, 11, "大婉")], vec![]))),
            member("B", Some(stud_resource(vec![], vec![slot(3, 12, "大婉")]))),
            member("C", Some(stud_resource(vec![], vec![]))),
            member("D", None),
        ]);
        for row in &rows {
            let mut ids: Vec<String> = Vec::new();
            ids.extend(row.holders.iter().map(|item| item.account_id.clone()));
            ids.extend(
                row.breedable_holders
                    .iter()
                    .map(|item| item.account_id.clone()),
            );
            ids.extend(row.missing_member_ids.clone());
            ids.extend(row.unknown_member_ids.clone());
            ids.sort();
            ids.dedup();
            assert_eq!(ids, vec!["A", "B", "C", "D"]);
        }
    }

    #[test]
    fn missing_for_me_puts_rows_with_sources_first_and_breedable_is_not_mine() {
        let rows = build(&[
            member("A", Some(stud_resource(vec![slot(2, 11, "大婉")], vec![]))),
            member("B", Some(stud_resource(vec![], vec![slot(2, 11, "大婉")]))),
            member("C", Some(stud_resource(vec![slot(3, 12, "大婉")], vec![]))),
        ]);
        let comparable = vec!["A".to_string(), "B".to_string(), "C".to_string()];
        let views = select_stud_sharing_views(&rows, "B", &comparable);
        let missing = views.missing_for_me.unwrap();
        assert_eq!(
            missing
                .iter()
                .map(|row| row.key.as_str())
                .collect::<Vec<_>>(),
            vec!["2:11:大婉", "3:12:大婉"]
        );
        assert!(!missing[0].holders.is_empty());
    }

    #[test]
    fn null_views_when_own_summary_is_not_comparable() {
        let rows = build(&[
            member("A", None),
            member("B", Some(stud_resource(vec![slot(2, 11, "大婉")], vec![]))),
        ]);
        let views = select_stud_sharing_views(&rows, "A", &["B".to_string()]);
        assert_eq!(views.missing_for_me, None);
        assert_eq!(views.mine_for_others, None);
    }

    #[test]
    fn slot_set_id_is_fnv1a_of_mode_and_sorted_slots() {
        assert_eq!(fnv1a("hello"), "4f9f2cab");
        let target = target();
        let mut reversed = target.clone();
        reversed.slots.reverse();
        assert_eq!(stud_slot_set_id_of(&target), stud_slot_set_id_of(&reversed));
        assert!(stud_slot_set_id_of(&target).starts_with("stud-"));
    }

    #[test]
    fn group_rows_sorts_numeric_group_ids() {
        let mut rows = build(&[member(
            "A",
            Some(stud_resource(
                vec![slot(2, 11, "大婉"), slot(3, 12, "大婉")],
                vec![],
            )),
        )]);
        rows.reverse();
        let grouped = group_rows_by_group_id(&rows);
        assert_eq!(grouped[0].group_id, 2);
        assert_eq!(grouped[1].group_id, 3);
        assert_eq!(grouped[0].rows.len(), 1);
    }
}
