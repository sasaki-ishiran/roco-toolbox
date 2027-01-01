// P3：不再有 TS oracle / 回退路径。运行时适配按打包条件从 `#roco-runtime` 解析：
// - workerd 条件（Cloudflare Pages Functions 打包）→ rocoRuntimeWorkerd.js（静态导入预编译 roco.wasm）；
// - default（浏览器 Vite 构建、Node CLI、Vitest）→ rocoRuntimeDefault.js（内联 base64 wasm 或 napi .node）。
// 适配器返回 null 表示桥不可用，由 invokeOrThrow 显式抛 RocoBridgeError，不会静默沿用旧值。
import { resolveBridge } from '#roco-runtime';

// P2 验收（rust/acceptance/p2-shared.test.mjs）按本行逐字替换以注入探针桩，请勿改写此行。
export const invoke = resolveBridge();

/**
 * 桥调用失败（P1 起新模块不再回退 TS，失败显式抛出，由调用方兜 UI 错误）。
 * - bridge-unavailable：桥产物缺失或运行时不受支持导致 invoke 为 null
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
  if (invoke === null) throw new RocoBridgeError(op, 'bridge-unavailable');
  const result = invoke(op, args);
  if (
    result === undefined ||
    (result !== null && typeof result === 'object' && result.unsupported === true)
  ) {
    throw new RocoBridgeError(op, 'unsupported');
  }
  return result;
}
