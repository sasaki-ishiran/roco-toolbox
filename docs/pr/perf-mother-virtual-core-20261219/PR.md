# perf(mother): 母本页长列表行级虚拟化实现

## 改了什么

- 新增 `motherChainVirtual`：按蛋组/图鉴号两种排序共用同一行窗口算法，实测行高+gap、分区内容坐标缓存，只挂窗口行并用 padding 占位；保留每个蛋组分区外壳/标题。
- `MotherView` 去掉首帧只挂 2 组 + 空闲补齐到全量，改为首屏种子 2 行 → 绘制前扩到可见行 + overscan；`React.memo` 行组件与稳定回调。
- stagger 改为整屏可见行一次播（staggerSettled epoch），滚动不重播新挂行；展示口径保持本地版。

## 为什么（对应 issue / 交接文档）

- 用户 2026-12-19「母本页卡顿问题」及追加「stagger 怎么没铺满屏…一整个屏幕而不是屏幕外的」；回执 `docs/汇报/回执-PERF3-母本页虚拟滚动-2026-12-19.md`（含追加节）。

## 涉及的产品口径

- 不改变筛选项、排序结果、卡片展示口径与数据完整性；只减少常驻 DOM 行数并调整入场动画范围。

## 前置依赖

- 前置依赖：`stagger-momentum-primitives-20261219`、`ui-shell-motion-20261219`（CSS）。测试用例在同系列 `perf-mother-virtual-tests-20261219`。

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

性能优化为主，静态外观不变；动态效果用探针测试断言，未附前后 PNG。

- 无附件（纯代码/服务端/性能无视觉变化）。

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`2 个代码/测试文件，+881 / -275 行（合计 1156 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；本 PR 已按 review-pr 阈值拆到上限内。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S2 母本与配窝）
- 分支：`EavonChan:friend/perf-mother-virtual-core-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`2 个代码/测试文件，+881 / -275 行（合计 1156 行；docs 证据不计）`
