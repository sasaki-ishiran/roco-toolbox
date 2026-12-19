# feat(functions): 手动指定父母跨设备同步（D1P 新契约，本地优先）

## 改了什么

- 以本地 2026-12-18 D1P 契约为准：`manual_pairs` 8 列（account_id/uid/egg_key/mother_id/father_id/…），`UNIQUE(account_id, egg_key)` 幂等；索引按账号+角色、按父母反查。
- 提供 `GET /api/manual-pairs[?uid=…]`、`POST /api/manual-pairs[/bind]`，支持 preview 预检、mismatches 提醒与登录校验。
- `router.ts` 只保留本地新路由；schema 与 migration 逐列一致。

## 为什么（对应 issue / 交接文档）

- 来源：用户 Q-122 拍板手动父母要跨设备同步；Q-115/RV-50 按账号+角色收口；本地回执 `docs/汇报/回执-D1P-手动父母服务端-2026-12-18.md`。本地 12-18 实现与上游 12-13 旧契约冲突，按用户 2026-12-19「以我的改动为准」保留本地版。

## 涉及的产品口径

- 手动配对归属服务端登录账号+游戏角色；同蛋重复绑定幂等；推算不符只提示不阻断。注意：这是契约变更，合并前上游旧前端 `src/api/manualPairs.ts` 需同步切到本版或下线；旧迁移 `functions/migrations/2026-12-13-manual-pairs.sql` 也应停止执行/移除，避免两份同名表结构冲突。

## 前置依赖

- 无代码前置依赖；需维护方协调旧前端/旧迁移。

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

无界面改动（纯服务端）。

- 无附件（纯代码/服务端/性能无视觉变化）。

## 越界与拆分说明

- 本 PR 从 `friend/eavon-ui-polish-20261217` @ `90cd5034e` 按功能切片，仅包含上面列出的文件；其余功能的文件不在本分支。
- 规模：`8 个代码/测试文件，+780 / -681 行（合计 1461 行；docs 证据不计）`（按 `git diff --numstat origin/test HEAD` 实测填充；代码/测试计入，docs 证据不计）。用户给定软上限：单 PR ≤15 文件 / ≤1500 行，超出亦可；超出原因见各 PR 说明。
- 本地优先说明：与上游冲突处按用户 2026-12-19「以我的改动为准」保留本地版本；可能回退上游对同一文件的后续改动。
- 未修改发版脚本、未改线上站点、未打包/部署；未向任何共享分支 force-push。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`（S3 收集计划与换蛋 / 服务端）
- 分支：`EavonChan:friend/manual-pairs-server-d1p-20261219` → `test`
- 基线：`origin/test` @ `324b4893c`
- 规模：`8 个代码/测试文件，+780 / -681 行（合计 1461 行；docs 证据不计）`
