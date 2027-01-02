//! batch16 的 8 个领域薄桥（契约见 `docs/汇报/batch16-桥契约.md`）。
//!
//! 本批的特点是「返回值里嵌着完整 TS 对象」：`ShinyPlan` 带 `mother` / `stud` / `alternatives`
//! （`OwnedPet`）与 `motherBase` / `studBase`（`SpeciesEntry`）。Rust 领域结构只保留筛选/计算
//! 用得到的字段（`Species` 不认识 `catchable` / `eggSize`，`eggGameId: null` 反序列化成 `None`
//! 后也不再写出），直接序列化会丢键。因此输出前按「领域值指纹」把入参里的原始 JSON 对象原样
//! 贴回（`RawPool`），保证与 TS 产物做深比较时键集、显式 `null` 与额外字段逐一一致。

use roco_domain::{
    import_diff::{self, ImportAnalysisInput},
    pet_filters::OwnedPet,
    shiny_collection::{
        self as shiny, ShinyPairGroup, ShinyPlan, ShinyPlanVisibility, ShinyTargetScope,
    },
    species::Species,
    stud_coverage::CoverageSlot,
};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashMap;

fn read<T: DeserializeOwned>(v: &Value) -> Option<T> {
    T::deserialize(v).ok()
}

/// 函数型回调 `natures_of(eggId)` 的跨线重放器。
///
/// 协议：`answers` 缺省 / `null` → 空答案集；每次 `natures_of` 调用按顺序消费一条
/// `Vec<String>`；答案耗尽后的每次调用都把该次 `eggId` 记入 `pending` 并返回空列表。
/// 领域函数跑完后：`pending` 非空 → 整个结果是 `{"requests": [[eggId], ...]}`（保序、不去重，
/// 与 `buildShinyTargets` 的请求形状一致）；为空 → 返回真正的结果。
struct Replay {
    answers: RefCell<std::vec::IntoIter<Vec<String>>>,
    pending: RefCell<Vec<u32>>,
}

impl Replay {
    fn new(answers: Option<Vec<Vec<String>>>) -> Self {
        Self {
            answers: RefCell::new(answers.unwrap_or_default().into_iter()),
            pending: RefCell::new(Vec::new()),
        }
    }

    fn answer(&self, egg_id: u32) -> Vec<String> {
        match self.answers.borrow_mut().next() {
            Some(row) => row,
            None => {
                self.pending.borrow_mut().push(egg_id);
                Vec::new()
            }
        }
    }

    fn finish(&self, value: Value) -> Value {
        let pending = self.pending.borrow();
        if pending.is_empty() {
            return value;
        }
        let requests: Vec<Value> = pending.iter().map(|egg_id| json!([egg_id])).collect();
        json!({ "requests": requests })
    }
}

/// `answers` 参数位：缺省 / `null` → `Some(None)`；数组 → `Some(Some(rows))`；其它形状 → `None`。
fn answers_arg(v: Option<&Value>) -> Option<Option<Vec<Vec<String>>>> {
    match v {
        None | Some(Value::Null) => Some(None),
        Some(other) => read::<Vec<Vec<String>>>(other).map(Some),
    }
}

/// 入参原始 JSON 对象的索引：键 = 「按领域类型反序列化再序列化」得到的规范 JSON 串。
/// `T` 必须覆盖对应 TS 类型在领域层用到的全部字段（`OwnedPet` 是全覆盖；`Species` 少
/// `catchable` / `eggSize` —— 少的那部分正靠原样回贴保留）。
struct RawPool {
    map: HashMap<String, Value>,
}

impl RawPool {
    fn new<T: DeserializeOwned + Serialize>(items: Option<&Vec<Value>>) -> Self {
        let mut map = HashMap::new();
        if let Some(items) = items {
            for item in items {
                let Ok(domain) = serde_json::from_value::<T>(item.clone()) else {
                    continue;
                };
                let Ok(value) = serde_json::to_value(&domain) else {
                    continue;
                };
                let Ok(key) = serde_json::to_string(&value) else {
                    continue;
                };
                map.entry(key).or_insert_with(|| item.clone());
            }
        }
        Self { map }
    }

    /// `value` 是领域结构序列化出来的对象；找到同一领域值的原始入参对象就整块换回去。
    fn restore(&self, value: &Value) -> Value {
        serde_json::to_string(value)
            .ok()
            .and_then(|key| self.map.get(&key).cloned())
            .unwrap_or_else(|| value.clone())
    }

    fn restore_list(&self, value: &Value) -> Value {
        match value.as_array() {
            Some(items) => Value::Array(items.iter().map(|item| self.restore(item)).collect()),
            None => value.clone(),
        }
    }
}

fn plans_value(plans: &[ShinyPlan], pets: &RawPool, species: &RawPool) -> Value {
    let rows: Vec<Value> = plans
        .iter()
        .map(|plan| {
            let mut value = serde_json::to_value(plan).unwrap_or(Value::Null);
            if let Some(obj) = value.as_object_mut() {
                for key in ["mother", "stud"] {
                    let restored = obj.get(key).map(|item| pets.restore(item));
                    if let Some(raw) = restored {
                        obj.insert(key.to_string(), raw);
                    }
                }
                let restored = obj.get("alternatives").map(|item| pets.restore_list(item));
                if let Some(raw) = restored {
                    obj.insert("alternatives".to_string(), raw);
                }
                for key in ["motherBase", "studBase"] {
                    let restored = obj.get(key).map(|item| species.restore(item));
                    if let Some(raw) = restored {
                        obj.insert(key.to_string(), raw);
                    }
                }
            }
            value
        })
        .collect();
    Value::Array(rows)
}

pub(super) fn run(op: &str, args: &Value) -> Option<Value> {
    let result = || -> Option<Option<Value>> {
        Some(Some(match op {
            // args: [speciesList, owned, scope|null|缺省, answers string[][]|null|缺省]
            "buildShinyPlans" => {
                let species_raw = args.get(0).and_then(Value::as_array)?;
                let owned_raw = args.get(1).and_then(Value::as_array)?;
                let species: Vec<Species> = read(args.get(0)?)?;
                let owned: Vec<OwnedPet> = read(args.get(1)?)?;
                let scope: Option<ShinyTargetScope> = match args.get(2) {
                    None | Some(Value::Null) => None,
                    Some(value) => Some(read(value)?),
                };
                let answers = answers_arg(args.get(3))?;
                let replay = Replay::new(answers);
                let plans = shiny::build_shiny_plans(
                    &species,
                    &owned,
                    |egg_id| replay.answer(egg_id),
                    scope.as_ref(),
                );
                let pets = RawPool::new::<OwnedPet>(Some(owned_raw));
                let bases = RawPool::new::<Species>(Some(species_raw));
                replay.finish(plans_value(&plans, &pets, &bases))
            }
            // args: [speciesList, owned, answers string[][]|null|缺省]
            // （TS 第 3 参 naturesOf 回调不可序列化，协议位落在同一位置 2）
            "buildShinyFallbackPlans" => {
                let species_raw = args.get(0).and_then(Value::as_array)?;
                let owned_raw = args.get(1).and_then(Value::as_array)?;
                let species: Vec<Species> = read(args.get(0)?)?;
                let owned: Vec<OwnedPet> = read(args.get(1)?)?;
                let answers = answers_arg(args.get(2))?;
                let replay = Replay::new(answers);
                let plans = shiny::build_shiny_fallback_plans(&species, &owned, |egg_id| {
                    replay.answer(egg_id)
                });
                let pets = RawPool::new::<OwnedPet>(Some(owned_raw));
                let bases = RawPool::new::<Species>(Some(species_raw));
                replay.finish(plans_value(&plans, &pets, &bases))
            }
            // args: [speciesList, owned, scope, coverageSlots]
            "buildShinyStudPlans" => {
                let species_raw = args.get(0).and_then(Value::as_array)?;
                let owned_raw = args.get(1).and_then(Value::as_array)?;
                let species: Vec<Species> = read(args.get(0)?)?;
                let owned: Vec<OwnedPet> = read(args.get(1)?)?;
                let scope: ShinyTargetScope = read(args.get(2)?)?;
                let slots: Vec<CoverageSlot> = read(args.get(3)?)?;
                let plans = shiny::build_shiny_stud_plans(&species, &owned, &scope, &slots);
                let pets = RawPool::new::<OwnedPet>(Some(owned_raw));
                let bases = RawPool::new::<Species>(Some(species_raw));
                plans_value(&plans, &pets, &bases)
            }
            // args: [plan, stud, studKey string|null|缺省, scope|null|缺省, studBase object|null|缺省]
            "withPlanStud" => {
                let plan_raw = args.get(0)?;
                let stud_raw = args.get(1)?;
                let plan: ShinyPlan = read(plan_raw)?;
                let stud: OwnedPet = read(stud_raw)?;
                let stud_key: Option<String> = match args.get(2) {
                    None | Some(Value::Null) => None,
                    Some(value) => Some(read(value)?),
                };
                let scope: Option<ShinyTargetScope> = match args.get(3) {
                    None | Some(Value::Null) => None,
                    Some(value) => Some(read(value)?),
                };
                let stud_base_raw: Option<&Value> = match args.get(4) {
                    None | Some(Value::Null) => None,
                    Some(value) if value.is_object() => Some(value),
                    Some(_) => return None,
                };
                let stud_base: Option<Species> = match stud_base_raw {
                    Some(raw) => Some(read(raw)?),
                    None => None,
                };
                let updated = shiny::with_plan_stud(
                    &plan,
                    &stud,
                    stud_key.as_deref(),
                    scope.as_ref(),
                    stud_base.as_ref(),
                );
                let computed = serde_json::to_value(&updated).ok()?;
                // 同键集：原方案的其它键（含 studBase、studPriority?）与原始对象块都照入参保留。
                // 传入的 studBase（args[4]）只喂给 stud_shiny 能力判定（ts:739 studShiny），
                // 返回对象的 studBase 始终是 plan.studBase（ts 用 `...plan` 展开，不回写）。
                let mut out = plan_raw.as_object()?.clone();
                out.insert("stud".to_string(), stud_raw.clone());
                for key in ["studKey", "group", "mainHit", "shinyRate", "overall", "evaluation"] {
                    if let Some(value) = computed.get(key) {
                        out.insert(key.to_string(), value.clone());
                    }
                }
                Value::Object(out)
            }
            // args: [plan]
            "isShinyPlanAdmitted" => {
                let plan: ShinyPlan = read(args.get(0)?)?;
                json!(shiny::is_shiny_plan_admitted(&plan))
            }
            // args: [plan, { focus: "all"|"studs"|"mothers", qualifiedLineages?: string[]|null }]
            "shinyPlanVisible" => {
                let plan: ShinyPlan = read(args.get(0)?)?;
                let options: ShinyPlanVisibility = read(args.get(1)?)?;
                json!(shiny::shiny_plan_visible(&plan, &options))
            }
            // args: [group: "double"|"single"|"form"]
            "shinyGroupRate" => {
                let group = args.get(0).and_then(Value::as_str)?;
                // TS 是三元式：double→1.44、single→0.72、其它一律 0.05。
                let group = match group {
                    "double" => ShinyPairGroup::Double,
                    "single" => ShinyPairGroup::Single,
                    _ => ShinyPairGroup::Form,
                };
                json!(shiny::shiny_group_rate(group))
            }
            // args: [ImportAnalysisInput]
            "analyzeImport" => {
                let input: ImportAnalysisInput = read(args.get(0)?)?;
                json!(import_diff::analyze_import(&input))
            }
            _ => return Some(None),
        }))
    };
    result().unwrap_or_else(|| Some(json!({ "unsupported": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mother_species_raw() -> Value {
        json!({
            "key": "pet_000001",
            "gameId": 3001,
            "name": "喵喵",
            "form": "本来的样子",
            "number": "002",
            "stage": 1,
            "isLordEvolution": false,
            "evolutionId": "evolution_98e5367fac02",
            "eggGroups": [6, 9],
            "eggGameId": 3001,
            "hasShiny": true,
            "catchable": false,
            "maleCapable": true,
            "eggSize": {"min": 1267, "miniMax": 1278, "hugeMin": 1829, "max": 1840}
        })
    }

    fn stud_species_raw() -> Value {
        json!({
            "key": "pet_000002",
            "gameId": 3002,
            "name": "火苗",
            "number": "003",
            "eggGroups": [6],
            "eggGameId": null,
            "hasShiny": false,
            "catchable": true,
            "maleCapable": true,
            "eggSize": {"min": 1000, "miniMax": 1010, "hugeMin": 1500, "max": 1520}
        })
    }

    fn mother_pet_raw() -> Value {
        json!({
            "gameId": 3001,
            "name": "喵喵",
            "form": "本来的样子",
            "captureId": "capture_甲_1",
            "gender": "母",
            "nature": "开朗",
            "voiceDb": 100.0,
            "medalBody": "大块头",
            "weightPercent": 100.0,
            "heightPercent": 100.0,
            "individualBonuses": [{"name": "物攻", "value": 8}],
            "rawFields": {"bytes": {"14": ["0a02"]}},
            "isShiny": true,
            "isColorful": false,
            "account": "甲",
            "boxGroup": "盒子01",
            "boxNumber": 1,
            "slotOrder": 0
        })
    }

    fn stud_pet_raw() -> Value {
        json!({
            "gameId": 3002,
            "name": "火苗",
            "captureId": "capture_甲_2",
            "gender": "公",
            "nature": "固执",
            "voiceDb": 96.0,
            "medalBody": "大块头",
            "weightPercent": 98.0,
            "heightPercent": 100.0,
            "isShiny": false,
            "account": "甲",
            "boxGroup": "盒子01",
            "boxNumber": 1,
            "slotOrder": 1
        })
    }

    #[test]
    fn build_shiny_plans_replays_natures_and_restores_raw_objects() {
        let species = json!([mother_species_raw(), stud_species_raw()]);
        let owned = json!([mother_pet_raw(), stud_pet_raw()]);

        // 首次调用（answers 缺省 / null / []）→ 只回请求列表，形状 [[eggId], ...]
        assert_eq!(
            run("buildShinyPlans", &json!([species, owned, null, null])),
            Some(json!({"requests": [[3001]]}))
        );
        assert_eq!(
            run("buildShinyPlans", &json!([species, owned])),
            Some(json!({"requests": [[3001]]}))
        );
        assert_eq!(
            run("buildShinyPlans", &json!([species, owned, null, []])),
            Some(json!({"requests": [[3001]]}))
        );

        let plans = run("buildShinyPlans", &json!([species, owned, null, [["开朗"]]])).unwrap();
        let list = plans.as_array().expect("plans array");
        assert_eq!(list.len(), 1);
        let plan = &list[0];
        assert_eq!(plan["id"], "甲:3001:evolution_98e5367fac02");
        assert_eq!(plan["account"], "甲");
        assert_eq!(plan["group"], "single");
        assert_eq!(plan["motherKey"], "capture_甲_1");
        assert_eq!(plan["studKey"], "capture_甲_2");
        assert_eq!(plan["mainNature"], "开朗");
        assert_eq!(plan["recommended"], json!(["开朗"]));
        assert_eq!(plan["mainHit"], 30.0);
        assert_eq!(plan["shinyRate"], 0.72);
        assert_eq!(plan["overall"], 0.216);
        assert_eq!(plan["alternatives"], json!([]));
        // 原始对象整块回贴：Species 的 catchable / eggSize、Stud 的显式 eggGameId:null、
        // OwnedPet 的 individualBonuses / rawFields / box* 等都在。
        assert_eq!(plan["mother"], mother_pet_raw());
        assert_eq!(plan["stud"], stud_pet_raw());
        assert_eq!(plan["motherBase"], mother_species_raw());
        assert_eq!(plan["studBase"], stud_species_raw());
        assert!(!plan.as_object().unwrap().contains_key("studPriority"));

        // 入参是「领域规范值」时，桥输出 == 直接序列化领域结果（贴回是恒等变换）
        let species_typed: Vec<Species> = read(&species).unwrap();
        let owned_typed: Vec<OwnedPet> = read(&owned).unwrap();
        let direct = shiny::build_shiny_plans(&species_typed, &owned_typed, |_| {
            vec!["开朗".to_string()]
        }, None);
        let canonical_plans = run(
            "buildShinyPlans",
            &json!([
                serde_json::to_value(&species_typed).unwrap(),
                serde_json::to_value(&owned_typed).unwrap(),
                null,
                [["开朗"]]
            ]),
        )
        .unwrap();
        assert_eq!(canonical_plans, serde_json::to_value(&direct).unwrap());

        // 非数组入参 → unsupported
        assert_eq!(
            run("buildShinyPlans", &json!({})),
            Some(json!({"unsupported": true}))
        );
        // 答案位形状非法 → unsupported
        assert_eq!(
            run("buildShinyPlans", &json!([species, owned, null, "x"])),
            Some(json!({"unsupported": true}))
        );
    }

    #[test]
    fn build_shiny_fallback_plans_protocol_and_shape() {
        let species = json!([mother_species_raw(), stud_species_raw()]);
        let owned = json!([mother_pet_raw(), stud_pet_raw()]);

        assert_eq!(
            run("buildShinyFallbackPlans", &json!([species, owned, null])),
            Some(json!({"requests": [[3001]]}))
        );
        assert_eq!(
            run("buildShinyFallbackPlans", &json!([species, owned])),
            Some(json!({"requests": [[3001]]}))
        );

        let plans = run("buildShinyFallbackPlans", &json!([species, owned, [["开朗"]]])).unwrap();
        let list = plans.as_array().unwrap();
        assert_eq!(list.len(), 1);
        let plan = &list[0];
        assert_eq!(plan["id"], "fallback:capture_甲_1:capture_甲_2");
        assert_eq!(plan["group"], "single");
        assert_eq!(plan["mainNature"], "开朗");
        assert_eq!(plan["recommended"], json!(["开朗"]));
        assert_eq!(plan["mainHit"], 30.0);
        assert_eq!(plan["shinyRate"], 0.72);
        assert_eq!(plan["overall"], 0.216);
        assert_eq!(plan["alternatives"], json!([]));
        assert_eq!(plan["mother"], mother_pet_raw());
        assert_eq!(plan["stud"], stud_pet_raw());
        assert_eq!(plan["motherBase"], mother_species_raw());
        assert_eq!(plan["studBase"], stud_species_raw());
        assert!(!plan.as_object().unwrap().contains_key("studPriority"));

        let species_typed: Vec<Species> = read(&species).unwrap();
        let owned_typed: Vec<OwnedPet> = read(&owned).unwrap();
        let direct = shiny::build_shiny_fallback_plans(&species_typed, &owned_typed, |_| {
            vec!["开朗".to_string()]
        });
        let canonical_plans = run(
            "buildShinyFallbackPlans",
            &json!([
                serde_json::to_value(&species_typed).unwrap(),
                serde_json::to_value(&owned_typed).unwrap(),
                [["开朗"]]
            ]),
        )
        .unwrap();
        assert_eq!(canonical_plans, serde_json::to_value(&direct).unwrap());
    }

    #[test]
    fn build_shiny_stud_plans_matches_domain() {
        let species = json!([mother_species_raw(), stud_species_raw()]);
        let owned = json!([mother_pet_raw(), stud_pet_raw()]);
        let slots = json!([{"groupId": 6, "natureId": 1, "natureName": "开朗", "grade": "大婉"}]);
        let scope = json!({"mode": "medal", "grade": "大婉"});

        let out = run("buildShinyStudPlans", &json!([species, owned, scope, slots])).unwrap();
        let list = out.as_array().expect("array");
        if let Some(first) = list.first() {
            assert_eq!(first["studPriority"].as_u64(), Some(9_007_199_254_740_991));
            assert_eq!(first["alternatives"], json!([]));
            assert_eq!(first["mother"], mother_pet_raw());
            assert_eq!(first["stud"], stud_pet_raw());
            assert_eq!(first["motherBase"], mother_species_raw());
            assert_eq!(first["studBase"], stud_species_raw());
            let id = first["id"].as_str().unwrap();
            assert!(id.starts_with("[\"stud\",\"甲\","), "id={id}");
        } else {
            panic!("fixture should yield one stud plan");
        }

        let species_typed: Vec<Species> = read(&species).unwrap();
        let owned_typed: Vec<OwnedPet> = read(&owned).unwrap();
        let scope_typed: ShinyTargetScope = read(&scope).unwrap();
        let slots_typed: Vec<CoverageSlot> = read(&slots).unwrap();
        let direct = shiny::build_shiny_stud_plans(
            &species_typed,
            &owned_typed,
            &scope_typed,
            &slots_typed,
        );
        let canonical = run(
            "buildShinyStudPlans",
            &json!([
                serde_json::to_value(&species_typed).unwrap(),
                serde_json::to_value(&owned_typed).unwrap(),
                scope,
                slots
            ]),
        )
        .unwrap();
        assert_eq!(canonical, serde_json::to_value(&direct).unwrap());
    }

    #[test]
    fn with_plan_stud_visibility_and_rates() {
        let species = json!([mother_species_raw(), stud_species_raw()]);
        let owned = json!([mother_pet_raw(), stud_pet_raw()]);
        let plans = run("buildShinyPlans", &json!([species, owned, null, [["开朗"]]])).unwrap();
        let plan = plans[0].clone();
        let state = plan["evaluation"]["state"].as_str().unwrap().to_string();
        let lineage = "3001:evolution_98e5367fac02";

        // 形态准入
        assert_eq!(run("isShinyPlanAdmitted", &json!([plan])), Some(json!(true)));
        let mut not_capable = plan.clone();
        not_capable["motherBase"]["hasShiny"] = json!(false);
        assert_eq!(
            run("isShinyPlanAdmitted", &json!([not_capable])),
            Some(json!(false))
        );
        assert_eq!(
            run("shinyPlanVisible", &json!([not_capable, {"focus": "all"}])),
            Some(json!(false))
        );

        // 三种 focus × qualifiedLineages 缺省/空/未命中的口径
        assert_eq!(
            run("shinyPlanVisible", &json!([plan, {"focus": "all"}])),
            Some(json!(true))
        );
        assert_eq!(
            run("shinyPlanVisible", &json!([plan, {"focus": "studs"}])),
            Some(json!(state != "gap"))
        );
        assert_eq!(
            run("shinyPlanVisible", &json!([plan, {"focus": "mothers"}])),
            Some(json!(state != "done"))
        );
        assert_eq!(
            run(
                "shinyPlanVisible",
                &json!([plan, {"focus": "mothers", "qualifiedLineages": [lineage]}])
            ),
            Some(json!(false))
        );
        assert_eq!(
            run(
                "shinyPlanVisible",
                &json!([plan, {"focus": "mothers", "qualifiedLineages": []}])
            ),
            Some(json!(state != "done"))
        );
        assert_eq!(
            run(
                "shinyPlanVisible",
                &json!([plan, {"focus": "mothers", "qualifiedLineages": null}])
            ),
            Some(json!(state != "done"))
        );

        for (group, rate) in [
            ("double", 1.44),
            ("single", 0.72),
            ("form", 0.05),
            ("bogus", 0.05),
        ] {
            assert_eq!(run("shinyGroupRate", &json!([group])), Some(json!(rate)));
        }
        assert_eq!(
            run("shinyGroupRate", &json!([1])),
            Some(json!({"unsupported": true}))
        );

        // 换种公：studKey / studBase 缺省 → swap:<petIdentity(stud,0)>、保留原方案 studBase
        let mut next_stud = stud_pet_raw();
        next_stud["captureId"] = json!("capture_甲_9");
        next_stud["nature"] = json!("开朗");
        let swapped = run("withPlanStud", &json!([plan, next_stud])).unwrap();
        assert_eq!(swapped["studKey"], "swap:capture_甲_9");
        assert_eq!(swapped["stud"], next_stud);
        assert_eq!(swapped["group"], "single");
        assert_eq!(swapped["mainNature"], "开朗");
        assert_eq!(swapped["mainHit"], 60.0);
        assert_eq!(swapped["shinyRate"], 0.72);
        assert_eq!(swapped["overall"], 0.432);
        assert_eq!(swapped["mother"], mother_pet_raw());
        assert_eq!(swapped["motherBase"], mother_species_raw());
        assert_eq!(swapped["alternatives"], json!([]));
        assert_eq!(swapped["studBase"], stud_species_raw());
        assert_eq!(swapped["id"], plan["id"]);
        assert_eq!(swapped["evaluation"], plan["evaluation"]);
        assert!(!swapped.as_object().unwrap().contains_key("studPriority"));

        // studKey 显式给出 + studBase 显式给出（母本可异色 & 新种公是异色 & 传入 studBase 可异色 → double）
        // 关键：传入的 studBase 只参与 studShiny 判定，返回对象 studBase 仍是 plan.studBase。
        assert_eq!(plan["studBase"], stud_species_raw());
        let mut shiny_stud = next_stud.clone();
        shiny_stud["isShiny"] = json!(true);
        let base = json!({
            "key": "pet_000009",
            "gameId": 3009,
            "name": "焰尾",
            "number": "009",
            "eggGroups": [6],
            "eggGameId": 3009,
            "hasShiny": true,
            "catchable": true
        });
        let swapped2 =
            run("withPlanStud", &json!([plan, shiny_stud, "swap:given", null, base])).unwrap();
        assert_eq!(swapped2["studKey"], "swap:given");
        assert_eq!(swapped2["group"], "double");
        assert_eq!(swapped2["shinyRate"], 1.44);
        assert_eq!(swapped2["overall"], 0.864);
        assert_eq!(swapped2["stud"], shiny_stud);
        assert_eq!(swapped2["studBase"], plan["studBase"]);
        assert_eq!(swapped2["studBase"], stud_species_raw());
        assert_ne!(swapped2["studBase"], base);
        assert_eq!(swapped2["mother"], mother_pet_raw());
        assert_eq!(swapped2["motherBase"], mother_species_raw());
        assert_eq!(swapped2["mainNature"], "开朗");
        assert_eq!(swapped2["mainHit"], 60.0);
        assert_eq!(swapped2["id"], plan["id"]);
        assert_eq!(swapped2["alternatives"], plan["alternatives"]);

        // 传入 studBase 不可异色（hasShiny:false）：studShiny=false → single/0.72；studBase 仍保留 plan 的
        let mut base_not_capable = base.clone();
        base_not_capable["hasShiny"] = json!(false);
        let swapped3 = run(
            "withPlanStud",
            &json!([plan, shiny_stud, "swap:given", null, base_not_capable]),
        )
        .unwrap();
        assert_eq!(swapped3["group"], "single");
        assert_eq!(swapped3["shinyRate"], 0.72);
        assert_eq!(swapped3["overall"], 0.432);
        assert_eq!(swapped3["studKey"], "swap:given");
        assert_eq!(swapped3["stud"], shiny_stud);
        assert_eq!(swapped3["studBase"], stud_species_raw());
        assert_ne!(swapped3["studBase"], base_not_capable);

        // 非法入参
        assert_eq!(
            run("withPlanStud", &json!([plan, next_stud, null, null, "x"])),
            Some(json!({"unsupported": true}))
        );
        assert_eq!(
            run("withPlanStud", &json!([])),
            Some(json!({"unsupported": true}))
        );
        assert_eq!(
            run("isShinyPlanAdmitted", &json!([{}])),
            Some(json!({"unsupported": true}))
        );
        assert_eq!(
            run("shinyPlanVisible", &json!([plan])),
            Some(json!({"unsupported": true}))
        );
    }

    #[test]
    fn analyze_import_matches_domain_and_keeps_row_key_sets() {
        let input = json!({
            "previous": [],
            "imported": [{
                "accountName": "甲",
                "gameId": 1001,
                "pets": [mother_pet_raw(), stud_pet_raw()]
            }],
            "species": [mother_species_raw(), stud_species_raw()],
            "eggGroupNames": {"6": "草地", "9": "天空"},
            "mode": "medal"
        });
        let out = run("analyzeImport", &json!([input])).unwrap();
        let typed: ImportAnalysisInput = read(&input).unwrap();
        assert_eq!(
            out,
            serde_json::to_value(import_diff::analyze_import(&typed)).unwrap()
        );

        let list = out.as_array().unwrap();
        assert_eq!(list.len(), 1);
        let result = &list[0];
        assert_eq!(result["accountName"], "甲");
        assert_eq!(result["isFirstImport"], true);
        assert!(!result["accountKey"].as_str().unwrap().is_empty());
        for group in result["studs"].as_array().unwrap() {
            for row in group["pets"].as_array().unwrap() {
                let obj = row.as_object().unwrap();
                assert!(obj.contains_key("groupLabels"));
                for key in ["label", "box", "nature", "voiceDb", "gender"] {
                    assert!(obj.contains_key(key), "missing {key}");
                }
                assert_eq!(row["gender"], "公");
            }
        }
        for group in result["mothers"].as_array().unwrap() {
            for row in group["pets"].as_array().unwrap() {
                let obj = row.as_object().unwrap();
                assert!(!obj.contains_key("groupLabels"));
                for key in ["label", "box", "nature", "voiceDb", "gender"] {
                    assert!(obj.contains_key(key), "missing {key}");
                }
                assert_eq!(row["gender"], "母");
            }
        }
        // 非对象入参 / 缺参数 → unsupported
        assert_eq!(
            run("analyzeImport", &json!([{}])),
            Some(json!({"unsupported": true}))
        );
        assert_eq!(
            run("analyzeImport", &json!([])),
            Some(json!({"unsupported": true}))
        );
    }

    #[test]
    fn build_shiny_plans_requests_follow_ts_call_sequence() {
        let species = json!([mother_species_raw(), stud_species_raw()]);
        let mut second_mother = mother_pet_raw();
        second_mother["captureId"] = json!("capture_甲_3");
        second_mother["nature"] = json!("固执");
        second_mother["voiceDb"] = json!(99.0);
        let owned = json!([mother_pet_raw(), second_mother, stud_pet_raw()]);
        // 同一异色形态链的第二只母本：TS 的 rank(候选) 与 rank(现任) 各调一次 naturesOf；
        // 随后入选母本链在排种公顺序时再调一次 → 首次探针一共 3 次、同参 [3001] × 3。
        let ask = run("buildShinyPlans", &json!([species, owned, null, null]));
        assert_eq!(ask, Some(json!({"requests": [[3001], [3001], [3001]]})));
        // 只答前两条 → 从头重放后再要余下的那条
        let partial = run(
            "buildShinyPlans",
            &json!([species, owned, null, [["开朗"], ["开朗"]]]),
        );
        assert_eq!(partial, Some(json!({"requests": [[3001]]})));
        // 三条都答 → 出方案；现任质量分更高（4 > 2），母本保持 capture_甲_1
        let full = run(
            "buildShinyPlans",
            &json!([species, owned, null, [["开朗"], ["开朗"], ["开朗"]]]),
        )
        .unwrap();
        let list = full.as_array().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["motherKey"], "capture_甲_1");
        assert_eq!(list[0]["recommended"], json!(["开朗"]));
    }
}
