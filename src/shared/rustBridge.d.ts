/** 同步就绪的桥调用函数（Node / workerd 立即可用；浏览器端异步加载前为 null）。 */
export const invoke: ((op: string, args: unknown[]) => unknown) | null;
/** 查询 Rust 桥当前是否已就绪（同步或异步初始化完成后均为 true）。 */
export function isRustBridgeReady(): boolean;
/** 获取最近一次异步初始化失败的错误（成功或未触发时为 null）。 */
export function getRustBridgeError(): Error | null;
/** 幂等异步初始化/预热 Rust 桥（浏览器端流式加载独立 .wasm 静态资产，不阻塞首屏）。 */
export function initRustBridge(): Promise<boolean>;
export class RocoBridgeError extends Error {
  op: string;
  /** bridge-unavailable：桥不可用；unsupported：桥返回 undefined 或显式 { unsupported: true }（null 不算）；invalid-result：调用方形状校验失败。 */
  reason: 'bridge-unavailable' | 'unsupported' | 'invalid-result';
  detail?: string;
  constructor(
    op: string,
    reason: 'bridge-unavailable' | 'unsupported' | 'invalid-result',
    detail?: string,
  );
}
/** 桥不可用抛 bridge-unavailable；undefined 或显式 { unsupported: true } 抛 unsupported；null 是合法空值原样透传；桥抛的 TypeError 原样传播。 */
export function invokeOrThrow(op: string, args: unknown[]): unknown;
