import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { useGlobalMotionEffects } from './useGlobalMotionEffects';
import { applyMotion, applyMotionComponents, readMotionComponents, setMotionComponent } from '../theme/themeStore';

function Host() {
  useGlobalMotionEffects();
  return (
    <div>
      <button type="button" data-testid="ok">
        确定
      </button>
      <button type="button" data-testid="off" disabled>
        禁用
      </button>
    </div>
  );
}

const press = (el: Element) => {
  const event = new MouseEvent('pointerdown', { bubbles: true, clientX: 40, clientY: 60 });
  el.dispatchEvent(event);
};

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-motion-off');
  applyMotion('full');
  applyMotionComponents(readMotionComponents());
});

afterEach(() => {
  document.querySelectorAll('.roco-ripple').forEach((el) => el.remove());
  window.localStorage.clear();
  applyMotion('full');
  applyMotionComponents(readMotionComponents());
});

describe('全站动效 · 点击涟漪（ripple 开关）', () => {
  test('默认开启：按下按钮生成涟漪节点（fixed，位于触点），animationend 后移除', () => {
    const view = render(<Host />);
    press(view.getByTestId('ok'));
    const ripples = document.querySelectorAll('.roco-ripple');
    expect(ripples).toHaveLength(1);
    const el = ripples[0] as HTMLElement;
    expect(el.style.left).toBe('40px');
    expect(el.style.top).toBe('60px');
    expect(Number.parseFloat(el.style.width)).toBeGreaterThan(0);
    el.dispatchEvent(new Event('animationend'));
    expect(document.querySelectorAll('.roco-ripple')).toHaveLength(0);
  });

  test('禁用按钮不触发涟漪', () => {
    const view = render(<Host />);
    press(view.getByTestId('off'));
    expect(document.querySelectorAll('.roco-ripple')).toHaveLength(0);
  });

  test('自定义档关掉 ripple：按下不再生成涟漪；重新打开后恢复', () => {
    const view = render(<Host />);
    // 完整档一律全开；逐项关闭发生在「自定义」档（与动效弹窗点开关自动切自定义一致）
    act(() => applyMotion('custom'));
    act(() => setMotionComponent('ripple', false));
    press(view.getByTestId('ok'));
    expect(document.querySelectorAll('.roco-ripple')).toHaveLength(0);
    act(() => setMotionComponent('ripple', true));
    press(view.getByTestId('ok'));
    expect(document.querySelectorAll('.roco-ripple')).toHaveLength(1);
  });

  test('总档「关闭」：即使组件开关为开也不生成涟漪', () => {
    const view = render(<Host />);
    act(() => applyMotion('off'));
    press(view.getByTestId('ok'));
    expect(document.querySelectorAll('.roco-ripple')).toHaveLength(0);
  });
});
