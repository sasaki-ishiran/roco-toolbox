---
id: T-20261227-15
title: 小阿布群内积分消耗桥接接口与 QQ 绑定（服务端一期）
type: M
state: done
priority: P1
owner: lead
executor: slot-1（糯糯）
created: 2026-12-27
updated: 2026-12-29
next_check: 2026-12-29
acceptance: npx vitest run --config vitest.functions.config.ts
source: D:\QQBot\abu-work\lead\docs\任务卡\提案-群内积分消耗与小布助手联动.md
---

# T-20261227-15：小阿布群内积分消耗桥接接口与 QQ 绑定（服务端一期）

- **状态**：done（2026-12-27 已合入 origin/test）
- **来源**：`D:\QQBot\abu-work\lead\docs\任务卡\提案-群内积分消耗与小布助手联动.md`
- **负责人**：糯糯（`slot-1`）
- **目标**：在小布助手服务端补齐 `QQ ↔ 小布助手账号` 一次性绑定码关联，以及 `/api/egg-bot/points/{balance,charge,refund,bind}` 幂等积分接口，并在积分明细中合并展示小阿布扣分/退分流水。
- **非目标**：本卡暂不动前端界面和积分任务体系（留待下一卡）；不修改现有 `points_ledger` 的 CHECK 约束，采用纯增量新表以保证线上 D1 零风险迁移。
- **验收命令**：`npx vitest run --config vitest.functions.config.ts`
