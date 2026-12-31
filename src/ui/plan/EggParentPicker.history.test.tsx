import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SpeciesEntry } from '../../domain/types';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { BACK_STACK_STATE_KEY, resetBackStack } from '../historyBackStack';
import { EggParentPicker } from './EggParentPicker';

const species: SpeciesEntry[] = [
  { key: 'sword', gameId: 3001, name: '圣剑侍从', number: '1', eggGroups: [2] },
];
const egg: WorkflowEgg = {
  id: 'e1',
  accountId: 'A',
  gameAccountKey: 'uid:1',
  eggGameId: 3001,
  nature: '',
  body: '大块头',
  voice: 'unknown',
  provenance: 'self-bred',
  confidence: 'unknown',
  kind: 'ordinary',
  status: 'available',
  listed: false,
  location: 'bag',
  labelSource: 'unknown',
};

/**
 * 历史栈 mock：真实 history.state 仍由 jsdom 保存；只替换 push/back 让测试可控。
 * back 同步模拟浏览器：退一条、恢复上一条 state、派发 popstate（测试随后断言没有二次关闭/back）。
 */
function mockHistory() {
  const stack: unknown[] = [window.history.state];
  const push = vi.spyOn(window.history, 'pushState').mockImplementation((state: unknown) => {
    stack.push(state);
    window.history.replaceState(state, '');
  });
  const back = vi.spyOn(window.history, 'back').mockImplementation(() => {
    if (stack.length > 1) stack.pop();
    const previous = stack[stack.length - 1] ?? null;
    window.history.replaceState(previous, '');
    window.dispatchEvent(new PopStateEvent('popstate', { state: previous }));
  });
  return { stack, push, back };
}

function PickerHarness({
  mode = 'pending',
  initialOpen = false,
  onCancel = vi.fn(),
}: {
  mode?: 'pending' | 'detail';
  initialOpen?: boolean;
  onCancel?: () => void;
}) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <>
      <button type="button" data-testid="open-picker" onClick={() => setOpen(true)}>open</button>
      <EggParentPicker
        open={open}
        eggGameId={mode === 'pending' ? 0 : 3001}
        species={species}
        pool={[]}
        {...(mode === 'pending' ? { targetEggs: [egg] } : {})}
        onCancel={() => {
          onCancel();
          setOpen(false);
        }}
        onConfirm={() => setOpen(false)}
      />
    </>
  );
}

function ControlledPicker({ open, onCancel = vi.fn() }: { open: boolean; onCancel?: () => void }) {
  return (
    <EggParentPicker
      open={open}
      eggGameId={3001}
      species={species}
      pool={[]}
      onCancel={onCancel}
      onConfirm={() => undefined}
    />
  );
}

beforeEach(() => {
  resetBackStack();
  window.history.replaceState(null, '');
});

afterEach(() => {
  cleanup();
  resetBackStack();
  vi.restoreAllMocks();
  window.history.replaceState(null, '');
});

test('选择亲本打开时 push 一条带标记的历史（保留原 state 字段），重复渲染仍只 push 一次', () => {
  window.history.replaceState({ keep: 'yes' }, '');
  const { stack, push, back } = mockHistory();
  const view = render(<PickerHarness mode="pending" />);
  expect(push).not.toHaveBeenCalled();

  fireEvent.click(screen.getByTestId('open-picker'));
  expect(push).toHaveBeenCalledTimes(1);
  expect(push.mock.calls[0][0]).toMatchObject({ keep: 'yes', [BACK_STACK_STATE_KEY]: 1 });
  expect(screen.getByTestId('pending-parent-picker')).toBeInTheDocument();
  expect(stack).toHaveLength(2);

  // 同一次打开内的多次渲染（父组件重渲染 / 换 onCancel）不重复 push。
  view.rerender(<PickerHarness mode="pending" onCancel={vi.fn()} />);
  expect(push).toHaveBeenCalledTimes(1);
  expect(back).not.toHaveBeenCalled();
});

test('系统返回：popstate 只关闭选择亲本层，留在待标注页；不调用 history.back()', async () => {
  const { stack, push, back } = mockHistory();
  const onCancel = vi.fn();
  render(<PickerHarness mode="pending" initialOpen onCancel={onCancel} />);
  expect(push).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('pending-parent-picker')).toBeInTheDocument();

  act(() => {
    stack.pop();
    window.history.replaceState(stack[stack.length - 1] ?? null, '');
    window.dispatchEvent(new PopStateEvent('popstate', { state: stack[stack.length - 1] ?? null }));
  });

  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(back).not.toHaveBeenCalled();
  // 2026-12-22：弹层补了 140ms 对称退场，退场结束后才卸载
  await waitFor(() => expect(screen.queryByTestId('pending-parent-picker')).toBeNull());
  expect(stack).toHaveLength(1);
});

test('页面内取消/关闭：清理自己的历史条目一次；popstate 回声不会重复关闭，也不二次 back；可再次打开', async () => {
  const { stack, push, back } = mockHistory();
  const onCancel = vi.fn();
  render(<PickerHarness mode="pending" onCancel={onCancel} />);

  fireEvent.click(screen.getByTestId('open-picker'));
  expect(push).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('pending-parent-picker')).toBeInTheDocument();

  fireEvent.click(screen.getByTestId('pending-picker-close'));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(back).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByTestId('pending-parent-picker')).toBeNull());
  expect(stack).toHaveLength(1);

  // 再次打开：历史深度只回到「页面 + 本层」= 2，不会累积。
  fireEvent.click(screen.getByTestId('open-picker'));
  expect(push).toHaveBeenCalledTimes(2);
  expect(stack).toHaveLength(2);
  fireEvent.click(screen.getByTestId('pending-picker-close'));
  expect(back).toHaveBeenCalledTimes(2);
  expect(stack).toHaveLength(1);
  expect(onCancel).toHaveBeenCalledTimes(2);
});

test('Esc 关闭同样清理自己的历史条目一次', async () => {
  const { stack, push, back } = mockHistory();
  const onCancel = vi.fn();
  render(<PickerHarness mode="pending" initialOpen onCancel={onCancel} />);
  expect(push).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(back).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByTestId('pending-parent-picker')).toBeNull());
  expect(stack).toHaveLength(1);
});

test('父组件把 open 置 false（保存成功/外部关闭）：同样清理一次历史，不调用 onCancel', () => {
  const { stack, push, back } = mockHistory();
  const onCancel = vi.fn();
  const view = render(<ControlledPicker open onCancel={onCancel} />);
  expect(push).toHaveBeenCalledTimes(1);
  expect(stack).toHaveLength(2);

  view.rerender(<ControlledPicker open={false} onCancel={onCancel} />);
  expect(back).toHaveBeenCalledTimes(1);
  expect(onCancel).not.toHaveBeenCalled();
  expect(stack).toHaveLength(1);
});

test('已被系统返回消费的历史条目：父组件随后把 open 置 false 时不再 back', () => {
  const { stack, push, back } = mockHistory();
  const onCancel = vi.fn();
  const view = render(<ControlledPicker open onCancel={onCancel} />);
  expect(push).toHaveBeenCalledTimes(1);

  act(() => {
    stack.pop();
    window.history.replaceState(stack[stack.length - 1] ?? null, '');
    window.dispatchEvent(new PopStateEvent('popstate', { state: stack[stack.length - 1] ?? null }));
  });
  expect(onCancel).toHaveBeenCalledTimes(1);
  view.rerender(<ControlledPicker open={false} onCancel={onCancel} />);
  expect(back).not.toHaveBeenCalled();
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test('蛋详情里的旧选择亲本（非 pending 模式）同样有历史条目；取消后回退一次且不重复关闭', async () => {
  const { stack, push, back } = mockHistory();
  const onCancel = vi.fn();
  render(<PickerHarness mode="detail" initialOpen onCancel={onCancel} />);
  expect(screen.getByTestId('egg-parent-picker')).toBeInTheDocument();
  expect(push).toHaveBeenCalledTimes(1);
  expect(stack).toHaveLength(2);

  fireEvent.click(screen.getByTestId('picker-cancel'));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(back).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByTestId('egg-parent-picker')).toBeNull());
  expect(stack).toHaveLength(1);
});
