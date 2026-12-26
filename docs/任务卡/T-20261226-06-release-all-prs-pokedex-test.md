---
id: T-20261226-06
title: 12-26 整体验收包：20 条已采纳 PR + 最新图鉴 复核/合并/发测试站
type: L
state: running
priority: P0
owner: lead
executor: lead（复核/合并/构建/发版）；实现见 T-20261226-01/02/03/04/05 子代理
worktree: D:\roco-build\wt-test-pr20-1226（集成/构建）；D:\roco-build\wt-lead-1220（文档/回执）
branch: test（集成分支 release/test-pr20-2026-12-26 汇合后暴露为 origin/test）
spec: docs/验收/PR采择与图鉴整体验收-2026-12-26.md；docs/验收/图鉴-Pokedex-验收清单-2026-12-26.md
prototype: 用户 2026-12-26 08:08 逐条裁决 + ask_user 答复 + 08:3x「可以，上面的我都看过了，没问题，都合了吧」
acceptance: docs/汇报/回执-发测试站-已采纳PR与图鉴-2026-12-26.md
gate: [deploy]
approval: "用户 2026-12-26：「已采纳的一起合了发test」「没问题，都合了吧」「最新的图鉴…放到测试站，我验收」「上面的内容可以整体写一份验收清单给我」。授权范围仅测试站 CF test + HK /test/；正式站/打包/D1 迁移/新密钥另需逐次授权。Q-20261225-01 B 阶段预授权测试站常规发布仍有效。"
created: 2026-12-26
updated: 2026-12-26
next_check: 2026-12-26
---

# T-20261226-06 · 全部采纳 PR + 图鉴整体验收包（只发测试站）

## 目标
在 20 条朋友 PR 全部经用户确认、图鉴按朋友实现验收的前提下，把实现子代理的分支复核合并到最新 test，完成全量相关回归、构建并发布到 CF 测试站 + 香港 `/test/`，回读两站产物一致；给用户一份整体验收清单+图鉴详单+表现图；正式站/打包/D1 不动。

## 输入分支/来源
- 批次 A：`integration/approved-prs-a-2026-12-26`（#145 #149 #150 #152 #155 #157 #163 #164）T-20261226-01
- 批次 B：`integration/approved-prs-b-2026-12-26`（#146 #147 #151 #153 #158）T-20261226-02
- 批次 C：`integration/approved-prs-c-2026-12-26`（#148 #156 #159 #160 #161 #162）T-20261226-04
- 批次 D：`integration/approved-prs-d-2026-12-26`（#154，在 B 底座）T-20261226-05
- 图鉴：`feat/pokedex-2026-12-26`（朋友 `feat/pokedex-20261225` 5 个提交重放）T-20261226-03
- 文档：origin/test docs-only 提交（任务卡/验收清单/证据），先于集成分支 base；合并顺序先 A→B→D→C→图鉴或按冲突最小调整。

## 已定范围/边界
- **只发测试站**：CF `test`（`deploy-web.mjs --branch test`）+ HK `/test/`（静态 dist-hk）；正式站 main、APK 打包、D1 迁移、新密钥、删除/覆盖不授权；不动正式产物。
- 不把待用户逐条回执当成已验收；以测试站实测为准。
- 合并前每个 PR 已由用户采择；合并按最新 test 口径保留所有效果，不删弱断言/测试；不改业务代码由 lead（冲突需要时派回子代理修正，lead 只做合并/文档）。
- 构建用干净 worktree + 复用依赖（package/lock 未改，可 junction node_modules），分别 `VITE_ANNOTATOR=1 npm run build`→CF dist，`VITE_ANNOTATOR=1 VITE_API_BASE=https://test.roco-toolbox.pages.dev npx vite build --base=/test/ --outDir dist-hk`→HK；实际哈希/大小记入回执。
- 发版前 `node tools/check-gate.mjs code`（任务/验收入口）、`check-receipt --strict`、构建日志、`deploy-web.mjs --branch test --dry-run --expect-hash <CF bundle sha256>`、`check-gate.mjs deploy --branch test --receipt <回执>`；通过后执行 CF deploy、上传 HK、回读两站 bundle sha256 + `/api/health`；正式站回读确认未变。
- 发版回执 `docs/汇报/回执-发测试站-已采纳PR与图鉴-2026-12-26.md`（含「命令+输出/改了什么/没做什么边界」、`## 交接` 9 字段、批准原话/时间、前后版本、回读哈希、风险/回滚）；`node tools/check-receipt.mjs ... --strict` exit 0。
- 本卡状态/回执/任务看板/决策/清单由 lead 维护；实现子代理不改本卡。

## 下一步
1. 收各实现分支回执并复核 diff/测试（相关范围 + 合并后全量 `npx vitest run`、`npx tsc -b`、`node tools/lint-copy.mjs`、`node scripts/design-assets.mjs --check`）。
2. 集成分支按顺序合并；若并冲突需子代理解决后将分支快进/合并到 origin/test（推送前 `git merge-tree`/gate 核对），从 test 干净构建。
3. 构建候选 → gate/dry-run/receipt → 发 CF test + HK `/test/` → 回读 → 完成回执/任务卡/验收清单更新。
4. 真实浏览器自验关键页面（图鉴 390/375/宽屏、母本分组、我的/设置等），记录证据（可放 `docs/evidence-1226/`，不进入构建业务）。

## 停止条件
任一分支回执不合格/测试失败/有未采择或无关改动/冲突无法保效果 → 不带病合；构建或部署任何检查失败 → 停并回报 lead/user，不绕过 gate 或改弱断言。正式站/打包/D1 被误触 → 立即停止并核对。
