import { describe, expect, it } from 'vitest';
import { clampScroll, decideAway } from './useHideOnScrollHeader';

describe('clampScroll', () => {
  it('把位置限制在 0 到可滚最大值之间', () => {
    expect(clampScroll(-50, 1000)).toBe(0);
    expect(clampScroll(1200, 1000)).toBe(1000);
    expect(clampScroll(320, 1000)).toBe(320);
  });

  it('内容不足以滚动时一律为 0', () => {
    expect(clampScroll(80, -20)).toBe(0);
  });
});

describe('decideAway', () => {
  it('离顶不超过两条顶栏高时强制显示，并重置基准位置', () => {
    expect(decideAway(100, 300, 176, 6, true)).toEqual({ away: false, last: 100 });
  });

  it('向下滑超过阈值时隐藏', () => {
    expect(decideAway(300, 200, 100, 6, false)).toEqual({ away: true, last: 300 });
  });

  it('向上滑超过阈值时显示', () => {
    expect(decideAway(200, 300, 100, 6, true)).toEqual({ away: false, last: 200 });
  });

  it('小于阈值的抖动不算数，且基准位置不动（慢慢滑会累积）', () => {
    expect(decideAway(305, 300, 100, 6, false)).toEqual({ away: false, last: 300 });
    expect(decideAway(307, 300, 100, 6, false)).toEqual({ away: true, last: 307 });
  });

  it('同向连续下滑到越过阈值后保持隐藏', () => {
    expect(decideAway(304, 300, 100, 6, true)).toEqual({ away: true, last: 300 });
    expect(decideAway(320, 304, 100, 6, true)).toEqual({ away: true, last: 320 });
  });
});
