# style(ui): 全局样式与交互底座——侧栏滑出、搜索栏展开、按压/入场动效接入

## 改了什么

- `index.css` 接入本轮全局样式：右栏滑入滑出、按压回弹、stagger、collapse clip-path、搜索栏展开、隐藏顶栏、账号胶囊/一公二母等样式（样式总入口单文件，供各功能 PR 复用）。
- `RailLayout` / `Collection` / `MyPets` / `Coverage` 接入 `useSlidePanel`/`CollapsibleRailContext`，收起时筛选面板常驻 DOM 滑出而非卸载。
- `SearchField`/`SegmentedTabs`/`Button` 与覆盖度矩阵接入搜索展开、text-meta、按压和首屏入场。

## 为什么（对应 issue / 交接文档）

- 来源：2026-12-18 ANIM1/ANIM2、SBE1、RFIX2/RFIX3、COLL1、COVERAGE 触区/字号；回执见 `docs/汇报/回执-ANIM1/ANIM2/SBE1/RFIX2/RFIX3/COLL1`。

## 涉及的产品口径

- 横屏筛选列收起：面板滑出并保留节点；搜索框聚焦平滑展开；全局按钮按下有回弹；不影响横屏隐藏顶栏（仅竖屏生效）。

## 前置依赖

- 前置依赖：`scroll-panel-primitives-20261219`、`stagger-momentum-primitives-20261219`。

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

交互原型：docs/preview/搜索栏平滑展开-导航原型-2026-12-18.html、docs/preview/全局动效原型-2026-12-18.html（随证据目录提交）。本轮未重新采集真机前后对比 PNG；样式截图沿用项目已有基线，合入前建议在测试站复拍。

- `docs/pr/ui-shell-motion-20261219/原型-搜索栏平滑展开.html`
- `docs/pr/ui-shell-motion-20261219/原型-全局动效.html`

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`15 个代码/测试文件，+1102 / -206 行（合计 1308 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；超出原因见各 PR 说明。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S1 原语 / UI 基建）
- 分支：`EavonChan:friend/ui-shell-motion-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`15 个代码/测试文件，+1102 / -206 行（合计 1308 行；docs 证据不计）`
