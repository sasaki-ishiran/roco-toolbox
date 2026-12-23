import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SLIDE_PANEL_DURATION,
  SLIDE_PANEL_EASING,
  slidePanel,
  type SlidePanelController,
} from './slidePanel';

const mounted: Array<{ controller: SlidePanelController; trigger: HTMLButtonElement; panel: HTMLElement }> = [];

function setup(panelHtml = '<button type="button">第一个</button><button type="button">第二个</button>') {
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.textContent = '打开';
  document.body.appendChild(trigger);

  const panel = document.createElement('aside');
  panel.innerHTML = panelHtml;
  document.body.appendChild(panel);

  const controller = slidePanel(panel);
  mounted.push({ controller, trigger, panel });
  return { trigger, panel, controller };
}

afterEach(() => {
  for (const { controller, trigger, panel } of mounted.splice(0)) {
    controller.destroy();
    trigger.remove();
    panel.remove();
  }
  document.body.innerHTML = '';
});

describe('slidePanel 控制器', () => {
  it('装上前是普通内容；装上后关着：固定前的初始态推到屏幕外并带 inert，参数写到行内变量', async () => {
    const trigger = document.createElement('button');
    const panel = document.createElement('aside');
    panel.innerHTML = '<button type="button">第一个</button>';
    document.body.append(trigger, panel);

    // 控制器还没装：面板上没有任何隐藏 / 定位标记，仍是普通内容。
    expect(panel.hasAttribute('data-sp-ready')).toBe(false);
    expect(panel.hasAttribute('inert')).toBe(false);

    const controller = slidePanel(panel);
    mounted.push({ controller, trigger, panel });

    expect(panel).toHaveAttribute('data-sp-ready');
    expect(panel).toHaveAttribute('data-open', 'false');
    expect(panel).toHaveAttribute('data-side', 'left');
    expect(panel).toHaveAttribute('inert');
    expect(panel.style.getPropertyValue('--sp-duration')).toBe(`${SLIDE_PANEL_DURATION}ms`);
    expect(panel.style.getPropertyValue('--sp-easing')).toBe(SLIDE_PANEL_EASING);
    expect(SLIDE_PANEL_DURATION).toBe(320);
    expect(SLIDE_PANEL_EASING).toBe('cubic-bezier(0.32, 0.72, 0, 1)');
    // 初始化那一下的过渡在下一帧还原（不再同步读 offsetWidth 强制回流），之后由 CSS 的 translate 过渡接管。
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(panel.style.transition).toBe('');
  });

  it('打开：去掉 inert、translate 状态回 0、焦点移进第一个可聚焦元素，并派发 panelchange', () => {
    const { panel, trigger, controller } = setup();
    const changes: boolean[] = [];
    panel.addEventListener('panelchange', (event) => {
      changes.push((event as CustomEvent<{ open: boolean }>).detail.open);
    });

    controller.open(trigger);

    expect(controller.isOpen).toBe(true);
    expect(panel).toHaveAttribute('data-open', 'true');
    expect(panel).not.toHaveAttribute('inert');
    const first = panel.querySelector('button');
    expect(document.activeElement).toBe(first);
    expect(changes).toEqual([true]);
  });

  it('Esc 关闭、重新加 inert，并把焦点还给打开前的按钮', () => {
    const { panel, trigger, controller } = setup();
    const changes: boolean[] = [];
    panel.addEventListener('panelchange', (event) => {
      changes.push((event as CustomEvent<{ open: boolean }>).detail.open);
    });

    controller.open(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(controller.isOpen).toBe(false);
    expect(panel).toHaveAttribute('data-open', 'false');
    expect(panel).toHaveAttribute('inert');
    expect(document.activeElement).toBe(trigger);
    expect(changes).toEqual([true, false]);
  });

  it('关闭时如果焦点已经被用户移到页面别处，不抢回触发按钮', () => {
    const { panel, trigger, controller } = setup();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    controller.open(trigger);
    outside.focus();

    controller.close();

    expect(panel).toHaveAttribute('inert');
    expect(document.activeElement).toBe(outside);
  });

  it('面板里没有可聚焦元素时，打开让面板自己可聚焦，关闭后还焦点（临时 tabindex 由 destroy 清）', () => {
    const { panel, trigger, controller } = setup('<p>只有文字</p>');

    controller.open(trigger);
    expect(panel).toHaveAttribute('tabindex', '-1');
    expect(document.activeElement).toBe(panel);

    controller.close();
    expect(document.activeElement).toBe(trigger);
    controller.destroy();
    expect(panel).not.toHaveAttribute('tabindex');
  });

  it('可以显式关掉自动移焦点（展示型面板）', () => {
    const trigger = document.createElement('button');
    const panel = document.createElement('aside');
    panel.innerHTML = '<button type="button">里面</button>';
    document.body.append(trigger, panel);
    trigger.focus();
    const controller = slidePanel(panel, { moveFocus: false, side: 'right' });
    mounted.push({ controller, trigger, panel });

    controller.open(trigger);

    expect(panel).toHaveAttribute('data-side', 'right');
    expect(document.activeElement).toBe(trigger);
  });

  it('focusPanel=true 时焦点落在面板容器，不自动聚焦里面的搜索框', () => {
    const trigger = document.createElement('button');
    const panel = document.createElement('aside');
    panel.innerHTML = '<input type="search" aria-label="搜索" /><button type="button">按钮</button>';
    document.body.append(trigger, panel);
    const input = panel.querySelector('input')!;
    const controller = slidePanel(panel, { focusPanel: true });
    mounted.push({ controller, trigger, panel });

    controller.open(trigger);

    expect(document.activeElement).toBe(panel);
    expect(document.activeElement).not.toBe(input);
    expect(panel).toHaveAttribute('tabindex', '-1');
    expect(panel.contains(input)).toBe(true);

    controller.close();
    expect(document.activeElement).toBe(trigger);
    controller.destroy();
    expect(panel).not.toHaveAttribute('tabindex');
  });

  it('初始 data-open="true" 时保持打开、不 inert，并且 Esc 可直接关闭', () => {
    const trigger = document.createElement('button');
    const panel = document.createElement('aside');
    panel.setAttribute('data-open', 'true');
    panel.innerHTML = '<button type="button">里面</button>';
    document.body.append(trigger, panel);
    const controller = slidePanel(panel);
    mounted.push({ controller, trigger, panel });

    expect(controller.isOpen).toBe(true);
    expect(panel).not.toHaveAttribute('inert');

    document.body.focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(controller.isOpen).toBe(false);
    expect(panel).toHaveAttribute('inert');
  });

  it('destroy 恢复原属性与行内变量；之后 open/close/toggle 都是空操作', () => {
    const trigger = document.createElement('button');
    const panel = document.createElement('aside');
    panel.setAttribute('data-open', 'false');
    panel.setAttribute('tabindex', '3');
    panel.innerHTML = '<button type="button">里面</button>';
    document.body.append(trigger, panel);
    const controller = slidePanel(panel, { duration: 500, side: 'right' });
    mounted.push({ controller, trigger, panel });

    controller.open(trigger);
    controller.destroy();

    expect(panel).not.toHaveAttribute('data-sp-ready');
    expect(panel).not.toHaveAttribute('data-side');
    expect(panel).toHaveAttribute('data-open', 'false');
    expect(panel).not.toHaveAttribute('inert');
    expect(panel).toHaveAttribute('tabindex', '3');
    expect(panel.style.getPropertyValue('--sp-duration')).toBe('');
    expect(panel.style.getPropertyValue('--sp-easing')).toBe('');

    const active = document.activeElement;
    controller.close();
    controller.open(trigger);
    controller.toggle(trigger);
    expect(document.activeElement).toBe(active);
    expect(panel).not.toHaveAttribute('data-sp-ready');
  });

  it('对同一面板重复调用时先拆掉旧控制器', () => {
    const { panel, trigger, controller: old } = setup();
    const changes = vi.fn();
    panel.addEventListener('panelchange', changes);
    const next = slidePanel(panel);
    mounted.push({ controller: next, trigger, panel });

    old.open(trigger);
    expect(next.isOpen).toBe(false);
    expect(changes).not.toHaveBeenCalled();
  });

  it('初始化中途出错会回滚：面板不留 inert / data-open / 行内变量，仍是普通内容', () => {
    const panel = document.createElement('aside');
    panel.innerHTML = '<button type="button">里面</button>';
    document.body.appendChild(panel);
    const realSet = panel.setAttribute.bind(panel);
    const spy = vi.spyOn(panel, 'setAttribute').mockImplementation((name, value) => {
      if (name === 'data-sp-ready') throw new Error('模拟初始化出错');
      realSet(name, value);
    });
    try {
      expect(() => slidePanel(panel)).toThrow('模拟初始化出错');
      expect(panel).not.toHaveAttribute('data-sp-ready');
      expect(panel).not.toHaveAttribute('data-open');
      expect(panel).not.toHaveAttribute('data-side');
      expect(panel).not.toHaveAttribute('inert');
      expect(panel.style.getPropertyValue('--sp-duration')).toBe('');
      expect(panel.style.getPropertyValue('--sp-easing')).toBe('');
    } finally {
      spy.mockRestore();
    }
  });
});
