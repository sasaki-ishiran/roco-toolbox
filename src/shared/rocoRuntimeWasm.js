/**
 * 裸 Wasm 导出（roco_bridge.wasm 的 alloc / invoke / free / memory）到 JS 同步调用器的公共适配（P3）。
 * 浏览器（base64 内嵌）、workerd（静态导入 .wasm 预编译 Module）共用这一份协议实现。
 *
 * 协议：
 * - 请求 = UTF-8 JSON `[op, args]` 写入 alloc 出来的区间，`invoke(ptr, len)` 返回 u64（BigInt）pair：
 *   offset = 低 32 位，length = 高 32 位；调用方读完后 free(offset, length) 与 free(ptr, len)。
 * - pair 为 0 视为非法 op / JSON 参数（抛 TypeError，与 napi 桥保持同口径）。
 */
export function wasmInvoker(api) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  return (op, args) => {
    const request = encoder.encode(JSON.stringify([op, args]));
    const ptr = api.alloc(request.length);
    try {
      new Uint8Array(api.memory.buffer, ptr, request.length).set(request);
      const pair = api.invoke(ptr, request.length);
      if (!pair) throw new TypeError('Invalid roco operation or JSON arguments');
      const offset = Number(pair & 0xffffffffn);
      const length = Number(pair >> 32n);
      try {
        return JSON.parse(decoder.decode(new Uint8Array(api.memory.buffer, offset, length)));
      } finally {
        api.free(offset, length);
      }
    } finally {
      api.free(ptr, request.length);
    }
  };
}
