import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
/**
 * 获得时间口径（客户端与服务端共用）。
 *
 * 只接受可解析的时间串；缺失、空串、纯空白、超长、坏值一律当作「没有」。
 * 不能把 `''` 当成有效值：抓包缺字段时解析层会给空串，合并时会把已知时间清掉。
 */
export function obtainedAtOf(value: unknown): string | undefined {
  const result = invokeOrThrow('obtainedAtOf', [typeof value === 'string' ? value.trim() : null]);
  if (result === null || typeof result === 'string') return result ?? undefined;
  throw new RocoBridgeError('obtainedAtOf', 'invalid-result');
}
