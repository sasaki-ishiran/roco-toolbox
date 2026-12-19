# feat(dashboard/mother): 一公二母分组与看板状态保持（实现）

## 改了什么

- 母本缺口与种公推荐「配窝建议」右侧新增同级页签「一公二母」：按种公个体每 2 个母本缺口并一组，落单不凑；竖屏复用背包竖屏卡、横屏压缩名，整组占窝勾选与逐条勾选双向同步。
- `NestPet` 带入个体三维，竖屏卡底注改个体三维；`Dashboard` 持有母本/种公页签状态，收起展开右栏不丢页签。
- `Dashboard` 同时接入右栏滑出、竖屏惯性滚动及 DASH-COL 两列不丢列修复。

## 为什么（对应 issue / 交接文档）

- 用户 2026-12-19「母本缺口配窝建议右侧加一公二母分组…子代性格声音贴合母本不换行…账号名换个体…收起右栏不丢页签」；回执 `docs/汇报/回执-DUO-母本缺口一公二母分组-2026-12-19.md`、`回执-DASH-COL-看板母本卡少一列-2026-12-19.md`。

## 涉及的产品口径

- 只做展示分组，不改配窝领域概率/排序；学院 1:2 三卡不并组；落单只在配窝建议；页签状态仅会话内保，刷新回默认。

## 前置依赖

- 前置依赖：`ui-shell-motion-20261219`、`scroll-panel-primitives-20261219`、`stagger-momentum-primitives-20261219`、`stack-cards-primitives-20261219`。测试用例在同系列 `duo-tests-20261219`。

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

1528×836 一公二母分组前后对比（before=方案now，after=最终「母本缺口」）；另附 844×390、390×844 改后与种公推荐改后。来源：docs/preview 现有素材。

- `docs/pr/duo-core-20261219/duo-mother-before-1528x836.png`
- `docs/pr/duo-core-20261219/duo-mother-after-1528x836.png`
- `docs/pr/duo-core-20261219/duo-mother-after-844x390.png`
- `docs/pr/duo-core-20261219/duo-mother-after-390x844.png`
- `docs/pr/duo-core-20261219/duo-stud-after-1528x836.png`

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`4 个代码/测试文件，+867 / -125 行（合计 992 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；本 PR 已按 review-pr 阈值拆到上限内。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S2 母本与配窝）
- 分支：`EavonChan:friend/duo-core-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`4 个代码/测试文件，+867 / -125 行（合计 992 行；docs 证据不计）`
