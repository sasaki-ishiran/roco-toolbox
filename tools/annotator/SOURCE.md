# 测试站注入的标注脚本来源（S22，2026-12-06）

注入到测试站的内容 = **S10 的脚本原文** + 一层注入胶水；构建期由
`tools/annotator/vite-plugin.mjs` 组装成 `virtual:roco-annotator`。

| 文件 | 来源 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| `annotator.js` | `docs/preview/mobile-annotator.js` @ `feat/market-1206` `d71dafa`（S10 精细选择版） | 40,915 B | `238172951861BFA5180C9BA114FABB25C7D6BC1C9BE70B9C95A77D5998B47182` |
| `mobile-annotator.css` | `docs/preview/mobile-annotator.css` @ 同一提交 | 9,940 B | `8FEA2D64B47AE41410514D3D5AB7071D25F6F57AE73949F4AB7FAA6166EF7F97` |
| `host-bridge.js` | 本会话新增（注入胶水，不属于 S10 交互） | — | 构建时随 bundle 生成 |

S10 精细选择版（2026-12-06 深夜）：默认 `fineMode = true`，点最深元素，标题栏有「选中父级」
（`#ma-parent`），选择器由脚本自己的 `selectorFor()` 生成、`resolveSel()` 用 `querySelector(sel)` 定位；
另含左滑红块删除（`.ma-swipe-del` / `#dc2626`）、复位真正还原（`applyAllMoves` / `resetMove`）、
按钮文案「清空挪动并复位」。注入侧没有改它的交互。

**当前版本没有调用 `window.__ROCO_ANN_BRIDGE__.anchor()`**（`annotator.js` 内没有该调用，实测 grep
无命中）：它用自己生成的选择器直接 `querySelector`，所以刷新后定位不依赖桥的 `data-ann`；
桥的按需锚点仍保留，S10 若在后续版本加调用即可接上。

## 胶水只做四件事（不改 S10 的标注交互）

1. **按需锚点，不预改写 DOM**：注入后不给全页 `data-testid` 预打 `data-ann`；
   只有被标注的那个元素在保存时由 S10 调 `window.__ROCO_ANN_BRIDGE__.anchor(el[, selector])`
   补一个唯一 `data-ann`（值 = 选择器哈希 id），并记进本机 `roco.annot.anchors.v1`。
   刷新 / React 重渲染后 `rehydrate()` 按记录补回；旧版按 `data-testid` 存下的标注只给
   那些被标注过的元素补一次，保证升级后旧列表还能定位。
2. 样式改绝对路径 `/mobile-annotator.css`：S10 按相对路径注入，SPA 子路由下会 404。
3. 真页面横竖屏：`requestFullscreen()` + `screen.orientation.lock('landscape'|'portrait')`，
   不支持时提示「请手动旋转手机」；按钮挂在 S10 抽屉标题栏里（`#ma-orient`）。
4. `window.__ANN_KEY` 用独立的 `roco.annot.test.v1`，不和原型页混。

不会做的事：不改 `document.body.innerHTML`、不替换页面 CSS、不改 class/style/文本；
只给「被标注过的那几个元素」加一个 `data-ann` 属性。

### 调用契约（S10 调用，`window.__ROCO_ANN_BRIDGE__`，version 1）

| API | 契约 |
| --- | --- |
| `selectorOf(el)` → `string` | 算这个元素的稳定 CSS 路径（最近的 `data-ann`/`data-testid` 祖先 + 子级 `tag` / `nth-of-type`），只读、不碰 DOM。 |
| `anchor(el, selector?)` → `{ selector, ann } \| null` | 保存时调用：给这个元素补唯一 `data-ann`（`ann` = `sel` + 选择器哈希；已有则不覆盖），把 `{ page, selector, ann }` 记进 `roco.annot.anchors.v1`；传了 `selector` 就用传入的。 |
| `rehydrate()` → `number` | 按本机记录把当前页元素的 `data-ann` 补回去（桥会在刷新 / DOM 变化 / 路由变化时自动调，S10 也可手动调），返回命中条数。 |
| `anchors()` → `Array<{ page, selector, ann, at }>` | 读当前本机全部锚点记录，只读。 |

S10 保存一条标注时，最小接法：

```js
var bridge = window.__ROCO_ANN_BRIDGE__;
if (bridge) {
  var rec = bridge.anchor(targetEl); // 补 data-ann 并持久化，返回 { selector, ann }
  // 需要自定义路径时：bridge.anchor(targetEl, mySelector)
}
```

没有 `window.__ROCO_ANN_BRIDGE__`（例如直接在原型页引入 S10 脚本）时，S10 按原逻辑跑即可，不要强依赖桥。

## S10 更新后怎么换

1. 用新文件整份覆盖 `tools/annotator/annotator.js`（以及需要时的 `mobile-annotator.css`），
   **不要在注入侧改它的交互**；
2. 重新构建：`VITE_ANNOTATOR=1 npm run build`，插件 banner 与
   `dist/annotator.js` 会自动带上新哈希；
3. `node --test tools/test/annotator-injection.test.mjs` 与
   `node --test tools/test/annotator-mobile.test.mjs` 复跑一遍；
4. 若 S10 的最终版自带横竖屏控件，删掉 `host-bridge.js` 里第 3 段即可。
