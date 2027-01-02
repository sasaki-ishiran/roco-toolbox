import { useMemo, useState } from 'react';
import { allNatureNames } from '../../data/catalog';
import {
  HAS_SPECIALITY,
  NO_SPECIALITY,
} from '../../domain/blessing';
import type { PetTag } from '../../domain/petFilters';
import {
  FilterAccordion,
  type AccordionDimension,
  type AccordionOption,
} from '../FilterAccordion';
import { NatureFilterPanel } from '../primitives/NatureFilterPanel';

export interface BlessingFacetFiltersProps {
  /** browse = 精灵赐福主清单；publish = 发布可赐福精灵弹层（额外有「仅看带特长」） */
  variant: 'browse' | 'publish';
  natures: ReadonlySet<string>;
  onNaturesChange: (next: Set<string>) => void;
  specialities: ReadonlySet<string>;
  onSpecialitiesChange: (next: Set<string>) => void;
  /** 完整目录固定在前的 10 个 + 数据里出现的目录外旧值（由 domain 生成） */
  specialityOptions: readonly string[];
  /** 覆盖网格列数（默认 5；375 宽不够时回退 4，见回执实测） */
  specialityColumns?: 4 | 5;
  /** 测试或特殊场景可关掉「仅看带特长」；默认只在发布弹层显示 */
  showHasSpeciality?: boolean;
}

/**
 * 精灵赐福 · 性格 / 特长内联手风琴（2027-01-01，用户反馈改版）。
 *
 * 与精灵背包共用 `FilterAccordion` + `NatureFilterPanel`：
 * - 头部两块瓦片，点开在下面就地展开；同一时间只开一组，不弹原生下拉、不弹 modal；
 * - 性格与特长均为多选：同组 OR，组间 AND（由调用方的 filter 负责）；
 * - 特长固定完整目录在前（10 个，四列或五列网格），无特长与发布弹层的「仅看带特长」在后；
 * - 选项不随接口当前返回的数据缺项。
 */
export function BlessingFacetFilters({
  variant,
  natures,
  onNaturesChange,
  specialities,
  onSpecialitiesChange,
  specialityOptions,
  specialityColumns = 5,
  showHasSpeciality = variant === 'publish',
}: BlessingFacetFiltersProps) {
  const [showAllNatures, setShowAllNatures] = useState(false);
  const prefix = variant === 'publish' ? 'blessing-publish' : 'blessing';

  const natureTags = useMemo<PetTag[]>(
    () => allNatureNames.map((name) => ({
      id: `nature:${name}`,
      kind: 'nature',
      label: name,
    })),
    [],
  );
  const selectedNatureTagIds = useMemo(
    () => new Set([...natures].map((name) => `nature:${name}`)),
    [natures],
  );
  const natureAccordionOptions = useMemo<AccordionOption<string>[]>(
    () => allNatureNames.map((name) => ({ value: name, label: name })),
    [],
  );

  const toggleNature = (name: string): void => {
    const next = new Set(natures);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    onNaturesChange(next);
  };
  const toggleNatureTag = (tagId: string): void => {
    toggleNature(tagId.startsWith('nature:') ? tagId.slice('nature:'.length) : tagId);
  };
  const toggleManyNatureTags = (tags: readonly PetTag[]): void => {
    const next = new Set(natures);
    const allOn = tags.every((tag) => next.has(tag.label));
    for (const tag of tags) {
      if (allOn) next.delete(tag.label);
      else next.add(tag.label);
    }
    onNaturesChange(next);
  };

  const pickerOptions = useMemo<AccordionOption<string>[]>(() => {
    const named = [...new Set(specialityOptions)].filter(
      (name) => name && name !== '无' && name !== NO_SPECIALITY && name !== HAS_SPECIALITY,
    );
    const list: AccordionOption<string>[] = named.map((name) => ({ value: name, label: name }));
    if (showHasSpeciality) list.push({ value: HAS_SPECIALITY, label: '仅看带特长' });
    list.push({ value: NO_SPECIALITY, label: '无特长' });
    return list;
  }, [specialityOptions, showHasSpeciality]);

  const toggleSpeciality = (value: string): void => {
    const next = new Set(specialities);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    onSpecialitiesChange(next);
  };

  const dimensions: AccordionDimension<string>[] = [
    {
      id: `${prefix}-nature`,
      label: '性格',
      options: natureAccordionOptions,
      selected: [...natures],
      onToggle: toggleNature,
      onClear: () => onNaturesChange(new Set()),
      hideClear: true,
      content: (
        <NatureFilterPanel
          tags={natureTags}
          selected={selectedNatureTagIds}
          onToggle={toggleNatureTag}
          onToggleMany={toggleManyNatureTags}
          onClear={() => onNaturesChange(new Set())}
          showAll={showAllNatures}
          onShowAllChange={setShowAllNatures}
          testId={`${prefix}-nature-groups`}
          // 主清单沿用背包的 `filter-opt-nature-*` 惯例；发布弹层加前缀避免与主清单同开时重名
          testIdPrefix={variant === 'publish' ? prefix : undefined}
        />
      ),
      testId: `${prefix}-filter-nature`,
      panelTestId: `${prefix}-nature-panel`,
    },
    {
      id: `${prefix}-speciality`,
      label: '特长',
      options: pickerOptions,
      selected: [...specialities],
      onToggle: toggleSpeciality,
      onClear: () => onSpecialitiesChange(new Set()),
      columns: specialityColumns,
      centerOptions: true,
      testId: `${prefix}-filter-speciality`,
      panelTestId: `${prefix}-speciality-panel`,
    },
  ];

  return (
    <div className="w-full" data-testid={`${prefix}-facet-filters`}>
      <FilterAccordion
        inline
        centered
        dismissOnOutsidePointer={false}
        dimensions={dimensions}
      />
    </div>
  );
}
