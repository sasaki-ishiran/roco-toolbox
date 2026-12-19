import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchField } from './SearchField';
import { useSearchBarExpand } from './useSearchBarExpand';

/**
 * 搜索栏平滑展开 · 先红用例（方案 docs/方案/搜索栏平滑展开-方案-2026-12-18.md，
 * 用例 docs/验收/搜索栏平滑展开-验收用例-2026-12-18.md）。
 * jsdom 下 Element.prototype.animate 与 window.matchMedia 都不存在，这里打桩。
 */

const originalAnimate = Element.prototype.animate;
const originalMatchMedia = window.matchMedia;

let animateSpy = vi.fn();
let cancelSpy = vi.fn();
let fakeAnimation: Animation;

/** 装一个可观测的 Element.animate；throw=true 模拟浏览器 API 抛错。 */
function installAnimate(throwOnCall = false) {
  cancelSpy = vi.fn();
  fakeAnimation = { cancel: cancelSpy } as unknown as Animation;
  animateSpy = vi.fn(() => {
    if (throwOnCall) throw new Error('animate failed');
    return fakeAnimation;
  });
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: animateSpy,
  });
}

/** 控制 prefers-reduced-motion 的查询结果。 */
function setReducedMotion(matches: boolean) {
  const mm = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: mm });
  vi.stubGlobal('matchMedia', mm);
}

/** 把 hook 的 barRef 挂到一个真实 DOM 节点上，便于断言 animate 的接收者。 */
function setupHook() {
  const hook = renderHook(() => useSearchBarExpand<HTMLDivElement>());
  const bar = document.createElement('div');
  bar.className = 'sbe-bar';
  document.body.appendChild(bar);
  hook.result.current.barRef.current = bar;
  return { hook, bar };
}

beforeEach(() => {
  document.body.innerHTML = '';
  installAnimate();
  setReducedMotion(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (originalAnimate) {
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: originalAnimate,
    });
  } else {
    delete (Element.prototype as { animate?: typeof Element.prototype.animate }).animate;
  }
  if (originalMatchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  } else {
    delete (window as { matchMedia?: typeof window.matchMedia }).matchMedia;
  }
});

describe('useSearchBarExpand', () => {
  it('AC-3 / AC-R2 关键帧精确为 scaleX(0.76)/0.65 → scaleX(1)/1，且只含 transform/opacity（无 width）', () => {
    const { hook } = setupHook();
    hook.result.current.expand();

    expect(animateSpy).toHaveBeenCalledTimes(1);
    const frames = animateSpy.mock.calls[0][0] as Keyframe[];
    expect(frames).toEqual([
      { transform: 'scaleX(0.76)', opacity: 0.65 },
      { transform: 'scaleX(1)', opacity: 1 },
    ]);
    expect(frames.every((frame) => Object.keys(frame).every((key) => key === 'transform' || key === 'opacity'))).toBe(true);
    expect(JSON.stringify(frames)).not.toMatch(/width/i);
  });

  it('AC-3 duration=560、easing 字符串正确、fill=forwards', () => {
    const { hook } = setupHook();
    hook.result.current.expand();

    const [, options] = animateSpy.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
    expect(options).toEqual({ duration: 560, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
  });

  it('AC-7 fill=forwards 且末帧为最终态 scaleX(1)/opacity(1)，结束后内容可见', () => {
    const { hook } = setupHook();
    hook.result.current.expand();

    const [frames, options] = animateSpy.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
    expect(frames[frames.length - 1]).toEqual({ transform: 'scaleX(1)', opacity: 1 });
    expect(options.fill).toBe('forwards');
  });

  it('AC-5 / AC-R4 prefers-reduced-motion 为真时完全不调用 animate（直切最终态）', () => {
    setReducedMotion(true);
    const { hook } = setupHook();
    hook.result.current.expand();

    expect(animateSpy).not.toHaveBeenCalled();
  });

  it('AC-1 / AC-R1 animate API 不存在时不抛错、不调用，且没有脚本写入的隐藏样式', () => {
    delete (Element.prototype as { animate?: typeof Element.prototype.animate }).animate;
    const { hook, bar } = setupHook();

    expect(() => hook.result.current.expand()).not.toThrow();
    expect(animateSpy).not.toHaveBeenCalled();
    expect(bar.style.display).toBe('');
    expect(bar.style.opacity).toBe('');
    expect(bar.style.transform).toBe('');
  });

  it('AC-1 animate 抛错时吞掉异常并正常返回，内容照样可见', () => {
    installAnimate(true);
    const { hook, bar } = setupHook();

    expect(() => hook.result.current.expand()).not.toThrow();
    expect(animateSpy).toHaveBeenCalledTimes(1);
    expect(bar.style.display).toBe('');
  });

  it('重播先 cancel 旧动画；unmount 时 cancel 当前动画', () => {
    const { hook } = setupHook();
    hook.result.current.expand();
    hook.result.current.expand();
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    hook.unmount();
    expect(cancelSpy).toHaveBeenCalledTimes(2);
  });

  it('没有挂载 ref 时 expand 安全返回，不调用 animate', () => {
    const hook = renderHook(() => useSearchBarExpand<HTMLDivElement>());
    expect(() => hook.result.current.expand()).not.toThrow();
    expect(animateSpy).not.toHaveBeenCalled();
  });
});

describe('SearchField 接线（AC-6 / AC-R3）', () => {
  it('AC-6 保留 label / description / 清除按钮 / FIELD 样式 / data-testid / onValueChange；focus 触发 .sbe-bar 展开', () => {
    const onValueChange = vi.fn();
    const { container } = render(
      <SearchField
        label="搜索城市、景点或酒店"
        description="清单顶部搜索框"
        value="布灵"
        onValueChange={onValueChange}
        testId="sbe-input"
        className="my-search"
      />,
    );

    const input = screen.getByTestId('sbe-input');
    expect(input).toHaveValue('布灵');
    expect(screen.getByRole('searchbox', { name: '搜索城市、景点或酒店' })).toBe(input);
    expect(screen.getByText('清单顶部搜索框')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '清除搜索' })).toBeInTheDocument();
    expect(input.className).toContain('pr-12');
    expect(container.firstElementChild).toHaveClass('my-search');

    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }));
    expect(onValueChange).toHaveBeenCalledWith('');

    const bar = input.closest('.sbe-bar');
    expect(bar).not.toBeNull();
    expect(bar).toHaveClass('relative');
    expect(animateSpy).not.toHaveBeenCalled();

    fireEvent.focus(input);
    expect(animateSpy).toHaveBeenCalledTimes(1);
    expect(animateSpy.mock.calls[0][0]).toBe(bar);
  });

  it('AC-R3 空值时清除按钮不渲染，原控件语义不变', () => {
    render(<SearchField label="搜索" value="" onValueChange={() => {}} testId="empty-input" />);
    expect(screen.queryByRole('button', { name: '清除搜索' })).toBeNull();
    expect(screen.getByTestId('empty-input')).toBeInTheDocument();
  });
});

/** jsdom 不加载 index.css，AC-2 的计算样式与样式基线只能从源码静态核对。 */
describe('样式基线（AC-2 / AC-4 / AC-R1，源码断言）', () => {
  const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');

  it('AC-2 .sbe-bar 锚点为 left center；AC-R1 没有「初始隐藏、脚本再显示」', () => {
    expect(css).toMatch(/\.sbe-bar\s*\{[^}]*transform-origin:\s*left center/);
    expect(css).toMatch(/\.sbe-bar\s*\{[^}]*will-change:\s*transform, opacity/);
    expect(css).not.toMatch(/\.sbe-bar\s*\{[^}]*(display:\s*none|opacity:\s*0\b)/);
  });

  it('AC-4 / AC-R2 / AC-5 样式不改 width，减少动态下保持最终态', () => {
    expect(css).not.toMatch(/\.sbe-bar\s*\{[^}]*width\s*:/);
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.sbe-bar\s*\{\s*transform:\s*none;\s*opacity:\s*1;/,
    );
  });
});
