//! Nearby retained rows. A present row refers to the current frame, an absent
//! row to the old retained slice. Pet objects never need to cross the bridge.
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy)]
struct Row<'a> {
    key: &'a str,
    index: usize,
    first: f64,
    last: f64,
    high: bool,
    present: bool,
}

fn high_value(facts: &Value) -> bool {
    facts[0] == true
        || facts[1] == true
        || facts[2].as_array().is_some_and(|kinds| {
            kinds
                .iter()
                .any(|kind| matches!(kind.as_str(), Some("colorful" | "shiny" | "pollution")))
        })
}

fn previous(values: &Value) -> Option<Vec<Row<'_>>> {
    values
        .as_array()?
        .iter()
        .enumerate()
        .map(|(index, x)| {
            Some(Row {
                key: x[0].as_str()?,
                index,
                first: x[1].as_f64()?,
                last: x[2].as_f64()?,
                high: x[3].as_bool()?,
                present: false,
            })
        })
        .collect()
}

fn current(values: &Value, now: f64, frame: bool) -> Option<Vec<Row<'_>>> {
    values
        .as_array()?
        .iter()
        .enumerate()
        .map(|(index, x)| {
            Some(Row {
                key: x[0].as_str()?,
                index,
                first: now,
                last: now,
                high: if frame {
                    high_value(&x[1]) || x[2] == true
                } else {
                    x[1].as_bool()?
                },
                present: true,
            })
        })
        .collect()
}

// Keep the original order. Only a separate priority list is sorted, stably:
// departed rows first, then the oldest. Equal keys survive or leave together.
fn prune<'a>(old: &[Row<'a>], live: &[Row<'a>], now: f64, ttl: f64, max: f64) -> Vec<Row<'a>> {
    let by_key: HashMap<_, _> = old.iter().map(|r| (r.key, r.first)).collect();
    let keys: HashSet<_> = live.iter().map(|r| r.key).collect();
    let mut rows = Vec::with_capacity(live.len() + old.len());
    for mut row in live.iter().copied() {
        if let Some(first) = by_key.get(row.key) {
            row.first = *first;
        }
        rows.push(row);
    }
    rows.extend(
        old.iter()
            .copied()
            .filter(|r| !keys.contains(r.key) && r.high && now - r.last <= ttl),
    );
    if rows.len() as f64 > max {
        let mut priority = rows.clone();
        priority.sort_by(|a, b| {
            a.present
                .cmp(&b.present)
                .then_with(|| a.last.total_cmp(&b.last))
        });
        let drop_count = (rows.len() as f64 - max) as usize;
        let keep: HashSet<_> = priority.iter().skip(drop_count).map(|r| r.key).collect();
        rows.retain(|r| keep.contains(r.key));
    }
    rows
}

fn compose<'a>(shown: &'a Value, retained: &[Row<'a>], live: &[Row<'a>]) -> Option<Vec<Row<'a>>> {
    let mut first: HashMap<_, _> = retained.iter().map(|r| (r.key, r.first)).collect();
    for row in shown.as_array()? {
        first.insert(row[0].as_str()?, row[1].as_f64()?);
    }
    let keys: HashSet<_> = live.iter().map(|r| r.key).collect();
    let mut rows = live.to_vec();
    for row in &mut rows {
        if let Some(t) = first.get(row.key) {
            row.first = *t;
        }
    }
    rows.extend(retained.iter().copied().filter(|r| !keys.contains(r.key)));
    Some(rows)
}

fn encode(rows: &[Row<'_>]) -> Value {
    Value::Array(
        rows.iter()
            .map(|r| {
                if r.present {
                    json!([r.index, r.first, r.high])
                } else {
                    json!(r.index)
                }
            })
            .collect(),
    )
}

pub fn run(op: &str, args: &Value) -> Option<Value> {
    match op {
        "isHighValuePet" => Some(json!(high_value(&args[0]))),
        "retainablePets" => Some(json!(args[0]
            .as_array()?
            .iter()
            .enumerate()
            .filter_map(|(i, v)| (v == true).then_some(i))
            .collect::<Vec<_>>())),
        "composeNearbyRows" | "pruneRetained" | "updateNearbyFrame" => {
            let frame = op == "updateNearbyFrame";
            let now = args[3].as_f64()?;
            let old = previous(&args[1])?;
            let live = current(&args[2], now, frame)?;
            if op == "composeNearbyRows" {
                return Some(encode(&compose(&args[0], &old, &live)?));
            }
            let ttl = args[4].as_f64()?;
            let max = args[5].as_f64()?;
            if !frame {
                return Some(encode(&prune(&old, &live, now, ttl, max)));
            }
            let high: Vec<_> = live.iter().copied().filter(|r| r.high).collect();
            let retained = prune(&old, &high, now, ttl, max);
            let rows = compose(&args[0], &retained, &live)?;
            Some(Value::Array(vec![encode(&retained), encode(&rows)]))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_keeps_first_seen_and_references_at_ttl_boundary() {
        let args = json!([
            [["a", 2]],
            [
                ["left", 1, 10, true],
                ["a", 3, 10, true],
                ["expired", 2, 9, true]
            ],
            [
                ["a", [false, false, []], true],
                ["normal", [false, false, ["big"]], false],
                ["color", [false, false, ["colorful"]], false]
            ],
            20,
            10,
            60
        ]);
        let result = run("updateNearbyFrame", &args).unwrap();
        assert_eq!(
            result,
            json!([
                [[0, 3.0, true], [2, 20.0, true], 0],
                [[0, 2.0, true], [1, 20.0, false], [2, 20.0, true], 0]
            ])
        );
    }

    #[test]
    fn eviction_preserves_live_order_and_duplicate_key_semantics() {
        let args = json!([
            [],
            [["old", 1, 9, true]],
            [["a", true], ["b", false], ["a", true]],
            10,
            50,
            1
        ]);
        assert_eq!(
            run("pruneRetained", &args).unwrap(),
            json!([[0, 10.0, true], [2, 10.0, true]])
        );
    }
}
