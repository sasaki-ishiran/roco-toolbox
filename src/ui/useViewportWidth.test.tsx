import { act, renderHook } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { useViewportWidth } from './useWideLandscape';

/**
 * REV RV-2（2026-12-05）：母本页蛋组整块打包的每行容量按视口宽度算，
 * 以前直接读 `window.innerWidth`，转屏 / 拖窗口后容量不重算。这个 hook 必须跟随 resize。
 */
describe('useViewportWidth', () => {
  test('初始值取当前视口宽度', () => {
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    const { result } = renderHook(() => useViewportWidth());
    expect(result.current).toBe(390);
  });

  test('窗口变宽后跟着变（不原地冻结）', () => {
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    const { result } = renderHook(() => useViewportWidth());
    act(() => {
      Object.defineProperty(window, 'innerWidth', { value: 844, configurable: true });
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toBe(844);
  });
});
