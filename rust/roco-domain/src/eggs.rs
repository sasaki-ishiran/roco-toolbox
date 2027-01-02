//! 可孵蛋蛋组范围的单源定义（对应 `src/domain/eggs.ts`）。
//!
//! 洛克王国可孵蛋的蛋组是 2~15（1 是「未发现」，不可孵蛋）。

pub const EGG_GROUP_MIN: i32 = 2;
pub const EGG_GROUP_MAX: i32 = 15;

/// 该蛋组是否可孵蛋（蛋组 2~15）。
pub fn is_breedable_group(group_id: i32) -> bool {
    (EGG_GROUP_MIN..=EGG_GROUP_MAX).contains(&group_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn breedable_range_is_2_to_15() {
        assert!(!is_breedable_group(0));
        assert!(!is_breedable_group(1));
        assert!(is_breedable_group(2));
        assert!(is_breedable_group(15));
        assert!(!is_breedable_group(16));
        assert!(!is_breedable_group(-1));
    }
}
