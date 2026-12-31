/**
 * 「回退上一步」用的发布批次记录（2026-12-29）。
 *
 * 每次点「发布所选」成功后，把这一批新发布的 id 存进 localStorage 栈（最多保留 5 批，按登录账号分开）。
 * 点「回退上一步」时弹出栈顶那一批，调用批量撤回删掉；刷新页面后仍可回退最近一次发布。
 */
const MAX_BATCHES = 5;
const MAX_IDS_PER_BATCH = 3000;

export function undoStorageKey(me: string): string {
  return `roco.blessing.undo.${me || 'anon'}`;
}

export function readUndoBatches(key: string): string[][] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((batch): batch is unknown[] => Array.isArray(batch))
      .map((batch) => batch.filter((id): id is string => typeof id === 'string' && id.length > 0))
      .filter((batch) => batch.length > 0)
      .slice(-MAX_BATCHES);
  } catch {
    return [];
  }
}

export function pushUndoBatch(key: string, ids: readonly string[]): string[][] {
  const clean = ids.filter((id) => typeof id === 'string' && id.length > 0).slice(0, MAX_IDS_PER_BATCH);
  const next = clean.length === 0 ? readUndoBatches(key) : [...readUndoBatches(key), clean].slice(-MAX_BATCHES);
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    /* 隐私模式或配额满：内存里仍有这一批，忽略持久化失败 */
  }
  return next;
}

export function popUndoBatch(key: string): string[][] {
  const next = readUndoBatches(key).slice(0, -1);
  try {
    if (next.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}
