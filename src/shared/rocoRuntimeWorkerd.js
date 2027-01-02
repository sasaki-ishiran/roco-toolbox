/**
 * workerd 运行时适配（P3）：Cloudflare Workers / Pages Functions 打包时由 `workerd` 条件选中。
 *
 * workerd 不允许在运行时用字节字符串 `new WebAssembly.Module(bytes)` 编译 wasm；
 * 只能静态 `import` 一个 .wasm 模块——wrangler 的打包器把它作为 CompiledWasm 模块注入，
 * 默认导出即已编译好的 `WebAssembly.Module`，实例化是同步的（无需 await，也不需要字符串编译）。
 */
import rocoWasmModule from '../../rust/bridge/dist/roco.wasm';
import { wasmInvoker } from './rocoRuntimeWasm.js';

export function resolveBridge() {
  return wasmInvoker(new WebAssembly.Instance(rocoWasmModule).exports);
}

export async function initBridge() {
  return resolveBridge();
}
