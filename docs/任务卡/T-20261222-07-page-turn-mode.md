---
id: T-20261222-07
title: 翻页效果三选一（滚动翻页 / 百叶切换 / 关闭）并入动效设置
type: M
state: review
priority: P0
owner: lead
executor: impl-page-turn（D7 登记子代理）
worktree: D:\Code\roco-toolbox-clone\.wt-page-turn-1222
branch: feat/page-turn-mode-2026-12-22
acceptance: docs/验收/翻页效果三选一-验收用例-2026-12-22.md
gate: [ui, code]
approval: "用户 2026-12-22 09:41「不对，翻页开关你只做了开关按钮，我做了百叶切换和滚动翻页。」；09:43 自定义答复「放进动效开关里，三选一」"
created: 2026-12-22
updated: 2026-12-22
next_check: 2026-12-22
---

# T-20261222-07 · 翻页效果三选一（滚动翻页 / 百叶切换 / 关闭）

## 目标
- 把已实现的两种效果——滚动翻页（T-03 + T-06 卡片级翻转）与百叶切换（T-02 BlindsSwap）——都接入主工作区，并放进「我的 → 设置 → 动效」弹窗内，作为「翻页效果」三选一：滚动翻页（默认）/ 百叶切换 / 关闭。
- 删除设置列表顶部单独的行内「滚动翻页」开关（`settings-scroll-page-turn` / `scroll-page-turn-toggle`）；动效弹窗原有的 完整/轻柔/关闭 三档保持不变。
- 三选一偏好持久化并即时生效；关闭时回到原单页按钮翻页、无动画；同一时刻只启用一种效果。

## 非目标
不新增其它设置入口/行；不改材质/主题/动效三档口径；不改卡片内容布局/数据/筛选；不改 ScrollPageTurn 卡片翻转与 BlindsSwap 内部参数；不新增依赖；不打包/发版/commit/push。

## 白名单（实现阶段）
- `src/ui/scrollPageTurnPreference.ts`（扩展为三选一偏好 + 保留旧导出兼容）
- `src/ui/scrollPageTurnPreference.test.ts`
- `src/ui/profile/sections/SettingsSection.tsx`
- `src/ui/profile/sections/SettingsSection.scrollPageTurn.test.tsx`（更新为动效弹窗三选一）
- `src/ui/SimulatedBackpack.tsx`
- `src/ui/SimulatedBackpack.scrollTurn.test.tsx`
- `src/ui/SimulatedBackpack.blinds.test.tsx`（从 T-02 worktree 复制，需按三选一模式适配）
- `src/ui/SimulatedBackpack.test.tsx`（只允许等价适配/追加，不改弱旧断言）
- `src/ui/primitives/BlindsSwap.tsx`、`src/ui/primitives/BlindsSwap.test.tsx`（从 T-02 worktree 复制，一般不改）
- `src/index.css`（仅追加 T-02 的 `.blinds-*` 区块；不破坏 `.scroll-page-turn*`/`.scroll-card-flip*`）
- `docs/汇报/回执-翻页效果三选一-2026-12-22.md`
- 禁止：`docs/验收/`、任务卡状态、其它业务组件、依赖与发版脚本

## 已定决策
- 用户 2026-12-22 09:43 自定义答复：「放进动效开关里，三选一」。
- 偏好键 `roco.pageTurn`，值 `'scroll' | 'blinds' | 'off'`，默认 `'scroll'`；旧键 `roco.scrollPageTurnOff === '1'` 且未写新键时迁移为 `'off'`；写入新键时移除旧键；非法值回退默认。事件 `roco-page-turn-change`，订阅同时监听 `storage`。
- 兼容旧导出：`scrollPageTurnEnabled()` = `readPageTurnMode() === 'scroll'`；`setScrollPageTurnEnabled(true/false)` 映射 `'scroll'/'off'`；`subscribeScrollPageTurn` 仍可用，避免旧测试/调用断。
- 动效弹窗：在「完整 / 轻柔 / 关闭」选项下方加分隔与标题「翻页效果」，三个选项按钮 testid `page-turn-option-scroll`（滚动翻页）/ `page-turn-option-blinds`（百叶切换）/ `page-turn-option-off`（关闭）；`aria-pressed`、`data-selected`、选中态样式与现有选项一致；点击即写入偏好并更新 state，不关闭弹窗。
- 渲染互斥：`main[data-page-turn="scroll|blinds|off"]`。
  - scroll：`<ScrollPageTurn>` 保持 T-06 卡片级翻转，全部页挂载在 track；
  - blinds：单页内容包在 `<BlindsSwap swapKey={`${activeAccount}|${activePage?.key ?? '∅'}|${standardCards ? 'standard' : 'card'}`}>`，不渲染 `ScrollPageTurn`；按钮/页码/±10 直接 setPageIndex；切账号同帧复位第一页；首屏 stagger 沿用 `useFirstScreenStagger`（trigger 含 page.key）；
  - off：原单页 `.sim-page-scroll`，不包 `BlindsSwap`，按钮/页码直接切页，无动画。
- BlindsSwap 触发与兜底沿用 T-02（600ms/70ms/48px、clone 隔离、减少动态直接提交、事件 `blindsswap`）。
- 模式切换即时生效：已挂载时切换立即重渲染对应模式；保留当前页码（越界则 clamp）；切到 scroll 时 ScrollPageTurn 以 activeIndex 对齐滚动位置；切离 scroll 时清掉翻转/滚动状态；无重复网格/无两个效果同时播放。
- 基线：`feat/card-flip-2026-12-22@e346ae1d4`（含 T-06 卡片翻转与 T-03 设置开关）；T-02 的 BlindsSwap 从 `.wt-blinds-swap-1222` 复制进本 worktree。

## 验收命令
- `node tools/check-gate.mjs ui --test-url "https://test.roco-toolbox.pages.dev/" --annotator --acceptance docs/验收/翻页效果三选一-验收用例-2026-12-22.md --approval "用户 2026-12-22 09:43「放进动效开关里，三选一」"`
- Vitest：`ScrollPageTurn.test.tsx`、`SimulatedBackpack.scrollTurn.test.tsx`、`SimulatedBackpack.blinds.test.tsx`、`SimulatedBackpack.test.tsx`、`scrollPageTurnPreference.test.ts`、`SettingsSection.scrollPageTurn.test.tsx`、`SettingsSection.test.tsx`、`BlindsSwap.test.tsx`
- `npx tsc -b`、`node tools/lint-copy.mjs`
- 主工作区合入后 5173 真实浏览器（模式三选一、滚动卡片翻转、百叶页片、关闭直切、刷新持久化）

## 未决
- 待实现与验证；T-03 设置开关文档/验收中的旧行内开关口径在合入后标注被本条取代。

## 下一步
1. 实现子代理在 `.wt-page-turn-1222` 先红后绿实现并交回执。
2. lead 复核 diff、合入主工作区、跑测试与 5173 Playwright，回写 T-03/T-06/T-07/T-05 文档并交付。

## 停止条件
需改白名单外文件 / 需改验收或弱化断言 / 需新依赖或发版 → 停并回报 lead。
