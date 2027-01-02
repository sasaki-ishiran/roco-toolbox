import { useEffect, useState } from 'react';
import { initRustBridge, isRustBridgeReady } from '../shared/rustBridge';

/**
 * 订阅 Rust WASM 桥就绪状态：
 * - Node / Vitest / workerd 同步已就绪，首帧即返回 true，无额外渲染；
 * - 浏览器端若首屏时尚未完成异步流式加载，后台触发 initRustBridge()，
 *   就绪后自动切为 true 并触发调用方重算，避免首屏抛 RocoBridgeError 白屏。
 */
export function useRustBridgeReady(): boolean {
  const [ready, setReady] = useState(() => isRustBridgeReady());
  useEffect(() => {
    if (ready) return;
    let alive = true;
    void initRustBridge().then((ok) => {
      if (alive && ok) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [ready]);
  return ready;
}
