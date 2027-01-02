import { describe, expect, test } from 'vitest';
import type { PointsEntry } from '../../../domain/market';
import { currentWeekSigninDays } from './PointsActivitySections';

const entry = (id: string, at: number): PointsEntry => ({
  id,
  accountId: 'acc-1',
  delta: 50,
  reason: 'sign-in',
  at,
});

describe('签到日历 · 本周已签天数', () => {
  test('按北京时间的自然周（周一到周日）排列，只标记有签到流水的日期', () => {
    // 2027-01-01 周五 10:00（北京时间）
    const now = Date.parse('2027-01-01T10:00:00+08:00');
    const days = currentWeekSigninDays(now, [
      // 上周日不算本周
      entry('last-week', Date.parse('2026-12-27T23:00:00+08:00')),
      entry('wed', Date.parse('2026-12-30T08:00:00+08:00')),
      entry('fri', Date.parse('2027-01-01T09:00:00+08:00')),
    ]);

    expect(days.map((day) => day.key)).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
    expect(days.map((day) => day.signed)).toEqual([false, false, true, false, true, false, false]);
    expect(days.filter((day) => day.isToday).map((day) => day.key)).toEqual(['2027-01-01']);
  });

  test('周一当天：今天属于新的一周开头，上周的签到不计入', () => {
    // 2027-01-04 周一 00:30（北京时间）
    const now = Date.parse('2027-01-04T00:30:00+08:00');
    const days = currentWeekSigninDays(now, [
      entry('last-sunday', Date.parse('2027-01-03T23:59:00+08:00')),
      entry('monday', Date.parse('2027-01-04T00:10:00+08:00')),
    ]);

    expect(days[0]).toMatchObject({ key: '2027-01-04', isToday: true, signed: true });
    expect(days[6]).toMatchObject({ key: '2027-01-10', isToday: false, signed: false });
    expect(days.filter((day) => day.signed)).toHaveLength(1);
  });
});
