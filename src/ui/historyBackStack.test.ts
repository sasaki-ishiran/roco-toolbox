import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AccountSnapshot } from '../domain/parseBackup';
import type { OwnedPet } from '../domain/types';
import {
  BACK_STACK_STATE_KEY,
  getBackStackDepth,
  getBackStackIds,
  pushBackStackEntry,
  readHistoryBackDepth,
  resetBackStack,
  useBackStackEntry,
} from './historyBackStack';
import { ModalSurface } from './primitives/ModalSurface';
import { RareCalendarOverlay } from './rareCalendar/RareCalendarOverlay';
import { resetManualEntriesCache } from './rareCalendar/rareManualStore';

/**
 * 模拟浏览器 history 栈（同步 back/go）：
 * pushState 压栈，back/go 退栈并派发 popstate，精确复现系统返回与页面内主动关闭。
 */
function mockSyncHistory() {
  const stack: unknown[] = [window.history.state];
  const push = vi.spyOn(window.history, 'pushState').mockImplementation((state: unknown) => {
    stack.push(state);
    window.history.replaceState(state, '');
  });
  const stepBack = (steps: number) => {
    for (let i = 0; i < steps && stack.length > 1; i += 1) {
      stack.pop();
    }
    const previous = stack[stack.length - 1] ?? null;
    window.history.replaceState(previous, '');
    window.dispatchEvent(new PopStateEvent('popstate', { state: previous }));
  };
  const back = vi.spyOn(window.history, 'back').mockImplementation(() => {
    stepBack(1);
  });
  const go = vi.spyOn(window.history, 'go').mockImplementation((delta?: number) => {
    if (typeof delta === 'number' && delta < 0) {
      stepBack(-delta);
    }
  });
  const triggerUserBack = () => {
    act(() => {
      stepBack(1);
    });
  };
  return { stack, push, back, go, triggerUserBack };
}

function makePet(over: Partial<OwnedPet>): OwnedPet {
  return {
    gameId: 3083,
    name: '蓝珠天鹅',
    captureId: 'c-1',
    gender: '母',
    nature: '固执',
    voiceDb: 0,
    medalBody: '',
    isShiny: false,
    isColorful: true,
    sourceTypeId: 1,
    sourceType: '野外捕捉·自己世界',
    acquisitionBallName: '国王球',
    obtainedAt: '2026-10-29T13:51:30.000Z',
    account: '哈基米',
    ...over,
  };
}

const SAMPLE_SNAPSHOTS: AccountSnapshot[] = [
  {
    accountName: '哈基米',
    gameId: 1,
    exportedAt: '2026-12-26T00:00:00.000Z',
    importedAt: '2026-12-26T00:00:00.000Z',
    pets: [makePet({})],
    eggs: [],
  },
];

beforeEach(() => {
  localStorage.clear();
  resetManualEntriesCache();
  resetBackStack();
  window.history.replaceState(null, '');
});

afterEach(() => {
  cleanup();
  resetBackStack();
  vi.restoreAllMocks();
  window.history.replaceState(null, '');
});

describe('historyBackStack 全局返回栈管理器', () => {
  test('单层打开与系统返回：push 一层并保留原 state，返回时只关该层且不再调用 history.back', () => {
    window.history.replaceState({ from: 'root' }, '');
    const { stack, push, back, triggerUserBack } = mockSyncHistory();
    const onClose = vi.fn();

    function SingleLayer() {
      const [open, setOpen] = useState(false);
      useBackStackEntry(
        open,
        () => {
          onClose();
          setOpen(false);
        },
        'layer-single',
      );
      return createElement(
        'div',
        null,
        createElement(
          'button',
          { type: 'button', 'data-testid': 'open', onClick: () => setOpen(true) },
          'open',
        ),
        open ? createElement('div', { 'data-testid': 'layer' }, 'open') : null,
      );
    }

    render(createElement(SingleLayer));
    fireEvent.click(screen.getByTestId('open'));

    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][0]).toMatchObject({ from: 'root', [BACK_STACK_STATE_KEY]: 1 });
    expect(getBackStackDepth()).toBe(1);
    expect(readHistoryBackDepth()).toBe(1);
    expect(stack).toHaveLength(2);

    triggerUserBack();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
    expect(screen.queryByTestId('layer')).toBeNull();
    expect(getBackStackDepth()).toBe(0);
    expect(readHistoryBackDepth()).toBe(0);
    expect(stack).toHaveLength(1);
  });

  test('多层嵌套逐层返回：A → B → C 连按三次返回逐层关闭，绝不误关底层', () => {
    const { stack, triggerUserBack } = mockSyncHistory();
    const closed: string[] = [];

    function NestedLayers() {
      const [a, setA] = useState(false);
      const [b, setB] = useState(false);
      const [c, setC] = useState(false);

      useBackStackEntry(a, () => { closed.push('A'); setA(false); }, 'A');
      useBackStackEntry(b, () => { closed.push('B'); setB(false); }, 'B');
      useBackStackEntry(c, () => { closed.push('C'); setC(false); }, 'C');

      return createElement(
        'div',
        null,
        createElement('button', { type: 'button', 'data-testid': 'open-a', onClick: () => setA(true) }, 'A'),
        createElement('button', { type: 'button', 'data-testid': 'open-b', onClick: () => setB(true) }, 'B'),
        createElement('button', { type: 'button', 'data-testid': 'open-c', onClick: () => setC(true) }, 'C'),
        a ? createElement('div', { 'data-testid': 'layer-a' }) : null,
        b ? createElement('div', { 'data-testid': 'layer-b' }) : null,
        c ? createElement('div', { 'data-testid': 'layer-c' }) : null,
      );
    }

    render(createElement(NestedLayers));
    fireEvent.click(screen.getByTestId('open-a'));
    fireEvent.click(screen.getByTestId('open-b'));
    fireEvent.click(screen.getByTestId('open-c'));

    expect(getBackStackIds()).toEqual(['A', 'B', 'C']);
    expect(stack).toHaveLength(4);
    expect(readHistoryBackDepth()).toBe(3);

    // 第一次返回：只关 C
    triggerUserBack();
    expect(closed).toEqual(['C']);
    expect(screen.queryByTestId('layer-c')).toBeNull();
    expect(screen.getByTestId('layer-b')).toBeInTheDocument();
    expect(screen.getByTestId('layer-a')).toBeInTheDocument();
    expect(getBackStackIds()).toEqual(['A', 'B']);

    // 第二次返回：只关 B
    triggerUserBack();
    expect(closed).toEqual(['C', 'B']);
    expect(screen.queryByTestId('layer-b')).toBeNull();
    expect(screen.getByTestId('layer-a')).toBeInTheDocument();
    expect(getBackStackIds()).toEqual(['A']);

    // 第三次返回：只关 A
    triggerUserBack();
    expect(closed).toEqual(['C', 'B', 'A']);
    expect(screen.queryByTestId('layer-a')).toBeNull();
    expect(getBackStackDepth()).toBe(0);
    expect(stack).toHaveLength(1);
  });

  test('页面内点关闭清理栈不残留：回声 popstate 不重复关闭、不误关底层，反复开关不累积', () => {
    const { stack, push, back, triggerUserBack } = mockSyncHistory();
    const closeOuter = vi.fn();
    const closeInner = vi.fn();

    function TwoLayers() {
      const [outer, setOuter] = useState(false);
      const [inner, setInner] = useState(false);

      useBackStackEntry(outer, () => { closeOuter(); setOuter(false); }, 'outer');
      useBackStackEntry(inner, () => { closeInner(); setInner(false); }, 'inner');

      return createElement(
        'div',
        null,
        createElement('button', { type: 'button', 'data-testid': 'open-outer', onClick: () => setOuter(true) }, 'open outer'),
        createElement('button', { type: 'button', 'data-testid': 'open-inner', onClick: () => setInner(true) }, 'open inner'),
        createElement('button', { type: 'button', 'data-testid': 'close-inner', onClick: () => setInner(false) }, 'close inner'),
        createElement('button', { type: 'button', 'data-testid': 'close-outer', onClick: () => setOuter(false) }, 'close outer'),
      );
    }

    render(createElement(TwoLayers));
    fireEvent.click(screen.getByTestId('open-outer'));
    fireEvent.click(screen.getByTestId('open-inner'));
    expect(stack).toHaveLength(3);
    expect(getBackStackIds()).toEqual(['outer', 'inner']);

    // 页面内关闭 inner：退掉 inner 的 history，不触发 closeInner / closeOuter
    fireEvent.click(screen.getByTestId('close-inner'));
    expect(back).toHaveBeenCalledTimes(1);
    expect(closeInner).not.toHaveBeenCalled();
    expect(closeOuter).not.toHaveBeenCalled();
    expect(stack).toHaveLength(2);
    expect(getBackStackIds()).toEqual(['outer']);

    // 再次打开又关闭 inner，历史深度不累积
    fireEvent.click(screen.getByTestId('open-inner'));
    expect(push).toHaveBeenCalledTimes(3);
    expect(stack).toHaveLength(3);
    fireEvent.click(screen.getByTestId('close-inner'));
    expect(back).toHaveBeenCalledTimes(2);
    expect(stack).toHaveLength(2);

    // 此时按系统返回：精准关闭 outer
    triggerUserBack();
    expect(closeOuter).toHaveBeenCalledTimes(1);
    expect(closeInner).not.toHaveBeenCalled();
    expect(stack).toHaveLength(1);
    expect(getBackStackDepth()).toBe(0);
  });

  test('连按两次返回与空栈返回：不崩溃、不重复触发已关层的回调', () => {
    const { triggerUserBack } = mockSyncHistory();
    const close1 = vi.fn();
    const close2 = vi.fn();

    pushBackStackEntry(close1, 'one');
    pushBackStackEntry(close2, 'two');
    expect(getBackStackDepth()).toBe(2);

    triggerUserBack();
    triggerUserBack();
    // 栈已空，再次返回无副作用
    triggerUserBack();

    expect(close2).toHaveBeenCalledTimes(1);
    expect(close1).toHaveBeenCalledTimes(1);
    expect(getBackStackDepth()).toBe(0);
  });

  test('同一 tick 连续卸载多层（异步 history.back 环境）：总回退步数精确不超退', () => {
    // 模拟真实浏览器：history.back()/go() 异步生效，同步调用后 history.state 不会立刻改变
    const push = vi.spyOn(window.history, 'pushState').mockImplementation((state: unknown) => {
      window.history.replaceState(state, '');
    });
    const steps: number[] = [];
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      steps.push(-1);
    });
    vi.spyOn(window.history, 'go').mockImplementation((delta?: number) => {
      if (typeof delta === 'number') steps.push(delta);
    });

    const h1 = pushBackStackEntry(() => {}, 'parent');
    const h2 = pushBackStackEntry(() => {}, 'child');
    expect(push).toHaveBeenCalledTimes(2);
    expect(readHistoryBackDepth()).toBe(2);

    // 同一 tick 内先卸 child 再卸 parent
    h2.remove();
    h1.remove();

    const totalDelta = steps.reduce((sum, d) => sum + d, 0);
    expect(totalDelta).toBe(-2);
    expect(getBackStackDepth()).toBe(0);
  });

  test('主动关闭旧层后异步回退回声未到：新层先排队，不被回声误关且下一次返回只关新层', async () => {
    const entries: unknown[] = [window.history.state];
    vi.spyOn(window.history, 'pushState').mockImplementation((state: unknown) => {
      entries.push(state);
      window.history.replaceState(state, '');
    });
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.setTimeout(() => {
        if (entries.length > 1) entries.pop();
        const previous = entries[entries.length - 1] ?? null;
        window.history.replaceState(previous, '');
        window.dispatchEvent(new PopStateEvent('popstate', { state: previous }));
      }, 0);
    });
    const onOldClose = vi.fn();
    const onNextClose = vi.fn();

    const oldHandle = pushBackStackEntry(onOldClose, 'old-layer');
    expect(readHistoryBackDepth()).toBe(1);
    oldHandle.remove();

    // 旧层的回退还没落地时打开新层（真实浏览器里关任务弹窗、同时开绑定弹窗）。
    const nextHandle = pushBackStackEntry(onNextClose, 'next-layer');
    expect(getBackStackIds()).toEqual(['next-layer']);
    expect(onNextClose).not.toHaveBeenCalled();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(onNextClose).not.toHaveBeenCalled();
    expect(getBackStackIds()).toEqual(['next-layer']);
    expect(readHistoryBackDepth()).toBe(1);

    // 用户下一次返回：只关闭新层，且不会留下幽灵历史条目。
    act(() => {
      if (entries.length > 1) entries.pop();
      const previous = entries[entries.length - 1] ?? null;
      window.history.replaceState(previous, '');
      window.dispatchEvent(new PopStateEvent('popstate', { state: previous }));
    });
    expect(onNextClose).toHaveBeenCalledTimes(1);
    expect(onOldClose).not.toHaveBeenCalled();
    expect(getBackStackDepth()).toBe(0);
    expect(readHistoryBackDepth()).toBe(0);
    nextHandle.remove();
  });

  test('history.pushState 抛异常时静默降级，不崩溃且关闭时不误退历史', () => {
    vi.spyOn(window.history, 'pushState').mockImplementation(() => {
      throw new DOMException('Blocked by sandbox', 'SecurityError');
    });
    const back = vi.spyOn(window.history, 'back');
    const go = vi.spyOn(window.history, 'go');

    const handle = pushBackStackEntry(() => {}, 'sandbox-entry');
    expect(getBackStackDepth()).toBe(1);
    expect(() => handle.remove()).not.toThrow();
    expect(back).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();
    expect(getBackStackDepth()).toBe(0);
  });

  test('与 ModalSurface 联动：打开入栈、返回关闭、页面内点关闭清理且不因重渲染重复入栈', async () => {
    const { stack, push, back, triggerUserBack } = mockSyncHistory();

    function ModalHarness({ label }: { label: string }) {
      const [open, setOpen] = useState(false);
      return createElement(
        'div',
        null,
        createElement(
          'button',
          { type: 'button', 'data-testid': 'open-modal', onClick: () => setOpen(true) },
          label,
        ),
        createElement(
          ModalSurface,
          {
            open,
            title: '测试弹窗',
            onClose: () => setOpen(false),
            testId: 'demo-modal',
            closeTestId: 'demo-modal-close',
            children: createElement('div', null, '内容'),
          },
        ),
      );
    }

    const view = render(createElement(ModalHarness, { label: '打开' }));
    fireEvent.click(screen.getByTestId('open-modal'));
    expect(screen.getByTestId('demo-modal')).toBeInTheDocument();
    expect(push).toHaveBeenCalledTimes(1);
    expect(stack).toHaveLength(2);

    // 父组件重渲染（内联 onClose 引用变化）：不重复 pushState
    view.rerender(createElement(ModalHarness, { label: '重渲染' }));
    expect(push).toHaveBeenCalledTimes(1);

    // 系统返回关闭弹窗
    triggerUserBack();
    await waitFor(() => expect(screen.queryByTestId('demo-modal')).toBeNull());
    expect(back).not.toHaveBeenCalled();
    expect(stack).toHaveLength(1);

    // 再次打开并在页面内点 × 关闭：同步退栈一次
    fireEvent.click(screen.getByTestId('open-modal'));
    expect(screen.getByTestId('demo-modal')).toBeInTheDocument();
    expect(stack).toHaveLength(2);

    fireEvent.click(screen.getByTestId('demo-modal-close'));
    await waitFor(() => expect(screen.queryByTestId('demo-modal')).toBeNull());
    expect(back).toHaveBeenCalledTimes(1);
    expect(stack).toHaveLength(1);
  });

  test('与 RareCalendarOverlay 联动：日历根层 + 子弹层逐层返回，页面内收起清栈不残留', async () => {
    const { stack, back, triggerUserBack } = mockSyncHistory();

    function CalendarHarness() {
      const [open, setOpen] = useState(false);
      return createElement(
        'div',
        null,
        createElement(
          'button',
          { type: 'button', 'data-testid': 'open-cal', onClick: () => setOpen(true) },
          '打开珍稀日历',
        ),
        createElement(RareCalendarOverlay, {
          open,
          onClose: () => setOpen(false),
          snapshots: SAMPLE_SNAPSHOTS,
        }),
      );
    }

    render(createElement(CalendarHarness));

    // 打开珍稀日历（第 1 层）
    fireEvent.click(screen.getByTestId('open-cal'));
    expect(screen.getByTestId('rare-calendar-overlay')).toBeInTheDocument();
    expect(readHistoryBackDepth()).toBe(1);
    expect(stack).toHaveLength(2);

    // 打开「记录异色」子弹层（第 2 层）
    fireEvent.click(screen.getByTestId('rare-add-open'));
    expect(screen.getByTestId('rare-add-sheet')).toBeInTheDocument();
    expect(readHistoryBackDepth()).toBe(2);
    expect(stack).toHaveLength(3);

    // 第一次返回：只关闭子弹层，日历仍在
    triggerUserBack();
    await waitFor(() => expect(screen.queryByTestId('rare-add-sheet')).toBeNull());
    expect(screen.getByTestId('rare-calendar-overlay')).toBeInTheDocument();
    expect(readHistoryBackDepth()).toBe(1);
    expect(stack).toHaveLength(2);

    // 第二次返回：关闭日历，回到首页入口，不退出应用
    triggerUserBack();
    await waitFor(() => expect(screen.queryByTestId('rare-calendar-overlay')).toBeNull());
    expect(screen.getByTestId('open-cal')).toBeInTheDocument();
    expect(readHistoryBackDepth()).toBe(0);
    expect(stack).toHaveLength(1);
    expect(back).not.toHaveBeenCalled();

    // 再次打开日历并在页面内点「收起 ×」：自动清理历史栈
    fireEvent.click(screen.getByTestId('open-cal'));
    expect(stack).toHaveLength(2);
    fireEvent.click(screen.getByTestId('rare-calendar-close'));
    expect(screen.queryByTestId('rare-calendar-overlay')).toBeNull();
    expect(back).toHaveBeenCalledTimes(1);
    expect(stack).toHaveLength(1);
    expect(getBackStackDepth()).toBe(0);
  });
});
