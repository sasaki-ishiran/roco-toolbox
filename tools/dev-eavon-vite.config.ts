import { defineConfig, mergeConfig } from 'vite';
import baseConfig from '../vite.config';

/**
 * 仅 `tools/dev-eavon-live.ps1`（eavon 局域网开发模式）使用。
 *
 * 为什么不直接用 `vite.config.ts` 默认的依赖预构建扫描：
 * Vite 默认会把仓库根下所有 `**\/*.html` 当成 optimizeDeps 扫描入口；本仓库根目录还有
 * `原型/`、`docs/preview/`、`tools/preview/` 等大量设计预览页，它们可能引用实验中的
 * 组件或已改名的导出，一旦扫描失败，手机端的 dev server 首次加载就会报错/退出。
 * 手机开发只需要真正的应用入口 `index.html`，所以这里只把扫描入口收窄为它。
 *
 * 其余配置（React 插件、PWA、解析器 dev bundle、路径别名等）完全沿用根目录 vite.config.ts，
 * 不影响 `npm run dev` / `npm run build`。
 */
export default mergeConfig(
  baseConfig,
  defineConfig({
    optimizeDeps: {
      entries: ['index.html'],
    },
    server: {
      watch: {
        // 仓库里还有大量与手机页面无关的目录：Android 构建缓存、文档、原型、截图等。
        // 不忽略的话，任何写入都会触发整页 reload —— 手机正选文件 / 导入时被刷新，导入就丢了。
        ignored: [
          '**/.dsh-tmp/**',
          '**/.wt-*/**',
          '**/android-shell/**',
          '**/backup/**',
          '**/deliverables/**',
          '**/dist*/**',
          '**/docs/**',
          '**/tmp-diag/**',
          '**/test-results/**',
          '**/原型/**',
          '**/assets/**',
          '**/补充数据/**',
        ],
      },
    },
  }),
);
