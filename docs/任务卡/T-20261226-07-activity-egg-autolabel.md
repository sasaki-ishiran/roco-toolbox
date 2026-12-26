---
id: T-20261226-07
title: 活动蛋/非普通蛋被家园生蛋记录自动误标亲本（瑰眼仔礼包蛋）
type: M
state: running
priority: P0
owner: lead
executor: egg-autolabel-fix（opencode-go/deepseek-v4.1-flash 子代理，D7 登记）
worktree: D:\roco-build\wt-egg-autolabel-1226
branch: fix/egg-autolabel-special-2026-12-26
spec: 用户 2026-12-26 09:46 反馈截图；根因见下；docs/验收/活动蛋误标亲本-验收-2026-12-26.md（lead 后补）
prototype: 无界面改版；只修数据规则/误标自愈
acceptance: docs/验收/活动蛋误标亲本-验收-2026-12-26.md
gate: [code]
approval: "用户 2026-12-26 09:46 截图原话：『这颗蛋不是家园里生的，是我开礼包开出来的，看下是什么规则导致了误标注』；09:56 补充：『家园也能孵出异色蛋的，像群里就有好几个案例，别把这种确实是孵出来的异色蛋给误判为礼包开出来的了，如果你不清楚规则先找我确认下』；09:59 追问答复：范围采用 1『只标家园来源明确的蛋；活动/礼包蛋不标』，历史误标『仅自动清活动/礼包蛋的误标；异色蛋/自产蛋不动』，并警告『别混为一谈又把问题25改出来了』（T-20261225-01 特殊蛋列表/详情蛋重推算体型奖牌不得回退）。"
created: 2026-12-26
updated: 2026-12-26
next_check: 2026-12-26
---

# T-20261226-07 · 活动蛋/非普通蛋被自动标注误挂家园亲本

## 用户现象（2026-12-26 09:46 截图）
- 蛋：**瑰眼仔**、卡片左上 `活动蛋`、`0.200m / 1.749kg / 44%`、获得时间 `2026-12-24 21:54`，详情 `标注来源：系统标注`；用户明确「不是家园里生的，是我开礼包开出来的」。
- 详情却显示 `亲本信息`：母耳翎瑰魅（专注/-60dB/高84.21%/重88.93%，物攻+10/魔攻+7/速度+9）、公瑰眼仔（懒散/78dB/高94.44%/重88.47%，生命+10/物防+10/速度+10）。
- 这批蛋来自 `sourceType='活动'` → `src/domain/eggInventory.ts` 的 `capturedEggKind` 得 `kind='special'`、`specialCategory='activity'`、`provenance='unknown'`（活动不是巢穴/交换/赠送）。

## 根因（lead 读当前 test 代码，已与截图对照）
1. `src/shared/eggLabeling.ts:138-143 eligibleEggs` 只排除了：非本账号/角色、孵化中、非背包、`labelSource manual|system`、`chuanwo`。**没有检查 `kind`（特殊/异色）**。
2. `src/shared/eggLabeling.ts:147-151 labelCandidates` 仅按同账号/角色/物种 + `takenAt` 已取走 + `matchedEggId` 未匹配找生蛋记录，不校验蛋的真实来源。
3. `autoLabelEggs`（`:170-243`）对候选结论唯一且有值的批次直接写 `nature/body/voice/greenNest/parents: record.parents` + `labelSource:'system'`、`confidence:'system'`、`birthRecordId`，并回写 `birthLog.matchedEggId = egg.id`。
4. `src/ui/plan/EggStorePage.tsx:1737-1740` 只要 `egg.parents` 非空就渲染 `亲本信息`；`labelSourceText` 显示 `系统标注`。因此只要家园有一条同物种（瑰眼仔）的已取走生蛋记录，礼包活动蛋就被错当其后代；还占用了该生蛋记录，真正普通蛋可能得不到标注。
5. 历史旁证：`docs/采择记录.md` / 2026-12-12 `#95` 的说明是「特殊蛋不进待标注、自产带亲本不自动改写」，实现只过滤了 `needsNoPendingLabel` 与 `self-bred+mother`，`autoLabelEggs` **漏了 `kind==='special'`（以及 `shiny` 等非普通蛋）**。属既有规则缺口，不是 12-26 UI 重放引入。

## 必须实现（先红后绿；2026-12-26 09:59 用户确认后的最终口径）
1. **只标“家园来源明确”的蛋**：`autoLabelEggs` 的候选必须 `provenance === 'self-bred'`（采集 `sourceType='巢穴'`/家园自产；不分 `kind`，**家园自产的 ordinary 与 shiny 都允许自动标注**）。`provenance:'external'`（交换/赠送）与 `'unknown'`（含活动/礼包蛋、来源不明背包蛋）都不参与自动标注，不写 system/parents/birthRecordId/推断值，不占 `matchedEggId`。绝不再用 `kind !== 'ordinary'` 一刀切（会误伤自产异色蛋）。
2. **记录不被占用且轮到真自产蛋**：同一物种同时有活动蛋（provenance unknown/activity）+ 自产未标普通蛋/异色蛋 + 唯一记录 → 记录标给自产蛋；活动蛋保持 `labelSource:'unknown'`、无 parents、无推断值。自产异色蛋（`kind='shiny', provenance='self-bred'`）有唯一记录时应正常自动标注（阳性用例锁住）；自产特殊蛋同理不因 kind 被排除。
3. **历史误标只清活动/礼包蛋**：仅对 `kind==='special' && specialCategory==='activity'`（礼包活动蛋）且旧规则写成 `labelSource==='system'` + 自动 `birthRecordId` 且 `provenance !== 'self-bred'` 的蛋，在 `autoLabelEggs` 运行/读取保护时清除旧规则自动写入的字段（nature/body/voice/labelSource/confidence/parents/birthRecordId/chuanwo/greenNest），并释放对应 `birthLog.matchedEggId`；幂等。**异色蛋、自产蛋/self-bred 特殊蛋一律不动不清**；不要求用户重新抓包/手标。若读取/展示层需加同口径保护（更新后直接打开即看不到旧误挂亲本/系统标注），保护条件仅限这一类被旧规则误标的活动蛋，不动正常数据。
4. **保住问题 25（T-20261225-01）的修复**：`EggStorePage` 对 `kind==='special'` 列表/详情按蛋重推算体型奖牌（`deriveBody`、`eggBodyMedalOf`、StockTab 列表/详情一致、显式标注优先等）逻辑/测试表现一律不得改回或削弱；修完必须跑 `EggStorePage.test.tsx` 103 条及相关特殊蛋体型奖牌用例确认仍全绿。若在详情做活动蛋 parents/标注来源保护，只能动该展示分支，绝不碰 body/medal 渲染/推算。
5. **不要把活动蛋放进待标注/批量标注/可上架流程**：`needsNoPendingLabel`/`isEggLabelable` 既有排除保持；不扩范围。旧的普通/异色自动标注、手动、串窝、孵化排除规则在自产蛋范围内保持；既有测试里依赖 `provenance:'unknown'` 仍应自动标注的正向夹具按新口径改为 `self-bred`，不得删除/弱化原本要保的行为断言；新增 negative 用例锁 unknown/external/活动蛋不标。

## 白名单/边界
- 只允许改：`src/shared/eggLabeling.ts`、必要的最小相邻数据层（`src/shared/eggStore.ts`/`eggPatrolStock.ts`/`src/ui/plan/EggStorePage.tsx` 如确需自愈/展示保护，回执说明）、对应测试（`src/shared/eggLabeling.test.ts`、`eggPatrolStock.test.ts`、`eggStore.test.ts`、`eggWorkflow.test.ts`、`EggStorePage.test.tsx`、functions `_lib/eggBotBridge.*.test.ts` 等必要）、回执 `docs/汇报/回执-活动蛋自动标注修复-2026-12-26.md`。不改其它产品代码/依赖/收据外文档/任务卡/验收；不部署/不合 test/不打包/不写 GitHub；只 push 分支 `fix/egg-autolabel-special-2026-12-26`。
- 先写失败回归测试并记录红：S1 活动蛋（瑰眼仔，kind special/activity + provenance unknown）+ 唯一家园生蛋记录（母亲耳翎瑰魅、父亲瑰眼仔；结论值一致）→ 活动蛋不得获得 system/parents/birthRecordId、不占记录；S0 无记录不误标；S2 同物种自产普通蛋 + 活动蛋 → 记录只标自产普通蛋；S2b 自产异色蛋（kind shiny, self-bred）+ 唯一记录 → **正常自动标注**，不被清/不被屏蔽；S3 已误标旧活动蛋 → 自愈清理/释放记录/幂等；S4 真实自产特殊蛋（self-bred 带自身 parents/无自动 birthRecordId）保留；S5 普通未知/external 蛋不自动标；S6 普通自产蛋旧路径保持（唯一/不唯一/串窝/手动/孵化/自产带父母）；S7 T25 特殊蛋体型奖牌列表/详情一致性回归保持。
- 真实浏览器/页面级验证：可用 `EggStorePage.test.tsx` 页面级 + 细跑；若可行本地 Vite/夹具查活动蛋详情不再出现亲本、标注来源不为系统标注；贴在回执。
- 收尾：commit；写 strict 回执（先红后绿输出、改了什么、边界/未做、`## 交接` 9 字段）；`node tools/check-receipt.mjs docs/汇报/回执-活动蛋自动标注修复-2026-12-26.md --strict`；push `-u origin fix/egg-autolabel-special-2026-12-26`；回传 SHA、diff stat、红/绿测试输出、是否需要同步修数据/页面保护及理由、未决风险。测试通过不等于用户已验收。

## 验证命令（最低）
- 先跑新增失败用例（红）再实现；实现后跑涉及全部：`npx vitest run src/shared/eggLabeling.test.ts src/shared/eggPatrolStock.test.ts src/shared/eggStore.test.ts src/shared/eggWorkflow.test.ts src/shared/eggStoreMigration.test.ts src/ui/plan/EggStorePage.test.tsx` 及相关 functions 测试（若环境可用）；`node node_modules/typescript/bin/tsc -b`；`node tools/lint-copy.mjs`；`check-receipt --strict`。
- 全量套件若跑，已知默认/高并发有 `EggStockView.test.tsx`/偶发 `App.test.tsx` 时序 flake，不为此改测试断言/不扩大修改；如实记录即可。node_modules 可用 `D:\roco-build\wt-pr-batch-a-1226\node_modules`（junction），不要用旧共享树（npx tsc 可能占位假绿）。

## 停止条件
需要改产品口径（例如允许自动标注特殊蛋）、无法区分真正自产特殊蛋、需修改依赖/接口/服务端数据迁移超出白名单、或回归无法在不删弱断言下通过 → 停下回报 lead。
