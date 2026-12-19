# chore(tools): 离线自持包本地开发/同步 APK 脚本

## 改了什么

- 新增 `dev-eavon-live.ps1`（645 行）与 `dev-eavon-vite.config.ts`：离线包本地联调配置。
- 新增 `sync-eavon-apk.ps1`（407 行）：注入 `VITE_EAVON_OFFLINE=1` 构建前端并同步进 Android 资源/打包。

## 为什么（对应 issue / 交接文档）

- 来源：2026-12-18 本地离线自持包流程；把手工命令沉淀为可复跑脚本。

## 涉及的产品口径

- 仅开发工具，不改变现有 dev/build/deploy 脚本，不触碰发版通道。

## 前置依赖

- 配合 `android-offline-shell-20261219`、`offline-runtime-nav-20261219` 使用。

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

无界面改动。

- 无附件（纯代码/服务端/性能无视觉变化）。

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`3 个代码/测试文件，+1095 / -0 行（合计 1095 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；超出原因见各 PR 说明。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S5 采集与端侧）
- 分支：`EavonChan:friend/android-offline-tooling-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`3 个代码/测试文件，+1095 / -0 行（合计 1095 行；docs 证据不计）`
