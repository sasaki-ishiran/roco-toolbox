//! 存量蛋仓一次性迁移（移植自 `src/shared/eggStoreMigration.ts`）。
use crate::birth_log::BirthRecord;
use crate::egg_workflow::{EggParentsInfo, EggWorkflowState, WorkflowEgg};
use serde_json::{json, Value};
use std::collections::HashSet;

#[derive(Debug, Clone, PartialEq)]
pub struct EggStoreMigrationReport {
    pub state: EggWorkflowState,
    pub kept: usize,
    pub moved_to_log: usize,
    pub dropped: usize,
    pub listed_cleared: usize,
}

/// 家园蛋行 id 是 `[游戏账号, 'home', actorId]`（或带出现时间的 4 项）；解出 actorId。
fn home_actor_id_of(id: &str) -> Option<String> {
    let value: Value = serde_json::from_str(id).ok()?;
    let arr = value.as_array()?;
    if arr.len() < 3 || arr[1].as_str() != Some("home") {
        return None;
    }
    match arr[2].as_str() {
        Some(s) if !s.is_empty() => Some(s.to_string()),
        _ => None,
    }
}

pub fn migrate_egg_store(state: &EggWorkflowState) -> EggStoreMigrationReport {
    let mut birth_log: Vec<BirthRecord> = state.birth_log.clone().unwrap_or_default();
    let mut known: HashSet<String> = birth_log.iter().map(|record| record.id.clone()).collect();
    let mut kept_eggs: Vec<WorkflowEgg> = Vec::new();
    let mut kept = 0usize;
    let mut moved_to_log = 0usize;
    let mut dropped = 0usize;
    let mut listed_cleared = 0usize;

    for egg in &state.eggs {
        if egg.claim_pending == Some(true) {
            dropped += 1;
            continue;
        }
        if egg.base.location.as_deref().unwrap_or("bag") == "home" {
            moved_to_log += 1;
            let actor_id = home_actor_id_of(&egg.base.id);
            let first_seen_at = egg
                .first_seen_at
                .or(egg.base.last_confirmed_at)
                .unwrap_or(0.0);
            let id = format!(
                "birth:migrate:{}",
                serde_json::to_string(&json!([
                    egg.base.account_id,
                    egg.game_account_key,
                    egg.base.id
                ]))
                .unwrap_or_default()
            );
            if !known.contains(&id) {
                known.insert(id.clone());
                let parents = egg
                    .base
                    .parents
                    .clone()
                    .and_then(|value| serde_json::from_value::<EggParentsInfo>(value).ok())
                    .unwrap_or_default();
                let last_confirmed_at = egg.base.last_confirmed_at.unwrap_or(first_seen_at);
                let green_nest = if egg.base.green_nest == Some(true) {
                    Some(true)
                } else {
                    None
                };
                let (taken_at, taken_at_source, taken_at_approx) = match egg.left_home_at {
                    Some(left) => (Some(left), Some("patrol".to_string()), Some(true)),
                    None => (None, None, None),
                };
                birth_log.push(BirthRecord {
                    id,
                    account_id: egg.base.account_id.clone(),
                    game_account_key: egg.game_account_key.clone(),
                    egg_game_id: egg.base.egg_game_id,
                    actor_id: actor_id.clone(),
                    nest_key: actor_id.unwrap_or_else(|| egg.base.id.clone()),
                    parents,
                    green_nest,
                    first_seen_at,
                    last_confirmed_at,
                    taken_at,
                    taken_at_source,
                    taken_at_approx,
                    matched_egg_id: None,
                });
            }
            continue;
        }

        kept += 1;
        if egg.listed {
            listed_cleared += 1;
        }
        let mut next = egg.clone();
        next.listed = false;
        next.base.location = Some("bag".to_string());
        next.first_seen_at = None;
        next.base.last_confirmed_at = None;
        next.left_home_at = None;
        next.claim_pending = None;
        next.claim_arrived_at = None;
        next.claim_backup = None;
        next.missing_from_capture = None;
        kept_eggs.push(next);
    }

    let mut next_state = state.clone();
    next_state.eggs = kept_eggs;
    next_state.birth_log = Some(birth_log);
    EggStoreMigrationReport {
        state: next_state,
        kept,
        moved_to_log,
        dropped,
        listed_cleared,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::egg_workflow::ClaimBackup;

    fn egg(id: &str, account_id: &str, key: &str, game_id: i64) -> WorkflowEgg {
        let mut egg = WorkflowEgg::default();
        egg.base.id = id.to_string();
        egg.base.account_id = account_id.to_string();
        egg.base.egg_game_id = game_id;
        egg.game_account_key = key.to_string();
        egg
    }

    #[test]
    fn home_actor_id_rules() {
        assert_eq!(
            home_actor_id_of(r#"["u","home","a1"]"#),
            Some("a1".to_string())
        );
        assert_eq!(
            home_actor_id_of(r#"["u","home","a1",123]"#),
            Some("a1".to_string())
        );
        assert_eq!(home_actor_id_of(r#"["u","home",""]"#), None);
        assert_eq!(home_actor_id_of(r#"["u","home",42]"#), None);
        assert_eq!(home_actor_id_of(r#"["u","bag","a1"]"#), None);
        assert_eq!(home_actor_id_of("not json"), None);
    }

    #[test]
    fn classifies_eggs_into_kept_moved_and_dropped() {
        let mut state = EggWorkflowState::default();
        let mut bag_listed = egg(r#"["u","bag","e1"]"#, "acc1", "uid:1", 101);
        bag_listed.listed = true;
        bag_listed.base.location = Some("bag".to_string());
        bag_listed.first_seen_at = Some(1000.0);
        bag_listed.base.last_confirmed_at = Some(1100.0);
        bag_listed.left_home_at = Some(1200.0);
        bag_listed.missing_from_capture = Some(true);
        bag_listed.claim_pending = Some(false);
        bag_listed.claim_arrived_at = Some(10.0);
        bag_listed.claim_backup = Some(ClaimBackup {
            nature: "开朗".into(),
            body: "大婉".into(),
            voice: "96".into(),
        });

        let mut bag_plain = egg(r#"["u","bag","e2"]"#, "acc1", "uid:1", 102);
        bag_plain.listed = false;

        let mut home = egg(r#"["u","home","a1",123]"#, "acc1", "uid:1", 201);
        home.base.location = Some("home".to_string());
        home.base.green_nest = Some(true);
        home.base.last_confirmed_at = Some(2000.0);
        home.base.parents = Some(
            json!({"mother": {"id": "m1", "gameId": 1}, "fathers": [{"id": "f1", "gameId": 2}]}),
        );

        let mut home_taken = egg(r#"["u","home",""]"#, "acc2", "uid:2", 202);
        home_taken.base.location = Some("home".to_string());
        home_taken.first_seen_at = Some(3000.0);
        home_taken.left_home_at = Some(3500.0);

        let mut claimed = egg(r#"["u","home","a3"]"#, "acc1", "uid:1", 203);
        claimed.base.location = Some("home".to_string());
        claimed.claim_pending = Some(true);

        state.eggs = vec![
            bag_listed.clone(),
            bag_plain,
            home.clone(),
            home_taken.clone(),
            claimed,
        ];

        let report = migrate_egg_store(&state);
        assert_eq!(report.kept, 2);
        assert_eq!(report.moved_to_log, 2);
        assert_eq!(report.dropped, 1);
        assert_eq!(report.listed_cleared, 1);
        assert_eq!(report.state.eggs.len(), 2);
        let first = &report.state.eggs[0];
        assert!(!first.listed);
        assert_eq!(first.base.location.as_deref(), Some("bag"));
        assert_eq!(first.first_seen_at, None);
        assert_eq!(first.base.last_confirmed_at, None);
        assert_eq!(first.left_home_at, None);
        assert_eq!(first.claim_pending, None);
        assert_eq!(first.claim_arrived_at, None);
        assert_eq!(first.claim_backup, None);
        assert_eq!(first.missing_from_capture, None);
        assert_eq!(report.state.eggs[1].base.id, r#"["u","bag","e2"]"#);

        let log = report.state.birth_log.clone().unwrap();
        assert_eq!(log.len(), 2);
        let expected_id =
            "birth:migrate:[\"acc1\",\"uid:1\",\"[\\\"u\\\",\\\"home\\\",\\\"a1\\\",123]\"]";
        let _ = expected_id;
        let expected = format!(
            "birth:migrate:{}",
            json!(["acc1", "uid:1", home.base.id]).to_string()
        );
        assert_eq!(log[0].id, expected);
        assert_eq!(log[0].account_id, "acc1");
        assert_eq!(log[0].game_account_key, "uid:1");
        assert_eq!(log[0].egg_game_id, 201);
        assert_eq!(log[0].actor_id.as_deref(), Some("a1"));
        assert_eq!(log[0].nest_key, "a1");
        assert_eq!(log[0].green_nest, Some(true));
        assert_eq!(log[0].first_seen_at, 2000.0);
        assert_eq!(log[0].last_confirmed_at, 2000.0);
        assert_eq!(log[0].taken_at, None);
        assert_eq!(
            log[0].parents.mother.as_ref().map(|p| p.id.as_str()),
            Some("m1")
        );
        assert_eq!(log[1].actor_id, None);
        assert_eq!(log[1].nest_key, r#"["u","home",""]"#);
        assert_eq!(log[1].first_seen_at, 3000.0);
        assert_eq!(log[1].taken_at, Some(3500.0));
        assert_eq!(log[1].taken_at_source.as_deref(), Some("patrol"));
        assert_eq!(log[1].taken_at_approx, Some(true));
        assert_eq!(log[1].green_nest, None);
    }

    #[test]
    fn dedups_against_existing_birth_log() {
        let mut state = EggWorkflowState::default();
        let home = {
            let mut e = egg(r#"["u","home","a1"]"#, "acc1", "uid:1", 201);
            e.base.location = Some("home".to_string());
            e.base.last_confirmed_at = Some(2000.0);
            e
        };
        let id = format!(
            "birth:migrate:{}",
            json!(["acc1", "uid:1", home.base.id]).to_string()
        );
        let mut existing = BirthRecord::default();
        existing.id = id;
        state.birth_log = Some(vec![existing]);
        state.eggs = vec![home.clone()];
        let report = migrate_egg_store(&state);
        assert_eq!(report.moved_to_log, 1);
        assert_eq!(report.state.birth_log.as_ref().unwrap().len(), 1);
        assert_eq!(report.state.eggs.len(), 0);
    }
}
