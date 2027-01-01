//! 集市·积分账本与订单（移植自 `src/domain/market.ts`，2026-12-05 一期口径）。
//!
//! 纯函数：所有状态迁移都在这里判定，输入状态不被修改，返回新状态。
//! - 积分按账号记；余额 = 账本求和，冻结 = 未结订单（placed/delivered）价格之和；
//! - 已有人下单的挂单不能改价、不能下架；
//! - 买家在卖家交付前可撤单，冻结分全额退回。
//! 注意：TS 侧这些本地账本函数自 2026-12-08 起标记 deprecated，保留只为覆盖历史规则。
//! 唯一差异：账本流水 `id` 的随机后缀在 Rust 侧由账本长度 + 内容做确定性 FNV-1a 派生（6 位 hex）。

use serde::{Deserialize, Serialize};

pub const PRICE_MIN: i64 = 1;
pub const PRICE_MAX: i64 = 999;
pub const SIGN_IN_POINTS: i64 = 50;
pub const BOT_FEATURE_COST: i64 = 2;

/// 领域错误：对应 TS 的 `throw new Error(message)`。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MarketError(pub String);

impl std::fmt::Display for MarketError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for MarketError {}

fn fail<T>(message: &str) -> Result<T, MarketError> {
    Err(MarketError(message.to_string()))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PointsReason {
    Init,
    Hold,
    Release,
    Sell,
    Buy,
    Refund,
    SignIn,
    BotFee,
}

impl PointsReason {
    pub fn as_str(self) -> &'static str {
        match self {
            PointsReason::Init => "init",
            PointsReason::Hold => "hold",
            PointsReason::Release => "release",
            PointsReason::Sell => "sell",
            PointsReason::Buy => "buy",
            PointsReason::Refund => "refund",
            PointsReason::SignIn => "sign-in",
            PointsReason::BotFee => "bot-fee",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PointsEntry {
    pub id: String,
    pub account_id: String,
    pub delta: i64,
    pub reason: PointsReason,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub order_id: Option<String>,
    pub at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ListingStatus {
    Active,
    Sold,
    Unlisted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketListing {
    pub id: String,
    pub egg_id: String,
    pub seller_account_id: String,
    pub price: i64,
    pub status: ListingStatus,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OrderStatus {
    Placed,
    Delivered,
    Done,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketOrder {
    pub id: String,
    pub listing_id: String,
    pub egg_id: String,
    pub seller_account_id: String,
    pub buyer_account_id: String,
    pub price: i64,
    pub status: OrderStatus,
    pub created_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delivered_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmed_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cancelled_at: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MarketState {
    pub listings: Vec<MarketListing>,
    pub orders: Vec<MarketOrder>,
    pub ledger: Vec<PointsEntry>,
}

fn fnv1a(text: &str) -> u32 {
    let mut hash: u32 = 0x811c9dc5;
    for unit in text.encode_utf16() {
        hash ^= u32::from(unit);
        hash = hash.wrapping_mul(0x01000193);
    }
    hash
}

/// 北京时间（UTC+8，无夏令时）日期键 `YYYY-MM-DD`，对应 TS `shanghaiDayKey`。
pub fn shanghai_day_key(at: i64) -> String {
    let local = at + 8 * 3_600_000;
    let days = local.div_euclid(86_400_000);
    // Howard Hinnant civil_from_days
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}")
}

fn entry(
    state_len: usize,
    account_id: &str,
    delta: i64,
    reason: PointsReason,
    at: i64,
    order_id: Option<String>,
) -> PointsEntry {
    let seed = format!("{}|{}|{}|{}", reason.as_str(), account_id, at, state_len);
    let suffix = format!("{:08x}", fnv1a(&seed));
    PointsEntry {
        id: format!("{}-{}-{}-{}", reason.as_str(), account_id, at, &suffix[..6]),
        account_id: account_id.to_string(),
        delta,
        reason,
        order_id,
        at,
    }
}

/// 本地积分账本余额（账本求和）。deprecated。
pub fn account_balance(state: &MarketState, account_id: &str) -> i64 {
    state
        .ledger
        .iter()
        .filter(|e| e.account_id == account_id)
        .map(|e| e.delta)
        .sum()
}

/// 冻结额：未结订单（placed/delivered）价格之和。deprecated。
pub fn frozen_balance(state: &MarketState, account_id: &str) -> i64 {
    state
        .orders
        .iter()
        .filter(|o| {
            o.buyer_account_id == account_id
                && matches!(o.status, OrderStatus::Placed | OrderStatus::Delivered)
        })
        .map(|o| o.price)
        .sum()
}

/// 可用余额（历史口径 = 账本余额）。deprecated。
pub fn available_balance(state: &MarketState, account_id: &str) -> i64 {
    account_balance(state, account_id)
}

fn has_init(state: &MarketState, account_id: &str) -> bool {
    state
        .ledger
        .iter()
        .any(|e| e.account_id == account_id && e.reason == PointsReason::Init)
}

pub fn init_points(
    state: MarketState,
    account_id: &str,
    at: i64,
    amount: i64,
) -> Result<MarketState, MarketError> {
    if has_init(&state, account_id) {
        return fail("该账号已经领过初始积分");
    }
    let mut next = state;
    let len = next.ledger.len();
    next.ledger
        .push(entry(len, account_id, amount, PointsReason::Init, at, None));
    Ok(next)
}

pub fn has_signed_in_today(state: &MarketState, account_id: &str, at: i64) -> bool {
    let day = shanghai_day_key(at);
    state.ledger.iter().any(|e| {
        e.account_id == account_id
            && e.reason == PointsReason::SignIn
            && shanghai_day_key(e.at) == day
    })
}

pub fn sign_in(state: MarketState, account_id: &str, at: i64) -> Result<MarketState, MarketError> {
    if has_signed_in_today(&state, account_id, at) {
        return fail("今天已签到");
    }
    let mut next = state;
    let len = next.ledger.len();
    next.ledger.push(entry(
        len,
        account_id,
        SIGN_IN_POINTS,
        PointsReason::SignIn,
        at,
        None,
    ));
    Ok(next)
}

pub fn charge_bot_feature(
    state: MarketState,
    account_id: &str,
    at: i64,
) -> Result<MarketState, MarketError> {
    if available_balance(&state, account_id) < BOT_FEATURE_COST {
        return fail("积分不足，先签到");
    }
    let mut next = state;
    let len = next.ledger.len();
    next.ledger.push(entry(
        len,
        account_id,
        -BOT_FEATURE_COST,
        PointsReason::BotFee,
        at,
        None,
    ));
    Ok(next)
}

fn assert_price(price: i64) -> Result<(), MarketError> {
    if !(PRICE_MIN..=PRICE_MAX).contains(&price) {
        return Err(MarketError(format!(
            "价格必须是 {PRICE_MIN}~{PRICE_MAX} 的整数"
        )));
    }
    Ok(())
}

fn active_order_of(state: &MarketState, listing_id: &str) -> bool {
    state.orders.iter().any(|o| {
        o.listing_id == listing_id
            && matches!(o.status, OrderStatus::Placed | OrderStatus::Delivered)
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateListingInput {
    pub egg_id: String,
    pub seller_account_id: String,
    pub price: i64,
    pub at: i64,
}

pub fn create_listing(
    state: MarketState,
    input: &CreateListingInput,
) -> Result<MarketState, MarketError> {
    assert_price(input.price)?;
    if state
        .listings
        .iter()
        .any(|l| l.egg_id == input.egg_id && l.status == ListingStatus::Active)
    {
        return fail("这颗蛋已经在售");
    }
    let mut next = state;
    next.listings.push(MarketListing {
        id: format!("l-{}-{}", input.egg_id, input.at),
        egg_id: input.egg_id.clone(),
        seller_account_id: input.seller_account_id.clone(),
        price: input.price,
        status: ListingStatus::Active,
        created_at: input.at,
        updated_at: input.at,
    });
    Ok(next)
}

pub fn change_price(
    state: MarketState,
    listing_id: &str,
    price: i64,
    at: i64,
) -> Result<MarketState, MarketError> {
    assert_price(price)?;
    let Some(listing) = state.listings.iter().find(|l| l.id == listing_id) else {
        return fail("挂单不存在");
    };
    if listing.status != ListingStatus::Active {
        return fail("只有在售的挂单可以改价");
    }
    if active_order_of(&state, listing_id) {
        return fail("已有订单，需先撤单或等单子结束");
    }
    let mut next = state;
    for listing in next.listings.iter_mut().filter(|l| l.id == listing_id) {
        listing.price = price;
        listing.updated_at = at;
    }
    Ok(next)
}

pub fn unlist(state: MarketState, listing_id: &str, at: i64) -> Result<MarketState, MarketError> {
    let Some(listing) = state.listings.iter().find(|l| l.id == listing_id) else {
        return fail("挂单不存在");
    };
    if listing.status != ListingStatus::Active {
        return fail("只有在售的挂单可以下架");
    }
    if active_order_of(&state, listing_id) {
        return fail("已有订单，需先撤单或等单子结束");
    }
    let mut next = state;
    for listing in next.listings.iter_mut().filter(|l| l.id == listing_id) {
        listing.status = ListingStatus::Unlisted;
        listing.updated_at = at;
    }
    Ok(next)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceOrderInput {
    pub listing_id: String,
    pub buyer_account_id: String,
    pub at: i64,
}

pub fn place_order(
    state: MarketState,
    input: &PlaceOrderInput,
) -> Result<MarketState, MarketError> {
    let Some(listing) = state.listings.iter().find(|l| l.id == input.listing_id) else {
        return fail("挂单不存在");
    };
    if listing.status != ListingStatus::Active {
        return fail("这颗蛋已经不在售");
    }
    if listing.seller_account_id == input.buyer_account_id {
        return fail("不能买自己的挂单");
    }
    if active_order_of(&state, &listing.id) {
        return fail("这颗蛋已经被下单");
    }
    if available_balance(&state, &input.buyer_account_id) < listing.price {
        return fail("积分不足");
    }
    let order = MarketOrder {
        id: format!("o-{}-{}", listing.id, input.at),
        listing_id: listing.id.clone(),
        egg_id: listing.egg_id.clone(),
        seller_account_id: listing.seller_account_id.clone(),
        buyer_account_id: input.buyer_account_id.clone(),
        price: listing.price,
        status: OrderStatus::Placed,
        created_at: input.at,
        delivered_at: None,
        confirmed_at: None,
        cancelled_at: None,
    };
    let order_id = order.id.clone();
    let price = listing.price;
    let mut next = state;
    let len = next.ledger.len() + 1;
    next.orders.push(order);
    next.ledger.push(entry(
        len,
        &input.buyer_account_id,
        -price,
        PointsReason::Hold,
        input.at,
        Some(order_id),
    ));
    Ok(next)
}

pub fn mark_delivered(
    state: MarketState,
    order_id: &str,
    at: i64,
) -> Result<MarketState, MarketError> {
    let Some(order) = state.orders.iter().find(|o| o.id == order_id) else {
        return fail("订单不存在");
    };
    if order.status != OrderStatus::Placed {
        return fail("只有待交付的订单可以标记已交付");
    }
    let mut next = state;
    for order in next.orders.iter_mut().filter(|o| o.id == order_id) {
        order.status = OrderStatus::Delivered;
        order.delivered_at = Some(at);
    }
    Ok(next)
}

pub fn confirm_order(
    state: MarketState,
    order_id: &str,
    at: i64,
) -> Result<MarketState, MarketError> {
    let Some(order) = state.orders.iter().find(|o| o.id == order_id) else {
        return fail("订单不存在");
    };
    if order.status != OrderStatus::Delivered {
        return fail("卖家还没标记已交付");
    }
    let (listing_id, seller, price) = (
        order.listing_id.clone(),
        order.seller_account_id.clone(),
        order.price,
    );
    let mut next = state;
    let len = next.ledger.len() + 1;
    for order in next.orders.iter_mut().filter(|o| o.id == order_id) {
        order.status = OrderStatus::Done;
        order.confirmed_at = Some(at);
    }
    for listing in next.listings.iter_mut().filter(|l| l.id == listing_id) {
        listing.status = ListingStatus::Sold;
        listing.updated_at = at;
    }
    next.ledger.push(entry(
        len,
        &seller,
        price,
        PointsReason::Sell,
        at,
        Some(order_id.to_string()),
    ));
    Ok(next)
}

fn cancel(state: MarketState, order_id: &str, at: i64) -> Result<MarketState, MarketError> {
    let Some(order) = state.orders.iter().find(|o| o.id == order_id) else {
        return fail("订单不存在");
    };
    if !matches!(order.status, OrderStatus::Placed | OrderStatus::Delivered) {
        return fail("只有进行中的订单可以取消");
    }
    let (listing_id, buyer, price) = (
        order.listing_id.clone(),
        order.buyer_account_id.clone(),
        order.price,
    );
    let mut next = state;
    let len = next.ledger.len() + 1;
    for order in next.orders.iter_mut().filter(|o| o.id == order_id) {
        order.status = OrderStatus::Cancelled;
        order.cancelled_at = Some(at);
    }
    for listing in next.listings.iter_mut().filter(|l| l.id == listing_id) {
        listing.status = ListingStatus::Active;
        listing.updated_at = at;
    }
    next.ledger.push(entry(
        len,
        &buyer,
        price,
        PointsReason::Refund,
        at,
        Some(order_id.to_string()),
    ));
    Ok(next)
}

pub fn cancel_by_buyer(
    state: MarketState,
    order_id: &str,
    at: i64,
) -> Result<MarketState, MarketError> {
    let Some(order) = state.orders.iter().find(|o| o.id == order_id) else {
        return fail("订单不存在");
    };
    if order.status != OrderStatus::Placed {
        return fail("卖家已交付，撤单需人工处理");
    }
    cancel(state, order_id, at)
}

/// 卖家 N 小时（默认 48）未交付：自动取消并全额退回。
pub fn expire_un_delivered(
    state: MarketState,
    now: i64,
    hours: i64,
) -> Result<MarketState, MarketError> {
    let deadline = now - hours * 3_600_000;
    let due: Vec<String> = state
        .orders
        .iter()
        .filter(|o| o.status == OrderStatus::Placed && o.created_at <= deadline)
        .map(|o| o.id.clone())
        .collect();
    let mut acc = state;
    for id in due {
        acc = cancel(acc, &id, now)?;
    }
    Ok(acc)
}

/// 买家 N 小时（默认 72）未确认：自动确认，分数归卖家。
pub fn auto_confirm_delivered(
    state: MarketState,
    now: i64,
    hours: i64,
) -> Result<MarketState, MarketError> {
    let deadline = now - hours * 3_600_000;
    let due: Vec<String> = state
        .orders
        .iter()
        .filter(|o| o.status == OrderStatus::Delivered && o.delivered_at.unwrap_or(0) <= deadline)
        .map(|o| o.id.clone())
        .collect();
    let mut acc = state;
    for id in due {
        acc = confirm_order(acc, &id, now)?;
    }
    Ok(acc)
}

#[cfg(test)]
mod tests {
    use super::*;

    const AT: i64 = 1_764_000_000_000; // 2025-11-25 前后上海时间

    fn sample() -> MarketState {
        let s = init_points(MarketState::default(), "buyer", AT, 100).unwrap();
        create_listing(
            s,
            &CreateListingInput {
                egg_id: "egg-1".into(),
                seller_account_id: "seller".into(),
                price: 30,
                at: AT,
            },
        )
        .unwrap()
    }

    #[test]
    fn price_bounds_are_enforced() {
        let s = MarketState::default();
        for bad in [0, 1000, -5] {
            let err = create_listing(
                s.clone(),
                &CreateListingInput {
                    egg_id: "e".into(),
                    seller_account_id: "s".into(),
                    price: bad,
                    at: AT,
                },
            )
            .unwrap_err();
            assert_eq!(err.0, "价格必须是 1~999 的整数");
        }
    }

    #[test]
    fn shanghai_day_key_rolls_over_at_utc_16() {
        // 2025-11-25T15:59:59Z = 上海 23:59:59；16:00:00Z = 次日 00:00
        assert_eq!(shanghai_day_key(1_764_086_399_000), "2025-11-25");
        assert_eq!(shanghai_day_key(1_764_086_400_000), "2025-11-26");
        assert_eq!(shanghai_day_key(0), "1970-01-01");
    }

    #[test]
    fn sign_in_once_per_shanghai_day() {
        let s = sign_in(MarketState::default(), "u", AT).unwrap();
        assert_eq!(account_balance(&s, "u"), 50);
        let again = sign_in(s.clone(), "u", AT + 3_600_000).unwrap_err();
        assert_eq!(again.0, "今天已签到");
        let next_day = sign_in(s, "u", AT + 86_400_000).unwrap();
        assert_eq!(account_balance(&next_day, "u"), 100);
    }

    #[test]
    fn bot_feature_requires_two_points() {
        let s = init_points(MarketState::default(), "u", AT, 1).unwrap();
        assert_eq!(
            charge_bot_feature(s, "u", AT).unwrap_err().0,
            "积分不足，先签到"
        );
        let s = init_points(MarketState::default(), "u", AT, 2).unwrap();
        let s = charge_bot_feature(s, "u", AT).unwrap();
        assert_eq!(account_balance(&s, "u"), 0);
    }

    #[test]
    fn init_points_only_once() {
        let s = sample();
        assert_eq!(
            init_points(s, "buyer", AT, 10).unwrap_err().0,
            "该账号已经领过初始积分"
        );
    }

    #[test]
    fn full_order_flow_moves_points_to_seller() {
        let s = sample();
        let listing_id = s.listings[0].id.clone();
        let s = place_order(
            s.clone(),
            &PlaceOrderInput {
                listing_id: listing_id.clone(),
                buyer_account_id: "buyer".into(),
                at: AT + 1,
            },
        )
        .unwrap();
        assert_eq!(account_balance(&s, "buyer"), 70);
        assert_eq!(frozen_balance(&s, "buyer"), 30);
        let order_id = s.orders[0].id.clone();
        let s = mark_delivered(s, &order_id, AT + 2).unwrap();
        // 交付后冻结仍在，直到确认
        assert_eq!(frozen_balance(&s, "buyer"), 30);
        let s = confirm_order(s, &order_id, AT + 3).unwrap();
        assert_eq!(account_balance(&s, "seller"), 30);
        assert_eq!(account_balance(&s, "buyer"), 70);
        assert_eq!(frozen_balance(&s, "buyer"), 0);
        assert_eq!(s.listings[0].status, ListingStatus::Sold);
        assert_eq!(s.orders[0].status, OrderStatus::Done);
        assert_eq!(s.orders[0].confirmed_at, Some(AT + 3));
        assert_eq!(s.ledger.last().unwrap().reason, PointsReason::Sell);
    }

    #[test]
    fn cannot_buy_own_or_insufficient_or_twice() {
        let s = sample();
        let listing_id = s.listings[0].id.clone();
        assert_eq!(
            place_order(
                s.clone(),
                &PlaceOrderInput {
                    listing_id: listing_id.clone(),
                    buyer_account_id: "seller".into(),
                    at: AT
                }
            )
            .unwrap_err()
            .0,
            "不能买自己的挂单"
        );
        assert_eq!(
            place_order(
                s.clone(),
                &PlaceOrderInput {
                    listing_id: listing_id.clone(),
                    buyer_account_id: "poor".into(),
                    at: AT
                }
            )
            .unwrap_err()
            .0,
            "积分不足"
        );
        let s = place_order(
            s.clone(),
            &PlaceOrderInput {
                listing_id: listing_id.clone(),
                buyer_account_id: "buyer".into(),
                at: AT + 1,
            },
        )
        .unwrap();
        assert_eq!(
            place_order(
                s.clone(),
                &PlaceOrderInput {
                    listing_id: listing_id.clone(),
                    buyer_account_id: "buyer".into(),
                    at: AT + 2
                }
            )
            .unwrap_err()
            .0,
            "这颗蛋已经被下单"
        );
        // 有人下单的挂单不能改价、不能下架
        assert_eq!(
            change_price(s.clone(), &listing_id, 40, AT + 3)
                .unwrap_err()
                .0,
            "已有订单，需先撤单或等单子结束"
        );
        assert_eq!(
            unlist(s, &listing_id, AT + 3).unwrap_err().0,
            "已有订单，需先撤单或等单子结束"
        );
    }

    #[test]
    fn price_change_and_unlist_errors() {
        let s = sample();
        let listing_id = s.listings[0].id.clone();
        let s = change_price(s, &listing_id, 50, AT + 10).unwrap();
        assert_eq!(s.listings[0].price, 50);
        assert_eq!(s.listings[0].updated_at, AT + 10);
        let s = unlist(s, &listing_id, AT + 20).unwrap();
        assert_eq!(s.listings[0].status, ListingStatus::Unlisted);
        assert_eq!(
            change_price(s.clone(), "nope", 10, AT).unwrap_err().0,
            "挂单不存在"
        );
        let s2 = sample();
        let s2_id = s2.listings[0].id.clone();
        let s2 = unlist(s2, &s2_id, AT + 1).unwrap();
        assert_eq!(
            change_price(s2.clone(), &s2_id, 10, AT).unwrap_err().0,
            "只有在售的挂单可以改价"
        );
        assert_eq!(
            unlist(s2, &s2_id, AT).unwrap_err().0,
            "只有在售的挂单可以下架"
        );
    }

    #[test]
    fn buyer_cancel_refunds_and_reopens_listing() {
        let s = sample();
        let listing_id = s.listings[0].id.clone();
        let s = place_order(
            s.clone(),
            &PlaceOrderInput {
                listing_id: listing_id.clone(),
                buyer_account_id: "buyer".into(),
                at: AT + 1,
            },
        )
        .unwrap();
        let order_id = s.orders[0].id.clone();
        let s = cancel_by_buyer(s, &order_id, AT + 5).unwrap();
        assert_eq!(account_balance(&s, "buyer"), 100);
        assert_eq!(frozen_balance(&s, "buyer"), 0);
        assert_eq!(s.orders[0].status, OrderStatus::Cancelled);
        assert_eq!(s.orders[0].cancelled_at, Some(AT + 5));
        assert_eq!(s.listings[0].status, ListingStatus::Active);
        assert_eq!(s.listings[0].updated_at, AT + 5);
        // 已取消订单不能再取消
        assert_eq!(
            cancel_by_buyer(s, &order_id, AT + 6).unwrap_err().0,
            "卖家已交付，撤单需人工处理"
        );
    }

    #[test]
    fn delivered_order_cannot_be_cancelled_by_buyer() {
        let s = sample();
        let s = place_order(
            s.clone(),
            &PlaceOrderInput {
                listing_id: s.listings[0].id.clone(),
                buyer_account_id: "buyer".into(),
                at: AT + 1,
            },
        )
        .unwrap();
        let order_id = s.orders[0].id.clone();
        let s = mark_delivered(s, &order_id, AT + 2).unwrap();
        assert_eq!(
            cancel_by_buyer(s.clone(), &order_id, AT + 3).unwrap_err().0,
            "卖家已交付，撤单需人工处理"
        );
        assert_eq!(
            mark_delivered(s, &order_id, AT + 3).unwrap_err().0,
            "只有待交付的订单可以标记已交付"
        );
        assert_eq!(
            confirm_order(sample(), "nope", AT).unwrap_err().0,
            "订单不存在"
        );
        assert_eq!(
            mark_delivered(sample(), "nope", AT).unwrap_err().0,
            "订单不存在"
        );
    }

    #[test]
    fn expire_and_auto_confirm_by_time_windows() {
        let s = sample();
        let s = place_order(
            s.clone(),
            &PlaceOrderInput {
                listing_id: s.listings[0].id.clone(),
                buyer_account_id: "buyer".into(),
                at: AT,
            },
        )
        .unwrap();
        let order_id = s.orders[0].id.clone();
        // 47h 未到期
        let early = expire_un_delivered(s.clone(), AT + 47 * 3_600_000, 48).unwrap();
        assert_eq!(early.orders[0].status, OrderStatus::Placed);
        let expired = expire_un_delivered(s.clone(), AT + 48 * 3_600_000, 48).unwrap();
        assert_eq!(expired.orders[0].status, OrderStatus::Cancelled);
        assert_eq!(account_balance(&expired, "buyer"), 100);
        assert_eq!(expired.listings[0].status, ListingStatus::Active);

        let delivered = mark_delivered(s, &order_id, AT + 1).unwrap();
        let early = auto_confirm_delivered(delivered.clone(), AT + 72 * 3_600_000, 72).unwrap();
        assert_eq!(early.orders[0].status, OrderStatus::Delivered);
        let auto = auto_confirm_delivered(delivered, AT + 1 + 72 * 3_600_000, 72).unwrap();
        assert_eq!(auto.orders[0].status, OrderStatus::Done);
        assert_eq!(account_balance(&auto, "seller"), 30);
        assert_eq!(auto.orders[0].confirmed_at, Some(AT + 1 + 72 * 3_600_000));
    }

    #[test]
    fn state_serializes_in_camel_case() {
        let s = sample();
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["listings"][0]["eggId"], "egg-1");
        assert_eq!(v["listings"][0]["status"], "active");
        assert!(v["orders"].as_array().unwrap().is_empty());
        assert_eq!(v["ledger"][0]["accountId"], "buyer");
        assert_eq!(v["ledger"][0]["reason"], "init");
        assert!(v["ledger"][0].get("orderId").is_none());
        let back: MarketState = serde_json::from_value(v).unwrap();
        assert_eq!(back, s);
    }
}
