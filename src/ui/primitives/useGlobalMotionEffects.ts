import { useEffect } from 'react';
import { isMotionComponentOn } from '../theme/themeStore';

/**
 * 全站级动效（2026-12-22 参考动廊分类新增）：
 * - 点击涟漪（ripple）：按下按钮 / 链接时从触点扩散一圈水波。涟漪节点用 position: fixed
 *   挂到 body 上，不改按钮自身的 overflow / position，避免影响角标与下拉；
 * - 聚光灯等其余新增效果走 index.css 的 data-motion-off 规则，不需要脚本。
 *   （极光背景 2026-12-22 按用户口径移除，不再有对应规则与开关。）
 *
 * 只在 App 挂载一次；每类动效是否生效实时读 isMotionComponentOn，切开关立即响应。
 */
export function useGlobalMotionEffects(): void {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onPointerDown = (event: Event) => {
      if (!isMotionComponentOn('ripple')) return;
      const pointer = event as MouseEvent;
      const target = pointer.target as Element | null;
      if (!target || typeof target.closest !== 'function') return;
      const host = target.closest('button, [role="button"], a[href]');
      if (!host || host.hasAttribute('disabled') || host.getAttribute('aria-disabled') === 'true') return;
      const rect = host.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height, 40) * 1.6;
      const x = typeof pointer.clientX === 'number' ? pointer.clientX : rect.left + rect.width / 2;
      const y = typeof pointer.clientY === 'number' ? pointer.clientY : rect.top + rect.height / 2;
      const ripple = document.createElement('span');
      ripple.className = 'roco-ripple';
      ripple.setAttribute('aria-hidden', 'true');
      ripple.style.left = `${x}px`;
      ripple.style.top = `${y}px`;
      ripple.style.width = `${size}px`;
      ripple.style.height = `${size}px`;
      document.body.appendChild(ripple);
      let removed = false;
      const remove = () => {
        if (removed) return;
        removed = true;
        ripple.remove();
      };
      ripple.addEventListener('animationend', remove, { once: true });
      window.setTimeout(remove, 700);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, []);
}
