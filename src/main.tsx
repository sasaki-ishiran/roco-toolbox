import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// 设计 tokens（DESIGN1，2026-11-28）：只定义 :root 变量，不加任何选择器规则，
// 现有页面的 class 生成结果与渲染结果都不变；原语（src/ui/kit）与后续区块从这里取值。
import './ui/kit/tokens.css';
// 全站画风（2026-12-02）：七档色板变量 + 语义色覆盖，必须在 tokens.css 之后加载。
import './ui/theme/themes.css';
import './index.css';
import {
  applyMaterial,
  applyMaterialScope,
  applyMotion,
  applyMotionComponents,
  applyTheme,
  readMaterial,
  readMaterialScope,
  readMotion,
  readMotionComponents,
  readTheme,
} from './ui/theme/themeStore';
import { reloadWhenUpdated } from './pwa/autoUpdate';
import { isNativeDecoderMode } from './nativeDecoder/nativeDecoderMode';
import { getRustBridgeError, initRustBridge, isRustBridgeReady } from './shared/rustBridge';

// 首屏渲染前先把 <html data-theme> 写上，避免先闪原生色再跳成用户选的档。
applyTheme(readTheme());
// 材质与动效（2026-12-22）：同样在首屏渲染前写到 <html data-material / data-motion>；
// 动效写的是有效档（系统 prefers-reduced-motion: reduce 时「完整」按「轻柔」生效）。
applyMaterial(readMaterial());
// 材质应用范围（2026-12-22）：写 <html data-mat-off>，不应用的类别回退实心原样。
applyMaterialScope(readMaterialScope());
applyMotion(readMotion());
// 组件级动效开关（2026-12-22）：写到 <html data-motion-off>，缺省全开。
applyMotionComponents(readMotionComponents());

/**
 * 液态玻璃折射层用的 SVG 位移滤镜（与原型同参数）。
 * 只注入一次、不占布局；真正显示折射层的是 themes.css 里带 .lg-refract 的玻璃表面，
 * 输入框永远不挂 .lg-refract，避免滤镜扭曲文字。
 */
const GLASS_DISTORTION_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true" focusable="false"',
  ' style="position:absolute;width:0;height:0;overflow:hidden;pointer-events:none">',
  '<defs><filter id="glass-distortion" x="0%" y="0%" width="100%" height="100%">',
  '<feTurbulence type="fractalNoise" baseFrequency="0.01 0.01" numOctaves="1" seed="5" result="turbulence"/>',
  '<feGaussianBlur in="turbulence" stdDeviation="3" result="softMap"/>',
  '<feDisplacementMap in="SourceGraphic" in2="softMap" scale="150" xChannelSelector="R" yChannelSelector="G"/>',
  '</filter></defs></svg>',
].join('');

function ensureGlassDistortionFilter(): void {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('glass-distortion')) return;
  document.body.insertAdjacentHTML('beforeend', GLASS_DISTORTION_SVG);
}
ensureGlassDistortionFilter();

// 部署新版本后自动刷新一次，省得手机用户自己找"刷新"（旧页面跑的是旧 JS）
if ('serviceWorker' in navigator) {
  reloadWhenUpdated({
    controlled: navigator.serviceWorker.controller !== null,
    subscribe: (onChange) => navigator.serviceWorker.addEventListener('controllerchange', onChange),
    reload: () => window.location.reload(),
  });
}

function RustBridgeStatusScreen({
  mode,
  errorMessage,
  onRetry,
}: {
  mode: 'loading' | 'error';
  errorMessage?: string | null;
  onRetry?: () => void;
}) {
  if (mode === 'error') {
    return (
      <div
        role="alert"
        className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center"
        style={{ background: 'var(--bg-canvas, #f8fafc)', color: 'var(--text-primary, #0f172a)' }}
      >
        <div className="text-base font-semibold">核心计算引擎加载失败</div>
        <p className="max-w-sm text-xs leading-relaxed" style={{ color: 'var(--text-muted, #64748b)' }}>
          请检查网络连接后重试；若反复失败，可尝试刷新页面重新获取最新资源。
        </p>
        {errorMessage && (
          <code className="max-w-md break-all rounded bg-black/5 px-2.5 py-1 text-[11px] opacity-75">
            {errorMessage}
          </code>
        )}
        <div className="mt-1 flex items-center gap-2">
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-emerald-700"
          >
            重试加载
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            刷新页面
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-screen flex-col items-center justify-center gap-2 px-6 text-center"
      style={{ background: 'var(--bg-canvas, #f8fafc)', color: 'var(--text-muted, #64748b)' }}
    >
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
      <div className="text-xs">正在准备核心计算引擎…</div>
    </div>
  );
}

/**
 * 小组页纯本地预览（2026-11-19）：`npm run dev` 打开 `?mock=group` 即可。
 * 假后端必须在首屏渲染前装好，否则第一轮请求会打到真实服务端（开发环境会连正式站）。
 * 生产构建里 DEV 恒为 false，这个分支连同 `src/dev/**` 都不会进包。
 */
async function bootstrap(existingRoot?: ReturnType<typeof createRoot>): Promise<void> {
  const root = existingRoot ?? createRoot(document.getElementById('root')!);

  // 必须先完成独立 .wasm 流式实例化，再动态 import App / NativeDecoderPage；
  // 否则业务模块顶层求值（如 recommendedNatures）会在 WASM 就绪前同步触发 RocoBridgeError 白屏。
  const ensureWasmReady = async (): Promise<boolean> => {
    if (isRustBridgeReady()) return true;
    const spinnerTimer = window.setTimeout(() => {
      root.render(<RustBridgeStatusScreen mode="loading" />);
    }, 150);
    try {
      const ok = await initRustBridge();
      return Boolean(ok && isRustBridgeReady());
    } finally {
      window.clearTimeout(spinnerTimer);
    }
  };

  const wasmReadyPromise = ensureWasmReady();

  if (import.meta.env.VITE_ANNOTATOR === '1') {
    // @ts-expect-error 虚拟模块由 tools/annotator/vite-plugin.mjs 构建期提供，不在 src 里、没有 d.ts
    await import('virtual:roco-annotator');
  }

  const devSearch = new URLSearchParams(window.location.search);
  const mockParam = devSearch.get('mock');
  const lanDevHost = window.location.hostname !== 'localhost'
    && window.location.hostname !== '127.0.0.1'
    && window.location.hostname !== '::1';
  const mockEnabled = import.meta.env.DEV && mockParam !== '0'
    && (mockParam !== null || lanDevHost);
  if (mockEnabled) {
    await import('./dev/mockGroup').then((module) => module.installGroupMock());
  }

  const ready = await wasmReadyPromise;
  if (!ready) {
    root.render(
      <RustBridgeStatusScreen
        mode="error"
        errorMessage={getRustBridgeError()?.message ?? '核心计算模块未能完成初始化'}
        onRetry={() => { void bootstrap(root); }}
      />,
    );
    return;
  }

  if (isNativeDecoderMode(window.location.search)) {
    const { NativeDecoderPage } = await import('./nativeDecoder/NativeDecoderPage');
    root.render(<NativeDecoderPage />);
    return;
  }

  const { default: App } = await import('./App');
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
