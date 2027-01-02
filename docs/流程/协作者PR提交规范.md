# 协作者 PR 提交规范（1 页速查）

> 面向外部协作者与朋友贡献。目标很简单：**让每一个好改动都能快速看懂、零冲突合入测试站**，避免大包 PR 拆包返工。

## 1. 分支与拆包原则

1. **从最新 `origin/test` 切分支**：提交前先 `git fetch origin`，基于 `origin/test` 开独立主题分支（不要从老分支或 `main` 叠罗汉）。
2. **一件事一个 PR**：每次 PR 聚焦单一主题，优先控制在 **< 30 个代码文件 / < 1500 行改动**（文档、截图等证据文件不计入代码阈值），并能通过只读预检：
   ```bash
   node scripts/review-pr.mjs HEAD --base=origin/test
   ```
3. **三类改动分开提 PR**，不要混在同一个提交里：
   - **规则 / 逻辑改动**（`src/domain/`、`src/shared/`、`functions/`、`rust/`）
   - **UI / 页面改动**（`src/ui/`、样式、交互与文案）
   - **构建 / 架构大改**（`vite.config.*`、`package.json`、跨端壳子、WASM/运行时基建等，先小步合基建再分批切业务）

## 2. 请勿碰的文件（由主线统一维护）

- **主线共享台账**：`docs/采择记录.md`、`docs/backlog.json`、`docs/项目记忆/*`、`docs/设计资产/registry.json`（改了极易产生合并冲突，由主控在合入后统一登记）。
- **数据库迁移与敏感配置**：`functions/schema.sql`、线上部署脚本与正式站配置，除非提前约定专项改动。
- **临时调试与原型文件**：不要提交 `public/*.html` 调试页、`tools/tmp-*`、`*.log`、临时截图或构建产物目录。

## 3. 最小验证命令清单

提交 PR 前按改动范围执行对应检查即可：

```bash
# 1) PR 范围与禁区预检（必跑）
node scripts/review-pr.mjs HEAD --base=origin/test

# 2) 改动相关单测（示例：共享层 / 领域层 / 后端）
npx vitest run src/shared src/domain
npm run test:functions

# 3) 类型检查与生产构建（必跑）
npm run build
```

> 若改动涉及 `desktop/`，顺手跑 `node --test desktop/*.test.cjs`；涉及 `functions/` 或共享运行时，可按需用 `npx wrangler pages functions build` 确认 Worker 打包无报错。

## 4. 提交前自查 4 条

- [ ] **基底干净**：分支基于最新 `origin/test`，`git diff --stat origin/test...HEAD` 里没有夹带无关老改动或临时文件。
- [ ] **主题单一**：逻辑、UI、构建大改已拆开，代码量在 `review-pr.mjs` 阈值内（< 30 文件 / < 1500 行）。
- [ ] **台账未动**：未修改 `backlog.json`、`采择记录.md`、`项目记忆/*`、`registry.json`。
- [ ] **验证已绿**：对应单测与 `npm run build` 均已通过；PR 说明里用 2–3 句话写清「改了什么、为什么改、怎么验证」。
