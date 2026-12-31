import { useEffect, useId, useRef } from 'react';

/** 写入 window.history.state 的层级键名；与内存返回栈一一对应。 */
export const BACK_STACK_STATE_KEY = 'rocoBackDepth';

interface BackStackEntry {
  readonly id: string;
  readonly depth: number;
  readonly hasHistory: boolean;
  onClose: () => void;
}

export interface BackStackHandle {
  readonly id: string;
  readonly depth: number;
  remove: () => void;
}

const stack: BackStackEntry[] = [];
let listenerInstalled = false;
let autoSeq = 0;
/**
 * 同一同步 tick 内连续移除多层（例如父子浮层同时卸载）时，
 * 真实浏览器的 history.back()/go() 是异步生效的，readHistoryBackDepth() 尚未下降。
 * 这里记住本 tick 已发出的目标深度并在 microtask 清零，防止多退步把应用退掉。
 */
let pendingSyncedDepth: number | null = null;
let clearPendingScheduled = false;

function scheduleClearPendingSyncedDepth(): void {
  if (clearPendingScheduled) return;
  clearPendingScheduled = true;
  const clear = () => {
    clearPendingScheduled = false;
    pendingSyncedDepth = null;
  };
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(clear);
  } else {
    void Promise.resolve().then(clear);
  }
}

/** 读取当前 window.history.state 中记录的返回栈深度；无记录或非浏览器环境返回 0。 */
export function readHistoryBackDepth(): number {
  if (typeof window === 'undefined') return 0;
  const state = window.history.state;
  if (!state || typeof state !== 'object') return 0;
  const value = (state as Record<string, unknown>)[BACK_STACK_STATE_KEY];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function maxHistoryDepthInStack(): number {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (stack[i].hasHistory) return stack[i].depth;
  }
  return 0;
}

function handlePopState(): void {
  if (stack.length === 0) return;
  const currentDepth = readHistoryBackDepth();
  // 只检查并关闭最顶层一条：绝不一次误关底层或退出应用
  const top = stack[stack.length - 1];
  if (!top) return;
  if (top.hasHistory && currentDepth >= top.depth) {
    // 当前历史深度仍在栈顶及以上（常见于页面内主动关闭上层后的 history.back 回声），不关闭本层
    return;
  }
  stack.pop();
  top.onClose();
}

function ensurePopStateListener(): void {
  if (listenerInstalled || typeof window === 'undefined') return;
  window.addEventListener('popstate', handlePopState);
  listenerInstalled = true;
}

function removeEntry(entry: BackStackEntry): void {
  const index = stack.indexOf(entry);
  if (index < 0) return;
  stack.splice(index, 1);

  if (!entry.hasHistory || typeof window === 'undefined') return;

  const targetDepth = maxHistoryDepthInStack();
  const currentDepth = readHistoryBackDepth();
  const effectiveDepth =
    pendingSyncedDepth === null ? currentDepth : Math.min(currentDepth, pendingSyncedDepth);

  if (effectiveDepth <= targetDepth) return;

  const delta = targetDepth - effectiveDepth;
  pendingSyncedDepth = targetDepth;
  scheduleClearPendingSyncedDepth();

  try {
    if (delta === -1) {
      window.history.back();
    } else {
      window.history.go(delta);
    }
  } catch {
    // 浏览器拒绝 history 导航时静默降级，不影响组件本身关闭
  }
}

/**
 * 向全局返回栈压入一层，并同步向 window.history 推入一条带 rocoBackDepth 的记录。
 * 若 pushState 抛异常（受限沙盒/配额限制），静默降级为无历史条目，不崩溃。
 */
export function pushBackStackEntry(onClose: () => void, id?: string): BackStackHandle {
  ensurePopStateListener();
  const resolvedId = id ?? `back-entry-${++autoSeq}`;
  const topDepth = maxHistoryDepthInStack();
  const currentDepth = readHistoryBackDepth();
  const nextDepth = Math.max(currentDepth, topDepth) + 1;

  let hasHistory = false;
  if (typeof window !== 'undefined') {
    const previous =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};
    try {
      window.history.pushState({ ...previous, [BACK_STACK_STATE_KEY]: nextDepth }, '');
      hasHistory = true;
      // 新 push 了条目，清除本 tick 之前的回退目标缓存
      pendingSyncedDepth = null;
    } catch {
      hasHistory = false;
    }
  }

  const entry: BackStackEntry = {
    id: resolvedId,
    depth: hasHistory ? nextDepth : topDepth,
    hasHistory,
    onClose,
  };
  stack.push(entry);

  return {
    id: entry.id,
    depth: entry.depth,
    remove: () => removeEntry(entry),
  };
}

/** 当前内存返回栈的层数（只读，便于测试与诊断）。 */
export function getBackStackDepth(): number {
  return stack.length;
}

/** 当前内存返回栈的条目 id 列表（栈底 → 栈顶）。 */
export function getBackStackIds(): readonly string[] {
  return stack.map((entry) => entry.id);
}

/** 重置全局返回栈（仅用于单元测试用例间清理）。 */
export function resetBackStack(): void {
  stack.length = 0;
  pendingSyncedDepth = null;
  clearPendingScheduled = false;
}

/**
 * 将任意窗口 / 浮层 / 二级页注册到全局返回栈：
 * - open 为 true 时压入一层；
 * - 鼠标侧键 / 右键返回手势 / 手机系统返回或侧滑触发 popstate 时，只关闭栈顶一层；
 * - 页面内点「× / 关闭 / Esc / 返回按钮」把 open 置为 false 时，自动回退对应的 history 层级，不留幽灵条目。
 */
export function useBackStackEntry(open: boolean, onClose: () => void, id?: string): void {
  const autoId = useId();
  const resolvedId = id ?? autoId;
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const handle = pushBackStackEntry(() => onCloseRef.current(), resolvedId);
    return () => {
      handle.remove();
    };
  }, [open, resolvedId]);
}
