# feat(offline): 离线备份/抓包导入与原生分享链路

## 改了什么

- 新增离线文件导入 `importFileForOffline`：dev 版与离线包都可导入小布助手备份 JSON、抓包 JSON、.pcap；备份合并保留本地独有账号并采用备份目标模式/收集计划。
- `captureIngest`/`useCaptureIngest` 支持外部分享/离线文件来源；`nativeShare` 同步分享能力；`ImportPanel` 在 DEV 或离线包显示入口并按离线调整文案。

## 为什么（对应 issue / 交接文档）

- 2026-12-16/17 用户要求 dev 版与 Eavon 离线包可直接导入备份/抓包、分享到助手；回执见 `回执-ANN`/离线导入相关汇报。

## 涉及的产品口径

- 普通生产构建不渲染入口；离线包/DEV 可用；导入格式与合并口径不变。

## 前置依赖

- `ImportPanel` 使用 `isEavonOffline`，需先合 `offline-runtime-nav-20261219`；完整分支 tsc 通过。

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

入口为开发/离线内部能力，未提供新拍前后对比图；测试断言入口显隐与文案。

- 无附件（纯代码/服务端/性能无视觉变化）。

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`9 个代码/测试文件，+479 / -86 行（合计 565 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；本 PR 已按 review-pr 阈值拆到上限内。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S5 采集与端侧）
- 分支：`EavonChan:friend/offline-import-share-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`9 个代码/测试文件，+479 / -86 行（合计 565 行；docs 证据不计）`
