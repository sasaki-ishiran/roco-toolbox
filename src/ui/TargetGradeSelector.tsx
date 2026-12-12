import { useRef, useState } from 'react';
import {
  GRADE_BODY,
  GRADE_VOICE,
  type PetGrade,
  type TargetMode,
} from '../domain/petFilters';
import { bodyMedalIconByLabel, voiceMedalIconByLabel } from '../domain/petIcons';
import { useSlidingHighlight } from './primitives/useSlidingHighlight';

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
}: TargetGradeSelectorProps) {
  /** tone 保留在接口上兼容既有调用；2026-12-12 起两个档位统一成同一套滑块外观。 */
  /** 2026-12-12 用户标注：只加滑块动画、不改样式；滑动层跟到当前选中格。 */
  const gridRef = useRef<HTMLDivElement>(null);
  const [activeEl, setActiveEl] = useState<HTMLButtonElement | null>(null);
  const box = useSlidingHighlight(activeEl);
  return (
    <div
      ref={gridRef}
      role="group"
      aria-label={label}
      className="relative isolate grid grid-cols-4 gap-1 overflow-hidden rounded-xl border border-slate-200 bg-white p-1"
      data-testid={`${testIdPrefix}-combinations`}
    >
      {/* 2026-12-12 用户标注：像标题栏那样只有一块底在滑，卡片自身不带边框 / 底色 */}
      <span
        aria-hidden="true"
        data-testid={`${testIdPrefix}-slider`}
        className="pointer-events-none absolute z-0 rounded-lg bg-emerald-100 ring-1 ring-emerald-300 transition-all duration-200 ease-out motion-reduce:transition-none"
        style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      />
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
            ref={selected ? setActiveEl : undefined}
            data-testid={`${testIdPrefix}-grade-${grade}`}
            className={`relative z-10 flex min-h-[64px] flex-col items-center justify-center rounded-lg px-0.5 py-1 text-[10px] leading-tight ${
              selected ? 'font-medium text-emerald-700' : 'text-slate-600'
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
