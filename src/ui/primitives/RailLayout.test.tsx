import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RailAside, RailLayout } from './RailLayout';

afterEach(cleanup);

function Harness() {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <RailLayout
      collapsed={collapsed}
      onCollapsedChange={setCollapsed}
      filters={<button type="button">筛选内容</button>}
      testIds={{ main: 'rail-main', filters: 'rail-filters' }}
      aside={
        <RailAside
          title="测试页"
          collapse={{ collapsed, toggle: () => setCollapsed((value) => !value) }}
          testIds={{ aside: 'test-aside', toggle: 'test-toggle' }}
        />
      }
    >
      <p>主内容</p>
    </RailLayout>
  );
}

describe('RailLayout 右侧筛选列滑入滑出', () => {
  it('收起：筛选列保留 DOM、data-open=false、加 inert；展开：去掉 inert、焦点落在筛选列容器而不是里面的按钮', () => {
    render(<Harness />);
    const panel = screen.getByTestId('rail-filters');
    const toggle = screen.getByTestId('test-toggle');

    expect(panel).toHaveAttribute('data-sp-ready');
    expect(panel).toHaveAttribute('data-open', 'true');
    expect(panel).not.toHaveAttribute('inert');
    expect(panel).toHaveAttribute('data-side', 'right');

    fireEvent.click(toggle);
    const collapsedPanel = screen.getByTestId('rail-filters');
    expect(collapsedPanel).toHaveAttribute('data-open', 'false');
    expect(collapsedPanel).toHaveAttribute('inert');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // 收起后筛选内容仍在 DOM，供滑出动画使用，不是卸载掉。
    expect(screen.getByRole('button', { name: '筛选内容' })).toBeInTheDocument();

    fireEvent.click(toggle);
    const openedPanel = screen.getByTestId('rail-filters');
    expect(openedPanel).toHaveAttribute('data-open', 'true');
    expect(openedPanel).not.toHaveAttribute('inert');
    expect(document.activeElement).toBe(openedPanel);
    expect(openedPanel).toHaveAttribute('tabindex', '-1');
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: '筛选内容' }));
  });

  it('Esc：收起筛选列，并把焦点还给原来的展开 / 收起按钮', () => {
    render(<Harness />);
    const toggle = screen.getByTestId('test-toggle');
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(screen.getByTestId('rail-filters')).not.toHaveAttribute('inert');

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.getByTestId('rail-filters')).toHaveAttribute('data-open', 'false');
    expect(screen.getByTestId('rail-filters')).toHaveAttribute('inert');
    expect(document.activeElement).toBe(toggle);
    expect(toggle).toHaveTextContent('展开筛选');
  });
});
