---
id: T-20261225-01
title: 蛋仓列表：珍贵精灵蛋显示按蛋重推算的体型奖牌图标
type: S
state: done
priority: P1
owner: lead
executor: egg-special-medal-impl（opencode-go/deepseek-v4.1-flash 子代理）
worktree: D:\roco-build\wt-egg-special-medal-1225
branch: fix/egg-special-medal-2026-12-25
spec: docs/验收/蛋仓特殊蛋体型奖牌-验收用例-2026-12-25.md
prototype: null（沿用现有蛋仓卡与现有奖牌图标，不新增/改版界面）
acceptance: docs/验收/蛋仓特殊蛋体型奖牌-验收用例-2026-12-25.md
gate: [code]
approval: "用户 2026-12-25 23:10 指定反馈表第25条「检查一下是什么原因，然后修复一下」；Q-20261225-01 B 已授自验闭环与 test 阶段预授权"
created: 2026-12-25
updated: 2026-12-25
next_check: 2026-12-26
---

# T-20261225-01 · 蛋仓列表珍贵精灵蛋体型奖牌图标

## 目标（用户得到什么）

反馈表「需求bug反馈文档」第25行（千度月）：**蛋仓里的珍稀/珍贵精灵蛋有体型牌子时，列表卡不显示图标，只有点开具体蛋的详情才显示牌子。** 修复后：蛋仓列表里 `kind === 'special'` 的不可标注精灵蛋，在蛋重达到该物种小不点/大块头阈值、且蛋自身没有可用体型标注时，与详情小卡同样显示推算体型奖牌图标；普通未标注蛋的列表仍保持「—」，不改变布局/文案/排序。

## 根因（lead 2026-12-25 23:1x 定位，实现方复核）

- `src/ui/plan/EggStorePage.tsx:667-670` 列表 `StockTab.cardOf` 调 `<StockCard ...>` **未传 `deriveBody`**；`StockCard` 的 `deriveBody` 默认 `false`（`:906`），所以列表只认 `egg.body` 自身标注（`:928-934`）。
- 同一组件在蛋详情左侧小卡 `:1715` 传了 `deriveBody`，会按 `eggBodyMedalOf(species.eggSize, weightGrams)`（`src/ui/EggFacts.tsx:89`）用蛋重推算 `大块头/小不点`，于是列表空着、详情有牌子。
- 珍贵精灵蛋 `kind === 'special'` 不可手动标注；反馈截图示例「卡波」蛋重 `0.917 kg`，`src/data/eggGuide.json` 的 `eggSize` 为 `miniMax=922 g`，满足 `weightGrams <= 922` → 应显示「小不点」(`/ui/medals/1002.png`)。这类蛋列表 `egg.body` 为空/unknown 即丢失图标。
- 既有页面测试 `src/ui/plan/EggStorePage.test.tsx:485/500` 分别锁住「详情小卡推算」与「普通未标注蛋列表仍显示 —」；本次**只补特殊蛋列表与详情的一致性**，不改普通蛋口径。

## 范围 / 白名单

- 实现：`src/ui/plan/EggStorePage.tsx`（`StockCard` / `StockTab.cardOf` 的最小改动；`kind === 'special'` 的列表卡启用与详情相同的 `deriveBody`。已有合法体型标注优先，不被推算覆盖；`kind === 'shiny'` 同属不可标注，若按同一规则处理可接受，不要扩大到改布局/普通蛋）。
- 测试：`src/ui/plan/EggStorePage.test.tsx`（先红后绿；新增/调整仅限本卡 AC，既有普通蛋回归与其它断言不得删除/改弱）。
- 回执：`docs/汇报/回执-蛋仓特殊蛋体型奖牌-2026-12-25.md`（含真实命令/输出、`## 交接` 9 字段，过 `node tools/check-receipt.mjs --strict`）。
- 禁止：改后端/接口/schema/migrations/`src/data`/验收断言/任务卡状态/package.json/发版脚本/APK；不改 `EggStockPanel.tsx` 旧下线面板；不新增文案/布局/新图标资源。

## 验收与交付

- 严格按 `docs/验收/蛋仓特殊蛋体型奖牌-验收用例-2026-12-25.md` AC-E25-01..07；先写失败测试再实现，页面级 Vitest 覆盖真实蛋仓网格路径（含特殊蛋筛选/关闭只看可上架后可见），正反例都测。
- 运行并贴原样输出：`npx vitest run src/ui/plan/EggStorePage.test.tsx`、`npx tsc -b`、`node tools/lint-copy.mjs`；如有改动其它相关文件，补对应相关测试。全量 verify 由 lead/收尾按需跑，不重复跑全量。
- 在 `D:\roco-build\wt-egg-special-medal-1225` 新 worktree 从最新 `origin/test@b41e360f` 开 `fix/egg-special-medal-2026-12-25`；先红后绿；提交实现+回执（可含回执 docs），推送该分支到 origin。**不合并 test、不部署、不迁移、不打包**；回传分支 SHA、commit、命令输出、未做项。

## 已定边界

- 只显示现有图标（`/ui/medals/1001.png` 大块头、`/ui/medals/1002.png` 小不点；若显式 `满体重/零体重` 仍按其带缎带图）；不把中间体重强行算成牌子；缺 species/eggSize/weight → 仍「—」，不写假值。
- 先认 `egg.body` 的合法显式标注，其次 `deriveBody`；列表与详情小卡对同一颗特殊蛋的 `alt`/`src` 必须一致。
- 普通蛋未标注列表仍「—」（既有测试保持绿）；待标注/串窝和 `docs/pr` 不处理。

## 下一步

已完成：实现分支 `fix/egg-special-medal-2026-12-25@e4b64b8a` → lead 复核 103/103、tsc0、lint0、receipt strict → 合入 `origin/test@caf6e580` → 代码/发布闸门 + strict 回执 + dry-run → CF test `c4a9ff8a` + HK `/test/` `ok-caf6e580` 部署并回读通过；真实浏览器 390/375 两视口列表/详情一致、无横向溢出、console 干净。详见 `docs/汇报/回执-发测试站-蛋仓特殊蛋体型奖牌-2026-12-25.md`。不自动正式发布/打包。

## 停止条件

需改后端/数据契约/schema、需改验证口径或普通蛋既有行为、需新图标/新布局/新依赖，或发现根因不在此路径：停下写回执/回报，不硬绕。
