import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  NEST_CARD_LAYOUT_STORAGE_KEY,
  getNestCardLayout,
  resetNestCardLayoutForTest,
  setNestCardLayout,
} from './nestCardLayoutStore';

beforeEach(() => {
  window.localStorage.clear();
  resetNestCardLayoutForTest();
});

afterEach(() => {
  window.localStorage.clear();
  resetNestCardLayoutForTest();
  vi.resetModules();
});

describe('nestCardLayoutStore（看板配窝卡版式偏好）', () => {
  test('默认 flat，存储 key 为 roco.nestCardLayout.v1', async () => {
    expect(NEST_CARD_LAYOUT_STORAGE_KEY).toBe('roco.nestCardLayout.v1');
    window.localStorage.clear();
    vi.resetModules();
    const fresh = await import('./nestCardLayoutStore');
    expect(fresh.getNestCardLayout()).toBe('flat');
    expect(fresh.NEST_CARD_LAYOUT_STORAGE_KEY).toBe('roco.nestCardLayout.v1');
  });

  test('切换 stack / flat 同步更新内存值与 localStorage', () => {
    setNestCardLayout('stack');
    expect(getNestCardLayout()).toBe('stack');
    expect(window.localStorage.getItem('roco.nestCardLayout.v1')).toBe('"stack"');

    setNestCardLayout('flat');
    expect(getNestCardLayout()).toBe('flat');
    expect(window.localStorage.getItem('roco.nestCardLayout.v1')).toBe('"flat"');
  });

  test('持久化：模块重新加载后从 localStorage 恢复 stack', async () => {
    window.localStorage.setItem('roco.nestCardLayout.v1', '"stack"');
    vi.resetModules();
    const reloaded = await import('./nestCardLayoutStore');
    expect(reloaded.getNestCardLayout()).toBe('stack');
  });

  test('非法值 sanitize 回 flat（未知字符串 / 非字符串 / 坏 JSON）', async () => {
    window.localStorage.setItem('roco.nestCardLayout.v1', '"fold"');
    vi.resetModules();
    const badString = await import('./nestCardLayoutStore');
    expect(badString.getNestCardLayout()).toBe('flat');

    vi.resetModules();
    window.localStorage.setItem('roco.nestCardLayout.v1', '123');
    const badNumber = await import('./nestCardLayoutStore');
    expect(badNumber.getNestCardLayout()).toBe('flat');

    vi.resetModules();
    window.localStorage.setItem('roco.nestCardLayout.v1', '{broken');
    const badJson = await import('./nestCardLayoutStore');
    expect(badJson.getNestCardLayout()).toBe('flat');
  });
});
