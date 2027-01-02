use super::*;
use crate::pet_filters::{OwnedPet, PetGender};

fn species(game_id: u32, name: &str, egg_groups: Vec<i32>) -> Species {
    Species {
        game_id,
        name: name.into(),
        egg_groups,
        egg_game_id: Some(game_id),
        ..Default::default()
    }
}

fn catalog() -> Vec<Species> {
    let mut stud = species(900, "种公", vec![2]);
    stud.egg_game_id = Some(905);
    vec![
        species(100, "甲蛋", vec![2]),
        species(200, "乙蛋", vec![2, 4]),
        species(300, "丙蛋", vec![4]),
        stud,
    ]
}

fn pet(game_id: u32, account: &str) -> OwnedPet {
    OwnedPet {
        game_id,
        name: format!("精灵{game_id}"),
        account: account.into(),
        gender: PetGender::Female,
        nature: "固执".into(),
        voice_db: 100.0,
        medal_body: "大块头".into(),
        height_percent: Some(100.0),
        ..Default::default()
    }
}

struct Case {
    species: Vec<Species>,
    stud_game_ids: Vec<Option<u32>>,
    stud_voice_dbs: Vec<Option<f64>>,
    stud_natures: Vec<Option<String>>,
    target_voice_db: Option<f64>,
    target_body: String,
    current_pets: Vec<OwnedPet>,
    all_pets: Vec<OwnedPet>,
}

impl Case {
    fn new(current: Vec<OwnedPet>, others: Vec<OwnedPet>) -> Self {
        let mut all_pets = current.clone();
        all_pets.extend(others);
        Case {
            species: catalog(),
            stud_game_ids: vec![Some(900)],
            stud_voice_dbs: Vec::new(),
            stud_natures: Vec::new(),
            target_voice_db: None,
            target_body: String::new(),
            current_pets: current,
            all_pets,
        }
    }

    fn run(&self) -> Vec<PendingMother> {
        pending_mothers_for_studs(&PendingMotherInput {
            stud_game_ids: &self.stud_game_ids,
            stud_voice_dbs: &self.stud_voice_dbs,
            stud_natures: &self.stud_natures,
            target_voice_db: self.target_voice_db,
            target_body: &self.target_body,
            current_account: "当前号",
            current_pets: &self.current_pets,
            all_pets: &self.all_pets,
            species: &self.species,
        })
    }
}

#[test]
fn lists_mother_when_other_account_lacks_egg() {
    let case = Case::new(vec![pet(100, "当前号")], vec![pet(200, "小号B")]);
    let result = case.run();
    assert_eq!(result.len(), 1);
    assert_eq!(result[0].egg_game_id, 100);
    assert_eq!(result[0].group_ids, vec![2]);
    assert_eq!(result[0].targets, vec!["小号B"]);
}

#[test]
fn skips_when_other_accounts_already_have_the_egg() {
    let case = Case::new(vec![pet(100, "当前号")], vec![pet(100, "小号B")]);
    assert!(case.run().is_empty());
}

#[test]
fn skips_missing_stud_and_when_current_lacks_egg() {
    let mut case = Case::new(vec![pet(100, "当前号")], vec![pet(200, "小号B")]);
    case.stud_game_ids = vec![Some(999), None];
    assert!(case.run().is_empty());
    let case = Case::new(vec![pet(300, "当前号")], vec![pet(200, "小号B")]);
    assert!(case.run().is_empty());
}

#[test]
fn checks_offspring_voice_with_truncation() {
    let mut case = Case::new(vec![pet(100, "当前号")], vec![pet(200, "小号B")]);
    case.stud_voice_dbs = vec![Some(97.0)];
    case.target_voice_db = Some(100.0);
    assert!(case.run().is_empty());
    case.target_voice_db = Some(98.0);
    assert_eq!(case.run().len(), 1);
}

#[test]
fn checks_body_grade_with_medal_priority_and_height_fallback() {
    let mut small = pet(100, "当前号");
    small.medal_body.clear();
    small.height_percent = Some(0.0);
    let mut case = Case::new(vec![small], vec![pet(200, "小号B")]);
    case.target_body = "大块头".into();
    assert!(case.run().is_empty());
    case.target_body = "小不点".into();
    assert_eq!(case.run().len(), 1);
}

#[test]
fn requires_recommended_natures_for_mother_and_studs() {
    let mut catalog = catalog();
    catalog[0].recommended_natures = Some(vec!["固执".into(), "开朗".into()]);

    let mut case = Case::new(vec![pet(100, "当前号")], vec![pet(200, "小号B")]);
    case.species = catalog;
    case.stud_natures = vec![Some("开朗".into())];
    assert_eq!(case.run().len(), 1);

    case.stud_natures = vec![Some("胆小".into())];
    assert!(case.run().is_empty());

    case.stud_natures = vec![Some("开朗".into())];
    case.current_pets[0].nature = "胆小".into();
    assert!(case.run().is_empty());
}

#[test]
fn keeps_only_first_eligible_mother_per_egg_and_preserves_targets_order() {
    let mut second = pet(100, "当前号");
    second.capture_id = Some("second".into());
    let case = Case::new(
        vec![pet(100, "当前号"), second],
        vec![pet(200, "小号C"), pet(100, "小号B")],
    );
    let result = case.run();
    assert_eq!(result.len(), 1);
    assert_eq!(result[0].pet.capture_id, None);
    assert_eq!(result[0].targets, vec!["小号C"]);
}

#[test]
fn empty_stud_groups_returns_empty() {
    let mut case = Case::new(Vec::new(), Vec::new());
    case.stud_game_ids = vec![Some(900)];
    assert!(case.run().is_empty());
}

#[test]
fn uses_egg_bloodline_for_evolution_forms() {
    let mut case = Case::new(vec![pet(101, "当前号")], vec![pet(200, "小号B")]);
    let mut evolved = species(101, "甲蛋进化", vec![2, 4]);
    evolved.egg_game_id = Some(100);
    case.species.push(evolved);
    let result = case.run();
    assert_eq!(result.len(), 1);
    assert_eq!(result[0].egg_game_id, 100);
    assert_eq!(result[0].group_ids, vec![2]);
    assert_eq!(result[0].targets, vec!["小号B"]);
}
