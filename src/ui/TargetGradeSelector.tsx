import { useRef, useState } from 'react';
import {
  DEFAULT_SINGLE_MEDAL,
  GRADE_BODY,
  GRADE_VOICE,
  SINGLE_MEDAL_ORDER,
  type TargetGrade,
  type SingleMedal,
  type PetGrade,
  type TargetMode,
  type TargetMedalCounts,
} from '../domain/petFilters';
import { bodyMedalIconByLabel, voiceMedalIconByLabel } from '../domain/petIcons';
import { useSlidingHighlight } from './primitives/useSlidingHighlight';

const TARGET_GRADE_ORDER: PetGrade[] = ['大婉', '大粗', '小婉', '小粗'];

export interface TargetGradeSelectorProps {
  mode: TargetMode;
  selectedGrades: readonly TargetGrade[];
  onSelect: (grade: PetGrade) => void;
  /** 单牌模式当前选中的单奖牌（缺省为大块头）。 */
  singleMedal?: SingleMedal;
  /** 单牌模式点选一张单奖牌（单选，不会清空）。 */
  onSingleMedalChange?: (medal: SingleMedal) => void;
  label: string;
  testIdPrefix: string;
  /** 皮肤：'studio' = 极简工作室（选中为纯黑卡）；默认不变 */
  tone?: 'default' | 'studio';
  /** 各奖牌右上角显示的真实数量（带性别/异色口径由调用方决定）；不传则不显示。 */
  counts?: Partial<TargetMedalCounts>;
}

export function TargetGradeSelector({
  mode,
  selectedGrades,
  onSelect,
  singleMedal,
  onSingleMedalChange,
  label,
  testIdPrefix,
  counts,
}: TargetGradeSelectorProps) {
  /** tone 保留在接口上兼容既有调用；2026-12-12 起两个档位统一成同一套滑块外观。 */
  /** 2026-12-12 用户标注：只加滑块动画、不改样式；滑动层跟到当前选中格。 */
  const gridRef = useRef<HTMLDivElement>(null);
  const [activeEl, setActiveEl] = useState<HTMLButtonElement | null>(null);
  const box = useSlidingHighlight(activeEl);
  if (mode === 'single') {
    const selectedMedal = singleMedal ?? DEFAULT_SINGLE_MEDAL;
    return (
      <div
        ref={gridRef}
        role="group"
        aria-label={`${label} · 单牌`}
        className="relative isolate grid grid-cols-6 gap-1 overflow-hidden rounded-xl border border-slate-200 bg-white p-1"
        data-testid={`${testIdPrefix}-single-medals`}
      >
        <span
          aria-hidden="true"
          data-testid={`${testIdPrefix}-slider`}
          className="pointer-events-none absolute z-0 rounded-lg bg-emerald-100 ring-1 ring-emerald-300 transition-all duration-200 ease-out motion-reduce:transition-none"
          style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
        />
        {SINGLE_MEDAL_ORDER.map((medal) => {
          const selected = selectedMedal === medal;
          const icon =
            medal === '大块头' || medal === '小不点'
              ? bodyMedalIconByLabel(medal)
              : voiceMedalIconByLabel(medal);
          const count = counts?.[medal];
          return (
            <button
              key={medal}
              type="button"
              aria-pressed={selected}
              aria-label={medal}
              onClick={() => {
                if (!selected) onSingleMedalChange?.(medal);
              }}
              ref={selected ? setActiveEl : undefined}
              data-testid={`${testIdPrefix}-single-${medal}`}
              className={`relative z-10 flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-lg px-0.5 pb-1 pt-2.5 text-[10px] leading-none ${
                selected ? 'font-semibold text-emerald-700' : 'text-slate-600'
              }`}
            >
              {count != null ? (
                <span
                  data-testid={`${testIdPrefix}-count-${medal}`}
                  aria-label={`${medal} ${count} 只`}
                  className="pointer-events-none absolute right-0.5 top-0.5 min-w-[14px] rounded-full bg-slate-700 px-1 text-center text-[8px] font-semibold leading-[13px] text-white"
                >
                  {count}
                </span>
              ) : null}
              {icon ? (
                <img src={icon} alt="" title={medal} className="h-5 w-5 object-contain" />
              ) : (
                <span className="flex h-5 items-center text-[10px] text-slate-500">{medal}</span>
              )}
              <span className="whitespace-nowrap">{medal}</span>
            </button>
          );
        })}
      </div>
    );
  }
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
        const count = counts?.[grade];

        return (
          <button
            key={grade}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(grade)}
            ref={selected ? setActiveEl : undefined}
            data-testid={`${testIdPrefix}-grade-${grade}`}
            className={`relative z-10 flex min-h-[64px] flex-col items-center justify-center rounded-lg px-0.5 pb-1 pt-2.5 text-[10px] leading-tight ${
              selected ? 'font-medium text-emerald-700' : 'text-slate-600'
            }`}
          >
            {count != null ? (
              <span
                data-testid={`${testIdPrefix}-count-${grade}`}
                aria-label={`${grade} ${count} 只`}
                className="pointer-events-none absolute right-0.5 top-0.5 min-w-[14px] rounded-full bg-slate-700 px-1 text-center text-[8px] font-semibold leading-[13px] text-white"
              >
                {count}
              </span>
            ) : null}
            <span className="flex items-center gap-0.5">
              {bodyIcon ? (
                <img src={bodyIcon} alt="" title={body} className="h-5 w-5 object-contain" />
              ) : (
                <span className="text-[10px] text-slate-500">{body}</span>
              )}
              {voiceIcon ? (
                <img
                  src={voiceIcon}
                  alt=""
                  title={mode === 'perfect' ? `${voice} ${voiceTarget}` : voice}
                  className="h-5 w-5 object-contain"
                />
              ) : (
                <span className="text-[10px] text-slate-500">{voice}</span>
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
