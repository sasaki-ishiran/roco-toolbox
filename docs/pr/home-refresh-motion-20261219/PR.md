# feat(home): 横屏右侧栏改放「刷新家园」并接入首屏/折叠动效

## 改了什么

- 横屏右侧标题栏移除「接单上窝」，将「刷新家园 + ?」放到该位置（仅存在家园数据时）；主区账号卡标题行不再重复刷新。
- 刷新提示改为常驻 DOM + `roco-collapse-body` clip-path；`HomePairCards` 首屏配窝卡、`ImportAdditionCard`「本次新增」折叠接入 stagger/collapse 动效。

## 为什么（对应 issue / 交接文档）

- 来源：2026-12-19 用户标注「移除右侧栏接单上窝，把刷新家园放这个位置」；2026-12-18 ANIM2 折叠/首屏动效；回执见 `docs/汇报/回执-HOME*`/`ANIM2`。

## 涉及的产品口径

- 横屏家园右侧栏：刷新家园只出现一次；「接单上窝」与蛋仓入口不再显示在右侧栏；主区内容仍在。

## 前置依赖

- 前置依赖：`ui-shell-motion-20261219`、`stagger-momentum-primitives-20261219`。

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

本轮未新拍家园前后对比 PNG；可参照现有 docs/pr/home-touch-1215/home-after-390.png（旧基线）。

- `docs/pr/home-refresh-motion-20261219/home-before-390.png`
- `docs/pr/home-refresh-motion-20261219/home-after-390.png`

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`4 个代码/测试文件，+85 / -72 行（合计 157 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；超出原因见各 PR 说明。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S1 原语 / UI 基建）
- 分支：`EavonChan:friend/home-refresh-motion-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`4 个代码/测试文件，+85 / -72 行（合计 157 行；docs 证据不计）`
