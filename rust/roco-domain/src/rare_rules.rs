//! Rare badges and active alerts use different voice thresholds.
//! Body badges come from the species threshold classifier, never from display percentiles.
use crate::{body_size::height_percent_of, species::SpeciesHeightSize};
use serde_json::{json, Value};

fn percentile(weight: &Value, low: &Value, high: &Value) -> Option<f64> {
    let (w, l, h) = (weight.as_f64()?, low.as_f64()?, high.as_f64()?);
    (h > l).then(|| ((w - l) / (h - l) * 100.0).clamp(0.0, 100.0))
}

fn badges(
    mutation: &Value,
    glass: &Value,
    small: &Value,
    big: &Value,
    db: f64,
) -> Vec<&'static str> {
    // JS applies bit masks after truncation modulo 2^32. Only low bits are inspected.
    let bits = (mutation.as_f64().unwrap_or_default() % 4294967296.0) as i64;
    let mut out = Vec::new();
    if glass.as_f64().unwrap_or_default() != 0.0 || bits & 8 != 0 {
        out.push("colorful");
    }
    if bits & 1 != 0 {
        out.push("shiny");
    }
    if bits & 166 != 0 {
        out.push("pollution");
    }
    if big == true {
        out.push("big");
    } else if small == true {
        out.push("small");
    }
    if db >= 96.0 {
        out.push("high");
    } else if db <= -96.0 {
        out.push("low");
    }
    out
}

fn reason(db: f64, kinds: &[&str]) -> Option<String> {
    let body = if db.abs() >= 100.0 {
        ""
    } else if !db.is_finite() || !(kinds.contains(&"high") || kinds.contains(&"low")) {
        return None;
    } else if kinds.contains(&"big") {
        "大块头 · "
    } else if kinds.contains(&"small") {
        "小不点 · "
    } else {
        return None;
    };
    // Math.round rounds negative half units towards +infinity.
    let rounded = db.floor() + if db - db.floor() >= 0.5 { 1.0 } else { 0.0 };
    let sign = if db > 0.0 { "+" } else { "" };
    Some(format!("{body}{sign}{rounded}dB"))
}

// The catalog supplies weight thresholds directly. Only the height range
// needs its outer 2% trimmed. Display percentages are never used for badges.
fn classify_body_size(
    weight: &Value,
    height_m: Option<f64>,
    small: &Value,
    big: &Value,
    min: &Value,
    max: &Value,
) -> Option<&'static str> {
    const EPS: f64 = 1e-9;
    let (w, h) = (weight.as_f64()?, height_m?);
    let (lo, hi) = (small.as_f64()?, big.as_f64()?);
    let (min, max) = (min.as_f64()?, max.as_f64()?);
    if w <= 0.0 || h <= 0.0 || lo <= 0.0 || hi <= lo || max <= min {
        return None;
    }
    let trim = (max - min) * 0.02;
    if w <= lo + EPS && h <= min + trim + EPS {
        Some("small")
    } else if w >= hi - EPS && h >= max - trim - EPS {
        Some("big")
    } else {
        None
    }
}

// Row order matches evaluateRareBatch. Carry only inputs to the rules, not
// full capture records; compute both display percentiles in the same trip.
fn evaluate(row: &Value, compact: bool) -> Value {
    let db = row[4].as_f64().unwrap_or(f64::NAN);
    // Columns 2 and 3 also accept legacy explicit small/big flags.
    let kinds = if row[2].is_number() || row[3].is_number() {
        let body = classify_body_size(
            &row[5],
            row[8].as_f64().map(|h| h / 100.0),
            &row[2],
            &row[3],
            &row[9],
            &row[10],
        );
        badges(
            &row[0],
            &row[1],
            &Value::Bool(body == Some("small")),
            &Value::Bool(body == Some("big")),
            db,
        )
    } else {
        badges(&row[0], &row[1], &row[2], &row[3], db)
    };
    let height_range = row[9]
        .as_f64()
        .zip(row[10].as_f64())
        .map(|(min, max)| SpeciesHeightSize { min, max });
    let weight = percentile(&row[5], &row[6], &row[7]);
    let height = height_percent_of(height_range, row[8].as_f64());
    let rare = !kinds.is_empty();
    let alert = reason(db, &kinds);
    if compact {
        // v1 order is shared with evaluateRareBatch in rareRules.ts.
        return json!([weight, height, kinds, rare, alert]);
    }
    json!({
        "weightPct": weight,
        "heightPct": height,
        "rare": rare,
        "alertReason": alert,
        "kinds": kinds,
    })
}

pub fn run(op: &str, args: &Value) -> Option<Value> {
    let a = args.as_array()?.first()?;
    Some(match op {
        "classifyBodySize" => {
            let body = classify_body_size(
                &a["weightKg"],
                a["heightM"].as_f64(),
                &a["adultSmallWeight"],
                &a["adultBigWeight"],
                &a["heightMin"],
                &a["heightMax"],
            );
            Value::Array(body.into_iter().map(Value::from).collect())
        }
        "weightPercentile" => json!(percentile(&a["weightKg"], &a["lowKg"], &a["highKg"])),
        "kindsOf" => json!(badges(
            &a["mutation"],
            &a["glassType"],
            &a["small"],
            &a["big"],
            a["voiceDb"].as_f64().unwrap_or(f64::NAN)
        )),
        "isRare" => json!(!a.as_array()?.is_empty()),
        "rareAlertReason" => {
            let kinds: Vec<_> = a["kinds"]
                .as_array()?
                .iter()
                .filter_map(Value::as_str)
                .collect();
            json!(reason(a["voiceDb"].as_f64().unwrap_or(f64::NAN), &kinds))
        }
        "rareAlertTitle" if a.as_f64() == Some(1.0) => json!("稀有精灵出现！"),
        "rareAlertTitle" => json!(format!("稀有精灵 ×{a}")),
        "evaluateRareBatch" => {
            let compact = args.get(1).and_then(Value::as_u64) == Some(1);
            Value::Array(
                a.as_array()?
                    .iter()
                    .map(|row| evaluate(row, compact))
                    .collect(),
            )
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn body_thresholds_preserve_tolerance_and_require_both_dimensions() {
        let check = |w: f64, h: f64| {
            classify_body_size(
                &json!(w),
                Some(h),
                &json!(10),
                &json!(20),
                &json!(1),
                &json!(2),
            )
        };
        assert_eq!(check(10.0 + 1e-9, 1.02 + 1e-9), Some("small"));
        assert_eq!(check(20.0 - 1e-9, 1.98 - 1e-9), Some("big"));
        assert_eq!(check(10.0 + 2e-9, 1.0), None);
        assert_eq!(check(21.0, 1.98 - 2e-9), None);
        assert_eq!(check(0.0, 1.0), None);
        assert_eq!(run("classifyBodySize", &json!([{}])), Some(json!([])));
        let rows = json!([[
            [0, 0, 10, 20, 96, 10, 1, 30, 102, 1, 2],
            [0, 0, 10, 20, -97, 20, 1, 30, 198, 1, 2],
            [0, 0, 10, null, 0, 1, 1, 30, 100, 1, 2]
        ]]);
        let batch = run("evaluateRareBatch", &rows).unwrap();
        assert_eq!(batch[0]["kinds"], json!(["small", "high"]));
        assert_eq!(batch[1]["kinds"], json!(["big", "low"]));
        assert_eq!(batch[2]["kinds"], json!([]));
    }

    #[test]
    fn voice_boundaries_and_mutations() {
        assert_eq!(
            reason(-99.5, &["small", "low"]).as_deref(),
            Some("小不点 · -99dB")
        );
        assert_eq!(reason(100.0, &["high", "big"]).as_deref(), Some("+100dB"));
        assert_eq!(reason(-96.0, &["low"]), None);
        assert_eq!(
            badges(&json!(175), &json!(0), &json!(true), &json!(true), 95.0),
            vec!["colorful", "shiny", "pollution", "big"]
        );
    }

    #[test]
    fn compact_batch_only_when_requested() {
        let rows = json!([
            [0, 0, false, false, 95, 20, 1, 10, 150, 1, 2],
            [0, 0, 10, 20, -96, 10, 10, 20, 100, 1, 2]
        ]);
        let eval = |args| run("evaluateRareBatch", &args).unwrap();
        assert_eq!(eval(json!([[], 1])), json!([]));
        assert_eq!(eval(json!([rows, 2])), eval(json!([rows])));
        assert_eq!(
            eval(json!([rows, 1])),
            json!([
                [100.0, 50.0, [], false, null],
                [0.0, 0.0, ["small", "low"], true, "小不点 · -96dB"]
            ])
        );
    }

    #[test]
    fn batch_keeps_frame_order_and_uses_explicit_badges() {
        let rows = json!([[
            [0, 0, false, false, 95, 20, 1, 10, 150, 1, 2],
            [0, 0, true, false, -96, null, null, null, null, null, null]
        ]]);
        assert_eq!(
            run("evaluateRareBatch", &rows),
            Some(json!([
                {"weightPct":100.0,"heightPct":50.0,"kinds":[],"rare":false,"alertReason":null},
                {"weightPct":null,"heightPct":null,"kinds":["small","low"],"rare":true,"alertReason":"小不点 · -96dB"}
            ]))
        );
        assert_eq!(percentile(&json!(1), &json!(2), &json!(2)), None);
    }
}
