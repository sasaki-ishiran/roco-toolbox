//! 蛋仓工作流状态与纯规则（移植自 `src/shared/eggWorkflow.ts` 的阶段一：类型 + 自动挂出 + 亲本/产线辅助）。
//! 注意：`applyEggAction` 的全部分支（stock-sync / publish / propose / accept / finalize / gift 等）尚未移植，仍由 TS 提供。
use crate::egg_gift::EggGift;
use crate::egg_matching::{can_circulate_egg, EggDemand, EggRecord};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EggParentInfo {
    pub id: String,
    pub game_id: f64,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub nature: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub voice: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voice_db: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height_percent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weight_percent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub individual_bonuses: Option<Vec<Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nest_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub academy: Option<bool>,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EggParentsInfo {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mother: Option<EggParentInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fathers: Option<Vec<EggParentInfo>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmed: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stale: Option<bool>,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimBackup {
    pub nature: String,
    pub body: String,
    pub voice: String,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowEgg {
    #[serde(flatten)]
    pub base: EggRecord,
    #[serde(default)]
    pub game_account_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_name: Option<String>,
    #[serde(default)]
    pub listed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub obtained_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_seen_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left_home_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub captured_egg_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub listing_opt_out: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_list_eligible: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub missing_from_capture: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claim_pending: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claim_arrived_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claim_backup: Option<ClaimBackup>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chuanwo: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub birth_record_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub incubator_placed_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hatch_remaining_seconds: Option<f64>,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EggLineParent {
    pub id: String,
    pub game_id: f64,
    pub name: String,
    pub nature: String,
    pub body: String,
    pub voice: String,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EggLine {
    pub egg_game_id: i64,
    pub nature: String,
    pub body: String,
    pub voice: String,
    pub game_account_key: String,
    pub mother_id: String,
    pub father_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub green_parent_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nature_chance: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parents: Option<Vec<EggLineParent>>,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishedEggLine {
    #[serde(flatten)]
    pub line: EggLine,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub account_id: String,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowTrade {
    pub id: String,
    pub group_id: String,
    pub demand_id: String,
    pub supplier_account_id: String,
    pub demander_account_id: String,
    pub give: EggRecord,
    #[serde(default)]
    pub receive: Option<EggRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<EggLine>,
    #[serde(rename = "type", default)]
    pub trade_type: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub placed: bool,
    #[serde(default)]
    pub created_at: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reminder_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reminder_by: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub legacy: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initiator_account_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub return_demand_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub return_line: Option<EggLine>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub return_placed: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_offer_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub return_line_offer_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub give_egg_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub return_egg_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub give_confirmed_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub return_confirmed_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chance_granted: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chance_granted_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chance_suppressed: Option<String>,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EggWorkflowState {
    #[serde(default)]
    pub demands: Vec<EggDemand>,
    #[serde(default)]
    pub eggs: Vec<WorkflowEgg>,
    #[serde(default)]
    pub trades: Vec<WorkflowTrade>,
    #[serde(default)]
    pub watermarks: HashMap<String, f64>,
    #[serde(default)]
    pub orders: HashMap<String, Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lines: Option<Vec<PublishedEggLine>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub legacy_history: Option<Vec<Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub patrol: Option<Vec<Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reminders: Option<Vec<Value>>,
    #[serde(default)]
    pub gifts: Vec<EggGift>,
    #[serde(default)]
    pub chances: HashMap<String, crate::egg_gift::EggChance>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub birth_log: Option<Vec<crate::birth_log::BirthRecord>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bag_snapshot_stale: Option<Value>,
}
pub fn empty_egg_workflow() -> EggWorkflowState {
    EggWorkflowState::default()
}

/// 父母里住在学院小窝（绿窝）的那只。
pub fn academy_parents_of(parents: Option<&EggParentsInfo>) -> Vec<EggParentInfo> {
    let Some(p) = parents else {
        return vec![];
    };
    let mut out = Vec::new();
    if let Some(m) = &p.mother {
        if m.academy == Some(true) {
            out.push(m.clone());
        }
    }
    if let Some(fs) = &p.fathers {
        for f in fs {
            if f.academy == Some(true) {
                out.push(f.clone());
            }
        }
    }
    out
}
/// 从 JSON（`WorkflowEgg.base.parents`）判断是否有学院小窝亲本。
pub fn has_academy_parent_value(parents: Option<&Value>) -> bool {
    let Some(Value::Object(obj)) = parents else {
        return false;
    };
    let check = |v: &Value| {
        v.as_object()
            .and_then(|o| o.get("academy"))
            .and_then(|a| a.as_bool())
            == Some(true)
    };
    if let Some(m) = obj.get("mother") {
        if check(m) {
            return true;
        }
    }
    if let Some(Value::Array(fs)) = obj.get("fathers") {
        if fs.iter().any(check) {
            return true;
        }
    }
    false
}
pub fn has_academy_parent(parents: Option<&EggParentsInfo>) -> bool {
    !academy_parents_of(parents).is_empty()
}

fn has_measure(v: Option<f64>) -> bool {
    matches!(v, Some(x) if x.is_finite())
}
fn has_voice(egg: &WorkflowEgg) -> bool {
    !egg.base.voice.is_empty() && egg.base.voice != "unknown"
}
fn has_nature(egg: &WorkflowEgg) -> bool {
    !egg.base.nature.trim().is_empty()
}

/// 自动挂出：蛋在背包且五项齐全（获得时间/蛋重/蛋高/声音/性格）；只置 true，尊重 listingOptOut 与 autoListEligible。
pub fn auto_list_stock(
    state: &EggWorkflowState,
    account_id: &str,
    game_account_key: &str,
) -> EggWorkflowState {
    let mut changed = false;
    let eggs: Vec<WorkflowEgg> = state
        .eggs
        .iter()
        .map(|egg| {
            if egg.base.account_id != account_id || egg.game_account_key != game_account_key {
                return egg.clone();
            }
            if egg.listed
                || egg.listing_opt_out == Some(true)
                || egg.missing_from_capture == Some(true)
            {
                return egg.clone();
            }
            if egg.auto_list_eligible != Some(true) {
                return egg.clone();
            }
            let location = egg.base.location.clone().unwrap_or_else(|| "bag".into());
            if location != "bag" {
                return egg.clone();
            }
            if egg.obtained_at.is_none()
                || !has_measure(egg.base.weight_grams)
                || !has_measure(egg.base.height_cm)
                || !has_voice(egg)
                || !has_nature(egg)
            {
                return egg.clone();
            }
            if !can_circulate_egg(&egg.base) {
                return egg.clone();
            }
            changed = true;
            let mut next = egg.clone();
            next.listed = true;
            next
        })
        .collect();
    if changed {
        let mut s = state.clone();
        s.eggs = eggs;
        s
    } else {
        state.clone()
    }
}
/// 交易涉及的两条产线报价（`side` 为 "give" / "return"）。
pub fn trade_lines(trade: &WorkflowTrade) -> Vec<(String, EggLine, &'static str)> {
    let mut out = Vec::new();
    if let Some(line) = &trade.line {
        out.push((trade.supplier_account_id.clone(), line.clone(), "give"));
    }
    if let Some(line) = &trade.return_line {
        out.push((trade.demander_account_id.clone(), line.clone(), "return"));
    }
    out
}
#[cfg(test)]
mod tests {
    use super::*;
    fn egg(id: &str, eligible: bool) -> WorkflowEgg {
        let mut e = WorkflowEgg::default();
        e.base.id = id.into();
        e.base.account_id = "a".into();
        e.base.egg_game_id = 1;
        e.base.nature = "大胆".into();
        e.base.body = "大块头".into();
        e.base.voice = "+100".into();
        e.base.status = "available".into();
        e.base.location = Some("bag".into());
        e.game_account_key = "k".into();
        e.obtained_at = Some("2026-12-01".into());
        e.base.weight_grams = Some(10.0);
        e.base.height_cm = Some(1.0);
        e.auto_list_eligible = Some(eligible);
        e
    }
    #[test]
    fn auto_list_only_eligible_complete_bag() {
        let mut s = EggWorkflowState::default();
        let mut home = egg("h", true);
        home.base.location = Some("home".into());
        let mut opted = egg("o", true);
        opted.listing_opt_out = Some(true);
        let mut legacy = egg("l", false);
        let mut shiny = egg("s", true);
        shiny.base.kind = Some("shiny".into());
        let mut missing = egg("m", true);
        missing.missing_from_capture = Some(true);
        s.eggs = vec![egg("ok", true), home, opted, legacy, shiny, missing];
        let out = auto_list_stock(&s, "a", "k");
        let listed: Vec<&str> = out
            .eggs
            .iter()
            .filter(|e| e.listed)
            .map(|e| e.base.id.as_str())
            .collect();
        assert_eq!(listed, vec!["ok"]);
        let mut none = egg("n", true);
        none.base.height_cm = None;
        let mut s2 = s.clone();
        s2.eggs.push(none);
        assert_eq!(auto_list_stock(&s2, "z", "k"), s2);
    }
    #[test]
    fn academy_parent_helpers() {
        let p = EggParentsInfo {
            mother: Some(EggParentInfo {
                id: "m".into(),
                academy: Some(true),
                ..Default::default()
            }),
            fathers: Some(vec![EggParentInfo {
                id: "f".into(),
                ..Default::default()
            }]),
            confirmed: None,
            stale: None,
        };
        assert!(has_academy_parent(Some(&p)));
        assert_eq!(academy_parents_of(Some(&p)).len(), 1);
        assert!(!has_academy_parent(None));
        let v: Value =
            serde_json::from_str(r#"{"mother":{"id":"m","academy":true},"fathers":[]}"#).unwrap();
        assert!(has_academy_parent_value(Some(&v)));
        assert!(!has_academy_parent_value(Some(
            &serde_json::json!({"mother":{"academy":false}})
        )));
    }
}
