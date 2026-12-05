/**
 * 弹层背景滚动锁（2026-12-05 抽出共用）。
 *
 * 以前只有 ModalSurface 会锁背景；家园母本悬浮窗、缺口悬浮窗、种公选择、
 * 新手引导都不锁，手机上滑弹层会带着整页一起滚。所有悬浮窗统一用这个 hook，
 * 多个弹层叠开时用计数，内层关闭不会提前解锁。
 */
import { useEffect } from 'react';

let lockCount = 0;
let overflowBeforeLock = '';

function lockScroll(): void {
  if (lockCount === 0) {
    overflowBeforeLock = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  lockCount += 1;
}

function unlockScroll(): void {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount === 0) document.body.style.overflow = overflowBeforeLock;
}

/** 弹层打开期间锁住背景滚动，关闭/卸载时按引用计数恢复。 */
export function useLockBodyScroll(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    lockScroll();
    return () => unlockScroll();
  }, [active]);
}
