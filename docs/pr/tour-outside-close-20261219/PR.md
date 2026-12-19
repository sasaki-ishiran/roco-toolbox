# fix(tour): 新手引导点弹窗外关闭且不穿透

## 改了什么

- `TourOverlay` 新增全屏 `tour-backdrop` 按钮遮罩：点击只关闭引导，不再穿透点到下面页签/卡片；说明卡仍在遮罩之后保持可点。
- 补 jsdom 回归与 Playwright 坐标点击回归（验证真实穿透）。

## 为什么（对应 issue / 交接文档）

- 来源：2026-12-18 用户反馈「引导进行中点外面会点到下面页签、叠出别的页面」；回执 `docs/汇报/回执-TOUR-OUTSIDE-教程弹窗点击外部-2026-12-18.md`。

## 涉及的产品口径

- 引导打开时点击说明卡外部 = 关闭引导；点击说明卡内按钮行为不变；页面仍可滚动。

## 前置依赖

- 无（教程离线隐藏与 tsconfig 调整在 `offline-runtime-nav-20261219`）。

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

纯交互修复，无视觉样式变化；无前后静态对比图。

- 无附件（纯代码/服务端/性能无视觉变化）。

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`3 个代码/测试文件，+65 / -7 行（合计 72 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；超出原因见各 PR 说明。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S1 原语 / UI 基建）
- 分支：`EavonChan:friend/tour-outside-close-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`3 个代码/测试文件，+65 / -7 行（合计 72 行；docs 证据不计）`
