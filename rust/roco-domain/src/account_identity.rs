//! 账号身份的展示/计算口径（移植自 `src/domain/parseBackup.ts` 的 `accountKeyOf`）。
//!
//! 注意与 `demand_criteria::account_key_of_snapshot` 区分：那边是“快照自带 accountKey 优先，
//! 缺省回退 uid:{gameId}”；这里的 `account_key_of` 是**不信任快照字段、按 gameId 现算**的
//! 备份身份口径（gameId > 0 → `uid:{gameId}`，否则 `name:{accountName}`）。

use crate::demand_criteria::AccountSnapshot;

/// 按账号名与游戏 ID 现算账号键（与 TS `accountKeyOf` 等价）。
pub fn account_key_of(account_name: &str, game_id: i64) -> String {
    if game_id > 0 {
        format!("uid:{game_id}")
    } else {
        format!("name:{account_name}")
    }
}

/// 快照的账号键：显式 `accountKey` 优先，否则按 `accountKeyOf` 现算。
pub fn backup_account_key_of_snapshot(snapshot: &AccountSnapshot) -> String {
    snapshot
        .account_key
        .clone()
        .unwrap_or_else(|| account_key_of(&snapshot.account_name, snapshot.game_id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uid_takes_priority_over_name_for_positive_game_id() {
        assert_eq!(account_key_of("小布", 1001), "uid:1001");
        assert_eq!(account_key_of("小布", 0), "name:小布");
        assert_eq!(account_key_of("小布", -5), "name:小布");
    }

    #[test]
    fn snapshot_uses_explicit_key_first() {
        let mut snapshot = AccountSnapshot {
            account_name: "小布".into(),
            game_id: 1001,
            ..Default::default()
        };
        assert_eq!(backup_account_key_of_snapshot(&snapshot), "uid:1001");
        snapshot.account_key = Some("custom".into());
        assert_eq!(backup_account_key_of_snapshot(&snapshot), "custom");
    }
}
