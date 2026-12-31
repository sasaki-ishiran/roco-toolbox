import {
  DEFAULT_SINGLE_MEDAL,
  TARGET_MODE_LABELS,
  TARGET_MODE_ORDER,
  type TargetMode,
} from '../domain/petFilters';
import { TargetGradeSelector } from './TargetGradeSelector';
import { SegmentedControl } from './primitives/SegmentedControl';
import { setSingleMedal, setTargetGrade, useCoverageFilter } from './coverageFilterStore';
import { setTargetMode, useTargetMode } from './targetModeStore';

/**
 * 收集页（母本 / 种公）勾选异色后的条件控件：与看板共用同一份目标模式与条件奖牌。
 * 异色开关本身常驻在页头；这里让用户在收集页也能直接改「单牌 / 双牌 / 满分双牌 + 奖牌」。
 */
export function ShinyTargetControls() {
  const mode = useTargetMode();
  const filter = useCoverageFilter();
  return (
    <section
      className="space-y-2 rounded-2xl bg-white p-3 shadow-sm"
      data-testid="shiny-target-controls"
      aria-label="异色条件"
    >
      <SegmentedControl
        label="目标模式"
        value={mode}
        options={TARGET_MODE_ORDER.map((value) => ({ value, label: TARGET_MODE_LABELS[value] }))}
        onValueChange={(value) => setTargetMode(value as TargetMode)}
        optionTestId={(value) => `shiny-target-mode-${value}`}
        sliderTestId="shiny-target-mode-slider"
      />
      <TargetGradeSelector
        mode={mode}
        selectedGrades={filter.grades.slice(0, 1)}
        onSelect={setTargetGrade}
        singleMedal={filter.singleMedal ?? DEFAULT_SINGLE_MEDAL}
        onSingleMedalChange={setSingleMedal}
        label="异色条件奖牌"
        testIdPrefix="shiny-target"
      />
    </section>
  );
}
