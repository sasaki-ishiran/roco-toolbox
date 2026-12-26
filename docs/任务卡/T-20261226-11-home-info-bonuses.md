---
id: T-20261226-11
title: 远程家园住户补齐个体三维（巡查时调 home/info，用户已批准新增上游调用）
type: L
state: running
priority: P1
owner: lead
executor: remote-home-bonus（opencode-go/deepseek-v4.1-flash 子代理）
worktree: D:\roco-build\wt-home-bonus-1226
branch: feat/remote-home-bonuses-2026-12-26
spec: 用户 2026-12-26 10:46 原话『怎么加油海葵还是原色，而且这个没资质三维』+ 12:03 对 home/info 选项明确选『接入 home/info 补齐三维（推荐）』
acceptance: docs/验收/家园卡片异色头像-验收-2026-12-26.md（补充远程三维）；docs/验收/远程家园三维补齐-验收-2026-12-26.md
gate: [code]
approval: "用户 2026-12-26 10:46 报远程-only 加油海葵仍原色且无资质三维；12:03 选择『接入 home/info 补齐三维（推荐）』，接受每次有效巡查每账号多 1 次上游 home/info 调用及其配额/计费，要求失败不影响现有巡查、缓存落库。仅测试站由 lead 走 gate；正式站/打包/D1 迁移不动。"
created: 2026-12-26
updated: 2026-12-26
next_check: 2026-12-26
---

# T-20261226-11 · 远程家园三维补齐（home/info）

## 背景 / 已确认事实
- T-20261226-08 已让有本机 `OwnedPet` 匹配的家园卡显示异色头像；T-20261226-10 已补远程-only 的异色（解析 `scene-info` 的 `mutation_name`，已合 `9f1fe4c1`）。
- 用户 10:46 截图里那张无三维的「加油海葵」没有匹配到本机 `OwnedPet`（三横线占位）；服务端巡查用的上游 `home/scene-info` 只带 `home_pets[].weight/height/mutation_name/...`，**不带个体三维**。
- 另一个上游接口 `home/info` 实际响应样本（本地只读 `D:\roco-build\archive\2026-12-02-main\main-repo\原型\历史\2026-11-15\换蛋撮合原型\work\home-info-293143.json`，真实玩家数据只读、勿提交/勿外传）中 `data.home_info.friend_cell_home_brief_info.home_pets[].display_info.attribute_info` 有 `hp/attack/special_attack/defense/special_defense/speed` 各项 `talent_add_value`（与背包抓包 `individualBonuses` 对应的正数值；如 hp=10、special_defense=7）；同项 `home_pet_info.pet_gid` 可与场景 parent `petId` 精确关联。这个接口需带同一 `X-API-Key`，路径 `.../ingame/home/info`；每次调用计一次上游配额/计费。
- 用户已在询问中明确批准：每次**有效巡查**每账号多 1 次 `home/info` 调用，补齐远程三维；并发/失败/配额边界不得影响现有巡查/提醒。

## 目标（必须实现）
1. **服务端拉取 `home/info` 并 enrichment**（`functions/_lib/eggPatrol.ts` 及必要的新 helper）：
   - 对每个进入正常 `scene-info` 成功解析分支的账号（不是 202 queued/失败/quota skip），在 scene 解析成功后调用一次 `home/info?uid=<uid>&wait_ms=20000`（同一 ENDPOINT / `X-API-Key`；可参考现有 fetch 约束和超时；如上游返回 202/queued、非 200、坏 JSON、缺字段一律**安全跳过**，不使巡查失败/不阻塞提醒）。
   - 调用前为该次额外上游调用**再记 1 次配额**（现有 scene-info 的 1 次保持不变；用 `egg_patrol_quota` 的 `used` 原子自增/上限 100；若配额不够则跳过 home/info，仅保留已成功的 scene-info）。不改变 `queried` 计数口径/现有提醒结果；如需新增观测字段可选但别破坏 `{ ok, queried, ... }` 兼容。
   - 解析 `home/info` 响应（健壮、容忍字段缺失）：取 `data.home_info.friend_cell_home_brief_info.home_pets`（若未来/兼容有 `friend_home_brief_info` 可一并考虑，但以样本为准）；每条按 `home_pet_info.pet_gid` 精确 id 建索引；从 `display_info.attribute_info` 的 `talent_add_value`（若非有限/缺失可回退 `talent`；只取正整数）按顺序 `hp→生命, attack→物攻, special_attack→魔攻, defense→物防, special_defense→魔防, speed→速度` 取前 3 个正值组成 `{name, value}[]`；无正值/解析不到为空不发假数据。可同时用 `display_info.mutation_name` 为 scene parent 补缺（仅在 parent 自身无 mutationName 时，规则同 T10：trim 后包含「异色」才是异色；`普通`/`炫彩`不算）。
   - 把得到的 `individualBonuses` / mutationName 按 `petId` 贴到 `scene.pairs[].mother/fathers[]`（至少必须覆盖家园配窝卡所读的 pairs；对 eggs parents 若同一 helper 顺手覆盖可，但不得破坏既有蛋/巡查语义）。`PatrolParent` 增加可选 `individualBonuses?: { name: string; value: number }[]`（或具体字面量联合；与 `OwnedPet.IndividualBonus` 结构兼容）。`function` 类型/导入避免新循环；数据随现有 `scene_json` 保存，不需要 D1 schema migration。
   - `home/info` 失败不得写入错误 `scene_json` 或丢已有三维：保存本轮 scene 前，用上一份 `cache.scene_json`（或等价）把上一轮同 `petId` 已有的 `individualBonuses` / `mutationName` 合入本轮缺失项（不覆盖本轮新值；不无限增长/只保留有效值）；这样临时上游失败不会让卡片三维时有时无。
2. **rc-ingest 不冲掉已补齐三维**：`functions/_lib/homePairs.ts saveIngestedHomePairs` 的 rc 上报 scene 只有 `scene-info` 数据、没有 `home/info` 三维；写库前读旧 `egg_patrol_cache.scene_json`，把上次同 `petId` 的 `individualBonuses`（以及缺失的 mutationName）补入新 scene 的 parents（pairs；如 eggs 同步同理），再交给 `homeSceneJson` 写回。无旧数据/坏 JSON 时按现有逻辑正常写入；`homeSceneJson`/`parseStoredScene` 的既有有效配窝/坏数据保护语义不变。
3. **客户端合成显示**：`src/domain/homeRemote.ts syntheticPetOf` 将 `parent.individualBonuses` 映射到合成 `OwnedPet.individualBonuses`（无/空则保持 undefined，不伪造）；T-10 已让 `isShiny` 按 mutationName；`HomePairPets.petCardOf`/`PairingPetCard` 已读取 `pet.individualBonuses`，应直接显示三格（如生命+10/物防+9/魔防+7），不再只有三横线；若发现链路需最小映射修正可动 `homeRemote.ts`/必要客户端白名单，不改卡片布局、三维格式、排序规则或其它页面。
4. 保持 T-08/T-10 异色头像、T-07 自动标注、问题25 不回归；不改正式站/打包/依赖/其他后端接口；不提交真实玩家样本（fixture 用自造最小数据）。

## 测试（先红后绿、真实输出）
- 新增/更新 functions 单测（建议 `functions/_lib/homeInfo.test.ts` + `eggPatrol`/`homePairs` 现有测试）：
  - 解析 `home/info` 样本形状：`pet_gid` 精确匹配、`attribute_info` 取正 `talent_add_value`、按 6 项顺序、前 3 个、`hp=10/special_defense=7/defense=9` 等断言；非正/缺失/坏形状不产生错误数值；mutation 仅补缺不改已有。
  - `runEggPatrol`（用 fake fetch 区分 `scene-info` / `home/info` 两次请求）：第一调用场景成功后第二次调 `home/info`；保存的 scene_json/后续 `/api/home-pairs` 的 parent 带 individualBonuses；`home/info` 非 200/202/坏 JSON/缺字段时巡查仍成功、scene_json 保留旧三维（给旧 cache fixture），不抛错；配额：成功有效巡查消耗 2 次、仅 1 次剩余时 scene 成功但跳过 home/info、配额耗尽原有行为不变。现有 eggBotBridge tick/ingest 测试按 mock URL 适配，不删弱。
  - `saveIngestedHomePairs` fixture：旧 `scene_json` 有 individualBonuses，rc 新 scene 无 → 写回后仍保留；无旧值/损坏旧 JSON 正常。
  - `homeRemote.test.ts`：synthetic OwnedPet 带 parent.individualBonuses（值/顺序/空不伪造）；`Home.remotePairs.test.tsx`：远程-only 场景 parent 同时有异色 mutation + 三维 → 配窝卡 `<img icon_yise.png>` 且三格显示真实加成（不是 `—`）；普通/无三维保持占位；混合布局、既有 T08/T10 断言保持。
- 全量相关：`node node_modules/vitest/vitest.mjs run functions/_lib/homeInfo.test.ts functions/_lib/homePairs.test.ts functions/_lib/eggBotBridge.tick.test.ts functions/_lib/eggBotBridge.ingest.test.ts src/domain/homeRemote.test.ts src/shared/eggPatrol.test.ts src/ui/Home.remotePairs.test.tsx src/ui/HomePairCards.test.tsx` + `node node_modules/vitest/vitest.mjs run --config vitest.functions.config.ts`（全 functions）+ 主站相关回归；`node node_modules/typescript/bin/tsc -b`（真实 TS5.9.3）、`node tools/lint-copy.mjs`。
- 交付回执 `docs/汇报/回执-远程家园三维补齐-2026-12-26.md` strict；`## 交接` 9 字段；记录真实红/绿输出、上游调用/配额行为、失败降级、未测限制（真实账号需发测试站+下一轮巡查；旧缓存要等下一轮巡查写新 scene_json）、未提交真实样本。
- 独立 worktree `D:\roco-build\wt-home-bonus-1226`，分支 `feat/remote-home-bonuses-2026-12-26`，基线最新 `origin/test`（当前含 T10 `9f1fe4c1`；写卡提交后先 fetch）；node_modules junction 指向 `D:\roco-build\wt-pr-batch-a-1226\node_modules`。开工 `node tools/check-gate.mjs code --task T-20261226-11`。只 push 分支，不部署/不合 test/不改 docs 其它流程。

## 白名单
`src/shared/eggPatrol.ts`、`src/shared/eggPatrol.test.ts`、`src/domain/homeRemote.ts`、`src/domain/homeRemote.test.ts`、`src/ui/Home.remotePairs.test.tsx`、`src/ui/HomePairCards.test.tsx`（必要时断言）、`functions/_lib/eggPatrol.ts`、`functions/_lib/homePairs.ts`、`functions/_lib/homePairs.test.ts`、`functions/_lib/eggBotBridge.tick.test.ts`/`eggBotBridge.ingest.test.ts`（仅适配测试）、新增 `functions/_lib/homeInfo.ts` + `homeInfo.test.ts`（建议）、`functions/_lib/eggPatrolStore.ts`（仅若配额/保存必须）、回执。不得触碰 `src/shared/eggLabeling*`、`EggStorePage*`、问题25、UI 布局/样式、依赖/配置/正式站。

## 停止条件
需要新增 D1 列/迁移、需要改上游协议/密钥、需要向用户账号发真实写入、真实 home/info 结构无法安全兼容、或调用超过 1 次/账号 → 先停回报 lead；在给定范围内可重试到全绿。