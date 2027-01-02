//! Unified nearby/guard alerts. The species filter is independent of attribute mode.
use crate::pet_filters::matches_voice_option;
use serde_json::Value;

#[derive(Clone, Copy)]
pub enum Source {
    Nearby,
    Encounter,
    Facts,
}

fn list<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value[key].as_array().map(Vec::as_slice).unwrap_or_default()
}

fn has_attributes(target: &Value) -> bool {
    target["gender"].as_str().is_some_and(|s| !s.is_empty())
        || ["natures", "voices", "bodies"]
            .iter()
            .any(|key| !list(target, key).is_empty())
}

pub fn has_target(species: &[Value], target: &Value) -> bool {
    !species.is_empty() || has_attributes(target)
}

pub fn matches_target(pet: &Value, species: &[Value], target: &Value, source: Source) -> bool {
    if pet.is_null() {
        return false;
    }
    // Same projection for scalar and batch requests: [petId, nature, gender, voiceDb, kinds].
    // Keep accepting full objects for callers of the original operation.
    let (id, nature, sex, voice, bodies, known_nature) = match source {
        Source::Nearby if pet.is_array() => (
            &pet[0],
            &pet[1],
            &pet[2],
            &pet[3],
            pet[4].as_array().map(Vec::as_slice).unwrap_or_default(),
            pet[1].as_str().is_some_and(|s| !s.is_empty()),
        ),
        Source::Nearby => (
            &pet["petId"],
            &pet["nature"],
            &pet["gender"],
            &pet["voiceDb"],
            list(pet, "kinds"),
            pet["nature"].as_str().is_some_and(|s| !s.is_empty()),
        ),
        Source::Facts => (
            &Value::Null,
            &pet["nature"],
            &pet["gender"],
            &pet["voiceDb"],
            list(pet, "bodyKinds"),
            !pet["nature"].is_null(),
        ),
        Source::Encounter => (
            &pet["rewardPetId"],
            &pet["nature"],
            &pet["gender"],
            &pet["voiceDb"],
            list(pet, "bodyKinds"),
            pet["natureConfirmed"] == true,
        ),
    };
    if !species.is_empty() && (id.is_null() || !species.contains(id)) {
        return false;
    }
    if !has_attributes(target) {
        return !species.is_empty() || matches!(source, Source::Facts);
    }

    let natures = list(target, "natures");
    let voices = list(target, "voices");
    let sizes = list(target, "bodies");
    let gender = target["gender"].as_str().filter(|s| !s.is_empty());
    let mut hits = [
        (!natures.is_empty()).then(|| known_nature && natures.contains(nature)),
        gender.map(|g| sex == g),
        (!voices.is_empty()).then(|| {
            voice.as_f64().is_some_and(|db| {
                voices
                    .iter()
                    .filter_map(Value::as_str)
                    .any(|voice| matches_voice_option(db, voice))
            })
        }),
        (!sizes.is_empty()).then(|| {
            sizes
                .iter()
                .any(|size| matches!(size.as_str(), Some("big" | "small")) && bodies.contains(size))
        }),
    ]
    .into_iter()
    .flatten();
    if target["mode"] == "all" {
        hits.all(|hit| hit)
    } else {
        hits.any(|hit| hit)
    }
}

/// The overlay uses attributes as a filter: no selected dimensions admits all rows.
/// A nearby/encounter *hit* with no configured target stays false.
pub fn allows(target: &Value, facts: &Value) -> bool {
    matches_target(facts, &[], target, Source::Facts)
}

pub fn nearby_hits(pets: &[Value], species: &[Value], target: &Value) -> Vec<bool> {
    pets.iter()
        .map(|pet| matches_target(pet, species, target, Source::Nearby))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn compact_batch_preserves_order_and_attribute_checks() {
        let rows = json!([
            [3, "大胆", "母", -96, ["big"]],
            [3, "大胆", "母", -95, ["big"]],
            [3, "大胆", "母", -96, ["small"]],
            [4, "大胆", "母", -96, ["big"]],
            {"petId":3,"nature":"大胆","gender":"母","voiceDb":-96,"kinds":["big"]}
        ]);
        let target = json!({"natures":["大胆"],"gender":"母","voices":["粗嗓门"],"bodies":["big"],"mode":"all"});
        assert_eq!(
            nearby_hits(rows.as_array().unwrap(), &[json!(3)], &target),
            [true, false, false, false, true]
        );
        assert!(nearby_hits(&[], &[], &target).is_empty());
    }

    #[test]
    fn overlay_filter_and_hit_have_different_empty_semantics() {
        let empty = json!({});
        let row = json!({"nature":"大胆","gender":"母","voiceDb":-96,"bodyKinds":["big"]});
        assert!(allows(&empty, &row));
        assert!(!matches_target(&row, &[], &empty, Source::Encounter));
        let target = json!({"natures":["大胆"],"gender":"母","voices":["粗嗓门"],"bodies":["big"],"mode":"all"});
        assert!(allows(&target, &row));
        assert!(!matches_target(&row, &[], &target, Source::Encounter));
        assert!(!allows(&target, &json!({"nature":"大胆","gender":"母","voiceDb":-95,"bodyKinds":["big"]})));
    }

    #[test]
    fn empty_and_species_only() {
        let pet = json!({"petId": 3});
        let empty = json!({});
        assert!(!matches_target(&pet, &[], &empty, Source::Nearby));
        assert!(matches_target(&pet, &[json!(3)], &empty, Source::Nearby));
        assert!(!matches_target(
            &pet,
            &[json!(3)],
            &empty,
            Source::Encounter
        ));
        assert!(!matches_target(
            &Value::Null,
            &[json!(3)],
            &empty,
            Source::Encounter
        ));
    }

    #[test]
    fn species_and_attributes_intersect_even_in_any_mode() {
        let pet = json!({"petId": 3, "kinds":["big","shiny"], "voiceDb":96});
        let mut target = json!({"mode":"any","bodies":["small"],"voices":["+100","婉转声"]});
        assert!(!matches_target(&pet, &[json!(4)], &target, Source::Nearby));
        assert!(matches_target(&pet, &[json!(3)], &target, Source::Nearby));
        target["mode"] = json!("all");
        assert!(!matches_target(&pet, &[], &target, Source::Nearby));
        target["bodies"] = json!(["small", "big"]);
        assert!(matches_target(&pet, &[], &target, Source::Nearby));
    }

    #[test]
    fn encounter_requires_confirmed_nature() {
        let mut guard =
            json!({"rewardPetId": 3, "nature":"勇敢", "bodyKinds":["small"], "gender":"公"});
        let target = json!({"mode":"all","natures":["勇敢"],"bodies":["small"],"gender":"公"});
        assert!(!matches_target(&guard, &[], &target, Source::Encounter));
        guard["natureConfirmed"] = json!(true);
        assert!(matches_target(
            &guard,
            &[json!(3)],
            &target,
            Source::Encounter
        ));
    }
}
