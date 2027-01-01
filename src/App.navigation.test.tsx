import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import App from './App';
import { CHANGELOG } from './data/changelog';
import { TOUR_SEGMENT_ORDER, TOUR_VERSION } from './ui/tour';

const observed = vi.hoisted(() => ({
  resolve: [] as unknown[],
  remember: [] as unknown[],
}));

vi.mock('./ui/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ui/navigation')>();
  return {
    ...actual,
    resolveNavigation: (...args: Parameters<typeof actual.resolveNavigation>) => {
      observed.resolve.push(args[0]);
      return actual.resolveNavigation(...args);
    },
  };
});

vi.mock('./ui/profileScroll', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ui/profileScroll')>();
  return {
    ...actual,
    rememberProfileScroll: (...args: Parameters<typeof actual.rememberProfileScroll>) => {
      observed.remember.push(args[0]);
      return actual.rememberProfileScroll(...args);
    },
  };
});

const presetFirstRunSeen = () => {
  for (const segment of TOUR_SEGMENT_ORDER) {
    window.localStorage.setItem(`roco.tourSeen.${segment}`, TOUR_VERSION);
  }
  if (CHANGELOG[0]) window.localStorage.setItem('roco.changelogSeen', CHANGELOG[0].id);
};

afterEach(() => {
  observed.resolve = [];
  observed.remember = [];
  window.localStorage.clear();
});

describe('连续导航的滚动记忆一致性', () => {
  test('滚动记忆与实际提交使用同一份当前落点，不重复解析导航', () => {
    presetFirstRunSeen();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '收集' }));

    expect(observed.resolve).toHaveLength(1);
    expect(observed.remember).toHaveLength(1);
    expect(observed.remember[0]).toBe(observed.resolve[0]);
  });

  test('同一批内连续导航，后一次基于前一次落点解析并同步滚动记忆', () => {
    presetFirstRunSeen();
    render(<App />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '收集' }));
      fireEvent.click(screen.getByRole('button', { name: '看板' }));
    });

    expect(observed.resolve).toHaveLength(2);
    expect((observed.resolve[0] as { page: string }).page).toBe('profile');
    expect((observed.resolve[1] as { page: string }).page).toBe('collection');
    expect(observed.remember).toHaveLength(2);
    expect(observed.remember[0]).toBe(observed.resolve[0]);
    expect(observed.remember[1]).toBe(observed.resolve[1]);
  });
});
