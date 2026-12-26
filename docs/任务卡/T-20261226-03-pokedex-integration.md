---
id: T-20261226-03
title: 最新图鉴 feat/pokedex-20261225 按最新 test 实现（收集页第4入口）
type: L
state: running
priority: P0
owner: lead
executor: pokedex-impl-1226（opencode-go/deepseek-v4.1-flash 子代理）
worktree: D:\roco-build\wt-pokedex-1226
branch: feat/pokedex-2026-12-26
spec: 朋友分支 refs/remotes/fork/pokedex-20261225@21f1e481（5 个图鉴提交 24f14c8c..21f1e481）
prototype: 用户 2026-12-26 08:08：最新图鉴整体先按朋友实现，放测试站验收
acceptance: docs/验收/图鉴-Pokedex-验收清单-2026-12-26.md
gate: [code]
approval: "用户 2026-12-26 08:08：最新图鉴这个可以整体先按照他这个来实现，放到测试站，我验收一下这个，你着重写一下验收清单。"
created: 2026-12-26
updated: 2026-12-26
next_check: 2026-12-26
---

# T-20261226-03 · 最新图鉴（Pokedex）集成实现

## 目标
把朋友最新图鉴分支 `feat/pokedex-20261225@21f1e481` 的 **5 个图鉴提交**按当前最新 `origin/test@0c57b2a5` 重放，保留产品行为与测试，使测试站能整体验收「收集 → 图鉴」。

## 来源 refs（已 fetch 本地）
- `refs/remotes/fork/pokedex-20261225` = `21f1e481085503283c2308dc092769a1f64ed7b8`；基线是旧 UI 分支快照 `24f14c8c`（含旧 `friend/eavon-ui-polish` 改动），**只取** `24f14c8c..21f1e481` 这 5 个 commit：
  - fed3b2b0 收集页新增图鉴（674形态/搜索筛选/详情/拥有统计）
  - 727191c5 宽屏与手机横屏响应式
  - cd14725a 小卡改版（三列网格、18系官方系别图标、头像放大）
  - bbf8821b 筛选区复用母本瓦片并支持折叠其他形态
  - 21f1e481 搜索与筛选移入独立筛选页
- 5 commits diff约 33 files +4231/-21（含 18 个 `public/ui/types/icon-type-*.png`、`src/domain/pokedex.ts|test`、`src/ui/Pokedex.tsx|test`、PokedexTypeIcon、Collection/navigation/lastTab、primitives/EggGroupTile、index.css 等）。**不把 `24f14c8c` 之前旧 snapshot 的 178 文件带进来。**

## 做法与边界
- 独立 worktree `D:\roco-build\wt-pokedex-1226`，分支 `feat/pokedex-2026-12-26`，基于最新 `origin/test@0c57b2a5`（可 fetch 确认）。建议 `git cherry-pick -x 24f14c8c..refs/remotes/fork/pokedex-20261225` 或逐 commit 重放；遇冲突在最新 test 上适配，保留图鉴完整行为/全部测试。
- 不改掉当前 test 已上线内容（如 tourActive、蛋仓特殊蛋体型奖牌等）；本次不要求合并其他 PR（#155 等），但不要回退它们；若后续 lead 合并到含已采择 PR 的 test 出现文件冲突，由 lead 再派小修。
- 可修改白名单：图鉴相关的上述源码/测试/资产及必要的冲突适配，加上回执 `docs/汇报/回执-图鉴Pokedex集成-2026-12-26.md`；**2026-12-26 08:3x lead 追加授权**：`vite.config.ts` 的 VitePWA injectManifest `maximumFileSizeToCacheInBytes: 3 * 1024 * 1024` 一行+注释（图鉴静态 import `data/pets.json` 1.47MB 进主包后 index≈2.52MB，超过 Workbox 默认 2MiB 预缓存上限；仅此必要构建适配，不改依赖/懒加载/产品逻辑，风险写入回执）。不改任务卡/验收文档（验收由 lead/独立方写）；不碰 package.json/lockfile/依赖/其它无关模块；不部署/不合并 test/不打包/不写 GitHub。
- 新图鉴验收清单由 lead 编写（重点：收集第4入口、674形态、三列卡/官方系别图标、搜索、筛选独立页、拥有状态/进度、详情字段、折叠其他形态、响应式、空态/缺数据、返回状态保持）——实现方确保对应测试覆盖通过，发现与朋友描述不一致处回报 lead。
- 测试前先复跑朋友的原图鉴测试确认在最新 test 上红→绿；不删弱/删除断言。新增/调整只为适配冲突和当前 test 行为。
- 运行相关测试至少：`src/domain/pokedex.test.ts`、`src/ui/Pokedex.test.tsx`、`src/ui/pokedexResponsive.test.ts`、`src/ui/Collection.test.tsx`、`src/ui/lastTab.test.ts`、`src/ui/navigation.test.ts`、`src/ui/primitives/EggGroupTile.test.tsx`（及本次适配到的其它文件）；`npx tsc -b`；`node tools/lint-copy.mjs`；若可行再跑一次 `npx vitest run` 全量并贴结果。
- 写 strict 回执（真实命令/输出、逐 commit 重放与冲突改法、未做边界、`## 交接` 9字段）；commit 并按分支名 push 到 origin（`git push -u origin feat/pokedex-2026-12-26`）；回传 commit SHA、分支、测试结果、任何口径差异/未完成。lead 复核后并入 test 发测试站。

## 验收命令（最低）
- `npx vitest run src/domain/pokedex.test.ts src/ui/Pokedex.test.tsx src/ui/pokedexResponsive.test.ts src/ui/Collection.test.tsx src/ui/lastTab.test.ts src/ui/navigation.test.ts src/ui/primitives/EggGroupTile.test.tsx`
- `npx tsc -b`、`node tools/lint-copy.mjs`
- `node tools/check-receipt.mjs docs/汇报/回执-图鉴Pokedex集成-2026-12-26.md --strict`
- 可选：真实浏览器 390/375/宽屏截图自验（用户将整体验收，不需新原型）。

## 已定边界
用户已同意以朋友图鉴整体实现为准上测试站验收；不改设计方向、不主动扩功能、不并入旧 snapshot 非图鉴改动。上线由 lead 统一。

## 停止条件
需要重新设计交互/改变图鉴内容口径、无法在最新 test 同时保留当前功能与图鉴测试、需要新后端/数据源或图标缺失不可用 → 停下回报 lead。
