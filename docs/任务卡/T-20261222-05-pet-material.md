---
id: T-20261222-05
title: 精灵卡与配窝卡消费材质
type: M
state: review
priority: P0
owner: lead
executor: impl-pet-material（D7 登记子代理）
worktree: D:\Code\roco-toolbox-clone\.wt-pet-material-1222
branch: feat/pet-material-2026-12-22
spec: docs/方案/材质与动效-方案-2026-12-22.md
acceptance: docs/验收/精灵卡与配窝卡消费材质-验收用例-2026-12-22.md
gate: [ui, code]
approval: "用户 2026-12-22 09:26「精灵卡片/配窝卡片也加上材质」"
created: 2026-12-22
updated: 2026-12-22
next_check: 2026-12-22
---

# T-20261222-05 · 精灵卡与配窝卡消费材质

## 目标
用户 2026-12-22 09:26「精灵卡片/配窝卡片也加上材质」：让性别底色/语义底色的精灵卡与配窝卡也消费 `html[data-material]` 五档材质（无/高斯模糊/液态玻璃/亚克力/哑光纸感），与全站卡片观感一致，同时保留性别边框/底色线索与配窝左侧色条。

## 非目标
不改色板/字号/圆角/布局/卡片信息；不改材质 token 语义与设置入口；不改弹窗/动效逻辑；不做 SVG 折射/WebGL/新依赖；不新增界面；不打包/发版/commit/push；不改验收断言。

## 已定决策
- 只追加材质消费层规则，不逐组件改 JSX；覆盖 `.pet-card-inventory`、`.pet-card-portrait`、`.pet-card-std`/`.sim-std-card`、`[data-testid="breed-pet-card"]`、`[data-testid="home-demand-parent"]`。
- 卡片应用 `background: var(--surface-bg)`、`backdrop-filter/ -webkit-backdrop-filter: var(--surface-filter)`、`box-shadow: var(--surface-shadow)`；不覆盖 `border-color`，保留粉/蓝性别边框；`HomePairCards` 的 inline `borderLeftColor` 保留。
- `none` 档不追加规则，保留原始实底/性别底色；`matte` 无模糊、暖色纸感；深色 editorial/doorline 跟随现有 token。
- 基线：主工作区 T-20261222-04 材质消费层改动尚未 commit；实现 worktree 从主工作区复制 `src/ui/theme/themes.css` 与 `src/ui/theme/materialCoverage.test.tsx` 作为基线，lead 合回主工作区时只摘取本任务增量。
- 实现子代理 D7 登记；先写失败测试再实现。

## 白名单（实现阶段）
- `src/ui/theme/themes.css`
- `src/ui/theme/materialCoverage.test.tsx`
- `docs/汇报/回执-精灵卡与配窝卡消费材质-2026-12-22.md`
- 禁止：`docs/验收/`、本任务卡状态、`package.json`、发版脚本、其他业务组件、`src/index.css`/`portrait-card.css`（如确需改动先回报 lead）

## 验收命令
- `node tools/check-gate.mjs ui --test-url "https://test.roco-toolbox.pages.dev/" --annotator --acceptance docs/验收/精灵卡与配窝卡消费材质-验收用例-2026-12-22.md --approval "用户 2026-12-22 09:26「精灵卡片/配窝卡片也加上材质」"`
- 实现阶段：`npx vitest run src/ui/theme/themeStore.test.ts src/ui/theme/materialCoverage.test.tsx`、`npx tsc -b`、`node tools/lint-copy.mjs`、5173 Playwright 页面实测（仿真背包/收集/看板 × 五档计算样式 + 截图）

## 未决
- 待实现与验收。

## 下一步
1. 实现子代理在 `.wt-pet-material-1222` 先红后绿实现并交回执。
2. lead 合入主工作区，跑测试与 5173 浏览器实测，回写回执/任务卡/会话台账并交付用户。

## 停止条件
需要改验收断言 / 需要改色板布局或 JSX / 需要新依赖或发版 → 停并回报 lead。
