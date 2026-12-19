# feat(profile): 离线自持包「我的」页纯本机模式

## 改了什么

- 离线模式下 `Profile` 强制只渲染「我的·数据」，`ProfileHeader` 头像/名字不可点、名字写「本机模式」、不渲染注册/登录/同步/切换账号；`IdentitySection` 忽略登录/注册/同步残留面板，只留角色面板。
- `profileRecipeFor` 过滤常用入口四卡；`SettingsSection` 隐藏新手引导、清空数据改本机文案；`ImportOutcomeNotice` 隐藏云端同步行。
- `GapFillDialog` 离线隐藏右侧 HelpCard（不传 onGoMarket），`StudStack` 无 aside 时单列铺满不留空列。

## 为什么（对应 issue / 交接文档）

- 来源：2026-12-18 离线自持包「无登录/无同步/无云端」，回执见本地 `ACCT`/离线相关汇报。

## 涉及的产品口径

- 仅 `VITE_EAVON_OFFLINE=1`：我的页只保留本机数据、角色、设置；不露「未登录」「云端副本」「同步」入口；普通构建保持原样。

## 前置依赖

- 前置依赖：`offline-runtime-nav-20261219`（isEavonOffline 定义）、`ui-shell-motion-20261219`（样式）。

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

状态变化为入口显隐/文案，未提供新拍前后 PNG；测试文件覆盖离线形态（ProfileHeader/Settings/Identity/ProfileHome/GapFill）。

- 无附件（纯代码/服务端/性能无视觉变化）。

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`15 个代码/测试文件，+471 / -109 行（合计 580 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；超出原因见各 PR 说明。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S4 精灵库与导入）
- 分支：`EavonChan:friend/offline-profile-mode-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`15 个代码/测试文件，+471 / -109 行（合计 580 行；docs 证据不计）`
