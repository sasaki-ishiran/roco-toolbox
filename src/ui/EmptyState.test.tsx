import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  test('EC1c：只留「去采集 / 同步」按钮，移除标题与引导文案', () => {
    render(<EmptyState onGoImport={() => {}} />);
    const panel = screen.getByTestId('empty-state');
    expect(panel).not.toHaveTextContent('还没有数据');
    expect(panel).not.toHaveTextContent('到电脑版或安卓版');
    expect(panel).not.toHaveTextContent('登录同一账号同步');
    expect(screen.getByTestId('empty-go-import')).toHaveTextContent('去采集 / 同步');
  });

  test('点「去采集 / 同步」触发跳转回调', () => {
    const onGoImport = vi.fn();
    render(<EmptyState onGoImport={onGoImport} />);
    expect(screen.getByTestId('empty-go-import')).toHaveTextContent('去采集 / 同步');
    fireEvent.click(screen.getByTestId('empty-go-import'));
    expect(onGoImport).toHaveBeenCalledTimes(1);
  });

  test('EC1c：按钮外层居中（justify-center），内部无标题/文案节点', () => {
    render(<EmptyState onGoImport={() => {}} />);
    const btn = screen.getByTestId('empty-go-import');
    const btnBox = btn.parentElement!;
    const box = btnBox.parentElement!;
    expect(box.className).toContain('items-center');
    expect(box.className).toContain('text-center');
    expect(btnBox.className).toContain('justify-center');
    expect(box.querySelectorAll('p')).toHaveLength(0);
    expect(screen.queryByText('还没有数据')).toBeNull();
  });

  test('不给回调时不渲染按钮，空态锚点仍在且无标题无文案', () => {
    render(<EmptyState />);
    expect(screen.queryByTestId('empty-go-import')).toBeNull();
    const panel = screen.getByTestId('empty-state');
    expect(panel).toBeInTheDocument();
    expect(panel).not.toHaveTextContent('还没有数据');
    expect(panel).not.toHaveTextContent('到电脑版或安卓版');
  });
});
