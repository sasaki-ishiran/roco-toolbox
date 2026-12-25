import { describe, expect, test } from 'vitest';
import { formatBoxPosition } from './boxPosition';

/**
 * 盒位格式验收（docs/验收/网页全局等比-验收用例-2026-12-19.md AC-1~5）。
 * 每盒 6 列 × 5 行 = 30 格；行 = ceil(slot/6)、列 = (slot-1)%6+1。
 */
describe('formatBoxPosition（2026-12-19 CARDSCALE，N盒N行N列）', () => {
  test('AC-1 box=1,slot=8 → 1盒2行2列', () => {
    expect(formatBoxPosition(1, 8)).toBe('1盒2行2列');
  });

  test('AC-2 slot=15 → 1盒3行3列', () => {
    expect(formatBoxPosition(1, 15)).toBe('1盒3行3列');
  });

  test('AC-3 盒外精灵：盒号缺失 / 盒外 → 盒外精灵，无 0 段', () => {
    expect(formatBoxPosition(undefined, 8)).toBe('盒外精灵');
    expect(formatBoxPosition(null, 8)).toBe('盒外精灵');
    expect(formatBoxPosition(0, 8)).toBe('盒外精灵');
    expect(formatBoxPosition(-1, 8)).toBe('盒外精灵');
    expect(formatBoxPosition(Number.NaN, 8)).toBe('盒外精灵');
  });

  test('AC-4 越界 / 缺失 slot → 不产生 0盒 / 0行 / 0列', () => {
    expect(formatBoxPosition(1, undefined)).toBe('1盒');
    expect(formatBoxPosition(1, null)).toBe('1盒');
    expect(formatBoxPosition(1, 0)).toBe('1盒');
    expect(formatBoxPosition(1, -2)).toBe('1盒');
    expect(formatBoxPosition(1, 31)).toBe('1盒');
    expect(formatBoxPosition(1, 99)).toBe('1盒');
    expect(formatBoxPosition(1, 8.5)).toBe('1盒');
  });

  test('AC-5 函数提供完整格式；省列写法可由调用方派生', () => {
    const full = formatBoxPosition(1, 8);
    expect(full).toBe('1盒2行2列');
    expect(full.replace(/列$/, '')).toBe('1盒2行2');
  });

  test('每盒 6 列边界：6→1行6列，7→2行1列，30→5行6列', () => {
    expect(formatBoxPosition(2, 6)).toBe('2盒1行6列');
    expect(formatBoxPosition(2, 7)).toBe('2盒2行1列');
    expect(formatBoxPosition(2, 30)).toBe('2盒5行6列');
  });
});
