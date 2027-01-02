import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { SeasonEncounter } from '../collector/captureProgress';
import { getBattleTarget, resetBattleTargetForTest, setBattleTarget } from '../collector/battleTargetStore';
import { resetNearbyTargetsForTest, setNearbyTargets } from '../nearby/nearbyTargetStore';
import { NearbyBattleCard } from './NearbyBattleCard';

const encounter: SeasonEncounter = {
  guardName: '龙棋士',
  rewardPetId: 3011,
  rewardName: '恶魔狼',
  level: 41,
  natureId: 4,
  natureConfirmed: true,
  nature: '勇敢',
  gender: '公',
  height: 180,
  weight: 82000,
  heightPct: 45,
  weightPct: 30,
  voiceDb: 14,
};

const openEditor = () => fireEvent.click(screen.getByTestId('battle-target-toggle'));

beforeEach(() => {
  window.localStorage.clear();
  resetBattleTargetForTest();
  resetNearbyTargetsForTest();
});

describe('赛季奇遇主角卡（NearbyBattleCard）', () => {
  test('无战斗时呈现优雅空态「等待进入赛季奇遇战…」，目标设置默认收起', () => {
    render(<NearbyBattleCard encounter={null} />);
    const card = screen.getByTestId('nearby-battle-card');
    expect(card.getAttribute('data-has-encounter')).toBe('false');
    expect(screen.getByTestId('battle-encounter-idle').textContent).toContain('等待进入赛季奇遇战…');
    expect(screen.getByTestId('battle-encounter-idle').textContent).toContain('未设筛选目标');
    expect(screen.queryByTestId('battle-encounter-detail')).toBeNull();
    expect(screen.queryByTestId('battle-target-editor')).toBeNull();

    openEditor();
    expect(screen.getByTestId('battle-target-editor')).toBeTruthy();
  });

  test('传入 onOpenSettings 时点击目标设置回调外层统一抽屉，不展开内嵌编辑器', () => {
    const onOpenSettings = vi.fn();
    render(<NearbyBattleCard encounter={null} onOpenSettings={onOpenSettings} />);
    fireEvent.click(screen.getByTestId('battle-target-toggle'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('battle-target-editor')).toBeNull();
  });

  test('有奇遇战时呈现三段收藏级布局：顶区身份、中区徽章带、底区三格数据', () => {
    render(<NearbyBattleCard encounter={encounter} />);
    const identity = screen.getByTestId('battle-encounter-identity');
    expect(identity.textContent).toContain('恶魔狼');
    expect(identity.textContent).toContain('公');
    expect(identity.textContent).toContain('Lv41');
    expect(identity.textContent).toContain('守卫 龙棋士');

    const metrics = screen.getByTestId('battle-encounter-metrics');
    expect(metrics.textContent).toContain('勇敢');
    expect(metrics.textContent).toContain('高45%');
    expect(metrics.textContent).toContain('重30%');
    expect(metrics.textContent).toContain('1.80m · 82.00kg');
    expect(screen.getByTestId('battle-encounter-voice').textContent).toBe('+14 dB');
  });

  test('完整支持负分贝显示（如 -13 dB）与高分贝声音徽章', () => {
    render(<NearbyBattleCard encounter={{ ...encounter, voiceDb: -13 }} />);
    expect(screen.getByTestId('battle-encounter-voice').textContent).toBe('-13 dB');
  });

  test('完整支持 S6 三守卫：1659 酸涩=污染、1660 奇妙=奇异、1662 美好=普通或异色', () => {
    const { rerender } = render(
      <NearbyBattleCard
        encounter={{ ...encounter, guardName: '酸涩的记忆', rewardName: '恶魔狼' }}
      />,
    );
    expect(screen.getByTestId('battle-encounter-badge-pollution').textContent).toBe('污染');

    rerender(
      <NearbyBattleCard
        encounter={{ ...encounter, guardName: '奇妙的记忆', rewardName: '水蓝蓝' }}
      />,
    );
    expect(screen.getByTestId('battle-encounter-badge-exotic').textContent).toBe('奇异');

    rerender(
      <NearbyBattleCard
        encounter={{ ...encounter, guardName: '美好的记忆', rewardName: '喵喵', kinds: [] }}
      />,
    );
    expect(screen.getByTestId('battle-encounter-badge-normal').textContent).toBe('普通个体');
    expect(screen.queryByTestId('battle-encounter-badge-shiny')).toBeNull();

    rerender(
      <NearbyBattleCard
        encounter={{ ...encounter, guardName: '美好的记忆', rewardName: '喵喵', kinds: ['shiny'] }}
      />,
    );
    expect(screen.getByTestId('battle-encounter-badge-shiny').textContent).toBe('异色');
  });

  test('兼容 encounter.kinds 与高分贝声音：中区亮出异色/污染/奇异/炫彩/体型/声音徽章', () => {
    const rareEncounter: SeasonEncounter = {
      ...encounter,
      voiceDb: 100,
      kinds: ['colorful', 'shiny', 'exotic', 'pollution', 'big'],
    };
    render(<NearbyBattleCard encounter={rareEncounter} />);

    expect(screen.getByTestId('battle-encounter-badge-colorful').textContent).toBe('炫彩');
    expect(screen.getByTestId('battle-encounter-badge-shiny').textContent).toBe('异色');
    expect(screen.getByTestId('battle-encounter-badge-exotic').textContent).toBe('奇异');
    expect(screen.getByTestId('battle-encounter-badge-pollution').textContent).toBe('污染');
    expect(screen.getByTestId('battle-encounter-badge-big').textContent).toBe('大块头');
    expect(screen.getByTestId('battle-encounter-badge-high').textContent).toBe('婉转声');
  });

  test('还没拿到真实 petId 时不猜精灵名，显示守卫名', () => {
    render(<NearbyBattleCard encounter={{ ...encounter, rewardPetId: null, rewardName: '' }} />);
    const identity = screen.getByTestId('battle-encounter-identity');
    expect(identity.textContent).toContain('龙棋士');
    expect(identity.textContent).toContain('捕获后确认精灵');
  });

  test('近期历史遭遇收在下方轻量化条带中，点击可回看并可返回当前', () => {
    const oldEncounter: SeasonEncounter = {
      ...encounter,
      guardName: '奇妙的记忆',
      rewardName: '火花',
      level: 33,
      voiceDb: -13,
    };
    render(
      <NearbyBattleCard
        encounter={encounter}
        history={[{ id: 'h1', encounter: oldEncounter, seenAt: Date.now() - 60_000 }]}
      />,
    );
    const historyBox = screen.getByTestId('battle-encounter-history');
    expect(historyBox.textContent).toContain('火花');
    fireEvent.click(screen.getByRole('button', { name: /火花/ }));
    expect(screen.getByTestId('battle-encounter-identity').textContent).toContain('火花');
    expect(screen.getByTestId('battle-encounter-voice').textContent).toBe('-13 dB');
    fireEvent.click(screen.getByRole('button', { name: /返回当前/ }));
    expect(screen.getByTestId('battle-encounter-identity').textContent).toContain('恶魔狼');
  });

  test('没设目标时，有奇遇也不给命中/未命中标签', () => {
    render(<NearbyBattleCard encounter={encounter} />);
    expect(screen.queryByTestId('battle-target-hit')).toBeNull();
    expect(screen.queryByTestId('battle-target-miss')).toBeNull();
  });

  test('设了目标未命中显示「未命中」，命中显示「命中目标」', () => {
    render(<NearbyBattleCard encounter={encounter} />);
    openEditor();
    fireEvent.click(screen.getByTestId('battle-target-nature'));
    fireEvent.click(screen.getByTestId('battle-target-nature-胆小'));
    expect(screen.getByTestId('battle-target-miss')).toBeTruthy();

    fireEvent.click(screen.getByTestId('battle-target-nature'));
    fireEvent.click(screen.getByTestId('battle-target-nature-勇敢'));
    expect(screen.getByTestId('battle-target-hit')).toBeTruthy();
  });

  test('在卡上选目标会写入 store：性格（多选）+ 声音（多选）+ 匹配方式', () => {
    render(<NearbyBattleCard encounter={encounter} />);
    openEditor();
    fireEvent.click(screen.getByTestId('battle-target-nature'));
    fireEvent.click(screen.getByTestId('battle-target-nature-勇敢'));
    fireEvent.click(screen.getByTestId('battle-target-nature-胆小'));
    fireEvent.click(screen.getByTestId('battle-target-voice'));
    fireEvent.click(screen.getByTestId('battle-target-voice-婉转声'));
    fireEvent.click(screen.getByRole('button', { name: '全部满足' }));

    expect(getBattleTarget().natures).toEqual(['勇敢', '胆小']);
    expect(getBattleTarget().voices).toEqual(['婉转声']);
    expect(getBattleTarget().mode).toBe('all');
  });

  test('声音目标有婉转声 / 粗嗓门与 ±100 四档，选 +100 后按 100dB 判定', () => {
    render(<NearbyBattleCard encounter={{ ...encounter, voiceDb: 96 }} />);
    openEditor();
    fireEvent.click(screen.getByTestId('battle-target-voice'));
    fireEvent.click(screen.getByTestId('battle-target-voice-+100'));
    expect(getBattleTarget().voices).toEqual(['+100']);
    expect(screen.getByTestId('battle-target-miss')).toBeTruthy();
  });

  test('声音多选：勾 ±100 两档，命中其中一档即算命中', () => {
    render(<NearbyBattleCard encounter={{ ...encounter, voiceDb: -100 }} />);
    openEditor();
    fireEvent.click(screen.getByTestId('battle-target-voice'));
    fireEvent.click(screen.getByTestId('battle-target-voice-+100'));
    fireEvent.click(screen.getByTestId('battle-target-voice--100'));
    expect(getBattleTarget().voices).toEqual(['+100', '-100']);
    expect(screen.getByTestId('battle-target-hit')).toBeTruthy();
  });

  test('切换匹配方式改变命中判定（any 命中其一 / all 全都满足才算）', () => {
    render(<NearbyBattleCard encounter={encounter} />);
    openEditor();
    fireEvent.click(screen.getByTestId('battle-target-nature'));
    fireEvent.click(screen.getByTestId('battle-target-nature-勇敢'));
    fireEvent.click(screen.getByTestId('battle-target-voice'));
    fireEvent.click(screen.getByTestId('battle-target-voice-婉转声'));
    expect(screen.getByTestId('battle-target-hit')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '全部满足' }));
    expect(screen.getByTestId('battle-target-miss')).toBeTruthy();
  });

  for (const voiceDb of [100, -100] as const) {
    test(`声音 ${voiceDb}dB 在无目标 / 蹲守其他精灵 / 属性不匹配时始终强提醒命中`, () => {
      const { rerender } = render(<NearbyBattleCard encounter={{ ...encounter, voiceDb }} />);
      expect(screen.getByTestId('battle-target-hit')).toBeTruthy();

      act(() => { setNearbyTargets([9999]); });
      rerender(<NearbyBattleCard encounter={{ ...encounter, voiceDb }} />);
      expect(screen.getByTestId('battle-target-hit')).toBeTruthy();

      act(() => { setBattleTarget({ natures: ['胆小'], gender: '母', bodies: ['big'], mode: 'all' }); });
      rerender(<NearbyBattleCard encounter={{ ...encounter, voiceDb }} />);
      expect(screen.getByTestId('battle-target-hit')).toBeTruthy();
    });
  }
});
