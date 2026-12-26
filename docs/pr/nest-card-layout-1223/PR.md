# 看板配窝卡布局：平铺 / 堆叠

## 改了什么

把本地已确认但此前拆分 PR 漏掉的「看板配窝卡布局」单独补成 PR，基于最新 `origin/test@1734e2614`，不带旧样式/离线路径/其他混合文件。

- 新增 `src/ui/nestCardLayoutStore.ts`：模块级 store，`flat | stack`，默认 `flat`，持久化 key `roco.nestCardLayout.v1`，非法值回退为 `flat`。
- `src/ui/profile/sections/SettingsSection.tsx`：在「我的 → 动效」弹窗内、动效档位之后与「翻页效果」之前新增「看板配窝卡布局」分组：
  - 平铺（默认）：卡片各自独立排列，一屏看到更多；
  - 堆叠：滚动时卡片层叠吸附，一次聚焦一张；
  - 选中项显示「已选」，带 `aria-pressed` / `data-selected`，与动效总档互不影响。
- `src/ui/NestPlanCard.tsx`：读取并跟随该偏好。
  - 竖屏且选择堆叠时，种公配窝（含一公二母列表）与母本缺口的配窝卡列表启用 `sc-list sc-focus sc-glass` 和 `useStackingCards`；
  - 平铺时只保留 `sc-glass`，不启用吸附；
  - 横屏不启用堆叠，但偏好保留；
  - 一公二母母本卡不参与堆叠。

改动 7 个文件：新增 2（store + test），修改 5（`NestPlanCard.tsx`、`SettingsSection.tsx` 及 3 个相关测试）。

## 截图

同一份 fixture、390×844 视口，在本地实际运行截取：before 为 `origin/test@1734e2614`，after 为 PR 分支。

### 动效弹窗 before / after（左：test 无此栏；右：本 PR 新增「看板配窝卡布局」）

![动效弹窗 before/after](https://cdn.jsdelivr.net/gh/EavonChan/roco-toolbox@1efb4be0a26993a78288aacf1bf9b5ab9f6fd48c/docs/pr/nest-card-layout-1223/before-after-motion-dialog-390.png)

### 新增设置项默认「平铺」

![平铺默认](https://cdn.jsdelivr.net/gh/EavonChan/roco-toolbox@1efb4be0a26993a78288aacf1bf9b5ab9f6fd48c/docs/pr/nest-card-layout-1223/after-nest-layout-options-390.png)

### 点选「堆叠」后的选中态（切回平铺也恢复正常）

![堆叠选中](https://cdn.jsdelivr.net/gh/EavonChan/roco-toolbox@1efb4be0a26993a78288aacf1bf9b5ab9f6fd48c/docs/pr/nest-card-layout-1223/after-motion-dialog-stack-selected-390.png)

单独文件也可在 [after-motion-dialog-390.png](https://cdn.jsdelivr.net/gh/EavonChan/roco-toolbox@1efb4be0a26993a78288aacf1bf9b5ab9f6fd48c/docs/pr/nest-card-layout-1223/after-motion-dialog-390.png) 查看。

## 验证

```text
node tools/check-gate.mjs code --task "T-20261223-03"  → exit 0
npx vitest run src/ui/nestCardLayoutStore.test.ts src/ui/NestPlanCard.test.tsx src/ui/profile/sections/SettingsSection.motionComponents.test.tsx src/ui/profile/sections/SettingsSection.test.tsx src/ui/Dashboard.test.tsx
  Test Files  5 passed (5)
       Tests  120 passed (120)
npx tsc -b → exit 0
```

相关覆盖：

- store：默认 `flat`、切换、持久化恢复、非法值回退；
- 动效弹窗：默认平铺、点堆叠写入 `roco.nestCardLayout.v1` 且 `aria-pressed`/已选切换、切回平铺、不改动 `roco.motion`；
- 看板配窝卡：默认平铺无 `sc-list`/`sc-focus` 且保留 `sc-glass`；切堆叠后种公/母本列表联动生效；重新挂载保持；切回后清掉 class 与 `data-sc-role`；一公二母母本卡不参与；横屏不堆叠且保留偏好；看板页签条不再出现布局开关。

浏览器实测（390×844，同 `backup-sample.json` fixture，控制台无报错）：

- 默认：`nest-layout-option-flat aria-pressed=true`，`stack=false`；
- 点堆叠：localStorage 为 `"stack"`，`stack=true`、`flat=false`；
- 点平铺：恢复 `"flat"`，`flat=true`、`stack=false`。
