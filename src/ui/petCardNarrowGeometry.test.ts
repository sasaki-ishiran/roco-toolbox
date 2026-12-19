import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

/**
 * 收集页精灵背包 · 手机横屏窄卡（容器内容宽 < 88px）几何回归（2026-12-19，COLLFIX1）。
 *
 * 背景：用户标注「身高，账号名被裁字头了，而且二者的间距不够」。
 * 窄卡吃不到横屏 @container (min-width: 88px) 内的几何，只落到基础定位，导致：
 *   - h3 top 44px（姓名与身高行挤在一起）
 *   - 详情行 top 56px 但高度沿用 Tailwind h-2（7.5px），包不住 8px/10px 的「高… · 重…」
 *   - footer 26px 里两行各 12px 垂直居中，账号名与上方身高行重叠
 * 修法（brief 已用真实浏览器逐像素验证）：在 src/index.css 末尾、横屏 1199px 规则之后，
 * 给 @media (orientation: landscape) and (min-aspect-ratio: 16/10) + @container (max-width: 87.999px)
 * 单独补一套窄卡几何。这里直接读源码断言关键声明存在、顺序正确，不依赖 jsdom 的布局能力。
 */

const cssPath = resolve(process.cwd(), 'src', 'index.css');
const rawCss = readFileSync(cssPath, 'utf8');
/** 去注释后做结构匹配，避免注释里的示例/旧说明干扰。 */
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');

interface Block {
  /** 块头（`{` 所在段之前）在 css 中的起点 */
  start: number;
  /** `{` 的位置 */
  openIndex: number;
  /** 花括号内部文本 */
  body: string;
  /** 闭合 `}` 的位置 */
  end: number;
}

/** 从 `{` 位置开始做花括号配对，返回整块。 */
function readBalancedBlock(source: string, openIndex: number): Block {
  let depth = 0;
  for (let i = openIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return { start: openIndex, openIndex, body: source.slice(openIndex + 1, i), end: i };
      }
    }
  }
  throw new Error(`index.css 花括号不配对（openIndex=${openIndex}）`);
}

/** 找出所有以 header 开头的 at-rule 块（header 之后第一个 `{` 起始的整块）。 */
function findBlocks(header: string): Block[] {
  const blocks: Block[] = [];
  let from = 0;
  for (;;) {
    const at = css.indexOf(header, from);
    if (at < 0) break;
    const openIndex = css.indexOf('{', at + header.length);
    if (openIndex < 0) break;
    const block = readBalancedBlock(css, openIndex);
    blocks.push({ ...block, start: at });
    from = openIndex + 1;
  }
  return blocks;
}

const LANDSCAPE_WIDE_MEDIA = '@media (orientation: landscape) and (min-aspect-ratio: 16/10)';
const LANDSCAPE_PHONE_MEDIA = '@media (orientation: landscape) and (max-width: 1199px)';

/** 旧规则：横屏手机（max-width:1199px）把 footer 内两行设成 8px/12px。 */
const oldPhoneRule = findBlocks(LANDSCAPE_PHONE_MEDIA).find(
  (block) => block.body.includes('pet-card-footer') && block.body.includes('line-height: 12px'),
);
/** 新增窄卡规则：横屏 ≥16:10 的 @media 内嵌 @container (max-width: 87.999px)。 */
const narrowContainer = findBlocks(LANDSCAPE_WIDE_MEDIA)
  .flatMap((mediaBlock) => {
    const containerAt = mediaBlock.body.indexOf('@container (max-width: 87.999px)');
    if (containerAt < 0) return [];
    const openIndex = mediaBlock.openIndex + 1 + mediaBlock.body.indexOf('{', containerAt);
    const container = readBalancedBlock(css, openIndex);
    return [{ mediaStart: mediaBlock.start, mediaOpen: mediaBlock.openIndex, ...container }];
  })[0];

const compact = (text: string) => text.replace(/\s+/g, ' ').trim();

describe('收集页精灵背包窄卡几何（src/index.css）', () => {
  test('前置事实：旧规则仍在（1199px 横屏把 footer > span 设为 12px 行高），窄卡必须排在它之后', () => {
    expect(oldPhoneRule).toBeDefined();
    expect(compact(oldPhoneRule!.body)).toContain(
      'main[data-testid="collection-inventory"] .pet-card-inventory [data-testid="pet-card-footer"] > span { font-size: 8px; line-height: 12px; }',
    );
  });

  test('窄卡规则位于横屏 ≥16:10 媒体查询内的 @container (max-width: 87.999px) 块', () => {
    expect(narrowContainer).toBeDefined();
    expect(narrowContainer!.body).toContain('pet-card-inventory');
  });

  test('窄卡块出现在横屏 max-width: 1199px 的 footer 规则之后（同特异性时后写生效）', () => {
    expect(oldPhoneRule).toBeDefined();
    expect(narrowContainer).toBeDefined();
    expect(narrowContainer!.mediaStart).toBeGreaterThan(oldPhoneRule!.start);
    expect(narrowContainer!.mediaStart).toBeGreaterThan(oldPhoneRule!.end);
  });

  test('@container (max-width: 87.999px) 与既有 @container (min-width: 88px) 互补，窄卡块在既有宽卡块之后', () => {
    const wideContainerAt = css.indexOf('@container (min-width: 88px)');
    expect(wideContainerAt).toBeGreaterThan(-1);
    expect(narrowContainer).toBeDefined();
    expect(narrowContainer!.mediaStart).toBeGreaterThan(wideContainerAt);
  });

  test('块内包含名字 top 40px、详情行 top 51px / height 11px、footer align-items flex-end、footer > span line-height 10px', () => {
    expect(narrowContainer).toBeDefined();
    const body = compact(narrowContainer!.body);

    // 名字：top: 40px
    expect(body).toMatch(/\.pet-card-inventory h3\s*\{\s*top:\s*40px;?\s*\}/);
    // 详情行：top: 51px + height: 11px（修前高度沿用 Tailwind h-2=7.5px，裁掉「高… · 重…」）
    expect(body).toMatch(
      /\.pet-card-inventory \[data-testid="pet-card-details-row"\]\s*\{\s*top:\s*51px;\s*height:\s*11px;?\s*\}/,
    );
    // footer 底部对齐（修前垂直居中，账号名行盒上移压到身高行）
    expect(body).toMatch(
      /\.pet-card-inventory \[data-testid="pet-card-footer"\]\s*\{\s*align-items:\s*flex-end;?\s*\}/,
    );
    // 账号名 + 盒位两行各 10px 行高，与 1199px 规则的 main[data-testid="collection-inventory"] 选择器同特异性且后写
    expect(body).toMatch(
      /main\[data-testid="collection-inventory"\] \.pet-card-inventory \[data-testid="pet-card-footer"\] > span\s*\{\s*line-height:\s*10px;?\s*\}/,
    );
  });

  test('窄卡块内不写死新的字号 / 卡高 / footer 高度（数值口径只在既有规则里维护）', () => {
    expect(narrowContainer).toBeDefined();
    const body = compact(narrowContainer!.body);
    expect(body).not.toMatch(/font-size\s*:/);
    expect(body).not.toMatch(/(^|[^-])height\s*:\s*26px/);
    expect(body).not.toMatch(/(^|[^-])height\s*:\s*86px/);
  });
});
