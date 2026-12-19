# feat(offline): 离线自持包开关与导航/教程降级

## 改了什么

- 新增 `isEavonOffline()`（VITE_EAVON_OFFLINE=1）；`App` 将误落 groups 的导航重定向 dashboard、隐藏教程入口、启用竖屏下滑隐藏顶栏；`TabNav` 离线隐藏换蛋页签；`tour.ts` 离线关闭自动引导。
- `.gitignore` 忽略 dist-eavon/，`vite-env.d.ts` 声明 env，`tsconfig.e2e` 纳入离线纯模块。

## 为什么（对应 issue / 交接文档）

- 2026-12-18 离线自持包无登录/换蛋/教程；回执见本地离线相关汇报及 SBE/RFIX。

## 涉及的产品口径

- 仅构建注入 VITE_EAVON_OFFLINE=1 生效：无换蛋页/教程/云端同步入口；普通构建行为不变。

## 前置依赖

- 前置依赖：`scroll-panel-primitives-20261219`（useHideOnScrollHeader）、`ui-shell-motion-20261219`（autohide CSS）。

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

离线为入口隐藏/权限降级，未提供新拍前后对比图；由 App/TabNav/tour 测试断言。

- 无附件（纯代码/服务端/性能无视觉变化）。

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`10 个代码/测试文件，+157 / -30 行（合计 187 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；本 PR 已按 review-pr 阈值拆到上限内。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S5 采集与端侧）
- 分支：`EavonChan:friend/offline-runtime-nav-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`10 个代码/测试文件，+157 / -30 行（合计 187 行；docs 证据不计）`
