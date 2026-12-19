import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stackCards } from './stackCards';

/** 控制器现在写标准 transform: scale()（兼容性更好）；测试从 transform 里读缩放值 */
const scaleOf = (el: HTMLElement): string => {
  const match = /scale\(([^)]+)\)/.exec(el.style.transform);
  return match ? match[1] : '';
};

/** jsdom 没有 matchMedia / ResizeObserver / 真实布局，这里给可控替身。 */
function makeList(count: number): HTMLElement {
  const list = document.createElement('ul');
  for (let i = 0; i < count; i += 1) list.appendChild(document.createElement('li'));
  document.body.appendChild(list);
  return list;
}

function setCard(card: Element, { top, height, width = 340 }: { top: number; height: number; width?: number }) {
  Object.defineProperty(card, 'offsetHeight', { configurable: true, value: height });
  Object.defineProperty(card, 'offsetWidth', { configurable: true, value: width });
  vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
    top,
    bottom: top + height,
    width,
    height,
  } as DOMRect);
}

function setReducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

const originalRequestFrame = globalThis.requestAnimationFrame;
const originalCancelFrame = globalThis.cancelAnimationFrame;
let frameCbs: FrameRequestCallback[];
let frameId: number;

beforeEach(() => {
  document.body.innerHTML = '';
  frameCbs = [];
  frameId = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frameCbs.push(cb);
    frameId += 1;
    return frameId;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  setReducedMotion(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  globalThis.requestAnimationFrame = originalRequestFrame;
  globalThis.cancelAnimationFrame = originalCancelFrame;
});

describe('stackCards', () => {
  it('按序写错开的 top（默认 top 24 / offset 16），可传参覆盖', () => {
    const list = makeList(3);
    const ctl = stackCards(list);
    const cards = [...list.children] as HTMLElement[];
    expect(cards.map((c) => c.style.top)).toEqual(['24px', '40px', '56px']);
    ctl.destroy();
  });

  it('按两张卡的上边距算缩放，最后一张从不缩放', () => {
    const list = makeList(3);
    const [a, b, c] = [...list.children];
    // 卡高 100、露边 16 → room=84；a 与 b 上边差 16 → q=1 → 0.94
    setCard(a, { top: 24, height: 100 });
    setCard(b, { top: 40, height: 100 });
    setCard(c, { top: 56, height: 100 });
    const ctl = stackCards(list);

    expect(scaleOf(a as HTMLElement)).toBe('0.9400');
    expect(scaleOf(b as HTMLElement)).toBe('0.9400');
    expect(scaleOf(c as HTMLElement)).toBe('');
    ctl.destroy();
  });

  it('没盖住时不缩放（q=0 → scale 清空），不覆盖卡原有的 transform', () => {
    const list = makeList(2);
    const [a, b] = [...list.children] as HTMLElement[];
    a.style.transform = 'translateY(3px)';
    // 上边差 200 > 卡高，q=0
    setCard(a, { top: 0, height: 100 });
    setCard(b, { top: 200, height: 100 });
    const ctl = stackCards(list);

    expect(scaleOf(a)).toBe('');
    expect(a.style.transform).toBe('translateY(3px)');
    ctl.destroy();
  });

  it('一次滚动只排一次逐帧更新', () => {
    const list = makeList(2);
    stackCards(list);
    for (let i = 0; i < 5; i += 1) window.dispatchEvent(new Event('scroll'));
    expect(frameCbs).toHaveLength(1);
    frameCbs[0](0);
    window.dispatchEvent(new Event('scroll'));
    expect(frameCbs).toHaveLength(2);
  });

  it('减少动态：只写错开的 top，不缩放、不排逐帧', () => {
    setReducedMotion(true);
    const list = makeList(2);
    const [a, b] = [...list.children] as HTMLElement[];
    setCard(a, { top: 24, height: 100 });
    setCard(b, { top: 40, height: 100 });
    const ctl = stackCards(list);

    expect(a.style.top).toBe('24px');
    expect(b.style.top).toBe('40px');
    expect(scaleOf(a)).toBe('');
    window.dispatchEvent(new Event('scroll'));
    expect(frameCbs).toHaveLength(0);
    ctl.destroy();
  });

  it('焦点模式：中间四张（中间卡及其下方未入堆卡）放大，上方堆叠区旧卡缩小', () => {
    vi.stubGlobal('innerHeight', 1000); // midline 500
    const list = makeList(4);
    const [a, b, c, d] = [...list.children] as HTMLElement[];
    // 卡高 100 → 卡心 110 / 300 / 490 / 680；离中线由近到远：c(10) > d(180) > b(200) > a(390)
    setCard(a, { top: 60, height: 100 });
    setCard(b, { top: 250, height: 100 });
    setCard(c, { top: 440, height: 100 });
    setCard(d, { top: 630, height: 100 });
    const ctl = stackCards(list, { focus: true });

    expect(c.getAttribute('data-sc-active')).toBe('true');
    expect([a, b, c].map((el) => el.getAttribute('data-sc-role'))).toEqual(['stack', 'stack', 'stack']);
    // 上下关系：最新交棒的 b 在最上面 24px，更旧的 a 依次往下 40px，中间卡 c 也是 24px
    expect([a, b, c].map((el) => el.style.top)).toEqual(['40px', '24px', '24px']);
    // 中间卡下方的 d 不堆叠：role=below、不吸顶（不写 top）
    expect(d.getAttribute('data-sc-role')).toBe('below');
    expect(d.style.top).toBe('');
    // 中间四张 = 中间卡 c + 下方未入堆的 d：c=1.12 / d=1.09；
    // 上方堆叠区旧卡不放大，按 10px/层缩：b 0.9412 / a 0.8824
    expect(scaleOf(c)).toBe('1.1200');
    expect(scaleOf(d)).toBe('1.0900');
    expect(scaleOf(b)).toBe('0.9412');
    expect(scaleOf(a)).toBe('0.8824');
    ctl.destroy();
    expect([a, b, c, d].every((el) => el.getAttribute('data-sc-role') === null)).toBe(true);
  });

  it('焦点模式：中间放大区 4 张放大，外围上方堆叠卡按 10px/层缩小；上限 5 张、下方不堆叠、滚过中线跟着换', () => {
    vi.stubGlobal('innerHeight', 1000); // midline 500
    const list = makeList(7);
    const cards = [...list.children] as HTMLElement[];
    // 卡心 74/90/106/122/138/380/850 → 离中线由近到远：5(120) > 6(350) > 4(362) > 3(378) > 2(394)…
    [24, 40, 56, 72, 88, 330, 800].forEach((top, i) => setCard(cards[i], { top, height: 100 }));
    const ctl = stackCards(list, { focus: true });

    expect(cards[5].getAttribute('data-sc-active')).toBe('true');
    // 上限 5 张：start = 5-4 = 1 → index 0 隐藏；index 1..5 占槽位 24/40/56/72/88
    expect(cards[0].getAttribute('data-sc-role')).toBe('hidden');
    expect(cards[0].getAttribute('data-sc-active')).toBeNull();
    expect(cards[0].style.top).toBe('');
    expect([1, 2, 3, 4, 5].map((i) => cards[i].getAttribute('data-sc-role'))).toEqual(['stack', 'stack', 'stack', 'stack', 'stack']);
    // 最新交棒的 index4 在最上面 24px，index3=40，index2=56，最旧 index1=72；中间卡 index5=24
    expect([1, 2, 3, 4, 5].map((i) => cards[i].style.top)).toEqual(['72px', '56px', '40px', '24px', '24px']);
    // 放大区只取中间卡及其下方尚未入堆的卡（离中线最近）：index5(active)=1.12 / index6=1.09
    expect(cards[6].getAttribute('data-sc-role')).toBe('below');
    expect(cards[6].style.top).toBe('');
    expect(scaleOf(cards[5])).toBe('1.1200');
    expect(scaleOf(cards[6])).toBe('1.0900');
    // 中间卡上方的堆叠区旧卡全部缩小：每远一层左右各缩 10px（340 宽）
    expect(scaleOf(cards[4])).toBe('0.9412');
    expect(scaleOf(cards[3])).toBe('0.8824');
    expect(scaleOf(cards[2])).toBe('0.8235');
    expect(scaleOf(cards[1])).toBe('0.7647');
    expect(scaleOf(cards[0])).toBe('0.7200'); // 隐藏卡保持下限 0.72，不清空

    // 继续滚：index 6 的卡心来到中线附近（510），成为新的中间卡；它下方没有更多卡 → 放大区只有 [6]
    [24, 40, 56, 72, 88, 200, 460].forEach((top, i) => setCard(cards[i], { top, height: 100 }));
    ctl.update();
    expect(cards[6].getAttribute('data-sc-active')).toBe('true');
    expect(scaleOf(cards[6])).toBe('1.1200');
    expect(scaleOf(cards[5])).toBe('0.9412');
    expect(scaleOf(cards[4])).toBe('0.8824');
    expect(scaleOf(cards[3])).toBe('0.8235');
    expect(scaleOf(cards[2])).toBe('0.7647');
    expect(cards[6].getAttribute('data-sc-role')).toBe('stack');
    expect(cards[6].style.top).toBe('24px');
    // 窗口前移：原最旧卡 index1 立即隐藏、立即让出槽位，
    // index 2..6 立即落到槽位 24..88；index2 在堆叠区按层级缩 0.7647
    expect(cards[1].getAttribute('data-sc-role')).toBe('hidden');
    expect(cards[1].getAttribute('data-sc-active')).toBeNull();
    expect(cards[1].style.top).toBe('');
    expect([2, 3, 4, 5, 6].map((i) => cards[i].style.top)).toEqual(['72px', '56px', '40px', '24px', '24px']);
    expect(scaleOf(cards[2])).toBe('0.7647');
    ctl.destroy();
    expect(cards.every((el) => el.getAttribute('data-sc-role') === null)).toBe(true);
  });

  it('destroy 还原行内 top / scale，之后 update 不再生效', () => {
    const list = makeList(2);
    const [a, b] = [...list.children] as HTMLElement[];
    setCard(a, { top: 24, height: 100 });
    setCard(b, { top: 40, height: 100 });
    const ctl = stackCards(list);
    expect(scaleOf(a)).toBe('0.9400');

    ctl.destroy();
    expect(a.style.top).toBe('');
    expect(b.style.top).toBe('');
    expect(scaleOf(a)).toBe('');

    ctl.update();
    expect(scaleOf(a)).toBe('');
  });

  it('同一列表重复调用先拆旧的', () => {
    const list = makeList(2);
    stackCards(list);
    const ctl2 = stackCards(list);
    const [a] = [...list.children] as HTMLElement[];
    // 旧的被拆，只剩新的一个控制器；top 仍正确
    expect(a.style.top).toBe('24px');
    ctl2.destroy();
  });

  it('卡增删后自愈：新卡纳入错开、被摘卡还原', () => {
    const holder: { cb: (() => void) | null } = { cb: null };
    vi.stubGlobal('MutationObserver', class {
      constructor(cb: () => void) { holder.cb = cb; }
      observe() {}
      disconnect() { holder.cb = null; }
    });
    const list = makeList(2);
    const ctl = stackCards(list);
    const [first, removed] = [...list.children] as HTMLElement[];
    const added = document.createElement('li');
    list.removeChild(removed);
    list.appendChild(added);
    holder.cb?.();

    expect(added.style.top).toBe('40px');
    expect(removed.style.top).toBe('');
    expect(first.style.top).toBe('24px');
    ctl.destroy();
  });
});
