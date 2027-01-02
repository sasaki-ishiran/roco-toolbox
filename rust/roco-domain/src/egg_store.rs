//! 蛋仓快照与批量挂出（移植自 `src/shared/eggStore.ts`）。
use crate::birth_log::{backfill_birth_taken_at, CapturedEggTime};
use crate::egg_labeling::{auto_label_eggs, GameAccountKeys};
use crate::egg_matching::{can_circulate_egg, is_demand_body, is_demand_voice};
use crate::egg_obtained_at::obtained_at_of;
use crate::egg_workflow::{EggWorkflowState, WorkflowEgg};
use serde::{Deserialize, Serialize};

pub const LIST_BODY_MEDALS: [&str; 4] = ["大块头", "小不点", "满体重", "零体重"];
pub const LIST_VOICE_MEDALS: [&str; 4] = ["+100", "-100", "婉转声", "粗嗓门"];

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BagSnapshotEgg {
    #[serde(default)]
    pub id: Option<String>,
    pub egg_game_id: i64,
    #[serde(default)]
    pub nature: Option<String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub voice: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub special_category: Option<String>,
    #[serde(default)]
    pub provenance: Option<String>,
    #[serde(default)]
    pub obtained_at: Option<String>,
    #[serde(default)]
    pub height_cm: Option<f64>,
    #[serde(default)]
    pub weight_grams: Option<f64>,
    #[serde(default)]
    pub item_conf_id: Option<f64>,
    #[serde(default)]
    pub account_name: Option<String>,
    #[serde(default)]
    pub incubating: Option<bool>,
    #[serde(default)]
    pub incubator_placed_at: Option<f64>,
    #[serde(default)]
    pub hatch_remaining_seconds: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BagSnapshot {
    #[serde(default)]
    pub game_account_key: String,
    #[serde(default)]
    pub captured_at: f64,
    #[serde(default)]
    pub complete: bool,
    #[serde(default)]
    pub unresolved_count: Option<f64>,
    #[serde(default)]
    pub eggs: Vec<BagSnapshotEgg>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BagSnapshotResult {
    pub state: EggWorkflowState,
    pub replaced: bool,
    pub stale: bool,
    pub count: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CaptureApplyResult {
    pub state: EggWorkflowState,
    pub replaced: bool,
    pub stale: bool,
    pub count: usize,
    pub backfilled: usize,
    pub auto_labeled: usize,
    pub pending: usize,
}

fn next_egg_of(
    raw: &BagSnapshotEgg,
    account_id: &str,
    game_account_key: &str,
    old: Option<&WorkflowEgg>,
) -> Option<WorkflowEgg> {
    let id = raw.id.as_deref().filter(|s| !s.is_empty())?;
    if raw.egg_game_id <= 0 {
        return None;
    }
    let manual = old.and_then(|e| e.base.label_source.as_deref()) == Some("manual");
    let nature = if manual {
        old.map(|e| e.base.nature.clone()).unwrap_or_default()
    } else {
        let raw_nature = raw
            .nature
            .as_deref()
            .map(|s| s.chars().take(32).collect::<String>())
            .unwrap_or_default();
        if !raw_nature.is_empty() {
            raw_nature
        } else {
            old.map(|e| e.base.nature.clone()).unwrap_or_default()
        }
    };
    let body = if manual {
        old.map(|e| e.base.body.clone())
            .unwrap_or_else(|| "unknown".into())
    } else if raw
        .body
        .as_deref()
        .is_some_and(|b| is_demand_body(b) && !b.is_empty())
    {
        raw.body.clone().unwrap_or_default()
    } else {
        old.map(|e| e.base.body.clone())
            .unwrap_or_else(|| "unknown".into())
    };
    let voice = if manual {
        old.map(|e| e.base.voice.clone())
            .unwrap_or_else(|| "unknown".into())
    } else if raw
        .voice
        .as_deref()
        .is_some_and(|v| is_demand_voice(v) && !v.is_empty())
    {
        raw.voice.clone().unwrap_or_default()
    } else {
        old.map(|e| e.base.voice.clone())
            .unwrap_or_else(|| "unknown".into())
    };
    let green_nest = old.and_then(|e| e.base.green_nest);
    let label_source = if manual {
        "manual"
    } else if old.and_then(|e| e.base.label_source.as_deref()) == Some("system") {
        "system"
    } else {
        "unknown"
    };
    let provenance = if old.is_some_and(|e| e.base.provenance == "self-bred") {
        "self-bred".to_string()
    } else if raw.provenance.as_deref() == Some("unknown") {
        old.map(|e| e.base.provenance.clone())
            .unwrap_or_else(|| "unknown".into())
    } else {
        raw.provenance
            .clone()
            .or_else(|| old.map(|e| e.base.provenance.clone()))
            .unwrap_or_else(|| "unknown".into())
    };
    let confidence = if manual {
        "manual"
    } else if label_source == "system" {
        "system"
    } else {
        "unknown"
    };
    let kind = raw
        .kind
        .clone()
        .or_else(|| old.and_then(|e| e.base.kind.clone()))
        .unwrap_or_else(|| "ordinary".into());
    let special_category = if raw
        .special_category
        .as_deref()
        .is_some_and(|s| !s.is_empty())
    {
        raw.special_category.clone()
    } else {
        old.and_then(|e| e.base.special_category.clone())
    };
    let status = old
        .map(|e| e.base.status.clone())
        .unwrap_or_else(|| "available".into());
    let old_is_home = old.is_some_and(|e| e.base.location.as_deref().unwrap_or("bag") == "home");

    let mut egg = WorkflowEgg::default();
    egg.base.id = id.to_string();
    egg.base.account_id = account_id.to_string();
    egg.base.egg_game_id = raw.egg_game_id;
    egg.base.nature = nature;
    egg.base.body = body;
    egg.base.voice = voice;
    egg.base.provenance = provenance;
    egg.base.confidence = confidence.into();
    egg.base.kind = Some(kind);
    egg.base.special_category = special_category;
    egg.base.status = status;
    egg.listed = false;
    egg.base.location = Some("bag".into());
    egg.base.label_source = Some(label_source.into());
    egg.base.green_nest = green_nest;
    egg.game_account_key = game_account_key.to_string();
    if let Some(old) = old {
        egg.account_name = old.account_name.clone();
        egg.base.parents = old.base.parents.clone();
        egg.chuanwo = old.chuanwo;
        egg.birth_record_id = old.birth_record_id.clone();
        if old.base.last_confirmed_at.is_some() && !old_is_home {
            egg.base.last_confirmed_at = old.base.last_confirmed_at;
        }
        if old.first_seen_at.is_some() && !old_is_home {
            egg.first_seen_at = old.first_seen_at;
        }
        if old.left_home_at.is_some() && !old_is_home {
            egg.left_home_at = old.left_home_at;
        }
        egg.captured_egg_id = old.captured_egg_id.clone();
        if old.listing_opt_out == Some(true) {
            egg.listing_opt_out = Some(true);
        }
    }
    if let Some(name) = raw.account_name.as_deref().filter(|s| !s.is_empty()) {
        egg.account_name = Some(name.chars().take(64).collect());
    }
    if let Some(at) = obtained_at_of(raw.obtained_at.as_deref()) {
        egg.obtained_at = Some(at);
    }
    if let Some(v) = raw.height_cm.filter(|v| v.is_finite()) {
        egg.base.height_cm = Some(v);
    }
    if let Some(v) = raw.weight_grams.filter(|v| v.is_finite()) {
        egg.base.weight_grams = Some(v);
    }
    if let Some(v) = raw.item_conf_id.filter(|v| v.is_finite()) {
        egg.base.item_conf_id = Some(v);
    }
    if raw.incubating == Some(true) {
        egg.base.incubating = Some(true);
    }
    if let Some(v) = raw.incubator_placed_at.filter(|v| v.is_finite()) {
        egg.incubator_placed_at = Some(v);
    }
    if let Some(v) = raw.hatch_remaining_seconds.filter(|v| v.is_finite()) {
        egg.hatch_remaining_seconds = Some(v);
    }
    if old.is_some_and(|e| e.listed) && can_circulate_egg(&egg.base) {
        egg.listed = true;
    }
    Some(egg)
}

/// 采集成功就整体替换；快照无效就保留上一次并打「数据可能过期」。
pub fn apply_bag_snapshot(
    state: &EggWorkflowState,
    account_id: &str,
    snapshot: &BagSnapshot,
) -> BagSnapshotResult {
    let game_account_key = snapshot.game_account_key.as_str();
    let captured_at = if snapshot.captured_at.is_finite() {
        snapshot.captured_at
    } else {
        0.0
    };
    let complete = snapshot.complete && (snapshot.unresolved_count.unwrap_or(0.0) == 0.0);
    if game_account_key.is_empty() || !complete {
        let mut next = state.clone();
        next.bag_snapshot_stale =
            Some(serde_json::json!({"at": captured_at, "reason": "incomplete"}));
        return BagSnapshotResult {
            state: next,
            replaced: false,
            stale: true,
            count: 0,
        };
    }
    let old: Vec<WorkflowEgg> = state
        .eggs
        .iter()
        .filter(|e| e.base.account_id == account_id && e.game_account_key == game_account_key)
        .cloned()
        .collect();
    let mut seen: Vec<String> = Vec::new();
    let mut replaced: Vec<WorkflowEgg> = Vec::new();
    for raw in &snapshot.eggs {
        if let Some(id) = &raw.id {
            if seen.contains(id) {
                continue;
            }
        }
        let previous = raw
            .id
            .as_ref()
            .and_then(|id| old.iter().find(|e| &e.base.id == id));
        if let Some(egg) = next_egg_of(raw, account_id, game_account_key, previous) {
            seen.push(egg.base.id.clone());
            replaced.push(egg);
        }
    }
    let mut clean = state.clone();
    clean.bag_snapshot_stale = None;
    let mut eggs: Vec<WorkflowEgg> = state
        .eggs
        .iter()
        .filter(|e| !(e.base.account_id == account_id && e.game_account_key == game_account_key))
        .cloned()
        .collect();
    let count = replaced.len();
    eggs.extend(replaced);
    clean.eggs = eggs;
    BagSnapshotResult {
        state: clean,
        replaced: true,
        stale: false,
        count,
    }
}

/// 采集一次走完：整体替换蛋仓 → 回填取蛋时间 → 自动标注。
pub fn apply_capture_snapshot(
    state: &EggWorkflowState,
    account_id: &str,
    snapshot: &BagSnapshot,
) -> CaptureApplyResult {
    let applied = apply_bag_snapshot(state, account_id, snapshot);
    if !applied.replaced {
        return CaptureApplyResult {
            state: applied.state,
            replaced: false,
            stale: applied.stale,
            count: applied.count,
            backfilled: 0,
            auto_labeled: 0,
            pending: 0,
        };
    }
    let captured: Vec<CapturedEggTime> = snapshot
        .eggs
        .iter()
        .filter_map(|egg| {
            let id = egg.id.as_deref().filter(|s| !s.is_empty())?;
            if egg.egg_game_id <= 0 {
                return None;
            }
            Some(CapturedEggTime {
                id: id.to_string(),
                egg_game_id: egg.egg_game_id,
                obtained_at: obtained_at_of(egg.obtained_at.as_deref()),
            })
        })
        .collect();
    let (state_after, filled) = backfill_birth_taken_at(
        &applied.state,
        account_id,
        &snapshot.game_account_key,
        &captured,
    );
    let auto = auto_label_eggs(&state_after, account_id, &snapshot.game_account_key);
    CaptureApplyResult {
        state: auto.state,
        replaced: true,
        stale: false,
        count: applied.count,
        backfilled: filled,
        auto_labeled: auto.labeled,
        pending: auto.pending,
    }
}

/// 上架资格：非串窝 + 双奖牌 + 已标注；返回原因便于界面提示。
pub fn list_blocked_reason(egg: &WorkflowEgg) -> Option<&'static str> {
    if egg.base.incubating == Some(true) {
        return Some("unavailable");
    }
    if egg.chuanwo == Some(true) {
        return Some("chuanwo");
    }
    if egg.base.label_source.as_deref() != Some("manual")
        && egg.base.label_source.as_deref() != Some("system")
    {
        return Some("unlabeled");
    }
    if !LIST_BODY_MEDALS.contains(&egg.base.body.as_str())
        || !LIST_VOICE_MEDALS.contains(&egg.base.voice.as_str())
    {
        return Some("medal");
    }
    if !can_circulate_egg(&egg.base) || egg.base.location.as_deref().unwrap_or("bag") != "bag" {
        return Some("unavailable");
    }
    None
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BatchListSkipped {
    pub chuanwo: usize,
    pub unlabeled: usize,
    pub medal: usize,
    pub unavailable: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BatchListResult {
    pub state: EggWorkflowState,
    pub listed: Vec<String>,
    pub skipped: BatchListSkipped,
}

fn matches_keys(key: &str, keys: &GameAccountKeys) -> bool {
    match keys {
        GameAccountKeys::Single(s) => s.is_empty() || key == s,
        GameAccountKeys::Multiple(v) => v.iter().any(|k| k == key),
    }
}

/// 批量挂出：把选中角色下满足资格的蛋一次挂出。
pub fn batch_list_eggs(
    state: &EggWorkflowState,
    account_id: &str,
    keys: &GameAccountKeys,
) -> BatchListResult {
    let mut listed: Vec<String> = Vec::new();
    let mut skipped = BatchListSkipped::default();
    let mut changed = false;
    let mut eggs: Vec<WorkflowEgg> = Vec::with_capacity(state.eggs.len());
    for egg in &state.eggs {
        if egg.base.account_id != account_id || !matches_keys(&egg.game_account_key, keys) {
            eggs.push(egg.clone());
            continue;
        }
        if let Some(reason) = list_blocked_reason(egg) {
            match reason {
                "chuanwo" => skipped.chuanwo += 1,
                "unlabeled" => skipped.unlabeled += 1,
                "medal" => skipped.medal += 1,
                _ => skipped.unavailable += 1,
            }
            eggs.push(egg.clone());
            continue;
        }
        if egg.listed {
            eggs.push(egg.clone());
            continue;
        }
        changed = true;
        listed.push(egg.base.id.clone());
        let mut next = egg.clone();
        next.listed = true;
        next.listing_opt_out = None;
        eggs.push(next);
    }
    let mut next_state = state.clone();
    if changed {
        next_state.eggs = eggs;
    }
    BatchListResult {
        state: next_state,
        listed,
        skipped,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bag_egg(id: &str, game: i64) -> BagSnapshotEgg {
        BagSnapshotEgg {
            id: Some(id.into()),
            egg_game_id: game,
            nature: Some("开朗".into()),
            body: Some("大块头".into()),
            voice: Some("+100".into()),
            ..Default::default()
        }
    }

    fn snapshot(eggs: Vec<BagSnapshotEgg>) -> BagSnapshot {
        BagSnapshot {
            game_account_key: "uid:1".into(),
            captured_at: 1000.0,
            complete: true,
            unresolved_count: None,
            eggs,
        }
    }

    #[test]
    fn bag_snapshot_replace_incomplete_and_manual_preserve() {
        let mut state = EggWorkflowState::default();
        state.eggs = vec![{
            let mut e = WorkflowEgg::default();
            e.base.id = "e1".into();
            e.base.account_id = "acc".into();
            e.game_account_key = "uid:1".into();
            e.base.nature = "固执".into();
            e.base.body = "大块头".into();
            e.base.voice = "+100".into();
            e.base.label_source = Some("manual".into());
            e.base.location = Some("bag".into());
            e.base.status = "available".into();
            e.listed = true;
            e
        }];
        let mut raw = bag_egg("e1", 1);
        raw.nature = Some("热情".into());
        raw.body = Some("未知".into());
        raw.obtained_at = Some("2026-12-06T08:00:00.000Z".into());
        raw.height_cm = Some(45.0);
        let out = apply_bag_snapshot(&state, "acc", &snapshot(vec![raw, bag_egg("e2", 2)]));
        assert!(out.replaced && !out.stale);
        assert_eq!(out.count, 2);
        let e1 = out.state.eggs.iter().find(|e| e.base.id == "e1").unwrap();
        assert_eq!(e1.base.nature, "固执");
        assert_eq!(e1.base.label_source.as_deref(), Some("manual"));
        assert!(e1.listed);
        assert_eq!(e1.base.height_cm, Some(45.0));
        assert!(e1.obtained_at.is_some());
        let bad = apply_bag_snapshot(
            &state,
            "acc",
            &BagSnapshot {
                complete: false,
                ..snapshot(vec![])
            },
        );
        assert!(!bad.replaced && bad.stale);
        assert!(bad.state.bag_snapshot_stale.is_some());
        assert_eq!(bad.state.eggs.len(), 1);
    }

    #[test]
    fn capture_backfills_and_auto_labels() {
        let mut state = EggWorkflowState::default();
        state.birth_log = Some(vec![crate::birth_log::BirthRecord {
            id: "r1".into(),
            account_id: "acc".into(),
            game_account_key: "uid:1".into(),
            egg_game_id: 1,
            first_seen_at: 100.0,
            last_confirmed_at: 100.0,
            taken_at: Some(200.0),
            taken_at_approx: Some(true),
            parents: crate::egg_workflow::EggParentsInfo {
                mother: Some(crate::egg_workflow::EggParentInfo {
                    id: "m".into(),
                    nature: "开朗".into(),
                    body: "大块头".into(),
                    voice: "+100".into(),
                    voice_db: Some(100.0),
                    ..Default::default()
                }),
                fathers: Some(vec![crate::egg_workflow::EggParentInfo {
                    id: "f".into(),
                    nature: "开朗".into(),
                    body: "大块头".into(),
                    voice: "婉转声".into(),
                    voice_db: Some(96.0),
                    ..Default::default()
                }]),
                ..Default::default()
            },
            ..Default::default()
        }]);
        let mut raw = bag_egg("e1", 1);
        raw.body = Some("unknown".into());
        raw.voice = Some("unknown".into());
        raw.obtained_at = Some("2026-12-06T08:00:00.000Z".into());
        let out = apply_capture_snapshot(&state, "acc", &snapshot(vec![raw]));
        assert_eq!(out.backfilled, 1);
        assert_eq!(out.auto_labeled, 1);
        let egg = &out.state.eggs[0];
        assert_eq!(egg.base.body, "大块头");
        assert_eq!(egg.base.voice, "婉转声");
        assert_eq!(egg.base.label_source.as_deref(), Some("system"));
        let log = out.state.birth_log.as_ref().unwrap();
        assert!(log[0].taken_at.is_some());
        assert_eq!(log[0].matched_egg_id.as_deref(), Some("e1"));
    }

    #[test]
    fn list_blocked_reasons_and_batch_list() {
        let base = || {
            let mut e = WorkflowEgg::default();
            e.base.id = "ok".into();
            e.base.account_id = "acc".into();
            e.game_account_key = "uid:1".into();
            e.base.nature = "开朗".into();
            e.base.body = "大块头".into();
            e.base.voice = "+100".into();
            e.base.label_source = Some("manual".into());
            e.base.location = Some("bag".into());
            e.base.status = "available".into();
            e.base.provenance = "self-bred".into();
            e
        };
        let ok = base();
        assert_eq!(list_blocked_reason(&ok), None);
        let mut chuan = base();
        chuan.chuanwo = Some(true);
        assert_eq!(list_blocked_reason(&chuan), Some("chuanwo"));
        let mut unl = base();
        unl.base.label_source = Some("unknown".into());
        assert_eq!(list_blocked_reason(&unl), Some("unlabeled"));
        let mut med = base();
        med.base.body = "unknown".into();
        assert_eq!(list_blocked_reason(&med), Some("medal"));
        let mut inc = base();
        inc.base.incubating = Some(true);
        assert_eq!(list_blocked_reason(&inc), Some("unavailable"));
        let mut state = EggWorkflowState::default();
        let mut already = base();
        already.base.id = "already".into();
        already.listed = true;
        let mut optout = base();
        optout.base.id = "ok2".into();
        optout.listing_opt_out = Some(true);
        state.eggs = vec![ok, already, optout, unl, med, chuan, inc];
        let out = batch_list_eggs(&state, "acc", &GameAccountKeys::Single("uid:1".into()));
        assert_eq!(out.listed, vec!["ok".to_string(), "ok2".to_string()]);
        assert_eq!(out.skipped.unlabeled, 1);
        assert_eq!(out.skipped.medal, 1);
        assert_eq!(out.skipped.chuanwo, 1);
        assert_eq!(out.skipped.unavailable, 1);
        let ok_after = out.state.eggs.iter().find(|e| e.base.id == "ok").unwrap();
        assert!(ok_after.listed);
        let ok2 = out.state.eggs.iter().find(|e| e.base.id == "ok2").unwrap();
        assert!(ok2.listed && ok2.listing_opt_out.is_none());
    }
}
