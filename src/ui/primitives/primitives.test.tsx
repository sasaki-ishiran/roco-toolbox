import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { Button } from './Button';
import { FilterPanel } from './FilterPanel';
import { InlineSelect } from './InlineSelect';
import { ModalSurface } from './ModalSurface';
import { NatureSelect } from './NatureSelect';
import { targetNaturePool } from '../../data/catalog';
import { ScopeSummary } from './ScopeSummary';
import { SearchField } from './SearchField';
import { SegmentedControl } from './SegmentedControl';
import { StateNotice } from './StateNotice';

const OPTIONS = [
  { value: 'a', label: '选项甲' },
  { value: 'b', label: '选项乙' },
  { value: 'c', label: '禁用项', disabled: true },
];

describe('SearchField', () => {
  test('搜索始终有名称且能清空', () => {
    const onValueChange = vi.fn();
    render(<SearchField label="搜索我的母本" value="布灵" onValueChange={onValueChange} />);
    expect(screen.getByRole('searchbox', { name: '搜索我的母本' })).toHaveValue('布灵');
    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }));
    expect(onValueChange).toHaveBeenCalledWith('');
  });

  test('没有内容时不显示清除按钮（不会误清别的条件）', () => {
    render(<SearchField label="搜索" value="" onValueChange={() => {}} />);
    expect(screen.queryByRole('button', { name: '清除搜索' })).toBeNull();
  });
});

describe('InlineSelect', () => {
  const renderSelect = (onValueChange = vi.fn()) => {
    render(
      <InlineSelect
        label="选择成员"
        value="a"
        options={OPTIONS}
        onValueChange={onValueChange}
        testId="member-select"
        menuTestId="member-options"
        optionTestId={(value) => `member-option-${value}`}
      />,
    );
    return onValueChange;
  };

  test('展开后焦点在当前项；选择后收起并返回焦点', () => {
    const onValueChange = renderSelect();
    const trigger = screen.getByTestId('member-select');
    fireEvent.click(trigger);

    const group = screen.getByRole('radiogroup', { name: '选择成员' });
    const current = screen.getByRole('radio', { name: '选项甲' });
    expect(current).toBeChecked();
    expect(document.activeElement).toBe(current);

    fireEvent.click(screen.getByRole('radio', { name: '选项乙' }));
    expect(onValueChange).toHaveBeenCalledWith('b');
    expect(group.isConnected).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  test('Esc 关闭并返回焦点', () => {
    renderSelect();
    const trigger = screen.getByTestId('member-select');
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'Escape' });
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test('点不可聚焦的外部关闭并返焦', () => {
    renderSelect();
    fireEvent.click(screen.getByTestId('member-select'));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('member-select'));
  });

  test('点外部按钮关闭时允许按钮接收焦点', () => {
    render(<button type="button">外部操作</button>);
    renderSelect();
    fireEvent.click(screen.getByTestId('member-select'));
    const outside = screen.getByRole('button', { name: '外部操作' });
    fireEvent.pointerDown(outside);
    outside.focus();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  test('方向键移到下一项，且不关闭面板', () => {
    const onValueChange = renderSelect();
    fireEvent.click(screen.getByTestId('member-select'));
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowDown' });
    expect(onValueChange).toHaveBeenCalledWith('b');
    expect(screen.getByRole('radiogroup')).toBeTruthy();
  });

  test('禁用项不能被选中', () => {
    const onValueChange = renderSelect();
    fireEvent.click(screen.getByTestId('member-select'));
    fireEvent.click(screen.getByRole('radio', { name: '禁用项' }));
    expect(onValueChange).not.toHaveBeenCalled();
  });
});

describe('NatureSelect', () => {
  test('先展示常用性格，搜索能直达全部性格', () => {
    const onValueChange = vi.fn();
    const firstPrimary = targetNaturePool[0].name;
    render(
      <NatureSelect
        label="性格"
        value=""
        onValueChange={onValueChange}
        testId="nature-trigger"
        menuTestId="nature-menu"
        optionTestId={(value) => `nature-${value || 'any'}`}
      />,
    );
    fireEvent.click(screen.getByTestId('nature-trigger'));
    expect(screen.getByTestId('nature-menu')).toBeInTheDocument();
    expect(screen.getByTestId('nature-any')).toHaveTextContent('不挑');
    expect(screen.getByTestId(`nature-${firstPrimary}`)).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索性格' }), {
      target: { value: '胆' },
    });
    fireEvent.click(screen.getByTestId('nature-胆小'));
    expect(onValueChange).toHaveBeenCalledWith('胆小');
    expect(screen.queryByTestId('nature-menu')).toBeNull();
  });
});

describe('SegmentedControl', () => {
  test('用 aria-pressed 表达互斥视角，禁用项不可点', () => {
    const onValueChange = vi.fn();
    render(
      <SegmentedControl
        label="视图"
        value="a"
        options={OPTIONS}
        onValueChange={onValueChange}
        optionTestId={(value) => `view-${value}`}
      />,
    );
    expect(screen.getByRole('group', { name: '视图' })).toBeTruthy();
    expect(screen.getByTestId('view-a')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('view-b'));
    expect(onValueChange).toHaveBeenCalledWith('b');
    fireEvent.click(screen.getByTestId('view-c'));
    expect(onValueChange).toHaveBeenCalledTimes(1);
  });

  test('选中底色由滑块平移承担：第二个 100%，第三个 200%（禁用项照样算位）', () => {
    const { rerender } = render(
      <SegmentedControl
        label="视图"
        value="b"
        options={OPTIONS}
        onValueChange={() => {}}
        sliderTestId="view-slider"
      />,
    );
    expect(screen.getByTestId('view-slider').style.transform).toBe('translateX(100%)');

    rerender(
      <SegmentedControl
        label="视图"
        value="c"
        options={OPTIONS}
        onValueChange={() => {}}
        sliderTestId="view-slider"
      />,
    );
    expect(screen.getByTestId('view-slider').style.transform).toBe('translateX(200%)');
  });
});

describe('FilterPanel', () => {
  test('折叠与清除只作用于本面板', () => {
    const onOpenChange = vi.fn();
    const onClear = vi.fn();
    const { rerender } = render(
      <FilterPanel
        title="筛选"
        summary="已选：大块头"
        open
        onOpenChange={onOpenChange}
        onClear={onClear}
        testId="filters"
        toggleTestId="filters-toggle"
        clearTestId="filters-clear"
      >
        <p>面板内容</p>
      </FilterPanel>,
    );
    expect(screen.getByTestId('filters')).toHaveTextContent('已选：大块头');
    expect(screen.getByText('面板内容')).toBeTruthy();
    fireEvent.click(screen.getByTestId('filters-toggle'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByTestId('filters-clear'));
    expect(onClear).toHaveBeenCalled();

    rerender(
      <FilterPanel title="筛选" open={false} onOpenChange={onOpenChange}>
        <p>面板内容</p>
      </FilterPanel>,
    );
    expect(screen.queryByText('面板内容')).toBeNull();
  });
});

describe('Button', () => {
  test('忙碌态实际禁用并播报', () => {
    render(<Button busy>提交</Button>);
    const button = screen.getByRole('button');
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('处理中…');
    expect(button).toHaveAttribute('aria-busy', 'true');
  });
});

describe('ScopeSummary', () => {
  test('主语、条件、来源时间与编辑动作都在', () => {
    const onEdit = vi.fn();
    render(
      <ScopeSummary
        scope="我的母本达标条件"
        criteria="大块头 / 小不点 · ±100dB"
        sourceTime="10/24 12:00"
        onEdit={onEdit}
      />,
    );
    const root = screen.getByText('我的母本达标条件').parentElement!;
    expect(root).toHaveTextContent('大块头 / 小不点');
    expect(root).toHaveTextContent('数据：10/24 12:00');
    fireEvent.click(screen.getByRole('button', { name: '调整' }));
    expect(onEdit).toHaveBeenCalled();
  });
});

function ModalHarness({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
    onClose();
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        打开弹层
      </button>
      <ModalSurface
        open={open}
        title="设置"
        onClose={close}
        testId="modal"
        closeTestId="modal-close"
        footer={<button type="button">保存</button>}
      >
        <button type="button">内容甲</button>
        <button type="button">内容乙</button>
      </ModalSurface>
    </>
  );
}

describe('ModalSurface', () => {
  test('打开聚焦内部并锁滚动；Esc 关闭并返焦', async () => {
    render(<ModalHarness />);
    const trigger = screen.getByRole('button', { name: '打开弹层' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: '设置' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe('');
  });

  test('Tab / Shift+Tab 在弹层内循环，不漏到背景', async () => {
    render(<ModalHarness />);
    fireEvent.click(screen.getByRole('button', { name: '打开弹层' }));
    const dialog = screen.getByRole('dialog', { name: '设置' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    const closeButton = screen.getByRole('button', { name: '关闭' });
    const save = screen.getByRole('button', { name: '保存' });

    save.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);

    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(save);
  });
});

describe('StateNotice', () => {
  test('失败用 alert 播报，完成用 status，且都带文字', () => {
    const { rerender } = render(<StateNotice kind="error" title="导入失败" description="网络异常" />);
    expect(screen.getByRole('alert')).toHaveTextContent('导入失败');
    expect(screen.getByRole('alert')).toHaveTextContent('网络异常');

    rerender(<StateNotice kind="complete" title="已全部收集" />);
    expect(screen.getByRole('status')).toHaveTextContent('已全部收集');
  });
});
