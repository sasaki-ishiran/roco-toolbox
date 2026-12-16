import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  test('默认保留「还没有数据」标题与采集/登录引导文案', () => {
    render(<EmptyState onGoImport={() => {}} />);
    const panel = screen.getByTestId('empty-state');
    expect(panel).toHaveTextContent('还没有数据');
    expect(panel).toHaveTextContent('到电脑版或安卓版采集一次');
    expect(panel).toHaveTextContent('登录同一账号同步');
    expect(screen.getByTestId('empty-go-import')).toHaveTextContent('去采集 / 同步');
  });

  test('点「去采集 / 同步」触发跳转回调', () => {
    const onGoImport = vi.fn();
    render(<EmptyState onGoImport={onGoImport} />);
    expect(screen.getByTestId('empty-go-import')).toHaveTextContent('去采集 / 同步');
    fireEvent.click(screen.getByTestId('empty-go-import'));
    expect(onGoImport).toHaveBeenCalledTimes(1);
  });

  test('EC1 actionOnly：按钮外层居中（justify-center），内部无标题/文案节点', () => {
    render(<EmptyState onGoImport={() => {}} actionOnly />);
    const btn = screen.getByTestId('empty-go-import');
    const btnBox = btn.parentElement!;
    const box = btnBox.parentElement!;
    expect(box.className).toContain('items-center');
    expect(box.className).toContain('text-center');
    expect(btnBox.className).toContain('justify-center');
    expect(box.querySelectorAll('p')).toHaveLength(0);
    expect(screen.queryByText('还没有数据')).toBeNull();
  });

  test('默认不给回调时仍显示文案但不渲染按钮', () => {
    render(<EmptyState />);
    expect(screen.queryByTestId('empty-go-import')).toBeNull();
    const panel = screen.getByTestId('empty-state');
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveTextContent('还没有数据');
    expect(panel).toHaveTextContent('到电脑版或安卓版采集一次');
  });

  test('EC1 actionOnly 不给回调时无按钮、无标题/文案', () => {
    render(<EmptyState actionOnly />);
    expect(screen.queryByTestId('empty-go-import')).toBeNull();
    const panel = screen.getByTestId('empty-state');
    expect(panel).not.toHaveTextContent('还没有数据');
    expect(panel).not.toHaveTextContent('到电脑版或安卓版');
  });
});
