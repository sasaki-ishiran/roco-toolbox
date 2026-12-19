# feat(android): 离线自持 APK——本地资源服务与采集/配置适配

## 改了什么

- 新增 `LocalAssetServer`（Java，506 行）：由壳内置本地 HTTP 服务托管打包进 APK assets 的前端构建产物。
- `MainActivity`/`ServerConfig`/`CaptureController`/`NativeDecodeHost`/`UpdateController` 适配离线包启动、采集和更新开关；`build.gradle` 增加离线自持构建配置与 dev sourceSet；网络安全配置允许本地服务。

## 为什么（对应 issue / 交接文档）

- 来源：2026-12-17～19 本地制作的 Eavon 离线自持 Android 包；使 APK 无网也能启动前端、导入备份/抓包。

## 涉及的产品口径

- 离线自持变体走本地 assets，不依赖线上域名；普通 Android 构建与更新路径保持原配置（由 build.gradle flavor/sourceSet 区分）。

## 前置依赖

- 配套前端产物由 `offline-runtime-nav-20261219`、`offline-profile-mode-20261219` 生成；APK 打包脚本在同系列 `android-offline-tooling-20261219`。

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

原生壳无独立页面样式改动；离线前端界面见前端 PR。未打包 APK、未发版。

- 无附件（纯代码/服务端/性能无视觉变化）。

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`10 个代码/测试文件，+945 / -58 行（合计 1003 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；超出原因见各 PR 说明。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S5 采集与端侧）
- 分支：`EavonChan:friend/android-offline-shell-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`10 个代码/测试文件，+945 / -58 行（合计 1003 行；docs 证据不计）`
