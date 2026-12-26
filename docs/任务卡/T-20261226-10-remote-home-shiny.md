---
id: T-20261226-10
title: 远程家园住户异色（服务端巡查 mutation_name 未解析，远端-only 加油海葵仍普通头像）
type: M
state: running
priority: P1
owner: lead
executor: remote-home-shiny（opencode-go/deepseek-v4.1-flash 子代理）
worktree: D:\roco-build\wt-remote-home-shiny-1226
branch: fix/remote-home-shiny-2026-12-26
spec: 用户 2026-12-26 10:46 截图+原话（T-20261226-08 后续）
acceptance: docs/验收/家园卡片异色头像-验收-2026-12-26.md（补充远程-only 场景）
gate: [code]
approval: "用户 2026-12-26 10:46 截图（服务端巡查家园配窝卡片）原话：『怎么加油海葵还是原色，而且这个没资质三维』。截图里一张加油海葵（无资质三维，显示 — — —）仍黄色普通头像；T-20261226-08 已上线但只覆盖匹配到本机 OwnedPet 的住户。本轮只修远程-only 异色头像，不新增上游 API 调用/计费。"
created: 2026-12-26
updated: 2026-12-26
next_check: 2026-12-26
---

# T-20261226-10 · 远程家园住户异色未解析（T-08 后续）

## 现象与根因（lead 已用真实样本核对）
- 用户 10:46 截图：服务端巡查家园配窝卡里一张「加油海葵」底部三维是 `— — —`（无本机背包个体匹配），且仍是普通黄色头像；用户指出它应是异色。
- 本机匹配到 `OwnedPet` 的住户 T-20261226-08 已可通过 `OwnedPet.isShiny` 显示异色；远程-only 住户由 `src/domain/homeRemote.ts:56-84 syntheticPetOf` 合成，当前 `isShiny: false` 写死。
- 上游真实 `home/scene-info` 响应样本（`D:\roco-build\archive\2026-12-02-main\main-repo\原型\历史\2026-11-15\换蛋撮合原型\work\home-scene-info-293143.json`）中 `home_scene_info.home_pets[]`、`breeding_pairs[].female/male_partners[]`、`eggs[].mother_candidate/father_candidates[]` 均带 `mutation_name`（例如 `"普通"` / `"炫彩"`）与 `mutation_type`；`src/shared/eggPatrol.ts` 的 `parsePatrolScene` 只把 `mutation_name` 解析进 `PatrolEgg`（蛋），`PatrolParent` 完全丢掉，所以 `PatrolScene.pairs` / `scene_json` / `/api/home-pairs` 没有远程亲本的异色信息。
- 结论：**异色数据已有，漏在 parent 解析与 syntheticPetOf 投影**。真实异色在样本未出现但规则与 `src/shared/eggPatrolStock.ts:89-97 mutationKindOf` 一致：`mutationName` 去空白后包含 `异色` 即 shiny（`普通`/空 不是，`炫彩` 不是异色；别把炫彩当异色头像）。
- 三维缺失是另一层：`scene-info` 的 `home_pets` 不带个体三维，也没有本机 `OwnedPet` 可匹配（卡片显示三横线是既有未匹配占位）；本轮不伪造、不新增 `home/info` 上游调用；lead 另行向用户确认是否补调（新增配额/计费）。不要改 `HomePairCards` 的三维渲染或伪造数值。

## 必须实现（先红后绿）
1. `PatrolParent`（`src/shared/eggPatrol.ts:20-34`）新增可选的变异名/异色字段（建议 `mutationName?: string`；若要另加字段需让远程链路可消费）。`parsePatrolScene` 的 `parent(value)` 读取 `raw.mutation_name`（非字符串/空则不给；可同时从 `home_pets[].mutation_name` 建 `mutationByPetId` 在关联 weight/height 时给缺失的 parent 兜底补齐）。对 `eggs` parents 与 `breeding_pairs` parents 都生效；保留既有 `mutationName`（蛋）不动。
2. `src/domain/homeRemote.ts` 的 `syntheticPetOf`：`isShiny` 按 parent 的 mutationName 判定（与 `mutationKindOf` 的异色规则一致：trim 后包含 `异色` 为 true；`普通`/空/`炫彩` 为 false），不再写死 false。`syntheticPetOf` 其它字段/限制不变（voice 无值仍不合成）；若 parent 有 mutationName 但无 voice 仍按现有逻辑不合成，别绕过。
3. 从真实/测试场景到卡片的链路跑通：`remoteHomeFromScene` 透传 pairs 的 mutationName（`src/shared/homePairs.ts` 可能无需改若直接透传 scene.pairs）；`buildRemoteHome` 生成的 synthetic `OwnedPet.isShiny=true` 经 `mergeRemoteHomePairs` → `pets` map → `HomePairCards` 渲染 `icon_yise.png`（T-08 已接的 `petCardOf`/`PairingPetCard` 不动或只在必要处修正）。
4. 不要改 `HomePairCards.tsx`/`NestPlanCard.tsx` 布局、不要新增角标/头像字段、不要改 `home/info`/后端 `/api/home-pairs` 查询逻辑/协议文档；不触碰 T-20261226-07 自动标注/问题25 文件。
5. 测试（先红后绿，记录失败/通过输出）：
   - `src/shared/eggPatrol.test.ts`：parents（egg mother/father 与 breeding_pairs female/male）带 `mutation_name: '异色'` → `PatrolParent.mutationName==='异色'`；缺 mutation_name 时由 `home_pets[].mutation_name` 兜底；`普通`/`炫彩` 不被当异色（如字段用于判定则断言）。既有 weight/height/breeding_pairs 用例不删弱。
   - `src/domain/homeRemote.test.ts`：远程 parent mutationName `'异色'` + voice → synthetic OwnedPet `isShiny:true`；`普通`/`炫彩` → false；无 mutationName 仍 false（不伪造）。
   - `src/ui/Home.remotePairs.test.tsx`/`HomePairCards.test.tsx`：远程-only 场景（无本机匹配 pet）`isShiny` 住户 → 配窝卡 `<img>` URL 为 `icon_yise.png`；普通/炫彩仍 `icon.png`；混合布局仅异色变图、三维占位不变（三横线，不伪造）。
   - `functions/_lib/homePairs.test.ts`：`homeSceneJson`/`parseStoredScene` 往返保留 parent `mutationName`（如果是纯 JSON 透传则有断言即可）；`functions/_lib/eggPatrol` 相关已测处按需补，验证新解析不会破坏已上窝/巡查测试。既有测试全跑（见命令），节点：`node node_modules/vitest/vitest.mjs run src/shared/eggPatrol.test.ts src/domain/homeRemote.test.ts src/ui/Home.remotePairs.test.tsx src/ui/HomePairCards.test.tsx functions/_lib/homePairs.test.ts` + `--config vitest.functions.config.ts`（至少包含相关函数测试），再跑相关相邻回归；`tsc -b`、`lint-copy`、strict receipt。
   - 若可以用真实样本 fixture 的一小段（不要提交真实玩家隐私数据）验证 mutation_name 解析；测试用自造 fixture 即可。
6. 交付：仅修改白名单 `src/shared/eggPatrol.ts`、`src/shared/eggPatrol.test.ts`、`src/domain/homeRemote.ts`、`src/domain/homeRemote.test.ts`、`src/ui/Home.remotePairs.test.tsx`（以及必要的 `HomePairCards.test.tsx`/`src/shared/homePairs.ts` 若透传需动）、`functions/_lib/homePairs.test.ts`（仅测试），回执 `docs/汇报/回执-远程家园异色解析-2026-12-26.md`。独立 worktree `D:\roco-build\wt-remote-home-shiny-1226`，分支 `fix/remote-home-shiny-2026-12-26`，基于最新 `origin/test`（当前 `66a1a578`；先 fetch）。node_modules junction 指向 `D:\roco-build\wt-pr-batch-a-1226\node_modules`。不部署/不合 test/不打包/不改文档/不写 GitHub；只 push 分支。先过 `node tools/check-gate.mjs code --task T-20261226-10`。回执 strict + `## 交接` 9 字段；回传 commit/输出/风险。

## 已知限制
- 旧 `scene_json`（服务端已缓存）没有 mutationName，代码上线后需下一轮巡查/rc 上报写入新解析；旧缓存仍不能识别，不能从旧数据伪造。
- 个体三维仍只有本机匹配 `OwnedPet` 才有；本轮不请求额外 `home/info` 上游，故远程-only 三横线保留。需用户确认是否另行接 `home/info` 补齐（有配额/计费）。
