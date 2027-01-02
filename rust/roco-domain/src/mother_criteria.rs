//! 母本达标口径（对应 `src/domain/motherCriteria.ts`）。

use crate::pet_filters::{
    breeding_body_grade_of, matches_target_grade, matches_voice_option, MotherGroup, OwnedPet,
    PetGender, TargetGrade, TargetMode,
};

/// 母本条件。`voices` / `bodies` 使用 TS 字符串（如 `"+100"`、`"大块头"`），
/// 缺失 `grades` 时按旧版体型 × 声音解释；空 `voices` / `bodies` 表示不限。
#[derive(Debug, Clone, Default, PartialEq)]
pub struct MotherCriteria {
    pub voices: Vec<String>,
    pub bodies: Vec<String>,
    pub grades: Option<Vec<TargetGrade>>,
    pub target_mode: Option<TargetMode>,
    pub recommended_natures: bool,
}

/// 默认 = 大块头/小不点 × +100/-100。
pub fn default_mother_criteria() -> MotherCriteria {
    MotherCriteria {
        voices: vec!["+100".to_string(), "-100".to_string()],
        bodies: vec!["大块头".to_string(), "小不点".to_string()],
        grades: None,
        target_mode: None,
        recommended_natures: false,
    }
}

pub fn mother_voices_for_mode(mode: TargetMode) -> Vec<String> {
    if mode == TargetMode::Perfect {
        vec!["+100".to_string(), "-100".to_string()]
    } else {
        vec!["婉转声".to_string(), "粗嗓门".to_string()]
    }
}

/// 有效声音选择：与当前模式无交集时换成该模式全集；原始选择为空保持为空（不限）。
pub fn effective_mother_voices(voices: &[String], mode: TargetMode) -> Vec<String> {
    let allowed = mother_voices_for_mode(mode);
    let active: Vec<String> = voices
        .iter()
        .filter(|voice| allowed.contains(voice))
        .cloned()
        .collect();
    if !active.is_empty() {
        return active;
    }
    if !voices.is_empty() {
        return allowed;
    }
    Vec::new()
}

pub fn matches_mother_voice(voice_db: f64, voices: &[String]) -> bool {
    voices
        .iter()
        .any(|voice| matches_voice_option(voice_db, voice))
}

pub fn matches_mother_body(pet: &OwnedPet, bodies: &[String]) -> bool {
    if bodies.is_empty() {
        return true;
    }
    breeding_body_grade_of(pet)
        .map(|body| bodies.iter().any(|b| b == body.as_str()))
        .unwrap_or(false)
}

/// 单只是否为达标母本；`only_mother=false` 时允许任意性别。
pub fn is_qualified_mother<F>(
    pet: &OwnedPet,
    criteria: &MotherCriteria,
    natures_of: Option<F>,
    only_mother: bool,
) -> bool
where
    F: Fn(u32) -> Vec<String>,
{
    if only_mother && pet.gender != PetGender::Female {
        return false;
    }
    if let Some(grades) = criteria.grades.as_ref() {
        let target_mode = criteria.target_mode.unwrap_or(TargetMode::Perfect);
        if !grades
            .iter()
            .any(|&grade| matches_target_grade(pet, grade, target_mode))
        {
            return false;
        }
    } else {
        if !matches_mother_body(pet, &criteria.bodies) {
            return false;
        }
        if !criteria.voices.is_empty() && !matches_mother_voice(pet.voice_db, &criteria.voices) {
            return false;
        }
    }
    if criteria.recommended_natures {
        let allowed = match natures_of {
            Some(ref resolver) => resolver(pet.game_id),
            None => Vec::new(),
        };
        if allowed.is_empty() || !allowed.iter().any(|n| n == &pet.nature) {
            return false;
        }
    }
    true
}

/// 这条蛋（血脉）是否已收集 = 归属它的任意一只精灵是达标母本。
pub fn is_chain_collected<F>(
    group: &MotherGroup,
    owned: &[OwnedPet],
    criteria: &MotherCriteria,
    natures_of: Option<F>,
    only_mother: bool,
) -> bool
where
    F: Fn(u32) -> Vec<String>,
{
    group.member_indexes.iter().any(|&index| {
        owned
            .get(index)
            .is_some_and(|pet| is_qualified_mother(pet, criteria, natures_of.as_ref(), only_mother))
    })
}

/// 已收集的蛋数（看板卡与母本页共用这一个计数）。
pub fn count_qualified_mother_chains<F>(
    groups: &[MotherGroup],
    owned: &[OwnedPet],
    criteria: &MotherCriteria,
    natures_of: Option<F>,
    only_mother: bool,
) -> usize
where
    F: Fn(u32) -> Vec<String>,
{
    groups
        .iter()
        .filter(|group| {
            is_chain_collected(group, owned, criteria, natures_of.as_ref(), only_mother)
        })
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pet_filters::{MotherClass, PetGrade};

    fn pet(over: impl FnOnce(&mut OwnedPet)) -> OwnedPet {
        let mut p = OwnedPet {
            game_id: 1,
            name: "x".to_string(),
            gender: PetGender::Female,
            nature: "开朗".to_string(),
            voice_db: 100.0,
            medal_body: "大块头".to_string(),
            is_shiny: false,
            account: "甲".to_string(),
            ..OwnedPet::default()
        };
        over(&mut p);
        p
    }

    fn group(chain_key: &str, member_indexes: Vec<usize>) -> MotherGroup {
        MotherGroup {
            chain_key: chain_key.to_string(),
            egg_game_id: chain_key.trim_start_matches("egg:").parse().unwrap(),
            form_game_id: None,
            collected: false,
            quality: false,
            mother_class: None::<MotherClass>,
            form_label: "某蛋".to_string(),
            number: "001".to_string(),
            egg_groups: vec![14],
            member_indexes,
        }
    }

    fn default_criteria() -> MotherCriteria {
        MotherCriteria {
            voices: vec!["+100".to_string(), "-100".to_string()],
            bodies: vec!["大块头".to_string(), "小不点".to_string()],
            ..Default::default()
        }
    }

    #[test]
    fn only_female_with_matching_body_and_voice_qualifies() {
        let c = default_criteria();
        assert!(is_qualified_mother(
            &pet(|_| {}),
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(!is_qualified_mother(
            &pet(|p| p.gender = PetGender::Male),
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(!is_qualified_mother(
            &pet(|p| p.medal_body = String::new()),
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(!is_qualified_mother(
            &pet(|p| p.voice_db = 98.0),
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(is_qualified_mother(
            &pet(|p| {
                p.voice_db = -100.0;
                p.medal_body = "小不点".to_string();
            }),
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
    }

    #[test]
    fn allowing_males_counts_them_as_collected() {
        let c = default_criteria();
        let male = pet(|p| p.gender = PetGender::Male);
        let owned = vec![male.clone()];
        let g = group("egg:1", vec![0]);
        assert!(!is_qualified_mother(
            &male,
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(is_qualified_mother(
            &male,
            &c,
            None::<fn(u32) -> Vec<String>>,
            false
        ));
        let grades = MotherCriteria {
            grades: Some(vec![TargetGrade::from(PetGrade::DaWan)]),
            target_mode: Some(TargetMode::Perfect),
            ..c.clone()
        };
        assert!(is_qualified_mother(
            &male,
            &grades,
            None::<fn(u32) -> Vec<String>>,
            false
        ));
        assert!(!is_chain_collected(
            &g,
            &owned,
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(is_chain_collected(
            &g,
            &owned,
            &c,
            None::<fn(u32) -> Vec<String>>,
            false
        ));
        assert_eq!(
            count_qualified_mother_chains(&[g], &owned, &c, None::<fn(u32) -> Vec<String>>, true),
            0
        );
        let owned2 = vec![pet(|p| p.gender = PetGender::Male)];
        let g2 = group("egg:1", vec![0]);
        assert_eq!(
            count_qualified_mother_chains(
                &[g2],
                &owned2,
                &c,
                None::<fn(u32) -> Vec<String>>,
                false
            ),
            1
        );
    }

    #[test]
    fn height_extremes_without_medal_mean_body() {
        let big_only = MotherCriteria {
            voices: vec!["+100".to_string()],
            bodies: vec!["大块头".to_string()],
            ..Default::default()
        };
        let small_only = MotherCriteria {
            voices: vec!["+100".to_string()],
            bodies: vec!["小不点".to_string()],
            ..Default::default()
        };
        assert!(is_qualified_mother(
            &pet(|p| {
                p.medal_body = String::new();
                p.height_percent = Some(100.0);
                p.weight_percent = Some(1.0);
            }),
            &big_only,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(is_qualified_mother(
            &pet(|p| {
                p.medal_body = String::new();
                p.height_percent = Some(0.0);
                p.weight_percent = Some(99.0);
            }),
            &small_only,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(!is_qualified_mother(
            &pet(|p| {
                p.medal_body = String::new();
                p.height_percent = Some(99.9);
                p.weight_percent = Some(99.0);
            }),
            &big_only,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(!is_qualified_mother(
            &pet(|p| {
                p.medal_body = "小不点".to_string();
                p.height_percent = Some(100.0);
                p.weight_percent = Some(0.0);
            }),
            &big_only,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(!is_qualified_mother(
            &pet(|p| p.medal_body = String::new()),
            &big_only,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
    }

    #[test]
    fn medal_overrides_height_and_weight() {
        let big_only = MotherCriteria {
            voices: vec!["+100".to_string()],
            bodies: vec!["大块头".to_string()],
            ..Default::default()
        };
        assert!(is_qualified_mother(
            &pet(|p| {
                p.height_percent = Some(50.0);
                p.weight_percent = Some(90.0);
            }),
            &big_only,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(!is_qualified_mother(
            &pet(|p| {
                p.medal_body = "小不点".to_string();
                p.height_percent = Some(100.0);
            }),
            &big_only,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
    }

    #[test]
    fn recommended_natures_require_resolvable_match() {
        let c = MotherCriteria {
            voices: vec!["+100".to_string()],
            bodies: vec!["大块头".to_string()],
            recommended_natures: true,
            ..Default::default()
        };
        let natures_of = |id: u32| {
            if id == 1 {
                vec!["固执".to_string()]
            } else {
                Vec::new()
            }
        };
        assert!(is_qualified_mother(
            &pet(|p| p.nature = "固执".to_string()),
            &c,
            Some(natures_of),
            true
        ));
        assert!(!is_qualified_mother(
            &pet(|p| p.nature = "开朗".to_string()),
            &c,
            Some(natures_of),
            true
        ));
        assert!(!is_qualified_mother(
            &pet(|p| p.nature = "固执".to_string()),
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        let off = MotherCriteria {
            recommended_natures: false,
            ..c.clone()
        };
        assert!(is_qualified_mother(
            &pet(|p| p.nature = "开朗".to_string()),
            &off,
            Some(natures_of),
            true
        ));
    }

    #[test]
    fn grade_combinations_and_modes() {
        let c = MotherCriteria {
            voices: vec!["+100".to_string()],
            bodies: vec!["大块头".to_string(), "小不点".to_string()],
            grades: Some(vec![
                TargetGrade::from(PetGrade::DaWan),
                TargetGrade::from(PetGrade::XiaoWan),
            ]),
            target_mode: Some(TargetMode::Perfect),
            ..Default::default()
        };
        assert!(is_qualified_mother(
            &pet(|p| p.voice_db = 100.0),
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(is_qualified_mother(
            &pet(|p| {
                p.medal_body = "小不点".to_string();
                p.voice_db = 100.0;
            }),
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(!is_qualified_mother(
            &pet(|p| p.voice_db = -100.0),
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        assert!(!is_qualified_mother(
            &pet(|p| p.voice_db = 98.0),
            &c,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
        let medal = MotherCriteria {
            grades: Some(vec![TargetGrade::from(PetGrade::DaWan)]),
            target_mode: Some(TargetMode::Medal),
            ..c
        };
        assert!(is_qualified_mother(
            &pet(|p| p.voice_db = 97.0),
            &medal,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
    }

    #[test]
    fn empty_dimension_means_anything() {
        let body_any = MotherCriteria {
            voices: vec!["+100".to_string(), "-100".to_string()],
            bodies: vec![],
            ..Default::default()
        };
        assert!(is_qualified_mother(
            &pet(|p| p.medal_body = String::new()),
            &body_any,
            None::<fn(u32) -> Vec<String>>,
            true
        ));
    }

    #[test]
    fn effective_voices_follow_mode() {
        assert_eq!(
            effective_mother_voices(
                &["+100".to_string(), "-100".to_string()],
                TargetMode::Perfect
            ),
            vec!["+100", "-100"]
        );
        assert_eq!(
            effective_mother_voices(&["+100".to_string(), "-100".to_string()], TargetMode::Medal),
            vec!["婉转声", "粗嗓门"]
        );
        assert_eq!(
            effective_mother_voices(&[], TargetMode::Medal),
            Vec::<String>::new()
        );
    }

    #[test]
    fn counts_groups_with_qualified_mothers() {
        let owned = vec![
            pet(|p| p.voice_db = 100.0),
            pet(|p| {
                p.voice_db = 10.0;
                p.medal_body = String::new();
            }),
        ];
        let groups = vec![
            group("egg:1", vec![0]),
            group("egg:2", vec![1]),
            group("egg:3", vec![]),
        ];
        let c = default_criteria();
        assert_eq!(
            count_qualified_mother_chains(
                &groups,
                &owned,
                &c,
                None::<fn(u32) -> Vec<String>>,
                true
            ),
            1
        );
        let narrowed = MotherCriteria {
            voices: vec!["-100".to_string()],
            bodies: vec!["小不点".to_string()],
            ..Default::default()
        };
        assert_eq!(
            count_qualified_mother_chains(
                &groups,
                &owned,
                &narrowed,
                None::<fn(u32) -> Vec<String>>,
                true
            ),
            0
        );
    }
}
