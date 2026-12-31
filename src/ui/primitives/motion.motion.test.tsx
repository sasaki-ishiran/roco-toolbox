import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFirstScreenStagger } from './useStagger';
import { slidingHighlightDurationMs, useSlidingHighlight } from './useSlidingHighlight';
import { useSearchBarExpand } from './useSearchBarExpand';
import {
  MomentumStagger,
  staggerDurationMs,
  staggerStepMs,
  type MomentumStaggerScheduler,
} from './momentumStagger';
import { stackCards } from './stackCards';
import { useInertialScroll } from './useInertialScroll';
import { SegmentedControl } from './SegmentedControl';
import { SegmentedTabs } from './SegmentedTabs';
import { applyMotion } from '../theme/themeStore';

/**
 * 三档动效（data-motion=full|soft|off + prefers-reduced-motion）回归用例。
 * 档位通过 <html data-motion> 与 matchMedia 桩驱动 themeStore.effectiveMotion()。
 */

const originalAnimate = Element.prototype.animate;
const originalMatchMedia = window.matchMedia;
const originalRequestFrame = globalThis.requestAnimationFrame;
const originalCancelFrame = globalThis.cancelAnimationFrame;

function setMotion(mode: 'full' | 'soft' | 'off', reduced = false) {
  document.documentElement.setAttribute('data-motion', mode);
  const mm = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? reduced : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: mm });
  vi.stubGlobal('matchMedia', mm);
  // themeStore 的当前档来自模块状态（applyMotion 会同步写 <html data-motion>）
  act(() => {
    applyMotion(mode);
  });
}

interface AnimCall {
  el: Element;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
}
let animCalls: AnimCall[] = [];

function stubAnimate() {
  animCalls = [];
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: function animate(this: Element, frames: Keyframe[], options?: KeyframeAnimationOptions) {
      animCalls.push({ el: this, frames, options: options ?? {} });
      return { cancel: () => {}, finished: Promise.resolve() };
    },
  });
}

function StaggerGrid({ count = 30 }: { count?: number }) {
  const ref = useFirstScreenStagger<HTMLDivElement>('motion', {});
  return (
    <div data-stagger-grid data-testid="grid" ref={ref} className="grid grid-cols-4 gap-1">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} data-index={index} />
      ))}
    </div>
  );
}

beforeEach(() => {
  document.body.innerHTML = '';
  setMotion('full');
  stubAnimate();
});

afterEach(() => {
  act(() => {
    applyMotion('full');
  });
  document.documentElement.removeAttribute('data-motion');
  document.body.innerHTML = '';
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: originalAnimate,
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: originalMatchMedia,
  });
  globalThis.requestAnimationFrame = originalRequestFrame;
  globalThis.cancelAnimationFrame = originalCancelFrame;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useStagger 三档动效', () => {
  it('full：前 8 张错峰，step 24ms、时长 180ms、位移 6px', () => {
    setMotion('full');
    render(<StaggerGrid />);
    expect(animCalls).toHaveLength(8);
    expect(animCalls.every((call) => call.options.duration === 180)).toBe(true);
    expect(animCalls.map((call) => call.options.delay)).toEqual([0, 24, 48, 72, 96, 120, 144, 168]);
    expect(animCalls[0].frames).toEqual([
      { opacity: 0, translate: '0 6px' },
      { opacity: 1, translate: '0 0' },
    ]);
  });

  it('soft：不位移、不错峰，只淡入 120ms（staggerDur 轻柔档）', () => {
    setMotion('soft');
    render(<StaggerGrid />);
    expect(animCalls.length).toBeGreaterThan(0);
    expect(animCalls.every((call) => call.options.delay === 0)).toBe(true);
    expect(animCalls.every((call) => call.options.duration === 120)).toBe(true);
    for (const call of animCalls) {
      expect(call.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
      expect(JSON.stringify(call.frames)).not.toMatch(/translate/);
    }
  });

  it('off：不调用 animate，直接终态', () => {
    setMotion('off');
    render(<StaggerGrid />);
    expect(animCalls).toHaveLength(0);
  });

  it('prefers-reduced-motion 且用户档位 full：自动降为 soft（只淡入）', () => {
    setMotion('full', true);
    render(<StaggerGrid />);
    expect(animCalls.length).toBeGreaterThan(0);
    expect(animCalls.every((call) => call.options.delay === 0 && call.options.duration === 120)).toBe(true);
    expect(JSON.stringify(animCalls[0].frames)).not.toMatch(/translate/);
  });

  it('prefers-reduced-motion 且用户档位 off：保持 off，不调用 animate', () => {
    setMotion('off', true);
    render(<StaggerGrid />);
    expect(animCalls).toHaveLength(0);
  });
});

describe('useSlidingHighlight 时长', () => {
  it('full 180 / soft 144 / off 1', () => {
    setMotion('full');
    expect(slidingHighlightDurationMs()).toBe(180);
    setMotion('soft');
    expect(slidingHighlightDurationMs()).toBe(144);
    setMotion('off');
    expect(slidingHighlightDurationMs()).toBe(1);
  });

  it('prefers-reduced-motion 且 full：降为 soft 144', () => {
    setMotion('full', true);
    expect(slidingHighlightDurationMs()).toBe(144);
  });

  it('hook 量出当前选中元素相对 offsetParent 的盒子', () => {
    const bar = document.createElement('button');
    Object.defineProperty(bar, 'offsetLeft', { configurable: true, value: 90 });
    Object.defineProperty(bar, 'offsetWidth', { configurable: true, value: 60 });
    Object.defineProperty(bar, 'offsetTop', { configurable: true, value: 2 });
    Object.defineProperty(bar, 'offsetHeight', { configurable: true, value: 28 });
    const { result } = renderHook(() => useSlidingHighlight(bar));
    expect(result.current).toMatchObject({ left: 90, width: 60, top: 2, height: 28 });
  });
});

describe('useSearchBarExpand 三档动效', () => {
  function setup() {
    const hook = renderHook(() => useSearchBarExpand<HTMLDivElement>());
    const bar = document.createElement('div');
    document.body.appendChild(bar);
    hook.result.current.barRef.current = bar;
    return { hook, bar };
  }

  it('full：宽度 + 圆角 morph 200ms，不使用 scale/transform', () => {
    setMotion('full');
    const { hook } = setup();
    hook.result.current.expand();
    expect(animCalls).toHaveLength(1);
    const { frames, options } = animCalls[0];
    expect(options.duration).toBe(200);
    expect(frames.every((frame) => 'width' in frame && 'borderRadius' in frame)).toBe(true);
    expect(JSON.stringify(frames)).not.toMatch(/scale|transform/i);
  });

  it('soft：只淡入 160ms，不做宽度 morph', () => {
    setMotion('soft');
    const { hook } = setup();
    hook.result.current.expand();
    expect(animCalls).toHaveLength(1);
    const { frames, options } = animCalls[0];
    expect(options.duration).toBe(160);
    expect(frames).toEqual([{ opacity: 0.65 }, { opacity: 1 }]);
    expect(JSON.stringify(frames)).not.toMatch(/width|radius|scale|transform/i);
  });

  it('off：不调用 animate，直接终态', () => {
    setMotion('off');
    const { hook } = setup();
    hook.result.current.expand();
    expect(animCalls).toHaveLength(0);
  });

  it('prefers-reduced-motion 且 full：按 soft 淡入 160ms', () => {
    setMotion('full', true);
    const { hook } = setup();
    hook.result.current.expand();
    expect(animCalls).toHaveLength(1);
    expect(animCalls[0].options.duration).toBe(160);
    expect(JSON.stringify(animCalls[0].frames)).not.toMatch(/width|scale/i);
  });
});

function makeClock() {
  let now = 0;
  let nextHandle = 1;
  const frames = new Map<number, (at: number) => void>();
  const scheduler: MomentumStaggerScheduler = {
    now: () => now,
    requestFrame: (callback) => {
      const handle = nextHandle;
      nextHandle += 1;
      frames.set(handle, callback);
      return handle;
    },
    cancelFrame: (handle) => frames.delete(handle),
  };
  const step = (dt = 16.67) => {
    now += dt;
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback(now);
  };
  return {
    scheduler,
    step,
    advance: (count: number, dt = 16.67) => {
      for (let i = 0; i < count; i += 1) step(dt);
    },
    get now() {
      return now;
    },
    get pendingFrames() {
      return frames.size;
    },
  };
}

describe('momentumStagger 三档动效', () => {
  it('纯函数：full 保持速度换算，soft 无错峰（step 0）时长 160，off 时长 0', () => {
    setMotion('full');
    expect(staggerStepMs(900, true)).toBe(35);
    expect(staggerDurationMs(900, true)).toBe(220);
    expect(staggerStepMs(900, true, 'soft')).toBe(0);
    expect(staggerDurationMs(900, true, 'soft')).toBe(160);
    expect(staggerStepMs(900, true, 'off')).toBe(0);
    expect(staggerDurationMs(900, true, 'off')).toBe(0);
  });

  it('off：enqueue 立即以 0ms 释放，不排帧、不启动惯性', () => {
    setMotion('off');
    const clock = makeClock();
    const controller = new MomentumStagger({ scheduler: clock.scheduler });
    const calls: number[] = [];
    controller.enqueue((duration) => calls.push(duration));
    controller.enqueue((duration) => calls.push(duration));
    expect(calls).toEqual([0, 0]);
    expect(controller.isRunning).toBe(false);
    expect(clock.pendingFrames).toBe(0);
    controller.notifyScroll(0, 0);
    controller.notifyScroll(100, 16.67);
    expect(clock.pendingFrames).toBe(0);
    expect(controller.speed).toBe(0);
  });

  it('soft：快速滑动也不加速、不衰减惯性，统一 160ms 且同帧释放', () => {
    setMotion('soft');
    const clock = makeClock();
    const controller = new MomentumStagger({ scheduler: clock.scheduler });
    controller.notifyScroll(0, 0);
    clock.step(16.67);
    controller.notifyScroll(60, clock.now);
    expect(clock.pendingFrames).toBe(0);
    const calls: Array<{ at: number; duration: number }> = [];
    controller.enqueue((duration) => calls.push({ at: clock.now, duration }));
    controller.enqueue((duration) => calls.push({ at: clock.now, duration }));
    clock.step();
    expect(calls).toHaveLength(2);
    expect(calls.every((call) => call.duration === 160)).toBe(true);
    expect(calls[1].at).toBe(calls[0].at);
    clock.advance(30);
    expect(controller.isRunning).toBe(false);
    expect(controller.speed).toBe(0);
  });
});

function makeList(count: number): HTMLElement {
  const list = document.createElement('ul');
  for (let i = 0; i < count; i += 1) list.appendChild(document.createElement('li'));
  document.body.appendChild(list);
  return list;
}
describe('stackCards 三档动效', () => {
  it.each([
    ['off', false], ['full', true], ['soft', true],
  ] as const)('%s 档，系统 reduce=%s 时直接显示普通列表', (motion, reduced) => {
    setMotion(motion, reduced);
    const list = makeList(3);
    const frame = vi.fn();
    vi.stubGlobal('requestAnimationFrame', frame);
    const controller = stackCards(list);
    window.dispatchEvent(new Event('scroll'));
    expect(frame).not.toHaveBeenCalled();
    for (const card of Array.from(list.children) as HTMLElement[]) {
      expect(card.style.top).toBe('');
      expect(card.style.transform).toBe('');
      expect(card.style.opacity).toBe('');
      expect(card.hasAttribute('data-sc-role')).toBe(false);
    }
    controller.destroy();
  });
});

describe('useInertialScroll 三档动效', () => {
  function Harness({ enabled = true }: { enabled?: boolean }) {
    useInertialScroll(enabled);
    return null;
  }

  it('off：不接管滚轮，不 preventDefault、不 scrollBy、不排帧', () => {
    setMotion('off');
    const rafSpy = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', rafSpy);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const scrollBySpy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    render(<Harness />);
    const event = new WheelEvent('wheel', { deltaY: 120, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(scrollBySpy).not.toHaveBeenCalled();
    expect(rafSpy).not.toHaveBeenCalled();
  });

  it('soft：直接按滚轮位移滚动，无惯性帧', () => {
    setMotion('soft');
    const rafSpy = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', rafSpy);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const scrollBySpy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    render(<Harness />);
    const event = new WheelEvent('wheel', { deltaY: 120, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(scrollBySpy).toHaveBeenCalledTimes(1);
    expect(scrollBySpy).toHaveBeenCalledWith(0, 120);
    expect(rafSpy).not.toHaveBeenCalled();
  });

  it('full：接管滚轮并排惯性帧', () => {
    setMotion('full');
    const rafSpy = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', rafSpy);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    render(<Harness />);
    const event = new WheelEvent('wheel', { deltaY: 120, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(rafSpy).toHaveBeenCalledTimes(1);
  });
});

describe('Segmented 滑块三档时长与 useSlidingHighlight 接入', () => {
  const options = [
    { value: 'a', label: 'A' },
    { value: 'b', label: 'B' },
  ];

  it('SegmentedControl：full 180ms / soft 144ms / off 1ms', () => {
    const { getByTestId, rerender } = render(
      <SegmentedControl label="视图" value="a" options={options} onValueChange={() => {}} sliderTestId="thumb" />,
    );
    const thumb = getByTestId('thumb');
    setMotion('full');
    rerender(<SegmentedControl label="视图" value="a" options={options} onValueChange={() => {}} sliderTestId="thumb" />);
    expect(thumb.style.transitionDuration).toBe('180ms');
    setMotion('soft');
    rerender(<SegmentedControl label="视图" value="b" options={options} onValueChange={() => {}} sliderTestId="thumb" />);
    expect(thumb.style.transitionDuration).toBe('144ms');
    setMotion('off');
    rerender(<SegmentedControl label="视图" value="a" options={options} onValueChange={() => {}} sliderTestId="thumb" />);
    expect(thumb.style.transitionDuration).toBe('1ms');
  });

  it('SegmentedControl：量到选中按钮布局时滑块用 left/width 像素定位（不再 translateX）', () => {
    setMotion('full');
    const offsetLeftSpy = vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.active === 'true' ? 120 : 0;
    });
    const offsetWidthSpy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.active === 'true' ? 100 : 50;
    });
    const offsetTopSpy = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(2);
    const offsetHeightSpy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(30);
    try {
      const view = render(
        <SegmentedControl label="视图" value="b" options={options} onValueChange={() => {}} sliderTestId="thumb3" optionTestId={(v) => `opt3-${v}`} />,
      );
      const thumb = view.getByTestId('thumb3');
      expect(thumb.style.left).toBe('120px');
      expect(thumb.style.width).toBe('100px');
      expect(thumb.style.top).toBe('2px');
      expect(thumb.style.height).toBe('30px');
      expect(thumb.style.transform).toBe('none');
      expect(thumb.style.transitionProperty).toBe('left, top, width, height');
    } finally {
      offsetLeftSpy.mockRestore();
      offsetWidthSpy.mockRestore();
      offsetTopSpy.mockRestore();
      offsetHeightSpy.mockRestore();
    }
  });

  it('SegmentedTabs：full 180ms / soft 144ms / off 1ms，无布局时仍用 translateX 百分比回退', () => {
    const items = [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ];
    setMotion('full');
    const { getByTestId, rerender } = render(
      <SegmentedTabs items={items} activeId="b" onChange={() => {}} testId="tabs" />,
    );
    const slider = getByTestId('tabs-slider');
    expect(slider.style.transitionDuration).toBe('180ms');
    expect(slider.style.transform).toBe('translateX(100%)');
    setMotion('soft');
    rerender(<SegmentedTabs items={items} activeId="b" onChange={() => {}} testId="tabs" />);
    expect(slider.style.transitionDuration).toBe('144ms');
    setMotion('off');
    rerender(<SegmentedTabs items={items} activeId="a" onChange={() => {}} testId="tabs" />);
    expect(slider.style.transitionDuration).toBe('1ms');
    expect(slider.style.transform).toBe('translateX(0%)');
  });
});
