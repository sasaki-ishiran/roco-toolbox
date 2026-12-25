import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * FIXRAIL1 回归：横屏精灵背包筛选页的两类样式合同。
 * 1) 展开态侧栏 translate 必须是 none —— 否则它会成为 fixed 后代的 containing block，
 *    身高 / 性格 / 蛋组浮层按视口算出的 left/top 会被再加一次侧栏 x，跑到屏幕外。
 * 2) 筛选栏与 PetCardStd 卡片字号下限必须可读；保留 cqw 写法与既有上限。
 * 这里只读源文件做纯文本断言（jsdom 不加载 index.css，也不做容器查询布局）。
 */

interface CssRule {
  context: string[];
  selector: string;
  decls: Record<string, string>;
}

function parseRules(source: string): CssRule[] {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: CssRule[] = [];
  const walk = (text: string, context: string[]) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) break;
      const prelude = text.slice(i, open).trim().replace(/\s+/g, ' ');
      let depth = 1;
      let j = open + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === '{') depth += 1;
        else if (text[j] === '}') depth -= 1;
        j += 1;
      }
      const body = text.slice(open + 1, j - 1);
      if (prelude.startsWith('@')) {
        if (/^@(media|container|supports)\b/.test(prelude)) walk(body, [...context, prelude]);
      } else if (prelude) {
        const decls: Record<string, string> = {};
        for (const part of body.split(';')) {
          const colon = part.indexOf(':');
          if (colon < 0) continue;
          decls[part.slice(0, colon).trim().toLowerCase()] = part.slice(colon + 1).trim();
        }
        for (const selector of prelude.split(',')) {
          rules.push({ context, selector: selector.trim().replace(/\s+/g, ' '), decls });
        }
      }
      i = j;
    }
  };
  walk(css, []);
  return rules;
}

function clampBounds(value: string | undefined): { min: number; preferred: string; max: number } {
  const match = /^clamp\(\s*([^,]+),\s*([^,]+),\s*([^)]+)\)$/.exec((value ?? '').trim());
  if (!match) throw new Error(`不是 clamp(): ${value}`);
  return { min: Number.parseFloat(match[1]), preferred: match[2].trim(), max: Number.parseFloat(match[3]) };
}

const indexRules = parseRules(readFileSync(resolve(process.cwd(), 'src', 'index.css'), 'utf8'));
const slideRules = parseRules(
  readFileSync(resolve(process.cwd(), 'src', 'ui', 'primitives', 'slidePanel.css'), 'utf8'),
);

describe('FIXRAIL1 slidePanel：展开态 translate 不得建立 containing block', () => {
  it('装好后的展开态规则保留，且 translate 只能是 none', () => {
    const openRules = slideRules.filter((rule) => rule.selector.includes("[data-open='true']"));
    expect(openRules.length, '应保留 [data-open=true] 规则并显式写 translate: none').toBeGreaterThan(0);
    for (const rule of openRules) {
      expect(rule.decls.translate, rule.selector).toBe('none');
    }
  });

  it('任何 data-open 规则都不再写 0 0 之类的非 none translate', () => {
    for (const rule of slideRules.filter((r) => r.selector.includes('data-open'))) {
      const translate = rule.decls.translate;
      if (translate === undefined) continue;
      const isClosed = rule.selector.includes("[data-open='false']");
      if (!isClosed) expect(translate, rule.selector).toBe('none');
    }
  });

  it('关闭态位移与过渡仍在：右侧 calc(100% + --sp-exit-offset)、左侧 -100%，translate 仍过渡', () => {
    const base = slideRules.find((rule) => rule.selector === '.sp-panel[data-sp-ready]');
    expect(base?.decls.transition).toMatch(/^translate\s/);

    const closedRight = slideRules.find(
      (rule) => rule.selector === ".sp-panel[data-sp-ready][data-side='right'][data-open='false']",
    );
    expect(closedRight?.decls.translate).toBe('calc(100% + var(--sp-exit-offset, 0px)) 0');

    const closedLeft = slideRules.find(
      (rule) => rule.selector === ".sp-panel[data-sp-ready][data-side='left'][data-open='false']",
    );
    expect(closedLeft?.decls.translate).toBe('-100% 0');
  });
});

describe('FIXRAIL1 横屏收集页筛选栏字号下限', () => {
  // 只约束横屏生效的规则：@media (orientation: portrait) 里的收集页规则（约 2981-3010 行）
  // 管的是竖屏筛选栏，本轮保留竖屏布局不动。
  const isLandscapeRule = (rule: CssRule) =>
    rule.context.some((part) => part.startsWith('@media (orientation: landscape)'));
  const collectionRules = indexRules.filter(
    (rule) =>
      isLandscapeRule(rule) && /\.(?:collection-rail|inventory-filter-only)(?![\w-])/.test(rule.selector),
  );
  const cqwFontRules = collectionRules.filter((rule) => {
    const value = rule.decls['font-size'];
    return typeof value === 'string' && value.includes('clamp(') && value.includes('cqw');
  });

  it('扫描到筛选栏的 cqw clamp 规则（防空扫描）', () => {
    expect(cqwFontRules.length).toBeGreaterThanOrEqual(17);
  });

  it('筛选栏所有 cqw clamp 字号下限 ≥ 11px，且仍保留 cqw 首选值与不缩水的上限', () => {
    const offenders = cqwFontRules
      .map((rule) => ({ selector: rule.selector, value: rule.decls['font-size'], ...clampBounds(rule.decls['font-size']) }))
      .filter(({ min, preferred, max }) => min < 11 || !preferred.includes('cqw') || max < min);
    expect(offenders).toEqual([]);
  });

  function expectFont(selector: string, floor: number, cap: number, contextMatch?: (context: string[]) => boolean) {
    const matched = cqwFontRules.filter(
      (rule) => rule.selector === selector && (!contextMatch || contextMatch(rule.context)),
    );
    expect(matched.length, `缺少规则: ${selector}`).toBeGreaterThan(0);
    for (const rule of matched) {
      const bounds = clampBounds(rule.decls['font-size']);
      expect(bounds.min, `${selector} 下限`).toBeGreaterThanOrEqual(floor);
      expect(bounds.max, `${selector} 上限不高于原上限`).toBeLessThanOrEqual(cap);
      expect(bounds.preferred, `${selector} 保留 cqw 首选值`).toContain('cqw');
      expect(bounds.max, `${selector} 上限不小于下限`).toBeGreaterThanOrEqual(bounds.min);
    }
  }

  it('主筛选按钮与浮层选项卡：下限 ≥ 12px（主标签），上限维持 12.1px', () => {
    for (const selector of [
      '.collection-rail [data-testid="pet-filters"] button',
      '.collection-rail [data-testid="pet-filters"] button span',
      '.collection-rail [data-testid^="filter-panel-"] button',
      '.collection-rail [data-testid^="filter-panel-"] button span',
      '.collection-rail [data-testid="inventory-primary-filters"] button',
      '.collection-rail [data-testid="inventory-primary-filters"] button span',
      '.inventory-filter-only [data-testid="inventory-primary-filters"] button',
      '.inventory-filter-only [data-testid="inventory-primary-filters"] button span',
      '.collection-rail [data-testid^="filter-panel-"] [data-testid^="filter-opt-"]',
    ]) {
      expectFont(selector, 12, 12.1);
    }
  });

  it('次要按钮（第一行显示开关 / 重置）与性格四等分控件：下限 ≥ 11px，上限维持 11px', () => {
    for (const selector of [
      '.collection-rail [data-testid="inventory-row-1"] button',
      '.collection-rail [data-testid="inventory-row-1"] button span',
      '.collection-rail [data-testid="nature-group-controls"] > button',
    ]) {
      expectFont(selector, 11, 11);
    }
  });

  it('蛋组匹配与性格分组按钮：下限 ≥ 11.5px，上限维持 11.55px', () => {
    expectFont('.collection-rail [data-testid="egg-group-match-mode"] button', 11.5, 11.55);
    expectFont('.collection-rail [data-testid="egg-group-match-mode"] > *', 11.5, 11.55);
    expectFont('.collection-rail [data-testid^="filter-nature-group-"] > div > div > button', 11.5, 11.55);
  });
});

describe('HEIGHTFONT1 横屏身高浮层字号下限', () => {
  const isLandscapeRule = (rule: CssRule) =>
    rule.context.some((part) => part.startsWith('@media (orientation: landscape)'));
  const heightSelectors = [
    '.inventory-filter-only [data-testid="height-filter-controls"]',
    '.inventory-filter-only [data-testid="height-controls-line"]',
    '.inventory-filter-only [data-testid="height-filter-controls"] span',
    '.inventory-filter-only [data-testid="height-filter-controls"] input',
    '.inventory-filter-only [data-testid="height-filter-controls"] button',
  ];

  it('整行、文字、输入框与按钮都有横屏固定 12px 规则，靠双类/属性特异性压过 GLOBALCQW 单类选择器', () => {
    for (const selector of heightSelectors) {
      const matched = indexRules.filter(
        (rule) => isLandscapeRule(rule) && rule.selector === selector,
      );
      expect(matched.length, `缺少横屏规则: ${selector}`).toBeGreaterThan(0);
      for (const rule of matched) {
        expect(rule.decls['font-size'], selector).toBe('12px');
      }
    }
  });

  it('身高控件任何 font-size 声明（含 ≤160px 窄容器）实际下限都不低于 12px', () => {
    const heightFontRules = indexRules.filter(
      (rule) =>
        rule.decls['font-size'] !== undefined &&
        /\.inventory-filter-only\s+\[data-testid="(?:height-controls-line|height-filter-controls|height-inputs-group|height-presets-group)"\]/.test(
          rule.selector,
        ),
    );
    expect(heightFontRules.length, '应存在身高字号规则（防空扫描）').toBeGreaterThan(0);
    for (const rule of heightFontRules) {
      const value = rule.decls['font-size'].trim();
      const floor = value.startsWith('clamp(') ? clampBounds(value).min : Number.parseFloat(value);
      expect(Number.isFinite(floor), `${rule.selector} 字号无法解析: ${value}`).toBe(true);
      expect(floor, `${rule.selector} 字号下限`).toBeGreaterThanOrEqual(12);
    }
  });

  it('≤160px 窄容器的身高标签不压到 30px，给 12px 的 100 与 % 留出空间', () => {
    const narrowLabel = indexRules.find(
      (rule) =>
        rule.selector === '.inventory-filter-only [data-testid="height-filter-controls"] label' &&
        rule.context.some((part) => part.includes('(max-width: 160px)')),
    );
    expect(narrowLabel?.decls.width, '窄容器标签宽度应保留').toBeTruthy();
    expect(Number.parseFloat(narrowLabel?.decls.width ?? ''), '窄容器标签宽度').toBeGreaterThanOrEqual(44);
  });
});

describe('FIXRAIL1 PetCardStd 卡片字号下限', () => {
  function cardFont(selector: string, floor: number, cap: number, inNarrowContainer?: boolean) {
    const matched = indexRules.filter((rule) => {
      if (rule.selector !== selector) return false;
      if (rule.decls['font-size'] === undefined) return false;
      const narrow = rule.context.some((part) => part.includes('(max-width: 150px)'));
      return inNarrowContainer === undefined ? true : narrow === inNarrowContainer;
    });
    expect(matched.length, `缺少规则: ${selector}`).toBeGreaterThan(0);
    for (const rule of matched) {
      const bounds = clampBounds(rule.decls['font-size']);
      expect(bounds.min, `${selector} 下限`).toBeGreaterThanOrEqual(floor);
      expect(bounds.max, `${selector} 上限不高于原上限`).toBeLessThanOrEqual(cap);
      expect(bounds.preferred, `${selector} 保留 cqw 首选值`).toContain('cqw');
      expect(bounds.max, `${selector} 上限不小于下限`).toBeGreaterThanOrEqual(bounds.min);
    }
  }

  it('名字 / 成长数据 / 账号盒位：下限抬到接近上限的可用尺寸', () => {
    cardFont('.pet-card-std .sim-std-name', 12, 13);
    cardFont('.pet-card-std .sim-std-details', 9.5, 10);
    cardFont('.pet-card-std .sim-std-owner', 8, 8.5);
  });

  it('编号 / 蛋组 / 性格 / 奖牌 / 声音：下限 ≥ 8.5px（文本类 ≥ 9.5px）', () => {
    cardFont('.pet-card-std .sim-std-no', 8.5, 10);
    cardFont('.pet-card-std .sim-std-eggs', 8.5, 10, false);
    cardFont('.pet-card-std .sim-std-nature', 9.5, 11);
    cardFont('.pet-card-std .sim-std-medals', 9.5, 11);
    cardFont('.pet-card-std .sim-std-db', 9.5, 11);
  });

  it('窄卡（≤150px）蛋组字号下限从 5px 抬到 ≥ 7.5px', () => {
    cardFont('.pet-card-std .sim-std-eggs', 7.5, 8.5, true);
  });

  it('窄卡蛋组为双徽章留出宽度：徽章不加左右内边距，徽章间距与字号下限合计放得下两枚三字蛋组', () => {
    const isNarrow = (rule: { context: string[] }) => rule.context.some((part) => part.includes('(max-width: 150px)'));
    const eggs = indexRules.find((rule) => rule.selector === '.pet-card-std .sim-std-eggs' && isNarrow(rule));
    const badge = indexRules.find(
      (rule) => rule.selector === '.pet-card-std .sim-std-eggs > span' && isNarrow(rule),
    );
    expect(eggs?.decls['font-size'], '窄卡蛋组字号').toBeTruthy();
    expect(badge?.decls.padding, '窄卡蛋组徽章内边距').toBe('0');
    const gap = Number.parseFloat(eggs?.decls.gap ?? '');
    const min = clampBounds(eggs?.decls['font-size']).min;
    // 两枚三字徽章 + 间距必须 ≤ 46.5px：83.9px 卡上蛋组条可用宽度约 46px（基线排版 46.2px）
    expect(2 * (3 * min) + gap).toBeLessThanOrEqual(46.5);
  });
});
