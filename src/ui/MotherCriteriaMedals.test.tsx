import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test } from 'vitest';
import { DEFAULT_MOTHER_CRITERIA } from '../domain/motherCriteria';
import { setMotherCriteria } from './motherCriteriaStore';
import { getCoverageFilter, setTargetGrade } from './coverageFilterStore';
import { setTargetMode } from './targetModeStore';
import { MotherCriteriaMedals } from './MotherCriteriaMedals';
import { resetShinyTargetForTest } from './shinyTargetStore';

beforeEach(() => {
  resetShinyTargetForTest();
  setTargetMode('perfect');
  setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA });
  setTargetGrade('大婉');
});

/**
 * 2026-12-02 用户口径：母本与看板**共用同一档奖牌**（`coverageFilter.grades`），
 * 并且奖牌不允许取消：点已选中的保持选中。
 */
describe('MotherCriteriaMedals', () => {
  test('奖牌右上角显示真实数量，异色开关与单牌/双牌/满分双牌同行', () => {
    render(
      <MotherCriteriaMedals
        testIdPrefix="mother-criteria"
        counts={{ 大婉: 3, 大粗: 0, 小婉: 1, 小粗: 2 }}
      />,
    );
    expect(screen.getByTestId('mother-criteria-count-大婉')).toHaveTextContent('3');
    expect(screen.getByTestId('mother-criteria-count-大粗')).toHaveTextContent('0');
    expect(screen.getByTestId('mother-criteria-count-小婉')).toHaveTextContent('1');
    const xiaocuBadge = screen.getByTestId('mother-criteria-count-小粗');
    expect(xiaocuBadge).toHaveTextContent('2');
    // 数字角标锚定在奖牌按钮右上角（不紧贴图标遮挡奖牌主体）
    expect(xiaocuBadge.parentElement).toBe(screen.getByTestId('mother-criteria-grade-小粗'));
    expect(xiaocuBadge).toHaveClass('right-0.5', 'top-0.5');

    // 异色按钮与目标模式分段同处一行（同一 flex 容器的直接子元素）
    const modeGroup = screen.getByRole('group', { name: '母本达标模式' });
    const toggle = screen.getByTestId('collection-shiny-toggle');
    expect(modeGroup.parentElement).toBe(toggle.parentElement);
    expect(modeGroup.parentElement).toHaveClass('flex');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  test('与看板共用四种组合奖牌，强制单选且不会清空', () => {
    render(<MotherCriteriaMedals testIdPrefix="mother-criteria" />);

    expect(screen.getByRole('group', { name: '母本达标奖牌组合' })).toHaveClass('grid-cols-4');
    expect(screen.queryByText('体型（空 = 不限）')).toBeNull();
    expect(screen.queryByText('声音（空 = 不限）')).toBeNull();
    expect(screen.getByTestId('mother-criteria-grade-大婉')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    for (const grade of ['大粗', '小婉', '小粗']) {
      expect(screen.getByTestId(`mother-criteria-grade-${grade}`)).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    }

    // 点一个 = 换过去，不累加，且直接写共享档位（看板同步变）
    fireEvent.click(screen.getByTestId('mother-criteria-grade-小粗'));
    expect(getCoverageFilter().grades).toEqual(['小粗']);
    expect(screen.getByTestId('mother-criteria-grade-小粗')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('mother-criteria-grade-大婉')).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    // 再点已选中的那个 = 保持选中，不清空
    fireEvent.click(screen.getByTestId('mother-criteria-grade-小粗'));
    expect(getCoverageFilter().grades).toEqual(['小粗']);
    expect(screen.getByTestId('mother-criteria-grade-小粗')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('显示共享档位：母本旧数据里那份不再顶掉它', () => {
    setTargetGrade('大粗');
    setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA, grades: ['小婉'] });
    render(<MotherCriteriaMedals testIdPrefix="mother-criteria" />);

    expect(screen.getByTestId('mother-criteria-grade-大粗')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('mother-criteria-grade-小婉')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  test('旧数据的多选组合不再生效，只显示共享的那一档', () => {
    setTargetGrade('小粗');
    setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA, grades: ['小婉', '大粗'] });
    render(<MotherCriteriaMedals testIdPrefix="mother-criteria" />);

    expect(screen.getByTestId('mother-criteria-grade-小粗')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('mother-criteria-grade-小婉')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  test('切换满分 / 双牌只改模式，不改已选档位', () => {
    render(<MotherCriteriaMedals testIdPrefix="mother-criteria" />);
    fireEvent.click(screen.getByTestId('mother-criteria-grade-大粗'));
    fireEvent.click(screen.getByTestId('mother-criteria-mode-medal'));

    expect(getCoverageFilter().grades).toEqual(['大粗']);
    expect(
      screen.getByTestId('mother-criteria-grade-大婉').querySelectorAll('img')[1],
    ).toHaveAttribute('src', '/ui/medals/1026.png');
  });
});
