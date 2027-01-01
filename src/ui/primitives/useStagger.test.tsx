import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { setMotion } from '../theme/themeStore';
import {
  eagerSlotCount,
  firstScreenFallbackLimit,
  firstScreenSlotCount,
  useFirstScreenStagger,
} from './useStagger';

interface AnimCall {
  el: Element;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
}

const originalAnimate = Element.prototype.animate;
let calls: AnimCall[] = [];

function stubAnimate() {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: function animate(
      this: Element,
      frames: Keyframe[],
      options?: KeyframeAnimationOptions,
    ) {
      calls.push({ el: this, frames, options: options ?? {} });
      return { cancel: () => {}, finished: Promise.resolve() };
    },
  });
}

function DemoGrid({
  trigger = 'a',
  count = 30,
  replayOnTrigger = true,
  maxDelaySteps,
  enabled,
  replayDedupeMs,
  className = 'grid grid-cols-4 gap-1',
}: {
  trigger?: string;
  count?: number;
  replayOnTrigger?: boolean;
  maxDelaySteps?: number;
  enabled?: boolean;
  replayDedupeMs?: number;
  className?: string;
}) {
  const ref = useFirstScreenStagger<HTMLDivElement>(trigger, {
    replayOnTrigger,
    maxDelaySteps,
    enabled,
    replayDedupeMs,
  });
  return (
    <div data-stagger-grid data-testid="grid" ref={ref} className={className}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} data-index={index} />
      ))}
    </div>
  );
}

const delays = () => calls.map((call) => call.options.delay);

beforeEach(() => {
  calls = [];
  stubAnimate();
});

afterEach(() => {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: originalAnimate,
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useFirstScreenStagger', () => {
  test('首屏容量估算纯函数：4 列 20 张，横屏 5/6 列不少于 12 张', () => {
    expect(firstScreenSlotCount(4)).toBe(20);
    expect(firstScreenSlotCount(5)).toBeGreaterThanOrEqual(12);
    expect(firstScreenSlotCount(6)).toBeGreaterThanOrEqual(12);
    const grid = document.createElement('div');
    grid.className = 'grid-cols-4';
    expect(firstScreenFallbackLimit(grid)).toBe(20);
    expect(firstScreenFallbackLimit(grid, 6)).toBe(firstScreenSlotCount(6));
  });

  test('eagerSlotCount：按视口高度覆盖完整视口（不封顶 8 行），390→4 行、844→8 行、768→7 行、1080→10 行', () => {
    vi.stubGlobal('innerHeight', 390);
    expect(eagerSlotCount(5)).toBe(20);
    expect(eagerSlotCount(6)).toBe(24);
    vi.stubGlobal('innerHeight', 844);
    expect(eagerSlotCount(4)).toBe(32);
    vi.stubGlobal('innerHeight', 768);
    expect(eagerSlotCount(4)).toBe(28);
    vi.stubGlobal('innerHeight', 1080);
    expect(eagerSlotCount(5)).toBe(50);
    vi.stubGlobal('innerHeight', 768);
    expect(firstScreenSlotCount(4)).toBe(20); // 原首屏 stagger 兜底语义保持不变
  });

  test('无真实布局时按视口估算首屏：完整档只给前 8 张 stagger（step 24ms / 180ms / 6px），后续卡片不动', () => {
    render(<DemoGrid count={30} />);
    expect(calls).toHaveLength(8);
    expect(calls.every((call) => call.options.duration === 180)).toBe(true);
    expect(calls.every((call) => call.frames.some((frame) => 'opacity' in frame))).toBe(true);
    expect(calls[0].frames).toEqual([
      { opacity: 0, translate: '0 6px' },
      { opacity: 1, translate: '0 0' },
    ]);
    expect((calls[0].el as HTMLElement).dataset.index).toBe('0');
    expect(delays().slice(0, 3)).toEqual([0, 24, 48]);
    expect(calls[7].options.delay).toBe(168);
    expect((calls[7].el as HTMLElement).dataset.index).toBe('7');
  });

  test('有真实布局时只挑首屏可见的卡片；第二屏及以后不播', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const index = Number(this.dataset.index ?? NaN);
      if (Number.isNaN(index)) {
        return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } as DOMRect;
      }
      const top = index < 4 ? 80 : 2000;
      return {
        top,
        bottom: top + 100,
        left: 0,
        right: 100,
        width: 100,
        height: 100,
      } as DOMRect;
    });
    render(<DemoGrid count={30} />);
    expect(calls).toHaveLength(4);
    expect(calls.map((call) => (call.el as HTMLElement).dataset.index)).toEqual([
      '0',
      '1',
      '2',
      '3',
    ]);
  });

  test('trigger 变化可重播当前首屏；replayOnTrigger=false 时只给新节点播', () => {
    const { rerender } = render(<DemoGrid count={6} trigger="a" />);
    expect(calls).toHaveLength(6);
    rerender(<DemoGrid count={6} trigger="b" />);
    expect(calls).toHaveLength(12);

    calls = [];
    const second = render(<DemoGrid count={6} trigger="a" replayOnTrigger={false} />);
    expect(calls).toHaveLength(6);
    second.rerender(<DemoGrid count={7} trigger="b" replayOnTrigger={false} />);
    expect(calls).toHaveLength(7);
    expect((calls[6].el as HTMLElement).dataset.index).toBe('6');
    expect(calls[6].options.delay).toBe(0);
  });

  test('偏好减少动态 + 完整档：自动降为轻柔（只淡入 120ms，不错峰不位移）', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    render(<DemoGrid count={10} />);
    expect(calls).toHaveLength(8);
    expect(calls.every((call) => call.options.delay === 0 && call.options.duration === 120)).toBe(true);
    expect(calls.every((call) => JSON.stringify(call.frames) === '[{"opacity":0},{"opacity":1}]')).toBe(true);
  });

  test('有真实布局时一屏 70 张可见卡也只给前 8 张错峰（方案 2.2 / 2.4）', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.index === undefined) {
        return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } as DOMRect;
      }
      return { top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100 } as DOMRect;
    });
    render(<DemoGrid count={70} />);
    expect(calls).toHaveLength(8);
    expect((calls[7].el as HTMLElement).dataset.index).toBe('7');
    expect(calls[7].options.delay).toBe(168);
  });

  test('maxDelaySteps=Infinity：delay 从 0 连续递增到最后一张', () => {
    render(<DemoGrid count={20} maxDelaySteps={Number.POSITIVE_INFINITY} />);
    expect(calls).toHaveLength(8);
    expect(delays()).toEqual(Array.from({ length: 8 }, (_, index) => index * 24));
    expect(calls[7].options.delay).toBe(168);
  });

  test('跨多个 grid 是一个连续队列：delay 不在第二个网格从头开始', () => {
    function MultiGridDemo() {
      const ref = useFirstScreenStagger<HTMLDivElement>('multi', {
        maxDelaySteps: Number.POSITIVE_INFINITY,
      });
      return (
        <div ref={ref}>
          <ul data-stagger-grid data-testid="g1" className="grid grid-cols-3 gap-1">
            {[0, 1, 2].map((index) => (
              <li key={index} data-index={index} />
            ))}
          </ul>
          <ul data-stagger-grid data-testid="g2" className="grid grid-cols-3 gap-1">
            {[3, 4, 5].map((index) => (
              <li key={index} data-index={index} />
            ))}
          </ul>
        </div>
      );
    }
    render(<MultiGridDemo />);
    expect(calls).toHaveLength(6);
    expect(calls.map((call) => (call.el as HTMLElement).dataset.index)).toEqual([
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
    ]);
    expect(delays()).toEqual([0, 24, 48, 72, 96, 120]);
  });

  test('enabled=false 时不扫描也不记已播；启用后仍从 0 播整屏，同一 trigger 不再重播', () => {
    const { rerender } = render(<DemoGrid count={6} trigger="s1" enabled={false} />);
    expect(calls).toHaveLength(0);
    rerender(<DemoGrid count={6} trigger="s1" enabled />);
    expect(calls).toHaveLength(6);
    expect(delays()).toEqual([0, 24, 48, 72, 96, 120]);
    // 同一 trigger 的无关重渲染不重播已播节点
    rerender(<DemoGrid count={6} trigger="s1" enabled />);
    expect(calls).toHaveLength(6);
    // 新 trigger：清空已播记录、整屏重新从 0 开始
    rerender(<DemoGrid count={6} trigger="s2" enabled />);
    expect(calls).toHaveLength(12);
    expect(delays().slice(6)).toEqual([0, 24, 48, 72, 96, 120]);
  });

  test('动效档位切换遵守 replayDedupeMs 去重与主 effect 的 playedAt 更新', () => {
    const trigger = `dedupe-${Date.now()}-${Math.random()}`;
    const { unmount } = render(
      <DemoGrid count={6} trigger={trigger} replayDedupeMs={1200} />,
    );
    expect(calls).toHaveLength(6);

    // 面板搬家重挂载：主 effect 命中 replayDedupeMs 去重，新 DOM 节点未记入 seenRef
    unmount();
    render(<DemoGrid count={6} trigger={trigger} replayDedupeMs={1200} />);
    expect(calls).toHaveLength(6);

    // 快速切换「完整 / 轻柔」不得绕过 replayDedupeMs 重复播放首屏错峰
    setMotion('soft');
    setMotion('full');
    expect(calls).toHaveLength(6);
  });
});
