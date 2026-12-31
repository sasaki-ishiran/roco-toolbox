import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ALL_EGG_GROUP_IDS, type CoverageFilter } from '../domain/coverageTargets';
import { CoverageFilterBar } from './CoverageFilterBar';
import { resetCoverageFilter, setTargetGrade } from './coverageFilterStore';
import { setTargetMode } from './targetModeStore';
import { resetShinyTargetForTest } from './shinyTargetStore';

const allGroups = (): CoverageFilter => ({
  groupIds: [...ALL_EGG_GROUP_IDS],
  naturesByGroup: {},
  grades: ['大婉'],
  natureMode: 'recommended',
  customNatures: [],
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  resetCoverageFilter();
  resetShinyTargetForTest();
});

describe('CoverageFilterBar 蛋组明细折叠（2026-12-22 AC-EXP）', () => {
  test('种公奖牌显示传入的真实数量，异色开关与单牌/双牌/满分双牌同行', () => {
    window.localStorage.clear();
    setTargetMode('medal');
    resetCoverageFilter();
    setTargetGrade('大婉');
    render(
      <CoverageFilterBar
        filter={allGroups()}
        onToggleGroup={vi.fn()}
        counts={{ 大婉: 4, 大粗: 1, 小婉: 0, 小粗: 2 }}
      />,
    );
    expect(screen.getByTestId('coverage-target-count-大婉')).toHaveTextContent('4');
    expect(screen.getByTestId('coverage-target-count-大粗')).toHaveTextContent('1');
    expect(screen.getByTestId('coverage-target-count-小婉')).toHaveTextContent('0');
    expect(screen.getByTestId('coverage-target-count-小粗')).toHaveTextContent('2');
    const modeGroup = screen.getByRole('group', { name: '种公目标模式' });
    const toggle = screen.getByTestId('collection-shiny-toggle');
    expect(modeGroup.parentElement).toBe(toggle.parentElement);
    expect(modeGroup.parentElement).toHaveClass('flex');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  test('蛋组明细由 roco-collapse-body > roco-collapse-inner 两层包裹，data-open / aria-hidden / aria-expanded 同步', () => {
    window.localStorage.clear();
    setTargetMode('perfect');
    resetCoverageFilter();
    setTargetGrade('大婉');
    const onToggleGroup = vi.fn();
    render(<CoverageFilterBar filter={allGroups()} onToggleGroup={onToggleGroup} />);

    const toggle = screen.getByTestId('coverage-groups-toggle');
    const firstChip = screen.getByTestId(`coverage-group-${ALL_EGG_GROUP_IDS[0]}`);
    const inner = firstChip.parentElement!;
    expect(inner).toHaveClass('roco-collapse-inner', 'flex', 'flex-wrap', 'gap-1.5');
    expect(inner.children).toHaveLength(ALL_EGG_GROUP_IDS.length);
    const body = inner.parentElement!;
    expect(body).toHaveClass('roco-collapse-body', 'mt-1');
    // 布局/视觉类挪到内层，外层只留 grid 过渡与间距
    expect(body).not.toHaveClass('flex');
    expect(body).not.toHaveClass('flex-wrap');
    expect(body).toHaveAttribute('data-open', 'false');
    expect(body).toHaveAttribute('aria-hidden', 'true');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(toggle);
    expect(body).toHaveAttribute('data-open', 'true');
    expect(body).toHaveAttribute('aria-hidden', 'false');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // 展开态点蛋组按钮仍按原回调工作
    fireEvent.click(firstChip);
    expect(onToggleGroup).toHaveBeenCalledWith(ALL_EGG_GROUP_IDS[0]);

    fireEvent.click(toggle);
    expect(body).toHaveAttribute('data-open', 'false');
    expect(body).toHaveAttribute('aria-hidden', 'true');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
