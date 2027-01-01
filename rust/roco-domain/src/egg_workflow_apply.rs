//! `applyEggAction` 的输入归一化与送蛋/结单/次数发放内部函数（移植自 `src/shared/eggWorkflow.ts`）。
use crate::egg_gift::{
    chance_of, exchange_key_of, gift_claim_blocked_reason, member_pair_key_of, EggChance, EggGift,
    CHANCE_PER_TRADE, PAIR_CHANCE_WINDOW_MS,
};
use crate::egg_matching::{
    can_circulate_egg, can_match_demand, can_match_demand_egg, is_demand_body, is_demand_voice,
    EggRecord,
};
use crate::egg_obtained_at::obtained_at_of;
use crate::egg_workflow::*;
use serde_json::{Map, Value};
use std::collections::HashMap;

pub fn record(value: &Value) -> Result<&Map<String, Value>, String> {
    match value {
        Value::Object(m) => Ok(m),
        _ => Err("参数无效".into()),
    }
}
fn slice_chars(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}
fn safe_int(v: &Value) -> Option<i64> {
    let f = v.as_f64()?;
    if !f.is_finite() || f.fract() != 0.0 || f.abs() > 9007199254740991.0 {
        return None;
    }
    Some(f as i64)
}
/// 标识字符串：非空、trim 后非空、长度 ≤ 2048。
pub fn id_str(value: &Value) -> Result<String, String> {
    match value.as_str() {
        Some(s) if !s.trim().is_empty() && s.chars().count() <= 2048 => Ok(s.to_string()),
        _ => Err("标识无效".into()),
    }
}
fn finite(v: &Value) -> Option<f64> {
    let f = v.as_f64()?;
    if f.is_finite() {
        Some(f)
    } else {
        None
    }
}

fn individual_bonuses_of(value: Option<&Value>) -> Option<Vec<Value>> {
    let Value::Array(items) = value? else {
        return None;
    };
    let mut list = Vec::new();
    for item in items.iter().take(3) {
        let Ok(raw) = record(item) else {
            continue;
        };
        let name = raw
            .get("name")
            .and_then(|n| n.as_str())
            .map(|n| slice_chars(n, 8))
            .unwrap_or_default();
        if name.is_empty() {
            continue;
        }
        let Some(val) = raw.get("value").and_then(finite) else {
            continue;
        };
        list.push(serde_json::json!({"name": name, "value": val}));
    }
    if list.is_empty() {
        None
    } else {
        Some(list)
    }
}
fn optional_parent_number(
    value: Option<&Value>,
    min: Option<f64>,
    max: Option<f64>,
) -> Result<Option<f64>, String> {
    let Some(v) = value else {
        return Ok(None);
    };
    if v.is_null() {
        return Ok(None);
    }
    let Some(n) = finite(v) else {
        return Err("亲本数值无效".into());
    };
    if min.map(|m| n < m).unwrap_or(false) || max.map(|m| n > m).unwrap_or(false) {
        return Err("亲本数值无效".into());
    }
    Ok(Some(n))
}
pub fn parent_info_of(value: &Value) -> Result<Value, String> {
    let raw = record(value)?;
    let gid = raw
        .get("gameId")
        .and_then(safe_int)
        .filter(|g| *g >= 0)
        .ok_or_else(|| "亲本物种无效".to_string())?;
    let id = id_str(raw.get("id").unwrap_or(&Value::Null))?;
    let voice_db = optional_parent_number(raw.get("voiceDb"), None, None)?;
    let height_percent = optional_parent_number(raw.get("heightPercent"), Some(0.0), Some(100.0))?;
    let weight_percent = optional_parent_number(raw.get("weightPercent"), Some(0.0), Some(100.0))?;
    let bonuses = individual_bonuses_of(raw.get("individualBonuses"));
    let mut out = Map::new();
    out.insert("id".into(), Value::String(id));
    out.insert("gameId".into(), serde_json::json!(gid));
    out.insert(
        "name".into(),
        Value::String(
            raw.get("name")
                .and_then(|v| v.as_str())
                .map(|s| slice_chars(s, 80))
                .unwrap_or_default(),
        ),
    );
    out.insert(
        "nature".into(),
        Value::String(
            raw.get("nature")
                .and_then(|v| v.as_str())
                .map(|s| slice_chars(s, 32))
                .unwrap_or_default(),
        ),
    );
    let body = raw
        .get("body")
        .and_then(|v| v.as_str())
        .filter(|b| is_demand_body(b))
        .unwrap_or("");
    let voice = raw
        .get("voice")
        .and_then(|v| v.as_str())
        .filter(|b| is_demand_voice(b))
        .unwrap_or("");
    out.insert("body".into(), Value::String(body.into()));
    out.insert("voice".into(), Value::String(voice.into()));
    if let Some(v) = voice_db {
        out.insert("voiceDb".into(), serde_json::json!(v));
    }
    if let Some(v) = height_percent {
        out.insert("heightPercent".into(), serde_json::json!(v));
    }
    if let Some(v) = weight_percent {
        out.insert("weightPercent".into(), serde_json::json!(v));
    }
    if let Some(b) = bonuses {
        out.insert("individualBonuses".into(), Value::Array(b));
    }
    if let Some(n) = raw
        .get("nestName")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        out.insert("nestName".into(), Value::String(slice_chars(n, 40)));
    }
    if raw.get("academy").and_then(|v| v.as_bool()) == Some(true) {
        out.insert("academy".into(), Value::Bool(true));
    }
    Ok(Value::Object(out))
}
/// 家园蛋的父母：形状不对直接拒绝；返回归一化后的 JSON。
pub fn parents_of(value: Option<&Value>) -> Result<Option<Value>, String> {
    let Some(v) = value else {
        return Ok(None);
    };
    if v.is_null() {
        return Ok(None);
    }
    let raw = record(v)?;
    let mother = match raw.get("mother") {
        Some(m) if !m.is_null() => Some(parent_info_of(m)?),
        _ => None,
    };
    let mut fathers: Vec<Value> = Vec::new();
    if let Some(Value::Array(items)) = raw.get("fathers") {
        for item in items.iter().take(4) {
            fathers.push(parent_info_of(item)?);
        }
    }
    if mother.is_none() && fathers.is_empty() {
        return Err("亲本信息无效".into());
    }
    let fid = |p: &Value| {
        p.get("id")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string()
    };
    let mut seen = std::collections::HashSet::new();
    for f in &fathers {
        if !seen.insert(fid(f)) {
            return Err("亲本信息重复".into());
        }
    }
    if let Some(m) = &mother {
        if fathers.iter().any(|f| fid(f) == fid(m)) {
            return Err("亲本信息重复".into());
        }
    }
    let mut out = Map::new();
    if let Some(m) = mother {
        out.insert("mother".into(), m);
    }
    if !fathers.is_empty() {
        out.insert("fathers".into(), Value::Array(fathers));
    }
    out.insert(
        "confirmed".into(),
        Value::Bool(raw.get("confirmed").and_then(|v| v.as_bool()) == Some(true)),
    );
    out.insert(
        "stale".into(),
        Value::Bool(raw.get("stale").and_then(|v| v.as_bool()) == Some(true)),
    );
    Ok(Some(Value::Object(out)))
}
fn claim_backup_of(value: Option<&Value>) -> Option<ClaimBackup> {
    let raw = value?.as_object()?;
    Some(ClaimBackup {
        nature: raw
            .get("nature")
            .and_then(|v| v.as_str())
            .map(|s| slice_chars(s, 32))
            .unwrap_or_default(),
        body: raw
            .get("body")
            .and_then(|v| v.as_str())
            .filter(|b| is_demand_body(b))
            .unwrap_or("unknown")
            .to_string(),
        voice: raw
            .get("voice")
            .and_then(|v| v.as_str())
            .filter(|b| is_demand_voice(b))
            .unwrap_or("unknown")
            .to_string(),
    })
}
/// 归一化库存蛋输入；`capture=true` 表示来自采集同步（可写 system 来源 / 解析父母）。
pub fn normalize_egg(
    value: &Value,
    account_id: &str,
    game_account_key: &str,
    capture: bool,
) -> Result<WorkflowEgg, String> {
    let raw = record(value)?;
    let egg_game_id = raw
        .get("eggGameId")
        .and_then(safe_int)
        .filter(|v| *v > 0)
        .ok_or_else(|| "蛋物种无效".to_string())?;
    let precious = raw.get("preciousEggType").and_then(finite);
    let item_conf = raw.get("itemConfId");
    let known_shiny = crate::egg_shiny_compat::is_known_shiny_activity_egg_item(item_conf);
    let kind = if raw.get("isShiny").and_then(|v| v.as_bool()) == Some(true)
        || known_shiny
        || precious == Some(2.0)
    {
        "shiny"
    } else if raw.get("isOrdinary").and_then(|v| v.as_bool()) == Some(false)
        || precious.map(|p| p != 0.0).unwrap_or(false)
        || ["specialEggConfId", "appearanceType", "extensionType"]
            .iter()
            .any(|k| {
                raw.get(*k)
                    .and_then(finite)
                    .map(|n| n != 0.0)
                    .unwrap_or(false)
            })
        || (item_conf
            .and_then(safe_int)
            .map(|n| n < 107000 || n > 107999)
            .unwrap_or(false))
    {
        "special"
    } else {
        match raw.get("kind").and_then(|v| v.as_str()) {
            Some(k) if ["ordinary", "shiny", "special"].contains(&k) => k,
            Some(_) => return Err("蛋分类无效".into()),
            None => "ordinary",
        }
    };
    let location = if raw.get("location").and_then(|v| v.as_str()) == Some("home") {
        "home"
    } else {
        "bag"
    };
    let parents = if capture {
        parents_of(raw.get("parents"))?
    } else {
        None
    };
    let label_source = if capture
        && raw.get("labelSource").and_then(|v| v.as_str()) == Some("system")
        && (location == "bag" || parents.is_some())
    {
        "system"
    } else if raw.get("labelSource").and_then(|v| v.as_str()) == Some("manual") {
        "manual"
    } else {
        "unknown"
    };
    let special_category = match raw.get("specialCategory").and_then(|v| v.as_str()) {
        _ if known_shiny => Some("shiny".into()),
        Some(c) if ["shiny", "boss", "activity", "rare", "special"].contains(&c) => {
            Some(c.to_string())
        }
        _ => {
            if kind == "shiny" {
                Some("shiny".into())
            } else if kind == "special" {
                Some("special".into())
            } else {
                None
            }
        }
    };
    let base = EggRecord {
        id: id_str(raw.get("id").unwrap_or(&Value::Null))?,
        account_id: account_id.to_string(),
        egg_game_id,
        nature: raw
            .get("nature")
            .and_then(|v| v.as_str())
            .filter(|s| s.chars().count() <= 32)
            .unwrap_or("")
            .to_string(),
        body: raw
            .get("body")
            .and_then(|v| v.as_str())
            .filter(|b| is_demand_body(b))
            .unwrap_or("unknown")
            .to_string(),
        voice: raw
            .get("voice")
            .and_then(|v| v.as_str())
            .filter(|b| is_demand_voice(b))
            .unwrap_or("unknown")
            .to_string(),
        provenance: match raw.get("provenance").and_then(|v| v.as_str()) {
            Some("external") => "external",
            Some("self-bred") => "self-bred",
            _ => "unknown",
        }
        .to_string(),
        confidence: if label_source == "system" {
            "system"
        } else if capture {
            "unknown"
        } else {
            "manual"
        }
        .to_string(),
        kind: Some(kind.to_string()),
        special_category,
        status: "available".to_string(),
        green_nest: if raw.get("greenNest").and_then(|v| v.as_bool()) == Some(true) {
            Some(true)
        } else {
            None
        },
        location: Some(location.to_string()),
        last_confirmed_at: raw
            .get("lastConfirmedAt")
            .and_then(finite)
            .filter(|n| *n > 0.0),
        label_source: Some(label_source.to_string()),
        parents,
        height_cm: raw.get("heightCm").and_then(finite),
        weight_grams: raw.get("weightGrams").and_then(finite),
        item_conf_id: raw.get("itemConfId").and_then(safe_int).map(|n| n as f64),
        incubating: None,
    };
    let supers = raw.contains_key("incubating")
        && raw.get("incubating").and_then(|v| v.as_bool()) == Some(true);
    let _ = supers;
    Ok(WorkflowEgg {
        base,
        game_account_key: game_account_key.to_string(),
        account_name: raw
            .get("accountName")
            .and_then(|v| v.as_str())
            .map(|s| slice_chars(s, 64)),
        listed: false,
        obtained_at: raw
            .get("obtainedAt")
            .and_then(|v| v.as_str())
            .and_then(|s| obtained_at_of(Some(s))),
        first_seen_at: None,
        left_home_at: None,
        captured_egg_id: raw
            .get("capturedEggId")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty() && s.chars().count() <= 512)
            .map(|s| s.to_string()),
        listing_opt_out: if raw.get("listingOptOut").and_then(|v| v.as_bool()) == Some(true) {
            Some(true)
        } else {
            None
        },
        auto_list_eligible: None,
        missing_from_capture: None,
        claim_pending: if raw.get("claimPending").and_then(|v| v.as_bool()) == Some(true) {
            Some(true)
        } else {
            None
        },
        claim_arrived_at: raw
            .get("claimArrivedAt")
            .and_then(finite)
            .filter(|n| *n > 0.0),
        claim_backup: claim_backup_of(raw.get("claimBackup")),
        chuanwo: None,
        birth_record_id: None,
        incubator_placed_at: None,
        hatch_remaining_seconds: None,
    })
}
/// 产线归一化：返回 (产线, 用于比对的虚拟蛋)。
pub fn normalize_line(
    value: &Value,
    owner: &str,
    id: &str,
) -> Result<(EggLine, WorkflowEgg), String> {
    let raw = record(value)?;
    let mut obj = raw.clone();
    obj.insert("id".into(), Value::String(format!("line:{}", id)));
    obj.insert("kind".into(), Value::String("ordinary".into()));
    let egg = normalize_egg(
        &Value::Object(obj),
        owner,
        &id_str(raw.get("gameAccountKey").unwrap_or(&Value::Null))?,
        false,
    )?;
    let mother_id = id_str(raw.get("motherId").unwrap_or(&Value::Null))?;
    let father_id = id_str(raw.get("fatherId").unwrap_or(&Value::Null))?;
    if mother_id == father_id {
        return Err("亲本不能是同一个体".into());
    }
    let mut line = EggLine {
        egg_game_id: egg.base.egg_game_id,
        nature: egg.base.nature.clone(),
        body: egg.base.body.clone(),
        voice: egg.base.voice.clone(),
        game_account_key: egg.game_account_key.clone(),
        mother_id: mother_id.clone(),
        father_id: father_id.clone(),
        green_parent_id: None,
        nature_chance: None,
        parents: None,
    };
    if let Some(gp) = raw
        .get("greenParentId")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        let gp = id_str(&Value::String(gp.to_string()))?;
        if gp != mother_id && gp != father_id {
            return Err("学院小窝亲本无效".into());
        }
        line.green_parent_id = Some(gp);
    }
    if let Some(chance) = raw
        .get("natureChance")
        .and_then(finite)
        .filter(|c| (0.0..=1.0).contains(c))
    {
        line.nature_chance = Some(chance);
    }
    if let Some(Value::Array(items)) = raw.get("parents") {
        if items.len() == 2 {
            let mut list = Vec::new();
            for item in items {
                let p = record(item)?;
                let pid = id_str(p.get("id").unwrap_or(&Value::Null))?;
                if (pid != mother_id && pid != father_id)
                    || p.get("gameId")
                        .and_then(safe_int)
                        .filter(|g| *g > 0)
                        .is_none()
                {
                    return Err("亲本信息无效".into());
                }
                let name = id_str(p.get("name").unwrap_or(&Value::Null))?;
                list.push(EggLineParent {
                    id: pid,
                    game_id: p.get("gameId").and_then(safe_int).unwrap() as f64,
                    name: slice_chars(&name, 80),
                    nature: p
                        .get("nature")
                        .and_then(|v| v.as_str())
                        .map(|s| slice_chars(s, 32))
                        .unwrap_or_default(),
                    body: p
                        .get("body")
                        .and_then(|v| v.as_str())
                        .filter(|b| is_demand_body(b))
                        .unwrap_or("")
                        .to_string(),
                    voice: p
                        .get("voice")
                        .and_then(|v| v.as_str())
                        .filter(|b| is_demand_voice(b))
                        .unwrap_or("")
                        .to_string(),
                });
            }
            if list[0].id == list[1].id {
                return Err("亲本信息重复".into());
            }
            line.parents = Some(list);
        }
    }
    Ok((line, egg))
}

fn bump_chance(state: &mut EggWorkflowState, account_id: &str, delta: i64) {
    let current = chance_of(Some(&state.chances), account_id);
    let next = EggChance {
        balance: (current.balance + delta * CHANCE_PER_TRADE).max(0),
        granted_total: current.granted_total,
        claimed_total: (current.claimed_total - delta * CHANCE_PER_TRADE).max(0),
    };
    state.chances.insert(account_id.to_string(), next);
}
fn release_gift_egg(state: &mut EggWorkflowState, gift: &EggGift) {
    if let Some(egg) = state
        .eggs
        .iter_mut()
        .find(|e| e.base.account_id == gift.giver_account_id && e.base.id == gift.egg_id)
    {
        egg.base.status = "available".into();
        egg.listed = gift.was_listed && can_circulate_egg(&egg.base);
    }
}
fn find_gift_idx(state: &EggWorkflowState, group_id: &str, id: &Value) -> Result<usize, String> {
    let gift_id = id_str(id)?;
    state
        .gifts
        .iter()
        .position(|g| g.id == gift_id && g.group_id == group_id)
        .ok_or_else(|| "送蛋记录不存在或数据已失效".into())
}
/// 送蛋三动作：gift-publish / gift-claim / gift-cancel。
pub fn apply_gift_action(
    previous: &EggWorkflowState,
    state: &mut EggWorkflowState,
    group_id: &str,
    actor: &str,
    action: &Map<String, Value>,
    now: f64,
) -> Result<(), String> {
    let typ = action.get("type").and_then(|v| v.as_str()).unwrap_or("");
    if typ == "gift-publish" {
        let id = id_str(action.get("id").unwrap_or(&Value::Null))?;
        if state.gifts.iter().any(|g| g.id == id) {
            return Err("送蛋编号重复".into());
        }
        let egg_id = id_str(action.get("eggId").unwrap_or(&Value::Null))?;
        let egg = state
            .eggs
            .iter()
            .find(|e| e.base.account_id == actor && e.base.id == egg_id)
            .cloned()
            .ok_or_else(|| "蛋不存在或不属于当前账号".to_string())?;
        if egg.base.location.clone().unwrap_or_else(|| "bag".into()) != "bag" {
            return Err("家园蛋不能送，先收进背包".into());
        }
        if !can_circulate_egg(&egg.base) {
            return Err("蛋已占用或为不可交换的异色/特殊蛋".into());
        }
        let note_val = action.get("note");
        if let Some(nv) = note_val {
            if !nv.is_null() {
                if !nv.is_string() || nv.as_str().unwrap().chars().count() > 60 {
                    return Err("说明最多 60 字".into());
                }
            }
        }
        let note = note_val
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let gift = EggGift {
            id: id.clone(),
            group_id: group_id.to_string(),
            giver_account_id: actor.to_string(),
            egg_id: egg.base.id.clone(),
            egg: egg.clone(),
            was_listed: egg.listed,
            note,
            status: "open".into(),
            claim_id: None,
            claimed_at: None,
            claimer_account_id: None,
            claim_game_account_key: None,
            completed_at: None,
            cancelled_at: None,
            released_at: None,
            abandon_count: None,
            last_nudge_at: None,
            created_at: now as i64,
        };
        if let Some(e) = state
            .eggs
            .iter_mut()
            .find(|e| e.base.account_id == actor && e.base.id == egg_id)
        {
            e.base.status = "reserved".into();
            e.listed = false;
        }
        state.gifts.push(gift);
        return Ok(());
    }
    let gi = find_gift_idx(state, group_id, action.get("id").unwrap_or(&Value::Null))?;
    if typ == "gift-claim" {
        let claim_id = id_str(action.get("claimId").unwrap_or(&Value::Null))?;
        let gift = &state.gifts[gi];
        if gift.status == "claimed"
            && gift.claimer_account_id.as_deref() == Some(actor)
            && gift.claim_id.as_deref() == Some(claim_id.as_str())
        {
            *state = previous.clone();
            return Ok(());
        }
        if let Some(blocked) =
            gift_claim_blocked_reason(&gift.status, &gift.giver_account_id, actor)
        {
            return Err(blocked);
        }
        let chance = chance_of(Some(&state.chances), actor);
        if chance.balance < 1 {
            return Err("免费领蛋次数不足，先换一单 +1 次".into());
        }
        let (giver, egg_id) = (
            state.gifts[gi].giver_account_id.clone(),
            state.gifts[gi].egg_id.clone(),
        );
        let Some(egg) = state
            .eggs
            .iter()
            .find(|e| e.base.account_id == giver && e.base.id == egg_id)
        else {
            return Err("这颗蛋已经不在广场上了".into());
        };
        if egg.base.status != "reserved" {
            return Err("这颗蛋已经不在广场上了".into());
        }
        bump_chance(state, actor, -1);
        let game_key = action.get("gameAccountKey");
        if let Some(gk) = game_key {
            if !gk.is_null() {
                let k = id_str(gk)?;
                state.gifts[gi].claim_game_account_key = Some(k);
            }
        }
        let gift = &mut state.gifts[gi];
        gift.status = "claimed".into();
        gift.claim_id = Some(claim_id);
        gift.claimed_at = Some(now as i64);
        gift.claimer_account_id = Some(actor.to_string());
        return Ok(());
    }
    // gift-cancel
    let giver = state.gifts[gi].giver_account_id.clone();
    if actor == giver {
        if state.gifts[gi].status == "cancelled" {
            *state = previous.clone();
            return Ok(());
        }
        if state.gifts[gi].status != "open" {
            return Err("这颗蛋已经被领走了，7 天后才能回收".into());
        }
        let gift = state.gifts[gi].clone();
        release_gift_egg(state, &gift);
        let g = &mut state.gifts[gi];
        g.status = "cancelled".into();
        g.cancelled_at = Some(now as i64);
        return Ok(());
    }
    if state.gifts[gi].claimer_account_id.as_deref() == Some(actor)
        && state.gifts[gi].status == "claimed"
    {
        bump_chance(state, actor, 1);
        let g = &mut state.gifts[gi];
        g.status = "open".into();
        g.released_at = Some(now as i64);
        g.abandon_count = Some(g.abandon_count.unwrap_or(0) + 1);
        g.claim_id = None;
        g.claimed_at = None;
        g.claimer_account_id = None;
        g.claim_game_account_key = None;
        return Ok(());
    }
    Err("无权撤回这颗送蛋".into())
}

fn same_egg(a: &EggRecord, b: &EggRecord) -> bool {
    a.id == b.id && a.account_id == b.account_id
}
fn cancel_proposed_for(state: &mut EggWorkflowState, demand_id: &str) {
    for t in state.trades.iter_mut() {
        if (t.demand_id == demand_id || t.return_demand_id.as_deref() == Some(demand_id))
            && t.status == "proposed"
        {
            t.status = "cancelled".into();
        }
    }
}
fn grant_chances(state: &mut EggWorkflowState, trade_idx: usize, now: f64) {
    let trade = state.trades[trade_idx].clone();
    let Some(receive) = trade.receive.as_ref() else {
        return;
    };
    if trade.legacy == Some(true) || trade.chance_granted == Some(true) {
        return;
    }
    let exchange_key = exchange_key_of(
        &trade.give.account_id,
        &trade.give.id,
        &receive.account_id,
        &receive.id,
    );
    let duplicated = state.trades.iter().enumerate().any(|(i, t)| {
        if i == trade_idx || t.chance_granted != Some(true) {
            return false;
        }
        let Some(r) = t.receive.as_ref() else {
            return false;
        };
        exchange_key_of(&t.give.account_id, &t.give.id, &r.account_id, &r.id) == exchange_key
    });
    if duplicated {
        state.trades[trade_idx].chance_suppressed = Some("egg-pair".into());
        return;
    }
    let pair = member_pair_key_of(&trade.supplier_account_id, &trade.demander_account_id);
    let within = state.trades.iter().enumerate().any(|(i, t)| {
        i != trade_idx
            && t.status == "done"
            && member_pair_key_of(&t.supplier_account_id, &t.demander_account_id) == pair
            && t.completed_at.unwrap_or(0.0) > now - PAIR_CHANCE_WINDOW_MS as f64
    });
    if within {
        state.trades[trade_idx].chance_suppressed = Some("pair-24h".into());
        return;
    }
    let mut chances: HashMap<String, EggChance> = state.chances.clone();
    for account_id in [&trade.supplier_account_id, &trade.demander_account_id] {
        let current = chance_of(Some(&chances), account_id);
        chances.insert(
            account_id.clone(),
            EggChance {
                balance: current.balance + CHANCE_PER_TRADE,
                granted_total: current.granted_total + CHANCE_PER_TRADE,
                claimed_total: current.claimed_total,
            },
        );
    }
    state.chances = chances;
    let t = &mut state.trades[trade_idx];
    t.chance_granted = Some(true);
    t.chance_granted_at = Some(now);
}
/// 结单：两侧确认齐（或老单单边）后 done、双方蛋 transferred、需求 +1、发次数。
pub fn finalize_trade(
    state: &mut EggWorkflowState,
    trade_idx: usize,
    now: f64,
) -> Result<(), String> {
    let trade = state.trades[trade_idx].clone();
    state.trades[trade_idx].status = "done".into();
    state.trades[trade_idx].completed_at = Some(now);
    let Some(di) = state.demands.iter().position(|d| d.id == trade.demand_id) else {
        return Err("需求不存在或数据已失效".into());
    };
    state.demands[di].fulfilled += 1;
    if let Some(rid) = trade.return_demand_id.clone() {
        let Some(ri) = state.demands.iter().position(|d| d.id == rid) else {
            return Err("换回的需求不存在".into());
        };
        state.demands[ri].fulfilled += 1;
        if state.demands[ri].fulfilled >= state.demands[ri].quantity {
            state.demands[ri].status = "fulfilled".into();
            cancel_proposed_for(state, &rid);
        }
    }
    let did = state.demands[di].id.clone();
    if state.demands[di].fulfilled >= state.demands[di].quantity {
        state.demands[di].status = "fulfilled".into();
        cancel_proposed_for(state, &did);
    }
    for egg in state.eggs.iter_mut() {
        if same_egg(&egg.base, &trade.give)
            || trade
                .receive
                .as_ref()
                .map(|r| same_egg(&egg.base, r))
                .unwrap_or(false)
        {
            egg.base.status = "transferred".into();
            egg.listed = false;
        }
    }
    grant_chances(state, trade_idx, now);
    Ok(())
}

fn same_egg_ref(a: &EggRecord, b: &EggRecord) -> bool {
    a.id == b.id && a.account_id == b.account_id
}
fn unchanged_rec(a: &EggRecord, b: &EggRecord) -> bool {
    a.egg_game_id == b.egg_game_id && a.nature == b.nature && a.body == b.body && a.voice == b.voice
}
fn own_idx(state: &EggWorkflowState, account_id: &str, id: &str) -> Result<usize, String> {
    state
        .eggs
        .iter()
        .position(|e| e.base.account_id == account_id && e.base.id == id)
        .ok_or_else(|| "蛋不存在或不属于当前账号".to_string())
}
fn ensure_available(egg: &EggRecord) -> Result<(), String> {
    if can_circulate_egg(egg) {
        Ok(())
    } else {
        Err("蛋已占用或为不可交换的异色/特殊蛋".into())
    }
}
fn demand_locked(state: &EggWorkflowState, id: &str) -> bool {
    state.trades.iter().any(|t| {
        (t.demand_id == id || t.return_demand_id.as_deref() == Some(id)) && t.status == "accepted"
    })
}
fn demand_idx(state: &EggWorkflowState, group_id: &str, id: &Value) -> Result<usize, String> {
    let did = id_str(id)?;
    state
        .demands
        .iter()
        .position(|d| d.id == did && d.group_id == group_id)
        .ok_or_else(|| "需求不存在或数据已失效".to_string())
}
fn num_value(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Some(Value::Bool(b)) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        _ => f64::NAN,
    }
}
/// 亲本窝位容量检查（原 TS checkParentCapacity）。
pub fn check_parent_capacity(
    state: &EggWorkflowState,
    trade: &WorkflowTrade,
) -> Result<(), String> {
    let existing: Vec<(String, EggLine, &'static str)> = state
        .trades
        .iter()
        .filter(|t| t.status == "accepted" && t.id != trade.id)
        .flat_map(trade_lines)
        .collect();
    for current in trade_lines(trade) {
        let peers: Vec<&EggLine> = existing
            .iter()
            .filter(|p| p.0 == current.0 && p.1.game_account_key == current.1.game_account_key)
            .map(|p| &p.1)
            .collect();
        let line = &current.1;
        let ids = [line.mother_id.clone(), line.father_id.clone()];
        if peers
            .iter()
            .any(|p| p.mother_id == line.mother_id && p.father_id == line.father_id)
        {
            return Err("亲本配对已被任务占用".into());
        }
        for id in &ids {
            if peers
                .iter()
                .filter(|p| p.mother_id == *id || p.father_id == *id)
                .count()
                >= 2
            {
                return Err("亲本最多参与两条配对".into());
            }
        }
        if let Some(academy) = peers.iter().find_map(|p| p.green_parent_id.as_ref()) {
            if let Some(gp) = &line.green_parent_id {
                if academy != gp {
                    return Err("该账号学院小窝已占用".into());
                }
            }
        }
        for p in &peers {
            if ids
                .iter()
                .any(|id| p.mother_id == *id || p.father_id == *id)
            {
                if p.green_parent_id.is_some() != line.green_parent_id.is_some() {
                    return Err("学院亲本不能同时用于普通配对".into());
                }
                if let Some(gp) = &line.green_parent_id {
                    if ids
                        .iter()
                        .any(|id| (p.mother_id == *id || p.father_id == *id) && id != gp)
                    {
                        return Err("学院配对方已占用".into());
                    }
                }
            }
        }
        let mut occupied = std::collections::HashSet::new();
        for p in &peers {
            occupied.insert(p.mother_id.clone());
            occupied.insert(p.father_id.clone());
        }
        for id in &ids {
            occupied.insert(id.clone());
        }
        if occupied.len() > 11 {
            return Err("该账号窝位不足".into());
        }
    }
    Ok(())
}

/// Structural edits for the direct JS APIs. Indices refer to the original rows,
/// except listed, which addresses the post-sync array.
#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockEdits {
    backfill: bool,
    replaced_keys: Vec<String>,
    touched_keys: Vec<String>,
    missing: Vec<usize>,
    kept: Vec<usize>,
    appended: Vec<WorkflowEgg>,
    listed: Vec<usize>,
    filled: Vec<(usize, String)>,
    watermarks: HashMap<String, f64>,
}

pub fn apply_stock(
    previous: &EggWorkflowState,
    actor: &str,
    input: &Value,
    typ: &str,
) -> Result<Option<(EggWorkflowState, StockEdits)>, String> {
    let action = record(input)?;
    let mut state = previous.clone();
    let mut trace = StockEdits::default();
    let key_of = |egg: &WorkflowEgg| {
        serde_json::to_string(&[&egg.base.account_id, &egg.base.id]).unwrap_or_default()
    };
    if typ == "stock-sync" {
        let key = id_str(action.get("gameAccountKey").unwrap_or(&Value::Null))?;
        let timestamp = match action.get("capturedAt") {
            Some(Value::Null) => 0.0,
            Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
            Some(Value::String(s)) => {
                let t = s.trim();
                if t.is_empty() {
                    0.0
                } else {
                    t.parse::<f64>().unwrap_or(f64::NAN)
                }
            }
            Some(Value::Bool(b)) => {
                if *b {
                    1.0
                } else {
                    0.0
                }
            }
            _ => f64::NAN,
        };
        let complete_opt = action.get("complete").and_then(|v| v.as_bool());
        let home_complete_opt = match action.get("homeComplete") {
            None => None,
            Some(Value::Bool(b)) => Some(*b),
            Some(_) => return Err("库存快照无效".into()),
        };
        let Some(Value::Array(egg_items)) = action.get("eggs") else {
            return Err("库存快照无效".into());
        };
        if !timestamp.is_finite()
            || timestamp < 0.0
            || complete_opt.is_none()
            || egg_items.len() > 2000
        {
            return Err("库存快照无效".into());
        }
        let complete_bag = complete_opt == Some(true);
        let complete_home = home_complete_opt == Some(true);
        let watermark = serde_json::to_string(&serde_json::json!([actor, key])).unwrap_or_default();
        let mut incoming: Vec<WorkflowEgg> = Vec::new();
        for e in egg_items {
            incoming.push(normalize_egg(e, actor, &key, true)?);
        }
        let mut seen = std::collections::HashSet::new();
        for e in &incoming {
            if !seen.insert(e.base.id.clone()) {
                return Err("库存实例重复".into());
            }
        }
        let old: Vec<WorkflowEgg> = state
            .eggs
            .iter()
            .filter(|e| e.base.account_id == actor && e.game_account_key == key)
            .cloned()
            .collect();
        let side_key = |side: &str| {
            serde_json::to_string(&serde_json::json!([actor, key, side])).unwrap_or_default()
        };
        let bag_key = side_key("bag");
        let home_key = side_key("home");
        let is_home = |e: &WorkflowEgg| e.base.location.as_deref().unwrap_or("bag") == "home";
        let side_time = |e: &WorkflowEgg| e.base.last_confirmed_at.unwrap_or(timestamp);
        let bag_time = {
            let vals: Vec<f64> = incoming
                .iter()
                .filter(|e| !is_home(e))
                .map(side_time)
                .collect();
            if !vals.is_empty() {
                vals.iter().cloned().fold(f64::NEG_INFINITY, f64::max)
            } else if complete_bag {
                timestamp
            } else {
                -1.0
            }
        };
        let home_time = {
            let vals: Vec<f64> = incoming
                .iter()
                .filter(|e| is_home(e))
                .map(side_time)
                .collect();
            if !vals.is_empty() {
                vals.iter().cloned().fold(f64::NEG_INFINITY, f64::max)
            } else if complete_home {
                timestamp
            } else {
                -1.0
            }
        };
        let prev_of = |k: &str| {
            state
                .watermarks
                .get(k)
                .or_else(|| state.watermarks.get(&watermark))
                .copied()
                .unwrap_or(-1.0)
        };
        let applied_bag = bag_time > prev_of(&bag_key);
        let applied_home = home_time > prev_of(&home_key);
        if !applied_bag && !applied_home {
            return Ok(None);
        }
        let side_applied = |e: &WorkflowEgg| {
            if is_home(e) {
                applied_home
            } else {
                applied_bag
            }
        };
        let side_complete = |e: &WorkflowEgg| {
            if is_home(e) {
                applied_home && complete_home
            } else {
                applied_bag && complete_bag
            }
        };
        // 继承旧记录上的状态与用户标注
        for egg in incoming.iter_mut() {
            if let Some(before) = old.iter().find(|e| e.base.id == egg.base.id) {
                egg.base.status = before.base.status.clone();
                if before.base.kind.as_deref() == Some("shiny")
                    || egg.base.kind.as_deref() == Some("shiny")
                {
                    egg.base.kind = Some("shiny".into());
                } else if before.base.kind.as_deref() == Some("special") {
                    egg.base.kind = before.base.kind.clone();
                }
                if egg.base.provenance == "unknown" || before.base.provenance == "self-bred" {
                    egg.base.provenance = before.base.provenance.clone();
                }
                if egg.base.kind.as_deref() == Some("shiny") && egg.base.special_category.is_none()
                {
                    egg.base.special_category = Some("shiny".into());
                } else if egg.base.special_category.is_none()
                    && (before.base.kind.as_deref() == Some("special")
                        || before.base.kind.as_deref() == Some("shiny"))
                {
                    egg.base.special_category = before.base.special_category.clone();
                }
                if before.base.label_source.as_deref() == Some("manual") {
                    egg.base.nature = before.base.nature.clone();
                    egg.base.body = before.base.body.clone();
                    egg.base.voice = before.base.voice.clone();
                    egg.base.green_nest = before.base.green_nest;
                    if before.base.parents.is_some() {
                        egg.base.parents = before.base.parents.clone();
                    }
                    if before.chuanwo == Some(true) {
                        egg.chuanwo = Some(true);
                    }
                    egg.base.label_source = Some("manual".into());
                    egg.base.confidence = "manual".into();
                } else {
                    if egg.base.nature.is_empty() {
                        egg.base.nature = before.base.nature.clone();
                    }
                    if egg.base.body == "unknown" {
                        egg.base.body = before.base.body.clone();
                    }
                    if egg.base.voice == "unknown" {
                        egg.base.voice = before.base.voice.clone();
                    }
                    if egg.base.green_nest.is_none() {
                        egg.base.green_nest = before.base.green_nest;
                    }
                }
                if egg.obtained_at.is_none() {
                    egg.obtained_at = before.obtained_at.clone();
                }
                if before.first_seen_at.is_some() {
                    egg.first_seen_at = before.first_seen_at;
                }
                if before.left_home_at.is_some() {
                    egg.left_home_at = before.left_home_at;
                }
                if egg.captured_egg_id.is_none() {
                    egg.captured_egg_id = before.captured_egg_id.clone();
                }
                if egg.listing_opt_out.is_none() && before.listing_opt_out == Some(true) {
                    egg.listing_opt_out = Some(true);
                }
                if before.auto_list_eligible == Some(true) {
                    egg.auto_list_eligible = Some(true);
                }
                if egg.base.parents.is_none() {
                    egg.base.parents = before.base.parents.clone();
                }
                if egg.base.height_cm.is_none() {
                    egg.base.height_cm = before.base.height_cm;
                }
                if egg.base.weight_grams.is_none() {
                    egg.base.weight_grams = before.base.weight_grams;
                }
                if egg.base.item_conf_id.is_none() {
                    egg.base.item_conf_id = before.base.item_conf_id;
                }
                let confirmed = egg
                    .base
                    .last_confirmed_at
                    .unwrap_or(0.0)
                    .max(before.base.last_confirmed_at.unwrap_or(0.0));
                if confirmed > 0.0 {
                    egg.base.last_confirmed_at = Some(confirmed);
                }
                egg.listed = before.listed && can_circulate_egg(&egg.base);
            } else {
                egg.auto_list_eligible = Some(true);
            }
            if egg.base.green_nest.is_none() && has_academy_parent_value(egg.base.parents.as_ref())
            {
                egg.base.green_nest = Some(true);
            }
        }
        incoming.sort_by_key(is_home);
        let accepted: Vec<WorkflowEgg> = incoming
            .iter()
            .filter(|e| side_applied(e))
            .cloned()
            .collect();
        let accepted_ids: std::collections::HashSet<String> =
            accepted.iter().map(|e| e.base.id.clone()).collect();
        trace.touched_keys.extend(accepted.iter().map(key_of));
        trace.replaced_keys.extend(
            old.iter()
                .filter(|e| accepted_ids.contains(&e.base.id))
                .map(key_of),
        );
        for (index, e) in state.eggs.iter_mut().enumerate() {
            if e.base.account_id == actor
                && e.game_account_key == key
                && side_applied(e)
                && side_complete(e)
                && !accepted_ids.contains(&e.base.id)
            {
                if e.missing_from_capture != Some(true) || e.listed {
                    trace.touched_keys.push(key_of(e));
                    trace.missing.push(index);
                }
                e.missing_from_capture = Some(true);
                e.listed = false;
            }
        }
        let keep = |e: &WorkflowEgg| {
            if !(e.base.account_id == actor && e.game_account_key == key) {
                return true;
            }
            if accepted_ids.contains(&e.base.id) {
                return false;
            }
            if !side_applied(e) {
                return true;
            }
            !side_complete(e) || e.base.status == "reserved" || e.base.status == "transferred"
        };
        trace.kept.extend(
            state
                .eggs
                .iter()
                .enumerate()
                .filter(|(_, e)| keep(e))
                .map(|(i, _)| i),
        );
        state.eggs.retain(keep);
        trace.appended = accepted.clone();
        state.eggs.extend(accepted);
        if applied_bag {
            state.watermarks.insert(bag_key, timestamp);
        }
        if applied_home {
            state.watermarks.insert(home_key, timestamp);
        }
        let listed = auto_list_stock(&state, actor, &key);
        for (idx, (a, b)) in state.eggs.iter().zip(&listed.eggs).enumerate() {
            if a.listed != b.listed {
                trace.listed.push(idx);
                trace.touched_keys.push(key_of(b));
            }
        }
        trace.watermarks = state.watermarks.clone();
        return Ok(Some((listed, trace)));
    }
    if typ == "stock-backfill" {
        let key = id_str(action.get("gameAccountKey").unwrap_or(&Value::Null))?;
        let Some(Value::Array(items)) = action.get("eggs") else {
            return Err("回填数量无效".into());
        };
        if items.len() > 2000 {
            return Err("回填数量无效".into());
        }
        trace.backfill = true;
        for value in items {
            let Some(item) = value.as_object() else {
                continue;
            };
            let id = match item.get("id").and_then(|v| v.as_str()) {
                Some(s) if !s.is_empty() && s.encode_utf16().count() <= 1024 => s.to_string(),
                _ => continue,
            };
            let Some(obtained) = obtained_at_of(item.get("obtainedAt").and_then(|v| v.as_str()))
            else {
                continue;
            };
            if let Some((index, egg)) = state.eggs.iter_mut().enumerate().find(|(_, e)| {
                e.base.account_id == actor && e.game_account_key == key && e.base.id == id
            }) {
                if egg.obtained_at.as_ref().is_some_and(|v| !v.is_empty())
                    || egg.base.location.as_deref().unwrap_or("bag") == "home"
                {
                    continue;
                }
                trace.filled.push((index, obtained.clone()));
                trace.touched_keys.push(key_of(egg));
                egg.obtained_at = Some(obtained);
            }
        }
        return Ok((!trace.filled.is_empty()).then_some((state, trace)));
    }
    Err("参数无效".into())
}

/// 执行一个工作流动作，返回新状态；任一校验失败抛错（不修改入参）。
pub fn apply_egg_action(
    previous: &EggWorkflowState,
    group_id: &str,
    actor: &str,
    input: &Value,
    now: f64,
) -> Result<EggWorkflowState, String> {
    let action = record(input)?;
    let typ = action.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let mut state = previous.clone();
    if matches!(typ, "stock-sync" | "stock-backfill") {
        return Ok(apply_stock(previous, actor, input, typ)?
            .map(|v| v.0)
            .unwrap_or_else(|| previous.clone()));
    }
    if typ == "line-sync" {
        let Some(Value::Array(items)) = action.get("lines") else {
            return Err("产线数量无效".into());
        };
        if items.len() > 1024 {
            return Err("产线数量无效".into());
        }
        let mut lines: Vec<PublishedEggLine> = Vec::new();
        for raw in items {
            let item = record(raw)?;
            let id = id_str(item.get("id").unwrap_or(&Value::Null))?;
            let (line, _egg) = normalize_line(&Value::Object(item.clone()), actor, &id)?;
            lines.push(PublishedEggLine {
                line,
                id,
                account_id: actor.to_string(),
            });
        }
        let mut seen = std::collections::HashSet::new();
        for l in &lines {
            if !seen.insert(l.id.clone()) {
                return Err("产线标识重复".into());
            }
        }
        let mut kept: Vec<PublishedEggLine> = state
            .lines
            .unwrap_or_default()
            .into_iter()
            .filter(|l| l.account_id != actor)
            .collect();
        kept.extend(lines);
        state.lines = Some(kept);
        return Ok(state);
    }
    if typ == "publish-batch" {
        let Some(Value::Array(items)) = action.get("demands") else {
            return Err("每批请选择1至50项需求".into());
        };
        if items.is_empty() || items.len() > 50 {
            return Err("每批请选择1至50项需求".into());
        }
        let mut next = state.clone();
        for d in items {
            next = apply_egg_action(
                &next,
                group_id,
                actor,
                &serde_json::json!({"type": "publish", "demand": d}),
                now,
            )?;
        }
        return Ok(next);
    }
    if typ == "gift-publish" || typ == "gift-claim" || typ == "gift-cancel" {
        apply_gift_action(previous, &mut state, group_id, actor, action, now)?;
        return Ok(state);
    }
    if typ == "claim-egg"
        || typ == "claim-dismiss"
        || typ == "claim-split"
        || typ == "label-parents"
    {
        let egg_id = id_str(action.get("id").unwrap_or(&Value::Null))?;
        let ei = own_idx(&state, actor, &egg_id)?;
        if typ == "claim-dismiss" {
            if state.eggs[ei].claim_pending != Some(true) {
                return Err("只有待认领的家蛋可以作废".into());
            }
            state.eggs.remove(ei);
            return Ok(state);
        }
        if typ == "claim-split" {
            let Some(bag_id) = state.eggs[ei].captured_egg_id.clone() else {
                return Err("这颗蛋没有认领记录".into());
            };
            if state
                .eggs
                .iter()
                .any(|e| e.base.account_id == actor && e.base.id == bag_id)
            {
                return Err("背包蛋已经存在".into());
            }
            let source = state.eggs[ei].clone();
            let backup = source.claim_backup.clone();
            let mut bag = source.clone();
            bag.base.id = bag_id.clone();
            bag.base.body = "unknown".into();
            bag.base.voice = "unknown".into();
            bag.base.provenance = "unknown".into();
            bag.base.confidence = "unknown".into();
            bag.base.label_source = Some("unknown".into());
            bag.base.parents = None;
            bag.base.green_nest = None;
            bag.captured_egg_id = None;
            bag.claim_pending = None;
            bag.claim_backup = None;
            bag.claim_arrived_at = Some(now);
            bag.base.status = "available".into();
            bag.listed = false;
            bag.base.location = Some("bag".into());
            let mut home = source;
            home.base.nature = backup
                .as_ref()
                .map(|b| b.nature.clone())
                .unwrap_or_default();
            home.base.body = backup
                .as_ref()
                .map(|b| b.body.clone())
                .unwrap_or_else(|| "unknown".into());
            home.base.voice = backup
                .as_ref()
                .map(|b| b.voice.clone())
                .unwrap_or_else(|| "unknown".into());
            home.obtained_at = None;
            home.base.height_cm = None;
            home.base.weight_grams = None;
            home.base.item_conf_id = None;
            home.captured_egg_id = None;
            home.claim_backup = None;
            home.claim_arrived_at = None;
            home.claim_pending = Some(true);
            home.listed = false;
            home.base.location = Some("home".into());
            state.eggs[ei] = home;
            state.eggs.push(bag);
            for ids in state.orders.values_mut() {
                ids.retain(|id| *id != bag_id);
            }
            return Ok(state);
        }
        if typ == "label-parents" {
            let has_parents_arg = action.contains_key("parents");
            let next_parents: Value = if has_parents_arg {
                parents_of(action.get("parents"))?.ok_or_else(|| "亲本信息无效".to_string())?
            } else {
                let mother = parent_info_of(action.get("mother").unwrap_or(&Value::Null))?;
                let father = parent_info_of(action.get("father").unwrap_or(&Value::Null))?;
                if mother.get("id") == father.get("id") {
                    return Err("父母不能是同一只".into());
                }
                serde_json::json!({"mother": mother, "fathers": [father], "confirmed": false})
            };
            if action.contains_key("greenNest")
                && !action
                    .get("greenNest")
                    .map(|v| v.is_boolean())
                    .unwrap_or(false)
            {
                return Err("绿窝标注无效".into());
            }
            let green_arg = action.get("greenNest").and_then(|v| v.as_bool());
            if action.contains_key("chuanwo")
                && !action
                    .get("chuanwo")
                    .map(|v| v.is_boolean())
                    .unwrap_or(false)
            {
                return Err("串窝标注无效".into());
            }
            let chuan_arg = action.get("chuanwo").and_then(|v| v.as_bool());
            let egg = &mut state.eggs[ei];
            let academy = has_academy_parent_value(Some(&next_parents));
            egg.base.parents = Some(next_parents);
            egg.base.label_source = Some("manual".into());
            egg.base.confidence = "manual".into();
            if let Some(g) = green_arg {
                egg.base.green_nest = Some(g);
            } else if egg.base.green_nest.is_none() {
                egg.base.green_nest = Some(academy);
            }
            if chuan_arg == Some(true) {
                egg.chuanwo = Some(true);
            } else if chuan_arg == Some(false) {
                egg.chuanwo = None;
            }
            return Ok(state);
        }
        // claim-egg
        let bag_id = id_str(action.get("capturedEggId").unwrap_or(&Value::Null))?;
        let egg = state.eggs[ei].clone();
        if egg.claim_pending != Some(true) || egg.base.location.as_deref() != Some("home") {
            return Err("只有待认领的家蛋可以认领".into());
        }
        let bi = state
            .eggs
            .iter()
            .position(|e| e.base.account_id == actor && e.base.id == bag_id)
            .ok_or_else(|| "要认领的背包蛋不存在".to_string())?;
        let bag = state.eggs[bi].clone();
        if bag.base.location.as_deref().unwrap_or("bag") != "bag" {
            return Err("只能认领背包里的蛋".into());
        }
        if egg.base.egg_game_id != bag.base.egg_game_id {
            return Err("物种不一致，不能认领".into());
        }
        if egg.base.status != "available" || bag.base.status != "available" {
            return Err("蛋正在换蛋中，先取消任务再认领".into());
        }
        let mut merged = egg.clone();
        merged.base.nature = if !bag.base.nature.is_empty() {
            bag.base.nature.clone()
        } else {
            egg.base.nature.clone()
        };
        merged.base.body = if bag.base.body != "unknown" {
            bag.base.body.clone()
        } else {
            egg.base.body.clone()
        };
        merged.base.voice = if bag.base.voice != "unknown" {
            bag.base.voice.clone()
        } else {
            egg.base.voice.clone()
        };
        merged.base.kind = bag.base.kind.clone().or(egg.base.kind.clone());
        merged.base.special_category = bag
            .base
            .special_category
            .clone()
            .or(egg.base.special_category.clone());
        merged.obtained_at = bag.obtained_at.clone().or(egg.obtained_at.clone());
        merged.base.height_cm = bag.base.height_cm.or(egg.base.height_cm);
        merged.base.weight_grams = bag.base.weight_grams.or(egg.base.weight_grams);
        merged.base.item_conf_id = bag.base.item_conf_id.or(egg.base.item_conf_id);
        merged.base.location = Some("bag".into());
        merged.base.status = bag.base.status.clone();
        merged.listed = false;
        merged.captured_egg_id = Some(bag_id.clone());
        merged.claim_pending = None;
        merged.claim_arrived_at = None;
        merged.missing_from_capture = None;
        merged.claim_backup = Some(ClaimBackup {
            nature: egg.base.nature.clone(),
            body: egg.base.body.clone(),
            voice: egg.base.voice.clone(),
        });
        let confirmed = egg
            .base
            .last_confirmed_at
            .unwrap_or(0.0)
            .max(bag.base.last_confirmed_at.unwrap_or(0.0));
        merged.base.last_confirmed_at = if confirmed > 0.0 {
            Some(confirmed)
        } else {
            None
        };
        let merged_key = merged.game_account_key.clone();
        state.eggs[ei] = merged;
        if let Some(pos) = state
            .eggs
            .iter()
            .position(|e| e.base.account_id == actor && e.base.id == bag_id)
        {
            state.eggs.remove(pos);
        }
        for ids in state.orders.values_mut() {
            ids.retain(|id| *id != bag_id);
        }
        return Ok(auto_list_stock(&state, actor, &merged_key));
    }

    if typ == "list" || typ == "label" || typ == "label-many" {
        if typ == "list" {
            let egg_id = id_str(action.get("id").unwrap_or(&Value::Null))?;
            let ei = own_idx(&state, actor, &egg_id)?;
            let Some(listed) = action.get("listed").and_then(|v| v.as_bool()) else {
                return Err("挂出状态无效".into());
            };
            if listed {
                ensure_available(&state.eggs[ei].base)?;
            }
            let egg = &mut state.eggs[ei];
            egg.listed = listed;
            if listed {
                egg.listing_opt_out = None;
            } else {
                egg.listing_opt_out = Some(true);
            }
        } else {
            let nature = match action.get("nature").and_then(|v| v.as_str()) {
                Some(n) if n.chars().count() <= 32 => n.to_string(),
                _ => return Err("标注无效".into()),
            };
            let body = action.get("body").and_then(|v| v.as_str()).unwrap_or("");
            let voice = action.get("voice").and_then(|v| v.as_str()).unwrap_or("");
            if !is_demand_body(body) || !is_demand_voice(voice) {
                return Err("标注无效".into());
            }
            if let Some(g) = action.get("greenNest") {
                if !g.is_boolean() {
                    return Err("绿窝标注无效".into());
                }
            }
            if typ == "label" {
                let mut next_parents: Option<Value> = None;
                if action.contains_key("parents") {
                    next_parents = Some(
                        parents_of(action.get("parents"))?
                            .ok_or_else(|| "亲本信息无效".to_string())?,
                    );
                }
                if let Some(c) = action.get("chuanwo") {
                    if !c.is_boolean() {
                        return Err("串窝标注无效".into());
                    }
                }
                let chuan_arg = action.get("chuanwo").and_then(|v| v.as_bool());
                let egg_id = id_str(action.get("id").unwrap_or(&Value::Null))?;
                let ei = own_idx(&state, actor, &egg_id)?;
                ensure_available(&state.eggs[ei].base)?;
                let egg = &mut state.eggs[ei];
                egg.base.nature = nature;
                egg.base.body = body.to_string();
                egg.base.voice = voice.to_string();
                let green_arg = action.get("greenNest").and_then(|v| v.as_bool());
                if let Some(g) = green_arg {
                    egg.base.green_nest = Some(g);
                }
                egg.base.confidence = "manual".into();
                egg.base.label_source = Some("manual".into());
                if let Some(np) = next_parents {
                    let academy = has_academy_parent_value(Some(&np));
                    egg.base.parents = Some(np);
                    if green_arg.is_none() && egg.base.green_nest.is_none() {
                        egg.base.green_nest = Some(academy);
                    }
                }
                if chuan_arg == Some(true) {
                    egg.chuanwo = Some(true);
                } else if chuan_arg == Some(false) {
                    egg.chuanwo = None;
                }
            } else {
                let gid = action
                    .get("eggGameId")
                    .and_then(safe_int)
                    .filter(|g| *g > 0)
                    .ok_or_else(|| "蛋物种无效".to_string())?;
                let role: Option<String> = if action.contains_key("gameAccountKey")
                    && !action
                        .get("gameAccountKey")
                        .map(|v| v.is_null())
                        .unwrap_or(true)
                {
                    Some(id_str(
                        action.get("gameAccountKey").unwrap_or(&Value::Null),
                    )?)
                } else {
                    None
                };
                let matched: Vec<usize> = state
                    .eggs
                    .iter()
                    .enumerate()
                    .filter(|(_, e)| {
                        e.base.account_id == actor
                            && e.base.egg_game_id == gid
                            && role
                                .as_ref()
                                .map(|r| &e.game_account_key == r)
                                .unwrap_or(true)
                    })
                    .map(|(i, _)| i)
                    .collect();
                if matched.is_empty() {
                    return Err("同类蛋不存在".into());
                }
                let id_filter: Option<std::collections::HashSet<String>> =
                    if let Some(ids_val) = action.get("ids") {
                        let Some(Value::Array(arr)) = Some(ids_val) else {
                            return Err("标注范围无效".into());
                        };
                        if arr.len() > 2000 {
                            return Err("标注范围无效".into());
                        }
                        let mut set = std::collections::HashSet::new();
                        for id in arr {
                            match id.as_str() {
                                Some(s) if !s.is_empty() && s.chars().count() <= 1024 => {
                                    set.insert(s.to_string());
                                }
                                _ => return Err("标注范围无效".into()),
                            }
                        }
                        Some(set)
                    } else {
                        None
                    };
                let editable: Vec<usize> = matched
                    .into_iter()
                    .filter(|i| {
                        can_circulate_egg(&state.eggs[*i].base)
                            && id_filter
                                .as_ref()
                                .map(|s| s.contains(&state.eggs[*i].base.id))
                                .unwrap_or(true)
                    })
                    .collect();
                if editable.is_empty() {
                    return Ok(previous.clone());
                }
                for i in editable {
                    let egg = &mut state.eggs[i];
                    egg.base.nature = nature.clone();
                    egg.base.body = body.to_string();
                    egg.base.voice = voice.to_string();
                    egg.base.confidence = "manual".into();
                    egg.base.label_source = Some("manual".into());
                }
            }
        }
        return Ok(state);
    }
    if typ == "publish" || typ == "edit" {
        let draft = record(action.get("demand").unwrap_or(&Value::Null))?;
        let did = id_str(draft.get("id").unwrap_or(&Value::Null))?;
        let old_idx: Option<usize> = if typ == "edit" {
            Some(demand_idx(&state, group_id, &Value::String(did.clone()))?)
        } else {
            None
        };
        if let Some(oi) = old_idx {
            let old = &state.demands[oi];
            if old.demander_account_id != actor
                || old.status != "open"
                || demand_locked(&state, &old.id)
            {
                return Err("需求已被接单或无权调整".into());
            }
        }
        let nat_vals: Vec<String> = match draft.get("natures") {
            Some(Value::Array(arr)) => arr
                .iter()
                .filter_map(|n| n.as_str().map(|s| s.to_string()))
                .collect(),
            _ => Vec::new(),
        };
        let input = crate::egg_matching::DemandInput {
            id: did.clone(),
            group_id: group_id.to_string(),
            demander_account_id: actor.to_string(),
            egg_game_id: {
                let n = num_value(draft.get("eggGameId"));
                if n.is_finite() && n.fract() == 0.0 {
                    n as i64
                } else {
                    0
                }
            },
            natures: nat_vals,
            body: draft
                .get("body")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            voice: draft
                .get("voice")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            quantity: {
                let n = num_value(draft.get("quantity"));
                if n.is_finite() && n.fract() == 0.0 {
                    n as i64
                } else {
                    0
                }
            },
            fulfilled: Some(old_idx.map(|i| state.demands[i].fulfilled).unwrap_or(0)),
            green_nest: if draft.get("greenNest").and_then(|v| v.as_bool()) == Some(true) {
                Some(true)
            } else {
                None
            },
        };
        let demand = crate::egg_matching::create_with_options(
            &input,
            &action["demand"],
            old_idx.map(|i| &state.demands[i]),
        )?;
        if old_idx.is_none() && state.demands.iter().any(|d| d.id == demand.id) {
            return Err("需求编号重复".into());
        }
        if state
            .demands
            .iter()
            .filter(|d| d.demander_account_id == actor && d.status == "open")
            .count()
            >= 500
        {
            return Err("进行中需求过多".into());
        }
        if let Some(oi) = old_idx {
            let old = state.demands[oi].clone();
            if demand.quantity <= old.fulfilled {
                return Err("需求数量不能低于已收数量".into());
            }
            state.demands[oi] = demand.clone();
            for t in state.trades.iter_mut() {
                if (t.demand_id == old.id || t.return_demand_id.as_deref() == Some(old.id.as_str()))
                    && t.status == "proposed"
                {
                    t.status = "cancelled".into();
                }
            }
        } else {
            state.demands.push(demand);
        }
        return Ok(state);
    }
    if typ == "withdraw" {
        let di = demand_idx(&state, group_id, action.get("id").unwrap_or(&Value::Null))?;
        let demand = state.demands[di].clone();
        if demand.demander_account_id != actor
            || demand.status != "open"
            || demand_locked(&state, &demand.id)
        {
            return Err("需求已被接单或无权撤回".into());
        }
        state.demands[di].status = "withdrawn".into();
        for t in state.trades.iter_mut() {
            if (t.demand_id == demand.id
                || t.return_demand_id.as_deref() == Some(demand.id.as_str()))
                && t.status == "proposed"
            {
                t.status = "cancelled".into();
            }
        }
        return Ok(state);
    }
    if typ == "propose" || typ == "request" {
        let di = demand_idx(
            &state,
            group_id,
            action.get("demandId").unwrap_or(&Value::Null),
        )?;
        let demand = state.demands[di].clone();
        let requesting = typ == "request";
        let supplier = if requesting {
            id_str(action.get("supplierAccountId").unwrap_or(&Value::Null))?
        } else {
            actor.to_string()
        };
        if demand.status != "open"
            || supplier == demand.demander_account_id
            || (requesting && actor != demand.demander_account_id)
        {
            return Err("需求已关闭或无权发起".into());
        }
        let id = id_str(action.get("id").unwrap_or(&Value::Null))?;
        if state.trades.iter().any(|t| t.id == id) {
            return Err("任务编号重复".into());
        }
        let mut return_line: Option<EggLine> = None;
        let receive: EggRecord;
        let rl_id_val = action.get("returnLineId");
        let rl_id_truthy = truthy(rl_id_val);
        if truthy(action.get("returnLine")) || rl_id_truthy {
            let published: Option<PublishedEggLine> = if rl_id_truthy {
                let lid = id_str(rl_id_val.unwrap_or(&Value::Null))?;
                state
                    .lines
                    .clone()
                    .unwrap_or_default()
                    .into_iter()
                    .find(|l| l.id == lid && l.account_id == demand.demander_account_id)
            } else {
                None
            };
            if rl_id_truthy && published.is_none() {
                return Err("对方产线已停止共享".into());
            }
            if !requesting && published.is_none() {
                return Err("只能选择对方已共享的产线".into());
            }
            let source: Value = if let Some(p) = &published {
                serde_json::to_value(p).unwrap_or(Value::Null)
            } else {
                action.get("returnLine").cloned().unwrap_or(Value::Null)
            };
            let (line, egg) = normalize_line(
                &source,
                &demand.demander_account_id,
                &format!("{}:return", id),
            )?;
            return_line = Some(line);
            receive = egg.base;
        } else {
            let rec_id = id_str(action.get("receiveId").unwrap_or(&Value::Null))?;
            let ri = own_idx(&state, &demand.demander_account_id, &rec_id)?;
            ensure_available(&state.eggs[ri].base)?;
            if !requesting && !state.eggs[ri].listed {
                return Err("对方尚未挂出这颗蛋".into());
            }
            receive = state.eggs[ri].base.clone();
        }
        let mut line: Option<EggLine> = None;
        let give: EggRecord;
        let l_id_val = action.get("lineId");
        let l_id_truthy = truthy(l_id_val);
        if truthy(action.get("line")) || l_id_truthy {
            let published: Option<PublishedEggLine> = if l_id_truthy {
                let lid = id_str(l_id_val.unwrap_or(&Value::Null))?;
                state
                    .lines
                    .clone()
                    .unwrap_or_default()
                    .into_iter()
                    .find(|l| l.id == lid && l.account_id == supplier)
            } else {
                None
            };
            if l_id_truthy && published.is_none() {
                return Err("对方产线已停止共享".into());
            }
            if requesting && published.is_none() {
                return Err("只能选择对方已共享的产线".into());
            }
            let source: Value = if let Some(p) = &published {
                serde_json::to_value(p).unwrap_or(Value::Null)
            } else {
                action.get("line").cloned().unwrap_or(Value::Null)
            };
            let (ln, egg) = normalize_line(&source, &supplier, &id)?;
            if demand.green_nest == Some(true) && ln.green_parent_id.is_none() {
                return Err("请选择学院小窝里的亲本".into());
            }
            line = Some(ln);
            give = egg.base;
        } else {
            let gid = id_str(action.get("giveId").unwrap_or(&Value::Null))?;
            let gi = own_idx(&state, &supplier, &gid)?;
            ensure_available(&state.eggs[gi].base)?;
            if requesting && !state.eggs[gi].listed {
                return Err("供给已停止挂出".into());
            }
            give = state.eggs[gi].base.clone();
        }
        if !can_match_demand(
            &demand,
            give.egg_game_id,
            &give.nature,
            &give.body,
            &give.voice,
        ) {
            return Err("提供的蛋不符合需求".into());
        }
        let mut return_demand_id: Option<String> = None;
        if truthy(action.get("returnDemandId")) {
            let ri = demand_idx(
                &state,
                group_id,
                action.get("returnDemandId").unwrap_or(&Value::Null),
            )?;
            let back = state.demands[ri].clone();
            if back.demander_account_id != supplier
                || back.status != "open"
                || !can_match_demand(
                    &back,
                    receive.egg_game_id,
                    &receive.nature,
                    &receive.body,
                    &receive.voice,
                )
            {
                return Err("换回的蛋不符合对方需求".into());
            }
            if return_line.as_ref().is_some()
                && back.green_nest == Some(true)
                && return_line
                    .as_ref()
                    .and_then(|l| l.green_parent_id.as_ref())
                    .is_none()
            {
                return Err("换回产线需要学院小窝亲本".into());
            }
            return_demand_id = Some(back.id);
        }
        let trade_type = if line.is_some() || return_line.is_some() {
            "custom"
        } else {
            "spot"
        };
        let trade = WorkflowTrade {
            id: id.clone(),
            group_id: group_id.to_string(),
            demand_id: demand.id.clone(),
            supplier_account_id: supplier.clone(),
            demander_account_id: demand.demander_account_id.clone(),
            initiator_account_id: Some(actor.to_string()),
            return_demand_id,
            give,
            receive: Some(receive),
            line,
            return_line,
            line_offer_id: action
                .get("lineId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
            return_line_offer_id: action
                .get("returnLineId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
            trade_type: trade_type.to_string(),
            status: "proposed".into(),
            placed: false,
            return_placed: Some(false),
            created_at: now,
            ..Default::default()
        };
        state.trades.push(trade);
        return Ok(state);
    }
    if typ == "order" {
        let Some(Value::Array(items)) = action.get("ids") else {
            return Err("排序无效".into());
        };
        let mut ordered: Vec<String> = Vec::new();
        for item in items {
            let Some(id) = item.as_str() else {
                return Err("排序无效".into());
            };
            if !state.trades.iter().any(|t| {
                t.id == id && (t.supplier_account_id == actor || t.demander_account_id == actor)
            }) {
                return Err("排序无效".into());
            }
            if !ordered.iter().any(|x| x == id) {
                ordered.push(id.to_string());
            }
        }
        let key = serde_json::to_string(actor).unwrap_or_default();
        state.orders.insert(key, ordered);
        return Ok(state);
    }
    // The TS find callback validates the id only when at least one trade exists.
    if state.trades.is_empty() {
        return Err("任务不存在或无权操作".into());
    }
    let trade_id = id_str(action.get("id").unwrap_or(&Value::Null))?;
    let Some(ti) = state.trades.iter().position(|t| t.id == trade_id) else {
        return Err("任务不存在或无权操作".into());
    };
    {
        let t = &state.trades[ti];
        if t.group_id != group_id
            || !(t.supplier_account_id == actor || t.demander_account_id == actor)
        {
            return Err("任务不存在或无权操作".into());
        }
    }
    let di = demand_idx(
        &state,
        group_id,
        &Value::String(state.trades[ti].demand_id.clone()),
    )?;
    if typ == "remind" {
        let t = &state.trades[ti];
        if t.status == "done" || t.status == "cancelled" {
            return Err("任务已结束".into());
        }
        if let Some(at) = t.reminder_at {
            if now - at < 1_800_000.0 {
                return Err("已经催过，半小时后再试".into());
            }
        }
        state.trades[ti].reminder_at = Some(now);
        state.trades[ti].reminder_by = Some(actor.to_string());
    } else if typ == "accept" {
        let trade = state.trades[ti].clone();
        let expected =
            if trade.initiator_account_id.as_deref() == Some(trade.demander_account_id.as_str()) {
                trade.supplier_account_id.clone()
            } else {
                trade.demander_account_id.clone()
            };
        if actor != expected {
            return Err("仅对方可以接受".into());
        }
        if trade.status == "accepted" {
            return Ok(previous.clone());
        }
        let demand = state.demands[di].clone();
        let has_cap = |d: &crate::egg_matching::EggDemand| {
            d.status == "open"
                && d.fulfilled
                    + (state
                        .trades
                        .iter()
                        .filter(|t| {
                            t.status == "accepted"
                                && (t.demand_id == d.id
                                    || t.return_demand_id.as_deref() == Some(d.id.as_str()))
                        })
                        .count() as i64)
                    < d.quantity
        };
        let mut back_demand_ok = true;
        if let Some(rid) = &trade.return_demand_id {
            back_demand_ok = state
                .demands
                .iter()
                .find(|d| &d.id == rid)
                .map(|d| has_cap(d))
                .unwrap_or(false);
        }
        if trade.status != "proposed"
            || !has_cap(&demand)
            || (trade.return_demand_id.is_some() && !back_demand_ok)
        {
            return Err("需求已满或任务不能接受".into());
        }
        let offers: Vec<(Option<String>, String, Option<EggLine>)> = vec![
            (
                trade.line_offer_id.clone(),
                trade.supplier_account_id.clone(),
                trade.line.clone(),
            ),
            (
                trade.return_line_offer_id.clone(),
                trade.demander_account_id.clone(),
                trade.return_line.clone(),
            ),
        ];
        for (offer_id, owner, line) in offers {
            if let Some(oid) = offer_id {
                if !oid.is_empty() {
                    let current = state
                        .lines
                        .clone()
                        .unwrap_or_default()
                        .into_iter()
                        .find(|l| l.account_id == owner && l.id == oid);
                    let Some(cur) = current else {
                        return Err("产线已调整，请重新发起".into());
                    };
                    let val = serde_json::to_value(&cur).unwrap_or(Value::Null);
                    let normalized = normalize_line(&val, &owner, "compare")?.0;
                    if Some(&normalized) != line.as_ref() {
                        return Err("产线已调整，请重新发起".into());
                    }
                }
            }
        }
        if trade.return_line.is_none() {
            if let Some(rec) = &trade.receive {
                let bi = own_idx(&state, &trade.demander_account_id, &rec.id)?;
                ensure_available(&state.eggs[bi].base)?;
                if trade.initiator_account_id.as_deref() != Some(trade.demander_account_id.as_str())
                    && !state.eggs[bi].listed
                {
                    return Err("换回的蛋已停止挂出".into());
                }
                if !unchanged_rec(&state.eggs[bi].base, rec) {
                    return Err("换回库存属性已变化，请重新发起".into());
                }
                if let Some(rid) = &trade.return_demand_id {
                    let rd = state
                        .demands
                        .iter()
                        .find(|d| &d.id == rid)
                        .cloned()
                        .ok_or_else(|| "需求不存在或数据已失效".to_string())?;
                    if !can_match_demand_egg(&rd, &state.eggs[bi].base) {
                        return Err("换回的蛋不符合需求".into());
                    }
                }
                state.eggs[bi].base.status = "reserved".into();
                state.eggs[bi].listed = false;
            }
        }
        if trade.line.is_none() && trade.legacy != Some(true) {
            let gi = own_idx(&state, &trade.supplier_account_id, &trade.give.id)?;
            ensure_available(&state.eggs[gi].base)?;
            if trade.initiator_account_id.as_deref() == Some(trade.demander_account_id.as_str())
                && !state.eggs[gi].listed
            {
                return Err("供给已停止挂出".into());
            }
            let give = &state.eggs[gi].base;
            if !can_match_demand(
                &demand,
                give.egg_game_id,
                &give.nature,
                &give.body,
                &give.voice,
            ) || !unchanged_rec(give, &trade.give)
            {
                return Err("库存属性已变化".into());
            }
            state.eggs[gi].base.status = "reserved".into();
            state.eggs[gi].listed = false;
        }
        check_parent_capacity(&state, &state.trades[ti])?;
        state.trades[ti].status = "accepted".into();
    } else if typ == "place" {
        let trade = state.trades[ti].clone();
        if trade.status != "accepted" {
            return Err("任务尚未接受".into());
        }
        if actor == trade.supplier_account_id
            && (trade.line.is_some() || trade.legacy == Some(true))
        {
            state.trades[ti].placed = true;
        } else if actor == trade.demander_account_id && trade.return_line.is_some() {
            state.trades[ti].return_placed = Some(true);
        } else {
            return Err("仅现孵方可标记上窝".into());
        }
    } else if typ == "allocate" {
        let trade = state.trades[ti].clone();
        if trade.status != "accepted" {
            return Err("任务尚未接受".into());
        }
        let supplier = actor == trade.supplier_account_id;
        let line_ok = if supplier {
            trade.line.is_some()
        } else {
            trade.return_line.is_some()
        };
        let placed_ok = if supplier {
            trade.placed
        } else {
            trade.return_placed == Some(true)
        };
        if !line_ok || !placed_ok {
            return Err("请先完成当前现孵上窝".into());
        }
        let egg_id = id_str(action.get("eggId").unwrap_or(&Value::Null))?;
        let ei = own_idx(&state, actor, &egg_id)?;
        ensure_available(&state.eggs[ei].base)?;
        let expected = if supplier {
            trade.give.clone()
        } else {
            trade
                .receive
                .clone()
                .ok_or_else(|| "任务尚未接受".to_string())?
        };
        let tmp = crate::egg_matching::EggDemand {
            budget_points: None,
            notify_enabled: None,
            id: String::new(),
            group_id: String::new(),
            demander_account_id: String::new(),
            egg_game_id: expected.egg_game_id,
            natures: if !expected.nature.is_empty() {
                vec![expected.nature.clone()]
            } else {
                Vec::new()
            },
            body: if expected.body == "unknown" {
                String::new()
            } else {
                expected.body.clone()
            },
            voice: if expected.voice == "unknown" {
                String::new()
            } else {
                expected.voice.clone()
            },
            quantity: 1,
            fulfilled: 0,
            status: "open".into(),
            green_nest: None,
        };
        if !can_match_demand_egg(&tmp, &state.eggs[ei].base) {
            return Err("现蛋不符合约定条件".into());
        }
        let prior = if supplier {
            trade.give_egg_id.clone()
        } else {
            trade.return_egg_id.clone()
        };
        if let Some(pid) = prior {
            if let Some(pi) = state
                .eggs
                .iter()
                .position(|e| e.base.account_id == actor && e.base.id == pid)
            {
                if state.eggs[pi].base.status == "reserved" {
                    state.eggs[pi].base.status = "available".into();
                }
            }
        }
        state.eggs[ei].base.status = "reserved".into();
        state.eggs[ei].listed = false;
        let picked = state.eggs[ei].base.clone();
        if supplier {
            state.trades[ti].give = picked.clone();
            state.trades[ti].give_egg_id = Some(picked.id.clone());
        } else {
            state.trades[ti].receive = Some(picked.clone());
            state.trades[ti].return_egg_id = Some(picked.id.clone());
        }
        state
            .eggs
            .retain(|e| !(e.base.status == "available" && e.missing_from_capture == Some(true)));
    } else if typ == "receive" || typ == "confirm-return" {
        let from_demander = typ == "receive";
        let trade = state.trades[ti].clone();
        if from_demander {
            if actor != trade.demander_account_id {
                return Err("仅需求方可以确认收到".into());
            }
        } else if actor != trade.supplier_account_id {
            return Err("仅换出方可以确认收到".into());
        }
        if trade.status == "done" {
            return Ok(previous.clone());
        }
        if trade.status != "accepted" {
            return Err("任务尚未接受".into());
        }
        if ((trade.line.is_some() || trade.legacy == Some(true)) && !trade.placed)
            || (trade.return_line.is_some() && trade.return_placed != Some(true))
        {
            return Err("现孵任务尚未上窝".into());
        }
        let has_give_egg = trade
            .give_egg_id
            .as_deref()
            .map(|s| !s.is_empty())
            .unwrap_or(false);
        let has_return_egg = trade
            .return_egg_id
            .as_deref()
            .map(|s| !s.is_empty())
            .unwrap_or(false);
        if (trade.line.is_some() && !has_give_egg)
            || (trade.return_line.is_some() && !has_return_egg)
        {
            return Err("请现孵方先分配现蛋".into());
        }
        let legacy_single = trade.receive.is_none() || trade.legacy == Some(true);
        if !from_demander && legacy_single {
            return Err("老任务没有换回的蛋，无需确认".into());
        }
        if from_demander {
            if trade.give_confirmed_at.is_some() {
                return Ok(previous.clone());
            }
            state.trades[ti].give_confirmed_at = Some(now);
        } else {
            if trade.return_confirmed_at.is_some() {
                return Ok(previous.clone());
            }
            state.trades[ti].return_confirmed_at = Some(now);
        }
        let t = &state.trades[ti];
        if legacy_single || (t.give_confirmed_at.is_some() && t.return_confirmed_at.is_some()) {
            let _ = di;
            finalize_trade(&mut state, ti, now)?;
        }
    } else if typ == "cancel" {
        let trade = state.trades[ti].clone();
        if trade.status == "done" {
            return Err("已完成任务不可取消".into());
        }
        let half_done = trade.give_confirmed_at.is_some() || trade.return_confirmed_at.is_some();
        state.trades[ti].status = "cancelled".into();
        let active_trades: Vec<WorkflowTrade> = state
            .trades
            .iter()
            .filter(|t| t.status == "accepted")
            .cloned()
            .collect();
        for egg in state.eggs.iter_mut() {
            let hits_give = same_egg_ref(&egg.base, &trade.give);
            let hits_receive = trade
                .receive
                .as_ref()
                .map(|r| same_egg_ref(&egg.base, r))
                .unwrap_or(false);
            if !(hits_give || hits_receive) {
                continue;
            }
            if half_done {
                egg.base.status = "transferred".into();
                egg.listed = false;
                continue;
            }
            if egg.base.status == "reserved"
                && !active_trades.iter().any(|t| {
                    same_egg_ref(&egg.base, &t.give)
                        || t.receive
                            .as_ref()
                            .map(|r| same_egg_ref(&egg.base, r))
                            .unwrap_or(false)
                })
            {
                egg.base.status = "available".into();
            }
        }
        state.eggs.retain(|egg| {
            !(egg.base.status == "available" && egg.missing_from_capture == Some(true))
        });
    } else {
        return Err("不支持的操作".into());
    }
    Ok(state)
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|x| x != 0.0 && !x.is_nan()).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(a)) => !a.is_empty(),
        Some(Value::Object(o)) => !o.is_empty(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn apply(
        state: &EggWorkflowState,
        actor: &str,
        action: Value,
        now: f64,
    ) -> Result<EggWorkflowState, String> {
        apply_egg_action(state, "g1", actor, &action, now)
    }
    fn egg_json(id: &str, extra: Value) -> Value {
        let mut o = serde_json::Map::new();
        o.insert("id".into(), json!(id));
        o.insert("eggGameId".into(), json!(1));
        o.insert("nature".into(), json!("开朗"));
        o.insert("body".into(), json!("大块头"));
        o.insert("voice".into(), json!("婉转声"));
        o.insert("obtainedAt".into(), json!("2026-01-01T10:00:00Z"));
        o.insert("weightGrams".into(), json!(1200));
        o.insert("heightCm".into(), json!(30));
        if let Value::Object(extra) = extra {
            for (k, v) in extra {
                o.insert(k, v);
            }
        }
        Value::Object(o)
    }
    fn stock(key: &str, t: f64, complete: bool, eggs: Vec<Value>) -> Value {
        json!({"type": "stock-sync", "gameAccountKey": key, "capturedAt": t, "complete": complete, "eggs": eggs})
    }
    fn demand_json(id: &str, qty: i64) -> Value {
        json!({"id": id, "eggGameId": 1, "natures": ["开朗"], "body": "大块头", "voice": "婉转声", "quantity": qty})
    }

    #[test]
    fn stock_activity_compat_and_side_order() {
        let rows = vec![
            egg_json("home", json!({"gameAccountKey":"k","location":"home"})),
            egg_json(
                "bag",
                json!({"gameAccountKey":"k","itemConfId":420009,"kind":"special","specialCategory":"activity"}),
            ),
        ];
        let next = apply(&empty_egg_workflow(), "A", stock("k", 20., true, rows), 20.).unwrap();
        assert_eq!(next.eggs[0].base.id, "bag");
        assert_eq!(next.eggs[0].base.kind.as_deref(), Some("shiny"));
        assert_eq!(next.eggs[0].base.special_category.as_deref(), Some("shiny"));
    }

    #[test]
    fn stock_sync_accepts_inherits_and_watermark() {
        let s = empty_egg_workflow();
        let mut s = apply(
            &s,
            "A",
            stock(
                "k1",
                100.0,
                true,
                vec![egg_json("e1", json!({"gameAccountKey": "k1"}))],
            ),
            100.0,
        )
        .unwrap();
        let e = &s.eggs[0];
        assert_eq!(e.base.id, "e1");
        assert_eq!(e.base.location.as_deref(), Some("bag"));
        assert_eq!(e.auto_list_eligible, Some(true));
        assert!(e.listed);
        assert_eq!(e.obtained_at.as_deref(), Some("2026-01-01T10:00:00Z"));
        assert!(s
            .watermarks
            .contains_key(&serde_json::to_string(&json!(["A", "k1", "bag"])).unwrap()));
        // 旧快照被水位拒绝
        let rejected = apply(&s, "A", stock("k1", 50.0, true, vec![]), 50.0).unwrap();
        assert_eq!(rejected, s);
        // 新快照完整但缺蛋：标 missing 并下架
        let s2 = apply(&s, "A", stock("k1", 200.0, true, vec![]), 200.0).unwrap();
        assert!(s2.eggs.is_empty());
        assert_eq!(
            s2.watermarks
                .get(&serde_json::to_string(&json!(["A", "k1", "bag"])).unwrap())
                .copied(),
            Some(200.0)
        );
        // 手动标注后采集不覆盖属性，并保留 manual 来源
        let mut s3 = s.clone();
        s3 = apply(&s3, "A", json!({"type": "label", "id": "e1", "nature": "固执", "body": "小不点", "voice": "粗嗓门"}), 110.0).unwrap();
        let mut incoming = egg_json(
            "e1",
            json!({"gameAccountKey": "k1", "nature": "开朗", "body": "大块头", "voice": "婉转声"}),
        );
        incoming["provenance"] = json!("external");
        let s4 = apply(&s3, "A", stock("k1", 300.0, true, vec![incoming]), 300.0).unwrap();
        let e4 = &s4.eggs[0];
        assert_eq!(e4.base.nature, "固执");
        assert_eq!(e4.base.body, "小不点");
        assert_eq!(e4.base.voice, "粗嗓门");
        assert_eq!(e4.base.label_source.as_deref(), Some("manual"));
        assert_eq!(e4.base.confidence, "manual");
        // 不合法快照
        assert!(apply(&s, "A", json!({"type": "stock-sync", "gameAccountKey": "k1", "capturedAt": -1, "complete": true, "eggs": []}), 1.0).is_err());
        assert_eq!(apply(&s, "A", json!({"type": "stock-sync", "gameAccountKey": "k1", "capturedAt": 10, "complete": true, "eggs": [egg_json("x", json!({"gameAccountKey":"k1"})), egg_json("x", json!({"gameAccountKey":"k1"}))]}), 10.0).unwrap_err(), "库存实例重复");
    }

    #[test]
    fn spot_trade_full_lifecycle_and_chances() {
        let mut s = empty_egg_workflow();
        s = apply(
            &s,
            "A",
            stock(
                "ka",
                100.0,
                true,
                vec![egg_json("a1", json!({"gameAccountKey": "ka"}))],
            ),
            100.0,
        )
        .unwrap();
        s = apply(
            &s,
            "B",
            stock(
                "kb",
                100.0,
                true,
                vec![egg_json("b1", json!({"gameAccountKey": "kb"}))],
            ),
            100.0,
        )
        .unwrap();
        s = apply(
            &s,
            "B",
            json!({"type": "publish", "demand": demand_json("d1", 1)}),
            101.0,
        )
        .unwrap();
        assert_eq!(s.demands.len(), 1);
        let proposed = apply(&s, "A", json!({"type": "propose", "id": "t1", "demandId": "d1", "giveId": "a1", "receiveId": "b1"}), 102.0).unwrap();
        let t = &proposed.trades[0];
        assert_eq!(t.status, "proposed");
        assert_eq!(t.trade_type, "spot");
        assert_eq!(t.initiator_account_id.as_deref(), Some("A"));
        assert!(apply(&proposed, "A", json!({"type": "propose", "id": "t1", "demandId": "d1", "giveId": "a1", "receiveId": "b1"}), 102.0).is_err());
        let accepted = apply(&proposed, "B", json!({"type": "accept", "id": "t1"}), 103.0).unwrap();
        assert_eq!(accepted.trades[0].status, "accepted");
        assert_eq!(
            accepted
                .eggs
                .iter()
                .find(|e| e.base.id == "a1")
                .unwrap()
                .base
                .status,
            "reserved"
        );
        assert_eq!(
            accepted
                .eggs
                .iter()
                .find(|e| e.base.id == "b1")
                .unwrap()
                .base
                .status,
            "reserved"
        );
        let half = apply(
            &accepted,
            "B",
            json!({"type": "receive", "id": "t1"}),
            104.0,
        )
        .unwrap();
        assert_eq!(half.trades[0].give_confirmed_at, Some(104.0));
        assert_eq!(half.trades[0].status, "accepted");
        assert!(apply(
            &accepted,
            "A",
            json!({"type": "confirm-return", "id": "t1"}),
            104.0
        )
        .is_ok());
        let done = apply(
            &half,
            "A",
            json!({"type": "confirm-return", "id": "t1"}),
            105.0,
        )
        .unwrap();
        assert_eq!(done.trades[0].status, "done");
        assert_eq!(done.trades[0].chance_granted, Some(true));
        assert_eq!(done.trades[0].chance_granted_at, Some(105.0));
        assert_eq!(done.demands[0].status, "fulfilled");
        assert_eq!(done.demands[0].fulfilled, 1);
        assert_eq!(
            done.eggs
                .iter()
                .find(|e| e.base.id == "a1")
                .unwrap()
                .base
                .status,
            "transferred"
        );
        assert_eq!(
            done.eggs
                .iter()
                .find(|e| e.base.id == "b1")
                .unwrap()
                .base
                .status,
            "transferred"
        );
        let ca = chance_of(Some(&done.chances), "A");
        let cb = chance_of(Some(&done.chances), "B");
        assert_eq!((ca.balance, ca.granted_total), (1, 1));
        assert_eq!((cb.balance, cb.granted_total), (1, 1));
        // 重复确认是空操作
        assert_eq!(
            apply(&done, "B", json!({"type": "receive", "id": "t1"}), 106.0).unwrap(),
            done
        );
    }

    #[test]
    fn gift_lifecycle() {
        let mut s = empty_egg_workflow();
        s = apply(
            &s,
            "A",
            stock(
                "ka",
                100.0,
                true,
                vec![egg_json("a1", json!({"gameAccountKey": "ka"}))],
            ),
            100.0,
        )
        .unwrap();
        let g = apply(
            &s,
            "A",
            json!({"type": "gift-publish", "id": "gift1", "eggId": "a1", "note": " 送一颗  "}),
            101.0,
        )
        .unwrap();
        assert_eq!(g.gifts[0].status, "open");
        assert_eq!(g.gifts[0].note.as_deref(), Some("送一颗"));
        assert!(g.gifts[0].was_listed);
        assert_eq!(g.eggs[0].base.status, "reserved");
        assert!(!g.eggs[0].listed);
        assert_eq!(
            apply(
                &g,
                "B",
                json!({"type": "gift-claim", "id": "gift1", "claimId": "c1"}),
                102.0
            )
            .unwrap_err(),
            "免费领蛋次数不足，先换一单 +1 次"
        );
        let mut funded = g.clone();
        funded.chances.insert(
            "B".into(),
            EggChance {
                balance: 1,
                granted_total: 1,
                claimed_total: 0,
            },
        );
        let claimed = apply(
            &funded,
            "B",
            json!({"type": "gift-claim", "id": "gift1", "claimId": "c1", "gameAccountKey": "kb"}),
            103.0,
        )
        .unwrap();
        assert_eq!(claimed.gifts[0].status, "claimed");
        assert_eq!(claimed.gifts[0].claimer_account_id.as_deref(), Some("B"));
        assert_eq!(
            claimed.gifts[0].claim_game_account_key.as_deref(),
            Some("kb")
        );
        assert_eq!(chance_of(Some(&claimed.chances), "B").balance, 0);
        assert_eq!(
            apply(
                &claimed,
                "B",
                json!({"type": "gift-claim", "id": "gift1", "claimId": "c1"}),
                103.0
            )
            .unwrap(),
            claimed
        );
        assert!(apply(
            &claimed,
            "A",
            json!({"type": "gift-cancel", "id": "gift1"}),
            104.0
        )
        .is_err());
        assert!(apply(
            &claimed,
            "C",
            json!({"type": "gift-cancel", "id": "gift1"}),
            104.0
        )
        .is_err());
        let abandoned = apply(
            &claimed,
            "B",
            json!({"type": "gift-cancel", "id": "gift1"}),
            105.0,
        )
        .unwrap();
        assert_eq!(abandoned.gifts[0].status, "open");
        assert_eq!(abandoned.gifts[0].abandon_count, Some(1));
        assert_eq!(chance_of(Some(&abandoned.chances), "B").balance, 1);
        let cancelled = apply(
            &abandoned,
            "A",
            json!({"type": "gift-cancel", "id": "gift1"}),
            106.0,
        )
        .unwrap();
        assert_eq!(cancelled.gifts[0].status, "cancelled");
        assert_eq!(cancelled.eggs[0].base.status, "available");
        assert!(cancelled.eggs[0].listed);
    }

    #[test]
    fn labels_listing_and_many() {
        let mut s = empty_egg_workflow();
        s = apply(
            &s,
            "A",
            stock(
                "ka",
                100.0,
                true,
                vec![
                    egg_json("e1", json!({"gameAccountKey": "ka"})),
                    egg_json("e2", json!({"gameAccountKey": "ka"})),
                ],
            ),
            100.0,
        )
        .unwrap();
        assert!(s.eggs.iter().all(|e| e.listed));
        let off = apply(
            &s,
            "A",
            json!({"type": "list", "id": "e1", "listed": false}),
            101.0,
        )
        .unwrap();
        let e1 = off.eggs.iter().find(|e| e.base.id == "e1").unwrap();
        assert!(!e1.listed);
        assert_eq!(e1.listing_opt_out, Some(true));
        assert_eq!(
            apply(
                &off,
                "A",
                json!({"type": "list", "id": "e1", "listed": "yes"}),
                101.0
            )
            .unwrap_err(),
            "挂出状态无效"
        );
        let on = apply(
            &off,
            "A",
            json!({"type": "list", "id": "e1", "listed": true}),
            102.0,
        )
        .unwrap();
        assert!(on.eggs.iter().find(|e| e.base.id == "e1").unwrap().listed);
        assert_eq!(
            on.eggs
                .iter()
                .find(|e| e.base.id == "e1")
                .unwrap()
                .listing_opt_out,
            None
        );
        assert_eq!(apply(&on, "A", json!({"type": "label", "id": "e1", "nature": "开朗", "body": "未知", "voice": "婉转声"}), 103.0).unwrap_err(), "标注无效");
        let labeled = apply(&on, "A", json!({"type": "label", "id": "e1", "nature": "开朗", "body": "小不点", "voice": "粗嗓门", "greenNest": true}), 103.0).unwrap();
        let e = labeled.eggs.iter().find(|e| e.base.id == "e1").unwrap();
        assert_eq!(e.base.body, "小不点");
        assert_eq!(e.base.green_nest, Some(true));
        assert_eq!(e.base.confidence, "manual");
        let many = apply(&labeled, "A", json!({"type": "label-many", "eggGameId": 1, "gameAccountKey": "ka", "nature": "固执", "body": "大块头", "voice": "婉转声"}), 104.0).unwrap();
        assert!(many.eggs.iter().all(|e| e.base.nature == "固执"));
        assert_eq!(
            many.eggs
                .iter()
                .find(|e| e.base.id == "e1")
                .unwrap()
                .base
                .green_nest,
            Some(true)
        );
        assert_eq!(apply(&many, "A", json!({"type": "label-many", "eggGameId": 1, "gameAccountKey": "none", "nature": "固执", "body": "大块头", "voice": "婉转声"}), 105.0).unwrap_err(), "同类蛋不存在");
        assert_eq!(apply(&many, "A", json!({"type": "label-many", "eggGameId": 1, "gameAccountKey": "ka", "nature": "固执", "body": "大块头", "voice": "婉转声", "ids": ["missing"]}), 105.0).unwrap(), many);
    }

    #[test]
    fn demand_publish_edit_withdraw_and_order_remind() {
        let s = empty_egg_workflow();
        let s = apply(&s, "A", json!({"type": "publish-batch", "demands": [demand_json("d1", 2), demand_json("d2", 1)]}), 1.0).unwrap();
        assert_eq!(s.demands.len(), 2);
        assert_eq!(s.demands[0].status, "open");
        assert_eq!(
            apply(
                &s,
                "A",
                json!({"type": "publish", "demand": demand_json("d1", 1)}),
                2.0
            )
            .unwrap_err(),
            "需求编号重复"
        );
        let mut edited = demand_json("d1", 3);
        edited["natures"] = json!(["开朗", "开朗", "固执"]);
        let e = apply(&s, "A", json!({"type": "edit", "demand": edited}), 3.0).unwrap();
        assert_eq!(e.demands[0].quantity, 3);
        assert_eq!(e.demands[0].natures, vec!["开朗", "固执"]);
        assert_eq!(
            apply(
                &e,
                "A",
                json!({"type": "edit", "demand": demand_json("d1", 0)}),
                4.0
            )
            .unwrap_err(),
            "需求数量无效"
        );
        assert_eq!(
            apply(&e, "B", json!({"type": "withdraw", "id": "d1"}), 4.0).unwrap_err(),
            "需求已被接单或无权撤回"
        );
        assert_eq!(
            apply(&e, "B", json!({"type": "withdraw", "id": "missing"}), 4.0).unwrap_err(),
            "需求不存在或数据已失效"
        );
        let w = apply(&e, "A", json!({"type": "withdraw", "id": "d2"}), 5.0).unwrap();
        assert_eq!(w.demands[1].status, "withdrawn");
        let o = apply(&w, "A", json!({"type": "order", "ids": ["t9"]}), 6.0).unwrap_err();
        assert_eq!(o, "排序无效");
    }

    #[test]
    fn line_sync_and_validation() {
        let s = empty_egg_workflow();
        let line = json!({"id": "L1", "gameAccountKey": "g1", "eggGameId": 1, "nature": "开朗", "body": "大块头", "voice": "婉转声", "motherId": "m1", "fatherId": "f1", "greenParentId": "m1", "natureChance": 0.5, "parents": [{"id": "m1", "gameId": 10, "name": "母", "nature": "开朗", "body": "大块头", "voice": "婉转声"}, {"id": "f1", "gameId": 11, "name": "父", "nature": "固执"}]});
        let s = apply(
            &s,
            "A",
            json!({"type": "line-sync", "lines": [line.clone()]}),
            1.0,
        )
        .unwrap();
        let lines = s.lines.clone().unwrap();
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].id, "L1");
        assert_eq!(lines[0].account_id, "A");
        assert_eq!(lines[0].line.green_parent_id.as_deref(), Some("m1"));
        assert_eq!(lines[0].line.parents.as_ref().unwrap().len(), 2);
        assert_eq!(
            apply(
                &s,
                "A",
                json!({"type": "line-sync", "lines": [line.clone(), line.clone()]}),
                2.0
            )
            .unwrap_err(),
            "产线标识重复"
        );
        let bad = json!({"id": "L2", "gameAccountKey": "g1", "eggGameId": 1, "motherId": "m1", "fatherId": "m1"});
        assert_eq!(
            apply(&s, "A", json!({"type": "line-sync", "lines": [bad]}), 2.0).unwrap_err(),
            "亲本不能是同一个体"
        );
        let replace = apply(&s, "A", json!({"type": "line-sync", "lines": []}), 3.0).unwrap();
        assert!(replace.lines.unwrap().is_empty());
    }

    #[test]
    fn claim_split_and_label_parents() {
        let mut s = empty_egg_workflow();
        s = apply(
            &s,
            "A",
            stock(
                "ka",
                100.0,
                true,
                vec![egg_json("bag1", json!({"gameAccountKey": "ka"}))],
            ),
            100.0,
        )
        .unwrap();
        let egg = s.eggs[0].clone();
        let mut home = egg.clone();
        home.base.id = "home1".into();
        home.base.location = Some("home".into());
        home.captured_egg_id = Some("bag1".into());
        home.claim_pending = Some(true);
        home.listed = false;
        home.base.nature = "".into();
        home.base.body = "unknown".into();
        home.base.voice = "unknown".into();
        home.claim_backup = Some(ClaimBackup {
            nature: "开朗".into(),
            body: "大块头".into(),
            voice: "婉转声".into(),
        });
        s.eggs.push(home);
        assert_eq!(
            apply(
                &s,
                "A",
                json!({"type": "claim-dismiss", "id": "bag1"}),
                101.0
            )
            .unwrap_err(),
            "只有待认领的家蛋可以作废"
        );
        s.eggs.retain(|e| e.base.id != "bag1");
        let split = apply(
            &s,
            "A",
            json!({"type": "claim-split", "id": "home1"}),
            102.0,
        )
        .unwrap();
        let home_after = split.eggs.iter().find(|e| e.base.id == "home1").unwrap();
        let bag_after = split.eggs.iter().find(|e| e.base.id == "bag1").unwrap();
        assert_eq!(home_after.base.body, "大块头");
        assert_eq!(home_after.base.nature, "开朗");
        assert_eq!(home_after.claim_pending, Some(true));
        assert_eq!(home_after.listed, false);
        assert_eq!(bag_after.base.body, "unknown");
        assert_eq!(bag_after.base.label_source.as_deref(), Some("unknown"));
        assert_eq!(bag_after.claim_arrived_at, Some(102.0));
        // 用同 id 再拆一次：背包蛋已存在
        assert_eq!(
            apply(
                &split,
                "A",
                json!({"type": "claim-split", "id": "home1"}),
                103.0
            )
            .unwrap_err(),
            "这颗蛋没有认领记录"
        );
        // label-parents
        let mother =
            json!({"id": "m1", "gameId": 10, "name": "母", "nature": "开朗", "academy": true});
        let father = json!({"id": "f1", "gameId": 11, "name": "父", "nature": "固执"});
        let lp = apply(
            &split,
            "A",
            json!({"type": "label-parents", "id": "home1", "mother": mother, "father": father}),
            104.0,
        )
        .unwrap();
        let h = lp.eggs.iter().find(|e| e.base.id == "home1").unwrap();
        assert_eq!(h.base.label_source.as_deref(), Some("manual"));
        assert_eq!(h.base.green_nest, Some(true));
        assert_eq!(h.chuanwo, None);
        assert!(apply(
            &split,
            "A",
            json!({"type": "label-parents", "id": "home1", "mother": mother, "father": mother}),
            105.0
        )
        .is_err());
        assert!(
            apply(
                &split,
                "A",
                json!({"type": "label-parents", "id": "home1", "parents": null}),
                105.0
            )
            .unwrap_err()
                == "亲本信息无效"
        );
        assert!(apply(&split, "A", json!({"type": "label-parents", "id": "home1", "mother": mother, "father": father, "greenNest": null}), 105.0).is_err());
        assert!(apply(&split, "A", json!({"type": "label-parents", "id": "home1", "mother": mother, "father": father, "chuanwo": null}), 105.0).is_err());
        assert_eq!(
            apply(
                &split,
                "A",
                json!({"type": "claim-dismiss", "id": "home1"}),
                105.0
            )
            .unwrap()
            .eggs
            .len(),
            1
        );
    }

    #[test]
    fn accept_rejects_when_inventory_changed_and_cancel_releases() {
        let mut s = empty_egg_workflow();
        s = apply(
            &s,
            "A",
            stock(
                "ka",
                100.0,
                true,
                vec![egg_json("a1", json!({"gameAccountKey": "ka"}))],
            ),
            100.0,
        )
        .unwrap();
        s = apply(
            &s,
            "B",
            stock(
                "kb",
                100.0,
                true,
                vec![egg_json("b1", json!({"gameAccountKey": "kb"}))],
            ),
            100.0,
        )
        .unwrap();
        s = apply(
            &s,
            "B",
            json!({"type": "publish", "demand": demand_json("d1", 1)}),
            101.0,
        )
        .unwrap();
        let p = apply(&s, "A", json!({"type": "propose", "id": "t1", "demandId": "d1", "giveId": "a1", "receiveId": "b1"}), 102.0).unwrap();
        let changed = apply(&p, "B", json!({"type": "label", "id": "b1", "nature": "固执", "body": "小不点", "voice": "粗嗓门"}), 103.0).unwrap();
        assert_eq!(
            apply(&changed, "B", json!({"type": "accept", "id": "t1"}), 104.0).unwrap_err(),
            "换回库存属性已变化，请重新发起"
        );
        let acc = apply(&p, "B", json!({"type": "accept", "id": "t1"}), 104.0).unwrap();
        assert_eq!(
            apply(&acc, "A", json!({"type": "place", "id": "t1"}), 105.0).unwrap_err(),
            "仅现孵方可标记上窝"
        );
        let cancel = apply(&acc, "A", json!({"type": "cancel", "id": "t1"}), 106.0).unwrap();
        assert_eq!(cancel.trades[0].status, "cancelled");
        assert_eq!(
            cancel
                .eggs
                .iter()
                .find(|e| e.base.id == "a1")
                .unwrap()
                .base
                .status,
            "available"
        );
        assert_eq!(
            cancel
                .eggs
                .iter()
                .find(|e| e.base.id == "b1")
                .unwrap()
                .base
                .status,
            "available"
        );
        let rem = apply(&acc, "A", json!({"type": "remind", "id": "t1"}), 107.0).unwrap();
        assert_eq!(rem.trades[0].reminder_at, Some(107.0));
        assert_eq!(
            apply(&rem, "A", json!({"type": "remind", "id": "t1"}), 108.0).unwrap_err(),
            "已经催过，半小时后再试"
        );
        assert!(apply(
            &rem,
            "A",
            json!({"type": "remind", "id": "t1"}),
            107.0 + 1_800_000.0
        )
        .is_ok());
    }
}
