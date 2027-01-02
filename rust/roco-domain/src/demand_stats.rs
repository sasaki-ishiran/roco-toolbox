//! 需求统计（对应 `src/domain/demandStats.ts`）。
//!
//! `completedDemandCounts`：本组内 `status = done` 且承接人是该成员的需求条数（全时段）。
//! 只统计已确认完成的单，不看需求方；结果保持承接人首次出现的顺序。

use serde::{Deserialize, Serialize};

/// 本函数用到的 `CollectionDemand` 字段子集（serde 忽略其余字段，可直接反序列化服务端 JSON）。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DemandStatItem {
    /// `open` / `claimed` / `done` / `withdrawn` 等；只有 `done` 计入统计。
    pub status: String,
    /// 承接人账号；缺失或空串视为无人承接。
    pub claimer_account_id: Option<String>,
}

/// 已完成的单按承接人累计；返回 `(承接人, 条数)`，顺序为承接人在输入中首次出现的顺序。
pub fn completed_demand_counts(demands: &[DemandStatItem]) -> Vec<(String, u32)> {
    let mut counts: Vec<(String, u32)> = Vec::new();
    for demand in demands {
        if demand.status != "done" {
            continue;
        }
        let Some(claimer) = demand
            .claimer_account_id
            .as_deref()
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        match counts.iter_mut().find(|(account, _)| account == claimer) {
            Some((_, count)) => *count += 1,
            None => counts.push((claimer.to_string(), 1)),
        }
    }
    counts
}

/// 按承接人查累计条数；没有出现返回 `None`。
pub fn completed_demand_count(counts: &[(String, u32)], account: &str) -> Option<u32> {
    counts
        .iter()
        .find(|(claimer, _)| claimer == account)
        .map(|(_, count)| *count)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn demand(status: &str, claimer: Option<&str>) -> DemandStatItem {
        DemandStatItem {
            status: status.to_string(),
            claimer_account_id: claimer.map(str::to_string),
        }
    }

    #[test]
    fn counts_only_done_demands_per_claimer_in_first_seen_order() {
        let counts = completed_demand_counts(&[
            demand("done", Some("B")),
            demand("done", Some("B")),
            demand("done", Some("C")),
            demand("claimed", Some("C")),
            demand("open", None),
        ]);
        assert_eq!(completed_demand_count(&counts, "B"), Some(2));
        assert_eq!(completed_demand_count(&counts, "C"), Some(1));
        assert_eq!(completed_demand_count(&counts, "A"), None);
        assert_eq!(counts, vec![("B".to_string(), 2), ("C".to_string(), 1)]);
    }

    #[test]
    fn done_without_claimer_is_not_counted() {
        let counts = completed_demand_counts(&[demand("done", None)]);
        assert!(counts.is_empty());
        let empty = completed_demand_counts(&[demand("done", Some(""))]);
        assert!(empty.is_empty());
    }

    #[test]
    fn accepts_camel_case_json_and_ignores_extra_fields() {
        let item: DemandStatItem = serde_json::from_str(
            r#"{"status":"done","claimerAccountId":"B","eggGameId":101,"version":0}"#,
        )
        .unwrap();
        assert_eq!(item.claimer_account_id.as_deref(), Some("B"));
        assert_eq!(completed_demand_counts(&[item]), vec![("B".to_string(), 1)]);
    }
}
