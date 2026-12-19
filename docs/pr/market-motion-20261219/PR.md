# feat(market): 集市卡片 FLIP/stagger 与筛选侧栏滑出

## 改了什么

- 集市浏览/货架/订单/展开组卡弹窗接入首屏 stagger；三个卡片网格在筛选/搜索/排序/上下架改变可见项时走 useLayoutFlip 重排。
- 集市侧栏接入 useCollapsibleRailPanel；`MarketPage.test` 按本地口径：收起后 market-side-filters 保留 DOM 并 data-open=false。

## 为什么（对应 issue / 交接文档）

- 2026-12-18 PERF1/ANIM1/ANIM2/RFIX2 与本地 12-19 集市视觉基准；回执 `回执-ANIM1/ANIM2/RFIX2`。

## 涉及的产品口径

- 筛选收起改为滑出常驻 DOM，不改变筛选结果/蛋卡内容。

## 前置依赖

- 前置依赖：`ui-shell-motion-20261219`、`scroll-panel-primitives-20261219`、`flip-core-20261219`、`flip-hook-20261219`、`stagger-momentum-primitives-20261219`。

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

本地现有改后参考图 `docs/preview/tmp-diag-market.png`，未附同状态改前 PNG。

- `docs/pr/market-motion-20261219/market-after-reference.png`

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`2 个代码/测试文件，+72 / -10 行（合计 82 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；本 PR 已按 review-pr 阈值拆到上限内。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S3 收集计划与换蛋 / 服务端）
- 分支：`EavonChan:friend/market-motion-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`2 个代码/测试文件，+72 / -10 行（合计 82 行；docs 证据不计）`
