/* global __ROCO_WASM__ */
/**
 * 默认运行时适配（P3）：浏览器 Vite 构建 / 本地 Node（CLI、脚本、Vitest）。
 * 由 package.json 的 `#roco-runtime` 导入条件选中（非 workerd 条件全部走这里）。
 *
 * 取值顺序：
 * 1. Vite 通过 define 注入的 `__ROCO_WASM__`（构建时内联 base64 的预编译 wasm，断网可用、无需额外请求）；
 * 2. Node（非 Electron 渲染进程）直接 require 产物 `rust/bridge/dist/roco.node`（napi）。
 * 3. 其余环境（例如被 Electron 渲染进程导入时没有 define）→ null：桥不可用，调用方显式抛 RocoBridgeError。
 *
 * 不再有 TS oracle 回退（P3 起 ROCO_TS_ORACLE 失效，`invoke` 缺失只会显式报 bridge-unavailable）。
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
  if (runtime?.getBuiltinModule && !runtime.versions.electron) {
    const require = runtime.getBuiltinModule('module').createRequire(import.meta.url);
    const path = '../../rust/bridge/dist/roco.node';
    try {
      require.resolve(path);
    } catch (error) {
      // 产物缺失时显式降级为「桥不可用」：invoke 为 null，invokeOrThrow 抛 bridge-unavailable。
      if (error.code === 'MODULE_NOT_FOUND') return null;
      throw error;
    }
    const addon = require(path);
    return (op, args) => JSON.parse(addon.invoke(op, JSON.stringify(args)));
  }
  return null;
}
