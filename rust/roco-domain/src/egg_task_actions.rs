//! 蛋任务可操作判定（移植自 `src/shared/eggTaskActions.ts`）。
use crate::egg_workflow::WorkflowTrade;
pub fn egg_task_ready(trade: &WorkflowTrade) -> bool {
    let has_line = trade.line.is_some();
    let legacy = trade.legacy == Some(true);
    let has_return = trade.return_line.is_some();
    (!(has_line || legacy) || trade.placed)
        && (!has_return || trade.return_placed == Some(true))
        && (!has_line
            || trade
                .give_egg_id
                .as_deref()
                .map(|s| !s.is_empty())
                .unwrap_or(false))
        && (!has_return
            || trade
                .return_egg_id
                .as_deref()
                .map(|s| !s.is_empty())
                .unwrap_or(false))
}
pub fn egg_task_needs_placement(trade: &WorkflowTrade, account_id: &str) -> bool {
    if trade.status != "accepted" {
        return false;
    }
    if trade.demander_account_id == account_id {
        return trade.return_line.is_some() && trade.return_placed != Some(true);
    }
    trade.supplier_account_id == account_id
        && (trade.line.is_some() || trade.legacy == Some(true))
        && !trade.placed
}
pub fn egg_task_actionable(trade: &WorkflowTrade, account_id: &str) -> bool {
    if trade.status == "proposed" {
        let other =
            if trade.initiator_account_id.as_deref() == Some(trade.demander_account_id.as_str()) {
                &trade.supplier_account_id
            } else {
                &trade.demander_account_id
            };
        return other == account_id;
    }
    trade.status == "accepted"
        && (egg_task_needs_placement(trade, account_id)
            || (trade.supplier_account_id == account_id
                && trade.line.is_some()
                && trade.give_egg_id.is_none())
            || (trade.demander_account_id == account_id
                && trade.return_line.is_some()
                && trade.return_egg_id.is_none())
            || (trade.demander_account_id == account_id && egg_task_ready(trade)))
}
#[cfg(test)]
mod tests {
    use super::*;
    fn trade() -> WorkflowTrade {
        let mut t = WorkflowTrade::default();
        t.id = "t1".into();
        t.supplier_account_id = "s".into();
        t.demander_account_id = "d".into();
        t.initiator_account_id = Some("s".into());
        t.status = "proposed".into();
        t.trade_type = "spot".into();
        t
    }
    #[test]
    fn proposed_actionable_only_for_counterpart() {
        let t = trade();
        assert!(egg_task_actionable(&t, "d"));
        assert!(!egg_task_actionable(&t, "s"));
        assert!(!egg_task_actionable(&t, "x"));
        let mut r = t.clone();
        r.initiator_account_id = Some("d".into());
        assert!(egg_task_actionable(&r, "s"));
        assert!(!egg_task_actionable(&r, "d"));
    }
    #[test]
    fn accepted_spot_ready_and_actionable() {
        let mut t = trade();
        t.status = "accepted".into();
        assert!(egg_task_ready(&t));
        assert!(!egg_task_needs_placement(&t, "s"));
        assert!(egg_task_actionable(&t, "d"));
        assert!(!egg_task_actionable(&t, "s"));
        t.return_line = Some(Default::default());
        assert!(!egg_task_ready(&t));
        assert!(egg_task_needs_placement(&t, "d"));
        assert!(egg_task_actionable(&t, "d"));
        t.return_placed = Some(true);
        assert!(!egg_task_ready(&t));
        assert!(!egg_task_needs_placement(&t, "d"));
        assert!(egg_task_actionable(&t, "d"));
        assert!(!egg_task_actionable(&t, "s"));
        t.return_egg_id = Some("e".into());
        assert!(egg_task_ready(&t));
        assert!(egg_task_actionable(&t, "d"));
        assert!(!egg_task_actionable(&t, "s"));
    }
    #[test]
    fn custom_line_requires_placement_and_egg() {
        let mut t = trade();
        t.status = "accepted".into();
        t.line = Some(Default::default());
        assert!(!egg_task_ready(&t));
        assert!(egg_task_needs_placement(&t, "s"));
        assert!(egg_task_actionable(&t, "s"));
        assert!(!egg_task_actionable(&t, "d"));
        t.placed = true;
        assert!(egg_task_actionable(&t, "s"));
        t.give_egg_id = Some("e".into());
        assert!(egg_task_ready(&t));
        assert!(!egg_task_actionable(&t, "s"));
        assert!(egg_task_actionable(&t, "d"));
        t.return_line = Some(Default::default());
        assert!(!egg_task_ready(&t));
        assert!(!egg_task_actionable(&t, "s"));
        assert!(egg_task_actionable(&t, "d"));
    }
    #[test]
    fn done_or_cancelled_never_actionable() {
        let mut t = trade();
        t.status = "done".into();
        assert!(!egg_task_actionable(&t, "d"));
        t.status = "cancelled".into();
        assert!(!egg_task_actionable(&t, "d"));
    }
}
