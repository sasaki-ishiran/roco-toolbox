//! TypeScript ↔ Rust 领域内核 golden 对照测试。
//!
//! 数据由 `tests/golden/gen.ts` 调用仓库内**原始 TypeScript 领域函数**生成：
//! `npx vite-node rust/roco-domain/tests/golden/gen.ts` → `tests/golden/expected.json`。
//! 本测试只读取输入与 TS 输出，调用 Rust 公开 API，再把 Rust 序列化结果与 TS 输出逐字段比较。
//! 浮点比较使用 `as_f64()` 数值相等（`100.0` 与 JSON 的 `100` 等价）。

#[cfg(test)]
mod golden_tests {
    use std::collections::HashMap;
    use std::fs;
    use std::path::PathBuf;

    use serde_json::{json, Value};

    use roco_domain::collection_binding::{binding_state_of, unbind_confirm_text};
    use roco_domain::collection_plan::{
        build_collection_plan_cards, BuildCollectionPlanCardsInput, CollectionPlanDemand,
        CollectionPlanMember, CollectionPlanMotherGroup, CollectionPlanTrade,
    };
    use roco_domain::coverage_detail::{describe_coverage_cells, CoverageDetailInput};
    use roco_domain::coverage_targets::{
        build_coverage_slots, build_default_filter, coverage_nature_groups,
        group_recommended_natures, CoverageFilter, CoverageNatureMode, NaturePoolEntry,
    };
    use roco_domain::demand_criteria::{
        find_matching_pet, find_stud_breedable_supply, group_freshness, has_stock_for_demand,
        has_stock_for_stud_demand, member_freshness, pair_options_for_egg, stud_hatch_options,
        AccountSnapshot, DemandCriteria, DemandPairOption, FreshnessMemberLike,
        GroupFreshnessMember, StudDemand, StudDemandSupply, StudHatchOption, SupplyKind,
    };
    use roco_domain::demand_placement::{
        build_demand_placements, stud_placement_options, DemandPlacementDemand,
        DemandPlacementInput, StudPlacementOption,
    };
    use roco_domain::demand_stats::{completed_demand_counts, DemandStatItem};
    use roco_domain::egg_inventory::{
        captured_egg_kind, captured_egg_special_category, inventory_from_snapshot, BackupEgg,
        InventorySnapshot,
    };
    use roco_domain::egg_weight::{egg_weight_of, required_egg_weight};
    use roco_domain::mother_sharing::{
        build_mother_coverage, select_mother_sharing_views, BuildMotherCoverageInput,
        MotherGroupMember,
    };
    use roco_domain::pending_mothers::{pending_mothers_for_studs, PendingMotherInput};
    use roco_domain::pet_filters::{
        classify_grade, classify_mother, count_target_medals, grade_label, height_meters_of,
        matches_height_range, matches_target_grade, matches_voice_option, parse_target_grade,
        single_medals_of_pet, weight_kg_of, HeightRange, HeightSize, OwnedPet, PetGender,
        TargetGrade, TargetMode, WeightSize,
    };
    use roco_domain::production_lines::{build_production_lines, BuildProductionLinesInput};
    use roco_domain::recommended_natures::{default_egg_natures, fallback_nature};
    use roco_domain::species::{PetStats, Species};
    use roco_domain::stud_coverage::{
        compute_stud_coverage, compute_stud_coverage_by_account, CoverageCell, CoverageSlot,
        TargetNature,
    };
    use roco_domain::stud_sharing::{
        build_stud_coverage, group_rows_by_group_id, select_stud_sharing_views,
        BuildStudCoverageInput, StudGroupMember, StudTargetConfig,
    };
    use roco_domain::stud_transfer::{transfer_pairs_for_cells, TransferCell};
    use roco_domain::suggestions::{
        compute_stud_recommendations, empty_recommendations_note, find_uncatalogued_count,
        stud_empty_note, StudProgress,
    };
    use roco_domain::swap_plan::SwapWish;

    fn expected() -> Value {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("golden")
            .join("expected.json");
        let text = fs::read_to_string(&path).unwrap_or_else(|err| {
            panic!(
                "读取 golden 数据失败 {}: {err}；请先在仓库根目录运行 npx vite-node rust/roco-domain/tests/golden/gen.ts",
                path.display()
            )
        });
        serde_json::from_str(&text).expect("expected.json 必须是合法 JSON")
    }

    fn diff_json(actual: &Value, expected: &Value, path: &str) -> Option<String> {
        match (actual, expected) {
            (Value::Null, Value::Null) => None,
            (Value::Bool(a), Value::Bool(b)) if a == b => None,
            (Value::Number(a), Value::Number(b)) if a.as_f64() == b.as_f64() => None,
            (Value::String(a), Value::String(b)) if a == b => None,
            (Value::Array(a), Value::Array(b)) => {
                if a.len() != b.len() {
                    return Some(format!(
                        "{path}: 数组长度不同 actual={} expected={}",
                        a.len(),
                        b.len()
                    ));
                }
                for (index, (left, right)) in a.iter().zip(b.iter()).enumerate() {
                    if let Some(found) = diff_json(left, right, &format!("{path}[{index}]")) {
                        return Some(found);
                    }
                }
                None
            }
            (Value::Object(a), Value::Object(b)) => {
                if a.len() != b.len() {
                    let mut actual_keys: Vec<&String> = a.keys().collect();
                    let mut expected_keys: Vec<&String> = b.keys().collect();
                    actual_keys.sort();
                    expected_keys.sort();
                    return Some(format!(
                        "{path}: 对象键数量不同 actual={} expected={} actual_keys={actual_keys:?} expected_keys={expected_keys:?}",
                        a.len(),
                        b.len()
                    ));
                }
                for (key, right) in b {
                    let Some(left) = a.get(key) else {
                        return Some(format!("{path}.{key}: actual 缺少该键 (expected={right})"));
                    };
                    if let Some(found) = diff_json(left, right, &format!("{path}.{key}")) {
                        return Some(found);
                    }
                }
                None
            }
            _ => Some(format!("{path}: actual={actual} expected={expected}")),
        }
    }

    fn assert_json(label: &str, actual: Value, expected: &Value) {
        if let Some(found) = diff_json(&actual, expected, "") {
            panic!("golden 不一致 [{label}]: {found}");
        }
    }

    #[test]
    fn golden_egg_weight_and_demand_stats() {
        let root = expected();

        let egg_weight = &root["eggWeight"];
        for row in egg_weight["lookups"].as_array().expect("lookups 数组") {
            let name = row["name"].as_str();
            let actual = serde_json::to_value(egg_weight_of(name)).expect("序列化蛋重查询");
            assert_json("eggWeight.lookups", actual, &row["result"]);
        }
        for row in egg_weight["required"].as_array().expect("required 数组") {
            let body = row["body"].as_str().expect("body 字符串");
            let name = row["name"].as_str();
            let actual =
                serde_json::to_value(required_egg_weight(body, name)).expect("序列化蛋重需求");
            assert_json("eggWeight.required", actual, &row["result"]);
        }

        let demand_stats = &root["demandStats"];
        let items: Vec<DemandStatItem> =
            serde_json::from_value(demand_stats["items"].clone()).expect("解析 DemandStatItem");
        let counts = completed_demand_counts(&items);
        assert_json(
            "demandStats.result",
            serde_json::to_value(&counts).expect("序列化统计"),
            &demand_stats["result"],
        );
        for (account, expected_count) in [
            ("甲", Some(2_u32)),
            ("乙", Some(1)),
            ("丙", Some(1)),
            ("丁", None),
        ] {
            assert_eq!(
                roco_domain::demand_stats::completed_demand_count(&counts, account),
                expected_count,
                "demandStats lookup {account}"
            );
        }
    }

    #[test]
    fn golden_pet_filters() {
        let root = expected();
        let pf = &root["petFilters"];
        let pets: Vec<OwnedPet> =
            serde_json::from_value(pf["pets"].clone()).expect("解析 OwnedPet 列表");

        for row in pf["gradeRows"].as_array().expect("gradeRows 数组") {
            let index = row["petIndex"].as_u64().expect("petIndex") as usize;
            let pet = &pets[index];
            let mode: TargetMode = serde_json::from_value(row["mode"].clone()).expect("TargetMode");
            assert_json(
                "petFilters.classifyGrade",
                serde_json::to_value(classify_grade(pet, mode)).unwrap(),
                &row["classifyGrade"],
            );
            assert_json(
                "petFilters.classifyMother",
                serde_json::to_value(classify_mother(pet, mode)).unwrap(),
                &row["classifyMother"],
            );
            assert_json(
                "petFilters.singleMedals",
                serde_json::to_value(single_medals_of_pet(pet)).unwrap(),
                &row["singleMedals"],
            );
        }

        for row in pf["matchRows"].as_array().expect("matchRows 数组") {
            let index = row["petIndex"].as_u64().expect("petIndex") as usize;
            let pet = &pets[index];
            let mode: TargetMode = serde_json::from_value(row["mode"].clone()).expect("TargetMode");
            let grade = parse_target_grade(row["grade"].as_str().expect("grade 字符串"))
                .expect("可解析的 TargetGrade");
            let actual = matches_target_grade(pet, grade, mode);
            assert_json(
                "petFilters.matchesTargetGrade",
                serde_json::to_value(actual).unwrap(),
                &row["matches"],
            );
        }

        for row in pf["labelRows"].as_array().expect("labelRows 数组") {
            let grade = parse_target_grade(row["grade"].as_str().expect("grade 字符串"))
                .expect("可解析的 TargetGrade");
            let mode: TargetMode = serde_json::from_value(row["mode"].clone()).expect("TargetMode");
            let actual = grade_label(grade, mode);
            assert_json(
                "petFilters.gradeLabel",
                serde_json::to_value(actual).unwrap(),
                &row["label"],
            );
        }

        for row in pf["voiceRows"].as_array().expect("voiceRows 数组") {
            let voice_db = row["voiceDb"].as_f64().expect("voiceDb 数字");
            let option = row["option"].as_str().expect("option 字符串");
            let actual = matches_voice_option(voice_db, option);
            assert_json(
                "petFilters.matchesVoiceOption",
                serde_json::to_value(actual).unwrap(),
                &row["matches"],
            );
        }

        for row in pf["medalCounts"].as_array().expect("medalCounts 数组") {
            let mode: TargetMode = serde_json::from_value(row["mode"].clone()).expect("TargetMode");
            let gender: Option<PetGender> = if row["gender"].is_null() {
                None
            } else {
                Some(serde_json::from_value(row["gender"].clone()).expect("PetGender"))
            };
            let actual = count_target_medals(&pets, mode, gender);
            assert_json(
                "petFilters.countTargetMedals",
                serde_json::to_value(actual).unwrap(),
                &row["counts"],
            );
        }

        for row in pf["heightRows"].as_array().expect("heightRows 数组") {
            let size: Option<HeightSize> =
                serde_json::from_value(row["size"].clone()).expect("HeightSize");
            let percent: Option<f64> = if row["percent"].is_null() {
                None
            } else {
                row["percent"].as_f64()
            };
            let actual = height_meters_of(size.as_ref(), percent);
            assert_json(
                "petFilters.heightMetersOf",
                serde_json::to_value(actual).unwrap(),
                &row["result"],
            );
        }

        for row in pf["weightRows"].as_array().expect("weightRows 数组") {
            let size: Option<WeightSize> =
                serde_json::from_value(row["size"].clone()).expect("WeightSize");
            let percent: Option<f64> = if row["percent"].is_null() {
                None
            } else {
                row["percent"].as_f64()
            };
            let actual = weight_kg_of(size.as_ref(), percent);
            assert_json(
                "petFilters.weightKgOf",
                serde_json::to_value(actual).unwrap(),
                &row["result"],
            );
        }

        for row in pf["rangeRows"].as_array().expect("rangeRows 数组") {
            let percent: Option<f64> = if row["percent"].is_null() {
                None
            } else {
                row["percent"].as_f64()
            };
            let range: HeightRange =
                serde_json::from_value(row["range"].clone()).expect("HeightRange");
            let actual = matches_height_range(percent, range);
            assert_json(
                "petFilters.matchesHeightRange",
                serde_json::to_value(actual).unwrap(),
                &row["matches"],
            );
        }
    }

    #[test]
    fn golden_coverage_targets() {
        let root = expected();
        let ct = &root["coverageTargets"];
        let targets: Vec<TargetNature> =
            serde_json::from_value(ct["targetNatures"].clone()).expect("TargetNature");

        assert_json(
            "coverageTargets.groupRecommendedNatures",
            serde_json::to_value(group_recommended_natures(&targets)).unwrap(),
            &ct["groupRecommended"],
        );
        let default_filter: CoverageFilter =
            serde_json::from_value(ct["defaultFilter"].clone()).expect("CoverageFilter");
        assert_json(
            "coverageTargets.defaultFilter.deserialize",
            serde_json::to_value(&default_filter).unwrap(),
            &ct["defaultFilter"],
        );
        assert_json(
            "coverageTargets.buildDefaultFilter",
            serde_json::to_value(build_default_filter(&targets)).unwrap(),
            &ct["defaultFilter"],
        );

        for (key, mode) in [
            ("eight", CoverageNatureMode::Eight),
            ("recommended", CoverageNatureMode::Recommended),
            ("custom", CoverageNatureMode::Custom),
            ("six", CoverageNatureMode::Six),
            ("face", CoverageNatureMode::Face),
        ] {
            assert_json(
                &format!("coverageTargets.coverageNatureGroups.{key}"),
                serde_json::to_value(coverage_nature_groups(mode)).unwrap(),
                &ct["natureGroups"][key],
            );
        }

        let cases = ct["cases"].as_array().expect("cases 数组");
        let results = ct["results"].as_array().expect("results 数组");
        assert_eq!(cases.len(), results.len());
        for (case, result) in cases.iter().zip(results.iter()) {
            let filter: CoverageFilter =
                serde_json::from_value(case["filter"].clone()).expect("CoverageFilter");
            let pool: Vec<NaturePoolEntry> =
                serde_json::from_value(case["pool"].clone()).expect("NaturePoolEntry");
            let mode: TargetMode =
                serde_json::from_value(case["mode"].clone()).expect("TargetMode");
            let actual = build_coverage_slots(&filter, &pool, mode);
            let name = result["name"].as_str().expect("case name");
            assert_json(
                &format!("coverageTargets.slots.{name}"),
                serde_json::to_value(actual).unwrap(),
                &result["result"],
            );
        }
    }

    #[test]
    fn golden_recommended_natures() {
        let root = expected();
        let rn = &root["recommendedNatures"];
        let species: Vec<Species> = serde_json::from_value(rn["species"].clone()).expect("Species");
        let stats: Vec<PetStats> =
            serde_json::from_value(rn["fallbackStats"].clone()).expect("PetStats");

        let expected_fallbacks = rn["fallbackResults"]
            .as_array()
            .expect("fallbackResults 数组");
        assert_eq!(stats.len(), expected_fallbacks.len());
        for (index, expected_nature) in expected_fallbacks.iter().enumerate() {
            let actual = fallback_nature(&stats[index]);
            assert_json(
                &format!("recommendedNatures.fallback[{index}]"),
                serde_json::to_value(actual).unwrap(),
                expected_nature,
            );
        }

        for row in rn["defaultResults"]
            .as_array()
            .expect("defaultResults 数组")
        {
            let egg_game_id = row["eggGameId"].as_u64().expect("eggGameId") as u32;
            let actual = default_egg_natures(&species, egg_game_id);
            assert_json(
                &format!("recommendedNatures.default[{egg_game_id}]"),
                serde_json::to_value(actual).unwrap(),
                &row["natures"],
            );
        }
    }

    #[test]
    fn golden_stud_coverage() {
        let root = expected();
        let sc = &root["studCoverage"];
        let species: Vec<Species> = serde_json::from_value(sc["species"].clone()).expect("Species");
        let pets: Vec<OwnedPet> = serde_json::from_value(sc["pets"].clone()).expect("OwnedPet");
        let slots: Vec<CoverageSlot> =
            serde_json::from_value(sc["slots"].clone()).expect("CoverageSlot");
        let single_slots: Vec<CoverageSlot> =
            serde_json::from_value(sc["singleSlots"].clone()).expect("singleSlots");
        let names: HashMap<u32, String> =
            serde_json::from_value(sc["eggGroupNames"].clone()).expect("eggGroupNames");

        let actual = compute_stud_coverage(&slots, &species, &pets, &names, TargetMode::Medal);
        assert_json(
            "studCoverage.compute",
            serde_json::to_value(actual).unwrap(),
            &sc["result"],
        );

        let actual_single =
            compute_stud_coverage(&single_slots, &species, &pets, &names, TargetMode::Single);
        assert_json(
            "studCoverage.compute.single",
            serde_json::to_value(actual_single).unwrap(),
            &sc["singleResult"],
        );

        let actual_accounts =
            compute_stud_coverage_by_account(&slots, &species, &pets, &names, TargetMode::Medal);
        assert_json(
            "studCoverage.computeByAccount",
            serde_json::to_value(actual_accounts).unwrap(),
            &sc["byAccount"],
        );
    }

    #[test]
    fn golden_stud_transfer() {
        let root = expected();
        let st = &root["studTransfer"];
        let species: Vec<Species> = serde_json::from_value(st["species"].clone()).expect("Species");
        let cases = st["cases"].as_object().expect("cases 对象");
        for (name, case) in cases {
            let pets: Vec<OwnedPet> =
                serde_json::from_value(case["pets"].clone()).expect("OwnedPet");
            let cells: Vec<TransferCell> =
                serde_json::from_value(case["cells"].clone()).expect("TransferCell");
            let grade: TargetGrade =
                serde_json::from_value(case["grade"].clone()).expect("TargetGrade");
            let actual = transfer_pairs_for_cells(&pets, &cells, grade, &species);
            assert_json(
                &format!("studTransfer.{name}"),
                serde_json::to_value(actual).unwrap(),
                &st["expected"][name],
            );
        }
    }

    #[test]
    fn golden_collection_plan() {
        let root = expected();
        let cp = &root["collectionPlan"];
        let groups: Vec<CollectionPlanMotherGroup> =
            serde_json::from_value(cp["groups"].clone()).expect("CollectionPlanMotherGroup");
        let members: Vec<CollectionPlanMember> =
            serde_json::from_value(cp["members"].clone()).expect("CollectionPlanMember");
        let natures_by_egg: HashMap<u32, Vec<String>> =
            serde_json::from_value(cp["naturesByEgg"].clone()).expect("naturesByEgg");

        for case in cp["cases"].as_array().expect("cases 数组") {
            let name = case["name"].as_str().expect("case name");
            let plan_keys: Vec<String> =
                serde_json::from_value(case["planKeys"].clone()).expect("planKeys");
            let demands: Vec<CollectionPlanDemand> =
                serde_json::from_value(case["demands"].clone()).expect("demands");
            let trades: Vec<CollectionPlanTrade> =
                serde_json::from_value(case["trades"].clone()).expect("trades");
            let viewer_account_id = case["viewerAccountId"].as_str().expect("viewerAccountId");
            let actual = build_collection_plan_cards(&BuildCollectionPlanCardsInput {
                plan_keys: &plan_keys,
                mother_groups: &groups,
                natures_by_egg: &natures_by_egg,
                demands: &demands,
                trades: &trades,
                members: &members,
                viewer_account_id,
            });
            assert_json(
                &format!("collectionPlan.{name}"),
                serde_json::to_value(actual).unwrap(),
                &cp["expected"][name],
            );
        }
    }

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct PendingCaseInput {
        stud_game_ids: Vec<Option<u32>>,
        #[serde(default)]
        stud_voice_dbs: Vec<Option<f64>>,
        #[serde(default)]
        stud_natures: Vec<Option<String>>,
        #[serde(default)]
        target_voice_db: Option<f64>,
        #[serde(default)]
        target_body: String,
        current_account: String,
        current_pets: Vec<OwnedPet>,
        all_pets: Vec<OwnedPet>,
    }

    #[test]
    fn golden_pending_mothers() {
        let root = expected();
        let pm = &root["pendingMothers"];
        let species: Vec<Species> =
            serde_json::from_value(pm["species"].clone()).expect("pendingMothers.species");
        for case in pm["cases"].as_array().expect("pendingMothers cases") {
            let name = case["name"].as_str().expect("name");
            let input: PendingCaseInput =
                serde_json::from_value(case["input"].clone()).expect("PendingCaseInput");
            let result = pending_mothers_for_studs(&PendingMotherInput {
                stud_game_ids: &input.stud_game_ids,
                stud_voice_dbs: &input.stud_voice_dbs,
                stud_natures: &input.stud_natures,
                target_voice_db: input.target_voice_db,
                target_body: &input.target_body,
                current_account: &input.current_account,
                current_pets: &input.current_pets,
                all_pets: &input.all_pets,
                species: &species,
            });
            assert_json(
                &format!("pendingMothers.{name}"),
                serde_json::to_value(result).unwrap(),
                &case["result"],
            );
        }
    }

    #[test]
    fn golden_production_lines() {
        let root = expected();
        let pl = &root["productionLines"];
        let species: Vec<Species> =
            serde_json::from_value(pl["species"].clone()).expect("productionLines.species");
        let snapshots: Vec<AccountSnapshot> =
            serde_json::from_value(pl["snapshots"].clone()).expect("productionLines.snapshots");
        for case in pl["cases"].as_array().expect("productionLines cases") {
            let name = case["name"].as_str().expect("name");
            let mode: TargetMode =
                serde_json::from_value(case["mode"].clone()).expect("TargetMode");
            let result = build_production_lines(&BuildProductionLinesInput {
                snapshots: &snapshots,
                species: &species,
                mode,
            });
            assert_json(
                &format!("productionLines.{name}"),
                serde_json::to_value(result).unwrap(),
                &case["result"],
            );
        }
    }

    #[test]
    fn golden_demand_placement() {
        let root = expected();
        let dp = &root["demandPlacement"];
        let species: Vec<Species> =
            serde_json::from_value(dp["species"].clone()).expect("demandPlacement.species");
        for case in dp["cases"].as_array().expect("demandPlacement cases") {
            let name = case["name"].as_str().expect("name");
            let input = &case["input"];
            let demands: Vec<DemandPlacementDemand> =
                serde_json::from_value(input["demands"].clone()).expect("demands");
            let snapshots: Vec<AccountSnapshot> =
                serde_json::from_value(input["snapshots"].clone()).expect("snapshots");
            let nest_count = input["nestCount"].as_i64();
            let result = build_demand_placements(&DemandPlacementInput {
                demands: &demands,
                snapshots: &snapshots,
                species: &species,
                nest_count,
                nature_overrides: None,
            });
            assert_json(
                &format!("demandPlacement.{name}"),
                serde_json::to_value(result).unwrap(),
                &case["result"],
            );
        }
        for case in dp["studCases"].as_array().expect("studCases") {
            let name = case["name"].as_str().expect("name");
            let demand: DemandPlacementDemand =
                serde_json::from_value(case["demand"].clone()).expect("stud demand");
            let snapshots: Vec<AccountSnapshot> =
                serde_json::from_value(case["snapshots"].clone()).expect("stud snapshots");
            let alongside: Vec<DemandPlacementDemand> =
                serde_json::from_value(case["alongside"].clone()).expect("alongside");
            let options: Vec<StudPlacementOption> =
                stud_placement_options(&snapshots, &demand, &species, &alongside);
            let projected: Vec<Value> = options
                .iter()
                .map(|option| {
                    json!({
                        "eggGameId": option.egg_game_id,
                        "name": option.name,
                        "groupIds": option.group_ids,
                        "chance": option.chance,
                        "natureChance": option.nature_chance,
                        "greenNest": option.green_nest,
                        "motherName": option.mother_pet.pet.name,
                        "fatherName": option.male_pet.pet.name,
                    })
                })
                .collect();
            assert_json(
                &format!("demandPlacement.studOptions.{name}"),
                serde_json::to_value(projected).unwrap(),
                &case["result"],
            );
        }
    }

    fn snapshot_account_key(snapshot: &AccountSnapshot) -> String {
        snapshot
            .account_key
            .clone()
            .unwrap_or_else(|| format!("uid:{}", snapshot.game_id))
    }

    fn projected_pair(pair: &DemandPairOption) -> Value {
        json!({
            "motherName": pair.mother_pet.pet.name,
            "motherGameId": pair.mother_pet.pet.game_id,
            "maleName": pair.male_pet.pet.name,
            "maleGameId": pair.male_pet.pet.game_id,
            "accountKey": snapshot_account_key(&pair.mother_pet.snapshot),
            "natureChance": pair.nature_chance,
            "greenNest": pair.green_nest,
        })
    }

    fn projected_stud_option(option: &StudHatchOption) -> Value {
        let pair = &option.pair;
        json!({
            "eggGameId": option.egg_game_id,
            "name": option.name,
            "groupIds": option.group_ids,
            "chance": option.chance,
            "natureChance": pair.nature_chance,
            "greenNest": pair.green_nest,
            "motherName": pair.mother_pet.pet.name,
            "motherGameId": pair.mother_pet.pet.game_id,
            "maleName": pair.male_pet.pet.name,
            "maleGameId": pair.male_pet.pet.game_id,
            "accountKey": snapshot_account_key(&pair.mother_pet.snapshot),
        })
    }

    fn supply_kind_value(kind: &SupplyKind) -> Value {
        match kind {
            SupplyKind::Breedable => Value::String("breedable".to_string()),
            SupplyKind::None => Value::String("none".to_string()),
        }
    }

    fn projected_stud_supply(supply: &StudDemandSupply) -> Value {
        let inner = &supply.supply;
        json!({
            "kind": supply_kind_value(&inner.kind),
            "eggGameId": supply.egg_game_id,
            "accountKey": inner.account_key,
            "motherGameId": inner.mother_game_id,
            "maleGameId": inner.male_game_id,
            "motherName": inner.mother_pet.as_ref().map(|matched| matched.pet.name.clone()),
            "maleName": inner.male_pet.as_ref().map(|matched| matched.pet.name.clone()),
        })
    }

    #[test]
    fn golden_demand_criteria() {
        let root = expected();
        let dc = &root["demandCriteria"];
        let species: Vec<Species> = serde_json::from_value(dc["species"].clone()).expect("Species");
        let snapshots: Vec<AccountSnapshot> =
            serde_json::from_value(dc["snapshots"].clone()).expect("AccountSnapshot");

        for case in dc["pairCases"].as_array().expect("pairCases 数组") {
            let name = case["name"].as_str().expect("case name");
            let criteria: DemandCriteria =
                serde_json::from_value(case["criteria"].clone()).expect("DemandCriteria");
            let limit = case["limit"].as_u64().expect("limit") as usize;
            let green_nest = case["greenNest"].as_bool().expect("greenNest");
            let preferred: Option<Vec<String>> =
                serde_json::from_value(case["preferred"].clone()).expect("preferred");
            let options = pair_options_for_egg(
                &snapshots,
                &criteria,
                &species,
                limit,
                green_nest,
                preferred.as_deref(),
            );
            let actual: Vec<Value> = options.iter().map(projected_pair).collect();
            assert_json(
                &format!("demandCriteria.pairOptions.{name}"),
                serde_json::to_value(actual).unwrap(),
                &case["result"],
            );
        }

        for case in dc["matchCases"].as_array().expect("matchCases 数组") {
            let name = case["name"].as_str().expect("case name");
            let criteria: DemandCriteria =
                serde_json::from_value(dc["criteria"][name].clone()).expect("DemandCriteria");
            let found = find_matching_pet(&snapshots, &criteria, &species);
            let actual_match = match found {
                Some(matched) => json!({
                    "accountKey": snapshot_account_key(&matched.snapshot),
                    "petName": matched.pet.name,
                }),
                None => Value::Null,
            };
            assert_json(
                &format!("demandCriteria.findMatchingPet.{name}"),
                actual_match,
                &case["result"],
            );
            let stock = has_stock_for_demand(&snapshots, &criteria, &species);
            assert_json(
                &format!("demandCriteria.hasStockForDemand.{name}"),
                Value::Bool(stock),
                &case["hasStock"],
            );
        }

        for case in dc["studCases"].as_array().expect("studCases 数组") {
            let name = case["name"].as_str().expect("case name");
            let demand: StudDemand =
                serde_json::from_value(case["demand"].clone()).expect("StudDemand");
            let options = stud_hatch_options(&snapshots, &demand, &species);
            let actual_options: Vec<Value> = options.iter().map(projected_stud_option).collect();
            assert_json(
                &format!("demandCriteria.studHatchOptions.{name}"),
                serde_json::to_value(actual_options).unwrap(),
                &case["options"],
            );
            let supply = find_stud_breedable_supply(&snapshots, &demand, &species);
            assert_json(
                &format!("demandCriteria.findStudBreedableSupply.{name}"),
                projected_stud_supply(&supply),
                &case["supply"],
            );
            let stock = has_stock_for_stud_demand(&snapshots, &demand, &species);
            assert_json(
                &format!("demandCriteria.hasStockForStudDemand.{name}"),
                Value::Bool(stock),
                &case["hasStock"],
            );
        }

        let fresh = &dc["fresh"];
        let now_ms = fresh["now"].as_i64().expect("now 数字");
        let fresh_days = fresh["freshDays"].as_i64().expect("freshDays 数字");
        for case in fresh["cases"].as_array().expect("fresh cases 数组") {
            let name = case["name"].as_str().expect("case name");
            let member: FreshnessMemberLike =
                serde_json::from_value(case["member"].clone()).expect("FreshnessMemberLike");
            let actual = member_freshness(&member, now_ms, fresh_days);
            assert_json(
                &format!("demandCriteria.memberFreshness.{name}"),
                serde_json::to_value(actual).unwrap(),
                &case["result"],
            );
        }
        let group_members: Vec<GroupFreshnessMember> =
            serde_json::from_value(fresh["group"]["members"].clone())
                .expect("GroupFreshnessMember 列表");
        let actual_group = group_freshness(&group_members, now_ms, fresh_days);
        assert_json(
            "demandCriteria.groupFreshness",
            serde_json::to_value(actual_group).unwrap(),
            &fresh["group"]["result"],
        );
    }

    #[test]
    fn golden_collection_binding() {
        let exp = expected();
        let cb = &exp["collectionBinding"];
        for case in cb["cases"].as_array().expect("binding cases") {
            let selected = case["selected"].as_bool().unwrap();
            let published = case["published"].as_bool().unwrap();
            let actual = serde_json::to_value(binding_state_of(selected, published)).unwrap();
            assert_json(
                &format!("collectionBinding.state.{selected}.{published}"),
                actual,
                &case["result"],
            );
        }
        for (index, case) in cb["unbind"]
            .as_array()
            .expect("unbind cases")
            .iter()
            .enumerate()
        {
            let names: Vec<String> = serde_json::from_value(case["names"].clone()).unwrap();
            assert_json(
                &format!("collectionBinding.unbind.{index}"),
                Value::String(unbind_confirm_text(&names)),
                &case["result"],
            );
        }
    }

    #[test]
    fn golden_coverage_detail() {
        let exp = expected();
        let cd = &exp["coverageDetail"];
        let species: Vec<Species> = serde_json::from_value(cd["species"].clone()).unwrap();
        for case in cd["cases"].as_array().expect("coverage detail cases") {
            let name = case["name"].as_str().unwrap();
            // TS 的 `matched?: OwnedPet[]` 缺省时在 JSON 里省略；Rust 用 `matched: []` 表示同一语义。
            let mut cells_value = case["cells"].clone();
            for cell in cells_value.as_array_mut().unwrap() {
                if cell.get("matched").is_none() {
                    cell["matched"] = json!([]);
                }
            }
            let cells: Vec<CoverageCell> = serde_json::from_value(cells_value).unwrap();
            let owned: Vec<OwnedPet> = serde_json::from_value(case["owned"].clone()).unwrap();
            let mode: TargetMode = serde_json::from_value(case["mode"].clone()).unwrap();
            let actual = describe_coverage_cells(&CoverageDetailInput {
                cells: &cells,
                species: &species,
                owned: &owned,
                mode,
            });
            assert_json(
                &format!("coverageDetail.{name}"),
                serde_json::to_value(actual).unwrap(),
                &case["result"],
            );
        }
    }

    #[test]
    fn golden_mother_sharing() {
        let exp = expected();
        let ms = &exp["motherSharing"];
        let species: Vec<Species> = serde_json::from_value(ms["species"].clone()).unwrap();
        let catalog_version = ms["catalogVersion"].as_str().unwrap();
        let criteria_id = ms["criteriaId"].as_str().unwrap();
        let members: Vec<MotherGroupMember> =
            serde_json::from_value(ms["members"].clone()).unwrap();
        let rows = build_mother_coverage(&BuildMotherCoverageInput {
            species: &species,
            catalog_version,
            members: &members,
            criteria_id: Some(criteria_id),
        });
        assert_json(
            "motherSharing.rows",
            serde_json::to_value(&rows).unwrap(),
            &ms["rows"],
        );
        let comparable = vec!["A".to_string(), "C".to_string()];
        for (index, viewer) in ["A", "B"].iter().enumerate() {
            let views = select_mother_sharing_views(&rows, viewer, &comparable);
            assert_json(
                &format!("motherSharing.views.{viewer}"),
                serde_json::to_value(views).unwrap(),
                &ms["views"][index],
            );
        }
    }

    #[test]
    fn golden_stud_sharing() {
        let exp = expected();
        let ss = &exp["studSharing"];
        let target: StudTargetConfig = serde_json::from_value(ss["target"].clone()).unwrap();
        let target_revision = ss["targetRevision"].as_i64().unwrap();
        let catalog_version = ss["catalogVersion"].as_str().unwrap();
        let members: Vec<StudGroupMember> = serde_json::from_value(ss["members"].clone()).unwrap();
        let rows = build_stud_coverage(&BuildStudCoverageInput {
            target: &target,
            target_revision,
            catalog_version,
            members: &members,
        });
        assert_json(
            "studSharing.rows",
            serde_json::to_value(&rows).unwrap(),
            &ss["rows"],
        );
        let comparable = vec!["A".to_string(), "C".to_string()];
        for (index, viewer) in ["A", "B"].iter().enumerate() {
            let views = select_stud_sharing_views(&rows, viewer, &comparable);
            assert_json(
                &format!("studSharing.views.{viewer}"),
                serde_json::to_value(views).unwrap(),
                &ss["views"][index],
            );
        }
        let grouped = group_rows_by_group_id(&rows);
        assert_json(
            "studSharing.grouped",
            serde_json::to_value(grouped).unwrap(),
            &ss["grouped"],
        );
    }

    #[test]
    fn golden_suggestions() {
        let exp = expected();
        let sug = &exp["suggestions"];
        for case in sug["recommendations"]
            .as_array()
            .expect("recommendation cases")
        {
            let name = case["name"].as_str().unwrap();
            // 输入在生成器中已求值；这里重新构造同一对 wish 以验证合并语义。
            if name == "single" {
                let input: Vec<SwapWish> = {
                    let mut wish = base_wish(3301, "白发懒人", "073", vec![2], vec!["巨灵组"]);
                    wish.nature_name = "沉默".to_string();
                    vec![wish]
                };
                assert_json(
                    &format!("suggestions.recommendations.{name}"),
                    serde_json::to_value(compute_stud_recommendations(&input)).unwrap(),
                    &case["result"],
                );
            } else {
                let first = base_wish(3301, "白发懒人", "073", vec![2], vec!["巨灵组"]);
                let mut second = base_wish(
                    3301,
                    "白发懒人",
                    "073",
                    vec![2, 9],
                    vec!["巨灵组", "拟人组"],
                );
                second.score = 2;
                let actual = compute_stud_recommendations(&[first, second]);
                assert_json(
                    &format!("suggestions.recommendations.{name}"),
                    serde_json::to_value(actual).unwrap(),
                    &case["result"],
                );
            }
        }
        for case in sug["notes"].as_array().expect("note cases") {
            let name = case["name"].as_str().unwrap();
            let has_data = case["hasData"].as_bool().unwrap();
            let stud = StudProgress {
                group_count: case["stud"]["groupCount"].as_i64().unwrap(),
                passed_groups: case["stud"]["passedGroups"].as_i64().unwrap(),
            };
            assert_json(
                &format!("suggestions.empty.{name}"),
                Value::String(empty_recommendations_note(&stud).to_string()),
                &case["empty"],
            );
            assert_json(
                &format!("suggestions.studEmpty.{name}"),
                Value::String(stud_empty_note(has_data, &stud).to_string()),
                &case["studEmpty"],
            );
        }
        for (index, case) in sug["uncatalogued"].as_array().unwrap().iter().enumerate() {
            let owned: Vec<u32> = serde_json::from_value(case["owned"].clone()).unwrap();
            let known: Vec<u32> = serde_json::from_value(case["known"].clone()).unwrap();
            let known_set: std::collections::HashSet<u32> = known.into_iter().collect();
            assert_json(
                &format!("suggestions.uncatalogued.{index}"),
                json!(find_uncatalogued_count(&owned, &known_set)),
                &case["result"],
            );
        }
    }

    fn base_wish(
        game_id: u32,
        name: &str,
        number: &str,
        fill_groups: Vec<u32>,
        group_labels: Vec<&str>,
    ) -> SwapWish {
        SwapWish {
            fill_groups: fill_groups.clone(),
            group_labels: group_labels.into_iter().map(str::to_string).collect(),
            nature_name: "固执".to_string(),
            grade: parse_target_grade("大婉").unwrap(),
            score: fill_groups.len(),
            suggested: roco_domain::swap_plan::SwapOption {
                game_id,
                name: name.to_string(),
                display_name: name.to_string(),
                number: number.to_string(),
                owned: false,
            },
            option_count: 5,
            unowned_option_count: 5,
            unlocked_cells: 0,
            unlocked_cell_keys: Vec::new(),
        }
    }

    #[test]
    fn golden_egg_inventory() {
        let exp = expected();
        let ei = &exp["eggInventory"];
        let snapshot: InventorySnapshot = serde_json::from_value(ei["snapshot"].clone()).unwrap();
        let account_id = ei["accountId"].as_str().unwrap();
        let result = inventory_from_snapshot(&snapshot, account_id);
        assert_json(
            "eggInventory.result",
            serde_json::to_value(result).unwrap(),
            &ei["result"],
        );
        for (index, case) in ei["kinds"].as_array().unwrap().iter().enumerate() {
            let egg: BackupEgg = serde_json::from_value(case["egg"].clone()).unwrap();
            assert_json(
                &format!("eggInventory.kinds.{index}"),
                serde_json::to_value(captured_egg_kind(&egg)).unwrap(),
                &case["kind"],
            );
        }
        for case in ei["specialCategories"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let egg: BackupEgg = serde_json::from_value(case["egg"].clone()).unwrap();
            assert_json(
                &format!("eggInventory.specialCategory.{name}"),
                serde_json::to_value(captured_egg_special_category(&egg)).unwrap(),
                &case["result"],
            );
        }
    }
    #[test]
    fn golden_shiny_collection() {
        use roco_domain::mother_criteria::MotherCriteria;
        use roco_domain::pet_filters::PetGrade;
        use roco_domain::shiny_collection::{
            all_shiny_natures, analyze_shiny_mother_lineages, build_shiny_fallback_plans,
            build_shiny_plans, build_shiny_stud_plans, build_shiny_targets,
            compute_shiny_collection_progress, evaluate_shiny_pair, main_nature_chance,
            meets_shiny_target, next_shiny_generation, quality_score, shiny_group_rate,
            shiny_males_by_egg_group, shiny_nature_type_of, shiny_plan_visible,
            shiny_plans_for_focus, PetShape, ShinyCollectionProgressInput, ShinyPairGroup,
            ShinyPanelFocus, ShinyPlanVisibility, ShinyTargetScope, SHINY_EIGHT_NATURES,
            SHINY_FACES, SHINY_GROUPS, SHINY_NATURE_TYPES,
        };
        use roco_domain::stud_coverage::CoverageSlot;
        use std::collections::{HashMap, HashSet};

        let root = expected();
        let g = &root["shinyCollection"];

        assert_json(
            "shiny.allNatures",
            json!(all_shiny_natures()),
            &g["allNatures"],
        );
        assert_json(
            "shiny.eightNatures",
            serde_json::to_value(SHINY_EIGHT_NATURES).unwrap(),
            &g["eightNatures"],
        );
        let faces_json: Vec<Value> = SHINY_FACES
            .iter()
            .map(|f| json!({ "key": f.key, "label": f.label, "natures": f.natures }))
            .collect();
        assert_json("shiny.faces", Value::Array(faces_json), &g["faces"]);
        let types_json: Vec<Value> = SHINY_NATURE_TYPES.iter().map(|t| json!({ "key": t.key, "label": t.label, "preferred": t.preferred, "natures": t.natures })).collect();
        assert_json(
            "shiny.natureTypes",
            Value::Array(types_json),
            &g["natureTypes"],
        );
        for item in g["typeOf"].as_array().expect("typeOf") {
            let nature = item["nature"].as_str().unwrap();
            assert_json(
                &format!("shiny.typeOf.{nature}"),
                match shiny_nature_type_of(nature) {
                    Some(t) => {
                        json!({ "key": t.key, "label": t.label, "preferred": t.preferred, "natures": t.natures })
                    }
                    None => Value::Null,
                },
                &item["type"],
            );
        }
        for item in g["groupRates"].as_array().expect("groupRates") {
            let key = item["key"].as_str().unwrap();
            let group = match key {
                "double" => ShinyPairGroup::Double,
                "single" => ShinyPairGroup::Single,
                _ => ShinyPairGroup::Form,
            };
            assert_json(
                &format!("shiny.groupRates.{key}"),
                json!({ "key": key, "rate": shiny_group_rate(group) }),
                item,
            );
        }
        let _ = SHINY_GROUPS;
        for item in g["natureChance"].as_array().expect("natureChance") {
            let hit = main_nature_chance(
                item["mother"].as_str().unwrap(),
                item["stud"].as_str().unwrap(),
                item["main"].as_str().unwrap(),
            );
            assert_json(
                &format!("shiny.natureChance.{}", item["main"]),
                json!({ "hit": hit }),
                &json!({ "hit": item["hit"] }),
            );
        }

        let species: Vec<Species> =
            serde_json::from_value(g["species"].clone()).expect("shiny.species");
        let owned: Vec<OwnedPet> = serde_json::from_value(g["owned"].clone()).expect("shiny.owned");
        let natures: Vec<String> =
            serde_json::from_value(g["natures"].clone()).expect("shiny.natures");

        let targets = build_shiny_targets(&species, &owned, |_| natures.clone());
        assert_json(
            "shiny.targets",
            serde_json::to_value(&targets).unwrap(),
            &g["targets"],
        );

        let scores: Vec<Value> = owned
            .iter()
            .map(|pet| json!({ "captureId": pet.capture_id, "score": quality_score(pet) }))
            .collect();
        assert_json(
            "shiny.qualityScores",
            Value::Array(scores),
            &g["qualityScores"],
        );

        for (index, row) in g["evalRows"]
            .as_array()
            .expect("evalRows")
            .iter()
            .enumerate()
        {
            let voice_a = row["voiceA"].as_f64().unwrap();
            let weight_a = row["weightA"].as_f64();
            let voice_b = row["voiceB"].as_f64().unwrap();
            let weight_b = row["weightB"].as_f64();
            let a: OwnedPet = serde_json::from_value(
                json!({ "voiceDb": voice_a, "weightPercent": row["weightA"] }),
            )
            .unwrap();
            let b: OwnedPet = serde_json::from_value(
                json!({ "voiceDb": voice_b, "weightPercent": row["weightB"] }),
            )
            .unwrap();
            let next = next_shiny_generation(
                &PetShape {
                    voice_db: voice_a,
                    weight_percent: weight_a,
                },
                &PetShape {
                    voice_db: voice_b,
                    weight_percent: weight_b,
                },
            );
            assert_json(
                &format!("shiny.evalRows[{index}].next"),
                serde_json::to_value(&next).unwrap(),
                &row["next"],
            );
            let scope: Option<ShinyTargetScope> =
                serde_json::from_value(row["scope"].clone()).expect("scope");
            let result = evaluate_shiny_pair(&a, &b, scope.as_ref());
            assert_json(
                &format!("shiny.evalRows[{index}].result"),
                serde_json::to_value(&result).unwrap(),
                &row["result"],
            );
        }

        for (index, row) in g["meets"].as_array().expect("meets").iter().enumerate() {
            let shape = PetShape {
                voice_db: row["voice"].as_f64().unwrap(),
                weight_percent: row["weight"].as_f64(),
            };
            let mode: TargetMode = serde_json::from_value(row["mode"].clone()).unwrap();
            let grade: TargetGrade = serde_json::from_value(row["grade"].clone()).unwrap();
            let hit = meets_shiny_target(&shape, mode, grade);
            assert_eq!(
                hit,
                row["hit"].as_bool().unwrap(),
                "shiny.meets[{index}] {row}"
            );
        }

        let plans_base = build_shiny_plans(&species, &owned, |_| natures.clone(), None);
        assert_json(
            "shiny.plansBase",
            serde_json::to_value(&plans_base).unwrap(),
            &g["plansBase"],
        );

        let perfect_scope = ShinyTargetScope {
            mode: TargetMode::Perfect,
            grade: TargetGrade::Grade(PetGrade::DaWan),
        };
        let plans_perfect =
            build_shiny_plans(&species, &owned, |_| natures.clone(), Some(&perfect_scope));
        assert_json(
            "shiny.plansPerfect",
            serde_json::to_value(&plans_perfect).unwrap(),
            &g["plansPerfect"],
        );

        let fallback = build_shiny_fallback_plans(&species, &owned, |_| natures.clone());
        assert_json(
            "shiny.fallback",
            serde_json::to_value(&fallback).unwrap(),
            &g["fallback"],
        );

        for (key, focus) in [
            ("all", ShinyPanelFocus::All),
            ("studs", ShinyPanelFocus::Studs),
            ("mothers", ShinyPanelFocus::Mothers),
        ] {
            let result = shiny_plans_for_focus(&plans_base, focus);
            assert_json(
                &format!("shiny.focus.{key}"),
                serde_json::to_value(&result).unwrap(),
                &g["focus"][key],
            );
        }

        let all_plans: Vec<&roco_domain::shiny_collection::ShinyPlan> =
            plans_base.iter().chain(fallback.iter()).collect();
        let vis_plans = g["visibility"].as_array().expect("visibility");
        assert_eq!(all_plans.len(), vis_plans.len());
        for (plan, gv) in all_plans.iter().zip(vis_plans) {
            assert_eq!(plan.id, gv["planId"].as_str().unwrap());
            for row in gv["rows"].as_array().expect("rows") {
                let focus = match row["focus"].as_str().unwrap() {
                    "all" => ShinyPanelFocus::All,
                    "studs" => ShinyPanelFocus::Studs,
                    _ => ShinyPanelFocus::Mothers,
                };
                let qualified: Option<HashSet<String>> = match row["option"].as_str().unwrap() {
                    "noQualified" => None,
                    "qual-1" => Some(["1:1", "1:10"].iter().map(|s| s.to_string()).collect()),
                    _ => Some(["9:9"].iter().map(|s| s.to_string()).collect()),
                };
                let visible = shiny_plan_visible(
                    plan,
                    &ShinyPlanVisibility {
                        focus,
                        qualified_lineages: qualified,
                    },
                );
                assert_eq!(
                    visible,
                    row["visible"].as_bool().unwrap(),
                    "shiny.visibility {} {row}",
                    plan.id
                );
            }
        }

        let males = shiny_males_by_egg_group(&species, &owned);
        let males_json: Vec<Value> = males
            .iter()
            .map(|(group_id, pets)| json!({ "groupId": group_id, "pets": pets }))
            .collect();
        assert_json("shiny.males", Value::Array(males_json), &g["males"]);

        let slots: Vec<CoverageSlot> =
            serde_json::from_value(g["slots"].clone()).expect("shiny.slots");
        for case in g["studPlanCases"].as_array().expect("studPlanCases") {
            let name = case["name"].as_str().unwrap();
            let scope: ShinyTargetScope =
                serde_json::from_value(case["scope"].clone()).expect("stud scope");
            let result = build_shiny_stud_plans(&species, &owned, &scope, &slots);
            assert_json(
                &format!("shiny.studPlanCases.{name}"),
                serde_json::to_value(&result).unwrap(),
                &case["result"],
            );
        }

        let names: HashMap<u32, String> = [(2, "巨灵组"), (4, "海洋组"), (13, "妖精组")]
            .into_iter()
            .map(|(k, v)| (k, v.to_string()))
            .collect();
        let criteria = MotherCriteria {
            voices: vec![],
            bodies: vec![],
            grades: Some(vec![TargetGrade::Grade(PetGrade::DaWan)]),
            target_mode: Some(TargetMode::Perfect),
            recommended_natures: false,
        };
        for case in g["progressCases"].as_array().expect("progressCases") {
            let name = case["name"].as_str().unwrap();
            let case_owned: Vec<OwnedPet> =
                serde_json::from_value(case["owned"].clone()).expect("progress owned");
            let input = ShinyCollectionProgressInput {
                owned: &case_owned,
                species: &species,
                egg_group_names: &names,
                slots: &slots,
                mode: TargetMode::Perfect,
                mother_criteria: &criteria,
                mother_total: None,
                natures_of: |_: u32| natures.clone(),
            };
            let result = compute_shiny_collection_progress(&input);
            assert_json(
                &format!("shiny.progressCases.{name}"),
                serde_json::to_value(&result).unwrap(),
                &case["result"],
            );
        }

        let analyses = g["motherAnalyses"].as_array().expect("motherAnalyses");
        for (case, progress_case) in analyses.iter().zip(g["progressCases"].as_array().unwrap()) {
            let name = case["name"].as_str().unwrap();
            let case_owned: Vec<OwnedPet> =
                serde_json::from_value(progress_case["owned"].clone()).expect("analysis owned");
            let plain = analyze_shiny_mother_lineages::<fn(u32) -> Vec<String>>(
                &species,
                &case_owned,
                TargetMode::Perfect,
                None,
                None,
            );
            let mut plain_qualified: Vec<String> =
                plain.qualified_lineages.iter().cloned().collect();
            plain_qualified.sort();
            assert_json(
                &format!("shiny.motherAnalyses.{name}.plain"),
                json!({ "groups": plain.groups, "qualifiedLineages": plain_qualified }),
                &case["plain"],
            );
            let with_criteria = analyze_shiny_mother_lineages(
                &species,
                &case_owned,
                TargetMode::Perfect,
                Some(&criteria),
                Some(|_: u32| natures.clone()),
            );
            let mut crit_qualified: Vec<String> =
                with_criteria.qualified_lineages.iter().cloned().collect();
            crit_qualified.sort();
            assert_json(
                &format!("shiny.motherAnalyses.{name}.withCriteria"),
                json!({ "groups": with_criteria.groups, "qualifiedLineages": crit_qualified }),
                &case["withCriteria"],
            );
        }
    }

    #[test]
    fn golden_import_diff() {
        use roco_domain::import_diff::{analyze_import, compute_added_pets, ImportAnalysisInput};

        let root = expected();
        let g = &root["importDiff"];
        let species: Vec<roco_domain::species::Species> =
            serde_json::from_value(g["species"].clone()).expect("importDiff species");
        let egg_group_names: HashMap<u32, String> =
            serde_json::from_value(g["eggGroupNames"].clone()).expect("importDiff eggGroupNames");
        for case in g["cases"].as_array().expect("importDiff cases") {
            let name = case["name"].as_str().expect("case name");
            let previous: Vec<AccountSnapshot> =
                serde_json::from_value(case["previous"].clone()).expect("importDiff previous");
            let imported: Vec<AccountSnapshot> =
                serde_json::from_value(case["imported"].clone()).expect("importDiff imported");
            let mode: TargetMode =
                serde_json::from_value(case["mode"].clone()).expect("importDiff mode");

            // 1) petIdentity：抓包编号优先，缺失退回内容指纹。
            let identities: Vec<Value> = previous
                .iter()
                .chain(imported.iter())
                .flat_map(|snapshot| snapshot.pets.iter())
                .map(|pet| {
                    json!({
                        "name": pet.name,
                        "id": roco_domain::import_pet_identity(pet),
                    })
                })
                .collect();
            assert_json(
                &format!("importDiff.{name}.identities"),
                Value::Array(identities),
                &case["identities"],
            );

            // 2) computeAddedPets：按账号多重集合配对新增。
            let added = compute_added_pets(&previous, &imported);
            assert_json(
                &format!("importDiff.{name}.added"),
                serde_json::to_value(&added).expect("serialize added"),
                &case["added"],
            );

            // 3) analyzeImport：档位分桶、蛋组标签、同名账号展示后缀。
            let input = ImportAnalysisInput {
                previous: previous.clone(),
                imported: imported.clone(),
                species: species.clone(),
                egg_group_names: egg_group_names.clone(),
                mode,
            };
            let result = analyze_import(&input);
            assert_json(
                &format!("importDiff.{name}.result"),
                serde_json::to_value(&result).expect("serialize import analysis"),
                &case["result"],
            );
        }
    }

    #[test]
    fn golden_parse_backup_home_and_raw_fields() {
        use roco_domain::parse_backup::{parse_backup, parse_home_snapshot, sanitize_raw_fields};
        use roco_domain::species::Species;

        let root = expected();
        let section = &root["parseBackup"];
        assert!(
            !section.is_null(),
            "expected.json 缺少 parseBackup 节，请重新运行 gen.ts"
        );

        // 1) 图鉴成体体重/身高子集（真实目录值）。
        let species: Vec<Species> =
            serde_json::from_value(section["species"].clone()).expect("解析 Species 子集");
        assert_eq!(species.len(), 2);
        assert!(species[0].body_size.is_some());
        assert!(species[1].height_size.is_some());

        // 2) parseBackup：成功用例逐字段对齐，错误用例对齐中文文案。
        for case in section["cases"].as_array().expect("cases 数组") {
            let name = case["name"].as_str().expect("case name");
            let imported_at = case["importedAt"].as_str().expect("importedAt");
            match case.get("error") {
                Some(expected_error) => {
                    let error = parse_backup(&case["raw"], imported_at, &species)
                        .expect_err("应返回结构化错误");
                    assert_eq!(
                        Value::String(error),
                        *expected_error,
                        "golden 错误文案不一致 [parseBackup.{name}]"
                    );
                }
                None => {
                    let parsed = parse_backup(&case["raw"], imported_at, &species)
                        .unwrap_or_else(|err| panic!("[parseBackup.{name}] 意外失败: {err}"));
                    let actual_value =
                        serde_json::to_value(&parsed).expect("序列化 ParsedAccountSnapshot");
                    assert_json(
                        &format!("parseBackup.{name}"),
                        actual_value,
                        &case["result"],
                    );
                }
            }
        }

        // 3) parseHomeSnapshot：失败返回 null（JSON.stringify 的 undefined）。
        for row in section["homeRows"].as_array().expect("homeRows 数组") {
            let name = row["name"].as_str().expect("home row name");
            let actual = serde_json::to_value(parse_home_snapshot(row.get("input")))
                .expect("序列化家园结果");
            let expected = row.get("result").cloned().unwrap_or(Value::Null);
            assert_json(&format!("parseBackup.homeRows.{name}"), actual, &expected);
        }

        // 4) sanitizeRawFields：只留 bytes["14"] 的非空字符串。
        for row in section["sanitizeRows"]
            .as_array()
            .expect("sanitizeRows 数组")
        {
            let name = row["name"].as_str().expect("sanitize row name");
            let actual = serde_json::to_value(sanitize_raw_fields(row.get("input")))
                .expect("序列化 rawFields 结果");
            let expected = row.get("result").cloned().unwrap_or(Value::Null);
            assert_json(
                &format!("parseBackup.sanitizeRows.{name}"),
                actual,
                &expected,
            );
        }
    }
}
