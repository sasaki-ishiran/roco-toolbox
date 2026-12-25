import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 图鉴响应式合同（2026-12-25）：宽屏 / 平板 / 手机横屏。
 * jsdom 不加载 index.css、也不计算容器查询，这里直接对源码做结构断言；
 * 真实像素与滚动行为由浏览器验收（375/390/667/844/1280/1440/1920）验证。
 */
const pokedexSrc = readFileSync(resolve(process.cwd(), 'src', 'ui', 'Pokedex.tsx'), 'utf8');
const cssNoComments = readFileSync(resolve(process.cwd(), 'src', 'index.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

describe('图鉴响应式合同（宽屏 / 手机横屏）', () => {
  it('图鉴主区挂 pokedex-page，并作为容器查询容器', () => {
    expect(pokedexSrc).toMatch(/data-testid="pokedex"\s+className="[^"]*pokedex-page/);
    expect(cssNoComments).toMatch(
      /main\.pokedex-page\[data-testid="pokedex"\][^{]*\{[^}]*container-type:\s*inline-size/,
    );
  });

  it('详情拆成左信息栏（身份/能力值/繁殖/动作）+ 右生态栏，宽容器下才双栏', () => {
    expect(pokedexSrc).toMatch(/className="pokedex-detail-grid"/);
    expect(pokedexSrc).toMatch(/pokedex-detail-main/);
    expect(pokedexSrc).toMatch(/pokedex-detail-side/);
    expect(cssNoComments).toMatch(
      /@container pokedex \(min-width:\s*600px\)[\s\S]*?\.pokedex-detail-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1\.08fr\)/,
    );
  });

  it('列表卡片网格在宽容器与手机横屏下自动多列', () => {
    expect(pokedexSrc).toMatch(/data-testid="pokedex-list"\s+className="[^"]*pokedex-grid/);
    expect(cssNoComments).toMatch(
      /@container pokedex \(min-width:\s*600px\)[\s\S]*?\.pokedex-grid\s*\{[^}]*repeat\(auto-fill,\s*minmax\(7\.5rem,\s*1fr\)\)/,
    );
    expect(cssNoComments).toMatch(
      /@media \(orientation:\s*landscape\) and \(max-height:\s*540px\)[\s\S]*?\.pokedex-grid\s*\{[^}]*repeat\(auto-fill,\s*minmax\(6\.25rem,\s*1fr\)\)/,
    );
  });

  it('手机竖屏固定一行三张小卡，更宽容器自动增加列数', () => {
    expect(cssNoComments).toMatch(
      /\.pokedex-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(cssNoComments).toMatch(
      /@container pokedex \(min-width:\s*460px\)[\s\S]*?\.pokedex-grid\s*\{[^}]*repeat\(auto-fill,\s*minmax\(6\.25rem,\s*1fr\)\)/,
    );
  });

  it('横屏主区在左右栏之间自己纵向滚动；竖屏宽屏放宽 max-width', () => {
    expect(cssNoComments).toMatch(
      /@media \(orientation:\s*landscape\)\s*\{[\s\S]*?main\.pokedex-page\[data-testid="pokedex"\]\s*\{[^}]*height:\s*100dvh[^}]*overflow-y:\s*auto/,
    );
    expect(cssNoComments).toMatch(
      /@media \(orientation:\s*portrait\) and \(min-width:\s*768px\)\s*\{[\s\S]*?main\.pokedex-page\[data-testid="pokedex"\]\s*\{[^}]*max-width:\s*66rem/,
    );
  });

  it('宽桌面六维一行六格；返回按钮不被 flex 拉伸成整行', () => {
    expect(pokedexSrc).toMatch(/className="pokedex-stats-grid grid grid-cols-3 gap-2"/);
    expect(cssNoComments).toMatch(
      /@container pokedex \(min-width:\s*980px\)\s*\{[\s\S]*?\.pokedex-stats-grid\s*\{[^}]*repeat\(6,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(cssNoComments).toMatch(
      /\.pokedex-detail\s*>\s*\[data-testid="pokedex-detail-back"\]\s*\{[^}]*align-self:\s*flex-start/,
    );
  });
});
