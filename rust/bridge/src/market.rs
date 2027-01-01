//! The public bridge uses the same positional arguments as the TS market API.
use roco_domain::{market::*, EGG_GROUP_MAX, EGG_GROUP_MIN};
use serde_json::{json, Value};

fn transition(result: Result<MarketState, MarketError>) -> Value {
    match result {
        Ok(next) => json!(next),
        Err(error) => json!({"error": error.0}),
    }
}

// Earlier Shanghai dates may observe historic offsets or DST. Leave those to Intl.
fn fixed_offset(at: i64) -> bool {
    (0..=504_921_599_999).contains(&at) || (694_224_000_000..=8_640_000_000_000_000).contains(&at)
}

// Avoid wrapping i64 ledger sums or changing JS integer rounding on extreme input.
fn checked_state(raw: &Value) -> Option<MarketState> {
    let state: MarketState = serde_json::from_value(raw.clone()).ok()?;
    let mut budget = 9_007_199_254_740_991u64;
    for value in state
        .ledger
        .iter()
        .map(|e| e.delta)
        .chain(state.orders.iter().map(|o| o.price))
    {
        budget = budget.checked_sub(value.unsigned_abs())?;
    }
    Some(state)
}

fn state_for_day(args: &Value) -> Option<MarketState> {
    let state: MarketState = serde_json::from_value(args[0].clone()).ok()?;
    let account = args[1].as_str()?;
    (fixed_offset(args[2].as_i64()?)
        && state.ledger.iter().all(|row| {
            row.account_id != account || row.reason != PointsReason::SignIn || fixed_offset(row.at)
        }))
    .then_some(state)
}

pub fn run(op: &str, args: &Value) -> Option<Value> {
    let state = || checked_state(&args[0]);
    let id = || args[1].as_str();
    let at = || args[2].as_i64();
    let number = |index: usize, default: i64| args.get(index).map_or(Some(default), Value::as_i64);
    let result = || {
        Some(Some(match op {
            "breedableGroupBounds" => json!([EGG_GROUP_MIN, EGG_GROUP_MAX]),
            "shanghaiDayKey" => {
                let time = args[0].as_i64()?;
                fixed_offset(time).then_some(())?;
                json!(shanghai_day_key(time))
            }
            "hasSignedInToday" => json!(has_signed_in_today(&state_for_day(args)?, id()?, at()?)),
            "accountBalance" => json!(account_balance(&state()?, id()?)),
            "frozenBalance" => json!(frozen_balance(&state()?, id()?)),
            "availableBalance" => json!(available_balance(&state()?, id()?)),
            "initPoints" => transition(init_points(state()?, id()?, at()?, number(3, 100)?)),
            "signIn" => transition(sign_in(state_for_day(args)?, id()?, at()?)),
            "chargeBotFeature" => transition(charge_bot_feature(state()?, id()?, at()?)),
            "createListing" => transition(create_listing(
                state()?,
                &serde_json::from_value(args[1].clone()).ok()?,
            )),
            "changePrice" => transition(change_price(
                state()?,
                id()?,
                args[2].as_i64()?,
                args[3].as_i64()?,
            )),
            "unlist" => transition(unlist(state()?, id()?, at()?)),
            "placeOrder" => transition(place_order(
                state()?,
                &serde_json::from_value(args[1].clone()).ok()?,
            )),
            "markDelivered" => transition(mark_delivered(state()?, id()?, at()?)),
            "confirmOrder" => transition(confirm_order(state()?, id()?, at()?)),
            "cancelByBuyer" => transition(cancel_by_buyer(state()?, id()?, at()?)),
            "expireUnDelivered" | "autoConfirmDelivered" => {
                let expire = op == "expireUnDelivered";
                let now = args[1].as_i64()?;
                let hours = number(2, if expire { 48 } else { 72 })?;
                now.checked_sub(hours.checked_mul(3_600_000)?)?;
                transition(if expire {
                    expire_un_delivered(state()?, now, hours)
                } else {
                    auto_confirm_delivered(state()?, now, hours)
                })
            }
            _ => return Some(None),
        }))
    };
    result().unwrap_or_else(|| Some(json!({"unsupported": true})))
}
