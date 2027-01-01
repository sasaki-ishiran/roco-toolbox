//! 配窝方案中的精灵个体（对应 `src/domain/nestPlan.ts` 的 `NestPet`）。
//!
//! `NestPet` 是配窝、换蛋、缺口补法共用的展示/计算单元：`key` 用于识别学院小窝那只，
//! 其余字段保留个体原始数据，序列化形状与 TypeScript 一致（`box` 字段在 Rust 中写作 `box_`）。

use serde::{Deserialize, Serialize};

use std::collections::HashMap;

use crate::bonuses::IndividualBonus;
use crate::pet_filters::{OwnedPet, PetGender};
use crate::species::{species_display_name, Species};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct NestPet {
    /// 唯一标识（`账号#账号内序号`）。
    pub key: String,
    /// 形态 gameId：只用于取头像，不参与配对判断。
    pub game_id: u32,
    pub name: String,
    pub account: String,
    pub gender: PetGender,
    pub nature: String,
    pub voice_db: f64,
    pub medal_body: String,
    /// 身高 / 体重百分位（缺数据为 None）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height_percent: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weight_percent: Option<f64>,
    /// 个体三维；老备份没有这一项时为 None（序列化时不写这个键）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub individual_bonuses: Option<Vec<IndividualBonus>>,
    /// 游戏里的位置（如「盒子29 第4位」）。
    #[serde(rename = "box")]
    pub box_: String,
}

/// 精灵位置标签（`src/domain/coverageDetail.ts` 的 `boxLabel`）。
pub fn box_label(pet: &OwnedPet) -> String {
    let Some(box_group) = pet.box_group.as_deref().filter(|s| !s.is_empty()) else {
        return "位置未知".to_string();
    };
    match pet.slot_order {
        Some(order) => format!("{} 第{}位", box_group, order),
        None => box_group.to_string(),
    }
}

/// `OwnedPet` → `NestPet`（母本 / 配窝建议共用的展示转换）。
pub fn owned_to_nest_pet(
    pet: &OwnedPet,
    key: String,
    by_game_id: &HashMap<u32, &Species>,
) -> NestPet {
    let individual_bonuses = pet
        .individual_bonuses
        .as_ref()
        .filter(|list| !list.is_empty())
        .cloned();
    NestPet {
        key,
        game_id: pet.game_id,
        name: species_display_name(by_game_id.get(&pet.game_id).copied(), &pet.name),
        account: pet.account.clone(),
        gender: if pet.gender == PetGender::Male {
            PetGender::Male
        } else {
            PetGender::Female
        },
        nature: pet.nature.clone(),
        voice_db: pet.voice_db,
        medal_body: pet.medal_body.clone(),
        height_percent: pet.height_percent,
        weight_percent: pet.weight_percent,
        individual_bonuses,
        box_: box_label(pet),
    }
}
