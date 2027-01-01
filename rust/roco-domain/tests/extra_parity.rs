//! One cross-runtime smoke vector per extra module. Regenerate with vite-node rust/scripts/extra-golden.ts.
use roco_domain::*;
use serde_json::{json, Value};
#[test]
fn extra_parity() {
    let state = egg_workflow::empty_egg_workflow();
    let cell = json!({"groupId":1,"natureName":"A","grade":"大婉"});
    let expected: Value = serde_json::from_str(include_str!("extra-golden.json")).unwrap();
    let mut failures = Vec::new();
    macro_rules! check {
        ($key:ident, $result:expr) => {{
            let key = stringify!($key);
            let actual = json!($result);
            let want = expected.get(key).expect(key);
            if actual != *want && !(actual.is_number() && actual.as_f64() == want.as_f64()) {
                failures.push(format!("{key}: {actual} != {want}"));
            }
        }};
    }
    check!(
        species,
        species::species_display_name(
            Some(&species::Species {
                name: "甲".into(),
                form: Some("夏天".into()),
                official_name: Some("甲_夏".into()),
                ..Default::default()
            }),
            "乙"
        )
    );
    check!(
        mother_criteria,
        mother_criteria::mother_voices_for_mode(pet_filters::TargetMode::Perfect)
    );
    check!(
        swap_plan,
        swap_plan::rank_swap_wishes(&swap_plan::RankSwapWishesInput {
            species: &[],
            owned: &[],
            mode: pet_filters::TargetMode::Perfect,
            egg_group_names: &Default::default(),
            owned_egg_game_ids: &Default::default(),
            male_capable_game_ids: &Default::default(),
            chain_top_natures: None,
            coverage: &stud_coverage::StudCoverageResult {
                total: 0,
                covered: 0,
                cells: vec![],
                group_summary: vec![],
                passed_groups: 0,
                group_count: 0
            }
        })
    );
    check!(account_identity, account_identity::account_key_of("甲", 7));
    check!(backup, backup::backup_file_name("2026-12-30T00:01:02Z"));
    check!(birth_log, birth_log::birth_log_of(&state, "a", None));
    check!(body_size, body_size::body_medal_of(None, Some(1.)));
    check!(
        bonuses,
        bonuses::individual_bonuses_from_raw_hex(Some("01020304"))
    );
    check!(
        collection_groups,
        collection_groups::mother_voices_for_target_mode("medal")
    );
    check!(eavon_offline, eavon_offline::is_eavon_offline());
    check!(egg_gift, egg_gift::member_pair_key_of("b", "a"));
    check!(
        egg_label_sync,
        egg_label_sync::label_sync_actions(&state, &state, "a")
    );
    check!(egg_labeling, egg_labeling::chuanwo_of_parents(None));
    check!(egg_labels, egg_labels::voice_label_of(Some(75.)));
    check!(
        egg_matching,
        egg_matching::can_circulate_egg(
            &serde_json::from_value(json!({"status":"available","kind":"normal"})).unwrap()
        )
    );
    check!(
        egg_migration,
        egg_migration::migrate_egg_demands(&[], &[], &[]).unwrap()
    );
    check!(
        egg_obtained_at,
        egg_obtained_at::obtained_at_of(Some("2025-01-01T12:00:00Z"))
    );
    check!(
        egg_parent_info,
        egg_parent_info::is_green_nest_egg(&Default::default(), None)
    );
    check!(egg_patrol, egg_patrol::patrol_window_open(0.));
    check!(
        egg_patrol_stock,
        egg_patrol_stock::mutation_kind_of(Some("异色"))
    );
    check!(
        egg_store,
        egg_store::list_blocked_reason(&Default::default())
    );
    check!(
        egg_task_actions,
        egg_task_actions::egg_task_ready(&Default::default())
    );
    check!(egg_workflow, egg_workflow::empty_egg_workflow());
    check!(
        egg_workflow_apply,
        egg_workflow_apply::apply_egg_action(&state, "g", "a", &json!({"type":"unknown"}), 0.)
            .unwrap_err()
    );
    check!(eggs, eggs::is_breedable_group(1));
    check!(
        gap_fill,
        gap_fill::find_stud_gap_fill(&serde_json::from_value(cell.clone()).unwrap(), &[], &[])
    );
    check!(gender, gender::gender_share_of(None, gender::Gender::Male));
    check!(
        geometry,
        geometry::center_distance(
            geometry::NestPosition { x: 0, y: 0 },
            geometry::NestPosition { x: 3, y: 4 }
        )
    );
    check!(
        home_remote,
        home_remote::merge_remote_home_pairs(&[], &[], &[], &Default::default())
    );
    check!(market, market::shanghai_day_key(0));
    check!(
        mother_groups,
        mother_groups::mother_resource_criteria_id_of("perfect")
    );
    check!(
        mother_nest,
        mother_nest::recommended_nature_chance("a", "b", &["a".into()])
    );
    check!(
        mother_resource,
        mother_resource::mother_resource_criteria_id_of(pet_filters::TargetMode::Single)
    );
    check!(
        nest_pet,
        nest_pet::box_label(
            &serde_json::from_value(json!({"boxGroup":"A","slotOrder":2})).unwrap()
        )
    );
    check!(nest_plan, nest_plan::average_voice(55., 70.));
    check!(
        neutral_copy,
        neutral_copy::neutral_group_words("群主创建群聊")
    );
    check!(
        pokedex,
        pokedex::sanitize_dual_selection(&[3, 2, 3], &Default::default(), &["2".into()])
    );
    check!(
        stud_candidates,
        stud_candidates::build_stud_candidates(stud_candidates::StudCandidatesInput {
            cell: &serde_json::from_value(cell).unwrap(),
            plans: &[],
            accounts: &[],
            owned: &[],
            species: &[]
        })
    );
    check!(
        stud_matrix,
        stud_matrix::stud_matrix_pet_key(
            &serde_json::from_value(json!({"account":"a","gameId":2})).unwrap(),
            4
        )
    );
    check!(stud_priority, stud_priority::priority_stud_rank(999999));
    check!(
        stud_resource,
        stud_resource::slot_key_of(2, 5, pet_filters::PetGrade::DaWan)
    );
    check!(
        stud_targets,
        stud_targets::describe_stud_targets(stud_targets::DescribeStudTargetsInput {
            owned: &[],
            species: &[],
            slots: &[],
            egg_group_names: &Default::default(),
            mode: pet_filters::TargetMode::Single
        })
    );
    check!(
        uuid,
        uuid::new_uuid()
            .chars()
            .map(|c| if c.is_ascii_hexdigit() { 'x' } else { c })
            .collect::<String>()
    );
    check!(
        egg_store_migration,
        egg_store_migration::migrate_egg_store(&state).kept
    );
    check!(
        home_pairs,
        home_pairs::remote_home_from_scene("a", "b", &Default::default(), "remote").unwrap()
    );
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
