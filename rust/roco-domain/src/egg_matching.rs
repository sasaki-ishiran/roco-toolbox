//! 换蛋需求/库存/交易纯规则（移植自 `src/shared/eggMatching.ts`）。
//! 只做纯规则；调用方负责身份认证与事务。
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const DEMAND_NATURE_MAX: usize = 6;
pub const DEMAND_NATURE_LENGTH_MAX: usize = 8;
pub const DEMAND_BODIES: [&str; 5] = ["大块头", "小不点", "满体重", "零体重", ""];
pub const DEMAND_VOICES: [&str; 5] = ["+100", "-100", "婉转声", "粗嗓门", ""];

pub fn is_demand_body(value: &str) -> bool {
    DEMAND_BODIES.contains(&value)
}
pub fn is_demand_voice(value: &str) -> bool {
    DEMAND_VOICES.contains(&value)
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemandInput {
    pub id: String,
    pub group_id: String,
    pub demander_account_id: String,
    pub egg_game_id: i64,
    pub natures: Vec<String>,
    pub body: String,
    pub voice: String,
    pub quantity: i64,
    #[serde(default)]
    pub fulfilled: Option<i64>,
    #[serde(default)]
    pub green_nest: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EggDemand {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_points: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notify_enabled: Option<bool>,
    pub id: String,
    pub group_id: String,
    pub demander_account_id: String,
    pub egg_game_id: i64,
    pub natures: Vec<String>,
    pub body: String,
    pub voice: String,
    pub quantity: i64,
    pub fulfilled: i64,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub green_nest: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct EggRecord {
    pub id: String,
    pub account_id: String,
    pub egg_game_id: i64,
    pub nature: String,
    pub body: String,
    pub voice: String,
    pub provenance: String,
    pub confidence: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub special_category: Option<String>,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub green_nest: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_confirmed_at: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label_source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parents: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height_cm: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weight_grams: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_conf_id: Option<f64>,
    /// 仅运行时状态（孵化装置里的蛋），不作为持久字段输出。
    #[serde(skip)]
    pub incubating: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EggTrade {
    pub id: String,
    pub group_id: String,
    pub demand_id: String,
    pub demander_account_id: String,
    pub supplier_account_id: String,
    pub supplier_egg: EggRecord,
    pub demander_egg: EggRecord,
    #[serde(rename = "type")]
    pub trade_type: String,
    pub status: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct EggMatchingState {
    pub demands: Vec<EggDemand>,
    pub eggs: Vec<EggRecord>,
    pub trades: Vec<EggTrade>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CreateTradeInput {
    pub id: String,
    pub demand_id: String,
    pub group_id: String,
    pub actor_account_id: String,
    pub supplier_egg_id: String,
    pub demander_egg_id: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DemandPatch {
    pub natures: Option<Vec<String>>,
    pub body: Option<String>,
    pub voice: Option<String>,
    pub quantity: Option<i64>,
}

pub fn create_demand(input: &DemandInput) -> Result<EggDemand, String> {
    if input.id.trim().is_empty()
        || input.group_id.trim().is_empty()
        || input.demander_account_id.trim().is_empty()
        || input.egg_game_id <= 0
    {
        return Err("需求标识无效".to_string());
    }
    let fulfilled = input.fulfilled.unwrap_or(0);
    if !(1..=99).contains(&input.quantity) || fulfilled < 0 || fulfilled > input.quantity {
        return Err("需求数量无效".to_string());
    }
    let mut natures: Vec<String> = Vec::new();
    for nature in &input.natures {
        let trimmed = nature.trim();
        if trimmed.is_empty() || trimmed.encode_utf16().count() > DEMAND_NATURE_LENGTH_MAX {
            return Err("目标性格无效".to_string());
        }
        if !natures.iter().any(|existing| existing == trimmed) {
            natures.push(trimmed.to_string());
        }
    }
    if natures.len() > DEMAND_NATURE_MAX {
        return Err("目标性格过多".to_string());
    }
    if !is_demand_body(&input.body) || !is_demand_voice(&input.voice) {
        return Err("需求奖牌无效".to_string());
    }
    let green_nest = input.green_nest == Some(true);
    if green_nest && natures.is_empty() {
        return Err("绿窝需指定性格".to_string());
    }
    Ok(EggDemand {
        budget_points: None,
        notify_enabled: None,
        id: input.id.clone(),
        group_id: input.group_id.clone(),
        demander_account_id: input.demander_account_id.clone(),
        egg_game_id: input.egg_game_id,
        natures,
        body: input.body.clone(),
        voice: input.voice.clone(),
        quantity: input.quantity,
        fulfilled,
        status: if fulfilled == input.quantity {
            "fulfilled".into()
        } else {
            "open".into()
        },
        green_nest: if green_nest { Some(true) } else { None },
    })
}

/// 孵化装置里的蛋仍在培育中，不能流通 / 上架 / 交易。
pub fn can_circulate_egg(egg: &EggRecord) -> bool {
    egg.status == "available"
        && egg.kind.as_deref() != Some("shiny")
        && egg.kind.as_deref() != Some("special")
        && egg.incubating != Some(true)
}

pub fn can_match_demand(
    demand: &EggDemand,
    egg_game_id: i64,
    nature: &str,
    body: &str,
    voice: &str,
) -> bool {
    if demand.egg_game_id != egg_game_id {
        return false;
    }
    if !demand.natures.is_empty() && !demand.natures.iter().any(|n| n == nature) {
        return false;
    }
    let body_ok = demand.body.is_empty()
        || demand.body == body
        || (demand.body == "大块头" && body == "满体重")
        || (demand.body == "小不点" && body == "零体重");
    let voice_ok = demand.voice.is_empty()
        || demand.voice == voice
        || (demand.voice == "婉转声" && voice == "+100")
        || (demand.voice == "粗嗓门" && voice == "-100");
    body_ok && voice_ok
}

pub fn can_match_demand_egg(demand: &EggDemand, egg: &EggRecord) -> bool {
    can_match_demand(demand, egg.egg_game_id, &egg.nature, &egg.body, &egg.voice)
}

fn same_egg(a: &EggRecord, b: &EggRecord) -> bool {
    a.id == b.id && a.account_id == b.account_id
}

fn get_demand<'a>(state: &'a EggMatchingState, id: &str) -> Result<&'a EggDemand, String> {
    state
        .demands
        .iter()
        .find(|d| d.id == id)
        .ok_or_else(|| "需求不存在".to_string())
}

fn get_trade<'a>(state: &'a EggMatchingState, id: &str) -> Result<&'a EggTrade, String> {
    state
        .trades
        .iter()
        .find(|t| t.id == id)
        .ok_or_else(|| "换蛋任务不存在".to_string())
}

fn require_demander(account: &str, expected: &str) -> Result<(), String> {
    if account != expected {
        return Err("仅需求方可以操作".to_string());
    }
    Ok(())
}

fn require_open(demand: &EggDemand) -> Result<(), String> {
    if demand.status != "open" || demand.fulfilled >= demand.quantity {
        return Err("需求数量已满或已撤回".to_string());
    }
    Ok(())
}

fn available_egg<'a>(
    state: &'a EggMatchingState,
    owner: &str,
    id: &str,
) -> Result<&'a EggRecord, String> {
    let egg = state
        .eggs
        .iter()
        .find(|e| e.account_id == owner && e.id == id)
        .ok_or_else(|| "供给库存不存在或不属于当前账号".to_string())?;
    if egg.status != "available" {
        return Err("库存已占用".to_string());
    }
    if !can_circulate_egg(egg) {
        return Err("异色蛋和特殊蛋不可交换".to_string());
    }
    Ok(egg)
}

pub fn create_trade(
    state: &EggMatchingState,
    input: &CreateTradeInput,
) -> Result<EggMatchingState, String> {
    if input.id.trim().is_empty() || state.trades.iter().any(|t| t.id == input.id) {
        return Err("任务标识为空或重复".to_string());
    }
    let demand = get_demand(state, &input.demand_id)?;
    if demand.group_id != input.group_id {
        return Err("数据作用域不匹配".to_string());
    }
    if input.actor_account_id == demand.demander_account_id {
        return Err("不能与自己换蛋".to_string());
    }
    require_open(demand)?;
    let supplier_egg =
        available_egg(state, &input.actor_account_id, &input.supplier_egg_id)?.clone();
    let demander_egg =
        available_egg(state, &demand.demander_account_id, &input.demander_egg_id)?.clone();
    if !can_match_demand_egg(demand, &supplier_egg) {
        return Err("供给不符合需求".to_string());
    }
    let trade = EggTrade {
        id: input.id.clone(),
        group_id: input.group_id.clone(),
        demand_id: demand.id.clone(),
        demander_account_id: demand.demander_account_id.clone(),
        supplier_account_id: input.actor_account_id.clone(),
        supplier_egg,
        demander_egg,
        trade_type: "spot".to_string(),
        status: "proposed".to_string(),
    };
    let mut next = state.clone();
    next.trades.push(trade);
    Ok(next)
}

pub fn accept_trade(
    state: &EggMatchingState,
    id: &str,
    actor_account_id: &str,
) -> Result<EggMatchingState, String> {
    let trade = get_trade(state, id)?.clone();
    require_demander(actor_account_id, &trade.demander_account_id)?;
    if trade.status == "accepted" {
        return Ok(state.clone());
    }
    if trade.status != "proposed" {
        return Err("任务不能接受".to_string());
    }
    let demand = get_demand(state, &trade.demand_id)?.clone();
    require_open(&demand)?;
    let reserved = state
        .trades
        .iter()
        .filter(|t| t.demand_id == demand.id && t.status == "accepted")
        .count() as i64;
    if demand.fulfilled + reserved >= demand.quantity {
        return Err("需求剩余数量不足".to_string());
    }
    let give = available_egg(state, &trade.supplier_account_id, &trade.supplier_egg.id)?.clone();
    let back = available_egg(state, &trade.demander_account_id, &trade.demander_egg.id)?.clone();
    let unchanged = |a: &EggRecord, b: &EggRecord| {
        a.egg_game_id == b.egg_game_id
            && a.nature == b.nature
            && a.body == b.body
            && a.voice == b.voice
    };
    if !can_match_demand_egg(&demand, &give)
        || !unchanged(&give, &trade.supplier_egg)
        || !unchanged(&back, &trade.demander_egg)
    {
        return Err("库存属性已变更，请重新提出".to_string());
    }
    let mut next = state.clone();
    for egg in &mut next.eggs {
        if same_egg(egg, &give) || same_egg(egg, &back) {
            egg.status = "reserved".to_string();
        }
    }
    for t in &mut next.trades {
        if t.id == id {
            t.status = "accepted".to_string();
        }
    }
    Ok(next)
}

pub fn complete_trade(
    state: &EggMatchingState,
    id: &str,
    actor_account_id: &str,
) -> Result<EggMatchingState, String> {
    let trade = get_trade(state, id)?.clone();
    require_demander(actor_account_id, &trade.demander_account_id)?;
    if trade.status == "done" {
        return Ok(state.clone());
    }
    if trade.status != "accepted" {
        return Err("任务尚未接受".to_string());
    }
    let demand = get_demand(state, &trade.demand_id)?.clone();
    require_open(&demand)?;
    let mut next_demand = demand.clone();
    next_demand.fulfilled = demand.fulfilled + 1;
    if next_demand.fulfilled == next_demand.quantity {
        next_demand.status = "fulfilled".to_string();
    }
    let mut next = state.clone();
    for d in &mut next.demands {
        if d.id == demand.id {
            *d = next_demand.clone();
        }
    }
    for egg in &mut next.eggs {
        if same_egg(egg, &trade.supplier_egg) || same_egg(egg, &trade.demander_egg) {
            egg.provenance = "external".to_string();
            egg.status = "transferred".to_string();
        }
    }
    for t in &mut next.trades {
        if t.id == id {
            t.status = "done".to_string();
        } else if t.demand_id == demand.id
            && t.status == "proposed"
            && next_demand.status == "fulfilled"
        {
            t.status = "cancelled".to_string();
        }
    }
    Ok(next)
}

fn manageable_demand<'a>(
    state: &'a EggMatchingState,
    id: &str,
    actor_account_id: &str,
) -> Result<&'a EggDemand, String> {
    let demand = get_demand(state, id)?;
    require_demander(actor_account_id, &demand.demander_account_id)?;
    require_open(demand)?;
    if state
        .trades
        .iter()
        .any(|t| t.demand_id == id && t.status == "accepted")
    {
        return Err("需求已被接受，不能调整或撤回".to_string());
    }
    Ok(demand)
}

pub fn edit_demand(
    state: &EggMatchingState,
    id: &str,
    actor_account_id: &str,
    patch: &DemandPatch,
) -> Result<EggMatchingState, String> {
    let previous = manageable_demand(state, id, actor_account_id)?.clone();
    let input = DemandInput {
        id: previous.id.clone(),
        group_id: previous.group_id.clone(),
        demander_account_id: previous.demander_account_id.clone(),
        egg_game_id: previous.egg_game_id,
        natures: patch
            .natures
            .clone()
            .unwrap_or_else(|| previous.natures.clone()),
        body: patch.body.clone().unwrap_or_else(|| previous.body.clone()),
        voice: patch
            .voice
            .clone()
            .unwrap_or_else(|| previous.voice.clone()),
        quantity: patch.quantity.unwrap_or(previous.quantity),
        fulfilled: Some(previous.fulfilled),
        green_nest: previous.green_nest,
    };
    let demand = create_demand(&input)?;
    if demand.quantity <= demand.fulfilled {
        return Err("需求数量必须大于已收到数量".to_string());
    }
    let mut next = state.clone();
    for d in &mut next.demands {
        if d.id == id {
            *d = demand.clone();
        }
    }
    for t in &mut next.trades {
        if t.demand_id == id && t.status == "proposed" {
            t.status = "cancelled".to_string();
        }
    }
    Ok(next)
}

pub fn withdraw_demand(
    state: &EggMatchingState,
    id: &str,
    actor_account_id: &str,
) -> Result<EggMatchingState, String> {
    manageable_demand(state, id, actor_account_id)?;
    let mut next = state.clone();
    for d in &mut next.demands {
        if d.id == id {
            d.status = "withdrawn".to_string();
        }
    }
    for t in &mut next.trades {
        if t.demand_id == id && t.status == "proposed" {
            t.status = "cancelled".to_string();
        }
    }
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn egg(id: &str, owner: &str, nature: &str) -> EggRecord {
        EggRecord {
            id: id.into(),
            account_id: owner.into(),
            egg_game_id: 12,
            nature: nature.into(),
            body: "满体重".into(),
            voice: "+100".into(),
            provenance: "self-bred".into(),
            confidence: "system".into(),
            status: "available".into(),
            ..Default::default()
        }
    }

    fn demand_input() -> DemandInput {
        DemandInput {
            id: "d1".into(),
            group_id: "g1".into(),
            demander_account_id: "A".into(),
            egg_game_id: 12,
            natures: vec![" 固执 ".into(), "固执".into(), "开朗".into()],
            body: "大块头".into(),
            voice: "婉转声".into(),
            quantity: 2,
            fulfilled: None,
            green_nest: None,
        }
    }

    #[test]
    fn demand_validation_and_matching() {
        let d = create_demand(&demand_input()).unwrap();
        assert_eq!(d.natures, vec!["固执", "开朗"]);
        assert_eq!(d.status, "open");
        assert!(can_match_demand(&d, 12, "固执", "满体重", "+100"));
        assert!(!can_match_demand(&d, 12, "固执", "小不点", "+100"));
        assert!(!can_match_demand(&d, 13, "固执", "满体重", "+100"));
        let mut bad = demand_input();
        bad.natures = vec!["一二三四五六七八九".into(); 1];
        assert_eq!(create_demand(&bad).unwrap_err(), "目标性格无效");
        let mut bad = demand_input();
        bad.natures = Vec::new();
        bad.green_nest = Some(true);
        assert_eq!(create_demand(&bad).unwrap_err(), "绿窝需指定性格");
        let mut bad = demand_input();
        bad.voice = "怪声".into();
        assert_eq!(create_demand(&bad).unwrap_err(), "需求奖牌无效");
        let mut bad = demand_input();
        bad.quantity = 100;
        assert_eq!(create_demand(&bad).unwrap_err(), "需求数量无效");
        let mut shiny = egg("e3", "B", "固执");
        shiny.kind = Some("shiny".into());
        assert!(!can_circulate_egg(&shiny));
        let mut incub = egg("e4", "B", "固执");
        incub.incubating = Some(true);
        assert!(!can_circulate_egg(&incub));
    }

    #[test]
    fn trade_lifecycle() {
        let state = EggMatchingState {
            demands: vec![create_demand(&demand_input()).unwrap()],
            eggs: vec![egg("e1", "B", "开朗"), egg("e2", "A", "固执")],
            trades: vec![],
        };
        let input = CreateTradeInput {
            id: "t1".into(),
            demand_id: "d1".into(),
            group_id: "g1".into(),
            actor_account_id: "B".into(),
            supplier_egg_id: "e1".into(),
            demander_egg_id: "e2".into(),
        };
        assert_eq!(
            create_trade(
                &state,
                &CreateTradeInput {
                    actor_account_id: "A".into(),
                    ..input.clone()
                }
            )
            .unwrap_err(),
            "不能与自己换蛋"
        );
        let with_trade = create_trade(&state, &input).unwrap();
        assert_eq!(with_trade.trades[0].status, "proposed");
        assert_eq!(
            create_trade(&with_trade, &input).unwrap_err(),
            "任务标识为空或重复"
        );
        assert_eq!(
            accept_trade(&with_trade, "t1", "B").unwrap_err(),
            "仅需求方可以操作"
        );
        let accepted = accept_trade(&with_trade, "t1", "A").unwrap();
        assert_eq!(accepted.trades[0].status, "accepted");
        assert!(accepted.eggs.iter().all(|e| e.status == "reserved"));
        assert!(accept_trade(&accepted, "t1", "A").unwrap().trades[0].status == "accepted");
        assert_eq!(
            withdraw_demand(&accepted, "d1", "A").unwrap_err(),
            "需求已被接受，不能调整或撤回"
        );
        let done = complete_trade(&accepted, "t1", "A").unwrap();
        assert_eq!(done.demands[0].fulfilled, 1);
        assert_eq!(done.demands[0].status, "open");
        assert!(done
            .eggs
            .iter()
            .all(|e| e.status == "transferred" && e.provenance == "external"));
        assert_eq!(done.trades[0].status, "done");
        assert!(complete_trade(&done, "t1", "A").unwrap() == done);
    }

    #[test]
    fn edit_withdraw_and_full_cancel() {
        let mut d = demand_input();
        d.quantity = 1;
        let state = EggMatchingState {
            demands: vec![create_demand(&d).unwrap()],
            eggs: vec![
                egg("e1", "B", "固执"),
                egg("e2", "A", "固执"),
                egg("e3", "B", "固执"),
                egg("e4", "A", "固执"),
            ],
            trades: vec![],
        };
        let trade1 = create_trade(
            &state,
            &CreateTradeInput {
                id: "t1".into(),
                demand_id: "d1".into(),
                group_id: "g1".into(),
                actor_account_id: "B".into(),
                supplier_egg_id: "e1".into(),
                demander_egg_id: "e2".into(),
            },
        )
        .unwrap();
        let trade2 = create_trade(
            &trade1,
            &CreateTradeInput {
                id: "t2".into(),
                demand_id: "d1".into(),
                group_id: "g1".into(),
                actor_account_id: "B".into(),
                supplier_egg_id: "e3".into(),
                demander_egg_id: "e4".into(),
            },
        )
        .unwrap();
        assert_eq!(
            edit_demand(
                &trade2,
                "d1",
                "A",
                &DemandPatch {
                    quantity: Some(0),
                    ..Default::default()
                }
            )
            .unwrap_err(),
            "需求数量无效"
        );
        let edited = edit_demand(
            &trade2,
            "d1",
            "A",
            &DemandPatch {
                body: Some("小不点".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(edited.trades.iter().all(|t| t.status == "cancelled"));
        assert_eq!(edited.demands[0].body, "小不点");
        let accepted = accept_trade(&edited, "t1", "A").unwrap_err();
        assert_eq!(accepted, "任务不能接受");
        let fresh = create_trade(
            &state,
            &CreateTradeInput {
                id: "t1".into(),
                demand_id: "d1".into(),
                group_id: "g1".into(),
                actor_account_id: "B".into(),
                supplier_egg_id: "e1".into(),
                demander_egg_id: "e2".into(),
            },
        )
        .unwrap();
        let accepted = accept_trade(&fresh, "t1", "A").unwrap();
        let done = complete_trade(&accepted, "t1", "A").unwrap();
        assert_eq!(done.demands[0].status, "fulfilled");
        let withdrawn = withdraw_demand(&fresh, "d1", "A").unwrap();
        assert_eq!(withdrawn.demands[0].status, "withdrawn");
        assert_eq!(withdrawn.trades[0].status, "cancelled");
    }
}

pub const DEMAND_BUDGET_MAX: i64 = 999;

pub fn create_with_options(
    input: &DemandInput,
    raw: &Value,
    old: Option<&EggDemand>,
) -> Result<EggDemand, String> {
    let base = create_demand(input);
    if matches!(
        base.as_ref().err().map(String::as_str),
        Some("需求标识无效" | "需求数量无效")
    ) {
        return base;
    }
    let budget = match raw.get("budgetPoints") {
        None => old.and_then(|d| d.budget_points),
        Some(Value::Null) => None,
        Some(x) => Some(
            x.as_f64()
                .filter(|n| n.fract() == 0. && *n >= 0. && *n <= DEMAND_BUDGET_MAX as f64)
                .ok_or("预算上限无效")? as i64,
        ),
    };
    let notify = match raw.get("notifyEnabled") {
        None => old.and_then(|d| d.notify_enabled) == Some(true),
        Some(Value::Null) => false,
        Some(x) => x.as_bool().ok_or("到货提醒开关无效")?,
    };
    if notify && input.fulfilled.unwrap_or(0) == input.quantity {
        return Err("只有进行中的需求可以开启到货提醒".into());
    }
    let mut demand = base?;
    demand.budget_points = budget;
    demand.notify_enabled = notify.then_some(true);
    Ok(demand)
}

pub fn create_from_json(raw: &Value) -> Result<EggDemand, String> {
    let text = |k: &str| raw[k].as_str().unwrap_or_default().to_string();
    let integer = |v: &Value| {
        v.as_f64()
            .filter(|n| n.fract() == 0. && n.abs() <= 9007199254740991.)
            .map(|n| n as i64)
    };
    let input = DemandInput {
        id: text("id"),
        group_id: text("groupId"),
        demander_account_id: text("demanderAccountId"),
        egg_game_id: integer(&raw["eggGameId"]).unwrap_or(0),
        natures: raw["natures"]
            .as_array()
            .map(|ns| {
                ns.iter()
                    .map(|n| n.as_str().unwrap_or_default().to_owned())
                    .collect()
            })
            .unwrap_or_else(|| vec![String::new()]),
        body: raw["body"].as_str().unwrap_or("?").into(),
        voice: raw["voice"].as_str().unwrap_or("?").into(),
        quantity: integer(&raw["quantity"]).unwrap_or(0),
        fulfilled: (!raw["fulfilled"].is_null()).then(|| integer(&raw["fulfilled"]).unwrap_or(-1)),
        green_nest: raw["greenNest"].as_bool(),
    };
    create_with_options(&input, raw, None)
}
