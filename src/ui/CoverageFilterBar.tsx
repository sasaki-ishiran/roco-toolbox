import { useState } from 'react';
import { ALL_EGG_GROUP_IDS, type CoverageFilter } from '../domain/coverageTargets';
import {
  TARGET_MODE_LABELS,
  TARGET_MODE_ORDER,
  type TargetMedalCounts,
  type TargetMode,
} from '../domain/petFilters';
import { eggGroupNames } from '../data/catalog';
import { TargetGradeSelector } from './TargetGradeSelector';
import { CollectionShinyToggle } from './CollectionShinyToggle';
import { SegmentedControl } from './primitives/SegmentedControl';
import { setTargetMode, useTargetMode } from './targetModeStore';
import { setSingleMedal, setTargetGrade } from './coverageFilterStore';

export interface CoverageFilterBarProps {
  filter: CoverageFilter;
  onToggleGroup: (groupId: number) => void;
  /** 恢复默认筛选（蛋组全选）；筛选没改动时不显示入口 */
  onReset?: () => void;
  /** 打开种公目标编辑器；筛选没改动时不显示入口 */
  onOpenTargetEditor?: () => void;
  /** 各奖牌命中的真实种公数量（由已按账号/异色过滤的 owned 计算）。 */
  counts?: Partial<TargetMedalCounts>;
}

const CHIP_ON = 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700';
const CHIP_OFF = 'border-slate-200 bg-white text-slate-500';
const CHIP_BASE = 'min-h-[28px] rounded-md border px-2 text-xs';

const chipClass = (active: boolean): string => `${CHIP_BASE} ${active ? CHIP_ON : CHIP_OFF}`;

/**
 * 覆盖矩阵的筛选内容（2026-11-19 起提成种公页的一级卡片，常显在覆盖度卡上方）。
 *
 * **体型 × 声音目标 2026-10-06 起是全局口径**（用户拍板）：看板 / 覆盖度 / 母本 / 配窝共用一份，
 * 本处与母本使用相同的模式切换和奖牌组合选择控件。
 *
 * 性格模式（推荐 / 八大 / 自选）由 Coverage 页放在本组件下面，不在这里；
 * 推荐模式下每组性格的增减仍在蛋组展开区（CoverageMatrix）。
 */
export function CoverageFilterBar({ filter, onToggleGroup, counts }: CoverageFilterBarProps) {
  const [groupsOpen, setGroupsOpen] = useState(false);
  const mode = useTargetMode();
  const groupCount = filter.groupIds.length;
  // 蛋组被取消过、或性格模式不是默认的「推荐性格」，才算「筛选已改动」（2026-11-22 默认改推荐）

  const emptyDimensions = [
    groupCount === 0 ? '蛋组' : null,
    mode !== 'single' && filter.grades.length === 0 ? '奖牌目标' : null,
  ].filter((label): label is string => label !== null);

  return (
    <div data-testid="coverage-filter">
      <div className="space-y-2" data-testid="coverage-target-filter">
        <div className="flex items-center gap-2">
          <SegmentedControl
            label="种公目标模式"
            value={mode}
            options={TARGET_MODE_ORDER.map((value) => ({
              value,
              label: TARGET_MODE_LABELS[value],
            }))}
            onValueChange={(value) => setTargetMode(value as TargetMode)}
            optionTestId={(value) => `coverage-target-mode-${value}`}
            className="min-w-0 flex-1"
          />
          <CollectionShinyToggle />
        </div>
        {/* 奖牌档位是单选：旧数据 / 云同步里可能残留多个，这里只认第一个，避免出现多选观感 */}
        <TargetGradeSelector
          mode={mode}
          selectedGrades={filter.grades.slice(0, 1)}
          onSelect={(grade) => setTargetGrade(grade)}
          singleMedal={filter.singleMedal}
          onSingleMedalChange={setSingleMedal}
          label="种公目标奖牌组合"
          testIdPrefix="coverage-target"
          counts={counts}
        />
      </div>

      <div className="mt-1">
        <button
          type="button"
          aria-expanded={groupsOpen}
          onClick={() => setGroupsOpen((open) => !open)}
          className="flex min-h-[28px] w-full items-center justify-between text-xs text-slate-400"
          data-testid="coverage-groups-toggle"
        >
          <span>蛋组（{groupCount}/14）</span>
          <span aria-hidden>{groupsOpen ? '▲' : '▼'}</span>
        </button>
        {/* ANIM2 ③：常驻 DOM + data-open 切换 grid 行 0fr↔1fr 展开（蛋组明细）；内层负责裁切与布局 */}
        <div
          className="roco-collapse-body mt-1"
          data-open={groupsOpen ? 'true' : 'false'}
          aria-hidden={!groupsOpen}
        >
          <div className="roco-collapse-inner flex flex-wrap gap-1.5">
            {ALL_EGG_GROUP_IDS.map((groupId) => (
              <button
                key={groupId}
                type="button"
                aria-pressed={filter.groupIds.includes(groupId)}
                onClick={() => onToggleGroup(groupId)}
                className={chipClass(filter.groupIds.includes(groupId))}
                data-testid={`coverage-group-${groupId}`}
              >
                {eggGroupNames[groupId] ?? `蛋组${groupId}`}
              </button>
            ))}
          </div>
        </div>
      </div>


      {emptyDimensions.length > 0 ? (
        <p className="mt-2 text-xs text-amber-600" data-testid="coverage-filter-empty">
          请至少勾选一个{emptyDimensions.join('、')}，否则没有目标槽位。
        </p>
      ) : null}
    </div>
  );
}
