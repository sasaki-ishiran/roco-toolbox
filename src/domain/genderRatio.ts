/**
 * 性别比例门（Rust 域实现，经 rustBridge 调用）。
 *
 * 去 TS 兼容（P1，T-20270101-01）：所有计算走 Rust 桥，无 TS 回退。
 * - `invokeOrThrow` 是唯一桥入口：桥不可用 → RocoBridgeError(op, 'bridge-unavailable')；
 *   桥判不支持（undefined / 显式 { unsupported: true }）→ 'unsupported'；桥自身抛错原样传播。
 * - 结果形状由本模块按各 op 语义校验（genderShareOf / genderFactorOf → number，
 *   canProduceGender / isSkewedGender → boolean），不符 → RocoBridgeError(op, 'invalid-result')。
 * - 入参仍经 genderInput 投影为普通对象 { genderRatio, maleCapable } 后 JSON 序列化传给 Rust。
 *
 * 口径（2026-11-18 用户口径，配窝补全计划）：
 * 图鉴 `genderRatio` 是 10 分制（male + female = 10），5:5 是标准比。
 * 用户确认的三条：
 * 1. 种公路线：**0 公（0:10）和少公（2:8）不参与**；8:2 公多，保留。
 * 2. 母本路线：只排除 **0 母（10:0）**；8:2 母少仍参与，只是概率被稀释。
 * 3. 图鉴缺性别比例的物种按 **5:5** 处理。
 *
 * 「稀释」用相对 1:1 的系数表达：`genderFactorOf` 返回 share / 0.5，
 * 5:5（和缺数据）正好是 1，8:2 出公 1.6、出母 0.4。
 * 排列时用它乘进期望，展示时保留原始的 100% / 60% / 30% 档位概率。
 */
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge.js';
import type { SpeciesEntry } from './types';

export type TargetGender = '公' | '母';

const genderInput = (entry?: SpeciesEntry) => entry && ({ genderRatio: entry.genderRatio, maleCapable: entry.maleCapable });

/** 出某个性别的比例（0~1）。缺 `genderRatio` 的按 5:5。 */
export function genderShareOf(species: SpeciesEntry | undefined, gender: TargetGender): number {
  const result = invokeOrThrow('genderShareOf', [genderInput(species), gender]);
  if (typeof result !== 'number') throw new RocoBridgeError('genderShareOf', 'invalid-result');
  return result;
}

/**
 * 这条路线是否可能产出目标性别。
 * - 种公：出公 > 2/10（0 公与 2:8 少公被排除）
 * - 母本：出母 > 0（10:0 全公被排除）
 */
export function canProduceGender(
  species: SpeciesEntry | undefined,
  gender: TargetGender,
): boolean {
  const result = invokeOrThrow('canProduceGender', [genderInput(species), gender]);
  if (typeof result !== 'boolean') throw new RocoBridgeError('canProduceGender', 'invalid-result');
  return result;
}

/**
 * 性别折算系数（相对 1:1）：5:5 / 缺数据 = 1，8:2 出公 1.6、出母 0.4。
 * 只用于排序与期望值，不改变 100% / 60% / 30% 的档位口径。
 */
export function genderFactorOf(species: SpeciesEntry | undefined, gender: TargetGender): number {
  const result = invokeOrThrow('genderFactorOf', [genderInput(species), gender]);
  if (typeof result !== 'number') throw new RocoBridgeError('genderFactorOf', 'invalid-result');
  return result;
}

/** 是否「非标准比例」，界面据此决定要不要显示折算提示。 */
export function isSkewedGender(species: SpeciesEntry | undefined): boolean {
  const result = invokeOrThrow('isSkewedGender', [genderInput(species)]);
  if (typeof result !== 'boolean') throw new RocoBridgeError('isSkewedGender', 'invalid-result');
  return result;
}
