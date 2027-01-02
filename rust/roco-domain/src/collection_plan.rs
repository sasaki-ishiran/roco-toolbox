//! 收集计划任务卡聚合（对应 `src/domain/collectionPlan.ts`）。
//!
//! 把本地母本计划和小组需求/交换聚合成「收集中」任务卡：一个蛋一张卡，性格保留为子请求。
//! 这里不判断亲本占用或资源是否还能交换——那些事实由服务端在接受时裁决；
//! 本函数只把服务器已经给出的事实翻成用户能读懂的状态。
//!
//! `CollectionPlanDemand` / `CollectionPlanTrade` 是 `shared/eggMatching`、`shared/eggWorkflow`
//! 中本函数用到的字段子集（serde 忽略其余字段，可直接反序列化服务器 JSON）。

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

/// 收集中任务卡的状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CollectionPlanStatus {
    Planned,
    Published,
    Proposal,
    InProgress,
    Received,
}

impl CollectionPlanStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            CollectionPlanStatus::Planned => "planned",
            CollectionPlanStatus::Published => "published",
            CollectionPlanStatus::Proposal => "proposal",
            CollectionPlanStatus::InProgress => "in_progress",
            CollectionPlanStatus::Received => "received",
        }
    }

    /// 展示排序权重（越小越靠前）：提案 → 进行中 → 已发布 → 已计划 → 已收到。
    pub fn rank(self) -> u8 {
        match self {
            CollectionPlanStatus::Proposal => 0,
            CollectionPlanStatus::InProgress => 1,
            CollectionPlanStatus::Published => 2,
            CollectionPlanStatus::Planned => 3,
            CollectionPlanStatus::Received => 4,
        }
    }
}

/// 母本组：一条进化链的蛋物种信息。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionPlanMotherGroup {
    pub chain_key: String,
    pub egg_game_id: u32,
    pub form_label: String,
    pub number: String,
    #[serde(default)]
    pub egg_groups: Vec<u32>,
}

/// 小组成员。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionPlanMember {
    pub account_id: String,
    pub display_name: String,
}

/// `EggDemand` 中本模块用到的字段子集。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CollectionPlanDemand {
    pub id: String,
    pub group_id: String,
    pub demander_account_id: String,
    pub egg_game_id: u32,
    pub natures: Vec<String>,
    pub body: String,
    pub voice: String,
    pub quantity: i64,
    pub fulfilled: i64,
    /// `open` / `fulfilled` / `withdrawn`。
    pub status: String,
}

/// `WorkflowTrade.give` 中本模块用到的字段。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct CollectionPlanTradeGive {
    pub nature: String,
}

/// `WorkflowTrade` 中本模块用到的字段子集。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CollectionPlanTrade {
    pub id: String,
    pub demand_id: String,
    pub supplier_account_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub initiator_account_id: Option<String>,
    /// `proposed` / `accepted` / `done` / `cancelled`。
    pub status: String,
    pub give: CollectionPlanTradeGive,
}

/// 一张收集中任务卡。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionPlanCard {
    pub egg_game_id: u32,
    pub chain_key: String,
    pub name: String,
    pub number: String,
    pub egg_groups: Vec<u32>,
    pub natures: Vec<String>,
    pub published_natures: Vec<String>,
    pub status: CollectionPlanStatus,
    pub status_label: String,
    pub status_detail: String,
    pub accepted_by: Vec<String>,
    pub remaining: i64,
}

/// [`build_collection_plan_cards`] 的输入。
pub struct BuildCollectionPlanCardsInput<'a> {
    pub plan_keys: &'a [String],
    pub mother_groups: &'a [CollectionPlanMotherGroup],
    /// 蛋物种 id → 计划中的性格（保持顺序）。
    pub natures_by_egg: &'a HashMap<u32, Vec<String>>,
    pub demands: &'a [CollectionPlanDemand],
    pub trades: &'a [CollectionPlanTrade],
    pub members: &'a [CollectionPlanMember],
    pub viewer_account_id: &'a str,
}

fn push_unique(out: &mut Vec<String>, seen: &mut HashSet<String>, value: &str) {
    if seen.insert(value.to_string()) {
        out.push(value.to_string());
    }
}

/// 账号 id → 成员昵称（同名去重，保持顺序）；查不到或重复 id 时以最后一条成员记录覆盖，昵称回退「组员」。
fn names_of<'a>(
    ids: impl IntoIterator<Item = &'a str>,
    members: &[CollectionPlanMember],
) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    for id in ids {
        let name = members
            .iter()
            .rev()
            .find(|member| member.account_id == id)
            .map(|member| member.display_name.as_str())
            .unwrap_or("组员");
        if seen.insert(name.to_string()) {
            out.push(name.to_string());
        }
    }
    out
}

fn nature_of_trade<'a>(
    trade: &'a CollectionPlanTrade,
    demand: &'a CollectionPlanDemand,
) -> &'a str {
    if demand
        .natures
        .iter()
        .any(|nature| nature == &trade.give.nature)
    {
        trade.give.nature.as_str()
    } else {
        ""
    }
}

fn natures_of_trades<'a>(
    trades: impl IntoIterator<Item = &'a CollectionPlanTrade>,
    demand_by_id: &HashMap<&'a str, &'a CollectionPlanDemand>,
) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    for trade in trades {
        let Some(demand) = demand_by_id.get(trade.demand_id.as_str()) else {
            continue;
        };
        let nature = nature_of_trade(trade, demand);
        if !nature.is_empty() {
            push_unique(&mut out, &mut seen, nature);
        }
    }
    out
}

fn joined_or(preferred: &[String], fallback: &[String]) -> String {
    if preferred.is_empty() {
        fallback.join("、")
    } else {
        preferred.join("、")
    }
}

/// 聚合「收集中」任务卡。状态优先级：proposal → in_progress → published → planned → received；
/// 同状态按图鉴号、名称升序（Unicode 码点序，近似 `localeCompare`）。
pub fn build_collection_plan_cards(
    input: &BuildCollectionPlanCardsInput<'_>,
) -> Vec<CollectionPlanCard> {
    let planned_chains: HashSet<&str> = input.plan_keys.iter().map(String::as_str).collect();
    let mut group_by_egg: HashMap<u32, &CollectionPlanMotherGroup> = HashMap::new();
    let mut group_by_chain: HashMap<&str, &CollectionPlanMotherGroup> = HashMap::new();
    for group in input.mother_groups {
        group_by_egg.insert(group.egg_game_id, group);
        group_by_chain.insert(group.chain_key.as_str(), group);
    }

    let mut eggs: Vec<u32> = Vec::new();
    let mut egg_seen: HashSet<u32> = HashSet::new();
    for chain in input.plan_keys {
        if let Some(group) = group_by_chain.get(chain.as_str()) {
            if egg_seen.insert(group.egg_game_id) {
                eggs.push(group.egg_game_id);
            }
        }
    }
    for demand in input.demands {
        if demand.demander_account_id == input.viewer_account_id
            && demand.status != "withdrawn"
            && egg_seen.insert(demand.egg_game_id)
        {
            eggs.push(demand.egg_game_id);
        }
    }

    let mut cards: Vec<CollectionPlanCard> = Vec::new();
    for egg_game_id in eggs {
        let Some(group) = group_by_egg.get(&egg_game_id) else {
            continue;
        };
        let own_demands: Vec<&CollectionPlanDemand> = input
            .demands
            .iter()
            .filter(|demand| {
                demand.egg_game_id == egg_game_id
                    && demand.demander_account_id == input.viewer_account_id
                    && demand.status != "withdrawn"
            })
            .collect();
        let planned = planned_chains.contains(group.chain_key.as_str());
        if !planned && own_demands.is_empty() {
            continue;
        }
        let planned_natures: &[String] = input
            .natures_by_egg
            .get(&egg_game_id)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        if planned && planned_natures.is_empty() && own_demands.is_empty() {
            continue;
        }

        let demand_by_id: HashMap<&str, &CollectionPlanDemand> = own_demands
            .iter()
            .map(|demand| (demand.id.as_str(), *demand))
            .collect();
        let relevant_trades: Vec<&CollectionPlanTrade> = input
            .trades
            .iter()
            .filter(|trade| demand_by_id.contains_key(trade.demand_id.as_str()))
            .collect();
        let accepted: Vec<&CollectionPlanTrade> = relevant_trades
            .iter()
            .copied()
            .filter(|trade| trade.status == "accepted")
            .collect();
        let proposed: Vec<&CollectionPlanTrade> = relevant_trades
            .iter()
            .copied()
            .filter(|trade| trade.status == "proposed")
            .collect();
        let incoming: Vec<&CollectionPlanTrade> = proposed
            .iter()
            .copied()
            .filter(|trade| trade.initiator_account_id.as_deref() != Some(input.viewer_account_id))
            .collect();
        let outgoing: Vec<&CollectionPlanTrade> = proposed
            .iter()
            .copied()
            .filter(|trade| trade.initiator_account_id.as_deref() == Some(input.viewer_account_id))
            .collect();

        let mut published_seen: HashSet<String> = HashSet::new();
        let mut published_natures: Vec<String> = Vec::new();
        for demand in &own_demands {
            for nature in &demand.natures {
                push_unique(&mut published_natures, &mut published_seen, nature);
            }
        }
        let mut natures_seen: HashSet<String> = HashSet::new();
        let mut natures: Vec<String> = Vec::new();
        for nature in planned_natures.iter().chain(published_natures.iter()) {
            push_unique(&mut natures, &mut natures_seen, nature);
        }

        let accepted_natures = natures_of_trades(accepted.iter().copied(), &demand_by_id);
        let incoming_natures = natures_of_trades(incoming.iter().copied(), &demand_by_id);
        let accepted_by = names_of(
            accepted
                .iter()
                .map(|trade| trade.supplier_account_id.as_str()),
            input.members,
        );
        let mut accepted_count_by_demand: HashMap<&str, i64> = HashMap::new();
        for trade in &accepted {
            *accepted_count_by_demand
                .entry(trade.demand_id.as_str())
                .or_insert(0) += 1;
        }
        let remaining: i64 = own_demands
            .iter()
            .map(|demand| {
                let accepted_count = accepted_count_by_demand
                    .get(demand.id.as_str())
                    .copied()
                    .unwrap_or(0);
                (demand.quantity - demand.fulfilled - accepted_count).max(0)
            })
            .sum();
        let mut open_seen: HashSet<String> = HashSet::new();
        let mut open_natures: Vec<String> = Vec::new();
        for demand in &own_demands {
            let accepted_count = accepted_count_by_demand
                .get(demand.id.as_str())
                .copied()
                .unwrap_or(0);
            if demand.status == "open" && accepted_count < demand.quantity {
                for nature in &demand.natures {
                    if !accepted_natures.contains(nature) {
                        push_unique(&mut open_natures, &mut open_seen, nature);
                    }
                }
            }
        }
        let received = own_demands
            .iter()
            .any(|demand| demand.status == "fulfilled");

        let (status, status_label, status_detail) = if !accepted.is_empty() {
            let status_label = if accepted_by.len() == 1 {
                format!("{}已接单", &accepted_by[0])
            } else {
                "有人已接单".to_string()
            };
            let accepted_text = format!(
                "{}已接受{}",
                accepted_by.join("、"),
                joined_or(&accepted_natures, &natures)
            );
            let remaining_text = format!("还剩 {remaining} 份");
            let open_text = if open_natures.is_empty() {
                String::new()
            } else {
                format!("；{}仍在等组员回应", open_natures.join("、"))
            };
            (
                CollectionPlanStatus::InProgress,
                status_label,
                format!("{accepted_text}，{remaining_text}{open_text}"),
            )
        } else if !incoming.is_empty() {
            let proposers = names_of(
                incoming
                    .iter()
                    .map(|trade| trade.supplier_account_id.as_str()),
                input.members,
            );
            (
                CollectionPlanStatus::Proposal,
                "收到新意向".to_string(),
                format!(
                    "{}想换{}，等你回应",
                    proposers.join("、"),
                    joined_or(&incoming_natures, &natures)
                ),
            )
        } else if !outgoing.is_empty() {
            let invitees = names_of(
                outgoing
                    .iter()
                    .map(|trade| trade.supplier_account_id.as_str()),
                input.members,
            );
            (
                CollectionPlanStatus::Proposal,
                "等待回应".to_string(),
                format!("已邀请{}，其他组员仍可回应", invitees.join("、")),
            )
        } else if own_demands.iter().any(|demand| demand.status == "open") {
            (
                CollectionPlanStatus::Published,
                "已发布".to_string(),
                format!(
                    "{}已发布，仍在等组员回应",
                    joined_or(&published_natures, &natures)
                ),
            )
        } else if received {
            (
                CollectionPlanStatus::Received,
                "已收到".to_string(),
                format!("已收到{}", joined_or(&published_natures, &natures)),
            )
        } else {
            (
                CollectionPlanStatus::Planned,
                "已计划".to_string(),
                "已加入计划，等待集市或换蛋页处理".to_string(),
            )
        };

        cards.push(CollectionPlanCard {
            egg_game_id,
            chain_key: group.chain_key.clone(),
            name: if group.form_label.is_empty() {
                format!("精灵{egg_game_id}")
            } else {
                group.form_label.clone()
            },
            number: group.number.clone(),
            egg_groups: group.egg_groups.clone(),
            natures,
            published_natures,
            status,
            status_label,
            status_detail,
            accepted_by,
            remaining,
        });
    }

    cards.sort_by(|a, b| {
        a.status
            .rank()
            .cmp(&b.status.rank())
            .then_with(|| a.number.cmp(&b.number))
            .then_with(|| a.name.cmp(&b.name))
    });
    cards
}

#[cfg(test)]
mod tests {
    use super::*;

    fn groups() -> Vec<CollectionPlanMotherGroup> {
        vec![CollectionPlanMotherGroup {
            chain_key: "egg:3227".to_string(),
            egg_game_id: 3227,
            form_label: "菊花梨".to_string(),
            number: "027".to_string(),
            egg_groups: vec![2],
        }]
    }

    fn members() -> Vec<CollectionPlanMember> {
        vec![
            CollectionPlanMember {
                account_id: "me".to_string(),
                display_name: "我".to_string(),
            },
            CollectionPlanMember {
                account_id: "b".to_string(),
                display_name: "小布".to_string(),
            },
        ]
    }

    fn plan_keys() -> Vec<String> {
        vec!["egg:3227".to_string()]
    }

    fn natures_by_egg(natures: &[&str]) -> HashMap<u32, Vec<String>> {
        let mut map = HashMap::new();
        map.insert(3227, natures.iter().map(|n| n.to_string()).collect());
        map
    }

    fn demand(natures: &[&str], quantity: i64) -> CollectionPlanDemand {
        CollectionPlanDemand {
            id: "d1".to_string(),
            group_id: "g1".to_string(),
            demander_account_id: "me".to_string(),
            egg_game_id: 3227,
            natures: natures.iter().map(|n| n.to_string()).collect(),
            body: "大块头".to_string(),
            voice: "+100".to_string(),
            quantity,
            fulfilled: 0,
            status: "open".to_string(),
        }
    }

    fn trade() -> CollectionPlanTrade {
        CollectionPlanTrade {
            id: "t1".to_string(),
            demand_id: "d1".to_string(),
            supplier_account_id: "b".to_string(),
            initiator_account_id: Some("b".to_string()),
            status: "proposed".to_string(),
            give: CollectionPlanTradeGive {
                nature: "固执".to_string(),
            },
        }
    }

    fn run(
        plan_keys: &[String],
        groups: &[CollectionPlanMotherGroup],
        natures: &HashMap<u32, Vec<String>>,
        demands: &[CollectionPlanDemand],
        trades: &[CollectionPlanTrade],
    ) -> Vec<CollectionPlanCard> {
        let members = members();
        build_collection_plan_cards(&BuildCollectionPlanCardsInput {
            plan_keys,
            mother_groups: groups,
            natures_by_egg: natures,
            demands,
            trades,
            members: &members,
            viewer_account_id: "me",
        })
    }

    #[test]
    fn planned_item_without_requests_shows_planned_and_next_step() {
        let keys = plan_keys();
        let groups = groups();
        let natures = natures_by_egg(&["固执", "平和"]);
        let cards = run(&keys, &groups, &natures, &[], &[]);
        let card = &cards[0];
        assert_eq!(card.egg_game_id, 3227);
        assert_eq!(card.name, "菊花梨");
        assert_eq!(card.natures, vec!["固执", "平和"]);
        assert_eq!(card.published_natures, Vec::<String>::new());
        assert_eq!(card.status, CollectionPlanStatus::Planned);
        assert_eq!(card.status_label, "已计划");
        assert_eq!(card.status_detail, "已加入计划，等待集市或换蛋页处理");
        assert_eq!(card.number, "027");
        assert_eq!(card.egg_groups, vec![2]);
        assert_eq!(card.remaining, 0);
        assert!(card.accepted_by.is_empty());
    }

    #[test]
    fn published_without_response_says_still_waiting_for_members() {
        let keys = plan_keys();
        let groups = groups();
        let natures = natures_by_egg(&["固执", "平和"]);
        let demands = [demand(&["固执"], 1)];
        let cards = run(&keys, &groups, &natures, &demands, &[]);
        let card = &cards[0];
        assert_eq!(card.status, CollectionPlanStatus::Published);
        assert_eq!(card.status_label, "已发布");
        assert!(card.status_detail.contains("固执"));
        assert!(card.status_detail.contains("仍在等组员回应"));
        assert_eq!(card.status_detail, "固执已发布，仍在等组员回应");
        assert_eq!(card.natures, vec!["固执", "平和"]);
        assert_eq!(card.published_natures, vec!["固执"]);
        assert_eq!(card.remaining, 1);
    }

    #[test]
    fn incoming_proposal_names_who_wants_what() {
        let keys = plan_keys();
        let groups = groups();
        let natures = natures_by_egg(&["固执", "平和"]);
        let demands = [demand(&["固执"], 1)];
        let trades = [trade()];
        let cards = run(&keys, &groups, &natures, &demands, &trades);
        let card = &cards[0];
        assert_eq!(card.status, CollectionPlanStatus::Proposal);
        assert_eq!(card.status_label, "收到新意向");
        assert!(card.status_detail.contains("小布想换固执"));
        assert!(!card.status_detail.contains("需求已满"));
        assert!(!card.status_detail.contains("已被其他交换占用"));
        assert_eq!(card.status_detail, "小布想换固执，等你回应");
    }

    #[test]
    fn accepted_shows_claimer_and_remaining_quantity() {
        let keys = plan_keys();
        let groups = groups();
        let natures = natures_by_egg(&["固执", "平和"]);
        let demands = [demand(&["固执"], 1)];
        let accepted = [CollectionPlanTrade {
            status: "accepted".to_string(),
            initiator_account_id: Some("me".to_string()),
            ..trade()
        }];
        let cards = run(&keys, &groups, &natures, &demands, &accepted);
        let card = &cards[0];
        assert_eq!(card.status, CollectionPlanStatus::InProgress);
        assert_eq!(card.status_label, "小布已接单");
        assert!(card.status_detail.contains("小布已接受固执"));
        assert!(card.status_detail.contains("还剩 0 份"));
        assert_eq!(card.status_detail, "小布已接受固执，还剩 0 份");
        assert_eq!(card.accepted_by, vec!["小布"]);
        assert_eq!(card.remaining, 0);
    }

    #[test]
    fn partial_multi_nature_arrangement_keeps_the_other_nature_open() {
        let keys = plan_keys();
        let groups = groups();
        let natures = natures_by_egg(&["固执", "平和"]);
        let demands = [demand(&["固执", "平和"], 2)];
        let accepted = [CollectionPlanTrade {
            status: "accepted".to_string(),
            initiator_account_id: Some("me".to_string()),
            ..trade()
        }];
        let cards = run(&keys, &groups, &natures, &demands, &accepted);
        let card = &cards[0];
        assert!(card.status_detail.contains("小布已接受固执"));
        assert!(card.status_detail.contains("平和仍在等组员回应"));
        assert_eq!(
            card.status_detail,
            "小布已接受固执，还剩 1 份；平和仍在等组员回应"
        );
        assert_eq!(card.remaining, 1);
    }

    #[test]
    fn outgoing_proposal_and_received_states() {
        let keys = plan_keys();
        let groups = groups();
        let natures = natures_by_egg(&["固执", "平和"]);
        let demands = [demand(&["固执"], 1)];
        let outgoing = [CollectionPlanTrade {
            initiator_account_id: Some("me".to_string()),
            ..trade()
        }];
        let cards = run(&keys, &groups, &natures, &demands, &outgoing);
        assert_eq!(cards[0].status, CollectionPlanStatus::Proposal);
        assert_eq!(cards[0].status_label, "等待回应");
        assert_eq!(cards[0].status_detail, "已邀请小布，其他组员仍可回应");

        let mut received = demand(&["固执"], 1);
        received.status = "fulfilled".to_string();
        received.fulfilled = 1;
        let cards = run(&keys, &groups, &natures, &[received], &[]);
        assert_eq!(cards[0].status, CollectionPlanStatus::Received);
        assert_eq!(cards[0].status_label, "已收到");
        assert_eq!(cards[0].status_detail, "已收到固执");
        assert_eq!(cards[0].remaining, 0);
    }

    #[test]
    fn missing_initiator_is_incoming_and_unknown_member_falls_back() {
        let keys = plan_keys();
        let groups = groups();
        let natures = natures_by_egg(&["固执", "平和"]);
        let demands = [demand(&["固执"], 1)];
        let proposals = [CollectionPlanTrade {
            supplier_account_id: "stranger".to_string(),
            initiator_account_id: None,
            ..trade()
        }];
        let cards = run(&keys, &groups, &natures, &demands, &proposals);
        assert_eq!(cards[0].status, CollectionPlanStatus::Proposal);
        assert_eq!(cards[0].status_label, "收到新意向");
        assert_eq!(cards[0].status_detail, "组员想换固执，等你回应");
    }

    #[test]
    fn cards_sort_by_status_rank_number_and_name() {
        let keys = vec![
            "egg:3227".to_string(),
            "egg:3228".to_string(),
            "egg:3229".to_string(),
        ];
        let groups = vec![
            CollectionPlanMotherGroup {
                chain_key: "egg:3227".to_string(),
                egg_game_id: 3227,
                form_label: "丙".to_string(),
                number: "027".to_string(),
                egg_groups: vec![2],
            },
            CollectionPlanMotherGroup {
                chain_key: "egg:3228".to_string(),
                egg_game_id: 3228,
                form_label: "甲".to_string(),
                number: "005".to_string(),
                egg_groups: vec![2],
            },
            CollectionPlanMotherGroup {
                chain_key: "egg:3229".to_string(),
                egg_game_id: 3229,
                form_label: "乙".to_string(),
                number: "005".to_string(),
                egg_groups: vec![2],
            },
        ];
        let mut natures = HashMap::new();
        for id in [3227, 3228, 3229] {
            natures.insert(id, vec!["固执".to_string()]);
        }
        let cards = run(&keys, &groups, &natures, &[], &[]);
        let order: Vec<&str> = cards.iter().map(|card| card.name.as_str()).collect();
        // 同数字时按名称码点：甲(U+7532) < 乙(U+4E59)? 实际 Unicode：乙 U+4E59 < 甲 U+7532
        assert_eq!(order, vec!["乙", "甲", "丙"]);
        assert_eq!(CollectionPlanStatus::Proposal.rank(), 0);
        assert_eq!(CollectionPlanStatus::Received.rank(), 4);
    }
}
