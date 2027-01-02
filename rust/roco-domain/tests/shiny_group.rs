use roco_domain::{shiny_collection::*, OwnedPet, Species};
use serde_json::json;
use std::{hint::black_box, time::Instant};

fn pet(account: &str, id: u32, shiny: bool) -> OwnedPet {
    let gender = if id == 1 { "母" } else { "公" };
    serde_json::from_value(json!({"gameId":id,"name":"p","gender":gender,"nature":"固执","voiceDb":92,"weightPercent":96,"isShiny":shiny,"account":account})).unwrap()
}

#[test]
fn shiny_group_interleaved() {
    let species:Vec<Species>=(1..=2).map(|id|serde_json::from_value(json!({"key":id.to_string(),"name":"p","number":"001","gameId":id,"eggGameId":id,"eggGroups":[2],"hasShiny":true})).unwrap()).collect();
    for shiny in [true, false] {
        let run = |pets: &[OwnedPet]| {
            let natures = |_| vec!["固执".to_string()];
            if shiny {
                build_shiny_plans(&species, pets, natures, None)
            } else {
                build_shiny_fallback_plans(&species, pets, natures)
            }
        };
        assert!(run(&[]).is_empty());
        let pets = [
            pet("Z", 1, shiny),
            pet("A", 2, shiny),
            pet("Z", 2, shiny),
            pet("A", 1, shiny),
        ];
        assert!(run(&pets[..2]).is_empty());
        let plans = run(&pets);
        assert_eq!(plans.len(), 2);
        for (plan, (i, j)) in plans.iter().zip([(1, 3), (0, 2)]) {
            assert_eq!(plan.mother.account, pets[i].account);
            assert_eq!(plan.stud.account, pets[i].account);
            let local = run(&[pets[i].clone(), pets[j].clone()]);
            assert_eq!(plan.id, local[0].id);
        }
    }
}

#[test]
fn shiny_group_no_repeated_scan() {
    let src = include_str!("../src/shiny_collection.rs")
        .split_whitespace()
        .collect::<String>();
    assert!(!src.contains("owned.iter().filter(|pet|pet.account==account)"));
}

// Isolate account processing with no eligible pairs.
#[test]
#[ignore]
fn shiny_group_bench() {
    for accounts in [1, 128, 512] {
        let mut pets = vec![pet("0", 2, false); 8192];
        for (i, p) in pets.iter_mut().enumerate() {
            p.account = format!("{:04}", i % accounts);
        }
        let run = || black_box(build_shiny_plans(&[], black_box(&pets), |_| vec![], None));
        run();
        let mut samples = Vec::new();
        for _ in 0..15 {
            let start = Instant::now();
            run();
            samples.push(start.elapsed());
        }
        samples.sort();
        println!("accounts={accounts} median={:?}", samples[7]);
    }
}
