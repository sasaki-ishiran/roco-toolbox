//! 旧换蛋需求/计划/收货记录 → 新状态迁移（移植自 `src/shared/eggMigration.ts`）。
use crate::egg_matching::{
    create_demand, is_demand_body, is_demand_voice, DemandInput, EggDemand, EggRecord,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub fn js_str(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}
fn opt_str(s: &Option<String>) -> String {
    match s {
        Some(v) => js_str(v),
        None => "null".into(),
    }
}
fn opt_bool_num(v: bool) -> &'static str {
    if v {
        "true"
    } else {
        "false"
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LegacyDemandRow {
    pub group_id: String,
    pub demander_account_id: String,
    pub egg_game_id: f64,
    pub nature: String,
    pub gender: String,
    pub body: String,
    pub voice: String,
    pub status: String,
    pub claimer_account_id: Option<String>,
    pub placed_at: Option<f64>,
    pub created_at: f64,
    pub require_green_nest: Option<i64>,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LegacyPlanRow {
    pub id: String,
    pub group_id: String,
    pub member_account_id: String,
    pub egg_game_id: f64,
    pub status: String,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LegacyCompletionRow {
    pub group_id: String,
    pub demander_account_id: String,
    pub egg_game_id: f64,
    pub nature: String,
    pub gender: String,
    pub body: String,
    pub voice: String,
    pub status: String,
    pub claimer_account_id: Option<String>,
    pub placed_at: Option<f64>,
    pub created_at: f64,
    pub require_green_nest: Option<i64>,
    pub completed_at: f64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyEggTask {
    pub id: String,
    pub demand_id: String,
    pub group_id: String,
    pub supplier_account_id: String,
    pub demander_account_id: String,
    pub status: String,
    #[serde(rename = "type")]
    pub task_type: String,
    pub placed: bool,
    pub created_at: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<f64>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyEggHistory {
    pub id: String,
    pub group_id: String,
    pub demander_account_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supplier_account_id: Option<String>,
    pub egg_group_id: f64,
    pub nature: String,
    pub body: String,
    pub voice: String,
    pub status: String,
    pub created_at: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<f64>,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigratedEggState {
    pub demands: Vec<EggDemand>,
    pub eggs: Vec<EggRecord>,
    pub trades: Vec<LegacyEggTask>,
    pub legacy_history: Vec<LegacyEggHistory>,
}

fn num(n: f64) -> String {
    if n.fract() == 0.0 {
        format!("{}", n as i64)
    } else {
        format!("{}", n)
    }
}
fn json_num(v: &Value) -> String {
    match v {
        Value::Number(n) => n.to_string(),
        _ => "null".into(),
    }
}

pub fn migrate_egg_demands(
    rows: &[LegacyDemandRow],
    plans: &[LegacyPlanRow],
    completions: &[LegacyCompletionRow],
) -> Result<MigratedEggState, String> {
    let mut demands: Vec<EggDemand> = Vec::new();
    let mut trades: Vec<LegacyEggTask> = Vec::new();
    let mut legacy_history: Vec<LegacyEggHistory> = Vec::new();
    for row in rows {
        if row.status != "open" && row.status != "claimed" {
            continue;
        }
        if row.egg_game_id < 0.0 {
            let key = format!(
                "[{},{},{},{},{},{},{},{}]",
                js_str(&row.group_id),
                js_str(&row.demander_account_id),
                num(row.egg_game_id),
                js_str(&row.nature),
                js_str(&row.gender),
                js_str(&row.body),
                js_str(&row.voice),
                num(row.created_at)
            );
            legacy_history.push(LegacyEggHistory {
                id: format!("legacy-untyped:{}", key),
                group_id: row.group_id.clone(),
                demander_account_id: row.demander_account_id.clone(),
                supplier_account_id: if row
                    .claimer_account_id
                    .as_deref()
                    .map(|s| !s.is_empty())
                    .unwrap_or(false)
                {
                    row.claimer_account_id.clone()
                } else {
                    None
                },
                egg_group_id: -row.egg_game_id,
                nature: row.nature.clone(),
                body: row.body.clone(),
                voice: row.voice.clone(),
                status: "cancelled".into(),
                created_at: row.created_at,
                completed_at: None,
            });
            continue;
        }
        if !is_demand_body(&row.body) || !is_demand_voice(&row.voice) {
            return Err("旧需求条件无法迁移，请核对档位".into());
        }
        let green = row.require_green_nest == Some(1);
        let key = format!(
            "[{},{},{},{},{},{},{}]",
            js_str(&row.group_id),
            js_str(&row.demander_account_id),
            num(row.egg_game_id),
            js_str(&row.nature),
            js_str(&row.body),
            js_str(&row.voice),
            opt_bool_num(green)
        );
        let id = format!("legacy:{}", key);
        let idx = demands.iter().position(|d| d.id == id);
        match idx {
            None => {
                let demand = create_demand(&DemandInput {
                    id: id.clone(),
                    group_id: row.group_id.clone(),
                    demander_account_id: row.demander_account_id.clone(),
                    egg_game_id: row.egg_game_id as i64,
                    natures: if row.nature.is_empty() {
                        vec![]
                    } else {
                        vec![row.nature.clone()]
                    },
                    body: row.body.clone(),
                    voice: row.voice.clone(),
                    quantity: 1,
                    fulfilled: None,
                    green_nest: Some(green),
                })?;
                demands.push(demand);
            }
            Some(i) => {
                demands[i].quantity += 1;
                if demands[i].quantity > 99 {
                    return Err("旧需求合并数量超过99，请核对".into());
                }
            }
        }
        if row.status == "claimed" {
            if let Some(claimer) = row.claimer_account_id.as_ref().filter(|s| !s.is_empty()) {
                let tkey = format!(
                    "[{},{},{},{}]",
                    js_str(&key),
                    js_str(&row.gender),
                    num(row.created_at),
                    "null"
                )
                .replacen(",null]", "]", 1);
                let _ = tkey;
                let tkey = format!(
                    "[{},{},{}]",
                    js_str(&key),
                    js_str(&row.gender),
                    num(row.created_at)
                );
                trades.push(LegacyEggTask {
                    id: format!("legacy-task:{}", tkey),
                    demand_id: id.clone(),
                    group_id: row.group_id.clone(),
                    supplier_account_id: claimer.clone(),
                    demander_account_id: row.demander_account_id.clone(),
                    status: "accepted".into(),
                    task_type: "custom".into(),
                    placed: row.placed_at.is_some(),
                    created_at: row.created_at,
                    completed_at: None,
                });
            }
        }
    }
    for plan in plans {
        if plan.egg_game_id < 0.0 {
            legacy_history.push(LegacyEggHistory {
                id: format!("legacy-untyped-plan:{}", plan.id),
                group_id: plan.group_id.clone(),
                demander_account_id: plan.member_account_id.clone(),
                supplier_account_id: None,
                egg_group_id: -plan.egg_game_id,
                nature: String::new(),
                body: String::new(),
                voice: String::new(),
                status: if plan.status == "done" {
                    "done".into()
                } else {
                    "needs-species".into()
                },
                created_at: 0.0,
                completed_at: None,
            });
            continue;
        }
        let related = demands.iter().any(|d| {
            d.group_id == plan.group_id
                && d.demander_account_id == plan.member_account_id
                && d.egg_game_id as f64 == plan.egg_game_id
        });
        if related {
            continue;
        }
        let demand = create_demand(&DemandInput {
            id: format!("legacy-plan:{}", plan.id),
            group_id: plan.group_id.clone(),
            demander_account_id: plan.member_account_id.clone(),
            egg_game_id: plan.egg_game_id as i64,
            natures: vec![],
            body: String::new(),
            voice: String::new(),
            quantity: 1,
            fulfilled: Some(if plan.status == "done" { 1 } else { 0 }),
            green_nest: None,
        })?;
        demands.retain(|d| d.id != demand.id);
        demands.push(demand);
    }
    for (index, row) in completions.iter().enumerate() {
        if row.egg_game_id < 0.0 {
            let key = format!(
                "[{},{},{},{},{},{},{},{},{},{}]",
                js_str(&row.group_id),
                js_str(&row.demander_account_id),
                num(row.egg_game_id),
                js_str(&row.nature),
                js_str(&row.gender),
                js_str(
                    &row.claimer_account_id
                        .clone()
                        .unwrap_or_else(|| String::new())
                ),
                js_str(&row.created_at.to_string()),
                js_str(&row.completed_at.to_string()),
                js_str(&index.to_string()),
                ""
            );
            let _ = key;
            let key = format!(
                "[{},{},{},{},{},{}]",
                js_str(&row.group_id),
                js_str(&row.demander_account_id),
                num(row.egg_game_id),
                js_str(&row.nature),
                js_str(&row.gender),
                num(row.created_at)
            )
            .trim_end_matches(']')
            .to_string()
                + &format!(",{},{}]", num(row.completed_at), index);
            legacy_history.push(LegacyEggHistory {
                id: format!("legacy-untyped-completed:{}", key),
                group_id: row.group_id.clone(),
                demander_account_id: row.demander_account_id.clone(),
                supplier_account_id: if row
                    .claimer_account_id
                    .as_deref()
                    .map(|s| !s.is_empty())
                    .unwrap_or(false)
                {
                    row.claimer_account_id.clone()
                } else {
                    None
                },
                egg_group_id: -row.egg_game_id,
                nature: row.nature.clone(),
                body: row.body.clone(),
                voice: row.voice.clone(),
                status: "done".into(),
                created_at: row.created_at,
                completed_at: Some(row.completed_at),
            });
            continue;
        }
        let Some(claimer) = row.claimer_account_id.as_ref().filter(|s| !s.is_empty()) else {
            return Err("旧收货记录无法迁移".into());
        };
        if !is_demand_body(&row.body) || !is_demand_voice(&row.voice) {
            return Err("旧收货记录无法迁移".into());
        }
        let key = format!(
            "[{},{},{},{},{},{},{},{},{},{}]",
            js_str(&row.group_id),
            js_str(&row.demander_account_id),
            num(row.egg_game_id),
            js_str(&row.nature),
            js_str(&row.gender),
            js_str(&row.body),
            js_str(&row.voice),
            num(row.created_at),
            num(row.completed_at),
            index
        );
        let id = format!("legacy-completed:{}", key);
        let demand = create_demand(&DemandInput {
            id: id.clone(),
            group_id: row.group_id.clone(),
            demander_account_id: row.demander_account_id.clone(),
            egg_game_id: row.egg_game_id as i64,
            natures: if row.nature.is_empty() {
                vec![]
            } else {
                vec![row.nature.clone()]
            },
            body: row.body.clone(),
            voice: row.voice.clone(),
            quantity: 1,
            fulfilled: Some(1),
            green_nest: Some(row.require_green_nest == Some(1)),
        })?;
        demands.retain(|d| d.id != id);
        demands.push(demand);
        trades.push(LegacyEggTask {
            id: format!("task:{}", id),
            demand_id: id,
            group_id: row.group_id.clone(),
            supplier_account_id: claimer.clone(),
            demander_account_id: row.demander_account_id.clone(),
            status: "done".into(),
            task_type: "custom".into(),
            placed: true,
            created_at: row.created_at,
            completed_at: Some(row.completed_at),
        });
    }
    Ok(MigratedEggState {
        demands,
        eggs: vec![],
        trades,
        legacy_history,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    fn row(status: &str, egg: f64, created: f64) -> LegacyDemandRow {
        LegacyDemandRow {
            group_id: "g1".into(),
            demander_account_id: "d1".into(),
            egg_game_id: egg,
            nature: "大胆".into(),
            gender: "母".into(),
            body: "大块头".into(),
            voice: "+100".into(),
            status: status.into(),
            claimer_account_id: Some("s1".into()),
            placed_at: None,
            created_at: created,
            require_green_nest: None,
        }
    }
    #[test]
    fn merges_open_claimed_and_completed() {
        let rows = vec![
            row("open", 1001.0, 10.0),
            row("claimed", 1001.0, 11.0),
            row("closed", 1001.0, 12.0),
        ];
        let plans = vec![LegacyPlanRow {
            id: "p1".into(),
            group_id: "g1".into(),
            member_account_id: "d9".into(),
            egg_game_id: 1001.0,
            status: "open".into(),
        }];
        let comp = vec![LegacyCompletionRow {
            group_id: "g2".into(),
            demander_account_id: "d2".into(),
            egg_game_id: 1002.0,
            nature: "固执".into(),
            gender: "母".into(),
            body: "小不点".into(),
            voice: "-100".into(),
            status: "done".into(),
            claimer_account_id: Some("s2".into()),
            placed_at: None,
            created_at: 20.0,
            require_green_nest: None,
            completed_at: 30.0,
        }];
        let out = migrate_egg_demands(&rows, &plans, &comp).unwrap();
        assert_eq!(out.demands.len(), 3);
        assert_eq!(out.trades.len(), 2);
        assert_eq!(out.trades[0].status, "accepted");
        assert_eq!(
            out.demands
                .iter()
                .find(|d| d.demander_account_id == "d1")
                .unwrap()
                .quantity,
            2
        );
        assert_eq!(out.eggs.len(), 0);
    }
    #[test]
    fn untyped_rows_go_to_legacy_history() {
        let rows = vec![row("open", -5.0, 10.0)];
        let plans = vec![LegacyPlanRow {
            id: "p1".into(),
            group_id: "g1".into(),
            member_account_id: "d9".into(),
            egg_game_id: -6.0,
            status: "open".into(),
        }];
        let out = migrate_egg_demands(&rows, &plans, &[]).unwrap();
        assert_eq!(out.demands.len(), 0);
        assert_eq!(out.legacy_history.len(), 2);
        assert!(out.legacy_history[0].id.starts_with("legacy-untyped:"));
        assert_eq!(out.legacy_history[1].status, "needs-species");
    }
    #[test]
    fn bad_tier_rejected() {
        let mut r = row("open", 1001.0, 10.0);
        r.body = "坏档位".into();
        assert!(migrate_egg_demands(&[r], &[], &[]).is_err());
    }
}
