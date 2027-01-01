/** 桥不可用（产物缺失、或运行时没有任何可用适配器）时为 null；P3 起不存在 TS oracle 回退。 */
export const invoke: ((op: string, args: unknown[]) => unknown) | null;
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
