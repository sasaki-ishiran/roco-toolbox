/**
 * 浏览器运行时适配（Batch 0 独立 WASM 静态资产版）：
 * - Vite 浏览器构建与开发态命中 package.json 的 `#roco-runtime` `browser` 条件；
 * - 通过 `?url` 将 `rust/bridge/dist/roco.wasm` 作为独立静态资产输出到 `dist/assets/roco-<hash>.wasm`，
 *   不内联进 JS，不阻塞首屏渲染，也不撑爆 Workbox precache；
 * - 由 `initRustBridge()` 按需或首屏后异步调用 `WebAssembly.instantiateStreaming(fetch(wasmUrl))`
 *   （带 `arrayBuffer` 兜底，兼容未返回 `application/wasm` MIME 的托管环境）。
 */
import wasmUrl from '../../rust/bridge/dist/roco.wasm?url';
import { wasmInvoker } from './rocoRuntimeWasm.js';

export function resolveBridge() {
  // 浏览器端禁止同步阻塞主线程编译大体积 WASM；由 initRustBridge() 异步预热。
  return null;
}

export async function initBridge() {
  if (typeof fetch !== 'function' || typeof WebAssembly === 'undefined') {
    return null;
  }
  const response = await fetch(wasmUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch Rust WASM asset (${response.status}): ${wasmUrl}`);
  }
  let instance;
  const contentType = response.headers.get('content-type') || '';
  if (
    typeof WebAssembly.instantiateStreaming === 'function'
    && contentType.toLowerCase().includes('application/wasm')
  ) {
    // 直接消费原始响应流，避免 response.clone() 对 2.4MB 流做 tee() 引发背压挂起
    const streaming = await WebAssembly.instantiateStreaming(response);
    instance = streaming.instance;
  } else {
    const bytes = await response.arrayBuffer();
    const fallback = await WebAssembly.instantiate(bytes);
    instance = fallback.instance;
  }
  return wasmInvoker(instance.exports);
}
