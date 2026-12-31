import {
  GRADE_BODY,
  GRADE_VOICE,
  isSingleMedal,
  TARGET_MODE_LABELS,
  TARGET_MODE_ORDER,
  type PetGrade,
  type TargetMode,
  type TargetMedalCounts,
} from '../domain/petFilters';
import {
  effectiveMotherVoices,
  type MotherCriteria,
  type MotherVoice,
} from '../domain/motherCriteria';
import { setSingleMedal, setTargetGrade, useCoverageFilter } from './coverageFilterStore';
import { CollectionShinyToggle } from './CollectionShinyToggle';
import { SegmentedControl } from './primitives/SegmentedControl';
import { setTargetMode, useTargetMode } from './targetModeStore';
import { TargetGradeSelector } from './TargetGradeSelector';

const GRADES: PetGrade[] = ['大婉', '大粗', '小婉', '小粗'];

/** 旧数据兜底：与种公 / 看板一致，只勾「大婉」（大块头 + 婉转声）。 */
const DEFAULT_GRADE: PetGrade = '大婉';

export interface MotherCriteriaMedalsProps {
  testIdPrefix: string;
  /** 各奖牌命中的真实母本数量（由已按账号/异色过滤的 owned 计算）。 */
  counts?: Partial<TargetMedalCounts>;
}

/**
 * 母本达标奖牌组合，**与看板共用同一档**（2026-12-02 用户拍板）。
 *
 * 口径变化：以前这里读写母本自己的 store，看板与母本各存一份，改一边另一边不动；
 * 现在只看 `coverageFilter.grades` 这一个共享档位，母本页换档等于看板换档。
 * 仍然强制单选：点一个换一个，点已选中的保持选中，不会清空。
 */
export function MotherCriteriaMedals({ testIdPrefix, counts }: MotherCriteriaMedalsProps) {
  const mode = useTargetMode();
  const filter = useCoverageFilter();
  const selectedGrades = filter.grades.slice(0, 1) as PetGrade[];

  const changeMode = (value: string) => {
    const nextMode = value as TargetMode;
    if (nextMode === mode) return;
    setTargetMode(nextMode);
  };

  const selectGrade = (grade: PetGrade) => {
    // 已经是它：保持选中，不清空（与看板同一口径）
    if (selectedGrades[0] === grade) return;
    setTargetGrade(grade);
  };

  return (
    <div className="space-y-2" data-testid={`${testIdPrefix}-medals`}>
      <div className="flex items-center gap-2">
        <SegmentedControl
          label="母本达标模式"
          value={mode}
          options={TARGET_MODE_ORDER.map((value) => ({
            value,
            label: TARGET_MODE_LABELS[value],
          }))}
          onValueChange={changeMode}
          optionTestId={(value) => `${testIdPrefix}-mode-${value}`}
          className="min-w-0 flex-1"
        />
        <CollectionShinyToggle />
      </div>
      <TargetGradeSelector
        mode={mode}
        selectedGrades={selectedGrades}
        onSelect={selectGrade}
        singleMedal={filter.singleMedal}
        onSingleMedalChange={setSingleMedal}
        label="母本达标奖牌组合"
        testIdPrefix={testIdPrefix}
        counts={counts}
      />
      {mode !== 'single' && selectedGrades.length === 0 ? (
        <p className="text-[11px] text-slate-400" data-testid={`${testIdPrefix}-grade-unset`}>
          未设置组合：当前按体型 / 声音条件判定。
        </p>
      ) : null}
    </div>
  );
}

/**
 * 旧数据的档位推断：共享档位为空时（历史数据 / 云端清空）才用得上。
 * 新口径下母本判定直接读共享档位，这个只给跳转筛选与兼容旧数据用。
 */
export function selectedGradesFor(criteria: MotherCriteria, mode: TargetMode): PetGrade[] {
  if (criteria.grades !== undefined) {
    const combo = criteria.grades.find((grade): grade is PetGrade => !isSingleMedal(grade));
    return [combo ?? DEFAULT_GRADE];
  }

  const voices = effectiveMotherVoices(criteria.voices, mode);
  const matched = GRADES.filter((grade) => {
    const bodySelected =
      criteria.bodies.length === 0 || criteria.bodies.includes(GRADE_BODY[grade]);
    const voice = voiceOptionFor(GRADE_VOICE[grade], mode);
    const voiceSelected = voices.length === 0 || voices.includes(voice);
    return bodySelected && voiceSelected;
  });
  return [matched[0] ?? DEFAULT_GRADE];
}

function voiceOptionFor(
  voice: (typeof GRADE_VOICE)[PetGrade],
  mode: TargetMode,
): MotherVoice {
  if (mode === 'perfect') return voice === '婉转声' ? '+100' : '-100';
  return voice;
}
