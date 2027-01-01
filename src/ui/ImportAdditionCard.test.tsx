import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { ImportAdditionCard } from './ImportAdditionCard';
import { getExpandedResult, toggleExpandedResult } from './additionCardStore';
import { resetLastImportForTest, setLastImportResult } from '../storage/lastImportStore';
import type { AccountImportResult } from '../domain/importDiff';

const results: AccountImportResult[] = [
  { accountName: '测试甲', accountKey: 'uid:1', isFirstImport: false, studs: [], mothers: [] },
];

afterEach(() => {
  cleanup();
  const expanded = getExpandedResult();
  if (expanded) toggleExpandedResult(expanded);
  resetLastImportForTest();
});

test('本次新增折叠走 roco-collapse-body：常驻 DOM，data-open / aria-hidden 随开合切换', () => {
  setLastImportResult(results);
  render(<ImportAdditionCard />);
  const empty = screen.getByTestId('import-result-empty');
  // 2026-12-22 AC-EXP：外层 roco-collapse-body 只承担 grid 过渡，内层 roco-collapse-inner 负责裁切
  const inner = empty.parentElement!;
  expect(inner).toHaveClass('roco-collapse-inner');
  const body = inner.parentElement!;
  expect(body).toHaveClass('roco-collapse-body');
  expect(body).toHaveAttribute('data-open', 'false');
  expect(body).toHaveAttribute('aria-hidden', 'true');
  const dismiss = screen.getByTestId('import-result-dismiss');
  expect(dismiss).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(dismiss);
  expect(body).toHaveAttribute('data-open', 'true');
  expect(body).toHaveAttribute('aria-hidden', 'false');
  expect(dismiss).toHaveAttribute('aria-expanded', 'true');

  fireEvent.click(dismiss);
  // 收起不是卸载：同一节点留着，由 grid 行 1fr→0fr + visibility 过渡表达收起
  expect(screen.getByTestId('import-result-empty')).toBe(empty);
  expect(body).toHaveAttribute('data-open', 'false');
  expect(body).toHaveAttribute('aria-hidden', 'true');
  expect(dismiss).toHaveAttribute('aria-expanded', 'false');

  fireEvent.click(dismiss);
  expect(body).toHaveAttribute('data-open', 'true');
  expect(body).toHaveAttribute('aria-hidden', 'false');
});

test('本次新增有明细时同样由 roco-collapse-inner 包裹账号块', () => {
  setLastImportResult([
    {
      ...results[0],
      studs: [
        {
          studClass: '大婉',
          pets: [
            {
              label: '测试精灵',
              nature: '固执',
              groupLabels: [],
              voiceDb: 100,
              box: '盒子01 第1位',
            } as never,
          ],
        },
      ],
    },
  ]);
  render(<ImportAdditionCard />);
  const account = screen.getByTestId('import-result-account');
  const list = account.parentElement!;
  expect(list).toHaveClass('mt-2', 'space-y-3');
  const wrap = list.parentElement!;
  expect(wrap).toHaveClass('roco-collapse-inner');
  expect(wrap.parentElement).toHaveClass('roco-collapse-body');
  expect(wrap.parentElement).toHaveAttribute('data-open', 'false');
  expect(screen.getByRole('heading')).toHaveTextContent('本次新增 1 只');
  expect(screen.getByRole('heading')).toHaveTextContent('全部导入账号 · 不限异色');
  fireEvent.click(screen.getByTestId('import-result-dismiss'));
  expect(wrap.parentElement).toHaveAttribute('data-open', 'true');
  expect(account).toHaveTextContent('测试精灵');
});
