import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { NearbyFilterSummary } from './NearbyFilterSummary';
import { resetNearbyFilterForTest, setNearbyFilter } from '../../../nearby/nearbyFilterStore';
import { resetBattleTargetForTest, setBattleTarget } from '../../../collector/battleTargetStore';
import { resetNearbyTargetsForTest, setNearbyTargets } from '../../../nearby/nearbyTargetStore';
import { fitTargetNames } from '../../NearbyAlertSummaryCard';

/**
 * 首页「精灵出现提醒」摘要卡单测：
 * - 只读现有 store，不重做编辑器；
 * - 标题「精灵出现提醒」+ 轻量「调整 ›」（+ 可选收起），告别横线表格与底部通栏大按钮；
 * - 游戏语境字段：显示范围 / 满足方式 / 命中条件 / 目标精灵。
 */
afterEach(() => {
  cleanup();
  resetNearbyFilterForTest();
  resetBattleTargetForTest();
  resetNearbyTargetsForTest();
});

const renderSummary = (targets = 3, onCollapse?: () => void) =>
  render(<NearbyFilterSummary targets={targets} onGoNearby={vi.fn()} onCollapse={onCollapse} />);

describe('精灵出现提醒摘要卡（NearbyFilterSummary）', () => {
  test('目标精灵单行预算：只列放得下的完整名字，后缀「等 N 只」，不出现省略号', () => {
    expect(fitTargetNames(['火焰龙', '小翼龙', '月牙雪熊'], 16)).toBe('火焰龙、小翼龙、月牙雪熊');
    expect(fitTargetNames(['火焰龙', '小翼龙', '月牙雪熊', '阿米亚特'], 16)).toBe('火焰龙、小翼龙 等 4 只');
    const eight = fitTargetNames(['火焰龙', '小翼龙', '月牙雪熊', '阿米亚特', '圣羽翼王', '喵喵', '火花', '雪绒鸟'], 16);
    expect(eight).toContain('等 8 只');
    expect(eight).not.toContain('…');
    expect(eight).not.toContain('...');
    expect(fitTargetNames(['very-long-spirit-name-exceeds-budget'], 16)).toBe('共 1 只');
    expect(fitTargetNames([], 16)).toBe('未指定');
  });

  test('指定精灵：范围写「仅看指定精灵（N 只）」，不出现目标档', () => {
    setNearbyFilter('target');
    renderSummary(3);
    const summary = screen.getByTestId('profile-nearby-summary');
    expect(summary).toHaveTextContent('仅看指定精灵（3 只）');
    expect(summary).not.toHaveTextContent('目标档');
  });

  test('选 1–2 只时直接列精灵名', () => {
    setNearbyFilter('target');
    setNearbyTargets([3001]);
    renderSummary(1);
    const summary = screen.getByTestId('profile-nearby-summary');
    expect(summary).toHaveTextContent('仅看指定精灵（喵喵）');
    expect(screen.getByTestId('profile-nearby-species')).toHaveTextContent('喵喵');
  });

  test('全部档写「全部精灵（稀有优先）」', () => {
    setNearbyFilter('all');
    renderSummary();
    expect(screen.getByTestId('profile-nearby-summary')).toHaveTextContent('全部精灵（稀有优先）');
  });

  test('仅稀有写「仅看稀有」', () => {
    setNearbyFilter('rare');
    renderSummary();
    expect(screen.getByTestId('profile-nearby-summary')).toHaveTextContent('仅看稀有');
  });

  test('标题、轻量「调整 ›」与洛克游戏语境文案（无横线表格与底部大长条按钮）', () => {
    renderSummary(3, vi.fn());
    const summary = screen.getByTestId('profile-nearby-summary');
    expect(summary).toHaveTextContent('精灵出现提醒');
    expect(summary).toHaveTextContent('显示范围');
    expect(summary).toHaveTextContent('目标精灵');
    expect(summary).toHaveTextContent('命中条件');
    expect(summary).toHaveTextContent('满足方式');
    expect(screen.getByTestId('profile-nearby-summary-goto')).toHaveTextContent('调整 ›');
    expect(screen.getByTestId('profile-inline-collapse')).toHaveTextContent('收起');

    // 不再出现旧版文案、横线表格或底部通栏大按钮
    expect(summary).not.toHaveTextContent('遇敌提醒筛选');
    expect(summary).not.toHaveTextContent('精灵名单');
    expect(summary).not.toHaveTextContent('属性条件');
    expect(summary).not.toHaveTextContent('修改提醒筛选');
    expect(summary.querySelector('.divide-y')).toBeNull();
  });

  test('命中条件只列值，用「 · 」连接，不带性格：/ 体型：这类标签', () => {
    setNearbyFilter('target');
    setBattleTarget({
      natures: ['固执'],
      bodies: ['big'],
      voices: ['+100'],
      gender: '公',
      mode: 'any',
    });
    renderSummary();

    const condition = screen.getByTestId('profile-nearby-target');
    expect(condition).toHaveTextContent('固执 · 大块头 · +100 · 公');
    expect(condition).not.toHaveTextContent('性格：');
    expect(condition).not.toHaveTextContent('体型：');
  });

  test('没设目标写「未设置」', () => {
    renderSummary();
    expect(screen.getByTestId('profile-nearby-target')).toHaveTextContent('未设置');
  });

  test('满足方式跟随 mode', () => {
    setBattleTarget({ mode: 'all' });
    renderSummary();
    expect(screen.getByTestId('profile-nearby-mode')).toHaveTextContent('全部满足');
    cleanup();
    setBattleTarget({ mode: 'any' });
    renderSummary();
    expect(screen.getByTestId('profile-nearby-mode')).toHaveTextContent('满足任一');
  });

  test('点击「调整 ›」走 onGoNearby；页面里没有「蹲守」', () => {
    const onGoNearby = vi.fn();
    const { container } = render(<NearbyFilterSummary targets={3} onGoNearby={onGoNearby} />);

    fireEvent.click(screen.getByTestId('profile-nearby-summary-goto'));
    expect(onGoNearby).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain('蹲守');
  });
});
