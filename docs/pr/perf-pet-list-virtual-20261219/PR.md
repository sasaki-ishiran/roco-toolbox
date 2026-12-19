# perf(collection): 精灵背包 PetList 行级虚拟滚动

## 改了什么

- `PetList` 由累积挂载改为行级虚拟窗口：只挂视口附近行 + overscan，用上下等高占位保持总高度；实测行高+gap 为 stride，滚动 rAF 节流，按可见范围平移窗口。
- 保留本地卡片结构/旧横屏标签口径，不引入上游 labelMetric 改造；测试覆盖窗口计算、滚动平移、首屏行数。

## 为什么（对应 issue / 交接文档）

- 来源：2026-12-18 PERF1/PREF2「精灵背包进入与切号卡顿/虚拟滚动」；回执 `docs/汇报/回执-PERF1-精灵背包进入与切号-2026-12-18.md`、`回执-PERF2-精灵背包虚拟滚动-2026-12-18.md`。

## 涉及的产品口径

- 仍展示全部精灵，不改筛选/排序/卡片外观，只减少 DOM；滚动条总高度与全量网格等价。

## 前置依赖

- 前置依赖：`scroll-panel-primitives-20261219`、`flip-core-20261219`、`flip-hook-20261219`、`stagger-momentum-primitives-20261219`、`stack-cards-primitives-20261219`。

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

性能优化，界面无静态视觉差异，未提供视觉前后对比图；回执有 DOM 行数/耗时数据。

- 无附件（纯代码/服务端/性能无视觉变化）。

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`2 个代码/测试文件，+1143 / -252 行（合计 1395 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；本 PR 已按 review-pr 阈值拆到上限内。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S4 精灵库与导入）
- 分支：`EavonChan:friend/perf-pet-list-virtual-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`2 个代码/测试文件，+1143 / -252 行（合计 1395 行；docs 证据不计）`
