use super::*;
use crate::demand_criteria::AccountSnapshot;
use crate::pet_filters::{OwnedPet, PetGender};

fn catalog() -> Vec<Species> {
    let list = vec![
        Species {
            key: "egg-a".into(),
            game_id: 100,
            name: "火花".into(),
            number: "001".into(),
            egg_groups: vec![2],
            male_capable: Some(true),
            egg_game_id: Some(100),
            ..Default::default()
        },
        Species {
            key: "form-a".into(),
            game_id: 101,
            name: "火神".into(),
            number: "002".into(),
            egg_groups: vec![2],
            male_capable: Some(true),
            egg_game_id: Some(100),
            ..Default::default()
        },
        Species {
            key: "egg-b".into(),
            game_id: 200,
            name: "雪绒鸟".into(),
            number: "003".into(),
            egg_groups: vec![2],
            male_capable: Some(true),
            egg_game_id: Some(200),
            ..Default::default()
        },
        Species {
            key: "egg-c".into(),
            game_id: 300,
            name: "水灵".into(),
            number: "004".into(),
            egg_groups: vec![3],
            male_capable: Some(true),
            egg_game_id: Some(300),
            ..Default::default()
        },
        Species {
            key: "egg-d".into(),
            game_id: 400,
            name: "纯母兽".into(),
            number: "005".into(),
            egg_groups: vec![2],
            male_capable: Some(false),
            egg_game_id: Some(400),
            ..Default::default()
        },
    ];
    list
}

fn pet(game_id: u32, gender: PetGender, nature: &str, account: &str, index: u32) -> OwnedPet {
    OwnedPet {
        game_id,
        name: format!("精灵{index}"),
        gender,
        nature: nature.into(),
        voice_db: 100.0,
        medal_body: "大块头".into(),
        weight_percent: Some(99.0),
        height_percent: Some(100.0),
        is_shiny: false,
        account: account.into(),
        capture_id: Some(format!("cap_{index}")),
        ..Default::default()
    }
}

fn snap(name: &str, game_id: i64, pets: Vec<OwnedPet>) -> AccountSnapshot {
    AccountSnapshot {
        account_name: name.into(),
        game_id,
        account_key: Some(format!("uid:{game_id}")),
        pets,
    }
}

fn demand() -> DemandPlacementDemand {
    DemandPlacementDemand {
        criteria: DemandCriteria {
            egg_game_id: 100,
            nature: "固执".into(),
            gender: "母".into(),
            body: "大块头".into(),
            voice: "+100".into(),
        },
        group_id: "g1".into(),
        demander_account_id: "m1".into(),
        claimed_at: 1.0,
        ..Default::default()
    }
}

fn run(
    demands: &[DemandPlacementDemand],
    snapshots: &[AccountSnapshot],
    species: &[Species],
) -> DemandPlacementResult {
    build_demand_placements(&DemandPlacementInput {
        demands,
        snapshots,
        species,
        nest_count: None,
        nature_overrides: None,
    })
}

#[test]
fn academy_pair_takes_academy_nest_and_uses_two_nests() {
    let mother = pet(100, PetGender::Female, "固执", "账号A", 1);
    let father = pet(200, PetGender::Male, "固执", "账号A", 2);
    let snaps = vec![snap("账号A", 11, vec![mother.clone(), father.clone()])];
    let result = run(&[demand()], &snaps, &catalog());
    assert_eq!(result.accounts.len(), 1);
    let placement = &result.accounts[0].placements[0];
    assert_eq!(placement.mother.pet, mother);
    assert_eq!(placement.father.pet, father);
    assert_eq!(placement.tier, DemandTier::Academy);
    assert_eq!(placement.nature_chance, 1.0);
    assert_eq!(placement.academy_resident, Some(AcademyResident::Mother));
    assert_eq!(placement.new_nests, 2);
    assert_eq!(result.accounts[0].nests_used, 2);
}

#[test]
fn academy_nest_only_serves_once_and_next_demand_goes_normal60() {
    let pets = vec![
        pet(100, PetGender::Female, "固执", "账号A", 1),
        pet(100, PetGender::Female, "开朗", "账号A", 2),
        pet(200, PetGender::Male, "固执", "账号A", 3),
        pet(200, PetGender::Male, "开朗", "账号A", 4),
    ];
    let snaps = vec![snap("账号A", 11, pets)];
    let mut second = demand();
    second.claimed_at = 2.0;
    second.demander_account_id = "m2".into();
    second.criteria.nature = "开朗".into();
    let result = run(&[demand(), second], &snaps, &catalog());
    let placements = &result.accounts[0].placements;
    assert_eq!(placements.len(), 2);
    assert_eq!(placements[0].tier, DemandTier::Academy);
    assert_eq!(placements[1].tier, DemandTier::Normal60);
    assert_eq!(placements[1].academy_resident, None);
}

#[test]
fn empty_nature_demand_does_not_use_academy_advantage() {
    let pets = vec![
        pet(100, PetGender::Female, "固执", "账号A", 1),
        pet(200, PetGender::Male, "固执", "账号A", 2),
    ];
    let snaps = vec![snap("账号A", 11, pets)];
    let mut d = demand();
    d.criteria.nature.clear();
    let result = run(&[d], &snaps, &catalog());
    let placement = &result.accounts[0].placements[0];
    assert_eq!(placement.tier, DemandTier::Normal60);
    assert_eq!(placement.nature_chance, 1.0);
    assert_eq!(placement.academy_resident, None);
}

#[test]
fn account_identity_is_computed_from_game_id() {
    let mut stale = snap(
        "账号A",
        11,
        vec![
            pet(100, PetGender::Female, "固执", "账号A", 1),
            pet(200, PetGender::Male, "固执", "账号A", 2),
        ],
    );
    stale.account_key = Some("uid:999".into());
    let result = run(&[demand()], &[stale], &catalog());
    assert_eq!(result.accounts[0].account_key, "uid:11");
    assert_eq!(
        result.accounts[0].placements[0].mother.account_key,
        "uid:11"
    );
}

#[test]
fn chooses_highest_probability_account_not_first_account() {
    let a = snap(
        "账号A",
        11,
        vec![
            pet(200, PetGender::Male, "开朗", "账号A", 1),
            pet(100, PetGender::Female, "开朗", "账号A", 2),
            pet(100, PetGender::Female, "固执", "账号A", 3),
            pet(200, PetGender::Male, "开朗", "账号A", 4),
        ],
    );
    let b = snap(
        "账号B",
        12,
        vec![
            pet(100, PetGender::Female, "固执", "账号B", 5),
            pet(200, PetGender::Male, "固执", "账号B", 6),
        ],
    );
    let mut second = demand();
    second.claimed_at = 2.0;
    second.demander_account_id = "m2".into();
    let first = demand();
    let result = run(&[first, second], &[a, b], &catalog());
    let account_a = result
        .accounts
        .iter()
        .find(|account| account.account_key == "uid:11")
        .unwrap();
    let account_b = result
        .accounts
        .iter()
        .find(|account| account.account_key == "uid:12")
        .unwrap();
    assert_eq!(account_a.placements.len(), 1);
    assert_eq!(account_b.placements.len(), 1);
    assert_eq!(account_b.placements[0].tier, DemandTier::Academy);
    assert_eq!(account_b.placements[0].nature_chance, 1.0);
    assert_eq!(account_b.placements[0].mother.pet.account, "账号B");
}

#[test]
fn no_data_when_snapshots_empty() {
    let result = run(&[demand()], &[], &catalog());
    assert!(result.accounts.is_empty());
    assert_eq!(result.unassigned[0].reason, DemandPlacementReason::NoData);
    assert!(result.unassigned[0].message.contains("采集一次或登录同步"));
}

#[test]
fn invalid_egg_group_is_impossible() {
    let snaps = vec![snap(
        "账号A",
        11,
        vec![pet(100, PetGender::Female, "固执", "账号A", 1)],
    )];
    let mut d = demand();
    d.criteria.egg_game_id = 0;
    let result = run(&[d], &snaps, &catalog());
    assert_eq!(
        result.unassigned[0].reason,
        DemandPlacementReason::Impossible
    );
}

#[test]
fn stud_demand_uses_group_eggs_as_mothers_and_rejects_male_only_species() {
    let snaps = vec![snap(
        "账号A",
        11,
        vec![
            pet(200, PetGender::Female, "固执", "账号A", 1),
            pet(100, PetGender::Male, "固执", "账号A", 2),
        ],
    )];
    let mut d = demand();
    d.criteria.egg_game_id = -2;
    d.criteria.gender = "公".into();
    let result = run(&[d.clone()], &snaps, &catalog());
    let placement = &result.accounts[0].placements[0];
    assert_eq!(placement.mother.pet.game_id, 200);
    assert_eq!(placement.father.pet.game_id, 100);

    let snaps = vec![snap(
        "账号A",
        11,
        vec![
            pet(400, PetGender::Female, "固执", "账号A", 3),
            pet(200, PetGender::Male, "固执", "账号A", 4),
        ],
    )];
    let result = run(&[d], &snaps, &catalog());
    assert!(result.accounts[0].placements.is_empty());
    assert_eq!(result.unassigned[0].reason, DemandPlacementReason::NoMother);
}

#[test]
fn multiple_studs_give_multiple_candidates_with_academy_first() {
    let snaps = vec![snap(
        "账号A",
        11,
        vec![
            pet(100, PetGender::Female, "固执", "账号A", 1),
            pet(200, PetGender::Male, "固执", "账号A", 2),
            pet(200, PetGender::Male, "固执", "账号A", 3),
        ],
    )];
    let result = run(&[demand()], &snaps, &catalog());
    let placement = &result.accounts[0].placements[0];
    assert_eq!(placement.options.len(), 2);
    assert!(placement
        .options
        .iter()
        .all(|option| option.tier == DemandTier::Academy));
}

#[test]
fn preferred_pair_is_placed_first_when_eligible() {
    let mother_a = pet(100, PetGender::Female, "固执", "账号A", 1);
    let mother_b = pet(100, PetGender::Female, "固执", "账号A", 2);
    let father = pet(200, PetGender::Male, "固执", "账号A", 3);
    let snaps = vec![snap(
        "账号A",
        11,
        vec![mother_a.clone(), mother_b.clone(), father.clone()],
    )];
    let mut d = demand();
    d.preferred_pair = Some(PreferredPair {
        mother_capture_id: "cap_2".into(),
        father_capture_id: "cap_3".into(),
    });
    let result = run(&[d], &snaps, &catalog());
    let placement = &result.accounts[0].placements[0];
    assert_eq!(placement.mother.pet.capture_id.as_deref(), Some("cap_2"));
    assert_eq!(
        placement.options[0].mother.pet.capture_id.as_deref(),
        Some("cap_2")
    );
}

#[test]
fn stud_placement_options_are_deduplicated_and_limited_to_top_chance() {
    let snaps = vec![snap(
        "账号A",
        11,
        vec![
            pet(200, PetGender::Female, "固执", "账号A", 1),
            pet(100, PetGender::Male, "固执", "账号A", 2),
            pet(100, PetGender::Male, "固执", "账号A", 3),
        ],
    )];
    let mut d = demand();
    d.criteria.egg_game_id = -2;
    d.criteria.gender = "公".into();
    let options = stud_placement_options(&snaps, &d, &catalog(), &[]);
    assert_eq!(options.len(), 2);
    assert!(options.iter().all(|option| option.green_nest));
    assert!(options
        .iter()
        .all(|option| option.egg_game_id == 200 || option.egg_game_id == 100));
    assert!(options
        .windows(2)
        .all(|pair| pair[0].chance >= pair[1].chance));
    assert!(options
        .iter()
        .all(|option| option.chance == options[0].chance));
}

#[test]
fn stud_placement_options_empty_for_non_stud_demand() {
    let snaps = vec![snap(
        "账号A",
        11,
        vec![
            pet(100, PetGender::Female, "固执", "账号A", 1),
            pet(200, PetGender::Male, "固执", "账号A", 2),
        ],
    )];
    let options = stud_placement_options(&snaps, &demand(), &catalog(), &[]);
    assert!(options.is_empty());
}
