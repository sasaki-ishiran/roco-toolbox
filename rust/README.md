# 小布助手 · Rust 重构工作区

> 第十六阶段（2026-12-30）。66 个领域模块有 TS 抽样对照，27 个生产函数已接入 WASM / Node-API。其他调用仍由 TS 处理。详见下方桥接与迁移路线。

## 为什么是「领域内核 + 绞杀者模式」

原项目是纯前端 PWA（React + TypeScript）加可选 Cloudflare 后端、Electron 桌面壳和移动端 WebView 壳，约 30 个领域模块、2 万多行 TypeScript。一次性重写 UI、存储、同步与壳工程的回归风险远大于收益，因此按绞杀者（Strangler Fig）模式迁移：

1. **先迁纯函数内核**：无 I/O、无框架依赖、口径有测试保护的规则模块，先在 Rust 里逐项等价重建并用测试锁定，作为唯一事实源。
2. **再桥接**：通过 `wasm-bindgen`（浏览器 / PWA）或 `napi-rs`（Node / Electron）暴露同一套 Rust 内核，TS 侧保留薄包装与契约测试，再按功能逐个切换调用方。
3. **最后收口**：新功能直接写 Rust；CLI 用于离线校验、数据管线、CI 与排障；旧 TS 实现按模块退场。

本阶段不做的事：不重写 React 页面、不替换 IndexedDB / localStorage、不改云同步 Functions、不动 Electron / Android / iOS 壳、不打包发版。

## 目录

```text
Cargo.toml                    工作区清单（两个成员，唯一第三方依赖为 serde / serde_json）
Cargo.lock                    版本锁定（二进制项目，入库）
rust/
  roco-domain/                纯领域内核库（无 I/O、无平台依赖）
    src/lib.rs                模块导出与 RUST_KERNEL_VERSION
    src/geometry.rs           家园摆位几何（← src/domain/nestGeometry.ts）
    src/gender.rs             性别比例门（← src/domain/genderRatio.ts）
    src/species.rs            物种显示名与最小图鉴字段（← src/domain/speciesName.ts + types.ts）
    src/bonuses.rs            个体三维解码 / 清洗 / 条目回退（← src/domain/individualBonuses.ts）
    src/eggs.rs               可孵蛋蛋组范围（← src/domain/eggs.ts）
    src/pet_filters.rs        宠物筛选、评分、标签索引、分面计数与蛋组母本分组（← src/domain/petFilters.ts + shinyIdentity.ts）
    src/stud_priority.rs      种公优先推荐清单与蛋组标签（← src/domain/studPriority.ts）
    src/stud_coverage.rs      种公覆盖率：目标格状态、按账号汇总、达标判定（← src/domain/studCoverage.ts）
    src/stud_targets.rs       每只精灵命中的种公目标与展示标签（← src/domain/studTargets.ts）
    src/stud_matrix.rs        种公矩阵：当前档位槽位、候选排序、代表个体与稳定键（← src/domain/studMatrix.ts）
    src/stud_candidates.rs    种公缺口格的候选种公、获取路线与权重（← src/domain/studCandidates.ts）
    src/nest_pet.rs           配窝 / 换蛋 / 缺口补法共用的 NestPet 展示计算单元（← src/domain/nestPlan.ts 的 NestPet）
    src/gap_fill.rs           缺口补法：母本缺口与种公缺口的本号直配 / 跨号传蛋 / 只能求助（← src/domain/gapFill.ts）
    src/recommended_natures.rs 蛋的默认推荐性格：图鉴烘焙 → 进化链 PVP 推荐 → 种族值兜底（← src/domain/recommendedNatures.ts）
    src/demand_criteria.rs    需求口径：本地背包匹配、同号可孵配对、种公需求选项、新鲜度（← src/domain/demandCriteria.ts）
    src/demand_criteria_tests.rs demand_criteria 的独立测试模块（40 条，逐条对照原 TS 用例并补边界）
    src/mother_criteria.rs    母本达标口径、蛋链已收集判定与计数（← src/domain/motherCriteria.ts）
    src/mother_nest.rs        母本配窝建议：本号直配 / 学院小窝 / 跨号传蛋 / 小组求助（← src/domain/motherNest.ts）
    src/nest_plan.rs          配窝方案：候选配对、带权评分、已有窝位复用与学院小窝（← src/domain/nestPlan.ts）
    src/swap_plan.rs          「缺 X 性格换什么蛋」候选排序与缺口聚合（← src/domain/swapPlan.ts）
    src/egg_weight.rs         孵蛋体重表内嵌与满体重/零体重目标（← src/domain/eggWeight.ts + src/data/eggWeights.json）
    src/demand_stats.rs       组员已完成需求计数（← src/domain/demandStats.ts）
    src/coverage_targets.rs   覆盖率筛选：性格模式、异色分类常量、默认筛选与槽位展开（← src/domain/coverageTargets.ts）
    src/stud_transfer.rs      种公缺口跨号传蛋配对（← src/domain/studTransfer.ts）
    src/collection_plan.rs    收集计划卡片状态机与文案（← src/domain/collectionPlan.ts）
    src/account_identity.rs   账号身份现算口径（← src/domain/parseBackup.ts 的 accountKeyOf）
    src/pending_mothers.rs    待补母本建议：当前号 → 别的号（← src/domain/pendingMothers.ts）
    src/pending_mothers_tests.rs pending_mothers 独立测试模块（9 条）
    src/production_lines.rs   账号产线：蛋 × 档位 × 可产性格、目标供给判定（← src/domain/productionLines.ts）
    src/demand_placement.rs   需求单上窝分配：学院小窝 / 普通配对 / 种公需求候选（← src/domain/demandPlacement.ts）
    src/demand_placement_tests.rs demand_placement 独立测试模块（12 条）
    src/mother_sharing.rs     多人母本共享：覆盖行、持有者来源账号、未知/缺失与三视图（← src/domain/motherSharing.ts）
    src/stud_sharing.rs       种公组共享：槽位覆盖 / 可迭代 / 未知、按蛋组汇总与三视图（← src/domain/studSharing.ts）
    src/suggestions.rs        优质种公推荐待办、空态提示与未收录计数（← src/domain/suggestions.ts）
    src/egg_inventory.rs      采集蛋库存：实例 ID、特殊蛋分类、来源与体重档位（← src/domain/eggInventory.ts）
    src/coverage_detail.rs    覆盖度明细：每个目标格对应的具体精灵与学院配对（← src/domain/coverageDetail.ts）
    src/collection_binding.rs 绑定游戏号的四个勾选态与解绑确认文案（← src/domain/collectionBinding.ts）
    tests/golden_parity.rs    TS↔Rust golden JSON 对照集成测试（20 条，覆盖 21 模块）
    tests/golden/gen.ts       golden 冻结占位（原 TS 生成器，2027-01-01 全量迁移后不再可运行）
    tests/golden/expected.json golden 预期输出（由生成器产出，入库供 Rust 测试回放）
  roco-cli/                   命令行 `roco`（参数解析手写，无 clap 依赖）
    src/main.rs
    tests/cli.rs              真正拉起编译产物做端到端断言
rust/scripts/cargo-msvc.cmd   Windows：自动定位 VS 2022 并加载 vcvars64 后调用 cargo
```

## 环境与构建

- Rust **≥ 1.84**（edition 2021），Cargo 1.84 已验证。
- 运行时依赖：`serde`（derive）+ `serde_json`；离线可用本地 vendor 缓存 `cargo test --offline`。
- Windows 需要 MSVC 链接器与 Windows SDK（VS 2022「使用 C++ 的桌面开发」工作负载）。仓库脚本 `rust/scripts/cargo-msvc.cmd` 会用 `vswhere` 定位 VS 2022 Community 并 `call vcvars64.bat` 后转发全部参数：

```bat
rust\scripts\cargo-msvc.cmd test --workspace
rust\scripts\cargo-msvc.cmd build --release -p roco-cli
```

- 普通 Linux / macOS / 已装好 VS + Windows SDK 的 Windows 直接：

```bash
cargo test --workspace
cargo build --release -p roco-cli
cargo run -p roco-cli -- version
```

产物：`target/release/roco`（Windows 为 `roco.exe`）。

> 本机验证备注：该开发机只有 VS 2022 而无 Windows SDK 的 `kernel32.lib` 等导入库，因此本次验收在 `target/`（已忽略、不交付）下搭建了临时 lld 链接垫片，通过 `bash target/local-shim/cargo.sh test --workspace --offline` 跑通全部测试；正常开发机不需要、也不应把该垫片当作构建方案。

## 测试

```bash
cargo test --workspace
```

当前指纹（2026-12-30，第十三阶段后）：

| 测试目标 | 数量 | 覆盖 |
| --- | --- | --- |
| `roco-domain` 单元测试 | 492 | 几何 13、性别 8、物种 7、个体加成 10、蛋组 1、pet_filters 27、stud_priority 2、stud_coverage 22、stud_targets 8、stud_matrix 9、stud_candidates 8、gap_fill 16、recommended_natures 9、demand_criteria 40、mother_criteria 9、mother_nest 16、nest_plan 29、swap_plan 18、egg_weight 3、demand_stats 3、coverage_targets 11、stud_transfer 6、collection_plan 8、account_identity 2、pending_mothers 9、production_lines 9、demand_placement 12、mother_sharing 12、stud_sharing 8、suggestions 10、egg_inventory 11、coverage_detail 10、collection_binding 3、shiny_collection 11、import_diff 9、parse_backup 9、body_size 3、market 12、home_remote 5、stud_resource 6、mother_resource 5、pokedex 3、backup 2、egg_matching 3、egg_migration 3、egg_gift 1、egg_labels 1、neutral_copy 1、egg_obtained_at 1、uuid 1、egg_workflow 2（仅类型+autoListStock/亲本/产线辅助）、egg_task_actions 4（`nest_pet` 为共享类型，经 gap_fill / mother_nest 测试覆盖）；第十五阶段共享模块新增 29 条（含 egg_workflow_apply 8）；续 4 新增 egg_patrol 4、egg_parent_info 3、egg_label_sync 3、birth_log 4、home_pairs 2、egg_store_migration 3；续 5 新增 collection_groups 2、mother_groups 2、egg_labeling 3、egg_patrol_stock 4、egg_store 3，共 492 |
| `roco` 二进制单元测试 | 9 | 参数、错误处理、JSON 文件读取、各子命令输出 |
| `roco` 端到端集成测试 | 3 | 启动真实二进制断言 stdout / stderr / 退出码 |
| `roco-domain` golden 集成测试 | 20 | `tests/golden_parity.rs`：用 `tests/golden/expected.json` 对照 21 个 TS 模块 |
| **合计** | **512** | domain 492 + golden 20 本轮实测通过；CLI 9 + 3 本轮未重跑（代码未改） |

第二阶段回归基线：原 TS `src/domain/petFilters.test.ts` 58 条测试全部通过（`npx vitest run src/domain/petFilters.test.ts`）；Rust 侧 `pet_filters` 27 条 + `stud_priority` 2 条与之逐项对照（见下方 API 对照与各函数文档注释）。

第三阶段回归基线：原 TS `studCoverage.test.ts`（18）、`studTargets.test.ts`（6）、`studMatrix.test.ts`（6）、`studCandidates.test.ts`（3）共 33 条全部通过；Rust 侧四个模块把上述用例与边界扩写到 47 条（22 / 8 / 9 / 8）。

第四阶段回归基线：原 TS `gapFill.test.ts`（12）、`recommendedNatures.test.ts`（7）、`demandCriteria.test.ts`（35）共 54 条全部通过；Rust 侧把上述用例与边界扩写到 65 条（`gap_fill` 16、`recommended_natures` 9、`demand_criteria_tests` 40）。

第五阶段回归基线：原 TS `motherCriteria.test.ts`（10）、`motherNest.test.ts`（16）、`swapPlan.test.ts`（18）、`nestPlan.test.ts`（30）共 74 条全部通过；Rust 侧把上述用例与边界扩写到 72 条（`mother_criteria` 9、`mother_nest` 16、`swap_plan` 18、`nest_plan` 29）。

第六阶段接线：`gap_fill` 删除 `GapMotherAccount` / `GapMotherPairing` / `GapMotherTask` / `GapMotherHelp` / `GapStudPlan` / `GapStudPairing` 投影，改为直接读取 `HashMap<String, MotherNestAccount>` 与 `&[NestPlan]`；`stud_candidates` 删除 `StudCandidatesPlan` / `StudCandidatesPairing` / `StudCandidatesFather` 投影，改为直接读取 `&[NestPlan]`。原 TS `gapFill.test.ts`（12）与 `studCandidates.test.ts`（3）共 15 条仍通过，旧 TS 未改。

第七阶段回归基线：新增 5 个模块共 31 条 Rust 单元测试（`egg_weight` 3、`demand_stats` 3、`coverage_targets` 11、`stud_transfer` 6、`collection_plan` 8），对应原 TS `eggWeight.test.ts` / `demandStats.test.ts` / `coverageTargets.test.ts` / `studTransfer.test.ts` / `collectionPlan.test.ts` 共 23 条全部通过；新增 8 条 golden 集成测试（覆盖 `eggWeight` / `demandStats` / `coverageTargets` / `petFilters` / `recommendedNatures` / `studCoverage` / `demandCriteria` / `studTransfer` / `collectionPlan` 9 个模块），同一输入在 TS 与 Rust 两侧跑出的 JSON 结构逐项一致。

第八阶段回归基线：新增 4 个模块共 32 条 Rust 单元测试（`account_identity` 2、`pending_mothers` 9、`production_lines` 9、`demand_placement` 12），对应原 TS `pendingMothers.test.ts`（9）、`productionLines.test.ts`（11）、`demandPlacement.test.ts`（23）共 43 条全部通过；golden 集成测试从 8 条 / 9 模块扩到 11 条 / 12 模块，新增 `pendingMothers`（3 组）、`productionLines`（2 组）、`demandPlacement`（含种公候选）3 条对照，单次生成 fixture 在 TS 与 Rust 两侧输出结构一致。

第九阶段回归基线：新增 6 个模块共 54 条 Rust 单元测试（`mother_sharing` 12、`stud_sharing` 8、`suggestions` 10、`egg_inventory` 11、`coverage_detail` 10、`collection_binding` 3），对应原 TS `motherSharing.test.ts`（12）、`studSharing.test.ts`（6）、`suggestions.test.ts`（12）、`eggInventory.test.ts`（10）、`coverageDetail.test.ts`（10）、`collectionBinding.test.ts`（3）共 53 条中 **52 条通过、1 条既有断言过期**：`coverageDetail.test.ts`「可直接迭代…」用 `toEqual` 写死 8 个字段，而现 TS 生产函数已返回 `isShiny` / `isColorful` 两个额外字段；本轮未改旧 TS 测试。golden 集成测试从 11 条 / 12 模块扩到 17 条 / 18 模块，新增 `collectionBinding`、`coverageDetail`、`motherSharing`、`studSharing`、`suggestions`、`eggInventory` 六条对照，同一输入在 TS 与 Rust 两侧输出结构一致。

第十阶段回归基线：新增 `shiny_collection` 1 个模块（纯规则 2007 行 + 11 条 Rust 单元测试；原 1068 行 TS 异色收集全视图整体迁移，无存储/网络/UI 依赖）。`roco-domain` 单元测试 369 → **380**；golden 从 17 条 / 18 模块扩到 **18 条 / 19 模块**（新增 `shinyCollection` 一节：39 组概率/性格/目标奖牌判定、12 组配对评估与下一代形态、11 只宠物双账号夹具上的目标登记/方案/听天由命线/可见性/种公矩阵/收集进度/母本形态链）。

第十一阶段回归基线：新增 `import_diff` 1 个模块（633 行含 9 条 Rust 单元测试；原 226 行 TS `importDiff.ts` 的纯规则切片整体迁移，不读存储/网络）。`roco-domain` 单元测试 380 → **389**；golden 从 18 条 / 19 模块扩到 **19 条 / 20 模块**（新增 `importDiff` 一节：4 组夹具覆盖首导含重复/匿名个体、老数据无 captureId 双侧指纹回退并保留同名不同 uid、captureId 多重集合去重、多档位种公/母本分组与未知蛋组兜底）。同输入 `identities` / `added` / `result` 与 TS 逐项一致。

第十二阶段回归基线：新增 `parse_backup`（9 条单元测试）与 `body_size`（3 条）两个模块（对应 `src/domain/parseBackup.ts` 纯函数与 `src/shared/bodySize.js` 中备份解析用的三个换算；不读文件/网络，图鉴成体区间由调用方传入）。`Species` 新增 `body_size` / `height_size`，`OwnedPet` 新增 `raw_fields`（只白名单 `bytes["14"]`）。`roco-domain` 单元测试 389 → **401**（389 + parse_backup 9 + body_size 3）；golden 从 19 条 / 20 模块扩到 **20 条 / 21 模块**（新增 `parseBackup` 一节：27 组 `parseBackup` 成功/错误夹具、9 组家园清洗、7 组 `sanitizeRawFields`，物种阈值取真实图鉴 3775 布灵 / 3200 机械方方；含 `isColorful` 永远为布尔、蛋仓 `complete`/`countReliable` 推导优先级、`rawDetailFields` 首个可解析值即返回、`captureHome ?? home`、`rawProtocol` 等非白名单键被丢弃）。

第十五阶段续 5 回归基线（2026-12-30）：新增 `collection_groups`（2 条，母本/种公目标校验、签名、FNV-1a、需求上限）、`mother_groups`（2 条，共享类型/常量、产线规范化、账号键与 ISO 校验）、`egg_labeling`（3 条，父母结论/串窝/绿窝、自动标注候选认领、手动/批量标注作用域）、`egg_patrol_stock`（4 条，突变分类、家园蛋入库/离开/生蛋记录联动、父母补全）、`egg_store`（3 条，背包/抓包快照合并、上架阻塞原因、批量上架）5 个模块共 14 条 Rust 单元测试；`roco-domain` 单元测试 478 → **492 passed / 0 failed**，golden 20 passed / 0 failed（本轮未新增 golden 对照）。旧 TS 未改，未接 wasm/napi，未 commit/push。

## CLI 用法

`roco` 把领域内核做成可独立运行的校验 / 解码工具。JSON 参数支持三种写法：内联 JSON、`@文件路径`、以及裸文件路径（内联解析失败时按路径读）。`layout` / `bonuses` / `gender` 默认多行缩进 JSON，加 `--compact` 输出单行；出错时打印 `roco: ...` 到 stderr 并以退出码 `2` 结束。

| 命令 | 作用 |
| --- | --- |
| `roco layout --sizes 4,2,3` | 按每簇窝数贪心密排 + 并排编组，输出 `clusters` 与 `report` |
| `roco layout --input layout.json` | 校验已有布局；文档可含 `clusters` / `intendedPairs`，也可只给 `sizes` |
| `roco bonuses --hex <hex>` | 从 `rawFields.bytes["14"]` 的 hex 解出个体加成（按六维顺序，最多三项） |
| `roco bonuses --item @item.json` | 解析一条精灵条目：优先清洗 `individualBonuses`，为空/非法再回退 raw hex |
| `roco bonuses --sanitize @bonuses.json` | 清洗外部传入的个体加成数组；无有效项输出 `null` |
| `roco gender --species @species.json [--compact]` | 输出公/母的 `share`、`factor`、`canProduce` 及 `skewed` |
| `roco display-name --species @species.json --fallback 未知精灵` | 官方名优先的物种显示名 |
| `roco version` / `roco --help` | 版本与用法 |

示例：

```bash
$ target/release/roco version
roco 0.1.0 (roco-domain 0.1.0)

$ target/release/roco bonuses --hex 0a023800120238081a023809220238002a0238003202380a --compact
[{"name":"物攻","value":8},{"name":"魔攻","value":9},{"name":"速度","value":10}]

$ target/release/roco layout --sizes 4,2 --compact
{"clusters":[[{"x":12,"y":8},{"x":4,"y":8},{"x":8,"y":0},{"x":0,"y":0}],[{"x":44,"y":0},{"x":36,"y":0}]],"report":{"crossLinks":[],"ok":true,"outOfRange":[],"overlaps":[]}}

$ target/release/roco gender --species '{"genderRatio":{"male":8,"female":2}}' --compact
{"female":{"canProduce":true,"factor":0.4,"share":0.2},"male":{"canProduce":true,"factor":1.6,"share":0.8},"skewed":true}
```

布局输入文档（`--input`）：

```json
{
  "clusters": [
    [{ "x": 0, "y": 0 }, { "x": 8, "y": 0 }],
    [{ "x": 24, "y": 0 }]
  ],
  "intendedPairs": [
    [{ "x": 0, "y": 0 }, { "x": 8, "y": 0 }]
  ]
}
```

报告里 `crossLinks` = 跨组却可连线（会串窝），`overlaps` = 任意重叠，`outOfRange` = 声称可配对但中心欧氏距离 > 17；`ok` 仅在三者皆空时为 `true`。

## 领域 API 与 TS 对应关系

| TypeScript（原实现，继续作为生产入口） | Rust（本工作区，等价重建） | 说明 |
| --- | --- | --- |
| `nestGeometry.ts`：`centerDistance` / `nestsOverlap` / `nestsConnect` / `RING_OFFSETS` / `nearestFreeSpot` / `placeGreedy` / `buildClusterOffsets` / `arrangeClusters` / `checkLayout` | `geometry::{center_distance, nests_overlap, nests_connect, ring_offsets, nearest_free_spot, place_greedy, build_cluster_offsets, arrange_clusters, check_layout}` | 常量 `NEST_SIZE=8`、`PAIR_RANGE=17`、`GROUP_GAP=24`；`RING_OFFSETS` 生成顺序与 TS 完全一致；`Placement<T>` 泛型；`LayoutReport` 序列化为 camelCase |
| `genderRatio.ts`：`genderShareOf` / `canProduceGender` / `genderFactorOf` / `isSkewedGender` | `gender::{gender_share_of, can_produce_gender, gender_factor_of, is_skewed_gender}` + `Gender` 枚举 | 种公：`maleCapable === false` 直接排除，否则出公 > 0.2；母本：出母 > 0；缺比例或总和 ≤ 0 按 5:5；`Gender` JSON 值为「公」/「母」，反序列化兼容 `male`/`female` |
| `speciesName.ts`：`speciesDisplayName` + `types.ts` 的 `SpeciesEntry` 最小字段 | `species::{species_display_name, Species, GenderRatio}` | 官方名非空优先 → `名字_形态`（形态非空）→ `名字` → 无条目回退 `fallback`；JSON 字段 camelCase，同时接收 snake_case 别名 |
| `individualBonuses.ts`：`individualBonusesFromRawHex` / `sanitizeIndividualBonuses` / `individualBonusesOfItem` / `sortIndividualBonuses` | `bonuses::{individual_bonuses_from_raw_hex, sanitize_individual_bonuses, individual_bonuses_of_item, sort_individual_bonuses}` + `IndividualBonus` | 六维固定顺序 生命→物攻→魔攻→物防→魔防→速度，最多 3 项；极简 protobuf 仅处理 varint 与 length-delimited，wire 1/5 跳过，group 停止；varint 用 f64 累加复刻 JS number 语义；原始 hex 解码不做四舍五入，清洗时按 `Math.round` 语义取整 |
| `eggs.ts`：`EGG_GROUP_MIN` / `EGG_GROUP_MAX` / `isBreedableGroup` | `eggs::{EGG_GROUP_MIN, EGG_GROUP_MAX, is_breedable_group}` | 可孵蛋蛋组 2..=15 |
| `petFilters.ts` + `shinyIdentity.ts`：身高/体重曲线与范围、真异色、评级/母本分类、单牌与目标奖牌、标签索引与过滤、分面计数、搜索索引、蛋组母本分组、预定成就 | `pet_filters::{height_meters_of, weight_kg_of, default_size_value_range, matches_height_range, height_body_of, breeding_body_grade_of, is_lord_shiny_form, is_true_shiny_form, is_shiny_capable_species, is_true_shiny_pet, classify_grade, classify_mother, better_mother_class, single_medals_of_pet, matches_single_medal, matches_target_grade, count_target_medals, build_tag_index, filter_by_tags, compute_facet_counts, chain_key_of, build_chain_search_index, build_egg_search_index, group_mothers_by_egg, planned_achievements}` + `OwnedPet` / `PetTag` / `TargetGrade` 等类型 | 纯函数无 I/O；`Species` 扩展了 `name` / `number` / `eggGroups` / `eggGameId` / `hasShiny` / `isLordEvolution` / `evolutionId` 可选字段（旧 JSON 仍可反序列化）；标签、奖牌、母本分类顺序与原 TS 数组遍历一致；异色标签用「真异色」口径（排除首领形态与图鉴明确不可异色） |
| `studPriority.ts`：`PRIORITY_STUD_IDS` / `priorityStudRank` / `buildPriorityStuds` | `stud_priority::{PRIORITY_STUD_IDS, priority_stud_rank, build_priority_studs}` + `PriorityStud` | 固定 7 只桥接种公顺序 `[3814, 3386, 3678, 3044, 3183, 3593, 3367]`；清单外返回 `NO_PRIORITY_RANK = 9_007_199_254_740_991`；只保留 2..=15 蛋组并映射蛋组名，缺物种跳过、同 id 后者覆盖 |
| `studCoverage.ts`：`isGroupPassed` / `isStudCoverageComplete` / `cellStateFor` / `ownerAccountFor` / `buildCoverageIndex` / `matchedPetsOfCell` / `computeStudCoverage` / `computeStudCoverageByAccount` | `stud_coverage::{is_group_passed, is_stud_coverage_complete, is_cells_complete, cell_state_for, owner_account_for, build_coverage_index, matched_pets_of_cell, compute_stud_coverage, compute_stud_coverage_by_account}` + `CoverageState` / `CoverageSlot` / `CoverageCell` / `GroupSummary` / `StudCoverageResult` / `CoverageIndex` / `TargetNature` | 目标槽位按蛋组 + 性格 + 档位匹配；格子状态 `covered`（同格有带该性格的公）> `breedable`（带该性格、物种能出公的母 + 同账号任意公）> `missingStud`（只有上述母、账号无公）> `empty`；汇总取最差状态；达标要求无空蛋组且每格全 `covered`；多账号按首次出现顺序输出 |
| `studTargets.ts`：`describeStudTargets` | `stud_targets::{describe_stud_targets, DescribeStudTargetsInput, StudPetHit, StudTargetHit}` | 只算公个体、个体档位匹配且性格/档位命中槽位、物种可孵蛋组覆盖槽位蛋组；一只公可同时命中多个蛋组，按命中数降序并保持输入顺序；蛋组标签缺省 `"{n}组"` |
| `studMatrix.ts`：`studMatrixPickKey` / `studMatrixPetKey` / `buildStudMatrix` / `representativeOf` | `stud_matrix::{stud_matrix_pick_key, stud_matrix_pet_key, build_stud_matrix, representative_of}` + `NatureColumnGroup` / `StudMatrixPet` / `StudMatrixCell` / `StudMatrixRow` / `StudMatrix` / `BuildStudMatrixInput` | 只取当前档位槽位建行列；聚合列取槽位性格并集按出现次数降序（稳定）；候选按体重百分比降序（缺省 -1）、`|voiceDb|` 降序、账号/名字；`pickKey = 档位::蛋组::性格id>0?id:name`，`petKey` 优先 `账号|captureId` 否则 `账号|gameId|原下标`；代表个体先查已记住候选再取首位 |
| `studCandidates.ts`：`buildStudCandidates` | `stud_candidates::{build_stud_candidates, StudCandidatesInput}` + `StudGapCell` / `StudCandidate` / `StudRoute` | 缺口格已锁性格不参与权重；路线 `self`（本号方案）/ `transfer`（跨号）/ `none` 权重 `100/200/300 + 蛋组数×10 + min(公数,3)`；同一 `gameId` 本号优先、否则性格概率高者；按优先清单排名 → 权重降序 → 名字稳定排序；`petKey` / `isShiny` 按 `账号#账号内序号` 回查账号筛选后的个体。**输入**：直接读取真实 `NestPlan.pairings`（`NestPairing.father: NestPet`），无投影类型；`NestPet.voiceDb` / `medalBody` 为必填字段，映射为 `StudCandidate.voice_db` / `medal_body` 的 `Some(...)`，`weightPercent` 原样传递 |
| `nestPlan.ts` 的 `NestPet` | `nest_pet::NestPet` | 配窝、换蛋、缺口补法共用的展示/计算单元；`key` 为 `账号#账号内序号`，字段序列化形状与 TS 一致（`box` 在 Rust 字段名为 `box_`），旧 JSON 缺省字段可反序列化 |
| `gapFill.ts`：`findMotherGapFill` / `findStudGapFill` | `gap_fill::{find_mother_gap_fill, find_stud_gap_fill}` + `GapFill` / `GapRoute` / `GapRouteKind` / `AcademyParent` / `StudGapKey` | 同一悬浮窗复用到母本缺口与种公缺口：输出「本号直配 `self` + 跨号传蛋 `transfer` + 只能求助 `helpChance`」三段；母本查找顺序 `pairings` → `lowPairings` → `noRoomPairings`，`chance = 性格概率 × 出母/出公比例`（真实概率）；种公缺口匹配 `groupIds` 包含组 + 性格名 + 当前档位，概率只取性格概率（缺口格无性别比例，不乘性别层）。**输入**：母本直接接收 `&HashMap<String, MotherNestAccount>`，种公直接接收 `&[NestPlan]`，无投影类型；`MotherNestPairing` / `MotherNestTask` 的 `academy_parent: Option<String>` 按 `"mother"` / `"father"` 转成 `AcademyParent`，其它值或缺省不输出（`own` 字段序列化为 `self`） |
| `recommendedNatures.ts`：`fallbackNature` / `defaultEggNatures` / `createNaturesResolver`（无用户覆盖） | `recommended_natures::{fallback_nature, default_egg_natures, natures_resolver}` | 默认推荐优先级：图鉴烘焙好的 `eggRecommendedNatures` → 进化链最高形态的 PVP 推荐（按 `evolutionId` 聚合、排除首领形态；无推荐时取最高阶第一只）→ 种族值兜底 → 空；`fallback_nature` 判定顺序：速度 > max(物攻,魔攻)+10 → 胆小；魔攻 > 物攻 → 聪明；物攻 > 魔攻 → 固执；HP ≥ max(双防) 且 双攻×2 < 三防之和 → 沉默；否则踏实。用户覆盖表、本地存储与云同步不在内核范围 |
| `demandCriteria.ts`：`petMatchesDemand` / `findMatchingPet` / `findBreedableSupply` / `pairOptionsForEgg` / `studHatchOptions` / `findStudBreedableSupply` / `hasStockForDemand` / `hasStockForStudDemand` / `memberFreshness` / `groupFreshness` / `parseIsoToMs` 等 | `demand_criteria::{account_key_of_snapshot, matches_parent_grade, pet_matches_demand, egg_map_of, find_matching_pet, has_stock_for_demand, nature_chance_label, pair_options_for_egg, find_breedable_supply, is_stud_demand_key, egg_group_id_of_demand, stud_hatch_options, find_stud_breedable_supply, has_stock_for_stud_demand, member_freshness, group_freshness, parse_iso_to_ms}` + `DemandCriteria` / `StudDemand` / `AccountSnapshot` / `PetMatch` / `DemandPairOption` / `DemandSupply` / `StudDemandSupply` / `StudHatchOption` / `SupplyKind` / 新鲜度类型 | 空字符串 = 不挑（跳过该字段）；蛋组 `eggGameId` 负数表示 `-groupId` 种公需求；配对概率 = 性格概率 × 性别比例并支持绿窝、推荐性格覆盖、多母/多公配额与跨账号组合；现货校验区分可孵与无；新鲜度按账号的 `sourceExportedAt` 计算，`fresh_days` 默认 `FRESH_DAYS = 7`（调用方传入 `now_ms` 与阈值），取最旧有效时间；无任何账号时间 → `published=false` 且 `stale=true`，有账号但时间全无效 → `published=true`、`days=null` 且 `stale=true`；`parse_iso_to_ms` 兼容 `YYYY-MM-DD`、时区偏移、小数秒（截断到毫秒）与闰年校验，无效返回 `None` |
| `motherCriteria.ts`：`DEFAULT_MOTHER_CRITERIA` / `motherVoicesForMode` / `effectiveMotherVoices` / `matchesMotherVoice` / `matchesMotherBody` / `isQualifiedMother` / `isChainCollected` / `countQualifiedMotherChains` | `mother_criteria::{default_mother_criteria, mother_voices_for_mode, effective_mother_voices, matches_mother_voice, matches_mother_body, is_qualified_mother, is_chain_collected, count_qualified_mother_chains}` + `MotherCriteria` | 默认 大块头/小不点 × +100/-100；有 `grades` 时按目标档位模式（缺省 perfect）匹配，不再看声音/体型；无 `grades` 时按奖牌优先、无奖牌仅身高 100%/0% 兜底的孵蛋口径；`recommendedNatures` 开启时推荐列表为空即不达标；`only_mother=false` 允许公本计入收集；非 perfect 模式有效声音回退为 婉转声/粗嗓门，主动清空保持不限 |
| `motherNest.ts`：`recommendedNatureChance` / `buildMotherNestSuggestions` | `mother_nest::{recommended_nature_chance, build_mother_nest_suggestions}` + `MotherNestInput` / `MotherNestAccount` / `MotherNestPairing` / `MotherNestTask` / `MotherHelpItem` / `NatureChance` / `MotherNestPlanUsage` / `MIN_MOTHER_CHANCE` / `MIN_NATURE_CHANCE` | 返回账号首次出现顺序的 `(账号, 建议)` 列表；本号目标档位母本按蛋分组（蛋物种全集 = `eggGameId == gameId` 且可孵且出母 > 0），已有达标母本或推荐为空不建线；单方带推荐性格普通窝 30%，学院小窝 100% 且不占普通窝（仅当普通 < 60% 且学院收益 ≥ 30% 时启用）；真实概率 = 性格概率 × 出母比例；母本线优先混入缺性格种公收益，按期望值降序、同种优先、蛋名排序；普通窝不足按 `nestsNeeded` 进 `noRoomPairings`，< 30% 进 `lowPairings`；跨号传蛋遍历其他号取真实概率 ≥ 30% 的最优对（不截断 5 条）按概率、八大性格、同种排序；无法传蛋时仅对「手里已有该蛋母本」的蛋给 `helps`（含本号/最优源号配对的 `natureChances`）；`recommendedNatures=false` 只放宽母本达标，配窝仍按推荐性格挑 |
| `swapPlan.ts`：`rankSwapWishes` | `swap_plan::{rank_swap_wishes, swap_cell_key, make_coverage_cell}` + `RankSwapWishesInput` / `SwapOption` / `SwapWish` | 只把 `empty` / `missingStud` 当缺口；候选须可出公（调用方传入 `maleCapableGameIds`）、`eggGameId == gameId`、有可孵蛋组、能孵缺口性格（`chainTopNatures` 优先，缺省退回单物种推荐）；按「缺失蛋组升序 + 性格 + 档位」聚一条愿望，同 `displayName` 去重取图鉴号更小者；建议优先未拥有（按蛋 `ownedEggGameIds` 判定）→ 图鉴号小；同时计算换上该候选后能让哪些缺口格变 `covered`/`breedable`（`unlockedCells` / `unlockedCellKeys`，键 `组|性格|档位`）；排序：解锁格数 → 补组数 → 未拥有候选数 → 组键 → 性格 → 档位；最后剔除组范围被同性格同档位更大愿望完全包含的条目 |
| `nestPlan.ts`：`averageVoice` / `buildNestPlans` | `nest_plan::{average_voice, build_nest_plans}` + `NestPlanInput` / `NestPlan` / `NestPairing` / `NestSlot` / `NestPin` / `NestTier` / `CandidateOption` / `ExpectedOutcome` / `UnfilledItem` / `UnfilledReason` / `BlockedLink` / `DelegatedItem` / `DEFAULT_NEST_COUNT` / `MAX_ACADEMY_PARTNERS` | 纯函数；输入物种、owned、mode/grade、目标槽位、推荐性格解析器、已有 plan 占用与窝位几何；输出每账号方案：普通/学院候选配对带权评分（期望收益、已有窝位复用、学院小窝最多 2 个亲本位）、nest 分档与排布、阻塞连线与委托提示、未填充格及原因；借用已有 `place_greedy` / 几何检查，不产生 I/O |
| `eggWeight.ts`：`eggWeightOf` / `requiredEggWeight` | `egg_weight::{egg_weight_of, required_egg_weight}` + `EggWeightEntry` / `EggWeightKind` / `RequiredEggWeight` | 体重表从 `src/data/eggWeights.json` 在编译期 `include_str!` 内嵌并用 `OnceLock` 解析一次；名字按 `_` 第一段查表；仅「满体重 / 零体重」给目标，分别取 `max` / `min`，非有限或缺失返回 `None`；`kind` 序列化为 `max` / `min` |
| `demandStats.ts`：`completedDemandCounts` | `demand_stats::{completed_demand_counts, completed_demand_count}` + `DemandStatItem` | 只统计 `status == "done"` 且 `claimerAccountId` 非空的记录，按账号首次出现顺序输出 `Vec<(String, u32)>`（序列化形同 TS `[...map.entries()]`），未完成 / 无承接人不入表，`completed_demand_count` 查不到返回 `None` |
| `coverageTargets.ts`：`COVERAGE_NATURE_MODES` / `SHINY_NATURE_TYPES` / `SHINY_FACES` / `SHINY_EIGHT_NATURES` / `coverageNatureGroups` / `groupRecommendedNatures` / `buildDefaultFilter` / `buildCoverageSlots` | `coverage_targets::{COVERAGE_NATURE_MODES, SHINY_NATURE_TYPES, SHINY_FACES, SHINY_EIGHT_NATURES, ALL_GRADES, DEFAULT_GRADES, ALL_EGG_GROUP_IDS, coverage_nature_groups, group_recommended_natures, build_default_filter, build_coverage_slots}` + `CoverageNatureMode` / `CoverageFilter` / `NaturePoolEntry` / `ShinyNatureTypeDef` / `ShinyFaceDef`（`NatureColumnGroup` 以 `CoverageNatureColumnGroup` 别名导出避免与 `stud_matrix` 同名） | 常量与异色六类 / 四表情数据逐字对齐 TS；默认筛选：组 2..=15、推荐性格、仅大婉、单牌 `+100`；槽位展开顺序为 蛋组 → 性格（自选 / 八大全池 / 六类或表情去重并集 / 推荐映射）→ 档位，`Single` 模式只产出单牌档位，未知性格 `natureId = 0` |
| `studTransfer.ts`：`transferPairsForCells` | `stud_transfer::{transfer_pairs_for_cells}` + `TransferCell` / `StudTransferPair` | 父本口径由档位映射（非单牌时 婉转声→`+100`、粗嗓门→`-100`；单牌保留婉转声/粗嗓门），母本按有效蛋血脉分组、公本按可孵蛋组分组；每颗蛋枚举母×公，至少一方带目标性格，双亲同性格 0.6、单方 0.3；同号同蛋仅保留概率更高或同概率组数更多者；结果按 cell 输入顺序输出，空 cell 不出现，组内按概率降序 → 账号码点 → 蛋号升序 |
| `collectionPlan.ts`：`buildCollectionPlanCards` | `collection_plan::{build_collection_plan_cards, CollectionPlanStatus}` + `BuildCollectionPlanCardsInput` / `CollectionPlanMotherGroup` / `CollectionPlanMember` / `CollectionPlanCard` / `CollectionPlanDemand` / `CollectionPlanTrade` | 纯函数状态机：按计划链与本人需求圈定蛋 → 汇总已接单 / 新意向 / 已邀请 / 已发布 / 已收到 → 输出状态、中文标签与明细（`已接单 / 等待回应 / 收到新意向 / 已发布 / 已收到 / 已计划`）；`acceptedBy` 按成员表显示名去重保序，缺省「组员」；最终按状态优先级（proposal → in_progress → published → planned → received）→ 图鉴号 → 名称稳定排序 |
| `parseBackup.ts` 的 `accountKeyOf` / 快照账号键 | `account_identity::{account_key_of, backup_account_key_of_snapshot}` | `account_key_of` **不信任快照字段、按 gameId 现算**：`gameId > 0 → uid:{gameId}`，否则 `name:{accountName}`；`backup_account_key_of_snapshot` 优先快照显式 `accountKey`，缺省回退现算。注意与 `demand_criteria::account_key_of_snapshot`（始终优先快照键）区分；上窝分配 `demand_placement` 用现算口径 |
| `pendingMothers.ts`：`pendingMothersForStuds` | `pending_mothers::{pending_mothers_for_studs, PendingMother, PendingMotherInput}` | 方向固定「当前号 → 别的号」：取种公可孵蛋组并集，筛当前号母本（蛋血脉/进化形态、推荐性格、子代声音 `((父+母)/2).trunc()` ≥ 卡头、体型奖牌优先身高兜底），再按其他账号是否缺该蛋血脉蛋决定 `targets`（保序）；一只种公都没有可孵蛋组返回空，一蛋只列首只达标母本 |
| `productionLines.ts`：`buildProductionLines` / `buildProductionIndex` / `lineSuppliesTarget` / `linesSupplyTarget` / `buildLinesIndex` / `linesIndexSuppliesEgg` / `linesIndexSuppliesTarget` | `production_lines::{build_production_lines, build_production_index, line_supplies_target, lines_supply_target, build_lines_index, lines_index_supplies_egg, lines_index_supplies_target}` + `ProductionLine` / `AccountProductionLines` / `BuildProductionLinesInput` / `ProductionTarget` / `ProductionIndex` / `ProductionLinesIndex` | 产线 = 同账号内 蛋血脉 × 共同档位 × 可产性格并集：母本须为蛋物种或进化形态且同档，公本须同蛋组同档；不跨账号；性格取母本与可配公本并集去重排序；`ProductionTarget` 区分母本（指定蛋）与种公（蛋组 + 蛋物种须 `maleCapable`）；声音婉转声/+100 只配大婉小婉、粗嗓门/-100 只配大粗小粗 |
| `demandPlacement.ts`：`buildDemandPlacements` / `studPlacementOptions` | `demand_placement::{build_demand_placements, stud_placement_options, DemandPlacementInput, DemandPlacementDemand, PreferredPair, DemandTier, AcademyResident, DemandPlacementReason, StudPlacementOption, ...}` | 需求单上窝：账号身份按 gameId 现算；目标蛋或 `-groupId` 种公需求解析；候选按性格概率 → 双亲命中 → 新占窝数 → 学院住客优先，`preferredPair` 提到第一；学院小窝 1 只最多服务 2 单且只传住客性格，普通 60%/30%；先严格 1:1，第二轮才允许 1:2；每账号 11 窝，诊断 `impossible / no-mother / no-father / nature / no-room / no-data` 与中文提示；`stud_placement_options` 只保留种公单最高概率档的学院/绿窝候选并按亲本去重 |
| `motherSharing.ts`：`buildMotherCoverage` / `selectMotherSharingViews` / `isMotherResourceComparable` | `mother_sharing::{build_mother_coverage, select_mother_sharing_views, is_mother_resource_comparable, mother_resource_criteria_id_of}` + `PublishedMotherResource` / `SharedMotherAccount` / `MotherGroupMember` / `MotherCoverageRow` / `MotherSharingViews` | 目标全集只含「蛋号 == 自身且至少一个可孵蛋组」的物种，保图鉴顺序后按名称/蛋号排序；持有者按 person 计一次、来源账号按数值序保留；口径标识（模式编进 `criteriaId`）或图鉴版本不一致 = 未知，不算缺；三视图查看者不可比较时前两项为 `None`（`null`）而非空数组 |
| `studSharing.ts`：`buildStudCoverage` / `selectStudSharingViews` / `isStudResourceComparable` / `isStudMemberComparable` / `groupRowsByGroupId` / `studSlotSetIdOf` | `stud_sharing::{build_stud_coverage, select_stud_sharing_views, is_stud_resource_comparable, is_stud_member_comparable, group_rows_by_group_id, stud_slot_set_id_of, slot_key_of, fnv1a}` + `StudTargetConfig` / `StudTargetSlot` / `PublishedStudResource` / `StudGroupMember` / `StudSlotRow` / `StudSharingViews` / `StudGroupRows` | 槽位键 `groupId:natureId:grade`；目标集合 ID 为 `stud-` + FNV-1a(32 位、UTF-16 code unit) of `mode|排序后键逗号连接`；目标修订 / 模式 / 图鉴 / 摘要目标 ID 任一不一致 = 未知；`covered` 计入 holders、`breedable` 单列且不算覆盖；三视图与按蛋组升序分组同 TS |
| `suggestions.ts`：`computeStudRecommendations` / `emptyRecommendationsNote` / `studEmptyNote` / `findUncataloguedCount` | `suggestions::{compute_stud_recommendations, empty_recommendations_note, stud_empty_note, find_uncatalogued_count}` + `StudRecommendation` / `StudProgress` | 同一 `(gameId, natureName, grade)` 合并为一条并按输入顺序去重组别 / 标签；`id = gameId|natureName|grade|fillGroups.join('+')`；空态提示区分未导数据、无有效目标、全通、当前无缺口；未收录数按拥有 id 不在图鉴集合计数 |
| `eggInventory.ts`：`inventoryFromSnapshot` / `capturedEggKind` / `capturedEggSpecialCategory` / `listedMatchingEggs` | `egg_inventory::{inventory_from_snapshot, captured_egg_kind, captured_egg_special_category, obtained_at_of, can_circulate_captured_egg, listed_matching_eggs}` + `BackupEgg` / `InventorySnapshot` / `CapturedStockEgg` / `CapturedEggKind` / `CapturedEggSpecialCategory` / `EggProvenance` | 仅当实例 ID 可确定时生成库存 ID（`["uid:{gameId}","{externalEggId}"]`），不臆造身份或物种；不完整分类只增 `unresolvedCount`，不删已有库存；特殊蛋按 `isShiny` / `preciousEggType` / `specialEggConfId` / `isOrdinary` 多信号判定；来源 巢穴→self-bred、交换/赠送→external、其余→unknown；体重按蛋表判满体重/大块头等；捕获时间仅转发可解析时间串；孵化装置字段随蛋带出 |
| `coverageDetail.ts`：`describeCoverageCells` / `boxLabel` | `coverage_detail::{describe_coverage_cells, CoverageDetailInput, CoverageCellDetail, PetRef}` | 格子自带 `matched` 时直接用（空才按同组同档位从 owned 重算）；列出所有带目标性格的公个体为 `studs`，首只「母 + 目标性格 + 母方物种可出公」为 `mother`；无种公时在命中者中按账号找第一组「账号内自带性格可出公的学院亲本 + 同账号同档位异性」给 `academy_parent` / `partner`；展示名走官方名，盒子位置沿用 `box_label` |
| `collectionBinding.ts`：`bindingStateOf` / `unbindConfirmText` | `collection_binding::{binding_state_of, unbind_confirm_text, BindingState}` | 四态矩阵：已发布+勾选=已绑定，已发布+取消=将解绑，未发布+勾选=将绑定，未发布+未勾=未绑定；解绑文案 `解绑后机器人就认不到这些游戏号了：{号名顿号连接}。确定要解绑这 {n} 个号吗？` |

## TS↔Rust golden 对照

```bash
# Rust 侧回放已冻结的 expected.json 并逐项比较 JSON 结构
bash target/local-shim/cargo.sh test -p roco-domain --test golden_parity --offline
```

- 2027-01-01 全量迁移后，`gen.ts` 与 `rust/scripts/extra-golden.ts` 依赖的原 TS 领域源已删除，两份文件已改为**冻结提示脚本**（运行即报错退出）；已入库的 `expected.json` / `rust/acceptance/golden/**` 只读，不再重新生成。

- 迁移前 `gen.ts` 直接 `import` 原 TS 领域函数，生成固定输入与 TS 输出到 `tests/golden/expected.json`（现已冻结）；`golden_parity.rs` 读取同一文件，把输入反序列化为 Rust 公共类型、调用同名 Rust 函数、把结果序列化为 `serde_json::Value` 后递归比较（数字按 `f64` 语义比较，TS `undefined` / `null` 与 Rust `Option` 对齐）。
- 覆盖 21 个模块、20 条集成测试：`eggWeight` 与 `demandStats`（合一条）、`coverageTargets`、`petFilters`（13 只宠物 × 3 模式 × 10 目标档位，含声音 / 身高 / 体重 / 范围曲线）、`recommendedNatures`（10 个物种）、`studCoverage`（三账号 covered / breedable / missingStud / empty）、`demandCriteria`（配对 / 匹配 / 种公 / 新鲜度 / 跨账号）、`studTransfer`（6 组）、`collectionPlan`（7 组状态机场景）；第八阶段新增 `pendingMothers`（3 组）、`productionLines`（2 档位模式）、`demandPlacement`（2 组上窝 + 1 组种公候选投影）；第九阶段新增 `collectionBinding`（四态 + 解绑文案）、`coverageDetail`（自带头部命中 / owned 重算）、`motherSharing`（三成员、三视图）、`studSharing`（covered / breedable / unknown、三视图、按组汇总）、`suggestions`（推荐合并、空态文案、未收录计数）、`eggInventory`（实蛋 ID、异色/活动蛋、未知蛋不完整、特殊分类信号）；第十阶段新增 `shinyCollection`（异色收集全视图）；第十一阶段新增 `importDiff`（首导/追加去重、同名账号区分、无编号回退、种公/母本分组）；第十二阶段新增 `parseBackup`（抓包/家园/rawFields 清洗与体型补算）。
- 已知边界：`build_tag_index` 的标签数组顺序 Rust 按 kind.order + id、TS 按固定插入顺序（既有约定差异），未纳入 golden；名字排序仍以 Unicode 码点近似 JS `localeCompare`，golden 夹具未覆盖 ICU 排序差异（`motherSharing` 夹具特意用 ASCII 蛋名避免把排序差异混入）；`eggWeights.json` 在 Rust 编译期内嵌，更新数据后需重编。

## 生产桥接与独立对照

需要 Node 22.3+、Rust 1.84+ 和系统链接器。运行 npm run rust:bridge 生成 rust/bridge/dist/roco.node 与 roco.wasm。脚本在缺少目标库时调用 rustup target add wasm32-unknown-unknown。npm run build 的 prebuild 只生成 WASM。Vite 将它嵌入页面与开发态解析器，Electron 渲染层同样走 WASM。普通 Node 进程可加载本机 Node-API 扩展。Electron 主进程未接原生扩展。

共享调用入口 src/shared/rustBridge.js，由 rustBridge.js 的逐字行 `export const invoke = resolveBridge();` 通过 package.json imports `#roco-runtime` 选择运行时：workerd 条件加载 src/shared/rocoRuntimeWorkerd.js（静态导入预编译 roco.wasm，同步实例化，不依赖字符串编译或 Node 内置）；普通浏览器/Electron 渲染层走 Vite define 的 `__ROCO_WASM__` base64（rocoRuntimeDefault.js）；普通 Node 进程走 Node-API 扩展 rust/bridge/dist/roco.node。环境无法加载桥时 invoke 抛出 bridge-unavailable，不再回退任何 TS 实现。跨运行时输入使用 JSON，调用与 golden 由 rust/acceptance/*.test.mjs 独立核对。

运行 node --test "rust/acceptance/*.test.mjs" 独立检查两种产物。两份 golden 生成器已冻结，不再走 TS 重算；golden 文件为只读基线。图鉴、抓包和备份的数据边界可用 roco validate <catalog|capture|backup> --input @file。

## 关键决策

- **纯函数、无 I/O**：`roco-domain` 不读文件、不访问网络、不依赖运行时；所有 JSON 只在 CLI 边界用 serde 转换。这样同一内核可直接编译为 wasm / napi 模块。
- **不引入 clap / anyhow / thiserror**：依赖只有 serde + serde_json，降低供应链与编译成本；CLI 参数手写且对未知参数严格报错。
- **数值语义对齐 TS**：protobuf varint 以 `f64` 累加，避免 JS `number` 在大 64 位值上的差别；距离用 `f64::hypot`；排序使用稳定排序；`LayoutReport` / `Species` 用 camelCase 序列化保持与 TS JSON 兼容。
- **不改变旧口径**：所有规则（性别门三条、固定六维顺序、三项上限、8×8 / 17 / 24 几何常量、贪心评分「连线数最多、总距离最小」、`checkLayout` 违规分类）均按原 TS 与注释里的用户确认口径逐项移植；旧 TS 文件本轮未改。
- 桥接统一使用 rust/bridge 的 JSON 接口，roco-domain 保持纯领域实现。
- **golden 对照采用同输入结构相等**：`gen.ts` 与 Rust 测试共用一份 `expected.json`；数字按 `f64` 语义比较以规避 100 与 100.0 的序列化差异，TS `undefined` 与 Rust `None` 统一为缺省 / null；不把字节级一致作为门槛（两侧 JSON 键顺序与浮点呈现不同）。

## 增量迁移路线

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| M0 | 搭建工作区、可重复构建与测试基线（本文件所在阶段） | 已完成 |
| M1 | 纯几何 / 性别门 / 物种显示名 / 个体加成 / 蛋组单源常量 | 已完成 |
| M2 | 其余纯规则模块：`petFilters` ✅、`studPriority` ✅、`studCoverage` ✅、`studTargets` ✅、`studMatrix` ✅、`studCandidates` ✅（真实 `NestPlan` 输入）、`gapFill` ✅（真实 `MotherNestAccount` / `NestPlan` 输入，共用 `NestPet`）、`recommendedNatures` ✅、`demandCriteria` ✅、`motherCriteria` ✅、`motherNest` ✅、`nestPlan` ✅、`swapPlan` ✅、`eggWeight` ✅、`demandStats` ✅、`coverageTargets` ✅、`studTransfer` ✅、`collectionPlan` ✅、`accountIdentity` ✅、`pendingMothers` ✅、`productionLines` ✅、`demandPlacement` ✅、`motherSharing` ✅、`studSharing` ✅、`suggestions` ✅、`eggInventory` ✅、`coverageDetail` ✅、`collectionBinding` ✅、`shinyCollection` ✅（异色收集全视图）、`importDiff` ✅（批量导入差分）、`parseBackup` ✅（纯函数；文件读写仍在 TS）、`market` ✅、`homeRemote` ✅、`studResource` ✅、`motherResource` ✅、`pokedex` ✅、`backup` ✅（构建/清洗/解析/合并）、`eggWorkflow` ✅、`eggLabeling` ✅、`eggStore` ✅、`eggPatrolStock` ✅、`collectionGroups` ✅、`motherGroups` ✅；TS↔Rust golden 对照 20 条实测（21 个模块有对照）。迁移范围：`src/shared` 22 个生产文件均已迁入 `roco-domain`（含 bodySize.js→body_size；测试文件与 .d.ts 声明不迁）；剩余为 I/O、存储、UI、网络与桥接层 | 已有抽样对照，生产调用分批接入 |
| M3 | 图鉴、抓包导出和备份边界 | CLI validate 已接入 |
| M4 | WASM 与 Node-API | 两种产物已实测 |
| M5 | 调用切换、清理旧实现与 CI | 27 个函数已接，CI 配置已写，其他调用仍待迁移 |
| 不迁移 | UI 组件、IndexedDB / localStorage、云同步 Functions、Electron/Android/iOS 壳工程（保留原实现） | 范围外 |

> 第十五阶段进展（2026-12-30）：`src/shared` 的 `eggMatching`、`eggLabels`、`eggGift`、`eggMigration`、`eggWorkflow`（类型/库存/产线/autoListStock）、`eggTaskActions`（非 apply 动作）与 `eggWorkflow.applyEggAction` 全部分支，以及 `eggPatrol`、`eggParentInfo`、`eggLabeling`、`birthLog`、`eggStore`、`eggPatrolStock`、`eggLabelSync`、`eggStoreMigration`、`homePairs`、`collectionGroups`、`motherGroups` 全部已迁入 `roco-domain`；旧 TS 仍为生产路径，本轮未接桥。

### M2 的验收方式（建议）

每个模块迁入 `roco-domain` 时，把原 TS 测试里的用例与边界（空数组、缺字段、非法数字、重复项、极端坐标）逐条落到 Rust `#[cfg(test)]`；涉及迭代顺序 / 并列评分的算法必须保持数组遍历顺序，并用同一输入在 TS 与 Rust 两侧跑出逐字节一致的 JSON 作为 golden 对照，再允许调用方切换。

## 许可

与根项目一致：GPL-3.0-only。
