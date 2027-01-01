---
id: T-20261222-04
title: 材质应用到全站卡片与控件
type: M
state: running
priority: P0
owner: lead
executor: impl-material-all（D7 登记子代理）
worktree: D:\\Code\\roco-toolbox-clone\\.wt-material-all-1222
branch: feat/material-all-2026-12-22
spec: docs/方案/材质与动效-方案-2026-12-22.md
prototype: docs/prototypes/material-motion-2026-12-22.html
acceptance: docs/验收/材质应用到全站卡片与控件-验收用例-2026-12-22.md
gate: [ui, code]
approval: "用户 2026-12-22 08:53「材质要加到各个控件，卡片上」"
created: 2026-12-22
updated: 2026-12-22
next_check: 2026-12-22
---

# T-20261222-04 · 材质应用到全站卡片与控件

## 目标
用户 2026-12-22 08:53「材质要加到各个控件，卡片上」：让 `html[data-material]` 五档材质（无/高斯模糊/液态玻璃/亚克力/哑光纸感）从弹窗扩展到全站卡片与控件表面（看板/家园/收集/换蛋/我的/设置/弹窗内按钮、输入、页签、分段控件、行、筹码等），五档在卡片和控件上均有可感知且可断言的差异。

## 非目标
不改色板/字号/圆角/布局；不改材质 token 语义与设置入口；不做 SVG 折射/WebGL/新依赖；不新增界面；不打包/发版/push；不改验收断言。

## 已定决策
- 材质只改表面质感（背景/模糊/描边/高光/阴影），不改语义色与布局。
- 通过 `themes.css` 末尾的材质消费层统一覆盖中性底卡片与控件，避免逐组件改 JSX；整页容器/纯文字按钮不套材质。
- 基线：主工作区材质改动尚未 commit，实现 worktree 基于 `feat/material-motion-2026-12-22@357df5c96`；lead 用 `git apply` 合回主工作区。
- 实现子代理 D7 登记；先写失败测试再实现。

## 白名单（实现阶段）
- `src/ui/theme/themes.css`
- `src/index.css`（仅材质高光/按压相关规则）
- `src/ui/theme/themeStore.test.ts`、新增 `src/ui/theme/materialCoverage.test.tsx`
- `docs/汇报/回执-材质应用到全站卡片与控件-2026-12-22.md`
- 禁止：`docs/验收/`、本任务卡状态、`package.json`、发版脚本、其他业务组件

## 验收命令
- `node tools/check-gate.mjs ui --test-url "https://test.roco-toolbox.pages.dev/" --annotator --acceptance docs/验收/材质应用到全站卡片与控件-验收用例-2026-12-22.md --approval "用户 2026-12-22 08:53「材质要加到各个控件，卡片上」"`
- 实现阶段：相关 Vitest（themeStore + materialCoverage）、`npx tsc -b`、`node tools/lint-copy.mjs`、5173 Playwright 页面实测（5 材质 × 卡片/控件计算样式 + 截图）

## 未决
- 待实现与验收。

## 下一步
1. 实现子代理在 `.wt-material-all-1222` 先红后绿实现并交回执。
2. lead 合入主工作区，跑测试与 5173 浏览器实测，回写回执/任务卡/会话台账并交付用户。

## 停止条件
需要改验收断言 / 需要改色板布局 / 需要新依赖或发版 → 停并回报 lead。
