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
approval: "用户 2026-12-26 09:46 截图原话：『这颗蛋不是家园里生的，是我开礼包开出来的，看下是什么规则导致了误标注』（礼包蛋=活动蛋 瑰眼仔；截图详情显示亲本 耳翎瑰魅×瑰眼仔、标注来源=系统标注）。授权查因并修复此误标；只发测试站由 lead 走 gate。"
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

## 必须实现（先红后绿）
1. **自动标注候选只允许普通可流通蛋**：`autoLabelEggs` 不得对 `kind !== 'ordinary'`（活动/特殊/首领/稀有/异色）的蛋写任何自动标注、parents、`birthRecordId`、`chuanwo`；也不得把生蛋记录 `matchedEggId` 占给它们。另不应自动标给 `provenance==='external'`（交换/赠送）的普通蛋；`provenance:'unknown'` 的普通蛋与旧有测试行为保持（不要一刀切只认 self-bred）。
2. **记录不被占用**：同一物种若同时有活动蛋 + 普通未标蛋，唯一生蛋记录应轮到普通蛋标注，活动蛋保持 `labelSource:'unknown'`、无 parents、无推断值。
3. **已有误标自愈**：已被旧规则写成 `kind!=='ordinary'` 且带 `labelSource==='system'` + `birthRecordId` 的蛋，在 `autoLabelEggs` 运行时（采集快照/家园巡查等现有路径都会调用）清除自动标注字段（nature/body/voice/labelSource/confidence/parents/birthRecordId/chuanwo/greenNest 等自动写入项），并释放对应 `birthLog.matchedEggId`；幂等、不要求用户重新抓包/手动改。**不要**误伤真正自产特殊蛋：若 `provenance==='self-bred'` 且没有自动 `birthRecordId`（真正家园突变/自产特殊蛋带自身 parents），应保留其既有标注/父母；若无法安全区分需写清规则并用测试锁住。若现有状态通常只在下次采集/同步自愈，而用户仅打开页面仍见旧数据，需在读取/展示层加同口径保护或启动规范化（实现方选侵入最小者并汇报）；验收要求更新版本后打开/刷新不需用户手标即可看不到该误挂亲本。
4. **不要把活动蛋放进待标注/批量标注/可上架流程**：现有 `needsNoPendingLabel`/`isEggLabelable` 已排除特殊蛋，保持不变；不要因修复又让特殊蛋冒进待标注。
5. 不修改界面布局；除非必要不改 `EggStorePage` 展示，若加保护必须只针对被自动误标的非普通蛋，不影响真实自产特殊蛋或其他 normal 蛋。

## 白名单/边界
- 只允许改：`src/shared/eggLabeling.ts`、必要的最小相邻数据层（`src/shared/eggStore.ts`/`eggPatrolStock.ts`/`src/ui/plan/EggStorePage.tsx` 如确需自愈/展示保护，回执说明）、对应测试（`src/shared/eggLabeling.test.ts`、`eggPatrolStock.test.ts`、`eggStore.test.ts`、`eggWorkflow.test.ts`、`EggStorePage.test.tsx`、functions `_lib/eggBotBridge.*.test.ts` 等必要）、回执 `docs/汇报/回执-活动蛋自动标注修复-2026-12-26.md`。不改其它产品代码/依赖/收据外文档/任务卡/验收；不部署/不合 test/不打包/不写 GitHub；只 push 分支 `fix/egg-autolabel-special-2026-12-26`。
- 先写失败回归测试并记录红：S1 活动蛋（瑰眼仔，kind special/activity）+ 唯一家园生蛋记录（母亲耳翎瑰魅、父亲瑰眼仔；结论值一致）→ 活动蛋不得获得 system/parents/birthRecordId；S0 无生蛋记录不误标；S2 同物种普通蛋与活动蛋同时存在 → 记录只标普通蛋+释放；S3 已误标旧数据 → autoLabel 自愈清理/释放记录；S4 真实自产特殊蛋（self-bred 带自身 parents，无自动 birthRecordId）保留；异色蛋同理不标；普通蛋旧路径保持（含多条唯一/不唯一/串窝）。
- 真实浏览器/页面级验证：可用 `EggStorePage.test.tsx` 页面级 + 细跑；若可行本地 Vite/夹具查活动蛋详情不再出现亲本、标注来源不为系统标注；贴在回执。
- 收尾：commit；写 strict 回执（先红后绿输出、改了什么、边界/未做、`## 交接` 9 字段）；`node tools/check-receipt.mjs docs/汇报/回执-活动蛋自动标注修复-2026-12-26.md --strict`；push `-u origin fix/egg-autolabel-special-2026-12-26`；回传 SHA、diff stat、红/绿测试输出、是否需要同步修数据/页面保护及理由、未决风险。测试通过不等于用户已验收。

## 验证命令（最低）
- 先跑新增失败用例（红）再实现；实现后跑涉及全部：`npx vitest run src/shared/eggLabeling.test.ts src/shared/eggPatrolStock.test.ts src/shared/eggStore.test.ts src/shared/eggWorkflow.test.ts src/shared/eggStoreMigration.test.ts src/ui/plan/EggStorePage.test.tsx` 及相关 functions 测试（若环境可用）；`node node_modules/typescript/bin/tsc -b`；`node tools/lint-copy.mjs`；`check-receipt --strict`。
- 全量套件若跑，已知默认/高并发有 `EggStockView.test.tsx`/偶发 `App.test.tsx` 时序 flake，不为此改测试断言/不扩大修改；如实记录即可。node_modules 可用 `D:\roco-build\wt-pr-batch-a-1226\node_modules`（junction），不要用旧共享树（npx tsc 可能占位假绿）。

## 停止条件
需要改产品口径（例如允许自动标注特殊蛋）、无法区分真正自产特殊蛋、需修改依赖/接口/服务端数据迁移超出白名单、或回归无法在不删弱断言下通过 → 停下回报 lead。
