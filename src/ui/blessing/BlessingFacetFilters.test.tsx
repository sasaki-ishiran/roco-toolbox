import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { blessingSpecialityOptions } from '../../domain/blessing';
import { BlessingFacetFilters } from './BlessingFacetFilters';

afterEach(cleanup);

function Harness({
  variant = 'browse',
  specialityColumns,
}: {
  variant?: 'browse' | 'publish';
  specialityColumns?: 4 | 5;
}) {
  const [natures, setNatures] = useState<Set<string>>(() => new Set());
  const [specialities, setSpecialities] = useState<Set<string>>(() => new Set());
  return (
    <>
      <BlessingFacetFilters
        variant={variant}
        natures={natures}
        onNaturesChange={setNatures}
        specialities={specialities}
        onSpecialitiesChange={setSpecialities}
        // 模拟接口一条带特长的数据也没有：仍然要看到完整目录
        specialityOptions={blessingSpecialityOptions([])}
        specialityColumns={specialityColumns}
      />
      <output data-testid="facet-state">
        {JSON.stringify({ natures: [...natures].sort(), specialities: [...specialities].sort() })}
      </output>
    </>
  );
}

const state = () => JSON.parse(screen.getByTestId('facet-state').textContent ?? '{}') as {
  natures: string[];
  specialities: string[];
};

describe('精灵赐福性格 / 特长内联筛选', () => {
  test('S0 无带特长数据：点开特长仍列完整 10 个目录 + 无特长；5 列网格，不是原生下拉也不是弹窗', () => {
    render(<Harness />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    const tile = screen.getByTestId('blessing-filter-speciality');
    expect(tile.tagName).toBe('BUTTON');
    expect(tile).toHaveAttribute('aria-expanded', 'false');
    expect(tile).toHaveTextContent('不限');

    fireEvent.click(tile);
    expect(tile).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByTestId('blessing-speciality-panel');
    expect(panel.querySelector('.grid-cols-5')).toBeTruthy();
    for (const name of ['同乘', '疾行', '奇袭', '灵巧', '无畏', '亲密', '家里蹲', '爱分享', '热心教', '慈悲为怀']) {
      expect(screen.getByTestId(`filter-opt-blessing-speciality-${name}`)).toHaveTextContent(name);
    }
    expect(screen.getByTestId('filter-opt-blessing-speciality-__none__')).toHaveTextContent('无特长');
    // 主清单没有「仅看带特长」（那是发布弹层的快捷项）
    expect(screen.queryByTestId('filter-opt-blessing-speciality-__has__')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('特长多选：同组可多选，再点取消；切到性格自动收起特长面板', () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId('blessing-filter-speciality'));
    fireEvent.click(screen.getByTestId('filter-opt-blessing-speciality-同乘'));
    fireEvent.click(screen.getByTestId('filter-opt-blessing-speciality-疾行'));
    expect(state()).toEqual({ natures: [], specialities: ['同乘', '疾行'].sort() });
    expect(screen.getByTestId('filter-opt-blessing-speciality-同乘')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('filter-opt-blessing-speciality-疾行')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('filter-opt-blessing-speciality-同乘'));
    expect(state().specialities).toEqual(['疾行']);

    fireEvent.click(screen.getByTestId('blessing-filter-nature'));
    expect(screen.queryByTestId('blessing-speciality-panel')).toBeNull();
    expect(screen.getByTestId('blessing-nature-panel')).toBeTruthy();
  });

  test('性格接入 NatureFilterPanel：八大/全部性格、属性组、多选、全选与清除', () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId('blessing-filter-nature'));
    expect(screen.getByTestId('blessing-nature-groups')).toBeTruthy();
    expect(screen.getByTestId('filter-nature-target-toggle')).toHaveTextContent('八大性格');
    expect(screen.getByTestId('nature-show-all-toggle')).toHaveTextContent('全部性格');

    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:固执'));
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:平和'));
    expect(state().natures).toEqual(['固执', '平和'].sort());

    // 切到全部性格：按属性分组，可以继续多选非八大目标性格（如 调皮）
    fireEvent.click(screen.getByTestId('nature-show-all-toggle'));
    expect(screen.getByTestId('filter-nature-group-物攻')).toBeTruthy();
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:调皮'));
    expect(state().natures).toContain('调皮');

    // 清除只清性格，不影响特长
    fireEvent.click(screen.getByTestId('blessing-filter-speciality'));
    fireEvent.click(screen.getByTestId('filter-opt-blessing-speciality-同乘'));
    fireEvent.click(screen.getByTestId('blessing-filter-nature'));
    fireEvent.click(screen.getByTestId('filter-clear-nature'));
    expect(state().natures).toEqual([]);
    expect(state().specialities).toEqual(['同乘']);

    // 恢复八大性格视图后，全选八大再多选（已选两个八大：固执、平和）
    fireEvent.click(screen.getByTestId('filter-nature-target-toggle'));
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:平和'));
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:固执'));
    fireEvent.click(screen.getByTestId('filter-nature-select-all'));
    expect(state().natures).toHaveLength(8);
    fireEvent.click(screen.getByTestId('filter-nature-select-all'));
    expect(state().natures).toEqual([]);
  });

  test('发布弹层变体：额外提供仅看带特长，带前缀的 testid 不与主清单重名；4 列覆盖生效', () => {
    render(<Harness variant="publish" specialityColumns={4} />);
    fireEvent.click(screen.getByTestId('blessing-publish-filter-speciality'));
    expect(screen.getByTestId('blessing-publish-speciality-panel').querySelector('.grid-cols-4')).toBeTruthy();
    const has = screen.getByTestId('filter-opt-blessing-publish-speciality-__has__');
    expect(has).toHaveTextContent('仅看带特长');
    fireEvent.click(has);
    fireEvent.click(screen.getByTestId('filter-opt-blessing-publish-speciality-__none__'));
    expect(state().specialities).toEqual(['__has__', '__none__']);

    fireEvent.click(screen.getByTestId('blessing-publish-filter-nature'));
    expect(screen.getByTestId('blessing-publish-nature-panel')).toBeTruthy();
    fireEvent.click(screen.getByTestId('blessing-publish-filter-opt-nature-nature:固执'));
    expect(state().natures).toEqual(['固执']);
    expect(screen.queryByTestId('filter-opt-nature-nature:固执')).toBeNull();
  });
});
