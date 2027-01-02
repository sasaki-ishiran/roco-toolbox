use roco_domain::{
    mother_criteria::MotherCriteria,
    mother_nest, nest_plan,
    pet_filters::{OwnedPet, TargetGrade, TargetMode},
    species::Species,
    stud_coverage::{CoverageCell, StudCoverageResult},
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Criteria {
    voices: Vec<String>,
    bodies: Vec<String>,
    grades: Option<Vec<TargetGrade>>,
    target_mode: Option<TargetMode>,
    recommended_natures: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Plan {
    #[serde(default)]
    collation: HashMap<String, usize>,
    species: Vec<Species>,
    owned: Vec<OwnedPet>,
    mode: TargetMode,
    coverage: Option<Value>,
    coverage_by_account: Option<HashMap<String, Value>>,
    nest_count: Option<i64>,
    #[serde(default)]
    pinned: Vec<nest_plan::NestPin>,
    grade: Option<TargetGrade>,
    #[serde(default)]
    criteria: Criteria,
    #[serde(default)]
    natures_of: HashMap<u32, Vec<String>>,
    #[serde(default)]
    eight_natures: HashSet<String>,
    #[serde(default)]
    plans: Vec<mother_nest::MotherNestPlanUsage>,
    #[serde(default)]
    academy_nest: bool,
}

// Both planners only inspect cells. Mother page data is a projection with
// no natureId, matched pets or summary totals.
fn coverage(mut raw: Value) -> Option<StudCoverageResult> {
    let mut cells = Vec::<CoverageCell>::new();
    for cell in raw.get_mut("cells")?.as_array_mut()? {
        let fields = cell.as_object_mut()?;
        // Some projections only carry the coverage state (the UI's summary
        // placeholders). Old TS skipped their missing slot labels implicitly;
        // do not let one placeholder reject the whole planner request.
        if !fields.get("natureName").is_some_and(Value::is_string)
            || !fields.contains_key("grade")
        {
            continue;
        }
        fields.entry("natureId").or_insert(json!(0));
        fields.insert("matched".into(), json!([]));
        cells.push(serde_json::from_value(cell.take()).ok()?);
    }
    Some(StudCoverageResult {
        total: cells.len(),
        covered: 0,
        cells,
        group_summary: vec![],
        passed_groups: 0,
        group_count: 0,
    })
}

pub fn build(op: &str, input: Value) -> Option<Value> {
    let plan: Plan = serde_json::from_value(input).ok()?;
    let compare = |a: &str, b: &str| match (plan.collation.get(a), plan.collation.get(b)) {
        (Some(x), Some(y)) => x.cmp(y),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        _ => a.cmp(b),
    };
    let by_account = match plan.coverage_by_account {
        None => None,
        Some(rows) => Some(
            rows.into_iter()
                .map(|(key, v)| Some((key, coverage(v)?)))
                .collect::<Option<HashMap<_, _>>>()?,
        ),
    };
    if op == "buildNestPlans" {
        let global = coverage(plan.coverage?)?;
        return Some(json!(nest_plan::build_nest_plans_ordered(
            &nest_plan::NestPlanInput {
                species: &plan.species,
                owned: &plan.owned,
                coverage: &global,
                coverage_by_account: by_account.as_ref(),
                mode: plan.mode,
                nest_count: plan.nest_count,
                pinned: &plan.pinned,
            },
            &compare
        )));
    }
    let c = plan.criteria;
    let criteria = MotherCriteria {
        voices: c.voices,
        bodies: c.bodies,
        grades: c.grades,
        target_mode: c.target_mode,
        recommended_natures: c.recommended_natures,
    };
    let natures = |id| plan.natures_of.get(&id).cloned().unwrap_or_default();
    let mut accounts = json!(mother_nest::build_mother_nest_suggestions_ordered(
        &mother_nest::MotherNestInput {
            species: &plan.species,
            owned: &plan.owned,
            mode: plan.mode,
            grade: plan.grade?,
            criteria: &criteria,
            natures_of: &natures,
            coverage_by_account: by_account.as_ref()?,
            plans: &plan.plans,
            academy_nest: plan.academy_nest,
            eight_natures: &plan.eight_natures,
        },
        &compare
    ));
    // Mother page explicitly uses null for unobserved size, while the
    // stud planner omits those fields when the capture did not supply them.
    for account in accounts.as_array_mut()? {
        for group in [
            "pairings",
            "tasks",
            "helps",
            "lowPairings",
            "noRoomPairings",
        ] {
            for row in account[1][group].as_array_mut()? {
                for key in ["mother", "father", "bestMother", "bestFather"] {
                    if let Some(pet) = row.get_mut(key).and_then(Value::as_object_mut) {
                        pet.entry("weightPercent").or_insert(Value::Null);
                        pet.entry("heightPercent").or_insert(Value::Null);
                    }
                }
            }
        }
    }
    Some(accounts)
}
