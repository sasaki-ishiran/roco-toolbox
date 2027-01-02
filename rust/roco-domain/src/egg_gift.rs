//! 广场送蛋 + 免费领蛋的数据形状与纯规则（移植自 `src/shared/eggGift.ts`）。
use crate::egg_matching::EggRecord;
use crate::egg_workflow::WorkflowEgg;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
pub const CHANCE_PER_TRADE: i64 = 1;
pub const PAIR_CHANCE_WINDOW_MS: i64 = 24 * 60 * 60 * 1000;
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EggChance {
    pub balance: i64,
    pub granted_total: i64,
    pub claimed_total: i64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EggGift {
    pub id: String,
    pub group_id: String,
    pub giver_account_id: String,
    pub egg_id: String,
    pub egg: WorkflowEgg,
    pub was_listed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claim_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claimed_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claimer_account_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claim_game_account_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cancelled_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub released_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub abandon_count: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_nudge_at: Option<i64>,
    pub created_at: i64,
}
/// 取某人的次数；没有记录 = 0 次。
pub fn chance_of(chances: Option<&HashMap<String, EggChance>>, account_id: &str) -> EggChance {
    chances
        .and_then(|m| m.get(account_id))
        .cloned()
        .unwrap_or_default()
}
fn egg_identity(account_id: &str, id: &str) -> String {
    format!("{}:{}", account_id, id)
}
/// 同一对蛋的身份：两颗实例排序后拼接。
pub fn exchange_key_of(
    give_account: &str,
    give_id: &str,
    receive_account: &str,
    receive_id: &str,
) -> String {
    let mut ids = vec![
        egg_identity(give_account, give_id),
        egg_identity(receive_account, receive_id),
    ];
    ids.sort();
    ids.join("|")
}
/// 同一对成员的身份（与谁给谁无关）。
pub fn member_pair_key_of(a: &str, b: &str) -> String {
    let mut ids = vec![a.to_string(), b.to_string()];
    ids.sort();
    ids.join("|")
}
/// 送蛋能不能领：只有 `open` 且不是自己发的。返回 None = 可以领，否则是拒绝文案。
pub fn gift_claim_blocked_reason(
    status: &str,
    giver_account_id: &str,
    actor_account_id: &str,
) -> Option<String> {
    if status != "open" {
        return Some("这颗蛋已经被领走了".into());
    }
    if giver_account_id == actor_account_id {
        return Some("不能领自己送出的蛋".into());
    }
    None
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gift_rules() {
        assert_eq!(CHANCE_PER_TRADE, 1);
        assert_eq!(PAIR_CHANCE_WINDOW_MS, 86400000);
        assert_eq!(chance_of(None, "a"), EggChance::default());
        let mut m = HashMap::new();
        m.insert(
            "a".to_string(),
            EggChance {
                balance: 2,
                granted_total: 3,
                claimed_total: 1,
            },
        );
        assert_eq!(chance_of(Some(&m), "a").balance, 2);
        assert_eq!(exchange_key_of("b", "2", "a", "1"), "a:1|b:2");
        assert_eq!(exchange_key_of("a", "9", "b", "1"), "a:9|b:1");
        assert_eq!(member_pair_key_of("z", "a"), "a|z");
        assert_eq!(gift_claim_blocked_reason("open", "g", "x"), None);
        assert_eq!(
            gift_claim_blocked_reason("claimed", "g", "x").as_deref(),
            Some("这颗蛋已经被领走了")
        );
        assert_eq!(
            gift_claim_blocked_reason("done", "g", "x").as_deref(),
            Some("这颗蛋已经被领走了")
        );
        assert_eq!(
            gift_claim_blocked_reason("open", "g", "g").as_deref(),
            Some("不能领自己送出的蛋")
        );
    }
}
