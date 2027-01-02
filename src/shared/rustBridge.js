// 运行时适配按打包条件从 `#roco-runtime` 解析：
// - workerd 条件（Cloudflare Pages Functions 打包）→ rocoRuntimeWorkerd.js（静态导入预编译 roco.wasm）；
// - browser 条件（Vite 浏览器构建 / dev）→ rocoRuntimeBrowser.js（独立 .wasm 静态资产，异步 instantiateStreaming）；
// - default 条件（Node CLI、Vitest、脚本）→ rocoRuntimeDefault.js（优先 napi .node，兜底同步加载本地 roco.wasm）。
// 桥未就绪或产物缺失时，invokeOrThrow 显式抛 RocoBridgeError('bridge-unavailable')，不会静默沿用旧值。
import { resolveBridge, initBridge } from '#roco-runtime';

// P2 验收（rust/acceptance/p2-shared.test.mjs）按本行逐字替换以注入探针桩，请勿改写此行。
export const invoke = resolveBridge();

let asyncInvoker = null;
let initPromise = null;
let lastInitError = null;

/** 查询 Rust 桥当前是否已就绪（Node/workerd 同步就绪；浏览器在 initRustBridge() 完成后就绪）。 */
export function isRustBridgeReady() {
  return (invoke ?? asyncInvoker) !== null;
}

/** 获取最近一次异步初始化失败的错误（成功或未触发时为 null）。 */
export function getRustBridgeError() {
  return lastInitError;
}

/**
 * 异步预热/初始化 Rust 桥（幂等、并发安全）：
 * - Node / Vitest / workerd 同步已就绪，立即 resolve(true)；
 * - 浏览器端通过独立 `.wasm` 静态资产异步流式实例化，不阻塞首屏渲染；
 * - 失败时记录错误并返回 false（不向上抛未捕获拒绝，由业务按需决定降级或报错）。
 */
export function initRustBridge() {
  if ((invoke ?? asyncInvoker) !== null) return Promise.resolve(true);
  if (initPromise) return initPromise;
  lastInitError = null;
  initPromise = Promise.resolve()
    .then(() => initBridge())
    .then((fn) => {
      if (typeof fn === 'function') {
        asyncInvoker = fn;
        return true;
      }
      return false;
    })
    .catch((err) => {
      lastInitError = err instanceof Error ? err : new Error(String(err));
      initPromise = null;
      return false;
    });
  return initPromise;
}

/**
 * 桥调用失败（P1 起新模块不再回退 TS，失败显式抛出，由调用方兜 UI 错误）。
 * - bridge-unavailable：桥产物缺失、尚未完成异步初始化或运行时不受支持
 * - unsupported：桥返回 undefined 或显式信封 { unsupported: true }
 *   （null 是合法 JSON 空值，原样透传，不算 unsupported；未知 op / JSON 解析失败由桥抛 TypeError，原样传播）
 * - invalid-result：桥返回了值但形状不符合调用方契约
 */
export class RocoBridgeError extends Error {
  constructor(op, reason, detail) {
    const suffix = detail === undefined ? '' : `：${detail}`;
    super(`Rust 桥调用失败 op=${op} reason=${reason}${suffix}`);
    this.name = 'RocoBridgeError';
    this.op = op;
    this.reason = reason;
    if (detail !== undefined) this.detail = detail;
  }
}

/**
 * 调桥并校验「桥可用且接受该 op」；P1 起新模块不再回退 TS。
 * 桥不可用 → bridge-unavailable；桥判不支持（undefined 或 { unsupported: true }，只认显式信封）→ unsupported；
 * null 是合法 JSON 空值，原样透传；其余值原样返回（形状 / 可空性由调用方校验）。
 * 未知 op / JSON 解析失败由桥抛 TypeError，原样传播不包装。
 */
export function invokeOrThrow(op, args) {
  const fn = invoke ?? asyncInvoker;
  if (fn === null) throw new RocoBridgeError(op, 'bridge-unavailable');
  const result = fn(op, args);
  if (
    result === undefined ||
    (result !== null && typeof result === 'object' && result.unsupported === true)
  ) {
    throw new RocoBridgeError(op, 'unsupported');
  }
  return result;
}
