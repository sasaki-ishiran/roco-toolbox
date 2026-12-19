import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FLIP_DURATION,
  FLIP_EASING,
  FLIP_REPLACEMENT_MAX_SHARED_RATIO,
  captureFlip,
  getLastFlipState,
  isBatchReplacement,
  layoutFlip,
  type FlipState,
} from './layoutFlip';

/** jsdom 没有真实布局 / Web Animations：给可控替身。 */
interface AnimCall {
  el: Element;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
}
interface FakeAnim {
  finished: Promise<void>;
  cancel: ReturnType<typeof vi.fn>;
}

let anims: AnimCall[];
let pendings: FakeAnim[];
/** true：finished 立即完成；false：挂起，测试手动放行（用来验连点打断）。 */
let autoFinish: boolean;

const originalAnimate = Element.prototype.animate;

function setReducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

function makeList(count: number): HTMLUListElement {
  const list = document.createElement('ul');
  for (let i = 0; i < count; i += 1) list.appendChild(document.createElement('li'));
  document.body.appendChild(list);
  return list;
}

function setRect(el: Element, left: number, top: number, width = 100, height = 40) {
  Object.defineProperty(el, 'offsetWidth', { configurable: true, value: width });
  Object.defineProperty(el, 'offsetHeight', { configurable: true, value: height });
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect);
}

/** 找出某个元素上带 opacity 关键帧的动画。 */
const fadesOf = (el: Element) => anims.filter((a) => a.el === el && a.frames.some((f) => 'opacity' in f));
/** 找出某个元素上带 translate / scale 关键帧的动画。 */
const movesOf = (el: Element) =>
  anims.filter((a) => a.el === el && a.frames.some((f) => 'translate' in f || 'scale' in f));

beforeEach(() => {
  document.body.innerHTML = '';
  anims = [];
  pendings = [];
  autoFinish = true;
  setReducedMotion(false);
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: function animate(this: Element, frames: Keyframe[], options?: KeyframeAnimationOptions) {
      const finished = autoFinish
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            (this as unknown as { __finish?: () => void }).__finish = resolve;
          });
      const anim: FakeAnim = { finished, cancel: vi.fn() };
      pendings.push(anim);
      anims.push({ el: this, frames, options: options ?? {} });
      return anim;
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
});

describe('layoutFlip', () => {
  it('默认时长 100ms、缓动 cubic-bezier(0.2, 0.7, 0.3, 1)', () => {
    expect(FLIP_DURATION).toBe(100);
    expect(FLIP_EASING).toBe('cubic-bezier(0.2, 0.7, 0.3, 1)');
  });

  it('First→Last→Invert→Play：移动的项从位移归零，用 add 叠加、不盖掉原样式', async () => {
    const list = makeList(2);
    const [a, b] = [...list.children] as HTMLElement[];
    setRect(a, 0, 0);
    setRect(b, 0, 50);
    a.style.translate = '0px 3px'; // 项原有的位移要保留

    const done = layoutFlip(list, () => setRect(a, 0, 100));
    // 起点 a.top=0，新位置 a.top=100 → 反推 dy = 0-100 = -100
    const move = movesOf(a)[0];
    expect(move).toBeDefined();
    expect(move.frames).toEqual([
      { translate: '0px -100px' },
      { translate: '0px 0px' },
    ]);
    expect(move.options.duration).toBe(100);
    expect(move.options.easing).toBe(FLIP_EASING);
    expect(move.options.composite).toBe('add');
    expect(a.style.translate).toBe('0px 3px'); // 行内原值没被改
    expect(movesOf(b)).toHaveLength(0); // 没动的项不播
    await done;
  });

  it('新出现的项淡入（opacity 0→1，scale 0.9→1）', async () => {
    const list = makeList(1);
    const [a] = [...list.children] as HTMLElement[];
    setRect(a, 0, 0);

    const done = layoutFlip(list, () => {
      const b = document.createElement('li');
      setRect(b, 0, 50);
      list.appendChild(b);
      // b 的起点 rect 在 captureFlip 之后才存在，Last 量得到
    });
    const b = list.children[1];
    expect(fadesOf(b)[0]?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(movesOf(b)[0]?.frames).toEqual([{ scale: 0.9 }, { scale: 1 }]);
    await done;
  });

  it('筛掉的项原地淡出、缩小，播完还原样式（留在框里 hidden 的情况）', async () => {
    const list = makeList(2);
    const [a, b] = [...list.children] as HTMLElement[];
    setRect(a, 0, 0);
    setRect(b, 0, 50);
    let hiddenStyle: string | null = null;

    const done = layoutFlip(list, () => {
      b.style.display = 'none'; // hidden；b 仍在框里
      hiddenStyle = b.getAttribute('style');
    });
    // 被临时显示出来、脱离排版，好在原位置淡出（li 的计算 display 是 list-item）
    expect(b.style.getPropertyValue('display')).toBe('list-item');
    expect(b.style.getPropertyPriority('display')).toBe('important');
    expect(b.style.position).toBe('absolute');
    expect(b.inert).toBe(true);
    expect(fadesOf(b)[0]?.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(fadesOf(b)[0]?.options.fill).toBe('forwards');
    expect(movesOf(b)[0]?.frames).toEqual([
      { translate: '0px 0px', scale: 1 },
      { translate: '0px 0px', scale: 0.9 },
    ]);

    await done;
    // 收尾还原：回到「已隐藏」那一刻的样式（不是改动前的样式）
    expect(b.style.display).toBe('none');
    // jsdom 不反射 inert（读到 undefined）；浏览器里还原后为 false —— 用 falsy 兼容两者
    expect(b.inert).toBeFalsy();
    expect(b.getAttribute('style')).toBe(hiddenStyle);
  });

  it('被 React 摘掉的项：原节点临时接回原地淡出，播完从 DOM 移除', async () => {
    const list = makeList(2);
    const [a, b] = [...list.children] as HTMLElement[];
    setRect(a, 0, 0);
    setRect(b, 0, 50);

    const done = layoutFlip(list, () => b.remove());
    const ghost = list.querySelector('[data-flip-ghost]') as HTMLElement | null;
    expect(ghost).not.toBeNull();
    expect(ghost!.inert).toBe(true);
    expect(fadesOf(ghost!)[0]?.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    await done;
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
  });

  it('减少动态：直接显示新布局，不播任何动画', async () => {
    setReducedMotion(true);
    const list = makeList(2);
    const [a] = [...list.children] as HTMLElement[];
    setRect(a, 0, 0);

    const done = layoutFlip(list, () => setRect(a, 0, 100));
    await done;
    expect(anims).toHaveLength(0);
    // Last 仍然记录下来，供下一次 / hook 使用
    expect(getLastFlipState(list)?.boxes.get(a)?.rect.top).toBe(100);
  });

  it('没有动画能力（脚本未支持 animate）：不抛错、内容照常可见', async () => {
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    const list = makeList(2);
    const [a, b] = [...list.children] as HTMLElement[];
    setRect(a, 0, 0);
    setRect(b, 0, 50);

    await expect(layoutFlip(list, () => setRect(a, 0, 100))).resolves.toBeUndefined();
    expect(a.isConnected).toBe(true);
    expect(b.isConnected).toBe(true);
    expect(a.style.display).not.toBe('none');
    expect(b.style.display).not.toBe('none');
  });

  it('连点打断：第二次调用取消上一次在飞的动画', async () => {
    autoFinish = false;
    const list = makeList(2);
    const [a] = [...list.children] as HTMLElement[];
    setRect(a, 0, 0);

    void layoutFlip(list, () => setRect(a, 0, 100));
    const firstBatch = [...pendings];
    expect(firstBatch.length).toBeGreaterThan(0);

    void layoutFlip(list, () => setRect(a, 0, 200));
    for (const anim of firstBatch) expect(anim.cancel).toHaveBeenCalled();
  });

  it('连点接着滑：第二次的起点是此刻画面上的位置（含在飞位移），不跳回上一次的干净布局', async () => {
    autoFinish = false;
    const list = makeList(1);
    const [a] = [...list.children] as HTMLElement[];
    setRect(a, 0, 0);

    // 第一次：从 0 → 100，反推起点 -100
    void layoutFlip(list, () => setRect(a, 0, 100));
    expect(movesOf(a)[0]?.frames).toEqual([
      { translate: '0px -100px' },
      { translate: '0px 0px' },
    ]);

    // 模拟动画飞到一半：画面上的位置在 40，DOM 的新位置仍是 100
    const beforeMoves = movesOf(a).length;
    setRect(a, 0, 40);
    void layoutFlip(list, () => setRect(a, 0, 200));
    const secondMove = movesOf(a).slice(beforeMoves)[0];
    // 从此刻看到的 40 滑向 200：Invert = 40 - 200 = -160（而不是从干净旧布局 100 开始 = -100）
    expect(secondMove?.frames).toEqual([
      { translate: '0px -160px' },
      { translate: '0px 0px' },
    ]);
  });

  it('屏外的项不建动画 / 幽灵：几百项列表只对看得见的做 FLIP', async () => {
    const list = makeList(2);
    const [a, b] = [...list.children] as HTMLElement[];
    setRect(a, 0, 5000);
    setRect(b, 0, 5050);

    const done = layoutFlip(list, () => {
      setRect(a, 0, 5200);
      b.remove();
    });
    expect(anims).toHaveLength(0);
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    await done;
  });

  it('动画创建失败（老 WebView / 不支持的 keyframes）：不抛错，临时幽灵与样式都还原、内容仍在', async () => {
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: () => {
        throw new Error('unsupported keyframes');
      },
    });
    const list = makeList(2);
    const [a, b] = [...list.children] as HTMLElement[];
    setRect(a, 0, 0);
    setRect(b, 0, 50);

    await expect(layoutFlip(list, () => b.remove())).resolves.toBeUndefined();
    expect(a.isConnected).toBe(true);
    expect(b.parentElement).toBeNull();
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
  });

  it('animate 返回坏对象时同样走收尾：隐藏项还原成隐藏，不把内容卡在半显示状态', async () => {
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: () => ({}),
    });
    const list = makeList(2);
    const [a, b] = [...list.children] as HTMLElement[];
    setRect(a, 0, 0);
    setRect(b, 0, 50);
    let hiddenStyle: string | null = null;

    await expect(
      layoutFlip(list, () => {
        b.style.display = 'none';
        hiddenStyle = b.getAttribute('style');
      }),
    ).resolves.toBeUndefined();
    expect(a.isConnected).toBe(true);
    expect(b.style.display).toBe('none');
    expect(b.getAttribute('style')).toBe(hiddenStyle);
    expect(b.inert).toBeFalsy();
  });

  it('captureFlip 跳过隐藏项与上一次正在淡出的幽灵', () => {
    const list = makeList(3);
    const [a, b, c] = [...list.children] as HTMLElement[];
    setRect(a, 0, 0);
    setRect(b, 0, 50);
    setRect(c, 0, 100);
    b.style.display = 'none';

    const state: FlipState = captureFlip(list);
    expect(state.boxes.has(a)).toBe(true);
    expect(state.boxes.has(b)).toBe(false);
    expect(state.boxes.has(c)).toBe(true);
  });
});

describe('isBatchReplacement（整批替换判定）', () => {
  it('默认阈值 0：新旧 key 完全无交集才算整批替换；有共享项或空列表不算', () => {
    expect(FLIP_REPLACEMENT_MAX_SHARED_RATIO).toBe(0);
    expect(isBatchReplacement(['cap:甲:1', 'cap:甲:2'], ['cap:乙:1', 'cap:乙:2'])).toBe(true);
    expect(isBatchReplacement(['a', 'b'], ['b', 'c'])).toBe(false);
    expect(isBatchReplacement(['a'], ['a'])).toBe(false);
    expect(isBatchReplacement([], ['a'])).toBe(false);
    expect(isBatchReplacement(['a'], [])).toBe(false);
    expect(isBatchReplacement([], [])).toBe(false);
  });

  it('阈值口径：共享数 / 较小集合大小 ≤ 阈值才算整批替换', () => {
    // 4 个旧项里只有 1 个还在 → 1 / 4 = 0.25
    expect(isBatchReplacement(['a', 'b', 'c', 'd'], ['a', 'x', 'y', 'z'], 0.25)).toBe(true);
    expect(isBatchReplacement(['a', 'b', 'c', 'd'], ['a', 'x', 'y', 'z'], 0.24)).toBe(false);
  });
});
