# feat(ui-primitives): 卡片滚动堆叠算法与 useStackingCards

## 改了什么

- 新增卡片滚动堆叠纯算法（滚动位置 → scale/translate/opacity）与 React 钩子。
- 带单测；当前页面接入以本地既有实现为准，本 PR 只提供原语。

## 为什么（对应 issue / 交接文档）

- 来源：2026-12-18 卡片滚动堆叠实验 / ANIM；回执与原型见 docs/preview/卡片滚动堆叠-预览-2026-12-18.html。

## 涉及的产品口径

- 可选原语，无默认行为变化。

## 前置依赖

- 无，纯新增。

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

纯原语，无独立页面。

- 无附件（纯代码/服务端/性能无视觉变化）。

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`3 个代码/测试文件，+775 / -0 行（合计 775 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；本 PR 已按 review-pr 阈值拆到上限内。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S1 原语 / UI 基建）
- 分支：`EavonChan:friend/stack-cards-primitives-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`3 个代码/测试文件，+775 / -0 行（合计 775 行；docs 证据不计）`
