---
id: T-20270101-01
title: 手机悬浮窗 HUD + 附近雷达 & 赛季奇遇页二期实机精修
type: L
state: done
priority: P1
owner: lead
executor: lead
created: 2027-01-01
updated: 2027-01-01
next_check: 2027-01-01
acceptance: npx tsc -b && npx vitest run src/ui/Nearby.test.tsx src/ui/NearbyBattleCard.test.tsx src/ui/NearbyMap.test.ts src/ui/analyticsEvents.test.tsx src/nearby/useNearbyOverlayPush.test.tsx src/ui/BattleHudOrb.test.tsx src/ui/profile/sections/NearbyFilterSummary.test.tsx --minWorkers=1 --maxWorkers=1 && node tools/lint-copy.mjs
source: docs/验收/手机悬浮窗HUD与附近雷达二期-验收用例-2027-01-01.md
---

# T-20270101-01：手机悬浮窗 HUD + 附近雷达 & 赛季奇遇页二期实机精修

- **状态**：done（代码/单测通过；内测 APK 已在 `BI8LHU7LPNS4ZHLN` 真机 `install -r` 成功并完成真机复验；CF+HK 测试站最终 r4 产物已部署并公网回读一致，见回执）
- **基线**：`lead/test@8eb3a835`（与 `origin/test` 同步，分支 `lead/test`）
- **白名单**：`NearbyPanelController.java`、`NearbyOverlayModel.java`、`BattleOverlayController.java`、`BattleHudView.java`（新增共享 HUD 视图）、`useNearbyOverlayPush.ts`、`overlayMode.ts`、`unifiedTarget.ts`（新增统一目标判定）、`Nearby.tsx`、`NearbySettingsSheet.tsx`、`NearbyRadar.tsx`、`NearbyMap.tsx`、`NearbyBattleCard.tsx`、`NearbyAlertCard.tsx`、`BattleHudOrb.tsx`、`overlayPayload.ts`、`profile/sections/NearbyFilterSummary.tsx`、对应单测、验收单 `src/data/acceptanceChecklist.json`、本卡/验收/回执文档。
- **目标**：完成二期精修：悬浮球贴合原图标圆角方形与绿/红呼吸灯环（按用户实机反馈取消黑边）；战斗区改为轻量顶栏 + 满宽矩形核心区（徽章带 + 3 列数据卡），保留负分贝与 S6 三守卫；主界面 Tab 联动悬浮窗且尊重双开；前端进页性能、两行焦点卡、统一提醒目标、内联性格筛选与文案收紧；编内测包直装手机，推 `lead/test:test`，部署并回读 CF 与香港测试站。
- **非目标**：不发布正式站（禁止 `--branch main`）；不改正式 APK/清单/默认站；不引入新 store（兼容 `nearbyTargetStore` / `battleTargetStore` 老配置）；不重做赛季奇遇主角卡版式或 15 套主题。
- **验收**：见 `docs/验收/手机悬浮窗HUD与附近雷达二期-验收用例-2027-01-01.md`（AC-01–AC-15 + AC-R1–R6）。
- **已定决策**：
  - 悬浮窗未双开（含旧版单项手动值）时跟随主界面模式；只有显式两项都开才是双开锁定。
  - 统一提醒目标 = 名单（gameId）+ 属性条件的合取：只设一组时命中该组即可，两组都设需同时满足；奇遇按 `rewardPetId` 识别名单，属性沿用 `battleTargetHit`。
  - 前端只改白名单文件与对应测试；未使用的旧 `battleFields` 纯函数保留供兼容单测，新 HUD 改用 `battleHeadline/battleBadges/battleBodyLines/battleVoiceValueText`。
  - 用户当轮实机反馈优先：① 悬浮球按原图标改圆角方形并取消外露深色底板（图标与灯环之间零黑边）② 底部胶囊按钮文字居中（状态点绝对定位）③ 删除外层 `profile-section-data`「← 返回首页」，只保留 Nearby 顶栏 `nearby-back-home` 返回键。
- **实机复验记录（2027-01-01 14:38–15:00）**：`adb devices` 已识别 `BI8LHU7LPNS4ZHLN`；最终 APK `4,279,678 B / sha256 c57f5db4…9db5` 已 `Success` 安装；通过 WebView CDP + `adb screencap` 真机验证附近页唯一返回键、底部胶囊实测 DOM 中心对齐（capture cx=134=text cx、orb cx=255=text cx）、统一抽屉与内联性格展开；合成 payload 真机截图确认悬浮球圆角方形灯环紧贴原图标、无黑边。证据在 `D:\roco-build\_archive\T-20270101-01\device\`（`10-orb-no-rim.png/crop`、`12-nearby-final.png`、`12-capsule-crop.png` 等）。
- **下一步**：已收口；用户在手机上看最终内测包与两测试站（验收单 `2027-01-01-r4`）即可。真机 `adb shell input` 被系统安全策略拒绝，原生展开面板的战斗区三列卡未做真机手动点开截图（由 146 Android 单测与代码复核覆盖）；如需真机点开复验可让用户手动点一下悬浮球。
- **停止条件**：出现 `--branch main` 需要执行、或正式站产物受影响时立即停下。
