import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 2026-12-22 用户标注（看板 · 母本缺口）：
 * 1) 收起右栏时，配窝卡区块（nest-summary）去掉外侧边框与阴影；
 * 2) 宽屏（横屏 ≥1200px 且高度 >600px）收起态，配窝卡列表整体放大 1.5 倍。
 * 展开态卡片、手机横屏（高度 ≤600px）维持现状；jsdom 不排版，这里只读 index.css 做样式合同断言。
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

const rules = parseRules(readFileSync(resolve(process.cwd(), 'src', 'index.css'), 'utf8'));
const CARD_LISTS = ['breed-list', 'mother-high', 'mother-duo', 'mother-low'];

describe('看板宽屏配窝卡（2026-12-22 用户标注）', () => {
  it('收起右栏时 nest-summary 去掉外侧边框和阴影', () => {
    const hit = rules.filter(
      (rule) =>
        rule.selector.includes('[data-testid="nest-summary"]') &&
        rule.selector.includes('[data-left-collapsed="true"]') &&
        rule.decls.border !== undefined &&
        rule.decls['box-shadow'] !== undefined,
    );
    expect(hit.length, '缺少收起态 nest-summary 去边框/阴影规则').toBeGreaterThan(0);
    for (const rule of hit) {
      expect(rule.decls.border.replace(/\s*!important\s*$/, ''), rule.selector).toMatch(/^(0|none)$/);
      expect(rule.decls['box-shadow'], rule.selector).toMatch(/^none(\s*!important)?$/);
    }
  });

  it('宽屏（横屏 ≥1200px、高度 >600px）收起态四类配窝列表整体放大 1.5 倍', () => {
    for (const id of CARD_LISTS) {
      const hit = rules.filter(
        (rule) =>
          rule.selector.includes(`[data-left-collapsed="true"]`) &&
          rule.selector.includes(`[data-testid="${id}"]`) &&
          rule.decls.zoom !== undefined,
      );
      const zoomed = hit.filter((rule) => /^1\.5(\s*!important)?$/.test(rule.decls.zoom));
      expect(zoomed.length, `${id}: 收起态缺少 zoom:1.5`).toBeGreaterThan(0);
      for (const rule of zoomed) {
        const wide = rule.context.find(
          (ctx) =>
            ctx.includes('orientation: landscape') &&
            ctx.includes('min-width: 1200px') &&
            ctx.includes('min-height: 601px'),
        );
        expect(wide, `${id}: 1.5 倍缩放只应作用于非矮横屏的宽屏`).toBeTruthy();
        expect(rule.decls.width, `${id}: zoom 元素宽度需跟随容器 100%`).toBe('100% !important');
      }
    }
  });

  it('反向断言：展开态卡片不缩放、不丢边框', () => {
    for (const rule of rules) {
      if (rule.decls.zoom === undefined) continue;
      if (!/^1\.5(\s*!important)?$/.test(rule.decls.zoom)) continue;
      expect(rule.selector, '展开态 .dashboard-main-cards 不应被 zoom 规则命中').not.toContain(
        '.dashboard-main-cards',
      );
    }
    for (const rule of rules) {
      const removesBorder = rule.decls.border !== undefined && /^(0|none)/.test(rule.decls.border);
      const removesShadow = rule.decls['box-shadow'] !== undefined && /^none/.test(rule.decls['box-shadow']);
      if (!removesBorder && !removesShadow) continue;
      if (!rule.selector.includes('[data-testid="nest-summary"]')) continue;
      expect(rule.selector, 'nest-summary 去边框/阴影必须限定在收起态').toContain(
        '[data-left-collapsed="true"]',
      );
    }
  });
});
