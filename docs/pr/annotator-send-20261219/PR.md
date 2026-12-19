# feat(annotator): 手机标注工具导出抽屉新增「发送到本机」

## 改了什么

- 标注器导出抽屉新增「发送到本机」按钮：收集页面/屏幕/标注 JSON POST 到 `window.__ANN_SEND_URL` 或默认本机 8788 地址，带成功/失败反馈。
- 同步调整两份标注器 CSS（工具本体与 docs/preview 预览副本）。

## 为什么（对应 issue / 交接文档）

- 来源：2026-12-18 ANN1 用户要求把手机标注直接回传到本机；回执 `docs/汇报/回执-ANN1-标注工具发送按钮-2026-12-18.md`。

## 涉及的产品口径

- 导出抽屉按钮由 复制/关闭 变为 复制/发送到本机/关闭；网络失败有提示，不影响本地 localStorage 里的标注。

## 前置依赖

- 无。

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

标注器悬浮形态沿用既有基线；前后参考图来自 docs/pr/annotator-one-tool-1215（全宽悬浮工具，非本次新拍）。

- `docs/pr/annotator-send-20261219/annotator-before-390.png`
- `docs/pr/annotator-send-20261219/annotator-after-390.png`

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`4 个代码/测试文件，+167 / -72 行（合计 239 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；超出原因见各 PR 说明。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S5 采集与端侧）
- 分支：`EavonChan:friend/annotator-send-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`4 个代码/测试文件，+167 / -72 行（合计 239 行；docs 证据不计）`
