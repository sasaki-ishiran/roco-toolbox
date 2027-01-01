# T-20261222-08 百叶切换改为卡片级翻转

- state: review
- executor: impl-blinds-card（D7 临时执行，登记于 docs/会话台账.md）
- worktree: `.wt-blinds-card-1222` / `feat/blinds-card-2026-12-22`（基线为 T-07 最新代码）
- 来源: 用户 2026-12-22 10:25「百叶切换动画好卡，翻转叶片的时候会清屏，屏幕抽搐，后面的页面也没显示出来。再者我要的时候，对应的卡片位置翻转，不要切割卡片。」
- 取代: T-20261222-02 的整页竖条切片方案（`.blinds-blind` / 整页克隆按 strip 裁切）不再保留。

## 目标

把「动效 → 翻页效果 → 百叶切换」的切换动画改成**逐张卡片在原槽位翻转**：
1. 切换时新页立即成为 live 内容并始终可见（`.blinds-content` 不得整体 `opacity: 0`），不出现整屏空白、抽搐或后一页不显示。
2. 旧页/新页**不再按竖条切割**：不生成 `.blinds-blind` 竖条、不做 `left: -k*w` 整页克隆裁切；每张卡片以完整的旧卡/新卡为前后面，在新卡所在槽位做 3D 翻转。
3. 保持「百叶」的列波浪观感：同一竖列卡片同时翻转，列与列之间错峰；逐张卡片按新槽位定位，不改变卡片尺寸和位置。
4. 性能优先：只克隆每张卡本体（最多 30 个槽位 × 2 面），不克隆整页/整网格到多条竖条；动画结束立即清理覆盖层、隐藏标记与 will-change。
5. 保留现有 API 行为：`swapKey` 变化触发；`blindsswap` 冒泡事件 `{from,to}` + `onSwap` 每次完成派发一次；半途再切先提交上一轮；减少动态 / `html[data-motion='off']` / 无 WAAPI / 尺寸为 0 / 异常时直接切到新页且新页可见。

## 非目标

- 不改「滚动翻页」模式的卡片翻转（`ScrollPageTurn`）、不改设置里三选一的选项/文案/存储键 `roco.pageTurn`。
- 不改分页、数据、卡片布局、材质样式；不改 `SimulatedBackpack.tsx` 的页面切换逻辑（除非仅为传稳定选择器，默认不需要）。
- 不再支持 `strip` 参数切割页面；`strip` 可保留为兼容占位但不参与切片。

## 白名单

- `src/ui/primitives/BlindsSwap.tsx`（重写）
- `src/ui/primitives/BlindsSwap.test.tsx`（按新口径更新）
- `src/ui/SimulatedBackpack.blinds.test.tsx`（按新口径更新）
- `src/index.css`（仅替换/新增 `.blinds-*` 区块，不碰其它规则）
- `docs/汇报/回执-仿真背包百叶切换卡片级重做-2026-12-22.md`（新）

## 已定实现口径

- 槽位选择器默认 `.sim-page-grid > *, .sim-standard-grid > *`；`getSnapshotBeforeUpdate` 在 DOM 更新前抓旧卡片克隆与相对 `.blinds-stage` 的 rect，`componentDidUpdate` 抓新卡片 rect；只对旧/新同序号都能测到有效尺寸的槽位做翻转。
- 新槽位为空占位（`.sim-card-empty` / `.sim-standard-empty`）时不创建翻转卡（最后一页 5 只宠物 + 25 空格只翻 5 张）；旧槽为空 → 新槽为卡片仍逐卡翻转（prev 回前一页翻满 30 张）。
- 覆盖层 `position:absolute; inset:0; z-index:60; pointer-events:none`，挂在 stage 内；每个翻转卡 `position:absolute` 定位到新槽位 rect（相对 stage），`perspective:1000px`；内层 `transform-style:preserve-3d` + `backface-visibility:hidden` 的前面（旧卡克隆）与背面（新卡克隆，`rotateY(180deg)`）。
- 克隆隔离：去 `id`/`data-testid`/`autofocus`，`aria-hidden`+`inert`，`pointer-events:none`，铺满槽位（width/height 100%），移除 `data-blinds-flipping` 与内联 visibility。
- 翻转期间只隐藏正在翻转槽位的新 live 卡片（如 `visibility:hidden` 或 `opacity:0` 的专用属性），其余卡片与新页始终可见；结束/异常/直切/卸载时恢复全部 live 卡片。绝不隐藏 `.blinds-content`。
- 动画默认：`duration=420ms`、`stagger=36ms`（可被 props 覆盖）、`easing='cubic-bezier(0.4, 0, 0.2, 1)'`；延迟 = 新槽位按其 `left` 归一化后所在列序号 × stagger（同列同延迟，从左到右递增），关键帧 `perspective(1000px) rotateY(0deg) → rotateY(-180deg)`，`fill:'both'`；全部 finished 或兜底 timeout 后清理并派发一次。
- 半途再切：先提交上一轮（取消动画、清层、恢复 live 卡片、派发上一轮事件），再用快照的旧目标卡片作为新正面起新一轮。
- 减少动态判定：每次现读 `prefers-reduced-motion: reduce` 或 `document.documentElement.getAttribute('data-motion') === 'off'`，任一命中直接切换。
- 旧 `.blinds-blind/.blinds-overlay` 竖条规则可删除或替换为 `.blinds-card*` 规则；保留 `.blinds-stage/.blinds-content` 作为包裹（默认可见、不隐藏）。

## 验收命令

```bash
node ../node_modules/vitest/vitest.mjs run src/ui/primitives/BlindsSwap.test.tsx src/ui/SimulatedBackpack.blinds.test.tsx src/ui/SimulatedBackpack.test.tsx src/ui/SimulatedBackpack.scrollTurn.test.tsx
node ../node_modules/typescript/bin/tsc -b
node ../tools/lint-copy.mjs
node ../tools/check-receipt.mjs --strict docs/汇报/回执-仿真背包百叶切换卡片级重做-2026-12-22.md
```

真实浏览器（lead 合入后用 5173）：动效 → 翻页效果 → 百叶切换，回到仿真背包点下一页/上一页/页码，确认逐卡翻转、无竖条切片、无整屏空白、新页从开始就可见、无 pageerror。

## 下一步

1. 子代理在 `.wt-blinds-card-1222` 先更新测试为失败（断言无竖条、逐卡槽位、内容始终 opacity 不为 0、列错峰、事件/直切/连点），再重写实现。✅
2. 回执 + 验证通过后 lead 合入主工作区并做 5173 Playwright 复核、回写 docs、回复用户。✅

## Lead 复核与合入（2026-12-22 10:40）

- 分支 `feat/blinds-card-2026-12-22` 提交 `2943d4347`（`fix(backpack): flip individual cards in blinds page turn`）；主工作区合入源文件 + CSS `patch -p1`，5173 已热更。
- 复跑：`npx vitest run src/ui/primitives/BlindsSwap.test.tsx src/ui/SimulatedBackpack.blinds.test.tsx src/ui/SimulatedBackpack.test.tsx src/ui/SimulatedBackpack.scrollTurn.test.tsx` → 4 files / 76 passed；`npx tsc -b` exit 0；`node tools/lint-copy.mjs` 存量 8 新增 0；`node tools/check-receipt.mjs --strict docs/汇报/回执-仿真背包百叶切换卡片级重做-2026-12-22.md` 合格。
- 5173 Playwright（844×390，`.dsh-tmp/verify-blinds-card.mjs`，结果 `.dsh-tmp/blinds-card-run.log`、截图 `.dsh-tmp/blinds-card-shots/`）：初始 30 卡、0 覆盖层；翻页中 160ms 覆盖层 30 张 `.blinds-card`、flipping 30、`.blinds-blind` 0、`.blinds-clone` 0、content `style.opacity=''` computed 1、overlay/stage rect 105,15,442,335 对齐、首卡 rect 与新槽完全相等、前后克隆 aria-hidden+inert、0 testid/0 id、front 旧页「测试甲精灵1」/back 新页「测试甲精灵31」；播完覆盖层 0、事件 1；连点两次（120ms 间隔）中途 overlay 5（末页新槽仅 5 张非空卡），播完事件 3 条、页码到 4/4；从末页点上一页中途 overlay 30（旧空槽→新卡全翻），播完事件 4 条、3/4；全程 `pageErrors=[]`（console 仅既有 React duplicate key `collection` 警告）。
- 未 commit/push 到远端；主工作区仍保留其它会话未提交改动。

## 停止条件

- 需要改动白名单外业务文件、或需要改验收口径才能通过 → 停下回报 lead。
