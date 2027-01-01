//! 生蛋记录（移植自 `src/shared/birthLog.ts`）。
use crate::egg_parent_info::{is_green_nest_egg, merge_parents_info, parents_info, EggLabelIndex};
use crate::egg_patrol::{PatrolEgg, PatrolObservation, PatrolTask};
use crate::egg_workflow::{EggParentsInfo, EggWorkflowState};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BirthRecord {
    pub id: String,
    pub account_id: String,
    pub game_account_key: String,
    pub egg_game_id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actor_id: Option<String>,
    pub nest_key: String,
    pub parents: EggParentsInfo,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub green_nest: Option<bool>,
    pub first_seen_at: f64,
    pub last_confirmed_at: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub taken_at: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub taken_at_source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub taken_at_approx: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_egg_id: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HomeEggBirthInput {
    pub account_id: String,
    pub game_account_key: String,
    pub egg_game_id: i64,
    pub egg: PatrolEgg,
    pub now: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HomeEggBirthOptions {
    pub min_confirm_refresh_ms: Option<f64>,
}

fn js_json_number(value: f64) -> String {
    if value.is_finite() && value.fract() == 0.0 && value.abs() <= 9007199254740991.0 {
        format!("{}", value as i64)
    } else {
        serde_json::to_string(&value).unwrap_or_else(|_| "null".into())
    }
}

pub fn record_birth_from_home_egg(
    previous: &EggWorkflowState,
    input: &HomeEggBirthInput,
    index: Option<&EggLabelIndex>,
    options: Option<&HomeEggBirthOptions>,
) -> EggWorkflowState {
    let egg = &input.egg;
    let parents = parents_info(egg, index);
    let green_nest = is_green_nest_egg(egg, parents.as_ref());
    let log = previous.birth_log.clone().unwrap_or_default();
    let current_position = log.iter().position(|record| {
        record.account_id == input.account_id
            && record.game_account_key == input.game_account_key
            && record.taken_at.is_none()
            && ((record.actor_id.is_some()
                && record.actor_id.as_deref() == Some(egg.actor_id.as_str()))
                || (record.nest_key == egg.nest_id && record.egg_game_id == input.egg_game_id))
    });

    let Some(position) = current_position else {
        // 与 JS `JSON.stringify([gameAccountKey, actorId, now])` 对齐：末尾是数字。
        let id = format!(
            "birth:[{},{},{}]",
            serde_json::to_string(&input.game_account_key).unwrap_or_default(),
            serde_json::to_string(&egg.actor_id).unwrap_or_default(),
            js_json_number(input.now)
        );
        let record = BirthRecord {
            id,
            account_id: input.account_id.clone(),
            game_account_key: input.game_account_key.clone(),
            egg_game_id: input.egg_game_id,
            actor_id: Some(egg.actor_id.clone()),
            nest_key: egg.nest_id.clone(),
            green_nest: Some(green_nest),
            parents: parents.unwrap_or_default(),
            first_seen_at: input.now,
            last_confirmed_at: input.now,
            ..Default::default()
        };
        let mut log_with_closed = log
            .into_iter()
            .map(|existing| {
                if existing.account_id == input.account_id
                    && existing.game_account_key == input.game_account_key
                    && existing.taken_at.is_none()
                    && existing.nest_key == egg.nest_id
                    && existing.egg_game_id != input.egg_game_id
                {
                    let mut closed = existing;
                    closed.taken_at = Some(input.now);
                    closed.taken_at_source = Some("patrol".into());
                    closed.taken_at_approx = Some(true);
                    closed
                } else {
                    existing
                }
            })
            .collect::<Vec<_>>();
        log_with_closed.push(record);
        let mut state = previous.clone();
        state.birth_log = Some(log_with_closed);
        return state;
    };

    let current = log[position].clone();
    let min_refresh = options
        .and_then(|o| o.min_confirm_refresh_ms)
        .unwrap_or(0.0);
    let refresh_due = min_refresh <= 0.0 || input.now - current.last_confirmed_at >= min_refresh;
    let merged_parents = merge_parents_info(Some(&current.parents), parents.as_ref());
    let mut next = current.clone();
    next.first_seen_at = if current.first_seen_at > 0.0 {
        current.first_seen_at
    } else {
        input.now
    };
    next.last_confirmed_at = if refresh_due {
        current.last_confirmed_at.max(input.now)
    } else {
        current.last_confirmed_at
    };
    if current.actor_id.is_none() && !egg.actor_id.is_empty() {
        next.actor_id = Some(egg.actor_id.clone());
    }
    if let Some(merged) = merged_parents {
        next.parents = merged;
    }
    if current.green_nest.is_none() {
        next.green_nest = Some(green_nest);
    }
    let same_parents =
        serde_json::to_string(&next.parents).ok() == serde_json::to_string(&current.parents).ok();
    if next.first_seen_at == current.first_seen_at
        && next.last_confirmed_at == current.last_confirmed_at
        && next.actor_id == current.actor_id
        && next.green_nest == current.green_nest
        && same_parents
    {
        return previous.clone();
    }
    let replaced: Vec<BirthRecord> = log
        .into_iter()
        .map(|record| {
            if record.id == current.id {
                next.clone()
            } else {
                record
            }
        })
        .collect();
    let mut state = previous.clone();
    state.birth_log = Some(replaced);
    state
}

pub fn record_birth_from_patrol(
    previous: &EggWorkflowState,
    task: &PatrolTask,
    observation: &PatrolObservation,
    egg: &PatrolEgg,
    now: f64,
    index: Option<&EggLabelIndex>,
) -> EggWorkflowState {
    if observation.status != "produced" || observation.actor_id != egg.actor_id {
        return previous.clone();
    }
    record_birth_from_home_egg(
        previous,
        &HomeEggBirthInput {
            account_id: task.producer_account_id.clone(),
            game_account_key: format!("uid:{}", task.uid),
            egg_game_id: task.egg_game_id,
            egg: egg.clone(),
            now,
        },
        index,
        None,
    )
}

pub fn mark_birth_departed(
    previous: &EggWorkflowState,
    account_id: &str,
    uid: &str,
    present_nest_keys: &[String],
    now: f64,
) -> EggWorkflowState {
    let game_account_key = format!("uid:{}", uid);
    let present: HashSet<&str> = present_nest_keys.iter().map(|s| s.as_str()).collect();
    let mut changed = false;
    let log: Vec<BirthRecord> = previous
        .birth_log
        .clone()
        .unwrap_or_default()
        .into_iter()
        .map(|mut record| {
            if record.account_id != account_id || record.game_account_key != game_account_key {
                return record;
            }
            if record.taken_at.is_some() {
                return record;
            }
            if present.contains(record.nest_key.as_str()) {
                return record;
            }
            changed = true;
            record.taken_at = Some(now);
            record.taken_at_source = Some("patrol".into());
            record.taken_at_approx = Some(true);
            record
        })
        .collect();
    if changed {
        let mut state = previous.clone();
        state.birth_log = Some(log);
        state
    } else {
        previous.clone()
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CapturedEggTime {
    pub id: String,
    pub egg_game_id: i64,
    pub obtained_at: Option<String>,
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// `Date.parse` 的常用 ISO 8601 子集（含毫秒与 Z/±HH:MM 偏移）；无法解析返回 None。
fn parse_js_date(input: &str) -> Option<f64> {
    let s = input.trim();
    if s.len() < 10 {
        return None;
    }
    let b = s.as_bytes();
    let digits = |a: usize, n: usize| -> Option<i64> {
        let part = s.get(a..a + n)?;
        if !part.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        part.parse::<i64>().ok()
    };
    if b.get(4) != Some(&b'-') || b.get(7) != Some(&b'-') {
        return None;
    }
    let year = digits(0, 4)?;
    let month = digits(5, 2)?;
    let day = digits(8, 2)?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let mut ms_of_day: i64 = 0;
    let mut offset_minutes: i64 = 0;
    if s.len() > 10 {
        if !matches!(b[10], b'T' | b't' | b' ') {
            return None;
        }
        if s.len() < 16 || b.get(13) != Some(&b':') {
            return None;
        }
        let hour = digits(11, 2)?;
        let minute = digits(14, 2)?;
        if minute > 59 || hour > 24 || (hour == 24 && minute != 0) {
            return None;
        }
        let mut pos = 16;
        let mut second = 0;
        let mut milli = 0;
        if s.get(pos..pos + 1) == Some(":") {
            second = digits(pos + 1, 2)?;
            if second > 59 {
                return None;
            }
            pos += 3;
        }
        if s.get(pos..pos + 1) == Some(".") {
            pos += 1;
            let start = pos;
            while pos < s.len() && b[pos].is_ascii_digit() {
                pos += 1;
            }
            if pos == start {
                return None;
            }
            let frac = &s[start..pos];
            let mut padded = frac.chars().take(3).collect::<String>();
            while padded.len() < 3 {
                padded.push('0');
            }
            milli = padded.parse::<i64>().ok()?;
        }
        let rest = &s[pos..];
        if rest.is_empty() {
            // 无时区的日期时间按 UTC 处理。
        } else if rest == "Z" || rest == "z" {
        } else if rest.starts_with('+') || rest.starts_with('-') {
            let sign = if rest.starts_with('-') { -1 } else { 1 };
            let r = &rest[1..];
            if r.len() != 5 || r.as_bytes()[2] != b':' {
                return None;
            }
            let oh: i64 = r[0..2].parse().ok()?;
            let om: i64 = r[3..5].parse().ok()?;
            if oh > 23 || om > 59 {
                return None;
            }
            offset_minutes = sign * (oh * 60 + om);
        } else {
            return None;
        }
        ms_of_day = ((hour * 60 + minute) * 60 + second) * 1000 + milli;
    }
    let days = days_from_civil(year, month, day);
    let total = days * 86400000 + ms_of_day - offset_minutes * 60000;
    Some(total as f64)
}

pub fn backfill_birth_taken_at(
    previous: &EggWorkflowState,
    account_id: &str,
    game_account_key: &str,
    captured: &[CapturedEggTime],
) -> (EggWorkflowState, usize) {
    let mut times: Vec<(i64, Vec<f64>)> = Vec::new();
    for egg in captured {
        let Some(raw) = egg.obtained_at.as_deref().filter(|s| !s.is_empty()) else {
            continue;
        };
        let Some(at) = parse_js_date(raw).filter(|t| t.is_finite()) else {
            continue;
        };
        if let Some((_, list)) = times.iter_mut().find(|(id, _)| *id == egg.egg_game_id) {
            list.push(at);
        } else {
            times.push((egg.egg_game_id, vec![at]));
        }
    }
    if times.is_empty() {
        return (previous.clone(), 0);
    }
    let mut filled = 0usize;
    let mut log = previous.birth_log.clone().unwrap_or_default();
    for (egg_game_id, list) in times {
        let mut pending: Vec<BirthRecord> = log
            .iter()
            .filter(|record| {
                record.account_id == account_id
                    && record.game_account_key == game_account_key
                    && record.egg_game_id == egg_game_id
                    && record.taken_at.is_some()
                    && record.taken_at_source.as_deref() != Some("capture")
            })
            .cloned()
            .collect();
        if pending.is_empty() {
            continue;
        }
        pending.sort_by(|a, b| {
            let at = a.taken_at.unwrap_or(0.0) - b.taken_at.unwrap_or(0.0);
            if at != 0.0 && !at.is_nan() {
                at.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
            } else {
                (a.first_seen_at - b.first_seen_at)
                    .partial_cmp(&0.0)
                    .unwrap_or(std::cmp::Ordering::Equal)
            }
        });
        let mut sorted = list.clone();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let pairs = pending.len().min(sorted.len());
        for (i, record) in pending.iter().take(pairs).enumerate() {
            if let Some(position) = log.iter().position(|item| item.id == record.id) {
                let mut updated = record.clone();
                updated.taken_at = Some(sorted[i]);
                updated.taken_at_source = Some("capture".into());
                updated.taken_at_approx = Some(false);
                log[position] = updated;
                filled += 1;
            }
        }
        for record in pending.iter().skip(pairs) {
            if record.taken_at_approx == Some(true) {
                continue;
            }
            if let Some(position) = log.iter().position(|item| item.id == record.id) {
                log[position].taken_at_approx = Some(true);
            }
        }
    }
    if filled > 0 {
        let mut state = previous.clone();
        state.birth_log = Some(log);
        (state, filled)
    } else {
        (previous.clone(), filled)
    }
}

pub fn delete_birth_record(
    previous: &EggWorkflowState,
    account_id: &str,
    record_id: &str,
) -> EggWorkflowState {
    let log = previous.birth_log.clone().unwrap_or_default();
    let next: Vec<BirthRecord> = log
        .iter()
        .filter(|record| !(record.account_id == account_id && record.id == record_id))
        .cloned()
        .collect();
    if next.len() == log.len() {
        return previous.clone();
    }
    let mut state = previous.clone();
    state.birth_log = Some(next);
    state
}

pub fn birth_log_of(
    state: &EggWorkflowState,
    account_id: &str,
    game_account_key: Option<&str>,
) -> Vec<BirthRecord> {
    state
        .birth_log
        .clone()
        .unwrap_or_default()
        .into_iter()
        .filter(|record| {
            record.account_id == account_id
                && (game_account_key.is_none()
                    || record.game_account_key.as_str() == game_account_key.unwrap())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::egg_patrol::ACADEMY_NEST_CONFIG_ID;

    fn egg(actor: &str, nest: &str, _species: i64) -> PatrolEgg {
        PatrolEgg {
            actor_id: actor.into(),
            nest_id: nest.into(),
            nest_config_id: Some(ACADEMY_NEST_CONFIG_ID),
            ..Default::default()
        }
    }

    fn input(egg: PatrolEgg, species: i64, now: f64) -> HomeEggBirthInput {
        HomeEggBirthInput {
            account_id: "acc".into(),
            game_account_key: "uid:100".into(),
            egg_game_id: species,
            egg,
            now,
        }
    }

    #[test]
    fn creates_and_refreshes_records() {
        let prev = EggWorkflowState::default();
        let s1 =
            record_birth_from_home_egg(&prev, &input(egg("e1", "n1", 7), 7, 1000.0), None, None);
        let log = s1.birth_log.as_ref().unwrap();
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].id, "birth:[\"uid:100\",\"e1\",1000]");
        assert_eq!(log[0].actor_id.as_deref(), Some("e1"));
        assert_eq!(log[0].nest_key, "n1");
        assert_eq!(log[0].green_nest, Some(true));
        assert_eq!(log[0].first_seen_at, 1000.0);
        assert_eq!(log[0].parents, EggParentsInfo::default());
        assert_eq!(log[0].taken_at, None);

        let s2 = record_birth_from_home_egg(&s1, &input(egg("e1", "n1", 7), 7, 2000.0), None, None);
        let r = &s2.birth_log.as_ref().unwrap()[0];
        assert_eq!(r.first_seen_at, 1000.0);
        assert_eq!(r.last_confirmed_at, 2000.0);
        let opts = HomeEggBirthOptions {
            min_confirm_refresh_ms: Some(1500.0),
        };
        let s3 = record_birth_from_home_egg(
            &s1,
            &input(egg("e1", "n1", 7), 7, 2000.0),
            None,
            Some(&opts),
        );
        assert_eq!(s3, s1);
        let s4 = record_birth_from_home_egg(&s1, &input(egg("e2", "n1", 7), 7, 3000.0), None, None);
        let r4 = &s4.birth_log.as_ref().unwrap()[0];
        assert_eq!(r4.actor_id.as_deref(), Some("e1"));
        assert_eq!(r4.last_confirmed_at, 3000.0);
    }

    #[test]
    fn new_species_closes_previous_at_nest() {
        let s1 = record_birth_from_home_egg(
            &EggWorkflowState::default(),
            &input(egg("e1", "n1", 7), 7, 1000.0),
            None,
            None,
        );
        let s2 = record_birth_from_home_egg(&s1, &input(egg("e2", "n1", 8), 8, 2000.0), None, None);
        let log = s2.birth_log.as_ref().unwrap();
        assert_eq!(log.len(), 2);
        assert_eq!(log[0].taken_at, Some(2000.0));
        assert_eq!(log[0].taken_at_source.as_deref(), Some("patrol"));
        assert_eq!(log[0].taken_at_approx, Some(true));
        assert_eq!(log[1].egg_game_id, 8);
        assert_eq!(log[1].taken_at, None);
    }

    #[test]
    fn departed_and_capture_backfill_fifo() {
        let s1 = record_birth_from_home_egg(
            &EggWorkflowState::default(),
            &input(egg("e1", "n1", 7), 7, 1000.0),
            None,
            None,
        );
        let s2 = mark_birth_departed(&s1, "acc", "100", &[], 2000.0);
        assert_eq!(s2.birth_log.as_ref().unwrap()[0].taken_at, Some(2000.0));
        assert_eq!(
            mark_birth_departed(&s1, "acc", "100", &["n1".to_string()], 2000.0),
            s1
        );
        let captured = vec![
            CapturedEggTime {
                id: "c1".into(),
                egg_game_id: 7,
                obtained_at: Some("2026-12-06T10:00:00.000Z".into()),
            },
            CapturedEggTime {
                id: "c2".into(),
                egg_game_id: 7,
                obtained_at: Some("bad".into()),
            },
        ];
        let (s3, filled) = backfill_birth_taken_at(&s2, "acc", "uid:100", &captured);
        assert_eq!(filled, 1);
        let r = &s3.birth_log.as_ref().unwrap()[0];
        assert_eq!(r.taken_at_source.as_deref(), Some("capture"));
        assert_eq!(r.taken_at_approx, Some(false));
        let parsed = parse_js_date("2026-12-06T10:00:00.000Z").unwrap();
        assert_eq!(r.taken_at, Some(parsed));
        assert_eq!(parse_js_date("1970-01-01T00:00:00Z"), Some(0.0));
        assert_eq!(parse_js_date("1970-01-01T08:00:00+08:00"), Some(0.0));
    }

    #[test]
    fn patrol_only_produced_and_delete_and_list() {
        let task = PatrolTask {
            producer_account_id: "acc".into(),
            uid: "100".into(),
            egg_game_id: 7,
            ..Default::default()
        };
        let obs = PatrolObservation {
            task: task.clone(),
            actor_id: "e1".into(),
            status: "ambiguous".into(),
        };
        let prev = EggWorkflowState::default();
        assert_eq!(
            record_birth_from_patrol(&prev, &task, &obs, &egg("e1", "n1", 7), 500.0, None),
            prev
        );
        let obs2 = PatrolObservation {
            status: "produced".into(),
            ..obs.clone()
        };
        let s1 = record_birth_from_patrol(&prev, &task, &obs2, &egg("e1", "n1", 7), 500.0, None);
        assert_eq!(s1.birth_log.as_ref().unwrap().len(), 1);
        assert_eq!(birth_log_of(&s1, "acc", None).len(), 1);
        assert_eq!(birth_log_of(&s1, "acc", Some("uid:100")).len(), 1);
        assert_eq!(birth_log_of(&s1, "acc", Some("uid:999")).len(), 0);
        let id = s1.birth_log.as_ref().unwrap()[0].id.clone();
        let removed = delete_birth_record(&s1, "acc", &id);
        assert!(removed.birth_log.as_ref().unwrap().is_empty());
        assert_eq!(delete_birth_record(&s1, "acc", "nope"), s1);
    }
}
