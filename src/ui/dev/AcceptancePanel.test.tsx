import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import rawChecklist from '../../data/acceptanceChecklist.json';
import AcceptancePanel, {
  acceptanceStorageKey,
  buildAcceptanceReport,
  type AcceptanceChecklistItem,
} from './AcceptancePanel';

const items = rawChecklist.items as AcceptanceChecklistItem[];
const total = items.length;
const firstItem = items[0]!;
const secondItem = items[1]!;
const thirdItem = items[2];
const groups = [...new Set(items.map((item) => item.group))];

beforeEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('AcceptancePanel', () => {
  test('默认收起为左下角胶囊，点击展开后再点收起', () => {
    render(<AcceptancePanel />);

    const capsule = screen.getByTestId('acceptance-capsule');
    expect(capsule).toHaveTextContent(`✓ 验收 0/${total}`);
    expect(screen.queryByTestId('acceptance-panel')).toBeNull();

    fireEvent.click(capsule);

    expect(screen.getByTestId('acceptance-panel')).toBeInTheDocument();
    expect(screen.getByTestId('acceptance-progress')).toHaveAttribute('aria-valuenow', '0');
    expect(screen.getByText(`通过 0 / 问题 0 / 共 ${total}`)).toBeInTheDocument();
    for (const group of groups) {
      expect(screen.getByText(group)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByTestId('acceptance-collapse'));

    expect(screen.queryByTestId('acceptance-panel')).toBeNull();
    expect(screen.getByTestId('acceptance-capsule')).toHaveTextContent(`✓ 验收 0/${total}`);
  });

  test('标记通过/问题与备注会持久化，重新打开后恢复', () => {
    const view = render(<AcceptancePanel />);
    fireEvent.click(screen.getByTestId('acceptance-capsule'));

    fireEvent.click(screen.getByTestId(`acceptance-pass-${firstItem.id}`));
    expect(screen.getByTestId(`acceptance-pass-${firstItem.id}`)).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId(`acceptance-issue-${secondItem.id}`));
    const note = screen.getByTestId(`acceptance-note-${secondItem.id}`);
    fireEvent.change(note, { target: { value: '翻月后色卡缺失' } });

    expect(screen.getByText(`通过 1 / 问题 1 / 共 ${total}`)).toBeInTheDocument();
    expect(screen.getByTestId('acceptance-progress')).toHaveAttribute('aria-valuenow', '2');

    const stored = JSON.parse(window.localStorage.getItem(acceptanceStorageKey()) ?? '{}') as Record<
      string,
      { status: string; note?: string }
    >;
    expect(stored[firstItem.id]).toEqual({ status: 'pass' });
    expect(stored[secondItem.id]).toEqual({ status: 'issue', note: '翻月后色卡缺失' });

    view.unmount();
    render(<AcceptancePanel />);

    expect(screen.getByTestId('acceptance-capsule')).toHaveTextContent(`✓ 验收 2/${total}`);
    fireEvent.click(screen.getByTestId('acceptance-capsule'));
    expect(screen.getByTestId(`acceptance-pass-${firstItem.id}`)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId(`acceptance-issue-${secondItem.id}`)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId(`acceptance-note-${secondItem.id}`)).toHaveValue('翻月后色卡缺失');
  });

  test('重置清空标记与备注', () => {
    render(<AcceptancePanel />);
    fireEvent.click(screen.getByTestId('acceptance-capsule'));
    fireEvent.click(screen.getByTestId(`acceptance-pass-${firstItem.id}`));
    fireEvent.click(screen.getByTestId(`acceptance-issue-${secondItem.id}`));
    fireEvent.change(screen.getByTestId(`acceptance-note-${secondItem.id}`), {
      target: { value: '待修' },
    });

    fireEvent.click(screen.getByTestId('acceptance-reset'));

    expect(screen.getByText(`通过 0 / 问题 0 / 共 ${total}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`acceptance-note-${secondItem.id}`)).toBeNull();
    expect(window.localStorage.getItem(acceptanceStorageKey())).toBe('{}');
  });

  test('点击直达按条目的 nav 触发 onNavigate', () => {
    const onNavigate = vi.fn();
    render(<AcceptancePanel onNavigate={onNavigate} />);
    fireEvent.click(screen.getByTestId('acceptance-capsule'));

    for (const item of items) {
      fireEvent.click(screen.getByTestId(`acceptance-go-${item.id}`));
      expect(onNavigate).toHaveBeenLastCalledWith(item.nav);
    }
    expect(onNavigate).toHaveBeenCalledTimes(total);
  });

  test('胶囊在左下角避让右下角标注按钮，面板 z-index 提顶不被遮住', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/dev/AcceptancePanel.css'), 'utf8');
    const rule = (selector: string) => {
      const start = css.indexOf(`${selector} {`);
      expect(start, `missing ${selector}`).toBeGreaterThanOrEqual(0);
      return css.slice(start, css.indexOf('}', start) + 1);
    };
    const capsule = rule('.acceptance-capsule');
    expect(capsule).toContain('left: 12px');
    expect(capsule).toContain('right: auto');
    expect(capsule).toContain('bottom: calc(74px + env(safe-area-inset-bottom))');
    expect(capsule).toContain('z-index: 2147483001');
    expect(capsule).not.toMatch(/right\s*:\s*12px/);
    const panel = rule('.acceptance-panel');
    expect(panel).toContain('z-index: 2147483002');
  });

  test('验收清单每条均写清入口与具体看点', () => {
    expect(total).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.title.trim().length).toBeGreaterThan(0);
      expect(item.lookFor.trim().length).toBeGreaterThan(10);
      expect(item.nav.page).toBeTruthy();
    }
  });

  test('复制报告写入剪贴板并显示已复制', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    render(<AcceptancePanel />);
    fireEvent.click(screen.getByTestId('acceptance-capsule'));
    fireEvent.click(screen.getByTestId(`acceptance-issue-${secondItem.id}`));
    fireEvent.change(screen.getByTestId(`acceptance-note-${secondItem.id}`), {
      target: { value: '色卡缺失' },
    });

    fireEvent.click(screen.getByTestId('acceptance-copy'));

    await waitFor(() => {
      expect(screen.getByTestId('acceptance-copy')).toHaveTextContent('已复制');
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    const report = writeText.mock.calls[0]?.[0] as string;
    expect(report).toContain(`# 验收清单 ${rawChecklist.version}`);
    expect(report).toContain(`通过 0 / 问题 1 / 共 ${total}`);
    expect(report).toContain(`- [ ] ${secondItem.title} — 有问题：色卡缺失`);
  });
});

describe('buildAcceptanceReport', () => {
  test('按分组输出清爽 Markdown 与状态标记', () => {
    const report = buildAcceptanceReport(items, {
      [firstItem.id]: { status: 'pass' },
      [secondItem.id]: { status: 'issue', note: '色卡缺失' },
    });

    const lines = report.split('\n');
    expect(lines.slice(0, 3)).toEqual([
      `# 验收清单 ${rawChecklist.version}`,
      '',
      `通过 1 / 问题 1 / 共 ${total}`,
    ]);
    expect(report).toContain(`## ${groups[0]}`);
    expect(report).toContain(`- [x] ${firstItem.title}`);
    expect(report).toContain(`- [ ] ${secondItem.title} — 有问题：色卡缺失`);
    if (thirdItem) expect(report).toContain(`- [ ] ${thirdItem.title} — 待验收`);
    for (let i = 1; i < groups.length; i += 1) {
      expect(report.indexOf(`## ${groups[i - 1]}`)).toBeLessThan(report.indexOf(`## ${groups[i]}`));
    }
  });

  test('全部未标记时显示 0/0/总数 与待验收', () => {
    const report = buildAcceptanceReport(items, {});
    expect(report).toContain(`通过 0 / 问题 0 / 共 ${total}`);
    expect(report.match(/— 待验收/g)).toHaveLength(total);
    expect(report).not.toContain('[x]');
  });
});
