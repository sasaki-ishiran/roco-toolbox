---
id: T-20261228-03
title: 积分制平滑过渡奖励（老用户过渡礼包 + 新手里程碑 + 轻量周期任务）
type: L
state: done
priority: P1
owner: lead
executor: lead（接续 slot-2 / feat/points-rewards-v1）
created: 2026-12-28
updated: 2026-12-29
next_check: 2026-12-29
acceptance: npx vitest run --config vitest.functions.config.ts functions/_lib/pointsRewards.test.ts && npx vitest run src/ui/profile/points/PointsRewardsSection.test.tsx && npx tsc -b && node tools/lint-copy.mjs
source: docs/方案/积分制平滑过渡-初始奖励与任务数值测算-2026-12-28.md
---

# T-20261228-03：积分制平滑过渡奖励（老用户过渡礼包 + 新手里程碑 + 轻量周期任务）

- **状态**：done（已发正式站）
- **负责人**：lead（接续 slot-2 / feat/points-rewards-v1）
- **来源**：`docs/方案/积分制平滑过渡-初始奖励与任务数值测算-2026-12-28.md`
- **目标**：落地老用户过渡礼包、QQ 迁移礼、4 项新手里程碑、每日同步/周签 5 天/每周成交奖励；全部通过独立 `points_reward_grants` 表幂等发放并合并进积分流水。
- **非目标**：不改既有 `points_ledger` CHECK 约束；不切群内积分扣费；不做人工领奖中心或运营后台。
- **验收命令**：`npx vitest run --config vitest.functions.config.ts functions/_lib/pointsRewards.test.ts`、`npx vitest run src/ui/profile/points/PointsRewardsSection.test.tsx`、`npx tsc -b`、`node tools/lint-copy.mjs`。
- **代码**：`feat/points-rewards-v1@faa118ce` → 合入 `lead/test@80654e01`。
- **运维前置**：在共享 D1 执行 `functions/migrations/2026-12-28-points-rewards.sql`（纯增量 CREATE TABLE/INDEX IF NOT EXISTS）。
