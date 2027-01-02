//! `demandCriteria.ts` 的 Rust 对照测试（覆盖匹配、同账号配对、种公需求、排序/限流、绿窝、数据新鲜度）。

use super::*;
use crate::pet_filters::{OwnedPet, PetGender};
use crate::species::{GenderRatio, Species};

fn species_entry(
    game_id: u32,
    name: &str,
    egg_game_id: Option<u32>,
    egg_groups: &[i32],
    stage: i32,
    male_capable: Option<bool>,
) -> Species {
    Species {
        key: format!("k{game_id}"),
        game_id,
        name: name.to_string(),
        number: format!("{game_id:03}"),
        egg_game_id,
        egg_groups: egg_groups.to_vec(),
        stage: Some(stage),
        male_capable,
        ..Species::default()
    }
}

fn catalog() -> Vec<Species> {
    let mut pure_mother = species_entry(301, "纯母种", Some(301), &[4], 1, Some(false));
    pure_mother.gender_ratio = Some(GenderRatio {
        male: 0.0,
        female: 10.0,
    });
    vec![
        species_entry(101, "火花", Some(101), &[2], 1, None),
        species_entry(102, "火神", Some(101), &[2], 3, None),
        species_entry(201, "水蓝蓝", Some(201), &[3], 1, None),
        pure_mother,
        species_entry(401, "未发现蛋", Some(401), &[1], 1, None),
        species_entry(501, "无蛋血脉", None, &[5], 3, None),
    ]
}

fn male3() -> Species {
    species_entry(701, "三组公", Some(701), &[3], 1, Some(true))
}

fn species() -> Vec<Species> {
    let mut list = catalog();
    list.push(male3());
    list
}

fn species_with_male201() -> Vec<Species> {
    let mut list = catalog();
    let mut water = list
        .iter()
        .find(|entry| entry.game_id == 201)
        .expect("水蓝蓝")
        .clone();
    water.male_capable = Some(true);
    list.push(water);
    list.push(male3());
    list
}

fn pet(game_id: u32, gender: PetGender, nature: &str) -> OwnedPet {
    OwnedPet {
        game_id,
        name: format!("宠{game_id}"),
        gender,
        nature: nature.to_string(),
        voice_db: 100.0,
        medal_body: "大块头".to_string(),
        weight_percent: Some(80.0),
        height_percent: Some(80.0),
        is_shiny: false,
        account: "同名".to_string(),
        ..OwnedPet::default()
    }
}

/// 一只默认达标的母本（母 + 大块头 + 100dB + 开朗）。
fn mother(game_id: u32) -> OwnedPet {
    pet(game_id, PetGender::Female, "开朗")
}

fn snapshot(uid: i64, name: &str, pets: Vec<OwnedPet>) -> AccountSnapshot {
    AccountSnapshot {
        account_name: name.to_string(),
        game_id: uid,
        account_key: Some(format!("uid:{uid}")),
        pets,
    }
}

fn criteria(egg_game_id: i64) -> DemandCriteria {
    DemandCriteria {
        egg_game_id,
        ..DemandCriteria::default()
    }
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

#[test]
fn demand_pet_matching_skips_empty_fields() {
    let mut any_fire = pet(101, PetGender::Male, "抓狂");
    any_fire.voice_db = 0.0;
    any_fire.medal_body = String::new();
    assert!(pet_matches_demand(
        &any_fire,
        &criteria(101),
        &egg_map_of(&species())
    ));
}

#[test]
fn demand_pet_matching_only_checks_selected_fields() {
    let egg_of = egg_map_of(&species());
    let male = pet(101, PetGender::Male, "开朗");
    assert!(!pet_matches_demand(
        &male,
        &DemandCriteria {
            gender: "母".into(),
            ..criteria(101)
        },
        &egg_of
    ));
    assert!(pet_matches_demand(
        &male,
        &DemandCriteria {
            gender: "公".into(),
            ..criteria(101)
        },
        &egg_of
    ));

    let mut small = mother(101);
    small.medal_body = "小不点".into();
    assert!(!pet_matches_demand(
        &small,
        &DemandCriteria {
            body: "大块头".into(),
            ..criteria(101)
        },
        &egg_of
    ));
    assert!(pet_matches_demand(&small, &criteria(101), &egg_of));

    let mut quiet = mother(101);
    quiet.voice_db = 0.0;
    assert!(!pet_matches_demand(
        &quiet,
        &DemandCriteria {
            voice: "+100".into(),
            ..criteria(101)
        },
        &egg_of
    ));
    assert!(pet_matches_demand(&quiet, &criteria(101), &egg_of));

    let calm = pet(101, PetGender::Female, "开朗");
    assert!(!pet_matches_demand(
        &calm,
        &DemandCriteria {
            nature: "固执".into(),
            ..criteria(101)
        },
        &egg_of
    ));
    assert!(pet_matches_demand(
        &calm,
        &DemandCriteria {
            nature: "开朗".into(),
            ..criteria(101)
        },
        &egg_of
    ));
}

#[test]
fn demand_pet_matching_voice_boundaries() {
    let egg_of = egg_map_of(&species());
    let at = |voice_db: f64| {
        let mut p = mother(101);
        p.voice_db = voice_db;
        p
    };
    let with_voice = |voice: &str| DemandCriteria {
        voice: voice.into(),
        ..criteria(101)
    };
    assert!(pet_matches_demand(
        &at(96.0),
        &with_voice("婉转声"),
        &egg_of
    ));
    assert!(!pet_matches_demand(
        &at(95.0),
        &with_voice("婉转声"),
        &egg_of
    ));
    assert!(pet_matches_demand(
        &at(-96.0),
        &with_voice("粗嗓门"),
        &egg_of
    ));
    assert!(!pet_matches_demand(
        &at(-95.0),
        &with_voice("粗嗓门"),
        &egg_of
    ));
    assert!(!pet_matches_demand(&at(99.0), &with_voice("+100"), &egg_of));
    assert!(pet_matches_demand(&at(100.0), &with_voice("+100"), &egg_of));
    assert!(pet_matches_demand(
        &at(-100.0),
        &with_voice("-100"),
        &egg_of
    ));
    assert!(!pet_matches_demand(
        &at(-99.0),
        &with_voice("-100"),
        &egg_of
    ));
}

#[test]
fn demand_pet_matching_full_and_zero_weight() {
    let egg_of = egg_map_of(&species());
    let with_body = |body: &str| DemandCriteria {
        body: body.into(),
        ..criteria(101)
    };

    let mut full = mother(101);
    full.weight_percent = Some(100.0);
    let mut near = mother(101);
    near.weight_percent = Some(98.0);
    assert!(pet_matches_demand(&full, &with_body("满体重"), &egg_of));
    assert!(!pet_matches_demand(&near, &with_body("满体重"), &egg_of));
    // 满体重也满足普通「大块头」口径
    assert!(pet_matches_demand(&full, &with_body("大块头"), &egg_of));

    let mut zero = mother(101);
    zero.medal_body = "小不点".into();
    zero.weight_percent = Some(0.0);
    assert!(pet_matches_demand(&zero, &with_body("零体重"), &egg_of));
    assert!(pet_matches_demand(&zero, &with_body("小不点"), &egg_of));
    // 非小不点奖牌，即使体重 0 也不算零体重
    let mut wrong_medal = mother(101);
    wrong_medal.weight_percent = Some(0.0);
    assert!(!pet_matches_demand(
        &wrong_medal,
        &with_body("零体重"),
        &egg_of
    ));
    // 缺体重字段 → 判不了
    let mut no_weight = mother(101);
    no_weight.weight_percent = None;
    assert!(!pet_matches_demand(
        &no_weight,
        &with_body("满体重"),
        &egg_of
    ));
    // 体重百分位非有限值同样不猜
    let mut nan_weight = mother(101);
    nan_weight.weight_percent = Some(f64::NAN);
    assert!(!pet_matches_demand(
        &nan_weight,
        &with_body("满体重"),
        &egg_of
    ));
}

#[test]
fn demand_pet_matching_accepts_evolved_forms() {
    let evolved = pet(102, PetGender::Female, "开朗");
    let c = DemandCriteria {
        nature: "开朗".into(),
        ..criteria(101)
    };
    assert!(pet_matches_demand(&evolved, &c, &egg_map_of(&species())));
    // 蛋血脉对不上的不认
    assert!(!pet_matches_demand(
        &mother(201),
        &c,
        &egg_map_of(&species())
    ));
}

#[test]
fn demand_find_matching_pet_and_stock() {
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![pet(102, PetGender::Female, "胆小")],
    )];
    let c = DemandCriteria {
        nature: "胆小".into(),
        ..criteria(101)
    };
    assert!(has_stock_for_demand(&snapshots, &c, &species()));
    let found = find_matching_pet(&snapshots, &c, &species()).expect("应找到");
    assert_eq!(found.pet.game_id, 102);
    assert_eq!(found.snapshot.account_key.as_deref(), Some("uid:1001"));
}

#[test]
fn demand_stock_rejects_wrong_nature_or_bloodline() {
    let wrong_nature = vec![snapshot(1001, "甲", vec![mother(201)])];
    assert!(!has_stock_for_demand(
        &wrong_nature,
        &criteria(101),
        &species()
    ));
    let wrong_blood = vec![snapshot(1001, "甲", vec![mother(201)])];
    assert!(!has_stock_for_demand(
        &wrong_blood,
        &criteria(101),
        &species()
    ));
    assert!(!has_stock_for_demand(&[], &criteria(101), &species()));
    assert!(find_matching_pet(&wrong_blood, &criteria(101), &species()).is_none());
}

#[test]
fn demand_snapshot_key_falls_back_to_uid() {
    let snap = AccountSnapshot {
        account_name: "甲".into(),
        game_id: 1001,
        account_key: None,
        pets: vec![],
    };
    assert_eq!(account_key_of_snapshot(&snap), "uid:1001");
    // 已有 accountKey 时原样保留
    let snap2 = snapshot(1001, "甲", vec![]);
    assert_eq!(account_key_of_snapshot(&snap2), "uid:1001");
}

#[test]
fn demand_single_pet_cannot_form_pair() {
    let snapshots = vec![snapshot(1001, "甲", vec![mother(201)])];
    let supply = find_breedable_supply(&snapshots, &criteria(201), &species());
    assert_eq!(supply.kind, SupplyKind::None);
    assert!(supply.mother_game_id.is_none());
    assert!(supply.male_game_id.is_none());
}

#[test]
fn demand_same_account_mother_and_male_with_target_nature() {
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![mother(201), pet(701, PetGender::Male, "固执")],
    )];
    let c = DemandCriteria {
        nature: "固执".into(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..criteria(201)
    };
    let supply = find_breedable_supply(&snapshots, &c, &species());
    assert_eq!(supply.kind, SupplyKind::Breedable);
    assert_eq!(supply.mother_game_id, Some(201));
    assert_eq!(supply.male_game_id, Some(701));
    assert_eq!(supply.account_key.as_deref(), Some("uid:1001"));
    assert_eq!(supply.mother_pet.as_ref().unwrap().pet.game_id, 201);
    assert_eq!(supply.male_pet.as_ref().unwrap().pet.game_id, 701);
}

#[test]
fn demand_male_may_be_evolved_form_of_same_group() {
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![mother(101), pet(102, PetGender::Male, "固执")],
    )];
    let c = DemandCriteria {
        nature: "固执".into(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..criteria(101)
    };
    let supply = find_breedable_supply(&snapshots, &c, &catalog());
    assert_eq!(supply.kind, SupplyKind::Breedable);
    assert_eq!(supply.mother_game_id, Some(101));
    assert_eq!(supply.male_game_id, Some(102));
}

#[test]
fn demand_male_must_also_match_grade() {
    let mut bad_male = pet(701, PetGender::Male, "固执");
    bad_male.medal_body = String::new();
    bad_male.voice_db = 0.0;
    let snapshots = vec![snapshot(1001, "甲", vec![mother(201), bad_male])];
    let c = DemandCriteria {
        nature: "固执".into(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..criteria(201)
    };
    let supply = find_breedable_supply(&snapshots, &c, &species());
    assert_eq!(supply.kind, SupplyKind::None);
}

#[test]
fn demand_height_top_equiv_big_for_both_parents() {
    let mut mom = mother(201);
    mom.medal_body = String::new();
    mom.height_percent = Some(100.0);
    mom.weight_percent = Some(1.0);
    let mut dad = pet(701, PetGender::Male, "固执");
    dad.medal_body = String::new();
    dad.height_percent = Some(100.0);
    dad.weight_percent = Some(1.0);
    let snapshots = vec![snapshot(1001, "甲", vec![mom, dad])];
    let c = DemandCriteria {
        nature: "固执".into(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..criteria(201)
    };
    let supply = find_breedable_supply(&snapshots, &c, &species());
    assert_eq!(supply.kind, SupplyKind::Breedable);
    assert_eq!(supply.mother_game_id, Some(201));
    assert_eq!(supply.male_game_id, Some(701));
}

#[test]
fn demand_height_below_top_is_not_big() {
    let mut mom = mother(201);
    mom.medal_body = String::new();
    mom.height_percent = Some(99.9);
    mom.weight_percent = Some(100.0);
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![mom, pet(701, PetGender::Male, "固执")],
    )];
    let c = DemandCriteria {
        nature: "固执".into(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..criteria(201)
    };
    let supply = find_breedable_supply(&snapshots, &c, &species());
    assert_eq!(supply.kind, SupplyKind::None);
}

#[test]
fn demand_mother_carries_target_nature_male_may_differ() {
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![
            pet(201, PetGender::Female, "固执"),
            pet(701, PetGender::Male, "开朗"),
        ],
    )];
    let c = DemandCriteria {
        nature: "固执".into(),
        gender: "公".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..criteria(201)
    };
    let supply = find_breedable_supply(&snapshots, &c, &species_with_male201());
    assert_eq!(supply.kind, SupplyKind::Breedable);
    assert_eq!(supply.mother_game_id, Some(201));
    assert_eq!(supply.male_game_id, Some(701));
}

#[test]
fn demand_rejects_pair_without_target_nature_on_either_parent() {
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![mother(201), pet(701, PetGender::Male, "开朗")],
    )];
    let c = DemandCriteria {
        nature: "固执".into(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..criteria(201)
    };
    let supply = find_breedable_supply(&snapshots, &c, &species());
    assert_eq!(supply.kind, SupplyKind::None);
}

#[test]
fn demand_without_nature_pairs_any_same_account_combo_for_male_demand() {
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![
            pet(201, PetGender::Female, "开朗"),
            pet(701, PetGender::Male, "抓狂"),
        ],
    )];
    let c = DemandCriteria {
        nature: String::new(),
        gender: "公".into(),
        body: String::new(),
        voice: String::new(),
        ..criteria(201)
    };
    let supply = find_breedable_supply(&snapshots, &c, &species_with_male201());
    assert_eq!(supply.kind, SupplyKind::Breedable);
}

#[test]
fn demand_pure_female_species_cannot_supply_male() {
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![mother(301), pet(701, PetGender::Male, "固执")],
    )];
    let c = DemandCriteria {
        gender: "公".into(),
        ..criteria(301)
    };
    let supply = find_breedable_supply(&snapshots, &c, &species());
    assert_eq!(supply.kind, SupplyKind::None);
    // 同一套背包若不要公、蛋组也接得上，则不受纯母限制
    let c_female = DemandCriteria {
        gender: "母".into(),
        ..criteria(301)
    };
    let supply_female = find_breedable_supply(&snapshots, &c_female, &species());
    assert_eq!(
        supply_female.kind,
        SupplyKind::None,
        "301 蛋组[4] 与 701 蛋组[3] 不相交"
    );
}

#[test]
fn demand_never_pairs_across_accounts() {
    let snapshots = vec![
        snapshot(1001, "甲", vec![mother(201)]),
        snapshot(1002, "乙", vec![pet(701, PetGender::Male, "固执")]),
    ];
    let c = DemandCriteria {
        nature: "固执".into(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..criteria(201)
    };
    let supply = find_breedable_supply(&snapshots, &c, &species());
    assert_eq!(supply.kind, SupplyKind::None);
}

#[test]
fn demand_multiple_mothers_same_species_returns_qualifying_one() {
    let mut bad_mom = mother(201);
    bad_mom.nature = "专注".into();
    bad_mom.medal_body = String::new();
    bad_mom.height_percent = Some(33.3);
    bad_mom.weight_percent = Some(30.7);
    bad_mom.voice_db = -4.0;
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![bad_mom, mother(201), pet(701, PetGender::Male, "胆小")],
    )];
    let c = DemandCriteria {
        nature: "胆小".into(),
        gender: String::new(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..criteria(201)
    };
    let supply = find_breedable_supply(&snapshots, &c, &species());
    assert_eq!(supply.kind, SupplyKind::Breedable);
    let mom = &supply.mother_pet.expect("母本").pet;
    assert_eq!(mom.voice_db, 100.0);
    assert_eq!(mom.medal_body, "大块头");
    assert_eq!(mom.nature, "开朗");
}

#[test]
fn demand_multiple_males_same_species_returns_qualifying_one() {
    let mut loud_wrong = pet(701, PetGender::Male, "急躁");
    loud_wrong.voice_db = 96.0;
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![
            pet(201, PetGender::Female, "急躁"),
            loud_wrong,
            pet(701, PetGender::Male, "开朗"),
        ],
    )];
    let c = DemandCriteria {
        nature: "急躁".into(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..criteria(201)
    };
    let supply = find_breedable_supply(&snapshots, &c, &species());
    assert_eq!(supply.kind, SupplyKind::Breedable);
    let dad = &supply.male_pet.expect("公本").pet;
    assert_eq!(dad.voice_db, 100.0);
    assert_eq!(dad.nature, "开朗");
}

#[test]
fn demand_stud_key_helpers_and_non_stud_keeps_none() {
    assert!(is_stud_demand_key(-3));
    assert!(!is_stud_demand_key(0));
    assert!(!is_stud_demand_key(3));
    assert_eq!(egg_group_id_of_demand(-3), 3);
    let snapshots = vec![snapshot(1001, "甲", vec![mother(201)])];
    let demand = StudDemand {
        egg_game_id: 201,
        ..StudDemand::default()
    };
    assert!(stud_hatch_options(&snapshots, &demand, &species_with_male201()).is_empty());
    assert_eq!(
        find_stud_breedable_supply(&snapshots, &demand, &species_with_male201())
            .supply
            .kind,
        SupplyKind::None
    );
    assert!(!has_stock_for_stud_demand(
        &snapshots,
        &demand,
        &species_with_male201()
    ));
}

#[test]
fn demand_stud_supply_uses_negative_group_id_and_first_hatchable_egg() {
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![
            pet(201, PetGender::Female, "固执"),
            pet(701, PetGender::Male, "开朗"),
        ],
    )];
    let demand = StudDemand {
        egg_game_id: -3,
        nature: "固执".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..StudDemand::default()
    };
    let result = find_stud_breedable_supply(&snapshots, &demand, &species_with_male201());
    assert_eq!(result.supply.kind, SupplyKind::Breedable);
    assert_eq!(result.egg_game_id, Some(201));
    assert_eq!(result.supply.mother_pet.as_ref().unwrap().pet.game_id, 201);
    assert_eq!(result.supply.male_pet.as_ref().unwrap().pet.game_id, 701);
}

#[test]
fn demand_stud_multiple_mothers_prefer_target_nature() {
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![
            mother(201),
            pet(201, PetGender::Female, "固执"),
            pet(701, PetGender::Male, "固执"),
        ],
    )];
    let demand = StudDemand {
        egg_game_id: -3,
        nature: "固执".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..StudDemand::default()
    };
    let result = find_stud_breedable_supply(&snapshots, &demand, &species_with_male201());
    assert_eq!(result.supply.kind, SupplyKind::Breedable);
    assert_eq!(
        result.supply.mother_pet.as_ref().unwrap().pet.nature,
        "固执"
    );
}

#[test]
fn demand_stud_multiple_same_species_returns_qualified_mother() {
    let mut bad = pet(201, PetGender::Female, "固执");
    bad.medal_body = String::new();
    bad.height_percent = Some(40.0);
    bad.weight_percent = Some(40.0);
    bad.voice_db = 0.0;
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![
            bad,
            pet(201, PetGender::Female, "固执"),
            pet(701, PetGender::Male, "固执"),
        ],
    )];
    let demand = StudDemand {
        egg_game_id: -3,
        nature: "固执".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..StudDemand::default()
    };
    let result = find_stud_breedable_supply(&snapshots, &demand, &species_with_male201());
    assert_eq!(result.supply.kind, SupplyKind::Breedable);
    let mom = &result.supply.mother_pet.expect("母本").pet;
    assert_eq!(mom.voice_db, 100.0);
    assert_eq!(mom.medal_body, "大块头");
}

#[test]
fn demand_stud_has_stock_requires_male_in_group() {
    let demand = StudDemand {
        egg_game_id: -3,
        nature: "固执".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..StudDemand::default()
    };
    let stock_male = vec![snapshot(
        1001,
        "甲",
        vec![pet(201, PetGender::Male, "固执")],
    )];
    assert!(has_stock_for_stud_demand(
        &stock_male,
        &demand,
        &species_with_male201()
    ));
    let stock_female = vec![snapshot(
        1001,
        "甲",
        vec![pet(201, PetGender::Female, "固执")],
    )];
    assert!(!has_stock_for_stud_demand(
        &stock_female,
        &demand,
        &species_with_male201()
    ));
    // 蛋组里的物种可以不是 201 本体：701 同属蛋组 3
    let stock_701 = vec![snapshot(
        1001,
        "甲",
        vec![pet(701, PetGender::Male, "固执")],
    )];
    assert!(has_stock_for_stud_demand(
        &stock_701,
        &demand,
        &species_with_male201()
    ));
    // 性格、声音不符不满足
    let wrong_voice = vec![snapshot(
        1001,
        "甲",
        vec![{
            let mut p = pet(701, PetGender::Male, "固执");
            p.voice_db = 96.0;
            p
        }],
    )];
    assert!(!has_stock_for_stud_demand(
        &wrong_voice,
        &demand,
        &species_with_male201()
    ));
}

#[test]
fn demand_stud_hatch_options_sort_by_chance_not_catalog_order() {
    let egg_low = species_entry(801, "低概率蛋", Some(801), &[3], 1, Some(true));
    let egg_high = species_entry(802, "高概率蛋", Some(802), &[3], 1, Some(true));
    let mut two_egg_species = catalog();
    two_egg_species.push(male3());
    two_egg_species.push(egg_low);
    two_egg_species.push(egg_high);
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![
            pet(801, PetGender::Female, "开朗"),
            pet(802, PetGender::Female, "固执"),
            pet(701, PetGender::Male, "固执"),
        ],
    )];
    let demand = StudDemand {
        egg_game_id: -3,
        nature: "固执".into(),
        gender: "公".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        ..StudDemand::default()
    };
    let options = stud_hatch_options(&snapshots, &demand, &two_egg_species);
    let ids: Vec<u32> = options.iter().map(|item| item.egg_game_id).collect();
    assert_eq!(ids, vec![802, 801]);
    assert!(close(options[0].chance, 0.3));
    assert!(close(options[1].chance, 0.15));
    assert_eq!(options[0].name, "高概率蛋");
    assert_eq!(options[0].group_ids, vec![3]);
    assert_eq!(
        find_stud_breedable_supply(&snapshots, &demand, &two_egg_species)
            .supply
            .kind,
        SupplyKind::Breedable
    );
}

#[test]
fn demand_pair_options_share_quota_across_mothers_same_account() {
    let mut noisy_mother = mother(102);
    noisy_mother.capture_id = Some("blue".into());
    noisy_mother.nature = "忧郁".into();
    let mut silent = mother(101);
    silent.capture_id = Some("silent".into());
    silent.nature = "沉默".into();
    let mut males = Vec::new();
    for index in 1..=3 {
        let mut male = pet(102, PetGender::Male, "开朗");
        male.capture_id = Some(format!("male-{index}"));
        males.push(male);
    }
    let snapshot_pets = vec![
        silent,
        males[0].clone(),
        males[1].clone(),
        males[2].clone(),
        noisy_mother,
    ];
    let snapshots = vec![snapshot(1001, "石岚", snapshot_pets)];
    let c = DemandCriteria {
        egg_game_id: 101,
        nature: String::new(),
        gender: "母".into(),
        body: String::new(),
        voice: String::new(),
    };
    let options = pair_options_for_egg(&snapshots, &c, &species(), 3, false, None);
    assert_eq!(options.len(), 3);
    let mother_capture_ids: Vec<Option<&str>> = options
        .iter()
        .map(|option| option.mother_pet.pet.capture_id.as_deref())
        .collect();
    assert!(
        mother_capture_ids.contains(&Some("blue")),
        "名额必须给第二只母本留一个: {mother_capture_ids:?}"
    );
    let limited = pair_options_for_egg(&snapshots, &c, &species(), 1, false, None);
    assert_eq!(limited.len(), 1);
    assert_eq!(
        limited[0].mother_pet.pet.capture_id.as_deref(),
        Some("silent")
    );
    // 所有结果仍然同账号、性格概率 1
    assert!(options.iter().all(|option| option.nature_chance == 1.0));
}

#[test]
fn demand_single_mother_still_fills_quota_with_multiple_males() {
    let mut only_mother = mother(101);
    only_mother.capture_id = Some("only-mother".into());
    let mut pets = vec![only_mother];
    for index in 1..=3 {
        let mut male = pet(102, PetGender::Male, "开朗");
        male.capture_id = Some(format!("male-{index}"));
        pets.push(male);
    }
    let snapshots = vec![snapshot(1001, "石岚", pets)];
    let c = DemandCriteria {
        egg_game_id: 101,
        nature: String::new(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
    };
    let options = pair_options_for_egg(&snapshots, &c, &species(), 3, false, None);
    assert_eq!(options.len(), 3);
    let male_capture_ids: Vec<Option<&str>> = options
        .iter()
        .map(|option| option.male_pet.pet.capture_id.as_deref())
        .collect();
    assert_eq!(
        male_capture_ids,
        vec![Some("male-1"), Some("male-2"), Some("male-3")]
    );
}

#[test]
fn demand_without_nature_prefers_recommended_natures() {
    let mut with_recommended = catalog();
    for entry in &mut with_recommended {
        if entry.game_id == 101 {
            entry.recommended_natures = Some(vec!["固执".into()]);
        }
    }
    let mut adamant_mother = mother(101);
    adamant_mother.capture_id = Some("adamant-mother".into());
    adamant_mother.nature = "固执".into();
    let mut rash_mother = mother(101);
    rash_mother.capture_id = Some("rash-mother".into());
    rash_mother.nature = "急躁".into();
    let mut rash_male = pet(102, PetGender::Male, "急躁");
    rash_male.capture_id = Some("rash-male".into());
    let mut adamant_male = pet(102, PetGender::Male, "固执");
    adamant_male.capture_id = Some("adamant-male".into());
    let snapshots = vec![snapshot(
        1001,
        "石岚",
        vec![adamant_mother, rash_mother, rash_male, adamant_male],
    )];
    let c = DemandCriteria {
        egg_game_id: 101,
        nature: String::new(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
    };
    let options = pair_options_for_egg(&snapshots, &c, &with_recommended, 3, false, None);
    assert_eq!(
        options[0].mother_pet.pet.capture_id.as_deref(),
        Some("adamant-mother")
    );
    assert_eq!(
        options[0].male_pet.pet.capture_id.as_deref(),
        Some("adamant-male")
    );

    let override_natures = vec!["急躁".to_string()];
    let overridden = pair_options_for_egg(
        &snapshots,
        &c,
        &with_recommended,
        3,
        false,
        Some(&override_natures),
    );
    assert_eq!(
        overridden[0].mother_pet.pet.capture_id.as_deref(),
        Some("rash-mother")
    );
    assert_eq!(
        overridden[0].male_pet.pet.capture_id.as_deref(),
        Some("rash-male")
    );
}

#[test]
fn demand_multiple_accounts_pick_highest_chance_pair() {
    let snapshots = vec![
        snapshot(
            1001,
            "甲",
            vec![
                pet(201, PetGender::Female, "固执"),
                pet(701, PetGender::Male, "开朗"),
            ],
        ),
        snapshot(
            1002,
            "乙",
            vec![
                pet(201, PetGender::Female, "固执"),
                pet(701, PetGender::Male, "固执"),
            ],
        ),
    ];
    let c = DemandCriteria {
        egg_game_id: 201,
        nature: "固执".into(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
    };
    let options = pair_options_for_egg(&snapshots, &c, &species_with_male201(), 3, false, None);
    assert_eq!(options[0].nature_chance, 0.6);
    assert_eq!(options[0].male_pet.snapshot.account_name, "乙");
    assert_eq!(
        find_breedable_supply(&snapshots, &c, &species_with_male201()).kind,
        SupplyKind::Breedable
    );
}

#[test]
fn demand_green_nest_makes_nature_chance_certain() {
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![
            pet(201, PetGender::Female, "固执"),
            pet(701, PetGender::Female, "固执"),
            pet(701, PetGender::Male, "开朗"),
        ],
    )];
    let c = DemandCriteria {
        egg_game_id: 201,
        nature: "固执".into(),
        gender: "母".into(),
        body: "大块头".into(),
        voice: "+100".into(),
    };
    let normal = pair_options_for_egg(&snapshots, &c, &species_with_male201(), 3, false, None);
    assert_eq!(normal[0].nature_chance, 0.3);
    assert!(!normal[0].green_nest);

    let green = pair_options_for_egg(&snapshots, &c, &species_with_male201(), 3, true, None);
    assert_eq!(green[0].nature_chance, 1.0);
    assert!(green[0].green_nest);

    let stud_demand = StudDemand {
        egg_game_id: -3,
        nature: "固执".into(),
        gender: "公".into(),
        body: "大块头".into(),
        voice: "+100".into(),
        require_green_nest: true,
    };
    let stud = stud_hatch_options(&snapshots, &stud_demand, &species_with_male201());
    let best = stud.first().expect("应有可孵蛋");
    assert!(best.pair.green_nest);
    assert!(close(best.chance, 0.5));
    assert_eq!(best.egg_game_id, 201);
}

#[test]
fn demand_parent_full_weight_only_needs_big_grade() {
    let mut near_full = mother(101);
    near_full.medal_body = "大块头".into();
    near_full.weight_percent = Some(98.0);
    let mut near_full_male = pet(101, PetGender::Male, "开朗");
    near_full_male.medal_body = "大块头".into();
    near_full_male.weight_percent = Some(98.0);
    let mut full = mother(101);
    full.weight_percent = Some(100.0);
    let c = DemandCriteria {
        egg_game_id: 101,
        nature: String::new(),
        gender: "母".into(),
        body: "满体重".into(),
        voice: String::new(),
    };
    assert!(matches_parent_grade(&near_full, &c));
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![near_full.clone(), near_full_male],
    )];
    let options = pair_options_for_egg(&snapshots, &c, &species(), 3, false, None);
    assert_eq!(options.len(), 1);

    let egg_of = egg_map_of(&species());
    assert!(!pet_matches_demand(&near_full, &c, &egg_of));
    assert!(pet_matches_demand(&full, &c, &egg_of));
}

#[test]
fn demand_parent_zero_weight_only_needs_small_grade() {
    let mut near_zero = mother(101);
    near_zero.medal_body = "小不点".into();
    near_zero.weight_percent = Some(1.0);
    let mut near_zero_male = pet(101, PetGender::Male, "开朗");
    near_zero_male.medal_body = "小不点".into();
    near_zero_male.weight_percent = Some(1.0);
    let mut zero = mother(101);
    zero.medal_body = "小不点".into();
    zero.weight_percent = Some(0.0);
    let c = DemandCriteria {
        egg_game_id: 101,
        nature: String::new(),
        gender: "母".into(),
        body: "零体重".into(),
        voice: String::new(),
    };
    assert!(matches_parent_grade(&near_zero, &c));
    let snapshots = vec![snapshot(
        1001,
        "甲",
        vec![near_zero.clone(), near_zero_male],
    )];
    let options = pair_options_for_egg(&snapshots, &c, &species(), 3, false, None);
    assert_eq!(options.len(), 1);

    let egg_of = egg_map_of(&species());
    assert!(!pet_matches_demand(&near_zero, &c, &egg_of));
    assert!(pet_matches_demand(&zero, &c, &egg_of));
}

#[test]
fn demand_nature_chance_labels() {
    assert_eq!(nature_chance_label(1.0), Some("性格不挑"));
    assert_eq!(nature_chance_label(0.6), Some("双亲同性格 60%"));
    assert_eq!(nature_chance_label(0.3), Some("单方带性格 30%"));
    assert_eq!(nature_chance_label(0.5), None);
}

// ───────────────────────────── 数据新鲜度 ─────────────────────────────

fn account_at(source_exported_at: &str) -> FreshnessAccount {
    FreshnessAccount {
        source_exported_at: source_exported_at.to_string(),
    }
}

fn resource_at(times: &[&str]) -> FreshnessResource {
    FreshnessResource {
        accounts: Some(times.iter().map(|t| account_at(t)).collect()),
    }
}

fn member_with(
    resource: Option<FreshnessResource>,
    stud: Option<FreshnessResource>,
) -> FreshnessMemberLike {
    FreshnessMemberLike {
        resource,
        stud_resource: stud,
    }
}

#[test]
fn demand_freshness_unpublished_or_invalid() {
    let now_ms = parse_iso_to_ms("2026-12-20T00:00:00.000Z").expect("now");
    assert_eq!(
        member_freshness(&FreshnessMemberLike::default(), now_ms, FRESH_DAYS),
        MemberFreshness {
            published: false,
            days: None,
            stale: true
        }
    );
    // 有账号但时间全是非法的：视为已发布、天数未知、算旧
    let invalid = member_with(Some(resource_at(&["not-a-time"])), None);
    assert_eq!(
        member_freshness(&invalid, now_ms, FRESH_DAYS),
        MemberFreshness {
            published: true,
            days: None,
            stale: true
        }
    );
    // accounts: [] 与没有账号等价
    let empty = member_with(
        Some(FreshnessResource {
            accounts: Some(vec![]),
        }),
        None,
    );
    assert_eq!(
        member_freshness(&empty, now_ms, FRESH_DAYS),
        MemberFreshness {
            published: false,
            days: None,
            stale: true
        }
    );
}

#[test]
fn demand_freshness_days_and_stale_boundary() {
    let base = parse_iso_to_ms("2026-12-20T00:00:00.000Z").expect("base");
    let fresh_member = member_with(Some(resource_at(&["2026-12-20T00:00:00.000Z"])), None);
    let two_days = member_freshness(&fresh_member, base + 2 * DAY_MS, FRESH_DAYS);
    assert!(two_days.published);
    assert_eq!(two_days.days, Some(2));
    assert!(!two_days.stale);

    let seven_days = member_freshness(&fresh_member, base + 7 * DAY_MS, FRESH_DAYS);
    assert_eq!(seven_days.days, Some(7));
    assert!(!seven_days.stale, "恰好 7 天还不算旧（严格大于）");
    let eight_days = member_freshness(&fresh_member, base + 8 * DAY_MS, FRESH_DAYS);
    assert_eq!(eight_days.days, Some(8));
    assert!(eight_days.stale);

    let old_member = member_with(Some(resource_at(&["2026-12-10T00:00:00.000Z"])), None);
    let old = member_freshness(&old_member, base, FRESH_DAYS);
    assert!(old.published);
    assert_eq!(old.days, Some(10));
    assert!(old.stale);
}

#[test]
fn demand_freshness_merges_both_resources_and_uses_oldest() {
    let base = parse_iso_to_ms("2026-12-20T00:00:00.000Z").expect("base");
    // resource 最新，studResource 很旧 → 任一旧就整组旧
    let mixed = member_with(
        Some(resource_at(&["2026-12-19T00:00:00.000Z"])),
        Some(resource_at(&["2026-12-10T00:00:00.000Z"])),
    );
    let result = member_freshness(&mixed, base, FRESH_DAYS);
    assert_eq!(result.days, Some(10));
    assert!(result.stale);
    // 两个资源各有一个有效账号，取最旧
    let same = member_with(
        Some(resource_at(&["2026-12-18T00:00:00.000Z"])),
        Some(resource_at(&["2026-12-17T00:00:00.000Z"])),
    );
    let result = member_freshness(&same, base, FRESH_DAYS);
    assert_eq!(result.days, Some(3));
    assert!(!result.stale);
    // 非法时间被跳过，只要有一个有效时间就用有效的
    let partial = member_with(
        Some(resource_at(&["garbage", "2026-12-18T00:00:00.000Z"])),
        Some(resource_at(&["also-bad"])),
    );
    let result = member_freshness(&partial, base, FRESH_DAYS);
    assert!(result.published);
    assert_eq!(result.days, Some(2));
    assert!(!result.stale);
}

#[test]
fn demand_group_freshness_collects_stale_members_in_order() {
    let base = parse_iso_to_ms("2026-12-20T00:00:00.000Z").expect("base");
    let fresh_like = member_with(Some(resource_at(&["2026-12-19T00:00:00.000Z"])), None);
    let old_like = member_with(Some(resource_at(&["2026-12-10T00:00:00.000Z"])), None);
    let members = vec![
        GroupFreshnessMember {
            account_id: "A".into(),
            member: fresh_like,
        },
        GroupFreshnessMember {
            account_id: "B".into(),
            member: old_like,
        },
        GroupFreshnessMember {
            account_id: "C".into(),
            member: FreshnessMemberLike::default(),
        },
    ];
    let result = group_freshness(&members, base, FRESH_DAYS);
    assert_eq!(result.total, 3);
    assert_eq!(result.fresh, 1);
    assert_eq!(result.stale, 2);
    assert_eq!(
        result.stale_member_ids,
        vec!["B".to_string(), "C".to_string()]
    );
}

#[test]
fn demand_parse_iso_to_ms_cases() {
    assert_eq!(parse_iso_to_ms("1970-01-01T00:00:00.000Z"), Some(0));
    assert_eq!(parse_iso_to_ms("1970-01-01T00:00:01Z"), Some(1000));
    assert_eq!(parse_iso_to_ms("1970-01-01T00:00:00.5Z"), Some(500));
    assert_eq!(parse_iso_to_ms("1970-01-01T00:00:00.123456Z"), Some(123));
    assert_eq!(parse_iso_to_ms("1970-01-01"), Some(0));
    assert_eq!(parse_iso_to_ms("1970-01-01T08:00:00+08:00"), Some(0));
    assert_eq!(parse_iso_to_ms("1969-12-31T19:00:00-05:00"), Some(0));
    assert_eq!(
        parse_iso_to_ms("1970-01-01T00:00:00+0800"),
        Some(-8 * 3600 * 1000)
    );
    // 闰年
    assert_eq!(
        parse_iso_to_ms("2024-02-29T00:00:00Z"),
        parse_iso_to_ms("2024-03-01T00:00:00Z").map(|v| v - DAY_MS)
    );
    assert_eq!(parse_iso_to_ms("2023-02-29T00:00:00Z"), None);
    // 非法输入
    assert_eq!(parse_iso_to_ms(""), None);
    assert_eq!(parse_iso_to_ms("not-a-time"), None);
    assert_eq!(parse_iso_to_ms("2026-13-01T00:00:00Z"), None);
    assert_eq!(parse_iso_to_ms("2026-00-10T00:00:00Z"), None);
    assert_eq!(parse_iso_to_ms("2026-04-31T00:00:00Z"), None);
    assert_eq!(parse_iso_to_ms("2026-12-20T24:00:00Z"), None);
    assert_eq!(parse_iso_to_ms("2026-12-20T00:60:00Z"), None);
    assert_eq!(parse_iso_to_ms("2026-12-20T00:00:60Z"), None);
    assert_eq!(parse_iso_to_ms("2026-12-20T00:00:00.XYZ"), None);
    assert_eq!(parse_iso_to_ms("2026-12-20T00:00:00Zjunk"), None);
    // 小数秒缺数字
    assert_eq!(parse_iso_to_ms("2026-12-20T00:00:00.Z"), None);
    // 截断到毫秒：与 JS Date.parse 的毫秒精度一致
    assert_eq!(
        parse_iso_to_ms("2026-12-20T01:02:03.9999Z"),
        parse_iso_to_ms("2026-12-20T01:02:03.999Z")
    );
}
