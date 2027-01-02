/**
 * 获得时间口径（客户端与服务端共用）。
 *
 * 只接受可解析的时间串；缺失、空串、纯空白、超长、坏值一律当作「没有」。
 * 不能把 `''` 当成有效值：抓包缺字段时解析层会给空串，合并时会把已知时间清掉。
 */
export function obtainedAtOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text || text.length > 40 || Number.isNaN(Date.parse(text))) return undefined;
  return text;
}
