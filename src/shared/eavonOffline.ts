import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
/**
 * eavon 离线自持包构建开关（`tools/sync-eavon-apk.ps1` 在 `vite build` 前注入 `VITE_EAVON_OFFLINE=1`）。
 *
 * 离线包加载包内 assets/www、纯本地自持：没有登录 / 云同步 / 在线后端，也没有换蛋页。
 * 其它构建（npm run build / 上游 / dev server / 测试）不设该变量，行为与原来完全一致。
 *
 * 调用时读取 `import.meta.env`（不要在模块顶层缓存成常量），这样测试里 `vi.stubEnv` 后也能生效。
 */
export function isEavonOffline(): boolean {
  const result = invokeOrThrow('isEavonOffline', [import.meta.env.VITE_EAVON_OFFLINE]);
  if (typeof result === 'boolean') return result;
  throw new RocoBridgeError('isEavonOffline', 'invalid-result');
}
