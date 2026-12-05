import {
  GRADE_BODY,
  GRADE_VOICE,
  type PetGrade,
  type TargetMode,
} from '../domain/petFilters';
import { bodyMedalIconByLabel, voiceMedalIconByLabel } from '../domain/petIcons';

const TARGET_GRADE_ORDER: PetGrade[] = ['大婉', '大粗', '小婉', '小粗'];

export interface TargetGradeSelectorProps {
  mode: TargetMode;
  selectedGrades: readonly PetGrade[];
  onSelect: (grade: PetGrade) => void;
  label: string;
  testIdPrefix: string;
  /** 皮肤：'studio' = 极简工作室（选中为纯黑卡）；默认不变 */
  tone?: 'default' | 'studio';
}

export function TargetGradeSelector({
  mode,
  selectedGrades,
  onSelect,
  label,
  testIdPrefix,
  tone = 'default',
}: TargetGradeSelectorProps) {
  const studio = tone === 'studio';
  return (
    <div
      role="group"
      aria-label={label}
      className="grid grid-cols-4 gap-1"
      data-testid={`${testIdPrefix}-combinations`}
    >
      {TARGET_GRADE_ORDER.map((grade) => {
        const body = GRADE_BODY[grade];
        const voice = GRADE_VOICE[grade];
        const voiceTarget =
          mode === 'perfect' ? (voice === '婉转声' ? '+100' : '-100') : voice;
        const bodyIcon = bodyMedalIconByLabel(body);
        const voiceIcon = voiceMedalIconByLabel(voiceTarget);
        const selected = selectedGrades.includes(grade);

        return (
          <button
            key={grade}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(grade)}
            data-testid={`${testIdPrefix}-grade-${grade}`}
            className={`flex min-h-[72px] flex-col items-center justify-center px-0.5 py-1 text-[10px] leading-tight ${
              studio
                ? `rounded-[16px] border ${selected
                    ? 'border-accent bg-accent font-medium text-white'
                    : 'border-line bg-surface text-ink-soft shadow-[0_2px_8px_rgba(0,0,0,0.05)]'}`
                : `rounded-lg border ${selected
                    ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700'
                    : 'border-slate-200 bg-white text-slate-600'}`
            }`}
          >
            <span className="flex items-center gap-0.5">
              {bodyIcon ? (
                <img src={bodyIcon} alt="" title={body} className="h-5 w-5 object-contain" />
              ) : (
                <span className="text-[9px] text-slate-400">{body}</span>
              )}
              {voiceIcon ? (
                <img
                  src={voiceIcon}
                  alt=""
                  title={mode === 'perfect' ? `${voice} ${voiceTarget}` : voice}
                  className="h-5 w-5 object-contain"
                />
              ) : (
                <span className="text-[9px] text-slate-400">{voice}</span>
              )}
            </span>
            <span className="mt-1 flex flex-col">
              <span>{body}</span>
              <span>{voice}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
