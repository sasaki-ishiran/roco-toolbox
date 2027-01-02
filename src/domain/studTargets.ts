import { type TargetGrade, type TargetMode } from './petFilters';import type { CoverageSlot } from './studCoverage';
import type { OwnedPet, SpeciesEntry } from './types';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

const TARGET_GRADES: readonly string[] = [
  '大婉', '小婉', '大粗', '小粗',
  '大块头', '小不点', '婉转声', '+100', '粗嗓门', '-100',
];
const isTargetGrade = (value: unknown): value is TargetGrade =>
  typeof value === 'string' && TARGET_GRADES.includes(value);
const isStudPetHits = (value: unknown): value is StudPetHit[] =>
  Array.isArray(value) &&
  value.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as StudPetHit).petIndex === 'number' &&
      ((item as StudPetHit).grade === null || isTargetGrade((item as StudPetHit).grade)) &&
      ((item as StudPetHit).grades === undefined ||
        (Array.isArray((item as StudPetHit).grades) &&
          ((item as StudPetHit).grades?.every(isTargetGrade) ?? true))) &&
      Array.isArray((item as StudPetHit).targets) &&
      (item as StudPetHit).targets.every(
        (target) =>
          typeof target === 'object' &&
          target !== null &&
          typeof target.groupId === 'number' &&
          typeof target.groupLabel === 'string' &&
          typeof target.natureName === 'string' &&
          isTargetGrade(target.grade),
      ),
  );

/** 一只种公实际覆盖的一个目标：蛋组 × 性格 × 档位 */
export interface StudTargetHit {
  groupId: number;
  groupLabel: string;
  natureName: string;
  grade: TargetGrade;
}

export interface StudPetHit {
  /** 在传入的 owned 数组里的下标（界面用它取回精灵，逗号后面的列表不会错位） */
  petIndex: number;
  /** 这只精灵自己的档位（公且够档时才有；界面用它做四档筛选） */
  grade: TargetGrade | null;
  /** 这只精灵命中的全部档位（单牌模式可同时命中多张单奖牌，去重后按首次出现顺序）；桥接层默认不返回该键 */
  grades?: TargetGrade[];
  targets: StudTargetHit[];
}

export interface DescribeStudTargetsInput {
  owned: OwnedPet[];
  species: SpeciesEntry[];
  /** 当前追踪的目标槽位（蛋组 × 性格 × 档位），来自覆盖度筛选 */
  slots: CoverageSlot[];
  eggGroupNames: Record<number, string>;
  mode: TargetMode;
}

/**
 * 逐只精灵算出它作为**种公**的档位与覆盖目标。
 *
 * 谁能进「种公名单」由界面口径决定：现在**种公 = 公 + 档位达标**（体型 + 分贝，阈值随模式），
 * 性格不再当门槛——否则一只「合格但性格不在目标池」的精灵会凭空消失
 * （用户 2026-10-03 报的缺陷：小号的满分小婉懒散梦游导入后找不到）。
 * 覆盖目标（`targets`）只用于排序与提示：覆盖多的在前，零覆盖的排在最后。
 *
 * 覆盖判定本身（`targets` 的内容）仍与覆盖度矩阵的 `covered` 完全同口径：
 * 性别公、档位正好吻合、性格是该蛋组**选中的目标性格**、物种属于该蛋组。
 */
export function describeStudTargets(input: DescribeStudTargetsInput): StudPetHit[] {
  // 单牌模式一只公可同时命中多张单奖牌，桥接层需显式 includeGrades 才保留 grades 数组；
  // 双牌/满分双牌模式沿用旧契约（仅 grade 与 targets）。
  const rust = invokeOrThrow('describeStudTargets', [
    { ...input, includeGrades: input.mode === 'single' },
  ]);
  if (!isStudPetHits(rust)) throw new RocoBridgeError('describeStudTargets', 'invalid-result');
  // 桥接层旧产物可能未返回 grades；单牌模式的 grades 与 targets 档位按首次出现顺序一致。
  if (input.mode === 'single') {
    return rust.map((hit) => ({
      ...hit,
      grades: hit.grades ?? Array.from(new Set(hit.targets.map((target) => target.grade))),
    }));
  }
  return rust;
}
