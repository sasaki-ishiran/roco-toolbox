---
id: T-20261226-01
title: 已采纳 PR 批次 A：集市/工具/页面与动效（#145 #149 #150 #152 #155 #157 #163 #164）
type: L
state: running
priority: P0
owner: lead
executor: pr-approved-a（opencode-go/deepseek-v4.1-flash 子代理）
worktree: D:\roco-build\wt-pr-batch-a-1226
branch: integration/approved-prs-a-2026-12-26
spec: docs/汇报/PR巡查-2026-12-25.md
prototype: 用户已按 2026-12-26 08:08 消息逐条采择；UI 口径引用各 PR 现有 PR 说明/截图
acceptance: docs/验收/PR采择与图鉴整体验收-2026-12-26.md
gate: [code]
approval: "用户 2026-12-26 08:08 / ask_user 追问答复：145/149/150/152/155/157 采择，163 流程优化可采纳，164 纯 bug 修复可采纳；153/158 采纳，161 看表现；已采纳的一起合了发 test。"
created: 2026-12-26
updated: 2026-12-26
next_check: 2026-12-26
---

# T-20261226-01 · 已采纳 PR 批次 A

## 目标
把用户已明确采纳的 8 条朋友 PR 在**最新 `origin/test@0c57b2a5`** 上重放为一条可复核集成分支：`#145 #149 #150 #152 #155 #157 #163 #164`。只重放合理的产品改动，不带无关旧分支快照/证据图。

## 输入 refs（均已 fetch 到本地）
- `origin/pr/145` 9ec22beb（companion 形态排除蛋组收集；数据）
- `origin/pr/149` f8a2a453（组件级动效开关+全站涟漪；10 代码文件，用户已豁免规模但要求关注性能）
- `origin/pr/150` 10329adb（Home 刷新移入账号卡标题行、右栏加生蛋记录）
- `origin/pr/152` cf235d2f（竖屏四列卡等比材质与标题自适应）
- `origin/pr/155` 257c1ec1（教程进入精灵背包自动收起筛选栏）
- `origin/pr/157` a5e65e36（配对卡/种公堆栈/筛选栏响应式边界）
- `origin/pr/163` e608ee30（设计资产检查/跨平台指纹；含 scripts/design-assets.mjs、测试与设计资产 docs 登记）
- `origin/pr/164` dbcc0238（集市批量上架重复提交/401零写入；含 ShelfRetry 测试；**排除 docs/pr/market-listing-1225 截图证据**）

## 做法与边界
- 独立 worktree：`D:\roco-build\wt-pr-batch-a-1226`，分支 `integration/approved-prs-a-2026-12-26`，从最新 `origin/test` 建立（当前 0c57b2a5；开工前可 fetch 确认无新 test）。
- 逐条 `review-pr.mjs <ref>` 记录；重放/合并对应 PR commit（优先摘取该 PR 自己的提交，不带朋友旧基线）。遇到冲突：保留最新 test 已确认口径 + PR 合理改动，两者都要满足；不要用 `--strategy=ours/theirs` 整文件覆盖。
- **不重放**待用户确认的 #148/#154/#156/#159/#160/#161/#162；不动 `docs/pr/**` 证据图（若 PR 带入请从集成分支移除，不进入 test）。
- #149 用户要求关注性能：复核动效开关只控制既有有限过渡/动画，无新增常驻 rAF/无限循环；跑 useGlobalMotionEffects/useMotionComponentOn/SegmentedControl/Ui 等既有相关测试并汇报；不为此改设计。
- #163 是流程/工具优化（design-assets 检查从失败→通过）；保留其设计资产 docs/registry 修正，不改材质实现。
- #145 仅数据规则+测试；#155 教程收起是临时/后续整体教程整改的先行项。
- 不改任务卡/验收文档/其他白名单；不改 package.json/lockfile/依赖；不构建/不部署/不合并 test/不打包/不写 GitHub。
- 先复核实现；在集成分支先跑相关测试再全量相关模块；提交（可多提交或一条集成提交）；写 `docs/汇报/回执-PR批次A集成-2026-12-26.md`（真实命令输出、冲突解决、采择项、未做边界、`## 交接` 9 字段），`node tools/check-receipt.mjs ... --strict`；push 到 `origin/integration/approved-prs-a-2026-12-26`。回传分支 SHA、commit、逐 PR 采择状态、验证输出、未做项。

## 验收命令（最低）
- 对每个涉及模块跑对应 Vitest 文件（至少覆盖改动文件全部相关测试；全量 `npx vitest run` 可跑一次若预算允许，至少在回执写实际跑了哪些）。
- `npx tsc -b`；`node tools/lint-copy.mjs`；`node scripts/design-assets.mjs --check`（#163 后应 exit 0）。
- `node tools/check-receipt.mjs docs/汇报/回执-PR批次A集成-2026-12-26.md --strict`。
- git diff --stat 与 merge-tree 检查；不改弱断言。若某 PR 无法无修改重放或需口径决定：停下回报 lead，不带病硬合。

## 已定边界
用户已采择这 8 条；#159 等未采择项不在本批。测试站部署由 lead 统一做。本批不包含 Pokedex（另卡 T-20261226-03/lead 合并）。

## 停止条件
需要改用户未批准的产品口径、必须把 PR 越界到未采纳文件、无法在不删弱断言下通过测试、发现 #149 新增常驻性能热点 → 停下回报。
