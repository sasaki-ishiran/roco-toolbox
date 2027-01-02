//! 「绑定游戏号」的四个勾选态与文案（移植自 `src/domain/collectionBinding.ts`）。

use serde::{Deserialize, Serialize};

/// 四个勾选态：线上是否已发布 × 本次是否勾选。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum BindingState {
    #[serde(rename = "已绑定")]
    Bound,
    #[serde(rename = "将绑定")]
    WillBind,
    #[serde(rename = "将解绑")]
    WillUnbind,
    #[serde(rename = "未绑定")]
    Unbound,
}

impl BindingState {
    pub fn as_str(self) -> &'static str {
        match self {
            BindingState::Bound => "已绑定",
            BindingState::WillBind => "将绑定",
            BindingState::WillUnbind => "将解绑",
            BindingState::Unbound => "未绑定",
        }
    }
}

/// 已发布 + 勾着 = 已绑定；已发布 + 取消 = 将解绑；未发布 + 勾上 = 将绑定；否则未绑定。
pub fn binding_state_of(selected: bool, published: bool) -> BindingState {
    if published {
        if selected {
            BindingState::Bound
        } else {
            BindingState::WillUnbind
        }
    } else if selected {
        BindingState::WillBind
    } else {
        BindingState::Unbound
    }
}

/// 「将解绑」确认文案：解绑 = 机器人马上认不到这个号，必须把号名列出来。
pub fn unbind_confirm_text(names: &[String]) -> String {
    let list = names.join("、");
    let count = names.len();
    format!("解绑后机器人就认不到这些游戏号了：{list}。确定要解绑这 {count} 个号吗？")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn published_accounts_toggle_between_bound_and_will_unbind() {
        assert_eq!(binding_state_of(true, true), BindingState::Bound);
        assert_eq!(binding_state_of(false, true), BindingState::WillUnbind);
        assert_eq!(binding_state_of(true, true).as_str(), "已绑定");
        assert_eq!(binding_state_of(false, true).as_str(), "将解绑");
    }

    #[test]
    fn unpublished_accounts_toggle_between_will_bind_and_unbound() {
        assert_eq!(binding_state_of(true, false), BindingState::WillBind);
        assert_eq!(binding_state_of(false, false), BindingState::Unbound);
        assert_eq!(binding_state_of(true, false).as_str(), "将绑定");
        assert_eq!(binding_state_of(false, false).as_str(), "未绑定");
    }

    #[test]
    fn unbind_confirmation_lists_names_count_and_consequence() {
        let text = unbind_confirm_text(&["主号".into(), "小号".into()]);
        assert!(text.contains("主号、小号"));
        assert!(text.contains("2 个号"));
        assert!(text.contains("认不到"));
    }
}
