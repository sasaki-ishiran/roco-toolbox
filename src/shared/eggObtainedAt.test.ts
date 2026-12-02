import { expect, test } from 'vitest';
import { obtainedAtOf } from './eggObtainedAt';

test('获得时间只接受可解析的时间串，空串 / 空白 / 数字 / 坏值都当作没有', () => {
  expect(obtainedAtOf(' 2026-08-22T09:01:40.000Z ')).toBe('2026-08-22T09:01:40.000Z');
  expect(obtainedAtOf('2026-08-22')).toBe('2026-08-22');
  expect(obtainedAtOf('')).toBeUndefined();
  expect(obtainedAtOf('   ')).toBeUndefined();
  expect(obtainedAtOf(1787389300)).toBeUndefined();
  expect(obtainedAtOf('不是时间')).toBeUndefined();
  expect(obtainedAtOf('x'.repeat(41))).toBeUndefined();
});
