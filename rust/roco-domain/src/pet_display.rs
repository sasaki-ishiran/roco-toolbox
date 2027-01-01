//! 精灵展示辅助：奖牌 / 稀有度图标映射与官方头像地址（对应 `src/domain/petIcons.ts`、`src/domain/petAvatar.ts`）。
//!
//! 这里只做「名字 / 数值 → 静态资源路径」的纯映射，不判断该不该显示；
//! 空值、非有限数值与未知标签一律返回 `None`（`voice_medal_label` 例外，返回空串或原标签）。

/// 腾讯官方素材 CDN（资源清单取自蛋神助手 1.2.8 的 official-resources manifest）。
pub const OFFICIAL_CDN_ROOT: &str = "https://game.gtimg.cn/images/rocom/rocodata";

/// 体型奖牌：大块头 / 小不点（游戏里的奖牌图标）。
pub fn body_medal_icon(medal_body: Option<&str>) -> Option<&'static str> {
    match medal_body {
        Some("大块头") => Some("/ui/medals/1001.png"),
        Some("小不点") => Some("/ui/medals/1002.png"),
        _ => None,
    }
}

/// 声音奖牌：只有满分两端才显示（+100 婉转声 / -100 粗嗓门）。
/// 严格相等：96、99.5 都不显示。
pub fn voice_medal_icon(voice_db: Option<f64>) -> Option<&'static str> {
    let voice_db = voice_db.filter(|v| v.is_finite())?;
    if voice_db == 100.0 {
        Some("/ui/medals/1026.png")
    } else if voice_db == -100.0 {
        Some("/ui/medals/1025.png")
    } else {
        None
    }
}

/// 精灵本体的体型奖牌（满体重 / 零体重用 MAX / MIN 缎带版本）。
/// `weight_percent` 仅接受有限数值；大块头 ≥ 100 → 1001-max，小不点 ≤ 0 → 1002-min。
pub fn pet_body_medal_icon(
    medal_body: Option<&str>,
    weight_percent: Option<f64>,
) -> Option<&'static str> {
    let percent = weight_percent.filter(|v| v.is_finite());
    match medal_body {
        Some("大块头") => Some(if percent.is_some_and(|p| p >= 100.0) {
            "/ui/medals/1001-max.png"
        } else {
            "/ui/medals/1001.png"
        }),
        Some("小不点") => Some(if percent.is_some_and(|p| p <= 0.0) {
            "/ui/medals/1002-min.png"
        } else {
            "/ui/medals/1002.png"
        }),
        _ => None,
    }
}

/// 精灵本体声音奖牌：±100 用 MAX 缎带图，±96 档用普通奖牌图。
pub fn pet_voice_medal_icon(voice_db: Option<f64>) -> Option<&'static str> {
    let voice_db = voice_db.filter(|v| v.is_finite())?;
    if voice_db >= 100.0 {
        Some("/ui/medals/1026-max.png")
    } else if voice_db <= -100.0 {
        Some("/ui/medals/1025-max.png")
    } else if voice_db >= 96.0 {
        Some("/ui/medals/1026.png")
    } else if voice_db <= -96.0 {
        Some("/ui/medals/1025.png")
    } else {
        None
    }
}

/// 声音奖牌的名字（±96 档同样有名字）。
pub fn voice_medal_name(voice_db: Option<f64>) -> Option<&'static str> {
    let voice_db = voice_db.filter(|v| v.is_finite())?;
    if voice_db >= 96.0 {
        Some("婉转声")
    } else if voice_db <= -96.0 {
        Some("粗嗓门")
    } else {
        None
    }
}

/// 需求 / 目标里的声音取图：`+100` / `-100` 用 MAX 缎带图，`婉转声` / `粗嗓门` 用普通图。
pub fn voice_medal_icon_by_label(label: Option<&str>) -> Option<&'static str> {
    match label {
        Some("+100") => Some("/ui/medals/1026-max.png"),
        Some("-100") => Some("/ui/medals/1025-max.png"),
        Some("婉转声") => Some("/ui/medals/1026.png"),
        Some("粗嗓门") => Some("/ui/medals/1025.png"),
        _ => None,
    }
}

/// 体型目标取图：`满体重` / `零体重` 是极端档，`大块头` / `小不点` 回落到普通奖牌。
pub fn body_medal_icon_by_label(label: Option<&str>) -> Option<&'static str> {
    match label {
        Some("满体重") => Some("/ui/medals/1001-max.png"),
        Some("零体重") => Some("/ui/medals/1002-min.png"),
        _ => body_medal_icon(label),
    }
}

/// 声音目标的名字（`+100` → 婉转声、`-100` → 粗嗓门）；空值返回空串，其余原样返回。
pub fn voice_medal_label(label: Option<&str>) -> &str {
    match label {
        Some("+100") | Some("婉转声") => "婉转声",
        Some("-100") | Some("粗嗓门") => "粗嗓门",
        Some(other) => other,
        None => "",
    }
}

/// 稀有度徽标：异色 / 炫彩 / 异色炫彩（`shiny-bw` 暂不给图）。
pub fn rarity_icon(kind: Option<&str>) -> Option<&'static str> {
    match kind {
        Some("shiny") => Some("/ui/rarity/shiny.png"),
        Some("colorful") => Some("/ui/rarity/colorful.png"),
        Some("shiny-colorful") => Some("/ui/rarity/shiny-colorful.png"),
        _ => None,
    }
}

/// 精灵头像地址：官方 CDN 的 256×256 透明 PNG，按形态 `gameId` 拼路径。
/// 缺失、非正整数返回 `None`；异色档文件名 `icon_yise.png`，其余 `icon.png`。
pub fn pet_avatar_url(game_id: Option<u64>, variant: Option<&str>) -> Option<String> {
    let game_id = game_id.filter(|id| *id > 0)?;
    let file = if variant == Some("shiny") {
        "icon_yise.png"
    } else {
        "icon.png"
    };
    Some(format!("{OFFICIAL_CDN_ROOT}/jingling/{game_id}/{file}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn body_medals() {
        assert_eq!(body_medal_icon(Some("大块头")), Some("/ui/medals/1001.png"));
        assert_eq!(body_medal_icon(Some("小不点")), Some("/ui/medals/1002.png"));
        assert_eq!(body_medal_icon(Some("")), None);
        assert_eq!(body_medal_icon(None), None);
        assert_eq!(
            body_medal_icon_by_label(Some("满体重")),
            Some("/ui/medals/1001-max.png")
        );
        assert_eq!(
            body_medal_icon_by_label(Some("零体重")),
            Some("/ui/medals/1002-min.png")
        );
        assert_eq!(
            body_medal_icon_by_label(Some("大块头")),
            Some("/ui/medals/1001.png")
        );
        assert_eq!(body_medal_icon_by_label(Some("不挑")), None);
    }

    #[test]
    fn voice_medals() {
        assert_eq!(voice_medal_icon(Some(100.0)), Some("/ui/medals/1026.png"));
        assert_eq!(voice_medal_icon(Some(-100.0)), Some("/ui/medals/1025.png"));
        assert_eq!(voice_medal_icon(Some(96.0)), None);
        assert_eq!(voice_medal_icon(Some(f64::NAN)), None);
        assert_eq!(voice_medal_name(Some(96.0)), Some("婉转声"));
        assert_eq!(voice_medal_name(Some(-96.0)), Some("粗嗓门"));
        assert_eq!(voice_medal_name(Some(95.9)), None);
        assert_eq!(voice_medal_label(Some("+100")), "婉转声");
        assert_eq!(voice_medal_label(Some("-100")), "粗嗓门");
        assert_eq!(voice_medal_label(Some("婉转声")), "婉转声");
        assert_eq!(voice_medal_label(Some("粗嗓门")), "粗嗓门");
        assert_eq!(voice_medal_label(Some("")), "");
        assert_eq!(voice_medal_label(Some("其他")), "其他");
        assert_eq!(voice_medal_label(None), "");
    }

    #[test]
    fn pet_medals_and_rarity() {
        assert_eq!(
            pet_body_medal_icon(Some("大块头"), Some(100.0)),
            Some("/ui/medals/1001-max.png")
        );
        assert_eq!(
            pet_body_medal_icon(Some("大块头"), Some(99.5)),
            Some("/ui/medals/1001.png")
        );
        assert_eq!(
            pet_body_medal_icon(Some("大块头"), None),
            Some("/ui/medals/1001.png")
        );
        assert_eq!(
            pet_body_medal_icon(Some("大块头"), Some(f64::INFINITY)),
            Some("/ui/medals/1001.png")
        );
        assert_eq!(
            pet_body_medal_icon(Some("小不点"), Some(0.0)),
            Some("/ui/medals/1002-min.png")
        );
        assert_eq!(
            pet_body_medal_icon(Some("小不点"), Some(-0.0)),
            Some("/ui/medals/1002-min.png")
        );
        assert_eq!(
            pet_body_medal_icon(Some("小不点"), Some(2.0)),
            Some("/ui/medals/1002.png")
        );
        assert_eq!(pet_body_medal_icon(Some(""), Some(100.0)), None);

        assert_eq!(
            pet_voice_medal_icon(Some(100.0)),
            Some("/ui/medals/1026-max.png")
        );
        assert_eq!(
            pet_voice_medal_icon(Some(250.0)),
            Some("/ui/medals/1026-max.png")
        );
        assert_eq!(
            pet_voice_medal_icon(Some(-100.0)),
            Some("/ui/medals/1025-max.png")
        );
        assert_eq!(pet_voice_medal_icon(Some(99.5)), Some("/ui/medals/1026.png"));
        assert_eq!(pet_voice_medal_icon(Some(96.0)), Some("/ui/medals/1026.png"));
        assert_eq!(pet_voice_medal_icon(Some(-96.0)), Some("/ui/medals/1025.png"));
        assert_eq!(pet_voice_medal_icon(Some(95.9)), None);
        assert_eq!(pet_voice_medal_icon(Some(f64::NAN)), None);
        assert_eq!(pet_voice_medal_icon(None), None);

        assert_eq!(
            rarity_icon(Some("shiny")),
            Some("/ui/rarity/shiny.png")
        );
        assert_eq!(
            rarity_icon(Some("colorful")),
            Some("/ui/rarity/colorful.png")
        );
        assert_eq!(
            rarity_icon(Some("shiny-colorful")),
            Some("/ui/rarity/shiny-colorful.png")
        );
        assert_eq!(rarity_icon(Some("shiny-bw")), None);
        assert_eq!(rarity_icon(None), None);
    }

    #[test]
    fn avatar_url() {
        assert_eq!(
            pet_avatar_url(Some(3001), None),
            Some(format!("{OFFICIAL_CDN_ROOT}/jingling/3001/icon.png"))
        );
        assert_eq!(
            pet_avatar_url(Some(3001), Some("shiny")),
            Some(format!("{OFFICIAL_CDN_ROOT}/jingling/3001/icon_yise.png"))
        );
        assert_eq!(
            pet_avatar_url(Some(3001), Some("weird")),
            Some(format!("{OFFICIAL_CDN_ROOT}/jingling/3001/icon.png"))
        );
        assert_eq!(pet_avatar_url(None, None), None);
        assert_eq!(pet_avatar_url(Some(0), None), None);
        assert_eq!(pet_avatar_url(Some(0), Some("shiny")), None);
    }
}
