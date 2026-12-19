# fix(ui): 账号胶囊、卡片几何/蛋组浮窗与我的页视觉基准 v3

## 改了什么

- 账号入口统一：`AccountFilterBar` 使用 `.dashboard-rail-account-caret`，`SimAccountSwitch` 复用精灵背包账号胶囊（名字 + (1/N) + 箭头 + rail-account-popover）。
- 卡片：`PetCardLayout` 补 `pet-card-number-placeholder` testid；`PetCard` footer 账号名不再 truncate，本地字号以 WIP 为准；新增窄卡几何回归测试 `petCardNarrowGeometry.test.ts`。
- `EggGroupTile` 浮窗宽度 <260px 自动两列、>=260 三列，修复「巨灵组 (30)」计数被省略；附单测。
- 我的页：`CapturePanels` 停止按钮文案可配（移动/安卓壳「停止采集」）、`CollectNearbySection` 手动停止出口与小分段 min-h-6、`QuickEntriesSection` 签到字号到 text-meta。

## 为什么（对应 issue / 交接文档）

- 来源：2026-12-18 ACCT/ACCT2/ACCT3/ARROW1/CARD4/RFIX3、2026-12-19 COLLFIX1；回执 `docs/汇报/回执-ACCT*`、`回执-ARROW1`、`回执-COLLFIX1`。

## 涉及的产品口径

- 账号胶囊两态等高不跳；卡片窄屏不再裁字头/计数不省略；移动端采集运行中可手动停止；仅局部视觉/触区调整，不改变数据口径。

## 前置依赖

- 前置依赖：`ui-shell-motion-20261219`（CSS 样式）；`PetCard.tsx`/`PetCard.test.tsx` 以本地版本为准（上游 RV-98/103 新增断言未保留）。

## 验证

本批 PR 从本地合并结果拆出；完整分支 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 上实测：

```text
$ npx tsc -b
（无输出）
EXIT=0
```

尝试运行 `npx vitest run ...` 时，Vitest 启动前即失败：

```text
failed to load config from vite.config.ts
Error: spawn EPERM
    at ChildProcess.spawn (node:internal/child_process:458:11)
    at ensureServiceIsRunning (node_modules/esbuild/lib/main.js:1975:29)
```

原因：当前执行环境禁止 Node `child_process` 启动子进程，esbuild 服务无法启动。**测试未运行、未验证**；本拆分分支未单独复跑 tsc/vitest，前置依赖见上。

## 界面变更

现有参考：docs/preview/账号名裁字头复现-2026-12-18.html（交互复现页）；静态前后图沿用 docs/pr/cards-typography-1215 的 390 竖屏前后对照（基线截图，非本次新拍）。

- `docs/pr/ui-cards-profile-polish-20261219/cards-before-390-mother.png`
- `docs/pr/ui-cards-profile-polish-20261219/cards-after-390-mother.png`
- `docs/pr/ui-cards-profile-polish-20261219/账号名裁字头复现.html`

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`12 个代码/测试文件，+374 / -73 行（合计 447 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；超出原因见各 PR 说明。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S4 精灵库与导入）
- 分支：`EavonChan:friend/ui-cards-profile-polish-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`12 个代码/测试文件，+374 / -73 行（合计 447 行；docs 证据不计）`
