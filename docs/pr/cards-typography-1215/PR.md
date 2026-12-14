# 卡片字号 / 对比度 / 母本卡自适应列（S47–S51）

## 改了什么

分三组、共 6 个源码文件：

1. **收集页错误态与筛选触区（S47）** — `src/ui/plan/EggMatchingHub.tsx`
   - 「去计划添加」「重试同步」和错误条里的「重试」实际可点高度抬到 44px（`-my-2 min-h-[44px]`，视觉高度不变）；
   - 筛选三态按钮同理，不再只有 24px 高；
   - 错误条文字 `text-rose-700` → `text-rose-800`，红字在浅底上更深一档。
2. **配窝卡字号与对比度（S48）** — `src/ui/NestPlanCard.tsx`
   - 长名档、蛋组标签 `9px` → `10px`；
   - 详情行 `slate-500` → `slate-600`；
   - 盒子位置 `9px slate-400` → `10px slate-500`；
   - stats 两档（大卡 9px / 小卡 8px）统一 `10px`。改完后这张卡里没有小于 10px 的字。
3. **精灵卡与母本卡小字号收敛到 10px（S49 / S50）** — `src/index.css`、`src/ui/theme/portrait-card.css`、`src/ui/HomePairCards.tsx`
   - `.pc-head / .pc-egg / .pc-voice / .pc-gender / .pc-nature / .pc-footer` 等从 7.5–9px 统一到 10px（两份 CSS 同步，避免竖屏与横屏两套规则漂移）；
   - 竖屏 `.home-pair-head` 的 `0.58rem` 换成 `10px`（rem 随根字号漂）；
   - 精灵背包卡 footer 的 `主号 · 盒子01` 从 9.5px 抬到 10px，颜色 `slate-500` → `slate-600`；
   - `@container` 窄卡档 `pet-card-sizes` 的 7px / 6px 和 `pet-card-position` 的 6px 都抬到 10px。
   - `HomePairCards.tsx` 只改一个颜色：`text-slate-400` → `text-slate-600`。
4. **母本卡列数改自适应（S51）** — `src/ui/MotherView.tsx`、`src/index.css`
   - 卡片行去掉写死的 `grid-cols-4`，排序两分支都用 `repeat(auto-fill, minmax(44px, 1fr))`；
   - `index.css` 里 1000px / 1250px 两个断点的 `repeat(5|6, minmax(0,1fr))` 同样换成自适应（只改母本卡两处）。

## 为什么（对应 issue / 交接文档）

- 用户 2026-12-14 在测试站逐屏标注：卡面上 7–9px 的字在手机上读不了，配窝卡/错误条的红字偏灰；
- 母本卡一行固定 4 张时，卡片只有 43–37px 宽，触区小于 44px 的可用下限（回执 `docs/汇报/回执-S51-母本卡自适应列-2026-12-14.md` 已记 8 项触区不足）；
- 方案对比页 `docs/preview/母本卡列数对比-2026-12-14.html`（4 列 / 3 列 / 自适应）经用户选定「自适应」后才实施。

相关回执：
- `docs/汇报/回执-S47-收集页错误态-2026-12-14.md`
- `docs/汇报/回执-S48-母本卡窄屏-2026-12-14.md`
- `docs/汇报/回执-S49-配窝卡字号-2026-12-14.md`
- `docs/汇报/回执-S50-精灵卡小字号-2026-12-14.md`
- `docs/汇报/回执-S51-母本卡自适应列-2026-12-14.md`

## 涉及的产品口径

- 卡面上的次要文字**不小于 10px**，不再靠 7–9px 硬塞信息；
- 母本卡**列数随容器自适应**，单卡不低于 44px；不再出现一行 8 张、每张 43px；
- 只动字号、颜色与栅格，**不动卡片几何**（卡高 104、圆角 12、内边距 4、描边 1 都保持），也不动竖屏卡语义；
- 蛋组筛选、分类、排序逻辑均未改。

## 验证

```
$ npx tsc -b
TSC_EXIT=0
```

相关单测（4 个文件 60 条，全部通过）：

```
$ npx vitest run src/ui/MyPets.test.tsx src/ui/PetCard.test.tsx src/ui/PetList.test.tsx src/ui/myPetsFilterStore.test.ts
 ✓ src/ui/PetCard.test.tsx (11 tests) 297ms
 ✓ src/ui/myPetsFilterStore.test.ts (25 tests) 1022ms
 ✓ src/ui/MyPets.test.tsx (13 tests) 1016ms
 ✓ src/ui/PetList.test.tsx (11 tests) 1345ms
 Test Files  4 passed (4)
      Tests  60 passed (60)
```

> 说明：本机受限沙箱下 esbuild 子进程会被拒（`spawn EPERM`），上面这组是在放开沙箱后跑出的真实输出；未跑全量 `npm run verify`（按项目约定，日常只跑相关测试）。

### 改动前后的实测值（同一台机器、同一份 mock 数据）

用 `tools/preview/s49-crop.mjs`、`tools/preview/s47-s51-shots.mjs` 在 1280×800（16:10，命中横屏卡媒体查询）与 1180×820、390×844 下读取 `getComputedStyle`：

| 位置 | 改前 | 改后 |
| --- | --- | --- |
| 精灵卡 `主号 · 盒子01` | 9.5px，对比度 4.36 | 10px，对比度 6.94 |
| 精灵卡「高100% · 重100%」 | 10.5px（`@container` 窄卡档 7px） | 10px 统一 |
| `.pc-head` / `.pc-nature` | 7.5px | 10px |
| `.pc-footer` / `.pc-footer-inner` | 9px | 10px |
| 母本卡 390×844 | 4 列 / 单卡 89px | 7 列 / 单卡 49px |
| 母本卡 1180×820 | 8 列 / 单卡 43px | 7 列 / 单卡 49px |

## 界面变更

屏宽 390×844、1180×820、1280×800（16:10），前后并排图（左 before、右 after）：

| 场景 | 图片 |
| --- | --- |
| 母本卡 390×844（4 列 89px → 7 列 49px） | [compare-390-mother.png](https://raw.githubusercontent.com/EavonChan/roco-toolbox/friend/cards-typography-20261215/docs/pr/cards-typography-1215/compare-390-mother.png) |
| 母本卡 1180×820（8 列 43px → 7 列 49px） | [compare-1180-mother.png](https://raw.githubusercontent.com/EavonChan/roco-toolbox/friend/cards-typography-20261215/docs/pr/cards-typography-1215/compare-1180-mother.png) |
| 精灵背包卡 1180×820 | [compare-1280-inventory.png](https://raw.githubusercontent.com/EavonChan/roco-toolbox/friend/cards-typography-20261215/docs/pr/cards-typography-1215/compare-1280-inventory.png) |
| 单卡放大（4x） | [compare-card.png](https://raw.githubusercontent.com/EavonChan/roco-toolbox/friend/cards-typography-20261215/docs/pr/cards-typography-1215/compare-card.png) |
| 卡底两行（9.5px/4.36 → 10px/6.94） | [compare-card-footer.png](https://raw.githubusercontent.com/EavonChan/roco-toolbox/friend/cards-typography-20261215/docs/pr/cards-typography-1215/compare-card-footer.png) |
| 375×812 计划收集 / 配窝 | [compare-375-swap.png](https://raw.githubusercontent.com/EavonChan/roco-toolbox/friend/cards-typography-20261215/docs/pr/cards-typography-1215/compare-375-swap.png) |

像素差异（`docs/pixdiff-1215.py`，单通道差 ≥8 记为变化）：

```
before-1180-mother.png:  diffPixels=214720/967600 (22.19%) bbox=(108, 24, 876, 820)
before-390-mother.png:   diffPixels=111341/1316640 (8.46%) bbox=(38, 891, 575, 1646)
crop-before-footer.png:  diffPixels=3716/51968 (7.15%)   bbox=(289, 14, 514, 53)
before-1180-collection.png: diffPixels=3525/967600 (0.36%)
```

复现方式（需两个 dev server）：

```
# before = 本 PR 的 base（origin/test）
cd .wt-before-1215 && npx vite --host 127.0.0.1 --port 5401 --strictPort
# after  = 本分支
npx vite --host 127.0.0.1 --port 5173 --strictPort
BEFORE_URL=http://127.0.0.1:5401/ AFTER_URL=http://127.0.0.1:5173/ \
  node docs/pr/cards-typography-1215/shots/s47-s51-shots.mjs
BEFORE_URL=http://127.0.0.1:5401/ AFTER_URL=http://127.0.0.1:5173/ \
  node docs/pr/cards-typography-1215/shots/s49-crop.mjs
```

截图脚本与像素比对脚本都在 `docs/pr/cards-typography-1215/shots/`（`docs/**` 不计入 8 文件额度）：

```
python docs/pr/cards-typography-1215/shots/pixdiff-1215.py
python docs/pr/cards-typography-1215/shots/sbs-1215.py
```

## 越界声明

- 本 PR **只含** 6 个源码文件（`src/index.css`、`src/ui/theme/portrait-card.css`、`src/ui/HomePairCards.tsx`、`src/ui/MotherView.tsx`、`src/ui/NestPlanCard.tsx`、`src/ui/plan/EggMatchingHub.tsx`），未超 8 文件；源码 +47 / −48 行。
- `src/ui/MotherView.tsx` 与 `src/ui/plan/EggMatchingHub.tsx` 属项目 `CONTRIBUTING.md` 列的**热点文件**：只改了字号/颜色/栅格声明，没有动数据流、排序与筛选逻辑。
- 未包含收集页横屏标签（身高/体重）那批改动，它在独立 PR。
- 未包含 `docs/backup-20261215-0415/`（本地备份）与任何临时脚本。
- 未发版、未改线上。

## 归属工作区

- 工作区：`D:\Code\roco-toolbox-clone`
- 分支：`EavonChan:friend/cards-typography-20261215` → `test`
- 规模：6 个代码文件，+47 / −48 行（截图与 `docs/` 证据不计入）
- 基线：`origin/test` @ `06ca35de`（已 rebase 到最新 test，无冲突）
