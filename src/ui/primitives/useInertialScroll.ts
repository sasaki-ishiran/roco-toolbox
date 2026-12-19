import { useEffect } from 'react';

/**
 * 看板竖屏的惯性滚动（2026-12-18 用户口径：限制滑动速度，滑一下从快到慢自动减速）。
 *
 * 只接管鼠标滚轮 / 触控板（wheel）：连续滚动时速度封顶，不再一下窜很远；
 * 停止滚轮后按当前速度逐帧惯性滑行，并按固定摩擦（0.92 / 16.67ms）自动减速到停。
 * 手机触屏的滚动仍交给浏览器原生惯性（本来就是从快到慢自动减速），不拦截 touch 事件。
 * 内部可滚动区域（弹层 / 筛选栏等 overflow-y auto|scroll 且有溢出的祖先）不接管，保持原生滚动；
 * Ctrl+滚轮（缩放）也不接管。卸载时摘监听、取消未完成的帧。
 */
const MAX_SPEED = 1200; // px/s：最高滑动速度（限速）
const FRICTION = 0.92; // 每 16.67ms 保留的速度比例 → 自动减速
const MIN_SPEED = 20; // px/s：低于它视为停住

function isScrollable(target: EventTarget | null): boolean {
  let node: Element | null = target instanceof Element ? target : null;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

export function useInertialScroll(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    let velocity = 0; // px/s，向下为正
    let raf = 0;
    let lastFrame = 0;
    let lastWheel = 0;

    const cancel = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      velocity = 0;
      lastFrame = 0;
      lastWheel = 0;
    };

    const step = (now: number) => {
      raf = 0;
      const dt = lastFrame ? Math.min(64, now - lastFrame) : 16.67;
      lastFrame = now;
      if (velocity !== 0) {
        window.scrollBy(0, (velocity * dt) / 1000);
        // 位置改了之后立刻同步通知滚动监听：堆叠控制器在同一帧内换好中间卡/隐藏旧卡，
        // 避免浏览器先按上一帧的 sticky 槽位绘制一帧（旧中间卡会闪到堆叠区顶部再消失）。
        window.dispatchEvent(new Event('scroll'));
      }
      velocity *= Math.pow(FRICTION, dt / 16.67);
      if (Math.abs(velocity) >= MIN_SPEED) {
        raf = requestAnimationFrame(step);
      } else {
        velocity = 0;
        lastFrame = 0;
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return; // 交给浏览器缩放
      if (isScrollable(event.target)) return; // 内部滚动区域放行原生
      if (event.deltaY === 0) return;
      event.preventDefault();
      const now = performance.now();
      const gap = lastWheel ? Math.max(8, now - lastWheel) : 16.67;
      lastWheel = now;
      let delta = event.deltaY;
      if (event.deltaMode === 1) delta *= 16;
      else if (event.deltaMode === 2) delta *= window.innerHeight;
      const target = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, (delta / gap) * 1000));
      // 连续滚轮：跟随输入但不超过上限；单次滚轮也给到可感的初速度
      velocity = velocity === 0 ? target : velocity * 0.35 + target * 0.65;
      velocity = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, velocity));
      if (!raf) {
        lastFrame = now;
        raf = requestAnimationFrame(step);
      }
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('wheel', onWheel);
      cancel();
    };
  }, [enabled]);
}
