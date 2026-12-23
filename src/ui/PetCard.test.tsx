import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import type { OwnedPet, SpeciesEntry } from '../domain/types';
import { resetMyPetsFiltersForTest, setMyPetsSizeUnit } from './myPetsFilterStore';
import { PetCard } from './PetCard';

const pet: OwnedPet = {
  gameId: 3001,
  name: '喵喵',
  gender: '母',
  nature: '开朗',
  voiceDb: 100,
  medalBody: '大块头',
  isShiny: false,
  account: '账号甲',
};

const species: SpeciesEntry = {
  key: 'pet_000001',
  gameId: 3001,
  name: '喵喵',
  officialName: '喵喵',
  number: '002',
  eggGroups: [6, 9],
};

describe('PetCard 头像', () => {
  test('使用统一卡片尺寸、头像尺寸和顶部元数据布局，不显示已收集徽标', () => {
    render(<PetCard pet={pet} species={species} eggGroupNames={{ 6: '动物组', 9: '植物组' }} />);
    const card = screen.getByRole('article');
    expect(card.className).toContain('h-[104px]');
    expect(card.className).toContain('border-pink-200');
    expect(card.className).toContain('bg-pink-50');
    expect(screen.getByTestId('pet-card-avatar')).toHaveClass(
      'absolute',
      'left-1/2',
      'top-[18px]',
      '-translate-x-1/2',
    );
    expect(screen.getByTestId('pet-avatar').className).toContain('h-12');
    expect(screen.getByTestId('pet-avatar').parentElement).toHaveClass('items-center', 'justify-center');
    expect(screen.getByRole('heading', { level: 3 })).toHaveClass('top-[66px]', 'text-[10px]');
    expect(screen.getByTestId('pet-card-egg-groups')).toHaveClass('flex-col');
    expect(screen.getByTestId('pet-card-natures')).toHaveClass('flex-col', 'items-end');
    expect(card).not.toHaveTextContent('已收集');
  });

  test('底色和边框按性别：母粉、公蓝、未知灰，与配窝卡一致', () => {
    render(<PetCard pet={pet} species={species} eggGroupNames={{}} />);
    expect(screen.getByRole('article').className).toContain('bg-pink-50');
    cleanup();
    render(<PetCard pet={{ ...pet, gender: '公' }} species={species} eggGroupNames={{}} />);
    const male = screen.getByRole('article');
    expect(male.className).toContain('border-sky-200');
    expect(male.className).toContain('bg-sky-50');
    cleanup();
    render(<PetCard pet={{ ...pet, gender: '未知' }} species={species} eggGroupNames={{}} />);
    const unknown = screen.getByRole('article');
    expect(unknown.className).toContain('border-slate-200');
    expect(unknown.className).toContain('bg-slate-50');
  });

  test('有图鉴条目时按 gameId 显示官方头像', () => {
    render(<PetCard pet={pet} species={species} eggGroupNames={{}} />);
    const img = screen.getByTestId('pet-avatar') as HTMLImageElement;
    expect(img.src).toBe('https://game.gtimg.cn/images/rocom/rocodata/jingling/3001/icon.png');
  });

  test('头像加载失败时退化为名字首字占位', () => {
    render(<PetCard pet={pet} species={species} eggGroupNames={{}} />);
    fireEvent.error(screen.getByTestId('pet-avatar'));
    expect(screen.queryByTestId('pet-avatar')).toBeNull();
    expect(screen.getByTestId('pet-avatar-fallback').textContent).toBe('喵');
  });

  test('性别显示在性格前，体型和声音显示双奖牌，稀有图标覆盖头像角落', () => {
    render(
      <PetCard
        pet={{ ...pet, isColorful: true, heightPercent: 0, weightPercent: 12.5 }}
        species={species}
        eggGroupNames={{}}
      />,
    );
    const rarity = screen.getByAltText('炫彩');
    const nature = screen.getByTestId('pet-card-natures');
    const gender = screen.getByTestId('pet-card-gender');
    const medals = screen.getByTestId('pet-card-medals');
    const rarityBadge = screen.getByTestId('pet-card-rarity');
    expect(nature.parentElement).toContainElement(gender);
    expect(nature.parentElement).toHaveClass('items-center');
    expect(gender.firstElementChild).toHaveClass('h-3', 'w-3');
    expect(nature.firstElementChild).toHaveClass('inline-flex', 'h-3', 'items-center');
    expect(gender.nextElementSibling).toBe(nature);
    expect(nature.parentElement?.parentElement).toContainElement(medals);
    // 稀有徽标挪到蛋组下方（2026-11-17 用户口径），不再压在头像角上
    const eggGroups = screen.getByTestId('pet-card-egg-groups');
    expect(eggGroups.parentElement).toContainElement(rarityBadge);
    expect(screen.getByTestId('pet-card-avatar')).not.toContainElement(rarityBadge);
    expect(Array.from(medals.querySelectorAll('img')).map((image) => image.alt)).toEqual([
      '大块头',
      '婉转声',
    ]);
    expect(medals.querySelectorAll('img')).toHaveLength(2);
    expect(rarityBadge).toBe(rarity);
    // 声音数值跟在奖牌下面（2026-11-17 用户口径），成长数据行带「高 / 重」前缀
    expect(screen.getByText('高0% · 重12.5%')).toBeInTheDocument();
    expect(screen.getByTestId('pet-card-voice')).toHaveTextContent('100dB');
    expect(medals).toContainElement(screen.getByTestId('pet-card-voice'));
  });

  test('异色精灵用异色头像；炫彩仍用原色头像（官方没有炫彩立绘）', () => {
    render(<PetCard pet={{ ...pet, isShiny: true }} species={species} eggGroupNames={{}} />);
    expect((screen.getByTestId('pet-avatar') as HTMLImageElement).src).toBe(
      'https://game.gtimg.cn/images/rocom/rocodata/jingling/3001/icon_yise.png',
    );
    cleanup();
    render(<PetCard pet={{ ...pet, isColorful: true }} species={species} eggGroupNames={{}} />);
    expect((screen.getByTestId('pet-avatar') as HTMLImageElement).src).toBe(
      'https://game.gtimg.cn/images/rocom/rocodata/jingling/3001/icon.png',
    );
  });

  test('异色头像加载失败时先退回普通头像，再失败才用首字占位', () => {
    render(<PetCard pet={{ ...pet, isShiny: true }} species={species} eggGroupNames={{}} />);
    fireEvent.error(screen.getByTestId('pet-avatar'));
    expect((screen.getByTestId('pet-avatar') as HTMLImageElement).src).toBe(
      'https://game.gtimg.cn/images/rocom/rocodata/jingling/3001/icon.png',
    );
    fireEvent.error(screen.getByTestId('pet-avatar'));
    expect(screen.getByTestId('pet-avatar-fallback').textContent).toBe('喵');
  });

  test('显示开关切到「数值」时，身高和体重一起换成米 / 公斤', () => {
    setMyPetsSizeUnit('value');
    render(
      <PetCard
        pet={{ ...pet, heightPercent: 100, weightPercent: 0 }}
        species={{
          ...species,
          heightSize: { min: 0.38, max: 0.65 },
          bodySize: { small: 9.12, big: 14.88 },
        }}
        eggGroupNames={{}}
      />,
    );
    // 一个开关管两个值：身高转米、体重转公斤
    expect(screen.getByText('高0.65m · 重9.1kg')).toBeInTheDocument();
    setMyPetsSizeUnit('percent');
  });

  /**
   * 横屏 16:9 / 16:10 卡（2026-11-28）的样式挂在 `.pet-card-inventory` 上，
   * 靠 `pet-card-header` / `pet-card-details-row` 两个稳定 testid 定位卡头与成长数据行。
   * 缺了 details-row，横屏下字体放大到 10.5px 后行高仍是默认 8px 的槽位，
   * 「高… · 重…」上半截会被 overflow:hidden 切掉（用户 2026-11-29 反馈）。
   */
  test('卡片头部与成长数据行有稳定 testid（横屏卡样式 / 回归测试的挂点）', () => {
    render(<PetCard pet={pet} species={species} eggGroupNames={{ 6: '动物组', 9: '植物组' }} />);
    const header = screen.getByTestId('pet-card-header');
    expect(header).toContainElement(screen.getByTestId('pet-card-egg-groups'));
    expect(header).toContainElement(screen.getByTestId('pet-card-natures'));
    const detailsRow = screen.getByTestId('pet-card-details-row');
    expect(detailsRow).toContainElement(screen.getByTestId('pet-card-sizes'));
    // 成长数据必须是一整行「高… · 重…」，横屏卡上不能被拆成两行
    expect(screen.getByTestId('pet-card-sizes')).toHaveTextContent(/^高.+· 重.+/);
  });
});

describe('PetCard 横屏卡：蛋组 / 编号开关与声音贴合', () => {
  test('蛋组与图鉴号默认不显示，打开开关后一起显示', () => {
    const { container, rerender } = render(
      <PetCard
        pet={pet}
        species={species}
        eggGroupNames={{ 6: '动物组', 9: '植物组' }}
        showEggGroups={false}
      />,
    );
    expect(container).not.toHaveTextContent('No.002');
    expect(container).not.toHaveTextContent('动物组');
    expect(screen.getByTestId('pet-card-egg-groups')).toBeEmptyDOMElement();

    rerender(
      <PetCard
        pet={pet}
        species={species}
        eggGroupNames={{ 6: '动物组', 9: '植物组' }}
        showEggGroups
      />,
    );
    expect(container).toHaveTextContent('No.002');
    expect(container).toHaveTextContent('动物组');
  });

  test('标签切到蛋组时，蛋组占据图鉴号所在的左列第一行位置（不留占位空行）', () => {
    const { container, rerender } = render(
      <PetCard
        pet={pet}
        species={species}
        eggGroupNames={{ 6: '动物组', 9: '植物组' }}
        labelUnit="eggGroup"
      />,
    );
    const header = screen.getByTestId('pet-card-header');
    const leftColumn = header.firstElementChild;
    expect(container).not.toHaveTextContent('No.002');
    expect(screen.queryByTestId('pet-card-number-placeholder')).toBeNull();
    expect(leftColumn?.firstElementChild).toBe(screen.getByTestId('pet-card-egg-groups'));
    expect(leftColumn).toHaveTextContent('动物组');
    expect(leftColumn).toHaveTextContent('植物组');

    rerender(
      <PetCard
        pet={pet}
        species={species}
        eggGroupNames={{ 6: '动物组', 9: '植物组' }}
        labelUnit="number"
      />,
    );
    expect(leftColumn?.firstElementChild).toHaveTextContent('No.002');
    expect(screen.getByTestId('pet-card-egg-groups')).toBeEmptyDOMElement();
  });

  test('没有体型 / 声音奖牌时不留空行，分贝直接跟在性格下', () => {
    render(
      <PetCard
        pet={{ ...pet, medalBody: '', voiceDb: 50 }}
        species={species}
        eggGroupNames={{}}
      />,
    );
    const medals = screen.getByTestId('pet-card-medals');
    expect(medals.querySelectorAll('img')).toHaveLength(0);
    // 第一个子节点就是分贝文字（不再有空奖牌行占位）
    expect(medals.firstElementChild).toBe(screen.getByTestId('pet-card-voice'));
  });
});

/**
 * AC-FP-01：盒位不再显示「盒子01-5」格号，改成 6 列 × 5 行的「几行几列」。
 */
describe('PetCard 盒位显示：几行几列（AC-FP-01）', () => {
  const cases: Array<[number, string]> = [
    [1, '1盒1行1列'],
    [5, '1盒1行5列'],
    [6, '1盒1行6列'],
    [7, '1盒2行1列'],
    [30, '1盒5行6列'],
  ];

  for (const [slotOrder, expected] of cases) {
    test(`slotOrder=${slotOrder} → ${expected}`, () => {
      render(
        <PetCard
          pet={{ ...pet, boxGroup: '盒子01', boxNumber: 1, slotOrder }}
          species={species}
          eggGroupNames={{}}
        />,
      );
      const position = screen.getByTestId('pet-card-position');
      expect(position).toHaveTextContent('账号甲');
      expect(position).toHaveTextContent(expected);
      expect(position).not.toHaveTextContent(`盒子01-${slotOrder}`);
      expect(position).toHaveAttribute('title', `账号甲·${expected}`);
    });
  }

  test('slotOrder 缺失只显示盒号', () => {
    render(<PetCard pet={{ ...pet, boxGroup: '盒子01', boxNumber: 1 }} species={species} eggGroupNames={{}} />);
    expect(screen.getByTestId('pet-card-position')).toHaveTextContent('1盒');
    expect(screen.getByTestId('pet-card-position')).not.toHaveTextContent('行');
  });

  test.each([0, 31, -1, 1.5, Number.NaN])('非法 / 越界 slotOrder=%s 安全降级为只显示盒号', (slotOrder) => {
    render(
      <PetCard
        pet={{ ...pet, boxGroup: '盒子01', boxNumber: 1, slotOrder }}
        species={species}
        eggGroupNames={{}}
      />,
    );
    const position = screen.getByTestId('pet-card-position');
    expect(position).toHaveTextContent('1盒');
    expect(position).not.toHaveTextContent('行');
    // 只显示盒号：不追加格号 / 负数 / 小数 / NaN
    expect(position.textContent).toBe('账号甲1盒');
  });

  test('没有 boxGroup 时只显示账号', () => {
    render(<PetCard pet={{ ...pet, account: '账号甲' }} species={species} eggGroupNames={{}} />);
    expect(screen.getByTestId('pet-card-position')).toHaveTextContent('账号甲');
    expect(screen.getByTestId('pet-card-position')).not.toHaveTextContent('盒子');
  });
});

/**
 * 2026-12-14 用户口径：横屏卡左列改显示身高 / 体重。组件级锁住三件事：
 * 左列文字、详情行只留另一项、蛋组与图鉴号不再上卡。
 */
describe('横屏卡标签：身高 / 体重（AC-2/AC-4/AC-5/R-1/R-2）', () => {
  const sized = {
    ...pet,
    heightPercent: 100,
    weightPercent: 0,
  };
  const sizedSpecies: SpeciesEntry = {
    ...species,
    heightSize: { min: 0.38, max: 0.65 },
    bodySize: { small: 9.12, big: 14.88 },
  };

  afterEach(() => {
    resetMyPetsFiltersForTest();
    cleanup();
  });

  test('AC-2 labelMetric=height：左列「高…」，不画 No. 与蛋组', () => {
    render(
      <PetCard pet={sized} species={sizedSpecies} eggGroupNames={{ 6: '动物组' }} labelMetric="height" />,
    );
    expect(screen.getByTestId('pet-card-label-metric')).toHaveTextContent('高100%');
    expect(screen.getByTestId('pet-card-header')).not.toHaveTextContent('No.');
    expect(screen.queryByTestId('pet-card-egg-groups')).toBeNull();
    expect(screen.queryByText('动物组')).toBeNull();
  });

  test('AC-4 labelMetric=height：详情行只显示「重…」，不再含「高」', () => {
    render(<PetCard pet={sized} species={sizedSpecies} eggGroupNames={{}} labelMetric="height" />);
    const sizes = screen.getByTestId('pet-card-sizes');
    expect(sizes).toHaveTextContent(/^重/);
    expect(sizes).not.toHaveTextContent('高');
  });

  test('AC-5 labelMetric=weight：左列「重…」，详情行只显示「高…」', () => {
    render(<PetCard pet={sized} species={sizedSpecies} eggGroupNames={{}} labelMetric="weight" />);
    expect(screen.getByTestId('pet-card-label-metric')).toHaveTextContent('重0%');
    const sizes = screen.getByTestId('pet-card-sizes');
    expect(sizes).toHaveTextContent(/^高/);
    expect(sizes).not.toHaveTextContent('重');
  });

  test('数值单位下左列与详情行同步换单位（米 / 公斤）', () => {
    setMyPetsSizeUnit('value');
    render(<PetCard pet={sized} species={sizedSpecies} eggGroupNames={{}} labelMetric="height" />);
    expect(screen.getByTestId('pet-card-label-metric')).toHaveTextContent('高0.65m');
    expect(screen.getByTestId('pet-card-sizes')).toHaveTextContent('重9.1kg');
  });

  test('R-1/R-2 不传 labelMetric 时仍是 No.002 + 「高… · 重…」，向后兼容', () => {
    render(<PetCard pet={sized} species={sizedSpecies} eggGroupNames={{}} />);
    expect(screen.getByTestId('pet-card-header')).toHaveTextContent('No.002');
    expect(screen.queryByTestId('pet-card-label-metric')).toBeNull();
    expect(screen.getByTestId('pet-card-sizes')).toHaveTextContent('高100% · 重0%');
  });

  test('RV-98 窄卡（container <=128px）蛋组/性格 chip 字号不低于 10px', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
    const narrow = css.match(/@container \(max-width: 128px\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    const fontOf = (testId: string): number => {
      const block = narrow.match(new RegExp(`pet-card-${testId}[^{]*\\{([^}]*)\\}`))?.[1] ?? '';
      return Number(block.match(/font-size:\s*([\d.]+)px/)?.[1] ?? 0);
    };
    expect(fontOf('egg-groups')).toBeGreaterThanOrEqual(10);
    expect(fontOf('natures')).toBeGreaterThanOrEqual(10);
  });

  test('RV-103 大屏卡面 header/性格/分贝/详情/footer 字号不低于 10px', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
    const smallCss = [...css.matchAll(/([^{}]+)\{([^{}]*font-size:\s*([\d.]+)px[^{}]*)\}/g)]
      .filter((match) => /pet-card-(header|egg-groups|natures|voice|details-row|footer|position)/.test(match[1]))
      .filter((match) => Number(match[3]) < 10)
      .map((match) => `${match[1].trim()} => ${match[3]}px`);
    expect(smallCss).toEqual([]);
    for (const file of ['PetCard.tsx', 'PetCardLayout.tsx']) {
      const source = readFileSync(resolve(process.cwd(), 'src/ui', file), 'utf8');
      const smallClass = [...source.matchAll(/text-\[([\d.]+)px\]/g)]
        .map((match) => Number(match[1]))
        .filter((value) => value < 10);
      expect(smallClass, file).toEqual([]);
    }
  });
});
