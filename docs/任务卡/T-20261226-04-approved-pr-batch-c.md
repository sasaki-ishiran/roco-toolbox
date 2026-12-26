---
id: T-20261226-04
title: 追加已采纳 PR 批次 C（#148 #156 #159 #160 #161 #162）
type: M
state: running
priority: P0
owner: lead
executor: pr-approved-c（opencode-go/deepseek-v4.1-flash 子代理，D7 登记）
worktree: D:\roco-build\wt-pr-batch-c-1226
branch: integration/approved-prs-c-2026-12-26
spec: 用户 2026-12-26 08:08 对 20 条 PR 的逐条裁决 + 08:3x「可以，上面的我都看过了，没问题，都合了吧」
prototype: 各 PR 改后图/说明已给用户看过（#154 对比图由 lead 另附）；用户本轮明确采择全部
acceptance: docs/验收/PR采择与图鉴整体验收-2026-12-26.md
gate: [code]
approval: "用户 2026-12-26 08:3x：『可以，上面的我都看过了，没问题，都合了吧』——#148/#154/#156/#159/#160/#161/#162 全部由待确认转为采纳。"
created: 2026-12-26
updated: 2026-12-26
next_check: 2026-12-26
---

# T-20261226-04 · 追加已采纳 PR 批次 C（6 条，不含 #154）

## 目标
用户已确认全部查看过的表现图没问题、都合了。把 #148/#156/#159/#160/#161/#162 在最新 `origin/test` 上重放成一条可复核集成分支提交（#154 另卡 T-05，需等 B 批 #146/#158 底座的母本 hooks 后做）。

## 输入 refs（共享 git 对象，已 fetch）
- `origin/pr/148`（feat 6692a88d 等）：看板配窝卡布局平铺/堆叠：新增 `src/ui/nestCardLayoutStore.ts`、`SettingsSection` 设置项、`NestPlanCard` 竖屏堆叠启用；含大量作者 docs/pr 截图——**只摘产品代码/测试，不带 `docs/pr/**` 作者证据截图**。
- `origin/pr/156` 76ed3e80：StudMatrix 缩放测量不再挂载同步读 `clientWidth` 强制回流，改 ResizeObserver 回调；只改 `src/ui/StudMatrix.tsx`；现有测试 15/15。
- `origin/pr/159` c2ace0fa：ImportPanel 导出“更多”折叠区常驻 DOM、平滑折叠可收起；改 `ImportPanel.tsx` + 测试。
- `origin/pr/160` 10f23198：只加 `CollectNearbySection.test.tsx`（移动端停止采集/桌面壳停止并保存 20 条）。
- `origin/pr/161` 9e61f9b0：只新增 `src/ui/dashboardWideCards.test.ts`（宽屏配窝卡收起态样式合同 3 条）。
- `origin/pr/162` cb7701d3：ProfileHeader 账号名按钮最小高度 24px 触区 + 测试。

## 边界
- worktree `D:\roco-build\wt-pr-batch-c-1226`，分支 `integration/approved-prs-c-2026-12-26`，基于最新 origin/test。
- 逐条 `review-pr.mjs <ref>`；只重放各 PR 自己的合理改动；不带 #148 的 docs/pr 截图/证据，不带旧基线无关修改；不改任务卡/验收文档/AGENTS。
- 与已采用 PR 可能相邻但通常不同文件；若与最新 test 有冲突按最新 test 口径+本 PR 效果保留双方，不删弱断言，不 ours/theirs 整文件覆盖。
- 不修改 #154 相关 MotherView/useCollectionSummary/useMotherSuggestions/useMotherCriteria；不碰 A/B/图鉴文件（本批不应需要）；不部署/不合并 test/不打包/不写 GitHub；只 push 本分支。
- 写回执 `docs/汇报/回执-PR批次C集成-2026-12-26.md`（逐 PR 状态、真实验证输出、边界、`## 交接` 9 字段），`check-receipt --strict` 通过，提交并推送分支。

## 验证
- 相关 Vitest 全部（至少 nestCardLayoutStore/NestPlanCard/Dashboard/SettingsSection/SettingsSection.motionComponents/StudMatrix/ImportPanel.dev-import/CollectNearbySection/ProfileHeader/dashboardWideCards 等）；#156 关注无新增强制同步布局；#160/#161 纯测试不改界面。
- `npx tsc -b`、`node tools/lint-copy.mjs`、`node tools/check-gate.mjs code --task T-20261226-04`、`check-receipt --strict`。
- 回传分支、commit SHA、逐 PR 状态、测试/tsc/lint 输出摘要、回执路径、未决风险。测试通过不等于用户已验收。

## 停止条件
需要改用户未批口径、无法保留双方/测试断言、发现无关改动或依赖缺失 → 停下回报。
