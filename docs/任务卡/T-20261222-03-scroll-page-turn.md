---
id: T-20261222-03
title: 仿真背包页面切换滚动翻页（Scroll page turn）
state: review
owner: lead
executor: impl-scroll（D7 临时执行，登记于会话台账）
acceptance: node node_modules/vitest/vitest.mjs run src/ui/primitives/ScrollPageTurn.test.tsx src/ui/SimulatedBackpack.scrollTurn.test.tsx src/ui/SimulatedBackpack.test.tsx
next_check: 2026-12-22
---

# T-20261222-03 仿真背包页面切换滚动翻页

## 目标
- 仿真背包多页时，在 `.sim-page-scroll` 滚动区实现「滚动翻页」：每页 sticky 贴顶、高=滚动区高，z-index 按页序递减，轨道高=页数×页高。
- 第 i 页进度 `p = clamp((scrollTop − i×页高)/页高, 0, 1)`，普通动态下 `transform: perspective(1400px) rotateY(-p×150deg)`，正面压暗 `p×45%`；正面/纸背面各一层，`backface-visibility:hidden`；不存动画状态，滚回即翻回。
- 键盘：滚动区可聚焦；ArrowUp/Down、PageUp/PageDown、Home/End 一次一页；「上一页/下一页/页码/±10」走同一条 `goTo` 路径（减少动态 `behavior:'auto'`）。
- 只有当前页与正在露出的下一页可读/可聚焦，其余 `inert` + `aria-hidden="true"`。
- 减少动态：不转、不压暗，`p>=0.5` 直接 `visibility:hidden` 换下一页，滚回恢复。
- 保留原有内容、6×5 30 格布局、`data-testid`、分页窗口/±10 规则、首屏 stagger；脚本未接管或异常时内容可见。
- 增补（用户 2026-12-22 08:22「加上」）：在「我的 → 更多与设置」列表新增「滚动翻页」开关，默认开启、localStorage 持久化；关闭后仿真背包回到原单页按钮翻页，重新开启恢复滚动翻页。

## 非目标
- 不改卡片信息结构、不新增可见控件/入口、不改其它页面/后端、不新增依赖、不打包/部署/commit/push。

## 白名单
- `src/ui/primitives/ScrollPageTurn.tsx`（新增）
- `src/ui/primitives/ScrollPageTurn.test.tsx`（新增）
- `src/ui/SimulatedBackpack.tsx`
- `src/ui/SimulatedBackpack.scrollTurn.test.tsx`（新增）
- `src/ui/SimulatedBackpack.test.tsx`（只允许追加，不改既有 17 条断言）
- `src/ui/scrollPageTurnPreference.ts`（新增，偏好读写）
- `src/ui/scrollPageTurnPreference.test.ts`（新增）
- `src/ui/profile/sections/SettingsSection.tsx`（新增「滚动翻页」开关行）
- `src/ui/profile/sections/SettingsSection.scrollPageTurn.test.tsx`（新增）
- `src/index.css`（仅追加 `.scroll-page-turn*` 样式）
- `docs/汇报/回执-仿真背包滚动翻页-2026-12-22.md`（回执）
- 本任务卡状态/交接由 lead 回写

## 已定决策
- 参考实现按用户给的 https://donglang.linter.top/effects/scroll-page-turn.md：sticky 页 + 轨道、scrollTop 现算进度、纸背面 `rotateY(180deg)` + backface hidden、`is-turned` 减少动态、inert/aria-hidden 仅 index 与 index+1。
- 原语 `ScrollPageTurn`（forwardRef）：
  - props：`pages: readonly ReactNode[]`、`activeIndex`、`onIndexChange(index)`、`resetKey`（账号）、`className`、`ariaLabel`、`turn=150`、`perspective=1400`、`shade=45`、`pageTestId?`。
  - handle：`goTo(index): boolean`（已接管且≥2 页时滚动并返回 true；未接管返回 false 由父组件直接切页）、`index()`。
  - 渐进接管：`clientHeight<=0` 或 `pages.length<2` 时只渲染 `pages[activeIndex]`（旧单页结构，不加 `.is-ready`，不建 track），保证既有 jsdom 测试与脚本未执行时内容可见；测得高度>0 后加 `.is-ready` 渲染 track + 全部页。ResizeObserver 可用时监听高度变化，缺失时退回 window resize。
  - 页高用 CSS 变量 `--spt-page-height`（px，由测得 clientHeight 写入），轨道高 `calc(var(--spt-pages) * var(--spt-page-height))`；每页 `height: var(--spt-page-height)`，不依赖容器查询。
  - `update()` 每次从 `scrollTop/clientHeight` 现算所有页 p、index；普通动态写 transform 与 `--spt-dim`；减少动态清空 transform/dim 并切 `.is-turned`；按 index 设置 inert/aria-hidden。
  - `goTo` 用 `scrollTo({top: target*pageHeight, behavior: reduce?'auto':'smooth'})`，减少动态后立即 `update()`；`scrollTo` 缺失/抛错则设 `scrollTop` 并 `update()`。
  - 键盘监听挂在滚动区 `onKeyDown`；忽略 `a/button/input/textarea/select/[contenteditable]` 上的按键。
  - `resetKey` 变化时 `scrollTop=0` 并 `update()`。
- 父组件 `SimulatedBackpackView`：
  - 抽出单页内容渲染函数，多页时生成 `pages` ReactNode 数组（每页保留原 `data-testid`/`data-page`/`aria-label`/`data-stagger-grid`）；无数据仍渲染原 `.sim-page-empty`。
  - stagger 宿主固定在首屏位置（只给第 0 页挂，trigger/key 为 `${activeAccount}|${standardCards ? 'standard' : 'card'}`，不含页码）：首屏/切账号/切标准卡时播一次，翻页不重播、新当前页不逐张淡入；翻页时 `finishStaggerAnimations` 收尾第 0 页仍在跑的入场动画，滚回完整可见（2026-12-22 浏览器复核发现原「当前页重挂重播」导致翻页后页面只显示第一行，已修正并更新 AC-SPT-09）。
  - `goToPage(next)`：先调 `scrollTurnRef.current?.goTo(target)`；返回 false（未接管）时走原 `setPageIndex` + `setChipStart` 同步切页。
  - `onIndexChange`：`setPageIndex(index)` + 同样的 chip 窗口滑动逻辑。
  - `ScrollPageTurn` 传 `resetKey={activeAccount}`、`activeIndex={safePageIndex}`、`className={`sim-page-scroll${standardCards?' sim-page-scroll-standard':''}`}`。
  - 页脚仍按 `activePage`/`safePageIndex` 渲染，不改任何 testid。
- CSS 追加在 `src/index.css` 末尾：`.scroll-page-turn.is-ready` 滚动属性、`.scroll-page-turn__track`、`__page`（sticky/top0/高 var/left center/backface hidden/will-change）、`__front`（absolute inset0/backface hidden/::after 黑色遮罩 opacity var(--spt-dim,0) pointer-events none）、`__back`（absolute inset0/rotateY(180deg)/backface hidden/纸色 #f3f1ec）、`__page.is-turned { visibility:hidden }`、`:focus-visible` 轮廓、隐藏 live 区域。
- 减少动态每次 `update` 读 `matchMedia`（缺/抛错按 false），并监听 change 事件（兼容 addListener）。
- 验收用例见 `docs/验收/仿真背包滚动翻页-验收用例-2026-12-22.md`（lead 写，实现不得修改）。
- 设置开关（2026-12-22 增补）：偏好模块 `src/ui/scrollPageTurnPreference.ts`，键 `roco.scrollPageTurnOff`（缺省/`'0'`=开启，`'1'`=关闭）；`scrollPageTurnEnabled()`、`setScrollPageTurnEnabled(enabled)`、`subscribeScrollPageTurn(listener)`（自定义事件 + `storage` 事件）；`localStorage` 不可用时默认开启且不崩。SettingsSection 在「外观画风」后新增开关行 `settings-scroll-page-turn` / `scroll-page-turn-toggle`（`role="switch"`、`aria-checked`、文案 已开启/已关闭，样式对齐使用统计开关）。SimulatedBackpack 订阅偏好：关闭时不渲染 `ScrollPageTurn`，按原单页结构渲染当前页并保留原 stagger/按钮切页；开启时恢复滚动翻页并保持当前页。

## 验收命令
```bash
node node_modules/vitest/vitest.mjs run src/ui/primitives/ScrollPageTurn.test.tsx src/ui/SimulatedBackpack.scrollTurn.test.tsx src/ui/SimulatedBackpack.test.tsx src/ui/scrollPageTurnPreference.test.ts src/ui/profile/sections/SettingsSection.scrollPageTurn.test.tsx src/ui/profile/sections/SettingsSection.test.tsx
npx tsc -b
node tools/lint-copy.mjs
node tools/check-receipt.mjs --strict docs/汇报/回执-仿真背包滚动翻页-2026-12-22.md
```

## 下一步
- 等用户验收；用户确认前不合并/不发版/不 commit/push。验收后按 lead 流程合并分支并清理临时文件。

## 停止条件
- 需改白名单外文件、需新增依赖、或验收口径冲突时停下回报 lead。
- 测试/tsc 无法通过且 2 轮无进展时停下回报。

## 现状
- 2026-12-22 07:50 实现完成并复核通过：分支 `feat/scroll-page-turn-2026-12-22`，基于 `origin/test` 64f5903f0。
- 自动化（lead 复跑）：vitest 3 文件 55 passed（ScrollPageTurn 23、SimulatedBackpack 17、scrollTurn 15）；`tsc -b` exit 0；`lint-copy` 存量 8 新增 0；`check-receipt --strict` 合格；既有 `SimulatedBackpack.test.tsx` 17 条未改。
- 真实浏览器（844×390 Playwright，`docs/汇报/滚动翻页-浏览器复核-2026-12-22.json`；截图复核后已清理）：4 页滚动、0.3h/0.5h/0.62h/h/1.5h/2h 的 transform/dim/inert/页码、滚回、键盘、按钮、标准卡、切账号、减少动态、375 宽均通过，`pageErrors=[]`，无横向溢出。详见验收文档第四节。
- 2026-12-22 08:22 用户增补「加上」设置开关；08:29 lead 独立复跑：vitest 6 文件 81 passed（scrollPageTurnPreference 8、SettingsSection.scrollPageTurn 5、SettingsSection 10、ScrollPageTurn 23、SimulatedBackpack 17、scrollTurn 18）；`tsc -b` exit 0；`lint-copy` 存量 8 新增 0；`check-receipt --strict` 合格。
- 2026-12-22 08:33 lead 真实浏览器复核设置开关（844×390，`docs/汇报/滚动翻页-设置开关-浏览器复核-2026-12-22.json`，14 项全过，`pageErrors=[]`）：默认开启；设置行在「外观画风」后，`role=switch`、`aria-checked` 正确；关闭写 `roco.scrollPageTurnOff='1'`、文案「已关闭」，仿真背包回原单页模式、next/页码/prev 直接切页且 `scrollTop=0`；刷新后保持关闭；再开启清键、文案「已开启」，恢复滚动翻页并滚到 02；刷新后保持开启。AC-SPT-11/12/R7 已改「已验证」。
- 未做：commit/push、合并、打包、部署。

## 交接
- task_id: T-20261222-03
- 已完成: 滚动翻页原语 + 仿真背包集成 + 设置开关（`scrollPageTurnPreference.ts`、`SettingsSection.tsx`、`SimulatedBackpack.tsx` 订阅）+ 81 条测试（含既有 27 条保留）+ 回执 + 真实浏览器复核（滚动翻页 4 页/减少动态/375 宽 + 设置开关 14 项）；stagger 翻页重播缺陷已修复。
- 未做: commit/push、合并、打包、部署；用户验收设置开关。
- 已定决策: 参考实现按用户链接；stagger 固定在首屏位置、翻页不重播；减少动态按参考 p>=0.5 隐藏；设置开关放「外观画风」之后、行内 `role=switch`、默认开启、键 `roco.scrollPageTurnOff`、关闭回原按钮翻页。
- 未决: 用户是否验收设置开关；竖屏下仿真入口仍在精灵背包搜索框右侧（既有布局，不在本任务范围）。
- 下一步: 等用户验收设置开关；用户确认前不合并、不 commit/push；确认后按 lead 流程合并并清理临时文件。
- 停止条件: 用户要求改动超出白名单或新增依赖时停下回报。
- 流程摩擦: 无；开发页被 magic annotator 的 `#ma-root` 遮挡，浏览器验证脚本需先隐藏该节点。
- 证据路径: `docs/汇报/回执-仿真背包滚动翻页-2026-12-22.md`、`docs/验收/仿真背包滚动翻页-验收用例-2026-12-22.md`、`docs/汇报/滚动翻页-浏览器复核-2026-12-22.json`、`docs/汇报/滚动翻页-设置开关-浏览器复核-2026-12-22.json`。

## 后续变更（2026-12-22 T-20261222-06 / T-20261222-07 取代）
- 整页 rotateY 翻页已被用户新口径「每个卡片翻转，而不是整个页面翻转」取代：滚动模式改为逐张卡片翻转（T-06），滚动过半翻页/键盘/按钮/减少动态口径沿用。
- 设置里的行内「滚动翻页」开关已被取代：并入「我的 → 更多与设置 → 动效」弹窗的「翻页效果」三选一（滚动翻页 / 百叶切换 / 关闭，键 `roco.pageTurn`）；旧键 `roco.scrollPageTurnOff='1'` 迁移为关闭模式（T-07）。
