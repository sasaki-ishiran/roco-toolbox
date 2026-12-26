---
id: T-20261226-02
title: 已采纳 PR 批次 B：收集 hooks/筛选/面板（#146 #147 #151 #153 #158）
type: L
state: running
priority: P0
owner: lead
executor: pr-approved-b（opencode-go/deepseek-v4.1-flash 子代理）
worktree: D:\roco-build\wt-pr-batch-b-1226
branch: integration/approved-prs-b-2026-12-26
spec: docs/汇报/PR巡查-2026-12-25.md
prototype: 用户已按 2026-12-26 08:08 / ask_user 答复采择；画面细节沿用各 PR 现有说明/测试
acceptance: docs/验收/PR采择与图鉴整体验收-2026-12-26.md
gate: [code]
approval: "用户 2026-12-26 08:08：146纯优化合理、147合理、151合理、157纯优化；ask_user 答复：153/158采纳；已采纳的一起合了发test。"
created: 2026-12-26
updated: 2026-12-26
next_check: 2026-12-26
---

# T-20261226-02 · 已采纳 PR 批次 B（共享补丁组）

## 目标
把用户已明确采纳的 5 条重叠 PR 在**最新 `origin/test@0c57b2a5`** 上合并成一条集成分支：`#146 #147 #151 #153 #158`，**保留全部效果且不丢任何一方**。

## 输入 refs（已 fetch 本地）
- `origin/pr/146` f6fba6aa：收集汇总/母本候选 hooks 缓存与稳定引用；slidePanel 过渡延后到 rAF、支持销毁取消；8 files
- `origin/pr/147` fc286b62：材质标记 `data-mat=egg`、下拉面板 class、FilterAccordion 组名不截断、layoutFlip 尊重 flip 关闭；8 files
- `origin/pr/151` 8354900b：盒位文案 `N盒N行N列`/盒外精灵、横屏卡标签与身高体重同行、myPetsFilterStore 测试重置；8 files
- `origin/pr/153` df83a186：翻页面板细节、slidePanel/layoutFlip 进一步修正、FilterAccordion 组名完整显示 + 测试；6 files
- `origin/pr/158` 32d0b6a8：看板母本缺口按需加载并缓存、右栏开合偏好新键 v2、横屏右栏列槽；3 files

## 重叠点（合并时逐一确认保留双方）
- #146 与 #153 都改 `primitives/slidePanel.ts`（及测试/css）：#146 的 rAF 延后恢复/销毁取消 + #153 的展开态定位/布局细节必须同时成立，不能简单选一方。
- #147 与 #153 都改 `FilterAccordion.tsx` / `layoutFlip.ts`：#147 的材质/下拉/组名+flip 开关和 #153 的组名完整/展开细节合并，保留不截断、flip 关闭不动画、布局行为。
- #147 与 #151 都改 `myPetsFilterStore.ts`：#147 的 UI 状态细节与 #151 的 cardLabel 测试重置都要保留。
- #146 与 #158 都改 `useMotherSuggestions.ts`：#146 的缓存/稳定引用与 #158 的 `enabled` 按需加载/不误算都要保留；#158 的 Dashboard 右栏行为独立。
- #151 的 PetCard/PetList 与 #147 其它文件；#153 的测试新增 vs #146 测试等待 rAF：用最新断言兼容，不能删弱断言。

## 做法与边界
- 独立 worktree `D:\roco-build\wt-pr-batch-b-1226`，分支 `integration/approved-prs-b-2026-12-26`，基于最新 `origin/test@0c57b2a5`（开工可 fetch 核对）。
- 逐条 `review-pr.mjs <ref>`；重放/合并对应 PR 提交；冲突按「最新 test 已确认口径 + 两 PR 合理效果都保留」解决；禁止整文件 ours/theirs 覆盖；不改包/依赖/不部署/不合并 test/不写 GitHub/不改任务卡验收文档。
- **不做**待确认的 #148/#154/#156/#159/#160/#161/#162（#154 也动 useMotherSuggestions，但未批准，不要带）。
- 写回执 `docs/汇报/回执-PR批次B集成-2026-12-26.md`（真实输出、逐 PR 是否原样/冲突改法、测试与边界、`## 交接` 9 字段），`check-receipt --strict` 通过；commit + push `origin/integration/approved-prs-b-2026-12-26`。
- 重点验证：#146/#158 缓存逻辑不会产生 stale 结果或死循环；#147/#153 的过滤器组名/翻页关闭动效正常；#151 测试隔离/盒位文案正常；已有测试不删弱。

## 验收命令（最低）
- 运行涉及及相邻测试：`useCollectionSummary`/`useCoverageSlots`/`useMotherSuggestions`/`useSwapWishes`/`slidePanel`/`layoutFlip`/`FilterAccordion`/`HomeDemandPlacements`/`EggDemandCard`/`EggGroupCard`/`InlineSelect`/`InlineMultiSelect`/`PetCard`/`PetList`/`boxPosition`/`myPetsFilterStore`/`Dashboard` 等（以实际文件为准，全部相关测试通过；若可全量 `npx vitest run` 一次则记录）。
- `npx tsc -b`；`node tools/lint-copy.mjs`；`check-receipt --strict`；`git diff --stat`。
- 若出现语义冲突无法兼顾：停下回报 lead，不硬选一方。

## 已定边界
本批只 5 条已采纳 PR；Pokedex 另卡。部署由 lead 统一。

## 停止条件
冲突需要改变产品口径/删弱断言/带入未批准文件，或无法同时保留两 PR 行为 → 停下回报。
