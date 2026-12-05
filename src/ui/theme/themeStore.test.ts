import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  applyTheme,
  getTheme,
  readTheme,
  setTheme,
  themeName,
  THEMES,
  THEME_MOTION_MS,
} from './themeStore';

const KEY = 'roco.theme';

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-theme-motion');
  vi.unstubAllGlobals();
  applyTheme('native');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme-motion');
});

describe('themeStore', () => {
  test('没选过时默认原生', () => {
    expect(readTheme()).toBe('native');
  });

  test('设置后写 localStorage 并改 <html data-theme>', () => {
    setTheme('waylight');
    expect(window.localStorage.getItem(KEY)).toBe('waylight');
    expect(document.documentElement.getAttribute('data-theme')).toBe('waylight');
    expect(getTheme()).toBe('waylight');
  });

  test('刷新后按存储值恢复', () => {
    window.localStorage.setItem(KEY, 'paper');
    expect(readTheme()).toBe('paper');
  });

  test('存储里是不认识的档位时回到原生', () => {
    window.localStorage.setItem(KEY, 'neon');
    expect(readTheme()).toBe('native');
  });

  test('十五档齐全且都有中文名', () => {
    expect(THEMES).toHaveLength(15);
    for (const option of THEMES) {
      expect(option.name.length).toBeGreaterThan(0);
      expect(themeName(option.id)).toBe(option.name);
    }
  });
});

describe('切换过渡动效', () => {
  test('切到不同档时挂过渡标记，动画结束后自动移除', () => {
    vi.useFakeTimers();
    setTheme('waylight');
    expect(document.documentElement.hasAttribute('data-theme-motion')).toBe(true);
    vi.advanceTimersByTime(THEME_MOTION_MS + 100);
    expect(document.documentElement.hasAttribute('data-theme-motion')).toBe(false);
  });

  test('点当前档不触发过渡', () => {
    setTheme('native');
    expect(document.documentElement.hasAttribute('data-theme-motion')).toBe(false);
  });

  test('系统开启减少动效时不挂过渡标记', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));
    setTheme('paper');
    expect(document.documentElement.hasAttribute('data-theme-motion')).toBe(false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('paper');
  });
});
