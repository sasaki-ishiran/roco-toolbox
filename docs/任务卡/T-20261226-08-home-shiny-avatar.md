---
id: T-20261226-08
title: 家园配窝卡片未使用异色精灵头像（异色显示成普通）
type: M
state: running
priority: P1
owner: lead
executor: home-shiny-avatar（opencode-go/deepseek-v4.1-flash 子代理，D7 登记）
worktree: D:\roco-build\wt-home-shiny-1226
branch: fix/home-shiny-avatar-2026-12-26
spec: 用户 2026-12-26 09:47 截图+原话
prototype: 无布局改版；只把已有异色精灵头像接入家园卡片
acceptance: docs/验收/家园卡片异色头像-验收-2026-12-26.md
gate: [code]
approval: "用户 2026-12-26 09:47 原话：『家园卡片没接入异色头像，有些精灵是异色的，显示成普通精灵了』（截图：家园→配窝卡片，多张卡显示普通头像；服务端巡查时间 2026-12-26 09:40:05）。授权修复，仅测试站由 lead 走 gate。"
created: 2026-12-26
updated: 2026-12-26
next_check: 2026-12-26
---

# T-20261226-08 · 家园配窝卡片异色头像未接入

## 用户现象
家园页「配窝卡片」/点击母本的配窝详情里，异色精灵仍显示普通头像（ICON `icon.png`），没有用异色头像（`icon_yise.png`）；部分图里的卡（如卡波、小夜、加油海葵等）实际是异色。用户要求接入异色头像。

## lead 初查线索（实现前请确认）
- 家园配对卡走 `src/ui/HomePairCards.tsx` → `HomePairPets.tsx: PairClickCard` → `PairingPetCard`。
- `HomePairDiagram.tsx:128-150 HomePairNode.pet?: OwnedPet`：节点能带背包个体（含 `isShiny`，`HomePairDiagram.tsx:176-181 petOf` 按 instanceId/同名唯一从 `pets` 取；`Home.tsx:184` 的 pets 映射来自当前账号快照 `snapshot.pets`，含 `OwnedPet.isShiny`）。
- `HomePairPets.tsx:50-69 petCardOf(node)` 构造 `PairCardPet` 时**没有带 `isShiny`**。
- `NestPlanCard.tsx:382-398 PairCardPet` 无 `isShiny` 字段；`PairingPetCard` 第 559 行 `<PetAvatar gameId={pet.gameId} name={pet.name} size={44} />` **没有传 `shiny`**（`PetAvatar` 支持 `shiny`，true 取 `icon_yise.png`）。
- `HomeMotherDetailDialog.tsx` 也通过 `petCardOf`/`PairingPetCard` 渲染家园实配卡与待补卡；接入后应一起生效。
- 远程家园 `src/domain/homeRemote.ts:81 syntheticPetOf` 硬编码 `isShiny:false`；若只有远程快照、没有本机背包个体匹配，远程 `PatrolParent`/`HomeResident` 目前没有异色字段可读——不要伪造；先保障有 `OwnedPet.isShiny` 数据的家园卡能正确显示，并把远程-only 的限制/可行数据来源写进回执。不要改后端/协议除非确有必要且先回报。

## 必须实现（先写失败测试再改）
1. `PairCardPet` 增加可选 `isShiny?: boolean`（不破坏既有调用者；默认 false/undefined 显示普通头像）。
2. `PairingPetCard` 将 `shiny={Boolean(pet.isShiny)}` 传给 `PetAvatar`（或其他等价的 `PetAvatar` shiny 接线），不改头像大小/布局/卡片其他内容。
3. `petCardOf(node)` 映射 `isShiny: node.pet?.isShiny === true`；`HomePairCards` 主配窝卡、共同堆栈/竖排/多母本布局所有 `PairClickCard` 均通过 `petCardOf`；`HomeMotherDetailDialog` 的实配母本/种公（以及待补母本若已有 OwnedPet）也应传；不把其它页面（配对建议、集市蛋详情、蛋仓等）无故改行为（若共享组件默认不变）。
4. 家园卡片视觉：异色精灵头像 URL 为 `.../icon_yise.png`（`PetAvatar` 已有逻辑/CDN 常量，不新增资产、不改数据）；普通精灵仍 `icon.png`；不改变卡片文字/蛋组/奖牌/布局、不新增角标或按钮（用户本轮只说接入异色头像）。
5. 覆盖测试：
   - `NestPlanCard.test.tsx`（或相应组件测试）新增：`PairingPetCard` 传 `isShiny:true` 渲染异色头像（`icon_yise.png`）；不传/false 仍普通 `icon.png`。
   - `HomePairCards.test.tsx` / `HomeMotherDetailDialog` 相关测试：家园节点 `pet.isShiny=true`（自产/异色）时主配窝卡/详情实配卡显示异色头像，普通节点不变；验证一个混合（异色+普通）布局里只有异色那张换图；无布局/文本回归。先红后绿，记录失败输出。
   - 已有截图/真实浏览器自验可选但推荐：用 `backup-sample-2.json` 等有 `isShiny:true` 的夹具或本地 Vite 自造夹具，在家园配窝卡片看到 `icon_yise.png`；附证据路径/URL。不要改产品数据/图标。
6. **不碰 T-20261226-07 自动标注修复/问题25/其它 `PairingPetCard` 调用行为**；不修改 `src/shared/eggLabeling*`、`eggInventory*`、`HomeRemote` 的其它口径、不引入异色蛋/礼包蛋判断。本任务独立分支，不改任务卡/验收/AGENTS。

## 白名单
`src/ui/NestPlanCard.tsx`、`src/ui/HomePairPets.tsx`、`src/ui/HomePairCards.tsx` 和/或 `src/ui/HomeMotherDetailDialog.tsx`（如需要透传）、相关测试（`NestPlanCard.test.tsx`、`HomePairCards.test.tsx`、`HomeMotherDetailDialog*.test.tsx` 等）、回执 `docs/汇报/回执-家园卡片异色头像-2026-12-26.md`；必要的最小类型调整（`PairCardPet.isShiny?`）就地在 NestPlanCard。不改其它页面/依赖/协议/后端；不部署/不合 test/不打包/不写 GitHub；只 push 分支 `fix/home-shiny-avatar-2026-12-26`。

## 验证命令（最低）
- 先红：新增 `PairingPetCard`/家园卡片异色头像用例失败（普通头像/无 shiny prop）。
- 后绿：`npx vitest run src/ui/NestPlanCard.test.tsx src/ui/HomePairCards.test.tsx src/ui/HomeMotherDetailDialog.test.tsx src/ui/HomePairPets.test.tsx`（以实际文件名为准；含 `HomePairDiagram` 或新增 home 相关），涉及共享组件相邻回归；`node node_modules/typescript/bin/tsc -b`；`node tools/lint-copy.mjs`；`node tools/check-receipt.mjs docs/汇报/回执-家园卡片异色头像-2026-12-26.md --strict`。
- 依赖 junction 用 `D:\roco-build\wt-pr-batch-a-1226\node_modules`（完整 TS5.9.3/vitest），别用旧共享树。
- 收尾：commit、strict 回执（真实红/绿输出、改了什么/边界/远程限制/未做、`## 交接` 9 字段）、push `-u origin fix/home-shiny-avatar-2026-12-26`；回传分支/commit SHA/测试输出/风险。测试通过不等于用户验收。

## 停止条件
需要改后端/协议/数据源（例如远程家园要新字段）、需要改头像资源/新增角标或布局、涉及非本任务自动标注/问题25文件 → 先停下回报 lead；可实现范围内先交付。
