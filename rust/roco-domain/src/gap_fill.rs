//! 「这个缺口怎么补」悬浮窗数据（对应 `src/domain/gapFill.ts`）。
//!
//! 同一个悬浮窗复用到看板种公推荐 / 收集母本 / 收集种公三处，所以这里只做查询：
//! 把母本建议（[`MotherNestAccount`]）和配窝方案（[`NestPlan`]）里同一颗蛋 / 同一个缺口的线
//! 找出来，整理成「本号直配 + 跨号传蛋 + 只能求助」三段。
//!
//! 口径与配窝卡一致：概率是**真实概率**（性格概率 × 出母比例），不是性格概率单算。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::mother_nest::MotherNestAccount;
use crate::nest_pet::NestPet;
use crate::nest_plan::{NestPairing, NestPlan};
use crate::pet_filters::TargetGrade;

/// 路线种类；JSON 值与 TS 的 `kind` 字面量一致（`self` / `transfer`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum GapRouteKind {
    #[serde(rename = "self")]
    Own,
    #[serde(rename = "transfer")]
    Transfer,
}

impl GapRouteKind {
    pub fn as_str(self) -> &'static str {
        match self {
            GapRouteKind::Own => "self",
            GapRouteKind::Transfer => "transfer",
        }
    }
}

/// 学院小窝里放的是母本还是公（只有一个绿窝，界面只标这一只）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AcademyParent {
    Mother,
    Father,
}

/// 一条补缺口的路线。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GapRoute {
    pub kind: GapRouteKind,
    /// 需要这个缺口的号。
    pub account: String,
    /// 跨号传蛋的源号（本号直配没有）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_account: Option<String>,
    pub mother: NestPet,
    pub father: NestPet,
    pub recommended_natures: Vec<String>,
    /// 子代拿到推荐性格的概率。
    pub nature_chance: f64,
    /// 出母 / 出公比例（种公缺口拿不到性别比例时按 1）。
    pub gender_chance: f64,
    /// 真实概率 = 性格概率 × 性别比例。
    pub chance: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub academy_parent: Option<AcademyParent>,
}

/// 缺口补法结果；`own` 序列化为 `self`（Rust 关键字不能作字段名）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GapFill {
    #[serde(rename = "self")]
    pub own: Option<GapRoute>,
    pub transfer: Option<GapRoute>,
    /// 只能求助时**最好的真实概率**（母本：性格 × 出母）；
    /// `None` = 手里根本没有这只蛋的母本，连求助线索都没有。
    pub help_chance: Option<f64>,
}

impl GapFill {
    fn empty() -> Self {
        Self::default()
    }
}

/// `MotherNestPairing.academyParent` / `MotherNestTask.academyParent` 的字符串值
/// (`"mother"` / `"father"`) 转成对外枚举；其它值视为没有学院小窝标记。
fn academy_parent_from_raw(raw: Option<&str>) -> Option<AcademyParent> {
    match raw {
        Some("mother") => Some(AcademyParent::Mother),
        Some("father") => Some(AcademyParent::Father),
        _ => None,
    }
}

/// 母本缺口：同一颗蛋在本号 / 别的号的建议里找「本号直配」和「跨号传蛋」。
///
/// 查找顺序与 TS 一致：`pairings` → `lowPairings` → `noRoomPairings`；
/// `accounts` 的顺序决定本号直配的优先级，`helps` 只贡献求助概率或低概率跨号路线。
pub fn find_mother_gap_fill(
    egg_game_id: u32,
    suggestions: &HashMap<String, MotherNestAccount>,
    accounts: &[String],
) -> GapFill {
    let mut own: Option<GapRoute> = None;
    let mut transfer: Option<GapRoute> = None;
    let mut help_chance: Option<f64> = None;

    for account in accounts {
        let Some(entry) = suggestions.get(account) else {
            continue;
        };

        if own.is_none() {
            let pairing = entry
                .pairings
                .iter()
                .chain(entry.low_pairings.iter())
                .chain(entry.no_room_pairings.iter())
                .find(|item| item.egg_game_id == egg_game_id);
            if let Some(pairing) = pairing {
                own = Some(GapRoute {
                    kind: GapRouteKind::Own,
                    account: account.clone(),
                    source_account: None,
                    mother: pairing.mother.clone(),
                    father: pairing.father.clone(),
                    recommended_natures: pairing.recommended_natures.clone(),
                    nature_chance: pairing.nature_chance,
                    gender_chance: pairing.female_chance,
                    chance: pairing.mother_gain,
                    academy_parent: academy_parent_from_raw(pairing.academy_parent.as_deref()),
                });
            }
        }

        if transfer.is_none() {
            if let Some(task) = entry
                .tasks
                .iter()
                .find(|item| item.egg_game_id == egg_game_id)
            {
                transfer = Some(GapRoute {
                    kind: GapRouteKind::Transfer,
                    account: account.clone(),
                    source_account: Some(task.source_account.clone()),
                    mother: task.mother.clone(),
                    father: task.father.clone(),
                    recommended_natures: task.recommended_natures.clone(),
                    nature_chance: task.nature_chance,
                    gender_chance: task.female_chance,
                    chance: task.chance,
                    academy_parent: academy_parent_from_raw(task.academy_parent.as_deref()),
                });
            }
        }

        if let Some(help) = entry
            .helps
            .iter()
            .find(|item| item.egg_game_id == egg_game_id)
        {
            let chance = help.best_nature_chance * help.female_chance;
            help_chance = Some(match help_chance {
                Some(existing) if existing >= chance => existing,
                _ => chance,
            });
            // 低概率但确实有配法（少母蛋）：画成跨号传蛋路线，不再只说「无法配对」。
            if transfer.is_none() {
                let source = help
                    .best_source_account
                    .as_deref()
                    .filter(|s| !s.is_empty());
                if let (Some(source_account), Some(mother), Some(father)) =
                    (source, help.best_mother.as_ref(), help.best_father.as_ref())
                {
                    if source_account != account {
                        let academy_parent = if help.best_nature_chance >= 1.0 {
                            Some(if help.recommended_natures.contains(&mother.nature) {
                                AcademyParent::Mother
                            } else {
                                AcademyParent::Father
                            })
                        } else {
                            None
                        };
                        transfer = Some(GapRoute {
                            kind: GapRouteKind::Transfer,
                            account: account.clone(),
                            source_account: Some(source_account.to_string()),
                            mother: mother.clone(),
                            father: father.clone(),
                            recommended_natures: help.recommended_natures.clone(),
                            nature_chance: help.best_nature_chance,
                            gender_chance: help.female_chance,
                            chance,
                            academy_parent,
                        });
                    }
                }
            }
        }
    }

    if own.is_none() && transfer.is_none() && help_chance.is_none() {
        return GapFill::empty();
    }
    GapFill {
        own,
        transfer,
        help_chance,
    }
}

/// 种公缺口的一格：蛋组 + 目标性格 + 档位。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudGapKey {
    pub group_id: u32,
    pub nature_name: String,
    pub grade: TargetGrade,
}

fn matches_cell(pairing: &NestPairing, cell: &StudGapKey) -> bool {
    pairing.grade == cell.grade
        && pairing.nature_name == cell.nature_name
        && pairing.group_ids.contains(&cell.group_id)
}

fn stud_route(
    plan: &NestPlan,
    pairing: &NestPairing,
    cell: &StudGapKey,
    kind: GapRouteKind,
) -> GapRoute {
    let is_transfer = kind == GapRouteKind::Transfer;
    GapRoute {
        kind,
        account: plan.account.clone(),
        source_account: is_transfer.then(|| plan.account.clone()),
        mother: pairing.mother.clone(),
        father: pairing.father.clone(),
        recommended_natures: vec![cell.nature_name.clone()],
        nature_chance: pairing.nature_chance,
        gender_chance: 1.0,
        chance: pairing.nature_chance,
        academy_parent: None,
    }
}

/// 种公缺口：从配窝方案里找补这一格的线。
///
/// - 本号直配 = 本号的方案里有这一格；
/// - 跨号传蛋 = **别的号**的方案里有这一格（不在 `accounts` 里也算），目标号取 `accounts[0]`，
///   没有选中账号时退回源号自身；
/// - 概率用 `natureChance`（拿到目标性格的概率）；缺口格没有物种性别比例，不再乘一层。
pub fn find_stud_gap_fill(cell: &StudGapKey, plans: &[NestPlan], accounts: &[String]) -> GapFill {
    let mut own: Option<GapRoute> = None;
    let mut transfer: Option<GapRoute> = None;

    for account in accounts {
        if own.is_some() {
            break;
        }
        let Some(plan) = plans.iter().find(|item| &item.account == account) else {
            continue;
        };
        if let Some(pairing) = plan.pairings.iter().find(|item| matches_cell(item, cell)) {
            own = Some(stud_route(plan, pairing, cell, GapRouteKind::Own));
        }
    }

    // 跨号：别的号（不在当前选中里也算）的方案里有这一格，就算「传过来」。
    for plan in plans {
        if accounts.contains(&plan.account) {
            continue;
        }
        if let Some(pairing) = plan.pairings.iter().find(|item| matches_cell(item, cell)) {
            let mut route = stud_route(plan, pairing, cell, GapRouteKind::Transfer);
            route.account = accounts
                .first()
                .cloned()
                .unwrap_or_else(|| plan.account.clone());
            transfer = Some(route);
            break;
        }
    }

    if own.is_none() && transfer.is_none() {
        return GapFill::empty();
    }
    GapFill {
        own,
        transfer,
        help_chance: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::NestPosition;
    use crate::mother_nest::{
        MotherHelpItem, MotherNestAccount, MotherNestPairing, MotherNestTask,
    };
    use crate::nest_plan::{ExpectedOutcome, NestPairing, NestPlan, NestTier};
    use crate::pet_filters::{parse_target_grade, PetGender};

    fn close(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-9, "{a} != {b}");
    }

    fn pet(key: &str, name: &str, gender: PetGender, account: &str) -> NestPet {
        NestPet {
            key: key.into(),
            game_id: 3002,
            name: name.into(),
            account: account.into(),
            gender,
            nature: "大胆".into(),
            voice_db: 100.0,
            medal_body: "大块头".into(),
            height_percent: Some(100.0),
            weight_percent: Some(100.0),
            box_: format!("{account} · 盒子 01 第 1 位"),
            ..Default::default()
        }
    }

    fn mother(account: &str) -> NestPet {
        pet("m", "水蓝蓝", PetGender::Female, account)
    }

    fn father(account: &str) -> NestPet {
        pet("f", "果冻", PetGender::Male, account)
    }

    fn mother_pairing() -> MotherNestPairing {
        MotherNestPairing {
            account: "昭昭".into(),
            grade: parse_target_grade("大婉").unwrap(),
            egg_game_id: 3002,
            egg_name: "水蓝蓝".into(),
            group_ids: vec![2],
            recommended_natures: vec!["聪明".into()],
            mother: mother("昭昭"),
            father: father("昭昭"),
            nature_chance: 0.3,
            female_chance: 1.0,
            mother_gain: 0.3,
            academy: None,
            academy_parent: None,
            stud_gain: 0.0,
            expected_value: 0.3,
            same_species: false,
            nests_needed: 1,
        }
    }

    fn task() -> MotherNestTask {
        MotherNestTask {
            account: "昭昭".into(),
            grade: parse_target_grade("大婉").unwrap(),
            egg_game_id: 3002,
            egg_name: "水蓝蓝".into(),
            group_ids: vec![2],
            recommended_natures: vec!["聪明".into()],
            source_account: "云舟".into(),
            mother: mother("云舟"),
            father: father("云舟"),
            nature_chance: 0.3,
            female_chance: 1.0,
            chance: 0.3,
            academy: None,
            academy_parent: None,
            same_species: false,
        }
    }

    fn help() -> MotherHelpItem {
        MotherHelpItem {
            egg_game_id: 3002,
            egg_name: "水蓝蓝".into(),
            group_ids: vec![2],
            recommended_natures: vec!["聪明".into()],
            best_nature_chance: 0.3,
            female_chance: 0.5,
            ..Default::default()
        }
    }

    fn suggestions(entries: Vec<(&str, MotherNestAccount)>) -> HashMap<String, MotherNestAccount> {
        entries
            .into_iter()
            .map(|(k, v)| (k.to_string(), v))
            .collect()
    }

    fn accounts(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    fn plan(account: &str) -> NestPlan {
        NestPlan {
            account: account.into(),
            pairings: vec![NestPairing {
                tier: NestTier::Normal60,
                group_ids: vec![2],
                nature_name: "固执".into(),
                grade: parse_target_grade("大婉").unwrap(),
                account: account.into(),
                father: pet("f", "父兽", PetGender::Male, account),
                mother: pet("m", "母兽", PetGender::Female, account),
                academy_parent: None,
                partner: NestPet::default(),
                nature_chance: 0.6,
                expected_value: 0.0,
                distance: 0.0,
                father_position: NestPosition { x: 0, y: 0 },
                mother_position: NestPosition { x: 0, y: 0 },
                expected: ExpectedOutcome {
                    species: String::new(),
                    nature: String::new(),
                    body: String::new(),
                    voice: String::new(),
                },
            }],
            ..Default::default()
        }
    }

    fn cell(group_id: u32, nature: &str, grade: &str) -> StudGapKey {
        StudGapKey {
            group_id,
            nature_name: nature.into(),
            grade: crate::pet_filters::parse_target_grade(grade).unwrap(),
        }
    }

    #[test]
    fn mother_own_route_uses_real_chance() {
        let mut p = mother_pairing();
        p.female_chance = 0.5;
        p.mother_gain = 0.15;
        let fill = find_mother_gap_fill(
            3002,
            &suggestions(vec![(
                "昭昭",
                MotherNestAccount {
                    pairings: vec![p],
                    ..Default::default()
                },
            )]),
            &accounts(&["昭昭"]),
        );
        close(fill.own.as_ref().unwrap().chance, 0.15);
        assert_eq!(fill.own.as_ref().unwrap().account, "昭昭");
        assert!(fill.transfer.is_none());
        assert!(fill.help_chance.is_none());
    }

    #[test]
    fn mother_transfer_route_carries_source_account() {
        let fill = find_mother_gap_fill(
            3002,
            &suggestions(vec![(
                "昭昭",
                MotherNestAccount {
                    tasks: vec![task()],
                    ..Default::default()
                },
            )]),
            &accounts(&["昭昭"]),
        );
        let transfer = fill.transfer.as_ref().unwrap();
        assert_eq!(transfer.source_account.as_deref(), Some("云舟"));
        close(transfer.chance, 0.3);
    }

    #[test]
    fn mother_own_and_transfer_both_present() {
        let fill = find_mother_gap_fill(
            3002,
            &suggestions(vec![(
                "昭昭",
                MotherNestAccount {
                    pairings: vec![mother_pairing()],
                    tasks: vec![task()],
                    ..Default::default()
                },
            )]),
            &accounts(&["昭昭"]),
        );
        assert!(fill.own.is_some());
        assert!(fill.transfer.is_some());
    }

    #[test]
    fn mother_help_only_gives_best_real_chance() {
        let mut h = help();
        h.best_nature_chance = 0.3;
        h.female_chance = 0.2;
        let fill = find_mother_gap_fill(
            3002,
            &suggestions(vec![(
                "昭昭",
                MotherNestAccount {
                    helps: vec![h],
                    ..Default::default()
                },
            )]),
            &accounts(&["昭昭"]),
        );
        assert!(fill.own.is_none());
        assert!(fill.transfer.is_none());
        close(fill.help_chance.unwrap(), 0.06);
    }

    #[test]
    fn mother_no_room_pairings_still_give_own_route() {
        let fill = find_mother_gap_fill(
            3002,
            &suggestions(vec![(
                "昭昭",
                MotherNestAccount {
                    no_room_pairings: vec![mother_pairing()],
                    ..Default::default()
                },
            )]),
            &accounts(&["昭昭"]),
        );
        let own = fill.own.as_ref().unwrap();
        assert_eq!(own.account, "昭昭");
        close(own.chance, 0.3);
    }

    #[test]
    fn mother_low_pairings_also_count_as_own_route() {
        let fill = find_mother_gap_fill(
            3002,
            &suggestions(vec![(
                "昭昭",
                MotherNestAccount {
                    low_pairings: vec![mother_pairing()],
                    ..Default::default()
                },
            )]),
            &accounts(&["昭昭"]),
        );
        assert_eq!(fill.own.as_ref().unwrap().account, "昭昭");
    }

    #[test]
    fn mother_academy_parent_carried_to_routes() {
        let mut p = mother_pairing();
        p.academy_parent = Some("mother".into());
        let mut t = task();
        t.academy_parent = Some("mother".into());
        let fill = find_mother_gap_fill(
            3002,
            &suggestions(vec![(
                "昭昭",
                MotherNestAccount {
                    pairings: vec![p],
                    tasks: vec![t],
                    ..Default::default()
                },
            )]),
            &accounts(&["昭昭"]),
        );
        assert_eq!(
            fill.own.as_ref().unwrap().academy_parent,
            Some(AcademyParent::Mother)
        );
        assert_eq!(
            fill.transfer.as_ref().unwrap().academy_parent,
            Some(AcademyParent::Mother)
        );
    }

    #[test]
    fn mother_low_chance_help_with_best_pair_becomes_transfer_route() {
        let mut h = help();
        h.best_nature_chance = 1.0;
        h.female_chance = 0.2;
        h.best_source_account = Some("云舟".into());
        h.best_mother = Some(mother("云舟"));
        h.best_father = Some(father("云舟"));
        let fill = find_mother_gap_fill(
            3002,
            &suggestions(vec![(
                "昭昭",
                MotherNestAccount {
                    helps: vec![h],
                    ..Default::default()
                },
            )]),
            &accounts(&["昭昭"]),
        );
        let transfer = fill.transfer.as_ref().unwrap();
        assert_eq!(transfer.source_account.as_deref(), Some("云舟"));
        close(transfer.nature_chance, 1.0);
        close(transfer.chance, 0.2);
        // 性格 100% 的求助线：学院小窝那只按母本性格是否在推荐列表里判定。
        assert_eq!(transfer.academy_parent, Some(AcademyParent::Father));
    }

    #[test]
    fn mother_help_academy_parent_is_mother_when_nature_recommended() {
        let mut h = help();
        h.best_nature_chance = 1.0;
        h.female_chance = 0.2;
        h.best_source_account = Some("云舟".into());
        let mut m = mother("云舟");
        m.nature = "聪明".into();
        h.best_mother = Some(m);
        h.best_father = Some(father("云舟"));
        let fill = find_mother_gap_fill(
            3002,
            &suggestions(vec![(
                "昭昭",
                MotherNestAccount {
                    helps: vec![h],
                    ..Default::default()
                },
            )]),
            &accounts(&["昭昭"]),
        );
        assert_eq!(
            fill.transfer.as_ref().unwrap().academy_parent,
            Some(AcademyParent::Mother)
        );
    }

    #[test]
    fn mother_multiple_accounts_prefer_first_account_order() {
        let mut p2 = mother_pairing();
        p2.account = "云舟".into();
        p2.mother_gain = 0.6;
        let mut p1 = mother_pairing();
        p1.account = "昭昭".into();
        let fill = find_mother_gap_fill(
            3002,
            &suggestions(vec![
                (
                    "昭昭",
                    MotherNestAccount {
                        pairings: vec![p1],
                        ..Default::default()
                    },
                ),
                (
                    "云舟",
                    MotherNestAccount {
                        pairings: vec![p2],
                        ..Default::default()
                    },
                ),
            ]),
            &accounts(&["昭昭", "云舟"]),
        );
        assert_eq!(fill.own.as_ref().unwrap().account, "昭昭");
    }

    #[test]
    fn mother_other_egg_does_not_leak_and_empty_result() {
        let fill = find_mother_gap_fill(
            3003,
            &suggestions(vec![(
                "昭昭",
                MotherNestAccount {
                    pairings: vec![mother_pairing()],
                    ..Default::default()
                },
            )]),
            &accounts(&["昭昭"]),
        );
        assert_eq!(fill, GapFill::empty());
    }

    #[test]
    fn stud_own_route() {
        let fill = find_stud_gap_fill(
            &cell(2, "固执", "大婉"),
            &[plan("昭昭")],
            &accounts(&["昭昭"]),
        );
        close(fill.own.as_ref().unwrap().chance, 0.6);
        assert!(fill.transfer.is_none());
        let own = fill.own.as_ref().unwrap();
        assert_eq!(own.kind, GapRouteKind::Own);
        assert!(own.source_account.is_none());
        close(own.gender_chance, 1.0);
        assert!(fill.help_chance.is_none());
    }

    #[test]
    fn stud_other_account_plan_becomes_transfer() {
        let fill = find_stud_gap_fill(
            &cell(2, "固执", "大婉"),
            &[plan("云舟")],
            &accounts(&["昭昭"]),
        );
        let transfer = fill.transfer.as_ref().unwrap();
        assert_eq!(transfer.source_account.as_deref(), Some("云舟"));
        assert_eq!(transfer.account, "昭昭");
        assert_eq!(transfer.recommended_natures, vec!["固执".to_string()]);
        assert!(transfer.academy_parent.is_none());
        close(transfer.chance, 0.6);
    }

    #[test]
    fn stud_transfer_without_selected_accounts_targets_source() {
        let fill = find_stud_gap_fill(&cell(2, "固执", "大婉"), &[plan("云舟")], &[]);
        let transfer = fill.transfer.as_ref().unwrap();
        assert_eq!(transfer.source_account.as_deref(), Some("云舟"));
        assert_eq!(transfer.account, "云舟");
    }

    #[test]
    fn stud_mismatch_nature_grade_or_group_gives_empty() {
        for c in [
            cell(2, "开朗", "大婉"),
            cell(2, "固执", "小婉"),
            cell(3, "固执", "大婉"),
        ] {
            let fill = find_stud_gap_fill(&c, &[plan("昭昭")], &accounts(&["昭昭"]));
            assert_eq!(fill, GapFill::empty());
        }
    }

    #[test]
    fn serialized_shape_matches_typescript_field_names() {
        let fill = find_mother_gap_fill(
            3002,
            &suggestions(vec![(
                "昭昭",
                MotherNestAccount {
                    pairings: vec![mother_pairing()],
                    ..Default::default()
                },
            )]),
            &accounts(&["昭昭"]),
        );
        let value = serde_json::to_value(&fill).unwrap();
        assert!(value["self"].is_object());
        assert!(value["transfer"].is_null());
        assert!(value["helpChance"].is_null());
        let own = &value["self"];
        assert_eq!(own["kind"], "self");
        assert_eq!(own["genderChance"], 1.0);
        assert_eq!(own["mother"]["box"], "昭昭 · 盒子 01 第 1 位");
        assert_eq!(own["mother"]["heightPercent"], 100.0);
        assert!(own.get("sourceAccount").is_none());
        assert!(own.get("academyParent").is_none());

        let empty = serde_json::to_value(GapFill::empty()).unwrap();
        assert_eq!(
            empty,
            serde_json::json!({"self": null, "transfer": null, "helpChance": null})
        );
    }
}
