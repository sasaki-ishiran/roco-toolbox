//! 小布助手 Rust 领域内核（绞杀者迁移第一批）。
//!
//! 对应原 TypeScript 实现的模块：
//! - [`geometry`] ← `src/domain/nestGeometry.ts`
//! - [`gender`] ← `src/domain/genderRatio.ts`
//! - [`species`] ← `src/domain/speciesName.ts`
//! - [`bonuses`] ← `src/domain/individualBonuses.ts`
//! - [`eggs`] ← `src/domain/eggs.ts`
//! - [`pet_filters`] ← `src/domain/petFilters.ts`（含 `shinyIdentity` 真异色口径）
//! - [`stud_priority`] ← `src/domain/studPriority.ts`
//! - [`stud_coverage`] ← `src/domain/studCoverage.ts`
//! - [`stud_targets`] ← `src/domain/studTargets.ts`
//! - [`stud_matrix`] ← `src/domain/studMatrix.ts`
//! - [`stud_candidates`] ← `src/domain/studCandidates.ts`
//! - [`nest_pet`] / [`gap_fill`] ← `src/domain/nestPlan.ts` 的 `NestPet`、`src/domain/gapFill.ts`
//! - [`recommended_natures`] ← `src/domain/recommendedNatures.ts` 的默认推荐口径
//! - [`demand_criteria`] ← `src/domain/demandCriteria.ts`
//! - [`egg_weight`] ← `src/domain/eggWeight.ts`
//! - [`demand_stats`] ← `src/domain/demandStats.ts`
//! - [`coverage_targets`] ← `src/domain/coverageTargets.ts`
//! - [`stud_transfer`] ← `src/domain/studTransfer.ts`
//! - [`collection_plan`] ← `src/domain/collectionPlan.ts`
//!
//! 本 crate 保持纯函数、无 I/O，行为与 TypeScript 口径逐项等价；
//! 构建、架构与增量迁移路线见 `rust/README.md`。

pub mod account_identity;
pub mod backup;
pub mod birth_log;
pub mod body_size;
pub mod bonuses;
pub mod collection_binding;
pub mod collection_plan;
pub mod collection_groups;
pub mod mother_groups;
pub mod coverage_detail;
pub mod coverage_targets;
pub mod demand_criteria;
pub mod demand_placement;
pub mod demand_stats;
pub mod eavon_offline;
pub mod egg_gift;
pub mod egg_labeling;
pub mod egg_inventory;
pub mod egg_label_sync;
pub mod egg_labels;
pub mod egg_matching;
pub mod egg_migration;
pub mod egg_obtained_at;
pub mod egg_pages;
pub mod egg_parent_info;
pub mod egg_patrol;
pub mod egg_patrol_stock;
pub mod egg_shiny_compat;
pub mod egg_store;
pub mod egg_task_actions;
pub mod egg_weight;
pub mod egg_workflow;
pub mod egg_workflow_apply;
pub mod eggs;
pub mod gap_fill;
pub mod gender;
pub mod geometry;
pub mod home_remote;
pub mod import_diff;
pub mod market;
pub mod mother_criteria;
pub mod mother_nest;
pub mod mother_resource;
pub mod mother_sharing;
pub mod nest_pet;
pub mod nest_plan;
pub mod neutral_copy;
pub mod parse_backup;
pub mod pending_mothers;
pub mod pet_display;
pub mod pet_filters;
pub mod pokedex;
pub mod production_lines;
pub mod recommended_natures;
pub mod shiny_collection;
pub mod species;
pub mod species_family;
pub mod stud_candidates;
pub mod stud_coverage;
pub mod stud_matrix;
pub mod stud_priority;
pub mod stud_resource;
pub mod stud_sharing;
pub mod stud_targets;
pub mod stud_transfer;
pub mod suggestions;
pub mod swap_plan;
pub mod uuid;

pub use account_identity::{account_key_of, backup_account_key_of_snapshot};
pub use body_size::{body_medal_of, height_percent_of, weight_percent_of};
pub use bonuses::{
    individual_bonuses_from_raw_hex, individual_bonuses_of_item, sanitize_individual_bonuses,
    sort_individual_bonuses, IndividualBonus, MAX_BONUSES, STAT_NAMES,
};
pub use collection_binding::{binding_state_of, unbind_confirm_text, BindingState};
pub use collection_plan::{
    build_collection_plan_cards, BuildCollectionPlanCardsInput, CollectionPlanCard,
    CollectionPlanDemand, CollectionPlanMember, CollectionPlanMotherGroup, CollectionPlanStatus,
    CollectionPlanTrade, CollectionPlanTradeGive,
};
pub use coverage_detail::{
    describe_coverage_cells, CoverageCellDetail, CoverageDetailInput, PetRef,
};
pub use coverage_targets::{
    build_coverage_slots, build_default_filter, coverage_nature_groups, group_recommended_natures,
    CoverageFilter, CoverageNatureMode, CoverageNatureModeOption,
    NatureColumnGroup as CoverageNatureColumnGroup, NaturePoolEntry, ShinyFaceDef,
    ShinyNatureTypeDef, ALL_EGG_GROUP_IDS, ALL_GRADES, COVERAGE_NATURE_MODES, DEFAULT_GRADES,
    SHINY_EIGHT_NATURES, SHINY_FACES, SHINY_NATURE_TYPES,
};
pub use demand_criteria::{
    account_key_of_snapshot, egg_group_id_of_demand, egg_map_of, find_breedable_supply,
    find_matching_pet, find_stud_breedable_supply, group_freshness, has_stock_for_demand,
    has_stock_for_stud_demand, is_stud_demand_key, matches_parent_grade, member_freshness,
    nature_chance_label, pair_options_for_egg, parse_iso_to_ms, pet_matches_demand,
    stud_hatch_options, AccountSnapshot, DemandCriteria, DemandPairOption, DemandSupply,
    FreshnessAccount, FreshnessMemberLike, FreshnessResource, GroupFreshness, GroupFreshnessMember,
    MemberFreshness, PetMatch, StudDemand, StudDemandSupply, StudHatchOption, SupplyKind, DAY_MS,
    FRESH_DAYS,
};
pub use demand_placement::{
    build_demand_placements, stud_placement_options, AcademyResident, DemandPlacement,
    DemandPlacementAccount, DemandPlacementDemand, DemandPlacementInput, DemandPlacementOption,
    DemandPlacementParent, DemandPlacementReason, DemandPlacementResult, DemandPlacementSkip,
    DemandTier, PreferredPair, StudPlacementOption, DEFAULT_PLACEMENT_NESTS,
    MAX_ACADEMY_PARTNERS as DEMAND_MAX_ACADEMY_PARTNERS, MAX_PLACEMENT_SHARES,
};
pub use demand_stats::{completed_demand_count, completed_demand_counts, DemandStatItem};
pub use egg_inventory::{
    can_circulate_captured_egg, captured_egg_kind, captured_egg_special_category,
    inventory_from_snapshot, listed_matching_eggs, obtained_at_of, BackupEgg, CapturedEggKind,
    CapturedEggSpecialCategory, CapturedStockEgg, EggProvenance, InventoryFromSnapshotResult,
    InventorySnapshot,
};
pub use egg_weight::{
    egg_weight_of, required_egg_weight, EggWeightEntry, EggWeightKind, RequiredEggWeight,
};
pub use eggs::{is_breedable_group, EGG_GROUP_MAX, EGG_GROUP_MIN};
pub use gap_fill::{
    find_mother_gap_fill, find_stud_gap_fill, AcademyParent, GapFill, GapRoute, GapRouteKind,
    StudGapKey,
};
pub use gender::{can_produce_gender, gender_factor_of, gender_share_of, is_skewed_gender, Gender};
pub use geometry::{
    arrange_clusters, build_cluster_offsets, center_distance, check_layout, nearest_free_spot,
    nests_connect, nests_overlap, place_greedy, ring_offsets, LayoutReport, LayoutViolation,
    NestPosition, Placement, GROUP_GAP, NEST_SIZE, PAIR_RANGE,
};
pub use import_diff::{
    analyze_import, compute_added_pets, pet_identity as import_pet_identity, AccountAddition,
    AccountImportResult, ImportAnalysisInput, MotherGroupResult, QualifiedPetRow, StudGroup,
};
pub use mother_criteria::{
    count_qualified_mother_chains, default_mother_criteria, effective_mother_voices,
    is_chain_collected, is_qualified_mother, matches_mother_body, matches_mother_voice,
    mother_voices_for_mode, MotherCriteria,
};
pub use mother_nest::{
    build_mother_nest_suggestions, recommended_nature_chance, MotherHelpItem, MotherNestAccount,
    MotherNestInput, MotherNestPairing, MotherNestPlanSlot, MotherNestPlanUsage, MotherNestTask,
    MotherPlanPet, NatureChance, MIN_MOTHER_CHANCE, MIN_NATURE_CHANCE,
};
pub use mother_sharing::{
    build_mother_coverage, is_mother_resource_comparable, mother_resource_criteria_id_of,
    select_mother_sharing_views, BuildMotherCoverageInput, MotherCoverageHolder, MotherCoverageRow,
    MotherGroupMember, MotherResourceMode, MotherSharingViews, PublishedMotherResource,
    SharedMotherAccount,
};
pub use nest_pet::NestPet;
pub use nest_pet::{box_label, owned_to_nest_pet};
pub use nest_plan::{
    average_voice, build_nest_plans, BlockedLink, CandidateOption, DelegatedItem, ExpectedOutcome,
    NestPairing, NestPin, NestPlan, NestPlanInput, NestSlot, NestTier, UnfilledItem,
    UnfilledReason, DEFAULT_NEST_COUNT, MAX_ACADEMY_PARTNERS,
};
pub use parse_backup::{
    parse_backup, parse_home_snapshot, sanitize_raw_fields, HomeEgg, HomeNest, HomeNestRef,
    HomePair, HomePosition, HomeResident, HomeSnapshot, NestType, ParsedAccountSnapshot,
    ParsedBackupEgg, SnapshotKind,
};
pub use pending_mothers::{pending_mothers_for_studs, PendingMother, PendingMotherInput};
pub use pet_filters::{
    better_mother_class, breeding_body_grade_of, build_chain_search_index, build_egg_search_index,
    build_tag_index, chain_key_of, classify_grade, classify_mother, compute_facet_counts,
    count_target_medals, default_size_value_range, filter_by_tags, grade_body, grade_label,
    grade_voice, group_mothers_by_egg, height_body_of, height_meters_of, is_lord_shiny_form,
    is_pet_grade, is_shiny_capable_species, is_single_medal, is_true_shiny_form, is_true_shiny_pet,
    matches_height_range, matches_single_medal, matches_target_grade, matches_voice_option,
    parse_target_grade, planned_achievements, single_medals_of_pet, target_body_of_grade,
    target_voice_of_grade, weight_kg_of, BuildResult, HeightRange, HeightSize, MotherClass,
    MotherGroup, OwnedPet, PetGender, PetGrade, PetTag, RawFields, RawFieldsBytes, SingleMedal,
    SizeField, SizeUnit, TagIndex, TagKind, TargetBody, TargetGrade, TargetMedalCounts, TargetMode,
    TargetVoice, WeightRange, WeightSize, DEFAULT_HEIGHT_RANGE, DEFAULT_SINGLE_MEDAL,
    DEFAULT_WEIGHT_RANGE, HEIGHT_EXTREME_TOLERANCE, MOTHER_CLASS_ORDER, SINGLE_MEDAL_ORDER,
    TARGET_MODE_ORDER,
};
pub use production_lines::{
    build_lines_index, build_production_index, build_production_lines, line_supplies_target,
    lines_index_supplies_egg, lines_index_supplies_target, lines_supply_target,
    AccountProductionLines, BuildProductionLinesInput, ProductionIndex, ProductionLine,
    ProductionLinesIndex, ProductionTarget,
};
pub use recommended_natures::{
    build_chain_top_natures, default_egg_natures, egg_natures, fallback_nature, natures_resolver,
    recommended_natures_for_species, swappable_natures_for_species, NatureOverrides,
};
pub use shiny_collection::{
    all_shiny_natures, analyze_shiny_mother_lineages, build_shiny_fallback_plans,
    build_shiny_mother_groups, build_shiny_plans, build_shiny_stud_plans, build_shiny_targets,
    compute_shiny_collection_progress, evaluate_shiny_pair, is_double_shape, is_full_shape,
    is_shiny_plan_admitted, is_voice_double, is_voice_full, is_weight_double, is_weight_full,
    main_nature_chance, meets_shiny_target, next_shiny_generation, pet_identity, quality_score,
    shiny_group_rate, shiny_lineage_key, shiny_lineage_of_pet, shiny_males_by_egg_group,
    shiny_nature_type_of, shiny_plan_visible, shiny_plans_for_focus, shiny_plans_for_view,
    shiny_qualified_mother_lineages, with_plan_stud, PetShape, ShinyCollectionProgress,
    ShinyCollectionProgressInput, ShinyMotherLineageAnalysis, ShinyPairEvaluation, ShinyPairGroup,
    ShinyPairState, ShinyPanelFocus, ShinyPlan, ShinyPlanVisibility, ShinyStudCell, ShinyTarget,
    ShinyTargetScope, ShinyTargetStatus, SHINY_GROUPS,
};
pub use species::{
    species_display_name, GenderRatio, PetStats, Species, SpeciesBodySize, SpeciesHeightSize,
};
pub use stud_candidates::{
    build_stud_candidates, StudCandidate, StudCandidatesInput, StudGapCell, StudRoute,
};
pub use stud_coverage::{
    build_coverage_index, cell_state_for, compute_stud_coverage, compute_stud_coverage_by_account,
    is_cells_complete, is_group_passed, is_stud_coverage_complete, matched_pets_of_cell,
    owner_account_for, CoverageCell, CoverageIndex, CoverageSlot, CoverageState, GroupSummary,
    StudCoverageResult, TargetNature,
};
pub use stud_matrix::{
    build_stud_matrix, representative_of, stud_matrix_pet_key, stud_matrix_pick_key,
    BuildStudMatrixInput, NatureColumnGroup, StudMatrix, StudMatrixCell, StudMatrixPet,
    StudMatrixRow,
};
pub use stud_priority::{
    build_priority_studs, priority_stud_rank, PriorityStud, NO_PRIORITY_RANK, PRIORITY_STUD_IDS,
};
pub use stud_sharing::{
    build_stud_coverage as build_shared_stud_coverage, fnv1a, group_rows_by_group_id,
    is_stud_member_comparable, is_stud_resource_comparable, select_stud_sharing_views, slot_key_of,
    stud_slot_set_id_of, BuildStudCoverageInput as BuildSharedStudCoverageInput,
    PublishedStudAccount, PublishedStudResource, StudGroupMember, StudGroupRows, StudHolder,
    StudSharingViews, StudSlotCoverage, StudSlotRow, StudTargetConfig, StudTargetSlot,
};
pub use stud_targets::{
    describe_stud_targets, DescribeStudTargetsInput, StudPetHit, StudTargetHit,
};
pub use stud_transfer::{transfer_pairs_for_cells, StudTransferPair, TransferCell};
pub use suggestions::{
    compute_stud_recommendations, empty_recommendations_note, find_uncatalogued_count,
    stud_empty_note, StudProgress, StudRecommendation,
};
pub use swap_plan::{
    make_coverage_cell, rank_swap_wishes, swap_cell_key, RankSwapWishesInput, SwapOption, SwapWish,
};

#[cfg(test)]
mod demand_criteria_tests;
#[cfg(test)]
mod demand_placement_tests;
#[cfg(test)]
mod pending_mothers_tests;

/// Rust 内核版本（与 Cargo 包版本一致）。
pub const RUST_KERNEL_VERSION: &str = env!("CARGO_PKG_VERSION");

pub mod egg_store_migration;
pub mod home_pairs;

pub mod catalog_delta;
pub mod unified_target;
pub mod nearby_radar;
pub mod nearby_retain;
pub mod rare_rules;
