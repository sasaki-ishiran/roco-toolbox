# T-20270101-03 · workflow-impl 实现回执

## 改了什么
- `rust/roco-domain/src/egg_workflow_apply.rs:956` 将 stock-sync / stock-backfill 共享为 apply_stock，兼容新异色活动蛋、先背包后家园、旧快照空返回、缺失标记、回填和追踪顺序。桥 `rust/bridge/src/workflow.rs` 返回结构编辑，`src/shared/eggWorkflow.ts` 保持原位修改和自动挂出返回引用。
- `egg_matching.rs:699` 支持预算、提醒及老客户端编辑保留字段，`egg_inventory.rs` 识别 420009/420056，`egg_patrol.rs:141` 按变异位掩码及 home_pets 补齐，`egg_labeling.rs:975` 返回活动蛋修复及可标注索引。原有 Rust 亲本单测构造器补两个 None 字段，断言未改。
- `pokedex.rs:539` 支持普通推荐性格和孵蛋推荐性格，筛选在归属回调后判性格，图鉴适配器按家族聚合搜索词。登记 `catalog_delta`，图鉴数据另由 catalog-impl 负责。

## 命令 + 输出
```text
node tools/check-gate.mjs code --task T-20270101-03 --strict
✓ [task-card] 任务卡有效
target/cargo-test-msvc.cmd test --offline --locked --workspace
16 + 9 + 4 + 513 + 1 + 20 = 563 passed, 0 failed
npx.cmd tsc -b
无诊断
```
红灯证据为 `target/stock-red.log`（home 排到 bag 前）和 `target/inventory-red.log`（420009 被识别为 ordinary）。首个新测试转绿见 `target/stock-green.log`，全部转绿见 `target/delta-cargo.log`。

## 边界
未改独立验收、原工作区或 test 分支。未提交、推送、打包或部署。此次只覆盖任务卡增量，历史 TS 标注推断和其他未迁移函数仍待单列。

## 交接
- task_id：T-20270101-03
- 已完成：上游 87e4c3b10 库存等增量及 Rust 测试。
- 未做：本地 test 分叉合并和发布。
- 已定决策：变更追踪由 Rust 生成，TS 按索引还原引用。
- 未决：由 lead 审阅增量覆盖范围。
- 下一步：独立验收见 workflow-qa 回执。
- 停止条件：上游样本不等价则不交付切换。
- 流程摩擦：本机无完整 SDK，使用已有 MSVC 工具链和本地导入库。
- 证据路径：target/delta-cargo.log、target/delta-tsc.log、target/delta-native.log、target/delta-wasm2.log。

## 双桥与旧云端行接入
- 本机 `target/cargo-test-msvc.cmd build --release --offline --locked -p roco-bridge`，WASM 使用 `$env:LIB="D:\Code\roco-toolbox-clone\target\zig-import-libs;$env:TEMP"` 后 `rust/scripts/cargo-msvc.cmd build --release --offline --locked -p roco-bridge --target wasm32-unknown-unknown --target-dir target/delta-wasm`，产物复制到 rust/bridge/dist。日志见 target/delta-native.log、target/delta-wasm2.log。
- Native 手动核对：预算 999/1000 边界、已完成禁止开启提醒、发布、编辑保留及清空、变异 9、孵蛋性格、混合家园背包顺序和异色分类共 10 项通过。
- QA 首轮上游 217/218，见 `target/workflow-qa-green.log`。补接 `src/ui/plan/eggStoreView.ts:55–59` 的旧云端蛋纯数据读入口，无快照时也走 normalizeKnownEggCompat 与 healAutoLabeledActivityEggs。
```text
node scripts/build-rust-bridge.mjs --check
Rust bridge artifacts OK: rust/bridge/dist/roco.wasm, rust/bridge/dist/roco.node
```
- 补接后上游原版 8 文件 218/218 通过（target/workflow-qa-final.log）。旧本地套件 165/194，29 个失败集中于旧版图鉴和自动标注（target/workflow-qa-local.log）。未修改旧断言。
