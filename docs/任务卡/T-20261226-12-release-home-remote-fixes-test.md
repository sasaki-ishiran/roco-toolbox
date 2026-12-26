---
id: T-20261226-12
title: 测试站发版：远程家园异色解析 + home/info 补齐远程三维
type: M
state: running
priority: P0
owner: lead
executor: lead（复核/合并/构建/发版）；实现 remote-home-shiny（T-10）、remote-home-bonus（T-11）
worktree: D:\roco-build\wt-test-fixes-1226（集成/构建）
branch: origin/test（集成提交 d1db9bbd → docs → push fast-forward）
spec: docs/任务卡/T-20261226-10-remote-home-shiny.md；docs/任务卡/T-20261226-11-home-info-bonuses.md
prototype: 不改界面布局；数据解析 + 远程合成宠物字段补齐
acceptance: docs/验收/远程家园三维补齐-验收-2026-12-26.md；docs/验收/家园卡片异色头像-验收-2026-12-26.md；发版回执 `docs/汇报/回执-发测试站-远程家园异色与三维-2026-12-26.md`
gate: [deploy]
approval: "用户 2026-12-26 10:46 报「怎么加油海葵还是原色，而且这个没资质三维」；12:03 在带配额/计费说明的选项中明确选择『接入 home/info 补齐三维（推荐）』，接受每次有效巡查每账号多 1 次上游调用。授权修复合入并只发测试站；正式站/打包/D1 迁移不动。"
created: 2026-12-26
updated: 2026-12-26
next_check: 2026-12-26
---

# T-20261226-12 · 远程家园异色 + 三维 测试站发版

## 范围
- **T-10 远程异色**：分支 `fix/remote-home-shiny-2026-12-26@d66b0b29`（代码 `3a6f53ee`）已合入集成；`PatrolParent.mutationName` 解析自 `scene-info` 的 parents / `home_pets` 兜底，`homeRemote.syntheticPetOf` 按包含「异色」判定 `isShiny`，远程-only 配窝卡/母本详情显示 `icon_yise.png`。无新增上游调用。
- **T-11 远程三维**：分支 `feat/remote-home-bonuses-2026-12-26@c3e9151d`（代码 `ffa4186f` 覆盖 `46a1b73e`）已合入集成；`functions/_lib/homeInfo.ts` 调 `home/info?wait_ms=20000`（timeout 25s）、按 `pet_gid` 匹配 `attribute_info` 六维 `talent_add_value` 取前 3 个正值；`eggPatrol.ts` 每个有效 scene-info 成功后额外占 1 个配额再调一次；失败/202/坏 JSON/配额不足跳过不破坏巡查；旧 `scene_json` 合并保留同 petId 旧三维；`homePairs.ts` rc 上报覆盖时也保留旧三维；`homeRemote.syntheticPetOf` 映射 `individualBonuses` → 家园卡三格显示真实加成。
- 集成 worktree `D:\roco-build\wt-test-fixes-1226` 当前 `d1db9bbd`；全量根测试、functions 全量（232 tests）、tsc/lint 在收尾验证中。提交 docs 后推送 `origin/test` 并构建 CF test + HK `/test/`；仅测试站。回读 bundle 哈希/大小、两站 200/health、正式站未动；部署后服务端需等下一轮巡查把现有 `scene_json` 补齐（旧缓存无新字段），发版后如实告知用户。
- 验收：用户等下一轮巡查后刷新测试站家园：未匹配本机背包的加油海葵/远程-only 异色卡显示异色头像和真实三维；有本机匹配仍本机优先；无数据/上游失败保留旧或占位不伪造；T-07/问题25 表单回归保持。
- 回滚：上一版 CF test `3632aece` / `index-C-tn_Jzc.js`（源 `0cbcdc19`）；上一版 HK `/test/` `ok-0cbcdc19` tar `dist-hk-test-0cbcdc19.tar.gz`。

## 下一步
1. 全量根测试绿后写/更新发版回执（真实测试输出、构建源 commit、bundle sha/size）。
2. strict receipt → gate deploy → dry-run hash → CF deploy → HK tar/upload/exec → 两站+正式回读。
3. 回填回执/验收/任务卡状态/决策；告知用户：需等下一轮服务端巡查（最长约 30 分钟）并刷新家园；三维补齐会多 1 次上游调用/配额。
