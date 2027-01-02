/* global __ROCO_WASM__ */
/**
 * 默认运行时适配（Node CLI、脚本、Vitest、测试探针）：
 * 由 package.json 的 `#roco-runtime` `default` 条件选中。
 *
 * 取值顺序：
 * 1. 若测试探针或显式环境注入了 `__ROCO_WASM__`（base64），同步编译为 Wasm 调用器；
 * 2. Node（非 Electron 渲染进程）：优先直接 require 原生 napi 产物 `rust/bridge/dist/roco.node`；
 *    若 `.node` 不存在，则同步读取本地 `rust/bridge/dist/roco.wasm` 并实例化（零异步阻塞）；
 * 3. 产物均缺失或不支持的运行环境 → null（调用方显式抛 RocoBridgeError('bridge-unavailable')）。
 */
import { wasmInvoker } from './rocoRuntimeWasm.js';

/** base64 → 字节，编译成 Wasm 模块并包装成同步调用器。 */
export function wasmBridge(encoded) {
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const api = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  return wasmInvoker(api);
}

export function resolveBridge() {
  const encoded = typeof __ROCO_WASM__ === 'undefined' ? '' : __ROCO_WASM__;
  if (encoded) return wasmBridge(encoded);
  const runtime = globalThis.process;
  if (runtime?.getBuiltinModule && !runtime.versions?.electron) {
    const require = runtime.getBuiltinModule('module').createRequire(import.meta.url);
    const nativePath = '../../rust/bridge/dist/roco.node';
    try {
      require.resolve(nativePath);
      const addon = require(nativePath);
      return (op, args) => JSON.parse(addon.invoke(op, JSON.stringify(args)));
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
    }
    // `.node` 缺失时，尝试从本地文件同步加载 `roco.wasm`（支持仅跑过 --wasm-only 的环境）。
    // 使用 require.resolve 而非 new URL(..., import.meta.url)，避免 Vite/Vitest 将其重写为浏览器静态 URL。
    try {
      const wasmFile = require.resolve('../../rust/bridge/dist/roco.wasm');
      const fs = runtime.getBuiltinModule('node:fs');
      const bytes = fs.readFileSync(wasmFile);
      if (bytes.length >= 8 && bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d) {
        const api = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
        return wasmInvoker(api);
      }
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
    }
    return null;
  }
  return null;
}

export async function initBridge() {
  return resolveBridge();
}
