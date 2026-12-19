import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { OwnedPet, SpeciesEntry } from '../domain/types';
import { PetCard } from './PetCard';
import {
  PetList,
  VIRTUAL_OVERSCAN_ROWS,
  clampWindowRange,
  computeNextWindow,
  fallbackRowMetrics,
  fallbackRowStride,
  visibleRowRange,
} from './PetList';
import {
  resetMyPetsFiltersForTest,
  setMyPetsCardDetail,
  setMyPetsCardLabelMetric,
  setMyPetsShowEggGroups,
  setMyPetsSizeUnit,
} from './myPetsFilterStore';

const originalMatchMedia = window.matchMedia;
const originalAnimate = Element.prototype.animate;

afterEach(() => {
  window.matchMedia = originalMatchMedia;
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: originalAnimate,
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 让 useLandscape 读到指定横竖屏；jsdom 默认没有 matchMedia（= 竖屏）。 */
function stubLandscape(matches: boolean) {
  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}


const pets: OwnedPet[] = Array.from({ length: 21 }, (_, index): OwnedPet => ({
  gameId: index + 1,
  name: `精灵${index + 1}`,
  gender: '母',
  nature: '开朗',
  voiceDb: 100,
  medalBody: '大块头',
  isShiny: false,
  account: '账号甲',
}));

const props = {
  pets,
  speciesByGameId: new Map<number, SpeciesEntry>(),
  eggGroupNames: {},
};

const manyPets: OwnedPet[] = Array.from({ length: 500 }, (_, index): OwnedPet => ({
  gameId: index + 1,
  name: `精灵${index + 1}`,
  gender: '母',
  nature: '开朗',
  voiceDb: 100,
  medalBody: '大块头',
  isShiny: false,
  account: '账号甲',
}));

interface AnimateCall {
  el: Element;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
}

/** jsdom 没有 Web Animations：记录每张卡片动画的时长与帧；pending 时让动画保持挂起（用来观察幽灵）。 */
function stubElementAnimate(opts: { pending?: boolean } = {}): AnimateCall[] {
  const calls: AnimateCall[] = [];
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: function animate(
      this: Element,
      frames: Keyframe[],
      options?: KeyframeAnimationOptions,
    ) {
      calls.push({ el: this, frames, options: options ?? {} });
      return { cancel: () => {}, finished: opts.pending ? new Promise<void>(() => {}) : Promise.resolve() };
    },
  });
  return calls;
}

const originalRectForVirtual = Element.prototype.getBoundingClientRect;

function renderedIndices(list: Element): number[] {
  return Array.from(list.children).map((li) => Number((li as HTMLElement).dataset.petIndex));
}

function parseHeightPx(element: HTMLElement): number {
  const value = parseFloat(element.style.height);
  return Number.isFinite(value) ? value : 0;
}

/** jsdom 没有滚动布局：只给虚拟列表外层 div 提供随滚动变化的 top，等价真实浏览器里的相对位置。 */
function stubWindowScrollBody(): { top: number } {
  const state = { top: 0 };
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value: function getBoundingClientRect(this: Element) {
      if (this instanceof HTMLElement && this.dataset.testid === 'pet-list-viewport') {
        return {
          left: 0,
          top: -state.top,
          right: 400,
          bottom: -state.top + 1000,
          width: 400,
          height: 1000,
          x: 0,
          y: -state.top,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return originalRectForVirtual.call(this);
    },
  });
  return state;
}

describe('PetList（全部展示，不分页）', () => {
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage');

  beforeEach(() => {
    // 部分安卓 WebView（隐私模式 / 关存储）访问 window.localStorage 直接抛 SecurityError
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('SecurityError: storage is disabled');
      },
      configurable: true,
    });
    resetMyPetsFiltersForTest();
  });

  afterEach(() => {
    if (original) Object.defineProperty(window, 'localStorage', original);
    Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
      configurable: true,
      writable: true,
      value: originalRectForVirtual,
    });
    vi.unstubAllGlobals();
  });

  test('不访问 localStorage，卡片槽位一次性铺好，不再出现「继续加载」', () => {
    render(<PetList {...props} />);
    expect(screen.getByTestId('pet-count')).toHaveTextContent('共 21 只');
    expect(screen.getByTestId('pet-list-items').children).toHaveLength(21);
    expect(screen.getAllByRole('article')).toHaveLength(21);
    expect(screen.queryByText('上一页')).toBeNull();
    expect(screen.queryByText('下一页')).toBeNull();
    expect(screen.queryByText(/每页/)).toBeNull();
    expect(screen.queryByTestId('pet-list-more')).toBeNull();
  });

  test('收起筛选后可以排到六列以上（卡片宽度不变，只多排几张）', () => {
    render(<PetList {...props} columns={9} />);
    const list = screen.getByTestId('pet-list-items');
    expect(list).toHaveAttribute('data-columns', '9');
    expect(list.style.gridTemplateColumns).toBe('repeat(9, minmax(0, 1fr))');
    expect(screen.getAllByRole('article')).toHaveLength(21);
  });

  test('少于首屏阈值的精灵一次全部展示，不显示「继续加载」', () => {
    const few: OwnedPet[] = pets.slice(0, 10);
    render(<PetList {...props} pets={few} />);
    expect(screen.getAllByRole('article')).toHaveLength(10);
    expect(screen.queryByTestId('pet-list-more')).toBeNull();
  });

  test('AC-1/AC-总高守恒 500 只：只渲染窗口条目（全部真卡），上下占位补齐全量网格高度', () => {
    const metrics = fallbackRowMetrics(true); // 121 + 4 = 125
    const animateCalls = stubElementAnimate();
    render(<PetList {...props} pets={manyPets} />);

    const list = screen.getByTestId('pet-list-items');
    const totalRows = Math.ceil(manyPets.length / 4); // 125
    // 768 高：可见 ceil(768/125)=7 行 + overscan 4 行 = 11 行 × 4 列 = 44 张
    expect(list.children).toHaveLength(44);
    expect(list.children.length).toBeLessThan(120);
    expect(list.children.length).toBeLessThan(manyPets.length / 4);
    for (const li of Array.from(list.children)) {
      const el = li as HTMLElement;
      expect(el.dataset.loaded).toBe('true');
      expect(el.dataset.petIndex).toBeTruthy();
      expect(li.querySelector('article')).not.toBeNull();
    }
    expect(list.querySelectorAll('.pet-list-skeleton')).toHaveLength(0);
    expect(renderedIndices(list)[0]).toBe(0);
    expect(renderedIndices(list)[43]).toBe(43);
    expect(screen.queryByTestId('pet-list-more')).toBeNull();

    const top = parseHeightPx(screen.getByTestId('pet-list-spacer-top'));
    const bottom = parseHeightPx(screen.getByTestId('pet-list-spacer-bottom'));
    expect(top).toBe(0);
    expect(bottom).toBe((totalRows - 11) * metrics.stride);
    const windowRows = list.children.length / 4;
    const windowUlHeight = windowRows * metrics.height + (windowRows - 1) * metrics.gap;
    expect(top + windowUlHeight + bottom).toBe(
      totalRows * metrics.height + (totalRows - 1) * metrics.gap,
    );
    // 首屏窗口全部立即是真卡，不播入场 animate
    expect(animateCalls.filter((call) => call.el instanceof HTMLLIElement)).toHaveLength(0);
  });

  test('窗口滚动平移：滚到 4000px 只切到对应行、DOM 条目有界且旧行卸载；小幅滚动不平移、不触发 FLIP animate', () => {
    const metrics = fallbackRowMetrics(true);
    const animateCalls = stubElementAnimate();
    const scroll = stubWindowScrollBody();
    render(<PetList {...props} pets={manyPets} />);
    const list = screen.getByTestId('pet-list-items');
    const firstNode = list.children[0];
    const initialIndices = renderedIndices(list);
    expect(initialIndices).toHaveLength(44);

    // 小幅滚动：可见范围仍在窗口内 → 不平移窗口、DOM 节点保持
    scroll.top = 100;
    act(() => {
      fireEvent.scroll(window);
    });
    expect(renderedIndices(list)).toEqual(initialIndices);
    expect(list.children[0]).toBe(firstNode);

    // 滚到 4000px：可见行 floor(4000/125)=32，窗口平移到 28..43 行 → 绝对下标 112..171
    scroll.top = 4000;
    act(() => {
      fireEvent.scroll(window);
    });
    const indices = renderedIndices(list);
    expect(indices[0]).toBe(28 * 4);
    expect(indices[indices.length - 1]).toBe(43 * 4 - 1);
    expect(indices).toHaveLength((43 - 28) * 4);
    expect(indices.length).toBeLessThanOrEqual(120);
    expect(firstNode.isConnected).toBe(false);
    for (const li of Array.from(list.children)) {
      const el = li as HTMLElement;
      expect(el.dataset.loaded).toBe('true');
      expect(li.querySelector('article')).not.toBeNull();
    }
    const top = parseHeightPx(screen.getByTestId('pet-list-spacer-top'));
    const bottom = parseHeightPx(screen.getByTestId('pet-list-spacer-bottom'));
    expect(top).toBe(28 * metrics.stride);
    expect(bottom).toBe((125 - 43) * metrics.stride);
    const windowRows = indices.length / 4;
    expect(top + windowRows * metrics.height + (windowRows - 1) * metrics.gap + bottom).toBe(
      125 * metrics.height + 124 * metrics.gap,
    );
    // 纯滚动窗口平移不触发 FLIP / 入场 animate
    expect(animateCalls.filter((call) => call.el instanceof HTMLLIElement)).toHaveLength(0);
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
  });

  test('窗口容量：390 高横屏 5 列只渲染窗口行（可见 4 行 + overscan，共 40 张真卡），无骨架', () => {
    vi.stubGlobal('innerHeight', 390);
    stubLandscape(true);
    render(<PetList {...props} pets={manyPets} columns={5} />);
    const list = screen.getByTestId('pet-list-items');
    const metrics = fallbackRowMetrics(false); // 104 + 6 = 110
    const totalRows = Math.ceil(manyPets.length / 5); // 100
    const visibleRows = Math.ceil(390 / metrics.stride); // 4
    const expectedRows = visibleRows + VIRTUAL_OVERSCAN_ROWS; // 8
    expect(expectedRows).toBe(8);
    expect(list.children).toHaveLength(expectedRows * 5);
    expect(list.children.length).toBeGreaterThanOrEqual(20);
    expect(list.querySelectorAll('.pet-list-skeleton')).toHaveLength(0);
    expect(screen.getAllByRole('article')).toHaveLength(expectedRows * 5);
    for (const li of Array.from(list.children)) {
      expect((li as HTMLElement).dataset.loaded).toBe('true');
    }
    const top = parseHeightPx(screen.getByTestId('pet-list-spacer-top'));
    const bottom = parseHeightPx(screen.getByTestId('pet-list-spacer-bottom'));
    expect(top).toBe(0);
    expect(bottom).toBe((totalRows - expectedRows) * metrics.stride);
    const windowUlHeight =
      expectedRows * metrics.height + (expectedRows - 1) * metrics.gap;
    expect(top + windowUlHeight + bottom).toBe(
      totalRows * metrics.height + (totalRows - 1) * metrics.gap,
    );
  });

  test('AC-R1 2010 只：只渲染窗口内 44 张真卡（远小于 2010），上下占位守恒总高，无骨架', () => {
    const metrics = fallbackRowMetrics(true);
    const huge = Array.from({ length: 2010 }, (_, index) => ({
      ...manyPets[index % manyPets.length],
      gameId: index + 1,
      name: `精灵${index + 1}`,
      captureId: `cap-${index}`,
    }));
    render(<PetList {...props} pets={huge} />);
    const list = screen.getByTestId('pet-list-items');
    const totalRows = Math.ceil(2010 / 4); // 503
    expect(list.children).toHaveLength(11 * 4);
    expect(list.children.length).toBeLessThan(2010 / 10);
    expect(list.querySelectorAll('article')).toHaveLength(11 * 4);
    expect(list.querySelectorAll('.pet-list-skeleton')).toHaveLength(0);
    const top = parseHeightPx(screen.getByTestId('pet-list-spacer-top'));
    const bottom = parseHeightPx(screen.getByTestId('pet-list-spacer-bottom'));
    expect(top).toBe(0);
    expect(bottom).toBe((totalRows - 11) * metrics.stride);
    const windowRows = 11;
    expect(top + windowRows * metrics.height + (windowRows - 1) * metrics.gap + bottom).toBe(
      totalRows * metrics.height + (totalRows - 1) * metrics.gap,
    );
  }, 15000);

  test('筛选后 totalRows 变少：窗口自动 clamp 到合法范围，不越界、全部真卡', () => {
    const scroll = stubWindowScrollBody();
    const { rerender } = render(<PetList {...props} pets={manyPets} />);
    const list = screen.getByTestId('pet-list-items');
    scroll.top = 4000;
    act(() => {
      fireEvent.scroll(window);
    });
    expect(renderedIndices(list)[0]).toBe(112);

    rerender(<PetList {...props} pets={manyPets.slice(0, 12)} />);
    const indices = renderedIndices(list);
    expect(indices).toEqual(Array.from({ length: 12 }, (_, index) => index));
    expect(list.children).toHaveLength(12);
    expect(parseHeightPx(screen.getByTestId('pet-list-spacer-top'))).toBe(0);
    expect(parseHeightPx(screen.getByTestId('pet-list-spacer-bottom'))).toBe(0);
    for (const li of Array.from(list.children)) {
      expect((li as HTMLElement).dataset.loaded).toBe('true');
      expect(li.querySelector('article')).not.toBeNull();
    }
  });

  test('AC-2/AC-3 切号整批替换：ul 内全部条目同步为真卡（40 只全量在窗口内）、不播 FLIP、无 ghost、无 animate', () => {
    const animateCalls = stubElementAnimate();
    const accountA: OwnedPet[] = Array.from({ length: 40 }, (_, index) => ({
      ...manyPets[index],
      account: '账号甲',
      captureId: `a-${index}`,
    }));
    const accountB: OwnedPet[] = Array.from({ length: 40 }, (_, index) => ({
      ...manyPets[index],
      account: '账号乙',
      captureId: `b-${index}`,
      name: `乙卡${index + 1}`,
    }));
    const { rerender } = render(<PetList {...props} pets={accountA} />);
    const list = screen.getByTestId('pet-list-items');
    animateCalls.length = 0;
    rerender(<PetList {...props} pets={accountB} />);

    expect(list.children).toHaveLength(40);
    expect(screen.getAllByRole('article')).toHaveLength(40);
    for (const li of Array.from(list.children)) {
      expect((li as HTMLElement).dataset.loaded).toBe('true');
      expect(li.querySelector('article')).not.toBeNull();
    }
    expect(list.textContent).toContain('乙卡1');
    expect(list.textContent).not.toContain('精灵1');
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(animateCalls).toHaveLength(0);
  });

  test('AC-2/AC-3 从全部账号筛到单个账号（有共享 key）也按切号跳过 FLIP，窗口条目同步真卡', () => {
    const animateCalls = stubElementAnimate();
    const accountA: OwnedPet[] = Array.from({ length: 30 }, (_, index) => ({
      ...manyPets[index],
      account: '账号甲',
      captureId: `a-${index}`,
    }));
    const accountB: OwnedPet[] = Array.from({ length: 30 }, (_, index) => ({
      ...manyPets[index],
      account: '账号乙',
      captureId: `b-${index}`,
    }));
    const mixed = [...accountA, ...accountB];
    const { rerender } = render(<PetList {...props} pets={mixed} />);
    const list = screen.getByTestId('pet-list-items');
    animateCalls.length = 0;
    rerender(<PetList {...props} pets={accountB} />);
    expect(list.children).toHaveLength(30);
    expect(screen.getAllByRole('article')).toHaveLength(30);
    for (const li of Array.from(list.children)) {
      expect((li as HTMLElement).dataset.loaded).toBe('true');
      expect(li.querySelector('article')).not.toBeNull();
    }
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(animateCalls).toHaveLength(0);
  });

  test('横屏内部滚动容器：监听真正滚动者平移窗口；深滚到 1600 后切号留在当前位置，新账号对应条目直接真卡', () => {
    stubLandscape(true);
    const animateCalls = stubElementAnimate();
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    let scrollTopValue = 0;
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTopValue,
      set: (value: number) => {
        scrollTopValue = value;
      },
    });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 390 });
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 100000 });
    document.body.appendChild(scroller);
    Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
      configurable: true,
      writable: true,
      value: function getBoundingClientRect(this: Element) {
        if (this === scroller) {
          return {
            left: 0, top: 0, right: 390, bottom: 390, width: 390, height: 390, x: 0, y: 0, toJSON: () => ({}),
          } as DOMRect;
        }
        if (this instanceof HTMLElement && this.dataset.testid === 'pet-list-viewport') {
          return {
            left: 0, top: -scrollTopValue, right: 400, bottom: -scrollTopValue + 30000, width: 400, height: 30000, x: 0, y: -scrollTopValue, toJSON: () => ({}),
          } as DOMRect;
        }
        return originalRectForVirtual.call(this);
      },
    });

    const accountA: OwnedPet[] = Array.from({ length: 200 }, (_, index) => ({
      ...manyPets[index],
      account: '账号甲',
      captureId: `a-${index}`,
    }));
    const accountB: OwnedPet[] = Array.from({ length: 200 }, (_, index) => ({
      ...manyPets[index],
      account: '账号乙',
      captureId: `b-${index}`,
      name: `乙卡${index + 1}`,
    }));
    const { rerender, unmount } = render(
      <PetList {...props} pets={accountA} columns={5} />,
      { container: scroller },
    );
    const list = screen.getByTestId('pet-list-items');
    // 初始：可见 ceil(390/110)=4 行 + overscan 4 行 = 8 行 × 5 列 = 40 张
    expect(list.children).toHaveLength(40);
    expect(renderedIndices(list)[0]).toBe(0);

    scrollTopValue = 1600;
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
    });
    // 可见行 floor(1600/110)=14；窗口 10..23 行 → 绝对下标 50..114，13 行 × 5 = 65 张
    const afterScrollIndices = renderedIndices(list);
    expect(afterScrollIndices[0]).toBe(50);
    expect(afterScrollIndices).toHaveLength(65);
    expect(afterScrollIndices.length).toBeLessThanOrEqual(120);
    expect(afterScrollIndices[afterScrollIndices.length - 1]).toBe(114);
    animateCalls.length = 0;

    rerender(<PetList {...props} pets={accountB} columns={5} />);
    const afterSwitchIndices = renderedIndices(list);
    // 切号后窗口仍按当前 scrollTop 定位，不回到顶部、不是骨架
    expect(afterSwitchIndices).toEqual(afterScrollIndices);
    expect(afterSwitchIndices[0]).toBe(50);
    for (const li of Array.from(list.children)) {
      expect((li as HTMLElement).dataset.loaded).toBe('true');
      expect(li.querySelector('article')).not.toBeNull();
    }
    expect(list.textContent).toContain('乙卡51');
    expect(list.textContent).not.toContain('精灵');
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(animateCalls.filter((call) => call.el instanceof HTMLLIElement)).toHaveLength(0);
    unmount();
    scroller.remove();
  });

  test('横屏内部滚动者后出现：小列表（不可滚）挂载 → 变长后可滚，document 捕获仍驱动窗口平移', () => {
    stubLandscape(true);
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 390 });
    let scrollHeightValue = 390;
    Object.defineProperty(scroller, 'scrollHeight', {
      configurable: true,
      get: () => scrollHeightValue,
    });
    let scrollTopValue = 0;
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTopValue,
      set: (value: number) => {
        scrollTopValue = value;
      },
    });
    document.body.appendChild(scroller);
    Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
      configurable: true,
      writable: true,
      value: function getBoundingClientRect(this: Element) {
        if (this === scroller) {
          return {
            left: 0, top: 0, right: 390, bottom: 390, width: 390, height: 390, x: 0, y: 0, toJSON: () => ({}),
          } as DOMRect;
        }
        if (this instanceof HTMLElement && this.dataset.testid === 'pet-list-viewport') {
          return {
            left: 0, top: -scrollTopValue, right: 400, bottom: -scrollTopValue + 100000, width: 400, height: 100000, x: 0, y: -scrollTopValue, toJSON: () => ({}),
          } as DOMRect;
        }
        return originalRectForVirtual.call(this);
      },
    });

    const small = manyPets.slice(0, 4);
    const { rerender, unmount } = render(
      <PetList {...props} pets={small} columns={5} />,
      { container: scroller },
    );
    const list = screen.getByTestId('pet-list-items');
    // 小列表 4 只（1 行）：scroller.scrollHeight == clientHeight → 初始 findScrollContainer 返回 null
    expect(list.children).toHaveLength(4);
    expect(renderedIndices(list)).toEqual([0, 1, 2, 3]);

    // 清掉筛选恢复 500 只：rerender 当刻 scrollHeight 仍等于 clientHeight（模拟布局未变可滚）
    rerender(<PetList {...props} pets={manyPets} columns={5} />);
    expect(list.children.length).toBeGreaterThan(0);
    expect(list.children.length).toBeLessThan(120);
    expect(renderedIndices(list)[0]).toBe(0);

    // 布局变长，.collection-main 变可滚；派发不冒泡的 scroll（只走 document 捕获）
    scrollHeightValue = 100000;
    scrollTopValue = 1600;
    act(() => {
      scroller.dispatchEvent(new Event('scroll', { bubbles: false }));
    });
    const indices = renderedIndices(list);
    // 可见行 floor(1600/110)=14 → 窗口 10..23 行 → 绝对下标 50..114，共 65 张
    expect(indices[0]).toBe(50);
    expect(indices).toHaveLength(65);
    expect(indices.length).toBeLessThanOrEqual(120);
    expect(indices[indices.length - 1]).toBe(114);
    for (const li of Array.from(list.children)) {
      expect((li as HTMLElement).dataset.loaded).toBe('true');
      expect(li.querySelector('article')).not.toBeNull();
    }
    unmount();
    scroller.remove();
  });

  test('竖屏四列用竖屏卡（2026-11-27 原型），网格间距 4px', () => {
    stubLandscape(false);
    const { container } = render(<PetList {...props} />);
    expect(container.querySelectorAll('.pet-card-portrait')).toHaveLength(21);
    expect(container.querySelector('.pet-card-inventory')).toBeNull();
    const list = screen.getByTestId('pet-list-items');
    expect(list).toHaveAttribute('data-card-mode', 'portrait');
    expect(list.className).toContain('gap-1');
  });

  test('横屏保持原来的精灵背包标准卡', () => {
    stubLandscape(true);
    const { container } = render(<PetList {...props} />);
    expect(container.querySelector('.pet-card-portrait')).toBeNull();
    expect(container.querySelectorAll('.pet-card-inventory')).toHaveLength(21);
    expect(screen.getByTestId('pet-list-items')).toHaveAttribute('data-card-mode', 'standard');
  });

  test('竖屏三列（手动放大档）不切竖屏卡', () => {
    stubLandscape(false);
    const { container } = render(<PetList {...props} columns={3} />);
    expect(container.querySelector('.pet-card-portrait')).toBeNull();
    expect(container.querySelectorAll('.pet-card-inventory')).toHaveLength(21);
  });

  test('竖屏卡默认显示身高，切到体重显示「重…」', () => {
    stubLandscape(false);
    const { rerender } = render(<PetList {...props} />);
    expect(screen.getAllByTestId('pet-card-sizes')[0]).toHaveTextContent(/^高/);
    setMyPetsCardDetail('weight');
    rerender(<PetList {...props} />);
    expect(screen.getAllByTestId('pet-card-sizes')[0]).toHaveTextContent(/^重/);
  });

  test('竖屏卡蛋组默认隐藏，打开开关后显示', () => {
    stubLandscape(false);
    const withEggs = {
      ...props,
      speciesByGameId: new Map<number, SpeciesEntry>([
        [1, { gameId: 1, eggGroups: [6, 9] } as unknown as SpeciesEntry],
      ]),
      eggGroupNames: { 6: '动物组', 9: '植物组' },
    };
    const { container, rerender } = render(<PetList {...withEggs} />);
    expect(container.querySelector('.pc-egg')).toBeNull();
    setMyPetsShowEggGroups(true);
    rerender(<PetList {...withEggs} />);
    expect(container.querySelector('.pc-egg')).not.toBeNull();
  });

  test('竖屏卡身高有数据时显示百分比', () => {
    stubLandscape(false);
    setMyPetsCardDetail('height');
    render(<PetList {...props} pets={[{ ...pets[0], heightPercent: 97.2 }]} />);
    expect(screen.getByTestId('pet-card-sizes')).toHaveTextContent('高97.2%');
  });
});

/**
 * 2026-12-14 用户口径：横屏收集页（?tab=myPets）首行「编号 / 蛋组」滑块换成「身高 | 体重」，
 * 横屏卡左列显示所选成长数据，详情行只留另一项；竖屏卡完全不变。
 * 验收用例：docs/验收/收集页横屏卡标签身高体重-验收用例-2026-12-14.md
 */
describe('横屏卡标签改成身高 / 体重（AC-2/AC-3/AC-4/AC-5/AC-6/R-1/R-2/R-4）', () => {
  beforeEach(() => {
    // 每个用例从默认态开始（默认身高 / 百分比），避免上一例写入的体重串到下一例
    resetMyPetsFiltersForTest();
  });

  const withSizes = {
    ...props,
    speciesByGameId: new Map<number, SpeciesEntry>([
      [
        1,
        {
          gameId: 1,
          number: '002',
          eggGroups: [6, 9],
          heightSize: { min: 0.38, max: 0.65 },
          bodySize: { small: 9.12, big: 14.88 },
        } as unknown as SpeciesEntry,
      ],
    ]),
    eggGroupNames: { 6: '动物组', 9: '植物组' },
    pets: [{ ...pets[0], heightPercent: 100, weightPercent: 0 }],
  };

  test('横屏卡不再把身高搬到左列，详情行同时显示身高与体重', () => {
    stubLandscape(true);
    render(<PetList {...withSizes} />);
    expect(screen.queryByTestId('pet-card-label-metric')).toBeNull();
    const sizes = screen.getByTestId('pet-card-sizes');
    expect(sizes).toHaveTextContent('高');
    expect(sizes).toHaveTextContent('重');
  });

  test('横屏详情行同时显示身高和体重', () => {
    stubLandscape(true);
    render(<PetList {...withSizes} />);
    const sizes = screen.getByTestId('pet-card-sizes');
    expect(sizes).toHaveTextContent('高');
    expect(sizes).toHaveTextContent('重');
  });

  test('横屏旧的身高/体重偏好不再把另一项藏起来', () => {
    stubLandscape(true);
    setMyPetsCardLabelMetric('weight');
    render(<PetList {...withSizes} />);
    expect(screen.queryByTestId('pet-card-label-metric')).toBeNull();
    const sizes = screen.getByTestId('pet-card-sizes');
    expect(sizes).toHaveTextContent('高');
    expect(sizes).toHaveTextContent('重');
  });

  test('百分比/数值开关作用于身高体重详情行，单位一致', () => {
    stubLandscape(true);
    setMyPetsSizeUnit('value');
    render(<PetList {...withSizes} />);
    expect(screen.getByTestId('pet-card-sizes')).toHaveTextContent('高0.65m');
    expect(screen.getByTestId('pet-card-sizes')).toHaveTextContent('重');
    setMyPetsSizeUnit('percent');
  });

  test('AC-8 竖屏卡完全不变：不传身高/体重标签，仍按详情开关显示一项', () => {
    stubLandscape(false);
    setMyPetsCardLabelMetric('weight');
    const { container } = render(<PetList {...withSizes} />);
    expect(container.querySelector('.pet-card-portrait')).not.toBeNull();
    expect(screen.queryByTestId('pet-card-label-metric')).toBeNull();
    expect(screen.getByTestId('pet-card-sizes')).toHaveTextContent(/^高/);
  });

  test('横屏详情行始终同时显示身高和体重', () => {
    stubLandscape(true);
    setMyPetsShowEggGroups(true);
    render(<PetList {...withSizes} />);
    const sizes = screen.getByTestId('pet-card-sizes');
    expect(sizes).toHaveTextContent('高');
    expect(sizes).toHaveTextContent('重');
  });

  test('横屏卡左列恢复编号/蛋组口径，不再显示独立的成长数据标签', () => {
    stubLandscape(true);
    render(<PetList {...withSizes} />);
    expect(screen.queryByTestId('pet-card-label-metric')).toBeNull();
  });

  test('横屏详情行两段数据不同：身高与体重都在', () => {
    stubLandscape(true);
    render(<PetList {...withSizes} />);
    const sizes = screen.getByTestId('pet-card-sizes').textContent ?? '';
    expect(sizes).toContain('高');
    expect(sizes).toContain('重');
    expect(sizes).toContain('·');
  });

  test('不传 labelMetric 时保持旧的编号写法（老调用路径不变）', () => {
    render(
      <PetCard
        pet={withSizes.pets[0]}
        species={withSizes.speciesByGameId.get(1)}
        eggGroupNames={{}}
      />,
    );
    expect(screen.getByTestId('pet-card-header')).toHaveTextContent('No.002');
    expect(screen.queryByTestId('pet-card-label-metric')).toBeNull();
  });
});

describe('PetList 虚拟滚动纯函数', () => {
  test('fallbackRowStride / fallbackRowMetrics：jsdom 回退竖屏 125、横屏 110，行高 + 间距', () => {
    expect(fallbackRowStride(true)).toBe(125);
    expect(fallbackRowStride(false)).toBe(110);
    expect(fallbackRowMetrics(true)).toEqual({ height: 121, gap: 4, stride: 125 });
    expect(fallbackRowMetrics(false)).toEqual({ height: 104, gap: 6, stride: 110 });
  });

  test('visibleRowRange / clampWindowRange：可见行范围与合法窗口 clamp', () => {
    expect(visibleRowRange(0, 768, 125, 125)).toEqual({ start: 0, end: 7 });
    expect(visibleRowRange(4000, 768, 125, 125)).toEqual({ start: 32, end: 39 });
    expect(visibleRowRange(999999, 768, 125, 125)).toEqual({ start: 124, end: 125 });
    expect(visibleRowRange(0, 390, 110, 100)).toEqual({ start: 0, end: 4 });
    expect(visibleRowRange(0, 768, 125, 0)).toEqual({ start: 0, end: 0 });

    expect(clampWindowRange({ startRow: 200, endRow: 300 }, 125)).toEqual({
      startRow: 124,
      endRow: 125,
    });
    expect(clampWindowRange({ startRow: -5, endRow: 0 }, 10)).toEqual({
      startRow: 0,
      endRow: 1,
    });
    expect(clampWindowRange({ startRow: 1, endRow: 2 }, 0)).toEqual({
      startRow: 0,
      endRow: 0,
    });
  });

  test('computeNextWindow：可见范围在窗口内且离边缘够远不更新；接近边缘才按可见范围 ±overscan 平移；force 按当前可见范围重算', () => {
    const current = { startRow: 10, endRow: 30 };
    // 可见 14..20 离上边 4 行、下边 10 行：保持同一引用（不 setState）
    expect(computeNextWindow(current, { start: 14, end: 20 }, 100)).toBe(current);
    // 可见 10..20 已贴到窗口上边（无余量）：按 overscan 4 平移到 6..24
    expect(computeNextWindow(current, { start: 10, end: 20 }, 100)).toEqual({
      startRow: 6,
      endRow: 24,
    });
    // 可见 20..30 已贴到下边：平移到 16..34
    expect(computeNextWindow(current, { start: 20, end: 30 }, 100)).toEqual({
      startRow: 16,
      endRow: 34,
    });
    // force：按当前可见范围重新居中
    expect(computeNextWindow(current, { start: 14, end: 20 }, 100, { force: true })).toEqual({
      startRow: 10,
      endRow: 24,
    });
    // totalRows 变少后 clamp 到合法范围
    expect(computeNextWindow(current, { start: 30, end: 40 }, 5, { force: true })).toEqual({
      startRow: 0,
      endRow: 5,
    });
    expect(computeNextWindow(current, { start: 0, end: 1 }, 0)).toEqual({
      startRow: 0,
      endRow: 0,
    });
  });
});

/**
 * 滑动重排（FLIP）：筛选后活下来的卡从旧位置滑到新位置、被筛掉的原地淡出、新出现的淡入；
 * 减少动态 / animate 不可用时直接显示最终结果，内容始终可见。
 */
describe('PetList 滑动重排（FLIP）', () => {
  const originalRect = Element.prototype.getBoundingClientRect;

  beforeEach(() => {
    resetMyPetsFiltersForTest();
    window.matchMedia = ((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? false : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });

  afterEach(() => {
    Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
      configurable: true,
      writable: true,
      value: originalRect,
    });
  });

  /** 按 data-pet-index 从可变网格布局里取屏幕位置；筛选后 DOM 重排，索引随之变化。 */
  function stubGridRects(layout: Array<{ left: number; top: number }>) {
    Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
      configurable: true,
      writable: true,
      value: function getBoundingClientRect(this: Element) {
        if (this instanceof HTMLLIElement) {
          const index = Number((this as HTMLElement).dataset.petIndex);
          const pos = Number.isFinite(index) ? layout[index] : undefined;
          if (pos) {
            return {
              left: pos.left,
              top: pos.top,
              right: pos.left + 100,
              bottom: pos.top + 104,
              width: 100,
              height: 104,
              x: pos.left,
              y: pos.top,
              toJSON: () => ({}),
            } as DOMRect;
          }
        }
        return originalRect.call(this);
      },
    });
  }

  test('筛掉两只后剩下的那张：从旧位置滑到新位置，被筛掉的原地淡出（待播完再移除）', () => {
    const calls = stubElementAnimate({ pending: true });
    const three = [pets[0], pets[1], pets[2]];
    const layout = [
      { left: 0, top: 0 },
      { left: 110, top: 0 },
      { left: 220, top: 0 },
    ];
    stubGridRects(layout);
    const { rerender } = render(<PetList {...props} pets={three} />);
    calls.length = 0; // 首帧不播 FLIP

    // 只留精灵2：新布局里它补到第一格 (0,0)
    layout.splice(0, layout.length, { left: 0, top: 0 });
    rerender(<PetList {...props} pets={[pets[1]]} />);

    const list = screen.getByTestId('pet-list-items');
    const cardLi = list.querySelector('li[data-pet-index="0"]') as HTMLElement;
    const flips = calls.filter((call) => call.options.easing === 'cubic-bezier(0.2, 0.7, 0.3, 1)');
    const move = flips.find(
      (call) => call.el === cardLi && call.frames.some((frame) => 'translate' in frame),
    );
    expect(move).toBeDefined();
    expect(move!.frames).toEqual([
      { translate: '110px 0px' },
      { translate: '0px 0px' },
    ]);
    expect(move!.options.duration).toBe(100);
    expect(move!.options.composite).toBe('add');

    const ghosts = list.querySelectorAll('[data-flip-ghost]');
    expect(ghosts).toHaveLength(2);
    for (const ghost of ghosts) {
      expect(ghost.getAttribute('aria-hidden')).toBe('true');
    }
    // 留在 DOM 里的真实卡片只有新结果那一张
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });

  test('减少动态：直接显示筛选后的最终列表，不播 FLIP、也不留淡出幽灵', () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? true : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    const calls = stubElementAnimate({ pending: true });
    const three = [pets[0], pets[1], pets[2]];
    const layout = [
      { left: 0, top: 0 },
      { left: 110, top: 0 },
      { left: 220, top: 0 },
    ];
    stubGridRects(layout);
    const { rerender } = render(<PetList {...props} pets={three} />);
    calls.length = 0;

    layout.splice(0, layout.length, { left: 0, top: 0 });
    rerender(<PetList {...props} pets={[pets[1]]} />);

    const list = screen.getByTestId('pet-list-items');
    expect(calls.filter((call) => call.options.easing === 'cubic-bezier(0.2, 0.7, 0.3, 1)')).toHaveLength(0);
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(list.children).toHaveLength(1);
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(list.textContent).toContain('精灵2');
  });

  test('animate 抛错：筛选结果照常显示，不留临时幽灵、不把卡片藏起来', () => {
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: () => {
        throw new Error('animate unavailable');
      },
    });
    const three = [pets[0], pets[1], pets[2]];
    const layout = [
      { left: 0, top: 0 },
      { left: 110, top: 0 },
      { left: 220, top: 0 },
    ];
    stubGridRects(layout);
    const { rerender } = render(<PetList {...props} pets={three} />);

    layout.splice(0, layout.length, { left: 0, top: 0 });
    expect(() => rerender(<PetList {...props} pets={[pets[1]]} />)).not.toThrow();

    const list = screen.getByTestId('pet-list-items');
    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(list.children).toHaveLength(1);
    expect(screen.getByRole('article')).toBeVisible();
    expect(list.textContent).toContain('精灵2');
  });

  test('AC-3 连续切号：上一轮筛选 FLIP 还在播时整批替换，不残留 ghost / 临时样式', () => {
    const calls = stubElementAnimate({ pending: true });
    const three = [pets[0], pets[1], pets[2]];
    const layout = [
      { left: 0, top: 0 },
      { left: 110, top: 0 },
      { left: 220, top: 0 },
    ];
    stubGridRects(layout);
    const { rerender } = render(<PetList {...props} pets={three} />);
    calls.length = 0;

    // 筛选：只剩精灵2，旧的两张成为 ghost 淡出（动画挂起）
    layout.splice(0, layout.length, { left: 0, top: 0 });
    rerender(<PetList {...props} pets={[pets[1]]} />);
    const list = screen.getByTestId('pet-list-items');
    expect(list.querySelectorAll('[data-flip-ghost]')).toHaveLength(2);

    // 不等播完就切到另一个账号（整批替换）
    const otherAccount = three.map((pet, index) => ({
      ...pet,
      account: '账号乙',
      captureId: `b-${index}`,
    }));
    calls.length = 0;
    layout.splice(0, layout.length, { left: 0, top: 0 }, { left: 110, top: 0 }, { left: 220, top: 0 });
    rerender(<PetList {...props} pets={otherAccount} />);

    expect(list.querySelector('[data-flip-ghost]')).toBeNull();
    expect(list.children).toHaveLength(3);
    expect(list.querySelectorAll('article')).toHaveLength(3);
    expect(calls).toHaveLength(0);
    for (const child of Array.from(list.children)) {
      expect((child as HTMLElement).dataset.loaded).toBe('true');
    }
  });
});
