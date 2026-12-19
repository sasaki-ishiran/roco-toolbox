import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLIP_EASING, hasRunningFlip } from './layoutFlip';
import { useLayoutFlip } from './useLayoutFlip';

/**
 * React 包装（useLayoutFlip）的验收：
 * 首帧不播；布局签名变化时从上次位置滑到新位置；新项淡入；被摘掉的项原地淡出；
 * 减少动态直切；动画在飞时非布局重渲染不覆盖干净快照；连点从当前画面位置接着滑；卸载清理。
 */

interface AnimCall {
  el: Element;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
  cancel: ReturnType<typeof vi.fn>;
}

let anims: AnimCall[];
let pendingResolvers: Array<() => void>;
let autoFinish: boolean;
/** 干净的 DOM 排版位置。 */
let positions: Map<string, { left: number; top: number }>;
/** 模拟在飞动画此刻的画面位置（getBoundingClientRect 含 transform）；cancel / 播完即清掉。 */
let visuals: Map<string, { left: number; top: number }>;

const originalAnimate = Element.prototype.animate;
const originalRect = Element.prototype.getBoundingClientRect;
const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
const originalScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY');
const originalScrollX = Object.getOwnPropertyDescriptor(window, 'scrollX');

function setWindowScroll(x: number, y: number) {
  Object.defineProperty(window, 'scrollX', { configurable: true, get: () => x });
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => y });
}

function rectOf(left: number, top: number, width = 100, height = 40): DOMRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function place(entries: Array<[id: string, left: number, top: number]>) {
  positions = new Map(entries.map(([id, left, top]) => [id, { left, top }]));
}

function fly(id: string, left: number, top: number) {
  visuals.set(id, { left, top });
}

function setReducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

function Harness({
  items,
  batchReplacement = false,
}: {
  items: string[];
  batchReplacement?: boolean;
}) {
  const ref = useLayoutFlip<HTMLUListElement>({
    layoutKey: items.join('|'),
    itemKeys: items,
    batchReplacement,
  });
  return (
    <ul data-testid="flip-list" ref={ref}>
      {items.map((id) => (
        <li key={id} data-id={id}>
          {id}
        </li>
      ))}
    </ul>
  );
}

/** 让挂起的动画 Promise 完成，触发 playFlip 的收尾（移除幽灵等）。 */
async function finishAnimations() {
  await act(async () => {
    const resolvers = pendingResolvers;
    pendingResolvers = [];
    for (const resolve of resolvers) resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

const movesOf = (el: Element) =>
  anims.filter((a) => a.el === el && a.frames.some((f) => 'translate' in f || 'scale' in f));
const fadesOf = (el: Element) =>
  anims.filter((a) => a.el === el && a.frames.some((f) => 'opacity' in f));

beforeEach(() => {
  anims = [];
  pendingResolvers = [];
  autoFinish = true;
  positions = new Map();
  visuals = new Map();
  setReducedMotion(false);
  setWindowScroll(0, 0);

  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value: function getBoundingClientRect(this: Element) {
      const id = (this as HTMLElement).dataset?.id;
      const pos = id ? visuals.get(id) ?? positions.get(id) : undefined;
      if (!pos) return rectOf(0, 0, 0, 0);
      return rectOf(pos.left, pos.top);
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => 100,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 40,
  });
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: function animate(this: Element, frames: Keyframe[], options?: KeyframeAnimationOptions) {
      const id = (this as HTMLElement).dataset?.id ?? '';
      const finishNow = () => {
        visuals.delete(id);
      };
      const cancel = vi.fn(() => {
        visuals.delete(id);
      });
      const finished = autoFinish
        ? Promise.resolve().then(finishNow)
        : new Promise<void>((resolve) => {
            pendingResolvers.push(() => {
              finishNow();
              resolve();
            });
          });
      anims.push({ el: this, frames, options: options ?? {}, cancel });
      return { finished, cancel };
    },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: originalAnimate,
  });
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value: originalRect,
  });
  if (originalOffsetWidth) {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalOffsetWidth);
  }
  if (originalOffsetHeight) {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight);
  }
  if (originalScrollX) Object.defineProperty(window, 'scrollX', originalScrollX);
  if (originalScrollY) Object.defineProperty(window, 'scrollY', originalScrollY);
});

describe('useLayoutFlip', () => {
  it('首帧只记快照、不播动画；布局签名不变的重渲染也不播', () => {
    place([
      ['a', 0, 0],
      ['b', 110, 0],
    ]);
    const { rerender } = render(<Harness items={['a', 'b']} />);
    expect(anims).toHaveLength(0);

    rerender(<Harness items={['a', 'b']} />);
    expect(anims).toHaveLength(0);
  });

  it('筛选后活下来的项：从旧位置滑到新位置（100ms、指定缓动、composite add）', () => {
    place([
      ['a', 0, 0],
      ['b', 110, 0],
      ['c', 0, 50],
    ]);
    const { rerender } = render(<Harness items={['a', 'b', 'c']} />);
    const list = screen.getByTestId('flip-list');
    const b = list.querySelector('[data-id="b"]')!;
    const a = list.querySelector('[data-id="a"]')!;

    // 筛掉 a、c：b 补到第一位（旧位置 110,0 → 新位置 0,0）
    place([['b', 0, 0]]);
    rerender(<Harness items={['b']} />);

    const move = movesOf(b)[0];
    expect(move).toBeDefined();
    expect(move.frames).toEqual([
      { translate: '110px 0px' },
      { translate: '0px 0px' },
    ]);
    expect(move.options.duration).toBe(100);
    expect(move.options.easing).toBe(FLIP_EASING);
    expect(move.options.composite).toBe('add');

    // 筛掉的卡片不是直接消失：临时接回原位置淡出（播完再移除）
    const ghost = a as HTMLElement;
    expect(ghost.hasAttribute('data-flip-ghost')).toBe(true);
    expect(ghost.inert).toBe(true);
    expect(fadesOf(ghost)[0]?.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(movesOf(ghost)[0]?.frames).toEqual([
      { translate: '0px 0px', scale: 1 },
      { translate: '0px 0px', scale: 0.9 },
    ]);
  });

  it('新出现的项：淡入 + 从 0.9 倍放大', () => {
    place([['a', 0, 0]]);
    const { rerender } = render(<Harness items={['a']} />);
    const list = screen.getByTestId('flip-list');

    place([
      ['a', 0, 0],
      ['b', 110, 0],
    ]);
    rerender(<Harness items={['a', 'b']} />);
    const b = list.querySelector('[data-id="b"]')!;
    expect(fadesOf(b)[0]?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(movesOf(b)[0]?.frames).toEqual([{ scale: 0.9 }, { scale: 1 }]);
    expect(movesOf(list.querySelector('[data-id="a"]')!)).toHaveLength(0);
  });

  it('被筛掉的项淡出播完后从 DOM 移除，列表只剩新结果', async () => {
    place([
      ['a', 0, 0],
      ['b', 110, 0],
    ]);
    const { rerender } = render(<Harness items={['a', 'b']} />);
    const list = screen.getByTestId('flip-list');

    place([['b', 0, 0]]);
    rerender(<Harness items={['b']} />);
    expect(list.querySelector('[data-flip-ghost]')).not.toBeNull();
    expect(list.querySelectorAll('li')).toHaveLength(2); // 真实 b + 临时幽灵 a

    await finishAnimations();
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(list.querySelector('[data-id="b"]')).not.toBeNull();
  });

  it('减少动态：直接显示最终状态，不调用 animate、不留幽灵', () => {
    setReducedMotion(true);
    place([
      ['a', 0, 0],
      ['b', 110, 0],
    ]);
    const { rerender } = render(<Harness items={['a', 'b']} />);
    const list = screen.getByTestId('flip-list');

    place([['b', 0, 0]]);
    rerender(<Harness items={['b']} />);
    expect(anims).toHaveLength(0);
    expect(list.children).toHaveLength(1);
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(screen.getByText('b')).toBeTruthy();
  });

  it('animate 抛错：不把渲染带崩，幽灵被清掉、剩余内容照常可见', () => {
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: () => {
        throw new Error('boom');
      },
    });
    place([
      ['a', 0, 0],
      ['b', 110, 0],
    ]);
    const { rerender } = render(<Harness items={['a', 'b']} />);
    const list = screen.getByTestId('flip-list');

    expect(() => {
      place([['b', 0, 0]]);
      rerender(<Harness items={['b']} />);
    }).not.toThrow();
    expect(list.children).toHaveLength(1);
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(screen.getByText('b')).toBeTruthy();
  });

  it('动画在飞时发生非布局重渲染：不把半路视觉位置覆盖成干净快照（动画结束后不跳）', async () => {
    autoFinish = false;
    place([
      ['a', 0, 0],
      ['b', 110, 0],
      ['c', 220, 0],
    ]);
    const { rerender } = render(<Harness items={['a', 'b', 'c']} />);
    const list = screen.getByTestId('flip-list');
    const b = list.querySelector('[data-id="b"]')!;

    // 第一次筛选：b 从 110 → 0，动画挂起（在飞）
    place([['b', 0, 0]]);
    rerender(<Harness items={['b']} />);
    expect(movesOf(b)).toHaveLength(1);
    expect(hasRunningFlip(list)).toBe(true);
    const countAfterFirst = anims.length;

    // 模拟动画飞到一半（画面上 b 在 40），此时发生一次与布局无关的重渲染
    fly('b', 40, 0);
    rerender(<Harness items={['b']} />);
    expect(anims).toHaveLength(countAfterFirst); // 没播新动画

    // 动画播完
    await finishAnimations();
    expect(hasRunningFlip(list)).toBe(false);

    // 之后再加一张卡：b 的干净位置是 0，不该从半路的 40 再滑一次
    place([
      ['b', 0, 0],
      ['d', 110, 0],
    ]);
    const before = movesOf(b).length;
    rerender(<Harness items={['b', 'd']} />);
    expect(movesOf(b).slice(before)).toHaveLength(0);
    const d = list.querySelector('[data-id="d"]')!;
    expect(fadesOf(d)).toHaveLength(1);
  });

  it('连点筛选：从此刻画面上的位置接着滑，不跳回上一次的起点', () => {
    autoFinish = false;
    place([
      ['a', 0, 0],
      ['b', 110, 0],
    ]);
    const { rerender } = render(<Harness items={['a', 'b']} />);
    const list = screen.getByTestId('flip-list');
    const b = list.querySelector('[data-id="b"]')!;

    // 第一次：b 从 110 滑向 0（挂起）
    place([['b', 0, 0]]);
    rerender(<Harness items={['b']} />);
    const firstAnims = [...anims];
    expect(movesOf(b)[0]?.frames).toEqual([
      { translate: '110px 0px' },
      { translate: '0px 0px' },
    ]);

    // 飞到一半（画面位置 40）又点了一次：b 留在原位，新卡 d 出现在第二格
    fly('b', 40, 0);
    place([
      ['b', 0, 0],
      ['d', 110, 0],
    ]);
    rerender(<Harness items={['b', 'd']} />);
    for (const a of firstAnims) expect(a.cancel).toHaveBeenCalled();
    const secondMove = movesOf(b)[1];
    expect(secondMove).toBeDefined();
    // 从此刻看到的 40 滑向 0（而不是从干净布局 0 出发，那样就不会动）
    expect(secondMove.frames).toEqual([
      { translate: '40px 0px' },
      { translate: '0px 0px' },
    ]);
  });

  it('快照之后页面滚动过：旧视口位置按滚动差换算，滑动起点不偏一整个滚动距离', () => {
    place([
      ['a', 0, 0],
      ['b', 0, 110],
    ]);
    const { rerender } = render(<Harness items={['a', 'b']} />);
    const list = screen.getByTestId('flip-list');
    const b = list.querySelector('[data-id="b"]')!;

    // 用户向下滚了 100px：快照里 b 的 rect 还是 scroll=0 时量的 top=110
    setWindowScroll(0, 100);
    // 筛掉 a：b 补到第一格 top=0
    place([['b', 0, 0]]);
    rerender(<Harness items={['b']} />);

    const move = movesOf(b)[0];
    // 滚动 100 后它此刻应该在视口 top=10，向 0 滑 → dy = 10（不是 110）
    expect(move?.frames).toEqual([
      { translate: '0px 10px' },
      { translate: '0px 0px' },
    ]);
  });

  it('卸载时停掉在飞的动画并移除临时幽灵', () => {
    autoFinish = false;
    place([
      ['a', 0, 0],
      ['b', 110, 0],
    ]);
    const { rerender, unmount } = render(<Harness items={['a', 'b']} />);
    const list = screen.getByTestId('flip-list');

    place([['b', 0, 0]]);
    rerender(<Harness items={['b']} />);
    const ghost = list.querySelector('[data-flip-ghost]');
    expect(ghost).not.toBeNull();
    const animsBefore = [...anims];
    expect(animsBefore.length).toBeGreaterThan(0);

    unmount();
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    for (const anim of animsBefore) expect(anim.cancel).toHaveBeenCalled();
    expect(list.querySelector('[data-id="a"]')).toBeNull(); // 幽灵不会变回真卡片
  });

  it('AC-3 整批替换（新旧项 key 无交集）：跳过 FLIP，不建幽灵、不播新卡动画，只刷新快照', () => {
    place([
      ['a', 0, 0],
      ['b', 110, 0],
    ]);
    const { rerender } = render(<Harness items={['a', 'b']} />);
    const list = screen.getByTestId('flip-list');
    anims.length = 0;

    // 整批换到新列表（例如切账号后 captureId 全带新账号前缀）
    place([
      ['x', 0, 0],
      ['y', 110, 0],
    ]);
    rerender(<Harness items={['x', 'y']} />);
    expect(anims).toHaveLength(0);
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(list.children).toHaveLength(2);
    expect(screen.getByText('x')).toBeTruthy();
    expect(screen.getByText('y')).toBeTruthy();

    // 快照已刷新为新列表：随后在新列表内筛选，y 仍从旧位置 110 滑到 0
    place([['y', 0, 0]]);
    rerender(<Harness items={['y']} />);
    const y = list.querySelector('[data-id="y"]')!;
    expect(movesOf(y)[0]?.frames).toEqual([
      { translate: '110px 0px' },
      { translate: '0px 0px' },
    ]);
  });

  it('AC-3 连续切号：上一轮 FLIP 在飞时整批替换，取消在飞动画、清掉幽灵，不播新动画', () => {
    autoFinish = false;
    place([
      ['a', 0, 0],
      ['b', 110, 0],
    ]);
    const { rerender } = render(<Harness items={['a', 'b']} />);
    const list = screen.getByTestId('flip-list');

    // 筛选：b 从 110 → 0，a 被摘掉 → 幽灵 a + 动画在飞
    place([['b', 0, 0]]);
    rerender(<Harness items={['b']} />);
    const firstAnims = [...anims];
    expect(firstAnims.length).toBeGreaterThan(0);
    expect(list.querySelector('[data-flip-ghost]')).not.toBeNull();
    expect(hasRunningFlip(list)).toBe(true);

    // 不等播完就整批替换到新账号列表
    anims.length = 0;
    place([
      ['x', 0, 0],
      ['y', 110, 0],
    ]);
    rerender(<Harness items={['x', 'y']} />);
    for (const anim of firstAnims) expect(anim.cancel).toHaveBeenCalled();
    expect(hasRunningFlip(list)).toBe(false);
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(anims).toHaveLength(0);
    expect(list.children).toHaveLength(2);
    expect(screen.getByText('x')).toBeTruthy();
    expect(screen.getByText('y')).toBeTruthy();
  });

  it('batchReplacement=true：即使新旧有共享 key 也跳过本次 FLIP（供 PetList 切号用）', () => {
    place([
      ['a', 0, 0],
      ['b', 110, 0],
    ]);
    const { rerender } = render(<Harness items={['a', 'b']} />);
    const list = screen.getByTestId('flip-list');
    anims.length = 0;

    place([['b', 0, 0]]);
    rerender(<Harness items={['b']} batchReplacement />);
    expect(anims).toHaveLength(0);
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(list.children).toHaveLength(1);
  });
});
