# 测试站注入的标注脚本来源（S22，2026-12-06）

注入到测试站的内容 = **S10 的脚本原文** + 一层注入胶水；构建期由
`tools/annotator/vite-plugin.mjs` 组装成 `virtual:roco-annotator`。

| 文件 | 来源 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| `annotator.js` | `docs/preview/mobile-annotator.js` @ `feat/market-1206` `93e379a`（S10 最终版） | 36,447 B | `41BDD2D86A6F66254FF3CF3FC3556FD66F009D913BC269BE4550349617F0AE20` |
| `mobile-annotator.css` | `docs/preview/mobile-annotator.css` @ 同一提交 | 9,427 B | `102C3E4C7FD9D2466D308909998ABBCA44F4FF059BD95B61D1F0937D43D4BA1B` |
| `host-bridge.js` | 本会话新增（注入胶水，不属于 S10 交互） | — | 构建时随 bundle 生成 |

S10 最终版新增（2026-12-06 深夜）：左滑红块删除（`.ma-swipe-del` / `#dc2626`）、
复位真正还原（`applyAllMoves` / `resetMove`）、按钮文案「清空挪动并复位」。
注入侧没有跟着改任何交互。

## 胶水只做三件事（不改 S10 的标注交互）

1. `data-testid` → `data-ann`：S10 的脚本只认 `data-ann`，真页面只有 `data-testid`；
   只补属性，不改布局、不改事件，React 重新渲染出的节点由 `MutationObserver` 补齐。
2. 样式改绝对路径 `/mobile-annotator.css`：S10 按相对路径注入，SPA 子路由下会 404。
3. 真页面横竖屏：`requestFullscreen()` + `screen.orientation.lock('landscape'|'portrait')`，
   不支持时提示「请手动旋转手机」；按钮挂在 S10 抽屉标题栏里（`#ma-orient`）。

## S10 更新后怎么换

1. 用新文件整份覆盖 `tools/annotator/annotator.js`（以及需要时的 `mobile-annotator.css`），
   **不要在注入侧改它的交互**；
2. 重新构建：`VITE_ANNOTATOR=1 npm run build`，插件 banner 与
   `dist/annotator.js` 会自动带上新哈希；
3. `node --test tools/test/annotator-injection.test.mjs` 与
   `node --test tools/test/annotator-mobile.test.mjs` 复跑一遍；
4. 若 S10 的最终版自带横竖屏控件，删掉 `host-bridge.js` 里第 3 段即可。
