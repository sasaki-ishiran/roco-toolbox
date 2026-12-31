import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stackCards } from './stackCards';
import { applyMotion, applyMotionComponents, getMotionComponents } from '../theme/themeStore';

const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;
let clock = 0;
const controllers: ReturnType<typeof stackCards>[] = [];

function settle() {
  for (let i = 0; i < 125; i++) {
    const callbacks = [...frames.values()];
    frames.clear();
    clock += 16;
    callbacks.forEach(callback => callback(clock));
  }
}

function mount(count: number, columns = 1) {
  const root = document.body.appendChild(document.createElement('div'));
  root.style.cssText = 'overflow-y:auto;position:relative;height:480px';
  const list = root.appendChild(document.createElement('ul'));
  const cards: HTMLElement[] = [];
  const width = columns * 328;
  const height = () => Math.max(0, Math.ceil(cards.length / columns) * 108 - 8);
  root.getBoundingClientRect = () => new DOMRect(0, 60, width, 480);
  list.getBoundingClientRect = () => new DOMRect(0, 60 - root.scrollTop, width, height());
  Object.defineProperties(root, {
    clientHeight: { value: 480 }, offsetHeight: { value: 480 }, clientWidth: { value: width },
    scrollHeight: { get: () => Math.max(height(), 480) },
  });
  Object.defineProperties(list, {
    offsetHeight: { get: height }, offsetWidth: { value: width }, offsetParent: { value: root },
  });
  function add(n: number) {
    for (let i = 0; i < n; i++) {
      const card = document.createElement('li');
      const left = (cards.length % columns) * 328;
      const top = Math.floor(cards.length / columns) * 108;
      card.getBoundingClientRect = () => new DOMRect(left, 60 + top - root.scrollTop, 320, 100);
      Object.defineProperties(card, {
        offsetTop: { value: top }, offsetLeft: { value: left }, offsetParent: { value: root },
        offsetHeight: { value: 100 }, offsetWidth: { value: 320 },
      });
      cards.push(list.appendChild(card));
    }
  }
  add(count);
  const ctl = stackCards(list, { root });
  controllers.push(ctl);
  function scroll(y: number) {
    root.scrollTop = Math.min(y, root.scrollHeight - root.clientHeight);
    root.dispatchEvent(new Event('scroll'));
    settle();
  }
  settle();
  return { list, cards, ctl, add, scroll };
}

function expectRest(card: HTMLElement) {
  expect(card.style.transform).toBe('');
  expect(card.style.opacity).toBe('');
  expect(card.style.top).toBe('');
  expect(card.style.zIndex).toBe('');
  expect(card.style.willChange).toBe('');
}

function shifted(cards: HTMLElement[]) {
  return cards.filter(card => card.style.transform && card.style.transform !== 'none');
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  applyMotion('full');
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
});

afterEach(() => {
  controllers.splice(0).forEach(ctl => ctl.destroy());
  frames.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  applyMotion('full');
});

describe('stackCards 视口底部持续堆叠', () => {
  it.each([0, 1, 2, 4])('%i 张卡完全可见时保持平铺', count => {
    const { cards } = mount(count);
    cards.forEach(expectRest);
    expect(frames.size).toBe(0);
  });

  it.each(['full', 'soft'] as const)('%s 静止时上方正常、底部持续叠放；上滑展开、回滑重叠、到底平铺', motion => {
    applyMotion(motion);
    const { cards, scroll } = mount(14);
    cards.slice(0, 2).forEach(expectRest);
    const initial = shifted(cards);
    expect(initial.length).toBeGreaterThan(0);
    expect(initial[0].offsetTop).toBeGreaterThanOrEqual(324);
    expect(initial[0].offsetTop).toBeLessThanOrEqual(540);
    settle();
    expect(shifted(cards)).toEqual(initial);
    expect(frames.size).toBe(0);
    scroll(540);
    expectRest(initial[0]);
    expect(shifted(cards).length).toBeGreaterThan(0);
    expect(shifted(cards)[0].offsetTop).toBeGreaterThan(initial[0].offsetTop);
    scroll(Infinity);
    cards.forEach(expectRest);
    scroll(0);
    expect(shifted(cards)).toEqual(initial);
  });

  it('双列各自在底部堆叠，等高同排卡片保持一致', () => {
    const { list, cards, scroll } = mount(28, 2);
    expect([...list.children]).toEqual(cards);
    for (const y of [0, 270, 540]) {
      scroll(y);
      const left = shifted(cards.filter((_, i) => !(i % 2)));
      const right = shifted(cards.filter((_, i) => i % 2));
      expect(left.length).toBeGreaterThan(0);
      expect(left.map(card => card.offsetTop)).toEqual(right.map(card => card.offsetTop));
      expect(left.map(card => card.style.transform)).toEqual(right.map(card => card.style.transform));
    }
    scroll(Infinity);
    cards.forEach(expectRest);
  });

  it('底部追加后重新叠放，说明与哨兵不参与，销毁时还原', async () => {
    const { list, cards, ctl, add, scroll } = mount(4);
    const description = document.createElement('p');
    list.prepend(description);
    add(8);
    const sentinel = list.appendChild(document.createElement('div'));
    await Promise.resolve();
    settle();
    expectRest(cards[0]);
    expectRest(description);
    expectRest(sentinel);
    expect(shifted(cards).length).toBeGreaterThan(0);
    ctl.destroy();
    scroll(324);
    cards.forEach(expectRest);
    expect(frames.size).toBe(0);
  });

  it('系统减少动态效果时，长列表在滚动前后都保持平铺', () => {
    vi.stubGlobal('matchMedia', (media: string) => ({
      media, matches: media.includes('prefers-reduced-motion'),
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    const { cards, scroll } = mount(14);
    cards.forEach(expectRest);
    scroll(324);
    cards.forEach(expectRest);
    expect(frames.size).toBe(0);
  });

  it('运行中关闭动效立即还原，滚动保持平铺', () => {
    const { cards, scroll } = mount(14);
    expect(shifted(cards).length).toBeGreaterThan(0);
    applyMotion('off');
    cards.forEach(expectRest);
    scroll(432);
    cards.forEach(expectRest);
  });

  it('自定义档单独关闭堆叠时保持普通列表', () => {
    applyMotion('custom');
    const preferences = getMotionComponents();
    try {
      applyMotionComponents({ ...preferences, stack: false });
      const { cards, scroll } = mount(14);
      scroll(324);
      cards.forEach(expectRest);
      expect(frames.size).toBe(0);
    } finally {
      applyMotionComponents(preferences);
    }
  });
});
