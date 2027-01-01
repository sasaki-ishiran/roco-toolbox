//! 旧概念话术的中性化（移植自 `src/shared/neutralCopy.ts`）。
pub fn neutral_group_words(text: &str) -> String {
    text.replace("组内广场", "集市")
        .replace("我的收集", "计划收集")
        .replace("小组", "换蛋页")
        .replace("组员", "对方")
        .replace("组长", "管理员")
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replaces_legacy_words() {
        assert_eq!(
            neutral_group_words("小组组员在组内广场给我收集，组长审核"),
            "换蛋页对方在集市给我收集，管理员审核"
        );
        assert_eq!(neutral_group_words("没有旧词"), "没有旧词");
    }
}
