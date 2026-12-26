---
id: T-20261226-09
title: 两个线上反馈修复发测试站：活动蛋误挂亲本 + 家园卡片异色头像
type: M
state: running
priority: P0
owner: lead
executor: lead（复核/合并/构建/发版）；实现 egg-autolabel-fix（T-07）、home-shiny-avatar（T-08）
worktree: D:\roco-build\wt-test-fixes-1226（集成/构建）
branch: origin/test（集成提交 93f73608 → 推送 fast-forward）
spec: docs/任务卡/T-20261226-07-activity-egg-autolabel.md；T-20261226-08-home-shiny-avatar.md
prototype: 无新界面布局；数据规则修复 + 已有异色头像接线
acceptance: docs/验收/活动蛋误标亲本-验收-2026-12-26.md；docs/验收/家园卡片异色头像-验收-2026-12-26.md；发版回执 `docs/汇报/回执-发测试站-活动蛋误标与家园异色头像-2026-12-26.md`
gate: [deploy]
approval: "用户 2026-12-26 09:46 报活动蛋误标亲本并要查规则；09:56 补充家园也能孵异色蛋、别误杀；09:59 确认只标家园来源明确蛋/历史只清活动礼包蛋/别改坏问题25。09:47 报家园卡片没接入异色头像。两次均为本轮明确修复请求；只发测试站，正式站/打包/D1 不动。"
created: 2026-12-26
updated: 2026-12-26
next_check: 2026-12-26
---

# T-20261226-09 · 活动蛋误挂亲本 + 家园卡片异色头像 测试站发版

## 来源/范围
- **活动蛋自动标注修复**：`fix/egg-autolabel-special-2026-12-26@f286084c`（`egg-autolabel-fix` / T-07），共享 `autoLabelEggs` + `EggStorePage` 读取保护 + 测试/回执；规则：只标 `provenance==='self-bred'`（不分 kind，保留家园自产异色/特殊蛋）；历史自愈仅清 `kind==='special'&&specialCategory==='activity'` 且非 self-bred、旧自动写入的误标，释放 `matchedEggId`；不改问题25 的 `deriveBody`/奖牌推算/页面。
- **家园卡片异色头像**：`fix/home-shiny-avatar-2026-12-26@b5fbfbed`（`home-shiny-avatar` / T-08）：`PairCardPet.isShiny?` → `PairingPetCard` → `PetAvatar shiny`；`petCardOf`/`ownCardOf` 映射 `OwnedPet.isShiny`；主配窝卡、母本详情、待补母本等；不伪造 remote-only 无本机匹配的异色状态。
- lead 在集成 worktree `D:\roco-build\wt-test-fixes-1226` 基于最新 origin/test@15414667 顺序 `--no-ff` 合并两分支，无冲突，当前 `93f73608`。已跑：tsc exit0、lint 新增0、定向 13 文件 433 tests passed、functions 23 文件 209 tests passed、全量 root `--minWorkers=1 --maxWorkers=2` **345 files passed | 2 skipped（347）/ 3548 tests passed | 2 skipped（3550）** exit0。
- 发布范围：**仅测试站 CF test + HK `/test/`**；正式站未动/未打包/未 D1。构建/部署/gate/dryrun/两站回读同 T-06 流程；回执 `回执-发测试站-活动蛋误标与家园异色头像-2026-12-26.md`（strict）。
- 验收：用户用新版打开「换蛋→蛋仓」那颗瑰眼仔活动蛋：无亲本/不再系统标注，问题25体型奖牌仍正常；真实自产异色蛋/普通蛋保持自动标注；家园配窝卡及母本详情异色头像显示 `icon_yise.png`、普通不变；远程-only 无本机个体匹配可能无 isShiny 已知限制。
- 回滚：上一版 CF test `6b742536` / `index-BjNQS3Lh.js`；HK 上一版 tar `dist-hk-test-aa53f9f0.tar.gz`（`index-DN_LOGFs.js`）。
- 停止条件：测试/构建/回读失败即停；不碰正式站/打包/D1。

## 下一步
1. 提交/快进推送 `origin/test`；从干净（本 worktree）构建 CF/HK。
2. 写发版回执（含命令/哈希/回读/浏览器自验若有）→ strict → gate deploy → dry-run → CF deploy + HK 上传/解压 → 两站/正式回读。
3. 回填本卡/回执/验收清单状态，收尾汇报用户轻量看点。
