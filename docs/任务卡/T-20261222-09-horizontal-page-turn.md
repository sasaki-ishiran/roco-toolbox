# T-20261222-09 仿真背包翻页改为左右横向

- state: review
- executor: impl-hpage（D7 临时执行，登记于 docs/会话台账.md）
- worktree: `.wt-hpage-1222` / `feat/hpage-2026-12-22`（基线 T-08 `2943d4347`）
- 来源: 用户 2026-12-22 10:49「方向错了，不应该是上下，而是左右」。

## 目标

1. 「滚动翻页」模式从**上下纵向滚动**改为**左右横向滑动/横滚**翻页：滚动容器 `overflow-x: auto; overflow-y: hidden; overscroll-behavior-x: contain; touch-action: pan-x`；轨道横向排列 `width = pages × pageWidth`；页 `position: sticky; left: 0; width: var(--spt-page-width); height: 100%`；`--spt-page-width` 取滚动区 `clientWidth`。
2. 进度/页码一律按横向：`index = clamp(round(scrollLeft / pageWidth), 0, n-1)`，`p = clamp((scrollLeft - i*pageWidth)/pageWidth, 0, 1)`；**沿用 T-08 基线：不做整页 rotateY/压暗/`--spt-dim`/`is-turned`，翻转只发生在卡片级 WAAPI**；`goTo(index)` 用 `scrollTo({ left: target*pageWidth, behavior: reduce ? 'auto' : 'smooth' })`（无 scrollTo/抛错回退 `scrollLeft` 并 update）；初始化/重开/resetKey 对齐 `scrollLeft`。
3. 键盘改为左右：`ArrowRight` / `PageDown` / `Space` 下一页，`ArrowLeft` / `PageUp` / `Shift+Space` 上一页，`Home` 0、`End` 末页；**不再响应** `ArrowDown`/`ArrowUp`；仍忽略页内 a/button/input/textarea/select/[contenteditable] 与 alt/ctrl/meta。
4. 卡片翻转带方向：前进（新页号 > 旧页号）关键帧 `perspective(1000px) rotateY(0deg) → rotateY(-180deg)`；后退（新页号 < 旧页号）`rotateY(0deg) → rotateY(+180deg)`；逐卡槽位覆盖层、420ms、错峰 24ms、清理/降动态/减少动态/事件等既有口径不变。
5. 设置里「翻页效果 · 滚动翻页」说明改为「左右滑动翻页，卡片逐张翻转」；仿真背包 `ariaLabel` 改为「仿真背包页面，按左右方向键或左右滑动翻页」。
6. 减少动态 / `data-motion='off'` 保持不翻转（无覆盖层/无 WAAPI）、goTo 即时；可读/可聚焦仍沿用 T-06/T-08 基线：**仅当前页**（其余页 `inert` + `aria-hidden` + 隐藏）；账号切换/resetKey 回 `scrollLeft=0`。

## 非目标

- 不改「百叶切换」卡片级翻转（T-08）、不改设置三选一存储键/默认值 `scroll`、不改分页/数据/材质/布局、不改旧 T-03 文案以外的流程。
- 不把整个页面变成横向滚动（仅 ScrollPageTurn 滚动区内部横滚，页面本身不得出现横向溢出）。

## 白名单

- `src/ui/primitives/ScrollPageTurn.tsx`
- `src/ui/primitives/ScrollPageTurn.test.tsx`
- `src/ui/SimulatedBackpack.tsx`（仅 ariaLabel 文案）
- `src/ui/SimulatedBackpack.scrollTurn.test.tsx`
- `src/ui/profile/sections/SettingsSection.tsx`（仅 PAGE_TURN_OPTIONS 说明文案）
- `src/ui/profile/sections/SettingsSection.scrollPageTurn.test.tsx`（仅相关断言）
- `src/index.css`（仅 `.scroll-page-turn*` 区块与 `@keyframes spt-card-flip` / `--spt-flip-end`）
- `docs/汇报/回执-仿真背包横向翻页-2026-12-22.md`（新）

## 已定技术口径

- `ScrollPageTurn` 的 `height` state 改名/改义为 `width`（或保留变量名但存 clientWidth），`ready = width > 0 && n >= 2`；根 style `--spt-pages`、`--spt-page-width`（px）。
- CSS track：`display:flex; flex-direction:row; width:calc(var(--spt-pages)*var(--spt-page-width)); height:100%`；page：`position:sticky; left:0; top:auto; flex:0 0 auto; width:var(--spt-page-width,100%); height:100%`；`.is-ready` 用 `overflow-x:auto; overflow-y:hidden; overscroll-behavior-x:contain; touch-action:pan-x;`。CJK 注释同步改为横向。
- 卡片翻转方向通过 `startFlip(oldIndex,newIndex,list)` 内 `dir = newIndex > oldIndex ? -1 : 1`，WAAPI keyframes 生成 `rotateY(0deg) → rotateY(${dir*180}deg)`；CSS `.scroll-card-flip__inner` 用 `--spt-flip-end` 或保持默认 `-180deg`，JS 设置；测试断言 prev 为 `+180deg`。
- jsdom 测试需 mock `clientWidth`、`scrollLeft`、`scrollTo({left})`（旧测试 mock clientHeight/scrollTop/top 全改）；保留原有 27+ 条行为覆盖并新增左右键/上下键忽略/prev +180/横向滚动断言。

## 验收命令

```bash
node ../node_modules/vitest/vitest.mjs run src/ui/primitives/ScrollPageTurn.test.tsx src/ui/SimulatedBackpack.scrollTurn.test.tsx src/ui/SimulatedBackpack.blinds.test.tsx src/ui/SimulatedBackpack.test.tsx src/ui/profile/sections/SettingsSection.scrollPageTurn.test.tsx
node ../node_modules/typescript/bin/tsc -b
node ../tools/lint-copy.mjs
node ../tools/check-receipt.mjs --strict docs/汇报/回执-仿真背包横向翻页-2026-12-22.md
```

真实浏览器（lead 合入后 5173）：仿真背包默认滚动翻页模式下，`scrollLeft` 控制页码、向右滑/ArrowRight 进下一页、向左滑/ArrowLeft 回上一页；页面无纵向滚动（scrollHeight == clientHeight）、无横向页面溢出；prev 卡片翻转为 +180、next 为 -180；设置说明与 ariaLabel 已更新；无 pageerror。

## 停止条件

- 需要改动白名单外业务文件或改变验收口径 → 停下回报 lead。
- 若测试发现组件外其它模块也依赖纵向 scrollTop（如 SimulatedBackpack 的 goToPage/index 同步），必须回报 lead 再扩白名单。

## Lead 复核与合入（2026-12-22 11:07）

- 子代理 `impl-hpage` 完成 7 个源/测试文件 + 回执，未 commit/push；lead 复核 diff 后合入主工作区（源文件/测试复制、`src/index.css` 的 `.scroll-page-turn` 区块整体替换为 worktree 版本），5173 已热更。
- 复跑：`node node_modules/vitest/vitest.mjs run src/ui/primitives/ScrollPageTurn.test.tsx src/ui/SimulatedBackpack.scrollTurn.test.tsx src/ui/SimulatedBackpack.blinds.test.tsx src/ui/SimulatedBackpack.test.tsx src/ui/profile/sections/SettingsSection.scrollPageTurn.test.tsx` → 5 files / 89 passed（ScrollPageTurn 32、scrollTurn 27、blinds 8、SimulatedBackpack 17、SettingsSection.scrollPageTurn 5）；`node node_modules/typescript/bin/tsc -b` exit 0；`node tools/lint-copy.mjs` 存量 8 新增 0；`node tools/check-receipt.mjs --strict docs/汇报/回执-仿真背包横向翻页-2026-12-22.md` 合格。
- 5173 Playwright（844×390，脚本 `.dsh-tmp/verify-hpage.mjs`，结果 `.dsh-tmp/hpage-results.json`，截图 `.dsh-tmp/hpage-shots/`）：初始/0.4 页 scrollTop=0、scrollLeft=177、页码 `sim-backpack-page-0`、无 `.scroll-card-flip`、页 inline transform 空且无 `--spt-dim`；0.6 页 → 页码 page-1、30 张 `.scroll-card-flip`、首卡 animationName `spt-card-flip` 420ms cubic-bezier(0.4,0,0.2,1) both、`--spt-flip-end:-180deg`、keyframes 终点 `perspective(1000px) rotateY(-180deg)`，播完覆盖层 0；0.4 页返回 → page-0、30 张、`--spt-flip-end:180deg`、keyframes 终点 `rotateY(180deg)`；键盘 ArrowDown/ArrowUp 后 scrollLeft 177/scrollTop 0/页码不变；ArrowRight→scrollLeft=442 page-1；ArrowLeft→0 page-0；End→1326 page-3；Home→0 page-0；下一页按钮→442 page-1；切测试乙→scrollLeft=0、3 页、track 1326。计算样式 `overflow-x:auto; overflow-y:hidden; touch-action:pan-x;`，根 442×335、track 1768×335、4 页 sticky left0 top auto、x 105/547/989/1431、y 15、w442 h335、z-index 4/3/2/1；仅当前页可见可读（其余 inert+aria-hidden+hidden）；`scrollHeight=335=clientHeight`、文档 `scrollWidth=844=clientWidth`；设置说明「左右滑动翻页，卡片逐张翻转」；`pageErrors=[]`（console 仅既有 React duplicate key `collection` 警告）。
- 未 commit/push、未发版。
- 减少动态浏览器复核：context `reducedMotion:'reduce'` 下 0.6 页直接切 page-1 且无 `.scroll-card-flip`/动画/页 transform；ArrowRight 884 page-2、ArrowLeft 442 page-1、下一页按钮 884 page-2；`pageErrors=[]`（`.dsh-tmp/hpage-reduce-results.json`）。
