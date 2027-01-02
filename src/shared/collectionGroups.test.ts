import { describe, expect, test } from 'vitest';
import {
  DEMAND_LIMIT_PER_ACCOUNT,
  DEMAND_LIMIT_PER_GROUP,
  DEMAND_LIMIT_PER_MEMBER_CAP,
  demandLimitPerMember,
  TARGET_GRADES,
  isTargetGrade,
  isTargetGradeForMode,
  isValidStudTarget,
  type StudTargetConfig,
} from './collectionGroups';

describe('需求额度（2026-11-06 翻倍）', () => {
  test('每个账号 10 条，多号累加', () => {
    expect(DEMAND_LIMIT_PER_ACCOUNT).toBe(10);
    expect(demandLimitPerMember(1)).toBe(10);
    expect(demandLimitPerMember(3)).toBe(30);
  });

  test('单成员上限 40 条', () => {
    expect(DEMAND_LIMIT_PER_MEMBER_CAP).toBe(40);
    expect(demandLimitPerMember(5)).toBe(40);
    expect(demandLimitPerMember(99)).toBe(40);
  });

  test('账号数缺失按 1 算；小组总量上限 400', () => {
    expect(demandLimitPerMember(0)).toBe(10);
    expect(demandLimitPerMember(Number.NaN)).toBe(10);
    expect(DEMAND_LIMIT_PER_GROUP).toBe(400);
  });
});

describe('单牌档位契约（2026-12-28 修复）', () => {
  const SINGLE_MEDALS = ['大块头', '小不点', '婉转声', '+100', '粗嗓门', '-100'] as const;
  const COMBO_GRADES = ['大婉', '小婉', '大粗', '小粗'] as const;

  const studTarget = (mode: StudTargetConfig['mode'], grade: string): StudTargetConfig => ({
    kind: 'stud',
    mode,
    catalogVersion: 'v1',
    slots: [{ groupId: 2, natureId: 1, natureName: '固执', grade: grade as StudTargetConfig['slots'][number]['grade'] }],
  });

  test('TARGET_GRADES 包含 4 个双牌档位与 6 个单奖牌档位', () => {
    for (const grade of [...COMBO_GRADES, ...SINGLE_MEDALS]) {
      expect(TARGET_GRADES).toContain(grade);
      expect(isTargetGrade(grade)).toBe(true);
    }
    expect(isTargetGrade('未知档位')).toBe(false);
  });

  test('单牌种公组的 6 种单奖牌槽位全部通过校验', () => {
    for (const grade of SINGLE_MEDALS) {
      expect(isTargetGradeForMode(grade, 'single')).toBe(true);
      expect(isValidStudTarget(studTarget('single', grade))).toBe(true);
    }
  });

  test('按模式分级校验，不把单牌/双牌档位混用（不削弱既有校验）', () => {
    for (const grade of COMBO_GRADES) {
      expect(isTargetGradeForMode(grade, 'medal')).toBe(true);
      expect(isTargetGradeForMode(grade, 'perfect')).toBe(true);
      expect(isTargetGradeForMode(grade, 'single')).toBe(false);
      expect(isValidStudTarget(studTarget('single', grade))).toBe(false);
    }
    for (const grade of SINGLE_MEDALS) {
      expect(isTargetGradeForMode(grade, 'medal')).toBe(false);
      expect(isTargetGradeForMode(grade, 'perfect')).toBe(false);
      expect(isValidStudTarget(studTarget('medal', grade))).toBe(false);
      expect(isValidStudTarget(studTarget('perfect', grade))).toBe(false);
    }
  });
});
